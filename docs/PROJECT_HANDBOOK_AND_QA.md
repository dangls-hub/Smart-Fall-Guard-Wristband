# Smart Fall-Guard Wristband — Handbook và Q&A thuyết trình

Tài liệu này là bản tóm lược để một thành viên mới có thể hiểu dự án, chạy demo và trả lời câu hỏi phản biện. Khi cần số liệu gốc, xem thêm `docs/VALIDATION.md`, `docs/SOFTWARE_VALIDATION.md` và `docs/delivery/FINAL_HARDWARE_VALIDATION.md`.

## 1. Tóm tắt dự án trong 30 giây

Smart Fall-Guard là vòng tay ESP8266 dùng MPU6050 để lấy gia tốc, phát hiện chuỗi ngã và gửi cảnh báo qua MQTT/TLS. Backend lưu dữ liệu vào PostgreSQL, phát realtime qua Socket.io, gửi thông báo Telegram/email và nhận lệnh điều khiển. Dashboard React hiển thị thiết bị, telemetry, lịch sử cảnh báo, modal khẩn cấp và trạng thái ACK của lệnh.

Mục tiêu chính là tạo một luồng có thể kiểm chứng từ cảm biến đến dashboard, đồng thời không làm mất cảnh báo khi Wi-Fi hoặc thiết bị bị reset.

## 2. Kiến trúc và luồng dữ liệu

```text
MPU6050 → ESP8266/FSM → MQTT/TLS → Backend Node.js
                                      ├─ PostgreSQL
                                      ├─ Socket.io → React dashboard
                                      └─ Telegram / Email
React dashboard → REST command → Backend → MQTT command → ESP8266 → command_ack
```

Các thành phần:

- `firmware/SmartFallGuard/`: driver MPU6050, lấy mẫu, FSM phát hiện ngã, Wi-Fi/MQTT TLS, LittleFS offline queue và xử lý lệnh.
- `backend/server.js`: Express, MQTT client, Socket.io, REST và shutdown lifecycle.
- `backend/services/alertIngest.js`: kiểm tra alert, chống trùng `(device_id, event_id)`, lưu CSDL, ACK sau commit và phát sự kiện mới.
- `backend/services/telemetryIngest.js`: phát telemetry realtime và lưu các mẫu hợp lệ.
- `backend/services/commandService.js`: ghi lệnh `PENDING`, publish MQTT, cập nhật `SENT/ACKED/REJECTED/TIMEOUT/FAILED`.
- `database/`: schema và migration 001–005.
- `frontend/src/hooks/useSocket.js`: REST bootstrap, reconnect, polling, join room và nhận `TELEMETRY_UPDATE`/`EMERGENCY_FALL_DETECTED`.
- `frontend/src/components/`: thẻ thiết bị, biểu đồ, lịch sử cảnh báo, modal, lệnh, simulator, đánh giá 50 ca và latency.

## 3. Luồng cảnh báo ngã

1. Firmware phát hiện chuỗi ngã và tạo `event_id` ổn định.
2. Thiết bị gửi `fallguard/v1/devices/{device_id}/alert` qua MQTT/TLS.
3. Backend kiểm tra `device_id`, `event`, `source`, thời gian và giới hạn cảm biến.
4. PostgreSQL lưu theo khóa duy nhất `(device_id, event_id)`.
5. Chỉ sau khi lưu thành công backend mới publish `event_ack: STORED`.
6. Nếu là bản ghi mới, backend phát `EMERGENCY_FALL_DETECTED` tới room `device:{device_id}` và gọi webhook.
7. Dashboard mở modal; nút xử lý gọi `POST /api/events/:id/resolve`.
8. Nếu mạng mất, thiết bị giữ bản ghi trong LittleFS và gửi lại cùng `event_id`; bản gửi lại chỉ nhận ACK, không tạo cảnh báo trùng.

Điểm cần nhấn mạnh khi thuyết trình: MQTT PUBACK không đồng nghĩa dữ liệu đã vào CSDL. Hệ thống chỉ xóa queue sau ACK `STORED` của backend.

