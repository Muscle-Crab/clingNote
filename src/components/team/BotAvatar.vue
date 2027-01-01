<template>
  <svg class="bot-av" :class="{ 'bot-av--human': human }" viewBox="0 0 40 40" :width="size" :height="size" aria-hidden="true">
    <path v-if="!human" :d="path" :fill="paint.fill" />
    <circle v-else cx="20" cy="20" r="16" :fill="paint.fill" />
    <ellipse v-if="!human" cx="15.2" cy="19.2" rx="2.1" ry="3.1" fill="#1A1D24" transform="rotate(-12 15.2 19.2)" />
    <ellipse v-if="!human" cx="24.6" cy="19.2" rx="2.1" ry="3.1" fill="#1A1D24" transform="rotate(12 24.6 19.2)" />
    <circle v-if="human" cx="20" cy="16" r="5" :fill="paint.ink" />
    <path v-if="human" d="M10 30c2.2-5 6-7.5 10-7.5S27.8 25 30 30" :fill="paint.ink" />
  </svg>
</template>

<script setup>
import { computed } from 'vue';
import { colorById, validShape } from '@/utils/botAvatar';

const props = defineProps({
  shape: { type: String, default: 'circle' },
  color: { type: String, default: 'gray' },
  human: { type: Boolean, default: false },
  size: { type: Number, default: 22 },
});

const paint = computed(() => colorById(props.human ? 'gray' : props.color));
const path = computed(() => SHAPES[validShape(props.shape)] || SHAPES.circle);

const SHAPES = {
  circle: 'M20 4.5c8.4 0 15.2 6.6 15.2 15.2S28.4 35 20 35 4.8 28.2 4.8 19.7 11.6 4.5 20 4.5z',
  cloud: 'M12 28.5c-4.4 0-7.6-3-7.6-6.8 0-3.3 2.4-6 5.6-6.6C11.2 10.8 15 8 19.6 8c4.2 0 7.8 2.4 9.3 6 3.3.4 5.9 3.2 5.9 6.6 0 3.8-3.2 6.9-7.4 6.9H12z',
  'rounded-square': 'M12 6.5h16c3.4 0 6 2.6 6 6v15c0 3.4-2.6 6-6 6H12c-3.4 0-6-2.6-6-6v-15c0-3.4 2.6-6 6-6z',
  star: 'M20 3.8l3.4 10.2 10.6.2-8.4 6.5 3.1 10.2L20 25.2l-8.7 5.7 3.1-10.2-8.4-6.5 10.6-.2z',
  flower: 'M20 8.2c2.2-3.4 7.2-2.6 8.2 1.2 3.8-.8 6.6 3.4 4.4 6.6 3.4 2.2 2.6 7.2-1.2 8.2.8 3.8-3.4 6.6-6.6 4.4-2.2 3.4-7.2 2.6-8.2-1.2-3.8.8-6.6-3.4-4.4-6.6-3.4-2.2-2.6-7.2 1.2-8.2-.8-3.8 3.4-6.6 6.6-4.4z',
  heart: 'M20 33.2S6.5 24.6 6.5 15.6C6.5 10.8 10 7.6 14.4 7.6c2.6 0 4.6 1.3 5.6 3.2 1-1.9 3-3.2 5.6-3.2 4.4 0 7.9 3.2 7.9 8 0 9-13.5 17.6-13.5 17.6z',
  drop: 'M20 4.8c0 0 11.4 12.2 11.4 19.2 0 6.2-5.1 11.2-11.4 11.2S8.6 30.2 8.6 24C8.6 17 20 4.8 20 4.8z',
  pill: 'M13 9.5h14c5 0 9 4 9 9s-4 9-9 9H13c-5 0-9-4-9-9s4-9 9-9z',
  triangle: 'M20 5.2l14.2 26.2H5.8z',
  pentagon: 'M20 4.6l14.4 10.4-5.5 16.8H11.1L5.6 15z',
  splat: 'M20 5.4c2.4 0 3.6 2.2 3.2 4.2 2.2-1.4 5.2-.4 5.6 2.2 2.4-.2 4.4 2.2 3.4 4.4 2.2 1.2 2.2 4.6 0 5.8 1 2.2-1 4.6-3.4 4.4-.4 2.6-3.4 3.6-5.6 2.2.4 2-1 4.2-3.2 4.2s-3.6-2.2-3.2-4.2c-2.2 1.4-5.2.4-5.6-2.2-2.4.2-4.4-2.2-3.4-4.4-2.2-1.2-2.2-4.6 0-5.8-1-2.2 1-4.6 3.4-4.4.4-2.6 3.4-3.6 5.6-2.2C16.4 7.6 17.6 5.4 20 5.4z',
  hexagon: 'M20 4.4l13.2 7.6v15.2L20 34.8 6.8 27.2V12z',
  snowflake: 'M18.4 4.6h3.2v8.1l5.6-5.6 2.3 2.3-5.6 5.6h8.1v3.2h-8.1l5.6 5.6-2.3 2.3-5.6-5.6v8.1h-3.2v-8.1l-5.6 5.6-2.3-2.3 5.6-5.6H5.9v-3.2h8.1L8.4 9.4l2.3-2.3 5.6 5.6z',
};
</script>

<style scoped>
.bot-av { display: inline-block; vertical-align: middle; flex: 0 0 auto; }
</style>
