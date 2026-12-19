# Báo cáo hạ tầng — ĐÃ KIỂM THỬ MỘT PHẦN

Người phụ trách: Trần Đình Nam. Ghi commit, ngày, máy chủ, phiên bản Docker/Mosquitto/PostgreSQL, cấu hình mạng và đường dẫn log.

| Ca thử | Điều kiện đạt | Kết quả |
|---|---|---|
| Auth/ACL | Anonymous/sai mật khẩu bị từ chối; thiết bị không truy cập chéo | Xem nghiệm thu MQTT local 28/10 trong VALIDATION.md và kết quả TLS 24/11 bên dưới |
| TLS | CA và SAN đúng thành công; sai CA/SAN bị từ chối | Đã kiểm thử trên Mosquitto thật qua loopback ngày 24/11 |
| PostgreSQL init | Schema được tạo trên data directory rỗng, restart giữ dữ liệu | 19/12: Compose tạo bốn bảng trên volume mới. Bản ghi thử còn sau khi restart PostgreSQL |
| 50 kết nối | Tài khoản riêng, heartbeat cùng lúc, ghi CPU/RAM | 19/12: 50/50 thiết bị mô phỏng online trong hai lượt thử TLS |
| Offline 10 sự kiện | Đủ 10 bản ghi duy nhất sau reconnect, ACK sau commit | 19/12: 10/10 ở backend thử, gửi hai lần nhận 20 ACK |
| Mất ACK/restart | Retry cùng event_id không nhân bản sự kiện/webhook | Đã thử gửi lặp cùng ID. Chưa thử reboot bo hoặc cắt nguồn khi ghi flash |
| Queue đầy/cắt nguồn lúc ghi | Chính sách rõ ràng, không làm mất toàn queue | Chưa thử |
| Heartbeat | Đo 10 lần trên bo, mục tiêu ≤15 giây | 19/12: 13,835 giây ở một ca TCP giả lập với PostgreSQL thật. Chưa đo trên bo |
| LWT | Đo riêng thời gian theo keepalive | 19/12: 10/10 lần đóng socket đột ngột qua Mosquitto TLS, khoảng 29,3–32,6 ms qua hai lượt. Chưa đo khi mất Wi-Fi |

Thời gian mạng mất không có cảnh báo từ xa qua Wi-Fi. Phân biệt thời điểm ngã và thời điểm đồng bộ; không ghi đồng bộ bù là cảnh báo thời gian thực thành công.

Kiểm tra Compose tĩnh không thay thế các ca thử trong bảng.

