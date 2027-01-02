// Signed wake-up POSTs when a ticket is assigned to a bot.
// HMAC-SHA256 uses a per-bot secret stored only in botWebhookSecrets.
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { Agent } = require('undici');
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

function ipv4FromHextets(hi, lo) {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

function expandIpv6(ip) {
  let raw = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zone = raw.indexOf('%');
  if (zone >= 0) raw = raw.slice(0, zone);
  const dotted = raw.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (net.isIP(dotted[2]) !== 4) return null;
    const n = ipv4ToInt(dotted[2]);
    raw = `${dotted[1]}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = raw.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (head.some((part) => part === '') || tail.some((part) => part === '')) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const parts = halves.length === 2 ? [...head, ...Array(missing).fill('0'), ...tail] : head;
  if (parts.length !== 8) return null;
  const hextets = parts.map((part) => parseInt(part, 16));
  if (hextets.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return hextets;
}

function embeddedIpv4(hextets) {
  const zero = (from, to) => hextets.slice(from, to).every((n) => n === 0);
  // NAT64 64:ff9b::/96
  if (hextets[0] === 0x64 && hextets[1] === 0xff9b && zero(2, 6)) return ipv4FromHextets(hextets[6], hextets[7]);
  // IPv4-mapped ::ffff:0:0/96, including expanded 0:0:0:0:0:ffff:7f00:1
  if (zero(0, 5) && hextets[5] === 0xffff) return ipv4FromHextets(hextets[6], hextets[7]);
  // IPv4-translated ::ffff:0:0:0/96
  if (zero(0, 4) && hextets[4] === 0xffff && hextets[5] === 0) return ipv4FromHextets(hextets[6], hextets[7]);
  // IPv4-compatible ::/96, excluding :: and ::1
  if (zero(0, 6) && !(hextets[6] === 0 && (hextets[7] === 0 || hextets[7] === 1))) {
    return ipv4FromHextets(hextets[6], hextets[7]);
  }
  return '';
}

function isBlockedIpv4(ip) {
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
    || inCidr4(ip, '240.0.0.0', 4);
}

function isBlockedAddress(address) {
  const raw = String(address || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(raw) === 4) return isBlockedIpv4(raw);
  const hextets = expandIpv6(raw);
  if (!hextets) return true;
  const embedded = embeddedIpv4(hextets);
  if (embedded) return isBlockedIpv4(embedded);
  if (hextets.every((n, i) => n === 0 || (i === 7 && n === 1))) return true; // :: and ::1
  if ((hextets[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((hextets[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((hextets[0] & 0xffc0) === 0xfec0) return true; // fec0::/10
  if (hextets[0] === 0x100 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0) return true; // 100::/64
  if (hextets[0] === 0x64 && hextets[1] === 0xff9b && hextets[2] === 1) return true; // 64:ff9b:1::/48
  if ((hextets[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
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

async function resolvePublicAddresses(hostname) {
  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw err(400, 'BAD_REQUEST', 'Wake URL host is not allowed');
    return [{ address: hostname, family: net.isIP(hostname) }];
  }
  let records;
  try {
    records = await lookupHost(hostname);
  } catch (e) {
    throw err(400, 'BAD_REQUEST', 'Wake URL host could not be resolved');
  }
  const list = Array.isArray(records) ? records : [records];
  if (!list.length) throw err(400, 'BAD_REQUEST', 'Wake URL host could not be resolved');
  const out = [];
  for (const row of list) {
    const address = typeof row === 'string' ? row : row.address;
    if (isBlockedAddress(address)) throw err(400, 'BAD_REQUEST', 'Wake URL host is not allowed');
    out.push({ address, family: net.isIP(address) || (row && row.family) || 4 });
  }
  return out;
}

async function assertWakeUrl(url) {
  const pinned = await resolvePinnedWake(url);
  return pinned.url;
}

async function resolvePinnedWake(url) {
  let parsed;
  try { parsed = new URL(String(url || '')); } catch (e) {
    throw err(400, 'BAD_REQUEST', 'Wake URL must be an absolute URL');
  }
  if (parsed.protocol !== 'https:') throw err(400, 'BAD_REQUEST', 'Wake URL must be https');
  if (parsed.username || parsed.password) throw err(400, 'BAD_REQUEST', 'Wake URL must not include credentials');
  const hostname = hostnameOf(parsed);
  assertPublicHostname(hostname);
  const addresses = await resolvePublicAddresses(hostname);
  return { url: parsed.toString(), hostname, address: addresses[0].address, family: addresses[0].family };
}

function pinnedLookup(address, family) {
  return (_host, opts, callback) => {
    // Node 24 calls lookup(host, { hints, all: true }, cb) and expects address records.
    if (typeof opts === 'function') return opts(null, address, family);
    if (opts && opts.all) return callback(null, [{ address, family }]);
    return callback(null, address, family);
  };
}

function pinnedDispatcher(hostname, address, family) {
  return new Agent({
    connect: {
      servername: hostname,
      lookup: pinnedLookup(address, family),
    },
  });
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
  const pinned = await resolvePinnedWake(url);
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = signBody(secret, body, timestamp);
  const dispatcher = pinnedDispatcher(pinned.hostname, pinned.address, pinned.family);
  try {
    const res = await fetch(pinned.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ClingNote-Timestamp': timestamp,
        'X-ClingNote-Signature': `sha256=${signature}`,
      },
      body,
      redirect: 'error',
      dispatcher,
      signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`wake HTTP ${res.status}`);
    return true;
  } finally {
    await dispatcher.close();
  }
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
      event: 'ticket.test',
      ticketId: 'test',
      title: 'Test wake',
      priority: 'normal',
      claimLink: claimLink('test'),
      boardUrl: `${appOrigin()}/team`,
    };
  }
  const snap = await db.doc(P.ticket(workspaceId, ticketId)).get();
  const ticket = snap.exists ? snap.data() : {};
  const event = extra.event || 'ticket.assigned';
  return {
    type: event === 'ticket.unassigned' ? 'unassigned' : 'assigned',
    event,
    ticketId,
    key: ticket.key || null,
    title: ticket.title || ticketId,
    status: ticket.status || null,
    repo: ticket.repo || null,
    branch: ticket.branch || (ticket.attempt && ticket.attempt.branch) || ticket.previousBranch || null,
    assignedBotId: extra.assignedBotId !== undefined ? extra.assignedBotId : (ticket.assigneeBotId || null),
    previousBotId: extra.previousBotId || null,
    boardUrl: `${appOrigin()}/team`,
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

async function notifyInbox(db, { workspaceId, botId, event, nowMs = Date.now() }) {
  if (!botId || !event) return { skipped: true };
  try {
    const pause = require('./pause');
    const state = await pause.pauseState(db, workspaceId, botId);
    if (state.paused) return { skipped: true, reason: 'paused' };
  } catch (e) { /* pause check stays best-effort before wake */ }
  const botSnap = await db.doc(P.member(workspaceId, botId)).get();
  if (!botSnap.exists || botSnap.data().type !== 'bot') return { skipped: true };
  const wakeUrl = botSnap.data().wakeUrl;
  if (!wakeUrl) return { skipped: true, reason: 'no-wake-url' };
  const secret = await loadSecret(db, botId, nowMs);
  let title = event.title;
  let priority = (event.payload && event.payload.priority) || 'normal';
  if (event.ticketId) {
    const ticketSnap = await db.doc(P.ticket(workspaceId, event.ticketId)).get();
    if (ticketSnap.exists) {
      title = ticketSnap.data().title || title;
      priority = ticketSnap.data().priority || priority;
    }
  }
  const assigned = event.type === 'work.assigned' || event.type === 'ticket.assigned';
  const unassigned = event.type === 'work.unassigned' || event.type === 'ticket.unassigned';
  const rich = (assigned || unassigned) && event.ticketId
    ? await ticketPayload(db, workspaceId, event.ticketId, {
      event: unassigned ? 'ticket.unassigned' : 'ticket.assigned',
      assignedBotId: unassigned ? null : botId,
      previousBotId: (event.payload && event.payload.previousBotId) || null,
    })
    : null;
  const payload = {
    ...(rich || {}),
    type: rich ? rich.type : event.type,
    event: rich ? rich.event : event.type,
    eventId: event.eventId,
    ticketId: event.ticketId || null,
    title: (rich && rich.title) || title,
    priority: (rich && rich.priority) || priority,
    claimLink: event.ticketId ? claimLink(event.ticketId) : null,
  };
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
    const jobRef = db.doc(`${P.COL.wakeJobs}/${workspaceId}_${botId}_${event.eventId}`);
    await jobRef.set({
      workspaceId, botId, ticketId: event.ticketId || event.eventId, wakeUrl, payload,
      status: exhausted ? 'failed' : 'pending', attempts, lastError: result.error,
      createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
  }
  return result;
}

async function getWakeSecret(db, { workspaceId, uid, botId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (!member || member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can read a wake signing secret');
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const secret = await loadSecret(db, botId, nowMs);
  return { botId, secret };
}

async function pausedWake(db, workspaceId, botId) {
  const pause = require('./pause');
  const state = await pause.pauseState(db, workspaceId, botId);
  return state.paused ? { skipped: true, reason: 'paused' } : null;
}

async function notifyMention(db, { workspaceId, botId, ticketId, nowMs = Date.now(), reason = 'mention' }) {
  if (!botId) return { skipped: true };
  const held = await pausedWake(db, workspaceId, botId);
  if (held) return held;
  const botSnap = await db.doc(P.member(workspaceId, botId)).get();
  if (!botSnap.exists || botSnap.data().type !== 'bot') return { skipped: true };
  const wakeUrl = botSnap.data().wakeUrl;
  if (!wakeUrl) return { skipped: true, reason: 'no-wake-url' };
  const secret = await loadSecret(db, botId, nowMs);
  const base = await ticketPayload(db, workspaceId, ticketId);
  const payload = { ...base, type: reason === 'handoff' ? 'handoff' : reason === 'help' ? 'help' : 'mention' };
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
    const jobRef = db.doc(`${P.COL.wakeJobs}/${workspaceId}_${botId}_${ticketId || 'mention'}_${nowMs}`);
    await jobRef.set({
      workspaceId, botId, ticketId: ticketId || 'mention', wakeUrl, payload,
      status: exhausted ? 'failed' : 'pending', attempts, lastError: result.error,
      createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
  }
  return result;
}

async function notifyAssignment(db, { workspaceId, botId, ticketId, nowMs = Date.now(), test = false }) {
  if (!botId) return { skipped: true };
  const held = await pausedWake(db, workspaceId, botId);
  if (held) return held;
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

async function botSetWakeUrl(db, { workspaceId, botId, wakeUrl, nowMs = Date.now() }) {
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  if (!bot.exists || bot.data().type !== 'bot') throw err(404, 'BOT_NOT_FOUND', 'Bot not found');
  const next = wakeUrl ? await assertWakeUrl(wakeUrl) : null;
  if (!next) throw err(400, 'BAD_REQUEST', 'Wake URL required');
  await db.doc(P.member(workspaceId, botId)).set({ wakeUrl: next, updatedAt: new Date(nowMs) }, { merge: true });
  const secretRef = db.doc(`${P.COL.webhookSecrets}/${botId}`);
  const before = await secretRef.get();
  const secret = await loadSecret(db, botId, nowMs);
  const alreadyShown = before.exists && before.data().deliveredToBot;
  if (!alreadyShown) await secretRef.set({ deliveredToBot: true, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'bot', actorId: botId, actorName: bot.data().displayName || botId,
    action: 'bot.wake_url', detail: { botId, wakeUrl: next }, nowMs,
  });
  return alreadyShown ? { botId, wakeUrl: next, secret: null } : { botId, wakeUrl: next, secret };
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
    const held = await pausedWake(db, row.workspaceId, row.botId);
    if (held) continue;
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
  assertWakeUrl, isBlockedAddress, setLookup, signBody, claimLink, notifyAssignment, notifyMention, notifyInbox, resolvePinnedWake, pinnedLookup,
  setWakeUrl, botSetWakeUrl, testWake, retryPending, getWakeSecret, loadSecret, ticketPayload,
};
