// ClingNote AdMob bridge (native iOS only), added Dec 24 2026.
// Uses the real ClingNote iOS AdMob IDs (ADMOB_LIVE_IDS in clingAds.js). A browser / web preview cannot show a
// native AdMob ad, so there this module reports "unavailable" and the components keep the labelled TEST placeholder.
import { Capacitor } from '@capacitor/core';
import { isNativeIOS } from './platform.js';
import { ADMOB_LIVE_IDS } from './clingAds.js';

// Banner sits above the bottom tab bar (tab bar is ~64pt + safe area); the top bar holds the Free Apps button.
export const BANNER_BOTTOM_MARGIN = 68;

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
/** Initialize the Google Mobile Ads SDK once. Resolves the AdMob plugin, or null if unavailable / failed. */
export async function initAdmob() {
  if (!admobAvailable()) return null;
  try {
    const mod = await plugin();
    if (!initPromise) initPromise = mod.AdMob.initialize({}).catch((e) => { initPromise = null; throw e; });
    await initPromise;
    return mod;
  } catch (e) { return null; }
}

/**
 * Preload + show a real interstitial with the live ClingNote interstitial ID.
 * Resolves 'dismissed' after the user closes a shown ad, or 'failed' if it could not load / show.
 */
export async function showLiveInterstitial({ timeoutMs = 8000 } = {}) {
  const mod = await initAdmob();
  if (!mod) return 'failed';
  const { AdMob } = mod;
  const handles = [];
  const cleanup = () => { handles.forEach((h) => { try { h.remove(); } catch (e) { /* ignore */ } }); };
  try {
    const result = await new Promise((resolve) => {
      let shown = false; let done = false;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      const timer = setTimeout(() => { if (!shown) finish('failed'); }, timeoutMs);
      const add = (ev, fn) => AdMob.addListener(ev, fn).then((h) => handles.push(h)).catch(() => {});
      Promise.all([
        add('interstitialAdShowed', () => { shown = true; }),
        add('interstitialAdDismissed', () => finish(shown ? 'dismissed' : 'failed')),
        add('interstitialAdFailedToShow', () => finish('failed')),
      ]).then(() => AdMob.prepareInterstitial({ adId: ADMOB_LIVE_IDS.iosInterstitial, isTesting: false, npa: true }))
        .then(() => { if (!done) return AdMob.showInterstitial(); })
        .catch(() => finish('failed'));
    });
    return result;
  } catch (e) { return 'failed'; }
  finally { cleanup(); }
}

// One native banner view exists; both inline banner slots share it (ref-counted).
let bannerUsers = 0;
let bannerShown = false;
let bannerQueue = Promise.resolve();

async function syncBanner() {
  const mod = await initAdmob();
  if (!mod) return false;
  const want = bannerUsers > 0;
  try {
    if (want && !bannerShown) {
      await mod.AdMob.showBanner({ adId: ADMOB_LIVE_IDS.iosBanner, isTesting: false, npa: true, adSize: 'BANNER', position: 'BOTTOM_CENTER', margin: BANNER_BOTTOM_MARGIN });
      bannerShown = true;
    } else if (!want && bannerShown) {
      await mod.AdMob.removeBanner();
      bannerShown = false;
    }
  } catch (e) { /* banner simply not shown */ }
  return bannerShown;
}
function enqueue() { bannerQueue = bannerQueue.then(syncBanner, syncBanner); return bannerQueue; }

/** An eligible native banner slot mounted / became eligible. Resolves true if the native banner is showing. */
export function acquireLiveBanner() { bannerUsers += 1; return enqueue(); }
/** A native banner slot unmounted / stopped being eligible. */
export function releaseLiveBanner() { bannerUsers = Math.max(0, bannerUsers - 1); return enqueue(); }
export function __bannerUsers() { return bannerUsers; }
