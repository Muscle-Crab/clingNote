// Team messaging: #general, per-ticket channels, DMs, @mentions, attachment refs.
const P = require('./paths');
const { writeAudit } = require('./audit');
const { loadHuman, requireWrite, loadAccessibleTicket } = require('./access');

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const clip = (s, n) => String(s || '').trim().slice(0, n);

function dmId(a, b) { return a < b ? `dm_${a}_${b}` : `dm_${b}_${a}`; }
function ticketChannel(ticketId) { return `ticket_${ticketId}`; }

async function dmParticipants(db, workspaceId, channelId) {
  if (!String(channelId || '').startsWith('dm_')) return null;
  const snap = await db.collection(P.members(workspaceId)).get();
  const ids = snap.docs.map((d) => d.id);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      if (dmId(ids[i], ids[j]) === channelId) return [ids[i], ids[j]];
    }
  }
  return [];
}

async function assertChannelAccess(db, workspaceId, channelId, actorId) {
  const parts = await dmParticipants(db, workspaceId, channelId);
  if (!parts) return;
  if (!parts.includes(actorId)) throw err(403, 'DM_FORBIDDEN', 'Only the two DM participants can use this channel');
}

function parseMentions(text, members) {
  const handles = new Set();
  String(text || '').replace(/@([A-Za-z0-9._-]+)/g, (_, name) => { handles.add(name.toLowerCase()); return _; });
  return (members || []).filter((m) => handles.has(String(m.displayName || '').toLowerCase()) || handles.has(String(m.verifiedName || '').toLowerCase()) || handles.has(String(m.id || '').toLowerCase()))
    .map((m) => m.id);
}

async function ensureChannel(db, workspaceId, channelId, meta, nowMs) {
  const ref = db.doc(P.channel(workspaceId, channelId));
  const snap = await ref.get();
  const participants = await dmParticipants(db, workspaceId, channelId);
  if (!snap.exists) {
    await ref.set({
      id: channelId, ...meta, participants: participants || null,
      createdAt: new Date(nowMs), updatedAt: new Date(nowMs),
    });
  }
  return channelId;
}

async function postMessage(db, { workspaceId, channelId, author, text, attachments = [], ticketId = null, nowMs = Date.now() }) {
  await assertChannelAccess(db, workspaceId, channelId, author.id);
  await assertTicketChannelAccess(db, workspaceId, channelId, ticketId, author);
  if (author && author.type === 'bot') {
    await require('./usage').hitLimit(db, { workspaceId, botId: author.id, kind: 'message', nowMs });
  }
  const body = clip(text, 4000);
  if (!body && !(attachments && attachments.length)) throw err(400, 'BAD_REQUEST', 'Message text or attachment required');
  const membersSnap = await db.collection(P.members(workspaceId)).get();
  const members = membersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const mentions = parseMentions(body, members);
  const files = (attachments || []).slice(0, 5).map((a) => ({
    ref: a.ref || a.mediaRef || null, name: clip(a.name, 120), contentType: clip(a.contentType, 80),
  })).filter((a) => a.ref);
  await ensureChannel(db, workspaceId, channelId, {
    kind: channelId === 'general' ? 'general' : channelId.startsWith('ticket_') ? 'ticket' : 'dm',
    ticketId: ticketId || (channelId.startsWith('ticket_') ? channelId.slice(7) : null),
  }, nowMs);
  const ref = db.collection(P.messages(workspaceId, channelId)).doc();
  const msg = {
    channelId, authorId: author.id, authorType: author.type, authorName: author.name,
    text: body, mentions, attachments: files, createdAt: new Date(nowMs),
  };
  await ref.set(msg);
  await db.doc(P.channel(workspaceId, channelId)).set({ updatedAt: new Date(nowMs), lastText: body.slice(0, 140) }, { merge: true });
  if (!String(channelId || '').startsWith('dm_')) {
    const auditTicketId = ticketId || ticketIdFromChannel(channelId);
    await writeAudit(db, { workspaceId, actorType: author.type, actorId: author.id, actorName: author.name, action: 'message.post', ticketId: auditTicketId, detail: { channelId, mentions }, nowMs });
  }
  const mentionTicketId = ticketId || ticketIdFromChannel(channelId);
  for (const mentionId of mentions) {
    if (mentionId === author.id) continue;
    const mentioned = members.find((m) => m.id === mentionId);
    if (!mentioned || mentioned.type !== 'bot') continue;
    try {
      const inbox = require('./inbox');
      const reason = String(channelId || '').startsWith('ticket_') ? 'help' : 'mention';
      await inbox.enqueue(db, {
        workspaceId, botId: mentionId,
        eventId: `${workspaceId}_${mentionTicketId || channelId}_${reason}_${ref.id}_${mentionId}`,
        type: reason, ticketId: mentionTicketId,
        title: reason === 'help' ? 'Help requested' : 'You were mentioned',
        body: body.slice(0, 400),
        payload: { messageId: ref.id, channelId },
        nowMs,
      });
    } catch (e) { /* inbox and wake stay best-effort so a down bot URL cannot undo a comment */ }
  }
  return { id: ref.id, ...msg };
}

async function listMessages(db, { workspaceId, channelId, limit = 50 }) {
  const snap = await db.collection(P.messages(workspaceId, channelId)).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    .slice(-limit);
}

function ticketIdFromChannel(channelId) {
  const id = String(channelId || '');
  return id.startsWith('ticket_') ? id.slice(7) : null;
}

async function assertTicketChannelAccess(db, workspaceId, channelId, ticketId, actor) {
  const fromChannel = ticketIdFromChannel(channelId);
  if (fromChannel && ticketId && fromChannel !== ticketId) {
    throw err(400, 'CHANNEL_MISMATCH', 'channelId and ticketId must refer to the same ticket');
  }
  const ids = [...new Set([fromChannel, ticketId].filter(Boolean))];
  for (const id of ids) {
    await loadAccessibleTicket(db, workspaceId, id, { type: actor.type, id: actor.id });
  }
}

async function humanPost(db, { workspaceId, uid, name, channelId, text, attachments, ticketId, toId, nowMs = Date.now() }) {
  const member = await loadHuman(db, workspaceId, uid);
  requireWrite(member);
  let id = channelId || 'general';
  if (toId) id = dmId(uid, toId);
  if (ticketId && !channelId) id = ticketChannel(ticketId);
  await assertChannelAccess(db, workspaceId, id, uid);
  return postMessage(db, {
    workspaceId, channelId: id, ticketId, text, attachments, nowMs,
    author: { id: uid, type: 'human', name: name || member.displayName },
  });
}

async function humanList(db, { workspaceId, uid, channelId, ticketId, toId }) {
  await loadHuman(db, workspaceId, uid);
  let id = channelId || 'general';
  if (toId) id = dmId(uid, toId);
  if (ticketId && !channelId) id = ticketChannel(ticketId);
  await assertChannelAccess(db, workspaceId, id, uid);
  await assertTicketChannelAccess(db, workspaceId, id, ticketId, { type: 'human', id: uid });
  return { channelId: id, messages: await listMessages(db, { workspaceId, channelId: id }) };
}

module.exports = { dmId, ticketChannel, ticketIdFromChannel, parseMentions, postMessage, listMessages, humanPost, humanList, ensureChannel, assertChannelAccess, assertTicketChannelAccess, dmParticipants };
