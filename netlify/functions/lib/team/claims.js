// Atomic Team claims, leases, heartbeats and fencing. Admin SDK only.
// Bots call this through the Netlify server after token verification; they never
// receive Firebase credentials. One active work ticket per bot. Claims are
// balanced so the next ticket goes to an idle bot in the least-loaded account.
const crypto = require('crypto');
const P = require('./paths');
const { DEFAULTS, PRIORITY_RANK } = require('./defaults');
const { hashToken, newFencingToken, toMs } = require('./tokens');
const { outboxRecord, writeOutbox, startEventId, expireEventId, completeEventId } = require('./outbox');
const { canAccessTicket, isPersonalTicket } = require('./access');

const PERSONAL_MARKER = 'personal';

function leaseExpired(status, nowMs) {
  if (!status) return false;
  if (!status.leaseId && status.activeTicketId !== PERSONAL_MARKER) return false;
  const exp = toMs(status.leaseExpiresAt);
  const maxUntil = toMs(status.leaseMaxUntil);
  return (exp != null && exp <= nowMs) || (maxUntil != null && maxUntil <= nowMs);
}

async function resolveBotStatus(db, workspaceId, botId, status, tx = null) {
  if (!status || status.activeTicketId !== PERSONAL_MARKER) return status;
  const ref = db.doc(P.botWorkSecret(workspaceId, botId));
  const snap = tx ? await tx.get(ref) : await ref.get();
  if (!snap.exists) return { ...status, activeTicketId: null, leaseId: null };
  return { ...status, activeTicketId: snap.data().activeTicketId, leaseId: snap.data().leaseId };
}

const err = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });
const IDEMPOTENCY_TTL_MS = 24 * 3600 * 1000;

const stableStringify = (value) => {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
};
const payloadHash = (payload) => hashToken(stableStringify(payload || {}));
const idempotencyId = (callerId, key) => hashToken(`${callerId}\n${key}`);

const settingsOf = (ws) => ({ ...DEFAULTS, ...((ws && ws.settings) || {}) });
const leaseMsOf = (settings) => {
  const min = (settings.leaseMinMinutes || 30) * 60000;
  const max = (settings.leaseMaxMinutes || 60) * 60000;
  const n = (settings.leaseMinutes || 45) * 60000;
  return Math.min(max, Math.max(min, n));
};

const roleCardAllows = (card, ticket) => {
  if (!card) return true;
  if ((card.denyProjects || []).includes(ticket.projectId)) return false;
  if ((card.projects || []).length && !card.projects.includes(ticket.projectId)) return false;
  if ((card.ticketTypes || []).length && !card.ticketTypes.includes(ticket.kind || 'code')) return false;
  const labels = ticket.labels || [];
  if ((card.denyLabels || []).some((l) => labels.includes(l))) return false;
  if ((card.labels || []).length && !labels.some((l) => card.labels.includes(l))) return false;
  return true;
};

const isPersonal = (ticket) => (ticket.labels || []).includes('personal');

async function requireIdempotency(key) {
  if (!key || typeof key !== 'string' || key.length < 8 || key.length > 200) {
    throw err(400, 'IDEMPOTENCY_REQUIRED', 'Mutating Team requests require an Idempotency-Key');
  }
}

