# Cảnh báo ngã realtime — SP2-BE-01

Phụ trách: Nguyễn Hữu Chính. Luồng: thiết bị publish `alert` → backend kiểm tra payload → lưu PostgreSQL (chống trùng theo `event_id`) → publish `event_ack` → phát Socket.io `EMERGENCY_FALL_DETECTED` tới phòng của thiết bị.

```mermaid
sequenceDiagram
    participant D as ESP8266 / simulator
    participant B as Mosquitto
    participant S as Backend
    participant P as PostgreSQL
    participant W as Dashboard
    D->>B: alert (QoS 1)
    B->>S: alert
    S->>P: INSERT ... ON CONFLICT (device_id, event_id) DO NOTHING
    P-->>S: commit (row mới hoặc trùng)
    S->>B: event_ack {"event_id","status":"STORED"} (QoS 1)
    B->>D: event_ack
    S-->>W: EMERGENCY_FALL_DETECTED (chỉ khi là sự kiện mới)
```

## Cho firmware và simulator (Tiến, Đăng)

Topic `fallguard/v1/devices/{device_id}/alert`, QoS 1, **không retain**. Payload đúng `MQTT_TOPICS_SPEC.md`:

```json
{
  "event_id": "4b5494d2-5518-4c9d-a60c-ae036179a413",
  "device_id": "esp32_001",
  "event": "FALL_CONFIRMED",
  "source": "hardware",
  "boot_id": "boot-001",
  "uptime_ms": 25000,
  "occurred_at": null,
  "svm_peak": 3.42,
  "pitch": 68.0
}
```

| Trường | Bắt buộc | Quy tắc |
|---|---|---|
| `event_id` | Có | 1–64 ký tự chữ, số, `_`, `-` (UUID hợp lệ). Giữ nguyên khi retry |
| `device_id` | Có | Phải trùng `{device_id}` trên topic |
| `event` | Có | `FALL_CONFIRMED` |
| `source` | Có | `hardware` hoặc `simulator`; simulator không tính vào KPI phần cứng |
| `boot_id` | Không | Cùng quy tắc ký tự như `event_id`, hoặc `null` |
| `uptime_ms` | Không | Số nguyên ≥ 0, hoặc `null` |
| `occurred_at` | Không | ISO-8601 có múi giờ (`Z` hoặc `+07:00`), hoặc `null` khi chưa đồng bộ giờ |
| `svm_peak` | Không | Số 0–64 (g), hoặc `null` |
| `pitch` | Không | Số -180–180 (độ), hoặc `null`; lưu vào cột `pitch_angle` |

Backend trả `fallguard/v1/devices/{device_id}/event_ack`, QoS 1:

```json
{ "event_id": "4b5494d2-5518-4c9d-a60c-ae036179a413", "status": "STORED" }
```

- ACK chỉ gửi **sau khi** câu lệnh ghi CSDL đã commit. Sự kiện trùng (cùng `device_id` + `event_id`) cũng được ACK lại để thiết bị dọn hàng đợi, nhưng không tạo dòng mới và không phát cảnh báo lần hai.
- Không nhận được ACK (CSDL lỗi, backend/broker tắt, mất mạng) thì thiết bị **retry cùng `event_id`**. PUBACK của MQTT không có nghĩa là đã lưu.
- Payload sai quy tắc, bản tin retained hoặc ID payload khác topic bị bỏ qua, **không ACK**; backend ghi log lý do. Sửa firmware thay vì retry mãi bản tin sai.
- `sync` dùng cùng payload, khóa chống trùng và ACK với `alert`. Nếu sự kiện được lưu lần đầu qua `sync`, dòng mới có `is_synced = true` và được phát realtime một lần. Bản gửi lại qua một trong hai topic được ACK lại và giữ nguyên bản ghi đã lưu.

## Cho dashboard (Đăng)

Kết nối Socket.io cùng địa chỉ backend (`http://127.0.0.1:5000`), origin phải là `CORS_ORIGIN` (mặc định `http://localhost:5173`).

```js
import { io } from 'socket.io-client';

const socket = io('http://127.0.0.1:5000');
socket.on('connect', async () => {
  // Gọi lại sau mỗi lần reconnect: phòng không được giữ qua kết nối mới.
  const reply = await socket.emitWithAck('device:join', 'esp32_001');
  if (!reply.ok) console.error(reply.error.code, reply.error.message);
  // Nạp lại sự kiện có thể đã lỡ trong lúc mất kết nối.
  const today = await (await fetch('http://127.0.0.1:5000/api/events')).json();
});
socket.on('EMERGENCY_FALL_DETECTED', event => {
  // event có cùng dạng với một phần tử của GET /api/events
});
```

