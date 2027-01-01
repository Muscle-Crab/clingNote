// Owner-granted bot scopes. A key can never exceed the bot's ceiling, and the
// ceiling is re-read on every request so a reduction takes effect immediately.
const ALL_SCOPES = [
  'workspace:read', 'tickets:read', 'tickets:write', 'tickets:claim',
  'prs:read', 'prs:write', 'reviews:write', 'messages:read', 'messages:write',
  'attachments:write', 'events:read',
];

const ROLE_SCOPES = {
  worker: ['workspace:read', 'tickets:read', 'tickets:write', 'tickets:claim', 'prs:read', 'prs:write', 'messages:read', 'messages:write', 'attachments:write', 'events:read'],
  reviewer: ['workspace:read', 'tickets:read', 'prs:read', 'reviews:write', 'messages:read', 'messages:write', 'events:read'],
  viewer: ['workspace:read', 'tickets:read', 'prs:read', 'messages:read', 'events:read'],
};

const unique = (list) => [...new Set(list)];

const SCOPE_PRESETS = {
  work: [...ROLE_SCOPES.worker],
  review: [...ROLE_SCOPES.reviewer],
  'work+review': unique([...ROLE_SCOPES.worker, ...ROLE_SCOPES.reviewer]),
  viewer: [...ROLE_SCOPES.viewer],
};

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

function sanitizeScopes(scopes) {
  if (!Array.isArray(scopes)) throw err(400, 'BAD_REQUEST', 'scopes must be an array');
  const next = unique(scopes.map((s) => String(s || '').trim()).filter(Boolean));
  if (!next.length) throw err(400, 'BAD_REQUEST', 'At least one scope is required');
  const unknown = next.filter((s) => !ALL_SCOPES.includes(s));
  if (unknown.length) throw err(400, 'BAD_REQUEST', `Unknown scope ${unknown[0]}`);
  return next;
}

function scopesForPreset(preset) {
  const key = String(preset || '').trim();
  if (!SCOPE_PRESETS[key]) throw err(400, 'BAD_REQUEST', 'preset must be work, review, work+review, or viewer');
  return [...SCOPE_PRESETS[key]];
}

function ceilingOf(bot) {
  if (bot && Array.isArray(bot.scopesCeiling) && bot.scopesCeiling.length) return bot.scopesCeiling;
  return ROLE_SCOPES[(bot && bot.role) || 'viewer'] || ROLE_SCOPES.viewer;
}

function allowedScopes(bot, keyScopes) {
  const ceiling = ceilingOf(bot);
  const granted = (keyScopes && keyScopes.length) ? keyScopes : ceiling;
  return granted.filter((s) => ceiling.includes(s));
}

function roleForScopes(scopes) {
  const set = new Set(scopes || []);
  if (set.has('tickets:claim') || set.has('tickets:write')) return 'worker';
  if (set.has('reviews:write')) return 'reviewer';
  return 'viewer';
}

function presetOf(bot) {
  const ceiling = ceilingOf(bot);
  const same = (preset) => ceiling.length === SCOPE_PRESETS[preset].length && SCOPE_PRESETS[preset].every((s) => ceiling.includes(s));
  if (same('work+review')) return 'work+review';
  if (same('work')) return 'work';
  if (same('review')) return 'review';
  if (same('viewer')) return 'viewer';
  return 'custom';
}

module.exports = {
  ALL_SCOPES, ROLE_SCOPES, SCOPE_PRESETS, sanitizeScopes, scopesForPreset,
  ceilingOf, allowedScopes, roleForScopes, presetOf,
};
