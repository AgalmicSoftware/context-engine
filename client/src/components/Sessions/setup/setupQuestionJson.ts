import {
  SESSION_TEMPLATE_FORMAT,
  SESSION_TEMPLATE_MAX_BYTES,
  validateSessionTemplate,
} from '@ce-shared/sessionTemplate.mjs';
import { tr } from '../../../utilities/i18n/translate';
import { questionContentHash } from '../../../utilities/shared/questionUtils.mjs';
import { SETUP_QUESTION_TYPES, type SetupQuestion } from './setupSectionTypes';

export const questionFormattingPrompt = () =>
  [
    tr(
      'Format the questions I supply as a JSON array. Keep my wording, language, order and choices. Ask me about anything ambiguous. Return only the JSON.',
    ),
    tr('Give each question a prompt string and one of these types ({types}).', {
      types: SETUP_QUESTION_TYPES.map(({ value }) => value).join(', '),
    }),
    tr(
      'Use freeform for an open answer, binary for agreement, rating for a numeric scale, multichoice for choices, and quadratic for a vote budget.',
    ),
    tr(
      'For multichoice and quadratic, include an options array with at least two distinct nonempty strings. For multichoice, set singleSelect to true when only one choice is allowed.',
    ),
    tr(
      'For a custom rating scale, include scale with numeric min and max and text minLabel and maxLabel. For a quadratic vote budget, use a positive integer voiceCredits. Omit fields that do not apply.',
    ),
    tr('One valid array is {example}', { example: '[{"prompt":"What would you change?","type":"freeform"}]' }),
  ].join('\n');

// JSON.parse keeps the last occurrence of a repeated field. Check the keys of
// each object in the already syntax-checked input before accepting its values.
export function repeatsField(json: string) {
  const scopes: Set<string>[] = [];
  for (const token of json.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/gs)) {
    if (token[0] === '{') scopes.push(new Set());
    else if (token[0] === '}') scopes.pop();
    else if (token[2]) {
      const key: string = JSON.parse(token[1]);
      const scope = scopes[scopes.length - 1];
      if (scope.has(key)) return true;
      scope.add(key);
    }
  }
  return false;
}

type JsonResult = { ok: true; questions: SetupQuestion[] } | { ok: false; error: string };
const fail = (error: string): JsonResult => ({ ok: false, error });
const exceedsSizeLimit = (text: string) =>
  text.length > SESSION_TEMPLATE_MAX_BYTES || new Blob([text]).size > SESSION_TEMPLATE_MAX_BYTES;
const sizeError = () =>
  fail(tr('Question JSON must fit within {size} KB.', { size: SESSION_TEMPLATE_MAX_BYTES / 1024 }));

// Accept one whole Markdown code block from a model, never commentary or trailing JSON.
export const stripQuestionJsonFence = (text: string): string => {
  const trimmed = text.trim();
  return /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)?.[1] ?? trimmed;
};

export function readQuestionJson(text: string, current: SetupQuestion[]): JsonResult {
  if (exceedsSizeLimit(text)) return sizeError();
  const json = stripQuestionJsonFence(text);
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return fail(tr('This is not valid JSON.'));
  }
  if (repeatsField(json)) return fail(tr('A JSON field appears twice. Keep one value for each field.'));
  const packet =
    input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (
    packet &&
    (Object.keys(packet).some((key) => key !== 'format' && key !== 'questions') ||
      ('format' in packet && packet.format !== SESSION_TEMPLATE_FORMAT))
  ) {
    return fail(tr('Paste only questions here. Use Import for a full session template.'));
  }
  const incoming: unknown = packet ? packet.questions : input;
  if (!Array.isArray(incoming) || !incoming.length) return fail(tr('Paste a JSON list with at least one question.'));
  return validateQuestionAdditions(current, incoming);
}

/** Pasted batches are atomic. Create checks the whole draft, including rows still being edited. */
function validateQuestionAdditions(current: unknown[], incoming: unknown[]): JsonResult {
  const checked = validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, questions: [...current, ...incoming] });
  if (!checked.ok) {
    const path = /^questions\.(\d+)(?:\.(.*))?$/.exec(checked.errors[0].path);
    if (!path) return sizeError();
    const index = Number(path[1]);
    const field = path[2] || 'prompt, type';
    return fail(
      index < current.length
        ? tr('Check {field} in existing draft question {number}.', { field, number: index + 1 })
        : tr('Check {field} in pasted question {number}. Use the copied prompt for the expected format.', {
            field,
            number: index - current.length + 1,
          }),
    );
  }
  const problem = questionIdentityProblem(checked.template.questions);
  return problem ? fail(problem) : { ok: true, questions: checked.template.questions.slice(current.length) };
}

export function describeQuestionProblem(questions: SetupQuestion[]): string {
  if (!questions.length) return '';
  const result = validateQuestionAdditions(questions, []);
  return result.ok ? '' : result.error;
}

const contentHash = (question: SetupQuestion): string => {
  try {
    return questionContentHash(question);
  } catch {
    return '';
  }
};

/** These IDs match publication even when the session will assign random storage IDs. */
export function questionIdentityProblem(questions: SetupQuestion[]): string {
  const seen = new Map<string, number>();
  for (const [index, question] of questions.entries()) {
    const hash = contentHash(question);
    if (!hash) return tr('Question {number} contains invalid text.', { number: index + 1 });
    const first = seen.get(hash);
    if (first !== undefined) {
      return tr('Questions {first} and {second} have the same ID. Give them different prompts.', {
        first: first + 1,
        second: index + 1,
      });
    }
    seen.set(hash, index);
  }
  return '';
}

/** One unfinished or invalid row must not invalidate unrelated suggestions. */
export function readQuestionCandidate(value: unknown) {
  const checked = validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, questions: [value] });
  if (!checked.ok) return null;
  const question = checked.template.questions[0];
  const hash = contentHash(question);
  return hash ? { question, hash } : null;
}

// Before calling the provider, check that at least a minimal draft could fit.
const shortestQuestion: SetupQuestion = { type: 'binary', prompt: '?' };
export function canFitSuggestion(current: unknown[], candidate = shortestQuestion): boolean {
  const draft = { format: SESSION_TEMPLATE_FORMAT, questions: [...current, candidate] };
  // Count even malformed cached fields that validation drops. A row being edited
  // can still have a local problem without blocking suggestions for other rows.
  if (exceedsSizeLimit(JSON.stringify(draft))) return false;
  const checked = validateSessionTemplate(draft);
  return checked.ok || !checked.errors.some(({ path }) => !path || path === 'questions');
}
