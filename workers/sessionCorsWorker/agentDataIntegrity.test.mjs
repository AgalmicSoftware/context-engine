import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, wallet, sessionId, enforceKvWriteLimit } from './agentTestFixture.mjs';
import { persistAgentSubmitRecord, canonicalAnswerSessionKvPrefix } from './agent/agentSubmitQueue.mjs';
import { saveAgentOnlyModeConfig } from './agent/wrappedConfig.mjs';
import { createWorkerExecutionServicesWithWorkerDeps } from './workerExecutionServiceBinding.js';
import { signToken } from './tokenSigning.js';
import { persistAuthTokenRecord } from './authTokenClaims.js';
import { dispatchWrappedResearch } from './agent/wrappedJournal.mjs';
import { SessionWriteCoordinator } from './sessionWriteCoordinator.js';
const openQ = '0x' + 'a'.repeat(64), gatedQ = '0x' + 'b'.repeat(64);
const metadata = { model: 'fixture-model', scaffold_version: 'fixture-v1' };
const jsonOk = async response => {
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
async function memberToken(f, address = wallet.address) {
  const payload = { sub: address, slug: 'fixture', sessionId, authzEpoch: 1, scopes: { storage: true },
    exp: Math.floor(Date.now() / 1000) + 300, jti: crypto.randomUUID() };
  await persistAuthTokenRecord({ env: f.env, ...payload, ttlSeconds: 300 });
  const jwt = await signToken(payload, f.env.TOKEN_HMAC_SECRET);
  return (await jsonOk(await f.request('/api/agent/wrapped/member-exchange', { method: 'POST', token: jwt, body: {} }))).token;
}
function readableFixture() {
  const questions = new Map([
    ['open-ref', { questionId: openQ, sessionSlug: 'fixture', prompt: 'Open original statement', questionType: 'binary' }],
    ['gated-ref', { questionId: gatedQ, sessionSlug: 'fixture', prompt: 'Gated original statement', questionType: 'binary' }],
  ]);
  let gatedVisible = true;
  const f = fixture({ createWorkerExecutionServicesWithWorkerDeps: args => ({ ...createWorkerExecutionServicesWithWorkerDeps(args),
    storageRoute: async ({ path, request, uploaderAddress }) => {
      const url = new URL(request.url);
      const privileged = String(uploaderAddress).toLowerCase() === wallet.address.toLowerCase();
      const readable = id => id === 'open-ref' || privileged && gatedVisible;
      if (path === '/storage/list') return Response.json({ items: url.searchParams.get('resource') !== 'questions' ? [] :
        [...questions.keys()].filter(readable).map(id => ({ storageRef: { backend: 'cloudflare', id, resource: 'questions' }, metadata: {} })), listComplete: true });
      const id = url.searchParams.get('id');
      return readable(id) && questions.has(id) ? Response.json(questions.get(id)) : Response.json({}, { status: 403 });
    } }) });
  const coordinated = f.withCoordinator();
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'sbt_gate', encryption: 'none' } };
  return { f, questions, coordinated, hideGated: () => { gatedVisible = false; } };
}

test('a Wrapped answer keeps its exact original wording and schema after the question is edited', async () => {
  const { f, questions, hideGated } = readableFixture();
  const originalWording = 'Gated original statement\n  ' + 'Full wording. '.repeat(90).trimEnd();
  questions.get('gated-ref').prompt = originalWording;
  const member = await memberToken(f);
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  assert.equal(page.statements.length, 2);
  assert.equal(Object.hasOwn(page, 'window_id'), false);
  const statement = page.statements.find(row => row.statement_id === gatedQ);
  assert.equal(statement.text, originalWording);
  const body = { run_id: 'wording-run', request_id: 'wording-answer', agent_metadata: metadata,
    answers: [{ statement_id: gatedQ, statement_version: statement.statement_version, answer: { value: 'agree' }, confidence: 80 }] };
  await jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member, body }));
  const stateKey = [...f.records.keys()].find(key => key.includes(':answer-state:'));
  const eventKey = [...f.records.keys()].find(key => key.includes(':answer-event:'));
  const savedState = f.records.get(stateKey), savedEvent = f.records.get(eventKey);
  assert.deepEqual(JSON.parse(savedEvent).statement, statement);
  assert.deepEqual(JSON.parse(savedState).byStatement[gatedQ].agent.statement, statement);
  questions.set('gated-ref', { questionId: gatedQ, sessionSlug: 'fixture', prompt: 'Edited wording', questionType: 'freeform' });
  const edited = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  assert.equal(edited.statements.find(row => row.statement_id === gatedQ).text, 'Edited wording');
  assert.notEqual(edited.statements.find(row => row.statement_id === gatedQ).statement_version, statement.statement_version);
  const stale = await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member,
    body: { ...body, request_id: 'stale-wording' } });
  assert.equal(stale.status, 400);
  assert.equal((await stale.json()).errors[0].reason, 'statement_version_mismatch');
  assert.equal(f.records.get(stateKey), savedState);
  assert.equal(f.records.get(eventKey), savedEvent);
  const admin = await f.credential({ scopes: ['read_questions'] });
  const exported = await f.request('/api/agent/admin/agent-only/export?view=answers', { token: admin.token });
  assert.equal(exported.status, 200);
  assert.deepEqual(JSON.parse((await exported.text()).trim()).statement, statement);
  hideGated();
  const hidden = await f.request('/api/agent/admin/agent-only/export?view=answers', { token: admin.token });
  assert.equal(hidden.status, 200);
  assert.equal(await hidden.text(), '');
  assert.equal(f.records.get(eventKey), savedEvent, 'read-time filtering must not rewrite research');
});

