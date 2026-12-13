import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, wallet, origin, sessionId } from './agentTestFixture.mjs';
import { signToken } from './tokenSigning.js';
import { persistAuthTokenRecord } from './authTokenClaims.js';
import { buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';
import { loadAgentLightweightGroups, saveAgentLightweightGroupMembership } from './agent/agentGroups.mjs';

async function jsonOk(response, status = 200) {
  assert.equal(response.status, status, await response.clone().text());
  return response.json();
}
async function participant(f) {
  const payload = { sub: wallet.address, slug: 'fixture', sessionId, authzEpoch: 1, scopes: { storage: true },
    exp: Math.floor(Date.now() / 1000) + 300, jti: crypto.randomUUID() };
  await persistAuthTokenRecord({ env: f.env, ...payload, ttlSeconds: 300 });
  return signToken(payload, f.env.TOKEN_HMAC_SECRET);
}
async function signed(f, path, body = {}, method = 'POST') {
  const input = { ...body, httpMethod: method, action: path.slice('/api/agent/'.length), slug: 'fixture', sessionSlug: 'fixture', address: wallet.address,
    nonce: crypto.randomUUID(), audience: origin, expiration: Math.floor(Date.now() / 1000) + 120 };
  input.bodyHash = buildAdminActionBodyHash(input);
  const typed = buildAdminActionTypedData(input);
  input.signature = await wallet.signTypedData(typed.domain, { AdminAction: typed.types.AdminAction }, typed.message);
  return f.request(path, { method, body: input });
}
async function hosted() {
  const f = fixture(); const coordinator = f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  const agent = await f.credential({ scopes: ['read_questions', 'draft_answers', 'pose_questions', 'read_groups', 'propose_groups', 'recommend_question_votes', 'apply_question_votes'] });
  await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token,
    body: { questions: [{ prompt: 'Would a shared garden help?', questionType: 'binary', tags: ['garden'] }, { prompt: 'Choose a season.', questionType: 'freeform' }] } }));
  const questions = (await jsonOk(await f.request('/api/agent/questions', { token: agent.token }))).questions;
  return { f, agent, questions, coordinator };
}

test('public descriptors and skill redirects disclose current same-origin metadata without materializing state', async () => {
  const f = fixture();
  for (const path of ['/api/agent/session-meta', '/api/agent/skill-version', '/api/agent/session-wrapped/skill-version', '/api/agent/agent-only/start']) {
    await jsonOk(await f.request(path));
  }
  for (const path of ['/api/agent/skill', '/api/agent/session-wrapped/skill']) {
    const response = await f.request(path); assert.ok([302, 307].includes(response.status));
    assert.match(response.headers.get('location'), /workers\/sessionCorsWorker\/agent\/skills/);
    assert.ok(!response.headers.get('location').includes('token='));
  }
  assert.equal(f.writes.length, 0);
});

test('question selection, queue planning, voting and auxiliary groups retain their scoped HTTP behavior', async () => {
  const { f, agent, questions } = await hosted(); const token = agent.token;
  for (const path of ['/api/agent/tags', '/api/agent/questions/next', '/api/agent/onboarding', '/api/agent/groups', '/api/agent/actions', '/api/agent/admin/status']) {
    await jsonOk(await f.request(path, { token }));
  }
  assert.deepEqual((await jsonOk(await f.request('/api/agent/admin/status', { token }))).capabilities, { canManageSponsoredQuestions: true });
  await jsonOk(await f.request('/api/agent/onboarding', { method: 'POST', token, body: { topicPreferences: ['garden'] } }));
  await jsonOk(await f.request('/api/agent/groups/propose', { method: 'POST', token,
    body: { category: { categoryId: 'role', label: 'Role', options: [{ optionId: 'reader', label: 'Reader' }] }, optionIds: ['reader'] } }));
  await jsonOk(await signed(f, '/api/agent/sessions/child', { childSessionSlug: 'fixture-child', sessionName: 'Fixture child' }));
  const jwt = await participant(f);
  await jsonOk(await f.request('/api/agent/question-queue', { token: jwt }));
  await jsonOk(await signed(f, '/api/agent/question-queue', { sponsoredQuestionIds: [questions[0].questionId] }));
  const queuePlan = await jsonOk(await f.request('/api/agent/question-queue/plan', { method: 'POST', token, body: { questionIds: [questions[0].questionId] } }));
  assert.equal((await f.request('/api/agent/question-queue/apply', { method: 'POST', token, body: { questionIds: [questions[0].questionId] } })).status, 400);
  await jsonOk(await f.request('/api/agent/question-queue/apply', { method: 'POST', token, body: { questionIds: [questions[0].questionId], approved: true, planDigest: queuePlan.planDigest } }));
  await jsonOk(await f.request('/api/agent/question-votes/recommend', { method: 'POST', token, body: {} }));
  await jsonOk(await f.request('/api/agent/question-votes/apply', { method: 'POST', token,
    body: { decisions: [{ questionId: questions[0].questionId, vote: 'up' }], approvalText: 'Approve this vote' } }));
  f.config.adminAddress = '0x2222222222222222222222222222222222222222';
  assert.equal((await f.request('/api/agent/question-queue/plan', { method: 'POST', token, body: {} })).status, 403);
  assert.equal((await f.request('/api/agent/admin/metrics', { token })).status, 403);
});

