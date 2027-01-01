// Bot REST + MCP against the Firestore emulator. demo project only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-api';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZAPIOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');
const tokens = require('../netlify/functions/lib/team/tokens.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZAPIOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const created = await dispatch(db, owner, { action: 'bootstrap' });
const ws = created.workspaceId;
const ticket = await dispatch(db, owner, {
  action: 'createTicket', workspaceId: ws,
  fields: { title: 'API ticket', goal: 'Claim me', status: 'ready', acceptanceCriteria: ['claimed'] },
});
const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId: ws, botId: 'bot_crabby' });
const auth = await botApi.authenticate(db, issued.token);

await step('GET /me returns Crabby and no required default repo', async () => {
  const me = await botApi.route(db, auth, { method: 'GET', path: '/me', headers: {} });
  if (me.name !== 'Crabby') throw new Error('expected Crabby, got ' + me.name);
  if (me.repository) throw new Error('repo should be optional, got ' + me.repository);
});

await step('Crabby claims, reads current ticket, hands off', async () => {
  const claimed = await botApi.route(db, auth, {
    method: 'POST', path: '/tickets/claim-next', headers: { 'idempotency-key': 'claim-next-1' },
  });
  if (claimed.ticketId !== ticket.ticketId) throw new Error('claimed wrong ticket');
  const current = await botApi.route(db, auth, { method: 'GET', path: '/me/current-ticket', headers: {} });
  if (!current.ticket || current.ticket.id !== ticket.ticketId) throw new Error('current ticket missing');
  try {
    await botApi.route(db, auth, {
      method: 'POST', path: `/tickets/${ticket.ticketId}`,
      body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, patch: { goal: 'Claim me and hand off' } },
      headers: {},
    });
    throw new Error('bot rewrote the owner goal');
  } catch (e) {
    if (e.code !== 'REQUIREMENTS_READONLY') throw e;
  }
  const released = await botApi.route(db, auth, {
    method: 'POST', path: '/handoff',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, handoff: { done: 'Updated goal', next: 'Owner review', blockers: '' } },
    headers: { 'idempotency-key': 'handoff-1' },
  });
  if (!released.released) throw new Error('handoff did not release');
});

await step('bot cannot flag a ticket it does not hold', async () => {
  const other = await dispatch(db, owner, {
    action: 'createTicket', workspaceId: ws,
    fields: { title: 'Not yours', status: 'ready' },
  });
  try {
    await botApi.route(db, auth, { method: 'POST', path: `/tickets/${other.ticketId}/stuck`, body: { reason: 'nope' }, headers: {} });
    throw new Error('expected NOT_ASSIGNED');
  } catch (e) {
    if (e.code !== 'NOT_ASSIGNED') throw e;
  }
});

await step('bot ticket create ignores assignee, personal label, and key', async () => {
  const createdTicket = await botApi.route(db, auth, {
    method: 'POST', path: '/tickets',
    body: { fields: { title: 'Bot made', status: 'ready', assigneeBotId: 'bot_other', labels: ['personal', 'bug'], key: 'HACK-1', currentPrId: 'x' } },
    headers: {},
  });
  if (createdTicket.ticket.assigneeBotId) throw new Error('assignee leaked');
  if ((createdTicket.ticket.labels || []).includes('personal')) throw new Error('personal label leaked');
  if (createdTicket.ticket.key === 'HACK-1') throw new Error('client key accepted');
  if (createdTicket.ticket.currentPrId) throw new Error('server field accepted');
});

await step('viewer scope cannot claim', async () => {
  await db.doc(`botWorkspaces/${ws}/members/bot_crabby`).set({ role: 'viewer', scopesCeiling: ['workspace:read', 'tickets:read'] }, { merge: true });
  const viewerAuth = await botApi.authenticate(db, issued.token);
  try {
    await botApi.route(db, viewerAuth, { method: 'POST', path: '/tickets/claim-next', headers: { 'idempotency-key': 'claim-viewer' } });
    throw new Error('viewer claim should fail');
  } catch (e) {
    if (e.code !== 'SCOPE_DENIED' && e.code !== 'NOT_ELIGIBLE') throw e;
  }
  await db.doc(`botWorkspaces/${ws}/members/bot_crabby`).set({ role: 'worker', scopesCeiling: [] }, { merge: true });
});

await step('revoked keys are rejected', async () => {
  await tokens.revokeApiKey(db, issued.token);
  try {
    await botApi.authenticate(db, issued.token);
    throw new Error('revoked key should fail');
  } catch (e) {
    if (e.code !== 'TOKEN_REVOKED') throw e;
  }
});

await step('MCP lists tools and can read current ticket', async () => {
  const fresh = await dispatch(db, owner, { action: 'issueKey', workspaceId: ws, botId: 'bot_crabby' });
  const freshAuth = await botApi.authenticate(db, fresh.token);
  const init = await mcp.handleRpc(db, freshAuth, { jsonrpc: '2.0', id: 0, method: 'initialize', params: {} });
  if (!init.result.instructions || !init.result.instructions.includes('ticket-first')) throw new Error('MCP initialize missing ticket-first instructions');
  const listed = await mcp.handleRpc(db, freshAuth, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  if (!listed.result.tools.some((t) => t.name === 'get_current_ticket')) throw new Error('MCP missing get_current_ticket');
  const called = await mcp.handleRpc(db, freshAuth, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_me', arguments: {} } });
  const payload = JSON.parse(called.result.content[0].text);
  if (payload.name !== 'Crabby') throw new Error('MCP get_me failed');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
