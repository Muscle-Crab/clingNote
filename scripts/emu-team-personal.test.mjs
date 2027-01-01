// Personal to-dos stay off the bot board and accepted imports land in backlog.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-personal';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZPEROwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const model = require('../netlify/functions/lib/team/model.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZPEROwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Bot ticket', status: 'ready' } });

await step('personal items stay off the bot board and can be assigned to Dalton or Crabby', async () => {
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Call pharmacy', assignee: 'me' } });
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Draft notes', assignee: 'crabby' } });
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if (board.tickets.some((t) => (t.labels || []).includes('personal'))) throw new Error('personal ticket leaked onto bot board');
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (list.backlog.length !== 2) throw new Error('expected 2 backlog personal items');
});

await step('photo import falls back to text when no provider key is set', async () => {
  const saved = { o: process.env.OPENAI_API_KEY, g: process.env.GEMINI_API_KEY };
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await dispatch(db, owner, { action: 'importPersonal', workspaceId, imageBase64: 'abc', mimeType: 'image/png' });
    throw new Error('photo import should require a provider key');
  } catch (e) {
    if (e.code !== 'PHOTO_IMPORT_UNAVAILABLE') throw e;
  } finally {
    if (saved.o) process.env.OPENAI_API_KEY = saved.o; else delete process.env.OPENAI_API_KEY;
    if (saved.g) process.env.GEMINI_API_KEY = saved.g; else delete process.env.GEMINI_API_KEY;
  }
  const personal = require('../netlify/functions/lib/team/personal.js');
  try {
    await personal.importDraft(db, {
      workspaceId, uid: owner.uid, imageBase64: 'abc', mimeType: 'application/pdf', nowMs: Date.now(),
      env: { OPENAI_API_KEY: 'sk-test' },
      fetchImpl: async () => { throw new Error('unsupported photo type must not be sent'); },
    });
    throw new Error('unsupported photo type should be rejected');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST') throw e;
  }
  const draft = await personal.importDraft(db, {
    workspaceId, uid: owner.uid, imageBase64: 'abc', mimeType: 'image/png', nowMs: Date.now(),
    env: { OPENAI_API_KEY: 'sk-test' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '[{"title":"Photo task"}]' } }] }) }),
  });
  if (draft.source !== 'photo' || draft.extracted[0].title !== 'Photo task') throw new Error('photo extract failed');
  const accepted = await dispatch(db, owner, { action: 'acceptPersonalImport', workspaceId, importId: draft.importId, accepted: draft.extracted });
  if (accepted.bucket !== 'backlog') throw new Error('photo import auto-scheduled');
});

await step('imported notes are reviewed, then accepted into backlog with no date', async () => {
  const draft = await dispatch(db, owner, { action: 'importPersonal', workspaceId, text: 'Renew passport\nEmail accountant' });
  if (draft.extracted.length !== 2) throw new Error('extract failed');
  const accepted = await dispatch(db, owner, { action: 'acceptPersonalImport', workspaceId, importId: draft.importId, accepted: draft.extracted });
  if (accepted.bucket !== 'backlog') throw new Error('accepted items must go to backlog');
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (list.today.length || list.upcoming.length) throw new Error('import auto-scheduled');
  if (list.backlog.length < 4) throw new Error('accepted items missing from backlog');
});

