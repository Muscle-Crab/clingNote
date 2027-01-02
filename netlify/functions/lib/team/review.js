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

function reviewerBusyStatus(status, nowMs) {
  if (!status) return false;
  if (status.paused) return true;
  if (status.activeReviewTicketId) return true;
  if (status.activeTicketId && !claims.leaseExpired(status, nowMs)) return true;
  return false;
}

async function assignReview(db, { workspaceId, ticketId, reviewerId, round, nowMs }) {
  const assigned = await db.runTransaction(async (tx) => {
    const statusRef = db.doc(P.botStatus(workspaceId, reviewerId));
    const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
    const statusSnap = await tx.get(statusRef);
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists) return false;
    const status = statusSnap.exists ? statusSnap.data() : {};
    if (status.activeReviewTicketId && status.activeReviewTicketId !== ticketId) {
      tx.set(ticketRef, { reviewerBotId: reviewerId, reviewQueued: true, reviewLeaseExpiresAt: null, updatedAt: new Date(nowMs) }, { merge: true });
      return false;
    }
    if (reviewerBusyStatus({ ...status, activeReviewTicketId: null }, nowMs) && status.activeReviewTicketId !== ticketId) {
      tx.set(ticketRef, { reviewerBotId: reviewerId, reviewQueued: true, reviewLeaseExpiresAt: null, updatedAt: new Date(nowMs) }, { merge: true });
      return false;
    }
    tx.set(ticketRef, {
      reviewerBotId: reviewerId, reviewQueued: false,
      reviewLeaseExpiresAt: new Date(nowMs + REVIEW_LEASE_MS),
      updatedAt: new Date(nowMs),
    }, { merge: true });
    tx.set(statusRef, {
      activeReviewTicketId: ticketId, state: 'reviewing', updatedAt: new Date(nowMs),
    }, { merge: true });
    return true;
  });
  if (!assigned) return false;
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
  return true;
}

async function assignQueuedReview(db, { workspaceId, reviewerId, nowMs = Date.now() }) {
  const ticketId = await db.runTransaction(async (tx) => {
    const statusRef = db.doc(P.botStatus(workspaceId, reviewerId));
    const statusSnap = await tx.get(statusRef);
    const status = statusSnap.exists ? statusSnap.data() : {};
    if (reviewerBusyStatus(status, nowMs)) return null;
    const snap = await tx.get(db.collection(P.tickets(workspaceId)).where('reviewerBotId', '==', reviewerId));
    const queued = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((t) => t.status === 'in_review' && t.reviewQueued)
      .sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
    if (!queued.length) return null;
    const next = queued[0];
    tx.set(db.doc(P.ticket(workspaceId, next.id)), {
      reviewerBotId: reviewerId, reviewQueued: false,
      reviewLeaseExpiresAt: new Date(nowMs + REVIEW_LEASE_MS),
      updatedAt: new Date(nowMs),
    }, { merge: true });
    tx.set(statusRef, { activeReviewTicketId: next.id, state: 'reviewing', updatedAt: new Date(nowMs) }, { merge: true });
    return next.id;
  });
  if (!ticketId) return null;
  const ticketSnap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  const inbox = require('./inbox');
  await inbox.enqueue(db, {
    workspaceId, botId: reviewerId,
    eventId: `${workspaceId}_${ticketId}_review_${(ticketSnap.exists && ticketSnap.data().reviewRound) || 1}`,
    type: 'review.requested', ticketId,
    title: 'Review requested',
    body: `${ticketId} is waiting for review`,
    payload: { reviewerBotId: reviewerId },
    nowMs,
  });
  return ticketId;
}

