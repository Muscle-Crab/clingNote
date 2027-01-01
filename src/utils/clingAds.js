// ClingNote in-app ads for free users (Dalton, Dec 24 2026):
//   - a full-screen ad after every 3rd task creation (3rd, 6th, 9th, ...), once the Add sheet has closed;
//   - a full-screen "pop-up" ad after TIME_POPUP_MS (5 minutes) of visible screen time, never while typing,
//     while the Add sheet / any modal is open, during a focus session, or on onboarding / paywall / sign-in;
//   - at least MIN_FULLSCREEN_GAP_MS (3 minutes) between any two full-screen ads;
//   - "Stop seeing these ads" after a full-screen ad closes (same throttle as Grobe / Muscle Crab:
//     the 1st, 3rd, 5th ... closed ad, at least 5 minutes apart).
// On the web / preview, the full-screen ad and the banners are clearly labelled TEST placeholders built from the existing house-ad creatives (Dalton's own apps).
// Native iOS with the AdMob plugin (@capacitor-community/admob 8.5.1) uses ADMOB_LIVE_IDS instead (utils/clingAdmob.js).
// Google's sample test IDs are recorded here for reference; they earn nothing.
import { ref } from 'vue';
import { isNativeIOS } from './platform.js';

export const ADMOB_TEST_IDS = Object.freeze({
  iosApp: 'ca-app-pub-3940256099942544~1458002511',
  iosBanner: 'ca-app-pub-3940256099942544/2934735716',
  iosInterstitial: 'ca-app-pub-3940256099942544/4411468910',
});

// Real ClingNote iOS AdMob IDs, created in Dalton's AdMob account on Dec 24, 2026.
// Used by native iOS builds through @capacitor-community/admob (see utils/clingAdmob.js).
export const ADMOB_LIVE_IDS = Object.freeze({
  iosApp: 'ca-app-pub-3201106649415125~3980471867',
  iosBanner: 'ca-app-pub-3201106649415125/3746190654',
  iosInterstitial: 'ca-app-pub-3201106649415125/1120027319',
  // Rewarded interstitial for the task-creation milestone (utils/clingRewarded.js), created in AdMob Dec 30 2026. Empty only if unset;
  // while empty, the milestone keeps the plain interstitial above.
  iosRewardedInterstitial: 'ca-app-pub-3201106649415125/4241433531',
});

export const TASKS_PER_AD = 3;
export const TIME_POPUP_MS = 5 * 60_000;
export const MIN_FULLSCREEN_GAP_MS = 3 * 60_000;
export const STOP_ADS_PROMPT_COOLDOWN_MS = 5 * 60_000;
const COUNT_KEY = 'clingnote.ads.taskCreations.v1';

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };

/** Pure: does this creation count (1-based) land on a multiple of 3? */
export const isAdCreation = (count, per = TASKS_PER_AD) => count > 0 && count % per === 0;

export function readCreationCount() { const n = Number(store()?.getItem(COUNT_KEY)); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; }
function writeCreationCount(n) { try { store()?.setItem(COUNT_KEY, String(n)); } catch (e) { /* storage blocked */ } }

// Reactive state shared by the ad layer.
export const adsState = ref({ fullScreen: null, stopPrompt: false, pending: null }); // fullScreen: 'tasks' | 'time' | null
let clock = () => Date.now();
let lastFullScreenAt = null;
let closedCount = 0;
let lastPromptAt = null;
let adsAllowedCheck = null; // set by useAdEligibility: true only for a confirmed free user
export function setAdAllowedCheck(fn) { adsAllowedCheck = typeof fn === 'function' ? fn : null; }
let busyCheck = () => false; // set by the layer: true while typing / modal / focus / excluded route

export function setBusyCheck(fn) { busyCheck = typeof fn === 'function' ? fn : () => false; }

/** Call once per successfully created task (after the save path accepted it). Returns true if an ad is now due. */
export function noteTaskCreated(eligible = true) {
  const n = readCreationCount() + 1;
  writeCreationCount(n);
  if (!eligible || !isAdCreation(n)) return false;
  if (!adsState.value.pending) adsState.value = { ...adsState.value, pending: 'tasks' };
  return true;
}