async function readIdempotent(tx, db, callerId, key, hash) {
  const ref = db.doc(P.idempotency(idempotencyId(callerId, key)));
  const snap = await tx.get(ref);
  if (!snap.exists) return { ref, hit: null };
  const data = snap.data();
  if (data.payloadHash !== hash) throw err(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key reused with a different payload');
  return { ref, hit: data.result };
}

function writeIdempotent(tx, ref, { callerId, workspaceId, key, hash, action, result, nowMs }) {
  tx.set(ref, {
    callerId, workspaceId, key, payloadHash: hash, action, result,
    createdAt: new Date(nowMs), expiresAt: new Date(nowMs + IDEMPOTENCY_TTL_MS),
  });
}


function busyWithLiveLease(status, nowMs) {
  if (!status) return false;
  if (status.activeReviewTicketId) return true;
  if (!status.activeTicketId) return false;
  return !leaseExpired(status, nowMs);
}

async function loadWorkspaceBundle(tx, db, workspaceId, botId) {
  const wsRef = db.doc(P.workspace(workspaceId));
  const botRef = db.doc(P.member(workspaceId, botId));
  const statusRef = db.doc(P.botStatus(workspaceId, botId));
  const [wsSnap, botSnap, statusSnap] = await Promise.all([tx.get(wsRef), tx.get(botRef), tx.get(statusRef)]);
  if (!wsSnap.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  if (!botSnap.exists || botSnap.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot is not a workspace member');
  const ws = wsSnap.data();
  const bot = botSnap.data();
  if (ws.status !== 'active') throw err(409, 'WORKSPACE_PAUSED', 'Workspace is not active');
  if (bot.status !== 'active') throw err(403, 'BOT_DISABLED', 'Bot is disabled in this workspace');
  if (bot.role === 'viewer') throw err(403, 'NOT_ELIGIBLE', 'Viewer bots cannot claim tickets');
  const status = statusSnap.exists ? statusSnap.data() : null;
  if (!status) throw err(409, 'BOT_STATUS_MISSING', 'Bot status record missing');
  if (status.paused || bot.status === 'disabled') throw err(409, 'BOT_PAUSED', 'Bot is paused');
  return { ws, bot, status, wsRef, botRef, statusRef };
}

async function loadPoolsAndBots(tx, db, workspaceId) {
  const poolSnap = await tx.get(db.collection(P.pools(workspaceId)));
  const statusSnap = await tx.get(db.collection(P.botStatusCol(workspaceId)));
  const memberSnap = await tx.get(db.collection(P.members(workspaceId)));
  const pools = {};
  poolSnap.docs.forEach((d) => { pools[d.id] = { id: d.id, ref: d.ref, data: d.data() }; });
  const statuses = {};
  statusSnap.docs.forEach((d) => { statuses[d.id] = { id: d.id, ref: d.ref, data: d.data() }; });
  const members = {};
  memberSnap.docs.forEach((d) => { members[d.id] = { id: d.id, ref: d.ref, data: d.data() }; });
  return { pools, statuses, members };
}

function poolActiveCount(pool, statuses, nowMs, ignoreBotId) {
  let n = 0;
  Object.values(statuses).forEach((s) => {
    if (s.data.accountId !== pool.id) return;
    if (ignoreBotId && s.id === ignoreBotId) return;
    if (s.data.activeTicketId && !leaseExpired(s.data, nowMs)) n += 1;
    else if (s.data.activeReviewTicketId) n += 1;
  });
  return n;
}

function idleEligibleBots(members, statuses, ticket, nowMs) {
  return Object.values(members).filter((m) => {
    if (m.data.type !== 'bot' || m.data.status !== 'active') return false;
    if (m.data.role === 'viewer') return false;
    const st = statuses[m.id] && statuses[m.id].data;
    if (!st || st.paused) return false;
    if (busyWithLiveLease(st, nowMs)) return false;
    if (ticket && !roleCardAllows(m.data.roleCard, ticket)) return false;
    if (ticket && ticket.assigneeBotId && ticket.assigneeBotId !== m.id) return false;
    return true;
  });
}

function assertBalancing({ bot, pools, statuses, members, ticket, nowMs, override }) {
  if (override) return;
  const accountId = bot.accountId;
  const mine = poolActiveCount({ id: accountId }, statuses, nowMs, null);
  const eligible = idleEligibleBots(members, statuses, ticket, nowMs);
  const poolsWithIdle = new Set(eligible.map((b) => b.data.accountId));
  poolsWithIdle.add(accountId);
  let min = Infinity;
  poolsWithIdle.forEach((id) => {
    const pool = pools[id];
    if (pool && (pool.data.paused || require('./usage').poolUnavailable(pool.data, nowMs))) return;
    const count = poolActiveCount({ id }, statuses, nowMs, null);
    if (count < min) min = count;
  });
  if (!Number.isFinite(min)) min = mine;
  if (mine > min) {
    throw err(409, 'NOT_YOUR_TURN', 'Another account has fewer active tickets', { minActive: min, yours: mine });
  }
}

function ticketClaimable(ticket, botId) {
  if (!ticket) return false;
  if (ticket.status !== 'ready') return false;
  if (ticket.blocked) return false;
  if (isPersonal(ticket) && ticket.assigneeBotId !== botId) return false;
  if (ticket.assigneeBotId && ticket.assigneeBotId !== botId) return false;
  return true;
}

function sortTickets(tickets, botId) {
  return tickets.slice().sort((a, b) => {
    const aMine = a.data.assigneeBotId === botId || a.data.preferredBotId === botId ? 0 : 1;
    const bMine = b.data.assigneeBotId === botId || b.data.preferredBotId === botId ? 0 : 1;
    if (aMine !== bMine) return aMine - bMine;
    const aImp = a.data.important ? 0 : 1;
    const bImp = b.data.important ? 0 : 1;
    if (aImp !== bImp) return aImp - bImp;
    const pr = (PRIORITY_RANK[a.data.priority] ?? 9) - (PRIORITY_RANK[b.data.priority] ?? 9);
    if (pr) return pr;
    const rank = (a.data.rank || 0) - (b.data.rank || 0);
    if (rank) return rank;
    return (toMs(a.data.createdAt) || 0) - (toMs(b.data.createdAt) || 0);
  });
}

function applyPoolDelta(tx, poolEntry, { activeDelta = 0, idleAdd = null, idleRemove = null, nowMs }) {
  if (!poolEntry) return;
  const idle = new Set(poolEntry.data.idleBotIds || []);
  if (idleAdd) idle.add(idleAdd);
  if (idleRemove) idle.delete(idleRemove);
  const activeCount = Math.max(0, (poolEntry.data.activeCount || 0) + activeDelta);
  tx.set(poolEntry.ref, {
    activeCount, idleBotIds: [...idle], idleBotCount: idle.size,
    updatedAt: new Date(nowMs), version: (poolEntry.data.version || 1) + 1,
  }, { merge: true });
  poolEntry.data.activeCount = activeCount;
  poolEntry.data.idleBotIds = [...idle];
}

function releaseLeaseInTx(tx, db, { workspaceId, botId, status, ticketSnap, pools, nowMs, reason, markInterrupted, blockTicket, notifyOwner, ws, nextStatus = null }) {
  const ticketId = status.activeTicketId;
  const attempt = ticketSnap && ticketSnap.exists && ticketSnap.data().attempt ? ticketSnap.data().attempt.number : 0;
  const leaseId = status.leaseId;
  if (ticketSnap && ticketSnap.exists) {
    const t = ticketSnap.data();
    const next = {
      status: nextStatus || (t.status === 'in_progress' ? 'ready' : t.status),
      assigneeBotId: t.assigneeBotId === botId ? null : t.assigneeBotId,
      attempt: t.attempt,
      interrupted: markInterrupted ? true : !!t.interrupted,
      updatedAt: new Date(nowMs),
      version: (t.version || 1) + 1,
    };
    if (blockTicket) {
      next.blocked = true;
      next.blockedReason = reason || 'Repeated lease failure';
    }
    if (markInterrupted) next.failureCount = (t.failureCount || 0) + 1;
    tx.set(ticketSnap.ref, next, { merge: true });
  }
  tx.set(db.doc(P.botStatus(workspaceId, botId)), {
    activeTicketId: null, leaseId: null, leaseKind: null, leaseExpiresAt: null, leaseMaxUntil: null,
    state: markInterrupted ? 'offline' : 'idle', updatedAt: new Date(nowMs), version: (status.version || 1) + 1,
  }, { merge: true });
  tx.set(db.doc(P.botWorkSecret(workspaceId, botId)), { activeTicketId: null, leaseId: null, updatedAt: new Date(nowMs) }, { merge: true });
  if (leaseId) {
    tx.set(db.doc(P.lease(workspaceId, leaseId)), { status: markInterrupted ? 'expired' : 'released', updatedAt: new Date(nowMs) }, { merge: true });
    tx.set(db.doc(P.leaseSecret(leaseId)), { status: markInterrupted ? 'expired' : 'released' }, { merge: true });
  }
  const poolEntry = pools[status.accountId];
  applyPoolDelta(tx, poolEntry, { activeDelta: ticketId ? -1 : 0, idleAdd: botId, nowMs });
  if (notifyOwner && ws) {
    const ticket = ticketSnap && ticketSnap.exists ? ticketSnap.data() : {};
    const urgent = ticket.priority === 'urgent' || (ticket.failureCount || 0) + (markInterrupted ? 1 : 0) >= 2;
    const type = markInterrupted ? (urgent ? 'urgent.interrupted' : 'lease.expired') : 'ticket.released';
    const eventId = markInterrupted ? expireEventId(workspaceId, ticketId, attempt) : `${workspaceId}_${ticketId}_release_${attempt}_${nowMs}`;
    writeOutbox(tx, db, outboxRecord({
      eventId, workspaceId, type, recipientUid: ws.ownerUid, ticketId, botId,
      title: markInterrupted ? 'Bot lease expired' : 'Ticket released',
      body: isPersonalTicket(ticket)
        ? `${botId} ${markInterrupted ? 'lost' : 'released'} a personal ticket`
        : `${botId} ${markInterrupted ? 'lost' : 'released'} ${ticket.key || ticketId}`,
      payload: { reason: reason || null, attempt }, nowMs, notificationSettings: ws.notificationSettings || (ws.settings && ws.settings.notifications),
    }));
  }
}

function expiredBots(statuses, nowMs) {
  return Object.values(statuses).filter((s) => s.data.activeTicketId && leaseExpired(s.data, nowMs));
}

async function readTicketsById(tx, db, workspaceId, ids) {
  const out = {};
  for (const id of [...new Set(ids.filter(Boolean))]) {
    const snap = await tx.get(db.doc(P.ticket(workspaceId, id)));
    out[id] = snap;
  }
  return out;
}

async function readDependencies(tx, db, workspaceId, tickets) {
  const ids = [];
  tickets.forEach((t) => (t.blockedByIds || []).forEach((id) => ids.push(id)));
  return readTicketsById(tx, db, workspaceId, ids);
}

function depsOk(ticket, depSnaps) {
  return (ticket.blockedByIds || []).every((id) => depSnaps[id] && depSnaps[id].exists && depSnaps[id].data().status === 'done');
}

function assertClaimTarget({ ticket, bot, depSnaps, pool, allowInProgress = false, ignoreAssignee = false }) {
  if (!ticket) throw err(404, 'NOT_FOUND', 'Ticket not found');
  if (!canAccessTicket({ type: 'bot', id: bot.id }, ticket)) throw err(404, 'NOT_FOUND', 'Ticket not found');
  const statusOk = ticket.status === 'ready' || (allowInProgress && ticket.status === 'in_progress');
  if (!statusOk || ticket.blocked) throw err(409, 'TICKET_NOT_CLAIMABLE', 'Ticket is not claimable');
  if (!ignoreAssignee && ticket.assigneeBotId && ticket.assigneeBotId !== bot.id) {
    throw err(409, 'TICKET_NOT_CLAIMABLE', 'Ticket is not claimable');
  }
  if (!roleCardAllows(bot.roleCard, ticket)) throw err(403, 'NOT_ELIGIBLE', 'Ticket is outside this bot role card');
  if (!depsOk(ticket, depSnaps)) throw err(409, 'TICKET_BLOCKED', 'Ticket dependencies are not done');
  if (pool && pool.data && pool.data.paused) throw err(409, 'POOL_PAUSED', 'Account pool is paused');
  if (pool && pool.data && require('./usage').poolUnavailable(pool.data, Date.now())) throw err(409, 'ACCOUNT_UNAVAILABLE', 'Account is out of usage');
}

function pickFromReady({ ticketId, ticketSnaps, readyDocs, botId, bot, depSnaps }) {
  if (ticketId) {
    const snap = ticketSnaps[ticketId];
    if (!snap || !snap.exists) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const ticket = snap.data();
    if (!canAccessTicket({ type: 'bot', id: botId }, ticket)) throw err(404, 'NOT_FOUND', 'Ticket not found');
    if (!ticketClaimable(ticket, botId)) throw err(409, 'TICKET_NOT_CLAIMABLE', 'Ticket is not claimable');
    if (!roleCardAllows(bot.roleCard, ticket)) throw err(403, 'NOT_ELIGIBLE', 'Ticket is outside this bot role card');
    if (!depsOk(ticket, depSnaps)) throw err(409, 'TICKET_BLOCKED', 'Ticket dependencies are not done');
    return { id: snap.id, ref: snap.ref, data: ticket };
  }
  const candidates = [];
  readyDocs.forEach((doc) => {
    const data = doc.data();
    if (!canAccessTicket({ type: 'bot', id: botId }, data)) return;
    if (!ticketClaimable(data, botId)) return;
    if (!roleCardAllows(bot.roleCard, data)) return;
    if (!depsOk(data, depSnaps)) return;
    candidates.push({ id: doc.id, ref: doc.ref, data });
  });
  const ordered = sortTickets(candidates, botId);
  if (!ordered.length) throw err(409, 'NOTHING_AVAILABLE', 'No eligible Ready ticket');
  return ordered[0];
}

function cleanupExpiredInTx(tx, db, { workspaceId, expired, ticketSnaps, pools, ws, nowMs }) {
  expired.forEach((entry) => {
    const status = entry.data;
    const ticketSnap = ticketSnaps[status.activeTicketId];
    const failures = ticketSnap && ticketSnap.exists ? (ticketSnap.data().failureCount || 0) + 1 : 1;
    const urgent = ticketSnap && ticketSnap.exists && ticketSnap.data().priority === 'urgent';
    releaseLeaseInTx(tx, db, {
      workspaceId, botId: entry.id, status, ticketSnap, pools, nowMs,
      reason: 'lease expired', markInterrupted: true, blockTicket: urgent || failures >= 2,
      notifyOwner: true, ws,
    });
    entry.data = { ...status, activeTicketId: null, leaseId: null, leaseExpiresAt: null, state: 'offline' };
  });
}

async function claimInternal(db, opts) {
  const {
    workspaceId, botId, ticketId = null, idempotencyKey, callerId, nowMs = Date.now(),
    balanceOverride = false, assignedBy = null,
  } = opts;
  await requireIdempotency(idempotencyKey);
  const action = ticketId ? (assignedBy ? 'assign' : 'claim') : 'claim_next';
  const payload = { workspaceId, botId, ticketId, balanceOverride: !!balanceOverride, assignedBy: assignedBy || null };
  const hash = payloadHash(payload);
  const fencingToken = newFencingToken();
  const leaseId = crypto.randomBytes(12).toString('hex');

  const result = await db.runTransaction(async (tx) => {
    const idem = await readIdempotent(tx, db, callerId || botId, idempotencyKey, hash);
    if (idem.hit) return idem.hit;

    const bundle = await loadWorkspaceBundle(tx, db, workspaceId, botId);
    const { pools, statuses, members } = await loadPoolsAndBots(tx, db, workspaceId);
    const expired = expiredBots(statuses, nowMs);
    for (const entry of expired) {
      entry.data = await resolveBotStatus(db, workspaceId, entry.id, entry.data, tx);
    }
    const expiredTicketIds = expired.map((s) => s.data.activeTicketId);
    const readySnap = ticketId ? null : await tx.get(db.collection(P.tickets(workspaceId)).where('status', '==', 'ready'));
    const ticketSnaps = await readTicketsById(tx, db, workspaceId, ticketId ? [ticketId, ...expiredTicketIds] : expiredTicketIds);
    const readyDocs = ticketId ? [] : readySnap.docs;
    const depSnaps = await readDependencies(tx, db, workspaceId, [
      ...(ticketId && ticketSnaps[ticketId] && ticketSnaps[ticketId].exists ? [ticketSnaps[ticketId].data()] : []),
      ...readyDocs.map((d) => d.data()),
    ]);

    // All reads are done. Cleanup writes may follow.
    cleanupExpiredInTx(tx, db, { workspaceId, expired, ticketSnaps, pools, ws: bundle.ws, nowMs });
    const live = statuses[botId] ? statuses[botId].data : bundle.status;
    if (busyWithLiveLease(live, nowMs)) throw err(409, 'BOT_BUSY', 'Bot already holds an active ticket or review');

    const poolEntry = pools[bundle.bot.accountId];
    if (poolEntry && poolEntry.data.paused) throw err(409, 'POOL_PAUSED', 'Account pool is paused');
    if (poolEntry && require('./usage').poolUnavailable(poolEntry.data, nowMs)) throw err(409, 'ACCOUNT_UNAVAILABLE', 'Account is out of usage');

    const settings = settingsOf(bundle.ws);
    const reviewFull = (bundle.ws.reviewCount || 0) >= (bundle.ws.reviewWipLimit || settings.reviewWipLimit);
    if (reviewFull && !ticketId) {
      const anyCode = readyDocs.some((d) => (d.data().kind || 'code') === 'code' && ticketClaimable(d.data(), botId));
      if (anyCode) throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
    }

    if (ticketId && ticketSnaps[ticketId] && ticketSnaps[ticketId].exists) {
      assertClaimTarget({
        ticket: { id: ticketId, ...ticketSnaps[ticketId].data() },
        bot: { id: botId, ...bundle.bot },
        depSnaps, pool: poolEntry,
      });
    }
    const picked = pickFromReady({ ticketId, ticketSnaps, readyDocs, botId, bot: bundle.bot, depSnaps });
    if ((picked.data.kind || 'code') === 'code' && reviewFull) {
      throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
    }

    assertBalancing({
      bot: bundle.bot, pools, statuses, members, ticket: picked.data, nowMs, override: !!balanceOverride,
    });

    const attemptNumber = ((picked.data.attempt && picked.data.attempt.number) || 0) + 1;
    const leaseMs = leaseMsOf(settings);
    const maxMs = (settings.maxLeaseMinutes || 240) * 60000;
    const expiresAt = new Date(nowMs + leaseMs);
    const maxUntil = new Date(nowMs + maxMs);
    const branch = `bot/${picked.data.key}/attempt-${attemptNumber}`;
    const attempt = {
      number: attemptNumber, leaseId, botId, branch, baseCommit: picked.data.targetBranch || 'main',
      startedAt: new Date(nowMs),
    };

    tx.set(picked.ref, {
      status: 'in_progress', assigneeBotId: botId, interrupted: false, waitingForReviewSlot: false,
      nextUp: false, nextUpReason: null,
      attempt, updatedAt: new Date(nowMs), version: (picked.data.version || 1) + 1,
    }, { merge: true });
    const personalWork = isPersonalTicket(picked.data);
    tx.set(bundle.statusRef, {
      activeTicketId: personalWork ? PERSONAL_MARKER : picked.id,
      activeReviewTicketId: null,
      leaseId: personalWork ? null : leaseId,
      leaseKind: 'work',
      leaseExpiresAt: expiresAt, leaseMaxUntil: maxUntil, lastHeartbeatAt: new Date(nowMs),
      lastProgressAt: new Date(nowMs), state: 'working', updatedAt: new Date(nowMs),
      version: (live.version || 1) + 1, accountId: bundle.bot.accountId,
    }, { merge: true });
    tx.set(db.doc(P.botWorkSecret(workspaceId, botId)), {
      workspaceId, botId, activeTicketId: picked.id, leaseId, updatedAt: new Date(nowMs),
    });
    tx.set(db.doc(P.lease(workspaceId, leaseId)), {
      workspaceId, leaseId, ticketId: picked.id, botId, accountId: bundle.bot.accountId, kind: 'work',
      attempt: attemptNumber, status: 'active', expiresAt, maxUntil, createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs), version: 1, balanceOverride: !!balanceOverride, assignedBy: assignedBy || null,
    });
    tx.set(db.doc(P.leaseSecret(leaseId)), {
      workspaceId, leaseId, ticketId: picked.id, botId, attempt: attemptNumber,
      fencingTokenHash: hashToken(fencingToken), status: 'active', expiresAt, maxUntil, createdAt: new Date(nowMs),
    });
    if (statuses[botId]) statuses[botId].data = { ...live, activeTicketId: picked.id, leaseExpiresAt: expiresAt, leaseMaxUntil: maxUntil };
    applyPoolDelta(tx, poolEntry, { activeDelta: 1, idleRemove: botId, nowMs });

    if (settings.notifications ? settings.notifications.startAlerts !== false : true) {
      writeOutbox(tx, db, outboxRecord({
        eventId: startEventId(workspaceId, picked.id, attemptNumber),
        workspaceId, type: 'ticket.started', recipientUid: bundle.ws.ownerUid, ticketId: picked.id, botId,
        title: 'Bot started a ticket',
        body: isPersonalTicket(picked.data)
          ? `${bundle.bot.displayName || botId} started a personal ticket`
          : (picked.data.nextUp
            ? `${bundle.bot.displayName || botId} started '${picked.data.title}'`
            : `${bundle.bot.displayName || botId} started ${picked.data.key}`),
        payload: { attempt: attemptNumber, branch }, nowMs,
        notificationSettings: bundle.ws.notificationSettings || settings.notifications,
      }));
    }

    const out = {
      ticketId: picked.id, key: picked.data.key, attempt: attemptNumber, leaseId, fencingToken,
      branch, leaseExpiresAt: expiresAt.toISOString(), leaseMaxUntil: maxUntil.toISOString(),
      requirementsVersion: picked.data.requirementsVersion || 1, balanceOverride: !!balanceOverride,
    };
    writeIdempotent(tx, idem.ref, { callerId: callerId || botId, workspaceId, key: idempotencyKey, hash, action, result: out, nowMs });
    return out;
  });
  return result;
}

async function wakeAssigned(db, opts, result) {
  if (result && result.ticketId) {
    try {
      const ticketSnap = await db.doc(P.ticket(opts.workspaceId, result.ticketId)).get();
      result.projectProfile = await require('./profile').profileForTicket(db, opts.workspaceId, ticketSnap.exists ? ticketSnap.data() : null);
    } catch (e) { result.projectProfile = null; }
  }
  try {
    const inbox = require('./inbox');
    const ticketId = result && result.ticketId;
    const attempt = (result && result.attempt) || 1;
    await inbox.enqueue(db, {
      workspaceId: opts.workspaceId, botId: opts.botId,
      eventId: `${opts.workspaceId}_${ticketId}_work_${attempt}`,
      type: 'work.assigned', ticketId,
      title: 'New work assigned',
      body: 'A ticket was assigned to this bot',
      payload: { attempt, previousBotId: (result && result.previousBotId) || opts.previousBotId || null },
      nowMs: opts.nowMs || Date.now(),
    });
  } catch (e) { /* wake stays best-effort so a down bot URL cannot undo a claim */ }
  return result;
}

async function claimNext(db, opts) { return wakeAssigned(db, opts, await claimInternal(db, { ...opts, ticketId: null })); }
async function claimTicket(db, opts) {
  if (!opts.ticketId) throw err(400, 'BAD_REQUEST', 'ticketId required');
  return wakeAssigned(db, opts, await claimInternal(db, opts));
}
async function assignTicket(db, opts) {
  if (!opts.ticketId || !opts.assignedBy) throw err(400, 'BAD_REQUEST', 'ticketId and assignedBy required');
  return wakeAssigned(db, opts, await claimInternal(db, { ...opts, balanceOverride: !!opts.balanceOverride }));
}

async function reassignLiveTicket(db, { workspaceId, ticketId, botId, assignedBy, nowMs = Date.now() }) {
  if (!ticketId || !botId || !assignedBy) throw err(400, 'BAD_REQUEST', 'ticketId, botId, and assignedBy required');
  const fencingToken = newFencingToken();
  const leaseId = crypto.randomBytes(12).toString('hex');
  return db.runTransaction(async (tx) => {
    const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const ticket = ticketSnap.data();
    if (!canAccessTicket({ type: 'human', id: assignedBy }, ticket)) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const sourceBotId = ticket.assigneeBotId || null;
    const sourceStatusRef = sourceBotId ? db.doc(P.botStatus(workspaceId, sourceBotId)) : null;
    const sourceStatusSnap = sourceStatusRef ? await tx.get(sourceStatusRef) : null;
    const sourceStatus = sourceStatusSnap && sourceStatusSnap.exists
      ? await resolveBotStatus(db, workspaceId, sourceBotId, sourceStatusSnap.data(), tx)
      : null;
    const target = await loadWorkspaceBundle(tx, db, workspaceId, botId);
    const { pools, statuses } = await loadPoolsAndBots(tx, db, workspaceId);
    const depSnaps = await readDependencies(tx, db, workspaceId, [ticket]);
    const sourceHoldsThis = !!(sourceStatus && sourceStatus.activeTicketId === ticketId);
    const sourceTicketSnap = sourceHoldsThis ? ticketSnap : null;
    const liveTarget = statuses[botId] ? statuses[botId].data : target.status;
    const targetBusy = busyWithLiveLease(liveTarget, nowMs) && !(sourceHoldsThis && sourceBotId === botId);
    if (targetBusy) throw err(409, 'BOT_BUSY', 'Bot already holds an active ticket or review');
    const targetPool = pools[target.bot.accountId];
    assertClaimTarget({
      ticket: { id: ticketId, ...ticket },
      bot: { id: botId, ...target.bot },
      depSnaps, pool: targetPool, allowInProgress: sourceHoldsThis, ignoreAssignee: true,
    });
    if (!sourceHoldsThis && ticket.status === 'in_progress') throw err(409, 'TICKET_NOT_CLAIMABLE', 'Ticket is not claimable');
    const reviewSettings = settingsOf(target.ws);
    const reviewFull = (target.ws.reviewCount || 0) >= (target.ws.reviewWipLimit || reviewSettings.reviewWipLimit);
    if ((ticket.kind || 'code') === 'code' && reviewFull) throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
    if (sourceHoldsThis) {
      releaseLeaseInTx(tx, db, {
        workspaceId, botId: sourceBotId, status: sourceStatus, ticketSnap: sourceTicketSnap, pools, nowMs,
        reason: 'reassigned by owner', markInterrupted: false, blockTicket: false, notifyOwner: false, ws: target.ws,
      });
    } else {
      tx.set(ticketRef, {
        status: ticket.status === 'in_progress' ? 'ready' : ticket.status,
        assigneeBotId: null, updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1,
      }, { merge: true });
    }
    const settings = settingsOf(target.ws);
    const attemptNumber = ((ticket.attempt && ticket.attempt.number) || 0) + 1;
    const leaseMs = leaseMsOf(settings);
    const maxMs = (settings.maxLeaseMinutes || 240) * 60000;
    const expiresAt = new Date(nowMs + leaseMs);
    const maxUntil = new Date(nowMs + maxMs);
    const branch = `bot/${ticket.key}/attempt-${attemptNumber}`;
    const attempt = {
      number: attemptNumber, leaseId, botId, branch, baseCommit: ticket.targetBranch || 'main',
      startedAt: new Date(nowMs),
    };
    tx.set(ticketRef, {
      status: 'in_progress', assigneeBotId: botId, interrupted: false, waitingForReviewSlot: false,
      attempt, updatedAt: new Date(nowMs), version: (ticket.version || 1) + 2,
    }, { merge: true });
    const personalWork = isPersonalTicket(ticket);
    tx.set(target.statusRef, {
      activeTicketId: personalWork ? PERSONAL_MARKER : ticketId,
      activeReviewTicketId: null,
      leaseId: personalWork ? null : leaseId,
      leaseKind: 'work',
      leaseExpiresAt: expiresAt, leaseMaxUntil: maxUntil, lastHeartbeatAt: new Date(nowMs),
      lastProgressAt: new Date(nowMs), state: 'working', updatedAt: new Date(nowMs),
      version: (liveTarget.version || 1) + 1, accountId: target.bot.accountId,
    }, { merge: true });
    tx.set(db.doc(P.botWorkSecret(workspaceId, botId)), {
      workspaceId, botId, activeTicketId: ticketId, leaseId, updatedAt: new Date(nowMs),
    });
    tx.set(db.doc(P.lease(workspaceId, leaseId)), {
      workspaceId, leaseId, ticketId, botId, accountId: target.bot.accountId, kind: 'work',
      attempt: attemptNumber, status: 'active', expiresAt, maxUntil, createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs), version: 1, balanceOverride: true, assignedBy,
    });
    tx.set(db.doc(P.leaseSecret(leaseId)), {
      workspaceId, leaseId, ticketId, botId, attempt: attemptNumber,
      fencingTokenHash: hashToken(fencingToken), status: 'active', expiresAt, maxUntil, createdAt: new Date(nowMs),
    });
    if (targetPool) applyPoolDelta(tx, targetPool, { activeDelta: 1, idleRemove: botId, nowMs });
    return {
      ticketId, key: ticket.key, attempt: attemptNumber, leaseId, fencingToken,
      branch, leaseExpiresAt: expiresAt.toISOString(), leaseMaxUntil: maxUntil.toISOString(),
      previousBotId: sourceBotId, key: ticket.key, title: ticket.title, status: 'in_progress',
      repo: ticket.repo || null,
    };
  }).then(async (result) => {
    const assigned = await wakeAssigned(db, { workspaceId, botId, nowMs }, result);
    if (result.previousBotId && result.previousBotId !== botId) {
      try {
        const inbox = require('./inbox');
        await inbox.enqueue(db, {
          workspaceId, botId: result.previousBotId,
          eventId: `${workspaceId}_${result.ticketId}_unassigned_${result.attempt}_${result.previousBotId}`,
          type: 'work.unassigned', ticketId: result.ticketId,
          title: 'Ticket unassigned',
          body: 'Stop and checkpoint. This ticket was reassigned.',
          payload: { previousBotId: result.previousBotId, assignedBotId: botId },
          nowMs,
        });
      } catch (e) { /* wake stays best-effort */ }
    }
    return assigned;
  });
}

async function heartbeat(db, { workspaceId, botId, leaseId, attempt, fencingToken, nowMs = Date.now() }) {
  return db.runTransaction(async (tx) => {
    const statusRef = db.doc(P.botStatus(workspaceId, botId));
    const statusSnap = await tx.get(statusRef);
    if (!statusSnap.exists) throw err(404, 'BOT_NOT_FOUND', 'Bot status missing');
    const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
    if (status.leaseId !== leaseId) throw err(409, 'LEASE_MISMATCH', 'Lease is not active for this bot');
    if (leaseExpired(status, nowMs)) throw err(409, 'LEASE_EXPIRED', 'Lease expired');
    const secretSnap = await tx.get(db.doc(P.leaseSecret(leaseId)));
    if (!secretSnap.exists || secretSnap.data().status !== 'active') throw err(409, 'LEASE_EXPIRED', 'Lease is not active');
    const secret = secretSnap.data();
    if (secret.botId !== botId || secret.workspaceId !== workspaceId) throw err(403, 'FENCING_MISMATCH', 'Lease does not belong to this bot');
    if (secret.attempt !== attempt || secret.fencingTokenHash !== hashToken(fencingToken)) {
      throw err(409, 'FENCING_MISMATCH', 'Attempt or fencing token rejected');
    }
    const wsSnap = await tx.get(db.doc(P.workspace(workspaceId)));
    const settings = settingsOf(wsSnap.exists ? wsSnap.data() : {});
    const minInterval = (settings.heartbeatMinIntervalSec || 300) * 1000;
    const last = toMs(status.lastHeartbeatAt) || 0;
    if (nowMs - last < minInterval) {
      const pause = require('./pause');
      const state = await pause.pauseState(db, workspaceId, botId);
      return { renewed: false, leaseExpiresAt: new Date(toMs(status.leaseExpiresAt)).toISOString(), throttled: true, stop: !!state.paused, pauseReason: state.reason };
    }
    const pause = require('./pause');
    const state = await pause.pauseState(db, workspaceId, botId);
    if (state.paused) {
      return { renewed: false, leaseExpiresAt: new Date(toMs(status.leaseExpiresAt)).toISOString(), throttled: false, stop: true, pauseReason: state.reason };
    }
    const maxUntil = toMs(status.leaseMaxUntil);
    const nextExp = Math.min(nowMs + leaseMsOf(settings), maxUntil || (nowMs + leaseMsOf(settings)));
    if (nextExp <= nowMs) throw err(409, 'LEASE_EXPIRED', 'Maximum lease duration reached');
    tx.set(statusRef, {
      lastHeartbeatAt: new Date(nowMs), leaseExpiresAt: new Date(nextExp), state: 'working',
      updatedAt: new Date(nowMs),
    }, { merge: true });
    tx.set(db.doc(P.lease(workspaceId, leaseId)), { expiresAt: new Date(nextExp), updatedAt: new Date(nowMs) }, { merge: true });
    tx.set(db.doc(P.leaseSecret(leaseId)), { expiresAt: new Date(nextExp) }, { merge: true });
    return { renewed: true, leaseExpiresAt: new Date(nextExp).toISOString(), throttled: false, stop: false, pauseReason: null };
  });
}

async function assertLease(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, nowMs = Date.now() }) {
  const statusSnap = await db.doc(P.botStatus(workspaceId, botId)).get();
  if (!statusSnap.exists) throw err(404, 'BOT_NOT_FOUND', 'Bot status missing');
  const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data());
  if (status.activeTicketId !== ticketId || status.leaseId !== leaseId) throw err(409, 'LEASE_MISMATCH', 'Bot does not hold this ticket');
  if (leaseExpired(status, nowMs)) throw err(409, 'LEASE_EXPIRED', 'Lease expired');
  const secretSnap = await db.doc(P.leaseSecret(leaseId)).get();
  if (!secretSnap.exists || secretSnap.data().status !== 'active') throw err(409, 'LEASE_EXPIRED', 'Lease is not active');
  const secret = secretSnap.data();
  if (secret.attempt !== attempt || secret.fencingTokenHash !== hashToken(fencingToken) || secret.botId !== botId) {
    throw err(409, 'FENCING_MISMATCH', 'Attempt or fencing token rejected');
  }
  return { ok: true, ticketId, leaseId, attempt };
}

