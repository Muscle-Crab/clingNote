// Signed wake-up POSTs when a ticket is assigned to a bot.
// HMAC-SHA256 uses a per-bot secret stored only in botWebhookSecrets.
const crypto = require('crypto');
const P = require('./paths');
const { writeAudit } = require('./audit');
const { loadHuman, requireAdmin } = require('./access');
const { newSecret } = require('./tokens');

const RETRY_DELAYS_MS = [0, 250, 1000];
const err = (status, code, message) => Object.assign(new Error(message), { status, code });

const appOrigin = () => String(process.env.TEAM_APP_URL || 'https://clingnote.netlify.app').replace(/\/$/, '');
const claimLink = (ticketId) => `${appOrigin()}/.netlify/functions/team-api?path=/tickets/${encodeURIComponent(ticketId)}/claim`;

function assertWakeUrl(url) {
  let parsed;
  try { parsed = new URL(String(url || '')); } catch (e) {
    throw err(400, 'BAD_REQUEST', 'Wake URL must be an absolute URL');
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local)) return parsed.toString();
  throw err(400, 'BAD_REQUEST', 'Wake URL must be https, or http on localhost');
}

function signBody(secret, body, timestamp) {
  return crypto.createHmac('sha256', String(secret)).update(`${timestamp}.${body}`).digest('hex');
}

async function loadSecret(db, botId, nowMs = Date.now()) {
  const ref = db.doc(`${P.COL.webhookSecrets}/${botId}`);
  const snap = await ref.get();
  if (snap.exists && snap.data().secret) return snap.data().secret;
  const secret = newSecret(32);
  await ref.set({ botId, secret, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) });
  return secret;
}

async function postOnce(url, secret, payload) {
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = signBody(secret, body, timestamp);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-ClingNote-Timestamp': timestamp,
      'X-ClingNote-Signature': `sha256=${signature}`,
    },
    body,
  });
  if (!res.ok) throw new Error(`wake HTTP ${res.status}`);
  return true;
}

async function deliverWithRetry(url, secret, payload) {
  let lastError = null;
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await postOnce(url, secret, payload);
      return { ok: true };
    } catch (e) {
      lastError = e;
    }
  }
  return { ok: false, error: lastError && lastError.message ? lastError.message : 'wake failed' };
}

async function ticketPayload(db, workspaceId, ticketId, extra = {}) {
  if (extra.test) {
    return {
      type: 'test',
      ticketId: 'test',
      title: 'Test wake',
      priority: 'normal',
      claimLink: claimLink('test'),
    };
  }
  const snap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  const ticket = snap.exists ? snap.data() : {};
  return {
    type: 'assigned',
    ticketId,
    title: ticket.title || ticketId,
    priority: ticket.priority || 'normal',
    claimLink: claimLink(ticketId),
  };
}

async function notifyAssignment(db, { workspaceId, botId, ticketId, nowMs = Date.now(), test = false }) {
  if (!botId) return { skipped: true };
  const botSnap = await db.doc(P.member(workspaceId, botId)).get();
  if (!botSnap.exists || botSnap.data().type !== 'bot') return { skipped: true };
  const wakeUrl = botSnap.data().wakeUrl;
  if (!wakeUrl) return { skipped: true, reason: 'no-wake-url' };
  const secret = await loadSecret(db, botId, nowMs);
  const payload = await ticketPayload(db, workspaceId, ticketId, { test });
  const result = await deliverWithRetry(wakeUrl, secret, payload);
  if (!result.ok) {
    await db.doc(`${P.COL.wakeJobs}/${workspaceId}_${botId}_${ticketId || 'test'}_${nowMs}`).set({
      workspaceId, botId, ticketId: ticketId || 'test', wakeUrl, payload,
      status: 'pending', attempts: RETRY_DELAYS_MS.length, lastError: result.error,
      createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
    await writeAudit(db, {
      workspaceId, actorType: 'system', actorId: 'wake', actorName: 'ClingNote',
      action: 'bot.wake_failed', ticketId: test ? null : ticketId,
      detail: { botId, error: result.error, message: `Wake failed for ${botSnap.data().verifiedName || botSnap.data().displayName || botId}` },
      nowMs,
    });
  }
  return result;
}

async function setWakeUrl(db, { workspaceId, uid, name, botId, wakeUrl, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const next = wakeUrl ? assertWakeUrl(wakeUrl) : null;
  await db.doc(P.member(workspaceId, botId)).set({ wakeUrl: next, updatedAt: new Date(nowMs) }, { merge: true });
  if (next) await loadSecret(db, botId, nowMs);
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: 'bot.wake_url', detail: { botId, wakeUrl: next }, nowMs,
  });
  return { botId, wakeUrl: next };
}

async function testWake(db, { workspaceId, uid, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireAdmin(member);
  const result = await notifyAssignment(db, { workspaceId, botId, ticketId: 'test', nowMs, test: true });
  if (result.skipped) throw err(400, 'BAD_REQUEST', 'Set a wake URL first');
  return result;
}

async function retryPending(db, nowMs = Date.now()) {
  const snap = await db.collection(P.COL.wakeJobs).where('status', '==', 'pending').get();
  let retried = 0;
  for (const doc of snap.docs) {
    const row = doc.data();
    const secret = await loadSecret(db, row.botId, nowMs);
    const result = await deliverWithRetry(row.wakeUrl, secret, row.payload || {});
    if (result.ok) {
      await doc.ref.set({ status: 'delivered', updatedAt: new Date(nowMs) }, { merge: true });
    } else {
      await doc.ref.set({
        attempts: (row.attempts || 0) + RETRY_DELAYS_MS.length,
        lastError: result.error, updatedAt: new Date(nowMs),
      }, { merge: true });
      await writeAudit(db, {
        workspaceId: row.workspaceId, actorType: 'system', actorId: 'wake', actorName: 'ClingNote',
        action: 'bot.wake_failed', ticketId: row.ticketId === 'test' ? null : row.ticketId,
        detail: { botId: row.botId, error: result.error, message: `Wake retry failed for ${row.botId}` },
        nowMs,
      });
    }
    retried += 1;
  }
  return { retried };
}

module.exports = {
  RETRY_DELAYS_MS, assertWakeUrl, signBody, claimLink, notifyAssignment,
  setWakeUrl, testWake, retryPending,
};
