// Must-do lock stays owner-scoped. Bot sessions do not create lock state.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-lock';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZLOCKOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const { doc, getDoc, collection, getDocs } = require('firebase/firestore');

const db = getAdmin().firestore();
const owner = { uid: 'ZZLOCKOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });

await step('must-do personal tasks lock, bot work does not, and done lifts the lock', async () => {
  await dispatch(db, owner, { action: 'setTaskLock', workspaceId, enabled: true, morningTime: '07:00' });
  const botTicket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Bot work', status: 'ready', important: true } });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  await botApi.route(db, auth, { method: 'POST', path: `/tickets/${botTicket.ticketId}/claim`, body: {}, headers: { 'idempotency-key': 'claim-lock-bot' } });
  let status = await dispatch(db, owner, { action: 'taskLockStatus', workspaceId });
  if (status.locked) throw new Error('bot session triggered the must-do lock');
  const personal = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Pay rent', assignee: 'me', mustDo: true } });
  status = await dispatch(db, owner, { action: 'taskLockStatus', workspaceId });
  if (!status.locked) throw new Error('open must-do did not lock');
  const done = await dispatch(db, owner, { action: 'completePersonal', workspaceId, ticketId: personal.ticketId });
  if (done.locked) throw new Error('finishing the must-do left the lock on');
  const unlock = await db.collection('botOutbox').where('type', '==', 'task.unlocked').limit(1).get();
  if (unlock.empty) throw new Error('unlock notification missing');
});

await step('emergency unlock waits, then lifts the lock', async () => {
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Call bank', assignee: 'me', mustDo: true } });
  const { emergencyUnlock } = require('../netlify/functions/lib/team/taskLock.js');
  const started = Date.now();
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, waitedSec: 30, nowMs: started });
    throw new Error('client waitedSec must not skip the server wait');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, waitedSec: 30, nowMs: started + 5000 });
    throw new Error('emergency unlock skipped the server wait');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  const opened = await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started + 30000 });
  if (opened.locked) throw new Error('emergency unlock did not lift');
});

await step('a stale emergency start expires and settings changes clear it', async () => {
  const { emergencyUnlock, EMERGENCY_START_TTL_MS } = require('../netlify/functions/lib/team/taskLock.js');
  await db.doc(`botTaskLocks/${owner.uid}`).set({ uid: owner.uid, emergencyUntil: null, emergencyRequestedAt: null }, { merge: true });
  await dispatch(db, owner, { action: 'setTaskLock', workspaceId, enabled: false, morningTime: '07:00' });
  const started = Date.now() - 24 * 3600 * 1000;
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started });
    throw new Error('disabled lock still recorded a wait');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  await dispatch(db, owner, { action: 'setTaskLock', workspaceId, enabled: true, morningTime: '07:00' });
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Stale unlock', assignee: 'me', mustDo: true } });
  const later = started + 24 * 3600 * 1000;
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: later });
    throw new Error('stale emergency start unlocked immediately');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  const state = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (state.emergencyUntil && state.emergencyUntil > later) throw new Error('stale start lifted the lock');
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: later + EMERGENCY_START_TTL_MS + 1000 });
    throw new Error('expired pending start was reused');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  await dispatch(db, owner, { action: 'noteLockAppsChanged', workspaceId });
  const cleared = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (cleared.emergencyRequestedAt) throw new Error('app selection did not clear the pending emergency start');
});

await step('finishing every must-do clears a pending emergency start', async () => {
  const { emergencyUnlock } = require('../netlify/functions/lib/team/taskLock.js');
  await db.doc(`botTaskLocks/${owner.uid}`).set({ uid: owner.uid, emergencyUntil: null, emergencyRequestedAt: null }, { merge: true });
  const open = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Finish me', assignee: 'me', mustDo: true } });
  const started = Date.now();
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started });
    throw new Error('emergency start was not recorded');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  const pending = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (!pending.emergencyRequestedAt) throw new Error('pending emergency start missing');
  const listed = await dispatch(db, owner, { action: 'listPersonal', workspaceId });
  const openIds = [...(listed.today || []), ...(listed.upcoming || []), ...(listed.backlog || [])]
    .filter((t) => (t.mustDo || t.important) && t.status !== 'done')
    .map((t) => t.id);
  for (const ticketId of new Set([open.ticketId, ...openIds])) {
    await dispatch(db, owner, { action: 'completePersonal', workspaceId, ticketId });
  }
  const status = await dispatch(db, owner, { action: 'taskLockStatus', workspaceId });
  if ((status.openMustDos || []).length) throw new Error('must-dos still open after complete');
  const cleared = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (cleared.emergencyRequestedAt) throw new Error('finishing must-dos left the pending emergency start');
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'New must-do', assignee: 'me', mustDo: true } });
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started + 30000 });
    throw new Error('old emergency start unlocked the new must-do lock');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
});

