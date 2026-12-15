import assert from 'node:assert/strict';
import test from 'node:test';
import { Wallet } from 'ethers';

import { buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';
import { createAgentEnvironment } from './agent/authority.mjs';
import { issueAgentCredential } from './agent/agentCredentials.mjs';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';
import { RESULTS_ANALYSIS_SCAN_LIMITS } from './storageScanBudget.js';
import { writeStorageResourceHidden } from './storageResourceOwnership.js';
import {
  APP_ORIGIN, SLUG, SESSION_ID, WORKER_ORIGIN, buildPublicSessionConfig, createSessionEnv,
  fetchWorker, login, makeRequest, signedAdminRequest, uploadJson,
} from './sessionWorkerRuntimeFixture.mjs';

const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const questionID = 'q-0';

async function setup({
  visibility = 'session_member_full', aggregate = true, groups = false,
  answerStore = 'coordinator-v1', payloadAccessControl,
} = {}) {
  const { sessionModeProfile, storageProfile } = buildPublicSessionConfig({ admin: '' });
  const { admin, env, config } = createSessionEnv({ configOverrides: {
    answerStore: answerStore || undefined,
    ...(payloadAccessControl ? { storageProfile: { ...storageProfile, payloadAccessControl } } : {}),
    authzEpoch: 1,
    corsWorkerUrl: WORKER_ORIGIN,
    workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'd0'.repeat(32) },
    sessionModeProfile: {
      ...sessionModeProfile,
      preset: 'custom',
      surfaces: { ...sessionModeProfile.surfaces, agentHttp: true },
      ...(payloadAccessControl ? { storage: { ...sessionModeProfile.storage, payloadAccessControl } } : {}),
      results: {
        visibility,
        exposure: { aggregateResultsEnabled: aggregate, anonymizedGroupsEnabled: groups, minGroupSize: 2 },
      },
      export: { scope: 'all_session' },
    },
    agentHttp: { managedAccountSubmitAllowed: true },
  } });
  env.AGENT_MANAGED_ROOT_SECRET = 'synthetic-agent-results-fixture';
  const adminToken = await login({ env, wallet: admin });
  const agentEnv = createAgentEnvironment({ env, config, revision: 1, slug: SLUG, origin: WORKER_ORIGIN });
  const alice = Wallet.createRandom();
  const aliceToken = await login({ env, wallet: alice });
  const agentFor = async (accountAddress, principalId) => {
    const agent = await issueAgentCredential({
      env: agentEnv, principal: { principalId, kind: 'user', adapter: 'http' },
      sessionSlug: SLUG, accountAddress,
      scopes: ['read_questions', 'draft_answers', 'pose_questions'], credentialKind: 'user',
    });
    assert.equal(agent.ok, true);
    return (route, body) => fetchWorker(makeRequest(
      '/api/agent/' + route + (route.includes('?') ? '&' : '?') + 'sessionSlug=' + SLUG,
      { token: agent.token, ...(body ? { method: 'POST', body: { ...body, sessionSlug: SLUG } } : {}) },
    ), env);
  };
  const request = await agentFor(alice.address, 'results-fixture');
  const upload = (token, value, id = questionID, extra = {}) => uploadJson({
    env, token, resource: 'responses', data: { questionID: id, answer: { value, encrypted: false, ...extra }, ...session },
  });
  const addQuestion = async (id = questionID, fields = { type: 'binary' }) => {
    const saved = await uploadJson({ env, token: adminToken, resource: 'questions',
      data: { id, ...fields, prompt: 'Open a library reading room?', ...session } });
    assert.equal(saved.status, 200);
  };
  await addQuestion();
  return { env, admin, alice, aliceToken, request, upload, addQuestion, agentFor };
}
const tally = async (request, view = 'consensus') => {
  const response = await request('results?view=' + view);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return response.json();
};
const voteCounts = (view) => view.questions.find((row) => row.questionId === questionID)?.counts;

