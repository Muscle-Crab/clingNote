// Run: node scripts/test-team-avatars.js
const assert = require('assert');
const { avatarFor, nextAvatar } = require('../netlify/functions/lib/team/avatars');

assert.deepStrictEqual(avatarFor('bot_nori'), { avatarShape: 'circle', avatarColor: 'blue' });
assert.deepStrictEqual(avatarFor('bot_ad'), { avatarShape: 'cloud', avatarColor: 'orange' });
assert.deepStrictEqual(avatarFor('bot_ian'), { avatarShape: 'rounded-square', avatarColor: 'green' });
assert.deepStrictEqual(avatarFor('bot_crabby'), { avatarShape: 'star', avatarColor: 'red' });
const extra = nextAvatar([
  { avatarShape: 'circle', avatarColor: 'blue' },
  { avatarShape: 'cloud', avatarColor: 'orange' },
]);
assert.ok(extra.avatarShape !== 'circle' && extra.avatarColor !== 'blue');
console.log('team avatar defaults passed');
