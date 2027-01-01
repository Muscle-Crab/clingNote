// Private Team screenshots. Bytes live on a server-only Storage path.
// Clients never receive Storage credentials; reads go through the Team APIs.
const crypto = require('crypto');
const P = require('./paths');
const { loadAccessibleTicket } = require('./access');

const MAX_BYTES = 1.5 * 1024 * 1024;
const ALLOWED = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const memory = new Map();

const useMemory = () => process.env.TEAM_ATTACHMENT_STORE === 'memory'
  || (!process.env.FIREBASE_STORAGE_EMULATOR_HOST && !!process.env.FIRESTORE_EMULATOR_HOST);

function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function decodePayload(body = {}) {
  const raw = body.contentBase64 || body.imageBase64 || body.data || '';
  const text = String(raw).replace(/^data:[^;]+;base64,/, '');
  if (!text) throw err(400, 'BAD_REQUEST', 'Screenshot bytes required');
  let buf;
  try { buf = Buffer.from(text, 'base64'); } catch (e) { throw err(400, 'BAD_REQUEST', 'Screenshot is not valid base64'); }
  if (!buf.length) throw err(400, 'BAD_REQUEST', 'Screenshot bytes required');
  if (buf.length > MAX_BYTES) throw err(413, 'ATTACHMENT_TOO_LARGE', 'Screenshot is too large');
  const sniffed = sniffImage(buf);
  if (!sniffed) throw err(415, 'ATTACHMENT_TYPE', 'Only PNG, JPEG, and WebP screenshots are allowed');
  const claimed = String(body.contentType || body.mimeType || sniffed).toLowerCase();
  if (claimed && claimed !== sniffed && !(claimed === 'image/jpg' && sniffed === 'image/jpeg')) {
    throw err(415, 'ATTACHMENT_TYPE', 'Screenshot type does not match the file bytes');
  }
  return { buf, contentType: sniffed };
}

async function putBytes(path, buf, contentType) {
  if (useMemory()) {
    memory.set(path, { buf, contentType });
    return;
  }
  const { getAdmin } = require('../firebaseAdmin');
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET || process.env.STORAGE_BUCKET || undefined;
  const bucket = bucketName ? getAdmin().storage().bucket(bucketName) : getAdmin().storage().bucket();
  await bucket.file(path).save(buf, { resumable: false, contentType, metadata: { cacheControl: 'private, max-age=0' } });
}

async function getBytes(path) {
  if (useMemory()) {
    const hit = memory.get(path);
    if (!hit) throw err(404, 'NOT_FOUND', 'Attachment not found');
    return hit;
  }
  const { getAdmin } = require('../firebaseAdmin');
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET || process.env.STORAGE_BUCKET || undefined;
  const bucket = bucketName ? getAdmin().storage().bucket(bucketName) : getAdmin().storage().bucket();
  const file = bucket.file(path);
  const [exists] = await file.exists();
  if (!exists) throw err(404, 'NOT_FOUND', 'Attachment not found');
  const [buf] = await file.download();
  const [meta] = await file.getMetadata();
  return { buf, contentType: meta.contentType };
}

async function deletePrefix(prefix) {
  if (useMemory()) {
    for (const key of [...memory.keys()]) if (key.startsWith(prefix)) memory.delete(key);
    return;
  }
  try {
    const { getAdmin } = require('../firebaseAdmin');
    const bucketName = process.env.FIREBASE_STORAGE_BUCKET || process.env.STORAGE_BUCKET || undefined;
    const bucket = bucketName ? getAdmin().storage().bucket(bucketName) : getAdmin().storage().bucket();
    await bucket.deleteFiles({ prefix, force: true });
  } catch (e) { /* deletion stays best-effort if the bucket is unavailable */ }
}

async function uploadAttachment(db, { workspaceId, ticketId, caller, body, nowMs = Date.now() }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  const { buf, contentType } = decodePayload(body);
  const attachmentId = `att_${crypto.randomBytes(8).toString('hex')}`;
  const storagePath = P.attachmentStoragePath(workspaceId, ticketId, attachmentId);
  await putBytes(storagePath, buf, contentType);
  const record = {
    attachmentId, ticketId, workspaceId, contentType, size: buf.length,
    name: String(body.name || `screenshot.${ALLOWED[contentType]}`).slice(0, 120),
    uploadedBy: caller.id, uploadedByType: caller.type, createdAt: new Date(nowMs),
  };
  await db.doc(P.attachment(workspaceId, ticketId, attachmentId)).set(record);
  return { ...record, ref: attachmentId };
}

async function readAttachment(db, { workspaceId, ticketId, attachmentId, caller }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  if (!attachmentId || !/^att_[a-f0-9]{16}$/.test(attachmentId)) throw err(404, 'NOT_FOUND', 'Attachment not found');
  const snap = await db.doc(P.attachment(workspaceId, ticketId, attachmentId)).get();
  if (!snap.exists || snap.data().ticketId !== ticketId || snap.data().workspaceId !== workspaceId) {
    throw err(404, 'NOT_FOUND', 'Attachment not found');
  }
  const stored = await getBytes(P.attachmentStoragePath(workspaceId, ticketId, attachmentId));
  return {
    attachmentId, ticketId, contentType: snap.data().contentType, size: snap.data().size,
    name: snap.data().name, contentBase64: stored.buf.toString('base64'),
  };
}

async function listAttachments(db, { workspaceId, ticketId, caller }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  const snap = await db.collection(P.attachments(workspaceId, ticketId)).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function deleteWorkspaceAttachments(workspaceId) {
  await deletePrefix(`teamPrivate/${workspaceId}/`);
}

module.exports = {
  MAX_BYTES, sniffImage, decodePayload, uploadAttachment, readAttachment, listAttachments,
  deleteWorkspaceAttachments, useMemory,
};
