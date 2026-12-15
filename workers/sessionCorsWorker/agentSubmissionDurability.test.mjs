import { latestAnswersByQuestion } from '../../mcp/lib/results.mjs';
import { loadSubmittedResultRecords, selectCurrentSubmittedAnswers } from './agent/submittedResults.mjs';
import { buildOpaqueActionId, buildSubmitIdempotencyKey } from './agent/opaqueActions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { createAgentEnvironment } from './agent/authority.mjs';
import { createAgentServices } from './agent/services.mjs';
import { loadAgentCredentialHash } from './agent/agentCredentials.mjs';
import { fixture, enforceKvWriteLimit, sessionId, origin, wallet } from './agentTestFixture.mjs';
import { createRegistryLoginBootstrapAdaptersWithWorkerDeps } from './registryLoginBootstrapBinding.js';
import { createWorkerExecutionServicesWithWorkerDeps } from './workerExecutionServiceBinding.js';
import { questionMemoryCache } from './agent/registryQuestionCore.mjs';
import { cacheKey } from './agent/registryQuestionCache.mjs';
import { deriveManagedDemoAccount } from './agent/managedAccounts.mjs';
import { issueAgentCredential } from './agent/agentCredentials.mjs';
import { SessionWriteCoordinator } from './sessionWriteCoordinator.js';
import { submitAgentResponseOnChain } from './agent/onChainResponses.mjs';
import { persistAgentSubmitRecord, SUBMITTED_RESULT_STATUSES } from './agent/agentSubmitQueue.mjs';

const pointer = Buffer.alloc(32, 3).toString('base64url');
const requestRecords = f => [...f.records.entries()].filter(([key]) => key.startsWith(`ce-agent:${sessionId}:telegram:submit-request:`)).map(([, value]) => JSON.parse(value));
const storedResponses = f => [...f.records.keys()].filter(key => /responses/.test(key) && !key.startsWith('ce-agent:')).length;
async function submissionFixture({ registry = false, queued = false } = {}) {
  const state = { revision: 1, uploads: 0, broadcasts: 0, rpcDown: false, bump: false, pending: false, payloads: [], uploadRequestIds: [], messages: [], messageOptions: [] };
  let config;
  const f = fixture({
    readCurrentSessionConfig: async () => ({ config, revision: state.revision }),
    createRegistryLoginBootstrapAdaptersWithWorkerDeps: args => ({ ...createRegistryLoginBootstrapAdaptersWithWorkerDeps(args), computeScopesForLogin: async () => ({ storage: true, arweave: true, groups: true }) }),
    createWorkerExecutionServicesWithWorkerDeps: args => {
      const real = createWorkerExecutionServicesWithWorkerDeps(args);
      return { ...real, storageRoute: async input => {
        if (input.path !== '/storage/upload') return real.storageRoute(input);
        const payload = await input.request.clone().json();
        if (payload.resource !== 'responses') return real.storageRoute(input);
        state.uploads++; state.payloads.push(payload.data); state.uploadRequestIds.push(payload.requestId);
        if (state.hold) { const hold = state.hold; state.hold = null; hold.entered(); await hold.released; }
        if (state.pending) { state.pending = false; return Response.json({ reason: 'upload_in_progress' }, { status: 503 }); }
        if (state.refuse) return Response.json({ reason: state.refuse }, { status: 403 });
        const response = registry ? Response.json({ id: pointer, backend: 'arweave', storageRef: { backend: 'arweave', id: pointer } }) : await real.storageRoute(input);
        if (!registry && state.bump) { state.bump = false; state.revision++; }
        if (state.lostReply && response.ok) { state.lostReply = false; return Response.json({ reason: 'fixture_lost_reply' }, { status: 503 }); }
        return response;
      } };
    },
    fetch: async (_url, init) => {
      const rpc = JSON.parse(init.body);
      if (state.rpcDown) return new Response('Fixture RPC outage', { status: 503 });
      if (rpc.method === 'eth_getTransactionCount') state.nonceReads = (state.nonceReads || 0) + 1;
      if (rpc.method === 'eth_sendRawTransaction') {
        state.broadcasts++;
        if (state.holdBroadcast) {
          const hold = state.holdBroadcast;
          state.holdBroadcast = null;
          hold.entered();
          await hold.released;
        }
        if (state.bump) { state.bump = false; state.revision++; }
        return Response.json({ result: ethers.keccak256(rpc.params[0]) });
      }
      return Response.json({ result: { eth_chainId: '0xaa37dc', eth_getTransactionCount: '0x2', eth_gasPrice: '0x3b9aca00', eth_estimateGas: '0x186a0' }[rpc.method] });
    },
  });
  config = f.config; const coordinated = f.withCoordinator();
  f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } };
  f.config.agentHttp = { managedAccountSubmitAllowed: true, asyncSubmitEnabled: queued };
  let credential, qid;
  if (registry) {
    f.config.sessionModeProfile.authority.mode = 'registry_canonical';
    f.config.storageProfile.backend = 'arweave';
    f.config.networkChainId = 11155420;
    f.config.contracts = { surveys: { address: '0x' + '1'.repeat(40) } };
    f.env.DEFAULT_RPC_URL = 'https://rpc.example';
    f.env.AGENT_RESPONSE_QUEUE = { send: async (body, options) => { state.messages.push(structuredClone(body)); state.messageOptions.push(options); } };
    const principal = { principalId: `durability-${queued ? 'queue' : 'direct'}`, kind: 'user', adapter: 'http' };
    const account = await deriveManagedDemoAccount({ principal, deploymentId: sessionId, rootSecret: f.env.AGENT_MANAGED_ROOT_SECRET });
    credential = await issueAgentCredential({ env: f.agentEnv, principal, credentialKind: 'user', sessionSlug: 'fixture', accountAddress: account.accountAddress, scopes: ['read_questions', 'draft_answers'] });
    qid = '0x' + '2'.repeat(64);
    for (const revision of [1, 2]) questionMemoryCache.set(cacheKey(`${sessionId}:${revision}:${account.accountAddress}:fixture`), {
      ok: true, complete: true, cachedAtMs: Date.now(), questions: [{ id: qid, questionId: qid, questionType: 'binary', sessionSlug: 'fixture', prompt: 'Fixture statement', visibility: 'public', storageRef: { backend: 'arweave', id: pointer } }],
    });
  } else {
    credential = await f.credential({ scopes: ['read_questions', 'pose_questions', 'draft_answers'] });
    const made = await f.request('/api/agent/questions/create', { method: 'POST', token: credential.token, body: { questions: [{ prompt: 'Fixture statement', questionType: 'binary' }] } });
    assert.equal(made.status, 200, await made.clone().text());
    qid = (await (await f.request('/api/agent/questions', { token: credential.token })).json()).questions[0].questionId;
  }
  const submit = (extra = {}) => f.request('/api/agent/preferences', { method: 'POST', token: credential.token,
    body: { preferences: [{ questionId: qid, value: 'agree' }], submit: true, humanApproved: true, ...extra } });
  return { f, state, submit, coordinated, credential, qid, listQuestions: () => f.request('/api/agent/questions', { token: credential.token }) };
}

for (const registry of [false, true]) test(`direct ${registry ? 'registry' : 'hosted'} submission records a known outcome after the revision changes`, async () => {
  const { f, state, submit } = await submissionFixture({ registry });
  state.bump = true;
  const first = await submit(); assert.equal(first.status, 200, await first.clone().text());
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  const retry = await submit(); assert.equal(retry.status, 200, await retry.clone().text());
  assert.equal((await retry.json()).submitted[0].replayed, true);
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, registry ? 1 : 0);
  if (!registry) assert.equal(storedResponses(f), 1);
});