test('a member can never rewrite shared Wrapped data or choose another member answer state', async () => {
  const { f } = readableFixture();
  const high = await memberToken(f);
  const low = await memberToken(f, '0x3333333333333333333333333333333333333333');
  const read = token => f.request('/api/agent/agent-only/statements', { token });
  const initial = new Map(f.records);
  const lowPage = await jsonOk(await read(low));
  assert.deepEqual(lowPage.statements.map(row => row.text), ['Open original statement']);
  const highPage = await jsonOk(await read(high));
  assert.equal(highPage.statements.length, 2);
  assert.deepEqual(f.records, initial, 'statement reads must not persist caller-specific shared data');
  assert.ok(![...f.records.keys()].some(key => key.includes('agent-mode-window')));
  const deniedConfig = await f.request('/api/agent/admin/agent-only/config', { method: 'POST', token: low, body: { enabledQuestionIds: [] } });
  assert.equal(deniedConfig.status, 403);
  const statement = highPage.statements.find(row => row.statement_id === gatedQ);
  const deniedAnswer = await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: low, body: {
    telegramUserId: wallet.address, run_id: 'gated-run', agent_metadata: metadata,
    answers: [{ statement_id: gatedQ, statement_version: statement.statement_version, answer: { value: 'agree' }, confidence: 80 }],
  } });
  assert.equal(deniedAnswer.status, 400);
  assert.equal((await deniedAnswer.json()).errors[0].reason, 'statement_unknown');
  assert.ok(![...f.records.keys()].some(key => key.includes(':answer-state:')));
  const admin = await f.credential({ scopes: ['read_questions'] });
  assert.equal((await f.request('/api/agent/admin/agent-only/window/open', { method: 'POST', token: admin.token, body: {} })).status, 404);
});

test('Wrapped config, answer state and vote state read failures propagate before writes', async () => {
  const { f } = readableFixture();
  const token = await memberToken(f);
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token }));
  const statement = page.statements[0];
  const get = f.env.GROUP_KV.get.bind(f.env.GROUP_KV);
  const cases = [
    ['agent-mode-config:', '/api/agent/agent-only/statements', {}],
    [':answer-state:', '/api/agent/agent-only/answers/bulk', { method: 'POST', body: { run_id: 'error-run', agent_metadata: metadata,
      answers: [{ statement_id: statement.statement_id, statement_version: statement.statement_version, answer: { value: 'agree' }, confidence: 70 }] } }],
    [':vote-state:', '/api/agent/agent-only/token-votes/bulk', { method: 'POST', body: { run_id: 'error-run', mode: 'linear', agent_metadata: metadata,
      votes: [{ statement_id: statement.statement_id, statement_version: statement.statement_version, votes: 1 }] } }],
  ];
  for (const [keyPart, path, options] of cases) {
    f.env.GROUP_KV.get = async key => { if (key.includes(keyPart)) throw new Error('Fixture KV read outage'); return get(key); };
    const response = await f.request(path, { token, ...options });
    assert.equal(response.status, 503, await response.clone().text());
    assert.ok(![...f.records.keys()].some(key => /:(answer|vote)-(event|state):/.test(key)));
  }
  f.env.GROUP_KV.get = get;
});

test('Wrapped exports preserve both question sources and refuse an unavailable unselected source', async () => {
  const { f, coordinated } = readableFixture();
  let time = Date.now();
  coordinated.coordinator.now = () => time;
  const admin = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
  const created = await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: admin.token,
    body: { questions: [{ prompt: 'Historical proposal wording', questionType: 'binary' }] } }));
  const proposed = created.created[0].questionId;
  const token = await memberToken(f);
  const answer = async (id, requestId) => {
    const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token }));
    const statement = page.statements.find(row => row.statement_id === id);
    assert.ok(statement);
    return jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token,
      body: { run_id: 'source-history', request_id: requestId, agent_metadata: metadata,
        answers: [{ statement_id: id, statement_version: statement.statement_version, answer: { value: 'agree' }, confidence: 80 }] } }));
  };
  await answer(openQ, 'canonical-history');
  await saveAgentOnlyModeConfig({ env: f.agentEnv, sessionSlug: 'fixture', patch: { enabledQuestionIds: [proposed] } });
  time += 1000;
  await answer(proposed, 'proposal-history');
  const exportHistory = () => f.request('/api/agent/admin/agent-only/export?view=answers', { token: admin.token });
  for (const questionSourceMode of ['agent_only_proposals', 'canonical_session']) {
    await saveAgentOnlyModeConfig({ env: f.agentEnv, sessionSlug: 'fixture', patch: { questionSourceMode } });
    const response = await exportHistory();
    assert.equal(response.status, 200, await response.clone().text());
    const ids = (await response.text()).trim().split('\n').map(line => JSON.parse(line).statement_id).sort();
    assert.deepEqual(ids, [openQ, proposed].sort());
  }
  await saveAgentOnlyModeConfig({ env: f.agentEnv, sessionSlug: 'fixture', patch: { questionSourceMode: 'canonical_session' } });
  const get = f.env.GROUP_KV.get.bind(f.env.GROUP_KV);
  f.env.GROUP_KV.get = async key => {
    if (key.includes('proposed-question')) throw new Error('Fixture historical source outage');
    return get(key);
  };
  assert.equal((await exportHistory()).status, 503, 'a source outage must not silently remove stored research');
});

