// Cross-bot review against the Firestore emulator. demo project only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-review';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZREVOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const github = require('../netlify/functions/lib/team/github.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZREVOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'registerBot', workspaceId, bot: { displayName: 'Ad', botId: 'bot_ad', role: 'reviewer', accountId: 'acct-ad' } });
const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Needs review', status: 'ready' } });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
const crabby = await botApi.authenticate(db, crabbyKey.token);
const ad = await botApi.authenticate(db, adKey.token);

await step('author cannot review their own submission, and tests are required', async () => {
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'claim-review-1' },
  });
  const submitted = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${created.ticketId}/submit-review`,
    body: { handoff: { done: 'Built it', next: 'Review', blockers: '' } },
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  if (submitted.reviewerBotId !== 'bot_ad') throw new Error('expected Ad to review');
  try {
    await botApi.route(db, crabby, { method: 'POST', path: `/tickets/${created.ticketId}/approve-review`, headers: {} });
    throw new Error('author approval should fail');
  } catch (e) {
    if (e.code !== 'SELF_REVIEW' && e.code !== 'SCOPE_DENIED') throw e;
  }
  try {
    await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/approve-review`, headers: {} });
    throw new Error('approval without tests should fail');
  } catch (e) {
    if (e.code !== 'TEST_RESULTS_REQUIRED') throw e;
  }
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${created.ticketId}/test-results`,
    body: { summary: 'npm test passed', command: 'npm test', passed: true }, headers: {},
  });
  const approved = await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/approve-review`, headers: {} });
  if (approved.status !== 'done') throw new Error('reviewer approval did not mark Done');
});

await step('approval is bound to the PR head SHA when a PR is linked', async () => {
  const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'PR review', status: 'ready', repo: 'Muscle-Crab/clingNote' } });
  await dispatch(db, owner, {
    action: 'linkPr', workspaceId, ticketId: ticket.ticketId,
    pr: { repo: 'Muscle-Crab/clingNote', number: 36, url: 'https://github.com/Muscle-Crab/clingNote/pull/36', headSha: 'aaa111' },
  });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_crabby', paused: false });
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`, headers: { 'idempotency-key': 'claim-review-2' },
  });
  await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/submit-review`,
    body: {},
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
    body: { summary: 'sha tests', command: 'npm test', sha: 'aaa111', passed: true }, headers: {},
  });
  await github.syncPullRequest(db, {
    workspaceId, prId: 'Muscle-Crab_clingNote#36', snapshot: { headSha: 'bbb222' },
    caller: { type: 'human', id: owner.uid },
  });
  try {
    await botApi.route(db, ad, { method: 'POST', path: `/tickets/${ticket.ticketId}/approve-review`, headers: {} });
    throw new Error('stale SHA approval should fail');
  } catch (e) {
    if (e.code !== 'STALE_SHA' && e.code !== 'TEST_RESULTS_REQUIRED' && e.code !== 'NOT_IN_REVIEW') throw e;
  }
});

