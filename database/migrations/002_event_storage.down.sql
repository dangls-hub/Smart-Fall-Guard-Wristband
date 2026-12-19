-- Roll back only migration 002. Preserve all event data and the identity index from 001.
BEGIN;
DROP INDEX IF EXISTS telemetry_logs_device_created_idx;
ALTER TABLE fall_events ALTER COLUMN received_at DROP DEFAULT;
COMMIT;
