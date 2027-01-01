// Daily first-open App Open ad (ClingNote). Run: node scripts/test-cling-daily-app-open.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLINGNOTE_APP_OPEN_AD_UNIT,
  DAILY_APP_OPEN_KEYS,
  IOS_TEST_APP_OPEN_AD_UNIT,
  __resetExternalActivityForTests,
  appOpenUnitId,
  beginExternalActivity,
  createDailyAppOpenRunner,
  externalActivityInProgress,
  isSensitiveAppOpenRoute,
  localDayKey,
  noteDeepLink,
} from '../src/utils/clingDailyAppOpen.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (p) => fs.readFileSync(path.join(here, '..', p), 'utf8');
let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('ok   ' + name); } catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
}

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, v); } };
}
const EXISTING = { [DAILY_APP_OPEN_KEYS.launched]: '1', [DAILY_APP_OPEN_KEYS.firstSessionDone]: '1' };

function harness(opts = {}) {
  const store = memStore(opts.store ?? EXISTING);
  const state = {
    day: opts.day ?? new Date(2026, 11, 30, 8, 0, 0),
    paid: !!opts.paid,
    route: opts.route ?? '/home',
    onboarded: opts.onboarded ?? true,
    paywall: opts.paywall ?? true,
    loaded: false,
    loadStarted: false,
    cooldown: !!opts.cooldown,
    busy: !!opts.busy,
    external: !!opts.external,
    lock: false,
    shows: 0,
    releases: [],
  };
  const loadAfter = opts.loadAfterMs === undefined ? 10 : opts.loadAfterMs;
  const deps = {
    storage: store,
    now: () => state.day,
    onboardingComplete: () => state.onboarded,
    paywallDismissed: () => state.paywall,
    pathname: () => state.route,
    adsAllowed: () => !state.paid,
    externalActivity: () => state.external,
    fullScreenBusy: () => state.busy,
    inCooldown: () => state.cooldown,
    acquire: () => { if (state.lock || state.busy) return false; state.lock = true; return true; },
    release: (shown) => { state.lock = false; state.releases.push(shown); if (shown) state.cooldown = true; },
    load: () => { if (state.loaded || state.loadStarted || loadAfter == null) return; state.loadStarted = true; setTimeout(() => { state.loaded = true; }, loadAfter); },
    isLoaded: () => state.loaded,
    show: async () => { state.shows++; const opened = opts.opens ?? true; return opened; },
    loadTimeoutMs: 300,
    pollMs: 10,
  };
  return { store, state, deps, runner: createDailyAppOpenRunner(deps) };
}

