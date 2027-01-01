// ClingNote Team emulator tests: membership reads, denied client writes,
// cross-workspace isolation, single-active-claim, lease expiry, balancing.
// Run: npm run test:team   (Firestore emulator, demo project only)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, collection, getDocs, query, where } from 'firebase/firestore';
import fs from 'fs';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const model = require('../netlify/functions/lib/team/model.js');
const claims = require('../netlify/functions/lib/team/claims.js');
const tokens = require('../netlify/functions/lib/team/tokens.js');

const PROJECT = process.env.GCLOUD_PROJECT;
const HOST = process.env.FIRESTORE_EMULATOR_HOST.split(':')[0];
const PORT = Number(process.env.FIRESTORE_EMULATOR_HOST.split(':')[1] || 8080);

const OWNER = 'ZZTEAMOwner';
const MEMBER = 'ZZTEAMMember';
const OUTSIDER = 'ZZTEAMOutsider';
const OTHER_OWNER = 'ZZTEAMOtherOwner';
const WS = 'ws-pilot';
const WS2 = 'ws-other';

const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};
const expectCode = async (fn, code) => {
  try { await fn(); throw new Error('expected ' + code); }
  catch (e) { if (e.code !== code) throw new Error(`expected ${code}, got ${e.code || e.message}`); }
};

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  firestore: { host: HOST, port: PORT, rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
});
await env.clearFirestore();

const admin = getAdmin();
const db = admin.firestore();
const now = Date.now();

await model.createWorkspace(db, { workspaceId: WS, name: 'Pilot', ownerUid: OWNER, ownerName: 'Dalton', nowMs: now, repository: 'Muscle-Crab/clingNote' });
await model.addHumanMember(db, { workspaceId: WS, uid: MEMBER, displayName: 'Member', role: 'member', nowMs: now });
await model.createWorkspace(db, { workspaceId: WS2, name: 'Other', ownerUid: OTHER_OWNER, ownerName: 'Other', nowMs: now });
await model.createProject(db, { workspaceId: WS, projectId: 'cn', key: 'CN', name: 'ClingNote', repository: 'Muscle-Crab/clingNote', nowMs: now });
await model.addBotMember(db, { workspaceId: WS, botId: 'bot_crabby', ownerUid: OWNER, displayName: 'Crabby', accountId: 'acct-a', nowMs: now });
await model.addBotMember(db, { workspaceId: WS, botId: 'bot_peer', ownerUid: OWNER, displayName: 'Peer', accountId: 'acct-b', nowMs: now });

const ticketFields = (title, extra = {}) => ({
  title, goal: 'Ship it', acceptanceCriteria: ['works'], outOfScope: 'Nothing else',
  stopIf: 'Need a decision', proofRequired: 'PR', reporterId: OWNER, status: 'ready', ...extra,
});
await model.createTicket(db, { workspaceId: WS, ticketId: 't1', projectId: 'cn', fields: ticketFields('One'), nowMs: now });
await model.createTicket(db, { workspaceId: WS, ticketId: 't2', projectId: 'cn', fields: ticketFields('Two'), nowMs: now + 1 });
await model.createTicket(db, { workspaceId: WS, ticketId: 't3', projectId: 'cn', fields: ticketFields('Three'), nowMs: now + 2 });

const issued = await tokens.issueApiKey(db, { workspaceId: WS, botId: 'bot_crabby', ownerUid: OWNER, scopes: ['tickets:claim'], nowMs: now });
await db.doc(`botLeaseSecrets/seed`).set({ fencingTokenHash: 'abc', status: 'active' });
await db.doc(`botOutbox/seed`).set({ eventId: 'seed', status: 'pending' });
await db.doc(`botIdempotency/seed`).set({ key: 'seed' });
await db.doc(`botInvites/seed`).set({ workspaceId: WS });
await db.doc(`botPairings/seed`).set({ workspaceId: WS });
await db.doc(`botWebhookSecrets/bot_crabby`).set({ routineUrl: 'https://example.invalid' });
await db.doc(`botDigests/seed`).set({ status: 'open' });

