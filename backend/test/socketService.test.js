const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { io: connectClient } = require('socket.io-client');
const { createSocketGateway, FALL_EVENT, TELEMETRY_EVENT } = require('../services/socketService');

// Real HTTP server, real Socket.io server and client over WebSocket on loopback.
async function startGateway(t) {
    const httpServer = http.createServer();
    const gateway = createSocketGateway({ httpServer, corsOrigin: 'http://test.local' });
    httpServer.listen(0, '127.0.0.1');
    await once(httpServer, 'listening');
    t.after(() => gateway.close());
    return { gateway, url: `http://127.0.0.1:${httpServer.address().port}`, httpServer };
}

async function client(t, url) {
    const socket = connectClient(url, { transports: ['websocket'], reconnection: false, timeout: 2000 });
    t.after(() => socket.close());
    await once(socket, 'connect');
    return socket;
}

const join = (socket, deviceId) => socket.timeout(2000).emitWithAck('device:join', deviceId);
const quiet = (socket, ms = 150) => new Promise(resolve => {
    const seen = [];
    socket.on(FALL_EVENT, event => seen.push(event));
    setTimeout(() => resolve(seen), ms);
});

test('alerts reach only clients that joined the device room', async t => {
    const { gateway, url } = await startGateway(t);
    const watcher = await client(t, url);
    const other = await client(t, url);
    assert.deepEqual(await join(watcher, 'esp32_001'), { ok: true });
    assert.deepEqual(await join(other, 'esp32_002'), { ok: true });

    const otherSeen = quiet(other);
    const received = once(watcher, FALL_EVENT);
    const event = { id: 1, device_id: 'esp32_001', event_id: 'e1', received_at: '2026-12-18T10:00:00.000Z' };
    gateway.emitFall(event);
    assert.deepEqual((await received)[0], event);
    assert.deepEqual(await otherSeen, []);
});

test('device:leave stops delivery; invalid IDs are refused with an error ack', async t => {
    const { gateway, url } = await startGateway(t);
    const socket = await client(t, url);
    assert.deepEqual(await join(socket, 'esp32_001'), { ok: true });
    assert.deepEqual(await socket.timeout(2000).emitWithAck('device:leave', 'esp32_001'), { ok: true });
    const seen = quiet(socket);
    gateway.emitFall({ device_id: 'esp32_001', event_id: 'e2' });
    assert.deepEqual(await seen, []);

    for (const bad of ['', 'a/b', 'x'.repeat(65), 42, null, { id: 'esp32_001' }]) {
        const reply = await join(socket, bad);
        assert.equal(reply.ok, false, JSON.stringify(bad));
        assert.equal(reply.error.code, 'INVALID_DEVICE_ID');
    }
});

test('one connection may follow at most 50 devices', async t => {
    const { url } = await startGateway(t);
    const socket = await client(t, url);
    for (let i = 0; i < 50; i++) assert.equal((await join(socket, `dev_${i}`)).ok, true);
    assert.equal((await join(socket, 'dev_0')).ok, true, 'rejoining an existing room is allowed');
    const reply = await join(socket, 'dev_50');
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'TOO_MANY_DEVICES');
});

test('CORS allows only the configured dashboard origin for polling handshakes', async t => {
    const { url } = await startGateway(t);
    const preflight = origin => new Promise((resolve, reject) => {
        const req = http.request(`${url}/socket.io/?EIO=4&transport=polling`, { method: 'OPTIONS',
            headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } }, res => {
            res.resume();
            res.on('end', () => resolve(res.headers['access-control-allow-origin']));
        });
        req.on('error', reject);
        req.end();
    });
    assert.equal(await preflight('http://test.local'), 'http://test.local');
    assert.notEqual(await preflight('http://evil.example'), 'http://evil.example');
});

test('close disconnects clients and releases the HTTP server', async t => {
    const httpServer = http.createServer();
    const gateway = createSocketGateway({ httpServer, corsOrigin: 'http://test.local' });
    httpServer.listen(0, '127.0.0.1');
    await once(httpServer, 'listening');
    const socket = await client(t, `http://127.0.0.1:${httpServer.address().port}`);
    const disconnected = once(socket, 'disconnect');
    await gateway.close();
    await disconnected;
    assert.equal(httpServer.listening, false);
});

test('TELEMETRY_UPDATE reaches only clients in the device room', async t => {
    const { gateway, url } = await startGateway(t);
    const watcher = await client(t, url);
    const other = await client(t, url);
    assert.deepEqual(await join(watcher, 'esp32_001'), { ok: true });
    assert.deepEqual(await join(other, 'esp32_002'), { ok: true });

    const otherSeen = [];
    other.on(TELEMETRY_EVENT, sample => otherSeen.push(sample));
    const received = once(watcher, TELEMETRY_EVENT);
    const sample = { device_id: 'esp32_001', ax: 0.1, ay: 0, az: 0.99, svm: 1, pitch: 5,
        received_at: '2026-12-19T10:00:00.000Z' };
    gateway.emitTelemetry(sample);
    assert.deepEqual((await received)[0], sample);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.deepEqual(otherSeen, []);
});