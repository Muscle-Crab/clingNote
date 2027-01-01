const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { stubs, load, src } = require('./lib/srcRequire');

let native = false, host = 'clingnote.netlify.app', calls = [], fail = false, storageBlocked = false;
let config;
const storage = new Map();
global.window = { location: { get hostname() { return host; }, get host() { return host; } } };
global.sessionStorage = {
  getItem(k) { if (storageBlocked) throw new Error('blocked'); return storage.get(k) || null; },
  setItem(k, v) { if (storageBlocked) throw new Error('blocked'); storage.set(k, v); },
  removeItem(k) { if (storageBlocked) throw new Error('blocked'); storage.delete(k); },
};
window.sessionStorage = global.sessionStorage;
const credential = { user: { uid: 'u1' } };
let redirectResult = credential;
const record = (name, result) => async () => { calls.push(name); if (fail) throw new Error(name + ' failed'); return result; };

stubs['@/utils/platform'] = {
  isNative: () => native, isNativeIOS: () => native,
};
stubs['firebase/app'] = { initializeApp: c => { config = { ...c }; return { options: c }; } };
stubs['firebase/firestore'] = { initializeFirestore: () => ({}), connectFirestoreEmulator() {} };
stubs['firebase/analytics'] = { getAnalytics() {} };
stubs['firebase/storage'] = { getStorage: () => ({}) };
stubs['firebase/auth'] = {
  getAuth: app => ({ currentUser: null, app }),
  initializeAuth: () => ({}),
  connectAuthEmulator() {},
  browserLocalPersistence: 'local',
  GoogleAuthProvider: class { static credential() { return 'credential'; } },
  signInWithPopup: record('popup', credential),
  signInWithRedirect: record('redirect', undefined),
  getRedirectResult: async () => { calls.push('result'); if (fail) throw new Error('result failed'); return redirectResult; },
  signInWithCredential: record('native', credential),
  reauthenticateWithPopup: record('reauth', credential),
  reauthenticateWithCredential: record('native-reauth', credential),
};
stubs['@capacitor-firebase/authentication'] = { FirebaseAuthentication: { signInWithGoogle: async () => ({ credential: { idToken: 'id' } }) } };
const Module = require('module');
const resolve = Module._resolveFilename;
Module._resolveFilename = function(req, ...args) {
  if (req === '@capacitor-firebase/authentication') return req;
  return resolve.call(this, req, ...args);
};

function fresh(opts = {}) {
  native = !!opts.native; host = opts.host || 'clingnote.netlify.app';
  for (const k of Object.keys(require.cache)) if (k.startsWith(src + path.sep)) delete require.cache[k];
  calls = []; storage.clear(); fail = false; storageBlocked = false;
  const fb = load('firebaseConfig.js');
  return { fb, google: load('utils/googleAuth.js') };
}


// Run Login.vue's script with the real Google auth helper and stubbed Vue/Firestore dependencies.
async function loginReturn(opts = {}) {
  const vm = require('vm');
  const { fb, google } = fresh({ host: opts.host || 'clingnote.netlify.app' });
  const user = { uid: 'u1', email: 'test@example.invalid', displayName: 'Test', photoURL: null };
  const docs = new Map(opts.existing ? [['u1', { uid: 'u1' }]] : []);
  const nav = [], writes = [];
  let mounted, synced = 0;
  if (opts.pending !== false) await google.signInWithGoogle();
  calls = [];
  redirectResult = opts.none ? null : { user };
  if (opts.none && opts.current) fb.auth.currentUser = user;
  if (!opts.none) fb.auth.currentUser = user;
  fail = !!opts.error;

  const script = fs.readFileSync(path.join(src, 'views', 'Login.vue'), 'utf8')
    .match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import .*;\s*$/gm, '');
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    ref: v => ({ value: v }), nextTick: async () => {}, onMounted: f => { mounted = f; },
    useRouter: () => ({ push: to => nav.push(JSON.parse(JSON.stringify(to))) }),
    useRoute: () => ({ query: opts.redirect ? { redirect: opts.redirect } : {} }),
    isNativeIOS: () => false,
    hasSeenTutorial: () => !!opts.tutorialSeen, markTutorialSeen() {},
    syncAfterAuth: async () => { synced++; },
    auth: fb.auth, db: {},
    doc: (_, collection, id) => { assert.strictEqual(collection, 'users'); return id; },
    getDoc: async id => ({ exists: () => docs.has(id) }),
    setDoc: async (id, data) => { writes.push(data); docs.set(id, { ...(docs.get(id) || {}), ...data }); },
    googleSignIn: google.signInWithGoogle,
    getGoogleRedirectResult: google.getGoogleRedirectResult,
    hasPendingGoogleRedirect: google.hasPendingGoogleRedirect,
  };
  vm.createContext(ctx);
  vm.runInContext(script + '\nglobalThis.state = { isSubmitting, errorMessage };', ctx);
  await mounted();
  await mounted(); // The pending result must only be consumed once.
  assert.strictEqual(google.hasPendingGoogleRedirect(), false);
  assert.strictEqual(ctx.state.isSubmitting.value, false);
  fail = false;
  redirectResult = credential;
  return { nav, writes, synced, error: ctx.state.errorMessage.value, calls: [...calls] };
}

