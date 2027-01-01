// Remaining v1 Jira actions stay behind membership and canAccessTicket.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-jira';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZJIRAOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZJIRAOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: 'ZZJIRAViewer', displayName: 'Viewer', role: 'viewer' });
await model.addBotMember(db, { workspaceId, botId: 'bot_helper', ownerUid: owner.uid, displayName: 'Helper', accountId: 'acct-grok-2', role: 'worker' });

await step('owner can set a member role and viewers cannot write', async () => {
  await dispatch(db, owner, { action: 'setMemberRole', workspaceId, memberId: 'ZZJIRAViewer', role: 'viewer' });
  const viewer = { uid: 'ZZJIRAViewer', email: 'viewer@example.test', name: 'Viewer' };
  try {
    await dispatch(db, viewer, { action: 'createTicket', workspaceId, fields: { title: 'Nope' } });
    throw new Error('viewer created a ticket');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
});

await step('bots can create child tickets and hand off to another bot', async () => {
  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Parent', status: 'ready' } });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const child = await botApi.route(db, auth, {
    method: 'POST', path: '/tickets', body: { title: 'Child work', parentId: parent.ticketId }, headers: {},
  });
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: parent.ticketId });
  if (!(detail.ticket.childIds || []).includes(child.ticketId)) throw new Error('child ticket not linked');
  const claimed = await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${parent.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-jira-parent' },
  });
  const handed = await botApi.route(db, auth, {
    method: 'POST', path: '/handoff',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, handoff: { done: 'Split', next: 'Helper continues', blockers: '', toBotId: 'bot_helper' } },
    headers: { 'idempotency-key': 'handoff-jira-bot' },
  });
  if (handed.toBotId !== 'bot_helper') throw new Error('bot-to-bot handoff missing');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  if (ticket.preferredBotId !== 'bot_helper' || ticket.status !== 'ready') throw new Error('handoff did not queue the next bot');
});

await step('owner can reassign live work and rank the backlog', async () => {
  const live = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Live work', status: 'ready' } });
  await dispatch(db, owner, { action: 'assignTicket', workspaceId, ticketId: live.ticketId, botId: 'bot_crabby' });
  await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: live.ticketId, botId: 'bot_helper' });
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${live.ticketId}`).get()).data();
  if (ticket.assigneeBotId !== 'bot_helper') throw new Error('live work was not reassigned');
  await dispatch(db, owner, { action: 'rankTicket', workspaceId, ticketId: live.ticketId, rank: 1 });
  const ranked = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${live.ticketId}`).get()).data();
  if (ranked.rank !== 1) throw new Error('rank not saved');
});

