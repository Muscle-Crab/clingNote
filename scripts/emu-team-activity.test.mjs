// Owner activity feed and work tickets that do not require a repo. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-activity';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZACTOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZACTOwner', email: 'owner@example.test', name: 'Dalton' };
const outsider = { uid: 'ZZACTOut', email: 'out@example.test', name: 'Out' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: 'ZZACTMember', displayName: 'Member', role: 'member' });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);

await step('no-repo work ticket stores category and notes', async () => {
  const created = await dispatch(db, owner, {
    action: 'createTicket', workspaceId,
    fields: { title: 'Draft launch post', status: 'backlog', category: 'work', notes: 'Marketing copy', repo: '', kind: 'noncode' },
  });
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (ticket.repo) throw new Error('repo was required or auto-filled');
  if (ticket.category !== 'work' || ticket.notes !== 'Marketing copy') throw new Error('work fields missing');
  globalThis.__ticket = created.ticketId;
});

await step('owner sees ordered history from ticket creation', async () => {
  const act = await dispatch(db, owner, { action: 'listActivity', workspaceId, ticketId: globalThis.__ticket });
  const actions = act.events.map((e) => e.action);
  if (!actions.includes('ticket.create')) throw new Error('history missing create: ' + actions.join(','));
});

await step('outsiders, members, and bots cannot read activity', async () => {
  try {
    await dispatch(db, outsider, { action: 'listActivity', workspaceId });
    throw new Error('outsider read activity');
  } catch (e) {
    if (e.code !== 'NOT_MEMBER' && e.code !== 'FORBIDDEN') throw e;
  }
  const member = { uid: 'ZZACTMember', email: 'member@example.test', name: 'Member' };
  try {
    await dispatch(db, member, { action: 'listActivity', workspaceId });
    throw new Error('member read activity');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
  try {
    await botApi.route(db, crabby, { method: 'GET', path: '/activity', headers: {} });
    throw new Error('bot read activity');
  } catch (e) {
    if (e.status !== 404 && e.code !== 'NOT_FOUND') throw e;
  }
});

await step('activity hides personal tickets and DMs', async () => {
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Secret chore', assignee: 'me' } });
  await dispatch(db, owner, { action: 'postMessage', workspaceId, toId: 'bot_crabby', text: 'Private ping' });
  await db.collection(`botWorkspaces/${workspaceId}/audit`).add({
    actorType: 'human', actorId: owner.uid, actorName: 'Dalton', action: 'message.post',
    ticketId: secret.ticketId, detail: { channelId: 'dm_ZZACTOwner_bot_crabby' }, createdAt: new Date(),
  });
  const act = await dispatch(db, owner, { action: 'listActivity', workspaceId });
  if (act.events.some((e) => e.ticketId === secret.ticketId)) throw new Error('personal ticket leaked');
  if (act.events.some((e) => e.detail && String(e.detail.channelId || '').startsWith('dm_'))) throw new Error('DM leaked');
  const blob = JSON.stringify(act.events);
  if (blob.includes('Secret chore') || blob.includes('Private ping')) throw new Error('private text leaked');
});

await step('bot-created tickets default to Work and may omit a repo', async () => {
  const made = await botApi.route(db, crabby, {
    method: 'POST', path: '/tickets',
    body: { fields: { title: 'Write the checklist', kind: 'noncode' } },
    headers: { 'idempotency-key': 'bot-create-work' },
  });
  const ticketId = made.ticketId || (made.ticket && made.ticket.id);
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticketId}`).get()).data();
  if (!ticket || ticket.category !== 'work') throw new Error('bot ticket category ' + (ticket && ticket.category));
  if (ticket.repo) throw new Error('bot ticket auto-filled a repo');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
