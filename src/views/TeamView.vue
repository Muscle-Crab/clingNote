<template>
  <div class="tm" :class="{ 'tm--light': lightTheme }" data-test="team-page">
    <p v-if="error" class="tm-err" data-test="team-error">{{ error }}</p>
    <div v-if="!workspaceId && !demo" class="tm-start">
      <p class="tm-muted">Team is hidden until this account belongs to a workspace.</p>
      <button v-if="canBootstrap" type="button" class="tm-btn" data-test="team-bootstrap" :disabled="busy" @click="bootstrap">Start Team</button>
    </div>
    <template v-else>
      <div class="tm-bots" data-test="team-bots">
        <div v-for="bot in botRows" :key="bot.id" class="tm-bot" :data-test="'bot-row-' + bot.id">
          <span class="tm-bot-name">{{ bot.name }}</span>
          <span class="tm-bot-state" :data-test="'bot-state-' + bot.id">{{ bot.stateLabel }}</span>
          <span class="tm-bot-ticket" :data-test="'bot-ticket-' + bot.id">{{ bot.ticketLabel }}</span>
          <span v-if="isOwner" class="tm-overflow">
            <button type="button" class="tm-mini tm-more" :data-test="'bot-menu-' + bot.id" :aria-expanded="menuBotId === bot.id ? 'true' : 'false'" @click="menuBotId = menuBotId === bot.id ? '' : bot.id">⋯</button>
            <button v-if="menuBotId === bot.id" type="button" class="tm-mini" :data-test="'bot-remove-' + bot.id" :disabled="busy || demo" @click="removeBot(bot.id)">Remove</button>
          </span>
        </div>
      </div>
      <div v-if="botFormOpen && isOwner" class="tm-create-bot" data-test="team-create-bot-form">
        <input v-model="botForm.name" data-test="team-bot-name" maxlength="40" />
        <button type="button" class="tm-btn" data-test="team-bot-save" :disabled="busy" @click="createBot">Create</button>
      </div>
      <div v-if="createdBot" class="tm-panel tm-connect-panel" data-test="team-bot-connect">
        <p class="tm-connect" data-test="team-bot-message">{{ createdBot.connectMessage }}</p>
        <button type="button" class="tm-mini" data-test="team-bot-copy" @click="copyConnect">Copy</button>
        <p class="tm-muted" data-test="team-bot-expiry">Expires {{ expiryLabel(createdBot.expiresAt) }}</p>
      </div>
      <div class="tm-tools">
        <button type="button" class="tm-btn" data-test="team-new" :disabled="busy" @click="creating = true">Create ticket</button>
        <button v-if="isOwner" type="button" class="tm-btn" data-test="team-create-bot" :disabled="busy" @click="botFormOpen = true">Create bot</button>
        <label class="tm-filter">Filter
          <select v-model="filter" data-test="team-filter">
            <option value="all">All</option>
            <option value="personal">Personal</option>
            <option value="work">Work</option>
            <option value="urgent">Urgent</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </label>
      </div>
      <div class="tm-board" data-test="team-board">
        <section v-for="col in columns" :key="col.id" class="tm-col" :data-test="'team-col-' + col.id" @dragover.prevent @drop.prevent="dropOn(col.id)">
          <h2>{{ col.label }} <small>{{ ticketsIn(col.id).length }}</small></h2>
          <article v-for="t in ticketsIn(col.id)" :key="t.id" class="tm-card" :data-test="'ticket-' + t.id" :draggable="canDrag" @click="open(t)" @dragstart="dragId = t.id" @pointerdown="pressStart(t, $event)" @pointerup="pressEnd" @pointercancel="pressEnd">
            <span class="tm-card-key">{{ t.key }}</span>
            <span class="tm-card-title">{{ t.title }}</span>
            <span v-if="t.description" class="tm-card-desc">{{ t.description }}</span>
            <span class="tm-card-meta">
              <em>{{ t.priority }}</em>
              <em>{{ t.category === 'personal' ? 'Personal' : 'Work' }}</em>
            </span>
            <label class="tm-assignee" @click.stop>
              <select :value="t.assigneeBotId || ''" :data-test="'ticket-assignee-' + t.id" :disabled="busy || !isOwner" @change="setAssignee(t, $event.target.value)">
                <option value="">Unassigned</option>
                <option v-for="bot in botRows" :key="bot.id" :value="bot.id">{{ bot.name }}</option>
              </select>
            </label>
            <span v-if="canDrag" class="tm-move" @click.stop>
              <button type="button" class="tm-mini" :data-test="'ticket-move-' + t.id" @click="moveMenuId = moveMenuId === t.id ? '' : t.id">Move to</button>
              <span v-if="moveMenuId === t.id" class="tm-move-menu" data-test="ticket-move-menu">
                <button v-for="dest in columns.filter((c) => c.id !== t.status)" :key="dest.id" type="button" class="tm-mini" @click="moveTicketTo(t, dest.id)">{{ dest.label }}</button>
              </span>
            </span>
          </article>
        </section>
      </div>
    </template>

    <div v-if="creating" class="tm-sheet" data-test="team-create" @click.self="creating = false">
      <form class="tm-panel" @submit.prevent="create">
        <h2>Create ticket</h2>
        <label>Title <input v-model="form.title" required maxlength="140" data-test="team-new-title" /></label>
        <label>Description <textarea v-model="form.description" rows="3" data-test="team-new-description" maxlength="2000" /></label>
        <label>Priority
          <select v-model="form.priority"><option>urgent</option><option>high</option><option>normal</option><option>low</option></select>
        </label>
        <label>Type
          <select v-model="form.category" data-test="team-new-category"><option value="work">Work</option><option value="personal">Personal</option></select>
        </label>
        <div class="tm-row">
          <button type="button" class="tm-mini" @click="creating = false">Cancel</button>
          <button type="submit" class="tm-btn" data-test="team-new-save" :disabled="busy || demo">Save</button>
        </div>
      </form>
    </div>

    <div v-if="selected" class="tm-sheet" data-test="team-detail" @click.self="selected = null">
      <div class="tm-panel">
        <p class="tm-card-key">{{ selected.key }}</p>
        <h2>{{ selected.title }}</h2>
        <p class="tm-muted">Description</p>
        <p data-test="ticket-description">{{ selected.description || '—' }}</p>
        <p class="tm-muted">Status {{ selected.status }} · {{ selected.priority }} · {{ selected.category === 'personal' ? 'Personal' : 'Work' }}</p>
        <label class="tm-assignee">Assignee
          <select :value="selected.assigneeBotId || ''" data-test="ticket-detail-assignee" :disabled="busy || !isOwner" @change="setAssignee(selected, $event.target.value)">
            <option value="">Unassigned</option>
            <option v-for="bot in botRows" :key="bot.id" :value="bot.id">{{ bot.name }}</option>
          </select>
        </label>
        <p class="tm-muted">Comments</p>
        <p v-if="!ticketNotes.length" class="tm-muted">No comments yet.</p>
        <p v-for="row in ticketNotes" :key="row.id" class="tm-comment" data-test="ticket-comment"><b>{{ row.author }}</b> {{ row.text }}</p>
        <form v-if="!demo" class="tm-row" @submit.prevent="sendComment">
          <input v-model="commentText" data-test="ticket-comment-text" maxlength="4000" />
          <button type="submit" class="tm-btn" :disabled="busy || !commentText">Comment</button>
        </form>
        <button type="button" class="tm-mini" @click="selected = null">Close</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onBeforeUnmount, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { teamApi } from '@/composables/useTeam';
