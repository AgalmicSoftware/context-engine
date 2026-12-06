import assert from 'node:assert/strict';
import test from 'node:test';

import { Wallet } from 'ethers';
import { loadWorkerCanonicalResultsAnalysisSource } from './resultsAnalysisGeneration.js';
import { countResultsScanRows } from './resultsScanRowCount.js';
import { answerStoreIndex, routeSessionAnswers } from './answerStoreBinding.js';
import { callAnswerStore } from './answerStore.js';
import { getStorageIndexBinding } from './storageKvBindings.js';
import {
  SESSION_ID, SLUG, createDurableStorage, createMemoryKv, createSessionEnv, fetchWorker, login, makeRequest, readJson, signedAdminRequest, uploadJson, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { sha256Hex } from '../shared/deployHelperCore.mjs';
import { signToken } from './tokenSigning.js';
import { readAuthorizationEpoch } from './authorizationScopeFreshness.js';
import { persistAuthTokenRecord } from './authTokenClaims.js';
import { collectSessionFidelityData, scoreFidelityOverview } from '../../shared/agentFidelity.mjs';

// A session whose config says `answerStore: 'coordinator-v1'` keeps answers in
// its coordinator; every other session keeps them in KV exactly as before.
// Each test here names its format, whatever CE_TEST_ANSWER_STORE says.
const COORDINATOR = { answerStore: 'coordinator-v1' };
const KV = { answerStore: undefined };
const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const answer = (questionID, value = 'Agree') => ({ questionID, answer: { value, encrypted: false }, ...session });
const ANSWER_KEYS = `ce-storage:${SLUG}:responses:`;
const PAYLOAD_KEYS = `ce-storage-payload:${SLUG}:`;

const setup = async (format, { questions = 2 } = {}) => {
  const calls = [];
  const created = createSessionEnv({ configOverrides: format, onCoordinatorFetch: (request) => calls.push(new URL(request.url).pathname) });
  // These tests sign more admin actions a minute than a person does.
  const env = withoutNonceLimit(created.env);
  const adminToken = await login({ env, wallet: created.admin });
  const questionIds = Array.from({ length: questions }, (_, index) => `q-${index}`);
  for (const id of questionIds) {
    assert.equal((await uploadJson({ env, token: adminToken, resource: 'questions', data: { id, type: 'binary', prompt: `Statement ${id}`, ...session } })).status, 200);
  }
  const person = async () => {
    const wallet = Wallet.createRandom();
    const token = await login({ env, wallet });
    return { token, address: wallet.address.toLowerCase(),
      answer: async (questionID, value) => {
        const stored = await uploadJson({ env, token, resource: 'responses', data: answer(questionID, value) });
        assert.equal(stored.status, 200, JSON.stringify(stored.body));
        return stored.body.id;
      } };
  };
  const get = (path, token) => fetchWorker(makeRequest(path, { token }), env).then(readJson);
  const post = (path, body, token) => fetchWorker(makeRequest(path, { method: 'POST', body, token }), env).then(readJson);
  const kvKeys = (prefix) => [...env.CE_STORAGE_INDEX_KV.values.keys()].filter((key) => key.startsWith(prefix));
  const sessionStorage = async () => created.storages.get(`memory:${await sha256Hex(`session-config:${SLUG}`)}`);
  return { ...created, calls, questionIds, person, get, post, kvKeys, sessionStorage,
    // A valid full config, as the admin page sends it, with the given changes.
    setConfig: (changes) => signedAdminRequest({ env, wallet: created.admin, action: 'set-config', body: { config: {
      ...created.config,
      sessionModeProfile: { ...created.config.sessionModeProfile, preset: 'custom', export: { scope: 'all_session' },
        results: { ...created.config.sessionModeProfile.results,
          exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } } },
      ...changes,
    } } }) };
};
const answerCalls = (calls) => calls.filter((path) => path.startsWith('/session-config/answers/'));

