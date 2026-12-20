# Cài Smart Fall-Guard trên máy Windows của Tiến

Cần Node.js 22 và Docker Desktop đang chạy Linux containers. Mở PowerShell ở thư mục gốc của gói đã giải nén, nơi có thư mục `backend`. Chạy các lệnh bên dưới trong PowerShell.

1. Dùng `ipconfig` để xem **IPv4 Address** của card Wi-Fi hoặc Ethernet đang kết nối mạng nhà Tiến. Ví dụ bên dưới dùng `192.168.1.20`. Thay bằng IP thực tế của máy Tiến.
2. Cài dependency và dựng Mosquitto TLS cùng PostgreSQL:

   ```powershell
   npm.cmd --prefix backend ci
   node reports/tien-lan/setup.cjs 192.168.1.20
   ```

   Lần đầu cần Internet để tải Docker images và dependency. Bộ cài tạo chứng chỉ cho IP đã nhập và tạo tài khoản riêng cho bo. Khi chạy lại, dùng cùng IP. Có thể đặt DHCP reservation cho máy Tiến để IP ổn định.

3. Khởi động backend. Giữ cửa sổ này mở và đợi log `[MQTT] Connected`:

   ```powershell
   node reports/tien-lan/setup.cjs backend
   ```

4. Mở cửa sổ PowerShell thứ hai tại thư mục gốc, rồi gửi thử một cảnh báo:

   ```powershell
   node reports/tien-lan/setup.cjs demo
   ```

   Kết quả cần thấy là `event_ack STORED received`. API chỉ nghe tại `http://127.0.0.1:5500`. Nếu cần mở dashboard, đặt `VITE_BACKEND_URL=http://localhost:5500` và `VITE_DEVICE_ID=esp8266_tien_01` theo hướng dẫn frontend.

## Nạp cấu hình vào bo

Hai tệp dưới đây nằm trong `%USERPROFILE%\.fallguard-tien-lan` trên máy Tiến:

| Tệp | Dùng để |
|---|---|
| `device.env` | Lấy IP broker, cổng `8883`, device ID, username và mật khẩu dành riêng cho bo |
| `ca.crt` | Nạp CA vào firmware để xác minh TLS |

Bo kết nối Wi-Fi 2,4 GHz có đường tới máy Tiến. Đồng bộ giờ trên bo trước khi mở TLS. Nếu demo ở bước 4 đạt mà bo vẫn chưa kết nối được, thử từ thiết bị khác cùng mạng để kiểm tra khả năng truy cập cổng TCP 8883. Kiểm tra Wi-Fi có cách ly thiết bị và Windows Firewall có cho phép kết nối tới cổng 8883 trên mạng riêng. Xem hợp đồng topic và mẫu payload trong [MQTT_TOPICS_SPEC.md](../../docs/MQTT_TOPICS_SPEC.md).

Dừng backend bằng Ctrl+C. Dừng broker và PostgreSQL bằng `node reports/tien-lan/setup.cjs stop`. Dữ liệu nằm trong Docker volumes để dùng tiếp ở lần chạy sau.

Bộ cài dùng mã nguồn tại commit `e60b391`. Luồng cài, demo MQTT TLS, ACK và lưu PostgreSQL đã được thử trên Linux. Kiểm tra kết nối trên Windows và bo thực hiện tại máy Tiến.
