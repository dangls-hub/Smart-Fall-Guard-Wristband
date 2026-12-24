# Hồ sơ an toàn thông tin — bản nháp

- **Căn cứ:** slide Chương 4 của môn học, mục 4.5.5 "Danh mục kiểm tra tối thiểu trước khi bàn giao" (trang 67–68) và Bài tập 4.4 (trang 75): hồ sơ 6–8 trang, là một chương độc lập trong báo cáo; mỗi mục ghi **đã làm / chưa làm / không áp dụng (kèm lý do)**, mục "đã làm" phải có bằng chứng.
- **Phân công viết:** Trần Đình Nam viết chính (hạ tầng, đối chiếu tiêu chuẩn, pháp lý); Phạm Việt Tiến (thiết bị); Nguyễn Hữu Chính (backend, mục 3).
- **Trạng thái:** đã hoàn thiện đầy đủ cả 7 mục (bảng 12 mục, backend mục 3–4, hạ tầng & bảng tài sản mục 5, thiết bị mục 6 ghép từ [BAO_CAO_TIEN_BO_SUNG.md](BAO_CAO_TIEN_BO_SUNG.md), đối chiếu tiêu chuẩn & pháp lý mục 7) theo `main` `16b0d77` ngày 24/12/2026. Các ô ghi "cần xác nhận" do người phụ trách kiểm tra lại trên môi trường demo thật trước khi nộp.

## 1. Phạm vi và tài sản cần bảo vệ

Hệ thống gồm vòng đeo tay ESP8266, broker Mosquitto, backend Node.js, PostgreSQL, dashboard React và hai kênh cảnh báo Telegram/Email. Tài sản cần bảo vệ:

| Tài sản | Vì sao quan trọng |
|---|---|
| Sự kiện ngã và dữ liệu gia tốc | Dữ liệu sức khỏe của người đeo, là dữ liệu cá nhân nhạy cảm |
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
| 9 | Có danh sách tài sản (vị trí, phiên bản firmware, ngày cấp và hạn chứng thư) | **Đã làm** | Đã lập bảng danh sách tài sản ở mục 5.4 gồm `device_id`, người giữ bo, commit firmware, tài khoản MQTT và thời hạn CA (3650 ngày) / chứng thư broker (365 ngày theo [scripts/provision-mqtt-tls.sh](../../scripts/provision-mqtt-tls.sh)) | Nam |
| 10 | Có nhật ký truy cập và thao tác quản trị, lưu ở nơi người dùng thường không xóa được | **Một phần** | Bảng `command_logs` lưu mọi lệnh downlink: thời điểm tạo, gửi, hết hạn, trạng thái, kết quả ack. Resolve qua Telegram ghi tên người bấm vào log và tin nhắn. **Chưa có:** nhật ký truy cập REST theo người dùng (chưa có tài khoản), log ứng dụng chỉ ra console | Chính |
| 11 | Đã xác định thời hạn lưu dữ liệu và cơ chế xóa | **Chưa làm** | Chưa có chính sách xóa `telemetry_logs` (khoảng 43.200 dòng/ngày/thiết bị). Đề xuất ở mục 4 | Chính |
| 12 | Đã xác định căn cứ pháp lý; có cơ chế lấy đồng ý và cho phép yêu cầu xóa dữ liệu cá nhân | **Một phần** | Đã xác định căn cứ pháp lý và 4 yêu cầu đối với dữ liệu sức khỏe ở mục 7.2; **chưa có** giao diện lấy sự đồng ý và nút tự yêu cầu xóa dữ liệu trong phạm vi prototype | Nam |

**Tổng hợp:** 5 mục đã làm, 4 mục làm một phần, 3 mục chưa làm (chưa tính các ô cần xác nhận).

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

## 5. Phía hạ tầng (Trần Đình Nam)

### 5.1 Cấp phát chứng thư TLS và quản lý tài khoản MQTT

