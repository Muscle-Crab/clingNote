// Structured test evidence, preview gate, merge lock, and separate merge recording.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-evidence';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZEVIDOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const github = require('../netlify/functions/lib/team/github.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZEVIDOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'registerBot', workspaceId, bot: { displayName: 'Ad', botId: 'bot_ad', role: 'reviewer', accountId: 'acct-ad' } });
const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Evidence', status: 'ready', repo: 'Other-Org/app' } });
const linked = await dispatch(db, owner, {
  action: 'linkPr', workspaceId, ticketId: ticket.ticketId,
  pr: { repo: 'Other-Org/app', number: 4, url: 'https://github.com/Other-Org/app/pull/4', headSha: 'abc123' },
});
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
const crabby = await botApi.authenticate(db, crabbyKey.token);
const ad = await botApi.authenticate(db, adKey.token);
const claimed = await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${ticket.ticketId}/claim`, headers: { 'idempotency-key': 'evidence-claim' },
});
await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${ticket.ticketId}/submit-review`,
  body: {},
  headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
});

await step('approval needs structured evidence and a green preview, then merge is recorded separately', async () => {
  try {
    await botApi.route(db, ad, {
      method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
      body: { summary: 'looks fine', passed: true }, headers: {},
    });
    throw new Error('free-text results were accepted');
  } catch (e) {
    if (e.code !== 'TEST_RESULTS_REQUIRED') throw e;
  }
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/test-results`,
    body: { summary: 'passed', command: 'npm test', sha: 'abc123', passed: true, logArtifact: 'log://run-1' },
    headers: {},
  });
  await db.doc(`botWorkspaces/${workspaceId}/prs/${linked.prId}`).set({ previewStatus: 'failed' }, { merge: true });
  try {
    await botApi.route(db, ad, { method: 'POST', path: `/tickets/${ticket.ticketId}/approve-review`, headers: {} });
    throw new Error('failed preview was approved');
  } catch (e) {
    if (e.code !== 'CI_NOT_GREEN') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/prs/${linked.prId}`).set({ previewStatus: 'ready', liveHeadSha: 'abc123' }, { merge: true });
  const approved = await botApi.route(db, ad, { method: 'POST', path: `/tickets/${ticket.ticketId}/approve-review`, headers: {} });
  if (approved.status !== 'done') throw new Error('approval failed');
  const checked = await github.requestMerge(db, { workspaceId, prId: linked.prId });
  if (!checked.allowed || checked.merged) throw new Error('merge check should allow without merging');
  try {
    await github.recordMerge(db, { workspaceId, prId: linked.prId, sha: 'deadbeef', botId: 'bot_ad' });
    throw new Error('merge record accepted a SHA that was not the approved head');
  } catch (e) {
    if (e.code !== 'MERGE_BLOCKED') throw e;
  }
  const recorded = await github.recordMerge(db, { workspaceId, prId: linked.prId, sha: 'abc123', botId: 'bot_ad' });
  if (!recorded.recordedSeparately) throw new Error('merge was not recorded separately');
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).get()).data();
  if (after.mergedSha !== 'abc123' || after.reviewApprovedSha !== 'abc123') throw new Error('merge record missing');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
