import {
  formatQuadraticAllocation,
  getVoiceCredits,
  validateQuadraticAllocation,
} from '../../../../shared/questions/quadraticAllocation.mjs';
import { readStoredRating } from '../../../../shared/questions/storedRating.mjs';
import type { SessionResultsReportAnswer, SessionResultsReportQuestion } from '../../utilities/sessionResultsExport';
import { isBlankQuadraticAllocation } from '../../utilities/survey/quadraticAnswer';
import type { RatingScale } from '../../utilities/survey/ratingValue';
import { getLatestResultRows, normalizeSurveyResponsePayloadByQuestionId } from './surveyResultsHelpers';
import { isCountableResultAnswer } from './surveyResultsAnswerActivity';

type SurveyResultsRecord = Record<string, unknown>;

export type SurveyResultsHtmlReportParsePort = (response: unknown) => unknown;
export type SurveyResultsHtmlReportQuestionIdPort = (response: unknown) => string;

export type SurveyResultsHtmlReportQuestionRecord = {
  id?: unknown;
  options?: unknown;
  prompt?: unknown;
  scale?: RatingScale;
  tags?: unknown;
  type?: unknown;
  voiceCredits?: unknown;
};

export type BuildSurveyResultsHtmlReportResponseCountsArgs = Omit<
  BuildSurveyResultsHtmlReportAnswersArgs,
  'applyDecryptedOverride'
>;
export type BuildSurveyResultsHtmlReportParticipantCountArgs = BuildSurveyResultsHtmlReportResponseCountsArgs;

export type BuildSurveyResultsHtmlReportQuestionsArgs = {
  filteredQuestions?: readonly SurveyResultsHtmlReportQuestionRecord[] | null;
  responseCountsByQuestion?: Map<string, number> | null;
};

export type BuildSurveyResultsHtmlReportAnswersArgs = {
  aggregatorQuestionResponses?: unknown;
  // What this reader decrypted, which the Results view shows in place of the stored field.
  applyDecryptedOverride?:
    ((response: SurveyResultsRecord, responder: unknown, questionId: string, surveyId?: unknown) => unknown) | null;
  filteredResponses?: unknown;
  getResponseQuestionId?: SurveyResultsHtmlReportQuestionIdPort | null;
  networkQuestions?: unknown;
  parseResponse?: SurveyResultsHtmlReportParsePort | null;
  surveyViewMode?: unknown;
  viewMode?: unknown;
};

const isRecord = (value: unknown): value is SurveyResultsRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const toRecord = (value: unknown): SurveyResultsRecord => (isRecord(value) ? value : {});

const defaultParseResponse = (response: unknown): unknown => {
  if (isRecord(response)) return response;
  if (typeof response !== 'string') return null;
  const trimmed = response.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const defaultQuestionId = (response: unknown): string => {
  const record = toRecord(response);
  return String(record.questionID || record.questionId || '').trim();
};

const normalizeKey = (value: unknown): string =>
  String(value || '')
    .trim()
    .toLowerCase();

const isSurveyIndividualsMode = (viewMode: unknown, surveyViewMode: unknown): boolean =>
  viewMode === 'survey' && surveyViewMode === 'individuals';

const normalizeStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((entry: unknown) => String(entry || '').trim()).filter(Boolean) : [];

const readParticipantAddress = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  const record = toRecord(value);
  return String(record.address || record.walletAddress || '').trim();
};

// Survey payloads can contain several revisions of a question. Resolve them before inspecting clears.
const latestSurveyAnswers = (parsed: unknown): unknown[] | null => {
  const { responses } = toRecord(normalizeSurveyResponsePayloadByQuestionId(parsed));
  return Array.isArray(responses) ? responses : null;
};

// Count submissions and distinct people together so both use the same answer revisions.
export const buildSurveyResultsHtmlReportStats = ({
  aggregatorQuestionResponses = {},
  filteredResponses = [],
  networkQuestions = {},
  getResponseQuestionId = defaultQuestionId,
  parseResponse = defaultParseResponse,
  surveyViewMode = '',
  viewMode = '',
}: BuildSurveyResultsHtmlReportResponseCountsArgs = {}) => {
  const countsByQuestion = new Map<string, number>();
  const participants = new Set<string>();
  const questions = toRecord(networkQuestions);
  const parsePort = parseResponse ?? defaultParseResponse;
  const questionIdPort = getResponseQuestionId ?? defaultQuestionId;
  const addParticipant = (responder: unknown) => {
    const address = readParticipantAddress(responder);
    if (address) participants.add(address.toLowerCase());
  };
  const add = (id: string, response: unknown, responder: unknown) => {
    const key = normalizeKey(id);
    if (!key) return;
    const question = toRecord(questions[key] || questions[id]);
    const active = isCountableResultAnswer(question, response);
    countsByQuestion.set(key, (countsByQuestion.get(key) || 0) + Number(active));
    if (active) addParticipant(responder);
  };
  if (isSurveyIndividualsMode(viewMode, surveyViewMode)) {
    for (const entry of Array.isArray(filteredResponses) ? filteredResponses : []) {
      const row = toRecord(entry);
      const answers = latestSurveyAnswers(parsePort(row.response));
      if (!answers) addParticipant(row.responder);
      else for (const answer of answers) add(questionIdPort(answer), answer, row.responder);
    }
  } else {
    for (const [id, rows] of Object.entries(toRecord(aggregatorQuestionResponses))) {
      const key = normalizeKey(id);
      if (key && !countsByQuestion.has(key)) countsByQuestion.set(key, 0);
      for (const row of getLatestResultRows(rows)) add(id, parsePort(row?.response), row?.responder);
    }
  }
  return { countsByQuestion, participantCount: participants.size };
};

