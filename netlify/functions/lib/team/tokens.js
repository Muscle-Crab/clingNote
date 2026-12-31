// Hashed, expiring, workspace-scoped bot tokens. Plaintext is returned once and never stored.
const crypto = require('crypto');
const P = require('./paths');

const TOKEN_PREFIX = 'cnbot_';
const DEFAULT_TTL_MS = 90 * 24 * 3600 * 1000;
const PAIRING_TTL_MS = 15 * 60 * 1000;

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const newSecret = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const newApiToken = () => TOKEN_PREFIX + newSecret(32);
const newPairingCode = () => newSecret(18);
const newFencingToken = () => newSecret(24);
const displayPrefix = (token) => String(token).slice(0, 12);
const validApiTokenShape = (t) => typeof t === 'string' && /^cnbot_[A-Za-z0-9_-]{43}$/.test(t);

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const toMs = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v._seconds != null) return v._seconds * 1000;
  if (v.seconds != null) return v.seconds * 1000;
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : null;
};

async function issueApiKey(db, { workspaceId, botId, ownerUid, scopes, createdByUid, nowMs = Date.now(), ttlMs = DEFAULT_TTL_MS }) {
  const token = newApiToken();
  const hash = hashToken(token);
  const now = new Date(nowMs);
  await db.doc(P.apiKey(hash)).set({
    workspaceId, botId, ownerUid, targetId: botId, prefix: displayPrefix(token),
    scopes: scopes || [], expiresAt: new Date(nowMs + ttlMs), revoked: false,
    lastUsedAt: null, createdAt: now, createdByUid: createdByUid || ownerUid,
  });
  return { token, hash, prefix: displayPrefix(token), expiresAt: new Date(nowMs + ttlMs) };
}

async function verifyApiKey(db, rawToken, { nowMs = Date.now(), touch = true } = {}) {
  if (!validApiTokenShape(rawToken)) throw err(401, 'INVALID_TOKEN', 'Invalid bot token');
  const hash = hashToken(rawToken);
  const ref = db.doc(P.apiKey(hash));
  const snap = await ref.get();
  if (!snap.exists) throw err(401, 'INVALID_TOKEN', 'Invalid bot token');
  const key = snap.data();
  if (key.revoked) throw err(401, 'TOKEN_REVOKED', 'Bot token revoked');
  const exp = toMs(key.expiresAt);
  if (exp != null && exp <= nowMs) throw err(401, 'TOKEN_EXPIRED', 'Bot token expired');
  if (touch) await ref.set({ lastUsedAt: new Date(nowMs) }, { merge: true });
  return {
    hash, workspaceId: key.workspaceId, botId: key.botId, ownerUid: key.ownerUid,
    scopes: key.scopes || [], prefix: key.prefix,
  };
}

async function revokeApiKey(db, rawToken, nowMs = Date.now()) {
  const hash = hashToken(rawToken);
  await db.doc(P.apiKey(hash)).set({ revoked: true, revokedAt: new Date(nowMs) }, { merge: true });
}

module.exports = {
  TOKEN_PREFIX, DEFAULT_TTL_MS, PAIRING_TTL_MS, hashToken, newSecret, newApiToken,
  newPairingCode, newFencingToken, displayPrefix, validApiTokenShape, toMs,
  issueApiKey, verifyApiKey, revokeApiKey,
};
