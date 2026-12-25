// ClingNote assistant: pure client-side tool validation (no Firebase here, unit-tested in scripts/test-assistant.js).
// Server: netlify/functions/ai.js task 'agent' (declarations in netlify/functions/lib/agentTools.js). Tools execute in HomeView
// through the SAME code paths as the UI (daily limit, lock rules, Firestore rules, notifications all still apply).
import { normalizeItems, toHHMM } from './voiceIntent';
import { estimateFor } from './taskEstimate';
import { clampHours, validSessionHours } from './eightHour';
import { validateText, LIMITS } from './community';
import { repeatFields } from './assistantExtras';

// Never run without an explicit user confirm (tap or spoken yes). A model-supplied "confirmed" flag is ignored.
export const CONFIRM_TOOLS = new Set(['delete_task', 'complete_task', 'start_day', 'post_to_community', 'roll_unfinished', 'auto_schedule', 'set_holiday']);
export const BRAIN_DUMP_MIN = 3; // a create_tasks call with this many items is a brain dump: review card before saving
export const needsConfirm = (name, args = {}) => CONFIRM_TOOLS.has(name) || (name === 'create_tasks' && (args.items || []).length >= BRAIN_DUMP_MIN) || (name === 'app_lock' && args.action === 'emergency_unlock');
export const READ_TOOLS = new Set(['get_overview', 'navigate', 'get_stats', 'find_tasks', 'suggest_next', 'get_habits']);
export const PAGES = { home: '/home', upcoming: '/upcoming', rankings: '/rankings', community: '/community', discipline: '/discipline', pals: '/pals', about: '/about', support: '/support', paywall: '/paywall' };
export const SETTINGS = ['sounds', 'boss_voice', 'spoken_replies'];
export const MAX_CREATE = 15;
const okD = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

// Dynamic task points: the model's value (or the user's spoken number) clamped to the app range 5..150; missing -> the existing estimator
// (taskEstimate.estimateFor: complexity x minutes), never a flat 10.
export const clampPoints = (n) => { const v = Math.round(Number(n)); return Number.isFinite(v) && v > 0 ? Math.min(150, Math.max(5, v)) : 0; };
export const clampComplexity = (n) => { const v = Math.round(Number(n)); return Number.isFinite(v) && v > 0 ? Math.min(5, Math.max(1, v)) : 0; };
export const pointsForItem = (it = {}) => {
  const ai = clampPoints(it.points);
  const est = estimateFor({ title: it.title || '', notes: it.notes || '', priority: it.priority || '', estimateMin: it.durationMin || it.estimateMin || 0 });
  return ai ? { points: ai, complexity: clampComplexity(it.complexity) || est.complexity, pointsSource: 'ai' } : { points: est.points, complexity: est.complexity, pointsSource: 'heuristic' };
};

// Compact context for the model: tasks get short refs ("t1"...) mapped back to the real task by key on the client.
export const taskKeyOf = (t) => (t && t.id) || `${t && t.createdAt}|${t && t.title}`;
export const buildContext = ({ tasks = [], now = new Date(), tz = '', pro = false, limit = null, streak = 0, points = 0, target = null, hours = 8, lock = null, upcoming = [], settings = {}, route = '/home', lockApps = null } = {}) => {
  const refs = {};
  const list = (tasks || []).slice(0, 50).map((t, i) => {
    const ref = `t${i + 1}`; refs[ref] = taskKeyOf(t);
    return { ref, title: String(t.title || '').slice(0, 120), done: !!t.completed, start: t.startTime || '', minutes: Number(t.estimateMin || t.minutes) || 0, points: Number(t.points) || 0, boss: !!t.boss, timer: !!t.timerActive, priority: t.priority || '' };
  });
  const p = (n) => String(n).padStart(2, '0');
  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']; const tm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return { refs, context: { now: `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}T${p(now.getHours())}:${p(now.getMinutes())}`, weekday: WD[now.getDay()], tomorrow: `${tm.getFullYear()}-${p(tm.getMonth() + 1)}-${p(tm.getDate())}`, tz, pro: !!pro,
    limit, streak, pointsToday: points, bossTarget: target, hoursToday: hours, lock, tasks: list,
    upcoming: (upcoming || []).slice(0, 15).map((e) => ({ title: String(e.title || '').slice(0, 80), date: e.scheduledDate || e.date || '', time: e.scheduledTime || e.time || '' })), settings, route,
    ...(lockApps ? { lockApps: lockApps.slice(0, 30).map((x) => ({ name: String(x.label || '').slice(0, 40), locked: !!x.locked, ...(x.until ? { until: new Date(x.until).toISOString().slice(11, 16) } : {}) })) } : {}) } };
};

