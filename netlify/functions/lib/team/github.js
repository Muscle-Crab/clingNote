// Link Team tickets to real GitHub PRs. Tokens stay server-only, encrypted, and are never returned.
const crypto = require('crypto');
const P = require('./paths');
const { DEFAULTS } = require('./defaults');
const { writeAudit } = require('./audit');
const { loadHuman, requireAdmin, requireWrite, loadAccessibleTicket } = require('./access');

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

function tokenKey() {
  const raw = process.env.TEAM_GITHUB_TOKEN_KEY;
  if (!raw) throw err(500, 'TOKEN_KEY_MISSING', 'TEAM_GITHUB_TOKEN_KEY is not set');
  return crypto.createHash('sha256').update(String(raw)).digest();
}

function encryptToken(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return { alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}

function decryptToken(record) {
  if (!record || !record.ciphertext || record.token) throw err(500, 'TOKEN_UNREADABLE', 'Stored GitHub token is not encrypted');
  const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(record.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(record.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

function canonicalPrUrl(repo, number) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repo || ''))) throw err(400, 'BAD_PR', 'repo must look like owner/name');
  const n = Number(number);
  if (!Number.isInteger(n) || n < 1) throw err(400, 'BAD_PR', 'PR number required');
  return `https://github.com/${repo}/pull/${n}`;
}

function safeGithubPrUrl(url, repo, number) {
  const expected = canonicalPrUrl(repo, number);
  if (url && String(url) !== expected) throw err(400, 'BAD_PR_URL', 'PR url must be the GitHub pull URL');
  return expected;
}

async function allowedRepo(db, workspaceId, repo) {
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const pilot = ws.exists && ws.data().pilot && ws.data().pilot.repository;
  if (pilot && repo !== pilot) throw err(403, 'REPO_DENIED', 'PR repo is not the workspace pilot repo');
  return repo;
}

async function saveBotGithubToken(db, { workspaceId, uid, botId, token, repos, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  if (!token || String(token).length < 8) throw err(400, 'BAD_REQUEST', 'GitHub token required');
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const allowed = Array.isArray(repos) && repos.length ? repos : (bot.data().githubRepos || []);
  await db.doc(P.githubToken(botId)).set({
    workspaceId, botId, ...encryptToken(token), repos: allowed, updatedAt: new Date(nowMs), updatedBy: uid,
  });
  await db.doc(P.member(workspaceId, botId)).set({ githubRepos: allowed, githubTokenSet: true }, { merge: true });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: member.displayName, action: 'bot.github_token', detail: { botId, repos: allowed }, nowMs });
  return { ok: true, repos: allowed, tokenSet: true };
}

async function assertPrTicketAccess(db, workspaceId, pr, caller) {
  if (!pr || !pr.ticketId) return;
  await loadAccessibleTicket(db, workspaceId, pr.ticketId, caller);
}

async function linkPullRequest(db, { workspaceId, actor, ticketId, pr, nowMs = Date.now() }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, actor);
  await allowedRepo(db, workspaceId, pr.repo);
  const url = safeGithubPrUrl(pr.url, pr.repo, pr.number);
  const prId = `${String(pr.repo).replace('/', '_')}#${pr.number}`;
  const existing = await db.doc(P.pr(workspaceId, prId)).get();
  if (existing.exists) await assertPrTicketAccess(db, workspaceId, existing.data(), actor);
  const previousTicketId = existing.exists ? existing.data().ticketId : null;
  const record = {
    ticketId, repo: pr.repo, number: Number(pr.number), url,
    title: pr.title || '', state: pr.state || 'open', reviewStatus: pr.reviewStatus || 'pending',
    merged: false, risky: !!pr.risky, riskReasons: pr.riskReasons || [],
    headSha: pr.headSha || pr.sha || null,
    mergeApprovedBy: null, updatedAt: new Date(nowMs), createdAt: new Date(nowMs),
  };
  await db.doc(P.pr(workspaceId, prId)).set(record, { merge: true });
  if (previousTicketId && previousTicketId !== ticketId) {
    const previousRef = db.doc(P.ticket(workspaceId, previousTicketId));
    const previousSnap = await previousRef.get();
    if (previousSnap.exists && previousSnap.data().currentPrId === prId) {
      await previousRef.set({ currentPrId: null, updatedAt: new Date(nowMs) }, { merge: true });
    }
  }
  const ticketPatch = { currentPrId: prId, updatedAt: new Date(nowMs) };
  const ticketSnap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  if (ticketSnap.exists && ticketSnap.data().reviewApproval) {
    const approvedSha = ticketSnap.data().reviewApproval.prHeadSha || null;
    const nextSha = record.headSha || null;
    if (approvedSha !== nextSha) {
      ticketPatch.reviewApproval = null;
      if (ticketSnap.data().status === 'done') ticketPatch.status = 'in_review';
    }
  }
  await db.doc(P.ticket(workspaceId, ticketId)).set(ticketPatch, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: actor.type, actorId: actor.id, actorName: actor.name,
    action: 'pr.link', ticketId, detail: { prId, url: record.url }, nowMs,
  });
  return { prId, ...record };
}