test('a coordinator session’s answers are never in KV, and its routes answer in the same shapes as a KV session’s', async () => {
  const shapes = {};
  for (const [name, format] of [['kv', KV], ['coordinator', COORDINATOR]]) {
    const s = await setup(format);
    const one = await s.person();
    const two = await s.person();
    const ids = [await one.answer('q-0'), await two.answer('q-0', 'Disagree'), await one.answer('q-1')];
    const list = await s.get('/storage/list?resource=responses&limit=100');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.items.map((item) => item.storageRef.id).sort(), [...ids].sort());
    const mine = await s.get('/storage/list?resource=responses&mine=true&limit=100', one.token);
    assert.deepEqual(mine.body.items.map((item) => item.storageRef.id).sort(), [ids[0], ids[2]].sort());
    assert.equal(mine.body.responder, one.address);
    const read = await s.get(`/storage/read?id=${ids[1]}`);
    assert.equal(read.body.answer.value, 'Disagree');
    const batch = await s.post('/storage/read-batch', { ids });
    assert.deepEqual(batch.body.items.map((item) => [item.id, item.status, JSON.parse(item.text).answer.value]),
      [[ids[0], 200, 'Agree'], [ids[1], 200, 'Disagree'], [ids[2], 200, 'Agree']]);
    assert.equal((await s.get('/storage/read?id=not-stored')).status, 404);
    // Questions stay in KV in both formats.
    assert.equal(s.kvKeys(`ce-storage:${SLUG}:questions:`).length, 2);
    shapes[name] = { list: Object.keys(list.body), mine: Object.keys(mine.body), item: Object.keys(list.body.items[0]),
      metadata: Object.keys(list.body.items[0].metadata), read: Object.keys(read.body), batch: Object.keys(batch.body.items[0]),
      kvAnswers: s.kvKeys(ANSWER_KEYS).length, kvPayloads: s.kvKeys(PAYLOAD_KEYS).length, answerCalls: answerCalls(s.calls).length };
  }
  const { kv, coordinator } = shapes;
  assert.deepEqual([kv.kvAnswers, kv.kvPayloads, kv.answerCalls], [3, 5, 0]);
  assert.deepEqual([coordinator.kvAnswers, coordinator.kvPayloads], [0, 2], 'only the two questions’ payloads');
  assert.ok(coordinator.answerCalls > 0);
  assert.deepEqual(kv.list, ['items', 'cursor', 'listComplete']);
  // The one addition: where a finished list ended, to ask later for what is newer.
  assert.deepEqual(coordinator.list, ['items', 'cursor', 'listComplete', 'resumeCursor']);
  assert.deepEqual(coordinator.mine, [...kv.mine.slice(0, 3), 'resumeCursor', ...kv.mine.slice(3)]);
  for (const part of ['item', 'metadata', 'read', 'batch']) assert.deepEqual(coordinator[part], kv[part], part);
});

test('a KV session is stored and served as before: the same keys, rows and list entries, and no answer store', async () => {
  const s = await setup(KV);
  const one = await s.person();
  const id = await one.answer('q-0');
  const kv = s.env.CE_STORAGE_INDEX_KV;
  assert.equal(getStorageIndexBinding(s.env), kv, 'the KV binding itself, with nothing in front of it');
  assert.equal(kv.answerStore, undefined);
  assert.deepEqual(answerCalls(s.calls), []);
  const row = JSON.parse(kv.values.get(`${ANSWER_KEYS}${id}`));
  assert.deepEqual(Object.keys(row), ['id', 'backend', 'resource', 'contentType', 'encrypted', 'gate', 'tags', 'groupIds', 'size', 'createdAt',
    'responder', 'payloadAccessMode', 'payloadAccessControl', 'storageLayer', 'answerQuestionId', 'answerSessionId']);
  assert.deepEqual({ ...row, createdAt: '', size: 0 }, { id, backend: 'cloudflare', resource: 'responses', contentType: 'application/json',
    encrypted: false, gate: '', tags: [], groupIds: [], size: 0, createdAt: '', responder: one.address, payloadAccessMode: 'public_read',
    payloadAccessControl: { gate: 'none', encryption: 'none' }, storageLayer: 'kv', answerQuestionId: 'q-0', answerSessionId: SESSION_ID });
  const payload = JSON.parse(kv.values.get(`${PAYLOAD_KEYS}${id}`));
  assert.deepEqual(Object.keys(payload), ['metadata', 'payloadBase64url']);
  assert.equal(JSON.stringify(payload.metadata), kv.values.get(`${ANSWER_KEYS}${id}`));
  assert.deepEqual(JSON.parse(Buffer.from(payload.payloadBase64url, 'base64url').toString()), answer('q-0'));
  assert.deepEqual((await kv.list({ prefix: ANSWER_KEYS })).keys,
    [{ name: `${ANSWER_KEYS}${id}`, metadata: { responder: one.address, questionId: 'q-0', sessionId: SESSION_ID, createdAt: row.createdAt } }]);
  // A list never offers a resume position, and a cursor is KV's own.
  for (let index = 0; index < 3; index += 1) await (await s.person()).answer('q-0');
  const page = await s.get('/storage/list?resource=responses&limit=2');
  assert.deepEqual([Object.keys(page.body), page.body.listComplete], [['items', 'cursor', 'listComplete'], false]);
  const rest = await s.get(`/storage/list?resource=responses&limit=100&cursor=${encodeURIComponent(page.body.cursor)}`);
  assert.deepEqual([Object.keys(rest.body), rest.body.items.length], [['items', 'cursor', 'listComplete'], 2]);
});

