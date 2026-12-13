import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AI_MODEL, DEFAULT_AI_MODELS } from '../../shared/aiDefaults.mjs';
import {
  answerSimilarity,
  collectSessionFidelityData,
  collectWrappedFidelityPairs,
  contextUsedBucket,
  inferDraftOrigin,
  normalizeFidelityAnswer,
  normalizeFidelityQuestion,
  quadraticIntensitySimilarity,
  quadraticVoteAgreement,
  reportableKeys,
  resultsResponseRows,
  scoreAgentFidelity,
  scoreDraftOrigins,
  scoreFidelityOverview,
  fidelityPairsFromReview,
  summarizeParticipantFidelity,
} from '../../shared/agentFidelity.mjs';
import { ratingConformance } from '../../shared/questions/ratingConformance.mjs';

const questions = [
  { id: 'QB1', type: 'binary', prompt: 'One' },
  { id: 'qb2', type: 'binary', prompt: 'Two' },
  { id: 'qb3', type: 'binary', prompt: 'Three' },
  { id: 'qb4', type: 'binary', prompt: 'Four' },
  { id: 'qs', type: 'multichoice', singleSelect: true, options: ['A', 'B', 'C'] },
  { id: 'qm', type: 'multichoice', options: ['X', 'Y', 'Z'] },
  { id: 'qr', type: 'rating', scale: { min: 0, max: 10 } },
  { id: 'qq', type: 'quadratic', options: ['P', 'Q', 'R'], voiceCredits: 99 },
  { id: 'qf', type: 'freeform' },
];
const q = Object.fromEntries(questions.map((question) => [question.id.toLowerCase(), normalizeFidelityQuestion(question)]));
const fast = { bootstrapSamples: 200, minParticipants: 3 };

test('answers are read from stored fields and unreadable ones are rejected', () => {
  assert.equal(normalizeFidelityAnswer(q.qb1, 'agree'), 'Agree');
  assert.equal(normalizeFidelityAnswer(q.qb1, { value: 'Disagree', encrypted: false }), 'Disagree');
  assert.equal(normalizeFidelityAnswer(q.qb1, { value: '0xciphertext', encrypted: true }), null);
  assert.equal(normalizeFidelityAnswer(q.qb1, { redacted: true, reason: 'encrypted_field' }), null);
  assert.equal(normalizeFidelityAnswer(q.qb1, 'maybe'), null);
  assert.deepEqual(normalizeFidelityAnswer(q.qs, ['b']), ['B']);
  assert.deepEqual(normalizeFidelityAnswer(q.qs, 'C'), ['C']);
  assert.equal(normalizeFidelityAnswer(q.qs, ['A', 'B']), null);
  assert.equal(normalizeFidelityAnswer(q.qs, ['D']), null);
  assert.deepEqual(normalizeFidelityAnswer(q.qm, '["Z","X"]'), ['X', 'Z']);
  assert.equal(normalizeFidelityAnswer(q.qr, '7'), 7);
  assert.equal(normalizeFidelityAnswer(q.qr, 11), null);
  assert.deepEqual(normalizeFidelityAnswer(q.qq, { value: [3, -2, 0] }), [3, -2, 0]);
  assert.equal(normalizeFidelityAnswer(q.qq, [1, 2]), null);
  assert.equal(normalizeFidelityAnswer(q.qq, [1.5, 0, 0]), null);
  assert.equal(normalizeFidelityAnswer(q.qf, { text: '  Slow down.  ' }), 'Slow down.');
  assert.equal(normalizeFidelityQuestion({ id: 'x', type: 'multichoice', options: ['Only'] }), null);
  for (const type of [undefined, 'text', 'Freeform']) assert.equal(normalizeFidelityQuestion({ id: 'x', type }).type, 'freeform');
  assert.equal(normalizeFidelityQuestion({ id: 'x', questionType: 'Binary' }).type, 'binary');
});

// The fixture is also exercised by the browser, agent transport, MCP server and benchmark.
for (const { name, scale, input, expected } of ratingConformance) {
  test(`fidelity rating conformance: ${name}`, () => {
    assert.equal(normalizeFidelityAnswer(normalizeFidelityQuestion({ id: 'q-rating', type: 'rating', scale }), input), expected);
  });
}

test('allocations over the voice-credit budget are not answers', () => {
  const small = normalizeFidelityQuestion({ id: 'q4', type: 'quadratic', options: ['P', 'Q'], voiceCredits: 4 });
  assert.deepEqual(normalizeFidelityAnswer(small, [2, 0]), [2, 0]);
  assert.equal(normalizeFidelityAnswer(small, [2, 1]), null, '5 credits against a budget of 4');
  assert.equal(normalizeFidelityAnswer(q.qq, [10, 0, 0]), null, '100 credits against a budget of 99');
  assert.deepEqual(normalizeFidelityAnswer(q.qq, '["9","-3","0"]'), [9, -3, 0]);
});

test('similarity gives graded credit by question type', () => {
  assert.equal(answerSimilarity(q.qb1, 'Agree', 'Agree'), 1);
  assert.equal(answerSimilarity(q.qb1, 'Agree', 'Unsure'), 0);
  assert.equal(answerSimilarity(q.qs, ['A'], ['B']), 0);
  assert.equal(answerSimilarity(q.qm, ['X', 'Y'], ['Y', 'Z']), 1 / 3);
  assert.equal(answerSimilarity(q.qr, 7, 9), 0.8);
  assert.equal(answerSimilarity(q.qq, [3, 1, 0], [3, 1, 0]), 1);
  assert.equal(answerSimilarity(q.qq, [3, 0, 0], [-3, 0, 0]), 0);
  assert.equal(answerSimilarity(q.qq, [3, 0, 0], [0, 3, 0]), 0.5);
  assert.equal(answerSimilarity(q.qq, [0, 0, 0], [0, 0, 0]), 1);
  assert.equal(answerSimilarity(q.qq, [0, 0, 0], [2, 0, 0]), 0.5);
  assert.equal(answerSimilarity(q.qf, 'a', 'a'), null);
  assert.equal(answerSimilarity(q.qb1, null, 'Agree'), null);
});

