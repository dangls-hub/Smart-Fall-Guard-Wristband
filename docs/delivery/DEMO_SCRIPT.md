# Kịch bản video demo (3–5 phút) và chú thích ảnh màn hình

- **Phụ trách:** Đỗ Hải Đăng
- **Cập nhật:** 24/12/2026 theo nhánh `main` (`a1434ae`)
- **Trạng thái video:** Chưa có file `demo_video.mp4` trong repo. Hệ thống đã thông từ **ESP8266 D1 mini + MPU6515 → MQTT/TLS 1.2 → Backend/PostgreSQL → Socket.io/Dashboard** và **Telegram + Gmail thật** (PR #30), có thể quay video dự phòng ngay khi dựng đồng bộ phần cứng + stack backend.

---

## 1. Kịch bản quay demo đề xuất (4 phút 45 giây)

| Thời gian | Cảnh quay | Thao tác thực hiện | Bằng chứng cần thấy trên khung hình |
|---|---|---|---|
| **0:00–0:30** | Giới thiệu tổng quan | Quay bo Wemos D1 mini ESP8266 + cảm biến MPU6515 (`WHO_AM_I=0x74`, I²C `0x68`), còi D0, LED D4, nút hủy D7 và dashboard giám sát. | Bo mạch thật nối dây đúng prototype USB ([FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md)); màn hình đầu dashboard có tên nhóm. |
| **0:30–1:15** | Telemetry thời gian thực | Cắm bo, đợi `[IMU] Gyro calibration ready`, mở dashboard và xoay nhẹ bo tay. | Trạng thái thiết bị `ONLINE`, badge **Realtime đã kết nối**, biểu đồ Recharts cập nhật `ax/ay/az/SVM` (cửa sổ 20 điểm), hiển thị cực trị `svm_max` và `impact_g`. |
| **1:15–2:00** | Cảnh báo khẩn cấp & đa kênh | Chạy `npm run demo:device -- --fall --seconds 4` (gắn nhãn **MÔ PHỎNG**) hoặc thả đệm an toàn trên bo thật. Mở song song dashboard, nhóm Telegram và hộp thư Gmail. | Modal **Phát hiện té ngã** bật toàn màn hình (kèm nút **Bật/Tắt âm báo**), tin nhắn Telegram có 2 nút (**Đã hỗ trợ an toàn** / **Báo nhầm**) và email HTML vào hộp thư đến. Bấm **Đã hỗ trợ an toàn** trên Telegram → kiểm tra dashboard tự cập nhật `Đã xử lý` sau tối đa 5 s. |
| **2:00–2:50** | Điều khiển downlink & ACK thật | Nhấn **Tìm vòng tay** (`FIND_DEVICE`) và mở **Cài đặt ngưỡng** (`CONFIG_THRESHOLD`), đổi `impact_g` từ `2,8` lên `3,0 g` rồi khôi phục `2,8 g`. | Bảng lịch sử lệnh hiển thị `command_id` chuyển sang `ACKED` (`Thiết bị đã xác nhận`); modal báo *"Vòng tay đã áp dụng và lưu cấu hình."* và Serial của bo in nhận lệnh + ACK tương ứng. |
| **2:50–3:45** | Mất mạng & gửi bù LittleFS | Giữ reset hoặc ngắt broker/Wi-Fi để thiết bị chuyển `OFFLINE`, tạo 1 cảnh báo khi mất mạng, sau đó nối lại. (Có thể quay thêm `VirtualSimulator` với checkbox **Giả lập mất Wi-Fi và đệm dữ liệu** và dán nhãn *Mô phỏng*). | API/dashboard chuyển `OFFLINE` → `ONLINE`; sau khi kết nối lại, Serial nhận ACK `STORED`, bảng **Cảnh báo trong ngày** xuất hiện đúng 1 dòng gắn nhãn **Gửi bù** (không bật nhầm modal khẩn cấp). |
| **3:45–4:15** | Công cụ đánh giá & đo độ trễ | Cuộn qua `VirtualSimulator` (kịch bản *Ngã về sau* vs. *Vỗ tay*), **Nhật ký 50 ca đánh giá** và **Xuất mốc hiển thị cảnh báo** (`dashboard-C.jsonl`). | Chỉ rõ dữ liệu `simulator` luôn tách khỏi KPI phần cứng; file 50 ca và công thức confusion matrix hoạt động. |
| **4:15–4:45** | Kết quả hiện có & hạn chế trung thực | Hiện nhanh bảng tổng kết từ [CHUONG_5_6_DRAFT.md](CHUONG_5_6_DRAFT.md): test backend **126/126**, tích hợp DB **23/23**, frontend **11/11**, tải 50 kết nối TLS, Telegram/Gmail thật. | Nêu rõ 3 KPI **chưa đo thực nghiệm**: bộ 50 ca ngã/ADL, runtime pin 24 giờ và độ trễ toàn tuyến A0/A1→C. |

### Lưu ý khi quay bằng chứng hạ tầng (từ `INFRA_TEST_REPORT.md`)
- Quay **terminal** (Serial/Mosquitto/backend) và **dashboard** cùng lúc, hiển thị `Device ID` và giờ hệ thống.
- Khi quay ca mất kết nối/reset, phân biệt rõ kết quả **LWT** (đóng socket đột ngột, đo mô phỏng `29,3–32,6 ms`) với **timeout heartbeat** (giả lập `13,835 s` / `19,706 s`).
- Mọi cảnh chạy bằng `demo:device` hoặc `VirtualSimulator` phải có nhãn **“Mô phỏng — không tính KPI phần cứng”**.

---

## 2. Danh mục ảnh các màn hình chính kèm chú thích

Các ảnh giao diện (`*-ui.png`, `*-sim.png`, `*-375px.png`) được chụp ngày **24/12/2026** bằng Chrome headless từ bản build `main` (`a1434ae`) để minh họa bố cục và trạng thái chức năng; ảnh **bo thật** giữ nguyên từ lượt nghiệm thu ngày **23/12/2026**.

| Hình | File ảnh | Chú thích dùng trong báo cáo / slide | Ghi chú nguồn dữ liệu |
|---|---|---|---|
| Hình 5.1 | [dashboard-hardware-2026-12-23.png](dashboard-hardware-2026-12-23.png) | **Dashboard kết nối phần cứng thật (`esp8266_tien_01`):** Thiết bị ở trạng thái `ONLINE`, biểu đồ gia tốc thời gian thực (20/20 điểm, `SVM ≈ 1 g` khi nghỉ), bảng cảnh báo hiển thị 1 sự kiện gửi bù từ LittleFS (`svm_peak = 3,05 g`). | **Bo thật** (23/12/2026, chụp trước tinh chỉnh cực trị/ngưỡng trên `main` mới nhất). |
| Hình 5.2 | [dashboard-overview-ui.png](dashboard-overview-ui.png) | **Tổng quan giao diện (desktop 1440×900, chế độ mất kết nối backend):** Hiển thị thanh điều hướng, cảnh báo rõ khi mất realtime/API cũ, 3 thẻ thống kê nhanh, thẻ thiết bị `esp32_001` và khung biểu đồ `Gia tốc thời gian thực` có ngưỡng tham chiếu mặc định `2,80 g`. | Giao diện độc lập (`frontend/dist`, không có backend đang chạy). |
| Hình 5.3 | [dashboard-simulator-ui.png](dashboard-simulator-ui.png) | **Phòng mô phỏng (`VirtualSimulator`):** Kịch bản **Ngã về sau** đang chạy với biểu đồ Recharts hiển thị pha rơi tự do, đỉnh va chạm `3,4 g` và đổi góc nghiêng (`ax`, `ay`, `az`, `SVM`). Hỗ trợ checkbox đệm RAM khi mất Wi-Fi (tối đa 10 lượt). | **Dữ liệu tổng hợp (simulator)** — không tính vào KPI phần cứng. |
| Hình 5.4 | [dashboard-emergency-modal-sim.png](dashboard-emergency-modal-sim.png) | **Hộp thoại cảnh báo khẩn cấp (`EmergencyModal`):** Hiển thị thiết bị, đỉnh gia tốc `3,40 g`, thời điểm xảy ra, nút **Xác nhận đã hỗ trợ** (chỉ đóng khi API `resolve` xác nhận thành công) và nút **Bật âm báo**. Dòng mô tả ghi rõ cảnh báo mô phỏng. | **Dữ liệu mô phỏng** (`source: 'simulator'`, phản hồi mock để chụp giao diện modal). |
| Hình 5.5 | [dashboard-settings-modal-ui.png](dashboard-settings-modal-ui.png) | **Hộp thoại cài đặt 4 ngưỡng (`DeviceSettingsModal`):** Cho phép chỉnh từng tham số (`impact_g` `1,5–7,5 g`, `free_fall_g` `0,1–1 g`, `posture_deg` `15–90°`, `inactivity_ms` `1000–10000 ms`). Nút **Gửi cấu hình** tự khóa khi thiết bị đang offline hoặc chưa nhập giá trị. | Giao diện độc lập (`esp32_001 · Đang offline`). |
| Hình 5.6 | [dashboard-evaluation-ui.png](dashboard-evaluation-ui.png) | **Bảng nhật ký 50 ca đánh giá (`EvaluationPanel`):** 25 ca ngã và 25 hoạt động thường ngày chưa đo; hiển thị lưới KPI (Recall, Specificity, Báo giả, Accuracy = *"Chưa có dữ liệu"* khi mẫu số bằng 0) cùng nút nhập/xuất JSON sao lưu bản nháp `localStorage`. | Giao diện mẫu kế hoạch (chưa có kết quả đo). |
| Hình 5.7 | [dashboard-latency-ui.png](dashboard-latency-ui.png) | **Công cụ xuất mốc hiển thị cảnh báo (`LatencyPanel`):** Cuối bảng 50 ca và form nhập `Offset đồng hồ (ms)` / `Sai số đồng hồ (ms)` để xuất file `dashboard-C.jsonl` phục vụ tính độ trễ A0/A1 → C. | Giao diện độc lập. |
| Hình 5.8 | [dashboard-mobile-375px.png](dashboard-mobile-375px.png) | **Kiểm tra hiển thị di động (375×812):** Bố cục sidebar thu gọn thành thanh icon bên trái; phát hiện tràn ngang nhẹ **`34 px`** ở viewport 375 px (đã ghi vào [NHAT_KY_LOI_FRONTEND.md](NHAT_KY_LOI_FRONTEND.md) `FE-BUG-07`). | Kiểm tra responsive bằng Chrome headless (24/12/2026). |

> **Gợi ý cho phần ghép báo cáo:** Nên chèn thêm ảnh chụp màn hình **tin nhắn Telegram (2 nút)** và **email Gmail thật** do Chính lưu riêng (không commit lên repo do có địa chỉ email cá nhân, xem [VALIDATION.md](../VALIDATION.md)).
