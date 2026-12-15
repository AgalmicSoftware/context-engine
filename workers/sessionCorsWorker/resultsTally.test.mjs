import assert from 'node:assert/strict';
import test from 'node:test';

import { createAgentEnvironment } from './agent/authority.mjs';
import { issueAgentCredential } from './agent/agentCredentials.mjs';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';
import { persistAgentProposedQuestion } from './agent/agentQuestionProposals.mjs';
import { createAgentStorage } from './agent/storage.mjs';
import { callAnswerStore } from './answerStore.js';
import { buildDebateAtlas } from './debateAtlasBuild.js';
import { generateResultsAnalysisDraft, loadWorkerCanonicalResultsAnalysisSource } from './resultsAnalysisGeneration.js';
import { buildRiskMatrix } from './riskMatrixBuild.js';
import { TALLY_PREPARING, foldSessionTally, loadTallyResultsSource } from './resultsTally.js';
import { readMemberAnswers, TOO_MUCH_STORED } from './sessionAgentRoute.js';
import { storageIndexPutOptions } from './storageRouteExecution.js';
import { RESULTS_ANALYSIS_SCAN_LIMITS } from './storageScanBudget.js';
import {
  ANSWER_STORE, SESSION_ID, SLUG, WORKER_ORIGIN, buildPublicSessionConfig, createSessionEnv, fetchWorker, login, makeRequest, readJson, signedAdminRequest, uploadJson, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { sha256Hex } from '../shared/deployHelperCore.mjs';
import { countChoices } from '../../shared/sessionAgent.mjs';

// A session whose coordinator keeps its answers, and which the whole read
// refuses for size, is read from a running tally. These tests name their
// format, whatever CE_TEST_ANSWER_STORE says.
const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const encoder = new TextEncoder();
const address = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const QUESTIONS = [
  { id: 'q-bin', type: 'binary', prompt: 'A statement' },
  { id: 'q-multi', type: 'multichoice', prompt: 'Pick some', options: ['A', 'B', 'C'] },
  { id: 'q-rate', type: 'rating', prompt: 'Rate it' },
  { id: 'q-free', type: 'freeform', prompt: 'Say why' },
  { id: 'q-hidden', type: 'binary', prompt: 'A hidden statement' },
];

const setup = async ({ questions = QUESTIONS, config = {} } = {}) => {
  const calls = [];
  const created = createSessionEnv({
    configOverrides: { answerStore: 'coordinator-v1', BLOCKED_QUESTION_IDS: ['q-hidden'], ...config },
    onCoordinatorFetch: (request) => calls.push(new URL(request.url).pathname),
  });
  const env = withoutNonceLimit(created.env);
  const adminToken = await login({ env, wallet: created.admin });
  for (const question of questions) {
    assert.equal((await uploadJson({ env, token: adminToken, resource: 'questions', data: { ...question, ...session } })).status, 200);
  }
  const objectId = `memory:${await sha256Hex(`session-config:${SLUG}`)}`;
  const storage = created.storages.get(objectId);
  let stored = 0;
  // An answer written straight into the coordinator's store, as an upload stores one.
  const seed = async ({ responder, questionId, value, additional, at, metadata = {}, payload = {} }) => {
    stored += 1;
    const id = `seed-${String(stored).padStart(7, '0')}`;
    const body = { questionID: questionId, answer: { value, encrypted: false },
      ...(additional ? { additional: { value: additional, encrypted: false } } : {}), ...session, ...payload };
    const bytes = encoder.encode(JSON.stringify(body));
    const record = {
      id, backend: 'cloudflare', resource: 'responses', contentType: 'application/json', encrypted: false, gate: '', tags: [], groupIds: [],
      size: bytes.length, createdAt: new Date(Date.UTC(2026, 0, 1) + (at ?? stored) * 1000).toISOString(), responder,
      payloadAccessMode: 'public_read', payloadAccessControl: { gate: 'none', encryption: 'none' }, storageLayer: 'kv',
      answerQuestionId: questionId, answerSessionId: SESSION_ID, ...metadata,
    };
    assert.ok(await callAnswerStore(storage, 'put', { id, metadata: JSON.stringify(record), listMetadata: storageIndexPutOptions(record)?.metadata ?? null,
      payload: JSON.stringify({ metadata: record, payloadBase64url: Buffer.from(bytes).toString('base64url') }) }));
    return id;
  };
  const tallyKeys = async () => [...(await storage.list({ prefix: 'tally-v1:' })).keys()];
  const whole = (extra = {}) => loadWorkerCanonicalResultsAnalysisSource({ env, slug: SLUG, config: created.config, ...extra });
  // The tally's source with everything sampled, folded to the end first.
  const tallied = (extra = {}) => loadTallyResultsSource({ env, slug: SLUG, config: created.config, perQuestion: 500, steps: 1000, ...extra });
  return { ...created, env, calls, storage, seed, tallyKeys, whole, tallied, coordinator: () => created.coordinators.get(objectId) };
};

// Every case the whole read treats specially, each stored as its own person.
const seedPrivacyCases = async ({ seed }) => {
  const ids = {};
  // Replaced: the newer answer counts.
  await seed({ responder: address(1), questionId: 'q-bin', value: 'Agree' });
  ids.replaced = await seed({ responder: address(1), questionId: 'q-bin', value: 'Disagree' });
  // A newer invalid answer withdraws the older one and stays out itself.
  await seed({ responder: address(2), questionId: 'q-bin', value: 'Agree' });
  await seed({ responder: address(2), questionId: 'q-bin', value: 'Sideways' });
  // A newer answer limited to a group withdraws the older public one.
  await seed({ responder: address(3), questionId: 'q-bin', value: 'Agree' });
  await seed({ responder: address(3), questionId: 'q-bin', value: 'Disagree', metadata: { payloadAccessControl: { gate: 'none', encryption: 'none', groupIds: ['g1'] } } });
  // Options with a comment, and written answers.
  await seed({ responder: address(4), questionId: 'q-multi', value: ['A', 'B'], additional: 'Both matter.' });
  await seed({ responder: address(4), questionId: 'q-free', value: 'Because the first follows from the second.' });
  await seed({ responder: address(5), questionId: 'q-multi', value: ['B'] });
  await seed({ responder: address(5), questionId: 'q-rate', value: 4 });
  // An answer whose record is encrypted: locked, and matched to no question.
  await seed({ responder: address(5), questionId: 'q-free', value: 'x', metadata: { encrypted: true, answerQuestionId: undefined } });
  // A hidden question and one the session does not have.
  await seed({ responder: address(6), questionId: 'q-hidden', value: 'Agree' });
  await seed({ responder: address(6), questionId: 'q-nope', value: 'Agree' });
  await seed({ responder: address(6), questionId: 'q-bin', value: 'Unsure' });
  // A newer locked answer withdraws the older public one.
  await seed({ responder: address(7), questionId: 'q-free', value: 'An earlier public thought.' });
  await seed({ responder: address(7), questionId: 'q-free', value: '*', payload: { answer: { value: '*', encrypted: true, encryptedPortion: 'abc' } } });
  await seed({ responder: address(7), questionId: 'q-bin', value: 'Agree' });
  // Two answers stored at the same moment: the later id wins.
  await seed({ responder: address(8), questionId: 'q-rate', value: 2, at: 500 });
  await seed({ responder: address(8), questionId: 'q-rate', value: 5, at: 500 });
  // Someone who opted out, and several plain answers so floors can bite.
  for (const n of [9, 10, 11, 12]) {
    await seed({ responder: address(n), questionId: 'q-bin', value: n % 2 ? 'Agree' : 'Disagree', additional: n === 9 ? 'Keep me out.' : '' });
    await seed({ responder: address(n), questionId: 'q-free', value: `Thought ${n}.` });
  }
  // No author, another session's answer, and an author with no address.
  await seed({ responder: '', questionId: 'q-bin', value: 'Agree' });
  await seed({ responder: address(13), questionId: 'q-bin', value: 'Agree', payload: { sessionId: `0x${'f'.repeat(32)}` } });
  await seed({ responder: 'agent-without-address', questionId: 'q-bin', value: 'Agree' });
  return ids;
};

const comparable = ({ tally: _tally, counts: { sampledResponseCount: _sampled, ...counts }, ...source }) => ({ ...source, counts });
const groupsOf = (members) => members.groups.map((group) => ({
  id: group.id, question: group.question, scale: group.scale, answered: group.answers.length,
  counts: countChoices(group.answers),
  // What each person wrote stays beside what that person chose.
  written: group.answers.filter((answer) => answer.text).map((answer) => JSON.stringify([answer.choices, answer.text])).sort(),
}));

test('the tally keeps and leaves out exactly what the whole read does, case by case', async () => {
  const s = await setup();
  await seedPrivacyCases(s);
  const whole = await s.whole();
  assert.equal(whole.ok, true);
  assert.equal(whole.tally, undefined);
  // The whole read is the path under the limit, and it stores nothing for a tally.
  assert.deepEqual(await s.tallyKeys(), []);
  assert.deepEqual(s.calls.filter((path) => path.includes('/answers/tally')), []);

  const tallied = await s.tallied();
  assert.equal(tallied.ok, true);
  assert.equal(tallied.counts.sampledResponseCount, whole.counts.responseCount);
  assert.deepEqual(comparable(tallied), whole);
  assert.ok(whole.counts.lockedCount >= 2 && whole.counts.excludedCount > whole.counts.lockedCount, JSON.stringify(whole.counts));
});

test('an answer whose record names a hidden question is left out unread, as in the whole read', async () => {
  const s = await setup();
  for (const n of [1, 2, 3]) await s.seed({ responder: address(n), questionId: 'q-bin', value: 'Agree' });
  // One encrypted, one whose stored bytes are gone: read, the first is locked and the second stops the build.
  await s.seed({ responder: address(4), questionId: 'q-hidden', value: 'x', metadata: { questionId: 'q-hidden', encrypted: true, answerQuestionId: undefined } });
  const lost = await s.seed({ responder: address(5), questionId: 'q-hidden', value: 'Agree', metadata: { questionId: 'q-hidden' } });
  assert.equal((await callAnswerStore(s.storage, 'remove', { id: lost, payload: true })).found, true);

  const whole = await s.whole();
  assert.equal(whole.ok, true, JSON.stringify(whole));
  const tallied = await s.tallied();
  assert.equal(tallied.ok, true, JSON.stringify(tallied));
  assert.deepEqual(comparable(tallied), whole);
  assert.deepEqual([whole.counts.responseCount, whole.counts.excludedCount, whole.counts.lockedCount], [3, 2, 0]);
});

test('answers uploaded to a question since blocked or hidden are left out unread by both reads', async () => {
  const { Wallet } = await import('ethers');
  for (const how of ['blocked', 'hidden']) {
    const s = await setup({ config: { BLOCKED_QUESTION_IDS: [] } });
    const person = async () => {
      const token = await login({ env: s.env, wallet: Wallet.createRandom() });
      return async (questionID, value) => {
        const stored = await uploadJson({ env: s.env, token, resource: 'responses', data: { questionID, answer: { value, encrypted: false }, ...session } });
        assert.equal(stored.status, 200, JSON.stringify(stored.body));
        return stored.body.id;
      };
    };
    for (const value of ['Agree', 'Agree', 'Disagree']) await (await person())('q-bin', value);
    // One person answers the question twice and another once; the later two lose their stored bytes.
    const twice = await person();
    await twice('q-hidden', 'Agree');
    for (const id of [await twice('q-hidden', 'Disagree'), await (await person())('q-hidden', 'Agree')]) {
      assert.equal((await callAnswerStore(s.storage, 'remove', { id, payload: true })).found, true);
    }
    const config = how === 'blocked' ? { ...s.config, BLOCKED_QUESTION_IDS: ['q-hidden'] } : s.config;
    if (how === 'hidden') {
      const hidden = await signedAdminRequest({ env: s.env, wallet: s.admin, action: 'storage/set-hidden', body: { resource: 'questions', id: 'q-hidden', hidden: true } });
      assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
    }

    const whole = await s.whole({ config });
    assert.equal(whole.ok, true, `${how}: ${JSON.stringify(whole)}`);
    const tallied = await s.tallied({ config });
    assert.equal(tallied.ok, true, `${how}: ${JSON.stringify(tallied)}`);
    assert.deepEqual(comparable(tallied), whole, how);
    assert.deepEqual([whole.counts.responseCount, whole.counts.excludedCount, whole.counts.lockedCount], [3, 3, 0], how);
  }
});

test('answers to a question an agent proposed are built with the rest, a hidden one’s left out', async () => {
  const { Wallet } = await import('ethers');
  const s = await setup();
  const agentKv = { AGENT_ACTION_KV: createAgentStorage({ kv: s.env.GROUP_KV, sessionId: SESSION_ID }) };
  const propose = async (prompt) => {
    const proposed = await persistAgentProposedQuestion({ env: agentKv, sessionSlug: SLUG, prompt, questionType: 'binary' });
    assert.equal(proposed.ok, true, JSON.stringify(proposed));
    return proposed.questionId;
  };
  const shown = await propose('Should agents vote?');
  const hidden = await propose('Should this proposal be hidden?');
  for (const value of ['Agree', 'Disagree', 'Agree']) {
    const token = await login({ env: s.env, wallet: Wallet.createRandom() });
    for (const questionID of ['q-bin', shown, hidden]) {
      const stored = await uploadJson({ env: s.env, token, resource: 'responses', data: { questionID, answer: { value, encrypted: false }, ...session } });
      assert.equal(stored.status, 200, JSON.stringify(stored.body));
    }
  }
  const config = { ...s.config, BLOCKED_QUESTION_IDS: ['q-hidden', hidden] };

  const whole = await s.whole({ config });
  assert.equal(whole.ok, true, JSON.stringify(whole));
  assert.deepEqual([whole.counts.responseCount, whole.counts.excludedCount, whole.counts.lockedCount], [6, 3, 0]);
  const answered = (source) => [...new Set(source.snapshot.responses.map((response) => response.questionId))].sort();
  assert.deepEqual(answered(whole), ['q-bin', shown].sort());
  assert.equal(JSON.stringify(whole.snapshot).includes(hidden), false);
  const tallied = await s.tallied({ config });
  assert.equal(tallied.ok, true, JSON.stringify(tallied));
  assert.deepEqual(comparable(tallied), whole);

  // A list of proposals that cannot be read to its end stops the build: their answers are not dropped unseen.
  const list = s.env.GROUP_KV.list.bind(s.env.GROUP_KV);
  s.env.GROUP_KV.list = async (options = {}) => (String(options.prefix || '').includes('proposed-question')
    ? { ...await list(options), list_complete: false, cursor: 'more' } : list(options));
  const refused = await s.whole({ config });
  assert.deepEqual([refused.ok, refused.reason], [false, 'results_analysis_snapshot_unavailable']);
});

test('the Session Agent reads the same counts, floors and opt-outs from the tally as from the whole read', async () => {
  const s = await setup();
  await seedPrivacyCases(s);
  const members = (load, options) => readMemberAnswers({ env: s.env, slug: SLUG, config: s.config, ids: true, ...options,
    deps: { loadWorkerCanonicalResultsAnalysisSource: load } });
  const seen = [];
  for (const options of [
    { optedOut: new Set(), minAnswers: 1 },
    { optedOut: new Set([address(9)]), minAnswers: 1 },
    { optedOut: new Set([address(9), address(4)]), minAnswers: 3 },
  ]) {
    const whole = await members(loadWorkerCanonicalResultsAnalysisSource, options);
    const tallied = await members((args) => s.tallied(args), options);
    assert.deepEqual(groupsOf(tallied), groupsOf(whole));
    assert.deepEqual(tallied.leftOut, whole.leftOut);
    assert.deepEqual(tallied.questions, whole.questions);
    seen.push(whole.leftOut);
  }
  assert.deepEqual(seen, [
    { optedOut: 0, withoutAddress: 1, belowMinAnswers: 0 },
    { optedOut: 2, withoutAddress: 1, belowMinAnswers: 0 },
    { optedOut: 4, withoutAddress: 1, belowMinAnswers: 2 },
  ]);
  // An export names each answer's writer, so it never takes a sample.
  const asked = [];
  await readMemberAnswers({ env: s.env, slug: SLUG, config: s.config, optedOut: new Set(), writers: true,
    deps: { loadWorkerCanonicalResultsAnalysisSource: async (args) => { asked.push(args.sample); return s.whole(args); } } });
  assert.deepEqual(asked, [false]);
});

test('a replaced answer moves the counts, a removed one leaves them, and a rewritten one is counted again', async () => {
  const s = await setup();
  const first = await s.seed({ responder: address(1), questionId: 'q-bin', value: 'Agree' });
  await s.seed({ responder: address(2), questionId: 'q-bin', value: 'Agree' });
  const counts = async () => (await s.tallied()).tally.questions['q-bin'];
  assert.deepEqual(await counts(), { n: 2, w: 0, v: { Agree: 2 } });

  const second = await s.seed({ responder: address(1), questionId: 'q-bin', value: 'Disagree' });
  assert.deepEqual(await counts(), { n: 2, w: 0, v: { Agree: 1, Disagree: 1 } });

  // Removing the newer answer leaves the older one as the latest, as a whole read finds it.
  await callAnswerStore(s.storage, 'remove', { id: second, index: true, payload: true });
  assert.deepEqual(await counts(), { n: 2, w: 0, v: { Agree: 2 } });
  await callAnswerStore(s.storage, 'remove', { id: first, index: true, payload: true });
  assert.deepEqual(await counts(), { n: 1, w: 0, v: { Agree: 1 } });
  assert.deepEqual(comparable(await s.tallied()), await s.whole());

  // An answer's payload stored again in place is read again.
  const third = await s.seed({ responder: address(3), questionId: 'q-bin', value: 'Agree' });
  assert.equal((await counts()).n, 2);
  const body = { questionID: 'q-bin', answer: { value: 'Unsure', encrypted: false }, ...session };
  const kept = JSON.parse((await s.storage.get(`answers-v1:b:${third}`)).p);
  await callAnswerStore(s.storage, 'put', { id: third, payload: JSON.stringify({ ...kept, payloadBase64url: Buffer.from(JSON.stringify(body)).toString('base64url') }) });
  assert.deepEqual(await counts(), { n: 2, w: 0, v: { Agree: 1, Unsure: 1 } });
  assert.deepEqual(comparable(await s.tallied()), await s.whole());
  assert.deepEqual([...(await s.storage.list({ prefix: 'tally-v1:x:' })).keys()], []);
});

test('a fold that read its answers before another fold applied is refused, so a removed answer is not counted', async () => {
  const s = await setup();
  const first = await s.seed({ responder: address(1), questionId: 'q-bin', value: 'Agree' });
  const second = await s.seed({ responder: address(1), questionId: 'q-bin', value: 'Disagree', at: 50 });
  assert.equal((await s.tallied()).counts.responseCount, 1);

  await callAnswerStore(s.storage, 'remove', { id: second, index: true, payload: true });
  // A slow folder reads where the fold stands, and the person's one remaining answer.
  const slow = await callAnswerStore(s.storage, 'tally-status');
  const { rows } = await callAnswerStore(s.storage, 'tally-versions', { responder: address(1) });
  assert.deepEqual(rows.map((row) => row.id), [first]);
  // That answer is removed too, and another folder counts the person again: no answers.
  await callAnswerStore(s.storage, 'remove', { id: first, index: true, payload: true });
  assert.equal((await s.tallied()).counts.responseCount, 0);

  const late = await callAnswerStore(s.storage, 'tally-apply', {
    sig: slow.meta.sig, rev: slow.meta.rev, from: slow.meta.at, to: slow.meta.at, journal: slow.journal.map(({ key, n }) => ({ key, n })),
    recounts: [{ r: address(1), versions: [{ seq: rows[0].seq, id: first, r: address(1), lq: 'q-bin', q: 'q-bin', t: 1, d: 'x', in: 1, w: 0, c: ['Agree'], h: '00' }] }],
  });
  assert.deepEqual(late, { stale: true });
  const after = await s.tallied();
  assert.deepEqual(after.tally.questions, {});
  assert.deepEqual(comparable(after), await s.whole());
});

test('an answer rewritten in place under another question, or another author, is counted and listed where it now stands', async () => {
  const s = await setup();
  for (const n of [1, 2, 3]) await s.seed({ responder: address(n), questionId: 'q-bin', value: 'Agree' });
  const moved = await s.seed({ responder: address(4), questionId: 'q-bin', value: 'Agree' });
  assert.equal((await s.tallied()).tally.questions['q-bin'].n, 4);
  const listed = async (questions) => {
    const page = await callAnswerStore(s.storage, 'list', { after: 0, limit: 100, questions });
    // A page from the index never says the list is finished; a walk of this short log does.
    return { ids: page.rows.map((row) => row.id), scanned: page.complete === true };
  };
  assert.deepEqual(await listed(['q-bin']), { ids: ['seed-0000001', 'seed-0000002', 'seed-0000003', moved], scanned: false });

  // The same stored answer, written again as another person's answer to another question.
  const rewrite = async (responder, questionId, value, { seq = 4, id = moved } = {}) => {
    const record = { ...JSON.parse((await s.storage.get(`answers-v1:s:${String(seq).padStart(12, '0')}`)).m), responder, answerQuestionId: questionId };
    const body = { questionID: questionId, answer: { value, encrypted: false }, ...session };
    await callAnswerStore(s.storage, 'put', { id, metadata: JSON.stringify(record), listMetadata: storageIndexPutOptions(record)?.metadata ?? null,
      payload: JSON.stringify({ metadata: record, payloadBase64url: Buffer.from(JSON.stringify(body)).toString('base64url') }) });
  };
  await rewrite(address(4), 'q-multi', ['A']);
  await rewrite(address(5), 'q-rate', '4');
  // Until the next fold a list by question walks the log, so it is never out of date.
  assert.deepEqual(await listed(['q-bin', 'q-rate']), { ids: ['seed-0000001', 'seed-0000002', 'seed-0000003', moved], scanned: true });

  const after = await s.tallied();
  assert.deepEqual(comparable(after), await s.whole());
  assert.equal(after.tally.questions['q-bin'].n, 3);
  assert.equal(after.tally.questions['q-rate'].n, 1);
  assert.deepEqual(await listed(['q-bin', 'q-rate']), { ids: ['seed-0000001', 'seed-0000002', 'seed-0000003', moved], scanned: false });
  assert.deepEqual(await listed(['q-multi']), { ids: [], scanned: false });
  assert.deepEqual(await listed(['q-bin']), { ids: ['seed-0000001', 'seed-0000002', 'seed-0000003'], scanned: false });

  // An answer that named no author is left out once; given an author, it is counted once and left out no more.
  const orphan = await s.seed({ responder: '', questionId: 'q-bin', value: 'Agree' });
  const before = await s.tallied();
  assert.deepEqual(comparable(before), await s.whole());
  await rewrite(address(6), 'q-bin', 'Agree', { seq: 5, id: orphan });
  const given = await s.tallied();
  assert.deepEqual(comparable(given), await s.whole());
  assert.equal(given.tally.questions['q-bin'].n, 4);
  assert.equal(given.counts.excludedCount, before.counts.excludedCount - 1);
  assert.deepEqual([...(await s.storage.list({ prefix: 'tally-v1:d:e:' })).keys()], []);
});

test('the tally keeps the session by its storage key, which the alarm turns back into its slug', async () => {
  const s = await setup();
  await s.seed({ responder: address(1), questionId: 'q-bin', value: 'Agree' });
  await s.tallied();
  assert.equal((await s.storage.get('tally-v1:meta')).slug, SLUG);
  // The default session's slug is empty; its storage key is not, so its tally still names it.
  const { sessionSlugStorageKey, normalizeWorkerSessionSlug } = await import('./sessionSlugResolution.js');
  assert.ok(sessionSlugStorageKey(''));
  assert.equal(normalizeWorkerSessionSlug(sessionSlugStorageKey('')), '');
});

test('a session that falls back under the limit is read whole again, not from its tally', async () => {
  const s = await setup();
  const people = RESULTS_ANALYSIS_SCAN_LIMITS.rows + 50;
  const ids = [];
  for (let n = 1; n <= people; n += 1) ids.push(await s.seed({ responder: address(n), questionId: 'q-bin', value: 'Agree' }));
  assert.equal((await s.whole()).reason, TALLY_PREPARING.reason);
  assert.equal((await s.tallied()).counts.responseCount, people);
  // Seen too large once, its next view asks the tally first.
  const large = await s.whole();
  assert.equal(large.counts.responseCount, people);
  assert.ok(large.tally);

  for (const id of ids.slice(0, 100)) await callAnswerStore(s.storage, 'remove', { id, index: true, payload: true });
  const small = await s.whole();
  assert.equal(small.ok, true);
  assert.equal(small.tally, undefined);
  assert.equal(small.counts.responseCount, people - 100);
  assert.equal(small.counts.sampledResponseCount, undefined);
});

test('a change to what a question accepts, or to which are hidden, folds the tally again', async () => {
  const s = await setup();
  for (const n of [1, 2, 3]) {
    await s.seed({ responder: address(n), questionId: 'q-bin', value: 'Agree' });
    await s.seed({ responder: address(n), questionId: 'q-multi', value: ['C'] });
  }
  assert.equal((await s.tallied()).counts.responseCount, 6);
  // The session hides q-bin: its answers leave every count.
  const hidden = { ...s.config, BLOCKED_QUESTION_IDS: ['q-hidden', 'q-bin'] };
  const after = await loadTallyResultsSource({ env: s.env, slug: SLUG, config: hidden, perQuestion: 500, steps: 1000 });
  assert.equal(after.counts.responseCount, 3);
  assert.deepEqual(Object.keys(after.tally.questions), ['q-multi']);
  assert.deepEqual(comparable(after), await loadWorkerCanonicalResultsAnalysisSource({ env: s.env, slug: SLUG, config: hidden }));
});

test('Agent HTTP counts every eligible vote beyond the whole-read limit without using sampled answers', async () => {
  const { sessionModeProfile } = buildPublicSessionConfig({ admin: '' });
  const questions = Array.from({ length: 21 }, (_, i) => ({ id: 'statement-' + i, type: 'binary', prompt: 'Statement ' + i }));
  const s = await setup({ questions, config: {
    authzEpoch: 1, corsWorkerUrl: WORKER_ORIGIN,
    sessionModeProfile: { ...sessionModeProfile, preset: 'custom', surfaces: { ...sessionModeProfile.surfaces, agentHttp: true } },
  } });
  for (let n = 1; n <= 500; n++) {
    for (const { id } of questions) await s.seed({ responder: address(n), questionId: id, value: n % 2 ? 'Agree' : 'Disagree' });
  }
  // Written notes count for qualitative analysis, but are not votes or participants in an aggregate.
  await s.seed({ responder: address(501), questionId: 'statement-0', value: '', additional: 'No preference.' });
  await s.seed({ responder: address(1), questionId: 'statement-1', value: '', additional: 'No preference.' });
  const agent = await issueAgentCredential({
    env: createAgentEnvironment({ env: s.env, config: s.config, revision: 1, slug: SLUG, origin: WORKER_ORIGIN }),
    principal: { principalId: 'results-fixture', kind: 'user', adapter: 'http' },
    sessionSlug: SLUG, accountAddress: address(1), scopes: ['read_questions'], credentialKind: 'user',
  });
  assert.equal(agent.ok, true);
  const request = (view, path = 'results') => fetchWorker(makeRequest(
    '/api/agent/' + path + '?sessionSlug=' + SLUG + '&view=' + view, { token: agent.token },
  ), s.env);
  const pending = await request('consensus');
  assert.equal(pending.status, 503);
  assert.equal((await pending.json()).reason, 'results_tally_preparing');
  assert.equal((await foldSessionTally({ env: s.env, slug: SLUG, config: s.config, steps: 30 })).more, false);
  const optedOut = await callSessionConfigCoordinator({ env: s.env, slug: SLUG, path: 'session-agent/set', address: address(1), optedOut: true });
  assert.equal(optedOut.ok, true);
  s.calls.length = 0;
  for (const view of ['consensus', 'difference']) {
    const response = await request(view);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.responseCount, 499 * 21);
    assert.equal(body.questions.length, 21);
    for (const row of body.questions) {
      assert.equal(row.participants, 499);
      assert.deepEqual(row.counts, [{ label: 'Agree', count: 249 }, { label: 'Disagree', count: 250 }]);
    }
  }
  assert.equal((await request('consensus', 'results-image')).status, 200);
  assert.equal(s.calls.some(path => path.endsWith('/tally-sample')), false);
});