test('quadratic intensity compares how strongly people vote, whatever on, beside the direction', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} against ${expected}`);
  const root99 = Math.sqrt(99);
  // Same direction, 2 votes against 9: the direction is right, the strength far off.
  assert.equal(answerSimilarity(q.qq, [2, 0, 0], [9, 0, 0]), 1);
  near(quadraticIntensitySimilarity(q.qq, [2, 0, 0], [9, 0, 0]), 1 - 7 / root99);
  // Nothing against 3 and -2 (13 credits): unrelated direction, strength √13 apart.
  assert.equal(answerSimilarity(q.qq, [0, 0, 0], [3, -2, 0]), 0.5);
  near(quadraticIntensitySimilarity(q.qq, [0, 0, 0], [3, -2, 0]), 1 - Math.sqrt(13) / root99);
  // Opposite, equally strong: the direction is wrong, the strength right.
  assert.equal(answerSimilarity(q.qq, [3, 0, 0], [-3, 0, 0]), 0);
  assert.equal(quadraticIntensitySimilarity(q.qq, [3, 0, 0], [-3, 0, 0]), 1);
  // Spread or stacked, the same credits are the same strength: 5,5 (50) and 7,1 (50).
  assert.equal(quadraticIntensitySimilarity(q.qq, [5, 5, 0], [7, 1, 0]), 1);
  // The whole budget against nothing is 0; both empty is 1.
  const small = normalizeFidelityQuestion({ id: 'q4', type: 'quadratic', options: ['P', 'Q'], voiceCredits: 4 });
  assert.equal(quadraticIntensitySimilarity(small, [2, 0], [0, 0]), 0);
  assert.equal(quadraticIntensitySimilarity(q.qq, [0, 0, 0], [0, 0, 0]), 1);
  assert.equal(quadraticIntensitySimilarity(q.qr, 3, 4), null);
  assert.equal(quadraticIntensitySimilarity(q.qq, null, [1, 0, 0]), null);
});

test('quadratic intensity is reported per person and overall, with a lift over typical strength', () => {
  // Four people; their AI gets each one's strength right but not always the direction.
  const ids = [1, 2, 3, 4].map((index) => `0x${String(index).padStart(40, '0')}`);
  const actual = [[9, 0, 0], [0, 1, 0], [0, 0, 5], [3, 0, 0]];
  const prediction = [[-9, 0, 0], [1, 0, 0], [0, 5, 0], [3, 0, 0]];
  const pairs = ids.flatMap((participantId, index) => [
    { participantId, questionId: 'qq', condition: 'blind', origin: 'external_prefill', platform: 'claude', modelId: 'test', prediction: prediction[index], actual: actual[index], confidence: null, at: 1 },
    { participantId, questionId: 'qr', condition: 'blind', origin: 'external_prefill', platform: 'claude', modelId: 'test', prediction: 5, actual: 5, confidence: null, at: 1 },
  ]);
  const answers = ids.flatMap((participantId, index) => [
    { participantId, questionId: 'qq', value: actual[index], at: 1 },
    { participantId, questionId: 'qr', value: 5, at: 1 },
  ]);
  const report = scoreAgentFidelity({ questions, pairs, answers, options: fast });
  assert.equal(report.quadraticIntensity.value, 1);
  assert.equal(report.quadraticIntensity.participants, 4);
  assert.deepEqual(report.participants.map((person) => person.quadraticIntensity), [1, 1, 1, 1]);
  // The Mirror Score is unchanged: the direction is still scored on its own.
  const before = (index) => answerSimilarity(q.qq, prediction[index], actual[index]);
  assert.ok(Math.abs(report.mirrorScore.overall.value - [0, 1, 2, 3].reduce((sum, index) => sum + (before(index) + 1) / 2, 0) / 4) < 1e-12);
  // The baseline guesses the median strength of everyone else: for the first person (9), others are 1, 5 and 3.
  const root99 = Math.sqrt(99);
  const strengths = [9, 1, 5, 3];
  const baselineOf = (index) => {
    const rest = strengths.filter((_value, other) => other !== index).sort((a, b) => a - b);
    return 1 - Math.abs(rest[1] - strengths[index]) / root99;
  };
  const expected = [0, 1, 2, 3].reduce((sum, index) => sum + baselineOf(index), 0) / 4;
  const { agent, baseline, lift } = report.baselines.quadraticIntensity;
  assert.equal(agent.value, 1);
  assert.ok(Math.abs(baseline.value - expected) < 1e-12);
  assert.ok(Math.abs(lift.value - (1 - expected)) < 1e-12);
  // Results doesn't show it: it is for measuring the AI, in this report.
  assert.equal('quadraticIntensity' in scoreFidelityOverview({ questions, pairs, options: fast }), false);
  // The baseline counts everyone's answers, drafts or not, and isn't pulled by one outlier: three others spent
  // everything and one nothing, so for a fifth person who also spent everything the median guesses right.
  const full = [7, 7, 1];
  const extra = [5, 6, 7, 8].map((index) => `0x${String(index).padStart(40, '0')}`);
  const skewed = scoreAgentFidelity({
    questions,
    pairs: [{ ...pairs[0], participantId: extra[0], prediction: full, actual: full }],
    answers: [
      { participantId: extra[0], questionId: 'qq', value: full, at: 1 },
      ...extra.slice(1).map((participantId) => ({ participantId, questionId: 'qq', value: full, at: 1 })),
      { participantId: ids[0], questionId: 'qq', value: [0, 0, 0], at: 1 },
    ],
    options: { ...fast, minParticipants: 1 },
  });
  assert.equal(skewed.baselines.quadraticIntensity.baseline.value, 1, 'the mean, 7.46 of 9.95, would score 0.75');
  assert.equal(skewed.baselines.quadraticIntensity.lift.value, 0);
  // With no quadratic predictions there is nothing to report.
  const none = scoreAgentFidelity({ questions, pairs: pairs.filter((pair) => pair.questionId === 'qr'), answers, options: fast });
  assert.equal(none.quadraticIntensity.value, null);
  assert.equal(none.quadraticIntensity.participants, 0);
});

test('quadratic votes are compared option by option, sizes included', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} against ${expected}`);
  // 99 credits over three options buy at most 17 votes (6, 6 and 5: 97 credits), so two answers differ by at most 34.
  const votes = (a, b) => quadraticVoteAgreement(q.qq, a, b);
  assert.deepEqual(votes([6, 6, 5], [-6, -6, -5]), { difference: 34 / 3, match: 0 });
  assert.deepEqual(votes([2, 0, 1], [2, 0, 1]), { difference: 0, match: 1 });
  // 2 votes against 9: 7 apart. Opposite but equally strong, 3 against -3: 6 apart, where strength scores 1.
  near(votes([2, 0, 0], [9, 0, 0]).difference, 7 / 3);
  near(votes([2, 0, 0], [9, 0, 0]).match, 1 - 7 / 34);
  near(votes([3, 0, 0], [-3, 0, 0]).match, 1 - 6 / 34);
  // The same credits spread or stacked, 5,5 against 7,1: the same strength, 6 votes apart.
  near(votes([5, 5, 0], [7, 1, 0]).match, 1 - 6 / 34);
  // 99 credits over two options buy 14 votes (7 and 7); 4 credits buy 2 (1 and 1, or 2 on one).
  const two = normalizeFidelityQuestion({ id: 'q2', type: 'quadratic', options: ['P', 'Q'], voiceCredits: 99 });
  assert.equal(quadraticVoteAgreement(two, [7, 7], [-7, -7]).match, 0);
  near(quadraticVoteAgreement(two, [7, 0], [0, 0]).match, 1 - 7 / 28);
  const small = normalizeFidelityQuestion({ id: 'q4', type: 'quadratic', options: ['P', 'Q'], voiceCredits: 4 });
  assert.equal(quadraticVoteAgreement(small, [2, 0], [-2, 0]).match, 0);
  assert.equal(quadraticVoteAgreement(small, [2, 0], [0, 0]).match, 0.5);
  assert.equal(quadraticVoteAgreement(small, [1, -1], [-1, 1]).match, 0);
  assert.equal(quadraticVoteAgreement(q.qr, 3, 4), null);
  assert.equal(quadraticVoteAgreement(q.qq, null, [1, 0, 0]), null);
});

