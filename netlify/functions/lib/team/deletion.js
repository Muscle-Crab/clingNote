// Remove Team records for a deleted account. Owner deletion archives the workspace
// and revokes bot keys. Member deletion only drops that person's membership.
const P = require('./paths');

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
      await db.doc(P.member(workspaceId, uid)).set({ status: 'disabled', updatedAt: new Date() }, { merge: true });
    }
    await db.doc(P.userWorkspace(uid, workspaceId)).delete();
  }
  await db.doc(`botUserWorkspaces/${uid}`).delete().catch(() => {});
}

async function archiveOwnedWorkspace(db, workspaceId, uid) {
  const now = new Date();
  await db.doc(P.workspace(workspaceId)).set({ status: 'archived', updatedAt: now }, { merge: true });
  const members = await db.collection(P.members(workspaceId)).get();
  for (const m of members.docs) {
    const data = m.data();
    if (data.type === 'bot' && data.ownerUid === uid) {
      await db.doc(P.member(workspaceId, m.id)).set({ status: 'disabled', updatedAt: now }, { merge: true });
    }
    if (data.type === 'human' && data.uid && data.uid !== uid) {
      await db.doc(P.userWorkspace(data.uid, workspaceId)).delete().catch(() => {});
    }
  }
  const keys = await db.collection(P.COL.apiKeys).where('workspaceId', '==', workspaceId).get();
  for (const k of keys.docs) {
    await k.ref.set({ revoked: true, revokedAt: now }, { merge: true });
  }
  const attachments = require('./attachments');
  await attachments.deleteWorkspaceAttachments(workspaceId);
}

module.exports = { deleteTeamRecords, archiveOwnedWorkspace };
