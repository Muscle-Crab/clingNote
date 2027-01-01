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

const isPersonal = (data) => !!(data && (data.labels || []).includes('personal'));

function listedOnPublicParent(child, parent) {
  return isPersonal(child) && !isPersonal(parent);
}

async function parentsListingChild(tx, db, workspaceId, childId) {
  const snap = await tx.get(db.collection(P.tickets(workspaceId)).where('childIds', 'array-contains', childId));
  return snap.docs;
}

async function ancestorIds(tx, db, workspaceId, startId) {
  const ids = [];
  let cursor = startId;
  const seen = new Set();
  while (cursor) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    ids.push(cursor);
    const snap = await tx.get(db.doc(P.ticket(workspaceId, cursor)));
    cursor = snap.exists ? (snap.data().parentId || null) : null;
  }
  return ids;
}

async function setParent(db, { workspaceId, childId, parentId = null, caller, nowMs = Date.now() }) {
  if (!childId) throw err(400, 'BAD_REQUEST', 'childId required');
  if (parentId && parentId === childId) throw err(400, 'BAD_REQUEST', 'A ticket cannot be its own parent');
  await db.runTransaction(async (tx) => {
    const childRef = db.doc(P.ticket(workspaceId, childId));
    const childSnap = await tx.get(childRef);
    if (!childSnap.exists) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const child = childSnap.data();
    if (caller && !canAccessTicket(caller, child)) throw err(404, 'NOT_FOUND', 'Ticket not found');

    let parent = null;
    if (parentId) {
      const parentSnap = await tx.get(db.doc(P.ticket(workspaceId, parentId)));
      if (!parentSnap.exists) throw err(404, 'NOT_FOUND', 'Parent ticket not found');
      parent = parentSnap.data();
      if (caller && !canAccessTicket(caller, parent)) throw err(404, 'NOT_FOUND', 'Ticket not found');
      if (!isPersonal(child) && isPersonal(parent)) throw err(400, 'BAD_REQUEST', 'A public ticket cannot have a personal parent');
      const ancestors = await ancestorIds(tx, db, workspaceId, parentId);
      if (ancestors.includes(childId)) throw err(400, 'BAD_REQUEST', 'Parent link would create a cycle');
    }

    const listing = await parentsListingChild(tx, db, workspaceId, childId);
    const parentIds = new Set(listing.map((doc) => doc.id));
    if (child.parentId) parentIds.add(child.parentId);
    if (parentId) parentIds.add(parentId);
    const parentSnaps = {};
    for (const id of parentIds) parentSnaps[id] = await tx.get(db.doc(P.ticket(workspaceId, id)));

    const now = new Date(nowMs);
    for (const id of parentIds) {
      const snap = parentSnaps[id];
      if (!snap || !snap.exists) continue;
      const without = [...new Set((snap.data().childIds || []).filter((listed) => listed !== childId))];
      const shouldList = parentId === id && parent && !listedOnPublicParent(child, parent);
      const childIds = shouldList ? [...without, childId] : without;
      tx.set(snap.ref, { childIds, updatedAt: now }, { merge: true });
    }
    tx.set(childRef, { parentId: parentId || null, updatedAt: now }, { merge: true });
  });
}

async function linkChild(db, workspaceId, parentId, childId, caller) {
  if (!parentId) return;
  await setParent(db, { workspaceId, childId, parentId, caller });
}

async function unlinkChildFromParent(db, workspaceId, parentId, childId) {
  if (!childId) return;
  await setParent(db, { workspaceId, childId, parentId: null });
}

async function syncTicketLinks(db, { workspaceId, ticketId, uid, patch, fields, nowMs = Date.now() }) {
  const caller = { type: 'human', id: uid };
  const ref = db.doc(P.ticket(workspaceId, ticketId));
  const snap = await ref.get();
  if (!snap.exists || !canAccessTicket(caller, snap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
  const before = snap.data();
  const writes = { ...fields, updatedAt: new Date(nowMs) };
  delete writes.childIds;
  delete writes.parentId;
  await ref.set(writes, { merge: true });

  const nextLabels = Object.prototype.hasOwnProperty.call(patch, 'labels') ? fields.labels : (before.labels || []);
  const becomingPersonal = isPersonal({ labels: nextLabels }) && !isPersonal(before);
  const becomingPublic = !isPersonal({ labels: nextLabels }) && isPersonal(before);

  if (becomingPersonal && before.parentId) {
    const parent = await db.doc(P.ticket(workspaceId, before.parentId)).get();
    if (parent.exists && !isPersonal(parent.data())) await setParent(db, { workspaceId, childId: ticketId, parentId: null, caller, nowMs });
  }
  if (becomingPublic) {
    const kids = before.childIds || [];
    for (const childId of kids) {
      const child = await db.doc(P.ticket(workspaceId, childId)).get();
      if (child.exists && isPersonal(child.data())) await setParent(db, { workspaceId, childId, parentId: null, caller, nowMs });
    }
    const fresh = await ref.get();
    for (const childId of fresh.data().childIds || []) {
      const child = await db.doc(P.ticket(workspaceId, childId)).get();
      if (!child.exists || !isPersonal(child.data())) continue;
      await setParent(db, { workspaceId, childId, parentId: null, caller, nowMs });
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'parentId')) {
    await setParent(db, { workspaceId, childId: ticketId, parentId: patch.parentId || null, caller, nowMs });
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'childIds')) {
    const wanted = [...new Set(fields.childIds || [])];
    const current = (await ref.get()).data().childIds || [];
    for (const childId of current) {
      if (!wanted.includes(childId)) await setParent(db, { workspaceId, childId, parentId: null, caller, nowMs });
    }
    for (const childId of wanted) {
      await setParent(db, { workspaceId, childId, parentId: ticketId, caller, nowMs });
    }
  }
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
  setMemberRole, reassignLive, rankTicket, setParent, linkChild, unlinkChildFromParent, syncTicketLinks, ownerDashboard, handoffToBot, automateHandoffReview, HUMAN_ROLES,
};
