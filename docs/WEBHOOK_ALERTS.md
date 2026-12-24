# Cảnh báo Telegram / Email — SP3-BE-01

Phụ trách: Nguyễn Hữu Chính. Khi backend lưu **một sự kiện ngã mới** (cùng lúc phát Socket.io `EMERGENCY_FALL_DETECTED`, xem [REALTIME_ALERTS.md](REALTIME_ALERTS.md)), `backend/services/webhookAlert.js` gửi tin nhắn tới nhóm Telegram gia đình và email người giám hộ. Tin Telegram có hai nút `[Đã hỗ trợ an toàn]` và `[Báo nhầm]`; bấm nút sẽ đánh dấu sự kiện đã xử lý trong PostgreSQL.

```mermaid
sequenceDiagram
    participant S as Backend (ingest)
    participant P as PostgreSQL
    participant W as webhookAlert
    participant T as Telegram Bot API
    participant M as SMTP
    S->>P: INSERT fall_events (sự kiện mới)
    S-->>S: event_ack + Socket.io (không chờ webhook)
    S->>W: notifyFall(event) — chỉ xếp hàng
    W->>T: sendMessage (HTML + 2 nút), retry có giới hạn
    W->>M: sendMail (text + HTML), retry có giới hạn
    T-->>W: getUpdates: callback_query khi người thân bấm nút
    W->>P: UPDATE is_resolved = TRUE (cùng câu SQL với REST resolve)
    W->>T: answerCallbackQuery + editMessageText (ai xử lý, lúc nào)
```

## Cài đặt Telegram

1. Trong Telegram, nhắn `@BotFather` → `/newbot` → đặt tên và username (kết thúc bằng `bot`). BotFather trả **token** dạng `123456789:AA...`. Token là mật khẩu của bot: chỉ ghi vào `.env`, không gửi qua chat/commit.
2. Tạo nhóm gia đình, thêm bot vào nhóm. Nút bấm dùng callback nên không cần tắt privacy mode.
3. Lấy **chat ID**: gửi lệnh `/start@ten_bot` trong nhóm (privacy mode đang bật nên bot không nhận tin nhắn thường trong nhóm, chỉ nhận lệnh có kèm tên bot), sau đó mở trên máy của mình `https://api.telegram.org/bot<TOKEN>/getUpdates` và tìm `"chat":{"id":-100...}`. ID nhóm là số âm; chat riêng với bot là số dương. Làm bước này **khi backend đang tắt**, vì backend cũng đọc `getUpdates` và sẽ xác nhận các update đã đọc.
4. Ghi vào `.env` ở gốc repo:

```dotenv
TELEGRAM_BOT_TOKEN=123456789:replace_with_token_from_botfather
TELEGRAM_CHAT_ID=-1001234567890
```

Nhiều chat: phân cách bằng dấu phẩy, ví dụ `-1001234567890,987654321`. Chỉ các chat này nhận cảnh báo và chỉ nút bấm từ các chat này được chấp nhận. Trong nhóm, **mọi thành viên** đều bấm được nút.

Nếu bot từng được đặt webhook (`setWebhook`) hoặc một tiến trình khác đang chạy cùng token, `getUpdates` trả 409 và nút bấm không hoạt động; backend ghi log `Telegram polling failed` và thử lại sau 30 giây. Mỗi token chỉ chạy **một** backend.

## Cài đặt Email (ví dụ Gmail)

