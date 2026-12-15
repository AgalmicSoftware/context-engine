import { quoteCsvCell } from '../../../../shared/csv/quoteCell.mjs';
import { readStoredRating } from '../../utilities/survey/storedRating';
import {
  formatTsForCsv,
  getLatestParsedResultRows,
  getSurveyResponseAggregateTimestampMs,
  normalizeSurveyResponsePayloadByQuestionId,
  pickTimestampMs,
} from './surveyResultsHelpers.js';
import { isCountableResultAnswer } from './surveyResultsAnswerActivity';
import { tr } from '../../utilities/i18n/translate';

export type SurveyResultsExportOption = {
  label: string;
  value: string;
};

type SurveyResultsRecord = Record<string, unknown>;

type SurveyResultsJsonExportCounts = {
  filteredQuestions?: unknown;
  filteredResponses?: unknown;
  totalQuestions?: unknown;
  totalResponses?: unknown;
};

export type SurveyResultsQuestionsJsonExportArgs = {
  counts?: SurveyResultsJsonExportCounts;
  exportedAt?: unknown;
  filteredQuestions?: unknown;
  filterState?: unknown;
  sessionSlug?: unknown;
  surveyId?: unknown;
  surveyTitle?: unknown;
  surveyViewMode?: unknown;
  viewMode?: unknown;
};

export type SurveyResultsResponsesJsonExportArgs = SurveyResultsQuestionsJsonExportArgs & {
  filteredQuestionResponses?: unknown;
  filteredResponses?: unknown;
};

export type SurveyResultsQuestionCsvExportRecord = {
  id?: unknown;
  maxSelections?: unknown;
  options?: unknown;
  prompt?: unknown;
  scale?: unknown;
  singleSelect?: unknown;
  tags?: unknown;
  type?: unknown;
  voiceCredits?: unknown;
};

export type SurveyResultsResponseCsvParsePort = (response: unknown) => unknown;

export type SurveyResultsResponsesCsvExportArgs = {
  aggregatorQuestionResponses?: unknown;
  filteredResponses?: unknown;
  networkQuestions?: unknown;
  parseResponse?: SurveyResultsResponseCsvParsePort | null;
  surveyViewMode?: unknown;
  viewMode?: unknown;
};

type SurveyResultsCsvLatestEntry = {
  ms: number;
  /** null: the latest answer was cleared, so there is no row. */
  row: string | null;
};

export const SURVEY_RESULTS_EXPORT_TYPES = Object.freeze({
  CSV_QUESTIONS: 'csv-questions',
  CSV_QUESTIONS_AND_RESPONSES: 'csv-questions-and-responses',
  JSON_QUESTIONS: 'json-questions',
  JSON_QUESTIONS_AND_RESPONSES: 'json-questions-and-responses',
});

export const SURVEY_RESULTS_EXPORT_TYPE_LABELS: Record<string, string> = Object.freeze({
  [SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS]: tr('CSV: Questions'),
  [SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS_AND_RESPONSES]: tr('CSV: Questions + Responses'),
  [SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS]: tr('JSON: Questions'),
  [SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS_AND_RESPONSES]: tr('JSON: Questions + Responses'),
});

export const SURVEY_RESULTS_EXPORT_OPTIONS: readonly SurveyResultsExportOption[] = Object.freeze([
  {
    value: SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS,
    label: SURVEY_RESULTS_EXPORT_TYPE_LABELS[SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS],
  },
  {
    value: SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS_AND_RESPONSES,
    label: SURVEY_RESULTS_EXPORT_TYPE_LABELS[SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS_AND_RESPONSES],
  },
  {
    value: SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS,
    label: SURVEY_RESULTS_EXPORT_TYPE_LABELS[SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS],
  },
  {
    value: SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS_AND_RESPONSES,
    label: SURVEY_RESULTS_EXPORT_TYPE_LABELS[SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS_AND_RESPONSES],
  },
]);

export type SurveyResultsExportGeneratorKey =
  'questions-csv' | 'questions-json' | 'questions-responses-csv' | 'questions-responses-json';

export type SurveyResultsExportGenerationPlanInvalid = {
  alertMessage: string;
  filename: '';
  generatorKey: null;
  isCsv: false;
  mimeType: '';
  status: 'invalid';
};

