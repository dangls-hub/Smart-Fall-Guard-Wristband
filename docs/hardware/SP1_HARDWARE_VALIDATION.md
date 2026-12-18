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

## Kết quả cần ghi trên bo thật

Ghi ngày, người thử, model/revision của D1 mini và MPU6050, phiên bản Arduino Core và commit được nạp. Đính kèm log Serial hoặc ảnh đã che thông tin mạng nếu cần chia sẻ. [Hướng dẫn chạy sketch](../../firmware/README.md)

| Hạng mục | Điều kiện và bằng chứng | Trạng thái |
| --- | --- | --- |
| SP1-HW-01 — Duyệt sơ đồ và đấu dây | So khớp nhãn chân theo model thực tế, lưu ảnh đấu nối và kết quả kiểm tra đường nguồn USB/3V3. | Chờ bo và người duyệt |
| SP1-HW-01 — Kiểm tra nguồn pin | Đối chiếu đúng module và pin, đo dòng sạc, sụt áp khi có tải và kiểm tra cách ly trước khi dùng pin. | Chờ linh kiện và phép đo |
| SP1-HW-02 — I²C và I/O | Log `address=0x68 WHO_AM_I=0x68`, log nút D6 và quan sát còi/LED. | Chờ bo |
| SP1-HW-02 — Wi-Fi | Log kết nối có IP, mất kết nối và kết nối lại với hotspot thử. | Chờ bo |
| SP2-HW-01 — Lấy mẫu | Log ít nhất 60 giây để đối chiếu số mẫu, lỗi đọc, nhịp bị bỏ qua và SVM khi cảm biến đứng yên. | Chờ SP1-HW-02 trên bo |
