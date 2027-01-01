// Cross-bot review gate. A worker submits finished work; a different bot tests
// and reviews it. Reviewer approval can mark the ticket Done. Team never merges.
const P = require('./paths');
const claims = require('./claims');
const { writeAudit } = require('./audit');
const { DEFAULTS } = require('./defaults');
const { canAccessTicket, isPersonalTicket } = require('./access');
const { ceilingOf } = require('./scopes');
const { outboxRecord, writeOutbox, completeEventId } = require('./outbox');

const err = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });

function canReview(bot) {
  if (!bot || bot.type !== 'bot' || bot.status !== 'active') return false;
  if (bot.role === 'viewer') return false;
  return ceilingOf(bot).includes('reviews:write');
}

function busyStatus(status) {
  if (!status) return true;
  if (status.paused) return true;
  if (status.activeReviewTicketId) return true;
  if (status.activeTicketId) return true;
  return false;
}

async function loadPr(db, workspaceId, ticket) {
  if (!ticket || !ticket.currentPrId) return null;
  const snap = await db.doc(P.pr(workspaceId, ticket.currentPrId)).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

function approvalValid(ticket, pr) {
  const approval = ticket && ticket.reviewApproval;
  if (!approval || !approval.botId) return false;
  if ((approval.reviewRound || 0) !== (ticket.reviewRound || 0)) return false;
  if (ticket.currentPrId) {
    if (!pr || !pr.headSha || approval.prHeadSha !== pr.headSha) return false;
  }
  return true;
}

async function assertDoneGate(db, workspaceId, ticket) {
  if (!ticket || ticket.status === 'done') return;
  if (isPersonalTicket(ticket)) return;
  const pr = await loadPr(db, workspaceId, ticket);
  if (!approvalValid(ticket, pr)) {
    throw err(409, 'REVIEW_REQUIRED', 'A different bot must test and approve this ticket before Done');
  }
}

function pickReviewer({ members, statuses, authorBotId, explicitId }) {
  if (explicitId) {
    if (explicitId === authorBotId) throw err(409, 'SELF_REVIEW', 'A bot cannot review its own work');
    const member = members[explicitId];
    if (!member || !canReview(member.data)) throw err(404, 'REVIEWER_NOT_FOUND', 'Reviewer bot not found');
    if (busyStatus(statuses[explicitId] && statuses[explicitId].data)) {
      throw err(409, 'REVIEWER_BUSY', 'That reviewer is busy or paused');
    }
    return explicitId;
  }
  const idle = Object.values(members).filter((m) => canReview(m.data) && m.id !== authorBotId && !busyStatus(statuses[m.id] && statuses[m.id].data));
  idle.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!idle.length) throw err(409, 'NO_REVIEWER', 'No other active reviewer bot is available');
  return idle[0].id;
}

