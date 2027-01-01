// Unit tests for provider-neutral storage keys, upload validation, and owned-path checks.
const path = require('path');
const assert = require('assert');
const { load } = require('./lib/srcRequire');
const P = load('services/storagePaths.js');
const admin = require(path.join(__dirname, '../netlify/functions/lib/fileStorageAdmin.js'));

let n = 0;
const t = (name, f) => { f(); n++; console.log('ok -', name); };

t('new keys are owner-scoped and provider-neutral', () => {
  assert.equal(P.newObjectKey('abcDEF123', 'task-image', 'aa11', 'jpg'), 'users/abcDEF123/task_images/aa11.jpg');
  assert.equal(P.newObjectKey('abcDEF123', 'task-file', 'bb22', 'pdf'), 'users/abcDEF123/task_files/bb22.pdf');
  assert.equal(P.newObjectKey('abcDEF123', 'room-media', 'cc33', 'mp4'), 'users/abcDEF123/uploads/cc33.mp4');
});

t('legacy Firebase URLs parse to object paths', () => {
  assert.equal(P.storagePathFromUrl('https://firebasestorage.googleapis.com/v0/b/x.appspot.com/o/uploads%2Fuid_1_pic.png?alt=media&token=t'), 'uploads/uid_1_pic.png');
  assert.equal(P.keyFromAttachment({ v: 1, key: 'users/u1/uploads/aa.jpg' }), 'users/u1/uploads/aa.jpg');
  assert.equal(P.keyFromAttachment('https://example.com/a.png'), null);
});

t('ownership accepts new and legacy paths for that uid only', () => {
  const uid = 'ownerUid123456';
  assert.equal(P.isOwnedStoragePath(`users/${uid}/uploads/aa.jpg`, uid), true);
  assert.equal(P.isOwnedStoragePath(`uploads/${uid}_1_pic.png`, uid), true);
  assert.equal(P.isOwnedStoragePath('uploads/otherUid999_1_pic.png', uid), false);
  assert.equal(P.isOwnedStoragePath('uploads/nolegacy.png', uid), false);
  assert.equal(P.isOwnedStoragePath(`users/${uid}/../other/uploads/x.jpg`, uid), false);
  assert.equal(admin.isOwnedStoragePath(`task_images/${uid}_1_a.jpg`, uid), true);
  assert.equal(admin.isOwnedStoragePath('uploads/otherUid999_1_pic.png', uid), false);
});

t('upload validation: types, sizes, DOCX, SVG rejected', () => {
  assert.equal(P.validateUpload({ name: 'a.jpg', type: 'image/jpeg', size: 12 }, 'task-image').ok, true);
  assert.equal(P.validateUpload({ name: 'a.svg', type: 'image/svg+xml', size: 12 }, 'task-image').ok, false);
  assert.equal(P.validateUpload({ name: 'a.jpg', type: 'image/jpeg', size: 5 * 1024 * 1024 + 1 }, 'task-image').ok, false);
  assert.equal(P.validateUpload({ name: 'a.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 12 }, 'task-file').ok, true);
  assert.equal(P.validateUpload({ name: 'a.docx', type: '', size: 12 }, 'task-file').ok, true);
  assert.equal(P.validateUpload({ name: 'a.mp4', type: 'video/mp4', size: 6 * 1024 * 1024 }, 'room-media').ok, true);
  assert.equal(P.validateUpload({ name: 'a.jpg', type: 'image/jpeg', size: 6 * 1024 * 1024 }, 'room-media').ok, false);
  assert.equal(P.inferContentType({ name: 'clip.MOV', type: '' }), 'video/quicktime');
});

t('storage.rules create paths do not compare resource == null', () => {
  const rules = require('fs').readFileSync(path.join(__dirname, '../storage.rules'), 'utf8');
  const code = rules.replace(/\/\/.*$/gm, '');
  assert.equal(code.includes('resource == null'), false);
  assert.match(rules, /allow update: if false;/);
});

t('passthrough URLs stay unchanged for avatars and external images', () => {
  assert.equal(P.isPassthroughUrl('data:image/jpeg;base64,xx'), true);
  assert.equal(P.isPassthroughUrl('https://lh3.googleusercontent.com/a/photo'), true);
  assert.equal(P.isPassthroughUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y'), false);
});

console.log(`\n${n} file-storage tests passed`);
