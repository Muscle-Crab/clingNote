// Bot REST surface. Auth is a hashed per-bot key. Scope and role checks run here,
// so a bot cannot do more than its owner granted.
const P = require('./paths');
const claims = require('./claims');
const tokens = require('./tokens');
const model = require('./model');
const { writeAudit } = require('./audit');
const { DEFAULTS } = require('./defaults');
const github = require('./github');
const messages = require('./messages');
const { canAccessTicket, loadAccessibleTicket, isPersonalTicket } = require('./access');
const { deliverOutbox } = require('./notifySend');
const jira = require('./jira');
const { ROLE_SCOPES, allowedScopes } = require('./scopes');
const review = require('./review');
const attachments = require('./attachments');

async function maybeDeliver(db) {
  try { await deliverOutbox(db); } catch (e) { /* delivery stays best-effort and gated */ }
}

const err = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });

function requireScope(scopes, need) {
  if (!scopes.includes(need)) throw err(403, 'SCOPE_DENIED', `Missing scope ${need}`);
}

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

async function assertBotWritable(db, auth) {
  const statusSnap = await db.doc(P.botStatus(auth.workspaceId, auth.botId)).get();
  if (statusSnap.exists && statusSnap.data().paused) throw err(409, 'BOT_PAUSED', 'Bot is paused');
}

async function authenticate(db, rawToken, nowMs = Date.now()) {
  const ident = await tokens.verifyApiKey(db, rawToken, { nowMs, touch: true });
  const botSnap = await db.doc(P.member(ident.workspaceId, ident.botId)).get();
  if (!botSnap.exists || botSnap.data().type !== 'bot' || botSnap.data().status !== 'active') {
    throw err(403, 'BOT_DISABLED', 'Bot is not active');
  }
  const bot = { id: botSnap.id, ...botSnap.data() };
  const owner = await db.doc(P.member(ident.workspaceId, bot.ownerUid)).get();
  if (!owner.exists || owner.data().status !== 'active') throw err(403, 'OWNER_DISABLED', 'Bot owner is not an active member');
  return { ...ident, bot, scopes: allowedScopes(bot, ident.scopes) };
}

async function me(db, auth) {
  requireScope(auth.scopes, 'workspace:read');
  const status = await db.doc(P.botStatus(auth.workspaceId, auth.botId)).get();
  const ws = await db.doc(P.workspace(auth.workspaceId)).get();
  const resolved = status.exists ? await claims.resolveBotStatus(db, auth.workspaceId, auth.botId, status.data()) : null;
  return {
    botId: auth.botId,
    name: auth.bot.verifiedName || auth.bot.displayName,
    icon: auth.bot.icon || null,
    role: auth.bot.role,
    scopes: auth.scopes,
    workspaceId: auth.workspaceId,
    repository: (ws.exists && ws.data().pilot && ws.data().pilot.repository) || null,
    status: resolved,
  };
}

async function currentTicket(db, auth) {
  requireScope(auth.scopes, 'tickets:read');
  const statusSnap = await db.doc(P.botStatus(auth.workspaceId, auth.botId)).get();
  const status = statusSnap.exists ? await claims.resolveBotStatus(db, auth.workspaceId, auth.botId, statusSnap.data()) : {};
  if (!status.activeTicketId) return { ticket: null, handoff: null, lease: null };
  const ticketSnap = await db.doc(P.ticket(auth.workspaceId, status.activeTicketId)).get();
  if (ticketSnap.exists && !canAccessTicket({ type: 'bot', id: auth.botId }, ticketSnap.data())) {
    return { ticket: null, handoff: null, lease: null };
  }
  const handoffs = await db.collection(P.handoffs(auth.workspaceId, status.activeTicketId)).get();
  const notes = handoffs.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  return {
    ticket: ticketSnap.exists ? { id: ticketSnap.id, ...ticketSnap.data() } : null,
    handoff: notes.length ? notes[notes.length - 1] : null,
    lease: status.leaseId ? { leaseId: status.leaseId, attempt: ticketSnap.exists && ticketSnap.data().attempt ? ticketSnap.data().attempt.number : null, expiresAt: status.leaseExpiresAt } : null,
  };
}

function botCanSeeTicket(ticket, botId) {
  return canAccessTicket({ type: 'bot', id: botId }, ticket);
}

async function loadBotTicket(db, workspaceId, ticketId, botId) {
  return loadAccessibleTicket(db, workspaceId, ticketId, { type: 'bot', id: botId });
}

