# Kịch bản video demo 3 đến 5 phút

| Thời gian | Cảnh quay | Bằng chứng cần có |
|---|---|---|
| 0:00–0:30 | Giới thiệu bo ESP8266, MPU6050 và dashboard | Quay đúng phần cứng đang dùng |
| 0:30–1:15 | Dashboard và biểu đồ realtime | Chỉ gọi realtime thật khi có telemetry backend |
| 1:15–2:00 | Simulator đi bộ, ngã và vỗ tay | Gắn nhãn dữ liệu tổng hợp, không dùng làm KPI |
| 2:00–2:45 | Cảnh báo, âm báo, hỗ trợ | Chờ Socket.io và API resolve thật; không dựng trạng thái thành công |
| 2:45–3:30 | Tìm vòng tay và cấu hình ngưỡng | Quay command_id, ACK và còi trên thiết bị |
| 3:30–4:15 | Mất mạng và đồng bộ lại | Phân biệt queue RAM mô phỏng và queue firmware thật |
| 4:15–4:45 | Bảng kết quả và giới hạn | Chỉ hiển thị số đo có raw log; mục chưa đo ghi rõ |

Hiện có thể quay riêng phần giao diện/simulator. Video nghiệm thu phải chờ các phần backend và firmware còn thiếu. Không có demo_video.mp4 trong lượt bàn giao này.

## Cảnh quay hạ tầng

Quay terminal và dashboard cùng lúc. Đầu cảnh ghi phiên bản firmware, Device ID và giờ máy chủ. Trong ca rút nguồn, giữ đồng hồ trong khung hình và ghi thời điểm PostgreSQL hoặc dashboard chuyển OFFLINE. Thực hiện 10 lần và ghi riêng kết quả LWT với timeout heartbeat. Trong ca mất Wi-Fi 5 phút, quay log sự kiện đã ghi vào flash. Sau khi nối lại, quay ACK `STORED` và truy vấn cho thấy 10 ID duy nhất cùng cờ `is_synced`. Nếu quay với MQTT client giả lập, chèn nhãn “Mô phỏng hạ tầng” kèm điều kiện kết nối loopback.
