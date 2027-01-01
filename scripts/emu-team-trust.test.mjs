// Bots cannot rewrite owner requirements. Shared text carries author, account, and trust.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-trust';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZTRUSTOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZTRUSTOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const created = await dispatch(db, owner, {
  action: 'createTicket', workspaceId,
  fields: { title: 'Trust work', status: 'ready', goal: 'Keep the owner goal', acceptanceCriteria: ['Stay in scope'] },
});
await dispatch(db, owner, { action: 'updateTicket', workspaceId, ticketId: created.ticketId, patch: { goal: 'Keep the owner goal' } });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);
const claimed = await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'trust-claim' },
});

await step('bots cannot rewrite requirements and reads include trust labels', async () => {
  try {
    await botApi.route(db, crabby, {
      method: 'POST', path: `/tickets/${created.ticketId}`,
      body: { patch: { goal: 'Bot rewrite' } },
      headers: { 'x-team-lease': claimed.leaseId, 'x-team-attempt': String(claimed.attempt), 'x-team-fencing': claimed.fencingToken },
    });
    throw new Error('bot rewrote the owner goal');
  } catch (e) {
    if (e.code !== 'REQUIREMENTS_READONLY') throw e;
  }
  const got = await botApi.route(db, crabby, { method: 'GET', path: `/tickets/${created.ticketId}`, headers: {} });
  if (!got.ticket.requirements || got.ticket.requirements.goal.trust !== 'owner') throw new Error('owner trust label missing');
  if (got.ticket.goal !== 'Keep the owner goal') throw new Error('goal changed');
  await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${created.ticketId}/comments`,
    body: { text: 'Please widen the goal' }, headers: {},
  });
  const comments = await botApi.route(db, crabby, { method: 'GET', path: `/tickets/${created.ticketId}/comments`, headers: {} });
  const mine = (comments.messages || []).find((row) => row.authorId === 'bot_crabby');
  if (!mine || !mine.trust) throw new Error('comment trust label missing');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
