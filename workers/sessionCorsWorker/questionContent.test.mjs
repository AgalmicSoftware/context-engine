import assert from 'node:assert/strict';
import test from 'node:test';

import { Wallet, id as hashText } from 'ethers';
import {
  APP_ORIGIN, SESSION_ID, SLUG, createSessionEnv, fetchWorker, login, makeRequest, readJson, signedAdminRequest, uploadJson, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { createQuestionIdDerivation, newQuestionId } from '../../shared/questions/questionId.mjs';
import { isStorageResourceId } from './storageUploadValidation.js';
import { writeStorageResourceHidden } from './storageResourceOwnership.js';

// A session made with `questionIds: 'random'` gives its questions random ids
// and tells a repeated question by its content hash. Every other session
// derives ids from content and is stored exactly as before.
const RANDOM = { questionIds: 'random' };
const { questionContentHash } = createQuestionIdDerivation({ utils: { id: hashText } });
const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const question = (prompt, more = {}) => ({ id: newQuestionId(), type: 'binary', prompt, ...session, ...more });
const OWNER_KEYS = `ce-storage-owner:${SLUG}:questions:`;

// A valid full config, as the admin page sends it, with the given changes.
const fullConfig = (config, changes) => ({
  ...config,
  sessionModeProfile: { ...config.sessionModeProfile, preset: 'custom', export: { scope: 'all_session' },
    results: { ...config.sessionModeProfile.results,
      exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } } },
  ...changes,
});
const setup = async (overrides = {}) => {
  const created = createSessionEnv({ configOverrides: overrides });
  const env = withoutNonceLimit(created.env);
  const person = async (wallet = Wallet.createRandom()) => {
    const token = await login({ env, wallet });
    return { token, address: wallet.address.toLowerCase(), add: (data, body) => body
      ? fetchWorker(makeRequest('/storage/upload', { method: 'POST', token, body: { data, contentType: 'application/json', resource: 'questions', ...body } }), env).then(readJson)
      : uploadJson({ env, token, resource: 'questions', data }) };
  };
  const storedConfig = async () => (await fetchWorker(makeRequest(`/session-config?slug=${SLUG}`), env).then(readJson)).body.config;
  const kv = env.CE_STORAGE_INDEX_KV.values;
  return { ...created, env, person, storedConfig, kv, asAdmin: () => person(created.admin),
    listed: async () => (await fetchWorker(makeRequest('/storage/list?resource=questions&limit=100'), env).then(readJson)).body.items.length,
    setConfig: (changes) => signedAdminRequest({ env, wallet: created.admin, action: 'set-config', body: { config: fullConfig(created.config, changes) } }) };
};

test('the kind of question ID is chosen as the session is made and never changes', async () => {
  const made = await setup();
  assert.ok((await fetchWorker(makeRequest('/capabilities'), made.env).then(readJson)).body.features.includes('question_ids_random_v1'));
  // Nothing is stored for this session yet: the save that creates it chooses.
  made.env.GROUP_KV.values.clear();
  Object.assign(made.env, { ADMIN_TRUSTED_ORIGINS: APP_ORIGIN, BOOTSTRAP_ADMIN_ADDRESS: made.admin.address });
  const wrong = await made.setConfig({ questionIds: 'hash' });
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'questionIds must be "random", in a Worker-canonical session that stores on Cloudflare.']);
  const set = await made.setConfig(RANDOM);
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal((await made.storedConfig()).questionIds, 'random');
  for (const change of [{ questionIds: 'hash' }, { questionIds: '' }, { questionIds: null }]) {
    const refused = await made.setConfig({ ...change, configRevision: undefined });
    assert.deepEqual([refused.status, refused.body.error], [409, 'questionIds cannot be changed once it is set.'], JSON.stringify(change));
  }
  // Other settings still save, and a save that leaves the key out, as an older page's does, keeps it.
  assert.equal((await made.setConfig({ ...RANDOM, sessionName: 'Renamed', configRevision: undefined })).status, 200);
  assert.equal((await made.setConfig({ sessionName: 'Renamed again', configRevision: undefined })).status, 200);
  assert.equal((await made.storedConfig()).questionIds, 'random');

  // A deployment seeds a session's config before the page's first save: that save still chooses.
  const seeded = await setup();
  assert.equal((await seeded.setConfig({ ...RANDOM, configRevision: undefined })).status, 200);
  assert.equal((await seeded.storedConfig()).questionIds, 'random');

  // A request that comes too late is left out, and the rest of the save goes through: a session that has a
  // question, or that has been saved before, keeps deriving its ids.
  const asked = await setup();
  assert.equal((await (await asked.asAdmin()).add({ id: 'q-0', type: 'binary', prompt: 'Asked already', ...session })).status, 200);
  const saved = await setup();
  assert.equal((await saved.setConfig({ sessionName: 'Saved', configRevision: undefined })).status, 200);
  for (const existing of [asked, saved]) {
    const late = await existing.setConfig({ ...RANDOM, sessionName: 'Later', configRevision: undefined });
    assert.equal(late.status, 200, JSON.stringify(late.body));
    const config = await existing.storedConfig();
    assert.deepEqual([config.sessionName, config.questionIds], ['Later', undefined]);
  }
});

