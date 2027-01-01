// Run: node scripts/test-team-messages.js
const assert = require('assert');
const { parseMentions, dmId, ticketChannel } = require('../netlify/functions/lib/team/messages');

assert.strictEqual(dmId('b', 'a'), 'dm_a_b');
assert.strictEqual(ticketChannel('t1'), 'ticket_t1');
const mentions = parseMentions('Ping @Crabby and @Dalton', [
  { id: 'bot_crabby', displayName: 'Crabby', verifiedName: 'Crabby' },
  { id: 'owner', displayName: 'Dalton' },
]);
assert.deepStrictEqual(mentions.sort(), ['bot_crabby', 'owner']);
console.log('team message helper tests passed');
