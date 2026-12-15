import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../agentTestFixture.mjs';
import * as submitted from './submittedResults.mjs';
import { buildAgentPolisDataset } from './results.mjs';
import { buildParticipantGraph } from './participantResults.mjs';
import { buildResultsImage } from './resultImage.mjs';
import { canonicalAnswerSessionKvKey, persistAgentSubmitRecord, submitRequestSessionKvKey } from './agentSubmitQueue.mjs';
import { loadAgentQuestionAnswerState } from './questions.mjs';

const jsonOk = async response => {
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
const current = records => submitted.selectCurrentSubmittedAnswers(records);
const answer = (overrides = {}) => ({
  sessionSlug: 'fixture', telegramUserId: 'participant', questionId: 'question',
  createdAt: '2026-10-28T00:00:00.000Z', requestId: 'first', label: 'Agree', ...overrides,
});

test('agent-only HTTP JSON and image include only groups that meet the minimum size', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  // Exercise the agent-only records of a legacy session without a shared Worker results policy.
  f.config.sessionModeProfile.results = {
    exposure: { anonymizedGroupsEnabled: true, minGroupSize: 2 } };
  const agent = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
  await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token,
    body: { questions: [{ prompt: 'Would a fixture garden help?', questionType: 'binary' }] } }));
  const [question] = (await jsonOk(await f.request('/api/agent/questions', { token: agent.token }))).questions;
  for (const [index, label] of ['Agree', 'Agree', 'Disagree'].entries()) {
    await persistAgentSubmitRecord({ env: f.agentEnv, record: answer({
      telegramUserId: `participant-${index}`, requestId: `request-${index}`, questionId: question.questionId,
      status: 'direct_submitted', answer: { label, value: label },
    }) });
  }
  const result = await jsonOk(await f.request('/api/agent/results?view=groups', { token: agent.token }));
  assert.equal(result.suppressedGroupCount, 1);
  assert.equal(result.participantCount, 2);
  assert.deepEqual(result.groups.map(group => [group.groupId, group.size]), [['group-1', 2]]);
  const graph = buildParticipantGraph(await submitted.loadSubmittedResultRecords(f.agentEnv, 'fixture'), [question]);
  const response = await f.request('/api/agent/results-image?view=groups', { token: agent.token });
  assert.equal(response.status, 200, await response.clone().text());
  const expected = buildResultsImage({ mode: 'group', sessionTitle: 'fixture', responseCount: 3,
    participants: graph.participants.slice(0, 2), groups: graph.groups.slice(0, 1) });
  assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), expected.bytes), 0);

  // The same records may never be shown once a session limits each person to their own answers.
  f.config.sessionModeProfile.results.visibility = 'participant_aggregate';
  for (const route of ['results', 'results-image']) {
    const hidden = await f.request('/api/agent/' + route + '?view=groups', { token: agent.token });
    assert.equal(hidden.status, 403);
    assert.equal((await hidden.json()).reason, 'agent_results_hidden');
  }
});

test('current answer selection orders revisions, timestamps, request ids and exact ties independently of input order', () => {
  const cases = [
    [answer(), answer({ requestId: 'second', label: 'Disagree' })],
    [answer({ requestId: 'z', answerRevision: 1 }), answer({ requestId: 'a', answerRevision: 2, label: 'Disagree' })],
    [answer({ requestId: 'z' }), answer({ requestId: 'a', createdAt: '2026-10-28T00:00:01.000Z', label: 'Disagree' })],
    [answer(), answer({ label: 'Disagree' })],
  ];
  for (const rows of cases) {
    assert.deepEqual(current(rows), [rows[1]]);
    assert.deepEqual(current([...rows].reverse()), current(rows));
  }
  const rows = [answer(), answer({ telegramUserId: 'other' }), answer({ sessionSlug: 'other' }),
    answer({ questionId: 'other' }), answer({ telegramUserId: '' }), answer({ telegramUserId: '' })];
  assert.equal(current(rows).length, rows.length, 'distinct scopes and anonymous records remain separate');
  assert.deepEqual(current([...rows].reverse()), current(rows));
});

