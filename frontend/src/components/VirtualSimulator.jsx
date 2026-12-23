import { useEffect, useRef, useState } from 'react';
import RealtimeChart from './RealtimeChart.jsx';
import { scenarioSamples } from '../lib/simulator.js';
import { SERVER_URL } from '../hooks/useSocket.js';
export default function VirtualSimulator({ deviceId }) {
  const [points, setPoints] = useState([]);
  const [offline, setOffline] = useState(false);
  const [queue, setQueue] = useState([]);
  const [status, setStatus] = useState('Chọn kịch bản để xem tín hiệu mô phỏng.');
  const [running, setRunning] = useState(false);
  const [sending, setSending] = useState(false);
  const timer = useRef();
  const buffer = useRef([]);
  const alertBuffer = useRef(null);
  useEffect(() => () => clearInterval(timer.current), []);
  function run(kind) {
    clearInterval(timer.current);
    const samples = scenarioSamples(kind, deviceId, crypto.randomUUID());
    alertBuffer.current = (kind === 'back' || kind === 'front') ? {
      event_id: `sim-${samples[0].run_id}`,
      device_id: deviceId, event: 'FALL_CONFIRMED', source: 'simulator',
      occurred_at: new Date().toISOString(), svm_peak: Math.max(...samples.map(sample => sample.svm)),
      pitch: samples.at(-1)?.pitch ?? null,
    } : null;
    buffer.current = [];
    setPoints([]); setRunning(true);
    let index = 0;
    timer.current = setInterval(() => {
      const sample = { ...samples[index++], received: Date.now() };
      buffer.current.push(sample);
      setPoints(previous => [...previous, sample].slice(-20));
      if (index === samples.length) {
        clearInterval(timer.current); setRunning(false);
        if (offline) {
          setQueue(previous => [...previous, { run_id: samples[0].run_id, source: 'simulator', samples, alert: alertBuffer.current }].slice(-10));
          setStatus('Đã đệm lượt mô phỏng trong RAM, tối đa 10 lượt; đóng trang sẽ mất dữ liệu.');
        } else setStatus('Đã chạy xong. Có thể gửi lượt này tới backend thử nghiệm.');
      }
    }, 200);
  }
  async function upload() {
    const runs = queue.length ? queue : buffer.current.length ? [{ run_id: buffer.current[0].run_id, source: 'simulator', samples: buffer.current, alert: alertBuffer.current }] : [];
    if (!runs.length) return;
    setSending(true);
    try {
      for (const run of runs) {
        const { alert, ...storedRun } = run;
        const response = await fetch(`${SERVER_URL}/api/simulator/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(storedRun), signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const receipt = await response.json();
        if (receipt.run_id !== run.run_id || receipt.status !== 'STORED') throw new Error('Thiếu xác nhận lưu từ backend');
        if (alert) {
          const alertResponse = await fetch(`${SERVER_URL}/api/simulator/alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(alert), signal: AbortSignal.timeout(10000) });
          const alertReceipt = await alertResponse.json();
          if (!alertResponse.ok || alertReceipt?.data?.event_id !== alert.event_id) throw new Error('Backend chưa nhận alert mô phỏng');
        }
        setQueue(previous => previous.filter(item => item.run_id !== run.run_id));
      }
      setStatus('Backend đã xác nhận lưu dữ liệu; kịch bản ngã đã chạy qua luồng alert mô phỏng.');
    } catch (error) { setStatus(`Chưa gửi thành công: ${error.message}. Dữ liệu đệm được giữ lại.`); }
    finally { setSending(false); }
  }
  return <section className="panel tool-panel" id="simulator"><p className="section-kicker">PHÒNG MÔ PHỎNG</p><h2>ESP8266 D1 mini + MPU6050</h2>
    <p>Dữ liệu tổng hợp để kiểm tra giao diện. Kịch bản không chạy thuật toán phát hiện ngã và không được tính vào KPI phần cứng.</p>
    <div className="tool-actions">{[['walk', 'Đi bộ'], ['back', 'Ngã về sau'], ['front', 'Ngã về trước'], ['clap', 'Vỗ tay / vung tay']].map(([kind, label]) => <button key={kind} disabled={running || sending} onClick={() => run(kind)}>{label}</button>)}</div>
    <label><input type="checkbox" checked={offline} disabled={running || sending} onChange={e => setOffline(e.target.checked)} /> Giả lập mất Wi-Fi và đệm dữ liệu</label>
    <RealtimeChart points={points} />
    <button disabled={offline || running || sending || (!queue.length && !buffer.current.length)} onClick={upload}>{sending ? 'Đang gửi…' : `Gửi dữ liệu thử nghiệm (${queue.length} lượt đệm)`}</button><p role="status">{status}</p>
  </section>;
}
