const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const report = require('../scripts/latency_report');

// SYNTHETIC inputs only (see test/fixtures/latency/README.md); never measurement results.
const FIXTURES = path.join(__dirname, 'fixtures', 'latency');
const inputs = () => fs.readdirSync(FIXTURES).filter(f => /\.(jsonl|log)$/.test(f))
    .map(f => ({ file: f, text: fs.readFileSync(path.join(FIXTURES, f), 'utf8') }));
const row = (r, name) => r.summary.find(s => s.interval === name);

test('percentile uses nearest rank; summarize gives n, mean, p50, p95, min, max', () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    assert.equal(report.percentile(values, 50), 10);
    assert.equal(report.percentile(values, 95), 19);
    assert.equal(report.percentile(values, 100), 20);
    assert.equal(report.percentile([7], 95), 7);
    assert.equal(report.percentile([], 95), null);
    assert.deepEqual(report.summarize([30, 10, 20, null, NaN]), { n: 3, mean: 20, p50: 20, p95: 30, min: 10, max: 30 });
    assert.deepEqual(report.summarize([]), { n: 0, mean: null, p50: null, p95: null, min: null, max: null });
    assert.equal(report.summarize([1, 2, 2]).mean, 1.667);
});

test('parseLog reads JSONL and "[Latency] " console lines, skips other lines, reports bad marks', () => {
    const text = [
        'Smart Fall-Guard backend running at http://127.0.0.1:5000',
        '[Latency] Point B logging enabled (console)',
        '2026-12-18 [Latency] {"src":"backend","point":"B","event_id":"e1","t_ms":100,"mono_ms":1}',
        '{"point":"C","event_id":"e1","t_ms":150}',
        '{"point":"Z","event_id":"e1","t_ms":1}',
        '{"point":"B","t_ms":1}',
        '{"kind":"clock","src":"dashboard","offset_ms":-3,"uncertainty_ms":2}',
        '{"kind":"clock","src":"device"}',
    ].join('\r\n');
    const parsed = report.parseLog(text, 'mixed.log');
    assert.deepEqual(parsed.marks.map(m => [m.point, m.event_id, m.t_ms]), [['B', 'e1', 100], ['C', 'e1', 150]]);
    assert.deepEqual(parsed.clocks, [{ src: 'dashboard', device_id: null, offset_ms: -3, uncertainty_ms: 2, method: null }]);
    assert.equal(parsed.skipped, 2);
    assert.equal(parsed.problems.length, 3);
    assert.match(parsed.problems[0], /^mixed\.log:5: unknown point/);
});

test('join: earliest mark per point, clock offset applied, same-host intervals use monotonic time', () => {
    const { marks, clocks } = report.parseLog([
        '{"kind":"clock","src":"device","offset_ms":1000,"uncertainty_ms":5}',
        '{"point":"A0","event_id":"e1","device_id":"d1","boot_id":"b1","t_ms":11000,"mono_ms":500}',
        '{"point":"A1","event_id":"e1","device_id":"d1","boot_id":"b1","t_ms":29000,"mono_ms":18400}',
        '{"point":"B","event_id":"e1","device_id":"d1","t_ms":28300,"mono_ms":70}',
        '{"point":"B","event_id":"e1","device_id":"d1","t_ms":28200,"mono_ms":60}',
        '{"point":"B_emit","event_id":"e1","device_id":"d1","t_ms":28210,"mono_ms":64.5}',
        '{"point":"C","event_id":"e1","device_id":"d1","t_ms":28400}',
    ].join('\n'));
    const [event] = report.joinEvents(marks, clocks);
    assert.equal(event.points.A1.t_ms, 28000, 'device clock corrected by offset');
    assert.equal(event.points.B.t_ms, 28200, 'earliest B used');
    assert.deepEqual(event.missing, []);
    assert.equal(event.intervals['A1->B'], 200);
    assert.equal(event.intervals['A1->C'], 400);
    assert.equal(event.intervals['A0->C'], 18400);
    assert.equal(event.intervals['A0->A1'], 17900, 'mono_ms within one boot, not wall clock');
    assert.equal(event.intervals['B->B_emit'], 4.5);
    assert.ok(event.notes.includes('B x2 (earliest used)'));
});

test('join never mixes device uptime with another host clock and flags negative intervals', () => {
    const { marks } = report.parseLog([
        '{"point":"A1","event_id":"e1","mono_ms":25000}',
        '{"point":"B","event_id":"e1","t_ms":1766052000000,"mono_ms":10}',
        '{"point":"A0","event_id":"e2","boot_id":"b1","t_ms":5000,"mono_ms":100}',
        '{"point":"A1","event_id":"e2","boot_id":"b2","t_ms":4000,"mono_ms":99999}',
        '{"point":"B","event_id":"e2","t_ms":3900}',
    ].join('\n'));
    const [e1, e2] = report.joinEvents(marks);
    assert.equal(e1.intervals['A1->B'], null, 'A1 has only uptime: no cross-host interval');
    assert.equal(e2.intervals['A0->A1'], -1000, 'different boot_id: wall clock, not mono_ms');
    assert.ok(e2.notes.some(n => n.startsWith('A0->A1 negative')));
    assert.ok(e2.notes.includes('A0/A1 from different boot_id'));
    assert.ok(e2.notes.some(n => n.startsWith('A1->B negative')));
});

