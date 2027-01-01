// Run: node scripts/test-team-personal.js
const assert = require('assert');
const { extractTasksFromText, bucketOf } = require('../netlify/functions/lib/team/personal');
const { canSend } = require('../netlify/functions/lib/team/notifySend');

const tasks = extractTasksFromText('Buy milk\n- Call pharmacy\n\nFile receipts');
assert.deepStrictEqual(tasks.map((t) => t.title), ['Buy milk', 'Call pharmacy', 'File receipts']);
assert.strictEqual(bucketOf({ dueDate: null }, '2027-01-01'), 'backlog');
assert.strictEqual(bucketOf({ dueDate: '2027-01-01' }, '2027-01-01'), 'today');
assert.strictEqual(bucketOf({ dueDate: '2027-01-03' }, '2027-01-01'), 'upcoming');
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1', CI: 'true' }), false);
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1' }), true);
assert.strictEqual(canSend({}), false);
console.log('team personal + notify flag tests passed');
