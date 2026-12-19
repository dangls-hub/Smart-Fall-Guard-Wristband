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
