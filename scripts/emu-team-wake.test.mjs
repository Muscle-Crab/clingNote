// Signed wake-ups against the Firestore emulator. Delivery uses a mocked fetch.
import { createRequire } from 'module';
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

wake.setLookup(async (hostname) => {
  if (hostname === 'bots.example') return [{ address: '1.1.1.1', family: 4 }];
  if (hostname === 'down.example') return [{ address: '1.0.0.1', family: 4 }];
  throw new Error('unexpected host ' + hostname);
});

const received = [];
const originalFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  if (!opts.signal) throw new Error('wake fetch missing timeout signal');
  received.push({ url: String(url), headers: opts.headers || {}, body: String(opts.body || '') });
  if (String(url).includes('down.example')) return { ok: false, status: 503 };
  return { ok: true, status: 204 };
};

const wakeUrl = 'https://bots.example/wake';
const created = await dispatch(db, owner, { action: 'bootstrap' });
const ws = created.workspaceId;

await step('localhost and metadata wake URLs are rejected', async () => {
  for (const bad of ['http://127.0.0.1:9/wake', 'https://127.0.0.1/wake', 'https://169.254.169.254/latest', 'https://localhost/wake']) {
    try {
      await dispatch(db, owner, { action: 'setWakeUrl', workspaceId: ws, botId: 'bot_crabby', wakeUrl: bad });
      throw new Error('accepted ' + bad);
    } catch (e) {
      if (!/not allowed|must be https|could not be resolved/.test(e.message || '')) throw e;
    }
  }
});

await step('owner can set a wake URL and send a signed test wake', async () => {
  await dispatch(db, owner, { action: 'setWakeUrl', workspaceId: ws, botId: 'bot_crabby', wakeUrl });
  const result = await dispatch(db, owner, { action: 'testWake', workspaceId: ws, botId: 'bot_crabby' });
  if (!result.ok) throw new Error('test wake failed');
  if (!received.length) throw new Error('wake URL was not posted');
  const last = received[received.length - 1];
  const payload = JSON.parse(last.body);
  if (payload.ticketId !== 'test' || !payload.claimLink) throw new Error('test payload incomplete');
  const secretSnap = await db.doc('botWebhookSecrets/bot_crabby').get();
  const secret = secretSnap.data().secret;
  const expected = wake.signBody(secret, last.body, last.headers['X-ClingNote-Timestamp']);
  if (last.headers['X-ClingNote-Signature'] !== `sha256=${expected}`) throw new Error('bad HMAC');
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
  await dispatch(db, owner, { action: 'setWakeUrl', workspaceId: ws, botId: 'bot_nori', wakeUrl: 'https://down.example/nope' });
  const failed = await wake.notifyAssignment(db, { workspaceId: ws, botId: 'bot_nori', ticketId: 't_missing', nowMs: Date.now() });
  if (failed.ok) throw new Error('expected wake failure');
  const audit = await db.collection(P.auditCol(ws)).get();
  if (!audit.docs.some((d) => d.data().action === 'bot.wake_failed')) throw new Error('failure not logged');
  const jobs = await db.collection(P.COL.wakeJobs).get();
  if (!jobs.docs.some((d) => d.data().status === 'pending')) throw new Error('retry job missing');
});

await step('retry stops after five attempts and marks the job failed', async () => {
  const jobs = await db.collection(P.COL.wakeJobs).where('status', '==', 'pending').get();
  const job = jobs.docs.find((d) => d.data().botId === 'bot_nori');
  if (!job) throw new Error('pending job missing');
  await job.ref.set({ attempts: 4 }, { merge: true });
  const result = await wake.retryPending(db, Date.now());
  if (!result.failed) throw new Error('retry did not give up');
  const fresh = await job.ref.get();
  if (fresh.data().status !== 'failed') throw new Error('job not marked failed');
  if (fresh.data().attempts !== 5) throw new Error('attempt count ' + fresh.data().attempts);
  const audit = await db.collection(P.auditCol(ws)).get();
  if (!audit.docs.some((d) => d.data().action === 'bot.wake_gave_up')) throw new Error('give-up activity missing');
  const again = await wake.retryPending(db, Date.now());
  const still = await job.ref.get();
  if (still.data().status !== 'failed' || still.data().attempts !== 5) throw new Error('failed job was retried');
  if (again.retried && still.data().attempts !== 5) throw new Error('attempts grew after failure');
});

global.fetch = originalFetch;
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
