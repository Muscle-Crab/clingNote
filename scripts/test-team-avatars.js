// Run: node scripts/test-team-avatars.js
const assert = require('assert');
const { lookForNewBot, resolveLook, SHAPES, COLORS, NAMED_DEFAULTS } = require('../netlify/functions/lib/team/avatars');

assert.deepStrictEqual(NAMED_DEFAULTS.nori, { avatarShape: 'circle', avatarColor: 'blue' });
assert.deepStrictEqual(NAMED_DEFAULTS.ad, { avatarShape: 'cloud', avatarColor: 'orange' });
assert.deepStrictEqual(NAMED_DEFAULTS.ian, { avatarShape: 'rounded-square', avatarColor: 'green' });
assert.deepStrictEqual(NAMED_DEFAULTS.crabby, { avatarShape: 'star', avatarColor: 'red' });
assert.strictEqual(SHAPES.length, 13);
assert.ok(COLORS.includes('gray') && COLORS.includes('white') && COLORS.includes('brown'));

const first = lookForNewBot('Nori', []);
assert.deepStrictEqual(first, { avatarShape: 'circle', avatarColor: 'blue' });
const second = lookForNewBot('Helper', [{ type: 'bot', avatarShape: 'circle', avatarColor: 'blue' }]);
assert.notStrictEqual(second.avatarShape, 'circle');
assert.notStrictEqual(second.avatarColor, 'blue');
assert.deepStrictEqual(resolveLook({ type: 'bot', displayName: 'Crabby' }), { avatarShape: 'star', avatarColor: 'red' });
assert.deepStrictEqual(resolveLook({ type: 'bot', displayName: 'Zed', avatarShape: 'heart', avatarColor: 'pink' }), { avatarShape: 'heart', avatarColor: 'pink' });
console.log('team avatar defaults passed');
