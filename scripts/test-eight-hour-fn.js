// Tests netlify/functions/eight-hour-day.js with an in-memory Firestore, injected clock/token verifier/fetch. No network, no real key.
const assert = require('assert');
const { handler } = require('../netlify/functions/eight-hour-day');
const core = require('../netlify/functions/lib/eightHourCore');
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; }; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; };
const TZ = 'America/New_York'; const at = (iso) => Date.parse(iso);

class Ts { constructor(ms) { this.ms = ms; } toMillis() { return this.ms; } }
const plain = (o) => o && typeof o === 'object' && Object.getPrototypeOf(o) === Object.prototype;
const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b)) o[k] = plain(b[k]) && plain(o[k]) ? merge(o[k], b[k]) : b[k]; return o; };
const mkDb = (seed0 = {}) => { const seed = { 'users/u1': { isPro: true, lockInEnabled: true }, 'users/u2': { isPro: true, lockInEnabled: true }, ...seed0 }; // lock-in opted in unless a test says otherwise
  const store = { ...seed };
  const ref = (path) => ({ path, get: async () => ({ exists: path in store, data: () => store[path] }), set: async (d, opt) => { store[path] = opt && opt.merge && store[path] ? merge(store[path], d) : d; } });
  return { store, doc: ref, runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o) }) };
};
const verify = async (t) => { if (t !== 'good') throw new Error('bad'); return { uid: 'u1' }; };
const ev = (body, token = 'good') => ({ httpMethod: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) });
const T = (title, extra = {}) => ({ title, completed: false, createdAt: `2026-10-2${title.length}T00:00:00Z`, type: 'one-time', ...extra });
let clock = at('2026-10-23T10:00:00Z'); // 6:00 AM EDT
const call = async (db, body, extra = {}) => { const r = await handler(ev(body), {}, { verify, db, now: () => clock, ts: (ms) => new Ts(ms), serverTime: () => new Ts(clock), apiKey: undefined, ...extra }); return { code: r.statusCode, body: JSON.parse(r.body) }; };

