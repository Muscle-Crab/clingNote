// Shared paid-status record for ClingNote ads. Leaf module: no Firebase, no RevenueCat, so usePro and iap can both report to it.
// Ads may load only when every required source has answered that the user is free. A confirmed paid answer wins at once.
// If a source errors or times out, the last known state for that user is used; with no last known state, no ads load.
import { ref } from 'vue';
import { isNativeIOS } from './platform.js';

export const PAID_KEY = 'clingnote.ads.lastKnownPaid.v1';
export const adPaidSources = ref({});

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };

export function readCachedPaid(uid) {
  if (!uid) return null;
  try {
    const all = JSON.parse(store()?.getItem(PAID_KEY) || 'null');
    if (!all || typeof all !== 'object') return null;
    if (typeof all.uid === 'string') return all.uid === uid ? !!all.paid : null; // legacy single-user record
    return typeof all[uid] === 'boolean' ? all[uid] : null;
  } catch (e) { return null; }
}
export function rememberPaidState(uid, paid) {
  if (!uid) return;
  try {
    let all = {};
    try { const v = JSON.parse(store()?.getItem(PAID_KEY) || 'null'); if (v && typeof v === 'object') all = typeof v.uid === 'string' ? { [v.uid]: !!v.paid } : v; } catch (e) { /* replace */ }
    all[uid] = !!paid;
    store()?.setItem(PAID_KEY, JSON.stringify(all));
  } catch (e) { /* storage blocked */ }
}
export function lastKnownPaid(uid) { return readCachedPaid(uid) === true; }
/** Pure: is this user paid for ad purposes? status: 'paid' | 'free' | 'unknown' (check failed or not answered). */
export function paidForAds({ status, lastKnown = false } = {}) {
  if (status === 'paid') return true;
  if (status === 'free') return false;
  return !!lastKnown;
}

// Same availability rule as iapAvailable() in utils/iap.js, read independently so the order of imports does not matter.
const revenueCatNeeded = () => {
  try { return isNativeIOS() && !!process.env.VUE_APP_REVENUECAT_IOS_KEY; } catch (e) { return true; }
};

/** 'paid' | 'free' | 'unknown' */
export function adPaidStatus(uid, pro = false) {
  if (pro) return 'paid';
  if (!uid) return 'unknown';
  const s = adPaidSources.value[uid] || {};
  const needRc = revenueCatNeeded();
  const fs = s.fs || 'pending';
  const rc = needRc ? (s.rc || 'pending') : 'free';
  if (fs === 'paid' || rc === 'paid') return 'paid';
  const cached = readCachedPaid(uid);
  if (fs === 'pending' || rc === 'pending') return cached === true ? 'paid' : 'unknown';
  if (fs === 'free' && rc === 'free') return 'free';
  if (cached === true) return 'paid';
  if (cached === false) return 'free';
  return 'unknown';
}

/** Record one source's answer: 'paid' | 'free' | 'error'. */
export function reportAdPaidSource(uid, source, value) {
  if (!uid) return;
  const cur = adPaidSources.value[uid] || {};
  const next = { ...cur, [source]: value };
  adPaidSources.value = { ...adPaidSources.value, [uid]: next };
  const needRc = revenueCatNeeded();
  if (next.fs === 'paid' || (needRc && next.rc === 'paid')) rememberPaidState(uid, true);
  else if (next.fs === 'free' && (!needRc || next.rc === 'free')) rememberPaidState(uid, false);
}

/** A source that never answered becomes an error, so the cached last-known state can decide. */
export function expirePendingAdPaidSources(uid) {
  if (!uid) return;
  const cur = adPaidSources.value[uid] || {};
  const next = { ...cur };
  let changed = false;
  if (!next.fs || next.fs === 'pending') { next.fs = 'error'; changed = true; }
  if (revenueCatNeeded() && (!next.rc || next.rc === 'pending')) { next.rc = 'error'; changed = true; }
  if (changed) adPaidSources.value = { ...adPaidSources.value, [uid]: next };
}

/**
 * App Open ad only: true only when every required source answered "free" IN THIS SESSION.
 * A cached last-known "free" after an error / timeout is not enough.
 */
export function confirmedFreeThisSession(uid, pro = false) {
  if (pro || !uid) return false;
  const s = adPaidSources.value[uid] || {};
  if (s.fs !== 'free') return false;
  if (revenueCatNeeded() && s.rc !== 'free') return false;
  return true;
}
