// Cross-bot review. A different bot must review, test results are required,
// and approval is bound to the submission round and to the PR head SHA when linked.
const P = require('./paths');
const claims = require('./claims');
const { writeAudit } = require('./audit');
const { loadAccessibleTicket } = require('./access');
const { DEFAULTS } = require('./defaults');
const { outboxRecord } = require('./outbox');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);

async function currentPrHead(db, workspaceId, ticket) {
  if (!ticket || !ticket.currentPrId) return null;
  const snap = await db.doc(P.pr(workspaceId, ticket.currentPrId)).get();
  if (!snap.exists) return null;
  return snap.data().headSha || snap.data().head || null;
}

const REVIEW_LEASE_MS = 45 * 60 * 1000;

async function pickReviewer(db, workspaceId, authorBotId, preferredReviewerBotId = null, excludeBotId = null) {
  const members = await db.collection(P.members(workspaceId)).get();
  const bots = members.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((m) => m.type === 'bot' && m.status === 'active' && m.id !== authorBotId && m.id !== excludeBotId && m.role !== 'viewer');
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const fixedId = preferredReviewerBotId || (ws.exists && ws.data().reviewerBotId) || null;
  const reviewer = (fixedId && bots.find((m) => m.id === fixedId)) || bots.find((m) => m.role === 'reviewer') || bots[0];
  if (!reviewer) throw err(409, 'NO_REVIEWER', 'A different bot must review this ticket');
  return reviewer;
}

async function reviewerBusy(db, workspaceId, reviewerId, nowMs) {
  const snap = await db.doc(P.botStatus(workspaceId, reviewerId)).get();
  if (!snap.exists) return false;
  const status = snap.data();
  if (status.paused) return true;
  if (status.activeReviewTicketId) return true;
  if (status.activeTicketId && !claims.leaseExpired(status, nowMs)) return true;
  return false;
}

async function assignReview(db, { workspaceId, ticketId, reviewerId, round, nowMs }) {
  await db.doc(P.ticket(workspaceId, ticketId)).set({
    reviewerBotId: reviewerId, reviewQueued: false,
    reviewLeaseExpiresAt: new Date(nowMs + REVIEW_LEASE_MS),
    updatedAt: new Date(nowMs),
  }, { merge: true });
  await db.doc(P.botStatus(workspaceId, reviewerId)).set({
    activeReviewTicketId: ticketId, state: 'reviewing', updatedAt: new Date(nowMs),
  }, { merge: true });
  const inbox = require('./inbox');
  await inbox.enqueue(db, {
    workspaceId, botId: reviewerId,
    eventId: `${workspaceId}_${ticketId}_review_${round}`,
    type: 'review.requested', ticketId,
    title: 'Review requested',
    body: `${ticketId} is waiting for review`,
    payload: { reviewerBotId: reviewerId, reviewRound: round },
    nowMs,
  });
}

async function assignQueuedReview(db, { workspaceId, reviewerId, nowMs = Date.now() }) {
  if (await reviewerBusy(db, workspaceId, reviewerId, nowMs)) return null;
  const snap = await db.collection(P.tickets(workspaceId)).where('reviewerBotId', '==', reviewerId).get();
  const queued = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => t.status === 'in_review' && t.reviewQueued)
    .sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
  if (!queued.length) return null;
  await assignReview(db, { workspaceId, ticketId: queued[0].id, reviewerId, round: queued[0].reviewRound || 1, nowMs });
  return queued[0].id;
}

