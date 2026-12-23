// [SP1-BE-01, SP2-BE-01, SP2-BE-02, SP3-BE-01 & SP3-BE-02] Phụ trách: Nguyễn Hữu Chính
// Express + MQTT transport, PostgreSQL-backed REST API, fall-alert and telemetry ingest + Socket.io
// gateway, Telegram/Email fall notifications, downlink commands with command_ack, simulator run
// storage and optional device heartbeat.
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const express = require('express');
const cors = require('cors');
const { createMqttService } = require('./services/mqttService');
const { createApiRouter, apiErrorHandler } = require('./routes/api');
const { createAlertIngest } = require('./services/alertIngest');
const { createTelemetryIngest } = require('./services/telemetryIngest');
const { createCommandService } = require('./services/commandService');
const { createSocketGateway } = require('./services/socketService');
const { createWebhookAlert } = require('./services/webhookAlert');
const { createLatencyLog } = require('./services/latencyLog');
const { createDatabase } = require('../database/db_helper');
const { createHeartbeat } = require('../services/heartbeat_daemon');

const DB_KEYS = ['DB_HOST', 'DB_PORT', 'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'];

// webhookDeps: test-only overrides for the Telegram/Email senders (fetch, createTransport, ...).
function startServer({ env = process.env, logger = console, shutdownTimeoutMs = 5000, webhookDeps = {} } = {}) {
    const app = express();
    const PORT = env.PORT || 5000;
    const HOST = env.HOST || '127.0.0.1';

    // One pool shared by REST and heartbeat. The pool connects lazily, so HTTP and MQTT
    // still start while PostgreSQL is down; API calls then answer 503 instead of hanging.
    // Heartbeat requires the database; without DB configuration the API answers 503.
    const heartbeatEnabled = env.HEARTBEAT_ENABLED === 'true';
    const dbConfigured = DB_KEYS.every(key => typeof env[key] === 'string' && env[key].trim());
    const db = heartbeatEnabled || dbConfigured ? createDatabase(env, logger, {
        connectionTimeoutMillis: 1500,
        statementTimeoutMillis: 2000,
        queryTimeoutMillis: 3000,
    }) : undefined;
    const heartbeat = heartbeatEnabled ? createHeartbeat({ db, logger }) : undefined;
    const corsOrigin = env.CORS_ORIGIN || 'http://localhost:5173';

    // Alerts are acknowledged only after they are stored, so ingest needs the database.
    // Socket.io attaches to the HTTP server below; emitFall is bound late.
    let socketGateway;
    // Each channel disables itself with one warning when its .env keys are missing.
    const webhookAlert = createWebhookAlert({ env, db, logger, ...webhookDeps });
    const latency = createLatencyLog({ env, logger }); // SP4-BE-01, opt-in via LATENCY_LOG=1.
    const ingest = db ? createAlertIngest({
        db, logger, latency,
        publish: (topic, data) => mqttService.publish(topic, data),
        // New events only. notifyFall just queues (sends on a later tick) and never throws.
        emitFall: event => {
            try {
                socketGateway?.emitFall(event);
            } finally {
                webhookAlert.notifyFall(event);
            }
        },
    }) : undefined;
    if (!ingest) logger.warn('[Alert] Database not configured; fall alerts will not be stored or acknowledged');
    // Live chart works without a database; samples are stored only when db exists.
    const telemetry = createTelemetryIngest({
        db, logger,
        emitTelemetry: sample => socketGateway?.emitTelemetry(sample),
    });
    // Commands are logged before publishing, so they also need the database.
    const commands = db ? createCommandService({
        db, logger,
        publish: (topic, data, options) => mqttService.publish(topic, data, options),
        isConnected: () => mqttService.isConnected(),
    }) : undefined;

    app.use(cors({ origin: corsOrigin }));
    app.use(express.json());
    app.set('fallguard:alertIngest', ingest);
    app.use('/api', createApiRouter({ db, commands, logger, alertIngest: ingest }));
    app.use('/api', apiErrorHandler(logger));
    const mqttService = createMqttService({ env, logger, onMessage(topic, data, packet) {
        heartbeat?.onMessage(topic, data, packet);
        ingest?.onMessage(topic, data, packet);
        telemetry.onMessage(topic, data, packet);
        commands?.onMessage(topic, data, packet);
    } });

    async function stopHeartbeat() {
        await Promise.all([heartbeat?.stop(), ingest?.stop(), telemetry.stop(), commands?.stop()]);
        await webhookAlert.stop(); // After ingest, so alerts stored during drain are still queued.
        await latency.close();
    }

    let server;
    try {
        mqttService.start();
        server = app.listen(PORT, HOST, () => {
            heartbeat?.start();
            webhookAlert.start();
            logger.info(`Smart Fall-Guard backend running at http://${HOST}:${server.address().port}`);
        });
    } catch (error) {
        void mqttService.stop().catch(() => {});
        void stopHeartbeat().finally(() => db?.close()).catch(() => {});
        throw error;
    }
    socketGateway = createSocketGateway({ httpServer: server, corsOrigin, logger });
    const sockets = new Set();
    server.on('connection', socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });

    let shutdownPromise;
    function shutdown() {
        if (shutdownPromise) return shutdownPromise;
        logger.info('[App] Shutting down HTTP and MQTT');
        shutdownPromise = (async () => {
            let timer;
            try {
                await Promise.race([
                    // Active REST handlers may still need a second query while HTTP drains.
                    // Keep the shared pool open until all consumers have stopped.
                    Promise.all([
                        new Promise((resolve, reject) => server.close(error => {
                            if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
                            else resolve();
                        })),
                        socketGateway.close(),
                        mqttService.stop(),
                        stopHeartbeat(),
                    ]).then(() => db?.close()),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => {
                            for (const socket of sockets) socket.destroy();
                            reject(new Error('Shutdown deadline exceeded'));
                        }, shutdownTimeoutMs);
                    }),
                ]);
                logger.info('[App] HTTP and MQTT stopped');
            } finally {
                clearTimeout(timer);
                process.removeListener('SIGINT', onSignal);
                process.removeListener('SIGTERM', onSignal);
            }
        })();
        return shutdownPromise;
    }
    function onSignal() {
        void shutdown().catch(() => {
            logger.error('[App] Shutdown failed or timed out; forcing exit');
            process.exit(1);
        });
    }
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    server.on('error', () => {
        logger.error('[HTTP] Could not listen; check HOST/PORT and port availability');
        process.exitCode = 1;
        onSignal();
    });
    return { app, server, mqttService, socketGateway, webhookAlert, shutdown };
}

if (require.main === module) {
    try {
        startServer();
    } catch (error) {
        console.error(/^\[(MQTT|DB)\]/.test(error.message) ? error.message : '[App] Startup failed');
        process.exitCode = 1;
    }
}

module.exports = { startServer };
