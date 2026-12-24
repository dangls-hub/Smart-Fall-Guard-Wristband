# Thiết kế CSDL và Backend Fall Guard

Bản thảo Chương 4 do Nguyễn Hữu Chính phụ trách (SP4-BE-02). Cập nhật ngày 24 tháng 12 năm 2026. Chương mô tả backend Node.js, cơ sở dữ liệu PostgreSQL, luồng Socket.io và cơ chế Webhook đã triển khai trong repo. Số liệu đối chiếu từ `docs/VALIDATION.md`, `docs/INFRA_TEST_REPORT.md` và kết quả thử nghiệm với vòng tay thật ngày 23–24/12/2026 (`docs/delivery/FINAL_HARDWARE_VALIDATION.md`, `docs/evidence/SP4-HW-FALL-2026-12-24.log`).

Ghi chú khi ghép vào bản Word: các sơ đồ Mermaid cần xuất thành ảnh và đánh số theo chú thích **Hình 4.x**; bảng giữ chú thích **Bảng 4.x**.

## Chương 4 Thiết kế cơ sở dữ liệu và Backend

### 4.1 Tổng quan kiến trúc Backend

Backend là cầu nối giữa vòng tay và người giám hộ. Nó nhận dữ liệu từ thiết bị qua MQTT, lưu bền vững vào PostgreSQL, đẩy cảnh báo tức thời tới dashboard qua Socket.io, và gửi thông báo ngoài ứng dụng qua Telegram và Email. Thiết kế đặt ra ba yêu cầu chính:

1. **Không mất cảnh báo.** Một cú ngã đã được thiết bị xác nhận phải được lưu, kể cả khi mạng chập chờn hoặc thiết bị gửi lại nhiều lần.
2. **Không chậm cảnh báo.** Đường đi từ lúc nhận gói MQTT tới lúc phát Socket.io phải dưới 100 ms (mục tiêu SP2-BE-01). Các kênh chậm như Telegram, Email không được chặn đường này.
3. **Không trộn dữ liệu.** Dữ liệu mô phỏng phải tách khỏi dữ liệu phần cứng để không làm sai các chỉ số đánh giá ở Chương 6.

Backend chạy trên Node.js 22 trong một tiến trình duy nhất (`backend/server.js`). Các thành phần được tạo bằng hàm khởi tạo (factory) và nhận phụ thuộc qua tham số, nên mỗi thành phần kiểm thử độc lập được với CSDL hoặc broker giả lập.

```mermaid
flowchart LR
    D[Vòng tay ESP8266<br/>hoặc demo_device] -- MQTT/TLS --> B[(Mosquitto<br/>ACL theo thiết bị)]
    B -- fallguard/v1/devices/+/+ --> M[mqttService]
    M --> A[alertIngest]
    M --> T[telemetryIngest]
    M --> H[heartbeat]
    M --> C[commandService]
    A & T & H & C --> P[(PostgreSQL)]
    A --> S[socketService<br/>Socket.io]
    T --> S
    A --> W[webhookAlert]
    W --> TG[Telegram Bot API]
    W --> EM[SMTP Email]
    S -- WebSocket --> F[Dashboard React]
    F -- REST --> R[Express /api] --> P
    R --> C
    C -- commands --> B
```

*Hình 4.1 Kiến trúc tổng thể backend và các luồng dữ liệu.*

*Bảng 4.1 Các thành phần backend.*

