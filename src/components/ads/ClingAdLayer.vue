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
    <div v-if="eligible && introOpen" class="cn-ri-wrap" data-test="cn-reward-intro">
      <div class="cn-ri" role="dialog" aria-modal="true" aria-labelledby="cn-ri-title">
        <p id="cn-ri-title" class="cn-ri-t">Milestone reached 🎉</p>
        <p class="cn-ri-b">Watch a short video to earn +{{ rewardMinutes }} min of app time.</p>
        <div class="cn-ri-row">
          <button type="button" class="cn-ri-no" data-test="cn-reward-no" @click="answerIntro(false)">No thanks</button>
          <button type="button" class="cn-ri-yes" data-test="cn-reward-yes" @click="answerIntro(true)">Watch a short video</button>
        </div>
      </div>
    </div>
    <div v-else-if="eligible && rewardPreview" class="cn-fs" role="dialog" aria-modal="true" aria-label="Rewarded ad (test)" data-test="cn-reward-preview">
      <div class="cn-fs-top"><span class="cn-fs-tag">Rewarded ad · Test</span><button class="cn-fs-close" data-test="cn-reward-preview-close" aria-label="Close ad" @click="closeRewardPreview">✕</button></div>
      <div class="cn-fs-body"><h2>Rewarded interstitial</h2><p class="cn-fs-note">Test placeholder. Closing counts as watching to the end (+{{ rewardMinutes }} min).</p></div>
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
import { useAdEligibility } from '@/composables/useAdEligibility';
import { isNativeIOS } from '@/utils/platform';
import { HOUSE_ADS } from '@/utils/houseAds';
import { adsState, setBusyCheck, flushPending, requestTimedPopup, closeFullScreen, skipFullScreenAd, dismissStopPrompt, TIME_POPUP_MS } from '@/utils/clingAds';
import { admobAvailable, showLiveInterstitial } from '@/utils/clingAdmob';
import { showLiveRewardedInterstitial } from '@/utils/clingAdmob';
import { milestoneAdKind, rewardedInterstitialUnit, runMilestoneReward, REWARD_MINUTES } from '@/utils/clingRewarded';