const ownerDb = env.authenticatedContext(OWNER).firestore();
const memberDb = env.authenticatedContext(MEMBER).firestore();
const outsiderDb = env.authenticatedContext(OUTSIDER).firestore();
const otherDb = env.authenticatedContext(OTHER_OWNER).firestore();
const anonDb = env.unauthenticatedContext().firestore();

await step('member reads workspace, members, tickets, botStatus, pools', async () => {
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS)));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS)));
  await assertSucceeds(getDocs(collection(memberDb, 'botWorkspaces', WS, 'members')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 't1')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'botStatus', 'bot_crabby')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'pools', 'acct-a')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botUserWorkspaces', OWNER, 'workspaces', WS)));
});

await step('outsider and signed-out users cannot read Team data', async () => {
  await assertFails(getDoc(doc(outsiderDb, 'botWorkspaces', WS)));
  await assertFails(getDoc(doc(outsiderDb, 'botWorkspaces', WS, 'tickets', 't1')));
  await assertFails(getDoc(doc(anonDb, 'botWorkspaces', WS)));
  await assertFails(getDoc(doc(otherDb, 'botWorkspaces', WS)));
  await assertFails(getDoc(doc(ownerDb, 'botUserWorkspaces', MEMBER, 'workspaces', WS)));
});

await step('cross-workspace isolation', async () => {
  await assertSucceeds(getDoc(doc(otherDb, 'botWorkspaces', WS2)));
  await assertFails(getDoc(doc(otherDb, 'botWorkspaces', WS, 'tickets', 't1')));
  await assertFails(getDoc(doc(ownerDb, 'botWorkspaces', WS2)));
  await assertFails(getDocs(collection(ownerDb, 'botWorkspaces', WS2, 'members')));
});

await step('DM channels are readable only by the two participants', async () => {
  const channelId = OWNER < MEMBER ? `dm_${OWNER}_${MEMBER}` : `dm_${MEMBER}_${OWNER}`;
  await db.doc(`botWorkspaces/${WS}/channels/${channelId}`).set({ id: channelId, kind: 'dm', participants: [OWNER, MEMBER] });
  await db.doc(`botWorkspaces/${WS}/channels/${channelId}/messages/m1`).set({ text: 'secret', authorId: OWNER });
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'channels', channelId, 'messages', 'm1')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'channels', channelId, 'messages', 'm1')));
  await model.addHumanMember(db, { workspaceId: WS, uid: 'ZZTEAMThird', displayName: 'Third', role: 'member', nowMs: now });
  const thirdDb = env.authenticatedContext('ZZTEAMThird').firestore();
  await assertFails(getDoc(doc(thirdDb, 'botWorkspaces', WS, 'channels', channelId)));
  await assertFails(getDoc(doc(thirdDb, 'botWorkspaces', WS, 'channels', channelId, 'messages', 'm1')));
});

await step('client writes to Team collections are denied', async () => {
  await assertFails(setDoc(doc(ownerDb, 'botWorkspaces', WS), { name: 'Hacked' }, { merge: true }));
  await assertFails(setDoc(doc(ownerDb, 'botWorkspaces', WS, 'tickets', 't1'), { status: 'done' }, { merge: true }));
  await assertFails(setDoc(doc(memberDb, 'botWorkspaces', WS, 'members', MEMBER), { role: 'owner' }, { merge: true }));
  await assertFails(setDoc(doc(ownerDb, 'botWorkspaces', WS, 'botStatus', 'bot_crabby'), { state: 'idle' }, { merge: true }));
  await assertFails(setDoc(doc(ownerDb, 'botUserWorkspaces', OWNER, 'workspaces', WS), { role: 'owner' }));
});

