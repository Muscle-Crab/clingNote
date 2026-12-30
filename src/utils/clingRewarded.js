// ClingNote rewarded interstitial at task-creation milestones (Dalton, Dec 30 2026).
// The existing full-screen ad after every 3rd task creation (clingAds.js, TASKS_PER_AD = 3) is the milestone moment.
// With the ClingNote rewarded-interstitial unit (ADMOB_LIVE_IDS.iosRewardedInterstitial), that moment shows a short intro
// that names the reward, with "Watch a short video" and a clear "No thanks", instead of the plain interstitial.
// Watching to the end earns REWARD_MINUTES bonus minutes of earned app (screen) time in the points vault (10 pts = 5 min).
// Declining, or an ad that fails, never blocks anything. The rewarded ad replaces the plain interstitial at that moment,
// so ads never play back to back; only when the rewarded ad never opened does the plain interstitial play instead.
// Free users only (the ad layer is never eligible for Pro).
import { ref } from 'vue';
import { ADMOB_LIVE_IDS } from './clingAds.js';
import { PAID_KEY } from './clingAdPaid.js';

export const REWARD_MINUTES = 5; // one vault slice: 10 pts = 5 min
export const REWARD_DAILY_CAP_MIN = 15; // at most 3 rewarded milestones a day, so creating tasks can't farm app time
const BONUS_KEY = 'clingnote.ads.rewardBonusMin.v1';

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The configured rewarded-interstitial unit, or '' while none exists. */
export function rewardedInterstitialUnit(ids = ADMOB_LIVE_IDS) {
  const id = ids && typeof ids.iosRewardedInterstitial === 'string' ? ids.iosRewardedInterstitial.trim() : '';
  return /^ca-app-pub-\d+\/\d+$/.test(id) ? id : '';
}

/**
 * Pure: which ad the task-milestone moment uses.
 * 'rewarded-intro' only for a free user, at the task milestone, with a unit, while today's bonus cap still has room.
 */
export function milestoneAdKind(reason, { unit = rewardedInterstitialUnit(), isPaid = false, bonusToday = bonusMinutesToday(), reserved = reservedMinutes() } = {}) {
  if (isPaid || reason !== 'tasks' || !unit) return 'interstitial';
  if (bonusToday + reserved + REWARD_MINUTES > REWARD_DAILY_CAP_MIN) return 'interstitial';
  return 'rewarded-intro';
}

// --- paid status (audit item 4): shared with every ad through utils/clingAdPaid.js ---
export { rememberPaidState, lastKnownPaid, paidForAds } from './clingAdPaid.js';

// --- bonus minutes earned today (device-local, resets each local day) ---
export const rewardBonus = ref(readBonus());
function readBonus() {
  try { const v = JSON.parse(store()?.getItem(BONUS_KEY) || 'null'); if (v && v.day === dayKey()) return Math.max(0, Math.floor(Number(v.min) || 0)); } catch (e) { /* ignore */ }
  return 0;
}
function writeBonus(min) { try { store()?.setItem(BONUS_KEY, JSON.stringify({ day: dayKey(), min })); } catch (e) { /* storage blocked */ } }

/** Bonus app-time minutes earned today from rewarded milestones. */
export function bonusMinutesToday() { const m = readBonus(); if (m !== rewardBonus.value) rewardBonus.value = m; return m; }

// Daily-cap slots are reserved when the user accepts the intro (the action starts), not when the ad ends,
// so two overlapping milestone runs can't both pass the cap (audit item 3).
let reserved = 0;
export function reservedMinutes() { return reserved; }
export function reserveRewardSlot(minutes = REWARD_MINUTES) {
  const m = Math.max(0, Math.floor(Number(minutes) || 0));
  if (m <= 0 || bonusMinutesToday() + reserved + m > REWARD_DAILY_CAP_MIN) return false;
  reserved += m;
  return true;
}
function releaseSlot(minutes) { reserved = Math.max(0, reserved - minutes); }

/** Grant the reward after the user earned it. Returns the minutes actually added (0 once the daily cap is reached). */
export function grantRewardMinutes(minutes = REWARD_MINUTES) {
  const cur = bonusMinutesToday();
  const add = Math.max(0, Math.min(Math.floor(Number(minutes) || 0), REWARD_DAILY_CAP_MIN - cur));
  if (add > 0) { writeBonus(cur + add); rewardBonus.value = cur + add; }
  return add;
}