| Client gửi | Tham số | Ack |
|---|---|---|
| `device:join` | `device_id` | `{ ok: true }` hoặc `{ ok: false, error: { code: "INVALID_DEVICE_ID" \| "TOO_MANY_DEVICES", message } }` |
| `device:leave` | `device_id` | `{ ok: true }` |

Một kết nối theo dõi tối đa 50 thiết bị. Server phát:

```json
{
  "id": 42,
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
  "received_at": "2026-12-18T10:00:00.004Z",
  "created_at": "2026-12-18T10:00:00.006Z"
}
```

- `received_at` là lúc backend nhận bản tin MQTT (mốc **B** trong `LATENCY_TEST_PLAN.md`); `occurred_at` là giờ thiết bị báo, có thể `null`. Hiển thị cả hai cho sự kiện gửi bù.
- Đánh dấu đã hỗ trợ bằng `POST /api/events/:id/resolve` với `id` ở trên.
Server cũng phát `TELEMETRY_UPDATE` tới cùng phòng mỗi khi thiết bị gửi `telemetry` (khoảng 2 giây một lần):

```json
{ "device_id": "esp32_001", "ax": 0.1, "ay": -0.02, "az": 0.99, "svm": 1.0, "pitch": 5.7, "received_at": "2026-12-19T10:00:00.000Z" }
```

- `ax`/`ay`/`az`/`svm` đơn vị g; `pitch` độ, có thể `null`; `received_at` là giờ backend nhận.
- Phát **trước** khi ghi `telemetry_logs` và vẫn phát khi không có CSDL. Gửi kiểu volatile: client chưa sẵn sàng thì lỡ một điểm, không dồn hàng.
- Khi mở trang, nạp điểm cũ bằng `GET /api/devices/:id/telemetry` rồi nối điểm realtime.
- Socket chỉ phát khi trang đang mở và kết nối. Cùng lúc đó backend gửi Telegram/Email cho sự kiện mới (SP3-BE-01), không chờ và không làm chậm ACK/socket: xem [WEBHOOK_ALERTS.md](WEBHOOK_ALERTS.md). Bấm nút trên Telegram cũng resolve sự kiện; dashboard nên nạp lại `GET /api/events` để thấy `is_resolved` mới (chưa có socket event cho resolve).

## Cài đặt

Volume PostgreSQL đã có dữ liệu cần chạy migration một lần (chạy lại không lỗi), xem [DATABASE.md](DATABASE.md#migration-001--ingest-cảnh-báo-ngã). Database mới đã có các cột trong `schema.sql`. Backend cần cấu hình DB trong `.env`; nếu thiếu, cảnh báo không được lưu và không được ACK (log `[Alert] Database not configured`).

## Hiệu năng và giới hạn

- Đo trong `npm run test:alert-postgres` (30 lần, loopback): từ lúc publish MQTT tới lúc client Socket.io nhận trung bình ~4 ms, tối đa 6,5 ms; mục tiêu < 100 ms. Với Mosquitto thật, lần đầu (gồm mở kết nối CSDL) 46,6 ms. Chưa đo qua Wi-Fi/ESP8266 thật.
- Tối đa 100 bản tin alert đang ghi đồng thời; vượt quá thì bỏ qua để thiết bị retry.
- Telemetry cũng tối đa 100 lần ghi đồng thời; vượt quá thì vẫn phát socket nhưng không lưu mẫu đó (QoS 0, không retry), kèm một dòng cảnh báo.
- **Chưa có xác thực:** client nào tới được backend cũng join được phòng mọi thiết bị. Giữ backend ở loopback cho tới khi có phiên đăng nhập và quyền người giám hộ.

## Demo không cần phần cứng

`npm run demo:device -- --fall` (trong `backend`, khi backend đang chạy) đăng nhập MQTT bằng tài khoản thiết bị thử `MQTT_TEST_DEVICE1_USERNAME`/`MQTT_TEST_DEVICE1_PASSWORD` trong `.env`. Script gửi `status` ONLINE, telemetry mỗi 2 giây (mặc định 20 giây, đổi bằng `--seconds N`), hình dạng rơi → va đập → nằm yên, rồi một `alert` với `source: "simulator"` và chờ `event_ack`. Dashboard sẽ vẽ biểu đồ, hiện modal khẩn cấp, và Telegram/Email gửi nếu đã cấu hình. Sự kiện mang `source=simulator` nên không tính vào KPI phần cứng.