test('RPC preparation failures retry the queue without another upload or uncertain broadcast', async () => {
  const { f, state, submit } = await submissionFixture({ registry: true, queued: true });
  state.rpcDown = true;
  assert.equal((await submit()).status, 200);
  const body = state.messages[0]; let delay;
  const first = await f.queue({ messages: [{ body, attempts: 1, ack() {}, retry: value => { delay = value.delaySeconds; } }] });
  assert.equal(first.results[0].retryable, true, JSON.stringify(first)); assert.ok(delay >= 60);
  assert.equal(first.results[0].reconciliationRequired, false);
  assert.equal(state.broadcasts, 0); assert.equal(state.uploads, 1);
  state.rpcDown = false;
  const retry = await f.queue({ messages: [{ body, attempts: 2, ack() {}, retry() { assert.fail('successful retry'); } }] });
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, 1);
});

test('direct RPC preparation failures retry without duplicating the retained upload', async () => {
  const { f, state, submit } = await submissionFixture({ registry: true });
  state.rpcDown = true;
  const first = await submit(); assert.equal(first.status, 422);
  const failed = requestRecords(f)[0];
  assert.equal(failed.status, 'direct_submit_failed');
  assert.equal(failed.onChain.retryable, true);
  assert.equal(failed.onChain.reconciliationRequired, false);
  assert.equal(state.broadcasts, 0);
  state.rpcDown = false;
  const retry = await submit(); assert.equal(retry.status, 200, await retry.clone().text());
  assert.equal((await retry.json()).submitted[0].requestId, failed.requestId);
  assert.equal(requestRecords(f)[0].answerRevision, 1);
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, 1);
});

test('overlapping identical hosted submissions replay one durable success', async () => {
  const { f, state, submit } = await submissionFixture();
  let ready, release;
  const successReached = new Promise(resolve => { ready = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const put = f.env.GROUP_KV.put.bind(f.env.GROUP_KV);
  f.env.GROUP_KV.put = async (key, value, options) => {
    if (key.includes(':telegram:canonical-answer:v1:') && JSON.parse(value).status === 'direct_submitted') { ready(); await held; }
    return put(key, value, options);
  };
  const first = submit(); await successReached;
  await new Promise(resolve => setTimeout(resolve, 5));
  const second = submit(); await new Promise(resolve => setTimeout(resolve, 15)); release();
  for (const response of await Promise.all([first, second])) assert.equal(response.status, 200, await response.clone().text());
  assert.equal(storedResponses(f), 1); assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  assert.ok(state.payloads.every(payload => JSON.stringify(payload) === JSON.stringify(state.payloads[0])));
});

test('hosted receipt in-progress is retryable and reuses the original payload timestamp', async () => {
  const { f, state, submit } = await submissionFixture();
  state.pending = true;
  const first = await submit(); const failure = await first.json();
  assert.equal(failure.skipped[0].retryable, true);
  assert.equal(requestRecords(f)[0].onChain.reconciliationRequired, false);
  const retry = await submit(); assert.equal(retry.status, 200, await retry.clone().text());
  assert.deepEqual(state.payloads[0], state.payloads[1]); assert.equal(storedResponses(f), 1);
});

test('a retry refused after an interrupted hosted attempt reports its refusal, and the answer is stored once', async () => {
  const { f, state, submit, coordinated } = await submissionFixture();
  const journal = () => [...coordinated.durable.entries()].find(([key]) => key.startsWith('ce-agent-submit:'))[1];
  // The first attempt is admitted and refused, and is cut off before its outcome is recorded.
  const put = coordinated.storage.put;
  let interrupt = true;
  coordinated.storage.put = async (key, value) => {
    if (interrupt && key.startsWith('ce-agent-submit:') && value.status === 'direct_submit_failed') {
      interrupt = false; throw new Error('Fixture request cut off');
    }
    return put(key, value);
  };
  state.refuse = 'gate_not_met';
  await submit();
  assert.equal(interrupt, false);
  assert.equal(journal().status, 'direct_submit_in_progress');
  const admitted = journal().onChain.submissionAttemptId;
  for (let attempt = 0; attempt < 2; attempt++) {
    const refused = (await (await submit()).json()).skipped[0];
    // As for a refusal with no interrupted attempt before it: not "in progress, send it again".
    assert.deepEqual([refused.reason, refused.retryable === true], ['hosted_submit_failed', false], JSON.stringify(refused));
    assert.equal(journal().status, 'direct_submit_failed');
    assert.notEqual(journal().onChain.submissionAttemptId, admitted);
  }
  state.refuse = '';
  const stored = await submit();
  assert.equal(stored.status, 200, await stored.clone().text());
  assert.equal((await stored.json()).submitted.length, 1);
  assert.equal(journal().status, 'direct_submitted');
  // Every attempt sent the bytes the first one was admitted with, under one upload id.
  assert.ok(state.payloads.every(payload => JSON.stringify(payload) === JSON.stringify(state.payloads[0])));
  assert.equal(new Set(state.uploadRequestIds).size, 1);
  assert.equal(storedResponses(f), 1);
});

test('a draft whose history cannot be read is skipped as retryable, and a retry submits it', async () => {
  const { f, submit, qid } = await submissionFixture();
  const get = f.env.GROUP_KV.get;
  let failures = 1;
  f.env.GROUP_KV.get = async (key) => {
    if (key.includes(':telegram:answer-draft:') && failures-- > 0) throw new Error('fixture KV outage');
    return get(key);
  };
  const failed = await submit();
  assert.equal(failed.status, 422);
  assert.deepEqual((await failed.json()).skipped, [{ questionId: qid, reason: 'answer_draft_read_failed', retryable: true }]);
  const retry = await submit(); assert.equal(retry.status, 200, await retry.clone().text());
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
});

test('disabled direct submission reports failure and is not counted as an answer', async () => {
  const { f, state, submit } = await submissionFixture();
  f.config.agentHttp.managedAccountSubmitAllowed = false;
  const response = await submit(); const body = await response.json();
  assert.equal(body.ok, false); assert.equal(body.submittedCount, 0); assert.equal(state.uploads, 0);
  assert.equal(body.skipped[0].reason, 'direct_submit_disabled');
  assert.ok(!SUBMITTED_RESULT_STATUSES.includes('submit_request_created'));
  assert.ok(requestRecords(f).every(record => !SUBMITTED_RESULT_STATUSES.includes(record.status)));
});


test('independent isolates share submission bytes and a late failed outcome cannot replace success', async () => {
  const { persistAgentSubmitRequest: submitA } = await import('./agent/answerSubmission.mjs?durability-isolate=a');
  const { persistAgentSubmitRequest: submitB } = await import('./agent/answerSubmission.mjs?durability-isolate=b');
  const f = fixture(); f.withCoordinator(); f.config.agentHttp.managedAccountSubmitAllowed = true;
  const credential = await f.credential();
  const loaded = await loadAgentCredentialHash({ env: f.agentEnv, tokenHash: credential.tokenHash });
  let releaseUploads, releaseSuccess;
  const bothUploads = new Promise(resolve => { releaseUploads = resolve; });
  const successPersisted = new Promise(resolve => { releaseSuccess = resolve; });
  const payloads = [];
  const environment = () => {
    const env = createAgentEnvironment({ env: f.env, config: f.config, revision: 1, slug: 'fixture', origin });
    env.AGENT_CONTEXT.address = wallet.address;
    env.AGENT_CONTEXT.auth = { delegation: loaded.record };
    const services = createAgentServices({ env: f.env, agentEnv: env, deps: {
      readCurrentSessionConfig: async () => ({ config: f.config, revision: 1 }),
      computeScopesForLogin: async () => ({ storage: true }),
    } });
    env.AGENT_SERVICES = { ...services,
      persistSubmitOutcome: async record => {
        const result = await services.persistSubmitOutcome(record);
        if (record.status === 'direct_submitted') releaseSuccess();
        return result;
      },
      storage: async (path, { body } = {}) => {
        payloads.push(body.data);
        const index = payloads.length;
        if (index === 2) releaseUploads();
        await bothUploads;
        if (index === 2) {
          await successPersisted;
          return Response.json({ error: 'upload_in_progress' }, { status: 503 });
        }
        return Response.json({ id: 'stored', storageRef: { id: 'stored', backend: 'cloudflare' } });
      },
    };
    return env;
  };
  const args = savedAt => ({ normalized: { user: { telegramUserId: 'fixture-principal' }, chat: {} }, sessionSlug: 'fixture', selectedQuestionId: 'ceq_fixture',
    question: { questionId: 'ceq_fixture', sessionSlug: 'fixture', prompt: 'Fixture question', questionType: 'binary' },
    draft: { status: 'draft_saved', sessionSlug: 'fixture', questionId: 'ceq_fixture', answerLabel: 'Agree', answerValue: '"Agree"', controlType: 'agree_unsure_disagree', origin: { savedAt }, selectedAt: savedAt } });
  const results = await Promise.all([
    submitA({ env: environment(), ...args('2026-01-01T00:00:00.001Z'), createdAt: '2026-10-27T12:00:00.001Z' }),
    submitB({ env: environment(), ...args('2026-01-01T00:00:00.002Z'), createdAt: '2026-10-27T12:00:00.002Z' }),
  ]);
  assert.deepEqual(payloads[0], payloads[1]);
  assert.ok(results.every(result => result.ok && result.status === 'direct_submitted'), JSON.stringify(results));
  const stored = [...f.records.values()].map(value => JSON.parse(value)).filter(record => record.onChain);
  // The receipt and its session and user indexes, and the permanent answer with its session and user indexes.
  assert.equal(stored.length, 6);
  assert.ok(stored.every(record => record.status === 'direct_submitted'));
  const record = requestRecords(f)[0];
  assert.equal(record.draftProvenance.submittedAt, record.createdAt);
  assert.ok(record.draftProvenance.draftToSubmitMs > 0);
  assert.ok(Date.parse(record.createdAt) > Date.parse(record.draftProvenance.origin.savedAt));
});


for (const registry of [false, true]) test(`coordinator repairs a partial ${registry ? 'registry' : 'hosted'} outcome projection after one second without repeating effects`, async () => {
  const { f, state, submit, coordinated } = await submissionFixture({ registry });
  let time = Date.now(), fail = true;
  coordinated.coordinator.now = () => time;
  const put = f.env.GROUP_KV.put.bind(f.env.GROUP_KV);
  f.env.GROUP_KV.put = async (key, value, options) => {
    if (fail && key.includes(':telegram:submit-request:') && JSON.parse(value).status === 'direct_submitted') {
      fail = false; throw new Error('Fixture projection unavailable');
    }
    return put(key, value, options);
  };
  const limited = enforceKvWriteLimit(f.env.GROUP_KV, () => time);
  const response = await submit();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(requestRecords(f).length, 0);
  const journal = [...coordinated.durable.entries()].find(([key]) => key.startsWith('ce-agent-submit:'))[1];
  assert.equal(journal.status, 'direct_submitted');
  assert.equal(journal.kvProjection.pending, true);
  assert.equal(await coordinated.storage.getAlarm(), time + 1000);
  const beforeRepair = limited.writes.length;
  // Simulate an isolate restart. No queue binding or repeated user request is needed.
  const restarted = new SessionWriteCoordinator({ storage: coordinated.storage }, f.env, { now: () => time });
  time += 999;
  await restarted.alarm();
  assert.equal(limited.writes.length, beforeRepair, 'repair must not wait or write before its due time');
  time += 1;
  await restarted.alarm();
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  assert.deepEqual(limited.rejected, []);
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, registry ? 1 : 0);
  assert.ok(![...coordinated.durable.keys()].some(key => key.startsWith('ce-agent-submit-projection:')));
});

for (const registry of [false, true]) test(`failed durable ${registry ? 'registry' : 'hosted'} admission retries with no prior effect`, async () => {
  const { f, state, submit, coordinated } = await submissionFixture({ registry });
  const put = coordinated.storage.put;
  let fail = true;
  coordinated.storage.put = async (key, value) => {
    if (fail && key.startsWith('ce-agent-submit:') && value.onChain?.stage === 'admitted') {
      fail = false; throw new Error('Fixture durable intent unavailable');
    }
    return put(key, value);
  };
  assert.equal((await submit()).status, 422);
  assert.equal(state.uploads, 0); assert.equal(state.broadcasts, 0);
  const retried = await submit();
  assert.equal(retried.status, 200, await retried.clone().text());
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, registry ? 1 : 0);
});


