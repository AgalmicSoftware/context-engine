import { hasActiveSbtFilterState } from '../SBTs/sbtFilterSelectionHelpers';
import { isDemoSessionSlug } from '../../utilities/session/demoSessionSlugs.js';
import { normalizeSessionSlug } from '../../utilities/session/sessionNaming.js';
import { isResponseAllowedForSessionSlug } from '../../utilities/session/responseSessionScope.js';
import { getWorkerCanonicalCacheReader } from '../../utilities/survey/workerCanonicalCacheReader';
import { readSurveyResultsLatestBlock, normalizeSurveyResultsBlockNumber } from './surveyResultsBlockNumbers.js';
import {
  buildSurveyResultsEmptySurveyModePatch,
  buildSurveyResultsFilteredQuestionModeHydratedPatch,
  buildSurveyResultsIndividualResponseAggregator,
  selectSurveyResponses,
  buildSurveyResultsSurveyModeHydratedPatch,
  buildSurveyResultsUnfilteredQuestionModeHydratedPatch,
  buildSurveyRespondersPayloadRefSignature,
  buildSurveyRespondersSignature,
  countQuestionModeResponses,
  getSurveyResponseAggregateTimestampMs,
  getSurveyResponseQuestionId,
  hasAnyCountableSurveyAnswer,
  normalizeSurveyResponsePayloadByQuestionId,
  type SurveyResultsAggregateRow,
  type SurveyResultsSurveyResponsePayload,
} from './surveyResultsHelpers.js';
import { buildSimulatedDemoResultsNetworkData } from './surveyPolisDemoResultsData.js';
import { normalizeSurveyResultsQuestionModeCache } from './surveyResultsQuestionModeCacheNormalizationController';
import { resolveNetBucketReadOnly, unifyAggregatorWithAllQuestionIDs } from './surveyResultsRuntimeHelpers';
import type { SurveyResultsProps, SurveyResultsState } from './SurveyResults';
import type {
  SurveyResultsQuestionRecord,
  SurveyResultsQuestionResponsesByQuestion,
  SurveyResultsQuestionResponsesByResponder,
  SurveyResultsScopedQuestionNetworkData,
} from './surveyResultsQuestionNetworkReadController';

type SurveyResultsRecord = Record<string, unknown>;

const DEMO_POLIS_DATA_SOURCE = 'demo-polis-data';

const normalizeQuestionModeKey = (value: unknown): string =>
  String(value || '')
    .trim()
    .toLowerCase();

const cloneDisplayRecord = (value: unknown): unknown => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as SurveyResultsRecord;
  const answer = record.answer;
  const additional = record.additional;
  const scale = record.scale;
  return {
    ...record,
    ...(answer && typeof answer === 'object' && !Array.isArray(answer)
      ? { answer: { ...(answer as SurveyResultsRecord) } }
      : {}),
    ...(additional && typeof additional === 'object' && !Array.isArray(additional)
      ? { additional: { ...(additional as SurveyResultsRecord) } }
      : {}),
    ...(scale && typeof scale === 'object' && !Array.isArray(scale)
      ? { scale: { ...(scale as SurveyResultsRecord) } }
      : {}),
    ...(Array.isArray(record.options) ? { options: [...record.options] } : {}),
  };
};

const buildFixtureResponseKey = (questionId: unknown, responder: unknown): string =>
  `${normalizeQuestionModeKey(questionId)}::${normalizeQuestionModeKey(responder)}`;

type SurveyResultsSurveyBucketRecord = SurveyResultsRecord & {
  surveyResponses?: Record<string, SurveyResultsRecord>;
  surveyResponsesLatestBlock?: unknown;
  surveys?: Record<
    string,
    SurveyResultsRecord & {
      documentURLs?: unknown;
      questionIDs?: unknown;
      title?: string;
    }
  >;
  surveysLatestBlock?: unknown;
};

type SurveyResultsResponseListEntry = SurveyResultsRecord & {
  response?: (SurveyResultsRecord & { responses?: SurveyResultsRecord[] }) | null;
  responder: string;
  surveyId?: unknown;
};

