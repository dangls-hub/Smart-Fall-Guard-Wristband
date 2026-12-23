// [SP1-BE-02, SP2-BE-02 & SP3-BE-02] Phụ trách: Nguyễn Hữu Chính
// Controller quản lý trạng thái vòng tay, dữ liệu telemetry và gửi lệnh Downlink qua MQTT
const { sendError, withDatabase } = require('./httpErrors');
const { parseCommand, MqttUnavailableError, HISTORY_LIMIT } = require('../services/commandService');
const { STALE_SECONDS } = require('../../services/heartbeat_daemon');

// Same device ID rule as the MQTT topic contract and services/heartbeat_daemon.js.
const DEVICE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const TELEMETRY_POINTS = 50;

// devices.last_seen is TIMESTAMP without time zone written as UTC by the heartbeat daemon.
// Status is derived from last_seen as well, so a stale ONLINE row is not reported as online
// while the heartbeat sweep is disabled or has not run yet.
const LIST_DEVICES = `
    SELECT device_id, mac_address, battery_level,
           CASE WHEN status = 'ONLINE'
                 AND last_seen > (statement_timestamp() AT TIME ZONE 'UTC') - make_interval(secs => $1)
                THEN 'ONLINE' ELSE 'OFFLINE' END AS status,
           last_seen AT TIME ZONE 'UTC' AS last_seen
    FROM devices
    ORDER BY device_id
`;

const DEVICE_EXISTS = 'SELECT 1 FROM devices WHERE device_id = $1';

// Newest N samples, returned oldest-first so the dashboard can plot them directly.
const LATEST_TELEMETRY = `
    SELECT id, ax, ay, az, svm, pitch, created_at, svm_min, svm_max, sample_count, impact_g
    FROM (
        SELECT id, ax, ay, az, svm, pitch, created_at AT TIME ZONE 'UTC' AS created_at,
               svm_min, svm_max, sample_count, impact_g
        FROM telemetry_logs
        WHERE device_id = $1
        ORDER BY telemetry_logs.created_at DESC NULLS LAST, id DESC
        LIMIT $2
    ) latest
    ORDER BY created_at ASC NULLS FIRST, id ASC
`;

function invalidDeviceId(res) {
    return sendError(res, 400, 'INVALID_DEVICE_ID',
        'device_id chỉ gồm chữ, số, "_" hoặc "-", tối đa 64 ký tự.');
}

function mqttUnavailable(res) {
    return sendError(res, 503, 'MQTT_UNAVAILABLE',
        'Không gửi được lệnh tới MQTT broker, vui lòng thử lại sau.');
}

function createDeviceController({ db, commands, logger = console } = {}) {
    const listDevices = withDatabase(db, logger, 'GET /api/devices', async (req, res) => {
        const { rows } = await db.query(LIST_DEVICES, [STALE_SECONDS]);
        res.json({ data: rows });
    });

    const getTelemetry = withDatabase(db, logger, 'GET /api/devices/:id/telemetry', async (req, res) => {
        const deviceId = req.params.id;
        if (!DEVICE_ID.test(deviceId)) return invalidDeviceId(res);
        const device = await db.query(DEVICE_EXISTS, [deviceId]);
        if (device.rows.length === 0) {
            return sendError(res, 404, 'DEVICE_NOT_FOUND', 'Không tìm thấy thiết bị.');
        }
        const { rows } = await db.query(LATEST_TELEMETRY, [deviceId, TELEMETRY_POINTS]);
        return res.json({ data: rows, meta: { device_id: deviceId, limit: TELEMETRY_POINTS } });
    });

    // [SP3-BE-02] Row first, then publish: every command that may reach the device is logged.
    const sendCommand = withDatabase(db, logger, 'POST /api/devices/:id/command', async (req, res) => {
        const deviceId = req.params.id;
        if (!DEVICE_ID.test(deviceId)) return invalidDeviceId(res);
        const { command, code, message } = parseCommand(req.body);
        if (!command) return sendError(res, 400, code, message);
        if (!commands) return mqttUnavailable(res);
        let stored;
        try {
            stored = await commands.send(deviceId, command);
        } catch (error) {
            if (error instanceof MqttUnavailableError) return mqttUnavailable(res);
            throw error;
        }
        if (!stored) return sendError(res, 404, 'DEVICE_NOT_FOUND', 'Không tìm thấy thiết bị.');
        return res.status(202).json({ data: stored });
    });

    const listCommands = withDatabase(db, logger, 'GET /api/devices/:id/commands', async (req, res) => {
        const deviceId = req.params.id;
        if (!DEVICE_ID.test(deviceId)) return invalidDeviceId(res);
        if (!commands) return mqttUnavailable(res);
        const device = await db.query(DEVICE_EXISTS, [deviceId]);
        if (device.rows.length === 0) {
            return sendError(res, 404, 'DEVICE_NOT_FOUND', 'Không tìm thấy thiết bị.');
        }
        const rows = await commands.history(deviceId);
        return res.json({ data: rows, meta: { device_id: deviceId, limit: HISTORY_LIMIT } });
    });

    return { listDevices, getTelemetry, sendCommand, listCommands };
}

module.exports = { createDeviceController, DEVICE_ID, STALE_SECONDS, TELEMETRY_POINTS };
