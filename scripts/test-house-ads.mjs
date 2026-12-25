// House ads: once per local day per app, reset on a new local day, free iOS users only.
import assert from 'assert';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.require = (p) => p; // image assets are bundler-only
const H = await import('../src/utils/houseAds.js');

assert.deepEqual(H.HOUSE_ADS.map((a) => a.id), ['grobe', 'enaak', 'musclecrab']);
assert.equal(H.HOUSE_ADS[0].appStoreUrl, 'https://apps.apple.com/us/app/grobe-ai-calorie-counter/id6759366519');
assert.equal(H.HOUSE_ADS[1].appStoreUrl, 'https://apps.apple.com/us/app/enaak/id6784047230');
assert.equal(H.HOUSE_ADS[2].appStoreUrl, 'https://apps.apple.com/us/app/muscle-crab/id6841514387');

// Local date key uses the device's local calendar day, not UTC.
assert.equal(H.localDayKey(new Date(2026, 11, 22, 23, 59)), '2026-12-22');
assert.equal(H.localDayKey(new Date(2026, 11, 23, 0, 1)), '2026-12-23');

const d1 = '2026-12-22', d2 = '2026-12-23';
assert.equal(H.nextHouseAd(H.shownToday(d1)).id, 'grobe');
H.markShown('grobe', d1);
assert.deepEqual(H.shownToday(d1), ['grobe']);
H.markShown('grobe', d1); // idempotent
assert.deepEqual(H.shownToday(d1), ['grobe']);
assert.equal(H.nextHouseAd(H.shownToday(d1)).id, 'enaak');
H.markShown('enaak', d1);
assert.equal(H.nextHouseAd(H.shownToday(d1)).id, 'musclecrab');
H.markShown('musclecrab', d1);
assert.equal(H.nextHouseAd(H.shownToday(d1)), null, 'all three shown today -> no row');
// New local day resets.
assert.deepEqual(H.shownToday(d2), []);
assert.equal(H.nextHouseAd(H.shownToday(d2)).id, 'grobe');
// Corrupt storage is ignored.
mem.set(H.STORE_KEY, '{bad json');
assert.deepEqual(H.shownToday(d2), []);

// Eligibility: iOS app only, own profile, Pro status known, free users only.
assert.equal(H.houseAdEligible({ native: true, isOwn: true, isPro: false, proKnown: true }), true);
assert.equal(H.houseAdEligible({ native: true, isOwn: true, isPro: true, proKnown: true }), false, 'Pro sees none');
assert.equal(H.houseAdEligible({ native: false, isOwn: true, isPro: false, proKnown: true }), false, 'website unchanged');
assert.equal(H.houseAdEligible({ native: true, isOwn: false, isPro: false, proKnown: true }), false, "other people's profiles");
assert.equal(H.houseAdEligible({ native: true, isOwn: true, isPro: false, proKnown: false }), false, 'wait until profile loaded');
console.log('test-house-ads: ok');
