const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const state = path.join(os.homedir(), '.fallguard-tien-lan');
const stackFile = path.join(state, 'stack.env');
const project = 'fallguard-tien-lan';
const privateMount = 'type=volume,source=fallguard-tien-lan-private,target=/private';
const compose = ['compose', '--env-file', stackFile, '-p', project, '-f', path.join(__dirname, 'compose.yml')];

function docker(args, { input, capture = false } = {}) {
    const result = spawnSync('docker', args, { cwd: root, input, encoding: 'utf8',
        stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'] });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Docker command failed. See the output above.');
    return result.stdout;
}

function writeEnv(file, values) {
    const lines = Object.entries(values).map(([key, value]) => key + '=' + value);
    fs.writeFileSync(file, lines.join('\n') + '\n', { mode: 0o600 });
}

function setup(ip) {
    const addresses = Object.values(os.networkInterfaces()).flat();
    if (!addresses.some(address => address.address === ip && address.family === 'IPv4')) {
        throw new Error('Supply an IPv4 address assigned to this computer. Check ipconfig or ip -4 addr.');
    }
    docker(['info', '--format', '{{.OSType}}']);
    fs.mkdirSync(state, { recursive: true, mode: 0o700 });
    let values;
    if (fs.existsSync(stackFile)) {
        values = require('node:util').parseEnv(fs.readFileSync(stackFile, 'utf8'));
        if (values.MQTT_HOST !== ip) throw new Error('This setup already has a certificate for ' + values.MQTT_HOST + '. Use the same IP or start a separate setup after backing up the existing state.');
    } else {
        const secret = () => randomBytes(24).toString('hex');
        values = {
            MQTT_HOST: ip, MQTT_PROTOCOL: 'mqtts', MQTT_PORT: '8883',
            MQTT_USERNAME: 'fallguard_backend', MQTT_PASSWORD: secret(),
            MQTT_CA_PATH: JSON.stringify(path.join(state, 'ca.crt').replaceAll('\\', '/')),
            MQTT_TEST_DEVICE1_USERNAME: 'esp8266_tien_01', MQTT_TEST_DEVICE1_PASSWORD: secret(),
            POSTGRES_DB: 'fallguard_tien_lan', POSTGRES_USER: 'fallguard', POSTGRES_PASSWORD: secret(),
            DB_HOST: '127.0.0.1', DB_PORT: '55432', HOST: '127.0.0.1', PORT: '5500', HEARTBEAT_ENABLED: 'true',
            CORS_ORIGIN: 'http://localhost:5173', TELEGRAM_BOT_TOKEN: '', SMTP_HOST: ''
        };
        writeEnv(stackFile, values);
    }
    docker(['run', '--rm', '--mount', privateMount, '--mount',
        'type=bind,source=' + path.join(root, 'scripts', 'provision-mqtt-tls.sh') + ',target=/provision.sh,readonly',
        'alpine:3.22', 'sh', '-ec', [
            'if [ ! -s /private/ca.crt ]; then',
            '  apk add --no-cache bash openssl coreutils',
            "  tr -d '\\r' </provision.sh >/tmp/provision.sh",
            '  mkdir -p /tmp/pki-source/scripts /tmp/pki-source/certs',
            '  cp /tmp/provision.sh /tmp/pki-source/scripts/',
            '  MQTT_TLS_DIR=/tmp/pki bash /tmp/pki-source/scripts/provision.sh localhost "$1"',
            '  install -m 600 -o 1883 -g 1883 /tmp/pki/server.key /private/server.key',
            '  install -m 644 /tmp/pki/server.crt /private/server.crt',
            '  install -m 644 /tmp/pki/ca.crt /private/ca.crt',
            'fi'
        ].join('\n'), 'provision', ip]);
    const base = ['run', '--rm', '--mount', privateMount, '--entrypoint'];
    const passwords = [
        [values.MQTT_USERNAME, values.MQTT_PASSWORD],
        [values.MQTT_TEST_DEVICE1_USERNAME, values.MQTT_TEST_DEVICE1_PASSWORD]
    ];
    passwords.forEach(([user, password], index) => {
        const flags = index === 0 ? ['-c'] : [];
        docker(['run', '--rm', '-i', '--mount', privateMount, '--entrypoint', 'mosquitto_passwd',
            'eclipse-mosquitto:2', ...flags, '/private/passwd', user], { input: password + '\n' + password + '\n' });
    });
    docker([...base, '/bin/sh', 'eclipse-mosquitto:2', '-ec', 'chown 1883:1883 /private/passwd && chmod 600 /private/passwd']);
    const ca = docker([...base, 'cat', 'eclipse-mosquitto:2', '/private/ca.crt'], { capture: true });
    fs.writeFileSync(path.join(state, 'ca.crt'), ca);
    writeEnv(path.join(state, 'device.env'), {
        MQTT_HOST: ip, MQTT_PORT: '8883', MQTT_PROTOCOL: 'mqtts', DEVICE_ID: values.MQTT_TEST_DEVICE1_USERNAME,
        MQTT_USERNAME: values.MQTT_TEST_DEVICE1_USERNAME, MQTT_PASSWORD: values.MQTT_TEST_DEVICE1_PASSWORD
    });
    docker([...compose, 'up', '-d', '--wait', '--wait-timeout', '60']);
    console.log('Broker: ' + ip + ':8883 | configuration: ' + state);
    console.log('Start the backend with: node reports/tien-lan/setup.cjs backend');
}

function backend(script, args = []) {
    if (!fs.existsSync(stackFile)) throw new Error('Run setup with your LAN IP first.');
    const result = spawnSync(process.execPath, ['--env-file=' + stackFile, path.join(root, 'backend', script), ...args],
        { cwd: root, stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
}

try {
    const command = process.argv[2];
    if (command === 'backend') backend('server.js');
    else if (command === 'demo') backend('scripts/demo_device.js', ['--fall', '--seconds', '2']);
    else if (command === 'stop') docker([...compose, 'stop']);
    else setup(command);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
