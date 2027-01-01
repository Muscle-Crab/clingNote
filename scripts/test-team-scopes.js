// Run: node scripts/test-team-scopes.js
const assert = require('assert');
const { allowedScopes, scopesForPreset, roleForScopes, presetOf, ceilingOf } = require('../netlify/functions/lib/team/scopes');

const work = scopesForPreset('work');
const combo = scopesForPreset('work+review');
assert.ok(work.includes('tickets:claim') && !work.includes('reviews:write'));
assert.ok(combo.includes('tickets:claim') && combo.includes('reviews:write') && combo.includes('attachments:write'));
assert.strictEqual(roleForScopes(combo), 'worker');
assert.strictEqual(roleForScopes(scopesForPreset('review')), 'reviewer');
assert.deepStrictEqual(
  allowedScopes({ role: 'worker', scopesCeiling: ['workspace:read', 'tickets:read'] }, combo),
  ['workspace:read', 'tickets:read'],
);
assert.deepStrictEqual(ceilingOf({ role: 'worker', scopesCeiling: [] }), work);
assert.strictEqual(presetOf({ role: 'worker', scopesCeiling: combo }), 'work+review');
console.log('team scope preset tests passed');
