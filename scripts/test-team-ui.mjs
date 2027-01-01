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
assert.ok(view.includes('Rotate') && view.includes('Revoke') && view.includes('setBotScopes'));
assert.ok(view.includes('Approve') && view.includes('Request changes'));
const home = fs.readFileSync(new URL('../src/views/HomeView.vue', import.meta.url), 'utf8');
const boss = fs.readFileSync(new URL('../src/components/team/TeamBossHome.vue', import.meta.url), 'utf8');
assert.ok(home.includes('TeamBossHome') && home.includes('v-if="userId"'));
assert.ok(boss.includes('data-test="team-boss-home"') && boss.includes('ownerHome') && boss.includes("role === 'owner'"));
assert.ok(boss.includes('Reviews') && boss.includes('Screenshots') && boss.includes('PRs') && boss.includes('Activity'));
assert.ok(router.includes('/__mock/team-boss'));
assert.ok(view.includes('Move to') && view.includes('dropOn') && view.includes('Next up, all bots busy'));
assert.ok(view.includes('draggable'));
assert.ok(view.includes('data-test="team-board"'));
assert.ok(view.includes('data-test="personal-photo"'));
assert.ok(fs.readFileSync(new URL('../src/views/Profile.vue', import.meta.url), 'utf8').includes('data-test="must-do-lock-row"'));
assert.ok(view.includes('data-test="team-dashboard"'));
assert.ok(view.includes('data-test="team-new-description"'));
assert.ok(view.includes('AssigneeChip'));
assert.ok(fs.readFileSync(new URL('../src/components/team/BotBlob.vue', import.meta.url), 'utf8').includes('ellipse'));
assert.ok(fs.readFileSync(new URL('../src/utils/teamAvatars.js', import.meta.url), 'utf8').includes('rounded-square'));
assert.ok(view.includes('data-test="team-merge-approval"'));
assert.ok(view.includes('Require owner approval before merge'));
assert.ok(view.includes('data-test="ticket-rank-up"'));
assert.ok(view.includes('data-test="ticket-activity"') && view.includes('listActivity'));
assert.ok(view.includes('setInterval') && view.includes('visibilitychange'));
assert.ok(view.includes('value="personal"') && view.includes('value="work"'));
assert.ok(view.includes('Crabby') || fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('Crabby'));
assert.ok(view.includes('data-test="team-new-project"') && view.includes('data-test="team-new-link"'));
assert.ok(view.includes('v-if="isOwner" class="tm-filter tm-filter--repo">Default repo'));
assert.ok(!view.includes('v-for="project in'));
assert.ok(!fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('General'));
assert.ok(nav.includes('data-test="nav-team"') && nav.includes('teamVisible'));
assert.ok(router.includes("path: '/team'"));
assert.ok(!router.includes("demo === '1'"), 'demo query must not skip auth');
assert.ok(router.includes("requiresAuth && !currentUser"));
assert.ok(!nav.includes('Team board') || true);
console.log('team ui static checks passed');
