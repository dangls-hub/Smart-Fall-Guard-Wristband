# Nhật ký lỗi và bài học kinh nghiệm — Firmware

- **Phụ trách:** Phạm Việt Tiến
- **Phạm vi:** Firmware ESP8266 Wemos D1 mini (`firmware/`) đối chiếu lịch sử git (`bb07316`, `7a68bb1`, `2fa7aa6`) và [biên bản nghiệm thu phần cứng](FINAL_HARDWARE_VALIDATION.md), cập nhật ngày 24/12/2026.
- **Mục đích:** Tổng hợp các lỗi thực tế đã phát hiện, nguyên nhân gốc và cách sửa trong quá trình phát triển/nghiệm thu firmware để phục vụ báo cáo cuối kỳ.

## Bảng tổng hợp lỗi

| Mã | Ngày / Commit | Mô tả lỗi | Nguyên nhân gốc | Cách sửa | Kiểm chứng / Bài học |
|---|---|---|---|---|---|
| FW-BUG-01 | 23/12/2026 · `7a68bb1` | Không khởi tạo được IMU trên bo thật dù I²C trả lời địa chỉ `0x68`. | `initMPU6050()` trước đó chỉ chấp nhận `WHO_AM_I=0x68` (MPU6050) và hardcode FIFO `1024` byte, trong khi cảm biến thực tế trên bo là MPU6515 (`WHO_AM_I=0x74`, FIFO `512` byte). | Mở rộng `mpu6050_driver.cpp` hỗ trợ cả `0x68` và `0x74`; đặt `fifoCapacity` tương ứng (`1024`/`512` byte) và ghi thêm thanh ghi lọc gia tốc `0x1D` cho MPU6515. | Đã qua khởi tạo `WHO_AM_I=0x74` và hiệu chuẩn gyro trên COM3. Luôn kiểm tra `WHO_AM_I` và datasheet đúng biến thể chip trước khi giả định kích thước FIFO. |
| FW-BUG-02 | 23/12/2026 · `7a68bb1` | Sau khi bắt tay TLS 1.2 thành công, thiết bị không xếp được hàng đợi `SUBSCRIBE` MQTT do cạn bộ nhớ heap. | Bộ đệm nhận TLS mặc định 16 KB của BearSSL chiếm quá nhiều RAM trên ESP8266, khiến phần MQTT packet buffer thiếu heap. | Thương lượng MFLN (giới hạn bản ghi TLS 1.2) với buffer `4096` byte RX / `512` byte TX trong `DeviceTransport::connect()`; chỉ fallback lên `16384` byte khi broker không hỗ trợ hoặc báo `BR_ERR_TOO_LARGE`/`BR_ERR_BAD_FRAGLEN`; in `ESP.getFreeHeap()` khi subscribe thất bại. | Bo đã kết nối MQTT/TLS và nhận đầy đủ ACK lệnh downlink trên LAN broker. Với ESP8266, cần tính toán ngân sách RAM cho TLS trước khi thiết kế bộ đệm. |
| FW-BUG-03 | 23/12/2026 · `7a68bb1` | Không thể kết nối Wi-Fi để thử độc lập khi chưa điền đầy đủ cấu hình MQTT; trạng thái Wi-Fi báo kết nối sớm trước khi có IP. | `DeviceNetwork::begin()` thoát sớm nếu thiếu `kMqttHost`/`kMqttPassword`/`kMqttCa`; `poll()` chỉ kiểm tra `WiFi.status() == WL_CONNECTED` mà không kiểm tra `WiFi.localIP()`. | Tách bước khởi động Wi-Fi ra trước bước kiểm tra MQTT; bổ sung điều kiện `WiFi.localIP() != IPAddress()` và log rõ sự kiện `Connected/Disconnected`. | Giúp kiểm thử tách lớp (Wi-Fi trước, MQTT/TLS sau) thuận lợi hơn và tránh gọi DNS/TLS khi DHCP chưa cấp IP. |
| FW-BUG-04 | 23/12/2026 · `7a68bb1` | Sau reset ESP8266 có thể bị kẹt bus I²C; một lượt thử kích còi riêng ghi nhận 2 cửa sổ lỗi đọc I²C. | Slave I²C có thể tiếp tục giữ đường `SDA` mức LOW nếu master bị reset giữa khung truyền; tải còi chủ động gây nhiễu hoặc sụt áp cục bộ khi bật chung nguồn. | Bổ sung bước kiểm tra `SDA=LOW, SCL=HIGH` và gọi `Wire.status()` để clear bus trước khi khởi tạo lại IMU; bổ sung lệnh Serial chẩn đoán tách biệt `test led` / `test buzzer` / `test alarm`. | Lượt chỉ bật LED ghi nhận `0` lỗi I²C. Khi đóng gói PCB/pin cần bố trí tụ lọc sát nguồn và theo dõi lại lỗi I²C khi còi hoạt động. |
| FW-BUG-05 | 23/12/2026 · `2fa7aa6` | Biểu đồ dashboard dễ bỏ lỡ đỉnh gia tốc ngắn xảy ra giữa hai chu kỳ gửi telemetry 2 giây. | Firmware trước đó chỉ gửi 1 giá trị `svm` tức thời mỗi 2 giây nên không phản ánh cực trị trong cửa sổ lấy mẫu 50 Hz. | Bổ sung `recordSample()` để theo dõi `svm_min`, `svm_max`, `sample_count` trong cửa sổ 2 giây và gửi kèm `impact_g` hiện hành trong payload telemetry. | Dữ liệu hiển thị trung thực hơn với tốc độ lấy mẫu 50 Hz tại biên và đồng bộ trực quan ngưỡng `impact_g` từ bo thật lên UI. |

