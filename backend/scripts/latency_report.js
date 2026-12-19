#!/usr/bin/env node
// [SP4-BE-01] Phụ trách: Nguyễn Hữu Chính
// Joins latency marks from firmware (A0/A1), backend (B, D, B_emit) and dashboard (C) by event_id
// and prints n / mean / p50 / p95 / max per interval, plus CSV for docs/LATENCY_TEST_RESULTS.xlsx.
// Input format and collection steps: docs/LATENCY_TOOLING.md.
//
//   node backend/scripts/latency_report.js device.jsonl backend.jsonl dashboard.jsonl \
//        [--csv events.csv] [--summary-csv summary.csv] [--source hardware]
'use strict';
const fs = require('node:fs');

const TARGET_A1_C_MS = 2000;
const POINTS = ['A0', 'A1', 'B', 'D', 'B_emit', 'C'];
// Points every complete online trial must have; D and B_emit are backend detail.
const REQUIRED = ['A0', 'A1', 'B', 'C'];
// Which host's clock produced each point. Intervals inside one host use mono_ms when both
// marks have it; across hosts they use wall-clock t_ms and inherit both clocks' errors.
const HOST = { A0: 'device', A1: 'device', B: 'backend', D: 'backend', B_emit: 'backend', C: 'dashboard' };
const INTERVALS = [
    { name: 'A1->B', from: 'A1', to: 'B' },
    { name: 'B->C', from: 'B', to: 'C' },
    { name: 'A1->C', from: 'A1', to: 'C', target: TARGET_A1_C_MS },
    { name: 'A0->C', from: 'A0', to: 'C' },
    { name: 'A0->A1', from: 'A0', to: 'A1' },
    { name: 'B->B_emit', from: 'B', to: 'B_emit' },
];
const PREFIX = '[Latency] ';

// Accepts plain JSONL and backend console lines "... [Latency] {json}". Lines that are not a
// mark ({point, event_id}) or a clock record ({kind: "clock"}) are counted and skipped.
function parseLog(text, file = '<input>') {
    const marks = [];
    const clocks = [];
    const problems = [];
    let skipped = 0;
    let synthetic = false;
    text.split(/\r?\n/).forEach((raw, index) => {
        const line = raw.trim();
        if (!line) return;
        const at = line.indexOf(PREFIX);
        const json = at >= 0 ? line.slice(at + PREFIX.length) : line;
        let record;
        try {
            record = JSON.parse(json);
        } catch {
            skipped += 1;
            return;
        }
        if (!record || typeof record !== 'object' || Array.isArray(record)) { skipped += 1; return; }
        if (record.synthetic === true) synthetic = true;
        if (record.kind === 'clock') {
            if (typeof record.src !== 'string' || !Number.isFinite(record.offset_ms)) {
                problems.push(`${file}:${index + 1}: clock record needs src and numeric offset_ms`);
                return;
            }
            clocks.push({ src: record.src, device_id: record.device_id ?? null, offset_ms: record.offset_ms,
                uncertainty_ms: Number.isFinite(record.uncertainty_ms) ? record.uncertainty_ms : null,
                method: record.method ?? null });
            return;
        }
        if (record.point === undefined && record.event_id === undefined) { skipped += 1; return; }
        if (!POINTS.includes(record.point)) {
            problems.push(`${file}:${index + 1}: unknown point ${JSON.stringify(record.point)}`);
            return;
        }
        if (typeof record.event_id !== 'string' || !record.event_id) {
            problems.push(`${file}:${index + 1}: missing event_id`);
            return;
        }
        const tMs = Number.isFinite(record.t_ms) ? record.t_ms : null;
        const monoMs = Number.isFinite(record.mono_ms) ? record.mono_ms : null;
        if (tMs === null && monoMs === null) {
            problems.push(`${file}:${index + 1}: ${record.point} ${record.event_id} has neither t_ms nor mono_ms`);
            return;
        }
        marks.push({ point: record.point, event_id: record.event_id, device_id: record.device_id ?? null,
            source: record.source ?? null, t_ms: tMs, mono_ms: monoMs, boot_id: record.boot_id ?? null,
            duplicate: record.duplicate === true, file, line: index + 1 });
    });
    return { marks, clocks, skipped, problems, synthetic };
}

