const isFiniteSample = sample => ['ax', 'ay', 'az', 'svm'].every(axis => Number.isFinite(sample?.[axis]));

export function mergeSamples(existing, incoming) {
  const samples = new Map();
  for (const sample of [...existing, ...incoming]) {
    if (!isFiniteSample(sample)) continue;
    const received = sample.received ?? Date.parse(sample.received_at ?? sample.created_at);
    if (!Number.isFinite(received)) continue;
    const key = [received, sample.ax, sample.ay, sample.az, sample.svm, sample.pitch].join('/');
    samples.set(key, { ...sample, received });
  }
  return [...samples.values()].sort((a, b) => a.received - b.received).slice(-20);
}

export function mergeAlerts(existing, incoming, deviceId) {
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
      is_resolved: Boolean(previous?.is_resolved || alert.is_resolved),
    });
  }
  const time = alert => Date.parse(alert.received_at ?? alert.created_at) || 0;
  return [...alerts.values()].sort((a, b) => time(b) - time(a)).slice(0, 100);
}

export function nextEmergency(alerts) {
  return alerts.find(alert => !alert.is_resolved && !alert.is_synced);
}

export async function resolveAlert(base, alert) {
  const response = await fetch(base + '/api/events/' + encodeURIComponent(alert.id ?? alert.event_id) + '/resolve',
    { method: 'POST', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Resolution could not be saved');
}