export type SurveyResultsHydrationInstance = {
  _surveyModeSourceCacheNonce: number;
  _surveyModeSourceCoarseSignature: string;
  _surveyModeSourcePayloadRefSignature: string;
  _surveyModeSourceSignature: string;
  _surveysCacheChangeNonce: number;
};

export type SurveyResultsHydrationPorts = {
  applyStatePatch: (patch: unknown, afterApply?: () => void) => void;
  getCacheScope?: () => string;
  getEffectiveSlug: () => string;
  getHiddenQuestionIds: () => Set<string>;
  getNetworkQuestionsForCurrentContext: () => Record<string, SurveyResultsRecord>;
  getProps: () => SurveyResultsProps;
  getScopedQuestionNetworkData: (viewMode?: unknown) => Promise<SurveyResultsScopedQuestionNetworkData>;
  getState: () => SurveyResultsState;
  logWarn: (...args: unknown[]) => void;
  parseResponse: <T>(responseData: T) => T | SurveyResultsRecord | null;
  readSurveyCache: (slug: string) => Promise<unknown>;
  readSurveyCacheSync: (slug: string) => unknown;
  reapplyQuestionFilters: () => void;
};

export type SurveyResultsHydrationRuntimeArgs = {
  instance: SurveyResultsHydrationInstance;
  ports: SurveyResultsHydrationPorts;
};

