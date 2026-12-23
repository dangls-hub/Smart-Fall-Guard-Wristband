import { Cpu } from 'lucide-react';
const formatTime = value => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString('vi-VN') : 'Chưa có dữ liệu';
export default function DeviceCard({ deviceId, device, updatedAt }) {
  const battery = typeof device?.battery_level === 'number' ? `${device.battery_level}% (API)` : '--%';
  return <article className="panel device-card" id="device"><div className="panel-heading"><div><p className="section-kicker">THIẾT BỊ</p><h2>{deviceId}</h2></div></div>
    <div className="device-hero"><div className="device-orb"><Cpu size={32} /></div><div><strong>Vòng tay thông minh</strong><p>{device ? device.status === 'ONLINE' ? 'Trực tuyến' : 'Ngoại tuyến' : 'Chưa tìm thấy thiết bị trong dữ liệu API'}</p></div></div>
    <div className="device-details">{[['Pin', battery], ['MAC', device?.mac_address || 'Chưa có dữ liệu'], ['Lần cuối nhận tín hiệu', formatTime(device?.last_seen)], ['Đọc API lúc', formatTime(updatedAt)]].map(([label, value]) => <div key={label}><span>{label}<strong>{value}</strong></span></div>)}</div>
    <p className="subtitle">Mức pin do API cung cấp có thể là giá trị mặc định cho tới khi firmware đo pin.</p>
  </article>;
}