async function submitForReview(db, { workspaceId, botId, leaseId, attempt, fencingToken, idempotencyKey, note, reviewerBotId = null, nowMs = Date.now() }) {
  await claims.requireIdempotency(idempotencyKey);
  if (!note || !note.done || !note.next) throw err(400, 'HANDOFF_REQUIRED', 'Submit requires a handoff note with done and next');
  const hash = claims.payloadHash({ workspaceId, botId, leaseId, attempt, note, reviewerBotId: reviewerBotId || null });
  return db.runTransaction(async (tx) => {
    const idem = await claims.readIdempotent(tx, db, botId, idempotencyKey, hash);
    if (idem.hit) return idem.hit;
    await claims.assertLeaseInTx(tx, db, { workspaceId, botId, leaseId, attempt, fencingToken, nowMs });
    const statusSnap = await tx.get(db.doc(P.botStatus(workspaceId, botId)));
    const status = await claims.resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
    const ticketId = status.activeTicketId;
    const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists || !canAccessTicket({ type: 'bot', id: botId }, ticketSnap.data())) {
      throw err(404, 'NOT_FOUND', 'Ticket not found');
    }
    const ticket = ticketSnap.data();
    if (isPersonalTicket(ticket)) throw err(400, 'BAD_REQUEST', 'Personal tickets do not use cross-bot review');
    const wsRef = db.doc(P.workspace(workspaceId));
    const wsSnap = await tx.get(wsRef);
    const ws = wsSnap.exists ? wsSnap.data() : {};
    const cap = ws.reviewWipLimit || DEFAULTS.reviewWipLimit;
    const count = ws.reviewCount || 0;
    if (count >= cap) throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
    const memberSnap = await tx.get(db.collection(P.members(workspaceId)));
    const statusCol = await tx.get(db.collection(P.botStatusCol(workspaceId)));
    const members = {};
    memberSnap.docs.forEach((d) => { members[d.id] = { id: d.id, data: d.data() }; });
    const statuses = {};
    statusCol.docs.forEach((d) => { statuses[d.id] = { id: d.id, data: d.data() }; });
    if (statuses[botId]) statuses[botId].data = { ...statuses[botId].data, activeTicketId: null, leaseId: null };
    const reviewerId = pickReviewer({
      members, statuses, authorBotId: botId, explicitId: reviewerBotId || note.reviewerBotId || note.toBotId || null,
    });
    const poolSnap = await tx.get(db.doc(P.pool(workspaceId, status.accountId)));
    const pools = { [status.accountId]: { id: status.accountId, ref: poolSnap.ref, data: poolSnap.exists ? poolSnap.data() : { activeCount: 1, idleBotIds: [] } } };
    const handoffRef = db.collection(P.handoffs(workspaceId, ticketId)).doc();
    tx.set(handoffRef, {
      done: String(note.done), next: String(note.next), blockers: String(note.blockers || ''),
      branch: note.branch || (ticket.attempt && ticket.attempt.branch) || null,
      prId: note.prId || ticket.currentPrId || null, authorBotId: botId, attempt,
      acknowledgedBy: null, createdAt: new Date(nowMs),
    });
    claims.releaseLeaseInTx(tx, db, {
      workspaceId, botId, status, ticketSnap, pools, nowMs, reason: 'submitted for review',
      markInterrupted: false, blockTicket: false, notifyOwner: false, ws,
    });
    const reviewRound = (ticket.reviewRound || 0) + 1;
    tx.set(ticketRef, {
      status: 'in_review', assigneeBotId: null, authorBotId: botId, reviewerBotId: reviewerId,
      reviewRound, changesRequested: false, waitingForReviewSlot: false,
      testResults: null, reviewApproval: null,
      updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1,
    }, { merge: true });
    tx.set(wsRef, { reviewCount: count + 1, updatedAt: new Date(nowMs) }, { merge: true });
    tx.set(db.doc(P.botStatus(workspaceId, reviewerId)), {
      activeReviewTicketId: ticketId, state: 'working', updatedAt: new Date(nowMs),
    }, { merge: true });
    const settings = claims.settingsOf(ws);
    writeOutbox(tx, db, outboxRecord({
      eventId: `${workspaceId}_${ticketId}_review_${reviewRound}`,
      workspaceId, type: 'review.requested', recipientUid: ws.ownerUid || null,
      ticketId, botId: reviewerId,
      title: 'Review requested',
      body: `${ticket.key || ticketId} is waiting for review`,
      payload: { reviewerBotId: reviewerId, authorBotId: botId, reviewRound }, nowMs,
      notificationSettings: ws.notificationSettings || settings.notifications,
    }));
    if (settings.notifications ? settings.notifications.completeAlerts !== false : true) {
      writeOutbox(tx, db, outboxRecord({
        eventId: completeEventId(workspaceId, ticketId, attempt),
        workspaceId, type: 'ticket.completed', recipientUid: ws.ownerUid || null,
        ticketId, botId,
        title: 'Bot submitted a ticket for review',
        body: `${botId} submitted ${ticket.key || ticketId} for review`,
        payload: { attempt, reviewerBotId: reviewerId, reviewRound }, nowMs,
        notificationSettings: ws.notificationSettings || settings.notifications,
      }));
    }
    const out = { submitted: true, released: true, ticketId, reviewerBotId: reviewerId, reviewRound, status: 'in_review' };
    claims.writeIdempotent(tx, idem.ref, { callerId: botId, workspaceId, key: idempotencyKey, hash, action: 'submit_for_review', result: out, nowMs });
    return out;
  });
}

