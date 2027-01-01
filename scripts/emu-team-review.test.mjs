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
    body: { summary: 'npm test passed', passed: true }, headers: {},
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
    body: { summary: 'sha tests', passed: true }, headers: {},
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

await step('merges always need owner approval', async () => {
  const gate = github.canMerge({ risky: false, mergeApprovedBy: null }, 'always');
  if (gate.ok) throw new Error('merge should need owner OK');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