test('a lost hosted reply replays the exact stored payload after a question prompt edit', async () => {
  const { f, state, submit, listQuestions, coordinated } = await submissionFixture();
  assert.equal((await (await listQuestions()).json()).questions[0].prompt, 'Fixture statement');
  state.lostReply = true;
  assert.equal((await submit()).status, 422);
  assert.equal(storedResponses(f), 1);
  const editedPrompt = 'Edited fixture question';
  // The proposal is this fixture's authoritative question source. Change it,
  // and prove the public reader sees the edit before attempting receipt replay.
  for (const [key, value] of f.records) if (key.includes(':telegram:proposed-question:')) {
    f.records.set(key, JSON.stringify({ ...JSON.parse(value), prompt: editedPrompt }));
  }
  assert.equal((await (await listQuestions()).json()).questions[0].prompt, editedPrompt);
  const retried = await submit();
  assert.equal(retried.status, 200, await retried.clone().text());
  assert.equal(state.uploads, 2);
  assert.deepEqual(state.payloads[0], state.payloads[1]);
  assert.equal(storedResponses(f), 1);
  coordinated.coordinator.now = () => Date.now() + 1000;
  await coordinated.coordinator.alarm();
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
});


for (const registry of [false, true]) test(`a lost ${registry ? 'registry' : 'hosted'} admission reply does not strand a request before effects`, async () => {
  const { f, state, submit } = await submissionFixture({ registry });
  const get = f.env.CE_SESSION_COORDINATOR.get;
  let lose = true;
  f.env.CE_SESSION_COORDINATOR.get = id => {
    const stub = get(id);
    return { fetch: async (url, init) => {
      const response = await stub.fetch(url, init);
      if (lose && url.endsWith('/agent-submit/begin') && response.ok) {
        lose = false; return Response.json({ ok: false, reason: 'fixture_lost_admission_reply' }, { status: 503 });
      }
      return response;
    } };
  };
  assert.equal((await submit()).status, 422);
  assert.equal(state.uploads, 0); assert.equal(state.broadcasts, 0);
  const retried = await submit();
  assert.equal(retried.status, 200, await retried.clone().text());
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, registry ? 1 : 0);
});

for (const registry of [false, true]) test(`fast ${registry ? 'registry' : 'hosted'} submits succeed with one KV write per key per second`, async () => {
  const { f, state, submit, coordinated } = await submissionFixture({ registry });
  const time = Date.now();
  coordinated.coordinator.now = () => time;
  const limited = enforceKvWriteLimit(f.env.GROUP_KV, () => time);
  const response = await submit();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, registry ? 1 : 0);
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  assert.deepEqual(limited.rejected, []);
  const projections = limited.writes.filter(({ key }) => /:(canonical-answer|canonical-answer-by-session|submit-request|submit-request-by-session|submit-request-by-user):/.test(key));
  assert.equal(projections.length, 5, 'only the finished outcome is projected');
});

