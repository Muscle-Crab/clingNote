// Run: node scripts/test-cling-ad-safety.js
// Integration checks with the real ClingNote ad components, Pro composable and AdMob bridge (native SDK and Firebase stubbed).
const sr = require('./lib/srcRequire');
const Vue = require('vue');

const mem = {};
globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
let modal = false;
globalThis.document = { activeElement: null, visibilityState: 'visible', querySelector: () => (modal ? {} : null) };
globalThis.location = { search: '' };
process.env.VUE_APP_REVENUECAT_IOS_KEY = 'test-key';

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = async () => { for (let i = 0; i < 8; i++) { await new Promise((r) => setImmediate(r)); await Vue.nextTick(); } };
let count = 0; let fails = 0;
const ok = (c, n) => { count++; console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };

const auth = { currentUser: { uid: 'free1' } };
const authListeners = [];
const route = Vue.reactive({ path: '/home', meta: {} });
let docMode = 'auto';
const docs = {};
let docWaits = [];
const calls = [];
const listeners = {};
const emit = (ev, v) => { (listeners[ev] || []).slice().forEach((l) => l.fn(v)); };
const countCall = (n) => calls.filter((c) => c === n).length;
let preload = null;
let initMode = 'ok';
const hold = async () => { if (preload) await preload.promise; };
function snap(data) { return { exists: () => true, data: () => data }; }

const AdMob = {
  initialize: async () => { calls.push('initialize'); if (initMode === 'hang') return new Promise(() => {}); },
  addListener: async (ev, fn) => { const l = { fn }; (listeners[ev] = listeners[ev] || []).push(l); return { remove: () => { listeners[ev] = (listeners[ev] || []).filter((x) => x !== l); } }; },
  prepareInterstitial: async () => { calls.push('prepareInterstitial'); await hold(); },
  showInterstitial: async () => { calls.push('showInterstitial'); emit('interstitialAdShowed'); setTimeout(() => emit('interstitialAdDismissed'), 0); },
  prepareRewardInterstitialAd: async () => { calls.push('prepareRewarded'); await hold(); return {}; },
  showRewardInterstitialAd: async () => { calls.push('showRewarded'); emit('onRewardedInterstitialAdShowed'); emit('onRewardedInterstitialAdReward'); setTimeout(() => emit('onRewardedInterstitialAdDismissed'), 0); return { type: 'min', amount: 5 }; },
  showBanner: async () => { calls.push('showBanner'); },
  removeBanner: async () => { calls.push('removeBanner'); },
};

Object.assign(sr.stubs, {
  '@capacitor/core': { Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true, isPluginAvailable: (n) => n === 'AdMob' } },
  '@capacitor-community/admob': { AdMob },
  'firebase/firestore': {
    doc: (db, c, id) => ({ id }),
    getDoc: async (ref) => {
      if (docMode === 'wait') { const d = deferred(); docWaits.push({ uid: ref.id, d }); return d.promise; }
      if (docMode === 'fail') throw new Error('offline');
      return snap(docs[ref.id] || {});
    },
  },
  'firebase/auth': { onAuthStateChanged: (a, fn) => { authListeners.push(fn); return () => {}; } },
  '@/firebaseConfig': { auth, db: {} },
  'vue-router': { useRoute: () => route, useRouter: () => ({ push() {} }) },
  '@/utils/iap': { iapAvailable: () => true, ensureIapUser: async () => {}, refreshCustomerInfo: async () => false },
});

const pro = sr.load('composables/usePro.js');
const paid = sr.load('utils/clingAdPaid.js');
const admob = sr.load('utils/clingAdmob.js');
const ads = sr.load('utils/clingAds.js');
const rw = sr.load('utils/clingRewarded.js');
const elig = sr.load('composables/useAdEligibility.js');

// Remember the busy check the real layer registers, so resetting ad state doesn't weaken the test.
let layerBusy = () => false;
const realSetBusy = ads.setBusyCheck;

