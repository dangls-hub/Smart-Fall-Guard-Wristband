export const SERVER_URL = import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000';
export async function apiData(path, { allowMissing = false, ...options } = {}) {
  const response = await fetch(`${SERVER_URL}${path}`, { ...options, signal: options.signal ?? AbortSignal.timeout(8000) });
  if (allowMissing && response.status === 404) return [];
  let body;
  try { body = await response.json(); } catch { throw new Error(`Phản hồi không hợp lệ (HTTP ${response.status}).`); }
  if (!response.ok) throw new Error(body?.error?.message || `HTTP ${response.status}`);
  if (!body || !Object.hasOwn(body, 'data')) throw new Error('Phản hồi thiếu data.');
  return body.data;
}
export const validPoint = data => ['ax', 'ay', 'az', 'svm'].every(key => typeof data?.[key] === 'number' && Number.isFinite(data[key]));
export function downloadText(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
