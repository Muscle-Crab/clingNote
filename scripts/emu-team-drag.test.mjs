// Owner drag-to-start uses the claim transaction. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-drag';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZDRAGOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZDRAGOwner', email: 'owner@example.test', name: 'Dalton' };
const member = { uid: 'ZZDRAGMember', email: 'member@example.test', name: 'Member' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: member.uid, displayName: 'Member', role: 'member' });

await step('owner drag from Ready into In Progress starts an idle bot', async () => {
  const created = await dispatch(db, owner, {
    action: 'createTicket', workspaceId, fields: { title: 'Start now', status: 'ready', category: 'work' },
  });
  const started = await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: created.ticketId, status: 'in_progress' });
  if (!started.started || started.status !== 'in_progress' || !started.botId) throw new Error('ticket did not start');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (ticket.status !== 'in_progress' || ticket.assigneeBotId !== started.botId) throw new Error('ticket left unassigned');
  const wake = (await db.collection(`botWorkspaces/${workspaceId}/botInbox/${started.botId}/events`).get()).docs
    .map((d) => d.data())
    .find((row) => row.type === 'work.assigned' && row.ticketId === created.ticketId);
  if (!wake) throw new Error('wake event missing');
  const audit = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  if (!audit.docs.some((d) => d.data().action === 'ticket.started' && d.data().ticketId === created.ticketId)) {
    throw new Error('started activity missing');
  }
  globalThis.__busyTicket = created.ticketId;
});

await step('members cannot move tickets', async () => {
  const created = await dispatch(db, owner, {
    action: 'createTicket', workspaceId, fields: { title: 'Member move', status: 'backlog', category: 'work' },
  });
  try {
    await dispatch(db, member, { action: 'moveTicket', workspaceId, ticketId: created.ticketId, status: 'ready' });
    throw new Error('member moved a ticket');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('busy bots snap the card back to Ready and flag next up', async () => {
  const bots = ['bot_crabby', 'bot_nori', 'bot_ad', 'bot_ian'];
  for (const botId of bots) {
    const status = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/${botId}`).get()).data() || {};
    if (status.activeTicketId) continue;
    const filler = await dispatch(db, owner, {
      action: 'createTicket', workspaceId, fields: { title: 'Fill ' + botId, status: 'ready', category: 'work', preferredBotId: botId },
    });
    await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: filler.ticketId, status: 'in_progress' });
  }
  const waiting = await dispatch(db, owner, {
    action: 'createTicket', workspaceId, fields: { title: 'Launch notes', status: 'ready', category: 'work' },
  });
  const result = await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: waiting.ticketId, status: 'in_progress' });
  if (result.started || result.status !== 'ready' || !result.nextUp) throw new Error('busy start did not snap back');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${waiting.ticketId}`).get()).data();
  if (ticket.status !== 'ready' || ticket.assigneeBotId || ticket.nextUpReason !== 'Next up, all bots busy') {
    throw new Error('ticket sat in progress or lost the flag');
  }
  const ping = (await db.doc(`botOutbox/${workspaceId}_${waiting.ticketId}_next_up_busy`).get()).data();
  if (!ping || !/All bots busy/.test(ping.body) || !ping.body.includes('Launch notes')) throw new Error('busy notification missing');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
