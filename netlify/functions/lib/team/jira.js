// Remaining v1 Jira actions: roles, live reassignment, child links, rank, dashboard.
const P = require('./paths');
const claims = require('./claims');
const { writeAudit } = require('./audit');
const { loadHuman, requireAdmin, requireWrite, canAccessTicket, loadAccessibleTicket } = require('./access');
const { DEFAULTS } = require('./defaults');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const HUMAN_ROLES = new Set(['owner', 'admin', 'member', 'viewer']);

async function setMemberRole(db, { workspaceId, uid, name, memberId, role, nowMs = Date.now() }) {
  const actor = await loadHuman(db, workspaceId, uid);
  if (actor.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can change roles');
  if (!HUMAN_ROLES.has(role) || role === 'owner') throw err(400, 'BAD_REQUEST', 'Role must be admin, member, or viewer');
  const ref = db.doc(P.member(workspaceId, memberId));
  const snap = await ref.get();
  if (!snap.exists || snap.data().type !== 'human') throw err(404, 'NOT_FOUND', 'Member not found');
  if (snap.data().role === 'owner') throw err(403, 'FORBIDDEN', 'The owner role cannot be changed');
  await ref.set({ role, updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.userWorkspace(memberId, workspaceId)).set({ role, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || actor.displayName, action: 'member.role', detail: { memberId, role }, nowMs });
  return { ok: true, memberId, role };
}

async function reassignLive(db, { workspaceId, uid, name, ticketId, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'human', id: uid });
  const result = await claims.reassignLiveTicket(db, {
    workspaceId, ticketId, botId, assignedBy: uid, nowMs,
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.reassign', ticketId, detail: { botId }, nowMs });
  return result;
}

async function rankTicket(db, { workspaceId, uid, name, ticketId, rank, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const snap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'human', id: uid });
  const next = Number(rank);
  if (!Number.isFinite(next)) throw err(400, 'BAD_REQUEST', 'rank must be a number');
  await snap.ref.set({ rank: next, updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1 }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.rank', ticketId, detail: { rank: next }, nowMs });
  return { ok: true, rank: next };
}

async function linkChild(db, workspaceId, parentId, childId, caller) {
  if (!parentId) return;
  const parent = await db.doc(P.ticket(workspaceId, parentId)).get();
  if (!parent.exists) throw err(404, 'NOT_FOUND', 'Parent ticket not found');
  if (!canAccessTicket(caller, parent.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
  const child = await db.doc(P.ticket(workspaceId, childId)).get();
  if (child.exists && (child.data().labels || []).includes('personal') && !(parent.data().labels || []).includes('personal')) return;
  const childIds = [...new Set([...(parent.data().childIds || []), childId])];
  await parent.ref.set({ childIds, updatedAt: new Date() }, { merge: true });
}

async function unlinkChildFromParent(db, workspaceId, parentId, childId) {
  if (!parentId || !childId) return;
  const parent = await db.doc(P.ticket(workspaceId, parentId)).get();
  if (!parent.exists) return;
  const childIds = (parent.data().childIds || []).filter((id) => id !== childId);
  await parent.ref.set({ childIds, updatedAt: new Date() }, { merge: true });
}

async function ownerDashboard(db, { workspaceId, uid }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const [tickets, bots, ws] = await Promise.all([
    db.collection(P.tickets(workspaceId)).get(),
    db.collection(P.botStatusCol(workspaceId)).get(),
    db.doc(P.workspace(workspaceId)).get(),
  ]);
  const rows = tickets.docs.map((d) => d.data()).filter((t) => !(t.labels || []).includes('personal') && canAccessTicket({ type: 'human', id: uid }, t));
  return {
    open: rows.filter((t) => t.status !== 'done').length,
    review: rows.filter((t) => t.status === 'in_review').length,
    blocked: rows.filter((t) => t.blocked).length,
    working: bots.docs.filter((d) => d.data().activeTicketId).length,
    reviewCap: (ws.exists && (ws.data().reviewWipLimit || DEFAULTS.reviewWipLimit)) || DEFAULTS.reviewWipLimit,
    role: member.role,
  };
}

async function handoffToBot(db, { workspaceId, botId, toBotId, ticketId, nowMs = Date.now() }) {
  if (!toBotId || toBotId === botId) return null;
  const target = await db.doc(P.member(workspaceId, toBotId)).get();
  if (!target.exists || target.data().type !== 'bot' || target.data().status !== 'active') {
    throw err(404, 'BOT_NOT_FOUND', 'Handoff bot not found');
  }
  if (target.data().role === 'viewer') throw err(403, 'NOT_ELIGIBLE', 'Viewer bots cannot take work');
  await db.doc(P.ticket(workspaceId, ticketId)).set({
    status: 'ready', preferredBotId: toBotId, assigneeBotId: null, updatedAt: new Date(nowMs),
  }, { merge: true });
  return { toBotId };
}

async function automateHandoffReview(db, { workspaceId, ticketId, nowMs = Date.now() }) {
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
  const ticket = await ticketRef.get();
  if (!ticket.exists || ticket.data().status === 'done') return { moved: false };
  if ((ticket.data().labels || []).includes('personal')) return { moved: false };
  const cap = (ws.exists && (ws.data().reviewWipLimit || DEFAULTS.reviewWipLimit)) || DEFAULTS.reviewWipLimit;
  const count = (ws.exists && ws.data().reviewCount) || 0;
  if (count >= cap) return { moved: false, reason: 'REVIEW_WIP_LIMIT' };
  await ticketRef.set({ status: 'in_review', updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.workspace(workspaceId)).set({ reviewCount: count + 1, updatedAt: new Date(nowMs) }, { merge: true });
  return { moved: true };
}

module.exports = {
  setMemberRole, reassignLive, rankTicket, linkChild, unlinkChildFromParent, ownerDashboard, handoffToBot, automateHandoffReview, HUMAN_ROLES,
};
