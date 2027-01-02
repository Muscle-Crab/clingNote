// Reassign A to B, keep the checkpoint, and wake both bots with signed POSTs.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-reassign';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZREASSIGNOwner';
process.env.TEAM_APP_URL = 'https://clingnote.netlify.app';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const wake = require('../netlify/functions/lib/team/wake.js');
const { _handler } = require('../netlify/functions/team-mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZREASSIGNOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

wake.setLookup(async (hostname) => {
  if (hostname === 'bots.example') return [{ address: '1.1.1.1', family: 4 }];
  throw new Error('unexpected host ' + hostname);
});

const received = [];
const originalFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  received.push({ url: String(url), headers: opts.headers || {}, body: String(opts.body || '') });
  return { ok: true, status: 204 };
};

const rpc = async (token, name, args = {}) => {
  const res = await _handler({
    httpMethod: 'POST',
    headers: { authorization: `Bearer ${token}`, host: 'clingnote.netlify.app' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }, {}, { db });
  const body = JSON.parse(res.body);
  if (body.error) throw new Error(body.error.message || 'rpc error');
  return JSON.parse(body.result.content[0].text);
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const botA = await dispatch(db, owner, { action: 'createBot', workspaceId, bot: { displayName: 'Ada' } });
const botB = await dispatch(db, owner, { action: 'createBot', workspaceId, bot: { displayName: 'Bea' } });

await step('bots register wake URLs and receive the signing secret once', async () => {
  const first = await rpc(botA.token, 'set_wake_url', { url: 'https://bots.example/ada' });
  const second = await rpc(botA.token, 'set_wake_url', { url: 'https://bots.example/ada' });
  const other = await rpc(botB.token, 'set_wake_url', { url: 'https://bots.example/bea' });
  if (!first.secret) throw new Error('first set_wake_url did not return the secret');
  if (second.secret) throw new Error('signing secret was returned again');
  if (!other.secret) throw new Error('second bot did not get a secret');
});

await step('reassign A to B keeps the checkpoint and wakes both bots', async () => {
  const ticket = await dispatch(db, owner, {
    action: 'createTicket', workspaceId,
    fields: { title: 'Swap work', status: 'ready', repo: 'https://git.example/swap', branch: 'main' },
  });
  const authA = await botApi.authenticate(db, botA.token);
  const claimed = await botApi.route(db, authA, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`,
    headers: { 'idempotency-key': 'reassign-claim-a' },
  });
  await botApi.route(db, authA, {
    method: 'POST', path: '/checkpoint',
    body: { ticketId: ticket.ticketId, done: 'Halfway', next: 'Finish the swap', branch: 'bot/swap' },
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  received.length = 0;
  await dispatch(db, owner, { action: 'setTicketAssignee', workspaceId, ticketId: ticket.ticketId, botId: botB.botId });
  const currentB = await rpc(botB.token, 'get_current_ticket');
  const currentA = await rpc(botA.token, 'get_current_ticket');
  if (!currentB.ticket || currentB.ticket.id !== ticket.ticketId) throw new Error('B does not hold the ticket');
  if (!currentB.checkpoint || currentB.checkpoint.done !== 'Halfway') throw new Error('B did not inherit the checkpoint');
  if (currentA.ticket) throw new Error('A still holds the ticket');
  const posts = received.filter((row) => row.url.includes('bots.example'));
  const assigned = posts.find((row) => row.url.includes('/bea'));
  const unassigned = posts.find((row) => row.url.includes('/ada'));
  if (!assigned || !unassigned) throw new Error('both wake POSTs were not sent');
  for (const [row, botId, event] of [[assigned, botB.botId, 'ticket.assigned'], [unassigned, botA.botId, 'ticket.unassigned']]) {
    const payload = JSON.parse(row.body);
    if (payload.event !== event) throw new Error('wrong wake event ' + payload.event);
    if (payload.ticketId !== ticket.ticketId || payload.title !== 'Swap work') throw new Error('wake payload missing ticket');
    if (payload.boardUrl !== 'https://clingnote.netlify.app/team') throw new Error('missing boardUrl');
    if (event === 'ticket.assigned' && payload.assignedBotId !== botB.botId) throw new Error('assigned bot missing');
    if (payload.previousBotId !== botA.botId) throw new Error('previous bot missing');
    const secretSnap = await db.doc(`botWebhookSecrets/${botId}`).get();
    const expected = wake.signBody(secretSnap.data().secret, row.body, row.headers['X-ClingNote-Timestamp']);
    if (row.headers['X-ClingNote-Signature'] !== `sha256=${expected}`) throw new Error('bad HMAC for ' + botId);
  }
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: ticket.ticketId });
  const comments = await dispatch(db, owner, { action: 'listMessages', workspaceId, ticketId: ticket.ticketId });
  const noted = (comments.messages || []).some((row) => String(row.text || '').includes('Reassigned'));
  if (!noted) throw new Error('reassignment was not recorded as a comment');
  if (!detail.ticket || detail.ticket.assigneeBotId !== botB.botId) throw new Error('ticket assignee was not B');
});

global.fetch = originalFetch;
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
