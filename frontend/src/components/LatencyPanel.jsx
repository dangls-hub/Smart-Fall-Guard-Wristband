import { useState } from 'react';
import { exportLatency } from '../lib/latency.js';
export default function LatencyPanel() {
  const [offset, setOffset] = useState('');
  const [uncertainty, setUncertainty] = useState('');
  function download(event) {
    event.preventDefault();
    const clock = offset !== '' && uncertainty !== '' ? { offset_ms: Number(offset), uncertainty_ms: Number(uncertainty) } : undefined;
    exportLatency(clock);
  }
  return <section className="panel tool-panel"><h2>Xuất mốc hiển thị cảnh báo</h2><p>Mốc C được ghi sau hai khung hình khi modal realtime mở trên tab đang hiển thị. Cảnh báo lấy lại từ REST không tham gia phép đo realtime. File xuất không lưu qua reload; nguồn simulator được giữ riêng.</p><form onSubmit={download}><div className="tool-actions"><label>Offset đồng hồ (ms)<input type="number" step="any" value={offset} onChange={e => setOffset(e.target.value)} /></label><label>Sai số đồng hồ (ms)<input type="number" min="0" step="any" value={uncertainty} onChange={e => setUncertainty(e.target.value)} /></label><button>Xuất dashboard-C.jsonl</button></div><p>Để trống nếu chưa đo offset. Không mặc định đồng hồ đã đồng bộ.</p></form></section>;
}
