# Firmware Wemos D1 mini ESP8266

Firmware chính đọc MPU6050 qua FIFO 50 Hz, hiệu chuẩn gyro khi bo đứng yên, chạy máy trạng thái phát hiện ngã và giữ cửa sổ hủy 15 giây. Sự kiện được lưu vào LittleFS trước khi gửi và chỉ xóa sau `STORED`. Thiết bị dùng MQTT/TLS cho trạng thái, telemetry, cảnh báo, gửi bù và xử lý lệnh. [Bằng chứng kiểm thử phần mềm](../docs/SOFTWARE_VALIDATION.md)

## Build và kiểm tra khi chưa dùng bo

Chạy từ gốc repo bằng PowerShell. Cần Git, G++ C++17 và Arduino CLI với ESP8266 Core 3.1.2.

```powershell
.\firmware\verify.ps1
```

Thêm `-SkipArduino` để chỉ chạy test native. Các thư viện được giữ ngoài repo và GUI Arduino có thể dùng cùng thư viện theo phiên bản trong script.

## Nạp từng sketch ở lượt thử phần cứng

Chọn bo **LOLIN(WEMOS) D1 R2 & mini** trong Arduino IDE. Ngắt pin, mở JP1 và cấp điện qua cáp USB dữ liệu. Sơ đồ dùng D2/GPIO4 cho SDA, D1/GPIO5 cho SCL, D5/GPIO14 cho còi, D6/GPIO12 cho nút hủy và D7/GPIO13 cho LED. AD0 của MPU6050 xuống GND để chọn `0x68`. Mở Serial Monitor **115200 baud**. [Sơ đồ và bảng chân](../docs/hardware/README.md)

1. Nạp [i2c_scanner.ino](tests/i2c_scanner/i2c_scanner.ino). Lưu log `[PASS] MPU6050 address=0x68 WHO_AM_I=0x68`, quan sát còi/LED và thử nút D6.
2. Tạo `firmware/tests/wifi_test/wifi_secrets.h` trên máy local, rồi nạp [wifi_test.ino](tests/wifi_test/wifi_test.ino). Lưu IP, RSSI và log mất Wi-Fi rồi kết nối lại. Git bỏ qua file cấu hình.

   ```cpp
   constexpr char kWifiSsid[] = "TEN_MANG";
   constexpr char kWifiPassword[] = "MAT_KHAU";
   ```

3. Nạp hoặc upload ảnh LittleFS trống cho bo mới, dùng phân vùng flash đã chọn trong Arduino IDE. Kiểm tra đã sao lưu trước thao tác khởi tạo, vì nạp ảnh thay dữ liệu flash cũ. Nạp [SmartFallGuard.ino](SmartFallGuard/SmartFallGuard.ino) và giữ bo yên khi khởi tạo để lấy 100 mẫu hiệu chuẩn. Lưu ít nhất 60 giây log `window_ms`, `samples`, `read_errors`, `fifo_overflows`. Giữ bo yên ở các hướng khác nhau để kiểm tra dấu trục, SVM gần 1 g và độ lệch gyro.
4. Làm hai ca báo ngã có kiểm soát với thiết bị trên đệm. Ca thứ nhất bấm D6 trong cửa sổ 15 giây, ca thứ hai đợi xác nhận. Đo lại nhịp mẫu khi kết nối Wi-Fi/TLS và lưu các mốc `A0` và `A1` khi ghép dashboard. [Biên bản phần cứng](../docs/hardware/SP1_HARDWARE_VALIDATION.md)

## Cấu hình mạng cho vòng tay

Sao chép [device_config.example.h](SmartFallGuard/device_config.example.h) thành `firmware/SmartFallGuard/device_config.h`. Điền Wi-Fi 2,4 GHz, ID thiết bị (cũng là username), mật khẩu và CA của broker. Git bỏ qua file thiết bị. Nếu để cấu hình trống, vòng tay chạy cảnh báo tại chỗ và lưu sự kiện khi LittleFS đã sẵn sàng.

`kMqttHost` cần là tên DNS mà ESP8266 phân giải được trong LAN và có trong DNS SAN của chứng chỉ. Tạo chứng chỉ bằng `bash scripts/provision-mqtt-tls.sh TEN_DNS [IP_LAN]`, rồi thiết lập DNS của mạng trỏ tên đó vào broker. Kiểm tra bộ cài LAN có chứng chỉ phù hợp trước khi dùng với firmware. Bo đợi đồng bộ thời gian qua NTP trước khi bắt tay TLS và nhận lệnh có hạn. [Cách triển khai TLS](../docs/DEPLOYMENT.md) · [Hợp đồng MQTT](../docs/MQTT_TOPICS_SPEC.md)

Hàng đợi LittleFS có tối đa 32 sự kiện. Nếu đầy, firmware giữ các mục đã lưu và ghi lỗi cho sự kiện mới. Nếu mount hoặc đọc lỗi, log Serial ghi trạng thái để khôi phục dữ liệu. Những ca kết nối chậm, phân vùng flash mới và mất nguồn giữa lúc ghi vẫn cần xác nhận trên bo.
