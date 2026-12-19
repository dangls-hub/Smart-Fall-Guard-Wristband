// [SP2-BE-01] Phụ trách: Nguyễn Hữu Chính
// WebSocket Gateway (Socket.io) phát EMERGENCY_FALL_DETECTED và TELEMETRY_UPDATE tới Web Client theo phòng device_id.
const { Server } = require('socket.io');

const DEVICE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const FALL_EVENT = 'EMERGENCY_FALL_DETECTED';
const TELEMETRY_EVENT = 'TELEMETRY_UPDATE';
const MAX_ROOMS_PER_CLIENT = 50;

const roomOf = deviceId => `device:${deviceId}`;

// No authentication yet: any client that reaches the backend may join any device room.
// Keep the backend on loopback until sessions and guardian-device permissions exist.
function createSocketGateway({ httpServer, corsOrigin, logger = console } = {}) {
    const io = new Server(httpServer, {
        cors: { origin: corsOrigin },
        serveClient: false,
        maxHttpBufferSize: 4096, // Clients only send device IDs.
    });

    io.on('connection', socket => {
        // Client API: socket.emit('device:join', 'esp32_001', ack) / 'device:leave'.
        // ack({ ok: true }) or ack({ ok: false, error: { code, message } }).
        socket.on('device:join', (deviceId, ack) => {
            const reply = typeof ack === 'function' ? ack : () => {};
            if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId)) {
                return reply({ ok: false, error: { code: 'INVALID_DEVICE_ID',
                    message: 'device_id chỉ gồm chữ, số, "_" hoặc "-", tối đa 64 ký tự.' } });
            }
            const joined = [...socket.rooms].filter(room => room.startsWith('device:')).length;
            if (!socket.rooms.has(roomOf(deviceId)) && joined >= MAX_ROOMS_PER_CLIENT) {
                return reply({ ok: false, error: { code: 'TOO_MANY_DEVICES',
                    message: `Mỗi kết nối theo dõi tối đa ${MAX_ROOMS_PER_CLIENT} thiết bị.` } });
            }
            socket.join(roomOf(deviceId));
            return reply({ ok: true });
        });
        socket.on('device:leave', (deviceId, ack) => {
            if (typeof deviceId === 'string' && DEVICE_ID.test(deviceId)) socket.leave(roomOf(deviceId));
            if (typeof ack === 'function') ack({ ok: true });
        });
    });

    function emitFall(event) {
        io.to(roomOf(event.device_id)).emit(FALL_EVENT, event);
    }

    // Volatile: a client that is not ready simply misses one chart point instead of buffering.
    function emitTelemetry(sample) {
        io.to(roomOf(sample.device_id)).volatile.emit(TELEMETRY_EVENT, sample);
    }

    // Disconnects clients so HTTP shutdown is not held open by WebSocket connections.
    function close() {
        io.disconnectSockets(true);
        return new Promise(resolve => io.close(() => resolve()));
    }

    return { io, emitFall, emitTelemetry, close };
}

module.exports = { createSocketGateway, FALL_EVENT, TELEMETRY_EVENT, roomOf };
