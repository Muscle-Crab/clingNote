// Personal to-dos stay off the bot board and accepted imports land in backlog.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-personal';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZPEROwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const model = require('../netlify/functions/lib/team/model.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZPEROwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Bot ticket', status: 'ready' } });

await step('personal items stay off the bot board and can be assigned to Dalton or Crabby', async () => {
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Call pharmacy', assignee: 'me' } });
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Draft notes', assignee: 'crabby' } });
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if (board.tickets.some((t) => (t.labels || []).includes('personal'))) throw new Error('personal ticket leaked onto bot board');
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (list.backlog.length !== 2) throw new Error('expected 2 backlog personal items');
});

await step('imported notes are reviewed, then accepted into backlog with no date', async () => {
  const draft = await dispatch(db, owner, { action: 'importPersonal', workspaceId, text: 'Renew passport\nEmail accountant' });
  if (draft.extracted.length !== 2) throw new Error('extract failed');
  const accepted = await dispatch(db, owner, { action: 'acceptPersonalImport', workspaceId, importId: draft.importId, accepted: draft.extracted });
  if (accepted.bucket !== 'backlog') throw new Error('accepted items must go to backlog');
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (list.today.length || list.upcoming.length) throw new Error('import auto-scheduled');
  if (list.backlog.length < 4) throw new Error('accepted items missing from backlog');
});

await step('personal lists and imports stay scoped to the caller', async () => {
  await model.addHumanMember(db, { workspaceId, uid: 'ZZPEROther', displayName: 'Other', role: 'member' });
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await dispatch(db, other, { action: 'createPersonal', workspaceId, fields: { title: 'Other errand', assignee: 'me' } });
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (ownerList.backlog.some((t) => t.title === 'Other errand')) throw new Error('owner saw another member personal item');
  const otherList = await dispatch(db, other, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (otherList.backlog.length !== 1 || otherList.backlog[0].title !== 'Other errand') throw new Error('member list was not scoped');
  const draft = await dispatch(db, owner, { action: 'importPersonal', workspaceId, text: 'Owner only note' });
  try {
    await dispatch(db, other, { action: 'acceptPersonalImport', workspaceId, importId: draft.importId, accepted: draft.extracted });
    throw new Error('expected FORBIDDEN');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'viewer' }, { merge: true });
  try {
    await dispatch(db, other, { action: 'importPersonal', workspaceId, text: 'Viewer note' });
    throw new Error('expected FORBIDDEN');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('ticketDetail hides another member personal ticket', async () => {
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = ownerList.backlog.find((t) => t.title === 'Call pharmacy');
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'member' }, { merge: true });
  const seen = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: mine.id });
  if (!seen.ticket || seen.ticket.title !== 'Call pharmacy') throw new Error('owner could not read own personal ticket');
  try {
    await dispatch(db, other, { action: 'ticketDetail', workspaceId, ticketId: mine.id });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const otherList = await dispatch(db, other, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const theirs = otherList.backlog.find((t) => t.title === 'Other errand');
  const otherSeen = await dispatch(db, other, { action: 'ticketDetail', workspaceId, ticketId: theirs.id });
  if (!otherSeen.ticket || otherSeen.ticket.title !== 'Other errand') throw new Error('assignee could not read own personal ticket');
});

await step('bots cannot read personal tickets unless assigned to them', async () => {
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = list.backlog.find((t) => t.title === 'Call pharmacy');
  const assigned = list.backlog.find((t) => t.title === 'Draft notes');
  try {
    await botApi.route(db, auth, { method: 'GET', path: `/tickets/${mine.id}`, headers: {} });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const seen = await botApi.route(db, auth, { method: 'GET', path: `/tickets/${assigned.id}`, headers: {} });
  if (!seen.ticket || seen.ticket.title !== 'Draft notes') throw new Error('assigned personal ticket hidden');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
