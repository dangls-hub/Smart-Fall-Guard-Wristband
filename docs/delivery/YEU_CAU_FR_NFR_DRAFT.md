# Bảng yêu cầu chức năng và phi chức năng — bản nháp

- **Căn cứ:** slide Chương 5 của môn học, mục 5.3.1 thành phần (1) (trang 22) và mẫu bảng ở mục 5.3.5b (trang 57): mỗi yêu cầu phải có **cách kiểm chứng khi nghiệm thu**; yêu cầu phi chức năng phải có **con số đo được** (checklist tự đánh giá, trang 79).
- **Nguồn số liệu:** cam kết KPI trong [SPIRAL_4](../spirals/SPIRAL_4_TESTING_KPIS_FINAL_DELIVERY.md), tham số trong firmware và backend, [BAO_CAO_TIEN_BO_SUNG.md](BAO_CAO_TIEN_BO_SUNG.md), kết quả trong [FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md), [SP4-HW-FALL-2026-12-24.log](../evidence/SP4-HW-FALL-2026-12-24.log), [INFRA_TEST_REPORT.md](../INFRA_TEST_REPORT.md) và [VALIDATION.md](../VALIDATION.md).
- **Trạng thái:** Đối chiếu theo `main` `4852ee5` ngày 24/12/2026, đồng bộ với 6 FR / 6 NFR nguồn KPI `SPIRAL_4` trong [BAO_CAO_TIEN_BO_SUNG.md](BAO_CAO_TIEN_BO_SUNG.md), số liệu thử ngã thật không dây của Tiến và kết quả tải hạ tầng của Nam. Cột "Kết quả hiện tại" dùng lại cho chương kiểm thử; cập nhật khi có số đo mới.
- **Lưu ý sơ đồ chân:** Thiết kế mạch Rev B dùng `SDA D2 / SCL D1 / Còi D5 / Nút D6 / LED D7`, còn prototype bo thật nạp qua `board_pins.h` đấu `SDA D5 / SCL D6 / Nút D7 / Còi D0 / LED D4` ([FINAL_HARDWARE_VALIDATION.md](FINAL_HARDWARE_VALIDATION.md)).

**Người dùng:** người đeo vòng tay (người có nguy cơ ngã và khó tự gọi trợ giúp, ví dụ người cao tuổi ở nhà một mình) và người thân hoặc người chăm sóc (nhận cảnh báo, theo dõi trên dashboard). Tiến chốt lại cách mô tả này cho khớp Chương 1.

## 1. Yêu cầu chức năng