for (const kind of ['answers', 'votes']) test(`Wrapped ${kind} retries preserve events and reject changed content after a failed state write`, async () => {
  const { f, coordinated } = readableFixture();
  const token = await memberToken(f);
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token }));
  const statement = page.statements[0];
  const path = kind === 'answers' ? '/api/agent/agent-only/answers/bulk' : '/api/agent/agent-only/token-votes/bulk';
  const bodyFor = (requestId, value) => ({ run_id: 'retry-history', request_id: requestId, agent_metadata: metadata,
    ...(kind === 'answers' ? { answers: [{ statement_id: statement.statement_id, statement_version: statement.statement_version,
      answer: { value }, confidence: 80 }] } : { mode: 'linear', votes: [{ statement_id: statement.statement_id,
      statement_version: statement.statement_version, votes: value }] }) });
  const send = body => f.request(path, { method: 'POST', token, body });
  let time = Date.now();
  coordinated.coordinator.now = () => time;
  const limited = enforceKvWriteLimit(f.env.GROUP_KV, () => time);
  const statePart = kind === 'answers' ? ':answer-state:' : ':vote-state:';
  const put = f.env.GROUP_KV.put.bind(f.env.GROUP_KV);
  let rejectState = true;
  f.env.GROUP_KV.put = async (key, value, options) => {
    if (key.includes(statePart) && rejectState) { rejectState = false; throw new Error('Fixture lost state write'); }
    return put(key, value, options);
  };
  const retryBody = bodyFor('retry', kind === 'answers' ? 'disagree' : 2);
  assert.equal((await send(retryBody)).status, 503);
  const eventPart = kind === 'answers' ? ':answer-event:' : ':vote-event:';
  const before = new Map([...f.records].filter(([key]) => key.includes(eventPart)));
  assert.equal(before.size, 1);
  // Recreate the object from its durable storage after partial publication.
  const restarted = new SessionWriteCoordinator({ storage: coordinated.storage }, f.env);
  restarted.now = () => time;
  f.env.CE_SESSION_COORDINATOR.get = () => ({ fetch: (url, init) => restarted.fetch(new Request(url, init)) });
  time += 1000;
  const changed = bodyFor('retry', kind === 'answers' ? 'agree' : 3);
  assert.equal((await send(changed)).status, 409, 'an existing event must bind the request even when its state write failed');
  await jsonOk(await send(retryBody));
  assert.deepEqual(new Map([...f.records].filter(([key]) => key.includes(eventPart))), before, 'retry preserves the original events and timestamps');
  const replay = await jsonOk(await send(retryBody));
  assert.equal(replay.replay, true);
  const state = JSON.parse([...f.records].find(([key]) => key.includes(statePart))[1]);
  if (kind === 'answers') assert.equal(state.byStatement[statement.statement_id].agent.answer.value.toLowerCase(), 'disagree');
  else assert.equal(state.votes[statement.statement_id], 2);
  assert.equal((await send(bodyFor('next', kind === 'answers' ? 'agree' : 3))).status, 503);
  time += 1000;
  await jsonOk(await send(bodyFor('next', kind === 'answers' ? 'agree' : 3)));
  assert.equal([...f.records.keys()].filter(key => key.includes(eventPart)).length, 2);
  assert.equal(limited.rejected.length, 0, 'the coordinator must not hammer a KV key inside its write interval');
});

test('concurrent Wrapped answer batches preserve both summaries after the throttled batch retries', async () => {
  const { f, coordinated } = readableFixture();
  const token = await memberToken(f);
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token }));
  let time = Date.now();
  coordinated.coordinator.now = () => time;
  const limited = enforceKvWriteLimit(f.env.GROUP_KV, () => time);
  const bodies = page.statements.map((statement, index) => ({ run_id: 'parallel', request_id: `parallel-${index}`, agent_metadata: metadata,
    answers: [{ statement_id: statement.statement_id, statement_version: statement.statement_version, answer: { value: 'agree' }, confidence: 75 }] }));
  const send = body => f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token, body });
  const responses = await Promise.all(bodies.map(send));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 503]);
  time += 1000;
  await jsonOk(await send(bodies[responses.findIndex(response => response.status === 503)]));
  const state = JSON.parse([...f.records].find(([key]) => key.includes(':answer-state:'))[1]);
  assert.deepEqual(Object.keys(state.byStatement).sort(), [openQ, gatedQ].sort());
  assert.deepEqual(state.counts, { answers: 2, skips: 0 });
  assert.equal(limited.rejected.length, 0);
});

test('partial-reads: reads preserve history and fail closed on missing data', async () => {
// Repro: failed KV list/get calls are swallowed, so results and Wrapped exports are
// computed from partial data and returned as complete 200 responses; a forged export
// cursor yields an empty "final" page instead of a rejection.

const { f } = readableFixture();
const a = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
await f.request('/api/agent/questions/create', { method: 'POST', token: a.token, body: { questions: [{ prompt: 'Partial-read fixture', questionType: 'binary' }] } });
const qid = (await (await f.request('/api/agent/questions', { token: a.token })).json()).questions[0].questionId;
const prefix = 'ce-agent:0x11111111111111111111111111111111:';
for (let i = 0; i < 6; i++) {
  const record = { requestId: `r${i}`, status: 'direct_submitted', sessionSlug: 'fixture', questionId: qid,
    telegramUserId: `p${i}`, answer: { value: i % 2 ? 'Disagree' : 'Agree' }, createdAt: `2026-10-2${i}T00:00:00Z` };
  await f.env.GROUP_KV.put(`${prefix}telegram:canonical-answer-by-session:v1:fixture:r${i}`, JSON.stringify(record));
}
const consensus = async () => {
  const r = await f.request('/api/agent/results?view=consensus', { token: a.token });
  const b = await r.json(); return `${r.status} responseCount=${b.responseCount} keys=${Object.keys(b).join(',')}`;
};
assert.match(await consensus(), /^200 responseCount=6/);
const get = f.env.GROUP_KV.get.bind(f.env.GROUP_KV);
f.env.GROUP_KV.get = async keys => { if ([keys].flat().some(key => /canonical-answer-by-session:v1:fixture:r[0-3]$/.test(key))) throw new Error('KV get failed / op limit'); return get(keys); };
assert.match(await consensus(), /^503 /);
f.env.GROUP_KV.get = get;
const list = f.env.GROUP_KV.list.bind(f.env.GROUP_KV);
f.env.GROUP_KV.list = async opts => { if (String(opts.prefix).includes('canonical-answer-by-session')) throw new Error('KV list failed'); return list(opts); };
assert.match(await consensus(), /^503 /);
f.env.GROUP_KV.list = list;

// Wrapped admin export: forged cursor and list failure.
for (let i = 0; i < 3; i++) await f.env.GROUP_KV.put(`${prefix}telegram:agent-only:answer-event:v1:fixture:u${i}:e${i}`,
  JSON.stringify({ telegramUserId: `u${i}`, questionId: qid, answer: { value: 'agree' }, createdAt: '2026-10-27T00:00:00Z' }));
const exp = async (q) => { const r = await f.request(`/api/agent/admin/agent-only/export?view=answers${q}`, { token: a.token });
  return `${r.status} rows=${r.headers.get('x-agent-only-row-count')} next=${r.headers.get('x-agent-only-next-cursor') || ''}`; };
assert.match(await exp('&limit=10'), /^200 rows=3/);
assert.match(await exp('&limit=10&cursor=forged.cursor'), /^400 /);
f.env.GROUP_KV.list = async opts => { if (String(opts.prefix).includes('answer-event')) throw new Error('KV list failed'); return list(opts); };
assert.match(await exp(''), /^503 /);
f.env.GROUP_KV.list = list;
f.env.GROUP_KV.get = async key => { if ([key].flat().some(name => name.includes('answer-event'))) throw new Error('KV get failed'); return get(key); };
assert.match(await exp('&limit=10'), /^503 /);
f.env.GROUP_KV.get = get;
for (const operation of ['get', 'list']) {
  f.env.GROUP_KV[operation] = async input => {
    if (String(operation === 'get' ? input : input.prefix).includes('proposed-question')) throw new Error('KV proposal read failed');
    return operation === 'get' ? get(input) : list(input);
  };
  assert.equal((await f.request('/api/agent/questions', { token: a.token })).status, 503);
  assert.equal((await f.request('/api/agent/results?view=consensus', { token: a.token })).status, 503);
  f.env.GROUP_KV[operation] = operation === 'get' ? get : list;
}

});


