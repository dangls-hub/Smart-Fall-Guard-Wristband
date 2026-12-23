// [SP2-BE-01 bổ sung] Phụ trách: Nguyễn Hữu Chính
// MQTT telemetry (mỗi ~2 giây) → phát TELEMETRY_UPDATE cho dashboard ngay → lưu telemetry_logs.
// Hợp đồng: docs/MQTT_TOPICS_SPEC.md (mục Telemetry) và docs/REALTIME_ALERTS.md.

const TELEMETRY_TOPIC = /^fallguard\/v1\/devices\/([a-zA-Z0-9_-]{1,64})\/telemetry$/;
const MAX_PENDING = 100;
// Far above the ±8 g sensor range: rejects garbage, not real samples.
const MAX_AXIS_G = 64;

const STORE_TELEMETRY = `
    WITH device AS (
        INSERT INTO devices (device_id) VALUES ($1)
        ON CONFLICT (device_id) DO NOTHING
    )
    INSERT INTO telemetry_logs (device_id, ax, ay, az, svm, pitch, created_at, svm_min, svm_max, sample_count, impact_g)
    VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz AT TIME ZONE 'UTC', $8, $9, $10, $11)
`;

const inRange = (value, min, max) => typeof value === 'number' && Number.isFinite(value)
    && value >= min && value <= max;

// Returns { sample } or { reason }. The payload device must match the topic device.
function parseTelemetry(topicDeviceId, data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { reason: 'payload is not an object' };
    if (data.device_id !== topicDeviceId) return { reason: 'device_id does not match topic' };
    for (const axis of ['ax', 'ay', 'az']) {
        if (!inRange(data[axis], -MAX_AXIS_G, MAX_AXIS_G)) return { reason: `invalid ${axis}` };
    }
    if (!inRange(data.svm, 0, MAX_AXIS_G)) return { reason: 'invalid svm' };
    if (data.pitch !== undefined && data.pitch !== null && !inRange(data.pitch, -180, 180)) {
        return { reason: 'invalid pitch' };
    }
    const sample = {
        device_id: data.device_id,
        ax: data.ax, ay: data.ay, az: data.az, svm: data.svm,
        pitch: data.pitch ?? null,
    };
    const { svm_min, svm_max, sample_count, impact_g } = data;
    if ([svm_min, svm_max, sample_count, impact_g].some(value => value !== undefined)) {
        if (!inRange(svm_min, 0, data.svm) || !inRange(svm_max, data.svm, MAX_AXIS_G) ||
            !Number.isInteger(sample_count) || !inRange(sample_count, 1, 2147483647) ||
            !inRange(impact_g, 1.5, 7.5)) {
            return { reason: 'invalid telemetry window' };
        }
        Object.assign(sample, { svm_min, svm_max, sample_count, impact_g });
    }
    return { sample };
}

// db is optional: without it samples are still pushed live but not stored.
function createTelemetryIngest({ db, emitTelemetry, logger = console, now = () => new Date() }) {
    const pending = new Set();
    let stopped = false;
    let droppedSinceWarn = 0;

    async function store(sample, receivedAt) {
        try {
            await db.query(STORE_TELEMETRY, [sample.device_id, sample.ax, sample.ay, sample.az,
                sample.svm, sample.pitch, receivedAt, sample.svm_min ?? null, sample.svm_max ?? null,
                sample.sample_count ?? null, sample.impact_g ?? null]);
        } catch {
            // QoS 0 monitoring data: losing one sample is acceptable, never retried.
            logger.error(`[Telemetry] Cannot store sample from ${sample.device_id}`);
        }
    }

    function onMessage(topic, data, packet) {
        if (stopped) return;
        const deviceId = TELEMETRY_TOPIC.exec(topic)?.[1];
        if (!deviceId) return;
        // Telemetry is never retained by contract; a retained copy would show a stale sample.
        if (packet?.retain) {
            logger.warn(`[Telemetry] Retained telemetry on ${topic} ignored`);
            return;
        }
        const { sample, reason } = parseTelemetry(deviceId, data);
        if (!sample) {
            logger.warn(`[Telemetry] Rejected telemetry from ${deviceId}: ${reason}`);
            return;
        }
        const receivedAt = now().toISOString();
        // Live view first: the chart must not wait for (or depend on) the database.
        try {
            emitTelemetry({ ...sample, received_at: receivedAt });
        } catch {
            logger.error('[Telemetry] Socket.io emit failed');
        }
        if (!db) return;
        if (pending.size >= MAX_PENDING) {
            if (droppedSinceWarn++ === 0) logger.warn('[Telemetry] Database is slow; dropping samples until it catches up');
            return;
        }
        droppedSinceWarn = 0;
        const job = store(sample, receivedAt).finally(() => pending.delete(job));
        pending.add(job);
    }

    // Stops accepting messages and waits for in-flight writes before the pool closes.
    function stop() {
        stopped = true;
        return Promise.all(pending);
    }

    return { onMessage, stop };
}

module.exports = { createTelemetryIngest, parseTelemetry, TELEMETRY_TOPIC };
