// Daily first-open App Open ad rules for ClingNote (Dec 30 2026). Pure logic + an injectable runner.
//   - once per local calendar day, on the first open / foreground of that day (cold start included)
//   - free users only (shared ad gate in composables/useAdEligibility.js), rechecked right before show
//   - never on the first launch after install, never during the tutorial / onboarding / paywall / sign-in, and only
//     after the paywall has been dismissed at least once
//   - shares the full-screen lock + gap with the interstitial / rewarded interstitial (utils/clingAds.js)
//   - load timeout: skip and continue, never block launch; retry on the next foreground the same day if never shown
//   - skip while a deep link, purchase / restore, or share sheet is in progress
//   - the day is marked used only when the ad actually OPENED (appOpenAdOpened)

export const APP_OPEN_LOAD_TIMEOUT_MS = 4000;
export const EXTERNAL_ACTIVITY_GRACE_MS = 3000;

export const DAILY_APP_OPEN_KEYS = Object.freeze({
  shownDay: 'clingnote.appOpen.shownDay.v1',
  launched: 'clingnote.appOpen.launched.v1',
  firstSessionDone: 'clingnote.appOpen.firstSessionDone.v1',
});

/** Real ClingNote iOS App Open unit, created in AdMob Dec 30 2026. */
export const CLINGNOTE_APP_OPEN_AD_UNIT = 'ca-app-pub-3201106649415125/6479217087';
/** Google's official iOS App Open TEST unit (development builds only). */
export const IOS_TEST_APP_OPEN_AD_UNIT = 'ca-app-pub-3940256099942544/5575463023';

/** Production unit in release builds; Google test unit only in development builds. Empty if the live unit is unset. */
export function appOpenUnitId({ dev = false, live = CLINGNOTE_APP_OPEN_AD_UNIT } = {}) {
  if (dev) return IOS_TEST_APP_OPEN_AD_UNIT;
  const id = String(live || '').trim();
  if (!/^ca-app-pub-\d+\/\d+$/.test(id) || id.startsWith('ca-app-pub-3940256099942544/')) return '';
  return id;
}

/** Local calendar day, e.g. "2026-12-30". */
export function localDayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

const SENSITIVE_ROUTES = /^\/(login|welcome|landing|onboarding|paywall|pro\/|register|terms|privacy(?:-policy)?|support|gate)(\/|$|\?)/;
export function isSensitiveAppOpenRoute(path) {
  const p = String(path || '');
  if (!p || p === '/') return true; // entry route is still redirecting
  return SENSITIVE_ROUTES.test(p);
}

/** Returns the reason to skip, or null when the ad may be loaded / shown. */
export function dailyAppOpenSkip(s) {
  if (s.shownDay && s.shownDay === s.today) return 'already-shown-today';
  if (s.firstSession) return 'first-launch';
  if (!s.onboardingComplete) return 'onboarding';
  if (!s.paywallDismissed) return 'paywall-not-dismissed';
  if (isSensitiveAppOpenRoute(s.pathname)) return 'sensitive-route';
  if (!s.adsAllowed) return 'paid';
  if (s.externalActivity) return 'external-activity';
  if (s.fullScreenBusy) return 'other-ad';
  if (s.inCooldown) return 'cooldown';
  return null;
}

/**
 * deps: storage {getItem,setItem} (sync or async), now, onboardingComplete, onboardingKnown?, pathname, adsAllowed,
 * externalActivity, fullScreenBusy, inCooldown, acquire, release(shown), load (start loading), isLoaded, show (resolves
 * true only on the OPENED event), supported?, loadTimeoutMs, pollMs.
 */
