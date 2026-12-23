import { useState } from 'react';
import DeviceSettingsModal from './DeviceSettingsModal.jsx';
import { sendCommand } from '../lib/simulator.js';
import { SERVER_URL } from '../hooks/useSocket.js';
export default function DeviceControls({ deviceId, online, impactG }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  async function find() {
    setBusy(true);
    try { const result = await sendCommand(SERVER_URL, deviceId, 'FIND_DEVICE'); setStatus(`Đã gửi ${result.command_id}; chờ thiết bị xác nhận. Chưa xác nhận còi đã kêu.`); }
    catch (error) { setStatus(`Chưa gửi được lệnh: ${error.message}`); }
    finally { setBusy(false); }
  }
  return <section className="panel tool-panel"><h2>Điều khiển vòng tay</h2><div className="tool-actions"><button disabled={busy} onClick={find}>{busy ? 'Đang gửi…' : 'Tìm vòng tay'}</button><button onClick={() => setOpen(true)}>Cài đặt ngưỡng</button></div><p role="status">{status}</p>{open && <DeviceSettingsModal deviceId={deviceId} online={online} impactG={impactG} onClose={() => setOpen(false)} />}</section>;
}
