import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
export default function RealtimeChart({ points = [] }) {
  if (!points.length) return <div className="chart-empty-state">Đang chờ dữ liệu ax, ay, az và SVM từ thiết bị.</div>;
  return <div className="realtime-chart" role="img" aria-label={`Biểu đồ gia tốc, ${points.length} mẫu gần nhất, đơn vị g`}>
    <ResponsiveContainer width="100%" height="100%"><LineChart data={points} margin={{ top: 15, right: 15, bottom: 5, left: 0 }}>
      <CartesianGrid stroke="#204049" strokeDasharray="3 3" />
      <XAxis dataKey="received" tickFormatter={v => new Date(v).toLocaleTimeString('vi-VN')} stroke="#8daab3" minTickGap={45} />
      <YAxis unit=" g" stroke="#8daab3" width={55} />
      <Tooltip labelFormatter={v => new Date(v).toLocaleTimeString('vi-VN')} contentStyle={{ background: '#102b33', border: '1px solid #345762' }} />
      {[['ax', '#ff675b'], ['ay', '#54ec9d'], ['az', '#548cff'], ['svm', '#f8cf55']].map(([key, color]) => <Line key={key} name={key.toUpperCase()} dataKey={key} stroke={color} dot={false} strokeWidth={2} isAnimationActive={false} />)}
    </LineChart></ResponsiveContainer>
  </div>;
}