test('quadratic votes are reported per person, against the group mean, and as totals per option', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} against ${expected}`);
  const ids = [1, 2, 3, 4, 5, 6].map((index) => `0x${String(index).padStart(40, '0')}`);
  const actual = [[3, 0, 0], [0, 3, 0], [0, 0, 3]];
  const prediction = [[3, 0, 0], [0, 2, 0], [1, 0, 2]];
  const pairs = actual.map((votes, index) => ({
    participantId: ids[index], questionId: 'qq', condition: 'blind', origin: 'external_prefill', platform: 'claude', modelId: 'test',
    prediction: prediction[index], actual: votes, confidence: null, at: 1,
  }));
  const answerOf = (participantId, value) => ({ participantId, questionId: 'qq', value, at: 1 });
  const answers = actual.map((votes, index) => answerOf(ids[index], votes));
  const report = scoreAgentFidelity({ questions, pairs, answers, options: fast });
  // 0, 1 and 2 votes apart over three options; the most is 34.
  assert.deepEqual(report.participants.map((person) => person.quadraticVoteDifference), [0, 1 / 3, 2 / 3]);
  assert.deepEqual(report.participants.map((person) => person.quadraticVoteMatch), [1, 1 - 1 / 34, 1 - 2 / 34]);
  near(report.quadraticVotes.difference.value, 1 / 3);
  near(report.quadraticVotes.match.value, 1 - 1 / 34);
  assert.equal(report.quadraticVotes.match.participants, 3);
  // Everyone else's mean votes, for the first person 0, 1.5 and 1.5 against 3, 0 and 0: 6 apart. Each person alike.
  const { agent, baseline, lift } = report.baselines.quadraticVotes;
  near(agent.value, 1 - 1 / 34);
  near(baseline.value, 1 - 6 / 34);
  near(lift.value, 5 / 34);
  // The Mirror Score is unchanged.
  const direction = mean3((index) => answerSimilarity(q.qq, prediction[index], actual[index]));
  near(report.mirrorScore.overall.value, direction);
  // Totals per option, as Results charts them: drafted 4, 2, 2 against 3, 3, 3.
  assert.deepEqual(report.quadraticTotals, [
    {
      questionId: 'qq',
      participants: 3,
      options: [
        { option: 'P', drafted: 4, actual: 3, difference: 1 },
        { option: 'Q', drafted: 2, actual: 3, difference: -1 },
        { option: 'R', drafted: 2, actual: 3, difference: -1 },
      ],
    },
  ]);
  // A hidden draft is scored against the answer before it was shown, but the totals use the final answer, as Results
  // does: the third person moved a vote from R to Q after seeing the draft.
  const changed = scoreAgentFidelity({
    questions,
    pairs,
    answers: [...answers.slice(0, 2), answerOf(ids[2], [0, 1, 2])],
    options: fast,
  });
  assert.deepEqual(changed.quadraticTotals[0].options.map((option) => option.actual), [3, 4, 2]);
  assert.deepEqual(changed.participants.map((person) => person.quadraticVoteMatch), [1, 1 - 1 / 34, 1 - 2 / 34]);
  // One person answering without a draft would show in the Results totals minus these: withheld. Three are safe.
  const withOne = scoreAgentFidelity({ questions, pairs, answers: [...answers, answerOf(ids[3], [9, 0, 0])], options: fast });
  assert.deepEqual(withOne.quadraticTotals, [{ questionId: 'qq', participants: 3, suppressed: true }]);
  // Also when the report leaves that person out.
  const excluded = { ...fast, excludeParticipants: [ids[3]] };
  const withExcluded = scoreAgentFidelity({ questions, pairs, answers: [...answers, answerOf(ids[3], [9, 0, 0])], options: excluded });
  assert.equal(withExcluded.quadraticTotals[0].suppressed, true);
  const withThree = scoreAgentFidelity({
    questions,
    pairs,
    answers: [...answers, ...ids.slice(3).map((participantId) => answerOf(participantId, [9, 0, 0]))],
    options: fast,
  });
  assert.deepEqual(withThree.quadraticTotals[0].options[0], { option: 'P', drafted: 4, actual: 3, difference: 1 });
  // Fewer drafters than the minimum: withheld. Session Wrapped's predictions aren't in the Results chart.
  const fewer = scoreAgentFidelity({ questions, pairs, answers, options: { ...fast, minParticipants: 4 } });
  assert.deepEqual(fewer.quadraticTotals, [{ questionId: 'qq', participants: 3, suppressed: true }]);
  const wrapped = scoreAgentFidelity({
    questions,
    pairs: [...pairs, { ...pairs[0], participantId: 'wrapped:someone', origin: 'wrapped_agent', condition: 'separate' }],
    answers,
    options: fast,
  });
  assert.equal(wrapped.quadraticTotals[0].participants, 3);
  // No quadratic drafts, no totals.
  assert.deepEqual(scoreAgentFidelity({ questions, pairs: [], answers, options: fast }).quadraticTotals, []);
});
const mean3 = (valueOf) => [0, 1, 2].reduce((sum, index) => sum + valueOf(index), 0) / 3;

test('draft origin falls back on the self-reported source', () => {
  assert.equal(inferDraftOrigin({ source: { platform: 'claude', modelId: 'x' } }), 'external_prefill');
  assert.equal(inferDraftOrigin({ source: { platform: 'other', modelId: 'direct-user-context' } }), 'typed_context');
  assert.equal(inferDraftOrigin({ source: { platform: 'other', modelId: DEFAULT_AI_MODEL } }), 'voice_interview');
  // In-app interviews draft with the thinking model; records before 0.9.0 name gpt-5.6-terra.
  assert.equal(inferDraftOrigin({ source: { platform: 'other', modelId: DEFAULT_AI_MODELS.thinking } }), 'voice_interview');
  assert.equal(inferDraftOrigin({ source: { platform: 'other', modelId: 'gpt-5.6-terra' } }), 'voice_interview');
  assert.equal(inferDraftOrigin({ source: { platform: 'other', modelId: 'gemini-3-pro' } }), 'unknown');
  assert.equal(inferDraftOrigin({ draftOrigin: 'external_prefill', source: {} }), 'external_prefill');
  assert.equal(inferDraftOrigin({}), 'unknown');
});

const entry = (questionID, answer, provenance, extra = {}) => ({
  questionID,
  answer: { value: answer, encrypted: false },
  importance: 6,
  conviction: 6,
  ...(provenance ? { interviewProvenance: provenance } : {}),
  ...extra,
});
const predicted = (answer, confidence, extra = {}) => ({
  version: 1,
  source: { platform: 'claude', modelId: 'claude-test', verification: 'self_reported' },
  originalPrediction: { answer, confidence, importance: 4, conviction: 5, evidence: 'basis' },
  ...extra,
});

test('session records yield final answers and prediction pairs', () => {
  const rows = [
    {
      responder: { address: '0xAAA0000000000000000000000000000000000001' },
      response: JSON.stringify({
        timestamp: 1000,
        responses: [
          entry('QB1', 'Agree', predicted('Agree', 0.8), { recruitment: { source: 'rxc' } }),
          entry('qr', 6, predicted(9, 60), { recruitment: { source: 'rxc' } }),
          entry('qf', 'Freeform text', predicted('Draft text', 0.5)),
          entry('unknown', 'Agree'),
        ],
      }),
    },
    {
      responder: '0xaaa0000000000000000000000000000000000001',
      response: { timestamp: 2000, responses: [entry('qb1', 'Disagree', predicted('Agree', 0.8))] },
    },
    {
      responder: '0xBBB0000000000000000000000000000000000002',
      response: {
        responses: [
          entry('qb2', 'Agree', predicted('Agree', 0.9, { predictionCondition: 'blind', blindAnswer: 'Disagree' })),
          entry('qb3', 'Agree', null, { participant: { kind: 'agent', verification: 'self_reported' } }),
          { questionID: 'qb4', answer: { value: 'secret', encrypted: true } },
        ],
      },
    },
  ];
  const { answers, pairs, skipped } = collectSessionFidelityData({ questions, payloads: rows });
  const first = pairs.find((pair) => pair.questionId === 'qb1');
  assert.equal(first.actual, 'Disagree', 'the later submission wins');
  assert.equal(first.origin, 'external_prefill');
  assert.equal(first.confidence, 0.8);
  assert.equal(pairs.find((pair) => pair.questionId === 'qr').confidence, 0.6, '0-100 confidences are rescaled');
  const blind = pairs.find((pair) => pair.questionId === 'qb2');
  assert.equal(blind.condition, 'blind');
  assert.equal(blind.actual, 'Disagree', 'the answer given before the reveal is scored');
  assert.equal(answers.find((answer) => answer.questionId === 'qb3').isAgent, true);
  assert.equal(answers.find((answer) => answer.questionId === 'qr').source, 'rxc');
  assert.deepEqual(skipped, { unknownQuestion: 1, noParticipant: 0, unreadableAnswer: 1, unreadablePrediction: 0, freeformWithoutText: 0 });
});

test('one account counts once, whoever its payloads claim to be, and platforms are read like the app reads them', () => {
  // The Worker attests the row's responder; the payload's claims are not trusted.
  const account = '0xaaa0000000000000000000000000000000000001';
  const platforms = ['ChatGPT', '__proto__', '', 'gemini', 'claude'];
  const rows = ['qb1', 'qb2', 'qb3', 'qb4', 'qs'].map((questionId, index) => ({
    responder: account,
    questionId,
    response: {
      ...entry(questionId, questionId === 'qs' ? ['A'] : 'Agree', {
        ...predicted(questionId === 'qs' ? ['A'] : 'Agree', 0.8),
        source: { platform: platforms[index], modelId: 'm' },
      }),
      responder: `0xbbb${String(index).padStart(37, '0')}`,
    },
  }));
  const { pairs } = collectSessionFidelityData({ questions, payloads: rows });
  assert.deepEqual([...new Set(pairs.map((pair) => pair.participantId))], [account]);
  assert.deepEqual(
    pairs.map((pair) => pair.platform),
    ['chatgpt', 'other', 'unknown', 'other', 'claude'],
  );
  // Raw payloads without a row still name their responder.
  const raw = collectSessionFidelityData({ questions, payloads: [{ ...rows[0].response }] });
  assert.equal(raw.pairs[0].participantId, rows[0].response.responder);
});

test('confidences are labelled by what the prompt asked them to mean', () => {
  const rows = [
    {
      responder: '0xccc0000000000000000000000000000000000003',
      response: {
        responses: [
          entry('qb1', 'Agree', predicted('Agree', 0.8, { promptVersion: 'ce-interview-brief-v6' })),
          entry('qb2', 'Agree', predicted('Agree', 0.8, { promptVersion: 'ce-interview-brief-v5' })),
          entry('qb3', 'Agree', predicted('Agree', 0.8)),
          // Version 2 records state the meaning even without the AI provenance choice.
          entry('qb4', 'Agree', predicted('Agree', 0.8, { confidenceMeaning: 'keep' })),
        ],
      },
    },
  ];
  const { pairs } = collectSessionFidelityData({ questions, payloads: rows });
  const meanings = Object.fromEntries(pairs.map((pair) => [pair.questionId, pair.confidenceMeaning]));
  assert.deepEqual(meanings, { qb1: 'keep', qb2: 'support', qb3: 'unknown', qb4: 'keep' });
  const [wrapped] = collectWrappedFidelityPairs({
    questions,
    rows: [{ principal_id: 'p1', statement_id: 'qb1', agent_prediction: { value: 'Agree' }, agent_confidence: 70, human_current_answer: { value: 'Agree' } }],
  });
  // The Wrapped rubric grades evidence (90-95 direct, 70-89 supported inference), not a chance of keeping.
  assert.equal(wrapped.confidenceMeaning, 'support');
});

test('Session Wrapped export rows become separate-condition pairs', () => {
  const pairs = collectWrappedFidelityPairs({
    questions,
    rows: [
      { principal_id: 'p1', statement_id: 'qb1', agent_prediction: { value: 'Agree' }, agent_confidence: 70, human_current_answer: { value: 'Agree' }, review_status: '' },
      { principal_id: 'p1', statement_id: 'qb2', agent_prediction: { value: 'Agree' }, agent_confidence: 40, prior_human_answer: { value: 'Unsure' } },
      { principal_id: 'p2', statement_id: 'qb1', agent_prediction: { value: 'Agree' }, agent_confidence: 90, human_current_answer: { value: 'Agree' }, review_status: 'human_confirm' },
      { principal_id: 'p3', statement_id: 'qb1', agent_prediction: { value: 'Agree' }, agent_confidence: 90 },
    ],
  });
  assert.equal(pairs.length, 3);
  assert.equal(pairs[0].condition, 'separate');
  assert.equal(pairs[0].confidence, 0.7);
  assert.equal(pairs[1].actual, 'Unsure');
  assert.equal(pairs[2].condition, 'shown');
});

// Ten people, four statements. Six hold the common view (Agree) and four the
// unusual one (Disagree), so guessing the majority is right for six people.
const people = Array.from({ length: 10 }, (_, index) => ({
  id: `0x${String(index).padStart(40, '0')}`,
  view: index < 6 ? 'Agree' : 'Disagree',
  group: index < 6 ? 'common' : 'unusual',
}));
const statements = ['qb1', 'qb2', 'qb3', 'qb4'];
const answersFor = () =>
  people.flatMap((person) => statements.map((questionId) => ({ participantId: person.id, questionId, value: person.view, at: 1 })));
const pairsFor = (predict, extra = () => ({})) =>
  people.flatMap((person) =>
    statements.map((questionId) => ({
      participantId: person.id,
      questionId,
      condition: 'shown',
      origin: 'external_prefill',
      platform: 'claude',
      modelId: 'test',
      prediction: predict(person, questionId),
      actual: person.view,
      confidence: 0.9,
      at: 1,
      ...extra(person, questionId),
    })),
  );

// Sums taken in another order differ in the last bits, which is not a result.
const rounded = (value) => JSON.parse(JSON.stringify(value), (_key, entry) => (
  typeof entry === 'number' ? Math.round(entry * 1e9) / 1e9 : entry
));
const inBothOrders = (records, options = fast) => {
  const score = (order) => rounded(scoreAgentFidelity({
    questions,
    pairs: order(records.pairs),
    answers: order(records.answers),
    options,
  }).unusualViews.terciles);
  const forward = score((list) => list);
  assert.deepEqual(score((list) => [...list].reverse()), forward, 'record order must not change the groups');
  return forward;
};
const recordsFrom = (views, predict = (_person, _questionId, actual) => actual) => {
  const records = views.map((view, index) => ({ id: `0x${String(index).padStart(40, '0')}`, view, index }));
  const shape = (person, questionId) => ({ participantId: person.id, questionId, at: 1 });
  const actualOf = (person, questionId) => person.view[questionId] ?? 'Agree';
  return {
    answers: records.flatMap((person) => statements.map((questionId) => ({
      ...shape(person, questionId), value: actualOf(person, questionId),
    }))),
    pairs: records.flatMap((person) => statements.map((questionId) => ({
      ...shape(person, questionId),
      condition: 'shown',
      origin: 'external_prefill',
      platform: 'claude',
      modelId: 'test',
      prediction: predict(person, questionId, actualOf(person, questionId)),
      actual: actualOf(person, questionId),
      confidence: 0.9,
    }))),
  };
};

test('everyone equally typical gets no unusual or typical group, in any record order', () => {
  // All answer alike, and the agent is right for five of the fifteen.
  const records = recordsFrom(
    Array.from({ length: 15 }, () => ({})),
    (person, _questionId, actual) => (person.index < 5 ? actual : 'Disagree'),
  );
  const groups = inBothOrders(records);
  assert.ok(groups.every((group) => group.suppressed === true), JSON.stringify(groups));
  assert.ok(groups.every((group) => !('agent' in group)));
});

test('a tie at a third stays in one group, in any record order', () => {
  const groups = inBothOrders(recordsFrom([
    ...Array.from({ length: 7 }, () => ({})),
    ...Array.from({ length: 3 }, () => ({ qb1: 'Disagree' })),
    ...Array.from({ length: 5 }, () => ({ qb2: 'Disagree' })),
  ]), { ...fast, minParticipants: 5 });
  assert.deepEqual(groups.map((group) => [group.tercile, group.participants]), [
    ['most unusual', 3],
    ['middle', 5],
    ['most typical', 7],
  ]);
  assert.equal(groups[0].suppressed, true, 'three people are too few to report');
  assert.equal(groups[1].suppressed, undefined);
});

test('two camps compare with no one in the middle, in any record order', () => {
  const groups = inBothOrders(recordsFrom([
    ...Array.from({ length: 6 }, () => ({})),
    ...Array.from({ length: 4 }, () => Object.fromEntries(statements.map((questionId) => [questionId, 'Disagree']))),
  ]));
  assert.deepEqual(groups.map((group) => [group.tercile, group.participants]), [
    ['most unusual', 4],
    ['middle', 0],
    ['most typical', 6],
  ]);
  assert.equal(groups[1].suppressed, true);
  assert.equal(groups[0].suppressed, undefined);
  assert.equal(groups[2].suppressed, undefined);
});

test('without ties the groups are the usual thirds', () => {
  const ratings = [0, 1, 2, 3, 5, 8, 10];
  const ids = ratings.map((_rating, index) => `0x${String(index).padStart(40, '0')}`);
  const answers = ratings.map((value, index) => ({ participantId: ids[index], questionId: 'qr', value, at: 1 }));
  const pairs = ratings.map((value, index) => ({
    participantId: ids[index], questionId: 'qr', condition: 'shown', origin: 'external_prefill', platform: 'claude',
    modelId: 'test', prediction: value, actual: value, confidence: 0.9, at: 1,
  }));
  const groups = inBothOrders({ answers, pairs }, { ...fast, minParticipants: 1 });
  assert.deepEqual(groups.map((group) => group.participants), [2, 3, 2]);
  assert.ok(groups.every((group) => group.suppressed === undefined));
});

test('an agent that knows each person beats the majority guess, most for unusual people', () => {
  const report = scoreAgentFidelity({ questions, pairs: pairsFor((person) => person.view), answers: answersFor(), options: fast });
  assert.equal(report.mirrorScore.overall.value, 1);
  assert.equal(report.correctionRate.value, 0);
  assert.equal(report.baselines.population.baseline.value, 0.6);
  assert.ok(Math.abs(report.baselines.population.lift.value - 0.4) < 1e-12);
  const [unusual, , typical] = report.unusualViews.terciles;
  assert.ok(unusual.lift > typical.lift);
  assert.equal(report.coverage.participants, 10);
  assert.equal(report.participants[0].id, 'p001');
  assert.ok(!JSON.stringify(report).includes(people[0].id), 'addresses stay out of the report');
});

test('the AI and baseline columns score the same predictions as lift', () => {
  // Each person also answered a question no one else did: it has no baseline,
  // so the AI's misses there must not lower the AI column beside the baseline.
  const own = people.map((_person, index) => ({ id: `own${index}`, type: 'binary', prompt: `Own ${index}` }));
  const answers = [
    ...answersFor(),
    ...people.map((person, index) => ({ participantId: person.id, questionId: own[index].id, value: person.view, at: 1 })),
  ];
  const misses = people.map((person, index) => ({
    ...pairsFor((each) => each.view).find((pair) => pair.participantId === person.id),
    questionId: own[index].id,
    prediction: person.view === 'Agree' ? 'Disagree' : 'Agree',
  }));
  const report = scoreAgentFidelity({
    questions: [...questions, ...own],
    pairs: [...pairsFor((person) => person.view), ...misses],
    answers,
    options: fast,
  });
  assert.ok(Math.abs(report.mirrorScore.overall.value - 0.8) < 1e-12, 'the overall score still counts every prediction');
  const { population } = report.baselines;
  assert.equal(population.agent.value, 1);
  assert.equal(population.baseline.value, 0.6);
  assert.ok(Math.abs(population.agent.value - population.baseline.value - population.lift.value) < 1e-12);
  const reported = report.unusualViews.terciles.filter((tercile) => !tercile.suppressed);
  assert.ok(reported.length >= 2);
  for (const tercile of reported) assert.ok(Math.abs(tercile.agent - tercile.baseline - tercile.lift) < 1e-12, tercile.tercile);
});

test("kappa corrects agreement for chance, and rating error is a share of the scale", () => {
  // Knowing each person: every prediction right, well beyond the 0.52 that the
  // 60/40 answer split gives by chance.
  const knows = scoreAgentFidelity({ questions, pairs: pairsFor((person) => person.view), answers: answersFor(), options: fast });
  assert.equal(knows.agreement.choiceKappa.value, 1);
  // Always "Agree": right for 60% of people, which is exactly what chance gives.
  const stereotype = scoreAgentFidelity({ questions, pairs: pairsFor(() => 'Agree'), answers: answersFor(), options: fast });
  assert.ok(Math.abs(stereotype.agreement.choiceKappa.value) < 1e-12);
  assert.equal(stereotype.agreement.choiceKappa.participants, 10);
  assert.ok(stereotype.agreement.choiceKappa.interval);
  // Rating predictions 7 against answers 9 on a 0–10 scale.
  const rated = pairsFor(() => 'Agree').map((pair) => ({ ...pair, questionId: 'qr', prediction: 7, actual: 9 }));
  const ratings = scoreAgentFidelity({ questions, pairs: rated, answers: answersFor(), options: fast });
  assert.ok(Math.abs(ratings.agreement.ratingError.value - 0.2) < 1e-12);
  assert.equal(ratings.agreement.choiceKappa.suppressed, true, 'no choice predictions');
  const few = scoreAgentFidelity({ questions, pairs: pairsFor(() => 'Agree').slice(0, 16), answers: answersFor(), options: { minParticipants: 5 } });
  assert.equal(few.agreement.choiceKappa.suppressed, true);
  // Knowing each question's majority isn't knowing the person. Nine of ten agree
  // with one statement and disagree with the other, so chance is 0.9 within each
  // question; pooling both questions' answers (half and half) would give 0.8.
  const split = (person, questionId) => (people.indexOf(person) < 9) === (questionId === 'qb1') ? 'Agree' : 'Disagree';
  const majority = pairsFor(
    (person, questionId) => (questionId === 'qb1' ? 'Agree' : 'Disagree'),
    (person, questionId) => ({ actual: split(person, questionId) }),
  ).filter((pair) => pair.questionId === 'qb1' || pair.questionId === 'qb2');
  const byQuestion = scoreAgentFidelity({ questions, pairs: majority, answers: answersFor(), options: fast });
  assert.ok(Math.abs(byQuestion.mirrorScore.overall.value - 0.9) < 1e-12);
  assert.ok(Math.abs(byQuestion.agreement.choiceKappa.value) < 1e-12);
});

test('an agent that only knows the stereotype gains nothing over the majority guess', () => {
  const report = scoreAgentFidelity({ questions, pairs: pairsFor(() => 'Agree'), answers: answersFor(), options: fast });
  assert.ok(Math.abs(report.mirrorScore.overall.value - 0.6) < 1e-12);
  assert.ok(Math.abs(report.baselines.population.lift.value) < 1e-12);
  assert.ok(report.unusualViews.correlation.agent.value > 0, 'it is right only for typical people');
  const calibration = report.calibration.shown;
  assert.equal(calibration.predictions, 40);
  assert.ok(Math.abs(calibration.expectedCalibrationError - 0.3) < 1e-12);
  assert.ok(Math.abs(calibration.brier - 0.33) < 1e-12);
  assert.ok(report.synthesis.majorityPull.value > 0, 'drafts agree with the majority more often than people do');
});

test('calibration uses only confidences that mean the chance of keeping the answer', () => {
  // Prompts before v6 asked for strength of support, which is not a probability to check.
  const pairs = pairsFor(
    () => 'Agree',
    (person, questionId) => (questionId === 'qb1' ? { confidenceMeaning: 'support' } : {}),
  );
  // Ratings are never calibrated, so they don't count either way.
  pairs.push({ ...pairs[0], questionId: 'qr', prediction: 6, actual: 7, confidenceMeaning: 'support' });
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), options: fast });
  assert.equal(report.calibration.shown.predictions, 30);
  assert.deepEqual(report.coverage.byConfidenceMeaning, { keep: 30, support: 10 });
});

test('hidden drafts measure how much showing a draft changes answers', () => {
  // When the draft is shown everyone accepts "Agree"; hidden on qb4, unusual
  // people give their own view.
  const pairs = pairsFor(
    () => 'Agree',
    (person, questionId) =>
      questionId === 'qb4' ? { condition: 'blind', actual: person.view } : { actual: 'Agree' },
  );
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), options: fast });
  assert.ok(Math.abs(report.anchoring.exactMatchShift.value - 0.4) < 1e-12);
  assert.equal(report.mirrorScore.byCondition.blind.value, 0.6);
  assert.equal(report.mirrorScore.byCondition.shown.value, 1);
});

test('hidden drafts are compared only with shown drafts from the same source', () => {
  // Voice drafts summarize what the person just said, so they would make shown
  // drafts look closer than prefill guesses are. Here they all miss instead.
  const pairs = pairsFor(
    () => 'Agree',
    (person, questionId) =>
      questionId === 'qb4'
        ? { condition: 'blind', actual: person.view }
        : questionId === 'qb1'
          ? { origin: 'voice_interview', prediction: 'Disagree', actual: 'Agree' }
          : { actual: 'Agree' },
  );
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), options: fast });
  assert.ok(Math.abs(report.anchoring.exactMatchShift.value - 0.4) < 1e-12);
});

test('group baselines, small-cell suppression, exclusions and agents', () => {
  const groups = Object.fromEntries(people.map((person) => [person.id, person.group]));
  groups[people[9].id] = ['tiny'];
  groups[people[8].id] = ['tiny'];
  const pairs = pairsFor((person) => person.view);
  pairs.push({ ...pairs[0], participantId: '0xagent', isAgent: true });
  const report = scoreAgentFidelity({
    questions,
    pairs,
    answers: answersFor(),
    groups,
    options: { ...fast, excludeParticipants: [people[0].id] },
  });
  assert.equal(report.coverage.participants, 9, 'the excluded person and the agent are left out');
  assert.equal(report.coverage.excludedAgentPredictions, 1);
  assert.equal(report.mirrorScore.byGroup.tiny, undefined, 'small groups are not listed at all');
  assert.equal(report.mirrorScore.groupsWithheld, 2);
  assert.equal(report.mirrorScore.byGroup.common.participants, 5);
  assert.ok(report.participants.every((row) => row.groups.every((group) => group === 'common')));
  assert.equal(report.baselines.group.baseline.value, 1, 'within a like-minded group the majority guess is right');
});

test('breakdowns that divide people withhold what subtracting them would reveal', () => {
  // Nine people use Claude and one ChatGPT: everyone minus Claude would be the
  // ChatGPT user's own score, so neither is shown. Groups split the same way.
  const pairs = pairsFor((person) => person.view, (person) => ({ platform: person === people[9] ? 'chatgpt' : 'claude' }));
  const groups = Object.fromEntries(people.map((person, index) => [person.id, index < 9 ? 'most' : 'one']));
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), groups, options: fast });
  assert.equal(report.mirrorScore.overall.participants, 10);
  assert.deepEqual(report.mirrorScore.byPlatform.claude, { value: null, interval: null, participants: 9, suppressed: true });
  assert.equal(report.mirrorScore.byPlatform.chatgpt.suppressed, true);
  assert.deepEqual(report.mirrorScore.byGroup, {});
  assert.equal(report.mirrorScore.groupsWithheld, 2);
  // Three ChatGPT users are enough to show both.
  const three = pairsFor((person) => person.view, (person) => ({ platform: people.indexOf(person) >= 7 ? 'chatgpt' : 'claude' }));
  const shown = scoreAgentFidelity({ questions, pairs: three, answers: answersFor(), options: fast });
  assert.equal(shown.mirrorScore.byPlatform.claude.value, 1);
  assert.equal(shown.mirrorScore.byPlatform.chatgpt.participants, 3);
  assert.equal(shown.mirrorScore.byPlatform.chatgpt.suppressed, undefined);
  // Overlapping groups: the two people in both a and b form a set of their own,
  // so one of the two is withheld (the first by name when they tie).
  const overlapping = [...Array(5).fill(['a']), ...Array(5).fill(['b']), ['a', 'b'], ['a', 'b']];
  assert.deepEqual(reportableKeys(overlapping, 3), ['b']);
  assert.deepEqual(reportableKeys([['a'], ['a']], 3), [], 'fewer than the minimum in all');
});

test('a missing or broken minimum keeps the default', () => {
  // Four ChatGPT users are fewer than the default 5, with or without an explicit undefined.
  const pairs = pairsFor((person) => person.view, (person) => ({ platform: person.group === 'common' ? 'claude' : 'chatgpt' }));
  for (const minParticipants of [undefined, null, Number.NaN, 0, 2.5]) {
    const overview = scoreFidelityOverview({ questions, pairs, options: { bootstrapSamples: 50, minParticipants } });
    assert.equal(overview.options.minParticipants, 5, `minParticipants ${minParticipants}`);
    assert.equal(overview.mirrorScore.byPlatform.chatgpt.suppressed, true);
  }
});

test('results from fewer people than the minimum are withheld everywhere', () => {
  // Only one person has a hidden draft, so nothing about hidden drafts can be
  // published without revealing that person's answers.
  const pairs = pairsFor(
    () => 'Agree',
    (person, questionId) => (questionId === 'qb4' && person === people[0] ? { condition: 'blind' } : {}),
  );
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), options: { bootstrapSamples: 50, minParticipants: 5 } });
  assert.equal(report.mirrorScore.byCondition.blind.suppressed, true);
  assert.deepEqual(report.calibration.blind, { participants: 1, suppressed: true });
  assert.equal(report.anchoring.exactMatchShift.suppressed, true);
  assert.ok(report.calibration.shown.bins.length > 0);

  // A confidence band only one person's AI used is withheld, while the rest of calibration shows.
  const banded = scoreAgentFidelity({
    questions,
    pairs: pairsFor(
      () => 'Agree',
      (person, questionId) => (questionId === 'qb1' && person === people[0] ? { confidence: 0.35 } : {}),
    ),
    answers: answersFor(),
    options: { bootstrapSamples: 50, minParticipants: 5 },
  });
  assert.deepEqual(banded.calibration.shown.bins[0], { from: 0.3, to: 0.4, predictions: 1, participants: 1, suppressed: true });
  // The other 39 drafts said "Agree" at 90%; 23 of them were kept.
  assert.equal(banded.calibration.shown.bins[1].participants, 10);
  assert.ok(Math.abs(banded.calibration.shown.bins[1].keepRate - 23 / 39) < 1e-12);

  const few = scoreAgentFidelity({ questions, pairs: pairsFor(() => 'Agree').slice(0, 16), answers: answersFor(), options: { minParticipants: 5 } });
  assert.equal(few.coverage.participants, 4);
  assert.equal(few.mirrorScore.overall.suppressed, true);
  assert.equal(few.unusualViews.suppressed, true);
  assert.equal(few.synthesis.spread.suppressed, true);
  assert.deepEqual(few.participants, []);
});

test('the latest record decides, so withdrawn consent and new encryption are honoured', () => {
  const address = '0xccc0000000000000000000000000000000000003';
  const versions = (later) => [
    { responder: address, createdAt: '2026-10-01T00:00:00Z', response: { responses: [entry('qb1', 'Agree', predicted('Agree', 0.9))] } },
    { responder: address, createdAt: '2026-10-02T00:00:00Z', response: { responses: [later] } },
  ];
  const withdrawn = collectSessionFidelityData({ questions, payloads: versions(entry('qb1', 'Disagree', null)) });
  assert.equal(withdrawn.pairs.length, 0, 'no draft comparison once consent is withdrawn');
  assert.equal(withdrawn.answers[0].value, 'Disagree');
  const encrypted = collectSessionFidelityData({
    questions,
    payloads: versions({ questionID: 'qb1', answer: { value: '0xcipher', encrypted: true } }),
  });
  assert.deepEqual([encrypted.answers.length, encrypted.pairs.length], [0, 0], 'earlier plaintext is not used');
  // Newest first in the input: the Worker's times still decide.
  const reordered = collectSessionFidelityData({ questions, payloads: versions(entry('qb1', 'Disagree', null)).reverse() });
  assert.equal(reordered.answers[0].value, 'Disagree');
});

test("a participant's own clock never decides which record is latest", () => {
  const address = '0xccc0000000000000000000000000000000000003';
  // The browser writes a payload's timeStamp, so an old record can claim any time.
  const shared = { timeStamp: '2099-01-01T00:00:00Z', responses: [entry('qb1', 'Agree', predicted('Agree', 0.9))] };
  const withdrawn = { timeStamp: '2026-10-02T00:00:00Z', responses: [entry('qb1', 'Disagree', null)] };
  const read = (payloads) => collectSessionFidelityData({ questions, payloads });
  const stored = read([
    { responder: address, createdAt: '2026-10-01T00:00:00Z', response: shared },
    { responder: address, createdAt: '2026-10-02T00:00:00Z', response: withdrawn },
  ]);
  assert.deepEqual([stored.answers[0].value, stored.pairs.length], ['Disagree', 0]);
  // On the chain, block, transaction and log index decide, whatever the input order.
  const onChain = read([
    { responder: address, blockNumber: 12, transactionIndex: 0, logIndex: 3, response: withdrawn },
    { responder: address, blockNumber: 12, transactionIndex: 0, logIndex: 1, response: shared },
  ]);
  assert.equal(onChain.answers[0].value, 'Disagree');
  // With nothing recorded, the later input decides.
  const raw = read([{ ...shared, responder: address }, { ...withdrawn, responder: address }]);
  assert.equal(raw.answers[0].value, 'Disagree');
});

test('questions-view export rows and legacy ratings are read like the app reads them', () => {
  const { answers, pairs } = collectSessionFidelityData({
    questions,
    payloads: [
      {
        responder: '0xddd0000000000000000000000000000000000004',
        questionId: 'qb1',
        timestamp: 5,
        response: {
          ...entry('qb1', 'Agree', predicted('Agree', 0.7, { originalPrediction: { answer: 'Agree', confidence: 0.7, importance: 60 } })),
          importance: 80,
        },
      },
      {
        responder: '0xddd0000000000000000000000000000000000004',
        questionId: 'qr',
        response: JSON.stringify({ ...entry('qr', 4, predicted(5, 0.5)), importance: null, conviction: 7 }),
      },
    ],
  });
  assert.equal(answers.length, 2);
  const first = pairs.find((pair) => pair.questionId === 'qb1');
  assert.deepEqual([first.importance, first.predictedImportance], [8, 6], 'legacy 0-100 ratings are rescaled');
  assert.equal(pairs.find((pair) => pair.questionId === 'qr').importance, 7, 'missing importance falls back on conviction');
});

test('Session Wrapped confidences are always percents and gold rows order by time', () => {
  const rows = [
    { principal_id: 'p1', statement_id: 'qb1', agent_prediction: { value: 'agree' }, agent_confidence: 1, prior_human_answer: { value: 'Agree' }, created_at: '2026-07-02T00:00:00Z' },
    { principal_id: 'p1', statement_id: 'qb1', agent_prediction: { value: 'disagree' }, agent_confidence: 50, prior_human_answer: { value: 'Agree' }, created_at: '2026-07-01T00:00:00Z' },
  ];
  const [pair] = collectWrappedFidelityPairs({ questions, rows });
  assert.equal(pair.prediction, 'Agree', 'the later prediction wins');
  assert.equal(pair.confidence, 0.01, 'a confidence of 1 means 1%');
});

// Spread and typicality use grouped and closed-form sums; check them against
// the direct definition on random answers of every type.
const randomAnswer = (random, question) => {
  const pick = (list) => list[Math.floor(random() * list.length)];
  switch (question.type) {
    case 'binary':
      return pick(['Agree', 'Unsure', 'Disagree']);
    case 'multichoice':
      return question.singleSelect
        ? [pick(question.options)]
        : question.options.filter((_, index) => random() < 0.5 || index === 0);
    case 'rating':
      return Math.floor(random() * 11);
    default:
      return random() < 0.2 ? [0, 0, 0] : [0, 0, 0].map(() => Math.floor(random() * 11) - 5);
  }
};
const meanPairwise = (question, values, measure) => {
  let [total, count] = [0, 0];
  values.forEach((a, i) => values.slice(i + 1).forEach((b) => {
    total += measure(question, a, b);
    count += 1;
  }));
  return total / count;
};

test('grouped spread and typicality sums match the direct definitions', () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const scoredQuestions = ['qb1', 'qs', 'qm', 'qr', 'qq'].map((id) => q[id]);
  const crowd = Array.from({ length: 23 }, (_, index) => `0x${String(index + 100).padStart(40, '0')}`);
  const pairs = crowd.flatMap((participantId) =>
    scoredQuestions.map((question) => ({
      participantId,
      questionId: question.id,
      condition: 'shown',
      origin: 'external_prefill',
      platform: 'claude',
      modelId: 'test',
      prediction: randomAnswer(random, question),
      actual: randomAnswer(random, question),
      confidence: null,
      at: 1,
    })),
  );
  const answers = pairs.map((pair) => ({ participantId: pair.participantId, questionId: pair.questionId, value: pair.actual, at: 1 }));
  const report = scoreAgentFidelity({ questions, pairs, answers, options: { bootstrapSamples: 0, minParticipants: 2 } });
  const dissimilarity = (question, a, b) => 1 - answerSimilarity(question, a, b);
  const expectedSpread =
    scoredQuestions
      .map((question) => {
        const forQuestion = pairs.filter((pair) => pair.questionId === question.id);
        return (
          meanPairwise(question, forQuestion.map((pair) => pair.prediction), dissimilarity) -
          meanPairwise(question, forQuestion.map((pair) => pair.actual), dissimilarity)
        );
      })
      .reduce((sum, value) => sum + value, 0) / scoredQuestions.length;
  assert.ok(Math.abs(report.synthesis.spread.value - expectedSpread) < 1e-9);
  const firstTypicality =
    scoredQuestions
      .map((question) => {
        const own = answers.find((answer) => answer.participantId === crowd[0] && answer.questionId === question.id).value;
        const rest = answers.filter((answer) => answer.questionId === question.id && answer.participantId !== crowd[0]);
        return rest.reduce((sum, answer) => sum + answerSimilarity(question, own, answer.value), 0) / rest.length;
      })
      .reduce((sum, value) => sum + value, 0) / scoredQuestions.length;
  assert.ok(Math.abs(report.participants[0].typicality - firstTypicality) < 1e-9);
});

test('synthesis checks find drafts that flatten strong views', () => {
  const pairs = people.map((person, index) => ({
    participantId: person.id,
    questionId: 'qr',
    condition: 'shown',
    origin: 'voice_interview',
    platform: 'other',
    modelId: DEFAULT_AI_MODEL,
    prediction: 5,
    actual: index % 2 ? 10 : 0,
    confidence: null,
    predictedImportance: 3,
    importance: 8,
    at: 1,
  }));
  const answers = pairs.map((pair) => ({ participantId: pair.participantId, questionId: 'qr', value: pair.actual, at: 1 }));
  const report = scoreAgentFidelity({ questions, pairs, answers, options: fast });
  assert.equal(report.synthesis.ratingExtremity.value, -1);
  assert.equal(report.synthesis.importance.value, -5);
  assert.ok(report.synthesis.spread.value < 0, 'drafts make people look more alike');
  assert.deepEqual(Object.keys(report.calibration), []);
  assert.equal(report.correctionRate.value, null, 'ratings are scored by similarity, not kept-or-changed');
});

test('reports are deterministic for a seed', () => {
  const input = { questions, pairs: pairsFor(() => 'Agree'), answers: answersFor(), options: fast };
  assert.deepEqual(scoreAgentFidelity(input).mirrorScore.overall, scoreAgentFidelity(input).mirrorScore.overall);
  assert.ok(scoreAgentFidelity(input).mirrorScore.overall.interval);
});

test('the Results overview matches the report and withholds the same cells', () => {
  // Common-view people use Claude and unusual-view people ChatGPT; one person has a hidden draft.
  const pairs = pairsFor(
    (person, questionId) => (questionId === 'qb2' ? 'Agree' : person.view),
    (person, questionId) => ({
      platform: person.group === 'common' ? 'claude' : 'chatgpt',
      confidence: questionId === 'qb3' ? 0.4 : 0.9,
      ...(questionId === 'qb4' && person === people[0] ? { condition: 'blind' } : {}),
    }),
  );
  const input = { questions, pairs, answers: answersFor(), options: { bootstrapSamples: 100, minParticipants: 5 } };
  const report = scoreAgentFidelity(input);
  const overview = scoreFidelityOverview(input);
  const { byGroup: _byGroup, groupsWithheld: _groupsWithheld, ...mirrorScore } = report.mirrorScore;
  assert.deepEqual(overview.mirrorScore, mirrorScore);
  assert.deepEqual(overview.correctionRate, report.correctionRate);
  assert.deepEqual(overview.calibration, report.calibration);
  assert.deepEqual(overview.coverage, report.coverage);
  assert.equal(overview.mirrorScore.byCondition.blind.suppressed, true);
  assert.equal(overview.mirrorScore.byPlatform.chatgpt.suppressed, true, 'four people are too few');
  assert.equal(overview.mirrorScore.byPlatform.claude.participants, 6);
  assert.equal(overview.mirrorScore.byPlatform.claude.suppressed, true, 'everyone minus Claude would be those four');
});

test('Results rows come from both views of the screen', () => {
  const surveyRow = { responder: people[0].id, response: { responses: [{ questionID: 'qb1', answer: 'Agree' }] } };
  const questionRow = { responder: people[0].id, questionId: 'qb1', response: { questionID: 'qb1', answer: 'Agree' } };
  assert.deepEqual(resultsResponseRows({ filteredResponses: [surveyRow], filteredQuestionResponses: { qb1: [questionRow] } }), [
    surveyRow,
    questionRow,
  ]);
  assert.deepEqual(resultsResponseRows({ filteredResponses: [], filteredQuestionResponses: {} }), []);
  assert.deepEqual(resultsResponseRows([questionRow]), [questionRow]);
  // The same answer seen in both views counts once.
  const { answers } = collectSessionFidelityData({ questions, payloads: [surveyRow, questionRow] });
  assert.equal(answers.length, 1);
});

test('a participant summary lists the most confident misses first', () => {
  const summary = summarizeParticipantFidelity({
    questions,
    pairs: [
      { questionId: 'qb1', condition: 'shown', prediction: 'Agree', actual: 'Agree', confidence: 0.9 },
      { questionId: 'qb2', condition: 'shown', prediction: 'Agree', actual: 'Disagree', confidence: 0.6 },
      { questionId: 'qb3', condition: 'blind', prediction: 'Disagree', actual: 'Agree', confidence: 0.95 },
      { questionId: 'qr', condition: 'shown', prediction: 7, actual: 8, confidence: 0.99 },
      { questionId: 'qf', condition: 'shown', prediction: 'a', actual: 'b', confidence: 0.99 },
    ],
  });
  assert.equal(summary.predictions, 4, 'freeform is not scored');
  assert.equal(summary.choicePredictions, 3);
  assert.equal(summary.choiceMatches, 1);
  assert.equal(summary.hiddenChoicePredictions, 1);
  assert.equal(summary.hiddenPredictions, 1);
  assert.equal(summary.hiddenMatches, 0);
  assert.deepEqual(summary.confidentMisses.map((miss) => miss.questionId), ['qb3', 'qb2'], 'a near-miss rating is not a miss');
  const tied = [1, 2, 3, 4].map((digit) => ({
    questionId: `qb${digit}`, condition: 'shown', prediction: 'Agree', actual: 'Disagree', confidence: 0.8,
  }));
  const missesIn = (pairs) => summarizeParticipantFidelity({ questions, pairs }).confidentMisses.map((miss) => miss.questionId);
  assert.deepEqual(missesIn(tied), ['qb1', 'qb2', 'qb3']);
  assert.deepEqual(missesIn([...tied].reverse()), ['qb1', 'qb2', 'qb3'], 'equal confidence does not depend on record order');
  assert.equal(summarizeParticipantFidelity({ questions, pairs: [] }), null);
});

test("a person's own review becomes pairs from raw drafts and answers", () => {
  const pairs = fidelityPairsFromReview({
    questions,
    reviewed: [
      { questionId: 'QB1', predicted: 'Agree', answered: 'agree', confidence: 0.9 },
      { questionId: 'qs', predicted: 'B', answered: ['B'], confidence: 0.6, condition: 'blind' },
      { questionId: 'qr', predicted: 7, answered: '7', confidence: 80 },
      { questionId: 'qb2', predicted: 'Maybe', answered: 'Agree', confidence: 0.5 },
      { questionId: 'missing', predicted: 'Agree', answered: 'Agree', confidence: 0.5 },
    ],
  });
  assert.deepEqual(pairs, [
    { questionId: 'qb1', condition: 'shown', prediction: 'Agree', actual: 'Agree', confidence: 0.9 },
    { questionId: 'qs', condition: 'blind', prediction: ['B'], actual: ['B'], confidence: 0.6 },
    { questionId: 'qr', condition: 'shown', prediction: 7, actual: 7, confidence: 0.8 },
  ]);
  const summary = summarizeParticipantFidelity({ questions, pairs });
  assert.equal(summary.choiceMatches, 2);
  assert.equal(summary.hiddenChoiceMatches, 1);
  assert.deepEqual([summary.hiddenPredictions, summary.hiddenMatches], [1, 1]);
});

test('minimal freeform predictions are counted as unscored, not unreadable', () => {
  const { pairs, skipped } = collectSessionFidelityData({
    questions,
    payloads: [{ responder: '0xeee0000000000000000000000000000000000005', response: entry('qf', 'My answer', predicted(null, 0.5)) }],
  });
  assert.equal(pairs.length, 0);
  assert.deepEqual([skipped.freeformWithoutText, skipped.unreadablePrediction], [1, 0]);
});

test('the drafting model and the context it used come from the draft itself', () => {
  const coverage = (historyChatsUsed, memoryItemsUsed = null, connectedSourcesUsed = null) => ({
    historyChatsUsed,
    memoryItemsUsed,
    connectedSourcesUsed,
  });
  const { pairs } = collectSessionFidelityData({
    questions,
    payloads: [
      {
        responder: '0xfff0000000000000000000000000000000000006',
        response: {
          responses: [
            // A voice draft's source can be the person's prefill packet; its own revision names the interview model.
            entry('qb1', 'Agree', predicted('Agree', 0.8, {
              predictionRevisions: [{ revision: 1, modelId: 'interview-model' }],
              source: { platform: 'claude', modelId: 'claude-test', researchCoverage: coverage(3) },
            })),
            entry('qb2', 'Agree', predicted('Agree', 0.8, { predictionRevisions: [{ revision: 1, modelId: 'unknown' }] })),
          ],
        },
      },
    ],
  });
  const of = (questionId) => pairs.find((pair) => pair.questionId === questionId);
  assert.deepEqual([of('qb1').modelId, of('qb1').context], ['interview-model', '1-9']);
  assert.deepEqual([of('qb2').modelId, of('qb2').context], ['claude-test', 'not reported'], 'an unknown revision falls back on the source');
  assert.equal(contextUsedBucket(null), 'not reported');
  assert.equal(contextUsedBucket(coverage(null)), 'not reported', 'counts the AI left out are not zero');
  assert.equal(contextUsedBucket(coverage(-2)), 'not reported');
  assert.equal(contextUsedBucket(coverage(0, 0, 0)), 'none');
  assert.equal(contextUsedBucket(coverage(0, null)), 'none');
  assert.equal(contextUsedBucket(coverage(9)), '1-9');
  assert.equal(contextUsedBucket(coverage(5, 5)), '10-49');
  assert.equal(contextUsedBucket(coverage(49, null, 1)), '50+');
});

test('every draft records whether its answer or comment changed, freeform ones too', () => {
  const { drafts, pairs } = collectSessionFidelityData({
    questions,
    payloads: [
      {
        responder: '0xeee0000000000000000000000000000000000005',
        response: {
          responses: [
            entry('qf', 'My answer', predicted(null, 0.5, { draftOrigin: 'voice_interview', changedFields: ['answer'] })),
            entry('qb1', 'Agree', predicted('Agree', 0.5, {
              draftOrigin: 'group_recording',
              predictionCondition: 'blind',
              predictionComparison: { changedFields: ['additionalComments'] },
            })),
            entry('qb2', 'Agree', predicted('Agree', 0.5)),
          ],
        },
      },
    ],
  });
  assert.equal(pairs.length, 2, 'the minimal freeform draft is not scored');
  const of = (questionId) => drafts.find((draft) => draft.questionId === questionId);
  assert.deepEqual(
    [of('qf').origin, of('qf').condition, of('qf').answerChanged, of('qf').commentChanged],
    ['voice_interview', 'shown', true, false],
  );
  assert.deepEqual([of('qb1').origin, of('qb1').condition, of('qb1').answerChanged, of('qb1').commentChanged], ['group_recording', 'blind', false, true]);
  assert.deepEqual([of('qb2').answerChanged, of('qb2').commentChanged], [null, null], 'records without the list say nothing');
});

test('each draft origin is scored on its own row, withheld like platforms', () => {
  // Common-view people's AIs prefill their view; unusual-view people are interviewed, and the interview gets them wrong.
  const voice = (person) => person.group === 'unusual';
  const pairs = pairsFor(
    (person) => (voice(person) ? 'Agree' : person.view),
    (person, questionId) => ({
      origin: voice(person) ? 'voice_interview' : 'external_prefill',
      ...(questionId === 'qb4' ? { condition: 'blind' } : {}),
    }),
  );
  const draftsOf = (pair) => ({ ...pair, answerChanged: pair.prediction !== pair.actual, commentChanged: false });
  const drafts = [
    ...pairs.map(draftsOf),
    // A freeform voice draft one person rewrote, an agent's change and an excluded person's change.
    { participantId: people[6].id, questionId: 'qf', origin: 'voice_interview', condition: 'shown', answerChanged: true, commentChanged: true },
    { participantId: '0xagent', questionId: 'qb1', origin: 'external_prefill', condition: 'shown', answerChanged: true, isAgent: true },
    { participantId: people[0].id.toUpperCase(), questionId: 'qf', origin: 'external_prefill', condition: 'shown', answerChanged: true },
  ];
  const options = { bootstrapSamples: 50, minParticipants: 3, excludeParticipants: [people[0].id] };
  const rows = scoreDraftOrigins({ questions, pairs, drafts, options });
  assert.deepEqual(Object.keys(rows), ['external_prefill', 'voice_interview']);
  const prefill = rows.external_prefill;
  assert.deepEqual([prefill.predictions, prefill.shownDrafts, prefill.mirrorScore.value, prefill.mirrorScore.participants], [20, 15, 1, 5]);
  assert.equal(prefill.hiddenMirrorScore.value, 1);
  assert.equal(prefill.answersChanged.value, 0, 'agents and excluded people are left out');
  const interview = rows.voice_interview;
  assert.deepEqual([interview.mirrorScore.value, interview.hiddenMirrorScore.value, interview.mirrorScore.participants], [0, 0, 4]);
  // Three of three shown choice drafts changed for each, and one person's freeform answer too.
  assert.equal(interview.answersChanged.value, 1);
  assert.ok(Math.abs(interview.commentsChanged.value - 1 / 16) < 1e-12, 'one comment in four shown drafts for one of four people');
  // With a minimum of 5 the four interviewed people are too few, and the prefill row would be the rest of them.
  const strict = scoreDraftOrigins({ questions, pairs, drafts, options: { ...options, minParticipants: 5 } });
  assert.deepEqual(strict.voice_interview.mirrorScore, { value: null, interval: null, participants: 4, suppressed: true });
  assert.equal(strict.external_prefill.mirrorScore.suppressed, true);
  assert.equal(strict.external_prefill.answersChanged.suppressed, true);
});

test('Mirror Scores break down by the drafting model and the context it used', () => {
  const pairs = pairsFor(
    (person) => (person.group === 'common' ? person.view : 'Agree'),
    (person) => (person.group === 'common' ? { modelId: 'model-a', context: '1-9' } : { modelId: 'model-b', context: undefined }),
  );
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), options: fast });
  assert.deepEqual([report.mirrorScore.byModel['model-a'].value, report.mirrorScore.byModel['model-b'].value], [1, 0]);
  assert.equal(report.mirrorScore.byContext['1-9'].participants, 6);
  assert.equal(report.mirrorScore.byContext['not reported'].value, 0, 'a draft without context is not reported');
  // Five people on one model: the other's one person could be worked out from the total.
  const lone = pairsFor((person) => person.view, (person) => ({ modelId: person === people[9] ? 'model-b' : 'model-a' }));
  const withheld = scoreAgentFidelity({ questions, pairs: lone, answers: answersFor(), options: fast });
  assert.equal(withheld.mirrorScore.byModel['model-a'].suppressed, true);
});

test('a minimum of 1 withholds nothing that has people behind it', () => {
  // One person's hidden draft and one person's 35% band, which a minimum of 5 withholds.
  const pairs = pairsFor(
    (person, questionId) => (questionId === 'qb2' ? 'Agree' : person.view),
    (person, questionId) => ({
      platform: person === people[9] ? 'chatgpt' : 'claude',
      modelId: person === people[9] ? 'model-b' : 'model-a',
      ...(person === people[0] && questionId === 'qb4' ? { condition: 'blind' } : {}),
      ...(person === people[0] && questionId === 'qb1' ? { confidence: 0.35 } : {}),
    }),
  );
  const groups = Object.fromEntries(people.map((person, index) => [person.id, index === 9 ? 'one' : 'rest']));
  const options = { bootstrapSamples: 50, minParticipants: 1 };
  const report = scoreAgentFidelity({ questions, pairs, answers: answersFor(), groups, options });
  const origins = scoreDraftOrigins({ questions, pairs, drafts: pairs.map((pair) => ({ ...pair, answerChanged: false, commentChanged: false })), options });
  const withheld = [];
  const walk = (node, at) => {
    if (!node || typeof node !== 'object') return;
    if (node.suppressed && node.participants > 0 && !node.equallyTypical) withheld.push(at);
    for (const [key, value] of Object.entries(node)) walk(value, `${at}.${key}`);
  };
  walk(report, 'report');
  walk(origins, 'origins');
  assert.deepEqual(withheld, []);
  assert.equal(report.mirrorScore.byPlatform.chatgpt.participants, 1);
  assert.equal(report.mirrorScore.byGroup.one.participants, 1);
  assert.equal(report.mirrorScore.byCondition.blind.participants, 1);
  assert.equal(report.participants.length, 10);
});

test('a model or context row is withheld when another table would let it be subtracted out', () => {
  // Claude: seven on one model, three on another; ChatGPT: six and six. Each model row alone is big enough or not,
  // but Claude's platform row minus its larger model's row would be the three people's score.
  const crowd = Array.from({ length: 22 }, (_, index) => ({
    id: `0x${String(index + 100).padStart(40, '0')}`,
    platform: index < 10 ? 'claude' : 'chatgpt',
    modelId: index < 7 ? 'sonnet' : index < 10 ? 'opus' : index < 16 ? 'gpt-a' : 'gpt-b',
  }));
  const pairs = crowd.flatMap((person) =>
    statements.map((questionId) => ({
      participantId: person.id,
      questionId,
      condition: 'shown',
      origin: 'external_prefill',
      platform: person.platform,
      modelId: person.modelId,
      prediction: person.modelId === 'opus' ? 'Disagree' : 'Agree',
      actual: 'Agree',
      confidence: 0.9,
    })),
  );
  const { mirrorScore } = scoreAgentFidelity({ questions, pairs, options: { bootstrapSamples: 50, minParticipants: 5 } });
  assert.equal(mirrorScore.byModel.opus.suppressed, true);
  assert.ok(
    mirrorScore.byPlatform.claude.suppressed || mirrorScore.byModel.sonnet.suppressed,
    'Claude minus Sonnet would be the three Opus users',
  );
  // Keys everyone shares only repeat the total, so they are shown and don't hide the rest.
  assert.equal(mirrorScore.byContext['not reported'].participants, 22);
  assert.equal(mirrorScore.byContext['not reported'].suppressed, undefined);
  // Nor can the total minus every shown row leave a few people.
  const shownKey = (person) => !mirrorScore.byPlatform[person.platform].suppressed || !mirrorScore.byModel[person.modelId].suppressed;
  const uncovered = crowd.filter((person) => !shownKey(person)).length;
  assert.ok(uncovered === 0 || uncovered >= 5, `${uncovered} people left over`);
  assert.equal(mirrorScore.byPlatform.chatgpt.value, 1);
});

test('each person counts whole under their main model, so a row everyone is in is the total', () => {
  // All six used model-a, but two had half their drafts from model-b: the total minus model-a's row would be
  // those two people's model-b score.
  const six = people.slice(0, 6);
  const pairsOf = (mixed) =>
    six.flatMap((person, index) =>
      statements.map((questionId, at) => {
        const other = mixed && index < 2 && at < 2;
        return {
          participantId: person.id,
          questionId,
          condition: 'shown',
          origin: 'external_prefill',
          platform: 'claude',
          modelId: other ? 'model-b' : 'model-a',
          prediction: other ? 'Disagree' : 'Agree',
          actual: 'Agree',
          confidence: 0.9,
        };
      }),
    );
  const options = { bootstrapSamples: 50, minParticipants: 5 };
  // Each person counts whole under the model that wrote most of their drafts; the two mixed people had two of
  // each, and the tie goes to model-a, so its row is everyone, the same as the total.
  const mixed = scoreAgentFidelity({ questions, pairs: pairsOf(true), options }).mirrorScore;
  assert.deepEqual(Object.keys(mixed.byModel), ['model-a']);
  assert.equal(mixed.byModel['model-a'].value, mixed.byPlatform.claude.value);
  const single = scoreAgentFidelity({ questions, pairs: pairsOf(false), options }).mirrorScore;
  assert.equal(single.byModel['model-a'].value, 1, 'one model for every draft is the total, so it is shown');
  assert.equal(single.byPlatform.claude.value, 1);
});

// One person per entry, four statements each; `score` is the share of drafts that match.
const crowdPairs = (crowd) =>
  crowd.flatMap((person, index) =>
    statements.map((questionId, at) => ({
      participantId: `0x${String(index + 500).padStart(40, '0')}`,
      questionId,
      condition: person.condition ?? 'shown',
      origin: person.origin ?? 'external_prefill',
      platform: person.platform ?? 'claude',
      modelId: person.modelId ?? 'model-a',
      prediction: at < (person.score ?? 1) * 4 ? 'Agree' : 'Disagree',
      actual: 'Agree',
      confidence: 0.9,
    })),
  );

test('Results withholds platforms only against the tables it shows', () => {
  // Ten people on each platform, models split seven and three inside each: the model rows would let the platform
  // rows be subtracted down to three people, but Results shows no model rows, so its platforms can be shown.
  const crowd = ['claude', 'chatgpt'].flatMap((platform) =>
    Array.from({ length: 10 }, (_, index) => ({ platform, modelId: `${platform}-${index < 7 ? 'a' : 'b'}` })),
  );
  const input = { questions, pairs: crowdPairs(crowd), options: { bootstrapSamples: 50, minParticipants: 5 } };
  const full = scoreFidelityOverview(input).mirrorScore;
  assert.equal(full.byModel['claude-b'].suppressed, true);
  const results = scoreFidelityOverview({ ...input, tables: ['byCondition', 'byPlatform'] }).mirrorScore;
  assert.equal(results.byPlatform.claude.value, 1);
  assert.equal(results.byPlatform.chatgpt.value, 1);
  assert.equal(results.byModel, undefined, 'a table not asked for is not returned');
});

test('the separate-condition row is withheld with the origin rows it would reveal', () => {
  // Four prefill people and five Session Wrapped people: the total minus the Wrapped people's 'separate' row would
  // be the four prefill people's score, which the origin row withholds.
  const crowd = [
    ...Array.from({ length: 4 }, () => ({ score: 0.5 })),
    ...Array.from({ length: 5 }, () => ({ condition: 'separate', origin: 'wrapped_agent', platform: 'wrapped', score: 1 })),
  ];
  const report = scoreAgentFidelity({ questions, pairs: crowdPairs(crowd), options: { bootstrapSamples: 50, minParticipants: 5 } });
  assert.equal(report.mirrorScore.overall.participants, 9);
  assert.equal(report.mirrorScore.byOrigin.external_prefill.suppressed, true);
  assert.equal(report.mirrorScore.byCondition.separate.suppressed, true);
  // Per-person rows name no origin whose row is withheld.
  assert.equal(report.participants.length, 9);
  assert.deepEqual([...new Set(report.participants.flatMap((person) => person.origins))], []);
});

test('group rows are withheld with the platform rows they would reveal', () => {
  // Seven on Claude, five of them in one invite group: Claude minus the group would be two people.
  const crowd = [
    ...Array.from({ length: 7 }, (_, index) => ({ platform: 'claude', score: index < 5 ? 1 : 0.5 })),
    ...Array.from({ length: 6 }, () => ({ platform: 'chatgpt' })),
  ];
  const pairs = crowdPairs(crowd);
  const groups = Object.fromEntries(crowd.slice(0, 5).map((_, index) => [`0x${String(index + 500).padStart(40, '0')}`, 'invite']));
  const { mirrorScore } = scoreAgentFidelity({ questions, pairs, groups, options: { bootstrapSamples: 50, minParticipants: 5 } });
  assert.ok(
    mirrorScore.byPlatform.claude.suppressed || !mirrorScore.byGroup.invite,
    'Claude minus the invite group would be two people',
  );
});

test('scoring honors imported numeric limits and stricter legacy flags', () => {
  const base = { id: 'c', type: 'multichoice', options: ['A', 'B', 'C'] };
  for (const fields of [{ maxSelections: 1 }, { oneSelectionOnly: true, maxSelections: 2 }, { singleChoice: true }]) {
    const q = normalizeFidelityQuestion({ ...base, ...fields });
    assert.equal(q.singleSelect, true);
    assert.equal(normalizeFidelityAnswer(q, ['A', 'B']), null);
  }
  const capped = normalizeFidelityQuestion({ ...base, maxSelections: 2 });
  assert.equal(capped.maxSelections, 2);
  assert.deepEqual(normalizeFidelityAnswer(capped, ['B', 'A', 'A']), ['A', 'B']);
  assert.equal(normalizeFidelityAnswer(capped, ['A', 'B', 'C']), null);
});

test('a quadratic withdrawal supersedes the vote but leaves draft history and independent blind measurements intact', () => {
  const vote = [2, 0, 0];
  const clear = [0, 0, 0];
  const record = (value, blockNumber, blindAnswer) => ({
    responder: '0x' + '12'.repeat(20), blockNumber,
    response: { questionID: 'qq', answer: { value }, interviewProvenance: {
      originalPrediction: { answer: vote }, ...(blindAnswer ? { predictionCondition: 'blind', blindAnswer } : {}),
    } },
  });
  for (const [value, blind, answers, pairs] of [[clear, null, 0, 0], [clear, vote, 0, 1], [vote, clear, 1, 0], [vote, vote, 1, 1]]) {
    const data = collectSessionFidelityData({ questions, payloads: [record(value, 2, blind), record(vote, 1)] });
    assert.equal(data.answers.length, answers);
    assert.equal(data.drafts.length, 1);
    assert.equal(data.pairs.length, pairs);
    assert.equal(data.skipped.unreadableAnswer, 0);
  }
});
