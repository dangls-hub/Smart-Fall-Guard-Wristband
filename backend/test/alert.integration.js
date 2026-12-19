// [SP2-BE-01] End to end through server.js: MQTT alert → PostgreSQL → event_ack → Socket.io.
// [SP3-BE-01] Also checks Telegram notifications and buttons against a fake Bot API (no network).
// Real PostgreSQL (disposable database), real MQTT.js client and Socket.io client/server.
// The broker is a loopback TCP peer speaking MQTT; Mosquitto auth/TLS is tested separately.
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
const { io: connectClient } = require('socket.io-client');
const { startServer } = require('../server');
const { createDatabase } = require('../../database/db_helper');
const { FALL_EVENT } = require('../services/socketService');

const MIGRATION = path.resolve(__dirname, '../../database/migrations/001_fall_events_ingest.sql');

function percentile(sorted, p) {
    return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

test('alert ingest end to end with PostgreSQL, event_ack and Socket.io', { timeout: 60000 }, async t => {
    const database = process.env.ALERT_TEST_DB;
    assert.match(database || '', /^fallguard_alert_[a-z0-9_]+$/, 'Set ALERT_TEST_DB to a disposable database');
    assert.equal(process.env.POSTGRES_DB, database, 'Use the disposable alert test database');
    assert.equal(process.env.DB_HOST, '127.0.0.1', 'Use a local disposable PostgreSQL server');

    const device = `alert_${randomUUID().slice(0, 8)}`;
    const otherDevice = `${device}_other`;
    const db = createDatabase(process.env);
    // Idempotent migration: applying it on every run also proves it can be re-run safely.
    const migration = fs.readFileSync(MIGRATION, 'utf8');
    await db.query(migration);
    await db.query(migration);

    const peerSockets = new Set();
    const acks = [];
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
                acks.push({ topic: message.topic, qos: message.qos, retain: message.retain,
                    data: JSON.parse(message.payload.toString('utf8')) });
                if (message.qos === 1) socket.write(packet.generate({ cmd: 'puback', messageId: message.messageId }));
                peer.emit('ack');
            } else if (message.cmd === 'pingreq') {
                socket.write(packet.generate({ cmd: 'pingresp' }));
            }
        });
    });
    peer.listen(0, '127.0.0.1');
    await once(peer, 'listening');

    let app;
    const clients = [];
    t.after(async () => {
        for (const client of clients) client.close();
        try {
            await app?.shutdown();
        } finally {
            for (const socket of peerSockets) socket.destroy();
            await new Promise(resolve => peer.close(resolve));
            try {
                await db.query('DELETE FROM fall_events WHERE device_id = ANY($1)', [[device, otherDevice]]);
                await db.query('DELETE FROM devices WHERE device_id = ANY($1)', [[device, otherDevice]]);
            } finally {
                await db.close();
            }
        }
    });

    const subscribed = once(peer, 'subscribed', { signal: AbortSignal.timeout(5000) });
    const quiet = { info() {}, warn() {}, error: (...args) => console.error(...args) };
    // Fake Bot API: never reaches Telegram even if the local .env holds a real token.
    const telegramSends = [];
    const telegramCalls = [];
    const fakeTelegram = async (requestUrl, init) => {
        const method = requestUrl.split('/').at(-1);
        const body = JSON.parse(init.body);
        telegramCalls.push({ method, body });
        if (method === 'sendMessage') telegramSends.push(body);
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    };
    app = startServer({ logger: quiet, webhookDeps: { fetch: fakeTelegram, polling: false }, env: {
        ...process.env, HEARTBEAT_ENABLED: 'false', HOST: '127.0.0.1', PORT: '0',
        CORS_ORIGIN: 'http://test.local',
        MQTT_HOST: '127.0.0.1', MQTT_PORT: String(peer.address().port), MQTT_PROTOCOL: 'mqtt',
        MQTT_USERNAME: 'fallguard_backend', MQTT_PASSWORD: 'mock-peer-only',
        TELEGRAM_BOT_TOKEN: `123456:${'x'.repeat(35)}`, TELEGRAM_CHAT_ID: '-100777',
        SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', ALERT_EMAIL_TO: '',
    } });
    await once(app.server, 'listening');
    await subscribed;
    const url = `http://127.0.0.1:${app.server.address().port}`;

    async function dashboard(deviceId) {
        const client = connectClient(url, { transports: ['websocket'], reconnection: false });
        clients.push(client);
        await once(client, 'connect');
        assert.deepEqual(await client.timeout(2000).emitWithAck('device:join', deviceId), { ok: true });
        return client;
    }
    const watcher = await dashboard(device);
    const bystander = await dashboard(otherDevice);
    const seen = [];
    const strangers = [];
    watcher.on(FALL_EVENT, event => seen.push({ event, at: performance.now() }));
    bystander.on(FALL_EVENT, event => strangers.push(event));

    const topic = id => `fallguard/v1/devices/${id}/alert`;
    function sendAlert(eventId, overrides = {}, { retain = false } = {}) {
        const body = { event_id: eventId, device_id: device, event: 'FALL_CONFIRMED', source: 'simulator',
            boot_id: 'boot-it', uptime_ms: 25000, occurred_at: null, svm_peak: 3.42, pitch: 68.0, ...overrides };
        const sentAt = performance.now();
        backendLink.write(packet.generate({ cmd: 'publish', topic: topic(device), qos: 1,
            messageId: nextId++, retain, payload: JSON.stringify(body) }));
        return sentAt;
    }
    const until = async (predicate, label, timeout = 3000) => {
        const deadline = performance.now() + timeout;
        while (!predicate()) {
            if (performance.now() > deadline) throw new Error(`Timed out: ${label}`);
            await sleep(5);
        }
    };
    const rows = async eventId => (await db.query(
        `SELECT device_id, event_id, source, boot_id, uptime_ms::float8 AS uptime_ms, svm_peak, pitch_angle,
                occurred_at, received_at, is_resolved FROM fall_events WHERE device_id = $1 AND event_id = $2`,
        [device, eventId])).rows;

    await t.test('new alert: stored, acknowledged after commit, emitted to the device room only', async () => {
        const eventId = randomUUID();
        const before = Date.now();
        sendAlert(eventId, { occurred_at: '2026-12-18T10:00:00.000Z' });
        await until(() => seen.length === 1 && acks.length === 1, 'first alert');
        const stored = await rows(eventId);
        assert.equal(stored.length, 1);
        assert.deepEqual({ ...stored[0], received_at: undefined, occurred_at: undefined }, {
            device_id: device, event_id: eventId, source: 'simulator', boot_id: 'boot-it', uptime_ms: 25000,
            svm_peak: 3.42, pitch_angle: 68, is_resolved: false, received_at: undefined, occurred_at: undefined,
        });
        assert.deepEqual(acks[0], { topic: `fallguard/v1/devices/${device}/event_ack`, qos: 1, retain: false,
            data: { event_id: eventId, status: 'STORED' } });
        const { event } = seen[0];
        assert.equal(event.event_id, eventId);
        assert.equal(event.device_id, device);
        assert.equal(event.occurred_at, '2026-12-18T10:00:00.000Z');
        const receivedAt = Date.parse(event.received_at);
        assert.ok(receivedAt >= before - 1000 && receivedAt <= Date.now() + 1000, 'received_at is UTC now');
        assert.equal(event.is_resolved, false);
        assert.deepEqual(strangers, []);
        // REST returns the same shape, so a reconnecting dashboard can reload it.
        const today = await (await fetch(`${url}/api/events`)).json();
        assert.deepEqual(today.data.find(e => e.event_id === eventId), event);
        await until(() => telegramSends.length === 1, 'Telegram alert');
        assert.equal(telegramSends[0].chat_id, '-100777');
        assert.equal(telegramSends[0].reply_markup.inline_keyboard[0][0].callback_data, `fg:s:${event.id}`);
        assert.match(telegramSends[0].text, new RegExp(`<code>${device}</code>`));
    });

    await t.test('duplicate event_id: one row, re-acknowledged, no second dashboard alert', async () => {
        const eventId = randomUUID();
        sendAlert(eventId);
        await until(() => seen.length === 2 && acks.length === 2, 'original');
        sendAlert(eventId, { svm_peak: 9.9 });
        sendAlert(eventId);
        await until(() => acks.length === 4, 'duplicate ACKs');
        await sleep(100);
        assert.equal(seen.length, 2);
        assert.deepEqual(acks.slice(2).map(a => a.data), [
            { event_id: eventId, status: 'STORED' }, { event_id: eventId, status: 'STORED' }]);
        const stored = await rows(eventId);
        assert.equal(stored.length, 1);
        assert.equal(stored[0].svm_peak, 3.42, 'the first stored copy is kept');
        assert.equal(telegramSends.length, 2, 'Telegram only for the new event, not for duplicates');
    });

    await t.test('Telegram button resolves the stored event once in PostgreSQL', async () => {
        const id = seen[0].event.id;
        const press = (data, chatId = -100777) => app.webhookAlert.handleUpdate({ update_id: 1, callback_query: {
            id: `cq-${telegramCalls.length}`, data, from: { id: 5, first_name: 'Lan' },
            message: { message_id: 9, chat: { id: chatId } } } });
        await press(`fg:f:${id}`, -100888); // Not the configured chat.
        assert.equal((await db.query('SELECT is_resolved FROM fall_events WHERE id = $1', [id])).rows[0].is_resolved, false);
        await press(`fg:f:${id}`);
        assert.equal((await db.query('SELECT is_resolved FROM fall_events WHERE id = $1', [id])).rows[0].is_resolved, true);
        await press(`fg:s:${id}`);
        const answers = telegramCalls.filter(c => c.method === 'answerCallbackQuery').map(c => c.body.text);
        assert.deepEqual(answers, ['Chat này không được phép xử lý cảnh báo.', 'Đã ghi nhận: báo nhầm.',
            'Sự kiện đã được xử lý trước đó.']);
        const rest = await (await fetch(`${url}/api/events/${id}/resolve`, { method: 'POST' })).json();
        assert.equal(rest.meta.already_resolved, true);
    });

    await t.test('retained or invalid alerts are neither stored nor acknowledged', async () => {
        const retainedId = randomUUID();
        const invalidId = randomUUID();
        sendAlert(retainedId, {}, { retain: true });
        sendAlert(invalidId, { device_id: otherDevice });
        sendAlert(randomUUID(), { event: 'NOT_A_FALL' });
        await sleep(300);
        assert.equal(acks.length, 4);
        assert.equal(seen.length, 2);
        assert.deepEqual(await rows(retainedId), []);
        assert.deepEqual(await rows(invalidId), []);
    });

    await t.test('processing time MQTT publish → Socket.io delivery over 30 alerts is < 100 ms', async () => {
        const latencies = [];
        for (let i = 0; i < 30; i++) {
            const count = seen.length;
            const sentAt = sendAlert(randomUUID());
            await until(() => seen.length === count + 1, `alert ${i}`);
            latencies.push(seen.at(-1).at - sentAt);
        }
        const sorted = [...latencies].sort((a, b) => a - b);
        const mean = latencies.reduce((sum, value) => sum + value, 0) / latencies.length;
        const stats = { n: latencies.length, mean: +mean.toFixed(1), p95: +percentile(sorted, 95).toFixed(1),
            max: +sorted.at(-1).toFixed(1), min: +sorted[0].toFixed(1) };
        t.diagnostic(`MQTT→socket latency ms ${JSON.stringify(stats)}`);
        assert.ok(stats.max < 100, `max ${stats.max} ms`);
    });
});