await test('local day key uses the local calendar day', () => {
  assert.equal(localDayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});

await test('first open of the day shows the ad; a second open the same day does not', async () => {
  const h = harness();
  assert.deepEqual(await h.runner.attempt(), { shown: true, reason: 'shown' });
  assert.equal(h.store.m.get(DAILY_APP_OPEN_KEYS.shownDay), '2026-12-30');
  h.state.cooldown = false;
  const b = await h.runner.attempt();
  assert.equal(b.reason, 'already-shown-today');
  assert.equal(h.state.shows, 1);
});

await test('the next day shows it again', async () => {
  const h = harness();
  await h.runner.attempt();
  h.state.cooldown = false;
  h.state.day = new Date(2026, 11, 31, 7, 0);
  assert.equal((await h.runner.attempt()).shown, true);
  assert.equal(h.store.m.get(DAILY_APP_OPEN_KEYS.shownDay), '2026-12-31');
});

await test('a paid user sees no ad, and paid status is rechecked right before showing', async () => {
  const p = harness({ paid: true });
  assert.equal((await p.runner.attempt()).reason, 'paid');
  const h = harness({ loadAfterMs: 50 });
  const pending = h.runner.attempt();
  setTimeout(() => { h.state.paid = true; }, 20);
  assert.equal((await pending).reason, 'paid');
  assert.equal(h.state.shows, 0);
});

await test('the first launch after install shows no ad; after the first session ends it can', async () => {
  const h = harness({ store: { [DAILY_APP_OPEN_KEYS.launched]: '1' } });
  assert.equal((await h.runner.attempt()).reason, 'first-launch');
  await h.runner.noteBackground();
  assert.equal((await h.runner.attempt()).shown, true);
  const fresh = harness({ store: {}, onboarded: false, paywall: false });
  assert.equal((await fresh.runner.attempt()).shown, false);
  assert.equal(fresh.runner.isFirstSession(), true);
});

await test('an existing user updating the app is not treated as a first launch', async () => {
  const h = harness({ store: {} });
  assert.equal((await h.runner.attempt()).shown, true);
});

await test('onboarding, tutorial and paywall show no ad', async () => {
  for (const route of ['/welcome', '/onboarding', '/paywall', '/login', '/']) {
    const h = harness({ route });
    const a = await h.runner.attempt();
    assert.equal(a.shown, false, route);
    assert.equal(a.reason, 'sensitive-route', route);
  }
  assert.equal((await harness({ onboarded: false }).runner.attempt()).reason, 'onboarding');
  assert.equal((await harness({ paywall: false }).runner.attempt()).reason, 'paywall-not-dismissed');
  assert.equal(isSensitiveAppOpenRoute('/home'), false);
});

await test('cooldown or another full-screen ad means no app-open ad (this attempt only)', async () => {
  const c = harness({ cooldown: true });
  assert.equal((await c.runner.attempt()).reason, 'cooldown');
  c.state.cooldown = false;
  assert.equal((await c.runner.attempt()).shown, true);
  assert.equal((await harness({ busy: true }).runner.attempt()).reason, 'other-ad');
});

await test('a load timeout continues without the ad and does not mark the day', async () => {
  const h = harness({ loadAfterMs: null });
  const a = await h.runner.attempt();
  assert.equal(a.reason, 'timeout');
  assert.equal(h.store.m.get(DAILY_APP_OPEN_KEYS.shownDay), undefined);
  h.state.loaded = true;
  assert.equal((await h.runner.attempt()).shown, true);
});

await test('the day is only marked when the ad opened', async () => {
  const h = harness({ opens: false });
  assert.equal((await h.runner.attempt()).reason, 'not-opened');
  assert.equal(h.store.m.get(DAILY_APP_OPEN_KEYS.shownDay), undefined);
  assert.deepEqual(h.state.releases, [false]);
});

await test('no ad while a deep link, purchase or share sheet is in progress', async () => {
  assert.equal((await harness({ external: true }).runner.attempt()).reason, 'external-activity');
  __resetExternalActivityForTests();
  const end = beginExternalActivity();
  assert.equal(externalActivityInProgress(), true);
  end();
  __resetExternalActivityForTests();
  noteDeepLink();
  assert.equal(externalActivityInProgress(), true);
  __resetExternalActivityForTests();
});

await test('unit IDs: real ClingNote App Open unit in release, Google test unit only in development', () => {
  assert.equal(CLINGNOTE_APP_OPEN_AD_UNIT, 'ca-app-pub-3201106649415125/6479217087');
  assert.equal(appOpenUnitId({ dev: false }), 'ca-app-pub-3201106649415125/6479217087');
  assert.equal(appOpenUnitId({ dev: true }), IOS_TEST_APP_OPEN_AD_UNIT);
  assert.equal(appOpenUnitId({ dev: false, live: '' }), '');
  assert.equal(appOpenUnitId({ dev: false, live: IOS_TEST_APP_OPEN_AD_UNIT }), '');
});

await test('wiring: plugin App Open API, shared lock, opened event, installed from App.vue, no UI added', () => {
  const admob = src('src/utils/clingAdmob.js');
  assert.match(admob, /loadAppOpen\(/);
  assert.match(admob, /showAppOpen\(/);
  assert.match(admob, /appOpenAdOpened/);
  assert.match(src('src/utils/clingAds.js'), /appOpenHeld/);
  const app = src('src/App.vue');
  assert.match(app, /installDailyAppOpen/);
  assert.doesNotMatch(app.split('<script')[0], /app-open|AppOpen/i);
  assert.match(src('src/utils/clingAppOpenController.js'), /confirmedFree/);
});


await test('review: unknown account state is not recorded as a first launch', async () => {
  const h = harness({ store: {} });
  let known = false;
  h.deps.onboardingKnown = () => known;
  h.deps.onboardingComplete = () => true;
  h.deps.paywallDismissed = () => true;
  const r1 = await h.runner.attempt();
  assert.equal(r1.reason, 'onboarding');
  assert.equal(h.store.m.get(DAILY_APP_OPEN_KEYS.launched), undefined);
  known = true;
  const r2 = await h.runner.attempt();
  assert.equal(r2.shown, true, JSON.stringify(r2));
});

await test('review: /privacy-policy is a sensitive route', () => {
  assert.equal(isSensitiveAppOpenRoute('/privacy-policy'), true);
  assert.equal(isSensitiveAppOpenRoute('/privacy'), true);
});

await test('review: lock stays held until the ad reports closed', async () => {
  const h = harness({});
  h.deps.show = async () => { h.state.shows++; assert.equal(h.state.lock, true); return { opened: true, closed: true }; };
  const r = await h.runner.attempt();
  assert.equal(r.shown, true);
  assert.deepEqual(h.state.releases, [true]);
});

await test('review wiring: cold-start account known, remote paywallSeenAt, confirmed-free gate, purchase hold in iap', () => {
  const c = src('src/utils/clingAppOpenController.js');
  assert.match(c, /onboardingKnown/);
  assert.match(c, /authStateReady/);
  assert.match(c, /paywallSeenAt/);
  assert.match(src('src/App.vue'), /confirmedFree: \(\) => appOpenEligibility\.appOpenFree\(\)/);
  assert.match(src('src/utils/clingAdPaid.js'), /export function confirmedFreeThisSession/);
  const iap = src('src/utils/iap.js');
  assert.match(iap, /beginExternalActivity\(\)/);
  assert.doesNotMatch(src('src/utils/clingAdmob.js'), /180000\)\);/);
});

await test('round 2: day is marked when the ad opens, before it closes', async () => {
  const h = harness({});
  let markedWhileOpen = null;
  h.deps.show = async () => {
    h.state.shows++;
    await h.runner.markOpened();
    markedWhileOpen = h.store.m.get(DAILY_APP_OPEN_KEYS.shownDay);
    assert.equal(h.state.lock, true);
    return { opened: true, closed: true };
  };
  const r = await h.runner.attempt();
  assert.equal(r.shown, true);
  assert.equal(markedWhileOpen, '2026-12-30');
  assert.match(src('src/utils/clingAppOpenController.js'), /onOpened: \(\) => runner\.markOpened\(\)/);
  assert.match(src('src/utils/clingAdmob.js'), /if \(onOpened\)/);
});

await test('round 2: offline or stale entitlement data shows no ad; resolved paid status retries', async () => {
  const h = harness({});
  h.deps.refreshAdsAllowed = async () => false;
  assert.equal((await h.runner.attempt()).reason, 'paid');
  assert.equal(h.state.shows, 0);

  const g = harness({});
  let n = 0;
  g.deps.refreshAdsAllowed = async () => { n++; return n === 1; };
  assert.equal((await g.runner.attempt()).reason, 'paid');
  assert.equal(g.state.shows, 0);

  const q = harness({ paid: true });
  const first = q.runner.attempt();
  assert.equal((await q.runner.requestRetry()).reason, 'busy');
  await first;
  q.state.paid = false;
  for (let i = 0; i < 50 && q.state.shows === 0; i++) await new Promise((r) => setTimeout(r, 10));

  const iap = src('src/utils/iap.js');
  const fn = iap.slice(iap.indexOf('export async function freshAppOpenRevenueCatFree'));
  assert.ok(fn.indexOf('invalidateCustomerInfoCache()') >= 0 && fn.indexOf('invalidateCustomerInfoCache()') < fn.indexOf('Purchases.getCustomerInfo()'));
  assert.match(src('src/composables/useAdEligibility.js'), /getDocFromServer/);
  assert.match(src('src/utils/clingAppOpenController.js'), /if \(remoteReads\[uid\]\) return remoteReads\[uid\]/);
  assert.match(src('src/App.vue'), /subscribePaidStatus:/);
});

console.log(pass + '/' + (pass + fail) + ' passed');
if (fail) process.exit(1);
