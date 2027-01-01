// Run: node scripts/test-team-personal.js
const assert = require('assert');
const { extractTasksFromText, bucketOf, photoImportEnabled, parseExtractedJson, extractTasksFromImage } = require('../netlify/functions/lib/team/personal');
const { canSend } = require('../netlify/functions/lib/team/notifySend');

const tasks = extractTasksFromText('Buy milk\n- Call pharmacy\n\nFile receipts');
assert.deepStrictEqual(tasks.map((t) => t.title), ['Buy milk', 'Call pharmacy', 'File receipts']);
assert.strictEqual(bucketOf({ dueDate: null }, '2027-01-01'), 'backlog');
assert.strictEqual(bucketOf({ dueDate: '2027-01-01' }, '2027-01-01'), 'today');
assert.strictEqual(bucketOf({ dueDate: '2027-01-03' }, '2027-01-01'), 'upcoming');
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1', CI: 'true' }), false);
assert.strictEqual(canSend({ TEAM_NOTIFY_SEND: '1' }), true);
assert.strictEqual(canSend({}), false);
assert.strictEqual(photoImportEnabled({}), false);
assert.strictEqual(photoImportEnabled({ OPENAI_API_KEY: 'sk-test' }), true);
assert.strictEqual(photoImportEnabled({ GEMINI_API_KEY: 'gem-test' }), true);
assert.strictEqual(photoImportEnabled({ OPENAI_API_KEY: 'sk-test', TEAM_PHOTO_IMPORT: '0' }), false);
assert.deepStrictEqual(parseExtractedJson('[{"title":"Buy milk"},{"title":"Call pharmacy"}]').map((t) => t.title), ['Buy milk', 'Call pharmacy']);
(async () => {
  try {
    await extractTasksFromImage({ imageBase64: 'abc', mimeType: 'image/png', env: {} });
    throw new Error('photo import should fall back without a key');
  } catch (e) {
    assert.strictEqual(e.code, 'PHOTO_IMPORT_UNAVAILABLE');
  }
  const extracted = await extractTasksFromImage({
    imageBase64: 'abc', mimeType: 'image/png', env: { OPENAI_API_KEY: 'sk-test' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '[{"title":"Renew passport"}]' } }] }) }),
  });
  assert.deepStrictEqual(extracted.map((t) => t.title), ['Renew passport']);
  try {
    await extractTasksFromImage({
      imageBase64: 'abc', mimeType: 'image/svg+xml', env: { OPENAI_API_KEY: 'sk-test' },
      fetchImpl: async () => { throw new Error('unsupported photo type must not be sent'); },
    });
    throw new Error('unsupported photo type should be rejected');
  } catch (e) {
    assert.strictEqual(e.code, 'BAD_REQUEST');
  }
  console.log('team personal + notify flag tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
