// Full OAuth round trip through the function handlers, including path routing without ?op=.
import { createRequire } from 'module';
import crypto from 'crypto';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-oauth-http';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZOAUTHHTTP';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const oauthFn = require('../netlify/functions/team-oauth.js');
const mcpFn = require('../netlify/functions/team-mcp.js');
const oauth = require('../netlify/functions/lib/team/oauth.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZOAUTHHTTP', email: 'owner@example.test', name: 'Dalton' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const callOauth = (event) => oauthFn._handler({
  headers: { host: 'clingnote.netlify.app', 'x-forwarded-proto': 'https' },
  ...event,
}, { db, verify: async () => owner });

await dispatch(db, owner, { action: 'bootstrap' });

await step('pretty OAuth paths work when the redirect drops ?op=', async () => {
  const resource = await callOauth({ httpMethod: 'GET', path: '/.well-known/oauth-protected-resource' });
  const server = await callOauth({ httpMethod: 'GET', path: '/.well-known/oauth-authorization-server' });
  if (resource.statusCode !== 200 || server.statusCode !== 200) throw new Error('metadata path returned ' + resource.statusCode);
  const resourceBody = JSON.parse(resource.body);
  const serverBody = JSON.parse(server.body);
  if (!String(resourceBody.resource || '').endsWith('/mcp')) throw new Error('resource metadata missing /mcp');
  if (!String(serverBody.token_endpoint || '').endsWith('/oauth/token')) throw new Error('token endpoint missing');
  const registerGet = await callOauth({ httpMethod: 'GET', path: '/oauth/register' });
  const tokenGet = await callOauth({ httpMethod: 'GET', path: '/oauth/token' });
  if (registerGet.statusCode === 404 || tokenGet.statusCode === 404) throw new Error('oauth path still 404');
  JSON.parse(registerGet.body);
  JSON.parse(tokenGet.body);
});

await step('unauthenticated MCP returns 401 with resource metadata', async () => {
  const denied = await mcpFn._handler({
    httpMethod: 'POST',
    headers: { host: 'clingnote.netlify.app', 'x-forwarded-proto': 'https' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  }, {}, { db });
  if (denied.statusCode !== 401) throw new Error('expected 401');
  const challenge = denied.headers['WWW-Authenticate'] || denied.headers['www-authenticate'] || '';
  if (!challenge.includes('/.well-known/oauth-protected-resource')) throw new Error('missing resource metadata challenge');
});

await step('register, approve, and token issue a working cnbot key', async () => {
  const redirect = 'http://127.0.0.1:9876/callback';
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = oauth.pkceChallenge(verifier);
  const registered = await callOauth({
    httpMethod: 'POST', path: '/oauth/register',
    headers: { host: 'clingnote.netlify.app', 'content-type': 'application/json', 'x-nf-client-connection-ip': '203.0.113.40' },
    body: JSON.stringify({ client_name: 'Grok Pixel', redirect_uris: [redirect] }),
  });
  if (registered.statusCode !== 201) throw new Error('register failed ' + registered.body);
  const client = JSON.parse(registered.body);
  const approved = await callOauth({
    httpMethod: 'POST', path: '/.netlify/functions/team-oauth',
    queryStringParameters: { op: 'approve' },
    headers: { host: 'clingnote.netlify.app', authorization: 'Bearer owner', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'work review', code_challenge: challenge, code_challenge_method: 'S256', state: 's',
    }),
  });
  if (approved.statusCode !== 200) throw new Error('approve failed ' + approved.body);
  const code = new URL(JSON.parse(approved.body).redirectTo).searchParams.get('code');
  const tokenRes = await callOauth({
    httpMethod: 'POST', path: '/oauth/token',
    headers: { host: 'clingnote.netlify.app', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier,
      client_id: client.client_id, redirect_uri: redirect,
    }).toString(),
  });
  if (tokenRes.statusCode !== 200) throw new Error('token failed ' + tokenRes.body);
  const token = JSON.parse(tokenRes.body);
  if (!String(token.access_token || '').startsWith('cnbot_')) throw new Error('access token is not a cnbot key');
  if (token.refresh_token) throw new Error('unexpected refresh token');
  const me = await mcpFn._handler({
    httpMethod: 'POST',
    headers: { host: 'clingnote.netlify.app', authorization: `Bearer ${token.access_token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_me', arguments: {} } }),
  }, {}, { db });
  const body = JSON.parse(JSON.parse(me.body).result.content[0].text);
  if (body.name !== 'Grok Pixel') throw new Error('oauth bot name ' + body.name);
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