| Thành phần | Tệp | Trách nhiệm |
|---|---|---|
| Khởi động, tắt an toàn | `backend/server.js` | Đọc `.env`, tạo pool CSDL dùng chung, nối các thành phần, tắt theo thứ tự |
| MQTT client | `backend/services/mqttService.js` | Kết nối broker (TCP hoặc TLS), subscribe `fallguard/v1/devices/+/+`, parse JSON, publish có QoS |
| Nhận cảnh báo ngã | `backend/services/alertIngest.js` | Kiểm tra payload, lưu chống trùng, `event_ack` sau commit, phát cảnh báo |
| Nhận telemetry | `backend/services/telemetryIngest.js` | Kiểm tra mẫu, phát `TELEMETRY_UPDATE`, lưu `telemetry_logs` |
| Heartbeat | `services/heartbeat_daemon.js` | Ghi ONLINE khi có `status`, chuyển OFFLINE sau 15 giây im lặng |
| Lệnh xuống thiết bị | `backend/services/commandService.js` | Ghi `command_logs`, publish `commands`, xử lý `command_ack` |
| Socket.io gateway | `backend/services/socketService.js` | Quản lý phòng theo `device_id`, phát sự kiện realtime |
| Webhook | `backend/services/webhookAlert.js`, `telegramClient.js`, `alertMessage.js` | Hàng đợi gửi Telegram/Email, nút bấm Telegram |
| REST API | `backend/routes/api.js`, `backend/controllers/*` | Thiết bị, telemetry, sự kiện, lệnh, lượt mô phỏng |
| Truy cập CSDL | `database/db_helper.js` | Pool `pg`, timeout, múi giờ UTC, log không lộ thông tin nhạy cảm |

*Bảng 4.2 Công nghệ sử dụng.*

| Lớp | Công nghệ | Lý do chọn |
|---|---|---|
| Runtime | Node.js 22 | I/O bất đồng bộ phù hợp nhiều kết nối nhỏ; có sẵn `fetch`, `node:test` |
| HTTP | Express 4 | Đơn giản, phổ biến, đủ cho REST nội bộ |
| MQTT | MQTT.js 5, Mosquitto 2 | Giao thức nhẹ cho vi điều khiển; QoS 1 cho bản tin quan trọng; ACL theo người dùng |
| CSDL | PostgreSQL 17, thư viện `pg` | Giao dịch ACID, ràng buộc UNIQUE để chống trùng, kiểu JSONB |
| Realtime | Socket.io 4 | Phòng (room), tự kết nối lại, ack cho lệnh client |
| Thông báo | Telegram Bot API qua `fetch`, Nodemailer | Không phụ thuộc thư viện có lỗ hổng đã công bố (mục 4.7) |

### 4.2 Giao thức MQTT và hợp đồng dữ liệu

Mọi topic có tiền tố `fallguard/v1/devices/{device_id}/`. Phần `v1` cho phép đổi hợp đồng sau này mà không phá thiết bị cũ. `device_id` chỉ gồm chữ, số, `_`, `-`, tối đa 64 ký tự; backend luôn đối chiếu `device_id` trong payload với `device_id` trong topic để chặn thiết bị gửi hộ thiết bị khác.

*Bảng 4.3 Các topic MQTT.*

| Hậu tố | Chiều | QoS | Nội dung |
|---|---|---:|---|
| `telemetry` | Thiết bị → backend | 0 | Mẫu gia tốc khoảng 2 giây một lần |
| `alert` | Thiết bị → backend | 1 | Sự kiện ngã đã xác nhận, có `event_id` |
| `sync` | Thiết bị → backend | 1 | Gửi bù sự kiện trong hàng đợi offline (kế hoạch) |
| `event_ack` | Backend → thiết bị | 1 | Xác nhận đã lưu bền vững theo `event_id` |
| `status` | Thiết bị → backend | 1 | ONLINE mỗi 5 giây; Last Will báo OFFLINE |
| `commands` | Backend → thiết bị | 1 | Lệnh có `command_id`, thời hạn |
| `command_ack` | Thiết bị → backend | 1 | Kết quả áp dụng lệnh |

Broker Mosquitto tắt đăng nhập ẩn danh. Mỗi vòng tay có tài khoản riêng với tên đăng nhập bằng `device_id`. ACL dùng mẫu `%u` nên thiết bị chỉ ghi được vào nhánh topic của chính mình và chỉ đọc `commands`, `event_ack` của mình. Tài khoản `fallguard_backend` được đọc mọi dữ liệu thiết bị và chỉ được ghi `commands`, `event_ack`. Thử nghiệm với broker thật cho thấy thiết bị `esp32_002` không đọc được lệnh của `esp32_001` và không giả mạo được `command_ack` của thiết bị này (`docs/VALIDATION.md`, mục SP3-BE-02).

