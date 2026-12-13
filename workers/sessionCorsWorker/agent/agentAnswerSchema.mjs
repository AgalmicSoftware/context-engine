import { ratingScaleFor, selectionLimit } from '../../../shared/questions/answerValue.mjs';
import { normalizeAgentRatingScale } from './ratingScale.mjs';

import { safeString } from './runtimePrimitives.mjs';

function ratingButtonValuesForScale(scale = {}) {
  const { min, max, step } = normalizeAgentRatingScale({ ratingScale: scale });
  const lastIndex = Math.floor((max - min) / step + 1e-9);
  const count = Math.min(lastIndex, 20);
  // Button sampling limits chat chrome without changing the stored scale or the slider.
  return Array.from({ length: count + 1 }, (_, index) =>
    Number((min + (count ? Math.round(index * lastIndex / count) : 0) * step).toPrecision(12)));
}

function typeAlias(question) {
  return safeString(question.questionType || question.type || question.kind || question.responseType)
    .toLowerCase().replace(/[\s-]+/g, '_');
}

const singleChoiceAliases = new Set(['single_select', 'single_choice']);

export function normalizeQuestionType(question = {}, fallback = 'freeform') {
  const raw = typeAlias(question);
  if (['binary', 'boolean', 'yes_no', 'agree_disagree', 'agree_unsure_disagree'].includes(raw)) return 'binary';
  if (['rating', 'scale', 'linear_scale', 'rating_button', 'number', 'numeric'].includes(raw)) return 'rating';
  if (raw === 'quadratic') return 'quadratic';
  if (singleChoiceAliases.has(raw) ||
      ['multichoice', 'multi_choice', 'multiple_choice', 'multi_select', 'multiselect', 'multi_select_toggle'].includes(raw)) return 'multichoice';
  if (['text', 'free_response', 'freeform'].includes(raw)) return 'freeform';
  return fallback;
}

export function questionSelectionLimit(question) {
  return singleChoiceAliases.has(typeAlias(question)) ? 1 : selectionLimit(question);
}

function normalizeOptions(question) {
  const options = question.options || question.answerOptions || question.choices || question.answers;
  if (!Array.isArray(options)) return [];
  return options.map(option => safeString(option && typeof option === 'object'
    ? option.label || option.text || option.value || option.title || option.name
    : option)).filter(Boolean);
}

// Canonicalize both storage formats before losing aliases such as single_select.
// Presentation can sample controls, but a stored question keeps every option.
export function agentQuestionFields(question) {
  const type = normalizeQuestionType(question);
  const limit = type === 'multichoice' ? questionSelectionLimit(question) : null;
  const ratingScale = question.ratingScale ?? question.rating_scale;
  return {
    type, questionType: type,
    options: normalizeOptions(question),
    singleSelect: limit === 1,
    ...(limit > 1 ? { maxSelections: limit } : {}),
    ...(type === 'rating' ? { scale: ratingScaleFor({ ...question, ratingScale }) } : {}),
    ...(type === 'quadratic' ? { voiceCredits: question.voiceCredits ?? 99 } : {}),
  };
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
