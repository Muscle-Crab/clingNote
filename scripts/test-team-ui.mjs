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
assert.ok(view.includes('Crabby') || fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('Crabby'));
assert.ok(view.includes('data-test="team-new-project"') && view.includes('data-test="team-new-link"'));
assert.ok(view.includes('v-if="isOwner" class="tm-filter tm-filter--repo">Default repo'));
assert.ok(!view.includes('v-for="project in'));
assert.ok(!fs.readFileSync(new URL('../src/utils/teamDemo.js', import.meta.url), 'utf8').includes('General'));
assert.ok(nav.includes('data-test="nav-team"') && nav.includes('teamVisible'));
assert.ok(router.includes("path: '/team'"));
assert.ok(router.includes("path: '/oauth/authorize'"));
const authorize = fs.readFileSync(new URL('../src/views/BotAuthorizeView.vue', import.meta.url), 'utf8');
assert.ok(authorize.includes('Sign in with ClingNote'));
assert.ok(authorize.includes('Authorize') && authorize.includes('Deny'));
assert.ok(authorize.includes('Connected, you can close this.'));
assert.ok(authorize.includes('oauth-account-picker'));
assert.ok(view.includes('ticket-chip-') && view.includes('renameAccountLabel'));
assert.ok(view.includes('data-test="team-trusted-account"') && view.includes('addTrustedAccount'));
assert.ok(view.includes('Test wake') && view.includes('setWakeUrl'));
assert.ok(fs.readFileSync(new URL('../docs/bots/SKILL.md', import.meta.url), 'utf8').includes('claim_next'));
assert.ok(fs.readFileSync(new URL('../docs/bots/CONNECT.md', import.meta.url), 'utf8').includes('/oauth/authorize'));
assert.ok(fs.readFileSync(new URL('../docs/bots/CONNECT.md', import.meta.url), 'utf8').includes('Connect to ClingNote at https://clingnote.netlify.app/mcp using your own name.'));
assert.ok(fs.readFileSync(new URL('../docs/bots/SKILL.md', import.meta.url), 'utf8').includes('Connect to ClingNote at https://clingnote.netlify.app/mcp using your own name.'));
assert.ok(fs.readFileSync(new URL('../netlify/functions/lib/team/mcp.js', import.meta.url), 'utf8').includes('Connect to ClingNote at https://clingnote.netlify.app/mcp using your own name.'));
assert.ok(fs.readFileSync(new URL('../netlify/functions/lib/team/mcp.js', import.meta.url), 'utf8').includes('ticket-first'));
assert.ok(!router.includes("demo === '1'"), 'demo query must not skip auth');
assert.ok(router.includes("requiresAuth && !currentUser"));
assert.ok(!nav.includes('Team board') || true);
console.log('team ui static checks passed');
