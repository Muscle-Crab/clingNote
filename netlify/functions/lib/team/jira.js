// Remaining v1 Jira actions: roles, live reassignment, child links, rank, dashboard.
const P = require('./paths');
const claims = require('./claims');
const { writeAudit } = require('./audit');
const { loadHuman, requireAdmin, requireWrite, canAccessTicket, loadAccessibleTicket } = require('./access');
const { DEFAULTS } = require('./defaults');
const { normalizeProjectFields } = require('./project');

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
  const before = await db.doc(P.ticket(workspaceId, ticketId)).get();
  const previousBotId = before.exists ? (before.data().assigneeBotId || null) : null;
  const result = await claims.reassignLiveTicket(db, {
    workspaceId, ticketId, botId, assignedBy: uid, nowMs,
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.reassign', ticketId, detail: { botId, previousBotId }, nowMs });
  try {
    const messages = require('./messages');
    await messages.postMessage(db, {
      workspaceId, channelId: messages.ticketChannel(ticketId), ticketId, nowMs,
      text: previousBotId ? `Reassigned from ${previousBotId} to ${botId}.` : `Assigned to ${botId}.`,
      author: { id: uid, type: 'human', name: name || member.displayName },
    });
  } catch (e) { /* the assignment still stands if the comment cannot be stored */ }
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

const PARENT_DEPTH_CAP = 1000;

async function ancestorIds(tx, db, workspaceId, startId) {
  const ids = [];
  let cursor = startId;
  const seen = new Set();
  while (cursor) {
    if (ids.length >= PARENT_DEPTH_CAP) throw err(400, 'BAD_REQUEST', 'Parent chain is too deep');
    if (seen.has(cursor)) break;
    seen.add(cursor);
    ids.push(cursor);
    const snap = await tx.get(db.doc(P.ticket(workspaceId, cursor)));
    cursor = snap.exists ? (snap.data().parentId || null) : null;
  }
  return ids;
}

function ticketRecord({ projectId, project, fields, now }) {
  const counter = (project.counter || 0) + 1;
  const key = fields.key || `${project.key}-${counter}`;
  return {
    counter,
    ticket: {
      projectId, key, kind: fields.kind || 'code', title: fields.title || key,
      description: fields.description || '',
      goal: fields.goal || '', acceptanceCriteria: fields.acceptanceCriteria || [],
      outOfScope: fields.outOfScope || '', stopIf: fields.stopIf || '',
      repo: Object.prototype.hasOwnProperty.call(fields, 'repo') ? String(fields.repo || '') : '',
      project: fields.project || '',
      projectLinks: Array.isArray(fields.projectLinks) ? fields.projectLinks : [],
      category: fields.category === 'personal' || (fields.labels || []).includes('personal') ? 'personal' : 'work',
      notes: fields.notes || '',
      targetBranch: fields.targetBranch || project.targetBranch || 'main',
      proofRequired: fields.proofRequired || '', priority: fields.priority || 'normal',
      labels: fields.labels || [], reporterId: fields.reporterId, assigneeBotId: fields.assigneeBotId || null,
      preferredBotId: fields.preferredBotId || null, parentId: null,
      blockedByIds: fields.blockedByIds || [], childIds: [],
      status: fields.status || 'ready',
      blocked: !!fields.blocked, blockedReason: fields.blockedReason || null,
      changesRequested: !!fields.changesRequested, interrupted: false, waitingForReviewSlot: false,
      reviewRound: 0, currentPrId: null, requirementsVersion: 1, attempt: null, failureCount: 0,
      important: !!fields.important, mustDo: !!fields.mustDo, rank: Number.isFinite(fields.rank) ? fields.rank : counter,
      dueDate: fields.dueDate || null, assigneeHumanUid: fields.assigneeHumanUid || null,
      mergeApprovedBy: null, mergeApprovedAt: null, stuck: false, stuckReason: null,
      createdAt: now, updatedAt: now, version: 1,
    },
  };
}

async function createLinkedTicket(db, { workspaceId, ticketId, projectId = 'cn', fields, caller, nowMs = Date.now() }) {
  const now = new Date(nowMs);
  return db.runTransaction(async (tx) => {
    const projectRef = db.doc(P.project(workspaceId, projectId));
    const projectSnap = await tx.get(projectRef);
    if (!projectSnap.exists) throw err(404, 'NOT_FOUND', 'Project not found');
    const parentId = fields.parentId || null;
    let parent = null;
    let parentRef = null;
    if (parentId) {
      parentRef = db.doc(P.ticket(workspaceId, parentId));
      const parentSnap = await tx.get(parentRef);
      if (!parentSnap.exists) throw err(404, 'NOT_FOUND', 'Parent ticket not found');
      parent = parentSnap.data();
      if (caller && !canAccessTicket(caller, parent)) throw err(404, 'NOT_FOUND', 'Ticket not found');
      const childView = { labels: fields.labels || [] };
      if (!isPersonal(childView) && isPersonal(parent)) throw err(400, 'BAD_REQUEST', 'A public ticket cannot have a personal parent');
      await ancestorIds(tx, db, workspaceId, parentId);
    }
    const built = ticketRecord({ projectId, project: projectSnap.data(), fields: { ...fields, ...normalizeProjectFields(fields) }, now });
    if (parentId && parent && !listedOnPublicParent(built.ticket, parent)) {
      built.ticket.parentId = parentId;
    } else if (parentId && parent && listedOnPublicParent(built.ticket, parent)) {
      built.ticket.parentId = parentId;
    }
    tx.set(db.doc(P.ticket(workspaceId, ticketId)), built.ticket);
    tx.set(projectRef, { counter: built.counter, updatedAt: now }, { merge: true });
    if (parentId && parent && !listedOnPublicParent(built.ticket, parent)) {
      tx.set(parentRef, {
        childIds: [...new Set([...(parent.childIds || []), ticketId])],
        updatedAt: now,
      }, { merge: true });
    }
    return built.ticket;
  });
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
  await db.runTransaction(async (tx) => {
    const ref = db.doc(P.ticket(workspaceId, ticketId));
    const snap = await tx.get(ref);
    if (!snap.exists || !canAccessTicket(caller, snap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const before = snap.data();
    const nextLabels = Object.prototype.hasOwnProperty.call(patch, 'labels') ? fields.labels : (before.labels || []);
    const nextTicket = { ...before, ...fields, labels: nextLabels };
    const becomingPersonal = isPersonal(nextTicket) && !isPersonal(before);
    const becomingPublic = !isPersonal(nextTicket) && isPersonal(before);
    const nextParentId = Object.prototype.hasOwnProperty.call(patch, 'parentId')
      ? (patch.parentId || null)
      : (before.parentId || null);
    if (Object.prototype.hasOwnProperty.call(patch, 'parentId') && Object.prototype.hasOwnProperty.call(patch, 'childIds')) {
      throw err(400, 'BAD_REQUEST', 'Set parentId or childIds, not both');
    }

    const childIdsWanted = Object.prototype.hasOwnProperty.call(patch, 'childIds')
      ? [...new Set(fields.childIds || [])]
      : [...(before.childIds || [])];

    const ids = new Set([ticketId, before.parentId, nextParentId, ...(before.childIds || []), ...childIdsWanted].filter(Boolean));
    const snaps = {};
    for (const id of ids) snaps[id] = await tx.get(db.doc(P.ticket(workspaceId, id)));

    if (nextParentId) {
      const parentSnap = snaps[nextParentId];
      if (!parentSnap || !parentSnap.exists || !canAccessTicket(caller, parentSnap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
      if (!isPersonal(nextTicket) && isPersonal(parentSnap.data())) throw err(400, 'BAD_REQUEST', 'A public ticket cannot have a personal parent');
      const ancestors = await ancestorIds(tx, db, workspaceId, nextParentId);
      if (ancestors.includes(ticketId)) throw err(400, 'BAD_REQUEST', 'Parent link would create a cycle');
    }
    for (const childId of childIdsWanted) {
      const childSnap = await tx.get(db.doc(P.ticket(workspaceId, childId)));
      snaps[childId] = childSnap;
      if (!childSnap.exists || !canAccessTicket(caller, childSnap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
      if (childId === ticketId) throw err(400, 'BAD_REQUEST', 'A ticket cannot be its own child');
      const child = childSnap.data();
      if (Object.prototype.hasOwnProperty.call(patch, 'childIds')) {
        if (!isPersonal(child) && isPersonal(nextTicket)) throw err(400, 'BAD_REQUEST', 'A public ticket cannot have a personal parent');
        if (isPersonal(child) && !isPersonal(nextTicket)) throw err(400, 'BAD_REQUEST', 'A public parent cannot list a personal child');
      }
      const ancestors = await ancestorIds(tx, db, workspaceId, ticketId);
      if (ancestors.includes(childId)) throw err(400, 'BAD_REQUEST', 'Parent link would create a cycle');
      if (child.parentId) await ancestorIds(tx, db, workspaceId, child.parentId);
    }

    const now = new Date(nowMs);
    const writes = [];
    const parentChildIds = new Map();
    const childParent = new Map();

    const rememberParent = (id, data) => {
      if (!parentChildIds.has(id)) parentChildIds.set(id, [...new Set(data.childIds || [])]);
    };
    const dropChild = (parentId, childId) => {
      if (!parentId || !snaps[parentId] || !snaps[parentId].exists) return;
      rememberParent(parentId, snaps[parentId].data());
      parentChildIds.set(parentId, parentChildIds.get(parentId).filter((id) => id !== childId));
    };
    const addChild = (parentId, childId, parentData, childData) => {
      rememberParent(parentId, parentData);
      if (listedOnPublicParent(childData, parentData)) return;
      const list = parentChildIds.get(parentId).filter((id) => id !== childId);
      list.push(childId);
      parentChildIds.set(parentId, list);
    };

    let finalParentId = nextParentId;
    if (becomingPublic || becomingPersonal || Object.prototype.hasOwnProperty.call(patch, 'labels')) {
      if (!isPersonal(nextTicket) && finalParentId && snaps[finalParentId] && isPersonal(snaps[finalParentId].data())) {
        dropChild(finalParentId, ticketId);
        finalParentId = null;
      }
      if (isPersonal(nextTicket) && finalParentId && snaps[finalParentId] && !isPersonal(snaps[finalParentId].data())) {
        dropChild(finalParentId, ticketId);
        finalParentId = null;
      }
      if (isPersonal(nextTicket)) {
        for (const childId of before.childIds || []) {
          const childSnap = snaps[childId];
          if (!childSnap || !childSnap.exists) continue;
          if (!isPersonal(childSnap.data())) {
            dropChild(ticketId, childId);
            childParent.set(childId, null);
          }
        }
      }
      if (!isPersonal(nextTicket)) {
        for (const childId of [...(before.childIds || []), ...childIdsWanted]) {
          const childSnap = snaps[childId] || await tx.get(db.doc(P.ticket(workspaceId, childId)));
          snaps[childId] = childSnap;
          if (childSnap.exists && isPersonal(childSnap.data())) {
            dropChild(ticketId, childId);
            childParent.set(childId, null);
          }
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(patch, 'parentId') || finalParentId !== (before.parentId || null)) {
      if (before.parentId && before.parentId !== finalParentId) dropChild(before.parentId, ticketId);
      if (finalParentId && snaps[finalParentId] && snaps[finalParentId].exists) {
        addChild(finalParentId, ticketId, snaps[finalParentId].data(), nextTicket);
      }
    }

    if (Object.prototype.hasOwnProperty.call(patch, 'childIds')) {
      for (const childId of before.childIds || []) {
        if (!childIdsWanted.includes(childId)) {
          dropChild(ticketId, childId);
          if (snaps[childId] && snaps[childId].exists && snaps[childId].data().parentId === ticketId) childParent.set(childId, null);
        }
      }
      for (const childId of childIdsWanted) {
        const childSnap = await tx.get(db.doc(P.ticket(workspaceId, childId)));
        snaps[childId] = childSnap;
        if (!childSnap.exists || !canAccessTicket(caller, childSnap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
        const child = childSnap.data();
        if (!isPersonal(child) && isPersonal(nextTicket)) throw err(400, 'BAD_REQUEST', 'A public ticket cannot have a personal parent');
        if (isPersonal(child) && !isPersonal(nextTicket)) throw err(400, 'BAD_REQUEST', 'A public parent cannot list a personal child');
        if (child.parentId && child.parentId !== ticketId) {
          const oldParent = await tx.get(db.doc(P.ticket(workspaceId, child.parentId)));
          snaps[child.parentId] = oldParent;
          dropChild(child.parentId, childId);
        }
        addChild(ticketId, childId, nextTicket, child);
        childParent.set(childId, ticketId);
      }
    }

    const ticketWrite = { ...fields, labels: nextLabels, parentId: finalParentId, updatedAt: now };
    if (parentChildIds.has(ticketId)) ticketWrite.childIds = parentChildIds.get(ticketId);
    else if (becomingPublic || becomingPersonal) ticketWrite.childIds = (before.childIds || []).filter((id) => childParent.get(id) !== null);
    tx.set(ref, ticketWrite, { merge: true });
    for (const [parentId, childIds] of parentChildIds.entries()) {
      if (parentId === ticketId) continue;
      tx.set(db.doc(P.ticket(workspaceId, parentId)), { childIds, updatedAt: now }, { merge: true });
    }
    for (const [childId, parentId] of childParent.entries()) {
      tx.set(db.doc(P.ticket(workspaceId, childId)), { parentId, updatedAt: now }, { merge: true });
    }
  });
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
  try {
    const wake = require('./wake');
    await wake.notifyAssignment(db, { workspaceId, botId: toBotId, ticketId, nowMs });
  } catch (e) { /* wake stays best-effort */ }
  return { toBotId };
}

async function automateHandoffReview() {
  return { moved: false, reason: 'SUBMIT_REQUIRED' };
}

module.exports = {
  setMemberRole, reassignLive, rankTicket, setParent, createLinkedTicket, linkChild, unlinkChildFromParent, syncTicketLinks, ownerDashboard, handoffToBot, automateHandoffReview, HUMAN_ROLES, PARENT_DEPTH_CAP,
};
