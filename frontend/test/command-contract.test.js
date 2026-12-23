import test from 'node:test';
import assert from 'node:assert/strict';
import { sendCommand, waitForCommand } from '../src/lib/simulator.js';
test('HTTP 202 data envelope is returned to command controls', async () => {
 const original = globalThis.fetch;
 const data = { command_id: 'command-001', status: 'SENT', action: 'FIND_DEVICE' };
 try {
  globalThis.fetch = async (url, options) => {
   assert.equal(url, 'http://test/api/devices/device-001/command');
   assert.deepEqual(JSON.parse(options.body), { action: 'FIND_DEVICE', params: {} });
   return new Response(JSON.stringify({ data }), { status: 202, headers: { 'Content-Type': 'application/json' } });
  };
  assert.deepEqual(await sendCommand('http://test', 'device-001', 'FIND_DEVICE'), data);
 } finally { globalThis.fetch = original; }
});
test('missing, flat, blank and invalid command receipts reject', async () => {
 const original = globalThis.fetch;
 try {
  for (const body of [null, {}, { command_id: 'old-contract' }, { data: {} }, { data: { command_id: '  ' } }, { data: { command_id: 123 } }]) {
   globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 202 });
   await assert.rejects(sendCommand('http://test', 'device', 'FIND_DEVICE'), /command_id/);
  }
 } finally { globalThis.fetch = original; }
});

test('the settings confirmation belongs to the exact command being edited', async () => {
 const original = globalThis.fetch;
 const sent = { command_id: 'target', status: 'SENT' };
 const rejected = { ...sent, status: 'REJECTED' };
 try {
  globalThis.fetch = async url => {
   assert.equal(url, 'http://test/api/devices/device-001/commands');
   return new Response(JSON.stringify({ data: [{ command_id: 'older', status: 'ACKED' }, rejected] }));
  };
  assert.deepEqual(await waitForCommand('http://test', 'device-001', sent, new AbortController().signal), rejected);
 } finally { globalThis.fetch = original; }
});
