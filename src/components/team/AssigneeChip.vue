<template>
  <span class="as-chip" :class="{ 'as-chip--empty': !assignee }" :style="chipStyle" data-test="assignee-chip">
    <BotAvatar v-if="assignee && assignee.type === 'bot'" :shape="assignee.avatarShape" :color="assignee.avatarColor" :size="18" />
    <BotAvatar v-else-if="assignee" human :size="18" />
    <span>{{ assignee ? assignee.name : 'Unassigned' }}</span>
  </span>
</template>

<script setup>
import { computed } from 'vue';
import BotAvatar from './BotAvatar.vue';
import { avatarFor, colorById } from '@/utils/botAvatar';

const props = defineProps({
  members: { type: Array, default: () => [] },
  assigneeId: { type: String, default: '' },
});

const assignee = computed(() => {
  if (!props.assigneeId) return null;
  const m = (props.members || []).find((x) => x.id === props.assigneeId);
  if (!m) return { type: 'human', name: props.assigneeId };
  const look = m.type === 'bot' ? avatarFor(m, props.members) : {};
  return { type: m.type, name: m.verifiedName || m.displayName || m.id, ...look };
});

const chipStyle = computed(() => {
  if (!assignee.value || assignee.value.type !== 'bot') {
    return { background: 'rgba(139,147,167,.18)', color: 'inherit', borderColor: 'rgba(139,147,167,.45)' };
  }
  const c = colorById(assignee.value.avatarColor);
  return { background: c.fill + '33', color: 'inherit', borderColor: c.fill };
});
</script>

<style scoped>
.as-chip { display: inline-flex; align-items: center; align-self: flex-start; width: fit-content; gap: 5px; border: 1px solid; border-radius: 999px; padding: 1px 8px 1px 3px; font-size: 11px; font-weight: 700; line-height: 18px; }
.as-chip--empty { opacity: .85; }
</style>
