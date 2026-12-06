import assert from 'node:assert/strict';
import test from 'node:test';

import { callAnswerStore, listAnswers, putAnswer, readAnswers, removeAnswer } from './answerStore.js';
import { createDurableStorage } from './sessionWorkerRuntimeFixture.mjs';

// The answer store on its own: the coordinator's ordered storage, with no Worker around it.
const row = (id, responder, extra = {}) => ({
  id,
  metadata: JSON.stringify({ id, resource: 'responses', responder, ...extra }),
  listMetadata: { responder, questionId: extra.questionId || 'q-1' },
  payload: JSON.stringify({ metadata: { id, resource: 'responses' }, payloadBase64url: Buffer.from(id).toString('base64url') }),
});
const ids = (page) => page.rows.map((entry) => entry.id);
const seeded = async (...rows) => {
  const storage = createDurableStorage();
  for (const entry of rows) await putAnswer(storage, entry);
  return storage;
};

test('answers list in the order they were first stored, each with a number that only rises', async () => {
  const storage = await seeded(row('c', '0xa'), row('a', '0xb'), row('b', '0xa'));
  const all = await listAnswers(storage, {});
  assert.deepEqual(ids(all), ['c', 'a', 'b']);
  assert.deepEqual(all.rows.map((entry) => entry.seq), [1, 2, 3]);
  assert.deepEqual([all.last, all.complete, all.removed], [3, true, []]);
  assert.deepEqual(all.rows[0].lm, { responder: '0xa', questionId: 'q-1' });
  assert.equal(JSON.parse(all.rows[0].m).responder, '0xa');
});

test('pages follow one another with no answer twice or missing, and a full last page ends the list', async () => {
  const storage = await seeded(...Array.from({ length: 6 }, (_, index) => row(`r${index}`, '0xa')));
  const first = await listAnswers(storage, { limit: 4 });
  assert.deepEqual([ids(first), first.complete, first.last], [['r0', 'r1', 'r2', 'r3'], false, 4]);
  const second = await listAnswers(storage, { after: first.last, limit: 2 });
  assert.deepEqual([ids(second), second.complete, second.last], [['r4', 'r5'], true, 6]);
});

test('storing an id again is the same answer: it keeps its place and takes the new content', async () => {
  const storage = await seeded(row('a', '0xa'), row('b', '0xa'));
  const again = await putAnswer(storage, row('a', '0xa', { note: 'edited' }));
  assert.equal(again.seq, 1);
  const all = await listAnswers(storage, {});
  assert.deepEqual(ids(all), ['a', 'b']);
  assert.equal(JSON.parse(all.rows[0].m).note, 'edited');
  // Three keys an answer, however often it is stored.
  assert.equal((await storage.list({ prefix: 'answers-v1:' })).size, 6);
});

test('a payload and its index entry may arrive separately, in either order', async () => {
  const storage = createDurableStorage();
  const { id, metadata, listMetadata, payload } = row('a', '0xa');
  await putAnswer(storage, { id, payload });
  assert.deepEqual(ids(await listAnswers(storage, {})), [], 'not listed until it has its index entry');
  assert.deepEqual(await readAnswers(storage, { ids: [id], payloadIds: [id] }), { index: { a: null }, payloads: { a: payload } });
  await putAnswer(storage, { id, metadata, listMetadata });
  assert.deepEqual(ids(await listAnswers(storage, {})), ['a']);
  assert.deepEqual(await readAnswers(storage, { ids: [id, 'none'], payloadIds: [id, 'none'] }),
    { index: { a: metadata, none: null }, payloads: { a: payload, none: null } });
});

