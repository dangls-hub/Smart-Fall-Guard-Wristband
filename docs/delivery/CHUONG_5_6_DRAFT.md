# Thiết kế giao diện và kế hoạch đánh giá Fall Guard

Bản thảo Chương 5 và Chương 6 do Đỗ Hải Đăng phụ trách. Cập nhật ngày 19 tháng 12 năm 2026. Tài liệu mô tả mã frontend đã triển khai và phương pháp đánh giá; chưa có dữ liệu 50 ca hoặc nghiệm thu đầu cuối.

## Chương 5 Thiết kế giao diện giám sát

### Bố cục và thông tin thiết bị

Dashboard React và Vite gồm thanh điều hướng, thẻ thiết bị, biểu đồ gia tốc và nhật ký cảnh báo. CSS thu gọn bố cục ở ngưỡng 900 và 600 pixel. Khi chưa có API thiết bị, giao diện giữ các giá trị pin, MAC và trạng thái ở mức chưa xác định. Kết nối Socket.io chỉ phản ánh đường truyền tới backend, không chứng minh thiết bị trực tuyến.

### Dữ liệu thời gian thực

Hook useSocket kết nối tới VITE_BACKEND_URL và đề xuất sự kiện JOIN_DEVICE theo device_id sau mỗi lần kết nối. TELEMETRY_UPDATE phải chứa ax, ay, az và svm dạng số hữu hạn. Frontend loại mẫu sai thiết bị, gom cập nhật bằng requestAnimationFrame và giữ 20 mẫu gần nhất. Biểu đồ Recharts dùng đỏ cho ax, xanh lá cho ay, xanh dương cho az và vàng cho SVM. Chưa đo để kết luận đạt 60 fps.

### Xử lý cảnh báo

Sự kiện EMERGENCY_FALL_DETECTED mở dialog toàn màn hình và phát Web Audio khi trình duyệt cho phép. Người dùng có thể bật hoặc tắt âm và gọi số hỗ trợ cấu hình trước. Chỉ HTTP thành công từ API resolve mới đóng cảnh báo. Backend hiện thiếu Socket.io và route resolve, vì vậy tích hợp thực tế còn chờ triển khai.

### Mô phỏng và điều khiển

VirtualSimulator sinh chuỗi đi bộ, ngã về sau, ngã về trước và vỗ tay. Chế độ mất mạng đệm tối đa 10 lượt trong RAM và chỉ xóa lượt đệm sau xác nhận STORED cùng run_id. Endpoint mô phỏng là đề xuất. FIND_DEVICE và CONFIG_THRESHOLD gửi lệnh qua backend; command_id biểu thị máy chủ nhận lệnh, chưa phải thiết bị áp dụng.



## Chương 6 Phương pháp đánh giá và giới hạn

### Thiết kế bộ 50 ca

Kế hoạch gồm 25 ca ngã và 25 hoạt động thường ngày, có ngã chậm không rơi tự do, ngã có tay chống và vỗ tay hoặc vung tay mạnh. Phối hợp nhóm firmware thu raw log, ghi vị trí đeo, độ chặt dây, cấu hình cảm biến, phiên bản firmware và người ghi nhận. Mẫu hiệu chỉnh tách khỏi mẫu đánh giá. Chưa thực hiện bộ 50 ca.

### Quy tắc ghi nhận

Mỗi ca ghi nhãn thực, kết quả thuật toán trước nút hủy, có hủy hay không và có cảnh báo từ xa hay không. Simulator phải có nguồn simulator và không tham gia KPI phần cứng. Web lưu dữ liệu trong phiên và xuất JSON; workbook đi kèm có 50 dòng kế hoạch và các công thức đánh giá. Cần lưu file trước khi đóng trang.

### Tính các chỉ số

TP là ca ngã phát hiện đúng; FN là ca ngã bị bỏ sót; FP là hoạt động thường ngày bị báo ngã; TN là hoạt động thường ngày không báo ngã. Recall bằng TP chia TP cộng FN; specificity bằng TN chia TN cộng FP; tỷ lệ báo giả bằng FP chia FP cộng TN; accuracy bằng TP cộng TN chia tổng ca. Nếu mẫu số bằng không thì chưa có kết quả. Việc hủy không thay đổi nhãn thuật toán.

### Kết quả có bằng chứng

Bốn test logic frontend đạt: cấu trúc 50 ca, công thức và bộ lọc nguồn dữ liệu, đặc tính chuỗi mô phỏng, lỗi gửi lệnh. Build production frontend thành công. Các kết quả này không chứng minh thuật toán trên bo. Theo báo cáo hạ tầng trong repo, heartbeat thử local chuyển OFFLINE sau 19,706 giây, vượt mục tiêu 15 giây.

### Giới hạn và việc cần hoàn tất

Chưa có phép đo recall, báo giả, thời lượng pin và độ trễ đầu cuối. Cần kiểm tra responsive và âm thanh trên trình duyệt, hoàn thiện backend và firmware, thu log 50 ca rồi cập nhật bảng kết quả. Video demo thật cần quay khi có hệ thống chạy được; kịch bản quay được bàn giao riêng. TinyML và GPS là hướng nghiên cứu tiếp theo, chưa được triển khai.

Nguồn nội bộ: frontend/README.md; docs/INFRA_TEST_REPORT.md; docs/TEST_CASES_50_FALLS.md; docs/MQTT_TOPICS_SPEC.md. Các số liệu hạ tầng là trích từ báo cáo có sẵn, chưa được chạy lại trong lượt frontend.