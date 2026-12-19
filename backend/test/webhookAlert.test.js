// [SP3-BE-01] Telegram/Email notifications with fake Bot API (fetch) and fake SMTP transport.
// No test reaches the network: every channel uses an injected fake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { createWebhookAlert, readWebhookConfig } = require('../services/webhookAlert');
const { createAlertIngest } = require('../services/alertIngest');
const { buildFallMessage } = require('../services/alertMessage');

const TOKEN = `123456789:${'A'.repeat(20)}secretTOKENpart_xyz`;
const SMTP_PASS = 'abcd efgh ijkl mnop';
const TELEGRAM_ENV = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-1001234567890' };
const EMAIL_ENV = { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_USER: 'bot@example.test',
    SMTP_PASS, ALERT_EMAIL_TO: 'family@example.test' };
const EVENT = { id: 42, device_id: 'esp32_001', event_id: 'evt-1', source: 'hardware', svm_peak: 3.42,
    pitch_angle: 68, is_resolved: false, occurred_at: null, received_at: new Date('2026-12-18T10:00:00Z') };
const FAST = { backoffMs: [5, 5], attemptTimeoutMs: 200, stopTimeoutMs: 300 };

function recorder() {
    const lines = [];
    const log = level => (...args) => lines.push(`${level} ${args.join(' ')}`);
    return { lines, logger: { info: log('info'), warn: log('warn'), error: log('error') } };
}

// Fake Bot API. reply(method, body, n) returns { status, body } or a promise; default ok.
function fakeTelegram(reply = () => undefined) {
    const calls = [];
    const fetch = async (url, init) => {
        const method = url.split('/').at(-1);
        const body = JSON.parse(init.body);
        const n = calls.filter(c => c.method === method).length + 1;
        calls.push({ url, method, body });
        const answer = await reply(method, body, n, init.signal);
        const status = answer?.status ?? 200;
        const payload = answer?.body ?? { ok: true, result: method === 'getUpdates' ? [] : { message_id: 7 } };
        return { ok: status < 300, status, json: async () => payload };
    };
    return { calls, fetch, of: method => calls.filter(c => c.method === method) };
}

// Resolves only when aborted, like fetch with an AbortSignal on a dead network.
const hang = signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

function fakeSmtp(send = async () => ({ messageId: '<x>' })) {
    const smtp = { options: undefined, mails: [], closed: 0 };
    smtp.createTransport = options => {
        smtp.options = options;
        return {
            sendMail: mail => { smtp.mails.push(mail); return send(mail, smtp.mails.length); },
            close: () => { smtp.closed += 1; },
        };
    };
    return smtp;
}

async function settle(webhook) {
    for (let i = 0; i < 200 && webhook.pending; i++) await sleep(5);
}

test('config: each channel is disabled by one warning naming keys only', () => {
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: { SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'u@example.test' }, logger,
        fetch: () => assert.fail('no network'), createTransport: () => assert.fail('no SMTP') });
    assert.deepEqual(webhook.channels, { telegram: false, email: false });
    assert.deepEqual(lines, [
        'warn [Webhook] Telegram alerts disabled: missing TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID',
        'warn [Webhook] Email alerts disabled: missing ALERT_EMAIL_TO, SMTP_PASS',
    ]);
    webhook.notifyFall(EVENT);
    assert.equal(webhook.pending, 0);

    const bad = readWebhookConfig({ TELEGRAM_BOT_TOKEN: 'not-a-token', TELEGRAM_CHAT_ID: '1',
        ...EMAIL_ENV, SMTP_PORT: '99999' });
    assert.deepEqual(bad.warnings, ['Telegram alerts disabled: TELEGRAM_BOT_TOKEN has an invalid format',
        'Email alerts disabled: SMTP_PORT must be an integer from 1 to 65535']);
    assert.match(readWebhookConfig({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '@family' }).warnings[0],
        /TELEGRAM_CHAT_ID must be numeric/);
    for (const line of [...lines, ...bad.warnings]) {
        assert.ok(!line.includes('not-a-token') && !line.includes('u@example.test'), line);
    }
});