test('synthetic fixtures: joined stats, missing points, clock caveats, source filter', () => {
    const all = report.buildReport(inputs());
    assert.equal(all.events.length, 4);
    assert.equal(all.complete, 2);
    assert.equal(all.syntheticFiles.length, 3);
    assert.deepEqual(Object.fromEntries(all.events.map(e => [e.event_id, e.missing])),
        { 'evt-s1': [], 'evt-s2': [], 'evt-s3': ['C'], 'evt-s4': ['A0', 'A1'] });
    assert.deepEqual(row(all, 'A1->B'), { interval: 'A1->B', n: 3, mean: 300, p50: 300, p95: 400, min: 200, max: 400,
        clock_uncertainty_ms: 11 });
    assert.deepEqual(row(all, 'A1->C'), { interval: 'A1->C', n: 2, mean: 475, p50: 300, p95: 650, min: 300, max: 650,
        clock_uncertainty_ms: null, target_ms: 2000, over_target: 0 });
    assert.equal(row(all, 'B->C').n, 3);
    assert.equal(row(all, 'A0->C').mean, 18725);
    assert.ok(all.caveats.some(c => c.startsWith('dashboard: không có bản ghi clock')));
    assert.ok(all.caveats.some(c => c.startsWith('Trộn nhiều source')));
    assert.equal(all.problems.length, 1, 'the malformed B line is reported, not silently used');

    const hardware = report.buildReport(inputs(), { source: 'hardware' });
    assert.deepEqual(hardware.events.map(e => e.event_id), ['evt-s1', 'evt-s2', 'evt-s3']);
    assert.deepEqual(row(hardware, 'B->C'), { interval: 'B->C', n: 2, mean: 175, p50: 100, p95: 250, min: 100, max: 250,
        clock_uncertainty_ms: null });
    assert.ok(!hardware.caveats.some(c => c.startsWith('Trộn nhiều source')));
});

test('A1->C target counts samples over 2000 ms', () => {
    const lines = [2500, 1500, 2000].flatMap((ms, i) => [
        `{"point":"A1","event_id":"e${i}","t_ms":0}`, `{"point":"C","event_id":"e${i}","t_ms":${ms}}`]);
    const r = report.buildReport([{ file: 'x', text: lines.join('\n') }]);
    assert.equal(row(r, 'A1->C').over_target, 1);
    assert.match(report.formatText(r), /\| A1->C \| 3 \| .* \| 1\/3 > 2000 \|/);
});

test('CSV output is paste-ready and quotes cells with separators; CLI writes both files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latency-report-'));
    try {
        const events = path.join(dir, 'events.csv');
        const summary = path.join(dir, 'summary.csv');
        const out = [];
        const files = fs.readdirSync(FIXTURES).filter(f => /\.(jsonl|log)$/.test(f)).map(f => path.join(FIXTURES, f));
        const code = report.main([...files, '--csv', events, '--summary-csv', summary, '--source', 'hardware'],
            { log: line => out.push(line), error: line => out.push(line) });
        assert.equal(code, 0);
        assert.match(out.join('\n'), /^CẢNH BÁO: dữ liệu TỔNG HỢP \(synthetic\)/);
        const eventLines = fs.readFileSync(events, 'utf8').trim().split('\n');
        assert.match(eventLines[0], /^event_id,device_id,source,t_A0_ms,.*,A1->C_ms,.*,missing,notes$/);
        assert.equal(eventLines.length, 4);
        assert.match(eventLines.find(l => l.startsWith('evt-s2')), /,"B x2 \(earliest used\); D x2 \(earliest used\)"$/);
        assert.match(eventLines.find(l => l.startsWith('evt-s3')), /,C,$/);
        const summaryLines = fs.readFileSync(summary, 'utf8').trim().split('\n');
        assert.equal(summaryLines[0], 'interval,n,mean_ms,p50_ms,p95_ms,min_ms,max_ms,clock_uncertainty_ms,target_ms,over_target');
        assert.ok(summaryLines.includes('A1->C,2,475,300,650,300,650,,2000,0'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('CLI argument errors return 2 with usage', () => {
    const out = [];
    const io = { log: line => out.push(line), error: line => out.push(line) };
    assert.equal(report.main([], io), 2);
    assert.equal(report.main(['--csv'], io), 2);
    assert.equal(report.main(['--bogus', 'x'], io), 2);
    assert.equal(report.main(['--help'], io), 0);
    assert.ok(out.some(line => line.startsWith('Usage:')));
});