async function checkpoint(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, done, next, lastCommit = null, openQuestions = '', branch = null, nowMs = Date.now() }) {
  await assertLease(db, { workspaceId, botId, ticketId, leaseId, attempt, fencingToken, nowMs });
  if (!done || !next) throw err(400, 'CHECKPOINT_REQUIRED', 'Checkpoint requires done and next');
  const ticketSnap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  const ticket = ticketSnap.exists ? ticketSnap.data() : {};
  const record = {
    done: String(done).slice(0, 2000),
    next: String(next).slice(0, 2000),
    lastCommit: lastCommit ? String(lastCommit).slice(0, 80) : null,
    openQuestions: String(openQuestions || '').slice(0, 2000),
    branch: branch || (ticket.attempt && ticket.attempt.branch) || null,
    botId, attempt, createdAt: new Date(nowMs),
  };
  const ref = db.collection(P.checkpoints(workspaceId, ticketId)).doc();
  await ref.set(record);
  await db.doc(P.botStatus(workspaceId, botId)).set({ lastProgressAt: new Date(nowMs), updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.ticket(workspaceId, ticketId)).set({
    lastCheckpoint: { id: ref.id, ...record },
    previousBranch: record.branch,
    previousCommit: record.lastCommit,
    updatedAt: new Date(nowMs),
  }, { merge: true });
  return { checkpointId: ref.id, ...record, released: false };
}

async function resumeTicket(db, { workspaceId, botId, ticketId = null, nowMs = Date.now() }) {
  const statusSnap = await db.doc(P.botStatus(workspaceId, botId)).get();
  if (!statusSnap.exists) throw err(404, 'BOT_NOT_FOUND', 'Bot status missing');
  const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data());
  const heldId = status.activeTicketId;
  if (!heldId) throw err(409, 'NO_TICKET', 'This bot has no ticket to resume');
  if (ticketId && ticketId !== heldId) throw err(409, 'LEASE_MISMATCH', 'Bot does not hold this ticket');
  if (leaseExpired(status, nowMs)) throw err(409, 'LEASE_EXPIRED', 'Lease expired');
  const fencingToken = newFencingToken();
  const leaseId = status.leaseId;
  await db.doc(P.leaseSecret(leaseId)).set({ fencingTokenHash: hashToken(fencingToken), updatedAt: new Date(nowMs) }, { merge: true });
  const ticketSnap = await db.doc(P.ticket(workspaceId, heldId)).get();
  const ticket = ticketSnap.exists ? { id: ticketSnap.id, ...ticketSnap.data() } : null;
  const [checkpointSnap, handoffSnap, reviewSnap] = await Promise.all([
    db.collection(P.checkpoints(workspaceId, heldId)).get(),
    db.collection(P.handoffs(workspaceId, heldId)).get(),
    db.collection(P.reviews(workspaceId, heldId)).get(),
  ]);
  let artifacts = [];
  try {
    const attachments = require('./attachments');
    const listed = await attachments.listScreenshots(db, { workspaceId, ticketId: heldId, caller: { type: 'bot', id: botId } });
    artifacts = listed.attachments || [];
  } catch (e) { artifacts = []; }
  const checkpoints = checkpointSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const last = checkpoints.length ? checkpoints[checkpoints.length - 1] : (ticket && ticket.lastCheckpoint) || null;
  return {
    ticket,
    checkpoints,
    comments: handoffSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    reviews: reviewSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    artifacts,
    leaseId,
    attempt: ticket && ticket.attempt ? ticket.attempt.number : status.attempt || null,
    fencingToken,
    previousBranch: (last && last.branch) || (ticket && ticket.previousBranch) || (ticket && ticket.attempt && ticket.attempt.branch) || null,
    previousCommit: (last && last.lastCommit) || (ticket && ticket.previousCommit) || null,
  };
}

