import RealtimeChart from './RealtimeChart.jsx';
export default function TelemetryChartCard({ points = [] }) {
  return <article className="panel telemetry-card">
    <div className="panel-heading"><div><p className="section-kicker">TELEMETRY</p><h2>Gia tốc thời gian thực</h2></div><span className="waiting-badge">{points.length}/20 mẫu</span></div>
    <RealtimeChart points={points} />
    <div className="legend">{[['ax', '#ff675b'], ['ay', '#54ec9d'], ['az', '#548cff'], ['SVM', '#f8cf55']].map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}</div>
  </article>;
}
