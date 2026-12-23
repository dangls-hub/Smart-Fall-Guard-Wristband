# Nghiệm thu prototype Smart Fall-Guard Wristband

- **Ngày thử** 23/12/2026
- **Phụ trách firmware** Phạm Việt Tiến
- **Thiết bị** Wemos D1 mini ESP8266, COM3, nguồn USB, MPU6515 (`WHO_AM_I=0x74`), flash 4 MB, LittleFS 1 MB, ESP8266 Arduino Core 3.1.2.

## Kết quả trên thiết bị

| Hạng mục | Kết quả quan sát | Trạng thái |
| --- | --- | --- |
| SP1-HW-01 – Đấu dây prototype USB | SDA D5, SCL D6, nút hủy D7, còi chủ động S ở D0, LED ngoài D4 active LOW qua điện trở từ 3V3. | Đã chạy trên dây nối của prototype USB. |
| SP1-HW-02 – I²C, cấu hình IMU | IMU trả lời `0x68`, mã nhận diện `0x74`. Sau reset firmware khởi tạo lại và in `Gyro calibration ready`. | Đạt trên cấu hình dây thử. |
| SP1-HW-02 – Wi-Fi | Bo kết nối mạng 2,4 GHz và nhận IP qua DHCP. Khi giữ bo reset, API chuyển `ONLINE` → `OFFLINE` lúc 14:42:07. Sau khi nhả reset, Serial ghi Wi-Fi và MQTT sẵn sàng, API quay lại `ONLINE` lúc 14:42:29. | Đạt kết nối và nối lại sau reset. |
| SP1-HW-02 – Còi, LED và nút | Tiến xác nhận nghe còi. LED và điện trở sáng khi thử trực tiếp qua 3V3/GND, rồi LED ngoài nháy khi chuyển tín hiệu sang D4. Trong lượt `test alarm`, Serial ghi bấm D7 và `[TEST] Alarm canceled locally` sau 1,66 giây. Lượt thử riêng trước đó ghi 2 cửa sổ lỗi I²C khi kích còi và 0 khi chỉ kích LED. | Đạt thử còi, LED ngoài và hủy báo thử tại chỗ. |
| SP2-HW-01 – Lấy mẫu | Lượt đầu 179 cửa sổ, 8.941 mẫu / 179,700 giây (49,76 Hz), 0 lỗi đọc và 1 lần tràn FIFO khi khởi động. Lượt D4 lấy 3.599 mẫu / 73,925 giây, 0 lỗi đọc, 2 lần tràn FIFO trong phiên vừa lấy mẫu vừa kết nối mạng. | Đạt nhịp lấy mẫu ổn định xấp xỉ 50 Hz. Cần tính các đoạn mất mẫu khi đánh giá độ trễ. |
| SP2-HW-02 – Nhận diện và hủy báo ngã | Kiểm tra đơn vị bao phủ chuỗi ngã, hủy trong 15 giây và xác nhận sau 15 giây. Tiến báo đã quan sát báo ngã ở lượt trước. Chưa thu được chuỗi `[FALL]` của một ca mới có nhãn trong phiên nghiệm thu. | Có quan sát ban đầu và một bản ghi thiết bị. Chờ ca có đầy đủ dữ liệu cảm biến và thao tác hủy. |
| SP3-HW-01 – LittleFS | Bo giữ một sự kiện qua các lần reset. Sau khi kết nối broker, bo nhận `STORED ab28d23f-7eb4-43a3-bb76-fbf65eaa99ab`. PostgreSQL có đúng một dòng cùng ID, `is_synced=true`, `svm_peak=3,053 g`. Nguồn gốc của ca vật lý chưa được đối chiếu. | Đạt cho lưu qua reset và gửi bù một sự kiện. Chưa thử đủ các ca mất ACK và hàng đợi đầy trên bo. |
| SP3-HW-02 – MQTT/TLS và downlink | Mosquitto xác nhận bo dùng TLS 1.2. API thấy bo `ONLINE`, nhận telemetry và Socket.io phát `TELEMETRY_UPDATE`. Bo ACK `CONFIG_THRESHOLD` 3,0 g, `FIND_DEVICE`, `CANCEL_ALARM` và khôi phục 2,8 g. | Đạt truyền nhận và xác nhận lệnh. Cần thêm ca downlink hủy một báo động ngã đang chạy. |
| SP4-HW-01 – Pin và KPI | Prototype đang cấp USB. Chưa có số đo dòng, lượt xả 24 giờ hoặc nhật ký 50 ca có nhãn. | Chưa nghiệm thu. |

