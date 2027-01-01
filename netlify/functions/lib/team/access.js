const P = require('./paths');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

const HUMAN_WRITE = new Set(['owner', 'admin', 'member']);
const HUMAN_ADMIN = new Set(['owner', 'admin']);

async function loadHuman(db, workspaceId, uid) {
  const snap = await db.doc(P.member(workspaceId, uid)).get();
  if (!snap.exists || snap.data().type !== 'human' || snap.data().status !== 'active') {
    throw err(403, 'NOT_MEMBER', 'Not a Team member');
  }
  return { id: snap.id, ...snap.data() };
}

async function listUserWorkspaces(db, uid) {
  const snap = await db.collection(`botUserWorkspaces/${uid}/workspaces`).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

function canWrite(member) { return HUMAN_WRITE.has(member.role); }
function canAdmin(member) { return HUMAN_ADMIN.has(member.role); }

function requireWrite(member) {
  if (!canWrite(member)) throw err(403, 'FORBIDDEN', 'Viewers cannot change Team work');
}
function requireAdmin(member) {
  if (!canAdmin(member)) throw err(403, 'FORBIDDEN', 'Only the owner or an admin can do that');
}

module.exports = { loadHuman, listUserWorkspaces, canWrite, canAdmin, requireWrite, requireAdmin, HUMAN_WRITE, HUMAN_ADMIN };
