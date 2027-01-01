// Project profile on the existing project record. Bots read it and append decisions.
// Only the owner changes rules. Links may be any https URL.
const P = require('./paths');
const { loadHuman, requireAdmin } = require('./access');
const { normalizeLink } = require('./project');
const { writeAudit } = require('./audit');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);

const decisionsCol = (workspaceId, projectId) => `${P.project(workspaceId, projectId)}/decisions`;

function publicProfile(projectId, data, decisions) {
  return {
    projectId,
    name: data.name || projectId,
    links: data.links || [],
    defaultBranch: data.defaultBranch || data.targetBranch || 'main',
    setupCommand: data.setupCommand || '',
    testCommand: data.testCommand || '',
    conventions: data.conventions || '',
    decisions: decisions || [],
  };
}

async function loadDecisions(db, workspaceId, projectId) {
  const snap = await db.collection(decisionsCol(workspaceId, projectId)).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

async function getProfile(db, { workspaceId, projectId = 'cn' }) {
  const snap = await db.doc(P.project(workspaceId, projectId)).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Project not found');
  return publicProfile(projectId, snap.data(), await loadDecisions(db, workspaceId, projectId));
}

async function profileForTicket(db, workspaceId, ticket) {
  const projectId = (ticket && ticket.projectId) || 'cn';
  try { return await getProfile(db, { workspaceId, projectId }); }
  catch (e) { return null; }
}

async function updateRules(db, { workspaceId, uid, name, projectId = 'cn', links, defaultBranch, setupCommand, testCommand, conventions, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const ref = db.doc(P.project(workspaceId, projectId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Project not found');
  const next = { updatedAt: new Date(nowMs), version: (snap.data().version || 1) + 1 };
  if (links) next.links = (Array.isArray(links) ? links : [links]).map(normalizeLink).filter(Boolean).slice(0, 8);
  if (defaultBranch != null) next.defaultBranch = clip(defaultBranch, 80) || 'main';
  if (setupCommand != null) next.setupCommand = clip(setupCommand, 400);
  if (testCommand != null) next.testCommand = clip(testCommand, 400);
  if (conventions != null) next.conventions = clip(conventions, 4000);
  await ref.set(next, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'project.rules', detail: { projectId }, nowMs,
  });
  return getProfile(db, { workspaceId, projectId });
}

async function appendDecision(db, { workspaceId, projectId = 'cn', text, reason, author, nowMs = Date.now() }) {
  const body = clip(text, 2000);
  if (!body) throw err(400, 'BAD_REQUEST', 'Decision text required');
  const ref = db.collection(decisionsCol(workspaceId, projectId)).doc();
  const record = {
    text: body,
    reason: clip(reason, 400),
    authorId: author.id,
    authorType: author.type,
    authorName: author.name || author.id,
    createdAt: new Date(nowMs),
  };
  await ref.set(record);
  await writeAudit(db, {
    workspaceId, actorType: author.type, actorId: author.id, actorName: author.name,
    action: 'project.decision', detail: { projectId, decisionId: ref.id }, nowMs,
  });
  return { id: ref.id, ...record };
}

module.exports = { getProfile, profileForTicket, updateRules, appendDecision, decisionsCol };
