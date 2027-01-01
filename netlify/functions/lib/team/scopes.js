// High-level bot scopes. work + review is the default. Fine-grained checks still
// run on every REST and MCP call, and a bot never exceeds its owner's grant.
const WORK_SCOPES = [
  'workspace:read', 'tickets:read', 'tickets:write', 'tickets:claim',
  'prs:read', 'prs:write', 'messages:read', 'messages:write', 'attachments:write', 'events:read',
];
const REVIEW_SCOPES = [
  'workspace:read', 'tickets:read', 'prs:read', 'reviews:write',
  'messages:read', 'messages:write', 'events:read',
];
const DEFAULT_BOT_SCOPES = ['work', 'review'];

const expandScopes = (scopes) => {
  const input = Array.isArray(scopes) ? scopes : [];
  const out = new Set();
  input.forEach((scope) => {
    if (scope === 'work') WORK_SCOPES.forEach((s) => out.add(s));
    else if (scope === 'review') REVIEW_SCOPES.forEach((s) => out.add(s));
    else if (scope) out.add(scope);
  });
  return [...out];
};

const normalizeBotScopes = (scopes) => {
  const raw = Array.isArray(scopes) && scopes.length ? scopes : DEFAULT_BOT_SCOPES;
  const allowed = new Set(['work', 'review', ...WORK_SCOPES, ...REVIEW_SCOPES]);
  const next = [...new Set(raw.filter((s) => allowed.has(s)))];
  return next.length ? next : [...DEFAULT_BOT_SCOPES];
};

const ceilingForBot = (bot) => {
  if (bot && Array.isArray(bot.scopesCeiling) && bot.scopesCeiling.length) return expandScopes(bot.scopesCeiling);
  if (bot && Array.isArray(bot.scopes) && bot.scopes.length) return expandScopes(bot.scopes);
  return expandScopes(DEFAULT_BOT_SCOPES);
};

module.exports = {
  WORK_SCOPES, REVIEW_SCOPES, DEFAULT_BOT_SCOPES, expandScopes, normalizeBotScopes, ceilingForBot,
};
