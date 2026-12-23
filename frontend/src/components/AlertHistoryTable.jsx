import { useState } from 'react';
import { resolveAlert } from '../lib/dashboardData.js';

const columns = ['Thiết bị', 'Xảy ra lúc', 'Backend nhận', 'Nguồn', 'Gia tốc đỉnh', 'Trạng thái'];
const formatTime = value => value && !Number.isNaN(Date.parse(value))
  ? new Date(value).toLocaleString('vi-VN') : 'Chưa xác định';

export default function AlertHistoryTable({ alerts = [], onResolved }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  async function mark(alert) {
    setBusy(alert.key);
    setError('');
    try {
      onResolved(await resolveAlert(alert));
    } catch {
      setError('Chưa lưu được xác nhận. Vui lòng thử lại.');
    } finally {
      setBusy(null);
    }
  }

  return <section className="panel alert-table" id="alerts">
    <div className="panel-heading"><div><p className="section-kicker">LỊCH SỬ TỪ CƠ SỞ DỮ LIỆU</p><h2>Cảnh báo trong ngày</h2></div></div>
    {error && <p role="status">{error}</p>}
    {!alerts.length ? <div className="empty-alerts">Chưa có cảnh báo trong dữ liệu đã tải.</div> : <div className="table-scroll">
      <table>
        <caption>Sự kiện trong ngày theo giờ Việt Nam và cảnh báo realtime trong phiên.</caption>
        <thead><tr>{columns.map(title => <th key={title}>{title}</th>)}</tr></thead>
        <tbody>{alerts.map(alert => <tr key={alert.key}>
          <td>{alert.device_id}</td>
          <td>{formatTime(alert.occurred_at)}</td>
          <td>{formatTime(alert.received_at || alert.created_at)}</td>
          <td>{alert.source === 'simulator' ? 'Mô phỏng' : alert.source === 'hardware' ? 'Vòng tay' : 'Chưa xác định'}{alert.is_synced ? ' · Gửi bù' : ''}</td>
          <td>{Number.isFinite(alert.svm_peak) ? `${alert.svm_peak.toFixed(2)} g` : '--'}</td>
          <td>{alert.is_resolved ? 'Đã xử lý' : <>
            <span>{alert.is_synced ? 'Chưa xử lý' : 'Cần hỗ trợ'}</span>
            {alert.is_synced && <button type="button" className="text-button" disabled={busy !== null}
              onClick={() => mark(alert)}>{busy === alert.key ? 'Đang xác nhận…' : 'Đánh dấu đã xử lý'}</button>}
          </>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
