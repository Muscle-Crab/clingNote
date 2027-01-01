// Bot REST API. Authorization: Bearer cnbot_…
// Route with ?path=/me/current-ticket or the JSON body path field.
const { withCors } = require('./lib/cors');
const { getAdmin } = require('./lib/firebaseAdmin');
const { json, parseBody, bearer, fail, header } = require('./lib/team/http');
const botApi = require('./lib/team/botApi');

const handler = async (event, deps = {}) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  try {
    const token = bearer(event);
    if (!token) throw Object.assign(new Error('Missing bot token'), { status: 401, code: 'UNAUTHENTICATED' });
    const db = deps.db || getAdmin().firestore();
    const auth = await (deps.authenticate || botApi.authenticate)(db, token, deps.nowMs || Date.now());
    const body = event.httpMethod === 'GET' ? {} : parseBody(event);
    const query = event.queryStringParameters || {};
    const path = query.path || body.path || '/me';
    const method = (body.method || event.httpMethod || 'GET').toUpperCase();
    const result = await botApi.route(db, auth, {
      method, path, query, body, nowMs: deps.nowMs || Date.now(),
      headers: {
        'idempotency-key': header(event, 'idempotency-key'),
        'x-team-lease': header(event, 'x-team-lease'),
        'x-team-attempt': header(event, 'x-team-attempt'),
        'x-team-fencing': header(event, 'x-team-fencing'),
      },
    });
    return json(200, result);
  } catch (e) {
    return fail(e);
  }
};

exports.handler = withCors((event, ctx, deps) => handler(event, deps || {}));
exports._handler = handler;