export type SurveyResultsExportGenerationPlanReady = {
  alertMessage: '';
  filename: string;
  generatorKey: SurveyResultsExportGeneratorKey;
  isCsv: boolean;
  mimeType: string;
  status: 'ready';
};

export type SurveyResultsExportGenerationPlan =
  SurveyResultsExportGenerationPlanInvalid | SurveyResultsExportGenerationPlanReady;

export type SurveyResultsExportDownloadPlanEmpty = {
  alertMessage: string;
  fileContent: '';
  filename: '';
  mimeType: '';
  status: 'empty';
};

export type SurveyResultsExportDownloadPlanReady = {
  alertMessage: '';
  fileContent: string;
  filename: string;
  mimeType: string;
  status: 'download';
};

export type SurveyResultsExportDownloadPlan =
  SurveyResultsExportDownloadPlanEmpty | SurveyResultsExportDownloadPlanReady;

const NO_SURVEY_RESULTS_EXPORT_DATA_MESSAGE = tr('No data available to download for this export type.');
const INVALID_SURVEY_RESULTS_EXPORT_TYPE_MESSAGE = tr('Invalid export type selected.');

const buildReadySurveyResultsExportGenerationPlan = ({
  baseFileName,
  extension,
  generatorKey,
  isCsv,
  mimeType,
  timestamp,
}: {
  baseFileName: unknown;
  extension: string;
  generatorKey: SurveyResultsExportGeneratorKey;
  isCsv: boolean;
  mimeType: string;
  timestamp: unknown;
}): SurveyResultsExportGenerationPlanReady => ({
  alertMessage: '',
  filename: `${String(baseFileName || '')}_${String(timestamp || '')}.${extension}`,
  generatorKey,
  isCsv,
  mimeType,
  status: 'ready',
});

export const buildSurveyResultsExportGenerationPlan = ({
  baseFileName = '',
  exportType = '',
  timestamp = '',
}: {
  baseFileName?: unknown;
  exportType?: unknown;
  timestamp?: unknown;
} = {}): SurveyResultsExportGenerationPlan => {
  switch (exportType) {
    case SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS:
      return buildReadySurveyResultsExportGenerationPlan({
        baseFileName,
        extension: 'csv',
        generatorKey: 'questions-csv',
        isCsv: true,
        mimeType: 'text/csv;charset=utf-8;',
        timestamp,
      });
    case SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS_AND_RESPONSES:
      return buildReadySurveyResultsExportGenerationPlan({
        baseFileName,
        extension: 'csv',
        generatorKey: 'questions-responses-csv',
        isCsv: true,
        mimeType: 'text/csv;charset=utf-8;',
        timestamp,
      });
    case SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS:
      return buildReadySurveyResultsExportGenerationPlan({
        baseFileName,
        extension: 'json',
        generatorKey: 'questions-json',
        isCsv: false,
        mimeType: 'application/json;charset=utf-8;',
        timestamp,
      });
    case SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS_AND_RESPONSES:
      return buildReadySurveyResultsExportGenerationPlan({
        baseFileName,
        extension: 'json',
        generatorKey: 'questions-responses-json',
        isCsv: false,
        mimeType: 'application/json;charset=utf-8;',
        timestamp,
      });
    default:
      return {
        alertMessage: INVALID_SURVEY_RESULTS_EXPORT_TYPE_MESSAGE,
        filename: '',
        generatorKey: null,
        isCsv: false,
        mimeType: '',
        status: 'invalid',
      };
  }
};

export const buildSurveyResultsExportDownloadPlan = ({
  fileContent = '',
  generationPlan,
}: {
  fileContent?: unknown;
  generationPlan?: SurveyResultsExportGenerationPlan | null;
} = {}): SurveyResultsExportDownloadPlan => {
  const content = typeof fileContent === 'string' ? fileContent : '';
  if (!generationPlan || generationPlan.status !== 'ready') {
    return {
      alertMessage: generationPlan?.alertMessage || INVALID_SURVEY_RESULTS_EXPORT_TYPE_MESSAGE,
      fileContent: '',
      filename: '',
      mimeType: '',
      status: 'empty',
    };
  }
  if (!content.trim() || (generationPlan.isCsv && !content.trimEnd().includes('\n'))) {
    return {
      alertMessage: NO_SURVEY_RESULTS_EXPORT_DATA_MESSAGE,
      fileContent: '',
      filename: '',
      mimeType: '',
      status: 'empty',
    };
  }
  return {
    alertMessage: '',
    fileContent: content,
    filename: generationPlan.filename,
    mimeType: generationPlan.mimeType,
    status: 'download',
  };
};

