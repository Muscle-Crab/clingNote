// OAuth PKCE + bot linking against the Firestore emulator. demo project only.
import { createRequire } from 'module';
import crypto from 'crypto';
const require = createRequire(import.meta.url);
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-clingnote-team-oauth';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.TEAM_OWNER_UIDS = 'ZZOAUTHOwner';

const { getAdmin } = require('../netlify/functions/lib/firebaseAdmin.js');
const { dispatch } = require('../netlify/functions/lib/team/human.js');
const oauth = require('../netlify/functions/lib/team/oauth.js');
const botApi = require('../netlify/functions/lib/team/botApi.js');
const P = require('../netlify/functions/lib/team/paths.js');

const db = getAdmin().firestore();
const owner = { uid: 'ZZOAUTHOwner', email: 'owner@example.test', name: 'Dalton' };
const outsider = { uid: 'ZZOAUTHOutsider', email: 'out@example.test', name: 'Out' };
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e && e.message ? e.message : String(e)]); }
};

const created = await dispatch(db, owner, { action: 'bootstrap' });
const ws = created.workspaceId;
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = oauth.pkceChallenge(verifier);
const redirect = 'http://127.0.0.1:9876/callback';

let clientId = '';
await step('dynamic client registration stores a public PKCE client', async () => {
  const client = await oauth.registerClient(db, {
    client_name: 'Pixel',
    redirect_uris: [redirect],
  });
  if (!client.client_id) throw new Error('missing client_id');
  if (client.token_endpoint_auth_method !== 'none') throw new Error('public client expected');
  clientId = client.client_id;
});

await step('outsider cannot preview or approve', async () => {
  try {
    await oauth.previewAuthorize(db, {
      uid: outsider.uid,
      query: {
        client_id: clientId, redirect_uri: redirect, response_type: 'code',
        scope: 'work review', code_challenge: challenge, code_challenge_method: 'S256',
      },
    });
    throw new Error('outsider preview should fail');
  } catch (e) {
    if (e.code !== 'FORBIDDEN' && e.status !== 403 && e.code !== 'NOT_MEMBER') throw e;
  }
});

let approveResult = null;
await step('owner authorize creates a verified bot with unused blob look and logs joined', async () => {
  const preview = await oauth.previewAuthorize(db, {
    uid: owner.uid,
    query: {
      client_id: clientId, redirect_uri: redirect, response_type: 'code',
      scope: 'work review', code_challenge: challenge, code_challenge_method: 'S256',
      bot_name: 'Pixel',
    },
  });
  if (preview.botName !== 'Pixel') throw new Error('preview bot name');
  approveResult = await oauth.approveAuthorize(db, {
    uid: owner.uid, name: owner.name, nowMs: Date.now(),
    body: {
      client_id: clientId, redirect_uri: redirect, response_type: 'code',
      scope: 'work review', code_challenge: challenge, code_challenge_method: 'S256',
      bot_name: 'Pixel', state: 'xyz', account_email: 'pixel@example.test',
    },
  });
  if (!approveResult.redirectTo.includes('code=')) throw new Error('missing code redirect');
  if (approveResult.message !== 'Connected, you can close this.') throw new Error('missing connected message');
  const bot = await db.doc(P.member(ws, approveResult.botId)).get();
  if (!bot.exists || !bot.data().verified) throw new Error('bot not verified');
  if (bot.data().ownerUid !== owner.uid) throw new Error('bot owner mismatch');
  if (!bot.data().avatarShape || !bot.data().avatarColor) throw new Error('avatar look missing');
  if (bot.data().accountLabel !== 'Account 1') throw new Error('first identifier should become Account 1');
  if (JSON.stringify(bot.data()).includes('pixel@example.test')) throw new Error('raw email stored on bot');
  const audit = await db.collection(P.auditCol(ws)).get();
  const joined = audit.docs.some((d) => d.data().action === 'bot.joined' && String(d.data().detail && d.data().detail.message).includes('Pixel joined'));
  if (!joined) throw new Error('joined activity missing');
});

await step('PKCE token exchange issues a scoped cnbot key the bot API accepts', async () => {
  const code = new URL(approveResult.redirectTo).searchParams.get('code');
  const token = await oauth.exchangeCode(db, {
    grant_type: 'authorization_code', code, code_verifier: verifier,
    client_id: clientId, redirect_uri: redirect,
  });
  if (!token.access_token || !token.access_token.startsWith('cnbot_')) throw new Error('token missing');
  if (!String(token.scope).includes('work')) throw new Error('scope missing work');
  const auth = await botApi.authenticate(db, token.access_token);
  if (auth.botId !== approveResult.botId) throw new Error('token bot mismatch');
  const me = await botApi.route(db, auth, { method: 'GET', path: '/me', headers: {} });
  if (me.name !== 'Pixel') throw new Error('me name ' + me.name);
});

await step('replayed authorization code is rejected', async () => {
  const code = new URL(approveResult.redirectTo).searchParams.get('code');
  try {
    await oauth.exchangeCode(db, {
      grant_type: 'authorization_code', code, code_verifier: verifier,
      client_id: clientId, redirect_uri: redirect,
    });
    throw new Error('replay should fail');
  } catch (e) {
    if (e.code !== 'INVALID_GRANT') throw e;
  }
});