const node = (type, text = '') => ({ type, text, children: [], parent: null, props: {} });
const body = node('body');
const root = node('root');
const renderer = Vue.createRenderer({
  createElement: (t) => node(t), createText: (t) => node('#text', t), createComment: (t) => node('#comment', t),
  setText: (n, t) => { n.text = t; }, setElementText: (n, t) => { n.text = t; n.children = []; },
  parentNode: (n) => n.parent, nextSibling: (n) => (n.parent ? n.parent.children[n.parent.children.indexOf(n) + 1] || null : null),
  insert: (c, p, anchor) => {
    if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c);
    c.parent = p;
    const i = anchor ? p.children.indexOf(anchor) : -1;
    if (i >= 0) p.children.splice(i, 0, c); else p.children.push(c);
  },
  remove: (c) => { if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c); c.parent = null; },
  patchProp: (n, k, p, v) => { n.props[k] = v; }, querySelector: () => body,
});
const find = (n, pred, out = []) => { if (pred(n)) out.push(n); (n.children || []).forEach((c) => find(c, pred, out)); return out; };
const byTest = (id) => find(root, (n) => n.props['data-test'] === id).concat(find(body, (n) => n.props['data-test'] === id))[0];

const realError = console.error;
console.error = (...a) => { if (a[0] === 'pro check') return; realError(...a); };

let now = Date.now();
async function login(id) {
  auth.currentUser = id ? { uid: id } : null;
  pro.clearProCache();
  authListeners.forEach((fn) => fn(auth.currentUser));
  await tick();
}
function clearAds() { ads.adsState.value = { fullScreen: null, stopPrompt: false, pending: null }; }
function resetAds() { ads.__resetAdsForTests(() => now); realSetBusy(layerBusy); }

try {
  ads.setBusyCheck = (fn) => { layerBusy = fn || (() => false); realSetBusy(fn); };
} catch (e) { /* handled below */ }

