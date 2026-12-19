-- [SP3-BE-02] Phụ trách: Nguyễn Hữu Chính. Review CSDL: Trần Đình Nam.
-- Lệnh downlink qua MQTT: command_id do backend tạo, vòng đời PENDING → SENT → ACKED / REJECTED,
-- hoặc FAILED (không publish được) / TIMEOUT (quá expires_at chưa có command_ack).
-- Idempotent: chạy lại nhiều lần không lỗi. Mọi TIMESTAMP lưu theo UTC.
-- Áp dụng cho volume đã có dữ liệu; database mới đã có các cột này trong schema.sql.

ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS command_id VARCHAR(64);
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS status VARCHAR(16);
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP;
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP;
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS acked_at TIMESTAMP;
ALTER TABLE command_logs ADD COLUMN IF NOT EXISTS reason VARCHAR(64);

-- Bản ghi cũ có command_id NULL: UNIQUE cho phép nhiều NULL nên không xung đột.
CREATE UNIQUE INDEX IF NOT EXISTS command_logs_command_id_uq ON command_logs (command_id);
-- Lịch sử lệnh theo thiết bị, mới → cũ.
CREATE INDEX IF NOT EXISTS command_logs_device_created_idx ON command_logs (device_id, created_at DESC);
