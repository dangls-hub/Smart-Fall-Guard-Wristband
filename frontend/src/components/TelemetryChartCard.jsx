import RealtimeChart from './RealtimeChart.jsx';

const DEFAULT_IMPACT_G = 2.8;
const formatG = value => `${value.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} g`;

export default function TelemetryChartCard({ points = [], alerts = [] }) {
  const windowPoints = points.filter(point => Number.isFinite(point.svm_max));
  const peak = windowPoints.length ? Math.max(...windowPoints.map(point => point.svm_max)) : null;
  const latest = points.at(-1);
  const threshold = latest?.impact_g;
  const thresholdReported = Number.isFinite(threshold);
  const lastAlert = alerts.find(alert => Number.isFinite(alert.svm_peak));
  return <article className="panel telemetry-card">
    <div className="panel-heading"><div><p className="section-kicker">TELEMETRY</p><h2>Gia tốc thời gian thực</h2></div><span className="waiting-badge">{points.length}/20 điểm</span></div>
    <p className="telemetry-note">Bo đọc 50 mẫu/giây. Web nhận khoảng 1 điểm mỗi 2 giây.{latest?.sample_count ? ` Điểm mới nhất tổng hợp ${latest.sample_count} mẫu.` : ''}</p>
    <dl className="telemetry-summary">
      <div><dt>{thresholdReported ? 'Ngưỡng va chạm mới nhất' : 'Ngưỡng va chạm mặc định'}</dt><dd>{formatG(thresholdReported ? threshold : DEFAULT_IMPACT_G)}</dd></div>
      {peak !== null && <div><dt>Đỉnh SVM trong biểu đồ</dt><dd>{formatG(peak)}</dd></div>}
      {lastAlert && <div><dt>Đỉnh cảnh báo gần nhất</dt><dd>{formatG(lastAlert.svm_peak)}</dd></div>}
    </dl>
    <RealtimeChart points={points} impactReference={thresholdReported ? undefined : DEFAULT_IMPACT_G} />
    <div className="legend">
      {[['ax', '#ff675b'], ['ay', '#54ec9d'], ['az', '#548cff'], ['SVM', '#f8cf55']].map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}
      {peak !== null && <span><i style={{ background: '#f896d2' }} />Đỉnh SVM</span>}
      <span><i className="threshold-key" />{thresholdReported ? 'Ngưỡng va chạm' : 'Ngưỡng mặc định'}</span>
    </div>
  </article>;
}
