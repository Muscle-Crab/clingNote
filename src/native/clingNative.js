// JS side of the local iOS plugins ClingLock (Screen Time app lock) and ClingNative (calendar, geofence, Live Activity, Siri queue).
// Every call is a safe no-op on web / when the plugin is missing.
import { Capacitor, registerPlugin } from '@capacitor/core';
// Emulator e2e builds only: a page-installed window.__clingLockFake stands in for the ClingLock plugin (never in production builds).
const lockFake = () => (process.env.VUE_APP_FIREBASE_EMULATORS === '1' && typeof window !== 'undefined' && window.__clingLockFake) || null;
const avail = (n) => { if (n === 'ClingLock' && lockFake()) return true; try { return Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable(n); } catch (e) { return false; } };
const LockReal = registerPlugin('ClingLock');
const Lock = new Proxy({}, { get: (_, k) => { const f = lockFake(); return f ? (f[k] || (async () => ({}))) : LockReal[k]; } }); const Native = registerPlugin('ClingNative');
const safe = (name, plugin, fn, fallback) => async (...a) => { if (!avail(name)) return fallback; try { return await fn(plugin, ...a); } catch (e) { return { ...(typeof fallback === 'object' ? fallback : {}), error: String((e && e.message) || e) }; } };
export const lockAvailable = () => avail('ClingLock');
export const clingLock = {
  requestAuthorization: safe('ClingLock', Lock, (p) => p.requestAuthorization(), { status: 'unsupported' }),
  status: safe('ClingLock', Lock, (p) => p.status(), { authorization: 'unsupported', locked: false, selectionCount: 0 }),
  // { session: true }: seeded with the last-used selection. The server selection version is bumped before the native save.
  pickApps: async (o) => {
    if (avail('ClingLock')) {
      const { bumpLockSelectionBeforeSave } = await import('@/utils/mustDoLock');
      await bumpLockSelectionBeforeSave();
    }
    const pick = safe('ClingLock', Lock, (p, opts) => p.pickApps(opts || {}), { saved: false });
    return pick(o);
  },
  // Not wrapped in safe(): a schedule failure must reach the caller. Resolves { locked, monitor: 'ok' | 'failed: ...' }.
  startLock: async (untilMs, label = '', opts = {}) => {
    if (!avail('ClingLock')) return { locked: false, monitor: 'unavailable' };
    try { const r = await Lock.startLock({ untilMs, label, ...(opts && opts.sessionBegin ? { sessionBegin: true } : {}) }); if (r && r.monitor && r.monitor !== 'ok') console.warn('[clingLock] schedule failed', r.monitor); return { monitor: 'ok', ...r }; }
    catch (e) { const m = `failed: ${String((e && e.message) || e)}`; console.warn('[clingLock] startLock', m); return { locked: false, monitor: m }; }
  },
  stopLock: safe('ClingLock', Lock, (p) => p.stopLock(), { locked: false }),
  // Evening mode: a later lock-in block as its own DeviceActivity schedule (clingLockAt.<key>), so iOS raises the shield at startMs
  // even if ClingNote is closed. Resolves { monitor: 'ok' | 'failed: ...' | 'unavailable' }.
  scheduleLock: async ({ startMs, untilMs, key }) => {
    if (!avail('ClingLock')) return { monitor: 'unavailable' };
    try { const r = await Lock.scheduleLock({ startMs, untilMs, key: String(key) }); return { monitor: 'ok', ...r }; }
    catch (e) { return { monitor: `failed: ${String((e && e.message) || e)}` }; }
  },
  // Cancel a scheduleLock block by key (session met before its end -> no 2 h miss lock).
  // Missed-goal hold (native DebtHold): keeps the picked apps shielded past a short session's end with the app closed / force-quit.
  armDebtHold: async ({ key, startMs, untilMs }) => {
    if (!avail('ClingLock')) return { monitor: 'unavailable' };
    try { const r = await Lock.armDebtHold({ key: String(key), startMs, untilMs }); return { monitor: 'ok', ...r }; }
    catch (e) { return { monitor: `failed: ${String((e && e.message) || e)}` }; }
  },
  clearDebtHold: safe('ClingLock', Lock, (p) => p.clearDebtHold(), { cleared: false }),
  debtHoldStatus: safe('ClingLock', Lock, (p) => p.debtHoldStatus(), { armed: false }),
  cancelScheduledLock: safe('ClingLock', Lock, (p, a) => p.cancelScheduledLock({ key: String((a && a.key) || '') }), { cancelled: false }),
  // per-app locks by user-confirmed label (src/utils/appLockNames.js resolves spoken names to these labels)
  labeledApps: safe('ClingLock', Lock, (p) => p.labeledApps(), { apps: [] }),
  pickNamedApps: async (opts = []) => {
    if (avail('ClingLock')) {
      const { bumpLockSelectionBeforeSave } = await import('@/utils/mustDoLock');
      await bumpLockSelectionBeforeSave();
    }
    const pick = safe('ClingLock', Lock, (p, o = []) => { const x = Array.isArray(o) ? { suggest: o } : (o || {}); return p.pickNamedApps({ suggest: x.suggest || [], selection: !!x.selection }); }, { saved: false, apps: [] });
    return pick(opts);
  },
  lockApps: safe('ClingLock', Lock, (p, labels, untilMs = 0) => p.lockApps({ labels, untilMs }), { locked: [] }),
  unlockApps: safe('ClingLock', Lock, (p, labels = []) => p.unlockApps({ labels }), { unlocked: [] }),
  // per-task app unlock (src/utils/taskAppUnlock.js): pick apps a task needs; allow them while its timer runs; end re-locks
  pickTaskApps: safe('ClingLock', Lock, (p, taskId) => p.pickTaskApps({ taskId }), { saved: false, count: 0 }),
  taskApps: safe('ClingLock', Lock, (p, taskId = '') => p.taskApps({ taskId }), { count: 0, active: null }),
  allowTaskApps: safe('ClingLock', Lock, (p, taskId, untilMs) => p.allowTaskApps({ taskId, untilMs }), { allowed: 0 }),
  // Points vault (src/utils/pointsVault.js): open labeled apps for the shared app time; on-device usage buckets for the prices.
  allowVaultApps: safe('ClingLock', Lock, (p, ids, untilMs) => p.allowVaultApps({ ids, untilMs }), { allowed: 0 }),
  endVaultApps: safe('ClingLock', Lock, (p) => p.endVaultApps(), { ended: false }),
  // Session goal met: App Group lock.goalRelease. The monitor leaves every shield down until the day changes or Begin clears it.
  markGoalRelease: safe('ClingLock', Lock, (p, { day, untilMs, session } = {}) => p.markGoalRelease({ day, untilMs, session }), { marked: false }),
  clearGoalRelease: safe('ClingLock', Lock, (p) => p.clearGoalRelease(), { cleared: false }),
  vaultState: safe('ClingLock', Lock, (p) => p.vaultState(), { ids: [], untilMs: 0, live: false }),
  startUsage: safe('ClingLock', Lock, (p) => p.startUsage(), { monitor: 'unsupported' }),
  vaultUsage: safe('ClingLock', Lock, (p) => p.vaultUsage(), { days: {}, apps: [] }),
  // Owner Screen Time rows, App Group vault.report.v1. Not usage.daily.v1, and not a read of the iOS report.
  readVaultReport: safe('ClingLock', Lock, (p) => p.readVaultReport(), { rows: [] }),
  saveVaultReport: safe('ClingLock', Lock, (p, report) => p.saveVaultReport({
    adoptedAt: (report && report.adoptedAt) || '',
    periodDays: (report && report.period && report.period.days) || 0,
    rows: ((report && report.rows) || []).map((r) => ({ label: r.label, minutes: r.minutes })),
  }), { saved: false }),
  // Vault unlock overlay with the apps' real icons (native SwiftUI Label(token)); { shown: 0 } -> web celebration.
  celebrateVault: safe('ClingLock', Lock, (p, ids, o = {}) => p.celebrateVault({ ids, ...o }), { shown: 0, missing: [] }),
  endTaskApps: safe('ClingLock', Lock, (p, taskId) => p.endTaskApps(taskId ? { taskId } : {}), { ended: false }),
  // Earned break: lifts every shield until untilMs; ClingLockMonitor re-locks at the end (app closed too). offerBreak posts the points alert with a background Take break action.
  startBreak: safe('ClingLock', Lock, (p, untilMs, minutes) => p.startBreak({ untilMs, minutes }), { started: false }),
  endBreak: safe('ClingLock', Lock, (p) => p.endBreak({}), { ended: false }),
  breakState: safe('ClingLock', Lock, (p) => p.breakState({}), { live: false, untilMs: 0, taken: [] }),
  offerBreak: safe('ClingLock', Lock, (p, o) => p.offerBreak(o || {}), { posted: false }),
  clearBreakOffer: safe('ClingLock', Lock, (p) => p.clearBreakOffer({}), { cleared: false }),
  // Lock-end alert level: off | subtle | standard | loud (default) | maximum. Omit level to read.
  setShieldFriend: safe('ClingLock', Lock, (p, on) => p.setShieldFriend({ on: !!on }), { on: false }),
  setLockEndAlert: safe('ClingLock', Lock, (p, level) => p.setLockEndAlert(level ? { level } : {}), { level: 'loud' }),
  // Wake-up auto-lock (src/utils/wakeLock.js): one daily repeating DeviceActivity at the wake time; skip = device-local 'YYYY-MM-DD'.
  scheduleWakeLock: safe('ClingLock', Lock, (p, { hour, minute, minutes }) => p.scheduleWakeLock({ hour, minute, minutes }), { scheduled: false, monitor: 'unavailable' }),
  cancelWakeLock: safe('ClingLock', Lock, (p) => p.cancelWakeLock(), { cancelled: false }),
  setWakeSkip: safe('ClingLock', Lock, (p, ymd) => p.setWakeSkip({ ymd: String(ymd || '') }), { skip: '' }),
  wakeLockStatus: safe('ClingLock', Lock, (p) => p.wakeLockStatus(), { scheduled: false }),
};
export const nativeAvailable = () => avail('ClingNative');
export const clingNative = {
  calendarAccess: safe('ClingNative', Native, (p) => p.calendarAccess(), { granted: false }),
  // App Tracking Transparency (src/utils/tracking.js). status: authorized | denied | restricted | notDetermined | unavailable
  trackingStatus: safe('ClingNative', Native, (p) => p.trackingStatus(), { status: 'unavailable' }),
  requestTracking: safe('ClingNative', Native, (p) => p.requestTracking(), { status: 'unavailable' }),
  // busy/free of the user's other device calendars (times only, never titles); excludeCalendarId = the ClingNote sync calendar
  busy: safe('ClingNative', Native, (p, fromMs, toMs, excludeCalendarId = '') => p.busy({ fromMs, toMs, excludeCalendarId }), { busy: [] }),
  addEvent: safe('ClingNative', Native, (p, ev) => p.addEvent(ev), { id: '' }),
  currentLocation: safe('ClingNative', Native, (p) => p.currentLocation(), null),
  addGeofence: safe('ClingNative', Native, (p, g) => p.addGeofence(g), { id: '' }),
  removeGeofence: safe('ClingNative', Native, (p, id) => p.removeGeofence({ id }), {}),
  // Lock-screen focus Live Activity. state: src/utils/focusActions.js focusActivityState() (+ notifId of the timer notification).
  startFocusActivity: safe('ClingNative', Native, (p, title, endsAtMs, state = {}) => p.startFocusActivity({ ...state, title, endsAtMs }), { started: false }),
  updateFocusActivity: safe('ClingNative', Native, (p, state) => p.updateFocusActivity(state), { updated: 0 }),
  endFocusActivity: safe('ClingNative', Native, (p) => p.endFocusActivity(), {}),
  // Pause/Resume/Done taps on the Live Activity (FocusIntents.swift), read then acked by id after reconcile (no loss on a crash mid-apply).
  getFocusActions: safe('ClingNative', Native, (p) => p.getFocusActions(), { items: [] }),
  ackFocusActions: safe('ClingNative', Native, (p, ids) => p.ackFocusActions({ ids }), {}),
  getFocusFilter: safe('ClingNative', Native, (p) => p.getFocusFilter(), { items: [] }), // iOS Focus filter on/off events (ClingFocusFilter)
  ackFocusFilter: safe('ClingNative', Native, (p, ids) => p.ackFocusFilter({ ids }), {}),
  takeIntents: safe('ClingNative', Native, (p) => p.takeIntents(), { items: [] }),
  // Two-way calendar sync (utils/calendarSync.js): one dedicated "ClingNote" calendar; events carry url clingnote://task/<key>.
  calSyncEnsure: safe('ClingNative', Native, (p, calendarId = '') => p.calSyncEnsure({ calendarId }), { calendarId: '' }),
  calSyncList: safe('ClingNative', Native, (p, calendarId, fromMs, toMs) => p.calSyncList({ calendarId, fromMs, toMs }), { events: [] }),
  calSyncUpsert: safe('ClingNative', Native, (p, ev) => p.calSyncUpsert(ev), { id: '' }),
  calSyncRemove: safe('ClingNative', Native, (p, id) => p.calSyncRemove({ id }), {}),
  // Siri "Start timer" queue (ClingIntents.StartTimerIntent), drained once like takeIntents.
  takeTimerIntents: safe('ClingNative', Native, (p) => p.takeTimerIntents(), { items: [] }),
  // Text size: WKWebView.pageZoom (whole-page zoom with reflow, like Safari's aA menu).
  setPageZoom: safe('ClingNative', Native, (p, zoom) => p.setPageZoom({ zoom }), {}),
};
