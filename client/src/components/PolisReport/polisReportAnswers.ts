import { validateQuadraticAllocation } from '../../../../shared/questions/quadraticAllocation.mjs';
import { normalizeRatingAnswer } from '../../../../shared/questions/ratingScale.mjs';
import { isResponseAllowedForSessionSlug } from '../../utilities/session/responseSessionScope';
import { isBlankQuadraticAllocation } from '../../utilities/survey/quadraticAnswer';
import { normalizeRatingScale } from '../../utilities/survey/ratingValue';
import { selectionLimit } from '../../../../shared/questions/answerValue.mjs';
import { choiceKindLabel } from '../SurveyTool/surveyToolResponseState';
import { isCountableResultAnswer } from '../SurveyTool/surveyResultsAnswerActivity';
import { tr } from '../../utilities/i18n/translate';

export type ReportRecord = Record<string, unknown>;
export type AnswerType = 'freeform' | 'rating' | 'multichoice' | 'quadratic';
export type ReportAnswerQuestion = {
  id: string;
  type: AnswerType;
  prompt: string;
  count: number;
  texts: string[];
  average: number;
  min: number;
  max: number;
  bins: { score: number; count: number }[];
  options: { label: string; count: number; positive: number; negative: number; net: number }[];
  // "Pick one" or "Pick any" for a multiple choice question, in the pile's own words; '' otherwise.
  choiceKind: string;
};

export const answerTypeTitles: Record<AnswerType, string> = {
  freeform: tr('Freeform'),
  rating: tr('Ratings'),
  multichoice: tr('Multiple choice'),
  quadratic: tr('Quadratic allocation'),
};
export const record = (value: unknown): ReportRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as ReportRecord) : {};
export function parseReportResponse(value: unknown): ReportRecord {
  if (typeof value !== 'string') return record(value);
  try {
    return record(JSON.parse(value));
  } catch {
    return {};
  }
}
const label = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
// The Worker's analysis reads number and boolean freeform answers as text.
const scalarText = (value: unknown): string =>
  ['string', 'number', 'boolean'].includes(typeof value) ? String(value).trim() : '';
export function reportQuestionMetadata(meta: unknown, payload: ReportRecord): ReportRecord {
  return { ...payload, ...record(meta) };
}
export function normalizePolisBinaryVote(value: unknown): -1 | 0 | 1 | null {
  if (value === 1) return 1;
  if (value === -1) return -1;
  if (value === 0) return 0;
  if (value === true) return 1;
  if (value === false) return -1;

  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!normalized) return null;
  if (
    normalized === 'agree' ||
    normalized === 'yes' ||
    normalized === 'y' ||
    normalized === 'true' ||
    normalized === '1'
  ) {
    return 1;
  }
  if (
    normalized === 'disagree' ||
    normalized === 'no' ||
    normalized === 'n' ||
    normalized === 'false' ||
    normalized === '-1'
  ) {
    return -1;
  }
  if (
    normalized === 'unsure' ||
    normalized === 'unknown' ||
    normalized === 'maybe' ||
    normalized === 'neutral' ||
    normalized === '0'
  ) {
    return 0;
  }
  return null;
}

export function readReportAnswer(payload: ReportRecord, question: ReportRecord): unknown {
  const answer = record(payload.answer);
  if (answer.encrypted || answer.value === '*' || answer.value == null) return null;
  const value = answer.value;
  switch (question.type || question.questionType) {
    case 'binary':
      return normalizePolisBinaryVote(value);
    case 'freeform':
      return scalarText(value) || null;
    case 'rating':
      return normalizeRatingAnswer(value, question);
    case 'multichoice': {
      // Match the Worker's analysis validation: one malformed or unknown pick
      // excludes the whole answer, and selection limits apply.
      const options = Array.isArray(question.options) ? question.options.map(label).filter(Boolean) : [];
      const picks = (Array.isArray(value) ? value : [value]).map(label);
      if (!picks.length || picks.some((pick) => !pick)) return null;
      // Without option metadata, picks cannot be checked and stand as given.
      const canonical = options.length
        ? picks.map((pick) => options.find((option) => option.toLowerCase() === pick.toLowerCase()) || '')
        : picks;
      if (canonical.some((pick) => !pick)) return null;
      const selected = [...new Set(canonical)];
      const limit = selectionLimit(question);
      return limit === null || selected.length <= limit ? selected : null;
    }
    case 'quadratic':
      return validateQuadraticAllocation(value, question) || isBlankQuadraticAllocation(value) ? null : value;
    default:
      return null;
  }
}

type ReportScope = { sessionSlug?: string; allowDemo?: boolean };

