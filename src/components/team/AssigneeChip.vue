<template>
  <span class="chip" :class="['chip--' + look.kind, 'chip--' + look.avatarColor]" :data-test="testId" :title="look.name">
    <BotBlob v-if="look.kind === 'bot'" :shape="look.avatarShape" :color="look.avatarColor" :size="18" />
    <svg v-else-if="look.kind === 'human'" class="chip-person" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <circle cx="12" cy="8" r="3.4" fill="currentColor" />
      <path d="M5.2 19.2c.6-3.6 3.2-5.4 6.8-5.4s6.2 1.8 6.8 5.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
    </svg>
    <span v-else class="chip-dot" aria-hidden="true"></span>
    <span class="chip-name">{{ look.name }}</span>
  </span>
</template>

<script setup>
import { computed } from 'vue';
import BotBlob from './BotBlob.vue';
import { lookForMember, lookForTicket } from '@/utils/teamAvatars';

const props = defineProps({
  ticket: { type: Object, default: null },
  member: { type: Object, default: null },
  members: { type: Array, default: () => [] },
  testId: { type: String, default: 'assignee-chip' },
});
const look = computed(() => (props.member ? lookForMember(props.member) : lookForTicket(props.ticket, props.members)));
</script>

<style scoped>
.chip {
  display: inline-flex; align-items: center; gap: 5px; max-width: 100%;
  border-radius: 999px; padding: 2px 8px 2px 4px; font-size: 11px; font-weight: 700;
  line-height: 1.2; border: 1px solid transparent;
}
.chip-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip-person { flex: 0 0 auto; }
.chip-dot { width: 10px; height: 10px; border-radius: 50%; background: #8B93A7; margin: 0 3px; }
.chip--bot { background: color-mix(in srgb, currentColor 14%, transparent); }
.chip--unassigned { background: #E6E8EE; color: #4B5568; border-color: #C5CAD6; }
.chip--human { background: #E8EEF8; color: #243044; border-color: #C5D0E4; }
.chip--white { color: #3A342C; background: #F7F3EA; border-color: #D9D0C0; }
.chip--brown { color: #5A3824; background: #F3E6DC; border-color: #D7BBA8; }
.chip--red { color: #8E2F28; background: #FBE4E1; border-color: #F0B8B2; }
.chip--orange { color: #8A4514; background: #FDE8D4; border-color: #F3C49A; }
.chip--amber { color: #7A5A10; background: #FBEFC8; border-color: #E8D48A; }
.chip--green { color: #1E6A40; background: #DDF3E6; border-color: #A9D9BE; }
.chip--teal { color: #14685E; background: #D7F1ED; border-color: #9ED4CC; }
.chip--blue { color: #1E4F96; background: #DCE8FA; border-color: #A9C4EE; }
.chip--purple { color: #543894; background: #EBE3FA; border-color: #C9B6EE; }
.chip--pink { color: #8A345C; background: #FBE3EE; border-color: #F0B6D0; }
.chip--gray { color: #3E4658; background: #E6E8EE; border-color: #C5CAD6; }
:global(html[data-theme="dark"]) .chip--unassigned { background: #2A3144; color: #D5DBE8; border-color: #4A556C; }
:global(html[data-theme="dark"]) .chip--human { background: #243044; color: #E6E9EF; border-color: #3A4A68; }
:global(html[data-theme="dark"]) .chip--white { background: #3A3832; color: #F4F0E6; border-color: #6A6458; }
:global(html[data-theme="dark"]) .chip--brown { background: #3A2A22; color: #F0D2C0; border-color: #8B5A3C; }
:global(html[data-theme="dark"]) .chip--red { background: #3A2220; color: #F6C2BC; border-color: #E25B4C; }
:global(html[data-theme="dark"]) .chip--orange { background: #3A2A1C; color: #F8D0A8; border-color: #F08A3A; }
:global(html[data-theme="dark"]) .chip--amber { background: #3A3218; color: #F6E3A0; border-color: #E8B43A; }
:global(html[data-theme="dark"]) .chip--green { background: #1C3326; color: #BFE8CE; border-color: #3FA36A; }
:global(html[data-theme="dark"]) .chip--teal { background: #1A3330; color: #B6E6E0; border-color: #2A9D8F; }
:global(html[data-theme="dark"]) .chip--blue { background: #1C2C48; color: #C5D8F8; border-color: #3D7EDB; }
:global(html[data-theme="dark"]) .chip--purple { background: #2A2444; color: #D8CCF6; border-color: #8B6AD6; }
:global(html[data-theme="dark"]) .chip--pink { background: #3A2430; color: #F6C6DA; border-color: #E07AA8; }
:global(html[data-theme="dark"]) .chip--gray { background: #2A3144; color: #D5DBE8; border-color: #4A556C; }
</style>
