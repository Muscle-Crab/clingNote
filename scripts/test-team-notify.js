// Run: node scripts/test-team-notify.js
const assert = require('assert');
const { canSend, teamAppUrl } = require('../netlify/functions/lib/team/notifySend');
const { channelFor, outboxRecord, localHourFor, digestDateFor } = require('../netlify/functions/lib/team/outbox');

assert.strictEqual(canSend({}), false);
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1' }), true);
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1', CI: 'true' }), false);
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1', CI: '1' }), false);
assert.strictEqual(channelFor('ticket.started'), 'alert');
assert.strictEqual(channelFor('ticket.completed'), 'alert');
assert.strictEqual(channelFor('review.requested'), 'alert');
assert.strictEqual(channelFor('review.result'), 'alert');
assert.strictEqual(teamAppUrl({}), 'https://clingnote.netlify.app');
assert.strictEqual(teamAppUrl({ TEAM_APP_URL: 'https://example.test/' }), 'https://example.test');
assert.strictEqual(channelFor('urgent.unclaimed'), 'urgent');
assert.strictEqual(channelFor('needs.owner'), 'urgent');
assert.strictEqual(channelFor('ticket.next_up_busy'), 'urgent');
assert.strictEqual(channelFor('lease.expired'), 'digest');
const start = outboxRecord({
  eventId: 'e1', workspaceId: 'ws', type: 'ticket.started', recipientUid: 'u1',
  title: 'Bot started a ticket', body: 'Crabby started CN-1', nowMs: Date.parse('2027-01-01T18:00:00Z'),
  notificationSettings: { timeZone: 'America/New_York' },
});
assert.strictEqual(start.status, 'pending');
assert.strictEqual(start.channel, 'alert');
assert.ok(Number.isFinite(localHourFor(Date.now(), 'America/New_York')));
assert.match(digestDateFor(Date.now(), 'America/New_York'), /^\d{4}-\d{2}-\d{2}$/);
console.log('team notify flag and routing tests passed');
