import { getVoiceCredits, validateQuadraticAllocation } from './quadraticAllocation.mjs';
import { normalizeRatingScale, ratingStepFor, normalizeRatingAnswer, DEFAULT_RATING_SCALE } from './ratingScale.mjs';

// What each question type accepts as an answer: the MCP server checks its
// agents' answers with this, and the AI discourse benchmark its models'.

export const QUESTION_TYPES = Object.freeze(['binary', 'rating', 'multichoice', 'quadratic', 'freeform']);
export const BINARY_ANSWERS = Object.freeze(['Agree', 'Unsure', 'Disagree']);
const MAX_FREEFORM_LENGTH = 8000;

const trim = (value) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const fail = (error) => ({ ok: false, error });

// A saved all-zero ballot clears the previous vote. Zero on a rating scale
// remains an answer, and malformed allocations still need validation.
export const isClearedQuadraticAnswer = (question, value) =>
  (question?.type ?? question?.questionType) === 'quadratic' && Array.isArray(value) && value.every(vote => vote === 0) &&
  !validateQuadraticAllocation(value, question);

export const ratingScaleFor = (question = {}) => ({ ...(normalizeRatingScale(question) || DEFAULT_RATING_SCALE), step: ratingStepFor(question) });

export const optionsOf = (question) => (Array.isArray(question.options) ? question.options.filter((option) => typeof option === 'string') : []);
// A legacy single-choice flag takes precedence over a looser imported cap.
export const selectionLimit = (question = {}) => {
  if (question.singleSelect === true || question.oneSelectionOnly === true || question.singleChoice === true) return 1;
  const raw = question.maxSelections;
  const limit = typeof raw === 'string' ? Number(raw) : raw;
  return Number.isSafeInteger(limit) && limit > 0 ? limit : null;
};
export const isSingleSelect = (question) => selectionLimit(question) === 1;

const matchOption = (options, value) => {
  const wanted = trim(value).toLowerCase();
  return options.find((option) => option.trim().toLowerCase() === wanted);
};

/** Checks an answer against its question and returns the value to store, or why it can't be. */
export const normalizeAnswerValue = (question = {}, value, { maxFreeformLength = MAX_FREEFORM_LENGTH } = {}) => {
  switch (question.type) {
    case 'binary': {
      const match = BINARY_ANSWERS.find((answer) => answer.toLowerCase() === trim(value).toLowerCase());
      return match ? { ok: true, value: match } : fail('Binary answers must be "Agree", "Unsure", or "Disagree".');
    }
    case 'rating': {
      const scale = ratingScaleFor(question);
      const number = normalizeRatingAnswer(value, question);
      if (number === null) {
        return fail(`Rating answers must be from ${scale.min} to ${scale.max} in increments of ${scale.step} from ${scale.min}.`);
      }
      return { ok: true, value: number };
    }
    case 'multichoice': {
      const options = optionsOf(question);
      const picks = Array.isArray(value) ? value : [value];
      const chosen = [];
      for (const pick of picks) {
        const option = matchOption(options, pick);
        if (!option) return fail(`"${trim(pick)}" is not one of this question's options: ${options.join(' | ')}`);
        if (!chosen.includes(option)) chosen.push(option);
      }
      if (!chosen.length) return fail('Choose at least one option.');
      const max = selectionLimit(question);
      if (max === 1 && chosen.length !== 1) return fail('This question accepts exactly one option.');
      if (max !== null && chosen.length > max) return fail(`Choose at most ${max} options.`);
      return { ok: true, value: chosen };
    }
    case 'quadratic': {
      const votes = Array.isArray(value) ? value.map((vote) => (typeof vote === 'string' && trim(vote) !== '' ? Number(vote) : vote)) : value;
      const error = validateQuadraticAllocation(votes, question);
      if (error) {
        return fail(`${error} Options in order: ${optionsOf(question).join(' | ')}; budget ${getVoiceCredits(question)} credits (sum of squared votes).`);
      }
      return { ok: true, value: votes };
    }
    case 'freeform': {
      const text = trim(value);
      if (!text) return fail('Freeform answers must be non-empty text.');
      if (text.length > maxFreeformLength) return fail(`Freeform answers must be ${maxFreeformLength} characters or fewer.`);
      return { ok: true, value: text };
    }
    default:
      return fail(`Unsupported question type "${trim(question.type)}".`);
  }
};