// offset_ms = local clock - reference clock (e.g. NTP server), so reference = t_ms - offset_ms.
// A device_id-specific record wins over a host-wide one.
function clockFor(clocks, host, deviceId) {
    return clocks.find(c => c.src === host && c.device_id && c.device_id === deviceId)
        ?? clocks.find(c => c.src === host && !c.device_id) ?? null;
}

function joinEvents(marks, clocks = []) {
    const events = new Map();
    for (const mark of marks) {
        let event = events.get(mark.event_id);
        if (!event) {
            event = { event_id: mark.event_id, device_id: null, source: null, points: {}, counts: {}, notes: [] };
            events.set(mark.event_id, event);
        }
        event.device_id ??= mark.device_id;
        event.source ??= mark.source;
        if (mark.device_id && event.device_id !== mark.device_id) {
            event.notes.push(`device_id mismatch at ${mark.point} (${mark.device_id})`);
        }
        event.counts[mark.point] = (event.counts[mark.point] ?? 0) + 1;
        const clock = clockFor(clocks, HOST[mark.point], event.device_id ?? mark.device_id);
        const corrected = mark.t_ms === null ? null : mark.t_ms - (clock?.offset_ms ?? 0);
        const current = event.points[mark.point];
        // Earliest mark wins: a device retry or QoS 1 redelivery logs B again with the same event_id.
        const key = corrected ?? mark.mono_ms;
        const currentKey = current ? (current.t_ms ?? current.mono_ms) : Infinity;
        if (!current || key < currentKey) {
            event.points[mark.point] = { t_ms: corrected, mono_ms: mark.mono_ms, raw_t_ms: mark.t_ms,
                boot_id: mark.boot_id, clock_corrected: Boolean(clock) };
        }
    }
    for (const event of events.values()) {
        event.missing = REQUIRED.filter(point => !event.points[point]);
        for (const [point, count] of Object.entries(event.counts)) {
            if (count > 1) event.notes.push(`${point} x${count} (earliest used)`);
        }
        const a0 = event.points.A0;
        const a1 = event.points.A1;
        if (a0 && a1 && a0.boot_id && a1.boot_id && a0.boot_id !== a1.boot_id) {
            event.notes.push('A0/A1 from different boot_id');
        }
        event.intervals = {};
        for (const interval of INTERVALS) {
            event.intervals[interval.name] = intervalMs(event, interval);
            if (event.intervals[interval.name] !== null && event.intervals[interval.name] < 0) {
                event.notes.push(`${interval.name} negative: clock offset larger than the interval`);
            }
        }
    }
    return [...events.values()].sort((a, b) => a.event_id.localeCompare(b.event_id));
}

function intervalMs(event, { from, to }) {
    const a = event.points[from];
    const b = event.points[to];
    if (!a || !b) return null;
    const sameHost = HOST[from] === HOST[to];
    const sameBoot = !a.boot_id || !b.boot_id || a.boot_id === b.boot_id;
    // Never mix a device uptime/monotonic value with another host's clock.
    if (sameHost && sameBoot && a.mono_ms !== null && b.mono_ms !== null) return round(b.mono_ms - a.mono_ms);
    if (a.t_ms !== null && b.t_ms !== null) return round(b.t_ms - a.t_ms);
    return null;
}

const round = value => Math.round(value * 1000) / 1000;

// Nearest-rank percentile: the smallest sample with at least p% of the samples at or below it.
function percentile(sorted, p) {
    if (!sorted.length) return null;
    const rank = Math.ceil((p / 100) * sorted.length);
    return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

function summarize(values) {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!sorted.length) return { n: 0, mean: null, p50: null, p95: null, min: null, max: null };
    const mean = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
    return { n: sorted.length, mean: round(mean), p50: percentile(sorted, 50), p95: percentile(sorted, 95),
        min: sorted[0], max: sorted[sorted.length - 1] };
}