test('group membership saved for an agent reports the agent principal as its source', async () => {
  const { f, agent } = await hosted(); const token = agent.token;
  const groups = async () => (await jsonOk(await f.request('/api/agent/groups', { token }))).groups;
  assert.equal((await groups()).membershipSource, null);
  const saved = await jsonOk(await f.request('/api/agent/onboarding', { method: 'POST', token,
    body: { answers: { demographic_link_opt_in: true }, groupSelections: { age_bucket: '25_34' } } }));
  assert.equal(saved.groups.membershipSource, 'agent_principal');
  assert.equal((await groups()).membershipSource, 'agent_principal');
});

test('group membership kept only under an account reports the managed wallet as its source', async () => {
  const account = { env: { AGENT_ACTION_KV: fixture().env.GROUP_KV }, session: { sessionSlug: 'fixture' }, accountAddress: wallet.address };
  const saved = await saveAgentLightweightGroupMembership({ ...account, selections: { age_bucket: '25_34' } });
  assert.equal(saved.groups.membershipSource, 'managed_wallet');
  const loaded = await loadAgentLightweightGroups(account);
  assert.equal(loaded.membershipSource, 'managed_wallet');
  assert.deepEqual(loaded.selections, saved.groups.selections);
});

test('overlapping next-question calls serve different questions, and a repeated requestId replays', async () => {
  const { f, agent, coordinator } = await hosted(); const token = agent.token;
  // A slow queue read lets both requests read before either one writes.
  const get = f.env.GROUP_KV.get;
  f.env.GROUP_KV.get = async (key, ...rest) => {
    const value = await get(key, ...rest);
    if (key.includes('question-queue-state')) await new Promise(resolve => setTimeout(resolve, 10));
    return value;
  };
  const next = (body = {}) => f.request('/api/agent/questions/next', { method: 'POST', token, body });
  const queueState = () => [...coordinator.durable].filter(([key]) => key.startsWith('ce-agent-question-queue:'));
  const [first, second] = await Promise.all([next(), next()]);
  const served = [await jsonOk(first), await jsonOk(second)].map(body => body.question.questionId);
  assert.notEqual(served[0], served[1], 'one participant is never served the same question twice at once');
  assert.equal(queueState().length, 1);
  const history = () => JSON.parse(queueState()[0][1]).history.map(entry => entry.questionId);
  assert.deepEqual(history().sort(), [...served].sort());
  const asked = await jsonOk(await next({ requestId: 'retry-1' }));
  const replayed = await jsonOk(await next({ requestId: 'retry-1' }));
  assert.equal(replayed.question.questionId, asked.question.questionId);
  assert.equal(replayed.queue.advanced, false);
  assert.equal(replayed.queue.replayed, true);
  assert.equal(history().length, 3, 'a replay records no new event');
});

test('the first coordinated next-question call continues the participant\'s GROUP_KV queue', async () => {
  const { f, agent, coordinator } = await hosted(); const token = agent.token;
  const first = await jsonOk(await f.request('/api/agent/questions/next', { token }));
  // Move the state back to where earlier releases kept it.
  const [storageKey, state] = [...coordinator.durable].find(([key]) => key.startsWith('ce-agent-question-queue:'));
  coordinator.durable.delete(storageKey);
  const stateKey = storageKey.slice(`ce-agent-question-queue:${sessionId}:`.length);
  f.records.set(`ce-agent:${sessionId}:${stateKey}`, state);
  const second = await jsonOk(await f.request('/api/agent/questions/next', { token }));
  assert.notEqual(second.question.questionId, first.question.questionId, 'no participant is asked again');
  assert.deepEqual(JSON.parse(coordinator.durable.get(storageKey)).history.map(entry => entry.questionId),
    [first.question.questionId, second.question.questionId]);
});