for (const { format, answerStore } of [{ format: 'coordinator', answerStore: 'coordinator-v1' }, { format: 'legacy KV', answerStore: '' }]) {
  test(`hosted ${format} aggregates count current Worker answers across participant and Agent HTTP writes`, async () => {
    const { env, alice, aliceToken, request, upload } = await setup({ groups: true, answerStore });
    assert.equal((await request('results-image?view=consensus')).status, 409);
    assert.equal((await upload(aliceToken, 'Agree')).status, 200);
    assert.deepEqual(voteCounts(await tally(request)), [{ label: 'Agree', count: 1 }]);
    assert.equal((await request('results-image?view=consensus')).status, 200);
    assert.equal((await request('results?view=polis')).status, 403);
    const submitted = await request('preferences', {
      preferences: [{ questionId: questionID, value: 'Disagree' }], submit: true, approved: true,
    });
    assert.equal((await submitted.json()).submittedCount, 1);
    assert.equal((await upload(aliceToken, 'Unsure')).status, 200);
    const bob = Wallet.createRandom();
    const bobToken = await login({ env, wallet: bob });
    assert.equal((await upload(bobToken, 'Agree')).status, 200);
    for (const mode of ['consensus', 'difference']) {
      const result = await tally(request, mode);
      assert.equal(result.responseCount, 2);
      assert.deepEqual(voteCounts(result), [{ label: 'Agree', count: 1 }, { label: 'Unsure', count: 1 }]);
    }
    assert.equal((await tally(request, 'topic-map')).counts.responses, 2);
    const poles = await tally(request, 'polis');
    assert.deepEqual(poles.responses[questionID].map(({ value }) => value).sort(), ['Agree', 'Unsure']);
    assert.ok(!JSON.stringify(poles).toLowerCase().includes(alice.address.toLowerCase()));
    assert.ok(!JSON.stringify(poles).toLowerCase().includes(bob.address.toLowerCase()));
  });
}

test('hosted public aggregate excludes opted-out votes and superseded locked votes', async () => {
  const { env, aliceToken, request, upload } = await setup({ visibility: 'public_full_if_storage_public', groups: true });
  const bob = Wallet.createRandom();
  const bobToken = await login({ env, wallet: bob });
  const carol = Wallet.createRandom();
  const carolToken = await login({ env, wallet: carol });
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  assert.equal((await upload(bobToken, 'Disagree')).status, 200);
  assert.equal((await upload(carolToken, 'Disagree')).status, 200);
  assert.equal((await tally(request, 'topic-map')).counts.responses, 3);
  const optedOut = await callSessionConfigCoordinator({ env, slug: SLUG, path: 'session-agent/set', address: bob.address, optedOut: true });
  assert.equal(optedOut.ok, true);
  const envelope = JSON.stringify({
    v: 1, cipher: 'aes-gcm-256', aad: {}, ciphertext: 'AAAA', iv: 'AAAAAAAAAAAAAAAA',
    recipients: [{ type: 'self-eip712-v1', wrap_iv: 'AAAAAAAAAAAAAAAA', wrapped_cek: 'AAAA' }],
    commitments: { keccak256: '0x' + '0'.repeat(64) },
  });
  assert.equal((await upload(carolToken, '*', questionID, { encrypted: true, encryptedPortion: envelope })).status, 200);
  assert.deepEqual(voteCounts(await tally(request)), [{ label: 'Agree', count: 1 }]);
  assert.equal((await tally(request, 'topic-map')).counts.responses, 1);
  assert.equal((await request('results?view=polis')).status, 403);
});

const resultRoutes = [
  ...['consensus', 'difference', 'topic-map', 'groups', 'polis'].map(view => 'results?view=' + view),
  ...['consensus', 'topic-map', 'groups'].map(view => 'results-image?view=' + view),
];

