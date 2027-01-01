// Owner Grok-account labels. Raw emails and identifiers are hashed and never
// returned on the Team board. Balancing uses the stable accountId for a label.
const crypto = require('crypto');
const P = require('./paths');
const { loadHuman } = require('./access');
const { writeAudit } = require('./audit');

const DEFAULT_LABELS = [
  { id: 'acct-label-1', label: 'Account 1' },
  { id: 'acct-label-2', label: 'Account 2' },
  { id: 'acct-label-3', label: 'Account 3' },
];

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);

function normalizeIdentifier(value) {
  return clip(value, 160).toLowerCase();
}

function hashIdentifier(value) {
  const normalized = normalizeIdentifier(value);
  if (!normalized) return '';
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function identifierFrom(input = {}) {
  return normalizeIdentifier(input.account_email || input.accountEmail || input.account_id || input.accountId || '');
}

function labelsOf(ws) {
  const raw = (ws && Array.isArray(ws.accountLabels) && ws.accountLabels.length) ? ws.accountLabels : DEFAULT_LABELS;
  return raw
    .map((row, i) => ({
      id: clip(row.id, 40) || `acct-label-${i + 1}`,
      label: clip(row.label, 40) || `Account ${i + 1}`,
    }))
    .filter((row) => row.id && row.label);
}

function publicLabels(ws) {
  return labelsOf(ws).map((row) => ({ id: row.id, label: row.label }));
}

function labelForAccountId(ws, accountId) {
  const found = labelsOf(ws).find((row) => row.id === accountId);
  return found ? found.label : '';
}

function identityDoc(workspaceId, hash) {
  return `botAccountIdentities/${workspaceId}_${hash}`;
}

async function ensureLabels(db, workspaceId, nowMs = Date.now()) {
  const ref = db.doc(P.workspace(workspaceId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const labels = labelsOf(snap.data());
  if (!Array.isArray(snap.data().accountLabels) || !snap.data().accountLabels.length) {
    await ref.set({ accountLabels: labels, updatedAt: new Date(nowMs) }, { merge: true });
  }
  return labels;
}

async function nextLabel(db, workspaceId, labels, nowMs) {
  const used = new Set();
  const members = await db.collection(P.members(workspaceId)).get();
  members.docs.forEach((d) => {
    if (d.data().type === 'bot' && d.data().accountId) used.add(d.data().accountId);
  });
  const free = labels.find((row) => !used.has(row.id));
  if (free) return free;
  const n = labels.length + 1;
  const created = { id: `acct-label-${n}`, label: `Account ${n}` };
  const next = [...labels, created];
  await db.doc(P.workspace(workspaceId)).set({ accountLabels: next, updatedAt: new Date(nowMs) }, { merge: true });
  return created;
}

async function resolveHash(db, { workspaceId, hash, nowMs = Date.now() }) {
  if (!hash) return null;
  const labels = await ensureLabels(db, workspaceId, nowMs);
  const ref = db.doc(identityDoc(workspaceId, hash));
  const snap = await ref.get();
  if (snap.exists && snap.data().accountId) {
    const current = labels.find((row) => row.id === snap.data().accountId) || { id: snap.data().accountId, label: snap.data().label || snap.data().accountId };
    return { hash, accountId: current.id, accountLabel: current.label, created: false };
  }
  const assigned = await nextLabel(db, workspaceId, labels, nowMs);
  await ref.set({
    workspaceId, hash, accountId: assigned.id, label: assigned.label,
    createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
  });
  return { hash, accountId: assigned.id, accountLabel: assigned.label, created: true };
}

async function resolveIdentifier(db, { workspaceId, identifier, nowMs = Date.now() }) {
  const hash = hashIdentifier(identifier);
  if (!hash) return null;
  return resolveHash(db, { workspaceId, hash, nowMs });
}

async function resolvePickedLabel(db, { workspaceId, accountId, accountLabel, nowMs = Date.now() }) {
  const labels = await ensureLabels(db, workspaceId, nowMs);
  const wantId = clip(accountId, 40);
  const wantLabel = clip(accountLabel, 40).toLowerCase();
  const found = labels.find((row) => row.id === wantId || row.label.toLowerCase() === wantLabel);
  if (!found) throw err(400, 'BAD_REQUEST', 'Pick an account label');
  return { hash: '', accountId: found.id, accountLabel: found.label, created: false };
}

async function rememberClientAccount(db, clientId, account, nowMs = Date.now(), workspaceId) {
  if (!clientId || !account || !account.accountId) return;
  await db.doc(P.oauthClient(clientId)).set({
    accountId: account.accountId,
    accountLabel: account.accountLabel,
    accountHash: account.hash || null,
    ownerApproved: true,
    approvedWorkspaceId: workspaceId || null,
    approvedAccountId: account.accountId,
    approvedAt: new Date(nowMs),
    updatedAt: new Date(nowMs),
  }, { merge: true });
}

async function resolveConnectAccount(db, { workspaceId, client, input, nowMs = Date.now() }) {
  const identifier = identifierFrom(input);
  if (identifier) return resolveIdentifier(db, { workspaceId, identifier, nowMs });
  if (client && client.accountHash) return resolveHash(db, { workspaceId, hash: client.accountHash, nowMs });
  if (client && client.accountId) {
    const labels = await ensureLabels(db, workspaceId, nowMs);
    const found = labels.find((row) => row.id === client.accountId);
    if (found) return { hash: client.accountHash || '', accountId: found.id, accountLabel: found.label, created: false };
  }
  if (input && (input.account_label || input.accountLabel || input.picked_account_id)) {
    return resolvePickedLabel(db, {
      workspaceId,
      accountId: input.picked_account_id || input.account_label_id,
      accountLabel: input.account_label || input.accountLabel,
      nowMs,
    });
  }
  return null;
}

async function moveBotAccount(db, { workspaceId, botId, accountId, accountLabel, nowMs = Date.now() }) {
  const memberRef = db.doc(P.member(workspaceId, botId));
  const statusRef = db.doc(P.botStatus(workspaceId, botId));
  const [member, status] = await Promise.all([memberRef.get(), statusRef.get()]);
  if (!member.exists) return;
  const prev = member.data().accountId;
  await memberRef.set({ accountId, accountLabel, updatedAt: new Date(nowMs) }, { merge: true });
  if (status.exists) await statusRef.set({ accountId, updatedAt: new Date(nowMs) }, { merge: true });
  if (!prev || prev === accountId) {
    const poolRef = db.doc(P.pool(workspaceId, accountId));
    const pool = await poolRef.get();
    if (!pool.exists) {
      await poolRef.set({
        workspaceId, accountId, activeCount: 0, idleBotCount: 1, idleBotIds: [botId], paused: false,
        dailyBudget: null, usageToday: 0, usageDay: null, health: 'ok', lastCheckInAt: new Date(nowMs),
        updatedAt: new Date(nowMs), version: 1,
      });
    }
    return;
  }
  const oldRef = db.doc(P.pool(workspaceId, prev));
  const newRef = db.doc(P.pool(workspaceId, accountId));
  const [oldPool, newPool] = await Promise.all([oldRef.get(), newRef.get()]);
  if (oldPool.exists) {
    const idle = (oldPool.data().idleBotIds || []).filter((id) => id !== botId);
    await oldRef.set({ idleBotIds: idle, idleBotCount: idle.length, updatedAt: new Date(nowMs) }, { merge: true });
  }
  if (!newPool.exists) {
    await newRef.set({
      workspaceId, accountId, activeCount: 0, idleBotCount: 1, idleBotIds: [botId], paused: false,
      dailyBudget: null, usageToday: 0, usageDay: null, health: 'ok', lastCheckInAt: new Date(nowMs),
      updatedAt: new Date(nowMs), version: 1,
    });
  } else {
    const idle = new Set(newPool.data().idleBotIds || []);
    idle.add(botId);
    await newRef.set({ idleBotIds: [...idle], idleBotCount: idle.size, updatedAt: new Date(nowMs) }, { merge: true });
  }
}

async function renameAccountLabel(db, { workspaceId, uid, name, accountId, label, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can rename account labels');
  const nextLabel = clip(label, 40);
  if (!nextLabel) throw err(400, 'BAD_REQUEST', 'Label required');
  const labels = await ensureLabels(db, workspaceId, nowMs);
  const next = labels.map((row) => (row.id === accountId ? { ...row, label: nextLabel } : row));
  if (!next.some((row) => row.id === accountId)) throw err(404, 'NOT_FOUND', 'Account label not found');
  await db.doc(P.workspace(workspaceId)).set({ accountLabels: next, updatedAt: new Date(nowMs) }, { merge: true });
  const members = await db.collection(P.members(workspaceId)).get();
  for (const doc of members.docs) {
    if (doc.data().type === 'bot' && doc.data().accountId === accountId) {
      await doc.ref.set({ accountLabel: nextLabel, updatedAt: new Date(nowMs) }, { merge: true });
    }
  }
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'account.rename', detail: { accountId, label: nextLabel }, nowMs,
  });
  return { accountLabels: next };
}

function publicMember(member) {
  if (!member || member.type !== 'bot') return member;
  const { accountHash, accountEmail, email, ...rest } = member;
  return rest;
}

module.exports = {
  DEFAULT_LABELS, hashIdentifier, identifierFrom, labelsOf, publicLabels, labelForAccountId,
  ensureLabels, resolveIdentifier, resolveHash, resolveConnectAccount, rememberClientAccount,
  moveBotAccount, renameAccountLabel, publicMember,
};