test('Wrapped config, statements, predictions, allocations, poster links and research export use the retained routes', async () => {
  const { f, agent, questions } = await hosted(); const token = agent.token;
  await jsonOk(await f.request('/api/agent/admin/agent-only/config', { method: 'POST', token,
    body: { enabledQuestionIds: questions.map(q => q.questionId) } }));
  await jsonOk(await f.request('/api/agent/admin/agent-only/config', { token }));
  const jwt = await participant(f);
  const member = await jsonOk(await f.request('/api/agent/wrapped/member-exchange', { method: 'POST', token: jwt, body: {} }));
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member.token }));
  assert.equal(page.statements.length, 2);
  const metadata = { model: 'fixture-model', scaffold_version: 'fixture-v1' };
  const body = { run_id: 'fixture-run', agent_metadata: metadata,
    answers: page.statements.map(q => ({ statement_id: q.statement_id, statement_version: q.statement_version, answer: q.question_type === 'binary' ? { value: 'agree' } : { text: 'Autumn' }, confidence: 80 })) };
  await jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member.token, body }));
  const replay = await jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member.token, body }));
  assert.equal(replay.replay, true);
  await jsonOk(await f.request('/api/agent/agent-only/token-votes/bulk', { method: 'POST', token: member.token, body: {
    run_id: 'fixture-run', agent_metadata: metadata, mode: 'linear',
    votes: [{ statement_id: page.statements[0].statement_id, statement_version: page.statements[0].statement_version, votes: 5 }] } }));
  const posterBody = { run_id: 'fixture-run', format: 'json_url', include_base64: false };
  assert.equal((await f.request('/api/agent/agent-only/wrapped-image', { method: 'POST', token: member.token, body: posterBody })).status, 403);
  f.config.agentHttp.wrapped = { posterEnabled: true, posterRenderer: 'openai' };
  assert.equal((await f.request('/api/agent/agent-only/wrapped-image', { method: 'POST', token: member.token, body: posterBody })).status, 503);
  f.config.agentHttp.wrapped.posterRenderer = 'local';
  const poster = await jsonOk(await f.request('/api/agent/agent-only/wrapped-image', { method: 'POST', token: member.token, body: posterBody }));
  const imagePath = new URL(poster.image_url).pathname;
  const get = await f.request(imagePath), head = await f.request(imagePath, { method: 'HEAD' });
  assert.equal(get.status, 200); assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal(get.headers.get('content-type'), head.headers.get('content-type'));
  const viewKey = [...f.records.keys()].find(key => key.includes(':wrapped-image-view:'));
  f.records.set(viewKey, JSON.stringify({ ...JSON.parse(f.records.get(viewKey)), expiresAt: '2020-01-01T00:00:00.000Z' }));
  for (const method of ['GET', 'HEAD']) assert.equal((await f.request(imagePath, { method })).status, 404);
  const exported = await f.request('/api/agent/admin/agent-only/export?view=answers&format=jsonl', { token });
  assert.equal(exported.status, 200, await exported.clone().text());
  assert.ok((await exported.text()).includes('fixture-model'));
  await jsonOk(await f.request('/api/agent/admin/metrics', { token }));
  await jsonOk(await signed(f, '/api/agent/admin/skill-update', { latestVersion: 'fixture-update' }));
  assert.equal((await jsonOk(await f.request('/api/agent/admin/skill-update', { token }))).updateAvailable, true);
  await jsonOk(await signed(f, '/api/agent/admin/skill-update', {}, 'DELETE'));
  await jsonOk(await f.request('/api/agent/admin/questions/delete', { method: 'POST', token, body: { questionIds: [questions[0].questionId] } }));
});