// An event's size: 3,000 people answer 40 questions.
const BIG = { people: Number(process.env.CE_TALLY_PEOPLE) || 3000, questions: 40 };
const bigQuestions = Array.from({ length: BIG.questions }, (_, index) => {
  const id = `big-${String(index).padStart(2, '0')}`;
  if (index % 4 === 0) return { id, type: 'binary', prompt: `Statement ${index}` };
  if (index % 4 === 1) return { id, type: 'multichoice', prompt: `Choices ${index}`, options: ['A', 'B', 'C', 'D'] };
  if (index % 4 === 2) return { id, type: 'rating', prompt: `Rating ${index}` };
  return { id, type: 'freeform', prompt: `Why ${index}` };
});
// What person `p` answers to question `q`, so a recount needs no stored row.
const bigAnswer = (p, q) => {
  const kind = q % 4;
  if (kind === 0) return { value: ['Agree', 'Disagree', 'Unsure'][(p + q) % 3], additional: p % 50 === 0 ? `Comment from ${p}` : '' };
  if (kind === 1) return { value: ['A', 'B', 'C', 'D'].filter((_, at) => (p >> at) % 2 === (q >> 2) % 2 || at === p % 4) };
  if (kind === 2) return { value: 1 + ((p * 7 + q) % 5) };
  return { value: `Person ${p} on ${q}: ${'reasoning '.repeat(1 + (p % 3))}` };
};

