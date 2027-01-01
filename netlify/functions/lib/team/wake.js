// Signed wake-up POSTs when a ticket is assigned to a bot.
// HMAC-SHA256 uses a per-bot secret stored only in botWebhookSecrets.
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const P = require('./paths');
const { writeAudit } = require('./audit');
const { loadHuman, requireAdmin } = require('./access');
const { newSecret } = require('./tokens');

const RETRY_DELAYS_MS = [0, 250, 1000];
const MAX_WAKE_ATTEMPTS = 5;
const WAKE_TIMEOUT_MS = 10000;
const err = (status, code, message) => Object.assign(new Error(message), { status, code });

let lookupHost = (hostname) => dns.lookup(hostname, { all: true, verbatim: true });

const appOrigin = () => String(process.env.TEAM_APP_URL || 'https://clingnote.netlify.app').replace(/\/$/, '');
const claimLink = (ticketId) => `${appOrigin()}/.netlify/functions/team-api?path=/tickets/${encodeURIComponent(ticketId)}/claim`;

function setLookup(fn) {
  lookupHost = fn || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inCidr4(ip, base, bits) {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function mappedIpv4(ip) {
  const lower = String(ip || '').toLowerCase();
  const dotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return dotted[1];
  const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex) return '';
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function isBlockedAddress(address) {
  const raw = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = mappedIpv4(raw);
  const ip = mapped || raw;
  if (net.isIP(ip) === 4) {
    return inCidr4(ip, '0.0.0.0', 8)
      || inCidr4(ip, '10.0.0.0', 8)
      || inCidr4(ip, '100.64.0.0', 10)
      || inCidr4(ip, '127.0.0.0', 8)
      || inCidr4(ip, '169.254.0.0', 16)
      || inCidr4(ip, '172.16.0.0', 12)
      || inCidr4(ip, '192.168.0.0', 16)
      || inCidr4(ip, '192.0.0.0', 24)
      || inCidr4(ip, '198.18.0.0', 15)
      || inCidr4(ip, '224.0.0.0', 4)
      || ip === '255.255.255.255';
  }
  if (net.isIP(ip) === 6) {
    if (ip === '::' || ip === '::1') return true;
    const first = ip.split(':')[0];
    const head = parseInt(first || '0', 16);
    if ((head & 0xfe00) === 0xfc00) return true; // fc00::/7, includes fd00::/8
    if ((head & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((head & 0xff00) === 0xff00) return true; // multicast
    return false;
  }
  return true;
}

function hostnameOf(parsed) {
  return String(parsed.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
}

function assertPublicHostname(hostname) {
  if (!hostname) throw err(400, 'BAD_REQUEST', 'Wake URL host is required');
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === 'metadata' || hostname.endsWith('.internal')) {
    throw err(400, 'BAD_REQUEST', 'Wake URL host is not allowed');
  }
  if (net.isIP(hostname) && isBlockedAddress(hostname)) {
    throw err(400, 'BAD_REQUEST', 'Wake URL host is not allowed');
  }
}

async function assertResolvedPublic(hostname) {
  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw err(400, 'BAD_REQUEST', 'Wake URL host is not allowed');
    return;
  }
  let records;
  try {
    records = await lookupHost(hostname);
  } catch (e) {
    throw err(400, 'BAD_REQUEST', 'Wake URL host could not be resolved');
  }
  const list = Array.isArray(records) ? records : [records];
  if (!list.length) throw err(400, 'BAD_REQUEST', 'Wake URL host could not be resolved');
  for (const row of list) {
    const address = typeof row === 'string' ? row : row.address;
    if (isBlockedAddress(address)) throw err(400, 'BAD_REQUEST', 'Wake URL host is not allowed');
  }
}

async function assertWakeUrl(url) {
  let parsed;
  try { parsed = new URL(String(url || '')); } catch (e) {
    throw err(400, 'BAD_REQUEST', 'Wake URL must be an absolute URL');
  }
  if (parsed.protocol !== 'https:') throw err(400, 'BAD_REQUEST', 'Wake URL must be https');
  if (parsed.username || parsed.password) throw err(400, 'BAD_REQUEST', 'Wake URL must not include credentials');
  const hostname = hostnameOf(parsed);
  assertPublicHostname(hostname);
  await assertResolvedPublic(hostname);
  return parsed.toString();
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
  const safeUrl = await assertWakeUrl(url);
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = signBody(secret, body, timestamp);
  const res = await fetch(safeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-ClingNote-Timestamp': timestamp,
      'X-ClingNote-Signature': `sha256=${signature}`,
    },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`wake HTTP ${res.status}`);
  return true;
}

async function deliverWithRetry(url, secret, payload) {
  let lastError = null;
  let attempts = 0;
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    attempts += 1;
    try {
      await postOnce(url, secret, payload);
      return { ok: true, attempts };
    } catch (e) {
      lastError = e;
    }
  }
  return { ok: false, attempts, error: lastError && lastError.message ? lastError.message : 'wake failed' };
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

async function markWakeFailed(db, jobRef, row, error, nowMs, exhausted) {
  await jobRef.set({
    status: exhausted ? 'failed' : 'pending',
    attempts: row.attempts,
    lastError: error,
    updatedAt: new Date(nowMs),
  }, { merge: true });
  await writeAudit(db, {
    workspaceId: row.workspaceId, actorType: 'system', actorId: 'wake', actorName: 'ClingNote',
    action: exhausted ? 'bot.wake_gave_up' : 'bot.wake_failed',
    ticketId: row.ticketId === 'test' ? null : row.ticketId,
    detail: {
      botId: row.botId,
      error,
      attempts: row.attempts,
      message: exhausted
        ? `Wake failed after ${row.attempts} attempts for ${row.botId}`
        : `Wake retry failed for ${row.botId}`,
    },
    nowMs,
  });
}

async function notifyAssignment(db, { workspaceId, botId, ticketId, nowMs = Date.now(), test = false }) {
  if (!botId) return { skipped: true };
  const botSnap = await db.doc(P.member(workspaceId, botId)).get();
  if (!botSnap.exists || botSnap.data().type !== 'bot') return { skipped: true };
  const wakeUrl = botSnap.data().wakeUrl;
  if (!wakeUrl) return { skipped: true, reason: 'no-wake-url' };
  const secret = await loadSecret(db, botId, nowMs);
  const payload = await ticketPayload(db, workspaceId, ticketId, { test });
  let result;
  try {
    await assertWakeUrl(wakeUrl);
    result = await deliverWithRetry(wakeUrl, secret, payload);
  } catch (e) {
    result = { ok: false, attempts: 1, error: e.message || 'wake URL rejected' };
  }
  if (!result.ok) {
    const attempts = result.attempts || RETRY_DELAYS_MS.length;
    const exhausted = attempts >= MAX_WAKE_ATTEMPTS;
    const jobRef = db.doc(`${P.COL.wakeJobs}/${workspaceId}_${botId}_${ticketId || 'test'}_${nowMs}`);
    await jobRef.set({
      workspaceId, botId, ticketId: ticketId || 'test', wakeUrl, payload,
      status: exhausted ? 'failed' : 'pending', attempts, lastError: result.error,
      createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
    await writeAudit(db, {
      workspaceId, actorType: 'system', actorId: 'wake', actorName: 'ClingNote',
      action: exhausted ? 'bot.wake_gave_up' : 'bot.wake_failed',
      ticketId: test ? null : ticketId,
      detail: {
        botId, error: result.error, attempts,
        message: exhausted
          ? `Wake failed after ${attempts} attempts for ${botSnap.data().verifiedName || botSnap.data().displayName || botId}`
          : `Wake failed for ${botSnap.data().verifiedName || botSnap.data().displayName || botId}`,
      },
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
  const next = wakeUrl ? await assertWakeUrl(wakeUrl) : null;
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
  let failed = 0;
  for (const doc of snap.docs) {
    const row = doc.data();
    const attempts = Number(row.attempts || 0);
    if (attempts >= MAX_WAKE_ATTEMPTS) {
      await markWakeFailed(db, doc.ref, { ...row, attempts }, row.lastError || 'wake retries exhausted', nowMs, true);
      failed += 1;
      continue;
    }
    const secret = await loadSecret(db, row.botId, nowMs);
    let result;
    try {
      await postOnce(row.wakeUrl, secret, row.payload || {});
      result = { ok: true };
    } catch (e) {
      result = { ok: false, error: e && e.message ? e.message : 'wake failed' };
    }
    const nextAttempts = attempts + 1;
    if (result.ok) {
      await doc.ref.set({ status: 'delivered', attempts: nextAttempts, updatedAt: new Date(nowMs) }, { merge: true });
    } else {
      const exhausted = nextAttempts >= MAX_WAKE_ATTEMPTS;
      await markWakeFailed(db, doc.ref, { ...row, attempts: nextAttempts }, result.error, nowMs, exhausted);
      if (exhausted) failed += 1;
    }
    retried += 1;
  }
  return { retried, failed };
}

module.exports = {
  RETRY_DELAYS_MS, MAX_WAKE_ATTEMPTS, WAKE_TIMEOUT_MS,
  assertWakeUrl, isBlockedAddress, setLookup, signBody, claimLink, notifyAssignment,
  setWakeUrl, testWake, retryPending,
};
