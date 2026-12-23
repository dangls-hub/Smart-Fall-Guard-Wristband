// [SP2-BE-01] Phụ trách: Nguyễn Hữu Chính
// MQTT alert → kiểm tra payload → lưu PostgreSQL (chống trùng theo event_id) → event_ack sau commit
// → phát EMERGENCY_FALL_DETECTED cho sự kiện mới. Hợp đồng: docs/MQTT_TOPICS_SPEC.md.
const { performance } = require('node:perf_hooks');
const { EVENT_COLUMNS } = require('../controllers/eventController');

const ALERT_TOPIC = /^fallguard\/v1\/devices\/([a-zA-Z0-9_-]{1,64})\/(alert|sync)$/;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const SOURCES = new Set(['hardware', 'simulator']);
const MAX_PENDING = 100;
const MAX_SVM_G = 64; // Far above the ±8 g sensor range: rejects garbage, not real peaks.

// One statement, so it commits atomically without a pinned transaction client. The device
// row is created if heartbeat has not seen it yet (fall_events.device_id is a foreign key).
// A duplicate (device_id, event_id) inserts nothing and returns no row.
const STORE_ALERT = `
    WITH device AS (
        INSERT INTO devices (device_id) VALUES ($1)
        ON CONFLICT (device_id) DO NOTHING
    )
    INSERT INTO fall_events (device_id, event_id, source, boot_id, uptime_ms,
                             occurred_at, received_at, svm_peak, pitch_angle, is_synced)
    VALUES ($1, $2, $3, $4, $5,
            $6::timestamptz AT TIME ZONE 'UTC', $7::timestamptz AT TIME ZONE 'UTC', $8, $9, $10)
    ON CONFLICT (device_id, event_id) DO NOTHING
    RETURNING ${EVENT_COLUMNS}
`;

const optionalNumber = (value, min, max) => value === undefined || value === null
    || (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max);

// Returns the normalized alert or a short reason; never trusts the topic/payload mismatch.
function parseAlert(topicDeviceId, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { reason: 'payload is not an object' };
    // The MQTT topic regex already limits the ID; the HTTP simulator route does not, and the
    // ID ends up in the devices table and in the event_ack topic.
    if (typeof data.device_id !== 'string' || !ID.test(data.device_id)) return { reason: 'invalid device_id' };
    if (data.device_id !== topicDeviceId) return { reason: 'device_id does not match topic' };
    if (typeof data.event_id !== 'string' || !ID.test(data.event_id)) return { reason: 'invalid event_id' };
    if (data.event !== 'FALL_CONFIRMED') return { reason: 'event must be FALL_CONFIRMED' };
    if (!SOURCES.has(data.source)) return { reason: 'source must be hardware or simulator' };
    if (data.boot_id !== undefined && data.boot_id !== null
        && (typeof data.boot_id !== 'string' || !ID.test(data.boot_id))) return { reason: 'invalid boot_id' };
    if (data.uptime_ms !== undefined && data.uptime_ms !== null
        && !(Number.isSafeInteger(data.uptime_ms) && data.uptime_ms >= 0)) return { reason: 'invalid uptime_ms' };
    if (data.occurred_at !== undefined && data.occurred_at !== null
        && (typeof data.occurred_at !== 'string' || !ISO_UTC.test(data.occurred_at)
            || Number.isNaN(Date.parse(data.occurred_at)))) return { reason: 'occurred_at must be ISO-8601 or null' };
    if (!optionalNumber(data.svm_peak, 0, MAX_SVM_G)) return { reason: 'invalid svm_peak' };
    if (!optionalNumber(data.pitch, -180, 180)) return { reason: 'invalid pitch' };
    return { alert: {
        device_id: data.device_id,
        event_id: data.event_id,
        source: data.source,
        boot_id: data.boot_id ?? null,
        uptime_ms: data.uptime_ms ?? null,
        occurred_at: data.occurred_at ?? null,
        svm_peak: data.svm_peak ?? null,
        pitch: data.pitch ?? null,
    } };
}

