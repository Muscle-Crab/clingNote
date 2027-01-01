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
  if (!/^[\w.-]+\/[\w.-]+$/.test(String(repo || ''))) throw err(400, 'BAD_PR', 'repo must look like owner/name');
  const ws = await db.doc(P.workspace(workspaceId)).get();
  if (!ws.exists) throw err(404, 'NOT_FOUND', 'Workspace not found');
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
    headSha: pr.headSha || pr.sha || null,
    merged: false, risky: !!pr.risky, riskReasons: pr.riskReasons || [],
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
  await db.doc(P.ticket(workspaceId, ticketId)).set({ currentPrId: prId, updatedAt: new Date(nowMs) }, { merge: true });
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
    headSha: (verified && verified.head && verified.head.sha) || (snapshot && (snapshot.headSha || snapshot.sha)) || current.headSha || null,
    liveHeadSha: (verified && verified.head && verified.head.sha) || current.liveHeadSha || null,
    ciStatus: (snapshot && snapshot.ciStatus) || current.ciStatus || null,
    previewStatus: (snapshot && snapshot.previewStatus) || current.previewStatus || null,
    risky: risk.risky,
    riskReasons: risk.reasons,
    updatedAt: new Date(nowMs),
  };
  await ref.set(next, { merge: true });
  if (current.ticketId && next.headSha) {
    const review = require('./review');
    await review.invalidateIfShaChanged(db, { workspaceId, ticketId: current.ticketId, headSha: next.headSha, nowMs });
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

function ownerMergeApprovalOn(policy) {
  return policy === true || policy === 'always' || policy === 'on' || policy === 'required';
}

function reviewApprovalOf(ticket, pr) {
  if (!ticket || ticket.status !== 'done' || !ticket.reviewApprovedBy) {
    return { ok: false, reason: 'review-approval-required' };
  }
  if (ticket.submittedByBotId && ticket.reviewApprovedBy === ticket.submittedByBotId) {
    return { ok: false, reason: 'review-approval-required' };
  }
  if (ticket.reviewerBotId && ticket.reviewApprovedBy !== ticket.reviewerBotId) {
    return { ok: false, reason: 'review-approval-required' };
  }
  if ((ticket.reviewApprovedRound || 0) !== (ticket.reviewRound || 0)) {
    return { ok: false, reason: 'review-approval-required' };
  }
  if (pr && pr.headSha && ticket.reviewApprovedSha && ticket.reviewApprovedSha !== pr.headSha) {
    return { ok: false, reason: 'stale-review-approval' };
  }
  if (pr && ticket.currentPrId && pr.headSha && !ticket.reviewApprovedSha) {
    return { ok: false, reason: 'review-approval-required' };
  }
  return { ok: true };
}

function canMerge(pr, policy = false, review = null) {
  if (!pr) return { ok: false, reason: 'missing-pr' };
  if (pr.merged) return { ok: false, reason: 'already-merged' };
  if (!review || !review.ok) return { ok: false, reason: (review && review.reason) || 'review-approval-required' };
  if (ownerMergeApprovalOn(policy) && !pr.mergeApprovedBy) return { ok: false, reason: 'owner-ok-required' };
  if (policy === 'risky-only' && pr.risky && !pr.mergeApprovedBy) return { ok: false, reason: 'risky-merge-needs-owner' };
  return { ok: true };
}

async function requestMerge(db, { workspaceId, prId, botId = null }) {
  if (botId) {
    const pause = require('./pause');
    await pause.assertNotPaused(db, workspaceId, botId);
  } else {
    const ws = await db.doc(P.workspace(workspaceId)).get();
    if (ws.exists && ws.data().paused) throw err(409, 'PAUSED', 'Work is paused (workspace)');
  }
  const snap = await db.doc(P.pr(workspaceId, prId)).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  const pr = { id: snap.id, ...snap.data() };
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const settings = { ...DEFAULTS, ...((ws.exists && ws.data().settings) || {}) };
  let review = { ok: false, reason: 'review-approval-required' };
  if (pr.ticketId) {
    const ticketSnap = await db.doc(P.ticket(workspaceId, pr.ticketId)).get();
    review = reviewApprovalOf(ticketSnap.exists ? ticketSnap.data() : null, pr);
  }
  const gate = canMerge(pr, settings.mergeApproval, review);
  if (!gate.ok) throw err(409, 'MERGE_BLOCKED', gate.reason);
  const live = pr.liveHeadSha || pr.headSha || null;
  if (pr.ticketId) {
    const ticketSnap = await db.doc(P.ticket(workspaceId, pr.ticketId)).get();
    const ticket = ticketSnap.exists ? ticketSnap.data() : {};
    if (ticket.reviewApprovedSha && live && ticket.reviewApprovedSha !== live) {
      throw err(409, 'MERGE_BLOCKED', 'stale-review-approval');
    }
  }
  const preview = pr.previewStatus || pr.ciStatus || null;
  if (preview && preview !== 'success' && preview !== 'ready') throw err(409, 'MERGE_BLOCKED', 'ci-not-green');
  const projectId = 'cn';
  const lockRef = db.doc(P.project(workspaceId, projectId));
  const lockSnap = await lockRef.get();
  const lockUntil = lockSnap.exists && lockSnap.data().mergeLockUntil
    ? (lockSnap.data().mergeLockUntil.toMillis ? lockSnap.data().mergeLockUntil.toMillis() : new Date(lockSnap.data().mergeLockUntil).getTime())
    : 0;
  if (lockUntil > Date.now() && lockSnap.data().mergeLockPrId !== prId) {
    throw err(409, 'MERGE_LOCKED', 'Another merge holds this project lock');
  }
  await lockRef.set({ mergeLockPrId: prId, mergeLockUntil: new Date(Date.now() + 10 * 60 * 1000) }, { merge: true });
  if (process.env.TEAM_ALLOW_MERGE !== '1') {
    return { merged: false, allowed: true, reason: 'TEAM_ALLOW_MERGE is off; GitHub merge was not called' };
  }
  throw err(403, 'MERGE_DISABLED', 'This run never merges pull requests');
}

async function recordMerge(db, { workspaceId, prId, sha, botId = null, nowMs = Date.now() }) {
  const snap = await db.doc(P.pr(workspaceId, prId)).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'PR link not found');
  const pr = { id: snap.id, ...snap.data() };
  if (!sha) throw err(400, 'BAD_REQUEST', 'Merged commit SHA required');
  if (botId) await assertPrTicketAccess(db, workspaceId, pr, { type: 'bot', id: botId });
  const ws = await db.doc(P.workspace(workspaceId)).get();
  const settings = { ...DEFAULTS, ...((ws.exists && ws.data().settings) || {}) };
  let ticket = null;
  let review = { ok: false, reason: 'review-approval-required' };
  if (pr.ticketId) {
    const ticketSnap = await db.doc(P.ticket(workspaceId, pr.ticketId)).get();
    ticket = ticketSnap.exists ? ticketSnap.data() : null;
    review = reviewApprovalOf(ticket, pr);
  }
  const gate = canMerge(pr, settings.mergeApproval, review);
  if (!gate.ok) throw err(409, 'MERGE_BLOCKED', gate.reason);
  const live = pr.liveHeadSha || pr.headSha || null;
  const approved = ticket && ticket.reviewApprovedSha;
  if (!approved || sha !== approved || (live && sha !== live)) {
    throw err(409, 'MERGE_BLOCKED', 'merged SHA must match the approved live head');
  }
  await db.doc(P.pr(workspaceId, prId)).set({
    merged: true, mergedSha: sha, mergedAt: new Date(nowMs), updatedAt: new Date(nowMs),
  }, { merge: true });
  if (pr.ticketId) {
    await db.doc(P.ticket(workspaceId, pr.ticketId)).set({
      mergedSha: sha, mergedAt: new Date(nowMs), updatedAt: new Date(nowMs),
    }, { merge: true });
  }
  await db.doc(P.project(workspaceId, 'cn')).set({ mergeLockPrId: null, mergeLockUntil: null }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: botId ? 'bot' : 'system', actorId: botId || 'merge',
    action: 'pr.merge_recorded', ticketId: pr.ticketId || null, detail: { prId, sha }, nowMs,
  });
  return { ok: true, merged: true, sha, recordedSeparately: true };
}

module.exports = {
  classifyRisk, saveBotGithubToken, linkPullRequest, syncPullRequest, approveMerge, canMerge, requestMerge, recordMerge, assertPrTicketAccess,
  ownerMergeApprovalOn, reviewApprovalOf,
  canonicalPrUrl, safeGithubPrUrl, encryptToken, decryptToken,
};
