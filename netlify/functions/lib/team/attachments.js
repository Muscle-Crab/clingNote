// Private ticket screenshots. PNG, JPEG, and WebP only. Bytes stay on a
// server-only path; clients never get a public URL.
const crypto = require('crypto');
const P = require('./paths');
const { getAdmin } = require('../firebaseAdmin');
const { loadAccessibleTicket } = require('./access');
const { writeAudit } = require('./audit');

const MAX_BYTES = 5 * 1024 * 1024;
const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const memory = new Map();

const attachmentsCol = (w, t) => `${P.ticket(w, t)}/attachments`;

function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

function decodePayload(body = {}) {
  const raw = String(body.dataBase64 || body.imageBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!raw) throw err(400, 'BAD_REQUEST', 'Screenshot bytes required');
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > MAX_BYTES) throw err(400, 'BAD_REQUEST', 'Screenshot is empty or too large');
  const type = sniff(buf);
  if (!type) throw err(400, 'BAD_TYPE', 'Only PNG, JPEG, and WebP screenshots are allowed');
  if (body.contentType && body.contentType !== type) throw err(400, 'BAD_TYPE', 'Declared type does not match the file bytes');
  return { buf, type };
}

function objectPath(workspaceId, ticketId, attachmentId, type) {
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  return `teamPrivate/${workspaceId}/${ticketId}/${attachmentId}.${ext}`;
}

async function putObject(path, buf, contentType) {
  if (process.env.FIRESTORE_EMULATOR_HOST && !process.env.FIREBASE_STORAGE_BUCKET) {
    memory.set(path, { buf, contentType });
    return;
  }
  const bucket = getAdmin().storage().bucket(process.env.FIREBASE_STORAGE_BUCKET || undefined);
  await bucket.file(path).save(buf, { contentType, resumable: false, metadata: { cacheControl: 'private, max-age=0' } });
}

async function getObject(path) {
  if (memory.has(path)) return memory.get(path);
  const bucket = getAdmin().storage().bucket(process.env.FIREBASE_STORAGE_BUCKET || undefined);
  const [buf] = await bucket.file(path).download();
  const [meta] = await bucket.file(path).getMetadata();
  return { buf, contentType: meta.contentType };
}

async function attachScreenshot(db, { workspaceId, ticketId, caller, body, nowMs = Date.now() }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  const { buf, type } = decodePayload(body);
  const attachmentId = `att_${crypto.randomBytes(6).toString('hex')}`;
  const path = objectPath(workspaceId, ticketId, attachmentId, type);
  await putObject(path, buf, type);
  const record = {
    attachmentId, ticketId, workspaceId, path, contentType: type, size: buf.length,
    name: String(body.name || `screenshot.${type.split('/')[1]}`).slice(0, 80),
    uploadedBy: caller.id, uploadedByType: caller.type, createdAt: new Date(nowMs),
  };
  await db.doc(`${attachmentsCol(workspaceId, ticketId)}/${attachmentId}`).set(record);
  await writeAudit(db, {
    workspaceId, actorType: caller.type, actorId: caller.id, action: 'ticket.screenshot', ticketId,
    detail: { attachmentId, contentType: type, size: buf.length }, nowMs,
  });
  return { attachment: { ...record, path: undefined } };
}

async function listScreenshots(db, { workspaceId, ticketId, caller }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  const snap = await db.collection(attachmentsCol(workspaceId, ticketId)).get();
  return {
    attachments: snap.docs.map((d) => {
      const row = d.data();
      return { attachmentId: row.attachmentId, name: row.name, contentType: row.contentType, size: row.size, createdAt: row.createdAt };
    }),
  };
}

async function readScreenshot(db, { workspaceId, ticketId, attachmentId, caller }) {
  await loadAccessibleTicket(db, workspaceId, ticketId, caller);
  const snap = await db.doc(`${attachmentsCol(workspaceId, ticketId)}/${attachmentId}`).get();
  if (!snap.exists) throw err(404, 'NOT_FOUND', 'Screenshot not found');
  const row = snap.data();
  const file = await getObject(row.path);
  return { contentType: row.contentType, dataBase64: file.buf.toString('base64'), name: row.name };
}

module.exports = { sniff, attachScreenshot, listScreenshots, readScreenshot, MAX_BYTES };