export function createDailyAppOpenRunner(deps) {
  const now = deps.now || (() => new Date());
  const loadTimeoutMs = deps.loadTimeoutMs ?? APP_OPEN_LOAD_TIMEOUT_MS;
  const pollMs = deps.pollMs ?? 100;
  let running = false;
  let retryQueued = false;
  let sessionStarted = false;
  let firstSession = false;

  async function get(k) { try { return await deps.storage.getItem(k); } catch (e) { return null; } }
  async function set(k, v) { try { await deps.storage.setItem(k, v); } catch (e) { /* storage blocked */ } }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function onboardingNow() { try { return !!(await deps.onboardingComplete()); } catch (e) { return false; } }

  /** Call once per process start. Fresh install = not launched before and tutorial not finished. */
  async function startSession(onboardingCompleteNow, paywallDismissedNow) {
    if (sessionStarted) return firstSession;
    sessionStarted = true;
    const launched = await get(DAILY_APP_OPEN_KEYS.launched);
    const done = await get(DAILY_APP_OPEN_KEYS.firstSessionDone);
    if (done === '1') firstSession = false;
    else if (launched === '1') firstSession = true;
    else {
      const existing = !!onboardingCompleteNow || !!paywallDismissedNow;
      firstSession = !existing;
      if (existing) await set(DAILY_APP_OPEN_KEYS.firstSessionDone, '1');
    }
    await set(DAILY_APP_OPEN_KEYS.launched, '1');
    return firstSession;
  }

  /** The app went to the background: the first launch session (if any) is over. */
  async function noteBackground() {
    if (!sessionStarted || !firstSession) return;
    firstSession = false;
    await set(DAILY_APP_OPEN_KEYS.firstSessionDone, '1');
  }

  async function snapshot() {
    let paywallDismissed = false;
    try { paywallDismissed = !!(await deps.paywallDismissed()); } catch (e) { paywallDismissed = false; }
    return {
      shownDay: await get(DAILY_APP_OPEN_KEYS.shownDay),
      today: localDayKey(now()),
      firstSession,
      onboardingComplete: await onboardingNow(),
      paywallDismissed,
      pathname: deps.pathname(),
      adsAllowed: !!deps.adsAllowed(),
      externalActivity: !!deps.externalActivity(),
      fullScreenBusy: !!deps.fullScreenBusy(),
      inCooldown: !!deps.inCooldown(),
    };
  }

  /** Try to show today's app-open ad. Never throws; never blocks launch. */
  async function attempt() {
    if (running) return { shown: false, reason: 'busy' };
    running = true;
    let held = false;
    try {
      if (deps.supported && !deps.supported()) return { shown: false, reason: 'unsupported' };
      if (!sessionStarted) {
        const knownDeadline = Date.now() + loadTimeoutMs;
        while (deps.onboardingKnown && !deps.onboardingKnown() && Date.now() < knownDeadline) await sleep(pollMs);
        // Auth / account state still unknown: don't record this start as a first launch. Try again next attempt.
        if (deps.onboardingKnown && !deps.onboardingKnown()) return { shown: false, reason: 'onboarding' };
        let pw = false;
        try { pw = !!(await deps.paywallDismissed()); } catch (e) { pw = false; }
        await startSession(await onboardingNow(), pw);
      }
      const deadline = Date.now() + loadTimeoutMs;
      let snap = await snapshot();
      let skip = dailyAppOpenSkip(snap);
      while ((skip === 'sensitive-route' || skip === 'onboarding') && Date.now() < deadline) {
        await sleep(pollMs);
        snap = await snapshot();
        skip = dailyAppOpenSkip(snap);
      }
      if (deps.refreshAdsAllowed && (skip === null || skip === 'paid')) {
        let fresh = false;
        try { fresh = (await deps.refreshAdsAllowed()) === true; } catch (e) { fresh = false; }
        snap = await snapshot();
        skip = dailyAppOpenSkip(snap);
        if (!fresh && !skip) skip = 'paid';
      }
      if (skip) return { shown: false, reason: skip };

      deps.load();
      // The ad gets its own full load window, independent of the routing / onboarding wait above.
      const loadDeadline = Date.now() + loadTimeoutMs;
      while (!deps.isLoaded() && Date.now() < loadDeadline) await sleep(pollMs);
      if (!deps.isLoaded()) return { shown: false, reason: 'timeout' };

      let freshBeforeShow = true;
      if (deps.refreshAdsAllowed) {
        try { freshBeforeShow = (await deps.refreshAdsAllowed()) === true; } catch (e) { freshBeforeShow = false; }
      }
      snap = await snapshot();
      skip = dailyAppOpenSkip(snap);
      if (!freshBeforeShow && !skip) skip = 'paid';
      if (skip) return { shown: false, reason: skip };
      if (!deps.acquire()) return { shown: false, reason: 'other-ad' };
      held = true;
      if (deps.inCooldown()) return { shown: false, reason: 'cooldown' };

      let opened = false;
      // show() resolves { opened, closed } once the ad has closed (or failed). A plain boolean means it opened and closed.
      let closed = true;
      try {
        const r = await deps.show();
        if (r && typeof r === 'object') { opened = !!r.opened; closed = r.closed !== false; }
        else opened = !!r;
      } catch (e) { opened = false; }
      if (opened) await set(DAILY_APP_OPEN_KEYS.shownDay, localDayKey(now()));
      // The lock is released only once the ad has closed (show() waits for the close), so it never frees while on screen.
      deps.release(opened);
      held = false;
      return opened ? { shown: true, reason: 'shown' } : { shown: false, reason: 'not-opened' };
    } catch (e) {
      return { shown: false, reason: 'not-opened' };
    } finally {
      if (held) { try { deps.release(false); } catch (e) { /* ignore */ } }
      running = false;
      if (retryQueued) {
        retryQueued = false;
        setTimeout(() => { void attempt(); }, 0);
      }
    }
  }

  async function markOpened() { await set(DAILY_APP_OPEN_KEYS.shownDay, localDayKey(now())); }
  async function requestRetry() {
    if (running) { retryQueued = true; return { shown: false, reason: 'busy' }; }
    return attempt();
  }

  return { attempt, requestRetry, markOpened, startSession, noteBackground, isFirstSession: () => firstSession };
}

// ---- External activity (deep link, purchase / restore, share sheet) ----
let externalCount = 0;
let externalUntil = 0;
let lastDeepLinkAt = 0;
export function beginExternalActivity() {
  externalCount++;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    externalCount = Math.max(0, externalCount - 1);
    externalUntil = Date.now() + EXTERNAL_ACTIVITY_GRACE_MS;
  };
}
export function noteDeepLink() { lastDeepLinkAt = Date.now(); }
export function externalActivityInProgress(t = Date.now()) {
  return externalCount > 0 || t < externalUntil || (lastDeepLinkAt > 0 && t - lastDeepLinkAt < EXTERNAL_ACTIVITY_GRACE_MS + 5000);
}
export function __resetExternalActivityForTests() { externalCount = 0; externalUntil = 0; lastDeepLinkAt = 0; }