test('a reader who has every answer asks only for newer ones, and an unchanged session reads no answer row', async () => {
  const s = await setup(COORDINATOR);
  const one = await s.person();
  const first = [await one.answer('q-0'), await one.answer('q-1')];
  const all = await s.get('/storage/list?resource=responses&limit=100');
  assert.deepEqual(all.body.items.map((item) => item.storageRef.id), first, 'in the order stored');
  assert.equal(all.body.resumeCursor, '2');
  const storage = await s.sessionStorage();
  const resume = (cursor) => s.get(`/storage/list?resource=responses&limit=100&cursor=${cursor}`);
  await resume(all.body.resumeCursor);
  const before = storage.rows.read;
  s.calls.length = 0;
  const unchanged = await resume(all.body.resumeCursor);
  assert.deepEqual([unchanged.body.items, unchanged.body.listComplete, unchanged.body.resumeCursor], [[], true, '2']);
  assert.deepEqual(answerCalls(s.calls), ['/session-config/answers/list']);
  assert.equal(storage.rows.read - before, 0);
  const two = await s.person();
  const newer = await two.answer('q-0', 'Disagree');
  const delta = await resume(all.body.resumeCursor);
  assert.deepEqual([delta.body.items.map((item) => item.storageRef.id), delta.body.resumeCursor], [[newer], '3']);
  // Own answers resume the same way.
  const mine = await s.get('/storage/list?resource=responses&mine=true&limit=100', one.token);
  assert.equal(mine.body.items.length, 2);
  const later = await one.answer('q-0', 'Disagree');
  const mineDelta = await s.get(`/storage/list?resource=responses&mine=true&limit=100&cursor=${mine.body.resumeCursor}`, one.token);
  assert.deepEqual(mineDelta.body.items.map((item) => item.storageRef.id), [later]);
});

test('a person’s own answers among many others are read from their own index, and no one else’s', async () => {
  const s = await setup(COORDINATOR, { questions: 1 });
  for (let index = 0; index < 40; index += 1) await (await s.person()).answer('q-0');
  const me = await s.person();
  const mineId = await me.answer('q-0');
  const storage = await s.sessionStorage();
  await s.get('/storage/list?resource=responses&mine=true&limit=100', me.token);
  const before = storage.rows.read;
  const mine = await s.get('/storage/list?resource=responses&mine=true&limit=100', me.token);
  assert.deepEqual(mine.body.items.map((item) => [item.storageRef.id, item.metadata.responder]), [[mineId, me.address]]);
  assert.ok(storage.rows.read - before <= 3, `${storage.rows.read - before} rows read`);
  // On a session whose answers are private, the list still shows a person only their own.
  const closed = await setup({ ...COORDINATOR,
    sessionModeProfile: { ...createSessionEnv().config.sessionModeProfile, results: { visibility: 'participant_aggregate' } } }, { questions: 1 });
  const [a, b] = [await closed.person(), await closed.person()];
  const [aId] = [await a.answer('q-0'), await b.answer('q-0')];
  assert.deepEqual((await closed.get('/storage/list?resource=responses&limit=100', a.token)).body.items.map((item) => item.storageRef.id), [aId]);
  const visitor = await closed.get('/storage/list?resource=responses&limit=100');
  assert.deepEqual([visitor.status, visitor.body.reason], [403, 'private_response_owner_required']);
  assert.equal((await closed.get(`/storage/read?id=${aId}`, b.token)).status, 403);
  assert.equal((await closed.get(`/storage/read?id=${aId}`, a.token)).status, 200);
});

