-- [SP3 bổ sung] Phụ trách: Nguyễn Hữu Chính. Review CSDL: Trần Đình Nam.
-- Lưu từng lượt chạy của Virtual Simulator (frontend) qua POST /api/simulator/runs.
-- Tách riêng khỏi telemetry_logs/fall_events để dữ liệu mô phỏng không lẫn vào KPI phần cứng.
-- Không khóa ngoại tới devices: simulator không được tạo thiết bị thật.
-- Idempotent: chạy lại nhiều lần không lỗi. Mọi TIMESTAMP lưu theo UTC.

CREATE TABLE IF NOT EXISTS simulator_runs (
    run_id VARCHAR(64) PRIMARY KEY,
    device_id VARCHAR(64) NOT NULL,
    sample_count INT NOT NULL CHECK (sample_count > 0),
    samples JSONB NOT NULL,
    received_at TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS simulator_runs_device_received_idx ON simulator_runs (device_id, received_at DESC);