## Vấn đề còn tồn tại (cần kiểm chứng trên phần cứng)

| Hạng mục | Hiện trạng | Hướng xử lý đề xuất |
|---|---|---|
| Tràn FIFO khi vừa lấy mẫu vừa kết nối mạng | Phiên D4 ghi nhận 3.599 mẫu / 73,925 s, `0` lỗi đọc nhưng có `2` lần tràn FIFO trong lúc bắt tay mạng/TLS ([FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md)). | Tối ưu thời gian chặn của TLS/DNS và tiếp tục theo dõi `fifo_overflows` khi đo độ trễ A0/A1. |
| Lỗi đọc I²C khi kích còi | Ghi nhận `2` cửa sổ lỗi I²C ở lượt thử kích còi riêng (`0` lỗi khi chỉ bật LED). | Kiểm tra lại sụt áp 3,3 V/5 V khi chạy pin Li-Po + tụ lọc nguồn (100 µF + 100 nF) và tách đường nhiễu cơ khí. |
| Hàng đợi LittleFS các ca biên | Đã xác nhận lưu qua reset và gửi bù `1` sự kiện (`STORED`). Chưa thử đủ ca mất ACK lặp lại, hàng đợi đầy 32 sự kiện và mất nguồn giữa lúc ghi. | Thực hiện kịch bản dừng broker đột ngột, tạo > 10 sự kiện offline và kiểm tra đối chiếu PostgreSQL không trùng lặp. |
| Pin & 50 ca thực nghiệm | Prototype hiện cấp nguồn USB; chưa có số đo dòng tiêu thụ, đường xả 24 giờ và bộ log 50 ca có nhãn. | Thực hiện đo dòng/xả pin theo [BATTERY_BENCHMARK_REPORT.md](../BATTERY_BENCHMARK_REPORT.md) và thu thập 50 ca theo [TEST_CASES_50_FALLS.md](../TEST_CASES_50_FALLS.md). |
| Cập nhật firmware OTA | Chưa tích hợp OTA trong firmware (hiện nạp qua USB/UART bằng `esptool`). Phân vùng flash `4M1M` đã chừa sẵn `~1019 KB` cho OTA. | Triển khai HTTPS/MQTTS OTA có kiểm tra chữ ký số SHA-256 + RSA/ECDSA ở giai đoạn phát triển tiếp theo. |

## Bài học rút ra

1. **Xác minh đúng biến thể phần cứng từ sớm:** Sự khác biệt nhỏ giữa MPU6050 (`0x68`) và MPU6515 (`0x74`) về dung lượng FIFO và thanh ghi lọc đủ làm treo khâu khởi tạo nếu hardcode.
2. **Thiết kế TLS phải tính đến RAM vi điều khiển:** Trên ESP8266, MFLN (thương lượng giới hạn bản ghi TLS 1.2) là yếu tố then chốt để giữ xác thực chứng thư CA mà vẫn đủ heap cho MQTT và logic phát hiện ngã.
3. **Tách rõ chẩn đoán phần cứng và kiểm thử logic:** Giữ bộ test native (`verify.ps1 -SkipArduino`) kết hợp lệnh Serial (`test led`, `test buzzer`, `test alarm`) giúp khoanh vùng lỗi nhanh giữa phần mềm, dây nối và nguồn.