Bằng chứng SP1-INF-02 ngày 04/11/2026: xem [VALIDATION.md](VALIDATION.md#sp1-inf-02--04112026). Bộ test PostgreSQL đọc schema và kiểm tra helper, không restart CSDL hoặc sửa dữ liệu bền vững.

## Spiral 2 — 24/11/2026

- Môi trường thử độc lập trên Linux, Node.js 22.22.1, Docker Engine 29.10.0, Compose 5.8.0, Mosquitto 2.1.4 và PostgreSQL 17 Alpine. TLS mở cổng 8883 trên loopback và PostgreSQL dùng cổng loopback riêng. Không dùng cơ sở dữ liệu hay chứng chỉ triển khai của nhóm.
- **SP2-INF-01.** Backend và hai tài khoản thiết bị kết nối được với CA và SAN đúng. Broker/client từ chối CA sai, SAN sai, sai mật khẩu và kết nối ẩn danh. Cả hai thiết bị gửi được năm loại bản tin lên backend và chỉ nhận lệnh/ACK của chính mình. Broker chặn ghi chéo, thiết bị phát lệnh/ACK và backend ghi vào nhánh thiết bị dành riêng cho tên backend. Chạy lại bằng `node --env-file=.env scripts/check-mqtt-tls.cjs`. Xem [DEPLOYMENT.md](DEPLOYMENT.md).
- **SP2-INF-02.** Express nhận heartbeat qua Mosquitto TLS thật, ghi ONLINE vào PostgreSQL, bỏ qua bản tin retained phát lại và bản tin có ID khác topic. Khi dừng gửi, CSDL chuyển sang OFFLINE sau **19,706 giây**. API khung vẫn phản hồi HTTP 501. `npm test` trong backend đạt **23/23**. Kiểm thử riêng với MQTT giả lập qua TCP và PostgreSQL thật đạt, quan sát OFFLINE sau **19,742 giây** và xác nhận giữ nguyên `last_seen`.
- Ngưỡng 15 giây và chu kỳ quét 5 giây cho khoảng phát hiện danh nghĩa 15–20 giây tính từ heartbeat cuối, cộng trễ xử lý và truy vấn. Giữ đồng hồ backend và PostgreSQL đồng bộ, và dùng UTC cho các giá trị `last_seen` đã lưu. Kiểm thử 10 lần trên bo và chỉ tiêu ≤15 giây vẫn thuộc nghiệm thu. Thời gian LWT cần được đo riêng khi triển khai Spiral 3.

Để chạy lại bài PostgreSQL, tạo database thử trên `127.0.0.1` với tiền tố `fallguard_heartbeat_` và nạp `database/schema.sql`. Từ `backend`, đặt `HEARTBEAT_TEST_DB` và `POSTGRES_DB` bằng tên database thử, đặt `DB_HOST=127.0.0.1` cùng cổng và thông tin đăng nhập tương ứng, rồi chạy `node --test test/heartbeat.integration.js`.

## Rà soát tích hợp hạ tầng ngày 19 tháng 12 năm 2026

Nhánh thử `feat/nam-infra-integration`, dựa trên `1156338`. Môi trường Windows, Node.js 22.19.0, Docker Engine 29.1.2, Mosquitto 2.1.4 và PostgreSQL 17 Alpine với timezone máy chủ `Asia/Ho_Chi_Minh`. Broker và CSDL chỉ mở cổng thử trên loopback. CA, khóa, mật khẩu và dữ liệu được tạo riêng cho lượt thử.

- `npm test` đạt 108/108. Bộ thử PostgreSQL cho storage đạt 7/7, kiểm tra upgrade từ schema cũ qua 001/002/003, chạy lại migration, rollback 002 và transaction. API, alert và command đều qua 6/6 ca mỗi bộ. Migration 004 từ nhánh telemetry/simulator chạy hai lần trên schema thử có 002 và 003, giữ được cả bảng `simulator_runs` lẫn index telemetry.
- `check-mqtt-tls.cjs` xác nhận TLS xác minh CA và SAN, xác thực bằng tài khoản riêng và ACL cho hai thiết bị. Kiểm tra từ chối CA/SAN sai, mật khẩu sai, anonymous và truy cập chéo đều đạt.
- Project Compose thử khởi động cả Mosquitto và PostgreSQL với volume mới. PostgreSQL tự tạo bốn bảng. Sau `restart postgres`, truy vấn vẫn thấy dữ liệu thử đã ghi.
- `test:infra-postgres` chạy hai lượt. Mỗi lượt có 50 thiết bị gửi heartbeat mỗi 5 giây, trong cửa sổ khoảng 15 giây. Ba mẫu `docker stats` ở lượt thứ hai ghi nhận broker dùng **0,02–0,03% CPU và 5,223 MiB RAM**, PostgreSQL dùng **0,04–0,20% CPU và 88,05–88,96 MiB RAM**. Đây là tải heartbeat ngắn trên máy thử. Tải telemetry liên tục và ngưỡng thông lượng chưa được đo.
- LWT trên broker thật được đo từ lúc client đóng socket tới lúc đọc thấy OFFLINE trong CSDL. `last_seen` giữ nguyên. Ca heartbeat với peer MQTT qua TCP gửi một heartbeat rồi im lặng để đo timeout riêng.
- Sau khi kết nối lại, client thử gửi 10 sự kiện giả lập với `occurred_at` lùi 5 phút. Hai lượt gửi cùng ID nhận đủ 20 ACK `STORED`, CSDL có đúng 10 dòng, `is_synced = true` và giữ riêng hai mốc xảy ra và tiếp nhận. Cần bo thật để thử ngắt Wi-Fi 5 phút, lưu vào flash và gửi lại sau reboot.

Để lặp lại bài tải, tạo database trống `fallguard_infra_*` đã nạp `database/schema.sql`, đặt các biến `POSTGRES_*`, `DB_HOST=127.0.0.1` và `DB_PORT`. Dùng broker thử TLS trên `127.0.0.1` với [ACL dự án](../broker/acl.conf) và các biến `MQTT_*` của backend. Tạo 50 tài khoản thử từ `nam_load_01` tới `nam_load_50` dùng cùng mật khẩu thử qua biến `MQTT_LOAD_PASSWORD`. Chạy `npm run test:infra-postgres` trong `backend` và lấy mẫu `docker stats` khi thấy log `50 authenticated devices ONLINE`. Dùng database trống cho mỗi lượt.