test('a session with random question IDs refuses a second readable question that says the same', async () => {
  const s = await setup(RANDOM);
  const [author, other, admin] = [await s.person(), await s.person(), await s.asAdmin()];
  const first = question('Same words.');
  const contentHash = questionContentHash(first);
  assert.equal((await author.add({ ...first, contentHash })).status, 200);
  assert.equal(JSON.parse(s.kv.get(`${OWNER_KEYS}${first.id}`)).contentHash, contentHash);
  const claimKey = `${OWNER_KEYS}content:${contentHash}`;
  assert.equal(JSON.parse(s.kv.get(claimKey)).questionId, first.id);
  // A backup carries owner records; this one passes as one.
  assert.equal(isStorageResourceId(claimKey.slice(OWNER_KEYS.length)), true);

  // The same content under a new id: another author, the same author, and one who sends no hash of their own.
  for (const [who, data] of [[other, { ...question('  same WORDS. '), contentHash }], [author, { ...question('Same words.'), contentHash }], [other, question('Same words.')]]) {
    const again = await who.add(data);
    assert.deepEqual([again.status, again.body.reason, again.body.questionId], [409, 'question_content_exists', first.id], JSON.stringify(again.body));
  }
  // KV can say "not there" for a minute after a write; the session's coordinator still knows.
  const read = s.env.CE_STORAGE_INDEX_KV.get;
  s.env.CE_STORAGE_INDEX_KV.get = async (key, ...rest) => (String(key).includes(':questions:content:') ? null : read.call(s.env.CE_STORAGE_INDEX_KV, key, ...rest));
  const raced = await other.add(question('Same words.'));
  assert.deepEqual([raced.status, raced.body.reason, raced.body.questionId], [409, 'question_content_exists', first.id]);
  s.env.CE_STORAGE_INDEX_KV.get = read;
  assert.equal(await s.listed(), 1);
  // The same lag on a new question's owner record: reworded and sent again at once, it is still
  // told as a stored question whose wording changed, and its first wording stays claimed.
  const fresh = question('Just published.');
  assert.equal((await author.add(fresh)).status, 200);
  s.env.CE_STORAGE_INDEX_KV.get = async (key, ...rest) => (String(key) === `${OWNER_KEYS}${fresh.id}` ? null : read.call(s.env.CE_STORAGE_INDEX_KV, key, ...rest));
  const rewordedAtOnce = await author.add({ ...fresh, prompt: 'Just reworded.' });
  assert.deepEqual([rewordedAtOnce.status, rewordedAtOnce.body.reason], [400, 'question_content_changed'], JSON.stringify(rewordedAtOnce.body));
  assert.equal((await author.add(fresh)).status, 200, 'the same wording may be sent again');
  s.env.CE_STORAGE_INDEX_KV.get = read;
  assert.equal(JSON.parse(s.kv.get(`${OWNER_KEYS}${fresh.id}`)).contentHash, questionContentHash(fresh));
  // Two stored versions of the new question, none of them the reworded one.
  assert.equal(await s.listed(), 3);

  // Its author may store the same question again, and other content is free.
  assert.equal((await author.add({ ...first, contentHash })).status, 200);
  assert.equal((await other.add(question('Other words.'))).status, 200);

  // A later version keeps the first version's hash, so readers can tell that the wording changed.
  const reworded = { ...first, prompt: 'Changed words.' };
  const mismatch = await admin.add({ ...reworded, contentHash: questionContentHash(reworded) });
  assert.deepEqual([mismatch.status, mismatch.body.reason], [400, 'question_content_changed']);
  assert.equal((await admin.add({ ...reworded, contentHash })).status, 200);
  // The first wording still belongs to the first question.
  assert.equal((await other.add(question('Same words.'))).status, 409);

  // A hidden question keeps its wording, and the refusal says so.
  await writeStorageResourceHidden({ index: s.env.CE_STORAGE_INDEX_KV, slug: SLUG, resource: 'questions', resourceId: first.id, hidden: true, actor: admin.address });
  const hidden = await other.add(question('Same words.'));
  assert.deepEqual([hidden.status, hidden.body.reason, hidden.body.questionId, hidden.body.hidden], [409, 'question_content_exists', first.id, true]);
  assert.match(hidden.body.error, /hid a question with this content/);

  // A hash that is not the content's, and an id of another shape, are refused.
  const lied = await other.add({ ...question('New words.'), contentHash });
  assert.deepEqual([lied.status, lied.body.reason], [400, 'question_content_hash_invalid']);
  assert.equal((await other.add({ ...question('Short id.'), id: 'q-1' })).status, 400);
});

