import { getShortenedSurveyID } from 'utilities/ui/displayHelpers.js';

import { buildSurveyResultsAlertMessagePatch } from './surveyResultsHelpers.js';
import {
  runSurveyResultsBrowserDownload,
  runSurveyResultsExportController,
  type SurveyResultsExportDownloadPort,
} from './surveyResultsExportController.js';
import {
  buildSurveyResultsQuestionsCsvExport,
  buildSurveyResultsQuestionsJsonExport,
  buildSurveyResultsExportBaseFileName,
  buildSurveyResultsResponsesCsvExport,
  buildSurveyResultsResponsesJsonExport,
  selectCountableResultRows,
} from './surveyResultsExportPlans.js';
import {
  buildSurveyResultsFilteredQuestionIdsForExport,
  buildSurveyResultsFilteredQuestionsForExport,
  type SurveyResultsQuestionExportRecord,
} from './surveyResultsExportRows.js';
import type { SurveyResultsResponseRecord } from './surveyResultsLockedFieldHelpers';
import { tr } from '../../utilities/i18n/translate';

type SurveyResultsDataExportRecord = Record<string, unknown>;

type SurveyResultsDataExportQuestionRecord = {
  id?: unknown;
  options?: unknown;
  prompt?: unknown;
  tags?: unknown;
  type?: unknown;
};

export type SurveyResultsDataExportState = SurveyResultsDataExportRecord & {
  alertMessage?: unknown;
  exportType?: unknown;
  filterState?: unknown;
  filteredResponsesCount?: unknown;
  sbtFilteredAggregatorQuestionResponses?: unknown;
  sbtFilteredResponses?: unknown;
  surveyId?: unknown;
  surveyTitle?: unknown;
  surveyViewMode?: unknown;
  totalQuestionsCount?: unknown;
  totalResponsesCount?: unknown;
  viewMode?: unknown;
};

export type SurveyResultsDataExportRuntime = {
  downloadCSV: () => void;
  generateQuestionsCSV: () => string;
  generateQuestionsJSON: () => string;
  generateResponsesCSV: () => string;
  generateResultsJSON: () => string;
  getExportBaseFileName: (exportType?: unknown) => string;
  getFilteredQuestionIdsForExport: () => string[];
  getFilteredQuestionsForExport: () => SurveyResultsQuestionExportRecord[];
};

export type SurveyResultsDataExportRuntimeArgs = {
  applyStatePatch: (patch: SurveyResultsDataExportRecord) => void;
  downloadFile?: SurveyResultsExportDownloadPort;
  getEffectiveSlug: () => string;
  getNetworkQuestionsForCurrentContext: () => unknown;
  getState: () => SurveyResultsDataExportState;
  hasEffectiveNetworkId: () => boolean;
  nowIso?: () => string;
  parseResponse: (response: unknown) => SurveyResultsResponseRecord | null;
};

const NETWORK_UNAVAILABLE_EXPORT_MESSAGE = tr('Network not available for fetching question data.');
const NO_FILTERED_QUESTIONS_EXPORT_MESSAGE = tr('No filtered questions to export.');

const toRecord = (value: unknown): SurveyResultsDataExportRecord =>
  value && typeof value === 'object' ? (value as SurveyResultsDataExportRecord) : {};

const toQuestionRecordMap = (value: unknown): Record<string, SurveyResultsDataExportQuestionRecord | undefined> =>
  toRecord(value) as Record<string, SurveyResultsDataExportQuestionRecord | undefined>;

const buildDownloadTimestamp = (nowIso: () => string): string => nowIso().replace(/[:.-]/g, '_');

