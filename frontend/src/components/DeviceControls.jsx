import { useState } from 'react';
import DeviceSettingsModal from './DeviceSettingsModal.jsx';
import { sendCommand } from '../lib/simulator.js';
import { SERVER_URL } from '../lib/dashboard.js';
export const commandLabels = { PENDING: 'Đang chờ gửi', SENT: 'Đã gửi, chờ ACK', ACKED: 'Thiết bị đã xác nhận', REJECTED: 'Thiết bị từ chối', TIMEOUT: 'Hết thời gian chờ ACK', FAILED: 'Gửi thất bại' };
export default function DeviceControls({ deviceId, commands = [], refresh, online, impactG }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  async function find() {
    setBusy(true);
    try { const result = await sendCommand(SERVER_URL, deviceId, 'FIND_DEVICE'); setStatus(`Máy chủ nhận lệnh ${result.command_id}; theo dõi ACK trong bảng bên dưới.`); refresh(); }
    catch (error) { setStatus(`Chưa gửi được lệnh: ${error.message}`); }
    finally { setBusy(false); }
  }
  return <section className="panel tool-panel"><h2>Điều khiển vòng tay</h2><div className="tool-actions"><button disabled={busy} onClick={find}>{busy ? 'Đang gửi…' : 'Tìm vòng tay'}</button><button onClick={() => setOpen(true)}>Cài đặt ngưỡng</button></div><p role="status">{status}</p>
    <div className="table-scroll"><table><caption>Lịch sử lệnh từ backend, cập nhật khoảng 5 giây. ACK chỉ là xác nhận do thiết bị gửi.</caption><thead><tr><th>Lệnh</th><th>Mã lệnh</th><th>Trạng thái</th><th>Lý do</th></tr></thead><tbody>{commands.map(command => <tr key={command.command_id}><td>{command.action}</td><td>{command.command_id}</td><td>{commandLabels[command.status] || command.status}</td><td>{command.reason || '—'}</td></tr>)}</tbody></table>{!commands.length && <p>Chưa có dữ liệu lệnh.</p>}</div>
    {open && <DeviceSettingsModal deviceId={deviceId} online={online} impactG={impactG} refresh={refresh} onClose={() => setOpen(false)} />}</section>;
}