QoS 0 được dùng cho telemetry vì mất một mẫu giám sát không ảnh hưởng an toàn. QoS 1 được dùng cho cảnh báo và lệnh. Tuy vậy, PUBACK của QoS 1 chỉ cho biết **broker** đã nhận; nó không chứng minh dữ liệu đã nằm trong CSDL. Vì thế hệ thống có thêm xác nhận tầng ứng dụng `event_ack`, chỉ gửi sau khi giao dịch CSDL đã commit (mục 4.4).

### 4.3 Thiết kế cơ sở dữ liệu

Lược đồ nền (`database/schema.sql`) do Trần Đình Nam thiết kế ở SP1-INF-02. Backend mở rộng lược đồ này bằng các migration có đánh số. Mỗi migration chỉ dùng `ADD COLUMN IF NOT EXISTS`, `CREATE ... IF NOT EXISTS`, nên chạy lại nhiều lần không lỗi và không xóa dữ liệu của volume đang dùng.

```mermaid
erDiagram
    devices ||--o{ telemetry_logs : "có"
    devices ||--o{ fall_events : "có"
    devices ||--o{ command_logs : "nhận"
    devices {
        varchar device_id PK
        varchar mac_address
        int battery_level
        varchar status "ONLINE/OFFLINE"
        timestamp last_seen "UTC"
    }
    telemetry_logs {
        serial id PK
        varchar device_id FK
        float ax
        float ay
        float az
        float svm
        float pitch
        timestamp created_at "UTC, giờ backend nhận"
        float svm_min
        float svm_max
        int sample_count
        float impact_g
    }
    fall_events {
        serial id PK
        varchar device_id FK
        varchar event_id "UNIQUE cùng device_id"
        varchar source "hardware/simulator"
        varchar boot_id
        bigint uptime_ms
        timestamp occurred_at "giờ thiết bị, có thể NULL"
        timestamp received_at "giờ backend nhận"
        float svm_peak
        float pitch_angle
        boolean is_resolved
        boolean is_synced
        timestamp created_at
    }
    command_logs {
        serial id PK
        varchar device_id FK
        varchar command_id "UNIQUE"
        varchar action
        jsonb params
        varchar status
        varchar reason
        timestamp created_at
        timestamp expires_at
        timestamp sent_at
        timestamp acked_at
    }
    simulator_runs {
        varchar run_id PK
        varchar device_id "không FK"
        int sample_count
        jsonb samples
        timestamp received_at
    }
```

*Hình 4.2 Sơ đồ thực thể – liên kết của cơ sở dữ liệu.*

*Bảng 4.4 Vai trò các bảng.*

| Bảng | Vai trò | Khóa và chỉ mục chính |
|---|---|---|
| `devices` | Danh sách vòng tay, trạng thái, lần thấy gần nhất | `device_id` là khóa chính |
| `telemetry_logs` | Mẫu gia tốc để vẽ biểu đồ ban đầu | Khóa ngoại `device_id` |
| `fall_events` | Nhật ký ngã và trạng thái xử lý | UNIQUE `(device_id, event_id)` để chống trùng |
| `command_logs` | Lịch sử lệnh xuống thiết bị và vòng đời của lệnh | UNIQUE `command_id`; chỉ mục `(device_id, created_at DESC)` |
| `simulator_runs` | Lượt chạy Virtual Simulator | `run_id` là khóa chính; chỉ mục `(device_id, received_at DESC)` |

Một số quyết định thiết kế đáng chú ý:

