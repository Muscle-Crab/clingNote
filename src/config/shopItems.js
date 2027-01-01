// ClingNote shop catalog (opened from the small shop icon beside the profile avatar in the top bar).
//
// Amazon links use Dalton's Amazon Associates tag grobe200a-20 only.
// Everyday products were chosen from Amazon best sellers and verified on their Amazon pages on 2026-12-30.

/** @typedef {{ id: string, category: 'Planners' | 'Notebooks' | 'Desk organizers' | 'Pens & note-taking supplies' | 'Focus essentials' | 'Productivity books', name: string, store?: 'Amazon', url: string, affiliateUrl: string }} ShopItem */

const amazon = (q) => 'https://www.amazon.com/s?k=' + encodeURIComponent(q).replace(/%20/g, '+');

export const SHOP_ITEMS = [
  { id: 'daily-planner', category: 'Planners', name: 'Daily planners', url: amazon('daily planner'), affiliateUrl: 'grobe200a-20' },
  { id: 'weekly-planner', category: 'Planners', name: 'Weekly planners', url: amazon('weekly planner'), affiliateUrl: 'grobe200a-20' },
  { id: 'planner-2027', category: 'Planners', name: '2027 planners', url: amazon('2027 planner'), affiliateUrl: 'grobe200a-20' },
  { id: 'habit-tracker', category: 'Planners', name: 'Habit tracker journals', url: amazon('habit tracker journal'), affiliateUrl: 'grobe200a-20' },
  { id: 'notebook', category: 'Notebooks', name: 'Notebooks', url: amazon('notebook journal'), affiliateUrl: 'grobe200a-20' },
  { id: 'dotted', category: 'Notebooks', name: 'Dotted bullet journals', url: amazon('dotted journal notebook'), affiliateUrl: 'grobe200a-20' },
  { id: 'pens', category: 'Notebooks', name: 'Pens for planning', url: amazon('pens for journaling'), affiliateUrl: 'grobe200a-20' },
  { id: 'atomic-habits', category: 'Productivity books', name: 'Atomic Habits by James Clear', url: amazon('Atomic Habits James Clear'), affiliateUrl: 'grobe200a-20' },
  { id: 'deep-work', category: 'Productivity books', name: 'Deep Work by Cal Newport', url: amazon('Deep Work Cal Newport'), affiliateUrl: 'grobe200a-20' },
  { id: 'gtd', category: 'Productivity books', name: 'Getting Things Done by David Allen', url: amazon('Getting Things Done David Allen'), affiliateUrl: 'grobe200a-20' },
  { id: 'eat-frog', category: 'Productivity books', name: 'Eat That Frog! by Brian Tracy', url: amazon('Eat That Frog Brian Tracy'), affiliateUrl: 'grobe200a-20' },
  { id: 'essentialism', category: 'Productivity books', name: 'Essentialism by Greg McKeown', url: amazon('Essentialism Greg McKeown'), affiliateUrl: 'grobe200a-20' },

  // Specific planners and calendars
  { id: "blue-sky-2027", category: "Planners", name: "Blue Sky 2027 Weekly & Monthly Planner, 8.5 x 11 in", store: 'Amazon', url: "https://www.amazon.com/dp/B0GLR8B1SP", affiliateUrl: 'grobe200a-20' },
  { id: "hardcover-2027-planner", category: "Planners", name: "2027 Monthly & Weekly Hardcover Planner, 6.3 x 8.5 in", store: 'Amazon', url: "https://www.amazon.com/dp/B0HKW5NCYP", affiliateUrl: 'grobe200a-20' },
  { id: "at-a-glance-2027", category: "Planners", name: "AT-A-GLANCE 2027 Monthly Wall Calendar", store: 'Amazon', url: "https://www.amazon.com/dp/B0017YQLBA", affiliateUrl: 'grobe200a-20' },
  { id: "clever-fox-daily", category: "Planners", name: "Clever Fox Undated Daily Planner, Black", store: 'Amazon', url: "https://www.amazon.com/dp/B07DDL3KTL", affiliateUrl: 'grobe200a-20' },
  { id: "clever-fox-habits", category: "Planners", name: "Clever Fox 24-Month Habit Tracker Calendar", store: 'Amazon', url: "https://www.amazon.com/dp/B088WXQ6JD", affiliateUrl: 'grobe200a-20' },
  { id: "magnetic-planner-whiteboard", category: "Planners", name: "Magnetic Refrigerator Dry Erase Planner, 3 Pack", store: 'Amazon', url: "https://www.amazon.com/dp/B0D89SG4Z8", affiliateUrl: 'grobe200a-20' },
  // Notebooks
  { id: "paperage-lined", category: "Notebooks", name: "PAPERAGE Hardcover Lined Journal Notebook", store: 'Amazon', url: "https://www.amazon.com/dp/B07L4JCG7T", affiliateUrl: 'grobe200a-20' },
  { id: "five-star-5-subject", category: "Notebooks", name: "Five Star 5-Subject Spiral Notebook, College Ruled", store: 'Amazon', url: "https://www.amazon.com/dp/B003O2RXUQ", affiliateUrl: 'grobe200a-20' },
  { id: "amazon-composition", category: "Notebooks", name: "Amazon Basics Composition Notebooks, Wide Ruled, 4 Pack", store: 'Amazon', url: "https://www.amazon.com/dp/B0DZNZQYYX", affiliateUrl: 'grobe200a-20' },
  { id: "todo-spiral-notepad", category: "Notebooks", name: "Spiral To Do List Notepad and Daily Planner", store: 'Amazon', url: "https://www.amazon.com/dp/B0BS2J4VKY", affiliateUrl: 'grobe200a-20' },
  // Desk organizers
  { id: "marbrasse-desk-organizer", category: "Desk organizers", name: "Marbrasse Mesh Desk Organizer with Drawer", store: 'Amazon', url: "https://www.amazon.com/dp/B0C6QMPX37", affiliateUrl: 'grobe200a-20' },
  { id: "ysagi-desk-pad", category: "Desk organizers", name: "YSAGi Leather Desk Pad Protector", store: 'Amazon', url: "https://www.amazon.com/dp/B0BMTSL48B", affiliateUrl: 'grobe200a-20' },
  { id: "amazon-expanding-file", category: "Desk organizers", name: "Amazon Basics Expanding Accordion File Organizer", store: 'Amazon', url: "https://www.amazon.com/dp/B01B25NN64", affiliateUrl: 'grobe200a-20' },
  { id: "drawer-organizer-tray", category: "Desk organizers", name: "Simple Houseware Adjustable Drawer Organizer Tray", store: 'Amazon', url: "https://www.amazon.com/dp/B08PDSFLWT", affiliateUrl: 'grobe200a-20' },
  { id: "amazon-file-folders", category: "Desk organizers", name: "Amazon Basics File Folders, Letter Size", store: 'Amazon', url: "https://www.amazon.com/dp/B01LYHE49W", affiliateUrl: 'grobe200a-20' },
  // Pens & note-taking supplies
  { id: "pilot-g2", category: "Pens & note-taking supplies", name: "Pilot G2 Gel Pens, Fine Point, Black, 12 Pack", store: 'Amazon', url: "https://www.amazon.com/dp/B001GAOTSW", affiliateUrl: 'grobe200a-20' },
  { id: "sharpie-s-gel", category: "Pens & note-taking supplies", name: "Sharpie S-Gel Pens, Medium Point, Black, 4 Count", store: 'Amazon', url: "https://www.amazon.com/dp/B082PMRSBK", affiliateUrl: 'grobe200a-20' },
  { id: "postit-sticky-notes", category: "Pens & note-taking supplies", name: "Post-it Super Sticky Notes, 3 x 3 in, 6 Pads", store: 'Amazon', url: "https://www.amazon.com/dp/B0013N2QU0", affiliateUrl: 'grobe200a-20' },
  { id: "pastel-highlighters", category: "Pens & note-taking supplies", name: "Mr. Pen Candy Color No-Bleed Highlighters, 8 Pack", store: 'Amazon', url: "https://www.amazon.com/dp/B0BG53HYHW", affiliateUrl: 'grobe200a-20' },
  // Focus essentials
  { id: "airlonv-desk-lamp", category: "Focus essentials", name: "Airlonv Clamp-On LED Desk Lamp", store: 'Amazon', url: "https://www.amazon.com/dp/B0C4JTPPYY", affiliateUrl: 'grobe200a-20' },
  { id: "visual-countdown-timer", category: "Focus essentials", name: "60 Minute Silent Visual Countdown Timer", store: 'Amazon', url: "https://www.amazon.com/dp/B0FM6YDTY3", affiliateUrl: 'grobe200a-20' },
];

export const SHOP_CATEGORIES = ['Planners', 'Notebooks', 'Desk organizers', 'Pens & note-taking supplies', 'Focus essentials', 'Productivity books'];

export const shopLink = (item) => {
  const tag = (item.affiliateUrl || '').trim();
  if (!tag) return item.url;
  const u = new URL(item.url);
  u.searchParams.set('tag', tag);
  return u.toString();
};
export const shopHasAffiliateLinks = () => SHOP_ITEMS.some((i) => (i.affiliateUrl || '').trim().length > 0);
