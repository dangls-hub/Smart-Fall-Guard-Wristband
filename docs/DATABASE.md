# PostgreSQL — SP1-INF-02

Phụ trách: Trần Đình Nam. PostgreSQL 17 chạy trong Compose; backend Node.js 22 chạy trên host.

Từ gốc repo, tạo `.env` từ `.env.example` nếu chưa có. Đặt `DB_HOST=127.0.0.1`, `DB_PORT=5432`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` bằng cấu hình local thật. Không commit `.env`.

```bash
docker compose up -d postgres
cd backend
npm ci --ignore-scripts --no-audit --no-fund
npm run check:db
npm test
npm run test:postgres
```

`check:db` trả exit code 0 khi kết nối thành công và tìm được 4 bảng nền; code 1 khi cấu hình, kết nối, schema hoặc đóng pool thất bại. Test tích hợp yêu cầu tài khoản PostgreSQL có xác thực mật khẩu, vì có ca kiểm tra sai mật khẩu phải trả `28P01`. Test dùng CSDL trong `.env`, không mock PostgreSQL và không sửa schema/dữ liệu bền vững.

## Dùng helper từ backend

Caller nạp `.env` ở gốc repo trước khi tạo helper. Tạo một instance dùng chung cho vòng đời ứng dụng:

```js
const { createDatabase } = require('../database/db_helper'); // From backend/server.js.
const db = createDatabase(process.env);

