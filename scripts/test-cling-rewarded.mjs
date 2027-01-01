// Run: node scripts/test-cling-rewarded.mjs
// Task-creation milestone rewarded interstitial (src/utils/clingRewarded.js) + vault bonus minutes + wiring checks.
import { readFileSync } from 'node:fs';
const mem = {}; globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const ads = await import('../src/utils/clingAds.js');
const rw = await import('../src/utils/clingRewarded.js');
const vault = await import('../src/utils/pointsVault.js');
let fails = 0; let count = 0; const ok = (c, n) => { count++; console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };
const UNIT = 'ca-app-pub-3201106649415125/4241433531';

// --- unit ---
ok(rw.rewardedInterstitialUnit() === UNIT, 'ClingNote rewarded-interstitial unit is configured: ' + rw.rewardedInterstitialUnit());
ok(ads.ADMOB_LIVE_IDS.iosApp === 'ca-app-pub-3201106649415125~3980471867', 'ClingNote AdMob app ID unchanged');
ok(rw.milestoneAdKind('tasks') === 'rewarded-intro', 'with the unit, the task milestone uses the rewarded intro');
ok(rw.milestoneAdKind('time') === 'interstitial', 'timed pop-up stays a plain interstitial');
ok(rw.milestoneAdKind('tasks', { isPaid: true }) === 'interstitial', 'paid user never gets the rewarded intro');
ok(rw.milestoneAdKind('tasks', { unit: '' }) === 'interstitial', 'without a unit, the milestone keeps the plain interstitial');
ok(rw.rewardedInterstitialUnit({ iosRewardedInterstitial: 'bogus' }) === '', 'malformed unit ID is ignored');

// --- milestone counting (existing every-3rd-task counter) ---
let t = 0; ads.__resetAdsForTests(() => t);
const due = []; for (let i = 1; i <= 10; i++) due.push(ads.noteTaskCreated(true) ? i : 0);
ok(due.filter(Boolean).join() === '3,6,9', 'milestone on the 3rd, 6th, 9th created task: ' + due.filter(Boolean).join());
ads.__resetAdsForTests(() => t);
ads.noteTaskCreated(false); ads.noteTaskCreated(false); ads.noteTaskCreated(false);
ok(!ads.adsState.value.pending, 'paid user: milestone never queues an ad');
function reachMilestone() { ads.noteTaskCreated(true); ads.noteTaskCreated(true); ads.noteTaskCreated(true); ads.flushPending(); return ads.adsState.value.fullScreen; }

// --- reward granted ---
rw.__resetRewardForTests(); ads.__resetAdsForTests(() => t);
ok(reachMilestone() === 'tasks', 'milestone shows the full-screen moment');
let shown = 0; let fb = 0;
const fallback = async () => { fb++; return true; };
let r = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => true, showRewarded: async () => { shown++; return 'rewarded'; }, showFallback: fallback });
ok(r.outcome === 'rewarded' && r.granted === 5 && rw.bonusMinutesToday() === 5, 'watch to the end: +5 min granted');
ok(shown === 1 && fb === 0, 'exactly one rewarded ad played, no fallback after it');
ok(rw.reservedMinutes() === 0, 'reserved slot released after the reward');
ads.closeFullScreen(false); ads.dismissStopPrompt();

// --- No thanks ---
rw.__resetRewardForTests(); shown = 0; fb = 0;
r = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => false, showRewarded: async () => { shown++; return 'rewarded'; }, showFallback: fallback });
ok(r.outcome === 'declined' && r.granted === 0 && shown === 0 && fb === 0 && rw.bonusMinutesToday() === 0, 'No thanks: no ad, no fallback ad, no reward');

// --- ad fails ---
shown = 0; fb = 0;
r = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => true, showRewarded: async () => { shown++; return 'not-opened'; }, showFallback: fallback });
ok(r.outcome === 'failed' && r.granted === 0 && shown === 1 && fb === 1 && r.fallback, 'rewarded ad never opened: plain interstitial fallback once, no reward');
fb = 0;
r = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => true, showRewarded: async () => { throw new Error('boom'); }, showFallback: fallback });
ok(r.outcome === 'failed' && r.granted === 0 && fb === 1, 'rewarded ad throws before opening: fallback, user continues');
fb = 0;
r = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => true, showRewarded: async () => 'not-opened', showFallback: async () => { fb++; throw new Error('fallback failed'); } });
ok(r.outcome === 'failed' && fb === 1, 'fallback also fails: still resolves, user continues');
fb = 0;
r = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => true, showRewarded: async () => 'dismissed', showFallback: fallback });
ok(r.outcome === 'not-earned' && r.granted === 0 && fb === 0, 'opened but closed early: no reward, no second ad');
ok(rw.reservedMinutes() === 0, 'failed / dismissed runs release their reserved slot');

