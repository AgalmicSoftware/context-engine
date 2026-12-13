import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_TOPIC_MAP_CACHE_PREFIX, buildAgentTopicMap } from './agentTopicMap.mjs';

function response(questionId, index) {
  return {
    requestId: `r-${questionId}-${index}`,
    telegramUserId: `user-${index}`,
    questionId,
    answer: { value: index % 2 ? 'agree' : 'unsure', label: index % 2 ? 'Agree' : 'Unsure' },
    createdAt: `2026-05-29T00:00:0${index}.000Z`,
  };
}

test('topic map groups questions by content instead of low-signal tags', () => {
  const questions = [
    {
      questionId: 'q-agent',
      questionType: 'agree_unsure_disagree',
      prompt: 'AI agents should draft responses, but users should approve every submission.',
      tags: ['agree', 'demo'],
    },
    {
      questionId: 'q-privacy',
      questionType: 'agree_unsure_disagree',
      prompt: 'Public result summaries should hide individual wallet addresses by default.',
      tags: ['addresses'],
    },
    {
      questionId: 'q-results',
      questionType: 'agree_unsure_disagree',
      prompt: 'Country and role filters are useful for interpreting group differences.',
      tags: ['groups'],
    },
    {
      questionId: 'q-mobile',
      questionType: 'agree_unsure_disagree',
      prompt: 'A microphone input is important for people answering on mobile.',
      tags: ['able'],
    },
    {
      questionId: 'q-event',
      questionType: 'agree_unsure_disagree',
      prompt: 'Edge City should prioritize shared meals over more formal talks.',
      tags: ['demo'],
    },
  ];
  const records = questions.flatMap((question, index) => [
    response(question.questionId, index + 1),
    response(question.questionId, index + 11),
  ]);

  const map = buildAgentTopicMap({
    session: { sessionSlug: 'alpha', sessionName: 'Demo' },
    questions,
    records,
    generatedAt: '2026-05-29T00:00:00.000Z',
  });

  assert.equal(map.availability.available, true);
  assert.equal(map.version, 2);
  assert.equal(AGENT_TOPIC_MAP_CACHE_PREFIX, 'telegram:topic-map:v2:');
  const labels = map.topics.map((topic) => topic.label);
  assert.equal(labels.includes('Agent Workflows'), true);
  assert.equal(labels.includes('Privacy And Control'), true);
  assert.equal(labels.includes('Results And Groups'), true);
  assert.equal(labels.includes('Mobile UX'), true);
  assert.equal(labels.includes('Event Experience'), true);
  assert.equal(labels.some((label) => ['Agree', 'Demo', 'Able', 'Addresses', 'Groups'].includes(label)), false);
  assert.equal(map.topics.every((topic) => topic.source === 'semantic_question_content'), true);
});

test('topic map still uses meaningful explicit tags', () => {
  const questions = [
    {
      questionId: 'q-governance',
      questionType: 'agree_unsure_disagree',
      prompt: 'Should the council publish meeting notes?',
      tags: ['governance'],
    },
    {
      questionId: 'q-funding',
      questionType: 'agree_unsure_disagree',
      prompt: 'Should budget grants be reviewed monthly?',
      tags: ['funding'],
    },
  ];
  const records = questions.flatMap((question, index) => [
    response(question.questionId, index + 1),
    response(question.questionId, index + 11),
  ]);

  const map = buildAgentTopicMap({
    session: { sessionSlug: 'alpha', sessionName: 'Demo' },
    questions,
    records,
  });

  assert.deepEqual(map.topics.map((topic) => topic.label).sort(), ['Funding', 'Governance']);
  assert.equal(map.topics.every((topic) => topic.source === 'question_tag'), true);
});

test('real topics prefer meaningful multilingual tags and ignore demo phrases', () => {
  const questions = [
    { questionId: 'q1', prompt: 'What is your pizza preference?', tags: ['food'] },
    { questionId: 'q2', prompt: 'Mobile smoke test', tags: ['demo', 'México'] },
    { questionId: 'q3', prompt: '音楽が好きですか？', tags: ['音楽'] },
    { questionId: 'q4', prompt: 'Smoke test' },
  ];
  const map = buildAgentTopicMap({ questions, records: questions.map((q, i) => response(q.questionId, i)) });
  assert.deepEqual(map.topics.map(t => t.label).sort(), ['Food', 'México', 'Smoke', '音楽'].sort());
});

