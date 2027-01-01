// Personal to-dos stay off the bot board and accepted imports land in backlog.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-personal';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZPEROwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');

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

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