export const fetchSurveyResultsSurveyModeResponses = async ({
  instance,
  ports,
}: SurveyResultsHydrationRuntimeArgs): Promise<void> => {
  const state = ports.getState();
  const currentSurveyID = state.surveyId ? state.surveyId.toLowerCase() : null;
  const slug = ports.getEffectiveSlug();
  const props = ports.getProps();
  const netIdStr = ports.getCacheScope?.() || String(props.network?.id ?? props.networkChainId ?? '');
  const startedSignature = instance._surveyModeSourceSignature;

  let surveysCache = (ports.readSurveyCacheSync(slug) || {}) as SurveyResultsRecord;
  if (!surveysCache || Object.keys(surveysCache).length === 0) {
    surveysCache = ((await ports.readSurveyCache(slug)) || {}) as SurveyResultsRecord;
  }
  const current = ports.getState();
  if (
    current.viewMode !== 'survey' ||
    (current.surveyId?.toLowerCase() || null) !== currentSurveyID ||
    ports.getEffectiveSlug() !== slug ||
    instance._surveyModeSourceSignature !== startedSignature
  )
    return;

  const hasSurveyNetCache = !!(surveysCache && typeof surveysCache === 'object' && surveysCache[netIdStr] != null);
  const surveyNetCache = resolveNetBucketReadOnly(
    surveysCache,
    netIdStr,
    null,
  ) as SurveyResultsSurveyBucketRecord | null;

  if (!hasSurveyNetCache || !surveyNetCache) {
    // Nothing cached for this reader, as after signing out drops a Worker session's copy, so the
    // last reader's survey leaves the screen. A hydration that finished during the read stands.
    const missingSignature = `${slug}|${netIdStr}|${currentSurveyID || ''}|__missing__`;
    if (startedSignature === missingSignature) return;
    instance._surveyModeSourceSignature = missingSignature;
    instance._surveyModeSourceCoarseSignature = missingSignature;
    instance._surveyModeSourcePayloadRefSignature = '';
    instance._surveyModeSourceCacheNonce = Number(instance._surveysCacheChangeNonce || 0);
    ports.applyStatePatch({ ...buildSurveyResultsEmptySurveyModePatch(), surveyResultsHydrated: false });
    return;
  }

  if (!currentSurveyID) {
    const emptySignature = `${slug}|${netIdStr}|__none__`;
    if (instance._surveyModeSourceSignature === emptySignature) {
      return;
    }
    instance._surveyModeSourceSignature = emptySignature;
    instance._surveyModeSourceCoarseSignature = emptySignature;
    instance._surveyModeSourcePayloadRefSignature = '';
    instance._surveyModeSourceCacheNonce = Number(instance._surveysCacheChangeNonce || 0);
    ports.applyStatePatch(buildSurveyResultsEmptySurveyModePatch());
    return;
  }

  const srMap = surveyNetCache.surveyResponses?.[currentSurveyID] || {};
  const allResponders = Object.keys(srMap);
  const networkQuestions = ports.getNetworkQuestionsForCurrentContext();
  // An answer row carries its own prompt, so a hidden question's rows go here, not just its metadata.
  const hiddenQuestionIds = ports.getHiddenQuestionIds();
  const questionIDsInSurvey: string[] = (
    Array.isArray(surveyNetCache?.surveys?.[currentSurveyID]?.questionIDs)
      ? (surveyNetCache.surveys[currentSurveyID].questionIDs as string[])
      : []
  ).filter((qid) => !hiddenQuestionIds.has(String(qid || '').toLowerCase()));
  const questionIdsSignature = questionIDsInSurvey.map((qid) => String(qid || '').toLowerCase()).join('|');
  const surveyResponsesLatestBlock = readSurveyResultsLatestBlock(
    surveyNetCache?.surveyResponsesLatestBlock,
    currentSurveyID,
  );
  const surveyDefinitionLatestBlock = normalizeSurveyResultsBlockNumber(surveyNetCache?.surveysLatestBlock);
  const surveyCacheChangeNonce = Number(instance._surveysCacheChangeNonce || 0);
  const latestProps = ports.getProps();
  const questionCacheReadySignal = latestProps.isQuestionCacheReady ? 1 : 0;
  const payloadRefSignature = buildSurveyRespondersPayloadRefSignature(srMap);
  const coarseSourceSignature = [
    slug,
    netIdStr,
    currentSurveyID,
    questionCacheReadySignal,
    surveyResponsesLatestBlock,
    surveyDefinitionLatestBlock,
    allResponders.length,
    questionIdsSignature,
    [...hiddenQuestionIds].sort().join(','),
  ].join('::');
  const respondersSignature = buildSurveyRespondersSignature(srMap);

  let foundTitle = '';
  let foundDocURLs: string[] = [];
  if (surveyNetCache?.surveys?.[currentSurveyID]) {
    // Uploaded metadata is untrusted; non-string values would break the header render.
    const { documentURLs, title } = surveyNetCache.surveys[currentSurveyID];
    foundTitle = typeof title === 'string' ? title : '';
    foundDocURLs = Array.isArray(documentURLs)
      ? documentURLs.filter((url): url is string => typeof url === 'string' && url.trim() !== '')
      : [];
  }
  // An account change relocks decrypted titles and links in storage, maybe after this view re-read the cache
  // for the new reader, so the reader and the text shown are both part of what must match.
  const metadataSignature = JSON.stringify([getWorkerCanonicalCacheReader(), foundTitle, foundDocURLs]);
  const sourceSignature = [coarseSourceSignature, respondersSignature, metadataSignature].join('::');
  if (instance._surveyModeSourceSignature === sourceSignature) {
    instance._surveyModeSourceCoarseSignature = coarseSourceSignature;
    instance._surveyModeSourcePayloadRefSignature = payloadRefSignature;
    instance._surveyModeSourceCacheNonce = surveyCacheChangeNonce;
    return;
  }
  instance._surveyModeSourceCoarseSignature = coarseSourceSignature;
  instance._surveyModeSourcePayloadRefSignature = payloadRefSignature;
  instance._surveyModeSourceCacheNonce = surveyCacheChangeNonce;
  instance._surveyModeSourceSignature = sourceSignature;

  const aggregatorMap: Record<string, SurveyResultsAggregateRow[]> = {};
  const rawResponses: SurveyResultsResponseListEntry[] = [];
  allResponders.forEach((responder) => {
    const responderLower = String(responder || '').toLowerCase();
    const parsedResp = normalizeSurveyResponsePayloadByQuestionId(
      ports.parseResponse(srMap[responder]),
    ) as SurveyResultsSurveyResponsePayload | null;
    const rawResp =
      parsedResp && Array.isArray(parsedResp.responses)
        ? {
            ...parsedResp,
            responses: parsedResp.responses.filter((ans) => !hiddenQuestionIds.has(getSurveyResponseQuestionId(ans))),
          }
        : parsedResp;
    if (!hasAnyCountableSurveyAnswer(rawResp, networkQuestions)) return;
    rawResponses.push({
      responder: responderLower,
      surveyId: currentSurveyID,
      response: rawResp as SurveyResultsResponseListEntry['response'],
    });
    if (!rawResp || !Array.isArray(rawResp.responses)) return;
    rawResp.responses.forEach((ans: SurveyResultsRecord) => {
      const qIdL = getSurveyResponseQuestionId(ans);
      if (!qIdL) return;
      if (!aggregatorMap[qIdL]) aggregatorMap[qIdL] = [];
      aggregatorMap[qIdL].push({
        responder: responderLower,
        questionId: qIdL,
        response: ans,
        timestamp: getSurveyResponseAggregateTimestampMs(ans, rawResp),
      });
    });
  });
  const totalRespondersCount = rawResponses.length;
  const finalAggregator = unifyAggregatorWithAllQuestionIDs(aggregatorMap, questionIDsInSurvey);
  const totalQCount = Object.keys(finalAggregator).length;
  // SBTFilter will reapply to the new source. Until then, refresh only pairs it
  // already selected so a cache update cannot briefly export the whole survey.
  const hasSelection = hasActiveSbtFilterState(current.filterState?.sbtFilter);
  const visible = hasSelection
    ? selectSurveyResponses(rawResponses, current.sbtFilteredAggregatorQuestionResponses || {})
    : rawResponses;
  const visibleByQuestion = hasSelection ? buildSurveyResultsIndividualResponseAggregator(visible) : finalAggregator;

  ports.applyStatePatch(
    buildSurveyResultsSurveyModeHydratedPatch({
      aggregateQuestionResponses: finalAggregator,
      filteredResponsesCount: visible.length,
      responses: rawResponses,
      sbtFilteredAggregatorQuestionResponses: visibleByQuestion,
      sbtFilteredResponses: visible,
      surveyDocumentURLs: foundDocURLs,
      surveyTitle: foundTitle,
      totalQuestionsCount: totalQCount,
      totalResponsesCount: totalRespondersCount,
    }),
  );
};