test('a choose-several answer sent as a list in value or values is stored whole, and a later submit replaces it', async () => {
  const { f, agent } = await hosted(); const token = agent.token;
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token,
    body: { questions: [{ prompt: 'Which places matter most?', questionType: 'multichoice', options: ['Rivers', 'Forests', 'Coasts'] }] } }));
  const question = (await jsonOk(await f.request('/api/agent/questions', { token }))).questions.find((entry) => entry.questionType === 'multichoice');
  assert.ok(question, 'the choose-several question is listed');
  const send = (answer) => f.request('/api/agent/preferences', { method: 'POST', token, body: {
    preferences: [{ questionId: question.questionId, ...answer }], submit: true, humanApproved: true } });
  for (const [answer, label] of [[{ value: ['Rivers', 'Coasts'] }, 'Rivers, Coasts'], [{ values: ['Forests', 'Coasts'] }, 'Forests, Coasts']]) {
    const result = await jsonOk(await send(answer));
    assert.deepEqual(result.skipped, [], JSON.stringify(result));
    assert.deepEqual([result.submittedCount, result.drafts[0].answerLabel], [1, label]);
  }
  // One option at a time is one whole answer each time, so the last one stands. The guide says so; it is not refused.
  const single = await jsonOk(await send({ value: 'Rivers' }));
  assert.deepEqual([single.skipped, single.drafts[0].answerLabel], [[], 'Rivers']);
  // A list holding an option the question doesn't have is not understood, and nothing is submitted for it.
  const wrong = await (await send({ value: ['Rivers', 'Lakes'] })).json();
  assert.deepEqual([wrong.ok, wrong.submittedCount, wrong.skipped], [false, 0, [{ questionId: question.questionId, reason: 'answer_not_understood' }]]);
});

test('results, deterministic images, shared operator caches and Geo backlinks enforce current exposure', async () => {
  const { f, agent, questions } = await hosted(); const token = agent.token;
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  await jsonOk(await f.request('/api/agent/preferences', { method: 'POST', token, body: {
    preferences: [{ questionId: questions[0].questionId, value: 'Agree' }], submit: true, humanApproved: true } }));
  for (const view of ['consensus', 'difference']) {
    const results = await jsonOk(await f.request(`/api/agent/results?view=${view}`, { token }));
    assert.equal(results.responseCount, 1);
  }
  const image = await f.request('/api/agent/results-image?view=consensus', { token });
  assert.equal(image.status, 200, await image.clone().text()); assert.match(image.headers.get('content-type'), /image\//);
  const backlink = await jsonOk(await f.request(`/api/agent/geo-backlink?questionId=${questions[0].questionId}`, { token }));
  assert.equal(new URL(backlink.backlink.questionEndpoint).origin, origin);
  const cache = { viewType: 'consensus', dataVersionKey: 'fixture-results-v1', value: { label: 'Fixture aggregate' } };
  // The cache records the model its poster reports running, never one of its own.
  assert.equal('model' in await jsonOk(await signed(f, '/api/agent/result-view-cache', cache)), false);
  const reported = await jsonOk(await signed(f, '/api/agent/result-view-cache',
    { ...cache, dataVersionKey: 'fixture-results-v0', model: 'claude-opus-5-5', reasoning_effort: 'medium' }));
  assert.deepEqual([reported.model, reported.reasoning_effort], ['claude-opus-5-5', 'medium']);
  assert.equal((await f.request('/api/agent/result-view-cache', { method: 'POST', token, body: cache })).status, 403);
  const path = '/api/agent/result-view-cache?viewType=consensus&dataVersionKey=fixture-results-v1';
  const cached = await jsonOk(await f.request(path, { token })); assert.equal(cached.cached, true); assert.equal(cached.value.label, cache.value.label);
  f.config.resultsExposure = { aggregateResultsEnabled: false };
  for (const route of [path, '/api/agent/results?view=consensus&demo=true', '/api/agent/results-image?view=consensus&demo=true']) {
    const hidden = await f.request(route, { token }); assert.equal(hidden.status, 403); assert.ok(!(await hidden.text()).includes(cache.value.label));
  }
});

for (const approval of [
  { approved: false, approvalText: 'Do not approve this change.' },
  { approved: true, confirm: false },
  { confirm: true, confirmed: false },
  { approvalText: 'I do not confirm' },
  { approvalText: 'Maybe yes, but wait for the organizer.' },
  { approvalText: 'Approve this change' },
]) {
  test(`sponsored apply rejects unapproved structured decisions: ${JSON.stringify(approval)}`, async () => {
    const { f, agent, questions } = await hosted();
    const body = { questionIds: [questions[0].questionId], createQuestions: ['A new sponsored question?'] };
    const plan = await jsonOk(await f.request('/api/agent/question-queue/plan', { method: 'POST', token: agent.token, body }));
    const writesBefore = f.writes.length;
    const response = await f.request('/api/agent/question-queue/apply', { method: 'POST', token: agent.token,
      body: { ...body, planDigest: plan.planDigest, ...approval } });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).reason, 'sponsored_question_confirmation_required');
    assert.equal(f.writes.length, writesBefore, 'rejected approval writes neither a question nor a queue');
  });
}

