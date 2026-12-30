// ClingNote AdMob bridge (native iOS only), added Dec 24 2026.
// Uses the real ClingNote iOS AdMob IDs (ADMOB_LIVE_IDS in clingAds.js). A browser / web preview cannot show a
// native AdMob ad, so there this module reports "unavailable" and the components keep the labelled TEST placeholder.
import { Capacitor } from '@capacitor/core';
import { isNativeIOS } from './platform.js';
import { ADMOB_LIVE_IDS } from './clingAds.js';

// Banner sits above the bottom tab bar (tab bar is ~64pt + safe area); the top bar holds the Free Apps button.
export const BANNER_BOTTOM_MARGIN = 68;
export const ADMOB_INIT_TIMEOUT_MS = 8000;

// Set by composables/useAdEligibility.js. Until it is set, no native ad loads.
let paidGate = null;
export function setAdPaidGate(fn) { paidGate = typeof fn === 'function' ? fn : null; }
function paidGateAllows() { try { return !!paidGate && paidGate() === true; } catch (e) { return false; } }
function allowed(canShow) {
  try { return paidGateAllows() && (!canShow || canShow() === true); } catch (e) { return false; }
}

/** True only inside the native iOS shell with the AdMob plugin compiled in. */
export function admobAvailable() {
  try { return isNativeIOS() && Capacitor.isPluginAvailable('AdMob'); } catch (e) { return false; }
}

let pluginPromise = null;
async function plugin() {
  if (!pluginPromise) pluginPromise = import('@capacitor-community/admob');
  return pluginPromise;
}

let initPromise = null;
/** Initialize the Google Mobile Ads SDK once. Resolves the AdMob plugin, or null if unavailable / failed / timed out. */
export async function initAdmob({ timeoutMs = ADMOB_INIT_TIMEOUT_MS } = {}) {
  if (!admobAvailable() || !paidGateAllows()) return null;
  try {
    if (!initPromise) {
      let timer = null;
      const started = (async () => {
        const mod = await plugin();
        if (!paidGateAllows()) throw new Error('AdMob initialization skipped: user is not confirmed free');
        await mod.AdMob.initialize({});
        return mod;
      })();
      const p = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('AdMob initialization timed out')), timeoutMs);
        started.then(resolve, reject);
      }).then(
        (mod) => { clearTimeout(timer); return mod; },
        (e) => {
          clearTimeout(timer);
          if (initPromise === p) { initPromise = null; pluginPromise = null; } // the next ad retries initialization
          throw e;
        },
      );
      initPromise = p;
    }
    const mod = await initPromise;
    return paidGateAllows() ? mod : null;
  } catch (e) { return null; }
}

/** Remove a visible banner now if the user is no longer confirmed free. */
export function hideLiveBannerIfBlocked() {
  if (paidGateAllows()) return bannerQueue;
  return enqueue();
}

/**
 * Preload + show a real interstitial with the live ClingNote interstitial ID.
 * Resolves 'dismissed' after the user closes a shown ad, 'cancelled' if the user became ineligible before showing,
 * or 'failed' if it could not load / show.
 */
export async function showLiveInterstitial({ timeoutMs = 8000, canShow = null } = {}) {
  if (!allowed(canShow)) return 'cancelled';
  const mod = await initAdmob();
  if (!mod) return allowed(canShow) ? 'failed' : 'cancelled';
  if (!allowed(canShow)) return 'cancelled';
  const { AdMob } = mod;
  const handles = [];
  const cleanup = () => { handles.forEach((h) => { try { h.remove(); } catch (e) { /* ignore */ } }); };
  try {
    const result = await new Promise((resolve) => {
      let shown = false; let done = false;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => { if (!shown) finish('failed'); }, timeoutMs);
      const add = (ev, fn) => AdMob.addListener(ev, fn).then((h) => { if (done) { try { h.remove(); } catch (e) { /* ignore */ } } else handles.push(h); }).catch(() => {});
      Promise.all([
        add('interstitialAdShowed', () => { shown = true; }),
        add('interstitialAdDismissed', () => finish(shown ? 'dismissed' : 'failed')),
        add('interstitialAdFailedToShow', () => finish('failed')),
      ]).then(() => {
        if (done) return null;
        if (!allowed(canShow)) { finish('cancelled'); return null; }
        return AdMob.prepareInterstitial({ adId: ADMOB_LIVE_IDS.iosInterstitial, isTesting: false, npa: true });
      })
        .then(() => {
          if (done) return null;
          if (!allowed(canShow)) { finish('cancelled'); return null; } // final check, right before show()
          return AdMob.showInterstitial();
        })
        .catch(() => finish('failed'));
    });
    return result;
  } catch (e) { return 'failed'; }
  finally { cleanup(); }
}

