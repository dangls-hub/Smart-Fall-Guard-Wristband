export const scenarioGroups = [
  ['Ngã về trước', 'fall', 5], ['Ngã về sau', 'fall', 5], ['Ngã bên trái', 'fall', 3], ['Ngã bên phải', 'fall', 3], ['Ngã từ ghế', 'fall', 3], ['Ngã chậm không rơi tự do', 'fall', 3], ['Ngã có tay chống', 'fall', 3],
  ['Đi bộ', 'adl', 5], ['Ngồi đứng', 'adl', 5], ['Vỗ tay', 'adl', 5], ['Vung tay', 'adl', 5], ['Nằm xuống nhanh', 'adl', 5],
];
export function initialCases() {
  return scenarioGroups.flatMap(([scenario, truth, count]) => Array.from({ length: count }, (_, index) => ({ scenario: `${scenario} ${index + 1}`, truth, split: 'evaluation', source: 'hardware', detected: '', cancelled: '', remote: '', raw_log: '' }))).map((row, index) => ({ id: index + 1, ...row }));
}
export function metrics(rows) {
  const counts = { TP: 0, FN: 0, FP: 0, TN: 0 };
  for (const row of rows) {
    if (row.split !== 'evaluation' || row.source !== 'hardware' || !['yes', 'no'].includes(row.detected) || !['fall', 'adl'].includes(row.truth) || !row.raw_log.trim()) continue;
    counts[row.truth === 'fall' ? row.detected === 'yes' ? 'TP' : 'FN' : row.detected === 'yes' ? 'FP' : 'TN']++;
  }
  const { TP, FN, FP, TN } = counts;
  const ratio = (a, b) => b ? a / b : null;
  return { ...counts, total: TP + FN + FP + TN, recall: ratio(TP, TP + FN), specificity: ratio(TN, TN + FP), falsePositiveRate: ratio(FP, FP + TN), accuracy: ratio(TP + TN, TP + FN + FP + TN) };
}
export function parseEvaluation(value) {
  if (!value || !Array.isArray(value.rows) || value.rows.length !== 50) throw new Error('Cần đúng 50 ca.');
  const ids = new Set();
  for (const row of value.rows) {
    if (!Number.isInteger(row.id) || row.id < 1 || row.id > 50 || ids.has(row.id)) throw new Error('ID ca không hợp lệ hoặc bị trùng.');
    ids.add(row.id);
    if (typeof row.scenario !== 'string' || row.scenario.length > 200 || typeof row.raw_log !== 'string' || row.raw_log.length > 2000) throw new Error('Kịch bản hoặc raw log không hợp lệ.');
    for (const [key, allowed] of Object.entries({ truth: ['fall', 'adl'], split: ['evaluation', 'calibration'], source: ['hardware', 'simulator'], detected: ['', 'yes', 'no'], cancelled: ['', 'yes', 'no'], remote: ['', 'yes', 'no'] })) {
      if (!allowed.includes(row[key])) throw new Error(`Trường ${key} không hợp lệ.`);
    }
  }
  return value.rows.map(row => Object.fromEntries(['id', 'scenario', 'truth', 'split', 'source', 'detected', 'cancelled', 'remote', 'raw_log'].map(key => [key, row[key]])));
}