await step('reassigning one ticket does not release a bot working on another ticket', async () => {
  await dispatch(db, owner, { action: 'stopBot', workspaceId, botId: 'bot_helper' });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_helper', paused: false });
  const active = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Active A', status: 'ready' } });
  const other = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Other B', status: 'ready' } });
  await dispatch(db, owner, { action: 'assignTicket', workspaceId, ticketId: active.ticketId, botId: 'bot_crabby' });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${other.ticketId}`).set({ assigneeBotId: 'bot_crabby', status: 'ready' }, { merge: true });
  try {
    await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: other.ticketId, botId: 'bot_helper' });
  } catch (e) {
    throw new Error(`reassign of B failed: ${e.code || e.message}`);
  }
  const a = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${active.ticketId}`).get()).data();
  const b = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${other.ticketId}`).get()).data();
  if (a.assigneeBotId !== 'bot_crabby' || a.status !== 'in_progress') throw new Error('reassigning B released in-progress A');
  if (b.assigneeBotId !== 'bot_helper') throw new Error('B was not reassigned');
});

await step('childIds cannot point at another member personal ticket', async () => {
  await model.addHumanMember(db, { workspaceId, uid: 'ZZJIRAOther', displayName: 'Other', role: 'admin' });
  const other = { uid: 'ZZJIRAOther', email: 'other@example.test', name: 'Other' };
  const secret = await dispatch(db, other, { action: 'createPersonal', workspaceId, fields: { title: 'Other secret', assignee: 'me' } });
  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Parent leak', status: 'ready' } });
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parent.ticketId, patch: { childIds: [secret.ticketId] } });
    throw new Error('admin linked another member personal ticket');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).set({ childIds: [secret.ticketId] }, { merge: true });
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: parent.ticketId });
  if ((detail.children || []).includes(secret.ticketId) || (detail.ticket.childIds || []).includes(secret.ticketId)) {
    throw new Error('ticketDetail returned another member personal child id');
  }
});

await step('same-pool reassign keeps one active lease and idle counts', async () => {
  await model.addBotMember(db, { workspaceId, botId: 'bot_peer', ownerUid: owner.uid, displayName: 'Peer', accountId: 'acct-grok-1', role: 'worker' });
  await dispatch(db, owner, { action: 'stopBot', workspaceId, botId: 'bot_crabby' });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_crabby', paused: false });
  await dispatch(db, owner, { action: 'stopBot', workspaceId, botId: 'bot_peer' });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_peer', paused: false });
  const live = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Same pool', status: 'ready' } });
  await dispatch(db, owner, { action: 'assignTicket', workspaceId, ticketId: live.ticketId, botId: 'bot_crabby' });
  await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: live.ticketId, botId: 'bot_peer' });
  const pool = (await db.doc(`botWorkspaces/${workspaceId}/pools/acct-grok-1`).get()).data();
  if (pool.activeCount !== 1) throw new Error(`same-pool reassign left activeCount ${pool.activeCount}`);
  if ((pool.idleBotIds || []).includes('bot_peer')) throw new Error('target stayed idle after same-pool reassign');
  if (!(pool.idleBotIds || []).includes('bot_crabby')) throw new Error('source did not return to idle');
});

await step('reassign rejects done and blocked tickets', async () => {
  await dispatch(db, owner, { action: 'stopBot', workspaceId, botId: 'bot_helper' });
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId, botId: 'bot_helper', paused: false });
  const done = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Already done', status: 'ready' } });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${done.ticketId}`).set({ status: 'done' }, { merge: true });
  try {
    await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: done.ticketId, botId: 'bot_helper' });
    throw new Error('reassigned a done ticket');
  } catch (e) {
    if (e.code !== 'TICKET_NOT_CLAIMABLE') throw e;
  }
  const blocked = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Blocked work', status: 'ready' } });
  await dispatch(db, owner, { action: 'setBlocked', workspaceId, ticketId: blocked.ticketId, blocked: true, reason: 'wait' });
  try {
    await dispatch(db, owner, { action: 'reassignLive', workspaceId, ticketId: blocked.ticketId, botId: 'bot_helper' });
    throw new Error('reassigned a blocked ticket');
  } catch (e) {
    if (e.code !== 'TICKET_NOT_CLAIMABLE') throw e;
  }
});

await step('create ignores unchecked childIds and reads hide personal children', async () => {
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Owner secret', assignee: 'me' } });
  const created = await dispatch(db, owner, {
    action: 'createTicket', workspaceId,
    fields: { title: 'Parent with kids', status: 'ready', childIds: [secret.ticketId] },
  });
  const stored = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if ((stored.childIds || []).includes(secret.ticketId)) throw new Error('createTicket stored an unchecked personal child id');
  const child = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Soon personal', status: 'ready', parentId: created.ticketId } });
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: child.ticketId, patch: { labels: ['personal'] } });
  const parent = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if ((parent.childIds || []).includes(child.ticketId)) throw new Error('personal child id stayed on the parent doc');
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).set({ childIds: [child.ticketId] }, { merge: true });
  await model.addHumanMember(db, { workspaceId, uid: 'ZZJIRAMember', displayName: 'Member', role: 'member' });
  const member = { uid: 'ZZJIRAMember', email: 'member@example.test', name: 'Member' };
  const board = await dispatch(db, member, { action: 'board', workspaceId });
  const row = board.tickets.find((t) => t.id === created.ticketId);
  if (!row || (row.childIds || []).includes(child.ticketId)) throw new Error('board returned a personal child id');
  const ownerBoard = await dispatch(db, owner, { action: 'board', workspaceId });
  const ownerRow = ownerBoard.tickets.find((t) => t.id === created.ticketId);
  if (!ownerRow || (ownerRow.childIds || []).includes(child.ticketId)) throw new Error('owner board returned a personal child id');
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  const listed = await botApi.route(db, auth, { method: 'GET', path: '/tickets', headers: {} });
  const botRow = (listed.tickets || []).find((t) => t.id === created.ticketId);
  if (!botRow || (botRow.childIds || []).includes(child.ticketId)) throw new Error('bot list returned a personal child id');
  const got = await botApi.route(db, auth, { method: 'GET', path: `/tickets/${created.ticketId}`, headers: {} });
  if ((got.ticket.childIds || []).includes(child.ticketId)) throw new Error('bot get returned a personal child id');
});

