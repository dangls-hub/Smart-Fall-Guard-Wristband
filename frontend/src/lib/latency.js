import { downloadText } from './dashboard.js';
const marks = [];
const seen = new Set();
export function markDisplayed(event, now = Date.now()) {
  if (event.delivery !== 'live' || !event.event_id || !event.device_id) return;
  const key = `${event.device_id}/${event.event_id}`;
  if (seen.has(key)) return;
  seen.add(key);
  marks.push({ kind: 'mark', src: 'dashboard', point: 'C', event_id: event.event_id, device_id: event.device_id, source: event.source, t_ms: now });
}
export function latencyLines(clock) {
  const rows = [...marks];
  if (clock) rows.push({ kind: 'clock', src: 'dashboard', ...clock });
  return rows.map(row => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : '');
}
export function exportLatency(clock) { downloadText('dashboard-C.jsonl', latencyLines(clock), 'application/x-ndjson'); }
