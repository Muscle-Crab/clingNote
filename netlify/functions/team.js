// Human Team dashboard API. POST { action, ... } with Authorization: Bearer <Firebase ID token>.
const { withCors } = require('./lib/cors');
const { getAdmin } = require('./lib/firebaseAdmin');
const { json, parseBody, fail } = require('./lib/team/http');
const { dispatch } = require('./lib/team/human');

const handler = async (event, deps = {}) => {
  if (event.httpMethod === 'GET') {
    return json(200, { ok: true, service: 'clingnote-team' });
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const body = parseBody(event);
    const verify = deps.verify || (async (headers) => {
      const h = headers.authorization || headers.Authorization || '';
      const m = /^Bearer (.+)$/.exec(h);
      if (!m) throw Object.assign(new Error('Missing token'), { status: 401, code: 'UNAUTHENTICATED' });
      try {
        const decoded = await getAdmin().auth().verifyIdToken(m[1]);
        return { uid: decoded.uid, email: decoded.email || null, name: decoded.name || null, emailVerified: !!decoded.email_verified };
      } catch (e) {
        throw Object.assign(new Error('Invalid token'), { status: 401, code: 'UNAUTHENTICATED' });
      }
    });
    const user = await verify(event.headers || {});
    const db = deps.db || getAdmin().firestore();
    const result = await dispatch(db, user, body, deps.nowMs || Date.now());
    return json(200, result);
  } catch (e) {
    return fail(e);
  }
};

exports.handler = withCors((event, ctx, deps) => handler(event, deps || {}));
exports._handler = handler;
