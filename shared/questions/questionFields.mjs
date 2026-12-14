import { ratingScaleFor, selectionLimit } from './answerValue.mjs';

const safeString = value => {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return value ? String(value) : '';
  if (value === true) return 'true';
  return '';
};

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

export function normalizeOptions(question) {
  const options = question.options || question.answerOptions || question.choices || question.answers;
  if (!Array.isArray(options)) return [];
  return options.map(option => safeString(option && typeof option === 'object'
    ? option.label || option.text || option.value || option.title || option.name
    : option)).filter(Boolean);
}

// Canonicalize both storage formats before losing aliases such as single_select.
// Presentation can sample controls, but a stored question keeps every option.
export function agentQuestionFields(question, fallback = 'freeform') {
  const type = normalizeQuestionType(question, fallback);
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
