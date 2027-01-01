// Dalton's personal to-dos live in the Team ticket collection with the personal label.
// They stay off the bot board. Accepted imports go to backlog with no auto-schedule.
const P = require('./paths');
const model = require('./model');
const { writeAudit } = require('./audit');
const { loadHuman, requireWrite, canAccessTicket, isPersonalTicket } = require('./access');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);

function bucketOf(ticket, today) {
  if (!ticket.dueDate) return 'backlog';
  if (ticket.dueDate === today) return 'today';
  if (ticket.dueDate > today) return 'upcoming';
  return 'today';
}

function extractTasksFromText(text) {
  return String(text || '')
    .split(/\n|•|;/)
    .map((line) => line.replace(/^[-*\d.)\s]+/, '').trim())
    .filter((line) => line.length >= 3 && line.length <= 140)
    .slice(0, 30)
    .map((title) => ({ title, goal: title, dueDate: null }));
}

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function photoImportEnabled(env = process.env) {
  if (env.TEAM_PHOTO_IMPORT === '0') return false;
  return !!(env.OPENAI_API_KEY || env.GEMINI_API_KEY);
}

function parseExtractedJson(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return extractTasksFromText(text);
  try {
    const rows = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(rows)) return extractTasksFromText(text);
    return rows.map((row) => {
      const title = clip(typeof row === 'string' ? row : (row && (row.title || row.task)), 140);
      return title ? { title, goal: title, dueDate: null } : null;
    }).filter(Boolean).slice(0, 30);
  } catch (e) {
    return extractTasksFromText(text);
  }
}

async function extractTasksFromImage({ imageBase64, mimeType, env = process.env, fetchImpl = fetch }) {
  if (!photoImportEnabled(env)) {
    throw err(409, 'PHOTO_IMPORT_UNAVAILABLE', 'Photo import needs OPENAI_API_KEY or GEMINI_API_KEY. Paste the notes as text instead.');
  }
  if (!PHOTO_TYPES.has(mimeType)) throw err(400, 'BAD_REQUEST', 'Photo type must be jpeg, png, webp, or gif');
  const mime = mimeType;
  const raw = String(imageBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!raw || raw.length > 2_000_000) throw err(400, 'BAD_REQUEST', 'Photo is missing or too large');
  const prompt = 'Extract to-do tasks from this photo or screenshot of notes. Return only a JSON array of objects with a title field. No dates.';
  if (env.OPENAI_API_KEY) {
    const r = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0,
        max_tokens: 800,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mime};base64,${raw}` } },
          ],
        }],
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw err(502, 'PHOTO_IMPORT_FAILED', 'Could not read that photo');
    return parseExtractedJson(data.choices?.[0]?.message?.content || '');
  }
  const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL || 'gemini-2.5-flash')}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: raw } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 800 },
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw err(502, 'PHOTO_IMPORT_FAILED', 'Could not read that photo');
  const content = ((data.candidates || [])[0] && data.candidates[0].content && data.candidates[0].content.parts || []).map((p) => p.text || '').join('');
  return parseExtractedJson(content);
}

function ownsPersonal(ticket, uid) {
  return ticket.reporterId === uid || ticket.assigneeHumanUid === uid;
}

function isPersonal(ticket) {
  return isPersonalTicket(ticket);
}

function assertHumanTicketAccess(ticket, uid) {
  if (!canAccessTicket({ type: 'human', id: uid }, ticket)) {
    throw err(404, 'NOT_FOUND', 'Ticket not found');
  }
}

function assertPersonalLabelChange(ticket, uid, nextLabels) {
  if (!Array.isArray(nextLabels)) throw err(400, 'BAD_REQUEST', 'labels must be an array');
  const wasPersonal = isPersonal(ticket);
  const nowPersonal = nextLabels.includes('personal');
  if (wasPersonal === nowPersonal) return nextLabels;
  const allowed = wasPersonal
    ? canAccessTicket({ type: 'human', id: uid }, ticket)
    : ticket.reporterId === uid;
  if (!allowed) throw err(404, 'NOT_FOUND', 'Ticket not found');
  return nextLabels;
}

async function listPersonal(db, { workspaceId, uid, today }) {
  await loadHuman(db, workspaceId, uid);
  const snap = await db.collection(P.tickets(workspaceId)).get();
  const day = today || new Date().toISOString().slice(0, 10);
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => isPersonalTicket(t) && canAccessTicket({ type: 'human', id: uid }, t));
  return {
    today: items.filter((t) => bucketOf(t, day) === 'today').sort((a, b) => ((b.mustDo || b.important) ? 1 : 0) - ((a.mustDo || a.important) ? 1 : 0) || (a.rank || 0) - (b.rank || 0)),
    upcoming: items.filter((t) => bucketOf(t, day) === 'upcoming'),
    backlog: items.filter((t) => bucketOf(t, day) === 'backlog'),
  };
}

async function createPersonal(db, { workspaceId, uid, name, fields, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const ticketId = `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const ticket = await model.createTicket(db, {
    workspaceId, ticketId, projectId: 'cn', nowMs,
    fields: {
      title: clip(fields.title, 140), goal: fields.goal || fields.title, kind: 'noncode',
      labels: ['personal'], status: 'backlog', dueDate: fields.dueDate || null,
      assigneeHumanUid: fields.assignee === 'crabby' ? null : uid,
      assigneeBotId: fields.assignee === 'crabby' ? 'bot_crabby' : null,
      reporterId: uid, repo: '', important: !!fields.important, mustDo: !!fields.mustDo || !!fields.important,
    },
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'personal.create', ticketId, nowMs });
  if (ticket.mustDo || ticket.important) {
    const taskLock = require('./taskLock');
    await taskLock.noteLockStateChanged(db, uid, nowMs);
  }
  return { ticketId, ticket };
}