export const fetchSurveyResultsQuestionModeResponses = async ({
  ports,
}: SurveyResultsHydrationRuntimeArgs): Promise<void> => {
  const props = ports.getProps();
  const netIdStr = ports.getCacheScope?.() || String(props.network?.id ?? props.networkChainId ?? '');
  if (!netIdStr) return;
  const effectiveSlug = ports.getEffectiveSlug();
  const questionNetCache = await ports.getScopedQuestionNetworkData('questions');
  if (ports.getState().viewMode !== 'questions' || ports.getEffectiveSlug() !== effectiveSlug) return;
  const strictQuestionResponseSlug = isDemoSessionSlug(effectiveSlug) ? effectiveSlug : '';
  const normalizedQuestionModeCache = normalizeSurveyResultsQuestionModeCache({
    ports: {
      isDemoPolisFixtureResponse: (responseData) =>
        !!responseData &&
        typeof responseData === 'object' &&
        (responseData as SurveyResultsRecord).source === 'demo-polis-data',
      isResponseAllowedForSessionSlug,
      parseResponse: ports.parseResponse,
    },
    questionResponses: questionNetCache?.questionResponses || {},
    questions: questionNetCache?.questions || {},
    requiredSessionSlug: normalizeSessionSlug(strictQuestionResponseSlug),
  });
  // These maps are display-owned copies. Fixture rows are added only after
  // cache normalization has removed every cache-sourced demo row.
  const partialQR: SurveyResultsQuestionResponsesByQuestion = Object.fromEntries(
    Object.entries(normalizedQuestionModeCache.questionResponses).map(([questionId, responders]) => [
      questionId,
      { ...(responders || {}) },
    ]),
  );
  const allQuestions = Object.fromEntries(
    Object.entries(normalizedQuestionModeCache.questions).map(([questionId, question]) => [
      questionId,
      cloneDisplayRecord(question),
    ]),
  ) as Record<string, SurveyResultsQuestionRecord>;
  const aggregatorMap: Record<string, unknown> = {};
  const simulatedFixtureResponseKeys = new Set<string>();
  const simulatedDemoNetworkData = buildSimulatedDemoResultsNetworkData(effectiveSlug);

  if (simulatedDemoNetworkData) {
    Object.entries(simulatedDemoNetworkData.questions || {}).forEach(([rawQuestionId, question]) => {
      const questionId = normalizeQuestionModeKey(rawQuestionId || question?.id);
      if (!questionId || Object.prototype.hasOwnProperty.call(allQuestions, questionId)) return;
      allQuestions[questionId] = cloneDisplayRecord(question) as SurveyResultsQuestionRecord;
    });

    Object.entries(simulatedDemoNetworkData.questionResponses || {}).forEach(([rawQuestionId, responders]) => {
      const questionId = normalizeQuestionModeKey(rawQuestionId);
      if (!questionId || !responders || typeof responders !== 'object') return;
      const mergedResponders = { ...(partialQR[questionId] || {}) };
      const existingResponderIds = new Set(Object.keys(mergedResponders).map(normalizeQuestionModeKey));

      Object.entries(responders).forEach(([rawResponder, response]) => {
        const responder = normalizeQuestionModeKey(rawResponder);
        if (!responder || existingResponderIds.has(responder)) return;
        mergedResponders[responder] = cloneDisplayRecord(response);
        existingResponderIds.add(responder);
        simulatedFixtureResponseKeys.add(buildFixtureResponseKey(questionId, responder));
      });
      if (Object.keys(mergedResponders).length > 0) partialQR[questionId] = mergedResponders;
    });
  }

  Object.keys(partialQR).forEach((qId) => {
    const lowerQ = qId.toLowerCase();
    aggregatorMap[lowerQ] = aggregatorMap[lowerQ] || {};
    const respondersMap: SurveyResultsQuestionResponsesByResponder = partialQR[qId] || {};

    Object.keys(respondersMap).forEach((rAddr) => {
      const rData = respondersMap[rAddr];
      const parsed = ports.parseResponse(rData) as SurveyResultsRecord | null;
      if (
        parsed &&
        parsed.source === DEMO_POLIS_DATA_SOURCE &&
        !simulatedFixtureResponseKeys.has(buildFixtureResponseKey(lowerQ, rAddr))
      ) {
        return;
      }
      if (parsed) {
        if (!Array.isArray(aggregatorMap[lowerQ])) {
          aggregatorMap[lowerQ] = [];
        }
        (aggregatorMap[lowerQ] as SurveyResultsAggregateRow[]).push({
          responder: rAddr.toLowerCase(),
          questionId: lowerQ,
          response: parsed,
          timestamp: parsed.timeStamp || 0,
        });
      }
    });
  });

  const knownQIDs = Object.keys(allQuestions);
  const finalAggregator = unifyAggregatorWithAllQuestionIDs(aggregatorMap as Record<string, unknown[]>, knownQIDs);
  const totalQ = Object.keys(finalAggregator).length;
  const totalResponseCount = countQuestionModeResponses(finalAggregator, allQuestions);
  const initialFilteredCount = totalResponseCount;
  const state = ports.getState();

  if (state.isFilterActive) {
    ports.applyStatePatch(
      buildSurveyResultsFilteredQuestionModeHydratedPatch({
        aggregatorQuestionResponses: finalAggregator,
        currentFilteredQuestionsCount: state.filteredQuestionsCount,
        currentFilteredResponsesCount: state.filteredResponsesCount,
        initialFilteredCount,
        questionResponses: partialQR,
        sbtFilteredAggregatorQuestionResponses: state.sbtFilteredAggregatorQuestionResponses,
        totalQuestionsCount: totalQ,
        totalResponsesCount: totalResponseCount,
      }),
      () => {
        try {
          ports.reapplyQuestionFilters();
        } catch (e) {
          ports.logWarn('SurveyResults: fallback', e);
        }
      },
    );
  } else {
    ports.applyStatePatch(
      buildSurveyResultsUnfilteredQuestionModeHydratedPatch({
        aggregatorQuestionResponses: finalAggregator,
        filteredResponsesCount: initialFilteredCount,
        questionResponses: partialQR,
        totalQuestionsCount: totalQ,
        totalResponsesCount: totalResponseCount,
      }),
    );
  }
};