for (const supplied of ['2031-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z', 'query']) test(`submission provenance ignores caller createdAt: ${supplied}`, async () => {
  const { f, state, submit, credential, qid } = await submissionFixture();
  const before = Date.now();
  const response = supplied === 'query'
    ? await f.request('/api/agent/preferences?createdAt=2031-01-01T00%3A00%3A00.000Z', { method: 'POST', token: credential.token,
      body: { preferences: [{ questionId: qid, value: 'agree' }], submit: true, humanApproved: true } })
    : await submit({ createdAt: supplied });
  const after = Date.now();
  assert.equal(response.status, 200, await response.clone().text());
  const record = requestRecords(f)[0];
  assert.ok(Date.parse(record.createdAt) >= before && Date.parse(record.createdAt) <= after);
  assert.equal(state.payloads[0].timeStamp, Date.parse(record.createdAt));
  assert.equal(record.draftProvenance.submittedAt, record.createdAt);
  assert.ok(Date.parse(record.draftProvenance.origin.savedAt) >= before && Date.parse(record.draftProvenance.origin.savedAt) <= after);
  assert.ok(record.draftProvenance.draftToSubmitMs >= 0 && record.draftProvenance.draftToSubmitMs <= after - before);
});

test('a lost re-admission reply retains an uploaded registry payload through cleanup and retry', async () => {
  const { f, state, submit, coordinated } = await submissionFixture({ registry: true });
  state.rpcDown = true;
  assert.equal((await submit()).status, 422);
  const saved = requestRecords(f)[0];
  assert.equal(saved.onChain.storageId, pointer);
  const get = f.env.CE_SESSION_COORDINATOR.get;
  let lose = true;
  f.env.CE_SESSION_COORDINATOR.get = id => {
    const stub = get(id);
    return { fetch: async (url, init) => {
      const response = await stub.fetch(url, init);
      if (lose && url.endsWith('/agent-submit/begin') && response.ok) {
        lose = false; return Response.json({ ok: false, reason: 'fixture_lost_readmission_reply' }, { status: 503 });
      }
      return response;
    } };
  };
  assert.equal((await submit()).status, 422);
  const retained = [...coordinated.durable.entries()].find(([key]) => key.startsWith('ce-agent-submit:'))[1];
  assert.equal(retained.onChain.storageId, pointer);
  state.rpcDown = false;
  const response = await submit();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(state.uploads, 1); assert.equal(state.broadcasts, 1);
});


for (const registry of [false, true]) test(`invalid ${registry ? 'registry' : 'hosted'} payloads fail before admission`, async () => {
  let admissions = 0, effects = 0;
  const env = { AGENT_DIRECT_SUBMIT_ENABLED: 'true', DEFAULT_RPC_URL: 'https://rpc.example',
    AGENT_CONTEXT: { address: wallet.address, sessionId, origin, config: { agentHttp: { managedAccountSubmitAllowed: true } } },
    AGENT_SERVICES: { current: async () => ({}), upload: async () => { effects++; throw new Error('Unexpected upload'); } } };
  const session = { sessionSlug: 'fixture', managedAccountSubmitAllowed: true, corsWorkerUrl: origin, surveysAddress: '0x' + '1'.repeat(40),
    networkChainId: 11155420, contracts: { surveys: { address: '0x' + '1'.repeat(40) } },
    sessionModeProfile: { authority: { mode: registry ? 'registry_canonical' : 'worker_canonical' } } };
  for (const question of [
    { questionType: 'rating', ratingMin: 1, ratingMax: 5 },
    { questionType: 'multichoice', options: ['First', 'Second'], maxSelections: 1 },
    { questionType: 'quadratic', options: ['First', 'Second'], quadraticBudget: 9 },
  ]) {
    const result = await submitAgentResponseOnChain({ env, session, account: { accountAddress: wallet.address },
      questionRef: { ...question, questionId: '0x' + '2'.repeat(64) }, answer: { value: 'invalid' }, idempotencyKey: 'invalid-payload',
      beforeUpload: async () => { admissions++; }, fetchImpl: async () => { effects++; throw new Error('Unexpected fetch'); } });
    assert.equal(result.retryable, false, JSON.stringify(result));
    assert.equal(result.status, 422, JSON.stringify(result));
    assert.equal(result.ok, false);
  }
  assert.equal(admissions, 0); assert.equal(effects, 0);
});

test('a queued answer made invalid by a schema edit fails permanently before admission', async () => {
  const { f, state, submit, qid, coordinated } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  for (const cached of questionMemoryCache.values()) {
    const question = cached.questions?.find(row => row.questionId === qid);
    if (question) Object.assign(question, { questionType: 'multichoice', options: ['First', 'Second'], maxSelections: 1 });
  }
  let acked = 0;
  const result = await f.queue({ messages: [{ body: state.messages[0], attempts: 1, ack: () => { acked++; },
    retry: () => assert.fail('invalid payload must not retry') }] });
  assert.equal(result.results[0].retryable, false, JSON.stringify(result));
  assert.equal(result.results[0].reason, 'multichoice_answer_invalid');
  assert.equal(acked, 1); assert.equal(state.uploads, 0); assert.equal(state.broadcasts, 0);
  const reservation = coordinated.durable.get('ce-agent-submit:' + sessionId + ':' + state.messages[0].requestId);
  assert.equal(reservation.status, 'direct_submit_failed');
  assert.equal(reservation.onChain.submissionAttemptId, undefined, 'no upload was admitted');
  assert.ok(requestRecords(f).every(record => !SUBMITTED_RESULT_STATUSES.includes(record.status)));
});


for (const queueDown of [false, true]) test(`a queued broadcast survives a rate-limited projection and restart (queue unavailable: ${queueDown})`, async () => {
  const { f, state, submit, coordinated } = await submissionFixture({ registry: true, queued: true });
  let time = Date.now();
  coordinated.coordinator.now = () => time;
  const limited = enforceKvWriteLimit(f.env.GROUP_KV, () => time);
  assert.equal((await submit()).status, 200);
  if (queueDown) f.env.AGENT_RESPONSE_QUEUE.send = async () => { throw Error('queue unavailable'); };
  const delivery = state.messages[0];
  const { result, ack } = await consumeDelivery(f, delivery);
  assert.equal(result.status, 'direct_submitted');
  assert.equal(ack, 1);
  assert.ok(limited.rejected.length > 0, 'exercise the per-key KV limit');
  const saved = coordinated.durable.get('ce-agent-submit:' + sessionId + ':' + delivery.requestId);
  assert.equal(saved.status, 'direct_submitted');
  assert.equal(saved.kvProjection.pending, true);
  assert.equal(state.messages.length, 1, 'the repair alarm has no queue dependency');
  const restarted = new SessionWriteCoordinator({ storage: coordinated.storage }, f.env, { now: () => time });
  time += 1000;
  await restarted.alarm();
  assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  assert.equal((await consumeDelivery(f, delivery)).result.ok, true);
  assert.equal(state.uploads, 1);
  assert.equal(state.broadcasts, 1);
});

test('a failed journal write and failed recovery publication do not claim a durable result', async () => {
  const { f, state, submit, coordinated } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  const put = coordinated.storage.put;
  coordinated.storage.put = async (key, value) => {
    if (key.startsWith('ce-agent-submit:') && value.status === 'direct_submitted') throw Error('unavailable');
    return put(key, value);
  };
  f.env.AGENT_RESPONSE_QUEUE.send = async () => { throw Error('unavailable'); };
  const { result } = await consumeDelivery(f, state.messages[0]);
  assert.equal(result.persistenceOnlyQueued, false);
  assert.equal(result.reason, 'submit_result_persistence_failed');
  assert.equal(result.onChain.ok, true);
  assert.equal(state.broadcasts, 1);
});

