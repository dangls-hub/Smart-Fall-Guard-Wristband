import { apiData, validPoint } from './dashboard.js';

export function mergeSamples(existing, incoming) {
  const samples = new Map();
  for (const sample of [...existing, ...incoming]) {
    if (!validPoint(sample)) continue;
    const received = sample.received ?? Date.parse(sample.received_at ?? sample.created_at);
    if (!Number.isFinite(received)) continue;
    const key = [received, sample.ax, sample.ay, sample.az, sample.svm, sample.pitch].join('/');
    samples.set(key, { ...sample, received });
  }
  return [...samples.values()].sort((a, b) => a.received - b.received).slice(-20);
}

export function mergeAlerts(existing, incoming, deviceId, delivery = 'recovered') {
  const alerts = new Map();
  for (const alert of [...existing, ...incoming]) {
    if (alert?.device_id !== deviceId) continue;
    const key = alert.event_id || (alert.id == null ? null : `db-${alert.id}`);
    if (!key) continue;
    const previous = alerts.get(key);
    alerts.set(key, {
      ...previous,
      ...alert,
      key,
      delivery: previous?.delivery ?? alert.delivery ?? delivery,
      is_resolved: Boolean(previous?.is_resolved || alert.is_resolved),
    });
  }
  const time = alert => Date.parse(alert.received_at ?? alert.created_at) || 0;
  return [...alerts.values()].sort((a, b) => time(b) - time(a) || (b.id ?? 0) - (a.id ?? 0)).slice(0, 100);
}

export function nextEmergency(alerts) {
  return alerts.find(alert => !alert.is_resolved && !alert.is_synced);
}

export async function resolveAlert(alert) {
  if (!Number.isInteger(alert.id) || alert.id <= 0) throw new Error('Invalid alert ID');
  const result = await apiData(`/api/events/${alert.id}/resolve`, { method: 'POST' });
  if (result?.id !== alert.id || result.is_resolved !== true) throw new Error('Invalid resolution response');
  return result;
}