await step('key, token, lease secret, outbox and idempotency collections are unreadable', async () => {
  for (const path of [
    ['botApiKeys', issued.hash], ['botLeaseSecrets', 'seed'], ['botOutbox', 'seed'],
    ['botIdempotency', 'seed'], ['botInvites', 'seed'], ['botPairings', 'seed'],
    ['botWebhookSecrets', 'bot_crabby'], ['botDigests', 'seed'],
  ]) {
    await assertFails(getDoc(doc(ownerDb, path[0], path[1])));
    await assertFails(setDoc(doc(ownerDb, path[0], path[1]), { x: 1 }));
    await assertFails(getDoc(doc(outsiderDb, path[0], path[1])));
  }
});

await step('personal tickets and imports are readable only by their owner', async () => {
  await db.doc(`botWorkspaces/${WS}/tickets/p-owner`).set({
    title: 'Owner errand', labels: ['personal'], reporterId: OWNER, assigneeHumanUid: OWNER, status: 'backlog',
  });
  await db.doc(`botWorkspaces/${WS}/tickets/p-member`).set({
    title: 'Member errand', labels: ['personal'], reporterId: MEMBER, assigneeHumanUid: MEMBER, status: 'backlog',
  });
  await db.doc(`botWorkspaces/${WS}/tickets/p-assigned`).set({
    title: 'Assigned errand', labels: ['personal'], reporterId: OWNER, assigneeHumanUid: MEMBER, status: 'backlog',
  });
  await db.doc(`botWorkspaces/${WS}/tickets/p-owner/handoffs/h1`).set({ note: 'private handoff' });
  await db.doc(`botWorkspaces/${WS}/imports/imp-owner`).set({ uid: OWNER, text: 'Owner notes', status: 'review' });
  await db.doc(`botWorkspaces/${WS}/imports/imp-member`).set({ uid: MEMBER, text: 'Member notes', status: 'review' });

  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'tickets', 't1')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 't1')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'tickets', 'p-owner')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'p-member')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'p-assigned')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'p-owner')));
  await assertFails(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'tickets', 'p-member')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'p-owner', 'handoffs', 'h1')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'tickets', 'p-owner', 'handoffs', 'h1')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'imports', 'imp-owner')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'imports', 'imp-member')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'imports', 'imp-owner')));
  await assertFails(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'imports', 'imp-member')));
  await assertFails(getDoc(doc(outsiderDb, 'botWorkspaces', WS, 'tickets', 'p-owner')));
  await assertFails(getDoc(doc(outsiderDb, 'botWorkspaces', WS, 'imports', 'imp-owner')));

  await db.doc(`botWorkspaces/${WS}/channels/ticket_p-owner`).set({ id: 'ticket_p-owner', kind: 'ticket', ticketId: 'p-owner' });
  await db.doc(`botWorkspaces/${WS}/channels/ticket_p-owner/messages/m1`).set({ text: 'private comment', authorId: OWNER });
  await db.doc(`botWorkspaces/${WS}/channels/ticket_t1`).set({ id: 'ticket_t1', kind: 'ticket', ticketId: 't1' });
  await db.doc(`botWorkspaces/${WS}/channels/ticket_t1/messages/m1`).set({ text: 'public comment', authorId: OWNER });
  await db.doc(`botWorkspaces/${WS}/prs/personal-pr`).set({ ticketId: 'p-owner', repo: 'Muscle-Crab/clingNote', number: 99 });
  await db.doc(`botWorkspaces/${WS}/prs/public-pr`).set({ ticketId: 't1', repo: 'Muscle-Crab/clingNote', number: 98 });
  await db.doc(`botWorkspaces/${WS}/leases/lease-personal`).set({ ticketId: 'p-owner', botId: 'bot_crabby', status: 'active' });
  await db.doc(`botWorkspaces/${WS}/audit/audit-personal`).set({ ticketId: 'p-owner', action: 'ticket.update' });
  await db.doc(`botWorkspaces/${WS}/audit/audit-stop`).set({ ticketId: 'p-owner', action: 'bot.stop', detail: { botId: 'bot_crabby', released: { ticketId: 'p-owner' } } });
  await db.doc(`botWorkspaces/${WS}/audit/audit-dm`).set({
    ticketId: null, action: 'message.post', actorId: OWNER,
    detail: { channelId: OWNER < MEMBER ? `dm_${OWNER}_${MEMBER}` : `dm_${MEMBER}_${OWNER}`, mentions: [MEMBER] },
  });
  await db.doc('botWorkSecrets/seed').set({ activeTicketId: 'p-owner', leaseId: 'lease-personal' });

  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'channels', 'ticket_p-owner')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'channels', 'ticket_p-owner', 'messages', 'm1')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'channels', 'ticket_t1', 'messages', 'm1')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'channels', 'ticket_p-owner')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'channels', 'ticket_p-owner', 'messages', 'm1')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'prs', 'personal-pr')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'prs', 'personal-pr')));
  await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'prs', 'public-pr')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'leases', 'lease-personal')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'audit', 'audit-personal')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'leases', 'lease-personal')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'audit', 'audit-personal')));
  await assertSucceeds(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'audit', 'audit-stop')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'audit', 'audit-stop')));
  await assertFails(getDoc(doc(ownerDb, 'botWorkspaces', WS, 'audit', 'audit-dm')));
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'audit', 'audit-dm')));
  await assertFails(getDoc(doc(ownerDb, 'botWorkSecrets', 'seed')));
});

