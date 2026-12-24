# Linh kiện cần mua và đấu nối prototype

Danh sách phục vụ prototype Wemos D1 mini ESP8266. Dùng [sơ đồ và bảng chân hiện hành](hardware/README.md), nguồn [EasyEDA Rev B](hardware/SmartFallGuard_RevB.json) và [hướng dẫn nạp chương trình thử](../firmware/README.md). Đơn giá và thành tiền dưới đây là **giá tham khảo thị trường Việt Nam** (VNĐ) để lập dự toán; cần đối chiếu hóa đơn thực mua trước khi chốt quyết toán.

## Giai đoạn 1: Chạy nguồn USB (Test cảm biến & Wi-Fi)

| Linh kiện | Số lượng | Đơn giá tham khảo (VNĐ) | Thành tiền (VNĐ) | Yêu cầu kỹ thuật |
|---|---:|---:|---:|---|
| ESP8266 Wemos D1 Mini | 1 | 65.000 | 65.000 | Mức logic 3,3 V; xác định chip USB-UART, flash và regulator của bo thực tế *(khuyến nghị mua thêm 1 dự phòng)* |
| MPU6050 / MPU6515 breakout I²C (GY-521) | 1 | 35.000 | 35.000 | Cấp nguồn 3,3 V (hoặc 5 V nếu qua LDO trên module); mức logic I²C 3,3 V *(khuyến nghị mua thêm 1 dự phòng)* |
| Buzzer piezo thụ động 3,3 V / module còi chủ động | 1 | 10.000 | 10.000 | Piezo hỗ trợ phát xung PWM ~2 kHz hoặc module còi chủ động 3,3 V |
| Driver còi NPN + điện trở | 1 bộ | 5.000 | 5.000 | Theo JSON: Q1, R1 1 kΩ, R2 10 kΩ; kiểm tra B/C/E và dòng tải *(nếu dùng piezo rời)* |
| Nút nhấn thường hở (Tactile switch) | 2 | 2.000 | 4.000 | Một nút hủy cảnh báo (SOS/Cancel), một nút dự phòng |
| LED đỏ + điện trở 330 Ω–1 kΩ | 2 bộ | 1.000 | 2.000 | Nối tiếp hạn dòng bảo vệ chân GPIO |
| Breadboard, dây jumper, pin header | 1 bộ | 35.000 | 35.000 | Dây I²C ngắn (< 15 cm), nối đất (GND) chung |
| Cáp USB truyền dữ liệu | 1 | 25.000 | 25.000 | Cáp có đường dữ liệu D+/D- để nạp firmware, không dùng cáp chỉ sạc |
| Máy tính và Wi-Fi 2,4 GHz | Dùng sẵn | 0 | 0 | ESP8266 chỉ hỗ trợ băng tần Wi-Fi 2,4 GHz; máy chạy Mosquitto/Node.js/PostgreSQL |
| **Tổng Giai đoạn 1 (1 bộ prototype USB)** | | | **181.000** | |

### Quy hoạch sơ đồ chân (Pinout Wemos D1 Mini)
- **I²C MPU6050:** `D2` (GPIO4) = **SDA**, `D1` (GPIO5) = **SCL**.
- **Ngoại vi:** `D5` (GPIO14) = **Buzzer** (PWM), `D6` (GPIO12) = **Nút hủy cảnh báo**, `D7` (GPIO13) = **LED ngoài**.
- **Lý do chọn chân:** Tránh hoàn toàn các chân boot-strap nhạy cảm của ESP8266 (`D3`/GPIO0, `D4`/GPIO2, `D8`/GPIO15) để đảm bảo mạch khởi động và nạp code ổn định, không bị treo khi có tải ngoài.

### Quy tắc đấu nối Giai đoạn 1
- Nút nhấn nối giữa `D6` (GPIO12) và `GND`, cấu hình `INPUT_PULLUP` và xử lý chống dội (debounce) trong firmware.
- LED ngoài phải mắc nối tiếp điện trở hạn dòng `330 Ω – 1 kΩ` từ `D7` về `GND`.
- Theo sơ đồ JSON, `D5` qua R1 1 kΩ điều khiển transistor Q1, không cấp tải còi trực tiếp từ GPIO. Nếu đổi sang còi từ, phải chọn lại driver và diode dập xung theo tải.
- Mọi chân `GND` của Wemos D1 Mini, MPU6050 và ngoại vi phải nối chung.

---

## Giai đoạn 2: Chạy pin Li-Po 300 mAh và đóng gói

