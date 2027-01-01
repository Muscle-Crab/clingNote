// Link a ticket to a PR and require owner OK for risky merges. Never calls GitHub merge.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-gh';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZGHOwner';
process.env.TEAM_GITHUB_TOKEN_KEY = 'test-team-github-token-key';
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
    workspaceId, prId: linked.prId, caller: { type: 'human', id: owner.uid },
    snapshot: { state: 'open', reviewStatus: 'approved', merged: true, files: ['firestore.rules'], additions: 10, deletions: 1 },
  });
  if (!synced.risky) throw new Error('rules change should be risky');
  if (synced.merged) throw new Error('client merged flag must not be trusted');
  const ticketAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).get()).data();
  if (ticketAfter.status === 'done') throw new Error('sync must not mark the ticket done');
  globalThis.__pr = linked.prId;
});

await step('moving a PR to another ticket leaves the original ticket readable', async () => {
  const first = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'PR source', status: 'ready' } });
  const second = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'PR dest', status: 'ready' } });
  const linked = await dispatch(db, owner, {
    action: 'linkPr', workspaceId, ticketId: first.ticketId,
    pr: { repo: 'Muscle-Crab/clingNote', number: 41, title: 'Move me' },
  });
  await dispatch(db, owner, {
    action: 'linkPr', workspaceId, ticketId: second.ticketId,
    pr: { repo: 'Muscle-Crab/clingNote', number: 41, title: 'Moved' },
  });
  const source = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: first.ticketId });
  if (!source.ticket || source.ticket.id !== first.ticketId) throw new Error('source ticketDetail failed after PR move');
  if (source.pr) throw new Error('source ticket still showed the moved PR');
  const sourceDoc = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${first.ticketId}`).get()).data();
  if (sourceDoc.currentPrId) throw new Error('source currentPrId was not cleared');
  const dest = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: second.ticketId });
  if (!dest.pr || dest.pr.id !== linked.prId) throw new Error('destination ticket missing moved PR');
});

await step('javascript PR urls and missing tickets are rejected', async () => {
  try {
    await dispatch(db, owner, {
      action: 'linkPr', workspaceId, ticketId: ticket.ticketId,
      pr: { repo: 'Muscle-Crab/clingNote', number: 14, url: 'javascript:alert(1)' },
    });
    throw new Error('expected BAD_PR_URL');
  } catch (e) {
    if (e.code !== 'BAD_PR_URL') throw e;
  }
  try {
    await dispatch(db, owner, {
      action: 'linkPr', workspaceId, ticketId: 'missing-ticket',
      pr: { repo: 'Muscle-Crab/clingNote', number: 15 },
    });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const orphan = await db.doc(`botWorkspaces/${workspaceId}/prs/Muscle-Crab_clingNote#15`).get();
  if (orphan.exists) throw new Error('missing ticket created a PR record');
});

await step('merge stays blocked until the reviewer approves, and owner approval is optional', async () => {
  const ws = (await db.doc(`botWorkspaces/${workspaceId}`).get()).data();
  if (!ws.settings || ws.settings.mergeApproval !== false) throw new Error('owner merge approval should default off');
  try {
    await github.requestMerge(db, { workspaceId, prId: globalThis.__pr });
    throw new Error('expected MERGE_BLOCKED');
  } catch (e) {
    if (e.code !== 'MERGE_BLOCKED') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).set({
    status: 'done', submittedByBotId: 'bot_crabby', reviewerBotId: 'bot_ad',
    reviewRound: 1, reviewApprovedRound: 1, reviewApprovedBy: 'bot_ad', reviewApprovedSha: null,
  }, { merge: true });
  const allowed = await github.requestMerge(db, { workspaceId, prId: globalThis.__pr });
  if (!allowed.allowed || allowed.merged) throw new Error('reviewer approval should allow merge without owner OK');
  await dispatch(db, owner, { action: 'setMergeApproval', workspaceId, mergeApproval: true });
  try {
    await github.requestMerge(db, { workspaceId, prId: globalThis.__pr });
    throw new Error('expected owner-ok-required');
  } catch (e) {
    if (e.code !== 'MERGE_BLOCKED') throw e;
  }
  await dispatch(db, owner, { action: 'approvePrMerge', workspaceId, prId: globalThis.__pr });
  const result = await github.requestMerge(db, { workspaceId, prId: globalThis.__pr });
  if (result.merged) throw new Error('must not merge');
  await dispatch(db, owner, { action: 'setMergeApproval', workspaceId, mergeApproval: false });
});

