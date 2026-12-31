// Provider-neutral storage keys and legacy Firebase URL parsing.
// No Firebase SDK imports: a later move to Cloudflare R2 only changes the adapter modules.

export const KINDS = {
  'task-image': 'task_images',
  'task-file': 'task_files',
  'room-media': 'uploads',
  'meal-image': 'mealImages',
};

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'];
export const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
export const DOC_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
];

const EXT_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain',
};

const TYPE_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/heic': 'heic', 'image/heif': 'heif', 'video/mp4': 'mp4', 'video/webm': 'webm',
  'video/quicktime': 'mov', 'application/pdf': 'pdf', 'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/plain': 'txt',
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 10 * 1024 * 1024 - 1;

export const folderForKind = (kind) => {
  const folder = KINDS[kind];
  if (!folder) throw new Error('Unknown storage kind');
  return folder;
};

export const extOf = (name) => {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
};

export const inferContentType = (file) => {
  const raw = String((file && file.type) || '').toLowerCase();
  if (raw && raw !== 'application/octet-stream') return raw;
  return EXT_TYPES[extOf(file && file.name)] || raw || 'application/octet-stream';
};

export const extensionFor = (contentType, fileName) => TYPE_EXT[contentType] || extOf(fileName) || 'bin';

export const newObjectKey = (uid, kind, id, ext) => {
  if (!uid) throw new Error('Not signed in');
  const safeExt = String(ext || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const safeId = String(id || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeId) throw new Error('Bad object id');
  return `users/${uid}/${folderForKind(kind)}/${safeId}.${safeExt}`;
};

export const attachmentRef = ({ key, name, contentType, size }) => ({
  v: 1, key, name: name || '', contentType: contentType || '', size: Number(size) || 0,
});

export const storagePathFromUrl = (url) => {
  try {
    const m = /\/o\/([^?]+)/.exec(String(url || ''));
    return m ? decodeURIComponent(m[1]) : null;
  } catch (e) {
    return null;
  }
};

export const keyFromAttachment = (attachmentOrLegacyUrl) => {
  if (!attachmentOrLegacyUrl) return null;
  if (typeof attachmentOrLegacyUrl === 'object') {
    if (attachmentOrLegacyUrl.key) return String(attachmentOrLegacyUrl.key);
    if (attachmentOrLegacyUrl.imageRef) return keyFromAttachment(attachmentOrLegacyUrl.imageRef);
    if (attachmentOrLegacyUrl.fileRef) return keyFromAttachment(attachmentOrLegacyUrl.fileRef);
    if (attachmentOrLegacyUrl.mediaRef) return keyFromAttachment(attachmentOrLegacyUrl.mediaRef);
    if (attachmentOrLegacyUrl.url) return keyFromAttachment(attachmentOrLegacyUrl.url);
    return null;
  }
  const s = String(attachmentOrLegacyUrl);
  if (s.startsWith('users/') || s.startsWith('task_images/') || s.startsWith('task_files/')
      || s.startsWith('uploads/') || s.startsWith('mealImages/') || s.startsWith('community/')
      || s.startsWith('avatars/')) return s;
  return storagePathFromUrl(s);
};

export const isOwnedStoragePath = (path, uid) => {
  if (!path || !uid) return false;
  const p = String(path);
  if (p.includes('..') || p.startsWith('/') || p.includes('\\')) return false;
  if (p.startsWith(`users/${uid}/`)) return true;
  return p.startsWith(`task_images/${uid}_`)
    || p.startsWith(`task_files/${uid}_`)
    || p.startsWith(`mealImages/${uid}_`)
    || p.startsWith(`uploads/${uid}_`)
    || p.startsWith(`community/${uid}/`)
    || p === `avatars/${uid}`
    || p.startsWith(`avatars/${uid}.`)
    || p.startsWith(`avatars/${uid}/`);
};

export const isFirebaseStorageUrl = (url) => /firebasestorage\.googleapis\.com|storage\.googleapis\.com/.test(String(url || ''));

export const isPassthroughUrl = (url) => {
  const s = String(url || '');
  return s.startsWith('data:') || s.startsWith('blob:') || (s.startsWith('https://') && !isFirebaseStorageUrl(s));
};

export const validateUpload = (file, kind) => {
  if (!file) return { ok: false, error: 'No file selected.' };
  const contentType = inferContentType(file);
  const size = Number(file.size) || 0;
  if (kind === 'task-image' || kind === 'meal-image') {
    if (!IMAGE_TYPES.includes(contentType)) return { ok: false, error: 'Only images or common documents allowed.' };
    if (size > MAX_IMAGE_BYTES) return { ok: false, error: 'File size must be under 5MB.' };
  } else if (kind === 'task-file') {
    if (!DOC_TYPES.includes(contentType)) return { ok: false, error: 'Only images or common documents allowed.' };
    if (size > MAX_DOC_BYTES) return { ok: false, error: 'File size must be under 5MB.' };
  } else if (kind === 'room-media') {
    if (IMAGE_TYPES.includes(contentType)) {
      if (size > MAX_IMAGE_BYTES) return { ok: false, error: 'File size must be under 5MB.' };
    } else if (VIDEO_TYPES.includes(contentType)) {
      if (size > MAX_VIDEO_BYTES) return { ok: false, error: 'File size must be under 10MB.' };
    } else {
      return { ok: false, error: 'Only images or videos allowed.' };
    }
  } else {
    return { ok: false, error: 'Unknown upload kind.' };
  }
  if (size <= 0) return { ok: false, error: 'File is empty.' };
  return { ok: true, contentType, size };
};
