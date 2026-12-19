# Công cụ đo độ trễ — SP4-BE-01 (chuẩn bị)

Phụ trách: Nguyễn Hữu Chính. Tài liệu này mô tả **cách thu log** ở từng mốc của [LATENCY_TEST_PLAN.md](LATENCY_TEST_PLAN.md) và **cách tính kết quả** bằng `backend/scripts/latency_report.js`. **Chưa có lần đo thật nào**: phần cứng và dashboard chưa sẵn sàng, `LATENCY_TEST_RESULTS.xlsx` vẫn để trống.

## Định dạng log chung

Mỗi mốc là **một dòng JSON** (JSONL). Script đọc cả dòng JSON thuần lẫn dòng log console có tiền tố `[Latency] {...}`; các dòng khác bị bỏ qua.

```json
{"src":"device","point":"A1","event_id":"4b5494d2-...","device_id":"esp32_001","source":"hardware","boot_id":"boot-001","t_ms":1766052018520,"mono_ms":28500}
```

| Trường | Bắt buộc | Ý nghĩa |
|---|---|---|
| `point` | Có | `A0`, `A1` (thiết bị), `B`, `D`, `B_emit` (backend), `C` (dashboard) |
| `event_id` | Có | Đúng `event_id` trong payload MQTT `alert`; dùng để ghép các mốc |
| `t_ms` | Một trong hai | Epoch ms (UTC) theo đồng hồ thực của máy ghi mốc. Chỉ có ý nghĩa giữa hai máy khi đồng hồ đã đồng bộ |
| `mono_ms` | Một trong hai | Đồng hồ đơn điệu của cùng máy (`millis()` trên ESP, `performance.now()` trên Node/trình duyệt). Chỉ dùng để trừ giữa hai mốc **cùng máy, cùng `boot_id`** |
| `device_id`, `source`, `boot_id`, `src` | Không | `source` là `hardware`/`simulator`; `--source hardware` lọc KPI phần cứng |

Đồng hồ mỗi máy ghi thêm một dòng `clock` (đo ngay trước và sau buổi đo):

```json
{"kind":"clock","src":"device","offset_ms":20,"uncertainty_ms":10,"method":"NTP pool.ntp.org, trung bình 5 lần"}
```

- `src` là `device`, `backend` hoặc `dashboard`; thêm `device_id` nếu có nhiều vòng tay.
- `offset_ms` = đồng hồ máy − đồng hồ tham chiếu. Script tính giờ tham chiếu = `t_ms − offset_ms`.
- `uncertainty_ms` là sai số của phép đo offset. Sai số của một khoảng qua hai máy = tổng hai sai số; thiếu thì báo "chưa biết".

**Không trừ uptime ESP với timestamp server/browser.** Script không bao giờ lấy `mono_ms` của máy này trừ cho máy khác. Mốc chỉ có `mono_ms` (thiết bị chưa đồng bộ giờ) thì A1→B, A1→C, A0→C để trống; khi đó phải dùng phương pháp quay video trong kế hoạch đo.

## Mốc A0/A1 — firmware (Tiến)

Đề xuất in ra Serial (115200 baud) đúng một dòng mỗi mốc, sau khi đã có `event_id`:

```
[Latency] {"src":"device","point":"A1","event_id":"<uuid>","device_id":"esp32_001","source":"hardware","boot_id":"<boot_id>","t_ms":<epoch ms sau NTP>,"mono_ms":<millis()>}
```

- A0: lúc phát hiện va chạm; A1: lúc chuyển `CONFIRMED_FALL` (sau bất động và 15 giây chờ hủy). Nếu `event_id` chỉ sinh ở A1, in A0 cùng lúc với A1 kèm `t_ms`/`mono_ms` đã lưu lúc va chạm.
- `t_ms` chỉ ghi khi đã đồng bộ NTP; chưa đồng bộ thì bỏ trường này, giữ `mono_ms`.
- Lưu Serial Monitor ra tệp (ví dụ `device.jsonl`). Thêm dòng `clock` của thiết bị nếu đo được offset.

## Mốc B — backend (Chính)

Bật bằng biến môi trường, mặc định tắt (không đổi hành vi khi tắt):

```powershell
$env:LATENCY_LOG = "1"
$env:LATENCY_LOG_FILE = "D:\latency\backend.jsonl"   # tùy chọn; bỏ trống thì in ra console
npm start
```

| Mốc | Thời điểm | Ghi chú |
|---|---|---|
| `B` | Backend nhận gói MQTT `alert` hợp lệ | `t_ms` trùng `fall_events.received_at`. Retry/gửi lại cùng `event_id` ghi thêm dòng B; report dùng dòng sớm nhất |
| `D` | Câu lệnh ghi CSDL trả về | `duplicate: true` khi trùng `event_id` |
| `B_emit` | Ngay sau khi phát Socket.io `EMERGENCY_FALL_DETECTED` | Không có khi trùng |

