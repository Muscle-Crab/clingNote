<template>
  <div v-if="show && !nativeBanner && placeholderAllowed" class="cn-ad-banner" role="complementary" :aria-label="`Test ad: ${ad.name}`" data-test="cn-ad-banner" :data-slot="slot">
    <img class="cn-ad-icon" :src="ad.icon" alt="" width="28" height="28" draggable="false">
    <span class="cn-ad-text"><b>{{ ad.shortName }}</b><small><span class="cn-ad-tag">Ad · Test</span> {{ ad.benefit }}</small></span>
    <span class="cn-ad-get" aria-hidden="true">Get</span>
  </div>
</template>

<script setup>
// Compact 44px banner strip for free users in the iOS app. TEST placeholder: AdMob is not installed and
// ClingNote has no real AdMob IDs, so it shows one of Dalton's own apps (house-ad creatives), a different one per slot.
// Local preview on the website: add ?adsPreview=1 (never enabled otherwise on the web).
// Native iOS (AdMob plugin installed): a real AdMob banner with the live ClingNote banner ID is shown above the
// bottom tab bar instead, and this placeholder is hidden (it comes back only if the real banner cannot be shown).
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { admobAvailable, acquireLiveBanner, releaseLiveBanner, retryLiveBanner, hideLiveBannerIfBlocked } from '@/utils/clingAdmob';
import { HOUSE_ADS } from '@/utils/houseAds';
import { isNativeIOS } from '@/utils/platform';
import { useAdEligibility } from '@/composables/useAdEligibility';
const adEligibility = useAdEligibility();

const AD_BANNER_RETRY_MS = 30000;
const props = defineProps({ slot: { type: Number, default: 0 } });
const preview = (() => { try { return new URLSearchParams(location.search).get('adsPreview') === '1'; } catch (e) { return false; } })();
const ORDER = [0, 2, 1];
const ad = computed(() => HOUSE_ADS[ORDER[props.slot % ORDER.length]]);
const show = computed(() => (isNativeIOS() || preview) && adEligibility.free.value && adEligibility.allows());
// The "Ad · Test" strip is for web / local preview only. In the native iOS app, if the real AdMob banner
// is not showing (not ready, failed, or plugin missing), the slot stays empty instead of showing a placeholder.
const placeholderAllowed = !isNativeIOS();
const nativeBanner = ref(false);
let holding = false;
const nativeWanted = computed(() => show.value && admobAvailable());
watch(nativeWanted, async (w) => {
  if (w && !holding) { holding = true; const ok = await acquireLiveBanner(); if (holding) nativeBanner.value = !!ok; }
  else if (!w && holding) { holding = false; nativeBanner.value = false; releaseLiveBanner(); hideLiveBannerIfBlocked(); }
}, { immediate: true, flush: 'sync' });
let retryTimer = null;
onMounted(() => {
  retryTimer = setInterval(async () => {
    if (holding && !nativeBanner.value && adEligibility.allows()) { const ok = await retryLiveBanner(); if (holding) nativeBanner.value = !!ok; }
  }, AD_BANNER_RETRY_MS);
});
onBeforeUnmount(() => { clearInterval(retryTimer); if (holding) { holding = false; releaseLiveBanner(); } });
</script>

<style scoped>
.cn-ad-banner { display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 10px; margin: 8px 0; border-radius: 12px; background: var(--c-surface, rgba(18,32,63,.6)); border: 1px solid var(--c-border, #2A3C66); overflow: hidden; }
.cn-ad-icon { width: 28px; height: 28px; border-radius: 8px; object-fit: cover; flex-shrink: 0; }
.cn-ad-text { flex: 1; min-width: 0; display: flex; flex-direction: column; text-align: left; line-height: 1.2; }
.cn-ad-text b { font-size: 13px; font-weight: 600; color: var(--c-text, #F2F5FC); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cn-ad-text small { font-size: 11px; color: var(--c-text-3, #9aa3b5); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cn-ad-tag { font-size: 9px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; margin-right: 4px; }
.cn-ad-get { flex-shrink: 0; font-size: 12px; font-weight: 700; color: var(--c-accent-text, #6aa8ff); }
</style>
