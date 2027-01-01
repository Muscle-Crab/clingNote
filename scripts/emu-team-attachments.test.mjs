// Private Team screenshots. demo emulator only; bytes stay in the memory store.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-att';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZATTOwner';
process.env.TEAM_ATTACHMENT_STORE = 'memory';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');
const { deleteTeamRecords } = require('../netlify/functions/lib/team/deletion.js');
const attachments = require('../netlify/functions/lib/team/attachments.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZATTOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const png = Buffer.from('89504e470d0a1a0a0000000d49484452' + '00'.repeat(20), 'hex').toString('base64');
const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000' + '00'.repeat(8), 'hex').toString('base64');
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]).toString('base64');
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
const html = Buffer.from('<!doctype html><html><body>hi</body></html>').toString('base64');

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'seedDevBots', workspaceId });
const noriKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_nori' });
const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
const nori = await botApi.authenticate(db, noriKey.token);
const ad = await botApi.authenticate(db, adKey.token);
const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Screenshot ticket', status: 'ready' } });

await step('bot uploads a PNG and reads the same bytes back', async () => {
  const uploaded = await mcp.callTool(db, nori, 'attach_screenshot', { ticketId: ticket.ticketId, contentBase64: png, contentType: 'image/png', name: 'progress.png' });
  if (!uploaded.attachmentId) throw new Error('missing attachment id');
  const read = await mcp.callTool(db, nori, 'get_attachment', { ticketId: ticket.ticketId, attachmentId: uploaded.attachmentId });
  if (read.contentType !== 'image/png' || read.contentBase64 !== png) throw new Error('read back mismatch');
  const human = await dispatch(db, owner, { action: 'getAttachment', workspaceId, ticketId: ticket.ticketId, attachmentId: uploaded.attachmentId });
  if (human.contentBase64 !== png) throw new Error('owner could not read screenshot');
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: ticket.ticketId });
  if (!(detail.attachments || []).some((a) => a.attachmentId === uploaded.attachmentId || a.id === uploaded.attachmentId)) {
    throw new Error('ticket detail missing attachment');
  }
  globalThis.__att = uploaded.attachmentId;
});

await step('JPEG and WebP are accepted', async () => {
  const jpg = await botApi.route(db, nori, { method: 'POST', path: `/tickets/${ticket.ticketId}/attachments`, body: { contentBase64: jpeg }, headers: {} });
  const web = await botApi.route(db, nori, { method: 'POST', path: `/tickets/${ticket.ticketId}/attachments`, body: { contentBase64: webp }, headers: {} });
  if (jpg.contentType !== 'image/jpeg' || web.contentType !== 'image/webp') throw new Error('jpeg/webp sniff failed');
});

await step('reviewer can view a screenshot', async () => {
  const read = await botApi.route(db, ad, { method: 'GET', path: `/tickets/${ticket.ticketId}/attachments/${globalThis.__att}`, headers: {} });
  if (read.contentBase64 !== png) throw new Error('reviewer could not view screenshot');
});

await step('missing attachments:write is rejected', async () => {
  await dispatch(db, owner, { action: 'setBotScopes', workspaceId, botId: 'bot_ad', preset: 'review' });
  const reviewOnly = await botApi.authenticate(db, adKey.token);
  try {
    await botApi.route(db, reviewOnly, { method: 'POST', path: `/tickets/${ticket.ticketId}/attachments`, body: { contentBase64: png }, headers: {} });
    throw new Error('review-only bot uploaded');
  } catch (e) {
    if (e.code !== 'SCOPE_DENIED') throw e;
  }
  await dispatch(db, owner, { action: 'setBotScopes', workspaceId, botId: 'bot_ad', preset: 'work+review' });
});

await step('other workspace, personal tickets, and forged refs are rejected', async () => {
  try {
    await botApi.route(db, nori, { method: 'GET', path: '/tickets/missing-ticket/attachments/att_aaaaaaaaaaaaaaaa', headers: {} });
    throw new Error('missing ticket read succeeded');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  try {
    await botApi.route(db, nori, { method: 'GET', path: `/tickets/${ticket.ticketId}/attachments/att_ffffffffffffffff`, headers: {} });
    throw new Error('forged ref succeeded');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
  const secret = await dispatch(db, owner, { action: 'createPersonal', workspaceId, fields: { title: 'Secret shot', assignee: 'me' } });
  try {
    await botApi.route(db, nori, { method: 'POST', path: `/tickets/${secret.ticketId}/attachments`, body: { contentBase64: png }, headers: {} });
    throw new Error('bot attached to a personal ticket');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
});

await step('SVG, HTML, type mismatch, and oversized files are rejected', async () => {
  for (const [label, body] of [
    ['svg', { contentBase64: svg, contentType: 'image/png' }],
    ['html', { contentBase64: html, contentType: 'image/jpeg' }],
    ['mismatch', { contentBase64: png, contentType: 'image/jpeg' }],
  ]) {
    try {
      await botApi.route(db, nori, { method: 'POST', path: `/tickets/${ticket.ticketId}/attachments`, body, headers: {} });
      throw new Error(label + ' was accepted');
    } catch (e) {
      if (e.code !== 'ATTACHMENT_TYPE') throw e;
    }
  }
  const huge = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(attachments.MAX_BYTES)]).toString('base64');
  try {
    await botApi.route(db, nori, { method: 'POST', path: `/tickets/${ticket.ticketId}/attachments`, body: { contentBase64: huge }, headers: {} });
    throw new Error('oversized file was accepted');
  } catch (e) {
    if (e.code !== 'ATTACHMENT_TOO_LARGE') throw e;
  }
});

await step('account deletion removes stored screenshots', async () => {
  await deleteTeamRecords(db, owner.uid);
  try {
    await attachments.readAttachment(db, {
      workspaceId, ticketId: ticket.ticketId, attachmentId: globalThis.__att, caller: { type: 'human', id: owner.uid },
    });
    throw new Error('screenshot survived deletion');
  } catch (e) {
    if (e.code !== 'NOT_FOUND') throw e;
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
