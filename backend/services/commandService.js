// [SP3-BE-02] Phụ trách: Nguyễn Hữu Chính
// Lệnh downlink: kiểm tra action/params → ghi command_logs (PENDING) → publish commands (QoS 1)
// → SENT sau PUBACK, FAILED nếu không publish được → command_ack từ thiết bị → ACKED/REJECTED.
// Hợp đồng: docs/MQTT_TOPICS_SPEC.md và docs/API_DOCUMENTATION.md.
const { randomUUID } = require('node:crypto');

const ACK_TOPIC = /^fallguard\/v1\/devices\/([a-zA-Z0-9_-]{1,64})\/command_ack$/;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const REASON = /^[A-Z0-9_]{1,64}$/;
const ACTIONS = new Set(['CANCEL_ALARM', 'FIND_DEVICE', 'CONFIG_THRESHOLD']);
const ACK_STATUSES = { APPLIED: 'ACKED', REJECTED: 'REJECTED' };
// A command not acknowledged within this window is reported as TIMEOUT. The device must
// also refuse a command past expires_at when its clock is synchronized.
const COMMAND_TTL_SECONDS = 60;
const PUBLISH_TIMEOUT_MS = 3000;
const MAX_PENDING = 100;
const HISTORY_LIMIT = 20;

// Bounds follow the baseline FSM in README/SPIRAL_2 (0.5 g, 2.8 g, 45°, 3 s) and the ±8 g
// sensor range: an impact threshold at or above 8 g could never trigger. The ranges do not
// overlap, so free_fall_g is always below impact_g.
const THRESHOLDS = {
    free_fall_g: { min: 0.1, max: 1.0 },
    impact_g: { min: 1.5, max: 7.5 },
    posture_deg: { min: 15, max: 90 },
    inactivity_ms: { min: 1000, max: 10000, integer: true },
};

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Returns { command: { action, params } } or { code, message } for a 400 response.
function parseCommand(body) {
    if (!isPlainObject(body)) {
        return { code: 'INVALID_COMMAND', message: 'Body phải là JSON object { action, params }.' };
    }
    const unknown = Object.keys(body).filter(key => key !== 'action' && key !== 'params');
    if (unknown.length) {
        return { code: 'INVALID_COMMAND', message: 'Body chỉ gồm "action" và "params".' };
    }
    if (!ACTIONS.has(body.action)) {
        return { code: 'INVALID_ACTION',
            message: 'action phải là CANCEL_ALARM, FIND_DEVICE hoặc CONFIG_THRESHOLD.' };
    }
    const params = body.params ?? {};
    if (!isPlainObject(params)) return { code: 'INVALID_PARAMS', message: 'params phải là JSON object.' };
    const keys = Object.keys(params);

    if (body.action === 'FIND_DEVICE') {
        if (keys.length) return { code: 'INVALID_PARAMS', message: 'FIND_DEVICE không nhận params.' };
        return { command: { action: body.action, params: {} } };
    }
    if (body.action === 'CANCEL_ALARM') {
        if (keys.some(key => key !== 'event_id')
            || (params.event_id !== undefined && (typeof params.event_id !== 'string' || !ID.test(params.event_id)))) {
            return { code: 'INVALID_PARAMS',
                message: 'CANCEL_ALARM chỉ nhận event_id tùy chọn (chữ, số, "_" hoặc "-", tối đa 64 ký tự).' };
        }
        return { command: { action: body.action,
            params: params.event_id === undefined ? {} : { event_id: params.event_id } } };
    }
    // CONFIG_THRESHOLD
    if (!keys.length || keys.some(key => !Object.hasOwn(THRESHOLDS, key))) {
        return { code: 'INVALID_PARAMS', message: `CONFIG_THRESHOLD cần ít nhất một trong: ${Object.keys(THRESHOLDS).join(', ')}.` };
    }
    const clean = {};
    for (const [key, rule] of Object.entries(THRESHOLDS)) {
        if (!(key in params)) continue;
        const value = params[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < rule.min || value > rule.max
            || (rule.integer && !Number.isInteger(value))) {
            return { code: 'INVALID_PARAMS',
                message: `${key} phải là ${rule.integer ? 'số nguyên' : 'số'} từ ${rule.min} đến ${rule.max}.` };
        }
        clean[key] = value;
    }
    return { command: { action: body.action, params: clean } };
}