await step('client list queries cannot read personal tickets, leases, audit, prs, or related collections', async () => {
  const memberTickets = collection(memberDb, 'botWorkspaces', WS, 'tickets');
  await assertFails(getDocs(memberTickets));
  await assertFails(getDocs(query(memberTickets, where('labels', 'array-contains', 'personal'))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'tickets', 'p-owner', 'handoffs')));
  await assertFails(getDocs(query(collection(memberDb, 'botWorkspaces', WS, 'tickets', 't1', 'handoffs'))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'leases')));
  await assertFails(getDocs(query(collection(memberDb, 'botWorkspaces', WS, 'leases'), where('ticketId', '==', 'p-owner'))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'audit')));
  await assertFails(getDocs(query(collection(memberDb, 'botWorkspaces', WS, 'audit'), where('ticketId', '==', 'p-owner'))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'prs')));
  await assertFails(getDocs(query(collection(memberDb, 'botWorkspaces', WS, 'prs'), where('ticketId', '==', 'p-owner'))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'imports')));
  await assertFails(getDocs(query(collection(memberDb, 'botWorkspaces', WS, 'imports'), where('uid', '==', MEMBER))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'channels')));
  await assertFails(getDocs(query(collection(memberDb, 'botWorkspaces', WS, 'channels'), where('ticketId', '==', 'p-owner'))));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'channels', 'ticket_p-owner', 'messages')));
  await assertFails(getDocs(collection(memberDb, 'botWorkspaces', WS, 'channels', 'ticket_t1', 'messages')));
  await assertSucceeds(getDocs(collection(memberDb, 'botWorkspaces', WS, 'members')));
  await assertSucceeds(getDocs(collection(memberDb, 'botWorkspaces', WS, 'projects')));
  await assertSucceeds(getDocs(collection(memberDb, 'botWorkspaces', WS, 'botStatus')));
  await assertSucceeds(getDocs(collection(memberDb, 'botWorkspaces', WS, 'pools')));
});

await step('personal ClingNote collections stay owner-only and untouched by Team rules', async () => {
  await assertSucceeds(setDoc(doc(ownerDb, 'streaks', OWNER), { streak: 1 }));
  await assertFails(getDoc(doc(memberDb, 'streaks', OWNER)));
});