test('config: chat list, SMTP_SECURE default by port, sender defaults to SMTP_USER', () => {
    const config = readWebhookConfig({ TELEGRAM_BOT_TOKEN: ` ${TOKEN} `, TELEGRAM_CHAT_ID: '-100123, 456,456',
        ...EMAIL_ENV, SMTP_PORT: '465' });
    assert.deepEqual(config.warnings, []);
    assert.deepEqual(config.telegram, { token: TOKEN, chatIds: ['-100123', '456'] });
    assert.deepEqual(config.email, { host: 'smtp.example.test', port: 465, secure: true,
        auth: { user: 'bot@example.test', pass: SMTP_PASS }, from: 'bot@example.test', to: 'family@example.test' });
    assert.equal(readWebhookConfig({ ...EMAIL_ENV, SMTP_SECURE: 'false', SMTP_PORT: '465' }).email.secure, false);
    assert.equal(readWebhookConfig({ ...EMAIL_ENV, ALERT_EMAIL_FROM: 'Fall-Guard <a@b.test>' }).email.from,
        'Fall-Guard <a@b.test>');
});

test('Telegram: HTML alert with both buttons is sent to every configured chat', async () => {
    const telegram = fakeTelegram();
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: { ...TELEGRAM_ENV, TELEGRAM_CHAT_ID: '-100123,456' },
        logger, fetch: telegram.fetch, polling: false, options: FAST });
    assert.deepEqual(webhook.channels, { telegram: true, email: false });
    webhook.notifyFall(EVENT);
    await settle(webhook);
    const sent = telegram.of('sendMessage');
    assert.deepEqual(sent.map(c => c.body.chat_id), ['-100123', '456']);
    assert.equal(sent[0].url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
    assert.deepEqual(sent[0].body, {
        chat_id: '-100123', text: buildFallMessage(EVENT).telegramHtml, parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [[
            { text: 'Đã hỗ trợ an toàn', callback_data: 'fg:s:42' },
            { text: 'Báo nhầm', callback_data: 'fg:f:42' },
        ]] },
    });
    assert.ok(lines.includes('info [Webhook] Telegram chat 2/2 sent for event #42'));
    assert.ok(lines.every(line => !line.includes(TOKEN.split(':')[1])), 'token never logged');
    await webhook.stop();
});

test('Email: plain text + HTML over SMTP with TLS required for the password, closed on stop', async () => {
    const smtp = fakeSmtp();
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: EMAIL_ENV, logger, createTransport: smtp.createTransport,
        fetch: () => assert.fail('no network'), options: FAST });
    webhook.notifyFall(EVENT);
    await settle(webhook);
    const message = buildFallMessage(EVENT);
    assert.deepEqual(smtp.mails, [{ from: 'bot@example.test', to: 'family@example.test',
        subject: message.subject, text: message.text, html: message.html }]);
    assert.equal(smtp.options.requireTLS, true);
    assert.equal(smtp.options.secure, false);
    assert.equal(smtp.options.disableFileAccess, true);
    assert.equal(smtp.options.socketTimeout, FAST.attemptTimeoutMs);
    await webhook.stop();
    assert.equal(smtp.closed, 1);
    assert.ok(lines.every(line => !line.includes(SMTP_PASS)));
});

test('retries are bounded: 3 attempts on server errors, 1 on permanent errors, failures logged without secrets', async () => {
    const telegram = fakeTelegram(() => ({ status: 502, body: { ok: false, description: 'Bad Gateway' } }));
    const smtp = fakeSmtp(async () => { throw Object.assign(new Error(`535 auth failed ${SMTP_PASS}`), { code: 'EAUTH', responseCode: 535 }); });
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: { ...TELEGRAM_ENV, ...EMAIL_ENV }, logger, fetch: telegram.fetch,
        createTransport: smtp.createTransport, polling: false, options: FAST });
    webhook.notifyFall(EVENT);
    await settle(webhook);
    assert.equal(telegram.of('sendMessage').length, 3);
    assert.equal(smtp.mails.length, 1, 'authentication errors are not retried');
    assert.equal(lines.filter(l => l.startsWith('warn [Webhook] Telegram chat 1/1 attempt')).length, 2);
    assert.ok(lines.includes('error [Webhook] Telegram chat 1/1 failed for event #42 after 3 attempt(s): Telegram sendMessage failed: HTTP 502 Bad Gateway'));
    assert.ok(lines.includes('error [Webhook] Email failed for event #42 after 1 attempt(s): SMTP EAUTH 535'));
    assert.ok(lines.every(l => !l.includes(SMTP_PASS) && !l.includes(TOKEN)));

    const blocked = fakeTelegram(() => ({ status: 403, body: { ok: false, description: 'Forbidden: bot was blocked by the user' } }));
    const second = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: blocked.fetch, polling: false, options: FAST });
    second.notifyFall(EVENT);
    await settle(second);
    assert.equal(blocked.of('sendMessage').length, 1);
    await Promise.all([webhook.stop(), second.stop()]);
});

