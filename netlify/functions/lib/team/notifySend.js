// Deliver Team outbox records only when TEAM_NOTIFY_SEND=1. CI never sends.
const { sendOneSignal, buildPayload } = require('../notify');

const canSend = (env = process.env) => env.TEAM_NOTIFY_SEND === '1' && env.CI !== 'true' && env.CI !== '1';

async function deliverOutbox(db, { env = process.env, send = sendOneSignal, nowMs = Date.now() } = {}) {
  if (!canSend(env)) return { sent: 0, skipped: true };
  const snap = await db.collection('botOutbox').where('status', '==', 'pending').limit(20).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const row = doc.data();
    if (!row.recipientUid) continue;
    const payload = buildPayload({
      appId: env.ONESIGNAL_APP_ID, uid: row.recipientUid, kind: 'self',
      title: row.title, message: row.body, url: 'https://clingnot.netlify.app/team',
    });
    await send(payload);
    await doc.ref.set({ status: 'sent', updatedAt: new Date(nowMs) }, { merge: true });
    sent += 1;
  }
  return { sent, skipped: false };
}

module.exports = { canSend, deliverOutbox };