await step('changing a parent keeps both child lists in sync', async () => {
  const first = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'First parent', status: 'ready' } });
  const second = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Second parent', status: 'ready' } });
  const child = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Movable child', status: 'ready', parentId: first.ticketId } });
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: child.ticketId, patch: { parentId: second.ticketId } });
  const oldParent = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${first.ticketId}`).get()).data();
  const newParent = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${second.ticketId}`).get()).data();
  const moved = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  if ((oldParent.childIds || []).includes(child.ticketId)) throw new Error('old parent still lists the moved child');
  if (!(newParent.childIds || []).includes(child.ticketId) || moved.parentId !== second.ticketId) throw new Error('new parent was not linked');
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: first.ticketId, patch: { childIds: [child.ticketId] } });
  const attached = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  const secondAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${second.ticketId}`).get()).data();
  if (attached.parentId !== first.ticketId) throw new Error('childIds attach did not set a single parent');
  if ((secondAfter.childIds || []).includes(child.ticketId)) throw new Error('previous parent still lists a reattached child');
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: child.ticketId, patch: { labels: ['personal'] } });
  const firstAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${first.ticketId}`).get()).data();
  if ((firstAfter.childIds || []).includes(child.ticketId)) throw new Error('personal child id stayed on the parent after a move');
});

await step('making a personal parent public strips personal child ids', async () => {
  const parent = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Private parent', assignee: 'me' } });
  const child = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Private child', assignee: 'me' } });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).set({ childIds: [child.ticketId] }, { merge: true });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).set({ parentId: parent.ticketId }, { merge: true });
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parent.ticketId, patch: { labels: [] } });
  const stored = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  if ((stored.labels || []).includes('personal')) throw new Error('parent stayed personal');
  if ((stored.childIds || []).includes(child.ticketId)) throw new Error('public parent still lists a personal child id');
});

await step('moving two children off one parent in a single childIds update', async () => {
  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Shared parent', status: 'ready' } });
  const next = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Next parent', status: 'ready' } });
  const a = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Child A', status: 'ready', parentId: parent.ticketId } });
  const b = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Child B', status: 'ready', parentId: parent.ticketId } });
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: next.ticketId, patch: { childIds: [a.ticketId, b.ticketId] } });
  const oldParent = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  const newParent = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${next.ticketId}`).get()).data();
  if ((oldParent.childIds || []).includes(a.ticketId) || (oldParent.childIds || []).includes(b.ticketId)) {
    throw new Error('old parent still lists a moved child');
  }
  if ((newParent.childIds || []).filter((id) => id === a.ticketId).length !== 1 || (newParent.childIds || []).filter((id) => id === b.ticketId).length !== 1) {
    throw new Error('new parent does not list each moved child once');
  }
});

await step('parent links reject cycles and hide personal parents from public children', async () => {
  const a = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Cycle A', status: 'ready' } });
  const b = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Cycle B', status: 'ready', parentId: a.ticketId } });
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: a.ticketId, patch: { parentId: b.ticketId } });
    throw new Error('cycle was accepted');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST') throw e;
  }
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Secret parent', assignee: 'me' } });
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: a.ticketId, patch: { parentId: secret.ticketId } });
    throw new Error('public child took a personal parent');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST' && e.code !== 'NOT_FOUND') throw e;
  }
  const stored = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${a.ticketId}`).get()).data();
  if (stored.parentId === secret.ticketId) throw new Error('public ticket stored a personal parent id');
});

