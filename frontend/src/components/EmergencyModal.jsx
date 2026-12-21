import { useEffect, useRef, useState } from 'react';
import { SERVER_URL } from '../hooks/useSocket.js';
import { resolveAlert } from '../lib/dashboardData.js';
export default function EmergencyModal({ alert, onResolved }) {
  const dialog = useRef(null);
  const audio = useRef(null);
  const [sound, setSound] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function enableSound() {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error();
      if (!audio.current) {
        const context = new Context();
        const gain = context.createGain();
        const oscillator = context.createOscillator();
        gain.gain.value = 0.08;
        oscillator.frequency.value = 740;
        oscillator.connect(gain).connect(context.destination);
        oscillator.start();
        audio.current = context;
      }
      await audio.current.resume();
      setSound(audio.current.state === 'running');
    } catch { setSound(false); }
  }
  useEffect(() => {
    const previous = document.activeElement;
    const modal = dialog.current;
    modal.showModal();
    void enableSound();
    return () => { modal.close(); void audio.current?.close(); audio.current = null; previous?.focus(); };
  }, []);
  async function resolve() {
    setBusy(true);
    setMessage('');
    try {
      await resolveAlert(SERVER_URL, alert);
      onResolved(alert.key);
    } catch { setMessage('Chưa xác nhận được với máy chủ. Cảnh báo vẫn đang mở; vui lòng thử lại.'); }
    finally { setBusy(false); }
  }
  const simulated = alert.source === 'simulator';
  const phone = simulated ? null : import.meta.env.VITE_CONTACT_PHONE;
  const time = new Date(alert.occurred_at || alert.received_at);
  return <dialog ref={dialog} className="emergency-modal" aria-labelledby="emergency-title" aria-describedby="emergency-description" onCancel={event => event.preventDefault()}>
    <div className="emergency-content"><p className="section-kicker">CẢNH BÁO KHẨN CẤP</p><h2 id="emergency-title">Phát hiện té ngã</h2>
      <p id="emergency-description">{simulated ? 'Cảnh báo mô phỏng dùng để kiểm tra hệ thống.' : 'Kiểm tra tình trạng người đeo và liên hệ người hỗ trợ.'}</p>
      <dl><dt>Thiết bị</dt><dd>{alert.device_id}</dd><dt>Gia tốc đỉnh</dt><dd>{Number.isFinite(alert.svm_peak) ? `${alert.svm_peak.toFixed(2)} g` : 'Chưa có dữ liệu'}</dd><dt>Thời gian</dt><dd>{Number.isNaN(time.getTime()) ? 'Chưa xác định' : time.toLocaleString('vi-VN')}</dd></dl>
      <div className="emergency-actions"><button onClick={resolve} disabled={busy}>{busy ? 'Đang xác nhận…' : 'Xác nhận đã hỗ trợ'}</button>{phone ? <a href={`tel:${phone}`}>Gọi người hỗ trợ</a> : simulated ? null : <span>Chưa cấu hình số người hỗ trợ.</span>}</div>
      <button className="text-button" onClick={async () => { if (sound) { await audio.current?.suspend(); setSound(false); } else await enableSound(); }}>{sound ? 'Tắt âm báo' : 'Bật âm báo'}</button>
      {!sound && <p>Trình duyệt có thể yêu cầu bấm “Bật âm báo” để phát âm thanh.</p>}<p role="status">{message}</p>
    </div>
  </dialog>;
}
