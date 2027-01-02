<template>
  <div class="tm" :class="{ 'tm--light': lightTheme }" data-test="team-page">
    <p v-if="error" class="tm-err" data-test="team-error">{{ error }}</p>
    <div v-if="!workspaceId && !demo" class="tm-start">
      <p class="tm-muted">Team is hidden until this account belongs to a workspace.</p>
      <button v-if="canBootstrap" type="button" class="tm-btn" data-test="team-bootstrap" :disabled="busy" @click="bootstrap">Start Team</button>
    </div>
    <template v-else>
      <div class="tm-bots" data-test="team-bots">
        <div v-for="bot in botRows" :key="bot.id" class="tm-bot">
          <AssigneeChip :member="bot.member" :members="board.members" :test-id="'bot-chip-' + bot.id" />
          <span v-if="bot.accountLabel" class="tm-acct" :data-test="'bot-account-' + bot.id">{{ bot.accountLabel }}</span>
          <span class="tm-bot-state">{{ bot.stateLabel }}</span>
          <span v-if="isOwner" class="tm-look">
            <select :value="bot.member.avatarShape" :data-test="'bot-shape-' + bot.id" :disabled="busy || demo" @change="setLook(bot.id, { avatarShape: $event.target.value })">
              <option v-for="s in shapes" :key="s" :value="s">{{ s }}</option>
            </select>
            <select :value="bot.member.avatarColor" :data-test="'bot-color-' + bot.id" :disabled="busy || demo" @change="setLook(bot.id, { avatarColor: $event.target.value })">
              <option v-for="c in colors" :key="c" :value="c">{{ c }}</option>
            </select>
          </span>
          <span class="tm-bot-acts">
            <button type="button" class="tm-mini" :data-test="'bot-play-' + bot.id" :disabled="busy || demo" @click="play(bot.id)">Play</button>
            <button type="button" class="tm-mini" :data-test="'bot-pause-' + bot.id" :disabled="busy || demo" @click="pause(bot.id)">Pause</button>
            <button type="button" class="tm-mini" :data-test="'bot-stop-' + bot.id" :disabled="busy || demo" @click="stop(bot.id)">Stop</button>
            <button v-if="canManageKeys" type="button" class="tm-mini" :data-test="'bot-key-' + bot.id" :disabled="busy || demo" @click="issueBotKey(bot.id)">Key</button>
            <button v-if="canManageKeys" type="button" class="tm-mini" :data-test="'bot-rotate-' + bot.id" :disabled="busy || demo" @click="rotateBotKey(bot.id)">Rotate</button>
            <button v-if="canManageKeys" type="button" class="tm-mini" :data-test="'bot-revoke-' + bot.id" :disabled="busy || demo" @click="revokeBotKey(bot.id)">Revoke</button>
          </span>
          <span v-if="canManageKeys" class="tm-scopes">
            <label><input type="checkbox" :checked="hasScope(bot.member, 'work')" :data-test="'bot-scope-work-' + bot.id" :disabled="busy || demo" @change="toggleScope(bot, 'work', $event.target.checked)" /> work</label>
            <label><input type="checkbox" :checked="hasScope(bot.member, 'review')" :data-test="'bot-scope-review-' + bot.id" :disabled="busy || demo" @change="toggleScope(bot, 'review', $event.target.checked)" /> review</label>
          </span>
          <span v-if="isOwner" class="tm-wake">
            <input :value="bot.member.wakeUrl || ''" :data-test="'bot-wake-url-' + bot.id" maxlength="240" placeholder="Wake URL" @change="saveWake(bot.id, $event.target.value)" />
            <button type="button" class="tm-mini" :data-test="'bot-wake-test-' + bot.id" :disabled="busy" @click="testWake(bot.id)">Test wake</button>
            <button type="button" class="tm-mini" :data-test="'bot-wake-secret-' + bot.id" :disabled="busy || demo" @click="showWakeSecret(bot.id)">Signing secret</button>
          </span>
        </div>
      </div>
      <p v-if="issuedKey" class="tm-key" data-test="team-issued-key">New key {{ issuedKey.prefix }}… shown once: {{ issuedKey.token }}</p>
      <div v-if="botFormOpen && isOwner" class="tm-panel" data-test="team-create-bot-form">
        <label>Name <input v-model="botForm.name" data-test="team-bot-name" maxlength="40" /></label>
        <label>Role
          <select v-model="botForm.role" data-test="team-bot-role">
            <option value="worker">Worker</option>
            <option value="reviewer">Reviewer</option>
            <option value="viewer">Viewer</option>
          </select>
        </label>
        <label>Account
          <select v-model="botForm.accountId" data-test="team-bot-account">
            <option value="">Choose account</option>
            <option v-for="pool in (board.pools || [])" :key="pool.id" :value="pool.id">{{ poolLabel(pool.id) }}</option>
          </select>
        </label>
        <label>Project
          <select v-model="botForm.projectId" data-test="team-bot-project">
            <option value="">New project</option>
            <option v-for="row in (board.projects || [])" :key="row.id" :value="row.id">{{ row.name }}</option>
          </select>
        </label>
        <template v-if="!botForm.projectId">
          <label>Project name <input v-model="botForm.projectName" data-test="team-bot-project-name" maxlength="80" /></label>
          <label>Repo URL <input v-model="botForm.repoUrl" data-test="team-bot-repo" maxlength="240" placeholder="https://" /></label>
          <label>Branch <input v-model="botForm.branch" data-test="team-bot-branch" maxlength="80" /></label>
        </template>
        <button type="button" class="tm-btn" data-test="team-bot-save" :disabled="busy" @click="createBot">Create</button>
        <button type="button" class="tm-mini" @click="botFormOpen = false">Cancel</button>
      </div>
      <div v-if="createdBot" class="tm-panel" data-test="team-bot-connect">
        <p class="tm-connect" data-test="team-bot-message">{{ createdBot.connectMessage }}</p>
        <button type="button" class="tm-mini" data-test="team-bot-copy" @click="copyConnect">Copy</button>
        <p class="tm-muted" data-test="team-bot-expiry">Expires {{ expiryLabel(createdBot.expiresAt) }}</p>
      </div>
      <p v-if="isOwner && wakeSecret" class="tm-key" data-test="team-wake-secret">Wake signing secret: {{ wakeSecret }}</p>
      <p class="tm-muted" data-test="team-dashboard">Open {{ (board.dashboard && board.dashboard.open) || 0 }} · Review {{ (board.dashboard && board.dashboard.review) || 0 }} · Blocked {{ (board.dashboard && board.dashboard.blocked) || 0 }}</p>
      <div class="tm-tools">
        <button type="button" class="tm-btn" data-test="team-new" :disabled="busy" @click="creating = true">New ticket</button>
        <button v-if="isOwner" type="button" class="tm-btn" data-test="team-create-bot" :disabled="busy || demo" @click="botFormOpen = true">Create bot</button>
        <button type="button" class="tm-mini" data-test="team-messages" @click="openMessages('general')">Messages</button>
        <button type="button" class="tm-mini" data-test="team-personal" @click="openPersonal">Personal</button>
        <label class="tm-filter">Filter
          <select v-model="filter" data-test="team-filter">
            <option value="all">All</option>
            <option value="important">Important</option>
            <option value="blocked">Blocked</option>
            <option value="mine">Assigned</option>
            <option value="urgent">Urgent</option>
            <option value="personal">Personal</option>
            <option value="work">Work</option>
          </select>
        </label>
        <label v-if="isOwner" class="tm-filter tm-filter--repo">Default repo
          <input v-model="pilotRepo" data-test="team-repo" maxlength="240" placeholder="Optional" />
          <button type="button" class="tm-mini" data-test="team-repo-save" :disabled="busy || demo" @click="saveRepo">Save</button>
        </label>
        <label v-if="board.me && board.me.role === 'owner'" class="tm-filter">
          <input type="checkbox" data-test="team-merge-approval" :checked="mergeApprovalOn" :disabled="busy || demo" @change="saveMergeApproval" />
          Require owner approval before merge
        </label>
        <label v-if="isOwner" v-for="row in accountLabels" :key="row.id" class="tm-filter tm-filter--repo">{{ row.label }}
          <input :value="row.label" :data-test="'team-account-label-' + row.id" maxlength="40" @change="renameLabel(row.id, $event.target.value)" />
        </label>
        <label v-if="isOwner" class="tm-filter tm-filter--repo">Trusted
          <select v-model="trustedDraft" data-test="team-trusted-account">
            <option disabled value="">Account label</option>
            <option v-for="row in accountLabels" :key="row.id" :value="row.id">{{ row.label }}</option>
          </select>
          <button type="button" class="tm-mini" data-test="team-trusted-add" :disabled="busy || demo || !trustedDraft" @click="addTrusted">Add</button>
        </label>
        <p v-if="isOwner && trustedAccounts.length" class="tm-muted" data-test="team-trusted-list">
          <span v-for="row in trustedAccounts" :key="row.accountId">{{ trustedLabel(row.accountId) }}
            <button type="button" class="tm-mini" :data-test="'team-trusted-remove-' + row.accountId" :disabled="busy || demo" @click="removeTrusted(row.accountId)">Remove</button>
          </span>
        </p>
      </div>
      <div class="tm-board" data-test="team-board">
        <section v-for="col in columns" :key="col.id" class="tm-col" :data-test="'team-col-' + col.id" @dragover.prevent @drop.prevent="dropOn(col.id)">
          <h2>{{ col.label }} <small>{{ ticketsIn(col.id).length }}</small></h2>
          <button v-for="t in ticketsIn(col.id)" :key="t.id" type="button" class="tm-card" :data-test="'ticket-' + t.id" :draggable="canDrag" @click="open(t)" @dragstart="dragId = t.id" @pointerdown="pressStart(t, $event)" @pointerup="pressEnd" @pointercancel="pressEnd">
            <span class="tm-card-key">{{ t.key }}</span>
            <span class="tm-card-title">{{ t.title }}</span>
            <span class="tm-card-meta">
              <em v-if="t.important">Important</em>
              <em v-if="t.blocked">Blocked</em>
              <em v-if="t.nextUp">Next up, all bots busy</em>
              <em>{{ t.priority }}</em>
              <AssigneeChip :ticket="t" :members="board.members" :test-id="'ticket-chip-' + t.id" />
              <small v-if="botAccount(t.assigneeBotId)" class="tm-acct" :data-test="'ticket-account-' + t.id">{{ botAccount(t.assigneeBotId) }}</small>
              <em>{{ t.category === 'personal' ? 'Personal' : 'Work' }}</em>
            </span>
            <span v-if="canDrag" class="tm-move" @click.stop>
              <button type="button" class="tm-mini" :data-test="'ticket-move-' + t.id" @click="moveMenuId = moveMenuId === t.id ? '' : t.id">Move to</button>
              <span v-if="moveMenuId === t.id" class="tm-move-menu" data-test="ticket-move-menu">
                <button v-for="dest in columns.filter((c) => c.id !== t.status)" :key="dest.id" type="button" class="tm-mini" @click="moveTicketTo(t, dest.id)">{{ dest.label }}</button>
              </span>
            </span>
          </button>
        </section>
      </div>
    </template>

    <div v-if="creating" class="tm-sheet" data-test="team-create" @click.self="creating = false">
      <form class="tm-panel" @submit.prevent="create">
        <h2>New ticket</h2>
        <label>Title <input v-model="form.title" required maxlength="140" data-test="team-new-title" /></label>
        <label>Description <textarea v-model="form.description" rows="3" data-test="team-new-description" maxlength="2000" /></label>
        <label>Goal <textarea v-model="form.goal" rows="2" /></label>
        <label>Acceptance <textarea v-model="form.acceptance" rows="2" placeholder="One item per line" /></label>
        <label>Out of scope <input v-model="form.outOfScope" /></label>
        <label>Stop if <input v-model="form.stopIf" /></label>
        <label>Priority
          <select v-model="form.priority"><option>urgent</option><option>high</option><option selected>normal</option><option>low</option></select>
        </label>
        <label class="tm-check"><input v-model="form.important" type="checkbox" /> Important</label>
        <label>Category
          <select v-model="form.category" data-test="team-new-category"><option value="work">Work</option><option value="personal">Personal</option></select>
        </label>
        <label>Notes <input v-model="form.notes" maxlength="2000" data-test="team-new-notes" placeholder="Optional notes" /></label>
        <label>Project <input v-model="form.project" data-test="team-new-project" maxlength="80" placeholder="Optional" /></label>
        <label>Link <input v-model="form.projectLink" data-test="team-new-link" maxlength="500" placeholder="Optional https repo, doc, or App Store URL" /></label>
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
        <AssigneeChip :ticket="selected" :members="board.members" test-id="ticket-detail-chip" />
        <p class="tm-muted">Description</p>
        <p data-test="ticket-description">{{ selected.description || '—' }}</p>
        <p class="tm-muted">Goal</p>
        <p>{{ selected.goal }}</p>
        <p v-if="selected.blocked" class="tm-flag">Blocked{{ selected.blockedReason ? ': ' + selected.blockedReason : '' }}</p>
        <p class="tm-muted">Acceptance</p>
        <ul><li v-for="(c, i) in selected.acceptanceCriteria || []" :key="i">{{ c }}</li></ul>
        <p class="tm-muted">Out of scope: {{ selected.outOfScope || '—' }}</p>
        <p class="tm-muted">Stop if: {{ selected.stopIf || '—' }}</p>
        <p class="tm-muted">Project: {{ selected.project || '—' }} · rank {{ selected.rank || 0 }}</p>
        <p v-if="selected.projectLinks && selected.projectLinks.length" class="tm-muted" data-test="ticket-project-links">
          <a v-for="link in selected.projectLinks" :key="link.url" :href="link.url" target="_blank" rel="noopener noreferrer">{{ link.url }}</a>
        </p>
        <p v-if="selected.childIds && selected.childIds.length" class="tm-muted">Children: {{ selected.childIds.join(', ') }}</p>
        <p v-if="selectedPr && prHref(selectedPr)" class="tm-muted" data-test="ticket-pr">PR: <a :href="prHref(selectedPr)" target="_blank" rel="noopener noreferrer">{{ selectedPr.repo }}#{{ selectedPr.number }}</a> · {{ selectedPr.reviewStatus }}<span v-if="selectedPr.risky"> · risky</span></p>
        <div v-if="screenshots.length" class="tm-shots" data-test="ticket-screenshots">
          <p class="tm-muted">Screenshots</p>
          <p v-for="s in screenshots" :key="s.attachmentId">{{ s.name }} · {{ s.contentType }}</p>
        </div>
        <button v-if="mergeApprovalOn && selectedPr && !selectedPr.mergeApprovedBy" type="button" class="tm-mini" data-test="pr-merge-ok" :disabled="busy || demo" @click="approveMerge">OK merge</button>
        <div class="tm-row">
          <button type="button" class="tm-mini" data-test="ticket-ready" :disabled="busy || demo" @click="move('ready')">Ready</button>
          <button type="button" class="tm-mini" data-test="ticket-block" :disabled="busy || demo" @click="toggleBlock">{{ selected.blocked ? 'Unblock' : 'Block' }}</button>
          <button type="button" class="tm-mini" data-test="ticket-rank-up" :disabled="busy || demo" @click="rankBy(-1)">Rank up</button>
        </div>
        <div v-if="selected.status === 'in_review'" class="tm-row" data-test="team-approvals">
          <button type="button" class="tm-btn" data-test="ticket-approve" :disabled="busy || demo" @click="approve">Approve</button>
          <button type="button" class="tm-mini" data-test="ticket-changes" :disabled="busy || demo" @click="changes">Request changes</button>
        </div>
        <p v-for="ev in selectedActivity" :key="ev.id" class="tm-muted" data-test="ticket-activity">{{ ev.actorName }} · {{ ev.action }}</p>
        <button type="button" class="tm-mini" @click="openMessages('ticket_' + selected.id)">Ticket chat</button>
        <button type="button" class="tm-mini" @click="selected = null">Close</button>
      </div>
    </div>

    <div v-if="chatOpen" class="tm-sheet" data-test="team-chat" @click.self="chatOpen = false">
      <div class="tm-panel">
        <div class="tm-row">
          <button type="button" class="tm-mini" @click="openMessages('general')">#general</button>
          <button type="button" class="tm-mini" @click="openMessages(null, 'bot_crabby')">DM Crabby</button>
        </div>
        <div class="tm-chat">
          <p v-for="m in chat" :key="m.id"><b>{{ m.authorName }}</b> {{ m.text }} <small v-if="m.mentions && m.mentions.length">@{{ m.mentions.join(' @') }}</small></p>
        </div>
        <form class="tm-row" @submit.prevent="sendChat">
          <input v-model="chatText" data-test="team-chat-text" maxlength="4000" placeholder="Message @Crabby" />
          <input type="file" data-test="team-chat-file" @change="onChatFile" />
          <button type="submit" class="tm-btn" :disabled="busy || demo">Send</button>
        </form>
        <button type="button" class="tm-mini" @click="chatOpen = false">Close</button>
      </div>
    </div>

    <div v-if="personalOpen" class="tm-sheet" data-test="team-personal-sheet" @click.self="personalOpen = false">
      <div class="tm-panel">
        <h2>Personal</h2>
        <p class="tm-muted">Today {{ personal.today.length }} · Upcoming {{ personal.upcoming.length }} · Backlog {{ personal.backlog.length }}</p>
        <p v-for="t in [...personal.today, ...personal.upcoming, ...personal.backlog]" :key="t.id">{{ t.title }} <button v-if="t.status !== 'done'" type="button" class="tm-mini" @click="completePersonal(t.id)">Done</button></p>
        <textarea v-model="importText" rows="3" data-test="personal-import" placeholder="Paste notes. One task per line." />
        <input type="file" accept="image/*" data-test="personal-photo" @change="onPersonalPhoto" />
        <div class="tm-row">
          <button type="button" class="tm-mini" :disabled="busy || demo" @click="extractPersonal">Extract</button>
          <button type="button" class="tm-btn" :disabled="busy || demo || !drafts.length" @click="acceptPersonal">Accept to backlog</button>
        </div>
        <p v-for="(d, i) in drafts" :key="i">{{ d.title }}</p>
        <button type="button" class="tm-mini" @click="personalOpen = false">Close</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onBeforeUnmount, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { teamApi } from '@/composables/useTeam';
