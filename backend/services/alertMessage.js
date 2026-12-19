// [SP3-BE-01] Phụ trách: Nguyễn Hữu Chính
// Định dạng nội dung cảnh báo ngã cho Telegram (HTML) và Email (text + HTML).
// Đầu vào là một dòng fall_events cùng dạng EVENT_COLUMNS (payload Socket.io / GET /api/events).
const { DAY_TIME_ZONE } = require('../controllers/eventController');

// Compact callback_data (Telegram limit: 64 bytes): "fg:s:42" = safe, "fg:f:42" = false alarm.
const CALLBACK = /^fg:([sf]):([1-9]\d{0,9})$/;
const ACTIONS = {
    s: { key: 'safe', button: 'Đã hỗ trợ an toàn', done: '✅ <b>Đã hỗ trợ an toàn</b>', answer: 'Đã ghi nhận: đã hỗ trợ an toàn.' },
    f: { key: 'false_alarm', button: 'Báo nhầm', done: '⚠️ <b>Báo nhầm</b>', answer: 'Đã ghi nhận: báo nhầm.' },
};
// No GPS in the hardware or schema yet; say so instead of inventing a location.
const NO_LOCATION = 'chưa có vị trí (thiết bị chưa có GPS)';

const localFormat = new Intl.DateTimeFormat('en-GB', {
    timeZone: DAY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
}

// "18/12/2026 17:00:00 (giờ Việt Nam)"; undefined for missing or invalid values.
function formatLocalTime(value) {
    if (value === null || value === undefined) return undefined;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    const part = Object.fromEntries(localFormat.formatToParts(date).map(p => [p.type, p.value]));
    return `${part.day}/${part.month}/${part.year} ${part.hour}:${part.minute}:${part.second} (giờ Việt Nam)`;
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value);

// Plain-text field list shared by every channel; values are escaped later per format.
function describeEvent(event) {
    const occurred = formatLocalTime(event.occurred_at);
    const received = formatLocalTime(event.received_at ?? event.created_at);
    const simulated = event.source === 'simulator';
    const fields = [
        ['Thiết bị', event.device_id ?? 'không rõ', 'code'],
        ['Thời điểm', occurred ?? (received ? `${received}, lúc backend nhận` : 'không rõ')],
        ['Lực va chạm', isNumber(event.svm_peak) ? `${event.svm_peak.toFixed(2)} g` : 'không có dữ liệu'],
        ['Góc nghiêng (pitch)', isNumber(event.pitch_angle) ? `${event.pitch_angle.toFixed(1)}°` : 'không có dữ liệu'],
        ['Nguồn', simulated ? 'mô phỏng (simulator)' : event.source === 'hardware' ? 'vòng tay thật' : 'không rõ'],
        ['Vị trí', NO_LOCATION],
        ['Mã sự kiện', `#${event.id}${event.event_id ? ` (${event.event_id})` : ''}`],
    ];
    const title = simulated ? 'CẢNH BÁO NGÃ (MÔ PHỎNG)' : 'CẢNH BÁO NGÃ KHẨN CẤP';
    return { title, fields };
}

// Returns { subject, text, html, telegramHtml } for one stored fall event.
function buildFallMessage(event) {
    const { title, fields } = describeEvent(event);
    const telegramHtml = [`🚨 <b>${escapeHtml(title)}</b> 🚨`, '',
        ...fields.map(([label, value, tag]) => `<b>${escapeHtml(label)}:</b> ${tag
            ? `<${tag}>${escapeHtml(value)}</${tag}>` : escapeHtml(value)}`),
        '', 'Hãy liên hệ hoặc tới hỗ trợ người đeo ngay.'].join('\n');
    const text = [`🚨 ${title}`, '', ...fields.map(([label, value]) => `${label}: ${value}`), '',
        'Hãy liên hệ hoặc tới hỗ trợ người đeo ngay.',
        'Đánh dấu đã xử lý trên dashboard hoặc bằng nút trong tin nhắn Telegram.'].join('\n');
    const rows = fields.map(([label, value]) => `<tr><th align="left" style="padding:4px 12px 4px 0">${
        escapeHtml(label)}</th><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`).join('');
    const html = `<!doctype html><html><body style="font-family:Arial,sans-serif">`
        + `<h2 style="color:#b00020">🚨 ${escapeHtml(title)}</h2><table>${rows}</table>`
        + '<p><b>Hãy liên hệ hoặc tới hỗ trợ người đeo ngay.</b></p>'
        + '<p>Đánh dấu đã xử lý trên dashboard hoặc bằng nút trong tin nhắn Telegram.</p></body></html>';
    const subject = `🚨 ${title}: ${event.device_id ?? 'không rõ'} (#${event.id})`;
    return { subject, text, html, telegramHtml };
}

function fallKeyboard(eventId) {
    return { inline_keyboard: [[
        { text: ACTIONS.s.button, callback_data: `fg:s:${eventId}` },
        { text: ACTIONS.f.button, callback_data: `fg:f:${eventId}` },
    ]] };
}

// Returns { action, id } or undefined for anything not produced by fallKeyboard.
function parseCallbackData(data) {
    const match = typeof data === 'string' ? CALLBACK.exec(data) : null;
    if (!match) return undefined;
    const id = Number(match[2]);
    if (id > 2147483647) return undefined; // fall_events.id is SERIAL.
    return { action: ACTIONS[match[1]], id };
}

function displayName(user) {
    const name = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();
    if (name) return name.slice(0, 64);
    if (user?.username) return `@${String(user.username).slice(0, 32)}`;
    return user?.id ? `Telegram ${user.id}` : 'không rõ';
}

// Message text after a button press: original alert plus who handled it, how and when.
function buildHandledHtml(event, action, user, at) {
    return `${buildFallMessage(event).telegramHtml}\n\n${action.done} — ${escapeHtml(displayName(user))}`
        + `, ${escapeHtml(formatLocalTime(at) ?? '')}`;
}

function buildAlreadyHandledHtml(event) {
    return `${buildFallMessage(event).telegramHtml}\n\nℹ️ <i>Sự kiện đã được xử lý trước đó (dashboard hoặc người khác).</i>`;
}

module.exports = {
    ACTIONS, NO_LOCATION, escapeHtml, formatLocalTime, buildFallMessage, fallKeyboard,
    parseCallbackData, displayName, buildHandledHtml, buildAlreadyHandledHtml,
};