test('more than 2000 proposals remain a capped question list marked incomplete', async () => {
  const { f } = readableFixture();
  const admin = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
  await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: admin.token,
    body: { questions: [{ prompt: 'Cap fixture', questionType: 'binary' }] } }));
  const [key, value] = [...f.records].find(([name]) => name.includes('proposed-question'));
  const template = JSON.parse(value);
  for (let i = 0; i < 2050; i++) {
    const id = `${template.questionId}x${String(i).padStart(4, '0')}`;
    f.records.set(`${key.slice(0, key.lastIndexOf(':') + 1)}${id}`, JSON.stringify({ ...template, questionId: id, prompt: `Cap fixture ${i}` }));
  }
  f.env.GROUP_KV.list = async ({ prefix = '', limit = 1000, cursor = '' } = {}) => {
    const keys = [...f.records.keys()].filter(name => name.startsWith(prefix)).sort();
    const offset = Number(cursor || 0), end = Math.min(keys.length, offset + limit);
    return { keys: keys.slice(offset, end).map(name => ({ name })), list_complete: end === keys.length,
      ...(end < keys.length ? { cursor: String(end) } : {}) };
  };
  const page = await jsonOk(await f.request('/api/agent/questions?limit=200', { token: admin.token }));
  assert.equal(page.complete, false);
  assert.equal(page.questionSourceReason, 'agent_proposals_capped');
  assert.equal(page.total, 2002, '2000 proposals plus both healthy canonical questions');
  assert.equal(page.questions.length, 200);
  assert.equal(page.hasMore, true);
  assert.equal((await f.request('/api/agent/results?view=consensus', { token: admin.token })).status, 503,
    'an aggregate must not present the capped source as a complete result');
});

test('a re-posted question keeps its answer schema, and an archived one stays archived', async () => {
  const { f } = readableFixture();
  const admin = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
  const create = async question => jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: admin.token,
    body: { questions: [question] } }));
  const proposals = () => [...f.records].filter(([key]) => key.includes('proposed-question'));
  const choice = { prompt: 'Which fixture season?', questionType: 'multichoice', options: ['Spring', 'Autumn'] };
  const rating = { prompt: 'Rate the fixture plan', questionType: 'rating', ratingScale: { min: 1, max: 5 } };
  const [{ questionId: choiceId }] = (await create(choice)).created;
  const [{ questionId: ratingId }] = (await create(rating)).created;
  const stored = proposals();
  for (const changed of [{ ...choice, options: ['Spring', 'Winter'] }, { ...choice, singleSelect: true },
    { ...rating, ratingScale: { min: 0, max: 100 } }]) {
    const result = await create(changed);
    assert.deepEqual(result.created, [], JSON.stringify(changed));
    assert.equal(result.skipped[0].reason, 'question_schema_conflict');
  }
  // The same question again is reported as before, and nothing is rewritten.
  assert.deepEqual((await create(choice)).created.map(row => row.questionId), [choiceId]);
  assert.deepEqual(proposals(), stored);
  await jsonOk(await f.request('/api/agent/admin/questions/delete', { method: 'POST', token: admin.token, body: { questionIds: [ratingId] } }));
  const archived = proposals();
  const reposted = await create(rating);
  assert.deepEqual(reposted.created, []);
  assert.equal(reposted.skipped[0].reason, 'question_archived');
  assert.deepEqual(proposals(), archived);
});

test('a question batch reports every question it stores under the KV write limit', async () => {
  const { f } = readableFixture();
  const admin = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
  const time = Date.now();
  const limited = enforceKvWriteLimit(f.env.GROUP_KV, () => time);
  const result = await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: admin.token,
    body: { questions: ['one', 'two', 'three'].map(label => ({ prompt: `Batch fixture ${label}?`, questionType: 'binary' })) } }));
  assert.equal(result.created.length, 3);
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(limited.rejected, []);
  assert.equal([...f.records.keys()].filter(key => key.includes('proposed-question')).length, 3);
});

