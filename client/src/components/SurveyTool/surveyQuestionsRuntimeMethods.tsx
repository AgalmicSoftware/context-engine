import type { ResponseValuesEqual } from './responseValueEquality';
import { createLazyPoseidonHasher } from '../../utilities/crypto/poseidonHasher.js';
import type {
  SurveyQuestionsLegacyRecord,
  SurveyQuestionsLegacyValue,
  SurveyQuestionsProps,
  SurveyQuestionsState,
} from './surveyQuestionsTypes.js';
import { createSurveyQuestionsDataRuntime } from './surveyQuestionsDataRuntime.js';
import { createSurveyQuestionsDraftPersistenceRuntime } from './surveyQuestionsDraftPersistenceRuntime.js';
import { createSurveyQuestionsDecryptRuntime } from './surveyQuestionsDecryptRuntime.js';
import { createSurveyQuestionsEditDiffRuntime } from './surveyQuestionsEditDiffRuntime.js';
import { createSurveyQuestionsGateAudienceRuntime } from './surveyQuestionsGateAudienceRuntime.js';
import { createSurveyQuestionsJsonRuntime } from './surveyQuestionsJsonRuntime.js';
import { createSurveyQuestionsLockAudienceRuntime } from './surveyQuestionsLockAudienceRuntime.js';
import { createSurveyQuestionsLockedGateRuntime } from './surveyQuestionsLockedGateRuntime.js';
import { createSurveyQuestionsProgressRuntime } from './surveyQuestionsProgressRuntime.js';
import { createSurveyQuestionsPromptMetadataRuntime } from './surveyQuestionsPromptMetadataRuntime.js';
import { createSurveyQuestionsQuestionDisplayRuntime } from './surveyQuestionsQuestionDisplayRuntime.js';
import { createSurveyQuestionsResponseEditingRuntime } from './surveyQuestionsResponseEditingRuntime.js';
import { createSurveyQuestionsResponseGatePolicyRuntime } from './surveyQuestionsResponseGatePolicyRuntime.js';
import { createSurveyQuestionsResponseStateRuntime } from './surveyQuestionsResponseStateRuntime.js';
import { createSurveyQuestionsRenderRuntime } from './surveyQuestionsRenderRuntime.js';
import { createSurveyQuestionsRenderedHydrationRuntime } from './surveyQuestionsRenderedHydrationRuntime.js';
import { createSurveyQuestionsRouteRuntime } from './surveyQuestionsRouteRuntime.js';
import { createSurveyQuestionsSubmitRuntime } from './surveyQuestionsSubmitRuntime.js';
import { createSurveyQuestionsRuntimeStateRuntime } from './surveyQuestionsRuntimeStateRuntime.js';
import { readQuestionsCache } from './surveyToolCacheState.js';
import { resolveQuestionReadCacheContext } from './surveyToolScope.js';
import { resolveEditableQuestionList } from './surveyToolResponsePayloadController.js';
import { validateNoLockedPlaintextInPayload } from '../../utilities/arweave/noLeakPayloads';
import { UPLOAD_IN_PROGRESS } from '../../utilities/worker/coordinatorRetry';
import { tr } from '../../utilities/i18n/translate';

// A Submit some of whose answers stored, while the Worker is still storing another: nothing failed, so it is not
// put as "didn't save". Pressing Submit again replays that answer's request id. Kept short for the Submit button.
export const PARTIAL_UPLOAD_IN_PROGRESS_MESSAGE = tr('Still saving some answers. Submit in a minute.');

export type SurveyQuestionsRuntimeMethods = SurveyQuestionsLegacyRecord;

