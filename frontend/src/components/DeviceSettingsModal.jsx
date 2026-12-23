import { useEffect, useRef, useState } from 'react';
import { sendCommand, waitForCommand } from '../lib/simulator.js';
import { SERVER_URL } from '../hooks/useSocket.js';

const fields = [
  { key: 'impact_g', label: 'Va chạm (g)', min: 1.5, max: 7.5 },
  { key: 'free_fall_g', label: 'Rơi tự do (g)', min: 0.1, max: 1 },
  { key: 'posture_deg', label: 'Đổi tư thế (°)', min: 15, max: 90 },
  { key: 'inactivity_ms', label: 'Bất động (ms)', min: 1000, max: 10000, step: 1 },
];

const resultText = {
  ACKED: 'Vòng tay đã áp dụng và lưu cấu hình.',
  REJECTED: 'Vòng tay từ chối cấu hình.',
  FAILED: 'Gửi cấu hình thất bại.',
  TIMEOUT: 'Hết thời gian chờ vòng tay xác nhận.',
};

export default function DeviceSettingsModal({ deviceId, online, impactG, refresh, onClose }) {
  const dialog = useRef(null);
  const activeRequest = useRef(null);
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const hasValues = Object.values(values).some(value => value !== '');

  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current;
    element.showModal();
    return () => {
      activeRequest.current?.abort();
      element.close();
      previous?.focus();
    };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy || !online || !hasValues) return;
    const params = Object.fromEntries(Object.entries(values)
      .filter(([, value]) => value !== '').map(([key, value]) => [key, Number(value)]));
    const request = new AbortController();
    activeRequest.current = request;
    setBusy(true);
    setMessage('Đang gửi cấu hình…');
    let sent = false;
    try {
      const command = await sendCommand(SERVER_URL, deviceId, 'CONFIG_THRESHOLD', params, request.signal);
      sent = true;
      refresh();
      setMessage('Đã gửi. Đang chờ vòng tay xác nhận…');
      const result = await waitForCommand(SERVER_URL, deviceId, command, request.signal);
      refresh();
      setMessage(resultText[result.status]);
      if (result.status === 'ACKED') setValues({});
    } catch (error) {
      if (!request.signal.aborted) setMessage(sent ? 'Chưa đọc được xác nhận từ vòng tay.' : `Chưa gửi được cấu hình. ${error.message}`);
    } finally {
      if (!request.signal.aborted) setBusy(false);
      activeRequest.current = null;
    }
  }

  return <dialog ref={dialog} className="settings-modal" aria-labelledby="settings-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <form onSubmit={submit}>
      <h2 id="settings-title">Ngưỡng phát hiện ngã</h2>
      <p>{deviceId}{!online && ' · Đang offline'}</p>
      {Number.isFinite(impactG) && <p>Ngưỡng va chạm bo báo lần cuối là {impactG.toLocaleString('vi-VN')} g.</p>}
      <p>Để trống những ngưỡng muốn giữ nguyên.</p>
      <div className="threshold-fields">
        {fields.map(({ key, label, min, max, step = 'any' }) => <label key={key}>
          {label}
          <input type="number" min={min} max={max} step={step} value={values[key] ?? ''} disabled={busy}
            placeholder={`${min.toLocaleString('vi-VN')}–${max.toLocaleString('vi-VN')}`}
            onChange={event => setValues({ ...values, [key]: event.target.value })} />
        </label>)}
      </div>
      <div className="tool-actions">
        <button disabled={busy || !online || !hasValues}>Gửi cấu hình</button>
        <button type="button" onClick={onClose}>Đóng</button>
      </div>
      <p role="status">{message}</p>
    </form>
  </dialog>;
}