await step('concurrent token exchange consumes the code once', async () => {
  const client = await oauth.registerClient(db, { client_name: 'RaceBot', redirect_uris: [redirect] });
  const approved = await oauth.approveAuthorize(db, {
    uid: owner.uid, name: owner.name,
    body: {
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'work', code_challenge: challenge, code_challenge_method: 'S256',
      bot_name: 'RaceBot', account_email: 'race@example.test', state: 'race',
    },
  });
  const code = new URL(approved.redirectTo).searchParams.get('code');
  const attempt = () => oauth.exchangeCode(db, {
    grant_type: 'authorization_code', code, code_verifier: verifier,
    client_id: client.client_id, redirect_uri: redirect,
  });
  const settled = await Promise.allSettled([attempt(), attempt()]);
  const ok = settled.filter((row) => row.status === 'fulfilled');
  const bad = settled.filter((row) => row.status === 'rejected');
  if (ok.length !== 1 || bad.length !== 1) throw new Error(`expected one winner, got ${ok.length}`);
  if (bad[0].reason.code !== 'INVALID_GRANT') throw bad[0].reason;
});

await step('oauth register is rate limited per client address', async () => {
  const event = { headers: { 'x-nf-client-connection-ip': '203.0.113.9' } };
  const nowMs = Date.now();
  for (let i = 0; i < oauth.REGISTER_LIMIT; i += 1) {
    await oauth.rateLimitRegister(db, event, nowMs);
  }
  try {
    await oauth.rateLimitRegister(db, event, nowMs);
    throw new Error('register limit should reject');
  } catch (e) {
    if (e.code !== 'RATE_LIMIT') throw e;
  }
});

await step('authorize links an existing pilot bot instead of duplicating it', async () => {
  const client = await oauth.registerClient(db, { client_name: 'Nori', redirect_uris: [redirect] });
  const linked = await oauth.approveAuthorize(db, {
    uid: owner.uid, name: owner.name,
    body: {
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'work', code_challenge: challenge, code_challenge_method: 'S256',
      bot_name: 'Nori', picked_account_id: 'acct-label-2',
    },
  });
  if (linked.botId !== 'bot_nori') throw new Error('expected to link bot_nori, got ' + linked.botId);
  if (linked.created) throw new Error('should link, not create');
});

await step('missing bot_name uses the registered client_name', async () => {
  const client = await oauth.registerClient(db, { client_name: 'Ada', redirect_uris: [redirect], account_email: 'ada@example.test' });
  const preview = await oauth.previewAuthorize(db, {
    uid: owner.uid,
    query: {
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'work', code_challenge: challenge, code_challenge_method: 'S256',
    },
  });
  if (preview.botName !== 'Ada') throw new Error('expected client_name Ada, got ' + preview.botName);
  if (preview.needsAccountPicker) throw new Error('registered account email should skip the picker');
  if (preview.accountLabel !== 'Account 3') throw new Error('next free label should be Account 3, got ' + preview.accountLabel);
});

await step('the same account email reuses its label and the board never returns the email', async () => {
  const client = await oauth.registerClient(db, { client_name: 'Bea', redirect_uris: [redirect] });
  const approved = await oauth.approveAuthorize(db, {
    uid: owner.uid, name: owner.name,
    body: {
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'work', code_challenge: challenge, code_challenge_method: 'S256',
      account_email: 'pixel@example.test',
    },
  });
  const bot = await db.doc(P.member(ws, approved.botId)).get();
  if (bot.data().accountLabel !== 'Account 1') throw new Error('same email should reuse Account 1');
  const board = await dispatch(db, owner, { action: 'board', workspaceId: ws });
  const dumped = JSON.stringify(board);
  if (dumped.includes('pixel@example.test') || dumped.includes('ada@example.test')) throw new Error('board leaked an email');
  if (!(board.members || []).some((m) => m.accountLabel === 'Account 1')) throw new Error('board missing account label');
});

await step('no identifier asks for the account picker', async () => {
  const client = await oauth.registerClient(db, { client_name: 'PickMe', redirect_uris: [redirect] });
  const preview = await oauth.previewAuthorize(db, {
    uid: owner.uid,
    query: {
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'work', code_challenge: challenge, code_challenge_method: 'S256',
    },
  });
  if (!preview.needsAccountPicker) throw new Error('picker should be required');
  try {
    await oauth.approveAuthorize(db, {
      uid: owner.uid, name: owner.name,
      body: {
        client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
        scope: 'work', code_challenge: challenge, code_challenge_method: 'S256',
      },
    });
    throw new Error('approve without account should fail');
  } catch (e) {
    if (e.code !== 'ACCOUNT_REQUIRED') throw e;
  }
});

await step('owner revoke still kills OAuth-issued keys', async () => {
  await dispatch(db, owner, { action: 'revokeKeys', workspaceId: ws, botId: approveResult.botId });
  const keys = await db.collection(P.COL.apiKeys).where('botId', '==', approveResult.botId).get();
  if (!keys.docs.length || keys.docs.some((d) => !d.data().revoked)) throw new Error('oauth keys not revoked');
});

await step('deny returns access_denied without creating a bot', async () => {
  const client = await oauth.registerClient(db, { client_name: 'Nope', redirect_uris: [redirect] });
  const denied = await oauth.denyAuthorize(db, {
    uid: owner.uid,
    body: { client_id: client.client_id, redirect_uri: redirect, state: 's1' },
  });
  if (!denied.redirectTo.includes('error=access_denied')) throw new Error('deny redirect missing');
  const members = await db.collection(P.members(ws)).get();
  if (members.docs.some((d) => (d.data().displayName || '') === 'Nope')) throw new Error('deny created a bot');
});

for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL');
if (failed.length) { console.error(`${failed.length} failed`); process.exit(1); }
console.log(`${results.length} passed`);
