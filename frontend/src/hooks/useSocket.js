import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
export const SERVER_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
export function useSocket(deviceId) {
  const [state, setState] = useState({ connected: false, points: [], alerts: [], error: '' });
  useEffect(() => {
    setState({ connected: false, points: [], alerts: [], error: '' });
    const socket = io(SERVER_URL, { autoConnect: false });
    let frame;
    let pending = [];
    socket.on('connect', () => {
      socket.emit('JOIN_DEVICE', { device_id: deviceId });
      setState(s => ({ ...s, connected: true, error: '' }));
    });
    socket.on('disconnect', () => setState(s => ({ ...s, connected: false })));
    socket.on('connect_error', () => setState(s => ({ ...s, connected: false, error: 'Chưa kết nối được dịch vụ realtime.' })));
    socket.on('TELEMETRY_UPDATE', data => {
      if (data?.device_id !== deviceId || !['ax', 'ay', 'az', 'svm'].every(k => typeof data[k] === 'number' && Number.isFinite(data[k]))) return;
      pending.push({ ...data, received: Date.now() });
      pending = pending.slice(-20);
      if (!frame) frame = requestAnimationFrame(() => {
        const batch = pending;
        pending = [];
        frame = undefined;
        setState(s => ({ ...s, points: [...s.points, ...batch].slice(-20) }));
      });
    });
    socket.on('EMERGENCY_FALL_DETECTED', data => {
      if (data?.device_id !== deviceId || typeof data.event_id !== 'string' || !data.event_id.trim()) return;
      setState(s => s.alerts.some(a => a.event_id === data.event_id) ? s : {
        ...s, alerts: [{ ...data, received_at: new Date().toISOString() }, ...s.alerts].slice(0, 100),
      });
    });
    socket.connect();
    return () => { cancelAnimationFrame(frame); socket.removeAllListeners(); socket.disconnect(); };
  }, [deviceId]);
  return state;
}