export const getSurveyResultsExportTypeLabel = (value: unknown = ''): string => {
  const key = String(value || '').trim();
  return SURVEY_RESULTS_EXPORT_TYPE_LABELS[key] || key;
};

export type SurveyResultsExportControlsDisplayDescriptor = {
  exportAreaOpen: boolean;
  exportOptions: readonly SurveyResultsExportOption[];
  exportTypeLabel: string;
};

export const buildSurveyResultsExportControlsDisplayDescriptor = ({
  exportAreaOpen = false,
  exportType = '',
}: {
  exportAreaOpen?: unknown;
  exportType?: unknown;
} = {}): SurveyResultsExportControlsDisplayDescriptor => ({
  exportAreaOpen: !!exportAreaOpen,
  exportOptions: SURVEY_RESULTS_EXPORT_OPTIONS,
  exportTypeLabel: getSurveyResultsExportTypeLabel(exportType),
});

export const buildSurveyResultsExportBaseFileName = ({
  exportType = '',
  surveyIdShort = 'all',
  viewMode = '',
}: {
  exportType?: unknown;
  surveyIdShort?: unknown;
  viewMode?: unknown;
} = {}): string => {
  const questionsOnly =
    exportType === SURVEY_RESULTS_EXPORT_TYPES.CSV_QUESTIONS ||
    exportType === SURVEY_RESULTS_EXPORT_TYPES.JSON_QUESTIONS;

  // i18n-ignore: download file names are a format other tools read
  if (viewMode === 'survey') {
    return questionsOnly
      ? `contextEngine_surveyQuestions_${String(surveyIdShort || 'all')}`
      : `contextEngine_surveyResults_${String(surveyIdShort || 'all')}`;
  }

  return questionsOnly ? 'contextEngine_filteredQuestions' : 'contextEngine_questionResults';
};

const quoteResponseCsvCell = (value: unknown): string => {
  const cellValue = Array.isArray(value) ? JSON.stringify(value) : value;
  return quoteCsvCell(cellValue);
};

const isSurveyResultsRecord = (value: unknown): value is SurveyResultsRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const toSurveyResultsRecord = (value: unknown): SurveyResultsRecord => (isSurveyResultsRecord(value) ? value : {});

