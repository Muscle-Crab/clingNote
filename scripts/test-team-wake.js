// Run: node scripts/test-team-wake.js
const assert = require('assert');
const { Agent } = require('undici');
const { signBody, assertWakeUrl, claimLink, setLookup, isBlockedAddress, pinnedLookup } = require('../netlify/functions/lib/team/wake');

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
assert.strictEqual(isBlockedAddress('64:ff9b::7f00:1'), true); // NAT64 64:ff9b::/96
assert.strictEqual(isBlockedAddress('::ffff:0:7f00:1'), true); // ::ffff:0:0:0/96
assert.strictEqual(isBlockedAddress('::7f00:1'), true); // ::/96 IPv4-compatible
assert.strictEqual(isBlockedAddress('fec0::1'), true); // fec0::/10
assert.strictEqual(isBlockedAddress('100::1'), true); // 100::/64
assert.strictEqual(isBlockedAddress('0:0:0:0:0:ffff:7f00:1'), true); // expanded mapped loopback
assert.strictEqual(isBlockedAddress('240.0.0.1'), true); // 240.0.0.0/4
assert.strictEqual(isBlockedAddress('64:ff9b::808:808'), false); // NAT64 of public 8.8.8.8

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
  setLookup(async () => [{ address: '1.1.1.1', family: 4 }]);
  const pinned = await require('../netlify/functions/lib/team/wake').resolvePinnedWake('https://bots.example/wake');
  assert.strictEqual(pinned.address, '1.1.1.1');
  assert.strictEqual(pinned.hostname, 'bots.example');
  await new Promise((resolve, reject) => {
    pinnedLookup('1.1.1.1', 4)('bots.example', { all: true }, (err, records) => {
      try {
        assert.ifError(err);
        assert.deepStrictEqual(records, [{ address: '1.1.1.1', family: 4 }]);
        resolve();
      } catch (e) { reject(e); }
    });
  });
  const dispatcher = new Agent({
    connect: { servername: 'example.com', lookup: pinnedLookup('1.1.1.1', 4) },
  });
  try {
    const res = await fetch('https://example.com', { dispatcher, signal: AbortSignal.timeout(8000) });
    assert.ok(res.status > 0);
  } finally {
    await dispatcher.close();
  }
  console.log('team wake unit tests passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
