// Team dashboard actions against the Firestore emulator. demo project only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZBOARDOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const { deleteTeamRecords } = require('../netlify/functions/lib/team/deletion.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZBOARDOwner', email: 'owner@example.test', name: 'Dalton' };
const outsider = { uid: 'ZZBOARDOutsider', email: 'out@example.test', name: 'Out' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

await step('bootstrap creates workspace, project, and the four pilot bots', async () => {
  const session = await dispatch(db, owner, { action: 'session' });
  if (!session.canBootstrap) throw new Error('owner should be able to bootstrap the first workspace');
  const created = await dispatch(db, owner, { action: 'bootstrap' });
  if (!created.workspaceId) throw new Error('missing workspace');
  const board = await dispatch(db, owner, { action: 'board', workspaceId: created.workspaceId });
  const names = board.members.filter((m) => m.type === 'bot').map((m) => m.displayName);
  if (names.slice().sort().join(',') !== 'Ad,Crabby,Ian,Nori') throw new Error('pilot bots missing: ' + names.join(','));
  const crabby = board.members.find((m) => m.id === 'bot_crabby');
  if (!crabby || crabby.avatarShape !== 'star' || crabby.avatarColor !== 'red') throw new Error('Crabby default look missing');
  if ((board.workspace.pilot && board.workspace.pilot.repository)) {
    throw new Error('default workspace repo should be empty');
  }
  const changed = await dispatch(db, owner, { action: 'setPilotRepo', workspaceId: created.workspaceId, repository: 'https://gitlab.com/example/app' });
  if (changed.repository !== 'https://gitlab.com/example/app') throw new Error('optional repo URL was not stored');
  globalThis.__ws = created.workspaceId;
});

await step('outsider cannot read the board', async () => {
  try {
    await dispatch(db, outsider, { action: 'board', workspaceId: globalThis.__ws });
    throw new Error('expected NOT_MEMBER');
  } catch (e) {
    if (e.code !== 'NOT_MEMBER') throw e;
  }
});

await step('request body cannot override the authenticated uid', async () => {
  try {
    await dispatch(db, outsider, { action: 'board', workspaceId: globalThis.__ws, uid: owner.uid });
    throw new Error('expected NOT_MEMBER');
  } catch (e) {
    if (e.code !== 'NOT_MEMBER') throw e;
  }
  try {
    await dispatch(db, outsider, { action: 'issueKey', workspaceId: globalThis.__ws, botId: 'bot_crabby', uid: owner.uid });
    throw new Error('expected NOT_MEMBER');
  } catch (e) {
    if (e.code !== 'NOT_MEMBER') throw e;
  }
});

await step('bootstrap fails closed without an owner allow-list, and unverified email is rejected', async () => {
  const savedUids = process.env.TEAM_OWNER_UIDS;
  const savedEmails = process.env.TEAM_OWNER_EMAILS;
  delete process.env.TEAM_OWNER_UIDS;
  delete process.env.TEAM_OWNER_EMAILS;
  const closed = await dispatch(db, { uid: 'ZZBOARDNew', email: 'new@example.test', name: 'New' }, { action: 'session' });
  if (closed.canBootstrap) throw new Error('empty allow-list must deny bootstrap');
  process.env.TEAM_OWNER_EMAILS = 'owner@example.test';
  const unverified = await dispatch(db, { uid: 'ZZBOARDMail', email: 'owner@example.test', emailVerified: false, name: 'Mail' }, { action: 'session' });
  if (unverified.canBootstrap) throw new Error('unverified email must not bootstrap');
  const verified = await dispatch(db, { uid: 'ZZBOARDMail', email: 'owner@example.test', emailVerified: true, name: 'Mail' }, { action: 'session' });
  if (!verified.canBootstrap) throw new Error('verified owner email should bootstrap');
  process.env.TEAM_OWNER_UIDS = savedUids;
  if (savedEmails) process.env.TEAM_OWNER_EMAILS = savedEmails; else delete process.env.TEAM_OWNER_EMAILS;
});

await step('owner creates a backlog ticket and moves it to Ready', async () => {
  const created = await dispatch(db, owner, {
    action: 'createTicket', workspaceId: globalThis.__ws,
    fields: { title: 'Board ticket', description: 'Shown on the card', goal: 'Show on the phone', status: 'backlog', acceptanceCriteria: ['visible'] },
  });
  await dispatch(db, owner, { action: 'moveTicket', workspaceId: globalThis.__ws, ticketId: created.ticketId, status: 'ready' });
  const board = await dispatch(db, owner, { action: 'board', workspaceId: globalThis.__ws });
  const ticket = board.tickets.find((t) => t.id === created.ticketId);
  if (!ticket || ticket.status !== 'ready') throw new Error('ticket not Ready');
  if (ticket.description !== 'Shown on the card') throw new Error('description not stored');
  globalThis.__ticket = created.ticketId;
});

await step('play pause stop stay owner-only and stop releases work', async () => {
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId: globalThis.__ws, botId: 'bot_crabby', paused: true });
  let board = await dispatch(db, owner, { action: 'board', workspaceId: globalThis.__ws });
  const paused = board.bots.find((b) => b.id === 'bot_crabby');
  if (!paused || !paused.paused) throw new Error('Crabby not paused');
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId: globalThis.__ws, botId: 'bot_crabby', paused: false });
  await dispatch(db, owner, { action: 'assignTicket', workspaceId: globalThis.__ws, ticketId: globalThis.__ticket, botId: 'bot_crabby' });
  await dispatch(db, owner, { action: 'stopBot', workspaceId: globalThis.__ws, botId: 'bot_crabby' });
  board = await dispatch(db, owner, { action: 'board', workspaceId: globalThis.__ws });
  const ticket = board.tickets.find((t) => t.id === globalThis.__ticket);
  const bot = board.bots.find((b) => b.id === 'bot_crabby');
  if (!bot.paused) throw new Error('stop did not pause');
  if (ticket.status !== 'ready' || ticket.assigneeBotId) throw new Error('stop did not release ticket');
});