test('sponsored plans bind approval to the mode, resolved IDs and draft contents', async () => {
  const { f, agent, questions } = await hosted();
  const body = { questionIds: [questions[0].questionId], createQuestions: [{ prompt: 'A new sponsored question?', tags: ['garden'] }] };
  const plan = await jsonOk(await f.request('/api/agent/question-queue/plan', { method: 'POST', token: agent.token, body }));
  assert.match(plan.planDigest, /^[a-f0-9]{64}$/);
  assert.match(plan.confirmation.required, /approved: true/);
  assert.match(plan.confirmation.required, /planDigest/);
  for (const change of [
    { mode: 'replace' },
    { questionIds: [questions[1].questionId] },
    { createQuestions: [{ prompt: 'A different sponsored question?', tags: ['garden'] }] },
    { createQuestions: [{ prompt: 'A new sponsored question?', tags: ['changed'] }] },
  ]) {
    const writesBefore = f.writes.length;
    const response = await f.request('/api/agent/question-queue/apply', { method: 'POST', token: agent.token,
      body: { ...body, ...change, approved: true, planDigest: plan.planDigest } });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).reason, 'sponsored_question_plan_changed');
    assert.equal(f.writes.length, writesBefore);
  }
  const applied = await jsonOk(await f.request('/api/agent/question-queue/apply', { method: 'POST', token: agent.token,
    body: { ...body, approved: true, planDigest: plan.planDigest, approvalText: 'Admin approved this plan.' } }));
  assert.equal(applied.createdQuestions.length, 1);
});

test('sponsored apply requires a plan digest even with explicit approval and writes nothing without it', async () => {
  const { f, agent, questions } = await hosted();
  const writesBefore = f.writes.length;
  const response = await f.request('/api/agent/question-queue/apply', { method: 'POST', token: agent.token,
    body: { questionIds: [questions[0].questionId], createQuestions: ['A new sponsored question?'], approved: true } });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).reason, 'sponsored_question_confirmation_required');
  assert.equal(f.writes.length, writesBefore);
});

test('sponsored drafts bind their ballot rules before approval and keep them when applied', async () => {
  const { f, agent: { token } } = await hosted();
  const post = (route, body) => f.request('/api/agent/question-queue/' + route, { token, body, method: 'POST' });
  const choice = { prompt: 'Select two trails', questionType: 'multichoice', options: ['North', 'West', 'East'], maxSelections: 2 };
  const scale = { min: 1, max: 5, step: 2 };
  const rating = { prompt: 'Rate this trail', questionType: 'rating', scale };
  const plan = await jsonOk(await post('plan', { createQuestions: [choice, rating] }));
  const apply = createQuestions => post('apply', { createQuestions, approved: true, planDigest: plan.planDigest });
  for (const changed of [
    [{ ...choice, maxSelections: 1 }, rating],
    [choice, { ...rating, scale: { ...scale, step: 1 } }],
  ]) {
    const writes = f.writes.length;
    assert.equal((await apply(changed)).status, 409);
    assert.equal(f.writes.length, writes);
  }
  const applied = await jsonOk(await apply([choice, { ...rating, scale: undefined, ratingScale: scale }]));
  const { questions } = await jsonOk(await f.request('/api/agent/questions', { token }));
  const [pick, rate] = applied.createdQuestions.map(row => questions.find(question => question.questionId === row.questionId));
  assert.equal(pick.maxSelections, 2);
  assert.deepEqual([rate.scale.min, rate.scale.max, rate.scale.step], [1, 5, 2]);
  const invalid = await jsonOk(await post('plan', { createQuestions: [
    { ...choice, options: Array.from({ length: 13 }, (_, index) => String(index)) },
    { ...rating, scale: { min: 6, max: 1 } },
  ] }));
  assert.equal(invalid.draftQuestions.length, 0);
  assert.deepEqual(invalid.skipped.map(row => row.reason), ['question_options_invalid', 'question_scale_invalid']);
});

test('a failed canonical question scan stays incomplete even with readable proposals', async () => {
  const { f, agent: { token }, questions } = await hosted();
  const { list } = f.env.GROUP_KV;
  f.env.GROUP_KV.list = async options => {
    if (options.prefix?.startsWith('ce-storage:fixture:questions:')) return { keys: [], list_complete: false };
    return list(options);
  };
  for (const route of ['questions', 'results?view=consensus']) {
    const response = await f.request('/api/agent/' + route, { token });
    assert.equal(response.status, 503, await response.clone().text());
  }
  const response = await f.request('/api/agent/preferences', { method: 'POST', token,
    body: { preferences: [{ questionId: questions[0].questionId, value: 'Agree' }] } });
  assert.equal(response.status, 503);
});