// --- paid user ---
shown = 0; let asked = 0; fb = 0;
r = await rw.runMilestoneReward({ isPaid: () => true, ask: async () => { asked++; return true; }, showRewarded: async () => { shown++; return 'rewarded'; }, showFallback: fallback });
ok(r.outcome === 'paid' && asked === 0 && shown === 0 && fb === 0, 'paid user: no intro, no ad');
let paid = false; shown = 0;
r = await rw.runMilestoneReward({ isPaid: () => paid, ask: async () => { paid = true; return true; }, showRewarded: async () => { shown++; return 'rewarded'; } });
ok(r.outcome === 'paid' && shown === 0, 'became paid while the intro was open: no ad');

// --- daily cap + reservation at start (audit item 3) ---
rw.__resetRewardForTests();
for (let i = 0; i < 5; i++) rw.grantRewardMinutes(5);
ok(rw.bonusMinutesToday() === 15, 'bonus capped at 15 min a day');
ok(rw.milestoneAdKind('tasks') === 'interstitial', 'cap reached: milestone goes back to the plain interstitial');
rw.__resetRewardForTests();
rw.grantRewardMinutes(5); rw.grantRewardMinutes(5);
let release; const gate = new Promise((res) => { release = res; });
shown = 0;
const a = rw.runMilestoneReward({ isPaid: () => false, ask: async () => true, showRewarded: async () => { shown++; await gate; return 'rewarded'; } });
await new Promise((res) => setTimeout(res, 0));
ok(rw.reservedMinutes() === 5, 'slot reserved when the user accepts, before the ad ends');
const b = await rw.runMilestoneReward({ isPaid: () => false, ask: async () => { throw new Error('should not ask'); }, showRewarded: async () => { shown++; return 'rewarded'; } });
ok(b.outcome === 'capped' && shown === 1, 'parallel milestone while the last slot is reserved: capped, no second intro or ad');
release(); const ra = await a;
ok(ra.outcome === 'rewarded' && rw.bonusMinutesToday() === 15 && rw.reservedMinutes() === 0, 'first run grants the last slot: 15 min total, nothing over the cap');

// --- opened event + bounded waits (audit item 1) ---
function fakeTimers() { let id = 0; const q = new Map(); return { setTimer: (fn) => { q.set(++id, fn); return id; }, clearTimer: (i) => q.delete(i), fire: () => { const fns = [...q.values()]; q.clear(); fns.forEach((f) => f()); }, pending: () => q.size }; }
let ft = fakeTimers();
let tr = rw.createRewardShowTracker({ setTimer: ft.setTimer, clearTimer: ft.clearTimer });
ft.fire();
ok((await tr.result()) === 'not-opened', 'never opened before the open timeout: not-opened (show() resolving is not trusted)');
ft = fakeTimers();
tr = rw.createRewardShowTracker({ setTimer: ft.setTimer, clearTimer: ft.clearTimer });
tr.opened(); tr.earned(); tr.dismissed();
ok((await tr.result()) === 'rewarded', 'opened, reward earned, dismissed: rewarded');
ft = fakeTimers();
tr = rw.createRewardShowTracker({ setTimer: ft.setTimer, clearTimer: ft.clearTimer });
tr.opened(); tr.dismissed();
ok((await tr.result()) === 'dismissed', 'opened, closed early: dismissed (no fallback, no reward)');
ft = fakeTimers();
tr = rw.createRewardShowTracker({ setTimer: ft.setTimer, clearTimer: ft.clearTimer });
tr.opened(); tr.earned(); ft.fire();
ok((await tr.result()) === 'rewarded', 'opened, dismissed never arrives: close timeout settles as rewarded');
ft = fakeTimers();
tr = rw.createRewardShowTracker({ setTimer: ft.setTimer, clearTimer: ft.clearTimer });
tr.failedToLoad();
ok((await tr.result()) === 'not-opened' && ft.pending() === 0, 'failed to load: not-opened, timers cleaned up');

