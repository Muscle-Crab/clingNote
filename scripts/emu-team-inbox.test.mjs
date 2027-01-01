// Durable bot inbox, ack, wake payload event ids, and owner secret retrieval.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-inbox';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZINBOXOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');
const wake = require('../netlify/functions/lib/team/wake.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZINBOXOwner', email: 'owner@example.test', name: 'Dalton' };
const member = { uid: 'ZZINBOXMember', email: 'member@example.test', name: 'Member' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

wake.setLookup(async () => [{ address: '1.1.1.1', family: 4 }]);
const woken = [];
const originalFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  woken.push({ url: String(url), body: String(opts.body || '') });
  return { ok: true, status: 204 };
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: member.uid, displayName: 'Member', role: 'member' });
await dispatch(db, owner, { action: 'setWakeUrl', workspaceId, botId: 'bot_crabby', wakeUrl: 'https://bots.example/crabby' });
const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Inbox work', status: 'ready' } });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);

await step('claim writes a stable inbox event and wakes with that event id', async () => {
  woken.length = 0;
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'inbox-claim' },
  });
  const inbox = await mcp.callTool(db, crabby, 'list_inbox', {});
  const event = (inbox.events || []).find((row) => row.type === 'work.assigned' && row.ticketId === created.ticketId);
  if (!event) throw new Error('work event missing');
  if (event.eventId !== `${workspaceId}_${created.ticketId}_work_${claimed.attempt}`) throw new Error('event id was not stable');
  if (!woken.length) throw new Error('claim did not wake the bot');
  const payload = JSON.parse(woken[woken.length - 1].body);
  if (payload.eventId !== event.eventId) throw new Error('wake payload missing event id');
  const acked = await botApi.route(db, crabby, { method: 'POST', path: `/inbox/${event.eventId}/ack`, headers: {} });
  if (acked.status !== 'acked') throw new Error('ack failed');
  const ownerOutbox = await db.collection('botOutbox').where('recipientBotId', '==', 'bot_crabby').get();
  if (!ownerOutbox.empty) throw new Error('bot event landed in the owner outbox');
});

await step('owner can retrieve the wake signing secret and a member cannot', async () => {
  const row = await dispatch(db, owner, { action: 'getWakeSecret', workspaceId, botId: 'bot_crabby' });
  if (!row.secret || row.secret.length < 16) throw new Error('owner secret missing');
  let denied = false;
  try { await dispatch(db, member, { action: 'getWakeSecret', workspaceId, botId: 'bot_crabby' }); }
  catch (e) { denied = e.code === 'FORBIDDEN' || /owner/i.test(e.message); }
  if (!denied) throw new Error('member read the signing secret');
});

global.fetch = originalFetch;
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
