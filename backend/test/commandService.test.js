const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCommandService, parseCommand, parseAck, MqttUnavailableError, COMMAND_TTL_SECONDS }
    = require('../services/commandService');

const COMMAND_ID = '0f7c2a8e-5b1d-4a0c-9d55-1c2b3a4d5e6f';
const CREATED = new Date('2026-12-19T10:00:00.000Z');
const EXPIRES = new Date(CREATED.getTime() + COMMAND_TTL_SECONDS * 1000);
const SENT = new Date('2026-12-19T10:00:00.020Z');
const RECEIVED = new Date('2026-12-19T10:00:01.000Z');
const ACK_TOPIC = 'fallguard/v1/devices/esp32_001/command_ack';

function row(overrides = {}) {
    return { command_id: COMMAND_ID, device_id: 'esp32_001', action: 'FIND_DEVICE', params: {},
        status: 'PENDING', reason: null, created_at: CREATED, expires_at: EXPIRES, sent_at: null,
        acked_at: null, ...overrides };
}

// Scripted database keyed by statement; records the order of SQL and publish calls.
function harness({ insert = () => ({ rows: [row()] }), publish = async () => {}, connected = true,
    ack = () => ({ rows: [{ command_id: COMMAND_ID }] }), failUpdates = false, publishTimeoutMs } = {}) {
    const calls = { order: [], queries: [], published: [], logs: [] };
    const log = level => (...args) => calls.logs.push(`${level} ${args.join(' ')}`);
    const db = {
        async query(text, values) {
            calls.queries.push({ text, values });
            if (/^\s*INSERT INTO command_logs/.test(text)) {
                calls.order.push('insert');
                return insert(text, values);
            }
            if (/SET sent_at/.test(text)) {
                calls.order.push('sent');
                if (failUpdates) throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
                return { rows: [row({ status: 'SENT', sent_at: SENT })] };
            }
            if (/SET status = 'FAILED'/.test(text)) {
                calls.order.push('failed');
                if (failUpdates) throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
                return { rows: [] };
            }
            if (/SET status = \$3/.test(text)) {
                calls.order.push('ack');
                return ack(text, values);
            }
            throw new Error(`unexpected SQL ${text}`);
        },
    };
    const service = createCommandService({
        db, isConnected: () => connected, newId: () => COMMAND_ID, now: () => RECEIVED, publishTimeoutMs,
        publish: async (topic, data, options) => {
            calls.order.push('publish');
            calls.published.push({ topic, data, options });
            return publish();
        },
        logger: { info: log('info'), warn: log('warn'), error: log('error') },
    });
    return { service, calls };
}

test('send: inserts PENDING before publishing QoS 1, then marks SENT', async () => {
    const { service, calls } = harness();
    const result = await service.send('esp32_001', { action: 'FIND_DEVICE', params: {} });
    assert.deepEqual(calls.order, ['insert', 'publish', 'sent']);
    assert.deepEqual(calls.queries[0].values, [COMMAND_ID, 'esp32_001', 'FIND_DEVICE', '{}', COMMAND_TTL_SECONDS]);
    assert.match(calls.queries[0].text, /FROM devices WHERE device_id = \$2/);
    assert.deepEqual(calls.published, [{
        topic: 'fallguard/v1/devices/esp32_001/commands',
        data: { command_id: COMMAND_ID, device_id: 'esp32_001', action: 'FIND_DEVICE', params: {},
            issued_at: '2026-12-19T10:00:00.000Z', expires_at: '2026-12-19T10:01:00.000Z' },
        options: { qos: 1 },
    }]);
    assert.equal(result.status, 'SENT');
    assert.deepEqual(calls.queries[1].values, [COMMAND_ID]);
    // A command_ack racing the PUBACK must not be downgraded back to SENT.
    assert.match(calls.queries[1].text, /CASE WHEN status = 'PENDING' THEN 'SENT' ELSE status END/);
});

test('send: unknown device inserts nothing and publishes nothing', async () => {
    const { service, calls } = harness({ insert: () => ({ rows: [] }) });
    assert.equal(await service.send('ghost', { action: 'FIND_DEVICE', params: {} }), null);
    assert.deepEqual(calls.order, ['insert']);
});