- **Chống trùng bằng ràng buộc của CSDL, không bằng code.** Thiết bị có thể gửi lại cùng một cú ngã nhiều lần (mất `event_ack`, khởi động lại). Chỉ mục UNIQUE `(device_id, event_id)` kết hợp `INSERT ... ON CONFLICT DO NOTHING` bảo đảm mỗi cú ngã chỉ tạo một dòng, kể cả khi hai bản tin trùng đến cùng lúc.
- **Hai mốc thời gian cho sự kiện.** `occurred_at` là giờ thiết bị báo, có thể `NULL` khi thiết bị chưa đồng bộ NTP. `received_at` là giờ backend nhận. Với sự kiện gửi bù, hai mốc này cách nhau xa; dashboard hiển thị cả hai, và backend không bao giờ lấy giờ nhận thay cho giờ ngã.
- **Lưu thời gian theo UTC.** Các cột `TIMESTAMP` lưu giờ UTC. Pool kết nối đặt múi giờ UTC. Riêng `GET /api/events` lọc "hôm nay" theo giờ Việt Nam (UTC+7).
- **Tạo thiết bị khi cần.** Câu lệnh lưu cảnh báo và telemetry dùng CTE `INSERT INTO devices ... ON CONFLICT DO NOTHING` trong cùng một câu SQL, nên cảnh báo từ một thiết bị chưa từng gửi heartbeat vẫn được lưu mà không vi phạm khóa ngoại. Một câu lệnh tự là một giao dịch, không cần giữ kết nối riêng.
- **Tách dữ liệu mô phỏng.** Sự kiện từ simulator mang `source = 'simulator'`. Các lượt chạy simulator trên web được lưu vào bảng riêng `simulator_runs`, không có khóa ngoại tới `devices`, để simulator không tạo thiết bị giả và không lẫn vào số liệu phần cứng.

*Bảng 4.5 Các migration của backend.*

| Migration | Nội dung | Task |
|---|---|---|
| `001_fall_events_ingest.sql` | Thêm `event_id`, `source`, `boot_id`, `uptime_ms`, `occurred_at`, `received_at` và chỉ mục chống trùng cho `fall_events` | SP2-BE-01 |
| `002_event_storage.sql` | Lưu trữ sự kiện, chỉ mục `telemetry_logs (device_id, created_at)` (Trần Đình Nam, đã merge) | SP3-INF |
| `003_command_logs.sql` | Thêm cột vòng đời lệnh và hai chỉ mục cho `command_logs` | SP3-BE-02 |
| `004_simulator_runs.sql` | Tạo bảng `simulator_runs` | Bổ sung SP3 |
| `005_telemetry_extrema.sql` | Thêm `svm_min`, `svm_max`, `sample_count`, `impact_g` vào `telemetry_logs` để hiển thị đỉnh gia tốc và ngưỡng hiện hành trên dashboard (Phạm Việt Tiến, `2fa7aa6`) | SP4-HW |

Mỗi migration đã được chạy hai lần liên tiếp trên PostgreSQL 17 với cả lược đồ cũ lẫn lược đồ mới. Kiểm thử tích hợp sau đó đều đạt.

### 4.4 Luồng xử lý cảnh báo ngã

Đây là luồng quan trọng nhất của hệ thống. Thứ tự các bước được thiết kế để cảnh báo không bị mất và không bị lặp.

```mermaid
sequenceDiagram
    participant D as Vòng tay
    participant B as Mosquitto
    participant S as Backend
    participant P as PostgreSQL
    participant W as Dashboard
    participant N as Telegram/Email
    D->>B: alert (QoS 1, event_id)
    B->>S: alert
    S->>S: Kiểm tra payload, device_id khớp topic
    S->>P: INSERT ... ON CONFLICT DO NOTHING
    P-->>S: Đã commit (dòng mới hoặc trùng)
    S->>B: event_ack {event_id, STORED}
    B->>D: event_ack → thiết bị xóa khỏi hàng đợi
    alt Sự kiện mới
        S->>W: Socket.io EMERGENCY_FALL_DETECTED
        S->>N: Xếp hàng gửi (không chờ)
    else Bản tin trùng
        S-->>S: Chỉ ACK lại, không cảnh báo lần hai
    end
```

*Hình 4.3 Trình tự xử lý một cảnh báo ngã.*

Các nguyên tắc của luồng:

