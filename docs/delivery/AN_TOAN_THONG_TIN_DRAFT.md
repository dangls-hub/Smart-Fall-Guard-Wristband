# Hồ sơ an toàn thông tin — bản nháp

- **Căn cứ:** slide Chương 4 của môn học, mục 4.5.5 "Danh mục kiểm tra tối thiểu trước khi bàn giao" (trang 67–68) và Bài tập 4.4 (trang 75): hồ sơ 6–8 trang, là một chương độc lập trong báo cáo; mỗi mục ghi **đã làm / chưa làm / không áp dụng (kèm lý do)**, mục "đã làm" phải có bằng chứng.
- **Phân công viết:** Trần Đình Nam viết chính (hạ tầng, đối chiếu tiêu chuẩn, pháp lý); Phạm Việt Tiến (thiết bị); Nguyễn Hữu Chính (backend, mục 3).
- **Trạng thái:** bảng ở mục 2 và phần backend ở mục 3–4 đã điền theo repo tại `main` `9a2500d` ngày 24/12/2026. Ô ghi "cần xác nhận" do người phụ trách kiểm tra lại trên hệ thống thật. Các mục 5–7 đang chờ bổ sung.

## 1. Phạm vi và tài sản cần bảo vệ

Hệ thống gồm vòng đeo tay ESP8266, broker Mosquitto, backend Node.js, PostgreSQL, dashboard React và hai kênh cảnh báo Telegram/Email. Tài sản cần bảo vệ:

| Tài sản | Vì sao quan trọng |
|---|---|
| Sự kiện ngã và dữ liệu gia tốc | Dữ liệu sức khỏe của người cao tuổi, là dữ liệu cá nhân nhạy cảm |
| Lệnh downlink (`CANCEL_ALARM`, `CONFIG_THRESHOLD`) | Kẻ xấu gửi được lệnh có thể tắt báo động hoặc nâng ngưỡng để thiết bị không báo ngã: ảnh hưởng trực tiếp tới an toàn tính mạng |
| Danh tính thiết bị | Giả mạo thiết bị có thể tạo cảnh báo giả hoặc che cảnh báo thật |
| Thông tin liên hệ nhận cảnh báo | Chat ID Telegram, địa chỉ email của người thân |
| Thông tin bí mật | Mật khẩu MQTT và PostgreSQL, token bot Telegram, App Password Gmail, khóa riêng TLS |

## 2. Danh mục kiểm tra 12 mục (mục 4.5.5)