await step('an emergency start is invalid after a selection or lock-state version bump', async () => {
  const { emergencyUnlock } = require('../netlify/functions/lib/team/taskLock.js');
  await db.doc(`botTaskLocks/${owner.uid}`).set({
    uid: owner.uid, emergencyUntil: null, emergencyRequestedAt: null,
    selectionVersion: 1, lockStateVersion: 1,
  }, { merge: true });
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Version gate', assignee: 'me', mustDo: true } });
  const started = Date.now();
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started });
    throw new Error('emergency start was not recorded');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  const stamped = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (stamped.emergencySelectionVersion == null || stamped.emergencyLockStateVersion == null) {
    throw new Error('emergency start did not record lock versions');
  }
  await db.doc(`botTaskLocks/${owner.uid}`).set({
    selectionVersion: (Number(stamped.selectionVersion) || 0) + 1,
    emergencyRequestedAt: stamped.emergencyRequestedAt,
    emergencySelectionVersion: stamped.emergencySelectionVersion,
    emergencyLockStateVersion: stamped.emergencyLockStateVersion,
  }, { merge: true });
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started + 30000 });
    throw new Error('stale selection version unlocked');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  const after = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (after.emergencyUntil && after.emergencyUntil > started + 30000) throw new Error('stale start lifted the lock');
});

await step('concurrent version bumps keep every increment and a late unlock rechecks them', async () => {
  const { bumpLockVersions, emergencyUnlock } = require('../netlify/functions/lib/team/taskLock.js');
  await db.doc(`botTaskLocks/${owner.uid}`).set({
    uid: owner.uid, selectionVersion: 4, lockStateVersion: 2, emergencyUntil: null, emergencyRequestedAt: null,
  }, { merge: true });
  await Promise.all([
    bumpLockVersions(db, owner.uid, { selection: true }),
    bumpLockVersions(db, owner.uid, { selection: true }),
    bumpLockVersions(db, owner.uid, { lockState: true }),
  ]);
  const bumped = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (bumped.selectionVersion !== 6 || bumped.lockStateVersion !== 3) {
    throw new Error(`concurrent bumps lost an increment: ${bumped.selectionVersion}/${bumped.lockStateVersion}`);
  }
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Recheck unlock', assignee: 'me', mustDo: true } });
  const started = Date.now();
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started });
    throw new Error('emergency start was not recorded');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  await bumpLockVersions(db, owner.uid, { selection: true, nowMs: started + 1000 });
  try {
    await emergencyUnlock(db, { workspaceId, uid: owner.uid, nowMs: started + 30000 });
    throw new Error('unlock completed after a concurrent selection bump');
  } catch (e) {
    if (e.code !== 'WAIT_REQUIRED') throw e;
  }
  const after = (await db.doc(`botTaskLocks/${owner.uid}`).get()).data() || {};
  if (after.emergencyUntil && after.emergencyUntil > started + 30000) throw new Error('late unlock lifted the lock');
});

await step('a viewer cannot complete an assigned personal ticket', async () => {
  const model = require('../netlify/functions/lib/team/model.js');
  await model.addHumanMember(db, { workspaceId, uid: 'ZZLOCKViewer', displayName: 'Viewer', role: 'viewer' });
  const ticket = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Viewer chore', assignee: 'me', mustDo: true } });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticket.ticketId}`).set({ assigneeHumanUid: 'ZZLOCKViewer' }, { merge: true });
  try {
    await dispatch(db, { uid: 'ZZLOCKViewer', email: 'viewer@example.test', name: 'Viewer' }, { action: 'completePersonal', workspaceId, ticketId: ticket.ticketId });
    throw new Error('viewer completed a personal ticket');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('unfinished must-dos roll to today', async () => {
  const { rolloverMustDos } = require('../netlify/functions/lib/team/taskLock.js');
  const leftover = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Yesterday chore', assignee: 'me', mustDo: true, dueDate: '2026-12-31' } });
  const moved = await rolloverMustDos(db, workspaceId, Date.parse('2027-01-01T12:00:00Z'));
  if (!moved.includes(leftover.ticketId)) throw new Error('unfinished must-do did not roll to today');
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (!list.today.some((t) => t.id === leftover.ticketId)) throw new Error('rolled must-do missing from today');
});

await step('task lock records stay unreadable from clients', async () => {
  await db.doc('botTaskLocks/ZZLOCKOwner').set({ uid: 'ZZLOCKOwner', emergencyUntil: Date.now() + 1000 });
  const env = await initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT,
    firestore: {
      host: process.env.FIRESTORE_EMULATOR_HOST.split(':')[0],
      port: Number(process.env.FIRESTORE_EMULATOR_HOST.split(':')[1] || 8080),
      rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'),
    },
  });
  const ownerDb = env.authenticatedContext(owner.uid).firestore();
  await assertFails(getDoc(doc(ownerDb, 'botTaskLocks', owner.uid)));
  await assertFails(getDocs(collection(ownerDb, 'botTaskLocks')));
  await env.cleanup();
});

const failed = results.filter((r) => r[0] === 'FAIL');
for (const row of results) console.log(row.join(' | '));
console.log(`${results.length - failed.length} passed`);
if (failed.length) process.exit(1);