for (const complete of [false, true]) test(`research completion counts stored answers once across retries, overlaps and edits (complete=${complete})`, async () => {
  const { f, coordinated } = readableFixture();
  let time = Date.now();
  coordinated.coordinator.now = () => time;
  f.config.agentHttp.wrapped = { posterEnabled: true, posterRenderer: 'local' };
  const member = await memberToken(f);
  const admin = await f.credential({ scopes: ['read_questions'] });
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  const runId = 'coverage-run';
  const bodyFor = (requestId, ids, value = 'agree') => ({ run_id: runId, request_id: requestId, agent_metadata: metadata,
    answers: page.statements.filter(q => ids.includes(q.statement_id)).map(q => ({ statement_id: q.statement_id,
      statement_version: q.statement_version, answer: { value }, confidence: 80 })) });
  const send = async body => { time += 1000; return jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member, body })); };
  const summary = async () => (await jsonOk(await f.request('/api/agent/admin/agent-only/export?view=summary&format=json', { token: admin.token })));
  const first = bodyFor('first-batch', [openQ]);
  await send(first);
  assert.equal((await send(first)).replay, true);
  let result = await summary();
  assert.equal(result.runs[0].accepted_answer_count, 1);
  assert.equal(result.runs[0].answer_complete, false);
  assert.equal(result.runs[0].successful, false);
  const image = await f.request('/api/agent/agent-only/wrapped-image', { method: 'POST', token: member, body: { run_id: runId } });
  assert.equal(image.status, 409);
  assert.equal((await image.json()).agent_response_count, 1);
  await send(bodyFor('overlapping-batch', complete ? [openQ, gatedQ] : [openQ]));
  await send(bodyFor('edited-answer', [openQ], 'disagree'));
  result = await summary();
  assert.equal(result.runs[0].accepted_answer_count, complete ? 2 : 1);
  assert.equal(result.runs[0].agent_response_count, complete ? 2 : 1);
  assert.equal(result.runs[0].statement_count, 2);
  assert.equal(result.runs[0].answer_complete, complete);
  assert.equal(result.runs[0].successful, complete);
  const attempts = await f.request('/api/agent/admin/agent-only/export?view=attempts', { token: admin.token });
  assert.equal(attempts.status, 200);
  const answerAttempts = (await attempts.text()).trim().split('\n').map(JSON.parse).filter(row => row.stage === 'answers_bulk');
  assert.equal(answerAttempts.length, 4);
  assert.equal(answerAttempts.filter(row => row.replay).length, 1);
});

for (const revised of [false, true]) test(`research exports retain canonical answers after index expiry and obey revision/time ordering (revised=${revised})`, async () => {
  const { f } = readableFixture();
  const member = await memberToken(f);
  const admin = await f.credential({ scopes: ['read_questions'] });
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  await jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member, body: {
    run_id: 'history-run', request_id: 'history-prediction', agent_metadata: metadata,
    answers: page.statements.map(q => ({ statement_id: q.statement_id, statement_version: q.statement_version, answer: { value: 'agree' }, confidence: 80 })),
  } }));
  const event = JSON.parse(f.records.get([...f.records.keys()].find(key => key.includes(':answer-event:'))));
  const predictedAt = Date.parse(event.createdAt);
  const answer = (value, comments) => ({ value, comments, questionType: 'binary' });
  const prior = answer('agree', 'Prior exact answer');
  const revision = answer('disagree', 'Current revision before prediction');
  const later = answer('unsure', 'After prediction');
  const store = async (requestId, questionId, answerRevision, offset, payload) => {
    const result = await persistAgentSubmitRecord({ env: f.agentEnv, record: { sessionSlug: 'fixture',
      telegramUserId: event.telegramUserId, questionId, requestId, answerRevision, status: 'direct_submitted',
      createdAt: new Date(predictedAt + offset).toISOString(), answer: payload } });
    assert.equal(result.ok, true);
  };
  await store('prior', openQ, 1, -1000, prior);
  if (revised) await store('revision', openQ, 2, -2000, revision);
  await store('later', openQ, 3, 1000, later);
  await store('only-later', gatedQ, 1, 1000, later);
  const lists = [];
  const list = f.env.GROUP_KV.list.bind(f.env.GROUP_KV);
  f.env.GROUP_KV.list = async options => { lists.push(options.prefix); return list(options); };
  const exported = async view => {
    lists.length = 0;
    const response = await f.request(`/api/agent/admin/agent-only/export?view=${view}`, { token: admin.token });
    assert.equal(response.status, 200, await response.clone().text());
    const rows = (await response.text()).trim().split('\n').filter(Boolean).map(JSON.parse);
    assert.equal(lists.filter(prefix => prefix.endsWith(canonicalAnswerSessionKvPrefix('fixture'))).length, 1, 'load canonical history once per export');
    return rows;
  };
  const gold = await exported('gold');
  assert.equal(gold.length, 1, 'a human answer after the prediction is not gold');
  assert.deepEqual(gold[0].prior_human_answer, revised ? revision : prior);
  const wide = await exported('wide');
  assert.equal(wide.length, 2);
  assert.ok(wide.every(row => JSON.stringify(row.human_current_answer) === JSON.stringify(later)));
  for (const key of f.records.keys()) if (key.includes('telegram:submit-request')) f.records.delete(key);
  assert.deepEqual(await exported('gold'), gold);
  assert.deepEqual(await exported('wide'), wide);
});