for (const queued of [false, true]) test(`${queued ? 'queued' : 'hosted'} A-B-A edits get distinct revisions and each retry replays`, async () => {
  const { f, state, submit, qid, coordinated } = await submissionFixture({ registry: queued, queued });
  const ids = [];
  for (const [index, value] of ['agree', 'disagree', 'agree'].entries()) {
    const input = { preferences: [{ questionId: qid, value }] };
    const first = await submit(input);
    assert.equal(first.status, 200, await first.clone().text());
    const result = (await first.json()).submitted[0];
    assert.equal(result.replayed, false);
    ids.push(result.requestId);
    if (queued) {
      const delivery = state.messages.at(-1);
      const consumed = await f.queue({ messages: [{ body: delivery, attempts: 1, ack() {}, retry() { assert.fail('successful edit'); } }] });
      assert.equal(consumed.ok, true, JSON.stringify(consumed));
    }
    const retry = await submit(input);
    assert.equal(retry.status, 200, await retry.clone().text());
    const replay = (await retry.json()).submitted[0];
    assert.equal(replay.replayed, true);
    assert.equal(replay.requestId, result.requestId);
    assert.equal(state.uploads, index + 1);
    assert.equal(requestRecords(f).find(record => record.requestId === result.requestId).answerRevision, index + 1);
  }
  assert.equal(new Set(ids).size, 3);
  assert.equal(new Set(state.uploadRequestIds).size, 3);
  assert.ok(state.uploadRequestIds.every(id => id.length <= 200 && /^[A-Za-z0-9_-]{1,160}$/.test(id)));
  const canonical = [...f.records.entries()].filter(([key]) => key.includes(':telegram:canonical-answer:v1:')).map(([, value]) => JSON.parse(value));
  assert.deepEqual(canonical.map(record => record.answerRevision).sort(), [1, 2, 3]);
  const current = selectCurrentSubmittedAnswers(await loadSubmittedResultRecords(f.agentEnv, 'fixture'));
  assert.equal(current.length, 1); assert.equal(current[0].label, 'Agree'); assert.equal(current[0].answerRevision, 3);
  const heads = [...coordinated.durable.entries()].filter(([key]) => key.startsWith('ce-agent-answer-head:')).map(([, head]) => head);
  assert.equal(heads.length, 1); assert.equal(heads[0].revision, 3); assert.equal(heads[0].requestId, ids[2]);
});

test('hosted readers, history and Agent agree when the first upload arrives last and both claims share a clock tick', async () => {
  const { f, state, submit, qid, coordinated } = await submissionFixture();
  const tick = Date.now();
  coordinated.coordinator.now = () => tick;
  const send = value => submit({ preferences: [{ questionId: qid, value }] });
  let entered, release;
  const storing = new Promise(resolve => { entered = resolve; });
  state.hold = { entered, released: new Promise(resolve => { release = resolve; }) };
  const first = send('agree');
  await storing;
  const second = await send('disagree').finally(release);
  assert.equal(second.status, 200, await second.clone().text());
  assert.equal((await first).status, 200);
  const replay = await send('disagree');
  assert.equal((await replay.json()).submitted[0].replayed, true);
  assert.equal(state.uploads, 2);

  const history = requestRecords(f).sort((a, b) => a.answerRevision - b.answerRevision);
  assert.deepEqual(history.map(record => record.answerRevision), [1, 2]);
  const stored = [...f.records.values()].map(value => JSON.parse(value))
    .filter(row => row.metadata?.resource === 'responses' && row.payloadBase64url)
    .map(({ metadata, payloadBase64url }) => ({
      storageId: metadata.id, createdAt: metadata.createdAt, responder: metadata.responder,
      payload: JSON.parse(Buffer.from(payloadBase64url, 'base64url').toString()),
    }));
  assert.equal(stored.length, 2);
  const current = selectCurrentSubmittedAnswers(await loadSubmittedResultRecords(f.agentEnv, 'fixture'));
  const hosted = latestAnswersByQuestion(stored, { sessionSlug: 'fixture', sessionId }).get(qid);
  assert.equal(current[0].label, 'Disagree');
  assert.equal([...hosted.values()][0].payload.answer.value, current[0].label);
  assert.deepEqual(history.map(record => record.onChain.storageRef.createdAt),
    [new Date(tick).toISOString(), new Date(tick + 1).toISOString()]);
});

test('A, B, then A again while the first A is still being stored ends on A', async () => {
  const { f, state, submit, qid } = await submissionFixture();
  const send = value => submit({ preferences: [{ questionId: qid, value }] });
  let entered, release;
  const firstStoring = new Promise(resolve => { entered = resolve; });
  state.hold = { entered: () => entered(), released: new Promise(resolve => { release = resolve; }) };
  const first = send('agree');
  await firstStoring;
  assert.equal((await send('disagree')).status, 200);
  const last = send('agree');
  setTimeout(release, 20);
  const replies = [];
  for (const response of await Promise.all([first, last])) {
    assert.equal(response.status, 200, await response.clone().text());
    replies.push((await response.json()).submitted[0]);
  }
  assert.equal(replies[1].replayed, false, 'the last A is stored, not taken for the first');
  assert.notEqual(replies[1].requestId, replies[0].requestId);
  assert.equal(state.uploads, 3);
  const current = selectCurrentSubmittedAnswers(await loadSubmittedResultRecords(f.agentEnv, 'fixture'));
  assert.deepEqual([current.length, current[0].label, current[0].answerRevision], [1, 'Agree', 3]);
});

test('a late retry of an older answer never replaces a newer one stored meanwhile', async () => {
  const { f, state, submit, qid } = await submissionFixture({ registry: true, queued: true });
  const send = value => submit({ preferences: [{ questionId: qid, value }] });
  const deliver = (body, attempts) => f.queue({ messages: [{ body, attempts, ack() {}, retry() {} }] });
  state.rpcDown = true;
  assert.equal((await send('agree')).status, 200);
  const first = state.messages[0];
  assert.equal((await deliver(first, 1)).results[0].retryable, true);
  state.rpcDown = false;
  assert.equal((await send('disagree')).status, 200);
  assert.equal((await deliver(state.messages[1], 1)).ok, true);
  assert.equal(state.broadcasts, 1);
  const late = await deliver(first, 2);
  assert.equal(state.broadcasts, 1, 'the older answer is not written over the newer one: ' + JSON.stringify(late));
  const current = selectCurrentSubmittedAnswers(await loadSubmittedResultRecords(f.agentEnv, 'fixture'));
  assert.deepEqual(current.map(answer => [answer.label, answer.answerRevision]), [['Disagree', 2]]);
});

test('a duplicate delivery that finds a newer answer leaves the stored outcome of the first alone', async () => {
  const { f, state, submit, qid } = await submissionFixture({ registry: true, queued: true });
  const send = value => submit({ preferences: [{ questionId: qid, value }] });
  const deliver = body => f.queue({ messages: [{ body, attempts: 1, ack() {}, retry() {} }] });
  assert.equal((await send('agree')).status, 200);
  const first = state.messages[0];
  const receiptKey = `ce-agent:${sessionId}:telegram:submit-request:${first.requestId}`;
  const queuedReceipt = f.records.get(receiptKey);
  assert.equal(JSON.parse(queuedReceipt).status, 'submit_queued');
  assert.equal((await deliver(first)).ok, true);
  const storedReceipt = f.records.get(receiptKey);
  assert.equal((await send('disagree')).status, 200);
  assert.equal((await deliver(state.messages[1])).ok, true);
  // Another isolate sees the old pending index even though the journal has settled.
  const get = f.records.get.bind(f.records);
  f.records.get = key => key === receiptKey ? queuedReceipt : get(key);
  const duplicate = await deliver(first);
  assert.equal(duplicate.results[0].status, 'direct_submitted');
  assert.equal(duplicate.results[0].replayed, true);
  assert.equal(get(receiptKey), storedReceipt);
  assert.equal(state.broadcasts, 2);
});

test('a retried first answer still lands when the newer edit was never stored', async () => {
  const { f, state, submit, qid } = await submissionFixture({ registry: true, queued: true });
  const send = value => submit({ preferences: [{ questionId: qid, value }] });
  const deliver = (body, attempts) => f.queue({ messages: [{ body, attempts, ack() {}, retry() {} }] });
  state.rpcDown = true;
  assert.equal((await send('agree')).status, 200);
  assert.equal((await deliver(state.messages[0], 1)).results[0].retryable, true);
  // A newer edit is claimed and queued, but its delivery has not run.
  assert.equal((await send('disagree')).status, 200);
  state.rpcDown = false;
  assert.equal((await deliver(state.messages[0], 2)).ok, true);
  assert.equal(state.broadcasts, 1);
});