// --- paid status fallback (audit item 4) ---
rw.__resetRewardForTests();
ok(rw.paidForAds({ status: 'unknown', lastKnown: true }) === true, 'status unknown + known payer: treated as paid');
ok(rw.paidForAds({ status: 'unknown', lastKnown: false }) === false, 'status unknown + never paid: free');
ok(rw.paidForAds({ status: 'free', lastKnown: true }) === false, 'confirmed free wins over memory');
rw.rememberPaidState('u1', true);
ok(rw.lastKnownPaid('u1') && !rw.lastKnownPaid('u2'), 'last known paid state is stored per user');

// --- vault: bonus minutes add app time, not points ---
const base = { apps: [], days: {}, todayYmd: '2026-12-30', points: 20 };
const v0 = vault.vaultView(base); const v1 = vault.vaultView({ ...base, bonusMin: 5 });
ok(v0.earnedMin === 10 && v1.earnedMin === 15 && v1.leftMin === v0.leftMin + 5, 'vault: +5 bonus min adds 5 min of app time');
ok(v1.points === v0.points, 'vault: bonus minutes do not change points');

// --- wiring: no double ads, intro has No thanks, free users only ---
const layer = readFileSync(new URL('../src/components/ads/ClingAdLayer.vue', import.meta.url), 'utf8');
ok(/milestoneAdKind\(fs, \{ isPaid: paidNow\.value \}\) === 'rewarded-intro'\) \{ await runTaskMilestoneReward\(\); return; \}/.test(layer), 'layer: milestone rewarded flow returns before the plain interstitial (no back-to-back ads)');
ok(layer.includes('data-test="cn-reward-no"') && layer.includes('No thanks'), 'layer: intro has a clear No thanks');
ok(layer.includes('earn +{{ rewardMinutes }} min of app time'), 'layer: intro names the reward');
ok(layer.includes('v-if="eligible && introOpen"'), 'layer: intro only for eligible free users');
ok(layer.includes('adEligibility.free.value && adEligibility.allows()') && layer.includes('const adEligibility = useAdEligibility();'), 'layer: paid users are never eligible');
ok(layer.includes('showLiveRewardedInterstitial(unit, { canShow: finalCheck() })'), 'layer: plays the rewarded interstitial with the configured unit');
ok(/showFallback: async \(\) => \{ fallbackShown = true; return playPlainInterstitial\(run\); \}/.test(layer), 'layer: fallback interstitial only via showFallback (never-opened case)');
const admob = readFileSync(new URL('../src/utils/clingAdmob.js', import.meta.url), 'utf8');
ok(admob.includes('prepareRewardInterstitialAd') && admob.includes('showRewardInterstitialAd'), 'bridge: uses the Capacitor rewarded interstitial API');
ok(admob.includes('createRewardShowTracker') && admob.includes("add('onRewardedInterstitialAdShowed', () => tracker.opened())"), 'bridge: opened comes from the Showed event, waits are bounded');
ok(!/isTesting: true/.test(admob), 'bridge: no test-mode ads in the live bridge');
ok(!/3940256099942544/.test(admob + readFileSync(new URL('../src/utils/clingRewarded.js', import.meta.url), 'utf8')), 'no Google sample ad IDs in the rewarded code');
const home = readFileSync(new URL('../src/views/HomeView.vue', import.meta.url), 'utf8');
ok(home.includes('bonusMin: rewardBonus.value'), 'Home: vault uses today\'s bonus minutes');
ok((home.match(/noteTaskCreated\(!proNow\.value\)/g) || []).length === 2, 'Home: task creation still counts only for free users');
const paywall = readFileSync(new URL('../src/components/paywall/PaywallPanel.vue', import.meta.url), 'utf8');
ok(paywall.includes('Continue free with ads'), 'paywall: "Continue free with ads" kept');

console.log(`${count - fails}/${count} passed`);
console.log(fails ? `FAILED ${fails}` : 'test-cling-rewarded: ok');
process.exit(fails ? 1 : 0);