async function visibleBotChildIds(db, workspaceId, botId, childIds) {
  const visible = [];
  for (const childId of childIds || []) {
    const child = await db.doc(P.ticket(workspaceId, childId)).get();
    if (child.exists && botCanSeeTicket(child.data(), botId)) visible.push(childId);
  }
  return visible;
}

async function listTickets(db, auth, query = {}) {
  requireScope(auth.scopes, 'tickets:read');
  const snap = await db.collection(P.tickets(auth.workspaceId)).get();
  const byId = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
  let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => botCanSeeTicket(t, auth.botId));
  if (query.status) rows = rows.filter((t) => t.status === query.status);
  if (query.important === '1' || query.important === true) rows = rows.filter((t) => t.important);
  rows = rows.map((t) => ({
    ...t,
    childIds: (t.childIds || []).filter((childId) => byId[childId] && botCanSeeTicket(byId[childId], auth.botId)),
  }));
  return { tickets: rows };
}

async function getTicket(db, auth, ticketId) {
  requireScope(auth.scopes, 'tickets:read');
  const snap = await loadBotTicket(db, auth.workspaceId, ticketId, auth.botId);
  const handoffs = await db.collection(P.handoffs(auth.workspaceId, ticketId)).get();
  const childIds = await visibleBotChildIds(db, auth.workspaceId, auth.botId, snap.data().childIds);
  return { ticket: { id: snap.id, ...snap.data(), childIds }, handoffs: handoffs.docs.map((d) => ({ id: d.id, ...d.data() })) };
}

async function claimNext(db, auth, { idempotencyKey, nowMs }) {
  requireScope(auth.scopes, 'tickets:claim');
  if (auth.bot.role === 'viewer') throw err(403, 'NOT_ELIGIBLE', 'Viewer bots cannot claim tickets');
  const result = await claims.claimNext(db, { workspaceId: auth.workspaceId, botId: auth.botId, idempotencyKey, nowMs });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.claim_next', ticketId: result.ticketId, nowMs });
  await maybeDeliver(db);
  return result;
}

async function claimTicket(db, auth, { ticketId, idempotencyKey, nowMs }) {
  requireScope(auth.scopes, 'tickets:claim');
  await loadBotTicket(db, auth.workspaceId, ticketId, auth.botId);
  const result = await claims.claimTicket(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId, idempotencyKey, nowMs });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.claim', ticketId, nowMs });
  await maybeDeliver(db);
  return result;
}

async function heartbeat(db, auth, { leaseId, attempt, fencingToken, nowMs }) {
  requireScope(auth.scopes, 'tickets:claim');
  return claims.heartbeat(db, { workspaceId: auth.workspaceId, botId: auth.botId, leaseId, attempt, fencingToken, nowMs });
}

async function handoff(db, auth, { leaseId, attempt, fencingToken, idempotencyKey, note, nowMs }) {
  requireScope(auth.scopes, 'tickets:write');
  const toBotId = note && (note.toBotId || note.nextBotId);
  const current = await currentTicket(db, auth);
  const personal = current.ticket && isPersonalTicket(current.ticket);
  if (!toBotId && !personal) {
    return submitForReview(db, auth, {
      leaseId, attempt, fencingToken, idempotencyKey, note,
      reviewerBotId: note && (note.reviewerBotId || null), nowMs,
    });
  }
  const result = await claims.releaseLease(db, {
    workspaceId: auth.workspaceId, botId: auth.botId, leaseId, attempt, fencingToken, idempotencyKey,
    handoff: note, nowMs,
  });
  if (toBotId) await jira.handoffToBot(db, { workspaceId: auth.workspaceId, botId: auth.botId, toBotId, ticketId: result.ticketId, nowMs });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.handoff', ticketId: result.ticketId, nowMs });
  await maybeDeliver(db);
  return { ...result, toBotId: toBotId || null };
}

async function submitForReview(db, auth, { leaseId, attempt, fencingToken, idempotencyKey, note, reviewerBotId, nowMs }) {
  requireScope(auth.scopes, 'tickets:write');
  const result = await review.submitForReview(db, {
    workspaceId: auth.workspaceId, botId: auth.botId, leaseId, attempt, fencingToken, idempotencyKey,
    note, reviewerBotId, nowMs,
  });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.submit_review', ticketId: result.ticketId, detail: { reviewerBotId: result.reviewerBotId, reviewRound: result.reviewRound }, nowMs });
  await maybeDeliver(db);
  return result;
}

