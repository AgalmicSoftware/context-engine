import { normalizeOptions, normalizeQuestionType, questionSelectionLimit } from '../../../shared/questions/questionFields.mjs';
import { formatQuadraticAllocation } from '../../../shared/questions/quadraticAllocation.mjs';
import { normalizeAgentRatingScale } from './ratingScale.mjs';

export { agentQuestionFields, normalizeQuestionType, questionSelectionLimit } from '../../../shared/questions/questionFields.mjs';

// Saved Agent allocations carry a generated label with every option in vote
// order. A changed order can still pass numeric validation, but would move
// votes between options. Older unlabeled records have only value validation.
export function answerQuestionChanged(question, answer, controlType = answer.controlType) {
  const type = normalizeQuestionType(question, '');
  const original = normalizeQuestionType({ questionType: answer.questionType }, '');
  if (original && type && original !== type) return true;
  return type === 'quadratic' && controlType === 'quadratic_allocation' && !!answer.label &&
    Array.isArray(answer.value) && answer.value.some(vote => vote !== 0) &&
    (!Array.isArray(question.options) || formatQuadraticAllocation(answer.value, question.options) !== answer.label);
}

function ratingButtonValuesForScale(scale = {}) {
  const { min, max, step } = normalizeAgentRatingScale({ ratingScale: scale });
  const lastIndex = Math.floor((max - min) / step + 1e-9);
  const count = Math.min(lastIndex, 20);
  // Button sampling limits chat chrome without changing the stored scale or the slider.
  return Array.from({ length: count + 1 }, (_, index) =>
    Number((min + (count ? Math.round(index * lastIndex / count) : 0) * step).toPrecision(12)));
}

function buildAgentQuestionAnswerSchema(question = {}) {
  const questionType = normalizeQuestionType(question);
  if (questionType === 'binary') {
    const values = ['agree', 'disagree', 'unsure'];
    return {
      questionType: 'binary',
      answerSchema: { kind: 'choice', values },
    };
  }
  if (questionType === 'rating') {
    const scale = normalizeAgentRatingScale(question);
    const values = ratingButtonValuesForScale(scale);
    return {
      questionType: 'rating',
      answerSchema: {
        kind: 'rating',
        min: scale.min,
        max: scale.max,
        step: scale.step,
        values,
      },
    };
  }
  if (questionType === 'quadratic') {
    return { questionType: 'quadratic', answerSchema: { kind: 'quadratic', options: normalizeOptions(question), voiceCredits: question.voiceCredits ?? 99 } };
  }
  if (questionType === 'multichoice') {
    const limit = questionSelectionLimit(question);
    const options = [...new Set(normalizeOptions(question))];
    return {
      questionType: 'multichoice',
      answerSchema: {
        kind: 'multichoice',
        options,
        minSelections: 1,
        maxSelections: Math.min(limit ?? Infinity, options.length),
        selectionMode: limit === 1 ? 'single' : 'multi',
      },
    };
  }
  return {
    questionType: 'freeform',
    answerSchema: { kind: 'text', maxChars: 280 },
  };
}

export { buildAgentQuestionAnswerSchema };