- **Chứng thư TLS cho Mosquitto:** tạo CA nội bộ của nhóm và chứng thư máy chủ qua [scripts/provision-mqtt-tls.sh](../../scripts/provision-mqtt-tls.sh) (hoặc `openssl` nội bộ) kèm `SAN` khớp địa chỉ IP/DNS triển khai (`127.0.0.1` / `localhost` hoặc IP LAN của máy chủ). Broker chạy bắt buộc **TLS 1.2** trên cổng `8883` ([broker/mosquitto.tls.conf](../../broker/mosquitto.tls.conf)); không mở song song cổng không mã hóa `1883` khi chạy [docker-compose.tls.yml](../../docker-compose.tls.yml).
- **Cấp tài khoản thiết bị mới:** mỗi vòng tay dùng một tài khoản riêng có `username = device_id`, tạo mật khẩu băm bằng `mosquitto_passwd -b broker/passwd <device_id> <password>` và cấu hình khớp với `device_config.h` trên thiết bị. Tài khoản `fallguard_backend` chỉ cấp riêng cho tiến trình backend.

### 5.2 Ma trận phân quyền ACL ([broker/acl.conf](../../broker/acl.conf))

| Chủ thể | Quyền ghi (`write`) | Quyền đọc (`read`) | Chặn / Cách ly |
|---|---|---|---|
| Thiết bị (`%u` = `device_id`) | `fallguard/v1/devices/%u/{telemetry,alert,status,sync,command_ack}` | `fallguard/v1/devices/%u/{commands,event_ack}` | Không đọc/ghi sang nhánh của thiết bị khác; không tự phát `commands` hoặc `event_ack`. |
| `fallguard_backend` | `fallguard/v1/devices/+/{commands,event_ack}` | `fallguard/v1/devices/+/{telemetry,alert,status,sync,command_ack}` | `topic deny fallguard/v1/devices/fallguard_backend/#`; không ghi vào nhánh upstream của thiết bị. |

Kiểm chứng ngày 24/12/2026 bằng `node scripts/check-mqtt-tls.cjs` trên Mosquitto 2 thật: xác nhận từ chối CA sai, SAN sai, mật khẩu sai, kết nối ẩn danh và chặn hoàn toàn truy cập chéo giữa hai thiết bị (`docs/INFRA_TEST_REPORT.md`).

### 5.3 Bề mặt cổng mạng, bảo vệ bí mật và sao lưu CSDL

- **Giới hạn cổng mở trên máy chủ:** cấu hình Compose mặc định ([docker-compose.yml](../../docker-compose.yml)) chỉ bind `127.0.0.1:1883` và `127.0.0.1:5432`. Khi bật [docker-compose.tls.yml](../../docker-compose.tls.yml), cổng `1883` bị loại bỏ và thay bằng `127.0.0.1:8883` (TLS 1.2); PostgreSQL luôn giữ trên `127.0.0.1:5432`, không mở ra mạng ngoài. Khi demo LAN với bo thật, chỉ mở duy nhất cổng `8883` có TLS 1.2 + xác thực + ACL.
- **Bảo vệ tệp bí mật:** `.env`, `broker/passwd` và `certs/*.key` nằm trong `.gitignore`, không theo dõi trong git. Trên máy chủ Linux triển khai thật, đặt quyền tệp `chmod 600` (riêng `broker/passwd` khuyến nghị `0700` thuộc user chạy broker theo cảnh báo của Mosquitto 2).
- **Sao lưu & nâng cấp CSDL PostgreSQL 17:** dữ liệu lưu trên Docker named volume (`pgdata`). Không dùng `docker compose down -v` khi cập nhật; nâng cấp schema bằng 5 migration idempotent (`001`–`005`) đã kiểm chứng trên PostgreSQL 17 (`test:storage-postgres` 7/7 đạt). Sao lưu định kỳ trước khi nâng cấp bằng `docker compose exec -T postgres pg_dump -U fallguard fallguard_db > backup.sql`.

### 5.4 Danh sách tài sản thiết bị và chứng thư

