import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
export default function RealtimeChart({ points = [], impactReference }) {
  if (!points.length) return <div className="chart-empty-state">Đang chờ dữ liệu ax, ay, az và SVM từ thiết bị.</div>;
  const yDomain = Number.isFinite(impactReference)
    ? ['auto', max => Math.max(max, impactReference + 0.2)]
    : undefined;
  return <div className="realtime-chart" role="img" aria-label={`Biểu đồ gia tốc, ${points.length} điểm gần nhất, đơn vị g`}>
    <ResponsiveContainer width="100%" height="100%"><LineChart data={points} margin={{ top: 15, right: 15, bottom: 5, left: 0 }}>
      <CartesianGrid stroke="#204049" strokeDasharray="3 3" />
      <XAxis dataKey="received" tickFormatter={v => new Date(v).toLocaleTimeString('vi-VN')} stroke="#8daab3" minTickGap={45} />
      <YAxis unit=" g" stroke="#8daab3" width={55} domain={yDomain} />
      <Tooltip labelFormatter={v => new Date(v).toLocaleTimeString('vi-VN')} contentStyle={{ background: '#102b33', border: '1px solid #345762' }} />
      {[['ax', '#ff675b'], ['ay', '#54ec9d'], ['az', '#548cff'], ['svm', '#f8cf55']].map(([key, color]) => <Line key={key} name={key.toUpperCase()} dataKey={key} stroke={color} dot={false} strokeWidth={2} isAnimationActive={false} />)}
      {points.some(point => Number.isFinite(point.svm_max)) && <Line name="Đỉnh SVM" dataKey="svm_max" stroke="#f896d2" dot={{ r: 2 }} strokeWidth={2} isAnimationActive={false} />}
      {points.some(point => Number.isFinite(point.impact_g)) && <Line name="Ngưỡng va chạm" dataKey="impact_g" type="stepAfter" stroke="#dce7eb" strokeDasharray="5 4" dot={false} isAnimationActive={false} />}
      {Number.isFinite(impactReference) && <ReferenceLine y={impactReference} stroke="#dce7eb" strokeDasharray="5 4" ifOverflow="extendDomain" />}
    </LineChart></ResponsiveContainer>
  </div>;
}