import { TEAM_DEMO } from '@/utils/teamDemo';
import { upload } from '@/services/fileStorage';
import AssigneeChip from '@/components/team/AssigneeChip.vue';
import { SHAPES, COLORS } from '@/utils/teamAvatars';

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
const selectedPr = ref(null);
const screenshots = ref([]);
const form = reactive({ title: '', description: '', goal: '', acceptance: '', outOfScope: '', stopIf: '', priority: 'normal', important: false, project: '', projectLink: '', category: 'work', notes: '' });
const selectedActivity = ref([]);
let refreshTimer = null;
const shapes = SHAPES;
const colors = COLORS;
const isOwner = computed(() => board.value.me && board.value.me.role === 'owner');
const canManageKeys = computed(() => board.value.me && (board.value.me.role === 'owner' || board.value.me.role === 'admin'));
const lightTheme = ref(typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light');
const pilotRepo = ref('');
const chatOpen = ref(false);
const chat = ref([]);
const chatText = ref('');
const chatChannel = ref('general');
const chatTo = ref('');
const chatFile = ref(null);
const personalOpen = ref(false);
const personal = ref({ today: [], upcoming: [], backlog: [] });
const importText = ref('');
const drafts = ref([]);
const importId = ref('');
const columns = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'ready', label: 'Ready' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'in_review', label: 'In review' },
  { id: 'done', label: 'Done' },
];