| Tài sản / `device_id` | Vai trò & Vị trí giữ | Phiên bản / Commit | Tài khoản MQTT & Quyền | Thời hạn chứng thư |
|---|---|---|---|---|
| `esp8266_tien_01` | Prototype vòng tay thật (Wemos D1 mini + MPU6515) — Phạm Việt Tiến giữ | `main` (`16b0d77`, ESP8266 Core 3.1.2, flash 4M1M) | `esp8266_tien_01` (chỉ đọc/ghi nhánh của mình theo ACL `%u`) | Dùng CA nội bộ (hạn 3650 ngày) |
| `fallguard_backend` | Máy chủ xử lý Node.js 22 + Express — chạy cục bộ / LAN demo | `main` (`16b0d77`) | `fallguard_backend` (đọc upstream `+`, ghi `commands`/`event_ack`) | Tin cậy CA nội bộ qua `MQTT_CA_PATH` |
| Mosquitto Broker (`8883`) | Container `eclipse-mosquitto:2` (TLS 1.2) | Cấu hình `broker/mosquitto.tls.conf` | `password_file` + `acl.conf` | Chứng thư máy chủ hạn **365 ngày** (`scripts/provision-mqtt-tls.sh`), cần gia hạn trước khi hết hạn |
| `esp32_001` / `esp32_002` | Tài khoản mô phỏng kiểm thử phần mềm & ACL | Dùng cho `demo:device` & `check-mqtt-tls.cjs` | Tài khoản riêng trong `broker/passwd` thử nghiệm | Chứng thư thử nghiệm loopback/LAN |

## 6. Phía thiết bị (Phạm Việt Tiến — tổng hợp từ [BAO_CAO_TIEN_BO_SUNG.md](BAO_CAO_TIEN_BO_SUNG.md))

### 6.1 Định danh thiết bị và kiểm soát lệnh downlink

- Mỗi thiết bị có mã định danh duy nhất `kDeviceId` (ví dụ `esp8266_tien_01`), kiểm tra hợp lệ bằng `validDeviceId(kDeviceId)` trước khi kích hoạt MQTT. `kDeviceId` đồng thời là MQTT Client ID, username xác thực broker và phân vùng topic; mật khẩu `kMqttPassword` lưu cục bộ trong `device_config.h` (đã `.gitignore`).
- Thiết bị sinh `boot_id` từ `ESP.getChipId()` kết hợp `ESP.random()` và sinh `event_id` chuẩn UUID v4 cho từng cảnh báo.
- Lệnh downlink (`CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD`) chỉ được thực thi khi khớp `device_id`, `command_id` chưa xử lý trong cache 120 giây và còn hiệu lực (`expires_at - issued_at <= 60` giây theo giờ UTC từ NTP). Nút bấm vật lý trên chân `D7` cho phép người đeo hủy báo động giả trực tiếp tại chỗ trong 15 giây mà không phụ thuộc mạng.

### 6.2 Xác minh chứng thư TLS trên ESP8266

- Kết nối MQTT dùng `BearSSL::WiFiClientSecure`, ép **TLS 1.2** (`setSSLVersion(BR_TLS12, BR_TLS12)`), nạp CA qua `setTrustAnchors(ca_)` và **không sử dụng `setInsecure()`**.
- Bắt buộc `kMqttHost` là tên miền DNS (chặn IP thuần) để BearSSL đối chiếu **DNS SAN**, đồng bộ giờ qua NTP (`pool.ntp.org`, `time.google.com`) trước khi bắt tay TLS và thương lượng giới hạn bản ghi **MFLN** (4096 B RX / 512 B TX) nhằm giữ mã hóa đầy đủ trong giới hạn RAM của ESP8266.

### 6.3 Rủi ro phần cứng và lộ trình cập nhật OTA

- **Rủi ro mất thiết bị:** ESP8266 không có mã hóa flash phần cứng tích hợp sẵn; nếu kẻ xấu chiếm giữ bo vật lý và đọc flash qua UART có thể trích xuất Wi-Fi/MQTT credentials. Biện pháp giảm thiểu hiện tại là mỗi bo dùng tài khoản MQTT riêng có thể thu hồi tức thì trong `broker/passwd` mà không ảnh hưởng thiết bị khác.
- **Cập nhật OTA:** Firmware hiện nạp qua USB/UART (`esptool`), chưa bật OTA trực tuyến, nhưng đã cố định phân vùng flash `4MB (FS:1MB OTA:~1019KB)`. Giai đoạn mở rộng sẽ tải ảnh firmware qua HTTPS/MQTT-TLS, xác minh chữ ký số (SHA-256 + RSA/ECDSA), chống hạ cấp và hỗ trợ tự rollback khi khởi động lỗi.

## 7. Đối chiếu tiêu chuẩn và pháp lý (Trần Đình Nam)

### 7.1 Đối chiếu với ETSI EN 303 645 và NIST IR 8259A

