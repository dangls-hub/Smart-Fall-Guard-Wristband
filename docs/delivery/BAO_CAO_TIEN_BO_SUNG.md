# Tài liệu bổ sung báo cáo — Phần Phạm Việt Tiến

- **Phụ trách:** Phạm Việt Tiến (Embedded & Firmware Lead)
- **Cập nhật:** 24/12/2026
- **Tài liệu liên quan:**
  - BOM có đơn giá & thành tiền tham khảo: [HARDWARE_BOM.md](../HARDWARE_BOM.md)
  - Nhật ký lỗi firmware: [NHAT_KY_LOI_FIRMWARE.md](NHAT_KY_LOI_FIRMWARE.md)
  - Biên bản nghiệm thu phần cứng: [FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md)
  - Kế hoạch Spiral 4 (nguồn 6 KPI): [SPIRAL_4_TESTING_KPIS_FINAL_DELIVERY.md](../spirals/SPIRAL_4_TESTING_KPIS_FINAL_DELIVERY.md)

---

## 1. Bảng yêu cầu chức năng và phi chức năng

### 1.1. Yêu cầu chức năng (Functional Requirements)

| Mã | Yêu cầu chức năng | Mô tả ngắn |
|---|---|---|
| FR-01 | Thu thập chuyển động | Đọc gia tốc 3 trục và con quay hồi chuyển từ MPU6050/MPU6515 qua FIFO ở nhịp danh định 50 Hz. |
| FR-02 | Phát hiện ngã tại biên | Thực thi máy trạng thái 4 giai đoạn (rơi tự do → va chạm → đổi tư thế → bất động) trực tiếp trên ESP8266. |
| FR-03 | Cảnh báo & hủy tại chỗ | Kích còi/LED trong cửa sổ 15 giây để người đeo bấm nút hủy nếu là báo giả. |
| FR-04 | Lưu đệm ngoại tuyến | Lưu sự kiện ngã vào LittleFS (tối đa 32 sự kiện) trước khi truyền và chỉ xóa sau khi nhận ACK `STORED`. |
| FR-05 | Truyền nhận & giám sát từ xa | Gửi trạng thái, telemetry, cảnh báo và dữ liệu gửi bù qua MQTT/TLS lên backend; hiển thị realtime trên Dashboard. |
| FR-06 | Điều khiển downlink | Nhận và phản hồi ACK cho các lệnh `CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD` (có kiểm tra định danh và hạn lệnh). |

### 1.2. Yêu cầu phi chức năng (Non-Functional Requirements — đo được)

*Lấy trực tiếp từ 6 chỉ số kỹ thuật (KPIs) trong [SPIRAL_4_TESTING_KPIS_FINAL_DELIVERY.md](../spirals/SPIRAL_4_TESTING_KPIS_FINAL_DELIVERY.md):*

| Mã | Chỉ số kỹ thuật | Ngưỡng cam kết (KPI) | Ghi chú đo lường |
|---|---|:---:|---|
| NFR-01 | Độ trễ `CONFIRMED_FALL` → Dashboard | ≤ 2,0 giây | Đo A1 → C khi online; tách riêng thời gian bất động 3 s và chờ hủy 15 s. |
| NFR-02 | Độ chính xác phát hiện ngã | ≥ 90% | Đánh giá trên bộ 50 kịch bản (25 ngã + 25 sinh hoạt mạnh). |
| NFR-03 | Tỷ lệ báo giả (False Alarm) | < 10% | Tính trên 25 kịch bản hoạt động sinh hoạt mạnh thường ngày. |
| NFR-04 | Tính bền bỉ ngoại tuyến | 100% không mất gói | Đạt 10/10 sự kiện gửi bù, không trùng lặp, chỉ xóa sau ACK `STORED`. |
| NFR-05 | Thời lượng pin liên tục | ≥ 24 giờ | Mục tiêu thiết kế; cần đo dòng và chạy xả thực tế khi chuyển sang nguồn pin. |
| NFR-06 | Thời gian phát hiện ngắt kết nối (Heartbeat) | ≤ 15 giây | Timeout heartbeat 15 s; LWT đo riêng. |

---

## 2. Lợi ích và bài toán kinh tế (Chương 1 – mục 1.6)

