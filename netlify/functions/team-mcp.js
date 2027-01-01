// MCP wrapper for Grok bots. Authorization: Bearer cnbot_…
const { withCors } = require('./lib/cors');
const { getAdmin } = require('./lib/firebaseAdmin');
const { json, parseBody, bearer, fail } = require('./lib/team/http');
const botApi = require('./lib/team/botApi');
const mcp = require('./lib/team/mcp');

const handler = async (event, deps = {}) => {
  if (event.httpMethod === 'GET') return json(200, { ok: true, protocol: 'mcp', tools: mcp.TOOLS.map((t) => t.name) });
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const token = bearer(event);
    if (!token) throw Object.assign(new Error('Missing bot token'), { status: 401, code: 'UNAUTHENTICATED' });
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
    return fail(e);
  }
};

exports.handler = withCors((event, ctx, deps) => handler(event, deps || {}));
exports._handler = handler;