async function updateTicket(db, auth, { ticketId, leaseId, attempt, fencingToken, patch, nowMs }) {
  requireScope(auth.scopes, 'tickets:write');
  const snap = await loadBotTicket(db, auth.workspaceId, ticketId, auth.botId);
  await claims.assertLease(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId, leaseId, attempt, fencingToken, nowMs });
  const ref = db.doc(P.ticket(auth.workspaceId, ticketId));
  const allowed = ['goal', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'proofRequired'];
  const next = { updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1 };
  allowed.forEach((k) => { if (Object.prototype.hasOwnProperty.call(patch || {}, k)) next[k] = patch[k]; });
  if (patch && patch.status === 'done') {
    await review.assertDoneGate(db, auth.workspaceId, snap.data());
    throw err(409, 'REVIEW_REQUIRED', 'Bots mark work done only through reviewer approval');
  }
  if (patch && patch.status === 'in_review') {
    throw err(409, 'SUBMIT_REQUIRED', 'Submit the ticket for review instead of setting in_review');
  }
  if (patch && patch.status) throw err(409, 'BAD_TRANSITION', 'Bots cannot set that status');
  await ref.set(next, { merge: true });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.update', ticketId, nowMs });
  return { ok: true };
}

const BOT_CREATE_FIELDS = ['title', 'goal', 'description', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'priority', 'repo', 'proofRequired', 'important', 'blockedByIds', 'parentId', 'category', 'notes', 'kind'];

function allowBotCreateFields(fields = {}) {
  const out = {};
  BOT_CREATE_FIELDS.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(fields, key)) out[key] = fields[key];
  });
  const labels = Array.isArray(fields.labels) ? fields.labels.filter((l) => l && l !== 'personal') : [];
  out.labels = labels;
  out.status = fields.status === 'ready' ? 'ready' : 'backlog';
  out.category = fields.category === 'personal' ? 'personal' : 'work';
  if (fields.kind === 'noncode' || fields.kind === 'code') out.kind = fields.kind;
  return out;
}

async function createTicket(db, auth, { fields, nowMs }) {
  requireScope(auth.scopes, 'tickets:write');
  if (auth.bot.role === 'viewer') throw err(403, 'NOT_ELIGIBLE', 'Viewer bots cannot create tickets');
  const ticketId = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const safe = allowBotCreateFields(fields);
  const ticket = await jira.createLinkedTicket(db, {
    workspaceId: auth.workspaceId, ticketId, projectId: 'cn', nowMs,
    caller: { type: 'bot', id: auth.botId },
    fields: { ...safe, reporterId: auth.botId },
  });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.create', ticketId, nowMs });
  return { ticketId, ticket };
}