test('per-attempt timeout and Telegram 429 retry_after are honoured', async () => {
    const telegram = fakeTelegram((method, body, n, signal) => (n === 1
        ? { status: 429, body: { ok: false, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
        : hang(signal)));
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: telegram.fetch, polling: false,
        options: { ...FAST, attemptTimeoutMs: 50, maxRetryAfterMs: 20 } });
    const started = Date.now();
    webhook.notifyFall(EVENT);
    await settle(webhook);
    assert.equal(telegram.of('sendMessage').length, 3);
    assert.ok(lines.some(l => /attempt 1\/3 .* HTTP 429 Too Many Requests; retrying in 20 ms/.test(l)), 'retry_after capped');
    assert.ok(lines.some(l => /failed for event #42 after 3 attempt\(s\): Telegram sendMessage failed: timeout/.test(l)));
    assert.ok(Date.now() - started < 1000);
    await webhook.stop();
});

test('notifyFall queues and returns synchronously and never throws', () => {
    let calledSync = false;
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, polling: false, options: FAST,
        fetch: () => { calledSync = true; throw new Error('boom'); } });
    assert.equal(webhook.notifyFall(EVENT), undefined);
    assert.equal(calledSync, false, 'nothing is sent on the caller stack');
    assert.doesNotThrow(() => webhook.notifyFall(undefined));
    assert.doesNotThrow(() => webhook.notifyFall({ id: 'x' }));
    assert.ok(lines.includes('warn [Webhook] Fall event without numeric id ignored'));
    return webhook.stop();
});

test('queue is bounded; extra jobs are dropped with a log line', async () => {
    const telegram = fakeTelegram((method, body, n, signal) => hang(signal));
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: telegram.fetch, polling: false,
        options: { ...FAST, maxQueue: 2, concurrency: 1, attemptTimeoutMs: 10000, stopTimeoutMs: 50 } });
    for (let id = 1; id <= 4; id++) webhook.notifyFall({ ...EVENT, id });
    assert.equal(webhook.pending, 2);
    assert.ok(lines.includes('error [Webhook] Queue full (2); Telegram chat 1/1 for event #3 dropped'));
    await webhook.stop();
});

// Same wiring as server.js: alertIngest → (Socket.io emit, then webhook.notifyFall).
test('only NEW stored events notify; event_ack and socket are not delayed by a hanging sender', { timeout: 5000 }, async t => {
    const telegram = fakeTelegram((method, body, n, signal) => hang(signal));
    const smtp = fakeSmtp(() => new Promise(() => {}));
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: { ...TELEGRAM_ENV, ...EMAIL_ENV }, logger, fetch: telegram.fetch,
        createTransport: smtp.createTransport, polling: false,
        options: { ...FAST, attemptTimeoutMs: 60000, stopTimeoutMs: 100 } });
    t.after(() => webhook.stop()); // Also cancels the hanging sends if an assertion fails.
    const acks = [];
    const emits = [];
    let stored = false;
    const ingest = createAlertIngest({
        logger,
        db: { async query() {
            if (stored) return { rows: [] }; // Duplicate: ON CONFLICT DO NOTHING returns no row.
            stored = true;
            return { rows: [{ ...EVENT }] };
        } },
        publish: async (topic, data) => { acks.push(data); },
        emitFall: event => {
            try { emits.push(event); } finally { webhook.notifyFall(event); }
        },
    });
    const alert = { event_id: 'evt-1', device_id: 'esp32_001', event: 'FALL_CONFIRMED', source: 'hardware',
        svm_peak: 3.42, pitch: 68 };
    const topic = 'fallguard/v1/devices/esp32_001/alert';
    const started = Date.now();
    ingest.onMessage(topic, alert, { retain: false });
    ingest.onMessage(topic, alert, { retain: false, dup: true });
    await Promise.race([ingest.stop(), sleep(1000)]);
    const ingestMs = Date.now() - started;
    assert.equal(acks.length, 2, 'both copies acknowledged');
    assert.equal(emits.length, 1, 'socket emitted once');
    assert.ok(ingestMs < 100, `ingest finished in ${ingestMs} ms while senders hang`);
    await sleep(30);
    assert.equal(telegram.of('sendMessage').length, 1, 'one Telegram alert for one new event');
    assert.equal(smtp.mails.length, 1, 'one email for one new event');

    const stopStarted = Date.now();
    await webhook.stop();
    assert.ok(Date.now() - stopStarted < 1000, 'stop() cancels hanging sends after its deadline');
    assert.ok(lines.includes('warn [Webhook] Stop deadline reached; cancelling 2 in-flight and 0 queued notification(s)'));
    assert.equal(smtp.closed, 1);
});

