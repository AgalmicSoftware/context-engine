import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../agentTestFixture.mjs';
import { handlePreferencesRequest } from './participation.mjs';
import { agentSettingsKey } from './agentSettings.mjs';
import { DRAFT_EDIT_METRIC_KV_PREFIX } from './agentDraftEditMetrics.mjs';
import { loadAgentQuestionAnswerState } from './questions.mjs';
import { transitionQueuedSubmission } from './queuedSubmissionJournal.mjs';
import { persistAgentSubmitRecord, processQueuedAgentSubmitRecord, SUBMIT_REQUEST_SESSION_KV_PREFIX, SUBMIT_REQUEST_USER_KV_PREFIX, submitRequestKvKey } from './agentSubmitQueue.mjs';
import { sessionQuestionCacheKey } from './registryQuestionCache.mjs';
import { questionMemoryCache } from './registryQuestionCore.mjs';

const sessionSlug = 'fixture';
const telegramUserId = 'fixture-agent';
const questionId = '0x' + 'cd'.repeat(32);
const preference = { questionId, initialAnswer: 'Agree', value: 'Disagree' };
const settingsKey = agentSettingsKey({ sessionSlug, telegramUserId });
const metrics = data => [...data].filter(([key]) => key.includes(DRAFT_EDIT_METRIC_KV_PREFIX)).map(([, value]) => JSON.parse(value));

function setup({ optIn = true, queued = false } = {}) {
  const row = { id: questionId, type: 'binary', prompt: 'Question', sessionSlug, storageRef: { id: 'q0' } };
  const config = { sessionSlug, sessionModeProfile: { authority: { mode: queued ? 'registry_canonical' : 'worker_canonical' } },
    agentHttp: { enabled: true, asyncSubmitEnabled: queued } };
  const data = new Map([[settingsKey, JSON.stringify({ draftDivergenceOptIn: optIn })]]);
  const kv = {
    get: async key => data.get(key) ?? null,
    put: async (key, value) => data.set(key, value),
    list: async () => ({ keys: [], list_complete: true }),
  };
  const context = { session: config, storageContext: { user: { telegramUserId }, chat: { chatId: 'chat' } } };
  const messages = [];
  const env = {
    AGENT_ACTION_KV: kv,
    AGENT_CONTEXT: { config, slug: sessionSlug, now: Date.now, origin: 'https://fixture.invalid',
      sessionId: '0x' + 'ef'.repeat(16), auth: { delegation: { principal: { principalId: telegramUserId } } } },
    AGENT_SERVICES: {
      current: async () => ({ config }),
      storage: async () => Response.json({ items: [row], listComplete: true }),
      claimAnswerSubmission: async () => ({ ok: false, reason: 'fixture_temporarily_unavailable', retryable: true }),
    },
  };
  if (queued) {
    env.AGENT_RESPONSE_QUEUE = { send: async body => messages.push(body) };
    let existing;
    env.AGENT_SERVICES.readSubmitRecord = async () => ({ ok: true, record: existing });
    env.AGENT_SERVICES.queuedSubmit = async (action, record) => transitionQueuedSubmission({
      operation: 'queue-' + action, existing, record, head: { revision: 1, requestId: 'fixture-submit' },
      save: async row => { existing = row; },
      project: async row => {
        existing = row;
        await persistAgentSubmitRecord({ env, record: row });
      },
      repair: row => persistAgentSubmitRecord({ env, record: row, repairQueuedIndexes: true }),
    });
    env.QUESTION_FETCH = async () => { throw new Error('Unexpected remote question read'); };
    questionMemoryCache.set(sessionQuestionCacheKey(env, sessionSlug), {
      ok: true, complete: true, cachedAtMs: Date.now(),
      questions: [{ ...row, questionType: row.type, questionId, visibility: 'public' }],
    });
    env.AGENT_SERVICES.claimAnswerSubmission = async () => ({
      ok: true, head: { revision: 1, requestId: 'fixture-submit', idempotencyKey: 'fixture-submit' },
    });
    env.AGENT_SERVICES.authorizeSubmit = async () => { throw new Error('fixture queue failure'); };
  }
  const send = (submit = true) => handlePreferencesRequest({
    env, context, input: { preferences: [preference], submit, humanApproved: true },
  });
  return { send, data, env, messages };
}

test('failed submissions and retries never report acceptance or create submitted metrics', async () => {
  const { send, data } = setup();
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await send();
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.equal(body.submittedCount, 0);
    assert.equal(body.skipped[0].retryable, true);
    assert.doesNotMatch(body.review.note, /were accepted/);
    assert.match(body.review.note, /retry/i);
    assert.deepEqual(metrics(data).map(row => row.finality), ['failed']);
  }
});

test('draft-only outcomes and opt-outs remain separate from submissions', async () => {
  const draft = setup();
  const result = await (await draft.send(false)).json();
  assert.equal(result.reviewRequired, true);
  assert.deepEqual(metrics(draft.data).map(row => row.finality), ['draft_saved']);
  const optedOut = setup({ optIn: false });
  await optedOut.send(false);
  await optedOut.send();
  assert.deepEqual(metrics(optedOut.data), []);
});

