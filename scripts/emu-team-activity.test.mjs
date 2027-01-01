// Owner activity feed and a no-repo ticket that finishes with a screenshot. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-activity';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZACTOwner';
process.env.TEAM_ATTACHMENT_STORE = 'memory';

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
const png = Buffer.from('89504e470d0a1a0a0000000d49484452' + '00'.repeat(20), 'hex').toString('base64');

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'seedDevBots', workspaceId });
await model.addHumanMember(db, { workspaceId, uid: 'ZZACTMember', displayName: 'Member', role: 'member' });
const noriKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_nori' });
const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
const nori = await botApi.authenticate(db, noriKey.token);
const ad = await botApi.authenticate(db, adKey.token);

await step('no-repo ticket goes backlog to done with a screenshot deliverable', async () => {
  const created = await dispatch(db, owner, {
    action: 'createTicket', workspaceId,
    fields: { title: 'Draft launch post', status: 'backlog', category: 'work', notes: 'Marketing copy', repo: '', kind: 'noncode' },
  });
  let ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (ticket.repo) throw new Error('repo was required or auto-filled');
  if (ticket.category !== 'work') throw new Error('default category missing');
  await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: created.ticketId, status: 'ready' });
  const claimed = await botApi.route(db, nori, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-norepo' },
  });
  ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (ticket.status !== 'in_progress') throw new Error('not in progress');
  const shot = await botApi.route(db, nori, {
    method: 'POST', path: `/tickets/${created.ticketId}/attachments`,
    body: { contentBase64: png, contentType: 'image/png', name: 'draft.png' }, headers: {},
  });
  await botApi.route(db, nori, {
    method: 'POST', path: '/submit-for-review',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, reviewerBotId: 'bot_ad', handoff: { done: 'Draft attached', next: 'Review the screenshot', blockers: '' } },
    headers: { 'idempotency-key': 'submit-norepo' },
  });
  ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (ticket.status !== 'in_review' || ticket.currentPrId) throw new Error('review required a PR');
  await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/review/tests`, body: { summary: 'Screenshot matches the brief', passed: true }, headers: {} });
  const approved = await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/review/approve`, body: {}, headers: {} });
  if (approved.status !== 'done') throw new Error('approval without PR failed');
  const read = await botApi.route(db, ad, { method: 'GET', path: `/tickets/${created.ticketId}/attachments/${shot.attachmentId}`, headers: {} });
  if (read.contentBase64 !== png) throw new Error('reviewer could not read the deliverable');
  globalThis.__ticket = created.ticketId;
});

await step('owner sees ordered history from creation through review', async () => {
  const act = await dispatch(db, owner, { action: 'listActivity', workspaceId, ticketId: globalThis.__ticket });
  const actions = act.events.map((e) => e.action);
  const createAt = actions.indexOf('ticket.create');
  const reviewAt = actions.findIndex((a) => a === 'ticket.submit_review' || a === 'review.approve');
  if (createAt < 0 || reviewAt < 0 || createAt > reviewAt) throw new Error('history order ' + actions.join(','));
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
    await botApi.route(db, nori, { method: 'GET', path: '/activity', headers: {} });
    throw new Error('bot read activity');
  } catch (e) {
    if (e.status !== 404 && e.code !== 'NOT_FOUND') throw e;
  }
});

await step('activity hides personal tickets and DMs', async () => {
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Secret chore', assignee: 'me' } });
  await dispatch(db, owner, { action: 'postMessage', workspaceId, toId: 'bot_nori', text: 'Private ping' });
  await db.collection(`botWorkspaces/${workspaceId}/audit`).add({
    actorType: 'human', actorId: owner.uid, actorName: 'Dalton', action: 'message.post',
    ticketId: secret.ticketId, detail: { channelId: 'dm_ZZACTOwner_bot_nori' }, createdAt: new Date(),
  });
  const act = await dispatch(db, owner, { action: 'listActivity', workspaceId });
  if (act.events.some((e) => e.ticketId === secret.ticketId)) throw new Error('personal ticket leaked');
  if (act.events.some((e) => e.detail && String(e.detail.channelId || '').startsWith('dm_'))) throw new Error('DM leaked');
  const blob = JSON.stringify(act.events);
  if (blob.includes('Secret chore') || blob.includes('Private ping')) throw new Error('private text leaked');
});

await step('bot-created tickets default to Work and may omit a repo', async () => {
  const made = await botApi.route(db, nori, {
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
