// Human dashboard actions. Firebase Auth on the caller; Admin SDK writes.
const crypto = require('crypto');
const P = require('./paths');
const model = require('./model');
const claims = require('./claims');
const tokens = require('./tokens');
const { writeAudit } = require('./audit');
const { loadHuman, listUserWorkspaces, requireWrite, requireAdmin, canAccessTicket, loadAccessibleTicket } = require('./access');
const { BOARD, assertMove } = require('./workflow');
const { DEFAULTS, PILOT, DEV_BOTS, pilotRepository } = require('./defaults');
const { sanitizeScopes, scopesForPreset, ceilingOf, roleForScopes, presetOf } = require('./scopes');
const github = require('./github');
const messages = require('./messages');
const personal = require('./personal');
const taskLock = require('./taskLock');
const jira = require('./jira');
const attachments = require('./attachments');
const { listActivity } = require('./activity');
const { ownerHome } = require('./ownerHome');
const { avatarFor, validShape, validColor } = require('./avatars');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);
const id = () => crypto.randomBytes(8).toString('hex');

const ownerEmails = () => String(process.env.TEAM_OWNER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const ownerUids = () => String(process.env.TEAM_OWNER_UIDS || '').split(',').map((s) => s.trim()).filter(Boolean);

async function canBootstrap(db, { uid, email, emailVerified }) {
  if (!ownerUids().length && !ownerEmails().length) return false;
  if (ownerUids().includes(uid)) return true;
  if (emailVerified && email && ownerEmails().includes(String(email).toLowerCase())) return true;
  return false;
}

async function session(db, { uid, email, name, emailVerified }) {
  const workspaces = await listUserWorkspaces(db, uid);
  return {
    uid, email: email || null, name: name || null,
    workspaces,
    canBootstrap: workspaces.length ? false : await canBootstrap(db, { uid, email, emailVerified }),
  };
}

async function bootstrap(db, { uid, email, name, emailVerified, repository = null, nowMs = Date.now() }) {
  const existing = await listUserWorkspaces(db, uid);
  if (existing.length) return { workspaceId: existing[0].id, created: false };
  if (!(await canBootstrap(db, { uid, email, emailVerified }))) throw err(403, 'BOOTSTRAP_DENIED', 'Team setup is limited to the owner');
  const workspaceId = `ws_${id()}`;
  const repo = pilotRepository(repository);
  await model.createWorkspace(db, { workspaceId, name: 'Team', ownerUid: uid, ownerName: name || 'Owner', nowMs, repository: repo });
  await model.createProject(db, { workspaceId, projectId: 'cn', key: 'CN', name: 'ClingNote', repository: repo, nowMs });
  await model.addBotMember(db, { workspaceId, botId: PILOT.botId, ownerUid: uid, displayName: PILOT.botName, accountId: PILOT.accountId, role: 'worker', isLead: true, nowMs });
  await db.doc(P.member(workspaceId, PILOT.botId)).set({ icon: '🦀', verifiedName: PILOT.botName, avatarShape: 'star', avatarColor: 'red' }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || uid, action: 'workspace.bootstrap', nowMs });
  return { workspaceId, created: true, repository: repo, pilotBot: PILOT.botName };
}

