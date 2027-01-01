// Account deletion removes or anonymizes Team records. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-del';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZDELOwner';
process.env.TEAM_ATTACHMENT_STORE = 'memory';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const model = require('../netlify/functions/lib/team/model.js');
const { deleteTeamRecords } = require('../netlify/functions/lib/team/deletion.js');
const inbox = require('../netlify/functions/lib/team/inbox.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZDELOwner', email: 'owner@example.test', name: 'Dalton' };
const member = { uid: 'ZZDELMember', email: 'member@example.test', name: 'Member' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: member.uid, displayName: 'Member', role: 'member' });
const noriKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const nori = await botApi.authenticate(db, noriKey.token);
const created = await dispatch(db, owner, {
  action: 'createTicket', workspaceId, fields: { title: 'Claim before delete', status: 'ready', category: 'work' },
});
await botApi.route(db, nori, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
  headers: { 'idempotency-key': 'del-claim' },
});

await step('member deletion anonymizes membership and activity without archiving the workspace', async () => {
  await db.collection(`botWorkspaces/${workspaceId}/audit`).add({
    actorType: 'human', actorId: member.uid, actorName: 'Member', action: 'ticket.update',
    ticketId: created.ticketId, createdAt: new Date(),
  });
  await deleteTeamRecords(db, member.uid);
  const ws = await db.doc(`botWorkspaces/${workspaceId}`).get();
  if (ws.data().status === 'archived') throw new Error('member deletion archived the workspace');
  const row = await db.doc(`botWorkspaces/${workspaceId}/members/${member.uid}`).get();
  if (!row.exists || row.data().status !== 'disabled' || row.data().displayName !== 'Deleted user') {
    throw new Error('member was not anonymized');
  }
  const audit = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  if (audit.docs.some((d) => d.data().actorId === member.uid || d.data().actorName === 'Member')) {
    throw new Error('member activity still named');
  }
  const index = await db.doc(`botUserWorkspaces/${member.uid}/workspaces/${workspaceId}`).get();
  if (index.exists) throw new Error('member workspace index remains');
});

await step('owner deletion archives the workspace, drops keys, releases claims, and anonymizes activity', async () => {
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}/attachments/shot1`).set({
    name: 'shot.png', contentType: 'image/png',
  });
  await db.doc('botOauthClients/client-del').set({ clientId: 'client-del' });
  await db.doc('botOauthClients/client-approved').set({ clientId: 'client-approved', approvedWorkspaceId: workspaceId });
  await db.doc('botOauthCodes/code-del').set({ workspaceId, clientId: 'client-del' });
  await db.doc(`botAccountIdentities/${workspaceId}_hash`).set({ workspaceId, accountId: 'acct-1' });
  await db.doc('botWebhookSecrets/bot_crabby').set({ botId: 'bot_crabby', secret: 'wake-secret' });
  await db.doc('botWakeJobs/wake-del').set({ workspaceId, botId: 'bot_crabby', ticketId: created.ticketId });
  await db.doc('botRateLimits/rate-del').set({ workspaceId, botId: 'bot_crabby', count: 1 });
  await inbox.enqueue(db, {
    workspaceId, botId: 'bot_crabby', eventId: 'evt-del', type: 'mention',
    ticketId: created.ticketId, title: 'Mention', body: 'Please look',
  });
  const queued = await db.doc(`botWorkspaces/${workspaceId}/botInbox/bot_crabby/events/evt-del`).get();
  if (!queued.exists) throw new Error('inbox enqueue did not store the event');
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}/checkpoints/cp-del`).set({ note: 'keep?' });
  await db.doc(`botWorkspaces/${workspaceId}/projects/cn/decisions/dec-del`).set({ text: 'decision' });
  await deleteTeamRecords(db, owner.uid);
  const shot = await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}/attachments/shot1`).get();
  if (shot.exists) throw new Error('attachment metadata remains');
  for (const path of ['botOauthClients/client-del', 'botOauthClients/client-approved', 'botOauthCodes/code-del', 'botWakeJobs/wake-del', `botAccountIdentities/${workspaceId}_hash`, 'botWebhookSecrets/bot_crabby', 'botRateLimits/rate-del', `botWorkspaces/${workspaceId}/botInbox/bot_crabby/events/evt-del`, `botWorkspaces/${workspaceId}/tickets/${created.ticketId}/checkpoints/cp-del`, `botWorkspaces/${workspaceId}/projects/cn/decisions/dec-del`]) {
    const row = await db.doc(path).get();
    if (row.exists) throw new Error(path + ' remains');
  }
  const ws = await db.doc(`botWorkspaces/${workspaceId}`).get();
  if (!ws.exists || ws.data().status !== 'archived' || ws.data().ownerUid) throw new Error('workspace not archived');
  const keys = await db.collection('botApiKeys').where('workspaceId', '==', workspaceId).get();
  if (!keys.empty) throw new Error('bot keys remain');
  const status = await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_crabby`).get();
  if (status.exists && status.data().activeTicketId) throw new Error('claim still active');
  const ticket = await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get();
  if (ticket.data().assigneeBotId) throw new Error('ticket still assigned');
  const ownerRow = await db.doc(`botWorkspaces/${workspaceId}/members/${owner.uid}`).get();
  if (!ownerRow.exists || ownerRow.data().displayName !== 'Deleted user' || ownerRow.data().status !== 'disabled') {
    throw new Error('owner membership not anonymized');
  }
  const audit = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  if (audit.docs.some((d) => d.data().actorId === owner.uid || d.data().actorName === 'Dalton')) {
    throw new Error('owner activity still named');
  }
  try {
    await botApi.authenticate(db, noriKey.token);
    throw new Error('deleted key still authenticates');
  } catch (e) {
    if (e.code !== 'UNAUTHORIZED' && e.status !== 401) throw e;
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
