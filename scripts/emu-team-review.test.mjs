// Cross-bot review gate with three developer bots. demo emulator only.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-review';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZREVOwner';
delete process.env.TEAM_ALLOW_MERGE;

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const mcp = require('../netlify/functions/lib/team/mcp.js');
const github = require('../netlify/functions/lib/team/github.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZREVOwner', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const { workspaceId } = await dispatch(db, owner, { action: 'bootstrap' });
await dispatch(db, owner, { action: 'seedDevBots', workspaceId });
const noriKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_nori' });
const adKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ad' });
const ianKey = await dispatch(db, owner, { action: 'issueKey', workspaceId, botId: 'bot_ian' });
const nori = await botApi.authenticate(db, noriKey.token);
const ad = await botApi.authenticate(db, adKey.token);
const ian = await botApi.authenticate(db, ianKey.token);

const claimAndSubmit = async (auth, title, reviewerBotId, key) => {
  const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title, status: 'ready' } });
  const claimed = await botApi.route(db, auth, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': `claim-${key}` },
  });
  const submitted = await botApi.route(db, auth, {
    method: 'POST', path: '/submit-for-review',
    body: {
      leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken,
      reviewerBotId, handoff: { done: 'Implemented', next: 'Please test', blockers: '' },
    },
    headers: { 'idempotency-key': `submit-${key}` },
  });
  return { ticketId: created.ticketId, claimed, submitted };
};

await step('list_team_members and MCP expose review tools', async () => {
  const members = await botApi.route(db, nori, { method: 'GET', path: '/members', headers: {} });
  const names = members.members.filter((m) => m.type === 'bot').map((m) => m.name).sort();
  if (!['Ad', 'Ian', 'Nori'].every((n) => names.includes(n))) throw new Error('missing developer bots: ' + names.join(','));
  const listed = await mcp.handleRpc(db, nori, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  for (const tool of ['submit_for_review', 'list_team_members', 'record_test_results', 'approve_review', 'request_review_changes', 'post_comment', 'list_comments', 'link_pr']) {
    if (!listed.result.tools.some((t) => t.name === tool)) throw new Error('MCP missing ' + tool);
  }
});

await step('self-review fails', async () => {
  const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'Self review', status: 'ready' } });
  const claimed = await botApi.route(db, nori, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-self' },
  });
  try {
    await botApi.route(db, nori, {
      method: 'POST', path: '/submit-for-review',
      body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, reviewerBotId: 'bot_nori', handoff: { done: 'Mine', next: 'Me', blockers: '' } },
      headers: { 'idempotency-key': 'submit-self' },
    });
    throw new Error('self-review was accepted');
  } catch (e) {
    if (e.code !== 'SELF_REVIEW') throw e;
  }
  await botApi.route(db, nori, {
    method: 'POST', path: '/handoff',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, handoff: { done: 'Release', next: 'Later', blockers: '', toBotId: 'bot_ian' } },
    headers: { 'idempotency-key': 'handoff-self-cleanup' },
  });
});

await step('unassigned review fails and approval without tests fails', async () => {
  const { ticketId, submitted } = await claimAndSubmit(nori, 'Needs Ad', 'bot_ad', 'assign');
  if (submitted.reviewerBotId !== 'bot_ad') throw new Error('explicit reviewer not assigned');
  const queue = await botApi.route(db, ad, { method: 'GET', path: '/reviews', headers: {} });
  if (!queue.tickets.some((t) => t.id === ticketId)) throw new Error('reviewer queue missing ticket');
  try {
    await botApi.route(db, ian, { method: 'POST', path: `/tickets/${ticketId}/review/approve`, body: {}, headers: {} });
    throw new Error('unassigned bot approved');
  } catch (e) {
    if (e.code !== 'NOT_ASSIGNED') throw e;
  }
  try {
    await botApi.route(db, ad, { method: 'POST', path: `/tickets/${ticketId}/review/approve`, body: {}, headers: {} });
    throw new Error('approved without tests');
  } catch (e) {
    if (e.code !== 'TEST_RESULTS_REQUIRED') throw e;
  }
  globalThis.__reviewTicket = ticketId;
});

await step('change requests loop back to the original author', async () => {
  const ticketId = globalThis.__reviewTicket;
  await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticketId}/review/tests`,
    body: { summary: 'Button contrast failed', passed: false }, headers: {},
  });
  const changed = await botApi.route(db, ad, {
    method: 'POST', path: `/tickets/${ticketId}/review/changes`,
    body: { note: 'Fix contrast' }, headers: {},
  });
  if (changed.status !== 'ready' || changed.authorBotId !== 'bot_nori') throw new Error('changes did not return to author');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticketId}`).get()).data();
  if (ticket.preferredBotId !== 'bot_nori' || ticket.status !== 'ready') throw new Error('ticket not ready for original author');
});

