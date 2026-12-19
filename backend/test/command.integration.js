// [SP3-BE-02] End to end through server.js: POST command → command_logs → MQTT commands → command_ack.
// Real PostgreSQL (disposable database), real MQTT.js client and HTTP. The broker is a loopback
// TCP peer speaking MQTT; Mosquitto auth/ACL/TLS is not covered here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const packet = require('mqtt-packet');
const { startServer } = require('../server');
const { createDatabase } = require('../../database/db_helper');

const MIGRATIONS = ['001_fall_events_ingest.sql', '003_command_logs.sql']
    .map(name => path.resolve(__dirname, '../../database/migrations', name));

test('downlink command end to end with PostgreSQL and command_ack', { timeout: 60000 }, async t => {
    const database = process.env.COMMAND_TEST_DB;
    assert.match(database || '', /^fallguard_command_[a-z0-9_]+$/, 'Set COMMAND_TEST_DB to a disposable database');
    assert.equal(process.env.POSTGRES_DB, database, 'Use the disposable command test database');
    assert.equal(process.env.DB_HOST, '127.0.0.1', 'Use a local disposable PostgreSQL server');

    const device = `cmd_${randomUUID().slice(0, 8)}`;
    const otherDevice = `${device}_other`;
    const db = createDatabase(process.env);
    // Idempotent migrations: applying them on every run also proves they can be re-run safely.
    for (const file of MIGRATIONS) {
        const sql = fs.readFileSync(file, 'utf8');
        await db.query(sql);
        await db.query(sql);
    }
    await db.query('INSERT INTO devices (device_id) VALUES ($1), ($2)', [device, otherDevice]);

    const peerSockets = new Set();
    const published = [];
    let backendLink;
    let nextId = 1;
    const peer = net.createServer(socket => {
        peerSockets.add(socket);
        socket.once('close', () => peerSockets.delete(socket));
        socket.on('error', () => {});
        const parser = packet.parser();
        socket.on('data', data => parser.parse(data));
        parser.on('packet', message => {
            if (message.cmd === 'connect') {
                socket.write(packet.generate({ cmd: 'connack', returnCode: 0, sessionPresent: false }));
            } else if (message.cmd === 'subscribe') {
                socket.write(packet.generate({ cmd: 'suback', messageId: message.messageId, granted: [1] }));
                backendLink = socket;
                peer.emit('subscribed');
            } else if (message.cmd === 'publish') {
                published.push({ topic: message.topic, qos: message.qos, retain: message.retain,
                    data: JSON.parse(message.payload.toString('utf8')) });
                if (message.qos === 1) socket.write(packet.generate({ cmd: 'puback', messageId: message.messageId }));
            } else if (message.cmd === 'pingreq') {
                socket.write(packet.generate({ cmd: 'pingresp' }));
            }
        });
    });
    peer.listen(0, '127.0.0.1');
    await once(peer, 'listening');

    let app;
    t.after(async () => {
        try {
            await app?.shutdown();
        } finally {
            for (const socket of peerSockets) socket.destroy();
            await new Promise(resolve => peer.close(resolve));
            try {
                await db.query('DELETE FROM command_logs WHERE device_id = ANY($1)', [[device, otherDevice]]);
                await db.query('DELETE FROM devices WHERE device_id = ANY($1)', [[device, otherDevice]]);
                const left = await db.query('SELECT count(*)::int AS n FROM command_logs WHERE device_id = ANY($1)',
                    [[device, otherDevice]]);
                assert.equal(left.rows[0].n, 0);
            } finally {
                await db.close();
            }
        }
    });

    const subscribed = once(peer, 'subscribed', { signal: AbortSignal.timeout(5000) });
    const quiet = { info() {}, warn() {}, error: (...args) => console.error(...args) };
    app = startServer({ logger: quiet, env: {
        ...process.env, HEARTBEAT_ENABLED: 'false', HOST: '127.0.0.1', PORT: '0',
        MQTT_HOST: '127.0.0.1', MQTT_PORT: String(peer.address().port), MQTT_PROTOCOL: 'mqtt',
        MQTT_USERNAME: 'fallguard_backend', MQTT_PASSWORD: 'mock-peer-only',
    } });
    await once(app.server, 'listening');
    await subscribed;
    const url = `http://127.0.0.1:${app.server.address().port}`;

    const post = async (id, body) => {
        const response = await fetch(`${url}/api/devices/${id}/command`, { method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: response.status, json: await response.json() };
    };
    const until = async (predicate, label, timeout = 3000) => {
        const deadline = performance.now() + timeout;
        while (!(await predicate())) {
            if (performance.now() > deadline) throw new Error(`Timed out: ${label}`);
            await sleep(10);
        }
    };
    const stored = async commandId => (await db.query(
        `SELECT command_id, device_id, action, params, status, reason,
                created_at AT TIME ZONE 'UTC' AS created_at, expires_at AT TIME ZONE 'UTC' AS expires_at,
                sent_at AT TIME ZONE 'UTC' AS sent_at, acked_at AT TIME ZONE 'UTC' AS acked_at
         FROM command_logs WHERE command_id = $1`, [commandId])).rows[0];
    function deviceAck(topicDevice, body, { retain = false } = {}) {
        backendLink.write(packet.generate({ cmd: 'publish', topic: `fallguard/v1/devices/${topicDevice}/command_ack`,
            qos: 1, messageId: nextId++, retain, payload: JSON.stringify(body) }));
    }

    let commandId;
    await t.test('POST command: logged, published QoS 1 without retain, answered 202 SENT', async () => {
        const before = Date.now();
        const response = await post(device, { action: 'CONFIG_THRESHOLD', params: { impact_g: 3.0, inactivity_ms: 3000 } });
        assert.equal(response.status, 202);
        const { data } = response.json;
        commandId = data.command_id;
        assert.match(commandId, /^[0-9a-f-]{36}$/);
        assert.equal(data.status, 'SENT');
        assert.deepEqual(data.params, { impact_g: 3, inactivity_ms: 3000 });
        const createdAt = Date.parse(data.created_at);
        assert.ok(createdAt >= before - 1000 && createdAt <= Date.now() + 1000, 'created_at is UTC now');
        assert.equal(Date.parse(data.expires_at) - createdAt, 60000);
        assert.ok(Date.parse(data.sent_at) >= createdAt);
        const mine = published.filter(p => p.topic === `fallguard/v1/devices/${device}/commands`);
        assert.deepEqual(mine, [{ topic: `fallguard/v1/devices/${device}/commands`, qos: 1, retain: false, data: {
            command_id: commandId, device_id: device, action: 'CONFIG_THRESHOLD',
            params: { impact_g: 3, inactivity_ms: 3000 }, issued_at: data.created_at, expires_at: data.expires_at,
        } }]);
        const row = await stored(commandId);
        assert.equal(row.status, 'SENT');
        assert.equal(row.sent_at.toISOString(), data.sent_at);
        assert.equal(row.acked_at, null);
    });

    await t.test('command_ack: APPLIED stored once; duplicate, wrong device and retained acks ignored', async () => {
        deviceAck(otherDevice, { command_id: commandId, device_id: otherDevice, status: 'APPLIED' });
        deviceAck(device, { command_id: commandId, device_id: device, status: 'APPLIED' }, { retain: true });
        deviceAck(device, { command_id: commandId, device_id: otherDevice, status: 'APPLIED' });
        await sleep(200);
        assert.equal((await stored(commandId)).status, 'SENT');

        deviceAck(device, { command_id: commandId, device_id: device, status: 'APPLIED' });
        await until(async () => (await stored(commandId)).status === 'ACKED', 'ACKED');
        const acked = await stored(commandId);
        assert.ok(Math.abs(acked.acked_at.getTime() - Date.now()) < 5000, 'acked_at is UTC now');

        deviceAck(device, { command_id: commandId, device_id: device, status: 'REJECTED', reason: 'LATE' });
        deviceAck(device, { command_id: randomUUID(), device_id: device, status: 'APPLIED' });
        await sleep(200);
        assert.deepEqual(await stored(commandId), acked, 'first ack wins');
        const count = await db.query('SELECT count(*)::int AS n FROM command_logs WHERE device_id = $1', [device]);
        assert.equal(count.rows[0].n, 1, 'unknown ack creates no row');
    });

    await t.test('invalid body is 400 and unknown device is 404, both without row or publish', async () => {
        const publishes = published.length;
        assert.equal((await post(device, { action: 'REBOOT' })).json.error.code, 'INVALID_ACTION');
        const missing = await post(`${device}_ghost`, { action: 'FIND_DEVICE' });
        assert.equal(missing.status, 404);
        assert.equal(missing.json.error.code, 'DEVICE_NOT_FOUND');
        assert.equal(published.length, publishes);
        const count = await db.query('SELECT count(*)::int AS n FROM command_logs WHERE device_id LIKE $1', [`${device}%`]);
        assert.equal(count.rows[0].n, 1);
    });

    await t.test('history: lazy TIMEOUT for expired commands; a late ack still records the outcome', async () => {
        const expired = randomUUID();
        await db.query(`INSERT INTO command_logs (command_id, device_id, action, params, status, created_at, expires_at, sent_at)
            VALUES ($1, $2, 'FIND_DEVICE', '{}', 'SENT',
                    (now() AT TIME ZONE 'UTC') - interval '2 minutes', (now() AT TIME ZONE 'UTC') - interval '1 minute',
                    (now() AT TIME ZONE 'UTC') - interval '2 minutes')`, [expired, device]);
        const response = await (await fetch(`${url}/api/devices/${device}/commands`)).json();
        assert.deepEqual(response.data.map(c => [c.command_id, c.status]), [[commandId, 'ACKED'], [expired, 'TIMEOUT']]);
        assert.equal((await stored(expired)).status, 'TIMEOUT');
        deviceAck(device, { command_id: expired, device_id: device, status: 'REJECTED', reason: 'EXPIRED' });
        await until(async () => (await stored(expired)).status === 'REJECTED', 'late REJECTED');
        assert.equal((await stored(expired)).reason, 'EXPIRED');
    });

    await t.test('broker unavailable: command logged as FAILED and answered 503', async () => {
        await new Promise(resolve => {
            peer.close(resolve);
            for (const socket of peerSockets) socket.destroy();
        });
        await until(() => !app.mqttService.isConnected(), 'MQTT disconnected');
        const publishes = published.length;
        const response = await post(device, { action: 'CANCEL_ALARM', params: { event_id: 'evt-1' } });
        assert.equal(response.status, 503);
        assert.equal(response.json.error.code, 'MQTT_UNAVAILABLE');
        assert.equal(published.length, publishes);
        const failed = await db.query(`SELECT action, params, status, reason, sent_at FROM command_logs
            WHERE device_id = $1 AND action = 'CANCEL_ALARM'`, [device]);
        assert.deepEqual(failed.rows, [{ action: 'CANCEL_ALARM', params: { event_id: 'evt-1' }, status: 'FAILED',
            reason: 'PUBLISH_FAILED', sent_at: null }]);
    });
});
