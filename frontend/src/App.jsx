import VirtualSimulator from './components/VirtualSimulator.jsx';
import DeviceControls from './components/DeviceControls.jsx';
import EvaluationPanel from './components/EvaluationPanel.jsx';
import LatencyPanel from './components/LatencyPanel.jsx';
import { Activity, BellRing, Cloud, LayoutDashboard, ShieldCheck } from 'lucide-react';
import AlertHistoryTable from './components/AlertHistoryTable.jsx';
import DeviceCard from './components/DeviceCard.jsx';
import TelemetryChartCard from './components/TelemetryChartCard.jsx';
import EmergencyModal from './components/EmergencyModal.jsx';
import { useSocket } from './hooks/useSocket.js';
import { nextEmergency } from './lib/dashboardData.js';
import './styles.css';
export default function App() {
  const deviceId = import.meta.env.VITE_DEVICE_ID || 'esp32_001';
  const { connected, points, alerts, error, device, commands, updatedAt, apiErrors, refresh, resolveLocal } = useSocket(deviceId);
  const active = nextEmergency(alerts);
  return <div className="app-shell">
    <aside className="sidebar" aria-label="Điều hướng chính">
      <div className="brand"><div className="brand-mark"><ShieldCheck size={24} /></div><div><strong>Fall-Guard</strong><span>WRISTBAND</span></div></div>
      <nav><a className="nav-item active" href="#dashboard" aria-label="Tổng quan"><LayoutDashboard size={19} />Tổng quan</a><a className="nav-item" href="#device" aria-label="Thiết bị"><Activity size={19} />Thiết bị</a><a className="nav-item" href="#alerts" aria-label="Cảnh báo"><BellRing size={19} />Cảnh báo <b>{alerts.length}</b></a></nav>
      <div className="sidebar-footer">Giám sát an toàn</div>
    </aside>
    <main className="dashboard" id="dashboard">
      <header className="topbar"><div><p className="eyebrow">NHÓM 4 · GEHIHI</p><h1>Trung tâm giám sát</h1><p className="subtitle">Theo dõi an toàn cho vòng tay Smart Fall-Guard.</p></div><div className="cloud-status" role="status"><Cloud size={18} />{connected ? 'Realtime đã kết nối' : 'Realtime chưa kết nối'}</div></header>
      {error && <p className="connection-notice" role="status">{error} Dữ liệu trên màn hình có thể chưa được cập nhật.</p>}
      <div className="tool-actions"><button className="refresh-button" onClick={refresh}>Làm mới dữ liệu</button></div>{apiErrors.length > 0 && <div className="connection-notice" role="status">Dữ liệu API có thể cũ: {apiErrors.join('; ')}</div>}<section className="stats-grid" aria-label="Thông tin nhanh">
        <div className="stat-card"><span>THIẾT BỊ THEO DÕI</span><strong>01</strong><small>{deviceId}</small></div>
        <div className="stat-card"><span>CẢNH BÁO ĐÃ TẢI</span><strong>{alerts.length}</strong><small>{alerts.filter(a => !a.is_resolved).length} chưa xử lý</small></div>
        <div className="stat-card"><span>ĐIỂM GIA TỐC</span><strong>{points.length}<em> / 20</em></strong><small>{points.length ? 'Cửa sổ dữ liệu gần nhất' : 'Chờ dữ liệu cảm biến'}</small></div>
      </section>
      <section className="content-grid"><DeviceCard deviceId={deviceId} device={device} updatedAt={updatedAt} /><TelemetryChartCard points={points} alerts={alerts} /></section>
      <AlertHistoryTable alerts={alerts} onResolved={resolveLocal} />
      <DeviceControls deviceId={deviceId} commands={commands} refresh={refresh} online={device?.status === 'ONLINE'} impactG={points.at(-1)?.impact_g} />
      <VirtualSimulator deviceId={deviceId} /><EvaluationPanel /><LatencyPanel />
    </main>
    {active && <EmergencyModal key={active.key} alert={active} onResolved={resolveLocal} />}
  </div>;
}