await step('mixed parent and visibility edits keep the link invariants', async () => {
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const row = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: `Prop ${i}`, status: 'ready' } });
    ids.push(row.ticketId);
  }
  let seed = 23;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  const check = async () => {
    const snap = await db.collection(`botWorkspaces/${workspaceId}/tickets`).get();
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const byId = Object.fromEntries(rows.map((t) => [t.id, t]));
    for (const ticket of rows) {
      const listedBy = rows.filter((p) => (p.childIds || []).includes(ticket.id));
      if (listedBy.length > 1) throw new Error(`${ticket.id} is listed by more than one parent`);
      if (ticket.parentId) {
        const parent = byId[ticket.parentId];
        if (!parent) throw new Error(`${ticket.id} points at a missing parent`);
        const publicParent = !(parent.labels || []).includes('personal');
        const publicChild = !(ticket.labels || []).includes('personal');
        if (publicChild && !publicParent) throw new Error('public child has a personal parent');
        if (publicParent && (ticket.labels || []).includes('personal') && (parent.childIds || []).includes(ticket.id)) {
          throw new Error('public parent lists a personal child');
        }
        if (publicParent && publicChild && (parent.childIds || []).filter((id) => id === ticket.id).length !== 1) {
          throw new Error('public parent does not list its public child once');
        }
        const seen = new Set();
        let cursor = ticket.id;
        while (cursor) {
          if (seen.has(cursor)) throw new Error('cycle in parent chain');
          seen.add(cursor);
          cursor = byId[cursor] && byId[cursor].parentId;
        }
      }
      for (const childId of ticket.childIds || []) {
        if ((ticket.childIds || []).filter((id) => id === childId).length !== 1) throw new Error('duplicate child id');
      }
    }
  };
  for (let i = 0; i < 24; i++) {
    const childId = ids[rand() % ids.length];
    const parentId = ids[rand() % ids.length];
    const op = rand() % 5;
    try {
      if (op === 0) await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: childId, patch: { parentId } });
      else if (op === 1) await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: childId, patch: { parentId: null } });
      else if (op === 2) await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parentId, patch: { childIds: [childId] } });
      else if (op === 3) await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: childId, patch: { labels: (rand() % 2) ? ['personal'] : [] } });
      else {
        const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: `Prop new ${i}`, status: 'ready', parentId } });
        ids.push(created.ticketId);
      }
    } catch (e) {
      if (!['BAD_REQUEST', 'NOT_FOUND'].includes(e.code)) throw e;
    }
    await check();
  }
});

await step('rejected parent writes leave no ticket and no field changes', async () => {
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Hidden parent', assignee: 'me' } });
  const before = await db.collection(`botWorkspaces/${workspaceId}/tickets`).get();
  try {
    await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Should not exist', status: 'ready', parentId: secret.ticketId } });
    throw new Error('public ticket was created under a personal parent');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST' && e.code !== 'NOT_FOUND') throw e;
  }
  const after = await db.collection(`botWorkspaces/${workspaceId}/tickets`).get();
  if (after.size !== before.size) throw new Error('rejected create wrote a ticket');
  if (after.docs.some((d) => d.data().title === 'Should not exist')) throw new Error('rejected create left the ticket doc');

  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Stable parent', status: 'ready' } });
  const child = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Stable child', status: 'ready', parentId: parent.ticketId } });
  const parentBefore = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  const childBefore = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: child.ticketId, patch: { parentId: secret.ticketId, title: 'Changed title' } });
    throw new Error('rejected parent change was accepted');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST' && e.code !== 'NOT_FOUND') throw e;
  }
  const parentAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  const childAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  if (childAfter.title !== childBefore.title || childAfter.parentId !== childBefore.parentId) throw new Error('rejected update changed the child');
  if (JSON.stringify(parentAfter.childIds || []) !== JSON.stringify(parentBefore.childIds || [])) throw new Error('rejected update changed the parent');
});

