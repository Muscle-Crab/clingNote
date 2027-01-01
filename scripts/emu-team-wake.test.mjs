// Signed wake-ups against the Firestore emulator and a local HTTP catcher.
import { createRequire } from 'module';
import http from 'http';
import crypto from 'crypto';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-wake';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZWAKEOwner';
process.env.TEAM_APP_URL = 'https://clingnote.netlify.app';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const wake = require('../netlify/functions/lib/team/wake.js');
const P = require('../netlify/functions/lib/team/paths.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZWAKEOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const received = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    res.writeHead(204); res.end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const wakeUrl = `http://127.0.0.1:${port}/wake`;

const created = await dispatch(db, owner, { action: 'bootstrap' });
const ws = created.workspaceId;

await step('owner can set a wake URL and send a signed test wake', async () => {
  await dispatch(db, owner, { action: 'setWakeUrl', workspaceId: ws, botId: 'bot_crabby', wakeUrl });
  const result = await dispatch(db, owner, { action: 'testWake', workspaceId: ws, botId: 'bot_crabby' });
  if (!result.ok) throw new Error('test wake failed');
  if (!received.length) throw new Error('wake URL was not posted');
  const last = received[received.length - 1];
  const payload = JSON.parse(last.body);
  if (payload.ticketId !== 'test' || !payload.claimLink) throw new Error('test payload incomplete');
  const secretSnap = await db.doc(`botWebhookSecrets/bot_crabby`).get();
  const secret = secretSnap.data().secret;
  const expected = wake.signBody(secret, last.body, last.headers['x-clingnote-timestamp']);
  if (last.headers['x-clingnote-signature'] !== `sha256=${expected}`) throw new Error('bad HMAC');
});

await step('claiming a ticket posts id, title, priority, and claim link', async () => {
  const ticket = await dispatch(db, owner, {
    action: 'createTicket', workspaceId: ws,
    fields: { title: 'Wake me', goal: 'Claim', status: 'ready', priority: 'high', acceptanceCriteria: ['woke'] },
  });
  const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId: ws, botId: 'bot_crabby' });
  const auth = await botApi.authenticate(db, issued.token);
  received.length = 0;
  await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/claim`,
    headers: { 'idempotency-key': 'wake-claim-1' },
  });
  if (!received.length) throw new Error('claim did not wake the bot');
  const payload = JSON.parse(received[received.length - 1].body);
  if (payload.ticketId !== ticket.ticketId) throw new Error('wrong ticket id');
  if (payload.title !== 'Wake me') throw new Error('missing title');
  if (payload.priority !== 'high') throw new Error('missing priority');
  if (!String(payload.claimLink).includes(ticket.ticketId)) throw new Error('missing claim link');
});

await step('wake failures are logged and queued for retry', async () => {
  await dispatch(db, owner, { action: 'setWakeUrl', workspaceId: ws, botId: 'bot_nori', wakeUrl: 'http://127.0.0.1:9/nope' });
  const failed = await wake.notifyAssignment(db, { workspaceId: ws, botId: 'bot_nori', ticketId: 't_missing', nowMs: Date.now() });
  if (failed.ok) throw new Error('expected wake failure');
  const audit = await db.collection(P.auditCol(ws)).get();
  if (!audit.docs.some((d) => d.data().action === 'bot.wake_failed')) throw new Error('failure not logged');
  const jobs = await db.collection(P.COL.wakeJobs).get();
  if (!jobs.docs.some((d) => d.data().status === 'pending')) throw new Error('retry job missing');
});

server.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
