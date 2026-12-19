export function scenarioSamples(kind, deviceId, runId) {
  return Array.from({ length: 30 }, (_, i) => {
    let svm = 1 + 0.15 * Math.sin(i);
    let pitch = 5 * Math.sin(i);
    if (kind === 'back' || kind === 'front') {
      if (i >= 5 && i < 8) svm = kind === 'back' ? 0.3 : 0.4;
      if (i === 8) svm = kind === 'back' ? 3.4 : 2.9;
      if (i > 8) { svm = 1; pitch = kind === 'back' ? 65 : 55; }
    }
    if (kind === 'clap' && i === 8) svm = 3.4;
    const radians = pitch * Math.PI / 180;
    return { device_id: deviceId, source: 'simulator', run_id: runId, sample_index: i,
      elapsed_ms: i * 200, ax: svm * Math.sin(radians), ay: 0, az: svm * Math.cos(radians), svm, pitch };
  });
}
export async function sendCommand(base, deviceId, action, params = {}) {
  const response = await fetch(`${base}/api/devices/${encodeURIComponent(deviceId)}/command`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ action, params }),
  });
  if (!response.ok) throw new Error(`Máy chủ trả HTTP ${response.status}.`);
  const body = await response.json();
  if (typeof body?.data?.command_id !== 'string' || !body.data.command_id.trim()) throw new Error('Máy chủ chưa trả command_id hợp lệ.');
  return body.data;
}
