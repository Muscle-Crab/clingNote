// Project profile is returned on claim. Bots append decisions. Only the owner changes rules.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-profile';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZPROFOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZPROFOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
const crabbyKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_crabby' });
const crabby = await botApi.authenticate(db, crabbyKey.token);

await step('owner sets rules, claim returns the profile, and a bot appends a decision', async () => {
  await dispatch(db, owner, {
    action: 'updateProjectProfile', workspaceId, projectId: 'cn',
    links: ['https://gitlab.com/example/app', 'https://docs.example/app'],
    defaultBranch: 'main', setupCommand: 'npm ci', testCommand: 'npm test', conventions: 'Keep PRs small.',
  });
  const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Profile work', status: 'ready' } });
  const claimed = await botApi.route(db, crabby, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, headers: { 'idempotency-key': 'profile-claim' },
  });
  if (!claimed.projectProfile || claimed.projectProfile.testCommand !== 'npm test') throw new Error('claim missed the project profile');
  if (!(claimed.projectProfile.links || []).some((row) => row.url.includes('gitlab.com'))) throw new Error('profile link missing');
  const decision = await mcp.callTool(db, crabby, 'append_project_decision', { text: 'Use the existing claim helper', reason: 'Avoid a second lease path' });
  if (!decision.id) throw new Error('decision was not stored');
  const profile = await mcp.callTool(db, crabby, 'get_project_profile', {});
  if (!(profile.decisions || []).some((row) => row.id === decision.id)) throw new Error('decision missing from profile');
  try {
    await botApi.route(db, crabby, { method: 'POST', path: '/project-profile', body: { conventions: 'bot rewrite' }, headers: {} });
    throw new Error('bot changed project rules');
  } catch (e) {
    if (e.code !== 'NOT_FOUND' && e.status !== 404) throw e;
  }
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
