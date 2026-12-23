const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const express = require('express');
const { createApiRouter, apiErrorHandler } = require('../routes/api');
const { parseRun, MAX_SAMPLES } = require('../controllers/simulatorController');

// POST /api/simulator/runs over real HTTP with an in-memory database double.
// Real PostgreSQL: test/telemetrySimulator.integration.js.
const RUN_ID = '6a1f0e2c-8d3b-4c5a-9e7f-112233445566';

// Same shape the frontend sends (frontend/src/lib/simulator.js plus the `received` field it adds).
function frontendRun({ runId = RUN_ID, deviceId = 'esp32_001', count = 30 } = {}) {
    return { run_id: runId, source: 'simulator', samples: Array.from({ length: count }, (_, i) => ({
        device_id: deviceId, source: 'simulator', run_id: runId, sample_index: i, elapsed_ms: i * 200,
        ax: 0.1, ay: 0, az: 0.99, svm: 1, pitch: 5, received: 1797663779816 + i * 200 })) };
}

function memoryDb({ fail } = {}) {
    const runs = new Map();
    return {
        runs,
        async query(text, values) {
            if (fail) throw fail;
            if (/INSERT INTO simulator_runs/.test(text)) {
                if (runs.has(values[0])) return { rows: [] };
                runs.set(values[0], { device_id: values[1], sample_count: values[2], samples: JSON.parse(values[3]) });
                return { rows: [{ run_id: values[0] }] };
            }
            if (/FROM simulator_runs/.test(text)) {
                const run = runs.get(values[0]);
                return { rows: run ? [{ device_id: run.device_id, sample_count: run.sample_count }] : [] };
            }
            throw new Error('unexpected SQL');
        },
    };
}

async function serve(t, db) {
    const app = express();
    const logger = { info() {}, warn() {}, error() {} };
    app.use(express.json());
    app.use('/api', createApiRouter({ db, logger }));
    app.use('/api', apiErrorHandler(logger));
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/api/simulator/runs`;
    return async body => {
        const response = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: typeof body === 'string' ? body : JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
    };
}

test('a frontend run is stored once and acknowledged with the top-level receipt', async t => {
    const db = memoryDb();
    const post = await serve(t, db);
    const first = await post(frontendRun());
    assert.equal(first.status, 201);
    assert.deepEqual(first.body, { run_id: RUN_ID, status: 'STORED', duplicate: false, device_id: 'esp32_001', sample_count: 30 });
    const stored = db.runs.get(RUN_ID);
    assert.deepEqual(Object.keys(stored.samples[0]), ['sample_index', 'elapsed_ms', 'ax', 'ay', 'az', 'svm', 'pitch'],
        'only known sample fields are kept');

    const retry = await post(frontendRun());
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body, { run_id: RUN_ID, status: 'STORED', duplicate: true, device_id: 'esp32_001', sample_count: 30 });
    assert.equal(db.runs.size, 1);
});

test('a run_id reused for another device is a conflict', async t => {
    const post = await serve(t, memoryDb());
    await post(frontendRun());
    const other = await post(frontendRun({ deviceId: 'esp32_002' }));
    assert.equal(other.status, 409);
    assert.equal(other.body.error.code, 'RUN_ID_CONFLICT');
});

test('invalid runs are rejected with 400 INVALID_SIMULATOR_RUN', async t => {
    const post = await serve(t, memoryDb());
    const base = frontendRun({ count: 3 });
    const sample = index => ({ ...base.samples[index] });
    const cases = [
        [],
        { ...base, extra: 1 },
        { ...base, run_id: 'bad id' },
        { ...base, source: 'hardware' },
        { ...base, samples: [] },
        { ...base, samples: frontendRun({ count: MAX_SAMPLES + 1 }).samples },
        { ...base, samples: [{ ...sample(0), device_id: 'bad/id' }] },
        { ...base, samples: [sample(0), { ...sample(1), device_id: 'esp32_002' }] },
        { ...base, samples: [{ ...sample(0), run_id: 'other' }] },
        { ...base, samples: [{ ...sample(0), source: 'hardware' }] },
        { ...base, samples: [{ ...sample(0), sample_index: -1 }] },
        { ...base, samples: [{ ...sample(0), elapsed_ms: 1.5 }] },
        { ...base, samples: [{ ...sample(0), az: 'x' }] },
        { ...base, samples: [{ ...sample(0), svm: -1 }] },
        { ...base, samples: [{ ...sample(0), pitch: 200 }] },
        { ...base, samples: [null] },
    ];
    for (const body of cases) {
        const result = await post(body);
        assert.equal(result.status, 400, JSON.stringify(body).slice(0, 80));
        assert.equal(result.body.error.code, 'INVALID_SIMULATOR_RUN');
    }
    assert.equal((await post('{bad json')).body.error.code, 'INVALID_JSON');
});

test('database failures map to the shared 503 envelope', async t => {
    const post = await serve(t, memoryDb({ fail: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }));
    const result = await post(frontendRun());
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, 'DATABASE_UNAVAILABLE');

    const noDb = await serve(t, undefined);
    assert.equal((await noDb(frontendRun())).body.error.code, 'DATABASE_NOT_CONFIGURED');
});

test('parseRun accepts samples without the optional source, run_id and pitch fields', () => {
    const { run } = parseRun({ run_id: 'r1', source: 'simulator',
        samples: [{ device_id: 'd1', sample_index: 0, elapsed_ms: 0, ax: 0, ay: 0, az: 1, svm: 1 }] });
    assert.deepEqual(run, { run_id: 'r1', device_id: 'd1',
        samples: [{ sample_index: 0, elapsed_ms: 0, ax: 0, ay: 0, az: 1, svm: 1, pitch: null }] });
});

test('simulator alert endpoint uses the shared ingest pipeline', async t => {
    const emitted = [];
    const ingest = { submit: async (deviceId, body) => {
        emitted.push({ deviceId, body });
        return { accepted: true, event_id: body.event_id };
    } };
    const app = express();
    app.use(express.json());
    app.set('fallguard:alertIngest', ingest);
    app.use('/api', createApiRouter({ db: memoryDb(), logger: { info() {}, warn() {}, error() {} } }));
    app.use('/api', apiErrorHandler({ error() {} }));
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/simulator/alerts`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ event_id: 'sim-alert-1', device_id: 'esp32_001', event: 'FALL_CONFIRMED', source: 'simulator', svm_peak: 3.2 }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual((await response.json()).data, { event_id: 'sim-alert-1', status: 'ACCEPTED', source: 'simulator' });
    assert.equal(emitted.length, 1);
});