await step('personal lists and imports stay scoped to the caller', async () => {
  await model.addHumanMember(db, { workspaceId, uid: 'ZZPEROther', displayName: 'Other', role: 'member' });
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await dispatch(db, other, { action: 'createPersonal', workspaceId, fields: { title: 'Other errand', assignee: 'me' } });
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (ownerList.backlog.some((t) => t.title === 'Other errand')) throw new Error('owner saw another member personal item');
  const otherList = await dispatch(db, other, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  if (otherList.backlog.length !== 1 || otherList.backlog[0].title !== 'Other errand') throw new Error('member list was not scoped');
  const draft = await dispatch(db, owner, { action: 'importPersonal', workspaceId, text: 'Owner only note' });
  try {
    await dispatch(db, other, { action: 'acceptPersonalImport', workspaceId, importId: draft.importId, accepted: draft.extracted });
    throw new Error('expected FORBIDDEN');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'viewer' }, { merge: true });
  try {
    await dispatch(db, other, { action: 'importPersonal', workspaceId, text: 'Viewer note' });
    throw new Error('expected FORBIDDEN');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('ticketDetail hides another member personal ticket', async () => {
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = ownerList.backlog.find((t) => t.title === 'Call pharmacy');
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'member' }, { merge: true });
  const seen = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: mine.id });
  if (!seen.ticket || seen.ticket.title !== 'Call pharmacy') throw new Error('owner could not read own personal ticket');
  try {
    await dispatch(db, other, { action: 'ticketDetail', workspaceId, ticketId: mine.id });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const otherList = await dispatch(db, other, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const theirs = otherList.backlog.find((t) => t.title === 'Other errand');
  const otherSeen = await dispatch(db, other, { action: 'ticketDetail', workspaceId, ticketId: theirs.id });
  if (!otherSeen.ticket || otherSeen.ticket.title !== 'Other errand') throw new Error('assignee could not read own personal ticket');
});

await step('another member cannot mutate or declassify a personal ticket', async () => {
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = ownerList.backlog.find((t) => t.title === 'Call pharmacy');
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'member' }, { merge: true });
  const denied = async (body) => {
    try {
      await dispatch(db, other, { workspaceId, ticketId: mine.id, ...body });
      throw new Error(`expected NOT_FOUND for ${body.action}`);
    } catch (e) {
      if (e.code !== 'NOT_FOUND') throw e;
    }
  };
  await denied({ action: 'updateTicket', patch: { labels: [] } });
  await denied({ action: 'updateTicket', patch: { title: 'Hijacked' } });
  await denied({ action: 'moveTicket', status: 'ready' });
  await denied({ action: 'setBlocked', blocked: true, reason: 'nope' });
  await denied({ action: 'linkPr', pr: { repo: 'Muscle-Crab/clingNote', number: 21 } });
  await denied({ action: 'postMessage', text: 'spy comment' });
  const otherList = await dispatch(db, other, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const theirs = otherList.backlog.find((t) => t.title === 'Other errand');
  const ownerDenied = async (body) => {
    try {
      await dispatch(db, owner, { workspaceId, ticketId: theirs.id, ...body });
      throw new Error(`expected NOT_FOUND for owner ${body.action}`);
    } catch (e) {
      if (e.code !== 'NOT_FOUND') throw e;
    }
  };
  await ownerDenied({ action: 'updateTicket', patch: { labels: [] } });
  await ownerDenied({ action: 'assignTicket', botId: 'bot_crabby' });
  await ownerDenied({ action: 'approveTicket' });
  await ownerDenied({ action: 'requestChanges' });
  const theirsAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${theirs.id}`).get()).data();
  if (!(theirsAfter.labels || []).includes('personal')) throw new Error('workspace owner stripped another member personal label');
  const still = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${mine.id}`).get()).data();
  if (!(still.labels || []).includes('personal')) throw new Error('personal label was stripped');
  if (still.title !== 'Call pharmacy') throw new Error('personal ticket was patched');
  try {
    await dispatch(db, other, { action: 'ticketDetail', workspaceId, ticketId: mine.id });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const boardTicket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Public work', status: 'ready' } });
  try {
    await dispatch(db, other, { action: 'updateTicket', workspaceId, ticketId: boardTicket.ticketId, patch: { labels: ['personal'] } });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const publicAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${boardTicket.ticketId}`).get()).data();
  if ((publicAfter.labels || []).includes('personal')) throw new Error('non-owner added the personal label');
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: mine.id, patch: { goal: 'Call before noon' } });
  const ownerPatched = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${mine.id}`).get()).data();
  if (ownerPatched.goal !== 'Call before noon') throw new Error('owner could not update own personal ticket');
});

await step('ticket channel access cannot be bypassed by pairing channelId with another ticketId', async () => {
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = ownerList.backlog.find((t) => t.title === 'Call pharmacy');
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'member' }, { merge: true });
  await dispatch(db, owner, { action: 'postMessage', workspaceId, ticketId: mine.id, text: 'Owner only comment' });
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  const publicTicket = board.tickets.find((t) => t.title === 'Public work') || board.tickets[0];
  const channelId = `ticket_${mine.id}`;
  try {
    await dispatch(db, other, { action: 'listMessages', workspaceId, channelId, ticketId: publicTicket.id });
    throw new Error('expected mismatch or NOT_FOUND');
  } catch (e) {
    if (e.code !== 'CHANNEL_MISMATCH' && e.code !== 'NOT_FOUND') throw e;
  }
  try {
    await dispatch(db, other, { action: 'postMessage', workspaceId, channelId, ticketId: publicTicket.id, text: 'spy' });
    throw new Error('expected mismatch or NOT_FOUND');
  } catch (e) {
    if (e.code !== 'CHANNEL_MISMATCH' && e.code !== 'NOT_FOUND') throw e;
  }
  try {
    await dispatch(db, other, { action: 'listMessages', workspaceId, channelId });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const listed = await dispatch(db, owner, { action: 'listMessages', workspaceId, channelId });
  if (!listed.messages.some((m) => m.text === 'Owner only comment')) throw new Error('owner could not read personal ticket comments');
  const audits = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  const commentAudit = audits.docs.map((d) => d.data()).find((a) => a.action === 'message.post' && a.detail && a.detail.channelId === channelId);
  if (!commentAudit || commentAudit.ticketId !== mine.id) throw new Error('personal ticket comment audit missing ticketId');
});

