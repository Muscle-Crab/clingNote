// MCP wrapper for Grok bots. Authorization: Bearer cnbot_…
const { withCors } = require('./lib/cors');
const { getAdmin } = require('./lib/firebaseAdmin');
const { json, parseBody, bearer, fail } = require('./lib/team/http');
const botApi = require('./lib/team/botApi');
const mcp = require('./lib/team/mcp');

const resourceMetadataUrl = (event) => {
  const headers = (event && event.headers) || {};
  const host = headers['x-forwarded-host'] || headers.host || 'clingnote.netlify.app';
  const proto = headers['x-forwarded-proto'] || 'https';
  return `${proto}://${host}/.well-known/oauth-protected-resource`;
};

const unauthorized = (event, message) => ({
  statusCode: 401,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'WWW-Authenticate': `Bearer realm="clingnote", resource_metadata="${resourceMetadataUrl(event)}"`,
  },
  body: JSON.stringify({ error: message || 'Missing bot token', code: 'UNAUTHENTICATED' }),
});

const handler = async (event, deps = {}) => {
  if (event.httpMethod === 'GET') return json(200, { ok: true, protocol: 'mcp', tools: mcp.TOOLS.map((t) => t.name) });
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const token = bearer(event);
    if (!token) return unauthorized(event);
    const db = deps.db || getAdmin().firestore();
    const auth = await (deps.authenticate || botApi.authenticate)(db, token, deps.nowMs || Date.now());
    const body = parseBody(event);
    const messages = Array.isArray(body) ? body : [body];
    const out = [];
    for (const msg of messages) {
      const reply = await mcp.handleRpc(db, auth, msg, deps.nowMs || Date.now());
      if (reply) out.push(reply);
    }
    return json(200, Array.isArray(body) ? out : (out[0] || {}));
  } catch (e) {
    if (e && (e.status === 401 || e.code === 'UNAUTHENTICATED' || e.code === 'INVALID_TOKEN')) {
      return unauthorized(event, e.message);
    }
    return fail(e);
  }
};

exports.handler = withCors((event, ctx, deps) => handler(event, deps || {}));
exports._handler = handler;