async function releaseLease(db, { workspaceId, botId, leaseId, attempt, fencingToken, idempotencyKey, handoff, nowMs = Date.now(), nextStatus = null }) {
  await requireIdempotency(idempotencyKey);
  if (!handoff || !handoff.done || !handoff.next) throw err(400, 'HANDOFF_REQUIRED', 'Release requires a handoff note with done and next');
  const hash = payloadHash({ workspaceId, botId, leaseId, attempt, handoff });
  return db.runTransaction(async (tx) => {
    const idem = await readIdempotent(tx, db, botId, idempotencyKey, hash);
    if (idem.hit) return idem.hit;
    await assertLeaseInTx(tx, db, { workspaceId, botId, leaseId, attempt, fencingToken, nowMs });
    const statusSnap = await tx.get(db.doc(P.botStatus(workspaceId, botId)));
    const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
    const ticketSnap = await tx.get(db.doc(P.ticket(workspaceId, status.activeTicketId)));
    if (ticketSnap.exists && !canAccessTicket({ type: 'bot', id: botId }, ticketSnap.data())) {
      throw err(404, 'NOT_FOUND', 'Ticket not found');
    }
    const wsSnap = await tx.get(db.doc(P.workspace(workspaceId)));
    const poolSnap = status.accountId ? await tx.get(db.doc(P.pool(workspaceId, status.accountId))) : null;
    const pools = status.accountId
      ? { [status.accountId]: { id: status.accountId, ref: poolSnap.ref, data: poolSnap.exists ? poolSnap.data() : { activeCount: 1, idleBotIds: [] } } }
      : {};
    const handoffRef = db.collection(P.handoffs(workspaceId, status.activeTicketId)).doc();
    tx.set(handoffRef, {
      done: String(handoff.done), next: String(handoff.next), blockers: String(handoff.blockers || ''),
      branch: handoff.branch || (ticketSnap.exists && ticketSnap.data().attempt && ticketSnap.data().attempt.branch) || null,
      prId: handoff.prId || null, authorBotId: botId, attempt, acknowledgedBy: null, createdAt: new Date(nowMs),
    });
    releaseLeaseInTx(tx, db, {
      workspaceId, botId, status, ticketSnap, pools, nowMs, reason: 'released',
      markInterrupted: false, blockTicket: false, notifyOwner: false, ws: wsSnap.data(), nextStatus,
    });
    const settings = settingsOf(wsSnap.exists ? wsSnap.data() : {});
    if (settings.notifications ? settings.notifications.completeAlerts !== false : true) {
      const ticket = ticketSnap.exists ? ticketSnap.data() : {};
      const personal = isPersonalTicket(ticket);
      writeOutbox(tx, db, outboxRecord({
        eventId: completeEventId(workspaceId, status.activeTicketId, attempt),
        workspaceId, type: 'ticket.completed', recipientUid: wsSnap.exists ? wsSnap.data().ownerUid : null,
        ticketId: status.activeTicketId, botId,
        title: 'Bot finished a ticket',
        body: personal ? `${botId} finished a personal ticket` : `${botId} finished ${ticket.key || status.activeTicketId}`,
        payload: { attempt }, nowMs,
        notificationSettings: (wsSnap.exists && (wsSnap.data().notificationSettings || settings.notifications)) || settings.notifications,
      }));
    }
    const out = { released: true, ticketId: status.activeTicketId };
    writeIdempotent(tx, idem.ref, { callerId: botId, workspaceId, key: idempotencyKey, hash, action: 'release', result: out, nowMs });
    return out;
  });
}