async function submitForReview(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, note, testResults, reviewerBotId = null, nowMs = Date.now() }) {
  await claims.assertLease(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, nowMs });
  const ticketSnap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
  const ticket = ticketSnap.data();
  if (ticket.assigneeBotId && ticket.assigneeBotId !== botId) throw err(403, 'NOT_ASSIGNED', 'Only the working bot can submit');
  if (ticket.status !== 'in_progress') throw err(409, 'NOT_SUBMITTED', 'Review can be requested only after the author finishes and submits the ticket');
  const reviewer = await pickReviewer(db, workspaceId, botId, reviewerBotId);
  const round = (ticket.reviewRound || 0) + 1;
  const headSha = await currentPrHead(db, workspaceId, ticket);
  const handoff = note || { done: 'Submitted for review', next: 'Review', blockers: '' };
  const outcome = await db.runTransaction(async (tx) => {
    await claims.assertLeaseInTx(tx, db, { workspaceId, botId, leaseId, attempt, fencingToken, nowMs });
    const statusSnap = await tx.get(db.doc(P.botStatus(workspaceId, botId)));
    const status = await claims.resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
    const liveTicket = await tx.get(db.doc(P.ticket(workspaceId, ticketId)));
    const wsSnap = await tx.get(db.doc(P.workspace(workspaceId)));
    const poolSnap = status.accountId ? await tx.get(db.doc(P.pool(workspaceId, status.accountId))) : null;
    const reviewerStatusSnap = await tx.get(db.doc(P.botStatus(workspaceId, reviewer.id)));
    const pools = status.accountId
      ? { [status.accountId]: { id: status.accountId, ref: poolSnap.ref, data: poolSnap.exists ? poolSnap.data() : { activeCount: 1, idleBotIds: [] } } }
      : {};
    const ws = wsSnap.exists ? wsSnap.data() : {};
    if (round > 3) {
      tx.set(db.collection(P.handoffs(workspaceId, ticketId)).doc(), {
        done: String(handoff.done), next: String(handoff.next), blockers: 'review round limit',
        branch: liveTicket.exists && liveTicket.data().attempt ? liveTicket.data().attempt.branch : null,
        authorBotId: botId, attempt, createdAt: new Date(nowMs),
      });
      claims.releaseLeaseInTx(tx, db, {
        workspaceId, botId, status, ticketSnap: liveTicket, pools, nowMs, reason: 'Review round limit reached',
        markInterrupted: false, blockTicket: true, notifyOwner: false, ws, nextStatus: 'ready',
      });
      if (ws.ownerUid) {
        tx.set(db.doc(P.outbox(`${workspaceId}_${ticketId}_review_cap`)), {
          eventId: `${workspaceId}_${ticketId}_review_cap`, workspaceId, channel: 'urgent', type: 'needs.owner',
          recipientUid: ws.ownerUid, ticketId, botId, title: 'Review rounds exhausted',
          body: `${ticket.key || ticketId} reached 3 review rounds`, status: 'pending',
          createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
        });
      }
      return { limited: true };
    }
    const cap = ws.reviewWipLimit || DEFAULTS.reviewWipLimit;
    const count = ws.reviewCount || 0;
    if (count >= cap) throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
    tx.set(db.collection(P.handoffs(workspaceId, ticketId)).doc(), {
      done: String(handoff.done), next: String(handoff.next), blockers: String(handoff.blockers || ''),
      branch: liveTicket.exists && liveTicket.data().attempt ? liveTicket.data().attempt.branch : null,
      authorBotId: botId, attempt, createdAt: new Date(nowMs),
    });
    claims.releaseLeaseInTx(tx, db, {
      workspaceId, botId, status, ticketSnap: liveTicket, pools, nowMs, reason: 'released',
      markInterrupted: false, blockTicket: false, notifyOwner: false, ws, nextStatus: 'in_review',
    });
    const reviewerStatus = reviewerStatusSnap.exists ? reviewerStatusSnap.data() : {};
    const busy = reviewerBusyStatus(reviewerStatus, nowMs);
    tx.set(db.doc(P.ticket(workspaceId, ticketId)), {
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
    tx.set(db.doc(P.workspace(workspaceId)), { reviewCount: count + 1, updatedAt: new Date(nowMs) }, { merge: true });
    if (!busy) {
      tx.set(db.doc(P.botStatus(workspaceId, reviewer.id)), {
        activeReviewTicketId: ticketId, state: 'reviewing', updatedAt: new Date(nowMs),
      }, { merge: true });
    }
    return { limited: false, busy };
  });
  if (outcome.limited) throw err(409, 'REVIEW_ROUND_LIMIT', 'Review rounds are capped at 3');
  if (!outcome.busy) {
    const inbox = require('./inbox');
    await inbox.enqueue(db, {
      workspaceId, botId: reviewer.id,
      eventId: `${workspaceId}_${ticketId}_review_${round}`,
      type: 'review.requested', ticketId,
      title: 'Review requested',
      body: `${ticket.key || ticketId} is waiting for review`,
      payload: { reviewerBotId: reviewer.id, authorBotId: botId, reviewRound: round },
      nowMs,
    });
  }
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, action: 'ticket.submit_review', ticketId, detail: { round, reviewerBotId: reviewer.id, queued: outcome.busy, headSha }, nowMs });
  return { released: true, ticketId, reviewRound: round, reviewerBotId: reviewer.id, reviewQueued: outcome.busy, headSha };
}

