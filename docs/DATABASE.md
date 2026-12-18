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

API dùng pool chung với heartbeat và ingest cảnh báo. `transaction(callback)` dành cho thao tác nhiều câu SQL cần commit/rollback cùng nhau; không chạy `BEGIN`/`COMMIT` bằng các lần `db.query` độc lập qua pool.

### Transaction trên cùng connection

```js
const result = await db.transaction(async tx => {
    await tx.query('INSERT INTO devices (device_id) VALUES ($1) ON CONFLICT DO NOTHING', [deviceId]);
    return tx.query(`INSERT INTO fall_events (device_id, event_id)
        VALUES ($1, $2) ON CONFLICT (device_id, event_id) DO NOTHING RETURNING id`,
    [deviceId, eventId]);
});
// Chỉ gửi event_ack sau await transaction(): COMMIT đã thành công.
// result.rows rỗng: bản trùng, ACK lại nhưng không phát cảnh báo mới.
```

Callback nhận duy nhất `tx.query(text, values)` trên một connection đã BEGIN. Phải await mọi query; không tự BEGIN/COMMIT/ROLLBACK, không giữ handle để dùng ngoài callback, không gọi `db.close()` từ callback. Không dùng `db.query()` bên trong callback vì nó có thể lấy connection khác. Chưa hỗ trợ nested transaction/savepoint.

Callback trả về giá trị bất kỳ; helper chỉ resolve giá trị đó sau COMMIT. Lỗi callback, query hoặc COMMIT làm transaction reject; helper thử ROLLBACK và luôn release client. Nếu ROLLBACK thất bại, client bị loại khỏi pool và lỗi ban đầu vẫn được trả lại. Nếu callback nuốt lỗi SQL khiến PostgreSQL trả ROLLBACK ở bước COMMIT, helper cũng reject thay vì báo thành công.

`close()` từ chối query/transaction mới ngay lập tức, chờ các transaction đã nhận hoàn tất (kể cả đang chờ connection), rồi mới đóng pool. Những query tiếp theo qua `tx` trong callback đang chạy vẫn hợp lệ. Caller phải giới hạn thời gian callback; deadline shutdown của server vẫn giới hạn thời gian dừng ứng dụng.

Ingest alert của Chính hiện dùng một câu SQL CTE nguyên tử nên chưa cần chuyển sang transaction nhiều câu. Helper mới phục vụ luồng sync hoặc nghiệp vụ nhiều bước tiếp theo; task này không đổi ACK/Socket.io.

## Schema và dữ liệu hiện có

Compose mount `database/schema.sql` vào init directory; script chỉ tự chạy khi data directory rỗng. Với volume hiện có, sửa schema bằng migration riêng. Không dùng `docker compose down -v` để cập nhật schema.

Đổi mật khẩu trong `.env` không tự đổi mật khẩu role đã được tạo trong volume. Lỗi `28P01` cần đối chiếu credentials với role thực tế. `ECONNREFUSED` thường cần kiểm tra service/cổng; nếu dùng cổng host khác, cập nhật `DB_PORT` cho backend.

## Migration 001 — ingest cảnh báo ngã

SP2-BE-01 thêm vào `fall_events` các cột `event_id`, `source`, `boot_id`, `uptime_ms`, `occurred_at`, `received_at` (UTC) và chỉ mục duy nhất `fall_events_device_event_uq (device_id, event_id)` để chống trùng. Database mới đã có trong `schema.sql`. Volume đã có dữ liệu chạy một lần từ gốc repo (chạy lại không lỗi, không xóa dữ liệu):

```powershell
Get-Content database/migrations/001_fall_events_ingest.sql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db
```

Đổi `-U`/`-d` nếu `.env` dùng tên khác. Bản ghi cũ có `event_id` NULL, không vi phạm chỉ mục duy nhất. Sau migration, `GET /api/events` trả thêm các cột trên; backend chưa migrate sẽ trả 500 khi đọc sự kiện. Đã kiểm thử trên schema nền cũ và schema mới, xem [VALIDATION.md](VALIDATION.md#sp2-be-01--18122026).

Kết quả hiện có chưa chứng minh persistence qua restart PostgreSQL hoặc luồng `sync` gửi bù offline (Spiral 3).

## Migration 002 — nền tảng lưu trữ sự kiện của Nam

Nhánh này phát triển trên `feat/sp2-be01-socket-gateway` của Chính (`8e09b1c`), tái sử dụng migration 001 thay vì tạo bộ cột trùng. Giữ `occurred_at`/`received_at` là TIMESTAMP chứa UTC để tương thích các phép `AT TIME ZONE 'UTC'` trong API/ingest. Việc chuyển sang TIMESTAMPTZ cần migration và sửa các phép chuyển đổi trong cùng đợt riêng.

002 thêm default UTC cho `received_at` của bản ghi mới và index `(device_id, created_at DESC NULLS LAST, id DESC)` phục vụ lấy 50 telemetry gần nhất. Giữ nguyên `id` SERIAL, `is_synced` và chỉ mục UNIQUE `(device_id,event_id)` từ 001. Các dòng lịch sử không được điền event_id hoặc thời gian nhận giả. Luồng ingest mới bắt buộc kiểm tra device_id/event_id; nhiều dòng cũ có NULL vẫn hợp lệ. Sự kiện retry không được ghi đè timestamp nhận lần đầu hoặc trạng thái resolve. `occurred_at` có thể NULL khi thiết bị chưa đồng bộ giờ.

Sao lưu database trước khi triển khai. Chạy theo thứ tự từ gốc repo; đổi role/database theo cấu hình thực:

```bash
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db < database/migrations/001_fall_events_ingest.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db < database/migrations/002_event_storage.sql
```

Database mới chỉ cần `schema.sql`; không mount toàn bộ thư mục migrations vào init hook vì có cả file rollback. Mỗi lần chạy 002 nằm trong transaction; chạy lại không đổi dữ liệu. ALTER/CREATE INDEX lấy lock trên bảng: triển khai lúc ít ghi và kiểm tra kích thước bảng trước khi chạy. Không xóa volume để nâng cấp.

Rollback riêng 002 (sau khi dừng writer đang thay đổi cấu trúc):

```bash
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U fallguard -d fallguard_db < database/migrations/002_event_storage.down.sql
```

Rollback bỏ default received_at và index telemetry, giữ nguyên dữ liệu cùng các cột/unique index của 001. Có thể áp dụng lại 002. Không tự dịch timestamp cũ; xử lý theo quy ước timezone ở trên.

### Kiểm thử storage độc lập

Tạo database dùng một lần tên `fallguard_storage_*` trên PostgreSQL local, đặt `STORAGE_TEST_DB` và `POSTGRES_DB` cùng tên, `DB_HOST=127.0.0.1` cùng port/user/password của database thử rồi chạy `npm run test:storage-postgres` trong backend. Tài khoản cần quyền CREATE SCHEMA trong database thử. Nên đặt timezone server là `Asia/Ho_Chi_Minh` để kiểm chứng default UTC.

Test tự tạo/xóa hai schema ngẫu nhiên, kiểm tra nâng cấp từ fixture schema cũ, chạy lại migration, rollback 002, so sánh schema mới, chống trùng, timestamp, commit/rollback và shutdown transaction. Không dùng database triển khai cho bài này. Chưa kiểm chứng sync/LWT hoặc persistence qua restart.