async function loadReviewTicket(db, workspaceId, ticketId, botId) {
  const snap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  if (!snap.exists || !canAccessTicket({ type: 'bot', id: botId }, snap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
  return snap;
}

function assertAssignedReviewer(ticket, botId) {
  if (ticket.status !== 'in_review') throw err(409, 'NOT_IN_REVIEW', 'Ticket is not in review');
  if (ticket.authorBotId === botId) throw err(409, 'SELF_REVIEW', 'A bot cannot review its own work');
  if (ticket.reviewerBotId !== botId) throw err(403, 'NOT_ASSIGNED', 'This bot is not the assigned reviewer');
}

async function recordTestResults(db, { workspaceId, botId, ticketId, results, nowMs = Date.now() }) {
  const snap = await loadReviewTicket(db, workspaceId, ticketId, botId);
  const ticket = snap.data();
  assertAssignedReviewer(ticket, botId);
  const summary = String((results && (results.summary || results.notes)) || '').trim().slice(0, 2000);
  if (!summary) throw err(400, 'TEST_RESULTS_REQUIRED', 'Test results summary required');
  const passed = results && results.passed !== false && results.passed !== 'false';
  const record = {
    round: ticket.reviewRound || 1, passed: !!passed, summary,
    recordedBy: botId, recordedAt: new Date(nowMs),
  };
  await snap.ref.set({ testResults: record, updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1 }, { merge: true });
  await db.collection(P.reviews(workspaceId, ticketId)).add({ type: 'tests', ...record, createdAt: new Date(nowMs) });
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, actorName: botId, action: 'review.tests', ticketId, detail: { passed: record.passed, round: record.round }, nowMs });
  return { ok: true, testResults: record };
}

async function approveReview(db, { workspaceId, botId, ticketId, nowMs = Date.now() }) {
  return db.runTransaction(async (tx) => {
    const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists || !canAccessTicket({ type: 'bot', id: botId }, ticketSnap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const ticket = ticketSnap.data();
    assertAssignedReviewer(ticket, botId);
    const tests = ticket.testResults;
    if (!tests || tests.round !== (ticket.reviewRound || 0) || tests.recordedBy !== botId) {
      throw err(409, 'TEST_RESULTS_REQUIRED', 'Record test results for this review round before approving');
    }
    if (tests.passed === false) throw err(409, 'TESTS_FAILED', 'Failed tests cannot approve the ticket');
    let pr = null;
    if (ticket.currentPrId) {
      const prSnap = await tx.get(db.doc(P.pr(workspaceId, ticket.currentPrId)));
      pr = prSnap.exists ? prSnap.data() : null;
      if (!pr || !pr.headSha) throw err(409, 'PR_HEAD_REQUIRED', 'Linked PR head SHA is required before approval');
    }
    const wsRef = db.doc(P.workspace(workspaceId));
    const wsSnap = await tx.get(wsRef);
    const reviewCount = Math.max(0, ((wsSnap.exists && wsSnap.data().reviewCount) || 1) - 1);
    const approval = {
      botId, reviewRound: ticket.reviewRound || 1, prHeadSha: pr ? pr.headSha : null, approvedAt: new Date(nowMs),
    };
    tx.set(ticketRef, {
      status: 'done', reviewApproval: approval, reviewerBotId: ticket.reviewerBotId,
      updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1,
    }, { merge: true });
    tx.set(wsRef, { reviewCount, updatedAt: new Date(nowMs) }, { merge: true });
    tx.set(db.doc(P.botStatus(workspaceId, botId)), {
      activeReviewTicketId: null, state: 'idle', updatedAt: new Date(nowMs),
    }, { merge: true });
    tx.set(db.collection(P.reviews(workspaceId, ticketId)).doc(), {
      type: 'approve', botId, reviewRound: ticket.reviewRound || 1, prHeadSha: approval.prHeadSha, createdAt: new Date(nowMs),
    });
    writeOutbox(tx, db, outboxRecord({
      eventId: `${workspaceId}_${ticketId}_review_ok_${ticket.reviewRound || 1}`,
      workspaceId, type: 'review.result', recipientUid: (wsSnap.exists && wsSnap.data().ownerUid) || null,
      ticketId, botId,
      title: 'Review approved',
      body: `${botId} approved ${ticket.key || ticketId}`,
      payload: { result: 'approved', reviewRound: ticket.reviewRound || 1 }, nowMs,
      notificationSettings: (wsSnap.exists && (wsSnap.data().notificationSettings || (wsSnap.data().settings && wsSnap.data().settings.notifications))) || {},
    }));
    return { ok: true, status: 'done', merged: false, reviewApproval: approval };
  });
}

async function requestReviewChanges(db, { workspaceId, botId, ticketId, note, nowMs = Date.now() }) {
  return db.runTransaction(async (tx) => {
    const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists || !canAccessTicket({ type: 'bot', id: botId }, ticketSnap.data())) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const ticket = ticketSnap.data();
    assertAssignedReviewer(ticket, botId);
    const authorBotId = ticket.authorBotId;
    if (!authorBotId) throw err(409, 'AUTHOR_MISSING', 'Original author is missing');
    const wsRef = db.doc(P.workspace(workspaceId));
    const wsSnap = await tx.get(wsRef);
    const reviewCount = Math.max(0, ((wsSnap.exists && wsSnap.data().reviewCount) || 1) - 1);
    tx.set(ticketRef, {
      status: 'ready', changesRequested: true, preferredBotId: authorBotId, assigneeBotId: null,
      reviewerBotId: null, reviewApproval: null, testResults: null,
      updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1,
    }, { merge: true });
    tx.set(wsRef, { reviewCount, updatedAt: new Date(nowMs) }, { merge: true });
    tx.set(db.doc(P.botStatus(workspaceId, botId)), {
      activeReviewTicketId: null, state: 'idle', updatedAt: new Date(nowMs),
    }, { merge: true });
    tx.set(db.collection(P.reviews(workspaceId, ticketId)).doc(), {
      type: 'changes', botId, note: String(note || '').slice(0, 2000), reviewRound: ticket.reviewRound || 1, createdAt: new Date(nowMs),
    });
    writeOutbox(tx, db, outboxRecord({
      eventId: `${workspaceId}_${ticketId}_review_changes_${ticket.reviewRound || 1}`,
      workspaceId, type: 'review.result', recipientUid: (wsSnap.exists && wsSnap.data().ownerUid) || null,
      ticketId, botId,
      title: 'Review requested changes',
      body: `${botId} requested changes on ${ticket.key || ticketId}`,
      payload: { result: 'changes', reviewRound: ticket.reviewRound || 1 }, nowMs,
      notificationSettings: (wsSnap.exists && (wsSnap.data().notificationSettings || (wsSnap.data().settings && wsSnap.data().settings.notifications))) || {},
    }));
    return { ok: true, status: 'ready', authorBotId };
  });
}