function clockCaveats(clocks, events) {
    const caveats = [];
    const hosts = new Set(events.flatMap(e => Object.keys(e.points).map(p => HOST[p])));
    for (const host of ['device', 'backend', 'dashboard']) {
        if (!hosts.has(host)) continue;
        const known = clocks.filter(c => c.src === host);
        if (!known.length) {
            caveats.push(`${host}: không có bản ghi clock (offset/sai số) — khoảng thời gian qua máy khác chỉ đúng nếu đồng hồ đã đồng bộ, sai số chưa biết.`);
        } else if (known.some(c => c.uncertainty_ms === null)) {
            caveats.push(`${host}: có offset nhưng thiếu uncertainty_ms.`);
        }
    }
    return caveats;
}

// Worst-case clock error of a cross-host interval = sum of both hosts' uncertainties.
function intervalUncertainty(clocks, { from, to }) {
    const a = HOST[from];
    const b = HOST[to];
    if (a === b) return 0;
    const ua = clocks.filter(c => c.src === a).map(c => c.uncertainty_ms);
    const ub = clocks.filter(c => c.src === b).map(c => c.uncertainty_ms);
    if (!ua.length || !ub.length || ua.includes(null) || ub.includes(null)) return null;
    return Math.max(...ua) + Math.max(...ub);
}

function buildReport(inputs, { source } = {}) {
    const marks = [];
    const clocks = [];
    const problems = [];
    let skipped = 0;
    const syntheticFiles = [];
    for (const input of inputs) {
        const parsed = parseLog(input.text, input.file);
        marks.push(...parsed.marks);
        clocks.push(...parsed.clocks);
        problems.push(...parsed.problems);
        skipped += parsed.skipped;
        if (parsed.synthetic) syntheticFiles.push(input.file);
    }
    let events = joinEvents(marks, clocks);
    const sources = [...new Set(events.map(e => e.source ?? 'unknown'))].sort();
    if (source) events = events.filter(e => e.source === source);
    const complete = events.filter(e => e.missing.length === 0);
    const summary = INTERVALS.map(interval => {
        const values = events.map(e => e.intervals[interval.name]);
        const stats = summarize(values);
        const row = { interval: interval.name, ...stats,
            clock_uncertainty_ms: intervalUncertainty(clocks, interval) };
        if (interval.target) {
            row.target_ms = interval.target;
            row.over_target = values.filter(v => Number.isFinite(v) && v > interval.target).length;
        }
        return row;
    });
    const caveats = clockCaveats(clocks, events);
    if (!source && sources.length > 1) {
        caveats.push(`Trộn nhiều source (${sources.join(', ')}): dùng --source hardware cho KPI phần cứng.`);
    }
    if (events.some(e => e.notes.some(n => n.includes('negative')))) {
        caveats.push('Có khoảng thời gian âm: đồng hồ hai máy lệch nhiều hơn độ trễ thật, kết quả qua máy khác không dùng được.');
    }
    return { events, summary, clocks, caveats, problems, skipped, sources, source: source ?? null,
        syntheticFiles, complete: complete.length };
}

const fmt = value => (value === null || value === undefined ? '' : String(value));

function summaryTable(report) {
    const header = '| Khoảng | n | mean (ms) | p50 (ms) | p95 (ms) | max (ms) | Sai số đồng hồ (ms) | Vượt mục tiêu |';
    const rows = report.summary.map(r => `| ${r.interval} | ${r.n} | ${fmt(r.mean)} | ${fmt(r.p50)} | ${fmt(r.p95)} | `
        + `${fmt(r.max)} | ${r.clock_uncertainty_ms === null ? 'chưa biết' : `±${r.clock_uncertainty_ms}`} | `
        + `${r.target_ms ? `${r.over_target}/${r.n} > ${r.target_ms}` : ''} |`);
    return [header, '|---|---|---|---|---|---|---|---|', ...rows].join('\n');
}