const route = useRoute();
const router = useRouter();
const state = adsState;
const preview = (() => { try { return new URLSearchParams(location.search).get('adsPreview') === '1'; } catch (e) { return false; } })();
// Shared by banners and full-screen ads: only a resolved free user sees ads (see composables/useAdEligibility.js).
const adEligibility = useAdEligibility();
const paidNow = computed(() => adEligibility.status.value === 'paid');
const eligible = computed(() => (isNativeIOS() || preview) && adEligibility.free.value && adEligibility.allows());
let disposed = false;
// Capture the moment an ad starts loading; checked again right before the native ad is shown.
function finalCheck() {
  const startPath = route.path;
  const startUid = adEligibility.uid.value;
  return () => !disposed && eligible.value && adEligibility.allows() && !!state.value.fullScreen
    && adEligibility.uid.value === startUid && route.path === startPath && !busy();
}
// The labelled "Ad · Test" placeholder is for web / local preview only. Inside the native iOS app a real
// AdMob ad that fails to load or show is skipped cleanly (never replaced by placeholder content).
const placeholderAllowed = !isNativeIOS();
// While a real AdMob interstitial is being loaded / shown, the placeholder overlay stays hidden.
const nativeAdActive = ref(false);
let nativeRun = 0;
// Task-milestone rewarded interstitial (utils/clingRewarded.js). Active only once a rewarded-interstitial unit exists;
// until then milestoneAdKind() returns 'interstitial' and the plain interstitial below runs unchanged.
const rewardMinutes = REWARD_MINUTES;
const introOpen = ref(false);
const rewardPreview = ref(false);
let introResolve = null;
let previewResolve = null;
function askIntro() { introOpen.value = true; return new Promise((r) => { introResolve = r; }); }
function answerIntro(v) { introOpen.value = false; const r = introResolve; introResolve = null; if (r) r(!!v); }
function playRewardPreview() { rewardPreview.value = true; return new Promise((r) => { previewResolve = r; }); }
function closeRewardPreview() { rewardPreview.value = false; const r = previewResolve; previewResolve = null; if (r) r('rewarded'); }
// Play the plain interstitial for the current full-screen moment (fallback when the rewarded ad never opened,
// or when the milestone is capped / has no rewarded unit). Same behaviour as the plain path below.
async function playPlainInterstitial(run) {
  if (!admobAvailable()) {
    nativeAdActive.value = false;
    if (!placeholderAllowed && state.value.fullScreen) skipFullScreen(); // iOS app without the AdMob plugin: show nothing
    return false;
  }
  nativeAdActive.value = true;
  const res = await showLiveInterstitial({ canShow: finalCheck() });
  if (run !== nativeRun) return res === 'dismissed';
  if (res === 'cancelled') { nativeAdActive.value = false; if (state.value.fullScreen) skipFullScreen(); return false; }
  if (res === 'dismissed') { nativeAdActive.value = false; if (state.value.fullScreen) close(); return true; }
  nativeAdActive.value = false;
  if (!placeholderAllowed && state.value.fullScreen) skipFullScreen();
  return false;
}
async function runTaskMilestoneReward() {
  const run = ++nativeRun;
  nativeAdActive.value = true; // hides the plain placeholder while the intro / rewarded ad runs
  const unit = rewardedInterstitialUnit();
  let fallbackShown = false;
  const result = await runMilestoneReward({
    isPaid: () => paidNow.value || !eligible.value,
    ask: askIntro,
    showRewarded: () => (admobAvailable() ? showLiveRewardedInterstitial(unit, { canShow: finalCheck() }) : placeholderAllowed ? playRewardPreview() : Promise.resolve('not-opened')),
    // Only reached when the rewarded ad never opened (audit item 2).
    showFallback: async () => { fallbackShown = true; return playPlainInterstitial(run); },
  });
  if (run !== nativeRun) return;
  if (result.outcome === 'capped') { await playPlainInterstitial(run); return; }
  nativeAdActive.value = false;
  if (fallbackShown) return; // playPlainInterstitial already closed or skipped the moment
  // The rewarded ad replaces the plain interstitial at this moment: never follow it with another ad.
  // A shown ad (rewarded or closed early) closes like any full-screen ad; declined / failed just clears it.
  if ((result.outcome === 'rewarded' || result.outcome === 'not-earned') && state.value.fullScreen) close();
  else if (state.value.fullScreen) skipFullScreen();
}
watch(() => state.value.fullScreen, async (fs) => {
  if (fs && eligible.value && milestoneAdKind(fs, { isPaid: paidNow.value }) === 'rewarded-intro') { await runTaskMilestoneReward(); return; }
  if (!fs || !eligible.value) { nativeAdActive.value = false; return; }
  if (!admobAvailable()) {
    nativeAdActive.value = false;
    if (!placeholderAllowed) skipFullScreen(); // iOS app without the AdMob plugin: show nothing
    return;
  }
  const run = ++nativeRun;
  nativeAdActive.value = true;
  const res = await showLiveInterstitial({ canShow: finalCheck() });
  if (run !== nativeRun) return;
  if (res === 'cancelled') { nativeAdActive.value = false; if (state.value.fullScreen) skipFullScreen(); return; }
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
const overlayOpen = () => !!document.querySelector('[aria-modal="true"]:not(.cn-fs):not(.cn-stop):not(.cn-ri), [role="dialog"]:not(.cn-fs):not(.cn-stop):not(.cn-ri), [data-test="focus-screen"], .focus-mode');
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
function close() { closeFullScreen(paidNow.value); visibleMs = 0; }
// Skip an ad that could not be shown: clear it without counting it as a closed ad (no "Stop seeing these ads" prompt).
function skipFullScreen() { skipFullScreenAd(); visibleMs = 0; }
function goPro() { dismissStopPrompt(); router.push({ path: '/paywall', query: { feature: 'ads', from: route.fullPath } }); }

onMounted(() => { tick = setInterval(step, 1000); });
onBeforeUnmount(() => {
  disposed = true;
  if (introResolve) answerIntro(false);
  if (previewResolve) { const r = previewResolve; previewResolve = null; rewardPreview.value = false; r('cancelled'); }
  clearInterval(tick); setBusyCheck(() => false);
});
watch(() => state.value.pending, (p) => { if (p) setTimeout(() => flushPending(), 400); });
watch(eligible, (e) => {
  if (!e && introOpen.value) answerIntro(false);
  if (!e && (state.value.fullScreen || state.value.stopPrompt)) { skipFullScreenAd(); state.value = { fullScreen: null, stopPrompt: false, pending: null }; }
  else if (e && state.value.pending) flushPending();
});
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
.cn-ri-wrap { position: fixed; inset: 0; z-index: 5000; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(0,0,0,.6); }
.cn-ri { width: 100%; max-width: 340px; padding: 18px; border-radius: 18px; background: #10204A; border: 1px solid #2A3C66; color: #F2F5FC; box-shadow: 0 8px 24px rgba(0,0,0,.35); text-align: center; }
.cn-ri-t { margin: 0 0 6px; font-size: 17px; font-weight: 700; }
.cn-ri-b { margin: 0 0 14px; font-size: 14px; color: #A9B4CC; }
.cn-ri-row { display: flex; gap: 8px; justify-content: center; }
.cn-ri button { border: 0; border-radius: 999px; padding: 9px 14px; font-size: 14px; font-weight: 700; }
.cn-ri-no { background: none; color: #A9B4CC; border: 1px solid #2A3C66 !important; }
.cn-ri-yes { background: linear-gradient(90deg,#1E5BFF,#3C8CFF); color: #fff; }
.cn-stop-yes { background: linear-gradient(90deg,#1E5BFF,#3C8CFF); color: #fff; }
</style>
