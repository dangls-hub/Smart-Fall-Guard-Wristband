# Frontend — Hải Đăng, Spiral 1–4

Chạy Node 22, sao chép frontend/.env.example thành frontend/.env.local, chạy npm install rồi npm run dev trong frontend. VITE_BACKEND_URL phải khớp backend; CORS_ORIGIN phía backend phải cho phép origin của Vite. VITE_DEVICE_ID mặc định esp32_001 được giữ tương thích với dữ liệu cũ dù phần cứng đã chuyển ESP8266. VITE_CONTACT_PHONE là số người hỗ trợ tùy chọn.

## Phạm vi đã triển khai

- SP1-FE-01/02: dashboard dark mode, sidebar, thẻ thiết bị, vùng biểu đồ và nhật ký; layout thu gọn ở 900/600 px. Trạng thái kết nối lấy từ Socket.io. Thẻ thiết bị chưa gọi `GET /api/devices`, nên pin, MAC và trạng thái thiết bị hiện vẫn là giá trị chờ dữ liệu.
- SP2-FE-01: kết nối/reconnect Socket.io theo thiết bị, gom cập nhật theo requestAnimationFrame, giữ 20 mẫu, vẽ ax đỏ/ay xanh lá/az xanh dương/SVM vàng. Bỏ qua mẫu sai kiểu hoặc sai thiết bị; dọn socket và animation frame khi unmount.
- SP2-FE-02: dialog toàn màn hình, focus trong dialog, viền đỏ chuyển động (tôn trọng reduced motion), âm báo Web Audio có nút bật/tắt khi autoplay bị chặn. Cảnh báo trùng event_id bị bỏ qua trong cửa sổ 100 sự kiện của phiên. Cảnh báo được xử lý lần lượt; chỉ đóng sau khi API resolve thành công. Liên kết gọi dùng số được cấu hình.

## Hợp đồng Socket.io và REST API

Backend `main` đã triển khai `device:join`, `EMERGENCY_FALL_DETECTED` và `TELEMETRY_UPDATE`. Dashboard gọi REST để nạp lại thiết bị, telemetry, lịch sử cảnh báo và trạng thái lệnh sau khi mở trang, reconnect hoặc mất gói realtime.

- Client emit `device:join` với chuỗi `deviceId` sau mỗi connect/reconnect. Backend phải xác thực/phân quyền trước khi cho vào phòng; client chỉ đánh dấu realtime là sẵn sàng sau ACK `{ ok: true }`.
- TELEMETRY_UPDATE: { device_id, ax, ay, az, svm }, các giá trị gia tốc là số hữu hạn, đơn vị g. Trục thời gian dùng lúc trình duyệt nhận mẫu.
- `EMERGENCY_FALL_DETECTED` mang `id` là khóa số của PostgreSQL và `event_id` dùng để bỏ qua cảnh báo lặp trong phiên. Route resolve yêu cầu `id` dạng số.
- `POST /api/events/:id/resolve` đã có trên `main` và ghi nhận xử lý vào PostgreSQL. Frontend giữ modal nếu request thất bại. Nhật ký trên UI hiện lấy từ phiên Socket.io và cần nối `GET /api/events` để xem lịch sử sau khi tải lại trang.

## Kiểm tra nghiệm thu còn cần

Trên desktop 1440 px, tablet 768 px và mobile 375 px: kiểm tra không tràn ngang, điều hướng bàn phím, biểu đồ 20 mẫu với đủ bốn màu; gửi mẫu sai kiểu/sai ID; mất/kết nối lại socket; alert trùng ID; hai alert liên tiếp; autoplay bị chặn và bật/tắt âm; API resolve lỗi rồi thành công; focus trở lại sau đóng dialog. Đo hiệu năng thực tế trước khi kết luận đạt 60 fps. Chưa có bằng chứng đầu-cuối với firmware hoặc backend thật.

Đã bổ sung docs/ui_wireframe.png làm sơ đồ bố cục dashboard. Chưa có bản Figma hoặc nghiệm thu responsive trên trình duyệt.


