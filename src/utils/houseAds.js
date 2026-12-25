// House ads: ClingNote's own promo row for Dalton's other apps (Grobe, Enaak, Muscle Crab).
// Same rules as Enaak build 118 (enaak-testflight-stage/frontend/src/lib/house-ads.ts):
//   - Free users only, inside the iOS app only (the website is unchanged).
//   - Each app is shown at most once per LOCAL calendar day; the record resets on a new local day.
//   - An app counts as shown only once its row is actually on screen (>= 60% visible for 250 ms).
//   - Each app shows one real App Store screenshot.
// ClingNote shows one compact row at a time (Profile > More), so the next unshown app appears on the next visit.
import { isNativeIOS } from './platform.js';

export const HOUSE_ADS = Object.freeze([
  {
    id: 'grobe',
    name: 'Grobe: AI Calorie Counter',
    shortName: 'Grobe',
    benefit: 'Snap a photo of your meal to log calories.',
    appStoreUrl: 'https://apps.apple.com/us/app/grobe-ai-calorie-counter/id6759366519',
    icon: require('@/assets/house-ads/grobe-icon.png'),
    screenshot: require('@/assets/house-ads/grobe-screenshot.jpg'),
  },
  {
    id: 'enaak',
    name: 'Enaak',
    shortName: 'Enaak',
    benefit: 'Share your voice. Discover perspectives.',
    appStoreUrl: 'https://apps.apple.com/us/app/enaak/id6784047230',
    icon: require('@/assets/house-ads/enaak-icon.png'),
    screenshot: require('@/assets/house-ads/enaak-screenshot.jpg'),
  },
  {
    id: 'musclecrab',
    name: 'Muscle Crab',
    shortName: 'Muscle Crab',
    benefit: 'Snap a photo, get the recipe.',
    appStoreUrl: 'https://apps.apple.com/us/app/muscle-crab/id6841514387',
    icon: require('@/assets/house-ads/musclecrab-icon.png'),
    screenshot: require('@/assets/house-ads/musclecrab-screenshot.jpg'),
  },
]);

export const STORE_KEY = 'clingnote.houseAds.daily.v1';
export const IDS = HOUSE_ADS.map((a) => a.id);

/** Local calendar date as YYYY-MM-DD (device time zone), same as Enaak's localDayKey. */
export function localDayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const store = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };

/** Today's state {day, shown[]}; a stored state from another day is discarded (new local day = reset). */
export function readDaily(day = localDayKey()) {
  let raw = null;
  try { raw = JSON.parse(store()?.getItem(STORE_KEY) || 'null'); } catch (e) { raw = null; }
  if (!raw || raw.day !== day || !Array.isArray(raw.shown)) return { day, shown: [] };
  return { day, shown: raw.shown.filter((x) => IDS.includes(x)) };
}

export function shownToday(day = localDayKey()) { return readDaily(day).shown; }

/** Record that the row for this app actually became visible. */
export function markShown(id, day = localDayKey()) {
  if (!IDS.includes(id)) return readDaily(day);
  const cur = readDaily(day);
  if (cur.shown.includes(id)) return cur;
  const next = { day, shown: [...cur.shown, id] };
  try { store()?.setItem(STORE_KEY, JSON.stringify(next)); } catch (e) { /* storage blocked */ }
  return next;
}

/** Next app not yet shown today, in Grobe -> Enaak -> Muscle Crab order, or null when all three were shown. */
export function nextHouseAd(shown = shownToday()) {
  return HOUSE_ADS.find((a) => !shown.includes(a.id)) || null;
}


/** House ads run only in the iOS app, for signed-in free users on their own profile, once Pro status is known. */
export function houseAdEligible({ native = isNativeIOS(), isOwn, isPro, proKnown = true } = {}) {
  return !!native && !!isOwn && proKnown && !isPro;
}
