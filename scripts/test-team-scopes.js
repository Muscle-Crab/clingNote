// Run: node scripts/test-team-scopes.js
const assert = require('assert');
const { expandScopes, normalizeBotScopes, ceilingForBot, DEFAULT_BOT_SCOPES } = require('../netlify/functions/lib/team/scopes');
const { allowedScopes } = require('../netlify/functions/lib/team/botApi');

assert.deepStrictEqual(DEFAULT_BOT_SCOPES, ['work', 'review']);
assert.ok(expandScopes(['work']).includes('tickets:claim'));
assert.ok(expandScopes(['review']).includes('reviews:write'));
assert.ok(!expandScopes(['review']).includes('tickets:claim'));
assert.deepStrictEqual(normalizeBotScopes([]), ['work', 'review']);
assert.deepStrictEqual(normalizeBotScopes(['work']), ['work']);
const ceiling = ceilingForBot({ scopesCeiling: ['review'] });
assert.ok(ceiling.includes('reviews:write'));
assert.ok(!ceiling.includes('tickets:claim'));
const granted = allowedScopes({ scopesCeiling: ['work'] }, ['work', 'review']);
assert.ok(granted.includes('tickets:claim'));
assert.ok(!granted.includes('reviews:write'));
console.log('team scope expansion tests passed');
