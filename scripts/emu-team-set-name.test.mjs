// A bot can rename only itself. Duplicate names are rejected.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-name';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZNAMEOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const { _handler } = require('../netlify/functions/team-mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZNAMEOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const rpc = async (token, tool, args = {}) => {
  const res = await _handler({
    httpMethod: 'POST',
    headers: { authorization: `Bearer ${token}`, host: 'clingnote.netlify.app' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  }, {}, { db });
  const body = JSON.parse(res.body);
  if (body.error) throw Object.assign(new Error(body.error.message || 'rpc error'), { code: body.error.code });
  if (body.result && body.result.isError) {
    const text = body.result.content && body.result.content[0] && body.result.content[0].text;
    throw new Error(text || 'tool error');
  }
  return JSON.parse(body.result.content[0].text);
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const botA = await dispatch(db, owner, { action: 'createBot', workspaceId, bot: { displayName: 'Ada' } });
const botB = await dispatch(db, owner, { action: 'createBot', workspaceId, bot: { displayName: 'Bea' } });

await step('set_my_name renames the calling bot and records activity', async () => {
  const renamed = await rpc(botA.token, 'set_my_name', { name: '  Pixel Bot  ' });
  if (renamed.name !== 'Pixel Bot' || renamed.botId !== botA.botId) throw new Error('rename did not apply to the caller');
  const me = await rpc(botA.token, 'get_me');
  if (me.name !== 'Pixel Bot') throw new Error('get_me did not return the new name');
  const member = await db.doc(`botWorkspaces/${workspaceId}/members/${botA.botId}`).get();
  if (member.data().displayName !== 'Pixel Bot' || member.data().verifiedName !== 'Pixel Bot') throw new Error('member name was not saved');
  const audit = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  if (!audit.docs.some((row) => row.data().action === 'bot.rename' && row.data().actorId === botA.botId && row.data().detail && row.data().detail.to === 'Pixel Bot')) {
    throw new Error('rename activity missing');
  }
});

await step('a duplicate name is rejected', async () => {
  try {
    await rpc(botB.token, 'set_my_name', { name: 'pixel bot' });
    throw new Error('duplicate name was accepted');
  } catch (e) {
    if (!/already used by another member/.test(e.message || '')) throw e;
  }
  const other = await db.doc(`botWorkspaces/${workspaceId}/members/${botB.botId}`).get();
  if (other.data().displayName !== 'Bea') throw new Error('rejected rename still changed the bot');
});

await step('a bot cannot rename another member', async () => {
  await rpc(botB.token, 'set_my_name', { name: 'Bea Prime', botId: botA.botId });
  const caller = await db.doc(`botWorkspaces/${workspaceId}/members/${botB.botId}`).get();
  const other = await db.doc(`botWorkspaces/${workspaceId}/members/${botA.botId}`).get();
  if (caller.data().displayName !== 'Bea Prime') throw new Error('caller was not renamed');
  if (other.data().displayName !== 'Pixel Bot') throw new Error('another member was renamed');
});

await step('get_me accepts an optional name for the calling bot', async () => {
  const me = await rpc(botA.token, 'get_me', { name: 'Pixel' });
  if (me.name !== 'Pixel') throw new Error('get_me name argument did not rename the caller');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
