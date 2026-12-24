# Thiết kế giao diện giám sát và kế hoạch đánh giá (Chương 5–6)

- **Phụ trách:** Đỗ Hải Đăng
- **Cập nhật:** 24/12/2026 theo nhánh `main` (`a1434ae`)
- **Phạm vi:** Mô tả đúng kiến trúc frontend React + Vite (`frontend/`), hợp đồng Socket.io/REST đang chạy thực tế trên `main`, kết quả kiểm thử tự động, kiểm tra responsive, phương pháp đánh giá 50 ca và các giới hạn hiện tại.

---

## Chương 5. Thiết kế giao diện giám sát

### 5.1. Công nghệ và cấu trúc bố cục

Giao diện giám sát được xây dựng bằng **React 18.3.1**, **Vite 5.4.21**, **Recharts 2.12.7**, **Socket.io Client 4.7.5** và bộ biểu tượng **Lucide React 0.378.0** (đã loại bỏ phụ thuộc font Google bên ngoài để tránh chờ mạng khi demo).

Cấu trúc các thành phần chính trong `frontend/src/`:

- `App.jsx`: Khung giao diện dark mode gồm thanh điều hướng bên trái (`Tổng quan`, `Thiết bị`, `Cảnh báo` kèm badge số lượng), thanh trạng thái realtime, nút **Làm mới dữ liệu**, 3 thẻ thống kê nhanh (`THIẾT BỊ THEO DÕI`, `CẢNH BÁO ĐÃ TẢI`, `ĐIỂM GIA TỐC x / 20`) và các khối chức năng bên dưới. CSS responsive thu gọn bố cục ở ngưỡng **900 px** và **600 px**.
- `components/DeviceCard.jsx`: Hiển thị trạng thái thiết bị (`ONLINE` / `OFFLINE` từ REST API), mức pin (ghi chú rõ có thể là giá trị mặc định cho tới khi firmware đo pin thực), địa chỉ MAC, thời điểm `last_seen` và thời điểm đọc API. Trạng thái Socket.io chỉ phản ánh kết nối tới backend, **không** dùng thay cho trạng thái thiết bị.
- `components/TelemetryChartCard.jsx` & `components/RealtimeChart.jsx`: Biểu đồ gia tốc thời gian thực Recharts hiển thị cửa sổ tối đa **20 điểm** gần nhất với 4 đường chính: `ax` (`#ff675b` – đỏ), `ay` (`#54ec9d` – xanh lá), `az` (`#548cff` – xanh dương), `SVM` (`#f8cf55` – vàng). Khi thiết bị báo kèm dữ liệu cực trị (migration 005), biểu đồ vẽ thêm đường **Đỉnh SVM** (`svm_max`, màu `#f896d2` – hồng) và đường bậc thang **Ngưỡng va chạm** (`impact_g`, nét đứt trắng; mặc định tham chiếu `2,80 g` nếu bo chưa báo).
- `components/AlertHistoryTable.jsx`: Bảng **Cảnh báo trong ngày** nạp từ `GET /api/events` (giờ Việt Nam) kết hợp cảnh báo realtime trong phiên, phân biệt rõ nguồn (`Vòng tay` / `Mô phỏng` / `Chưa xác định`) và nhãn **Gửi bù** (`is_synced`). Cảnh báo gửi bù chưa xử lý có nút **Đánh dấu đã xử lý** trực tiếp trên dòng.
- `components/EmergencyModal.jsx`: Hộp thoại cảnh báo toàn màn hình (`<dialog>`) khi có cảnh báo tức thời chưa xử lý (`!is_resolved && !is_synced`), hỗ trợ âm báo qua Web Audio API (có nút **Bật âm báo** / **Tắt âm báo** khi trình duyệt chặn autoplay), nút gọi người hỗ trợ theo `VITE_CONTACT_PHONE` (chỉ hiển thị với cảnh báo phần cứng), và chỉ đóng sau khi `POST /api/events/:id/resolve` xác nhận `is_resolved === true`.
- `components/DeviceControls.jsx` & `components/DeviceSettingsModal.jsx`: Gửi lệnh `FIND_DEVICE` và `CONFIG_THRESHOLD` (4 ngưỡng: `impact_g` `1,5–7,5 g`, `free_fall_g` `0,1–1 g`, `posture_deg` `15–90°`, `inactivity_ms` `1000–10000 ms`), hiển thị bảng lịch sử lệnh từ backend với đủ 6 trạng thái (`PENDING`, `SENT`, `ACKED`, `REJECTED`, `TIMEOUT`, `FAILED`). Modal cài đặt gọi `waitForCommand()` để theo dõi đúng `command_id` và chỉ báo thành công khi thiết bị trả `ACKED`.
- `components/VirtualSimulator.jsx`: Phòng mô phỏng độc lập sinh 30 mẫu tổng hợp (chu kỳ 200 ms) cho 4 kịch bản (`Đi bộ`, `Ngã về sau`, `Ngã về trước`, `Vỗ tay / vung tay`) và chế độ **Giả lập mất Wi-Fi và đệm dữ liệu** (đệm tối đa 10 lượt trong RAM). Khi gửi lên backend, simulator gọi `POST /api/simulator/runs` (chỉ xóa lượt đệm khi nhận `status: 'STORED'` khớp `run_id`) và với kịch bản ngã sẽ gửi thêm `POST /api/simulator/alerts` (`source: 'simulator'`) để chạy thử toàn luồng cảnh báo (modal, Telegram, email).
- `components/EvaluationPanel.jsx`: Bảng **Nhật ký 50 ca đánh giá** (25 ca ngã, 25 ADL) lưu bản nháp vào `localStorage`, hỗ trợ nhập/xuất JSON (validate đúng 50 dòng, dung lượng tối đa 1 MB) và tự tính Confusion Matrix, Recall, Specificity, tỷ lệ báo giả, Accuracy theo bộ lọc nghiêm ngặt.
- `components/LatencyPanel.jsx`: Ghi nhận mốc **C** (thời điểm modal cảnh báo realtime hiển thị sau 2 khung hình `requestAnimationFrame` trên tab đang mở, loại bỏ alert khôi phục từ REST) và xuất file `dashboard-C.jsonl` kèm `offset_ms` / `uncertainty_ms` tùy chọn nếu đã đo lệch đồng hồ.

