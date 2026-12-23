export const SERVER_URL = import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000';
export async function apiData(path, options = {}) {
  const response = await fetch(`${SERVER_URL}${path}`, { ...options, signal: options.signal ?? AbortSignal.timeout(8000) });
  let body;
  try { body = await response.json(); } catch { throw new Error(`Phản hồi không hợp lệ (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(body?.error?.message || `HTTP ${response.status}`);
  if (!body || !Object.hasOwn(body, 'data')) throw new Error('Phản hồi thiếu data.');
  return body.data;
}
export const validPoint = data => ['ax', 'ay', 'az', 'svm'].every(key => typeof data?.[key] === 'number' && Number.isFinite(data[key]));
export function mergeAlerts(current, incoming, deviceId, delivery = 'recovered') {
  const map = new Map(current.map(event => [String(event.id ?? event.event_id), event]));
  for (const event of incoming) {
    if (event.device_id !== deviceId || !event.event_id || !Number.isInteger(event.id) || event.id <= 0) continue;
    const key = String(event.id);
    const previous = map.get(key);
    map.set(key, { ...previous, ...event, is_resolved: Boolean(previous?.is_resolved || event.is_resolved),
      delivery: previous?.delivery ?? delivery });
  }
  return [...map.values()].sort((a, b) => (Date.parse(b.received_at || b.created_at) || 0) - (Date.parse(a.received_at || a.created_at) || 0) || b.id - a.id);
}
export function normalizePoints(rows, deviceId) {
  return rows.filter(validPoint).map(row => ({ ...row, device_id: deviceId,
    received: Date.parse(row.received_at || row.created_at) || Date.now() })).slice(-20);
}
export function downloadText(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

