const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const express = require('express');
const { createApiRouter, apiErrorHandler } = require('../routes/api');
const { createEventController, isCalendarDate, parseEventId, localDate } = require('../controllers/eventController');
const { isDatabaseUnavailable } = require('../controllers/httpErrors');

// Route contracts over real HTTP with a scripted database double: no server.js, MQTT or
// PostgreSQL. SQL against real PostgreSQL is covered by test/api.integration.js.
function fakeDb(answer = () => ({ rows: [] })) {
    const calls = [];
    return {
        calls,
        async query(text, values) {
            calls.push({ text, values });
            return answer(text, values, calls.length);
        },
    };
}

function quietLogger() {
    const lines = [];
    return { lines, info() {}, warn() {}, error: (...args) => lines.push(args.join(' ')) };
}

async function startApi(t, { db, logger = quietLogger(), router } = {}) {
    const app = express();
    app.use(express.json());
    app.use('/api', router ?? createApiRouter({ db, logger }));
    app.use('/api', apiErrorHandler(logger));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    return { port: server.address().port, logger };
}

function call(port, method, path, body) {
    return new Promise((resolve, reject) => {
        const request = http.request({ hostname: '127.0.0.1', port, path, method,
            headers: body === undefined ? {} : { 'Content-Type': 'application/json' } }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                const json = /^application\/json/i.test(response.headers['content-type'] || '')
                    ? JSON.parse(text) : undefined;
                resolve({ status: response.statusCode, type: response.headers['content-type'], text, json });
            });
            response.on('error', reject);
        });
        request.setTimeout(2000, () => request.destroy(new Error('API request timed out')));
        request.on('error', reject);
        request.end(body);
    });
}

const endpoints = [
    ['GET', '/api/devices'],
    ['GET', '/api/devices/esp32_001/telemetry'],
    ['GET', '/api/events'],
    ['POST', '/api/events/1/resolve'],
];

test('GET /api/devices returns stored devices with derived ONLINE/OFFLINE status', async t => {
    const rows = [
        { device_id: 'esp32_001', mac_address: null, battery_level: 87, status: 'ONLINE',
            last_seen: new Date('2026-11-08T10:00:00.000Z') },
        { device_id: 'esp32_002', mac_address: 'AA:BB', battery_level: 40, status: 'OFFLINE', last_seen: null },
    ];
    const db = fakeDb(() => ({ rows }));
    const { port } = await startApi(t, { db });
    const response = await call(port, 'GET', '/api/devices?ignored=1');
    assert.equal(response.status, 200);
    assert.match(response.type, /^application\/json(?:;|$)/i);
    assert.deepEqual(response.json, { data: [
        { ...rows[0], last_seen: '2026-11-08T10:00:00.000Z' }, rows[1],
    ] });
    assert.equal(db.calls.length, 1);
    assert.match(db.calls[0].text, /FROM devices/);
    assert.match(db.calls[0].text, /last_seen > /, 'status must expire with last_seen');
    assert.deepEqual(db.calls[0].values, [13]);
});

test('GET /api/devices returns an empty list when no device exists', async t => {
    const { port } = await startApi(t, { db: fakeDb() });
    const response = await call(port, 'GET', '/api/devices');
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, { data: [] });
});

test('telemetry: newest 50 samples of an existing device, parameterized', async t => {
    const points = [{ id: 1, ax: 0.01, ay: -0.02, az: 1, svm: 1.0, pitch: 2.5,
        created_at: new Date('2026-11-08T10:00:00.000Z') }];
    const db = fakeDb((text, values, n) => (n === 1 ? { rows: [{ '?column?': 1 }] } : { rows: points }));
    const { port } = await startApi(t, { db });
    const response = await call(port, 'GET', '/api/devices/esp32_001/telemetry');
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, {
        data: [{ ...points[0], created_at: '2026-11-08T10:00:00.000Z' }],
        meta: { device_id: 'esp32_001', limit: 50 },
    });
    assert.deepEqual(db.calls.map(c => c.values), [['esp32_001'], ['esp32_001', 50]]);
    assert.match(db.calls[1].text, /FROM telemetry_logs/);
    assert.match(db.calls[1].text, /LIMIT \$2/);
});