test('research summaries retain each run own answers and original statement set', async () => {
  const { f, coordinated, questions } = readableFixture();
  let time = Date.now(); coordinated.coordinator.now = () => time;
  const member = await memberToken(f);
  const admin = await f.credential({ scopes: ['read_questions'] });
  const statements = async () => (await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }))).statements;
  const send = async (runId, requestId, ids) => {
    const page = await statements(); time += 1000;
    return jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member,
      body: { run_id: runId, request_id: requestId, agent_metadata: metadata,
        answers: page.filter(q => ids.includes(q.statement_id)).map(q => ({ statement_id: q.statement_id,
          statement_version: q.statement_version, answer: { value: 'agree' }, confidence: 80 })) } }));
  };
  const summary = async () => (await jsonOk(await f.request('/api/agent/admin/agent-only/export?view=summary&format=json', { token: admin.token }))).runs
    .map(run => [run.run_id, run.agent_response_count, run.statement_count, run.answer_complete]).sort();
  await send('run-one', 'first', [openQ, gatedQ]);
  await send('run-two', 'second', [openQ]);
  assert.deepEqual(await summary(), [['run-one', 2, 2, true], ['run-two', 1, 2, false]]);
  const addedQ = `0x${'c'.repeat(64)}`;
  questions.set('later-ref', { questionId: addedQ, sessionSlug: 'fixture', prompt: 'Added after both runs', questionType: 'binary' });
  assert.equal((await statements()).length, 3);
  assert.deepEqual(await summary(), [['run-one', 2, 2, true], ['run-two', 1, 2, false]]);
  await send('run-one', 'later-edit', [openQ]);
  assert.deepEqual(await summary(), [['run-one', 2, 2, true], ['run-two', 1, 2, false]]);
  await send('run-three', 'third', [openQ]);
  assert.deepEqual(await summary(), [['run-one', 2, 2, true], ['run-three', 1, 3, false], ['run-two', 1, 2, false]]);
  const events = [...f.records.entries()].filter(([key]) => key.includes('answer-event:')).map(([, value]) => JSON.parse(value));
  assert.ok(events.every(event => !Object.hasOwn(event, 'runStatementIds')), 'events never duplicate the frozen bank');
  const state = JSON.parse(f.records.get([...f.records.keys()].find(key => key.includes('answer-state:'))));
  assert.equal(state.runScopes.find(scope => scope.runId === 'run-one').runStatementIds.length, 2);
});

test('a research summary reports earlier-Worker records as unreadable instead of guessing their principal or run', async () => {
  const { f } = readableFixture();
  const member = await memberToken(f);
  const admin = await f.credential({ scopes: ['read_questions'] });
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  await jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member,
    body: { run_id: 'current-run', request_id: 'current-first', agent_metadata: metadata,
      answers: page.statements.map(q => ({ statement_id: q.statement_id, statement_version: q.statement_version,
        answer: { value: 'agree' }, confidence: 80 })) } }));
  const summary = format => f.request(`/api/agent/admin/agent-only/export?view=summary&format=${format}`, { token: admin.token });
  const clean = await jsonOk(await summary('json'));
  // What a 0.8.0 Worker wrote: attempt metadata without principal or run, and
  // an answered state without run scopes.
  const attemptKey = [...f.records.keys()].find(key => key.includes('attempt-event:'));
  const stateKey = [...f.records.keys()].find(key => key.includes('answer-state:'));
  f.records.set(`${attemptKey}-earlier`, f.records.get(attemptKey));
  f.metadata.set(`${attemptKey}-earlier`, { v: 1, t: 'ao_attempt', sg: 'fixture', st: 'answers_bulk', ok: 1, r: '' });
  const { runScopes, ...earlierState } = JSON.parse(f.records.get(stateKey));
  assert.ok(runScopes.length);
  f.records.set(`${stateKey}-earlier`, JSON.stringify({ ...earlierState, telegramUserId: 'earlier-member' }));
  const partial = await jsonOk(await summary('json'));
  assert.deepEqual(partial.principals, clean.principals, 'no principal is derived from a missing id');
  assert.deepEqual(partial.runs, clean.runs, 'no run is derived from a missing run id');
  assert.equal(partial.attempt_event_count, clean.attempt_event_count);
  assert.equal(clean.complete, true);
  assert.equal(clean.unreadable_attempt_event_count, 0);
  assert.equal(clean.unreadable_answer_state_count, 0);
  assert.equal(partial.complete, false);
  assert.equal(partial.unreadable_attempt_event_count, 1);
  assert.equal(partial.unreadable_answer_state_count, 1);
  assert.equal(JSON.parse((await (await summary('jsonl')).text()).trim()).complete, false);
  const csv = await summary('csv');
  assert.equal(csv.status, 409, 'principal rows cannot say that they are partial');
  assert.equal((await csv.json()).reason, 'agent_only_summary_incomplete');
});


test('a summary of over a thousand answer and attempt events stays below the KV operation budget', async () => {
  const { f } = readableFixture();
  const member = await memberToken(f);
  const admin = await f.credential({ scopes: ['read_questions'] });
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  await jsonOk(await f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member,
    body: { run_id: 'budget-run', request_id: 'budget-first', agent_metadata: metadata,
      answers: page.statements.map(q => ({ statement_id: q.statement_id, statement_version: q.statement_version,
        answer: { value: 'agree' }, confidence: 80 })) } }));
  for (const marker of ['answer-event:', 'attempt-event:']) {
    const key = [...f.records.keys()].find(key => key.includes(marker));
    assert.ok(key, marker);
    for (let i = 0; i < 1100; i++) {
      const copy = `${key}-copy-${i}`;
      f.records.set(copy, f.records.get(key));
      f.metadata.set(copy, f.metadata.get(key));
    }
  }
  let operations = 0, answerReads = 0, stateReads = 0;
  const get = f.env.GROUP_KV.get.bind(f.env.GROUP_KV), list = f.env.GROUP_KV.list.bind(f.env.GROUP_KV);
  f.env.GROUP_KV.get = async key => {
    operations++;
    if ([key].flat().some(name => name.includes('answer-event:'))) answerReads++;
    if ([key].flat().some(name => name.includes('answer-state:'))) stateReads++;
    return get(key);
  };
  f.env.GROUP_KV.list = async options => {
    operations++;
    const all = await list(options), offset = Number(options.cursor || 0), end = offset + options.limit;
    return { keys: all.keys.slice(offset, end), list_complete: end >= all.keys.length,
      ...(end < all.keys.length ? { cursor: String(end) } : {}) };
  };
  const summary = await jsonOk(await f.request('/api/agent/admin/agent-only/export?view=summary&format=json', { token: admin.token }));
  assert.ok(operations < 1000, `${operations} KV operations exceed the budget`);
  assert.equal(answerReads, 0);
  assert.equal(stateReads, 1);
  assert.equal(summary.runs[0].agent_response_count, 2);
  assert.equal(summary.runs[0].answer_complete, true);
  assert.ok(summary.attempt_event_count > 1000);
});