function formatText(report) {
    const out = [];
    if (report.syntheticFiles.length) {
        out.push(`CẢNH BÁO: dữ liệu TỔNG HỢP (synthetic), không phải kết quả đo: ${report.syntheticFiles.join(', ')}`, '');
    }
    out.push(`Sự kiện: ${report.events.length}, đủ A0/A1/B/C: ${report.complete}, `
        + (report.source ? `lọc source=${report.source}` : `source: ${report.sources.join(', ') || '-'}`));
    out.push('');
    out.push(summaryTable(report));
    const missing = report.events.filter(e => e.missing.length);
    if (missing.length) {
        out.push('', 'Thiếu mốc:');
        for (const e of missing) out.push(`- ${e.event_id}: thiếu ${e.missing.join(', ')}`);
    }
    const noted = report.events.filter(e => e.notes.length);
    if (noted.length) {
        out.push('', 'Ghi chú theo sự kiện:');
        for (const e of noted) out.push(`- ${e.event_id}: ${e.notes.join('; ')}`);
    }
    if (report.caveats.length) {
        out.push('', 'Lưu ý đồng hồ:');
        for (const c of report.caveats) out.push(`- ${c}`);
    }
    if (report.problems.length) {
        out.push('', 'Dòng log bị bỏ qua vì sai định dạng:');
        for (const p of report.problems) out.push(`- ${p}`);
    }
    if (report.skipped) out.push('', `Bỏ qua ${report.skipped} dòng không phải mốc latency.`);
    return out.join('\n');
}

function csvCell(value) {
    const text = fmt(value);
    return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows) {
    return rows.map(row => row.map(csvCell).join(',')).join('\n') + '\n';
}

function eventsCsv(report) {
    const names = INTERVALS.map(i => i.name);
    const header = ['event_id', 'device_id', 'source', ...POINTS.map(p => `t_${p}_ms`),
        ...names.map(n => `${n}_ms`), 'missing', 'notes'];
    const rows = report.events.map(e => [e.event_id, e.device_id, e.source,
        ...POINTS.map(p => e.points[p]?.t_ms ?? ''), ...names.map(n => e.intervals[n]),
        e.missing.join(' '), e.notes.join('; ')]);
    return toCsv([header, ...rows]);
}

function summaryCsv(report) {
    const header = ['interval', 'n', 'mean_ms', 'p50_ms', 'p95_ms', 'min_ms', 'max_ms', 'clock_uncertainty_ms',
        'target_ms', 'over_target'];
    const rows = report.summary.map(r => [r.interval, r.n, r.mean, r.p50, r.p95, r.min, r.max,
        r.clock_uncertainty_ms, r.target_ms, r.over_target]);
    return toCsv([header, ...rows]);
}

function parseArgs(argv) {
    const options = { files: [] };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--csv' || arg === '--summary-csv' || arg === '--source') {
            const value = argv[i + 1];
            if (!value || value.startsWith('--')) throw new Error(`${arg} cần một giá trị`);
            options[{ '--csv': 'csv', '--summary-csv': 'summaryCsv', '--source': 'source' }[arg]] = value;
            i += 1;
        } else if (arg === '-h' || arg === '--help') {
            options.help = true;
        } else if (arg.startsWith('--')) {
            throw new Error(`Tham số không hỗ trợ: ${arg}`);
        } else {
            options.files.push(arg);
        }
    }
    return options;
}

const USAGE = 'Usage: node backend/scripts/latency_report.js <log.jsonl>... [--csv events.csv] '
    + '[--summary-csv summary.csv] [--source hardware|simulator]';

function main(argv = process.argv.slice(2), io = { log: console.log, error: console.error }) {
    let options;
    try {
        options = parseArgs(argv);
    } catch (error) {
        io.error(error.message);
        io.error(USAGE);
        return 2;
    }
    if (options.help || !options.files.length) {
        io.log(USAGE);
        return options.help ? 0 : 2;
    }
    const inputs = options.files.map(file => ({ file, text: fs.readFileSync(file, 'utf8') }));
    const report = buildReport(inputs, { source: options.source });
    io.log(formatText(report));
    if (options.csv) fs.writeFileSync(options.csv, eventsCsv(report));
    if (options.summaryCsv) fs.writeFileSync(options.summaryCsv, summaryCsv(report));
    return report.events.length ? 0 : 1;
}

if (require.main === module) process.exitCode = main();

module.exports = { parseLog, joinEvents, percentile, summarize, buildReport, formatText, eventsCsv, summaryCsv,
    parseArgs, main, INTERVALS, TARGET_A1_C_MS };
