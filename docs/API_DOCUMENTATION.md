# REST API — SP2-BE-02

Phụ trách: Nguyễn Hữu Chính. Bốn endpoint dưới đây **đọc/ghi PostgreSQL thật** qua `database/db_helper.js`, dùng chung pool với heartbeat. Backend local mặc định `http://127.0.0.1:5000`, frontend `http://localhost:5173`. Chưa có xác thực/phân quyền: giữ backend ở loopback (xem cuối tài liệu).

## Tóm tắt

| Method | URL | Mục đích | Thành công |
|---|---|---|---|
| GET | `/api/devices` | Danh sách vòng tay, % pin, ONLINE/OFFLINE | 200 |
| GET | `/api/devices/:id/telemetry` | 50 mẫu gia tốc gần nhất để vẽ đồ thị ban đầu | 200 |
| GET | `/api/events` | Nhật ký ngã trong ngày (giờ Việt Nam) | 200 |
| POST | `/api/events/:id/resolve` | Đánh dấu sự kiện đã được hỗ trợ an toàn | 200 |

Mọi response là JSON. Thành công: `{ "data": ..., "meta"?: ... }`. Lỗi: `{ "error": { "code", "message" } }`. Thời gian trả về dạng ISO-8601 UTC (`...Z`).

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

- `status` được tính khi đọc: `ONLINE` chỉ khi cột `status = 'ONLINE'` **và** `last_seen` cách hiện tại dưới 15 giây (cùng ngưỡng với heartbeat). Như vậy bản ghi ONLINE cũ không bị báo nhầm là đang online khi heartbeat tắt hoặc chưa kịp quét.
- `last_seen` có thể `null`. Danh sách rỗng trả `{"data": []}`.
- **Giới hạn:** chưa có luồng nào cập nhật `battery_level`. Heartbeat tạo thiết bị mới với giá trị mặc định của schema là **100**, nên con số này chưa phải phần trăm pin đo được cho đến khi telemetry ingest ghi cột này.

## GET /api/devices/:id/telemetry

`:id` gồm chữ, số, `_`, `-`, tối đa 64 ký tự (cùng quy tắc topic MQTT). Trả 50 mẫu mới nhất theo `created_at`, **sắp xếp cũ → mới** để vẽ đồ thị trực tiếp. Số điểm cố định 50; chưa hỗ trợ `limit`.

```powershell
curl.exe -s http://127.0.0.1:5000/api/devices/esp32_001/telemetry
```

```json
{
  "data": [
    { "id": 111, "ax": 0.01, "ay": -0.02, "az": 0.99, "svm": 0.99, "pitch": 2.5,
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

**Giới hạn:** backend chưa ghi telemetry MQTT vào `telemetry_logs`, nên hiện chỉ có dữ liệu khi được chèn trực tiếp vào CSDL. Bảng chưa có index `(device_id, created_at)`; cần bổ sung bằng migration khi dữ liệu lớn.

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

**Giới hạn:** schema chưa có `resolved_at`/`resolved_by`, nên chưa lưu vết ai xử lý và lúc nào. Resolve không gửi `CANCEL_ALARM` xuống thiết bị (lệnh downlink thuộc SP3-BE-02).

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

Xem [kết quả kiểm chứng SP2-BE-02](VALIDATION.md#sp2-be-02--18122026).

## Endpoint Spiral sau — chưa khai báo

| Endpoint | Task | Ghi chú |
|---|---|---|
| POST `/api/devices/:id/command` | SP3-BE-02 | Whitelist action/params; trả `command_id`, chờ `command_ack` |

Socket event `EMERGENCY_FALL_DETECTED` (SP2-BE-01): xem [REALTIME_ALERTS.md](REALTIME_ALERTS.md). Client reconnect nên nạp lại sự kiện bằng `GET /api/events` để không chỉ phụ thuộc push.

## Yêu cầu trước khi mở API ra ngoài

Trước khi mở LAN/Internet: xác thực phiên/token, kiểm tra quyền người giám hộ theo thiết bị trên mọi endpoint (đặc biệt resolve) và Socket.io room, HTTPS/WSS, giới hạn payload/rate. Hiện mọi client gọi được backend đều đọc được mọi thiết bị và resolve được mọi sự kiện. CORS không thay thế xác thực. Không để frontend dùng credentials broker/backend.
