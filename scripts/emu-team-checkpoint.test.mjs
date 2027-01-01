// Checkpoint without release, then resume with a rotated lease credential.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-checkpoint';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZCHKOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZCHKOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Checkpoint work', status: 'ready' } });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);
const claimed = await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'chk-claim' },
});

await step('checkpoint keeps the lease and resume rotates the fencing token', async () => {
  const saved = await mcp.callTool(db, crabby, 'checkpoint', {
    ticketId: created.ticketId, leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken,
    done: 'Saved the branch', next: 'Finish tests', lastCommit: 'abc1234', openQuestions: 'Need the fixture name',
  });
  if (saved.released) throw new Error('checkpoint released the ticket');
  const held = await botApi.route(db, crabby, { method: 'GET', path: '/me/current-ticket', headers: {} });
  if (!held.ticket || held.ticket.id !== created.ticketId) throw new Error('checkpoint dropped the ticket');
  const resumed = await mcp.callTool(db, crabby, 'resume_ticket', { ticketId: created.ticketId });
  if (!resumed.fencingToken || resumed.fencingToken === claimed.fencingToken) throw new Error('resume did not rotate the fencing token');
  if (resumed.previousCommit !== 'abc1234') throw new Error('previous commit missing');
  if (!resumed.previousBranch) throw new Error('previous branch missing');
  if (!(resumed.checkpoints || []).length) throw new Error('checkpoints missing');
  try {
    await botApi.route(db, crabby, {
      method: 'POST', path: '/heartbeat',
      body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken },
      headers: {},
    });
    throw new Error('old fencing token still worked');
  } catch (e) {
    if (e.code !== 'FENCING_MISMATCH') throw e;
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
