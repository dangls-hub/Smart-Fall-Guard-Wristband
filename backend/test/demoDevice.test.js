const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { run, parseArgs, telemetrySample, fallAlert, deviceConfig } = require('../scripts/demo_device');
const { parseAlert } = require('../services/alertIngest');
const { parseTelemetry } = require('../services/telemetryIngest');

const ENV = { MQTT_HOST: '127.0.0.1', MQTT_PORT: '1883', MQTT_PROTOCOL: 'mqtt',
    MQTT_USERNAME: 'fallguard_backend', MQTT_PASSWORD: 'backend-secret',
    MQTT_TEST_DEVICE1_USERNAME: 'esp32_001', MQTT_TEST_DEVICE1_PASSWORD: 'device-secret' };

test('arguments: defaults, --fall, --seconds bounds and unknown flags', () => {
    assert.deepEqual(parseArgs([]), { fall: false, seconds: 20 });
    assert.deepEqual(parseArgs(['--fall', '--seconds', '0']), { fall: true, seconds: 0 });
    assert.throws(() => parseArgs(['--seconds', '601']), /--seconds/);
    assert.throws(() => parseArgs(['--seconds', '1.5']), /--seconds/);
    assert.throws(() => parseArgs(['--loud']), /Unknown argument/);
});

test('generated telemetry and alert satisfy the backend contracts', () => {
    for (let step = 0; step < 20; step++) {
        const sample = telemetrySample('esp32_001', step);
        assert.ok(parseTelemetry('esp32_001', sample).sample, `step ${step}`);
        assert.ok(Math.abs(Math.hypot(sample.ax, sample.ay, sample.az) - sample.svm) < 0.01);
    }
    const alert = fallAlert('esp32_001', { eventId: 'e-1', now: new Date('2026-12-19T10:00:00Z'), uptimeMs: 1000 });
    assert.equal(alert.source, 'simulator', 'demo alerts never count as hardware');
    assert.deepEqual(parseAlert('esp32_001', alert).alert.event_id, 'e-1');
});

test('logs in as the device account, never as the backend', () => {
    const { deviceId, options } = deviceConfig(ENV);
    assert.equal(deviceId, 'esp32_001');
    assert.equal(options.username, 'esp32_001');
    assert.equal(options.password, 'device-secret');
    assert.equal(options.reconnectPeriod, 0);
    assert.throws(() => deviceConfig({ ...ENV, MQTT_TEST_DEVICE1_PASSWORD: '' }), /MQTT_TEST_DEVICE1/);
});

function fakeClient({ ack = true } = {}) {
    const client = new EventEmitter();
    client.published = [];
    client.ended = false;
    client.publishAsync = async (topic, payload, options) => {
        client.published.push({ topic, data: JSON.parse(payload), options });
        if (ack && topic.endsWith('/alert')) {
            const { event_id: eventId } = JSON.parse(payload);
            setImmediate(() => client.emit('message', 'fallguard/v1/devices/esp32_001/event_ack',
                Buffer.from(JSON.stringify({ event_id: eventId, status: 'STORED' }))));
        }
    };
    client.subscribeAsync = async () => {};
    client.endAsync = async () => { client.ended = true; };
    return client;
}

test('--fall sends status, telemetry, the fall shape and an alert, then waits for event_ack', async () => {
    const client = fakeClient();
    const result = await run({ env: ENV, argv: ['--fall', '--seconds', '0'], connect: async () => client, log() {} });
    assert.equal(result.acked, true);
    const topics = client.published.map(item => item.topic.split('/').at(-1));
    assert.deepEqual(topics, ['status', 'telemetry', 'telemetry', 'telemetry', 'alert']);
    assert.equal(client.published[0].options.retain, undefined, 'status is not retained');
    assert.equal(client.published.at(-1).options.qos, 1);
    assert.ok(client.ended);
});

test('telemetry only: no alert is sent and the client is closed', async () => {
    const client = fakeClient();
    const result = await run({ env: ENV, argv: ['--seconds', '0'], connect: async () => client, log() {} });
    assert.equal(result.acked, null);
    assert.deepEqual(client.published.map(item => item.topic.split('/').at(-1)), ['status']);
    assert.ok(client.ended);
});
