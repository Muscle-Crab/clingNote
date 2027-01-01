// Transactional outbox records for Team notifications.
// Start and finish alerts send immediately. Other non-urgent events wait for the daily digest.
// Heartbeats never notify.
const P = require('./paths');

const URGENT_TYPES = new Set([
  'needs.owner', 'merge.risky', 'urgent.unclaimed', 'urgent.interrupted',
  'security', 'member.removed', 'pool.paused', 'ticket.next_up_busy',
]);
const ALERT_TYPES = new Set(['ticket.started', 'ticket.completed', 'review.requested', 'review.result', 'bot.wake']);

const digestDateFor = (nowMs, timeZone = 'America/New_York') => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
  } catch (e) {
    return new Date(nowMs).toISOString().slice(0, 10);
  }
};

const localHourFor = (nowMs, timeZone = 'America/New_York') => {
  try {
    const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(nowMs));
    return Number(hour);
  } catch (e) {
    return new Date(nowMs).getUTCHours();
  }
};

const channelFor = (type, notificationSettings = {}) => {
  if (URGENT_TYPES.has(type)) return 'urgent';
  if (ALERT_TYPES.has(type)) return 'alert';
  if (notificationSettings.mode === 'immediate') return 'urgent';
  return 'digest';
};

function outboxRecord({ eventId, workspaceId, type, recipientUid, recipientBotId = null, ticketId = null, botId = null, title, body, payload = {}, nowMs, notificationSettings }) {
  const channel = recipientBotId ? 'inbox' : channelFor(type, notificationSettings);
  const digestDate = channel === 'digest' ? digestDateFor(nowMs, notificationSettings && notificationSettings.timeZone) : null;
  return {
    eventId, workspaceId, channel, type, recipientUid: recipientUid || null, recipientBotId,
    ticketId, botId, title, body, payload,
    status: channel === 'digest' ? 'held_for_digest' : 'pending',
    digestDate, createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
  };
}

function writeOutbox(tx, db, record) {
  tx.set(db.doc(P.outbox(record.eventId)), record);
  if (record.channel === 'digest' && record.recipientUid) {
    const id = `${record.workspaceId}_${record.recipientUid}_${record.digestDate}`;
    tx.set(db.doc(P.digest(id)), {
      workspaceId: record.workspaceId, recipientUid: record.recipientUid, digestDate: record.digestDate,
      status: 'open', updatedAt: record.updatedAt, createdAt: record.createdAt,
    }, { merge: true });
  }
}

function startEventId(workspaceId, ticketId, attempt) {
  return `${workspaceId}_${ticketId}_start_${attempt}`;
}
function expireEventId(workspaceId, ticketId, attempt) {
  return `${workspaceId}_${ticketId}_expire_${attempt}`;
}
function completeEventId(workspaceId, ticketId, attempt) {
  return `${workspaceId}_${ticketId}_complete_${attempt}`;
}

module.exports = {
  URGENT_TYPES, ALERT_TYPES, digestDateFor, localHourFor, channelFor, outboxRecord, writeOutbox,
  startEventId, expireEventId, completeEventId,
};