### 5.2. Hợp đồng Socket.io và đồng bộ REST API

Hook `useSocket(deviceId)` (`frontend/src/hooks/useSocket.js`) kết nối tới `VITE_BACKEND_URL` (mặc định `http://localhost:5000`, `VITE_DEVICE_ID` mặc định `esp32_001`) và đồng bộ dữ liệu theo cơ chế hai lớp:

1. **Realtime qua Socket.io:**
   - Sau mỗi sự kiện `connect`, client phát `emitWithAck('device:join', deviceId)` (chuỗi `deviceId`, timeout 5 giây). Chỉ khi server phản hồi `{ ok: true }`, giao diện mới chuyển sang **Realtime đã kết nối** và kích hoạt nạp lại REST.
   - Nhận `TELEMETRY_UPDATE`: lọc đúng `device_id`, kiểm tra `ax`, `ay`, `az`, `svm` đều là số hữu hạn qua `validPoint()`, gom theo `requestAnimationFrame` (tối đa 20 mẫu gần nhất) trước khi cập nhật React state.
   - Nhận `EMERGENCY_FALL_DETECTED`: lọc đúng `device_id` và `event_id` hợp lệ, gắn cờ `delivery: 'live'` để phục vụ đo mốc **C**.
2. **Phục hồi & chống mất gói qua REST API:**
   - Khi mở trang, sau khi join room thành công, khi nhấn **Làm mới dữ liệu**, hoặc định kỳ **5 giây/lần** (chỉ khi tab đang hiển thị), frontend gọi song song qua `Promise.allSettled`:
     - `GET /api/devices` (trạng thái `ONLINE/OFFLINE`, pin, MAC, `last_seen`).
     - `GET /api/events` (lịch sử cảnh báo trong ngày từ PostgreSQL).
     - `GET /api/devices/:id/commands` (trạng thái downlink và ACK từ bo).
     - `GET /api/devices/:id/telemetry` (khôi phục cửa sổ gia tốc gần nhất khi mở trang/reconnect hoặc sau khi mất kết nối).
   - Hàm `mergeSamples()` và `mergeAlerts()` trong `lib/dashboardData.js` khử trùng dữ liệu, không để bản đọc cũ ghi đè mẫu realtime và giữ nguyên cờ `is_resolved` / `delivery: 'live'`.