async function submitForReview(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, note, testResults, reviewerBotId = null, nowMs = Date.now() }) {
  await claims.assertLease(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, nowMs });
  const ticketSnap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
  const ticket = ticketSnap.data();
  if (ticket.assigneeBotId && ticket.assigneeBotId !== botId) throw err(403, 'NOT_ASSIGNED', 'Only the working bot can submit');
  if (ticket.status !== 'in_progress') throw err(409, 'NOT_SUBMITTED', 'Review can be requested only after the author finishes and submits the ticket');
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const cap = (ws.exists && (ws.data().reviewWipLimit || DEFAULTS.reviewWipLimit)) || DEFAULTS.reviewWipLimit;
  const count = (ws.exists && ws.data().reviewCount) || 0;
  if (count >= cap) throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
  const reviewer = await pickReviewer(db, workspaceId, botId, reviewerBotId);
  const round = (ticket.reviewRound || 0) + 1;
  const headSha = await currentPrHead(db, workspaceId, ticket);
  const busy = await reviewerBusy(db, workspaceId, reviewer.id, nowMs);
  const released = await claims.releaseLease(db, {
    workspaceId, botId, leaseId, attempt, fencingToken,
    idempotencyKey: `submit-${ticketId}-${round}-${attempt}`,
    handoff: note || { done: 'Submitted for review', next: 'Review', blockers: '' },
    nowMs, nextStatus: 'in_review',
  });
  await db.doc(P.ticket(workspaceId, ticketId)).set({
    status: 'in_review',
    reviewRound: round,
    submittedByBotId: botId,
    reviewerBotId: reviewer.id,
    reviewQueued: busy,
    submissionHeadSha: headSha,
    testResults: testResults || ticket.testResults || null,
    reviewApprovedRound: null,
    reviewApprovedSha: null,
    reviewLeaseExpiresAt: busy ? null : new Date(nowMs + REVIEW_LEASE_MS),
    updatedAt: new Date(nowMs),
  }, { merge: true });
  await db.doc(P.workspace(workspaceId)).set({ reviewCount: count + 1, updatedAt: new Date(nowMs) }, { merge: true });
  if (!busy) {
    await assignReview(db, { workspaceId, ticketId, reviewerId: reviewer.id, round, nowMs });
  }
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, action: 'ticket.submit_review', ticketId, detail: { round, reviewerBotId: reviewer.id, queued: busy, headSha }, nowMs });
  return { ...released, reviewRound: round, reviewerBotId: reviewer.id, reviewQueued: busy, headSha };
}

function assertSubmittedReview(ticket, botId) {
  if (ticket.status !== 'in_review' || !ticket.submittedByBotId || !ticket.reviewerBotId) {
    throw err(409, 'NOT_SUBMITTED', 'Review is allowed only after the author submits the ticket');
  }
  if (ticket.submittedByBotId === botId) throw err(403, 'SELF_REVIEW', 'A different bot must review');
  if (ticket.reviewerBotId !== botId) throw err(403, 'NOT_REVIEWER', 'Only the assigned reviewer can review');
}

async function recordTestResults(db, { workspaceId, botId, ticketId, results, nowMs = Date.now() }) {
  const ticketSnap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
  const ticket = ticketSnap.data();
  assertSubmittedReview(ticket, botId);
  const summary = clip(results && (results.summary || results), 2000);
  if (!summary) throw err(400, 'TEST_RESULTS_REQUIRED', 'Test results are required');
  const passed = !(results && results.passed === false);
  const record = {
    summary, passed, recordedBy: botId, reviewRound: ticket.reviewRound || 0,
    headSha: ticket.submissionHeadSha || null, createdAt: new Date(nowMs),
  };
  await db.doc(P.ticket(workspaceId, ticketId)).set({ testResults: record, updatedAt: new Date(nowMs) }, { merge: true });
  await db.collection(P.reviews(workspaceId, ticketId)).add({ ...record, kind: 'tests' });
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, action: 'ticket.test_results', ticketId, detail: { passed, round: record.reviewRound }, nowMs });
  return { ok: true, testResults: record };
}