const issuedKey = ref(null);
const botFormOpen = ref(false);
const createdBot = ref(null);
const botForm = reactive({ name: '', role: 'worker', accountId: '', projectId: '', projectName: '', repoUrl: '', branch: 'main' });
const poolLabel = (accountId) => {
  const found = ((board.value.workspace && board.value.workspace.accountLabels) || []).find((row) => row.id === accountId);
  return found ? found.label : accountId;
};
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
    bot: {
      displayName: botForm.name,
      role: botForm.role,
      accountId: botForm.accountId,
      projectId: botForm.projectId || undefined,
      projectName: botForm.projectName,
      repoUrl: botForm.repoUrl,
      branch: botForm.branch,
    },
  });
  createdBot.value = created;
  botFormOpen.value = false;
});
const trustedDraft = ref('');
const trustedAccounts = computed(() => (board.value.workspace && board.value.workspace.trustedAccounts) || []);
const botRows = computed(() => (board.value.members || []).filter((m) => m.type === 'bot').map((m) => {
  const st = (board.value.bots || []).find((b) => b.id === m.id) || {};
  const stateLabel = st.paused ? 'Paused' : (st.state || 'idle');
  return { id: m.id, name: m.verifiedName || m.displayName, icon: m.icon || '🤖', stateLabel, member: m, accountLabel: m.accountLabel || '' };
}));
const hasScope = (member, scope) => ((member && (member.scopesCeiling || member.scopes)) || ['work', 'review']).includes(scope);
const prHref = (pr) => {
  const repo = pr && pr.repo;
  const n = Number(pr && pr.number);
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(n) || n < 1) return '';
  const expected = `https://github.com/${repo}/pull/${n}`;
  return pr.url === expected ? expected : '';
};
const botAccount = (id) => {
  const m = (board.value.members || []).find((x) => x.id === id);
  return m ? (m.accountLabel || '') : '';
};
const accountLabels = computed(() => (board.value.workspace && board.value.workspace.accountLabels) || []);
const trustedLabel = (accountId) => {
  const found = accountLabels.value.find((row) => row.id === accountId);
  return found ? found.label : accountId;
};
const ticketsIn = (status) => (board.value.tickets || []).filter((t) => {
  if (t.status !== status) return false;
  if (filter.value === 'important') return !!t.important;
  if (filter.value === 'blocked') return !!t.blocked;
  if (filter.value === 'mine') return !!t.assigneeBotId;
  if (filter.value === 'urgent') return t.priority === 'urgent';
  if (filter.value === 'personal') return t.category === 'personal';
  if (filter.value === 'work') return (t.category || 'work') === 'work';
  return true;
}).sort((a, b) => (a.rank || 0) - (b.rank || 0));

