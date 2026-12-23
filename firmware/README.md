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

1. Nạp [i2c_scanner.ino](tests/i2c_scanner/i2c_scanner.ino). Lưu log `[PASS] MPU6050 address=0x68 WHO_AM_I=0x68` hoặc `[PASS] MPU6515 address=0x68 WHO_AM_I=0x74` theo chip thực tế, quan sát còi/LED và thử nút hủy.
2. Tạo `firmware/tests/wifi_test/wifi_secrets.h` trên máy local, rồi nạp [wifi_test.ino](tests/wifi_test/wifi_test.ino). Lưu IP, RSSI và log mất Wi-Fi rồi kết nối lại. Git bỏ qua file cấu hình.

   ```cpp
   constexpr char kWifiSsid[] = "TEN_MANG";
   constexpr char kWifiPassword[] = "MAT_KHAU";
   ```

3. Nạp hoặc upload ảnh LittleFS trống cho bo mới, dùng phân vùng flash đã chọn trong Arduino IDE. Kiểm tra đã sao lưu trước thao tác khởi tạo, vì nạp ảnh thay dữ liệu flash cũ. Nạp [SmartFallGuard.ino](SmartFallGuard/SmartFallGuard.ino) và giữ bo yên khi khởi tạo để lấy 100 mẫu hiệu chuẩn. Lưu ít nhất 60 giây log `window_ms`, `samples`, `read_errors`, `fifo_overflows`. Giữ bo yên ở các hướng khác nhau để kiểm tra dấu trục, SVM gần 1 g và độ lệch gyro.
4. Làm hai ca báo ngã có kiểm soát với thiết bị trên đệm. Ca thứ nhất bấm nút hủy trong cửa sổ 15 giây, ca thứ hai đợi xác nhận. Đo lại nhịp mẫu khi kết nối Wi-Fi/TLS và lưu các mốc `A0` và `A1` khi ghép dashboard. [Biên bản phần cứng](../docs/hardware/SP1_HARDWARE_VALIDATION.md)

## Còi chủ động ba chân

Đối chiếu mã module trước khi cấp điện. Với module có nguồn 3,3 V và chân S là đầu vào logic 3,3 V, nối `+` vào 3V3, `-` vào GND và `S` vào D5/GPIO14. Module có mạch điều khiển riêng dùng ba dây này. Cấu hình transistor và điện trở trong Rev B dành cho piezo rời.

Trong `board_pins.h` của `SmartFallGuard` và `i2c_scanner`, đặt `FALLGUARD_BUZZER_MODE` thành `BuzzerMode::ActiveHigh` nếu module kêu khi S ở HIGH, hoặc `BuzzerMode::ActiveLow` nếu kêu khi S ở LOW. Mặc định firmware dùng `BuzzerMode::Passive` cho piezo theo Rev B. Scanner phát một tiếng bíp lúc khởi động và khi bấm nút hủy để kiểm tra cực tính.

