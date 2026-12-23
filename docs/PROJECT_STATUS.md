# Tiến độ Smart Fall-Guard

## Prototype ESP8266 sau tích hợp dashboard

Bo thật đã gửi telemetry và nhận lệnh qua MQTT/TLS. Lượt thử xác nhận một cảnh báo giữ qua reset, gửi bù vào PostgreSQL và nhận ACK `STORED`. Dashboard hiển thị đỉnh gia tốc của mỗi gói và ngưỡng do bo báo. Hộp cài đặt gửi các ngưỡng qua MQTT và hiển thị trạng thái ACK của thiết bị. [Biên bản thử phần cứng](delivery/FINAL_HARDWARE_VALIDATION.md) · [Migration telemetry](DATABASE.md#migration-005--cực-trị-gia-tốc-trên-dashboard)

Đo pin 24 giờ, bộ 50 ca có nhãn và đo độ trễ toàn tuyến vẫn cần dữ liệu thực nghiệm.

## Cập nhật phần mềm ngày 21/12/2026

Đã tích hợp firmware ESP8266, hàng đợi LittleFS, máy trạng thái và MQTT/TLS. Dashboard đọc cấu hình thiết bị, lịch sử telemetry và cảnh báo từ REST, rồi nối dữ liệu realtime. Demo phần mềm đã chạy qua Mosquitto TLS, PostgreSQL và Edge. [Biên bản kiểm thử và cách chạy lại](SOFTWARE_VALIDATION.md). Các phép đo trên vòng tay và pin được thực hiện sau.

## Mốc rà soát ngày 19/12/2026

Mốc rà soát là `main` tại `1156338`. Ưu tiên hiện tại là chạy demo với thiết bị mô phỏng và triển khai firmware ESP8266 song song. Nghiệm thu sản phẩm cần chạy trên bo thật, có log và số đo.

**Cập nhật hạ tầng trên `feat/nam-infra-integration`.** Đã tích hợp migration 002 và transaction helper, xử lý LWT và `sync`, đo timeout heartbeat 13,835 giây với PostgreSQL thật, và chạy hai lượt 50 kết nối TLS cùng 10 sự kiện gửi bù. [Báo cáo kiểm thử và điều kiện chạy lại](INFRA_TEST_REPORT.md).

## Tiến độ theo Spiral

| Giai đoạn | Đã có trên `main` | Việc còn chờ |
|---|---|---|
| **1 · Nền tảng** | Sơ đồ và BOM ESP8266 D1 mini, sketch thử I²C/I/O và Wi-Fi, Compose Mosquitto/PostgreSQL, API nền và dashboard. Bộ kiểm tra sơ đồ Rev B đạt. | Nạp sketch trên bo, xác nhận MPU6050 tại `0x68`, thử còi/LED/nút và lưu log Serial. Chốt nguồn sau khi đo bo thật. |
| **2 · Phát hiện ngã và realtime** | MQTT TLS, heartbeat, REST đọc thiết bị/sự kiện, ingest alert chống trùng theo `(device_id, event_id)`, `event_ack` sau khi lưu và modal cảnh báo qua Socket.io. | Firmware MPU6050/FSM còn là khung. Ingest MQTT telemetry → PostgreSQL và Socket.io `TELEMETRY_UPDATE` vào `main` qua PR #23. Thẻ thiết bị và nhật ký chưa tải dữ liệu REST khi mở trang. |
| **3 · Offline, thông báo và điều khiển** | Telegram/email đã gửi thật qua bot và Gmail ngày 23/12/2026 (alert mô phỏng); nút trên Telegram cập nhật `is_resolved` trong CSDL ([VALIDATION.md](VALIDATION.md#sp3-be-01-gửi-thật--23122026)). Downlink lưu lệnh, publish MQTT và nhận `command_ack`. Dashboard đã nạp REST khi mở/reconnect/mất realtime, hiển thị lịch sử lệnh và giữ trạng thái resolve. | Chưa có firmware xử lý lệnh, hàng đợi bền vững. Backend đã nhận `sync`, chống trùng và đánh dấu `is_synced` (PR #22). `POST /api/simulator/alerts` (PR #26) đưa alert nguồn `simulator` vào cùng luồng ingest, nên demo modal/Telegram không cần phần cứng. |
| **4 · KPI và bàn giao** | Có log latency phía backend, script tổng hợp, Postman, bảng nhập 50 ca, mốc C phía dashboard và xuất NDJSON, slide tiến độ và kịch bản demo. Bảng đánh giá lưu nháp/import/export trên dashboard. | Chưa có log A0/A1 từ vòng tay, chưa thu 50 ca, đo độ trễ toàn tuyến, pin hoặc quay video nghiệm thu. Mốc C chỉ ghi cho alert realtime khi modal đã hiển thị; không tự tạo số liệu phần cứng. `LATENCY_TEST_RESULTS.xlsx` vẫn chờ dữ liệu thật. |

## Nhánh cần đối chiếu

| Nhánh | Nội dung và bước tiếp theo |
|---|---|
| `origin/feat/sp3-be-telemetry-simulator` · `cabfe92` | Có MQTT telemetry → Socket.io/PostgreSQL, `POST /api/simulator/runs`, migration 004 và `demo:device`. PR #23; đã cập nhật theo `main` sau PR #22, đạt 126/126 test backend. Tài liệu nhánh ghi nhận smoke với Mosquitto/ACL, PostgreSQL và client Socket.io. Cần review schema và xác minh trên dashboard thật. |
| `origin/feat/sp3-nam-event-storage` · `fa5cbc6` | Có migration 002, index telemetry và transaction helper. Tài liệu nhánh ghi nhận kiểm thử PostgreSQL 17 cho nâng cấp/rollback và transaction. Git thử ghép báo xung đột tại `backend/package.json`, `docs/DATABASE.md`, `docs/VALIDATION.md`. Cập nhật theo `main` và chạy lại bộ test storage trên schema đã tích hợp. |
| `origin/chore/migrate-hardware-esp8266-d1-mini` · `069f056` | Có phương án sơ đồ Rev C trên nhánh riêng. `main` dùng Rev B. Tiến đối chiếu nguồn và bản vẽ trước khi chốt sơ đồ lắp ráp. |

## Thứ tự triển khai

| Ưu tiên | Phụ trách theo phân công hiện tại | Kết quả cần kiểm chứng |
|---|---|---|
| **P0 · Demo không cần bo** | Chính + Nam + Đăng | Review nhánh telemetry/simulator, chạy trên Mosquitto và PostgreSQL thử. Dùng `demo:device -- --fall` và dashboard thật để xác nhận biểu đồ cập nhật, cảnh báo bật modal, resolve lưu vào DB. Gửi lại cùng `run_id` và xác nhận một bản ghi, hai lần nhận `STORED`. Giữ dữ liệu giả lập tách khỏi KPI phần cứng. |
| **P0 · Firmware online** | Tiến + Nam | Nạp hai sketch thử qua USB. Hoàn thiện driver MPU6050 ±8 g, đọc gia tốc/gyro 50 Hz, FSM, còi và nút hủy. Sau đó gửi heartbeat/telemetry/alert qua MQTT TLS và kiểm tra `event_ack`. Đo chu kỳ lấy mẫu khi Wi-Fi/TLS reconnect. |
| **P1 · Offline và downlink** | Tiến + Chính + Nam | Hoàn thiện queue bền vững và ingest `sync`. Sau mất mạng hoặc reboot, gửi lại cùng `event_id`, chỉ xóa khi nhận `STORED`. Thử đủ 10/10 sự kiện, mỗi ID có một dòng CSDL. Xử lý LWT riêng và điều chỉnh timeout heartbeat để đạt KPI ≤15 giây. Thử lệnh hết hạn, gửi lặp và `command_ack` trên bo. |
| **P1 · Dữ liệu trên dashboard và thông báo** | Đăng + Chính + Nam | Nối `GET /api/devices`, lịch sử alert và trạng thái lệnh vào UI. Kiểm thử reload, reconnect, âm báo và xử lý từ Telegram đồng bộ với dashboard. Kiểm thử Telegram/SMTP bằng tài khoản thử. Hoàn thiện xác thực/phân quyền trước khi mở HTTP/Socket.io ra ngoài loopback. |
| **P2 · Đo và bàn giao** | Cả nhóm | Đăng ghi mốc C, Tiến ghi A0/A1, Chính tổng hợp ít nhất 30 lượt đo online và tách A1→C (≤2 giây) khỏi A0→C. Thu 25 ca ngã và 25 hoạt động thường ngày để tính recall/tỷ lệ báo giả. Đo dòng, sụt áp và thời lượng pin thật. Điền bảng kết quả và cập nhật video, slide, báo cáo từ log gốc. |

P0 firmware và P0 demo có thể chạy song song. Trước khi triển khai DB đã có dữ liệu, Nam đối chiếu schema mới với đường nâng cấp `001`/`003` hiện có và `002`/`004` khi hai nhánh tương ứng được tích hợp.

## Bằng chứng kiểm tra

- Lượt rà soát trên Windows với Node.js 22.19.0: `main` đạt **104/104 test backend** và **6/6 test frontend**. Vite build thành công, cảnh báo bundle chính 604,50 kB trước gzip. Kiểm tra cấu hình Compose thường và TLS, cùng bộ kiểm tra sơ đồ Rev B, đều đạt. Nhánh telemetry/simulator đạt **122/122 test backend**.
- Docker Engine trên máy rà soát chưa chạy, nên chưa chạy lại integration có PostgreSQL/Mosquitto thật. Bằng chứng trước đó được ghi trong [VALIDATION.md](VALIDATION.md) và [INFRA_TEST_REPORT.md](INFRA_TEST_REPORT.md). Đo heartbeat local qua Mosquitto TLS ngày 24/11 ghi nhận OFFLINE sau **19,706 giây** từ heartbeat cuối, vượt mục tiêu ≤15 giây. LWT và heartbeat trên bo vẫn cần đo riêng.