| Mã | Yêu cầu | Cách kiểm chứng khi nghiệm thu | Kết quả hiện tại |
|---|---|---|---|
| FR-01 | Vòng tay tự phát hiện ngã theo chuỗi: rơi tự do → va chạm → đổi tư thế → nằm yên. Ngưỡng mặc định 0,5 g / 2,8 g / 45° / 3 giây | Thả thử vòng tay trên đệm theo kịch bản 50 ca, đối chiếu log `[FALL]` với nhãn từng ca | Test native của firmware đạt; **9/9 ca ngã thật** trên vòng tay chạy pin không dây ngày 24/12/2026 (`svm_peak` `3,990–7,631 g`, 8 online + 1 gửi bù offline, [SP4-HW-FALL-2026-12-24.log](../evidence/SP4-HW-FALL-2026-12-24.log)). **Chưa có đủ bộ 50 ca cân bằng gồm 25 ca ADL có nhãn** |
| FR-02 | Khi phát hiện ngã, còi và LED báo tại chỗ trong 15 giây; người đeo bấm nút để hủy nếu báo nhầm, hết 15 giây mới gửi cảnh báo | Kích hoạt báo động, bấm nút hủy trong 15 giây và để quá 15 giây, kiểm tra log và việc có gửi cảnh báo hay không | Lượt `test alarm` USB ngày 23/12/2026: còi, LED hoạt động, hủy tại chỗ sau 1,66 giây. Ca #10 ngày 24/12/2026: bấm nút hủy trực tiếp trên vòng tay chạy pin khi đang báo động → không phát sinh `FALL_CONFIRMED` lên MQTT/PostgreSQL. Test native bao phủ hai nhánh hủy và xác nhận |
| FR-03 | Gửi cảnh báo ngã tới máy chủ; máy chủ lưu và xác nhận lại cho thiết bị (`event_ack STORED`) | Gửi cảnh báo, kiểm tra CSDL có đúng một dòng và thiết bị nhận ACK | Đạt trên bo thật và stack của dự án: 9/9 sự kiện `FALL_CONFIRMED` thật trên bo không dây ngày 24/12/2026 lưu đủ vào PostgreSQL, backend xử lý **3,4–6,2 ms (TB 4,49 ms)** |
| FR-04 | Mất mạng thì lưu cảnh báo vào bộ nhớ flash và gửi bù khi có mạng lại; dashboard đánh dấu là cảnh báo gửi bù | Tạo cảnh báo khi tắt Wi-Fi hoặc broker, bật lại, kiểm tra CSDL `is_synced = true` và dashboard | Bo giữ 1 sự kiện qua các lần reset ngày 23/12/2026 (`STORED`, `is_synced = true`). Phiên 24/12/2026 dừng broker thật `fallguard-final-mqtt` trên bo chạy pin: phát hiện ngã lúc `11:50:56Z` lưu vào LittleFS, bật lại broker bo nối lại TLS 1.2 sau ~4 s và gửi bù qua `/sync` (`id=6`, `is_synced = true`, không trùng lặp) |
| FR-05 | Dashboard hiển thị theo thời gian thực: trạng thái online/offline, biểu đồ gia tốc, cửa sổ cảnh báo khẩn cấp có âm báo | Thao tác trực tiếp trên dashboard khi bo đang chạy và khi có cảnh báo | Đạt với bo thật ([ảnh](dashboard-hardware-2026-12-23.png)) và mô phỏng ([DEMO_SCRIPT.md](DEMO_SCRIPT.md)) |
| FR-06 | Gửi cảnh báo tới người thân qua Telegram và Email; tin Telegram có nút "Đã hỗ trợ an toàn" và "Báo nhầm" | Tạo một cảnh báo, kiểm tra tin Telegram, email và bấm nút | Đạt với Telegram và Gmail thật ngày 23/12/2026 |
| FR-07 | Tra cứu lịch sử cảnh báo theo ngày và đánh dấu đã xử lý từ dashboard hoặc Telegram | Tra cứu, đánh dấu một sự kiện, kiểm tra `is_resolved` trong CSDL | Đạt (REST, dashboard, nút Telegram) |
| FR-08 | Điều khiển thiết bị từ xa: tìm thiết bị (bật còi), hủy báo động, cấu hình ngưỡng; thiết bị xác nhận đã thực hiện | Gửi từng lệnh từ dashboard, kiểm tra hành vi trên bo và trạng thái `ACKED` | Phiên 23/12/2026: bo xác nhận `CONFIG_THRESHOLD` 3,0 g, `FIND_DEVICE`, `CANCEL_ALARM` và khôi phục 2,8 g. Phiên chạy pin không dây 24/12/2026: `FIND_DEVICE`, `CONFIG_THRESHOLD` → `APPLIED` |
| FR-09 | Phát hiện thiết bị mất kết nối và báo trạng thái offline | Giữ nút reset hoặc tắt nguồn bo, kiểm tra trạng thái trên API và dashboard | Giữ reset: chuyển `OFFLINE`; nhả reset: về `ONLINE` |
| FR-10 | Mô phỏng ngã trên dashboard để demo và kiểm thử, tách riêng khỏi dữ liệu phần cứng | Chạy kịch bản mô phỏng, kiểm tra dữ liệu có `source = simulator` và không tính vào KPI | Đạt |

