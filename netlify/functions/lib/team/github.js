// Link Team tickets to real GitHub PRs. Tokens stay server-only and are never returned.
const P = require('./paths');
const { DEFAULTS } = require('./defaults');
const { writeAudit } = require('./audit');
const { loadHuman, requireAdmin, requireWrite } = require('./access');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

const RISKY_PATH = [
  [/firestore\.rules|storage\.rules|firestore\.indexes/, 'securityRules'],
  [/migrate|migration/i, 'migrations'],
  [/auth|login|password/i, 'auth'],
  [/stripe|payment|iap|revenuecat/i, 'payments'],
  [/netlify\.toml|firebase\.json|\.github\/workflows/, 'deployConfig'],
  [/delete|deletion/i, 'deletions'],
];

function classifyRisk({ files = [], additions = 0, deletions = 0, policy = DEFAULTS.riskyMerge } = {}) {
  const reasons = [];
  const names = files.map((f) => (typeof f === 'string' ? f : f.filename || f.path || ''));
  if (!names.length && policy.unknownRequiresHuman) reasons.push('unknown-diff');
  names.forEach((name) => {
    RISKY_PATH.forEach(([re, key]) => { if (policy[key] && re.test(name) && !reasons.includes(key)) reasons.push(key); });
  });
  const lines = Number(additions || 0) + Number(deletions || 0);
  if (lines > (policy.maxChangedLines || 400)) reasons.push('large-diff');
  if (names.length > (policy.maxChangedFiles || 20)) reasons.push('many-files');
  return { risky: reasons.length > 0, reasons };
}

async function saveBotGithubToken(db, { workspaceId, uid, botId, token, repos, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  if (!token || String(token).length < 8) throw err(400, 'BAD_REQUEST', 'GitHub token required');
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const allowed = Array.isArray(repos) && repos.length ? repos : (bot.data().githubRepos || []);
  await db.doc(P.githubToken(botId)).set({
    workspaceId, botId, token: String(token), repos: allowed, updatedAt: new Date(nowMs), updatedBy: uid,
  });
  await db.doc(P.member(workspaceId, botId)).set({ githubRepos: allowed, githubTokenSet: true }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: member.displayName, action: 'bot.github_token', detail: { botId, repos: allowed }, nowMs });
  return { ok: true, repos: allowed, tokenSet: true };
}

async function linkPullRequest(db, { workspaceId, actor, ticketId, pr, nowMs = Date.now() }) {
  const prId = `${pr.repo.replace('/', '_')}#${pr.number}`;
  const record = {
    ticketId, repo: pr.repo, number: Number(pr.number), url: pr.url || `https://github.com/${pr.repo}/pull/${pr.number}`,
    title: pr.title || '', state: pr.state || 'open', reviewStatus: pr.reviewStatus || 'pending',
    merged: !!pr.merged, risky: !!pr.risky, riskReasons: pr.riskReasons || [],
    mergeApprovedBy: null, updatedAt: new Date(nowMs), createdAt: new Date(nowMs),
  };
  await db.doc(P.pr(workspaceId, prId)).set(record, { merge: true });
  await db.doc(P.ticket(workspaceId, ticketId)).set({ currentPrId: prId, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: actor.type, actorId: actor.id, actorName: actor.name,
    action: 'pr.link', ticketId, detail: { prId, url: record.url }, nowMs,
  });
  return { prId, ...record };
}

async function syncPullRequest(db, { workspaceId, prId, snapshot, nowMs = Date.now() }) {
  const ref = db.doc(P.pr(workspaceId, prId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  const risk = classifyRisk(snapshot || {});
  const next = {
    state: snapshot.state || snap.data().state,
    reviewStatus: snapshot.reviewStatus || snap.data().reviewStatus,
    merged: !!snapshot.merged,
    risky: risk.risky,
    riskReasons: risk.reasons,
    updatedAt: new Date(nowMs),
  };
  await ref.set(next, { merge: true });
  if (next.merged && snap.data().ticketId) {
    await db.doc(P.ticket(workspaceId, snap.data().ticketId)).set({ status: 'done', updatedAt: new Date(nowMs) }, { merge: true });
  }
  return { prId, ...snap.data(), ...next };
}

async function approveMerge(db, { workspaceId, uid, name, prId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const ref = db.doc(P.pr(workspaceId, prId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  await ref.set({ mergeApprovedBy: uid, mergeApprovedAt: new Date(nowMs), updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'pr.merge_ok', detail: { prId }, nowMs });
  return { ok: true, merged: false, reason: 'Merge stays on GitHub until Dalton asks for it' };
}

function canMerge(pr, policy = 'risky-only') {
  if (!pr) return { ok: false, reason: 'missing-pr' };
  if (pr.merged) return { ok: false, reason: 'already-merged' };
  if (policy === 'always' && !pr.mergeApprovedBy) return { ok: false, reason: 'owner-ok-required' };
  if ((policy === 'risky-only' && pr.risky) && !pr.mergeApprovedBy) return { ok: false, reason: 'risky-merge-needs-owner' };
  return { ok: true };
}

async function requestMerge(db, { workspaceId, prId }) {
  const snap = await db.doc(P.pr(workspaceId, prId)).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const policy = (ws.exists && ws.data().settings && ws.data().settings.mergeApproval) || 'risky-only';
  const gate = canMerge(snap.data(), policy);
  if (!gate.ok) throw err(409, 'MERGE_BLOCKED', gate.reason);
  if (process.env.TEAM_ALLOW_MERGE !== '1') {
    return { merged: false, allowed: true, reason: 'TEAM_ALLOW_MERGE is off; GitHub merge was not called' };
  }
  throw err(403, 'MERGE_DISABLED', 'This run never merges pull requests');
}

module.exports = { classifyRisk, saveBotGithubToken, linkPullRequest, syncPullRequest, approveMerge, canMerge, requestMerge };