const COMMAND_COLUMNS = `
    command_id, device_id, action, params, status, reason,
    created_at AT TIME ZONE 'UTC' AS created_at,
    expires_at AT TIME ZONE 'UTC' AS expires_at,
    sent_at AT TIME ZONE 'UTC' AS sent_at,
    acked_at AT TIME ZONE 'UTC' AS acked_at
`;

// One statement: no row is written for an unknown device (command_logs.device_id is a FK).
const INSERT_COMMAND = `
    INSERT INTO command_logs (command_id, device_id, action, params, status, created_at, expires_at)
    SELECT $1, device_id, $3, $4::jsonb, 'PENDING',
           statement_timestamp() AT TIME ZONE 'UTC',
           (statement_timestamp() AT TIME ZONE 'UTC') + make_interval(secs => $5)
    FROM devices WHERE device_id = $2
    RETURNING ${COMMAND_COLUMNS}
`;

// A command_ack may arrive before the PUBACK callback: never move ACKED/REJECTED back to SENT.
const MARK_SENT = `
    UPDATE command_logs
    SET sent_at = statement_timestamp() AT TIME ZONE 'UTC',
        status = CASE WHEN status = 'PENDING' THEN 'SENT' ELSE status END
    WHERE command_id = $1
    RETURNING ${COMMAND_COLUMNS}
`;

const MARK_FAILED = `
    UPDATE command_logs SET status = 'FAILED', reason = 'PUBLISH_FAILED'
    WHERE command_id = $1 AND status = 'PENDING'
`;

// First ack wins. A late ack after TIMEOUT (or after a publish error that still reached the
// device) records what the device actually did; ACKED/REJECTED rows are never overwritten.
const STORE_ACK = `
    UPDATE command_logs
    SET status = $3, reason = $4, acked_at = $5::timestamptz AT TIME ZONE 'UTC'
    WHERE command_id = $1 AND device_id = $2 AND status IN ('PENDING', 'SENT', 'FAILED', 'TIMEOUT')
    RETURNING command_id
`;

// Lazy timeout, applied when history is read.
const MARK_TIMEOUT = `
    UPDATE command_logs SET status = 'TIMEOUT'
    WHERE device_id = $1 AND status IN ('PENDING', 'SENT')
      AND expires_at < statement_timestamp() AT TIME ZONE 'UTC'
`;

const LIST_COMMANDS = `
    SELECT ${COMMAND_COLUMNS}
    FROM command_logs
    WHERE device_id = $1 AND command_id IS NOT NULL
    ORDER BY command_logs.created_at DESC, id DESC
    LIMIT $2
`;

// Returns the normalized ack or a short reason; the payload must match the topic device.
function parseAck(topicDeviceId, data) {
    if (!isPlainObject(data)) return { reason: 'payload is not an object' };
    if (data.device_id !== topicDeviceId) return { reason: 'device_id does not match topic' };
    if (typeof data.command_id !== 'string' || !ID.test(data.command_id)) return { reason: 'invalid command_id' };
    if (!Object.hasOwn(ACK_STATUSES, data.status)) return { reason: 'status must be APPLIED or REJECTED' };
    if (data.reason !== undefined && data.reason !== null
        && (typeof data.reason !== 'string' || !REASON.test(data.reason))) return { reason: 'invalid reason' };
    return { ack: { device_id: data.device_id, command_id: data.command_id,
        status: ACK_STATUSES[data.status], reason: data.reason ?? null } };
}

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('[MQTT] Publish timed out')), ms);
    })]).finally(() => clearTimeout(timer));
}

class MqttUnavailableError extends Error {}

