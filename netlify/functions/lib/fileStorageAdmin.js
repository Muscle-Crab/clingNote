// Server storage module (Firebase Admin). Account deletion and later moderation
// must go through this file so a provider switch does not rewrite callers.
// Admin SDK bypasses Storage rules, so every delete checks ownership first.

const storagePathFromUrl = (url) => {
  try {
    const m = /\/o\/([^?]+)/.exec(String(url || ''));
    return m ? decodeURIComponent(m[1]) : null;
  } catch (e) {
    return null;
  }
};

const keyFromAttachment = (attachmentOrLegacyUrl) => {
  if (!attachmentOrLegacyUrl) return null;
  if (typeof attachmentOrLegacyUrl === 'object') {
    if (attachmentOrLegacyUrl.key) return String(attachmentOrLegacyUrl.key);
    if (attachmentOrLegacyUrl.mediaRef) return keyFromAttachment(attachmentOrLegacyUrl.mediaRef);
    if (attachmentOrLegacyUrl.imageRef) return keyFromAttachment(attachmentOrLegacyUrl.imageRef);
    if (attachmentOrLegacyUrl.fileRef) return keyFromAttachment(attachmentOrLegacyUrl.fileRef);
    if (attachmentOrLegacyUrl.mediaUrl) return keyFromAttachment(attachmentOrLegacyUrl.mediaUrl);
    if (attachmentOrLegacyUrl.url) return keyFromAttachment(attachmentOrLegacyUrl.url);
    return null;
  }
  const s = String(attachmentOrLegacyUrl);
  if (s.startsWith('users/') || s.startsWith('task_images/') || s.startsWith('task_files/')
      || s.startsWith('uploads/') || s.startsWith('mealImages/') || s.startsWith('community/')
      || s.startsWith('avatars/')) return s;
  return storagePathFromUrl(s);
};

const isOwnedStoragePath = (path, uid) => {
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

const userStoragePrefixes = (uid) => [
  `users/${uid}/`,
  `community/${uid}/`,
  `avatars/${uid}`,
  `task_images/${uid}_`,
  `task_files/${uid}_`,
  `mealImages/${uid}_`,
  `uploads/${uid}_`,
];

const removeObject = async (admin, bucketName, path) => {
  if (!path) return;
  try {
    await admin.storage().bucket(bucketName).file(path).delete({ ignoreNotFound: true });
  } catch (e) {
    if (e.code !== 404) throw e;
  }
};

const removeOwnedObject = async (admin, bucketName, path, uid) => {
  if (!isOwnedStoragePath(path, uid)) return false;
  await removeObject(admin, bucketName, path);
  return true;
};

const deletePrefix = (admin, bucketName, prefix) => admin.storage().bucket(bucketName).deleteFiles({ prefix, force: true });

module.exports = {
  storagePathFromUrl,
  keyFromAttachment,
  isOwnedStoragePath,
  userStoragePrefixes,
  removeObject,
  removeOwnedObject,
  deletePrefix,
};
