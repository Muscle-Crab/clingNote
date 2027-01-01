export const SHAPES = [
  'circle', 'cloud', 'rounded-square', 'star', 'flower', 'heart', 'drop',
  'pill', 'triangle', 'pentagon', 'splat', 'hexagon', 'snowflake',
];
export const COLORS = ['white', 'brown', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'];

export const COLOR_HEX = {
  white: '#F4F0E6',
  brown: '#8B5A3C',
  red: '#E25B4C',
  orange: '#F08A3A',
  amber: '#E8B43A',
  green: '#3FA36A',
  teal: '#2A9D8F',
  blue: '#3D7EDB',
  purple: '#8B6AD6',
  pink: '#E07AA8',
  gray: '#8B93A7',
};

export const NAMED_DEFAULTS = {
  nori: { avatarShape: 'circle', avatarColor: 'blue' },
  ad: { avatarShape: 'cloud', avatarColor: 'orange' },
  ian: { avatarShape: 'rounded-square', avatarColor: 'green' },
  crabby: { avatarShape: 'star', avatarColor: 'red' },
};

const keyName = (name) => String(name || '').trim().toLowerCase();

export function lookForMember(member) {
  if (!member) return { kind: 'unassigned', name: 'Unassigned', avatarShape: null, avatarColor: 'gray' };
  if (member.type === 'human') {
    return { kind: 'human', name: member.displayName || member.handle || 'Member', avatarShape: null, avatarColor: 'gray' };
  }
  const named = NAMED_DEFAULTS[keyName(member.verifiedName || member.displayName)];
  return {
    kind: 'bot',
    name: member.verifiedName || member.displayName || 'Bot',
    avatarShape: SHAPES.includes(member.avatarShape) ? member.avatarShape : (named ? named.avatarShape : 'circle'),
    avatarColor: COLORS.includes(member.avatarColor) ? member.avatarColor : (named ? named.avatarColor : 'gray'),
  };
}

export function lookForTicket(ticket, members) {
  if (!ticket) return lookForMember(null);
  if (ticket.assigneeBotId) {
    const bot = (members || []).find((m) => m.id === ticket.assigneeBotId);
    return lookForMember(bot || { type: 'bot', displayName: ticket.assigneeBotId });
  }
  if (ticket.assigneeHumanUid) {
    const human = (members || []).find((m) => m.id === ticket.assigneeHumanUid || m.uid === ticket.assigneeHumanUid);
    return lookForMember(human || { type: 'human', displayName: 'Member' });
  }
  return lookForMember(null);
}

export function eyeFill(color) {
  return color === 'white' || color === 'amber' ? '#2A241C' : '#1B140F';
}