test('revisions select within a participant question while selected answers stay chronological', () => {
  const selected = answer({ requestId: 'first', answerRevision: 3, createdAt: '2026-10-28T00:00:01.000Z' });
  const superseded = answer({ requestId: 'old', answerRevision: 2, createdAt: '2026-10-28T00:00:04.000Z' });
  const otherQuestion = answer({ questionId: 'other', requestId: 'a', answerRevision: 1, createdAt: '2026-10-28T00:00:02.000Z' });
  const otherParticipant = answer({ telegramUserId: 'other', requestId: 'b', createdAt: '2026-10-28T00:00:02.000Z' });
  const rows = [otherParticipant, superseded, otherQuestion, selected];
  const expected = [selected, otherQuestion, otherParticipant];
  assert.deepEqual(current(rows), expected);
  assert.deepEqual(current([...rows].reverse()), expected);
});

test('one current answer agrees across summary, Polis and participant graph', () => {
  const rows = [answer(), answer({ requestId: 'second', label: 'Disagree' })];
  const sourceQuestions = [{ questionId: 'question', questionType: 'binary', prompt: 'A fixture question' }];
  const sourceRecords = current(rows);
  const [summary] = submitted.summarizeQuestionResults(sourceRecords, sourceQuestions);
  assert.equal(summary.total, 1);
  assert.deepEqual(summary.counts, [['Disagree', 1]]);
  assert.equal(summary.hasDifference, false);
  const polis = buildAgentPolisDataset({ sourceRecords: rows, sourceQuestions });
  assert.equal(polis.responseCount, 1);
  assert.deepEqual(polis.responses.question.map(row => row.value), ['Disagree']);
  const graph = buildParticipantGraph(sourceRecords, sourceQuestions);
  assert.equal(graph.participantCount, 1);
  assert.deepEqual(graph.participants[0].answers, [{ question: 'Q1', label: 'Disagree' }]);
  const twoParticipants = current([...rows, answer({ telegramUserId: 'other' })]);
  const [twoSummary] = submitted.summarizeQuestionResults(twoParticipants, sourceQuestions);
  assert.equal(twoSummary.total, 2);
  assert.equal(twoSummary.participants, 2);
  assert.deepEqual(twoSummary.counts, [['Agree', 1], ['Disagree', 1]]);
  assert.equal(buildAgentPolisDataset({ sourceRecords: twoParticipants, sourceQuestions }).responseCount, 2);
  assert.equal(buildParticipantGraph(twoParticipants, sourceQuestions).participantCount, 2);

});

test('HTTP aggregates, topic map and answered state count current submissions while the history loader retains edits', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  const agent = await f.credential({ scopes: ['read_questions', 'pose_questions', 'draft_answers'] });
  await jsonOk(await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token,
    body: { questions: [{ prompt: 'Would a fixture garden help?', questionType: 'binary', tags: ['garden'] }] } }));
  const [question] = (await jsonOk(await f.request('/api/agent/questions', { token: agent.token }))).questions;
  for (const value of ['Agree', 'Disagree']) {
    const result = await jsonOk(await f.request('/api/agent/preferences', { method: 'POST', token: agent.token,
      body: { preferences: [{ questionId: question.questionId, value }], submit: true, humanApproved: true } }));
    assert.equal(result.submittedCount, 1);
  }
  for (const view of ['consensus', 'difference']) {
    const result = await jsonOk(await f.request(`/api/agent/results?view=${view}`, { token: agent.token }));
    assert.equal(result.responseCount, 1);
    assert.equal(result.questions[0].total, 1);
    assert.deepEqual(result.questions[0].counts, [{ label: 'Disagree', count: 1 }]);
    assert.equal(result.questions[0].hasDifference, false);
  }
  const topics = await jsonOk(await f.request('/api/agent/results?view=topic-map', { token: agent.token }));
  assert.equal(topics.counts.responses, 1);
  assert.equal((await submitted.loadSubmittedResultRecords(f.agentEnv, 'fixture')).length, 2);
});

test('a saved quadratic clear removes progress and visible counts while raw Agent history keeps every edit', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  const agent = await f.credential({ scopes: ['read_questions', 'pose_questions', 'draft_answers'] });
  const request = (route, body) => f.request('/api/agent/' + route, {
    token: agent.token, ...(body ? { method: 'POST', body } : {}),
  }).then(jsonOk);
  await request('questions/create', { questions: [
    { prompt: 'Allocate credits', questionType: 'quadratic', options: ['A', 'B'], voiceCredits: 9 },
  ] });
  const [{ questionId }] = (await request('questions')).questions;
  for (const [value, count] of [[[1, 1], 1], [[0, 0], 0], [[-1, 0], 1]]) {
    const sent = await request('preferences', { preferences: [{ questionId, value }], submit: true, humanApproved: true });
    assert.equal(sent.submittedCount, 1);
    const { answerState, questions } = await request('questions');
    assert.equal(answerState.answeredCount, count);
    assert.equal(questions[0].answeredByUser, Boolean(count));
    assert.equal((await request('results?view=topic-map')).counts.responses, count);
    assert.equal((await request('results?view=consensus')).responseCount, count);
  }
  assert.equal((await submitted.loadSubmittedResultRecords(f.agentEnv, 'fixture')).length, 3);
});