async function fetchGithubPr(repo, number, token, fetchImpl = fetch) {
  const r = await fetchImpl(`https://api.github.com/repos/${repo}/pulls/${number}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'clingnote-team' },
  });
  if (!r.ok) throw err(502, 'GITHUB_PR_LOOKUP', 'Could not verify pull request on GitHub');
  return r.json();
}

async function syncPullRequest(db, { workspaceId, prId, snapshot, botId = null, caller = null, fetchImpl = fetch, nowMs = Date.now() }) {
  const ref = db.doc(P.pr(workspaceId, prId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  const current = snap.data();
  await assertPrTicketAccess(db, workspaceId, current, caller || (botId ? { type: 'bot', id: botId } : null));
  let verified = null;
  if (botId) {
    const tokSnap = await db.doc(P.githubToken(botId)).get();
    if (tokSnap.exists) {
      verified = await fetchGithubPr(current.repo, current.number, decryptToken(tokSnap.data()), fetchImpl);
    }
  }
  const risk = classifyRisk(verified ? {
    files: snapshot && snapshot.files, additions: verified.additions, deletions: verified.deletions,
  } : (snapshot || {}));
  const next = {
    // Bot snapshots are untrusted. PR state changes only after GitHub itself was checked.
    state: verified ? (verified.state || current.state) : current.state,
    reviewStatus: (snapshot && snapshot.reviewStatus) || current.reviewStatus,
    merged: verified ? !!verified.merged : !!current.merged,
    risky: risk.risky,
    riskReasons: risk.reasons,
    headSha: verified ? (verified.head && verified.head.sha) || current.headSha || null : ((snapshot && snapshot.headSha) || current.headSha || null),
    updatedAt: new Date(nowMs),
  };
  await ref.set(next, { merge: true });
  if (current.ticketId && next.headSha && current.headSha && next.headSha !== current.headSha) {
    const ticketRef = db.doc(P.ticket(workspaceId, current.ticketId));
    const ticketSnap = await ticketRef.get();
    if (ticketSnap.exists && ticketSnap.data().reviewApproval) {
      const patch = { reviewApproval: null, updatedAt: new Date(nowMs), version: (ticketSnap.data().version || 1) + 1 };
      if (ticketSnap.data().status === 'done') patch.status = 'in_review';
      await ticketRef.set(patch, { merge: true });
    }
  }
  return { prId, ...current, ...next };
}

async function approveMerge(db, { workspaceId, uid, name, prId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const ref = db.doc(P.pr(workspaceId, prId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  await assertPrTicketAccess(db, workspaceId, snap.data(), { type: 'human', id: uid });
  await ref.set({ mergeApprovedBy: uid, mergeApprovedAt: new Date(nowMs), updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'pr.merge_ok', ticketId: snap.data().ticketId || null, detail: { prId }, nowMs,
  });
  return { ok: true, merged: false, reason: 'Merge stays on GitHub until Dalton asks for it' };
}

function canMerge(pr, policy = 'always') {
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
  const policy = (ws.exists && ws.data().settings && ws.data().settings.mergeApproval) || 'always';
  const gate = canMerge(snap.data(), policy);
  if (!gate.ok) throw err(409, 'MERGE_BLOCKED', gate.reason);
  if (process.env.TEAM_ALLOW_MERGE !== '1') {
    return { merged: false, allowed: true, reason: 'TEAM_ALLOW_MERGE is off; GitHub merge was not called' };
  }
  throw err(403, 'MERGE_DISABLED', 'This run never merges pull requests');
}

module.exports = {
  classifyRisk, saveBotGithubToken, linkPullRequest, syncPullRequest, approveMerge, canMerge, requestMerge, assertPrTicketAccess,
  canonicalPrUrl, safeGithubPrUrl, encryptToken, decryptToken,
};