test('send: database failure on insert propagates and nothing is published', async () => {
    const { service, calls } = harness({ insert: () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } });
    await assert.rejects(service.send('esp32_001', { action: 'FIND_DEVICE', params: {} }), { code: 'ECONNREFUSED' });
    assert.deepEqual(calls.published, []);
});

test('send: publish failure, disconnected broker or publish timeout mark FAILED', async () => {
    const failing = harness({ publish: async () => { throw new Error('[MQTT] Publish failed'); } });
    await assert.rejects(failing.service.send('esp32_001', { action: 'FIND_DEVICE', params: {} }), MqttUnavailableError);
    assert.deepEqual(failing.calls.order, ['insert', 'publish', 'failed']);
    assert.match(failing.calls.queries[1].text, /WHERE command_id = \$1 AND status = 'PENDING'/);

    const offline = harness({ connected: false });
    await assert.rejects(offline.service.send('esp32_001', { action: 'FIND_DEVICE', params: {} }), MqttUnavailableError);
    assert.deepEqual(offline.calls.order, ['insert', 'failed'], 'nothing is queued while disconnected');

    const stalled = harness({ publish: () => new Promise(() => {}), publishTimeoutMs: 20 });
    await assert.rejects(stalled.service.send('esp32_001', { action: 'FIND_DEVICE', params: {} }), MqttUnavailableError);
    assert.deepEqual(stalled.calls.order, ['insert', 'publish', 'failed']);

    const both = harness({ connected: false, failUpdates: true });
    await assert.rejects(both.service.send('esp32_001', { action: 'FIND_DEVICE', params: {} }), MqttUnavailableError);
    assert.ok(both.calls.logs.some(line => line.startsWith('error [Command] Cannot mark')));
});

test('send: published but SENT update fails still reports the stored command', async () => {
    const { service, calls } = harness({ failUpdates: true });
    const result = await service.send('esp32_001', { action: 'FIND_DEVICE', params: {} });
    assert.equal(result.command_id, COMMAND_ID);
    assert.equal(calls.published.length, 1);
    assert.ok(calls.logs.some(line => line.includes('cannot mark SENT')));
});

test('command_ack APPLIED/REJECTED update the matching device row once', async () => {
    const { service, calls } = harness();
    service.onMessage(ACK_TOPIC, { command_id: COMMAND_ID, device_id: 'esp32_001', status: 'APPLIED' }, { retain: false });
    service.onMessage(ACK_TOPIC, { command_id: COMMAND_ID, device_id: 'esp32_001', status: 'REJECTED',
        reason: 'EXPIRED' }, {});
    await service.stop();
    assert.deepEqual(calls.queries.map(q => q.values), [
        [COMMAND_ID, 'esp32_001', 'ACKED', null, RECEIVED.toISOString()],
        [COMMAND_ID, 'esp32_001', 'REJECTED', 'EXPIRED', RECEIVED.toISOString()],
    ]);
    assert.match(calls.queries[0].text, /WHERE command_id = \$1 AND device_id = \$2 AND status IN \('PENDING', 'SENT', 'FAILED', 'TIMEOUT'\)/);
});

test('unknown or duplicate command_ack changes nothing and is only logged', async () => {
    const { service, calls } = harness({ ack: () => ({ rows: [] }) });
    service.onMessage(ACK_TOPIC, { command_id: 'unknown', device_id: 'esp32_001', status: 'APPLIED' }, {});
    service.onMessage(ACK_TOPIC, { command_id: COMMAND_ID, device_id: 'esp32_001', status: 'APPLIED' }, { dup: true });
    await service.stop();
    assert.equal(calls.queries.length, 2);
    assert.equal(calls.logs.filter(line => line.includes('ignored: unknown or already acknowledged')).length, 2);
});

test('ignored without touching the database: other topics, retained, wrong device, invalid payloads', async () => {
    const { service, calls } = harness();
    const good = { command_id: COMMAND_ID, device_id: 'esp32_001', status: 'APPLIED' };
    service.onMessage('fallguard/v1/devices/esp32_001/alert', good, {});
    service.onMessage('fallguard/v1/devices/esp32_001/commands', good, {});
    service.onMessage(ACK_TOPIC, good, { retain: true });
    service.onMessage(ACK_TOPIC, { ...good, device_id: 'esp32_002' }, {});
    service.onMessage(ACK_TOPIC, { ...good, status: 'OK' }, {});
    service.onMessage(ACK_TOPIC, [good], {});
    await service.stop();
    assert.equal(calls.queries.length, 0);
    assert.ok(calls.logs.some(line => line.includes('Retained command_ack')));
    assert.ok(calls.logs.some(line => line.includes('device_id does not match topic')));
});

