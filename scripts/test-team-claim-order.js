// Run: node scripts/test-team-claim-order.js
const assert = require('assert');
const { sortTickets } = require('../netlify/functions/lib/team/claims');

const row = (id, data) => ({ id, data });
const ordered = sortTickets([
  row('low', { priority: 'low', important: false, createdAt: 1 }),
  row('urgent', { priority: 'urgent', important: false, createdAt: 2 }),
  row('important-normal', { priority: 'normal', important: true, createdAt: 3 }),
  row('mine', { priority: 'low', important: false, preferredBotId: 'bot_crabby', createdAt: 4 }),
], 'bot_crabby').map((t) => t.id);

assert.deepStrictEqual(ordered, ['mine', 'important-normal', 'urgent', 'low']);
console.log('team claim order tests passed');