test('stop(): drains queued sends before the deadline, then refuses new alerts', async () => {
    const telegram = fakeTelegram(async () => { await sleep(20); });
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: telegram.fetch, polling: false,
        options: { ...FAST, concurrency: 1, stopTimeoutMs: 2000 } });
    webhook.notifyFall({ ...EVENT, id: 1 });
    webhook.notifyFall({ ...EVENT, id: 2 });
    const stopping = webhook.stop();
    assert.equal(webhook.stop(), stopping, 'idempotent');
    await stopping;
    assert.equal(telegram.of('sendMessage').length, 2, 'queued alerts were drained');
    webhook.notifyFall({ ...EVENT, id: 3 });
    await sleep(20);
    assert.equal(telegram.of('sendMessage').length, 2);
    assert.ok(lines.includes('warn [Webhook] Shutting down; notification for event #3 not sent'));
});

// ---- Inline buttons ----

function callback(data, { chatId = -1001234567890, from = { id: 99, first_name: 'Lan', last_name: 'Nguyễn' } } = {}) {
    return { update_id: 1, callback_query: { id: 'cq-1', from, data,
        message: { message_id: 555, chat: { id: chatId, type: 'group' } } } };
}

function buttonHarness(resolveEvent) {
    const telegram = fakeTelegram();
    const { lines, logger } = recorder();
    const resolved = [];
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: telegram.fetch, polling: false,
        db: { query: () => assert.fail('resolve goes through resolveEvent') },
        now: () => new Date('2026-12-18T10:05:00Z'),
        resolveEvent: async (db, id) => { resolved.push(id); return resolveEvent(id); },
        options: FAST });
    return { telegram, lines, resolved, webhook };
}

test('button "Đã hỗ trợ an toàn": resolves, answers, edits message with who and when', async () => {
    const { telegram, lines, resolved, webhook } = buttonHarness(id => ({ event: { ...EVENT, id, is_resolved: true }, alreadyResolved: false }));
    await webhook.handleUpdate(callback('fg:s:42'));
    assert.deepEqual(resolved, [42]);
    assert.deepEqual(telegram.of('answerCallbackQuery').map(c => c.body),
        [{ callback_query_id: 'cq-1', text: 'Đã ghi nhận: đã hỗ trợ an toàn.' }]);
    const [edit] = telegram.of('editMessageText');
    assert.equal(edit.body.chat_id, -1001234567890);
    assert.equal(edit.body.message_id, 555);
    assert.equal(edit.body.parse_mode, 'HTML');
    assert.equal(edit.body.reply_markup, undefined, 'buttons removed');
    assert.ok(edit.body.text.startsWith(buildFallMessage(EVENT).telegramHtml));
    assert.ok(edit.body.text.endsWith('✅ <b>Đã hỗ trợ an toàn</b> — Lan Nguyễn, 18/12/2026 17:05:00 (giờ Việt Nam)'));
    assert.ok(lines.includes('info [Webhook] Event #42 resolved as safe via Telegram by user 99'));
});

test('button "Báo nhầm": also resolves (no false-alarm column) and is logged as false alarm', async () => {
    const { telegram, lines, resolved, webhook } = buttonHarness(id => ({ event: { ...EVENT, id }, alreadyResolved: false }));
    await webhook.handleUpdate(callback('fg:f:42', { from: { id: 7, username: 'chau_<b>' } }));
    assert.deepEqual(resolved, [42]);
    assert.equal(telegram.of('answerCallbackQuery')[0].body.text, 'Đã ghi nhận: báo nhầm.');
    assert.ok(telegram.of('editMessageText')[0].body.text.endsWith('⚠️ <b>Báo nhầm</b> — @chau_&lt;b&gt;, 18/12/2026 17:05:00 (giờ Việt Nam)'));
    assert.ok(lines.includes('warn [Webhook] Event #42 reported as FALSE ALARM via Telegram by user 7; stored as resolved'));
});