test('demo topics skip session question and response reads', async () => {
  const { buildAgentTopicMap: build } = await import('./results.mjs');
  let reads = 0;
  const env = { AGENT_CONTEXT: { sessionId: 'sample' }, AGENT_ACTION_KV: {
    async list() { reads++; return { keys: [], list_complete: true }; },
    async get() { reads++; return null; },
  } };
  const demo = await build({ env, context: { session: { sessionSlug: 'sample' } }, input: { demo: true } });
  assert.equal(demo.sourceRecords.length, 16);
  assert.equal(reads, 0);
});

test('the public question projection distinguishes authored Unicode labels from inferred session tags on cache hits', async () => {
  const { publicAgentQuestion } = await import('./questions.mjs');
  const { loadOrBuildAgentTopicMap } = await import('./agentTopicMap.mjs');
  const session = { sessionSlug: 'fixture', tags: ['conference'] };
  const questions = [
    { prompt: 'Mobile smoke test', tags: ['demo', 'Me\u0301xico'] },
    { prompt: '音楽が好きですか？', tags: ['音楽'] },
    { prompt: 'A microphone input is important for people answering on mobile.' },
    { prompt: 'Public result summaries should hide individual wallet addresses by default.' },
  ].map((q, index) => publicAgentQuestion({ ...q, questionId: 'q' + index }, { session }));
  const records = questions.map((q, i) => response(q.questionId, i));
  let saved;
  const env = { AGENT_ACTION_KV: { get: async () => saved, put: async (_key, value) => { saved = value; } } };
  assert.ok(questions[2].tags.includes('conference'));
  for (const status of ['miss', 'hit']) {
    const map = await loadOrBuildAgentTopicMap({ env, session, questions, records });
    assert.equal(map.cache.status, status);
    assert.deepEqual(Object.fromEntries(map.topics.map(t => [t.label, t.source])), {
      'México': 'question_tag', '音楽': 'question_tag', 'Mobile UX': 'semantic_question_content',
      'Privacy And Control': 'semantic_question_content',
    });
  }
});

test('the topic cache follows withdrawals and participant replacements even below the old size threshold', async () => {
  const { loadOrBuildAgentTopicMap } = await import('./agentTopicMap.mjs');
  const questions = ['one', 'two'].map(questionId => ({ questionId, prompt: 'Question ' + questionId }));
  const records = questions.flatMap(q => Array.from({ length: 8 }, (_, i) => response(q.questionId, i)));
  let saved;
  const env = { AGENT_ACTION_KV: { get: async () => saved, put: async (_key, value) => { saved = value; } } };
  let now = Date.parse('2026-05-01T00:00:00Z');
  const load = () => loadOrBuildAgentTopicMap({ env, sessionSlug: 'fixture', questions, records, generatedAt: new Date(now).toISOString() });
  assert.equal((await load()).counts.responses, 16);
  records.shift();
  const withdrawn = await load();
  assert.equal(withdrawn.counts.responses, 15);
  records[0].telegramUserId = 'another';
  const replacement = await load();
  assert.equal(replacement.counts.participants, 9);
  assert.notEqual(replacement.sourceRevision.responseFingerprint, withdrawn.sourceRevision.responseFingerprint);
  assert.equal((await load()).cache.status, 'hit');
  records[0].requestId = 'new-revision';
  const revision = await load();
  assert.equal(revision.cache.status, 'refresh');
  assert.deepEqual(revision.counts, replacement.counts);
  assert.notEqual(revision.sourceRevision.responseFingerprint, replacement.sourceRevision.responseFingerprint);
  now += 24 * 3600_000;
  const refreshed = await load();
  assert.equal(refreshed.cache.status, 'refresh');
  assert.equal(refreshed.counts.responses, 15);
  assert.deepEqual(refreshed.sourceRevision, revision.sourceRevision);
});
