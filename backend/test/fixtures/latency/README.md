# Dữ liệu latency TỔNG HỢP (synthetic)

Ba tệp trong thư mục này là **dữ liệu bịa để kiểm thử** `backend/scripts/latency_report.js` (`test/latencyReport.test.js`). Đây **không phải kết quả đo**; không chép số liệu này vào `docs/LATENCY_TEST_RESULTS.xlsx` hay báo cáo.

- `device_A.synthetic.jsonl`: mốc A0/A1 của firmware, có bản ghi `clock` (offset 20 ms, sai số 10 ms).
- `backend_B.synthetic.log`: log console backend với `LATENCY_LOG=1` (dòng `[Latency] {...}` lẫn log khác), có B gửi lại (retry) và một dòng hỏng.
- `dashboard_C.synthetic.jsonl`: mốc C của dashboard, cố ý không có bản ghi `clock`.

Các ca: `evt-s1`, `evt-s2` đủ mốc; `evt-s2` có B hai lần; `evt-s3` thiếu C; `evt-s4` là `simulator`, thiếu A0/A1.
