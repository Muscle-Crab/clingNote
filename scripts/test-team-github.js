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

const approved = { ok: true };
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: null }, false, null), { ok: false, reason: 'review-approval-required' });
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: null }, false, approved), { ok: true });
assert.deepStrictEqual(canMerge({ risky: true, mergeApprovedBy: null }, false, approved), { ok: true });
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: null }, true, approved), { ok: false, reason: 'owner-ok-required' });
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: 'owner' }, true, approved), { ok: true });
assert.deepStrictEqual(canMerge({ risky: false, mergeApprovedBy: null }, 'always', approved), { ok: false, reason: 'owner-ok-required' });
assert.deepStrictEqual(canMerge({ risky: true, mergeApprovedBy: null }, 'risky-only', approved), { ok: false, reason: 'risky-merge-needs-owner' });
assert.deepStrictEqual(canMerge({ risky: true, mergeApprovedBy: 'owner' }, 'risky-only', approved), { ok: true });
assert.strictEqual(safeGithubPrUrl(null, 'Muscle-Crab/clingNote', 13), 'https://github.com/Muscle-Crab/clingNote/pull/13');
assert.throws(() => safeGithubPrUrl('javascript:alert(1)', 'Muscle-Crab/clingNote', 13), (e) => e.code === 'BAD_PR_URL');
console.log('team github risk tests passed');