test('answers page 500 at a time, each page one call on the answer store', async () => {
  const s = await setup(COORDINATOR, { questions: 120 });
  for (let person = 0; person < 5; person += 1) {
    const p = await s.person();
    await Promise.all(s.questionIds.map((id) => p.answer(id)));
  }
  s.calls.length = 0;
  const first = await s.get('/storage/list?resource=responses&limit=500');
  assert.deepEqual([first.body.items.length, first.body.listComplete, first.body.resumeCursor], [500, false, undefined]);
  assert.deepEqual(answerCalls(s.calls), ['/session-config/answers/list']);
  const second = await s.get(`/storage/list?resource=responses&limit=500&cursor=${encodeURIComponent(first.body.cursor)}`);
  assert.deepEqual([second.body.items.length, second.body.listComplete, second.body.resumeCursor], [100, true, '600']);
  assert.equal(new Set([...first.body.items, ...second.body.items].map((item) => item.storageRef.id)).size, 600);
  assert.equal((await s.get('/storage/list?resource=responses&limit=1000')).body.items.length, 500);
});

test('AI builds and admin counts read the same answers from either format', async () => {
  const sources = {};
  for (const [name, format] of [['kv', KV], ['coordinator', COORDINATOR]]) {
    const s = await setup(format);
    const [a, b, c] = [await s.person(), await s.person(), await s.person()];
    await a.answer('q-0');
    await b.answer('q-0');
    await a.answer('q-0', 'Disagree');
    await a.answer('q-1');
    await c.answer('q-1', 'Disagree');
    const source = await loadWorkerCanonicalResultsAnalysisSource({ env: s.env, slug: SLUG, config: s.config });
    assert.equal(source.ok, true, JSON.stringify(source));
    sources[name] = { counts: source.counts, scan: await countResultsScanRows({ env: s.env, slug: SLUG, config: s.config }) };
  }
  assert.deepEqual(sources.coordinator, sources.kv);
  assert.deepEqual(sources.kv.counts.responseCount, 4, 'each person’s latest answer to each question');
});

test('the format is chosen before the first answer and never changes', async () => {
  // A Worker that can do this says so.
  const empty = await setup(KV);
  assert.ok((await empty.get('/capabilities')).body.features.includes('answer_store_coordinator_v1'));
  const wrong = await empty.setConfig({ answerStore: 'sql' });
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'answerStore must be "coordinator-v1", in a Worker-canonical session that stores on Cloudflare.']);
  // Set while the session has no answers: from then on answers go to the coordinator.
  const set = await empty.setConfig(COORDINATOR);
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal((await empty.get(`/session-config?slug=${SLUG}`)).body.config.answerStore, 'coordinator-v1');
  const one = await empty.person();
  const id = await one.answer('q-0');
  assert.deepEqual([empty.kvKeys(ANSWER_KEYS), empty.kvKeys(`${PAYLOAD_KEYS}${id}`)], [[], []]);
  assert.equal((await empty.get('/storage/list?resource=responses&limit=100')).body.items[0].storageRef.id, id);
  for (const change of [{ answerStore: 'kv' }, { answerStore: '' }, { answerStore: null }]) {
    const refused = await empty.setConfig({ ...change, configRevision: undefined });
    assert.deepEqual([refused.status, refused.body.error], [409, 'answerStore cannot be changed once it is set.'], JSON.stringify(change));
  }
  // Other settings still save, and a save that leaves the key out, as an older page's does, keeps it.
  const renamed = await empty.setConfig({ ...COORDINATOR, sessionName: 'Renamed', configRevision: undefined });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal((await empty.setConfig({ answerStore: undefined, sessionName: 'Renamed again', configRevision: undefined })).status, 200);
  await one.answer('q-1');
  assert.deepEqual(empty.kvKeys(ANSWER_KEYS), []);
  assert.equal((await empty.get('/storage/list?resource=responses&limit=100')).body.items.length, 2);
  assert.equal((await empty.setConfig({ answerStore: 'kv', configRevision: undefined })).status, 409);

  // A session that already has answers in KV keeps them there.
  const answered = await setup(KV);
  const kvId = await (await answered.person()).answer('q-0');
  const late = await answered.setConfig(COORDINATOR);
  assert.deepEqual([late.status, late.body.error], [409, 'answerStore can only be set before the session has answers.']);
  await (await answered.person()).answer('q-0');
  assert.equal(answered.kvKeys(ANSWER_KEYS).length, 2);
  assert.ok(answered.kvKeys(ANSWER_KEYS).includes(`${ANSWER_KEYS}${kvId}`));
  assert.deepEqual(answerCalls(answered.calls), []);
});

