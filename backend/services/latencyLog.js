// [SP4-BE-01] Phụ trách: Nguyễn Hữu Chính
// Opt-in latency marks for point B (docs/LATENCY_TEST_PLAN.md). One JSON object per line so the
// backend log can be joined by event_id with firmware (A0/A1) and dashboard (C) logs by
// scripts/latency_report.js. Disabled unless LATENCY_LOG=1: then mark() does nothing.
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');

const PREFIX = '[Latency] ';

function isEnabled(env) {
    return ['1', 'true'].includes(String(env.LATENCY_LOG ?? '').trim().toLowerCase());
}

// t_ms is server wall-clock epoch ms: only comparable with other hosts after clock sync.
// mono_ms is performance.now() and is only meaningful between marks of this same process.
function createLatencyLog({ env = process.env, logger = console, clock = Date.now,
    monotonic = () => performance.now(), openFile = file => fs.createWriteStream(file, { flags: 'a' }) } = {}) {
    if (!isEnabled(env)) return { enabled: false, mark() {}, close: async () => {} };

    const file = typeof env.LATENCY_LOG_FILE === 'string' && env.LATENCY_LOG_FILE.trim();
    let stream;
    if (file) {
        stream = openFile(file);
        stream.on('error', () => {
            logger.error('[Latency] Cannot write latency log file; falling back to console');
            stream = undefined;
        });
    }

    function mark(point, fields, at) {
        const record = { src: 'backend', point, ...fields,
            t_ms: at instanceof Date ? at.getTime() : clock(), mono_ms: Number(monotonic().toFixed(3)) };
        const line = JSON.stringify(record);
        if (stream) stream.write(`${line}\n`);
        else logger.info(`${PREFIX}${line}`);
    }

    function close() {
        if (!stream) return Promise.resolve();
        const s = stream;
        stream = undefined;
        return new Promise(resolve => s.end(resolve));
    }

    logger.info(`[Latency] Point B logging enabled${file ? ' (file)' : ' (console)'}`);
    return { enabled: true, mark, close };
}

module.exports = { createLatencyLog, isEnabled, PREFIX };
