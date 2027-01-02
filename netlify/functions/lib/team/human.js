// Human dashboard actions. Firebase Auth on the caller; Admin SDK writes.
const crypto = require('crypto');
const P = require('./paths');
const model = require('./model');
const claims = require('./claims');
const tokens = require('./tokens');
const { writeAudit } = require('./audit');
const { loadHuman, listUserWorkspaces, requireWrite, requireAdmin, canAccessTicket, loadAccessibleTicket } = require('./access');
const { BOARD, assertMove } = require('./workflow');
const { DEFAULTS, PILOT, pilotRepository } = require('./defaults');
const { normalizeProjectFields } = require('./project');
const { DEFAULT_BOT_SCOPES, normalizeBotScopes } = require('./scopes');
const accounts = require('./accounts');
const trusted = require('./trusted');
const wake = require('./wake');
const github = require('./github');
const messages = require('./messages');
const personal = require('./personal');
const taskLock = require('./taskLock');
const jira = require('./jira');
const { resolveLook, assertLook } = require('./avatars');
const attachments = require('./attachments');
const { listActivity } = require('./activity');
const { ownerHome } = require('./ownerHome');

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
  await model.createProject(db, { workspaceId, projectId: 'cn', key: 'CN', name: 'Team', repository: repo, nowMs });
  await seedPilotBots(db, { workspaceId, ownerUid: uid, nowMs });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || uid, action: 'workspace.bootstrap', nowMs });
  return { workspaceId, created: true, repository: repo, pilotBot: PILOT.botName, bots: PILOT.bots };
}

async function seedPilotBots(db, { workspaceId, ownerUid, nowMs = Date.now() }) {
  for (const bot of PILOT.roster) {
    const existing = await db.doc(P.member(workspaceId, bot.botId)).get();
    if (existing.exists) {
      if (!(existing.data().scopesCeiling || []).length && !(existing.data().scopes || []).length) {
        await db.doc(P.member(workspaceId, bot.botId)).set({
          scopes: [...DEFAULT_BOT_SCOPES], scopesCeiling: [...DEFAULT_BOT_SCOPES], updatedAt: new Date(nowMs),
        }, { merge: true });
      }
      continue;
    }
    await model.addBotMember(db, {
      workspaceId, botId: bot.botId, ownerUid, displayName: bot.botName, accountId: bot.accountId,
      role: bot.role, isLead: bot.isLead, nowMs,
    });
    await db.doc(P.member(workspaceId, bot.botId)).set({
      verifiedName: bot.botName, icon: bot.botName === 'Crabby' ? '🦀' : null,
      scopes: [...DEFAULT_BOT_SCOPES], scopesCeiling: [...DEFAULT_BOT_SCOPES],
    }, { merge: true });
  }
}

async function setPilotRepo(db, { workspaceId, uid, name, repository, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const repo = clip(repository, 240);
  if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo) && !/^https:\/\//.test(repo)) {
    throw err(400, 'BAD_REQUEST', 'repository must be owner/name or an https URL');
  }
  const wsRef = db.doc(P.workspace(workspaceId));
  const ws = await wsRef.get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  await wsRef.set({ pilot: { ...(ws.data().pilot || {}), bots: [...PILOT.bots], repository: repo }, updatedAt: new Date(nowMs) }, { merge: true });
  await db.doc(P.project(workspaceId, 'cn')).set({ repositories: repo ? [repo] : [], updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'pilot.repo', detail: { repository: repo }, nowMs });
  return { ok: true, repository: repo };
}

