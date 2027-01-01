// One shared ad gate for the banner, the full-screen layer and the native AdMob bridge.
import { computed, ref, watch } from 'vue';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/firebaseConfig';
import { proNow, loadUserDoc } from '@/composables/usePro';
import { adPaidSources, adPaidStatus, confirmedFreeThisSession, expirePendingAdPaidSources } from '@/utils/clingAdPaid';
import { setAdPaidGate } from '@/utils/clingAdmob';
import { setAdAllowedCheck } from '@/utils/clingAds';

export const AD_PAID_STATUS_TIMEOUT_MS = 8000;
export const AD_PAID_STATUS_RETRY_MS = 30000;

let shared = null;

export function useAdEligibility() {
  if (shared) return shared;
  const uid = ref((auth.currentUser && auth.currentUser.uid) || null);
  const currentUid = () => {
    const tracked = uid.value;
    const actual = (auth.currentUser && auth.currentUser.uid) || null;
    return actual === tracked ? tracked : actual;
  };
  const status = computed(() => {
    // Track the reactive inputs; read the live Firebase user so a check right before show() is never stale.
    void uid.value; void adPaidSources.value; void proNow.value;
    const id = currentUid();
    if (!id) return 'unknown';
    return adPaidStatus(id, proNow.value);
  });
  let waitTimer = null;
  let retryTimer = null;

  const refresh = async (force = false) => {
    const id = currentUid();
    if (!id) return;
    try { await loadUserDoc(force); } catch (e) { /* usePro reports the error */ }
  };

  const retry = async () => {
    const id = currentUid();
    if (!id) return;
    const s = adPaidSources.value[id] || {};
    const fsBad = !s.fs || s.fs === 'error';
    const rcBad = s.rc === 'error';
    if (fsBad) refresh(true);
    if (rcBad || (!s.rc && s.fs)) {
      try {
        const iap = await import('@/utils/iap');
        if (iap.iapAvailable() && auth.currentUser && auth.currentUser.uid === id) {
          await iap.ensureIapUser(auth.currentUser);
          await iap.refreshCustomerInfo();
        }
      } catch (e) { /* keep the cached decision */ }
    }
  };

  const start = (id) => {
    clearTimeout(waitTimer); clearInterval(retryTimer);
    waitTimer = null; retryTimer = null;
    if (!id) return;
    refresh();
    waitTimer = setTimeout(() => { if (currentUid() === id) expirePendingAdPaidSources(id); }, AD_PAID_STATUS_TIMEOUT_MS);
    retryTimer = setInterval(retry, AD_PAID_STATUS_RETRY_MS);
  };

  try {
    onAuthStateChanged(auth, (u) => { uid.value = (u && u.uid) || null; });
  } catch (e) { /* ignore */ }
  watch(uid, (id) => start(id), { immediate: true, flush: 'sync' });

  const free = computed(() => !!uid.value && status.value === 'free');
  const allows = () => {
    try {
      const actual = (auth.currentUser && auth.currentUser.uid) || null;
      return !!actual && actual === uid.value && adPaidStatus(actual, proNow.value) === 'free';
    } catch (e) { return false; }
  };
  setAdPaidGate(allows);
  setAdAllowedCheck(allows);
  // App Open only: confirmed free by successful checks this session (cached free after a failure is not enough).
  const confirmedFree = () => {
    try {
      const actual = (auth.currentUser && auth.currentUser.uid) || null;
      return !!actual && actual === uid.value && confirmedFreeThisSession(actual, proNow.value);
    } catch (e) { return false; }
  };
  // Network-fresh App Open check: RevenueCat cache invalidated + Firestore server read, for the same user.
  let freshUid = null;
  let freshGen = 0;
  const appOpenBlocked = (id) => {
    const s = adPaidSources.value[id] || {};
    return !!(proNow.value || s.fs === 'paid' || s.rc === 'paid');
  };
  const appOpenFree = () => {
    try {
      const actual = (auth.currentUser && auth.currentUser.uid) || null;
      return !!actual && freshUid === actual && !appOpenBlocked(actual) && allows();
    } catch (e) { return false; }
  };
  const refreshAppOpenFree = async () => {
    const gen = ++freshGen;
    freshUid = null;
    const id = (auth.currentUser && auth.currentUser.uid) || null;
    if (!id || appOpenBlocked(id)) return false;
    let timer = null;
    try {
      const work = (async () => {
        const [{ freshAppOpenRevenueCatFree }, { doc, getDocFromServer }, { db }, { isPro }] = await Promise.all([
          import('@/utils/iap'), import('firebase/firestore'), import('@/firebaseConfig'), import('@/utils/pro'),
        ]);
        const [rcFree, snap] = await Promise.all([
          freshAppOpenRevenueCatFree(id),
          getDocFromServer(doc(db, 'users', id)),
        ]);
        if (!rcFree || !snap || (snap.metadata && snap.metadata.fromCache)) return false;
        const data = snap.exists() ? snap.data() : {};
        return !isPro(data);
      })();
      const ok = await Promise.race([work, new Promise((resolve) => { timer = setTimeout(() => resolve(false), 6000); })]);
      if (gen !== freshGen || !auth.currentUser || auth.currentUser.uid !== id) return false;
      if (ok) freshUid = id;
      return appOpenFree();
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
  const subscribeAppOpen = (listener) => watch(
    () => {
      const id = uid.value;
      const s = (id && adPaidSources.value[id]) || {};
      return [id, s.fs, s.rc, confirmedFree()].join('|');
    },
    () => { if (confirmedFree()) listener(); },
  );
  shared = { uid, status, free, allows, refresh, confirmedFree, appOpenFree, refreshAppOpenFree, subscribeAppOpen };
  return shared;
}
