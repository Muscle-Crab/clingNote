<template>
  <section v-if="ready" class="task-section" data-test="owner-team-boss">
    <div class="task-list-header">
      <div class="task-count">
        <h2 class="task-count-label">Team</h2>
        <span class="task-count-badge">{{ tickets.length }}</span>
      </div>
    </div>
    <button v-for="t in tickets" :key="t.id" type="button" class="owner-team-row" :data-test="'owner-ticket-' + t.id" @click="open(t)">
      <span class="owner-team-title">{{ t.key }} {{ t.title }}</span>
      <AssigneeChip :members="members" :assignee-id="assigneeOf(t)" />
    </button>
    <p v-for="ev in activity" :key="ev.id" class="owner-team-act" data-test="owner-activity-row">
      <BotAvatar v-if="botOf(ev)" :shape="botOf(ev).avatarShape" :color="botOf(ev).avatarColor" :size="18" />
      <span>{{ ev.actorName }} · {{ ev.action }}</span>
    </p>
  </section>
</template>

<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';
import { teamApi } from '@/composables/useTeam';
import AssigneeChip from '@/components/team/AssigneeChip.vue';
import BotAvatar from '@/components/team/BotAvatar.vue';
import { avatarFor } from '@/utils/botAvatar';

const router = useRouter();
const ready = ref(false);
const workspaceId = ref('');
const members = ref([]);
const tickets = ref([]);
const activity = ref([]);
let timer = null;

const assigneeOf = (t) => t.assigneeBotId || t.assigneeHumanUid || (t.status === 'in_review' ? t.authorBotId : '') || '';
const botOf = (ev) => {
  const m = members.value.find((x) => x.id === ev.actorId && x.type === 'bot');
  return m ? { ...m, ...avatarFor(m, members.value) } : null;
};
const open = (t) => router.push({ path: '/team', query: { ticket: t.id } });

const load = async () => {
  try {
    const session = await teamApi('session');
    const ws = (session.workspaces || [])[0];
    if (!ws || ws.role !== 'owner') { ready.value = false; return; }
    workspaceId.value = ws.id || ws.workspaceId;
    const board = await teamApi('board', { workspaceId: workspaceId.value });
    members.value = board.members || [];
    tickets.value = (board.tickets || []).filter((t) => t.status !== 'done').slice(0, 8);
    try {
      const act = await teamApi('listActivity', { workspaceId: workspaceId.value, limit: 6 });
      activity.value = act.events || [];
    } catch (e) { activity.value = []; }
    ready.value = true;
  } catch (e) { ready.value = false; }
};

onMounted(() => {
  load();
  timer = setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, 15000);
});
onBeforeUnmount(() => { if (timer) clearInterval(timer); });
</script>

<style scoped>
.task-section { margin-top: 8px; }
.task-list-header { display: flex; align-items: center; justify-content: space-between; padding: var(--sp-2, 8px) 0; }
.task-count { display: flex; align-items: center; gap: 8px; }
.task-count-label { margin: 0; font-size: 24px; line-height: 28px; font-weight: 800; color: var(--c-text, #F2F5FC); }
.task-count-badge { font-size: 12px; font-weight: 700; background: var(--c-accent-soft, #19224A); color: var(--c-accent-text, #8FA8FF); padding: 2px 10px; border-radius: 999px; }
.owner-team-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; text-align: left; background: var(--c-surface, #101A33); border: 1px solid var(--c-border, #1A2846); border-radius: 12px; padding: 8px 10px; margin-bottom: 8px; color: inherit; }
.owner-team-title { font-size: 14px; font-weight: 600; }
.owner-team-act { display: flex; align-items: center; gap: 6px; margin: 4px 0; font-size: 12px; color: var(--c-text-2, #A9B4CC); }
</style>