test('the question answered state uses the same revision and request-id ordering', async () => {
  const f = fixture();
  const rows = [
    answer({ requestId: 'z-old', answerRevision: 1, createdAt: '2026-10-28T01:00:00Z' }),
    answer({ requestId: 'a-new', answerRevision: 2, label: 'Unsure' }),
    answer({ requestId: 'b-new', answerRevision: 2, label: 'Disagree' }),
  ];
  for (const record of rows) await persistAgentSubmitRecord({ env: f.agentEnv,
    record: { ...record, status: 'direct_submitted', answer: { label: record.label, value: record.label } } });
  const state = await loadAgentQuestionAnswerState({ env: f.agentEnv,
    context: { session: { sessionSlug: 'fixture' }, storageContext: { user: { telegramUserId: 'participant' } } },
    questions: [{ questionId: 'question', sessionSlug: 'fixture' }],
  });
  assert.equal(state.answeredCount, 1);
  assert.equal([...state.answeredByRef.values()][0].myAnswer.value, 'Disagree');
});

test('results read the permanent answer copies, not the 30-day submission index', async () => {
  const f = fixture();
  const indexed = answer({ status: 'submit_queued', answer: { label: 'Disagree', value: 'Disagree' } });
  const canonical = { ...indexed, status: 'direct_submitted' };
  const indexOnly = answer({ telegramUserId: 'index-only', requestId: 'index-only', status: 'direct_submitted' });
  await f.agentEnv.AGENT_ACTION_KV.put(submitRequestSessionKvKey(indexed), JSON.stringify(indexed));
  await f.agentEnv.AGENT_ACTION_KV.put(submitRequestSessionKvKey(indexOnly), JSON.stringify(indexOnly));
  await f.agentEnv.AGENT_ACTION_KV.put(canonicalAnswerSessionKvKey(canonical), JSON.stringify(canonical));
  const rows = await submitted.loadSubmittedResultRecords(f.agentEnv, 'fixture');
  assert.deepEqual(rows.map(row => [row.requestId, row.label]), [[canonical.requestId, 'Disagree']]);
});

test('a corrected rating or choice cap can require review without losing submission history', async () => {
  for (const [type, answerValue, original, corrected, replacement] of [
    ['rating', { value: 5 }, { scale: { min: 1, max: 5 } }, { scale: { min: 1, max: 3 } }, { value: 3 }],
    ['multichoice', { values: ['A', 'B'] }, { options: ['A', 'B'] }, { options: ['A', 'B'], singleSelect: true }, { values: ['B'] }],
  ]) {
    const { agentEnv: env } = fixture();
    const context = { storageContext: { user: { telegramUserId: 'participant' } } };
    const question = { sessionSlug: 'fixture', questionId: 'question', questionType: type };
    const read = fields => loadAgentQuestionAnswerState({ env, context, questions: [{ ...question, ...fields }] });
    const save = (value, revision) => persistAgentSubmitRecord({ env, record: answer({
      requestId: 'response-' + revision, answerRevision: revision, status: 'direct_submitted',
      answer: { value: JSON.stringify({ questionType: type, ...value }) },
    }) });
    await save(answerValue, 1);
    assert.equal((await read(original)).answeredCount, 1);
    const state = await read(corrected);
    assert.equal(state.answeredCount, 0);
    assert.equal(state.unansweredCount, 1);
    assert.equal(state.answeredByRef.get('fixture:question').answerStatus, 'needs_review');
    await save(replacement, 2);
    assert.equal((await read(corrected)).answeredCount, 1);
    assert.equal((await submitted.loadSubmittedResultRecords(env, 'fixture')).length, 2);
  }
});