test('telemetry: unknown device is 404, invalid device_id is 400 without querying', async t => {
    const db = fakeDb();
    const { port } = await startApi(t, { db });
    const missing = await call(port, 'GET', '/api/devices/esp32_404/telemetry');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { error: { code: 'DEVICE_NOT_FOUND', message: 'Không tìm thấy thiết bị.' } });
    assert.equal(db.calls.length, 1, 'telemetry is not queried for an unknown device');

    for (const id of ['bad%20id', 'a'.repeat(65), 'x%2Fy', '%27%3B--']) {
        const response = await call(port, 'GET', `/api/devices/${id}/telemetry`);
        assert.equal(response.status, 400, id);
        assert.equal(response.json.error.code, 'INVALID_DEVICE_ID');
    }
    assert.equal(db.calls.length, 1);
});

test('GET /api/events defaults to today in Asia/Ho_Chi_Minh, not the UTC day', async t => {
    const event = { id: 7, device_id: 'esp32_001', svm_peak: 3.42, pitch_angle: 68, is_resolved: false,
        is_synced: false, created_at: new Date('2026-11-08T17:30:00.000Z') };
    const db = fakeDb(() => ({ rows: [event] }));
    // 18:30 UTC on 08/11 is already 01:30 on 09/11 in Vietnam.
    const router = express.Router();
    router.get('/events', createEventController({ db, logger: quietLogger(),
        now: () => new Date('2026-11-08T18:30:00.000Z') }).listEvents);
    const { port } = await startApi(t, { router });
    const response = await call(port, 'GET', '/api/events');
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, {
        data: [{ ...event, created_at: '2026-11-08T17:30:00.000Z' }],
        meta: { date: '2026-11-09', time_zone: 'Asia/Ho_Chi_Minh' },
    });
    assert.deepEqual(db.calls[0].values, ['2026-11-09', 'Asia/Ho_Chi_Minh']);
    assert.match(db.calls[0].text, /FROM fall_events/);
});

test('GET /api/events?date= selects another local day; invalid dates are 400', async t => {
    const db = fakeDb();
    const { port } = await startApi(t, { db });
    const response = await call(port, 'GET', '/api/events?date=2026-11-08');
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, { data: [], meta: { date: '2026-11-08', time_zone: 'Asia/Ho_Chi_Minh' } });
    assert.deepEqual(db.calls[0].values, ['2026-11-08', 'Asia/Ho_Chi_Minh']);

    for (const query of ['date=2026-02-30', 'date=2026-13-01', 'date=08-11-2026', 'date=',
        'date=2026-11-08&date=2026-11-09', 'date[a]=1']) {
        const invalid = await call(port, 'GET', `/api/events?${query}`);
        assert.equal(invalid.status, 400, query);
        assert.equal(invalid.json.error.code, 'INVALID_DATE');
    }
    assert.equal(db.calls.length, 1);
});

test('POST /api/events/:id/resolve marks once and stays idempotent', async t => {
    const event = { id: 5, device_id: 'esp32_001', svm_peak: 3.1, pitch_angle: null, is_resolved: true,
        is_synced: false, created_at: new Date('2026-11-08T10:00:00.000Z') };
    const expected = { ...event, created_at: '2026-11-08T10:00:00.000Z' };
    let resolved = false;
    const db = fakeDb(text => {
        if (/^\s*UPDATE fall_events/.test(text)) {
            if (resolved) return { rows: [] };
            resolved = true;
            return { rows: [event] };
        }
        return { rows: [event] };
    });
    const { port } = await startApi(t, { db });
    const first = await call(port, 'POST', '/api/events/5/resolve');
    assert.equal(first.status, 200);
    assert.deepEqual(first.json, { data: expected, meta: { already_resolved: false } });
    assert.match(db.calls[0].text, /SET is_resolved = TRUE/);
    assert.doesNotMatch(db.calls[0].text, /DELETE/i);
    assert.deepEqual(db.calls[0].values, [5]);

    const second = await call(port, 'POST', '/api/events/5/resolve', '{}');
    assert.equal(second.status, 200);
    assert.deepEqual(second.json, { data: expected, meta: { already_resolved: true } });
    assert.equal(db.calls.length, 3);
});