// Once is enough: the second pass of the suite, which sets the format for
// tests that do not name one, would only repeat it.
test('at 120,000 answers every count equals a recount, and each view reads a bounded sample', { skip: ANSWER_STORE ? 'run in the default pass' : false }, async () => {
  const s = await setup({ questions: bigQuestions });
  for (let p = 1; p <= BIG.people; p += 1) {
    for (let q = 0; q < BIG.questions; q += 1) await s.seed({ responder: address(p), questionId: bigQuestions[q].id, ...bigAnswer(p, q) });
  }
  const total = BIG.people * BIG.questions;
  const config = { ...s.config, ai: { model: 'test-model' },
    resultsAnalysis: { version: 1, generationMode: 'both', views: { circles: false, breakdown: true, riskMatrix: false }, autoAfter: { threshold: 2, unit: 'distinctParticipants' }, inputScope: 'submitted', publication: 'latest_success_visible' } };
  const read = (extra = {}) => loadWorkerCanonicalResultsAnalysisSource({ env: s.env, slug: SLUG, config, ...extra });

  // Every list the coordinator's storage answers from here on, by size.
  const listed = [];
  const list = s.storage.list;
  s.storage.list = async (options) => {
    const rows = await list(options);
    listed.push(rows.size);
    return rows;
  };

  // The whole read refuses. The first view finds no tally, folds a little, asks for the rest and says so.
  assert.deepEqual(await read(), TALLY_PREPARING);
  assert.equal((await s.storage.get('tally-v1:meta')).at, 2000);
  // The coordinator's alarm carries the backlog, a run at a time.
  let alarms = 0;
  for (; (await s.storage.get('tally-v1:meta')).at < total; alarms += 1) {
    assert.ok(alarms < 20, 'the alarm folds the backlog in a few runs');
    await s.coordinator().alarm();
  }
  // No list reads more than a page of the log, or a step of answers.
  assert.ok(Math.max(...listed) <= 1001, `largest list while folding: ${Math.max(...listed)}`);

  // Now a view reads the tally, and no longer lists the log to be refused first.
  listed.length = 0;
  s.calls.length = 0;
  const source = await read();
  assert.equal(source.ok, true, JSON.stringify(source).slice(0, 300));
  assert.ok(s.calls.length <= 120, `coordinator calls for one view: ${s.calls.length}`);
  assert.deepEqual(s.calls.filter((path) => path.endsWith('/answers/list')), []);
  assert.ok(Math.max(...listed) <= BIG.people, `largest list for a view: ${Math.max(...listed)}`);
  assert.equal(source.counts.responseCount, total);
  assert.equal(source.counts.participantCount, BIG.people);
  assert.equal(source.counts.excludedCount, 0);
  assert.equal(source.counts.sampledResponseCount, BIG.questions * 200);
  assert.equal(source.snapshot.responses.length, BIG.questions * 200);
  assert.equal(source.aiSnapshot.responses.length, 420);
  assert.equal(source.participants.length, BIG.people);

  // Counts equal a recount from what each person answered.
  const recount = bigQuestions.map((question, q) => {
    const counts = {};
    let written = 0;
    for (let p = 1; p <= BIG.people; p += 1) {
      const { value, additional } = bigAnswer(p, q);
      if (question.type === 'freeform') { written += 1; continue; }
      if (additional) written += 1;
      for (const choice of [value].flat()) counts[String(choice)] = (counts[String(choice)] || 0) + 1;
    }
    return [question.id, { n: BIG.people, w: written, v: counts }];
  });
  assert.deepEqual(source.tally.questions, Object.fromEntries(recount));

  // The sample is the same people each time, and differs from question to question.
  const sampleOf = (from, id) => from.snapshot.responses.filter((row) => row.questionId === id).map((row) => row.participantId);
  assert.deepEqual(sampleOf(await read(), 'big-00'), sampleOf(source, 'big-00'));
  assert.notDeepEqual(sampleOf(source, 'big-04'), sampleOf(source, 'big-00'));

  // AI Views: built from the sample, and its source says how much was sampled.
  let given;
  const views = await generateResultsAnalysisDraft({ env: s.env, slug: SLUG, config, body: { requestId: 'big', source: { kind: 'worker-canonical' } }, deps: {
    reserveCoordinatedResultsAnalysis: async () => ({ kind: 'execute', attemptId: 'attempt' }),
    finalizeCoordinatedResultsAnalysis: async () => ({ ok: true }),
    generateAnalysisArtifact: async ({ source: input }) => { given = input; return { ok: true, value: { breakdown: { summary: { overview: 'A synthesis.' } } } }; },
  } });
  assert.equal(views.ok, true, JSON.stringify(views).slice(0, 300));
  assert.equal(given.aiSnapshot.responses.length, 420);
  assert.equal(views.draft.source.responseCount, total);
  assert.equal(views.draft.source.sampledResponseCount, BIG.questions * 200);
  assert.equal(views.draft.snapshot.responses.length, BIG.questions * 200);

  // The risk matrix and the atlas: one build each, their counts naming the sample.
  const inputOf = (prompt) => JSON.parse(prompt.slice(prompt.indexOf('Input:\n') + 7));
  const build = { env: s.env, slug: SLUG, config, builderAddress: s.admin.address };
  const matrix = await buildRiskMatrix({ ...build, deps: { getSessionSecrets: async () => ({}), loadParticipantContextSources: async () => [],
    callProvider: async ({ prompt }) => {
      const [{ participantId, questionId }] = inputOf(prompt).responses;
      return { ok: true, value: { title: 'Matrix', areas: [{ name: 'One', subareas: ['A'] }, { name: 'Two', subareas: ['B'] }],
        notes: [{ from: { area: 'One', subarea: 'A' }, to: { area: 'Two', subarea: 'B' }, valence: 'risk', intensity: 5, note: 'A note.', participantIds: [participantId], questionIds: [questionId] }] } };
    } } });
  assert.equal(matrix.ok, true, matrix.error);
  assert.deepEqual(matrix.build.counts, { responses: total, participants: BIG.people, questions: BIG.questions, aiResponses: 420, aiQuestions: BIG.questions,
    aiParticipants: 420, questionsWithEvidence: BIG.questions, sampledResponses: BIG.questions * 200 });
  const questionIds = source.aiSnapshot.questions.map((question) => question.id);
  const someone = source.aiSnapshot.responses[0].participantId;
  const atlas = await buildDebateAtlas({ ...build, deps: { getSessionSecrets: async () => ({}), loadParticipantContextSources: async () => [],
    callProvider: async ({ prompt }) => ({ ok: true, value: prompt.startsWith('You are planning')
      ? { title: 'Atlas', branches: [0, 1].map((branch) => ({ label: `Branch ${branch}`, summary: 'A branch.',
        topics: [0, 1].map((topic) => ({ label: `Topic ${branch}.${topic}`, questionIds: questionIds.filter((_, at) => at % 4 === branch * 2 + topic) })) })) }
      : prompt.startsWith('You are summarising')
        ? { summary: 'A summary.', categories: [{ label: 'A view', summary: 'Held.', participantIds: [someone] }] }
        : { summary: 'They split.', compass: { x: { label: 'Pace', left: 'Slow', right: 'Fast' }, y: { label: 'Scope', top: 'Local', bottom: 'Global' } },
          positions: [{ label: 'A view', summary: 'Held.', participantIds: [someone], x: 0.2, y: 0.4 }],
          participants: [{ participantId: someone, x: 0.2, y: 0.4, reason: 'Said so.' }] } }) } });
  assert.equal(atlas.ok, true, atlas.error);
  assert.equal(atlas.build.counts.responses, total);
  assert.equal(atlas.build.counts.sampledResponses, BIG.questions * 200);

  // The Session Agent: every count exact with one person's answers kept out, and a sample of what was written.
  const members = await readMemberAnswers({ env: s.env, slug: SLUG, config, optedOut: new Set([address(50)]), minAnswers: 5, ids: true, deps: {} });
  assert.equal(members.groups.length, BIG.questions);
  assert.deepEqual(members.leftOut, { optedOut: BIG.questions, withoutAddress: 0, belowMinAnswers: 0 });
  const expected = (q) => {
    const counts = {};
    for (let p = 1; p <= BIG.people; p += 1) if (p !== 50) for (const choice of [bigAnswer(p, q).value].flat()) counts[String(choice)] = (counts[String(choice)] || 0) + 1;
    return counts;
  };
  for (const q of [0, 1, 2]) {
    const group = members.groups.find((entry) => entry.id === bigQuestions[q].id);
    assert.equal(group.answers.length, BIG.people - 1);
    assert.deepEqual(countChoices(group.answers), countChoices(Object.entries(expected(q)).flatMap(([choice, count]) => Array.from({ length: count }, () => ({ choices: [choice] })))));
  }
  const written = members.groups.find((entry) => entry.id === 'big-03').answers.filter((answer) => answer.text);
  assert.equal(written.length, 50);
  assert.ok(written.every((answer) => !answer.text.startsWith('Person 50 ')));
  // An export, which names writers, still refuses a session of this size.
  assert.equal(await readMemberAnswers({ env: s.env, slug: SLUG, config, optedOut: new Set(), writers: true, deps: {} }), TOO_MUCH_STORED);
});