await step('visibility changes clear illegal parent links in one write', async () => {
  const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Soon personal parent', status: 'ready' } });
  const child = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Public child', status: 'ready', parentId: parent.ticketId } });
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parent.ticketId, patch: { labels: ['personal'] } });
  const childAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  const parentAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  if (childAfter.parentId) throw new Error('public child still points at a personal parent');
  if ((parentAfter.childIds || []).includes(child.ticketId)) throw new Error('personal parent still lists the public child');

  const personalParent = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Publish me', assignee: 'me' } });
  const personalChild = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Stay private', assignee: 'me' } });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${personalParent.ticketId}`).set({ childIds: [personalChild.ticketId] }, { merge: true });
  await db.doc(`botWorkspaces/${workspaceId}/tickets/${personalChild.ticketId}`).set({ parentId: personalParent.ticketId }, { merge: true });
  await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: personalParent.ticketId, patch: { labels: [] } });
  const published = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${personalParent.ticketId}`).get()).data();
  if ((published.labels || []).includes('personal')) throw new Error('parent stayed personal');
  if ((published.childIds || []).includes(personalChild.ticketId)) throw new Error('published parent still lists a personal child');
});

await step('a parent chain deeper than the cap is rejected without writes', async () => {
  const { PARENT_DEPTH_CAP, setParent } = require('../netlify/functions/lib/team/jira.js');
  let parentId = null;
  const chain = [];
  for (let i = 0; i < PARENT_DEPTH_CAP + 1; i++) {
    const id = `depth_${i}`;
    await db.doc(`botWorkspaces/${workspaceId}/tickets/${id}`).set({
      title: id, labels: [], reporterId: owner.uid, status: 'ready', parentId, childIds: [],
    });
    chain.push(id);
    parentId = id;
  }
  const leaf = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Too deep', status: 'ready' } });
  try {
    await setParent(db, { workspaceId, childId: leaf.ticketId, parentId: chain[chain.length - 1], caller: { type: 'human', id: owner.uid } });
    throw new Error('over-deep parent chain was accepted');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST') throw e;
  }
  const stored = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${leaf.ticketId}`).get()).data();
  if (stored.parentId) throw new Error('rejected depth write changed the child');
});

await step('a personal parent cannot adopt a public child through childIds', async () => {
  const parent = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Personal parent', assignee: 'me' } });
  const child = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Public adoptee', status: 'ready' } });
  const before = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parent.ticketId, patch: { childIds: [child.ticketId] } });
    throw new Error('personal parent adopted a public child');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST') throw e;
  }
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
  const parentAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
  if (after.parentId !== before.parentId) throw new Error('rejected childIds write changed the public child');
  if ((parentAfter.childIds || []).includes(child.ticketId)) throw new Error('rejected childIds write changed the parent');
});

await step('one update cannot set both parentId and childIds', async () => {
  const a = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Both A', status: 'ready' } });
  const b = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Both B', status: 'ready' } });
  const before = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${a.ticketId}`).get()).data();
  try {
    await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: a.ticketId, patch: { parentId: b.ticketId, childIds: [b.ticketId] } });
    throw new Error('combined parentId and childIds update was accepted');
  } catch (e) {
    if (e.code !== 'BAD_REQUEST') throw e;
  }
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${a.ticketId}`).get()).data();
  if (after.parentId !== before.parentId || JSON.stringify(after.childIds || []) !== JSON.stringify(before.childIds || [])) {
    throw new Error('rejected combined update changed links');
  }
});

await step('concurrent personal and childIds updates never leave a personal id on a public parent', async () => {
  for (let i = 0; i < 50; i++) {
    const parent = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: `Race parent ${i}`, status: 'ready' } });
    const child = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: `Race child ${i}`, status: 'ready' } });
    await Promise.allSettled([
      dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: child.ticketId, patch: { labels: ['personal'] } }),
      dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: parent.ticketId, patch: { childIds: [child.ticketId] } }),
    ]);
    const parentAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${parent.ticketId}`).get()).data();
    const childAfter = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${child.ticketId}`).get()).data();
    if ((childAfter.labels || []).includes('personal') && (parentAfter.childIds || []).includes(child.ticketId)) {
      throw new Error(`trial ${i} left a personal child id on a public parent`);
    }
    if ((childAfter.labels || []).includes('personal') && childAfter.parentId === parent.ticketId) {
      throw new Error(`trial ${i} left a personal child pointing at a public parent`);
    }
  }
});

await step('owner dashboard counts stay off personal tickets the caller cannot see', async () => {
  await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Private', assignee: 'me' } });
  const dash = await dispatch(db, owner, { action: 'ownerDashboard', workspaceId });
  if (!dash.open || dash.reviewCap !== 3) throw new Error('dashboard missing counts');
  const board = await dispatch(db, owner, { action: 'board', workspaceId });
  if (!board.dashboard || board.tickets.some((t) => (t.labels || []).includes('personal'))) throw new Error('dashboard leaked personal tickets');
});

const failed = results.filter((r) => r[0] === 'FAIL');
for (const row of results) console.log(row.join(' | '));
console.log(`${results.length - failed.length} passed`);
if (failed.length) process.exit(1);
