// OAuth 2.1 endpoints for Sign in with ClingNote.
// Public: metadata, dynamic client registration, token exchange.
// Human Firebase auth: preview / approve / deny.
const { withCors } = require('./lib/cors');
const { getAdmin } = require('./lib/firebaseAdmin');
const { json, parseBody, fail, header } = require('./lib/team/http');
const oauth = require('./lib/team/oauth');

const parseForm = (event) => {
  const raw = event && event.body;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  const type = String(header(event, 'content-type') || '').toLowerCase();
  if (type.includes('application/json')) return parseBody(event);
  const out = {};
  new URLSearchParams(String(raw)).forEach((v, k) => { out[k] = v; });
  return out;
};

const reply = (status, body) => json(status, body);

async function verifyHuman(event, deps) {
  if (deps.verify) return deps.verify(event.headers || {});
  const h = header(event, 'authorization');
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) throw Object.assign(new Error('Missing token'), { status: 401, code: 'UNAUTHENTICATED' });
  try {
    const decoded = await getAdmin().auth().verifyIdToken(m[1]);
    return { uid: decoded.uid, email: decoded.email || null, name: decoded.name || null, emailVerified: !!decoded.email_verified };
  } catch (e) {
    throw Object.assign(new Error('Invalid token'), { status: 401, code: 'UNAUTHENTICATED' });
  }
}

const opFromEvent = (event) => {
  const query = (event && event.queryStringParameters) || {};
  if (query.op) return query.op;
  let path = String((event && event.path) || '');
  try {
    if (event && event.rawUrl) path = new URL(event.rawUrl).pathname || path;
  } catch (e) { /* keep event.path */ }
  path = path.replace(/\/+$/, '') || '/';
  if (path.endsWith('/.well-known/oauth-authorization-server')) return 'as-metadata';
  if (path.endsWith('/.well-known/oauth-protected-resource')) return 'resource-metadata';
  if (path.endsWith('/oauth/register')) return 'register';
  if (path.endsWith('/oauth/token')) return 'token';
  return '';
};

const handler = async (event, deps = {}) => {
  const op = opFromEvent(event);
  const origin = oauth.originFromEvent(event);
  try {
    if (event.httpMethod === 'GET' && op === 'as-metadata') {
      return reply(200, oauth.authorizationServerMetadata(origin));
    }
    if (event.httpMethod === 'GET' && op === 'resource-metadata') {
      return reply(200, oauth.protectedResourceMetadata(origin));
    }
    const db = deps.db || getAdmin().firestore();
    const nowMs = deps.nowMs || Date.now();
    if (op === 'register') {
      if (event.httpMethod !== 'POST') return reply(405, { error: 'POST required', code: 'METHOD_NOT_ALLOWED' });
      await oauth.rateLimitRegister(db, event, nowMs);
      return reply(201, await oauth.registerClient(db, parseBody(event), nowMs));
    }
    if (op === 'token') {
      if (event.httpMethod !== 'POST') return reply(405, { error: 'POST required', code: 'METHOD_NOT_ALLOWED' });
      return reply(200, await oauth.exchangeCode(db, parseForm(event), nowMs));
    }
    if (event.httpMethod === 'POST' && (op === 'preview' || op === 'approve' || op === 'deny')) {
      const user = await verifyHuman(event, deps);
      const body = parseBody(event);
      if (op === 'preview') return reply(200, await oauth.previewOrAutoApprove(db, { uid: user.uid, name: user.name, query: body, nowMs }));
      if (op === 'approve') return reply(200, await oauth.approveAuthorize(db, { uid: user.uid, name: user.name, body, nowMs }));
      return reply(200, await oauth.denyAuthorize(db, { uid: user.uid, body }));
    }
    return reply(404, { error: 'Unknown OAuth route', code: 'NOT_FOUND' });
  } catch (e) {
    return fail(e);
  }
};

exports.handler = withCors((event, ctx, deps) => handler(event, deps || {}));
exports._handler = handler;