3. **Lệnh điều khiển và xác nhận xử lý:**
   - `POST /api/devices/:id/command`: đọc envelope HTTP `202` `{ data: { command_id, status, ... } }`; `waitForCommand()` hỏi lại danh sách lệnh mỗi 1 giây cho tới trạng thái cuối (`ACKED`, `REJECTED`, `FAILED`, `TIMEOUT`) hoặc tối đa 65 giây.
   - `POST /api/events/:id/resolve`: kiểm tra `id` là số nguyên dương và đối chiếu phản hồi `{ data: { id, is_resolved: true } }`.
4. **Tích hợp phía backend trên `main`:** Backend đã hoàn thiện Socket.io (`device:join`, `TELEMETRY_UPDATE`, `EMERGENCY_FALL_DETECTED`), REST API, xử lý `sync` từ hàng đợi LittleFS, `POST /api/simulator/runs`, `POST /api/simulator/alerts` (đã validate `device_id` và trả `503` khi ingest không sẵn sàng ở PR #29), và gửi **Telegram + Gmail thật** (PR #30).

### 5.3. Luồng xử lý cảnh báo trên giao diện

- Hàm `nextEmergency(alerts)` chỉ chọn cảnh báo có `!is_resolved && !is_synced` để mở `EmergencyModal`. Các cảnh báo gửi bù sau khi thiết bị kết nối lại được đưa vào bảng **Cảnh báo trong ngày** kèm nhãn `Gửi bù`, tránh bật modal khẩn cấp giả khi chỉ đang đồng bộ lịch sử.
- Nếu người dùng bấm **Đã hỗ trợ an toàn** trên Telegram hoặc xử lý trên phiên trình duyệt khác, lần đồng bộ REST kế tiếp (tối đa 5 giây) cập nhật `is_resolved: true` và đóng modal tương ứng.
- Mọi cảnh báo có `source: 'simulator'` đều hiển thị dòng chữ rõ ràng *"Cảnh báo mô phỏng dùng để kiểm tra hệ thống."* và không hiển thị số điện thoại hỗ trợ khẩn cấp.

---

## Chương 6. Phương pháp đánh giá, kết quả hiện có và giới hạn

### 6.1. Thiết kế bộ 50 ca đánh giá

Kế hoạch tại [TEST_CASES_50_FALLS.md](../TEST_CASES_50_FALLS.md), [TEST_CASES_50_FALLS.xlsx](TEST_CASES_50_FALLS.xlsx) và `EvaluationPanel` gồm **50 ca cân bằng**:

- **25 ca ngã có kiểm soát:** Ngã về trước (5), ngã về sau (5), ngã bên trái (3), ngã bên phải (3), ngã từ ghế (3), ngã chậm không có pha rơi tự do (3), ngã có tay chống (3).
- **25 ca hoạt động thường ngày (ADL):** Đi bộ (5), ngồi đứng (5), vỗ tay (5), vung tay (5), nằm xuống nhanh (5).

Khi thu thập thực nghiệm cần tách dữ liệu hiệu chỉnh (`calibration`) khỏi dữ liệu đánh giá (`evaluation`), ghi rõ vị trí đeo, độ chặt dây, phiên bản firmware, dải đo/ngưỡng cảm biến và đường dẫn raw log. **Không** thử ngã trên người cao tuổi và **không** trộn dữ liệu `simulator` vào KPI phần cứng.

### 6.2. Quy tắc ghi nhận và công thức tính chỉ số

- Đánh giá thuật toán tại thiết bị **trước** bước người dùng bấm nút hủy. Việc bấm hủy không biến báo giả của thuật toán thành `TN`.
- Điều kiện để một dòng được tính vào KPI tự động trong `evaluation.js` và file Excel: `split === 'evaluation'`, `source === 'hardware'`, `detected` là `yes`/`no`, `truth` là `fall`/`adl`, và `raw_log` khác rỗng.
- Định nghĩa và công thức:
  - `TP`: ca ngã được thuật toán phát hiện (`yes`); `FN`: ca ngã bị bỏ sót (`no`).
  - `FP`: hoạt động thường ngày bị báo ngã (`yes`); `TN`: hoạt động thường ngày không báo ngã (`no`).
  - $\text{Recall} = \frac{TP}{TP + FN}$, $\text{Specificity} = \frac{TN}{TN + FP}$, $\text{FPR (tỷ lệ báo giả)} = \frac{FP}{FP + TN}$, $\text{Accuracy} = \frac{TP + TN}{TP + FN + FP + TN}$.
  - Khi mẫu số bằng 0, giao diện hiển thị **"Chưa có dữ liệu"** (file Excel hiển thị `Not measured`).

### 6.3. Kết quả kiểm thử đã có bằng chứng (trên `main` `a1434ae`)

**1. Kiểm thử tự động và build frontend (chạy ngày 24/12/2026 trên Node.js v24.16.0):**
- `node --test frontend/test/*.test.js`: **11/11 test đạt** (`158,6 ms`), bao phủ:
  - `command-contract.test.js` (3 test): unwrap HTTP `202` envelope `{ data }`, từ chối phản hồi phẳng/rỗng/sai kiểu, và đối chiếu ACK theo đúng `command_id`.
  - `dashboard-data.test.js` (4 test): merge cảnh báo không mở lại sự kiện đã xử lý, sắp xếp & khử trùng mẫu telemetry, giữ cảnh báo gửi bù/đã xử lý trong lịch sử mà không bật modal, và giữ cờ `delivery: 'live'` khi nạp lại REST.
  - `workflows.test.js` (4 test): cấu trúc 50 ca cân bằng chưa đo, công thức & bộ lọc KPI, đặc trưng chuỗi mô phỏng ngã vs. vỗ tay, và xử lý lỗi gửi lệnh.
- `npm run build` (Vite 5.4.21): **thành công** trong `4,89 s` (`index.html` `0,44 kB`, CSS `9,97 kB` / gzip `3,07 kB`, JS `617,98 kB` / gzip `180,55 kB`; cảnh báo chunk > 500 kB).

**2. Kiểm tra responsive bằng Chrome headless (ngày 24/12/2026):**
- Độ tràn ngang (`scrollWidth - clientWidth`):
  - Desktop **1440×900**: **`0 px`** (không tràn ngang).
  - Tablet **768×1024**: **`0 px`** (không tràn ngang).
  - Mobile **375×812**: **`34 px`** (có tràn ngang nhẹ — đã ghi nhận vào [NHAT_KY_LOI_FRONTEND.md](NHAT_KY_LOI_FRONTEND.md) mục `FE-BUG-07` để chỉnh lại `min-width`/padding ở ngưỡng ≤600 px).
- Kiểm chứng trực quan các màn hình chính (chi tiết và chú thích tại [DEMO_SCRIPT.md](DEMO_SCRIPT.md)): tổng quan giao diện, phòng mô phỏng chạy kịch bản *Ngã về sau*, hộp thoại cài đặt 4 ngưỡng, bảng 50 ca đánh giá, công cụ xuất mốc độ trễ C, và hộp thoại cảnh báo khẩn cấp (với dữ liệu mô phỏng gắn nhãn rõ).

**3. Kết quả tích hợp toàn hệ thống trích từ biên bản trong repo:**
- **Prototype phần cứng ESP8266 + MPU6515 ([FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md), 23/12/2026):** Bo kết nối MQTT/TLS 1.2, hiển thị `ONLINE` và biểu đồ gia tốc trực tiếp trên dashboard; LittleFS giữ 1 cảnh báo qua reset và gửi bù vào PostgreSQL (`is_synced=true`, `svm_peak=3,053 g`); bo ACK `CONFIG_THRESHOLD` (3,0 g rồi khôi phục 2,8 g), `FIND_DEVICE` và `CANCEL_ALARM`. Lấy mẫu đạt ~**49,76 Hz** (8.941 mẫu / 179,7 s), hủy báo thử bằng nút D7 sau **1,66 s**. Ảnh thật: [dashboard-hardware-2026-12-23.png](dashboard-hardware-2026-12-23.png).
- **Backend & thông báo ([VALIDATION.md](../VALIDATION.md), 23/12/2026):** **126/126** test backend, **23/23** test tích hợp PostgreSQL. Lượt gửi thật alert mô phỏng (`demo:device -- --fall --seconds 4`) lưu & phát Socket.io trong **`48,1 ms`**, gửi thành công **1 tin Telegram** (2 nút xử lý) và **1 email Gmail**, bấm nút **Đã hỗ trợ an toàn** cập nhật `is_resolved: true` trong CSDL.
- **Hạ tầng ([INFRA_TEST_REPORT.md](../INFRA_TEST_REPORT.md)):** Thử tải **50 thiết bị** gửi heartbeat qua TLS (Mosquitto `0,02–0,03%` CPU / `5,223 MiB` RAM; PostgreSQL `0,04–0,20%` CPU / `88,05–88,96 MiB` RAM), gửi bù **10/10 sự kiện** nhận 20 ACK `STORED`, LWT đóng socket đột ngột **29,3–32,6 ms**, timeout heartbeat giả lập **13,835 s** (lượt 24/11 là **19,706 s**, vượt ngưỡng mục tiêu 15 s).

### 6.4. Giới hạn và việc cần hoàn tất

- **Chưa có số liệu thực nghiệm cho các KPI cốt lõi:** Bộ **50 ca ngã & ADL có nhãn** (TP/FN/FP/TN, Recall, Specificity, FPR), **đo dòng/runtime pin 24 giờ** trên bo cấp pin, và **đo độ trễ toàn tuyến A0/A1 → C** (≥30 lượt online có đồng bộ đồng hồ) đều đang chờ dữ liệu đo thật. Không dùng số liệu simulator để điền vào các KPI này.
- **Kịch bản bất lợi phần cứng chưa đủ:** Chưa đo đủ 10 lần timeout heartbeat / mất Wi-Fi trên bo thật, chưa thử hàng đợi đầy và cắt nguồn đột ngột khi ghi LittleFS, chưa kiểm tra giảm nhiễu/mất mẫu I²C khi bật còi.
- **Frontend:** Chưa tách bundle JS (>500 kB), chưa đo framerate 60 fps thực tế, chưa có xác thực người dùng (chỉ nên chạy mạng nội bộ khi demo).
- **Truyền thông bàn giao:** Chưa quay video demo hệ thống thật (`demo_video.mp4`); kịch bản và ảnh minh họa chi tiết xem [DEMO_SCRIPT.md](DEMO_SCRIPT.md).
- **Hướng phát triển tiếp theo:** Triển khai đo điện áp pin thực tế trên firmware, phân quyền đăng nhập JWT cho dashboard, mô hình TinyML phân biệt ngã/ADL và định vị GPS ngoài trời (chưa triển khai).

---

*Nguồn nội bộ đối chiếu:* `frontend/src/`, `frontend/test/`, `docs/delivery/FINAL_HARDWARE_VALIDATION.md`, `docs/delivery/NHAT_KY_LOI_FRONTEND.md`, `docs/VALIDATION.md`, `docs/INFRA_TEST_REPORT.md`, `docs/TEST_CASES_50_FALLS.md`, `docs/BATTERY_BENCHMARK_REPORT.md`.