import { TEAM_DEMO } from '@/utils/teamDemo';

const route = useRoute();
const demo = computed(() => process.env.NODE_ENV === 'development' && route.path === '/__mock/team');
const busy = ref(false);
const error = ref('');
const workspaceId = ref('');
const canBootstrap = ref(false);
const board = ref({ tickets: [], members: [], bots: [], workspace: null, me: null });
const filter = ref('all');
const creating = ref(false);
const selected = ref(null);
const form = reactive({ title: '', description: '', priority: 'normal', category: 'work' });
const commentText = ref('');
const ticketNotes = ref([]);
let refreshTimer = null;
const isOwner = computed(() => board.value.me && board.value.me.role === 'owner');
const lightTheme = ref(typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light');
const columns = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'ready', label: 'Ready' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'in_review', label: 'In review' },
  { id: 'done', label: 'Done' },
];
const botFormOpen = ref(false);
const createdBot = ref(null);
const botForm = reactive({ name: '' });
const menuBotId = ref('');
const expiryLabel = (value) => {
  if (!value) return '';
  const date = value.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString().slice(0, 10);
};
const copyConnect = async () => {
  if (!createdBot.value || !createdBot.value.connectMessage) return;
  await navigator.clipboard.writeText(createdBot.value.connectMessage);
};
const createBot = () => run(async () => {
  const created = await teamApi('createBot', {
    workspaceId: workspaceId.value,
    bot: { displayName: botForm.name },
  });
  createdBot.value = created;
  botFormOpen.value = false;
  botForm.name = '';
});
const removeBot = (botId) => run(async () => {
  menuBotId.value = '';
  await teamApi('revokeKeys', { workspaceId: workspaceId.value, botId });
});
const ticketLabel = (ticketId) => {
  if (!ticketId || ticketId === 'personal') return '';
  const ticket = (board.value.tickets || []).find((row) => row.id === ticketId);
  return ticket ? `${ticket.key} ${ticket.title}` : '';
};
const botRows = computed(() => (board.value.members || []).filter((m) => m.type === 'bot').map((m) => {
  const st = (board.value.bots || []).find((b) => b.id === m.id) || {};
  const reviewing = !!st.activeReviewTicketId;
  const working = !!st.activeTicketId;
  const stateLabel = reviewing ? 'reviewing' : (working ? 'working' : 'idle');
  return {
    id: m.id,
    name: m.verifiedName || m.displayName,
    stateLabel,
    ticketLabel: ticketLabel(st.activeReviewTicketId || st.activeTicketId),
  };
}));
const ticketsIn = (status) => (board.value.tickets || []).filter((t) => {
  if (t.status !== status) return false;
  if (filter.value === 'personal') return t.category === 'personal';
  if (filter.value === 'work') return (t.category || 'work') === 'work';
  if (filter.value === 'urgent') return t.priority === 'urgent';
  if (filter.value === 'unassigned') return !t.assigneeBotId;
  return true;
}).sort((a, b) => (a.rank || 0) - (b.rank || 0));