async function listTeamMembers(db, { workspaceId, caller }) {
  const [members, statuses, tickets] = await Promise.all([
    db.collection(P.members(workspaceId)).get(),
    db.collection(P.botStatusCol(workspaceId)).get(),
    db.collection(P.tickets(workspaceId)).get(),
  ]);
  const ticketById = Object.fromEntries(tickets.docs.map((d) => [d.id, d.data()]));
  const statusById = Object.fromEntries(statuses.docs.map((d) => [d.id, d.data()]));
  const rows = [];
  for (const doc of members.docs) {
    const data = doc.data();
    if (data.status !== 'active') continue;
    const st = statusById[doc.id] || {};
    let activeTicketId = st.activeTicketId || null;
    if (activeTicketId === 'personal' || (activeTicketId && ticketById[activeTicketId] && isPersonalTicket(ticketById[activeTicketId]) && !canAccessTicket(caller, ticketById[activeTicketId]))) {
      activeTicketId = activeTicketId ? 'personal' : null;
    }
    let reviewTicketId = st.activeReviewTicketId || null;
    if (reviewTicketId && ticketById[reviewTicketId] && !canAccessTicket(caller, ticketById[reviewTicketId])) reviewTicketId = null;
    rows.push({
      id: doc.id, type: data.type, name: data.verifiedName || data.displayName, role: data.role,
      paused: !!st.paused, state: st.paused ? 'paused' : (st.state || (data.type === 'bot' ? 'idle' : 'active')),
      activeTicketId, activeReviewTicketId: reviewTicketId,
      scopesCeiling: data.type === 'bot' ? ceilingOf(data) : [],
    });
  }
  return { members: rows };
}

async function listReviewQueue(db, { workspaceId, botId }) {
  const snap = await db.collection(P.tickets(workspaceId)).get();
  const tickets = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => t.status === 'in_review' && t.reviewerBotId === botId && canAccessTicket({ type: 'bot', id: botId }, t));
  return { tickets };
}

module.exports = {
  canReview, approvalValid, assertDoneGate, submitForReview, recordTestResults, approveReview,
  requestReviewChanges, listTeamMembers, listReviewQueue, loadPr,
};
