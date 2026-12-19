// [SP3 demo] Phụ trách: Nguyễn Hữu Chính
// Vòng tay giả lập qua MQTT thật (đăng nhập bằng tài khoản thiết bị thử MQTT_TEST_DEVICE1_*):
// gửi telemetry mỗi 2 giây để dashboard vẽ biểu đồ, tùy chọn gửi 1 alert ngã source=simulator
// rồi chờ event_ack. Dùng để demo luồng ngã → modal → Telegram/Email khi chưa có phần cứng.
// Không phải dữ liệu phần cứng; sự kiện mang source=simulator, không tính vào KPI.
//
// Cách chạy (từ thư mục backend, backend đang chạy):
//   npm run demo:device                  # 20 giây telemetry
//   npm run demo:device -- --fall        # telemetry rồi một cú ngã
//   npm run demo:device -- --seconds 60
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const { randomUUID } = require('node:crypto');
const mqtt = require('mqtt');
const { readConfig } = require('../services/mqttService');

const TELEMETRY_MS = 2000;
const ACK_TIMEOUT_MS = 10000;

function parseArgs(argv) {
    const args = { fall: false, seconds: 20 };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--fall') args.fall = true;
        else if (argv[i] === '--seconds') args.seconds = Number(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!Number.isInteger(args.seconds) || args.seconds < 0 || args.seconds > 600) {
        throw new Error('--seconds must be an integer from 0 to 600');
    }
    return args;
}

// Wrist at rest/walking: SVM about 1 g with small noise, tilt from pitch in degrees.
function telemetrySample(deviceId, step, { svm = 1 + 0.15 * Math.sin(step), pitch = 5 * Math.sin(step / 2) } = {}) {
    const radians = pitch * Math.PI / 180;
    const round = value => Math.round(value * 1000) / 1000;
    return { device_id: deviceId, ax: round(svm * Math.sin(radians)), ay: 0, az: round(svm * Math.cos(radians)),
        svm: round(svm), pitch: round(pitch) };
}

function fallAlert(deviceId, { eventId = randomUUID(), now = new Date(), uptimeMs = Math.round(process.uptime() * 1000) } = {}) {
    return { event_id: eventId, device_id: deviceId, event: 'FALL_CONFIRMED', source: 'simulator',
        boot_id: 'demo-device', uptime_ms: uptimeMs, occurred_at: now.toISOString(), svm_peak: 3.4, pitch: 68 };
}

function deviceConfig(env) {
    const deviceId = env.MQTT_TEST_DEVICE1_USERNAME?.trim();
    const password = env.MQTT_TEST_DEVICE1_PASSWORD;
    if (!deviceId || !password) {
        throw new Error('Set MQTT_TEST_DEVICE1_USERNAME and MQTT_TEST_DEVICE1_PASSWORD in .env (a device account in broker/passwd)');
    }
    // Same host/port/TLS settings as the backend, but logged in as the device itself (ACL: %u).
    const options = readConfig({ ...env, MQTT_USERNAME: deviceId, MQTT_PASSWORD: password });
    return { deviceId, options: { ...options, reconnectPeriod: 0, clientId: `${deviceId}-demo-${process.pid}` } };
}

async function run({ env = process.env, argv = process.argv.slice(2), connect = mqtt.connectAsync, log = console.log } = {}) {
    const args = parseArgs(argv);
    const { deviceId, options } = deviceConfig(env);
    const client = await connect(options);
    log(`[Demo] Connected as ${deviceId}`);
    try {
        const base = `fallguard/v1/devices/${deviceId}`;
        // Not retained: a demo must not leave a stale ONLINE status on the broker.
        await client.publishAsync(`${base}/status`, JSON.stringify({ device_id: deviceId, status: 'ONLINE' }), { qos: 1 });
        const steps = Math.floor(args.seconds * 1000 / TELEMETRY_MS);
        for (let step = 0; step < steps; step++) {
            await client.publishAsync(`${base}/telemetry`, JSON.stringify(telemetrySample(deviceId, step)), { qos: 0 });
            await new Promise(resolve => setTimeout(resolve, TELEMETRY_MS));
        }
        log(`[Demo] Sent ${steps} telemetry samples`);
        if (!args.fall) return { deviceId, steps, acked: null };

        // Free fall → impact → lying still, so the chart shows the shape before the alert.
        for (const shape of [{ svm: 0.3, pitch: 10 }, { svm: 3.4, pitch: 40 }, { svm: 1, pitch: 68 }]) {
            await client.publishAsync(`${base}/telemetry`, JSON.stringify(telemetrySample(deviceId, 0, shape)), { qos: 0 });
        }
        const alert = fallAlert(deviceId);
        await client.subscribeAsync(`${base}/event_ack`, { qos: 1 });
        const acked = new Promise(resolve => {
            const timer = setTimeout(() => resolve(false), ACK_TIMEOUT_MS);
            client.on('message', (topic, payload) => {
                try {
                    if (topic === `${base}/event_ack` && JSON.parse(payload).event_id === alert.event_id) {
                        clearTimeout(timer);
                        resolve(true);
                    }
                } catch { /* ignore malformed ack */ }
            });
        });
        await client.publishAsync(`${base}/alert`, JSON.stringify(alert), { qos: 1 });
        log(`[Demo] Sent fall alert ${alert.event_id} (source=simulator)`);
        const ok = await acked;
        log(ok ? '[Demo] event_ack STORED received' : '[Demo] No event_ack within 10 s: is the backend running with a database?');
        return { deviceId, steps, acked: ok, eventId: alert.event_id };
    } finally {
        await client.endAsync();
    }
}

if (require.main === module) {
    run().then(result => {
        if (result.acked === false) process.exitCode = 1;
    }, error => {
        // Library errors may contain credentials: print only our own messages.
        console.error(/^(Set |Unknown argument|--seconds|\[MQTT\])/.test(error.message) ? error.message : '[Demo] MQTT connection failed');
        process.exitCode = 1;
    });
}

module.exports = { run, parseArgs, telemetrySample, fallAlert, deviceConfig };
