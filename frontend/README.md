# Frontend — Hải Đăng, Spiral 1 và 2

Chạy Node 22, sao chép frontend/.env.example thành frontend/.env.local, chạy npm install rồi npm run dev trong frontend. VITE_BACKEND_URL phải khớp backend; CORS_ORIGIN phía backend phải cho phép origin của Vite. VITE_DEVICE_ID mặc định esp32_001 được giữ tương thích với dữ liệu cũ dù phần cứng đã chuyển ESP8266. VITE_CONTACT_PHONE là số người hỗ trợ tùy chọn.

## Phạm vi đã triển khai

- SP1-FE-01/02: dashboard dark mode, sidebar, thẻ thiết bị, vùng biểu đồ và nhật ký; layout thu gọn ở 900/600 px. Trạng thái kết nối lấy từ Socket.io; chưa có API thiết bị nên pin/MAC/trạng thái thiết bị hiển thị chưa xác định.
- SP2-FE-01: kết nối/reconnect Socket.io theo thiết bị, gom cập nhật theo requestAnimationFrame, giữ 20 mẫu, vẽ ax đỏ/ay xanh lá/az xanh dương/SVM vàng. Bỏ qua mẫu sai kiểu hoặc sai thiết bị; dọn socket và animation frame khi unmount.
- SP2-FE-02: dialog toàn màn hình, focus trong dialog, viền đỏ chuyển động (tôn trọng reduced motion), âm báo Web Audio có nút bật/tắt khi autoplay bị chặn. Cảnh báo trùng event_id bị bỏ qua trong cửa sổ 100 sự kiện của phiên. Cảnh báo được xử lý lần lượt; chỉ đóng sau khi API resolve thành công. Liên kết gọi dùng số được cấu hình.

## Hợp đồng Socket.io đề xuất, cần phối hợp backend

Backend hiện chưa triển khai socketService. Đây là hợp đồng frontend đang chờ, chưa phải API đang hoạt động:

- Client emit device:join với chuỗi deviceId sau mỗi connect/reconnect. Backend phải xác thực/phân quyền trước khi cho vào phòng.
- TELEMETRY_UPDATE: { device_id, ax, ay, az, svm }, các giá trị gia tốc là số hữu hạn, đơn vị g. Trục thời gian dùng lúc trình duyệt nhận mẫu.
- EMERGENCY_FALL_DETECTED: { device_id, event_id, id?, svm_peak?, occurred_at? }. id là khóa database dùng resolve khi có; nếu thiếu, frontend gửi event_id. Backend cần thống nhất định danh route trước khi tích hợp.
- POST /api/events/:id/resolve: HTTP 2xx mới được coi là thành công. Backend hiện chưa có route này; frontend giữ cảnh báo và hiển thị lỗi khi request thất bại. Trạng thái hỗ trợ chỉ lưu trong phiên frontend; lịch sử bền vững cần REST API.

## Kiểm tra nghiệm thu còn cần

Trên desktop 1440 px, tablet 768 px và mobile 375 px: kiểm tra không tràn ngang, điều hướng bàn phím, biểu đồ 20 mẫu với đủ bốn màu; gửi mẫu sai kiểu/sai ID; mất/kết nối lại socket; alert trùng ID; hai alert liên tiếp; autoplay bị chặn và bật/tắt âm; API resolve lỗi rồi thành công; focus trở lại sau đóng dialog. Đo hiệu năng thực tế trước khi kết luận đạt 60 fps. Chưa có bằng chứng đầu-cuối với firmware hoặc backend thật.

Đã bổ sung docs/ui_wireframe.png làm sơ đồ bố cục dashboard. Chưa có bản Figma hoặc nghiệm thu responsive trên trình duyệt.


Kiểm tra triển khai: npm run build đã thành công với Vite 5.4.21; git diff --check không có lỗi whitespace. Build cảnh báo bundle chính lớn hơn 500 kB. Chưa chạy kiểm tra tương tác trình duyệt hoặc đo 60 fps; chưa nghiệm thu toàn bộ các task FE.