await step('review cap and approvals', async () => {
  const botApi = require('../netlify/functions/lib/team/botApi.js');
  await dispatch(db, owner, { action: 'setBotPaused', workspaceId: globalThis.__ws, botId: 'bot_crabby', paused: false });
  await dispatch(db, owner, { action: 'registerBot', workspaceId: globalThis.__ws, bot: { displayName: 'Ad', botId: 'bot_ad', role: 'reviewer', accountId: 'acct-ad' } });
  const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId: globalThis.__ws, botId: 'bot_crabby' });
  const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId: globalThis.__ws, botId: 'bot_ad' });
  const crabby = await botApi.authenticate(db, crabbyKey.token);
  const ad = await botApi.authenticate(db, adKey.token);
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${globalThis.__ticket}/claim`, headers: { 'idempotency-key': 'claim-board-review' },
  });
  try {
    await dispatch(db, owner, { action: 'moveTicket', workspaceId: globalThis.__ws, ticketId: globalThis.__ticket, status: 'in_review' });
    throw new Error('owner move to review should fail before submit');
  } catch (e) {
    if (e.code !== 'SUBMIT_REQUIRED') throw e;
  }
  await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${globalThis.__ticket}/submit-review`,
    body: { handoff: { done: 'Board work', next: 'Review', blockers: '' } },
    headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
  });
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${globalThis.__ticket}/test-results`,
    body: { summary: 'Board tests passed', command: 'npm test', passed: true }, headers: {},
  });
  await botApi.route(db, ad, { method: 'POST', path: `/tickets/${globalThis.__ticket}/approve-review`, headers: {} });
  await dispatch(db, owner, { action: 'approveTicket', workspaceId: globalThis.__ws, ticketId: globalThis.__ticket });
  const board = await dispatch(db, owner, { action: 'board', workspaceId: globalThis.__ws });
  const ticket = board.tickets.find((t) => t.id === globalThis.__ticket);
  if (ticket.status !== 'done') throw new Error('reviewer approval did not mark done');
});

await step('owner can change a bot shape and color', async () => {
  const look = await dispatch(db, owner, { action: 'setBotLook', workspaceId: globalThis.__ws, botId: 'bot_crabby', avatarShape: 'heart', avatarColor: 'pink' });
  if (look.avatarShape !== 'heart' || look.avatarColor !== 'pink') throw new Error('look not saved');
  const board = await dispatch(db, owner, { action: 'board', workspaceId: globalThis.__ws });
  const crabby = board.members.find((m) => m.id === 'bot_crabby');
  if (crabby.avatarShape !== 'heart' || crabby.avatarColor !== 'pink') throw new Error('board missing new look');
  await dispatch(db, owner, { action: 'setBotLook', workspaceId: globalThis.__ws, botId: 'bot_crabby', avatarShape: 'star', avatarColor: 'red' });
});

await step('owner can issue, rotate, and revoke a bot key, and scopes stay on the bot', async () => {
  const crabby = (await dispatch(db, owner, { action: 'board', workspaceId: globalThis.__ws })).members.find((m) => m.id === 'bot_crabby');
  if (!(crabby.scopesCeiling || []).includes('work') || !(crabby.scopesCeiling || []).includes('review')) throw new Error('default scopes missing');
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId: globalThis.__ws, botId: 'bot_nori' });
  if (!issued.token) throw new Error('nori key missing');
  const rotated = await dispatch(db, owner, { action: 'rotateKey', workspaceId: globalThis.__ws, botId: 'bot_nori' });
  if (!rotated.token || rotated.token === issued.token) throw new Error('rotate did not mint a new key');
  const botApi = require('../netlify/functions/lib/team/botApi.js');
  try {
    await botApi.authenticate(db, issued.token);
    throw new Error('old key should be revoked');
  } catch (e) {
    if (e.code !== 'TOKEN_REVOKED') throw e;
  }
  await dispatch(db, owner, { action: 'setBotScopes', workspaceId: globalThis.__ws, botId: 'bot_nori', scopes: ['work'] });
  const auth = await botApi.authenticate(db, rotated.token);
  if (auth.scopes.includes('reviews:write')) throw new Error('review scope survived a work-only ceiling');
  await dispatch(db, owner, { action: 'revokeKeys', workspaceId: globalThis.__ws, botId: 'bot_nori' });
  try {
    await botApi.authenticate(db, rotated.token);
    throw new Error('revoked rotated key should fail');
  } catch (e) {
    if (e.code !== 'TOKEN_REVOKED') throw e;
  }
});

await step('account deletion archives the owned workspace and revokes keys', async () => {
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId: globalThis.__ws, botId: 'bot_crabby' });
  if (!issued.token || !issued.token.startsWith('cnbot_')) throw new Error('key not issued');
  await deleteTeamRecords(db, owner.uid);
  const ws = await db.doc(`botWorkspaces/${globalThis.__ws}`).get();
  if (!ws.exists || ws.data().status !== 'archived') throw new Error('workspace not archived');
  const keys = await db.collection('botApiKeys').where('workspaceId', '==', globalThis.__ws).get();
  if (!keys.empty && keys.docs.some((d) => !d.data().revoked)) throw new Error('keys still active');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