/**
 * Load + show a real rewarded interstitial (task-creation milestone reward). Resolves:
 *   'rewarded'    the ad opened and the user earned the reward,
 *   'dismissed'   the ad opened but was closed before the reward,
 *   'cancelled'   the user became ineligible before showing (no fallback ad),
 *   'not-opened'  it could not load / show / never opened (the caller may fall back to the plain interstitial).
 * "Opened" is taken from the Showed event only. Both waits are bounded, so this never hangs.
 */
export async function showLiveRewardedInterstitial(adId, { openTimeoutMs = 10000, closeTimeoutMs = 180000, canShow = null } = {}) {
  if (!adId) return 'not-opened';
  if (!allowed(canShow)) return 'cancelled';
  const mod = await initAdmob();
  if (!mod) return allowed(canShow) ? 'not-opened' : 'cancelled';
  if (!allowed(canShow)) return 'cancelled';
  const { AdMob } = mod;
  const { createRewardShowTracker } = await import('./clingRewarded.js');
  if (!allowed(canShow)) return 'cancelled';
  const tracker = createRewardShowTracker({ openTimeoutMs, closeTimeoutMs });
  const handles = [];
  const cleanup = () => { handles.forEach((h) => { try { h.remove(); } catch (e) { /* ignore */ } }); tracker.dispose(); };
  try {
    const add = (ev, fn) => AdMob.addListener(ev, fn).then((h) => handles.push(h)).catch(() => {});
    await Promise.race([
      Promise.all([
        add('onRewardedInterstitialAdShowed', () => tracker.opened()),
        add('onRewardedInterstitialAdReward', () => tracker.earned()),
        add('onRewardedInterstitialAdDismissed', () => tracker.dismissed()),
        add('onRewardedInterstitialAdFailedToShow', () => tracker.failedToShow()),
        add('onRewardedInterstitialAdFailedToLoad', () => tracker.failedToLoad()),
      ]),
      tracker.result(),
    ]);
    if (!tracker.isDone()) {
      if (!allowed(canShow)) tracker.cancel();
      else {
        AdMob.prepareRewardInterstitialAd({ adId, isTesting: false, npa: true })
          .then(() => {
            if (tracker.isDone()) return null;
            if (!allowed(canShow)) { tracker.cancel(); return null; } // final check, right before show()
            return AdMob.showRewardInterstitialAd();
          })
          .then((r) => { if (r) tracker.earned(); }) // resolves when the reward is earned; dismissal reports the result
          .catch(() => tracker.showRejected());
      }
    }
    return await tracker.result();
  } catch (e) { return tracker.wasOpened() ? 'dismissed' : 'not-opened'; }
  finally { cleanup(); }
}

// One native banner view exists; both inline banner slots share it (ref-counted).
let bannerUsers = 0;
let bannerShown = false;
let bannerQueue = Promise.resolve();

async function syncBanner() {
  const wanted = () => bannerUsers > 0 && paidGateAllows();
  try {
    if (!wanted()) {
      if (!bannerShown) return false;
      const mod = await plugin();
      await mod.AdMob.removeBanner();
      bannerShown = false;
      return false;
    }
    const mod = await initAdmob();
    if (!mod) return bannerShown;
    if (wanted() && !bannerShown) {
      await mod.AdMob.showBanner({ adId: ADMOB_LIVE_IDS.iosBanner, isTesting: false, npa: true, adSize: 'BANNER', position: 'BOTTOM_CENTER', margin: BANNER_BOTTOM_MARGIN });
      bannerShown = true;
      // The user became paid, signed out, or left while the banner was loading: remove it now.
      if (!wanted()) { await mod.AdMob.removeBanner(); bannerShown = false; }
    }
  } catch (e) { /* banner simply not shown */ }
  return bannerShown;
}
function enqueue() { bannerQueue = bannerQueue.then(syncBanner, syncBanner); return bannerQueue; }

