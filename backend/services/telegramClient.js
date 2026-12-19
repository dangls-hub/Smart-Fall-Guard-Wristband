// [SP3-BE-01] Phụ trách: Nguyễn Hữu Chính
// Client tối thiểu cho Telegram Bot API (HTTPS + JSON) bằng fetch có sẵn của Node 22.
// Không dùng node-telegram-bot-api: bản 0.66 kéo theo request/form-data/tough-cookie có lỗ hổng
// đã công bố, trong khi backend chỉ cần 4 method. Lý do chi tiết: docs/WEBHOOK_ALERTS.md.
const API_BASE = 'https://api.telegram.org';
const TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,64}$/;

class TelegramError extends Error {
    constructor(method, { status, description, retryAfter, code } = {}) {
        // The message never contains the URL (which embeds the token) or the request body.
        super(`Telegram ${method} failed: ${status ? `HTTP ${status}` : code || 'network error'}${
            description ? ` ${String(description).slice(0, 200)}` : ''}`);
        this.name = 'TelegramError';
        this.status = status;
        this.retryAfter = retryAfter;
        // 400 bad chat/HTML, 401 bad token, 403 bot blocked/kicked, 404 bad token path: retrying cannot help.
        this.permanent = status === 400 || status === 401 || status === 403 || status === 404;
    }
}

function createTelegramClient({ token, fetch = globalThis.fetch, timeoutMs = 10000 }) {
    if (!TOKEN.test(token || '')) throw new Error('[Webhook] Invalid Telegram bot token format');

    // signal: optional external abort (shutdown); timeoutMs bounds every call.
    async function call(method, body, { signal, timeout = timeoutMs } = {}) {
        const signals = [AbortSignal.timeout(timeout)];
        if (signal) signals.push(signal);
        let response;
        try {
            response = await fetch(`${API_BASE}/bot${token}/${method}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
                signal: AbortSignal.any(signals),
            });
        } catch (error) {
            const code = error?.name === 'TimeoutError' ? 'timeout'
                : error?.name === 'AbortError' ? 'aborted'
                    : error?.cause?.code || 'network error';
            throw new TelegramError(method, { code });
        }
        let result;
        try {
            result = await response.json();
        } catch {
            throw new TelegramError(method, { status: response.status, description: 'invalid JSON response' });
        }
        if (!response.ok || !result?.ok) {
            throw new TelegramError(method, {
                status: response.status,
                description: typeof result?.description === 'string' ? result.description.replaceAll(token, '***') : undefined,
                retryAfter: Number.isInteger(result?.parameters?.retry_after) ? result.parameters.retry_after : undefined,
            });
        }
        return result.result;
    }

    return { call };
}

module.exports = { createTelegramClient, TelegramError, TELEGRAM_TOKEN: TOKEN };
