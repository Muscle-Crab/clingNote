// Run: node scripts/test-team-wake.js
const assert = require('assert');
const { signBody, assertWakeUrl, claimLink } = require('../netlify/functions/lib/team/wake');

const sig = signBody('secret', '{"ticketId":"t1"}', '123');
assert.strictEqual(sig.length, 64);
assert.notStrictEqual(sig, signBody('other', '{"ticketId":"t1"}', '123'));
assert.strictEqual(assertWakeUrl('https://bots.example/wake'), 'https://bots.example/wake');
assert.throws(() => assertWakeUrl('http://evil.example/wake'));
assert.ok(claimLink('t_1').includes('/tickets/t_1/claim'));
console.log('team wake unit tests passed');
