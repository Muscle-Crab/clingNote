// ClingNote shop catalog (opened from the small shop icon beside the profile avatar in the top bar).
//
// UNTRACKED: no affiliate account or tracking tag is known for Dalton, so every affiliateUrl is empty
// on purpose and none was invented. shopLink() returns the plain destination while it is empty.
// Destinations are plain Amazon search pages for planners, notebooks and productivity books.

/** @typedef {{ id: string, category: 'Planners' | 'Notebooks' | 'Productivity books', name: string, url: string, affiliateUrl: string }} ShopItem */

const amazon = (q) => 'https://www.amazon.com/s?k=' + encodeURIComponent(q).replace(/%20/g, '+');

export const SHOP_ITEMS = [
  { id: 'daily-planner', category: 'Planners', name: 'Daily planners', url: amazon('daily planner'), affiliateUrl: '' },
  { id: 'weekly-planner', category: 'Planners', name: 'Weekly planners', url: amazon('weekly planner'), affiliateUrl: '' },
  { id: 'planner-2027', category: 'Planners', name: '2027 planners', url: amazon('2027 planner'), affiliateUrl: '' },
  { id: 'habit-tracker', category: 'Planners', name: 'Habit tracker journals', url: amazon('habit tracker journal'), affiliateUrl: '' },
  { id: 'notebook', category: 'Notebooks', name: 'Notebooks', url: amazon('notebook journal'), affiliateUrl: '' },
  { id: 'dotted', category: 'Notebooks', name: 'Dotted bullet journals', url: amazon('dotted journal notebook'), affiliateUrl: '' },
  { id: 'pens', category: 'Notebooks', name: 'Pens for planning', url: amazon('pens for journaling'), affiliateUrl: '' },
  { id: 'atomic-habits', category: 'Productivity books', name: 'Atomic Habits by James Clear', url: amazon('Atomic Habits James Clear'), affiliateUrl: '' },
  { id: 'deep-work', category: 'Productivity books', name: 'Deep Work by Cal Newport', url: amazon('Deep Work Cal Newport'), affiliateUrl: '' },
  { id: 'gtd', category: 'Productivity books', name: 'Getting Things Done by David Allen', url: amazon('Getting Things Done David Allen'), affiliateUrl: '' },
  { id: 'eat-frog', category: 'Productivity books', name: 'Eat That Frog! by Brian Tracy', url: amazon('Eat That Frog Brian Tracy'), affiliateUrl: '' },
  { id: 'essentialism', category: 'Productivity books', name: 'Essentialism by Greg McKeown', url: amazon('Essentialism Greg McKeown'), affiliateUrl: '' },
];

export const SHOP_CATEGORIES = ['Planners', 'Notebooks', 'Productivity books'];

export const shopLink = (item) => (item.affiliateUrl || '').trim() || item.url;
export const shopHasAffiliateLinks = () => SHOP_ITEMS.some((i) => (i.affiliateUrl || '').trim().length > 0);
