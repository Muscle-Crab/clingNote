// Owner pause-all blocks bot mutations and returns a heartbeat stop signal.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-pause';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZPAUSEOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZPAUSEOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Pause work', status: 'ready' } });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);
const claimed = await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'pause-claim' },
});

await step('pause-all blocks mutations and heartbeat returns stop', async () => {
  const home = await dispatch(db, owner, { action: 'ownerHome', workspaceId });
  if (home.paused) throw new Error('workspace started paused');
  await dispatch(db, owner, { action: 'setWorkspacePaused', workspaceId, paused: true });
  try {
    await botApi.route(db, crabby, {
      method: 'POST', path: `/tickets/${created.ticketId}`,
      body: { patch: { goal: 'should fail' } },
      headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
    });
    throw new Error('paused bot updated a ticket');
  } catch (e) {
    if (e.code !== 'PAUSED') throw e;
  }
  const beat = await botApi.route(db, crabby, {
    method: 'POST', path: '/heartbeat',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken },
    headers: {},
  });
  if (!beat.stop) throw new Error('heartbeat missed the stop signal');
  const pausedHome = await dispatch(db, owner, { action: 'ownerHome', workspaceId });
  if (!pausedHome.paused) throw new Error('owner home missed pause state');
  const before = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_crabby`).get()).data();
  const beforeExp = before.leaseExpiresAt.toMillis ? before.leaseExpiresAt.toMillis() : new Date(before.leaseExpiresAt).getTime();
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_crabby`).set({ lastHeartbeatAt: new Date(Date.now() - 10 * 60 * 1000) }, { merge: true });
  const beatAgain = await botApi.route(db, crabby, {
    method: 'POST', path: '/heartbeat',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken },
    headers: {},
  });
  const after = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_crabby`).get()).data();
  const afterExp = after.leaseExpiresAt.toMillis ? after.leaseExpiresAt.toMillis() : new Date(after.leaseExpiresAt).getTime();
  if (!beatAgain.stop || afterExp !== beforeExp) throw new Error('paused heartbeat extended the lease');
  const wake = require('../netlify/functions/lib/team/wake.js');
  const mention = await wake.notifyMention(db, { workspaceId, botId: 'bot_crabby', ticketId: created.ticketId });
  if (!mention.skipped || mention.reason !== 'paused') throw new Error('paused mention still woke the bot');
  const human = require('../netlify/functions/lib/team/human.js');
  if (human.pickStartBot) {
    const picked = await human.pickStartBot(db, workspaceId, { preferredBotId: 'bot_ad' }, Date.now());
    if (picked) throw new Error('paused workspace still picked a start bot');
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