async function assertLeaseInTx(tx, db, { workspaceId, botId, leaseId, attempt, fencingToken, nowMs }) {
  const statusSnap = await tx.get(db.doc(P.botStatus(workspaceId, botId)));
  if (!statusSnap.exists) throw err(404, 'BOT_NOT_FOUND', 'Bot status missing');
  const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
  if (status.leaseId !== leaseId) throw err(409, 'LEASE_MISMATCH', 'Lease is not active for this bot');
  if (leaseExpired(status, nowMs)) throw err(409, 'LEASE_EXPIRED', 'Lease expired');
  const secretSnap = await tx.get(db.doc(P.leaseSecret(leaseId)));
  if (!secretSnap.exists || secretSnap.data().status !== 'active') throw err(409, 'LEASE_EXPIRED', 'Lease is not active');
  const secret = secretSnap.data();
  if (secret.attempt !== attempt || secret.fencingTokenHash !== hashToken(fencingToken) || secret.botId !== botId) {
    throw err(409, 'FENCING_MISMATCH', 'Attempt or fencing token rejected');
  }
  return status;
}

async function expireLease(db, { workspaceId, botId, nowMs = Date.now() }) {
  return db.runTransaction(async (tx) => {
    const wsSnap = await tx.get(db.doc(P.workspace(workspaceId)));
    const statusSnap = await tx.get(db.doc(P.botStatus(workspaceId, botId)));
    if (!statusSnap.exists) return { expired: false };
    const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
    if (!status.activeTicketId || !leaseExpired(statusSnap.data(), nowMs)) return { expired: false };
    const ticketSnap = await tx.get(db.doc(P.ticket(workspaceId, status.activeTicketId)));
    const poolSnap = status.accountId ? await tx.get(db.doc(P.pool(workspaceId, status.accountId))) : null;
    const pools = status.accountId
      ? { [status.accountId]: { id: status.accountId, ref: poolSnap.ref, data: poolSnap.exists ? poolSnap.data() : { activeCount: 1, idleBotIds: [] } } }
      : {};
    const failures = ticketSnap.exists ? (ticketSnap.data().failureCount || 0) + 1 : 1;
    const urgent = ticketSnap.exists && ticketSnap.data().priority === 'urgent';
    releaseLeaseInTx(tx, db, {
      workspaceId, botId, status, ticketSnap, pools, nowMs, reason: 'lease expired',
      markInterrupted: true, blockTicket: urgent || failures >= 2, notifyOwner: true, ws: wsSnap.data(),
    });
    return { expired: true, ticketId: status.activeTicketId, blocked: urgent || failures >= 2, attempt: status.attempt || null };
  }).then(async (result) => {
    if (result && result.expired && result.ticketId) {
      try {
        const inbox = require('./inbox');
        await inbox.enqueue(db, {
          workspaceId, botId,
          eventId: `${workspaceId}_${result.ticketId}_expired_${botId}`,
          type: 'claim.expired', ticketId: result.ticketId,
          title: 'Claim expired',
          body: 'The lease on this ticket expired',
          payload: { blocked: !!result.blocked },
          nowMs,
        });
      } catch (e) { /* inbox stays best-effort after expiry */ }
    }
    return result;
  });
}

