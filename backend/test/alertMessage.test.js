const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    escapeHtml, formatLocalTime, buildFallMessage, fallKeyboard, parseCallbackData,
    buildHandledHtml, ACTIONS,
} = require('../services/alertMessage');

const EVENT = {
    id: 42, device_id: 'esp32_001', event_id: '4b5494d2-5518-4c9d-a60c-ae036179a413',
    source: 'hardware', boot_id: 'boot-001', uptime_ms: 25000, svm_peak: 3.42, pitch_angle: 68,
    is_resolved: false, is_synced: false, occurred_at: null,
    received_at: new Date('2026-12-18T10:00:00.004Z'), created_at: new Date('2026-12-18T10:00:00.006Z'),
};

test('escapeHtml escapes every HTML-significant character', () => {
    assert.equal(escapeHtml(`<b>&"'</b>`), '&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;');
    assert.equal(escapeHtml(3.5), '3.5');
});

test('local time uses Asia/Ho_Chi_Minh (UTC+7) across the day boundary', () => {
    assert.equal(formatLocalTime('2026-12-18T16:59:59Z'), '18/12/2026 23:59:59 (giờ Việt Nam)');
    assert.equal(formatLocalTime(new Date('2026-12-18T17:00:00Z')), '19/12/2026 00:00:00 (giờ Việt Nam)');
    assert.equal(formatLocalTime(null), undefined);
    assert.equal(formatLocalTime('not a date'), undefined);
});

test('fall message carries siren, device, local time, force, pitch, source, location and IDs', () => {
    const message = buildFallMessage(EVENT);
    assert.equal(message.telegramHtml, [
        '🚨 <b>CẢNH BÁO NGÃ KHẨN CẤP</b> 🚨',
        '',
        '<b>Thiết bị:</b> <code>esp32_001</code>',
        '<b>Thời điểm:</b> 18/12/2026 17:00:00 (giờ Việt Nam), lúc backend nhận',
        '<b>Lực va chạm:</b> 3.42 g',
        '<b>Góc nghiêng (pitch):</b> 68.0°',
        '<b>Nguồn:</b> vòng tay thật',
        '<b>Vị trí:</b> chưa có vị trí (thiết bị chưa có GPS)',
        '<b>Mã sự kiện:</b> #42 (4b5494d2-5518-4c9d-a60c-ae036179a413)',
        '',
        'Hãy liên hệ hoặc tới hỗ trợ người đeo ngay.',
    ].join('\n'));
    assert.match(message.text, /^🚨 CẢNH BÁO NGÃ KHẨN CẤP\n/);
    assert.match(message.text, /Lực va chạm: 3\.42 g/);
    assert.doesNotMatch(message.text, /<[a-z]/);
    assert.match(message.html, /<th[^>]*>Thiết bị<\/th><td[^>]*>esp32_001<\/td>/);
    assert.equal(message.subject, '🚨 CẢNH BÁO NGÃ KHẨN CẤP: esp32_001 (#42)');
});

test('device time is preferred, simulator is labelled and missing sensor values are explicit', () => {
    const message = buildFallMessage({ ...EVENT, source: 'simulator', occurred_at: '2026-12-18T09:59:58Z',
        svm_peak: null, pitch_angle: null, event_id: null });
    assert.match(message.telegramHtml, /CẢNH BÁO NGÃ \(MÔ PHỎNG\)/);
    assert.match(message.telegramHtml, /Thời điểm:<\/b> 18\/12\/2026 16:59:58 \(giờ Việt Nam\)\n/);
    assert.match(message.telegramHtml, /Lực va chạm:<\/b> không có dữ liệu/);
    assert.match(message.telegramHtml, /Nguồn:<\/b> mô phỏng \(simulator\)/);
    assert.match(message.telegramHtml, /Mã sự kiện:<\/b> #42\n/);
});

test('hostile values are escaped in Telegram and email HTML', () => {
    // Ingest validation forbids these characters; formatting must still not trust its input.
    const message = buildFallMessage({ ...EVENT, device_id: '<i>x</i>&', event_id: '"><script>' });
    for (const html of [message.telegramHtml, message.html]) {
        assert.ok(!html.includes('<i>x</i>'));
        assert.ok(!html.includes('<script>'));
        assert.ok(html.includes('&lt;i&gt;x&lt;/i&gt;&amp;'));
        assert.ok(html.includes('&quot;&gt;&lt;script&gt;'));
    }
    const handled = buildHandledHtml(EVENT, ACTIONS.s, { first_name: '<b>Bố</b>' }, new Date('2026-12-18T10:05:00Z'));
    assert.match(handled, /✅ <b>Đã hỗ trợ an toàn<\/b> — &lt;b&gt;Bố&lt;\/b&gt;, 18\/12\/2026 17:05:00/);
});

test('inline keyboard callback_data is compact and round-trips; anything else is rejected', () => {
    const keyboard = fallKeyboard(2147483647);
    assert.deepEqual(keyboard.inline_keyboard[0].map(b => b.text), ['Đã hỗ trợ an toàn', 'Báo nhầm']);
    for (const button of keyboard.inline_keyboard[0]) {
        assert.ok(Buffer.byteLength(button.callback_data) <= 64);
    }
    assert.deepEqual(parseCallbackData('fg:s:42'), { action: ACTIONS.s, id: 42 });
    assert.deepEqual(parseCallbackData('fg:f:2147483647'), { action: ACTIONS.f, id: 2147483647 });
    for (const bad of ['fg:x:42', 'fg:s:0', 'fg:s:042', 'fg:s:2147483648', 'fg:s:-1', 'fg:s:42 ', '', null, 42]) {
        assert.equal(parseCallbackData(bad), undefined, String(bad));
    }
});
