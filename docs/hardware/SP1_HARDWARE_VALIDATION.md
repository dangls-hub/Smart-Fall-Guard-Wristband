# Spiral 1 — Bàn giao và kiểm tra phần cứng

## Phần đưa vào báo cáo kiến trúc

Prototype vòng tay dùng ESP8266 Wemos D1 mini và MPU6050 qua I²C. D2 là SDA, D1 là SCL, và AD0 nối GND để cố định địa chỉ I²C `0x68`. D5 điều khiển còi qua transistor, D6 đọc nút hủy với pull-up và D7 điều khiển LED ngoài qua điện trở. Bản thử trước mắt dùng nguồn USB của D1 mini. Sơ đồ Rev B mô tả thêm nhánh pin Li-Po 1S qua module sạc có bảo vệ. Cực âm của pin, ngõ vào sạc và ngõ ra cấp tải được thể hiện riêng để đối chiếu chân module khi lắp.

Phần cứng đưa gia tốc và tốc độ góc vào firmware. Spiral 2 bắt đầu với việc kiểm tra vòng đọc 50 Hz và hiệu chuẩn cảm biến. Sau đó firmware sẽ tiếp nhận nút hủy và điều khiển báo động tại chỗ trước khi gửi cảnh báo đã xác nhận qua MQTT. Xem [sơ đồ PDF](../hardware_schematic.pdf), [BOM](../HARDWARE_BOM.md), [đặc tả MQTT](../MQTT_TOPICS_SPEC.md) và [kế hoạch Spiral 2](../spirals/SPIRAL_2_CORE_ALGORITHM_REALTIME.md).

## Kết quả đã xác minh trên máy — 18/12/2026

| Hạng mục | Kết quả |
| --- | --- |
| SP1-HW-01 — Kết nối trong JSON EasyEDA Rev B | `validate_schematic.py` qua, gồm 2 trang, 19 ký hiệu, 57 chân và 21 net. |
| SP1-HW-01 — Bản xuất để xem và in | PDF có hai trang nguồn và tín hiệu/I/O. PNG hiển thị cả hai trang. |
| SP1-HW-02 — Build I²C/I/O và Wi-Fi | Qua với Arduino CLI 1.5.1, ESP8266 Core 3.1.2 và FQBN `esp8266:esp8266:d1_mini`. Sketch Wi-Fi build qua cả với file cấu hình thử. |
| SP2-HW-01 — Build sketch kiểm tra lấy mẫu | Qua trên cùng cấu hình build. |
| SP2-HW-01 — Kiểm tra logic với thiết bị I²C mô phỏng | Qua các ca WHO_AM_I, cấu hình thanh ghi, chuyển đổi số có dấu, SVM, góc nghiêng và lỗi đọc I²C. |
| Cổng USB nối tiếp | `arduino-cli board list` báo `No boards found`. |

## Lượt thử trên COM3 — 23/12/2026