test('groups-only graphs preserve statement order, vote counts and aliases without building display text', () => {
  const questions = [{ questionId: 'q1', questionType: 'binary' }, { questionId: 'q2', questionType: 'rating' }];
  const rows = ['Agree', 'Disagree', 'Unsure', 'Agree'].flatMap((label, i) => [
    answer({ questionId: 'q1', label, telegramUserId: String(i), comments: 'Comment ' + i }),
    answer({ questionId: 'q2', value: i * 2, telegramUserId: String(i) }),
  ]);
  for (const clusterCount of [null, 2]) {
    const full = buildParticipantGraph(rows, questions, { clusterCount });
    const compact = buildParticipantGraph(rows, questions, { clusterCount, groupsOnly: true });
    assert.deepEqual(compact.groups, full.groups.map(group => ({ ...group, qualitativeResponses: [] })));
    assert.deepEqual(compact.lines, []);
    assert.deepEqual(compact.participants, []);
    assert.equal(compact.questionCount, 2);
    assert.ok(full.groups.every(group => group.topStatements.every(statement => statement.overall.responded === 4)));
    assert.equal(full.lines[0], 'P1 -> Q1:Agree, Q2:Agree');
    assert.equal(full.groups.flatMap(group => group.qualitativeResponses).length, 4);
  }
});

test('type corrections do not turn freeform text into votes, including after a stored replacement', async () => {
  const { agentEnv: env } = fixture();
  const context = { storageContext: { user: { telegramUserId: 'participant' } } };
  const question = { sessionSlug: 'fixture', questionId: 'question', questionType: 'binary' };
  const read = () => loadAgentQuestionAnswerState({ env, context, questions: [question] });
  const history = () => submitted.loadSubmittedResultRecords(env, 'fixture', {
    questionLookup: new Map([[question.questionId, question]]),
  });
  const save = (questionType, value, revision) => persistAgentSubmitRecord({ env, record: answer({
    requestId: 'response-' + revision, answerRevision: revision, status: 'direct_submitted',
    answer: { value: JSON.stringify({ questionType, value }) },
  }) });
  await save('freeform', 'yes', 1);
  assert.equal((await read()).answeredByRef.get('fixture:question').answerStatus, 'needs_review');
  assert.equal((await history())[0].needsReview, true);
  await save('boolean', 'Disagree', 2);
  assert.equal((await read()).answeredCount, 1);
  assert.deepEqual((await history()).map(row => !!row.needsReview), [true, false]);
});

test('a failed progress read cannot silently promote an old revision', async () => {
  const { agentEnv: env, env: bindings } = fixture();
  const context = { storageContext: { user: { telegramUserId: 'participant' } } };
  const question = { sessionSlug: 'fixture', questionId: 'question', questionType: 'binary' };
  const read = () => loadAgentQuestionAnswerState({ env, context, questions: [question] });
  for (const [revision, value] of ['Agree', 'Disagree'].entries()) {
    await persistAgentSubmitRecord({ env, record: answer({
      requestId: 'response-' + revision, answerRevision: revision + 1, status: 'direct_submitted',
      answer: { label: value, value },
    }) });
  }
  const kv = bindings.GROUP_KV;
  const { list, get } = kv;
  kv.list = async () => { throw new Error('list unavailable'); };
  await assert.rejects(read, { status: 503 });
  kv.list = list;
  kv.get = async keys => {
    if ([keys].flat().some(key => key.endsWith('response-1'))) throw new Error('get unavailable');
    return get(keys);
  };
  await assert.rejects(read, { status: 503 });
  kv.get = get;
  assert.equal((await read()).answeredByRef.get('fixture:question').myAnswer.label, 'Disagree');
});

test('unreadable canonical rows cannot reinstate superseded answers in results', async () => {
  const { agentEnv: env } = fixture();
  const save = async (requestId, value, answerRevision) => {
    const record = answer({ requestId, answerRevision, status: 'direct_submitted', answer: { label: value, value } });
    await persistAgentSubmitRecord({ env, record });
    return canonicalAnswerSessionKvKey(record);
  };
  await save('first', 'Agree', 1);
  const key = await save('second', 'Disagree', 2);
  const read = () => submitted.loadSubmittedResultRecords(env, 'fixture');
  const good = await env.AGENT_ACTION_KV.get(key);
  for (const broken of ['not json', '{}']) {
    await env.AGENT_ACTION_KV.put(key, broken);
    await assert.rejects(read, { status: 503 });
  }
  await env.AGENT_ACTION_KV.put(key, good);
  assert.equal(current(await read())[0].label, 'Disagree');
});