Kiểm tra triển khai: npm run build đã thành công với Vite 5.4.21; git diff --check không có lỗi whitespace. Build cảnh báo bundle chính lớn hơn 500 kB. Chưa chạy kiểm tra tương tác trình duyệt hoặc đo 60 fps; chưa nghiệm thu toàn bộ các task FE.

## Spiral 3 và 4 — 19/12/2026

Simulator chạy độc lập trên trình duyệt, sinh 30 mẫu mỗi lượt cách nhau 200 ms. Bốn kịch bản chuyển động và checkbox mất mạng là năm kịch bản theo kế hoạch. Khi offline, tối đa 10 lượt được giữ trong RAM; khi đầy loại lượt cũ nhất. Mô phỏng không thực thi FSM hoặc chứng minh phát hiện ngã. Dữ liệu mang source=simulator và run_id; không được nhập chung với KPI phần cứng.

`POST /api/simulator/runs` nhận `{ run_id, source: 'simulator', samples: [...] }` và trả `{ run_id, status: 'STORED' }` đúng ID trước khi frontend bỏ lượt đệm. Đây là lưu mẫu telemetry; endpoint này chưa tạo fall alert. Muốn demo modal/Telegram không cần phần cứng, cần ingest alert mô phỏng qua đúng pipeline backend (nguồn `simulator`).

Dashboard hiện có:

- nạp lại REST định kỳ 5 giây khi tab hiển thị, giữ lịch sử đã resolve và không để dữ liệu cũ ghi đè telemetry realtime;
- theo dõi trạng thái lệnh `PENDING/SENT/ACKED/REJECTED/TIMEOUT/FAILED` và tự làm mới sau khi gửi;
- ghi mốc C sau khi modal realtime thật sự hiển thị, xuất NDJSON latency; alert lấy lại từ REST không được tính là C;
- lưu bản nháp bảng 50 ca trong `localStorage`, nhập/xuất JSON; số liệu chỉ tính ca phần cứng có raw log.

POST /api/devices/:id/command nhận { action: 'FIND_DEVICE', params: {} } hoặc { action: 'CONFIG_THRESHOLD', params: { impact_g: 2.8 } }. Frontend đọc response HTTP 202 dạng { data: { command_id: '...', status: '...' } }. Khoảng nhập impact_g 1,5–7,5 g khớp giới hạn backend; backend/firmware phải thống nhất và kiểm tra lại. Nhận command_id không có nghĩa thiết bị áp dụng. Hiệu ứng còi/rung thật cần ACK và phần cứng; chưa triển khai.

EvaluationPanel có 50 dòng kế hoạch cân bằng 25/25, phân tập/nguồn rõ ràng và xuất JSON. Chỉ tính dòng thuộc evaluation, hardware, có raw_log không rỗng và kết quả yes/no. Việc có raw_log không tự chứng minh log hợp lệ; người thử phải kiểm tra bằng chứng. Chưa có dữ liệu thực. Workbook docs/delivery/TEST_CASES_50_FALLS.xlsx có cùng kế hoạch và công thức; đây là file mẫu nhập liệu, không phải kết quả. Nhãn thực trong web gắn với kịch bản; nếu lần thử khác kế hoạch, ghi vào workbook và mô tả điều kiện.

Test logic: node --test frontend/test/workflows.test.js đạt 4/4; build production thành công, còn cảnh báo chunk >500 kB. Chưa nghiệm thu hiệu năng 60 fps hoặc firmware đầu cuối. Slide 20 trang là bản tiến độ, chưa có video thực nghiệm hoặc animation/video nhúng. Xem docs/delivery/README.md.

Kiểm tra trình duyệt Edge headless: không tràn ngang ở 1440/768/375 px; chuỗi simulator hiển thị biểu đồ; lệnh lỗi hiển thị thất bại; modal cài đặt mở/đóng được; không có pageerror trong các bước này. Chưa đo 60 fps hoặc xác minh âm thanh thực. Font Google bên ngoài đã bỏ để giao diện không chờ mạng. Báo cáo Word đã tạo thử nhưng bước xuất PDF bị treo; DOCX chưa được kiểm tra hình ảnh nên chưa đưa vào bàn giao hoặc push. Nội dung Chương 5–6 nằm trong bản thảo Markdown.
