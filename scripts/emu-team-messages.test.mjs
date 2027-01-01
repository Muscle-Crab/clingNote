// Messaging across the owner and Crabby. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-msg';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZMSGOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const model = require('../netlify/functions/lib/team/model.js');
async function modelAddMember(db, workspaceId) {
  await model.addHumanMember(db, { workspaceId, uid: 'ZZMSGOther', displayName: 'Other', role: 'member' });
}
const botApi = require('../netlify/functions/lib/team/botApi.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZMSGOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Chat ticket', status: 'ready' } });
const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const auth = await botApi.authenticate(db, issued.token);

await step('owner and Crabby can talk in #general with mentions and an attachment ref', async () => {
  await dispatch(db, owner, { action: 'postMessage', workspaceId, channelId: 'general', text: 'Hello @Crabby', attachments: [{ ref: 'users/ZZMSGOwner/files/note.txt', name: 'note.txt' }] });
  await botApi.route(db, auth, { method: 'POST', path: '/messages', body: { channelId: 'general', text: 'On it @Dalton' }, headers: {} });
  const listed = await dispatch(db, owner, { action: 'listMessages', workspaceId, channelId: 'general' });
  if (listed.messages.length < 2) throw new Error('missing messages');
  const hello = listed.messages.find((m) => m.text === 'Hello @Crabby');
  if (!hello || !hello.mentions.includes('bot_crabby')) throw new Error('mention missing');
  if (!hello.attachments.length) throw new Error('attachment missing');
});

await step('ticket channel and DM stay separate from #general', async () => {
  await dispatch(db, owner, { action: 'postMessage', workspaceId, ticketId: ticket.ticketId, text: 'Ticket note' });
  await dispatch(db, owner, { action: 'postMessage', workspaceId, toId: 'bot_crabby', text: 'Private ping' });
  const ticketChat = await dispatch(db, owner, { action: 'listMessages', workspaceId, ticketId: ticket.ticketId });
  const dm = await dispatch(db, owner, { action: 'listMessages', workspaceId, toId: 'bot_crabby' });
  const general = await dispatch(db, owner, { action: 'listMessages', workspaceId, channelId: 'general' });
  if (ticketChat.messages.length !== 1 || dm.messages.length !== 1) throw new Error('channel isolation failed');
  if (general.messages.some((m) => m.text === 'Private ping')) throw new Error('DM leaked into general');
  const audits = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  if (audits.docs.some((d) => d.data().action === 'message.post' && d.data().detail && String(d.data().detail.channelId || '').startsWith('dm_'))) {
    throw new Error('DM post wrote an audit row');
  }
});

await step('a member or bot cannot read or post to someone else\'s DM', async () => {
  await modelAddMember(db, workspaceId);
  const stranger = { uid: 'ZZMSGOther', email: 'other@example.test', name: 'Other' };
  const dmChannel = ['ZZMSGOwner', 'bot_crabby'].sort().join('_').replace(/^/, 'dm_');
  try {
    await dispatch(db, stranger, { action: 'listMessages', workspaceId, channelId: dmChannel });
    throw new Error('expected DM_FORBIDDEN');
  } catch (e) {
    if (e.code !== 'DM_FORBIDDEN') throw e;
  }
  try {
    await dispatch(db, stranger, { action: 'postMessage', workspaceId, channelId: dmChannel, text: 'spy' });
    throw new Error('expected DM_FORBIDDEN');
  } catch (e) {
    if (e.code !== 'DM_FORBIDDEN') throw e;
  }
  try {
    await botApi.route(db, auth, { method: 'GET', path: '/messages', query: { channelId: 'dm_ZZMSGOther_someone' }, headers: {} });
    throw new Error('expected DM_FORBIDDEN');
  } catch (e) {
    if (e.code !== 'DM_FORBIDDEN') throw e;
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
