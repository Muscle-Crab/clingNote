// Run: node scripts/test-team-task-lock.js
const assert = require('assert');
const fs = require('fs');
const { isMustDo, shouldLock, morningReached } = require('../netlify/functions/lib/team/taskLock');

const uid = 'dalton';
const must = { labels: ['personal'], assigneeHumanUid: uid, status: 'backlog', mustDo: true, dueDate: '2027-01-01' };
const botWork = { labels: [], assigneeBotId: 'bot_crabby', status: 'in_progress', important: true };
assert.strictEqual(isMustDo(must, uid), true);
assert.strictEqual(isMustDo(botWork, uid), false);
assert.strictEqual(shouldLock({
  settings: { enabled: true, morningTime: '07:00', timeZone: 'UTC' },
  tickets: [botWork], uid, nowMs: Date.parse('2027-01-01T12:00:00Z'),
}), false);
assert.strictEqual(shouldLock({
  settings: { enabled: true, morningTime: '07:00', timeZone: 'UTC' },
  tickets: [must], uid, nowMs: Date.parse('2027-01-01T12:00:00Z'),
}), true);
assert.strictEqual(shouldLock({
  settings: { enabled: true, morningTime: '07:00', timeZone: 'UTC' },
  tickets: [must], uid, nowMs: Date.parse('2027-01-01T12:00:00Z'), emergencyUntil: Date.parse('2027-01-01T18:00:00Z'),
}), false);
assert.strictEqual(morningReached({ morningTime: '07:00', timeZone: 'UTC' }, Date.parse('2027-01-01T06:59:00Z')), false);
assert.strictEqual(morningReached({ morningTime: '07:00', timeZone: 'UTC' }, Date.parse('2027-01-01T07:00:00Z')), true);
const profile = fs.readFileSync('src/views/Profile.vue', 'utf8');
assert.ok(profile.includes('data-test="must-do-lock-row"'));
const tap = fs.readFileSync('src/utils/notifTap.js', 'utf8');
const lock = fs.readFileSync('src/utils/mustDoLock.js', 'utf8');
assert.ok(tap.includes('syncMustDoLock()'));
assert.ok(!tap.includes('liftMustDoLock()'));
assert.ok(lock.includes('syncMustDoLock()'));
assert.ok(lock.includes('openMustDos'));
assert.ok(lock.includes('bumpLockSelectionBeforeSave'));
const native = fs.readFileSync('src/native/clingNative.js', 'utf8');
assert.ok(native.includes('bumpLockSelectionBeforeSave'));
assert.ok(native.includes('pickNamedApps'));
assert.ok(native.indexOf('bumpLockSelectionBeforeSave') < native.indexOf('p.pickApps'));
assert.ok(!profile.includes('noteLockAppsChanged'));
assert.ok(profile.includes('lockPickError'));
assert.ok(fs.readFileSync('src/views/HomeView.vue', 'utf8').includes('clingLock.pickApps'));
assert.ok(fs.readFileSync('src/components/eighthour/EightHourChrome.vue', 'utf8').includes('clingLock.pickApps'));
const { pendingEmergencyFresh, EMERGENCY_START_TTL_MS } = require('../netlify/functions/lib/team/taskLock');
assert.strictEqual(pendingEmergencyFresh(1000, 1000 + 30000), true);
assert.strictEqual(pendingEmergencyFresh(1000, 1000 + EMERGENCY_START_TTL_MS + 1), false);
assert.ok(fs.readFileSync('ios/App/App/App.entitlements', 'utf8').includes('com.apple.developer.family-controls'));
console.log('team task lock tests passed');
