// Owner-managed Grok accounts that skip the OAuth approval click.
// Auto-approve uses the client binding stored at a previous owner approval.
// A bot-supplied account_id or account_email is never enough on its own.
const P = require('./paths');
const { loadHuman } = require('./access');
const { writeAudit } = require('./audit');
const accounts = require('./accounts');

const TRUSTED_ACCOUNT_LIMIT = 5;
const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clipAccount = (value) => String(value || '').trim().slice(0, 40);

function trustedList(ws) {
  const raw = (ws && ws.trustedAccounts) || [];
  return raw.map((row) => (typeof row === 'string' ? { accountId: row } : row))
    .filter((row) => row && clipAccount(row.accountId))
    .map((row) => ({ accountId: clipAccount(row.accountId) }));
}

function boundAccountId(client) {
  if (!client || client.ownerApproved !== true) return '';
  return clipAccount(client.approvedAccountId || '');
}

async function isTrustedAccount(db, workspaceId, client, input = {}) {
  const accountId = boundAccountId(client);
  if (!accountId || client.approvedWorkspaceId !== workspaceId) return false;
  const supplied = accounts.identifierFrom(input);
  if (supplied) {
    const suppliedHash = accounts.hashIdentifier(supplied);
    if (!client.accountHash || suppliedHash !== client.accountHash) return false;
  }
  const snap = await db.doc(P.workspace(workspaceId)).get();
  if (!snap.exists) return false;
  return trustedList(snap.data()).some((row) => row.accountId === accountId);
}

async function requireOwner(db, workspaceId, uid) {
  const member = await loadHuman(db, workspaceId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can change trusted accounts');
  return member;
}

async function addTrustedAccount(db, { workspaceId, uid, name, accountId, nowMs = Date.now() }) {
  const member = await requireOwner(db, workspaceId, uid);
  const id = clipAccount(accountId);
  if (!id) throw err(400, 'BAD_REQUEST', 'accountId required');
  const ref = db.doc(P.workspace(workspaceId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const labels = accounts.publicLabels(snap.data());
  if (!labels.some((row) => row.id === id)) {
    throw err(400, 'BAD_REQUEST', 'Trust an account label that already exists');
  }
  const current = trustedList(snap.data());
  if (current.some((row) => row.accountId === id)) return { trustedAccounts: current, limit: TRUSTED_ACCOUNT_LIMIT };
  if (current.length >= TRUSTED_ACCOUNT_LIMIT) {
    throw err(409, 'TRUSTED_LIMIT', `At most ${TRUSTED_ACCOUNT_LIMIT} trusted Grok accounts`);
  }
  const next = [...current, { accountId: id }];
  await ref.set({ trustedAccounts: next, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'oauth.trusted_add', detail: { accountId: id }, nowMs,
  });
  return { trustedAccounts: next, limit: TRUSTED_ACCOUNT_LIMIT };
}

async function removeTrustedAccount(db, { workspaceId, uid, name, accountId, nowMs = Date.now() }) {
  const member = await requireOwner(db, workspaceId, uid);
  const id = clipAccount(accountId);
  const ref = db.doc(P.workspace(workspaceId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const next = trustedList(snap.data()).filter((row) => row.accountId !== id);
  await ref.set({ trustedAccounts: next, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'oauth.trusted_remove', detail: { accountId: id }, nowMs,
  });
  return { trustedAccounts: next, limit: TRUSTED_ACCOUNT_LIMIT };
}

module.exports = {
  TRUSTED_ACCOUNT_LIMIT, trustedList, boundAccountId, isTrustedAccount, addTrustedAccount, removeTrustedAccount,
};