## Đối chiếu phần mềm và hạ tầng

- Native firmware qua kiểm tra nhận diện, hủy, rollover, giao thức và hàng đợi. ESP8266 build được cấu hình test, nạp qua COM3 và esptool báo ghi hợp lệ.
- Backend qua **126/126** test trên Node.js 22, thêm **23/23** test tích hợp PostgreSQL trên các cơ sở dữ liệu riêng. Frontend qua **9/9** và build Vite. Dashboard tại `http://127.0.0.1:5178/`, API tại `http://127.0.0.1:5057/`. [Ảnh dashboard với bo thật](dashboard-hardware-2026-12-23.png)
- MQTT LAN dùng broker thử nghiệm riêng với TLS 1.2 trên ESP8266, chứng chỉ kiểm tra CA và tên DNS. Sau khi giới hạn record được thương lượng, bo đủ bộ nhớ để đăng ký nhận lệnh và ACK. TLS và quyền truy cập được giữ khi chạy demo. [Tài liệu ESP8266 BearSSL](https://arduino-esp8266.readthedocs.io/en/3.1.2/esp8266wifi/bearssl-client-secure-class.html)
- Cảm biến từng mất mẫu khi chạy còi và có tràn FIFO lúc kết nối mạng. Các lượt lấy mẫu ổn định và phép đo khi mất mẫu được ghi riêng. Các kênh gửi Telegram và email chưa bật trong lượt nghiệm thu.
- Lượt dừng broker thử nghiệm bị công cụ thực thi chặn. Phép giữ reset bo kiểm tra mất liên lạc từ phía thiết bị và xác nhận bộ thu hồi trạng thái online/offline. Kịch bản broker dừng riêng và mất ACK trên bo vẫn còn để nghiệm thu.

## Lặp lại demo để ghi bằng chứng

1. Chọn COM3 và 115200 baud. Giữ yên khi khởi động đến khi thấy `[IMU] Gyro calibration ready`.
2. Gửi `test alarm`, xác nhận LED và còi hoạt động, rồi bấm nút hủy D7. Kỳ vọng `[BUTTON] Cancel pressed` và `[TEST] Alarm canceled locally`.
3. Đặt prototype trong hộp nhẹ, cố định linh kiện và để dây USB chùng. Dùng lượt thả thấp trên đệm thử để bo đổi từ đứng sang nằm, sau đó giữ yên. Ghi trình tự `[FALL]` đến `[ALARM]`. Thử một lượt bấm hủy và một lượt để hết 15 giây. Dùng ca hoạt động thường để quan sát có báo giả hay không.
4. Đối chiếu cùng ID sự kiện tại Serial, lịch sử dashboard và PostgreSQL. Thử broker mất kết nối và chạy lại, kiểm tra bản lưu gửi bù có ACK `STORED`. Đối chiếu log downlink với kết quả thực hiện trên bo.

Mỗi phép đo chỉ cập nhật trạng thái khi có log hoặc quan sát ghi nhận. Demo trên prototype và kiểm thử mô phỏng không được tính vào 50 ca nghiệm thu trên người. Hồ sơ kèm theo gồm [hướng dẫn firmware](../../firmware/README.md), [biên bản phần cứng](../hardware/SP1_HARDWARE_VALIDATION.md), [kế hoạch 50 ca](../TEST_CASES_50_FALLS.md) và [báo cáo đo pin](../BATTERY_BENCHMARK_REPORT.md).

### Trích log hủy báo thử

```text
14:42:57.060 [TEST] Alarm started; press cancel within 15 seconds
14:42:58.722 [BUTTON] Cancel pressed
14:42:58.723 [TEST] Alarm canceled locally
```
