const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLatencyLog, isEnabled, PREFIX } = require('../services/latencyLog');
const { createAlertIngest } = require('../services/alertIngest');

const TOPIC = 'fallguard/v1/devices/esp32_001/alert';
const EVENT_ID = 'evt-0001';
const RECEIVED = new Date('2026-12-18T10:00:00.000Z');

function captureLogger() {
    const lines = [];
    const log = level => (...args) => lines.push({ level, text: args.join(' ') });
    return { lines, logger: { info: log('info'), warn: log('warn'), error: log('error') } };
}

test('isEnabled: only LATENCY_LOG=1 or true turns marks on', () => {
    for (const value of ['1', 'true', 'TRUE', ' 1 ']) assert.equal(isEnabled({ LATENCY_LOG: value }), true, value);
    for (const value of [undefined, '', '0', 'false', 'yes']) assert.equal(isEnabled({ LATENCY_LOG: value }), false, value);
});

test('disabled by default: mark() writes nothing and opens no file', async () => {
    const { lines, logger } = captureLogger();
    let opened = false;
    const latency = createLatencyLog({ env: { LATENCY_LOG_FILE: '/should/not/open' }, logger,
        openFile: () => { opened = true; } });
    assert.equal(latency.enabled, false);
    latency.mark('B', { event_id: EVENT_ID });
    await latency.close();
    assert.equal(opened, false);
    assert.deepEqual(lines, []);
});

test('console mode: one prefixed JSON line with event_id, device_id, epoch ms and monotonic ms', () => {
    const { lines, logger } = captureLogger();
    const latency = createLatencyLog({ env: { LATENCY_LOG: '1' }, logger,
        clock: () => 1766052000123, monotonic: () => 42.123456 });
    latency.mark('B_emit', { event_id: EVENT_ID, device_id: 'esp32_001', source: 'hardware' });
    latency.mark('B', { event_id: EVENT_ID, device_id: 'esp32_001' }, RECEIVED);
    const marks = lines.filter(l => l.text.startsWith(PREFIX + '{')).map(l => JSON.parse(l.text.slice(PREFIX.length)));
    assert.deepEqual(marks, [
        { src: 'backend', point: 'B_emit', event_id: EVENT_ID, device_id: 'esp32_001', source: 'hardware',
            t_ms: 1766052000123, mono_ms: 42.123 },
        { src: 'backend', point: 'B', event_id: EVENT_ID, device_id: 'esp32_001',
            t_ms: RECEIVED.getTime(), mono_ms: 42.123 },
    ]);
});

test('file mode: appends JSONL to LATENCY_LOG_FILE and close() flushes it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latency-'));
    const file = path.join(dir, 'backend_B.jsonl');
    try {
        fs.writeFileSync(file, '{"src":"backend","point":"B","event_id":"older","t_ms":1}\n');
        const { lines, logger } = captureLogger();
        const latency = createLatencyLog({ env: { LATENCY_LOG: 'true', LATENCY_LOG_FILE: file }, logger, clock: () => 5 });
        latency.mark('B', { event_id: EVENT_ID, device_id: 'esp32_001' });
        await latency.close();
        const records = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
        assert.equal(records.length, 2, 'existing lines are kept (append)');
        assert.equal(records[1].event_id, EVENT_ID);
        assert.equal(records[1].t_ms, 5);
        assert.ok(!lines.some(l => l.text.startsWith(PREFIX + '{')), 'no console copy in file mode');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

function ingestHarness(rows) {
    const marks = [];
    const order = [];
    const ingest = createAlertIngest({
        db: { async query() { return { rows }; } },
        publish: async () => {},
        emitFall: () => order.push('emit'),
        logger: { info() {}, warn() {}, error() {} },
        now: () => RECEIVED,
        latency: { mark(point, fields, at) { order.push(point); marks.push({ point, fields, at }); } },
    });
    return { ingest, marks, order };
}

const alert = (overrides = {}) => ({ event_id: EVENT_ID, device_id: 'esp32_001', event: 'FALL_CONFIRMED',
    source: 'hardware', ...overrides });

test('alert ingest marks B at MQTT arrival (= received_at), D after commit, B_emit after the socket emit', async () => {
    const { ingest, marks, order } = ingestHarness([{ id: 1, device_id: 'esp32_001', event_id: EVENT_ID }]);
    ingest.onMessage(TOPIC, alert(), { retain: false });
    await ingest.stop();
    assert.deepEqual(order, ['B', 'D', 'emit', 'B_emit']);
    assert.equal(marks[0].at, RECEIVED, 'B uses the same instant stored in fall_events.received_at');
    for (const m of marks) {
        assert.equal(m.fields.event_id, EVENT_ID);
        assert.equal(m.fields.device_id, 'esp32_001');
        assert.equal(m.fields.source, 'hardware');
    }
    assert.equal(marks[1].fields.duplicate, false);
});

test('duplicate alert: B and D(duplicate) only, no B_emit; invalid or retained alerts are not marked', async () => {
    const { ingest, marks, order } = ingestHarness([]);
    ingest.onMessage(TOPIC, alert(), { retain: false });
    ingest.onMessage(TOPIC, alert({ event: 'NOPE' }), { retain: false });
    ingest.onMessage(TOPIC, alert(), { retain: true });
    await ingest.stop();
    assert.deepEqual(order, ['B', 'D']);
    assert.equal(marks[1].fields.duplicate, true);
});
