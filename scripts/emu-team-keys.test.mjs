// Owner bot registration, keys, scopes, and pause gates. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-keys';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZKEYSOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZKEYSOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: 'ZZKEYSViewer', displayName: 'Viewer', role: 'viewer' });

await step('seed adds Nori, Ad, and Ian with work+review scopes beside Crabby', async () => {
  const seeded = await dispatch(db, owner, { action: 'seedDevBots', workspaceId });
  if (seeded.created.length !== 3) throw new Error('expected three seeded bots, got ' + seeded.created.join(','));
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  const names = board.members.filter((m) => m.type === 'bot').map((m) => m.displayName).sort();
  if (names.join(',') !== 'Ad,Crabby,Ian,Nori') throw new Error('bots: ' + names.join(','));
  for (const id of ['bot_nori', 'bot_ad', 'bot_ian']) {
    const bot = board.members.find((m) => m.id === id);
    if (!bot.scopesCeiling.includes('tickets:claim') || !bot.scopesCeiling.includes('reviews:write')) {
      throw new Error(id + ' missing work+review ceiling');
    }
  }
  const crabby = board.members.find((m) => m.id === 'bot_crabby');
  if (crabby.displayName !== 'Crabby') throw new Error('Crabby missing');
});

await step('three keys authenticate as three identities', async () => {
  const nori = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_nori' });
  const ad = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
  const ian = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ian' });
  const auths = await Promise.all([nori, ad, ian].map((k) => botApi.authenticate(db, k.token)));
  const ids = auths.map((a) => a.botId).sort();
  if (ids.join(',') !== 'bot_ad,bot_ian,bot_nori') throw new Error('identities ' + ids.join(','));
  const names = [];
  for (const auth of auths) {
    const me = await botApi.route(db, auth, { method: 'GET', path: '/me', headers: {} });
    names.push(me.name);
    if (!me.scopes.includes('reviews:write') || !me.scopes.includes('tickets:claim')) {
      throw new Error(me.name + ' missing work+review scopes');
    }
  }
  if (names.sort().join(',') !== 'Ad,Ian,Nori') throw new Error('names ' + names.join(','));
  globalThis.__nori = nori.token;
  globalThis.__ad = ad.token;
  globalThis.__ian = ian.token;
});

await step('revoking one key leaves the other bots working', async () => {
  await dispatch(db, owner, { action: 'revokeKeys', workspaceId, botId: 'bot_ad' });
  try {
    await botApi.authenticate(db, globalThis.__ad);
    throw new Error('revoked Ad key still worked');
  } catch (e) {
    if (e.code !== 'TOKEN_REVOKED') throw e;
  }
  const nori = await botApi.authenticate(db, globalThis.__nori);
  const ian = await botApi.authenticate(db, globalThis.__ian);
  if (nori.botId !== 'bot_nori' || ian.botId !== 'bot_ian') throw new Error('other keys failed after revoke');
});

await step('bots cannot register bots or change scopes', async () => {
  const auth = await botApi.authenticate(db, globalThis.__nori);
  try {
    await botApi.route(db, auth, { method: 'POST', path: '/bots', body: { displayName: 'Hacker' }, headers: {} });
    throw new Error('bot registered another bot');
  } catch (e) {
    if (e.code !== 'NOT_FOUND' && e.code !== 'BOT_PAUSED') throw e;
  }
  try {
    await botApi.route(db, auth, { method: 'POST', path: '/scopes', body: { scopes: ['reviews:write'] }, headers: {} });
    throw new Error('bot changed scopes over REST');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const listed = await mcp.handleRpc(db, auth, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const names = listed.result.tools.map((t) => t.name);
  if (names.includes('register_bot') || names.includes('set_bot_scopes') || names.includes('issue_key')) {
    throw new Error('MCP exposed owner key tools');
  }
  const denied = await mcp.handleRpc(db, auth, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'register_bot', arguments: { displayName: 'Nope' } } });
  if (!denied.result.isError) throw new Error('MCP register_bot should fail');
  const viewer = { uid: 'ZZKEYSViewer', email: 'viewer@example.test', name: 'Viewer' };
  try {
    await dispatch(db, viewer, { action: 'registerBot', workspaceId, bot: { displayName: 'Nope' } });
    throw new Error('viewer registered a bot');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
  try {
    await dispatch(db, viewer, { action: 'setBotScopes', workspaceId, botId: 'bot_nori', preset: 'viewer' });
    throw new Error('viewer changed scopes');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('scope reduction is immediate on the existing key', async () => {
  await dispatch(db, owner, { action: 'setBotScopes', workspaceId, botId: 'bot_nori', preset: 'review' });
  const auth = await botApi.authenticate(db, globalThis.__nori);
  if (auth.scopes.includes('tickets:claim') || auth.scopes.includes('tickets:write')) {
    throw new Error('reduced key still has work scopes: ' + auth.scopes.join(','));
  }
  if (!auth.scopes.includes('reviews:write')) throw new Error('review scope missing after reduction');
  try {
    await botApi.route(db, auth, { method: 'POST', path: '/tickets/claim-next', headers: { 'idempotency-key': 'claim-reduced' } });
    throw new Error('reduced bot claimed work');
  } catch (e) {
    if (e.code !== 'SCOPE_DENIED' && e.code !== 'NOT_ELIGIBLE') throw e;
  }
  const mcpClaim = await mcp.handleRpc(db, auth, {
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'claim_next', arguments: { idempotencyKey: 'mcp-reduced' } },
  });
  if (!mcpClaim.result.isError) throw new Error('MCP claim succeeded after scope reduction');
});

await step('paused bot can read but cannot write over REST or MCP', async () => {
  await dispatch(db, owner, { action: 'setBotScopes', workspaceId, botId: 'bot_ian', preset: 'work+review' });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_ian', paused: true });
  const auth = await botApi.authenticate(db, globalThis.__ian);
  const me = await botApi.route(db, auth, { method: 'GET', path: '/me', headers: {} });
  if (me.botId !== 'bot_ian') throw new Error('paused bot could not read /me');
  try {
    await botApi.route(db, auth, { method: 'POST', path: '/tickets', body: { fields: { title: 'Paused write', status: 'ready' } }, headers: {} });
    throw new Error('paused bot created a ticket');
  } catch (e) {
    if (e.code !== 'BOT_PAUSED') throw e;
  }
  const pausedWrite = await mcp.handleRpc(db, auth, {
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'create_ticket', arguments: { fields: { title: 'Paused MCP', status: 'ready' } } },
  });
  if (!pausedWrite.result.isError) throw new Error('paused MCP write succeeded');
  const payload = JSON.parse(pausedWrite.result.content[0].text);
  if (payload.code !== 'BOT_PAUSED') throw new Error('MCP pause code ' + payload.code);
});

await step('owner cannot issue a key above the bot ceiling', async () => {
  await dispatch(db, owner, { action: 'setBotScopes', workspaceId, botId: 'bot_crabby', preset: 'work' });
  try {
    await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby', scopes: ['workspace:read', 'reviews:write'] });
    throw new Error('issued a key above the ceiling');
  } catch (e) {
    if (e.code !== 'SCOPE_DENIED') throw e;
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
