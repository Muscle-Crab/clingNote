<template>
  <Teleport to="body">
    <div v-if="eligible && state.fullScreen && !nativeAdActive && placeholderAllowed" class="cn-fs" role="dialog" aria-modal="true" aria-label="Advertisement (test)" data-test="cn-fullscreen-ad" :data-reason="state.fullScreen">
      <div class="cn-fs-top"><span class="cn-fs-tag">Ad · Test</span><button class="cn-fs-close" data-test="cn-fullscreen-close" aria-label="Close ad" @click="close">✕</button></div>
      <div class="cn-fs-body">
        <img class="cn-fs-icon" :src="creative.icon" alt="" width="72" height="72">
        <h2>{{ creative.name }}</h2>
        <p>{{ creative.benefit }}</p>
        <img class="cn-fs-shot" :src="creative.screenshot" :alt="`${creative.name} screenshot`">
        <p class="cn-fs-note">Test placeholder. Real AdMob ads need the AdMob plugin and ClingNote ad IDs.</p>
      </div>
    </div>
    <div v-else-if="eligible && state.stopPrompt" class="cn-stop-wrap" data-test="cn-stop-ads">
      <div class="cn-stop" role="dialog" aria-label="Stop seeing these ads">
        <p class="cn-stop-t">Stop seeing these ads</p>
        <div class="cn-stop-row">
          <button class="cn-stop-no" @click="dismissStopPrompt">Not now</button>
          <button class="cn-stop-yes" data-test="cn-stop-ads-go" @click="goPro">See ClingNote Pro</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
// Full-screen ad layer + post-ad "Stop seeing these ads" prompt (logic in utils/clingAds.js).
// Native iOS (AdMob plugin installed): shows a real AdMob interstitial with the live ClingNote ID instead of the
// placeholder; the placeholder is only used on web / preview. If the real ad fails to load in the iOS app, the ad is skipped.
import { computed, ref, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/firebaseConfig';
const signedIn = ref(!!auth.currentUser);
try { onAuthStateChanged(auth, (u) => { signedIn.value = !!u; }); } catch (e) { /* ignore */ }
import { proNow } from '@/composables/usePro';
import { isNativeIOS } from '@/utils/platform';
import { HOUSE_ADS } from '@/utils/houseAds';
import { adsState, setBusyCheck, flushPending, requestTimedPopup, closeFullScreen, dismissStopPrompt, TIME_POPUP_MS } from '@/utils/clingAds';
import { admobAvailable, showLiveInterstitial } from '@/utils/clingAdmob';

const route = useRoute();
const router = useRouter();
const state = adsState;
const preview = (() => { try { return new URLSearchParams(location.search).get('adsPreview') === '1'; } catch (e) { return false; } })();
const eligible = computed(() => (isNativeIOS() || preview) && !!signedIn.value && !proNow.value);
// The labelled "Ad · Test" placeholder is for web / local preview only. Inside the native iOS app a real
// AdMob ad that fails to load or show is skipped cleanly (never replaced by placeholder content).
const placeholderAllowed = !isNativeIOS();
// While a real AdMob interstitial is being loaded / shown, the placeholder overlay stays hidden.
const nativeAdActive = ref(false);
let nativeRun = 0;
watch(() => state.value.fullScreen, async (fs) => {
  if (!fs || !eligible.value) { nativeAdActive.value = false; return; }
  if (!admobAvailable()) {
    nativeAdActive.value = false;
    if (!placeholderAllowed) skipFullScreen(); // iOS app without the AdMob plugin: show nothing
    return;
  }
  const run = ++nativeRun;
  nativeAdActive.value = true;
  const res = await showLiveInterstitial();
  if (run !== nativeRun) return;
  if (res === 'dismissed') { nativeAdActive.value = false; if (state.value.fullScreen) close(); }
  else {
    // Real ad unavailable: on web / preview fall back to the labelled placeholder; in the iOS app skip this ad cleanly.
    nativeAdActive.value = false;
    if (!placeholderAllowed && state.value.fullScreen) skipFullScreen();
  }
});
const creative = computed(() => HOUSE_ADS[(state.value.fullScreen === 'time' ? 1 : 2) % HOUSE_ADS.length]);

const EXCLUDED = /^\/(login|welcome|landing|onboarding|paywall|pro\/|register|terms|privacy|support)/;
const typing = () => { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable); };
const overlayOpen = () => !!document.querySelector('[aria-modal="true"]:not(.cn-fs):not(.cn-stop), [role="dialog"]:not(.cn-fs):not(.cn-stop), [data-test="focus-screen"], .focus-mode');
const busy = () => document.visibilityState !== 'visible' || typing() || overlayOpen() || EXCLUDED.test(route.path) || !!route.meta?.bare;
setBusyCheck(busy);