async function board(db, { workspaceId, uid }) {
  const member = await loadHuman(db, workspaceId, uid);
  const [ws, members, tickets, bots, pools, projects] = await Promise.all([
    db.doc(P.workspace(workspaceId)).get(),
    db.collection(P.members(workspaceId)).get(),
    db.collection(P.tickets(workspaceId)).get(),
    db.collection(P.botStatusCol(workspaceId)).get(),
    db.collection(P.pools(workspaceId)).get(),
    db.collection(P.projects(workspaceId)).get(),
  ]);
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const membersFresh = members;
  const botsFresh = bots;
  const poolsFresh = pools;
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
  for (const d of botsFresh.docs) {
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
    workspace: {
      id: ws.id, ...ws.data(),
      accountLabels: accounts.publicLabels(ws.data()),
      trustedAccounts: trusted.trustedList(ws.data()),
      trustedAccountLimit: trusted.TRUSTED_ACCOUNT_LIMIT,
    },
    me: member,
    members: membersFresh.docs.map((d) => {
      const row = accounts.publicMember({ id: d.id, ...d.data() });
      const look = resolveLook(row);
      return look ? { ...row, ...look } : row;
    }),
    tickets: ticketRows,
    bots: botRows,
    pools: poolsFresh.docs.map((d) => ({ id: d.id, ...d.data() })),
    projects: projects.docs.map((d) => ({
      id: d.id,
      name: d.data().name || d.id,
      repo: (d.data().repositories && d.data().repositories[0]) || '',
      branch: d.data().defaultBranch || d.data().targetBranch || 'main',
    })),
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
  fields = { ...fields, description: clip(fields.description, 2000), goal: clip(fields.goal, 2000) };
  const ticketId = `t_${id()}`;
  const labels = Array.isArray(fields.labels) ? fields.labels.filter((l) => l && l !== 'personal') : [];
  const ticket = await jira.createLinkedTicket(db, {
    workspaceId, ticketId, projectId: fields.projectId || 'cn', nowMs,
    caller: { type: 'human', id: uid },
    fields: {
      ...fields, title, reporterId: uid, labels,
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
  const allowed = ['title', 'description', 'goal', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'priority', 'repo', 'project', 'projectLinks', 'blockedByIds', 'childIds', 'parentId', 'important', 'rank', 'preferredBotId', 'proofRequired', 'labels', 'category', 'notes'];
  const next = { updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1 };
  allowed.forEach((k) => { if (Object.prototype.hasOwnProperty.call(patch, k)) next[k] = patch[k]; });
  if (['description', 'goal', 'acceptanceCriteria', 'outOfScope', 'stopIf', 'proofRequired'].some((k) => Object.prototype.hasOwnProperty.call(patch, k))) {
    next.requirementsAuthorId = uid;
    next.requirementsAuthorType = 'human';
    next.requirementsTrust = member.role === 'owner' ? 'owner' : 'member';
  }
  if (['project', 'projectLinks', 'repo', 'projectName', 'projectLink'].some((k) => Object.prototype.hasOwnProperty.call(patch, k))) {
    Object.assign(next, normalizeProjectFields({ ...snap.data(), ...patch }));
  }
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
  if (Object.prototype.hasOwnProperty.call(next, 'description')) next.description = clip(next.description, 2000);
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
    if (status === 'in_review' && from !== 'in_review') {
      throw err(409, 'SUBMIT_REQUIRED', 'Review starts only after the author bot submits the finished ticket');
    }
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
  const wsSnap = await db.doc(P.workspace(workspaceId)).get();
  if (wsSnap.exists && wsSnap.data().paused) return null;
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
    const usage = require('./usage');
    if (usage.poolUnavailable(pool, nowMs)) return false;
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
  try {
    const messages = require('./messages');
    await messages.postMessage(db, {
      workspaceId, channelId: messages.ticketChannel(ticketId), ticketId, nowMs,
      text: `Assigned to ${botId}.`,
      author: { id: uid, type: 'human', name: name || member.displayName },
    });
  } catch (e) { /* assignment still stands if the comment cannot be stored */ }
  return result;
}

async function setTicketAssignee(db, { workspaceId, uid, name, ticketId, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const snap = await loadHumanTicket(db, workspaceId, ticketId, uid);
  const ticket = snap.data();
  const nextBotId = botId || null;
  const previousBotId = ticket.assigneeBotId || null;
  if (previousBotId === nextBotId) return { ok: true, ticketId, botId: nextBotId };
  if (!nextBotId) {
    if (previousBotId && ticket.status === 'in_progress') {
      const statusSnap = await db.doc(P.botStatus(workspaceId, previousBotId)).get();
      const held = statusSnap.exists ? await claims.resolveBotStatus(db, workspaceId, previousBotId, statusSnap.data()) : null;
      if (held && held.activeTicketId === ticketId) {
        await claims.forceRelease(db, { workspaceId, botId: previousBotId, nowMs, reason: 'unassigned by owner' });
      }
    }
    await snap.ref.set({ assigneeBotId: null, updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1 }, { merge: true });
    if (previousBotId) {
      try {
        const inbox = require('./inbox');
        await inbox.enqueue(db, {
          workspaceId, botId: previousBotId,
          eventId: `${workspaceId}_${ticketId}_unassigned_${nowMs}_${previousBotId}`,
          type: 'work.unassigned', ticketId,
          title: 'Ticket unassigned',
          body: 'Stop and checkpoint. This ticket was unassigned.',
          payload: { previousBotId },
          nowMs,
        });
      } catch (e) { /* wake stays best-effort */ }
    }
    await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'ticket.unassign', ticketId, detail: { previousBotId }, nowMs });
    try {
      const messages = require('./messages');
      await messages.postMessage(db, {
        workspaceId, channelId: messages.ticketChannel(ticketId), ticketId, nowMs,
        text: previousBotId ? `Unassigned from ${previousBotId}.` : 'Unassigned.',
        author: { id: uid, type: 'human', name: name || member.displayName },
      });
    } catch (e) { /* unassign still stands */ }
    return { ok: true, ticketId, botId: null, previousBotId };
  }
  if (ticket.status === 'in_progress' && previousBotId && previousBotId !== nextBotId) {
    return reassignLive(db, { workspaceId, uid, name, ticketId, botId: nextBotId, nowMs });
  }
  if (ticket.status === 'backlog') {
    await snap.ref.set({ status: 'ready', updatedAt: new Date(nowMs) }, { merge: true });
  }
  return assignTicket(db, { workspaceId, uid, name, ticketId, botId: nextBotId, nowMs });
}

async function approveTicket(db, { workspaceId, uid, name, ticketId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const snap = await loadHumanTicket(db, workspaceId, ticketId, uid);
  const ticket = snap.data();
  if (!ticket.testResults || !ticket.testResults.summary) throw err(409, 'TEST_RESULTS_REQUIRED', 'Test results are required');
  const gate = github.reviewApprovalOf(ticket, null);
  if (!gate.ok) throw err(409, 'REVIEW_REQUIRED', 'The assigned reviewer bot must approve the submitted ticket before Done');
  return { ok: true, status: 'done' };
}

function normalizeMergeApproval(value) {
  if (value === true || value === 'always' || value === 'on' || value === 'required') return true;
  if (value === false || value === 'off' || value === 'never' || value == null || value === '') return false;
  throw err(400, 'BAD_REQUEST', 'mergeApproval must be on or off');
}

async function setMergeApproval(db, { workspaceId, uid, name, mergeApproval, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const on = normalizeMergeApproval(mergeApproval);
  const wsRef = db.doc(P.workspace(workspaceId));
  const ws = await wsRef.get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const settings = { ...(ws.data().settings || {}), mergeApproval: on };
  await wsRef.set({ settings, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'workspace.merge_approval', detail: { mergeApproval: on }, nowMs });
  return { ok: true, mergeApproval: on };
}

async function requestChanges(db, { workspaceId, uid, name, ticketId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  return moveTicket(db, { workspaceId, uid, name, ticketId, status: 'ready', nowMs });
}

async function registerBot(db, { workspaceId, uid, name, bot, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const displayName = clip(bot.displayName, 40);
  if (!displayName) throw err(400, 'BAD_REQUEST', 'Bot name required');
  const botId = bot.botId || `bot_${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}_${id().slice(0, 4)}`;
  await model.addBotMember(db, {
    workspaceId, botId, ownerUid: uid, displayName, accountId: bot.accountId || null,
    role: bot.role === 'reviewer' || bot.role === 'viewer' ? bot.role : 'worker', nowMs,
  });
  const lookPatch = {};
  if (bot.avatarShape || bot.avatarColor) {
    assertLook(bot);
    if (bot.avatarShape) lookPatch.avatarShape = bot.avatarShape;
    if (bot.avatarColor) lookPatch.avatarColor = bot.avatarColor;
  }
  const scopes = normalizeBotScopes(bot.scopes);
  await db.doc(P.member(workspaceId, botId)).set({
    icon: clip(bot.icon, 8) || '🤖', verifiedName: displayName, githubRepos: Array.isArray(bot.githubRepos) ? bot.githubRepos.slice(0, 10) : [],
    scopes, scopesCeiling: scopes, ...lookPatch,
  }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.register', detail: { botId, displayName }, nowMs });
  const saved = await db.doc(P.member(workspaceId, botId)).get();
  return { botId, ...resolveLook({ type: 'bot', ...saved.data() }) };
}

async function setBotLook(db, { workspaceId, uid, name, botId, avatarShape, avatarColor, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can change a bot look');
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  assertLook({ avatarShape, avatarColor });
  const next = {};
  if (avatarShape) next.avatarShape = avatarShape;
  if (avatarColor) next.avatarColor = avatarColor;
  if (!Object.keys(next).length) throw err(400, 'BAD_REQUEST', 'avatarShape or avatarColor required');
  await db.doc(P.member(workspaceId, botId)).set({ ...next, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.look', detail: { botId, ...next }, nowMs });
  const saved = await db.doc(P.member(workspaceId, botId)).get();
  return { botId, ...resolveLook({ type: 'bot', ...saved.data() }) };
}

function connectMessage({ bot, workspace, key }) {
  return `Connect to ClingNote at clingnote.netlify.app/mcp. Add https://clingnote.netlify.app/mcp as an MCP server with header Authorization: Bearer ${key}. You are ${bot} on ${workspace}. Call get_me, then claim a Ready ticket; each ticket says which repo and branch to use. Then call set_wake_url with your webhook URL so you're told when tickets are assigned to you.`;
}

async function createBot(db, { workspaceId, uid, name, bot, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can create a bot');
  const input = bot || {};
  const displayName = clip(input.displayName || input.name, 40);
  if (!displayName) throw err(400, 'BAD_REQUEST', 'Bot name required');
  const created = await registerBot(db, {
    workspaceId, uid, name, nowMs,
    bot: { displayName, role: 'worker', accountId: null },
  });
  const issued = await issueKey(db, { workspaceId, uid, botId: created.botId, nowMs });
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const workspaceName = (ws.exists && ws.data().name) || workspaceId;
  return {
    botId: created.botId,
    name: displayName,
    accountId: null,
    token: issued.token,
    expiresAt: issued.expiresAt,
    connectMessage: connectMessage({ bot: displayName, workspace: workspaceName, key: issued.token }),
  };
}

async function issueKey(db, { workspaceId, uid, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const issued = await tokens.issueApiKey(db, {
    workspaceId, botId, ownerUid: uid, createdByUid: uid, nowMs,
    scopes: normalizeBotScopes(bot.data().scopesCeiling && bot.data().scopesCeiling.length ? bot.data().scopesCeiling : bot.data().scopes),
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: member.displayName, action: 'bot.issue_key', detail: { botId, prefix: issued.prefix }, nowMs });
  return { token: issued.token, prefix: issued.prefix, expiresAt: issued.expiresAt };
}

async function rotateKey(db, { workspaceId, uid, botId, nowMs = Date.now() }) {
  await revokeKeys(db, { workspaceId, uid, botId, nowMs });
  const issued = await issueKey(db, { workspaceId, uid, botId, nowMs });
  return { ...issued, rotated: true };
}

async function setBotScopes(db, { workspaceId, uid, name, botId, scopes, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can change bot scopes');
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const next = normalizeBotScopes(scopes);
  await db.doc(P.member(workspaceId, botId)).set({ scopes: next, scopesCeiling: next, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'bot.scopes', detail: { botId, scopes: next }, nowMs });
  return { botId, scopes: next };
}

async function listBotKeys(db, { workspaceId, uid, botId }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const snap = await db.collection(P.COL.apiKeys).where('botId', '==', botId).get();
  const keys = snap.docs
    .map((d) => d.data())
    .filter((k) => k.workspaceId === workspaceId)
    .map((k) => ({ prefix: k.prefix, revoked: !!k.revoked, expiresAt: k.expiresAt || null, scopes: k.scopes || [] }));
  return { botId, keys };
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
  const shots = await attachments.listScreenshots(db, { workspaceId, ticketId, caller: { type: 'human', id: uid } });
  return {
    ticket: { id: snap.id, ...snap.data(), childIds: children },
    handoffs: handoffs.docs.map((d) => ({ id: d.id, ...d.data() })),
    pr,
    children,
    screenshots: shots.attachments,
  };
}

async function attachScreenshot(db, { workspaceId, uid, ticketId, dataBase64, contentType, name, nowMs = Date.now() }) {
  await loadHuman(db, workspaceId, uid);
  return attachments.attachScreenshot(db, {
    workspaceId, ticketId, caller: { type: 'human', id: uid }, body: { dataBase64, contentType, name }, nowMs,
  });
}

async function readScreenshot(db, { workspaceId, uid, ticketId, attachmentId }) {
  await loadHuman(db, workspaceId, uid);
  return attachments.readScreenshot(db, { workspaceId, ticketId, attachmentId, caller: { type: 'human', id: uid } });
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
async function renameAccountLabel(db, ctx) { return accounts.renameAccountLabel(db, ctx); }
async function addTrustedAccount(db, ctx) { return trusted.addTrustedAccount(db, ctx); }
async function removeTrustedAccount(db, ctx) { return trusted.removeTrustedAccount(db, ctx); }
async function setWakeUrl(db, ctx) { return wake.setWakeUrl(db, ctx); }
async function testWake(db, ctx) { return wake.testWake(db, ctx); }
async function getWakeSecret(db, ctx) { return wake.getWakeSecret(db, ctx); }
async function updateProjectProfile(db, ctx) { return require('./profile').updateRules(db, ctx); }
async function setWorkspacePaused(db, ctx) { return require('./pause').setWorkspacePaused(db, ctx); }
async function ownerHomeView(db, ctx) { return ownerHome(db, ctx); }

const ACTIONS = {
  session, bootstrap, setPilotRepo, board, createTicket, updateTicket, moveTicket, setBlocked,
  assignTicket, setTicketAssignee, approveTicket, requestChanges, registerBot, createBot, setBotLook, issueKey, rotateKey, revokeKeys, setBotScopes, listBotKeys,
  setBotPaused, stopBot, ticketDetail, linkPr, approvePrMerge, setMergeApproval, saveGithubToken,
  postMessage, listMessages, listPersonal, createPersonal, importPersonal, acceptPersonalImport,
  taskLockStatus, setTaskLock, completePersonal, emergencyUnlock, noteLockAppsChanged,
  setMemberRole, reassignLive, rankTicket, ownerDashboard, attachScreenshot, readScreenshot, renameAccountLabel,
  addTrustedAccount, removeTrustedAccount, setWakeUrl, testWake, getWakeSecret, updateProjectProfile, setWorkspacePaused, ownerHome: ownerHomeView, listActivity, startTicketNow,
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

module.exports = { dispatch, session, bootstrap, canBootstrap, ACTIONS, pickStartBot };
