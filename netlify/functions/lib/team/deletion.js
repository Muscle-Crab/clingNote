// Remove or anonymize Team records for a deleted account.
// Owner deletion archives the workspace, releases claims, revokes keys, and
// anonymizes membership and activity. Member deletion only clears that person.
const P = require('./paths');
const claims = require('./claims');

const DELETED = 'Deleted user';

async function deleteTeamRecords(db, uid) {
  const refs = await db.collection(`botUserWorkspaces/${uid}/workspaces`).get();
  for (const doc of refs.docs) {
    const workspaceId = doc.id;
    const wsSnap = await db.doc(P.workspace(workspaceId)).get();
    const memberSnap = await db.doc(P.member(workspaceId, uid)).get();
    const role = memberSnap.exists ? memberSnap.data().role : doc.data().role;
    if (wsSnap.exists && (wsSnap.data().ownerUid === uid || role === 'owner')) {
      await archiveOwnedWorkspace(db, workspaceId, uid);
    } else if (memberSnap.exists) {
      await anonymizeMember(db, workspaceId, uid);
      await anonymizeActivity(db, workspaceId, uid);
      await clearHumanAssignments(db, workspaceId, uid);
    }
    await db.doc(P.userWorkspace(uid, workspaceId)).delete();
  }
  await db.doc(`botUserWorkspaces/${uid}`).delete().catch(() => {});
}

async function anonymizeMember(db, workspaceId, uid) {
  const ref = db.doc(P.member(workspaceId, uid));
  const snap = await ref.get();
  if (!snap.exists) return;
  await ref.set({
    status: 'disabled',
    displayName: DELETED,
    verifiedName: DELETED,
    email: null,
    uid: null,
    updatedAt: new Date(),
  }, { merge: true });
}

async function anonymizeActivity(db, workspaceId, uid) {
  const snap = await db.collection(P.auditCol(workspaceId)).get();
  for (const doc of snap.docs) {
    const row = doc.data();
    if (row.actorId !== uid) continue;
    await doc.ref.set({ actorId: 'deleted', actorName: DELETED }, { merge: true });
  }
}

async function clearHumanAssignments(db, workspaceId, uid) {
  const tickets = await db.collection(P.tickets(workspaceId)).get();
  for (const doc of tickets.docs) {
    const ticket = doc.data();
    const patch = {};
    if (ticket.assigneeHumanUid === uid) patch.assigneeHumanUid = null;
    if (ticket.reporterId === uid) patch.reporterName = DELETED;
    if (Object.keys(patch).length) await doc.ref.set({ ...patch, updatedAt: new Date() }, { merge: true });
  }
}

async function releaseWorkspaceClaims(db, workspaceId) {
  const bots = await db.collection(P.botStatusCol(workspaceId)).get();
  for (const bot of bots.docs) {
    try {
      await claims.forceRelease(db, { workspaceId, botId: bot.id, reason: 'owner account deleted' });
    } catch (e) {
      if (e.code !== 'BOT_NOT_FOUND') throw e;
    }
  }
  const leases = await db.collection(P.leases(workspaceId)).get();
  for (const lease of leases.docs) {
    await db.doc(P.leaseSecret(lease.id)).delete().catch(() => {});
    await lease.ref.set({ status: 'released', fencingToken: null, updatedAt: new Date() }, { merge: true });
  }
  const secrets = await db.collection('botWorkSecrets').get();
  for (const secret of secrets.docs) {
    if (secret.id.startsWith(`${workspaceId}_`)) await secret.ref.delete().catch(() => {});
  }
}

async function archiveOwnedWorkspace(db, workspaceId, uid) {
  const now = new Date();
  await releaseWorkspaceClaims(db, workspaceId);
  await db.doc(P.workspace(workspaceId)).set({
    status: 'archived', ownerUid: null, ownerName: DELETED, updatedAt: now,
  }, { merge: true });
  const members = await db.collection(P.members(workspaceId)).get();
  for (const m of members.docs) {
    const data = m.data();
    if (data.type === 'bot' && data.ownerUid === uid) {
      await db.doc(P.member(workspaceId, m.id)).set({
        status: 'disabled', ownerUid: null, updatedAt: now,
      }, { merge: true });
    }
    if (data.type === 'human' && (data.uid === uid || m.id === uid)) {
      await anonymizeMember(db, workspaceId, m.id);
    }
    if (data.type === 'human' && data.uid && data.uid !== uid) {
      await db.doc(P.userWorkspace(data.uid, workspaceId)).delete().catch(() => {});
    }
  }
  const keys = await db.collection(P.COL.apiKeys).where('workspaceId', '==', workspaceId).get();
  for (const k of keys.docs) {
    await k.ref.delete();
  }
  await anonymizeActivity(db, workspaceId, uid);
  await clearHumanAssignments(db, workspaceId, uid);
  const outbox = await db.collection(P.COL.outbox).where('workspaceId', '==', workspaceId).get();
  for (const row of outbox.docs) {
    if (row.data().recipientUid === uid) {
      await row.ref.set({ recipientUid: null, status: 'cancelled', updatedAt: now }, { merge: true });
    }
  }
  const attachments = require('./attachments');
  await attachments.deleteWorkspaceAttachments(workspaceId);
}

module.exports = { deleteTeamRecords, archiveOwnedWorkspace };