let tick = null;
let visibleMs = 0;
let sincePendingCheck = 0;
function step() {
  if (!eligible.value) return;
  if (state.value.pending) { flushPending(); return; }
  if (document.visibilityState !== 'visible' || EXCLUDED.test(route.path)) return;
  visibleMs += 1000;
  if (visibleMs >= TIME_POPUP_MS && requestTimedPopup()) visibleMs = 0;
}
function close() { closeFullScreen(proNow.value); visibleMs = 0; }
// Skip an ad that could not be shown: clear it without counting it as a closed ad (no "Stop seeing these ads" prompt).
function skipFullScreen() { state.value = { ...state.value, fullScreen: null }; visibleMs = 0; }
function goPro() { dismissStopPrompt(); router.push({ path: '/paywall', query: { feature: 'ads', from: route.fullPath } }); }

onMounted(() => { tick = setInterval(step, 1000); });
onBeforeUnmount(() => { clearInterval(tick); setBusyCheck(() => false); });
watch(() => state.value.pending, (p) => { if (p) setTimeout(() => flushPending(), 400); });
watch(eligible, (e) => { if (!e && (state.value.fullScreen || state.value.stopPrompt)) { state.value = { fullScreen: null, stopPrompt: false, pending: null }; } });
</script>

<style scoped>
.cn-fs { position: fixed; inset: 0; z-index: 5000; background: #070D1C; color: #F2F5FC; display: flex; flex-direction: column; padding: calc(12px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom)); }
.cn-fs-top { display: flex; justify-content: space-between; align-items: center; }
.cn-fs-tag { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #A9B4CC; }
.cn-fs-close { width: 36px; height: 36px; border-radius: 50%; border: 0; background: rgba(255,255,255,.12); color: #fff; font-size: 16px; }
.cn-fs-body { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; text-align: center; min-height: 0; }
.cn-fs-icon { border-radius: 18px; }
.cn-fs-body h2 { margin: 4px 0 0; font-size: 22px; }
.cn-fs-body p { margin: 0; color: #A9B4CC; }
.cn-fs-shot { max-height: 48vh; max-width: 70%; border-radius: 16px; object-fit: contain; }
.cn-fs-note { font-size: 11px; }
.cn-stop-wrap { position: fixed; left: 0; right: 0; bottom: calc(76px + env(safe-area-inset-bottom)); z-index: 4900; display: flex; justify-content: center; pointer-events: none; }
.cn-stop { pointer-events: auto; display: flex; align-items: center; gap: 12px; padding: 8px 10px 8px 14px; border-radius: 999px; background: #10204A; border: 1px solid #2A3C66; color: #F2F5FC; box-shadow: 0 8px 24px rgba(0,0,0,.35); }
.cn-stop-t { margin: 0; font-size: 14px; font-weight: 600; white-space: nowrap; }
.cn-stop-row { display: flex; gap: 6px; }
.cn-stop button { white-space: nowrap; border: 0; border-radius: 999px; padding: 6px 12px; font-size: 13px; font-weight: 700; }
.cn-stop-no { background: none; color: #A9B4CC; }
.cn-stop-yes { background: linear-gradient(90deg,#1E5BFF,#3C8CFF); color: #fff; }
</style>
