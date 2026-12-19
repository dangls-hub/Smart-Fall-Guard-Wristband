import test from 'node:test';
import assert from 'node:assert/strict';
import { initialCases, metrics } from '../src/lib/evaluation.js';
import { scenarioSamples, sendCommand } from '../src/lib/simulator.js';
test('50 planned cases are balanced and unmeasured', () => {
 const rows = initialCases(); assert.equal(rows.length, 50); assert.equal(rows.filter(r => r.truth === 'fall').length, 25); assert.equal(metrics(rows).total, 0); assert.equal(metrics(rows).accuracy, null);
});
test('metrics exclude calibration, simulator and missing evidence; cancellation does not change labels', () => {
 const rows = initialCases().slice(0, 8).map(r => ({ ...r, raw_log: 'logs/run.csv' }));
 Object.assign(rows[0], { truth: 'fall', detected: 'yes' }); Object.assign(rows[1], { truth: 'fall', detected: 'no' });
 Object.assign(rows[2], { truth: 'adl', detected: 'yes', cancelled: 'yes' }); Object.assign(rows[3], { truth: 'adl', detected: 'no' });
 Object.assign(rows[4], { detected: 'yes', source: 'simulator' }); Object.assign(rows[5], { detected: 'yes', split: 'calibration' }); Object.assign(rows[6], { detected: 'yes', raw_log: '' });
 assert.deepEqual(metrics(rows), { TP: 1, FN: 1, FP: 1, TN: 1, total: 4, recall: 0.5, specificity: 0.5, falsePositiveRate: 0.5, accuracy: 0.5 });
});
test('fall traces contain free fall, impact, posture and inactivity while clap has no free fall', () => {
 for (const kind of ['back', 'front']) { const rows = scenarioSamples(kind, 'test', 'run'); assert.ok(rows.some(r => r.svm < 0.5)); assert.ok(rows.some(r => r.svm > 2.8)); assert.ok(rows.at(-1).pitch > 50); for (const r of rows) assert.ok(Math.abs(Math.hypot(r.ax,r.ay,r.az)-r.svm)<1e-10); }
 assert.ok(scenarioSamples('clap','test','run').every(r => r.svm > 0.5));
});
test('commands require a server receipt, and HTTP failure rejects', async () => {
 const original = globalThis.fetch;
 try { globalThis.fetch = async () => ({ ok: false, status: 501 }); await assert.rejects(sendCommand('http://test', 'device', 'FIND_DEVICE'), /501/);
 globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: {} }) }); await assert.rejects(sendCommand('http://test', 'device', 'FIND_DEVICE'), /command_id/);
 globalThis.fetch = async () => ({ ok: true, status: 202, json: async () => ({ data: { command_id: 'cmd-202', status: 'SENT' } }) });
 assert.deepEqual(await sendCommand('http://test', 'device', 'FIND_DEVICE'), { command_id: 'cmd-202', status: 'SENT' });
 } finally { globalThis.fetch = original; }
});
