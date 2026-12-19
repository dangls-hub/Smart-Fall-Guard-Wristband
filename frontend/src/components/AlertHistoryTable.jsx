export default function AlertHistoryTable({ alerts = [], resolved = [] }) {
  return <section className="panel alert-table" id="alerts"><div className="panel-heading"><div><p className="section-kicker">NHẬT KÝ TRONG PHIÊN</p><h2>Cảnh báo gần đây</h2></div></div>
    {!alerts.length ? <div className="empty-alerts">Chưa nhận được cảnh báo nào trong phiên này.</div> : <div className="table-scroll"><table><caption>Các cảnh báo nhận qua realtime, tối đa 100 sự kiện</caption><thead><tr><th>Thiết bị</th><th>Nhận lúc</th><th>Gia tốc đỉnh</th><th>Trạng thái</th></tr></thead><tbody>{alerts.map(a => <tr key={a.event_id}><td>{a.device_id}</td><td>{new Date(a.received_at).toLocaleString('vi-VN')}</td><td>{Number.isFinite(a.svm_peak) ? `${a.svm_peak.toFixed(2)} g` : '--'}</td><td>{resolved.includes(a.event_id) ? 'Đã hỗ trợ' : 'Cần hỗ trợ'}</td></tr>)}</tbody></table></div>}
  </section>;
}
