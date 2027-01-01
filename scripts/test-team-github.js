// Run: node scripts/test-team-github.js
const assert = require('assert');
const { classifyRisk, canMerge, safeGithubPrUrl } = require('../netlify/functions/lib/team/github');

const safe = classifyRisk({ files: ['src/views/TeamView.vue'], additions: 20, deletions: 2 });
assert.strictEqual(safe.risky, false);

const rules = classifyRisk({ files: ['firestore.rules'], additions: 4, deletions: 0 });
assert.strictEqual(rules.risky, true);
assert.ok(rules.reasons.includes('securityRules'));

const unknown = classifyRisk({ files: [] });
assert.strictEqual(unknown.risky, true);

assert.deepStrictEqual(canMerge({ risky: true, mergeApprovedBy: null }, 'risky-only'), { ok: false, reason: 'risky-merge-needs-owner' });
assert.deepStrictEqual(canMerge({ risky: true, mergeApprovedBy: 'owner' }, 'risky-only'), { ok: true });
assert.deepStrictEqual(canMerge({ risky: false }, 'risky-only'), { ok: true });
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: null }, 'always'), { ok: false, reason: 'owner-ok-required' });
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: 'owner' }, 'always'), { ok: true });
assert.strictEqual(safeGithubPrUrl(null, 'Muscle-Crab/clingNote', 13), 'https://github.com/Muscle-Crab/clingNote/pull/13');
assert.throws(() => safeGithubPrUrl('javascript:alert(1)', 'Muscle-Crab/clingNote', 13), (e) => e.code === 'BAD_PR_URL');
console.log('team github risk tests passed');