await step('single active claim: first bot wins, second claim of same ticket fails, bot cannot hold two', async () => {
  const a = await claims.claimTicket(db, { workspaceId: WS, botId: 'bot_crabby', ticketId: 't1', idempotencyKey: 'claim-t1-crabby', nowMs: now });
  if (a.ticketId !== 't1' || !a.fencingToken) throw new Error('claim missing fencing token');
  await expectCode(() => claims.claimTicket(db, { workspaceId: WS, botId: 'bot_peer', ticketId: 't1', idempotencyKey: 'claim-t1-peer', nowMs: now }), 'TICKET_NOT_CLAIMABLE');
  await expectCode(() => claims.claimTicket(db, { workspaceId: WS, botId: 'bot_crabby', ticketId: 't2', idempotencyKey: 'claim-t2-crabby', nowMs: now }), 'BOT_BUSY');
  const again = await claims.claimTicket(db, { workspaceId: WS, botId: 'bot_crabby', ticketId: 't1', idempotencyKey: 'claim-t1-crabby', nowMs: now });
  if (again.leaseId !== a.leaseId) throw new Error('idempotent claim did not return original lease');
  await claims.assertLease(db, { workspaceId: WS, botId: 'bot_crabby', ticketId: 't1', leaseId: a.leaseId, attempt: a.attempt, fencingToken: a.fencingToken, nowMs: now });
  await expectCode(() => claims.assertLease(db, { workspaceId: WS, botId: 'bot_crabby', ticketId: 't1', leaseId: a.leaseId, attempt: a.attempt, fencingToken: 'nope', nowMs: now }), 'FENCING_MISMATCH');
});

await step('balancing: peer bot on the less-loaded account gets the next ticket', async () => {
  // Crabby (acct-a) already holds t1. A peer bot on acct-b should be allowed; a second bot on acct-a would wait.
  await model.addBotMember(db, { workspaceId: WS, botId: 'bot_crabby2', ownerUid: OWNER, displayName: 'CrabbyPeer', accountId: 'acct-a', nowMs: now });
  await expectCode(() => claims.claimTicket(db, { workspaceId: WS, botId: 'bot_crabby2', ticketId: 't2', idempotencyKey: 'claim-t2-crabby2', nowMs: now }), 'NOT_YOUR_TURN');
  const b = await claims.claimTicket(db, { workspaceId: WS, botId: 'bot_peer', ticketId: 't2', idempotencyKey: 'claim-t2-peer', nowMs: now });
  if (b.ticketId !== 't2') throw new Error('helper did not get t2');
  const poolA = (await db.doc(`botWorkspaces/${WS}/pools/acct-a`).get()).data();
  const poolB = (await db.doc(`botWorkspaces/${WS}/pools/acct-b`).get()).data();
  if (poolA.activeCount !== 1 || poolB.activeCount !== 1) throw new Error(`pool counts ${poolA.activeCount}/${poolB.activeCount}`);
});

await step('lease expiry returns the ticket and rejects late fencing writes', async () => {
  const status = (await db.doc(`botWorkspaces/${WS}/botStatus/bot_crabby`).get()).data();
  const leaseId = status.leaseId;
  const secret = (await db.doc(`botLeaseSecrets/${leaseId}`).get()).data();
  const later = now + 46 * 60 * 1000;
  await expectCode(() => claims.heartbeat(db, {
    workspaceId: WS, botId: 'bot_crabby', leaseId, attempt: 1, fencingToken: 'ignored', nowMs: later,
  }), 'LEASE_EXPIRED');
  const expired = await claims.expireLease(db, { workspaceId: WS, botId: 'bot_crabby', nowMs: later });
  if (!expired.expired) throw new Error('lease did not expire');
  const ticket = (await db.doc(`botWorkspaces/${WS}/tickets/t1`).get()).data();
  if (ticket.status !== 'ready' || !ticket.interrupted) throw new Error('ticket not returned to Ready/interrupted');
  const after = (await db.doc(`botLeaseSecrets/${leaseId}`).get()).data();
  if (after.status !== 'expired') throw new Error('fencing secret still active');
  if (secret.fencingTokenHash === 'ignored') throw new Error('unexpected secret');
  const start = (await db.doc(`botOutbox/${WS}_t1_start_1`).get()).data();
  if (!start || start.channel !== 'alert' || start.status !== 'pending') throw new Error('start event should send as an immediate alert');
  const exp = (await db.doc(`botOutbox/${WS}_t1_expire_1`).get()).data();
  if (!exp) throw new Error('expiry outbox record missing');
});