Module cấp 5 V cần kiểm tra mức chân S trước khi nối GPIO, vì các chân của D1 mini dùng mức 3,3 V. Có biến thể KY-012 lấy nguồn cho còi từ chân S. Dùng sơ đồ và thông số dòng của đúng biến thể trước khi điều khiển. [D1 mini](https://www.wemos.cc/en/latest/d1/d1_mini.html) · [Ví dụ module kích LOW](https://www.sunfounder.com/products/active-buzzer-module) · [Ví dụ KY-012](https://joy-it.net/files/files/Produkte/COM-KY012APB/COM-KY012APB_Manual_2024-05-06.pdf)

## Cấu hình thử SDA D5 và SCL D6

Nếu dùng cặp SDA D5 và SCL D6, chuyển chân S của còi chủ động sang D0 và nút hủy sang D7. Nối chân còn lại của nút về GND. Giữ nhánh nguồn 3,3 V và GND chung. D0 phát mức bật/tắt cho còi chủ động.

Với LED rời ở D4, rút USB khi đấu dây. Nối 3V3 qua điện trở 330–470 Ω tới anode (chân dài), cathode (chân ngắn) tới D4. Chân D4 điều khiển LED ngoài và LED tích hợp, cả hai sáng ở LOW. Giữ D4 ở HIGH khi bo khởi động. D3 cũng cần ở HIGH khi khởi động nếu dùng làm chân LED ở cấu hình khác. [Chân D1 mini](https://www.wemos.cc/en/latest/d1/d1_mini_3.1.0.html) · [Chế độ boot ESP8266](https://docs.espressif.com/projects/esptool/en/latest/esp8266/advanced-topics/boot-mode-selection.html)

Tạo file `board_pins.h` với nội dung dưới đây trong ba thư mục sketch `firmware/SmartFallGuard`, `firmware/tests/i2c_scanner` và `firmware/tests/wifi_test`. Git bỏ qua cả ba file. Bản Rev B mặc định dùng cặp SDA D2 và SCL D1 khi chưa có file này.

```cpp
#pragma once
#define FALLGUARD_I2C_SDA D5
#define FALLGUARD_I2C_SCL D6
#define FALLGUARD_BUZZER D0
#define FALLGUARD_BUZZER_MODE BuzzerMode::ActiveHigh
#define FALLGUARD_CANCEL D7
#define FALLGUARD_LED D4
#define FALLGUARD_LED_ACTIVE_LOW true
```

Bo thử trên COM3 đã khởi tạo LittleFS trên phân vùng 1 MB. Khi nạp lại bo này, chọn **Tools → Flash Size → 4MB (FS:1MB OTA:~1019KB)** hoặc FQBN `esp8266:esp8266:d1_mini:eesz=4M1M`. Dùng cùng bố cục trong các lần nạp để firmware tìm đúng hàng đợi đang lưu.

## Thử còi, LED và nút hủy trên Serial Monitor

Thêm `#define FALLGUARD_SERIAL_TEST` vào `board_pins.h` của `SmartFallGuard` để bật chẩn đoán. Mở Serial Monitor ở **115200 baud**, chọn **New Line** rồi gửi `test alarm`. Còi và LED dùng nhịp báo động trong tối đa 15 giây. Dùng `test led` hoặc `test buzzer` để thử từng linh kiện. Bấm nút D7 khi đang thử để tắt và thấy `[BUTTON] Cancel pressed` cùng `[TEST] Alarm canceled locally`. Khi hết giờ, Serial ghi `[TEST] Alarm finished`. Các lệnh thử chạy tại chỗ và không tạo sự kiện. Ngoài lượt thử, nút hủy chỉ tắt cảnh báo đang chạy.

Đợi `[IMU] Gyro calibration ready` trước khi quan sát chuyển động. Với ngưỡng mặc định, firmware tìm chuỗi dưới 0,5 g, va chạm trên 2,8 g trong 500 ms, đổi tư thế ít nhất 45° rồi nằm yên 3 giây. Lắc tay có thể chỉ làm thay đổi số đo. `svm_min_g` và `svm_max_g` cho biết hai cực trị của từng cửa sổ lấy mẫu. Dòng `[FALL]` ghi các bước đã nhận diện, `[ALARM]` xuất hiện khi báo động thật bắt đầu. Để chạy lại kiểm thử phát hiện ngã và hủy với mẫu giả lập trên máy, dùng `./firmware/verify.ps1 -SkipArduino` từ thư mục gốc.

## Cấu hình mạng cho vòng tay

Sao chép [device_config.example.h](SmartFallGuard/device_config.example.h) thành `firmware/SmartFallGuard/device_config.h`. Điền Wi-Fi 2,4 GHz, ID thiết bị (cũng là username), mật khẩu và CA của broker. Git bỏ qua file thiết bị. Firmware có thể kết nối Wi-Fi chỉ với SSID và mật khẩu. Để trống phần broker để thử nhịp lấy mẫu và cảnh báo tại chỗ trong khi có Wi-Fi. Firmware lưu sự kiện khi LittleFS đã sẵn sàng.

`kMqttHost` cần là tên DNS mà ESP8266 phân giải được trong LAN và có trong DNS SAN của chứng chỉ. Tạo chứng chỉ bằng `bash scripts/provision-mqtt-tls.sh TEN_DNS [IP_LAN]`, rồi thiết lập DNS của mạng trỏ tên đó vào broker. Kiểm tra bộ cài LAN có chứng chỉ phù hợp trước khi dùng với firmware. Bo đợi đồng bộ thời gian qua NTP trước khi bắt tay TLS và nhận lệnh có hạn. Broker thử Mosquitto hỗ trợ thương lượng giới hạn bản ghi TLS 1.2, giúp ESP8266 còn bộ nhớ để đăng ký các topic MQTT sau khi kết nối. [Cách triển khai TLS](../docs/DEPLOYMENT.md) · [Hợp đồng MQTT](../docs/MQTT_TOPICS_SPEC.md)

Hàng đợi LittleFS có tối đa 32 sự kiện. Nếu đầy, firmware giữ các mục đã lưu và ghi lỗi cho sự kiện mới. Nếu mount hoặc đọc lỗi, log Serial ghi trạng thái để khôi phục dữ liệu. Những ca kết nối chậm, phân vùng flash mới và mất nguồn giữa lúc ghi vẫn cần xác nhận trên bo.
