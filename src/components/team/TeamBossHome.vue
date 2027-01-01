<template>
  <section v-if="visible" class="tbh" data-test="team-boss-home">
    <h2 class="tbh-title">Team</h2>
    <button type="button" class="tbh-pause" data-test="team-boss-pause" @click="togglePause">{{ view.paused ? 'Resume all bots' : 'Pause all bots' }}</button>
    <div class="tbh-bots">
      <article v-for="bot in view.bots" :key="bot.id" class="tbh-bot" :data-test="'team-boss-bot-' + bot.id">
        <BotBlob :shape="bot.avatarShape || 'circle'" :color="bot.avatarColor || 'gray'" :size="28" />
        <div>
          <b>{{ bot.name }}</b>
          <p>{{ bot.state }}<template v-if="bot.ticket"> · {{ bot.ticket.key }} {{ bot.ticket.title }} · {{ bot.ticket.status }}</template><template v-else> · no ticket</template></p>
        </div>
      </article>
    </div>

    <h3>Reviews</h3>
    <p v-if="!view.reviews.length" class="tbh-muted">No reviews waiting.</p>
    <p v-for="row in view.reviews" :key="row.ticketId" class="tbh-line" data-test="team-boss-review">
      <AssigneeChip :members="view.members" :assignee-id="row.reviewerBotId || ''" />
      <span>{{ row.key }} {{ row.title }}</span>
      <span v-if="row.testResults"> · tests {{ row.testResults.passed ? 'passed' : 'failed' }}: {{ row.testResults.summary }}</span>
      <span v-else> · tests pending</span>
    </p>

    <h3>Screenshots</h3>
    <p v-if="!shots.length && !view.screenshots.length" class="tbh-muted">No screenshots yet.</p>
    <div class="tbh-shots">
      <figure v-for="shot in shots" :key="shot.attachmentId" data-test="team-boss-shot">
        <img :src="shot.src" :alt="shot.name" />
        <figcaption>{{ shot.key }} · {{ shot.name }}</figcaption>
      </figure>
      <p v-for="shot in view.screenshots.filter((s) => !shots.some((x) => x.attachmentId === s.attachmentId))" :key="shot.attachmentId" class="tbh-muted">{{ shot.key }} · {{ shot.name }}</p>
    </div>

    <h3>PRs</h3>
    <p v-if="!view.prs.length" class="tbh-muted">No linked PRs.</p>
    <p v-for="pr in view.prs" :key="pr.id" class="tbh-line" data-test="team-boss-pr">
      <a v-if="pr.url" :href="pr.url" target="_blank" rel="noopener noreferrer">{{ pr.repo }}#{{ pr.number }}</a>
      <span v-else>{{ pr.repo }}#{{ pr.number }}</span>
      <span v-if="pr.key"> · {{ pr.key }}</span>
      <span v-if="pr.reviewStatus"> · {{ pr.reviewStatus }}</span>
    </p>

    <h3>Activity</h3>
    <p v-if="!view.activity.length" class="tbh-muted">No activity yet.</p>
    <p v-for="ev in view.activity" :key="ev.id" class="tbh-line" data-test="team-boss-activity">
      <BotBlob v-if="activityBot(ev)" :shape="activityBot(ev).avatarShape" :color="activityBot(ev).avatarColor" :size="18" />
      <span>{{ ev.actorName || ev.actorId }} · {{ ev.action }}<template v-if="ev.ticketId"> · {{ ev.ticketId }}</template></span>
    </p>
  </section>
</template>

<script setup>
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import BotBlob from './BotBlob.vue';
import AssigneeChip from './AssigneeChip.vue';
import { teamApi } from '@/composables/useTeam';
import { lookForMember } from '@/utils/teamAvatars';

const props = defineProps({
  uid: { type: String, default: '' },
  demoView: { type: Object, default: null },
});

const visible = ref(false);
const view = ref({ paused: false, bots: [], reviews: [], screenshots: [], prs: [], activity: [], members: [] });
const shots = ref([]);
const workspaceId = ref('');
let timer = null;

const activityBot = (ev) => {
  const m = (view.value.members || []).find((x) => x.id === ev.actorId && x.type === 'bot');
  return m ? lookForMember(m) : null;
};

const loadShots = async () => {
  if (props.demoView) {
    shots.value = (props.demoView.screenshots || []).filter((s) => s.src);
    return;
  }
  const next = [];
  for (const shot of (view.value.screenshots || []).slice(0, 4)) {
    try {
      const file = await teamApi('readScreenshot', { workspaceId: workspaceId.value, ticketId: shot.ticketId, attachmentId: shot.attachmentId });
      next.push({ ...shot, src: `data:${file.contentType};base64,${file.dataBase64}` });
    } catch (e) { /* owner-only read; skip a missing file */ }
  }
  shots.value = next;
};

const load = async () => {
  if (props.demoView) {
    view.value = props.demoView;
    visible.value = true;
    await loadShots();
    return;
  }
  if (!props.uid) { visible.value = false; return; }
  try {
    const session = await teamApi('session');
    const owned = (session.workspaces || []).find((w) => w.role === 'owner' && w.status !== 'archived');
    if (!owned) { visible.value = false; return; }
    workspaceId.value = owned.id;
    view.value = await teamApi('ownerHome', { workspaceId: owned.id });
    visible.value = true;
    await loadShots();
  } catch (e) {
    visible.value = false;
  }
};

onMounted(() => {
  load();
  timer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    load();
  }, 20000);
});
onBeforeUnmount(() => { if (timer) clearInterval(timer); });
watch(() => props.uid, load);

const togglePause = async () => {
  if (props.demoView || !workspaceId.value) return;
  await teamApi('setWorkspacePaused', { workspaceId: workspaceId.value, paused: !view.value.paused });
  await load();
};
</script>

<style scoped>
.tbh { margin: 16px 0 8px; padding: 12px; border-radius: 16px; background: var(--c-surface, rgba(127,127,127,.12)); color: inherit; }
.tbh-title { margin: 0 0 8px; font-size: 1.05rem; }
.tbh h3 { margin: 12px 0 6px; font-size: .85rem; opacity: .8; }
.tbh-bots { display: flex; flex-direction: column; gap: 8px; }
.tbh-bot { display: flex; gap: 8px; align-items: center; }
.tbh-bot p, .tbh-line, .tbh-muted { margin: 0; font-size: .82rem; }
.tbh-line { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 4px 0; }
.tbh-shots { display: flex; flex-wrap: wrap; gap: 8px; }
.tbh-shots img { width: 72px; height: 72px; object-fit: cover; border-radius: 10px; }
.tbh-shots figcaption { font-size: 11px; max-width: 72px; }
.tbh a { color: inherit; }
.tbh-pause { margin: 0 0 8px; }
</style>
