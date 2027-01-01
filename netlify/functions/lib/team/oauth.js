// OAuth 2.1 authorization-code + PKCE for connecting a Grok bot.
// Dynamic client registration lets an MCP client start from the server URL.
// Tokens are the same hashed cnbot_ keys the REST API and MCP wrapper already accept.
const crypto = require('crypto');
const P = require('./paths');
const model = require('./model');
const tokens = require('./tokens');
const { writeAudit } = require('./audit');
const { listUserWorkspaces, loadHuman } = require('./access');
const { DEFAULT_BOT_SCOPES, normalizeBotScopes } = require('./scopes');
const accounts = require('./accounts');
const { isTrustedAccount } = require('./trusted');

const CODE_TTL_MS = 10 * 60 * 1000;
const CLIENT_NAME_MAX = 40;
const REGISTER_LIMIT = 20;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const HIGH_LEVEL = new Set(['work', 'review']);

// Same blob look lists as the Team assignee chips. Kept here so OAuth can assign
// the next unused shape and color without taking over that chip UI.
const SHAPES = [
  'circle', 'cloud', 'rounded-square', 'star', 'flower', 'heart', 'drop',
  'pill', 'triangle', 'pentagon', 'splat', 'hexagon', 'snowflake',
];
const COLORS = ['white', 'brown', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'];
const NAMED_DEFAULTS = {
  nori: { avatarShape: 'circle', avatarColor: 'blue' },
  ad: { avatarShape: 'cloud', avatarColor: 'orange' },
  ian: { avatarShape: 'rounded-square', avatarColor: 'green' },
  crabby: { avatarShape: 'star', avatarColor: 'red' },
};

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);
const newId = (bytes = 16) => crypto.randomBytes(bytes).toString('base64url');

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();
const pkceChallenge = (verifier) => b64url(sha256(verifier));

