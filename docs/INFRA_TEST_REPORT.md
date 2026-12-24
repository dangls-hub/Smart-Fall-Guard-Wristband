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

## Kết quả kiểm thử hạ tầng và tải telemetry liên tục ngày 24 tháng 12 năm 2026

Môi trường thử trên Linux, Docker Engine (`eclipse-mosquitto:2` TLS 1.2 cổng `18883` và `postgres:17-alpine` cổng `15432` đặt `timezone=Asia/Ho_Chi_Minh`), chứng chỉ CA/SAN và database tạm trên `127.0.0.1` (đã dọn sạch container sau khi đo):

- `npm test` (unit test backend): **130/130** đạt. Kiểm tra tĩnh `docker compose config` (bản thường và bản TLS): đạt.
- `node scripts/check-mqtt-tls.cjs`: đạt toàn bộ kiểm tra TLS 1.2 (CA/SAN, từ chối CA/SAN sai, mật khẩu sai, ẩn danh và ACL cách ly chéo thiết bị).
- `npm run test:storage-postgres`: **7/7** đạt (nâng cấp `001`–`005`, rollback `002`, transaction ép UTC).
- `npm run test:postgres`: **3/3** đạt; `node --test backend/test/heartbeat.integration.js`: **1/1** đạt, heartbeat chuyển `OFFLINE` sau **13.872 ms** (`13,872 giây`).
- `npm run test:infra-postgres`: **1/1** đạt, **50/50** thiết bị TLS `ONLINE`, LWT **10/10** đạt (**22,8–26,3 ms**), đồng bộ bù **10/10** sự kiện lưu đúng 1 lần kèm **20** biên nhận `STORED`.
- **Thử tải telemetry liên tục 50 thiết bị qua Mosquitto TLS → Express → PostgreSQL 17** (10 nhịp × 2 giây ≈ 21,6 giây, tổng 500 gói telemetry + heartbeat):
  - **Nhịp rải đều (~25 gói/giây, mỗi thiết bị 2s/gói):** lưu **500/500** bản ghi vào `telemetry_logs` (**100%**), **50/50** thiết bị duy trì `ONLINE`. Mẫu `docker stats`: Mosquitto dùng **0,43–1,27% CPU, 12,43–13,56 MiB RAM**; PostgreSQL dùng **1,26–4,40% CPU, 105,1–108,7 MiB RAM**.
  - **Nhịp dồn đồng loạt (`Promise.all` 50 gói cùng lúc):** lưu **372/500** bản ghi (do `telemetryIngest` giới hạn tối đa 100 ghi DB đồng thời để bảo vệ pool kết nối và vẫn đẩy realtime Socket.io).

## Checklist kiểm thử trên bo thật ESP8266 (cần cắm bo để chốt số đo)

Các phép thử dưới đây không thể chạy bằng giả lập và cần Nam thực hiện trực tiếp khi cắm bo Wemos D1 mini ESP8266 vào mạng thử:

1. **Heartbeat timeout 10 lần trên bo thật (mục tiêu $\le 15$ giây):**
   - Đảm bảo bo đang `ONLINE` trên `GET /api/devices`, rút nguồn đột ngột bo ESP8266 (hoặc ngắt cấp nguồn USB) và bấm giờ tới lúc backend ghi `OFFLINE` trong PostgreSQL. Lặp lại **10 lần** và ghi bảng `Lần 1..10` + trung bình/tối đa.
2. **LWT khi mất Wi-Fi trên bo thật:**
   - Tắt Wi-Fi/Access Point khi bo đang kết nối MQTT TLS; ghi mốc tắt Wi-Fi và mốc broker phát bản tin LWT `OFFLINE` (backend giữ nguyên `last_seen`).
3. **Dừng broker riêng & Ngắt Wi-Fi 5 phút (gửi bù 10/10 sự kiện):**
   - Chạy `docker compose -f docker-compose.yml -f docker-compose.tls.yml stop mosquitto` trong 5 phút (hoặc ngắt router Wi-Fi 5 phút).
   - Kích hoạt **10 sự kiện** trên bo để lưu vào LittleFS, sau đó bật lại broker/Wi-Fi.
   - Xác nhận bo gửi bù qua `sync` đủ **10/10** sự kiện, nhận đủ **10** `event_ack` (`STORED`), PostgreSQL có đúng 10 dòng `is_synced = true` không trùng lặp.
4. **Kiểm tra mất ACK & hàng đợi đầy trên bo:**
   - Giả lập mất ACK giữa chừng hoặc ngắt nguồn khi đang ghi LittleFS để xác nhận không mất toàn bộ hàng đợi và không nhân bản bản ghi khi gửi lại cùng `event_id`.