async function importDraft(db, { workspaceId, uid, text, imageBase64, mimeType, nowMs = Date.now(), env = process.env, fetchImpl = fetch }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const fromPhoto = !!imageBase64;
  const extracted = fromPhoto
    ? await extractTasksFromImage({ imageBase64, mimeType, env, fetchImpl })
    : extractTasksFromText(text);
  const id = `imp_${nowMs}`;
  await db.doc(`${P.workspace(workspaceId)}/imports/${id}`).set({
    id, uid, text: clip(fromPhoto ? (text || 'Photo import') : text, 8000), extracted,
    source: fromPhoto ? 'photo' : 'text', status: 'review', createdAt: new Date(nowMs),
  });
  return { importId: id, extracted, source: fromPhoto ? 'photo' : 'text', photoImport: photoImportEnabled(env) };
}

async function acceptImport(db, { workspaceId, uid, name, importId, accepted, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const ref = db.doc(`${P.workspace(workspaceId)}/imports/${importId}`);
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Import not found');
  if (snap.data().uid !== uid) throw err(403, 'FORBIDDEN', 'Only the person who imported these notes can accept them');
  const picks = Array.isArray(accepted) ? accepted : snap.data().extracted;
  const created = [];
  for (const item of picks) {
    created.push(await createPersonal(db, {
      workspaceId, uid, name, nowMs,
      fields: { title: item.title, goal: item.goal || item.title, dueDate: null, assignee: item.assignee || 'me', mustDo: !!item.mustDo, important: !!item.important },
    }));
  }
  await ref.set({ status: 'accepted', acceptedCount: created.length, updatedAt: new Date(nowMs) }, { merge: true });
  return { created: created.map((c) => c.ticketId), bucket: 'backlog' };
}

module.exports = {
  bucketOf, extractTasksFromText, extractTasksFromImage, parseExtractedJson, photoImportEnabled,
  listPersonal, createPersonal, importDraft, acceptImport,
  ownsPersonal, isPersonal, assertHumanTicketAccess, assertPersonalLabelChange,
};
