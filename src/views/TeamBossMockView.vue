<template>
  <div class="tb-mock" :class="theme" data-test="team-boss-mock">
    <header>
      <p>Friday</p>
      <h1>Today</h1>
    </header>
    <section class="tb-keep">
      <p>Day picker, lock card, progress, and today's tasks stay on Home.</p>
      <ul>
        <li>Walk the dog</li>
        <li>Review Team screenshots</li>
      </ul>
    </section>
    <TeamBossHome v-if="!guest" :demo-view="demo" />
    <p v-else class="tb-guest" data-test="team-boss-guest">Today's tasks stay here. Team stays off this Home.</p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import TeamBossHome from '@/components/team/TeamBossHome.vue';

const route = useRoute();
const theme = computed(() => (route.query.theme === 'light' ? 'theme-light' : 'theme-dark'));
const guest = computed(() => route.query.guest === '1');

const demo = {
  members: [
    { id: 'bot_nori', type: 'bot', displayName: 'Nori', verifiedName: 'Nori', avatarShape: 'circle', avatarColor: 'blue' },
    { id: 'bot_ad', type: 'bot', displayName: 'Ad', verifiedName: 'Ad', avatarShape: 'cloud', avatarColor: 'orange' },
    { id: 'bot_ian', type: 'bot', displayName: 'Ian', verifiedName: 'Ian', avatarShape: 'rounded-square', avatarColor: 'green' },
    { id: 'bot_crabby', type: 'bot', displayName: 'Crabby', verifiedName: 'Crabby', avatarShape: 'star', avatarColor: 'red' },
  ],
  bots: [
    { id: 'bot_nori', name: 'Nori', avatarShape: 'circle', avatarColor: 'blue', state: 'idle', ticket: null },
    { id: 'bot_ad', name: 'Ad', avatarShape: 'cloud', avatarColor: 'orange', state: 'working', ticket: { key: 'CN-2', title: 'Claim next Ready ticket', status: 'in_progress' } },
    { id: 'bot_ian', name: 'Ian', avatarShape: 'rounded-square', avatarColor: 'green', state: 'working', ticket: { key: 'CN-4', title: 'Review storage rules', status: 'in_review' } },
    { id: 'bot_crabby', name: 'Crabby', avatarShape: 'star', avatarColor: 'red', state: 'working', ticket: { key: 'CN-3', title: 'Mobile Team board', status: 'in_progress' } },
  ],
  reviews: [
    { ticketId: 't4', key: 'CN-4', title: 'Review storage rules', reviewerBotId: 'bot_ian', testResults: { passed: true, summary: 'Rules deny client reads' } },
  ],
  screenshots: [
    { ticketId: 't4', key: 'CN-4', attachmentId: 'att_demo', name: 'rules.png', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
  ],
  prs: [
    { id: 'pr1', repo: 'Muscle-Crab/clingNote', number: 32, key: 'CN-4', url: 'https://github.com/Muscle-Crab/clingNote/pull/32', reviewStatus: 'open' },
  ],
  activity: [
    { id: 'a1', actorId: 'bot_ad', actorName: 'Ad', action: 'ticket.claim', ticketId: 't2' },
    { id: 'a2', actorId: 'bot_crabby', actorName: 'Crabby', action: 'ticket.submit_review', ticketId: 't4' },
  ],
};
</script>

<style scoped>
.tb-mock { min-height: 100vh; padding: 24px 16px 48px; font-family: system-ui, sans-serif; }
.theme-dark { background: #12141a; color: #f3f0ea; --c-surface: rgba(255,255,255,.06); }
.theme-light { background: #f6f3ee; color: #1b2437; --c-surface: rgba(27,36,55,.06); }
.tb-keep { margin: 12px 0; padding: 12px; border-radius: 16px; background: rgba(127,127,127,.12); }
.tb-guest { margin-top: 16px; }
</style>
