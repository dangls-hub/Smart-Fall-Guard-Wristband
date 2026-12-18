-- [SP2-BE-01] Phụ trách: Nguyễn Hữu Chính. Review CSDL: Trần Đình Nam.
-- Ingest cảnh báo ngã qua MQTT: event_id do thiết bị tạo, chống trùng theo (device_id, event_id),
-- tách thời điểm xảy ra (occurred_at, có thể NULL) và thời điểm backend nhận (received_at).
-- Idempotent: chạy lại nhiều lần không lỗi. Mọi TIMESTAMP lưu theo UTC.
-- Áp dụng cho volume đã có dữ liệu; database mới đã có các cột này trong schema.sql.

ALTER TABLE fall_events ADD COLUMN IF NOT EXISTS event_id VARCHAR(64);
ALTER TABLE fall_events ADD COLUMN IF NOT EXISTS source VARCHAR(16);
ALTER TABLE fall_events ADD COLUMN IF NOT EXISTS boot_id VARCHAR(64);
ALTER TABLE fall_events ADD COLUMN IF NOT EXISTS uptime_ms BIGINT;
ALTER TABLE fall_events ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMP;
ALTER TABLE fall_events ADD COLUMN IF NOT EXISTS received_at TIMESTAMP;

-- Bản ghi cũ có event_id NULL: UNIQUE cho phép nhiều NULL nên không xung đột.
CREATE UNIQUE INDEX IF NOT EXISTS fall_events_device_event_uq ON fall_events (device_id, event_id);
