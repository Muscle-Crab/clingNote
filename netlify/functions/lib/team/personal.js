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
    today: items.filter((t) => bucketOf(t, day) === 'today'),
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
      reporterId: uid, repo: '',
    },
  });
  await writeAudit(db, { workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName, action: 'personal.create', ticketId, nowMs });
  return { ticketId, ticket };
}

async function importDraft(db, { workspaceId, uid, text, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  const extracted = extractTasksFromText(text);
  const id = `imp_${nowMs}`;
  await db.doc(`${P.workspace(workspaceId)}/imports/${id}`).set({
    id, uid, text: clip(text, 8000), extracted, status: 'review', createdAt: new Date(nowMs),
  });
  return { importId: id, extracted };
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
      fields: { title: item.title, goal: item.goal || item.title, dueDate: null, assignee: item.assignee || 'me' },
    }));
  }
  await ref.set({ status: 'accepted', acceptedCount: created.length, updatedAt: new Date(nowMs) }, { merge: true });
  return { created: created.map((c) => c.ticketId), bucket: 'backlog' };
}

module.exports = {
  bucketOf, extractTasksFromText, listPersonal, createPersonal, importDraft, acceptImport,
  ownsPersonal, isPersonal, assertHumanTicketAccess, assertPersonalLabelChange,
};
