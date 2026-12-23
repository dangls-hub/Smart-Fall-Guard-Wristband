import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { apiData, validPoint, SERVER_URL } from '../lib/dashboard.js';
import { mergeAlerts, mergeSamples } from '../lib/dashboardData.js';

export { SERVER_URL } from '../lib/dashboard.js';

const initial = () => ({
  connected: false, device: null, commands: [], points: [], alerts: [],
  error: '', apiErrors: [], updatedAt: null,
});

export function useSocket(deviceId) {
  const [state, setState] = useState(initial);
  const refreshRef = useRef(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);
  const resolveLocal = useCallback(event => setState(s => ({
    ...s, alerts: mergeAlerts(s.alerts, [{ ...event, is_resolved: true }], deviceId),
  })), [deviceId]);

  useEffect(() => {
    const controller = new AbortController();
    const socket = io(SERVER_URL, { autoConnect: false });
    const devicePath = `/api/devices/${encodeURIComponent(deviceId)}`;
    let loading = false;
    let repeat = false;
    let joined = false;
    let needsTelemetry = true;
    let pending = [];
    let frame;
    setState(initial());

    async function load() {
      if (controller.signal.aborted) return;
      if (loading) { repeat = true; return; }
      loading = true;
      const endpoints = [
        ['devices', '/api/devices'], ['events', '/api/events'], ['commands', `${devicePath}/commands`, true],
      ];
      if (needsTelemetry) {
        endpoints.push(['telemetry', `${devicePath}/telemetry`, true]);
        needsTelemetry = false;
      }
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const results = await Promise.allSettled(endpoints.map(([, path, allowMissing]) => apiData(path, { signal, allowMissing })));
      if (!controller.signal.aborted) {
        const data = {};
        const errors = [];
        results.forEach((result, index) => {
          const key = endpoints[index][0];
          if (result.status === 'fulfilled' && Array.isArray(result.value)) data[key] = result.value;
          else {
            errors.push(`${key}: ${result.reason?.message || 'Dữ liệu không hợp lệ'}`);
            if (key === 'telemetry') needsTelemetry = true;
          }
        });
        const updatedAt = new Date().toISOString();
        setState(s => ({
          ...s,
          device: data.devices ? data.devices.find(device => device.device_id === deviceId) ?? null : s.device,
          updatedAt: data.devices ? updatedAt : s.updatedAt,
          alerts: data.events ? mergeAlerts(s.alerts, data.events, deviceId) : s.alerts,
          commands: data.commands ?? s.commands,
          points: data.telemetry ? mergeSamples(data.telemetry, s.points) : s.points,
          apiErrors: errors,
        }));
      }
      loading = false;
      if (repeat) { repeat = false; void load(); }
    }

    socket.on('connect', async () => {
      const connectionId = socket.id;
      try {
        const reply = await socket.timeout(5000).emitWithAck('device:join', deviceId);
        if (controller.signal.aborted || socket.id !== connectionId) return;
        if (!reply?.ok) throw new Error('Room not available');
        joined = true;
        setState(s => ({ ...s, connected: true, error: '' }));
        needsTelemetry = true;
        void load();
      } catch {
        if (!controller.signal.aborted && socket.id === connectionId) {
          setState(s => ({ ...s, connected: false, error: 'Chưa đăng ký được phòng thiết bị.' }));
        }
      }
    });
    socket.on('disconnect', () => {
      joined = false;
      setState(s => ({ ...s, connected: false, error: 'Mất realtime; đang cập nhật dữ liệu REST định kỳ.' }));
    });
    socket.on('connect_error', () => setState(s => ({ ...s, connected: false, error: 'Chưa kết nối được dịch vụ realtime.' })));
    socket.on('TELEMETRY_UPDATE', data => {
      if (data?.device_id !== deviceId || !validPoint(data)) return;
      pending.push(data);
      pending = pending.slice(-20);
      if (frame == null) frame = requestAnimationFrame(() => {
        const batch = pending;
        pending = [];
        frame = undefined;
        setState(s => ({ ...s, points: mergeSamples(s.points, batch) }));
      });
    });
    socket.on('EMERGENCY_FALL_DETECTED', event => {
      if (event?.device_id !== deviceId || typeof event.event_id !== 'string' || !event.event_id.trim()) return;
      setState(s => ({ ...s, alerts: mergeAlerts(s.alerts, [event], deviceId, 'live') }));
    });

    refreshRef.current = () => { needsTelemetry = true; void load(); };
    const refreshVisible = () => {
      if (document.hidden) return;
      if (!joined) needsTelemetry = true;
      void load();
    };
    const interval = setInterval(refreshVisible, 5000);
    document.addEventListener('visibilitychange', refreshVisible);
    void load();
    socket.connect();
    return () => {
      controller.abort();
      clearInterval(interval);
      if (frame != null) cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', refreshVisible);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [deviceId]);

  return { ...state, refresh, resolveLocal };
}