1. Bật xác minh 2 bước cho tài khoản Gmail gửi cảnh báo (nên dùng tài khoản riêng của nhóm).
2. Tạo **App Password** tại Google Account → Security → App passwords. Dùng mật khẩu 16 ký tự này, không dùng mật khẩu đăng nhập. Google hiển thị mật khẩu thành 4 nhóm cách nhau bởi dấu cách: bỏ hết dấu cách khi ghi vào `.env`.
3. Ghi vào `.env`:

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=fallguard.alert@gmail.com
SMTP_PASS=replace_with_app_password
ALERT_EMAIL_FROM=Fall-Guard <fallguard.alert@gmail.com>
ALERT_EMAIL_TO=nguoithan1@example.com,nguoithan2@example.com
```

`SMTP_SECURE=false` với cổng 587 dùng STARTTLS; khi có `SMTP_USER`, backend **bắt buộc TLS** nên mật khẩu không đi dạng rõ. Cổng 465 dùng `SMTP_SECURE=true` (để trống thì tự chọn theo cổng). `ALERT_EMAIL_FROM` để trống thì dùng `SMTP_USER`.

## Biến môi trường

| Biến | Bắt buộc cho kênh | Ghi chú |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Telegram | Token từ BotFather, kiểm tra định dạng khi khởi động |
| `TELEGRAM_CHAT_ID` | Telegram | Một hoặc nhiều chat ID dạng số, phân cách bằng dấu phẩy |
| `SMTP_HOST` | Email | |
| `SMTP_PORT` | Không | Mặc định 587 |
| `SMTP_SECURE` | Không | `true`/`false`; trống: `true` khi cổng 465 |
| `SMTP_USER`, `SMTP_PASS` | Email (nếu SMTP cần đăng nhập) | Phải có cả hai hoặc không có cả hai |
| `ALERT_EMAIL_FROM` | Không | Mặc định `SMTP_USER` |
| `ALERT_EMAIL_TO` | Email | Một hoặc nhiều địa chỉ, phân cách bằng dấu phẩy |

Mỗi kênh bật/tắt độc lập. Thiếu hoặc sai cấu hình thì kênh đó tắt, backend ghi **một** cảnh báo lúc khởi động, chỉ nêu tên biến:

```text
[Webhook] Telegram alerts disabled: missing TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
[Webhook] Email alerts disabled: missing ALERT_EMAIL_TO, SMTP_PASS
```

Khi bật: `[Webhook] Telegram alerts enabled for 1 chat(s)`, `[Webhook] Email alerts enabled via smtp.gmail.com:587`. Log không bao giờ chứa token, mật khẩu, địa chỉ email hay nội dung request.

## Nội dung tin nhắn

Telegram (HTML, mọi giá trị đều được escape):

```text
🚨 CẢNH BÁO NGÃ KHẨN CẤP 🚨

Thiết bị: esp32_001
Thời điểm: 18/12/2026 17:00:00 (giờ Việt Nam), lúc backend nhận
Lực va chạm: 3.42 g
Góc nghiêng (pitch): 68.0°
Nguồn: vòng tay thật
Vị trí: chưa có vị trí (thiết bị chưa có GPS)
Mã sự kiện: #42 (4b5494d2-5518-4c9d-a60c-ae036179a413)

Hãy liên hệ hoặc tới hỗ trợ người đeo ngay.
[Đã hỗ trợ an toàn] [Báo nhầm]
```

- **Thời điểm** theo `Asia/Ho_Chi_Minh`: dùng `occurred_at` của thiết bị nếu có, nếu không dùng `received_at` và ghi rõ "lúc backend nhận".
- **Lực va chạm** là `svm_peak` (g), **góc nghiêng** là `pitch_angle`; thiếu thì ghi "không có dữ liệu".
- Alert từ simulator có tiêu đề `CẢNH BÁO NGÃ (MÔ PHỎNG)` để người thân không nhầm với ngã thật.
- `#42` là `id` dùng cho `POST /api/events/:id/resolve`.

Email có cùng nội dung, gồm bản text và bản HTML, tiêu đề `🚨 CẢNH BÁO NGÃ KHẨN CẤP: esp32_001 (#42)`. Email không có nút; người nhận xử lý trên dashboard hoặc Telegram.

## Nút bấm Telegram

`callback_data` gọn: `fg:s:42` (đã hỗ trợ an toàn) và `fg:f:42` (báo nhầm), với `42` là `fall_events.id`. Backend đọc nút bằng long polling `getUpdates` (không cần mở cổng/HTTPS công khai), bắt đầu sau khi HTTP server chạy và dừng khi tắt backend.

| Tình huống | Kết quả |
|---|---|
| Bấm `[Đã hỗ trợ an toàn]` lần đầu | `is_resolved = TRUE`; popup "Đã ghi nhận: đã hỗ trợ an toàn."; tin nhắn được sửa thành nội dung gốc + `✅ Đã hỗ trợ an toàn — <tên người bấm>, <giờ VN>`, bỏ hai nút |
| Bấm `[Báo nhầm]` lần đầu | Cũng `is_resolved = TRUE` (xem giới hạn); log mức warn `reported as FALSE ALARM`; tin nhắn thêm `⚠️ Báo nhầm — <tên>, <giờ VN>` |
| Sự kiện đã xử lý trước đó (dashboard, chat khác, bấm lại) | Không ghi CSDL; popup "Sự kiện đã được xử lý trước đó."; tin nhắn ghi chú đã xử lý, bỏ nút |
| Nút từ chat không nằm trong `TELEGRAM_CHAT_ID` | Bỏ qua, không truy cập CSDL; popup "Chat này không được phép xử lý cảnh báo." |
| `callback_data` sai dạng | Bỏ qua; popup "Nút không hợp lệ." |
| Không có sự kiện / CSDL lỗi | Popup "Không tìm thấy sự kiện." / "Lỗi máy chủ, hãy thử lại sau."; tin nhắn giữ nút để bấm lại |

Resolve qua Telegram dùng **cùng câu SQL** với `POST /api/events/:id/resolve` (`resolveFallEvent` trong `eventController.js`), nên vẫn idempotent và không xóa sự kiện.

