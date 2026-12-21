import { tr } from '../../utilities/i18n/translate';
import { consentSignature } from './sessionInterviewConsent';
import { normalizeQuestionIdKey } from './surveyToolSignatures';
import type { SurveyQuestionsLegacyRecord, SurveyQuestionsLegacyValue } from './surveyQuestionsTypes.js';

export type SurveyQuestionsDraftPersistenceRuntime = SurveyQuestionsLegacyRecord;

export const createSurveyQuestionsDraftPersistenceRuntime = (
  context: SurveyQuestionsLegacyRecord,
): SurveyQuestionsDraftPersistenceRuntime => {
  const {
    buildPersistDraftAllowedQuestionIds,
    buildPersistedDraftMapsForAllowedIds,
    buildPersistedDraftPayload,
    buildPersistedDraftQuestionRemovalPlan,
    buildPersistedDraftTrackingAfterLoad,
    buildPersistedDraftTrackingAfterScopedDelete,
    buildPersistedDraftTrackingAfterWrite,
    buildPersistedDraftTrackingClearedState,
    buildPersistedDraftTrackingOnKeyChange,
    buildPersistedDraftWritePlan,
    buildRatingEnvelopeQidSetFromUserAnswers,
    buildSurveyDraftLoadPlan,
    buildSurveyDraftSemanticSignature,
    buildSurveyDraftStorageKey,
    buildSurveyDraftStorageVariantKeys,
    getChangedQidsAndFields,
    getHydrationQuestionIds,
    inst,
    loadPreviousPersistedDraftSnapshot,
    measureSync,
    mergePersistedDraftPayloads,
    normalizeFieldAudienceMode,
    parsePersistedDraftStorageValue,
    propsRef,
    resolveDraftStorageContext,
    resolveFieldEncryptionAudience,
    resolveFieldEncryptionGateId,
    setState,
    stateRef,
    surveyLog,
  } = context;

  const setDraftPersistenceError = (message = '') => {
    if (stateRef.current.draftPersistenceError === message) return;
    setState?.({ draftPersistenceError: message });
  };
  const reportDraftPersistenceFailure = () =>
    setDraftPersistenceError(
      tr('Draft changes are only in memory. Keep this tab open and copy your answers before leaving.'),
    );

  // A missing session may still resolve to a Worker. Never read, write, or
  // purge an unscoped pending key while that authority is unknown.
  const getReadyDraftContext = () => {
    const draftContext = resolveDraftStorageContext(propsRef.current, inst._getEffectiveDraftSlug());
    return draftContext?.networkIdStr && !draftContext.error ? draftContext : null;
  };

  const getDraftKey = () => {
    try {
      const draftContext = getReadyDraftContext();
      if (!draftContext) return null;
      const slug: SurveyQuestionsLegacyValue = draftContext.sessionSlug || '';
      const networkIdStr: SurveyQuestionsLegacyValue = draftContext.networkIdStr;
      const surveyScope: SurveyQuestionsLegacyValue = inst._getDraftScope();
      return buildSurveyDraftStorageKey({
        draftAuthorityKey: draftContext.draftAuthorityKey,
        sessionSlug: slug,
        networkIdStr: networkIdStr || '__pending__',
        account: propsRef.current?.account,
        surveyScope,
      });
    } catch (e: unknown) {
      return null;
    }
  };

  const loadDraft = () => {
    try {
      const draftContext = getReadyDraftContext();
      if (!draftContext) return null;
      const slug: SurveyQuestionsLegacyValue = draftContext.sessionSlug || '';
      const networkIdStr: SurveyQuestionsLegacyValue = draftContext.networkIdStr;

      const surveyScope: SurveyQuestionsLegacyValue = inst._getDraftScope();
      const accountLower: SurveyQuestionsLegacyValue = (propsRef.current?.account || '').toLowerCase();
      const {
        primaryAnonKey: anonKey,
        primaryAccountKey: acctKey,
        compatAnonKey: anonCompatKey,
        compatAccountKey: acctCompatKey,
        pendingAccountKey: pendingKey,
        perQuestionAnonKey: anonPerQidKey,
        perQuestionAccountKey: acctPerQidKey,
      }: SurveyQuestionsLegacyValue = buildSurveyDraftStorageVariantKeys({
        draftAuthorityKey: draftContext.draftAuthorityKey,
        sessionSlug: slug,
        networkIdStr,
        account: accountLower,
        surveyScope,
        questionId: propsRef.current.questionID,
        includePerQuestionScope: !!propsRef.current.singleQuestionMode,
      });

      const readAndParse: SurveyQuestionsLegacyValue = (key: SurveyQuestionsLegacyValue) => {
        if (!key) return null;
        try {
          const raw: SurveyQuestionsLegacyValue = sessionStorage.getItem(key);
          if (!raw) return null;
          const parsedResult: SurveyQuestionsLegacyValue = parsePersistedDraftStorageValue({ raw });
          if (parsedResult.status !== 'valid') {
            try {
              sessionStorage.removeItem(key);
            } catch (e: unknown) {
              surveyLog.warn('SurveyTool: fallback', e);
            }
            return null;
          }
          return { raw: parsedResult.raw, obj: parsedResult.payload };
        } catch (e: unknown) {
          reportDraftPersistenceFailure();
          return null;
        }
      };
      const pend: SurveyQuestionsLegacyValue = readAndParse(pendingKey);
      const perQidAnon: SurveyQuestionsLegacyValue = anonPerQidKey ? readAndParse(anonPerQidKey) : null;
      const perQidAcct: SurveyQuestionsLegacyValue = acctPerQidKey ? readAndParse(acctPerQidKey) : null;
      const rawDraftByKey: SurveyQuestionsLegacyValue = new Map([
        ...(pend ? [[pendingKey, pend]] : []),
        ...(perQidAnon ? [[anonPerQidKey, perQidAnon]] : []),
        ...(perQidAcct ? [[acctPerQidKey, perQidAcct]] : []),
      ] as SurveyQuestionsLegacyValue);
      const loadPlan: SurveyQuestionsLegacyValue = buildSurveyDraftLoadPlan({
        hasAccount: !!accountLower,
        primaryAccountKey: acctKey,
        primaryAnonKey: anonKey,
        compatAccountKey: acctCompatKey,
        compatAnonKey: anonCompatKey,
        pendingAccountKey: pendingKey,
        perQuestionAccountKey: acctPerQidKey,
        perQuestionAnonKey: anonPerQidKey,
      });

      const draftHits: SurveyQuestionsLegacyValue = [];
      for (const step of loadPlan) {
        const hit: SurveyQuestionsLegacyValue = rawDraftByKey.get(step.readKey) || readAndParse(step.readKey);
        if (!hit) continue;
        // Older signed-out drafts recorded {} as if this account had no saved
        // answer. Only an account's own draft can establish that baseline.
        const guest = !accountLower || [anonKey, anonCompatKey, anonPerQidKey].includes(step.readKey);
        if (guest && hit.obj.baseline) {
          const baseline = Object.fromEntries(
            Object.entries(hit.obj.baseline).filter(([, entry]) => entry && Object.keys(entry).length),
          );
          draftHits.push({ ...step, ...hit, obj: { ...hit.obj, baseline } });
        } else {
          draftHits.push({ ...step, ...hit });
        }
      }

      if (draftHits.length === 0) return null;

      const mergedDraft: SurveyQuestionsLegacyValue = mergePersistedDraftPayloads({
        drafts: draftHits.map((hit: SurveyQuestionsLegacyValue) => hit.obj),
      });
      if (!mergedDraft) return null;

      const targetKey: SurveyQuestionsLegacyValue = accountLower ? acctKey : anonKey;
      const mergedRaw: SurveyQuestionsLegacyValue = JSON.stringify(mergedDraft);
      const targetHit: SurveyQuestionsLegacyValue = draftHits.find(
        (hit: SurveyQuestionsLegacyValue) => hit.readKey === targetKey,
      );
      const shouldWriteTarget: SurveyQuestionsLegacyValue =
        !!targetKey &&
        (!targetHit ||
          targetHit.raw !== mergedRaw ||
          draftHits.some((hit: SurveyQuestionsLegacyValue) => hit.readKey !== targetKey || hit.writeKey));

      let wroteTarget: SurveyQuestionsLegacyValue = !shouldWriteTarget;
      if (shouldWriteTarget) {
        try {
          sessionStorage.setItem(targetKey, mergedRaw);
          wroteTarget = true;
        } catch (e: unknown) {
          reportDraftPersistenceFailure();
          surveyLog.warn('SurveyTool: fallback', e);
        }
      }

      if (wroteTarget && targetKey) {
        draftHits.forEach((hit: SurveyQuestionsLegacyValue) => {
          if (!hit.readKey || hit.readKey === targetKey) return;
          try {
            sessionStorage.removeItem(hit.readKey);
          } catch (e: unknown) {
            surveyLog.warn('SurveyTool: fallback', e);
          }
        });
      }

      if (targetKey && wroteTarget) {
        rawDraftByKey.set(targetKey, { raw: mergedRaw, obj: mergedDraft });
      }

      return mergedDraft;
    } catch (e: unknown) {
      return null;
    }
  };

  const migratePersistedDraftForActiveAccount = () => {
    try {
      if (!propsRef.current?.account) return null;
      return loadDraft();
    } catch (e: unknown) {
      surveyLog.warn('SurveyTool: fallback', e);
      return null;
    }
  };

  const persistDraftSafely = (delayMs: SurveyQuestionsLegacyValue = 150) => {
    if (inst._persistTimer) clearTimeout(inst._persistTimer);
    inst._persistTimerKey = getDraftKey();
    inst._persistTimer = setTimeout(flushPendingDraft, delayMs);
  };

  // Also runs on pagehide: a reload or closed tab never unmounts React, so a
  // write still waiting on the timer would lose the last keystrokes.
  const flushPendingDraft = () => {
    if (!inst._persistTimer) return;
    clearTimeout(inst._persistTimer);
    inst._persistTimer = null;
    // A pending edit belongs to the source that scheduled it, even if the
    // component survives a same-slug Worker/account/survey switch.
    if (getDraftKey() !== inst._persistTimerKey) return;
    persistDraft();
  };

  const persistDraft = () =>
    measureSync('ce.surveyQuestions.persistDraft', () => {
      try {
        const key: SurveyQuestionsLegacyValue = getDraftKey();

        // Guard null key and clean up malformed JSON
        if (!key) {
          reportDraftPersistenceFailure();
          return;
        }
        const keyTracking: SurveyQuestionsLegacyValue = buildPersistedDraftTrackingOnKeyChange({
          nextDraftKey: key,
          lastDraftKey: inst._lastDraftKey,
          lastDraftJSON: inst._lastDraftJSON,
          lastDraftSemanticSignature: inst._lastDraftSemanticSignature,
          draftParseCache: inst._draftParseCache,
        });
        inst._applyDraftTrackingState(keyTracking);

        migratePersistedDraftForActiveAccount();

        // Preload prior persisted answers so we don't prune non-rendered QIDs
        const {
          prevAnswers,
          prevBaseline,
          prevDraftRaw,
          prevSemanticSignature,
          nextDraftParseCache,
          shouldResetDraftTracking,
        }: SurveyQuestionsLegacyValue = loadPreviousPersistedDraftSnapshot(
          {
            key,
            lastDraftKey: inst._lastDraftKey,
            lastDraftJSON: inst._lastDraftJSON,
            lastDraftSemanticSignature: inst._lastDraftSemanticSignature,
            draftParseCache: inst._draftParseCache,
          },
          {
            readDraftRaw: (draftKey: SurveyQuestionsLegacyValue) => sessionStorage.getItem(draftKey) || '',
            removeDraftRaw: (draftKey: SurveyQuestionsLegacyValue) => sessionStorage.removeItem(draftKey),
            buildSemanticSignature: buildSurveyDraftSemanticSignature,
          },
        );
        const loadTracking: SurveyQuestionsLegacyValue = buildPersistedDraftTrackingAfterLoad({
          lastDraftKey: inst._lastDraftKey,
          lastDraftJSON: inst._lastDraftJSON,
          lastDraftSemanticSignature: inst._lastDraftSemanticSignature,
          draftParseCache: inst._draftParseCache,
          nextDraftParseCache,
          shouldResetDraftTracking,
        });
        inst._applyDraftTrackingState(loadTracking);

        const surveyIndex: SurveyQuestionsLegacyValue =
          propsRef.current.isStandalone || propsRef.current.singleQuestionMode ? 0 : propsRef.current.surveyIndex;
        const slice: SurveyQuestionsLegacyValue = (stateRef.current.surveysResponseState &&
          stateRef.current.surveysResponseState[surveyIndex]) || {
          answers: {},
          importance: {},
          conviction: {},
          additionalComments: {},
        };

        const baselineSlice: SurveyQuestionsLegacyValue = stateRef.current.editBaseline || {
          answers: {},
          importance: {},
          conviction: {},
          additionalComments: {},
        };
        // Only persist rendered (or all if none rendered), edited questions, and every pending
        // consent change: the pile renders only a few cards, but a withdrawal must outlive a reload.
        const renderedIds: SurveyQuestionsLegacyValue = getHydrationQuestionIds();
        const pendingConsentQids = Object.entries(slice.interviewProvenance || {})
          .filter(
            ([qid, consent]) =>
              consentSignature(consent) !== consentSignature(baselineSlice.interviewProvenance?.[qid]),
          )
          .map(([qid]) => qid);
        const dirtyQids: SurveyQuestionsLegacyValue = [...(inst._draftDirtyQids || []), ...pendingConsentQids];
        // View all lists every question, but a stored draft for one it has not restored yet is
        // not in the form, so this save keeps it unless the person has edited that question here.
        const viewAllSync = inst._viewAllSync;
        const kept = new Set(
          [...dirtyQids, ...(viewAllSync?.restored || [])].map((questionId: string) =>
            normalizeQuestionIdKey(questionId),
          ),
        );
        const allowed: SurveyQuestionsLegacyValue = buildPersistDraftAllowedQuestionIds({
          renderedQuestionIds: renderedIds,
          dirtyQuestionIds: dirtyQids,
          slice,
        }).filter((questionId: string) => !viewAllSync || kept.has(questionId));
        // Start from previous draft answers/baseline so non-rendered QIDs survive,
        // then overwrite only the currently allowed question set with its edited fields.
        const { answersObj, baselineObj }: SurveyQuestionsLegacyValue = buildPersistedDraftMapsForAllowedIds({
          allowedQuestionIds: allowed,
          slice,
          baselineSlice,
          changedFieldsByQid: getChangedQidsAndFields(surveyIndex)?.changedMap,
          prevAnswers,
          prevBaseline,
          // A signed-out cache cannot tell us what the next account has saved.
          savedAnswersKnown: !!(
            propsRef.current?.account &&
            propsRef.current.loginComplete &&
            propsRef.current.isResponsesCacheReady
          ),
          encryptedRatingQids: buildRatingEnvelopeQidSetFromUserAnswers(stateRef.current.userAnswers),
          resolvers: {
            resolveFieldEncryptionAudience: resolveFieldEncryptionAudience,
            resolveFieldEncryptionGateId: resolveFieldEncryptionGateId,
            normalizeFieldAudienceMode: normalizeFieldAudienceMode,
          },
        });

        if (Object.keys(answersObj).length === 0) {
          // No meaningful draft → clear both scoped variants (and SQM compat)
          clearDraft();
          return;
        }

        const draftContext = getReadyDraftContext();
        if (!draftContext) return;
        const slug: SurveyQuestionsLegacyValue = draftContext.sessionSlug || '';
        const persistWritePlan: SurveyQuestionsLegacyValue = buildPersistedDraftWritePlan({
          draftAuthorityKey: draftContext.draftAuthorityKey,
          draftKey: key,
          sessionSlug: slug,
          networkIdStr: draftContext.networkIdStr,
          account: propsRef.current?.account,
          surveyScope: inst._getDraftScope(),
          singleQuestionMode: propsRef.current.singleQuestionMode,
        });
        const payload: SurveyQuestionsLegacyValue = buildPersistedDraftPayload({
          draftContext,
          singleQuestionMode: propsRef.current.singleQuestionMode,
          questionId: propsRef.current.questionID,
          surveyId: propsRef.current.surveyId,
          answersObj,
          // Keep baseline in storage; prefill/merge logic depends on it to avoid false dirty diffs.
          baselineObj,
        });

        const nextSemanticSignature: SurveyQuestionsLegacyValue = buildSurveyDraftSemanticSignature(payload);
        if (nextSemanticSignature && nextSemanticSignature === prevSemanticSignature) {
          inst._lastDraftJSON = prevDraftRaw || inst._lastDraftJSON;
          inst._lastDraftSemanticSignature = nextSemanticSignature;
          if (inst._draftDirtyQids) inst._draftDirtyQids.clear();
          return;
        }

        const nextJson: SurveyQuestionsLegacyValue = JSON.stringify(payload);
        if (nextJson === inst._lastDraftJSON) return;
        try {
          sessionStorage.setItem(key, nextJson);
        } catch (e: unknown) {
          reportDraftPersistenceFailure();
          surveyLog.warn('SurveyTool: draft persistence failed', e);
          return;
        }

        setDraftPersistenceError();

        // SQM compat mirror under :questions (without :q:<qid>) for tooling/tests
        if (persistWritePlan.compatWriteKey) {
          try {
            sessionStorage.setItem(persistWritePlan.compatWriteKey, nextJson);
          } catch (e: unknown) {
            surveyLog.warn('SurveyTool: fallback', e);
          }
        }

        const writeTracking: SurveyQuestionsLegacyValue = buildPersistedDraftTrackingAfterWrite({
          key,
          raw: nextJson,
          payload,
          semanticSignature: nextSemanticSignature,
        });
        inst._applyDraftTrackingState(writeTracking);
        if (inst._draftDirtyQids) inst._draftDirtyQids.clear();

        persistWritePlan.staleAnonKeys.forEach((draftKey: SurveyQuestionsLegacyValue) => {
          try {
            sessionStorage.removeItem(draftKey);
          } catch (e: unknown) {
            surveyLog.warn('SurveyTool: fallback', e);
          }
        });
      } catch (e: unknown) {
        reportDraftPersistenceFailure();
        surveyLog.warn('SurveyTool: fallback', e);
      }
    });

  const clearDraft = () => {
    try {
      const draftContext = getReadyDraftContext();
      if (!draftContext) return null;
      const slug: SurveyQuestionsLegacyValue = draftContext.sessionSlug || '';
      const networkIdStr: SurveyQuestionsLegacyValue = draftContext.networkIdStr;

      const surveyScope: SurveyQuestionsLegacyValue = inst._getDraftScope();
      const accountLower: SurveyQuestionsLegacyValue = (propsRef.current?.account || '').toLowerCase() || 'anon';
      const { purgeKeys }: SurveyQuestionsLegacyValue = buildSurveyDraftStorageVariantKeys({
        draftAuthorityKey: draftContext.draftAuthorityKey,
        sessionSlug: slug,
        networkIdStr,
        account: accountLower,
        surveyScope,
      });

      let cleared = true;
      purgeKeys.forEach((k: SurveyQuestionsLegacyValue) => {
        try {
          sessionStorage.removeItem(k);
        } catch (e: unknown) {
          cleared = false;
          surveyLog.warn('SurveyTool: fallback', e);
        }
      });

      const clearedTracking: SurveyQuestionsLegacyValue = buildPersistedDraftTrackingClearedState();
      inst._applyDraftTrackingState(clearedTracking);
      if (cleared) setDraftPersistenceError();
    } catch (e: unknown) {
      surveyLog.warn('SurveyTool: fallback', e);
    }
  };

  const clearDraftFor = (qid: SurveyQuestionsLegacyValue) => {
    try {
      const draftContext = getReadyDraftContext();
      if (!draftContext) return null;
      const slug: SurveyQuestionsLegacyValue = draftContext.sessionSlug || '';
      const networkIdStr: SurveyQuestionsLegacyValue = draftContext.networkIdStr;

      const surveyScope: SurveyQuestionsLegacyValue = inst._getDraftScope();
      const accountLower: SurveyQuestionsLegacyValue = (propsRef.current?.account || '').toLowerCase() || 'anon';
      const qidLower: SurveyQuestionsLegacyValue = (qid || '').toLowerCase();
      const { purgeKeys }: SurveyQuestionsLegacyValue = buildSurveyDraftStorageVariantKeys({
        draftAuthorityKey: draftContext.draftAuthorityKey,
        sessionSlug: slug,
        networkIdStr,
        account: accountLower,
        surveyScope,
        questionId: qidLower,
        includePerQuestionScope: !!propsRef.current.singleQuestionMode,
      });

      purgeKeys.forEach((key: SurveyQuestionsLegacyValue) => {
        try {
          const raw: SurveyQuestionsLegacyValue = sessionStorage.getItem(key);
          if (!raw) return;
          const removalPlan: SurveyQuestionsLegacyValue = buildPersistedDraftQuestionRemovalPlan({
            raw,
            questionId: qidLower,
            buildSemanticSignature: buildSurveyDraftSemanticSignature,
          });
          if (removalPlan.action === 'delete-storage') {
            try {
              sessionStorage.removeItem(key);
            } catch (e: unknown) {
              surveyLog.warn('SurveyTool: fallback', e);
            }
            const deleteTracking: SurveyQuestionsLegacyValue = buildPersistedDraftTrackingAfterScopedDelete({
              key,
              lastDraftKey: inst._lastDraftKey,
              lastDraftJSON: inst._lastDraftJSON,
              lastDraftSemanticSignature: inst._lastDraftSemanticSignature,
              draftParseCache: inst._draftParseCache,
            });
            inst._applyDraftTrackingState(deleteTracking);
            return;
          }
          if (removalPlan.action === 'update-storage' && removalPlan.nextPayload && removalPlan.nextJson) {
            sessionStorage.setItem(key, removalPlan.nextJson);
            const writeTracking: SurveyQuestionsLegacyValue = buildPersistedDraftTrackingAfterWrite({
              key,
              raw: removalPlan.nextJson,
              payload: removalPlan.nextPayload,
              semanticSignature: removalPlan.nextSemanticSignature,
            });
            inst._applyDraftTrackingState(writeTracking);
          }
        } catch (e: unknown) {
          surveyLog.warn('SurveyTool: fallback', e);
        }
      });
    } catch (e: unknown) {
      surveyLog.warn('SurveyTool: fallback', e);
    }
  };

  return {
    clearDraft,
    clearDraftFor,
    flushPendingDraft,
    getDraftKey,
    loadDraft,
    migratePersistedDraftForActiveAccount,
    persistDraft,
    persistDraftSafely,
  };
};
