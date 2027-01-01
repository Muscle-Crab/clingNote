// Remaining v1 Jira actions stay behind membership and canAccessTicket.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-jira';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZJIRAOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZJIRAOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: 'ZZJIRAViewer', displayName: 'Viewer', role: 'viewer' });
await model.addBotMember(db, { workspaceId, botId: 'bot_helper', ownerUid: owner.uid, displayName: 'Helper', accountId: 'acct-grok-2', role: 'worker' });

await step('owner can set a member role and viewers cannot write', async () => {
  await dispatch(db, owner, { action: 'setMemberRole', workspaceId, memberId: 'ZZJIRAViewer', role: 'viewer' });
  const viewer = { uid: 'ZZJIRAViewer', email: 'viewer@example.test', name: 'Viewer' };
  try {
    await dispatch(db, viewer, { action: 'createTicket', workspaceId, fields: { title: 'Nope' } });
    throw new Error('viewer created a ticket');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('bots can create child tickets and hand off to another bot', async () => {
  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Parent', status: 'ready' } });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const child = await botApi.route(db, auth, {
    method: 'POST', path: '/tickets', body: { title: 'Child work', parentId: parent.ticketId }, headers: {},
  });
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: parent.ticketId });
  if (!(detail.ticket.childIds || []).includes(child.ticketId)) throw new Error('child ticket not linked');
  const claimed = await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${parent.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-jira-parent' },
  });
  const handed = await botApi.route(db, auth, {
    method: 'POST', path: '/handoff',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, handoff: { done: 'Split', next: 'Helper continues', blockers: '', toBotId: 'bot_helper' } },
    headers: { 'idempotency-key': 'handoff-jira-bot' },
  });
  if (handed.toBotId !== 'bot_helper') throw new Error('bot-to-bot handoff missing');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  if (ticket.preferredBotId !== 'bot_helper' || ticket.status !== 'ready') throw new Error('handoff did not queue the next bot');
});

await step('owner can reassign live work and rank the backlog', async () => {
  const live = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Live work', status: 'ready' } });
  await dispatch(db, owner, { action: 'assignTicket', workspaceId, ticketId: live.ticketId, botId: 'bot_crabby' });
  await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: live.ticketId, botId: 'bot_helper' });
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${live.ticketId}`).get()).data();
  if (ticket.assigneeBotId !== 'bot_helper') throw new Error('live work was not reassigned');
  await dispatch(db, owner, { action: 'rankTicket', workspaceId, ticketId: live.ticketId, rank: 1 });
  const ranked = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${live.ticketId}`).get()).data();
  if (ranked.rank !== 1) throw new Error('rank not saved');
});

await step('reassigning one ticket does not release a bot working on another ticket', async () => {
  await dispatch(db, owner, { action: 'stopBot', workspaceId, botId: 'bot_helper' });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_helper', paused: false });
  const active = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Active A', status: 'ready' } });
  const other = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Other B', status: 'ready' } });
  await dispatch(db, owner, { action: 'assignTicket', workspaceId, ticketId: active.ticketId, botId: 'bot_crabby' });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${other.ticketId}`).set({ assigneeBotId: 'bot_crabby', status: 'ready' }, { merge: true });
  try {
    await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: other.ticketId, botId: 'bot_helper' });
  } catch (e) {
    throw new Error(`reassign of B failed: ${e.code || e.message}`);
  }
  const a = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${active.ticketId}`).get()).data();
  const b = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${other.ticketId}`).get()).data();
  if (a.assigneeBotId !== 'bot_crabby' || a.status !== 'in_progress') throw new Error('reassigning B released in-progress A');
  if (b.assigneeBotId !== 'bot_helper') throw new Error('B was not reassigned');
});

await step('childIds cannot point at another member personal ticket', async () => {
  await model.addHumanMember(db, { workspaceId, uid: 'ZZJIRAOther', displayName: 'Other', role: 'admin' });
  const other = { uid: 'ZZJIRAOther', email: 'other@example.test', name: 'Other' };
  const secret = await dispatch(db, other, { action: 'createPersonal', workspaceId, fields: { title: 'Other secret', assignee: 'me' } });
  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Parent leak', status: 'ready' } });
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parent.ticketId, patch: { childIds: [secret.ticketId] } });
    throw new Error('admin linked another member personal ticket');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).set({ childIds: [secret.ticketId] }, { merge: true });
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: parent.ticketId });
  if ((detail.children || []).includes(secret.ticketId) || (detail.ticket.childIds || []).includes(secret.ticketId)) {
    throw new Error('ticketDetail returned another member personal child id');
  }
});

await step('owner dashboard counts stay off personal tickets the caller cannot see', async () => {
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Private', assignee: 'me' } });
  const dash = await dispatch(db, owner, { action: 'ownerDashboard', workspaceId });
  if (!dash.open || dash.reviewCap !== 3) throw new Error('dashboard missing counts');
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if (!board.dashboard || board.tickets.some((t) => (t.labels || []).includes('personal'))) throw new Error('dashboard leaked personal tickets');
});

const failed = results.filter((r) => r[0] === 'FAIL');
for (const row of results) console.log(row.join(' | '));
console.log(`${results.length - failed.length} passed`);
if (failed.length) process.exit(1);
