<template>
  <!-- Persistent 8-hour countdown pill (centered in the top bar, below the notch / safe area), the hard-stop overlay and one transient celebration. -->
  <button v-if="pill" type="button" class="ehp" :class="['ehp--' + pill.kind, { 'ehp--tucked': tucked }]" :aria-hidden="tucked ? 'true' : null" :tabindex="tucked ? -1 : null" data-test="eh-pill" :aria-label="pill.aria" @click="onPill">
    <span class="ehp-dot" aria-hidden="true"></span><span class="ehp-main" role="timer">{{ pill.main }}</span><span v-if="pill.sub" class="ehp-sub">{{ pill.sub }}</span><span v-if="pill.ends" class="ehp-end" data-test="eh-pill-ends">{{ pill.ends }}</span>
  </button>

  <div v-if="warnVisible" class="ehw" :class="'ehw--' + warnMin" role="alert" data-test="eh-warning" :data-min="warnMin">
    <span>⏰ <b>{{ warnMin }} min left</b> in your {{ hoursText }}-hour day. ClingNote shuts down at <b data-test="eh-warning-end">{{ endsText }}</b>.</span>
    <button type="button" class="ehw-x" aria-label="Dismiss warning" @click="dismissWarn">✕</button>
  </div>

  <div v-if="shutVisible" class="ehs" role="dialog" aria-modal="true" aria-labelledby="ehs-t" data-test="eh-shutdown">
    <div class="ehs-card">
      <div class="ehs-icon" aria-hidden="true">🌙</div>
      <h2 id="ehs-t">Your {{ hoursText }} {{ hoursUnit }} {{ hoursUnit === 'hour' ? 'is' : 'are' }} up.</h2>
      <p>Session done. Start a new session whenever you're ready.</p>
      <p class="ehs-res" :class="shutMet ? 'ok' : 'miss'" data-test="eh-shut-result">{{ shut.missed ? `Missed ${shut.target} pts: apps open at ${shut.opensAtLabel}` : !(shut.target > 0) ? 'No points goal this session' : `${shutMet ? 'Goal met' : 'Goal missed'} · ${shut.earned}/${shut.target} pts${shutMet ? '' : ` · ${shutDone}/${PER_SESSION} tasks`}` }}</p>
      <p v-if="recap" class="ehs-recap" data-test="eh-shut-recap">{{ recap }}</p>
      <!-- One tap: pick how long, start NOW. No date, no clock time, no planning or scheduling step. Unfinished tasks stay in the list. -->
      <form v-if="nextOk" class="ehs-sched" data-test="eh-next" @submit.prevent="doNextSession">
        <select v-model.number="sch.hours" aria-label="Session length" data-test="eh-next-hours"><option v-for="h in NEXT_HOUR_OPTIONS" :key="h" :value="h">{{ hoursLabel(h) }}h</option></select>
        <button type="submit" data-test="eh-next-session" :disabled="eh.st.busy">Start next session</button>
        <!-- Lock apps carry over from the last session; the picker opens ONLY from this optional link (never on its own). -->
        <small v-if="canPick" data-test="eh-next-apps">Same lock apps as last session · <button type="button" class="ehs-add" data-test="eh-add-apps" @click="addApps">Add apps</button></small>
      </form>
      <p v-else-if="eh.wait.value" class="ehs-res miss" data-test="eh-next-wait">{{ eh.wait.value.text }}</p>
      <p v-if="sch.err" class="ehs-err" role="alert" data-test="eh-next-err">{{ sch.err }}</p>
      <button type="button" class="eh-quit" data-test="eh-shut-give-up" @click="giveUpEnded">Give up</button>
      <nav class="ehs-links">
        <router-link :to="profileLink">Settings</router-link><router-link to="/support">Support</router-link><router-link to="/privacy-policy">Privacy</router-link><router-link to="/sub">Premium</router-link>
        <button type="button" @click="signOutNow" data-test="eh-shut-signout">Sign out</button>
      </nav>
    </div>
  </div>

  <transition name="ehc"><div v-if="cele && !shutVisible" class="ehc" :class="{ 'ehc--miss': cele.miss }" role="status" data-test="eh-celebrate" @click="dismiss">
    <b>{{ cele.title }}</b><span v-for="l in cele.lines" :key="l">{{ l }}</span><small>Tap to close</small>
  </div></transition>