function assertApprovalBinding(ticket, headSha) {
  if (!ticket.testResults || !ticket.testResults.summary) throw err(409, 'TEST_RESULTS_REQUIRED', 'Test results are required');
  if (ticket.testResults.passed === false) throw err(409, 'TESTS_FAILED', 'Failed tests cannot be approved');
  if ((ticket.testResults.reviewRound || 0) !== (ticket.reviewRound || 0)) {
    throw err(409, 'STALE_REVIEW', 'Test results belong to an earlier submission round');
  }
  if (ticket.currentPrId) {
    if (!headSha) throw err(409, 'PR_SHA_REQUIRED', 'Linked PR head SHA is required');
    if (ticket.submissionHeadSha && ticket.submissionHeadSha !== headSha) {
      throw err(409, 'STALE_SHA', 'Approval is bound to the submitted PR head SHA');
    }
    if (ticket.testResults.headSha && ticket.testResults.headSha !== headSha) {
      throw err(409, 'STALE_SHA', 'Test results are bound to the submitted PR head SHA');
    }
  }
}

async function approveReview(db, { workspaceId, botId, ticketId, nowMs = Date.now() }) {
  const ticketSnap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
  const ticket = ticketSnap.data();
  assertSubmittedReview(ticket, botId);
  const headSha = await currentPrHead(db, workspaceId, ticket);
  assertApprovalBinding(ticket, headSha);
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const reviewCount = Math.max(0, ((ws.exists && ws.data().reviewCount) || 1) - 1);
  await db.doc(P.ticket(workspaceId, ticketId)).set({
    status: 'done',
    reviewApprovedRound: ticket.reviewRound || 0,
    reviewApprovedSha: headSha,
    reviewApprovedBy: botId,
    updatedAt: new Date(nowMs),
  }, { merge: true });
  await db.doc(P.workspace(workspaceId)).set({ reviewCount, updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.botStatus(workspaceId, botId)).set({ activeReviewTicketId: null, state: 'idle', updatedAt: new Date(nowMs) }, { merge: true });
  await assignQueuedReview(db, { workspaceId, reviewerId: botId, nowMs });
  await db.collection(P.reviews(workspaceId, ticketId)).add({
    kind: 'approval', approvedBy: botId, reviewRound: ticket.reviewRound || 0, headSha, createdAt: new Date(nowMs),
  });
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, action: 'ticket.review_approve', ticketId, detail: { round: ticket.reviewRound, headSha }, nowMs });
  return { ok: true, status: 'done', reviewRound: ticket.reviewRound || 0, headSha };
}

async function requestReviewChanges(db, { workspaceId, botId, ticketId, reason, nowMs = Date.now() }) {
  const ticketSnap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
  const ticket = ticketSnap.data();
  assertSubmittedReview(ticket, botId);
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const reviewCount = Math.max(0, ((ws.exists && ws.data().reviewCount) || 1) - 1);
  await db.doc(P.ticket(workspaceId, ticketId)).set({
    status: 'ready', changesRequested: true, preferredBotId: ticket.submittedByBotId || ticket.assigneeBotId || null,
    assigneeBotId: null, reviewerBotId: null, submittedByBotId: null,
    submissionHeadSha: null, testResults: null, reviewQueued: false, reviewLeaseExpiresAt: null,
    reviewApprovedRound: null, reviewApprovedSha: null, reviewApprovedBy: null,
    updatedAt: new Date(nowMs),
  }, { merge: true });
  await db.doc(P.workspace(workspaceId)).set({ reviewCount, updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.botStatus(workspaceId, botId)).set({
    activeReviewTicketId: null, state: 'idle', updatedAt: new Date(nowMs),
  }, { merge: true });
  await assignQueuedReview(db, { workspaceId, reviewerId: botId, nowMs });
  await db.collection(P.reviews(workspaceId, ticketId)).add({
    kind: 'changes', requestedBy: botId, reason: clip(reason, 400), reviewRound: ticket.reviewRound || 0, createdAt: new Date(nowMs),
  });
  const authorId = ticket.submittedByBotId || ticket.preferredBotId;
  if (authorId) {
    const inbox = require('./inbox');
    await inbox.enqueue(db, {
      workspaceId, botId: authorId,
      eventId: `${workspaceId}_${ticketId}_changes_${ticket.reviewRound || 0}`,
      type: 'review.changes_requested', ticketId,
      title: 'Changes requested',
      body: clip(reason, 400) || 'Reviewer requested changes',
      payload: { reviewRound: ticket.reviewRound || 0 },
      nowMs,
    });
  }
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, action: 'ticket.review_changes', ticketId, nowMs });
  return { ok: true, status: 'ready' };
}

