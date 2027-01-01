// Optional free-form ticket project. A ticket may have no project at all.
// Links can be any https repo, doc, or App Store URL. GitHub is not required.
const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);

const LINK_KINDS = new Set(['repo', 'doc', 'app_store', 'link']);

function inferKind(url) {
  const value = String(url || '').toLowerCase();
  if (value.includes('apps.apple.com') || value.includes('itunes.apple.com')) return 'app_store';
  if (/github\.com|gitlab\.com|bitbucket\.org|codeberg\.org/.test(value) || /\/(pull|merge_requests|pull-requests)\//.test(value)) return 'repo';
  if (/docs\.|notion\.|readme|wiki/.test(value)) return 'doc';
  return 'link';
}

function normalizeLink(row) {
  const raw = typeof row === 'string' ? { url: row } : (row || {});
  const url = clip(raw.url, 500);
  if (!url) return null;
  let parsed;
  try { parsed = new URL(url); } catch (e) {
    throw err(400, 'BAD_REQUEST', 'Project links must be absolute https URLs');
  }
  if (parsed.protocol !== 'https:') throw err(400, 'BAD_REQUEST', 'Project links must be https');
  const kind = LINK_KINDS.has(raw.kind) ? raw.kind : inferKind(url);
  return { kind, url: parsed.toString() };
}

function normalizeProjectFields(fields = {}) {
  const project = clip(fields.project || fields.projectName || '', 80);
  const rawLinks = Array.isArray(fields.projectLinks) ? fields.projectLinks
    : (fields.projectLink ? [fields.projectLink] : []);
  const projectLinks = rawLinks.map(normalizeLink).filter(Boolean).slice(0, 5);
  let repo = clip(fields.repo, 240);
  if (!repo && projectLinks.length) {
    const repoLink = projectLinks.find((row) => row.kind === 'repo');
    if (repoLink) repo = repoLink.url;
  }
  return { project, projectLinks, repo };
}

function ticketMatchesProject(ticket, query) {
  const want = clip(query, 80).toLowerCase();
  if (!want) return true;
  if (String(ticket.project || '').toLowerCase() === want) return true;
  if (String(ticket.repo || '').toLowerCase().includes(want)) return true;
  return (ticket.projectLinks || []).some((row) => String(row.url || '').toLowerCase().includes(want));
}

module.exports = { normalizeProjectFields, ticketMatchesProject, normalizeLink };
