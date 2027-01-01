// Run: node scripts/test-team-oauth.js
const assert = require('assert');
const crypto = require('crypto');
const { parseScope, grantScopes, pkceChallenge, lookForNewBot, authorizationServerMetadata, protectedResourceMetadata } = require('../netlify/functions/lib/team/oauth');

assert.deepStrictEqual(parseScope(''), ['work', 'review']);
assert.deepStrictEqual(parseScope('work'), ['work']);
assert.deepStrictEqual(parseScope('review work'), ['review', 'work']);
assert.deepStrictEqual(grantScopes(['work', 'review'], { scopesCeiling: ['work'] }), ['work']);
try {
  grantScopes(['review'], { scopesCeiling: ['work'] });
  throw new Error('review should not exceed a work-only ceiling');
} catch (e) {
  if (e.code !== 'SCOPE_DENIED') throw e;
}

const verifier = crypto.randomBytes(32).toString('base64url');
assert.strictEqual(pkceChallenge(verifier).length >= 43, true);

const look = lookForNewBot('Pixel', [
  { type: 'bot', avatarShape: 'circle', avatarColor: 'blue' },
  { type: 'bot', avatarShape: 'cloud', avatarColor: 'orange' },
]);
assert.notStrictEqual(look.avatarShape, 'circle');
assert.notStrictEqual(look.avatarColor, 'blue');

const as = authorizationServerMetadata('https://clingnote.netlify.app');
assert.strictEqual(as.authorization_endpoint, 'https://clingnote.netlify.app/oauth/authorize');
assert.ok(as.code_challenge_methods_supported.includes('S256'));
const rs = protectedResourceMetadata('https://clingnote.netlify.app');
assert.ok(rs.resource.endsWith('/.netlify/functions/team-mcp'));
console.log('team oauth unit tests passed');
