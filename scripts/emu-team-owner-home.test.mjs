// Owner Home boss view is owner-only. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-home';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZHOMEOwner';
process.env.TEAM_ATTACHMENT_STORE = 'memory';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const model = require('../netlify/functions/lib/team/model.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZHOMEOwner', email: 'owner@example.test', name: 'Dalton' };
const member = { uid: 'ZZHOMEMember', email: 'member@example.test', name: 'Member' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};
const png = Buffer.from('89504e470d0a1a0a0000000d49484452' + '00'.repeat(20), 'hex').toString('base64');

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'seedDevBots', workspaceId });
await model.addHumanMember(db, { workspaceId, uid: member.uid, displayName: 'Member', role: 'member' });
const noriKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_nori' });
const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
const nori = await botApi.authenticate(db, noriKey.token);
const ad = await botApi.authenticate(db, adKey.token);

const created = await dispatch(db, owner, {
  action: 'createTicket', workspaceId,
  fields: { title: 'Home boss ticket', status: 'ready', category: 'work', repo: '' },
});
const claimed = await botApi.route(db, nori, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
  headers: { 'idempotency-key': 'home-claim' },
});
await botApi.route(db, nori, {
  method: 'POST', path: `/tickets/${created.ticketId}/attachments`,
  body: { contentBase64: png, contentType: 'image/png', name: 'home.png' }, headers: {},
});
await botApi.route(db, nori, {
  method: 'POST', path: '/submit-for-review',
  body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, reviewerBotId: 'bot_ad', handoff: { done: 'Shot attached', next: 'Review', blockers: '' } },
  headers: { 'idempotency-key': 'home-submit' },
});
await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/review/tests`, body: { summary: 'Screenshot matches', passed: true }, headers: {} });

await step('owner Home view includes bots, review tests, screenshots, and activity', async () => {
  const home = await dispatch(db, owner, { action: 'ownerHome', workspaceId });
  const noriRow = home.bots.find((b) => b.id === 'bot_nori');
  if (!noriRow) throw new Error('nori missing');
  const review = home.reviews.find((r) => r.ticketId === created.ticketId);
  if (!review || !review.testResults || review.testResults.passed !== true) throw new Error('test results missing');
  if (!home.screenshots.some((s) => s.ticketId === created.ticketId && s.name === 'home.png')) throw new Error('screenshot missing');
  if (!home.activity.some((e) => e.ticketId === created.ticketId)) throw new Error('activity missing');
});

await step('members, outsiders, and bots cannot read the owner Home view', async () => {
  try {
    await dispatch(db, member, { action: 'ownerHome', workspaceId });
    throw new Error('member read owner Home');
  } catch (e) {
    if (e.code !== 'FORBIDDEN') throw e;
  }
  try {
    await dispatch(db, { uid: 'ZZHOMEOut', email: 'out@example.test', name: 'Out' }, { action: 'ownerHome', workspaceId });
    throw new Error('outsider read owner Home');
  } catch (e) {
    if (e.code !== 'NOT_MEMBER' && e.code !== 'FORBIDDEN') throw e;
  }
  try {
    await botApi.route(db, nori, { method: 'GET', path: '/owner-home', headers: {} });
    throw new Error('bot read owner Home');
  } catch (e) {
    if (e.status !== 404 && e.code !== 'NOT_FOUND') throw e;
  }
});

await step('personal tickets stay off the owner Home view', async () => {
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Secret chore', assignee: 'me' } });
  const home = await dispatch(db, owner, { action: 'ownerHome', workspaceId });
  const blob = JSON.stringify(home);
  if (blob.includes('Secret chore') || blob.includes(secret.ticketId)) throw new Error('personal ticket leaked');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