const applyBoard = (data) => {
  board.value = data;
  workspaceId.value = data.workspace && data.workspace.id;
  pilotRepo.value = (data.workspace && data.workspace.pilot && data.workspace.pilot.repository) || '';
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
const saveRepo = () => run(() => teamApi('setPilotRepo', { workspaceId: workspaceId.value, repository: pilotRepo.value }));
const mergeApprovalOn = computed(() => {
  const value = board.value.workspace && board.value.workspace.settings && board.value.workspace.settings.mergeApproval;
  return value === true || value === 'always' || value === 'on' || value === 'required';
});
const saveMergeApproval = (event) => run(() => teamApi('setMergeApproval', { workspaceId: workspaceId.value, mergeApproval: !!event.target.checked }));
const renameLabel = (accountId, label) => run(() => teamApi('renameAccountLabel', { workspaceId: workspaceId.value, accountId, label }));
const addTrusted = () => run(async () => {
  await teamApi('addTrustedAccount', { workspaceId: workspaceId.value, accountId: trustedDraft.value });
  trustedDraft.value = '';
});
const removeTrusted = (accountId) => run(() => teamApi('removeTrustedAccount', { workspaceId: workspaceId.value, accountId }));
const saveWake = (botId, wakeUrl) => run(() => teamApi('setWakeUrl', { workspaceId: workspaceId.value, botId, wakeUrl }));
const wakeSecret = ref('');
const showWakeSecret = (botId) => run(async () => {
  const row = await teamApi('getWakeSecret', { workspaceId: workspaceId.value, botId });
  wakeSecret.value = row.secret || '';
});
const testWake = (botId) => run(() => teamApi('testWake', { workspaceId: workspaceId.value, botId }));
const openMessages = async (channelId, toId) => {
  chatOpen.value = true;
  chatChannel.value = channelId || '';
  chatTo.value = toId || '';
  if (demo.value) { chat.value = [{ id: 'm1', authorName: 'Crabby', text: 'Ready for the next ticket.', mentions: [] }]; return; }
  try {
    const r = await teamApi('listMessages', { workspaceId: workspaceId.value, channelId: channelId || undefined, toId: toId || undefined });
    chat.value = r.messages || [];
  } catch (e) { error.value = e.message; }
};
const onChatFile = (e) => { chatFile.value = (e.target.files && e.target.files[0]) || null; };
const openPersonal = async () => {
  personalOpen.value = true;
  if (demo.value) { personal.value = { today: [{ id: 'p1', title: 'Call pharmacy' }], upcoming: [], backlog: [{ id: 'p2', title: 'File receipts' }] }; return; }
  try { personal.value = await teamApi('listPersonal', { workspaceId: workspaceId.value }); } catch (e) { error.value = e.message; }
};
const extractPersonal = () => run(async () => {
  const r = await teamApi('importPersonal', { workspaceId: workspaceId.value, text: importText.value });
  drafts.value = r.extracted || [];
  importId.value = r.importId;
});
const onPersonalPhoto = (e) => run(async () => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const imageBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that photo'));
    reader.readAsDataURL(file);
  });
  const r = await teamApi('importPersonal', { workspaceId: workspaceId.value, imageBase64, mimeType: file.type || 'image/jpeg' });
  drafts.value = r.extracted || [];
  importId.value = r.importId;
});
const completePersonal = (ticketId) => run(async () => {
  await teamApi('completePersonal', { workspaceId: workspaceId.value, ticketId });
  await openPersonal();
});
const acceptPersonal = () => run(async () => {
  await teamApi('acceptPersonalImport', { workspaceId: workspaceId.value, importId: importId.value, accepted: drafts.value });
  drafts.value = [];
  await openPersonal();
});
const sendChat = () => run(async () => {
  const attachments = [];
  if (chatFile.value) {
    const up = await upload(chatFile.value, { kind: 'task-file' });
    attachments.push({ ref: up.key, name: chatFile.value.name, contentType: chatFile.value.type });
  }
  await teamApi('postMessage', { workspaceId: workspaceId.value, channelId: chatChannel.value || undefined, toId: chatTo.value || undefined, text: chatText.value, attachments });
  chatText.value = '';
  chatFile.value = null;
  await openMessages(chatChannel.value, chatTo.value);
});
const play = (botId) => run(() => teamApi('setBotPaused', { workspaceId: workspaceId.value, botId, paused: false }));
const pause = (botId) => run(() => teamApi('setBotPaused', { workspaceId: workspaceId.value, botId, paused: true }));
const stop = (botId) => run(() => teamApi('stopBot', { workspaceId: workspaceId.value, botId }));
const issueBotKey = (botId) => run(async () => { issuedKey.value = await teamApi('issueKey', { workspaceId: workspaceId.value, botId }); });
const rotateBotKey = (botId) => run(async () => { issuedKey.value = await teamApi('rotateKey', { workspaceId: workspaceId.value, botId }); });
const revokeBotKey = (botId) => run(async () => { issuedKey.value = null; await teamApi('revokeKeys', { workspaceId: workspaceId.value, botId }); });
const toggleScope = (bot, scope, on) => run(async () => {
  const current = new Set((bot.member.scopesCeiling || bot.member.scopes || ['work', 'review']));
  if (on) current.add(scope); else current.delete(scope);
  await teamApi('setBotScopes', { workspaceId: workspaceId.value, botId: bot.id, scopes: [...current] });
});
const open = async (t) => {
  selected.value = t;
  selectedPr.value = t.pr || null;
  selectedActivity.value = [];
  if (demo.value) return;
  try {
    const d = await teamApi('ticketDetail', { workspaceId: workspaceId.value, ticketId: t.id });
    selected.value = d.ticket; selectedPr.value = d.pr; screenshots.value = d.screenshots || [];
    if (board.value.me && board.value.me.role === 'owner') {
      const act = await teamApi('listActivity', { workspaceId: workspaceId.value, ticketId: t.id });
      selectedActivity.value = act.events || [];
    }
  } catch (e) { error.value = e.message; }
};
const approveMerge = () => run(async () => { await teamApi('approvePrMerge', { workspaceId: workspaceId.value, prId: selectedPr.value.id }); selected.value = null; selectedPr.value = null; });
const create = () => run(async () => {
  await teamApi('createTicket', { workspaceId: workspaceId.value, fields: {
    title: form.title, description: form.description, goal: form.goal, outOfScope: form.outOfScope, stopIf: form.stopIf, priority: form.priority,
    important: form.important, project: form.project, projectLinks: form.projectLink ? [form.projectLink] : [], category: form.category, notes: form.notes, status: 'backlog',
    acceptanceCriteria: form.acceptance.split('\n').map((s) => s.trim()).filter(Boolean),
  } });
  creating.value = false;
  form.title = ''; form.description = ''; form.goal = ''; form.acceptance = ''; form.notes = ''; form.project = ''; form.projectLink = ''; form.category = 'work';
});
const setLook = (botId, patch) => run(() => teamApi('setBotLook', { workspaceId: workspaceId.value, botId, ...patch }));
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
const move = (status) => run(async () => { await teamApi('moveTicket', { workspaceId: workspaceId.value, ticketId: selected.value.id, status }); selected.value = null; });
const toggleBlock = () => run(async () => { await teamApi('setBlocked', { workspaceId: workspaceId.value, ticketId: selected.value.id, blocked: !selected.value.blocked, reason: 'Blocked from dashboard' }); selected.value = null; });
const rankBy = (delta) => run(async () => {
  await teamApi('rankTicket', { workspaceId: workspaceId.value, ticketId: selected.value.id, rank: (selected.value.rank || 0) + delta });
  selected.value = null;
});
const approve = () => run(async () => { await teamApi('approveTicket', { workspaceId: workspaceId.value, ticketId: selected.value.id }); selected.value = null; });
const changes = () => run(async () => { await teamApi('requestChanges', { workspaceId: workspaceId.value, ticketId: selected.value.id }); selected.value = null; });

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
.tm--light .tm-card-meta { color: #4B5568; }
.tm--light .tm-card-key { color: #2F5FBF; }
.tm--light .tm-panel, .tm--light .tm-filter select, .tm--light .tm-filter input, .tm--light .tm-panel input, .tm--light .tm-panel textarea, .tm--light .tm-panel select, .tm--light .tm-look select { background: #fff; color: #1C2433; border-color: #D5DCE8; }
.tm--light .tm-mini { background: #E8EEF8; color: #1C2433; }
.tm--light :deep(.chip--unassigned),
.tm--light :deep(.chip--gray) { background: #E6E8EE; color: #3E4658; border-color: #C5CAD6; }
.tm--light :deep(.chip--human) { background: #E8EEF8; color: #243044; border-color: #C5D0E4; }
.tm--light :deep(.chip--white) { background: #F7F3EA; color: #3A342C; border-color: #D9D0C0; }
.tm--light :deep(.chip--brown) { background: #F3E6DC; color: #5A3824; border-color: #D7BBA8; }
.tm--light :deep(.chip--red) { background: #FBE4E1; color: #8E2F28; border-color: #F0B8B2; }
.tm--light :deep(.chip--orange) { background: #FDE8D4; color: #8A4514; border-color: #F3C49A; }
.tm--light :deep(.chip--amber) { background: #FBEFC8; color: #7A5A10; border-color: #E8D48A; }
.tm--light :deep(.chip--green) { background: #DDF3E6; color: #1E6A40; border-color: #A9D9BE; }
.tm--light :deep(.chip--teal) { background: #D7F1ED; color: #14685E; border-color: #9ED4CC; }
.tm--light :deep(.chip--blue) { background: #DCE8FA; color: #1E4F96; border-color: #A9C4EE; }
.tm--light :deep(.chip--purple) { background: #EBE3FA; color: #543894; border-color: #C9B6EE; }
.tm--light :deep(.chip--pink) { background: #FBE3EE; color: #8A345C; border-color: #F0B6D0; }
.tm-err { color: #F87171; font-size: 13px; }
.tm-muted { color: #8791A5; font-size: 13px; }
.tm-start { padding: 12px 0; }
.tm-bots { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.tm-connect { white-space: pre-wrap; word-break: break-word; font-size: 13px; }
.tm-panel label { display: flex; flex-direction: column; gap: 4px; margin: 6px 0; font-size: 13px; }
.tm-bot { display: flex; align-items: center; gap: 8px; min-height: 40px; flex-wrap: wrap; }
.tm-bot-ico { width: 28px; text-align: center; }
.tm-bot-name { font-weight: 700; font-size: 14px; }
.tm-look { display: flex; gap: 4px; }
.tm-look select { background: #0C1630; color: #E6E9EF; border: 1px solid #1A2846; border-radius: 8px; min-height: 32px; }
.tm :deep(.chip--unassigned), .tm :deep(.chip--gray) { background: #2A3144; color: #D5DBE8; border-color: #4A556C; }
.tm :deep(.chip--human) { background: #243044; color: #E6E9EF; border-color: #3A4A68; }
.tm :deep(.chip--white) { background: #3A3832; color: #F4F0E6; border-color: #6A6458; }
.tm :deep(.chip--brown) { background: #3A2A22; color: #F0D2C0; border-color: #8B5A3C; }
.tm :deep(.chip--red) { background: #3A2220; color: #F6C2BC; border-color: #E25B4C; }
.tm :deep(.chip--orange) { background: #3A2A1C; color: #F8D0A8; border-color: #F08A3A; }
.tm :deep(.chip--amber) { background: #3A3218; color: #F6E3A0; border-color: #E8B43A; }
.tm :deep(.chip--green) { background: #1C3326; color: #BFE8CE; border-color: #3FA36A; }
.tm :deep(.chip--teal) { background: #1A3330; color: #B6E6E0; border-color: #2A9D8F; }
.tm :deep(.chip--blue) { background: #1C2C48; color: #C5D8F8; border-color: #3D7EDB; }
.tm :deep(.chip--purple) { background: #2A2444; color: #D8CCF6; border-color: #8B6AD6; }
.tm :deep(.chip--pink) { background: #3A2430; color: #F6C6DA; border-color: #E07AA8; }
.tm-acct { color: #8791A5; font-size: 11px; }
.tm-bot-state { color: #8791A5; font-size: 12px; flex: 1; }
.tm-bot-acts { display: flex; gap: 4px; flex-wrap: wrap; }
.tm-scopes { display: flex; gap: 8px; font-size: 12px; color: #A9B4CC; }
.tm-wake { display: flex; gap: 4px; align-items: center; width: 100%; }
.tm-wake input { flex: 1; min-width: 0; background: #0C1630; color: #E6E9EF; border: 1px solid #1A2846; border-radius: 8px; min-height: 36px; padding: 6px 8px; }
.tm-key { font-size: 12px; color: #FBBF24; word-break: break-all; }
.tm-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.tm-filter { font-size: 12px; color: #8791A5; display: flex; align-items: center; gap: 6px; }
.tm-filter select, .tm-filter input, .tm-panel input, .tm-panel textarea, .tm-panel select { background: #0C1630; color: #E6E9EF; border: 1px solid #1A2846; border-radius: 8px; min-height: 36px; padding: 6px 8px; }
.tm-filter--repo { width: 100%; }
.tm-filter--repo input { flex: 1; min-width: 0; width: auto; }
.tm-board { display: flex; gap: 10px; overflow-x: auto; scroll-snap-type: x mandatory; padding-bottom: 8px; -webkit-overflow-scrolling: touch; }
.tm-col { flex: 0 0 min(78vw, 260px); scroll-snap-align: start; background: #0A1226; border: 1px solid #16223F; border-radius: 12px; padding: 8px; min-height: 220px; }
.tm-col h2 { margin: 0 0 8px; font-size: 13px; font-weight: 700; display: flex; justify-content: space-between; }
.tm-col small { color: #8791A5; font-weight: 600; }
.tm-card { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; width: 100%; text-align: left; background: #101A33; border: 1px solid #1A2846; border-radius: 10px; padding: 8px; margin-bottom: 8px; color: inherit; }
.tm-card-key { font-size: 11px; color: #8FA8FF; font-weight: 700; }
.tm-card-title { font-size: 14px; font-weight: 600; }
.tm-card-meta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; color: #A9B4CC; }
.tm-card-meta em { font-style: normal; background: #19224A; border-radius: 999px; padding: 1px 6px; }
.tm-move { display: flex; flex-direction: column; gap: 4px; width: 100%; }
.tm-move-menu { display: flex; flex-wrap: wrap; gap: 4px; }
.tm-btn, .tm-mini { border: 0; border-radius: 8px; min-height: 36px; padding: 0 10px; font-weight: 700; cursor: pointer; }
.tm-btn { background: #3D6FD8; color: #fff; }
.tm-mini { background: #19224A; color: #E6E9EF; }
.tm-sheet { position: fixed; inset: 0; background: rgba(4,8,18,.55); z-index: 95; display: flex; align-items: flex-end; justify-content: center; }
.tm-panel { width: min(520px, 100%); max-height: 86vh; overflow: auto; background: #0A1226; border-radius: 16px 16px 0 0; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
.tm-panel label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #A9B4CC; }
.tm-check { flex-direction: row !important; align-items: center; }
.tm-row { display: flex; gap: 8px; flex-wrap: wrap; }
.tm-flag { color: #FBBF24; font-size: 13px; }
.tm-chat { max-height: 40vh; overflow: auto; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.tm-chat p { margin: 0; }
@media (min-width: 900px) {
  .tm-col { flex-basis: 200px; }
  .tm-sheet { align-items: center; }
  .tm-panel { border-radius: 16px; }
}
</style>