/** An eligible native banner slot mounted / became eligible. Resolves true if the native banner is showing. */
export function acquireLiveBanner() { bannerUsers += 1; return enqueue(); }
/** A native banner slot unmounted / stopped being eligible. */
export function releaseLiveBanner() { bannerUsers = Math.max(0, bannerUsers - 1); return enqueue(); }
/** Retry a banner that is still wanted but did not show (SDK init timeout / failure). */
export function retryLiveBanner() { return bannerUsers > 0 && !bannerShown && paidGateAllows() ? enqueue() : Promise.resolve(bannerShown); }
export function __bannerUsers() { return bannerUsers; }

// ---- Daily first-open App Open ad (native iOS, @capacitor-community/admob 8.5.1 loadAppOpen / showAppOpen) ----
let appOpenLoaded = false;
let appOpenLoading = null;

/** Start loading the App Open ad (no-op if loaded / loading / not allowed). */
export function loadAppOpenAd(adId) {
  if (!adId || appOpenLoaded || appOpenLoading || !admobAvailable() || !paidGateAllows()) return appOpenLoading || Promise.resolve(appOpenLoaded);
  appOpenLoading = (async () => {
    try {
      const mod = await initAdmob();
      if (!mod || !paidGateAllows()) return false;
      await mod.AdMob.loadAppOpen({ adId });
      appOpenLoaded = true;
      return true;
    } catch (e) { appOpenLoaded = false; return false; }
    finally { appOpenLoading = null; }
  })();
  return appOpenLoading;
}
export function isAppOpenAdLoaded() { return appOpenLoaded; }

/**
 * Show the loaded App Open ad. Resolves true only when the plugin's appOpenAdOpened event fired.
 * canShow is checked right before showAppOpen. Never rejects.
 */
export async function showAppOpenAd(adId, { canShow = null, onOpened = null, openTimeoutMs = 5000, closeTimeoutMs = 180000 } = {}) {
  if (!adId || !appOpenLoaded) return { opened: false, closed: true };
  if (!allowed(canShow)) return { opened: false, closed: true };
  let mod = null;
  try { mod = await plugin(); } catch (e) { return { opened: false, closed: true }; }
  const { AdMob } = mod;
  const handles = [];
  let opened = false;
  let ended = false;
  let endResolve = null;
  const endPromise = new Promise((r) => { endResolve = r; });
  const end = () => { if (ended) return; ended = true; appOpenLoaded = false; endResolve(); };
  const removeAll = () => { handles.forEach((h) => { try { h.remove(); } catch (e) { /* ignore */ } }); handles.length = 0; };
  try {
    const add = (ev, fn) => AdMob.addListener(ev, fn).then((h) => { if (ended) { try { h.remove(); } catch (e) { /* ignore */ } } else handles.push(h); }).catch(() => {});
    await Promise.all([
      add('appOpenAdOpened', () => {
        if (opened) return;
        opened = true;
        // Persist immediately: iOS may terminate the app while the ad is still open.
        try { if (onOpened) Promise.resolve(onOpened()).catch(() => {}); } catch (e) { /* ignore */ }
      }),
      add('appOpenAdClosed', end),
      add('appOpenAdFailedToShow', end),
    ]);
    if (!allowed(canShow)) { ended = true; removeAll(); return { opened: false, closed: true }; }
    appOpenLoaded = false; // consumed by this show
    AdMob.showAppOpen({ adId }).catch(() => end());
    // Wait for the opened event, bounded.
    const t0 = Date.now();
    while (!opened && !ended && Date.now() - t0 < openTimeoutMs) await new Promise((r) => setTimeout(r, 50));
    if (!opened && !ended) {
      // Not opened in time: report not opened, but keep watching. If it opens late, the caller is told via
      // the returned promise chain? Instead keep the lock: wait for close/fail (bounded) before reporting closed.
      const t1 = Date.now();
      while (!ended && Date.now() - t1 < closeTimeoutMs) await new Promise((r) => setTimeout(r, 100));
      const wasEnded = ended;
      ended = true;
      removeAll();
      return { opened, closed: wasEnded };
    }
    if (opened && !ended) {
      // Hold until the ad closes so the shared lock is not freed while it is on screen.
      const t2 = Date.now();
      while (!ended && Date.now() - t2 < closeTimeoutMs) await new Promise((r) => setTimeout(r, 100));
    }
    const wasEnded = ended;
    ended = true;
    removeAll();
    return { opened, closed: wasEnded || opened === false };
  } catch (e) {
    ended = true;
    removeAll();
    return { opened, closed: true };
  }
}