(async () => {
  ok((await admob.initAdmob()) === null && countCall('initialize') === 0, '1: native SDK does not initialize before any paid-status gate exists');
  docMode = 'wait';
  const Layer = sr.load('components/ads/ClingAdLayer.vue').default;
  const Banner = sr.load('components/ads/ClingAdBanner.vue').default;
  const app = renderer.createApp({ render: () => Vue.h('div', [Vue.h(Layer), Vue.h(Banner, { slot: 0 })]) });
  app.mount(root);
  await tick();
  const gate = elig.useAdEligibility();

  ok(gate.status.value === 'unknown', '1: paid status starts unknown');
  ok(countCall('initialize') === 0 && countCall('showBanner') === 0, '1: mounted banner and layer load nothing before paid status resolves');
  ok(await admob.showLiveInterstitial() === 'cancelled', '1: interstitial is blocked before paid status resolves');
  ok(await admob.showLiveRewardedInterstitial(rw.rewardedInterstitialUnit()) === 'cancelled', '1: rewarded ad is blocked before paid status resolves');
  ads.noteTaskCreated(true); ads.noteTaskCreated(true); ads.noteTaskCreated(true);
  ok(!ads.flushPending() && ads.adsState.value.pending === 'tasks', '1: a pending milestone waits while paid status is unknown');

  ads.adsState.value = { ...ads.adsState.value, pending: null };
  docMode = 'auto';
  docWaits.splice(0).forEach(({ d }) => d.resolve(snap({})));
  await tick();
  ok(gate.status.value === 'unknown' && countCall('showBanner') === 0 && countCall('initialize') === 0, '1: Firestore free is not enough while RevenueCat is still pending');

  pro.setRcPro('free1', false);
  await tick();
  ok(gate.allows() && countCall('showBanner') === 1, '1: banner loads once both sources confirm a free user');
  ok(paid.readCachedPaid('free1') === false, '1: confirmed free state is cached');

  pro.setRcPro('free1', true, 'pro');
  await tick();
  ok(!gate.allows() && countCall('removeBanner') === 1, '1: a purchase removes the visible banner');
  ok(paid.lastKnownPaid('free1'), '1: purchase is remembered as paid');

  paid.rememberPaidState('payer', true);
  docMode = 'fail';
  await login('payer');
  paid.reportAdPaidSource('payer', 'rc', 'error');
  await tick();
  const bannersBefore = countCall('showBanner');
  ok(gate.status.value === 'paid' && !gate.allows(), '1: failed checks use the cached paid state');
  ok(countCall('showBanner') === bannersBefore, '1: cached payer gets no banner when checks fail');

  await login('unknown1');
  paid.reportAdPaidSource('unknown1', 'rc', 'error');
  await tick();
  ok(gate.status.value === 'unknown' && !gate.allows() && countCall('showBanner') === bannersBefore, '1: failed checks with no cache keep ads blocked');

  paid.rememberPaidState('cachedFree', false);
  await login('cachedFree');
  ok(!gate.allows(), '1: cached free state still waits for the current check to finish or fail');
  paid.reportAdPaidSource('cachedFree', 'rc', 'error');
  await tick();
  ok(gate.allows(), '1: cached free state is used after the checks fail');

  docMode = 'auto';
  docs.fsPro = { isPro: true, plan: 'pro_yearly', proExpiresAt: null };
  paid.reportAdPaidSource('fsPro', 'rc', 'free');
  await login('fsPro');
  ok(pro.proNow.value === true && !gate.allows(), '1: Firestore-only Pro user gets no ads');

  // --- 3 ---
  docMode = 'wait';
  pro.clearProCache();
  ok(pro.proNow.value === true, '3: clearing the Pro cache keeps a Firestore-only Pro user paid');
  const refreshing = pro.loadUserDoc(true);
  await tick();
  ok(pro.proNow.value === true && !gate.allows() && !ads.canShowFullScreen(), '3: user stays paid while the refresh is in flight');
  docWaits.splice(0).forEach(({ d }) => d.reject(new Error('offline')));
  await refreshing; await tick();
  ok(pro.proNow.value === true && !gate.allows(), '3: a failed refresh keeps the previous paid value');

  docMode = 'auto';
  docs.fsPro = {};
  pro.clearProCache();
  await pro.loadUserDoc(); await tick();
  ok(pro.proNow.value === false && gate.allows(), '3: a confirmed refresh can end Pro and allow ads');

  docs.fsPro = { isPro: true, plan: 'lifetime' };
  pro.clearProCache(); await pro.loadUserDoc(); await tick();
  docMode = 'wait';
  await login('free2');
  ok(pro.proNow.value === false && !gate.allows(), '3: a different signed-in user does not inherit the previous paid value and waits for its own check');
  docMode = 'auto';
  docWaits.splice(0).forEach(({ d }) => d.resolve(snap({})));
  pro.setRcPro('free2', false);
  await tick();
  await pro.loadUserDoc(true); await tick();
  ok(gate.allows(), '3: the new free user becomes eligible after resolution');

  // --- 2 ---
  const scenarios = [
    ['route change', () => { route.path = '/upcoming'; }],
    ['paywall route', () => { route.path = '/paywall'; }],
    ['modal open', () => { modal = true; }],
    ['background', () => { document.visibilityState = 'hidden'; }],
    ['purchase', () => { pro.setRcPro('free2', true, 'pro'); }],
  ];
  async function resetFree() {
    modal = false; route.path = '/home'; document.visibilityState = 'visible'; preload = null;
    if (pro.proNow.value) pro.setRcPro('free2', false);
    await tick();
    clearAds(); await tick();
    resetAds();
    rw.__resetRewardForTests();
    paid.rememberPaidState('free2', false);
    await tick();
  }
  for (const kind of ['interstitial', 'rewarded']) {
    for (const [name, change] of scenarios) {
      await resetFree();
      const before = countCall('showInterstitial') + countCall('showRewarded');
      const prepName = kind === 'interstitial' ? 'prepareInterstitial' : 'prepareRewarded';
      const prepBefore = countCall(prepName);
      preload = deferred();
      ads.adsState.value = { ...ads.adsState.value, fullScreen: kind === 'interstitial' ? 'time' : 'tasks' };
      await tick();
      if (kind === 'rewarded') { const yes = byTest('cn-reward-yes'); if (yes) yes.props.onClick(); await tick(); }
      const loaded = countCall(prepName) - prepBefore;
      change(); await tick();
      const p = preload; preload = null; p.resolve(); await tick();
      const showed = countCall('showInterstitial') + countCall('showRewarded') - before;
      ok(loaded > 0 && showed === 0 && rw.bonusMinutesToday() === 0, '2: ' + kind + ' does not show, and plays no fallback, after ' + name + ' during loading');
      ok(!ads.adsState.value.fullScreen, '2: ' + kind + ' cancelled by ' + name + ' clears the ad moment');
    }
  }

  await resetFree();
  let bi = countCall('showInterstitial');
  ads.adsState.value = { ...ads.adsState.value, fullScreen: 'time' }; await tick();
  ok(countCall('showInterstitial') === bi + 1, '2: interstitial still shows when the user remains eligible');
  await resetFree();
  let br = countCall('showRewarded');
  ads.adsState.value = { ...ads.adsState.value, fullScreen: 'tasks' }; await tick();
  byTest('cn-reward-yes').props.onClick(); await tick();
  await new Promise((r) => setTimeout(r, 20)); await tick();
  ok(countCall('showRewarded') === br + 1 && rw.bonusMinutesToday() === 5, '2: rewarded ad still shows and grants the reward when the user remains eligible');

  ok(await admob.showLiveInterstitial({ canShow: () => { throw new Error('x'); } }) === 'cancelled', '2: a throwing eligibility check blocks the ad');

  // --- 4 ---
  clearAds(); await tick();
  const G = ads.MIN_FULLSCREEN_GAP_MS;
  let t = 1000; ads.__resetAdsForTests(() => t);
  ok(ads.requestTimedPopup(), '4: first full-screen ad starts');
  // Keep the mounted layer from racing this state test by using the ad scheduler directly below.
  t += 60000; ads.closeFullScreen(true); ads.dismissStopPrompt();
  ok(!ads.requestTimedPopup(), '4: no ad immediately after closing');
  t += G - 1; ok(!ads.canShowFullScreen(), '4: the gap lasts until 3 minutes after closing');
  t += 1; ok(ads.canShowFullScreen(), '4: the next ad is allowed 3 minutes after closing');
  ads.requestTimedPopup(); t += 20000; ads.skipFullScreenAd();
  t += G - 20000; ok(!ads.canShowFullScreen(), '4: declining or skipping also restarts the gap');
  t += 20000; ok(ads.canShowFullScreen(), '4: skipped moment releases after the full gap');

  // --- 5 ---
  const path = require('path');
  const bridgePath = path.join(sr.src, 'utils/clingAdmob.js');
  const original = require.cache[bridgePath];
  delete require.cache[bridgePath];
  const fresh = sr.load('utils/clingAdmob.js');
  fresh.setAdPaidGate(() => true);
  initMode = 'hang';
  const inits = countCall('initialize');
  ok(await fresh.initAdmob({ timeoutMs: 20 }) === null, '5: SDK initialization times out');
  initMode = 'ok';
  ok(!!(await fresh.initAdmob({ timeoutMs: 20 })) && countCall('initialize') === inits + 2, '5: the next call retries and initializes after a timeout');
  require.cache[bridgePath] = original;

  app.unmount();
  console.log((count - fails) + '/' + count + ' passed');
  console.log(fails ? 'FAILED ' + fails : 'test-cling-ad-safety: ok');
  process.exit(fails ? 1 : 0);
})().catch((e) => { realError(e); process.exit(1); });