test('an answer the store cannot take is refused as retryable and stored once when sent again', async (t) => {
  const realNow = Date.now.bind(Date);
  let later = 0;
  t.mock.method(Date, 'now', () => realNow() + later);
  const s = await setup(COORDINATOR, { questions: 1 });
  const one = await s.person();
  const binding = s.env.CE_SESSION_COORDINATOR;
  let failing = true;
  s.env.CE_SESSION_COORDINATOR = { idFromName: binding.idFromName, get: (id) => ({ fetch: (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    return failing && new URL(request.url).pathname === '/session-config/answers/put'
      ? Promise.reject(Object.assign(new Error('Durable Object is overloaded.'), { overloaded: true }))
      : binding.get(id).fetch(request);
  } }) };
  const send = () => uploadJson({ env: s.env, token: one.token, resource: 'responses', data: answer('q-0'), requestId: 'request-1' });
  const refused = await send();
  assert.equal(refused.status, 503, JSON.stringify(refused.body));
  assert.equal(refused.body.reason, 'answer_store_unavailable');
  assert.deepEqual((await s.get('/storage/list?resource=responses&limit=100')).body.items, []);
  assert.deepEqual(s.kvKeys(ANSWER_KEYS), []);
  failing = false;
  // As after any failed write, the request id is held for its two-minute lease, then stores.
  assert.deepEqual([(await send()).status, (await send()).body.reason], [503, 'upload_in_progress']);
  later = 121_000;
  const stored = await send();
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  const again = await send();
  assert.deepEqual([again.status, again.body.id], [200, stored.body.id]);
  assert.deepEqual((await s.get('/storage/list?resource=responses&limit=100')).body.items.map((item) => item.storageRef.id), [stored.body.id]);
});

test('a KV session served beside a coordinator-format one is stored and read in KV as if alone', async () => {
  const s = await setup(KV);
  const before = await s.person();
  const first = await before.answer('q-0');
  // Another session on the same Worker keeps its answers in its coordinator.
  const calls = [];
  routeSessionAnswers(s.env, 'another-session', COORDINATOR, async (operation) => { calls.push(operation); return null; });
  assert.notEqual(getStorageIndexBinding(s.env), s.env.CE_STORAGE_INDEX_KV);
  const after = await s.person();
  const second = await after.answer('q-0', 'Disagree');
  assert.deepEqual(s.kvKeys(ANSWER_KEYS).sort(), [first, second].map((id) => `${ANSWER_KEYS}${id}`).sort());
  assert.equal(s.kvKeys(PAYLOAD_KEYS).length, 4);
  const list = await s.get('/storage/list?resource=responses&limit=100');
  assert.deepEqual([Object.keys(list.body), list.body.items.length], [['items', 'cursor', 'listComplete'], 2]);
  const mine = await s.get('/storage/list?resource=responses&mine=true&limit=100', after.token);
  assert.deepEqual(mine.body.items.map((item) => item.storageRef.id), [second]);
  assert.equal((await s.get(`/storage/read?id=${second}`)).body.answer.value, 'Disagree');
  assert.deepEqual((await s.post('/storage/read-batch', { ids: [first, second] })).body.items.map((item) => item.status), [200, 200]);
  assert.deepEqual([calls, answerCalls(s.calls)], [[], []], 'the other session’s store is never asked');
});

test('a restore target whose answers were all removed again is empty, and a later row is served from the store, not from an old list', async (t) => {
  const kv = createMemoryKv();
  const storage = createDurableStorage();
  const index = answerStoreIndex(kv, SLUG, (operation, payload) => callAnswerStore(storage, operation, payload));
  const metadata = (id) => JSON.stringify({ id, resource: 'responses', responder: '0xa' });
  for (const id of ['a', 'b']) await index.put(`${ANSWER_KEYS}${id}`, metadata(id), { metadata: { responder: '0xa' } });
  assert.equal((await index.list({ prefix: `ce-storage:${SLUG}:`, limit: 1 })).keys.length, 1);
  for (const id of ['a', 'b']) await index.delete(`${ANSWER_KEYS}${id}`);
  assert.deepEqual(await index.list({ prefix: `ce-storage:${SLUG}:`, limit: 1 }), { keys: [], list_complete: true, cursor: '', answerPosition: 2, answersRemoved: ['a', 'b'] });

  // A listed row is kept for the bulk get that follows, for seconds only.
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await index.put(`${ANSWER_KEYS}c`, metadata('c'), { metadata: { responder: '0xa' } });
  await index.list({ prefix: ANSWER_KEYS });
  await callAnswerStore(storage, 'remove', { id: 'c', index: true });
  now += 6000;
  assert.equal(await index.get(`${ANSWER_KEYS}c`), null);
});