export function canShowFullScreen(now = clock()) {
  if (adsAllowedCheck && !adsAllowedCheck()) return false;
  if (adsState.value.fullScreen || adsState.value.stopPrompt || appOpenHeld) return false;
  if (busyCheck()) return false;
  if (lastFullScreenAt != null && now - lastFullScreenAt < MIN_FULLSCREEN_GAP_MS) return false;
  return true;
}

/** Try to show the pending every-3-tasks ad. Keeps it pending while the screen is busy. */
export function flushPending() {
  const p = adsState.value.pending;
  if (!p || !canShowFullScreen()) return false;
  adsState.value = { ...adsState.value, pending: null, fullScreen: p };
  lastFullScreenAt = clock();
  return true;
}

/** Timed pop-up became due. Returns true if shown; false if deferred (caller retries later). */
export function requestTimedPopup() {
  if (adsState.value.pending) return flushPending();
  if (!canShowFullScreen()) return false;
  adsState.value = { ...adsState.value, fullScreen: 'time' };
  lastFullScreenAt = clock();
  return true;
}

// Daily App Open ad: shares this full-screen lock and gap. It holds a separate flag so the ad layer never
// renders its placeholder or starts an interstitial for it.
let appOpenHeld = false;
export function appOpenBlockedByFullScreen(now = clock()) {
  if (appOpenHeld || adsState.value.fullScreen || adsState.value.stopPrompt) return true;
  if (lastFullScreenAt != null && now - lastFullScreenAt < MIN_FULLSCREEN_GAP_MS) return true;
  return false;
}
export function appOpenOtherFullScreenShowing() { return !!adsState.value.fullScreen || !!adsState.value.stopPrompt; }
export function appOpenInGap(now = clock()) { return lastFullScreenAt != null && now - lastFullScreenAt < MIN_FULLSCREEN_GAP_MS; }
export function acquireAppOpenFullScreen() {
  if (appOpenBlockedByFullScreen()) return false;
  appOpenHeld = true;
  return true;
}
export function releaseAppOpenFullScreen(shown) {
  if (!appOpenHeld) return;
  appOpenHeld = false;
  if (shown) lastFullScreenAt = clock();
}

export function shouldShowStopAdsPrompt(closed, lastAt, now, isPaid) {
  if (isPaid) return false;
  if (closed < 1 || closed % 2 === 0) return false;
  if (lastAt != null && now - lastAt < STOP_ADS_PROMPT_COOLDOWN_MS) return false;
  return true;
}

export function closeFullScreen(isPaid = false) {
  if (!adsState.value.fullScreen) return false;
  closedCount += 1;
  const now = clock();
  lastFullScreenAt = now; // the gap between full-screen ads starts when this one closes
  const show = shouldShowStopAdsPrompt(closedCount, lastPromptAt, now, isPaid);
  if (show) lastPromptAt = now;
  adsState.value = { ...adsState.value, fullScreen: null, stopPrompt: show };
  return show;
}

/** End a full-screen moment without counting it as a closed ad (declined, failed, skipped or purchased). */
export function skipFullScreenAd() {
  if (adsState.value.fullScreen) { lastFullScreenAt = clock(); adsState.value = { ...adsState.value, fullScreen: null }; }
}

export function dismissStopPrompt() { adsState.value = { ...adsState.value, stopPrompt: false }; }

/** Banners: free users in the iOS app only (the website keeps its own AdSense setup, unchanged). */
export function bannerEligible({ native = isNativeIOS(), signedIn, isPro } = {}) { return !!native && !!signedIn && !isPro; }

export function __resetAdsForTests(c) {
  clock = c || (() => Date.now());
  lastFullScreenAt = null; closedCount = 0; lastPromptAt = null; busyCheck = () => false;
  adsState.value = { fullScreen: null, stopPrompt: false, pending: null };
  appOpenHeld = false;
  writeCreationCount(0);
}
