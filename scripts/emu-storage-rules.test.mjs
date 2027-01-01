// Run: npx firebase emulators:exec --only storage,firestore --project demo-clingnote-storage "node scripts/emu-storage-rules.test.mjs"
// Storage + posts.mediaUrl rules against the committed rules files. Demo project only; never touches production.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { ref, uploadBytes, getBytes, deleteObject, listAll } from 'firebase/storage';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import fs from 'fs';

const PROJECT = 'demo-clingnote-storage';
const OWNER = 'ownerUid1234567890abcd';
const OTHER = 'otherUid1234567890abcd';
const MOD = 'moderatorUid123456789';

const env = await initializeTestEnvironment({
  projectId: PROJECT,
  storage: { rules: fs.readFileSync(new URL('../storage.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 9199 },
  firestore: { rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
});

const bytes = (n, fill = 7) => new Uint8Array(n).fill(fill);
const jpeg = (n = 32) => ({ data: bytes(n), meta: { contentType: 'image/jpeg' } });
const pdf = (n = 32) => ({ data: bytes(n), meta: { contentType: 'application/pdf' } });
const mp4 = (n = 32) => ({ data: bytes(n), meta: { contentType: 'video/mp4' } });

const ownerStore = env.authenticatedContext(OWNER).storage();
const otherStore = env.authenticatedContext(OTHER).storage();
const anonStore = env.unauthenticatedContext().storage();
const modStore = env.authenticatedContext(MOD, { email: 'ds7513635@gmail.com', email_verified: true }).storage();
const ownerDb = env.authenticatedContext(OWNER).firestore();
const otherDb = env.authenticatedContext(OTHER).firestore();

const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); console.log('ok -', name); }
  catch (e) { results.push(['FAIL', name, e.message]); console.error('FAIL -', name, e.message); }
};

const put = (store, path, file) => uploadBytes(ref(store, path), file.data, file.meta);
const seed = (path, file) => env.withSecurityRulesDisabled(async (ctx) => {
  await uploadBytes(ref(ctx.storage(), path), file.data, file.meta);
});

await env.clearStorage();
await env.clearFirestore();

await step('create rules do not use resource == null (live Storage Null value error)', async () => {
  const rules = fs.readFileSync(new URL('../storage.rules', import.meta.url), 'utf8');
  // The emulator lets owner creates succeed even when create rules compare resource == null.
  // Live Firebase Storage throws "Null value error" on that comparison and returns 403.
  const code = rules.replace(/\/\/.*$/gm, '');
  if (code.includes('resource == null')) throw new Error('storage.rules still compares resource == null');
  if (!/allow update: if false;/.test(rules)) throw new Error('storage.rules must keep allow update: if false');
});

await step('owner can create/read/delete a new task image', async () => {
  const path = `users/${OWNER}/task_images/aa11.jpg`;
  await assertSucceeds(put(ownerStore, path, jpeg()));
  await assertSucceeds(getBytes(ref(ownerStore, path)));
  await assertSucceeds(deleteObject(ref(ownerStore, path)));
});

await step('other signed-in user cannot read, overwrite, list, or delete a private task image', async () => {
  const path = `users/${OWNER}/task_images/bb22.jpg`;
  await assertSucceeds(put(ownerStore, path, jpeg()));
  await assertFails(getBytes(ref(otherStore, path)));
  await assertFails(put(otherStore, path, jpeg()));
  await assertFails(listAll(ref(otherStore, `users/${OWNER}/task_images`)));
  await assertFails(deleteObject(ref(otherStore, path)));
  await assertFails(getBytes(ref(anonStore, path)));
});

await step('owner cannot write into another user folder', async () => {
  await assertFails(put(ownerStore, `users/${OTHER}/task_images/cc33.jpg`, jpeg()));
});

await step('new uploads reject oversized files, SVG, HTML, and other-user overwrite', async () => {
  await assertFails(put(ownerStore, `users/${OWNER}/task_images/big.jpg`, jpeg(5 * 1024 * 1024 + 1)));
  await assertFails(put(ownerStore, `users/${OWNER}/task_images/x.svg`, { data: bytes(16), meta: { contentType: 'image/svg+xml' } }));
  await assertFails(put(ownerStore, `users/${OWNER}/uploads/x.html`, { data: bytes(16), meta: { contentType: 'text/html' } }));
  const path = `users/${OWNER}/task_files/doc1.pdf`;
  await assertSucceeds(put(ownerStore, path, pdf()));
  // Production Storage treats a second upload as update (denied). The emulator classifies it as create,
  // so this assertion checks the cross-user overwrite that both engines deny.
  await assertFails(put(otherStore, path, pdf()));
});

await step('DOCX and room video within limits are allowed; oversized room image is denied', async () => {
  await assertSucceeds(put(ownerStore, `users/${OWNER}/task_files/notes.docx`, {
    data: bytes(24),
    meta: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  }));
  await assertSucceeds(put(ownerStore, `users/${OWNER}/uploads/clip.mp4`, mp4(64)));
  await assertFails(put(ownerStore, `users/${OWNER}/uploads/huge.jpg`, jpeg(5 * 1024 * 1024 + 1)));
});

await step('signed-in users can read Room media but cannot write someone else\'s object', async () => {
  const path = `users/${OWNER}/uploads/room1.jpg`;
  await assertSucceeds(put(ownerStore, path, jpeg()));
  await assertSucceeds(getBytes(ref(otherStore, path)));
  await assertFails(put(otherStore, path, jpeg()));
  await assertFails(deleteObject(ref(otherStore, path)));
  await assertSucceeds(deleteObject(ref(modStore, path)));
});

await step('legacy owner can create/read/delete own task file; other user cannot', async () => {
  const path = `task_images/${OWNER}_171000_photo.jpg`;
  await assertSucceeds(put(ownerStore, path, jpeg()));
  await assertSucceeds(getBytes(ref(ownerStore, path)));
  await assertFails(getBytes(ref(otherStore, path)));
  await assertFails(put(otherStore, `task_images/${OWNER}_171000_hijack.jpg`, jpeg()));
  await assertFails(deleteObject(ref(otherStore, path)));
  await assertFails(listAll(ref(otherStore, 'task_images')));
  await assertSucceeds(deleteObject(ref(ownerStore, path)));
});

await step('legacy Room media stays readable by signed-in users; overwrite is denied', async () => {
  const path = `uploads/${OWNER}_171000_clip.mp4`;
  await assertSucceeds(put(ownerStore, path, mp4()));
  await assertSucceeds(getBytes(ref(otherStore, path)));
  await assertFails(put(otherStore, path, mp4()));
});

await step('legacy create still accepts original filenames with spaces for the owner', async () => {
  await assertSucceeds(put(ownerStore, `uploads/${OWNER}_171000_my pic.png`, jpeg()));
});

await step('legacy HTML/SVG and 10 MiB files are denied; unowned private legacy names are denied', async () => {
  await assertFails(put(ownerStore, `uploads/${OWNER}_171000_x.html`, { data: bytes(16), meta: { contentType: 'text/html' } }));
  await assertFails(put(ownerStore, `task_images/${OWNER}_171000_x.svg`, { data: bytes(16), meta: { contentType: 'image/svg+xml' } }));
  await assertFails(put(ownerStore, `uploads/${OWNER}_171000_big.mp4`, mp4(10 * 1024 * 1024)));
  await seed('task_images/nolegacy.png', jpeg());
  await assertFails(getBytes(ref(ownerStore, 'task_images/nolegacy.png')));
  await assertFails(getBytes(ref(otherStore, 'task_images/nolegacy.png')));
});

await step('community create is closed; signed-in get of an existing photo still works', async () => {
  await seed(`community/${OWNER}/old.jpg`, jpeg());
  await assertSucceeds(getBytes(ref(otherStore, `community/${OWNER}/old.jpg`)));
  await assertFails(put(ownerStore, `community/${OWNER}/new.jpg`, jpeg()));
});

const ownUrl = `https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/users%2F${OWNER}%2Fuploads%2Froom1.jpg?alt=media&token=t`;
const legacyUrl = `https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/uploads%2F${OWNER}_171000_pic.png?alt=media&token=t`;
const otherUrl = `https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/uploads%2F${OTHER}_171000_pic.png?alt=media&token=t`;

await step('posts create accepts empty, own legacy, and own new mediaUrl', async () => {
  await assertSucceeds(setDoc(doc(ownerDb, 'posts', 'p-empty'), { userId: OWNER, topic: 't', message: '', mediaUrl: '' }));
  await assertSucceeds(setDoc(doc(ownerDb, 'posts', 'p-legacy'), { userId: OWNER, topic: 't', message: '', mediaUrl: legacyUrl }));
  await assertSucceeds(setDoc(doc(ownerDb, 'posts', 'p-new'), {
    userId: OWNER, topic: 't', message: '', mediaUrl: ownUrl,
    mediaRef: { v: 1, key: `users/${OWNER}/uploads/room1.jpg`, name: 'room1.jpg', contentType: 'image/jpeg', size: 32 },
  }));
});

await step('posts create rejects another user\'s mediaUrl or mediaRef', async () => {
  await assertFails(setDoc(doc(ownerDb, 'posts', 'p-steal'), { userId: OWNER, topic: 't', message: '', mediaUrl: otherUrl }));
  await assertFails(setDoc(doc(ownerDb, 'posts', 'p-steal-ref'), {
    userId: OWNER, topic: 't', message: '', mediaUrl: '',
    mediaRef: { v: 1, key: `users/${OTHER}/uploads/room1.jpg`, name: 'x.jpg', contentType: 'image/jpeg', size: 32 },
  }));
  await assertFails(setDoc(doc(otherDb, 'posts', 'p-other'), { userId: OWNER, topic: 't', message: '', mediaUrl: ownUrl }));
});

await step('author can edit a post without changing a legacy mediaUrl; cannot swap in someone else\'s file', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'posts', 'p-old'), { userId: OWNER, topic: 'old', message: '', mediaUrl: 'https://example.com/legacy.png' });
  });
  await assertSucceeds(updateDoc(doc(ownerDb, 'posts', 'p-old'), { topic: 'edited' }));
  await assertFails(updateDoc(doc(ownerDb, 'posts', 'p-old'), { mediaUrl: otherUrl }));
});

await env.cleanup();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} storage rule tests passed`);
if (failed.length) process.exit(1);