## 4. Luồng telemetry và dashboard

- Thiết bị gửi `ax`, `ay`, `az`, `svm`, `pitch`, cực trị và số mẫu.
- Backend phát `TELEMETRY_UPDATE` để biểu đồ có dữ liệu tươi, sau đó lưu mẫu hợp lệ vào `telemetry_logs`.
- Khi mở trang hoặc reconnect, dashboard gọi REST để lấy thiết bị, 50 mẫu telemetry gần nhất, lịch sử sự kiện và lịch sử lệnh.
- Socket chỉ được đánh dấu sẵn sàng sau ACK `device:join` với chuỗi `deviceId`.
- Polling 5 giây chỉ chạy khi tab hiển thị; dữ liệu REST cũ không ghi đè telemetry realtime mới hơn.

## 5. Luồng command downlink

Các action được hỗ trợ: `CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD`.

1. Dashboard gọi `POST /api/devices/:id/command`.
2. Backend validate tham số và ghi `PENDING` trước khi publish.
3. API trả HTTP 202 với `data.command_id`; đây chỉ là xác nhận server nhận lệnh.
4. Thiết bị thực thi rồi gửi `command_ack`.
5. Dashboard đọc `GET /api/devices/:id/commands` để hiển thị trạng thái cuối.

Ngưỡng va chạm hợp lệ hiện tại là **1.5–7.5 g**. Giá trị hiển thị trên dashboard không thay thế việc hiệu chỉnh bằng dữ liệu đo thật.

## 6. Simulator

Virtual Simulator tạo các kịch bản đi bộ, ngã trước, ngã sau và vỗ tay/vung tay.

- `POST /api/simulator/runs` chỉ lưu telemetry mô phỏng vào `simulator_runs`, không tính vào KPI phần cứng.
- `POST /api/simulator/alerts` đưa alert `source: simulator` qua cùng pipeline ingest để demo modal/Telegram không cần bo thật.
- Chế độ mất Wi-Fi đệm tối đa 10 lượt trong RAM; chỉ xóa sau receipt `STORED` đúng `run_id`.

Simulator dùng để kiểm tra luồng phần mềm, không được dùng làm bằng chứng recall, pin hoặc độ trễ phần cứng.

## 7. Cách chạy nhanh trên Windows PowerShell

Từ thư mục gốc:

```powershell
Copy-Item .env.example .env
docker compose up -d postgres mosquitto

npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci

npm.cmd --prefix backend start
npm.cmd --prefix frontend run dev
```

Mở URL Vite hiển thị trong terminal, thường là `http://localhost:5173`.

Demo không cần phần cứng:

```powershell
npm.cmd --prefix backend run demo:device -- --fall --seconds 4
```

Kiểm thử:

```powershell
npm.cmd --prefix backend test
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
```

Firmware:

```powershell
.\firmware\verify.ps1
```

Nạp bo thật cần chọn đúng COM, CA/broker và `device_config.h` cục bộ; không commit thông tin Wi-Fi hoặc khóa riêng.

## 8. Kịch bản thuyết trình 5 phút

1. **Vấn đề (30 giây):** người già có thể ngã khi ở một mình; cần cảnh báo nhanh và có lưu vết.
2. **Giải pháp (45 giây):** vòng tay ESP8266 + MPU6050, MQTT/TLS, backend, PostgreSQL, dashboard và webhook.
3. **Kiến trúc (60 giây):** đi theo sơ đồ ở mục 2; nhấn mạnh `event_id`, ACK sau commit và offline queue.
4. **Demo (90 giây):** mở dashboard, chạy `demo:device -- --fall`, cho thấy telemetry, modal, resolve và lịch sử; gửi lại cùng ID để chứng minh chống trùng.
5. **Điều khiển (30 giây):** gửi `FIND_DEVICE` hoặc `CONFIG_THRESHOLD`, chỉ rõ 202 là server nhận và `command_ack` mới là trạng thái thiết bị.
6. **Kết quả (45 giây):** nêu các test phần mềm/hardware đã có bằng chứng; không trộn simulator vào KPI.
7. **Giới hạn (30 giây):** 50 ca, pin 24 giờ và latency đầu-cuối cần log thực nghiệm đầy đủ.