1. **Kiểm tra trước khi tin.** Payload phải là object, có `event: "FALL_CONFIRMED"`, `source` thuộc `hardware` hoặc `simulator`, `event_id` đúng định dạng, `svm_peak` trong khoảng 0–64 g, `pitch` trong −180…180 độ, `occurred_at` theo ISO-8601. Bản tin retained bị bỏ qua, vì một bản retained cũ sẽ "phát lại" cú ngã đã qua cho mọi lần backend kết nối lại.
2. **Lưu rồi mới xác nhận.** `event_ack` chỉ gửi sau khi CSDL commit. Nếu CSDL lỗi, backend **không** gửi ACK; thiết bị giữ sự kiện trong hàng đợi và gửi lại cùng `event_id`.
3. **Xác nhận lại bản tin trùng.** Khi nhận lại một `event_id` đã có, backend vẫn gửi `event_ack` để thiết bị dọn hàng đợi, nhưng không phát cảnh báo lần hai.
4. **Giới hạn tải.** Tối đa 100 cảnh báo được ghi đồng thời. Vượt quá thì bản tin bị bỏ qua có ghi log; thiết bị sẽ tự gửi lại vì chưa nhận ACK.

### 4.5 Luồng Socket.io

#### 4.5.1 Phòng theo thiết bị

Mỗi vòng tay tương ứng một phòng `device:{device_id}`. Dashboard gửi `device:join` kèm `device_id` sau **mỗi lần** kết nối hoặc kết nối lại, vì phòng không được giữ qua kết nối mới. Server kiểm tra định dạng ID và giới hạn 50 phòng cho một kết nối, rồi trả ack `{ ok: true }` hoặc mã lỗi. Server chỉ phát sự kiện tới đúng phòng, nên người theo dõi thiết bị A không nhận dữ liệu của thiết bị B.

*Bảng 4.6 Sự kiện Socket.io.*

| Sự kiện | Chiều | Nội dung |
|---|---|---|
| `device:join` / `device:leave` | Client → server | `device_id`; ack `{ ok }` hoặc `{ ok: false, error }` |
| `EMERGENCY_FALL_DETECTED` | Server → phòng | Một dòng `fall_events` mới, cùng dạng với `GET /api/events` |
| `TELEMETRY_UPDATE` | Server → phòng | `{ device_id, ax, ay, az, svm, pitch, received_at }` |

#### 4.5.2 Phát cảnh báo

`EMERGENCY_FALL_DETECTED` chỉ được phát cho sự kiện mới và chỉ sau khi đã lưu CSDL. Payload có `id` là khóa CSDL, dùng để gọi `POST /api/events/:id/resolve` khi người giám hộ xác nhận đã hỗ trợ. Khi kết nối lại, dashboard nên nạp lại `GET /api/events` để không bỏ lỡ cảnh báo phát ra trong lúc mất kết nối; Socket.io không lưu lại sự kiện cho client vắng mặt.

#### 4.5.3 Telemetry realtime

Với telemetry, ưu tiên là độ tươi của dữ liệu chứ không phải độ đầy đủ. Backend phát `TELEMETRY_UPDATE` **trước** khi ghi CSDL, và vẫn phát khi không có CSDL. Sự kiện được gửi ở chế độ *volatile*: client chưa sẵn sàng thì bỏ qua điểm đó, không dồn hàng đợi. Sau đó mẫu mới được ghi vào `telemetry_logs`; nếu CSDL chậm (quá 100 lần ghi đang chờ), mẫu vẫn hiện trên biểu đồ nhưng không được lưu. Khi mở trang, dashboard lấy 50 điểm gần nhất qua `GET /api/devices/:id/telemetry` rồi nối các điểm realtime.

### 4.6 Lệnh điều khiển xuống thiết bị

Dashboard gửi được ba lệnh: `CANCEL_ALARM` (tắt còi), `FIND_DEVICE` (bíp để tìm vòng tay) và `CONFIG_THRESHOLD` (đổi ngưỡng thuật toán từ xa). Tham số được kiểm tra theo danh sách trắng. Ví dụ, ngưỡng va chạm `impact_g` chỉ nhận 1,5–7,5 g: cảm biến đo tối đa ±8 g, nên ngưỡng cao hơn sẽ không bao giờ kích hoạt.