await step('token verify uses hash only and rejects expired keys', async () => {
  const ident = await tokens.verifyApiKey(db, issued.token, { nowMs: now, touch: false });
  if (ident.botId !== 'bot_crabby' || ident.workspaceId !== WS) throw new Error('token identity mismatch');
  const stored = (await db.doc(`botApiKeys/${issued.hash}`).get()).data();
  if (stored.token) throw new Error('plaintext token stored');
  await db.doc(`botApiKeys/${issued.hash}`).set({ expiresAt: new Date(now - 1000) }, { merge: true });
  await expectCode(() => tokens.verifyApiKey(db, issued.token, { nowMs: now, touch: false }), 'TOKEN_EXPIRED');
});

await step('direct ticket reads do not expose personal child ids on a public parent', async () => {
  const jira = require('../netlify/functions/lib/team/jira.js');
  await db.doc(`botWorkspaces/${WS}/tickets/parent-public`).set({
    title: 'Public parent', labels: [], reporterId: OWNER, status: 'ready', childIds: ['child-soon-personal'],
  });
  await db.doc(`botWorkspaces/${WS}/tickets/child-soon-personal`).set({
    title: 'Child', labels: [], reporterId: OWNER, status: 'ready', parentId: 'parent-public',
  });
  await db.doc(`botWorkspaces/${WS}/tickets/child-soon-personal`).set({
    labels: ['personal'], assigneeHumanUid: OWNER,
  }, { merge: true });
  await jira.unlinkChildFromParent(db, WS, 'parent-public', 'child-soon-personal');
  const parent = await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'parent-public')));
  if ((parent.data().childIds || []).includes('child-soon-personal')) {
    throw new Error('direct parent read still listed a personal child id');
  }
  await assertFails(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'child-soon-personal')));

  await db.doc(`botWorkspaces/${WS}/tickets/parent-old`).set({
    title: 'Old parent', labels: [], reporterId: OWNER, status: 'ready', childIds: ['child-moved'],
  });
  await db.doc(`botWorkspaces/${WS}/tickets/parent-new`).set({
    title: 'New parent', labels: [], reporterId: OWNER, status: 'ready', childIds: [],
  });
  await db.doc(`botWorkspaces/${WS}/tickets/child-moved`).set({
    title: 'Moved child', labels: [], reporterId: OWNER, status: 'ready', parentId: 'parent-old',
  });
  await jira.syncTicketLinks(db, {
    workspaceId: WS, ticketId: 'child-moved', uid: OWNER,
    patch: { parentId: 'parent-new' }, fields: { parentId: 'parent-new', updatedAt: new Date(), version: 2 },
  });
  await db.doc(`botWorkspaces/${WS}/tickets/child-moved`).set({ labels: ['personal'], assigneeHumanUid: OWNER }, { merge: true });
  await jira.syncTicketLinks(db, {
    workspaceId: WS, ticketId: 'child-moved', uid: OWNER,
    patch: { labels: ['personal'] }, fields: { labels: ['personal'], updatedAt: new Date(), version: 3 },
  });
  const oldParent = await assertSucceeds(getDoc(doc(memberDb, 'botWorkspaces', WS, 'tickets', 'parent-old')));
  if ((oldParent.data().childIds || []).includes('child-moved')) {
    throw new Error('direct read of the old parent still listed the moved child');
  }
});

await env.cleanup();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) {
  console.error(`${failed.length} failed`);
  process.exit(1);
}
console.log(`${results.length} passed`);
