// Run: node scripts/test-team-workflow.js
const assert = require('assert');
const { canMove, assertMove, BOARD } = require('../netlify/functions/lib/team/workflow');

assert.deepStrictEqual(BOARD, ['backlog', 'ready', 'in_progress', 'in_review', 'done']);
assert.strictEqual(canMove('backlog', 'ready'), true);
assert.strictEqual(canMove('ready', 'in_progress'), true);
assert.strictEqual(canMove('in_review', 'done'), true);
assert.strictEqual(canMove('done', 'in_progress'), false);
assert.throws(() => assertMove('backlog', 'done'), (e) => e.code === 'BAD_TRANSITION');
console.log('team workflow tests passed');