## Độ tin cậy và giới hạn

- **Không chặn luồng chính:** `notifyFall` chỉ xếp hàng rồi trả về; việc gửi bắt đầu ở tick sau. ACK MQTT và Socket.io không chờ Telegram/SMTP; lỗi webhook không ném vào ingest. Chỉ sự kiện mới mới gửi; bản tin trùng `event_id` không gửi lại.
- **Retry có giới hạn:** mỗi chat Telegram và email là một job riêng, tối đa 3 lần gửi, timeout 10 giây mỗi lần, chờ 1 giây rồi 4 giây giữa các lần. Telegram 429 dùng `retry_after` (tối đa 15 giây). Lỗi không thể tự hết (token sai, chat sai, bot bị chặn, SMTP sai mật khẩu) không retry.
- **Hàng đợi:** tối đa 50 job chờ, 2 job gửi đồng thời; vượt quá thì bỏ và ghi log lỗi. Hàng đợi chỉ nằm trong bộ nhớ: backend tắt/crash trước khi gửi thì cảnh báo đó **không gửi bù** (sự kiện vẫn nằm trong CSDL và dashboard).
- **Tắt backend:** ngừng nhận cảnh báo mới, cho tối đa 3 giây để gửi nốt, sau đó hủy phần còn lại (có log số job bị hủy) và đóng kết nối SMTP.
- Timeout có thể gây **gửi trùng**: nếu Telegram/SMTP đã nhận nhưng phản hồi quá 10 giây, lần retry gửi thêm một tin.
- Gửi thành công chỉ nghĩa là Telegram/SMTP đã nhận, **không** chứng minh người thân đã đọc (xem [LATENCY_TEST_PLAN.md](LATENCY_TEST_PLAN.md)). Mất Internet ở backend thì không có kênh nào tới người thân.
- **Chưa có vị trí:** phần cứng và schema chưa có GPS; tin nhắn ghi "chưa có vị trí (thiết bị chưa có GPS)".
- **Báo nhầm chưa lưu riêng:** schema chỉ có `is_resolved`, nên "Báo nhầm" lưu giống "Đã hỗ trợ an toàn"; lý do chỉ có trong log backend và tin nhắn Telegram. Đề xuất migration sau (phối hợp Nam): `resolution VARCHAR(16)` (`SAFE` / `FALSE_ALARM`), `resolved_at TIMESTAMP`, `resolved_by VARCHAR(64)` để thống kê tỉ lệ báo nhầm.
- Bấm nút **không** gửi `CANCEL_ALARM` xuống thiết bị (lệnh downlink thuộc SP3-BE-02).
- Không dùng `node-telegram-bot-api`: bản 0.66 kéo theo `request` (đã ngừng bảo trì) với các lỗ hổng đã công bố ở `form-data`, `tough-cookie`, `qs`, `uuid` (`npm audit`: 2 critical). Backend chỉ cần 4 method (`sendMessage`, `getUpdates`, `answerCallbackQuery`, `editMessageText`) nên gọi Bot API trực tiếp bằng `fetch` của Node 22 trong `backend/services/telegramClient.js`. `nodemailer` được nâng 6.9 → 10.6.7 để hết các cảnh báo `npm audit` của nó.
- `node server.js` với `.env` có token/SMTP thật sẽ gửi thật cho **mọi** sự kiện mới, kể cả alert từ simulator. `npm run test:mosquitto` cũng nạp `.env` thật: bài này không publish alert nên không gửi cảnh báo, nhưng sẽ gọi `getUpdates` tới Telegram thật. `npm test` và `test:alert-postgres` luôn dùng Telegram giả và tắt email, không gửi mạng.

## Kiểm thử

- `npm test`: `test/alertMessage.test.js` (định dạng, escape HTML, giờ VN, `callback_data`) và `test/webhookAlert.test.js` (Telegram/SMTP giả: cấu hình, retry, timeout, 429, hàng đợi, chỉ sự kiện mới, ACK/socket không bị chậm khi kênh gửi treo, nút bấm, `stop()`).
- `npm run test:alert-postgres`: thêm kiểm tra qua `server.js` thật với PostgreSQL thật và Bot API giả: một tin Telegram cho mỗi sự kiện mới, không gửi cho bản trùng, nút bấm đổi `is_resolved` trong CSDL đúng một lần, chat lạ bị từ chối.

Gửi thật tới Telegram và Gmail đã thử ngày 23/12/2026 với một alert mô phỏng: tin Telegram có hai nút, email đến hộp thư đến, nút **Đã hỗ trợ an toàn** cập nhật CSDL. Xem [VALIDATION.md](VALIDATION.md#sp3-be-01-gửi-thật--23122026).
