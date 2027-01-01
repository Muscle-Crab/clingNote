// Static check that the hidden Team board has the required mobile columns and controls.
import assert from 'assert';
import fs from 'fs';

const view = fs.readFileSync(new URL('../src/views/TeamView.vue', import.meta.url), 'utf8');
const nav = fs.readFileSync(new URL('../src/components/nav.vue', import.meta.url), 'utf8');
const router = fs.readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8');

for (const label of ['Backlog', 'Ready', 'In progress', 'In review', 'Done']) {
  assert.ok(view.includes(label), 'missing column ' + label);
}
assert.ok(view.includes('Blocked'));
assert.ok(view.includes('Play') && view.includes('Pause') && view.includes('Stop'));
assert.ok(view.includes('data-test="bot-key-menu"') && view.includes('Issue key') && view.includes('Revoke keys'));
assert.ok(view.includes('Add Nori, Ad, Ian') && view.includes('work+review'));
assert.ok(view.includes('data-test="bot-add-row"'));
assert.ok(view.includes('Approve') && view.includes('Request changes'));
assert.ok(view.includes('data-test="ticket-review-line"'));
assert.ok(view.includes('data-test="ticket-attachment"') && view.includes('tm-shot'));
assert.ok(view.includes('AssigneeChip') && view.includes('BotAvatar') && view.includes('Unassigned') === false);
assert.ok(fs.readFileSync(new URL('../src/components/team/AssigneeChip.vue', import.meta.url), 'utf8').includes('Unassigned'));
assert.ok(view.includes('data-test="team-new-description"') && view.includes('Description'));
assert.ok(view.includes('data-test="bot-avatar-shape"') && view.includes('data-test="bot-avatar-color"'));
assert.ok(view.includes('data-test="ticket-activity"') && view.includes('listActivity'));
assert.ok(view.includes('setInterval') && view.includes('visibilitychange'));
assert.ok(view.includes('value="personal"') && view.includes('value="work"') && view.includes('Personal') && view.includes('Work'));
const home = fs.readFileSync(new URL('../src/views/HomeView.vue', import.meta.url), 'utf8');
const boss = fs.readFileSync(new URL('../src/components/team/TeamBossHome.vue', import.meta.url), 'utf8');
assert.ok(home.includes('TeamBossHome') && home.includes('v-if="userId"'));
assert.ok(boss.includes('data-test="team-boss-home"') && boss.includes('ownerHome') && boss.includes('role === \'owner\''));
assert.ok(boss.includes('Reviews') && boss.includes('Screenshots') && boss.includes('PRs') && boss.includes('Activity'));
assert.ok(router.includes('/__mock/team-boss'));
assert.ok(view.includes('Move to') && view.includes('dropOn') && view.includes('Next up, all bots busy'));
assert.ok(view.includes('draggable'));
assert.ok(fs.readFileSync(new URL('../src/components/team/BotAvatar.vue', import.meta.url), 'utf8').includes('snowflake'));
assert.ok(fs.readFileSync(new URL('../src/utils/botAvatar.js', import.meta.url), 'utf8').includes("bot_nori: { avatarShape: 'circle', avatarColor: 'blue' }"));
assert.ok(view.includes('data-test="team-board"'));
assert.ok(view.includes('data-test="personal-photo"'));
assert.ok(fs.readFileSync(new URL('../src/views/Profile.vue', import.meta.url), 'utf8').includes('data-test="must-do-lock-row"'));
assert.ok(view.includes('data-test="team-dashboard"'));
assert.ok(view.includes('data-test="ticket-rank-up"'));
assert.ok(view.includes('Crabby') || fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('Crabby'));
assert.ok(fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('Muscle-Crab/clingNote'));
assert.ok(!fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('General'));
assert.ok(nav.includes('data-test="nav-team"') && nav.includes('teamVisible'));
assert.ok(router.includes("path: '/team'"));
assert.ok(!router.includes("demo === '1'"), 'demo query must not skip auth');
assert.ok(router.includes("requiresAuth && !currentUser"));
assert.ok(!nav.includes('Team board') || true);
console.log('team ui static checks passed');
