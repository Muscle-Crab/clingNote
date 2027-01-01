// Owner-only Team activity. Personal tickets and DMs never appear here.
const P = require('./paths');
const { loadHuman, canAccessTicket, isPersonalTicket } = require('./access');
const { toMs } = require('./tokens');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

async function listActivity(db, { workspaceId, uid, ticketId = null, limit = 50 }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (!member || member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can read Team activity');
  const snap = await db.collection(P.auditCol(workspaceId)).get();
  const tickets = await db.collection(P.tickets(workspaceId)).get();
  const ticketById = Object.fromEntries(tickets.docs.map((d) => [d.id, d.data()]));
  const cap = Math.min(100, Math.max(1, Number(limit) || 50));
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((row) => {
      const channelId = row.detail && row.detail.channelId;
      if (channelId && String(channelId).startsWith('dm_')) return false;
      if (ticketId && row.ticketId !== ticketId) return false;
      if (!row.ticketId) return true;
      const ticket = ticketById[row.ticketId];
      if (!ticket || isPersonalTicket(ticket)) return false;
      return canAccessTicket({ type: 'human', id: uid }, ticket);
    })
    .sort((a, b) => (toMs(a.createdAt) || 0) - (toMs(b.createdAt) || 0))
    .slice(-cap);
  return { events: rows };
}

module.exports = { listActivity };
