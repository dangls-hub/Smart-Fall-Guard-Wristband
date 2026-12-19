const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('../../database/db_helper');
const { Pool } = require('pg');

const env = { DB_HOST: '127.0.0.1', DB_PORT: '5432', POSTGRES_DB: 'test_db',
    POSTGRES_USER: 'test_user', POSTGRES_PASSWORD: 'unit-test-only' };

test('database rejects missing settings without exposing credentials', () => {
    for (const key of Object.keys(env)) {
        assert.throws(() => createDatabase({ ...env, [key]: '' }), error =>
            error.message.includes(key) && !error.message.includes(env.POSTGRES_PASSWORD));
    }
});

test('database rejects invalid ports before opening a connection', () => {
    for (const port of ['0', '65536', '5432x', '1.5', '-1']) {
        assert.throws(() => createDatabase({ ...env, DB_PORT: port }), /DB_PORT/);
    }
});

test('unused database can close repeatedly and rejects queries after closing', async () => {
    const db = createDatabase(env);
    await Promise.all([db.close(), db.close()]);
    await assert.rejects(db.query('SELECT 1'), /closed/i);
});

test('rollback failure discards the client and preserves the original callback error', async t => {
    const original = new Error('callback error');
    const calls = [];
    let discarded;
    t.mock.method(Pool.prototype, 'connect', async () => ({
        async query(sql) {
            calls.push(sql);
            if (sql === 'ROLLBACK') throw new Error('connection lost');
            return { command: sql };
        },
        release(value) { discarded = value; },
    }));
    const db = createDatabase(env);
    try {
        await assert.rejects(db.transaction(async () => { throw original; }), error => error === original);
        assert.deepEqual(calls, ['BEGIN', 'ROLLBACK']);
        assert.equal(discarded, true);
    } finally { await db.close(); }
});

test('invalid callbacks and connection acquisition failures reject without running work', async t => {
    const failure = new Error('connection unavailable');
    t.mock.method(Pool.prototype, 'connect', async () => { throw failure; });
    const db = createDatabase(env);
    try {
        await assert.rejects(db.transaction(null), /requires a callback/);
        await assert.rejects(db.transaction(() => assert.fail('must not execute')), error => error === failure);
    } finally { await db.close(); }
    await assert.rejects(db.transaction(() => {}), /Database is closed/);
});
