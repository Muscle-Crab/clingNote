// Owner Home boss view is owner-only. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-home';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZHOMEOwner';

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

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await model.addHumanMember(db, { workspaceId, uid: member.uid, displayName: 'Member', role: 'member' });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);

const created = await dispatch(db, owner, {
  action: 'createTicket', workspaceId,
  fields: { title: 'Home boss ticket', status: 'ready', category: 'work', repo: '' },
});
await botApi.route(db, crabby, {
  method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
  headers: { 'idempotency-key': 'home-claim' },
});

await step('owner Home view includes bots, activity, and ticket screenshots', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const attached = await dispatch(db, owner, {
    action: 'attachScreenshot', workspaceId, ticketId: created.ticketId,
    dataBase64: png, contentType: 'image/png', name: 'home-shot.png',
  });
  const home = await dispatch(db, owner, { action: 'ownerHome', workspaceId });
  const crabbyRow = home.bots.find((b) => b.id === 'bot_crabby');
  if (!crabbyRow || !crabbyRow.ticket || crabbyRow.ticket.id !== created.ticketId) throw new Error('crabby ticket missing');
  if (!home.activity.some((e) => e.ticketId === created.ticketId)) throw new Error('activity missing');
  const shot = (home.screenshots || []).find((file) => file.attachmentId === attached.attachment.attachmentId);
  if (!shot || shot.ticketId !== created.ticketId || shot.contentType !== 'image/png') throw new Error('screenshot missing from owner Home');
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
    await botApi.route(db, crabby, { method: 'GET', path: '/owner-home', headers: {} });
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