```mermaid
stateDiagram-v2
    [*] --> PENDING: Ghi command_logs
    PENDING --> SENT: Broker PUBACK (≤ 3 s)
    PENDING --> FAILED: Mất kết nối / quá 3 s
    SENT --> ACKED: command_ack APPLIED
    SENT --> REJECTED: command_ack REJECTED
    SENT --> TIMEOUT: Quá 60 s chưa có ack
    FAILED --> ACKED: Ack đến muộn
    TIMEOUT --> ACKED: Ack đến muộn
    ACKED --> [*]
    REJECTED --> [*]
```

*Hình 4.4 Vòng đời của một lệnh downlink.*

Lệnh được **ghi CSDL trước rồi mới publish**, nên mọi lệnh có thể đã tới thiết bị đều có dấu vết. API trả 202 kèm `command_id` khi broker xác nhận. 202 nghĩa là máy chủ đã nhận lệnh, chưa phải thiết bị đã thực hiện. Trạng thái thật đến từ `command_ack` và được xem qua `GET /api/devices/:id/commands`. Khi backend mất kết nối broker, lệnh bị từ chối ngay (503) thay vì nằm trong hàng đợi offline của thư viện MQTT, để vòng tay không nhận một lệnh cũ sau khi mạng phục hồi. Ack đầu tiên được ghi nhận và các ack trùng sau đó bị bỏ qua.

### 4.7 Cơ chế Webhook cảnh báo đa kênh

Socket.io chỉ đến được người đang mở dashboard. Vì thế mỗi sự kiện ngã mới còn được gửi tới nhóm Telegram gia đình và email người giám hộ.

```mermaid
sequenceDiagram
    participant S as alertIngest
    participant Q as Hàng đợi webhook
    participant T as Telegram Bot API
    participant M as SMTP
    participant P as PostgreSQL
    S->>Q: notifyFall(event) — trả về ngay
    par Telegram
        Q->>T: sendMessage (HTML + 2 nút)
        T-->>Q: Lỗi tạm thời → thử lại 1 s, 4 s
    and Email
        Q->>M: sendMail (text + HTML)
    end
    T-->>Q: Người thân bấm [Đã hỗ trợ an toàn]
    Q->>P: UPDATE is_resolved = TRUE
    Q->>T: Sửa tin nhắn: ai xử lý, lúc nào
```

*Hình 4.5 Gửi thông báo Telegram/Email và xử lý nút bấm.*

Thiết kế hàng đợi bảo đảm webhook không làm chậm luồng cảnh báo chính:

- `notifyFall` chỉ thêm việc vào hàng đợi rồi trả về ngay; việc gửi diễn ra ở vòng lặp sự kiện sau. Kiểm thử với một kênh gửi bị treo cho thấy `event_ack` và Socket.io vẫn không bị chậm.
- Hàng đợi chứa tối đa 50 việc, xử lý 2 việc cùng lúc. Mỗi kênh thử tối đa 3 lần, mỗi lần chờ tối đa 10 giây, nghỉ 1 giây rồi 4 giây giữa các lần. Khi Telegram trả 429, backend chờ đúng `retry_after` (tối đa 15 giây). Lỗi không thể khắc phục bằng thử lại (sai token, bot bị chặn, sai tài khoản SMTP) thì dừng ngay.
- Kênh thiếu cấu hình trong `.env` tự tắt kèm một dòng cảnh báo; hệ thống vẫn chạy bình thường.
- Khi tắt máy chủ, hàng đợi có 3 giây để gửi nốt rồi hủy, nằm trong hạn 5 giây tắt máy chủ.

Tin Telegram có hai nút `[Đã hỗ trợ an toàn]` và `[Báo nhầm]`. Backend đọc nút bấm bằng long polling (`getUpdates`), nên không cần mở cổng ra Internet. Nút chỉ được chấp nhận từ các chat đã cấu hình trong `TELEGRAM_CHAT_ID`. Hai nút gọi đúng hàm resolve mà REST API dùng, nên trạng thái trên Telegram và dashboard luôn nhất quán. Sau khi xử lý, tin nhắn được sửa để ghi người xử lý và thời điểm, tránh hai người cùng đi hỗ trợ một sự kiện đã có người lo.