await step('sync without a stored token keeps the stored PR state', async () => {
  const botApi = require('../netlify/functions/lib/team/botApi.js');
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const before = (await db.doc(`botWorkspaces/${workspaceId}/prs/${globalThis.__pr}`).get()).data();
  if (before.state !== 'open') throw new Error('expected stored state open');
  const synced = await botApi.route(db, auth, {
    method: 'POST', path: '/prs/sync',
    body: { prId: globalThis.__pr, snapshot: { state: 'closed', reviewStatus: 'approved' } },
    headers: {},
  });
  if (synced.state !== 'open') throw new Error('bot snapshot changed PR state without a GitHub check');
  const after = (await db.doc(`botWorkspaces/${workspaceId}/prs/${globalThis.__pr}`).get()).data();
  if (after.state !== 'open') throw new Error('stored PR state was overwritten');
  globalThis.__botToken = issued.token;
});

await step('sync takes PR state from GitHub when the bot token is stored', async () => {
  await dispatch(db, owner, {
    action: 'saveGithubToken', workspaceId, botId: 'bot_crabby', token: 'ghp_test_token_value', repos: ['Muscle-Crab/clingNote'],
  });
  const synced = await github.syncPullRequest(db, {
    workspaceId, prId: globalThis.__pr, botId: 'bot_crabby', caller: { type: 'bot', id: 'bot_crabby' },
    snapshot: { state: 'open', reviewStatus: 'approved' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ state: 'closed', merged: false, additions: 4, deletions: 1 }) }),
  });
  if (synced.state !== 'closed') throw new Error('verified GitHub state was not stored');
  await db.doc(`botWorkspaces/${workspaceId}/prs/${globalThis.__pr}`).set({ state: 'open' }, { merge: true });
});

await step('GitHub token is stored server-side and not returned', async () => {
  const saved = await dispatch(db, owner, {
    action: 'saveGithubToken', workspaceId, botId: 'bot_crabby', token: 'ghp_test_token_value', repos: ['Muscle-Crab/clingNote'],
  });
  if (saved.token) throw new Error('token leaked');
  const stored = (await db.doc('botGithubTokens/bot_crabby').get()).data();
  if (!stored || stored.token) throw new Error('plaintext token stored');
  if (!stored.ciphertext || !stored.iv || !stored.tag) throw new Error('encrypted token missing');
  if (github.decryptToken(stored) !== 'ghp_test_token_value') throw new Error('token did not decrypt');
});

await step('prs:read cannot sync a pull request', async () => {
  const botApi = require('../netlify/functions/lib/team/botApi.js');
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  await db.doc(`botWorkspaces/${workspaceId}/members/bot_crabby`).set({ scopesCeiling: ['workspace:read', 'tickets:read', 'prs:read'] }, { merge: true });
  const readAuth = await botApi.authenticate(db, issued.token);
  try {
    await botApi.route(db, readAuth, { method: 'POST', path: '/prs/sync', body: { prId: globalThis.__pr, snapshot: { merged: true } }, headers: {} });
    throw new Error('expected SCOPE_DENIED');
  } catch (e) {
    if (e.code !== 'SCOPE_DENIED') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/members/bot_crabby`).set({ scopesCeiling: [] }, { merge: true });
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
