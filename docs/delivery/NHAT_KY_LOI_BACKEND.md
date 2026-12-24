# Nhật ký lỗi và bài học kinh nghiệm — Backend

- **Phụ trách:** Nguyễn Hữu Chính
- **Phạm vi:** Node.js/Express backend (`backend/`), luồng MQTT ↔ PostgreSQL ↔ Socket.io, lệnh downlink, cảnh báo Telegram/Email. Đối chiếu `main` tại `9a2500d`, cập nhật ngày 24/12/2026.
- **Nguồn:** lịch sử git, [VALIDATION.md](../VALIDATION.md) và các lần chạy thật trên máy. Chỉ ghi lỗi đã thực sự xảy ra; lỗi phía dashboard xem [NHAT_KY_LOI_FRONTEND.md](NHAT_KY_LOI_FRONTEND.md).

## Bảng tổng hợp lỗi

### Lỗi trong mã nguồn và phụ thuộc

| Mã | Ngày / Commit | Mô tả lỗi | Nguyên nhân gốc | Cách sửa | Kiểm chứng / Bài học |
|---|---|---|---|---|---|
| BE-BUG-01 | 18/12/2026 · `dcd888e` (Trần Đình Nam sửa khi review PR #13) | Tắt server lúc đang có request REST thì request nhận 503 thay vì 200. Trên PostgreSQL đặt múi giờ `Asia/Ho_Chi_Minh`, sự kiện vừa tạo không xuất hiện trong danh sách "hôm nay". | Pool CSDL dùng chung bị đóng trước khi request HTTP, MQTT và heartbeat dừng hẳn. Cột `TIMESTAMP DEFAULT CURRENT_TIMESTAMP` lấy giờ theo múi giờ của phiên kết nối, không phải UTC. | Đổi thứ tự tắt: HTTP, MQTT, heartbeat dừng xong mới đóng pool, giữ hạn chót tổng. Helper đặt `timezone=UTC` cho mọi kết nối. | Trước khi sửa, test hồi quy nhận 503 và hai kết nối trả `Asia/Ho_Chi_Minh`; sau khi sửa, `npm test` 33/33, test tích hợp 9/9 trên PostgreSQL múi giờ khác UTC. **Bài học:** giải phóng tài nguyên theo thứ tự ngược với phụ thuộc; luôn lưu thời gian theo UTC và chỉ đổi múi giờ khi hiển thị. |
| BE-BUG-02 | 19/12/2026 · `33006b2` (PR #20) | Thêm thư viện `node-telegram-bot-api` làm `npm audit` báo lỗ hổng mức critical và moderate. | Thư viện kéo theo gói `request` đã ngừng phát triển, cùng `form-data`, `tough-cookie`, `qs`, `uuid` có cảnh báo bảo mật. | Bỏ thư viện, gọi Telegram Bot API trực tiếp bằng `fetch` có sẵn trong Node.js 22. Nâng `nodemailer` 6.10.1 → 10.6.7. | `npm audit` chỉ còn 3 cảnh báo high có từ trước (xử lý ở BE-BUG-03). **Bài học:** xem cây phụ thuộc trước khi thêm thư viện; với API HTTP đơn giản, tự gọi bằng `fetch` an toàn và nhẹ hơn. |
| BE-BUG-03 | 21/12/2026 · `82b5941` (PR #25) | `npm audit` báo 3 lỗ hổng high ở `engine.io`, `socket.io-adapter`, `ws` (phụ thuộc gián tiếp của Socket.io và MQTT.js). | Phiên bản phụ thuộc gián tiếp trong lockfile đã cũ. | `npm audit fix` không dùng `--force`: `engine.io` 6.6.11 → 6.6.13, `socket.io-adapter` 2.5.8 → 2.5.9, `ws` 8.21.3 → 8.23.3. `package.json` không đổi. | `npm audit` báo 0 lỗ hổng, `npm test` 126/126. **Bài học:** chạy `npm audit` định kỳ, ưu tiên bản vá không đổi phiên bản major để không phá hợp đồng. |
| BE-BUG-04 | 23/12/2026 · `1cfde87` (PR #29) | Route mới `POST /api/simulator/alerts` (PR #26): (a) `device_id` chứa `#` hoặc dấu cách vẫn được lưu vào `devices` và backend publish `event_ack` lên topic chứa `#`; (b) CSDL lỗi trả 400 như thể dữ liệu sai; (c) gọi lúc backend đang dừng thì request treo và sinh unhandled rejection. | Kiểm tra `device_id` chỉ nằm ở biểu thức chính quy của topic MQTT; đường HTTP gọi thẳng `submit` nên bỏ qua. `submit` trả cùng một kết quả `accepted: false` cho mọi loại lỗi. Promise bị từ chối khi dừng không được bắt. | `parseAlert` kiểm tra `device_id` theo đúng quy tắc ID của topic. Tách kết quả `unavailable` để trả 503 `ALERT_INGEST_UNAVAILABLE`, bắt ngoại lệ khi ingest đã dừng. | 3 test mới thất bại trên mã cũ và đạt sau khi sửa; `npm test` 130/130. Frontend coi mọi mã không phải 2xx là lỗi nên tương thích với 503. **Bài học:** kiểm tra đầu vào ở hàm lõi, không chỉ ở một đường vào; khi thêm đường vào mới (HTTP) phải rà lại giả định của đường cũ (MQTT). Phân biệt "dữ liệu sai" (4xx) với "hệ thống chưa sẵn sàng" (5xx) để client biết có nên gửi lại. |

### Lỗi cấu hình và tích hợp khi chạy với dịch vụ thật

| Mã | Ngày | Mô tả lỗi | Nguyên nhân gốc | Cách sửa | Kiểm chứng / Bài học |
|---|---|---|---|---|---|
| BE-BUG-05 | 23/12/2026 | Bot Telegram đã ở trong nhóm nhưng `getUpdates` không trả tin nhắn nào, nên không lấy được chat ID của nhóm. | Bot mặc định bật privacy mode: trong nhóm chỉ nhận lệnh dạng `/lệnh@tên_bot`, không nhận tin nhắn thường. | Gửi `/start@<tên bot>` trong nhóm, `getUpdates` trả chat ID (số âm) và ghi vào `.env`. Sửa hướng dẫn ở [WEBHOOK_ALERTS.md](../WEBHOOK_ALERTS.md) cho đúng. | Sau đó gửi cảnh báo thật thành công ([VALIDATION.md](../VALIDATION.md), mục "SP3-BE-01 gửi thật"). **Bài học:** đọc quy tắc của nền tảng bên ngoài trước khi viết hướng dẫn; tài liệu cài đặt phải được người khác làm theo thử. |
| BE-BUG-06 | 23/12/2026 | Khi kiểm tra cấu hình trước lượt gửi thật, `SMTP_PASS` dài 19 ký tự thay vì 16. | Google hiển thị App Password thành 4 nhóm cách nhau bởi dấu cách; dán nguyên vào `.env` thì dấu cách thành một phần mật khẩu. | Bỏ dấu cách, kiểm tra đăng nhập bằng `transporter.verify()` trước khi gửi bất kỳ email nào. Bổ sung lưu ý vào WEBHOOK_ALERTS.md. | `verify()` đạt, email cảnh báo vào hộp thư đến, không vào Spam. **Bài học:** kiểm tra từng cấu hình bằng một bước riêng, không gửi thật trước khi xác minh; không in mật khẩu ra log khi kiểm tra (chỉ kiểm tra độ dài). |
| BE-BUG-07 | 23/12/2026 | Lượt chạy demo đầu tiên ngay sau khi khởi động backend: `GET /api/devices` trả danh sách rỗng, không có sự kiện. | Script `demo:device` gửi bản tin khi backend chưa kết nối và subscribe broker xong; bản tin gửi lúc đó không có ai nhận. | Chờ backend ghi `[MQTT] Subscribed fallguard/v1/devices/+/+` rồi chạy lại: thiết bị `ONLINE`, nhận `event_ack STORED`. | **Bài học:** kịch bản demo phải có bước "chờ hệ thống sẵn sàng". Hướng cải thiện: thêm endpoint health để script và người demo kiểm tra trước. |
| BE-BUG-08 | 23/12/2026 | Long polling Telegram báo `UND_ERR_CONNECT_TIMEOUT` một lần trong lúc chạy thật. | Mạng chập chờn khi kết nối tới `api.telegram.org`. | Không cần sửa: cơ chế thử lại có sẵn tự kết nối lại; cảnh báo và nút bấm vẫn hoạt động. | Ghi trong [VALIDATION.md](../VALIDATION.md). **Bài học:** mọi kết nối ra dịch vụ bên ngoài cần có thời gian chờ, thử lại và backoff ngay từ thiết kế; lỗi mạng ngắn không được làm dừng luồng cảnh báo. |

### Lỗi quy trình làm việc nhóm

| Mã | Ngày / Commit | Mô tả | Nguyên nhân | Cách xử lý | Bài học |
|---|---|---|---|---|---|
| BE-BUG-09 | 19/12/2026 · `29bf8f3` (PR #23) | PR #23 (telemetry và simulator API) bị conflict, không merge được. | PR #22 của Nam đã merge trước và sửa cùng đoạn trạng thái trong `README.md` và `docs/MQTT_TOPICS_SPEC.md`. | Merge `main` vào nhánh, gộp nội dung của cả hai bên, cập nhật `PROJECT_STATUS.md`, chạy lại test rồi push. | Pull `main` trước khi mở PR; đoạn trạng thái chung nên tách theo từng phần phụ trách để giảm sửa chồng. |

## Lỗi được chặn trước khi merge bằng kiểm thử đột biến

Ngoài các lỗi trên, backend dùng kiểm thử đột biến: cố ý đưa lỗi vào mã, chạy test để xác nhận bộ test phát hiện được, rồi khôi phục. Chi tiết trong [VALIDATION.md](../VALIDATION.md).

| Lỗi cố ý đưa vào | Kết quả |
|---|---|
| Gửi `event_ack` trước khi lưu CSDL | `alertIngest.test.js` thất bại 3/9 |
| Phát Socket.io cả cho cảnh báo trùng | Test tích hợp chống trùng thất bại |
| Publish lệnh downlink trước khi ghi `command_logs` | `npm test` thất bại 10/68 |
| Bỏ điều kiện `device_id` khi ghi `command_ack` | Test tích hợp ack sai thiết bị thất bại |
| Cho ingest chờ gửi Telegram/Email xong | 6/16 test webhook thất bại, ingest mất 1002 ms |
| Bỏ kiểm tra chat ID của nút Telegram | Test nút bấm từ chat lạ thất bại |
| Đổi múi giờ lọc ngày sang UTC | Test tích hợp REST thất bại 3/5 |

## Vấn đề còn tồn tại (đã ghi nhận, chưa sửa)

| Hạng mục | Hiện trạng | Hướng xử lý đề xuất |
|---|---|---|
| Xác thực và phân quyền | REST API và Socket.io chưa có xác thực: client tới được backend có thể đọc dữ liệu và gửi lệnh tới mọi thiết bị. Hiện giảm thiểu bằng cách backend chỉ lắng nghe `127.0.0.1` và giới hạn CORS. | JWT hai vai trò (người thân, quản trị), kiểm tra quyền theo thiết bị, giới hạn tần suất. |
| "Báo nhầm" | Lưu giống "Đã hỗ trợ an toàn" (`is_resolved = TRUE`); lý do chỉ có trong log và tin Telegram. | Migration thêm `resolution`, `resolved_at`, `resolved_by`. |
| Hàng đợi Telegram/Email | Chỉ nằm trong bộ nhớ: backend tắt trước khi gửi thì không gửi bù; hết thời gian chờ có thể gây gửi trùng. | Lưu hàng đợi vào CSDL hoặc dùng hàng đợi bền vững. |
| Resolve từ Telegram | Backend không phát sự kiện Socket.io khi resolve qua nút Telegram; dashboard chỉ cập nhật ở lần nạp REST 5 giây sau. | Phát thêm sự kiện resolve qua Socket.io. |
| Lệnh downlink | Trạng thái `TIMEOUT` chỉ được ghi khi đọc lịch sử. Hết 3 giây không có PUBACK thì ghi `FAILED`, nhưng gói QoS 1 vẫn có thể tới thiết bị; ack thật khi đó ghi đè `FAILED`. | Job nền chuyển `TIMEOUT`; tách trạng thái "chưa rõ" với "thất bại". |
| Dữ liệu telemetry | Chưa có chính sách xóa dữ liệu cũ (khoảng 43.200 dòng/ngày/thiết bị ở nhịp 2 giây). | Xóa hoặc gộp theo lịch, ví dụ giữ dữ liệu thô 30 ngày. |

## Bài học rút ra

1. **Chốt hợp đồng bằng test, không chỉ bằng tài liệu.** Các lỗi tích hợp nặng nhất (BE-BUG-04 và FE-BUG-01, FE-BUG-02 phía frontend) đều do hai bên hiểu khác nhau về định dạng dữ liệu. Test hợp đồng ở cả hai phía phát hiện ngay khi có thay đổi.
2. **Thứ tự thao tác quyết định tính đúng.** Lưu CSDL rồi mới ACK, ghi `command_logs` rồi mới publish, dừng mọi luồng rồi mới đóng pool. Kiểm thử đột biến cho thấy chỉ cần đảo một bước là mất dữ liệu hoặc gửi trùng.
3. **Thử với dịch vụ thật sớm hơn.** Test giả lập Telegram/SMTP đều đạt, nhưng privacy mode của bot và định dạng App Password chỉ lộ ra khi chạy thật (BE-BUG-05, BE-BUG-06).
4. **Phụ thuộc cũng là mã của mình.** Hai lần vá lỗ hổng (BE-BUG-02, BE-BUG-03) đến từ thư viện gián tiếp; cần chạy `npm audit` trong quy trình thường xuyên.
