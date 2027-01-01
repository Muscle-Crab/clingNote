// Recover stalled bots and flag important tickets that sit unclaimed.
const P = require('./paths');
const claims = require('./claims');
const { DEFAULTS } = require('./defaults');
const { toMs } = require('./tokens');
const { outboxRecord } = require('./outbox');
const { isPersonalTicket } = require('./access');
const { rolloverMustDos } = require('./taskLock');

async function sweepWorkspace(db, workspaceId, nowMs = Date.now()) {
  const expired = await claims.sweepExpired(db, { workspaceId, nowMs });
  const review = require('./review');
  await review.sweepReviewLeases(db, { workspaceId, nowMs });
  const wsSnap = await db.doc(P.workspace(workspaceId)).get();
  if (!wsSnap.exists || wsSnap.data().status !== 'active') return { expired, unclaimed: [] };
  const ws = wsSnap.data();
  const waitMs = ((ws.settings && ws.settings.urgentUnclaimedMinutes) || DEFAULTS.urgentUnclaimedMinutes) * 60000;
  const tickets = await db.collection(P.tickets(workspaceId)).where('status', '==', 'ready').get();
  const unclaimed = [];
  for (const doc of tickets.docs) {
    const t = doc.data();
    if (!t.important || t.blocked || t.assigneeBotId || isPersonalTicket(t)) continue;
    const created = toMs(t.createdAt) || nowMs;
    if (nowMs - created < waitMs) continue;
    const eventId = `${workspaceId}_${doc.id}_unclaimed`;
    const existing = await db.doc(P.outbox(eventId)).get();
    if (existing.exists) continue;
    const record = outboxRecord({
      eventId, workspaceId, type: 'urgent.unclaimed', recipientUid: ws.ownerUid, ticketId: doc.id,
      title: 'Important ticket unclaimed',
      body: `${t.key || doc.id} is still waiting for Crabby`,
      payload: { important: true }, nowMs,
      notificationSettings: ws.notificationSettings || (ws.settings && ws.settings.notifications),
    });
    await db.doc(P.outbox(eventId)).set(record);
    unclaimed.push(doc.id);
  }
  const rolled = await rolloverMustDos(db, workspaceId, nowMs);
  return { expired, unclaimed, rolled };
}

async function sweepAll(db, nowMs = Date.now()) {
  const snap = await db.collection(P.COL.workspaces).get();
  const out = [];
  for (const doc of snap.docs) out.push({ workspaceId: doc.id, ...(await sweepWorkspace(db, doc.id, nowMs)) });
  return out;
}

module.exports = { sweepWorkspace, sweepAll };