test('database failure while storing an ack is logged and does not throw', async () => {
    const { service, calls } = harness({ ack: () => { throw new Error('down'); } });
    service.onMessage(ACK_TOPIC, { command_id: COMMAND_ID, device_id: 'esp32_001', status: 'APPLIED' }, {});
    await service.stop();
    assert.ok(calls.logs.some(line => line.startsWith('error [Command] Cannot store command_ack')));
});

test('stop waits for in-flight ack writes, then ignores new acks and refuses new commands', async () => {
    let release;
    let finished = false;
    const { service, calls } = harness({ ack: () => new Promise(resolve => { release = () => {
        finished = true;
        resolve({ rows: [{ command_id: COMMAND_ID }] });
    }; }) });
    service.onMessage(ACK_TOPIC, { command_id: COMMAND_ID, device_id: 'esp32_001', status: 'APPLIED' }, {});
    await new Promise(setImmediate);
    const stopping = service.stop();
    service.onMessage(ACK_TOPIC, { command_id: 'late', device_id: 'esp32_001', status: 'APPLIED' }, {});
    let stopped = false;
    void stopping.then(() => { stopped = true; });
    await new Promise(setImmediate);
    assert.equal(stopped, false);
    release();
    await stopping;
    assert.equal(finished, true);
    assert.equal(calls.queries.length, 1);
    await assert.rejects(service.send('esp32_001', { action: 'FIND_DEVICE', params: {} }), MqttUnavailableError);
    assert.deepEqual(calls.published, []);
});

test('back-pressure: at most 100 command_ack writes in progress', async () => {
    const { service, calls } = harness({ ack: () => new Promise(() => {}) });
    for (let i = 0; i < 101; i++) {
        service.onMessage(ACK_TOPIC, { command_id: `c${i}`, device_id: 'esp32_001', status: 'APPLIED' }, {});
    }
    await new Promise(setImmediate);
    assert.equal(calls.queries.length, 100);
    assert.ok(calls.logs.some(line => line.includes('Too many command_ack')));
});

test('parseCommand accepts whitelisted actions with valid params', () => {
    const ok = body => parseCommand(body).command;
    assert.deepEqual(ok({ action: 'FIND_DEVICE' }), { action: 'FIND_DEVICE', params: {} });
    assert.deepEqual(ok({ action: 'FIND_DEVICE', params: {} }), { action: 'FIND_DEVICE', params: {} });
    assert.deepEqual(ok({ action: 'FIND_DEVICE', params: null }), { action: 'FIND_DEVICE', params: {} });
    assert.deepEqual(ok({ action: 'CANCEL_ALARM' }), { action: 'CANCEL_ALARM', params: {} });
    assert.deepEqual(ok({ action: 'CANCEL_ALARM', params: { event_id: '4b5494d2-5518-4c9d-a60c-ae036179a413' } }),
        { action: 'CANCEL_ALARM', params: { event_id: '4b5494d2-5518-4c9d-a60c-ae036179a413' } });
    assert.deepEqual(ok({ action: 'CONFIG_THRESHOLD', params: { impact_g: 3.0 } }),
        { action: 'CONFIG_THRESHOLD', params: { impact_g: 3 } });
    assert.deepEqual(ok({ action: 'CONFIG_THRESHOLD', params: {
        free_fall_g: 0.5, impact_g: 2.8, posture_deg: 45, inactivity_ms: 3000 } }),
    { action: 'CONFIG_THRESHOLD', params: { free_fall_g: 0.5, impact_g: 2.8, posture_deg: 45, inactivity_ms: 3000 } });
    assert.ok(ok({ action: 'CONFIG_THRESHOLD', params: { free_fall_g: 0.1, impact_g: 7.5, posture_deg: 90,
        inactivity_ms: 10000 } }), 'upper and lower bounds are inclusive');
});

