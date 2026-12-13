import { normalizeOptions, normalizeQuestionType, questionSelectionLimit } from '../../../shared/questions/questionFields.mjs';
import { normalizeAgentRatingScale } from './ratingScale.mjs';

export { agentQuestionFields, normalizeQuestionType, questionSelectionLimit } from '../../../shared/questions/questionFields.mjs';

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