function parseScope(scope) {
  const raw = String(scope || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const high = raw.filter((s) => HIGH_LEVEL.has(s));
  return normalizeBotScopes(high.length ? high : DEFAULT_BOT_SCOPES).filter((s) => HIGH_LEVEL.has(s));
}

function grantScopes(requested, bot) {
  const ceiling = normalizeBotScopes(
    (bot && bot.scopesCeiling && bot.scopesCeiling.length) ? bot.scopesCeiling : (bot && bot.scopes),
  ).filter((s) => HIGH_LEVEL.has(s));
  const allowed = requested.filter((s) => ceiling.includes(s));
  if (!allowed.length) throw err(403, 'SCOPE_DENIED', 'Requested scopes exceed this bot or owner grant');
  return allowed;
}

function assertRedirectUri(uri) {
  let parsed;
  try { parsed = new URL(String(uri || '')); } catch (e) {
    throw err(400, 'INVALID_REDIRECT', 'redirect_uri must be an absolute URL');
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'https:') return parsed.toString();
  if (parsed.protocol === 'http:' && local) return parsed.toString();
  throw err(400, 'INVALID_REDIRECT', 'redirect_uri must be https, or http on localhost');
}

function lookForNewBot(displayName, members) {
  const named = NAMED_DEFAULTS[String(displayName || '').trim().toLowerCase()] || null;
  const shapes = new Set();
  const colors = new Set();
  for (const m of members || []) {
    if (!m || m.type !== 'bot') continue;
    if (SHAPES.includes(m.avatarShape)) shapes.add(m.avatarShape);
    if (COLORS.includes(m.avatarColor)) colors.add(m.avatarColor);
  }
  const next = (list, used, fallback) => list.find((item) => !used.has(item)) || fallback;
  if (named && !shapes.has(named.avatarShape) && !colors.has(named.avatarColor)) return { ...named };
  if (named) {
    return {
      avatarShape: shapes.has(named.avatarShape) ? next(SHAPES, shapes, named.avatarShape) : named.avatarShape,
      avatarColor: colors.has(named.avatarColor) ? next(COLORS.filter((c) => c !== 'gray'), colors, named.avatarColor) : named.avatarColor,
    };
  }
  return {
    avatarShape: next(SHAPES, shapes, 'circle'),
    avatarColor: next(COLORS.filter((c) => c !== 'gray'), colors, 'gray'),
  };
}

async function ownerWorkspace(db, uid) {
  const workspaces = await listUserWorkspaces(db, uid);
  for (const ws of workspaces) {
    const member = await loadHuman(db, ws.id || ws.workspaceId, uid).catch(() => null);
    if (member && member.role === 'owner') return { workspaceId: ws.id || ws.workspaceId, member };
  }
  throw err(403, 'FORBIDDEN', 'Only the Team owner can connect a bot');
}

function registerClientIp(event) {
  const headers = (event && event.headers) || {};
  const pick = (name) => {
    const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
    return key ? String(headers[key]) : '';
  };
  const forwarded = pick('x-forwarded-for').split(',')[0].trim();
  return pick('x-nf-client-connection-ip') || forwarded || pick('client-ip') || 'unknown';
}

async function rateLimitRegister(db, event, nowMs = Date.now()) {
  const ip = registerClientIp(event);
  const windowId = Math.floor(nowMs / REGISTER_WINDOW_MS);
  const key = crypto.createHash('sha256').update(`${ip}:${windowId}`).digest('hex').slice(0, 40);
  const ref = db.doc(`botOauthRegisterLimits/${key}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = snap.exists ? Number(snap.data().count || 0) : 0;
    if (count >= REGISTER_LIMIT) throw err(429, 'RATE_LIMIT', 'Too many client registrations');
    tx.set(ref, { count: count + 1, windowId, updatedAt: new Date(nowMs) }, { merge: true });
  });
}

async function registerClient(db, body = {}, nowMs = Date.now()) {
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(assertRedirectUri) : [];
  if (!redirectUris.length) throw err(400, 'INVALID_CLIENT', 'redirect_uris required');
  if (redirectUris.length > 8) throw err(400, 'INVALID_CLIENT', 'Too many redirect_uris');
  const clientName = clip(body.client_name, CLIENT_NAME_MAX) || 'Grok Bot';
  const clientId = `cncli_${newId(18)}`;
  const now = new Date(nowMs);
  const identifier = accounts.identifierFrom(body);
  await db.doc(P.oauthClient(clientId)).set({
    clientId, clientName, redirectUris,
    grantTypes: ['authorization_code'],
    responseTypes: ['code'],
    tokenEndpointAuthMethod: 'none',
    accountHash: identifier ? accounts.hashIdentifier(identifier) : null,
    createdAt: now, updatedAt: now,
  });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(nowMs / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

async function loadClient(db, clientId) {
  if (!clientId) throw err(400, 'INVALID_CLIENT', 'client_id required');
  const snap = await db.doc(P.oauthClient(clientId)).get();
  if (!snap.exists) throw err(400, 'INVALID_CLIENT', 'Unknown client');
  return snap.data();
}

function assertClientRedirect(client, redirectUri) {
  const uri = assertRedirectUri(redirectUri);
  if (!(client.redirectUris || []).includes(uri) && !(client.redirectUris || []).includes(redirectUri)) {
    throw err(400, 'INVALID_REDIRECT', 'redirect_uri is not registered for this client');
  }
  return uri;
}

function assertPkce({ codeChallenge, codeChallengeMethod }) {
  if (String(codeChallengeMethod || '') !== 'S256') throw err(400, 'INVALID_REQUEST', 'code_challenge_method must be S256');
  if (!codeChallenge || String(codeChallenge).length < 43 || String(codeChallenge).length > 128) {
    throw err(400, 'INVALID_REQUEST', 'code_challenge required');
  }
}

async function previewAuthorize(db, { uid, query }) {
  const { workspaceId } = await ownerWorkspace(db, uid);
  const client = await loadClient(db, query.client_id);
  assertClientRedirect(client, query.redirect_uri);
  if (String(query.response_type || 'code') !== 'code') throw err(400, 'UNSUPPORTED_RESPONSE', 'response_type must be code');
  assertPkce({ codeChallenge: query.code_challenge, codeChallengeMethod: query.code_challenge_method });
  const scopes = parseScope(query.scope);
  const botName = clip(query.bot_name || client.clientName, CLIENT_NAME_MAX) || 'Grok Bot';
  const resolved = await accounts.resolveConnectAccount(db, {
    workspaceId, client, input: query,
  });
  const labels = accounts.publicLabels((await db.doc(P.workspace(workspaceId)).get()).data());
  // Trust is decided from the client record written at a previous owner approval,
  // never from a bot-supplied account_id or account_email on this request.
  const autoApprove = await isTrustedAccount(db, workspaceId, client, query);
  return {
    workspaceId,
    clientId: client.clientId,
    botName,
    scopes,
    redirectUri: query.redirect_uri,
    state: query.state || '',
    accountLabel: resolved ? resolved.accountLabel : '',
    accountId: resolved ? resolved.accountId : '',
    needsAccountPicker: !resolved,
    accountLabels: labels,
    autoApprove,
  };
}

async function previewOrAutoApprove(db, { uid, name, query, nowMs = Date.now() }) {
  const preview = await previewAuthorize(db, { uid, query });
  if (!preview.autoApprove) return preview;
  const approved = await approveAuthorize(db, { uid, name, body: query, nowMs });
  return { ...preview, ...approved, autoApproved: true };
}

async function findBotByName(db, workspaceId, botName) {
  const snap = await db.collection(P.members(workspaceId)).get();
  const want = botName.toLowerCase();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .find((m) => m.type === 'bot' && m.status === 'active' && String(m.verifiedName || m.displayName || '').toLowerCase() === want) || null;
}

async function ensureBot(db, { workspaceId, ownerUid, botName, account, scopes, nowMs }) {
  const existing = await findBotByName(db, workspaceId, botName);
  if (existing) {
    await db.doc(P.member(workspaceId, existing.id)).set({
      verifiedName: existing.verifiedName || botName,
      verified: true,
      oauthLinked: true,
      updatedAt: new Date(nowMs),
    }, { merge: true });
    if (account && account.accountId) {
      await accounts.moveBotAccount(db, {
        workspaceId, botId: existing.id, accountId: account.accountId, accountLabel: account.accountLabel, nowMs,
      });
    }
    return { botId: existing.id, created: false, bot: { ...existing, verifiedName: existing.verifiedName || botName } };
  }
  const membersSnap = await db.collection(P.members(workspaceId)).get();
  const members = membersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const look = lookForNewBot(botName, members);
  const botId = `bot_${botName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}_${newId(3).slice(0, 4)}`;
  await model.addBotMember(db, {
    workspaceId, botId, ownerUid, displayName: botName,
    accountId: (account && account.accountId) || `acct-${botId}`,
    role: scopes.includes('work') ? 'worker' : 'reviewer', nowMs,
  });
  await db.doc(P.member(workspaceId, botId)).set({
    verifiedName: botName, verified: true, oauthLinked: true,
    avatarShape: look.avatarShape, avatarColor: look.avatarColor,
    accountLabel: (account && account.accountLabel) || null,
    scopes, scopesCeiling: scopes,
  }, { merge: true });
  return { botId, created: true, bot: { displayName: botName, scopesCeiling: scopes, ...look } };
}

async function issueCode(db, {
  workspaceId, ownerUid, botId, clientId, redirectUri, scopes, codeChallenge, state, nowMs,
}) {
  const code = `cncode_${newId(24)}`;
  await db.doc(P.oauthCode(tokens.hashToken(code))).set({
    workspaceId, ownerUid, botId, clientId, redirectUri, scopes,
    codeChallenge, state: state || '', used: false,
    expiresAt: new Date(nowMs + CODE_TTL_MS), createdAt: new Date(nowMs),
  });
  return code;
}

function redirectWith(redirectUri, params) {
  const url = new URL(redirectUri);
  Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') url.searchParams.set(k, v); });
  return url.toString();
}

async function approveAuthorize(db, { uid, name, body, nowMs = Date.now() }) {
  const preview = await previewAuthorize(db, { uid, query: body });
  const client = await loadClient(db, body.client_id);
  const account = await accounts.resolveConnectAccount(db, {
    workspaceId: preview.workspaceId, client, input: body, nowMs,
  });
  if (!account) throw err(400, 'ACCOUNT_REQUIRED', 'Pick an account label');
  await accounts.rememberClientAccount(db, preview.clientId, account, nowMs, preview.workspaceId);
  const { botId, created, bot } = await ensureBot(db, {
    workspaceId: preview.workspaceId, ownerUid: uid, botName: preview.botName,
    account, scopes: preview.scopes, nowMs,
  });
  const scopes = grantScopes(preview.scopes, bot);
  const code = await issueCode(db, {
    workspaceId: preview.workspaceId, ownerUid: uid, botId,
    clientId: preview.clientId, redirectUri: preview.redirectUri,
    scopes, codeChallenge: body.code_challenge, state: preview.state, nowMs,
  });
  if (created) {
    await writeAudit(db, {
      workspaceId: preview.workspaceId, actorType: 'human', actorId: uid,
      actorName: name || uid, action: 'bot.joined',
      detail: { botId, message: `${preview.botName} joined` }, nowMs,
    });
  } else {
    await writeAudit(db, {
      workspaceId: preview.workspaceId, actorType: 'human', actorId: uid,
      actorName: name || uid, action: 'bot.oauth_linked',
      detail: { botId, message: `${preview.botName} connected` }, nowMs,
    });
  }
  return {
    ok: true,
    botId,
    created,
    scopes,
    redirectTo: redirectWith(preview.redirectUri, { code, state: preview.state }),
    message: 'Connected, you can close this.',
  };
}

async function denyAuthorize(db, { uid, body }) {
  await ownerWorkspace(db, uid);
  const client = await loadClient(db, body.client_id);
  const redirectUri = assertClientRedirect(client, body.redirect_uri);
  return {
    ok: true,
    denied: true,
    redirectTo: redirectWith(redirectUri, { error: 'access_denied', state: body.state || '' }),
  };
}

async function exchangeCode(db, form, nowMs = Date.now()) {
  if (String(form.grant_type || '') !== 'authorization_code') {
    throw err(400, 'UNSUPPORTED_GRANT', 'grant_type must be authorization_code');
  }
  const code = String(form.code || '');
  const verifier = String(form.code_verifier || '');
  if (!code || !verifier) throw err(400, 'INVALID_REQUEST', 'code and code_verifier required');
  if (!form.client_id || !form.redirect_uri) throw err(400, 'INVALID_REQUEST', 'client_id and redirect_uri required');
  if (verifier.length < 43 || verifier.length > 128) throw err(400, 'INVALID_REQUEST', 'code_verifier length invalid');
  const ref = db.doc(P.oauthCode(tokens.hashToken(code)));
  const row = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw err(400, 'INVALID_GRANT', 'Unknown authorization code');
    const data = snap.data();
    if (data.used) throw err(400, 'INVALID_GRANT', 'Authorization code already used');
    const exp = tokens.toMs(data.expiresAt);
    if (exp != null && exp <= nowMs) throw err(400, 'INVALID_GRANT', 'Authorization code expired');
    if (form.client_id !== data.clientId) throw err(400, 'INVALID_GRANT', 'client_id mismatch');
    if (assertRedirectUri(form.redirect_uri) !== data.redirectUri && form.redirect_uri !== data.redirectUri) {
      throw err(400, 'INVALID_GRANT', 'redirect_uri mismatch');
    }
    if (pkceChallenge(verifier) !== data.codeChallenge) throw err(400, 'INVALID_GRANT', 'PKCE verification failed');
    tx.set(ref, { used: true, usedAt: new Date(nowMs) }, { merge: true });
    return data;
  });
  const botSnap = await db.doc(P.member(row.workspaceId, row.botId)).get();
  if (!botSnap.exists || botSnap.data().status !== 'active') throw err(400, 'INVALID_GRANT', 'Bot is not active');
  const scopes = grantScopes(row.scopes || DEFAULT_BOT_SCOPES, botSnap.data());
  const issued = await tokens.issueApiKey(db, {
    workspaceId: row.workspaceId, botId: row.botId, ownerUid: row.ownerUid,
    createdByUid: row.ownerUid, scopes, nowMs,
  });
  await writeAudit(db, {
    workspaceId: row.workspaceId, actorType: 'human', actorId: row.ownerUid,
    actorName: row.ownerUid, action: 'bot.oauth_token',
    detail: { botId: row.botId, prefix: issued.prefix }, nowMs,
  });
  return {
    access_token: issued.token,
    token_type: 'Bearer',
    expires_in: Math.floor(tokens.DEFAULT_TTL_MS / 1000),
    scope: scopes.join(' '),
  };
}

function originFromEvent(event) {
  const headers = (event && event.headers) || {};
  const host = headers['x-forwarded-host'] || headers['X-Forwarded-Host'] || headers.host || headers.Host;
  const proto = headers['x-forwarded-proto'] || headers['X-Forwarded-Proto'] || 'https';
  if (host) return `${proto}://${host}`.replace(/\/$/, '');
  return String(process.env.TEAM_APP_URL || 'https://clingnote.netlify.app').replace(/\/$/, '');
}

function authorizationServerMetadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['work', 'review'],
  };
}

function protectedResourceMetadata(origin) {
  return {
    resource: `${origin}/.netlify/functions/team-mcp`,
    authorization_servers: [origin],
    scopes_supported: ['work', 'review'],
    bearer_methods_supported: ['header'],
  };
}

module.exports = {
  CODE_TTL_MS, SHAPES, COLORS, parseScope, grantScopes, pkceChallenge, lookForNewBot,
  REGISTER_LIMIT, rateLimitRegister, registerClient, previewAuthorize, previewOrAutoApprove, approveAuthorize, denyAuthorize, exchangeCode,
  originFromEvent, authorizationServerMetadata, protectedResourceMetadata,
};
