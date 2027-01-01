<template>
  <div class="lab" data-test="team-labels-mock">
    <div class="lab-bar">
      <button type="button" data-test="labels-light" @click="setTheme('light')">Light</button>
      <button type="button" data-test="labels-dark" @click="setTheme('dark')">Dark</button>
    </div>
    <section class="lab-panel" data-test="labels-light-panel">
      <h1>Ticket labels · light</h1>
      <div class="lab-row">
        <AssigneeChip v-for="bot in bots" :key="'l-' + bot.id" :member="bot" :test-id="'light-' + bot.id" />
        <AssigneeChip :member="human" test-id="light-human" />
        <AssigneeChip :ticket="{}" :members="[]" test-id="light-unassigned" />
      </div>
      <div class="lab-shapes">
        <figure v-for="shape in shapes" :key="'ls-' + shape">
          <BotBlob :shape="shape" color="blue" :size="48" />
          <figcaption>{{ shape }}</figcaption>
        </figure>
      </div>
    </section>
    <section class="lab-panel lab-panel--dark" data-test="labels-dark-panel">
      <h1>Ticket labels · dark</h1>
      <div class="lab-row">
        <AssigneeChip v-for="bot in bots" :key="'d-' + bot.id" :member="bot" :test-id="'dark-' + bot.id" />
        <AssigneeChip :member="human" test-id="dark-human" />
        <AssigneeChip :ticket="{}" :members="[]" test-id="dark-unassigned" />
      </div>
      <div class="lab-shapes">
        <figure v-for="shape in shapes" :key="'ds-' + shape">
          <BotBlob :shape="shape" color="orange" :size="48" />
          <figcaption>{{ shape }}</figcaption>
        </figure>
      </div>
    </section>
  </div>
</template>

<script setup>
import { onMounted } from 'vue';
import { useRoute } from 'vue-router';
import AssigneeChip from '@/components/team/AssigneeChip.vue';
import BotBlob from '@/components/team/BotBlob.vue';
import { SHAPES } from '@/utils/teamAvatars';
import { TEAM_DEMO } from '@/utils/teamDemo';

const route = useRoute();
const shapes = SHAPES;
const bots = TEAM_DEMO.members.filter((m) => m.type === 'bot');
const human = TEAM_DEMO.members.find((m) => m.type === 'human');
const setTheme = (theme) => { document.documentElement.setAttribute('data-theme', theme); };
onMounted(() => setTheme(route.query.theme === 'dark' ? 'dark' : 'light'));
</script>

<style scoped>
.lab { font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.lab-bar { display: flex; gap: 8px; padding: 12px; }
.lab-panel { padding: 16px; background: #F6F4EF; color: #1C1915; }
.lab-panel--dark { background: #0A1226; color: #E6E9EF; }
.lab-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 18px; }
.lab-shapes { display: flex; flex-wrap: wrap; gap: 12px; }
.lab-shapes figure { margin: 0; text-align: center; font-size: 11px; }
.lab-panel--dark :deep(.chip--unassigned),
.lab-panel--dark :deep(.chip--gray) { background: #2A3144; color: #D5DBE8; border-color: #4A556C; }
.lab-panel--dark :deep(.chip--human) { background: #243044; color: #E6E9EF; border-color: #3A4A68; }
.lab-panel--dark :deep(.chip--blue) { background: #1C2C48; color: #C5D8F8; border-color: #3D7EDB; }
.lab-panel--dark :deep(.chip--orange) { background: #3A2A1C; color: #F8D0A8; border-color: #F08A3A; }
.lab-panel--dark :deep(.chip--green) { background: #1C3326; color: #BFE8CE; border-color: #3FA36A; }
.lab-panel--dark :deep(.chip--red) { background: #3A2220; color: #F6C2BC; border-color: #E25B4C; }
</style>
