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
export async function sendCommand(base, deviceId, action, params = {}, signal) {
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(`${base}/api/devices/${encodeURIComponent(deviceId)}/command`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify({ action, params }),
  });
  if (!response.ok) throw new Error(`Máy chủ trả HTTP ${response.status}.`);
  const body = await response.json();
  if (typeof body?.data?.command_id !== 'string' || !body.data.command_id.trim()) throw new Error('Máy chủ chưa trả command_id hợp lệ.');
  return body.data;
}

const terminalCommandStatuses = new Set(['ACKED', 'REJECTED', 'FAILED', 'TIMEOUT']);

export async function waitForCommand(base, deviceId, command, signal) {
  const url = `${base}/api/devices/${encodeURIComponent(deviceId)}/commands`;
  const end = Date.now() + 65000;
  let result = command;
  while (!terminalCommandStatuses.has(result.status) && Date.now() < end) {
    signal.throwIfAborted();
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!response.ok) throw new Error(`Máy chủ trả HTTP ${response.status}.`);
    const { data } = await response.json();
    result = data.find(item => item.command_id === command.command_id) ?? result;
    if (!terminalCommandStatuses.has(result.status)) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return terminalCommandStatuses.has(result.status) ? result : { ...result, status: 'TIMEOUT' };
}
