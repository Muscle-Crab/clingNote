<template>
  <button v-if="ad" ref="rowEl" type="button" class="pf-row pf-row--divided ha-row" data-test="house-ad-row" :data-house-ad="ad.id"
          :aria-label="`Ad: ${ad.name} on the App Store`" @click="open">
    <img class="ha-icon" :src="ad.icon" alt="" width="36" height="36" draggable="false">
    <span class="ha-text">
      <span class="ha-name">{{ ad.shortName }}</span>
      <span class="ha-sub"><span class="ha-ad">Ad</span> · From the ClingNote team</span>
    </span>
    <img class="ha-shot" :src="ad.screenshot" :alt="`${ad.name} App Store screenshot`" draggable="false">
    <span class="ha-get" aria-hidden="true">Get</span>
  </button>
</template>

<script setup>
// One compact row in Profile > More, styled like the rows around it (no new card or banner).
// Parent decides eligibility (free user, own profile, iOS app). This row picks the next app not yet
// shown today and marks it shown only once the row is actually on screen.
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { nextHouseAd, markShown, localDayKey } from '@/utils/houseAds';
import { openExternal } from '@/utils/openExternal';

const ad = ref(null);
const rowEl = ref(null);
let io = null;
let timer = null;
let dayTimer = null;
let shownDay = '';
// Coming back to the app on a new local day: the daily record has reset, so pick again.
const onVisible = () => { if (document.visibilityState === 'visible' && localDayKey() !== shownDay) { shownDay = localDayKey(); ad.value = nextHouseAd(); requestAnimationFrame(watchVisible); } };

const stopWatching = () => { if (io) { io.disconnect(); io = null; } if (timer) { clearTimeout(timer); timer = null; } };

const watchVisible = () => {
  stopWatching();
  const el = rowEl.value;
  if (!el || !ad.value) return;
  const id = ad.value.id;
  if (typeof IntersectionObserver === 'undefined') { markShown(id); return; }
  io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting && e.intersectionRatio >= 0.6) {
        if (!timer) timer = setTimeout(() => { markShown(id); stopWatching(); }, 250);
      } else if (timer) { clearTimeout(timer); timer = null; }
    }
  }, { threshold: [0, 0.6, 1] });
  io.observe(el);
};

// Roll over at local midnight while the screen stays open: show the next app for the new day.
const scheduleMidnight = () => {
  if (dayTimer) clearTimeout(dayTimer);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
  dayTimer = setTimeout(() => { shownDay = localDayKey(); ad.value = nextHouseAd(); requestAnimationFrame(watchVisible); scheduleMidnight(); }, Math.max(1000, next - now));
};

onMounted(() => {
  shownDay = localDayKey();
  ad.value = nextHouseAd();
  requestAnimationFrame(watchVisible);
  scheduleMidnight();
  document.addEventListener('visibilitychange', onVisible);
});
onBeforeUnmount(() => { document.removeEventListener('visibilitychange', onVisible); stopWatching(); if (dayTimer) clearTimeout(dayTimer); });

const open = () => { if (ad.value) openExternal(ad.value.appStoreUrl); };
</script>

<style scoped>
.ha-row { gap: 12px; }
.ha-icon { width: 36px; height: 36px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
.ha-text { flex: 1; min-width: 0; display: flex; flex-direction: column; text-align: left; }
.ha-name { font-size: 16px; font-weight: 600; color: var(--c-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ha-sub { font-size: 12px; font-weight: 500; color: var(--c-text-3, #9aa3b5); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ha-ad { font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
.ha-shot { width: 26px; height: 48px; object-fit: cover; object-position: top; border-radius: 5px; border: 1px solid var(--c-border); flex-shrink: 0; }
.ha-get { flex-shrink: 0; font-size: 13px; font-weight: 700; color: var(--c-accent-text, #6aa8ff); background: var(--c-surface-2); border-radius: 999px; padding: 5px 12px; }
</style>