test('the same opt-in metric follows queued delivery to terminal failure and replay', async () => {
  const { data, env, messages, send } = setup({ queued: true });
  const queued = await (await send()).json();
  assert.equal(queued.submitted[0].queued, true);
  assert.match(queued.review.note, /queued/i);
  assert.deepEqual(metrics(data).map(row => row.finality), ['queued']);
  for (let delivery = 0; delivery < 2; delivery++) {
    const outcome = await processQueuedAgentSubmitRecord({ env, record: messages[0].record });
    assert.equal(outcome.status, 'direct_submit_failed');
    assert.deepEqual(metrics(data).map(row => row.finality), ['failed']);
  }
});

test('a mixed batch and a successful replay produce one submitted metric', async () => {
  const f = fixture();
  f.withCoordinator();
  f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  await f.agentEnv.AGENT_ACTION_KV.put(settingsKey, JSON.stringify({ draftDivergenceOptIn: true }));
  const agent = await f.credential({ scopes: ['read_questions', 'pose_questions', 'draft_answers'] });
  const post = (route, body) => f.request('/api/agent/' + route, { method: 'POST', token: agent.token, body });
  const response = await post('questions/create', { questions: [{ prompt: 'Would a garden help?', questionType: 'binary' }] });
  const { questions } = await (await f.request('/api/agent/questions', { token: agent.token })).json();
  assert.equal(response.status, 200);
  for (const replay of [false, true]) {
    const result = await post('preferences', { preferences: [{ ...preference, questionId: questions[0].questionId }, preference],
      submit: true, humanApproved: true });
    const body = await result.json();
    assert.equal(result.status, 422);
    assert.equal(body.submittedCount, 1);
    assert.equal(body.submitted[0].replayed, replay);
    assert.match(body.review.note, /1 of 2/);
    assert.deepEqual(metrics(f.records).map(row => row.finality), ['submitted']);
  }
});

for (const fault of ['none', 'reject', 'lost-ack', 'metric', 'user-index', 'session-index']) {
  test(`registry publication and same-answer retry with ${fault}`, async () => {
    const { data, env, messages, send } = setup({ queued: true });
    const kv = env.AGENT_ACTION_KV;
    const put = kv.put;
    const deliver = env.AGENT_RESPONSE_QUEUE.send;
    const progress = async () => (await loadAgentQuestionAnswerState({
      env, context: { storageContext: { user: { telegramUserId } } }, questions: [{ questionId, sessionSlug, questionType: 'binary' }],
    })).answeredCount;
    kv.list = async ({ prefix }) => ({ keys: [...data.keys()].filter(key => key.startsWith(prefix)).map(name => ({ name })), list_complete: true });
    kv.get = async key => Array.isArray(key) ? new Map(key.map(k => [k, data.get(k)])) : data.get(key) ?? null;
    kv.put = async (key, value) => {
      if ((fault === 'metric' && key.includes(DRAFT_EDIT_METRIC_KV_PREFIX)) ||
          (fault === 'user-index' && key.startsWith(SUBMIT_REQUEST_USER_KV_PREFIX)) ||
          (fault === 'session-index' && key.startsWith(SUBMIT_REQUEST_SESSION_KV_PREFIX))) throw new Error('unavailable');
      await put(key, value);
    };
    env.AGENT_RESPONSE_QUEUE.send = async body => {
      assert.equal(await progress(), 0);
      if (fault === 'reject') throw new Error('unavailable');
      await deliver(body);
      if (fault === 'lost-ack') throw new Error('no acknowledgement');
    };
    const first = await send();
    if (fault === 'none' || fault === 'metric') assert.equal(first.status, 200);
    if (fault === 'reject' || fault === 'lost-ack') {
      assert.equal(first.status, 422);
      assert.equal(await progress(), 0);
      assert.equal(metrics(data).length, 0);
    }
    kv.put = put;
    env.AGENT_RESPONSE_QUEUE.send = deliver;
    const retry = await send();
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).submitted[0].replayed, true);
    assert.equal(messages.length, fault === 'lost-ack' ? 2 : 1);
    assert.equal(new Set(messages.map(body => body.record.queueGeneration)).size, 1);
    assert.equal(await progress(), 1);
    assert.equal([...data.keys()].filter(k => k.startsWith(SUBMIT_REQUEST_SESSION_KV_PREFIX)).length, 1);
  });
}

test('acknowledgement does not replace a delivery outcome already written by the consumer', async () => {
  const { data, env, send } = setup({ queued: true });
  env.AGENT_RESPONSE_QUEUE.send = async ({ record }) => {
    const submissionAttemptId = 'fixture-attempt';
    await env.AGENT_SERVICES.queuedSubmit('admit', { ...record, status: 'direct_submit_reconciliation_required',
      onChain: { reason: 'submission_in_progress', submissionAttemptId } });
    await env.AGENT_SERVICES.queuedSubmit('finish', { ...record, status: 'direct_submitted',
      onChain: { ok: true, submissionAttemptId } });
  };
  await send();
  assert.equal(JSON.parse(data.get(submitRequestKvKey('fixture-submit'))).status, 'direct_submitted');
});