(async () => {
  ok((await handler({ httpMethod: 'GET', headers: {} }, {}, {})).statusCode === 405, 'GET rejected');
  ok((await handler(ev({ action: 'state' }, null), {}, { verify, db: mkDb() })).statusCode === 401, 'no token');
  ok((await handler(ev({ action: 'state' }, 'bad'), {}, { verify, db: mkDb() })).statusCode === 401, 'bad token');
  eq((await call(mkDb(), { action: 'nope' })).code, 400);

  // fresh user: no plan => phase none; start refused until a plan exists
  let db = mkDb();
  let r = await call(db, { action: 'state' }); eq(r.body.phase, 'none');
  eq((await call(db, { action: 'start' })).code, 409);
  // plan validation
  eq((await call(db, { action: 'plan', wakeTime: '7am', taskCount: 3, tz: TZ })).code, 400);
  eq((await call(db, { action: 'plan', wakeTime: '07:00', taskCount: 51, tz: TZ })).code, 400, 'over the 50/day safety max');
  eq((await call(db, { action: 'plan', wakeTime: '07:00', taskCount: 0, tz: TZ })).code, 400);
  eq((await call(db, { action: 'plan', wakeTime: '07:00', taskCount: 3, tz: 'Mars/Base' })).code, 400);
  r = await call(db, { action: 'plan', wakeTime: '07:00', taskCount: 3, tz: TZ });
  eq([r.code, r.body.phase, r.body.plan.wakeTime, r.body.plan.taskCount], [200, 'ready', '07:00', 3], 'start anytime: ready at 5 AM, no wake gate');
  r = await call(db, { action: 'plan', taskCount: 3, tz: TZ }); eq(r.code, 200, 'wake time is optional');
  // plan stays editable before the countdown
  r = await call(db, { action: 'plan', wakeTime: '06:30', taskCount: 4, tz: TZ }); eq([r.code, r.body.plan.taskCount], [200, 4]);
  r = await call(db, { action: 'start' }); eq([r.code, r.body.code], [409, 'no-tasks'], 'before the old wake time: only refused for an empty list');

  // wake time arrives; no tasks yet => no-tasks, countdown does not begin
  clock = at('2026-10-23T11:00:00Z');
  r = await call(db, { action: 'start' }); eq([r.code, r.body.code], [409, 'no-tasks']);
  eq((await call(db, { action: 'state' })).body.phase, 'ready');
  // wake time can no longer move once it has passed, count still can
  eq((await call(db, { action: 'plan', wakeTime: '13:00', taskCount: 3, tz: TZ })).code, 200, 'wake time no longer gates anything, so it is not frozen');
  eq((await call(db, { action: 'plan', wakeTime: '06:30', taskCount: 3, tz: TZ })).code, 200);

  // add tasks (client writes the day doc) and start
  clock = at('2026-10-23T11:20:00Z');
  db.store['weeklyRoutines/u1_Fri'] = { tasks: [T('Write the quarterly report', { type: 'recurring', completed: true, completedAt: '2026-10-22T20:00:00Z' }), T('Reply to Sam'), T('Workout', { estimateMin: 45 }), T('Future thing', { activeFrom: '2026-10-30' }), T('Email the team')] }; // 4 countable = the 8h minimum (taskRange: ceil(8/2))
  r = await call(db, { action: 'start' });
  eq([r.code, r.body.phase], [200, 'running']);
  const L = r.body.lock;
  eq([L.startMs, L.endMs, L.taskCount, L.plannedCount, L.estimateSource, L.targetSource], [at('2026-10-23T11:20:00Z'), at('2026-10-23T19:20:00Z'), 4, 3, 'heuristic', 'fallback']);
  eq(L.hours, 8); // no hours sent: default 8h, window starts at the confirm (server) time
  ok(L.points.length === 4 && L.points.every((p) => p >= 5), 'points per task assigned');
  eq(L.totalPoints, L.points.reduce((a, b) => a + b, 0)); ok(L.target > 0 && L.target <= L.totalPoints, 'target within total');
  const day = db.store['weeklyRoutines/u1_Fri'].tasks;
  eq(day.length, 5, 'day doc keeps its size'); eq(day[0].completed, false, 'stale recurring completion from yesterday reset (completed one-time leftovers are pruned: test-completed-stay.js)'); eq(day[0].points, L.points[0]); eq(day[3].points, undefined, 'hidden recurring copy is not part of the day');
  ok(db.store['eightHour/u1'].lock.endAt instanceof Ts && db.store['eightHour/u1'].lock.startAt instanceof Ts, 'timestamps stored for rules');
  const frozen = JSON.stringify(db.store['eightHour/u1'].lock);

  // everything locked: plan edits, a second start, a different wake time all refused / no-ops; values unchanged
  clock += 3600e3;
  r = await call(db, { action: 'plan', wakeTime: '09:00', taskCount: 1, tz: TZ }); eq([r.code, r.body.code], [423, 'locked']);
  r = await call(db, { action: 'plan', wakeTime: '07:00', taskCount: 5, tz: 'Asia/Tokyo' }); eq(r.code, 423);
  r = await call(db, { action: 'start' }); eq([r.code, r.body.lock.startMs], [200, L.startMs], 'start is idempotent and never resets the timer');
  eq(JSON.stringify(db.store['eightHour/u1'].lock), frozen, 'lock doc untouched');
  // device clock cannot matter: the server clock is the only input (client-sent "now"/startMs fields are ignored)
  r = await call(db, { action: 'start', now: 1, startMs: 1, endMs: 2 }); eq(r.body.lock.startMs, L.startMs);

  // progress counts locked tasks completed in the window (server time)
  db.store['weeklyRoutines/u1_Fri'].tasks[1].completed = true;
  r = await call(db, { action: 'progress' }); eq([r.body.lock.earned, r.body.lock.done], [L.points[1], 1]);
  db.store['weeklyRoutines/u1_Fri'].tasks[0].completed = true; db.store['weeklyRoutines/u1_Fri'].tasks[2].completed = true; db.store['weeklyRoutines/u1_Fri'].tasks[4].completed = true;
  r = await call(db, { action: 'progress' }); eq([r.body.lock.earned, r.body.lock.done], [L.totalPoints, 4]);
  db.store['weeklyRoutines/u1_Fri'].updatedAt = new Ts(clock);

  // a restart mid-window (state from scratch) returns the same window; remaining time derives from the stored start
  clock = L.startMs + 5 * 3600e3;
  r = await call(db, { action: 'state' }); eq([r.body.phase, r.body.window.endMs], ['running', L.endMs]);

  // window ends: settle once (goal met => streak 1), later calls do not re-settle
  clock = L.endMs + 1000;
  r = await call(db, { action: 'state' }); eq([r.body.phase, r.body.stats.streak, r.body.stats.lastResult, r.body.lock.settled], ['ready', 1, 'met', true], 'ended session => ready for the next one right away');
  eq(db.store[`eightHour/u1/history/2026-10-23`].met, true);
  r = await call(db, { action: 'state' }); eq(r.body.stats.streak, 1, 'settled once');
  // start anytime: a second session the same day starts NOW (session #1), the streak is not settled twice
  db.store['weeklyRoutines/u1_Fri'].tasks.push(T('Second a'), T('Second b'), T('Second c'), T('Second d'));
  // session 1 met its points but only 4 of 8 tasks -> goal not met (8 is the hard minimum) -> the next Start waits 2h
  r = await call(db, { action: 'start', hours: 5 }); eq([r.code, r.body.code], [409, 'cooldown'], 'start rejected during the 2h wait');
  clock = L.endMs + 2 * 3600e3 + 1000;
  r = await call(db, { action: 'start', hours: 5 }); eq([r.code, r.body.phase, r.body.lock.index, r.body.lock.startMs], [200, 'running', 1, clock], 'second session starts once the wait is over');
  clock = r.body.lock.endMs + 1000; r = await call(db, { action: 'state' }); eq([r.body.phase, r.body.stats.streak], ['ready', 1], 'second session does not re-settle the streak');
  // plan opens again once the window is over (applies to tomorrow)
  r = await call(db, { action: 'plan', wakeTime: '06:00', taskCount: 2, tz: TZ }); eq([r.code, r.body.plan.wakeTime], [200, '06:00']);

  // next day, missed goal: one-time bump + notice that stays
  clock = at('2026-10-24T14:00:00Z'); // Sat 10:00 EDT
  db.store['weeklyRoutines/u1_Sat'] = { tasks: [T('Plan the month'), T('Call mom'), T('Pay rent'), T('Water plants')] };
  r = await call(db, { action: 'start' }); eq(r.body.phase, 'running'); eq(r.body.lock.dayKey, '2026-10-24'); eq(r.body.stats.streak, 1);
  clock = r.body.lock.endMs + 5;
  r = await call(db, { action: 'state' }); eq([r.body.stats.streak, r.body.stats.targetLevel, r.body.stats.bumped, r.body.stats.lastResult], [0, 3, true, 'missed']); ok(/harder/i.test(r.body.stats.notice));
  // 'updatedAt' written after the window must not let late completions count
  db = mkDb({ 'users/u1': { isPro: true, lockInEnabled: true }, 'eightHour/u1': { plan: { wakeTime: '07:00', tz: TZ, taskCount: 1 }, lock: { dayKey: '2026-10-25', dayName: 'Sun', tz: TZ, startMs: at('2026-10-25T12:00:00Z'), endMs: at('2026-10-25T20:00:00Z'), indexes: [0], points: [50], totalPoints: 50, target: 45, earned: 0, settled: false }, stats: {} },
    'weeklyRoutines/u1_Sun': { tasks: [T('Late', { completed: true })], updatedAt: new Ts(at('2026-10-25T20:30:00Z')) } });
  clock = at('2026-10-25T21:00:00Z'); r = await call(db, { action: 'state' }); eq([r.body.lock.earned, r.body.stats.lastResult], [0, 'missed'], 'writes after the end are not counted');
  db.store['weeklyRoutines/u1_Sun'].updatedAt = new Ts(at('2026-10-25T19:00:00Z'));
  db.store['eightHour/u1'].lock.settled = false; db.store['eightHour/u1'].stats = {};
  r = await call(db, { action: 'state' }); eq([r.body.lock.earned, r.body.stats.lastResult], [50, 'met'], 'in-window writes are counted even if progress was never called');

  // task count must be within taskRange(hours): min..max, not an exact match with the plan
  db = mkDb({ 'users/u1': { isPro: true, lockInEnabled: true }, 'eightHour/u1': { plan: { wakeTime: '07:00', tz: TZ, taskCount: 4 } }, 'weeklyRoutines/u1_Fri': { tasks: [T('One task'), T('Two tasks'), T('Three tasks')] } });
  clock = at('2026-10-23T12:00:00Z'); r = await call(db, { action: 'start' }); eq([r.code, r.body.code], [409, 'too-few'], '3 tasks < 8h minimum of 4');
  r = await call(db, { action: 'start', hours: 5 }); eq([r.code, r.body.lock.taskCount, r.body.lock.plannedCount], [200, 3, 4], '5h minimum is 3: starts with fewer than plan.taskCount');
  db = mkDb({ 'users/u1': { isPro: true, lockInEnabled: true }, 'eightHour/u1': { plan: { wakeTime: '07:00', tz: TZ, taskCount: 4 } }, 'weeklyRoutines/u1_Fri': { tasks: Array.from({ length: 9 }, (_, n) => T('m'.repeat(n + 1))) } });
  r = await call(db, { action: 'start' }); eq([r.code, r.body.lock.taskCount], [200, 9], 'more than the minimum (and than plan.taskCount) starts');
  // too many tasks / users are isolated
  db = mkDb({ 'users/u1': { isPro: true, lockInEnabled: true }, 'eightHour/u1': { plan: { wakeTime: '07:00', tz: TZ, taskCount: 50 } }, 'weeklyRoutines/u1_Fri': { tasks: Array.from({ length: 51 }, (_, n) => T('t'.repeat(n + 1))) } });
  clock = at('2026-10-23T12:00:00Z'); r = await call(db, { action: 'start' }); eq([r.code, r.body.code], [409, 'too-many']);

  // ── AI path (REQUIRES SERVER AI): mocked; heuristic otherwise ──
  const seed = () => mkDb({ 'eightHour/u1': { plan: { wakeTime: '07:00', tz: TZ, taskCount: 3 } }, 'users/u1': { isPro: true, lockInEnabled: true, aiConsent: true }, 'weeklyRoutines/u1_Fri': { tasks: [T('Alpha task'), T('Beta'), T('Gamma')] } });
  // one fetch mock answers both AI calls: the per-task estimate and the session goal (told apart by the prompt)
  const mkFetch = (content, okRes = true, goalContent = '{}') => { const calls = []; const f = async (url, o) => { calls.push({ url, o }); const isGoal = String(o.body).includes('goalPoints'); return { ok: okRes, json: async () => ({ choices: [{ message: { content: isGoal ? goalContent : content } }] }) }; }; f.calls = calls; return f; };
  const SGM = require('../netlify/functions/lib/sessionGrace.js');
  const openPts = (db) => db.store['weeklyRoutines/u1_Fri'].tasks.reduce((a, t) => a + SGM.taskPoints(t), 0);
  clock = at('2026-10-23T12:00:00Z');
  let f = mkFetch(JSON.stringify({ tasks: [{ n: 0, complexity: 5, minutes: 120 }, { n: 1, complexity: 99, minutes: -4 }] }), true, JSON.stringify({ goalPoints: 33 }));
  db = seed(); r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: 'test-key-not-real' });
  eq([r.body.lock.estimateSource, r.body.lock.targetSource], ['ai', 'ai']);
  eq(r.body.lock.points.slice(0, 2), [core.pointsFor(5, 120), core.pointsFor(5, 1)], 'AI numbers clamped and run through our formula');
  eq(r.body.lock.target, core.clampGoal(33, openPts(seed())), 'AI goal clamped (round to 5) and used');
  eq([r.body.lock.goal.points, r.body.lock.goal.source, r.body.lock.goal.tasksBefore, r.body.lock.goal.hours, r.body.lock.goal.frozenMs], [r.body.lock.target, 'ai', 1, 5, clock], 'goal frozen in the session record (tasksBefore: only Alpha task predates the start; Beta/Gamma createdAt 10-24/10-25 are after it)');
  const goalCall = f.calls.find((c) => String(c.o.body).includes('goalPoints')); ok(goalCall && JSON.stringify(JSON.parse(goalCall.o.body).messages).includes('1 tasks') && JSON.stringify(JSON.parse(goalCall.o.body).messages).includes('5-hour'), 'AI gets tasks-before and hours');
  ok(f.calls[0].url === 'https://api.openai.com/v1/chat/completions' && f.calls[0].o.headers.Authorization === 'Bearer test-key-not-real', 'uses the server env key');
  ok(!JSON.stringify(r.body).includes('test-key'), 'key never in a response');
  // frozen: later progress / state reads never change the goal
  { const g0 = JSON.stringify(r.body.lock.goal); db.store['weeklyRoutines/u1_Fri'].tasks.push(T('Added later')); clock += 60000; const r2 = await call(db, { action: 'state' }); eq(JSON.stringify(r2.body.lock.goal), g0, 'goal frozen after Begin'); clock = at('2026-10-23T12:00:00Z'); }
  // AI goal out of range => clamped to [GOAL_MIN, open points]
  f = mkFetch('{}', true, JSON.stringify({ goalPoints: 99999 })); db = seed(); r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: 'k' }); eq(r.body.lock.target, core.clampGoal(99999, openPts(seed())), 'huge AI goal clamped');
  f = mkFetch('{}', true, JSON.stringify({ goalPoints: 1 })); db = seed(); r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: 'k' }); eq(r.body.lock.target, Math.max(core.GOAL_MIN, openPts(seed())), 'tiny AI goal raised to the 8-task floor (clamped to the open points: fewer than 8 open)');
  // no key / no consent / AI error / garbage => deterministic fallback, still 200, no call when not allowed
  const fb = core.clampGoal(Math.max(core.fallbackGoal({ tasksBefore: 1, hours: 5, totalPoints: openPts(seed()) }), openPts(seed())), openPts(seed())); // < 8 open -> floor = all open
  f = mkFetch('{}'); db = seed(); r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: undefined }); eq([r.code, r.body.lock.estimateSource, r.body.lock.targetSource, r.body.lock.target, f.calls.length], [200, 'heuristic', 'fallback', fb, 0]);
  f = mkFetch('{}'); db = seed(); db.store['users/u1'] = { isPro: true, lockInEnabled: true, aiConsent: false }; r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: 'k' }); eq([r.body.lock.estimateSource, r.body.lock.targetSource, f.calls.length], ['heuristic', 'fallback', 0], 'no consent => nothing sent');
  f = mkFetch('{}', false); db = seed(); r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: 'k' }); eq([r.code, r.body.lock.estimateSource, r.body.lock.targetSource, r.body.lock.target], [200, 'heuristic', 'fallback', fb], 'AI failure falls back');
  f = mkFetch('not json', true, 'not json'); db = seed(); r = await call(db, { action: 'start', hours: 5 }, { fetch: f, apiKey: 'k' }); eq([r.code, r.body.lock.estimateSource, r.body.lock.targetSource], [200, 'heuristic', 'fallback'], 'garbage falls back');
  // AI that never answers => timeout, fallback
  { const hang = async () => new Promise(() => {}); db = seed(); const t0 = Date.now(); r = await call(db, { action: 'start', hours: 5 }, { fetch: hang, apiKey: 'k', aiTimeoutMs: 50 }); ok(r.code === 200 && r.body.lock.targetSource === 'fallback', 'hung AI falls back'); ok(Date.now() - t0 < 5000, 'timeout bounded'); }
  // hours validation: 1..12 whole hours only
  for (const h of [0.5, 13, 6.5, 0, -1, 'x']) { db = seed(); r = await call(db, { action: 'start', hours: h }); eq([r.code, r.body.code], [400, 'bad-hours'], `hours ${h} refused`); }
  for (const h of [1, 2, 5, 12]) { db = mkDb({ 'eightHour/u1': { plan: { wakeTime: '07:00', tz: TZ, taskCount: 6 } }, 'weeklyRoutines/u1_Fri': { tasks: Array.from({ length: 6 }, (_, n) => T('h'.repeat(n + 1))) } }); r = await call(db, { action: 'start', hours: h }); eq([r.code, r.body.lock.hours], [200, h], `hours ${h} ok`); }
  // lock-in is opt-in: off (missing/false) => 403 + no lock written; skipped for today => 403; skip for another date => starts
  db = seed(); db.store['users/u1'] = { isPro: true }; r = await call(db, { action: 'start', hours: 5 }); eq([r.code, r.body.code, !!db.store['eightHour/u1'].lock], [403, 'lock-in-off', false], 'default off');
  db = seed(); db.store['users/u1'] = { isPro: true, lockInEnabled: false }; r = await call(db, { action: 'start', hours: 5 }); eq([r.code, r.body.code], [403, 'lock-in-off']);
  // Paywall guard: lock-in is ClingNote Pro. A free user gets 402 for every action except 'state' (Home must load).
  for (const action of ['start', 'plan', 'schedule', 'nextSession', 'progress']) { db = seed(); db.store['users/u1'] = { isPro: false, lockInEnabled: true }; r = await call(db, { action, hours: 4 }); eq([r.code, !!db.store['eightHour/u1'].lock], [402, false], 'free user: ' + action + ' -> 402'); }
  db = seed(); db.store['users/u1'] = { isPro: false, lockInEnabled: true }; r = await call(db, { action: 'state' }); eq(r.code, 200, 'free user: state -> 200');
  db = seed(); db.store['users/u1'] = { isPro: true, plan: 'pro_monthly', proExpiresAt: '2020-01-01T00:00:00Z', lockInEnabled: true }; r = await call(db, { action: 'start', hours: 5 }); eq(r.code, 402, 'expired Pro -> 402');
  db = seed(); db.store['users/u1'] = { isPro: true, lockInEnabled: true, lockInSkipDate: '2026-10-23' }; r = await call(db, { action: 'start', hours: 5 }); eq([r.code, r.body.code, !!db.store['eightHour/u1'].lock], [403, 'lock-in-skipped', false], 'skip today');
  db = seed(); db.store['users/u1'] = { isPro: true, lockInEnabled: true, lockInSkipDate: '2026-10-22' }; r = await call(db, { action: 'start', hours: 5 }); eq(r.code, 200, 'yesterday\'s skip does not carry over');
  console.log(`eight-hour function: ${pass} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