test('parseCommand rejects everything outside the whitelist', () => {
    const cases = {
        INVALID_COMMAND: [undefined, null, 'FIND_DEVICE', [], [{ action: 'FIND_DEVICE' }],
            { action: 'FIND_DEVICE', extra: 1 }, { action: 'FIND_DEVICE', device_id: 'esp32_002' }],
        INVALID_ACTION: [{}, { action: 'find_device' }, { action: 'REBOOT' }, { action: 1 },
            { action: 'toString' }, { params: {} }],
        INVALID_PARAMS: [
            { action: 'FIND_DEVICE', params: { beeps: 3 } },
            { action: 'FIND_DEVICE', params: [] },
            { action: 'FIND_DEVICE', params: 'x' },
            { action: 'CANCEL_ALARM', params: { event_id: 'a/b' } },
            { action: 'CANCEL_ALARM', params: { event_id: 7 } },
            { action: 'CANCEL_ALARM', params: { event_id: 'x'.repeat(65) } },
            { action: 'CANCEL_ALARM', params: { event_id: 'e1', resolve: true } },
            { action: 'CONFIG_THRESHOLD' },
            { action: 'CONFIG_THRESHOLD', params: {} },
            { action: 'CONFIG_THRESHOLD', params: { impact_g: '3.0' } },
            { action: 'CONFIG_THRESHOLD', params: { impact_g: 8 } },
            { action: 'CONFIG_THRESHOLD', params: { impact_g: 1.4 } },
            { action: 'CONFIG_THRESHOLD', params: { impact_g: null } },
            { action: 'CONFIG_THRESHOLD', params: { free_fall_g: 0 } },
            { action: 'CONFIG_THRESHOLD', params: { free_fall_g: 1.01 } },
            { action: 'CONFIG_THRESHOLD', params: { posture_deg: 10 } },
            { action: 'CONFIG_THRESHOLD', params: { posture_deg: 91 } },
            { action: 'CONFIG_THRESHOLD', params: { inactivity_ms: 2500.5 } },
            { action: 'CONFIG_THRESHOLD', params: { inactivity_ms: 999 } },
            { action: 'CONFIG_THRESHOLD', params: { inactivity_ms: 10001 } },
            { action: 'CONFIG_THRESHOLD', params: { impact_g: 3, sample_rate: 100 } },
            { action: 'CONFIG_THRESHOLD', params: { constructor: 1 } },
        ],
    };
    // Infinity and NaN cannot come from JSON but must still be refused if a caller passes them.
    cases.INVALID_PARAMS.push({ action: 'CONFIG_THRESHOLD', params: { impact_g: Infinity } },
        { action: 'CONFIG_THRESHOLD', params: { impact_g: NaN } });
    for (const [code, bodies] of Object.entries(cases)) {
        for (const body of bodies) {
            const result = parseCommand(body);
            assert.equal(result.command, undefined, JSON.stringify(body));
            assert.equal(result.code, code, JSON.stringify(body));
            assert.equal(typeof result.message, 'string');
        }
    }
});

test('parseAck validates status, ids and reason', () => {
    assert.deepEqual(parseAck('d1', { command_id: 'c1', device_id: 'd1', status: 'APPLIED' }).ack,
        { device_id: 'd1', command_id: 'c1', status: 'ACKED', reason: null });
    assert.deepEqual(parseAck('d1', { command_id: 'c1', device_id: 'd1', status: 'REJECTED', reason: 'EXPIRED' }).ack,
        { device_id: 'd1', command_id: 'c1', status: 'REJECTED', reason: 'EXPIRED' });
    for (const bad of [null, 'x', { command_id: 'c1', status: 'APPLIED' },
        { command_id: 'c/1', device_id: 'd1', status: 'APPLIED' },
        { command_id: 'c1', device_id: 'd1', status: 'ACKED' },
        { command_id: 'c1', device_id: 'd1', status: 'REJECTED', reason: 'bad reason' },
        { command_id: 'c1', device_id: 'd1', status: 'REJECTED', reason: 'X'.repeat(65) }]) {
        assert.equal(parseAck('d1', bad).ack, undefined, JSON.stringify(bad));
    }
});