test('own answers never grants an agent room results, including edited and withdrawn agent votes', async () => {
  const { env, request, upload, agentFor } = await setup({ visibility: 'participant_aggregate', groups: true });
  const other = Wallet.createRandom();
  const token = await login({ env, wallet: other });
  const submit = await agentFor(other.address, 'other-participant');
  const submitted = await submit('preferences', {
    preferences: [{ questionId: questionID, value: 'Disagree' }], submit: true, approved: true,
  });
  assert.equal((await submitted.json()).submittedCount, 1);
  const optedOut = await callSessionConfigCoordinator({ env, slug: SLUG, path: 'session-agent/set', address: other.address, optedOut: true });
  assert.equal(optedOut.ok, true);
  assert.equal((await upload(token, 'Agree')).status, 200);
  for (const route of resultRoutes) {
    const response = await request(route);
    assert.equal(response.status, 403, route);
    assert.equal((await response.json()).reason, 'agent_results_hidden');
  }
  assert.equal((await request('questions')).status, 200);
});

test('group-gated results require membership and count current, eligible web and agent answers', async () => {
  const { env, admin, aliceToken, request, upload, addQuestion } = await setup({ visibility: 'session_member_aggregate' });
  const other = Wallet.createRandom();
  const token = await login({ env, wallet: other });
  const group = await signedAdminRequest({ env, wallet: admin, action: 'groups/create',
    body: { group: { label: 'Library group', joinMode: 'open', listed: true } } });
  assert.equal(group.status, 200);
  const join = async token => {
    const joined = await fetchWorker(makeRequest('/groups/join', { method: 'POST', token,
      body: { ...session, groupId: group.body.group.groupId } }), env);
    assert.equal(joined.status, 200);
  };
  await join(aliceToken);
  for (const route of ['results?view=consensus', 'results-image?view=consensus']) {
    assert.equal((await request(route)).status, 403);
  }
  await join(token);
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  assert.equal((await upload(token, 'Agree')).status, 200);
  // An aggregate read must not give this member the other participant's individual response.
  const personal = await fetchWorker(makeRequest('/storage/list?resource=responses&limit=100', { token: aliceToken }), env);
  assert.equal(personal.status, 200);
  assert.equal((await personal.json()).items.length, 1);
  assert.deepEqual(voteCounts(await tally(request)), [{ label: 'Agree', count: 2 }]);
  assert.equal((await request('results-image?view=consensus')).status, 200);
  const submitted = await request('preferences', {
    preferences: [{ questionId: questionID, value: 'Disagree' }], submit: true, approved: true,
  });
  assert.equal((await submitted.json()).submittedCount, 1);
  assert.equal((await upload(aliceToken, 'Unsure')).status, 200);
  await addQuestion('second');
  assert.equal((await upload(aliceToken, 'Agree', 'second')).status, 200);
  const edited = await tally(request, 'difference');
  assert.equal(edited.responseCount, 2);
  assert.deepEqual(voteCounts(edited), [{ label: 'Agree', count: 1 }, { label: 'Unsure', count: 1 }]);
  assert.equal((await tally(request, 'topic-map')).counts.responses, 2);
  const optedOut = await callSessionConfigCoordinator({ env, slug: SLUG, path: 'session-agent/set', address: other.address, optedOut: true });
  assert.equal(optedOut.ok, true);
  assert.equal((await tally(request)).responseCount, 0);
  assert.equal((await request('results-image?view=consensus')).status, 409);
});

test('hosted aggregates count visible proposals and exclude a hidden question in every view', async () => {
  const { env, admin, aliceToken, request, upload } = await setup({ groups: true });
  const prompted = await request('questions/create', {
    questions: [{ prompt: 'Should the garden stay open on Sundays?', questionType: 'binary' }],
  });
  assert.equal(prompted.status, 200);
  const page = await (await request('questions')).json();
  const proposedId = page.questions.find(q => q.prompt === 'Should the garden stay open on Sundays?').questionId;
  assert.equal((await upload(aliceToken, 'Agree', proposedId)).status, 200);
  assert.equal((await tally(request)).questions[0].questionId, proposedId);
  await writeStorageResourceHidden({
    index: env.CE_STORAGE_INDEX_KV, slug: SLUG, resource: 'questions', resourceId: proposedId, hidden: true,
    actor: admin.address, updatedAt: new Date().toISOString(),
  });
  assert.equal((await tally(request)).responseCount, 0);
  assert.equal((await tally(request, 'topic-map')).counts.responses, 0);
  assert.equal((await request('results-image?view=consensus')).status, 409);
});

