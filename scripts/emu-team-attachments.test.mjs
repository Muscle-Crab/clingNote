// Private screenshot attachments. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-attach';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZATTOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZATTOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Shot', status: 'ready' } });
const issued = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const auth = await botApi.authenticate(db, issued.token);

await step('bot can attach and read a PNG screenshot', async () => {
  const saved = await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${ticket.ticketId}/screenshots`,
    body: { dataBase64: png, contentType: 'image/png', name: 'board.png' }, headers: {},
  });
  if (!saved.attachment || saved.attachment.path) throw new Error('path leaked or missing attachment');
  const listed = await botApi.route(db, auth, { method: 'GET', path: `/tickets/${ticket.ticketId}/screenshots`, headers: {} });
  if (listed.attachments.length !== 1) throw new Error('screenshot not listed');
  const read = await botApi.route(db, auth, {
    method: 'GET', path: `/tickets/${ticket.ticketId}/screenshots/${saved.attachment.attachmentId}`, headers: {},
  });
  if (read.contentType !== 'image/png' || !read.dataBase64) throw new Error('screenshot bytes missing');
});

await step('SVG and mismatched types are rejected', async () => {
  try {
    await botApi.route(db, auth, {
      method: 'POST', path: `/tickets/${ticket.ticketId}/screenshots`,
      body: { dataBase64: Buffer.from('<svg></svg>hello').toString('base64') }, headers: {},
    });
    throw new Error('svg should fail');
  } catch (e) {
    if (e.code !== 'BAD_TYPE') throw e;
  }
});

await step('MCP can attach a screenshot', async () => {
  const called = await mcp.handleRpc(db, auth, {
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'attach_screenshot', arguments: { ticketId: ticket.ticketId, dataBase64: png, contentType: 'image/png' } },
  });
  const payload = JSON.parse(called.result.content[0].text);
  if (!payload.attachment || !payload.attachment.attachmentId) throw new Error('MCP attach failed');
});

await step('owner ticket detail lists screenshots without storage paths', async () => {
  const detail = await dispatch(db, owner, { action: 'ticketDetail', workspaceId, ticketId: ticket.ticketId });
  if (!detail.screenshots || !detail.screenshots.length) throw new Error('owner detail missing screenshots');
  if (detail.screenshots.some((s) => s.path)) throw new Error('storage path leaked to owner detail');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
