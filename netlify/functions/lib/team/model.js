// Server-side writers for Team workspace bootstrap. Admin SDK only.
const P = require('./paths');
const { DEFAULTS, PILOT, pilotRepository } = require('./defaults');
const { lookForNewBot } = require('./avatars');
const { normalizeProjectFields } = require('./project');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const nowDate = (nowMs) => new Date(nowMs);

const emptyRoleCard = () => ({ projects: [], ticketTypes: [], labels: [], skills: [], denyLabels: [], denyProjects: [] });

async function createWorkspace(db, { workspaceId, name, ownerUid, ownerName, nowMs = Date.now(), repository = null }) {
  if (!workspaceId || !ownerUid) throw err(400, 'BAD_REQUEST', 'workspaceId and ownerUid required');
  const now = nowDate(nowMs);
  const settings = { ...DEFAULTS, notifications: { ...DEFAULTS.notifications }, riskyMerge: { ...DEFAULTS.riskyMerge } };
  const ws = {
    name: name || 'Team', ownerUid, status: 'active', settings,
    reviewCount: 0, reviewWipLimit: settings.reviewWipLimit,
    notificationSettings: settings.notifications,
    pilot: { bots: [...PILOT.bots], repository: pilotRepository(repository) },
    createdAt: now, updatedAt: now, version: 1,
  };
  const batch = db.batch();
  batch.set(db.doc(P.workspace(workspaceId)), ws);
  batch.set(db.doc(P.member(workspaceId, ownerUid)), {
    type: 'human', uid: ownerUid, ownerUid, handle: ownerName || ownerUid, displayName: ownerName || 'Owner',
    icon: null, platform: null, accountId: null, role: 'owner', isLead: false, roleCard: null,
    projectGrants: [], scopesCeiling: [], status: 'active', createdAt: now, updatedAt: now, version: 1,
  });
  batch.set(db.doc(P.userWorkspace(ownerUid, workspaceId)), {
    workspaceId, memberId: ownerUid, role: 'owner', name: ws.name, status: 'active', updatedAt: now,
  });
  await batch.commit();
  return ws;
}

async function addHumanMember(db, { workspaceId, uid, displayName, role = 'member', nowMs = Date.now() }) {
  const now = nowDate(nowMs);
  const ws = await db.doc(P.workspace(workspaceId)).get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const batch = db.batch();
  batch.set(db.doc(P.member(workspaceId, uid)), {
    type: 'human', uid, ownerUid: uid, handle: displayName || uid, displayName: displayName || uid,
    icon: null, platform: null, accountId: null, role, isLead: false, roleCard: null,
    projectGrants: [], scopesCeiling: [], status: 'active', createdAt: now, updatedAt: now, version: 1,
  });
  batch.set(db.doc(P.userWorkspace(uid, workspaceId)), {
    workspaceId, memberId: uid, role, name: ws.data().name, status: 'active', updatedAt: now,
  });
  await batch.commit();
}

async function addBotMember(db, { workspaceId, botId, ownerUid, displayName, accountId = null, role = 'worker', isLead = false, roleCard = null, nowMs = Date.now() }) {
  const now = nowDate(nowMs);
  const owner = await db.doc(P.member(workspaceId, ownerUid)).get();
  if (!owner.exists || owner.data().type !== 'human' || owner.data().status !== 'active') {
    throw err(403, 'OWNER_NOT_MEMBER', 'Bot owner must be an active human member');
  }
  const existing = await db.collection(P.members(workspaceId)).get();
  const look = lookForNewBot(displayName || botId, existing.docs.map((d) => ({ id: d.id, ...d.data() })));
  const batch = db.batch();
  batch.set(db.doc(P.member(workspaceId, botId)), {
    type: 'bot', uid: null, ownerUid, handle: `${String(displayName || botId).toLowerCase()}-owner`,
    displayName: displayName || botId, icon: null, platform: 'grok-bot', accountId: accountId || null, role, isLead: !!isLead,
    roleCard: roleCard || emptyRoleCard(), projectGrants: [], scopes: ['work', 'review'], scopesCeiling: ['work', 'review'], status: 'active',
    avatarShape: look.avatarShape, avatarColor: look.avatarColor,
    createdAt: now, updatedAt: now, version: 1,
  });
  batch.set(db.doc(P.botStatus(workspaceId, botId)), {
    workspaceId, botId, ownerUid, accountId: accountId || null, activeTicketId: null, activeReviewTicketId: null,
    leaseId: null, leaseKind: null, leaseExpiresAt: null, leaseMaxUntil: null,
    lastHeartbeatAt: null, lastProgressAt: null, state: 'idle', paused: false, waking: false,
    updatedAt: now, version: 1,
  });
  if (!accountId) {
    await batch.commit();
    return;
  }
  const poolRef = db.doc(P.pool(workspaceId, accountId));
  const poolSnap = await poolRef.get();
  if (!poolSnap.exists) {
    batch.set(poolRef, {
      workspaceId, accountId, activeCount: 0, idleBotCount: 1, idleBotIds: [botId], paused: false,
      dailyBudget: null, usageToday: 0, usageDay: null, health: 'ok', lastCheckInAt: now,
      updatedAt: now, version: 1,
    });
  } else {
    const idle = new Set(poolSnap.data().idleBotIds || []);
    idle.add(botId);
    batch.set(poolRef, { idleBotIds: [...idle], idleBotCount: idle.size, updatedAt: now, version: (poolSnap.data().version || 1) + 1 }, { merge: true });
  }
  await batch.commit();
}

