import { Cpu } from 'lucide-react';
export default function DeviceCard({ deviceId }) {
  return <article className="panel device-card" id="device"><div className="panel-heading"><div><p className="section-kicker">THIẾT BỊ</p><h2>{deviceId}</h2></div></div>
    <div className="device-hero"><div className="device-orb"><Cpu size={32} /></div><div><strong>Vòng tay thông minh</strong><p>Trạng thái thiết bị chưa xác định</p></div></div>
    <div className="device-details">{[['Pin', '--%'], ['MAC', 'Chưa có dữ liệu'], ['Wi-Fi', 'Chưa có dữ liệu'], ['Cập nhật lần cuối', 'Chưa có dữ liệu']].map(([label, value]) => <div key={label}><span>{label}<strong>{value}</strong></span></div>)}</div>
    <p className="subtitle">Đang chờ API thông tin thiết bị.</p>
  </article>;
}
