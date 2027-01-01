// Single client storage module. Feature screens must not import firebase/storage.
// While the adapter is Firebase, upload() still returns a download URL so older iOS
// builds that only read imageURL / fileURL / mediaUrl keep working. Persist the
// returned ref (imageRef / fileRef / mediaRef); never persist a newly resolved URL
// in place of those legacy fields until old clients are retired.
import { getStorage, ref as storageRef, uploadBytes, uploadBytesResumable, getDownloadURL, deleteObject, connectStorageEmulator } from 'firebase/storage';
import { app, auth } from '@/firebaseConfig';
import {
  attachmentRef, extensionFor, folderForKind, inferContentType, isPassthroughUrl,
  keyFromAttachment, newObjectKey, validateUpload,
} from '@/services/storagePaths';

const storage = getStorage(app);
if (typeof process !== 'undefined' && process.env && process.env.VUE_APP_FIREBASE_EMULATORS === '1') {
  connectStorageEmulator(storage, '127.0.0.1', Number(process.env.VUE_APP_EMU_ST_PORT || 9199));
}

const currentUid = () => (auth.currentUser && auth.currentUser.uid) || '';

const randomId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '');
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
};

const metadataFor = (kind, contentType, fileName) => {
  const meta = { contentType, cacheControl: 'private, max-age=0' };
  if (kind === 'task-file') {
    const safe = String(fileName || 'download').replace(/["\\\r\n]/g, '_');
    meta.contentDisposition = `attachment; filename="${safe}"`;
  }
  return meta;
};

const uploadBytesWithProgress = (objectRef, data, metadata, onProgress, signal) => {
  if (!onProgress && !signal) return uploadBytes(objectRef, data, metadata);
  const task = uploadBytesResumable(objectRef, data, metadata);
  return new Promise((resolve, reject) => {
    const onAbort = () => { try { task.cancel(); } catch (e) { /* already finished */ } };
    if (signal) {
      if (signal.aborted) { onAbort(); reject(Object.assign(new Error('Upload cancelled'), { code: 'storage/canceled' })); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    task.on('state_changed', (snap) => {
      if (onProgress && snap.totalBytes) onProgress((snap.bytesTransferred / snap.totalBytes) * 100);
    }, (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    }, () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(task.snapshot);
    });
  });
};

export async function upload(file, { kind, onProgress, signal } = {}) {
  const uid = currentUid();
  if (!uid) throw new Error('Not signed in');
  const check = validateUpload(file, kind);
  if (!check.ok) throw Object.assign(new Error(check.error), { code: 'storage/invalid-file', userMessage: check.error });
  const contentType = check.contentType || inferContentType(file);
  const key = newObjectKey(uid, kind, randomId(), extensionFor(contentType, file.name));
  const objectRef = storageRef(storage, key);
  await uploadBytesWithProgress(objectRef, file, metadataFor(kind, contentType, file.name), onProgress, signal);
  const url = await getDownloadURL(objectRef);
  return { ...attachmentRef({ key, name: file.name, contentType, size: check.size }), url, folder: folderForKind(kind) };
}

export async function getUrl(attachmentOrLegacyUrl) {
  if (!attachmentOrLegacyUrl) return '';
  if (typeof attachmentOrLegacyUrl === 'string' && isPassthroughUrl(attachmentOrLegacyUrl)) return attachmentOrLegacyUrl;
  if (typeof attachmentOrLegacyUrl === 'object' && attachmentOrLegacyUrl.url && isPassthroughUrl(attachmentOrLegacyUrl.url) && !attachmentOrLegacyUrl.key) {
    return attachmentOrLegacyUrl.url;
  }
  const key = keyFromAttachment(attachmentOrLegacyUrl);
  if (key) return getDownloadURL(storageRef(storage, key));
  if (typeof attachmentOrLegacyUrl === 'string') return attachmentOrLegacyUrl;
  return '';
}

export async function remove(attachmentOrLegacyUrl) {
  const key = keyFromAttachment(attachmentOrLegacyUrl);
  if (!key) return;
  try {
    await deleteObject(storageRef(storage, key));
  } catch (e) {
    if (e && e.code === 'storage/object-not-found') return;
    throw e;
  }
}

export { keyFromAttachment, validateUpload };
