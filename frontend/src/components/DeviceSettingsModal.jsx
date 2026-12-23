import { useEffect, useRef, useState } from 'react';
import { sendCommand } from '../lib/simulator.js';
import { SERVER_URL } from '../hooks/useSocket.js';
export default function DeviceSettingsModal({ deviceId, commands = [], refresh, onClose }) {
  const dialog = useRef();
  const [impact, setImpact] = useState('2.8');
  const [busy, setBusy] = useState(false);
  const [commandId, setCommandId] = useState(null);
  const [message, setMessage] = useState('');
  useEffect(() => { const previous = document.activeElement; const element = dialog.current; element.showModal(); return () => { element.close(); previous?.focus(); }; }, []);
  async function submit(event) {
    event.preventDefault(); setBusy(true);
    try {
      const result = await sendCommand(SERVER_URL, deviceId, 'CONFIG_THRESHOLD', { impact_g: Number(impact) });
      setCommandId(result.command_id); refresh(); setMessage(`Máy chủ nhận lệnh ${result.command_id}; chờ thiết bị xác nhận áp dụng.`);
    } catch (error) { setMessage(`Chưa gửi được: ${error.message}`); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="settings-modal" aria-labelledby="settings-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}><form onSubmit={submit}><h2 id="settings-title">Ngưỡng va chạm</h2><p>{deviceId}. Giá trị cần được hiệu chỉnh bằng dữ liệu đo và firmware hỗ trợ.</p><label>Gia tốc va chạm (g)<input required type="number" min="1.5" max="7.5" step="0.1" value={impact} onChange={event => setImpact(event.target.value)} /></label><div className="tool-actions"><button disabled={busy}>Gửi cấu hình</button><button type="button" disabled={busy} onClick={onClose}>Đóng</button></div><p role="status">{message}</p>{commandId && <p>Trạng thái backend: {commands.find(command => command.command_id === commandId)?.status || 'Đang tải'}</p>}</form></dialog>;
}