export const buildSurveyResultsHtmlReportResponseCountsByQuestion = (
  args: BuildSurveyResultsHtmlReportResponseCountsArgs = {},
) => buildSurveyResultsHtmlReportStats(args).countsByQuestion;
export const buildSurveyResultsHtmlReportParticipantCount = (
  args: BuildSurveyResultsHtmlReportParticipantCountArgs = {},
) => buildSurveyResultsHtmlReportStats(args).participantCount;

const readViewedText = (field: unknown, question: SurveyResultsRecord = {}): string => {
  const value = isRecord(field) ? (field.value ?? field.text ?? field.answer) : field;
  if (value === null || value === undefined || value === '*') return '';
  if (Array.isArray(value)) {
    // A cleared allocation, every vote at 0, is no answer, like a cleared choice ([]).
    if (question.type === 'quadratic' && isBlankQuadraticAllocation(value)) return '';
    return question.type === 'quadratic' && !validateQuadraticAllocation(value, question)
      ? formatQuadraticAllocation(value, normalizeStringList(question.options))
      : value.join('; ');
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value).trim();
};

/** One row per answer the Results view shows this reader: not locked ones, nor those to a question still masked. */
export const buildSurveyResultsHtmlReportAnswersForExport = ({
  aggregatorQuestionResponses = {},
  applyDecryptedOverride = null,
  filteredResponses = [],
  getResponseQuestionId = defaultQuestionId,
  networkQuestions = {},
  parseResponse = defaultParseResponse,
  surveyViewMode = '',
  viewMode = '',
}: BuildSurveyResultsHtmlReportAnswersArgs = {}): SessionResultsReportAnswer[] => {
  const answers: SessionResultsReportAnswer[] = [];
  const questions = toRecord(networkQuestions);
  const parsePort = typeof parseResponse === 'function' ? parseResponse : defaultParseResponse;
  const questionIdPort = typeof getResponseQuestionId === 'function' ? getResponseQuestionId : defaultQuestionId;
  const addAnswer = (stored: unknown, responder: unknown, listedUnder = '', surveyId?: unknown): void => {
    if (!isRecord(stored)) return;
    // As in the Results view, the question an answer is listed under outranks what its author's payload names.
    const questionId = listedUnder || questionIdPort(stored);
    if (!questionId) return;
    const question = toRecord(questions[questionId.toLowerCase()] || questions[questionId]);
    if (String(question.prompt || '').trim() === '[encrypted]') return;
    const viewed = toRecord(
      applyDecryptedOverride ? applyDecryptedOverride(stored, responder, questionId, surveyId) : stored,
    );
    // As in the Report, the type stored with the answer covers a question no longer cached.
    const answer = readViewedText(viewed.answer, { type: viewed.type, ...question });
    const comment = readViewedText(viewed.additional);
    const conviction = readStoredRating(viewed.conviction !== undefined ? viewed.conviction : viewed.importance);
    if (!answer && !comment && conviction === null) return;
    answers.push({
      questionId,
      responder: readParticipantAddress(responder),
      answer,
      comment,
      ...(conviction === null ? {} : { conviction }),
    });
  };

  if (isSurveyIndividualsMode(viewMode, surveyViewMode)) {
    (Array.isArray(filteredResponses) ? filteredResponses : []).forEach((responseRow) => {
      const row = toRecord(responseRow);
      latestSurveyAnswers(parsePort(row.response))?.forEach((answer) =>
        addAnswer(answer, row.responder, '', row.surveyId),
      );
    });
    return answers;
  }

  Object.entries(toRecord(aggregatorQuestionResponses)).forEach(([questionId, rows]) => {
    getLatestResultRows(rows).forEach((row) => addAnswer(parsePort(row.response), row.responder, questionId));
  });
  return answers;
};

export const buildSurveyResultsHtmlReportQuestionsForExport = ({
  filteredQuestions = [],
  responseCountsByQuestion = new Map<string, number>(),
}: BuildSurveyResultsHtmlReportQuestionsArgs = {}): SessionResultsReportQuestion[] =>
  (Array.isArray(filteredQuestions) ? filteredQuestions : []).map((question) => {
    const id = String(question.id || '').trim();
    const countKey = id.toLowerCase();
    return {
      id,
      prompt: String(question.prompt || '').trim(),
      type: String(question.type || '').trim(),
      ...(question.type === 'quadratic' ? { voiceCredits: getVoiceCredits(question) } : {}),
      ...(question.scale ? { scale: question.scale } : {}),
      tags: normalizeStringList(question.tags),
      options: normalizeStringList(question.options),
      responseCount: responseCountsByQuestion?.get(countKey) || 0,
    };
  });