export const createSurveyResultsDataExportRuntime = ({
  applyStatePatch,
  downloadFile = runSurveyResultsBrowserDownload,
  getEffectiveSlug,
  getNetworkQuestionsForCurrentContext,
  getState,
  hasEffectiveNetworkId,
  nowIso = () => new Date().toISOString(),
  parseResponse,
}: SurveyResultsDataExportRuntimeArgs): SurveyResultsDataExportRuntime => {
  const setAlertMessage = (message: string): void => {
    applyStatePatch(buildSurveyResultsAlertMessagePatch(message));
  };

  const getFilteredQuestionIdsForExport = (): string[] =>
    buildSurveyResultsFilteredQuestionIdsForExport(toRecord(getState().sbtFilteredAggregatorQuestionResponses));

  const getFilteredQuestionsForExport = (): SurveyResultsQuestionExportRecord[] =>
    buildSurveyResultsFilteredQuestionsForExport({
      networkQuestions: toQuestionRecordMap(getNetworkQuestionsForCurrentContext()),
      questionIds: getFilteredQuestionIdsForExport(),
    });

  const generateResponsesCSV = (): string => {
    const state = getState();

    if (!hasEffectiveNetworkId()) {
      setAlertMessage(NETWORK_UNAVAILABLE_EXPORT_MESSAGE);
      return '';
    }

    return buildSurveyResultsResponsesCsvExport({
      aggregatorQuestionResponses: state.sbtFilteredAggregatorQuestionResponses,
      filteredResponses: state.sbtFilteredResponses,
      networkQuestions: getNetworkQuestionsForCurrentContext(),
      parseResponse,
      surveyViewMode: state.surveyViewMode,
      viewMode: state.viewMode,
    });
  };

  const jsonSnapshot = (state: SurveyResultsDataExportState) => {
    const filteredQuestions = getFilteredQuestionsForExport();
    return {
      counts: {
        totalQuestions: state.totalQuestionsCount,
        filteredQuestions: filteredQuestions.length,
        totalResponses: state.totalResponsesCount,
        filteredResponses: state.filteredResponsesCount,
      },
      exportedAt: nowIso(),
      filteredQuestions,
      filterState: state.filterState || {},
      sessionSlug: getEffectiveSlug() || '',
      surveyId: state.viewMode === 'survey' ? state.surveyId || null : null,
      surveyTitle: state.viewMode === 'survey' ? state.surveyTitle || '' : '',
      surveyViewMode: state.surveyViewMode,
      viewMode: state.viewMode,
    };
  };

  const generateResultsJSON = (): string => {
    const state = getState();
    return buildSurveyResultsResponsesJsonExport({
      ...jsonSnapshot(state),
      // As the page and the CSV: a person's latest answer to each question, unless they cleared it.
      filteredQuestionResponses: selectCountableResultRows(
        state.sbtFilteredAggregatorQuestionResponses,
        getNetworkQuestionsForCurrentContext(),
        parseResponse,
      ),
      filteredResponses: state.viewMode === 'survey' ? state.sbtFilteredResponses || [] : [],
    });
  };

  const generateQuestionsJSON = (): string => buildSurveyResultsQuestionsJsonExport(jsonSnapshot(getState()));

  const generateQuestionsCSV = (): string => {
    if (!hasEffectiveNetworkId()) {
      setAlertMessage(NETWORK_UNAVAILABLE_EXPORT_MESSAGE);
      return '';
    }

    const filteredQuestions = getFilteredQuestionsForExport();
    if (!filteredQuestions.length) {
      setAlertMessage(NO_FILTERED_QUESTIONS_EXPORT_MESSAGE);
      return '';
    }

    return buildSurveyResultsQuestionsCsvExport(filteredQuestions);
  };

  const getExportBaseFileName = (exportType: unknown = getState().exportType): string => {
    const state = getState();
    const surveyId = String(state.surveyId || '');
    const surveyIdShort = surveyId ? getShortenedSurveyID(surveyId, false, null, true) : 'all';
    return buildSurveyResultsExportBaseFileName({
      exportType,
      surveyIdShort,
      viewMode: state.viewMode,
    });
  };

  const downloadCSV = (): void => {
    const state = getState();
    const exportType = state.exportType;
    const timestamp = buildDownloadTimestamp(nowIso);
    const baseFileName = getExportBaseFileName(exportType);
    runSurveyResultsExportController({
      baseFileName,
      downloadFile,
      exportType,
      generators: {
        'questions-csv': generateQuestionsCSV,
        'questions-json': generateQuestionsJSON,
        'questions-responses-csv': generateResponsesCSV,
        'questions-responses-json': generateResultsJSON,
      },
      getCurrentAlertMessage: () => getState().alertMessage,
      onAlertMessage: setAlertMessage,
      timestamp,
    });
  };

  return {
    downloadCSV,
    generateQuestionsCSV,
    generateQuestionsJSON,
    generateResponsesCSV,
    generateResultsJSON,
    getExportBaseFileName,
    getFilteredQuestionIdsForExport,
    getFilteredQuestionsForExport,
  };
};
