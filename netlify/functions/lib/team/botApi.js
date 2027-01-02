// Bot REST surface. Auth is a hashed per-bot key. Scope and role checks run here,
// so a bot cannot do more than its owner granted.
const P = require('./paths');
const claims = require('./claims');
const tokens = require('./tokens');
const model = require('./model');
const { writeAudit } = require('./audit');
const github = require('./github');
const messages = require('./messages');
const { canAccessTicket, loadAccessibleTicket } = require('./access');
const { ceilingForBot, expandScopes } = require('./scopes');
const { deliverOutbox } = require('./notifySend');
const jira = require('./jira');
const review = require('./review');
const attachments = require('./attachments');
const { ticketMatchesProject } = require('./project');

async function maybeDeliver(db) {
  try { await deliverOutbox(db); } catch (e) { /* delivery stays best-effort and gated */ }
}

const err = (status, code, message, extra) => Object.assign(new Error(message), { status, code, extra });

const ROLE_SCOPES = {
  worker: ['workspace:read', 'tickets:read', 'tickets:write', 'tickets:claim', 'prs:read', 'prs:write', 'messages:read', 'messages:write', 'attachments:write', 'events:read'],
  reviewer: ['workspace:read', 'tickets:read', 'prs:read', 'reviews:write', 'messages:read', 'messages:write', 'events:read'],
  viewer: ['workspace:read', 'tickets:read', 'prs:read', 'messages:read', 'events:read'],
};

function allowedScopes(bot, keyScopes) {
  const ceiling = ceilingForBot(bot);
  const granted = (keyScopes && keyScopes.length) ? expandScopes(keyScopes) : ceiling;
  return granted.filter((s) => ceiling.includes(s));
}