test('an incomplete canonical result read refuses totals and images', async () => {
  const { env, aliceToken, request, upload } = await setup();
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  assert.equal((await tally(request)).responseCount, 1);
  const coordinator = env.CE_SESSION_COORDINATOR;
  env.CE_SESSION_COORDINATOR = {
    idFromName: coordinator.idFromName,
    get(id) {
      const object = coordinator.get(id);
      return { fetch: (input, init) => {
        const route = new URL(input instanceof Request ? input.url : input).pathname;
        if (route.startsWith('/session-config/answers/')) return Response.json({ ok: false }, { status: 503 });
        return object.fetch(input, init);
      } };
    },
  };
  for (const route of ['results?view=consensus', 'results?view=topic-map', 'results-image?view=consensus']) {
    const response = await request(route);
    assert.equal(response.status, 503);
    assert.equal('responseCount' in await response.json(), false);
  }
});


test('canonical groups suppress smaller groups in the JSON and result image', async () => {
  const { env, alice, aliceToken, request, upload } = await setup({ groups: true });
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  for (const vote of ['Agree', 'Disagree']) {
    const other = Wallet.createRandom();
    const token = await login({ env, wallet: other });
    assert.equal((await upload(token, vote)).status, 200);
  }
  const grouped = await tally(request, 'groups');
  assert.equal(grouped.suppressedGroupCount, 1);
  assert.equal(grouped.participantCount, 2);
  assert.deepEqual(grouped.groups.map(group => group.size), [2]);
  assert.equal((await request('results-image?view=groups')).status, 200);
  const optedOut = await callSessionConfigCoordinator({ env, slug: SLUG, path: 'session-agent/set', address: alice.address, optedOut: true });
  assert.equal(optedOut.ok, true);
  assert.deepEqual((await tally(request, 'groups')).groups, []);
  assert.equal((await request('results-image?view=groups')).status, 409);
});


test('a vote restricted to a group does not enter session-wide Agent results', async () => {
  const { env, admin, aliceToken, request, upload } = await setup();
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  const group = await signedAdminRequest({ env, wallet: admin, action: 'groups/create',
    body: { group: { label: 'Fixture subgroup', joinMode: 'open', listed: true } } });
  assert.equal(group.status, 200);
  const { groupId } = group.body.group;
  const joined = await fetchWorker(makeRequest('/groups/join', { method: 'POST', token: aliceToken,
    body: { ...session, groupId } }), env);
  assert.equal(joined.status, 200);
  const narrowed = await fetchWorker(makeRequest('/storage/upload', { method: 'POST', token: aliceToken,
    body: {
      resource: 'responses', contentType: 'application/json', groupIds: [groupId],
      data: { questionID, answer: { value: 'Disagree', encrypted: false }, ...session },
    } }), env);
  assert.equal(narrowed.status, 200);
  // Even the group member reads the session-wide tally, which must neither
  // reveal the restricted vote nor restore the superseded public one.
  assert.equal((await tally(request)).responseCount, 0);
});

test('hosted shared result prose becomes a cache miss after a response opt-out', async () => {
  const { env, admin, alice, aliceToken, request, upload } = await setup();
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  const nonce = await fetchWorker(makeRequest('/auth/nonce', {
    method: 'POST', body: { ...session, address: admin.address, adminAction: true },
  }), env);
  assert.equal(nonce.status, 200);
  const body = { ...session, action: 'result-view-cache', slug: SLUG, httpMethod: 'POST',
    address: admin.address, audience: APP_ORIGIN, nonce: (await nonce.json()).nonce,
    expiration: Math.floor(Date.now() / 1000) + 120, viewType: 'consensus',
    dataVersionKey: 'cache-fixture', value: { label: 'Fictional read of the old votes' } };
  body.bodyHash = buildAdminActionBodyHash(body);
  const typed = buildAdminActionTypedData(body);
  body.signature = await admin.signTypedData(typed.domain, { AdminAction: typed.types.AdminAction }, typed.message);
  const saved = await fetchWorker(makeRequest('/api/agent/result-view-cache', { method: 'POST', body }), env);
  assert.equal(saved.status, 200);
  const cachePath = 'result-view-cache?viewType=consensus&dataVersionKey=cache-fixture';
  const hit = await request(cachePath);
  assert.equal(hit.status, 200);
  assert.equal((await hit.json()).cached, true);
  const optedOut = await callSessionConfigCoordinator({ env, slug: SLUG, path: 'session-agent/set', address: alice.address, optedOut: true });
  assert.equal(optedOut.ok, true);
  const miss = await request(cachePath);
  assert.equal(miss.status, 200);
  assert.equal((await miss.json()).cached, false);
});


