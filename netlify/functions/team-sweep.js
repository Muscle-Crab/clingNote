// Scheduled stalled-bot recovery and unclaimed important-ticket flags.
const { getAdmin } = require('./lib/firebaseAdmin');
const { sweepAll } = require('./lib/team/sweep');

exports.handler = async () => {
  const db = getAdmin().firestore();
  const result = await sweepAll(db, Date.now());
  return { statusCode: 200, body: JSON.stringify({ ok: true, workspaces: result.length }) };
};