## 2. Yêu cầu phi chức năng

| Mã | Yêu cầu (con số đo được) | Cách kiểm chứng khi nghiệm thu | Kết quả hiện tại |
|---|---|---|---|
| NFR-01 | Độ nhạy phát hiện ngã ≥ 90% | 50 ca có nhãn trong `TEST_CASES_50_FALLS.xlsx`: số ca ngã được phát hiện / tổng số ca ngã | **Chưa đo đủ 50 ca có nhãn** (đã có 9 ca ngã thật + 1 ca hủy tại chỗ ngày 24/12/2026 trên bo chạy pin) |
| NFR-02 | Tỷ lệ báo giả < 10% trên hoạt động sinh hoạt thường (đi, ngồi xuống, nằm, giơ tay) | Cùng bộ 50 ca: số lần báo nhầm / tổng số ca sinh hoạt | **Chưa đo đủ 50 ca có nhãn** (còn thiếu 25 ca ADL có nhãn để tính tỷ lệ báo giả) |
| NFR-03 | Backend xử lý một cảnh báo (nhận → lưu CSDL → phát lên dashboard) < 100 ms | Log thời gian xử lý của backend, 30 lần liên tiếp | **Đạt:** **3,4–6,2 ms (trung bình 4,49 ms)** trên 9 sự kiện thật từ `esp8266_tien_01` (24/12/2026); 48,1 ms khi bật Telegram + Gmail thật (23/12/2026); ~4 ms loopback |
| NFR-04 | Cảnh báo hiện trên dashboard ≤ 2,0 giây sau khi thiết bị xác nhận ngã (khớp `NFR-01` của Tiến / KPI `SPIRAL_4`) | Đo theo mốc A1 → C với công cụ `LATENCY_LOG` / `latency:report`, hoặc bấm giờ khi quay demo | **Không đo đầu-cuối (A1 → C)** trong phạm vi đồ án (quyết định của nhóm); công cụ đã sẵn sàng. Khoảng quan sát `occurred_at → received_at` của 8 ca online ngày 24/12/2026 là `20,97–23,80 s` (đã gồm 3 s bất động + 15 s cửa sổ hủy) |
| NFR-05 | Lấy mẫu cảm biến 50 Hz (sai lệch ≤ 1 Hz), không lỗi đọc | Đếm số mẫu trên thời gian trong log Serial | **Đạt:** phiên COM3 ngày 23/12/2026 đạt 8.941 mẫu / 179,7 giây = 49,76 Hz, 0 lỗi đọc (có 1–2 lần tràn FIFO lúc khởi động và kết nối mạng); phiên chạy pin 24/12/2026 ghi nhận `sample_count: 99–100` mỗi cửa sổ 2 s (≈ 50 Hz) |
| NFR-06 | Không mất cảnh báo khi mất mạng: lưu tối đa 32 sự kiện trên flash, giữ qua reset; gửi bù 10/10 sự kiện, không trùng | Tạo 10 cảnh báo khi mất mạng, bật lại, đối chiếu ID trong CSDL | Phần mềm đạt 10/10 (20 ACK `STORED`); bo đạt ca giữ qua reset ngày 23/12/2026 và ca dừng broker thật trên bo chạy pin ngày 24/12/2026 (`id=6`, `is_synced = true`). **Chưa thử đủ 10/10 trên bo** |
| NFR-07 | Không ghi trùng: thiết bị gửi lại cùng cảnh báo bao nhiêu lần thì CSDL vẫn chỉ có 1 dòng và dashboard chỉ báo 1 lần | Gửi lại cùng `event_id`, đếm dòng trong CSDL và số sự kiện Socket.io | **Đạt:** 1 dòng, 1 sự kiện, mỗi lần gửi đều được ACK (test tích hợp và Mosquitto thật) |
| NFR-08 | Phát hiện thiết bị mất kết nối ≤ 15 giây (ngưỡng quá hạn heartbeat 13 giây, chu kỳ quét 1 giây — khớp `NFR-06` trong `BAO_CAO_TIEN_BO_SUNG.md` và `INFRA_TEST_REPORT.md`) | Ngừng gửi heartbeat, đo thời gian tới khi CSDL chuyển `OFFLINE` (10 lần) | Đạt trên mô phỏng: **13,835 s** (19/12/2026) và **13,872 s** (24/12/2026, PostgreSQL `Asia/Ho_Chi_Minh`) trên TCP giả lập; LWT **22,8–26,3 ms**. **Chưa đo 10 lần rút nguồn trên bo thật** |
| NFR-09 | Cảnh báo Telegram/Email không làm chậm luồng chính: backend vẫn xử lý cảnh báo < 100 ms khi Telegram hoặc SMTP không phản hồi; thử gửi lại tối đa 3 lần | Test cho Telegram/SMTP treo, đo thời gian xử lý cảnh báo | **Đạt** (test tự động) |
| NFR-10 | Bảo mật kênh thiết bị: TLS 1.2 có xác minh CA, mỗi thiết bị một tài khoản, không truy cập được dữ liệu thiết bị khác | Thử kết nối với CA sai, mật khẩu sai, ẩn danh và ghi chéo sang topic thiết bị khác | **Đạt:** đều bị từ chối ([INFRA_TEST_REPORT.md](../INFRA_TEST_REPORT.md)); bo thật dùng TLS 1.2. Chi tiết ở [hồ sơ an toàn](AN_TOAN_THONG_TIN_DRAFT.md) |
| NFR-11 | Broker phục vụ ≥ 50 thiết bị đồng thời qua TLS | 50 thiết bị mô phỏng gửi heartbeat/telemetry, ghi CPU/RAM | **Đạt:** 50/50 online; tải telemetry liên tục 50 thiết bị TLS (~21,6 s, 500 gói) ngày 24/12/2026 ở nhịp rải đều ~25 gói/s lưu **500/500 (100%)** (Mosquitto 0,43–1,27% CPU / 12,43–13,56 MiB RAM; PostgreSQL 1,26–4,40% CPU / 105,1–108,7 MiB RAM) |
| NFR-12 | Thời gian lưu theo UTC; múi giờ Việt Nam chỉ dùng khi hiển thị và lọc theo ngày | Test ranh giới ngày trên PostgreSQL đặt múi giờ khác UTC | **Đạt** (test tích hợp) |
| NFR-13 | Dashboard dùng được trên màn hình từ 375 px, không tràn ngang | Đo `scrollWidth - clientWidth` ở 1440, 768, 375 px | Đạt ở 1440 và 768 px; **tràn 34 px ở 375 px** (FE-BUG-07) |
| NFR-14 | Pin dùng liên tục ≥ 24 giờ | Sạc đầy, chạy firmware nghiệm thu tới khi cắt áp, ghi thời gian | **Chưa đo** (bo đã chạy pin không dây trong phiên thử 10 ca ngày 24/12/2026, chưa đo dòng tiêu thụ và đường xả liên tục 24 giờ; BOM ước tính pin 300 mAh ~3–3,5 giờ khi Wi-Fi chạy liên tục) |

## 3. Tổng hợp

| Loại | Đạt | Đạt một phần / chưa đủ trên bo | Chưa đo | Không đo |
|---|---|---|---|---|
| Chức năng (10) | 9 | 1 (FR-01: đã có 9 ca ngã thật + 1 ca hủy trên bo pin, chưa đủ 50 ca có nhãn gồm 25 ca ADL) | — | — |
| Phi chức năng (14) | 7 | 3 (NFR-06, NFR-08, NFR-13) | 3 (NFR-01, 02, 14) | 1 (NFR-04) |

Việc nên làm trước khi nộp (nếu còn thời gian): bổ sung khoảng 25 ca ADL có nhãn và đo đường xả pin thực tế để hoàn thiện NFR-01, NFR-02 và NFR-14.