function collectReportAnswers(
  aggregator: unknown,
  metadata: Record<string, ReportRecord>,
  { sessionSlug = '', allowDemo = false }: ReportScope,
) {
  return Object.entries(record(aggregator)).flatMap(([id, rows]) => {
    if (!Array.isArray(rows)) return [];
    const allowed = rows
      .map((row) => ({ row: record(row), payload: parseReportResponse(record(row).response) }))
      .filter(
        ({ row, payload }) =>
          (allowDemo || payload.source !== 'demo-polis-data') &&
          isResponseAllowedForSessionSlug(row, sessionSlug) &&
          isResponseAllowedForSessionSlug(payload, sessionSlug),
      );
    const meta = reportQuestionMetadata(metadata[id.toLowerCase()], allowed[0]?.payload || {});
    const type = String(meta.type || meta.questionType || '') as AnswerType | 'binary';
    if (type !== 'binary' && !Object.hasOwn(answerTypeTitles, type)) return [];
    // Aggregators normally contain the latest answer per participant. Deduplicate
    // defensively so overlapping survey/standalone rows never inflate totals.
    const values = new Map<string, unknown>();
    // What a participant added beside an answer, or in place of one: a readable comment, or a rating of how
    // much the question matters to them. The Results page counts these as responses, so the Report does too.
    // The binary totals stay the votes alone: the Report's analysis is built from those, and a comment is not
    // a vote.
    const comments = new Map<string, string>();
    const responders = new Set<string>();
    allowed.forEach(({ row, payload }) => {
      if (payload.type && payload.type !== type) return;
      const responder = label(row.responder).toLowerCase();
      if (!responder) return;
      const value = readReportAnswer(payload, meta);
      if (value !== null) values.set(responder, value);
      const { additional, conviction, importance } = payload;
      const added = isCountableResultAnswer(meta, { additional, conviction, importance }, false);
      const comment = added ? scalarText(record(additional).value ?? additional) : '';
      if (comment && comment !== '*') comments.set(responder, comment);
      if (value !== null || added) responders.add(responder);
    });
    return responders.size ? [{ id, meta, type, values, comments, responders }] : [];
  });
}

export function buildReportResponseStats(
  aggregator: unknown,
  metadata: Record<string, ReportRecord> = {},
  scope: ReportScope = {},
) {
  const questions = collectReportAnswers(aggregator, metadata, scope);
  const count = (people: string[][]) => {
    const participants = new Set(people.flat()).size;
    const responses = people.reduce((total, list) => total + list.length, 0);
    return {
      participants,
      questions: people.length,
      responses,
      responsesPerParticipant: participants ? responses / participants : 0,
    };
  };
  const votes = questions.filter(({ type, values }) => type === 'binary' && values.size);
  return {
    all: count(questions.map(({ responders }) => [...responders])),
    binary: count(votes.map(({ values }) => [...values.keys()])),
  };
}

export function buildReportAnswerQuestions(
  aggregator: unknown,
  metadata: Record<string, ReportRecord> = {},
  scope: ReportScope = {},
): ReportAnswerQuestion[] {
  const questions: ReportAnswerQuestion[] = [];
  collectReportAnswers(aggregator, metadata, scope).forEach(({ id, meta, type, values, comments }) => {
    if (type === 'binary') return;
    // A written answer is listed with its comment, and a comment alone is listed too. The other kinds are
    // charts of the answers themselves, so a question with none to chart has no card.
    const texts =
      type === 'freeform'
        ? [...new Set([...values.keys(), ...comments.keys()])].map((responder) =>
            [values.get(responder), comments.has(responder) && `${tr('Comment:')} ${comments.get(responder)}`]
              .filter(Boolean)
              .join('\n'),
          )
        : [];
    if (type === 'freeform' ? !texts.length : !values.size) return;
    const { min, max } = normalizeRatingScale(meta);
    const question: ReportAnswerQuestion = {
      id,
      type,
      prompt: label(meta.prompt) || tr('(No prompt)'),
      count: type === 'freeform' ? texts.length : values.size,
      texts,
      average: 0,
      min,
      max,
      bins: [],
      options: [],
      choiceKind: type === 'multichoice' ? choiceKindLabel(selectionLimit(meta)) : '',
    };
    if (type === 'rating') {
      const ratings = [...values.values()] as number[];
      question.average = ratings.reduce((sum, value) => sum + value, 0) / ratings.length;
      const steps = Math.min(10, Math.max(1, Math.ceil(max - min)));
      question.bins = Array.from({ length: steps + 1 }, (_, i) => ({
        score: min + (i * (max - min)) / steps,
        count: 0,
      }));
      ratings.forEach(
        (value) => question.bins[Math.min(steps, Math.round(((value - min) / (max - min)) * steps))].count++,
      );
    }
    if (type === 'multichoice' || type === 'quadratic') {
      const options = Array.isArray(meta.options)
        ? meta.options.map(label).filter(Boolean)
        : [...new Set([...values.values()].flat() as string[])];
      question.options = options.map((name, index) => {
        let positive = 0,
          negative = 0,
          count = 0;
        values.forEach((value) => {
          if (type === 'multichoice') {
            if ((value as string[]).includes(name)) count++;
          } else {
            const vote = (value as number[])[index];
            positive += Math.max(0, vote);
            negative += Math.min(0, vote);
          }
        });
        return { label: name, count, positive, negative, net: positive + negative };
      });
    }
    questions.push(question);
  });
  return questions.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}
