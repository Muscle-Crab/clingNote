// Run: node scripts/test-cling-ads.mjs
const mem = {}; globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
const m = await import('../src/utils/clingAds.js');
let fails = 0; const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) fails++; };
let t = 0; m.__resetAdsForTests(() => t);
ok([1,2,3,4,5,6,7].map((n) => m.isAdCreation(n)).join() === [false,false,true,false,false,true,false].join(), 'ad on 3rd, 6th only');
m.noteTaskCreated(true); m.noteTaskCreated(true); ok(!m.adsState.value.pending, 'no ad after 2 creations');
m.noteTaskCreated(true); ok(m.adsState.value.pending === 'tasks', 'ad pending after 3rd');
m.setBusyCheck(() => true); ok(!m.flushPending() && m.adsState.value.pending === 'tasks', 'waits while busy (typing / Add sheet)');
m.setBusyCheck(() => false); ok(m.flushPending() && m.adsState.value.fullScreen === 'tasks', 'shows once free');
ok(m.closeFullScreen(false) === true && m.adsState.value.stopPrompt, 'stop-ads prompt after 1st closed ad');
m.dismissStopPrompt();
t = 60_000; ok(!m.requestTimedPopup(), 'no full-screen ad within 3 min gap');
t = 4 * 60_000; ok(m.requestTimedPopup() && m.adsState.value.fullScreen === 'time', 'timed pop-up after gap');
ok(m.closeFullScreen(false) === false, 'no stop prompt after 2nd closed ad');
m.noteTaskCreated(false); m.noteTaskCreated(false); m.noteTaskCreated(false); ok(!m.adsState.value.pending, 'Pro creations never queue an ad');
ok(m.TIME_POPUP_MS === 300000, 'timed pop-up interval is 5 minutes');
console.log(fails ? `FAILED ${fails}` : 'test-cling-ads: ok');