## 9. Câu hỏi phản biện thường gặp

### Vì sao cần `event_id`?

Để retry QoS 1, reconnect hoặc reboot không tạo nhiều cảnh báo cho cùng một lần ngã. Database unique theo `(device_id, event_id)` và backend ACK lại bản trùng.

### Nếu backend lưu thất bại thì sao?

Backend không gửi `STORED`. Thiết bị giữ bản ghi và retry; dashboard không nhận cảnh báo giả từ một bản ghi chưa commit.

### Socket.io mất kết nối có làm mất lịch sử không?

Không. Socket dùng cho realtime; khi mở trang, reconnect hoặc polling, dashboard nạp lại từ REST/PostgreSQL. Cảnh báo đã resolve vẫn giữ trong lịch sử.

### `ONLINE` có nghĩa là Internet hoạt động không?

Không hoàn toàn. `ONLINE` là trạng thái heartbeat MQTT gần đây của thiết bị theo backend. Nó không chứng minh pin tốt, cảm biến đúng hoặc dashboard đang mở.

### HTTP 202 của command có nghĩa lệnh đã chạy chưa?

Chưa. 202 nghĩa backend đã nhận và publish được lệnh. Trạng thái thực thi chỉ có sau `command_ack` từ thiết bị.

### Vì sao simulator không được tính KPI?

Simulator kiểm tra đường ống phần mềm, không có nhiễu, tư thế đeo, mất mẫu và điều kiện vật lý. KPI chỉ tính mẫu `source: hardware` có raw log.

### Hệ thống đã chứng minh recall ≥90% chưa?

Chưa. Mục tiêu đã đặt, nhưng phải thu đủ 25 ca ngã và 25 ca sinh hoạt có nhãn trước khi tính TP/FN/FP/TN.

### Đã chứng minh pin 24 giờ chưa?

Chưa. Prototype đã chạy nguồn USB; cần đo dòng và một lượt xả thực tế 24 giờ.

### Vì sao không mở backend ra Internet?

Hiện backend mặc định loopback và chưa có đăng nhập/phân quyền đầy đủ. Muốn triển khai LAN/Internet cần auth theo người dùng/thiết bị, HTTPS/WSS, rate limit và quản lý secret.

## 10. Trạng thái và việc cuối cùng

Đã có: firmware chạy trên prototype, MQTT/TLS, PostgreSQL, REST, Socket.io, offline queue, command ACK, webhook code, dashboard realtime, simulator, test tự động và tài liệu demo.

Còn phải hoàn tất bằng bằng chứng thật:

- log một ca ngã mới có đầy đủ cảm biến và thao tác hủy;
- thử mất ACK, queue đầy, broker dừng và LWT;
- Telegram/SMTP thật;
- 25 ca ngã + 25 ca hoạt động thường ngày;
- A0/A1/C cho tối thiểu 30 lượt latency;
- dòng điện và pin 24 giờ;
- cập nhật workbook, slide, video và báo cáo cuối.

Nguyên tắc báo cáo: số nào chưa có raw log thì ghi **chưa đo**, không điền số mô phỏng thay cho kết quả nghiệm thu.

## 11. Bản đồ tài liệu

- Tổng quan/cài đặt: `README.md`
- Trạng thái: `docs/PROJECT_STATUS.md`
- Hợp đồng API: `docs/API_DOCUMENTATION.md`
- MQTT: `docs/MQTT_TOPICS_SPEC.md`
- Demo phần mềm: `docs/SOFTWARE_VALIDATION.md`
- Nghiệm thu phần cứng: `docs/delivery/FINAL_HARDWARE_VALIDATION.md`
- Backend: `docs/delivery/CHUONG_4_DRAFT.md`
- Frontend/KPI: `docs/delivery/CHUONG_5_6_DRAFT.md`
- Bộ 50 ca: `docs/TEST_CASES_50_FALLS.md`
- Pin: `docs/BATTERY_BENCHMARK_REPORT.md`
