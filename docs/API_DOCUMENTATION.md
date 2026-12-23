# REST API — SP2-BE-02 & SP3-BE-02

Phụ trách: Nguyễn Hữu Chính. Các endpoint dưới đây **đọc/ghi PostgreSQL thật** qua `database/db_helper.js`, dùng chung pool với heartbeat. Backend local mặc định `http://127.0.0.1:5000`, frontend `http://localhost:5173`. Chưa có xác thực/phân quyền: giữ backend ở loopback (xem cuối tài liệu).

## Tóm tắt

| Method | URL | Mục đích | Thành công |
|---|---|---|---|
| GET | `/api/devices` | Danh sách vòng tay, % pin, ONLINE/OFFLINE | 200 |
| GET | `/api/devices/:id/telemetry` | 50 gói gia tốc gần nhất để vẽ đồ thị ban đầu | 200 |
| GET | `/api/events` | Nhật ký ngã trong ngày (giờ Việt Nam) | 200 |
| POST | `/api/events/:id/resolve` | Đánh dấu sự kiện đã được hỗ trợ an toàn | 200 |
| POST | `/api/devices/:id/command` | Gửi lệnh downlink (SP3-BE-02) qua MQTT | 202 |
| GET | `/api/devices/:id/commands` | 20 lệnh gần nhất của thiết bị và trạng thái | 200 |
| POST | `/api/simulator/runs` | Lưu một lượt chạy của Virtual Simulator | 201 (mới) / 200 (gửi lại) |
| POST | `/api/simulator/alerts` | Đưa cảnh báo mô phỏng vào luồng ingest như MQTT `alert` | 202 |

Mọi response là JSON. Thành công: `{ "data": ..., "meta"?: ... }`, riêng `POST /api/simulator/runs` trả biên nhận ở cấp ngoài cùng theo hợp đồng với frontend. Lỗi: `{ "error": { "code", "message" } }`. Thời gian trả về dạng ISO-8601 UTC (`...Z`).

## Postman

Collection Postman v2.1 cho mọi endpoint ở trên: [`postman/FallGuard.postman_collection.json`](postman/FallGuard.postman_collection.json), environment [`postman/FallGuard.postman_environment.json`](postman/FallGuard.postman_environment.json) (chỉ có `baseUrl`, mặc định `http://127.0.0.1:5000`).

- Import cả hai tệp vào Postman và chọn environment **FallGuard local**.
- Mỗi request có body mẫu, response mẫu cho các mã lỗi trong tài liệu này, và test script kiểm tra status cùng dạng JSON.
- Các ca lỗi 400/404 là request riêng.
- Biến `deviceId`, `eventId` tự lấy từ `GET /api/devices` và `GET /api/events` khi có dữ liệu. Chạy theo thứ tự trong collection.
- Backend chưa có endpoint health/liveness riêng.
- Thư mục **SP3-BE-02** chứa lệnh downlink. POST trả 202 khi backend đang kết nối MQTT broker; không có broker thì trả 503 `MQTT_UNAVAILABLE`.
- Thư mục **Simulator** gửi một lượt mô phỏng 3 mẫu với `run_id` mới mỗi lần chạy (201), rồi gửi lại đúng lượt đó (200, `duplicate: true`).

Chạy bằng dòng lệnh:

```powershell
npx -y newman@6 run docs/postman/FallGuard.postman_collection.json -e docs/postman/FallGuard.postman_environment.json --folder Devices --folder Events
```

## Cấu hình

Backend tạo pool khi `.env` có đủ `DB_HOST`, `DB_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` (hoặc khi `HEARTBEAT_ENABLED=true`, khi đó thiếu cấu hình là lỗi khởi động). Pool kết nối lười: PostgreSQL tạm dừng không chặn HTTP/MQTT khởi động; API trả 503 cho đến khi CSDL sẵn sàng. Timeout: kết nối 1,5 s, statement 2 s, query 3 s.

Trạng thái ONLINE/OFFLINE chỉ đúng khi heartbeat (SP2-INF-02) đang ghi `last_seen`; bật `HEARTBEAT_ENABLED=true`.