| Yêu cầu chuẩn quốc tế | ETSI EN 303 645 | NIST IR 8259A | Đối chiếu Mục 2 & trạng thái hiện tại |
|---|---|---|---|
| Không dùng mật khẩu mặc định | Provision 5.1-1 | Device Configuration | **Mục 1 — Đã làm (cần xác nhận):** `allow_anonymous false`, hash `mosquitto_passwd`, bắt buộc `POSTGRES_PASSWORD` qua `.env`. |
| Định danh duy nhất cho từng thiết bị | Provision 5.1 / 5.4 | Device Identification | **Mục 2 — Đã làm:** mỗi vòng tay một tài khoản MQTT theo `device_id`, cách ly topic bằng ACL `%u`. |
| Bảo vệ truyền thông (mã hóa & xác minh chứng thư) | Provision 5.5-1 | Data Protection | **Mục 3, 4 — Một phần:** MQTT dùng TLS 1.2 (`8883`), firmware xác minh CA/SAN (`setTrustAnchors`, không dùng `setInsecure`); REST/Socket.io còn HTTP nội bộ. |
| Lưu trữ an toàn thông tin bí mật | Provision 5.4-1 | Data Protection | **Mục 5 — Đã làm ở kho mã:** không commit `.env`/`passwd`/`*.key`; rủi ro đọc flash vật lý trên ESP8266 còn mở. |
| Cập nhật phần mềm an toàn (OTA có chữ ký) | Provision 5.3 | Software Update | **Chưa làm:** phạm vi prototype nạp qua USB; cần OTA ký số nếu triển khai thương mại. |
| Kiểm soát truy cập giao diện quản trị / API | Provision 5.5 / 5.6 | Logical Access | **Mục 6 — Chưa làm:** REST API và dashboard chưa có JWT/RBAC, hiện giới hạn trên `127.0.0.1`/LAN. |
| Khả năng chịu lỗi & phục hồi khi mất mạng | Provision 5.9 | — | **Đã làm một phần:** đệm LittleFS trên bo + đồng bộ bù `sync` chống trùng `(device_id, event_id)` + ACK `STORED`. |
| Xóa và quản lý dữ liệu cá nhân | Provision 5.11 | Data Protection | **Chưa có chính sách tự động:** cần bổ sung quy trình xóa dữ liệu và chu kỳ giữ telemetry (ví dụ 30 ngày). |

### 7.2 Tuân thủ pháp lý tại Việt Nam

Hệ thống thu thập dữ liệu gia tốc và sự kiện té ngã gắn với người đeo — thuộc nhóm **dữ liệu sức khỏe (dữ liệu cá nhân nhạy cảm)**. Theo khung pháp lý dẫn chiếu tại slide Chương 4 (Luật An toàn thông tin mạng 2015 số `86/2015/QH13`, Luật An ninh mạng 2018 số `24/2018/QH14`, Nghị định `13/2023/NĐ-CP` về bảo vệ dữ liệu cá nhân và cần rà soát hiệu lực của Luật Bảo vệ dữ liệu cá nhân 2025 / Luật An ninh mạng sửa đổi trước khi triển khai thực tế), khi đưa vào sử dụng ngoài phạm vi đồ án cần đáp ứng tối thiểu 4 yêu cầu:

1. **Mục đích thu thập rõ ràng:** chỉ thu thập gia tốc, trạng thái kết nối và sự kiện ngã phục vụ phát hiện té ngã và cảnh báo cho người thân/người giám hộ; không chia sẻ cho bên thứ ba.
2. **Sự đồng ý của chủ thể dữ liệu:** có xác nhận đồng ý bằng văn bản/điện tử của người đeo hoặc người giám hộ hợp pháp trước khi gắn thiết bị và cấu hình kênh Telegram/Email.
3. **Quyền truy cập và yêu cầu xóa dữ liệu:** cung cấp cơ chế xuất và xóa toàn bộ lịch sử `telemetry_logs`, `fall_events`, `command_logs` theo `device_id` khi người dùng ngừng sử dụng hoặc yêu cầu xóa.
4. **Thời hạn lưu trữ và lưu trữ trong nước:** thiết lập chính sách xóa định kỳ dữ liệu telemetry thô (ví dụ sau 30 ngày), chỉ lưu sự kiện ngã theo thỏa thuận; hệ thống hiện chạy bằng Docker cục bộ tại Việt Nam.