Nhóm không dùng thư viện `node-telegram-bot-api` như kế hoạch ban đầu. Bản 0.66 của thư viện này kéo theo gói `request` đã ngừng bảo trì, có lỗ hổng đã công bố ở `form-data`, `tough-cookie`, `qs`. Backend chỉ cần bốn phương thức của Bot API, nên gọi trực tiếp bằng `fetch` có sẵn trong Node.js 22. Token bot nằm trong URL, vì vậy thông báo lỗi không bao giờ chứa URL hay nội dung yêu cầu.

### 4.8 REST API

*Bảng 4.7 Các endpoint REST.*

| Method | Đường dẫn | Chức năng |
|---|---|---|
| GET | `/api/devices` | Danh sách vòng tay, % pin, ONLINE/OFFLINE |
| GET | `/api/devices/:id/telemetry` | 50 mẫu gia tốc gần nhất |
| GET | `/api/events` | Nhật ký ngã trong ngày (giờ Việt Nam), lọc được theo `date` |
| POST | `/api/events/:id/resolve` | Đánh dấu đã hỗ trợ an toàn |
| POST | `/api/devices/:id/command` | Gửi lệnh xuống thiết bị (202) |
| GET | `/api/devices/:id/commands` | 20 lệnh gần nhất và trạng thái |
| POST | `/api/simulator/runs` | Lưu lượt chạy Virtual Simulator |

Phản hồi thành công có dạng `{ data, meta? }`, phản hồi lỗi có dạng `{ error: { code, message } }` với mã lỗi cố định (ví dụ `INVALID_DEVICE_ID`, `DEVICE_NOT_FOUND`, `MQTT_UNAVAILABLE`). Lỗi kết nối CSDL trả 503 để client thử lại; các lỗi khác trả 500. Thông điệp lỗi và log không chứa câu SQL, giá trị tham số hay mật khẩu. Mọi truy vấn dùng tham số `$n` để chống SQL injection. Tài liệu đầy đủ và bộ Postman Collection nằm trong `docs/API_DOCUMENTATION.md` và `docs/postman/`.

### 4.9 Độ tin cậy và bảo mật

- **Khởi động khi thiếu thành phần.** Pool CSDL kết nối lười, nên khi PostgreSQL tắt, HTTP và MQTT vẫn chạy và API trả 503 thay vì treo. Truy vấn có giới hạn 1,5 giây để kết nối, 2–3 giây để chạy.
- **Tắt an toàn.** Khi nhận SIGINT hoặc SIGTERM, server ngừng nhận bản tin mới, chờ các lần ghi đang dở của cảnh báo, telemetry và lệnh, cho webhook gửi nốt, rồi mới đóng pool CSDL. Toàn bộ quá trình có hạn 5 giây.
- **Bí mật.** Mật khẩu CSDL, broker, token Telegram và mật khẩu ứng dụng Gmail chỉ nằm trong `.env`, không được commit. Thông báo lỗi của thư viện có thể chứa thông tin đăng nhập, nên chỉ một số mã lỗi an toàn được ghi log.
- **Giới hạn hiện tại.** Hệ thống chưa có đăng nhập và phân quyền người giám hộ. Bất kỳ client nào tới được backend đều xem được mọi thiết bị, resolve được mọi sự kiện và gửi được lệnh. Vì vậy backend mặc định chỉ lắng nghe trên `127.0.0.1`. Trước khi mở ra mạng ngoài cần thêm xác thực, kiểm tra quyền theo thiết bị cho cả REST và phòng Socket.io, HTTPS/WSS và giới hạn tần suất.

### 4.10 Kiểm thử Backend

Backend được kiểm thử ở bốn mức, số liệu chi tiết trong `docs/VALIDATION.md`:

