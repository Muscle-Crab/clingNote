// Static check that the Team board is a Jira-style tracking board.
import assert from 'assert';
import fs from 'fs';

const view = fs.readFileSync(new URL('../src/views/TeamView.vue', import.meta.url), 'utf8');
const nav = fs.readFileSync(new URL('../src/components/nav.vue', import.meta.url), 'utf8');
const router = fs.readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');

for (const label of ['Backlog', 'Ready', 'In progress', 'In review', 'Done']) {
  assert.ok(view.includes(label), 'missing column ' + label);
}
assert.ok(view.includes('Create ticket') && view.includes('data-test="team-new"'));
assert.ok(view.includes('data-test="team-new-description"'));
assert.ok(view.includes('data-test="team-filter"'));
assert.ok(view.includes('data-test="team-board"'));
assert.ok(view.includes('Move to') && view.includes('dropOn'));
assert.ok(view.includes('draggable'));
assert.ok(view.includes('ticket-assignee-') && view.includes('ticket-detail-assignee') && view.includes('Unassigned'));
assert.ok(view.includes('setTicketAssignee'));
assert.ok(view.includes('data-test="ticket-comment"') && view.includes('Comments'));
assert.ok(view.includes('data-test="team-create-bot"') && view.includes('createBot') && view.includes('team-bot-copy'));
assert.ok(view.includes('data-test="team-bot-name"') && !view.includes('data-test="team-bot-role"') && !view.includes('data-test="team-bot-account"'));
assert.ok(view.includes('bot-remove-') && view.includes('revokeKeys'));
assert.ok(view.includes('setInterval') && view.includes('visibilitychange'));
assert.ok(view.includes('value="personal"') && view.includes('value="work"'));
for (const gone of ['Play', 'Pause', 'Stop', 'Rotate', 'Wake URL', 'Test wake', 'Signing secret', 'bot-shape-', 'bot-scope-work-', 'team-merge-approval', 'Require owner approval before merge', 'Default repo', 'team-messages', 'team-personal', 'team-dashboard', 'team-trusted-account', 'team-account-label-', 'team-repo']) {
  assert.ok(!view.includes(gone), 'Team page still has ' + gone);
}
const boss = fs.readFileSync(new URL('../src/components/team/TeamBossHome.vue', import.meta.url), 'utf8');
assert.ok(!boss.includes('Pause all bots') && !boss.includes('team-boss-pause'));
assert.ok(app.includes("route.name !== 'team'") && app.includes("route.name !== 'team-mock'"));
assert.ok(nav.includes('data-test="nav-team"') && nav.includes('teamVisible'));
assert.ok(nav.includes('data-test="nav-create-bot"') && nav.includes('teamOwner'));
assert.ok(router.includes("path: '/team'"));
assert.ok(router.includes("path: '/oauth/authorize'"));
const authorize = fs.readFileSync(new URL('../src/views/BotAuthorizeView.vue', import.meta.url), 'utf8');
assert.ok(authorize.includes('join your ClingNote board?'));
assert.ok(authorize.includes('Approve') && authorize.includes('Deny'));
assert.ok(!authorize.includes('oauth-account-picker'));
assert.ok(fs.readFileSync(new URL('../docs/bots/SKILL.md', import.meta.url), 'utf8').includes('set_wake_url'));
assert.ok(fs.readFileSync(new URL('../docs/bots/SKILL.md', import.meta.url), 'utf8').includes('set_my_name'));
assert.ok(fs.readFileSync(new URL('../docs/bots/SKILL.md', import.meta.url), 'utf8').includes('claim_next'));
const redirects = fs.readFileSync(new URL('../_redirects', import.meta.url), 'utf8');
const spaAt = redirects.indexOf('/*');
for (const rule of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/oauth/register', '/oauth/token']) {
  const at = redirects.indexOf(rule);
  assert.ok(at >= 0 && at < spaAt, rule + ' must precede the SPA fallback');
}
assert.ok(!router.includes("demo === '1'"), 'demo query must not skip auth');
assert.ok(router.includes("requiresAuth && !currentUser"));
console.log('team ui static checks passed');