test('POST /api/events/:id/resolve: unknown event is 404, invalid id is 400 without querying', async t => {
    const db = fakeDb();
    const { port } = await startApi(t, { db });
    const missing = await call(port, 'POST', '/api/events/99/resolve');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { error: { code: 'EVENT_NOT_FOUND', message: 'Không tìm thấy sự kiện.' } });
    const queried = db.calls.length;
    for (const id of ['0', '-1', '1.5', 'abc', '01', '2147483648', '99999999999']) {
        const response = await call(port, 'POST', `/api/events/${id}/resolve`);
        assert.equal(response.status, 400, id);
        assert.equal(response.json.error.code, 'INVALID_EVENT_ID');
    }
    assert.equal(db.calls.length, queried);
});

test('malformed JSON body is a 400 JSON error, not an HTML page', async t => {
    const db = fakeDb();
    const { port } = await startApi(t, { db });
    const response = await call(port, 'POST', '/api/events/1/resolve', '{broken');
    assert.equal(response.status, 400);
    assert.deepEqual(response.json, { error: { code: 'INVALID_JSON', message: 'Body không phải JSON hợp lệ.' } });
    assert.equal(db.calls.length, 0);
});

test('without database configuration every endpoint answers 503 DATABASE_NOT_CONFIGURED', async t => {
    const { port } = await startApi(t, { db: undefined });
    for (const [method, path] of endpoints) {
        const response = await call(port, method, path);
        assert.equal(response.status, 503, path);
        assert.equal(response.json.error.code, 'DATABASE_NOT_CONFIGURED');
    }
});

test('database outage is 503, other query failures are 500; SQL and values never leak', async t => {
    const secret = 'esp32_001 FROM devices password=hunter2';
    let failure;
    const db = fakeDb(() => { throw failure; });
    const { port, logger } = await startApi(t, { db });
    const cases = [
        [Object.assign(new Error(`connect ECONNREFUSED ${secret}`), { code: 'ECONNREFUSED' }), 503, 'DATABASE_UNAVAILABLE'],
        [Object.assign(new Error(secret), { code: '57P01' }), 503, 'DATABASE_UNAVAILABLE'],
        [new Error(`Connection terminated due to connection timeout ${secret}`), 503, 'DATABASE_UNAVAILABLE'],
        [Object.assign(new Error(`relation does not exist ${secret}`), { code: '42P01' }), 500, 'INTERNAL_ERROR'],
    ];
    for (const [error, status, code] of cases) {
        failure = error;
        for (const [method, path] of endpoints) {
            const response = await call(port, method, path);
            assert.equal(response.status, status, `${path} ${error.message}`);
            assert.equal(response.json.error.code, code);
            assert.ok(!response.text.includes('hunter2') && !response.text.includes('FROM'));
        }
    }
    assert.equal(logger.lines.length, cases.length * endpoints.length);
    assert.ok(logger.lines.every(line => !line.includes('hunter2') && !line.includes('SELECT')));
});

test('an unknown API path remains 404', async t => {
    const { port } = await startApi(t, { db: fakeDb() });
    assert.equal((await call(port, 'GET', '/api/not-a-route')).status, 404);
    assert.equal((await call(port, 'POST', '/api/devices')).status, 404);
});

test('helpers: calendar dates, SERIAL ids, local day and outage classification', () => {
    assert.equal(isCalendarDate('2028-02-29'), true);
    assert.equal(isCalendarDate('2026-02-29'), false);
    assert.equal(isCalendarDate('0000-01-01'), false);
    assert.equal(parseEventId('2147483647'), 2147483647);
    assert.equal(parseEventId('2147483648'), undefined);
    assert.equal(localDate(new Date('2026-11-08T16:59:59.999Z')), '2026-11-08');
    assert.equal(localDate(new Date('2026-11-08T17:00:00.000Z')), '2026-11-09');
    assert.equal(isDatabaseUnavailable({ code: '08006' }), true);
    assert.equal(isDatabaseUnavailable({ code: '23505' }), false);
    assert.equal(isDatabaseUnavailable(undefined), false);
});