export const createSurveyQuestionsRuntimeMethods = (
  context: SurveyQuestionsLegacyRecord,
): SurveyQuestionsRuntimeMethods => {
  const {
    GATE_SBT_HYDRATION_RETRY_MS,
    applyQuestionDecryptCompletionStatusHelper,
    applyQuestionDecryptFailureStatusHelper,
    applySurveyDecryptStaleStatusHelper,
    buildAutoDecryptAttemptedState,
    buildAutoDecryptDisabledState,
    buildAutoDecryptToggleState,
    buildClearedDecryptingByKeyState,
    buildDecryptEditFailureState,
    buildDecryptEditStartState,
    buildDisplayAnswerModeState,
    buildEditingResponseModeState,
    buildHasherState,
    buildInitialStandaloneResponseState,
    buildInitialSurveyResponseState,
    buildJsonPreviewState,
    buildPrefillQueuedAfterCacheState,
    buildQuestionIdScopeSignature,
    buildQuestionPoolResponseMergeState,
    buildRatingEnvelopeQidSetFromUserAnswers,
    buildRenderedIdsSignature,
    buildResponseLoadingResetState,
    buildStandaloneAuthResetState,
    buildSubmitPreparationErrorState,
    buildSurveyAccountViewResetState,
    buildSurveyChangedResetState,
    buildSurveyDecryptAttemptSourceInputsHelper,
    buildSurveyResponseMergeState,
    buildSurveysResponseStatePatch,
    buildViewingResponseModeState,
    bumpSurveyPerfCounter,
    clearManagedTimeouts,
    clearSingleQuestionBootstrapRetry,
    computePendingEditStats,
    cryptoUtils,
    engine,
    ensureIdentifierHash,
    ethers,
    executeSurveyExitEditing,
    filterChangedResponsesForSubmit,
    getConvictionFromResponse,
    getImportanceFromResponse,
    getPendingSingleQuestionBootstrapRetryAttempt,
    getRuntimeStrategy,
    getSessionSlugHintFromProps,
    getSessionSlugPinnedFromProps,
    getStrictSessionConfigBySlug,
    getViewedResponseOverrideForQuestionHelper,
    hasMeaningfulFieldValue,
    inst,
    invalidateResponseHydrationRuns,
    isAutoDecryptBlocked,
    normalizeQuestionIdKey,
    normalizeSessionSlugValue,
    normalizeSubmitReceipt,
    resolveSurveySubmitSessionTarget,
    processRatingEnvelopesForSubmit,
    propsRef,
    resolveDecryptSurveyIdHelper,
    resolveEffectiveSlug,
    resolveSlugForIds,
    resolveSubmittedCacheWriteContext,
    resolveSurveyToolResponseGateSessionContext,
    sessionRegistryReadsPort,
    setManagedTimeout,
    setResponseHydrationState,
    setState,
    shouldRetryMaskedQuestionRefresh,
    startQuestionDecryptAttemptStatusHelper,
    stateRef,
    surveyLog,
    surveyResponseSubmitPort,
    updateSubmittedSinceLastEdit,
    utils,
    verifyEncryptionIntegrity,
    writeSubmittedResponsesToLocalCachesHelper,
  } = context;

  const {
    shouldUseAnimationFrameForAutoDecryptSweep,
    clearAutoDecryptSweepScheduling,
    flushQueuedAutoDecryptVisibleSweep,
    queueAutoDecryptVisibleSweep,
    buildAutoDecryptMaskedFieldSignature,
    buildDecryptContextSnapshot,
    buildDecryptContextKey,
    isDecryptContextCurrent,
    canUpdateStateForAsyncSnapshot,
    startSurveyDecryptAttempt,
    canUpdateSurveyDecryptAttempt,
    finishSurveyDecryptAttempt,
    registerQuestionDecryptBusyTokens,
    clearQuestionDecryptBusyTokens,
    ownsQuestionDecryptBusyTokens,
    buildQuestionDecryptOwnedClearState,
    buildQuestionDecryptStaleState,
    buildQuestionDecryptFailureStateForAttempt,
    buildDecryptTaskKey,
    getQuestionFieldTaskKey,
    isQuestionFieldBusy,
    getQuestionFieldDecryptSelection,
    decryptQuestionRatingEnvelopes,
    decryptQuestionRatingEnvelopeMap,
    buildQuestionDecryptExecutionContext,
    buildSurveyDecryptExecutionContext,
    buildViewedResponseDecryptSuccessState,
    buildSelfQuestionDecryptSuccessState,
    buildSurveyDecryptSuccessState,
    syncDecryptedQuestionIntoBaseline,
    mergeLatestEncryptedQuestionFields,
    mergeQuestionResponseOverrideIntoDecryptSlice,
    buildSurveyDecryptSourceState,
    hydrateLatestQuestionDecryptState,
    prepareViewedQuestionDecryptState,
    prepareSelfQuestionDecryptState,
    resolveLatestSurveyDecryptResponse,
    prepareSurveyDecryptAttempt,
    resolveQuestionDecryptHandlingMode,
    prepareQuestionDecryptAttempt,
    finalizeQuestionDecryptAttempt,
    finalizeSurveyDecryptAttempt,
    normalizeBulkDecryptedSliceForSurveyState,
    mergeQuestionRatingEnvelopeState,
    buildQuestionDecryptStartState,
    buildQuestionDecryptFailureState,
    buildViewedResponseDecryptBaseline,
    buildSelfQuestionDecryptBaseline,
    normalizeSingleQuestionViewedResponse,
    runDedupedDecryptTask,
  } = createSurveyQuestionsDecryptRuntime({
    ...context,
    deepClone: (value: SurveyQuestionsLegacyValue) => deepClone(value),
    buildSliceFromUserAnswers: (
      userAnswers: SurveyQuestionsLegacyValue,
      prevSlice: SurveyQuestionsLegacyValue = null,
    ) => buildSliceFromUserAnswers(userAnswers, prevSlice),
    getLatestQuestionResponse: (
      responder: SurveyQuestionsLegacyValue,
      questionId: SurveyQuestionsLegacyValue,
      networkID: SurveyQuestionsLegacyValue,
      questionsCache: SurveyQuestionsLegacyValue,
    ) => getLatestQuestionResponse(responder, questionId, networkID, questionsCache),
    getSurveyResponse: (responderAddress: SurveyQuestionsLegacyValue, surveyID: SurveyQuestionsLegacyValue) =>
      getSurveyResponse(responderAddress, surveyID),
    getViewedResponseOverrideForQuestion: (questionId: SurveyQuestionsLegacyValue) =>
      getViewedResponseOverrideForQuestion(questionId),
    maybeAutoDecryptVisibleFields: () => maybeAutoDecryptVisibleFields(),
    resolveDecryptSurveyId: (
      baselineForDecrypt: SurveyQuestionsLegacyValue,
      questionId: SurveyQuestionsLegacyValue = null,
    ) => resolveDecryptSurveyId(baselineForDecrypt, questionId),
  });

  const clearGateSbtHydrationRetry = () => {
    if (!inst._gateSbtHydrationRetryTimer) return;
    clearTimeout(inst._gateSbtHydrationRetryTimer);
    inst._transientTimeouts.delete(inst._gateSbtHydrationRetryTimer);
    inst._gateSbtHydrationRetryTimer = null;
  };

  const scheduleGateSbtHydrationRetry = () => {
    if (!inst._isMounted) return;
    if (inst._gateSbtHydrationRetryTimer) return;
    inst._gateSbtHydrationRetryTimer = setManagedTimeout(() => {
      inst._gateSbtHydrationRetryTimer = null;
      hydrateGateSbtLabels({ force: true });
    }, GATE_SBT_HYDRATION_RETRY_MS);
  };

  const isResponseJsonPreviewVisible = (stateIn: SurveyQuestionsLegacyValue = stateRef.current) =>
    !!(stateIn && stateIn.showResponseJson);

  const scheduleJsonPreviewUpdate = (
    delayMs: SurveyQuestionsLegacyValue = 120,
    force: SurveyQuestionsLegacyValue = false,
  ) => {
    if (!force && !isResponseJsonPreviewVisible()) return;
    if (inst._jsonPreviewTimer) clearTimeout(inst._jsonPreviewTimer);
    inst._jsonPreviewTimer = setTimeout(
      () => {
        inst._jsonPreviewTimer = null;
        updateJsonPreview(force);
      },
      Math.max(0, Number(delayMs) || 0),
    );
  };

  const resolveResponseGateConfigBySlug = (slugIn: SurveyQuestionsLegacyValue) => {
    const slug: SurveyQuestionsLegacyValue = String(slugIn || '')
      .trim()
      .toLowerCase();
    return sessionRegistryReadsPort.getSessionConfig(slug) || getStrictSessionConfigBySlug(slug);
  };

  const resolveEffectiveResponseGateConfig = (
    slugIn: SurveyQuestionsLegacyValue = '',
    propsSnapshot: SurveyQuestionsLegacyValue = propsRef.current,
  ) => {
    const slug: SurveyQuestionsLegacyValue = String(slugIn || '')
      .trim()
      .toLowerCase();
    const resolved: SurveyQuestionsLegacyValue = resolveSurveyToolResponseGateSessionContext({
      sessionSlug: slug,
      sessionConfig:
        propsSnapshot?.sessionConfig && typeof propsSnapshot.sessionConfig === 'object'
          ? propsSnapshot.sessionConfig
          : null,
      resolveBySlug: resolveResponseGateConfigBySlug,
    });
    return resolved.effectiveSessionConfig || {};
  };

  const resolveSessionChainId = (
    slugIn: SurveyQuestionsLegacyValue = '',
    cfgIn: SurveyQuestionsLegacyValue = null,
    propsSnapshot: SurveyQuestionsLegacyValue = propsRef.current,
  ) => {
    const slug: SurveyQuestionsLegacyValue = String(
      slugIn ||
        (inst._getEffectiveDraftSlug ? inst._getEffectiveDraftSlug() : resolveEffectiveSlug(propsSnapshot)) ||
        '',
    )
      .trim()
      .toLowerCase();
    const cfg: SurveyQuestionsLegacyValue =
      cfgIn && typeof cfgIn === 'object' ? cfgIn : resolveEffectiveResponseGateConfig(slug, propsSnapshot);
    return (
      Number(
        cfg?.networkChainId ||
          cfg?.contracts?.surveys?.chainId ||
          cfg?.contracts?.sbtFactory?.chainId ||
          cfg?.__registry?.chainId ||
          cfg?.__registry?.registryChainId ||
          propsSnapshot?.networkChainId ||
          propsSnapshot?.network?.id ||
          propsSnapshot?.network?.chainId ||
          0,
      ) || null
    );
  };

  const {
    buildResponseGateConfigSignature,
    buildResponseGatePolicyCacheKey,
    getExplicitResponseGateSessionSlug,
    getQuestionRouteSessionSlug,
    getResponseGatePolicy,
    isResponseGateQuestionFlow,
    resolveResponseGateSessionSlug,
  } = createSurveyQuestionsResponseGatePolicyRuntime({
    ...context,
    resolveEffectiveResponseGateConfig,
    resolveEffectiveSlug,
    resolveSessionChainId,
    resolveSlugForIds,
  });

  const {
    buildEmptyResponseFieldState,
    buildFallbackResponseGateOptions,
    buildGateAudienceSbtItems,
    buildInheritedAdditionalFieldState,
    buildRecipientsFromGates,
    getDefaultResponseEncryptionAudience,
    getDefaultResponseEncryptionAudienceForQid,
    getEffectiveRecipientsForField,
    getEffectiveRecipientsForQid,
    getQuestionById,
    getQuestionEncryptionGates,
    getQuestionGateOptions,
    getQuestionLookupMap,
    getResponseGateOptionById,
    getResponseGateOptions,
    hasDefaultResponseGateRecipients,
    isQuestionLockedForResponse,
    normalizeFieldAudienceMode,
    normalizeGateLabelText,
    normalizeResponseEncryptionAudience,
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
    resolveGatedPromptGateNames,
  } = createSurveyQuestionsGateAudienceRuntime({
    ...context,
    getResponseGatePolicy,
    isResponseGateQuestionFlow,
    resolveConfiguredGateLabel: (opts: SurveyQuestionsLegacyValue = {}) => resolveConfiguredGateLabel(opts),
    resolveEffectiveResponseGateConfig,
    resolveEffectiveSlug,
    resolveGateDisplayLabel: (gate: SurveyQuestionsLegacyValue = {}, fallbackSbt: SurveyQuestionsLegacyValue = '') =>
      resolveGateDisplayLabel(gate, fallbackSbt),
    resolveLockAudienceSessionName: () => resolveLockAudienceSessionName(),
    resolveResponseGateSessionSlug,
    resolveSbtGateLabel: (address: SurveyQuestionsLegacyValue, preferredSlug: SurveyQuestionsLegacyValue = '') =>
      resolveSbtGateLabel(address, preferredSlug),
    resolveSessionChainId,
  });

  const {
    applyAdditionalEncryptionAudience,
    applyAnswerEncryptionAudience,
    applyLockAudienceSelection,
    getLockAudienceDisplayState,
    getLockAudienceMenuStateKey,
    handleLockAudienceButtonClick,
    isLockAudienceMenuOpen,
    renderAnswerLockControl,
    toggleLockAudienceGateDetails,
    toggleLockAudienceMenu,
    toggleQuestionFieldEncryptionEnabled,
  } = createSurveyQuestionsLockAudienceRuntime({
    ...context,
    resolveEffectiveResponseGateConfig,
    resolveEffectiveSlug,
    buildEmptyResponseFieldState,
    buildInheritedAdditionalFieldState,
    noteEdit: (qid: string) => noteEdit(qid),
    isQuestionLockedForResponse,
    normalizeFieldAudienceMode,
    normalizeGateLabelText,
    normalizeResponseEncryptionAudience,
    persistDraftSafely: () => persistDraftSafely(),
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
    resolveQuestionGateOption: (questionId: SurveyQuestionsLegacyValue = null) => resolveQuestionGateOption(questionId),
    scheduleJsonPreviewUpdate: () => scheduleJsonPreviewUpdate(),
    toggleAdditionalCommentsEncryption: (
      surveyIndex: SurveyQuestionsLegacyValue,
      questionId: SurveyQuestionsLegacyValue,
      nextEncrypted: SurveyQuestionsLegacyValue,
    ) => toggleAdditionalCommentsEncryption(surveyIndex, questionId, nextEncrypted),
    toggleAnswerEncryption: (
      surveyIndex: SurveyQuestionsLegacyValue,
      questionId: SurveyQuestionsLegacyValue,
      nextEncrypted: SurveyQuestionsLegacyValue,
    ) => toggleAnswerEncryption(surveyIndex, questionId, nextEncrypted),
  });

  const {
    copyJsonToClipboard,
    getCommentsOpen,
    getQuestionsJson,
    getResponseJson,
    getSurveyJson,
    getSurveyMetadataForJson,
    getSurveyResponse,
    handlePrimarySubmitClick,
    jsonTreeDisplay,
    prepareJsonAndHash,
    toggleComments,
    toggleShowQuestionsJson,
    toggleShowResponseJson,
    toggleShowSurveyJson,
    updateJsonPreview,
  } = createSurveyQuestionsJsonRuntime({
    ...context,
    encryptAndUpload: (...args: Parameters<typeof encryptAndUpload>) => encryptAndUpload(...args),
    getPendingEditStats: () => getPendingEditStats(),
    getQuestionEncryptionGates,
    isResponseJsonPreviewVisible,
    normalizeFieldAudienceMode,
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
  });

  const {
    clearConvictionImportance,
    handleAdditional,
    handleAnswer,
    handleConviction,
    handleImportance,
    noteEdit,
    handleScrollToTop,
    handleShowJsonAtBottom,
    toggleAdditionalCommentsEncryption,
    toggleAnswerEncryption,
    toggleDisplayAnswerMode,
  } = createSurveyQuestionsResponseEditingRuntime({
    ...context,
    buildEmptyResponseFieldState,
    buildInheritedAdditionalFieldState,
    fetchSingleQuestionData: () => fetchSingleQuestionData(),
    fetchSurveyResponse: () => fetchSurveyResponse(),
    getEffectiveRecipientsForQid,
    getQuestionById,
    invalidateDiffCaches: () => invalidateDiffCaches(),
    isQuestionLockedForResponse,
    normalizeFieldAudienceMode,
    normalizeResponseEncryptionAudience,
    persistDraftSafely: (delayMs?: SurveyQuestionsLegacyValue) => persistDraftSafely(delayMs),
    resolveDiffBaselineSlice: (allowLocalCache?: boolean) => resolveDiffBaselineSlice(allowLocalCache),
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
    scheduleJsonPreviewUpdate: () => scheduleJsonPreviewUpdate(),
    updateJsonPreview: () => updateJsonPreview(),
    valuesEqual: (...args: Parameters<ResponseValuesEqual>) => valuesEqual(...args),
  });

  const {
    clearDraft,
    clearDraftFor,
    flushPendingDraft,
    getDraftKey,
    loadDraft,
    migratePersistedDraftForActiveAccount,
    persistDraft,
    persistDraftSafely,
  } = createSurveyQuestionsDraftPersistenceRuntime({
    ...context,
    getChangedQidsAndFields: (surveyIndex: SurveyQuestionsLegacyValue) => getChangedQidsAndFields(surveyIndex),
    getHydrationQuestionIds: () => getHydrationQuestionIds(),
    normalizeFieldAudienceMode,
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
  });

  const {
    buildLocalCacheHydrationSignature,
    ensurePriorResponsesForRenderedIds,
    getCurrentRenderedQuestionIds,
    getHydrationQuestionIds,
    getMissingRenderedResponseIdsForAccount,
    getRenderedQuestionIdsForResponseHydration,
    rehydrateDraftForRenderedIds,
    resolveQuestionSlugMapForIds,
    resolveSubmissionGroupContext,
  } = createSurveyQuestionsRenderedHydrationRuntime({
    ...context,
    updateJsonPreview,
    getPendingEditStats: () => getPendingEditStats?.() || null,
    loadDraft: () => loadDraft(),
    // View all reloads saved answers through its own sync, which nothing can race.
    rehydrateLocalCacheAnswersForRenderedIds: () =>
      inst._viewAllSync ? syncViewAllQuestions() : rehydrateLocalCacheAnswersForRenderedIds(),
  });

  const {
    buildSliceFromLocalCache,
    buildSliceFromUserAnswers,
    computeModifiedQuestionsCount,
    deepClone,
    handleRevertPendingChanges,
    isQuestionSaved,
    prefillSurveyResponses,
    rehydrateLocalCacheAnswersForRenderedIds,
    resetFormStateForAccountChange,
    resolveDiffBaselineSlice,
    syncViewAllQuestions,
    valuesEqual,
  } = createSurveyQuestionsResponseStateRuntime({
    inst,
    propsRef,
    stateRef,
    setState: setState.bind(engine),
    setResponseHydrationState: setResponseHydrationState.bind(engine),
    drafts: { load: () => loadDraft(), persist: () => persistDraft(), clear: clearDraft, ready: () => !!getDraftKey() },
    questionIds: {
      rendered: getCurrentRenderedQuestionIds,
      editTracking: () => getEditTrackingQuestionIds(),
      hydration: () => getHydrationQuestionIds(),
    },
    getQuestionById,
    buildEmptyResponseFieldState,
    buildLocalCacheHydrationSignature,
    ensurePriorResponsesForRenderedIds,
    initializeSurveyResponseState: () => initializeSurveyResponseState(),
    recalculateEditStats: () => recalculateEditStats(),
    updateJsonPreview,
  });

  const {
    _getDraftScope,
    _getEffectiveDraftSlug,
    applyQuestionPayloadToRenderedPools,
    buildAutomaticQuestionMetadataFetchOptions,
    buildQuestionDecryptContext,
    cacheQuestionPayloadForSlug,
    closeQuestionTagModal,
    fetchQuestionPayloadWithDeterministicContext,
    getAudioInputWorkerProps,
    getQuestionFetchCandidateSlugs,
    handleQuestionTagSelect,
    handleReloadMaskedPrompt,
    hasMaskedCurrentQuestionPayload,
    isMaskedPromptText,
    reloadMaskedQuestionBatch,
    renderPromptWithManualDecrypt,
    renderQuestionTagControl,
    renderQuestionTagDropdown,
    renderQuestionTagDropdownRow,
  } = createSurveyQuestionsPromptMetadataRuntime({
    ...context,
    fetchSingleQuestionData: (opts: SurveyQuestionsLegacyValue = {}) => fetchSingleQuestionData(opts),
    getQuestionFieldTaskKey,
    getQuestionPayloadDisplayState: (question: SurveyQuestionsLegacyValue) => getQuestionPayloadDisplayState(question),
    isQuestionFieldBusy,
    resolveSessionChainId,
  });

  const {
    checkAndHandleStartFresh,
    getAnsweredQuestionsCount,
    getSurveyQuestionPoolLoadState,
    handleBookmarkToggle,
    initializeSurveyResponseState,
    loadBookmarks,
    maybeBlockSubmitUntilQuestionPoolComplete,
    recalculateEditStats,
    showTransientSubmitFeedback,
  } = createSurveyQuestionsProgressRuntime({
    ...context,
    buildEmptyResponseFieldState,
    computeModifiedQuestionsCount,
    fetchQuestionPool: () => fetchQuestionPool(),
    getCurrentRenderedQuestionIds,
    getPendingEditStats: () => getPendingEditStats(),
    handleStartFresh: () => handleStartFresh(),
    resolveDiffBaselineSlice,
  });

  const {
    beginQuestionDisplayRender,
    flushDraftPersistAfterSliderChange,
    getAnswerLockDisplayState,
    getConvictionValueForSlice,
    getFieldDecryptState,
    getGatedPromptNoticeState,
    getImportanceValueForSlice,
    getQuestionFieldDisplayState,
    getQuestionPayloadDisplayState,
    getQuestionRenderDisplayState,
    getQuestionResponseDisplayState,
    getSliderMode,
    handleConvictionImportanceChange,
    isQuestionPromptMasked,
    parseEncryptedEnvelope,
    renderFullQuestionAdditionalInput,
    renderFullQuestionCardIcons,
    renderFullQuestionCardShell,
    renderFullQuestionFooterIcons,
    renderFullQuestionGatedPromptCard,
    renderFullQuestionResponseInput,
    renderFullQuestionSliderSection,
    renderGatedPromptNotice,
    renderQuestionAdditionalLockControl,
    renderQuestionAnswerLockControl,
    renderQuestionFieldDecryptControl,
    renderQuestionMaskedPromptCard,
    setSliderMode,
  } = createSurveyQuestionsQuestionDisplayRuntime({
    ...context,
    buildEmptyResponseFieldState,
    getAudioInputWorkerProps,
    handleAdditional,
    handleAnswer,
    handleBookmarkToggle,
    clearConvictionImportance,
    handleConviction,
    handleDecryptQuestionAnswer: (
      questionId: SurveyQuestionsLegacyValue,
      fieldToDecrypt?: SurveyQuestionsLegacyValue,
      responseOverride?: SurveyQuestionsLegacyValue,
    ) => handleDecryptQuestionAnswer(questionId, fieldToDecrypt, responseOverride),
    handleImportance,
    handleReloadMaskedPrompt,
    isQuestionFieldBusy,
    isMaskedPromptText,
    persistDraftSafely,
    renderAnswerLockControl,
    renderPromptWithManualDecrypt,
    renderQuestionTagDropdown,
    renderQuestionTagDropdownRow,
    resolveEffectiveResponseGateConfig,
    resolveGatedPromptGateNames,
    toggleAdditionalCommentsEncryption,
    toggleAnswerEncryption,
  });

  const { areResponsesConsistent, getChangedQidsAndFields, getEditTrackingQuestionIds, getIndexedQuestionEntryKeys } =
    createSurveyQuestionsEditDiffRuntime({
      ...context,
      buildSliceFromUserAnswers,
      getActiveSurveyIndex: (surveyIndexParam?: number | null) => getActiveSurveyIndex(surveyIndexParam),
      getCurrentRenderedQuestionIds,
      getDefaultResponseEncryptionAudience,
      getDefaultResponseEncryptionAudienceForQid,
      hasMeaningfulFieldValue,
      normalizeFieldAudienceMode,
      normalizeResponseEncryptionAudience,
      resolveDiffBaselineSlice,
      resolveFieldEncryptionGateId,
      valuesEqual,
    });

  const { renderQuestion, renderQuestionAnswer, renderSurveyAnswers } = createSurveyQuestionsRenderRuntime({
    ...context,
    getCommentsOpen,
    getQuestionRenderDisplayState,
    handleDecryptQuestionAnswer: (
      questionId: SurveyQuestionsLegacyValue,
      fieldToDecrypt?: SurveyQuestionsLegacyValue,
      responseOverride?: SurveyQuestionsLegacyValue,
    ) => handleDecryptQuestionAnswer(questionId, fieldToDecrypt, responseOverride),
    handleReloadMaskedPrompt,
    // Against the same baseline as the pending count, so a card is never both saved and pending.
    isAnswerSaved: (questionId: string, currentSlice: unknown) =>
      isQuestionSaved(resolveDiffBaselineSlice(true), currentSlice, questionId),
    isQuestionFieldBusy,
    isQuestionPromptMasked,
    renderFullQuestionAdditionalInput,
    renderFullQuestionCardIcons,
    renderFullQuestionCardShell,
    renderFullQuestionFooterIcons,
    renderFullQuestionResponseInput,
    renderFullQuestionSliderSection,
    renderQuestionAdditionalLockControl,
    renderQuestionAnswerLockControl,
    renderQuestionFieldDecryptControl,
    renderQuestionMaskedPromptCard,
    toggleComments,
  });

  const {
    buildLockedQuestionGateDetails,
    buildSessionQuestionGateDetails,
    collectGateSbtAddressesForHydration,
    getLockedGateRequirementSentence,
    getLockedQuestionGateSourcePool,
    getMemoizedLockedQuestionGateDetails,
    hydrateGateSbtLabels,
    renderLockedQuestionsPanel,
    resolveConfiguredGateLabel,
    resolveGateDisplayLabel,
    resolveLockAudienceSessionName,
    resolveQuestionGateOption,
    resolveSbtGateLabel,
  } = createSurveyQuestionsLockedGateRuntime({
    ...context,
    clearGateSbtHydrationRetry: () => clearGateSbtHydrationRetry(),
    getQuestionEncryptionGates,
    getResponseGateOptions,
    getResponseGatePolicy,
    normalizeGateLabelText,
    reloadMaskedQuestionBatch,
    resolveEffectiveResponseGateConfig,
    resolveSessionChainId,
    resolveSlugForIds,
    scheduleGateSbtHydrationRetry: () => scheduleGateSbtHydrationRetry(),
  });

  const {
    invalidateCanDecryptOtherResponsesTracking,
    resetBlockedAutoDecryptSweepInternals,
    resetVisibleAutoDecryptSweepState,
    startCanDecryptOtherResponsesRun,
    isCurrentCanDecryptOtherResponsesRun,
    clearCanDecryptOtherResponsesInFlightIfTracked,
    refreshCanDecryptOtherResponses,
    buildCanDecryptOtherResponsesSignature,
    maybeRefreshCanDecryptOtherResponses,
    emitPendingStats,
    getPendingStatsSnapshot,
    getActiveSurveyIndex,
    resolveWorkerTargetForProps,
    didEditDiffInputsChange,
    invalidateDiffCaches,
  } = createSurveyQuestionsRuntimeStateRuntime({
    ...context,
    clearAutoDecryptSweepScheduling: () => clearAutoDecryptSweepScheduling(),
    getResponseGatePolicy: () => getResponseGatePolicy(),
    isResponseGateQuestionFlow: () => isResponseGateQuestionFlow(),
    resolveEffectiveResponseGateConfig: (slug: SurveyQuestionsLegacyValue) => resolveEffectiveResponseGateConfig(slug),
    resolveResponseGateSessionSlug: () => resolveResponseGateSessionSlug(),
  });

  const runDefaultComponentDidMount = () => {
    // Force-disable auto-decrypt on wagmi/passkey while no signer session is ready.
    if (isAutoDecryptBlocked()) {
      resetBlockedAutoDecryptSweepInternals();
      setState(buildAutoDecryptDisabledState());
    }

    // Poseidon commitments load poseidon-lite when the first one is computed.
    inst._isMounted = true;
    inst._hasMounted = true;
    setState(buildHasherState(createLazyPoseidonHasher()));

    loadBookmarks();
    hydrateGateSbtLabels();
    resendDraftTextDeletes();
    try {
      const slugSig: SurveyQuestionsLegacyValue = normalizeSessionSlugValue(
        inst._getEffectiveDraftSlug() || resolveEffectiveSlug(propsRef.current),
      );
      const acctSig: SurveyQuestionsLegacyValue = String(propsRef.current.account || '')
        .trim()
        .toLowerCase();
      inst._priorResponseHydrationContextSig = `${slugSig}|${acctSig}`;
      inst._priorResponseBackfillAttempted = new Set();
    } catch (e: any) {
      surveyLog.warn('SurveyTool: fallback', e);
    }
    // Determine whether the connected wallet satisfies the response gate; used to show/hide decrypt buttons
    // when viewing another wallet's encrypted response.
    try {
      maybeRefreshCanDecryptOtherResponses();
    } catch (e: any) {
      surveyLog.warn('SurveyTool: fallback', e);
    }
    if (propsRef.current.singleQuestionMode) {
      (async () => {
        await fetchSingleQuestionData();
        updateJsonPreview();
        // Quick local-cache rehydrate for non-encrypted prior answers (single Q)
        rehydrateLocalCacheAnswersForRenderedIds();

        if (propsRef.current.responderAddress) {
          setState(buildViewingResponseModeState(), async () => {
            if (
              propsRef.current.account &&
              propsRef.current.account.toLowerCase() === propsRef.current.responderAddress.toLowerCase()
            ) {
              if (stateRef.current.userHasResponse) {
                // UI will show decrypt/edit or start fresh buttons
              }
            }
          });
        } else {
          setState(buildDisplayAnswerModeState(propsRef.current.displayAnswerMode));
        }
      })();
    } else if (!propsRef.current.isStandalone) {
      // Survey mode (multiple questions)
      (async () => {
        await fetchQuestionPool();
        const initialStates: SurveyQuestionsLegacyValue = initializeSurveyResponseState();
        setState(
          buildInitialSurveyResponseState({
            surveysResponseState: initialStates,
            editBaseline: deepClone(
              initialStates[propsRef.current.surveyIndex || 0] || {
                answers: {},
                importance: {},
                conviction: {},
                additionalComments: {},
              },
            ),
          }),
          async () => {
            rehydrateDraftForRenderedIds({ responseHydrationOwned: true });
            // Quick local-cache rehydrate for non-encrypted prior answers (survey)
            await rehydrateLocalCacheAnswersForRenderedIds(null, { responseHydrationOwned: true });

            // Defer prefill if caches/IDs not ready yet; avoid double-prefill
            if (
              propsRef.current.isQuestionCacheReady ||
              (Array.isArray(stateRef.current.questionPool) && stateRef.current.questionPool.length > 0)
            ) {
              await fetchSurveyResponse();
              checkAndHandleStartFresh();
            } else {
              setState(buildPrefillQueuedAfterCacheState(true));
            }
          },
        );
      })();
    } else {
      // Standalone mode (question pool passed as prop): the View all editor.
      inst._viewAllSync = { restored: new Set(), storeReady: false };
      const initialSlice: SurveyQuestionsLegacyValue = initializeSurveyResponseState();
      setState(
        buildInitialStandaloneResponseState({
          surveysResponseState: initialSlice,
          editBaseline: deepClone(
            initialSlice[0] || { answers: {}, importance: {}, conviction: {}, additionalComments: {} },
          ),
          jsonPreview: prepareJsonAndHash(0),
        }),
        () => syncViewAllQuestions(),
      );
    }
  };

  const runDefaultComponentDidUpdate = async (prevProps: SurveyQuestionsProps, prevState: SurveyQuestionsState) => {
    const workerTargetChanged =
      resolveWorkerTargetForProps(prevProps).key !== resolveWorkerTargetForProps(propsRef.current).key;
    const ownerChanged = prevProps.account !== propsRef.current.account || workerTargetChanged;
    if (ownerChanged) {
      delete inst._submitOperationId;
      delete inst._submitOperationContextKey;
      delete inst._submitOperationTimestamp;
      delete inst._submitOperationPayloads;
      delete inst._submitUploadRevisions;
      // Props already identify the next account/Worker. Never flush the previous
      // form through its key; dirty-edit guards must not preserve it across authorities.
      if (inst._persistTimer) clearTimeout(inst._persistTimer);
      inst._persistTimer = null;
      if (inst._jsonPreviewTimer) clearTimeout(inst._jsonPreviewTimer);
      inst._jsonPreviewTimer = null;
      inst._draftDirtyQids?.clear();
      setState({ jsonPreview: null, draftPersistenceError: '' });
    }
    if (
      workerTargetChanged ||
      prevProps.account !== propsRef.current.account ||
      prevProps.loginComplete !== propsRef.current.loginComplete
    ) {
      resendDraftTextDeletes();
    }
    const diffInputsChanged = didEditDiffInputsChange(prevProps, prevState);
    if (diffInputsChanged) {
      const propsHydrationContextChanged =
        workerTargetChanged ||
        prevProps.isStandalone !== propsRef.current.isStandalone ||
        prevProps.minifiedMode !== propsRef.current.minifiedMode ||
        prevProps.surveyIndex !== propsRef.current.surveyIndex ||
        prevProps.surveyId !== propsRef.current.surveyId ||
        prevProps.viewAddress !== propsRef.current.viewAddress ||
        prevProps.account !== propsRef.current.account ||
        prevProps.loginComplete !== propsRef.current.loginComplete ||
        prevProps.singleQuestionMode !== propsRef.current.singleQuestionMode ||
        prevProps.questionID !== propsRef.current.questionID ||
        prevProps.responderAddress !== propsRef.current.responderAddress ||
        prevProps.network?.id !== propsRef.current.network?.id ||
        prevProps.networkChainId !== propsRef.current.networkChainId ||
        getSessionSlugHintFromProps(prevProps) !== getSessionSlugHintFromProps(propsRef.current) ||
        getSessionSlugPinnedFromProps(prevProps) !== getSessionSlugPinnedFromProps(propsRef.current) ||
        buildQuestionIdScopeSignature(prevProps.questionPool) !==
          buildQuestionIdScopeSignature(propsRef.current.questionPool);
      if (propsHydrationContextChanged || !inst._responseHydrationStateUpdateDepth) {
        invalidateResponseHydrationRuns();
      }
      invalidateDiffCaches();
    }
    if (prevState.userAnswers !== stateRef.current.userAnswers) {
      inst._userAnswersSliceCache = { source: null, value: null };
      if (!diffInputsChanged) invalidateDiffCaches();
    }
    if (
      diffInputsChanged ||
      prevProps.questionsCacheNonce !== propsRef.current.questionsCacheNonce ||
      prevProps.questionResponsesNonce !== propsRef.current.questionResponsesNonce
    ) {
      inst._localCacheSliceMemo = { key: '', value: null, hasValue: false };
      inst._rehydrateLocalCacheLastSig = '';
      inst._autoDecryptVisibleSweepCache = null;
    }
    if (
      prevState.questionPool !== stateRef.current.questionPool ||
      prevState.pileQuestions !== stateRef.current.pileQuestions ||
      prevProps.singleQuestionMode !== propsRef.current.singleQuestionMode ||
      prevProps.questionID !== propsRef.current.questionID
    ) {
      inst._currentRenderedQuestionIdsCache = null;
    }

    const pendingStats = diffInputsChanged
      ? (typeof getPendingEditStats === 'function' && getPendingEditStats()) || getPendingStatsSnapshot()
      : getPendingStatsSnapshot();
    emitPendingStats(pendingStats);
    if (diffInputsChanged && typeof recalculateEditStats === 'function') {
      recalculateEditStats(pendingStats);
    }

    try {
      const slugSig = normalizeSessionSlugValue(
        inst._getEffectiveDraftSlug() || resolveEffectiveSlug(propsRef.current),
      );
      const acctSig = String(propsRef.current.account || '')
        .trim()
        .toLowerCase();
      const nextSig = `${slugSig}|${acctSig}|${resolveWorkerTargetForProps(propsRef.current).key}`;
      if (nextSig !== inst._priorResponseHydrationContextSig) {
        inst._priorResponseHydrationContextSig = nextSig;
        inst._priorResponseBackfillAttempted = new Set();
      }
    } catch (e: any) {
      surveyLog.warn('SurveyTool: fallback', e);
    }

    // Force-disable auto-decrypt whenever provider/account changes to wagmi/passkey without a signer session.
    if (
      (prevProps.provider !== propsRef.current.provider || prevProps.account !== propsRef.current.account) &&
      isAutoDecryptBlocked()
    ) {
      resetBlockedAutoDecryptSweepInternals();
      if (
        stateRef.current.autoDecryptEnabled ||
        (stateRef.current.decryptingByKey && Object.keys(stateRef.current.decryptingByKey).length > 0)
      ) {
        setState(buildAutoDecryptDisabledState());
      }
    }

    // Keep the "can decrypt viewed responses" capability in sync with wallet/session/gate changes.
    try {
      maybeRefreshCanDecryptOtherResponses();
    } catch (e: any) {
      surveyLog.warn('SurveyTool: fallback', e);
    }
    // Re-trigger auto-decrypt sweep when cache data arrives after initial render.
    // Without engine, an early sweep with empty cache never re-fires, leaving "Decrypt"
    // buttons visible even though the user has permission.
    const cacheJustBecameReady = !prevProps.isResponsesCacheReady && propsRef.current.isResponsesCacheReady;

    const shouldShortCircuitUpdate =
      !diffInputsChanged &&
      prevProps.provider === propsRef.current.provider &&
      prevProps.account === propsRef.current.account &&
      prevProps.loginComplete === propsRef.current.loginComplete &&
      prevProps.lit === propsRef.current.lit &&
      prevProps.litHooks === propsRef.current.litHooks &&
      prevProps.questionID === propsRef.current.questionID &&
      prevProps.responderAddress === propsRef.current.responderAddress &&
      prevProps.surveyId === propsRef.current.surveyId &&
      prevProps.viewAddress === propsRef.current.viewAddress &&
      getSessionSlugHintFromProps(prevProps) === getSessionSlugHintFromProps(propsRef.current) &&
      getSessionSlugPinnedFromProps(prevProps) === getSessionSlugPinnedFromProps(propsRef.current) &&
      prevProps.questionPool === propsRef.current.questionPool &&
      prevProps.isQuestionCacheReady === propsRef.current.isQuestionCacheReady &&
      prevProps.isResponsesCacheReady === propsRef.current.isResponsesCacheReady &&
      prevProps.questionsCacheNonce === propsRef.current.questionsCacheNonce &&
      prevProps.questionResponsesNonce === propsRef.current.questionResponsesNonce &&
      prevProps.sbtCacheRevision === propsRef.current.sbtCacheRevision &&
      prevProps.network?.id === propsRef.current.network?.id &&
      prevProps.networkChainId === propsRef.current.networkChainId &&
      prevState.questionPool === stateRef.current.questionPool &&
      prevState.pileQuestions === stateRef.current.pileQuestions &&
      prevState.autoDecryptEnabled === stateRef.current.autoDecryptEnabled &&
      prevState.showComments === stateRef.current.showComments &&
      prevState.prefillQueuedAfterCache === stateRef.current.prefillQueuedAfterCache;
    // View all's drafts become readable once the session's config resolves, which can change no
    // prop at all; until then no question is marked restored.
    if (inst._viewAllSync && !inst._viewAllSync.storeReady && getDraftKey()) syncViewAllQuestions();

    if (shouldShortCircuitUpdate) {
      bumpSurveyPerfCounter('noopSkipCount');
      return;
    }

    // Single question mode logic
    if (propsRef.current.singleQuestionMode) {
      const identityChanged =
        prevProps.questionID !== propsRef.current.questionID ||
        prevProps.responderAddress !== propsRef.current.responderAddress;
      const groupContextChanged =
        workerTargetChanged ||
        getSessionSlugHintFromProps(prevProps) !== getSessionSlugHintFromProps(propsRef.current) ||
        getSessionSlugPinnedFromProps(prevProps) !== getSessionSlugPinnedFromProps(propsRef.current);

      // Treat responses-cache-ready as a trigger too
      const cacheTick =
        (prevProps.isQuestionCacheReady !== propsRef.current.isQuestionCacheReady &&
          propsRef.current.isQuestionCacheReady) ||
        (prevProps.isResponsesCacheReady !== propsRef.current.isResponsesCacheReady &&
          propsRef.current.isResponsesCacheReady) ||
        (propsRef.current.isQuestionCacheReady &&
          prevProps.questionsCacheNonce !== propsRef.current.questionsCacheNonce) ||
        (propsRef.current.isResponsesCacheReady &&
          prevProps.questionResponsesNonce !== propsRef.current.questionResponsesNonce);
      const prevNetId = String(prevProps.network?.id ?? prevProps.networkChainId ?? '');
      const currNetId = String(propsRef.current.network?.id ?? propsRef.current.networkChainId ?? '');
      const authOrProviderBecameReady =
        (!prevProps.loginComplete && !!propsRef.current.loginComplete) ||
        (!prevProps.account && !!propsRef.current.account) ||
        (!prevProps.provider && !!propsRef.current.provider);
      const networkBecameReady = prevNetId !== currNetId && !!currNetId;
      const waitingForViewedResponseBootstrap =
        !!propsRef.current.responderAddress &&
        !stateRef.current.parsedViewAddressAnswers &&
        stateRef.current.noResponse !== true;
      const singleQuestionBootstrapPending =
        waitingForViewedResponseBootstrap ||
        (!stateRef.current.displayAnswerMode &&
          !stateRef.current.parsedViewAddressAnswers &&
          (!Array.isArray(stateRef.current.questionPool) || stateRef.current.questionPool.length === 0));
      const shouldRetrySingleQuestionBootstrap =
        singleQuestionBootstrapPending && (authOrProviderBecameReady || networkBecameReady);
      const retryMaskedOnReadiness = shouldRetryMaskedQuestionRefresh({
        masked: hasMaskedCurrentQuestionPayload(),
        prev: {
          account: prevProps.account,
          provider: prevProps.provider,
          loginComplete: prevProps.loginComplete,
          litHooks: prevProps.litHooks || null,
          sbtCacheRevision: prevProps.sbtCacheRevision || 0,
        },
        next: {
          account: propsRef.current.account,
          provider: propsRef.current.provider,
          loginComplete: propsRef.current.loginComplete,
          litHooks: propsRef.current.litHooks || null,
          sbtCacheRevision: propsRef.current.sbtCacheRevision || 0,
        },
      });

      // A simultaneous refresh must not let the dirty-edit guard skip the account reset below.
      if (identityChanged && !ownerChanged) {
        // Reset submissionComplete when switching questions so fetch logic isn't blocked
        setState(
          buildResponseLoadingResetState(
            updateSubmittedSinceLastEdit(stateRef.current.submittedSinceLastEdit, 'reset'),
          ),
        );
        await fetchSingleQuestionData(); // merge-safe
      } else if (
        !ownerChanged &&
        (cacheTick || groupContextChanged || retryMaskedOnReadiness || shouldRetrySingleQuestionBootstrap)
      ) {
        // Don’t rebuild while user has pending edits; keeps “Submit (X)” stable
        if (stateRef.current.isDirty || (stateRef.current.modifiedCount || 0) > 0) {
          bumpSurveyPerfCounter('noopSkipCount');
          surveyLog.debug('baseline-guard: skipped rebuild');
          return;
        }
        const pendingBootstrapRetryAttempt = getPendingSingleQuestionBootstrapRetryAttempt(propsRef.current.questionID);
        await fetchSingleQuestionData(
          pendingBootstrapRetryAttempt > 0 ? { bootstrapRetryAttempt: pendingBootstrapRetryAttempt } : undefined,
        ); // merge-safe
      }

      if (ownerChanged) {
        // Clear live form state before fetching for new account.
        // We use a callback to ensure rehydration happens on the reset (empty) state,
        // followed by the fetch which merges on-chain data into the draft.
        resetFormStateForAccountChange(
          async () => {
            setState({
              ...buildResponseLoadingResetState(
                updateSubmittedSinceLastEdit(stateRef.current.submittedSinceLastEdit, 'reset'),
              ),
              parsedViewAddressAnswers: null,
              viewAddressAnswers: '',
            });

            // 1. Apply Draft (Anon answers) onto Empty
            rehydrateDraftForRenderedIds({ responseHydrationOwned: true });

            // 2. Fetch Chain (Merges Chain into Draft)
            const pendingBootstrapRetryAttempt = propsRef.current.singleQuestionMode
              ? getPendingSingleQuestionBootstrapRetryAttempt(propsRef.current.questionID)
              : 0;
            await fetchSingleQuestionData(
              pendingBootstrapRetryAttempt > 0 ? { bootstrapRetryAttempt: pendingBootstrapRetryAttempt } : undefined,
            );

            const isViewingOwnResponse =
              propsRef.current.account &&
              propsRef.current.responderAddress &&
              propsRef.current.account.toLowerCase() === propsRef.current.responderAddress.toLowerCase();
            const isViewingNoSpecificResponder = propsRef.current.account && !propsRef.current.responderAddress;

            if (stateRef.current.userHasResponse && (isViewingOwnResponse || isViewingNoSpecificResponder)) {
              setState(buildEditingResponseModeState());
            }
          },
          !workerTargetChanged && propsRef.current.account === prevProps.account,
        );
      }

      if (prevState.questionPool !== stateRef.current.questionPool) {
        setState(
          (prevStateInner: SurveyQuestionsLegacyValue) =>
            buildQuestionPoolResponseMergeState(prevStateInner, {
              mergeSurveyResponseState: mergeSurveyResponseState,
              questionPool: stateRef.current.questionPool || [],
              surveyIndex: 0,
            }),
          () => {
            updateJsonPreview();
            rehydrateDraftForRenderedIds();
          },
        );
      }
    }

    // Survey mode logic (not standalone and not minified)
    else if (!propsRef.current.isStandalone && !propsRef.current.minifiedMode) {
      const surveyChanged = propsRef.current.surveyId !== prevProps.surveyId;
      const cacheInvalidated =
        (prevProps.isQuestionCacheReady !== propsRef.current.isQuestionCacheReady &&
          propsRef.current.isQuestionCacheReady) ||
        (prevProps.isResponsesCacheReady !== propsRef.current.isResponsesCacheReady &&
          propsRef.current.isResponsesCacheReady) ||
        (propsRef.current.isQuestionCacheReady &&
          prevProps.questionsCacheNonce !== propsRef.current.questionsCacheNonce) ||
        (propsRef.current.isResponsesCacheReady &&
          prevProps.questionResponsesNonce !== propsRef.current.questionResponsesNonce);

      if (surveyChanged && !workerTargetChanged) {
        setState(
          buildSurveyChangedResetState(updateSubmittedSinceLastEdit(stateRef.current.submittedSinceLastEdit, 'reset')),
        );
        await fetchQuestionPool();
        setState(buildSurveysResponseStatePatch(initializeSurveyResponseState()), async () => {
          await fetchSurveyResponse();
          checkAndHandleStartFresh();
        });
      } else if (cacheInvalidated && !workerTargetChanged) {
        // Don’t rebuild while user has pending edits; keeps “Submit (X)” stable
        const hasPendingQuestionPoolHydration = getSurveyQuestionPoolLoadState().isIncomplete;
        if (
          (stateRef.current.isDirty || (stateRef.current.modifiedCount || 0) > 0) &&
          !hasPendingQuestionPoolHydration
        ) {
          bumpSurveyPerfCounter('noopSkipCount');
          surveyLog.debug('baseline-guard: skipped rebuild');
          // do nothing
        } else {
          await fetchQuestionPool();
          setState(
            (prev: SurveyQuestionsLegacyValue) =>
              buildSurveyResponseMergeState(prev, {
                mergeSurveyResponseState: mergeSurveyResponseState,
                questionPool: stateRef.current.questionPool || [],
                surveyIndex: propsRef.current.surveyIndex,
              }),
            async () => {
              await fetchSurveyResponse();
              if (!stateRef.current.suppressPrefill) {
                rehydrateDraftForRenderedIds();
              }
            },
          );
        }
      }

      if (
        workerTargetChanged ||
        propsRef.current.account !== prevProps.account ||
        propsRef.current.viewAddress !== prevProps.viewAddress
      ) {
        // Clear live form state before reacting to new account/viewAddress
        resetFormStateForAccountChange(
          async () => {
            setState({
              ...buildSurveyAccountViewResetState({
                parsedViewAddressAnswers: null,
                noResponse:
                  propsRef.current.viewAddress !== prevProps.viewAddress ? false : stateRef.current.noResponse,
                submittedSinceLastEdit: updateSubmittedSinceLastEdit(stateRef.current.submittedSinceLastEdit, 'reset'),
              }),
              viewAddressAnswers: '',
            });

            // 1. Rehydrate draft immediately so it exists before fetch returns
            if (workerTargetChanged || (propsRef.current.account && propsRef.current.account !== prevProps.account)) {
              rehydrateDraftForRenderedIds({ responseHydrationOwned: true });
            }

            // Refresh the destination question metadata before its saved responses.
            if (workerTargetChanged) await fetchQuestionPool();
            await fetchSurveyResponse();

            const isViewingOwnSurveyResponse =
              propsRef.current.account &&
              propsRef.current.viewAddress &&
              propsRef.current.account.toLowerCase() === propsRef.current.viewAddress.toLowerCase();
            const isViewingNoSpecificSurvey = propsRef.current.account && !propsRef.current.viewAddress;

            if (stateRef.current.userHasResponse && (isViewingOwnSurveyResponse || isViewingNoSpecificSurvey)) {
              setState(buildEditingResponseModeState());
            }
          },
          !workerTargetChanged && propsRef.current.account === prevProps.account,
        );
      }
    }

    // Standalone mode (QuestionsDashboard)
    else {
      if (prevProps.questionPool !== propsRef.current.questionPool) {
        // Save pending edits first: the merge drops the answers of questions that left the list.
        if (!workerTargetChanged && (inst._persistTimer || inst._draftDirtyQids?.size)) {
          if (inst._persistTimer) clearTimeout(inst._persistTimer);
          inst._persistTimer = null;
          persistDraft();
        }
        setState(
          (prevStateInner: SurveyQuestionsLegacyValue) =>
            buildQuestionPoolResponseMergeState(prevStateInner, {
              includeQuestionPool: true,
              mergeSurveyResponseState: mergeSurveyResponseState,
              questionPool: propsRef.current.questionPool || [],
              surveyIndex: 0,
            }),
          () => updateJsonPreview(),
        );
      }

      // Sync once the new list is in place, or when saved answers changed.
      if (
        prevState.questionPool !== stateRef.current.questionPool ||
        (prevProps.isQuestionCacheReady !== propsRef.current.isQuestionCacheReady &&
          propsRef.current.isQuestionCacheReady) ||
        (prevProps.isResponsesCacheReady !== propsRef.current.isResponsesCacheReady &&
          propsRef.current.isResponsesCacheReady) ||
        (propsRef.current.isQuestionCacheReady &&
          prevProps.questionsCacheNonce !== propsRef.current.questionsCacheNonce) ||
        (propsRef.current.isResponsesCacheReady &&
          prevProps.questionResponsesNonce !== propsRef.current.questionResponsesNonce)
      ) {
        syncViewAllQuestions();
      }

      const standaloneAuthBecameReady =
        (!prevProps.loginComplete && !!propsRef.current.loginComplete) ||
        (!prevProps.account && !!propsRef.current.account) ||
        (!prevProps.provider && !!propsRef.current.provider);

      if (workerTargetChanged || propsRef.current.account !== prevProps.account || standaloneAuthBecameReady) {
        // Clear live form state before reacting to new account
        resetFormStateForAccountChange(
          () => {
            // Rerun cache/prior-response hydration once the reset form is in place.
            setState(
              buildStandaloneAuthResetState(
                updateSubmittedSinceLastEdit(stateRef.current.submittedSinceLastEdit, 'reset'),
              ),
              () => syncViewAllQuestions({ restoreAll: true }),
            );
          },
          !workerTargetChanged && propsRef.current.account === prevProps.account,
        );
      }
    }

    // Auto-decrypt sweep when enabled and inputs change
    if (
      stateRef.current.autoDecryptEnabled &&
      (prevState.surveysResponseState !== stateRef.current.surveysResponseState ||
        prevState.autoDecryptEnabled !== stateRef.current.autoDecryptEnabled ||
        prevState.questionPool !== stateRef.current.questionPool ||
        prevProps.account !== propsRef.current.account ||
        cacheJustBecameReady) &&
      !isAutoDecryptBlocked()
    ) {
      queueAutoDecryptVisibleSweep('state-change');
    }

    // Trigger sweep when auto-decrypt gets enabled
    if (!prevState.autoDecryptEnabled && stateRef.current.autoDecryptEnabled && !isAutoDecryptBlocked()) {
      queueAutoDecryptVisibleSweep('enabled');
    }

    // Trigger when the comments panel toggles (user reveals additional comments)
    if (
      stateRef.current.autoDecryptEnabled &&
      prevState.showComments !== stateRef.current.showComments &&
      !isAutoDecryptBlocked()
    ) {
      queueAutoDecryptVisibleSweep('comments-toggle');
    }

    // Consume queued prefill once caches flip ready — but NEVER while user has edits
    if (
      stateRef.current.prefillQueuedAfterCache &&
      !stateRef.current.isDirty &&
      (propsRef.current.isQuestionCacheReady || propsRef.current.isResponsesCacheReady)
    ) {
      await fetchSurveyResponse();
      setState(buildPrefillQueuedAfterCacheState(false));
    }

    if (
      prevProps.sbtCacheRevision !== propsRef.current.sbtCacheRevision ||
      prevProps.network?.id !== propsRef.current.network?.id ||
      prevProps.networkChainId !== propsRef.current.networkChainId ||
      prevState.questionPool !== stateRef.current.questionPool ||
      prevState.pileQuestions !== stateRef.current.pileQuestions ||
      prevProps.questionPool !== propsRef.current.questionPool ||
      prevProps.questionsCacheNonce !== propsRef.current.questionsCacheNonce ||
      prevProps.questionResponsesNonce !== propsRef.current.questionResponsesNonce
    ) {
      hydrateGateSbtLabels();
    }
  };

  const runDefaultComponentWillUnmount = () => {
    if (inst._emptySubmitTimer) {
      clearTimeout(inst._emptySubmitTimer);
      inst._emptySubmitTimer = null;
    }
    const hasPendingDraftChanges: SurveyQuestionsLegacyValue =
      !!inst._persistTimer ||
      !!(inst._draftDirtyQids && inst._draftDirtyQids.size > 0) ||
      !!(stateRef.current && (stateRef.current.isDirty || Number(stateRef.current.modifiedCount || 0) > 0));
    if (inst._persistTimer) {
      clearTimeout(inst._persistTimer);
      inst._persistTimer = null;
    }
    if (hasPendingDraftChanges) {
      try {
        persistDraft();
      } catch (e: any) {
        surveyLog.warn('SurveyTool: fallback', e);
      }
    }
    if (inst._jsonPreviewTimer) {
      clearTimeout(inst._jsonPreviewTimer);
      inst._jsonPreviewTimer = null;
    }
    if (inst._autoDecProcessTimer) {
      clearTimeout(inst._autoDecProcessTimer);
      inst._autoDecProcessTimer = null;
    }
    clearAutoDecryptSweepScheduling();
    clearGateSbtHydrationRetry();
    clearManagedTimeouts();
    inst._changedQidsAndFieldsCache = null;
    inst._pendingEditStatsCache = null;
    inst._questionByIdLookupCache = {
      stateQuestionPool: null,
      statePileQuestions: null,
      propsQuestionPool: null,
      value: null,
    };
    inst._currentRenderedQuestionIdsCache = null;
    inst._currentRenderedQuestionIdsCacheQuestionPool = null;
    inst._currentRenderedQuestionIdsCachePileQuestions = null;
    inst._maskedQuestionVisibilityMemoByPool = new WeakMap();
    inst._localCacheSliceMemo = { key: '', value: null, hasValue: false };
    inst._rehydrateLocalCacheLastSig = '';
    inst._autoDecryptVisibleSweepCache = null;
    inst._autoDecryptMaskedAttemptSignature = {};
    inst._decryptFieldTaskInFlight.clear();
    inst._userAnswersSliceCache = { source: null, value: null };
    inst._priorResponseBackfillInFlight = null;
    clearSingleQuestionBootstrapRetry();
    inst._isMounted = false;
    invalidateResponseHydrationRuns();
  };

  const maybeAutoDecryptVisibleFields = () => {
    try {
      // Guard: do not run decrypt sweeps while an error is present (avoid clobber after failed submit)
      if (stateRef.current && stateRef.current.submissionError) {
        resetVisibleAutoDecryptSweepState();
        return;
      }

      // Auto-decrypt now runs in all views (survey, questions, pile).
      // Guard: when logged out, do nothing so we can retry cleanly after login.
      if (!propsRef.current || !propsRef.current.loginComplete || !propsRef.current.account) {
        resetVisibleAutoDecryptSweepState();
        return;
      }

      if (!stateRef.current.autoDecryptEnabled) {
        resetVisibleAutoDecryptSweepState();
        return;
      }

      const surveyIndex: SurveyQuestionsLegacyValue =
        propsRef.current.isStandalone || propsRef.current.singleQuestionMode ? 0 : propsRef.current.surveyIndex || 0;
      const slice: SurveyQuestionsLegacyValue = stateRef.current.surveysResponseState?.[surveyIndex];
      if (!slice) {
        inst._autoDecryptVisibleSweepCache = null;
        return;
      }

      // Include both questionPool and pileQuestions
      const ids: SurveyQuestionsLegacyValue = getCurrentRenderedQuestionIds();
      if (!Array.isArray(ids) || ids.length === 0) {
        inst._autoDecryptVisibleSweepCache = null;
        return;
      }

      const accountLower: SurveyQuestionsLegacyValue = String(propsRef.current.account || '')
        .trim()
        .toLowerCase();
      const idsKey: SurveyQuestionsLegacyValue = buildRenderedIdsSignature(ids);
      const attempted: SurveyQuestionsLegacyValue = { ...(stateRef.current.autoDecryptAttempted || {}) };
      const inflight: SurveyQuestionsLegacyValue = { ...(stateRef.current.decryptingByKey || {}) };
      const maskedAttemptSignature: SurveyQuestionsLegacyValue = inst._autoDecryptMaskedAttemptSignature || {};
      const queuedSet: SurveyQuestionsLegacyValue = new Set(
        Array.isArray(inst._autoDecQueue)
          ? inst._autoDecQueue.map((it: SurveyQuestionsLegacyValue) => `${it.qid}:${it.field}`)
          : [],
      );
      let visibleSignature: SurveyQuestionsLegacyValue = `${idsKey}|${accountLower}|${stateRef.current.autoDecryptEnabled ? 1 : 0}`;
      const toQueue: SurveyQuestionsLegacyValue = [];

      ids.forEach((qidRaw: SurveyQuestionsLegacyValue) => {
        const qidSource: SurveyQuestionsLegacyValue = String(qidRaw || '').trim();
        const qid: SurveyQuestionsLegacyValue = qidSource.toLowerCase();
        if (!qid) return;
        const ans: SurveyQuestionsLegacyValue = slice.answers?.[qidSource] ?? slice.answers?.[qid];
        const add: SurveyQuestionsLegacyValue =
          slice.additionalComments?.[qidSource] ?? slice.additionalComments?.[qid];

        const kA: SurveyQuestionsLegacyValue = getQuestionFieldTaskKey(qid, 'answer');
        const kD: SurveyQuestionsLegacyValue = getQuestionFieldTaskKey(qid, 'additional');
        const answerSig: SurveyQuestionsLegacyValue = buildAutoDecryptMaskedFieldSignature(ans);
        const additionalSig: SurveyQuestionsLegacyValue = buildAutoDecryptMaskedFieldSignature(add);
        visibleSignature += `|${qid}|a:${answerSig}|d:${additionalSig}`;

        if (
          ans &&
          ans.value === '*' &&
          (ans.encryptedPortion || ans.encrypted) &&
          !attempted[kA] &&
          !queuedSet.has(kA) &&
          !inflight[kA] &&
          (!maskedAttemptSignature[kA] || maskedAttemptSignature[kA] !== answerSig)
        ) {
          toQueue.push({ qid, field: 'answer', maskedSig: answerSig });
        }
        if (
          add &&
          add.value === '*' &&
          (add.encryptedPortion || add.encrypted) &&
          !attempted[kD] &&
          !queuedSet.has(kD) &&
          !inflight[kD] &&
          (!maskedAttemptSignature[kD] || maskedAttemptSignature[kD] !== additionalSig)
        ) {
          toQueue.push({ qid, field: 'additional', maskedSig: additionalSig });
        }
      });

      const sweepCache: SurveyQuestionsLegacyValue = inst._autoDecryptVisibleSweepCache;
      if (
        sweepCache &&
        sweepCache.sliceRef === slice &&
        sweepCache.idsKey === idsKey &&
        sweepCache.accountLower === accountLower &&
        sweepCache.autoDecryptEnabled === !!stateRef.current.autoDecryptEnabled &&
        sweepCache.attemptedRef === stateRef.current.autoDecryptAttempted &&
        sweepCache.decryptingRef === stateRef.current.decryptingByKey &&
        sweepCache.showCommentsRef === stateRef.current.showComments &&
        sweepCache.maskedAttemptRef === maskedAttemptSignature &&
        sweepCache.visibleSignature === visibleSignature
      ) {
        bumpSurveyPerfCounter('noopSkipCount');
        return;
      }
      inst._autoDecryptVisibleSweepCache = {
        sliceRef: slice,
        idsKey,
        accountLower,
        autoDecryptEnabled: !!stateRef.current.autoDecryptEnabled,
        attemptedRef: stateRef.current.autoDecryptAttempted,
        decryptingRef: stateRef.current.decryptingByKey,
        showCommentsRef: stateRef.current.showComments,
        maskedAttemptRef: maskedAttemptSignature,
        visibleSignature,
      };

      if (toQueue.length === 0) return;
      inst._autoDecQueue.push(...toQueue);
      processAutoDecryptQueue();
    } catch (_: any) {
      inst._autoDecryptVisibleSweepCache = null;
    }
  };

  const processAutoDecryptQueue = async () => {
    if (!stateRef.current.autoDecryptEnabled) {
      inst._autoDecQueue = [];
      inst._autoDecProcessing = false;
      inst._autoDecryptMaskedAttemptSignature = {};
      if (inst._autoDecProcessTimer) {
        clearTimeout(inst._autoDecProcessTimer);
        inst._transientTimeouts.delete(inst._autoDecProcessTimer);
        inst._autoDecProcessTimer = null;
      }
      clearAutoDecryptSweepScheduling();
      return;
    }
    if (inst._autoDecProcessing) return;
    const item: SurveyQuestionsLegacyValue = inst._autoDecQueue.shift();
    if (!item) return;

    inst._autoDecProcessing = true;
    const k: SurveyQuestionsLegacyValue = `${item.qid}:${item.field}`;
    const maskedSig: SurveyQuestionsLegacyValue = String(item?.maskedSig || '');
    try {
      const did: SurveyQuestionsLegacyValue = await handleDecryptQuestionAnswer(item.qid, item.field);
      if (did) {
        // Mark as attempted ONLY when we actually produced a decrypted value
        if (!stateRef.current.autoDecryptAttempted?.[k]) {
          setState((prev: SurveyQuestionsLegacyValue) => buildAutoDecryptAttemptedState(prev, k));
        }
        if (inst._autoDecryptMaskedAttemptSignature?.[k]) {
          const nextAttemptSig: SurveyQuestionsLegacyValue = { ...(inst._autoDecryptMaskedAttemptSignature || {}) };
          delete nextAttemptSig[k];
          inst._autoDecryptMaskedAttemptSignature = nextAttemptSig;
        }
      } else if (maskedSig) {
        inst._autoDecryptMaskedAttemptSignature = {
          ...(inst._autoDecryptMaskedAttemptSignature || {}),
          [k]: maskedSig,
        };
      }
    } catch (_: any) {
      if (maskedSig) {
        inst._autoDecryptMaskedAttemptSignature = {
          ...(inst._autoDecryptMaskedAttemptSignature || {}),
          [k]: maskedSig,
        };
      }
    } finally {
      inst._autoDecProcessing = false;
      // Deferred re-sweep: let setState callbacks settle before re-scanning
      Promise.resolve().then(() => {
        try {
          queueAutoDecryptVisibleSweep('post-item');
        } catch (e: any) {
          surveyLog.warn('SurveyTool: fallback', e);
        }
      });
      if (inst._autoDecQueue.length > 0) {
        if (inst._autoDecProcessTimer) {
          clearTimeout(inst._autoDecProcessTimer);
          inst._transientTimeouts.delete(inst._autoDecProcessTimer);
        }
        inst._autoDecProcessTimer = setManagedTimeout(() => {
          inst._autoDecProcessTimer = null;
          processAutoDecryptQueue();
        }, 50);
      }
    }
  };

  const toggleAutoDecrypt = () => {
    // Guard: auto-decrypt is disabled for wagmi/passkey providers unless auto-sign is ready.
    if (isAutoDecryptBlocked()) {
      resetBlockedAutoDecryptSweepInternals();
      setState(buildAutoDecryptDisabledState());
      return;
    }
    setState(buildAutoDecryptToggleState, () => {
      if (!stateRef.current.autoDecryptEnabled) {
        inst._autoDecQueue = [];
        inst._autoDecProcessing = false;
        inst._autoDecryptMaskedAttemptSignature = {};
        clearAutoDecryptSweepScheduling();
        if (Object.keys(stateRef.current.decryptingByKey || {}).length > 0) {
          setState(buildClearedDecryptingByKeyState());
        }
        return;
      }
      queueAutoDecryptVisibleSweep('toggle-enabled');
    });
  };

  const {
    getLatestQuestionResponse,
    getLatestSurveyResponse,
    fetchQuestionPool,
    loadQuestionFromCache,
    mergeSurveyResponseState,
    fetchSurveyResponse,
    prefillSingleQuestionResponse,
    parseAnswerValue,
    handleStartFresh,
    fetchSingleQuestionData,
  } = createSurveyQuestionsDataRuntime({
    ...context,
    areResponsesConsistent,
    buildAutomaticQuestionMetadataFetchOptions,
    buildEmptyResponseFieldState,
    buildSliceFromUserAnswers,
    clearDraftFor,
    getCurrentRenderedQuestionIds,
    getQuestionFetchCandidateSlugs,
    getSurveyResponse,
    normalizeSingleQuestionViewedResponse,
    persistDraftSafely,
    prefillSurveyResponses,
    recalculateEditStats,
    rehydrateDraftForRenderedIds,
    rehydrateLocalCacheAnswersForRenderedIds,
    updateJsonPreview,
  });

  const resolveDecryptSurveyId = (
    baselineForDecrypt: SurveyQuestionsLegacyValue,
    questionId: SurveyQuestionsLegacyValue = null,
  ) => {
    return (resolveDecryptSurveyIdHelper as SurveyQuestionsLegacyValue)(baselineForDecrypt, {
      propSurveyId: propsRef.current.surveyId || propsRef.current.surveyID,
      questionId,
      defaultSurveyId: ethers.constants.HashZero,
    });
  };

  async function handleDecryptEdit() {
    // Plaintext responses are already hydrated into surveysResponseState. Re-enter
    // edit mode directly instead of running the encrypted-response pipeline.
    if (!stateRef.current.userResponseEncrypted) {
      setState(buildEditingResponseModeState());
      return;
    }
    const decryptContext: SurveyQuestionsLegacyValue = buildDecryptContextSnapshot();
    const decryptAttemptId: SurveyQuestionsLegacyValue = startSurveyDecryptAttempt();
    setState(buildDecryptEditStartState());
    const {
      surveyIndex,
      slug,
      fallbackUserAnswers,
      fallbackSourceSlice,
      previousStateSlice,
    }: SurveyQuestionsLegacyValue = (buildSurveyDecryptAttemptSourceInputsHelper as SurveyQuestionsLegacyValue)({
      decryptContext,
      state: stateRef.current,
      getEffectiveDraftSlug: () => inst._getEffectiveDraftSlug(),
    });

    try {
      const {
        latest,
        sourceSlice,
        ratingEnvelopesByQid,
        chainId,
        lit,
        opts,
        poolForDecrypt,
      }: SurveyQuestionsLegacyValue = await prepareSurveyDecryptAttempt({
        singleQuestionMode: decryptContext.singleQuestionMode,
        questionId: decryptContext.questionID,
        account: decryptContext.account,
        providerLike: decryptContext.provider,
        slug,
        surveyId: decryptContext.surveyId,
        fallbackUserAnswers,
        fallbackSourceSlice,
        previousStateSlice,
      });
      if (
        (applySurveyDecryptStaleStatusHelper as SurveyQuestionsLegacyValue)({
          host: engine,
          context: decryptContext,
          attemptId: decryptAttemptId,
        }).shouldReturn
      )
        return;
      const {
        normalizedDecryptedSlice,
        decryptedImportanceFromEnv,
        decryptedConvictionFromEnv,
      }: SurveyQuestionsLegacyValue = await finalizeSurveyDecryptAttempt({
        sourceSlice,
        ratingEnvelopesByQid,
        account: decryptContext.account,
        providerLike: decryptContext.provider,
        chainId,
        lit,
        poolForDecrypt,
        opts,
        previousStateSlice,
      });
      if (
        (applySurveyDecryptStaleStatusHelper as SurveyQuestionsLegacyValue)({
          host: engine,
          context: decryptContext,
          attemptId: decryptAttemptId,
        }).shouldReturn
      )
        return;

      finishSurveyDecryptAttempt(decryptAttemptId);
      setState(
        (prevState: SurveyQuestionsLegacyValue) => ({
          ...buildSurveyDecryptSuccessState(prevState, {
            surveyIndex,
            baselineSlice: sourceSlice,
            decryptedSlice: normalizedDecryptedSlice,
            decryptedImportanceFromEnv,
            decryptedConvictionFromEnv,
          }),
          // Rating resubmission reads saved envelopes from userAnswers.
          // Keep that source aligned with the response just decrypted.
          ...(latest ? { userAnswers: deepClone(latest) } : {}),
        }),
        () => {
          // Decrypting is not an edit: drafts hold only changes, never saved plaintext.
          const jsonPreview: SurveyQuestionsLegacyValue = prepareJsonAndHash(surveyIndex);
          setState(buildJsonPreviewState(jsonPreview));
        },
      );
    } catch (error: any) {
      surveyLog.error('Error decrypting answers:', error);
      if (
        (applySurveyDecryptStaleStatusHelper as SurveyQuestionsLegacyValue)({
          host: engine,
          context: decryptContext,
          attemptId: decryptAttemptId,
        }).shouldReturn
      )
        return;
      finishSurveyDecryptAttempt(decryptAttemptId);
      setState(buildDecryptEditFailureState(error.message));
    }
  }

  const handleDecryptViewedResponseField = async (
    questionId: SurveyQuestionsLegacyValue,
    fieldToDecrypt: SurveyQuestionsLegacyValue = 'both',
    responseOverride: SurveyQuestionsLegacyValue = null,
  ) => {
    const decryptContext: SurveyQuestionsLegacyValue = buildDecryptContextSnapshot();
    const taskKey: SurveyQuestionsLegacyValue = buildDecryptTaskKey(
      'viewed',
      questionId,
      fieldToDecrypt,
      responseOverride,
      decryptContext,
    );
    return runDedupedDecryptTask(taskKey, () =>
      handleDecryptViewedResponseFieldInternal(questionId, fieldToDecrypt, responseOverride, decryptContext),
    );
  };

  const getViewedResponseOverrideForQuestion = (
    questionId: SurveyQuestionsLegacyValue,
    responseContainer: SurveyQuestionsLegacyValue = stateRef.current?.parsedViewAddressAnswers,
  ) => {
    return (getViewedResponseOverrideForQuestionHelper as SurveyQuestionsLegacyValue)(
      questionId,
      responseContainer,
      propsRef.current.responderAddress || propsRef.current.viewAddress || '',
    );
  };

  const handleDecryptViewedResponseFieldInternal = async (
    questionId: SurveyQuestionsLegacyValue,
    fieldToDecrypt: SurveyQuestionsLegacyValue = 'both',
    responseOverride: SurveyQuestionsLegacyValue = null,
    decryptContext: SurveyQuestionsLegacyValue = null,
  ) => {
    const context: SurveyQuestionsLegacyValue = decryptContext || buildDecryptContextSnapshot();
    let decryptAttemptToken: SurveyQuestionsLegacyValue = null;
    // Require wallet login (viewer). Decryption is enforced by Lit access control conditions.
    if (!context.loginComplete || !context.account) {
      return false;
    }

    const qid: SurveyQuestionsLegacyValue = String(questionId || '')
      .trim()
      .toLowerCase();
    if (!qid || !responseOverride || typeof responseOverride !== 'object') {
      return false;
    }

    try {
      const responderForLatest: SurveyQuestionsLegacyValue = String(
        responseOverride?.responder || responseOverride?.responderAddress || context.responder || '',
      ).trim();
      const { baselineForDecrypt, ratingEnvelopes }: SurveyQuestionsLegacyValue =
        await prepareViewedQuestionDecryptState({
          questionId: qid,
          fieldToDecrypt,
          responseOverride,
          account: context.account,
          responderForLatest,
          sessionSlug: context.sessionSlug || '',
          networkID: context.networkID,
        });
      if (!isDecryptContextCurrent(context)) {
        return false;
      }

      const attemptStatus: SurveyQuestionsLegacyValue = (
        startQuestionDecryptAttemptStatusHelper as SurveyQuestionsLegacyValue
      )({
        host: engine,
        questionId: qid,
        fieldToDecrypt,
        baselineForDecrypt,
      });
      if (attemptStatus.shouldReturn) return attemptStatus.result;
      decryptAttemptToken = attemptStatus.decryptAttemptToken;

      const { decryptedStateSlice, didUpdate, decryptedImportance, decryptedConviction }: SurveyQuestionsLegacyValue =
        await finalizeQuestionDecryptAttempt({
          questionId: qid,
          fieldToDecrypt,
          baselineForDecrypt,
          ratingEnvelopes,
          account: context.account,
          providerLike: context.provider,
          chainId: attemptStatus.chainId,
          lit: attemptStatus.lit,
          opts: attemptStatus.opts,
        });
      const completionStatus: SurveyQuestionsLegacyValue = (
        applyQuestionDecryptCompletionStatusHelper as SurveyQuestionsLegacyValue
      )({
        host: engine,
        context,
        questionId: qid,
        fieldToDecrypt,
        decryptAttemptToken,
        keysToMark: attemptStatus.keysToMark,
        successStateKind: 'viewed',
        successStateOptions: {
          questionId: qid,
          clearMode: attemptStatus.clearMode,
          didUpdate,
          decryptedStateSlice,
          decryptedImportance,
          decryptedConviction,
        },
      });
      if (completionStatus.shouldReturn) return completionStatus.result;

      return didUpdate;
    } catch (error: any) {
      surveyLog.error(`Error decrypting viewed response ${fieldToDecrypt} for ${questionId}`, error);
      return (applyQuestionDecryptFailureStatusHelper as SurveyQuestionsLegacyValue)({
        host: engine,
        context,
        questionId: qid,
        fieldToDecrypt,
        decryptAttemptToken,
        error,
      });
    }
  };

  const handleDecryptQuestionAnswer = async (
    questionId: SurveyQuestionsLegacyValue,
    fieldToDecrypt: SurveyQuestionsLegacyValue = 'both',
    responseOverride: SurveyQuestionsLegacyValue = null,
  ) => {
    const decryptContext: SurveyQuestionsLegacyValue = buildDecryptContextSnapshot();
    const taskKey: SurveyQuestionsLegacyValue = buildDecryptTaskKey(
      'self',
      questionId,
      fieldToDecrypt,
      responseOverride,
      decryptContext,
    );
    return runDedupedDecryptTask(taskKey, () =>
      handleDecryptQuestionAnswerInternal(questionId, fieldToDecrypt, responseOverride, decryptContext),
    );
  };

  const handleDecryptQuestionAnswerInternal = async (
    questionId: SurveyQuestionsLegacyValue,
    fieldToDecrypt: SurveyQuestionsLegacyValue = 'both',
    responseOverride: SurveyQuestionsLegacyValue = null,
    decryptContext: SurveyQuestionsLegacyValue = null,
  ) => {
    const context: SurveyQuestionsLegacyValue = decryptContext || buildDecryptContextSnapshot();
    let decryptAttemptToken: SurveyQuestionsLegacyValue = null;
    // Require wallet login
    if (!context.loginComplete || !context.account) {
      return false;
    }

    const surveyIndex: SurveyQuestionsLegacyValue = context.surveyIndex;
    const qid = normalizeQuestionIdKey(questionId);
    if (!qid) return false;

    try {
      // If we're viewing someone else's response (via /question/:id/:responder or /survey/:id?address=),
      // decrypt in-place against the viewed response object (do NOT switch to edit mode).
      const { effectiveResponseOverride, hasResponseOverride, isViewedResponseMode }: SurveyQuestionsLegacyValue =
        resolveQuestionDecryptHandlingMode({
          questionId: qid,
          responseOverride,
          viewerAccount: context.account,
          viewedResponder: context.responder || '',
        });
      if (isViewedResponseMode) {
        if (!hasResponseOverride) return false;
        return await handleDecryptViewedResponseField(qid, fieldToDecrypt, effectiveResponseOverride);
      }

      const { baselineForDecrypt, ratingEnvelopes: latestRatingEnvs }: SurveyQuestionsLegacyValue =
        await prepareSelfQuestionDecryptState({
          surveyIndex,
          questionId: qid,
          fieldToDecrypt,
          responseOverride: effectiveResponseOverride,
          userAnswers: stateRef.current.userAnswers,
          account: context.account,
          sessionSlug: context.sessionSlug || '',
          networkID: context.networkID,
        });
      if (!isDecryptContextCurrent(context)) {
        return false;
      }

      const attemptStatus: SurveyQuestionsLegacyValue = (
        startQuestionDecryptAttemptStatusHelper as SurveyQuestionsLegacyValue
      )({
        host: engine,
        questionId: qid,
        fieldToDecrypt,
        baselineForDecrypt,
      });
      if (attemptStatus.shouldReturn) return attemptStatus.result;
      decryptAttemptToken = attemptStatus.decryptAttemptToken;

      const { decryptedStateSlice, didUpdate, decryptedImportance, decryptedConviction }: SurveyQuestionsLegacyValue =
        await finalizeQuestionDecryptAttempt({
          questionId: qid,
          fieldToDecrypt,
          baselineForDecrypt,
          ratingEnvelopes: latestRatingEnvs,
          account: context.account,
          providerLike: context.provider,
          chainId: attemptStatus.chainId,
          lit: attemptStatus.lit,
          opts: attemptStatus.opts,
        });
      const completionStatus: SurveyQuestionsLegacyValue = (
        applyQuestionDecryptCompletionStatusHelper as SurveyQuestionsLegacyValue
      )({
        host: engine,
        context,
        questionId: qid,
        fieldToDecrypt,
        decryptAttemptToken,
        keysToMark: attemptStatus.keysToMark,
        successStateKind: 'self',
        successStateOptions: {
          surveyIndex,
          questionId: qid,
          clearMode: attemptStatus.clearMode,
          didUpdate,
          baselineSlice: baselineForDecrypt,
          decryptedStateSlice,
          decryptedImportance,
          decryptedConviction,
          ratingEnvelopes: latestRatingEnvs,
        },
        onSuccessStateApplied: () => {
          // Decrypting is not an edit: drafts hold only changes, never saved plaintext.
          updateJsonPreview && updateJsonPreview();
        },
      });
      if (completionStatus.shouldReturn) return completionStatus.result;

      return didUpdate;
    } catch (error: any) {
      surveyLog.error(`Error decrypting ${fieldToDecrypt} for ${questionId}`, error);
      return (applyQuestionDecryptFailureStatusHelper as SurveyQuestionsLegacyValue)({
        host: engine,
        context,
        questionId: qid,
        fieldToDecrypt,
        decryptAttemptToken,
        error,
      });
    }
  };

  const {
    resolveFieldEncryptionPolicy,
    buildLitEncryptionOptionsForRecipients,
    buildFieldEncryptionWorkGroups,
    encryptFieldWorkGroups,
    buildSubmitContextSnapshot,
    buildSubmitContextKey,
    isSubmitContextCurrent,
    startSubmitAttempt,
    finishSubmitAttempt,
    handleStaleSubmitContext,
    encryptAndUpload,
    resendDraftTextDeletes,
  } = createSurveyQuestionsSubmitRuntime({
    ...context,
    canUpdateStateForAsyncSnapshot,
    clearDraft,
    clearDraftFor,
    deepClone: (value: SurveyQuestionsLegacyValue) => deepClone(value),
    getAnsweredQuestionsCount,
    getChangedQidsAndFields,
    getDefaultResponseEncryptionAudienceForQid,
    getEffectiveRecipientsForField,
    getEffectiveRecipientsForQid,
    getPendingEditStats: (surveyIndexParam?: SurveyQuestionsLegacyValue) => getPendingEditStats(surveyIndexParam),
    invalidateDiffCaches,
    isQuestionLockedForResponse,
    maybeBlockSubmitUntilQuestionPoolComplete,
    persistDraftSafely,
    prepareJsonAndHash,
    resolveDiffBaselineSlice,
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
    resolveEffectiveResponseGateConfig,
    resolveSessionChainId,
    submitSurveyResponse: (
      overrideState: SurveyQuestionsLegacyValue = null,
      overrideChangedQids: SurveyQuestionsLegacyValue = null,
      submitContext: SurveyQuestionsLegacyValue = null,
    ) => submitSurveyResponse(overrideState, overrideChangedQids, submitContext),
    verifyEncryption: (
      onlyTheseQids: SurveyQuestionsLegacyValue = null,
      sliceOverride: SurveyQuestionsLegacyValue = null,
    ) => verifyEncryption(onlyTheseQids, sliceOverride),
    writeSubmittedResponsesToLocalCaches: (
      params: SurveyQuestionsLegacyValue = {},
      submitContext: SurveyQuestionsLegacyValue = null,
    ) => writeSubmittedResponsesToLocalCaches(params, submitContext),
  });

  const computePendingEditStatsAtIndex = (idx: SurveyQuestionsLegacyValue) => {
    const currentSlice: SurveyQuestionsLegacyValue = (stateRef.current.surveysResponseState &&
      stateRef.current.surveysResponseState[idx]) || {
      answers: {},
      importance: {},
      conviction: {},
      additionalComments: {},
    };
    const { result, newCache }: SurveyQuestionsLegacyValue = computePendingEditStats(
      {
        idx,
        currentSlice,
        userAnswers: stateRef.current.userAnswers,
        existingCache: inst._pendingEditStatsCache,
        diffCacheRef: inst._changedQidsAndFieldsCache,
        questionPool: stateRef.current.questionPool,
        pileQuestions: stateRef.current.pileQuestions,
        questionId: propsRef.current.questionID,
      },
      {
        getChangedQidsAndFields: (i: SurveyQuestionsLegacyValue) => getChangedQidsAndFields(i),
        isQuestionLockedForResponse: (qid: SurveyQuestionsLegacyValue) => isQuestionLockedForResponse(qid),
        buildRatingEnvelopeQidSetFromUserAnswers,
      },
    );
    if (newCache !== inst._pendingEditStatsCache) {
      newCache.diffCacheRef = inst._changedQidsAndFieldsCache;
      inst._pendingEditStatsCache = newCache;
    }
    return result;
  };

  const getPendingEditStats = (surveyIndexParam?: SurveyQuestionsLegacyValue) => {
    const runtimeStrategy: SurveyQuestionsLegacyValue = getRuntimeStrategy();
    if (typeof runtimeStrategy?.getPendingEditStats === 'function') {
      return runtimeStrategy.getPendingEditStats(engine, surveyIndexParam);
    }
    return computePendingEditStatsAtIndex(getActiveSurveyIndex(surveyIndexParam));
  };

  const handleExitEditing = () => {
    executeSurveyExitEditing({
      props: propsRef.current,
      state: stateRef.current,
      buildSliceFromUserAnswers: buildSliceFromUserAnswers,
      buildSliceFromLocalCache: buildSliceFromLocalCache,
      getRenderedQuestionIds: getCurrentRenderedQuestionIds,
      buildEmptyResponseFieldState: buildEmptyResponseFieldState,
      cloneValue: deepClone,
      setState: setState.bind(engine),
      recalculateEditStats: recalculateEditStats,
      persistDraftSafely: persistDraftSafely,
      updateJsonPreview: updateJsonPreview,
      clearDraft: clearDraft,
      updateSubmittedSinceLastEdit,
      onFailure: (error: SurveyQuestionsLegacyValue) => {
        surveyLog.warn('[SurveyQuestions] handleExitEditing failed:', error);
      },
    });
  };

  const verifyEncryption = async (
    onlyTheseQids: SurveyQuestionsLegacyValue = null,
    sliceOverride: SurveyQuestionsLegacyValue = null,
  ) => {
    surveyLog.log('Verifying encryption...');
    const surveyIndex: SurveyQuestionsLegacyValue =
      propsRef.current.isStandalone || propsRef.current.singleQuestionMode ? 0 : propsRef.current.surveyIndex;
    const stateToCheck: SurveyQuestionsLegacyValue =
      sliceOverride || stateRef.current.surveysResponseState[surveyIndex];
    const { passed, failures }: SurveyQuestionsLegacyValue = verifyEncryptionIntegrity(
      stateToCheck,
      onlyTheseQids,
      resolveFieldEncryptionPolicy,
    );

    failures.forEach((msg: SurveyQuestionsLegacyValue) => surveyLog.error(msg));

    if (!passed) {
      throw new Error(
        failures[0] ||
          tr('Encryption verification failed. Some data marked for encryption was not processed correctly.'),
      );
    }
    surveyLog.log('Encryption verification successful.');
    return true;
  };

  const submitSurveyResponse = async (
    overrideState: SurveyQuestionsLegacyValue = null,
    overrideChangedQids: SurveyQuestionsLegacyValue = null,
    submitContext: SurveyQuestionsLegacyValue = null,
  ) => {
    const context: SurveyQuestionsLegacyValue =
      submitContext && typeof submitContext === 'object' ? submitContext : buildSubmitContextSnapshot();
    if (!context.loginComplete) {
      propsRef.current.toggleLoginModal(true);
      return;
    }

    // Use correct survey index for payload + diff gating
    const idx: SurveyQuestionsLegacyValue = context.surveyIndex;

    // Filter the full JSON snapshot by the changed set
    let changedSet: SurveyQuestionsLegacyValue;
    let changedMapForSubmit: SurveyQuestionsLegacyValue = {};
    try {
      const { changedQids, changedMap }: SurveyQuestionsLegacyValue = getChangedQidsAndFields(idx);
      changedMapForSubmit = changedMap || {};
      changedSet = overrideChangedQids ? overrideChangedQids : changedQids || new Set();
    } catch (_: any) {
      changedMapForSubmit = {};
      changedSet = overrideChangedQids ? overrideChangedQids : new Set();
    }

    // If nothing actually changed, stop early (and throw so callers don't mark success)
    if (changedSet.size === 0) {
      inst._submitGuard = false;
      setState(buildSubmitPreparationErrorState());
      throw new Error(tr('No new or changed responses to submit.'));
    }

    // Changed questions upload even when blank: clearing a saved answer is an edit.
    const data: SurveyQuestionsLegacyValue = prepareJsonAndHash(idx, undefined, overrideState, changedSet, true);
    // A retry must not change otherwise identical bytes just because time passed.
    if (context.operationTimestamp && data?.timeStamp) data.timeStamp = context.operationTimestamp;

    // A changed question that cannot be uploaded as it is stays unsaved and is named; it never
    // holds back the other edits, and only rows that reach storage are marked saved.
    inst._heldBackSubmitQids = [];
    inst._heldBackSubmitMessage = '';
    const payloadQids = new Set(
      (context.singleQuestionMode ? [data] : Array.isArray(data?.responses) ? data.responses : []).map(
        (response: SurveyQuestionsLegacyValue) => normalizeQuestionIdKey(response?.questionID),
      ),
    );
    const submitSlice: SurveyQuestionsLegacyValue = overrideState || stateRef.current.surveysResponseState?.[idx] || {};
    const heldBack = new Map<string, 'unlisted' | 'locked' | 'unsaved'>();
    Array.from(changedSet as Set<string>).forEach((qid) => {
      if (
        !payloadQids.has(normalizeQuestionIdKey(qid)) &&
        (hasMeaningfulFieldValue(submitSlice.answers?.[qid]) ||
          hasMeaningfulFieldValue(submitSlice.additionalComments?.[qid]) ||
          submitSlice.importance?.[qid] != null ||
          submitSlice.conviction?.[qid] != null)
      )
        heldBack.set(normalizeQuestionIdKey(qid), 'unlisted');
    });
    const describeHeldBack = () => {
      const questions = [
        ...resolveEditableQuestionList(stateRef.current),
        ...(Array.isArray(stateRef.current.questionPool) ? stateRef.current.questionPool : []),
        ...(Array.isArray(propsRef.current.questionPool) ? propsRef.current.questionPool : []),
      ];
      return Array.from(heldBack, ([qid, reason]) => {
        const prompt = String(
          questions.find((question: SurveyQuestionsLegacyValue) => normalizeQuestionIdKey(question?.id) === qid)
            ?.prompt || '',
        ).trim();
        const name =
          prompt && !isMaskedPromptText(prompt)
            ? tr('“{prompt}”', { prompt })
            : tr('Question {id}…', { id: qid.slice(0, 10) });
        if (reason === 'unsaved') return tr("{name} wasn't saved yet; submit again to send it.", { name });
        return reason === 'locked'
          ? tr(
              "{name} still holds a locked value that can't be sent as it is, so it wasn't submitted. Decrypt it, set its lock again and submit.",
              { name },
            )
          : tr(
              "{name} isn't in this page's question list, so its change wasn't submitted. If it came from an interview, remove that draft; otherwise reload the page and submit again.",
              { name },
            );
      }).join(' ');
    };
    const failPreparation = (message: string): never => {
      inst._submitGuard = false;
      setState(buildSubmitPreparationErrorState(message));
      throw new Error(message);
    };

    let filtered: SurveyQuestionsLegacyValue;
    try {
      filtered = filterChangedResponsesForSubmit({
        data,
        changedSet,
        singleQuestionMode: !!context.singleQuestionMode,
        isStandalone: !!context.isStandalone,
        surveyId: context.surveyId,
        HashZero: ethers.constants.HashZero,
      });
    } catch (e: any) {
      failPreparation(heldBack.size ? describeHeldBack() : e.message || tr('No new or changed responses to submit.'));
    }

    const { surveyId }: SurveyQuestionsLegacyValue = filtered;
    let { questionIds, questionResponses, surveyResponse }: SurveyQuestionsLegacyValue = filtered;

    const submissionContext: SurveyQuestionsLegacyValue = resolveSubmissionGroupContext({
      questionIds,
      surveyId: context.singleQuestionMode ? null : context.surveyId || null,
      fallbackSlug: context.effectiveDraftSlug,
    });
    if (!submissionContext.ok) {
      throw new Error(submissionContext.error);
    }
    const submissionGroupKey: SurveyQuestionsLegacyValue = submissionContext.submissionGroupKey;

    // Rating encryption (importance/conviction):
    // - Preserve existing rating envelopes on non-rating edits (prevents wiping encrypted ratings).
    // - When the answer or a non-blank comment is locked, or the ratings are saved encrypted and no
    //   lock was turned off, ratings are stored in envelopes with the plaintext removed; otherwise
    //   known ratings go public and undecrypted ones keep their envelope.
    try {
      const savedSource = stateRef.current.userAnswers;
      const savedResponses: SurveyQuestionsLegacyValue[] = Array.isArray(savedSource?.responses)
        ? savedSource.responses
        : savedSource
          ? [savedSource]
          : [];
      const cacheScope = resolveQuestionReadCacheContext(context.props || propsRef.current, submissionGroupKey);
      const cachedResponses =
        readQuestionsCache(submissionGroupKey)?.[cacheScope.networkIdStr]?.questionResponses || {};
      const readCachedResponse = (qid: string): SurveyQuestionsLegacyValue => {
        const raw = cachedResponses[qid]?.[String(context.account || '').toLowerCase()];
        try {
          const saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
          return saved && typeof saved === 'object' ? saved : null;
        } catch (_) {
          return null;
        }
      };
      // Per rating field, an envelope from either the saved row or the cache wins over a plaintext
      // value: a row that lost its envelope must never publish a rating storage holds encrypted.
      const ratingSources = questionResponses.map((response: SurveyQuestionsLegacyValue) => {
        const qid = normalizeQuestionIdKey(response.questionID || response.questionId);
        const rows = [
          savedResponses.find((row) => normalizeQuestionIdKey(row?.questionID || row?.questionId) === qid),
          readCachedResponse(qid),
        ];
        const source: SurveyQuestionsLegacyValue = { questionID: qid };
        for (const [fieldKey, envelopeKey] of [
          ['importance', 'importanceEncrypted'],
          ['conviction', 'convictionEncrypted'],
        ]) {
          const row =
            rows.find((candidate) => typeof candidate?.[envelopeKey] === 'string' && candidate[envelopeKey]) ||
            rows.find((candidate) => candidate?.[fieldKey] != null);
          if (row) Object.assign(source, { [fieldKey]: row[fieldKey] ?? null, [envelopeKey]: row[envelopeKey] || '' });
        }
        return source;
      });
      // Re-encrypting an unchanged rating would change its bytes and defeat the
      // upload receipt. Keep prepared bytes only for this operation and input.
      const retryPayloads = context.operationPayloads instanceof Map ? context.operationPayloads : null;
      const inputSignatures = new Map<string, string>();
      const responsesToEncrypt = questionResponses.filter((response: SurveyQuestionsLegacyValue) => {
        const qid = normalizeQuestionIdKey(response.questionID);
        const input = JSON.stringify(response);
        inputSignatures.set(qid, input);
        const prior = retryPayloads?.get(qid);
        if (prior?.input !== input) return true;
        Object.assign(response, deepClone(prior.payload));
        return false;
      });
      await processRatingEnvelopesForSubmit(
        {
          sliceForSubmit:
            overrideState && typeof overrideState === 'object'
              ? overrideState
              : (stateRef.current.surveysResponseState && stateRef.current.surveysResponseState[idx]) || {
                  answers: {},
                  importance: {},
                  conviction: {},
                  additionalComments: {},
                },
          // A standalone pile may hydrate fields without populating userAnswers.
          userAnswersSource: { responses: ratingSources },
          questionResponses: responsesToEncrypt,
          changedMapForSubmit,
          encryptionBaseOpts: {
            sessionSlug: submissionGroupKey,
            sessionConfig: resolveEffectiveResponseGateConfig(submissionGroupKey, context.props || propsRef.current),
            provider: context.provider,
            account: context.account,
            chainId:
              resolveSessionChainId(submissionGroupKey, null, context.props || propsRef.current) || context.chainId,
            surveyId: context.singleQuestionMode || context.isStandalone ? ethers.constants.HashZero : context.surveyId,
            kind: 'rating',
            hasher: stateRef.current.hasher,
          },
        },
        {
          isQuestionLockedForResponse: (qid: SurveyQuestionsLegacyValue) => isQuestionLockedForResponse(qid),
          resolveFieldEncryptionAudience: (
            field: SurveyQuestionsLegacyValue,
            qid: SurveyQuestionsLegacyValue,
            fk: SurveyQuestionsLegacyValue,
          ) => resolveFieldEncryptionAudience(field, qid, fk),
          getEffectiveRecipientsForQid: (qid: SurveyQuestionsLegacyValue) => getEffectiveRecipientsForQid(qid),
          getEffectiveRecipientsForField: ((opts: SurveyQuestionsLegacyValue) =>
            getEffectiveRecipientsForField(opts)) as SurveyQuestionsLegacyValue,
          getDefaultResponseEncryptionAudienceForQid: (qid: SurveyQuestionsLegacyValue) =>
            getDefaultResponseEncryptionAudienceForQid(qid),
          buildLitEncryptionOptionsForRecipients: (r: SurveyQuestionsLegacyValue) =>
            buildLitEncryptionOptionsForRecipients(r),
          encryptEnvelopeValue: (value: SurveyQuestionsLegacyValue, opts: SurveyQuestionsLegacyValue) =>
            (cryptoUtils as SurveyQuestionsLegacyValue).encryptEnvelopeValue(value, opts),
          getImportanceFromResponse,
          getConvictionFromResponse,
          warn: (msg: SurveyQuestionsLegacyValue, err: SurveyQuestionsLegacyValue) => surveyLog.warn(msg, err),
        },
      );
      questionResponses.forEach((response: SurveyQuestionsLegacyValue) => {
        const qid = normalizeQuestionIdKey(response.questionID);
        retryPayloads?.set(qid, { input: inputSignatures.get(qid), payload: deepClone(response) });
      });
    } catch (e: any) {
      surveyLog.error('Failed to encrypt response rating:', e);
      throw e;
    }
    // Regression guard: rating envelope encryption can await Lit/provider work; do
    // not broadcast if the viewer/session changed while that was in flight.
    if (!isSubmitContextCurrent(context)) {
      throw new Error(tr('Submission context changed before broadcast.'));
    }

    // The upload guard refuses a payload with a locked-value mismatch; hold back only that question.
    questionResponses = questionResponses.filter((response: SurveyQuestionsLegacyValue) => {
      try {
        validateNoLockedPlaintextInPayload(response, {
          family: 'question_response_payload',
          path: 'question response',
        });
        return true;
      } catch (_) {
        heldBack.set(normalizeQuestionIdKey(response?.questionID), 'locked');
        return false;
      }
    });
    if (!questionResponses.length) failPreparation(describeHeldBack());
    questionIds = questionResponses.map((response: SurveyQuestionsLegacyValue) => response.questionID);
    if (surveyResponse) surveyResponse = { ...surveyResponse, responses: questionResponses };

    const hashDeps: SurveyQuestionsLegacyValue = {
      hashIdentifier: cryptoUtils?.hashIdentifier?.bind(cryptoUtils),
      isHexString: utils.isHexString,
      id: utils.id,
      HashZero: ethers.constants.HashZero,
      warn: (msg: SurveyQuestionsLegacyValue, err: SurveyQuestionsLegacyValue) => surveyLog.warn(msg, err),
    };
    const hashedQuestionIds: SurveyQuestionsLegacyValue = Array.isArray(questionIds)
      ? questionIds.map((value: SurveyQuestionsLegacyValue) => ensureIdentifierHash(value, hashDeps))
      : [];
    const hashedSurveyId: SurveyQuestionsLegacyValue = ensureIdentifierHash(surveyId, hashDeps);

    // Submit tx (must actually send or we throw)
    const submissionSessionConfig: SurveyQuestionsLegacyValue = resolveEffectiveResponseGateConfig(
      submissionGroupKey,
      context.props,
    );
    const submissionTarget: SurveyQuestionsLegacyValue = resolveSurveySubmitSessionTarget({
      sessionSlug: submissionGroupKey,
      sessionConfig: submissionSessionConfig,
    });
    let tx: SurveyQuestionsLegacyValue;
    let uploadFailure = '';
    try {
      tx = await surveyResponseSubmitPort.submitResponses(
        context.provider,
        hashedQuestionIds,
        questionResponses,
        hashedSurveyId,
        surveyResponse,
        submissionTarget,
        {
          operationId: context.operationId,
          uploadRevisions: context.uploadRevisions,
          onProgress: (saved: number, total: number) => {
            if (total > 1) setState({ submitCountText: tr('{saved} of {total}', { saved, total }) });
          },
        },
      );
    } catch (error: unknown) {
      // Answers a Worker stored before a later upload failed are saved; the rest keep
      // their drafts and are named, so the next Submit sends only those.
      if (!error || typeof error !== 'object' || !('partialReceipt' in error)) throw error;
      const partialReceipt = error.partialReceipt;
      if (
        !partialReceipt ||
        typeof partialReceipt !== 'object' ||
        !('questionResponseRefs' in partialReceipt) ||
        !Array.isArray(partialReceipt.questionResponseRefs) ||
        !partialReceipt.questionResponseRefs.length
      )
        throw error;
      // Answers upload a few at a time, so the stored ones are named by question, not by position.
      // A Submit carries one answer per question (its question ids are a set), so a name is enough.
      const storedIds = new Set(
        partialReceipt.questionResponseRefs.map((ref: SurveyQuestionsLegacyValue) =>
          String(ref?.questionId || '').toLowerCase(),
        ),
      );
      const isStored = (index: number) => storedIds.has(String(hashedQuestionIds[index] || '').toLowerCase());
      tx = { ...partialReceipt, retryPending: true };
      const failureMessage = 'message' in error ? error.message : '';
      // The upload's own error, with the Worker's reason, is the partial error's cause.
      const cause = 'cause' in error && error.cause && typeof error.cause === 'object' ? error.cause : null;
      const stillSaving = [error, cause].some(
        (part) => !!part && 'reason' in part && part.reason === UPLOAD_IN_PROGRESS,
      );
      uploadFailure = stillSaving
        ? PARTIAL_UPLOAD_IN_PROGRESS_MESSAGE
        : tr("Some answers didn't save ({reason}).", {
            reason: String(failureMessage || tr('upload failed')).replace(/\.$/, ''),
          });
      questionResponses.forEach((response: SurveyQuestionsLegacyValue, index: number) => {
        if (!isStored(index)) heldBack.set(normalizeQuestionIdKey(response?.questionID), 'unsaved');
      });
      questionResponses = questionResponses.filter((_response: SurveyQuestionsLegacyValue, index: number) =>
        isStored(index),
      );
      if (surveyResponse) surveyResponse = { ...surveyResponse, responses: questionResponses };
    }

    if (heldBack.size) {
      inst._heldBackSubmitQids = Array.from(heldBack.keys());
      inst._heldBackSubmitMessage = [uploadFailure, describeHeldBack()].filter(Boolean).join(' ');
      setState({ submissionError: inst._heldBackSubmitMessage });
    }
    return normalizeSubmitReceipt(tx, {
      questionResponses,
      surveyResponse,
      surveyId,
      submissionGroupKey,
      deepClone: (obj: SurveyQuestionsLegacyValue) => deepClone(obj),
    });
  };

  const writeSubmittedResponsesToLocalCaches = async (
    params: SurveyQuestionsLegacyValue = {},
    submitContext: SurveyQuestionsLegacyValue = null,
  ) => {
    const context: SurveyQuestionsLegacyValue =
      submitContext && typeof submitContext === 'object' ? submitContext : null;
    const contextProps: SurveyQuestionsLegacyValue = context?.props || propsRef.current;
    return (writeSubmittedResponsesToLocalCachesHelper as SurveyQuestionsLegacyValue)(params, {
      account: context?.account || propsRef.current.account || '',
      effectiveDraftSlug: context?.effectiveDraftSlug || inst._getEffectiveDraftSlug() || '',
      singleQuestionMode: context ? !!context.singleQuestionMode : !!propsRef.current.singleQuestionMode,
      isStandalone: context ? !!context.isStandalone : !!propsRef.current.isStandalone,
      deepClone: (obj: SurveyQuestionsLegacyValue) => deepClone(obj),
      resolveSubmittedCacheWriteContext: (slug: SurveyQuestionsLegacyValue, current = false) =>
        resolveSubmittedCacheWriteContext(current ? propsRef.current : contextProps, slug),
    });
  };

  const { getMemoizedMaskedQuestionVisibility, renderDefaultSurveyQuestionsRoute } = createSurveyQuestionsRouteRuntime({
    ...context,
    closeQuestionTagModal,
    beginQuestionDisplayRender,
    copyJsonToClipboard,
    getMemoizedLockedQuestionGateDetails,
    getPendingStatsSnapshot,
    getQuestionsJson,
    getResponseJson,
    getSurveyJson,
    handleDecryptEdit,
    handleExitEditing,
    handlePrimarySubmitClick,
    handleRevertPendingChanges,
    handleScrollToTop,
    handleShowJsonAtBottom,
    handleStartFresh,
    hasMaskedCurrentQuestionPayload,
    isMaskedPromptText,
    jsonTreeDisplay,
    renderLockedQuestionsPanel,
    renderQuestion,
    renderQuestionAnswer,
    renderSurveyAnswers,
    toggleDisplayAnswerMode,
    toggleShowQuestionsJson,
    toggleShowResponseJson,
    toggleShowSurveyJson,
  });

  return {
    shouldUseAnimationFrameForAutoDecryptSweep,
    clearAutoDecryptSweepScheduling,
    flushQueuedAutoDecryptVisibleSweep,
    queueAutoDecryptVisibleSweep,
    buildAutoDecryptMaskedFieldSignature,
    buildDecryptContextSnapshot,
    buildDecryptContextKey,
    isDecryptContextCurrent,
    canUpdateStateForAsyncSnapshot,
    startSurveyDecryptAttempt,
    canUpdateSurveyDecryptAttempt,
    finishSurveyDecryptAttempt,
    registerQuestionDecryptBusyTokens,
    clearQuestionDecryptBusyTokens,
    ownsQuestionDecryptBusyTokens,
    buildQuestionDecryptOwnedClearState,
    buildQuestionDecryptStaleState,
    buildQuestionDecryptFailureStateForAttempt,
    buildDecryptTaskKey,
    getQuestionFieldTaskKey,
    isQuestionFieldBusy,
    getQuestionFieldDecryptSelection,
    decryptQuestionRatingEnvelopes,
    decryptQuestionRatingEnvelopeMap,
    buildQuestionDecryptExecutionContext,
    buildSurveyDecryptExecutionContext,
    buildViewedResponseDecryptSuccessState,
    buildSelfQuestionDecryptSuccessState,
    buildSurveyDecryptSuccessState,
    syncDecryptedQuestionIntoBaseline,
    mergeLatestEncryptedQuestionFields,
    mergeQuestionResponseOverrideIntoDecryptSlice,
    buildSurveyDecryptSourceState,
    hydrateLatestQuestionDecryptState,
    prepareViewedQuestionDecryptState,
    prepareSelfQuestionDecryptState,
    resolveLatestSurveyDecryptResponse,
    prepareSurveyDecryptAttempt,
    resolveQuestionDecryptHandlingMode,
    prepareQuestionDecryptAttempt,
    finalizeQuestionDecryptAttempt,
    finalizeSurveyDecryptAttempt,
    normalizeBulkDecryptedSliceForSurveyState,
    mergeQuestionRatingEnvelopeState,
    buildQuestionDecryptStartState,
    buildQuestionDecryptFailureState,
    buildViewedResponseDecryptBaseline,
    buildSelfQuestionDecryptBaseline,
    normalizeSingleQuestionViewedResponse,
    runDedupedDecryptTask,
    clearGateSbtHydrationRetry,
    scheduleGateSbtHydrationRetry,
    isResponseJsonPreviewVisible,
    scheduleJsonPreviewUpdate,
    resolveResponseGateConfigBySlug,
    resolveEffectiveResponseGateConfig,
    resolveSessionChainId,
    buildResponseGateConfigSignature,
    invalidateCanDecryptOtherResponsesTracking,
    resetBlockedAutoDecryptSweepInternals,
    resetVisibleAutoDecryptSweepState,
    startCanDecryptOtherResponsesRun,
    isCurrentCanDecryptOtherResponsesRun,
    clearCanDecryptOtherResponsesInFlightIfTracked,
    refreshCanDecryptOtherResponses,
    buildCanDecryptOtherResponsesSignature,
    maybeRefreshCanDecryptOtherResponses,
    emitPendingStats,
    getPendingStatsSnapshot,
    getActiveSurveyIndex,
    didEditDiffInputsChange,
    invalidateDiffCaches,
    runDefaultComponentDidMount,
    runDefaultComponentDidUpdate,
    runDefaultComponentWillUnmount,
    _getDraftScope,
    _getEffectiveDraftSlug,
    getAudioInputWorkerProps,
    buildQuestionDecryptContext,
    buildAutomaticQuestionMetadataFetchOptions,
    hasMaskedCurrentQuestionPayload,
    isMaskedPromptText,
    getQuestionFetchCandidateSlugs,
    cacheQuestionPayloadForSlug,
    applyQuestionPayloadToRenderedPools,
    fetchQuestionPayloadWithDeterministicContext,
    handleReloadMaskedPrompt,
    reloadMaskedQuestionBatch,
    renderPromptWithManualDecrypt,
    renderQuestionTagControl,
    renderQuestionTagDropdown,
    handleQuestionTagSelect,
    closeQuestionTagModal,
    renderQuestionTagDropdownRow,
    getSliderMode,
    setSliderMode,
    getConvictionValueForSlice,
    getImportanceValueForSlice,
    flushDraftPersistAfterSliderChange,
    handleConvictionImportanceChange,
    renderFullQuestionSliderSection,
    renderFullQuestionResponseInput,
    renderFullQuestionAdditionalInput,
    parseEncryptedEnvelope,
    getFieldDecryptState,
    getQuestionFieldDisplayState,
    getQuestionResponseDisplayState,
    getQuestionRenderDisplayState,
    isQuestionPromptMasked,
    getQuestionPayloadDisplayState,
    getAnswerLockDisplayState,
    getGatedPromptNoticeState,
    renderGatedPromptNotice,
    renderFullQuestionGatedPromptCard,
    renderQuestionMaskedPromptCard,
    renderQuestionAnswerLockControl,
    renderQuestionAdditionalLockControl,
    renderFullQuestionFooterIcons,
    renderFullQuestionCardIcons,
    renderQuestionFieldDecryptControl,
    renderFullQuestionCardShell,
    areResponsesConsistent,
    getEditTrackingQuestionIds,
    getIndexedQuestionEntryKeys,
    getChangedQidsAndFields,
    maybeAutoDecryptVisibleFields,
    processAutoDecryptQueue,
    getDraftKey,
    loadDraft,
    migratePersistedDraftForActiveAccount,
    persistDraftSafely,
    persistDraft,
    clearDraft,
    clearDraftFor,
    flushPendingDraft,
    getCurrentRenderedQuestionIds,
    getHydrationQuestionIds,
    buildLocalCacheHydrationSignature,
    getRenderedQuestionIdsForResponseHydration,
    resolveQuestionSlugMapForIds,
    resolveSubmissionGroupContext,
    getMissingRenderedResponseIdsForAccount,
    ensurePriorResponsesForRenderedIds,
    rehydrateDraftForRenderedIds,
    resetFormStateForAccountChange,
    deepClone,
    valuesEqual,
    computeModifiedQuestionsCount,
    handleRevertPendingChanges,
    buildSliceFromUserAnswers,
    resolveDiffBaselineSlice,
    prefillSurveyResponses,
    buildSliceFromLocalCache,
    rehydrateLocalCacheAnswersForRenderedIds,
    toggleAutoDecrypt,
    getLatestQuestionResponse,
    getLatestSurveyResponse,
    loadBookmarks,
    handleBookmarkToggle,
    getAnsweredQuestionsCount,
    recalculateEditStats,
    initializeSurveyResponseState,
    checkAndHandleStartFresh,
    getSurveyQuestionPoolLoadState,
    showTransientSubmitFeedback,
    maybeBlockSubmitUntilQuestionPoolComplete,
    loadQuestionFromCache,
    mergeSurveyResponseState,
    prefillSingleQuestionResponse,
    parseAnswerValue,
    handleStartFresh,
    resolveDecryptSurveyId,
    handleDecryptViewedResponseField,
    getViewedResponseOverrideForQuestion,
    handleDecryptViewedResponseFieldInternal,
    handleDecryptQuestionAnswer,
    handleDecryptQuestionAnswerInternal,
    handleAnswer,
    handleAdditional,
    clearConvictionImportance,
    handleConviction,
    handleImportance,
    toggleAnswerEncryption,
    toggleAdditionalCommentsEncryption,
    toggleDisplayAnswerMode,
    handleShowJsonAtBottom,
    handleScrollToTop,
    getSurveyResponse,
    getSurveyMetadataForJson,
    prepareJsonAndHash,
    updateJsonPreview,
    jsonTreeDisplay,
    handlePrimarySubmitClick,
    getQuestionsJson,
    getResponseJson,
    getSurveyJson,
    copyJsonToClipboard,
    toggleShowQuestionsJson,
    toggleShowResponseJson,
    toggleShowSurveyJson,
    getCommentsOpen,
    toggleComments,
    getLockAudienceDisplayState,
    applyLockAudienceSelection,
    toggleQuestionFieldEncryptionEnabled,
    handleLockAudienceButtonClick,
    renderAnswerLockControl,
    renderQuestion,
    buildResponseGatePolicyCacheKey,
    getQuestionRouteSessionSlug,
    getExplicitResponseGateSessionSlug,
    isResponseGateQuestionFlow,
    resolveResponseGateSessionSlug,
    getResponseGatePolicy,
    getQuestionLookupMap,
    getQuestionById,
    buildGateAudienceSbtItems,
    getQuestionEncryptionGates,
    normalizeFieldAudienceMode,
    getQuestionGateOptions,
    buildFallbackResponseGateOptions,
    getResponseGateOptions,
    getResponseGateOptionById,
    resolveFieldEncryptionGateId,
    buildInheritedAdditionalFieldState,
    getEffectiveRecipientsForField,
    resolveGatedPromptGateNames,
    buildRecipientsFromGates,
    isQuestionLockedForResponse,
    getEffectiveRecipientsForQid,
    hasDefaultResponseGateRecipients,
    getDefaultResponseEncryptionAudience,
    getDefaultResponseEncryptionAudienceForQid,
    normalizeResponseEncryptionAudience,
    buildEmptyResponseFieldState,
    resolveFieldEncryptionAudience,
    normalizeGateLabelText,
    resolveSbtGateLabel,
    collectGateSbtAddressesForHydration,
    hydrateGateSbtLabels,
    buildLockedQuestionGateDetails,
    getLockedQuestionGateSourcePool,
    getMemoizedLockedQuestionGateDetails,
    buildSessionQuestionGateDetails,
    getLockedGateRequirementSentence,
    renderLockedQuestionsPanel,
    resolveGateDisplayLabel,
    resolveConfiguredGateLabel,
    resolveLockAudienceSessionName,
    resolveQuestionGateOption,
    getLockAudienceMenuStateKey,
    isLockAudienceMenuOpen,
    toggleLockAudienceGateDetails,
    toggleLockAudienceMenu,
    applyAnswerEncryptionAudience,
    applyAdditionalEncryptionAudience,
    buildLitEncryptionOptionsForRecipients,
    buildFieldEncryptionWorkGroups,
    encryptFieldWorkGroups,
    buildSubmitContextSnapshot,
    buildSubmitContextKey,
    isSubmitContextCurrent,
    startSubmitAttempt,
    finishSubmitAttempt,
    handleStaleSubmitContext,
    encryptAndUpload,
    computePendingEditStatsAtIndex,
    getPendingEditStats,
    handleExitEditing,
    verifyEncryption,
    submitSurveyResponse,
    writeSubmittedResponsesToLocalCaches,
    renderQuestionAnswer,
    renderSurveyAnswers,
    getMemoizedMaskedQuestionVisibility,
    renderDefaultSurveyQuestionsRoute,
    fetchQuestionPool,
    fetchSurveyResponse,
    fetchSingleQuestionData,
    handleDecryptEdit,
  };
};