| Linh kiện | Số lượng | Đơn giá tham khảo (VNĐ) | Thành tiền (VNĐ) | Tiêu chí & Lưu ý kỹ thuật |
|---|---:|---:|---:|---|
| Pin Li-Po 1S 3,7 V – 300 mAh (có mạch bảo vệ BMS) | 1 | 45.000 | 45.000 | Lấy giới hạn dòng sạc từ tài liệu của đúng viên pin và đối chiếu cực pin trước khi lắp |
| Module sạc TP4056 (loại có IC bảo vệ DW01A + 8205A) | 1 | 12.000 | 12.000 | Chọn Rprog theo tài liệu của đúng module và giới hạn của viên pin. Xác minh dòng sạc trước khi lắp vào prototype. Dùng cặp B+/B− cho pin và cặp OUT+/OUT− cho tải |
| Module ổn áp 3,3 V (Buck-Boost TPS63070) *(Tùy chọn tối ưu)* | 0–1 | 75.000 | 0 *(tùy chọn)* | Duy trì áp 3,3 V ổn định khi pin giảm từ 4,2 V xuống 3,0 V và chịu được xung dòng ~300 mA khi ESP8266 phát Wi-Fi |
| Công tắc gạt (Toggle switch) + đầu nối pin | 1 bộ | 8.000 | 8.000 | Ngắt hoàn toàn nguồn pin khi cắm cáp USB vào Wemos D1 Mini để nạp code/debug |
| Điện trở đo áp pin (`100 kΩ`) | 1 | 1.000 | 1.000 | JSON dùng R6 từ B+ đến A0, giả định bo có cầu chia áp 220 kΩ/100 kΩ. Phải kiểm tra đúng bo và giới hạn A0 trước khi nối; bo LOLIN tham chiếu công bố tối đa 3,2 V tại A0 |
| Tụ lọc nguồn (100 µF + 100 nF) | 1 bộ | 6.000 | 6.000 | Đặt sát chân nguồn `3V3`/`5V` và `GND` của Wemos D1 Mini để chống sụt áp tức thời khi truyền gói tin MQTT |
| Vỏ cách điện + dây đeo cổ tay | 1 bộ | 50.000 | 50.000 | Cố định chắc chắn cảm biến MPU6050 theo trục tọa độ chuẩn, chừa khe cắm sạc TP4056 và nút bấm hủy |
| **Tổng Giai đoạn 2 (chưa gồm tùy chọn TPS63070)** | | | **122.000** | |
| **Tổng cộng 1 bộ prototype hoàn chỉnh (GĐ 1 + GĐ 2)** | | | **303.000** | *Nếu thêm Buck-Boost TPS63070: ~378.000 VNĐ* |

### Kiến trúc đường nguồn & Cảnh báo an toàn
1. **Sơ đồ cấp nguồn:**
   - **Phương án 1 (Tối ưu dung lượng pin):** `Cổng sạc TP4056 ↔ Pin 300 mAh (B+/B-) → OUT+/OUT- → Công tắc gạt → Buck-Boost 3,3 V → chân 3V3 của Wemos D1 Mini + VCC MPU6050`.
   - **Phương án 2 (đang vẽ trong JSON):** `OUT+ TP4056 → Công tắc gạt → JP1 → chân 5V của Wemos D1 Mini`. Sơ đồ giả định LDO ME6211 trên bo; cần kiểm tra regulator thực tế và đo sụt áp/reset khi pin giảm. Phương án TPS63070 chưa được vẽ trong JSON, phải cập nhật sơ đồ và validator nếu chọn.
2. **Hạn chế của TP4056 (Không có Power Path):**
   - Mạch TP4056 không có tính năng chia tải (power path). Khi sạc pin, **gạt công tắc sang OFF** để ngắt tải ESP8266; nếu vừa sạc vừa bật Wi-Fi, dòng tiêu thụ của ESP8266 sẽ làm IC TP4056 hiểu nhầm dòng sạc và không tự ngắt khi pin đầy 4,2 V.
3. **Cách ly khi nạp code qua USB:**
   - **Tắt SW2, mở JP1 và ngắt pin** trước khi cắm cáp USB trực tiếp vào cổng của Wemos D1 Mini để tránh xung đột nguồn giữa cổng USB máy tính và ngõ ra `OUT+` của TP4056.
4. **Dự toán thời lượng pin 300 mAh:**
   - Ước tính **3–3,5 giờ** dựa trên giả định Wi-Fi hoạt động liên tục (~75–85 mA trung bình, xung đỉnh ~300 mA); chưa có số đo trên bo. Phải đo dòng và thời lượng thực tế trước khi kết luận. Nếu thử `WiFi.setSleepMode(WIFI_MODEM_SLEEP)`, cần đo lại chu kỳ lấy mẫu và độ trễ; không suy ra thiết bị đã đạt mục tiêu 24 giờ.

---

## Tài liệu tham chiếu kỹ thuật
- [ESP8266 Wemos D1 Mini Pinout & Schematic](https://www.wemos.cc/en/latest/d1/d1_mini.html)
- [TP4056 Datasheet (Bảng tính dòng sạc theo điện trở Rprog)](https://dlnmh9ip6v2uc.cloudfront.net/datasheets/Prototyping/TP4056.pdf)
- [MPU6050 Product Specification](https://invensense.tdk.com/wp-content/uploads/2015/02/MPU-6000-Datasheet.pdf)
- [TPS63070 Buck-Boost Converter Datasheet](https://www.ti.com/lit/ds/symlink/tps63070.pdf)