async function createProject(db, { workspaceId, projectId, key, name, repository, targetBranch = 'main', nowMs = Date.now() }) {
  const now = nowDate(nowMs);
  const doc = {
    key, name: name || key, counter: 0, repositories: repository ? [repository] : [],
    links: repository && /^https:\/\//.test(repository) ? [{ kind: 'repo', url: repository }] : [],
    targetBranch, defaultBranch: targetBranch, setupCommand: '', testCommand: '', conventions: '',
    mergePolicy: 'risky-only', createdAt: now, updatedAt: now, version: 1,
  };
  await db.doc(P.project(workspaceId, projectId)).set(doc);
  return doc;
}

async function createTicket(db, { workspaceId, ticketId, projectId, fields, nowMs = Date.now() }) {
  const now = nowDate(nowMs);
  const projectRef = db.doc(P.project(workspaceId, projectId));
  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) throw err(404, 'NOT_FOUND', 'Project not found');
  const counter = (projectSnap.data().counter || 0) + 1;
  const key = fields.key || `${projectSnap.data().key}-${counter}`;
  const projectFields = normalizeProjectFields(fields);
  const ticket = {
    projectId, key, kind: fields.kind || 'code', title: fields.title || key,
    description: fields.description || '',
    goal: fields.goal || '', acceptanceCriteria: fields.acceptanceCriteria || [],
    outOfScope: fields.outOfScope || '', stopIf: fields.stopIf || '',
    repo: projectFields.repo,
    project: projectFields.project,
    projectLinks: projectFields.projectLinks,
    category: fields.category === 'personal' || (fields.labels || []).includes('personal') ? 'personal' : 'work',
    notes: fields.notes || '',
    targetBranch: fields.targetBranch || projectSnap.data().targetBranch || 'main',
    proofRequired: fields.proofRequired || '', priority: fields.priority || 'normal',
    labels: fields.labels || [], reporterId: fields.reporterId, assigneeBotId: fields.assigneeBotId || null,
    preferredBotId: fields.preferredBotId || null, parentId: fields.parentId || null,
    blockedByIds: fields.blockedByIds || [], childIds: [],
    status: fields.status || 'ready',
    blocked: !!fields.blocked, blockedReason: fields.blockedReason || null,
    changesRequested: !!fields.changesRequested, interrupted: false, waitingForReviewSlot: false,
    reviewRound: 0, currentPrId: null, requirementsVersion: 1, attempt: null, failureCount: 0,
    important: !!fields.important, mustDo: !!fields.mustDo, rank: Number.isFinite(fields.rank) ? fields.rank : counter,
    dueDate: fields.dueDate || null, assigneeHumanUid: fields.assigneeHumanUid || null,
    mergeApprovedBy: null, mergeApprovedAt: null, stuck: false, stuckReason: null,
    createdAt: now, updatedAt: now, version: 1,
  };
  const batch = db.batch();
  batch.set(db.doc(P.ticket(workspaceId, ticketId)), ticket);
  batch.set(projectRef, { counter, updatedAt: now }, { merge: true });
  await batch.commit();
  return ticket;
}

module.exports = { createWorkspace, addHumanMember, addBotMember, createProject, createTicket, emptyRoleCard };
