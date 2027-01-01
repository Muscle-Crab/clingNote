// Account usage and hourly bot limits.
const P = require('./paths');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const HOUR_MS = 60 * 60 * 1000;
const COOLDOWN_MS = 60 * 60 * 1000;
const LIMITS = { create: 20, message: 60, wake: 40 };

function hourKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 13);
}

async function hitLimit(db, { workspaceId, botId, kind, nowMs = Date.now() }) {
  const id = `${workspaceId}_${botId}_${kind}_${hourKey(nowMs)}`;
  const ref = db.doc(`botRateLimits/${id}`);
  const limit = LIMITS[kind] || 20;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = (snap.exists && snap.data().count) || 0;
    if (count >= limit) throw err(429, 'RATE_LIMIT', `Hourly ${kind} limit reached`);
    tx.set(ref, { workspaceId, botId, kind, count: count + 1, updatedAt: new Date(nowMs) }, { merge: true });
  });
}

function poolUnavailable(pool, nowMs) {
  if (!pool) return false;
  if (pool.unavailable) {
    const until = pool.unavailableUntil && (pool.unavailableUntil.toMillis ? pool.unavailableUntil.toMillis() : new Date(pool.unavailableUntil).getTime());
    if (!until || until > nowMs) return true;
  }
  return false;
}

async function markOutOfUsage(db, { workspaceId, botId, accountId, nowMs = Date.now() }) {
  if (!accountId) return;
  await db.doc(P.pool(workspaceId, accountId)).set({
    unavailable: true,
    unavailableUntil: new Date(nowMs + COOLDOWN_MS),
    unavailableReason: 'out_of_usage',
    updatedAt: new Date(nowMs),
  }, { merge: true });
}

async function checkIn(db, { workspaceId, botId, nowMs = Date.now() }) {
  const bot = await db.doc(P.member(workspaceId, botId)).get();
  const accountId = bot.exists ? bot.data().accountId : null;
  if (!accountId) return { ok: true };
  await db.doc(P.pool(workspaceId, accountId)).set({
    unavailable: false, unavailableUntil: null, unavailableReason: null, updatedAt: new Date(nowMs),
  }, { merge: true });
  return { ok: true, accountId };
}

module.exports = { hitLimit, poolUnavailable, markOutOfUsage, checkIn, LIMITS, COOLDOWN_MS, HOUR_MS };