try {
    const result = await db.query(
        'SELECT device_id, status FROM devices WHERE device_id = $1',
        ['esp32_001'],
    );
    console.log(result.rows);
} finally {
    await db.close(); // In a running server, call only during shutdown.
}
```

`query(text, values)` trả kết quả `pg` hoặc reject với lỗi gốc để caller xử lý; không nối dữ liệu người dùng vào chuỗi SQL và không trả chi tiết lỗi CSDL cho HTTP client. `close()` chờ query đang chạy hoàn tất, có thể gọi nhiều lần; query sau khi đóng bị từ chối. Pool tối đa 10 connection, timeout kết nối 5 giây, idle timeout 10 giây. Lỗi kết nối idle được log bằng thông báo cố định, không chứa credentials/SQL.

Helper lấy dependency `pg` từ package backend qua `createRequire`, vì `database/` nằm ngoài `backend/` và không có package riêng. Không cần thêm dependency hoặc lockfile tại gốc repo.

### Quy ước timezone và dữ liệu cũ

Mọi connection do helper tạo dùng startup option `-c timezone=UTC`, kể cả connection mới thay thế trong pool. Nhờ đó `DEFAULT CURRENT_TIMESTAMP` trong các cột `TIMESTAMP` nền lưu giờ UTC dù server/role đặt múi giờ khác. API diễn giải các giá trị đó là UTC và lọc ngày theo `Asia/Ho_Chi_Minh`.

Thiết lập này chỉ áp dụng cho connection của helper; công cụ import hoặc writer khác cũng phải ghi UTC. Nó không chuyển đổi dữ liệu cũ. Trước khi sửa timestamp đã lưu, sao lưu và xác định timezone nguồn theo từng bảng/nhóm bản ghi. Chỉ chuyển giờ địa phương sang UTC cho nhóm có bằng chứng đã ghi giờ địa phương; không dịch các heartbeat vốn đã lưu UTC. Dữ liệu trộn nhiều timezone cần phân loại trước khi migration.

Khi backend shutdown, HTTP ngừng nhận request mới, MQTT và heartbeat dừng; pool chỉ đóng sau khi HTTP request đang chạy hoàn tất. Deadline shutdown vẫn giới hạn tổng thời gian chờ.

`db.transaction(async tx => ...)` chạy `BEGIN`, các lệnh `tx.query(...)` và `COMMIT` trên cùng client. Callback lỗi hoặc commit lỗi sẽ rollback. `close()` chờ transaction đã nhận trước khi đóng pool. Ingest cảnh báo tiếp tục dùng một câu SQL nguyên tử, sau đó mới ACK.

## Schema và dữ liệu hiện có

Compose mount `database/schema.sql` vào init directory; script chỉ tự chạy khi data directory rỗng. Với volume hiện có, sửa schema bằng migration riêng. Không dùng `docker compose down -v` để cập nhật schema.

Đổi mật khẩu trong `.env` không tự đổi mật khẩu role đã được tạo trong volume. Lỗi `28P01` cần đối chiếu credentials với role thực tế. `ECONNREFUSED` thường cần kiểm tra service/cổng; nếu dùng cổng host khác, cập nhật `DB_PORT` cho backend.

## Migration 001 — ingest cảnh báo ngã

SP2-BE-01 thêm vào `fall_events` các cột `event_id`, `source`, `boot_id`, `uptime_ms`, `occurred_at`, `received_at` (UTC) và chỉ mục duy nhất `fall_events_device_event_uq (device_id, event_id)` để chống trùng. Database mới đã có trong `schema.sql`. Volume đã có dữ liệu chạy một lần từ gốc repo (chạy lại không lỗi, không xóa dữ liệu):

```powershell
Get-Content database/migrations/001_fall_events_ingest.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db
```

Đổi `-U`/`-d` nếu `.env` dùng tên khác. Bản ghi cũ có `event_id` NULL, không vi phạm chỉ mục duy nhất. Sau migration, `GET /api/events` trả thêm các cột trên; backend chưa migrate sẽ trả 500 khi đọc sự kiện. Đã kiểm thử trên schema nền cũ và schema mới, xem [VALIDATION.md](VALIDATION.md#sp2-be-01--18122026).

## Migration 002 — lưu sự kiện và index telemetry

Chạy sau 001. Migration đặt mặc định UTC cho `fall_events.received_at` ở bản ghi mới và thêm index `(device_id, created_at DESC NULLS LAST, id DESC)` cho API đọc telemetry.

```powershell
Get-Content database/migrations/002_event_storage.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db
```

Migration chạy lại an toàn và giữ nguyên mốc thời gian cũ. `002_event_storage.down.sql` gỡ default và index, giữ dữ liệu. Dùng `npm run test:storage-postgres` với `STORAGE_TEST_DB` và `POSTGRES_DB` trùng nhau, có tiền tố `fallguard_storage_` và `DB_HOST=127.0.0.1`. Test tự tạo schema riêng, kiểm tra upgrade `001 → 002 → 003`, so sánh với schema mới và thử rollback 002.

## Migration 003 — lệnh downlink

SP3-BE-02 thêm vào `command_logs` (bảng đã có trong schema nền) các cột `command_id`, `status`, `expires_at`, `sent_at`, `acked_at` (UTC) và `reason`, chỉ mục duy nhất `command_logs_command_id_uq (command_id)` và chỉ mục `command_logs_device_created_idx (device_id, created_at DESC)` cho lịch sử lệnh. Trạng thái: `PENDING` → `SENT` → `ACKED`/`REJECTED`, hoặc `FAILED`/`TIMEOUT`; xem [API_DOCUMENTATION.md](API_DOCUMENTATION.md#get-apidevicesidcommands). Database mới đã có trong `schema.sql`. Volume đã có dữ liệu chạy một lần từ gốc repo (chạy lại không lỗi, không xóa dữ liệu):

```powershell
Get-Content database/migrations/003_command_logs.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db
```

Bản ghi cũ có `command_id`/`status` NULL, không vi phạm chỉ mục duy nhất và không hiện trong `GET /api/devices/:id/commands`. Backend chưa migrate sẽ trả 500 `INTERNAL_ERROR` khi gửi hoặc đọc lệnh. Schema chưa có ràng buộc `CHECK` cho `status`; giá trị do backend kiểm soát.

## Migration 004 — lượt chạy Virtual Simulator

Bảng mới `simulator_runs (run_id PK, device_id, sample_count, samples JSONB, received_at UTC)` và chỉ mục `simulator_runs_device_received_idx (device_id, received_at DESC)`. Bảng lưu các lượt gửi từ `POST /api/simulator/runs`. Dữ liệu mô phỏng **không** ghi vào `telemetry_logs`/`fall_events` và không có khóa ngoại tới `devices`, để simulator không tạo thiết bị thật và không lẫn vào KPI phần cứng. Database mới đã có trong `schema.sql`. Volume đã có dữ liệu chạy một lần:

```powershell
Get-Content database/migrations/004_simulator_runs.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db
```

Backend chưa migrate sẽ trả 500 `INTERNAL_ERROR` cho `POST /api/simulator/runs`; các API khác không bị ảnh hưởng.

## Migration 005 — cực trị gia tốc trên dashboard

Các cột `svm_min`, `svm_max`, `sample_count` và `impact_g` lưu cực trị, số mẫu và ngưỡng va chạm của mỗi gói telemetry. Chạy migration trước khi cập nhật backend trên volume cũ. Bản ghi trước đó giữ giá trị `NULL` cho các cột mới.

```powershell
Get-Content database/migrations/005_telemetry_extrema.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db
```

Mỗi gói khoảng 2 giây một lần, tương đương tối đa khoảng 43.200 dòng/ngày cho mỗi thiết bị kết nối liên tục. Chỉ mục `(device_id, created_at)` nằm trong migration 002.
