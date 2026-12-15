import assert from 'node:assert/strict';
import test from 'node:test';
import { Wallet } from 'ethers';
import { includedResponse, loadWorkerCanonicalResultsAnalysisSource } from '../resultsAnalysisGeneration.js';
import { hostedQuestionProgress } from './hostedQuestionProgress.mjs';
import { issueAgentCredential } from './agentCredentials.mjs';
import { createAgentEnvironment } from './authority.mjs';
import {
  buildPublicSessionConfig, createSessionEnv, fetchWorker, login, makeRequest,
  SESSION_ID, SLUG, uploadJson, WORKER_ORIGIN,
} from '../sessionWorkerRuntimeFixture.mjs';

for (const visibility of ['public_full_if_storage_public', 'private_admin']) {
  test('only own current hosted submissions appear under ' + visibility, async () => {
    const { sessionModeProfile } = buildPublicSessionConfig({});
    const answerListCalls = [];
    const { env, config, admin } = createSessionEnv({ onCoordinatorFetch(request) {
      if (new URL(request.url).pathname === '/session-config/answers/list') answerListCalls.push(request.clone().json());
    }, configOverrides: {
      answerStore: 'coordinator-v1', authzEpoch: 1, corsWorkerUrl: WORKER_ORIGIN,
      sessionModeProfile: { ...sessionModeProfile, results: { visibility }, surfaces: { ...sessionModeProfile.surfaces, agentHttp: true } },
      agentHttp: { managedAccountSubmitAllowed: true },
    } });
    env.AGENT_MANAGED_ROOT_SECRET = 'local-fixture-only';
    const agentEnv = createAgentEnvironment({ env, config, revision: 1, slug: SLUG, origin: WORKER_ORIGIN });
    const participant = Wallet.createRandom();
    const member = await login({ env, wallet: participant });
    const other = await login({ env, wallet: Wallet.createRandom() });
    const adminLogin = await login({ env, wallet: admin });
    const { ok, token } = await issueAgentCredential({
      env: agentEnv, principal: { principalId: 'fixture-agent', kind: 'user', adapter: 'http' },
      sessionSlug: SLUG, accountAddress: participant.address, scopes: ['read_questions', 'draft_answers'], credentialKind: 'user',
    });
    assert.equal(ok, true);
    const questionID = 'q-0';
    const scope = { sessionSlug: SLUG, sessionId: SESSION_ID };
    const question = await uploadJson({ env, token: adminLogin, resource: 'questions',
      data: { ...scope, id: questionID, type: 'binary', prompt: 'Should the fixture start earlier?' } });
    assert.equal(question.status, 200);
    const submit = async (token, value, comments = '') => {
      const stored = await uploadJson({ env, token, resource: 'responses', data: {
        ...scope, questionID, answer: { value, encrypted: false }, additional: { value: comments, encrypted: false },
      } });
      assert.equal(stored.status, 200);
    };
    const progress = async () => {
      answerListCalls.length = 0;
      const response = await fetchWorker(makeRequest('/api/agent/questions?sessionSlug=' + SLUG, { token }), env);
      assert.equal(response.status, 200);
      const page = await response.json();
      assert.ok(answerListCalls.length > 0);
      for (const call of await Promise.all(answerListCalls)) assert.equal(call.responder, participant.address.toLowerCase());
      const [row] = page.questions;
      assert.equal(row.questionId, questionID);
      assert.equal(page.answerState.answeredCount, Number(row.answeredByUser));
      assert.equal(page.answerState.unansweredCount, 1 - page.answerState.answeredCount);
      return row.myAnswer;
    };
    await submit(other, 'Unsure', 'Only the other participant can see this here');
    assert.equal(await progress(), undefined);
    await submit(member, 'Agree', 'My comment');
    assert.equal((await progress())?.value, 'agree');
    assert.equal((await progress()).comments, 'My comment');
    const agent = await fetchWorker(makeRequest('/api/agent/preferences', { method: 'POST', token, body: {
      sessionSlug: SLUG, preferences: [{ questionId: questionID, value: 'Disagree' }], submit: true, approved: true,
    } }), env);
    assert.equal((await agent.json()).submittedCount, 1);
    const agentAnswer = await progress();
    assert.equal(agentAnswer.value, 'disagree');
    assert.ok(agentAnswer.requestId);
    await submit(member, 'Unsure');
    assert.equal((await progress()).value, 'unsure');
    await submit(other, 'Disagree');
    assert.equal((await progress()).value, 'unsure');
    await submit(member, '');
    assert.equal(await progress(), undefined);
    if (visibility === 'public_full_if_storage_public') {
      const legacy = { sessionSlug: SLUG, sessionIdHex: SESSION_ID, questionID, answer: { value: 'Agree' } };
      const uploaded = await uploadJson({ env, token: member, resource: 'responses', data: legacy });
      assert.equal(uploaded.status, 200);
      const canonical = await loadWorkerCanonicalResultsAnalysisSource({ env, config, slug: SLUG });
      assert.equal(canonical.ok, true);
      assert.deepEqual(canonical.snapshot.responses.map(r => r.answer).sort(), ['Agree', 'Disagree']);
      assert.equal((await progress())?.value, 'agree');
    }
  });
}