</template>

<script setup>
import { computed, ref, reactive, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from '@/firebaseConfig';
import { useEightHour, shutLock } from '@/composables/useEightHour';
import core from '../../../netlify/functions/lib/eightHourCore.js';
import { paceOf, pendingCelebration } from '@/utils/pressure';
import { localYMD } from '@/utils/localDate';
import { recapText, breaksOn } from '@/utils/gamePlan';
import { pillState, SHUT_ROUTES, PILL_ROUTES, SEEN_KEY } from '@/utils/eightHourChrome';
import { speak } from '@/composables/useSpeech';
import { hoursLabel, hoursWord, WARN_MINUTES, SESSION_HOUR_OPTIONS } from '@/utils/eightHour';
import { scheduleLocal } from '@/utils/localNotify';
import { homeDayFor } from '@/utils/homeDay';
import { lockIn } from '@/utils/lockIn';
import { clingLock, lockAvailable } from '@/native/clingNative';
import { releaseKeyOf, readRelease, writeRelease, releasedFor } from '@/utils/sessionRelease';
import { localDateStr } from '@/utils/streak';
import { releaseUntilMs } from '@/utils/pointsVault';
import { getTodayId } from '@/utils/dateTime';
import { requirePro, loadUserDoc } from '@/composables/usePro';
import { canUse } from '@/utils/pro';

const route = useRoute(); const router = useRouter();
const eh = useEightHour();
const uid = ref(null);
// Shared useEightHour state: at most one 'state' fetch here, and only if nothing else has loaded it yet.
onMounted(() => { try { onAuthStateChanged(auth, (u) => { uid.value = u ? u.uid : null; if (u && !eh.st.loaded && !eh.st.loading) eh.refresh().catch(() => {}); }); } catch (e) { /* ignore */ } });
// The pill floats over page content (fixed, top center). Once the page scrolls, it would sit on top of card titles
// ("Starts 7:00 AM" over "Clean"): tuck it away while scrolled down, bring it back on scroll up or near the top.
const tucked = ref(false); let lastY = 0;
const onAnyScroll = (e) => {
  const el = e.target === document || e.target === window ? document.scrollingElement || document.documentElement : e.target;
  const y = Math.max(0, el?.scrollTop || 0);
  if (el && el.scrollHeight - el.clientHeight < 80) return; // tiny inner scrollers (chips, pickers) don't count
  if (y < 24) tucked.value = false; else if (y > lastY + 4) tucked.value = true; else if (y < lastY - 12) tucked.value = false;
  lastY = y;
};
onMounted(() => document.addEventListener('scroll', onAnyScroll, { capture: true, passive: true }));
onBeforeUnmount(() => document.removeEventListener('scroll', onAnyScroll, { capture: true }));
watch(() => route.fullPath, () => { tucked.value = false; lastY = 0; });
const profileLink = computed(() => (uid.value ? `/profile/${uid.value}` : '/login'));

const pill = computed(() => {
  if (!uid.value || !PILL_ROUTES.includes(route.name) || route.meta.bare) return null;
  const l = eh.lock.value; const hd = homeDayFor(getTodayId());
  return pillState({ wrapped: hd.wrapped, allDone: hd.allDone, lockInOn: lockIn.value.enabled, phase: eh.phase.value, running: eh.running.value, countdown: eh.countdown.value, startsLabel: eh.startsLabel.value, hasPlan: !!eh.plan.value,
    shut: !!eh.shutdown.value, untilLabel: eh.shutdown.value?.untilLabel, nextLabel: eh.nextBlock.value?.startLabel || '', earned: l ? l.earned || 0 : 0, target: l ? l.target || 0 : 0,
    hours: eh.dayHours.value, endsLabel: eh.endsLabel.value,
    pace: l && eh.running.value ? paceOf({ earned: l.earned || 0, target: l.target || 0, startMs: l.startMs, endMs: l.endMs, nowMs: eh.nowMs() }) : null });
});
const shut = computed(() => eh.shutdown.value);
const onPill = () => goCard();
// Give up on this screen writes a release for the ended session and hides the overlay so the normal app is back.
const releasedTick = ref(0);
const endedLock = () => shutLock() || eh.lock.value;
const releasedNow = computed(() => {
  void releasedTick.value;
  return releasedFor(readRelease(typeof localStorage === 'undefined' ? null : localStorage, localDateStr()), endedLock(), !!eh.running.value);
});
const shutVisible = computed(() => !!(uid.value && shut.value && SHUT_ROUTES.includes(route.name) && !releasedNow.value));
// Session already ended here: open the apps (same persistEndRelease path as the card) and return to the app.
// Never call endSession — that would re-settle the window and could double-record a missed goal.
const giveUpEnded = async () => {
  if (eh.running.value) return;
  const key = releaseKeyOf(endedLock());
  if (!key) return;
  writeRelease(localStorage, { key, day: localDateStr(), reason: 'give-up' });
  releasedTick.value += 1;
  try {
    if (lockAvailable()) {
      await clingLock.clearDebtHold().catch(() => {});
      await clingLock.markGoalRelease({ day: localDateStr(), untilMs: releaseUntilMs(Date.now(), true), session: key });
    }
  } catch (e) { console.warn('[clingLock] shut give-up', e && e.message); }
  try { window.dispatchEvent(new CustomEvent('cn:session-released')); } catch (e) { /* ignore */ }
};
// ── session end: the only input is how long the next session lasts (1..12 h); it starts now ──
// "Start next session": always offered once a session has ended (server decides: session.canStart; false only while one runs or is scheduled).
// Goal met = points goal AND 8 tasks (eightHourCore.goalMissed).
const PER_SESSION = core.TASKS_PER_SESSION;
const shutDone = computed(() => Number(shut.value && shut.value.session && shut.value.session.done) || 0);
const shutMet = computed(() => !!(shut.value && shut.value.met) && shutDone.value >= PER_SESSION);
const nextOk = computed(() => !!(eh.session.value && eh.session.value.canStart && !eh.st.data?.offline));
const canPick = lockAvailable();
const needsPro = (e) => !!(e && (e.status === 402 || /pro required/i.test(e.message || '')));
const openLockPaywall = () => router.push({ path: '/paywall', query: { feature: 'lockIn', from: route.fullPath } });
// Free accounts: Start next session / Add apps open the existing paywall (same path as Lock in on Home). A 402 from the server does too, so the red "Pro required" line is not the only way out.
const addApps = async () => { if (!(await requirePro(router, 'lockIn'))) return; try { const a = await clingLock.requestAuthorization(); if (a.status === 'approved') await clingLock.pickApps(); } catch (e) { if (needsPro(e)) openLockPaywall(); else sch.err = (e && e.message) || 'Could not update locked apps.'; } };
const doNextSession = async () => { sch.err = ''; if (!(await requirePro(router, 'lockIn'))) return; try { await eh.startNextSession(sch.hours); } catch (e) { if (needsPro(e)) { openLockPaywall(); return; } sch.err = e.message || 'Could not start the session'; } };
// The shutdown card is the only thing on screen. If this account cannot start a session, open the paywall once per ended session instead of leaving a dead "Pro required" label.
let paywallFor = '';
watch(shutVisible, async (on) => {
  if (!on) return;
  const d = await loadUserDoc(); if (canUse(d, 'lockIn')) return;
  const l = eh.lock.value || {}; const key = `${l.dayKey || ''}:${l.index || 0}:${l.endMs || 0}`;
  if (paywallFor === key) return; paywallFor = key; openLockPaywall();
}, { immediate: true });
// Day recap line: sessions done of chosen, breaks taken today (from the local break log; Home keeps it in sync with the account).
const recap = computed(() => { const s = eh.session.value; if (!shut.value || !s || nextOk.value) return '';
  let log = []; try { log = JSON.parse(localStorage.getItem('cn.gp.breakLog') || '[]'); } catch (e) { /* none */ }
  const b = breaksOn(log, eh.lock.value?.dayKey || localYMD()); return recapText({ points: shut.value.earned, sessionsDone: s.done, sessions: s.of, breaks: b.count, breakMin: b.min }); });
const NEXT_HOUR_OPTIONS = SESSION_HOUR_OPTIONS; // whole hours 1..12; half-hour day-length prefs are rejected by the server
const seedHours = Number(eh.hoursPref.value);
const sch = reactive({ hours: SESSION_HOUR_OPTIONS.includes(seedHours) ? seedHours : 8, err: '' });
const goCard = () => { router.push({ name: 'home' }).then(() => setTimeout(() => document.querySelector('[data-test="eight-hour-card"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250)).catch(() => {}); };
const signOutNow = async () => { try { await signOut(auth); } finally { router.push('/login'); } };

// One transient celebration (day result or manager award), shown once per event, with a robot voice line.
const readSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch (e) { return {}; } };
const cele = ref(null);
watch(() => [uid.value, eh.stats.value, eh.st.data?.offline], () => {
  if (!uid.value || eh.st.data?.offline || cele.value) return;
  const c = pendingCelebration(eh.stats.value, readSeen(), localYMD());
  if (!c) return;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [c.key]: c.id })); } catch (e) { /* ignore */ } // mark seen BEFORE showing: once only
  if (c.stale) return; // an old result: never surface it days later
  cele.value = c;
  try { speak(c.voice); } catch (e) { /* no speech */ }
  setTimeout(() => { if (cele.value === c) cele.value = null; }, 7000);
}, { immediate: true });
const dismiss = () => { cele.value = null; };

