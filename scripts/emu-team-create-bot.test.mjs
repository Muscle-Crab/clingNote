// Owner create-bot issues a key that can call the MCP handler. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-create';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZCREATEOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const { _handler } = require('../netlify/functions/team-mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZCREATEOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const rpc = async (token, body) => _handler({
  httpMethod: 'POST',
  headers: { authorization: `Bearer ${token}`, host: 'clingnote.netlify.app' },
  body: JSON.stringify(body),
}, {}, { db });

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'setPilotRepo', workspaceId, repository: 'https://git.example/workspace' });

await step('admin board load does not recreate a removed pilot bot', async () => {
  await db.doc(`botWorkspaces/${workspaceId}/members/bot_ian`).delete();
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if ((board.members || []).some((m) => m.id === 'bot_ian')) throw new Error('board recreated a removed bot');
  if (!board.dashboard) throw new Error('dashboard missing');
});

let created = null;
await step('owner creates a bot from a name only, with no account', async () => {
  created = await dispatch(db, owner, {
    action: 'createBot', workspaceId, bot: { displayName: 'Pixel' },
  });
  if (!created.token || !created.token.startsWith('cnbot_')) throw new Error('key missing');
  if (created.accountId) throw new Error('account should stay empty');
  const expected = `Connect to ClingNote at clingnote.netlify.app/mcp. Add https://clingnote.netlify.app/mcp as an MCP server with header Authorization: Bearer ${created.token}. You are Pixel on Team. Call get_me, then claim a Ready ticket; each ticket says which repo and branch to use. Then call set_wake_url with your webhook URL so you're told when tickets are assigned to you.`;
  if (created.connectMessage !== expected) throw new Error('connect message mismatch');
  if (!created.expiresAt) throw new Error('expiry missing');
  const member = await db.doc(`botWorkspaces/${workspaceId}/members/${created.botId}`).get();
  if (!member.exists || member.data().accountId) throw new Error('bot account was assigned');
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if (!(board.members || []).some((m) => m.id === created.botId)) throw new Error('new bot missing from the board');
});

await step('created key initializes MCP and get_me explains ticket repos', async () => {
  const init = await rpc(created.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  if (init.statusCode !== 200) throw new Error('initialize failed');
  const listed = await rpc(created.token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  const tools = JSON.parse(listed.body).result.tools || [];
  if (!tools.some((tool) => tool.name === 'get_me')) throw new Error('tools/list missing get_me');
  const meCall = await rpc(created.token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_me', arguments: {} } });
  const me = JSON.parse(JSON.parse(meCall.body).result.content[0].text);
  if (me.workspaceId !== workspaceId || me.name !== 'Pixel') throw new Error('wrong bot');
  if (me.repo !== 'https://git.example/workspace') throw new Error('workspace default repo missing');
  if (!String(me.repoNote || '').includes('ticket')) throw new Error('get_me did not explain ticket repos');
});

await step('a new bot can claim a ticket immediately', async () => {
  const ticket = await dispatch(db, owner, {
    action: 'createTicket', workspaceId,
    fields: { title: 'Claim now', status: 'ready', repo: 'https://git.example/ticket-repo' },
  });
  const claimed = await rpc(created.token, {
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'claim_ticket', arguments: { ticketId: ticket.ticketId, idempotencyKey: 'pixel-claim-1' } },
  });
  const body = JSON.parse(JSON.parse(claimed.body).result.content[0].text);
  if (!body.leaseId) throw new Error('claim failed');
  const me = await botApi.route(db, await botApi.authenticate(db, created.token), { method: 'GET', path: '/me', headers: {} });
  if (me.repo !== 'https://git.example/ticket-repo') throw new Error('claimed ticket repo was not used');
  await botApi.route(db, await botApi.authenticate(db, created.token), {
    method: 'POST', path: '/handoff',
    body: { leaseId: body.leaseId, attempt: body.attempt, fencingToken: body.fencingToken, handoff: { done: 'claimed', next: 'review', blockers: '' } },
    headers: { 'idempotency-key': 'pixel-release-1' },
  });
});

await step('a new bot can review another bot ticket', async () => {
  const ticket = await dispatch(db, owner, {
    action: 'createTicket', workspaceId, fields: { title: 'Needs review', status: 'ready' },
  });
  const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const crabby = await botApi.authenticate(db, crabbyKey.token);
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`, headers: { 'idempotency-key': 'crabby-review-claim' },
  });
  const submitted = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/submit-review`,
    body: { handoff: { done: 'Built it', next: 'Review', blockers: '' }, reviewerBotId: created.botId },
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  if (submitted.reviewerBotId !== created.botId) throw new Error('new bot was not assigned the review');
  const reviewer = await botApi.authenticate(db, created.token);
  await botApi.route(db, reviewer, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
    body: { summary: 'passed', command: 'npm test', passed: true }, headers: {},
  });
  const approved = await botApi.route(db, reviewer, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/approve-review`, headers: {},
  });
  if (approved.status !== 'done') throw new Error('review did not finish');
});

await step('a revoked key gets 401 from the MCP handler', async () => {
  await dispatch(db, owner, { action: 'revokeKeys', workspaceId, botId: created.botId });
  const denied = await rpc(created.token, { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} });
  if (denied.statusCode !== 401) throw new Error('revoked key was accepted');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