Gói retained hoặc payload sai không ghi mốc. Code: [`backend/services/latencyLog.js`](../backend/services/latencyLog.js), gọi từ `alertIngest.js`. Đo offset đồng hồ máy chạy backend (ví dụ `w32tm /stripchart /computer:pool.ntp.org /samples:5 /dataonly` trên Windows) rồi thêm dòng `{"kind":"clock","src":"backend",...}` vào cuối tệp.

## Mốc C — dashboard (Đăng)

Mốc C là lúc **modal cảnh báo đã hiển thị**, không phải lúc nhận gói socket. Đề xuất cho dashboard (chưa có trong `frontend/`):

```js
const latencyMarks = [];
socket.on('EMERGENCY_FALL_DETECTED', event => {
    showFallModal(event); // hàm hiển thị modal hiện có
    // Hai lần requestAnimationFrame: trình duyệt đã vẽ khung hình chứa modal.
    requestAnimationFrame(() => requestAnimationFrame(() => {
        latencyMarks.push({ src: 'dashboard', point: 'C', event_id: event.event_id,
            device_id: event.device_id, source: event.source, t_ms: Date.now() });
    }));
});
// Sau buổi đo, chạy trong DevTools console và lưu kết quả thành dashboard.jsonl:
// copy(latencyMarks.map(m => JSON.stringify(m)).join('\n'))
```

Ghi kèm offset đồng hồ của máy chạy trình duyệt. Nếu trình duyệt và backend chạy cùng một máy thì hai mốc B và C dùng chung đồng hồ, khi đó dòng `clock` của `dashboard` có thể chép từ `backend`.

## Chạy báo cáo

```powershell
cd backend
npm run latency:report -- D:\latency\device.jsonl D:\latency\backend.jsonl D:\latency\dashboard.jsonl `
    --source hardware --csv D:\latency\events.csv --summary-csv D:\latency\summary.csv
```

Kết quả gồm bảng n / mean / p50 / p95 / max (ms) cho:

| Khoảng | Đồng hồ dùng | Ghi chú |
|---|---|---|
| A1→B | thiết bị → backend | Mạng + broker |
| B→C | backend → trình duyệt | Ghi CSDL, socket, render |
| A1→C | thiết bị → trình duyệt | **KPI chính, mục tiêu ≤ 2000 ms**; cột "Vượt mục tiêu" đếm số lần > 2000 ms |
| A0→C | thiết bị → trình duyệt | Tổng độ trễ người dùng thấy; gồm ≥ 3 s bất động + 15 s chờ hủy, không áp mục tiêu 2 s |
| A0→A1 | `mono_ms` thiết bị | Thời gian xác nhận trong firmware |
| B→B_emit | `mono_ms` backend | Xử lý nội bộ backend |

p50/p95 tính theo **nearest-rank** (giá trị mẫu thật, không nội suy). Script còn liệt kê:

- sự kiện thiếu mốc A0/A1/B/C;
- mốc ghi nhiều lần (retry);
- khoảng âm, tức đồng hồ lệch lớn hơn độ trễ thật;
- máy chưa có dòng `clock`;
- việc trộn `hardware`/`simulator`;
- dòng log sai định dạng.

`events.csv` (từng lần thử) và `summary.csv` (thống kê) dùng dấu phẩy, mở bằng Excel rồi dán vào `LATENCY_TEST_RESULTS.xlsx`. Nếu Excel dùng dấu `;` làm phân cách, dùng Data → From Text/CSV và chọn dấu phẩy.

Quy tắc khi ghi kết quả thật, theo kế hoạch đo:

- Đo **ít nhất 30 lần online**, `source = hardware`.
- Tách riêng các ca gửi bù offline (`sync` chưa được backend xử lý).
- Ghi commit, cấu hình mạng và giữ lại log thô.
- Ghi số lần timeout hoặc mất cảnh báo, tức các sự kiện thiếu C.

## Thử công cụ với dữ liệu tổng hợp

`backend/test/fixtures/latency/` chứa log **tổng hợp (synthetic)** chỉ để kiểm thử; script in dòng `CẢNH BÁO: dữ liệu TỔNG HỢP` khi gặp chúng. Không chép số liệu này vào báo cáo.

```powershell
cd backend
npm run latency:report -- test/fixtures/latency/device_A.synthetic.jsonl test/fixtures/latency/backend_B.synthetic.log test/fixtures/latency/dashboard_C.synthetic.jsonl
```

Kiểm thử: `test/latencyLog.test.js` (mốc B) và `test/latencyReport.test.js` (ghép, thống kê, CSV), chạy trong `npm test`.