| Hạng mục | Kết quả |
| --- | --- |
| USB và nạp sketch | Windows nhận COM3. Esptool nhận ESP8266EX, flash 4 MB và xác minh ghi thành công cho scanner, Wi-Fi và chương trình chẩn đoán chân I²C. |
| Wi-Fi | Bo kết nối được mạng 2,4 GHz và nhận IP qua DHCP. Serial ghi RSSI khoảng −64 đến −67 dBm. |
| Nhận diện IMU | Cặp SDA D2 / SCL D1 và các lượt D3/D4 chưa thấy ACK. Sau khi chuyển SDA sang D5 và SCL sang D6, thiết bị trả lời ở địa chỉ `0x68` với `WHO_AM_I=0x74` (MPU6515). Driver đã hỗ trợ FIFO 512 byte của biến thể này. |
| Nút và còi | Cấu hình thử dùng nút D7, còi chủ động D0 và LED tích hợp. Chưa có log bấm nút hoặc xác nhận tiếng bíp trên mạch. |
| Firmware chính | Đã nạp và xác minh ghi flash. Gyro hiệu chuẩn, Wi-Fi nhận IP. Trong 60 cửa sổ đầu, thời gian cộng dồn 60,741 giây, ghi 2.994 mẫu, 0 lỗi đọc I²C và 1 lần tràn FIFO trong lượt khởi động có kết nối Wi-Fi. Các cửa sổ ổn định khoảng 50 mẫu/giây. MQTT/TLS chưa cấu hình trong lượt này. |
| LittleFS | Đã mount qua lần nạp và lần reset ESP8266, Serial ghi `[QUEUE] Pending events: 0`. Firmware dùng bố cục flash 4 MB với FS 1 MB (`eesz=4M1M`). Vùng `0x300000–0x3F9FFF` đã được kiểm tra trống trước khi nạp ảnh LittleFS, giữ lại các sector có dữ liệu ở đầu phân vùng 2 MB cũ. |
| Khôi phục I²C | Sau lần nạp với FS 1 MB, ESP8266 ghi SDA D5 ở LOW và SCL D6 ở HIGH. Firmware gọi `Wire.status()` để nhả bus trước khi khởi tạo lại IMU. Sau khi nạp bản sửa, log 67 giây ghi 3.347 mẫu, 0 lỗi đọc và 0 lần tràn FIFO. |
| Reset và chạy lại | Sau reset qua COM3, LittleFS mount, MPU6515 tự hiệu chuẩn và Wi-Fi kết nối lại. Log 28,740 giây ghi 1.395 mẫu, 0 lỗi đọc và 1 lần tràn FIFO lúc khởi động. Các cửa sổ sau đó trở về khoảng 50 mẫu/giây. |
| Thử LED D3 và còi qua Serial | Đã nạp cấu hình LED ngoài D3 active LOW và bật `FALLGUARD_SERIAL_TEST`. `test alarm`, `test led` và `test buzzer` chạy hết 15 giây. Trong hai đoạn log 20 cửa sổ, lượt thử LED ghi 0 cửa sổ có lỗi đọc I²C và lượt thử còi ghi 2. Cần quan sát LED, nghe còi, thử nút hủy và kiểm tra nguồn/đấu nối còi trên mạch. |
| Chốt LED ngoài D4 | LED và điện trở sáng khi thử 3V3/GND. Chuyển chân ngắn LED sang D4, giữ chân dài qua điện trở về 3V3. Tiến xác nhận LED ngoài nháy. [Biên bản nghiệm thu prototype](../delivery/FINAL_HARDWARE_VALIDATION.md) |

## Kết quả cần ghi trên bo thật

Ghi ngày, người thử, model/revision của D1 mini và MPU6050, phiên bản Arduino Core và commit được nạp. Đính kèm log Serial hoặc ảnh đã che thông tin mạng nếu cần chia sẻ. [Hướng dẫn chạy sketch](../../firmware/README.md)

| Hạng mục | Điều kiện và bằng chứng | Trạng thái |
| --- | --- | --- |
| SP1-HW-01 — Duyệt sơ đồ và đấu dây | So khớp nhãn chân theo model thực tế, lưu ảnh đấu nối và kết quả kiểm tra đường nguồn USB/3V3. | Chờ bo và người duyệt |
| SP1-HW-01 — Kiểm tra nguồn pin | Đối chiếu đúng module và pin, đo dòng sạc, sụt áp khi có tải và kiểm tra cách ly trước khi dùng pin. | Chờ linh kiện và phép đo |
| SP1-HW-02 — I²C và I/O | Log địa chỉ I²C và mã `WHO_AM_I`, log nút theo cấu hình chân đang nạp, quan sát còi/LED. | Đã nhận IMU trên D5/D6 trong lượt đầu. Chờ kiểm tra nút/còi/LED. |
| SP1-HW-02 — Wi-Fi | Log kết nối có IP, mất kết nối và kết nối lại với hotspot thử. | Đã nhận IP qua DHCP. Chờ thử mất mạng và kết nối lại. |
| SP2-HW-01 — Lấy mẫu | Log ít nhất 60 giây để đối chiếu số mẫu, lỗi đọc, nhịp bị bỏ qua và SVM khi cảm biến đứng yên. | Đã lưu log hơn 60 giây trong lượt đầu với D5/D6. |