test('second press is idempotent: nothing changes, user is told it was already handled', async () => {
    const { telegram, lines, webhook } = buttonHarness(id => ({ event: { ...EVENT, id, is_resolved: true }, alreadyResolved: true }));
    await webhook.handleUpdate(callback('fg:s:42'));
    assert.equal(telegram.of('answerCallbackQuery')[0].body.text, 'Sự kiện đã được xử lý trước đó.');
    assert.match(telegram.of('editMessageText')[0].body.text, /đã được xử lý trước đó/);
    assert.doesNotMatch(telegram.of('editMessageText')[0].body.text, /Lan/);
    assert.ok(lines.some(l => /Event #42 already resolved; Telegram safe press by user 99 changed nothing/.test(l)));
});

test('buttons from other chats, malformed data, unknown events and DB errors do not resolve anything wrongly', async () => {
    const { telegram, resolved, webhook } = buttonHarness(() => undefined);
    await webhook.handleUpdate(callback('fg:s:42', { chatId: 111 }));
    await webhook.handleUpdate({ update_id: 2, callback_query: { id: 'cq-2', data: 'fg:s:42' } }); // No message.
    for (const data of ['fg:s:abc', 'fg:x:42', 'fg:s:99999999999', '', undefined]) {
        await webhook.handleUpdate(callback(data));
    }
    await webhook.handleUpdate({ update_id: 3, message: { text: 'hi' } }); // Not a button.
    assert.deepEqual(resolved, [], 'nothing reached the database');
    assert.deepEqual(telegram.of('answerCallbackQuery').map(c => c.body.text), [
        'Chat này không được phép xử lý cảnh báo.', 'Chat này không được phép xử lý cảnh báo.',
        'Nút không hợp lệ.', 'Nút không hợp lệ.', 'Nút không hợp lệ.', 'Nút không hợp lệ.', 'Nút không hợp lệ.',
    ]);
    assert.equal(telegram.of('editMessageText').length, 0);

    await webhook.handleUpdate(callback('fg:s:41'));
    assert.deepEqual(resolved, [41]);
    assert.equal(telegram.of('answerCallbackQuery').at(-1).body.text, 'Không tìm thấy sự kiện.');

    const failing = buttonHarness(() => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }); });
    await failing.webhook.handleUpdate(callback('fg:s:42'));
    assert.equal(failing.telegram.of('answerCallbackQuery')[0].body.text, 'Lỗi máy chủ, hãy thử lại sau.');
    assert.equal(failing.telegram.of('editMessageText').length, 0);
    assert.ok(failing.lines.includes('error [Webhook] Cannot resolve event #42 from Telegram: database error'));
});

test('polling: confirms offsets, handles buttons, survives errors and stops promptly', async () => {
    const offsets = [];
    const telegram = fakeTelegram((method, body, n, signal) => {
        if (method !== 'getUpdates') return undefined;
        offsets.push(body.offset);
        assert.deepEqual(body.allowed_updates, ['callback_query']);
        if (n === 1) return { status: 502, body: { ok: false, description: 'Bad Gateway' } };
        if (n === 2) return { body: { ok: true, result: [{ ...callback('fg:s:42'), update_id: 10 }] } };
        return hang(signal); // Long poll with nothing new.
    });
    const { lines, logger } = recorder();
    const resolved = [];
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: telegram.fetch, db: {},
        resolveEvent: async (db, id) => { resolved.push(id); return { event: { ...EVENT, id }, alreadyResolved: false }; },
        options: { ...FAST, pollRetryMs: 5 } });
    webhook.start();
    webhook.start(); // Second call is a no-op.
    for (let i = 0; i < 100 && offsets.length < 3; i++) await sleep(5);
    assert.deepEqual(offsets, [undefined, undefined, 11]);
    assert.deepEqual(resolved, [42]);
    assert.ok(lines.some(l => /Telegram polling failed \(1x\): Telegram getUpdates failed: HTTP 502/.test(l)));
    const started = Date.now();
    await webhook.stop();
    assert.ok(Date.now() - started < 200, 'long poll aborted on stop');
    assert.equal(offsets.length, 3, 'no polling after stop');
});

test('polling stops for good when Telegram rejects the token', async () => {
    const telegram = fakeTelegram(() => ({ status: 401, body: { ok: false, description: 'Unauthorized' } }));
    const { lines, logger } = recorder();
    const webhook = createWebhookAlert({ env: TELEGRAM_ENV, logger, fetch: telegram.fetch, options: FAST });
    webhook.start();
    await sleep(30);
    assert.equal(telegram.of('getUpdates').length, 1);
    assert.ok(lines.some(l => l.startsWith('error [Webhook] Telegram rejected the bot token')));
    await webhook.stop();
});
