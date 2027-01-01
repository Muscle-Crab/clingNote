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
  await deleteWorkspaceAttachments(db, workspaceId);
  await deleteOauthRecords(db, workspaceId);
  await deleteWorkspaceQuery(db, 'botWakeJobs', workspaceId);
  await deleteAccountIdentities(db, workspaceId);
  await deleteBotSecrets(db, workspaceId);
  await deleteWorkspaceQuery(db, 'botRateLimits', workspaceId);
  await deleteLaterCollections(db, workspaceId);
}

async function deleteOauthRecords(db, workspaceId) {
  const codes = await db.collection('botOauthCodes').where('workspaceId', '==', workspaceId).get();
  const clientIds = new Set();
  for (const doc of codes.docs) {
    if (doc.data().clientId) clientIds.add(doc.data().clientId);
    await doc.ref.delete();
  }
  const clients = await db.collection('botOauthClients').where('workspaceId', '==', workspaceId).get();
  const approved = await db.collection('botOauthClients').where('approvedWorkspaceId', '==', workspaceId).get();
  for (const doc of [...clients.docs, ...approved.docs]) {
    clientIds.add(doc.id);
    await doc.ref.delete();
  }
  for (const clientId of clientIds) {
    const stillUsed = await db.collection('botOauthCodes').where('clientId', '==', clientId).limit(1).get();
    if (stillUsed.empty) await db.doc(`botOauthClients/${clientId}`).delete().catch(() => {});
  }
}

async function deleteAccountIdentities(db, workspaceId) {
  const snap = await db.collection('botAccountIdentities').get();
  for (const doc of snap.docs) {
    if (doc.id.startsWith(`${workspaceId}_`) || doc.data().workspaceId === workspaceId) await doc.ref.delete();
  }
}

async function deleteBotSecrets(db, workspaceId) {
  const members = await db.collection(P.members(workspaceId)).get();
  for (const member of members.docs) {
    if (member.data().type !== 'bot') continue;
    await db.doc(`botWebhookSecrets/${member.id}`).delete().catch(() => {});
  }
}

async function deleteLaterCollections(db, workspaceId) {
  const members = await db.collection(P.members(workspaceId)).get();
  for (const member of members.docs) {
    if (member.data().type !== 'bot') continue;
    const events = await db.collection(`botInbox/${member.id}/events`).get();
    for (const event of events.docs) {
      if (!event.data().workspaceId || event.data().workspaceId === workspaceId) await event.ref.delete();
    }
  }
  const tickets = await db.collection(P.tickets(workspaceId)).get();
  for (const ticket of tickets.docs) {
    const checkpoints = await db.collection(`${P.ticket(workspaceId, ticket.id)}/checkpoints`).get();
    for (const row of checkpoints.docs) await row.ref.delete();
  }
  const projects = await db.collection(P.projects(workspaceId)).get();
  for (const project of projects.docs) {
    const decisions = await db.collection(`${P.project(workspaceId, project.id)}/decisions`).get();
    for (const row of decisions.docs) await row.ref.delete();
  }
}

async function deleteWorkspaceQuery(db, collection, workspaceId) {
  const snap = await db.collection(collection).where('workspaceId', '==', workspaceId).get();
  for (const doc of snap.docs) await doc.ref.delete();
}

async function deleteWorkspaceAttachments(db, workspaceId) {
  const tickets = await db.collection(P.tickets(workspaceId)).get();
  for (const ticket of tickets.docs) {
    const files = await db.collection(`${P.ticket(workspaceId, ticket.id)}/attachments`).get();
    for (const file of files.docs) await file.ref.delete();
  }
  try {
    const { getAdmin } = require('../firebaseAdmin');
    const bucket = getAdmin().storage().bucket(process.env.FIREBASE_STORAGE_BUCKET || undefined);
    await bucket.deleteFiles({ prefix: `teamPrivate/${workspaceId}/` });
  } catch (e) {
    // Storage may be unavailable in emulator-only runs. Firestore attachment rows are already gone.
  }
}

module.exports = { deleteTeamRecords, archiveOwnedWorkspace };