// -> { ok, args } | { ok:false, error } . refs: { t1: key }, tasksByKey: Map(key -> task)
export const validateCall = (name, args = {}, { refs = {}, tasksByKey = new Map(), today = '', limitRemaining = null, userText = '' } = {}) => {
  const a = args && typeof args === 'object' ? args : {};
  const task = () => { const k = refs[String(a.ref || '')]; return k && tasksByKey.has(k) ? tasksByKey.get(k) : null; };
  const needTask = () => { const t = task(); return t ? { ok: true, task: t } : { ok: false, error: `Unknown task ref "${a.ref}". Use get_overview.` }; };
  switch (name) {
    case 'create_tasks': {
      const raw = (Array.isArray(a.items) ? a.items : []).slice(0, MAX_CREATE);
      const norm = normalizeItems(raw, new Date(), { userText });
      const miss = norm.filter((x) => x.missingDate);
      if (miss.length) return { ok: false, error: `Missing date for "${miss[0].title}": the user named another day. Set date (YYYY-MM-DD) on every item from context.now / context.tomorrow.` };
      const items = norm.map((it, i) => ({ ...it, ...pointsForItem({ ...raw[i], ...it }), priority: raw[i] && raw[i].priority === 'high' ? 'high' : '' }))
        .map((it, i) => { const rep = raw[i] && repeatFields(raw[i].repeat, raw[i].days); return rep ? { ...it, type: 'schedule', date: it.date || today, start: it.start || '09:00', repeat: rep.repeat, days: rep.days.length ? rep.days : undefined } : it; });
      if (!items.length) return { ok: false, error: 'No valid items.' };
      // Only items landing today count against today's remaining; a future-dated one-off is checked against its own day when it is saved
      // (HomeView addNewTask -> dailyLimitGate(sched.date)), same as the Add sheet. Recurring items start today, so they count.
      const counted = items.filter((x) => x.type !== 'reminder' && !(today && x.date && x.date > today && !x.repeat)).length;
      if (limitRemaining != null && counted > limitRemaining) return { ok: false, error: `Daily limit: only ${Math.max(0, limitRemaining)} more task(s) today.`, limit: true };
      return { ok: true, args: { items } };
    }
    case 'edit_task': {
      const r = needTask(); if (!r.ok) return r;
      const patch = {};
      if (typeof a.title === 'string' && a.title.trim()) patch.title = a.title.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140);
      if (a.durationMin != null) { const m = Math.round(Number(a.durationMin)); if (m > 0 && m <= 600) patch.estimateMin = m; }
      if (a.start != null) { if (a.start === '') patch.startTime = ''; else if (toHHMM(a.start)) patch.startTime = toHHMM(a.start); }
      if (typeof a.notes === 'string') patch.notes = a.notes.slice(0, 1000);
      if (a.priority === 'high') patch.priority = 'high';
      else if (a.priority === 'normal' || a.priority === '') patch.priority = ''; // 'normal' (schema) or legacy '' clears high
      const pts = clampPoints(a.points); if (pts) { patch.points = pts; patch.pointsSource = 'ai'; }
      const cx = clampComplexity(a.complexity); if (cx) patch.complexity = cx;
      if (!Object.keys(patch).length) return { ok: false, error: 'Nothing to change.' };
      return { ok: true, args: { task: r.task, patch } };
    }
    case 'reschedule_task': {
      const r = needTask(); if (!r.ok) return r;
      if (a.date && !okD(a.date)) return { ok: false, error: 'Bad date.' };
      const tm = a.time ? toHHMM(a.time) : '';
      if (a.time && !tm) return { ok: false, error: 'Bad time.' };
      if (a.date && today && a.date < today) return { ok: false, error: 'Date is in the past.' };
      if (!a.date && !a.time) return { ok: false, error: 'Give a date or time.' };
      return { ok: true, args: { task: r.task, date: a.date && a.date !== today ? a.date : '', time: tm } };
    }
    case 'delete_task': case 'complete_task': { const r = needTask(); if (!r.ok) return r; if (name === 'complete_task' && r.task.completed) return { ok: false, error: 'Already done.' }; return { ok: true, args: { task: r.task } }; }
    case 'start_timer': { const r = needTask(); if (!r.ok) return r; const m = Math.round(Number(a.minutes)) || Number(r.task.estimateMin) || Number(r.task.minutes) || 25; return { ok: true, args: { task: r.task, minutes: Math.min(600, Math.max(1, m)) } }; }
    case 'set_boss_checkin': { const r = needTask(); if (!r.ok) return r; return { ok: true, args: { task: r.task, on: !!a.on } }; }
    case 'start_day': { const h = Number(a.hours); if (!Number.isFinite(h) || h <= 0) return { ok: false, error: 'Ask the user how many hours.' }; return { ok: true, args: { hours: validSessionHours(h) ? h : clampHours(h) } }; } // sessions: whole hours 1..12
    case 'set_day_hours': { const h = Number(a.hours); if (!Number.isFinite(h) || h <= 0) return { ok: false, error: 'Ask the user how many hours.' }; return { ok: true, args: { hours: clampHours(h) } }; }
    case 'set_setting': return SETTINGS.includes(a.setting) ? { ok: true, args: { setting: a.setting, on: !!a.on } } : { ok: false, error: 'Unknown setting.' };
    case 'navigate': return PAGES[a.page] ? { ok: true, args: { path: PAGES[a.page] } } : { ok: false, error: 'Unknown page.' };
    case 'suggest_next': return { ok: true, args: a.mode === 'roll' ? { mode: 'roll' } : {} }; // roll = weighted pick (points, due time, plan order, energy)
    case 'get_overview': case 'get_stats': case 'get_habits': case 'roll_unfinished': return { ok: true, args: {} };
    case 'auto_schedule': return { ok: true, args: { writeCalendar: a.write_calendar === true } }; // off unless the model explicitly sets it
    case 'add_habit': case 'log_habit': { const n = String(a.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60); if (!n) return { ok: false, error: 'Which habit?' };
      const schedule = name === 'add_habit' ? { days: Array.isArray(a.days) ? a.days : undefined, timesPerWeek: a.timesPerWeek, everyDays: a.everyDays } : undefined;
      return { ok: true, args: { name: n, done: a.done !== false, ...(schedule ? { schedule } : {}) } }; }
    case 'place_reminder': {
      const title = String(a.title || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120); const place = String(a.place || '').trim().slice(0, 40).toLowerCase();
      if (!title || !place) return { ok: false, error: 'Need a task and a place.' };
      // "in 2 hours" is a time, not a place: a timed create_tasks item at now + N (place_reminder is only "when I get to X").
      const relTime = /\b(?:in|after)\s+(?:\d+(?:\.\d+)?|an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|half an?)\s*(?:hours?|hrs?|h|minutes?|mins?)\b/i;
      if (/\d|hour|minute|\bmin|\bhr/.test(place) || (relTime.test(userText) && !/\b(?:get to|arrive|reach|i'?m at|when i'?m)\b/i.test(userText))) return { ok: false, error: 'That is a time, not a place. Use create_tasks with a timed item: date + start = context.now + N (type task today, schedule if it lands tomorrow).' };
      return { ok: true, args: { title, place, saveHere: !!a.save_here } };
    }
    case 'app_lock': return ['status', 'pick_apps', 'emergency_unlock', 'turn_off'].includes(a.action) ? { ok: true, args: { action: a.action } } : { ok: false, error: 'Unknown action.' };
    case 'lock_apps': case 'unlock_apps': {
      const apps = (Array.isArray(a.apps) ? a.apps : (a.apps ? [a.apps] : [])).map((x) => String(x || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40)).filter(Boolean).slice(0, 12);
      if (name === 'lock_apps' && !apps.length) return { ok: false, error: 'Which apps?' };
      const m = Math.round(Number(a.minutes)); const minutes = m > 0 ? Math.min(1440, m) : 0;
      return { ok: true, args: name === 'lock_apps' ? { apps, minutes, until_unlock: !!a.until_unlock || !minutes } : { apps } };
    }
    case 'open_app_picker': return { ok: true, args: {} };
    case 'set_alarm': { // ringing alarm (clingAlarm / AlarmKit, iOS only; the executor answers the web with a fallback message)
      const time = toHHMM(a.time); if (!time) return { ok: false, error: 'Give the alarm time (HH:MM).' };
      const date = a.date ? String(a.date) : today; if (date && !okD(date)) return { ok: false, error: 'Bad date.' };
      if (date && today && date < today) return { ok: false, error: 'Date is in the past.' };
      const title = String(a.title || 'Alarm').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Alarm';
      return { ok: true, args: { time, date: date || '', title } };
    }
    case 'set_holiday': { // planned days off (streaks offDates, phase 2 holiday range): streak bridged
      const from = String(a.from || ''); const to = String(a.to || a.from || '');
      if (!okD(from) || !okD(to)) return { ok: false, error: 'Give from/to dates (YYYY-MM-DD).' };
      if (to < from) return { ok: false, error: 'End date is before the start.' };
      if (today && to < today) return { ok: false, error: 'Those days are in the past.' };
      return { ok: true, args: { from: today && from < today ? today : from, to } };
    }
    case 'find_tasks': { const q = String(a.query || '').slice(0, 80).trim(); const d = String(a.day || '').slice(0, 12).trim(); return q || d ? { ok: true, args: { query: q, day: d } } : { ok: false, error: 'Say what to look for.' }; }
    case 'snooze_task': { const r = needTask(); if (!r.ok) return r; const m = Math.round(Number(a.minutes)); if (!(m > 0 && m <= 1440)) return { ok: false, error: 'Minutes 1..1440.' }; return { ok: true, args: { task: r.task, minutes: m } }; }
    case 'add_subtasks': { const r = needTask(); if (!r.ok) return r; const items = (Array.isArray(a.items) ? a.items : []).map((x) => String(x || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 100)).filter(Boolean).slice(0, 12); return items.length ? { ok: true, args: { task: r.task, items } } : { ok: false, error: 'No subtasks.' }; }
    case 'post_to_community': {
      const text = String(a.text || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim();
      const v = validateText(text, LIMITS.text);
      if (!v.ok) return { ok: false, error: v.error };
      return { ok: true, args: { text: v.text, includeStats: !!a.include_stats } };
    }
    default: return { ok: false, error: `Unknown tool ${name}.` };
  }
};

