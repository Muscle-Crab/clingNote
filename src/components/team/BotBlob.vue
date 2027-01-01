<template>
  <svg class="blob" :class="'blob--' + color" viewBox="0 0 64 64" :width="size" :height="size" aria-hidden="true" focusable="false">
    <g :fill="fill" :stroke="stroke" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round">
      <path v-if="shape === 'circle'" d="M32 7.5c13.2-.4 24.2 10.2 24.6 23.4.4 13.4-10.4 24.8-23.8 25.1C19.2 56.3 8.2 45.6 7.8 32.2 7.4 18.8 18.6 7.9 32 7.5z" />
      <path v-else-if="shape === 'cloud'" d="M18.5 44.5c-6.4.2-11.4-4.6-11.2-10.4.2-5.2 4.4-9.2 9.6-9.4 1.2-7.2 7.4-12.4 14.8-12.2 6.6.2 12.1 4.8 13.6 11 5.4.4 9.6 4.8 9.5 10.2-.1 5.8-4.8 10.4-10.6 10.6H18.5z" />
      <path v-else-if="shape === 'rounded-square'" d="M16.2 9.4h31.2c4.6 0 8.2 3.6 8.2 8.1v29.2c0 4.6-3.7 8.2-8.3 8.2H16.4c-4.6 0-8.2-3.7-8.2-8.3V17.6c0-4.6 3.5-8.2 8-8.2z" />
      <path v-else-if="shape === 'star'" d="M32 6.8l6.4 16.2 17.4.8-13.4 11.2 4.4 16.8L32 42.6 17.2 51.8l4.4-16.8L8.2 23.8l17.4-.8z" />
      <path v-else-if="shape === 'flower'" d="M32 8.2c4.2 0 7.4 4.4 6.6 8.6 3.8-2.4 9.2-1.2 11.2 2.6 2 3.8.2 8.8-3.6 10.6 4.2 1.2 6.8 5.8 5.4 9.8-1.4 4-6.4 6-10.4 4.4.8 4.4-2.2 8.6-6.6 9.2-4.4.6-8.4-2.8-8.6-7.2-3.8 2.2-9 .8-10.8-3.2-1.8-4 .4-8.8 4.4-10.2-4-1.6-6-6.6-4.2-10.4 1.8-3.8 7-5.2 10.8-3.2C26.4 12.4 27.8 8.2 32 8.2z" />
      <path v-else-if="shape === 'heart'" d="M32 54.2S9.6 40.4 9.4 25.8C9.2 17.2 15.4 11 23.2 11.2c4.4.1 7.6 2.6 8.8 5.4 1.2-2.8 4.5-5.4 8.9-5.4 7.8 0 13.8 6.4 13.6 14.8C54.2 40.6 32 54.2 32 54.2z" />
      <path v-else-if="shape === 'drop'" d="M32 6.6c.4 0 16.8 18.6 16.8 30.4 0 9.6-7.4 17.2-16.8 17.2S15.2 46.6 15.2 37C15.2 25.2 31.6 6.6 32 6.6z" />
      <path v-else-if="shape === 'pill'" d="M20.4 14.2h23.2c8.2 0 14.8 6.6 14.8 14.8v6c0 8.2-6.6 14.8-14.8 14.8H20.4C12.2 49.8 5.6 43.2 5.6 35v-6c0-8.2 6.6-14.8 14.8-14.8z" />
      <path v-else-if="shape === 'triangle'" d="M32 8.4c1.2 0 22.6 38.6 22.2 41.2-.4 2.6-4.2 4.2-22.2 4.2S10.2 52.2 9.8 49.6C9.4 47 30.8 8.4 32 8.4z" />
      <path v-else-if="shape === 'pentagon'" d="M32 7.2l21.4 15.2-8.2 25.2H18.8L10.6 22.4z" />
      <path v-else-if="shape === 'splat'" d="M29.4 7.8c4.8-1.6 8.2 2.2 8.8 6.2 3.6-2.8 9.4-1.4 10.8 3.2 1.2 4-1.2 7.2.6 10.2 3.8 1.2 6.4 5.6 4.8 9.6-1.4 3.6-5.6 4.6-7.2 7.6-1.4 4.2-6.4 6.6-10.4 4.6-3.2 3.4-9.2 3.2-12.2-.4-2.2-2.6-1.6-6.4-4.4-8.4-4.2-1.6-6.2-6.8-4-10.6 1.8-3.2 5.6-3.8 7-7.2.8-4.4 3.4-8.2 6.2-9.8z" />
      <path v-else-if="shape === 'hexagon'" d="M32 6.8l20.4 11.6v23.2L32 53.2 11.6 41.6V18.4z" />
      <g v-else fill="none" :stroke="fill" stroke-width="4.4">
        <path d="M32 9.5v45" />
        <path d="M13.2 20.2l37.6 23.6" />
        <path d="M13.2 43.8l37.6-23.6" />
        <path d="M32 16.2l-4.2-3.4M32 16.2l4.2-3.4M32 47.8l-4.2 3.4M32 47.8l4.2 3.4" />
        <path d="M18.6 23.4l-5.2.2M18.6 23.4l-1.6-4.8M45.4 40.6l5.2-.2M45.4 40.6l1.6 4.8" />
        <path d="M18.6 40.6l-5.2-.2M18.6 40.6l-1.6 4.8M45.4 23.4l5.2.2M45.4 23.4l1.6-4.8" />
        <circle cx="32" cy="32" r="8.2" :fill="fill" stroke="none" />
      </g>
    </g>
    <ellipse cx="25.2" cy="30.4" rx="2.3" ry="3.3" :fill="eyes" />
    <ellipse cx="38.8" cy="30.4" rx="2.3" ry="3.3" :fill="eyes" />
  </svg>
</template>

<script setup>
import { computed } from 'vue';
import { COLOR_HEX, eyeFill } from '@/utils/teamAvatars';

const props = defineProps({
  shape: { type: String, default: 'circle' },
  color: { type: String, default: 'gray' },
  size: { type: [Number, String], default: 22 },
});
const fill = computed(() => COLOR_HEX[props.color] || COLOR_HEX.gray);
const stroke = computed(() => (props.color === 'white' ? '#C8C0B0' : 'rgba(20,16,12,.18)'));
const eyes = computed(() => eyeFill(props.color));
</script>

<style scoped>
.blob { display: block; flex: 0 0 auto; }
</style>