- **Chi phí chế tạo thấp:** Tổng linh kiện tham khảo cho 1 bộ nguyên mẫu hoàn chỉnh (bao gồm pin Li-Po, mạch sạc TP4056 và vỏ) khoảng **303.000 VNĐ** (chưa tính máy tính/router dùng sẵn; xem chi tiết tại [HARDWARE_BOM.md](../HARDWARE_BOM.md)). Khi tối ưu mạch in (PCB) và mua linh kiện số lượng lớn, giá thành sản xuất có thể giảm thêm. Toàn bộ tầng máy chủ (Mosquitto, Node.js, PostgreSQL, React) sử dụng phần mềm mã nguồn mở nên không phát sinh chi phí bản quyền.
- **So sánh với giải pháp thương mại:** Các thiết bị đeo cảnh báo té ngã hoặc smartwatch có chức năng phát hiện ngã trên thị trường thường có giá khoảng **2–8 triệu VNĐ** và một số dịch vụ đi kèm phí duy trì định kỳ. Giải pháp của nhóm giúp giảm đáng kể rào cản chi phí, phù hợp cho hộ gia đình thu nhập trung bình hoặc cơ sở chăm sóc quy mô nhỏ.
- **Lợi ích kinh tế – xã hội:** Rút ngắn thời gian phát hiện sự cố khi người cao tuổi ở nhà một mình, hỗ trợ giám sát tập trung qua web dashboard và cảnh báo từ xa (Telegram/email), từ đó giảm chi phí nhân lực túc trực liên tục và hạn chế rủi ro y tế do phát hiện chậm.

---

## 3. An toàn phía thiết bị (Device Security)

Dựa trên mã nguồn thực tế trong `firmware/SmartFallGuard/device_network.cpp` và `firmware/SmartFallGuard/device_config.example.h`:

### 3.1. Định danh thiết bị (Device Identity)
- Mỗi thiết bị được cấp một mã định danh duy nhất `kDeviceId` (ví dụ `esp8266_tien_01`), được kiểm tra hợp lệ bằng hàm `validDeviceId(kDeviceId)` trước khi kích hoạt MQTT.
- `kDeviceId` đồng thời đóng vai trò **MQTT Client ID**, **username xác thực broker** và **phân vùng topic** (`fallguard/v1/devices/<device_id>/...`), kết hợp mật khẩu `kMqttPassword` lưu cục bộ trong `device_config.h` (được `.gitignore` để tránh lộ bí mật lên Git).
- Thiết bị sinh `boot_id` từ `ESP.getChipId()` kết hợp `ESP.random()` và sinh `event_id` chuẩn UUID v4 cho từng cảnh báo nhằm chống trùng lặp và truy vết phiên khởi động.
- Mọi lệnh downlink (`CANCEL_ALARM`, `FIND_DEVICE`, `CONFIG_THRESHOLD`) chỉ được chấp nhận khi đúng `device_id`, `command_id` hợp lệ (có cache biên nhận chống thực thi lặp trong 120 giây) và nằm trong cửa sổ thời gian hợp lệ (`expires_at - issued_at <= 60` giây, đối chiếu giờ UTC đã đồng bộ NTP).

### 3.2. Xác minh chứng thư TLS
- Kết nối MQTT sử dụng `BearSSL::WiFiClientSecure` và ép phiên bản giao thức **TLS 1.2** (`client.setSSLVersion(BR_TLS12, BR_TLS12)`).
- Nạp chứng chỉ CA phát triển (`kMqttCa`) thông qua `setTrustAnchors(ca_)` — **tuyệt đối không sử dụng chế độ bỏ qua xác minh (`setInsecure()`)**.
- Bắt buộc `kMqttHost` phải là **tên miền DNS** (chặn địa chỉ IP thuần bằng `numeric.fromString(kMqttHost)`) để BearSSL đối chiếu trường **DNS SAN** trong chứng thư máy chủ.
- Đồng bộ thời gian qua NTP (`pool.ntp.org`, `time.google.com`) trước khi thực hiện bắt tay TLS nhằm kiểm tra chính xác hiệu lực chứng thư và hạn lệnh.
- Thương lượng giới hạn kích thước bản ghi TLS (**MFLN**: 4096 byte RX / 512 byte TX) để đảm bảo vừa giữ mã hóa/xác thực đầy đủ vừa tiết kiệm heap trên ESP8266; chỉ fallback lên bộ đệm 16384 byte nếu broker không hỗ trợ MFLN.

### 3.3. Cập nhật firmware OTA (Over-The-Air)
- **Hiện trạng thực tế:** Firmware hiện tại **chưa tích hợp** cơ chế cập nhật OTA trực tuyến; việc nạp chương trình vẫn thực hiện cục bộ qua USB/UART (`esptool`).
- **Hạ tầng flash đã chuẩn bị:** Trên bo thử nghiệm đã cố định phân vùng `4MB (FS:1MB OTA:~1019KB)` (`eesz=4M1M`), dành sẵn khoảng **1019 KB** cho phân vùng ảnh OTA.
- **Thiết kế đề xuất ở giai đoạn mở rộng:**
  1. Tải ảnh firmware mới qua kênh mã hóa **HTTPS hoặc MQTT/TLS** có xác thực chứng thư CA.
  2. Kiểm tra **chữ ký số** (SHA-256 + RSA/ECDSA) và mã phiên bản chống hạ cấp (**anti-rollback**) trước khi ghi vào phân vùng OTA.
  3. Giữ cơ chế tự khôi phục (**rollback**) về bản firmware ổn định trước đó nếu ảnh mới khởi động lỗi hoặc không kết nối được broker sau khi cập nhật.
