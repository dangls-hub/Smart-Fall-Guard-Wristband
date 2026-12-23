// Opt-in: disposable database only. Own schemas are removed after every run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { createDatabase } = require('../../database/db_helper');

const read = name => readFileSync(path.resolve(__dirname, '../..', name), 'utf8');

test('event storage migrations and pinned transactions on real PostgreSQL', { timeout: 20000 }, async t => {
    const env = process.env;
    assert.match(env.STORAGE_TEST_DB || '', /^fallguard_storage_[a-z0-9_]+$/);
    assert.equal(env.POSTGRES_DB, env.STORAGE_TEST_DB);
    assert.equal(env.DB_HOST, '127.0.0.1');
    const admin = new Client({ host: env.DB_HOST, port: Number(env.DB_PORT),
        user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DB });
    const db = createDatabase(env);
    const suffix = randomUUID().replaceAll('-', '');
    const legacy = `legacy_${suffix}`;
    const fresh = `fresh_${suffix}`;
    await admin.connect();
    t.after(async () => {
        await db.close();
        try {
            await admin.query(`DROP SCHEMA IF EXISTS ${legacy} CASCADE; DROP SCHEMA IF EXISTS ${fresh} CASCADE`);
        } finally { await admin.end(); }
    });
    await admin.query(`CREATE SCHEMA ${legacy}; SET search_path TO ${legacy}`);
    await admin.query(read('backend/test/fixtures/schema-before-ingest.sql'));
    await admin.query("INSERT INTO devices (device_id) VALUES ('one'), ('two')");
    await admin.query("INSERT INTO fall_events (device_id, is_resolved, created_at) VALUES ('one', TRUE, '2026-01-01 10:00:00')");
    const before = (await admin.query('SELECT * FROM fall_events')).rows[0];
    const migrate = async () => {
        await admin.query(read('database/migrations/001_fall_events_ingest.sql'));
        await admin.query(read('database/migrations/002_event_storage.sql'));
        await admin.query(read('database/migrations/003_command_logs.sql'));
        await admin.query(read('database/migrations/004_simulator_runs.sql'));
        await admin.query(read('database/migrations/005_telemetry_extrema.sql'));
    };

    await t.test('migrate twice without changing historical events or inventing receive times', async () => {
        await migrate();
        await migrate();
        const after = (await admin.query('SELECT * FROM fall_events')).rows[0];
        for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key], key);
        assert.equal(after.event_id, null);
        assert.equal(after.occurred_at, null);
        assert.equal(after.received_at, null);
    });

    await t.test('identity isolates devices; legacy NULL IDs remain valid; default receive time is UTC', async () => {
        await admin.query("INSERT INTO fall_events (device_id, event_id) VALUES ('one', 'same'), ('two', 'same'), ('one', NULL), ('one', NULL)");
        await assert.rejects(admin.query("INSERT INTO fall_events (device_id, event_id) VALUES ('one', 'same')"), { code: '23505' });
        const { rows } = await admin.query("SELECT received_at AT TIME ZONE 'UTC' AS received FROM fall_events WHERE event_id = 'same'");
        for (const row of rows) assert.ok(Math.abs(Date.now() - row.received.getTime()) < 5000);
    });

    const describe = async schema => {
        // Make catalog pretty-printing independent of which schema is currently visible.
        await admin.query('SET search_path TO pg_catalog');
        return {
        columns: (await admin.query(`SELECT table_name, column_name, data_type, column_default, is_nullable
            FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position`, [schema])).rows,
        indexes: (await admin.query(`SELECT indexname, replace(indexdef, $1 || '.', '') AS definition
            FROM pg_indexes WHERE schemaname = $1 ORDER BY indexname`, [schema])).rows,
        };
    };
    await t.test('fresh schema matches migrated schema; rollback 002 preserves data and can be reapplied', async () => {
        await admin.query(`CREATE SCHEMA ${fresh}; SET search_path TO ${fresh}`);
        await admin.query(read('database/schema.sql'));
        // SERIAL defaults contain schema-qualified sequence names.
        const normalize = value => JSON.stringify(value).replaceAll(legacy, 'schema').replaceAll(fresh, 'schema');
        assert.equal(normalize(await describe(legacy)), normalize(await describe(fresh)));
        await admin.query(`SET search_path TO ${legacy}`);
        const count = (await admin.query('SELECT count(*) FROM fall_events')).rows;
        await admin.query(read('database/migrations/002_event_storage.down.sql'));
        assert.deepEqual((await admin.query('SELECT count(*) FROM fall_events')).rows, count);
        assert.equal((await admin.query("SELECT to_regclass('telemetry_logs_device_created_idx') AS idx")).rows[0].idx, null);
        await admin.query(read('database/migrations/002_event_storage.sql'));
        assert.equal(normalize(await describe(legacy)), normalize(await describe(fresh)));
    });

    const table = `${fresh}.devices`;
    await t.test('transaction pins a UTC connection, commits before resolving and closes escaped handles', async () => {
        let escaped;
        const pid = await db.transaction(async tx => {
            escaped = tx;
            const first = (await tx.query("SELECT pg_backend_pid() AS pid, current_setting('TimeZone') AS zone")).rows[0];
            await tx.query(`INSERT INTO ${table} (device_id) VALUES ($1)`, ['committed']);
            assert.equal((await admin.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '0');
            assert.equal((await tx.query('SELECT pg_backend_pid() AS pid')).rows[0].pid, first.pid);
            assert.equal(first.zone, 'UTC');
            return first.pid;
        });
        assert.equal(typeof pid, 'number');
        assert.equal((await admin.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '1');
        await assert.rejects(escaped.query('SELECT 1'), /Transaction has ended/);
    });

    await t.test('SQL, callback and deferred commit failures rollback; later transactions work', async () => {
        await assert.rejects(db.transaction(async tx => {
            await tx.query(`INSERT INTO ${table} (device_id) VALUES ('sql_failure')`);
            await tx.query('SELECT 1/0');
        }), { code: '22012' });
        const original = new Error('callback failed');
        await assert.rejects(db.transaction(async tx => {
            await tx.query(`INSERT INTO ${table} (device_id) VALUES ('callback_failure')`);
            throw original;
        }), error => error === original);
        await assert.rejects(db.transaction(async tx => {
            await tx.query(`INSERT INTO ${table} (device_id) VALUES ('swallowed')`);
            await tx.query('SELECT 1/0').catch(() => {});
        }), /Transaction was rolled back/);
        await admin.query(`CREATE TABLE ${fresh}.deferred (id INT UNIQUE DEFERRABLE INITIALLY DEFERRED)`);
        await assert.rejects(db.transaction(async tx => {
            await tx.query(`INSERT INTO ${fresh}.deferred VALUES (1), (1)`);
        }), { code: '23505' });
        assert.deepEqual((await admin.query(`SELECT device_id FROM ${table}`)).rows, [{ device_id: 'committed' }]);
        assert.equal((await admin.query(`SELECT count(*) FROM ${fresh}.deferred`)).rows[0].count, '0');
        assert.equal(await db.transaction(async tx => (await tx.query('SELECT 42 AS n')).rows[0].n), 42);
    });

    await t.test('close waits for accepted transactions while rejecting new work', async () => {
        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        const job = db.transaction(async tx => {
            await tx.query(`INSERT INTO ${table} (device_id) VALUES ('shutdown')`);
            entered.resolve();
            await release.promise;
            await tx.query('SELECT 1');
        });
        await entered.promise;
        const closing = db.close();
        const rejected = Promise.all([
            assert.rejects(db.query('SELECT 1'), /Database is closed/),
            assert.rejects(db.transaction(() => {}), /Database is closed/),
        ]);
        release.resolve();
        await Promise.all([job, closing, rejected]);
        assert.equal((await admin.query(`SELECT count(*) FROM ${table} WHERE device_id = 'shutdown'`)).rows[0].count, '1');
        await db.close();
    });
});
