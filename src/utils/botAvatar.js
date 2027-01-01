// Soft blob avatars for Team bots. Shapes and colors match the owner palette.
export const AVATAR_SHAPES = [
  'circle', 'cloud', 'rounded-square', 'star', 'flower', 'heart', 'drop',
  'pill', 'triangle', 'pentagon', 'splat', 'hexagon', 'snowflake',
];

export const AVATAR_COLORS = [
  { id: 'white', fill: '#F4F6FA', ink: '#1B2437' },
  { id: 'brown', fill: '#8B5E3C', ink: '#FFF8F1' },
  { id: 'red', fill: '#E23B4A', ink: '#FFF7F7' },
  { id: 'orange', fill: '#F08A24', ink: '#1B2437' },
  { id: 'amber', fill: '#E0A100', ink: '#1B2437' },
  { id: 'green', fill: '#2FBF71', ink: '#062214' },
  { id: 'teal', fill: '#2BB8B0', ink: '#062422' },
  { id: 'blue', fill: '#3B82F6', ink: '#F5F9FF' },
  { id: 'purple', fill: '#8B6CF0', ink: '#F8F5FF' },
  { id: 'pink', fill: '#E85AAD', ink: '#2A1020' },
  { id: 'gray', fill: '#8B93A7', ink: '#F7F8FB' },
];

export const BOT_AVATAR_DEFAULTS = {
  bot_nori: { avatarShape: 'circle', avatarColor: 'blue' },
  bot_ad: { avatarShape: 'cloud', avatarColor: 'orange' },
  bot_ian: { avatarShape: 'rounded-square', avatarColor: 'green' },
  bot_crabby: { avatarShape: 'star', avatarColor: 'red' },
};

export const colorById = (id) => AVATAR_COLORS.find((c) => c.id === id) || AVATAR_COLORS.find((c) => c.id === 'gray');
export const validShape = (shape) => AVATAR_SHAPES.includes(shape) ? shape : 'circle';
export const validColor = (color) => AVATAR_COLORS.some((c) => c.id === color) ? color : 'gray';

export function nextAvatar(used = []) {
  const shapes = new Set(used.map((u) => u && u.avatarShape).filter(Boolean));
  const colors = new Set(used.map((u) => u && u.avatarColor).filter(Boolean));
  const avatarShape = AVATAR_SHAPES.find((s) => !shapes.has(s)) || AVATAR_SHAPES[used.length % AVATAR_SHAPES.length];
  const avatarColor = (AVATAR_COLORS.find((c) => c.id !== 'gray' && !colors.has(c.id)) || AVATAR_COLORS[used.length % AVATAR_COLORS.length]).id;
  return { avatarShape, avatarColor };
}

export function avatarFor(member = {}, used = []) {
  const named = BOT_AVATAR_DEFAULTS[member.id || member.botId];
  if (member.avatarShape && member.avatarColor) {
    return { avatarShape: validShape(member.avatarShape), avatarColor: validColor(member.avatarColor) };
  }
  if (named) return { ...named };
  return nextAvatar(used);
}
