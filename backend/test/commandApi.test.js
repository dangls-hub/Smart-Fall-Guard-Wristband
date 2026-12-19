const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const express = require('express');
const { createApiRouter, apiErrorHandler } = require('../routes/api');
const { createCommandService } = require('../services/commandService');

// POST /api/devices/:id/command and GET /api/devices/:id/commands over real HTTP with a
// scripted database and publish double. Real PostgreSQL: test/command.integration.js.
const COMMAND_ID = '0f7c2a8e-5b1d-4a0c-9d55-1c2b3a4d5e6f';
const CREATED = new Date('2026-12-19T10:00:00.000Z');

function storedRow(values, overrides = {}) {
    return { command_id: values[0], device_id: values[1], action: values[2], params: JSON.parse(values[3]),
        status: 'PENDING', reason: null, created_at: CREATED, expires_at: new Date(CREATED.getTime() + 60000),
        sent_at: null, acked_at: null, ...overrides };
}

function harness({ deviceExists = true, publishFails = false, connected = true, dbError } = {}) {
    const calls = { order: [], queries: [], published: [], errors: [] };
    let inserted;
    const db = {
        async query(text, values) {
            calls.queries.push({ text, values });
            if (dbError) throw dbError;
            if (/^\s*INSERT INTO command_logs/.test(text)) {
                calls.order.push('insert');
                if (!deviceExists) return { rows: [] };
                inserted = storedRow(values);
                return { rows: [inserted] };
            }
            if (/SET sent_at/.test(text)) {
                calls.order.push('sent');
                return { rows: [{ ...inserted, status: 'SENT', sent_at: new Date('2026-12-19T10:00:00.015Z') }] };
            }
            if (/SET status = 'FAILED'/.test(text)) {
                calls.order.push('failed');
                return { rows: [] };
            }
            if (/^\s*SELECT 1 FROM devices/.test(text)) return { rows: deviceExists ? [{ '?column?': 1 }] : [] };
            if (/SET status = 'TIMEOUT'/.test(text)) {
                calls.order.push('timeout');
                return { rows: [] };
            }
            if (/FROM command_logs/.test(text)) {
                calls.order.push('list');
                return { rows: [storedRow([COMMAND_ID, 'esp32_001', 'FIND_DEVICE', '{}'], { status: 'ACKED' })] };
            }
            throw new Error('unexpected SQL');
        },
    };
    const logger = { info() {}, warn() {}, error: (...args) => calls.errors.push(args.join(' ')) };
    const commands = createCommandService({ db, logger, newId: () => COMMAND_ID, isConnected: () => connected,
        publish: async (topic, data, options) => {
            calls.order.push('publish');
            calls.published.push({ topic, data, options });
            if (publishFails) throw new Error('[MQTT] Publish failed (ECONNRESET)');
        } });
    return { db, commands, logger, calls };
}

async function startApi(t, { db, commands, logger }) {
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ db, commands, logger }));
    app.use('/api', apiErrorHandler(logger));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    return server.address().port;
}

function call(port, method, path, body) {
    return new Promise((resolve, reject) => {
        const request = http.request({ hostname: '127.0.0.1', port, path, method,
            headers: body === undefined ? {} : { 'Content-Type': 'application/json' } }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                resolve({ status: response.statusCode, text, json: text ? JSON.parse(text) : undefined });
            });
            response.on('error', reject);
        });
        request.setTimeout(2000, () => request.destroy(new Error('API request timed out')));
        request.on('error', reject);
        request.end(typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body));
    });
}

test('POST command: 202 with command_id; row inserted before the QoS 1 publish', async t => {
    const h = harness();
    const port = await startApi(t, h);
    const response = await call(port, 'POST', '/api/devices/esp32_001/command',
        { action: 'CONFIG_THRESHOLD', params: { impact_g: 3.0 } });
    assert.equal(response.status, 202);
    assert.deepEqual(response.json, { data: {
        command_id: COMMAND_ID, device_id: 'esp32_001', action: 'CONFIG_THRESHOLD', params: { impact_g: 3 },
        status: 'SENT', reason: null, created_at: '2026-12-19T10:00:00.000Z',
        expires_at: '2026-12-19T10:01:00.000Z', sent_at: '2026-12-19T10:00:00.015Z', acked_at: null,
    } });
    assert.deepEqual(h.calls.order, ['insert', 'publish', 'sent']);
    assert.deepEqual(h.calls.published, [{ topic: 'fallguard/v1/devices/esp32_001/commands', options: { qos: 1 },
        data: { command_id: COMMAND_ID, device_id: 'esp32_001', action: 'CONFIG_THRESHOLD',
            params: { impact_g: 3 }, issued_at: '2026-12-19T10:00:00.000Z',
            expires_at: '2026-12-19T10:01:00.000Z' } }]);
});

