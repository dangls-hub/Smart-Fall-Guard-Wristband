const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAlertIngest, parseAlert } = require('../services/alertIngest');

const TOPIC = 'fallguard/v1/devices/esp32_001/alert';
const EVENT_ID = '4b5494d2-5518-4c9d-a60c-ae036179a413';
const RECEIVED = new Date('2026-12-18T10:00:00.000Z');

function payload(overrides = {}) {
    return { event_id: EVENT_ID, device_id: 'esp32_001', event: 'FALL_CONFIRMED', source: 'hardware',
        boot_id: 'boot-001', uptime_ms: 25000, occurred_at: null, svm_peak: 3.42, pitch: 68.0, ...overrides };
}

function harness({ answer = () => ({ rows: [{ id: 1, device_id: 'esp32_001', event_id: EVENT_ID }] }),
    publishFails = false } = {}) {
    const calls = { queries: [], acks: [], emits: [], logs: [] };
    const log = level => (...args) => calls.logs.push(`${level} ${args.join(' ')}`);
    const ingest = createAlertIngest({
        db: { async query(text, values) { calls.queries.push({ text, values }); return answer(text, values); } },
        publish: async (topic, data) => {
            calls.acks.push({ topic, data });
            if (publishFails) throw new Error('offline');
        },
        emitFall: event => calls.emits.push(event),
        logger: { info: log('info'), warn: log('warn'), error: log('error') },
        now: () => RECEIVED,
    });
    return { ingest, calls };
}

test('new alert: stored with parameters, ACKed STORED after the write, then emitted once', async () => {
    const order = [];
    const { ingest, calls } = harness({ answer: () => {
        order.push('stored');
        return { rows: [{ id: 9, device_id: 'esp32_001', event_id: EVENT_ID }] };
    } });
    ingest.onMessage(TOPIC, payload(), { retain: false, qos: 1 });
    await ingest.stop();
    assert.equal(calls.queries.length, 1);
    assert.match(calls.queries[0].text, /ON CONFLICT \(device_id, event_id\) DO NOTHING/);
    assert.deepEqual(calls.queries[0].values, ['esp32_001', EVENT_ID, 'hardware', 'boot-001', 25000,
        null, '2026-12-18T10:00:00.000Z', 3.42, 68, false]);
    assert.deepEqual(calls.acks, [{ topic: 'fallguard/v1/devices/esp32_001/event_ack',
        data: { event_id: EVENT_ID, status: 'STORED' } }]);
    assert.deepEqual(calls.emits, [{ id: 9, device_id: 'esp32_001', event_id: EVENT_ID }]);
    assert.ok(calls.logs.some(line => /Stored and emitted esp32_001\/.* in [\d.]+ ms/.test(line)));
    assert.deepEqual(order, ['stored']);
});

test('duplicate event_id (QoS 1 redelivery or device retry): ACK again, no second alert', async () => {
    const { ingest, calls } = harness({ answer: () => ({ rows: [] }) });
    ingest.onMessage(TOPIC, payload(), { retain: false, dup: true });
    await ingest.stop();
    assert.equal(calls.acks.length, 1);
    assert.equal(calls.acks[0].data.status, 'STORED');
    assert.equal(calls.emits.length, 0);
});

test('database failure: no ACK and no alert, so the device retries the same event_id', async () => {
    const { ingest, calls } = harness({ answer: () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); } });
    ingest.onMessage(TOPIC, payload(), {});
    await ingest.stop();
    assert.equal(calls.acks.length, 0);
    assert.equal(calls.emits.length, 0);
    assert.ok(calls.logs.some(line => line.startsWith('error [Alert] Cannot store')));
});

test('ACK publish failure is logged and does not block the dashboard alert', async () => {
    const { ingest, calls } = harness({ publishFails: true });
    ingest.onMessage(TOPIC, payload(), {});
    await ingest.stop();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.emits.length, 1);
    assert.ok(calls.logs.some(line => line.startsWith('warn [Alert] event_ack not delivered')));
});

test('ignored without touching the database: other topics, retained alerts, invalid payloads', async () => {
    const { ingest, calls } = harness();
    ingest.onMessage('fallguard/v1/devices/esp32_001/status', { device_id: 'esp32_001', status: 'ONLINE' }, {});
    ingest.onMessage('fallguard/v1/devices/esp32_001/telemetry', payload(), {});
    ingest.onMessage('fallguard/v1/devices/esp32_001/sync', payload(), { retain: true });
    ingest.onMessage(TOPIC, payload(), { retain: true });
    ingest.onMessage(TOPIC, payload({ device_id: 'esp32_002' }), {});
    ingest.onMessage(TOPIC, payload({ event_id: '' }), {});
    await ingest.stop();
    assert.equal(calls.queries.length, 0);
    assert.equal(calls.acks.length, 0);
    assert.ok(calls.logs.some(line => line.includes('Retained alert')));
    assert.ok(calls.logs.some(line => line.includes('device_id does not match topic')));
});

