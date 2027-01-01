// Claiming rules: important pickup, one ticket, lease recovery. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-claim';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZCLAIMOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const claims = require('../netlify/functions/lib/team/claims.js');
const { sweepWorkspace } = require('../netlify/functions/lib/team/sweep.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZCLAIMOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const normal = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Normal', status: 'ready', priority: 'urgent' } });
const important = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Important', status: 'ready', priority: 'low', important: true } });

await step('idle Crabby auto-picks the important ticket before urgent', async () => {
  const claimed = await claims.claimNext(db, { workspaceId, botId: 'bot_crabby', idempotencyKey: 'claim-important-1', nowMs: Date.now() });
  if (claimed.ticketId !== important.ticketId) throw new Error('expected important ticket, got ' + claimed.ticketId);
});

await step('Crabby cannot hold two tickets', async () => {
  try {
    await claims.claimTicket(db, { workspaceId, botId: 'bot_crabby', ticketId: normal.ticketId, idempotencyKey: 'claim-second', nowMs: Date.now() });
    throw new Error('expected BOT_BUSY');
  } catch (e) {
    if (e.code !== 'BOT_BUSY') throw e;
  }
});

await step('lease expiry returns the ticket and a later sweep flags unclaimed important work', async () => {
  const later = Date.now() + 46 * 60 * 1000;
  const expired = await claims.expireLease(db, { workspaceId, botId: 'bot_crabby', nowMs: later });
  if (!expired.expired) throw new Error('lease did not expire');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${important.ticketId}`).get()).data();
  if (ticket.status !== 'ready') throw new Error('ticket not returned to Ready');
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${important.ticketId}`).set({ createdAt: new Date(later - 20 * 60000), important: true, assigneeBotId: null, status: 'ready', blocked: false }, { merge: true });
  const swept = await sweepWorkspace(db, workspaceId, later);
  if (!swept.unclaimed.includes(important.ticketId)) throw new Error('important unclaimed ticket was not flagged');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