const defaultParseResponseForCsv = (response: unknown): unknown => {
  if (isSurveyResultsRecord(response)) return response;
  if (typeof response !== 'string') return null;
  const trimmed = response.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isSurveyResultsRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const getResponseQuestionIdForCsv = (response: SurveyResultsRecord): string =>
  String(response.questionID || response.questionId || '').trim();

// Question metadata wins; a participant's payload only fills gaps.
const getResponseQuestionPromptForCsv = (response: SurveyResultsRecord, questionData: SurveyResultsRecord): unknown =>
  questionData.prompt || response.prompt || '';

const getResponseQuestionTypeForCsv = (response: SurveyResultsRecord, questionData: SurveyResultsRecord): unknown =>
  questionData.type || response.type || '';

const getImportanceValueForCsv = (response: SurveyResultsRecord): unknown =>
  readStoredRating(response.importance) ?? readStoredRating(response.conviction) ?? '';

const getConvictionValueForCsv = (response: SurveyResultsRecord): unknown =>
  readStoredRating(response.conviction) ?? '';

const getResponseFieldValueForCsv = (
  response: SurveyResultsRecord,
  fieldName: 'additional' | 'answer',
  key: 'encrypted' | 'hash' | 'value',
): unknown => toSurveyResultsRecord(response[fieldName])[key];

const readResponderAddressForCsv = (value: unknown): unknown => {
  if (typeof value === 'string') return value;
  const record = toSurveyResultsRecord(value);
  if (typeof record.address === 'string') return record.address;
  return typeof record.walletAddress === 'string' ? record.walletAddress : '';
};

const readQuestionDataForCsv = (networkQuestions: unknown, questionId: string): SurveyResultsRecord => {
  const questionLookup = toSurveyResultsRecord(networkQuestions);
  return toSurveyResultsRecord(questionLookup[questionId.toLowerCase()] ?? questionLookup[questionId]);
};

const readQuestionOptionsForCsv = (questionData: SurveyResultsRecord): string =>
  ['multichoice', 'quadratic'].includes(String(questionData.type)) && Array.isArray(questionData.options)
    ? JSON.stringify(questionData.options)
    : '';

export const buildSurveyResultsQuestionsCsvExport = (
  filteredQuestions: readonly SurveyResultsQuestionCsvExportRecord[] = [],
): string => {
  // i18n-ignore: CSV column names are a format other tools read
  const header =
    '"questionID","prompt","type","tags","options","voiceCredits","scale","singleSelect","maxSelections"\n';
  const csvRows = filteredQuestions.map((question) => {
    const tags = Array.isArray(question?.tags) ? question.tags.join(';') : '';
    const options = Array.isArray(question?.options) ? JSON.stringify(question.options) : '';
    return [
      quoteCsvCell(question?.id),
      quoteCsvCell(question?.prompt),
      quoteCsvCell(question?.type),
      quoteCsvCell(tags),
      quoteCsvCell(options),
      quoteCsvCell(question.type === 'quadratic' ? (question.voiceCredits ?? 99) : ''),
      // Without these, a 1-5 and a 0-10 rating, or pick-one and pick-three, read the same.
      quoteCsvCell(question.scale ? JSON.stringify(question.scale) : ''),
      quoteCsvCell(question.singleSelect),
      quoteCsvCell(question.maxSelections),
    ].join(',');
  });

  return header + csvRows.join('\n');
};

export const buildSurveyResultsResponsesCsvExport = ({
  aggregatorQuestionResponses = {},
  filteredResponses = [],
  networkQuestions = {},
  parseResponse = defaultParseResponseForCsv,
  surveyViewMode = '',
  viewMode = '',
}: SurveyResultsResponsesCsvExportArgs = {}): string => {
  const parsePort = typeof parseResponse === 'function' ? parseResponse : defaultParseResponseForCsv;
  const individual = viewMode === 'survey' && surveyViewMode === 'individuals';
  // i18n-ignore: CSV column names are a format other tools read
  const header =
    (individual
      ? 'responderAddress,questionID,questionPrompt,type,options'
      : 'questionID,questionPrompt,type,options,responderAddress') +
    ',importance,answer,answerHash,additionalComments,answerEncrypted,additionalEncrypted,additionalHash,timestamp,voiceCredits,conviction';
  const latest = new Map<string, SurveyResultsCsvLatestEntry>();
  const rows: string[] = [];

  const append = (record: SurveyResultsRecord, answer: SurveyResultsRecord, payload: unknown, bucket = '') => {
    const address = readResponderAddressForCsv(record.responder);
    const qid = bucket || getResponseQuestionIdForCsv(answer);
    const ms = getSurveyResponseAggregateTimestampMs(answer, payload || record);
    const key = address && qid ? String(address).trim().toLowerCase() + '|' + qid.toLowerCase() : '';
    const prev = latest.get(key);
    if (prev && ms < prev.ms) return;

    const question = readQuestionDataForCsv(networkQuestions, qid);
    // An answer its author cleared is not a row, as on the page; it still replaces the answer it cleared.
    if (!isCountableResultAnswer(question, answer)) {
      if (key) latest.set(key, { ms, row: null });
      return;
    }
    const columns: unknown[] = [
      qid,
      getResponseQuestionPromptForCsv(answer, question),
      getResponseQuestionTypeForCsv(answer, question),
      readQuestionOptionsForCsv(question),
    ];
    if (individual) columns.unshift(address);
    else columns.push(address);
    columns.push(
      getImportanceValueForCsv(answer),
      getResponseFieldValueForCsv(answer, 'answer', 'value'),
      getResponseFieldValueForCsv(answer, 'answer', 'hash'),
      getResponseFieldValueForCsv(answer, 'additional', 'value'),
      getResponseFieldValueForCsv(answer, 'answer', 'encrypted'),
      getResponseFieldValueForCsv(answer, 'additional', 'encrypted'),
      getResponseFieldValueForCsv(answer, 'additional', 'hash'),
      formatTsForCsv(pickTimestampMs(answer, payload, record)),
      question.type === 'quadratic' ? (question.voiceCredits ?? 99) : '',
      getConvictionValueForCsv(answer),
    );
    const row = columns.map(quoteResponseCsvCell).join(',');
    if (key) latest.set(key, { ms, row });
    else rows.push(row);
  };

  if (individual) {
    for (const item of Array.isArray(filteredResponses) ? filteredResponses : []) {
      const record = toSurveyResultsRecord(item);
      const payload = normalizeSurveyResponsePayloadByQuestionId(parsePort(record.response));
      if (!isSurveyResultsRecord(payload) || !Array.isArray(payload.responses)) continue;
      for (const answer of payload.responses) append(record, toSurveyResultsRecord(answer), payload);
    }
  } else {
    for (const [bucket, items] of Object.entries(toSurveyResultsRecord(aggregatorQuestionResponses))) {
      for (const record of getLatestParsedResultRows(items, parsePort)) {
        if (isSurveyResultsRecord(record.response)) append(record, record.response, null, bucket);
      }
    }
  }

  // Count data rows before adding a header. Quoted fields can contain newlines.
  for (const entry of latest.values()) if (entry.row !== null) rows.push(entry.row);
  if (!rows.length) return '';
  return header + '\n' + rows.join('\n');
};

/**
 * Each question's rows as the page counts them: a person's latest answer, unless they cleared it.
 * The rows themselves are left as stored.
 */
export const selectCountableResultRows = (
  aggregatorQuestionResponses: unknown,
  networkQuestions: unknown,
  parseResponse: (response: unknown) => unknown = defaultParseResponseForCsv,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(toSurveyResultsRecord(aggregatorQuestionResponses)).map(([bucket, items]) => {
      if (!Array.isArray(items)) return [bucket, items];
      const question = readQuestionDataForCsv(networkQuestions, bucket);
      const kept = new Set(
        getLatestParsedResultRows(
          items.map((row, index) => ({ ...toSurveyResultsRecord(row), exportIndex: index })),
          parseResponse,
        )
          .filter((row) => isCountableResultAnswer(question, row.response))
          .map((row) => (row as { exportIndex?: number }).exportIndex),
      );
      return [bucket, items.filter((_, index) => kept.has(index))];
    }),
  );

const buildCommonSurveyResultsJsonExport = ({
  counts = {},
  exportedAt = '',
  filteredQuestions = [],
  filterState = {},
  sessionSlug = '',
  surveyId = null,
  surveyTitle = '',
  surveyViewMode = '',
  viewMode = '',
}: SurveyResultsQuestionsJsonExportArgs = {}) => ({
  exportedAt,
  sessionSlug: String(sessionSlug || ''),
  viewMode,
  surveyViewMode,
  surveyId: surveyId || null,
  surveyTitle: surveyTitle || '',
  counts: {
    totalQuestions: counts.totalQuestions,
    filteredQuestions: counts.filteredQuestions,
    totalResponses: counts.totalResponses,
    filteredResponses: counts.filteredResponses,
  },
  filterState: filterState || {},
  filteredQuestions,
});

export const buildSurveyResultsQuestionsJsonExport = (args: SurveyResultsQuestionsJsonExportArgs = {}): string =>
  JSON.stringify(buildCommonSurveyResultsJsonExport(args), null, 2);

export const buildSurveyResultsResponsesJsonExport = ({
  filteredQuestionResponses = {},
  filteredResponses = [],
  ...args
}: SurveyResultsResponsesJsonExportArgs = {}): string =>
  JSON.stringify(
    {
      ...buildCommonSurveyResultsJsonExport(args),
      filteredQuestionResponses: filteredQuestionResponses || {},
      filteredResponses: filteredResponses || [],
    },
    null,
    2,
  );
