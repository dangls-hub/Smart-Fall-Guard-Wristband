import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { mergeAlerts, mergeSamples } from '../lib/dashboardData.js';

export const SERVER_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
const EMPTY_STATE = { connected: false, points: [], alerts: [], device: null, error: '', apiError: '' };

async function getData(path, signal, allowMissing = false) {
  const response = await fetch(`${SERVER_URL}${path}`, { signal });
  if (allowMissing && response.status === 404) return [];
  if (!response.ok) throw new Error('API unavailable');
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error('Invalid API response');
  return data;
}

export function useSocket(deviceId) {
  const [state, setState] = useState(EMPTY_STATE);

  useEffect(() => {
    setState(EMPTY_STATE);
    const abort = new AbortController();
    const socket = io(SERVER_URL, { autoConnect: false });
    let summaryPending = false;
    let frame;
    let pending = [];

    async function refreshSummary() {
      if (summaryPending || abort.signal.aborted) return;
      summaryPending = true;
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]);
        const [devices, events] = await Promise.all([
          getData('/api/devices', signal), getData('/api/events', signal),
        ]);
        if (abort.signal.aborted) return;
        setState(s => ({
          ...s, device: devices.find(device => device.device_id === deviceId) ?? null,
          alerts: mergeAlerts(s.alerts, events, deviceId), apiError: '',
        }));
      } catch {
        if (!abort.signal.aborted) setState(s => ({ ...s, apiError: 'Chưa tải được thiết bị và nhật ký.' }));
      } finally {
        summaryPending = false;
      }
    }

    async function refreshSamples() {
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]);
        const points = await getData(`/api/devices/${encodeURIComponent(deviceId)}/telemetry`, signal, true);
        if (!abort.signal.aborted) setState(s => ({ ...s, points: mergeSamples(points, s.points) }));
      } catch { /* A transient history error does not prevent the live chart. */ }
    }

    socket.on('connect', async () => {
      const connectionId = socket.id;
      try {
        const joined = await socket.timeout(5000).emitWithAck('device:join', deviceId);
        if (socket.id !== connectionId || abort.signal.aborted) return;
        if (!joined?.ok) throw new Error('Room not available');
        setState(s => ({ ...s, connected: true, error: '' }));
        void refreshSamples();
        void refreshSummary();
      } catch {
        if (socket.id === connectionId && !abort.signal.aborted) {
          setState(s => ({ ...s, connected: false, error: 'Chưa nhận được luồng realtime của thiết bị.' }));
        }
      }
    });
    socket.on('disconnect', () => setState(s => ({ ...s, connected: false })));
    socket.on('connect_error', () => setState(s => ({ ...s, connected: false, error: 'Chưa kết nối được dịch vụ realtime.' })));
    socket.on('TELEMETRY_UPDATE', data => {
      if (data?.device_id !== deviceId) return;
      pending.push(data);
      pending = pending.slice(-20);
      if (frame == null) frame = requestAnimationFrame(() => {
        const batch = pending;
        pending = [];
        frame = undefined;
        setState(s => ({ ...s, points: mergeSamples(s.points, batch) }));
      });
    });
    socket.on('EMERGENCY_FALL_DETECTED', data => {
      if (data?.device_id !== deviceId || typeof data.event_id !== 'string' || !data.event_id.trim()) return;
      setState(s => ({ ...s, alerts: mergeAlerts(s.alerts, [data], deviceId) }));
    });

    void refreshSummary();
    void refreshSamples();
    const interval = setInterval(refreshSummary, 5000);
    socket.connect();
    return () => {
      abort.abort();
      clearInterval(interval);
      if (frame != null) cancelAnimationFrame(frame);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [deviceId]);

  function markResolved(key) {
    setState(s => ({
      ...s,
      alerts: s.alerts.map(alert => alert.key === key ? { ...alert, is_resolved: true } : alert),
    }));
  }

  return { ...state, markResolved };
}
