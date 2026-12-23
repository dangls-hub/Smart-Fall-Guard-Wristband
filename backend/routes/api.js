// [SP1-BE-02, SP2-BE-02, SP3-BE-02] Phụ trách: Nguyễn Hữu Chính
// REST API đọc thiết bị/sự kiện từ PostgreSQL; lệnh downlink MQTT và lịch sử lệnh (SP3-BE-02);
// lưu lượt mô phỏng của Virtual Simulator.
const express = require('express');
const { createDeviceController } = require('../controllers/deviceController');
const { createEventController } = require('../controllers/eventController');
const { createSimulatorController } = require('../controllers/simulatorController');
const { sendError } = require('../controllers/httpErrors');

function createApiRouter({ db, commands, logger = console, alertIngest } = {}) {
    const router = express.Router();
    const devices = createDeviceController({ db, commands, logger });
    const events = createEventController({ db, logger });
    const simulator = createSimulatorController({ db, logger });

    router.get('/devices', devices.listDevices);
    router.get('/devices/:id/telemetry', devices.getTelemetry);
    router.post('/devices/:id/command', devices.sendCommand);
    router.get('/devices/:id/commands', devices.listCommands);
    router.get('/events', events.listEvents);
    router.post('/events/:id/resolve', events.resolveEvent);
    router.post('/simulator/runs', simulator.storeRun);
    router.post('/simulator/alerts', simulator.submitAlert);
    return router;
}

// Mounted after the router: body-parser errors happen before routing and would
// otherwise reach Express's default HTML handler.
function apiErrorHandler(logger = console) {
    return (error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error?.type === 'entity.parse.failed') {
            return sendError(res, 400, 'INVALID_JSON', 'Body không phải JSON hợp lệ.');
        }
        if (error?.type === 'entity.too.large') {
            return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Body vượt quá giới hạn cho phép.');
        }
        logger.error('[API] Unhandled request error');
        return sendError(res, 500, 'INTERNAL_ERROR', 'Lỗi nội bộ máy chủ.');
    };
}

module.exports = { createApiRouter, apiErrorHandler };