Helper đặt timezone UTC cho từng connection để các giá trị `TIMESTAMP DEFAULT CURRENT_TIMESTAMP` khớp quy ước UTC của API. Dữ liệu cũ và dữ liệu chèn bằng công cụ khác cần tuân theo [quy ước timezone](DATABASE.md#quy-ước-timezone-và-dữ-liệu-cũ); thay đổi cấu hình không tự chuyển đổi timestamp đã lưu.

## GET /api/devices

Sắp xếp theo `device_id`. Không nhận query; tham số lạ bị bỏ qua.

```powershell
curl.exe -s http://127.0.0.1:5000/api/devices
```

```json
{
  "data": [
    {
      "device_id": "esp32_001",
      "mac_address": null,
      "battery_level": 87,
      "status": "ONLINE",
      "last_seen": "2026-12-18T09:22:23.485Z"
    }
  ]
}
```

- `status` được tính khi đọc: `ONLINE` chỉ khi cột `status = 'ONLINE'` **và** `last_seen` cách hiện tại dưới 13 giây (cùng ngưỡng với heartbeat). Khi backend nhận được LWT hợp lệ, cột trạng thái chuyển `OFFLINE` ngay khi ghi xong.
- `last_seen` có thể `null`. Danh sách rỗng trả `{"data": []}`.
- **Giới hạn:** chưa có luồng nào cập nhật `battery_level`. Heartbeat tạo thiết bị mới với giá trị mặc định của schema là **100**, nên con số này chưa phải phần trăm pin đo được cho đến khi telemetry ingest ghi cột này.

## GET /api/devices/:id/telemetry

`:id` gồm chữ, số, `_`, `-`, tối đa 64 ký tự (cùng quy tắc topic MQTT). Trả 50 gói mới nhất theo `created_at`, **sắp xếp cũ → mới** để vẽ đồ thị trực tiếp. Số điểm cố định 50.

```powershell
curl.exe -s http://127.0.0.1:5000/api/devices/esp32_001/telemetry
```

```json
{
  "data": [
    { "id": 111, "ax": 0.01, "ay": -0.02, "az": 0.99, "svm": 0.99, "pitch": 2.5,
      "svm_min": 0.92, "svm_max": 2.31, "sample_count": 100, "impact_g": 2.0,
      "created_at": "2026-12-18T09:22:23.485Z" }
  ],
  "meta": { "device_id": "esp32_001", "limit": 50 }
}
```

| Trường hợp | Status | `error.code` |
|---|---|---|
| Thiết bị có nhưng chưa có telemetry | 200, `data: []` | — |
| `device_id` sai định dạng | 400 | `INVALID_DEVICE_ID` |
| Thiết bị không tồn tại | 404 | `DEVICE_NOT_FOUND` |

Dữ liệu đến từ topic MQTT `telemetry` (khoảng 2 giây một gói). Backend ghi vào `telemetry_logs` và phát Socket.io `TELEMETRY_UPDATE`. `svm` là độ lớn gia tốc của mẫu cuối trong gói, còn `svm_min` và `svm_max` là cực trị trong `sample_count` mẫu. `impact_g` là ngưỡng va chạm bo đang dùng. Các gói cũ có thể trả `null` ở bốn trường bổ sung. Volume cũ cần áp dụng migration 005 trước khi cập nhật backend. [Hợp đồng MQTT](MQTT_TOPICS_SPEC.md#telemetry) · [Migration 005](DATABASE.md#migration-005--cực-trị-gia-tốc-trên-dashboard)

Chỉ mục `(device_id, created_at)` có trong migration 002. Chưa có chính sách xóa telemetry cũ.

## GET /api/events

Mặc định trả sự kiện của **hôm nay theo giờ Việt Nam** (`Asia/Ho_Chi_Minh`, UTC+7): khoảng `[00:00, 24:00)` giờ địa phương, tức `[17:00Z hôm trước, 17:00Z)`. Tham số tùy chọn `date=YYYY-MM-DD` để xem ngày khác. Sắp xếp mới → cũ.

```powershell
curl.exe -s http://127.0.0.1:5000/api/events
curl.exe -s "http://127.0.0.1:5000/api/events?date=2026-11-09"
```

```json
{
  "data": [
    {
      "id": 10,
      "device_id": "esp32_001",
      "event_id": "4b5494d2-5518-4c9d-a60c-ae036179a413",
      "source": "hardware",
      "boot_id": "boot-001",
      "uptime_ms": 25000,
      "svm_peak": 3.42,
      "pitch_angle": 68,
      "is_resolved": false,
      "is_synced": false,
      "occurred_at": null,
      "received_at": "2026-12-18T09:22:23.480Z",
      "created_at": "2026-12-18T09:22:23.485Z"
    }
  ],
  "meta": { "date": "2026-12-18", "time_zone": "Asia/Ho_Chi_Minh" }
}
```

`date` sai định dạng, không phải ngày có thật (ví dụ `2026-02-30`) hoặc bị lặp → 400 `INVALID_DATE`.

`id` là khóa `SERIAL` dùng cho resolve; `event_id` là ID do thiết bị tạo (MQTT). Mỗi phần tử có cùng dạng với payload Socket.io `EMERGENCY_FALL_DETECTED`, xem [REALTIME_ALERTS.md](REALTIME_ALERTS.md). `received_at` là lúc backend nhận MQTT, `occurred_at` là giờ thiết bị báo (có thể `null`), `created_at` là lúc ghi CSDL; lọc theo ngày dùng `created_at`. Sự kiện cũ trước migration có các cột ingest là `null`. Cần chạy [migration 001](DATABASE.md#migration-001--ingest-cảnh-báo-ngã) trên volume cũ.

## POST /api/events/:id/resolve

Đặt `is_resolved = true`, **không xóa** sự kiện. Không cần body; nếu gửi body `application/json` thì body phải hợp lệ. Gọi lại là idempotent: vẫn 200, `meta.already_resolved = true`, không ghi lại.

```powershell
curl.exe -s -X POST http://127.0.0.1:5000/api/events/10/resolve
```

```json
{
  "data": { "id": 10, "device_id": "esp32_001", "svm_peak": 3.42, "pitch_angle": 68,
            "is_resolved": true, "is_synced": false, "created_at": "2026-12-18T09:22:23.485Z" },
  "meta": { "already_resolved": false }
}
```

| Trường hợp | Status | `error.code` |
|---|---|---|
| `id` không phải số nguyên dương ≤ 2147483647 | 400 | `INVALID_EVENT_ID` |
| Không có sự kiện | 404 | `EVENT_NOT_FOUND` |
| Body không phải JSON | 400 | `INVALID_JSON` |

Nút `[Đã hỗ trợ an toàn]`/`[Báo nhầm]` trên Telegram (SP3-BE-01) dùng cùng câu SQL này, xem [WEBHOOK_ALERTS.md](WEBHOOK_ALERTS.md#nút-bấm-telegram).

**Giới hạn:** schema chưa có `resolved_at`/`resolved_by`/lý do (báo nhầm), nên chưa lưu vết ai xử lý, lúc nào và vì sao. Resolve không gửi `CANCEL_ALARM` xuống thiết bị; dashboard gọi riêng `POST /api/devices/:id/command` nếu cần tắt còi.

## POST /api/devices/:id/command

SP3-BE-02. Ghi lệnh vào `command_logs` (trạng thái `PENDING`) **trước**, rồi publish JSON lên `fallguard/v1/devices/{id}/commands` với QoS 1, không retain. Khi broker trả PUBACK, lệnh chuyển `SENT` và API trả **202**. `SENT` chỉ có nghĩa broker đã nhận; thiết bị đã thực hiện hay chưa xem qua `command_ack` (trạng thái `ACKED`/`REJECTED`) bằng `GET /api/devices/:id/commands`. Payload MQTT và `command_ack`: [MQTT_TOPICS_SPEC.md](MQTT_TOPICS_SPEC.md#lệnh-downlink--sp3-be-02).

Body chỉ gồm `action` và `params` (khóa lạ → 400):

| `action` | `params` | Ý nghĩa trên thiết bị |
|---|---|---|
| `CANCEL_ALARM` | Bỏ trống, `{}` hoặc `{ "event_id": "..." }` (cùng quy tắc ID với `alert`) | Tắt còi/LED; **không** resolve sự kiện |
| `FIND_DEVICE` | Bỏ trống hoặc `{}` | Bíp 3 lần và nháy đèn để tìm vòng tay |
| `CONFIG_THRESHOLD` | Ít nhất một khóa trong bảng dưới, không nhận khóa khác | Cập nhật ngưỡng FSM không cần nạp lại code |

| Khóa `CONFIG_THRESHOLD` | Kiểu | Khoảng cho phép | Mặc định FSM (README) |
|---|---|---|---|
| `free_fall_g` | số | 0,1 – 1,0 g | 0,5 g |
| `impact_g` | số | 1,5 – 7,5 g (cảm biến ±8 g) | 2,8 g |
| `posture_deg` | số | 15 – 90° | 45° |
| `inactivity_ms` | số nguyên | 1000 – 10000 ms | 3000 ms |

Hai khoảng `free_fall_g` và `impact_g` không giao nhau nên ngưỡng rơi tự do luôn nhỏ hơn ngưỡng va chạm. Thời gian chờ hủy 15 giây không cấu hình từ xa.

```powershell
curl.exe -s -X POST http://127.0.0.1:5000/api/devices/esp32_001/command -H "Content-Type: application/json" -d '{\"action\":\"CONFIG_THRESHOLD\",\"params\":{\"impact_g\":3.0}}'
```

```json
{
  "data": {
    "command_id": "577da507-b54f-4d9e-b8e9-cd5a0eabb1d0",
    "device_id": "esp32_001",
    "action": "CONFIG_THRESHOLD",
    "params": { "impact_g": 3 },
    "status": "SENT",
    "reason": null,
    "created_at": "2026-12-19T10:00:00.000Z",
    "expires_at": "2026-12-19T10:01:00.000Z",
    "sent_at": "2026-12-19T10:00:00.015Z",
    "acked_at": null
  }
}
```

- `command_id` là UUID do backend tạo (`crypto.randomUUID`). Mỗi lần gọi tạo một lệnh mới; client không tự retry khi đã nhận 202.
- `expires_at` = `created_at` + 60 giây. Quá hạn chưa có `command_ack` thì lệnh được báo `TIMEOUT` khi đọc lịch sử.
- Trường hợp hiếm: đã publish nhưng không cập nhật được `SENT` (CSDL vừa mất kết nối) thì vẫn trả 202 với `status: "PENDING"`, vì lệnh đã tới broker.

| Trường hợp | Status | `error.code` |
|---|---|---|
| `device_id` sai định dạng | 400 | `INVALID_DEVICE_ID` |
| Body không phải object hoặc có khóa ngoài `action`/`params` | 400 | `INVALID_COMMAND` |
| `action` thiếu hoặc ngoài whitelist | 400 | `INVALID_ACTION` |
| `params` sai kiểu, ngoài khoảng hoặc có khóa lạ | 400 | `INVALID_PARAMS` |
| Body không phải JSON | 400 | `INVALID_JSON` |
| Thiết bị không tồn tại (không ghi log lệnh) | 404 | `DEVICE_NOT_FOUND` |
| Backend chưa kết nối broker, publish lỗi hoặc không có PUBACK sau 3 giây; lệnh được ghi `FAILED` | 503 | `MQTT_UNAVAILABLE` |
| CSDL chưa cấu hình/không truy cập được | 503 | `DATABASE_NOT_CONFIGURED` / `DATABASE_UNAVAILABLE` |

Khi backend mất kết nối broker, lệnh bị từ chối ngay thay vì xếp vào hàng đợi offline của MQTT.js, để thiết bị không nhận lệnh cũ sau khi nối lại. Trường hợp timeout PUBACK 3 giây, gói QoS 1 có thể vẫn tới thiết bị sau đó; nếu thiết bị trả `command_ack`, trạng thái thật được ghi đè lên `FAILED`.

## GET /api/devices/:id/commands

Trả 20 lệnh gần nhất (có `command_id`), **mới → cũ**, cùng dạng phần tử với response của POST. Trước khi đọc, các lệnh `PENDING`/`SENT` đã quá `expires_at` được chuyển `TIMEOUT` (timeout lười, không có job nền).

```powershell
curl.exe -s http://127.0.0.1:5000/api/devices/esp32_001/commands
```

```json
{
  "data": [
    { "command_id": "577da507-b54f-4d9e-b8e9-cd5a0eabb1d0", "device_id": "esp32_001", "action": "FIND_DEVICE",
      "params": {}, "status": "ACKED", "reason": null, "created_at": "2026-12-19T10:00:00.000Z",
      "expires_at": "2026-12-19T10:01:00.000Z", "sent_at": "2026-12-19T10:00:00.015Z",
      "acked_at": "2026-12-19T10:00:00.420Z" }
  ],
  "meta": { "device_id": "esp32_001", "limit": 20 }
}
```

| `status` | Ý nghĩa |
|---|---|
| `PENDING` | Đã ghi CSDL, đang publish |
| `SENT` | Broker đã nhận (PUBACK), chờ thiết bị |
| `ACKED` | Thiết bị báo `APPLIED` |
| `REJECTED` | Thiết bị từ chối; `reason` là mã do thiết bị gửi (ví dụ `EXPIRED`) |
| `FAILED` | Backend không publish được; `reason = "PUBLISH_FAILED"` |
| `TIMEOUT` | Quá `expires_at` chưa có `command_ack` |

`command_ack` đầu tiên được ghi nhận, kể cả khi lệnh đang `FAILED`/`TIMEOUT` (phản ánh việc thiết bị thật sự đã làm). Sau `ACKED`/`REJECTED`, ack trùng bị bỏ qua. Lỗi 400/404/503 giống bảng của POST.

## POST /api/simulator/runs

Lưu một lượt chạy của Virtual Simulator trên dashboard (`frontend/src/components/VirtualSimulator.jsx`) vào bảng `simulator_runs` ([migration 004](DATABASE.md#migration-004--lượt-chạy-virtual-simulator)). Dữ liệu này **không** vào `telemetry_logs`/`fall_events`, không kích hoạt cảnh báo và không tính KPI phần cứng. Muốn demo luồng cảnh báo khi chưa có phần cứng, dùng `npm run demo:device -- --fall` ([REALTIME_ALERTS.md](REALTIME_ALERTS.md#demo-không-cần-phần-cứng)).

Body chỉ gồm 3 khóa:

```json
{
  "run_id": "6a1f0e2c-8d3b-4c5a-9e7f-112233445566",
  "source": "simulator",
  "samples": [
    { "device_id": "esp32_001", "sample_index": 0, "elapsed_ms": 0, "ax": 0.09, "ay": 0, "az": 0.99, "svm": 1.0, "pitch": 5 }
  ]
}
```

- `run_id`: chữ, số, `_`, `-`, tối đa 64 ký tự (UUID hợp lệ). `source` phải là `"simulator"`.
- `samples`: 1–300 mẫu, cùng `device_id`. Mỗi mẫu cần `sample_index` và `elapsed_ms` (số nguyên ≥ 0), `ax`/`ay`/`az` (−64…64 g), `svm` (0…64 g); `pitch` (−180…180) tùy chọn. Nếu mẫu có `run_id`/`source` thì phải khớp lượt. Khóa khác trong mẫu (ví dụ `received`) được bỏ qua và không lưu.

Biên nhận ở **cấp ngoài cùng**, không bọc trong `data`, đúng như frontend đang đọc:

```json
{ "run_id": "6a1f0e2c-8d3b-4c5a-9e7f-112233445566", "status": "STORED", "duplicate": false, "device_id": "esp32_001", "sample_count": 30 }
```

| Trường hợp | Status | Kết quả |
|---|---|---|
| Lượt mới | 201 | `duplicate: false` |
| Gửi lại cùng `run_id` và cùng thiết bị | 200 | `duplicate: true`, không lưu lần hai; frontend xóa lượt khỏi bộ đệm |
| `run_id` đã dùng cho thiết bị khác | 409 | `RUN_ID_CONFLICT` |
| Body sai | 400 | `INVALID_SIMULATOR_RUN` (message chỉ ra mẫu lỗi) |
| Body không phải JSON / quá 100 kB | 400 / 413 | `INVALID_JSON` / `PAYLOAD_TOO_LARGE` |
| CSDL chưa cấu hình/không truy cập được | 503 | `DATABASE_NOT_CONFIGURED` / `DATABASE_UNAVAILABLE` |

## POST /api/simulator/alerts

Đưa một cảnh báo ngã mô phỏng vào đúng luồng ingest của MQTT `alert`: kiểm tra payload, lưu `fall_events` chống trùng theo `(device_id, event_id)`, publish `event_ack`, phát `EMERGENCY_FALL_DETECTED` và gửi Telegram/email nếu đã bật. Body dùng schema alert trong [MQTT_TOPICS_SPEC.md](MQTT_TOPICS_SPEC.md#alert-và-sync), chỉ nhận các khóa của schema đó và bắt buộc `source: "simulator"`, nên sự kiện không tính vào KPI phần cứng. `device_id` theo cùng quy tắc ID với topic MQTT: chữ, số, `_`, `-`, tối đa 64 ký tự.

```json
{ "event_id": "0b6f7c1e-3a2d-4f5b-9c8e-1a2b3c4d5e6f", "device_id": "esp32_001", "event": "FALL_CONFIRMED",
  "source": "simulator", "svm_peak": 3.4, "pitch": 68 }
```

| Trường hợp | Status | Kết quả |
|---|---|---|
| Đã nhận (mới hoặc gửi lại cùng `event_id`) | 202 | `{ "data": { "event_id", "status": "ACCEPTED", "source": "simulator" } }` |
| Body sai, `device_id`/`event_id` không hợp lệ, `source` khác `simulator` | 400 | `INVALID_SIMULATOR_ALERT` |
| Không lưu được (CSDL lỗi), quá nhiều cảnh báo đang xử lý hoặc backend đang dừng | 503 | `ALERT_INGEST_UNAVAILABLE`, client có thể thử lại cùng `event_id` |
| Backend chạy không có PostgreSQL | 503 | `ALERT_INGEST_NOT_CONFIGURED` |

API chưa có xác thực, chỉ dùng trong mạng demo.

## Lỗi chung

| Status | `error.code` | Khi nào |
|---|---|---|
| 503 | `DATABASE_NOT_CONFIGURED` | `.env` thiếu cấu hình PostgreSQL |
| 503 | `DATABASE_UNAVAILABLE` | Không kết nối được, sai mật khẩu, CSDL đang tắt hoặc timeout; client có thể thử lại |
| 500 | `INTERNAL_ERROR` | Lỗi truy vấn khác, ví dụ thiếu bảng |
| 404 | — | Đường dẫn chưa khai báo, ví dụ `GET /api/not-a-route` (404 mặc định của Express) |

Message lỗi và log backend là chuỗi cố định: không trả SQL, giá trị tham số hoặc chi tiết lỗi PostgreSQL cho client. Mọi truy vấn dùng tham số `$n`.

## Kiểm thử

- `npm test`: chạy kiểm thử HTTP thật với CSDL giả lập (`test/api.test.js`).
- `npm run test:api-postgres`: chạy SQL trên PostgreSQL thật, dùng database thử dùng một lần. Đặt `API_TEST_DB` và `POSTGRES_DB` cùng tên `fallguard_api_*`, `DB_HOST=127.0.0.1`. Test chỉ ghi dữ liệu có `device_id` ngẫu nhiên và xóa sau khi chạy.
- `npm test` cũng gồm `test/commandApi.test.js` và `test/commandService.test.js` (lệnh downlink với CSDL/MQTT giả lập).
- `npm run test:command-postgres`: lệnh downlink đầu-cuối qua `server.js` với PostgreSQL thật và peer MQTT loopback. Đặt `COMMAND_TEST_DB` và `POSTGRES_DB` cùng tên `fallguard_command_*`, `DB_HOST=127.0.0.1`. Test chạy migration 001/003 hai lần và xóa dữ liệu thử sau khi chạy.
- `npm test` gồm `test/simulatorApi.test.js`, `test/telemetryIngest.test.js` và `test/demoDevice.test.js`.
- `npm run test:telemetry-postgres`: lưu telemetry và simulator run trên PostgreSQL thật. Đặt `TELEMETRY_TEST_DB` và `POSTGRES_DB` cùng tên `fallguard_telemetry_*`, `DB_HOST=127.0.0.1`. Test chạy migration 001/003/004 hai lần và xóa dữ liệu thử sau khi chạy.

Xem [kết quả kiểm chứng SP2-BE-02](VALIDATION.md#sp2-be-02--18122026), [SP3-BE-02](VALIDATION.md#sp3-be-02--19122026) và [telemetry/simulator](VALIDATION.md#telemetry-realtime-và-simulator-api--19122026).

Socket event `EMERGENCY_FALL_DETECTED` (SP2-BE-01) và `TELEMETRY_UPDATE`: xem [REALTIME_ALERTS.md](REALTIME_ALERTS.md). Client reconnect nên nạp lại sự kiện bằng `GET /api/events` để không chỉ phụ thuộc push.

## Yêu cầu trước khi mở API ra ngoài

Trước khi mở LAN/Internet: xác thực phiên/token, kiểm tra quyền người giám hộ theo thiết bị trên mọi endpoint (đặc biệt resolve) và Socket.io room, HTTPS/WSS, giới hạn payload/rate. Hiện mọi client gọi được backend đều đọc được mọi thiết bị, resolve được mọi sự kiện và **gửi được lệnh tới mọi thiết bị** (kể cả `CONFIG_THRESHOLD`). Chưa có giới hạn tần suất gửi lệnh. CORS không thay thế xác thực. Không để frontend dùng credentials broker/backend.
