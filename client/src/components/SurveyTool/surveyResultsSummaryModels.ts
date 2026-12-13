import { readStoredRating } from '../../../../shared/questions/storedRating.mjs';
import { getLatestResultRows } from './surveyResultsHelpers.js';
import { isCountableResultAnswer } from './surveyResultsAnswerActivity';
import { readSummaryMultichoicePicks } from './singleQuestionResponseHelpers';

type SurveyResultsRecord = Record<string, unknown>;

type SurveyResultsSummaryAnswerField = SurveyResultsRecord & {
  encrypted?: unknown;
  value?: unknown;
};

type SurveyResultsSummaryResponsePayload = SurveyResultsRecord & {
  additional?: SurveyResultsSummaryAnswerField | null;
  answer?: SurveyResultsSummaryAnswerField | null;
  questionType?: unknown;
  type?: unknown;
};

export type SurveyResultsSummaryResponseRow = SurveyResultsRecord & {
  response?: SurveyResultsSummaryResponsePayload | null;
  responder?: unknown;
};

export type SurveyResultsFreeformDisplayedResponse = {
  additional: string;
  conviction?: number;
  responder: unknown;
  value: unknown;
};

export type SurveyResultsFreeformSummaryModel = {
  blankCount: number;
  displayedResponses: SurveyResultsFreeformDisplayedResponse[];
  encryptedCount: number;
  totalResponses: number;
};

type SurveyResultsMultichoiceSummaryOption = {
  count: number;
  key: string;
  label: string;
};

export type SurveyResultsMultichoiceSummaryModel = {
  options: SurveyResultsMultichoiceSummaryOption[];
  totalResponders: number;
};

export type SurveyResultsQuestionTableEntry = {
  prompt?: string;
  questionId: string;
  responsesCount?: number;
  sessionSlug?: string;
  type?: string;
};

type BuildSurveyResultsQuestionTableEntriesArgs = {
  networkQuestions?: unknown;
  questionMap?: unknown;
  sortAsc?: unknown;
  sortBy?: unknown;
};

export const resolveSurveyResultsSummaryQuestionType = (
  question: SurveyResultsRecord | null = null,
  responses: unknown = [],
): string => {
  const resolvedType = String(question?.type || '')
    .trim()
    .toLowerCase();
  const isFreeform = resolvedType === 'freeform' || resolvedType === 'text';
  if (isFreeform) return 'freeform';
  if (resolvedType) return resolvedType;
  const responseRows = Array.isArray(responses) ? (responses as SurveyResultsSummaryResponseRow[]) : [];
  for (let index = 0; index < responseRows.length; index += 1) {
    const inferredType = String(
      responseRows[index]?.response?.type ||
        responseRows[index]?.response?.questionType ||
        responseRows[index]?.response?.answer?.type ||
        '',
    )
      .trim()
      .toLowerCase();
    const inferredIsFreeform = inferredType === 'freeform' || inferredType === 'text';
    if (inferredIsFreeform) return 'freeform';
    if (inferredType) return inferredType;
  }
  return '';
};

export const getSurveyResultsLatestResponsesByResponder = (
  responses: unknown = [],
): SurveyResultsSummaryResponseRow[] => getLatestResultRows<SurveyResultsSummaryResponseRow>(responses);

export const buildSurveyResultsQuestionTableEntries = ({
  networkQuestions = {},
  questionMap = {},
  sortAsc = true,
  sortBy = '',
}: BuildSurveyResultsQuestionTableEntriesArgs = {}): SurveyResultsQuestionTableEntry[] => {
  const questionRecord = Object(questionMap || {}) as Record<string, unknown>;
  const networkQuestionRecord = Object(networkQuestions || {}) as Record<string, SurveyResultsRecord | undefined>;
  const entries = Object.keys(questionRecord).map((questionId) => {
    const responses = questionRecord[questionId] || [];
    const lowerQuestionId = questionId.toLowerCase();
    const questionData = networkQuestionRecord[lowerQuestionId] || {};
    return {
      questionId,
      responsesCount: getSurveyResultsLatestResponsesByResponder(responses).filter((row) =>
        isCountableResultAnswer(questionData, row?.response),
      ).length,
      type: String(questionData.type || ''),
      prompt: String(questionData.prompt || ''),
      sessionSlug: String(questionData.sessionSlug || ''),
    };
  });

  const normalizedSortBy = String(sortBy || '');
  const ascending = sortAsc !== false;
  entries.sort((a, b) => {
    let comparison = 0;
    if (normalizedSortBy === 'responses') {
      comparison = a.responsesCount - b.responsesCount;
    } else if (normalizedSortBy === 'type') {
      comparison = a.type.localeCompare(b.type);
    } else if (normalizedSortBy === 'prompt') {
      comparison = a.prompt.localeCompare(b.prompt);
    }
    return ascending ? comparison : -comparison;
  });

  return entries;
};

