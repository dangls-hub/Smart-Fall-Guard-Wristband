# Hợp đồng MQTT mục tiêu

Backend subscribe `fallguard/v1/devices/+/+`, log topic/JSON và bỏ qua JSON lỗi. Khi bật `HEARTBEAT_ENABLED=true`, backend xử lý heartbeat và LWT. `alert` và `sync` được kiểm tra, lưu PostgreSQL chống trùng theo `(device_id, event_id)`, ACK sau commit và phát Socket.io khi có bản ghi mới. Xem [luồng cảnh báo](REALTIME_ALERTS.md). SP3-BE-02 publish `commands` từ `POST /api/devices/:id/command` và xử lý `command_ack` (mục [Lệnh downlink](#lệnh-downlink--sp3-be-02)). Backend nhận `telemetry`, phát Socket.io `TELEMETRY_UPDATE` và lưu `telemetry_logs` (mục [Telemetry](#telemetry)). Firmware ESP8266 có heartbeat/LWT, telemetry, cảnh báo và gửi bù, xử lý lệnh và ACK. Kiểm tra độ ổn định kết nối trên bo thuộc lượt nghiệm thu phần cứng.

Prefix: fallguard/v1/devices/{device_id}. Username mỗi thiết bị bằng device_id; backend dùng fallguard_backend. ID chỉ dùng chữ, số, dấu gạch dưới/gạch ngang; không chứa /, +, #. Server phải đối chiếu ID trong payload với ID trong topic.

| Suffix | Chiều | QoS | Retain | Nội dung |
|---|---|---:|---|---|
| telemetry | Thiết bị → backend | 0 | Không | Mẫu giám sát mỗi 2 giây, khác tốc độ lấy mẫu 50 Hz |
| alert | Thiết bị → backend | 1 | Không | Sự kiện ngã mới xác nhận |
| sync | Thiết bị → backend | 1 | Không | Gửi lại từng sự kiện trong queue |
| event_ack | Backend → thiết bị | 1 | Không | Xác nhận lưu bền vững theo event_id |
| status | Thiết bị/LWT → backend | 1 | Có | ONLINE/OFFLINE. Thiết bị gửi heartbeat ONLINE mỗi 5 giây |
| commands | Backend → thiết bị | 1 | Không | command_id, action, params, thời hạn |
| command_ack | Thiết bị → backend | 1 | Không | command_id, trạng thái áp dụng/lỗi |

## Telemetry

Một mẫu giám sát khoảng 2 giây một lần, QoS 0, không retain:

```json
{ "device_id": "esp32_001", "ax": 0.1, "ay": -0.02, "az": 0.99, "svm": 1.0, "pitch": 5.7,
  "svm_min": 0.29, "svm_max": 3.53, "sample_count": 100, "impact_g": 2.8 }
```

- `device_id` phải trùng ID trong topic.
- `ax`/`ay`/`az` là số hữu hạn từ −64 đến 64 (g); `svm` từ 0 đến 64 (g); `pitch` từ −180 đến 180 (độ), tùy chọn hoặc `null`.
- `svm` là mẫu cuối. Firmware mới gửi thêm `svm_min`, `svm_max`, `sample_count` và `impact_g` cùng nhau. Hai cực trị tính trên các mẫu thực đọc kể từ gói trước trong cùng phiên MQTT, `sample_count` là số mẫu đã đọc và `impact_g` là ngưỡng cấu hình khi gửi. Firmware cũ có thể bỏ cả bốn trường.
- Khóa khác bị bỏ qua; payload sai hoặc bản tin retained bị loại và ghi log, không lưu và không phát.
- Backend phát ngay Socket.io `TELEMETRY_UPDATE` kèm `received_at` (giờ backend), rồi lưu `telemetry_logs` với `created_at` = giờ nhận. Mất một mẫu không được gửi lại.
- Không gửi telemetry 50 Hz: đó là tốc độ lấy mẫu nội bộ của FSM.

## Alert và sync

Alert và sync dùng cùng schema và cùng event_id khi retry:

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

occurred_at là UTC ISO-8601 khi đồng hồ đã đồng bộ, hoặc null khi chưa biết. boot_id + uptime_ms giúp đối chiếu log; backend luôn ghi thời điểm nhận riêng. Sự kiện source=simulator không được trộn vào KPI phần cứng.

ACK: {"event_id":"...","status":"STORED"}. Backend cần UNIQUE(device_id,event_id), transaction commit rồi mới ACK. Khi nhận trùng, ACK lại mà không tạo sự kiện/cảnh báo mới. Thiết bị chỉ xóa queue sau ACK; mất kết nối, timeout ACK hoặc reboot phải retry cùng ID. Không xem MQTT PUBACK là bằng chứng CSDL đã lưu.

Queue lưu cả sự kiện online trước lần gửi đầu tiên, có giới hạn và chính sách khi đầy; không ghi telemetry 50 Hz vào flash. Chưa có bảo đảm cảnh báo từ xa trong thời gian mạng mất. Dashboard phân biệt occurred_at và received_at cho dữ liệu gửi bù.

Lệnh có action thuộc CANCEL_ALARM, FIND_DEVICE, CONFIG_THRESHOLD. Bắt buộc kiểm tra kiểu/khoảng params, command_id, thời hạn; từ chối retained command. Lệnh trùng không áp dụng lặp tác dụng phụ. CANCEL_ALARM tắt còi, không tự resolve sự kiện.

## Lệnh downlink — SP3-BE-02

Backend publish `fallguard/v1/devices/{device_id}/commands`, QoS 1, **không retain**, sau khi đã ghi lệnh vào `command_logs`:

```json
{
  "command_id": "577da507-b54f-4d9e-b8e9-cd5a0eabb1d0",
  "device_id": "esp32_001",
  "action": "CONFIG_THRESHOLD",
  "params": { "impact_g": 3.0 },
  "issued_at": "2026-12-19T10:00:00.000Z",
  "expires_at": "2026-12-19T10:01:00.000Z"
}
```

| Trường | Quy tắc |
|---|---|
| `command_id` | UUID do backend tạo; khóa chống trùng phía thiết bị |
| `device_id` | Trùng `{device_id}` trên topic; thiết bị bỏ qua nếu khác |
| `action` | `CANCEL_ALARM`, `FIND_DEVICE` hoặc `CONFIG_THRESHOLD` |
| `params` | `CANCEL_ALARM`: `{}` hoặc `{ "event_id" }`; `FIND_DEVICE`: `{}`; `CONFIG_THRESHOLD`: một hoặc nhiều khóa `free_fall_g` (0,1–1,0), `impact_g` (1,5–7,5), `posture_deg` (15–90), `inactivity_ms` (số nguyên 1000–10000). Backend đã kiểm tra, firmware vẫn phải kiểm tra lại |
| `issued_at`, `expires_at` | UTC ISO-8601; `expires_at` = `issued_at` + 60 giây |

Thiết bị trả `fallguard/v1/devices/{device_id}/command_ack`, QoS 1, không retain:

```json
{ "command_id": "577da507-b54f-4d9e-b8e9-cd5a0eabb1d0", "device_id": "esp32_001", "status": "APPLIED" }
```

```json
{ "command_id": "577da507-b54f-4d9e-b8e9-cd5a0eabb1d0", "device_id": "esp32_001", "status": "REJECTED", "reason": "EXPIRED" }
```

| Trường | Bắt buộc | Quy tắc |
|---|---|---|
| `command_id` | Có | Giữ nguyên từ lệnh |
| `device_id` | Có | Trùng `{device_id}` trên topic |
| `status` | Có | `APPLIED` (đã thực hiện) hoặc `REJECTED` (không thực hiện) |
| `reason` | Không | Mã `A–Z`, `0–9`, `_`, tối đa 64 ký tự, ví dụ `EXPIRED`, `INVALID_PARAMS`, `UNSUPPORTED`; hoặc `null` |

Yêu cầu phía firmware:

- Bỏ qua bản tin retained trên `commands`. Khi đồng hồ đã đồng bộ, từ chối lệnh quá `expires_at` bằng `REJECTED`/`EXPIRED`. Khi chưa đồng bộ giờ, chỉ dựa vào `command_id` và ghi chú giới hạn này.
- Nhớ các `command_id` gần nhất: lệnh nhận lặp (QoS 1 redelivery) không bíp/ghi ngưỡng lần hai nhưng vẫn gửi lại cùng `command_ack`.
- Chỉ gửi `APPLIED` sau khi tác dụng đã xảy ra (còi đã tắt, ngưỡng đã ghi). PUBACK của MQTT không phải bằng chứng thiết bị đã làm.

Backend xử lý `command_ack`:

- Bỏ qua bản tin retained, JSON sai quy tắc, `device_id` khác topic; ghi log lý do.
- Cập nhật `command_logs` theo `(command_id, device_id)`: `APPLIED` → `ACKED`, `REJECTED` → `REJECTED`, ghi `acked_at` (giờ backend nhận, UTC) và `reason`.
- Ack đầu tiên được ghi, kể cả khi lệnh đã `TIMEOUT`/`FAILED`. Ack trùng hoặc `command_id` không tồn tại không thay đổi dữ liệu. Không gửi phản hồi ngược lại thiết bị.
- Tối đa 100 ack đang ghi đồng thời; shutdown chờ các ghi đang chạy xong rồi mới đóng pool.

ACL hiện có đã đủ: thiết bị `read .../%u/commands`, `write .../%u/command_ack`; `fallguard_backend` `write .../+/commands`, `read .../+/command_ack`. SP3-BE-02 không đổi `broker/acl.conf`.

Heartbeat sử dụng `{"device_id":"esp32_001","status":"ONLINE"}`. Backend đối chiếu ID trong payload với ID trên topic, bỏ qua bản tin phát lại với cờ retained và lưu thời gian backend nhận bản tin mới vào `last_seen`. Bản tin ONLINE chuyển trực tiếp tới subscriber hiện tại vẫn hợp lệ. Backend quét mỗi giây và đánh dấu OFFLINE sau ngưỡng 13 giây, tức khoảng 13–14 giây trong điều kiện bình thường, cộng thời gian xử lý.

Thiết bị đăng ký LWT QoS 1 có retain trên cùng topic với payload `{"device_id":"esp32_001","status":"OFFLINE","reason":"UNEXPECTED_DISCONNECT"}`. Backend nhận LWT mới và chuyển OFFLINE, giữ nguyên `last_seen`. Firmware cần gửi ONLINE lại khi reconnect. Đo LWT riêng vì khi mất đường truyền, thời điểm broker nhận ra mất kết nối phụ thuộc MQTT keepalive.

Firmware ESP8266 dùng espMqttClient để publish QoS 1 và BearSSL để xác minh CA và tên DNS của broker. Hàng đợi LittleFS giữ sự kiện qua reboot. Đo nhịp lấy mẫu và số lần tràn FIFO khi bo bắt tay lại TLS. [Tài liệu espMqttClient](https://github.com/bertmelis/espMqttClient/tree/v1.7.3) · [Xác minh TLS với BearSSL](https://arduino-esp8266.readthedocs.io/en/latest/esp8266wifi/bearssl-client-secure-class.html)