// What Results needs to tell an agent's own answer from one its principal submitted from a review link, and to
// score the drafts: all of it is inside each answer's payload. An agent's answer carries `participant`
// (mcp/lib/records.mjs buildParticipantMarker); a review-link submission carries `interviewProvenance`, with the
// link packet's source, the draft and what was changed (surveyToolResponsePayloadController.ts).
test('an agent’s own answer and a principal’s review-link answer are stored whole and score the same in both formats', async () => {
  const marker = { kind: 'agent', modelId: 'model-a', modelIdSetBy: 'agent', platform: 'claude', platformSetBy: 'host', verification: 'self_reported' };
  const provenance = {
    version: 2, researchTier: 'full', predictionCondition: 'shown',
    source: { platform: 'claude', modelId: 'model-a', verification: 'self_reported', researchCoverage: { historyChatsUsed: 12, memoryItemsUsed: 3 } },
    originalPrediction: { answer: 'Agree', confidence: 0.8, evidence: 'They said so in March.' },
    predictionRevisions: [{ revision: 1, modelId: 'model-a', confidence: 0.8 }],
    finalSubmitted: { answer: 'Disagree' }, changedFields: ['answer'], userEditedFields: ['answer'], redactedFields: [],
    predictionComparison: { version: 2, original: { answer: 'Agree' }, submitted: { answer: 'Disagree' }, changedFields: ['answer'] },
    confidenceMeaning: 'keep', appliedAt: 1_765_000_000_000,
  };
  const own = { questionID: 'q-0', type: 'binary', answer: { value: 'Agree', encrypted: false }, additionalComments: 'As an agent.', participant: marker, ...session };
  const drafted = { questionID: 'q-0', type: 'binary', answer: { value: 'Disagree', encrypted: false }, interviewProvenance: provenance, ...session };
  const seen = {};
  for (const [name, format] of [['kv', KV], ['coordinator', COORDINATOR]]) {
    const s = await setup(format);
    const store = async (who, data) => {
      const stored = await uploadJson({ env: s.env, token: who.token, resource: 'responses', data });
      assert.equal(stored.status, 200, JSON.stringify(stored.body));
      return stored.body.id;
    };
    const [agent, principal] = [await s.person(), await s.person()];
    const ids = [await store(agent, own), await store(principal, drafted)];
    // The stored bytes are the submitted JSON, exactly.
    const storage = await s.sessionStorage();
    const stored = await Promise.all(ids.map(async (id) => JSON.parse(format === KV
      ? s.env.CE_STORAGE_INDEX_KV.values.get(`${PAYLOAD_KEYS}${id}`) : (await storage.get(`answers-v1:b:${id}`)).p).payloadBase64url));
    assert.deepEqual(stored.map((bytes) => Buffer.from(bytes, 'base64url').toString()), [JSON.stringify(own), JSON.stringify(drafted)]);
    // A session admin reads research material; Results is built from a list and its batch reads.
    const adminToken = await login({ env: s.env, wallet: s.admin });
    const list = await s.get('/storage/list?resource=responses&limit=100', adminToken);
    const batch = await s.post('/storage/read-batch', { ids: list.body.items.map((item) => item.storageRef.id) }, adminToken);
    const responder = new Map(list.body.items.map((item) => [item.storageRef.id, item.metadata.responder]));
    const rows = batch.body.items.map((item) => ({ responder: responder.get(item.id), questionId: 'q-0', response: item.text }));
    const texts = Object.fromEntries(batch.body.items.map((item) => [item.id === ids[0] ? 'own' : 'drafted', item.text]));
    assert.deepEqual([JSON.parse(texts.own), JSON.parse(texts.drafted)], [own, drafted]);
    // Anyone else is sent the answer without the draft's research material, as before.
    const publicRead = await s.get(`/storage/read?id=${ids[1]}`);
    assert.equal(publicRead.body.answer.value, 'Disagree');
    assert.equal(JSON.stringify(publicRead.body).includes('They said so in March.'), false);

    const questions = [{ id: 'q-0', type: 'binary', prompt: 'Statement q-0' }];
    const data = collectSessionFidelityData({ questions, payloads: rows });
    const named = (address) => (address === agent.address ? 'agent' : address === principal.address ? 'principal' : address);
    seen[name] = {
      texts,
      publicRead: publicRead.body,
      answers: data.answers.map((entry) => ({ ...entry, participantId: named(entry.participantId) })).sort((a, b) => a.participantId.localeCompare(b.participantId)),
      pairs: data.pairs.map((pair) => ({ ...pair, participantId: named(pair.participantId) })),
      drafts: data.drafts.map((draft) => ({ ...draft, participantId: named(draft.participantId) })),
      overview: scoreFidelityOverview({ questions, pairs: data.pairs, options: { minParticipants: 1 }, tables: ['byCondition', 'byPlatform'] }),
    };
  }
  assert.deepEqual(seen.coordinator, seen.kv);
  // The agent's own answer and the person's are told apart, and the person's draft is scored.
  assert.deepEqual(seen.kv.answers.map((entry) => [entry.participantId, entry.isAgent, entry.value]), [['agent', true, 'Agree'], ['principal', false, 'Disagree']]);
  assert.equal(seen.kv.pairs.length, 1);
  assert.deepEqual([seen.kv.pairs[0].participantId, seen.kv.pairs[0].origin, seen.kv.pairs[0].platform, seen.kv.pairs[0].modelId, seen.kv.pairs[0].condition,
    seen.kv.pairs[0].prediction, seen.kv.pairs[0].actual, seen.kv.pairs[0].confidence],
  ['principal', 'external_prefill', 'claude', 'model-a', 'shown', 'Agree', 'Disagree', 0.8]);
  assert.deepEqual(seen.kv.drafts.map((draft) => [draft.participantId, draft.answerChanged]), [['principal', true]]);
  assert.deepEqual([seen.kv.overview.coverage.predictions, seen.kv.overview.coverage.byOrigin, seen.kv.overview.coverage.excludedAgentPredictions], [1, { external_prefill: 1 }, 0]);
});