test('an answer sent again after its 30-day receipt lapsed replays how it ended and stays counted', async () => {
  const { f, state, submit } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  assert.equal((await f.queue({ messages: [{ body: state.messages[0], attempts: 1, ack() {}, retry() {} }] })).ok, true);
  // The rolling receipts lapse; the permanent answer record stays.
  const lapsed = [...f.records.keys()].filter(key => key.includes(':telegram:submit-request'));
  assert.ok(lapsed.length > 0);
  for (const key of lapsed) f.records.delete(key);
  const again = await submit();
  assert.equal(again.status, 200, await again.clone().text());
  assert.equal((await again.json()).submitted[0].replayed, true);
  assert.equal(state.messages.length, 1, 'nothing is queued again');
  const current = selectCurrentSubmittedAnswers(await loadSubmittedResultRecords(f.agentEnv, 'fixture'));
  assert.deepEqual(current.map(answer => answer.label), ['Agree']);
});

test('an answered question stays answered on the agent route after its 30-day receipts lapse', async () => {
  const { f, submit, listQuestions } = await submissionFixture();
  assert.equal((await submit()).status, 200);
  const before = await (await listQuestions()).json();
  assert.equal(before.answerState.answeredCount, 1);
  const lapsed = [...f.records.keys()].filter(key => key.includes(':telegram:submit-request'));
  assert.ok(lapsed.length > 0);
  for (const key of lapsed) f.records.delete(key);
  const after = await (await listQuestions()).json();
  assert.deepEqual([after.answerState.answeredCount, after.answerState.unansweredCount], [1, 0]);
  assert.equal(after.questions[0].answeredByUser, true);
  assert.deepEqual(after.questions[0].myAnswer, before.questions[0].myAnswer);
});

test('a queued answer that never finishes stops counting when its 30-day receipts lapse', async () => {
  const { f, submit, listQuestions } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  assert.equal((await (await listQuestions()).json()).answerState.answeredCount, 1);
  const lapsed = [...f.records.keys()].filter(key => key.includes(':telegram:submit-request'));
  assert.ok(lapsed.length > 0);
  for (const key of lapsed) f.records.delete(key);
  const after = await (await listQuestions()).json();
  assert.deepEqual([after.answerState.answeredCount, after.answerState.unansweredCount], [0, 1]);
  assert.equal(after.questions[0].answeredByUser, false);
});

test('concurrent answer claims serialize different content and retain retries at the current head', async () => {
  const { coordinated, qid } = await submissionFixture();
  const claim = contentDigest => coordinated.coordinator.fetch(new Request('https://session-coordinator.internal/session-config/agent-submit/claim', {
    method: 'POST', body: JSON.stringify({ slug: 'fixture', expectedAuthority: { actor: wallet.address.toLowerCase(), revision: 1, authzEpoch: 1 },
      record: { sessionId, sessionSlug: 'fixture', principalId: 'fixture-agent', questionId: qid, transport: 'telegram_bot_submit', contentDigest } }),
  }));
  const responses = await Promise.all([claim('content-a'), claim('content-b')]);
  const claims = [];
  for (const response of responses) { assert.equal(response.status, 200, await response.clone().text()); claims.push((await response.json()).head); }
  assert.deepEqual(claims.map(head => head.revision), [1, 2]);
  assert.notEqual(claims[0].requestId, claims[1].requestId);
  assert.deepEqual((await (await claim('content-b')).json()).head, claims[1]);
  const third = (await (await claim('content-a')).json()).head;
  assert.equal(third.revision, 3); assert.notEqual(third.requestId, claims[0].requestId);
});

test('legacy answers without a head start at revision one and remain in history', async () => {
  const { f, submit, qid } = await submissionFixture();
  const idempotencyKey = buildSubmitIdempotencyKey({ transport: 'telegram_bot_submit', principal: 'fixture-agent', sessionSlug: 'fixture', questionId: qid,
    answer: { answerLabel: 'Agree', answerValue: 'Agree', controlType: 'binary' } });
  const requestId = buildOpaqueActionId(idempotencyKey);
  await persistAgentSubmitRecord({ env: f.agentEnv, record: { requestId, idempotencyKey, sessionSlug: 'fixture', questionId: qid,
    telegramUserId: 'fixture-agent', status: 'direct_submitted', createdAt: '2099-01-01T00:00:00Z', answer: { label: 'Disagree', value: 'Disagree' } } });
  const response = await submit();
  assert.equal(response.status, 200, await response.clone().text());
  const result = (await response.json()).submitted[0];
  assert.equal(result.replayed, false); assert.notEqual(result.requestId, requestId);
  const history = await loadSubmittedResultRecords(f.agentEnv, 'fixture');
  assert.equal(history.length, 2);
  assert.equal(selectCurrentSubmittedAnswers(history)[0].answerRevision, 1);
  assert.equal(selectCurrentSubmittedAnswers(history)[0].label, 'Agree');
});


test('a lost claim reply resumes the durable answer identity before any effect', async () => {
  const { f, state, submit, coordinated } = await submissionFixture();
  const get = f.env.CE_SESSION_COORDINATOR.get;
  let lose = true;
  f.env.CE_SESSION_COORDINATOR.get = id => {
    const stub = get(id);
    return { fetch: async (url, init) => {
      const response = await stub.fetch(url, init);
      if (lose && url.endsWith('/agent-submit/claim') && response.ok) {
        lose = false; return Response.json({ ok: false }, { status: 503 });
      }
      return response;
    } };
  };
  assert.equal((await submit()).status, 422); assert.equal(state.uploads, 0);
  const head = [...coordinated.durable.entries()].find(([key]) => key.startsWith('ce-agent-answer-head:'))[1];
  const response = await submit();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).submitted[0].requestId, head.requestId);
  assert.equal(requestRecords(f)[0].answerRevision, 1); assert.equal(state.uploads, 1);
});

const consumeDelivery = async (f, body, attempts = 1) => {
  let ack = 0, retry = 0;
  const { results: [result] } = await f.queue({ messages: [{ body, attempts, ack() { ack++; }, retry() { retry++; } }] });
  return { result, ack, retry };
};

for (const timing of ['before acknowledgement', 'before KV visibility']) {
  test(`a requeued answer is delivered exactly once ${timing}`, async () => {
    const { f, state, submit, listQuestions } = await submissionFixture({ registry: true, queued: true });
    assert.equal((await submit()).status, 200);
    state.rpcDown = true;
    const failed = await consumeDelivery(f, state.messages[0], 4);
    assert.equal(failed.result.onChain.safeToRetry, true);
    state.rpcDown = false;
    const adapter = f.env.AGENT_RESPONSE_QUEUE.send;
    const key = 'ce-agent:' + sessionId + ':telegram:submit-request:' + state.messages[0].requestId;
    const previous = f.records.get(key);
    let delivery;
    f.env.AGENT_RESPONSE_QUEUE.send = async body => {
      await adapter(body);
      if (timing === 'before acknowledgement') delivery = await consumeDelivery(f, body);
    };
    assert.equal((await submit()).status, 200);
    if (!delivery) {
      const get = f.records.get.bind(f.records);
      f.records.get = k => k === key ? previous : get(k);
      delivery = await consumeDelivery(f, state.messages[1]);
      f.records.get = get;
    }
    assert.equal(delivery.result.status, 'direct_submitted');
    assert.equal(delivery.ack, 1);
    for (const body of state.messages.slice(0, 2)) await consumeDelivery(f, body);
    assert.equal((await submit()).status, 200);
    assert.equal((await (await listQuestions()).json()).answerState.answeredCount, 1);
    assert.deepEqual([state.messages.length, state.uploads, state.broadcasts], [2, 1, 1]);
    assert.equal(requestRecords(f)[0].status, 'direct_submitted');
  });
}