// ── end-of-day warnings: in-app banner at 15 and 5 min before the end; one local notification at 5 min (native iOS only, no-op on web) ──
const hoursText = computed(() => hoursLabel(eh.dayHours.value));
const hoursUnit = computed(() => hoursWord(eh.dayHours.value));
const endsText = computed(() => eh.endsLabel.value);
const warnMin = computed(() => eh.warning.value);
const warnDismissed = ref('');
const warnKey = computed(() => (eh.lock.value && warnMin.value ? `${eh.lock.value.dayKey}:${warnMin.value}` : ''));
const warnVisible = computed(() => !!(uid.value && warnKey.value && warnDismissed.value !== warnKey.value && !shutVisible.value));
const dismissWarn = () => { warnDismissed.value = warnKey.value; };
watch(() => eh.lock.value && eh.running.value && `${eh.lock.value.dayKey}|${eh.lock.value.endMs}`, (k) => {
  const l = eh.lock.value; if (!k || !l) return;
  const m = WARN_MINUTES[WARN_MINUTES.length - 1]; // 5
  scheduleLocal(`dayend:${l.dayKey}`, { title: `${m} minutes left`, body: `Your ${hoursLabel(l.hours)}-hour day ends at ${eh.endsLabel.value}. ClingNote shuts down then.`, at: l.endMs - m * 60000, route: '/home', type: 'dayend' }).catch(() => {});
}, { immediate: true });
</script>