test('sync keeps the occurrence time and stores the first arrival as offline', async () => {
    const { ingest, calls } = harness();
    const occurredAt = '2026-12-18T09:00:00.000Z';
    ingest.onMessage(TOPIC.replace('/alert', '/sync'), payload({ occurred_at: occurredAt }), {});
    await ingest.stop();
    assert.deepEqual(calls.queries[0].values.slice(5), [occurredAt, RECEIVED.toISOString(), 3.42, 68, true]);
    assert.equal(calls.acks[0].data.status, 'STORED');
});

test('parseAlert accepts the MQTT spec example and optional fields', () => {
    assert.deepEqual(parseAlert('esp32_001', payload()).alert, {
        device_id: 'esp32_001', event_id: EVENT_ID, source: 'hardware', boot_id: 'boot-001',
        uptime_ms: 25000, occurred_at: null, svm_peak: 3.42, pitch: 68,
    });
    const minimal = parseAlert('d1', { event_id: 'e1', device_id: 'd1', event: 'FALL_CONFIRMED', source: 'simulator' });
    assert.deepEqual(minimal.alert, { device_id: 'd1', event_id: 'e1', source: 'simulator', boot_id: null,
        uptime_ms: null, occurred_at: null, svm_peak: null, pitch: null });
    assert.ok(parseAlert('esp32_001', payload({ occurred_at: '2026-12-18T10:00:00.123Z' })).alert);
    assert.ok(parseAlert('esp32_001', payload({ occurred_at: '2026-12-18T17:00:00+07:00' })).alert);
});

test('parseAlert rejects malformed or out-of-range fields', () => {
    const bad = {
        'not object': ['esp32_001', 'text'],
        array: ['esp32_001', []],
        'event type': ['esp32_001', payload({ event: 'FALL' })],
        source: ['esp32_001', payload({ source: 'test' })],
        // Same string in "topic" and payload, as the HTTP simulator route passes it.
        'device_id wildcard': ['esp32_001/#', payload({ device_id: 'esp32_001/#' })],
        'device_id spaces': [' esp32 ', payload({ device_id: ' esp32 ' })],
        'device_id long': ['d'.repeat(65), payload({ device_id: 'd'.repeat(65) })],
        'event_id chars': ['esp32_001', payload({ event_id: 'a/b' })],
        'event_id long': ['esp32_001', payload({ event_id: 'x'.repeat(65) })],
        'boot_id type': ['esp32_001', payload({ boot_id: 5 })],
        'uptime negative': ['esp32_001', payload({ uptime_ms: -1 })],
        'uptime float': ['esp32_001', payload({ uptime_ms: 1.5 })],
        'occurred_at text': ['esp32_001', payload({ occurred_at: 'yesterday' })],
        'occurred_at no zone': ['esp32_001', payload({ occurred_at: '2026-12-18T10:00:00' })],
        'svm string': ['esp32_001', payload({ svm_peak: '3.4' })],
        'svm huge': ['esp32_001', payload({ svm_peak: 1e9 })],
        'svm NaN-like': ['esp32_001', payload({ svm_peak: -1 })],
        'pitch range': ['esp32_001', payload({ pitch: 400 })],
    };
    for (const [name, [deviceId, data]] of Object.entries(bad)) {
        assert.equal(parseAlert(deviceId, data).alert, undefined, name);
    }
});

test('stop waits for in-flight writes and then ignores new messages', async () => {
    let release;
    const { ingest, calls } = harness({ answer: () => new Promise(resolve => {
        release = () => resolve({ rows: [{ id: 1, device_id: 'esp32_001', event_id: EVENT_ID }] });
    }) });
    ingest.onMessage(TOPIC, payload(), {});
    let stopped = false;
    const stopping = ingest.stop().then(() => { stopped = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(stopped, false, 'stop must wait for the pending write');
    release();
    await stopping;
    assert.equal(calls.emits.length, 1);
    ingest.onMessage(TOPIC, payload({ event_id: 'after-stop' }), {});
    assert.equal(calls.queries.length, 1);
});

test('back-pressure: beyond 100 concurrent writes the alert is left for device retry', async () => {
    const releases = [];
    const { ingest, calls } = harness({ answer: () => new Promise(resolve => releases.push(() => resolve({ rows: [] }))) });
    for (let i = 0; i < 101; i++) ingest.onMessage(TOPIC, payload({ event_id: `e${i}` }), {});
    assert.equal(calls.queries.length, 100);
    assert.ok(calls.logs.some(line => line.includes('Too many alerts in progress')));
    releases.forEach(release => release());
    await ingest.stop();
});
