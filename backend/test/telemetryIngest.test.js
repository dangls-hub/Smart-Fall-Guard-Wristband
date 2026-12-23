const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetryIngest, parseTelemetry } = require('../services/telemetryIngest');

const TOPIC = 'fallguard/v1/devices/esp32_001/telemetry';
const NOW = new Date('2026-12-19T10:00:00.000Z');
const good = { device_id: 'esp32_001', ax: 0.1, ay: -0.02, az: 0.99, svm: 1.0, pitch: 5.7 };
const window = { svm_min: 0.33, svm_max: 3.53, sample_count: 100, impact_g: 2.8 };

function harness({ db, emitFails = false } = {}) {
    const calls = { order: [], emitted: [], logs: { info: [], warn: [], error: [] } };
    const logger = Object.fromEntries(['info', 'warn', 'error'].map(level => [level, msg => calls.logs[level].push(msg)]));
    const ingest = createTelemetryIngest({
        db, logger, now: () => NOW,
        emitTelemetry: sample => {
            calls.order.push('emit');
            if (emitFails) throw new Error('socket down');
            calls.emitted.push(sample);
        },
    });
    return { ingest, calls };
}

function recordingDb(calls, { fail = false, gate } = {}) {
    return {
        queries: [],
        async query(text, values) {
            this.queries.push({ text, values });
            calls?.order.push('store');
            if (gate) await gate;
            if (fail) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
            return { rows: [] };
        },
    };
}

test('parseTelemetry accepts the contract and normalizes optional pitch', () => {
    assert.deepEqual(parseTelemetry('esp32_001', good).sample, good);
    const { sample } = parseTelemetry('esp32_001', { ...good, pitch: undefined, extra: 'ignored' });
    assert.equal(sample.pitch, null);
    assert.equal('extra' in sample, false);
});

test('parseTelemetry rejects mismatched device, wrong types and out-of-range values', () => {
    const cases = [
        [null, 'payload is not an object'],
        [[good], 'payload is not an object'],
        [{ ...good, device_id: 'esp32_002' }, 'device_id does not match topic'],
        [{ ...good, ax: '0.1' }, 'invalid ax'],
        [{ ...good, ay: Number.NaN }, 'invalid ay'],
        [{ ...good, az: 65 }, 'invalid az'],
        [{ ...good, svm: -0.1 }, 'invalid svm'],
        [{ ...good, svm: undefined }, 'invalid svm'],
        [{ ...good, pitch: 181 }, 'invalid pitch'],
        [{ ...good, svm_max: 3 }, 'invalid telemetry window'],
        [{ ...good, ...window, svm_max: 0.9 }, 'invalid telemetry window'],
        [{ ...good, ...window, sample_count: 0 }, 'invalid telemetry window'],
        [{ ...good, ...window, impact_g: 8 }, 'invalid telemetry window'],
    ];
    for (const [data, reason] of cases) assert.deepEqual(parseTelemetry('esp32_001', data), { reason });
});

test('valid telemetry is emitted with received_at before it is stored', async () => {
    const calls0 = { order: [] };
    const db = recordingDb(calls0);
    const { ingest, calls } = harness({ db });
    calls.order = calls0.order;
    ingest.onMessage(TOPIC, good, { retain: false });
    await ingest.stop();
    assert.deepEqual(calls.order, ['emit', 'store']);
    assert.deepEqual(calls.emitted, [{ ...good, received_at: NOW.toISOString() }]);
    assert.match(db.queries[0].text, /INSERT INTO telemetry_logs/);
    assert.match(db.queries[0].text, /INSERT INTO devices/, 'creates the device row for the foreign key');
    assert.deepEqual(db.queries[0].values, ['esp32_001', 0.1, -0.02, 0.99, 1.0, 5.7, NOW.toISOString(), null, null, null, null]);
});

test('a high peak reaches the chart even when the last sample is near one g', async () => {
    const db = recordingDb();
    const { ingest, calls } = harness({ db });
    ingest.onMessage(TOPIC, { ...good, ...window }, {});
    await ingest.stop();
    assert.deepEqual(calls.emitted, [{ ...good, ...window, received_at: NOW.toISOString() }]);
    assert.deepEqual(db.queries[0].values.slice(7), [0.33, 3.53, 100, 2.8]);
});

test('without a database samples are still pushed live', async () => {
    const { ingest, calls } = harness({ db: undefined });
    ingest.onMessage(TOPIC, good, {});
    await ingest.stop();
    assert.equal(calls.emitted.length, 1);
});

test('other topics, retained copies and invalid payloads are neither emitted nor stored', async () => {
    const db = recordingDb();
    const { ingest, calls } = harness({ db });
    ingest.onMessage('fallguard/v1/devices/esp32_001/alert', good, {});
    ingest.onMessage('fallguard/v1/devices/bad id/telemetry', good, {});
    ingest.onMessage(TOPIC, good, { retain: true });
    ingest.onMessage(TOPIC, { ...good, device_id: 'esp32_002' }, {});
    await ingest.stop();
    assert.equal(calls.emitted.length, 0);
    assert.equal(db.queries.length, 0);
    assert.equal(calls.logs.warn.length, 2);
    assert.ok(calls.logs.warn.every(line => !line.includes('0.99')), 'payload values are not logged');
});

test('a database error is logged without throwing; an emit error does not block storage', async () => {
    const failing = harness({ db: recordingDb(undefined, { fail: true }) });
    assert.doesNotThrow(() => failing.ingest.onMessage(TOPIC, good, {}));
    await failing.ingest.stop();
    assert.equal(failing.calls.logs.error.length, 1);
    assert.doesNotMatch(failing.calls.logs.error[0], /ECONNREFUSED|INSERT/);

    const db = recordingDb();
    const broken = harness({ db, emitFails: true });
    broken.ingest.onMessage(TOPIC, good, {});
    await broken.ingest.stop();
    assert.equal(db.queries.length, 1);
});

test('at most 100 writes are in flight; extra samples are emitted but not stored', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const db = recordingDb(undefined, { gate });
    const { ingest, calls } = harness({ db });
    for (let i = 0; i < 105; i++) ingest.onMessage(TOPIC, good, {});
    assert.equal(calls.emitted.length, 105);
    assert.equal(db.queries.length, 100);
    assert.equal(calls.logs.warn.length, 1, 'one warning per overload, not one per sample');
    release();
    await ingest.stop();
    ingest.onMessage(TOPIC, good, {});
    assert.equal(calls.emitted.length, 105, 'stopped ingest ignores new messages');
});
