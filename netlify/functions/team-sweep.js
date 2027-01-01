// Scheduled stalled-bot recovery and unclaimed important-ticket flags.
const { getAdmin } = require('./lib/firebaseAdmin');
const { sweepAll } = require('./lib/team/sweep');
const { deliverOutbox } = require('./lib/team/notifySend');
const { retryPending } = require('./lib/team/wake');

exports.handler = async () => {
  const db = getAdmin().firestore();
  const result = await sweepAll(db, Date.now());
  const delivery = await deliverOutbox(db);
  const wakes = await retryPending(db, Date.now());
  return { statusCode: 200, body: JSON.stringify({ ok: true, workspaces: result.length, delivery, wakes }) };
};

exports.deliverOutbox = deliverOutbox;