const applyBoard = (data) => {
  board.value = data;
  workspaceId.value = data.workspace && data.workspace.id;
};
const load = async () => {
  error.value = '';
  if (demo.value) { applyBoard(TEAM_DEMO); return; }
  busy.value = true;
  try {
    const s = await teamApi('session');
    canBootstrap.value = !!s.canBootstrap;
    const ws = (s.workspaces || [])[0];
    if (!ws) { workspaceId.value = ''; return; }
    applyBoard(await teamApi('board', { workspaceId: ws.id || ws.workspaceId }));
    if (isOwner.value && route.query.create === 'bot') botFormOpen.value = true;
  } catch (e) { error.value = e.message; }
  finally { busy.value = false; }
};
const run = async (fn) => { busy.value = true; error.value = ''; try { await fn(); await load(); } catch (e) { error.value = e.message; } finally { busy.value = false; } };
const bootstrap = () => run(async () => { const r = await teamApi('bootstrap'); workspaceId.value = r.workspaceId; });
const noteLines = (detail, comments) => {
  const rows = [];
  for (const message of comments || []) {
    rows.push({ id: 'c-' + message.id, author: message.authorName || 'Comment', text: message.text || '' });
  }
  for (const handoff of (detail && detail.handoffs) || []) {
    rows.push({ id: 'h-' + handoff.id, author: handoff.authorBotId || 'Handoff', text: [handoff.done, handoff.next, handoff.blockers].filter(Boolean).join(' · ') });
  }
  const checkpoint = detail && detail.ticket && detail.ticket.lastCheckpoint;
  if (checkpoint) rows.push({ id: 'k-' + (checkpoint.id || 'last'), author: 'Checkpoint', text: [checkpoint.done, checkpoint.next].filter(Boolean).join(' · ') });
  const tests = detail && detail.ticket && detail.ticket.testResults;
  if (tests) rows.push({ id: 'r-tests', author: 'Review', text: `${tests.passed ? 'passed' : 'failed'}: ${tests.summary || ''}` });
  if (detail && detail.pr && detail.pr.reviewStatus) rows.push({ id: 'r-pr', author: 'Review', text: detail.pr.reviewStatus });
  return rows;
};
const open = async (t) => {
  selected.value = t;
  ticketNotes.value = [];
  commentText.value = '';
  if (demo.value) {
    const notes = [];
    if (t.lastCheckpoint) notes.push({ id: 'demo-checkpoint', author: 'Checkpoint', text: [t.lastCheckpoint.done, t.lastCheckpoint.next].filter(Boolean).join(' · ') });
    ticketNotes.value = notes;
    return;
  }
  try {
    const detail = await teamApi('ticketDetail', { workspaceId: workspaceId.value, ticketId: t.id });
    selected.value = detail.ticket;
    const listed = await teamApi('listMessages', { workspaceId: workspaceId.value, ticketId: t.id });
    ticketNotes.value = noteLines(detail, listed.messages || []);
  } catch (e) { error.value = e.message; }
};
const sendComment = () => run(async () => {
  const ticketId = selected.value.id;
  await teamApi('postMessage', { workspaceId: workspaceId.value, ticketId, text: commentText.value });
  commentText.value = '';
  await open({ id: ticketId });
});
const setAssignee = (ticket, botId) => {
  if (demo.value) {
    ticket.assigneeBotId = botId || null;
    const row = (board.value.tickets || []).find((item) => item.id === ticket.id);
    if (row) row.assigneeBotId = botId || null;
    if (selected.value && selected.value.id === ticket.id) selected.value.assigneeBotId = botId || null;
    return;
  }
  return run(async () => {
    await teamApi('setTicketAssignee', { workspaceId: workspaceId.value, ticketId: ticket.id, botId: botId || null });
    if (selected.value && selected.value.id === ticket.id) selected.value = { ...selected.value, assigneeBotId: botId || null };
  });
};
const create = () => run(async () => {
  await teamApi('createTicket', { workspaceId: workspaceId.value, fields: {
    title: form.title, description: form.description, priority: form.priority, category: form.category, status: 'backlog',
  } });
  creating.value = false;
  form.title = ''; form.description = ''; form.priority = 'normal'; form.category = 'work';
});
const canDrag = computed(() => board.value.me && board.value.me.role === 'owner');
const dragId = ref('');
const moveMenuId = ref('');
let pressTimer = null;
const moveTicketTo = (ticket, status) => run(async () => {
  moveMenuId.value = '';
  if (demo.value) {
    ticket.status = status;
    return;
  }
  const result = await teamApi('moveTicket', { workspaceId: workspaceId.value, ticketId: ticket.id, status });
  if (result && result.nextUp) error.value = result.reason || 'Next up, all bots busy';
});
const dropOn = (status) => {
  const ticket = (board.value.tickets || []).find((t) => t.id === dragId.value);
  dragId.value = '';
  if (!ticket || ticket.status === status) return;
  moveTicketTo(ticket, status);
};
const pressStart = (ticket, event) => {
  if (!canDrag.value || event.pointerType === 'mouse') return;
  pressTimer = setTimeout(() => { dragId.value = ticket.id; moveMenuId.value = ticket.id; }, 450);
};
const pressEnd = () => { if (pressTimer) clearTimeout(pressTimer); pressTimer = null; };