<style scoped>
.ehw { position: fixed; top: calc(env(safe-area-inset-top) + 50px); left: 12px; right: 12px; z-index: 61; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px;
  border-radius: 12px; background: #3a2a06; border: 1px solid #d9a21b; color: #ffe7a8; font: 600 13px/1.3 system-ui, -apple-system, sans-serif; }
.ehw--5 { background: #3d0d0d; border-color: #e05a5a; color: #ffd0d0; }
.ehw span { flex: 1; } .ehw-x { min-width: 44px; min-height: 44px; border: 0; background: transparent; color: inherit; font-size: 16px; cursor: pointer; }
.ehp { position: fixed; top: calc(env(safe-area-inset-top) + 8px); left: 50%; transform: translateX(-50%); z-index: 60; min-height: 36px; height: auto; max-width: calc(100vw - 128px);
  display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 2px 6px; padding: 5px 12px; border-radius: 16px; border: 1px solid rgba(55,138,221,.45); background: rgba(10,18,38,.92);
  color: #e6e9ef; font: 700 13px/1.15 system-ui, -apple-system, sans-serif; font-variant-numeric: tabular-nums; cursor: pointer; }
.ehp { transition: opacity .18s ease, transform .18s ease; }
.ehp--tucked { opacity: 0; transform: translate(-50%, -140%); pointer-events: none; }
.ehp-dot { width: 7px; height: 7px; border-radius: 50%; background: #378ADD; flex: none; }
.ehp--run .ehp-dot { background: #3cb46e; animation: ehp-pulse 1.6s infinite; }
.ehp--risk { border-color: rgba(224,90,90,.7); } .ehp--risk .ehp-dot { background: #e05a5a; }
.ehp--shut .ehp-dot, .ehp--before .ehp-dot { background: #8791a5; }
.ehp--done { border-color: rgba(60,180,110,.55); } .ehp--done .ehp-dot { background: #3cb46e; }
.ehp-sub { font-weight: 600; opacity: .85; }
.ehp-end { flex: 1 0 100%; text-align: center; font-size: 15px; font-weight: 800; letter-spacing: .01em; color: #fff; line-height: 1.2; }
@keyframes ehp-pulse { 50% { opacity: .35; } }
.ehs { position: fixed; inset: 0; z-index: 9500; display: grid; place-items: center; padding: calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 16px);
  background: rgba(4,8,18,.94); backdrop-filter: blur(6px); }
.ehs-card { max-width: 360px; text-align: center; color: #e6e9ef; }
.ehs-icon { font-size: 40px; } .ehs-card h2 { font-size: 22px; font-weight: 800; margin: 8px 0; } .ehs-card p { opacity: .85; margin: 6px 0; }
.ehs-res { font-weight: 700; } .ehs-res.ok { color: #3cb46e; } .ehs-res.miss { color: #e05a5a; }
.ehs-recap { font-size: 13px; opacity: .8; margin-top: -4px; }
.ehs-row { margin-top: 14px; background: none; border: 0; color: #9fb7e0; font: 600 14px/1.2 system-ui, -apple-system, sans-serif; padding: 10px 6px; min-height: 44px; cursor: pointer; }
.ehs-sched { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin-top: 14px; }
.ehs-sched input, .ehs-sched select { height: 40px; border-radius: 10px; border: 1px solid rgba(159,183,224,.35); background: rgba(255,255,255,.06); color: #e6e9ef; padding: 0 10px; font: 600 15px system-ui, -apple-system, sans-serif; color-scheme: dark; }
.ehs-sched button { height: 40px; padding: 0 16px; border-radius: 10px; border: 0; background: #378ADD; color: #fff; font: 700 14px system-ui, -apple-system, sans-serif; cursor: pointer; }
.ehs-add { color: #9fb7e0; background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; font: inherit; }
.ehs-sched small { flex-basis: 100%; opacity: .6; font-size: 12px; }
.ehs-err { color: #ffb4b4; font-size: 13px; }
.ehs-links { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 14px; margin-top: 18px; font-size: 13px; }
.ehs-links a, .ehs-links button { color: #9fb7e0; background: none; border: 0; padding: 4px; cursor: pointer; text-decoration: underline; font: inherit; }
/* Same Give up button as the countdown card: rounded rect, padding, soft danger fill + coral label. */
.eh-quit { font-family: inherit; font-size: .88rem; line-height: 1.2; font-weight: 700; color: var(--c-danger, #F87171);
  background: var(--c-danger-soft, #2E1517); border: 1px solid rgba(248, 113, 113, 0.7); border-radius: 8px;
  padding: 8px 14px; margin: 14px auto 4px; min-height: 36px; cursor: pointer; -webkit-tap-highlight-color: transparent; display: inline-block; }
.eh-quit:active { background: #3a1a1c; color: #ffa0a0; }
.ehc { position: fixed; left: 50%; top: calc(env(safe-area-inset-top) + 56px); transform: translateX(-50%); z-index: 9400; width: min(340px, 92vw);
  display: flex; flex-direction: column; gap: 2px; text-align: center; padding: 12px 14px; border-radius: 16px; background: linear-gradient(135deg, #1f3b2a, #12301f); border: 1px solid rgba(60,180,110,.5); color: #e6f6ec; box-shadow: 0 10px 30px rgba(0,0,0,.45); cursor: pointer; }
.ehc--miss { background: linear-gradient(135deg, #3b1f1f, #301212); border-color: rgba(224,90,90,.5); color: #f6e6e6; }
.ehc b { font-size: 15px; } .ehc span { font-size: 13px; } .ehc small { opacity: .55; font-size: 11px; margin-top: 2px; }
.ehc-enter-active, .ehc-leave-active { transition: opacity .25s, transform .25s; } .ehc-enter-from, .ehc-leave-to { opacity: 0; transform: translate(-50%, -8px); }
@media (prefers-reduced-motion: reduce) { .ehp { transition: none; } .ehp--run .ehp-dot { animation: none; } .ehc-enter-active, .ehc-leave-active { transition: none; } }
</style>