/**
 * Runs one task-milestone rewarded moment. deps:
 *   ask()            -> Promise<boolean>  show the intro; resolves true for "Watch", false for "No thanks"
 *   showRewarded()   -> Promise<'rewarded'|'dismissed'|'failed'|'not-opened'>  play the rewarded interstitial
 *                       'not-opened' (or 'failed') = it never opened; 'dismissed' = it opened but was closed early
 *   showFallback()   -> Promise<boolean>  optional: play the plain interstitial once, only if the rewarded ad never opened
 *   isPaid()         -> boolean
 * Never rejects. Never shows a second ad after one opened. Result: { outcome, granted, fallback }
 *   outcome: 'paid' | 'declined' | 'capped' | 'rewarded' | 'not-earned' | 'failed'
 */
export async function runMilestoneReward(deps) {
  let slot = 0;
  try {
    if (deps.isPaid && deps.isPaid()) return { outcome: 'paid', granted: 0, fallback: false };
    if (bonusMinutesToday() + reserved + REWARD_MINUTES > REWARD_DAILY_CAP_MIN) return { outcome: 'capped', granted: 0, fallback: false };
    const watch = await deps.ask();
    if (!watch) return { outcome: 'declined', granted: 0, fallback: false };
    if (deps.isPaid && deps.isPaid()) return { outcome: 'paid', granted: 0, fallback: false };
    if (!reserveRewardSlot(REWARD_MINUTES)) return { outcome: 'capped', granted: 0, fallback: false };
    slot = REWARD_MINUTES;
    let res = 'not-opened';
    try { res = await deps.showRewarded(); } catch (e) { res = 'not-opened'; }
    if (res === 'rewarded') {
      releaseSlot(slot); slot = 0;
      const granted = (deps.grant || grantRewardMinutes)(REWARD_MINUTES);
      return { outcome: 'rewarded', granted, fallback: false };
    }
    releaseSlot(slot); slot = 0;
    if (res === 'dismissed') return { outcome: 'not-earned', granted: 0, fallback: false };
    if (res === 'cancelled') return { outcome: deps.isPaid && deps.isPaid() ? 'paid' : 'cancelled', granted: 0, fallback: false };
    // Never opened: the plain interstitial may play instead (once), unless the user became paid meanwhile.
    let fallback = false;
    if (deps.showFallback && !(deps.isPaid && deps.isPaid())) {
      try { fallback = !!(await deps.showFallback()); } catch (e) { fallback = false; }
    }
    return { outcome: 'failed', granted: 0, fallback };
  } catch (e) { return { outcome: 'failed', granted: 0, fallback: false }; }
  finally { if (slot) releaseSlot(slot); }
}

/**
 * Tracks one rewarded-interstitial presentation from plugin events (audit item 1).
 * "Opened" comes only from the Showed event, never from show() resolving. Every wait is bounded:
 *   - not opened within openTimeoutMs  -> 'not-opened'
 *   - opened but never dismissed within closeTimeoutMs -> settled from what was earned
 */
export function createRewardShowTracker({ openTimeoutMs = 10000, closeTimeoutMs = 180000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let opened = false; let earned = false; let done = false; let timer = null; let resolveDone;
  const finished = new Promise((r) => { resolveDone = r; });
  const arm = (ms, fn) => { if (timer != null) clearTimer(timer); timer = setTimer(fn, ms); };
  const settle = (v) => { if (done) return; done = true; if (timer != null) clearTimer(timer); timer = null; resolveDone(v); };
  arm(openTimeoutMs, () => { if (!opened) settle('not-opened'); });
  return {
    opened() { if (done || opened) return; opened = true; arm(closeTimeoutMs, () => settle(earned ? 'rewarded' : 'dismissed')); },
    earned() { earned = true; },
    dismissed() { settle(!opened ? (earned ? 'rewarded' : 'not-opened') : earned ? 'rewarded' : 'dismissed'); },
    failedToShow() { if (!opened) settle('not-opened'); },
    failedToLoad() { if (!opened) settle('not-opened'); },
    cancel() { if (!opened) settle('cancelled'); },
    showRejected() { if (!opened) settle('not-opened'); },
    isDone() { return done; },
    wasOpened() { return opened; },
    result: () => finished,
    dispose() { if (timer != null) clearTimer(timer); timer = null; },
  };
}

export function __resetRewardForTests() { try { store()?.removeItem(BONUS_KEY); store()?.removeItem(PAID_KEY); } catch (e) { /* ignore */ } rewardBonus.value = 0; reserved = 0; }
