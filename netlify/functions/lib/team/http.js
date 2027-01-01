const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const parseBody = (event) => {
  if (!event || event.body == null || event.body === '') return {};
  if (typeof event.body === 'object') return event.body;
  try { return JSON.parse(event.body); } catch (e) {
    throw Object.assign(new Error('Invalid JSON'), { status: 400, code: 'BAD_JSON' });
  }
};

const header = (event, name) => {
  const h = (event && event.headers) || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? String(h[key]) : '';
};

const bearer = (event) => {
  const m = /^Bearer (.+)$/.exec(header(event, 'authorization'));
  return m ? m[1] : '';
};

const fail = (e) => json(e.status || 500, { error: e.message || 'Server error', code: e.code || 'ERROR', extra: e.extra || undefined });

module.exports = { json, parseBody, header, bearer, fail };