function requireScope(scopes, need) {
  if (!scopes.includes(need)) throw err(403, 'SCOPE_DENIED', `Missing scope ${need}`);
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

function cleanBotName(raw) {
  const name = String(raw == null ? '' : raw).trim();
  if (!name || name.length > 40) throw err(400, 'BAD_REQUEST', 'Name must be 1 to 40 characters');
  if (/[\u0000-\u001F\u007F]/.test(name)) throw err(400, 'BAD_REQUEST', 'Name cannot contain control characters');
  return name;
}

async function setMyName(db, auth, { name, nowMs = Date.now() }) {
  requireScope(auth.scopes, 'workspace:read');
  const next = cleanBotName(name);
  const members = await db.collection(P.members(auth.workspaceId)).get();
  const taken = members.docs.some((doc) => {
    if (doc.id === auth.botId) return false;
    const row = doc.data() || {};
    const labels = [row.displayName, row.verifiedName].filter(Boolean).map((value) => String(value).trim().toLowerCase());
    return labels.includes(next.toLowerCase());
  });
  if (taken) throw err(409, 'NAME_TAKEN', 'That name is already used by another member');
  const ref = db.doc(P.member(auth.workspaceId, auth.botId));
  const snap = await ref.get();
  if (!snap.exists || snap.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const previous = snap.data().verifiedName || snap.data().displayName || auth.botId;
  await ref.set({ displayName: next, verifiedName: next, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: next,
    action: 'bot.rename', detail: { from: previous, to: next }, nowMs,
  });
  auth.bot.displayName = next;
  auth.bot.verifiedName = next;
  return { botId: auth.botId, name: next };
}

async function me(db, auth, { name, nowMs = Date.now() } = {}) {
  requireScope(auth.scopes, 'workspace:read');
  if (name != null && String(name).trim()) await setMyName(db, auth, { name, nowMs });
  const status = await db.doc(P.botStatus(auth.workspaceId, auth.botId)).get();
  const ws = await db.doc(P.workspace(auth.workspaceId)).get();
  const resolved = status.exists ? await claims.resolveBotStatus(db, auth.workspaceId, auth.botId, status.data()) : null;
  const workspaceRepo = (ws.exists && ws.data().pilot && ws.data().pilot.repository) || null;
  let repo = workspaceRepo;
  let branch = null;
  const activeTicketId = resolved && resolved.activeTicketId;
  if (activeTicketId && activeTicketId !== 'personal') {
    const ticketSnap = await db.doc(P.ticket(auth.workspaceId, activeTicketId)).get();
    if (ticketSnap.exists && ticketSnap.data().repo) repo = ticketSnap.data().repo;
    if (ticketSnap.exists && (ticketSnap.data().branch || (ticketSnap.data().attempt && ticketSnap.data().attempt.branch))) {
      branch = ticketSnap.data().branch || ticketSnap.data().attempt.branch;
    }
  }
  return {
    botId: auth.botId,
    name: auth.bot.verifiedName || auth.bot.displayName,
    accountLabel: auth.bot.accountLabel || null,
    icon: auth.bot.icon || null,
    role: auth.bot.role,
    scopes: auth.scopes,
    workspaceId: auth.workspaceId,
    repo,
    branch,
    repository: repo,
    repoNote: 'Each ticket says which repo and branch to use. If a ticket has no repo, the workspace default repo is used.',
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
  const checkpointSnap = await db.collection(P.checkpoints(auth.workspaceId, status.activeTicketId)).get();
  const checkpoints = checkpointSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const ticket = ticketSnap.exists ? { id: ticketSnap.id, ...ticketSnap.data() } : null;
  const checkpoint = checkpoints.length ? checkpoints[checkpoints.length - 1] : (ticket && ticket.lastCheckpoint) || null;
  return {
    ticket,
    handoff: notes.length ? notes[notes.length - 1] : null,
    checkpoint,
    checkpoints,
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
  if (query.project) rows = rows.filter((t) => ticketMatchesProject(t, query.project));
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
  const trust = require('./trust');
  const ticket = await trust.decorateTicket(db, auth.workspaceId, { id: snap.id, ...snap.data(), childIds });
  return { ticket, handoffs: handoffs.docs.map((d) => ({ id: d.id, ...d.data() })) };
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
  const result = await claims.releaseLease(db, {
    workspaceId: auth.workspaceId, botId: auth.botId, leaseId, attempt, fencingToken, idempotencyKey,
    handoff: note, nowMs,
  });
  const toBotId = note && (note.toBotId || note.nextBotId);
  if (toBotId) {
    await jira.handoffToBot(db, { workspaceId: auth.workspaceId, botId: auth.botId, toBotId, ticketId: result.ticketId, nowMs });
    try {
      const wake = require('./wake');
      await wake.notifyMention(db, { workspaceId: auth.workspaceId, botId: toBotId, ticketId: result.ticketId, nowMs, reason: 'handoff' });
    } catch (e) { /* wake stays best-effort */ }
  }
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.handoff', ticketId: result.ticketId, nowMs });
  await maybeDeliver(db);
  return { ...result, toBotId: toBotId || null };
}

async function updateTicket(db, auth, { ticketId, leaseId, attempt, fencingToken, patch, nowMs }) {
  requireScope(auth.scopes, 'tickets:write');
  const snap = await loadBotTicket(db, auth.workspaceId, ticketId, auth.botId);
  await claims.assertLease(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId, leaseId, attempt, fencingToken, nowMs });
  const ref = db.doc(P.ticket(auth.workspaceId, ticketId));
  const blocked = ['description', 'goal', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'proofRequired'];
  if (blocked.some((k) => patch && Object.prototype.hasOwnProperty.call(patch, k))) {
    throw err(403, 'REQUIREMENTS_READONLY', 'Owner requirements are read-only. Propose changes in a comment.');
  }
  const next = { updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1 };
  if (patch && patch.status === 'done') throw err(403, 'REVIEW_REQUIRED', 'A different bot must approve review before Done');
  if (patch && patch.status === 'in_review') {
    throw err(409, 'SUBMIT_REQUIRED', 'Submit the finished ticket for review instead of setting in_review');
  }
  await ref.set(next, { merge: true });
  await writeAudit(db, { workspaceId: auth.workspaceId, actorType: 'bot', actorId: auth.botId, actorName: auth.bot.displayName, action: 'ticket.update', ticketId, nowMs });
  return { ok: true };
}

const BOT_CREATE_FIELDS = ['title', 'description', 'goal', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'priority', 'repo', 'project', 'projectLinks', 'proofRequired', 'important', 'blockedByIds', 'parentId', 'category', 'notes', 'kind'];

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
  await require('./usage').hitLimit(db, { workspaceId: auth.workspaceId, botId: auth.botId, kind: 'create', nowMs });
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
  const reviewing = status.activeReviewTicketId === ticketId || (ticket.status === 'in_review' && ticket.reviewerBotId === auth.botId);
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
  const idem = headers['idempotency-key'] || headers['Idempotency-Key'] || (body && body.idempotencyKey);
  const leaseId = headers['x-team-lease'] || (body && body.leaseId);
  const attempt = Number(headers['x-team-attempt'] || (body && body.attempt));
  const fencingToken = headers['x-team-fencing'] || (body && body.fencingToken);
  const p = String(path || '/').replace(/\/+$/, '') || '/';
  const mutating = method !== 'GET' && p !== '/heartbeat';
  if (mutating) {
    const ticketMatch = /^\/tickets\/([^/]+)/.exec(p);
    if (ticketMatch && ticketMatch[1] !== 'claim-next') {
      await loadBotTicket(db, auth.workspaceId, ticketMatch[1], auth.botId);
    }
    if (body && body.ticketId) await loadBotTicket(db, auth.workspaceId, body.ticketId, auth.botId);
    if (p === '/messages') {
      const channelId = (body && body.channelId) || 'general';
      await messages.assertChannelAccess(db, auth.workspaceId, channelId, auth.botId);
      await messages.assertTicketChannelAccess(db, auth.workspaceId, channelId, body && body.ticketId, { type: 'bot', id: auth.botId });
    }
    const pause = require('./pause');
    await pause.assertNotPaused(db, auth.workspaceId, auth.botId);
  }
  if (method === 'GET' && p === '/inbox') {
    requireScope(auth.scopes, 'events:read');
    const inbox = require('./inbox');
    return inbox.listInbox(db, { workspaceId: auth.workspaceId, botId: auth.botId, status: query && query.status });
  }
  const ack = /^\/inbox\/([^/]+)\/ack$/.exec(p);
  if (method === 'POST' && ack) {
    requireScope(auth.scopes, 'events:read');
    const inbox = require('./inbox');
    return inbox.ackEvent(db, { workspaceId: auth.workspaceId, botId: auth.botId, eventId: ack[1], nowMs });
  }
  if (method === 'POST' && p === '/me/wake-url') {
    requireScope(auth.scopes, 'workspace:read');
    return require('./wake').botSetWakeUrl(db, {
      workspaceId: auth.workspaceId, botId: auth.botId, wakeUrl: body && (body.url || body.wakeUrl), nowMs,
    });
  }
  if (method === 'POST' && p === '/me/name') return setMyName(db, auth, { name: body && body.name, nowMs });
  if (method === 'GET' && p === '/me') return me(db, auth, { name: query && query.name, nowMs });
  if (method === 'GET' && p === '/me/current-ticket') return currentTicket(db, auth);
  if (method === 'GET' && p === '/tickets') return listTickets(db, auth, query || {});
  const ticketGet = /^\/tickets\/([^/]+)$/.exec(p);
  if (method === 'GET' && ticketGet) return getTicket(db, auth, ticketGet[1]);
  if (method === 'POST' && p === '/tickets/claim-next') return claimNext(db, auth, { idempotencyKey: idem, nowMs });
  const claimOne = /^\/tickets\/([^/]+)\/claim$/.exec(p);
  if (method === 'POST' && claimOne) return claimTicket(db, auth, { ticketId: claimOne[1], idempotencyKey: idem, nowMs });
  if (method === 'POST' && p === '/heartbeat') return heartbeat(db, auth, { leaseId, attempt, fencingToken, nowMs });
  if (method === 'POST' && p === '/checkpoint') {
    requireScope(auth.scopes, 'tickets:write');
    return claims.checkpoint(db, {
      workspaceId: auth.workspaceId, botId: auth.botId,
      ticketId: (body && body.ticketId) || null, leaseId, attempt, fencingToken,
      done: body && body.done, next: body && body.next, lastCommit: body && body.lastCommit,
      openQuestions: body && body.openQuestions, branch: body && body.branch, nowMs,
    });
  }
  if (method === 'GET' && p === '/project-profile') {
    requireScope(auth.scopes, 'workspace:read');
    const profile = require('./profile');
    return profile.getProfile(db, { workspaceId: auth.workspaceId, projectId: (query && query.projectId) || 'cn' });
  }
  if (method === 'POST' && p === '/project-profile/decisions') {
    requireScope(auth.scopes, 'tickets:write');
    const profile = require('./profile');
    return profile.appendDecision(db, {
      workspaceId: auth.workspaceId, projectId: (body && body.projectId) || 'cn',
      text: body && body.text, reason: body && body.reason, nowMs,
      author: { type: 'bot', id: auth.botId, name: auth.bot.displayName },
    });
  }
  if (method === 'POST' && p === '/out-of-usage') {
    requireScope(auth.scopes, 'tickets:claim');
    const usage = require('./usage');
    const statusSnap = await db.doc(P.botStatus(auth.workspaceId, auth.botId)).get();
    const status = statusSnap.exists ? await claims.resolveBotStatus(db, auth.workspaceId, auth.botId, statusSnap.data()) : {};
    if (status.activeTicketId && body && body.done && body.next) {
      await claims.checkpoint(db, {
        workspaceId: auth.workspaceId, botId: auth.botId, ticketId: status.activeTicketId,
        leaseId, attempt, fencingToken, done: body.done, next: body.next,
        lastCommit: body.lastCommit, openQuestions: body.openQuestions, nowMs,
      });
    }
    let released = null;
    if (status.activeTicketId && status.leaseId) {
      released = await claims.releaseLease(db, {
        workspaceId: auth.workspaceId, botId: auth.botId, leaseId: status.leaseId,
        attempt: attempt || (body && body.attempt), fencingToken: fencingToken || (body && body.fencingToken),
        idempotencyKey: idem || `usage-${auth.botId}-${nowMs}`,
        handoff: { done: (body && body.done) || 'Out of usage', next: (body && body.next) || 'Resume later', blockers: 'out_of_usage' },
        nowMs,
      });
    }
    await usage.markOutOfUsage(db, { workspaceId: auth.workspaceId, botId: auth.botId, accountId: auth.bot.accountId, nowMs });
    return { ok: true, released: !!(released && released.released), ticketId: released && released.ticketId };
  }
  if (method === 'POST' && p === '/usage/check-in') {
    requireScope(auth.scopes, 'workspace:read');
    return require('./usage').checkIn(db, { workspaceId: auth.workspaceId, botId: auth.botId, nowMs });
  }
  if (method === 'POST' && p === '/resume') {
    requireScope(auth.scopes, 'tickets:claim');
    return claims.resumeTicket(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: body && body.ticketId, nowMs });
  }
  if (method === 'POST' && p === '/handoff') return handoff(db, auth, { leaseId, attempt, fencingToken, idempotencyKey: idem, note: body && (body.handoff || body), nowMs });
  const patch = /^\/tickets\/([^/]+)$/.exec(p);
  if ((method === 'PATCH' || method === 'POST') && patch && body && body.patch) {
    return updateTicket(db, auth, { ticketId: patch[1], leaseId, attempt, fencingToken, patch: body.patch, nowMs });
  }
  if (method === 'POST' && p === '/tickets') return createTicket(db, auth, { fields: (body && body.fields) || body || {}, nowMs });
  const stuck = /^\/tickets\/([^/]+)\/stuck$/.exec(p);
  if (method === 'POST' && stuck) return flagStuck(db, auth, { ticketId: stuck[1], reason: body && body.reason, nowMs });
  const submit = /^\/tickets\/([^/]+)\/submit-review$/.exec(p);
  if (method === 'POST' && submit) {
    requireScope(auth.scopes, 'tickets:write');
    return review.submitForReview(db, {
      workspaceId: auth.workspaceId, botId: auth.botId, ticketId: submit[1],
      leaseId, attempt, fencingToken, note: body && (body.handoff || body.note), testResults: body && body.testResults,
      reviewerBotId: body && body.reviewerBotId, nowMs,
    });
  }
  const tests = /^\/tickets\/([^/]+)\/test-results$/.exec(p);
  if (method === 'POST' && tests) {
    requireScope(auth.scopes, 'reviews:write');
    return review.recordTestResults(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: tests[1], results: body || {}, nowMs });
  }
  const approve = /^\/tickets\/([^/]+)\/approve-review$/.exec(p);
  if (method === 'POST' && approve) {
    requireScope(auth.scopes, 'reviews:write');
    return review.approveReview(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: approve[1], nowMs });
  }
  const changes = /^\/tickets\/([^/]+)\/request-changes$/.exec(p);
  if (method === 'POST' && changes) {
    requireScope(auth.scopes, 'reviews:write');
    return review.requestReviewChanges(db, { workspaceId: auth.workspaceId, botId: auth.botId, ticketId: changes[1], reason: body && body.reason, nowMs });
  }
  const reviewsGet = /^\/tickets\/([^/]+)\/reviews$/.exec(p);
  if (method === 'GET' && reviewsGet) {
    requireScope(auth.scopes, 'tickets:read');
    return review.listReviews(db, { workspaceId: auth.workspaceId, ticketId: reviewsGet[1], caller: { type: 'bot', id: auth.botId } });
  }
  const shot = /^\/tickets\/([^/]+)\/screenshots$/.exec(p);
  if (method === 'POST' && shot) {
    requireScope(auth.scopes, 'attachments:write');
    return attachments.attachScreenshot(db, {
      workspaceId: auth.workspaceId, ticketId: shot[1], caller: { type: 'bot', id: auth.botId }, body: body || {}, nowMs,
    });
  }
  if (method === 'GET' && shot) {
    requireScope(auth.scopes, 'tickets:read');
    return attachments.listScreenshots(db, { workspaceId: auth.workspaceId, ticketId: shot[1], caller: { type: 'bot', id: auth.botId } });
  }
  const shotOne = /^\/tickets\/([^/]+)\/screenshots\/([^/]+)$/.exec(p);
  if (method === 'GET' && shotOne) {
    requireScope(auth.scopes, 'tickets:read');
    return attachments.readScreenshot(db, {
      workspaceId: auth.workspaceId, ticketId: shotOne[1], attachmentId: shotOne[2], caller: { type: 'bot', id: auth.botId },
    });
  }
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
    const trust = require('./trust');
    const rows = await messages.listMessages(db, { workspaceId: auth.workspaceId, channelId });
    return { channelId, messages: await trust.decorateMessages(db, auth.workspaceId, rows) };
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
  const comment = /^\/tickets\/([^/]+)\/comments$/.exec(p);
  if (method === 'POST' && comment) {
    requireScope(auth.scopes, 'messages:write');
    await loadBotTicket(db, auth.workspaceId, comment[1], auth.botId);
    return messages.postMessage(db, {
      workspaceId: auth.workspaceId, channelId: messages.ticketChannel(comment[1]), ticketId: comment[1],
      text: body && body.text, attachments: body && body.attachments, nowMs,
      author: { id: auth.botId, type: 'bot', name: auth.bot.displayName },
    });
  }
  if (method === 'GET' && comment) {
    requireScope(auth.scopes, 'messages:read');
    await loadBotTicket(db, auth.workspaceId, comment[1], auth.botId);
    const channelId = messages.ticketChannel(comment[1]);
    const trust = require('./trust');
    const rows = await messages.listMessages(db, { workspaceId: auth.workspaceId, channelId });
    return { channelId, messages: await trust.decorateMessages(db, auth.workspaceId, rows) };
  }
  const help = /^\/tickets\/([^/]+)\/help$/.exec(p);
  if (method === 'POST' && help) {
    requireScope(auth.scopes, 'messages:write');
    await loadBotTicket(db, auth.workspaceId, help[1], auth.botId);
    const target = String((body && (body.toBotId || body.toBot || body.mention)) || '').trim();
    if (!target) throw err(400, 'BAD_REQUEST', 'toBotId required');
    const members = await db.collection(P.members(auth.workspaceId)).get();
    const bot = members.docs.map((d) => ({ id: d.id, ...d.data() }))
      .find((m) => m.type === 'bot' && (m.id === target || String(m.verifiedName || m.displayName || '').toLowerCase() === target.toLowerCase()));
    if (!bot) throw err(404, 'BOT_NOT_FOUND', 'Help target bot not found');
    const reason = String((body && (body.reason || body.text)) || 'Need help').slice(0, 400);
    return messages.postMessage(db, {
      workspaceId: auth.workspaceId, channelId: messages.ticketChannel(help[1]), ticketId: help[1],
      text: `@${bot.verifiedName || bot.displayName} ${reason}`, nowMs,
      author: { id: auth.botId, type: 'bot', name: auth.bot.displayName },
    });
  }
  if (method === 'POST' && p === '/prs/merge-check') {
    requireScope(auth.scopes, 'prs:write');
    return github.requestMerge(db, { workspaceId: auth.workspaceId, prId: body && body.prId, botId: auth.botId });
  }
  if (method === 'POST' && p === '/prs/record-merge') {
    requireScope(auth.scopes, 'prs:write');
    return github.recordMerge(db, { workspaceId: auth.workspaceId, prId: body && body.prId, sha: body && body.sha, botId: auth.botId, nowMs });
  }
  if (method === 'POST' && p === '/prs/sync') {
    requireScope(auth.scopes, 'prs:write');
    return github.syncPullRequest(db, {
      workspaceId: auth.workspaceId, prId: body.prId, snapshot: body.snapshot || body,
      botId: auth.botId, caller: { type: 'bot', id: auth.botId }, nowMs,
    });
  }
  throw err(404, 'NOT_FOUND', 'Unknown bot route');
}

module.exports = { authenticate, route, allowedScopes, ROLE_SCOPES, me, currentTicket, setMyName };