test('a requeue repairs a stale failed user projection without sending a third message', async () => {
  const { f, state, submit, listQuestions } = await submissionFixture({ registry: true, queued: true });
  await submit();
  state.rpcDown = true;
  await consumeDelivery(f, state.messages[0], 4);
  state.rpcDown = false;
  const put = f.env.GROUP_KV.put;
  f.env.GROUP_KV.put = async (key, ...args) => {
    if (key.includes('telegram:submit-request-by-user:')) throw Error('index unavailable');
    return put(key, ...args);
  };
  await submit();
  f.env.GROUP_KV.put = put;
  assert.equal((await submit()).status, 200);
  assert.equal((await (await listQuestions()).json()).answerState.answeredCount, 1);
  assert.equal(state.messages.length, 2);
});

for (const mode of ['late upload', 'missing projection', 'unreadable projection']) {
  test(`a newer settled answer prevents an older broadcast with ${mode}`, async () => {
    const { f, state, submit, qid } = await submissionFixture({ registry: true, queued: true });
    await submit();
    let older, release;
    if (mode === 'late upload') {
      const entered = new Promise(resolve => {
        state.hold = { entered: resolve, released: new Promise(done => { release = done; }) };
      });
      older = consumeDelivery(f, state.messages[0]);
      await entered;
    }
    assert.equal((await submit({ preferences: [{ questionId: qid, value: 'disagree' }] })).status, 200);
    assert.equal((await consumeDelivery(f, state.messages[1])).result.status, 'direct_submitted');
    if (release) release();
    else {
      const get = f.records.get.bind(f.records);
      f.records.get = key => {
        if (!key.endsWith(':telegram:canonical-answer:v1:' + state.messages[1].requestId)) return get(key);
        if (mode === 'missing projection') return undefined;
        throw Error('temporary storage error');
      };
    }
    await (older || consumeDelivery(f, state.messages[0]));
    assert.equal(state.broadcasts, 1);
    assert.equal(requestRecords(f).find(row => row.answerRevision === 2).status, 'direct_submitted');
  });
}

test('a new revision waits for the in-flight RPC and reuses its upload on redelivery', async () => {
  const { f, state, submit, qid } = await submissionFixture({ registry: true, queued: true });
  await submit();
  let release;
  const entered = new Promise(resolve => {
    state.holdBroadcast = { entered: resolve, released: new Promise(done => { release = done; }) };
  });
  const first = consumeDelivery(f, state.messages[0]);
  await entered;
  assert.equal((await submit({ preferences: [{ questionId: qid, value: 'disagree' }] })).status, 200);
  const waiting = await consumeDelivery(f, state.messages[1]);
  assert.equal(waiting.retry, 1);
  assert.equal(waiting.result.reason, 'submit_writer_busy');
  assert.equal(state.broadcasts, 1);
  release();
  assert.equal((await first).result.ok, true);
  assert.equal((await consumeDelivery(f, state.messages[1], 2)).result.status, 'direct_submitted');
  assert.deepEqual([state.uploads, state.broadcasts], [2, 2]);
});

test('a lost send acknowledgement is invisible to progress and keeps the same reservation', async () => {
  const { f, state, submit, listQuestions } = await submissionFixture({ registry: true, queued: true });
  const send = f.env.AGENT_RESPONSE_QUEUE.send;
  f.env.AGENT_RESPONSE_QUEUE.send = async body => { await send(body); throw Error('lost reply'); };
  assert.equal((await submit()).status, 422);
  assert.equal((await (await listQuestions()).json()).answerState.answeredCount, 0);
  f.env.AGENT_RESPONSE_QUEUE.send = send;
  assert.equal((await submit()).status, 200);
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages[0].record.queueGeneration, state.messages[1].record.queueGeneration);
  await Promise.all(state.messages.map(body => consumeDelivery(f, body)));
  assert.deepEqual([state.uploads, state.broadcasts], [1, 1]);
});

test('a late direct registry upload cannot broadcast over a newer submitted answer', async () => {
  const { f, state, submit, qid, listQuestions } = await submissionFixture({ registry: true });
  let release;
  const entered = new Promise(resolve => {
    state.hold = { entered: resolve, released: new Promise(done => { release = done; }) };
  });
  const earlier = submit();
  await entered;
  try {
    assert.equal((await submit({ preferences: [{ questionId: qid, value: 'disagree' }] })).status, 200);
  } finally {
    release();
  }
  const late = await earlier;
  assert.equal(state.broadcasts, 1);
  assert.equal(late.status, 422);
  assert.equal((await late.json()).skipped[0].reason, 'superseded_by_newer_answer');
  assert.equal(requestRecords(f).find(row => row.answerRevision === 2).status, 'direct_submitted');
  assert.equal((await (await listQuestions()).json()).questions[0].myAnswer.label, 'Disagree');
});

test('a direct edit blocked by a previous RPC is retryable and retains its upload', async () => {
  const { state, submit, qid } = await submissionFixture({ registry: true });
  const edit = () => submit({ preferences: [{ questionId: qid, value: 'disagree' }] });
  let release;
  const entered = new Promise(resolve => {
    state.holdBroadcast = { entered: resolve, released: new Promise(done => { release = done; }) };
  });
  const earlier = submit();
  await entered;
  try {
    const waiting = await edit();
    assert.equal(waiting.status, 422);
    assert.deepEqual((await waiting.json()).skipped, [{ questionId: qid, reason: 'submit_writer_busy', retryable: true }]);
    assert.equal(state.broadcasts, 1);
  } finally {
    release();
    assert.equal((await earlier).status, 200);
  }
  assert.equal((await edit()).status, 200);
  assert.deepEqual([state.uploads, state.broadcasts], [2, 2]);
});

test('a queue redelivery during a temporary storage outage keeps its uploaded response', async () => {
  const { f, state, submit } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  const message = state.messages[0];
  state.rpcDown = true;
  assert.equal((await consumeDelivery(f, message)).retry, 1);
  state.rpcDown = false;
  const kv = f.env.GROUP_KV;
  const { get } = kv;
  kv.get = async (key, ...rest) => {
    if (typeof key === 'string' && key.includes('agent:credential:v2:')) throw new Error('temporary storage outage');
    return get(key, ...rest);
  };
  const unavailable = await consumeDelivery(f, message, 2);
  kv.get = get;
  assert.equal(unavailable.retry, 1, unavailable.result.reason);
  assert.equal(unavailable.ack, 0);
  assert.equal((await consumeDelivery(f, message, 3)).result.status, 'direct_submitted');
  assert.deepEqual([state.uploads, state.broadcasts], [1, 1]);
});

test('different registry questions from one account cannot consume the same pending nonce', async () => {
  const { state, submit, qid } = await submissionFixture({ registry: true });
  const other = '0x' + '3'.repeat(64);
  for (const { questions } of questionMemoryCache.values()) {
    const first = questions?.find(row => row.questionId === qid);
    if (first && !questions.some(row => row.questionId === other)) {
      questions.push({ ...first, id: other, questionId: other, prompt: 'Independent question' });
    }
  }
  const second = () => submit({ preferences: [{ questionId: other, value: 'disagree' }] });
  let release;
  const entered = new Promise(resolve => {
    state.holdBroadcast = { entered: resolve, released: new Promise(done => { release = done; }) };
  });
  const earlier = submit();
  await entered;
  try {
    const waiting = await second();
    assert.equal(state.nonceReads, 1);
    assert.equal(waiting.status, 422);
    assert.deepEqual((await waiting.json()).skipped, [{ questionId: other, reason: 'submit_writer_busy', retryable: true }]);
  } finally {
    release();
    assert.equal((await earlier).status, 200);
  }
  assert.equal((await second()).status, 200);
  assert.deepEqual([state.uploads, state.nonceReads, state.broadcasts], [2, 2, 2]);
});

