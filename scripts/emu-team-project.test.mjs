// Project-agnostic tickets, comments, mentions, and wake-ups. demo project only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-project';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZPROJOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');
const wake = require('../netlify/functions/lib/team/wake.js');
const github = require('../netlify/functions/lib/team/github.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZPROJOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

wake.setLookup(async () => [{ address: '1.1.1.1', family: 4 }]);
const woken = [];
const originalFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  woken.push({ url: String(url), body: String(opts.body || '') });
  return { ok: true, status: 204 };
};

const created = await dispatch(db, owner, { action: 'bootstrap' });
const ws = created.workspaceId;
await dispatch(db, owner, { action: 'setWakeUrl', workspaceId: ws, botId: 'bot_nori', wakeUrl: 'https://bots.example/nori' });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId: ws, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);

await step('tickets can have no project, or any project and https links', async () => {
  const bare = await dispatch(db, owner, { action: 'createTicket', workspaceId: ws, fields: { title: 'No project', status: 'ready' } });
  if (bare.ticket.project || bare.ticket.repo) throw new Error('bare ticket should have no project');
  const linked = await dispatch(db, owner, {
    action: 'createTicket', workspaceId: ws,
    fields: {
      title: 'Shop listing', status: 'ready', project: 'Shop app',
      projectLinks: ['https://gitlab.com/example/shop', 'https://apps.apple.com/app/id123', 'https://docs.example/shop'],
    },
  });
  if (linked.ticket.project !== 'Shop app') throw new Error('project name missing');
  if ((linked.ticket.projectLinks || []).length !== 3) throw new Error('project links missing');
  const listed = await botApi.route(db, crabby, { method: 'GET', path: '/tickets', query: { project: 'Shop app' }, headers: {} });
  if (!listed.tickets.some((t) => t.id === linked.ticketId)) throw new Error('project filter missed the ticket');
  if (listed.tickets.some((t) => t.id === bare.ticketId)) throw new Error('project filter included a ticket with no project');
});

await step('GitHub PR links accept any owner/name repo', async () => {
  const ticket = await dispatch(db, owner, { action: 'createTicket', workspaceId: ws, fields: { title: 'Other repo PR', status: 'ready' } });
  const linked = await github.linkPullRequest(db, {
    workspaceId: ws, ticketId: ticket.ticketId,
    actor: { type: 'human', id: owner.uid, name: owner.name },
    pr: { repo: 'Other-Org/other-app', number: 7, url: 'https://github.com/Other-Org/other-app/pull/7' },
  });
  if (linked.repo !== 'Other-Org/other-app') throw new Error('foreign repo PR was rejected');
});

await step('comment mention and ask_for_help wake the mentioned bot', async () => {
  const ticket = await dispatch(db, owner, {
    action: 'createTicket', workspaceId: ws,
    fields: { title: 'Need Nori', status: 'ready', project: 'Docs' },
  });
  woken.length = 0;
  const comment = await mcp.callTool(db, crabby, 'comment_on_ticket', { ticketId: ticket.ticketId, text: '@Nori please check the doc link' });
  if (!comment.mentions || !comment.mentions.includes('bot_nori')) throw new Error('mention missing');
  if (!woken.length) throw new Error('mention did not wake Nori');
  const payload = JSON.parse(woken[woken.length - 1].body);
  if (payload.ticketId !== ticket.ticketId) throw new Error('wake payload missing ticket');
  woken.length = 0;
  await mcp.callTool(db, crabby, 'ask_for_help', { ticketId: ticket.ticketId, toBotId: 'Nori', reason: 'Need a second look' });
  if (!woken.length) throw new Error('ask_for_help did not wake Nori');
});

global.fetch = originalFetch;
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
