// Daily first-open App Open ad for ClingNote (native iOS only). Rules: utils/clingDailyAppOpen.js.
// Invisible: renders nothing and adds no UI. Free users only; never blocks launch.
import { Capacitor } from '@capacitor/core';
import { isNativeIOS } from './platform.js';
import { hasSeenTutorial, hasSeenPaywallLocal } from './entryGuard.js';
import {
  acquireAppOpenFullScreen,
  appOpenInGap,
  appOpenOtherFullScreenShowing,
  releaseAppOpenFullScreen,
} from './clingAds.js';
import { admobAvailable, isAppOpenAdLoaded, loadAppOpenAd, showAppOpenAd } from './clingAdmob.js';
import {
  appOpenUnitId,
  createDailyAppOpenRunner,
  externalActivityInProgress,
  noteDeepLink,
} from './clingDailyAppOpen.js';

const ls = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };
const storage = {
  getItem: (k) => { try { return ls()?.getItem(k) ?? null; } catch (e) { return null; } },
  setItem: (k, v) => { try { ls()?.setItem(k, v); } catch (e) { /* ignore */ } },
};

let installed = false;

// Account state for the first-launch decision: auth resolved, and (if signed in) the remote paywall record read.
let authReady = false;
const remotePaywall = {}; // uid -> { known, seen }
const remoteReads = {}; // uid -> in-flight read

async function readRemotePaywall(uid) {
  if (!uid || (remotePaywall[uid] && remotePaywall[uid].known)) return;
  if (remoteReads[uid]) return remoteReads[uid];
  remoteReads[uid] = fetchRemotePaywall(uid).finally(() => { delete remoteReads[uid]; });
  return remoteReads[uid];
}

async function fetchRemotePaywall(uid) {
  try {
    const [{ doc, getDoc }, { db }] = await Promise.all([import('firebase/firestore'), import('@/firebaseConfig')]);
    const snap = await Promise.race([
      getDoc(doc(db, 'users', uid)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
    ]);
    const d = snap && snap.exists() ? snap.data() : null;
    remotePaywall[uid] = { known: true, seen: !!(d && d.paywallSeenAt) };
  } catch (e) {
    // Read failed: stay unknown so this start is not recorded as a first launch; retried on the next attempt.
  }
}

/**
 * router: vue-router instance.
 * confirmedFree(): true only when successful checks THIS session confirmed the user is free.
 * currentUid(): signed-in uid or null.
 */
export async function installDailyAppOpen({ router, confirmedFree, refreshConfirmedFree, subscribePaidStatus, currentUid }) {
  if (installed || !isNativeIOS() || !admobAvailable()) return null;
  installed = true;
  const unit = appOpenUnitId({ dev: process.env.NODE_ENV !== 'production' });
  if (!unit) return null;
  const { App } = await import('@capacitor/app');
  const { auth } = await import('@/firebaseConfig');

  const path = () => { try { return router.currentRoute.value.path; } catch (e) { return ''; } };
  const uid = () => { try { return currentUid() || (auth.currentUser && auth.currentUser.uid) || null; } catch (e) { return null; } };
  const freeNow = () => { try { return typeof confirmedFree === 'function' && confirmedFree() === true; } catch (e) { return false; } };

  try {
    if (typeof auth.authStateReady === 'function') auth.authStateReady().then(() => { authReady = true; }).catch(() => { authReady = true; });
    else {
      const { onAuthStateChanged } = await import('firebase/auth');
      const off = onAuthStateChanged(auth, () => { authReady = true; try { off(); } catch (e) { /* ignore */ } });
    }
  } catch (e) { authReady = true; }

  const ensureRemote = () => { const id = uid(); if (authReady && id && !hasSeenPaywallLocal(id)) void readRemotePaywall(id); };
  const accountKnown = () => {
    if (!authReady) return false;
    const id = uid();
    if (!id) return true; // signed out: local tutorial state decides
    if (hasSeenPaywallLocal(id)) return true;
    return !!(remotePaywall[id] && remotePaywall[id].known);
  };

  // A signed-in account finished the tutorial (it comes before sign-in), even after a reinstall wiped local storage.
  const onboardingComplete = () => !!uid() || hasSeenTutorial();
  const paywallDismissed = () => {
    const id = uid();
    if (!id) return false;
    if (hasSeenPaywallLocal(id)) return true;
    const r = remotePaywall[id];
    return !!(r && r.seen);
  };

  const runner = createDailyAppOpenRunner({
    storage,
    supported: () => !!unit,
    onboardingComplete,
    onboardingKnown: () => { ensureRemote(); return accountKnown(); },
    paywallDismissed,
    pathname: path,
    adsAllowed: () => freeNow(),
    refreshAdsAllowed: async () => {
      try { return typeof refreshConfirmedFree === 'function' && (await refreshConfirmedFree()) === true; } catch (e) { return false; }
    },
    externalActivity: () => externalActivityInProgress(),
    fullScreenBusy: () => appOpenOtherFullScreenShowing(),
    inCooldown: () => appOpenInGap(),
    acquire: () => acquireAppOpenFullScreen(),
    release: (shown) => releaseAppOpenFullScreen(shown),
    load: () => { if (freeNow()) loadAppOpenAd(unit); },
    isLoaded: () => isAppOpenAdLoaded(),
    show: () => showAppOpenAd(unit, { canShow: () => freeNow(), onOpened: () => runner.markOpened() }),
  });

  try { App.getLaunchUrl().then((r) => { if (r && r.url) noteDeepLink(); }).catch(() => {}); } catch (e) { /* ignore */ }
  try { App.addListener('appUrlOpen', () => noteDeepLink()); } catch (e) { /* ignore */ }

  // Purchase / restore sheets are held inside utils/iap.js (module namespace exports are read-only, so wrapping them here failed).
  try {
    if (navigator.share && !navigator.share.__appOpenHold) {
      const orig = navigator.share.bind(navigator);
      const { beginExternalActivity } = await import('./clingDailyAppOpen.js');
      const wrapped = (...args) => {
        const end = beginExternalActivity();
        try { return Promise.resolve(orig(...args)).finally(end); } catch (e) { end(); throw e; }
      };
      wrapped.__appOpenHold = true;
      navigator.share = wrapped;
    }
  } catch (e) { /* ignore */ }

  const attempt = () => { ensureRemote(); return runner.attempt(); };

  // Cold start skipped because paid status had not resolved: try again once it resolves.
  try {
    if (typeof subscribePaidStatus === 'function') {
      subscribePaidStatus(() => { ensureRemote(); void runner.requestRetry(); });
    }
  } catch (e) { /* ignore */ }

  // Cold start.
  void attempt();
  let wasBackground = false;
  try {
    App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) { wasBackground = true; void runner.noteBackground(); return; }
      if (wasBackground) { wasBackground = false; void attempt(); }
    });
  } catch (e) { /* ignore */ }
  return runner;
}

export { Capacitor };
