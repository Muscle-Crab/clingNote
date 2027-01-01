// Deliver Team outbox records only when TEAM_NOTIFY_SEND=1. CI never sends.
// Push uses the existing OneSignal setup. ClingNote has no email service.
const { sendOneSignal, buildPayload } = require('../notify');
const { digestDateFor, localHourFor } = require('./outbox');
const { DEFAULTS } = require('./defaults');

const canSend = (env = process.env) => env.TEAM_NOTIFY_SEND === '1' && env.CI !== 'true' && env.CI !== '1';

const teamAppUrl = (env = process.env) => String(env.TEAM_APP_URL || 'https://clingnote.netlify.app').replace(/\/+$/, '');

async function sendPush({ env, send, uid, title, message }) {
  const payload = buildPayload({
    appId: env.ONESIGNAL_APP_ID, uid, kind: 'self',
    title, message, url: `${teamAppUrl(env)}/team`,
  });
  await send(payload);
}

async function deliverPending(db, { env, send, nowMs }) {
  const snap = await db.collection('botOutbox').where('status', '==', 'pending').limit(20).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const row = doc.data();
    if (!row.recipientUid) continue;
    if (row.type === 'task.unlocked') {
      await send({
        app_id: env.ONESIGNAL_APP_ID, include_aliases: { external_id: [row.recipientUid] },
        target_channel: 'push', content_available: true, data: { type: 'team.task_unlock', ticketId: row.ticketId || null },
      });
    }
    await sendPush({ env, send, uid: row.recipientUid, title: row.title, message: row.body });
    await doc.ref.set({ status: 'sent', updatedAt: new Date(nowMs) }, { merge: true });
    sent += 1;
  }
  return sent;
}

async function deliverDigests(db, { env, send, nowMs }) {
  const snap = await db.collection('botDigests').where('status', '==', 'open').limit(20).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const digest = doc.data();
    if (!digest.recipientUid || !digest.workspaceId) continue;
    const wsSnap = await db.doc(`botWorkspaces/${digest.workspaceId}`).get();
    const settings = (wsSnap.exists && (wsSnap.data().notificationSettings || (wsSnap.data().settings && wsSnap.data().settings.notifications))) || DEFAULTS.notifications;
    const timeZone = settings.timeZone || DEFAULTS.notifications.timeZone;
    const hour = localHourFor(nowMs, timeZone);
    const today = digestDateFor(nowMs, timeZone);
    const digestHour = Number.isFinite(settings.digestHourLocal) ? settings.digestHourLocal : DEFAULTS.notifications.digestHourLocal;
    if (digest.digestDate > today) continue;
    if (digest.digestDate === today && hour < digestHour) continue;
    const events = await db.collection('botOutbox').where('status', '==', 'held_for_digest').limit(50).get();
    const rows = events.docs.filter((d) => {
      const row = d.data();
      return row.recipientUid === digest.recipientUid && row.workspaceId === digest.workspaceId && row.digestDate === digest.digestDate;
    });
    if (!rows.length) {
      await doc.ref.set({ status: 'empty', updatedAt: new Date(nowMs) }, { merge: true });
      continue;
    }
    const lines = rows.map((d) => d.data().body || d.data().title).filter(Boolean).slice(0, 8);
    await sendPush({
      env, send, uid: digest.recipientUid,
      title: 'Team daily digest',
      message: lines.join(' · ') || `${rows.length} Team updates`,
    });
    for (const row of rows) {
      await row.ref.set({ status: 'sent', updatedAt: new Date(nowMs) }, { merge: true });
    }
    await doc.ref.set({ status: 'sent', sentAt: new Date(nowMs), updatedAt: new Date(nowMs) }, { merge: true });
    sent += 1;
  }
  return sent;
}

async function deliverOutbox(db, { env = process.env, send = sendOneSignal, nowMs = Date.now() } = {}) {
  if (!canSend(env)) return { sent: 0, skipped: true };
  const pending = await deliverPending(db, { env, send, nowMs });
  const digests = await deliverDigests(db, { env, send, nowMs });
  return { sent: pending + digests, pending, digests, skipped: false };
}

module.exports = { canSend, deliverOutbox, deliverPending, deliverDigests, teamAppUrl };
