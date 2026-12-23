import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { apiData, mergeAlerts, normalizePoints, validPoint, SERVER_URL } from '../lib/dashboard.js';
export { SERVER_URL } from '../lib/dashboard.js';
const initial = () => ({ connected: false, device: null, commands: [], points: [], alerts: [], error: '', apiErrors: [], updatedAt: null });
export function useSocket(deviceId) {
  const [state, setState] = useState(initial);
  const refreshRef = useRef(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);
  const resolveLocal = useCallback(event => setState(s => ({ ...s, alerts: mergeAlerts(s.alerts, [{ ...event, is_resolved: true }], deviceId) })), [deviceId]);
  useEffect(() => {
    let stopped = false, frame, pending = [], liveVersion = 0, loading = false, repeat = false, needsTelemetry = true;
    const controller = new AbortController();
    setState(initial());
    const socket = io(SERVER_URL, { autoConnect: false });
    async function load() {
      if (stopped) return;
      if (loading) { repeat = true; return; }
      loading = true;
      const version = liveVersion;
      const endpoints = [['devices', '/api/devices'], ['events', '/api/events'], ['commands', `/api/devices/${encodeURIComponent(deviceId)}/commands`]];
      if (needsTelemetry) { endpoints.push(['telemetry', `/api/devices/${encodeURIComponent(deviceId)}/telemetry`]); needsTelemetry = false; }
      const results = await Promise.allSettled(endpoints.map(([, path]) => apiData(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) })));
      if (!stopped) setState(s => {
        const next = { ...s, apiErrors: [] };
        results.forEach((result, index) => {
          const key = endpoints[index][0];
          if (result.status !== 'fulfilled' || !Array.isArray(result.value)) {
            next.apiErrors.push(`${key}: ${result.reason?.message || 'Dữ liệu không hợp lệ'}`);
            if (key === 'telemetry') needsTelemetry = true;
            return;
          }
          if (key === 'devices') { next.device = result.value.find(device => device.device_id === deviceId) ?? null; next.updatedAt = new Date().toISOString(); }
          if (key === 'events') next.alerts = mergeAlerts(s.alerts, result.value, deviceId);
          if (key === 'commands') next.commands = result.value;
          if (key === 'telemetry' && version === liveVersion && !pending.length) next.points = normalizePoints(result.value, deviceId);
        });
        return next;
      });
      loading = false;
      if (repeat && !stopped) { repeat = false; void load(); }
    }
    socket.on('connect', () => {
      socket.timeout(5000).emit('device:join', deviceId, (error, reply) => {
        if (stopped) return;
        if (error || reply?.ok !== true) { setState(s => ({ ...s, connected: false, error: 'Chưa đăng ký được phòng thiết bị.' })); return; }
        setState(s => ({ ...s, connected: true, error: '' })); needsTelemetry = true; void load();
      });
    });
    socket.on('disconnect', () => setState(s => ({ ...s, connected: false, error: 'Mất realtime; đang cập nhật dữ liệu REST định kỳ.' })));
    socket.on('connect_error', () => setState(s => ({ ...s, connected: false, error: 'Chưa kết nối được dịch vụ realtime.' })));
    socket.on('TELEMETRY_UPDATE', data => {
      if (data?.device_id !== deviceId || !validPoint(data)) return;
      liveVersion++;
      pending.push({ ...data, received: Date.parse(data.received_at) || Date.now() }); pending = pending.slice(-20);
      if (!frame) frame = requestAnimationFrame(() => {
        const batch = pending; pending = []; frame = undefined;
        if (!stopped) setState(s => ({ ...s, points: [...s.points, ...batch].slice(-20) }));
      });
    });
    socket.on('EMERGENCY_FALL_DETECTED', event => {
      if (!stopped) setState(s => ({ ...s, alerts: mergeAlerts(s.alerts, [event], deviceId, 'live') }));
    });
    refreshRef.current = () => { needsTelemetry = true; void load(); };
    const visible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', visible);
    const interval = setInterval(visible, 5000);
    void load(); socket.connect();
    return () => { stopped = true; controller.abort(); clearInterval(interval); cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', visible); socket.removeAllListeners(); socket.disconnect(); };
  }, [deviceId]);
  return { ...state, refresh, resolveLocal };
}


