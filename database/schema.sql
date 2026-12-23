-- [SP1-INF-02 & SP3-INF-01] Phụ trách: Trần Đình Nam
-- Lược đồ CSDL: devices, telemetry_logs, fall_events (kèm cột is_synced), command_logs
-- [SP2-BE-01] Cột ingest của fall_events và chỉ mục chống trùng: xem database/migrations/001_fall_events_ingest.sql
-- [SP3-BE-02] Cột vòng đời lệnh downlink của command_logs: xem database/migrations/003_command_logs.sql
-- [SP3] Bảng simulator_runs cho Virtual Simulator: xem database/migrations/004_simulator_runs.sql

CREATE TABLE IF NOT EXISTS devices (
    device_id VARCHAR(64) PRIMARY KEY,
    mac_address VARCHAR(32),
    battery_level INT DEFAULT 100,
    status VARCHAR(16) DEFAULT 'OFFLINE',
    last_seen TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telemetry_logs (
    id SERIAL PRIMARY KEY,
    device_id VARCHAR(64) REFERENCES devices(device_id),
    ax FLOAT,
    ay FLOAT,
    az FLOAT,
    svm FLOAT,
    pitch FLOAT,
    svm_min FLOAT,
    svm_max FLOAT,
    sample_count INTEGER,
    impact_g FLOAT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fall_events (
    id SERIAL PRIMARY KEY,
    device_id VARCHAR(64) REFERENCES devices(device_id),
    svm_peak FLOAT,
    pitch_angle FLOAT,
    is_resolved BOOLEAN DEFAULT FALSE,
    is_synced BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    event_id VARCHAR(64),
    source VARCHAR(16),
    boot_id VARCHAR(64),
    uptime_ms BIGINT,
    occurred_at TIMESTAMP,
    received_at TIMESTAMP DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
);

CREATE UNIQUE INDEX IF NOT EXISTS fall_events_device_event_uq ON fall_events (device_id, event_id);

CREATE INDEX IF NOT EXISTS telemetry_logs_device_created_idx
    ON telemetry_logs (device_id, created_at DESC NULLS LAST, id DESC);

CREATE TABLE IF NOT EXISTS command_logs (
    id SERIAL PRIMARY KEY,
    device_id VARCHAR(64) REFERENCES devices(device_id),
    action VARCHAR(32),
    params JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    command_id VARCHAR(64),
    status VARCHAR(16),
    expires_at TIMESTAMP,
    sent_at TIMESTAMP,
    acked_at TIMESTAMP,
    reason VARCHAR(64)
);

CREATE UNIQUE INDEX IF NOT EXISTS command_logs_command_id_uq ON command_logs (command_id);
CREATE INDEX IF NOT EXISTS command_logs_device_created_idx ON command_logs (device_id, created_at DESC);

-- [SP3] Lượt chạy Virtual Simulator, tách khỏi dữ liệu phần cứng: xem database/migrations/004_simulator_runs.sql
CREATE TABLE IF NOT EXISTS simulator_runs (
    run_id VARCHAR(64) PRIMARY KEY,
    device_id VARCHAR(64) NOT NULL,
    sample_count INT NOT NULL CHECK (sample_count > 0),
    samples JSONB NOT NULL,
    received_at TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS simulator_runs_device_received_idx ON simulator_runs (device_id, received_at DESC);
