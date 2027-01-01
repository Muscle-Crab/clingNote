// Run: node scripts/test-team-wake.js
const assert = require('assert');
const { signBody, assertWakeUrl, claimLink, setLookup, isBlockedAddress } = require('../netlify/functions/lib/team/wake');

const sig = signBody('secret', '{"ticketId":"t1"}', '123');
assert.strictEqual(sig.length, 64);
assert.notStrictEqual(sig, signBody('other', '{"ticketId":"t1"}', '123'));
assert.ok(claimLink('t_1').includes('/tickets/t_1/claim'));

assert.strictEqual(isBlockedAddress('127.0.0.1'), true);
assert.strictEqual(isBlockedAddress('10.0.0.8'), true);
assert.strictEqual(isBlockedAddress('192.168.1.4'), true);
assert.strictEqual(isBlockedAddress('172.16.0.9'), true);
assert.strictEqual(isBlockedAddress('169.254.169.254'), true);
assert.strictEqual(isBlockedAddress('::1'), true);
assert.strictEqual(isBlockedAddress('fd00::1'), true);
assert.strictEqual(isBlockedAddress('8.8.8.8'), false);

(async () => {
  setLookup(async () => [{ address: '1.1.1.1', family: 4 }]);
  assert.strictEqual(await assertWakeUrl('https://bots.example/wake'), 'https://bots.example/wake');
  await assert.rejects(() => assertWakeUrl('http://bots.example/wake'));
  await assert.rejects(() => assertWakeUrl('https://localhost/wake'));
  await assert.rejects(() => assertWakeUrl('https://127.0.0.1/wake'));
  await assert.rejects(() => assertWakeUrl('http://127.0.0.1/wake'));
  await assert.rejects(() => assertWakeUrl('https://169.254.169.254/latest'));
  await assert.rejects(() => assertWakeUrl('https://[fd00::1]/wake'));
  await assert.rejects(() => assertWakeUrl('https://10.0.0.4/wake'));
  setLookup(async () => [{ address: '127.0.0.1', family: 4 }]);
  await assert.rejects(() => assertWakeUrl('https://bots.example/wake'));
  setLookup(async () => [{ address: '169.254.169.254', family: 4 }]);
  await assert.rejects(() => assertWakeUrl('https://metadata.example/wake'));
  console.log('team wake unit tests passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
