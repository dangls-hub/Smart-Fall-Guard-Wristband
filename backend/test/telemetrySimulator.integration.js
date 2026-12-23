// Telemetry storage and POST /api/simulator/runs against a real, disposable PostgreSQL database.
// Run: TELEMETRY_TEST_DB=fallguard_telemetry_x POSTGRES_DB=fallguard_telemetry_x DB_HOST=127.0.0.1
//      npm run test:telemetry-postgres   (the database needs database/schema.sql from main or newer)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { createDatabase } = require('../../database/db_helper');
const { createTelemetryIngest } = require('../services/telemetryIngest');
const { createApiRouter, apiErrorHandler } = require('../routes/api');

const MIGRATIONS = ['001_fall_events_ingest.sql', '003_command_logs.sql', '004_simulator_runs.sql', '005_telemetry_extrema.sql']
    .map(name => path.resolve(__dirname, '../../database/migrations', name));
const quiet = { info() {}, warn() {}, error() {} };

test('telemetry and simulator runs are stored in PostgreSQL', { timeout: 60000 }, async t => {
    const database = process.env.TELEMETRY_TEST_DB;
    assert.match(database || '', /^fallguard_telemetry_[a-z0-9_]+$/, 'Set TELEMETRY_TEST_DB to a disposable database');
    assert.equal(process.env.POSTGRES_DB, database, 'Use the disposable telemetry test database');
    assert.equal(process.env.DB_HOST, '127.0.0.1', 'Use a local disposable PostgreSQL server');

    const db = createDatabase(process.env);
    // Idempotent migrations: applying them twice also proves they can be re-run safely.
    for (const file of MIGRATIONS) {
        const sql = fs.readFileSync(file, 'utf8');
        await db.query(sql);
        await db.query(sql);
    }
    const device = `tel_${randomUUID().slice(0, 8)}`;
    const runId = randomUUID();
    // One hook: cleanup must run before the pool closes (after hooks run in registration order).
    t.after(async () => {
        try {
            await db.query('DELETE FROM telemetry_logs WHERE device_id = $1', [device]);
            await db.query('DELETE FROM devices WHERE device_id = $1', [device]);
            await db.query('DELETE FROM simulator_runs WHERE run_id = $1', [runId]);
        } finally {
            await db.close();
        }
    });

    await t.test('telemetry for an unknown device creates the device and stores UTC time', async () => {
        const emitted = [];
        const at = new Date('2026-12-19T10:00:00.000Z');
        const ingest = createTelemetryIngest({ db, logger: quiet, now: () => at, emitTelemetry: s => emitted.push(s) });
        const topic = `fallguard/v1/devices/${device}/telemetry`;
        ingest.onMessage(topic, { device_id: device, ax: 0.1, ay: 0, az: 0.99, svm: 1, pitch: 5.7,
            svm_min: 0.32, svm_max: 3.51, sample_count: 100, impact_g: 2.8 }, {});
        ingest.onMessage(topic, { device_id: device, ax: 0.2, ay: 0.1, az: 0.9, svm: 0.93 }, {});
        await ingest.stop();
        assert.equal(emitted.length, 2);
        const { rows } = await db.query(`SELECT ax, ay, az, svm, pitch, created_at AT TIME ZONE 'UTC' AS created_at
            FROM telemetry_logs WHERE device_id = $1 ORDER BY id`, [device]);
        assert.equal(rows.length, 2);
        assert.deepEqual(rows.map(r => r.pitch), [5.7, null]);
        assert.equal(rows[0].created_at.toISOString(), at.toISOString());
        const devices = await db.query('SELECT 1 FROM devices WHERE device_id = $1', [device]);
        assert.equal(devices.rows.length, 1);
    });

    await t.test('GET /api/devices/:id/telemetry returns the stored samples', async () => {
        const post = await serve(t, db);
        const response = await fetch(`${post.base}/devices/${device}/telemetry`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(body.data.map(r => r.svm), [1, 0.93]);
        assert.deepEqual(body.data.map(({ svm_min, svm_max, sample_count, impact_g }) =>
            [svm_min, svm_max, sample_count, impact_g]), [[0.32, 3.51, 100, 2.8], [null, null, null, null]]);
    });

    await t.test('simulator runs are stored once in simulator_runs, never in hardware tables', async () => {
        const post = await serve(t, db);
        const run = { run_id: runId, source: 'simulator', samples: Array.from({ length: 30 }, (_, i) => ({
            device_id: device, source: 'simulator', run_id: runId, sample_index: i, elapsed_ms: i * 200,
            ax: 0, ay: 0, az: 1, svm: 1, pitch: 0, received: Date.now() })) };
        const first = await post.run(run);
        assert.equal(first.status, 201);
        assert.equal(first.body.status, 'STORED');
        const second = await post.run(run);
        assert.equal(second.status, 200);
        assert.equal(second.body.duplicate, true);
        const conflict = await post.run({ ...run, samples: run.samples.map(s => ({ ...s, device_id: `${device}_x` })) });
        assert.equal(conflict.status, 409);

        const { rows } = await db.query(`SELECT device_id, sample_count, jsonb_array_length(samples) AS n
            FROM simulator_runs WHERE run_id = $1`, [runId]);
        assert.deepEqual(rows, [{ device_id: device, sample_count: 30, n: 30 }]);
        const telemetry = await db.query('SELECT count(*)::int AS n FROM telemetry_logs WHERE device_id = $1', [device]);
        assert.equal(telemetry.rows[0].n, 2, 'simulator samples are not mixed into telemetry_logs');
    });
});

async function serve(t, db) {
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ db, logger: quiet }));
    app.use('/api', apiErrorHandler(quiet));
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections(); // fetch keeps sockets alive; do not wait for their timeout.
        server.close();
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    return {
        base,
        async run(body) {
            const response = await fetch(`${base}/simulator/runs`, { method: 'POST',
                headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
            return { status: response.status, body: await response.json() };
        },
    };
}