const refreshIfVisible = () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (!workspaceId.value || demo.value || busy.value) return;
  load();
};
onMounted(() => {
  const theme = route.query.theme;
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  lightTheme.value = document.documentElement.getAttribute('data-theme') === 'light';
  if (demo.value && route.query.create === '1') creating.value = true;
  load();
  refreshTimer = setInterval(refreshIfVisible, 15000);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', refreshIfVisible);
});
onBeforeUnmount(() => {
  if (refreshTimer) clearInterval(refreshTimer);
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', refreshIfVisible);
});
</script>

<style scoped>
.tm { max-width: 1100px; margin: 0 auto; padding: 8px 12px 24px; color: #E6E9EF; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.tm--light { color: #1C2433; }
.tm--light .tm-muted { color: #5C677A; }
.tm--light .tm-col { background: #F4F6FA; border-color: #D5DCE8; }
.tm--light .tm-card { background: #fff; border-color: #D5DCE8; color: #1C2433; }
.tm--light .tm-card-key { color: #2F5FBF; }
.tm--light .tm-panel, .tm--light .tm-filter select, .tm--light .tm-filter input, .tm--light .tm-panel input, .tm--light .tm-panel textarea, .tm--light .tm-panel select, .tm--light .tm-assignee select, .tm--light .tm-create-bot input { background: #fff; color: #1C2433; border-color: #D5DCE8; }
.tm--light .tm-mini { background: #E8EEF8; color: #1C2433; }
.tm-err { color: #F87171; font-size: 13px; }
.tm-muted { color: #8791A5; font-size: 13px; }
.tm-start { padding: 12px 0; }
.tm-bots { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.tm-connect { white-space: pre-wrap; word-break: break-word; font-size: 13px; }
.tm-bot { display: flex; align-items: center; gap: 8px; min-height: 36px; }
.tm-bot-name { font-weight: 700; font-size: 14px; }
.tm-bot-state, .tm-bot-ticket { color: #8791A5; font-size: 12px; }
.tm-bot-ticket { flex: 1; }
.tm-overflow { display: flex; gap: 4px; margin-left: auto; }
.tm-more { min-width: 32px; padding: 0 8px; }
.tm-create-bot { display: flex; gap: 8px; margin-bottom: 10px; }
.tm-create-bot input, .tm-filter select, .tm-panel input, .tm-panel textarea, .tm-panel select, .tm-assignee select { background: #0C1630; color: #E6E9EF; border: 1px solid #1A2846; border-radius: 8px; min-height: 36px; padding: 6px 8px; }
.tm-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.tm-filter { font-size: 12px; color: #8791A5; display: flex; align-items: center; gap: 6px; }
.tm-board { display: flex; gap: 10px; overflow-x: auto; scroll-snap-type: x mandatory; padding-bottom: 8px; -webkit-overflow-scrolling: touch; }
.tm-col { flex: 0 0 min(78vw, 260px); scroll-snap-align: start; background: #0A1226; border: 1px solid #16223F; border-radius: 12px; padding: 8px; min-height: 220px; }
.tm-col h2 { margin: 0 0 8px; font-size: 13px; font-weight: 700; display: flex; justify-content: space-between; }
.tm-col small { color: #8791A5; font-weight: 600; }
.tm-card { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; width: 100%; text-align: left; background: #101A33; border: 1px solid #1A2846; border-radius: 10px; padding: 8px; margin-bottom: 8px; color: inherit; cursor: pointer; }
.tm-card-key { font-size: 11px; color: #8FA8FF; font-weight: 700; }
.tm-card-title { font-size: 14px; font-weight: 600; }
.tm-card-desc { font-size: 12px; color: #A9B4CC; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tm-card-meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; color: #A9B4CC; }
.tm-card-meta em { font-style: normal; background: #19224A; border-radius: 999px; padding: 1px 6px; }
.tm-assignee { width: 100%; }
.tm-assignee select { width: 100%; }
.tm-move { display: flex; flex-direction: column; gap: 4px; width: 100%; }
.tm-move-menu { display: flex; flex-wrap: wrap; gap: 4px; }
.tm-btn, .tm-mini { border: 0; border-radius: 8px; min-height: 36px; padding: 0 10px; font-weight: 700; cursor: pointer; }
.tm-btn { background: #3D6FD8; color: #fff; }
.tm-mini { background: #19224A; color: #E6E9EF; }
.tm-sheet { position: fixed; inset: 0; background: rgba(4,8,18,.55); z-index: 95; display: flex; align-items: flex-end; justify-content: center; }
.tm-panel { width: min(520px, 100%); max-height: 86vh; overflow: auto; background: #0A1226; border-radius: 16px 16px 0 0; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
.tm-connect-panel { width: 100%; margin-bottom: 10px; }
.tm-panel label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #A9B4CC; }
.tm-row { display: flex; gap: 8px; flex-wrap: wrap; }
.tm-comment { margin: 0; font-size: 13px; }
@media (min-width: 900px) {
  .tm-col { flex-basis: 200px; }
  .tm-sheet { align-items: center; }
  .tm-panel { border-radius: 16px; }
}
</style>