test('canonical groups use the stored rating scale and its half-step votes', async () => {
  const { env, request, upload, addQuestion } = await setup({ groups: true });
  const id = 'rating-fixture';
  await addQuestion(id, { type: 'rating', scale: { min: 0, max: 2, step: 0.5 } });
  for (const rating of [1.5, 1.5, 0.5, 0.5]) {
    const token = await login({ env, wallet: Wallet.createRandom() });
    assert.equal((await upload(token, rating, id)).status, 200);
  }
  const report = await tally(request, 'groups');
  assert.deepEqual(report.groups.map(group => [group.averageScore, group.size]), [[0.5, 2], [-0.5, 2]]);
  assert.equal(report.participantCount, 4);
  assert.equal((await request('results-image?view=groups')).status, 200);
});


test('turning off aggregate exposure still denies canonical results and pictures', async () => {
  const { aliceToken, request, upload } = await setup({ aggregate: false });
  assert.equal((await upload(aliceToken, 'Agree')).status, 200);
  for (const route of ['results?view=consensus', 'results-image?view=consensus']) {
    assert.equal((await request(route)).status, 403);
  }
});


test('a full hosted scan over its row limit returns unavailability even with Agent HTTP history', async () => {
  const { env, request } = await setup({ answerStore: '' });
  const direct = await request('preferences', {
    preferences: [{ questionId: questionID, value: 'Agree' }], submit: true, approved: true,
  });
  assert.equal((await direct.json()).submittedCount, 1);
  assert.equal((await tally(request)).responseCount, 1);

  const index = env.CE_STORAGE_INDEX_KV;
  const prefix = `ce-storage:${SLUG}:responses:`;
  // The cap is charged before these rows' payloads are fetched. Fake only the
  // index entries and use distinct responders so none can be skipped as old.
  for (let number = 1; number <= RESULTS_ANALYSIS_SCAN_LIMITS.rows + 1; number += 1) {
    const id = 'fixture-response-' + number;
    const responder = '0x' + number.toString(16).padStart(40, '0');
    await index.put(prefix + id, JSON.stringify({ id, resource: 'responses', responder }));
  }
  for (const route of ['results?view=consensus', 'results?view=topic-map', 'results-image?view=consensus']) {
    const response = await request(route);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false, reason: 'results_analysis_snapshot_limit' });
  }
});

test('a storage-gate denial does not list or read questions or answers for results', async () => {
  const { env, request } = await setup({ payloadAccessControl: {
    gate: 'role_gate', encryption: 'none',
    accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }] },
  } });
  const index = env.CE_STORAGE_INDEX_KV;
  const originalList = index.list.bind(index);
  const originalGet = index.get.bind(index);
  let storageReads = 0;
  const trackIndexKey = key => {
    if (key.startsWith(`ce-storage:${SLUG}:`) || key.startsWith(`ce-storage-payload:${SLUG}:`)) storageReads += 1;
  };
  index.list = args => {
    trackIndexKey(args?.prefix || '');
    return originalList(args);
  };
  index.get = (key, ...args) => {
    [key].flat().forEach(trackIndexKey);
    return originalGet(key, ...args);
  };
  for (const route of ['results?view=consensus', 'results-image?view=consensus']) {
    const response = await request(route);
    assert.equal(response.status, 403);
  }
  assert.equal(storageReads, 0);
});
