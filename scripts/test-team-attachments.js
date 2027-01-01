// Run: node scripts/test-team-attachments.js
const assert = require('assert');
const { sniff } = require('../netlify/functions/lib/team/attachments');

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
assert.strictEqual(sniff(png), 'image/png');
assert.strictEqual(sniff(jpg), 'image/jpeg');
assert.strictEqual(sniff(webp), 'image/webp');
assert.strictEqual(sniff(Buffer.from('<svg></svg>....')), null);
assert.strictEqual(sniff(Buffer.from('<!doctype html>')), null);
console.log('team attachment sniff tests passed');
