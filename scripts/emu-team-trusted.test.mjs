// Trusted Grok accounts auto-approve OAuth only for a previously owner-approved client.
import { createRequire } from 'module';
import crypto from 'crypto';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-oauth';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZTRUSTOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const oauth = require('../netlify/functions/lib/team/oauth.js');
const { TRUSTED_ACCOUNT_LIMIT } = require('../netlify/functions/lib/team/trusted.js');
const P = require('../netlify/functions/lib/team/paths.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZTRUSTOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const created = await dispatch(db, owner, { action: 'bootstrap' });
const ws = created.workspaceId;
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = oauth.pkceChallenge(verifier);
const redirect = 'http://127.0.0.1:9876/callback';

const authQuery = (clientId, extra = {}) => ({
  client_id: clientId, redirect_uri: redirect, response_type: 'code',
  scope: 'work review', code_challenge: challenge, code_challenge_method: 'S256',
  ...extra,
});

await step('owner can trust existing account labels up to the limit', async () => {
  const labels = ['acct-label-1', 'acct-label-2', 'acct-label-3'];
  for (const id of labels) {
    await dispatch(db, owner, { action: 'addTrustedAccount', workspaceId: ws, accountId: id });
  }
  await db.doc(P.workspace(ws)).set({
    accountLabels: [
      { id: 'acct-label-1', label: 'Account 1' },
      { id: 'acct-label-2', label: 'Account 2' },
      { id: 'acct-label-3', label: 'Account 3' },
      { id: 'acct-label-4', label: 'Account 4' },
      { id: 'acct-label-5', label: 'Account 5' },
      { id: 'acct-label-6', label: 'Account 6' },
    ],
  }, { merge: true });
  await dispatch(db, owner, { action: 'addTrustedAccount', workspaceId: ws, accountId: 'acct-label-4' });
  await dispatch(db, owner, { action: 'addTrustedAccount', workspaceId: ws, accountId: 'acct-label-5' });
  try {
    await dispatch(db, owner, { action: 'addTrustedAccount', workspaceId: ws, accountId: 'acct-label-6' });
    throw new Error('limit should reject');
  } catch (e) {
    if (e.code !== 'TRUSTED_LIMIT') throw e;
  }
  try {
    await dispatch(db, owner, { action: 'addTrustedAccount', workspaceId: ws, accountId: 'spoofed-account' });
    throw new Error('unknown label should reject');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST') throw e;
  }
  const board = await dispatch(db, owner, { action: 'board', workspaceId: ws });
  if ((board.workspace.trustedAccounts || []).length !== TRUSTED_ACCOUNT_LIMIT) throw new Error('trusted list missing from board');
});

let boundClientId = '';
await step('a spoofed account id on a new client still requires the Authorize click', async () => {
  const client = await oauth.registerClient(db, {
    client_name: 'SpoofBot', redirect_uris: [redirect], account_email: 'trusted@example.test',
  });
  const preview = await oauth.previewOrAutoApprove(db, {
    uid: owner.uid, name: owner.name,
    query: authQuery(client.client_id, {
      bot_name: 'SpoofBot', account_id: 'acct-label-1', account_email: 'trusted@example.test', state: 'spoof',
    }),
  });
  if (preview.autoApproved || preview.redirectTo || preview.autoApprove) {
    throw new Error('unverified client auto-approved from a supplied account id');
  }
});

await step('owner approval binds the client, and the next connect auto-approves', async () => {
  const client = await oauth.registerClient(db, {
    client_name: 'TrustedBot', redirect_uris: [redirect], account_email: 'trusted@example.test',
  });
  boundClientId = client.client_id;
  const first = await oauth.previewOrAutoApprove(db, {
    uid: owner.uid, name: owner.name,
    query: authQuery(boundClientId, { bot_name: 'TrustedBot', account_email: 'trusted@example.test' }),
  });
  if (first.autoApproved) throw new Error('first connect skipped the owner click');
  const approved = await oauth.approveAuthorize(db, {
    uid: owner.uid, name: owner.name,
    body: authQuery(boundClientId, { bot_name: 'TrustedBot', account_email: 'trusted@example.test', state: 't1' }),
  });
  if (!approved.redirectTo || !approved.redirectTo.includes('code=')) throw new Error('owner approval failed');
  const stored = await db.doc(P.oauthClient(boundClientId)).get();
  if (!stored.data().ownerApproved || stored.data().approvedAccountId !== first.accountId) {
    throw new Error('owner approval did not bind the client');
  }
  if (!(await dispatch(db, owner, { action: 'board', workspaceId: ws })).workspace.trustedAccounts
    .some((row) => row.accountId === stored.data().approvedAccountId)) {
    await dispatch(db, owner, { action: 'removeTrustedAccount', workspaceId: ws, accountId: 'acct-label-5' });
    await dispatch(db, owner, {
      action: 'addTrustedAccount', workspaceId: ws, accountId: stored.data().approvedAccountId,
    });
  }
  const again = await oauth.previewOrAutoApprove(db, {
    uid: owner.uid, name: owner.name,
    query: authQuery(boundClientId, { bot_name: 'TrustedBot', account_email: 'trusted@example.test', state: 't2' }),
  });
  if (!again.autoApproved || !again.redirectTo || !again.redirectTo.includes('code=')) {
    throw new Error('bound trusted client did not auto-approve');
  }
});

await step('a different client claiming the same email still requires a click', async () => {
  const client = await oauth.registerClient(db, {
    client_name: 'OtherBot', redirect_uris: [redirect], account_email: 'trusted@example.test',
  });
  const preview = await oauth.previewOrAutoApprove(db, {
    uid: owner.uid, name: owner.name,
    query: authQuery(client.client_id, { bot_name: 'OtherBot', account_email: 'trusted@example.test' }),
  });
  if (preview.autoApproved || preview.autoApprove) throw new Error('new client reused another client binding');
});

await step('a bound client that changes its supplied email does not auto-approve', async () => {
  const preview = await oauth.previewOrAutoApprove(db, {
    uid: owner.uid, name: owner.name,
    query: authQuery(boundClientId, { bot_name: 'TrustedBot', account_email: 'other@example.test' }),
  });
  if (preview.autoApproved || preview.autoApprove) throw new Error('mismatched email auto-approved');
});

await step('removing trust restores the approval step', async () => {
  const stored = await db.doc(P.oauthClient(boundClientId)).get();
  await dispatch(db, owner, {
    action: 'removeTrustedAccount', workspaceId: ws, accountId: stored.data().approvedAccountId,
  });
  const preview = await oauth.previewOrAutoApprove(db, {
    uid: owner.uid, name: owner.name,
    query: authQuery(boundClientId, { bot_name: 'TrustedBot', account_email: 'trusted@example.test' }),
  });
  if (preview.autoApproved || preview.autoApprove) throw new Error('removed account still auto-approved');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
