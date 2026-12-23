# Kiểm tra phần mềm Smart Fall Guard

Lượt kiểm tra ngày 21/12/2026 sử dụng ESP8266 Core 3.1.2 khi biên dịch và dữ liệu mô phỏng khi chạy hệ thống. Các phép đo cần bo thật được ghi trong [biên bản phần cứng](hardware/SP1_HARDWARE_VALIDATION.md), [báo cáo pin](BATTERY_BENCHMARK_REPORT.md) và [kế hoạch 50 ca](TEST_CASES_50_FALLS.md).

| Phạm vi | Kết quả kiểm chứng |
| --- | --- |
| Firmware trên máy | Máy trạng thái phát hiện ngã, hủy cảnh báo, tràn bộ đếm thời gian, tham số lệnh và hàng đợi qua các ca thử native. Kiểm tra lại hàng đợi sau khi mở kho mới, xử lý lỗi ghi/xóa và giới hạn 32 bản ghi. |
| Build ESP8266 | I²C, Wi-Fi và firmware chính build với FQBN `esp8266:esp8266:d1_mini`. |
| Backend và frontend | Backend qua 126 test, frontend qua 9 test và build Vite. Các ca frontend kiểm tra nối lịch sử với realtime, và xử lý sự kiện gửi bù. |
| Tích hợp MQTT TLS | Mosquitto 2.1.2 và PostgreSQL 17 chạy cục bộ. Kiểm tra heartbeat/LWT, telemetry, cảnh báo qua Socket.io, resolve trong CSDL và downlink FIND_DEVICE có ACK. |
| Gửi bù | Gửi 10 ID mô phỏng, lặp lại từng ID. PostgreSQL có 10 bản ghi và bên gửi nhận 20 ACK `STORED`. Socket.io đánh dấu 10 sự kiện gửi bù để dashboard đưa vào lịch sử. |
| Dashboard trên Edge | Mở dashboard, tải lịch sử telemetry và sự kiện gửi bù, tạo modal cảnh báo mới, xác nhận đã xử lý và tải lại trang. Sự kiện đã xử lý vẫn ở lịch sử. |

Các ACK trong lượt thử được tạo bởi máy khách mô phỏng. Lượt thử chưa xác nhận đặc tính vật lý của flash, MPU6050, còi, nút, nguồn hoặc thời điểm bắt tay TLS trên D1 mini. Công cụ Telegram/SMTP đã có test backend giả lập và tắt trong lượt demo cục bộ.

## Chạy lại trên máy phát triển

1. Dùng Node.js 22 và [cấu hình môi trường của dự án](../README.md#5-thiết-lập-môi-trường-phát-triển). Khởi động backend với PostgreSQL, bật heartbeat và dùng broker thử cục bộ. Chuẩn bị tài khoản MQTT riêng có ID kết thúc bằng `_software_demo` theo ACL repo.
2. Đặt `DEMO_BACKEND_URL` trỏ vào API loopback. Đặt `MQTT_TEST_DEVICE1_USERNAME` và `MQTT_TEST_DEVICE1_PASSWORD` cho tài khoản mô phỏng, dùng chung các tùy chọn broker/TLS với backend. Từ gốc repo chạy:

   ```powershell
   npm.cmd --prefix backend run demo:verify
   ```

   Bài thử tạo bản ghi có nguồn `simulator` trong DB thử. Nó kiểm chứng cả sự kiện sống, lịch sử gửi bù và lệnh, rồi ngắt client để thử LWT. Nếu xem bằng frontend, đặt `VITE_DEVICE_ID` trùng ID demo và `VITE_BACKEND_URL` trùng URL API.

3. Để xem một cảnh báo mô phỏng riêng trên dashboard, chạy:

   ```powershell
   npm.cmd --prefix backend run demo:device -- --fall --seconds 4
   ```

4. Chạy test native và build firmware từ PowerShell với G++ C++17 và Arduino CLI đã có ESP8266 Core 3.1.2:

   ```powershell
   .\firmware\verify.ps1
   ```

   Dùng `-SkipArduino` để chỉ chạy test native. Script tải ArduinoJson 7.4.3, espMqttClient 1.7.3 và ESPAsyncTCP 2.0.0 vào thư mục tạm nếu máy chưa có.

## Điều kiện bàn giao sang lượt thử bo

- Dùng Rev B và xác nhận `0x68`, LED/còi/nút và Wi-Fi trên bo. Giữ nguyên hướng lắp và đo khoảng 60 giây lấy mẫu.
- Dùng DNS của broker khớp SAN trên chứng chỉ và CA riêng. Đo nhịp lấy mẫu lúc bắt tay lại. BearSSL trên ESP8266 có đoạn I/O đồng bộ. Firmware lấy dữ liệu từ FIFO cảm biến, tránh bắt đầu reconnect trong khi đang đánh giá ngã và báo rõ lần tràn FIFO.
- Nạp một hệ thống tệp LittleFS đã khởi tạo cho flash trống. Firmware giữ cấu hình không tự format khi mount lỗi. Kịch bản mất điện, mất ACK, queue đầy và reboot phải chạy trên bo để xác nhận khôi phục.
- Chốt ngưỡng bằng dữ liệu đo, thu 25 ca mô phỏng ngã và 25 ca sinh hoạt, ghi độ trễ theo từng `event_id` và đo thời lượng pin.
