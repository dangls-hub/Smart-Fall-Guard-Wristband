-- [SP3-INF-01] Phụ trách: Trần Đình Nam. Apply after 001_fall_events_ingest.sql.
-- Keep historical received_at NULL; only future inserts receive this UTC default.
BEGIN;
ALTER TABLE fall_events ALTER COLUMN received_at
    SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
CREATE INDEX IF NOT EXISTS telemetry_logs_device_created_idx
    ON telemetry_logs (device_id, created_at DESC NULLS LAST, id DESC);
COMMIT;