// latency: optional services/latencyLog.js instance (SP4-BE-01); no-op when omitted or disabled.
const NO_LATENCY = { mark() {} };

function createAlertIngest({ db, publish, emitFall, logger = console, now = () => new Date(),
    latency = NO_LATENCY }) {
    const pending = new Set();
    let stopped = false;

    async function ingest(alert, receivedAt, startedAt, isSynced) {
        let rows;
        try {
            ({ rows } = await db.query(STORE_ALERT, [alert.device_id, alert.event_id, alert.source,
                alert.boot_id, alert.uptime_ms, alert.occurred_at, receivedAt.toISOString(),
                alert.svm_peak, alert.pitch, isSynced]));
        } catch {
            // No ACK: the device keeps the event queued and retries with the same event_id.
            logger.error(`[Alert] Cannot store ${alert.device_id}/${alert.event_id}; waiting for device retry`);
            return { accepted: false, unavailable: true, reason: 'alert could not be stored' };
        }
        const isNew = rows.length === 1;
        latency.mark('D', { event_id: alert.event_id, device_id: alert.device_id, source: alert.source,
            duplicate: !isNew });
        // Committed (or already stored): acknowledge either way so the device can clear its queue.
        publish(`fallguard/v1/devices/${alert.device_id}/event_ack`,
            { event_id: alert.event_id, status: 'STORED' })
            .catch(() => logger.warn(`[Alert] event_ack not delivered for ${alert.device_id}/${alert.event_id}; device will retry`));
        if (!isNew) {
            logger.info(`[Alert] Duplicate ${alert.device_id}/${alert.event_id}; re-acknowledged, no new alert`);
            return { accepted: true, event_id: alert.event_id, duplicate: true };
        }
        emitFall(rows[0]);
        latency.mark('B_emit', { event_id: alert.event_id, device_id: alert.device_id, source: alert.source });
        const elapsed = performance.now() - startedAt;
        logger.info(`[Alert] Stored and emitted ${alert.device_id}/${alert.event_id} in ${elapsed.toFixed(1)} ms`);
        return { accepted: true, event_id: alert.event_id, duplicate: false };
    }

    function onMessage(topic, data, packet) {
        if (stopped) return;
        const match = ALERT_TOPIC.exec(topic);
        if (!match) return;
        const [, deviceId, kind] = match;
        // Alerts are never retained by contract; a retained copy would replay an old fall.
        if (packet?.retain) {
            logger.warn(`[Alert] Retained alert on ${topic} ignored`);
            return;
        }
        submit(deviceId, data, { isSynced: kind === 'sync', packet });
    }

    // Same ingest pipeline for the authenticated simulator HTTP route. It deliberately
    // reuses parse/store/emit/notify behavior instead of creating a dashboard-only alert.
    function submit(deviceId, data, { isSynced = false, packet = {} } = {}) {
        if (stopped) return Promise.reject(new Error('alert ingest is stopped'));
        const startedAt = performance.now();
        const receivedAt = now();
        const { alert, reason } = parseAlert(deviceId, data);
        if (!alert) {
            logger.warn(`[Alert] Rejected alert from ${deviceId}: ${reason}`);
            return Promise.resolve({ accepted: false, reason });
        }
        latency.mark('B', { event_id: alert.event_id, device_id: alert.device_id, source: alert.source }, receivedAt);
        if (pending.size >= MAX_PENDING) {
            logger.warn(`[Alert] Too many alerts in progress; ${deviceId}/${alert.event_id} left for device retry`);
            return Promise.resolve({ accepted: false, unavailable: true, reason: 'too many alerts in progress' });
        }
        const job = ingest(alert, receivedAt, startedAt, isSynced)
            .finally(() => pending.delete(job));
        pending.add(job);
        return job;
    }

    // Stops accepting messages and waits for in-flight writes before the pool closes.
    function stop() {
        stopped = true;
        return Promise.all(pending);
    }

    return { onMessage, submit, stop };
}

module.exports = { createAlertIngest, parseAlert, ALERT_TOPIC };