test('a pending 50-answer commit for a 600-statement bank stays below two MiB', async () => {
  const { f, coordinated } = readableFixture();
  const ids = Array.from({ length: 600 }, (_, i) => `0x${i.toString(16).padStart(64, '0')}`);
  const runId = 'large-bank', createdAt = new Date().toISOString();
  const put = f.env.GROUP_KV.put.bind(f.env.GROUP_KV);
  f.env.GROUP_KV.put = async (key, value, options) => {
    if (key.includes('answer-event:')) throw new Error('Projection unavailable');
    return put(key, value, options);
  };
  const response = await dispatchWrappedResearch(coordinated.coordinator, { slug: 'fixture',
    expectedAuthority: { actor: wallet.address.toLowerCase(), revision: 1, authzEpoch: 1 },
    record: { kind: 'answers', subjectId: 'fixture-member', sessionSlug: 'fixture', sessionId,
      requestId: 'large-bank-first', summaryHash: 'a'.repeat(64), createdAt, runStatementIds: ids,
      initialState: { byStatement: {}, telegramUserId: 'fixture-member' }, changes: {}, response: { ok: true },
      events: ids.slice(0, 50).map(questionId => ({ key: `answer-event:${questionId}`, metadata: {},
        value: { runId, questionId, eventKind: 'answer', answer: { value: 'agree' }, createdAt } })) } });
  assert.equal(response.status, 503);
  const pending = [...coordinated.durable.values()].find(value => value.complete === false && value.events);
  assert.ok(pending);
  const bytes = Buffer.byteLength(JSON.stringify(pending));
  assert.ok(bytes < 2 * 1024 * 1024, `${bytes} pending bytes exceed two MiB`);
  const state = [...coordinated.durable.values()].find(value => value.value?.runScopes);
  assert.equal(state.value.runScopes[0].runStatementIds?.length, 600);
  assert.ok(pending.events.every(event => !Object.hasOwn(event.value, 'runStatementIds')));
});

test('bounded run history refuses a new run without dropping existing coverage', async () => {
  const { f, coordinated } = readableFixture();
  let time = Date.now(); coordinated.coordinator.now = () => time;
  const member = await memberToken(f);
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  const send = async runId => { time += 1000; return f.request('/api/agent/agent-only/answers/bulk', { method: 'POST', token: member,
    body: { run_id: runId, request_id: runId, agent_metadata: metadata,
      answers: page.statements.map(q => ({ statement_id: q.statement_id, statement_version: q.statement_version,
        answer: { value: 'agree' }, confidence: 80 })) } }); };
  // Runs 1 to 50 are kept, including the 21st that a 20-run cap refused.
  for (let i = 0; i < 50; i++) await jsonOk(await send(`run-${i + 1}`));
  const stateKey = [...f.records.keys()].find(key => key.includes('answer-state:'));
  const original = f.records.get(stateKey);
  assert.equal(JSON.parse(original).runScopes.length, 50);
  const rejected = await send('run-51');
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).reason, 'wrapped_run_history_full');
  assert.equal(f.records.get(stateKey), original);
  await jsonOk(await send('run-50'));
});

test('a Wrapped request whose event key holds another event is refused, and later requests still go through', async () => {
  const { coordinated } = readableFixture();
  let time = Date.now(); coordinated.coordinator.now = () => time;
  const createdAt = new Date(time).toISOString();
  // Two request ids whose event keys match, as two ids that shorten to the same key part do.
  const send = (requestId, key, votes) => dispatchWrappedResearch(coordinated.coordinator, { slug: 'fixture',
    expectedAuthority: { actor: wallet.address.toLowerCase(), revision: 1, authzEpoch: 1 },
    record: { kind: 'votes', mode: 'linear', subjectId: 'fixture-member', sessionSlug: 'fixture', sessionId, requestId,
      summaryHash: (requestId.charCodeAt(0).toString(16) + 'a'.repeat(64)).slice(0, 64), createdAt,
      initialState: { votes: {} }, changes: { votes: { [openQ]: votes } }, response: { ok: true, requestId },
      events: [{ key: key, metadata: {}, value: { requestId, votes, createdAt } }] } });
  assert.equal((await send('first', 'vote-event:shared', 1)).status, 200);
  time += 1000;
  const clash = await send('second', 'vote-event:shared', 2);
  assert.deepEqual([clash.status, (await clash.json()).reason], [409, 'request_id_conflict']);
  time += 1000;
  const next = await send('third', 'vote-event:third', 3);
  assert.equal(next.status, 200, await next.clone().text());
  assert.deepEqual(await next.json(), { ok: true, requestId: 'third' });
});