test('one person’s answers are read from their own index, in order, passing over everyone else’s', async () => {
  const storage = createDurableStorage();
  for (let index = 0; index < 300; index += 1) await putAnswer(storage, row(`other${index}`, `0x${index.toString(16).padStart(40, '0')}`));
  await putAnswer(storage, row('mine1', '0xAbC'));
  await putAnswer(storage, row('other-last', '0xdef'));
  await putAnswer(storage, row('mine2', '0xabc'));
  const before = storage.rows.read;
  const mine = await listAnswers(storage, { responder: '0xABC' });
  assert.deepEqual([ids(mine), mine.complete], [['mine1', 'mine2'], true]);
  assert.equal(storage.rows.read - before, 4, 'two index rows and the two answers they name');
  assert.deepEqual(ids(await listAnswers(storage, { responder: '0xabc', after: 301 })), ['mine2']);
  assert.deepEqual(ids(await listAnswers(storage, { responder: '0x999' })), []);
});

test('a reader who has everything asks for what is newer, and an unchanged session reads no row', async () => {
  const storage = await seeded(row('a', '0xa'), row('b', '0xb'));
  const { last } = await listAnswers(storage, {});
  const before = storage.rows.read;
  const nothing = await listAnswers(storage, { after: last });
  assert.deepEqual([nothing.rows, nothing.removed, nothing.last, nothing.complete], [[], [], last, true]);
  assert.equal(storage.rows.read - before, 0);
  await putAnswer(storage, row('c', '0xa'));
  const newer = await listAnswers(storage, { after: last });
  assert.deepEqual([ids(newer), newer.last], [['c'], 3]);
});

test('a removed answer leaves the list, tells readers who had it, and its number is never used again', async () => {
  const storage = await seeded(row('a', '0xa'), row('b', '0xa'), row('c', '0xa'));
  const had = await listAnswers(storage, {});
  assert.deepEqual(await removeAnswer(storage, { id: 'c', index: true, payload: true }), { found: true });
  assert.deepEqual(await removeAnswer(storage, { id: 'c', index: true, payload: true }), { found: false });
  assert.deepEqual(ids(await listAnswers(storage, {})), ['a', 'b']);
  assert.deepEqual(ids(await listAnswers(storage, { responder: '0xa' })), ['a', 'b']);
  assert.deepEqual(await readAnswers(storage, { ids: ['c'], payloadIds: ['c'] }), { index: { c: null }, payloads: { c: null } });
  // A reader that listed before the removal learns of it from the start of the list.
  const all = await listAnswers(storage, {});
  assert.deepEqual([all.removed, all.last], [['c'], had.last]);
  // The last number went to the removed answer; the next answer still gets a higher one.
  assert.equal((await putAnswer(storage, row('d', '0xa'))).seq, 4);
  const delta = await listAnswers(storage, { after: had.last });
  assert.deepEqual([ids(delta), delta.removed], [['d'], []]);
  // Stored again after removal, an id is a new entry at the end.
  assert.equal((await putAnswer(storage, row('c', '0xa'))).seq, 5);
  assert.deepEqual(ids(await listAnswers(storage, {})), ['a', 'b', 'd', 'c']);
});

test('removing only the index entry keeps the payload, and only the payload keeps the entry', async () => {
  const storage = await seeded(row('a', '0xa'), row('b', '0xa'));
  await removeAnswer(storage, { id: 'a', index: true });
  assert.equal((await readAnswers(storage, { payloadIds: ['a'] })).payloads.a, row('a', '0xa').payload);
  await removeAnswer(storage, { id: 'b', payload: true });
  assert.deepEqual(ids(await listAnswers(storage, {})), ['b']);
  assert.equal((await readAnswers(storage, { payloadIds: ['b'] })).payloads.b, null);
});

test('an answer stored again under another person moves to that person’s index', async () => {
  const storage = await seeded(row('a', '0xa'));
  await putAnswer(storage, row('a', '0xb'));
  assert.deepEqual(ids(await listAnswers(storage, { responder: '0xa' })), []);
  assert.deepEqual(ids(await listAnswers(storage, { responder: '0xb' })), ['a']);
});

