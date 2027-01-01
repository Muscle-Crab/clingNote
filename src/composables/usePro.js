// Pro gating helpers for components. Reads users/{uid} once and caches per uid.
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/firebaseConfig';
import { canUse, isPro, accessPro } from '@/utils/pro';
import { isNativeIOS } from '@/utils/platform';
import { ref, watch } from 'vue';
import { reportAdPaidSource } from '@/utils/clingAdPaid';

// iOS only: RevenueCat's active 'pro' entitlement (set by utils/iap.js from getCustomerInfo / purchase / restore / the update listener)
// is trusted directly and OR'd with the Firestore/server flag, so a purchase unlocks Pro even before revenuecat-sync/webhook land.
// Reactive so views (Profile, task modal) update as soon as RevenueCat answers, even if they rendered first.
const rcPro = ref({ uid: null, active: false, plan: null });
export const setRcPro = (uid, active, plan = null) => { if (uid) reportAdPaidSource(uid, 'rc', active ? 'paid' : 'free'); const next = { uid: uid || null, active: !!uid && !!active, plan: uid && active ? plan || null : null }; const cur = rcPro.value; if (next.uid !== cur.uid || next.active !== cur.active || next.plan !== cur.plan) { rcPro.value = next; const u = auth.currentUser; if (u && rcProActive(u.uid)) { proNow.value = true; knownUid = u.uid; } clearProCache(); loadUserDoc().catch(() => {}); } };
export const rcProActive = (uid) => isNativeIOS() && rcPro.value.active && !!uid && rcPro.value.uid === uid;
// Merge RC into any users/{uid} doc snapshot: keeps a server plan (e.g. lifetime), else uses RC's plan.
export const withRcPro = (uid, data) => (rcProActive(uid) && !(data && data.isPro && data.plan === 'lifetime') ? { ...(data || {}), isPro: true, plan: rcPro.value.plan || (data && data.plan) || 'pro', proExpiresAt: null, proSource: 'revenuecat' } : data);

// Reactive "is Pro right now" for lock icons and tap gates (no await in click handlers). Updated by every loadUserDoc() and by RevenueCat.
export const proNow = ref(false);
let knownUid = null; // the user proNow belongs to
const note = (d) => { const u = auth.currentUser; proNow.value = accessPro(d, u && rcProActive(u.uid)); knownUid = u ? u.uid : null; return d; };
watch(rcPro, () => { const u = auth.currentUser; if (u && rcProActive(u.uid)) { proNow.value = true; knownUid = u.uid; } });
let cache = { uid: null, data: null, at: 0 };
let generation = 0;
export async function loadUserDoc(force = false) {
  const u = auth.currentUser; if (!u) return null;
  const record = (data) => reportAdPaidSource(u.uid, 'fs', isPro(data) ? 'paid' : 'free');
  if (!force && !cache.stale && cache.uid === u.uid && Date.now() - cache.at < 60000) { record(cache.data); return note(withRcPro(u.uid, cache.data)); }
  const gen = generation;
  let data;
  try { const s = await getDoc(doc(db, 'users', u.uid)); data = s.exists() ? s.data() : {}; }
  catch (e) {
    console.error('pro check', e.message);
    reportAdPaidSource(u.uid, 'fs', 'error');
    if (!auth.currentUser || auth.currentUser.uid !== u.uid) return null;
    // Keep a known paid value for this user: a failed check is not a free answer.
    if (cache.uid !== u.uid && knownUid === u.uid && proNow.value) return null;
    return note(withRcPro(u.uid, cache.uid === u.uid ? cache.data : null));
  }
  if (!auth.currentUser || auth.currentUser.uid !== u.uid) return null;
  if (gen !== generation) return loadUserDoc(true); // invalidated while this read was in flight: read again
  cache = { uid: u.uid, data, at: Date.now() };
  record(data);
  return note(withRcPro(u.uid, data));
}
// Mark the Firestore snapshot stale. Keep the current paid value while refreshing, so a Firestore-only Pro user is never
// briefly treated as free. A different user (or sign-out) does not inherit the previous user's value.
export const clearProCache = () => {
  generation += 1;
  const u = auth.currentUser;
  if (u && knownUid === u.uid) {
    cache = { ...cache, stale: true };
    if (rcProActive(u.uid)) proNow.value = true;
    return;
  }
  cache = { uid: null, data: null, at: 0 };
  proNow.value = !!(u && rcProActive(u.uid));
  knownUid = proNow.value && u ? u.uid : null;
};
const openPaywall = (router, feature) => router.push({ path: '/paywall', query: { feature, from: router.currentRoute.value.fullPath } });
// Returns true if allowed; otherwise sends the user to the paywall and returns false.
// On iOS, ask RevenueCat and mirror it to Firestore once before refusing — a paid phone can be ahead of users/{uid}.isPro.
export async function requirePro(router, feature) {
  const u0 = auth.currentUser;
  if (u0 && rcProActive(u0.uid)) proNow.value = true;
  let d = await loadUserDoc();
  if (canUse(d, feature)) return true;
  if (isNativeIOS() && auth.currentUser) {
    try {
      const iap = await import('@/utils/iap');
      await iap.ensureIapUser(auth.currentUser);
      d = await loadUserDoc(true);
      if (canUse(d, feature)) return true;
    } catch (e) { /* still not Pro */ }
  }
  openPaywall(router, feature);
  return false;
}
// Sync tap gate: true when Pro; otherwise opens the paywall sheet for `feature` and returns false.
export function gatePro(router, feature) {
  const u = auth.currentUser;
  if (u && rcProActive(u.uid)) proNow.value = true;
  if (canUse(proNow.value ? { isPro: true } : null, feature)) return true;
  openPaywall(router, feature); return false;
}