function createCommandService({ db, publish, isConnected = () => true, logger = console,
    now = () => new Date(), newId = randomUUID, publishTimeoutMs = PUBLISH_TIMEOUT_MS } = {}) {
    const pending = new Set();
    let stopped = false;

    // Returns the stored row, or null when the device does not exist. Throws database errors
    // as-is (caller maps them to 503/500) and MqttUnavailableError when publishing failed.
    async function send(deviceId, { action, params }) {
        const commandId = newId();
        const { rows } = await db.query(INSERT_COMMAND,
            [commandId, deviceId, action, JSON.stringify(params), COMMAND_TTL_SECONDS]);
        if (rows.length === 0) return null;
        const command = rows[0];
        const message = { command_id: commandId, device_id: deviceId, action, params,
            issued_at: command.created_at.toISOString(), expires_at: command.expires_at.toISOString() };
        try {
            // While offline MQTT.js would queue QoS 1 packets indefinitely; refuse instead.
            if (stopped || !isConnected()) throw new Error('[MQTT] Not connected');
            await withTimeout(publish(`fallguard/v1/devices/${deviceId}/commands`, message, { qos: 1 }),
                publishTimeoutMs);
        } catch {
            logger.warn(`[Command] Publish failed for ${deviceId}/${commandId} (${action}); marked FAILED`);
            try {
                await db.query(MARK_FAILED, [commandId]);
            } catch {
                logger.error(`[Command] Cannot mark ${deviceId}/${commandId} FAILED; it will show TIMEOUT`);
            }
            throw new MqttUnavailableError('MQTT unavailable');
        }
        try {
            const sent = await db.query(MARK_SENT, [commandId]);
            logger.info(`[Command] Sent ${action} to ${deviceId} as ${commandId}`);
            return sent.rows[0] ?? command;
        } catch {
            // Already published: report it as accepted rather than as a database outage.
            logger.error(`[Command] Sent ${deviceId}/${commandId} but cannot mark SENT`);
            return command;
        }
    }

    async function history(deviceId) {
        await db.query(MARK_TIMEOUT, [deviceId]);
        const { rows } = await db.query(LIST_COMMANDS, [deviceId, HISTORY_LIMIT]);
        return rows;
    }

    async function storeAck(ack, receivedAt) {
        let rows;
        try {
            ({ rows } = await db.query(STORE_ACK, [ack.command_id, ack.device_id, ack.status,
                ack.reason, receivedAt.toISOString()]));
        } catch {
            logger.error(`[Command] Cannot store command_ack ${ack.device_id}/${ack.command_id}`);
            return;
        }
        if (rows.length === 0) {
            logger.info(`[Command] command_ack ${ack.device_id}/${ack.command_id} ignored: unknown or already acknowledged`);
            return;
        }
        logger.info(`[Command] ${ack.device_id}/${ack.command_id} ${ack.status}${ack.reason ? ` (${ack.reason})` : ''}`);
    }

    function onMessage(topic, data, packet) {
        if (stopped) return;
        const deviceId = ACK_TOPIC.exec(topic)?.[1];
        if (!deviceId) return;
        if (packet?.retain) {
            logger.warn(`[Command] Retained command_ack on ${topic} ignored`);
            return;
        }
        const { ack, reason } = parseAck(deviceId, data);
        if (!ack) {
            logger.warn(`[Command] Rejected command_ack from ${deviceId}: ${reason}`);
            return;
        }
        if (pending.size >= MAX_PENDING) {
            logger.warn(`[Command] Too many command_ack in progress; ${deviceId}/${ack.command_id} dropped`);
            return;
        }
        const job = storeAck(ack, now()).finally(() => pending.delete(job));
        pending.add(job);
    }

    // Stops accepting acks and waits for in-flight writes before the pool closes.
    function stop() {
        stopped = true;
        return Promise.all(pending);
    }

    return { send, history, onMessage, stop };
}

module.exports = {
    createCommandService, parseCommand, parseAck, MqttUnavailableError,
    ACK_TOPIC, THRESHOLDS, COMMAND_TTL_SECONDS, HISTORY_LIMIT,
};
