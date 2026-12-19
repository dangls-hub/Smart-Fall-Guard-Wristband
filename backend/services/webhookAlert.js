// [SP3-BE-01] Phụ trách: Nguyễn Hữu Chính
// Gửi tin nhắn cảnh báo khẩn cấp tới Telegram Bot (kèm Inline Keyboard) và Email người giám hộ.
// Chỉ gọi cho sự kiện MỚI đã lưu (cùng lúc phát Socket.io). notifyFall chỉ xếp hàng và trả về ngay:
// không chặn event_ack/Socket.io, không ném lỗi vào ingest. Hướng dẫn cài đặt: docs/WEBHOOK_ALERTS.md.
const { setTimeout: delay } = require('node:timers/promises');
const nodemailer = require('nodemailer');
const { resolveFallEvent } = require('../controllers/eventController');
const {
    buildFallMessage, fallKeyboard, parseCallbackData, buildHandledHtml, buildAlreadyHandledHtml,
} = require('./alertMessage');
const { createTelegramClient, TELEGRAM_TOKEN } = require('./telegramClient');

const DEFAULTS = {
    maxAttempts: 3,              // 1 send + 2 retries per channel target.
    backoffMs: [1000, 4000],     // Wait before retry 1, 2, ...
    maxRetryAfterMs: 15000,      // Cap for Telegram 429 retry_after.
    attemptTimeoutMs: 10000,     // Per HTTP/SMTP attempt.
    maxQueue: 50,                // Waiting jobs; more are dropped with a log line.
    concurrency: 2,              // Jobs in flight at once.
    stopTimeoutMs: 3000,         // Drain deadline in stop(); below the 5 s server deadline.
    pollTimeoutSec: 25,          // Telegram long polling.
    pollRetryMs: 5000,
    pollConflictRetryMs: 30000,  // 409: webhook set or another process polling the same bot.
};
const CHAT_ID = /^-?\d{1,20}$/;
const PERMANENT_SMTP = new Set(['EAUTH', 'EENVELOPE', 'EMESSAGE', 'ECONFIG']);

const sleep = (ms, signal) => delay(ms, undefined, { signal }).catch(() => {});
const trimmed = (env, key) => (typeof env[key] === 'string' ? env[key].trim() : '');

// Reads channel settings. A channel with missing/invalid keys is disabled with one warning
// that names keys only, never values.
function readWebhookConfig(env = process.env) {
    const warnings = [];
    let telegram;
    let email;

    const token = trimmed(env, 'TELEGRAM_BOT_TOKEN');
    const chats = trimmed(env, 'TELEGRAM_CHAT_ID');
    const chatIds = [...new Set(chats.split(',').map(id => id.trim()).filter(Boolean))];
    const missingTelegram = [!token && 'TELEGRAM_BOT_TOKEN', !chats && 'TELEGRAM_CHAT_ID'].filter(Boolean);
    if (missingTelegram.length) {
        warnings.push(`Telegram alerts disabled: missing ${missingTelegram.join(', ')}`);
    } else if (!TELEGRAM_TOKEN.test(token)) {
        warnings.push('Telegram alerts disabled: TELEGRAM_BOT_TOKEN has an invalid format');
    } else if (!chatIds.length || !chatIds.every(id => CHAT_ID.test(id))) {
        warnings.push('Telegram alerts disabled: TELEGRAM_CHAT_ID must be numeric chat IDs separated by commas');
    } else {
        telegram = { token, chatIds };
    }

    const host = trimmed(env, 'SMTP_HOST');
    const user = trimmed(env, 'SMTP_USER');
    const pass = typeof env.SMTP_PASS === 'string' ? env.SMTP_PASS : '';
    const to = trimmed(env, 'ALERT_EMAIL_TO');
    const from = trimmed(env, 'ALERT_EMAIL_FROM') || user;
    const portText = trimmed(env, 'SMTP_PORT') || '587';
    const port = Number(portText);
    const secureText = trimmed(env, 'SMTP_SECURE').toLowerCase();
    const missingEmail = [!host && 'SMTP_HOST', !to && 'ALERT_EMAIL_TO', !from && 'ALERT_EMAIL_FROM or SMTP_USER',
        user && !pass && 'SMTP_PASS', !user && pass && 'SMTP_USER'].filter(Boolean);
    if (missingEmail.length) {
        warnings.push(`Email alerts disabled: missing ${missingEmail.join(', ')}`);
    } else if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
        warnings.push('Email alerts disabled: SMTP_PORT must be an integer from 1 to 65535');
    } else if (!['', 'true', 'false'].includes(secureText)) {
        warnings.push('Email alerts disabled: SMTP_SECURE must be true or false');
    } else {
        // Empty SMTP_SECURE: implicit TLS on 465, STARTTLS otherwise.
        const secure = secureText ? secureText === 'true' : port === 465;
        email = { host, port, secure, auth: user ? { user, pass } : undefined, from, to };
    }
    return { telegram, email, warnings };
}

