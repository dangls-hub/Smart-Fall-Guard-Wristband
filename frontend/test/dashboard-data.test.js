import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeAlerts, mergeSamples, nextEmergency } from '../src/lib/dashboardData.js';

test('saved and live alert merge without re-opening a locally resolved event', () => {
  const alert = { event_id: 'evt', device_id: 'demo', received_at: '2026-12-21T00:00:00.000Z' };
  const results = mergeAlerts(
    [{ ...alert, is_resolved: true }],
    [{ ...alert, id: 3, is_resolved: false }, { ...alert, device_id: 'other' }],
    'demo',
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].is_resolved, true);
  assert.equal(results[0].id, 3);
});

test('recent samples are sorted and one live sample is deduplicated against storage', () => {
  const sample = { ax: 0, ay: 0, az: 1, svm: 1, pitch: 0 };
  const first = '2026-12-21T00:00:00.000Z';
  const second = '2026-12-21T00:00:02.000Z';
  const results = mergeSamples(
    [{ ...sample, received_at: second }],
    [{ ...sample, created_at: first }, { ...sample, created_at: second }],
  );
  assert.deepEqual(results.map(point => point.received), [Date.parse(first), Date.parse(second)]);
});

test('a synced or resolved alert remains in history without opening an emergency modal', () => {
  const synced = { key: 'sync', is_synced: true };
  const resolved = { key: 'resolved', is_resolved: true };
  const active = { key: 'active', is_synced: false };
  assert.equal(nextEmergency([synced, resolved]), undefined);
  assert.equal(nextEmergency([synced, resolved, active]), active);
});

test('a live alert keeps its delivery marker when the same event is reloaded from REST', () => {
  const alert = { id: 15, event_id: 'evt', device_id: 'demo', is_resolved: false };
  const live = mergeAlerts([], [alert], 'demo', 'live');
  const reloaded = mergeAlerts(live, [alert], 'demo');
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].delivery, 'live');
  assert.equal(mergeAlerts([], [alert], 'demo')[0].delivery, 'recovered');
});
