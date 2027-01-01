// Workspace, account, and bot pause checks for bot mutations, reviews, wake-ups, and merges.
const P = require('./paths');
const { loadHuman } = require('./access');
const { writeAudit } = require('./audit');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });

async function pauseState(db, workspaceId, botId) {
  const [ws, bot, status] = await Promise.all([
    db.doc(P.workspace(workspaceId)).get(),
    botId ? db.doc(P.member(workspaceId, botId)).get() : Promise.resolve(null),
    botId ? db.doc(P.botStatus(workspaceId, botId)).get() : Promise.resolve(null),
  ]);
  const workspacePaused = !!(ws.exists && (ws.data().paused || ws.data().status !== 'active'));
  const accountId = bot && bot.exists ? bot.data().accountId : null;
  let accountPaused = false;
  if (accountId) {
    const pool = await db.doc(P.pool(workspaceId, accountId)).get();
    accountPaused = !!(pool.exists && pool.data().paused);
  }
  const botPaused = !!(status && status.exists && status.data().paused);
  return {
    paused: workspacePaused || accountPaused || botPaused,
    workspacePaused, accountPaused, botPaused,
    reason: workspacePaused ? 'workspace' : accountPaused ? 'account' : botPaused ? 'bot' : null,
  };
}

async function assertNotPaused(db, workspaceId, botId) {
  const state = await pauseState(db, workspaceId, botId);
  if (state.paused) throw err(409, 'PAUSED', `Work is paused (${state.reason})`);
  return state;
}

async function setWorkspacePaused(db, { workspaceId, uid, name, paused, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  if (!member || member.role !== 'owner') throw err(403, 'FORBIDDEN', 'Only the owner can pause every bot');
  await db.doc(P.workspace(workspaceId)).set({ paused: !!paused, updatedAt: new Date(nowMs) }, { merge: true });
  await writeAudit(db, {
    workspaceId, actorType: 'human', actorId: uid, actorName: name || member.displayName,
    action: paused ? 'workspace.pause' : 'workspace.resume', nowMs,
  });
  return { ok: true, paused: !!paused };
}

module.exports = { pauseState, assertNotPaused, setWorkspacePaused };
