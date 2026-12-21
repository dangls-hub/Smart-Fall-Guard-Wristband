import { Cpu } from 'lucide-react';

export default function DeviceCard({ deviceId, device }) {
  const lastSeen = device?.last_seen ? new Date(device.last_seen).toLocaleString('vi-VN') : 'Chưa có dữ liệu';
  const status = device ? (device.status === 'ONLINE' ? 'Đang online' : 'Đang offline') : 'Chưa thấy thiết bị';
  return <article className="panel device-card" id="device">
    <div className="panel-heading"><div><p className="section-kicker">THIẾT BỊ</p><h2>{deviceId}</h2></div></div>
    <div className="device-hero"><div className="device-orb"><Cpu size={32} /></div>
      <div><strong>Vòng tay thông minh</strong><p>{status}</p></div>
    </div>
    <div className="device-details">
      <div><span>MAC</span><strong>{device?.mac_address || 'Chưa có dữ liệu'}</strong></div>
      <div><span>Heartbeat cuối</span><strong>{lastSeen}</strong></div>
    </div>
  </article>;
}
