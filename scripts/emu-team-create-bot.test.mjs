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
const ticket = await dispatch(db, owner, {
  action: 'createTicket', workspaceId,
  fields: { title: 'Created bot ticket', status: 'ready', category: 'work', repo: 'https://git.example/ticket-repo' },
});

await step('admin board load does not recreate a removed pilot bot', async () => {
  await db.doc(`botWorkspaces/${workspaceId}/members/bot_ian`).delete();
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if ((board.members || []).some((m) => m.id === 'bot_ian')) throw new Error('board recreated a removed bot');
});

let created = null;
await step('owner creates a bot, project, and one key', async () => {
  created = await dispatch(db, owner, {
    action: 'createBot', workspaceId,
    bot: {
      displayName: 'Pixel', role: 'worker', accountId: 'acct-grok-1',
      projectName: 'Notes', repoUrl: 'https://git.example/notes', branch: 'develop',
    },
  });
  if (!created.token || !created.token.startsWith('cnbot_')) throw new Error('key missing');
  if (!created.connectMessage || !created.connectMessage.includes('Authorization: Bearer ')) throw new Error('connect message missing');
  if (!created.expiresAt) throw new Error('expiry missing');
  const member = await db.doc(`botWorkspaces/${workspaceId}/members/${created.botId}`).get();
  if (!member.exists) throw new Error('bot member missing');
  if (!(member.data().roleCard.projects || []).includes(created.projectId)) throw new Error('role card project missing');
  if (!(member.data().githubRepos || []).includes('https://git.example/notes')) throw new Error('github repo missing');
  const hash = require('../netlify/functions/lib/team/tokens.js').hashToken(created.token);
  const key = await db.doc(`botApiKeys/${hash}`).get();
  if (!key.exists || key.data().revoked) throw new Error('hashed key missing');
});

await step('created key initializes MCP, lists tools, and get_me returns workspace bot and repo', async () => {
  const init = await rpc(created.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  if (init.statusCode !== 200) throw new Error('initialize failed');
  const listed = await rpc(created.token, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  const tools = JSON.parse(listed.body).result.tools || [];
  if (!tools.some((tool) => tool.name === 'get_me')) throw new Error('tools/list missing get_me');
  const meCall = await rpc(created.token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_me', arguments: {} } });
  const me = JSON.parse(JSON.parse(meCall.body).result.content[0].text);
  if (me.workspaceId !== workspaceId) throw new Error('wrong workspace');
  if (me.botId !== created.botId || me.name !== 'Pixel') throw new Error('wrong bot');
  if (me.repo !== 'https://git.example/notes' || me.branch !== 'develop') throw new Error('wrong bot repo');
  const ticketsCall = await rpc(created.token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_tickets', arguments: {} } });
  const listedTickets = JSON.parse(JSON.parse(ticketsCall.body).result.content[0].text);
  const rows = listedTickets.tickets || listedTickets;
  if (!rows.some((row) => row.id === ticket.ticketId || row.title === 'Created bot ticket')) throw new Error('workspace ticket missing');
});

await step('a claimed ticket repo overrides the bot repo', async () => {
  const auth = await botApi.authenticate(db, created.token);
  const owned = await dispatch(db, owner, {
    action: 'createTicket', workspaceId,
    fields: { title: 'Override repo', status: 'ready', projectId: created.projectId, repo: 'https://git.example/ticket-repo' },
  });
  await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${owned.ticketId}/claim`, headers: { 'idempotency-key': 'create-claim' },
  });
  const me = await botApi.route(db, auth, { method: 'GET', path: '/me', headers: {} });
  if (me.repo !== 'https://git.example/ticket-repo') throw new Error('ticket repo did not take priority');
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