| # | Mục kiểm tra | Trạng thái | Bằng chứng / lý do | Người xác nhận |
|---|---|---|---|---|
| 1 | Đã đổi toàn bộ mật khẩu mặc định của mọi thành phần | **Đã làm** (cần xác nhận) | Broker: `allow_anonymous false`, `password_file` chứa hash tạo bằng `mosquitto_passwd` ([broker/mosquitto.conf](../../broker/mosquitto.conf)). PostgreSQL: Compose bắt buộc đặt `POSTGRES_PASSWORD` trong `.env`, không có giá trị mặc định ([docker-compose.yml](../../docker-compose.yml)). Dashboard chưa có tài khoản đăng nhập (xem mục 6). Thiết bị: mật khẩu Wi-Fi/MQTT nằm trong `device_config.h` riêng từng bo | Nam, Tiến |
| 2 | Mỗi thiết bị có danh tính riêng | **Đã làm** | Mỗi thiết bị một tài khoản MQTT; ACL `pattern write fallguard/v1/devices/%u/...` chỉ cho ghi vào nhánh của chính mình ([broker/acl.conf](../../broker/acl.conf)). Thử thật: `esp32_002` publish giả mạo lên topic của `esp32_001` bị chặn, không ghi CSDL, không nhận ACK; `esp32_002` subscribe lệnh của `esp32_001` nhận 0 bản tin ([VALIDATION.md](../VALIDATION.md), SP2-BE-01 và SP3-BE-02). Backend còn từ chối payload có `device_id` khác topic | Tiến xác nhận mỗi bo một tài khoản |
| 3 | Toàn bộ kênh truyền đã mã hóa; không còn cổng không mã hóa mở ra ngoài mạng nội bộ | **Một phần** | Thiết bị ↔ broker: TLS 1.2 qua cổng 8883 ([broker/mosquitto.tls.conf](../../broker/mosquitto.tls.conf), [docker-compose.tls.yml](../../docker-compose.tls.yml)); bo thật xác nhận dùng TLS 1.2 ([FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md)). Chế độ TLS thay hẳn cổng 1883, không mở song song. Backend → Telegram qua HTTPS; backend → Gmail qua STARTTLS với `requireTLS`. **Chưa có:** HTTPS cho REST API, Socket.io và dashboard (đang chạy HTTP, chỉ trên `127.0.0.1` hoặc LAN demo) | Nam |
| 4 | Thiết bị xác minh chứng thư máy chủ; không còn lệnh tắt xác minh | **Đã làm** (cần xác nhận) | Firmware dùng `setTrustAnchors` với CA của nhóm ([device_network.cpp:114](../../firmware/SmartFallGuard/device_network.cpp#L114)); tìm trong mã nguồn không có `setInsecure`. Biên bản nghiệm thu ghi bo kiểm tra CA và tên DNS | Tiến |
| 5 | Không còn thông tin bí mật trong mã nguồn hoặc kho mã | **Đã làm** | `.gitignore` loại `.env`, `device_config.h`, `wifi_secrets.h`, `certs/*.key`, `broker/passwd`. `.env.example` chỉ có giá trị mẫu. Quét các file đang theo dõi trong git ngày 24/12/2026 (mẫu token bot, khóa riêng PEM, App Password): không có kết quả. Backend lọc thông tin đăng nhập khỏi log, có test kiểm tra log không chứa token/mật khẩu | Chính |
| 6 | API có xác thực và phân quyền | **Chưa làm** | Lý do: phạm vi đồ án là prototype chạy trong mạng nội bộ. Giảm thiểu hiện tại: backend mặc định chỉ lắng nghe `127.0.0.1`, CORS chỉ cho origin của dashboard. Rủi ro và hướng xử lý ở mục 4 | Chính |
| 7 | Đã đóng mọi cổng và dịch vụ không cần thiết | **Một phần** (cần xác nhận) | Compose chỉ mở cổng trên `127.0.0.1` (1883, 5432); chế độ TLS chỉ mở 8883 trên địa chỉ LAN do `MQTT_BIND_ADDRESS` chỉ định. Backend lắng nghe `127.0.0.1` mặc định. Chưa có kết quả quét cổng máy chủ của nhóm | Nam |
| 8 | Có cập nhật firmware từ xa, xác minh chữ ký, có phương án quay lui | **Chưa làm** | Firmware chưa có OTA, prototype nạp qua USB. Rủi ro: không vá lỗi từ xa được khi đã phát cho người dùng | Tiến |
| 9 | Có danh sách tài sản (vị trí, phiên bản firmware, ngày cấp và hạn chứng thư) | **Chưa làm** | Cần lập bảng ngắn: `device_id`, người dùng/vị trí, commit firmware, ngày cấp tài khoản MQTT, hạn chứng thư. Script cấp chứng thư đặt CA 3650 ngày, chứng thư broker 365 ngày ([scripts/provision-mqtt-tls.sh](../../scripts/provision-mqtt-tls.sh)) | Nam |
| 10 | Có nhật ký truy cập và thao tác quản trị, lưu ở nơi người dùng thường không xóa được | **Một phần** | Bảng `command_logs` lưu mọi lệnh downlink: thời điểm tạo, gửi, hết hạn, trạng thái, kết quả ack. Resolve qua Telegram ghi tên người bấm vào log và tin nhắn. **Chưa có:** nhật ký truy cập REST theo người dùng (chưa có tài khoản), log ứng dụng chỉ ra console | Chính |
| 11 | Đã xác định thời hạn lưu dữ liệu và cơ chế xóa | **Chưa làm** | Chưa có chính sách xóa `telemetry_logs` (khoảng 43.200 dòng/ngày/thiết bị). Đề xuất ở mục 4 | Chính |
| 12 | Đã xác định căn cứ pháp lý; có cơ chế lấy đồng ý và cho phép yêu cầu xóa dữ liệu cá nhân | **Chưa làm** | Hệ thống thu dữ liệu sức khỏe của người cao tuổi. Cần viết ở mục 7 | Nam |

**Tổng hợp:** 4 mục đã làm, 3 mục làm một phần, 5 mục chưa làm (chưa tính các ô cần xác nhận).

## 3. Phía backend (Nguyễn Hữu Chính)

### 3.1 Kiểm tra đầu vào

- **MQTT:** chỉ nhận topic khớp mẫu `fallguard/v1/devices/{device_id}/{loại}`, `device_id` theo quy tắc chữ, số, `_`, `-`, tối đa 64 ký tự. Payload phải có `device_id` trùng với topic. Bỏ qua bản tin retained và JSON sai, chỉ ghi cảnh báo vào log.
- **REST:** tham số sai (`device_id`, `id`, ngày) trả 400 và **không truy vấn CSDL**. Lệnh downlink chỉ chấp nhận danh sách trắng `CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD`; `params` kiểm tra từng khóa, kiểu và khoảng ngưỡng.
- **HTTP simulator:** sau lỗi BE-BUG-04 ([NHAT_KY_LOI_BACKEND.md](NHAT_KY_LOI_BACKEND.md)), `device_id` được kiểm tra tại hàm lõi `parseAlert`, áp dụng cho cả MQTT lẫn HTTP.
- **SQL:** mọi câu truy vấn dùng tham số `$1, $2...` của `pg`, không ghép chuỗi đầu vào vào SQL.

### 3.2 Toàn vẹn dữ liệu

- Ràng buộc UNIQUE `(device_id, event_id)` chống ghi trùng cảnh báo khi thiết bị gửi lại.
- Backend chỉ gửi `event_ack` **sau khi** CSDL đã lưu. Ghi `command_logs` trước rồi mới publish lệnh.
- `command_ack` chỉ được ghi khi `device_id` trùng với thiết bị nhận lệnh; ack đầu tiên thắng.
- Kiểm thử đột biến xác nhận test phát hiện được nếu đảo các thứ tự trên (xem nhật ký lỗi).

### 3.3 Bí mật và nhật ký

- Thông tin đăng nhập chỉ đọc từ `.env`. Log lỗi MQTT dùng mã chẩn đoán đã lọc, không in URL hay thông báo thư viện có thể chứa mật khẩu. Test kiểm tra log webhook không chứa token/mật khẩu.
- Nút Telegram chỉ được chấp nhận từ chat nằm trong `TELEGRAM_CHAT_ID`; chat lạ bấm không đổi CSDL (có test).

### 3.4 Giới hạn tài nguyên (chống quá tải)

| Thành phần | Giới hạn |
|---|---|
| Cảnh báo / ack lệnh / ghi telemetry đang xử lý đồng thời | 100 mỗi loại; vượt thì tạm không nhận và ghi log (cảnh báo chưa được ACK nên thiết bị sẽ gửi lại) |
| Socket.io | Bản tin client tối đa 4 KB, mỗi kết nối tối đa 50 phòng thiết bị |
| Body JSON REST | Mặc định 100 KB của Express |
| Hàng đợi Telegram/Email | 50 việc, 2 việc đồng thời, tối đa 3 lần gửi, hết thời gian chờ sau 10 giây |

### 3.5 Phụ thuộc

- Bỏ `node-telegram-bot-api` vì kéo theo gói có lỗ hổng critical (BE-BUG-02); vá `engine.io`, `socket.io-adapter`, `ws` (BE-BUG-03).
- `npm audit` phía backend ngày 21/12/2026: **0 lỗ hổng**.

## 4. Rủi ro còn lại phía backend

| Rủi ro | Hậu quả | Giảm thiểu hiện tại | Hướng xử lý | Mức |
|---|---|---|---|---|
| REST và Socket.io chưa xác thực | Ai vào được mạng chạy backend có thể đọc dữ liệu sức khỏe, gửi `CANCEL_ALARM` hoặc nâng ngưỡng | Backend chỉ lắng nghe `127.0.0.1`; CORS giới hạn origin | JWT hai vai trò, kiểm tra quyền theo thiết bị, giới hạn tần suất, ghi nhật ký truy cập | **Cao** nếu triển khai ngoài mạng nội bộ |
| REST/dashboard chạy HTTP | Lộ dữ liệu khi dùng qua mạng không tin cậy | Chỉ dùng loopback/LAN demo | Đặt reverse proxy HTTPS (ví dụ Nginx) trước backend | Trung bình |
| Mọi thành viên nhóm Telegram bấm được nút | Một người bấm nhầm "Đã hỗ trợ an toàn" làm cảnh báo đóng sớm | Tin nhắn ghi rõ tên người bấm và thời điểm | Chỉ cho phép danh sách người dùng Telegram được chỉ định | Trung bình |
| Chưa có chính sách lưu trữ | Dữ liệu sức khỏe giữ vô thời hạn; CSDL phình to | Không | Xóa telemetry thô sau 30 ngày, giữ sự kiện ngã theo thỏa thuận với người dùng | Trung bình |
| Log ứng dụng chỉ ra console | Mất dấu vết khi cần điều tra | `command_logs` lưu lệnh trong CSDL | Ghi log ra nơi lưu tập trung, chỉ quản trị viên xóa được | Thấp |

## 5. Phía hạ tầng — chờ Trần Đình Nam

Gợi ý nội dung: cách cấp chứng thư và khóa TLS cho broker, cách cấp tài khoản MQTT cho thiết bị mới, ma trận ACL, các cổng mở trên máy chủ và kết quả kiểm tra, cách bảo vệ `.env` và file mật khẩu, sao lưu CSDL. Chỉ quét cổng trên máy do nhóm sở hữu (theo lưu ý của Bài tập 4.2).

## 6. Phía thiết bị — chờ Phạm Việt Tiến

Gợi ý nội dung: cách lưu thông tin Wi-Fi/MQTT trên bo, xác minh chứng thư (`setTrustAnchors`, đồng bộ giờ trước khi kiểm tra hạn chứng thư), rủi ro khi mất thiết bị (đọc flash lấy mật khẩu), vì sao chưa có OTA và hướng làm, nút hủy báo động tại chỗ.

## 7. Đối chiếu tiêu chuẩn và pháp lý — chờ Trần Đình Nam

- **ETSI EN 303 645 và NIST IR 8259A:** bảng đối chiếu các yêu cầu chính (không mật khẩu mặc định, cập nhật phần mềm, bảo vệ dữ liệu cá nhân, truyền thông an toàn...) với 12 mục ở mục 2.
- **Pháp lý:** slide Chương 4 dẫn Luật An toàn thông tin mạng 2015 (86/2015/QH13) và Luật An ninh mạng 2018 (24/2018/QH14). Dữ liệu sức khỏe là dữ liệu cá nhân nhạy cảm theo quy định bảo vệ dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP; Luật Bảo vệ dữ liệu cá nhân 2025). Nhóm cần kiểm tra lại văn bản đang có hiệu lực trước khi đưa vào báo cáo. Nêu: mục đích thu thập, sự đồng ý của người dùng hoặc người giám hộ, quyền yêu cầu xóa dữ liệu, thời hạn lưu.