async function flagStuck(db, auth, { ticketId, reason, nowMs }) {
  requireScope(auth.scopes, 'tickets:write');
  const snap = await loadBotTicket(db, auth.workspaceId, ticketId, auth.botId);
  const ref = db.doc(P.ticket(auth.workspaceId, ticketId));
  const ticket = snap.data();
  const statusSnap = await db.doc(P.botStatus(auth.workspaceId, auth.botId)).get();
  const status = statusSnap.exists ? await claims.resolveBotStatus(db, auth.workspaceId, auth.botId, statusSnap.data()) : {};
  const holds = status.activeTicketId === ticketId || ticket.assigneeBotId === auth.botId;
  const reviewing = (status.activeReviewTicketId === ticketId || ticket.reviewerBotId === auth.botId) && ticket.status === 'in_review';
  if (!holds && !reviewing) throw err(403, 'NOT_ASSIGNED', 'Bot must hold the ticket or be reviewing it');
  await ref.set({ stuck: true, stuckReason: String(reason || 'Stuck').slice(0, 240), blocked: true, blockedReason: String(reason || 'Stuck').slice(0, 240), updatedAt: new Date(nowMs) }, { merge: true });
  const ws = await db.doc(P.workspace(auth.workspaceId)).get();
  if (ws.exists) {
    await db.doc(P.outbox(`${auth.workspaceId}_${ticketId}_stuck_${nowMs}`)).set({
      eventId: `${auth.workspaceId}_${ticketId}_stuck_${nowMs}`, workspaceId: auth.workspaceId, channel: 'urgent',
      type: 'needs.owner', recipientUid: ws.data().ownerUid, ticketId, botId: auth.botId,
      title: 'Bot is stuck', body: `${auth.bot.displayName} flagged ${snap.data().key || ticketId}`,
      payload: { reason: reason || null }, status: 'pending', createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
  }
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.stuck', ticketId, nowMs });
  return { ok: true };
}

async function route(db, auth, { method, path, query, body, headers, nowMs = Date.now() }) {
  if (WRITE_METHODS.has(String(method || '').toUpperCase())) await assertBotWritable(db, auth);
  const idem = headers['idempotency-key'] || headers['Idempotency-Key'] || (body && body.idempotencyKey);
  const leaseId = headers['x-team-lease'] || (body && body.leaseId);
  const attempt = Number(headers['x-team-attempt'] || (body && body.attempt));
  const fencingToken = headers['x-team-fencing'] || (body && body.fencingToken);
  const p = String(path || '/').replace(/\/+$/, '') || '/';
  if (method === 'GET' && p === '/me') return me(db, auth);
  if (method === 'GET' && p === '/me/current-ticket') return currentTicket(db, auth);
  if (method === 'GET' && p === '/members') {
    requireScope(auth.scopes, 'workspace:read');
    return review.listTeamMembers(db, { workspaceId: auth.workspaceId, caller: { type: 'bot', id: auth.botId } });
  }
  if (method === 'GET' && p === '/reviews') {
    requireScope(auth.scopes, 'reviews:write');
    return review.listReviewQueue(db, { workspaceId: auth.workspaceId, botId: auth.botId });
  }
  if (method === 'GET' && p === '/tickets') return listTickets(db, auth, query || {});
  const ticketGet = /^\/tickets\/([^/]+)$/.exec(p);
  if (method === 'GET' && ticketGet) return getTicket(db, auth, ticketGet[1]);
  if (method === 'POST' && p === '/tickets/claim-next') return claimNext(db, auth, { idempotencyKey: idem, nowMs });
  const claimOne = /^\/tickets\/([^/]+)\/claim$/.exec(p);
  if (method === 'POST' && claimOne) return claimTicket(db, auth, { ticketId: claimOne[1], idempotencyKey: idem, nowMs });
  if (method === 'POST' && p === '/heartbeat') return heartbeat(db, auth, { leaseId, attempt, fencingToken, nowMs });
  if (method === 'POST' && p === '/handoff') return handoff(db, auth, { leaseId, attempt, fencingToken, idempotencyKey: idem, note: body && (body.handoff || body), nowMs });
  if (method === 'POST' && p === '/submit-for-review') {
    return submitForReview(db, auth, {
      leaseId, attempt, fencingToken, idempotencyKey: idem, nowMs,
      note: body && (body.handoff || body), reviewerBotId: body && (body.reviewerBotId || body.toBotId),
    });
  }
  const tests = /^\/tickets\/([^/]+)\/review\/tests$/.exec(p);
  if (method === 'POST' && tests) {
    requireScope(auth.scopes, 'reviews:write');
    return review.recordTestResults(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: tests[1], results: body || {}, nowMs });
  }
  const approve = /^\/tickets\/([^/]+)\/review\/approve$/.exec(p);
  if (method === 'POST' && approve) {
    requireScope(auth.scopes, 'reviews:write');
    const result = await review.approveReview(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: approve[1], nowMs });
    await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'review.approve', ticketId: approve[1], nowMs });
    return result;
  }
  const changes = /^\/tickets\/([^/]+)\/review\/changes$/.exec(p);
  if (method === 'POST' && changes) {
    requireScope(auth.scopes, 'reviews:write');
    const result = await review.requestReviewChanges(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: changes[1], note: body && (body.note || body.summary), nowMs });
    await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'review.changes', ticketId: changes[1], nowMs });
    return result;
  }
  const commentsGet = /^\/tickets\/([^/]+)\/comments$/.exec(p);
  if (method === 'GET' && commentsGet) {
    requireScope(auth.scopes, 'messages:read');
    await loadBotTicket(db, auth.workspaceId, commentsGet[1], auth.botId);
    const channelId = `ticket_${commentsGet[1]}`;
    return { channelId, messages: await messages.listMessages(db, { workspaceId: auth.workspaceId, channelId }) };
  }
  const attach = /^\/tickets\/([^/]+)\/attachments$/.exec(p);
  if (method === 'POST' && attach) {
    requireScope(auth.scopes, 'attachments:write');
    return attachments.uploadAttachment(db, {
      workspaceId: auth.workspaceId, ticketId: attach[1], caller: { type: 'bot', id: auth.botId }, body: body || {}, nowMs,
    });
  }
  if (method === 'GET' && attach) {
    requireScope(auth.scopes, 'tickets:read');
    return { attachments: await attachments.listAttachments(db, { workspaceId: auth.workspaceId, ticketId: attach[1], caller: { type: 'bot', id: auth.botId } }) };
  }
  const attachOne = /^\/tickets\/([^/]+)\/attachments\/([^/]+)$/.exec(p);
  if (method === 'GET' && attachOne) {
    requireScope(auth.scopes, 'tickets:read');
    return attachments.readAttachment(db, {
      workspaceId: auth.workspaceId, ticketId: attachOne[1], attachmentId: attachOne[2], caller: { type: 'bot', id: auth.botId },
    });
  }
  const commentsPost = /^\/tickets\/([^/]+)\/comments$/.exec(p);
  if (method === 'POST' && commentsPost) {
    requireScope(auth.scopes, 'messages:write');
    await loadBotTicket(db, auth.workspaceId, commentsPost[1], auth.botId);
    return messages.postMessage(db, {
      workspaceId: auth.workspaceId, channelId: `ticket_${commentsPost[1]}`, ticketId: commentsPost[1],
      text: body && body.text, attachments: body && body.attachments, nowMs,
      author: { id: auth.botId, type: 'bot', name: auth.bot.displayName },
    });
  }
  const patch = /^\/tickets\/([^/]+)$/.exec(p);
  if ((method === 'PATCH' || method === 'POST') && patch && body && body.patch) {
    return updateTicket(db, auth, { ticketId: patch[1], leaseId, attempt, fencingToken, patch: body.patch, nowMs });
  }
  if (method === 'POST' && p === '/tickets') return createTicket(db, auth, { fields: (body && body.fields) || body || {}, nowMs });
  const stuck = /^\/tickets\/([^/]+)\/stuck$/.exec(p);
  if (method === 'POST' && stuck) return flagStuck(db, auth, { ticketId: stuck[1], reason: body && body.reason, nowMs });
  const link = /^\/tickets\/([^/]+)\/pr$/.exec(p);
  if (method === 'POST' && link) {
    requireScope(auth.scopes, 'prs:write');
    await loadBotTicket(db, auth.workspaceId, link[1], auth.botId);
    return github.linkPullRequest(db, {
      workspaceId: auth.workspaceId, ticketId: link[1], pr: body || {}, nowMs,
      actor: { type: 'bot', id: auth.botId, name: auth.bot.displayName },
    });
  }
  if (method === 'GET' && p === '/messages') {
    requireScope(auth.scopes, 'messages:read');
    const channelId = (query && query.channelId) || 'general';
    await messages.assertChannelAccess(db, auth.workspaceId, channelId, auth.botId);
    await messages.assertTicketChannelAccess(db, auth.workspaceId, channelId, query && query.ticketId, { type: 'bot', id: auth.botId });
    return { channelId, messages: await messages.listMessages(db, { workspaceId: auth.workspaceId, channelId }) };
  }
  if (method === 'POST' && p === '/messages') {
    requireScope(auth.scopes, 'messages:write');
    const channelId = (body && body.channelId) || 'general';
    return messages.postMessage(db, {
      workspaceId: auth.workspaceId, channelId,
      text: body && body.text, attachments: body && body.attachments, ticketId: body && body.ticketId, nowMs,
      author: { id: auth.botId, type: 'bot', name: auth.bot.displayName },
    });
  }
  if (method === 'POST' && p === '/prs/sync') {
    requireScope(auth.scopes, 'prs:write');
    const synced = await github.syncPullRequest(db, {
      workspaceId: auth.workspaceId, prId: body.prId, snapshot: body.snapshot || body,
      botId: auth.botId, caller: { type: 'bot', id: auth.botId }, nowMs,
    });
    if (synced.ticketId) {
      const ticketSnap = await db.doc(P.ticket(auth.workspaceId, synced.ticketId)).get();
      if (ticketSnap.exists && ticketSnap.data().status === 'done') {
        try { await review.assertDoneGate(db, auth.workspaceId, ticketSnap.data()); }
        catch (e) {
          if (e.code === 'REVIEW_REQUIRED') {
            await ticketSnap.ref.set({ status: 'in_review', reviewApproval: null, updatedAt: new Date(nowMs) }, { merge: true });
          } else throw e;
        }
      }
    }
    return synced;
  }
  throw err(404, 'NOT_FOUND', 'Unknown bot route');
}

module.exports = { authenticate, route, allowedScopes, ROLE_SCOPES, me, currentTicket, assertBotWritable, submitForReview };