(async () => {
  let { fb, google } = fresh();
  assert.strictEqual(config.authDomain, 'clingnote.netlify.app');
  assert.strictEqual(await google.getGoogleRedirectResult(), null);
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(await google.signInWithGoogle(), null);
  assert.strictEqual(google.hasPendingGoogleRedirect(), true);
  assert.strictEqual(await google.getGoogleRedirectResult(), credential);
  assert.strictEqual(await google.getGoogleRedirectResult(), null);
  assert.deepStrictEqual(calls, ['redirect', 'result']);

  await google.signInWithGoogle();
  fail = true;
  await assert.rejects(google.getGoogleRedirectResult(), /result failed/);
  assert.strictEqual(google.hasPendingGoogleRedirect(), false);
  await assert.rejects(google.signInWithGoogle(), /redirect failed/);
  assert.strictEqual(google.hasPendingGoogleRedirect(), false);

  ({ fb, google } = fresh());
  storageBlocked = true;
  assert.strictEqual(await google.signInWithGoogle(), credential);
  assert.deepStrictEqual(calls, ['popup']);

  for (const h of ['clingnote.com', 'www.clingnote.com', 'localhost', 'deploy-preview--clingnote.netlify.app', 'clingnot.netlify.app']) {
    ({ fb, google } = fresh({ host: h }));
    assert.strictEqual(config.authDomain, 'clingnote-463b4.firebaseapp.com');
    assert.strictEqual(await google.signInWithGoogle(), credential);
    assert.deepStrictEqual(calls, ['popup']);
  }
  ({ fb, google } = fresh({ native: true, host: 'localhost' }));
  assert.strictEqual(config.authDomain, 'clingnote-463b4.firebaseapp.com');
  assert.strictEqual(await google.signInWithGoogle(), credential);
  assert.deepStrictEqual(calls, ['native']);

  const newUser = await loginReturn();
  assert.deepStrictEqual(newUser.calls, ['result']);
  assert.strictEqual(newUser.writes.length, 1);
  assert.strictEqual(newUser.writes[0].uid, 'u1');
  assert.strictEqual(newUser.writes[0].onboardingComplete, false);
  assert.deepStrictEqual(newUser.nav, [{ path: '/welcome', query: { new: '1' } }]);

  const tutorialDone = await loginReturn({ tutorialSeen: true });
  assert.deepStrictEqual(tutorialDone.nav, ['/onboarding']);

  const existing = await loginReturn({ existing: true, redirect: '/pal/ABC?x=1' });
  assert.deepStrictEqual(existing.nav, ['/pal/ABC?x=1']);
  assert.deepStrictEqual(Object.keys(existing.writes[0]), ['lastLogin']);
  assert.strictEqual(existing.synced, 1);

  for (const redirect of ['https://example.invalid', '//example.invalid']) {
    assert.deepStrictEqual((await loginReturn({ existing: true, redirect })).nav, ['/']);
  }
  for (const none of [await loginReturn({ none: true }), await loginReturn({ none: true, current: true })]) {
    assert.strictEqual(none.error, '');
    assert.deepStrictEqual(none.nav, []);
    assert.deepStrictEqual(none.writes, []);
  }
  const failed = await loginReturn({ none: true, error: true });
  assert.strictEqual(failed.error, 'Google sign-in failed.');
  assert.deepStrictEqual(failed.nav, []);

  const noPending = await loginReturn({ pending: false });
  assert.deepStrictEqual(noPending.calls, []);
  assert.deepStrictEqual(noPending.writes, []);

  const toml = fs.readFileSync(path.join(__dirname, '..', 'netlify.toml'), 'utf8');
  const proxy = toml.indexOf('from = "/__/auth/*"');
  assert(proxy >= 0 && proxy < toml.indexOf('from = "/*"'));
  assert(toml.includes('to = "https://clingnote-463b4.firebaseapp.com/__/auth/:splat"'));
  assert(!toml.includes('from = "/__/firebase/*"'), 'do not proxy init.json to Firebase Hosting; that URL 404s');
  const init = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public/__/firebase/init.json'), 'utf8'));
  const cfg = fs.readFileSync(path.join(__dirname, '..', 'src/firebaseConfig.js'), 'utf8');
  for (const key of ['apiKey', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']) {
    assert(init[key], key);
    assert(cfg.includes(init[key]), key + ' matches firebaseConfig');
  }
  assert.strictEqual(init.authDomain, 'clingnote-463b4.firebaseapp.com');
  console.log('test-web-google-auth: ok');
})().catch(e => { console.error(e); process.exit(1); });
