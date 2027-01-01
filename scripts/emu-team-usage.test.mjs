// out_of_usage releases without a failure count and excludes the account from balancing.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-usage';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZUSEOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZUSEOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Usage work', status: 'ready' } });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);
const claimed = await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'usage-claim' },
});

await step('out_of_usage checkpoints, releases, and blocks the next claim until check-in', async () => {
  const before = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  const failures = before.failureCount || 0;
  const signaled = await mcp.callTool(db, crabby, 'out_of_usage', {
    leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken,
    done: 'Saved progress', next: 'Wait for usage', idempotencyKey: 'usage-release',
  });
  if (!signaled.released) throw new Error('ticket was not released');
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if ((after.failureCount || 0) !== failures) throw new Error('out_of_usage counted a failure');
  if (after.status !== 'ready') throw new Error('ticket did not return to Ready');
  try {
    await botApi.route(db, crabby, {
      method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'usage-claim-2' },
    });
    throw new Error('unavailable account claimed again');
  } catch (e) {
    if (e.code !== 'ACCOUNT_UNAVAILABLE') throw e;
  }
  await mcp.callTool(db, crabby, 'usage_check_in', {});
  const again = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'usage-claim-3' },
  });
  if (!again.leaseId) throw new Error('check-in did not restore claiming');
  const claims = require('../netlify/functions/lib/team/claims.js');
  await claims.forceRelease(db, { workspaceId, botId: 'bot_crabby', reason: 'usage test reset' });
});

await step('start bot skips an account that is out of usage', async () => {
  const human = require('../netlify/functions/lib/team/human.js');
  await db.doc(`botWorkspaces/${workspaceId}/members/bot_ad`).set({ accountId: 'acct-ad' }, { merge: true });
  await db.doc(`botWorkspaces/${workspaceId}/pools/acct-ad`).set({ unavailable: true, unavailableUntil: new Date(Date.now() + 60000) }, { merge: true });
  const picked = await human.pickStartBot(db, workspaceId, { preferredBotId: 'bot_ad' }, Date.now());
  if (picked && picked.id === 'bot_ad') throw new Error('unavailable account was picked to start');
});

await step('review round cap releases the author lease and blocks the ticket', async () => {
  const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Round cap', status: 'ready' } });
  const claimedRound = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`, headers: { 'idempotency-key': 'round-claim' },
  });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).set({ reviewRound: 3 }, { merge: true });
  const review = require('../netlify/functions/lib/team/review.js');
  try {
    await review.submitForReview(db, {
      workspaceId, botId: 'bot_crabby', ticketId: ticket.ticketId,
      leaseId: claimedRound.leaseId, attempt: claimedRound.attempt, fencingToken: claimedRound.fencingToken,
    });
    throw new Error('fourth review round was accepted');
  } catch (e) {
    if (e.code !== 'REVIEW_ROUND_LIMIT') throw e;
  }
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).get()).data();
  if (!after.blocked || after.status !== 'ready') throw new Error('round cap did not block the ticket');
  const status = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_crabby`).get()).data();
  if (status.activeTicketId) throw new Error('author lease was not released');
  const alert = await db.doc(`botOutbox/${workspaceId}_${ticket.ticketId}_review_cap`).get();
  if (!alert.exists) throw new Error('owner alert missing');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
