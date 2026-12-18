// [SP2-BE-02] REST API SQL against a real, disposable PostgreSQL database with the baseline schema.
// Writes only rows whose device_id starts with a random test prefix and deletes them afterwards.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const express = require('express');
const { createApiRouter, apiErrorHandler } = require('../routes/api');
const { createDatabase } = require('../../database/db_helper');
const { localDate } = require('../controllers/eventController');

function call(port, method, urlPath) {
    return new Promise((resolve, reject) => {
        const request = http.request({ hostname: '127.0.0.1', port, path: urlPath, method }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => resolve({ status: response.statusCode,
                json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
            response.on('error', reject);
        });
        request.setTimeout(5000, () => request.destroy(new Error('API request timed out')));
        request.on('error', reject);
        request.end();
    });
}

test('real PostgreSQL: devices, telemetry, events of the local day and resolve', { timeout: 30000 }, async t => {
    const database = process.env.API_TEST_DB;
    assert.match(database || '', /^fallguard_api_[a-z0-9_]+$/, 'Set API_TEST_DB to a disposable database');
    assert.equal(process.env.POSTGRES_DB, database, 'Use the disposable API test database');
    assert.equal(process.env.DB_HOST, '127.0.0.1', 'Use a local disposable PostgreSQL server');

    const prefix = `apitest_${randomUUID().slice(0, 8)}`;
    const [online, stale, offline, empty] = ['online', 'stale', 'offline', 'empty'].map(s => `${prefix}_${s}`);
    const ids = [online, stale, offline, empty];
    const db = createDatabase(process.env, console, {
        connectionTimeoutMillis: 1500, statementTimeoutMillis: 2000, queryTimeoutMillis: 3000,
    });
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ db }));
    app.use('/api', apiErrorHandler());
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        try {
            await db.query('DELETE FROM telemetry_logs WHERE device_id = ANY($1)', [ids]);
            await db.query('DELETE FROM fall_events WHERE device_id = ANY($1)', [ids]);
            await db.query('DELETE FROM devices WHERE device_id = ANY($1)', [ids]);
        } finally {
            await db.close();
        }
    });

    await t.test('every pooled connection uses UTC even with a non-UTC database default', async () => {
        const connections = await Promise.all([1, 2].map(() => db.query(
            "SELECT current_setting('TimeZone') AS zone, pg_backend_pid() AS pid, pg_sleep(0.05)",
        )));
        assert.equal(new Set(connections.map(result => result.rows[0].pid)).size, 2);
        for (const result of connections) assert.equal(result.rows[0].zone, 'UTC');
    });

    const utcNow = "(statement_timestamp() AT TIME ZONE 'UTC')";
    await db.query(`INSERT INTO devices (device_id, battery_level, status, last_seen) VALUES
        ($1, 87, 'ONLINE', ${utcNow}),
        ($2, 55, 'ONLINE', ${utcNow} - interval '60 seconds'),
        ($3, 20, 'OFFLINE', ${utcNow} - interval '1 hour'),
        ($4, 100, 'OFFLINE', NULL)`, ids);

    await t.test('GET /api/devices derives OFFLINE from a stale ONLINE row', async () => {
        const response = await call(port, 'GET', '/api/devices');
        assert.equal(response.status, 200);
        const mine = response.json.data.filter(device => ids.includes(device.device_id));
        assert.deepEqual(mine.map(d => [d.device_id, d.status, d.battery_level]), [
            [empty, 'OFFLINE', 100], [offline, 'OFFLINE', 20], [online, 'ONLINE', 87], [stale, 'OFFLINE', 55],
        ]);
        const lastSeen = Date.parse(mine.find(d => d.device_id === online).last_seen);
        assert.ok(Math.abs(Date.now() - lastSeen) < 60_000, 'last_seen is returned as UTC');
        assert.equal(mine.find(d => d.device_id === empty).last_seen, null);
    });

    await t.test('GET /api/devices/:id/telemetry returns the newest 50 samples oldest-first', async () => {
        await db.query(`INSERT INTO telemetry_logs (device_id, ax, ay, az, svm, pitch, created_at)
            SELECT $1, n / 100.0, 0, 1, n, 0, TIMESTAMP '2026-11-08 10:00:00' + n * interval '2 seconds'
            FROM generate_series(1, 55) AS n`, [online]);
        const response = await call(port, 'GET', `/api/devices/${online}/telemetry`);
        assert.equal(response.status, 200);
        assert.deepEqual(response.json.meta, { device_id: online, limit: 50 });
        assert.deepEqual(response.json.data.map(p => p.svm), Array.from({ length: 50 }, (_, i) => i + 6));
        assert.equal(response.json.data[0].created_at, '2026-11-08T10:00:12.000Z');
        assert.equal(response.json.data.at(-1).created_at, '2026-11-08T10:01:50.000Z');

        const none = await call(port, 'GET', `/api/devices/${empty}/telemetry`);
        assert.equal(none.status, 200);
        assert.deepEqual(none.json.data, []);
        assert.equal((await call(port, 'GET', `/api/devices/${prefix}_missing/telemetry`)).status, 404);
    });

    let todayEventId;
    await t.test('GET /api/events uses Asia/Ho_Chi_Minh day boundaries', async () => {
        // Local day 2026-11-09 is [2026-11-08T17:00Z, 2026-11-09T17:00Z).
        await db.query(`INSERT INTO fall_events (device_id, svm_peak, created_at) VALUES
            ($1, 1.1, TIMESTAMP '2026-11-08 16:59:59.999'),
            ($1, 2.2, TIMESTAMP '2026-11-08 17:00:00'),
            ($1, 3.3, TIMESTAMP '2026-11-09 16:59:59.999'),
            ($1, 4.4, TIMESTAMP '2026-11-09 17:00:00')`, [online]);
        const response = await call(port, 'GET', '/api/events?date=2026-11-09');
        assert.equal(response.status, 200);
        assert.deepEqual(response.json.meta, { date: '2026-11-09', time_zone: 'Asia/Ho_Chi_Minh' });
        const mine = response.json.data.filter(event => event.device_id === online);
        assert.deepEqual(mine.map(e => [e.svm_peak, e.created_at]), [
            [3.3, '2026-11-09T16:59:59.999Z'], [2.2, '2026-11-08T17:00:00.000Z'],
        ]);

        // Default created_at must land in today's list: verifies the server stores UTC.
        const inserted = await db.query(`INSERT INTO fall_events (device_id, svm_peak)
            VALUES ($1, 5.5) RETURNING id`, [stale]);
        todayEventId = inserted.rows[0].id;
        const today = await call(port, 'GET', '/api/events');
        assert.equal(today.status, 200);
        assert.equal(today.json.meta.date, localDate(new Date()));
        const event = today.json.data.find(e => e.id === todayEventId);
        assert.ok(event, 'an event created now is listed for today');
        assert.equal(event.is_resolved, false);
        assert.ok(Math.abs(Date.now() - Date.parse(event.created_at)) < 60_000, 'created_at is UTC');
    });

    await t.test('POST /api/events/:id/resolve updates once, keeps the event, then is idempotent', async () => {
        const first = await call(port, 'POST', `/api/events/${todayEventId}/resolve`);
        assert.equal(first.status, 200);
        assert.equal(first.json.data.is_resolved, true);
        assert.equal(first.json.meta.already_resolved, false);
        const second = await call(port, 'POST', `/api/events/${todayEventId}/resolve`);
        assert.equal(second.status, 200);
        assert.equal(second.json.meta.already_resolved, true);
        assert.deepEqual(second.json.data, first.json.data);
        const { rows } = await db.query('SELECT is_resolved FROM fall_events WHERE id = $1', [todayEventId]);
        assert.deepEqual(rows, [{ is_resolved: true }]);
        assert.equal((await call(port, 'POST', '/api/events/2147483647/resolve')).status, 404);
    });
});
