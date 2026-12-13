import test from 'node:test';
import assert from 'node:assert/strict';

import { __test__sessionQuestions } from './sessionQuestions.mjs';
import { __test__agentQuestionQueue as queue } from './agentQuestionQueue.mjs';
import { normalizePreloadedQuestionRecord } from './hostedQuestionNormalization.mjs';
import { publicAgentQuestion } from './questions.mjs';
import { buildAgentQuestionAnswerSchema } from './agentAnswerSchema.mjs';
import { normalizeDraftForQuestion } from './participation.mjs';
import { buildAgentResponsePayload } from './onChainResponses.mjs';

const id = `0x${'cd'.repeat(32)}`;
const cases = [
  ['binary', ['binary', 'boolean', 'yes_no', 'yes-no', 'agree_disagree', 'agree-disagree', 'agree_unsure_disagree'], 'Agree', 'invalid'],
  ['freeform', ['freeform', 'free_response', 'text'], 'Content', ''],
  ['rating', ['rating', 'scale', 'linear_scale', 'rating_button', 'number', 'numeric'], 4, 3, { scale: { min: 2, max: 8, step: 2 } }],
  ['rating', ['rating'], 4, 3, { step: 2 }],
  ['rating', ['rating'], 3, 2, { rating_scale: { min: 1, max: 5, step: 2 } }],
  ['multichoice', ['single_select'], ['A'], ['A', 'B'], { choices: [{ label: 'A' }, { label: 'B' }] }],
  ['multichoice', ['single_choice', 'single_select', 'single-choice', 'single-select'], ['A'], ['A', 'B'], { options: ['A', 'B'] }],
  ['multichoice', ['multichoice', 'multiple_choice', 'multi_choice', 'multi_select', 'multi-choice', 'multiple-choice', 'multi-select', 'multiselect', 'multi_select_toggle'],
    ['A', 'B'], ['A', 'B', 'C'], { options: ['A', 'B', 'C'], maxSelections: 2 }],
  ['quadratic', ['quadratic'], [1, -2], [3, 1], { options: ['A', 'B'], voiceCredits: 9 }],
];

test('queue type filter matches every alias the session reader accepts', () => {
  const misses = [];
  for (const alias of cases.flatMap(([, variants]) => variants)) {
    const question = __test__sessionQuestions.normalizeQuestionPayload(
      { id, prompt: 'Fixture question', type: alias, options: ['A', 'B'] },
      { questionId: id, pointerId: 'x'.repeat(43), sessionSlug: 'fixture' },
    );
    const criteria = queue.normalizeQuestionQueueCriteria({ questionTypes: [alias] });
    const matched = queue.questionMatchesCriteria({ ...question, answerable: true }, criteria);
    if (!matched) misses.push(alias);
  }
  assert.deepEqual(misses, []);
});

const backends = [
  ['registry', payload => __test__sessionQuestions.normalizeQuestionPayload(payload,
    { questionId: id, pointerId: 'x'.repeat(43), sessionSlug: 'fixture' })],
  ['hosted', normalizePreloadedQuestionRecord],
];

for (const [name, normalize] of backends) {
  test(name + ' keeps imported aliases, options and limits through presentation, draft and payload', () => {
    for (const [type, variants, accepted, rejected, fields] of cases) {
      for (const alias of variants) {
        const question = normalize({ type: alias, id, ...fields, prompt: 'Fixture question', sessionSlug: 'fixture' });
        const visible = publicAgentQuestion(question);
        assert.equal(visible.questionType, type, alias);
        const schema = buildAgentQuestionAnswerSchema(visible);
        assert.equal(schema.questionType, type, alias);
        if (type === 'rating') assert.equal(schema.answerSchema.step, 2, alias);
        if (type === 'multichoice') assert.equal(schema.answerSchema.maxSelections, accepted.length, alias);
        assert.equal(normalizeDraftForQuestion({ value: rejected }, question), null, alias);
        const draft = normalizeDraftForQuestion({ value: accepted }, question);
        assert.ok(draft, alias);
        const row = buildAgentResponsePayload({ questionRef: question, answer: draft.value });
        assert.deepEqual([row.type, row.answer.value], [type, accepted], alias);
      }
    }
  });

  test(name + ' keeps the entire imported question even when it has more than 20 options', () => {
    for (const count of [20, 21]) {
      const options = Array.from({ length: count }, (_, i) => 'Option ' + (i + 1));
      const question = normalize({ type: 'multichoice', id, prompt: 'Choose', options });
      assert.deepEqual(publicAgentQuestion(question).options, options);
      const draft = normalizeDraftForQuestion({ value: options.at(-1) }, question);
      const row = buildAgentResponsePayload({ questionRef: question, answer: draft.value });
      assert.deepEqual(row.answer.value, [options.at(-1)]);
    }
  });
}