for (const [type, shape, value, changed] of [
  ['freeform', {}, 'yes', { questionType: 'binary' }],
  ['binary', {}, 'agree', { questionType: 'freeform' }],
  ['quadratic', { options: ['Parks', 'Roads'] }, [2, 0], { options: ['Roads', 'Parks'] }],
]) test(`queued ${type} answers are never reinterpreted by a later question edit`, async () => {
  const { f, state, submit, qid, listQuestions } = await submissionFixture({ registry: true, queued: true });
  const current = [...questionMemoryCache.values()].flatMap(row => row.questions || []).filter(row => row.questionId === qid);
  for (const question of current) Object.assign(question, { questionType: type, ...shape });
  assert.equal((await submit({ preferences: [{ questionId: qid, value }] })).status, 200);
  for (const question of current) Object.assign(question, changed);
  const before = (await (await listQuestions()).json()).questions.find(row => row.questionId === qid);
  const { result, ack } = await consumeDelivery(f, state.messages[0]);
  assert.deepEqual([state.uploads, state.broadcasts], [0, 0]);
  assert.equal(before.answerStatus, 'needs_review');
  assert.equal(ack, 1);
  assert.equal(result.status, 'direct_submit_failed');
  assert.equal(result.retryable, false);
  assert.equal(result.reason, 'submission_question_changed');
});

test('a slow duplicate delivery sees the upload saved by a faster attempt', async () => {
  const { f, state, submit } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  const message = state.messages[0];
  let release, pause;
  const entered = new Promise(resolve => {
    pause = { entered: resolve, released: new Promise(done => { release = done; }) };
  });
  const get = f.env.CE_SESSION_COORDINATOR.get;
  f.env.CE_SESSION_COORDINATOR.get = id => {
    const stub = get(id);
    return { fetch: async (url, init) => {
      if (pause && url.endsWith('/agent-submit/queue-admit')) {
        const held = pause;
        pause = null;
        held.entered();
        await held.released;
      }
      return stub.fetch(url, init);
    } };
  };
  const delayed = consumeDelivery(f, message);
  await entered;
  try {
    state.rpcDown = true;
    assert.equal((await consumeDelivery(f, message)).retry, 1);
    assert.equal(state.uploads, 1);
  } finally {
    state.rpcDown = false;
    release();
  }
  assert.equal((await delayed).result.status, 'direct_submitted');
  assert.deepEqual([state.uploads, state.broadcasts], [1, 1]);
});

test('previously stored votes need review after a positional correction, even if the budget is unchanged', async () => {
  const { f, submit, qid, listQuestions } = await submissionFixture({ registry: true });
  const current = [...questionMemoryCache.values()].flatMap(row => row.questions || []).filter(row => row.questionId === qid);
  for (const question of current) Object.assign(question, { questionType: 'quadratic', options: ['Parks', 'Roads'] });
  assert.equal((await submit({ preferences: [{ questionId: qid, value: [2, 0] }] })).status, 200);
  const history = () => loadSubmittedResultRecords(f.agentEnv, 'fixture', { questionLookup: new Map([[qid, current[0]]]) });
  assert.equal((await history())[0].needsReview, undefined);
  assert.equal((await (await listQuestions()).json()).answerState.answeredCount, 1);
  for (const question of current) question.options = ['Roads', 'Parks'];
  assert.equal((await history())[0].needsReview, true);
  assert.equal((await (await listQuestions()).json()).answerState.answeredCount, 0);
  assert.equal((await submit({ preferences: [{ questionId: qid, value: [0, 2] }] })).status, 200);
  assert.deepEqual((await history()).map(row => !!row.needsReview), [true, false]);
});

test('a delayed failure before admission preserves an upload saved by another delivery', async () => {
  const { f, state, submit } = await submissionFixture({ registry: true, queued: true });
  assert.equal((await submit()).status, 200);
  const message = state.messages[0];
  const kv = f.env.GROUP_KV;
  const { get } = kv;
  let resume, started;
  const held = new Promise(resolve => { resume = resolve; });
  const checking = new Promise(resolve => { started = resolve; });
  kv.get = async (key, ...rest) => {
    if (typeof key === 'string' && key.includes('agent:credential:v2:')) {
      kv.get = get;
      started();
      await held;
      throw new Error('temporary storage outage');
    }
    return get(key, ...rest);
  };
  const delayed = consumeDelivery(f, message);
  await checking;
  try {
    state.rpcDown = true;
    assert.equal((await consumeDelivery(f, message)).retry, 1);
    assert.equal(state.uploads, 1);
  } finally {
    state.rpcDown = false;
    resume();
  }
  assert.equal((await delayed).retry, 1);
  assert.equal((await consumeDelivery(f, message, 2)).result.status, 'direct_submitted');
  assert.deepEqual([state.uploads, state.broadcasts], [1, 1]);
});

test('an abandoned registry broadcast lease expires after 60s so a changed answer is not wedged forever', async () => {
  const { f, state, submit, coordinated, qid } = await submissionFixture({ registry: true });
  let time = Date.now();
  coordinated.coordinator.now = () => time;
  let releaseStuck;
  let broadcastEntered;
  const entered = new Promise((resolve) => { broadcastEntered = resolve; });
  state.holdBroadcast = {
    entered: broadcastEntered,
    released: new Promise((resolve) => { releaseStuck = resolve; }),
  };
  const stuck = submit();
  await entered;
  const busy = await submit({ preferences: [{ questionId: qid, value: 'disagree' }] });
  assert.equal(busy.status, 422);
  assert.equal((await busy.json()).skipped[0].reason, 'submit_writer_busy');

  time += 60_001;
  const recovered = await submit({ preferences: [{ questionId: qid, value: 'disagree' }] });
  assert.equal(recovered.status, 200, await recovered.clone().text());
  releaseStuck();
  await stuck;
});

test('a queued broadcast that finishes after its 60s lease expired still advances highestSettledRevision', async () => {
  const { f, state, submit, coordinated, qid } = await submissionFixture({ registry: true, queued: true });
  let time = Date.now();
  coordinated.coordinator.now = () => time;

  // Revision 1 queued (held back)
  assert.equal((await submit({ preferences: [{ questionId: qid, value: 'agree' }] })).status, 200);
  // Revision 2 queued and enters broadcast
  assert.equal((await submit({ preferences: [{ questionId: qid, value: 'disagree' }] })).status, 200);
  let releaseRev2;
  let signalEntered;
  const broadcastStarted = new Promise((resolve) => { signalEntered = resolve; });
  state.holdBroadcast = {
    entered: signalEntered,
    released: new Promise((resolve) => { releaseRev2 = resolve; }),
  };
  const rev2Delivery = consumeDelivery(f, state.messages[1]);
  await broadcastStarted;

  // Lease expires (>60s) and Revision 3 is claimed (not yet delivered), clearing the expired broadcastAttempt on head
  time += 60_001;
  assert.equal((await submit({ preferences: [{ questionId: qid, value: 'unsure' }] })).status, 200);
  state.holdBroadcast = null;
  releaseRev2();
  assert.equal((await rev2Delivery).result.status, 'direct_submitted');

  // Even if KV canonical projection for Revision 2 is missing, Revision 1 must see highestSettledRevision >= 2 and skip broadcast
  const get = f.records.get.bind(f.records);
  f.records.get = (key) => (
    key.endsWith(':telegram:canonical-answer:v1:' + state.messages[1].requestId) ? undefined : get(key)
  );
  const lateRev1 = await consumeDelivery(f, state.messages[0]);
  assert.equal(lateRev1.result.reason, 'superseded_by_newer_answer');
  assert.equal(state.broadcasts, 1);
});