function assertSubmittedReview(ticket, botId) {
  if (ticket.status !== 'in_review' || !ticket.submittedByBotId || !ticket.reviewerBotId) {
    throw err(409, 'NOT_SUBMITTED', 'Review is allowed only after the author submits the ticket');
  }
  if (ticket.submittedByBotId === botId) throw err(403, 'SELF_REVIEW', 'A different bot must review');
  if (ticket.reviewerBotId !== botId) throw err(403, 'NOT_REVIEWER', 'Only the assigned reviewer can review');
  if (ticket.reviewQueued) throw err(409, 'REVIEW_QUEUED', 'This review is still queued for the assigned reviewer');
}

async function recordTestResults(db, { workspaceId, botId, ticketId, results, nowMs = Date.now() }) {
  const ticketSnap = await loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
  const ticket = ticketSnap.data();
  assertSubmittedReview(ticket, botId);
  const summary = clip(results && (results.summary || results), 2000);
  const command = clip(results && results.command, 400);
  const sha = clip(results && (results.sha || results.headSha), 80);
  if (!summary || !command || typeof (results && results.passed) !== 'boolean') {
    throw err(400, 'TEST_RESULTS_REQUIRED', 'Test evidence needs command, pass/fail, and a summary');
  }
  if (ticket.currentPrId && !sha) throw err(400, 'TEST_RESULTS_REQUIRED', 'Test evidence needs the commit SHA');
  const passed = results.passed === true;
  const record = {
    summary, command, passed, sha: sha || ticket.submissionHeadSha || null,
    logArtifact: clip(results && (results.logArtifact || results.log), 400) || null,
    recordedBy: botId, reviewRound: ticket.reviewRound || 0,
    headSha: sha || ticket.submissionHeadSha || null, createdAt: new Date(nowMs),
  };
  await db.doc(P.ticket(workspaceId, ticketId)).set({ testResults: record, updatedAt: new Date(nowMs) }, { merge: true });
  await db.collection(P.reviews(workspaceId, ticketId)).add({ ...record, kind: 'tests' });
  await writeAudit(db, { workspaceId, actorType: 'bot', actorId: botId, action: 'ticket.test_results', ticketId, detail: { passed, round: record.reviewRound }, nowMs });
  return { ok: true, testResults: record };
}

function assertApprovalBinding(ticket, headSha) {
  if (!ticket.testResults || !ticket.testResults.summary || !ticket.testResults.command) throw err(409, 'TEST_RESULTS_REQUIRED', 'Test results are required');
  if (ticket.testResults.passed !== true) throw err(409, 'TESTS_FAILED', 'Failed tests cannot be approved');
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
  if (ticket.currentPrId) {
    const prSnap = await db.doc(P.pr(workspaceId, ticket.currentPrId)).get();
    const pr = prSnap.exists ? prSnap.data() : {};
    const live = pr.liveHeadSha || pr.headSha || null;
    if (live && headSha && live !== headSha) throw err(409, 'STALE_SHA', 'Live PR head changed');
    const preview = pr.previewStatus || pr.ciStatus || null;
    if (preview && preview !== 'success' && preview !== 'ready') {
      throw err(409, 'CI_NOT_GREEN', 'Live CI or Netlify preview is not green');
    }
  }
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
  submitForReview, recordTestResults, approveReview, requestReviewChanges, listReviews, assignReview,
  invalidateIfShaChanged, currentPrHead, pickReviewer, assertSubmittedReview, sweepReviewLeases, assignQueuedReview,
};