// Human-readable draft for the confirm card.
export const describeCall = (name, args = {}) => {
  const t = args.task ? `"${args.task.title}"` : '';
  switch (name) {
    case 'delete_task': return `Delete ${t}?`;
    case 'complete_task': return `Mark ${t} as done?`;
    case 'start_day': return `Start today's lock-in for ${args.hours} ${Number(args.hours) === 1 ? 'hour' : 'hours'} (ends ${args.hours}h from now)?`;
    case 'create_tasks': return `Add these ${(args.items || []).length} tasks?\n\n${(args.items || []).map((it, i) => `${i + 1}. ${it.title}${it.start ? ` at ${it.start}` : ''}${it.date ? ` (${it.date})` : ''}${it.points ? ` · ${it.points} pts` : ''}`).join('\n')}\n\nSay yes, or tell me what to change.`;
    case 'roll_unfinished': return 'Move all of today\'s unfinished tasks to tomorrow?';
    case 'auto_schedule': return `Put today's open tasks into your free time${args.writeCalendar ? ' and add them to your calendar' : ''}?`;
    case 'set_holiday': return `Take days off ${args.from}${args.to !== args.from ? ` to ${args.to}` : ''}? Your streak is kept.`;
    case 'app_lock': return `Emergency unlock your blocked apps? It costs points, and your robot will remember.`;
    case 'post_to_community': return `Post to ClingNote Community:\n\n${args.text}${args.includeStats ? '\n\n(+ today\'s progress card)' : ''}`;
    default: return name;
  }
};
// Spoken "yes"/"no" for a pending confirm.
export const spokenConfirm = (text) => {
  const s = String(text || '').toLowerCase().replace(/[^a-z' ]/g, ' ').trim();
  if (/^(yes|yeah|yep|yup|sure|ok|okay|confirm|do it|go ahead|post it|delete it|please do|absolutely)\b/.test(s)) return 'yes';
  if (/^(no|nope|nah|cancel|stop|don't|do not|never mind|nevermind)\b/.test(s)) return 'no';
  return null;
};
// Spoken replies: first ~2 sentences.
export const ttsText = (t, max = 2) => (String(t || '').replace(/[*_#`>]/g, '').match(/[^.!?]+[.!?]*/g) || []).slice(0, max).map((x) => x.trim()).join(' ').trim();
