// Bot blob avatars: shape + color stored on the bot member record.
const SHAPES = [
  'circle', 'cloud', 'rounded-square', 'star', 'flower', 'heart', 'drop',
  'pill', 'triangle', 'pentagon', 'splat', 'hexagon', 'snowflake',
];
const COLORS = ['white', 'brown', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'];

const NAMED_DEFAULTS = {
  nori: { avatarShape: 'circle', avatarColor: 'blue' },
  ad: { avatarShape: 'cloud', avatarColor: 'orange' },
  ian: { avatarShape: 'rounded-square', avatarColor: 'green' },
  crabby: { avatarShape: 'star', avatarColor: 'red' },
};

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

const keyName = (name) => String(name || '').trim().toLowerCase();

function namedDefault(displayName) {
  return NAMED_DEFAULTS[keyName(displayName)] || null;
}

function isShape(value) { return SHAPES.includes(value); }
function isColor(value) { return COLORS.includes(value); }

function usedLooks(members) {
  const shapes = new Set();
  const colors = new Set();
  for (const m of members || []) {
    if (!m || m.type !== 'bot') continue;
    if (isShape(m.avatarShape)) shapes.add(m.avatarShape);
    if (isColor(m.avatarColor)) colors.add(m.avatarColor);
  }
  return { shapes, colors };
}

function nextUnused(list, used, fallback) {
  return list.find((item) => !used.has(item)) || fallback;
}

function lookForNewBot(displayName, members) {
  const named = namedDefault(displayName);
  const { shapes, colors } = usedLooks(members);
  if (named && !shapes.has(named.avatarShape) && !colors.has(named.avatarColor)) return { ...named };
  if (named) {
    return {
      avatarShape: shapes.has(named.avatarShape) ? nextUnused(SHAPES, shapes, named.avatarShape) : named.avatarShape,
      avatarColor: colors.has(named.avatarColor) ? nextUnused(COLORS.filter((c) => c !== 'gray'), colors, named.avatarColor) : named.avatarColor,
    };
  }
  return {
    avatarShape: nextUnused(SHAPES, shapes, 'circle'),
    avatarColor: nextUnused(COLORS.filter((c) => c !== 'gray'), colors, 'gray'),
  };
}

function resolveLook(member) {
  if (!member || member.type !== 'bot') return null;
  const named = namedDefault(member.verifiedName || member.displayName);
  return {
    avatarShape: isShape(member.avatarShape) ? member.avatarShape : (named ? named.avatarShape : 'circle'),
    avatarColor: isColor(member.avatarColor) ? member.avatarColor : (named ? named.avatarColor : 'gray'),
  };
}

function assertLook({ avatarShape, avatarColor }) {
  if (avatarShape != null && !isShape(avatarShape)) throw err(400, 'BAD_REQUEST', 'Unknown bot shape');
  if (avatarColor != null && !isColor(avatarColor)) throw err(400, 'BAD_REQUEST', 'Unknown bot color');
}

module.exports = {
  SHAPES, COLORS, NAMED_DEFAULTS, namedDefault, lookForNewBot, resolveLook, assertLook, isShape, isColor,
};