test('POST command: validation matrix answers 400 without touching database or MQTT', async t => {
    const h = harness();
    const port = await startApi(t, h);
    const cases = [
        ['/api/devices/bad%2Fid/command', { action: 'FIND_DEVICE' }, 'INVALID_DEVICE_ID'],
        [`/api/devices/${'x'.repeat(65)}/command`, { action: 'FIND_DEVICE' }, 'INVALID_DEVICE_ID'],
        // express.json() leaves {} when there is no JSON body.
        ['/api/devices/esp32_001/command', undefined, 'INVALID_ACTION'],
        ['/api/devices/esp32_001/command', [], 'INVALID_COMMAND'],
        ['/api/devices/esp32_001/command', { action: 'FIND_DEVICE', device_id: 'esp32_002' }, 'INVALID_COMMAND'],
        ['/api/devices/esp32_001/command', {}, 'INVALID_ACTION'],
        ['/api/devices/esp32_001/command', { action: 'REBOOT' }, 'INVALID_ACTION'],
        ['/api/devices/esp32_001/command', { action: 'FIND_DEVICE', params: { beeps: 3 } }, 'INVALID_PARAMS'],
        ['/api/devices/esp32_001/command', { action: 'CANCEL_ALARM', params: { event_id: 'a b' } }, 'INVALID_PARAMS'],
        ['/api/devices/esp32_001/command', { action: 'CONFIG_THRESHOLD', params: {} }, 'INVALID_PARAMS'],
        ['/api/devices/esp32_001/command', { action: 'CONFIG_THRESHOLD', params: { impact_g: 9 } }, 'INVALID_PARAMS'],
        ['/api/devices/esp32_001/command', { action: 'CONFIG_THRESHOLD', params: { impact_g: 3, x: 1 } }, 'INVALID_PARAMS'],
    ];
    for (const [path, body, code] of cases) {
        const response = await call(port, 'POST', path, body);
        assert.equal(response.status, 400, `${path} ${JSON.stringify(body)}`);
        assert.equal(response.json.error.code, code, `${path} ${JSON.stringify(body)}`);
    }
    const broken = await call(port, 'POST', '/api/devices/esp32_001/command', '{"action":');
    assert.equal(broken.status, 400);
    assert.equal(broken.json.error.code, 'INVALID_JSON');
    assert.equal(h.calls.queries.length, 0);
    assert.equal(h.calls.published.length, 0);
});

test('POST command: unknown device is 404 and nothing is published', async t => {
    const h = harness({ deviceExists: false });
    const port = await startApi(t, h);
    const response = await call(port, 'POST', '/api/devices/ghost/command', { action: 'FIND_DEVICE' });
    assert.equal(response.status, 404);
    assert.equal(response.json.error.code, 'DEVICE_NOT_FOUND');
    assert.deepEqual(h.calls.order, ['insert']);
});

test('POST command: publish failure or disconnected broker marks FAILED and answers 503', async t => {
    for (const options of [{ publishFails: true }, { connected: false }]) {
        const h = harness(options);
        const port = await startApi(t, h);
        const response = await call(port, 'POST', '/api/devices/esp32_001/command', { action: 'CANCEL_ALARM' });
        assert.equal(response.status, 503);
        assert.equal(response.json.error.code, 'MQTT_UNAVAILABLE');
        assert.equal(h.calls.order.at(-1), 'failed');
        assert.equal(h.calls.order[0], 'insert');
        assert.doesNotMatch(response.text, /ECONNRESET|command_logs/);
    }
});

test('POST command: database errors reuse the shared 503/500 mapping; no database is 503', async t => {
    const down = harness({ dbError: Object.assign(new Error('connect ECONNREFUSED 10.0.0.1'), { code: 'ECONNREFUSED' }) });
    let port = await startApi(t, down);
    let response = await call(port, 'POST', '/api/devices/esp32_001/command', { action: 'FIND_DEVICE' });
    assert.equal(response.status, 503);
    assert.equal(response.json.error.code, 'DATABASE_UNAVAILABLE');
    assert.equal(down.calls.published.length, 0);

    const missingTable = harness({ dbError: Object.assign(new Error('relation "command_logs"'), { code: '42P01' }) });
    port = await startApi(t, missingTable);
    response = await call(port, 'POST', '/api/devices/esp32_001/command', { action: 'FIND_DEVICE' });
    assert.equal(response.status, 500);
    assert.equal(response.json.error.code, 'INTERNAL_ERROR');
    assert.doesNotMatch(response.text, /command_logs/);

    port = await startApi(t, { db: undefined, commands: undefined, logger: { info() {}, warn() {}, error() {} } });
    for (const [method, path, body] of [['POST', '/api/devices/esp32_001/command', { action: 'FIND_DEVICE' }],
        ['GET', '/api/devices/esp32_001/commands']]) {
        response = await call(port, method, path, body);
        assert.equal(response.status, 503);
        assert.equal(response.json.error.code, 'DATABASE_NOT_CONFIGURED');
    }
});

test('GET commands: lazy TIMEOUT sweep, then newest history; 404 and 400 as usual', async t => {
    const h = harness();
    const port = await startApi(t, h);
    const response = await call(port, 'GET', '/api/devices/esp32_001/commands');
    assert.equal(response.status, 200);
    assert.equal(response.json.data[0].status, 'ACKED');
    assert.deepEqual(response.json.meta, { device_id: 'esp32_001', limit: 20 });
    assert.deepEqual(h.calls.order, ['timeout', 'list']);
    assert.equal((await call(port, 'GET', '/api/devices/bad.id/commands')).json.error.code, 'INVALID_DEVICE_ID');

    const missing = harness({ deviceExists: false });
    const port2 = await startApi(t, missing);
    const notFound = await call(port2, 'GET', '/api/devices/ghost/commands');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.json.error.code, 'DEVICE_NOT_FOUND');
});