await step('linking or syncing a PR cannot move or read another member personal ticket PR', async () => {
  const ownerList = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = ownerList.backlog.find((t) => t.title === 'Call pharmacy');
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'member' }, { merge: true });
  const linked = await dispatch(db, owner, {
    action: 'linkPr', workspaceId, ticketId: mine.id,
    pr: { repo: 'Muscle-Crab/clingNote', number: 31, title: 'Personal PR' },
  });
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  const publicTicket = board.tickets.find((t) => t.title === 'Public work') || board.tickets[0];
  try {
    await dispatch(db, other, {
      action: 'linkPr', workspaceId, ticketId: publicTicket.id,
      pr: { repo: 'Muscle-Crab/clingNote', number: 31, title: 'Hijack' },
    });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const stored = (await db.doc(`botWorkspaces/${workspaceId}/prs/${linked.prId}`).get()).data();
  if (stored.ticketId !== mine.id) throw new Error('personal PR record was moved');
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  try {
    await botApi.route(db, auth, { method: 'POST', path: '/prs/sync', body: { prId: linked.prId, snapshot: { reviewStatus: 'approved' } }, headers: {} });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  try {
    await dispatch(db, other, { action: 'approvePrMerge', workspaceId, prId: linked.prId });
    throw new Error('expected FORBIDDEN');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
  await dispatch(db, owner, { action: 'approvePrMerge', workspaceId, prId: linked.prId });
  const audits = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  const mergeAudit = audits.docs.map((d) => d.data()).find((a) => a.action === 'pr.merge_ok' && a.detail && a.detail.prId === linked.prId);
  if (!mergeAudit || mergeAudit.ticketId !== mine.id) throw new Error('personal PR approval audit missing ticketId');
});

await step('botStatus and the board hide a personal ticket id from other members', async () => {
  const created = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Secret chore', assignee: 'crabby' } });
  await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: created.ticketId, status: 'ready' });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const claimed = await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-personal-secret' },
  });
  const stored = (await db.doc(`botWorkspaces/${workspaceId}/botStatus/bot_crabby`).get()).data();
  if (stored.activeTicketId !== 'personal') throw new Error('botStatus stored a personal ticket id');
  if (stored.leaseId) throw new Error('botStatus stored a personal lease id');
  if (stored.activeTicketId === created.ticketId || stored.leaseId === claimed.leaseId) throw new Error('botStatus leaked personal work ids');
  const other = { uid: 'ZZPEROther', email: 'other@example.test', name: 'Other' };
  await db.doc(`botWorkspaces/${workspaceId}/members/ZZPEROther`).set({ role: 'member' }, { merge: true });
  const otherBoard = await dispatch(db, other, { action: 'board', workspaceId });
  const otherBot = otherBoard.bots.find((b) => b.id === 'bot_crabby');
  if (!otherBot || otherBot.activeTicketId === created.ticketId || otherBot.leaseId === claimed.leaseId) {
    throw new Error('board leaked personal ticket or lease id');
  }
  const ownerBoard = await dispatch(db, owner, { action: 'board', workspaceId });
  const ownerBot = ownerBoard.bots.find((b) => b.id === 'bot_crabby');
  if (!ownerBot || ownerBot.activeTicketId !== created.ticketId) throw new Error('owner board hid their own personal work');
  await botApi.route(db, auth, {
    method: 'POST', path: '/handoff',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, handoff: { done: 'Secret done', next: 'Owner review', blockers: '' } },
    headers: { 'idempotency-key': 'handoff-personal-secret' },
  });
  const handoffAudits = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  const handoffAudit = handoffAudits.docs.map((d) => d.data()).find((a) => a.action === 'ticket.handoff' && a.ticketId === created.ticketId);
  if (!handoffAudit) throw new Error('handoff audit missing top-level ticketId');
});

