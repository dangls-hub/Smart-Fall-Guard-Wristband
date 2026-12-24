# Hồ sơ bàn giao Spiral 4

- [Biên bản nghiệm thu prototype](FINAL_HARDWARE_VALIDATION.md) ghi số đo COM3, kiểm tra phần mềm và phần cần thao tác trên mạch để hoàn tất.
- [Ảnh dashboard với ESP8266 thật](dashboard-hardware-2026-12-23.png) ghi trạng thái online, biểu đồ gia tốc và cảnh báo gửi bù.
- Bộ ảnh giao diện chính cập nhật ngày 24/12/2026 (chụp từ `main` `a1434ae`, phân biệt rõ ảnh mô phỏng/giao diện với ảnh bo thật): `dashboard-overview-ui.png`, `dashboard-simulator-ui.png`, `dashboard-emergency-modal-sim.png`, `dashboard-settings-modal-ui.png`, `dashboard-evaluation-ui.png`, `dashboard-latency-ui.png`, `dashboard-mobile-375px.png`. Danh mục và chú thích xem [DEMO_SCRIPT.md](DEMO_SCRIPT.md).
- `TEST_CASES_50_FALLS.xlsx`: mẫu 50 ca chưa đo, có công thức confusion matrix, recall, specificity, báo giả và accuracy. Dùng yes/no, evaluation/calibration, hardware/simulator. Chỉ tính ca có raw log. Không sửa công thức cột Class.
- `IOT_BTL_Slide_Nhom4_GEHIHI_DRAFT.pptx`: 20 slide trình bày tiến độ, đã render và kiểm tra cấu trúc; chưa có video hoặc animation nhúng, chưa phải deck nghiệm thu.
- [Chương 1 và Chương 3](CHUONG_1_3_FIRMWARE.docx) trình bày đề tài, mạch, máy trạng thái, lưu ngoại tuyến và kết quả kiểm tra phần mềm của Phạm Việt Tiến.
- [Chương 2 bản Word](CHUONG_2_HA_TANG.docx) trình bày kiến trúc ba lớp, lựa chọn Wi-Fi, giao thức MQTT/TLS và kết quả kiểm thử hạ tầng mô phỏng.
- [Chương 4 bản thảo](CHUONG_4_DRAFT.md) (Chính, SP4-BE-02): kiến trúc backend, CSDL, MQTT, Socket.io, lệnh downlink, webhook (đã cập nhật gửi Telegram/Gmail thật 23/12/2026), REST, kiểm thử. Sơ đồ Mermaid cần xuất ảnh khi ghép Word. Chưa có số đo độ trễ đầu-cuối.
- [Chương 5 và Chương 6 bản cập nhật](CHUONG_5_6_DRAFT.md) (Đỗ Hải Đăng, cập nhật 24/12/2026 theo `main` `a1434ae`): thiết kế giao diện, hợp đồng Socket.io/REST thực tế, 11/11 test frontend, kết quả kiểm tra responsive và giới hạn hiện tại.
- [Nhật ký lỗi và bài học frontend](NHAT_KY_LOI_FRONTEND.md) (Đỗ Hải Đăng, cập nhật 24/12/2026): tổng hợp 7 mục lỗi (`FE-BUG-01`–`FE-BUG-07`), nguyên nhân gốc, cách sửa, commit đối chiếu và bài học rút ra.
- [Nhật ký lỗi và bài học firmware](NHAT_KY_LOI_FIRMWARE.md) (Phạm Việt Tiến, cập nhật 24/12/2026): tổng hợp 5 lỗi thực tế (`FW-BUG-01`–`FW-BUG-05`) từ lịch sử git & biên bản nghiệm thu, nguyên nhân gốc, cách sửa và vấn đề còn tồn tại.
- [Tài liệu bổ sung báo cáo — Phần Tiến](BAO_CAO_TIEN_BO_SUNG.md) (Phạm Việt Tiến, cập nhật 24/12/2026): bảng yêu cầu chức năng/phi chức năng (6 KPI `SPIRAL_4`), lợi ích & bài toán kinh tế (Ch1 mục 1.6), an toàn phía thiết bị (định danh, xác minh chứng thư TLS, OTA).
- [Kịch bản demo và chú thích ảnh](DEMO_SCRIPT.md) (Đỗ Hải Đăng, cập nhật 24/12/2026): kịch bản quay demo 4 phút 45 giây theo hệ thống thật + bảng chú thích 8 ảnh màn hình chính. Chưa có file `demo_video.mp4`.

Chưa thể ghi kết quả 50 ca, thời lượng pin hay độ trễ toàn tuyến từ mã nguồn. Cần nhóm thử phần cứng, lưu log và cập nhật báo cáo trước nghiệm thu.
