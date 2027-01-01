// Task-gated app lock. Only the owner's unfinished must-do personal tasks lock apps.
// Bot sessions never trigger this lock.
const P = require('./paths');
const { loadHuman, requireWrite, canAccessTicket, isPersonalTicket } = require('./access');
const { digestDateFor, localHourFor } = require('./outbox');
const { writeAudit } = require('./audit');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const DEFAULT_LOCK = { enabled: false, morningTime: '07:00', timeZone: 'America/New_York', emergencyWaitSec: 30 };
const EMERGENCY_START_TTL_MS = 2 * 60 * 1000;

async function readLockState(db, uid) {
  const snap = await db.doc(`botTaskLocks/${uid}`).get();
  return snap.exists ? snap.data() : {};
}

async function clearEmergencyStart(db, uid, nowMs = Date.now()) {
  await db.doc(`botTaskLocks/${uid}`).set({
    uid, emergencyRequestedAt: null, emergencySelectionVersion: null, emergencyLockStateVersion: null,
    updatedAt: new Date(nowMs),
  }, { merge: true });
}

async function bumpLockVersions(db, uid, { selection = false, lockState = false, nowMs = Date.now() } = {}) {
  const ref = db.doc(`botTaskLocks/${uid}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const state = snap.exists ? snap.data() : {};
    const next = {
      uid,
      selectionVersion: (Number(state.selectionVersion) || 0) + (selection ? 1 : 0),
      lockStateVersion: (Number(state.lockStateVersion) || 0) + (lockState ? 1 : 0),
      emergencyRequestedAt: null,
      emergencySelectionVersion: null,
      emergencyLockStateVersion: null,
      updatedAt: new Date(nowMs),
    };
    if (selection) next.selectionChangedAt = nowMs;
    if (lockState) next.lockStateChangedAt = nowMs;
    tx.set(ref, next, { merge: true });
    return next;
  });
}

function emergencyStartCurrent(state, nowMs) {
  const started = Number(state && state.emergencyRequestedAt) || 0;
  if (!pendingEmergencyFresh(started, nowMs)) return false;
  const selectionVersion = Number(state.selectionVersion) || 0;
  const lockStateVersion = Number(state.lockStateVersion) || 0;
  return Number(state.emergencySelectionVersion) === selectionVersion
    && Number(state.emergencyLockStateVersion) === lockStateVersion;
}

function pendingEmergencyFresh(started, nowMs) {
  return !!started && nowMs >= started && (nowMs - started) <= EMERGENCY_START_TTL_MS;
}

const lockSettings = (ws) => ({ ...DEFAULT_LOCK, ...((ws && ws.taskLock) || {}) });

function isMustDo(ticket, uid) {
  return isPersonalTicket(ticket)
    && ticket.assigneeHumanUid === uid
    && ticket.status !== 'done'
    && (!!ticket.mustDo || !!ticket.important);
}

function morningReached(settings, nowMs) {
  const [h, m] = String(settings.morningTime || '07:00').split(':').map(Number);
  const hour = localHourFor(nowMs, settings.timeZone);
  if (hour > h) return true;
  if (hour < h) return false;
  try {
    const minute = Number(new Intl.DateTimeFormat('en-US', { timeZone: settings.timeZone, minute: 'numeric' }).format(new Date(nowMs)));
    return minute >= (m || 0);
  } catch (e) {
    return true;
  }
}

function shouldLock({ settings, tickets, uid, nowMs, emergencyUntil = 0 }) {
  if (!settings.enabled) return false;
  if (emergencyUntil && emergencyUntil > nowMs) return false;
  const open = (tickets || []).filter((t) => isMustDo(t, uid));
  if (!open.length) return false;
  const active = open.some((t) => t.status === 'in_progress' || t.dueDate === digestDateFor(nowMs, settings.timeZone) || !t.dueDate);
  return active || morningReached(settings, nowMs);
}

async function loadOwnerTickets(db, workspaceId, uid) {
  const snap = await db.collection(P.tickets(workspaceId)).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => canAccessTicket({ type: 'human', id: uid }, t));
}

async function taskLockStatus(db, { workspaceId, uid, nowMs = Date.now() }) {
  await loadHuman(db, workspaceId, uid);
  const ws = await db.doc(P.workspace(workspaceId)).get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  const settings = lockSettings(ws.data());
  const stateSnap = await db.doc(`botTaskLocks/${uid}`).get();
  const state = stateSnap.exists ? stateSnap.data() : {};
  const tickets = await loadOwnerTickets(db, workspaceId, uid);
  const openMustDos = tickets.filter((t) => isMustDo(t, uid));
  if (!openMustDos.length && state.emergencyRequestedAt) await bumpLockVersions(db, uid, { lockState: true, nowMs });
  const locked = shouldLock({ settings, tickets, uid, nowMs, emergencyUntil: state.emergencyUntil || 0 });
  return {
    enabled: !!settings.enabled,
    morningTime: settings.morningTime,
    emergencyWaitSec: settings.emergencyWaitSec,
    locked,
    openMustDos: openMustDos.map((t) => t.id),
  };
}

async function setTaskLock(db, { workspaceId, uid, name, enabled, morningTime, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  const wsRef = db.doc(P.workspace(workspaceId));
  const ws = await wsRef.get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
  if (ws.data().ownerUid !== uid) throw err(403, 'FORBIDDEN', 'Only the owner can change the must-do lock');
  const next = lockSettings(ws.data());
  if (typeof enabled === 'boolean') next.enabled = enabled;
  if (morningTime && /^\d{2}:\d{2}$/.test(morningTime)) next.morningTime = morningTime;
  await wsRef.set({ taskLock: next, updatedAt: new Date(nowMs) }, { merge: true });
  await bumpLockVersions(db, uid, { lockState: true, nowMs });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'tasklock.settings', nowMs });
  return taskLockStatus(db, { workspaceId, uid, nowMs });
}

async function noteLockAppsChanged(db, { workspaceId, uid, nowMs = Date.now() }) {
  await loadHuman(db, workspaceId, uid);
  const next = await bumpLockVersions(db, uid, { selection: true, nowMs });
  return { ok: true, selectionVersion: next.selectionVersion };
}

async function noteLockStateChanged(db, uid, nowMs = Date.now()) {
  await bumpLockVersions(db, uid, { lockState: true, nowMs });
}

async function completePersonal(db, { workspaceId, uid, name, ticketId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const snap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Ticket not found');
  const ticket = snap.data();
  if (!isPersonalTicket(ticket) || !canAccessTicket({ type: 'human', id: uid }, ticket)) {
    throw err(404, 'NOT_FOUND', 'Ticket not found');
  }
  await snap.ref.set({ status: 'done', updatedAt: new Date(nowMs), version: (ticket.version || 1) + 1 }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'personal.done', ticketId, nowMs });
  const status = await taskLockStatus(db, { workspaceId, uid, nowMs });
  await bumpLockVersions(db, uid, { lockState: true, nowMs });
  if (!status.locked) {
    await db.doc(P.outbox(`${workspaceId}_${uid}_unlock_${nowMs}`)).set({
      eventId: `${workspaceId}_${uid}_unlock_${nowMs}`, workspaceId, channel: 'urgent', type: 'task.unlocked',
      recipientUid: uid, ticketId, title: 'Task done, tap to unlock',
      body: 'Task done, tap to unlock', payload: { silent: true, type: 'team.task_unlock' },
      status: 'pending', createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
  }
  return { ok: true, ...status };
}

async function emergencyUnlock(db, { workspaceId, uid, nowMs = Date.now() }) {
  await loadHuman(db, workspaceId, uid);
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const settings = lockSettings(ws.exists ? ws.data() : {});
  const tickets = await loadOwnerTickets(db, workspaceId, uid);
  if (!tickets.some((t) => isMustDo(t, uid))) await bumpLockVersions(db, uid, { lockState: true, nowMs });
  const ref = db.doc(`botTaskLocks/${uid}`);
  const stateSnap = await ref.get();
  const state = stateSnap.exists ? stateSnap.data() : {};
  if (!emergencyStartCurrent(state, nowMs)) {
    await ref.set({
      uid, workspaceId, emergencyRequestedAt: nowMs,
      emergencySelectionVersion: Number(state.selectionVersion) || 0,
      emergencyLockStateVersion: Number(state.lockStateVersion) || 0,
      updatedAt: new Date(nowMs),
    }, { merge: true });
    throw err(409, 'WAIT_REQUIRED', 'Wait before emergency unlock');
  }
  if (nowMs - (Number(state.emergencyRequestedAt) || 0) < settings.emergencyWaitSec * 1000) {
    throw err(409, 'WAIT_REQUIRED', 'Wait before emergency unlock');
  }
  const until = nowMs + 12 * 3600 * 1000;
  await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(ref);
    const fresh = freshSnap.exists ? freshSnap.data() : {};
    if (!emergencyStartCurrent(fresh, nowMs)) throw err(409, 'WAIT_REQUIRED', 'Wait before emergency unlock');
    if (nowMs - (Number(fresh.emergencyRequestedAt) || 0) < settings.emergencyWaitSec * 1000) {
      throw err(409, 'WAIT_REQUIRED', 'Wait before emergency unlock');
    }
    tx.set(ref, { uid, workspaceId, emergencyUntil: until, emergencyRequestedAt: null, updatedAt: new Date(nowMs) }, { merge: true });
  });
  return { ok: true, locked: false, emergencyUntil: until };
}

async function rolloverMustDos(db, workspaceId, nowMs = Date.now()) {
  const ws = await db.doc(P.workspace(workspaceId)).get();
  if (!ws.exists) return [];
  const settings = lockSettings(ws.data());
  const today = digestDateFor(nowMs, settings.timeZone);
  const snap = await db.collection(P.tickets(workspaceId)).get();
  const moved = [];
  for (const doc of snap.docs) {
    const t = doc.data();
    if (!isPersonalTicket(t) || t.status === 'done' || !(t.mustDo || t.important)) continue;
    if (t.dueDate && t.dueDate >= today) continue;
    await doc.ref.set({ dueDate: today, rank: 0, updatedAt: new Date(nowMs) }, { merge: true });
    moved.push(doc.id);
  }
  return moved;
}

module.exports = {
  DEFAULT_LOCK, EMERGENCY_START_TTL_MS, lockSettings, isMustDo, shouldLock, morningReached,
  taskLockStatus, setTaskLock, noteLockAppsChanged, noteLockStateChanged, completePersonal, emergencyUnlock, rolloverMustDos,
  clearEmergencyStart, pendingEmergencyFresh, emergencyStartCurrent, bumpLockVersions,
};