await step('stopBot redacts a personal ticket id and gates the stop audit row', async () => {
  await model.addHumanMember(db, { workspaceId, uid: 'ZZPERAdmin', displayName: 'Admin', role: 'admin' });
  const admin = { uid: 'ZZPERAdmin', email: 'admin@example.test', name: 'Admin' };
  const created = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Stop secret', assignee: 'crabby' } });
  await dispatch(db, owner, { action: 'moveTicket', workspaceId, ticketId: created.ticketId, status: 'ready' });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-personal-stop' },
  });
  await dispatch(db, admin, { action: 'setBotPaused', workspaceId, botId: 'bot_crabby', paused: true });
  const pauseAudits = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  const pauseAudit = pauseAudits.docs.map((d) => ({ id: d.id, ...d.data() })).find((a) => a.action === 'bot.pause' && a.detail && a.detail.botId === 'bot_crabby' && a.ticketId === created.ticketId);
  if (!pauseAudit) throw new Error('bot.pause audit missing top-level ticketId');
  const stopped = await dispatch(db, admin, { action: 'stopBot', workspaceId, botId: 'bot_crabby' });
  if (stopped.ticketId !== 'personal') throw new Error('stopBot leaked a personal ticket id');
  const stopAudits = await db.collection(`botWorkspaces/${workspaceId}/audit`).get();
  const stopAudit = stopAudits.docs.map((d) => ({ id: d.id, ...d.data() })).find((a) => a.action === 'bot.stop' && a.ticketId === created.ticketId);
  if (!stopAudit) throw new Error('bot.stop audit missing top-level ticketId');
  const ownerStop = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: created.ticketId });
  if (!ownerStop.ticket) throw new Error('owner lost access after stop');
});

await step('bots cannot read personal tickets unless assigned to them', async () => {
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_crabby', paused: false });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const list = await dispatch(db, owner, { action: 'listPersonal', workspaceId, today: '2027-01-01' });
  const mine = list.backlog.find((t) => t.title === 'Call pharmacy');
  const assigned = list.backlog.find((t) => t.title === 'Draft notes');
  try {
    await botApi.route(db, auth, { method: 'GET', path: `/tickets/${mine.id}`, headers: {} });
    throw new Error('expected NOT_FOUND');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const seen = await botApi.route(db, auth, { method: 'GET', path: `/tickets/${assigned.id}`, headers: {} });
  if (!seen.ticket || seen.ticket.title !== 'Draft notes') throw new Error('assigned personal ticket hidden');
  const deniedBot = async (req) => {
    try {
      await botApi.route(db, auth, { ...req, headers: req.headers || {} });
      throw new Error(`expected NOT_FOUND for ${req.method} ${req.path}`);
    } catch (e) {
      if (e.code !== 'NOT_FOUND') throw e;
    }
  };
  await deniedBot({ method: 'POST', path: `/tickets/${mine.id}/claim`, body: {}, headers: { 'idempotency-key': 'claim-personal-hidden' } });
  await deniedBot({ method: 'POST', path: `/tickets/${mine.id}`, body: { patch: { goal: 'nope' }, leaseId: 'x', attempt: 1, fencingToken: 'x' } });
  await deniedBot({ method: 'POST', path: `/tickets/${mine.id}/stuck`, body: { reason: 'nope' } });
  await deniedBot({ method: 'POST', path: `/tickets/${mine.id}/pr`, body: { repo: 'Muscle-Crab/clingNote', number: 22 } });
  await deniedBot({ method: 'POST', path: '/messages', body: { ticketId: mine.id, text: 'bot spy' } });
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  const publicTicket = board.tickets[0];
  try {
    await botApi.route(db, auth, {
      method: 'GET', path: '/messages',
      query: { channelId: `ticket_${mine.id}`, ticketId: publicTicket.id }, headers: {},
    });
    throw new Error('expected mismatch or NOT_FOUND');
  } catch (e) {
    if (e.code !== 'CHANNEL_MISMATCH' && e.code !== 'NOT_FOUND') throw e;
  }
  try {
    await botApi.route(db, auth, {
      method: 'POST', path: '/messages',
      body: { channelId: `ticket_${mine.id}`, ticketId: publicTicket.id, text: 'bot spy channel' }, headers: {},
    });
    throw new Error('expected mismatch or NOT_FOUND');
  } catch (e) {
    if (e.code !== 'CHANNEL_MISMATCH' && e.code !== 'NOT_FOUND') throw e;
  }
  const afterBot = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${mine.id}`).get()).data();
  if (!(afterBot.labels || []).includes('personal') || afterBot.assigneeBotId) throw new Error('bot mutated a hidden personal ticket');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