const mine = '0x' + '1'.repeat(40);
const at = '2026-01-01T00:00:00.000Z';
const row = (id, questionId, responder = mine) => ({ storageRef: { id }, metadata: { createdAt: at, questionId, responder } });
const page = (items, extra = {}) => ({ items, sessionId: SESSION_ID, responder: mine, listComplete: true, ...extra });
const stored = (id, body) => ({ id, status: 200, text: JSON.stringify({ sessionId: SESSION_ID, sessionSlug: SLUG, ...body }) });
const question = (id, type, extra = {}) => ({ questionId: id, questionType: type, sessionSlug: SLUG, ...extra });
const state = (questions, read) => hostedQuestionProgress({
  env: { AGENT_CONTEXT: { address: mine, sessionId: SESSION_ID, slug: SLUG, config: { sessionId: SESSION_ID } },
    AGENT_SERVICES: { questionReader: async () => async (path, body) => Response.json(await read(path, body)) } },
  questions, records: [],
});

test('private fields, clears, stale revisions and inaccessible questions never disclose an earlier answer', async () => {
  const questions = [question('choice', 'multichoice', {options:['One', 'Two']}),
    question('blank', 'quadratic', { options:['One', 'Two'], voiceCredits:9 }), question('locked', 'freeform'),
    question('hidden', 'freeform', { locked: true }), question('rating', 'rating', {scale:{min:0,max:10,step:1}})];
  const listed = [row('a', 'choice'), row('b', 'choice'), row('c', 'blank'), row('d', 'locked'), row('e', 'hidden'), row('f', 'rating')];
  const data = {
    b: { questionID: 'choice', answer: { value: ['Two'] }, additional: { encrypted: true, value: 'private-note' } },
    c: { questionID: 'blank', answer: { value: [0, 0] } },
    d: { questionID: 'locked', answer: { encrypted:true, value:'private-answer' } },
    e: { questionID: 'hidden', answer: { value: 'hidden-answer' } },
    f: { questionID: 'rating', answer: { value: 0 } },
  };
  const result = await state(questions, (path, body) => {
    if (!body) {
      assert.equal(new URL(path, WORKER_ORIGIN).searchParams.get('mine'), 'true');
      return page(listed);
    }
    assert.ok(!body.ids.includes('a'), 'older equal-time revision was not read');
    return { items: body.ids.map(id => stored(id, data[id])) };
  });
  const get = id => result.answeredByRef.get(SLUG + ':' + id);
  assert.equal(result.answeredCount, 2);
  assert.deepEqual(get('choice').myAnswer.values, ['Two']);
  assert.equal(get('choice').myAnswer.comments, undefined);
  assert.equal(get('rating').myAnswer.value, 0);
  assert.equal(get('locked').myAnswer, undefined);
  assert.equal(get('locked').answerStatus, 'needs_review');
  assert.equal(get('blank'), undefined);
  assert.equal(get('hidden'), undefined);
});

test('an incomplete own list or batch and a foreign responder fail closed', async () => {
  const questions = [question('x', 'binary')];
  const badPages = [page([], { listComplete: false }), page([row('a','x','0x' + '2'.repeat(40))]),
    page([], { responder: '0x' + '2'.repeat(40) }), page([], { sessionId: 'different' })];
  for (const invalid of badPages) {
    await assert.rejects(state(questions, (path, body) => {
      assert.equal(body, undefined, 'no response payload may be read');
      return invalid;
    }), {reason:'agent_progress_incomplete', status:503});
  }
  await assert.rejects(state(questions, (path, body) => body ? { items: [] } : page([row('a', 'x')])),
    {reason:'agent_progress_incomplete', status:503});
});

test('stored legacy fields follow the canonical reader’s alias precedence and preserve clears and masks', async () => {
  const questions = [question('x', 'binary')];
  for (const fields of [
    { value: 'Unsure', response: 'Disagree' },
    { response: { value: 'Agree' }, comments: { value: 'note' } },
    { answer: '', value: 'Disagree' },
    { response: { encrypted: true, value: 'Disagree' } },
  ]) {
    const data = { sessionIdHex: SESSION_ID, sessionSlug: SLUG, id: 'x', ...fields };
    const result = await state(questions, (path, body) => body ?
      { items: [{ id:'a', status:200, text:JSON.stringify(data) }] } : page([row('a', 'x')]));
    const own = result.answeredByRef.get(SLUG + ':x')?.myAnswer;
    const native = includedResponse({ row:data, questionId:'x', participantKey:'participant' },
      { questionMap:new Map([['x', { type:'binary' }]]) }, true).included;
    assert.equal(own?.value, native?.answer.toLowerCase());
    assert.equal(own?.comments || '', native?.additionalComments || '');
  }
});
