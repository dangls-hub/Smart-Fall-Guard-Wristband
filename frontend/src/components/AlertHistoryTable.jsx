import { useState } from 'react';
import { SERVER_URL } from '../hooks/useSocket.js';
import { resolveAlert } from '../lib/dashboardData.js';

export default function AlertHistoryTable({ alerts = [], onResolved }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  async function mark(alert) {
    setBusy(alert.key);
    setError('');
    try {
      await resolveAlert(SERVER_URL, alert);
      onResolved(alert.key);
    } catch {
      setError('Chưa lưu được xác nhận. Vui lòng thử lại.');
    } finally {
      setBusy(null);
    }
  }
  return <section className="panel alert-table" id="alerts">
    <div className="panel-heading"><h2>Cảnh báo gần đây</h2></div>
    {error && <p role="status">{error}</p>}
    {!alerts.length ? <div className="empty-alerts">Chưa có cảnh báo.</div> : <div className="table-scroll">
      <table>
        <caption>Tối đa 100 sự kiện của thiết bị đang theo dõi</caption>
        <thead><tr><th>Thiết bị</th><th>Nhận lúc</th><th>Gia tốc đỉnh</th><th>Nguồn</th><th>Trạng thái</th></tr></thead>
        <tbody>{alerts.map(alert => {
          const time = new Date(alert.received_at || alert.created_at);
          return <tr key={alert.key}>
            <td>{alert.device_id}</td>
            <td>{Number.isNaN(time.getTime()) ? '--' : time.toLocaleString('vi-VN')}</td>
            <td>{Number.isFinite(alert.svm_peak) ? `${alert.svm_peak.toFixed(2)} g` : '--'}</td>
            <td>{alert.source === 'simulator' ? 'Mô phỏng' : alert.source === 'hardware' ? 'Vòng tay' : 'Chưa rõ'}</td>
            <td>{alert.is_resolved ? 'Đã xử lý' : <>
              <span>{alert.is_synced ? 'Gửi bù' : 'Cần hỗ trợ'}</span>
              {alert.is_synced && <button type="button" className="text-button" disabled={busy !== null}
                onClick={() => mark(alert)}>{busy === alert.key ? 'Đang xác nhận…' : 'Đánh dấu đã xử lý'}</button>}
            </>}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </section>;
}
