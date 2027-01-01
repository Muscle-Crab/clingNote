// Notification delivery stays behind TEAM_NOTIFY_SEND and never sends in CI.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-notify';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZNOTEOwner';
process.env.ONESIGNAL_APP_ID = 'test-app';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const { deliverOutbox } = require('../netlify/functions/lib/team/notifySend.js');
const { sweepWorkspace } = require('../netlify/functions/lib/team/sweep.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZNOTEOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Notify me', status: 'ready', important: true } });
const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const auth = await botApi.authenticate(db, issued.token);
await dispatch(db, owner, { action: 'registerBot', workspaceId, bot: { botId: 'bot_reviewer', displayName: 'Reviewer', accountId: 'acct-grok-2', preset: 'work+review' } });

await step('claim writes a pending start alert and handoff writes a finish alert', async () => {
  const claimed = await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-notify-1' },
  });
  const start = (await db.doc(`botOutbox/${workspaceId}_${created.ticketId}_start_${claimed.attempt}`).get()).data();
  if (!start || start.status !== 'pending' || start.channel !== 'alert') throw new Error('start alert missing');
  await botApi.route(db, auth, {
    method: 'POST', path: '/handoff',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, handoff: { done: 'Worked', next: 'Review', blockers: '' } },
    headers: { 'idempotency-key': 'handoff-notify-1' },
  });
  const finish = (await db.doc(`botOutbox/${workspaceId}_${created.ticketId}_complete_${claimed.attempt}`).get()).data();
  if (!finish || finish.status !== 'pending' || finish.type !== 'ticket.completed') throw new Error('finish alert missing');
  if (!/submitted .* for review/i.test(finish.title + ' ' + finish.body)) throw new Error('finish alert should say submitted for review');
  const reviewPing = (await db.collection('botOutbox').where('type', '==', 'review.requested').limit(1).get()).docs[0];
  if (!reviewPing) throw new Error('review requested notification missing');
});

await step('unclaimed important tickets write an urgent ping', async () => {
  const waiting = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Urgent wait', status: 'ready', important: true } });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${waiting.ticketId}`).set({ createdAt: new Date(Date.now() - 20 * 60 * 1000) }, { merge: true });
  const swept = await sweepWorkspace(db, workspaceId, Date.now());
  if (!swept.unclaimed.includes(waiting.ticketId)) throw new Error('unclaimed ticket not flagged');
  const ping = (await db.doc(`botOutbox/${workspaceId}_${waiting.ticketId}_unclaimed`).get()).data();
  if (!ping || ping.channel !== 'urgent' || ping.status !== 'pending') throw new Error('urgent unclaimed ping missing');
});

await step('delivery stays off by default and never sends in CI', async () => {
  const calls = [];
  const send = async (payload) => { calls.push(payload); return { id: 'n1' }; };
  const off = await deliverOutbox(db, { env: {}, send });
  if (!off.skipped || calls.length) throw new Error('delivery ran while TEAM_NOTIFY_SEND was off');
  const ci = await deliverOutbox(db, { env: { TEAM_NOTIFY_SEND: '1', CI: 'true', ONESIGNAL_APP_ID: 'test-app' }, send });
  if (!ci.skipped || calls.length) throw new Error('CI sent a notification');
});

await step('TEAM_NOTIFY_SEND delivers pending alerts and a due digest', async () => {
  await db.doc('botOutbox/digest-held').set({
    eventId: 'digest-held', workspaceId, channel: 'digest', type: 'lease.expired',
    recipientUid: owner.uid, ticketId: created.ticketId, title: 'Bot lease expired',
    body: 'Crabby lost CN-1', status: 'held_for_digest', digestDate: '2026-12-31',
    createdAt: new Date(), updatedAt: new Date(),
  });
  await db.doc(`botDigests/${workspaceId}_${owner.uid}_2026-12-31`).set({
    workspaceId, recipientUid: owner.uid, digestDate: '2026-12-31', status: 'open',
    createdAt: new Date(), updatedAt: new Date(),
  });
  const calls = [];
  const send = async (payload) => { calls.push(payload); return { id: 'n1' }; };
  const delivered = await deliverOutbox(db, {
    env: { TEAM_NOTIFY_SEND: '1', ONESIGNAL_APP_ID: 'test-app' }, send, nowMs: Date.parse('2027-01-01T23:30:00Z'),
  });
  if (delivered.skipped) throw new Error('delivery skipped with flag on');
  if (!calls.length) throw new Error('no push sent');
  if (!calls.every((p) => p.include_aliases && p.include_aliases.external_id[0] === owner.uid)) {
    throw new Error('push was not targeted at the owner');
  }
  if (!calls.some((p) => p.url === 'https://clingnote.netlify.app/team')) throw new Error('push link missing TEAM_APP_URL');
  const alertCalls = calls.filter((p) => p.headings && p.headings.en === 'Team updates');
  if (!alertCalls.length) throw new Error('burst of pending alerts was not grouped');
  const start = (await db.collection('botOutbox').where('type', '==', 'ticket.started').limit(1).get()).docs[0];
  if (!start || start.data().status !== 'sent') throw new Error('start alert not marked sent');
  const digest = (await db.doc(`botDigests/${workspaceId}_${owner.uid}_2026-12-31`).get()).data();
  if (!digest || digest.status !== 'sent') throw new Error('digest not sent');
});

await step('outbox and digest collections stay unreadable from clients', async () => {
  const { initializeTestEnvironment, assertFails } = await import('@firebase/rules-unit-testing');
  const fs = await import('fs');
  const { doc, getDoc, collection, getDocs } = await import('firebase/firestore');
  const env = await initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT,
    firestore: {
      host: process.env.FIRESTORE_EMULATOR_HOST.split(':')[0],
      port: Number(process.env.FIRESTORE_EMULATOR_HOST.split(':')[1] || 8080),
      rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'),
    },
  });
  const ownerDb = env.authenticatedContext(owner.uid).firestore();
  await assertFails(getDoc(doc(ownerDb, 'botOutbox', 'digest-held')));
  await assertFails(getDocs(collection(ownerDb, 'botOutbox')));
  await assertFails(getDoc(doc(ownerDb, 'botDigests', `${workspaceId}_${owner.uid}_2026-12-31`)));
  await assertFails(getDocs(collection(ownerDb, 'botDigests')));
  await env.cleanup();
});

const failed = results.filter((r) => r[0] === 'FAIL');
for (const row of results) console.log(row.join(' | '));
console.log(`${results.length - failed.length} passed`);
if (failed.length) process.exit(1);