async function setPilotRepo(db, { workspaceId, uid, name, repository, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const repo = clip(repository, 120);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw err(400, 'BAD_REQUEST', 'repository must look like owner/name');
  const wsRef = db.doc(P.workspace(workspaceId));
  const ws = await wsRef.get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  await wsRef.set({ pilot: { ...(ws.data().pilot || {}), bots: [...PILOT.bots], repository: repo }, updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.project(workspaceId, 'cn')).set({ repositories: [repo], updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'pilot.repo', detail: { repository: repo }, nowMs });
  return { ok: true, repository: repo };
}

async function board(db, { workspaceId, uid }) {
  const member = await loadHuman(db, workspaceId, uid);
  const [ws, members, tickets, bots, pools] = await Promise.all([
    db.doc(P.workspace(workspaceId)).get(),
    db.collection(P.members(workspaceId)).get(),
    db.collection(P.tickets(workspaceId)).get(),
    db.collection(P.botStatusCol(workspaceId)).get(),
    db.collection(P.pools(workspaceId)).get(),
  ]);
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const ticketByIdAll = Object.fromEntries(tickets.docs.map((d) => [d.id, d.data()]));
  const ticketRows = tickets.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => !(t.labels || []).includes('personal') && canAccessTicket({ type: 'human', id: uid }, t))
    .map((t) => ({
      ...t,
      childIds: (t.childIds || []).filter((childId) => {
        const child = ticketByIdAll[childId];
        return child && !(child.labels || []).includes('personal') && canAccessTicket({ type: 'human', id: uid }, child);
      }),
    }));
  const ticketById = Object.fromEntries(tickets.docs.map((d) => [d.id, d.data()]));
  const botRows = [];
  for (const d of bots.docs) {
    const row = { id: d.id, ...d.data() };
    let ticketId = row.activeTicketId;
    if (ticketId === 'personal') {
      const secret = await db.doc(P.botWorkSecret(workspaceId, d.id)).get();
      ticketId = secret.exists ? secret.data().activeTicketId : null;
      row.leaseId = secret.exists ? secret.data().leaseId : null;
    }
    const ticket = ticketId ? ticketById[ticketId] : null;
    if (ticketId && (!ticket || ((ticket.labels || []).includes('personal') && !canAccessTicket({ type: 'human', id: uid }, ticket)))) {
      row.activeTicketId = null;
      row.leaseId = null;
    } else if (ticketId) {
      row.activeTicketId = ticketId;
    }
    botRows.push(row);
  }
  return {
    workspace: { id: ws.id, ...ws.data() },
    me: member,
    members: members.docs.map((d) => ({ id: d.id, ...d.data() })),
    tickets: ticketRows,
    bots: botRows,
    pools: pools.docs.map((d) => ({ id: d.id, ...d.data() })),
    columns: BOARD,
    dashboard: {
      open: ticketRows.filter((t) => t.status !== 'done').length,
      review: ticketRows.filter((t) => t.status === 'in_review').length,
      blocked: ticketRows.filter((t) => t.blocked).length,
      working: botRows.filter((b) => b.activeTicketId).length,
    },
  };
}

async function createTicket(db, { workspaceId, uid, name, fields, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const title = clip(fields.title, 140);
  if (!title) throw err(400, 'BAD_REQUEST', 'Title required');
  const ticketId = `t_${id()}`;
  const labels = Array.isArray(fields.labels) ? fields.labels.filter((l) => l && l !== 'personal') : [];
  const ticket = await jira.createLinkedTicket(db, {
    workspaceId, ticketId, projectId: fields.projectId || 'cn', nowMs,
    caller: { type: 'human', id: uid },
    fields: {
      ...fields, title, description: clip(fields.description, 4000), reporterId: uid, labels,
      status: fields.status === 'backlog' ? 'backlog' : (fields.status || 'ready'),
      childIds: [],
      acceptanceCriteria: Array.isArray(fields.acceptanceCriteria) ? fields.acceptanceCriteria.map((x) => clip(x, 200)).filter(Boolean).slice(0, 20) : [],
    },
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.create', ticketId, nowMs });
  return { ticketId, ticket };
}

async function loadHumanTicket(db, workspaceId, ticketId, uid) {
  return loadAccessibleTicket(db, workspaceId, ticketId, { type: 'human', id: uid });
}

async function visibleChildIds(db, workspaceId, uid, childIds) {
  if (!Array.isArray(childIds)) throw err(400, 'BAD_REQUEST', 'childIds must be an array');
  const visible = [];
  for (const childId of childIds) {
    const child = await db.doc(P.ticket(workspaceId, childId)).get();
    if (!child.exists || !canAccessTicket({ type: 'human', id: uid }, child.data())) {
      throw err(404, 'NOT_FOUND', 'Ticket not found');
    }
    visible.push(childId);
  }
  return visible;
}

async function readableChildIds(db, workspaceId, uid, childIds) {
  const visible = [];
  for (const childId of childIds || []) {
    const child = await db.doc(P.ticket(workspaceId, childId)).get();
    if (child.exists && canAccessTicket({ type: 'human', id: uid }, child.data())) visible.push(childId);
  }
  return visible;
}

async function updateTicket(db, { workspaceId, uid, name, ticketId, patch, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const ref = db.doc(P.ticket(workspaceId, ticketId));
  const snap = await loadHumanTicket(db, workspaceId, ticketId, uid);
  const allowed = ['title', 'goal', 'description', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'priority', 'repo', 'blockedByIds', 'childIds', 'parentId', 'important', 'rank', 'preferredBotId', 'proofRequired', 'labels', 'category', 'notes'];
  const next = { updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1 };
  allowed.forEach((k) => { if (Object.prototype.hasOwnProperty.call(patch, k)) next[k] = patch[k]; });
  if (Object.prototype.hasOwnProperty.call(patch, 'labels')) {
    next.labels = personal.assertPersonalLabelChange(snap.data(), uid, patch.labels);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'childIds')) {
    next.childIds = await visibleChildIds(db, workspaceId, uid, patch.childIds);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'parentId') && patch.parentId) {
    await loadHumanTicket(db, workspaceId, patch.parentId, uid);
  }
  if (next.title) next.title = clip(next.title, 140);
  if (Object.prototype.hasOwnProperty.call(patch, 'description')) next.description = clip(patch.description, 4000);
  if (Object.prototype.hasOwnProperty.call(patch, 'category')) next.category = patch.category === 'personal' ? 'personal' : 'work';
  if (Object.prototype.hasOwnProperty.call(patch, 'notes')) next.notes = clip(patch.notes, 2000);
  if (Object.prototype.hasOwnProperty.call(patch, 'repo')) next.repo = clip(patch.repo, 120);
  if (patch.requirementsBump) next.requirementsVersion = (snap.data().requirementsVersion || 1) + 1;
  await jira.syncTicketLinks(db, { workspaceId, ticketId, uid, patch, fields: next, nowMs });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.update', ticketId, nowMs });
  return { ok: true };
}

async function moveTicket(db, { workspaceId, uid, name, ticketId, status, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  const ticketSnap0 = await loadHumanTicket(db, workspaceId, ticketId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can move tickets');
  if (status === 'in_progress' && (ticketSnap0.data().status === 'ready' || ticketSnap0.data().status === 'backlog')) {
    return startTicketNow(db, { workspaceId, uid, name, ticketId, nowMs });
  }
  const wsRef = db.doc(P.workspace(workspaceId));
  const ticketRef = db.doc(P.ticket(workspaceId, ticketId));
  await db.runTransaction(async (tx) => {
    const [wsSnap, ticketSnap] = await Promise.all([tx.get(wsRef), tx.get(ticketRef)]);
    if (!ticketSnap.exists) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const ticket = ticketSnap.data();
    if (!canAccessTicket({ type: 'human', id: uid }, ticket)) throw err(404, 'NOT_FOUND', 'Ticket not found');
    const from = ticket.status;
    assertMove(from, status);
    if (status === 'in_progress') throw err(409, 'CLAIM_REQUIRED', 'In progress starts when a bot claims the ticket');
    const ws = wsSnap.data() || {};
    let reviewCount = ws.reviewCount || 0;
    if (status === 'in_review' && from !== 'in_review') {
      const cap = ws.reviewWipLimit || DEFAULTS.reviewWipLimit;
      if (reviewCount >= cap) throw err(409, 'REVIEW_WIP_LIMIT', 'Review queue is full');
      reviewCount += 1;
    }
    if (from === 'in_review' && status !== 'in_review') reviewCount = Math.max(0, reviewCount - 1);
    tx.set(ticketRef, {
      status, changesRequested: status === 'ready' && from === 'in_review',
      updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1,
    }, { merge: true });
    tx.set(wsRef, { reviewCount, updatedAt: new Date(nowMs) }, { merge: true });
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.move', ticketId, detail: { status }, nowMs });
  return { ok: true, status };
}

async function setBlocked(db, { workspaceId, uid, name, ticketId, blocked, reason, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const ref = db.doc(P.ticket(workspaceId, ticketId));
  const snap = await loadHumanTicket(db, workspaceId, ticketId, uid);
  await ref.set({
    blocked: !!blocked, blockedReason: blocked ? clip(reason, 240) || 'Blocked' : null,
    updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1,
  }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: blocked ? 'ticket.block' : 'ticket.unblock', ticketId, nowMs });
  return { ok: true };
}

async function pickStartBot(db, workspaceId, ticket, nowMs) {
  const [members, statuses, pools] = await Promise.all([
    db.collection(P.members(workspaceId)).get(),
    db.collection(P.botStatusCol(workspaceId)).get(),
    db.collection(P.pools(workspaceId)).get(),
  ]);
  const statusById = Object.fromEntries(statuses.docs.map((d) => [d.id, d.data()]));
  const poolById = Object.fromEntries(pools.docs.map((d) => [d.id, d.data()]));
  const idle = members.docs.map((d) => ({ id: d.id, ...d.data() })).filter((bot) => {
    if (bot.type !== 'bot' || bot.status !== 'active' || bot.role === 'viewer') return false;
    const st = statusById[bot.id] || {};
    if (st.paused || st.activeTicketId || st.activeReviewTicketId) return false;
    const pool = poolById[bot.accountId];
    if (pool && pool.paused) return false;
    return true;
  });
  const preferredId = ticket.preferredBotId || null;
  if (preferredId) {
    const preferred = idle.find((bot) => bot.id === preferredId);
    if (preferred) return preferred;
  }
  if (!idle.length) return null;
  idle.sort((a, b) => {
    const loadA = (poolById[a.accountId] && poolById[a.accountId].activeCount) || 0;
    const loadB = (poolById[b.accountId] && poolById[b.accountId].activeCount) || 0;
    return loadA - loadB || String(a.id).localeCompare(String(b.id));
  });
  return idle[0];
}

async function startTicketNow(db, { workspaceId, uid, name, ticketId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can start a ticket now');
  const snap = await loadHumanTicket(db, workspaceId, ticketId, uid);
  const ticket = snap.data();
  if (ticket.status !== 'ready' && ticket.status !== 'backlog') {
    throw err(409, 'BAD_TRANSITION', 'Only Ready or Backlog tickets can start now');
  }
  if (ticket.status === 'backlog') {
    await db.doc(P.ticket(workspaceId, ticketId)).set({ status: 'ready', updatedAt: new Date(nowMs) }, { merge: true });
  }
  const bot = await pickStartBot(db, workspaceId, ticket, nowMs);
  const ws = (await db.doc(P.workspace(workspaceId)).get()).data() || {};
  if (!bot) {
    await db.doc(P.ticket(workspaceId, ticketId)).set({
      status: 'ready', nextUp: true, nextUpReason: 'Next up, all bots busy', updatedAt: new Date(nowMs),
    }, { merge: true });
    const { outboxRecord, writeOutbox } = require('./outbox');
    await db.runTransaction(async (tx) => {
      writeOutbox(tx, db, outboxRecord({
        eventId: `${workspaceId}_${ticketId}_next_up_busy`,
        workspaceId, type: 'ticket.next_up_busy', recipientUid: ws.ownerUid || uid, ticketId,
        title: 'All bots busy',
        body: `All bots busy. '${ticket.title}' is next up`,
        nowMs, notificationSettings: ws.notificationSettings || {},
      }));
    });
    await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.next_up', ticketId, nowMs });
    return { ok: true, status: 'ready', started: false, nextUp: true, reason: 'Next up, all bots busy' };
  }
  const result = await claims.assignTicket(db, {
    workspaceId, botId: bot.id, ticketId, assignedBy: uid, balanceOverride: !!ticket.preferredBotId,
    idempotencyKey: `start-${ticketId}-${bot.id}-${nowMs}`, nowMs,
  });
  await db.doc(P.ticket(workspaceId, ticketId)).set({ nextUp: false, nextUpReason: null }, { merge: true });
  const { outboxRecord, writeOutbox } = require('./outbox');
  await db.runTransaction(async (tx) => {
    writeOutbox(tx, db, outboxRecord({
      eventId: `${workspaceId}_${ticketId}_wake_${bot.id}_${nowMs}`,
      workspaceId, type: 'bot.wake', recipientBotId: bot.id, ticketId, botId: bot.id,
      title: 'Wake', body: `${bot.displayName || bot.id} should start ${ticket.key || ticketId}`,
      nowMs,
    }));
  });
  await writeAudit(db, {
    workspaceId, actorType: 'bot', actorId: bot.id, actorName: bot.verifiedName || bot.displayName || bot.id,
    action: 'ticket.started', ticketId, detail: { startedBy: uid }, nowMs,
  });
  return { ok: true, status: 'in_progress', started: true, botId: bot.id, claim: result };
}

async function assignTicket(db, { workspaceId, uid, name, ticketId, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  await loadHumanTicket(db, workspaceId, ticketId, uid);
  const result = await claims.assignTicket(db, {
    workspaceId, botId, ticketId, assignedBy: uid, balanceOverride: true,
    idempotencyKey: `assign-${ticketId}-${botId}-${nowMs}`, nowMs,
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.assign', ticketId, detail: { botId }, nowMs });
  return result;
}

async function approveTicket(db, { workspaceId, uid, name, ticketId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  return moveTicket(db, { workspaceId, uid, name, ticketId, status: 'done', nowMs });
}

async function requestChanges(db, { workspaceId, uid, name, ticketId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  return moveTicket(db, { workspaceId, uid, name, ticketId, status: 'ready', nowMs });
}

function resolveGrant({ preset, scopes, role }) {
  if (preset) return scopesForPreset(preset);
  if (Array.isArray(scopes) && scopes.length) return sanitizeScopes(scopes);
  if (role === 'reviewer') return scopesForPreset('review');
  if (role === 'viewer') return scopesForPreset('viewer');
  return scopesForPreset('work');
}

async function registerBot(db, { workspaceId, uid, name, bot, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const spec = bot || {};
  const displayName = clip(spec.displayName, 40);
  if (!displayName) throw err(400, 'BAD_REQUEST', 'Bot name required');
  const botId = spec.botId || `bot_${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}_${id().slice(0, 4)}`;
  const existing = await db.doc(P.member(workspaceId, botId)).get();
  if (existing.exists) throw err(409, 'BOT_EXISTS', 'A bot with that id already exists');
  const scopesCeiling = resolveGrant({ preset: spec.preset, scopes: spec.scopes, role: spec.role });
  const role = spec.role === 'reviewer' || spec.role === 'viewer' || spec.role === 'worker' ? spec.role : roleForScopes(scopesCeiling);
  await model.addBotMember(db, {
    workspaceId, botId, ownerUid: uid, displayName, accountId: spec.accountId || 'acct-grok-1',
    role, scopesCeiling, nowMs,
  });
  const used = (await db.collection(P.members(workspaceId)).get()).docs.map((d) => d.data());
  const look = avatarFor(botId, spec, used);
  await db.doc(P.member(workspaceId, botId)).set({
    icon: clip(spec.icon, 8) || '🤖', verifiedName: displayName, githubRepos: Array.isArray(spec.githubRepos) ? spec.githubRepos.slice(0, 10) : [],
    scopesCeiling, role, ...look,
  }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.register', detail: { botId, displayName, preset: presetOf({ scopesCeiling, role }) }, nowMs });
  return { botId, scopesCeiling, role };
}

async function seedDevBots(db, { workspaceId, uid, name, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const created = [];
  for (const spec of DEV_BOTS) {
    const snap = await db.doc(P.member(workspaceId, spec.botId)).get();
    if (snap.exists) continue;
    await registerBot(db, { workspaceId, uid, name, bot: spec, nowMs });
    created.push(spec.botId);
  }
  const wsRef = db.doc(P.workspace(workspaceId));
  const ws = await wsRef.get();
  if (ws.exists) {
    const bots = [...new Set([...(ws.data().pilot && ws.data().pilot.bots ? ws.data().pilot.bots : PILOT.bots), ...DEV_BOTS.map((b) => b.displayName)])];
    await wsRef.set({ pilot: { ...(ws.data().pilot || {}), bots }, updatedAt: new Date(nowMs) }, { merge: true });
  }
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.seed', detail: { created }, nowMs });
  return { created, bots: DEV_BOTS.map((b) => b.botId) };
}

async function setBotScopes(db, { workspaceId, uid, name, botId, scopes, preset, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const ref = db.doc(P.member(workspaceId, botId));
  const bot = await ref.get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const scopesCeiling = preset ? scopesForPreset(preset) : sanitizeScopes(scopes);
  const role = roleForScopes(scopesCeiling);
  await ref.set({ scopesCeiling, role, updatedAt: new Date(nowMs), version: (bot.data().version || 1) + 1 }, { merge: true });
  const keys = await db.collection(P.COL.apiKeys).where('botId', '==', botId).get();
  for (const d of keys.docs) {
    if (d.data().workspaceId !== workspaceId || d.data().revoked) continue;
    await d.ref.set({ scopes: scopesCeiling }, { merge: true });
  }
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.scopes', detail: { botId, preset: presetOf({ scopesCeiling, role }), scopes: scopesCeiling }, nowMs });
  return { ok: true, botId, scopesCeiling, role, preset: presetOf({ scopesCeiling, role }) };
}

async function listBotKeys(db, { workspaceId, uid, botId }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const snap = await db.collection(P.COL.apiKeys).where('botId', '==', botId).get();
  const keys = snap.docs
    .filter((d) => d.data().workspaceId === workspaceId)
    .map((d) => ({
      prefix: d.data().prefix, revoked: !!d.data().revoked, expiresAt: d.data().expiresAt || null,
      scopes: d.data().scopes || [], createdAt: d.data().createdAt || null,
    }));
  return {
    botId, keys, scopesCeiling: ceilingOf({ ...bot.data() }), preset: presetOf(bot.data()), role: bot.data().role,
  };
}

async function issueKey(db, { workspaceId, uid, botId, scopes, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const ceiling = ceilingOf(bot.data());
  const requested = Array.isArray(scopes) && scopes.length ? sanitizeScopes(scopes) : ceiling;
  const extra = requested.filter((s) => !ceiling.includes(s));
  if (extra.length) throw err(403, 'SCOPE_DENIED', `Scope ${extra[0]} is above this bot's ceiling`);
  const issued = await tokens.issueApiKey(db, {
    workspaceId, botId, ownerUid: uid, createdByUid: uid, nowMs, scopes: requested,
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: member.displayName, action: 'bot.issue_key', detail: { botId, prefix: issued.prefix }, nowMs });
  return { token: issued.token, prefix: issued.prefix, expiresAt: issued.expiresAt, scopes: requested };
}

async function revokeKeys(db, { workspaceId, uid, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const snap = await db.collection(P.COL.apiKeys).where('botId', '==', botId).get();
  let n = 0;
  for (const d of snap.docs) {
    if (d.data().workspaceId !== workspaceId) continue;
    await d.ref.set({ revoked: true, revokedAt: new Date(nowMs) }, { merge: true });
    n += 1;
  }
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: member.displayName, action: 'bot.revoke_keys', detail: { botId }, nowMs });
  return { revoked: n };
}

async function currentBotTicketId(db, workspaceId, botId) {
  const snap = await db.doc(P.botStatus(workspaceId, botId)).get();
  if (!snap.exists) return null;
  const status = await claims.resolveBotStatus(db, workspaceId, botId, snap.data());
  return status.activeTicketId || null;
}

async function visibleTicketId(db, workspaceId, ticketId, uid) {
  if (!ticketId) return null;
  const snap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  if (!snap.exists) return ticketId;
  if ((snap.data().labels || []).includes('personal') && !canAccessTicket({ type: 'human', id: uid }, snap.data())) {
    return 'personal';
  }
  return ticketId;
}

async function setBotAvatar(db, { workspaceId, uid, name, botId, avatarShape, avatarColor, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const ref = db.doc(P.member(workspaceId, botId));
  const bot = await ref.get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const shape = validShape(avatarShape);
  const color = validColor(avatarColor);
  if (!shape || !color) throw err(400, 'BAD_REQUEST', 'Pick a shape and color from the palette');
  await ref.set({ avatarShape: shape, avatarColor: color, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.avatar', detail: { botId, avatarShape: shape, avatarColor: color }, nowMs });
  return { ok: true, botId, avatarShape: shape, avatarColor: color };
}

async function setBotPaused(db, { workspaceId, uid, name, botId, paused, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const statusRef = db.doc(P.botStatus(workspaceId, botId));
  const snap = await statusRef.get();
  if (!snap.exists) throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const ticketId = await currentBotTicketId(db, workspaceId, botId);
  await statusRef.set({
    paused: !!paused, state: paused ? 'paused' : (snap.data().activeTicketId ? 'working' : 'idle'),
    updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1,
  }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: paused ? 'bot.pause' : 'bot.play', ticketId, detail: { botId }, nowMs });
  return { ok: true, paused: !!paused };
}

async function stopBot(db, { workspaceId, uid, name, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const ticketId = await currentBotTicketId(db, workspaceId, botId);
  await setBotPaused(db, { workspaceId, uid, name, botId, paused: true, nowMs });
  const released = await claims.forceRelease(db, { workspaceId, botId, nowMs, reason: 'stopped by owner' });
  const realTicketId = released.ticketId || ticketId || null;
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'bot.stop', ticketId: realTicketId, detail: { botId, released: { released: !!released.released, ticketId: realTicketId } }, nowMs,
  });
  return { ok: true, released: !!released.released, ticketId: await visibleTicketId(db, workspaceId, realTicketId, uid) };
}

async function ticketDetail(db, { workspaceId, uid, ticketId }) {
  await loadHuman(db, workspaceId, uid);
  const snap = await loadHumanTicket(db, workspaceId, ticketId, uid);
  const ticket = snap.data();
  const handoffs = await db.collection(P.handoffs(workspaceId, ticketId)).get();
  const prId = snap.data().currentPrId;
  const prSnap = prId ? await db.doc(P.pr(workspaceId, prId)).get() : null;
  const pr = prSnap && prSnap.exists && (!prSnap.data().ticketId || prSnap.data().ticketId === ticketId)
    ? { id: prSnap.id, ...prSnap.data() }
    : null;
  const children = await readableChildIds(db, workspaceId, uid, ticket.childIds);
  const files = await attachments.listAttachments(db, { workspaceId, ticketId, caller: { type: 'human', id: uid } });
  return {
    ticket: { id: snap.id, ...snap.data(), childIds: children },
    handoffs: handoffs.docs.map((d) => ({ id: d.id, ...d.data() })),
    pr,
    children,
    attachments: files,
  };
}

async function getAttachment(db, { workspaceId, uid, ticketId, attachmentId }) {
  await loadHuman(db, workspaceId, uid);
  return attachments.readAttachment(db, {
    workspaceId, ticketId, attachmentId, caller: { type: 'human', id: uid },
  });
}

async function linkPr(db, { workspaceId, uid, name, ticketId, pr, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  await loadHumanTicket(db, workspaceId, ticketId, uid);
  return github.linkPullRequest(db, { workspaceId, actor: { type: 'human', id: uid, name: name || member.displayName }, ticketId, pr, nowMs });
}

async function approvePrMerge(db, { workspaceId, uid, name, prId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const snap = await db.doc(P.pr(workspaceId, prId)).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  if (snap.data().ticketId) await loadHumanTicket(db, workspaceId, snap.data().ticketId, uid);
  return github.approveMerge(db, { workspaceId, uid, name, prId, nowMs });
}
async function saveGithubToken(db, ctx) { return github.saveBotGithubToken(db, ctx); }
async function postMessage(db, ctx) { return messages.humanPost(db, ctx); }
async function listMessages(db, ctx) { return messages.humanList(db, ctx); }
async function listPersonal(db, ctx) { return personal.listPersonal(db, ctx); }
async function createPersonal(db, ctx) { return personal.createPersonal(db, ctx); }
async function importPersonal(db, ctx) { return personal.importDraft(db, ctx); }
async function acceptPersonalImport(db, ctx) { return personal.acceptImport(db, ctx); }
async function taskLockStatus(db, ctx) { return taskLock.taskLockStatus(db, ctx); }
async function setTaskLock(db, ctx) { return taskLock.setTaskLock(db, ctx); }
async function completePersonal(db, ctx) { return taskLock.completePersonal(db, ctx); }
async function emergencyUnlock(db, ctx) { return taskLock.emergencyUnlock(db, ctx); }
async function noteLockAppsChanged(db, ctx) { return taskLock.noteLockAppsChanged(db, ctx); }
async function setMemberRole(db, ctx) { return jira.setMemberRole(db, ctx); }
async function reassignLive(db, ctx) { return jira.reassignLive(db, ctx); }
async function rankTicket(db, ctx) { return jira.rankTicket(db, ctx); }
async function ownerDashboard(db, ctx) { return jira.ownerDashboard(db, ctx); }
async function ownerHomeView(db, ctx) { return ownerHome(db, ctx); }

const ACTIONS = {
  session, bootstrap, setPilotRepo, board, createTicket, updateTicket, moveTicket, setBlocked,
  assignTicket, approveTicket, requestChanges, registerBot, seedDevBots, setBotScopes, listBotKeys, issueKey, revokeKeys,
  setBotPaused, stopBot, ticketDetail, linkPr, approvePrMerge, saveGithubToken,
  postMessage, listMessages, listPersonal, createPersonal, importPersonal, acceptPersonalImport,
  taskLockStatus, setTaskLock, completePersonal, emergencyUnlock, noteLockAppsChanged,
  setMemberRole, reassignLive, rankTicket, ownerDashboard, ownerHome: ownerHomeView, getAttachment, setBotAvatar, listActivity, startTicketNow,
};

const IDENTITY_FIELDS = ['uid', 'email', 'name', 'emailVerified', 'email_verified', 'nowMs'];

function stripIdentity(body) {
  const safe = { ...(body || {}) };
  IDENTITY_FIELDS.forEach((key) => { delete safe[key]; });
  return safe;
}

async function dispatch(db, authUser, body, nowMs = Date.now()) {
  const action = body && body.action;
  if (!ACTIONS[action]) throw err(400, 'BAD_ACTION', 'Unknown action');
  const ctx = {
    ...stripIdentity(body),
    uid: authUser.uid,
    email: authUser.email,
    name: authUser.name,
    emailVerified: !!authUser.emailVerified,
    nowMs,
  };
  if (action !== 'session' && action !== 'bootstrap' && !ctx.workspaceId) throw err(400, 'BAD_REQUEST', 'workspaceId required');
  return ACTIONS[action](db, ctx);
}

module.exports = { dispatch, session, bootstrap, canBootstrap, ACTIONS };
