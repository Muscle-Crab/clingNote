// Personal / Work filtering, defaults, and must-do lock counting. Run: node scripts/test-task-bucket.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  PERSONAL, WORK, DEFAULT_BUCKET, normBucket, bucketOf, filterByBucket, labelsForBucket,
  defaultTaskCategoryFromDoc, resolveActiveBucket, progressForBucket, pointsForBucket,
  mustDosForLock, readLocalActive, writeLocalActive, activeCacheKey,
} from '../src/utils/taskBucket.js';

const require = createRequire(import.meta.url);
const { shouldLock, isMustDo } = require('../netlify/functions/lib/team/taskLock.js');

let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('missing, skip, and unknown values default to Personal', () => {
  assert.equal(DEFAULT_BUCKET, PERSONAL);
  assert.equal(normBucket(), PERSONAL);
  assert.equal(normBucket(''), PERSONAL);
  assert.equal(normBucket('Personal'), PERSONAL);
  assert.equal(normBucket('WORK'), WORK);
  assert.equal(defaultTaskCategoryFromDoc(null), PERSONAL);
  assert.equal(defaultTaskCategoryFromDoc({}), PERSONAL);
  assert.equal(defaultTaskCategoryFromDoc({ defaultTaskCategory: 'work' }), WORK);
  assert.equal(resolveActiveBucket({}), PERSONAL);
  assert.equal(resolveActiveBucket({ userDoc: {} }), PERSONAL);
});

t('Home labels and the Work category chip classify a task', () => {
  assert.equal(bucketOf({}), PERSONAL);
  assert.equal(bucketOf({ labels: [] }), PERSONAL);
  assert.equal(bucketOf({ labels: ['Personal'] }), PERSONAL);
  assert.equal(bucketOf({ labels: ['Fitness'] }), PERSONAL);
  assert.equal(bucketOf({ category: 'home' }), PERSONAL);
  assert.equal(bucketOf({ labels: ['Work'] }), WORK);
  assert.equal(bucketOf({ labels: 'Work, Email' }), WORK);
  assert.equal(bucketOf({ category: 'work' }), WORK);
  assert.equal(bucketOf({ category: 'Work', labels: ['Personal'] }), WORK);
});

const day = [
  { title: 'Buy groceries', labels: ['Personal'], completed: true, points: 10 },
  { title: 'Call mom', labels: ['Personal'], completed: false, points: 12 },
  { title: 'Write report', labels: ['Work'], category: 'work', completed: false, points: 25 },
  { title: 'Reply to client', category: 'work', completed: true, points: 15 },
  { title: 'Unlabeled chore', completed: false, points: 8 },
];

t('the switch filters the list, progress, and points', () => {
  assert.deepEqual(filterByBucket(day, PERSONAL).map((x) => x.title), ['Buy groceries', 'Call mom', 'Unlabeled chore']);
  assert.deepEqual(filterByBucket(day, WORK).map((x) => x.title), ['Write report', 'Reply to client']);
  assert.deepEqual(progressForBucket(day, PERSONAL), { done: 1, total: 3, pct: 33 });
  assert.deepEqual(progressForBucket(day, WORK), { done: 1, total: 2, pct: 50 });
  assert.equal(pointsForBucket(day, PERSONAL), 10);
  assert.equal(pointsForBucket(day, WORK), 15);
  assert.equal(progressForBucket(day, 'nope').total, 3);
});

t('new tasks pick up the active Personal or Work label', () => {
  assert.deepEqual(labelsForBucket(PERSONAL), ['Personal']);
  assert.deepEqual(labelsForBucket(WORK), ['Work']);
  assert.deepEqual(labelsForBucket(WORK, ['Email']), ['Work', 'Email']);
  assert.deepEqual(labelsForBucket(PERSONAL, ['Work', 'Home']), ['Personal', 'Home']);
});

t('active choice prefers localStorage, then the user doc, then the default', () => {
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  writeLocalActive(store, 'u1', 'work');
  assert.equal(readLocalActive(store, 'u1'), WORK);
  assert.equal(store.getItem(activeCacheKey('u1')), WORK);
  assert.equal(resolveActiveBucket({ local: 'work', userDoc: { activeTaskCategory: 'personal', defaultTaskCategory: 'personal' } }), WORK);
  assert.equal(resolveActiveBucket({ local: null, userDoc: { activeTaskCategory: 'work', defaultTaskCategory: 'personal' } }), WORK);
  assert.equal(resolveActiveBucket({ local: null, userDoc: { defaultTaskCategory: 'work' } }), WORK);
  assert.equal(resolveActiveBucket({ local: null, userDoc: { defaultTaskCategory: 'personal' } }), PERSONAL);
});

t('must-do lock still counts every must-do, whatever the filter', () => {
  const mixed = [
    { title: 'Pay rent', labels: ['Personal'], mustDo: true, important: true, completed: false },
    { title: 'Ship patch', labels: ['Work'], category: 'work', mustDo: true, important: true, completed: false },
    { title: 'Done personal', labels: ['Personal'], mustDo: true, completed: true },
    { title: 'Optional work', labels: ['Work'], completed: false },
  ];
  assert.deepEqual(mustDosForLock(mixed).map((x) => x.title), ['Pay rent', 'Ship patch']);
  assert.deepEqual(mustDosForLock(filterByBucket(mixed, PERSONAL)).map((x) => x.title), ['Pay rent']);
  assert.equal(mustDosForLock(mixed).length, 2, 'lock uses the unfiltered list');

  const uid = 'owner1';
  const tickets = [
    { id: 'p', labels: ['personal'], assigneeHumanUid: uid, status: 'backlog', mustDo: true, dueDate: '2027-01-01' },
    { id: 'w', labels: ['personal'], assigneeHumanUid: uid, status: 'backlog', mustDo: true, important: true, dueDate: '2027-01-01', category: 'work' },
  ];
  const settings = { enabled: true, morningTime: '07:00', timeZone: 'America/New_York' };
  const nowMs = Date.parse('2027-01-01T15:00:00Z');
  assert.equal(tickets.filter((x) => isMustDo(x, uid)).length, 2);
  assert.equal(shouldLock({ settings, tickets, uid, nowMs }), true);
  assert.equal(shouldLock({ settings, tickets: tickets.filter((x) => x.id === 'p'), uid, nowMs }), true);
});

t('Home, onboarding, and Profile wire the Personal / Work default', () => {
  const home = readFileSync(new URL('../src/views/HomeView.vue', import.meta.url), 'utf8');
  const header = readFileSync(new URL('../src/components/home/TaskListHeader.vue', import.meta.url), 'utf8');
  const ob = readFileSync(new URL('../src/views/OnboardingView.vue', import.meta.url), 'utf8');
  const pf = readFileSync(new URL('../src/views/Profile.vue', import.meta.url), 'utf8');
  assert.match(header, /Personal/);
  assert.match(header, /Work/);
  assert.match(header, /data-test="task-bucket-switch"/);
  assert.match(home, /filterByBucket/);
  assert.match(home, /todayTasksForTarget/);
  assert.match(home, /sessionGoal\(todayTasksForTarget\.value \|\| \[\]/);
  assert.match(ob, /Which is your default for <span>new tasks\?<\/span>/);
  assert.match(ob, /Which is your default for/);
  assert.match(ob, /defaultTaskCategory/);
  assert.match(pf, /data-test="profile-default-category"/);
  assert.match(pf, /defaultTaskCategory/);
});

console.log(`task bucket: ${n} checks`);