async function listReviews(db, { workspaceId, ticketId, caller }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  const snap = await db.collection(P.reviews(workspaceId, ticketId)).get();
  return { reviews: snap.docs.map((d) => ({ id: d.id, ...d.data() })) };
}

async function invalidateIfShaChanged(db, { workspaceId, ticketId, headSha, nowMs = Date.now() }) {
  if (!ticketId || !headSha) return;
  const ref = db.doc(P.ticket(workspaceId, ticketId));
  const snap = await ref.get();
  if (!snap.exists) return;
  const ticket = snap.data();
  if (ticket.submissionHeadSha && ticket.submissionHeadSha !== headSha) {
    await ref.set({
      submissionHeadSha: headSha, reviewApprovedRound: null, reviewApprovedSha: null, reviewApprovedBy: null,
      testResults: null, status: ticket.status === 'done' ? 'in_review' : ticket.status,
      updatedAt: new Date(nowMs),
    }, { merge: true });
  } else if (!ticket.submissionHeadSha) {
    await ref.set({ submissionHeadSha: headSha, updatedAt: new Date(nowMs) }, { merge: true });
  }
}

async function sweepReviewLeases(db, { workspaceId, nowMs = Date.now() }) {
  const snap = await db.collection(P.tickets(workspaceId)).where('status', '==', 'in_review').get();
  const reassigned = [];
  for (const doc of snap.docs) {
    const ticket = doc.data();
    if (ticket.reviewQueued || !ticket.reviewerBotId || !ticket.reviewLeaseExpiresAt) continue;
    const exp = ticket.reviewLeaseExpiresAt.toMillis ? ticket.reviewLeaseExpiresAt.toMillis() : new Date(ticket.reviewLeaseExpiresAt).getTime();
    if (exp > nowMs) continue;
    const oldReviewer = ticket.reviewerBotId;
    await db.doc(P.botStatus(workspaceId, oldReviewer)).set({
      activeReviewTicketId: null, state: 'idle', updatedAt: new Date(nowMs),
    }, { merge: true });
    await db.doc(P.ticket(workspaceId, doc.id)).set({
      reviewerBotId: null, reviewLeaseExpiresAt: null, reviewQueued: false, updatedAt: new Date(nowMs),
    }, { merge: true });
    let replacement;
    try {
      replacement = await pickReviewer(db, workspaceId, ticket.submittedByBotId || oldReviewer, null, oldReviewer);
    } catch (e) {
      continue;
    }
    const busy = await reviewerBusy(db, workspaceId, replacement.id, nowMs);
    if (busy) {
      await db.doc(P.ticket(workspaceId, doc.id)).set({
        reviewerBotId: replacement.id, reviewQueued: true, updatedAt: new Date(nowMs),
      }, { merge: true });
    } else {
      await assignReview(db, { workspaceId, ticketId: doc.id, reviewerId: replacement.id, round: ticket.reviewRound || 1, nowMs });
    }
    reassigned.push(doc.id);
  }
  return reassigned;
}

module.exports = {
  submitForReview, recordTestResults, approveReview, requestReviewChanges, listReviews,
  invalidateIfShaChanged, currentPrHead, pickReviewer, assertSubmittedReview, sweepReviewLeases, assignQueuedReview,
};
