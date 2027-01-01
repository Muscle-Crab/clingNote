// Durable per-bot inbox. Events are stored before a wake-up is sent.
// Bot events stay out of the owner notification outbox.
const P = require('./paths');
const { writeAudit } = require('./audit');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

const inboxCol = (workspaceId, botId) => `${P.workspace(workspaceId)}/botInbox/${botId}/events`;
const inboxEvent = (workspaceId, botId, eventId) => `${inboxCol(workspaceId, botId)}/${eventId}`;

async function enqueue(db, { workspaceId, botId, eventId, type, ticketId = null, title, body, payload = {}, nowMs = Date.now() }) {
  if (!workspaceId || !botId || !eventId || !type) return null;
  const ref = db.doc(inboxEvent(workspaceId, botId, eventId));
  const existing = await ref.get();
  if (existing.exists) return { eventId, ...existing.data(), duplicate: true };
  const record = {
    eventId, workspaceId, botId, type, ticketId,
    title: String(title || type).slice(0, 160),
    body: String(body || '').slice(0, 400),
    payload, status: 'unread',
    createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
  };
  await ref.set(record);
  try {
    await require('./usage').hitLimit(db, { workspaceId, botId, kind: 'wake', nowMs });
  } catch (e) {
    if (e.code === 'RATE_LIMIT') return record;
  }
  try {
    const wake = require('./wake');
    await wake.notifyInbox(db, { workspaceId, botId, event: record, nowMs });
  } catch (e) { /* wake stays best-effort after the inbox write */ }
  return record;
}

async function listInbox(db, { workspaceId, botId, status = null }) {
  const snap = await db.collection(inboxCol(workspaceId, botId)).get();
  let events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (status) events = events.filter((row) => row.status === status);
  events.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  return { events };
}

async function ackEvent(db, { workspaceId, botId, eventId, nowMs = Date.now() }) {
  if (!eventId) throw err(400, 'BAD_REQUEST', 'eventId required');
  const ref = db.doc(inboxEvent(workspaceId, botId, eventId));
  const snap = await ref.get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Inbox event not found');
  await ref.set({ status: 'acked', ackedAt: new Date(nowMs), updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'bot', actorId: botId, action: 'inbox.ack',
    ticketId: snap.data().ticketId || null, detail: { eventId }, nowMs,
  });
  return { ok: true, eventId, status: 'acked' };
}

module.exports = { enqueue, listInbox, ackEvent, inboxCol, inboxEvent };