await step('reviewer approval marks Done and never merges', async () => {
  const { ticketId } = await claimAndSubmit(nori, 'Ship it', 'bot_ian', 'approve');
  await mcp.callTool(db, ian, 'record_test_results', { ticketId, summary: 'npm run test:team passed', passed: true });
  const approved = await mcp.callTool(db, ian, 'approve_review', { ticketId });
  if (approved.status !== 'done' || approved.merged) throw new Error('approval merged or did not finish');
  const ticket = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${ticketId}`).get()).data();
  if (ticket.status !== 'done' || !ticket.reviewApproval) throw new Error('ticket not done after reviewer approval');
  const ws = (await db.doc(`botWorkspaces/${workspaceId}`).get()).data();
  if ((ws.settings && ws.settings.mergeApproval) !== 'always') throw new Error('merge policy is not always');
  try {
    await github.requestMerge(db, { workspaceId, prId: 'missing' });
  } catch (e) {
    if (e.code !== 'NOT_FOUND' && e.code !== 'MERGE_BLOCKED' && e.code !== 'MERGE_DISABLED') throw e;
  }
});

await step('bot update and PR sync cannot skip the review gate', async () => {
  const created = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'No skip', status: 'ready' } });
  const claimed = await botApi.route(db, nori, {
    method: 'POST', path: `/tickets/${created.ticketId}/claim`, body: {},
    headers: { 'idempotency-key': 'claim-noskip' },
  });
  try {
    await botApi.route(db, nori, {
      method: 'POST', path: `/tickets/${created.ticketId}`,
      body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, patch: { status: 'done' } },
      headers: {},
    });
    throw new Error('bot marked done without review');
  } catch (e) {
    if (e.code !== 'REVIEW_REQUIRED') throw e;
  }
  await botApi.route(db, nori, {
    method: 'POST', path: '/submit-for-review',
    body: { leaseId: claimed.leaseId, attempt: claimed.attempt, fencingToken: claimed.fencingToken, reviewerBotId: 'bot_ad', handoff: { done: 'Code', next: 'Review', blockers: '' } },
    headers: { 'idempotency-key': 'submit-noskip' },
  });
  await botApi.route(db, nori, {
    method: 'POST', path: `/tickets/${created.ticketId}/pr`,
    body: { repo: 'Muscle-Crab/clingNote', number: 77, title: 'Review PR', headSha: 'aaa111' }, headers: {},
  });
  await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/review/tests`, body: { summary: 'checked', passed: true }, headers: {} });
  await botApi.route(db, ad, { method: 'POST', path: `/tickets/${created.ticketId}/review/approve`, body: {}, headers: {} });
  const done = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (done.status !== 'done') throw new Error('reviewer approval did not mark done');
  await github.syncPullRequest(db, {
    workspaceId, prId: done.currentPrId, caller: { type: 'human', id: owner.uid },
    snapshot: { headSha: 'bbb222', reviewStatus: 'approved' },
  });
  const after = (await db.doc(`botWorkspaces/${workspaceId}/tickets/${created.ticketId}`).get()).data();
  if (after.reviewApproval) throw new Error('PR head change left approval in place');
  if (after.status === 'done') throw new Error('PR head change left the ticket Done');
});

await step('concurrent submit respects the review limit', async () => {
  await db.doc(`botWorkspaces/${workspaceId}`).set({ reviewWipLimit: 1, reviewCount: 0 }, { merge: true });
  const first = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'WIP A', status: 'ready' } });
  const second = await dispatch(db, owner, { action: 'createTicket', workspaceId, fields: { title: 'WIP B', status: 'ready' } });
  const claimA = await botApi.route(db, nori, { method: 'POST', path: `/tickets/${first.ticketId}/claim`, body: {}, headers: { 'idempotency-key': 'claim-wip-a' } });
  const claimB = await botApi.route(db, ian, { method: 'POST', path: `/tickets/${second.ticketId}/claim`, body: {}, headers: { 'idempotency-key': 'claim-wip-b' } });
  const outcomes = await Promise.allSettled([
    botApi.route(db, nori, {
      method: 'POST', path: '/submit-for-review',
      body: { leaseId: claimA.leaseId, attempt: claimA.attempt, fencingToken: claimA.fencingToken, handoff: { done: 'A', next: 'Review', blockers: '' } },
      headers: { 'idempotency-key': 'submit-wip-a' },
    }),
    botApi.route(db, ian, {
      method: 'POST', path: '/submit-for-review',
      body: { leaseId: claimB.leaseId, attempt: claimB.attempt, fencingToken: claimB.fencingToken, handoff: { done: 'B', next: 'Review', blockers: '' } },
      headers: { 'idempotency-key': 'submit-wip-b' },
    }),
  ]);
  const ok = outcomes.filter((o) => o.status === 'fulfilled');
  const blocked = outcomes.filter((o) => o.status === 'rejected' && o.reason && o.reason.code === 'REVIEW_WIP_LIMIT');
  if (ok.length !== 1 || blocked.length !== 1) {
    throw new Error(`expected one submit and one WIP limit, got ${outcomes.map((o) => o.status === 'fulfilled' ? 'ok' : (o.reason && o.reason.code) || o.reason).join(',')}`);
  }
});

await step('comments and PR link work over MCP', async () => {
  const ticketId = globalThis.__reviewTicket;
  await mcp.callTool(db, nori, 'post_comment', { ticketId, text: 'Ready for another look' });
  const listed = await mcp.callTool(db, ad, 'list_comments', { ticketId });
  if (!listed.messages.some((m) => m.text === 'Ready for another look')) throw new Error('comment missing');
  const linked = await mcp.callTool(db, nori, 'link_pr', { ticketId, repo: 'Muscle-Crab/clingNote', number: 88, headSha: 'ccc333' });
  if (!linked.prId) throw new Error('MCP link_pr failed');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