test('answers pulled by question come from the tally’s index, row for row as a walk of the whole list gives them', async () => {
  const s = await setup({ config: { answersPull: true } });
  const { Wallet } = await import('ethers');
  const token = await login({ env: s.env, wallet: Wallet.createRandom() });
  const pull = async (questionIds) => {
    const got = { ids: [], removed: [], pages: 0 };
    for (let cursor = ''; ; got.pages += 1) {
      assert.ok(got.pages < 50);
      const page = await readJson(await fetchWorker(makeRequest('/storage/answers', { method: 'POST', token, body: { questionIds, limit: 200, ...(cursor ? { cursor } : {}) } }), s.env));
      assert.equal(page.status, 200, JSON.stringify(page.body));
      got.ids.push(...page.body.items.map((item) => item.id));
      got.removed.push(...(page.body.removedIds || []));
      if (page.body.listComplete) return got;
      cursor = page.body.cursor;
    }
  };
  const mine = { 'q-bin': [], 'q-multi': [] };
  const add = async (n, questionId, extra = {}) => {
    const id = await s.seed({ responder: address(n), questionId, value: questionId === 'q-bin' ? 'Agree' : ['A'], ...extra });
    if (!extra.other) mine[questionId].push(id);
    return id;
  };
  for (let n = 1; n <= 450; n += 1) {
    await add(n, 'q-bin');
    await add(n, 'q-multi');
    await s.seed({ responder: address(n), questionId: 'q-free', value: `Thought ${n}` });
  }
  // List entries that name no question: read, and kept only where the record names a wanted one.
  await add(900, 'q-bin', { metadata: { answerQuestionId: undefined } });
  await s.seed({ responder: address(901), questionId: 'q-free', value: 'Unstamped', metadata: { answerQuestionId: undefined } });
  // Removed before any tally existed.
  const gone = [mine['q-bin'][10], mine['q-multi'][20]];
  for (const id of gone) await callAnswerStore(s.storage, 'remove', { id, index: true, payload: true });
  const live = (questionId) => mine[questionId].filter((id) => !gone.includes(id));

  // No tally yet: the list is walked, and the walk asks for one.
  assert.deepEqual(await s.tallyKeys(), []);
  const walked = await pull(['q-bin']);
  assert.deepEqual(walked.ids, live('q-bin'));
  assert.deepEqual(walked.removed, gone);
  assert.deepEqual(await s.tallyKeys(), ['tally-v1:meta']);
  const listCalls = () => s.calls.filter((path) => path.endsWith('/answers/list')).length;

  // The coordinator's alarm builds the index; the same pull then reads only its own rows.
  await s.coordinator().alarm();
  const before = { calls: listCalls(), rows: s.storage.rows.read };
  const indexed = await pull(['q-bin']);
  assert.deepEqual(indexed, { ...walked, pages: indexed.pages });
  assert.ok(indexed.pages <= 4, `pages: ${indexed.pages}`);
  assert.ok(s.storage.rows.read - before.rows < 3000, `rows read: ${s.storage.rows.read - before.rows}`);
  assert.deepEqual((await pull(['q-bin', 'q-multi'])).ids.slice().sort(), [...live('q-bin'), ...live('q-multi')].sort());

  // Answers stored and removed since: the index serves what it reached, a walk the rest.
  gone.push(mine['q-bin'][30]);
  await callAnswerStore(s.storage, 'remove', { id: mine['q-bin'][30], index: true, payload: true });
  await add(902, 'q-bin');
  await add(902, 'q-multi');
  const later = await pull(['q-bin']);
  assert.deepEqual(later.ids, live('q-bin'));
  await s.coordinator().alarm();
  const folded = await pull(['q-bin']);
  assert.deepEqual(folded.ids, live('q-bin'));
  assert.deepEqual(folded.removed.slice().sort(), gone.slice().sort());
  assert.deepEqual((await pull(['q-multi'])).ids, live('q-multi'));
});

test('a session the whole read can read stores nothing more for an upload, a rewrite or a removal', async () => {
  const s = await setup();
  const { Wallet } = await import('ethers');
  const token = await login({ env: s.env, wallet: Wallet.createRandom() });
  const stored = await uploadJson({ env: s.env, token, resource: 'responses', data: { questionID: 'q-bin', answer: { value: 'Agree', encrypted: false }, ...session } });
  assert.equal(stored.status, 200);
  const second = await s.seed({ responder: address(1), questionId: 'q-bin', value: 'Agree' });
  await callAnswerStore(s.storage, 'put', { id: second, payload: (await s.storage.get(`answers-v1:b:${second}`)).p });
  await callAnswerStore(s.storage, 'remove', { id: second, index: true, payload: true });
  assert.equal((await s.whole()).ok, true);
  const pulled = await fetchWorker(makeRequest('/storage/list?resource=responses&limit=100', { token }), s.env);
  assert.equal(pulled.status, 200);
  assert.deepEqual(await s.tallyKeys(), []);
  assert.deepEqual(s.calls.filter((path) => path.includes('/answers/tally')), []);
});
