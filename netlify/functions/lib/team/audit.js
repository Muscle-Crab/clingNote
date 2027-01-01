const P = require('./paths');

async function writeAudit(db, { workspaceId, actorType, actorId, actorName, action, ticketId = null, detail = {}, nowMs = Date.now() }) {
  if (!Number.isFinite(nowMs)) nowMs = Date.now();
  const ref = db.collection(P.auditCol(workspaceId)).doc();
  await ref.set({
    actorType, actorId, actorName: actorName || actorId, action, ticketId,
    detail, createdAt: new Date(nowMs),
  });
  return ref.id;
}

module.exports = { writeAudit };
