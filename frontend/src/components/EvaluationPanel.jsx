import { useEffect, useState } from 'react';
import { initialCases, metrics, parseEvaluation } from '../lib/evaluation.js';
export default function EvaluationPanel() {
  const [rows, setRows] = useState(() => {
    try { const saved = localStorage.getItem('fallguard-evaluation-v1'); return saved ? parseEvaluation(JSON.parse(saved)) : initialCases(); } catch { return initialCases(); }
  });
  const [storageMessage, setStorageMessage] = useState('');
  useEffect(() => {
    try { localStorage.setItem('fallguard-evaluation-v1', JSON.stringify({ rows })); setStorageMessage('Đã lưu bản nháp trên trình duyệt này. Xuất JSON để sao lưu.'); }
    catch { setStorageMessage('Không lưu được bản nháp. Hãy xuất JSON trước khi đóng trang.'); }
  }, [rows]);
  async function restore(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error('File lớn hơn 1 MB.');
      const imported = parseEvaluation(JSON.parse(await file.text()));
      if (!window.confirm('Thay bảng hiện tại bằng dữ liệu trong file? Hãy xuất bản hiện tại trước nếu cần.')) return;
      setRows(imported);
    } catch (error) { setStorageMessage(`Không nhập được: ${error.message}`); }
    finally { event.target.value = ''; }
  }
  const result = metrics(rows);
  const percent = value => value === null ? 'Chưa có dữ liệu' : `${(value * 100).toFixed(1)}%`;
  function update(id, key, value) { setRows(items => items.map(row => row.id === id ? { ...row, [key]: value } : row)); }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ recorded_at: new Date().toISOString(), rows, metrics: result }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'fallguard-50-cases.json'; link.click(); URL.revokeObjectURL(url);
  }
  return <section className="panel tool-panel" id="evaluation"><p className="section-kicker">KIỂM THỬ SPIRAL 4</p><h2>Nhật ký 50 ca đánh giá</h2><p>Nhập kết quả thuật toán trước bước hủy. Chỉ tính các ca phần cứng thuộc tập đánh giá có đường dẫn raw log. Bản nháp lưu trên trình duyệt này. Xuất JSON để sao lưu và chuyển máy.</p>
    <div className="metrics-grid">{[['Ca hợp lệ', result.total], ['TP / FN / FP / TN', `${result.TP} / ${result.FN} / ${result.FP} / ${result.TN}`], ['Recall', percent(result.recall)], ['Specificity', percent(result.specificity)], ['Báo giả', percent(result.falsePositiveRate)], ['Accuracy', percent(result.accuracy)]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <div className="tool-actions"><button onClick={download}>Xuất nhật ký JSON</button><label>Nhập nhật ký JSON<input type="file" accept=".json,application/json" onChange={restore} /></label></div><p role="status">{storageMessage}</p><div className="table-scroll"><table><thead><tr>{['ID', 'Kịch bản', 'Tập', 'Nguồn', 'Phát hiện', 'Đã hủy', 'Nhận từ xa', 'Raw log'].map(title => <th key={title}>{title}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{row.id}</td><td>{row.scenario}</td>{[['split', [['evaluation', 'Đánh giá'], ['calibration', 'Hiệu chỉnh']]], ['source', [['hardware', 'Phần cứng'], ['simulator', 'Mô phỏng']]], ...['detected', 'cancelled', 'remote'].map(key => [key, [['', 'Chưa đo'], ['yes', 'Có'], ['no', 'Không']]])].map(([key, options]) => <td key={key}><select aria-label={`${key} ca ${row.id}`} value={row[key]} onChange={e => update(row.id, key, e.target.value)}>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td>)}<td><input aria-label={`Raw log ca ${row.id}`} value={row.raw_log} onChange={e => update(row.id, 'raw_log', e.target.value)} /></td></tr>)}</tbody></table></div>
  </section>;
}

