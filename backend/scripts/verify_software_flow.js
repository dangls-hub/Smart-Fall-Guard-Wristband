// Local acceptance with a simulated device, real MQTT, PostgreSQL, HTTP and Socket.io.
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const mqtt = require('mqtt');
const { io } = require('socket.io-client');
const { deviceConfig, fallAlert, telemetrySample } = require('./demo_device');

async function waitFor(label, check, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    do {
        const result = await check();
        if (result) return result;
        await delay(100);
    } while (Date.now() < deadline);
    throw new Error(`${label}: timed out`, { cause: 'WAIT_TIMEOUT' });
}

async function main() {
    const url = new URL(process.env.DEMO_BACKEND_URL || 'http://127.0.0.1:5000');
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a loopback test API');
    const { deviceId, options } = deviceConfig(process.env);
    assert.ok(deviceId.endsWith('_software_demo'), 'Use a dedicated *_software_demo MQTT account');
    const root = `fallguard/v1/devices/${deviceId}`;
    const call = async (route, init) => {
        const response = await fetch(new URL(route, url), { ...init, signal: AbortSignal.timeout(3000) });
        assert.ok(response.ok, `${route}: HTTP ${response.status}`);
        return (await response.json()).data;
    };

    const socket = io(url.origin, { autoConnect: false, reconnection: false });
    const liveSamples = [];
    const liveEvents = [];
    socket.on('TELEMETRY_UPDATE', sample => liveSamples.push(sample));
    socket.on('EMERGENCY_FALL_DETECTED', event => liveEvents.push(event));
    let client;
    try {
        socket.connect();
        await waitFor('Socket.io connection', () => socket.connected);
        assert.deepEqual(await socket.timeout(2000).emitWithAck('device:join', deviceId), { ok: true });
        client = await mqtt.connectAsync({ ...options, will: {
            topic: `${root}/status`, qos: 1, retain: true,
            payload: JSON.stringify({ device_id: deviceId, status: 'OFFLINE', reason: 'UNEXPECTED_DISCONNECT' }),
        } });
        const acknowledgments = new Map();
        const commands = new Map();
        client.on('message', (topic, payload) => {
            try {
                const message = JSON.parse(payload);
                if (topic === `${root}/event_ack` && message.status === 'STORED') {
                    acknowledgments.set(message.event_id, (acknowledgments.get(message.event_id) || 0) + 1);
                }
                if (topic === `${root}/commands`) commands.set(message.command_id, message);
            } catch { /* Ignore invalid MQTT payloads. */ }
        });
        await client.subscribeAsync([`${root}/event_ack`, `${root}/commands`], { qos: 1 });
        const publish = (suffix, data, qos = 1) => client.publishAsync(`${root}/${suffix}`, JSON.stringify(data), { qos });
        const devices = () => call('/api/devices');
        const deviceState = async status => (await devices()).some(device => device.device_id === deviceId && device.status === status);
        await publish('status', { device_id: deviceId, status: 'ONLINE' });
        await waitFor('Heartbeat stored', () => deviceState('ONLINE'));

        await publish('telemetry', telemetrySample(deviceId, 0), 0);
        await waitFor('Telemetry push', () => liveSamples.some(sample => sample.device_id === deviceId));
        await waitFor('Telemetry history', async () => (await call(`/api/devices/${deviceId}/telemetry`)).length);
        console.log('PASS heartbeat, telemetry push and saved history');

        const alert = fallAlert(deviceId);
        await publish('alert', alert);
        await waitFor('Alert stored ACK', () => acknowledgments.get(alert.event_id));
        await waitFor('Fall push', () => liveEvents.some(event => event.event_id === alert.event_id));
        const events = () => call('/api/events');
        const row = await waitFor('Fall event in REST history', async () => (await events()).find(event => event.event_id === alert.event_id));
        await call(`/api/events/${row.id}/resolve`, { method: 'POST' });
        await waitFor('Resolution in REST history', async () => (await events()).some(
            event => event.event_id === alert.event_id && event.is_resolved,
        ));
        console.log('PASS alert, STORED, Socket.io modal event and persisted resolution');

        const offline = Array.from({ length: 10 }, () => fallAlert(deviceId, {
            now: new Date(Date.now() - 60000),
        }));
        for (const event of offline) {
            await publish('sync', event);
            await waitFor('Sync ACK', () => acknowledgments.get(event.event_id));
            await publish('sync', event);
            await waitFor('Duplicate sync ACK', () => acknowledgments.get(event.event_id) === 2);
        }
        const ids = new Set(offline.map(event => event.event_id));
        const syncedRows = (await events()).filter(event => ids.has(event.event_id));
        assert.equal(syncedRows.length, 10);
        assert.equal(new Set(syncedRows.map(event => event.event_id)).size, 10);
        assert.ok(syncedRows.every(event => event.is_synced && event.source === 'simulator'));
        await waitFor('All synced history pushes', () => liveEvents.filter(event => ids.has(event.event_id)).length >= 10);
        const pushedSync = liveEvents.filter(event => ids.has(event.event_id));
        assert.equal(pushedSync.length, 10);
        assert.ok(pushedSync.every(event => event.is_synced === true));
        console.log('PASS 10 unique simulated offline records, 20 STORED receipts and 10 marked history pushes');

        const submitted = await call(`/api/devices/${deviceId}/command`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'FIND_DEVICE', params: {} }),
        });
        const command = await waitFor('Downlink over MQTT', () => commands.get(submitted.command_id));
        assert.equal(command.action, 'FIND_DEVICE');
        await publish('command_ack', { command_id: command.command_id, device_id: deviceId, status: 'APPLIED' });
        await waitFor('Device command receipt persisted', async () => (await call(`/api/devices/${deviceId}/commands`))
            .some(item => item.command_id === command.command_id && item.status === 'ACKED'));
        console.log('PASS REST downlink → MQTT command → simulated device ACK → command history');

        client.stream.destroy();
        await waitFor('LWT stored', () => deviceState('OFFLINE'));
        console.log('PASS LWT OFFLINE');
    } finally {
        socket.disconnect();
        if (client) await client.endAsync(true);
    }
}

if (require.main === module) main().catch(error => {
    console.error(error.name === 'AssertionError' || error.cause === 'WAIT_TIMEOUT' ? error.message : error.code || 'Software acceptance failed');
    process.exitCode = 1;
});
module.exports = { main };
