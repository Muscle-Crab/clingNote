<template>
  <!-- "Free Apps" button (Dalton, Dec 24 2026): small animated call-to-action in the top right corner of the top bar.
       Opens https://grobe.app, the hub for all of Dalton's apps (in-app browser in the iOS shell, new tab on the web).
       Gentle continuous float + soft pulse, no blinking, no sound. Still when Reduce Motion is on. -->
  <button
    type="button"
    class="free-apps-btn"
    aria-label="Free Apps"
    title="Free Apps"
    data-test="free-apps-button"
    @click="open"
  >Free Apps</button>
</template>

<script setup>
import { openExternal } from '@/utils/openExternal';

const FREE_APPS_URL = 'https://grobe.app';
const open = () => { openExternal(FREE_APPS_URL); };
</script>

<style scoped>
.free-apps-btn {
  flex: 0 0 auto;
  width: auto;
  min-width: max-content;
  height: 30px;
  flex-shrink: 0;
  margin-left: 8px;
  padding: 0 12px;
  border: 0;
  border-radius: 15px;
  background: #1D4ED8;
  color: #fff;
  border: 1px solid #5E9BFF;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.2px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(29, 78, 216, 0.45);
  animation: free-apps-float 2.8s ease-in-out infinite;
  will-change: transform;
}
.free-apps-btn:active { filter: brightness(0.92); }
@keyframes free-apps-float {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-3px) scale(1.05); }
}
@media (prefers-reduced-motion: reduce) {
  .free-apps-btn { animation: none; }
}
</style>
