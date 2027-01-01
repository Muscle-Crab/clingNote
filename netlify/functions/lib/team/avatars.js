const AVATAR_SHAPES = [
  'circle', 'cloud', 'rounded-square', 'star', 'flower', 'heart', 'drop',
  'pill', 'triangle', 'pentagon', 'splat', 'hexagon', 'snowflake',
];
const AVATAR_COLOR_IDS = ['white', 'brown', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'];
const BOT_AVATAR_DEFAULTS = {
  bot_nori: { avatarShape: 'circle', avatarColor: 'blue' },
  bot_ad: { avatarShape: 'cloud', avatarColor: 'orange' },
  bot_ian: { avatarShape: 'rounded-square', avatarColor: 'green' },
  bot_crabby: { avatarShape: 'star', avatarColor: 'red' },
};

const validShape = (shape) => AVATAR_SHAPES.includes(shape) ? shape : null;
const validColor = (color) => AVATAR_COLOR_IDS.includes(color) ? color : null;

function nextAvatar(used = []) {
  const shapes = new Set(used.map((u) => u && u.avatarShape).filter(Boolean));
  const colors = new Set(used.map((u) => u && u.avatarColor).filter(Boolean));
  const avatarShape = AVATAR_SHAPES.find((s) => !shapes.has(s)) || AVATAR_SHAPES[used.length % AVATAR_SHAPES.length];
  const avatarColor = AVATAR_COLOR_IDS.find((c) => c !== 'gray' && !colors.has(c)) || AVATAR_COLOR_IDS[used.length % AVATAR_COLOR_IDS.length];
  return { avatarShape, avatarColor };
}

function avatarFor(botId, spec = {}, used = []) {
  const shape = validShape(spec.avatarShape);
  const color = validColor(spec.avatarColor);
  if (shape && color) return { avatarShape: shape, avatarColor: color };
  if (BOT_AVATAR_DEFAULTS[botId]) return { ...BOT_AVATAR_DEFAULTS[botId] };
  return nextAvatar(used);
}

module.exports = { AVATAR_SHAPES, AVATAR_COLOR_IDS, BOT_AVATAR_DEFAULTS, validShape, validColor, nextAvatar, avatarFor };