async function sweepExpired(db, { workspaceId, nowMs = Date.now() }) {
  const snap = await db.collection(P.botStatusCol(workspaceId)).get();
  const results = [];
  for (const doc of snap.docs) {
    const st = doc.data();
    if (st.activeTicketId && leaseExpired(st, nowMs)) {
      results.push(await expireLease(db, { workspaceId, botId: doc.id, nowMs }));
    }
  }
  return results;
}

// Owner Stop: drop the live lease without a bot fencing token and return the ticket to Ready.
async function forceRelease(db, { workspaceId, botId, nowMs = Date.now(), reason = 'stopped by owner' }) {
  return db.runTransaction(async (tx) => {
    const wsSnap = await tx.get(db.doc(P.workspace(workspaceId)));
    const statusSnap = await tx.get(db.doc(P.botStatus(workspaceId, botId)));
    if (!statusSnap.exists) throw err(404, 'BOT_NOT_FOUND', 'Bot status missing');
    const status = await resolveBotStatus(db, workspaceId, botId, statusSnap.data(), tx);
    if (!status.activeTicketId) return { released: false };
    const ticketSnap = await tx.get(db.doc(P.ticket(workspaceId, status.activeTicketId)));
    const poolSnap = status.accountId ? await tx.get(db.doc(P.pool(workspaceId, status.accountId))) : null;
    const pools = status.accountId
      ? { [status.accountId]: { id: status.accountId, ref: poolSnap.ref, data: poolSnap.exists ? poolSnap.data() : { activeCount: 1, idleBotIds: [] } } }
      : {};
    releaseLeaseInTx(tx, db, {
      workspaceId, botId, status, ticketSnap, pools, nowMs, reason,
      markInterrupted: false, blockTicket: false, notifyOwner: true, ws: wsSnap.exists ? wsSnap.data() : null,
    });
    return { released: true, ticketId: status.activeTicketId };
  });
}

module.exports = {
  claimNext, claimTicket, assignTicket, reassignLiveTicket, heartbeat, checkpoint, resumeTicket, releaseLease, expireLease, sweepExpired, forceRelease,
  assertLease, assertLeaseInTx, releaseLeaseInTx, leaseExpired, payloadHash, PRIORITY_RANK, sortTickets, resolveBotStatus, PERSONAL_MARKER,
};
