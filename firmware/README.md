# Chạy thử trên Wemos D1 mini ESP8266

Chọn bo **LOLIN(WEMOS) D1 R2 & mini** trong Arduino IDE và mở từng file `.ino` trong thư mục riêng của sketch. [Sơ đồ và bảng chân](../docs/hardware/README.md) dùng SDA D2/GPIO4, SCL D1/GPIO5, còi D5/GPIO14, nút hủy D6/GPIO12 và LED D7/GPIO13.

Trước khi nạp, ngắt pin, mở JP1 và cấp nguồn cho D1 mini qua cáp USB dữ liệu. MPU6050 dùng logic I²C 3,3 V, chung GND với D1 mini, và AD0 nối GND để chọn địa chỉ `0x68`. Serial Monitor dùng **115200 baud**.

## Spiral 1

1. Nạp [i2c_scanner.ino](tests/i2c_scanner/i2c_scanner.ino). Lưu dòng `[PASS] MPU6050 address=0x68 WHO_AM_I=0x68`. Quan sát còi/LED lúc khởi động, rồi bấm D6 và lưu dòng `[PASS] Cancel button D6 pressed`.
2. Tạo `firmware/tests/wifi_test/wifi_secrets.h` trên máy local, rồi nạp [wifi_test.ino](tests/wifi_test/wifi_test.ino). Thay thông tin mạng Wi-Fi 2,4 GHz trong ví dụ sau. Git bỏ qua file này.

   ```cpp
   constexpr char kWifiSsid[] = "TEN_MANG";
   constexpr char kWifiPassword[] = "MAT_KHAU";
   ```

3. Lưu dòng `[PASS] Wi-Fi connected, IP=...`. Có thể tắt rồi bật lại hotspot thử để kiểm tra LED D7 và log khi mất rồi kết nối lại. Lưu kết quả vào [biên bản SP1](../docs/hardware/SP1_HARDWARE_VALIDATION.md).

Có thể build cả hai sketch và firmware Spiral 2 bằng [Arduino CLI](https://docs.arduino.cc/arduino-cli/commands-reference/arduino-cli_compile) từ thư mục gốc repo.

```sh
arduino-cli compile -b esp8266:esp8266:d1_mini --warnings all firmware/tests/i2c_scanner
arduino-cli compile -b esp8266:esp8266:d1_mini --warnings all firmware/tests/wifi_test
arduino-cli compile -b esp8266:esp8266:d1_mini --warnings all firmware/SmartFallGuard
```

## Chuẩn bị Spiral 2

Sau khi scanner qua bài thử trên bo, nạp [SmartFallGuard.ino](SmartFallGuard/SmartFallGuard.ino). Sketch đọc accel và gyro mỗi 20 ms và in số mẫu, số lỗi I²C, số nhịp bị bỏ qua và giá trị mẫu gần nhất theo cửa sổ khoảng một giây.

- Giữ cảm biến yên ở vài hướng để kiểm tra dấu trục, SVM quanh 1 g và độ lệch gyro. Lưu dữ liệu thực trước khi chọn phép hiệu chuẩn và ngưỡng.
- Đối chiếu `samples` với `window_ms / 20`, kiểm tra `read_errors` và `missed_slots` trong ít nhất 60 giây. Lặp phép đo sau khi tích hợp Wi-Fi/MQTT và khi mạng kết nối lại.
- `pitch_accel_deg` là góc tính từ gia tốc khi gần tĩnh. Bước tiếp theo là hiệu chuẩn gyro, dùng thời gian giữa các mẫu để ghép góc, rồi triển khai FSM, cảnh báo tại chỗ và MQTT theo [kế hoạch Spiral 2](../docs/spirals/SPIRAL_2_CORE_ALGORITHM_REALTIME.md).

Thông số các thanh ghi IMU theo [MPU-6050 Register Map của TDK InvenSense](https://invensense.tdk.com/wp-content/uploads/2015/02/MPU-6000-Register-Map.pdf).