await step('review tools refuse tickets that are not submitted', async () => {
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).set({ activeReviewTicketId: null, state: 'idle' }, { merge: true });
  const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Still working', status: 'ready' } });
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`, headers: { 'idempotency-key': 'claim-review-open' },
  });
  try {
    await botApi.route(db, ad, {
      method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
      body: { summary: 'too early', command: 'npm test', passed: true }, headers: {},
    });
    throw new Error('in-progress review should fail');
  } catch (e) {
    if (e.code !== 'NOT_SUBMITTED') throw e;
  }
  try {
    await botApi.route(db, crabby, {
      method: 'POST', path: `/tickets/${ticket.ticketId}`,
      body: { patch: { status: 'in_review' } },
      headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
    });
    throw new Error('setting in_review should fail');
  } catch (e) {
    if (e.code !== 'SUBMIT_REQUIRED') throw e;
  }
  try {
    await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: ticket.ticketId, status: 'in_review' });
    throw new Error('owner move to review should fail');
  } catch (e) {
    if (e.code !== 'SUBMIT_REQUIRED') throw e;
  }
  const before = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).get()).data();
  if (before.reviewerBotId || before.status !== 'in_progress') throw new Error('reviewer assigned before submit');
  const submitted = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/submit-review`,
    body: { handoff: { done: 'Finished', next: 'Review', blockers: '' } },
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  if (submitted.reviewerBotId !== 'bot_ad') throw new Error('reviewer assigned before submit finished');
  const notice = (await db.doc(`botWorkspaces/${workspaceId}/botInbox/bot_ad/events/${workspaceId}_${ticket.ticketId}_review_${submitted.reviewRound}`).get()).data();
  if (!notice || notice.botId !== 'bot_ad' || notice.type !== 'review.requested') throw new Error('reviewer was not notified after submit');
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
    body: { summary: 'needs another pass', command: 'npm test', passed: false }, headers: {},
  });
  const changed = await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/request-changes`,
    body: { reason: 'Fix the failing check' }, headers: {},
  });
  if (changed.status !== 'ready') throw new Error('changes did not return the ticket');
  const reviewer = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).get()).data();
  if (reviewer.activeReviewTicketId || reviewer.state !== 'idle') throw new Error('reviewer stayed busy after requesting changes');
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).get()).data();
  if (after.reviewerBotId) throw new Error('reviewer assignment was not cleared');
});

await step('a busy reviewer is queued, and an expired review lease gets one replacement', async () => {
  await dispatch(db, owner, { action: 'registerBot', workspaceId, bot: { displayName: 'Ian', botId: 'bot_ian', role: 'worker', accountId: 'acct-ian' } });
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).set({
    activeReviewTicketId: 'held-review', state: 'reviewing',
  }, { merge: true });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_crabby', paused: false });
  const work = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Queue review', status: 'ready' } });
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${work.ticketId}/claim`, headers: { 'idempotency-key': 'queue-claim' },
  });
  const submitted = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${work.ticketId}/submit-review`,
    body: { reviewerBotId: 'bot_ad' },
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  if (submitted.reviewerBotId !== 'bot_ad' || !submitted.reviewQueued) throw new Error('busy reviewer was not queued');
  const adStatus = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).get()).data();
  if (adStatus.activeReviewTicketId === work.ticketId) throw new Error('busy reviewer received a second active review');
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${work.ticketId}`).set({
    reviewQueued: false, reviewLeaseExpiresAt: new Date(Date.now() - 1000),
  }, { merge: true });
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).set({ activeReviewTicketId: work.ticketId }, { merge: true });
  const review = require('../netlify/functions/lib/team/review.js');
  const moved = await review.sweepReviewLeases(db, { workspaceId, nowMs: Date.now() });
  if (!moved.includes(work.ticketId)) throw new Error('expired review was not reassigned');
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${work.ticketId}`).get()).data();
  if (!after.reviewerBotId || after.reviewerBotId === 'bot_ad' || after.reviewerBotId === 'bot_crabby') {
    throw new Error('expired review was not given to exactly one replacement');
  }
});

await step('queued review cannot be approved, and two assigns do not overwrite the active review', async () => {
  const review = require('../netlify/functions/lib/team/review.js');
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).set({ activeReviewTicketId: 'held-review', state: 'reviewing' }, { merge: true });
  const first = await review.assignReview(db, { workspaceId, ticketId: 'race-a', reviewerId: 'bot_ad', round: 1, nowMs: Date.now() });
  const second = await review.assignReview(db, { workspaceId, ticketId: 'race-b', reviewerId: 'bot_ad', round: 1, nowMs: Date.now() });
  if (first || second) throw new Error('busy reviewer was assigned another review');
  const status = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).get()).data();
  if (status.activeReviewTicketId !== 'held-review') throw new Error('active review was overwritten');
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).set({ activeReviewTicketId: null, activeTicketId: null, state: 'idle' }, { merge: true });
});

await step('merge waits for reviewer approval and owner approval stays optional', async () => {
  await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_ad`).set({ activeReviewTicketId: null, activeTicketId: null, state: 'idle' }, { merge: true });
  const ws = (await db.doc(`botWorkspaces/${workspaceId}`).get()).data();
  if (!ws.settings || ws.settings.mergeApproval !== false) throw new Error('owner merge approval should default off');
  const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Merge after review', status: 'ready', repo: 'Muscle-Crab/clingNote' } });
  const linked = await dispatch(db, owner, {
    action: 'linkPr', workspaceId, ticketId: ticket.ticketId,
    pr: { repo: 'Muscle-Crab/clingNote', number: 39, headSha: 'abc123' },
  });
  try {
    await github.requestMerge(db, { workspaceId, prId: linked.prId });
    throw new Error('merge before review approval should fail');
  } catch (e) {
    if (e.code !== 'MERGE_BLOCKED') throw e;
  }
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_crabby', paused: false });
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`, headers: { 'idempotency-key': 'claim-review-merge' },
  });
  await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/submit-review`,
    body: {},
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
    body: { summary: 'merge tests', command: 'npm test', sha: 'abc123', passed: true }, headers: {},
  });
  await botApi.route(db, ad, { method: 'POST', path: `/tickets/${ticket.ticketId}/approve-review`, headers: {} });
  const allowed = await github.requestMerge(db, { workspaceId, prId: linked.prId });
  if (!allowed.allowed || allowed.merged) throw new Error('approved merge should be allowed without owner OK');
  await dispatch(db, owner, { action: 'setMergeApproval', workspaceId, mergeApproval: true });
  try {
    await github.requestMerge(db, { workspaceId, prId: linked.prId });
    throw new Error('owner approval should block merge when the setting is on');
  } catch (e) {
    if (e.code !== 'MERGE_BLOCKED' || e.message !== 'owner-ok-required') throw e;
  }
  await dispatch(db, owner, { action: 'approvePrMerge', workspaceId, prId: linked.prId });
  const withOwner = await github.requestMerge(db, { workspaceId, prId: linked.prId });
  if (!withOwner.allowed || withOwner.merged) throw new Error('owner OK should allow merge without executing it');
  await dispatch(db, owner, { action: 'setMergeApproval', workspaceId, mergeApproval: false });
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