1. **Kiểm thử đơn vị** (`npm test`, 130 bài): HTTP thật với CSDL và broker giả lập. Bao gồm cả các trường hợp lỗi như payload sai, CSDL mất kết nối, broker không PUBACK, Telegram trả 429.
2. **Kiểm thử tích hợp với PostgreSQL 17 thật**: cảnh báo, lệnh, REST, heartbeat, telemetry và simulator. Mỗi bài tạo database dùng một lần, chạy migration hai lần, rồi xóa dữ liệu thử.
3. **Kiểm thử đầu-cuối trên máy**: Mosquitto thật với mật khẩu và ACL của dự án, `server.js`, một client Socket.io đóng vai dashboard, và script `demo_device` đóng vai vòng tay. Client nhận đủ telemetry và cảnh báo ngã; CSDL có đúng một sự kiện; thiết bị nhận `event_ack`. Bộ Postman Collection (17 request chính và 2 request simulator) chạy bằng newman với backend thật đều đạt.
4. **Thử với dịch vụ thật** (23/12/2026): backend chạy với Mosquitto và PostgreSQL của dự án, bot Telegram thật và Gmail SMTP. Một cảnh báo ngã mô phỏng tạo đúng một tin trong nhóm Telegram (kèm hai nút) và một email. Bấm **Đã hỗ trợ an toàn** trên Telegram làm sự kiện chuyển sang `is_resolved = true` trong CSDL và tin nhắn được sửa, ghi tên người xử lý và thời điểm.

Một số lỗi cố ý (ví dụ publish lệnh trước khi ghi CSDL, bỏ kiểm tra `device_id` của ack) đã được thử đưa vào code; bộ kiểm thử đều phát hiện được.

*Bảng 4.8 Thời gian xử lý cảnh báo đo được.*

| Phép đo | Kết quả | Điều kiện |
|---|---|---|
| MQTT publish → client Socket.io nhận (30 lần) | Trung bình ~4 ms, tối đa 6,5 ms | Loopback, PostgreSQL thật, peer MQTT giả |
| Lần đầu qua Mosquitto thật | 46,6 ms (gồm mở kết nối CSDL) | Máy cục bộ |
| Stack của dự án, Telegram và Gmail thật bật (23/12/2026) | 48,1 ms từ lúc nhận tới lúc lưu và phát Socket.io | Mosquitto có mật khẩu/ACL, PostgreSQL 17, thiết bị mô phỏng |
| Vòng tay thật ESP8266 chạy pin không dây (24/12/2026, 9 ca `FALL_CONFIRMED`) | 3,4–6,2 ms (trung bình 4,49 ms) | `esp8266_tien_01` qua MQTT/TLS 1.2, PostgreSQL 17, 8 ca online + 1 ca gửi bù offline |
| Mục tiêu SP2-BE-01 | < 100 ms | — |

Các số trên chỉ đo đoạn xử lý trong backend trên một máy, **không** phải độ trễ đầu-cuối của hệ thống. Nhóm quyết định không đo độ trễ đầu-cuối (từ lúc va chạm tới lúc dashboard hiển thị, mốc A0/A1 → C) trong phạm vi đồ án, vì phép đo cần vòng tay đeo trên người, Wi-Fi thật và đồng bộ đồng hồ giữa ba máy. Công cụ đo đã được chuẩn bị sẵn (`LATENCY_LOG`, `npm run latency:report`, xem `docs/LATENCY_TOOLING.md`) để đo khi phát triển tiếp.

Các lỗi gặp trong quá trình phát triển backend, nguyên nhân và cách khắc phục được tổng hợp trong nhật ký lỗi backend (`docs/delivery/NHAT_KY_LOI_BACKEND.md`).

### Kết chương

Backend đã hiện thực đầy đủ các luồng lõi: nhận cảnh báo có chống trùng và xác nhận sau khi lưu, phát realtime qua Socket.io, lệnh hai chiều có theo dõi vòng đời, cảnh báo đa kênh qua Telegram và Email không làm chậm luồng chính, và REST API cho dashboard. Cơ sở dữ liệu dùng ràng buộc UNIQUE làm chốt chặn cuối cho tính đúng của dữ liệu, tách bạch dữ liệu mô phỏng và lưu thời gian theo UTC. Hướng phát triển tiếp gồm: xác thực và phân quyền, chính sách xóa telemetry cũ và đo độ trễ đầu-cuối với phần cứng bằng công cụ đã chuẩn bị.