test('proposed scales and selection limits survive creation, listing, validation and replay', async () => {
  const { f } = readableFixture();
  const { token } = await f.credential({ scopes: ['read_questions', 'pose_questions', 'draft_answers'] });
  const post = (route, body) => f.request('/api/agent/' + route, { method: 'POST', token, body });
  const create = questions => post('questions/create', { questions }).then(jsonOk);
  const choice = { prompt: 'Pick two seasons', questionType: 'multichoice', options: ['A', 'B', 'C'], maxSelections: 2 };
  const rating = { prompt: 'Choose an odd number', questionType: 'rating', scale: { min: 1, max: 5, step: 2 } };
  const { created } = await create([choice, rating]);
  const { questions } = await jsonOk(await f.request('/api/agent/questions', { token }));
  const [pick, rate] = created.map(row => questions.find(item => item.questionId === row.questionId));
  assert.equal(pick.maxSelections, 2);
  assert.equal(rate.scale.step, 2);
  const send = (picks, number) => post('preferences', { preferences: [
    { questionId: pick.questionId, value: picks }, { questionId: rate.questionId, value: number },
  ] }).then(jsonOk);
  assert.equal((await send(['A', 'B'], 3)).draftCount, 2);
  assert.equal((await send(['A', 'B', 'C'], 2)).draftCount, 0);
  assert.equal((await create([{ ...choice, maxSelections: 3 }])).skipped[0].reason, 'question_schema_conflict');
  assert.equal((await create([{ ...rating, scale: undefined, ratingScale: rating.scale }])).created[0].questionId, rate.questionId);
  const malformed = await create([[], ['Only'], Array.from({ length: 13 }, (_, i) => 'item' + i)]
    .map((options, i) => ({ ...choice, options, prompt: 'Invalid ' + i })));
  assert.equal(malformed.created.length, 0);
  assert.equal(malformed.skipped.length, 3);
  const boundary = await create([{ ...choice, prompt: 'Choose among twelve seasons', options: Array.from({ length: 12 }, (_, i) => 'item' + i) }]);
  assert.equal(boundary.created.length, 1, JSON.stringify(boundary.skipped));
  const invalid = await create([
    { ...rating, scale: { min: 8, max: 5 } }, { ...rating, scale: { min: 1, max: 5, step: 0 } },
    { ...choice, options: ['A', 'B', ''] }, { ...choice, maxSelections: 2.5 },
    { ...choice, questionType: 'unsupported' },
  ]);
  assert.deepEqual(invalid.skipped.map(row => row.reason), [
    'question_scale_invalid', 'question_scale_invalid', 'question_options_invalid', 'question_selection_limit_invalid', 'question_type_invalid',
  ]);
});

test('Wrapped export batches recorded events and refuses gaps in listed records', async () => {
  const { f } = readableFixture();
  const { token } = await f.credential({ scopes: ['read_questions'] });
  const read = view => f.request('/api/agent/admin/agent-only/export?view=' + view, { token });
  for (let i = 0; i < 201; i++) {
    await f.agentEnv.AGENT_ACTION_KV.put('telegram:agent-only:answer-event:v1:fixture:u:' + i, JSON.stringify({
      telegramUserId: 'u', requestId: 'event-' + i, questionId: openQ, answer: { value: 'agree' },
    }));
  }
  const kv = f.env.GROUP_KV;
  const { get } = kv;
  let eventReads = 0;
  kv.get = async keys => {
    if ([keys].flat().some(key => key.includes('answer-event'))) eventReads++;
    return get(keys);
  };
  const result = await read('answers&limit=250');
  assert.equal(result.headers.get('x-agent-only-row-count'), '201');
  assert.equal(eventReads, 3);
  for (const invalid of ['bad record', '{}', JSON.stringify({ telegramUserId: 'u' })]) {
    await f.agentEnv.AGENT_ACTION_KV.put('telegram:agent-only:answer-event:v1:fixture:u:3', invalid);
    assert.equal((await read('answers')).status, 503);
  }
  await f.agentEnv.AGENT_ACTION_KV.put('telegram:agent-only:answer-state:v1:fixture:u', 'bad state');
  const summary = await jsonOk(await read('summary&format=json'));
  assert.equal(summary.complete, false);
  assert.equal(summary.unreadable_answer_state_count, 1);
  assert.equal((await read('summary&format=csv')).status, 409);
});

test('Wrapped vote pages cross the agent and human event indexes once', async () => {
  const { f } = readableFixture();
  const { token } = await f.credential({ scopes: ['read_questions'] });
  const read = cursor => f.request('/api/agent/admin/agent-only/export?view=votes&limit=2&cursor=' + encodeURIComponent(cursor), { token });
  for (const [id, prefix] of ['vote-event', 'human-vote-event', 'human-vote-event'].entries()) {
    await f.agentEnv.AGENT_ACTION_KV.put('telegram:agent-only:' + prefix + ':v1:fixture:u:' + id, JSON.stringify({
      telegramUserId: 'u', requestId: 'vote-' + id, votes: { [openQ]: 2 },
    }));
  }
  const first = await read('');
  assert.equal(first.headers.get('x-agent-only-row-count'), '2');
  const cursor = first.headers.get('x-agent-only-next-cursor');
  assert.ok(cursor);
  const second = await read(cursor);
  assert.equal(second.headers.get('x-agent-only-next-cursor'), null);
  const rows = [await first.text(), await second.text()].join('\n').split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.request_id), ['vote-0', 'vote-1', 'vote-2']);
  assert.equal((await read('invalid')).status, 400);
});

test('Wrapped reads a large proposal bank in bulk and presents the selected statements', async () => {
  const { f } = readableFixture();
  const member = await memberToken(f);
  const ids = Array.from({ length: 201 }, (_, i) => 'ceq_proposal' + i);
  for (const id of ids) {
    const record = { questionId: id, questionType: 'binary', prompt: 'Fixture ' + id, sessionSlug: 'fixture' };
    await f.agentEnv.AGENT_ACTION_KV.put('telegram:proposed-question:fixture:' + id, JSON.stringify(record));
  }
  const enabledQuestionIds = [ids[0], ids.at(-1)];
  await saveAgentOnlyModeConfig({ env: f.agentEnv, sessionSlug: 'fixture', patch: { enabledQuestionIds } });
  const { get } = f.env.GROUP_KV;
  let reads = 0;
  f.env.GROUP_KV.get = async keys => {
    if ([keys].flat().some(key => key.includes('proposed-question:'))) reads++;
    return get(keys);
  };
  const page = await jsonOk(await f.request('/api/agent/agent-only/statements', { token: member }));
  assert.deepEqual(page.statements.map(row => row.statement_id).sort(), enabledQuestionIds);
  assert.ok(reads <= 3, 'only selected records or 100-key batches should be read');
});