// "Only people who have answered can ask" reads each person's own receipt
// store, which both formats keep the same way: one read, never the answers.
test('the Session Agent admits someone only once their first answer is stored, in both formats', async () => {
  const everyone = { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] };
  for (const format of [KV, COORDINATOR]) {
    const s = await setup({ ...format, sessionAgent: { audiences: [{ who: everyone, answers: 'general' }], askersMustHaveAnswered: true } });
    // Signed in with the session's AI access, as the agent's askers are.
    const person = async () => {
      const wallet = Wallet.createRandom();
      const claims = { sub: wallet.address, slug: SLUG, sessionId: SESSION_ID, authzEpoch: readAuthorizationEpoch(s.config), scopes: { storage: true, ai: true },
        exp: Math.floor(Date.now() / 1000) + 3600, jti: crypto.randomUUID() };
      await persistAuthTokenRecord({ env: s.env, ...claims, ttlSeconds: 3600 });
      const token = await signToken(claims, s.env.TOKEN_HMAC_SECRET);
      return { token, answer: async (questionID) => assert.equal((await uploadJson({ env: s.env, token, resource: 'responses', data: answer(questionID) })).status, 200) };
    };
    const someone = await person();
    const other = await person();
    const status = async (token) => (await s.post('/session-agent/status', { sessionId: SESSION_ID, sessionSlug: SLUG }, token));
    const before = await status(someone.token);
    assert.deepEqual([before.status, before.body.on, before.body.answerFirst], [200, true, true], JSON.stringify(before.body));
    await someone.answer('q-0');
    s.calls.length = 0;
    const after = await status(someone.token);
    assert.deepEqual([after.status, after.body.answerFirst, after.body.answers], [200, undefined, 'general'], JSON.stringify(after.body));
    // Asked of the person's own receipt store, never of the answers.
    assert.ok(s.calls.includes('/upload-receipts/answered'));
    assert.equal(s.calls.filter((path) => path === '/session-config/answers/list' || path === '/session-config/answers/read').length, 0, s.calls.join(' '));
    // Someone else's answer admits no one but them.
    assert.equal((await status(other.token)).body.answerFirst, true);
  }
});
