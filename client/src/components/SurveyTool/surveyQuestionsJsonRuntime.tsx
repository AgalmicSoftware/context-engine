import { askForLoginFile, isLoginFileDueError } from '../../utilities/session/loginFileDue';
import type {
  SurveyQuestionsLegacyRecord,
  SurveyQuestionsLegacyValue,
  SurveyQuestionsPrimarySubmitPlan,
} from './surveyQuestionsTypes.js';
import type { SurveyQuestionsSubmitPendingStats } from './surveyQuestionsSubmitController.js';
import { readSessionRecruitmentSource } from './sessionRecruitmentSource';
import { requestSubmitAfterLogin } from './surveySubmitAfterLogin';
import {
  buildSavedAnswerTargetToken,
  collectSubmitQuestionIds,
  readOwnAnswersBeforeUpload,
} from './surveySavedAnswerGate';
import { resolveEditableQuestionList } from './surveyToolResponsePayloadController';
import { isWorkerCanonicalSessionConfig } from '../../utilities/session/sessionCapabilityProjection';
import { copyText } from '../../utilities/ui/copyText';
import { tr } from '../../utilities/i18n/translate';

export const createSurveyQuestionsJsonRuntime = (context: SurveyQuestionsLegacyRecord) => {
  const {
    SurveyQuestionsJsonTree,
    buildCommentsToggleState,
    buildCopiedQuestionsJsonState,
    buildCopiedResponseJsonState,
    buildCopiedSurveyJsonState,
    buildJsonPreviewState,
    buildQuestionsJsonToggleState,
    buildResponseJsonToggleState,
    buildResponsePayload,
    buildSubmittedResponseJson,
    buildSurveyDefinitionJson,
    buildSurveyQuestionsJson,
    buildSurveyQuestionsPrimarySubmitPlan,
    buildSurveyJsonToggleState,
    encryptAndUpload,
    engine,
    getConvictionFromSlice,
    getImportanceFromSlice,
    getPendingEditStats,
    getQuestionEncryptionGates,
    getRuntimeStrategy,
    inst,
    isResponseJsonPreviewVisible,
    normalizeFieldAudienceMode,
    notify,
    propsRef,
    readSurveysCacheRef,
    resolveEffectiveSlug,
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
    resolveResponseJsonContext,
    resolveSlugForIds,
    resolveSurveyQuestionsSubmitPendingStats,
    runSurveyQuestionsSubmitController,
    setManagedTimeout,
    setState,
    shouldUseSubmittedResponseJson,
    stateRef,
    surveyLog,
    surveyQuestionReadsPort,
    surveyResponseStoragePort,
  } = context;

  const getSurveyResponse = async (
    responderAddress: SurveyQuestionsLegacyValue,
    surveyID: SurveyQuestionsLegacyValue,
  ) => {
    const slug: SurveyQuestionsLegacyValue = resolveSlugForIds({
      surveyId: surveyID,
      props: propsRef.current,
      network: propsRef.current.network,
    });
    const surveyAnswers: SurveyQuestionsLegacyValue = await surveyQuestionReadsPort.getSurveyResponse(
      propsRef.current.provider,
      responderAddress,
      surveyID,
      slug,
    );
    return surveyAnswers;
  };

  const getSurveyMetadataForJson = (surveyHash: SurveyQuestionsLegacyValue) => {
    if (!surveyHash) return { surveyTitle: null, sessionName: '' };

    try {
      const slug: SurveyQuestionsLegacyValue = resolveSlugForIds({
        surveyId: surveyHash,
        props: propsRef.current,
        network: propsRef.current.network,
      });
      const responseJsonContext: SurveyQuestionsLegacyValue = resolveResponseJsonContext(propsRef.current, slug);
      const netIdStr: SurveyQuestionsLegacyValue = responseJsonContext.networkIdStr;
      const surveyIdLower: SurveyQuestionsLegacyValue = String(surveyHash || '').toLowerCase();
      const cacheKey: SurveyQuestionsLegacyValue = `${String(slug || '')}|${String(netIdStr || '')}|${surveyIdLower}`;
      const surveysCache: SurveyQuestionsLegacyValue = readSurveysCacheRef(slug) || {};
      if (
        inst._surveyJsonMetaCache.key === cacheKey &&
        inst._surveyJsonMetaCache.source === surveysCache &&
        inst._surveyJsonMetaCache.value
      ) {
        return inst._surveyJsonMetaCache.value;
      }

      let surveyTitle: SurveyQuestionsLegacyValue = null;
      let sessionName: SurveyQuestionsLegacyValue = '';
      const netBucket: SurveyQuestionsLegacyValue = netIdStr ? surveysCache?.[netIdStr] || null : null;
      const survey = netBucket?.surveys?.[surveyIdLower];
      if (survey?.title) surveyTitle = surveyResponseStoragePort.sanitizeSurveyTitleForResponsePayload(survey);
      if (survey?.sessionName) sessionName = survey.sessionName;
      else if (responseJsonContext.sessionConfig?.sessionName) {
        sessionName = responseJsonContext.sessionConfig.sessionName;
      }

      const value: SurveyQuestionsLegacyValue = { surveyTitle, sessionName };
      inst._surveyJsonMetaCache = { key: cacheKey, source: surveysCache, value };
      return value;
    } catch (_: unknown) {
      return { surveyTitle: null, sessionName: '' };
    }
  };

  const prepareJsonAndHash = (
    surveyIndex: SurveyQuestionsLegacyValue,
    responderAddress?: SurveyQuestionsLegacyValue,
    overrideState: SurveyQuestionsLegacyValue = null,
    includeQuestionIds: Iterable<string> | null = null,
    forUpload = false,
  ) => {
    surveyIndex = propsRef.current.isStandalone || propsRef.current.singleQuestionMode ? 0 : surveyIndex;
    const surveyResponseState: SurveyQuestionsLegacyValue =
      overrideState || stateRef.current.surveysResponseState[surveyIndex];
    return buildResponsePayload({
      isStandalone: propsRef.current.isStandalone as SurveyQuestionsLegacyValue,
      singleQuestionMode: propsRef.current.singleQuestionMode as SurveyQuestionsLegacyValue,
      surveyId: propsRef.current.surveyId,
      account: responderAddress || propsRef.current.account,
      surveyIndex,
      surveyResponseState,
      savedInterviewProvenance: stateRef.current.editBaseline?.interviewProvenance,
      researchEnabled:
        (propsRef.current.sessionConfig as { interviewMode?: { researchEnabled?: boolean } } | undefined)?.interviewMode
          ?.researchEnabled !== false,
      refuseWithheldConsent: forUpload,
      questionPool: Array.isArray(stateRef.current.questionPool) ? stateRef.current.questionPool : [],
      pileQuestions: resolveEditableQuestionList(stateRef.current),
      resolveFieldEncryptionAudience: (
        field: SurveyQuestionsLegacyValue,
        qid: SurveyQuestionsLegacyValue,
        fieldKey: SurveyQuestionsLegacyValue,
      ) => resolveFieldEncryptionAudience(field, qid, fieldKey),
      getQuestionEncryptionGates: (q: SurveyQuestionsLegacyValue) => getQuestionEncryptionGates(q),
      resolveFieldEncryptionGateId: (
        field: SurveyQuestionsLegacyValue,
        qid: SurveyQuestionsLegacyValue,
        fieldKey: SurveyQuestionsLegacyValue,
      ) => resolveFieldEncryptionGateId(field, qid, fieldKey),
      normalizeFieldAudienceMode: (
        mode: SurveyQuestionsLegacyValue,
        fieldKey: SurveyQuestionsLegacyValue,
        field: SurveyQuestionsLegacyValue,
      ) => normalizeFieldAudienceMode(mode, fieldKey, field),
      getSurveyMetadataForJson: (hash: SurveyQuestionsLegacyValue) => getSurveyMetadataForJson(hash),
      resolveSessionContext: () => {
        const responseJsonContext: SurveyQuestionsLegacyValue = resolveResponseJsonContext(
          propsRef.current,
          resolveEffectiveSlug(propsRef.current),
        );
        return { sessionName: responseJsonContext.sessionConfig?.sessionName || '' };
      },
      getConvictionFromSlice,
      getImportanceFromSlice,
      sanitizeQuestionPromptForResponsePayload: surveyResponseStoragePort.sanitizeQuestionPromptForResponsePayload,
      recruitmentSource: readSessionRecruitmentSource(resolveEffectiveSlug(propsRef.current)),
      includeQuestionIds,
    });
  };

  const updateJsonPreview = (force: SurveyQuestionsLegacyValue = false) => {
    if (!force && !isResponseJsonPreviewVisible()) return;
    const surveyIndex: SurveyQuestionsLegacyValue =
      propsRef.current.isStandalone || propsRef.current.singleQuestionMode ? 0 : propsRef.current.surveyIndex;
    setState(buildJsonPreviewState(prepareJsonAndHash(surveyIndex)));
  };

  const jsonTreeDisplay = (jsonInput: SurveyQuestionsLegacyValue) => (
    <SurveyQuestionsJsonTree
      jsonInput={jsonInput}
      onInvalidInput={(...args: SurveyQuestionsLegacyValue[]) => surveyLog.error(...args)}
    />
  );

  // Like the pile, a Worker session whose response listing is incomplete reads the
  // responder's own saved answers first, so an edit can never blank saved fields.
  const submitWithSavedAnswers = async (
    pendingStats: SurveyQuestionsSubmitPendingStats,
    invitation?: string,
  ): Promise<unknown> => {
    const props = propsRef.current;
    let renewed = false;
    if (
      props.loginComplete &&
      props.account &&
      !props.isResponsesCacheReady &&
      isWorkerCanonicalSessionConfig(props.sessionConfig)
    ) {
      const surveyIndex = props.isStandalone || props.singleQuestionMode ? 0 : Number(props.surveyIndex || 0);
      // React can batch an immediate read failure with the start of a resumed Submit.
      // Report the start directly so the header can recognize the failure and offer a retry.
      const reading = { isSubmitting: true, submissionError: '', submitCountText: '' };
      setState(reading);
      engine?.emitPendingStats?.(pendingStats, reading);
      const revision = inst._answerEditRevision;
      const read = () =>
        readOwnAnswersBeforeUpload(
          engine,
          () =>
            collectSubmitQuestionIds(
              [
                ...(props.singleQuestionMode && props.questionID ? [{ id: props.questionID }] : []),
                ...(Array.isArray(stateRef.current.questionPool) ? stateRef.current.questionPool : []),
              ],
              stateRef.current.surveysResponseState?.[surveyIndex],
            ),
          new AbortController().signal,
        );
      const target = buildSavedAnswerTargetToken(props);
      const interruption = () => {
        const current = propsRef.current;
        if (
          !inst._isMounted ||
          !current.loginComplete ||
          current.account !== props.account ||
          buildSavedAnswerTargetToken(current) !== target
        )
          return { status: 'stale' } as const;
        if (revision !== inst._answerEditRevision)
          return { status: 'pending', message: tr('Your answers changed. Press Submit again.') } as const;
        return null;
      };
      let outcome = await read();
      // The read and upload share one renewal. Only the same editor can resume.
      if (!interruption() && isLoginFileDueError(outcome) && (await askForLoginFile())) {
        renewed = true;
        outcome = interruption() ?? (await read());
      }
      if (outcome.status === 'ready') outcome = interruption() ?? outcome;
      if (inst._isMounted) {
        setState({ isSubmitting: false, ...('message' in outcome ? { submissionError: outcome.message } : {}) });
      }
      if (outcome.status !== 'ready') {
        inst._submitGuard = false;
        return outcome;
      }
    }
    return invitation || renewed ? encryptAndUpload(null, renewed, invitation) : encryptAndUpload();
  };

  const handlePrimarySubmitClick = (invitation?: string) => {
    const inFlightPlan: SurveyQuestionsPrimarySubmitPlan = buildSurveyQuestionsPrimarySubmitPlan({
      isSubmitting: stateRef.current.isSubmitting,
      submitGuardActive: inst._submitGuard,
    });
    if (inFlightPlan.action === 'inert') return;

    const pendingStats: SurveyQuestionsSubmitPendingStats = resolveSurveyQuestionsSubmitPendingStats({
      getPendingEditStats: typeof getPendingEditStats === 'function' ? () => getPendingEditStats() : undefined,
      fallbackTotal: stateRef.current.modifiedCount || 0,
    });
    const pendingEditCount = pendingStats.total;
    const planBase = {
      account: propsRef.current.account,
      draftSlug: '',
      isStandalone: propsRef.current.isStandalone,
      isSubmitting: stateRef.current.isSubmitting,
      pendingEditCount,
      questionID: propsRef.current.questionID,
      singleQuestionMode: propsRef.current.singleQuestionMode,
      submissionComplete: stateRef.current.submissionComplete,
      submitGuardActive: inst._submitGuard,
      submittedSinceLastEdit: stateRef.current.submittedSinceLastEdit,
      surveyId: propsRef.current.surveyId,
    };
    let plan: SurveyQuestionsPrimarySubmitPlan = buildSurveyQuestionsPrimarySubmitPlan(planBase);
    if (plan.action === 'navigate') {
      plan = buildSurveyQuestionsPrimarySubmitPlan({
        ...planBase,
        draftSlug: inst._getEffectiveDraftSlug(),
      });
    }
    if (plan.action === 'inert') return;
    if (plan.action === 'navigate') {
      runSurveyQuestionsSubmitController({
        plan,
        ports: {
          navigateToResponse: (path: string) => window.history.pushState({}, '', path),
        },
      });
      return;
    }
    runSurveyQuestionsSubmitController({
      plan,
      ports: {
        activateSubmitGuard: () => {
          inst._submitGuard = true;
        },
        dispatchSubmit: () => {
          if (!propsRef.current.loginComplete) requestSubmitAfterLogin(engine);
          void submitWithSavedAnswers(pendingStats, typeof invitation === 'string' ? invitation : undefined);
        },
      },
    });
  };

  const getQuestionsJson = () => {
    return buildSurveyQuestionsJson({
      singleQuestionMode: propsRef.current.singleQuestionMode,
      questionPool: stateRef.current.questionPool,
    });
  };

  const getResponseJson = () => {
    const isViewingSubmitted: SurveyQuestionsLegacyValue = shouldUseSubmittedResponseJson({
      viewAddress: propsRef.current.viewAddress,
      responderAddress: propsRef.current.responderAddress,
      parsedViewAddressAnswers: stateRef.current.parsedViewAddressAnswers,
      isEditing: stateRef.current.isEditing,
      userAnswers: stateRef.current.userAnswers,
    });

    if (isViewingSubmitted) {
      return buildSubmittedResponseJson({
        rawResponse: stateRef.current.parsedViewAddressAnswers || stateRef.current.userAnswers,
        singleQuestionMode: propsRef.current.singleQuestionMode,
      });
    }

    const surveyIndex: SurveyQuestionsLegacyValue =
      propsRef.current.isStandalone || propsRef.current.singleQuestionMode ? 0 : propsRef.current.surveyIndex;
    return prepareJsonAndHash(surveyIndex);
  };

  const getSurveyJson = () => {
    return buildSurveyDefinitionJson({
      isStandalone: propsRef.current.isStandalone,
      singleQuestionMode: propsRef.current.singleQuestionMode,
      surveys: propsRef.current.surveys,
      surveyIndex: propsRef.current.surveyIndex,
      questionPool: stateRef.current.questionPool,
    });
  };

  const copyJsonToClipboard = (json: SurveyQuestionsLegacyValue, type: SurveyQuestionsLegacyValue) => {
    let jsonToUse: SurveyQuestionsLegacyValue = json;

    if (!jsonToUse || (typeof jsonToUse === 'object' && Object.keys(jsonToUse).length === 0)) {
      if (propsRef.current.singleQuestionMode) {
        jsonToUse = getResponseJson();
      }
    }

    if (
      !jsonToUse ||
      (typeof jsonToUse === 'object' &&
        Object.keys(jsonToUse).length === 0 &&
        type !== 'questions' &&
        type !== 'survey')
    ) {
      surveyLog.warn('No valid JSON data to copy for type:', type);
      return;
    }

    const jsonString: SurveyQuestionsLegacyValue =
      typeof jsonToUse === 'string' ? jsonToUse : JSON.stringify(jsonToUse, null, 2);
    void copyText(String(jsonString)).then((copied) => {
      // The panel shows the JSON as a tree, not as text to select.
      if (!copied) {
        notify.error(tr("Copying isn't allowed here, so the JSON wasn't copied."));
        return;
      }
      notify.success(tr('Copied to clipboard'));
      if (type === 'questions') {
        setState(buildCopiedQuestionsJsonState(true));
        setManagedTimeout(() => {
          setState(buildCopiedQuestionsJsonState(false));
        }, 2000);
      } else if (type === 'response') {
        setState(buildCopiedResponseJsonState(true));
        setManagedTimeout(() => {
          setState(buildCopiedResponseJsonState(false));
        }, 2000);
      } else if (type === 'survey') {
        setState(buildCopiedSurveyJsonState(true));
        setManagedTimeout(() => {
          setState(buildCopiedSurveyJsonState(false));
        }, 2000);
      }
    });
  };

  const toggleShowQuestionsJson = () => {
    setState(buildQuestionsJsonToggleState);
  };

  const toggleShowResponseJson = () => {
    setState(buildResponseJsonToggleState, () => {
      if (stateRef.current.showResponseJson) {
        updateJsonPreview(true);
        return;
      }
      if (inst._jsonPreviewTimer) {
        clearTimeout(inst._jsonPreviewTimer);
        inst._jsonPreviewTimer = null;
      }
    });
  };

  const toggleShowSurveyJson = () => {
    setState(buildSurveyJsonToggleState);
  };

  const getCommentsOpen = (questionId: SurveyQuestionsLegacyValue, defaultOpen: SurveyQuestionsLegacyValue = false) => {
    const current: SurveyQuestionsLegacyValue = stateRef.current?.showComments?.[questionId];
    return typeof current === 'boolean' ? current : !!defaultOpen;
  };

  const toggleComments = (questionId: SurveyQuestionsLegacyValue, defaultOpen: SurveyQuestionsLegacyValue = false) => {
    const runtimeStrategy: SurveyQuestionsLegacyValue = getRuntimeStrategy();
    if (typeof runtimeStrategy?.toggleComments === 'function') {
      return runtimeStrategy.toggleComments(engine, questionId, defaultOpen);
    }
    setState((prev: SurveyQuestionsLegacyValue) => buildCommentsToggleState(prev, questionId, defaultOpen));
  };

  return {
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
  };
};