const readFreeformText = (field: SurveyResultsSummaryAnswerField | null | undefined): string => {
  const value = field && typeof field === 'object' ? (field.value ?? field.text ?? field.answer) : field;
  if (value == null || value === '*') return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
};

export const buildSurveyResultsFreeformSummaryModel = (responses: unknown = []): SurveyResultsFreeformSummaryModel => {
  const latestRows = getSurveyResultsLatestResponsesByResponder(responses);

  let encryptedCount = 0;
  let blankCount = 0;
  const displayedResponses: SurveyResultsFreeformDisplayedResponse[] = [];

  latestRows.forEach((row) => {
    const parsedResponse = row?.response;
    if (!parsedResponse || !isCountableResultAnswer({ type: 'freeform' }, parsedResponse, false)) {
      if (parsedResponse && isCountableResultAnswer({ type: 'freeform' }, parsedResponse)) encryptedCount += 1;
      else blankCount += 1;
      return;
    }

    const conviction = readStoredRating(parsedResponse.conviction ?? parsedResponse.importance);
    displayedResponses.push({
      responder: row?.responder || '',
      value: readFreeformText(parsedResponse.answer),
      additional: readFreeformText(parsedResponse.additional),
      ...(conviction === null ? {} : { conviction }),
    });
  });

  const totalResponses = Math.max(latestRows.length - blankCount, 0);
  return {
    totalResponses,
    encryptedCount,
    blankCount,
    displayedResponses,
  };
};

export const buildSurveyResultsMultichoiceSummaryModel = (
  responses: unknown = [],
  question: SurveyResultsRecord | null = null,
): SurveyResultsMultichoiceSummaryModel => {
  const latestRows = getSurveyResultsLatestResponsesByResponder(responses);
  const normalizeChoiceLabel = (choice: unknown) => {
    if (typeof choice === 'string') return choice;
    if (!choice || typeof choice !== 'object') return '';
    const choiceRecord = choice as SurveyResultsRecord;
    return choiceRecord.label ?? choiceRecord.text ?? choiceRecord.name ?? choiceRecord.value ?? '';
  };

  const displayByKey = new Map<string, string>();
  const addOption = (option: unknown) => {
    const label = String(normalizeChoiceLabel(option) || '').trim();
    if (!label) return;
    const key = label.toLowerCase();
    if (!displayByKey.has(key)) {
      displayByKey.set(key, label);
    }
  };

  (Array.isArray(question?.options) ? question.options : []).forEach(addOption);

  if (displayByKey.size === 0) {
    latestRows.forEach((row) => {
      const answer = row?.response?.answer;
      if (answer?.encrypted === true || answer?.value === '*') return;
      const value = answer?.value;
      const items = Array.isArray(value) ? value : value == null ? [] : [value];
      items.forEach(addOption);
    });
  }

  const countsByKey = new Map<string, number>();
  Array.from(displayByKey.keys()).forEach((key) => countsByKey.set(key, 0));

  let totalResponders = 0;
  const options = Array.from(displayByKey.values());
  latestRows.forEach((row) => {
    const picks = readSummaryMultichoicePicks(row?.response?.answer, options, question);
    if (!picks) return;
    totalResponders += 1;
    picks.forEach((label) => {
      const key = label.toLowerCase();
      countsByKey.set(key, (countsByKey.get(key) || 0) + 1);
    });
  });

  return {
    totalResponders,
    options: Array.from(displayByKey.entries()).map(([key, label]) => ({
      key,
      label,
      count: countsByKey.get(key) || 0,
    })),
  };
};