test('answers stored at once each get their own number', async () => {
  const storage = createDurableStorage();
  const stored = await Promise.all(Array.from({ length: 50 }, (_, index) => putAnswer(storage, row(`r${index}`, '0xa'))));
  assert.deepEqual(stored.map((entry) => entry.seq).sort((a, b) => a - b), Array.from({ length: 50 }, (_, index) => index + 1));
  assert.equal((await listAnswers(storage, {})).rows.length, 50);
});

test('a failed store changes nothing', async () => {
  const storage = await seeded(row('a', '0xa'));
  const put = storage.transaction;
  storage.transaction = (callback) => put((inner) => callback({ ...inner, put: async (key, value) => {
    if (key.startsWith('answers-v1:b:')) throw new Error('storage failed');
    return inner.put(key, value);
  } }));
  await assert.rejects(putAnswer(storage, row('b', '0xa')), /storage failed/);
  storage.transaction = put;
  assert.deepEqual(ids(await listAnswers(storage, {})), ['a']);
  assert.equal((await storage.list({ prefix: 'answers-v1:' })).size, 3);
});

test('payload listings page through every stored payload, for a backup', async () => {
  const storage = await seeded(...Array.from({ length: 5 }, (_, index) => row(`r${index}`, '0xa')));
  await removeAnswer(storage, { id: 'r1', payload: true });
  const first = await callAnswerStore(storage, 'list-payloads', { limit: 3 });
  assert.deepEqual([first.ids, first.complete], [['r0', 'r2'], false]);
  const second = await callAnswerStore(storage, 'list-payloads', { after: first.last, limit: 3 });
  assert.deepEqual([second.ids, second.complete], [['r3', 'r4'], true]);
});

test('a malformed call is refused and stores nothing', async () => {
  const storage = createDurableStorage();
  for (const [operation, payload] of [
    ['put', { id: '', metadata: '{}' }],
    ['put', { id: 'a' }],
    ['put', { id: 'a', metadata: { not: 'text' } }],
    ['put', { id: 'x'.repeat(201), metadata: '{}' }],
    ['remove', {}],
    ['read', { ids: 'a' }],
    ['read', { ids: Array.from({ length: 501 }, (_, index) => `r${index}`) }],
    ['drop-everything', {}],
  ]) assert.equal(await callAnswerStore(storage, operation, payload), null, operation);
  assert.equal((await storage.list({ prefix: '' })).size, 0);
  // Limits are clamped, never refused.
  assert.equal((await callAnswerStore(storage, 'list', { limit: 1e9, after: -5 })).complete, true);
});

test('a log of nothing but removed answers lists as empty and finished, whatever the page size', async () => {
  const storage = await seeded(row('a', '0xa'), row('b', '0xa'), row('c', '0xa'));
  for (const id of ['a', 'b', 'c']) await removeAnswer(storage, { id, index: true, payload: true });
  for (const limit of [1, 2, 1000]) {
    const page = await listAnswers(storage, { limit });
    assert.deepEqual([page.rows, page.complete, page.last], [[], true, 3], String(limit));
  }
  // Removed answers between live ones do not shorten a page.
  for (const id of ['d', 'e', 'f', 'g']) await putAnswer(storage, row(id, '0xa'));
  await removeAnswer(storage, { id: 'e', index: true, payload: true });
  const first = await listAnswers(storage, { limit: 2 });
  assert.deepEqual([ids(first), first.complete], [['d', 'f'], false]);
  const rest = await listAnswers(storage, { after: first.last, limit: 2 });
  assert.deepEqual([ids(rest), rest.complete], [['g'], true]);
});

test('ids as long as storage allows are stored and read', async () => {
  const storage = createDurableStorage();
  const id = 'x'.repeat(161);
  assert.deepEqual(await callAnswerStore(storage, 'put', row(id, '0xa')), { seq: 1 });
  assert.equal((await callAnswerStore(storage, 'read', { ids: [id] })).index[id], row(id, '0xa').metadata);
  assert.deepEqual(await callAnswerStore(storage, 'remove', { id, index: true, payload: true }), { found: true });
});