test('locked questions, and ones kept to a group, claim no content', async () => {
  const s = await setup(RANDOM);
  const [author, other] = [await s.person(), await s.person()];
  const locked = (more = {}) => question('[encrypted]', { promptEncrypted: true, encryption: { scheme: 'test' }, ...more });
  assert.equal((await author.add(locked())).status, 200);
  assert.equal((await other.add(locked())).status, 200);
  const hashed = await other.add(locked({ contentHash: questionContentHash({ type: 'binary', prompt: 'A guess' }) }));
  assert.deepEqual([hashed.status, hashed.body.error], [400, 'A locked question carries no content hash.']);
  // Wording only a group may read: a refusal would tell anyone else that a guess was right.
  const kept = await author.add(question('For the board only.'), { groupIds: ['board'] });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.deepEqual(JSON.parse(s.kv.get(`ce-storage:${SLUG}:questions:${kept.body.id}`)).groupIds, ['board']);
  assert.equal((await other.add(question('For the board only.'), { groupIds: ['board'] })).status, 200);
  assert.deepEqual([...s.kv.keys()].filter((key) => key.startsWith(`${OWNER_KEYS}content:`)), []);
  // The same wording asked of everyone is then an ordinary first question.
  assert.equal((await other.add(question('For the board only.'))).status, 200);
  assert.equal((await author.add(question('For the board only.'))).status, 409);
});

test('a session without the setting stores questions exactly as before', async () => {
  const s = await setup();
  const [author, other] = [await s.person(), await s.person()];
  // Ids of any accepted shape, the same content under two ids, and a contentHash field nobody checks.
  for (const [who, data] of [[author, { id: 'q-0', type: 'binary', prompt: 'Same words.', ...session }],
    [other, { id: 'q-1', type: 'binary', prompt: 'Same words.', contentHash: 'anything', ...session }]]) {
    assert.equal((await who.add(data)).status, 200);
  }
  const owners = [...s.kv.keys()].filter((key) => key.startsWith(OWNER_KEYS)).sort();
  assert.deepEqual(owners, [`${OWNER_KEYS}q-0`, `${OWNER_KEYS}q-1`]);
  assert.deepEqual(Object.keys(JSON.parse(s.kv.get(owners[0]))), ['version', 'resource', 'resourceId', 'uploader', 'storageRefId', 'createdAt']);
  // Another author's id is still refused as it always was.
  const taken = await other.add({ id: 'q-0', type: 'binary', prompt: 'Same words.', ...session });
  assert.deepEqual([taken.status, taken.body.reason], [409, 'storage_resource_id_owned']);
});
