// Owner-only Home boss view. Members and bots never receive this payload.
const P = require('./paths');
const { loadHuman, canAccessTicket, isPersonalTicket } = require('./access');
const { listActivity } = require('./activity');
let attachments = null;
try { attachments = require('./attachments'); } catch (e) { attachments = null; }

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

async function ownerHome(db, { workspaceId, uid }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (!member || member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can read the Team Home view');

  const [members, tickets, bots, prs] = await Promise.all([
    db.collection(P.members(workspaceId)).get(),
    db.collection(P.tickets(workspaceId)).get(),
    db.collection(P.botStatusCol(workspaceId)).get(),
    db.collection(P.prs(workspaceId)).get(),
  ]);

  const memberRows = members.docs.map((d) => ({ id: d.id, ...d.data() }));
  const ticketRows = tickets.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((t) => !isPersonalTicket(t) && canAccessTicket({ type: 'human', id: uid }, t));
  const ticketById = Object.fromEntries(ticketRows.map((t) => [t.id, t]));
  const statusById = Object.fromEntries(bots.docs.map((d) => [d.id, d.data()]));

  const botCards = memberRows.filter((m) => m.type === 'bot').map((bot) => {
    const status = statusById[bot.id] || {};
    const ticketId = status.activeTicketId && status.activeTicketId !== 'personal' ? status.activeTicketId : (status.activeReviewTicketId || null);
    const ticket = ticketId ? ticketById[ticketId] : null;
    return {
      id: bot.id,
      name: bot.verifiedName || bot.displayName || bot.id,
      avatarShape: bot.avatarShape || null,
      avatarColor: bot.avatarColor || null,
      state: status.paused ? 'paused' : (status.state || 'idle'),
      ticket: ticket ? { id: ticket.id, key: ticket.key, title: ticket.title, status: ticket.status } : null,
    };
  });

  const reviews = [];
  const screenshots = [];
  for (const ticket of ticketRows) {
    if (ticket.status === 'in_review' || ticket.testResults || ticket.reviewerBotId) {
      reviews.push({
        ticketId: ticket.id,
        key: ticket.key,
        title: ticket.title,
        status: ticket.status,
        reviewerBotId: ticket.reviewerBotId || null,
        authorBotId: ticket.authorBotId || ticket.assigneeBotId || null,
        testResults: ticket.testResults || null,
        reviewRound: ticket.reviewRound || 0,
      });
    }
    const listed = attachments && attachments.listScreenshots
      ? await attachments.listScreenshots(db, { workspaceId, ticketId: ticket.id, caller: { type: 'human', id: uid } })
      : { attachments: [] };
    (listed.attachments || []).slice(0, 3).forEach((file) => {
      screenshots.push({
        ticketId: ticket.id,
        key: ticket.key,
        attachmentId: file.attachmentId,
        name: file.name || file.attachmentId,
        contentType: file.contentType || 'image/png',
      });
    });
  }

  const prRows = prs.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((pr) => !pr.ticketId || ticketById[pr.ticketId])
    .map((pr) => ({
      id: pr.id,
      ticketId: pr.ticketId || null,
      key: pr.ticketId && ticketById[pr.ticketId] ? ticketById[pr.ticketId].key : null,
      repo: pr.repo || '',
      number: pr.number || null,
      url: pr.url || null,
      reviewStatus: pr.reviewStatus || '',
      risky: !!pr.risky,
    }));

  const activity = await listActivity(db, { workspaceId, uid, limit: 20 });

  const ws = await db.doc(P.workspace(workspaceId)).get();
  return {
    paused: !!(ws.exists && ws.data().paused),
    bots: botCards,
    reviews: reviews.slice(0, 12),
    screenshots: screenshots.slice(0, 8),
    prs: prRows.slice(0, 8),
    activity: activity.events,
    members: memberRows.map((m) => ({
      id: m.id, type: m.type, displayName: m.displayName, verifiedName: m.verifiedName,
      avatarShape: m.avatarShape || null, avatarColor: m.avatarColor || null,
    })),
  };
}

module.exports = { ownerHome };
