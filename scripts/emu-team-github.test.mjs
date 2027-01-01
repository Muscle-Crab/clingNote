// Link a ticket to a PR and require owner OK for risky merges. Never calls GitHub merge.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-gh';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZGHOwner';
delete process.env.TEAM_ALLOW_MERGE;

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const github = require('../netlify/functions/lib/team/github.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZGHOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'GitHub link', status: 'ready' } });

await step('ticket links to a real PR URL and stores review status', async () => {
  const linked = await dispatch(db, owner, {
    action: 'linkPr', workspaceId, ticketId: ticket.ticketId,
    pr: { repo: 'Muscle-Crab/clingNote', number: 13, title: 'Phase 1', reviewStatus: 'pending' },
  });
  if (!linked.url.includes('/pull/13')) throw new Error('missing PR url');
  const synced = await github.syncPullRequest(db, {
    workspaceId, prId: linked.prId,
    snapshot: { state: 'open', reviewStatus: 'approved', files: ['firestore.rules'], additions: 10, deletions: 1 },
  });
  if (!synced.risky) throw new Error('rules change should be risky');
  globalThis.__pr = linked.prId;
});

await step('risky merge stays blocked until Dalton OKs it, and merge is never executed here', async () => {
  try {
    await github.requestMerge(db, { workspaceId, prId: globalThis.__pr });
    throw new Error('expected MERGE_BLOCKED');
  } catch (e) {
    if (e.code !== 'MERGE_BLOCKED') throw e;
  }
  await dispatch(db, owner, { action: 'approvePrMerge', workspaceId, prId: globalThis.__pr });
  const result = await github.requestMerge(db, { workspaceId, prId: globalThis.__pr });
  if (result.merged) throw new Error('must not merge');
});

await step('GitHub token is stored server-side and not returned', async () => {
  const saved = await dispatch(db, owner, {
    action: 'saveGithubToken', workspaceId, botId: 'bot_crabby', token: 'ghp_test_token_value', repos: ['Muscle-Crab/clingNote'],
  });
  if (saved.token) throw new Error('token leaked');
  const stored = (await db.doc('botGithubTokens/bot_crabby').get()).data();
  if (!stored || stored.token !== 'ghp_test_token_value') throw new Error('token not stored');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