// Short reason for logs: status/code only, never URLs, tokens, passwords or addresses.
function describeError(error) {
    if (error?.name === 'TelegramError') return error.message;
    if (error?.code === 'timeout' || error?.code === 'aborted') return error.code;
    if (error?.code || error?.responseCode) {
        return `SMTP ${error.code || 'error'}${error.responseCode ? ` ${error.responseCode}` : ''}`;
    }
    return error?.name || 'unknown error';
}

// Rejects on timeout or abort; the underlying work is cancelled separately (transport.close()).
function withDeadline(promise, ms, signal) {
    return new Promise((resolve, reject) => {
        const fail = code => finish(reject, Object.assign(new Error(code), { code }));
        const timer = setTimeout(() => fail('timeout'), ms);
        const onAbort = () => fail('aborted');
        function finish(settle, value) {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            settle(value);
        }
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
        promise.then(value => finish(resolve, value), error => finish(reject, error));
    });
}

function createWebhookAlert({
    env = process.env, db, logger = console, now = () => new Date(),
    fetch = globalThis.fetch, createTransport = nodemailer.createTransport.bind(nodemailer),
    resolveEvent = resolveFallEvent, polling = true, options = {},
} = {}) {
    const settings = { ...DEFAULTS, ...options };
    const config = readWebhookConfig(env);
    for (const warning of config.warnings) logger.warn(`[Webhook] ${warning}`);

    const telegram = config.telegram
        ? createTelegramClient({ token: config.telegram.token, fetch, timeoutMs: settings.attemptTimeoutMs })
        : undefined;
    const allowedChats = new Set(config.telegram?.chatIds ?? []);
    const transport = config.email ? createTransport({
        host: config.email.host, port: config.email.port, secure: config.email.secure,
        auth: config.email.auth,
        requireTLS: !config.email.secure && Boolean(config.email.auth), // Never send the password in clear.
        connectionTimeout: settings.attemptTimeoutMs,
        greetingTimeout: settings.attemptTimeoutMs,
        socketTimeout: settings.attemptTimeoutMs,
        disableFileAccess: true,
        disableUrlAccess: true,
    }) : undefined;
    if (telegram) logger.info(`[Webhook] Telegram alerts enabled for ${allowedChats.size} chat(s)`);
    if (transport) logger.info(`[Webhook] Email alerts enabled via ${config.email.host}:${config.email.port}`);

    const queue = [];
    const running = new Set();
    const jobAbort = new AbortController();  // Cancels sends and backoff at the stop deadline.
    const pollAbort = new AbortController(); // Ends the long poll immediately on stop.
    let pumpScheduled = false;
    let stopped = false;
    let pollLoop;
    let stopPromise;

    async function send(job) {
        const message = buildFallMessage(job.event);
        if (job.channel === 'telegram') {
            await telegram.call('sendMessage', {
                chat_id: job.target,
                text: message.telegramHtml,
                parse_mode: 'HTML',
                link_preview_options: { is_disabled: true },
                reply_markup: fallKeyboard(job.event.id),
            }, { signal: jobAbort.signal });
            return;
        }
        await withDeadline(transport.sendMail({
            from: config.email.from, to: config.email.to,
            subject: message.subject, text: message.text, html: message.html,
        }), settings.attemptTimeoutMs, jobAbort.signal);
    }

    function isPermanent(error) {
        return error?.permanent === true || PERMANENT_SMTP.has(error?.code)
            || (error?.responseCode >= 500 && error?.responseCode < 600);
    }

    async function runJob(job) {
        const id = job.event.id;
        for (let attempt = 1; ; attempt += 1) {
            try {
                await send(job);
                logger.info(`[Webhook] ${job.label} sent for event #${id}`);
                return;
            } catch (error) {
                const reason = describeError(error);
                if (attempt >= settings.maxAttempts || isPermanent(error) || jobAbort.signal.aborted) {
                    logger.error(`[Webhook] ${job.label} failed for event #${id} after ${attempt} attempt(s): ${reason}`);
                    return;
                }
                const wait = error?.retryAfter !== undefined
                    ? Math.min(error.retryAfter * 1000, settings.maxRetryAfterMs)
                    : settings.backoffMs[Math.min(attempt - 1, settings.backoffMs.length - 1)];
                logger.warn(`[Webhook] ${job.label} attempt ${attempt}/${settings.maxAttempts} for event #${id} failed: ${reason}; retrying in ${wait} ms`);
                await sleep(wait, jobAbort.signal);
                if (jobAbort.signal.aborted) {
                    logger.error(`[Webhook] ${job.label} for event #${id} cancelled by shutdown`);
                    return;
                }
            }
        }
    }

    function pump() {
        pumpScheduled = false;
        while (running.size < settings.concurrency && queue.length) {
            const job = queue.shift();
            const task = runJob(job)
                .catch(() => logger.error(`[Webhook] Unexpected error sending event #${job.event.id}`))
                .finally(() => {
                    running.delete(task);
                    pump();
                });
            running.add(task);
        }
    }

    // Called by ingest for a NEW stored event only. Queues and returns synchronously; never throws.
    function notifyFall(event) {
        try {
            if (!telegram && !transport) return;
            if (!event || !Number.isSafeInteger(event.id)) {
                logger.warn('[Webhook] Fall event without numeric id ignored');
                return;
            }
            if (stopped) {
                logger.warn(`[Webhook] Shutting down; notification for event #${event.id} not sent`);
                return;
            }
            const jobs = [
                ...(telegram ? config.telegram.chatIds.map((chat, index) => ({ channel: 'telegram', target: chat,
                    label: `Telegram chat ${index + 1}/${allowedChats.size}`, event })) : []),
                ...(transport ? [{ channel: 'email', label: 'Email', event }] : []),
            ];
            for (const job of jobs) {
                if (queue.length >= settings.maxQueue) {
                    logger.error(`[Webhook] Queue full (${settings.maxQueue}); ${job.label} for event #${event.id} dropped`);
                    continue;
                }
                queue.push(job);
            }
            // Sending starts on a later tick, after ingest has finished event_ack and Socket.io.
            if (!pumpScheduled) {
                pumpScheduled = true;
                setImmediate(pump);
            }
        } catch {
            logger.error('[Webhook] Could not queue fall notification');
        }
    }

    // ---- Telegram inline buttons (long polling getUpdates) ----

    function answer(callbackId, text) {
        return telegram.call('answerCallbackQuery', { callback_query_id: callbackId, text },
            { signal: jobAbort.signal })
            .catch(error => logger.warn(`[Webhook] answerCallbackQuery failed: ${describeError(error)}`));
    }

    function editMessage(message, text) {
        return telegram.call('editMessageText', {
            chat_id: message.chat.id, message_id: message.message_id, text, parse_mode: 'HTML',
            link_preview_options: { is_disabled: true }, // No reply_markup: removes the buttons.
        }, { signal: jobAbort.signal })
            .catch(error => logger.warn(`[Webhook] editMessageText failed: ${describeError(error)}`));
    }

    // Handles one Telegram update. Never throws.
    async function handleUpdate(update) {
        const query = update?.callback_query;
        if (!telegram || !query || typeof query.id !== 'string') return;
        try {
            const message = query.message;
            if (!message || !allowedChats.has(String(message.chat?.id)) || !Number.isInteger(message.message_id)) {
                logger.warn('[Webhook] Telegram button press from an unconfigured chat ignored');
                await answer(query.id, 'Chat này không được phép xử lý cảnh báo.');
                return;
            }
            const parsed = parseCallbackData(query.data);
            if (!parsed) {
                logger.warn('[Webhook] Telegram button with malformed callback data ignored');
                await answer(query.id, 'Nút không hợp lệ.');
                return;
            }
            const { action, id } = parsed;
            if (!db) {
                logger.error(`[Webhook] Cannot resolve event #${id} from Telegram: database not configured`);
                await answer(query.id, 'Máy chủ chưa kết nối CSDL, hãy thử lại sau.');
                return;
            }
            let result;
            try {
                result = await resolveEvent(db, id);
            } catch {
                logger.error(`[Webhook] Cannot resolve event #${id} from Telegram: database error`);
                await answer(query.id, 'Lỗi máy chủ, hãy thử lại sau.');
                return;
            }
            if (!result) {
                logger.warn(`[Webhook] Telegram button for unknown event #${id}`);
                await answer(query.id, 'Không tìm thấy sự kiện.');
                return;
            }
            const userId = Number.isSafeInteger(query.from?.id) ? query.from.id : 'unknown';
            if (result.alreadyResolved) {
                logger.info(`[Webhook] Event #${id} already resolved; Telegram ${action.key} press by user ${userId} changed nothing`);
                await answer(query.id, 'Sự kiện đã được xử lý trước đó.');
                await editMessage(message, buildAlreadyHandledHtml(result.event));
                return;
            }
            if (action.key === 'false_alarm') {
                // No false-alarm column yet: stored as is_resolved = TRUE, the reason only lives in this log.
                logger.warn(`[Webhook] Event #${id} reported as FALSE ALARM via Telegram by user ${userId}; stored as resolved`);
            } else {
                logger.info(`[Webhook] Event #${id} resolved as safe via Telegram by user ${userId}`);
            }
            await answer(query.id, action.answer);
            await editMessage(message, buildHandledHtml(result.event, action, query.from, now()));
        } catch {
            logger.error('[Webhook] Unexpected error while handling a Telegram button');
        }
    }

    async function poll() {
        let offset;
        let failures = 0;
        while (!stopped) {
            let updates;
            try {
                updates = await telegram.call('getUpdates', {
                    offset, timeout: settings.pollTimeoutSec, allowed_updates: ['callback_query'],
                }, { signal: pollAbort.signal, timeout: (settings.pollTimeoutSec + 10) * 1000 });
                failures = 0;
            } catch (error) {
                if (stopped) break;
                failures += 1;
                if (error?.status === 401 || error?.status === 404) {
                    logger.error('[Webhook] Telegram rejected the bot token; button handling stopped (alerts will fail too)');
                    break;
                }
                if (failures === 1 || failures % 10 === 0) {
                    logger.warn(`[Webhook] Telegram polling failed (${failures}x): ${describeError(error)}; retrying`);
                }
                await sleep(error?.status === 409 ? settings.pollConflictRetryMs : settings.pollRetryMs, pollAbort.signal);
                continue;
            }
            for (const update of Array.isArray(updates) ? updates : []) {
                if (Number.isSafeInteger(update?.update_id)) offset = update.update_id + 1;
                await handleUpdate(update);
            }
        }
    }

    // Starts button handling (after the HTTP server listens). No-op without Telegram or in tests.
    function start() {
        if (!telegram || !polling || stopped || pollLoop) return;
        pollLoop = poll().catch(() => logger.error('[Webhook] Telegram polling stopped unexpectedly'));
    }

    async function waitIdle() {
        while (running.size || queue.length) {
            if (!running.size) pump();
            await Promise.race(running);
        }
    }

    // Stops accepting alerts, lets queued sends finish until the deadline, then cancels the rest.
    function stop({ timeoutMs = settings.stopTimeoutMs } = {}) {
        if (stopPromise) return stopPromise;
        stopped = true;
        pollAbort.abort();
        stopPromise = (async () => {
            let timer;
            const timedOut = await Promise.race([
                // A button press being handled finishes too (its DB write is already bounded).
                Promise.all([waitIdle(), pollLoop]).then(() => false),
                new Promise(resolve => { timer = setTimeout(() => resolve(true), timeoutMs); }),
            ]);
            clearTimeout(timer);
            if (timedOut) {
                const dropped = queue.length;
                queue.length = 0;
                logger.warn(`[Webhook] Stop deadline reached; cancelling ${running.size} in-flight and ${dropped} queued notification(s)`);
            }
            jobAbort.abort();
            await Promise.all([...running, pollLoop]);
            transport?.close?.();
        })();
        return stopPromise;
    }

    return {
        notifyFall, start, stop, handleUpdate,
        channels: { telegram: Boolean(telegram), email: Boolean(transport) },
        get pending() { return queue.length + running.size; },
    };
}

module.exports = { createWebhookAlert, readWebhookConfig, describeError, WEBHOOK_DEFAULTS: DEFAULTS };
