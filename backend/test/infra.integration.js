// SP4-INF-01. Run against a disposable local TLS broker and PostgreSQL database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const mqtt = require('mqtt');
const { startServer } = require('../server');
const { readConfig } = require('../services/mqttService');
const { createDatabase } = require('../../database/db_helper');

const ids = Array.from({ length: 50 }, (_, i) => `nam_load_${String(i + 1).padStart(2, '0')}`);
const topic = (id, name) => `fallguard/v1/devices/${id}/${name}`;
const logger = { info() {}, warn() {}, error() {} };

async function until(check, description) {
    const deadline = performance.now() + 5000;
    do {
        const result = await check();
        if (result) return result;
        await delay(20);
    } while (performance.now() < deadline);
    assert.fail(description);
}

test('Mosquitto TLS: 50 simultaneous clients, 10 LWT disconnects, 10 offline events', { timeout: 60000 }, async t => {
    const env = process.env;
    assert.match(env.POSTGRES_DB ?? '', /^fallguard_infra_[a-z0-9_]+$/);
    assert.equal(env.DB_HOST, '127.0.0.1');
    const options = readConfig(env);
    assert.equal(options.host, '127.0.0.1');
    assert.equal(options.protocol, 'mqtts');
    assert.ok(env.MQTT_LOAD_PASSWORD, 'Set the disposable device-account password');

    const db = createDatabase(env);
    const clients = [];
    const app = startServer({ env: { ...env, HOST: '127.0.0.1', PORT: '0', HEARTBEAT_ENABLED: 'true',
        TELEGRAM_BOT_TOKEN: '', ALERT_EMAIL_TO: '' }, logger });
    t.after(async () => {
        try { await Promise.all(clients.map(client => client.endAsync(true))); }
        finally {
            try { await app.shutdown(); }
            finally { await db.close(); }
        }
    });

    async function connect(id) {
        const client = mqtt.connect({ ...options, reconnectPeriod: 0, username: id,
            password: env.MQTT_LOAD_PASSWORD, clientId: `infra-${randomUUID()}`,
            will: { topic: topic(id, 'status'), qos: 1, retain: true,
                payload: JSON.stringify({ device_id: id, status: 'OFFLINE', reason: 'UNEXPECTED_DISCONNECT' }) } });
        clients.push(client);
        await once(client, 'connect', { signal: AbortSignal.timeout(5000) });
        client.on('error', () => {});
        return client;
    }
    const online = (client, id) => client.publishAsync(topic(id, 'status'),
        JSON.stringify({ device_id: id, status: 'ONLINE' }), { qos: 1, retain: true });
    const readDevice = async id => (await db.query('SELECT status, last_seen FROM devices WHERE device_id = $1', [id])).rows[0];
    assert.equal((await db.query('SELECT count(*) FROM devices')).rows[0].count, '0', 'Use a fresh test database');

    const fleet = await Promise.all(ids.map(connect));
    for (let i = 0; i < 3; i++) {
        await Promise.all(fleet.map((client, index) => online(client, ids[index])));
        await until(async () => (await db.query("SELECT count(*) FROM devices WHERE status = 'ONLINE' AND device_id = ANY($1)", [ids])).rows[0].count === '50', '50 devices must be online');
        if (i === 0) t.diagnostic('50 authenticated devices ONLINE; sampling window begins');
        await delay(5000);
    }

    const times = [];
    for (let i = 0; i < 10; i++) {
        const client = fleet[i];
        const id = ids[i];
        const previous = (await readDevice(id)).last_seen.getTime();
        await online(client, id);
        const before = await until(async () => {
            const row = await readDevice(id);
            return row.status === 'ONLINE' && row.last_seen.getTime() > previous && row;
        }, 'Fresh heartbeat before disconnect');
        const start = performance.now();
        client.stream.destroy();
        const after = await until(async () => {
            const row = await readDevice(id);
            return row.status === 'OFFLINE' && row;
        }, 'LWT should mark the device offline');
        times.push(performance.now() - start);
        assert.equal(after.last_seen.getTime(), before.last_seen.getTime());
    }
    t.diagnostic(`LWT 10/10, min ${Math.min(...times).toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms`);

    const id = ids[0];
    const device = await connect(id);
    await device.subscribeAsync(topic(id, 'event_ack'), { qos: 1 });
    const receipts = new Map();
    device.on('message', (_topic, payload) => {
        const { event_id: eventId, status } = JSON.parse(payload.toString());
        if (status === 'STORED') receipts.set(eventId, (receipts.get(eventId) ?? 0) + 1);
    });
    const occurredAt = new Date(Date.now() - 300_000).toISOString();
    const events = Array.from({ length: 10 }, () => ({ device_id: id, event_id: randomUUID(),
        event: 'FALL_CONFIRMED', source: 'simulator', occurred_at: occurredAt, svm_peak: 3.4 }));
    for (let batch = 1; batch <= 2; batch++) {
        await Promise.all(events.map(event => device.publishAsync(topic(id, 'sync'), JSON.stringify(event), { qos: 1 })));
        await until(() => events.every(event => receipts.get(event.event_id) >= batch), 'Every replay requires a STORED receipt');
    }
    const { rows } = await db.query(`SELECT is_synced, occurred_at AT TIME ZONE 'UTC' AS occurred,
        received_at AT TIME ZONE 'UTC' AS received FROM fall_events WHERE device_id = $1`, [id]);
    assert.equal(rows.length, 10);
    for (const row of rows) {
        assert.equal(row.is_synced, true);
        assert.equal(row.occurred.toISOString(), occurredAt);
        assert.ok(row.received > row.occurred);
    }
    t.diagnostic('Sync 10/10 stored exactly once, 20 STORED receipts for two sends');
});
