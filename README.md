# Smart Fall-Guard Wristband

Dự án Bài tập lớn IoT — Nhóm 4, GEHIHI. Kế hoạch triển khai: 01/11–30/11/2026.

> **Tiến độ 19/12/2026: chưa có bản chạy đầu-cuối.** Express đã nhận JSON từ Mosquitto thật và PostgreSQL helper đã được kiểm thử local. Spiral 2 bổ sung quy trình thiết lập MQTT qua TLS, heartbeat thiết bị lưu vào PostgreSQL và REST API đọc thiết bị/telemetry/sự kiện từ PostgreSQL (SP2-BE-02), luồng nhận cảnh báo ngã MQTT → PostgreSQL → event_ack → Socket.io (SP2-BE-01, kiểm thử với alert mô phỏng). Spiral 3 có API lệnh downlink `POST /api/devices/:id/command` → MQTT `commands` → `command_ack` (SP3-BE-02, chưa có firmware xử lý lệnh) và gửi cảnh báo Telegram (kèm nút đã hỗ trợ/báo nhầm) cùng Email cho sự kiện ngã mới ([SP3-BE-01](docs/WEBHOOK_ALERTS.md), mới kiểm thử với Bot API/SMTP giả, chưa gửi thật). Backend nhận telemetry MQTT, lưu `telemetry_logs` và phát Socket.io `TELEMETRY_UPDATE`; lưu lượt chạy Virtual Simulator (`POST /api/simulator/runs`); `npm run demo:device -- --fall` giả lập vòng tay qua MQTT thật để demo không cần phần cứng ([REALTIME_ALERTS.md](docs/REALTIME_ALERTS.md#demo-không-cần-phần-cứng)). Firmware chính và gửi bù offline vẫn chưa có triển khai. Dashboard đã nối Socket.io (biểu đồ, modal khẩn cấp), simulator và lệnh downlink. Chưa đo độ chính xác, độ trễ đầu-cuối hoặc thời lượng pin. Xem [báo cáo hạ tầng](docs/INFRA_TEST_REPORT.md) để biết phạm vi kiểm chứng.

## 1. Kiến trúc mục tiêu

```mermaid
flowchart LR
    IMU["MPU6050: accel + gyro, 50 Hz"] --> ESP["ESP8266 D1 mini: FSM + còi/nút hủy"]
    ESP --> BUF["Hàng đợi sự kiện bền vững"]
    ESP <-->|MQTT TLS 8883| MQTT["Mosquitto"]
    MQTT <--> BE["Express + MQTT consumer + Socket.io"]
    BE <--> DB[("PostgreSQL")]
    BE <--> WEB["React Dashboard"]
    BE --> ALERT["Telegram / Email"]
```

- ESP8266 tiếp tục phát hiện và báo tại chỗ khi mạng mất; reconnect phải không chặn vòng lấy mẫu 20 ms.
- PostgreSQL là CSDL duy nhất của bản đầu. Heartbeat chạy trong tiến trình backend khi bật `HEARTBEAT_ENABLED=true`.
- MQTT có tài khoản riêng theo device_id; frontend dùng REST/Socket.io qua backend, không kết nối broker trực tiếp.
- Chỉ xóa sự kiện offline sau ACK của backend xác nhận đã commit CSDL. QoS 1 có thể phát trùng; cần chống trùng theo event_id.
- Mất Wi-Fi/broker: cảnh báo từ xa bị trì hoãn đến khi nối lại; buffer chỉ bảo toàn lịch sử trong giới hạn dung lượng và nguồn điện.

Xem [quyết định kiến trúc và thứ tự triển khai](docs/ARCHITECTURE_REVIEW.md), [đặc tả MQTT](docs/MQTT_TOPICS_SPEC.md) và [API: khung hiện tại và kế hoạch](docs/API_DOCUMENTATION.md).

## 2. Thuật toán phát hiện ngã dự kiến

MPU6050 được cấu hình dải gia tốc **±8 g**, khi đó raw / 4096.0 mới ra đơn vị g. Tần số đọc mục tiêu 50 Hz; cần cấu hình bộ lọc, hiệu chuẩn offset và log cả ba trục gyro.

`SVM = sqrt(ax² + ay² + az²)`. Góc tính bằng atan2 từ gia tốc là góc của cảm biến ở điều kiện gần tĩnh, chưa phải bộ lọc bù hay tư thế toàn thân. Bộ lọc bù cần kết hợp gyro, dt và hiệu chuẩn; không dùng góc gia tốc tại va chạm như một tư thế đáng tin cậy.

FSM bản nền:

1. IDLE → FREE_FALL: SVM < 0,5 g.
2. FREE_FALL → IMPACT: SVM > 2,8 g trong 500 ms.
3. IMPACT → POSTURE_CHANGE: xét thay đổi hướng cảm biến >45° trong cửa sổ hậu va chạm.
4. POSTURE_CHANGE → INACTIVITY: xét biến thiên theo cửa sổ của gia tốc và gyro; mục tiêu bất động 3 giây.
5. LOCAL_ALARM: còi/LED, cho người đeo 15 giây để bấm hủy.
6. CONFIRMED_FALL: tạo event_id, ghi hàng đợi bền vững rồi gửi MQTT; retry cùng ID đến khi backend ACK.

Đây là ngưỡng khởi đầu cần thu dữ liệu để hiệu chỉnh. Mỗi trạng thái cần timeout/reset, debounce nút hủy và kiểm thử thời điểm sát hạn. Nhánh bắt buộc rơi tự do có thể bỏ sót ngã khuỵu/ngã chậm; cần thu dữ liệu để đánh giá nhánh phát hiện bổ sung. Cổ tay cử động độc lập với thân người nên phải kiểm chứng trên đúng vị trí đeo.

**Độ trễ từ va chạm đến cảnh báo từ xa gồm thời gian xét tư thế, bất động 3 giây, chờ hủy 15 giây và thời gian truyền. Mục tiêu ≤2 giây chỉ áp dụng từ CONFIRMED_FALL đến khi dashboard hiển thị.**

## 3. Phần cứng và nguồn điện

Bo hiện dùng là **Wemos D1 mini ESP8266**. Dùng [sơ đồ Rev B cập nhật cho ESP8266](docs/hardware/README.md), [danh sách linh kiện](docs/HARDWARE_BOM.md) và [hướng dẫn nạp chương trình thử](firmware/README.md).

| Chức năng | Chân D1 mini (GPIO) | Ghi chú |
|---|---|---|
| MPU6050 SDA / SCL | D2 (4) / D1 (5) | Pull-up I²C lên 3,3 V; kiểm tra module |
| MPU6050 AD0 | GND | Địa chỉ 0x68 |
| Nút hủy | D6 (12) → nút → GND | INPUT_PULLUP, debounce |
| Buzzer thụ động | D5 (14) → mạch driver | PWM 2 kHz; theo mạch transistor trong JSON |
| LED ngoài | D7 (13) → điện trở → LED → GND | Không dùng D3/D4/D8, là các chân liên quan boot |

D1/D2 là nhãn trên bo, không phải GPIO1/GPIO2. Chạy USB trước; hai sketch thử I²C/I/O và Wi-Fi đã có mã nhưng chưa có bằng chứng nạp bo. Chương trình chính, driver và FSM vẫn là khung TODO.

Đường nguồn pin trong sơ đồ hiện tại:

```text
USB sạc → TP4056 có bảo vệ ↔ Li-Po 1S 300 mAh
           OUT → công tắc/JP1 → chân 5V D1 mini → ổn áp 3,3 V → MPU6050
```

TP4056 không có power path: ngắt tải khi sạc. Tắt công tắc pin và mở JP1 trước khi cắm USB của D1 mini. Phương án cấp qua chân 5V chưa được đo sụt áp; phải kiểm tra regulator của bo thực tế. BOM còn nêu phương án TPS63070 cấp 3,3 V, chưa được vẽ trong JSON. Không cấp pin 3,7–4,2 V trực tiếp vào 3V3 hoặc A0.

## 4. KPI cần đo

| Chỉ số | Mục tiêu / định nghĩa | Kết quả |
|---|---|---|
| Truyền cảnh báo sau xác nhận | CONFIRMED_FALL → dashboard ≤2 giây khi online | Chưa đo |
| Cảnh báo từ lúc va chạm | Ghi riêng tổng thời gian, bao gồm 3 giây bất động + 15 giây hủy | Chưa đo |
| Recall | TP / (TP + FN) ≥90% trong bộ thử đã mô tả | Chưa đo |
| Tỷ lệ báo giả trong bộ thử | FP / (FP + TN) <10%; bổ sung số báo giả/giờ đeo | Chưa đo |
| Đồng bộ offline | Nhận đủ và không trùng 10/10 sự kiện thử, ACK sau commit | Chưa đo |
| Thời lượng pin | Mong muốn ≥24 giờ; dung lượng chốt sau đo dòng | Chưa đo |
| Phát hiện offline | Mục tiêu ≤15 giây; đo riêng LWT và timeout heartbeat | Chưa đo |

Với pin 300 mAh, chạy 24 giờ đòi hỏi dòng trung bình lý tưởng ≤12,5 mA trước tổn hao và dung lượng dự phòng. Ước tính 3–3,5 giờ trong BOM chưa phải kết quả đo. Không suy ra thời lượng thực từ dòng deep sleep khi thiết bị cần lấy mẫu liên tục.

Các báo cáo [pin](docs/BATTERY_BENCHMARK_REPORT.md), [hạ tầng](docs/INFRA_TEST_REPORT.md) và [50 ca thử](docs/TEST_CASES_50_FALLS.md) là mẫu ghi nhận. hardware_schematic.png/.pdf đã có bản vẽ nguồn ESP8266; đây là thiết kế, chưa chứng minh mạch thật chạy. ui_wireframe.png và LATENCY_TEST_RESULTS.xlsx hiện rỗng. Xem [quy trình đo độ trễ](docs/LATENCY_TEST_PLAN.md).

## 5. Thiết lập môi trường phát triển

Yêu cầu: Node.js 22, Docker Desktop đang chạy Linux containers. Chạy các lệnh PowerShell từ thư mục gốc repo.

```powershell
Copy-Item .env.example .env
```

Đặt POSTGRES_PASSWORD và MQTT_PASSWORD riêng trong .env. Backend đọc .env ở gốc repo; Compose dùng POSTGRES_* để khởi tạo PostgreSQL.

Tạo file mật khẩu broker lần đầu; mỗi lệnh hỏi mật khẩu tương tác, không ghi mật khẩu vào Git:

```powershell
# Chỉ dùng -c khi broker/passwd chưa tồn tại: -c tạo mới và ghi đè file cũ.
docker run --rm -it --mount "type=bind,source=$PWD/broker,target=/work" eclipse-mosquitto:2 mosquitto_passwd -c /work/passwd fallguard_backend
docker run --rm -it --mount "type=bind,source=$PWD/broker,target=/work" eclipse-mosquitto:2 mosquitto_passwd /work/passwd esp32_001
docker compose config --quiet
docker compose up -d
```

Mật khẩu fallguard_backend phải khớp MQTT_PASSWORD trong .env. Tạo tài khoản riêng cho mỗi thiết bị, username bằng device_id; dành riêng username fallguard_backend cho server.

Cấu hình mặc định chỉ xuất MQTT 1883 và PostgreSQL 5432 lên **127.0.0.1**. MQTT có mật khẩu/ACL nhưng chưa mã hóa ở chế độ local. Dữ liệu broker/CSDL dùng named volumes; schema chỉ tự khởi tạo khi PostgreSQL có data directory rỗng. Với volume đã có dữ liệu, cần migration riêng; không xóa volume để cập nhật schema.

Kiểm tra PostgreSQL riêng (không cần khởi động broker): chạy `docker compose up -d postgres`, sau đó trong `backend` chạy `npm run check:db` để xác nhận kết nối và đủ 4 bảng. `npm run test:postgres` kiểm thử PostgreSQL thật bằng cấu hình `.env`; đọc schema, thử query có tham số, sai mật khẩu và lỗi kết nối, không sửa dữ liệu bền vững. Xem [bằng chứng SP1-INF-02](docs/VALIDATION.md#sp1-inf-02--04112026) và [cách dùng helper](docs/DATABASE.md).

```powershell
Push-Location backend
npm install
npm start
Pop-Location

# Chạy frontend trong terminal khác
Push-Location frontend
npm install
npm run dev
Pop-Location
```

Backend subscribe `fallguard/v1/devices/+/+` và log topic cùng JSON đã parse; JSON lỗi được bỏ qua. Broker tạm ngừng không làm HTTP ngừng phục vụ. Backend yêu cầu đủ MQTT_HOST/PORT/PROTOCOL/USERNAME/PASSWORD; cấu hình sai báo lỗi trước khi mở HTTP. Với `mqtts`, MQTT_CA_PATH bắt buộc, đường dẫn tương đối tính từ gốc repo và chứng chỉ vẫn được xác minh. Ctrl+C/SIGTERM đóng HTTP và MQTT, tối đa 5 giây rồi buộc thoát nếu bị kẹt.

Với `.env` đã có, thêm `HEARTBEAT_ENABLED=true` để ghi heartbeat vào PostgreSQL. Thiết bị gửi trạng thái ONLINE mỗi 5 giây lên topic `fallguard/v1/devices/{device_id}/status`. Backend ghi `last_seen` theo thời gian nhận và quét thiết bị quá hạn mỗi 5 giây. Ngưỡng không hoạt động 15 giây cộng thêm tối đa một chu kỳ quét trong điều kiện bình thường.

Chạy `npm test` trong `backend` với Node.js 22. Xem [kiểm chứng SP1-BE-01 và cách publish mẫu](docs/VALIDATION.md#sp1-be-01--28102026). Luồng ingest telemetry/sự kiện ngã từ MQTT, ACK và cảnh báo chưa được triển khai. Trang React và sketch hiện tại cũng chưa tạo chức năng phát hiện ngã.

SP2-BE-02 triển khai `GET /api/devices`, `GET /api/devices/:id/telemetry` (50 mẫu gần nhất), `GET /api/events` (sự kiện trong ngày theo giờ Việt Nam, tùy chọn `?date=YYYY-MM-DD`) và `POST /api/events/:id/resolve`. API đọc/ghi PostgreSQL thật qua pool dùng chung với heartbeat; khi CSDL chưa cấu hình hoặc không kết nối được, API trả JSON 503 nhưng HTTP/MQTT vẫn chạy. Sự kiện ngã được ghi bởi luồng ingest SP2-BE-01; telemetry chỉ có khi luồng ingest telemetry được triển khai; `battery_level` hiện là giá trị mặc định của schema. Xem [hợp đồng API](docs/API_DOCUMENTATION.md) và [kiểm chứng SP2-BE-02](docs/VALIDATION.md#sp2-be-02--18122026). Chạy thử trên PostgreSQL thật bằng `npm run test:api-postgres` với database thử dùng một lần.

SP2-BE-01 nhận `fallguard/v1/devices/{device_id}/alert`, kiểm tra payload, lưu `fall_events` chống trùng theo `(device_id, event_id)`, publish `event_ack` sau commit và phát Socket.io `EMERGENCY_FALL_DETECTED` tới phòng `device:{device_id}`. Volume PostgreSQL cũ cần chạy [migration 001](docs/DATABASE.md#migration-001--ingest-cảnh-báo-ngã). Hợp đồng cho firmware/dashboard: [REALTIME_ALERTS.md](docs/REALTIME_ALERTS.md); kiểm chứng: [SP2-BE-01](docs/VALIDATION.md#sp2-be-01--18122026); chạy thử end-to-end bằng `npm run test:alert-postgres` với database thử `fallguard_alert_*`.

SP3-BE-02 thêm `POST /api/devices/:id/command` (`CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD`): ghi `command_logs` trước, publish `fallguard/v1/devices/{device_id}/commands` QoS 1, trả 202 kèm `command_id`; thiết bị trả `command_ack` để chuyển `ACKED`/`REJECTED`. Lịch sử lệnh: `GET /api/devices/:id/commands`. Volume cũ cần chạy [migration 003](docs/DATABASE.md#migration-003--lệnh-downlink). Hợp đồng MQTT: [MQTT_TOPICS_SPEC.md](docs/MQTT_TOPICS_SPEC.md#lệnh-downlink--sp3-be-02); kiểm chứng: [SP3-BE-02](docs/VALIDATION.md#sp3-be-02--19122026). Firmware chưa xử lý lệnh.

Telemetry và simulator (bổ sung cho dashboard SP2-FE-01/SP3-FE-01): backend nhận `fallguard/v1/devices/{device_id}/telemetry` (khoảng 2 giây một mẫu), phát Socket.io `TELEMETRY_UPDATE` rồi lưu `telemetry_logs`; `POST /api/simulator/runs` lưu lượt mô phỏng vào bảng riêng `simulator_runs` (volume cũ cần chạy [migration 004](docs/DATABASE.md#migration-004--lượt-chạy-virtual-simulator)). Hợp đồng: [MQTT_TOPICS_SPEC.md](docs/MQTT_TOPICS_SPEC.md#telemetry), [API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md#post-apisimulatorruns); kiểm chứng: [VALIDATION.md](docs/VALIDATION.md#telemetry-realtime-và-simulator-api--19122026).

Đã có bài nghiệm thu riêng `npm run test:mosquitto` dùng broker thật, không mock. Bài này **dừng/khởi động lại service Mosquitto local**; chỉ chạy với broker thử nghiệm ở `127.0.0.1`, đủ hai tài khoản thiết bị thật theo `.env.example`. Xem [kết quả và cách chạy nghiệm thu MQTT local](docs/VALIDATION.md#nghiệm-thu-mosquitto-thật-local--28102026).

Khi gắn ESP8266 qua LAN, tạo chứng chỉ cho máy chủ và dùng Compose override theo [hướng dẫn TLS](docs/DEPLOYMENT.md). Giữ API ở loopback cho đến khi có xác thực và phân quyền. Tài khoản MQTT `esp32_001`/`esp32_002` và nhánh `feat/firmware-esp32` giữ tên hiện có.

## 6. Phân công và kế hoạch

| Thành viên | Phụ trách | Nhánh chuyên trách |
|---|---|---|
| Phạm Việt Tiến | Firmware, cảm biến, nguồn và phép đo pin | feat/firmware-esp32 |
| Trần Đình Nam | Broker, PostgreSQL, TLS và kiểm thử hạ tầng | feat/iot-infra-broker |
| Nguyễn Hữu Chính | Backend, API, Socket.io và webhook | feat/backend-server |
| Đỗ Hải Đăng | Dashboard, simulator và tổng hợp kết quả thử | feat/frontend-dashboard |

1. [Spiral 1 — nền tảng](docs/spirals/SPIRAL_1_FOUNDATION.md): 01–07/11/2026.
2. [Spiral 2 — thuật toán và realtime](docs/spirals/SPIRAL_2_CORE_ALGORITHM_REALTIME.md): 08–14/11/2026.
3. [Spiral 3 — offline và cảnh báo](docs/spirals/SPIRAL_3_RESILIENCE_ALERT_SIMULATOR.md): 15–21/11/2026.
4. [Spiral 4 — kiểm thử và bàn giao](docs/spirals/SPIRAL_4_TESTING_KPIS_FINAL_DELIVERY.md): 22–30/11/2026.

Tài liệu trong docs/spirals/ là bản tham chiếu chính; thư mục spirals/ được giữ đồng bộ để tương thích đường dẫn cũ. Chỉ đánh dấu hoàn thành khi có mã chạy và bằng chứng kiểm thử tương ứng.
