const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { Pool } = require('pg');
const { startServer } = require('../server');

test('shutdown drains an HTTP request spanning two queries before closing the pool', { timeout: 10000 }, async t => {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let queries = 0;
    let poolClosed = false;
    t.mock.method(Pool.prototype, 'query', async () => {
        queries++;
        if (queries === 1) {
            entered.resolve();
            await release.promise;
            return { rows: [{ exists: 1 }] };
        }
        assert.equal(poolClosed, false);
        return { rows: [{ id: 1, svm: 1 }] };
    });
    t.mock.method(Pool.prototype, 'end', async () => { poolClosed = true; });
    const app = startServer({ env: {
        HOST: '127.0.0.1', PORT: '0',
        MQTT_HOST: '127.0.0.1', MQTT_PORT: '1', MQTT_PROTOCOL: 'mqtt',
        MQTT_USERNAME: 'test', MQTT_PASSWORD: 'test',
        DB_HOST: '127.0.0.1', DB_PORT: '5432', POSTGRES_DB: 'test',
        POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test',
    }, logger: { info() {}, warn() {}, error() {} } });
    t.after(async () => {
        release.resolve();
        await app.shutdown();
    });
    await once(app.server, 'listening');
    const response = new Promise((resolve, reject) => {
        const request = http.get({ hostname: '127.0.0.1', port: app.server.address().port,
            path: '/api/devices/demo/telemetry', agent: false }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('error', reject);
            res.on('end', () => resolve({ status: res.statusCode,
                body: JSON.parse(Buffer.concat(chunks).toString()) }));
        });
        request.on('error', reject);
    });
    await entered.promise;
    const shutdown = app.shutdown();
    // Give shutdown a turn to close the pool if it does not wait for HTTP.
    await new Promise(setImmediate);
    release.resolve();
    assert.deepEqual(await response, { status: 200,
        body: { data: [{ id: 1, svm: 1 }], meta: { device_id: 'demo', limit: 50 } } });
    await shutdown;
    assert.equal(queries, 2);
    assert.equal(poolClosed, true);
});
