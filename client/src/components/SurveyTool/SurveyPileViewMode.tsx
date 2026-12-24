import { askForLoginFile, isLoginFileDueError } from '../../utilities/session/loginFileDue';
import { isWorkerCanonicalSessionConfig } from '../../utilities/session/sessionCapabilityProjection';
import { planDraftTextSync, syncDraftText } from './sessionInterviewDraftText';
import { requestSubmitAfterLogin } from './surveySubmitAfterLogin';
import {
  getChangedInterviewConsentQids,
  capInterviewTranscript,
  isWithheldConsent,
  keepConsentWithdrawals,
  resolveConsentFlags,
  type InterviewConsentOverrides,
} from './sessionInterviewConsent';
import {
  buildSessionInterviewActiveSubmitContextToken,
  buildSessionInterviewResponseSlice,
  buildSessionInterviewSubmitContextToken,
  collectSubmitQuestionIds,
  ensureSessionInterviewCachedAnswers,
  loadSessionInterviewOwnAnswers,
  readOwnAnswersBeforeUpload,
} from './surveySavedAnswerGate';
import QuadraticAllocationInput from './QuadraticAllocationInput';
/** @file SurveyPileViewMode.tsx */

import React from 'react';
import {
  CHOICE_ADVANCE_DELAY_MS,
  resolvePileAutoAdvanceEnabled,
  SCROLL_MOVE_PX,
  SCROLL_TAP_GUARD_MS,
} from './surveyPileNavigation';
// Styles
import '../../assets/css/contextEngine.scss';
import styles from './SurveyTool.module.scss';

import QuestionFilter from './QuestionFilter';
import LazyFallback from '../Shared/LazyFallback';
import BinaryChoiceInput from './BinaryChoiceInput';
import MultichoiceQuestionInput from './MultichoiceQuestionInput';
import { choiceKindLabel } from './surveyToolResponseState';
import { selectionLimit } from '../../../../shared/questions/answerValue.mjs';
import AnswerTooLongNotice from './AnswerTooLongNotice';
import { extractSingleQuestionOptionsFromCandidate } from './singleQuestionResponseHelpers.js';
import SurveyAudioFieldInput from './SurveyAudioFieldInput';
import SurveyQuestionsFullQuestionSliderSection from './SurveyQuestionsFullQuestionSliderSection';
import {
  buildNoPendingPileSubmitFeedbackPlan,
  buildPileSubmitRailViewState,
  pileAnswerIsGiven,
  buildPileSubmitViewState,
  buildPileWorkspaceViewState,
  buildPileFilterActivePatch,
  buildPileLoadingElapsedPatch,
  buildPileLoadingPatch,
  buildPileNavCounterVisiblePatch,
  buildPileShowLongLoadingPatch,
  buildPileSubmissionCompletePatch,
  buildPileSubmitTempTextPatch,
  resolveEarlyVisiblePileQuestions,
  shouldPreferPileGatedEmptyState,
  type EarlyVisiblePileQuestion,
} from './surveyPileViewState.js';
import {
  renderPileActiveQuestionCard,
  renderPileCardShell as renderPileCardShellView,
  renderPileGatedPromptCard as renderPileGatedPromptCardView,
} from './surveyPileActiveQuestionCard';
import {
  renderPileAdditionalEditorRow as renderPileAdditionalEditorRowView,
  renderPileCommentsSection as renderPileCommentsSectionView,
  renderPileQuestionIcons as renderPileQuestionIconsView,
  renderPileFooterSection as renderPileFooterSectionView,
} from './surveyPileQuestionSections';
import { renderPileInteractionSurface, questionAccessNotice } from './surveyPileInteractionSurface';
import {
  buildPileBaselineCheckPlan,
  buildPileBaselineConsistencyPlan,
  readPileScopedQuestionResponses,
} from './surveyPileBaselineSync';
import {
  bindPileEngineMethod,
  bindPileMethod,
  createPileViewInstanceFields,
  type PileControllerStateLike,
  type PileQuestionRecord,
  type PileQuestionResponsesMap,
  type PileViewModeEngine,
} from './surveyPileRuntimeBinding';
import {
  buildPileComponentUpdatePlan,
  buildPileContextResetState,
  buildPileQuestionProgressSignals,
  pickScopedPileQuestionProgress,
} from './surveyPileLifecycle';
import {
  buildPileEmptyProbeStatePlan,
  buildPileNoNetworkLoadPlan,
  buildPileResponseCountsCachePlan,
} from './surveyPileLoadController';
import {
  buildPileEmptyProbePlan,
  buildPileLoadFailureState,
  buildPileLoadProgressState,
} from './surveyPileLoadPlanner';
import { loadPileScopeCacheSnapshot } from './surveyPileScopeCacheData';
import { isPendingQuestionMetadataPlaceholder } from './surveyQuestionMetadataPlaceholders.js';
import {
  buildPileFilterResultPlan,
  buildPileLoadResultPlan,
  buildPileQuestionPipelineState,
  keepReachedPileCards,
  rewordShownPileCards,
} from './surveyPileQuestionFlow';
import { arePileQuestionListsEquivalent } from './surveyPileQuestionListEquivalence';
import { buildPileVisibleResponseSignature as buildPileVisibleResponseSignatureHelper } from './surveyPileResponseSignature';
import { buildPileVisibleQuestionIds } from './surveyPileVisibleQuestionIds';
import {
  executeEnsureVisiblePileResponseState,
  executePileInitializeResponseState,
  executePileQuestionSetHydration,
  shouldInitializePileResponses,
} from './surveyPileResponseController';
import { resolveSurveyToolWorkerTargetSignature } from './surveyToolWorkerCacheIsolation';
import { savedAnswersLoadFailed } from '../MainSite/SavedAnswersNotice';
import PileEndOfSetCard from './PileEndOfSetCard';
import {
  buildClearedTransientSubmitFeedbackState,
  buildTransientSubmitFeedbackState,
  normalizeTransientSubmitFeedbackDurationMs,
} from './surveyQuestionSubmitFeedback.js';
import { buildRenderedQuestionIdsFromPileWindow } from './surveyQuestionScope.js';
import {
  LISTENING_MODE_QUERY_VALUE,
  buildListeningModeSearch,
  isListeningModeQueryEnabled,
} from '../../utilities/audio/rollingTranscription';
import { SESSION_VOICE_MODE_QUERY_VALUES } from './sessionVoiceModeQuery';
import {
  buildSessionVoiceModeSearch,
  clearInterviewPrefillHash,
  hasInterviewPrefillHash,
  INTERVIEW_PROMPT_VERSION,
  isInterviewFeatureEnabled,
  isPackedInterviewPrefillHash,
  opensSessionVoiceChooser,
  parseInterviewPrefillJson,
  readInterviewPrefillFromHash,
  readPackedInterviewPrefillFromHash,
  requestsInterviewPrefillPaste,
  INTERVIEW_PREFILL_PASTE_NOTE,
  resolveRealtimeInterviewSource,
  resolveSessionVoiceMode,
  INTERVIEW_MAPPING_PROMPT_VERSION,
  VOICE_BRIEF_REVISION,
  type InterviewDraftResponse,
  type InterviewPrefillRead,
  type InterviewPrefillPacket,
  type SessionVoiceMode,
} from './sessionInterview';
import {
  clearClaimHash,
  hasClaimHash,
  holdClaim,
  readClaimFrame,
  readHeldClaim,
  releaseHeldClaim,
  type ClaimFrame,
  type TranscriptClaim,
} from './sessionTranscriptClaim';
import { resolveInterviewDraftOrigin } from './sessionInterviewResearch';
import { normalizeInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { resolveRealtimeInterviewModel } from '../../../../shared/realtimeInterviewConfig.mjs';
import { confidenceMeaningOf } from '../../../../shared/interviewConfidence.mjs';
import { holdGroupInviteForLink } from '../../domains/worker/workerGroupAutoJoinIntent';
import { captureSessionRecruitmentSource } from './sessionRecruitmentSource';

// Crypto and contract utilities
import { utils } from 'ethers';
import CESlider from '../Shared/CESlider';
import { getShortenedAddress } from 'utilities/ui/displayHelpers.js';
import { deserializeFilterState } from '../../utilities/survey/filterStateUtils.js';
import { ENABLE_IMPORTANCE_SLIDER_TOGGLE } from '../../variables/appConfig.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { buildSbtDetailPath } from '../../utilities/sbt/sbtDetailPath.js';
import { t } from '../../utilities/ui/terminology.js';
import {
  SPONSORED_GATE_STATES,
  getGateSbtAddresses,
  resolveSponsoredGateStateForResource,
} from '../../utilities/web3/sponsoredAccess.js';
import { resolveEncryptionGate } from '../../utilities/crypto/encryptionGates.js';
import { resolvePayloadStorageRef } from '../../utilities/storage/storageRefs.js';
import { normalizeRatingScale } from '../../utilities/survey/ratingValue.js';

import {
  appendExplicitSessionHintToPath,
  applyExistingGroupPrefix,
  buildQuestionFilterStorageKeyPrefix,
  buildQuestionScanProgressDisplay,
  resolveRevertPendingAnswerValue,
  buildSliderPersistOptions,
  buildSliceToken,
  computeSubmitLabel,
  doesQuestionProgressMatchSlug,
  ensureQuestionsNet,
  formatQuestionScanBlockCount,
  getActiveSessionSlugFromProps,
  getBlockedQuestionIdsSet,
  getExtraQuestionReadSlugs,
  getHighlightedQuestionIdsSet,
  getNormalizedUiRatingValue,
  hasCacheHydratedFlag,
  isSurveyToolFilterStateActive,
  mergeQuestionResponses,
  normalizeMultichoiceValue,
  normalizeQuestionIdKey,
  normalizeQuestionProgressSlug,
  normalizeSessionSlugValue,
  normalizeSurveyToolFilterState,
  readQuestionsCache,
  readQuestionsCacheAsync,
  readQuestionsCacheRef,
  resolveEffectiveSlug,
  resolvePileFilterContext,
  resolvePileLoadContext,
  resolvePileResponseReadContext,
  resolvePileWarmSeedContext,
  serializeSurveyToolFilterState,
  shouldShowPileFullLoadingState,
  surveyLog,
  bumpSurveyPerfCounter,
} from './surveyToolUtils';

import {
  buildAutoDecryptDisabledState,
  isSurveyQuestionsMaskedPromptText,
  type SurveyQuestionsRuntimeEngine,
  type SurveyQuestionsRuntimeStrategy,
  type SurveyQuestionsProps,
  type SurveyQuestionsState,
} from './surveyQuestionsTypes.js';
import {
  appendMissingAuthoritativePoolQuestions,
  filterQuestionsByAuthoritativePool,
  resolveAuthoritativeQuestionPoolScope,
} from './surveyAuthoritativeQuestionPool';

import { SurveyQuestions } from './SurveyQuestions';
import KeptRecordingProbe from './KeptRecordingProbe';
import { tr } from '../../utilities/i18n/translate';
import { signInToLoadAnswers } from '../../utilities/worker/signInToLoadAnswers';

// Set while a Submit reads the saved answers first, and compared to clear it.
const loadingSavedAnswersText = () => tr('Loading your saved answers…');

type PileInputProps = NonNullable<Parameters<typeof resolveEffectiveSlug>[0]> & {
  account?: string;
  runtimeStrategy?: SurveyQuestionsRuntimeStrategy;
  questionPool?: unknown[];
};
type PileState = Record<string, unknown> & {
  activePileIndex: number;
  pileQuestions?: EarlyVisiblePileQuestion[];
  questionPool?: unknown[];
  showConviction: Record<string, unknown>;
};
type PileQuestion = PileQuestionRecord & { id: string };
type PileQuestionInput = {
  id?: unknown;
  type?: unknown;
  options?: unknown;
  singleSelect?: unknown;
  singleChoice?: unknown;
};
type PileScanProgress = NonNullable<Parameters<typeof buildQuestionScanProgressDisplay>[0]> & {
  phase?: unknown;
  slug?: string;
  startedAtMs?: unknown;
  fromBlock?: unknown;
};
type PileField = { value?: unknown; encrypted?: boolean };
type PileResponseInput = {
  question: PileQuestion;
  answer: PileField;
  glowAnswer?: boolean;
  maskedAnswer?: boolean;
  allowDecryptAnswer?: boolean;
  decryptTooltip?: string;
  isAnswerDecrypting?: boolean;
  onAnswerChange?: (value: unknown) => void;
  answerResetValue?: unknown;
  inputNamePrefix?: string;
  enableAiRewrite?: boolean;
};
type PileSliderInput = {
  questionId: string;
  showSlider?: boolean;
  convictionValue?: number;
  importanceValue?: number;
  activeSliderValue?: number;
  sliderMode?: React.ComponentProps<typeof SurveyQuestionsFullQuestionSliderSection>['sliderMode'];
  hasConvictionImportanceValue?: boolean;
};
type PileAdditionalInput = {
  questionId: string;
  additional: PileField;
  glowAdditional?: boolean;
  onChange?: (value: string) => void;
  enableAiRewrite?: boolean;
};
type PileCommentsInput = PileAdditionalInput & {
  showComments: boolean;
  maskedAdditional: boolean;
  allowDecryptAdditional?: boolean;
  decryptTooltip?: string;
  isAdditionalDecrypting?: boolean;
};
type PileIconsInput = {
  questionId: string;
  answer: PileField;
  glowAnswer?: boolean;
  maskedAnswer?: boolean;
  hasAdditionalContent: boolean;
};
type PileFooterInput = Omit<PileSliderInput & PileCommentsInput & PileIconsInput, 'questionId'> & {
  question: PileQuestion;
};
type PileHydrationOptions = NonNullable<Parameters<typeof executePileQuestionSetHydration>[0]>;
const hasPileFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && value !== undefined;
const readPileField = (value: unknown, key: string): unknown => (hasPileFields(value) ? value[key] : undefined);

export const LazyPileCreateQuestionsAndSurveys = React.lazy(() => import('./CreateQuestionsAndSurveys'));
export const LazySessionListeningPanel = React.lazy(() => import('./SessionListeningPanel'));
export const LazySessionVoiceModeModal = React.lazy(() => import('./SessionVoiceModeModal'));

// A prefill drafted for another session is never applied here.
const prefillSessionMismatch = (props: SurveyQuestionsProps, packet: InterviewPrefillPacket): string => {
  const effectiveSlug = String(resolveEffectiveSlug(props) || '')
    .trim()
    .toLowerCase();
  return effectiveSlug && packet.sessionSlug !== effectiveSlug
    ? tr('This interview prefill belongs to a different session.')
    : '';
};

// `unpacked` is what a #prefillz= link held; until it has unpacked, there is nothing to read.
const readInterviewPrefillStateForProps = (
  props: SurveyQuestionsProps = {},
  hash: unknown,
  unpacked?: InterviewPrefillRead,
) => {
  if (!hasInterviewPrefillHash(hash) || (!unpacked && isPackedInterviewPrefillHash(hash))) {
    return { hasPrefill: false, packet: null as InterviewPrefillPacket | null, error: '', notice: '' };
  }
  const read = unpacked || readInterviewPrefillFromHash(hash);
  const error = read.packet
    ? prefillSessionMismatch(props, read.packet)
    : requestsInterviewPrefillPaste(hash)
      ? INTERVIEW_PREFILL_PASTE_NOTE
      : tr('{error} Ask the AI for a fresh link, or paste the JSON packet it gave you below.', { error: read.error });
  return error
    ? { hasPrefill: true, packet: null as InterviewPrefillPacket | null, error, notice: '' }
    : { hasPrefill: true, packet: read.packet, error: '', notice: read.notice };
};

export const buildPileRuntimeInitialState = (engine: SurveyQuestionsRuntimeEngine) => {
  const props = engine.props || {};
  if (typeof window !== 'undefined') {
    captureSessionRecruitmentSource(resolveEffectiveSlug(props), window.location.search || '');
  }
  const interviewEnabled = isInterviewFeatureEnabled(props.sessionConfig);
  const initialVoiceMode =
    interviewEnabled && typeof window !== 'undefined' ? resolveSessionVoiceMode(window.location.search || '') : null;
  const opensVoiceChooser =
    interviewEnabled && typeof window !== 'undefined' && opensSessionVoiceChooser(window.location.search || '');
  const initialClaimFrame =
    interviewEnabled && typeof window !== 'undefined' ? readClaimFrame(window.location.hash || '') : null;
  // A part claimed before a reload reopens its review; a new code being scanned replaces it.
  const heldClaim =
    interviewEnabled && typeof window !== 'undefined' && !initialClaimFrame
      ? readHeldClaim(resolveEffectiveSlug(props))
      : null;
  let initialPrefillPacket: InterviewPrefillPacket | null = null;
  let initialInterviewPrefillError = '';
  let initialInterviewPrefillNotice = '';
  if (interviewEnabled && typeof window !== 'undefined') {
    const prefillState = readInterviewPrefillStateForProps(props, window.location.hash || '');
    initialPrefillPacket = prefillState.packet;
    initialInterviewPrefillError = prefillState.error;
    initialInterviewPrefillNotice = prefillState.notice;
  }
  let initialFilterState = normalizeSurveyToolFilterState(props.filterState);
  if (Object.keys(initialFilterState).length === 0 && typeof window !== 'undefined') {
    try {
      const url = new URL(window.location.href);
      const f = url.searchParams.get('filter');
      if (f) {
        initialFilterState = normalizeSurveyToolFilterState(deserializeFilterState(f));
        // Clear from URL immediately
        url.searchParams.delete('filter');
        window.history.replaceState({}, '', url.toString());
      }
    } catch (e) {
      surveyLog.error('PileViewMode: Error hydrating filter state', e);
    }
  }

  const nextState = {
    pileQuestions: [],
    allQuestionsForFilter: [],
    activePileIndex: 0,
    loading: true,
    showCreate: false,
    showComments: {},
    showConviction: {},
    filterModalOpen: false,
    surveysResponseState: [
      {
        answers: {},
        importance: {},
        conviction: {},
        additionalComments: {},
      },
    ],
    isSubmitting: false,
    submissionError: '',
    filterState: initialFilterState, // Set initial state
    isFilterActive: isSurveyToolFilterStateActive(initialFilterState),
    pileSubmitTempText: null,
    navCounterVisible: false, // Ensure this is initialized
    showLongLoading: false,
    hasHiddenGatedQuestions: false,
    loadingElapsedSec: 0,
    showListeningPanel:
      typeof window !== 'undefined' ? isListeningModeQueryEnabled(window.location.search || '') : false,
    // A prefill link opens the interview, where a broken one says why and offers a paste instead.
    showVoiceModeModal: !!(
      initialVoiceMode ||
      initialPrefillPacket ||
      initialInterviewPrefillError ||
      initialClaimFrame ||
      heldClaim ||
      opensVoiceChooser
    ),
    interviewClaimFrame: initialClaimFrame,
    interviewClaim: heldClaim,
    sessionVoiceMode:
      initialPrefillPacket || initialInterviewPrefillError || heldClaim ? 'interview' : initialVoiceMode,
    interviewPrefillPacket: initialPrefillPacket,
    interviewPrefillError: initialInterviewPrefillError,
    interviewPrefillNotice: initialInterviewPrefillNotice,
  };
  const warmSeedState = engine.buildWarmPileSeedState(props);
  if (warmSeedState) {
    Object.assign(nextState, warmSeedState);
  }

  engine._pileSubmitTimer = null;
  engine._navFadeTimer = null;
  engine.loadingTimeout = null;
  engine._loadingElapsedTimer = null;
  engine._loadingStartedAtMs = nextState.loading ? Date.now() : null;
  engine._loadAndSortDebounceTimer = null;
  engine._rateLimitRecheckTimer = null;
  engine._lastLoadAndSortResultSignature = '';
  engine._lastInitializeResponseSig = '';
  engine._lastNotifiedPileSubmitRailVisible = null;
  engine._pileSubmittedCheckShown = false;

  // Refs for auto-scrolling to newly opened sections
  engine.createSectionRef = React.createRef();
  engine.listeningPanelRef = React.createRef();

  return nextState;
};

export const createPileViewRuntimeStrategy = (): SurveyQuestionsRuntimeStrategy => ({
  buildInitialState: (engine) => buildPileRuntimeInitialState(attachPileViewRuntimeEngine(engine)),

  componentDidMount: (engine) => attachPileViewRuntimeEngine(engine).runPileComponentDidMount(),

  componentDidUpdate: (engine, prevProps, prevState) =>
    attachPileViewRuntimeEngine(engine).runPileComponentDidUpdate(prevProps, prevState),

  componentWillUnmount: (engine) => attachPileViewRuntimeEngine(engine).runPileComponentWillUnmount(),

  render: (engine) => attachPileViewRuntimeEngine(engine).renderPileViewMode(),

  getCurrentRenderedQuestionIds: (engine) => {
    engine = attachPileViewRuntimeEngine(engine);
    const pileQuestions = Array.isArray(engine.state?.pileQuestions) ? engine.state.pileQuestions : [];
    const activePileIndex = Number(engine.state?.activePileIndex || 0);
    const key = `${activePileIndex}|${pileQuestions.length}|${Number(engine._pileQuestionsGeneration || 0)}`;

    if (engine._currentRenderedQuestionIdsCache && engine._currentRenderedQuestionIdsCacheKey === key) {
      return engine._currentRenderedQuestionIdsCache;
    }

    const ids = buildRenderedQuestionIdsFromPileWindow({
      pileQuestions,
      activePileIndex,
    });

    engine._currentRenderedQuestionIdsCache = ids;
    engine._currentRenderedQuestionIdsCacheKey = key;
    return ids;
  },

  toggleComments: (engine, questionId) => {
    const normalizedQuestionId = String(questionId ?? '');
    return attachPileViewRuntimeEngine(engine).setState((prev: SurveyQuestionsState) => ({
      showComments: {
        ...prev.showComments,
        [normalizedQuestionId]: !prev.showComments[normalizedQuestionId],
      },
    }));
  },

  getAnsweredQuestionsCount: (engine) => attachPileViewRuntimeEngine(engine).getSubmitCount(),

  getPendingEditStats: (engine) => attachPileViewRuntimeEngine(engine).computePendingEditStatsAtIndex(0),

  showTransientSubmitFeedback: (engine, message = '', durationMs = 2000) => {
    engine = attachPileViewRuntimeEngine(engine);
    if (engine._emptySubmitTimer) {
      clearTimeout(engine._emptySubmitTimer);
      engine._emptySubmitTimer = null;
    }
    if (engine._pileSubmitTimer) {
      clearTimeout(engine._pileSubmitTimer);
      engine._pileSubmitTimer = null;
    }
    const update = buildTransientSubmitFeedbackState({
      message,
      mirrorToPileSubmitText: true,
    });
    engine.setState(update);
    if (!update.submissionError) return;
    engine._emptySubmitTimer = setTimeout(() => {
      if (!engine._isMounted) return;
      const clearUpdate = buildClearedTransientSubmitFeedbackState({
        mirrorToPileSubmitText: true,
      });
      engine.setState(clearUpdate);
      engine._emptySubmitTimer = null;
    }, normalizeTransientSubmitFeedbackDurationMs(durationMs));
  },
});

const doesQuestionProgressMatchSlugForPile = (progressSlugValue: unknown, currentSlug: string): boolean =>
  doesQuestionProgressMatchSlug(String(progressSlugValue || ''), currentSlug);

const attachPileViewRuntimeEngine = (engine: PileViewModeEngine): PileViewModeEngine => {
  if (!engine || typeof engine !== 'object') return engine;
  if (!engine.__pileViewRuntimeFieldsInitialized) {
    Object.assign(engine, createPileViewInstanceFields());
    engine.__pileViewRuntimeFieldsInitialized = true;
  }
  Object.assign(engine, {
    buildWarmPileSeedState: bindPileEngineMethod(engine, buildWarmPileSeedState),
    getQuestionOptionsForInput: bindPileMethod(getQuestionOptionsForInput),
    buildQuestionOptionsDigest: bindPileEngineMethod(engine, buildQuestionOptionsDigest),
    getPileLoadingScanDisplay: bindPileEngineMethod(engine, getPileLoadingScanDisplay),
    getQuestionObjectSignature: bindPileEngineMethod(engine, getQuestionObjectSignature),
    mixQuestionListHash,
    buildQuestionListSignature: bindPileEngineMethod(engine, buildQuestionListSignature),
    getPileVisibleQuestionIds: bindPileEngineMethod(engine, getPileVisibleQuestionIds),
    buildPileVisibleResponseSignature: bindPileEngineMethod(engine, buildPileVisibleResponseSignature),
    syncCurrentPileQuestionsSignature: bindPileEngineMethod(engine, syncCurrentPileQuestionsSignature),
    areQuestionListsEquivalent: bindPileEngineMethod(engine, areQuestionListsEquivalent),
    isRecentRateLimit,
    getEffectivePileSessionConfig: bindPileEngineMethod(engine, getEffectivePileSessionConfig),
    hasRestrictedSessionQuestionGate: bindPileEngineMethod(engine, hasRestrictedSessionQuestionGate),
    maybeRecoverUnhydratedGatedPile: bindPileEngineMethod(engine, maybeRecoverUnhydratedGatedPile),
    isPileLoadingVisible: bindPileEngineMethod(engine, isPileLoadingVisible),
    shouldPreferGatedEmptyState: bindPileEngineMethod(engine, shouldPreferGatedEmptyState),
    syncLoadingElapsedTimer: bindPileEngineMethod(engine, syncLoadingElapsedTimer),
    scheduleLoadAndSortQuestions: bindPileEngineMethod(engine, scheduleLoadAndSortQuestions),
    runPileComponentDidMount: bindPileEngineMethod(engine, runPileComponentDidMount),
    runPileComponentDidUpdate: bindPileEngineMethod(engine, runPileComponentDidUpdate),
    runPileComponentWillUnmount: bindPileEngineMethod(engine, runPileComponentWillUnmount),
    handleViewAllFromPile: bindPileEngineMethod(engine, handleViewAllFromPile),
    triggerNavFade: bindPileEngineMethod(engine, triggerNavFade),
    handleNext: bindPileEngineMethod(engine, handleNext),
    handlePrev: bindPileEngineMethod(engine, handlePrev),
    toggleCreate: bindPileEngineMethod(engine, toggleCreate),
    syncListeningModeQuery,
    shouldUseMobileListeningScroll,
    scrollListeningPanelIntoViewIfNeeded: bindPileEngineMethod(engine, scrollListeningPanelIntoViewIfNeeded),
    toggleListeningPanel: bindPileEngineMethod(engine, toggleListeningPanel),
    closeListeningPanel: bindPileEngineMethod(engine, closeListeningPanel),
    syncSessionVoiceModeQuery,
    toggleSessionVoiceModeModal: bindPileEngineMethod(engine, toggleSessionVoiceModeModal),
    selectSessionVoiceMode: bindPileEngineMethod(engine, selectSessionVoiceMode),
    closeSessionVoiceModeModal: bindPileEngineMethod(engine, closeSessionVoiceModeModal),
    importInterviewPrefillJson: bindPileEngineMethod(engine, importInterviewPrefillJson),
    viewResultsFromSessionVoiceModeModal: bindPileEngineMethod(engine, viewResultsFromSessionVoiceModeModal),
    recordInterviewProvenance: bindPileEngineMethod(engine, recordInterviewProvenance),
    toggleConviction: bindPileEngineMethod(engine, toggleConviction),
    openConvictionSlider: bindPileEngineMethod(engine, openConvictionSlider),
    checkCacheAgainstBaseline: bindPileEngineMethod(engine, checkCacheAgainstBaseline),
    buildSessionInterviewSubmitContextToken,
    getSessionInterviewResponseReadinessToken: bindPileEngineMethod(engine, getSessionInterviewResponseReadinessToken),
    loadAndSortQuestions: bindPileEngineMethod(engine, loadAndSortQuestions),
    markSessionInterviewResponsesReady: bindPileEngineMethod(engine, markSessionInterviewResponsesReady),
    shouldAbortPileHydrationRequest: bindPileEngineMethod(engine, shouldAbortPileHydrationRequest),
    resetPileAutoDecryptLedger: bindPileEngineMethod(engine, resetPileAutoDecryptLedger),
    rehydrateVisiblePileWindow: bindPileEngineMethod(engine, rehydrateVisiblePileWindow),
    runPileQuestionSetHydration: bindPileEngineMethod(engine, runPileQuestionSetHydration),
    initializeResponseState: bindPileEngineMethod(engine, initializeResponseState),
    ensureVisiblePileResponseState: bindPileEngineMethod(engine, ensureVisiblePileResponseState),
    handleAnswerPile: bindPileEngineMethod(engine, handleAnswerPile),
    handleAdditionalPile: bindPileEngineMethod(engine, handleAdditionalPile),
    getSubmitCount: bindPileEngineMethod(engine, getSubmitCount),
    showNoPendingPileSubmitFeedback: bindPileEngineMethod(engine, showNoPendingPileSubmitFeedback),
    handlePileSubmitClick: bindPileEngineMethod(engine, handlePileSubmitClick),
    submitPile: bindPileEngineMethod(engine, submitPile),
    getPileFilterQuestionResponses: bindPileEngineMethod(engine, getPileFilterQuestionResponses),
    toggleFilterModal: bindPileEngineMethod(engine, toggleFilterModal),
    handlePileFilterActivityChange: bindPileEngineMethod(engine, handlePileFilterActivityChange),
    handleFilter: bindPileEngineMethod(engine, handleFilter),
    getIsPileSubmitRailVisible: bindPileEngineMethod(engine, getIsPileSubmitRailVisible),
    notifyPileSubmitRailVisibility: bindPileEngineMethod(engine, notifyPileSubmitRailVisibility),
    handlePileSubmittedCheckShown: bindPileEngineMethod(engine, handlePileSubmittedCheckShown),
    renderPileResponseInput: bindPileEngineMethod(engine, renderPileResponseInput),
    renderPileSliderSection: bindPileEngineMethod(engine, renderPileSliderSection),
    renderPileAdditionalInput: bindPileEngineMethod(engine, renderPileAdditionalInput),
    renderPileAdditionalEditorRow: bindPileEngineMethod(engine, renderPileAdditionalEditorRow),
    renderPileCommentsSection: bindPileEngineMethod(engine, renderPileCommentsSection),
    renderPileQuestionIcons: bindPileEngineMethod(engine, renderPileQuestionIcons),
    renderPileFooterSection: bindPileEngineMethod(engine, renderPileFooterSection),
    renderPileCardShell: bindPileEngineMethod(engine, renderPileCardShell),
    renderPileGatedPromptCard: bindPileEngineMethod(engine, renderPileGatedPromptCard),
    renderActiveQuestion: bindPileEngineMethod(engine, renderActiveQuestion),
    renderPileViewMode: bindPileEngineMethod(engine, renderPileViewMode),
  });
  engine.__pileViewRuntimeMethodsAttached = true;
  return engine;
};

function buildWarmPileSeedState(engine: PileViewModeEngine, propsIn: PileInputProps = engine.props) {
  try {
    if (!propsIn?.isQuestionCacheReady) return null;
    const slug = resolveEffectiveSlug(propsIn);
    const extraSlugs = getExtraQuestionReadSlugs(propsIn, slug);
    const context = resolvePileWarmSeedContext(propsIn, slug);
    const networkID = context.networkIdStr || '';
    if (!networkID) return null;

    const scopeSlugs = [slug, ...extraSlugs];
    const seenQuestionIds = new Set<string>();
    const hlSet = new Set<string>();
    const allQuestions: PileQuestionRecord[] = [];
    const allResponses: PileQuestionResponsesMap = {};
    const versions = {};
    scopeSlugs.forEach((scopeSlug) => {
      const questionsCache = readQuestionsCacheRef(scopeSlug) || {};
      const networkCache = questionsCache?.[networkID] || {};
      const blockedQuestionIds = getBlockedQuestionIdsSet(scopeSlug);
      getHighlightedQuestionIdsSet(scopeSlug).forEach((questionId) => {
        hlSet.add(String(questionId || '').toLowerCase());
      });
      mergeQuestionResponses(
        allResponses,
        networkCache.questionResponses || {},
        versions,
        networkCache.questionResponsesMeta,
      );
      Object.keys(networkCache.questions || {}).forEach((questionId) => {
        const question = networkCache.questions?.[questionId];
        if (isPendingQuestionMetadataPlaceholder(question)) return;
        const normalizedQuestionId = normalizeQuestionIdKey(question?.id || questionId);
        if (!normalizedQuestionId || blockedQuestionIds.has(normalizedQuestionId)) return;
        if (seenQuestionIds.has(normalizedQuestionId)) return;
        seenQuestionIds.add(normalizedQuestionId);
        allQuestions.push({
          id: normalizedQuestionId,
          creator: question?.creator || '',
          tags: question?.tags || [],
          ...(question || {}),
          sessionSlug: scopeSlug,
        });
      });
    });
    const authoritativeQuestionPoolScope = resolveAuthoritativeQuestionPoolScope(propsIn.questionPool, slug);
    const scopedQuestions = authoritativeQuestionPoolScope
      ? appendMissingAuthoritativePoolQuestions(
          filterQuestionsByAuthoritativePool(allQuestions, authoritativeQuestionPoolScope),
          authoritativeQuestionPoolScope,
          getBlockedQuestionIdsSet(slug),
        )
      : allQuestions;

    const responseCounts: Record<string, number> = {};
    for (const qId in allResponses) {
      responseCounts[qId] = Object.keys(allResponses[qId] || {}).length;
    }
    const byCountDesc = (a: PileQuestionRecord, b: PileQuestionRecord) => {
      const aId = a.id?.toLowerCase?.();
      const aCount = responseCounts[aId === undefined ? 'undefined' : aId] || 0;
      const bId = b.id?.toLowerCase?.();
      const bCount = responseCounts[bId === undefined ? 'undefined' : bId] || 0;
      return bCount - aCount;
    };

    const acctLower = (propsIn.account || '').toLowerCase();
    const isLoggedIn = !!acctLower;
    const highlighted: PileQuestionRecord[] = [];
    const unanswered: PileQuestionRecord[] = [];
    const answered: PileQuestionRecord[] = [];

    for (const q of scopedQuestions) {
      const idL = q.id?.toLowerCase?.();
      if (!idL) continue;
      if (hlSet.has(idL)) {
        highlighted.push(q);
        continue;
      }
      if (isLoggedIn) {
        const map = allResponses[idL] || {};
        if (map[acctLower]) answered.push(q);
        else unanswered.push(q);
      } else {
        unanswered.push(q);
      }
    }

    highlighted.sort(byCountDesc);
    unanswered.sort(byCountDesc);
    answered.sort(byCountDesc);
    const sorted = isLoggedIn ? [...highlighted, ...unanswered, ...answered] : [...highlighted, ...unanswered];
    const hiddenGated = sorted.filter((q) => q && isSurveyQuestionsMaskedPromptText(q?.prompt) && !q?.promptDecrypted);
    const sortedVisible = sorted.filter(
      (q) => !(q && isSurveyQuestionsMaskedPromptText(q?.prompt) && !q?.promptDecrypted),
    );
    return {
      pileQuestions: sortedVisible,
      allQuestionsForFilter: sorted,
      hasHiddenGatedQuestions: hiddenGated.length > 0,
      activePileIndex: 0,
      loading: false,
    };
  } catch (_) {
    return null;
  }
}

const getQuestionOptionsForInput = (question: PileQuestionInput | null | undefined): string[] => {
  const labels = extractSingleQuestionOptionsFromCandidate(question);
  if (labels.length > 0) return labels;
  return Array.isArray(question?.options) ? question.options.map((option: unknown) => String(option)) : [];
};

const normalizePileQuestionInputType = (question: PileQuestionInput | null | undefined): string => {
  const type = String(question?.type || '')
    .trim()
    .toLowerCase();
  if (type === 'poll' && getQuestionOptionsForInput(question).length > 0) return 'multichoice';
  return type;
};

const pileSelectionLimit = (question: PileQuestionInput | null | undefined): number | null => {
  const limit = selectionLimit(question ?? {});
  if (
    limit !== null ||
    String(question?.type || '')
      .trim()
      .toLowerCase() !== 'poll'
  )
    return limit;
  // Legacy polls take one choice unless the author explicitly allowed several.
  return question?.singleSelect === false || question?.singleChoice === false ? null : 1;
};

const pileChoiceKind = (question: PileQuestionInput | null | undefined): string =>
  normalizePileQuestionInputType(question) === 'multichoice' ? choiceKindLabel(pileSelectionLimit(question)) : '';

const buildQuestionOptionsDigest = (engine: PileViewModeEngine, options: unknown) => {
  if (!Array.isArray(options) || options.length === 0) return '0:0';
  let hash = 2166136261;
  options.forEach((option: unknown) => {
    const normalized =
      typeof option === 'string'
        ? option
        : option && typeof option === 'object'
          ? (typeof readPileField(option, 'value') === 'string' && readPileField(option, 'value')) ||
            (typeof readPileField(option, 'label') === 'string' && readPileField(option, 'label')) ||
            ''
          : String(option ?? '');
    hash = engine.mixQuestionListHash(hash, normalized);
  });
  return `${options.length}:${hash >>> 0}`;
};

const getPileLoadingScanDisplay = (
  engine: PileViewModeEngine,
  questionScanProgress: PileScanProgress | null | undefined,
  scanProgressDisplay: ReturnType<typeof buildQuestionScanProgressDisplay> | null,
) => {
  const baseDisplay =
    scanProgressDisplay && typeof scanProgressDisplay === 'object'
      ? scanProgressDisplay
      : buildQuestionScanProgressDisplay(questionScanProgress);
  const phase = String(questionScanProgress?.phase || '').toLowerCase();
  if (phase !== 'scan') {
    engine._pileScanDisplayBaselineKey = '';
    engine._pileScanDisplayBaselineRemaining = 0;
    return baseDisplay;
  }

  const remainingBlocks = Math.max(0, Number(baseDisplay?.remainingBlocks || 0));
  const baselineKey = [
    normalizeQuestionProgressSlug(questionScanProgress?.slug || resolveEffectiveSlug(engine.props)),
    String(questionScanProgress?.phase || ''),
    Number(readPileField(questionScanProgress, 'startedAtMs') || 0),
    Number(readPileField(questionScanProgress, 'fromBlock') || 0),
    Number(questionScanProgress?.requestedTotalBlocks || questionScanProgress?.totalBlocks || 0),
  ].join('|');

  if (
    engine._pileScanDisplayBaselineKey !== baselineKey ||
    !Number.isFinite(Number(engine._pileScanDisplayBaselineRemaining)) ||
    Number(engine._pileScanDisplayBaselineRemaining) <= 0
  ) {
    engine._pileScanDisplayBaselineKey = baselineKey;
    engine._pileScanDisplayBaselineRemaining = remainingBlocks;
  }

  const baselineRemaining = Math.max(
    remainingBlocks,
    Math.max(0, Number(engine._pileScanDisplayBaselineRemaining || 0)),
  );
  const scannedThisRefresh = Math.max(0, baselineRemaining - remainingBlocks);
  const percentComplete =
    baselineRemaining > 0 ? Math.max(0, Math.min(100, Math.round((scannedThisRefresh / baselineRemaining) * 100))) : 0;

  return {
    ...baseDisplay,
    percentComplete,
    metaRightText: `${formatQuestionScanBlockCount(scannedThisRefresh)} / ${formatQuestionScanBlockCount(baselineRemaining)}`,
  };
};

const getQuestionObjectSignature = (engine: PileViewModeEngine, question: unknown) => {
  if (!question || typeof question !== 'object') return String(question ?? '');
  try {
    const cached = engine._questionObjectSignatureCache.get(question);
    if (cached) return cached;
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
  const sig = [
    String(readPileField(question, 'id') || '')
      .trim()
      .toLowerCase(),
    String(readPileField(question, 'type') || '')
      .trim()
      .toLowerCase(),
    String(readPileField(question, 'prompt') || ''),
    readPileField(question, 'promptDecrypted') ? '1' : '0',
    String(resolvePayloadStorageRef(question)?.id || readPileField(question, 'arweaveTxId') || ''),
    engine.buildQuestionOptionsDigest(engine.getQuestionOptionsForInput(question)),
  ].join('|');
  try {
    engine._questionObjectSignatureCache.set(question, sig);
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
  return sig;
};

const mixQuestionListHash = (seed: unknown, text: unknown) => {
  let h = Number(seed) >>> 0;
  const str = String(text || '');
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
  }
  return h >>> 0;
};

const buildQuestionListSignature = (engine: PileViewModeEngine, list: unknown = []) => {
  if (!Array.isArray(list) || list.length === 0) return '0:0';
  try {
    const cached = engine._questionListSignatureCache.get(list);
    if (cached) return cached;
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
  let hash = 2166136261;
  list.forEach((question: unknown) => {
    hash = engine.mixQuestionListHash(hash, engine.getQuestionObjectSignature(question));
  });
  const signature = `${list.length}:${hash >>> 0}`;
  try {
    engine._questionListSignatureCache.set(list, signature);
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
  return signature;
};

const getPileVisibleQuestionIds = (_engine: PileViewModeEngine, listIn: unknown = [], activeIndexIn: unknown = 0) =>
  buildPileVisibleQuestionIds({
    activePileIndex: activeIndexIn,
    normalizeQuestionIdKey,
    pileQuestions: listIn,
  });

const buildPileVisibleResponseSignature = (
  engine: PileViewModeEngine,
  questionResponses: unknown = {},
  visibleIds: unknown = [],
  accountIn: unknown = engine.props?.account,
) =>
  buildPileVisibleResponseSignatureHelper({
    account: accountIn,
    deps: {
      buildSliceToken,
      mixQuestionListHash: engine.mixQuestionListHash,
      normalizeQuestionIdKey,
    },
    questionResponses,
    visibleIds,
  });

const syncCurrentPileQuestionsSignature = (
  engine: PileViewModeEngine,
  listIn: unknown = engine.state?.pileQuestions,
) => {
  const list = Array.isArray(listIn) ? listIn : [];
  if (
    engine._currentPileQuestionsSignatureListRef === list &&
    typeof engine._currentPileQuestionsSignature === 'string' &&
    engine._currentPileQuestionsSignature
  ) {
    return engine._currentPileQuestionsSignature;
  }
  const signature = engine.buildQuestionListSignature(list);
  engine._currentPileQuestionsSignatureListRef = list;
  engine._currentPileQuestionsSignature = signature;
  return signature;
};

const areQuestionListsEquivalent = (engine: PileViewModeEngine, left: unknown = [], right: unknown = []) =>
  arePileQuestionListsEquivalent({
    getQuestionObjectSignature: engine.getQuestionObjectSignature,
    left,
    right,
  });

const RATE_LIMIT_HOLD_MS = 2 * 60 * 1000;

// Capped at one hold, so a clock set back can't overflow the recheck's timer.
const rateLimitHoldRemainingMs = () => {
  try {
    const info = typeof window !== 'undefined' ? window.__LAST_RPC_RATE_LIMIT_ERROR__ : null;
    if (!info || !info.ts) return 0;
    return Math.min(RATE_LIMIT_HOLD_MS, Math.max(0, Number(info.ts) + RATE_LIMIT_HOLD_MS - Date.now()) || 0);
  } catch (_) {
    return 0;
  }
};

const isRecentRateLimit = () => rateLimitHoldRemainingMs() > 0;

// A read during a recent rate limit holds the pile loading, and a session with no questions
// gets no later cache tick, so read once more when the hold ends. Its own timer, so it never
// postpones the debounced read that new questions schedule.
const scheduleRateLimitRecheck = (engine: PileViewModeEngine) => {
  const remainingMs = rateLimitHoldRemainingMs();
  if (!remainingMs || engine._rateLimitRecheckTimer) return;
  engine._rateLimitRecheckTimer = setTimeout(() => {
    engine._rateLimitRecheckTimer = null;
    engine.scheduleLoadAndSortQuestions(0);
  }, remainingMs);
};

const getEffectivePileSessionConfig = (engine: PileViewModeEngine, propsIn: PileInputProps = engine.props) => {
  const slug = resolveEffectiveSlug(propsIn);
  const context = resolvePileLoadContext(propsIn, slug);
  const resolvedConfig =
    context?.sessionConfig && typeof context.sessionConfig === 'object' ? context.sessionConfig : {};
  const propConfig =
    propsIn?.sessionConfig && typeof propsIn.sessionConfig === 'object'
      ? (propsIn.sessionConfig as Record<string, unknown>)
      : {};
  return {
    ...resolvedConfig,
    ...propConfig,
    __registry: {
      ...(resolvedConfig.__registry && typeof resolvedConfig.__registry === 'object' ? resolvedConfig.__registry : {}),
      ...(propConfig.__registry && typeof propConfig.__registry === 'object' ? propConfig.__registry : {}),
      gatesByResource: {
        ...(resolvedConfig.__registry &&
        typeof resolvedConfig.__registry === 'object' &&
        resolvedConfig.__registry.gatesByResource &&
        typeof resolvedConfig.__registry.gatesByResource === 'object'
          ? resolvedConfig.__registry.gatesByResource
          : {}),
        ...(propConfig.__registry &&
        typeof propConfig.__registry === 'object' &&
        readPileField(propConfig.__registry, 'gatesByResource') &&
        typeof readPileField(propConfig.__registry, 'gatesByResource') === 'object'
          ? (readPileField(propConfig.__registry, 'gatesByResource') as Record<string, unknown>)
          : {}),
      },
    },
  };
};

const hasRestrictedSessionQuestionGate = (engine: PileViewModeEngine, propsIn: PileInputProps = engine.props) => {
  const cfg = engine.getEffectivePileSessionConfig(propsIn);
  const primaryState = resolveSponsoredGateStateForResource(cfg, 'questionResponses');
  if (primaryState?.status === SPONSORED_GATE_STATES.OPEN) return false;
  if (primaryState?.status === SPONSORED_GATE_STATES.RESTRICTED && primaryState.gate) return true;

  const defaultState = resolveSponsoredGateStateForResource(cfg, 'default');
  if (defaultState?.status === SPONSORED_GATE_STATES.RESTRICTED && defaultState.gate) return true;

  const legacyGate = resolveEncryptionGate(cfg);
  return getGateSbtAddresses(legacyGate).length > 0;
};

const buildPileSessionGateDetails = (engine: PileViewModeEngine, questionCount: unknown = 1) => {
  const cfg = engine.getEffectivePileSessionConfig(engine.props);
  const primaryState = resolveSponsoredGateStateForResource(cfg, 'questionResponses');
  const defaultState = resolveSponsoredGateStateForResource(cfg, 'default');
  const restrictedState = [primaryState, defaultState].find(
    (state) => state?.status === SPONSORED_GATE_STATES.RESTRICTED && state.gate,
  );
  const gate = restrictedState?.gate || resolveEncryptionGate(cfg);
  const sbtAddresses = getGateSbtAddresses(gate);
  if (!sbtAddresses.length) return [];

  const sessionSlug = normalizeSessionSlugValue(
    resolveEffectiveSlug(engine.props) ||
      (typeof engine._getEffectiveDraftSlug === 'function' ? engine._getEffectiveDraftSlug() : ''),
  );
  const count = Math.max(1, Number(questionCount || 0) || 1);
  const gateId = String(gate?.gateId || restrictedState?.resourceKey || 'session-gate').trim();
  const label = String(gate?.label || t('gate')).trim() || t('gate');
  const id = `session:${gateId}:${sbtAddresses
    .map((address) => address.toLowerCase())
    .sort()
    .join('|')}`;

  return [
    {
      id,
      label,
      sbtAddresses,
      questionIds: new Set(),
      questionCount: count,
      sessionSlug,
      sbts: sbtAddresses.map((address) => ({
        address,
        label: engine.resolveSbtGateLabel?.(address) || getShortenedAddress(address, false),
        href: buildSbtDetailPath(address, sessionSlug),
      })),
    },
  ];
};

const maybeRecoverUnhydratedGatedPile = (engine: PileViewModeEngine) => {
  if (typeof engine.props.refreshQuestionMetadata !== 'function') return false;
  if (!engine.hasRestrictedSessionQuestionGate(engine.props)) return false;
  if (Array.isArray(engine.state?.pileQuestions) && engine.state.pileQuestions.length > 0) return false;
  if (engine.state?.hasHiddenGatedQuestions) return false;

  const slug = resolveEffectiveSlug(engine.props);
  const progressSlug = normalizeQuestionProgressSlug(slug);
  const questionScanProgress =
    engine.props.questionScanProgress &&
    doesQuestionProgressMatchSlug(engine.props.questionScanProgress.slug, progressSlug)
      ? engine.props.questionScanProgress
      : null;
  const hydrateDiscovered = Math.max(0, Number(questionScanProgress?.discoveredQuestions || 0));
  const pendingMetadataCount = Math.max(0, Number(questionScanProgress?.pendingMetadataCount || 0));
  const shouldRecover = !!engine.props.isQuestionCacheReady || hydrateDiscovered > 0 || pendingMetadataCount > 0;
  if (!shouldRecover) return false;

  const forceDiscoveryRescan = !!engine.props.isQuestionCacheReady && !questionScanProgress;
  const recoveryKey = [
    normalizeSessionSlugValue(slug),
    String(engine.props.account || '')
      .trim()
      .toLowerCase(),
    Number(engine.props.questionsCacheNonce || 0),
    Number(engine.props.questionResponsesNonce || 0),
    forceDiscoveryRescan ? 'force' : 'retry',
    String(questionScanProgress?.phase || ''),
    hydrateDiscovered,
    pendingMetadataCount,
  ].join('|');
  if (engine._lastGatedEmptyRecoveryKey === recoveryKey) return false;
  engine._lastGatedEmptyRecoveryKey = recoveryKey;

  try {
    const maybePromise = engine.props.refreshQuestionMetadata({
      forceDiscoveryRescan,
    });
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch((err: unknown) => {
        surveyLog.warn('[pile] gated empty metadata recovery failed', err);
      });
    }
  } catch (err) {
    surveyLog.warn('[pile] gated empty metadata recovery failed', err);
    return false;
  }
  return true;
};

const isPileLoadingVisible = (engine: PileViewModeEngine) => {
  const slug = resolveEffectiveSlug(engine.props);
  const progressSlug = normalizeQuestionProgressSlug(slug);
  const questionScanProgress =
    engine.props.questionScanProgress &&
    doesQuestionProgressMatchSlug(engine.props.questionScanProgress.slug, progressSlug)
      ? engine.props.questionScanProgress
      : null;
  const scanRemainingBlocks = Math.max(0, Number(questionScanProgress?.remainingBlocks || 0));
  const hydrateDiscovered = Math.max(0, Number(questionScanProgress?.discoveredQuestions || 0));
  const hydrateDone = Math.max(0, Number(questionScanProgress?.hydratedQuestions || 0));
  const pendingMetadataCount = Math.max(0, Number(questionScanProgress?.pendingMetadataCount || 0));
  const hasPendingMetadataRetries = pendingMetadataCount > 0;
  const hasScanOrHydrationWork =
    !!questionScanProgress &&
    ((questionScanProgress?.phase === 'scan' && scanRemainingBlocks > 0) ||
      (questionScanProgress?.phase === 'hydrate' && (hydrateDone < hydrateDiscovered || hasPendingMetadataRetries)));
  const hydrationProgressSettled =
    !!questionScanProgress && questionScanProgress?.phase === 'hydrate' && hydrateDone >= hydrateDiscovered;
  const hasTerminalScanError = !!questionScanProgress && questionScanProgress?.phase === 'error';
  const firstBoot = !hasCacheHydratedFlag(engine.props);
  const hasVisibleQuestions = Array.isArray(engine.state?.pileQuestions) && engine.state.pileQuestions.length > 0;
  const isFilterActive = !!engine.state?.isFilterActive || isSurveyToolFilterStateActive(engine.state?.filterState);
  const hasFilterBaseQuestions =
    Array.isArray(engine.state?.allQuestionsForFilter) && engine.state.allQuestionsForFilter.length > 0;
  const recentRateLimit = engine.isRecentRateLimit();
  const hasSessionQuestionGate = engine.hasRestrictedSessionQuestionGate(engine.props);
  const hasUnhydratedGatedQuestions =
    hasSessionQuestionGate &&
    !hasVisibleQuestions &&
    !engine.state?.hasHiddenGatedQuestions &&
    (hydrateDiscovered > 0 || pendingMetadataCount > 0 || !!engine.props.isQuestionCacheReady);
  const preferGatedEmptyState = engine.shouldPreferGatedEmptyState({
    hasConcreteHiddenQuestions: !!engine.state.hasHiddenGatedQuestions,
    hasVisibleQuestions,
    firstBoot,
    recentRateLimit,
    hasPendingMetadataRetries,
  });
  const allowUnreadyEmptySettlement =
    (!hasVisibleQuestions &&
      !firstBoot &&
      engine.props.cacheHasLoaded !== false &&
      !engine.props.isQuestionCacheReady &&
      !recentRateLimit &&
      !hasScanOrHydrationWork &&
      !hasPendingMetadataRetries &&
      hydrationProgressSettled) ||
    preferGatedEmptyState ||
    hasUnhydratedGatedQuestions;
  const allowFilteredEmptySettlement =
    !hasVisibleQuestions && isFilterActive && hasFilterBaseQuestions && !engine.state?.hasHiddenGatedQuestions;
  return shouldShowPileFullLoadingState({
    loading: !!engine.state.loading,
    hasVisibleQuestions,
    firstBoot,
    isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
    recentRateLimit,
    hasScanOrHydrationWork,
    allowUnreadyEmptySettlement,
    allowFilteredEmptySettlement,
    hasTerminalScanError,
  });
};

const shouldPreferGatedEmptyState = (
  engine: PileViewModeEngine,
  {
    hasConcreteHiddenQuestions = false,
    hasVisibleQuestions = false,
    firstBoot = false,
    recentRateLimit = false,
    hasPendingMetadataRetries = false,
  }: {
    hasConcreteHiddenQuestions?: boolean;
    hasVisibleQuestions?: boolean;
    firstBoot?: boolean;
    recentRateLimit?: boolean;
    hasPendingMetadataRetries?: boolean;
  } = {},
) => {
  return shouldPreferPileGatedEmptyState({
    hasConcreteHiddenQuestions,
    hasVisibleQuestions,
    firstBoot,
    cacheHasLoaded: engine.props.cacheHasLoaded,
    recentRateLimit,
    hasPendingMetadataRetries,
  });
};

const syncLoadingElapsedTimer = (engine: PileViewModeEngine) => {
  const shouldRun = engine.isPileLoadingVisible();
  if (shouldRun) {
    if (!engine._loadingStartedAtMs) engine._loadingStartedAtMs = Date.now();
    if (!engine._loadingElapsedTimer) {
      engine._loadingElapsedTimer = setInterval(() => {
        const started = Number(engine._loadingStartedAtMs || Date.now());
        const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
        if (elapsed !== Number(engine.state.loadingElapsedSec || 0)) {
          engine.setState(buildPileLoadingElapsedPatch(elapsed));
        }
      }, 1000);
    }
    return;
  }

  if (engine._loadingElapsedTimer) {
    clearInterval(engine._loadingElapsedTimer);
    engine._loadingElapsedTimer = null;
  }
  engine._loadingStartedAtMs = null;
  if (engine.state.loadingElapsedSec !== 0) {
    engine.setState(buildPileLoadingElapsedPatch(0));
  }
};

const scheduleLoadAndSortQuestions = (engine: PileViewModeEngine, delayMs: unknown = 80) => {
  if (engine._loadAndSortDebounceTimer) {
    clearTimeout(engine._loadAndSortDebounceTimer);
    engine._loadAndSortDebounceTimer = null;
  }
  engine._loadAndSortDebounceTimer = setTimeout(
    () => {
      engine._loadAndSortDebounceTimer = null;
      engine.loadAndSortQuestions();
    },
    Math.max(0, Number(delayMs) || 0),
  );
};

const clearClaimHashFromAddress = () => {
  try {
    window.history.replaceState(window.history.state, '', clearClaimHash(window.location));
  } catch (e) {
    surveyLog.warn('PileViewMode: could not clear a transcript code from URL', e);
  }
};

// A camera that reads someone's looping code opens the session with that code in the link's fragment.
export const consumeTranscriptClaimHashIfPresent = (engine: PileViewModeEngine) => {
  if (typeof window === 'undefined' || !isInterviewFeatureEnabled(engine.props?.sessionConfig)) return;
  if (!hasClaimHash(window.location.hash || '')) return;
  const frame = readClaimFrame(window.location.hash || '');
  clearClaimHashFromAddress();
  if (frame) engine.setState({ showVoiceModeModal: true, interviewClaimFrame: frame });
};

// Their part of the conversation goes to the interview, and they join the group the recorder's link was for.
export const receiveTranscriptClaim = (engine: PileViewModeEngine, claim: TranscriptClaim) => {
  holdClaim(claim);
  engine.setState({
    showVoiceModeModal: true,
    sessionVoiceMode: 'interview',
    interviewClaim: claim,
    interviewClaimFrame: null,
  });
  if (!claim.joinGroup) return;
  const url = new URL(window.location.href);
  url.searchParams.set('joinGroup', claim.joinGroup);
  // The group's password goes straight to the auto-join, never into the address.
  if (claim.joinToken) holdGroupInviteForLink(`${url.pathname}${url.search}`, claim.joinToken);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

export const noteInterviewProgress = (engine: PileViewModeEngine, inProgress: boolean, submitContextToken: string) => {
  const interviewProgressContext = inProgress ? submitContextToken : '';
  // A review that ends here was submitted or discarded, so its claimed part goes. One that ended with a sign-in
  // (a new context) carries on in the next dialog and keeps it.
  if (!inProgress && engine.state.interviewProgressContext === submitContextToken) releaseHeldClaim();
  if (engine.state.interviewProgressContext !== interviewProgressContext) engine.setState({ interviewProgressContext });
};

// A #prefillz= link unpacks asynchronously, then is read as a #prefill= one is.
// Each link unpacks once, however often this runs. If the address moved on
// meanwhile, what it holds now is read instead; an unmounted view reads nothing.
const unpackInterviewPrefillHash = (engine: PileViewModeEngine, hash: string) => {
  if (engine._lastConsumedInterviewPrefillHash === hash || engine._unpackingInterviewPrefillHash === hash) return;
  engine._unpackingInterviewPrefillHash = hash;
  void readPackedInterviewPrefillFromHash(hash)
    .then((read) => {
      engine._unpackingInterviewPrefillHash = '';
      if (!engine._isMounted) return;
      consumeInterviewPrefillHashIfPresent(engine, (window.location.hash || '') === hash ? read : undefined);
    })
    .catch((e) => {
      engine._unpackingInterviewPrefillHash = '';
      surveyLog.warn('PileViewMode: could not read a packed interview link', e);
    });
};

const consumeInterviewPrefillHashIfPresent = (engine: PileViewModeEngine, unpacked?: InterviewPrefillRead) => {
  if (typeof window === 'undefined' || !isInterviewFeatureEnabled(engine.props?.sessionConfig)) return false;
  const hash = window.location.hash || '';
  if (!unpacked && isPackedInterviewPrefillHash(hash)) {
    unpackInterviewPrefillHash(engine, hash);
    return false;
  }
  const prefillState = readInterviewPrefillStateForProps(engine.props || {}, hash, unpacked);
  if (!prefillState.hasPrefill) {
    engine._lastConsumedInterviewPrefillHash = '';
    return false;
  }
  if (engine._lastConsumedInterviewPrefillHash === hash) return false;
  if (engine.state.interviewPrefillPacket && !prefillState.packet) {
    engine._lastConsumedInterviewPrefillHash = hash;
    try {
      window.history.replaceState({}, '', clearInterviewPrefillHash(window.location));
    } catch (e) {
      surveyLog.warn('PileViewMode: could not clear imported interview packet from URL', e);
    }
    return true;
  }
  engine._lastConsumedInterviewPrefillHash = hash;
  engine.setState(
    {
      showVoiceModeModal: true,
      sessionVoiceMode: 'interview',
      interviewPrefillPacket: prefillState.packet,
      interviewPrefillError: prefillState.error,
      interviewPrefillNotice: prefillState.notice,
    },
    () => {
      try {
        window.history.replaceState({}, '', clearInterviewPrefillHash(window.location));
      } catch (e) {
        surveyLog.warn('PileViewMode: could not clear imported interview packet from URL', e);
      }
    },
  );
  return true;
};

// Every `mode` a session link may carry. Any other value, such as one from an
// old link, opens nothing, so it leaves the address too.
const SESSION_MODE_QUERY_VALUES = [...SESSION_VOICE_MODE_QUERY_VALUES, LISTENING_MODE_QUERY_VALUE];
const stripUnknownSessionModeQuery = () => {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const params = new URLSearchParams(window.location.search || '');
  const mode = params.get('mode');
  if (mode === null || SESSION_MODE_QUERY_VALUES.includes(mode)) return;
  params.delete('mode');
  const query = params.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash || ''}`,
  );
};

const runPileComponentDidMount = (engine: PileViewModeEngine) => {
  engine._isMounted = true;
  // When the person last dragged or wheeled the card's content, so a tap that ends a scroll is not taken as a choice
  // to move on. Scrolls the page makes itself (focus, scrolling into view) are not theirs and do not count, and nor
  // does the few pixels a finger drifts during an ordinary tap.
  engine._pileScrollListener = (event: Event) => {
    if (!(event.target instanceof Node && engine.pileContainer?.contains(event.target))) return;
    // Each finger is measured from where it went down, so a second finger dragging while the first rests counts.
    const fingers = Array.from((event as TouchEvent).changedTouches ?? []);
    if (event.type === 'touchstart') {
      engine._pileTouchStarts ??= new Map();
      fingers.forEach((finger) =>
        engine._pileTouchStarts.set(finger.identifier, { x: finger.clientX, y: finger.clientY }),
      );
      return;
    }
    const dragged = (finger: Touch) => {
      const start = engine._pileTouchStarts?.get(finger.identifier);
      return !!start && Math.hypot(finger.clientX - start.x, finger.clientY - start.y) >= SCROLL_MOVE_PX;
    };
    if (event.type === 'touchmove' && !fingers.some(dragged)) return;
    engine._pileLastScrollAt = Date.now();
  };
  ['touchstart', 'touchmove', 'wheel'].forEach((type) =>
    document.addEventListener(type, engine._pileScrollListener, { capture: true, passive: true }),
  );
  // A typed answer is done when the person leaves its field having changed it. The card and its answer are noted as
  // the field takes focus, so leaving a card that has already been swapped away, or a field (a comment, say) whose
  // answer did not change, starts nothing.
  engine._pileFieldEnterListener = (event: Event) => {
    if (!isActivePileCardTextField(engine, event.target)) return;
    const { questionId } = resolvePileActivePlace(engine.state, engine.props);
    engine._pileFieldEntry = { questionId, answer: JSON.stringify(readSavedPileAnswer(engine, questionId)) };
  };
  engine._pileFieldLeaveListener = (event: Event) => {
    const entry = engine._pileFieldEntry;
    engine._pileFieldEntry = null;
    if (!entry || !isActivePileCardTextField(engine, event.target)) return;
    const { questions, index, questionId } = resolvePileActivePlace(engine.state, engine.props);
    if (questionId !== entry.questionId || pileCardMovesOnByItself(engine, questions[index])) return;
    const saved = readSavedPileAnswer(engine, questionId);
    if (pileAnswerIsGiven(saved) && JSON.stringify(saved) !== entry.answer) startPileNextNudge(engine, questionId);
  };
  document.addEventListener('focusin', engine._pileFieldEnterListener, true);
  document.addEventListener('focusout', engine._pileFieldLeaveListener, true);
  stripUnknownSessionModeQuery();
  // Regression guard: consume the prefill during pure initialization, but clear it only after mount.
  // Clearing inside the reducer initializer makes React Strict Mode's second initialization lose the packet.
  if (
    typeof window !== 'undefined' &&
    hasInterviewPrefillHash(window.location.hash || '') &&
    (engine.state.interviewPrefillPacket || engine.state.interviewPrefillError)
  ) {
    try {
      window.history.replaceState({}, '', clearInterviewPrefillHash(window.location));
    } catch (e) {
      surveyLog.warn('PileViewMode: could not clear imported interview packet from URL', e);
    }
  }
  // A #prefillz= link starts unpacking now; the first update would otherwise wait for something else to change.
  if (typeof window !== 'undefined' && isPackedInterviewPrefillHash(window.location.hash || '')) {
    consumeInterviewPrefillHashIfPresent(engine);
  }
  // Only once it's held: a session whose settings load later still reads it, when they arrive.
  if (typeof window !== 'undefined' && engine.state.interviewClaimFrame && hasClaimHash(window.location.hash || ''))
    clearClaimHashFromAddress();
  engine.syncCurrentPileQuestionsSignature(engine.state.pileQuestions);
  engine.loadAndSortQuestions();
  engine.maybeRecoverUnhydratedGatedPile();
  engine.syncLoadingElapsedTimer();
  engine.notifyPileSubmitRailVisibility();
  if (engine.state.showListeningPanel) {
    engine.scrollListeningPanelIntoViewIfNeeded('auto');
  }
  // Start long-loading timer
  engine.loadingTimeout = setTimeout(() => {
    if (engine.state.loading || !engine.props.isQuestionCacheReady) {
      engine.setState(buildPileShowLongLoadingPatch(true));
    }
  }, 10000);
};

const runPileComponentDidUpdate = (engine: PileViewModeEngine, prevProps: PileInputProps, prevState: PileState) => {
  consumeInterviewPrefillHashIfPresent(engine);
  consumeTranscriptClaimHashIfPresent(engine);
  if (engine.props.isResponsesCacheReady) engine._savedAnswersSeenReady = true;
  const diffInputsChanged = engine.didEditDiffInputsChange(prevProps, prevState);
  if (diffInputsChanged) {
    engine.invalidateDiffCaches();
  }
  if (prevState.userAnswers !== engine.state.userAnswers) {
    engine._userAnswersSliceCache = { source: null, value: null };
  }

  const pendingStats = diffInputsChanged
    ? (typeof engine.getPendingEditStats === 'function' && engine.getPendingEditStats()) ||
      engine.getPendingStatsSnapshot()
    : engine.getPendingStatsSnapshot();
  engine.notifyPileSubmitRailVisibility();
  engine.emitPendingStats(pendingStats);
  if (diffInputsChanged) {
    engine.recalculateEditStats && engine.recalculateEditStats(pendingStats);
  }
  if (prevState.pileQuestions !== engine.state.pileQuestions) {
    engine.syncCurrentPileQuestionsSignature(engine.state.pileQuestions);
  }
  // The nudge belongs to one visit to one card: moving, or a new list or filter, ends it, and coming back does not
  // replay it.
  if (
    engine.state.pileNextNudgeQuestionId &&
    resolvePileActivePlace(engine.state, engine.props).questionId !== engine.state.pileNextNudgeQuestionId
  ) {
    engine.setState({ pileNextNudgeQuestionId: null });
  }
  // The end of the set ends with a new filter, or once its last question is no longer the active last one.
  if (
    engine.state.pileSetEndQuestionId &&
    (prevState.filterState !== engine.state.filterState || !isPileSetEndShown(engine.state, engine.props))
  ) {
    engine.setState({ pileSetEndQuestionId: null });
  }

  // Rebuild guard: never rebuild lists/slices while user has pending edits
  const hasLiveEdits =
    Number(pendingStats.total || 0) > 0 || engine.state.isDirty || (engine.state.modifiedCount || 0) > 0;
  const isOptimistic = engine.state.submissionComplete;

  // 1. Handle Account/Network changes (Reset context)
  const networkChanged = prevProps.network?.id !== engine.props.network?.id;
  const accountChanged = (prevProps.account || '').toLowerCase() !== (engine.props.account || '').toLowerCase();
  const providerChanged = prevProps.provider !== engine.props.provider;
  const previousEffectiveSlug = resolveEffectiveSlug(prevProps);
  const nextEffectiveSlug = resolveEffectiveSlug(engine.props);
  // A claim may be waiting for saved answers before the review starts. Never
  // carry it or a link's answers across sign-out or an account change.
  if (
    prevProps.loginComplete &&
    prevProps.account &&
    (accountChanged || !engine.props.loginComplete) &&
    (engine.state.interviewClaim || engine.state.interviewClaimFrame || engine.state.interviewPrefillPacket)
  ) {
    if (engine.state.interviewClaim && readHeldClaim(previousEffectiveSlug)) releaseHeldClaim();
    engine.setState({
      interviewClaim: null,
      interviewClaimFrame: null,
      interviewPrefillPacket: null,
      interviewPrefillError: '',
      interviewPrefillNotice: '',
      interviewProgressContext: '',
    });
  }
  const previousWorkerTarget = resolveSurveyToolWorkerTargetSignature({
    sessionConfig: prevProps.sessionConfig,
    sessionSlug: previousEffectiveSlug,
  });
  const nextWorkerTarget = resolveSurveyToolWorkerTargetSignature({
    sessionConfig: engine.props.sessionConfig,
    sessionSlug: nextEffectiveSlug,
  });
  const sessionIdentityChanged =
    normalizeSessionSlugValue(previousEffectiveSlug) !== normalizeSessionSlugValue(nextEffectiveSlug) ||
    previousWorkerTarget.key !== nextWorkerTarget.key;

  // The empty-question probe keeps loading during the cache's cold boot, and a session with no
  // questions gets no later nonce tick, so the end of the cold boot must re-read too.
  const cacheReadyTick =
    (prevProps.isQuestionCacheReady !== engine.props.isQuestionCacheReady && engine.props.isQuestionCacheReady) ||
    (prevProps.isResponsesCacheReady !== engine.props.isResponsesCacheReady && engine.props.isResponsesCacheReady) ||
    (prevProps.cacheHasLoaded === false && engine.props.cacheHasLoaded !== false);
  const cacheJustBecameReady = !prevProps.isResponsesCacheReady && engine.props.isResponsesCacheReady;
  const nonceTick = prevProps.questionsCacheNonce !== engine.props.questionsCacheNonce;
  const responseNonceTick = prevProps.questionResponsesNonce !== engine.props.questionResponsesNonce;
  const progressSlug = normalizeQuestionProgressSlug(resolveEffectiveSlug(engine.props));
  const previousQuestionProgress = pickScopedPileQuestionProgress({
    progress: prevProps.questionScanProgress,
    progressSlug,
    doesQuestionProgressMatchSlug: doesQuestionProgressMatchSlugForPile,
  });
  const nextQuestionProgress = pickScopedPileQuestionProgress({
    progress: engine.props.questionScanProgress,
    progressSlug,
    doesQuestionProgressMatchSlug: doesQuestionProgressMatchSlugForPile,
  });
  const progressSignals = buildPileQuestionProgressSignals({
    previousProgress: previousQuestionProgress,
    nextProgress: nextQuestionProgress,
  });
  const pileQuestionsChanged = prevState.pileQuestions !== engine.state.pileQuestions;
  const surveysResponseStateChanged = prevState.surveysResponseState !== engine.state.surveysResponseState;
  const commentsChanged = prevState.showComments !== engine.state.showComments;
  const autoDecryptBlocked = engine.isAutoDecryptBlocked();
  const autoDecryptJustEnabled = !prevState.autoDecryptEnabled && engine.state.autoDecryptEnabled;

  const updatePlan = buildPileComponentUpdatePlan({
    networkChanged,
    accountChanged,
    sessionIdentityChanged,
    cacheReadyTick,
    nonceTick,
    responseNonceTick,
    progressHydrationTick: progressSignals.progressHydrationTick,
    progressCompletedTick: progressSignals.progressCompletedTick,
    isOptimistic,
    hasLiveEdits,
    pileQuestionsLength: engine.state.pileQuestions.length,
    isQuestionCacheReady: engine.props.isQuestionCacheReady,
    loading: engine.state.loading,
    showLongLoading: engine.state.showLongLoading,
    providerChanged,
    autoDecryptBlocked,
    autoDecryptEnabled: engine.state.autoDecryptEnabled,
    pileQuestionsChanged,
    surveysResponseStateChanged,
    cacheJustBecameReady,
    autoDecryptJustEnabled,
    commentsChanged,
  });

  if (updatePlan.shouldResetContext) {
    // The pile owns its lifecycle and does not run the full editor's reset.
    // Upload retry bytes and IDs belong to the old account/session as well.
    delete engine._submitOperationId;
    delete engine._submitOperationContextKey;
    delete engine._submitOperationTimestamp;
    delete engine._submitOperationPayloads;
    delete engine._submitUploadRevisions;
    // Props already name the next identity. Cancel pending writes before resetting
    // so decrypted fields cannot be persisted under another account's draft key.
    if (engine._persistTimer) clearTimeout(engine._persistTimer);
    engine._persistTimer = null;
    if (engine._jsonPreviewTimer) clearTimeout(engine._jsonPreviewTimer);
    engine._jsonPreviewTimer = null;
    engine._draftDirtyQids?.clear();
    engine._userAnswersSliceCache = { source: null, value: null };
    engine.invalidateDiffCaches();
    engine._lastLoadAndSortResultSignature = '';
    engine._lastInitializeResponseSig = '';
    engine._emptyReadyProbeStartedAtMs = 0;
    engine._sessionInterviewResponseReadyToken = '';
    engine._savedAnswersSeenReady = !!engine.props.isResponsesCacheReady;
    engine._pileOwnAnswersSubmitController?.abort();
    engine._pileOwnAnswersSubmitController = null;

    // If context changes, we must reset optimistic flags and reload immediately
    // We do engine regardless of edits because the context (wallet/chain) invalidates the current session
    engine.setState(
      {
        ...buildPileContextResetState({
          submittedSinceLastEdit: engine.state.submittedSinceLastEdit,
          clearQuestionList: networkChanged || sessionIdentityChanged,
        }),
        draftPersistenceError: '',
      },
      () => {
        if (engine._loadAndSortDebounceTimer) {
          clearTimeout(engine._loadAndSortDebounceTimer);
          engine._loadAndSortDebounceTimer = null;
        }
        engine.loadAndSortQuestions();
      },
    );

    // Always reset auto-decrypt on context change
    engine._autoDecQueue = [];
    engine._autoDecProcessing = false;
    engine._autoDecryptMaskedAttemptSignature = {};
    engine.clearAutoDecryptSweepScheduling();
    if (engine.state.autoDecryptEnabled) {
      engine.setState(buildAutoDecryptDisabledState());
    }
    engine.syncLoadingElapsedTimer();
    return;
  }

  if (updatePlan.cacheUpdatePlan.action === 'check-optimistic-baseline') {
    // Optimistic guard: do not reload/wipe state yet. Check if cache has caught up.
    engine.checkCacheAgainstBaseline();
  } else if (updatePlan.cacheUpdatePlan.action === 'reload') {
    engine.scheduleLoadAndSortQuestions(updatePlan.cacheUpdatePlan.delayMs);
  } else if (updatePlan.cacheUpdatePlan.action === 'skip-live-edits') {
    bumpSurveyPerfCounter('noopSkipCount');
    surveyLog.debug('PileViewMode: skipped rebuild due to pending edits');
    if (nonceTick || cacheReadyTick || progressSignals.progressCompletedTick) {
      refreshShownWording(engine).catch((e) => surveyLog.warn('SurveyTool: fallback', e));
    }
  } else if (updatePlan.cacheUpdatePlan.action === 'show-loading') {
    // Initial load spinner (guarded against loop)
    engine.setState(buildPileLoadingPatch(true));
  }

  // Clear long-loading if loaded
  if (updatePlan.shouldClearLongLoading) {
    engine.setState(buildPileShowLongLoadingPatch(false));
  }

  // 3. Auto-Decrypt Logic
  if (updatePlan.shouldDisableBlockedAutoDecrypt) {
    engine.resetBlockedAutoDecryptSweepInternals();
    if (
      engine.state.autoDecryptEnabled ||
      (engine.state.decryptingByKey && Object.keys(engine.state.decryptingByKey).length > 0)
    ) {
      engine.setState(buildAutoDecryptDisabledState());
    }
  }

  updatePlan.queueAutoDecryptReasons.forEach((reason) => {
    engine.queueAutoDecryptVisibleSweep(reason);
  });

  engine.maybeRecoverUnhydratedGatedPile();
  engine.syncLoadingElapsedTimer();
};

const runPileComponentWillUnmount = (engine: PileViewModeEngine) => {
  ['touchstart', 'touchmove', 'wheel'].forEach((type) =>
    document.removeEventListener(type, engine._pileScrollListener, { capture: true }),
  );
  document.removeEventListener('focusin', engine._pileFieldEnterListener, true);
  document.removeEventListener('focusout', engine._pileFieldLeaveListener, true);
  engine._pileOwnAnswersSubmitController?.abort();
  engine._pileOwnAnswersSubmitController = null;
  try {
    if (typeof engine.props.onPileSubmitRailVisibilityChange === 'function') {
      engine.props.onPileSubmitRailVisibilityChange(false);
    }
  } catch (e) {
    surveyLog.warn('SurveyTool: callback', e);
  }
  if (engine._pileSubmitTimer) {
    clearTimeout(engine._pileSubmitTimer);
    engine._pileSubmitTimer = null;
  }
  if (engine._navFadeTimer) {
    clearTimeout(engine._navFadeTimer);
    engine._navFadeTimer = null;
  }
  clearTimeout(engine._pileChoiceAdvanceTimer);
  if (engine.loadingTimeout) {
    clearTimeout(engine.loadingTimeout);
  }
  if (engine._loadingElapsedTimer) {
    clearInterval(engine._loadingElapsedTimer);
    engine._loadingElapsedTimer = null;
  }
  if (engine._loadAndSortDebounceTimer) {
    clearTimeout(engine._loadAndSortDebounceTimer);
    engine._loadAndSortDebounceTimer = null;
  }
  if (engine._rateLimitRecheckTimer) {
    clearTimeout(engine._rateLimitRecheckTimer);
    engine._rateLimitRecheckTimer = null;
  }
  engine._lastLoadAndSortResultSignature = '';
  engine._lastInitializeResponseSig = '';
  engine._emptyReadyProbeStartedAtMs = 0;
  engine._currentPileQuestionsSignature = '0:0';
  engine._currentPileQuestionsSignatureListRef = null;
  engine._questionListSignatureCache = new WeakMap();
  engine.runDefaultComponentWillUnmount();
};

const handleViewAllFromPile = (engine: PileViewModeEngine) => {
  if (engine._persistTimer) {
    clearTimeout(engine._persistTimer);
    engine._persistTimer = null;
  }
  try {
    engine.persistDraft();
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
  if (typeof engine.props.onViewAllClick === 'function') {
    engine.props.onViewAllClick();
  }
};

const triggerNavFade = (engine: PileViewModeEngine) => {
  // Clear any existing timer so we always get a fresh 2s window
  if (engine._navFadeTimer) {
    clearTimeout(engine._navFadeTimer);
    engine._navFadeTimer = null;
  }

  // Show the counter immediately
  engine.setState(buildPileNavCounterVisiblePatch(true));

  // Schedule fade-out after 2 seconds
  engine._navFadeTimer = setTimeout(() => {
    engine.setState(buildPileNavCounterVisiblePatch(false));
    engine._navFadeTimer = null;
  }, 2000);
};

/** Whether Next has passed the last question: it still is the active one, and the last. */
/** The parts of the pile's state that say where in the set it stands. */
type PileSetPosition = {
  pileQuestions?: unknown;
  questionPool?: unknown;
  isFilterActive?: unknown;
  filterState?: unknown;
  activePileIndex?: unknown;
  pileSetEndQuestionId?: unknown;
};
type PileQuestionPoolProps = { questionPool?: unknown };

/** The questions the pile shows, the active card's place among them, and the last place. */
const resolvePileActivePlace = (state: PileSetPosition, props: PileQuestionPoolProps) => {
  const pool = Array.isArray(state.questionPool) && state.questionPool.length ? state.questionPool : props.questionPool;
  const questions = resolveEarlyVisiblePileQuestions({
    pileQuestions: state.pileQuestions as EarlyVisiblePileQuestion[] | null | undefined,
    questionPool: (Array.isArray(pool) ? pool : []) as EarlyVisiblePileQuestion[],
    isFilterActive: !!state.isFilterActive || isSurveyToolFilterStateActive(state.filterState),
  });
  const last = questions.length - 1;
  const index = Math.min(Math.max(0, Number(state.activePileIndex || 0)), Math.max(last, 0));
  return { questions, index, last, questionId: normalizeQuestionIdKey(questions[index]?.id) };
};

const isPileSetEndShown = (state: PileSetPosition, props: PileQuestionPoolProps): boolean => {
  if (!state.pileSetEndQuestionId) return false;
  const { index, last, questionId } = resolvePileActivePlace(state, props);
  return last >= 0 && index === last && questionId === state.pileSetEndQuestionId;
};

/** Agree/unsure/disagree moves to the next question by itself where the session moves on; every other card stays. */
const pileCardMovesOnByItself = (engine: PileViewModeEngine, question: PileQuestionInput | null | undefined): boolean =>
  CHOICE_ADVANCE_DELAY_MS !== null &&
  normalizePileQuestionInputType(question) === 'binary' &&
  resolvePileAutoAdvanceEnabled(engine.getEffectivePileSessionConfig());

const PILE_TEXT_FIELD = 'textarea, input:not([type]), input[type="text"], input[type="search"]';

/** Whether the person is typing in a field on the pile, where Next waits until they leave it. */
const isPileTextFieldFocused = (engine: PileViewModeEngine): boolean => {
  const focused = document.activeElement;
  return (
    focused instanceof HTMLElement && !!engine.pileContainer?.contains(focused) && focused.matches(PILE_TEXT_FIELD)
  );
};

const isActivePileCardTextField = (engine: PileViewModeEngine, target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.matches(PILE_TEXT_FIELD) &&
  !!engine.pileContainer?.contains(target) &&
  !!target.closest('[data-testid="ce-pile-active-question"]');

const readSavedPileAnswer = (engine: PileViewModeEngine, questionId: string): unknown =>
  readPlainRecord(engine.state.surveysResponseState?.[0]?.answers?.[questionId]).value;

/**
 * Once a card that stays put is answered, Next draws the eye until the person moves (the class's own few pulses, then
 * still). It starts once per visit to the card; arriving at an answered card does not start it.
 */
const startPileNextNudge = (engine: PileViewModeEngine, questionId: string) => {
  if (!questionId || engine.state.pileNextNudgeQuestionId === questionId) return;
  engine.setState({ pileNextNudgeQuestionId: questionId });
};

const handleNext = (engine: PileViewModeEngine, focusQuestion = false) => {
  // A move by hand cancels a pending move-on from a single choice.
  clearTimeout(engine._pileChoiceAdvanceTimer);
  engine._pileChoicePendingQuestionId = null;
  if (engine._persistTimer) {
    clearTimeout(engine._persistTimer);
    engine._persistTimer = null;
    engine.persistDraft();
  }
  engine.setState(
    (prev: PileState, props: PileQuestionPoolProps = engine.props) => {
      const fallbackQuestionPool =
        Array.isArray(prev.questionPool) && prev.questionPool.length > 0
          ? prev.questionPool
          : Array.isArray(props.questionPool)
            ? props.questionPool
            : [];
      const isFilterActive = !!prev.isFilterActive || isSurveyToolFilterStateActive(prev.filterState);
      const navigableQuestions = resolveEarlyVisiblePileQuestions({
        pileQuestions: prev.pileQuestions,
        questionPool: fallbackQuestionPool,
        isFilterActive,
      });
      const lastIndex = navigableQuestions.length - 1;
      const index = Number(prev.activePileIndex || 0);
      // Next on the last question opens the end of the set, marked with that question so any move away ends it.
      if (lastIndex >= 0 && index >= lastIndex) {
        return { pileSetEndQuestionId: normalizeQuestionIdKey(navigableQuestions[lastIndex]?.id) };
      }
      return { activePileIndex: Math.min(index + 1, Math.max(lastIndex, 0)), pileSetEndQuestionId: null };
    },
    () => {
      engine.ensureVisiblePileResponseState();
      if (engine.state.pileSetEndQuestionId) {
        engine.pileContainer?.querySelector('[data-testid="ce-pile-end-of-set"]')?.focus({ preventScroll: true });
        return;
      }
      if (focusQuestion === true) {
        const card = engine.pileContainer?.querySelector('[data-testid="ce-pile-active-question"]');
        card?.focus({ preventScroll: true });
        card?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
      }
    },
  );
  engine.triggerNavFade();
};

const handlePrev = (engine: PileViewModeEngine) => {
  // A move by hand cancels a pending move-on from a single choice.
  clearTimeout(engine._pileChoiceAdvanceTimer);
  engine._pileChoicePendingQuestionId = null;
  if (engine._persistTimer) {
    clearTimeout(engine._persistTimer);
    engine._persistTimer = null;
    engine.persistDraft();
  }
  engine.setState(
    (prev: PileState, props: PileQuestionPoolProps = engine.props) =>
      // Back from the end of the set returns to the last question.
      isPileSetEndShown(prev, props)
        ? { pileSetEndQuestionId: null }
        : { activePileIndex: Math.max(prev.activePileIndex - 1, 0), pileSetEndQuestionId: null },
    () => {
      engine.ensureVisiblePileResponseState();
      // Back from the end of a one-question set lands on the first card, where Back is off: focus would be stuck.
      const focused = document.activeElement;
      if (!focused || focused === document.body || focused.matches(':disabled'))
        engine.pileContainer?.querySelector('[data-testid="ce-pile-active-question"]')?.focus({ preventScroll: true });
    },
  );
  engine.triggerNavFade();
};

const toggleCreate = (engine: PileViewModeEngine) => {
  engine.setState(
    (prev: PileState) => ({ showCreate: !prev.showCreate }),
    () => {
      // Auto-scroll to the create section if it was just opened
      if (engine.state.showCreate && engine.createSectionRef.current) {
        try {
          engine.createSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (e) {
          surveyLog.warn('SurveyTool: fallback', e);
        }
      }
    },
  );
};

const syncListeningModeQuery = (enabled: boolean) => {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const nextSearch = buildListeningModeSearch(window.location.search || '', enabled);
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash || ''}`;
    window.history.replaceState({}, '', nextUrl);
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
};

const syncSessionVoiceModeQuery = (mode: SessionVoiceMode | 'voice' | null) => {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const nextSearch = buildSessionVoiceModeSearch(window.location.search || '', mode);
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash || ''}`;
    window.history.replaceState({}, '', nextUrl);
  } catch (e) {
    surveyLog.warn('PileViewMode: could not update voice mode query', e);
  }
};

export const toggleSessionVoiceModeModal = (engine: PileViewModeEngine) => {
  if (!isInterviewFeatureEnabled(engine.props?.sessionConfig)) return;
  if (engine.state.showListeningPanel) {
    engine.closeListeningPanel();
    return;
  }
  if (engine.state.showVoiceModeModal) {
    engine.closeSessionVoiceModeModal();
    return;
  }
  openSessionVoiceModeModal(engine, null);
};

// Opens the dialog afresh, at a mode or at the chooser; an interview already under way is resumed.
const openSessionVoiceModeModal = (engine: PileViewModeEngine, mode: SessionVoiceMode | null) => {
  const resumeInterview =
    engine.state.interviewProgressContext === engine.buildSessionInterviewSubmitContextToken(engine.props);
  if (!resumeInterview) releaseHeldClaim();
  engine.setState({
    showVoiceModeModal: true,
    sessionVoiceMode: resumeInterview ? 'interview' : mode,
    ...(resumeInterview
      ? {}
      : {
          interviewPrefillPacket: null,
          interviewPrefillError: '',
          interviewPrefillNotice: '',
          interviewClaim: null,
          voiceModeOpenCount: Number(engine.state.voiceModeOpenCount || 0) + 1,
        }),
  });
};

/** The end-of-set card's "Talk it through": the one-person interview itself, not the chooser beside the group's. */
export const openSessionInterview = (engine: PileViewModeEngine) => {
  if (!isInterviewFeatureEnabled(engine.props?.sessionConfig)) return;
  if (engine.state.showListeningPanel) engine.closeListeningPanel();
  openSessionVoiceModeModal(engine, 'interview');
  engine.syncSessionVoiceModeQuery('interview');
};

const selectSessionVoiceMode = (engine: PileViewModeEngine, mode: SessionVoiceMode | null) => {
  engine.setState({ showVoiceModeModal: true, sessionVoiceMode: mode }, () => {
    // Back to the two choices keeps them in the address, so a reload reopens them.
    engine.syncSessionVoiceModeQuery(mode ?? 'voice');
  });
};

// The paste fallback for a prefill link that doesn't open: the same checks, then the same review.
const importInterviewPrefillJson = (engine: PileViewModeEngine, text: string): string => {
  const read = parseInterviewPrefillJson(text);
  const error = read.packet ? prefillSessionMismatch(engine.props || {}, read.packet) : read.error;
  if (error) return error;
  engine.setState({
    showVoiceModeModal: true,
    sessionVoiceMode: 'interview',
    interviewPrefillPacket: read.packet,
    interviewPrefillError: '',
    interviewPrefillNotice: read.notice,
  });
  return '';
};

const closeSessionVoiceModeModal = (engine: PileViewModeEngine) => {
  engine.setState(
    {
      showVoiceModeModal: false,
    },
    () => {
      engine.syncSessionVoiceModeQuery(null);
    },
  );
};

const appendCurrentWorkerHintToPath = (pathIn = ''): string => {
  if (typeof window === 'undefined') return pathIn;
  const worker = new URLSearchParams(window.location.search || '').get('worker')?.trim();
  if (!worker) return pathIn;
  const [pathAndSearch, fragment = ''] = String(pathIn || '').split('#');
  const [pathname, search = ''] = pathAndSearch.split('?');
  const params = new URLSearchParams(search);
  if (!params.has('worker')) params.set('worker', worker);
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}${fragment ? `#${fragment}` : ''}`;
};

const viewResultsFromSessionVoiceModeModal = (engine: PileViewModeEngine) => {
  engine.closeSessionVoiceModeModal();
  openSessionResults(engine);
};

const openSessionResults = (engine: PileViewModeEngine) => {
  if (engine.props.onViewSessionResults) {
    engine.props.onViewSessionResults();
    return;
  }
  if (typeof window === 'undefined') return;
  const slug = resolveEffectiveSlug(engine.props);
  const path = applyExistingGroupPrefix(
    appendCurrentWorkerHintToPath(appendExplicitSessionHintToPath('/questions/results', slug)),
  );
  window.history.pushState({}, '', path);
  window.dispatchEvent(new Event('popstate'));
};

const withoutSpokenOriginal = ({ spokenOriginal: _words, ...draft }: InterviewDraftResponse): InterviewDraftResponse =>
  draft;

export const recordInterviewProvenance = (
  engine: PileViewModeEngine,
  drafts: InterviewDraftResponse[],
  source: InterviewPrefillPacket['source'] | null,
  packet: InterviewPrefillPacket | null,
  included = true,
  includePredictionComparison = false,
  responderName = '',
  reviewEntries: Array<InterviewDraftResponse & { selected: boolean; original: InterviewDraftResponse }> = [],
  consentOverrides?: InterviewConsentOverrides,
) => {
  // The person's own words in another language stay on the page: never in the page draft or the upload.
  const review = reviewEntries.map(({ spokenOriginal: _entryWords, original, ...entry }) => ({
    ...entry,
    original: original && withoutSpokenOriginal(original),
  }));
  const normalizedSource = source || resolveRealtimeInterviewSource(engine.props?.sessionConfig);
  const {
    researchEnabled,
    researchDetail: sessionResearchDetail,
    keepDraftTextForAdmins,
    voiceSessionContext,
    questionOrder,
  } = normalizeInterviewSettings(
    (engine.props?.sessionConfig as { interviewMode?: unknown } | undefined)?.interviewMode,
  );
  // Full detail only when the session asks for it and the participant was shown it.
  const researchTier =
    sessionResearchDetail === 'full' && consentOverrides?.researchDetail !== 'minimal' ? 'full' : 'minimal';
  // The voice model the session's settings name, which its Worker runs for the interview.
  const voiceModel = resolveRealtimeInterviewModel(engine.props?.sessionConfig || {});
  // The voice's instructions, marked where the session's settings give it the session's context, or take
  // its questions in the order the session lists them.
  const voiceBriefRevision = `${VOICE_BRIEF_REVISION}${voiceSessionContext ? '+context' : ''}${
    questionOrder === 'arranged' ? '+arranged' : ''
  }`;
  const pendingQuestionIds = engine.getChangedQidsAndFields?.(0)?.changedQids;
  const researchAnchor = drafts.find((draft) => pendingQuestionIds?.has(draft.questionId)) || drafts[0];
  const normalizedResponderName = String(responderName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 160);
  return new Promise<void>((resolve) => {
    engine.setState(
      (prev: SurveyQuestionsState) => {
        const states = [...(prev.surveysResponseState || [])];
        const slice = {
          ...(states[0] || { answers: {}, importance: {}, conviction: {}, additionalComments: {} }),
        };
        const currentProvenance = slice.interviewProvenance;
        const provenance: Record<string, unknown> =
          currentProvenance && typeof currentProvenance === 'object' && !Array.isArray(currentProvenance)
            ? { ...currentProvenance }
            : {};
        const reviewedByQuestionId = new Map(review.map((entry) => [entry.questionId, entry]));
        // A shared transcript is kept once for the interview; its answers name it, and the upload puts it on
        // one of them that isn't encrypted.
        const sharedTranscript = capInterviewTranscript(String(consentOverrides?.transcript || ''));
        // A failed submit restores the editor, but keeps the upload bytes for this account and session.
        // Reuse their generated metadata so an unchanged retry after a lost reply gets the same receipt.
        const previousUpload = (id: string) =>
          engine._submitOperationPayloads?.get(normalizeQuestionIdKey(id))?.payload?.interviewProvenance;
        const previousInterview =
          sharedTranscript &&
          drafts
            .map((draft) => previousUpload(draft.questionId))
            .find((previous) => previous?.transcript === sharedTranscript);
        const interviewId = sharedTranscript
          ? previousInterview?.interviewId ||
            `interview-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
          : '';
        if (interviewId) {
          slice.interviewTranscripts = {
            ...(slice.interviewTranscripts as Record<string, string> | undefined),
            [interviewId]: sharedTranscript,
          };
        }
        const savedConsentFor = (questionId: string) => {
          const consent = provenance[questionId] ?? prev.editBaseline?.interviewProvenance?.[questionId];
          // A copy stripped of research material holds no choices: these drafts take the defaults instead.
          return consent && typeof consent === 'object' && !isWithheldConsent(consent)
            ? (consent as Record<string, unknown>)
            : null;
        };
        // Without an imported name, a ticked box shows the saved name and every submitted response gets one.
        const shownSavedName =
          drafts.map((draft) => String(savedConsentFor(draft.questionId)?.responderName || '')).find(Boolean) || '';
        drafts.forEach((draft) => {
          const reviewed =
            reviewedByQuestionId.get(draft.questionId) ||
            ({ ...draft, original: draft, selected: true } as InterviewDraftResponse & {
              selected: boolean;
              original: InterviewDraftResponse;
            });
          const originalDraft = reviewed.original || draft;
          const revisionSource =
            Array.isArray(originalDraft.revisions) && originalDraft.revisions.length
              ? originalDraft.revisions[0]
              : originalDraft;
          // An untouched control preserves consent, including withdrawals; this draft supplies its own source.
          const saved = savedConsentFor(draft.questionId);
          const flags = resolveConsentFlags(saved);
          const ai =
            consentOverrides?.includeAiProvenance ?? (consentOverrides && saved ? flags.includeAiProvenance : included);
          const comparison =
            researchEnabled &&
            (consentOverrides?.includePredictionComparison ??
              (consentOverrides && saved ? flags.includePredictionComparison : includePredictionComparison));
          // Drafted text is kept for admins only at minimal detail; at full it is already in the record.
          const draftText =
            comparison &&
            keepDraftTextForAdmins &&
            researchTier === 'minimal' &&
            (consentOverrides?.includeDraftText ?? (consentOverrides && saved ? flags.includeDraftText : true));
          const name =
            consentOverrides && saved && consentOverrides.includeResponderName === undefined
              ? String(saved.responderName || '')
              : consentOverrides?.includeResponderName === false
                ? ''
                : normalizedResponderName ||
                  (consentOverrides?.includeResponderName ? String(saved?.responderName || shownSavedName) : '');
          const draftOrigin = resolveInterviewDraftOrigin(originalDraft, packet, normalizedSource);
          provenance[draft.questionId] = {
            version: 1,
            includeAiProvenance: ai,
            includePredictionComparison: comparison,
            ...(draftText ? { includeDraftText: true } : {}),
            ...(ai
              ? {
                  source: normalizedSource,
                  promptVersion: packet?.promptVersion || INTERVIEW_PROMPT_VERSION,
                  questionSetHash: packet?.questionSetHash || '',
                }
              : {}),
            ...(comparison
              ? {
                  questionId: draft.questionId,
                  selection: 'selected',
                  originalPrediction: {
                    answer: revisionSource.answer ?? null,
                    additionalComments: revisionSource.additionalComments ?? '',
                    importance: revisionSource.importance ?? null,
                    conviction: revisionSource.conviction ?? null,
                    confidence: revisionSource.confidence ?? null,
                    evidence: revisionSource.evidence || '',
                  },
                  predictionRevisions: originalDraft.revisions || draft.revisions || [],
                  userEditedFields: reviewed.userEditedFields || [],
                  researchTier,
                  draftOrigin,
                  // Any draft of this submit, a talked-through prefill's included.
                  ...(interviewId ? { interviewId } : {}),
                  // Drafts the session's AI wrote: the prompt's version, and for a voice interview its voice model.
                  ...(draftOrigin === 'external_prefill'
                    ? {}
                    : { mappingPromptVersion: INTERVIEW_MAPPING_PROMPT_VERSION }),
                  ...(draftOrigin === 'voice_interview' ? { voiceModel, voiceBriefRevision } : {}),
                  // Read by research without the AI provenance choice, which carries the prompt version.
                  confidenceMeaning: confidenceMeaningOf(packet?.promptVersion || INTERVIEW_PROMPT_VERSION),
                  // The copied prompt's wording, which the catalog's version doesn't tell.
                  ...(draftOrigin === 'external_prefill' && packet?.promptRevision
                    ? { promptRevision: packet.promptRevision }
                    : {}),
                  predictionCondition: reviewed.predictionCondition === 'blind' ? 'blind' : 'shown',
                  // A hidden draft keeps the answer given before its guess was shown.
                  ...(reviewed.predictionCondition === 'blind' && reviewed.revealedAt !== undefined
                    ? { blindAnswer: reviewed.blindAnswer ?? null, revealedAt: reviewed.revealedAt }
                    : {}),
                }
              : {}),
            // Drafts for questions the person skipped are kept only at full research detail.
            // Hidden drafts are left out: one never answered was never shown to skip.
            ...(comparison && researchTier === 'full' && draft === researchAnchor
              ? {
                  unselectedDrafts: review.filter((entry) => !entry.selected && entry.predictionCondition !== 'blind'),
                }
              : {}),
            ...(name ? { responderName: name } : {}),
            appliedAt: previousUpload(draft.questionId)?.appliedAt ?? Date.now(),
          };
        });
        slice.interviewProvenance = provenance;
        states[0] = slice;
        return { surveysResponseState: states };
      },
      () => {
        if (typeof engine.persistDraft === 'function') engine.persistDraft();
        else engine.persistDraftSafely?.(0);
        resolve();
      },
    );
  });
};

const shouldUseMobileListeningScroll = () => {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(max-width: 1100px)').matches;
    }
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
  return Number(window.innerWidth || 0) > 0 && Number(window.innerWidth || 0) <= 1100;
};

const scrollListeningPanelIntoViewIfNeeded = (engine: PileViewModeEngine, behavior: ScrollBehavior = 'smooth') => {
  if (!engine.state.showListeningPanel || !engine.shouldUseMobileListeningScroll()) return;
  const target = engine.listeningPanelRef?.current;
  if (!target || typeof target.scrollIntoView !== 'function') return;
  try {
    target.scrollIntoView({ behavior, block: 'start' });
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }
};

const toggleListeningPanel = (engine: PileViewModeEngine) => {
  engine.setState(
    (prev: PileState) => ({ showListeningPanel: !prev.showListeningPanel }),
    () => {
      engine.syncListeningModeQuery(!!engine.state.showListeningPanel);
      engine.scrollListeningPanelIntoViewIfNeeded('smooth');
    },
  );
};

const closeListeningPanel = (engine: PileViewModeEngine) => {
  if (!engine.state.showListeningPanel) return;
  engine.setState({ showListeningPanel: false }, () => {
    engine.syncListeningModeQuery(false);
  });
};

const toggleConviction = (engine: PileViewModeEngine, questionId: string) => {
  return engine.setState((prev: PileState) => ({
    showConviction: {
      ...prev.showConviction,
      [questionId]: !prev.showConviction[questionId],
    },
  }));
};

const openConvictionSlider = (engine: PileViewModeEngine, questionId: string, mode: unknown) => {
  const nextMode = mode === 'importance' || mode === 'conviction' ? mode : engine.getSliderMode(questionId);
  engine.setSliderMode(questionId, nextMode);
  engine.setState((prev: PileState) => ({
    showConviction: {
      ...prev.showConviction,
      [questionId]: true,
    },
  }));
};

const checkCacheAgainstBaseline = (engine: PileViewModeEngine) => {
  const slug = resolveEffectiveSlug(engine.props);
  const pileResponseReadContext = resolvePileResponseReadContext(engine.props, slug);
  const effectiveSlug = pileResponseReadContext.sessionSlug || slug;
  const networkID = pileResponseReadContext.networkIdStr;
  const baselineCheckPlan = buildPileBaselineCheckPlan({
    submissionComplete: engine.state.submissionComplete,
    editBaseline: engine.state.editBaseline,
    networkIdStr: networkID,
    pileQuestions: engine.state.pileQuestions,
  });
  if (baselineCheckPlan.shouldSkip) return;

  const acctLower = (engine.props.account || '').toLowerCase();
  const scopeSlugs = [effectiveSlug, ...getExtraQuestionReadSlugs(engine.props, effectiveSlug)];
  const qRespMap = readPileScopedQuestionResponses({
    scopeSlugs,
    networkIdStr: networkID,
    readQuestionsCache,
    mergeQuestionResponses,
  });
  const baselineConsistencyPlan = buildPileBaselineConsistencyPlan({
    baseline: engine.state.editBaseline,
    renderedIds: baselineCheckPlan.renderedIds,
    questionResponses: qRespMap,
    account: acctLower,
    valuesEqual: engine.valuesEqual,
  });

  if (baselineConsistencyPlan.action === 'sync-cache-caught-up') {
    surveyLog.log('PileViewMode: Cache caught up with baseline. Syncing.');
    engine.setState(buildPileSubmissionCompletePatch(false), () => {
      // Now it is safe to reload and wipe/rebuild state, as cache matches our optimistic view
      engine.loadAndSortQuestions();
    });
  } else {
    surveyLog.log('PileViewMode: Ignoring stale cache. Maintaining optimistic state.');
  }
};

const readPileQuestions = (scopeSlugs: string[], networkIdStr: string) =>
  loadPileScopeCacheSnapshot({
    scopeSlugs,
    networkIdStr,
    readQuestionsCacheAsync,
    ensureQuestionsNet,
    getHighlightedQuestionIdsSet,
    mergeQuestionResponses,
    getBlockedQuestionIdsSet,
    normalizeQuestionIdKey,
  });

const activePileContext = (engine: PileViewModeEngine) =>
  buildSessionInterviewActiveSubmitContextToken(engine, buildSessionInterviewSubmitContextToken(engine.props));

// Unsent edits prevent a full rebuild. Refresh just the wording on this person's cards.
const refreshShownWording = async (engine: PileViewModeEngine) => {
  const slug = resolveEffectiveSlug(engine.props);
  const epoch = engine._loadAndSortQuestionsEpoch;
  const nonce = engine.props.questionsCacheNonce;
  const context = activePileContext(engine);
  const { allQuestions } = await readPileQuestions(
    [slug, ...getExtraQuestionReadSlugs(engine.props, slug)],
    resolvePileLoadContext(engine.props, slug).networkIdStr || '',
  );
  if (
    !engine._isMounted ||
    epoch !== engine._loadAndSortQuestionsEpoch ||
    nonce !== engine.props.questionsCacheNonce ||
    context !== activePileContext(engine)
  )
    return;
  const answerShape = (question: PileQuestionInput) =>
    JSON.stringify([
      String(question.type || '')
        .trim()
        .toLowerCase(),
      getQuestionOptionsForInput(question),
      pileSelectionLimit(question),
      normalizeRatingScale(question),
      readPileField(question, 'voiceCredits'),
    ]);
  engine.setState((prev: PileState) => {
    const shown = prev.pileQuestions || [];
    // The interview and the filter read this one.
    const listed = (prev.allQuestionsForFilter || []) as PileQuestionRecord[];
    const pileQuestions = rewordShownPileCards(shown, allQuestions, answerShape);
    const allQuestionsForFilter = rewordShownPileCards(listed, allQuestions, answerShape);
    return pileQuestions === shown && allQuestionsForFilter === listed
      ? null
      : { pileQuestions, allQuestionsForFilter };
  });
};

const loadAndSortQuestions = async (engine: PileViewModeEngine) => {
  bumpSurveyPerfCounter('loadAndSortQuestionsCount');
  const requestEpoch = Number(engine._loadAndSortQuestionsEpoch || 0) + 1;
  engine._loadAndSortQuestionsEpoch = requestEpoch;
  const slug = resolveEffectiveSlug(engine.props);
  const extraSlugs = getExtraQuestionReadSlugs(engine.props, slug);
  const scopeSlugs = [slug, ...extraSlugs];
  const scopeSignature = scopeSlugs.map((value) => normalizeSessionSlugValue(value)).join(',');
  const pileLoadContext = resolvePileLoadContext(engine.props, slug);
  const networkID = pileLoadContext.networkIdStr || '';
  const progressSlug = normalizeQuestionProgressSlug(slug);
  const scopedProgress =
    engine.props.questionScanProgress &&
    doesQuestionProgressMatchSlug(engine.props.questionScanProgress.slug, progressSlug)
      ? engine.props.questionScanProgress
      : null;
  const recentRateLimit = engine.isRecentRateLimit();
  if (recentRateLimit) scheduleRateLimitRecheck(engine);
  const {
    scanTotalBlocks: scopedScanTotalBlocks,
    scanRemainingBlocks: scopedScanRemainingBlocks,
    hydrateDiscovered: scopedHydrateDiscovered,
    hydrateDone: scopedHydrateDone,
    hasScanOrHydrationWork,
    hydrationProgressSettled,
    canSettleUnreadyEmpty,
  } = buildPileLoadProgressState({
    scopedProgress,
    cacheHasLoaded: engine.props.cacheHasLoaded,
    isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
    recentRateLimit,
  });

  // If no network ID, we can't load specific data, but we shouldn't hang if we can't determine it yet.
  if (!networkID) {
    // Optimistic Loading: If we have no ID, we are likely still initializing.
    if (requestEpoch !== engine._loadAndSortQuestionsEpoch) return;
    const noNetworkLoadPlan = buildPileNoNetworkLoadPlan({
      currentLoading: engine.state.loading,
      isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
      recentRateLimit,
    });
    if (noNetworkLoadPlan.shouldClearLastResultSignature) {
      engine._lastLoadAndSortResultSignature = '';
    }
    if (noNetworkLoadPlan.shouldSkipStateUpdate) {
      bumpSurveyPerfCounter('noopSkipCount');
      return;
    }
    engine.setState(noNetworkLoadPlan.nextState);
    return;
  }

  try {
    const {
      allResponses: rawAllResponses,
      allQuestions: rawAllQuestions,
      highlightedQuestionIds: hlSet,
      pendingMetadataCount,
      workerListingComplete,
    } = await readPileQuestions(scopeSlugs, networkID);
    const allResponses = rawAllResponses as PileQuestionResponsesMap;
    const authoritativeQuestionPoolScope = resolveAuthoritativeQuestionPoolScope(engine.props.questionPool, slug);
    const allQuestions = authoritativeQuestionPoolScope
      ? appendMissingAuthoritativePoolQuestions(
          filterQuestionsByAuthoritativePool(rawAllQuestions, authoritativeQuestionPoolScope),
          authoritativeQuestionPoolScope,
          getBlockedQuestionIdsSet(slug),
        )
      : rawAllQuestions;
    // Read path only: avoid write-on-read feedback loops via questionsCacheNonce.
    if (requestEpoch !== engine._loadAndSortQuestionsEpoch) return;
    const hasPendingMetadataRetries = pendingMetadataCount > 0;
    const responseCountsCacheKey = `${scopeSignature}|${networkID}|${Number(engine.props.questionResponsesNonce || 0)}`;
    const responseCountsPlan = buildPileResponseCountsCachePlan({
      cacheKey: responseCountsCacheKey,
      previousCacheKey: engine._responseCountsCacheKey,
      previousCacheValue: engine._responseCountsCacheValue,
      questionResponses: allResponses,
    });
    const responseCounts = responseCountsPlan.responseCounts;
    engine._responseCountsCacheKey = responseCountsPlan.nextCacheKey;
    engine._responseCountsCacheValue = responseCountsPlan.nextCacheValue;

    // No defaultTags gating: sessions handle scoping; tags are for organization and user filtering.

    if (allQuestions.length > 0) {
      engine._emptyReadyProbeStartedAtMs = 0;
    }

    // Empty-settlement probe: on early refresh, cache can report ready before
    // question metadata lands. Keep loading and periodically re-check before
    // showing a definitive empty state.
    if (allQuestions.length === 0) {
      const emptyProbePlan = buildPileEmptyProbePlan({
        workerListingComplete,
        cacheHasLoaded: engine.props.cacheHasLoaded,
        isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
        recentRateLimit,
        hasPendingMetadataRetries,
        hasScanOrHydrationWork,
        canSettleUnreadyEmpty,
        hydrationProgressSettled,
        scopedProgress,
        scanTotalBlocks: scopedScanTotalBlocks,
        scanRemainingBlocks: scopedScanRemainingBlocks,
        hydrateDiscovered: scopedHydrateDiscovered,
        hydrateDone: scopedHydrateDone,
        emptyReadyProbeStartedAtMs: engine._emptyReadyProbeStartedAtMs,
        nowMs: Date.now(),
      });
      const emptyProbeStatePlan = buildPileEmptyProbeStatePlan({
        action: emptyProbePlan.action,
        nextProbeStartedAtMs: emptyProbePlan.nextProbeStartedAtMs,
        nextProbeDelayMs: emptyProbePlan.nextProbeDelayMs,
        previousPileQuestions: engine.state.pileQuestions,
        previousLoading: engine.state.loading,
        areQuestionListsEquivalent: engine.areQuestionListsEquivalent,
      });
      engine._emptyReadyProbeStartedAtMs = emptyProbeStatePlan.nextProbeStartedAtMs;

      if (emptyProbeStatePlan.action !== 'settle-empty') {
        if (requestEpoch !== engine._loadAndSortQuestionsEpoch) return;
        if (emptyProbeStatePlan.shouldClearLastResultSignature) {
          engine._lastLoadAndSortResultSignature = '';
        }
        if (emptyProbeStatePlan.shouldBumpNoop) {
          bumpSurveyPerfCounter('noopSkipCount');
        } else if (emptyProbeStatePlan.shouldIncrementPileQuestionsGeneration) {
          engine._pileQuestionsGeneration += 1;
        }
        if (emptyProbeStatePlan.nextState) {
          engine.setState(emptyProbeStatePlan.nextState);
        }
        if (emptyProbeStatePlan.action === 'probe-loading') {
          engine.scheduleLoadAndSortQuestions(emptyProbeStatePlan.nextProbeDelayMs);
        }
        return;
      }
    }

    const acctLower = (engine.props.account || '').toLowerCase();
    const {
      sortedQuestions: sorted,
      visibleQuestions: sortedVisible,
      hiddenQuestions: hiddenGated,
      hasHiddenGatedQuestions: nextHidden,
    } = buildPileQuestionPipelineState({
      questions: allQuestions,
      questionResponses: allResponses,
      responseCounts,
      highlightedQuestionIds: hlSet,
      account: acctLower,
    });
    const filterSig = serializeSurveyToolFilterState(engine.state.filterState);
    const isFilterActive = !!engine.state.isFilterActive || !!filterSig;
    if (requestEpoch !== engine._loadAndSortQuestionsEpoch) return;
    const settleUnreadyEmpty = canSettleUnreadyEmpty && sortedVisible.length === 0;
    const loadResultPlan = buildPileLoadResultPlan({
      previousAllQuestionsForFilter: engine.state.allQuestionsForFilter,
      previousPileQuestions: engine.state.pileQuestions,
      previousActivePileIndex: engine.state.activePileIndex,
      previousHasHiddenGatedQuestions: engine.state.hasHiddenGatedQuestions,
      previousLoading: engine.state.loading,
      sortedQuestions: sorted,
      sortedVisibleQuestions: isFilterActive
        ? sortedVisible
        : keepReachedPileCards(sortedVisible, engine.state.pileQuestions, engine.state.activePileIndex),
      hiddenQuestions: hiddenGated,
      hasHiddenGatedQuestions: nextHidden,
      isFilterActive,
      filterSig,
      questionResponses: allResponses,
      account: acctLower,
      settleUnreadyEmpty,
      isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
      recentRateLimit,
      areQuestionListsEquivalent: engine.areQuestionListsEquivalent,
      buildQuestionListSignature: engine.buildQuestionListSignature,
      getPileVisibleQuestionIds: engine.getPileVisibleQuestionIds,
      buildPileVisibleResponseSignature: engine.buildPileVisibleResponseSignature,
    });
    if (loadResultPlan.shouldIncrementPileQuestionsGeneration) {
      engine._pileQuestionsGeneration += 1;
    }

    const runHydration = () => {
      engine.runPileQuestionSetHydration({
        requestEpoch,
        resultSignature: loadResultPlan.resultSignature,
        initializeResponses: shouldInitializePileResponses({
          submissionComplete: engine.state.submissionComplete,
          currentSlice: engine.state.surveysResponseState?.[0],
        }),
        forceOverwriteDraft: true,
        resetAutoDecryptLedger: true,
        autoDecryptReason: 'pile-hydration',
        autoDecryptResetReason: 'pile-hydration-reset',
      });
      engine.markSessionInterviewResponsesReady(engine.buildSessionInterviewSubmitContextToken(engine.props));
    };

    if (!loadResultPlan.shouldUpdateState) {
      bumpSurveyPerfCounter('noopSkipCount');
      runHydration();
      return;
    }

    engine.setState(loadResultPlan.nextState, runHydration);
  } catch (e) {
    surveyLog.error('Failed to load/sort questions:', e);
    // Treat unexpected errors as warming state if we recently saw rate-limits
    if (requestEpoch !== engine._loadAndSortQuestionsEpoch) return;
    engine._lastLoadAndSortResultSignature = '';
    engine.setState(
      buildPileLoadFailureState({
        isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
        recentRateLimit,
      }),
    );
  }
};

const shouldAbortPileHydrationRequest = (engine: PileViewModeEngine, requestEpoch: unknown = null) => {
  return requestEpoch !== null && requestEpoch !== undefined && requestEpoch !== engine._loadAndSortQuestionsEpoch;
};

const resetPileAutoDecryptLedger = (
  engine: PileViewModeEngine,
  {
    requestEpoch = null,
    queueReason = 'pile-hydration',
    resetQueueReason = 'pile-hydration-reset',
  }: { requestEpoch?: unknown; queueReason?: string; resetQueueReason?: string } = {},
) => {
  if (engine.shouldAbortPileHydrationRequest(requestEpoch)) return;
  engine._autoDecQueue = [];
  engine._autoDecProcessing = false;

  const hasAutoDecryptLedger =
    Object.keys(engine.state.autoDecryptAttempted || {}).length > 0 ||
    Object.keys(engine.state.decryptingByKey || {}).length > 0;

  if (!hasAutoDecryptLedger) {
    if (engine.state.autoDecryptEnabled) {
      try {
        engine.queueAutoDecryptVisibleSweep(queueReason);
      } catch (e) {
        surveyLog.warn('SurveyTool: fallback', e);
      }
    }
    return;
  }

  engine.setState({ autoDecryptAttempted: {}, decryptingByKey: {} }, () => {
    if (engine.shouldAbortPileHydrationRequest(requestEpoch)) return;
    engine._autoDecryptMaskedAttemptSignature = {};
    if (engine.state.autoDecryptEnabled) {
      try {
        engine.queueAutoDecryptVisibleSweep(resetQueueReason);
      } catch (e) {
        surveyLog.warn('SurveyTool: fallback', e);
      }
    }
  });
};

const rehydrateVisiblePileWindow = (
  engine: PileViewModeEngine,
  {
    requestEpoch = null,
    forceOverwriteDraft = false,
    resetAutoDecryptLedger = false,
    autoDecryptReason = 'pile-hydration',
    autoDecryptResetReason = 'pile-hydration-reset',
  }: PileHydrationOptions = {},
) => {
  if (engine.shouldAbortPileHydrationRequest(requestEpoch)) return;
  engine.rehydrateLocalCacheAnswersForRenderedIds(() => {
    if (engine.shouldAbortPileHydrationRequest(requestEpoch)) return;
    if (typeof engine.rehydrateDraftForRenderedIds === 'function') {
      engine.rehydrateDraftForRenderedIds(forceOverwriteDraft);
    }
    if (!resetAutoDecryptLedger) return;
    engine.resetPileAutoDecryptLedger({
      requestEpoch,
      queueReason: autoDecryptReason,
      resetQueueReason: autoDecryptResetReason,
    });
  });
};

const runPileQuestionSetHydration = (
  engine: PileViewModeEngine,
  {
    requestEpoch = null,
    resultSignature = '',
    initializeResponses = true,
    forceOverwriteDraft = false,
    resetAutoDecryptLedger = false,
    autoDecryptReason = 'pile-hydration',
    autoDecryptResetReason = 'pile-hydration-reset',
  }: PileHydrationOptions = {},
) => {
  executePileQuestionSetHydration({
    requestEpoch,
    resultSignature,
    lastResultSignature: engine._lastLoadAndSortResultSignature,
    initializeResponses,
    forceOverwriteDraft,
    resetAutoDecryptLedger,
    autoDecryptReason,
    autoDecryptResetReason,
    shouldAbortRequest: (nextRequestEpoch) => engine.shouldAbortPileHydrationRequest(nextRequestEpoch),
    setLastResultSignature: (nextResultSignature) => {
      engine._lastLoadAndSortResultSignature = nextResultSignature;
    },
    initializeResponseState: (callback) => engine.initializeResponseState(callback),
    rehydrateVisiblePileWindow: (options) => engine.rehydrateVisiblePileWindow(options),
    onNoop: () => {
      bumpSurveyPerfCounter('noopSkipCount');
    },
  });
};

const initializeResponseState = (engine: PileViewModeEngine, cb: unknown) => {
  executePileInitializeResponseState({
    isDirty: engine.state.isDirty,
    modifiedCount: engine.state.modifiedCount,
    pileQuestions: engine.state.pileQuestions,
    activePileIndex: engine.state.activePileIndex,
    lastInitializeResponseSig: engine._lastInitializeResponseSig,
    buildEmptyResponseFieldState: engine.buildEmptyResponseFieldState,
    setLastInitializeResponseSig: (nextInitializeResponseSig: string) => {
      engine._lastInitializeResponseSig = nextInitializeResponseSig;
      // The form is rebuilt empty for the new window, so every card loads its saved answers again.
      engine._savedAnswersLoadedQids?.clear();
    },
    cloneValue: engine.deepClone,
    setState: engine.setState.bind(engine),
    onComplete: () => {
      if (typeof cb === 'function') cb();
    },
    onNoop: () => {
      bumpSurveyPerfCounter('noopSkipCount');
    },
  });
};

const ensureVisiblePileResponseState = (engine: PileViewModeEngine) => {
  executeEnsureVisiblePileResponseState({
    getState: () => engine.state as PileControllerStateLike,
    buildEmptyResponseFieldState: engine.buildEmptyResponseFieldState,
    setState: engine.setState.bind(engine),
    onRehydrateVisibleWindow: () => {
      engine.rehydrateVisiblePileWindow({
        forceOverwriteDraft: false,
        resetAutoDecryptLedger: false,
      });
    },
    onError: (error: unknown) => {
      surveyLog.error('ensureVisiblePileResponseState failed:', error);
    },
  });
};

const handleAnswerPile = (engine: PileViewModeEngine, questionId: string, answer: unknown, options: unknown = {}) => {
  engine.handleAnswer(0, questionId, answer, options);
};

const handleAdditionalPile = (
  engine: PileViewModeEngine,
  questionId: string,
  comments: unknown,
  options: Record<string, unknown> = {},
) => {
  engine.handleAdditional(0, questionId, comments, options);
};

const readPlainRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

// Interview drafts set answers; they never toggle them. Re-applying the value a
// binary question already holds would clear it through the pile's toggle.
export const applySessionInterviewAnswer = async (engine: PileViewModeEngine, questionId: string, answer: unknown) => {
  const context = activePileContext(engine);
  await ensureSessionInterviewCachedAnswers(engine, [questionId]);
  if (activePileContext(engine) !== context) throw new Error(tr('The signed-in account or session changed.'));
  return new Promise<void>((resolve) => {
    const current = readPlainRecord(
      engine.state.surveysResponseState?.[0]?.answers?.[normalizeQuestionIdKey(questionId)],
    ).value;
    if (engine.valuesEqual(current, answer, questionId, 'answer')) {
      resolve();
      return;
    }
    engine.handleAnswerPile(questionId, answer, { persistDraft: false, afterUpdate: resolve });
  });
};

// Each draft field with the pending-edit flags that mark it as an unsaved change.
const INTERVIEW_DRAFT_FIELDS: Record<string, string[]> = {
  answers: ['answer', 'encryptedAnswer'],
  additionalComments: ['additional', 'encryptedAdditional'],
  importance: ['importance'],
  conviction: ['conviction'],
  interviewProvenance: [],
};
// Interview drafts enter the pile only to be uploaded. The returned restore undoes the
// applied drafts, so one removed or discarded after a failed upload is not sent later.
export const captureSessionInterviewResponses = (engine: PileViewModeEngine, questionIds: string[]) => {
  const context = activePileContext(engine);
  const ids = [...new Set(questionIds.flatMap((id) => [String(id), normalizeQuestionIdKey(id)]))].filter(Boolean);
  const slice = readPlainRecord(engine.state.surveysResponseState?.[0]);
  const pendingFlags = readPlainRecord(engine.getChangedQidsAndFields?.(0)?.changedMap);
  const before = Object.entries(INTERVIEW_DRAFT_FIELDS).map(([field, flags]) => {
    const entries = readPlainRecord(slice[field]);
    return {
      field,
      entries: ids.map((id) => ({
        id,
        had: Object.hasOwn(entries, id),
        value: entries[id],
        pending: flags.some((flag) => !!readPlainRecord(pendingFlags[normalizeQuestionIdKey(id)])[flag]),
      })),
    };
  });
  return () =>
    new Promise<void>((resolve) => {
      // A reset for another account or session already discarded the applied drafts.
      if (!engine._isMounted || activePileContext(engine) !== context) return resolve();
      engine.invalidateDiffCaches();
      // A question that was uploaded after all is saved; only unsaved drafts are undone.
      const unsaved = new Set<string>(engine.getChangedQidsAndFields?.(0)?.changedQids || []);
      engine.setState(
        (prev: SurveyQuestionsState) => {
          const states = [...(prev.surveysResponseState || [])];
          const current: Record<string, unknown> = { ...states[0] };
          before.forEach(({ field, entries }) => {
            const next = { ...readPlainRecord(current[field]) };
            const saved = readPlainRecord(readPlainRecord(prev.editBaseline)[field]);
            entries.forEach(({ id, had, value, pending }) => {
              if (!unsaved.has(normalizeQuestionIdKey(id))) return;
              const restored =
                field === 'interviewProvenance'
                  ? keepConsentWithdrawals(had ? value : saved[id], next[id]) || (had ? value : undefined)
                  : // An unedited field takes the saved value, which may have loaded during the upload.
                    !pending && Object.hasOwn(saved, id)
                    ? engine.deepClone(saved[id])
                    : had
                      ? value
                      : undefined;
              if (restored === undefined) delete next[id];
              else next[id] = restored;
            });
            if (current[field] !== undefined || Object.keys(next).length) current[field] = next;
          });
          states[0] = current as (typeof states)[number];
          return { surveysResponseState: states };
        },
        () => {
          // Undo the applied drafts in storage too, so a reload cannot bring them back.
          ids.forEach((id) => engine._draftDirtyQids?.add(normalizeQuestionIdKey(id)));
          engine.persistDraft?.();
          resolve();
        },
      );
    });
};

const markSessionInterviewResponsesReady = (engine: PileViewModeEngine, baseToken: string) => {
  engine._sessionInterviewResponseReadyToken = buildSessionInterviewActiveSubmitContextToken(engine, baseToken);
};

const getSessionInterviewReadinessIdentity = (token: string) => token.split('|').slice(0, -1).join('|');

const getSessionInterviewResponseReadinessToken = (engine: PileViewModeEngine, baseToken: string) => {
  if (!engine.props.isResponsesCacheReady || engine.state.loading || engine.state.isSubmitting) return '';
  const activeToken = buildSessionInterviewActiveSubmitContextToken(engine, baseToken);
  const readyToken = String(engine._sessionInterviewResponseReadyToken || '');
  if (
    !readyToken ||
    getSessionInterviewReadinessIdentity(readyToken) === getSessionInterviewReadinessIdentity(activeToken)
  ) {
    engine._sessionInterviewResponseReadyToken = activeToken;
  }
  return engine._sessionInterviewResponseReadyToken === activeToken ? activeToken : '';
};

// A failed session load, or a failed answer list on its own, leaves saved answers unknown; Submit stays gated by
// the own-answer read, and this notice lets the responder reload them before editing.
const buildSavedAnswersNotice = (engine: PileViewModeEngine, hasQuestions: boolean) => {
  const { props } = engine;
  if (!props.loginComplete || !props.account || !hasQuestions) return null;
  if (props.isResponsesCacheReady || engine._savedAnswersSeenReady) return null;
  // The Report on the same page says so with its own Retry; one per page.
  if (props.answersRetryInResults) return null;
  // The cache is read last, only once the notice could show.
  if (!props.cacheInitializationError && !savedAnswersLoadFailed(props.sessionConfig, resolveEffectiveSlug(props)))
    return null;
  return { retrying: !!engine.state.savedAnswersRetrying, onRetry: () => void retrySavedAnswersLoad(engine) };
};

const retrySavedAnswersLoad = async (engine: PileViewModeEngine) => {
  if (engine.state.savedAnswersRetrying || typeof engine.props.refreshQuestionResponses !== 'function') return;
  engine.setState({ savedAnswersRetrying: true });
  try {
    const slug = resolveEffectiveSlug(engine.props);
    await signInToLoadAnswers(slug, engine.props.sessionConfig);
    await engine.props.refreshQuestionResponses(null, { slug });
  } catch (e) {
    surveyLog.warn('PileViewMode: saved answers are still unavailable', e);
  } finally {
    if (engine._isMounted) engine.setState({ savedAnswersRetrying: false });
  }
};

const getSubmitCount = (engine: PileViewModeEngine) => {
  const stats = engine.getPendingEditStats?.() || engine.computePendingEditStatsAtIndex?.(0) || { total: 0 };
  return Number(stats.total || 0);
};

const showNoPendingPileSubmitFeedback = (engine: PileViewModeEngine, pileSubmitLabel: string | null = '') => {
  if (engine._pileSubmitTimer) {
    clearTimeout(engine._pileSubmitTimer);
    engine._pileSubmitTimer = null;
  }

  const feedbackPlan = buildNoPendingPileSubmitFeedbackPlan({
    submitLabel: pileSubmitLabel,
  });

  engine.setState(buildPileSubmitTempTextPatch(feedbackPlan.initialText));
  engine._pileSubmitTimer = setTimeout(() => {
    engine.setState(buildPileSubmitTempTextPatch(feedbackPlan.restoreText));
    engine._pileSubmitTimer = setTimeout(() => {
      engine.setState(buildPileSubmitTempTextPatch(feedbackPlan.clearText));
      engine._pileSubmitTimer = null;
    }, feedbackPlan.clearDelayMs);
  }, feedbackPlan.initialDelayMs);
};

const handlePileSubmitClick = async (
  engine: PileViewModeEngine,
  overrideChangedQids: Set<string> | null = null,
  invitation?: string,
) => {
  const pendingStats = engine.getPendingStatsSnapshot();
  const pileSubmitLabel = (engine.props.computeSubmitLabel || computeSubmitLabel)(engine, {
    pendingStats,
  });
  const { pileSubmittedStateActive } = buildPileSubmitViewState({
    pendingStats,
    isSubmitting: engine.state.isSubmitting,
    submittedSinceLastEdit: engine.state.submittedSinceLastEdit,
    submissionComplete: engine.state.submissionComplete,
    pileSubmitTempText: engine.state.pileSubmitTempText,
    pileSubmitLabel,
    account: engine.props.account,
    isAddress: utils.isAddress,
  });

  if (!engine.props.loginComplete) {
    return engine.encryptAndUpload(overrideChangedQids);
  }
  if (engine.state.isSubmitting) {
    return { status: 'pending' as const, message: tr('Responses are already being submitted.') };
  }
  const currentPending = engine.getSubmitCount();
  if (currentPending === 0) {
    if (pileSubmittedStateActive) return { status: 'submitted' as const };
    engine.showNoPendingPileSubmitFeedback(pileSubmitLabel);
    return { status: 'failed' as const, message: tr('No new or changed responses to submit.') };
  }
  if (!engine.getSessionInterviewResponseReadinessToken(buildSessionInterviewSubmitContextToken(engine.props))) {
    engine.setState({ pileSubmitTempText: loadingSavedAnswersText() });
    return { status: 'pending' as const, message: loadingSavedAnswersText() };
  }
  return invitation
    ? engine.encryptAndUpload(overrideChangedQids, false, invitation)
    : engine.encryptAndUpload(overrideChangedQids);
};

// After a lost receipt the form still holds the pre-submit answer. Refresh it *before*
// applying the review: choosing that original answer again can now be a real edit.
const prepareInterviewResponses = async (engine: PileViewModeEngine, ids: string[]) => {
  if (
    ids.some((id) => engine._submitOperationPayloads?.has(normalizeQuestionIdKey(id))) &&
    isWorkerCanonicalSessionConfig(engine.props.sessionConfig)
  ) {
    if (engine._pileOwnAnswersSubmitController) throw new Error(tr('Your saved answers are already being loaded.'));
    const controller = new AbortController();
    engine._pileOwnAnswersSubmitController = controller;
    try {
      const read = () => readOwnAnswersBeforeUpload(engine, () => ids, controller.signal);
      let outcome = await read();
      if (isLoginFileDueError(outcome) && (await askForLoginFile()) && !controller.signal.aborted)
        outcome = await read();
      if (outcome.status !== 'ready') {
        throw new Error('message' in outcome ? outcome.message : tr('The signed-in account or session changed.'));
      }
    } finally {
      if (engine._pileOwnAnswersSubmitController === controller) engine._pileOwnAnswersSubmitController = null;
    }
  }
  return captureSessionInterviewResponses(engine, ids);
};

const confirmSavedInterviewSelection = (engine: PileViewModeEngine, questionIds: string[]) => {
  if (!engine.props.loginComplete || engine.state.isSubmitting || !questionIds.length) return false;
  const pending = new Set(
    Array.from(engine.getChangedQidsAndFields?.(0)?.changedQids || [], (id) => normalizeQuestionIdKey(id)),
  );
  const current = engine.state.surveysResponseState?.[0];
  const consentChanges = getChangedInterviewConsentQids(
    current?.interviewProvenance,
    engine.state.userAnswers,
    engine.state.editBaseline?.interviewProvenance,
  );
  // A zero edit count alone cannot prove that drafts were saved. A partial read
  // may cover only some questions. Check the other ones against the saved form.
  const savedRows = engine.state.userAnswers ? engine.buildSliceFromUserAnswers(engine.state.userAnswers) : null;
  const fieldValue = (entry: unknown) => (entry && typeof entry === 'object' && 'value' in entry ? entry.value : entry);
  const confirmed = new Set<string>();
  for (const id of questionIds) {
    const key = normalizeQuestionIdKey(id);
    if (pending.has(key) || consentChanges.has(key)) continue;
    const saved = savedRows && Object.hasOwn(savedRows.answers || {}, id) ? savedRows : engine.state.editBaseline;
    if (
      Object.hasOwn(saved?.answers || {}, id) &&
      (['answers', 'additionalComments', 'importance', 'conviction'] as const).every((field) =>
        engine.valuesEqual(
          fieldValue(saved?.[field]?.[id]),
          fieldValue(current?.[field]?.[id]),
          id,
          field === 'answers' ? 'answer' : 'additional',
        ),
      )
    )
      confirmed.add(key);
  }
  // An own-answer read can stand in for a lost receipt, even for only part of
  // a batch. Finish the separate text operation for those exact saved rows.
  const attempts = engine._submitOperationPayloads;
  if (attempts?.size && confirmed.size) {
    const rows = readPlainRecord(engine.state.userAnswers).responses;
    const uploaded = (Array.isArray(rows) ? rows : []).filter((item: unknown) => {
      const row = readPlainRecord(item);
      const record = readPlainRecord(row.interviewProvenance);
      const key = normalizeQuestionIdKey(row.questionID || row.questionId);
      if (!confirmed.has(key) || row._consentOwnRead !== true || !attempts.has(key)) return false;
      const previous = attempts.get(key)?.payload?.interviewProvenance;
      attempts.delete(key);
      return (
        !record.draftTextConsent ||
        (previous?.draftTextConsent === true && previous.appliedAt && previous.appliedAt === record.appliedAt)
      );
    });
    if (uploaded.length) {
      const { sessionConfig, account } = engine.props;
      const plan = planDraftTextSync({
        sessionConfig,
        uploaded,
        drafts: readPlainRecord(current?.interviewProvenance),
        earlier: engine.state.editBaseline?.interviewProvenance || {},
      });
      if (plan.put.length || plan.remove.length)
        void syncDraftText(plan, {
          sessionConfig,
          sessionSlug: resolveEffectiveSlug(engine.props),
          account: String(account).toLowerCase(),
          prompt: false,
        }).catch((error: unknown) => surveyLog.warn('[SurveyQuestions] AI draft text update failed:', error));
    }
  }
  return questionIds.every((id) => confirmed.has(normalizeQuestionIdKey(id)));
};

const handlePileSubmitWithOwnAnswers = async (
  engine: PileViewModeEngine,
  overrideChangedQids: Set<string> | null = null,
  invitation?: string,
) => {
  const baseToken = buildSessionInterviewSubmitContextToken(engine.props);
  if (engine._pileOwnAnswersSubmitController) {
    if (!engine.getSessionInterviewResponseReadinessToken(baseToken))
      return { status: 'pending' as const, message: tr('Your saved answers are already being loaded.') };
    // Complete readiness makes an older own read redundant, even if its
    // transport never settles. Abort before taking the normal submit path.
    engine._pileOwnAnswersSubmitController.abort();
    engine._pileOwnAnswersSubmitController = null;
    if (engine.state.pileSubmitTempText === loadingSavedAnswersText()) engine.setState({ pileSubmitTempText: '' });
  }
  if (
    !engine.props.loginComplete ||
    engine.state.isSubmitting ||
    engine.getSubmitCount() === 0 ||
    engine.getSessionInterviewResponseReadinessToken(baseToken)
  ) {
    return invitation
      ? engine.handlePileSubmitClick(overrideChangedQids, invitation)
      : engine.handlePileSubmitClick(overrideChangedQids);
  }
  const controller = new AbortController();
  engine._pileOwnAnswersSubmitController = controller;
  engine.setState({ pileSubmitTempText: loadingSavedAnswersText(), submissionError: null });
  try {
    const outcome = await readOwnAnswersBeforeUpload(
      engine,
      // Navigation can initialize another card while the read is in flight.
      () =>
        overrideChangedQids
          ? Array.from(overrideChangedQids)
          : collectSubmitQuestionIds(engine.state.pileQuestions, engine.state.surveysResponseState?.[0]),
      controller.signal,
    );
    if (outcome.status === 'stale') return outcome;
    if (outcome.status !== 'ready') {
      engine.setState({ pileSubmitTempText: '', submissionError: outcome.message });
      // The saved answers are read before the upload; a login file that is due again stops this Submit there.
      // It is asked for as the upload asks, and the Submit starts again once it is back.
      if (isLoginFileDueError(outcome)) {
        // Released here, as the `finally` below would, so that the Submit can start again.
        if (engine._pileOwnAnswersSubmitController === controller) engine._pileOwnAnswersSubmitController = null;
        if ((await askForLoginFile()) && engine._isMounted) {
          engine.setState({ submissionError: null });
          return handlePileSubmitWithOwnAnswers(engine, overrideChangedQids, invitation);
        }
      }
      return outcome;
    }
    engine.setState({ pileSubmitTempText: '' });
    // The read itself can confirm a previous upload whose acknowledgement was lost.
    if (overrideChangedQids && confirmSavedInterviewSelection(engine, [...overrideChangedQids])) {
      return { status: 'already-saved' as const };
    }
    return await (invitation
      ? engine.encryptAndUpload(overrideChangedQids, false, invitation)
      : engine.encryptAndUpload(overrideChangedQids));
  } finally {
    if (engine._pileOwnAnswersSubmitController === controller) engine._pileOwnAnswersSubmitController = null;
    // A context reset may have cleared this controller; a later request still
    // owns its loading label and must not be cleared by this stale completion.
    if (
      !engine._pileOwnAnswersSubmitController &&
      engine._isMounted &&
      engine.state.pileSubmitTempText === loadingSavedAnswersText()
    )
      engine.setState({ pileSubmitTempText: '' });
  }
};

const submitPile = async (engine: PileViewModeEngine, invitation?: string) => {
  requestSubmitAfterLogin(engine);
  const context = buildSessionInterviewSubmitContextToken(engine.props);
  const result = await handlePileSubmitWithOwnAnswers(
    engine,
    null,
    typeof invitation === 'string' ? invitation : undefined,
  );
  if (
    engine._isMounted &&
    result?.status === 'submitted' &&
    context === buildSessionInterviewSubmitContextToken(engine.props)
  ) {
    engine.setState({ interviewPendingNoticeContext: '' });
  }
  return result;
};

export const submitSessionInterviewResponses = async (
  engine: PileViewModeEngine,
  questionIds: string[] = [],
  invitation?: string,
) => {
  if (confirmSavedInterviewSelection(engine, questionIds)) return { status: 'already-saved' as const };
  // Use the same complete own-answer baseline as manual Submit while the
  // public listing is pending or capped; never bypass the saved-answer read.
  const submitContext = buildSessionInterviewSubmitContextToken(engine.props);
  const result = await handlePileSubmitWithOwnAnswers(
    engine,
    new Set(questionIds.map(normalizeQuestionIdKey).filter(Boolean)),
    invitation,
  );
  // An interview answer held back from the upload is reported, so its draft can be removed.
  const heldBack = new Set<string>(Array.isArray(engine._heldBackSubmitQids) ? engine._heldBackSubmitQids : []);
  if (
    result &&
    typeof result === 'object' &&
    result.status === 'submitted' &&
    questionIds.some((id) => heldBack.has(normalizeQuestionIdKey(id)))
  ) {
    return {
      status: 'failed' as const,
      message: String(engine._heldBackSubmitMessage || tr('Some answers were not submitted.')),
    };
  }
  if (
    engine._isMounted &&
    result &&
    typeof result === 'object' &&
    result.status === 'submitted' &&
    submitContext === buildSessionInterviewSubmitContextToken(engine.props)
  ) {
    engine.setState({ interviewPendingNoticeContext: engine.getSubmitCount() > 0 ? submitContext : '' });
  }
  if (result && typeof result === 'object' && 'status' in result) return result;
  if (!engine.props.loginComplete) return { status: 'login-required' as const };
  return { status: 'failed' as const, message: tr('Submission did not complete.') };
};

const getPileFilterQuestionResponses = (engine: PileViewModeEngine) => {
  const slug = resolveEffectiveSlug(engine.props);
  const pileFilterContext = resolvePileFilterContext(engine.props, slug);
  const effectiveSlug = pileFilterContext.sessionSlug || slug;
  const networkID = pileFilterContext.networkIdStr;
  const scopeSlugs = [effectiveSlug, ...getExtraQuestionReadSlugs(engine.props, effectiveSlug)];

  if (!networkID) return {};

  try {
    return readPileScopedQuestionResponses({
      scopeSlugs,
      networkIdStr: networkID,
      readQuestionsCache: readQuestionsCacheRef,
      mergeQuestionResponses,
    });
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
    return {};
  }
};

const toggleFilterModal = (engine: PileViewModeEngine) => {
  return engine.setState((prev: PileState) => ({ filterModalOpen: !prev.filterModalOpen }));
};

const handlePileFilterActivityChange = (engine: PileViewModeEngine, isActive: unknown) => {
  if (!!engine.state.isFilterActive === !!isActive) return;
  engine.setState(buildPileFilterActivePatch(isActive));
};

const handleFilter = (engine: PileViewModeEngine, filteredQsOrCombined: unknown, newFilterState: unknown) => {
  let filteredArray = [];
  if (Array.isArray(filteredQsOrCombined)) {
    filteredArray = filteredQsOrCombined;
  } else if (filteredQsOrCombined && Array.isArray(readPileField(filteredQsOrCombined, 'filteredQuestions'))) {
    filteredArray = readPileField(filteredQsOrCombined, 'filteredQuestions') as unknown[];
  } else {
    filteredArray = engine.state.allQuestionsForFilter;
  }

  // Remove blocked (per-group)
  const slug = resolveEffectiveSlug(engine.props);
  const pileFilterContext = resolvePileFilterContext(engine.props, slug);
  const effectiveSlug = pileFilterContext.sessionSlug || slug;
  const scopeSlugs = [effectiveSlug, ...getExtraQuestionReadSlugs(engine.props, effectiveSlug)];
  const BLOCKED_QUESTION_IDS_SET = new Set<string>();
  scopeSlugs.forEach((scopeSlug) => {
    getBlockedQuestionIdsSet(scopeSlug).forEach((questionId) => {
      BLOCKED_QUESTION_IDS_SET.add(String(questionId || '').toLowerCase());
    });
  });
  filteredArray = (filteredArray || []).filter(
    (q: unknown) =>
      q && readPileField(q, 'id') && !BLOCKED_QUESTION_IDS_SET.has(String(readPileField(q, 'id')).toLowerCase()),
  );

  // Re-apply grouping/sorting for the filtered set
  const networkID = pileFilterContext.networkIdStr;

  let allResponses: PileQuestionResponsesMap = {};
  let responseCounts: Record<string, number> = {};
  const scopeSignature = scopeSlugs.map((value) => normalizeSessionSlugValue(value)).join(',');
  const responseCountsCacheKey = `${scopeSignature}|${networkID}|${Number(engine.props.questionResponsesNonce || 0)}`;
  try {
    if (networkID) {
      allResponses = readPileScopedQuestionResponses({
        scopeSlugs,
        networkIdStr: networkID,
        readQuestionsCache: readQuestionsCacheRef,
        mergeQuestionResponses,
      });
      const responseCountsPlan = buildPileResponseCountsCachePlan({
        cacheKey: responseCountsCacheKey,
        previousCacheKey: engine._responseCountsCacheKey,
        previousCacheValue: engine._responseCountsCacheValue,
        questionResponses: allResponses,
      });
      responseCounts = responseCountsPlan.responseCounts;
      engine._responseCountsCacheKey = responseCountsPlan.nextCacheKey;
      engine._responseCountsCacheValue = responseCountsPlan.nextCacheValue;
    }
  } catch (e) {
    surveyLog.warn('SurveyTool: fallback', e);
  }

  const hlSet = new Set<string>();
  scopeSlugs.forEach((scopeSlug) => {
    getHighlightedQuestionIdsSet(scopeSlug).forEach((questionId) => {
      hlSet.add(String(questionId || '').toLowerCase());
    });
  });
  const acctLower = (engine.props.account || '').toLowerCase();
  const { visibleQuestions: sortedFilteredVisible, hasHiddenGatedQuestions: nextHiddenGated } =
    buildPileQuestionPipelineState({
      questions: filteredArray,
      questionResponses: allResponses,
      responseCounts,
      highlightedQuestionIds: hlSet,
      account: acctLower,
    });
  const nextFilterState = normalizeSurveyToolFilterState(newFilterState || engine.state.filterState);
  const filterResultPlan = buildPileFilterResultPlan({
    currentVisibleSignature: engine.syncCurrentPileQuestionsSignature(engine.state.pileQuestions || []),
    currentPileQuestions: engine.state.pileQuestions,
    currentActivePileIndex: engine.state.activePileIndex,
    nextVisibleQuestions: sortedFilteredVisible,
    currentFilterState: engine.state.filterState,
    nextFilterState,
    nextHiddenGated,
    currentHiddenGated: !!engine.state.hasHiddenGatedQuestions,
    buildQuestionListSignature: engine.buildQuestionListSignature,
    serializeFilterState: serializeSurveyToolFilterState,
  });

  if (filterResultPlan.shouldSkipStateUpdate) {
    bumpSurveyPerfCounter('noopSkipCount');
    return;
  }

  if (filterResultPlan.shouldIncrementPileQuestionsGeneration) {
    engine._pileQuestionsGeneration += 1;
  }
  engine.setState(filterResultPlan.nextState, () => {
    if (typeof engine.props.onFilterChange === 'function') {
      try {
        engine.props.onFilterChange(engine.state.filterState);
      } catch (e) {
        surveyLog.warn('SurveyTool: callback', e);
      }
    }
    // Ensure state is initialized and hydrated for the new set of filtered questions.
    // This keeps edit baselines and prefilled answers aligned with the active pile window.
    engine.runPileQuestionSetHydration({
      initializeResponses: true,
      forceOverwriteDraft: true,
      resetAutoDecryptLedger: true,
      autoDecryptReason: 'pile-filter-reset',
      autoDecryptResetReason: 'pile-filter-reset',
    });
  });
};

// The page lifts the title over the card while Submit, or the green "Submitted" after it, is in the band between
// them. Once "Submitted" hides, the band holds nothing, so the title comes back down; the card does not move.
const getIsPileSubmitRailVisible = (engine: PileViewModeEngine) => {
  const pendingStats = engine.getPendingStatsSnapshot?.() || { total: 0 };
  return !!(engine.state.isSubmitting || Number(pendingStats.total || 0) > 0 || engine._pileSubmittedCheckShown);
};

const handlePileSubmittedCheckShown = (engine: PileViewModeEngine, shown: boolean) => {
  engine._pileSubmittedCheckShown = shown;
  engine.notifyPileSubmitRailVisibility();
};

const notifyPileSubmitRailVisibility = (engine: PileViewModeEngine) => {
  const nextVisible = engine.getIsPileSubmitRailVisible();
  if (engine._lastNotifiedPileSubmitRailVisible === nextVisible) return;
  engine._lastNotifiedPileSubmitRailVisible = nextVisible;
  try {
    if (typeof engine.props.onPileSubmitRailVisibilityChange === 'function') {
      engine.props.onPileSubmitRailVisibilityChange(nextVisible);
    }
  } catch (e) {
    surveyLog.warn('SurveyTool: callback', e);
  }
};

const renderPileResponseInput = (
  engine: PileViewModeEngine,
  {
    question,
    answer,
    glowAnswer,
    maskedAnswer,
    allowDecryptAnswer,
    decryptTooltip,
    isAnswerDecrypting,
    onAnswerChange,
    answerResetValue,
    inputNamePrefix = 'q',
    enableAiRewrite = true,
  }: PileResponseInput,
) => {
  const updateAnswer =
    onAnswerChange ||
    ((value) => {
      const questionId = normalizeQuestionIdKey(question.id);
      // A label forwards click detail=0; retain the physical press count so a
      // double-click/tap cannot answer the card the first press just revealed.
      const repeatedPress = engine._pileAnswerClickCount > 1;
      engine._pileAnswerClickCount = 0;
      // The second press of a double tap lands on the card it moved to, or on this card while it waits to move on.
      // There it would clear or repeat the choice; a quick press on another option is a new choice and counts.
      const picksAnother =
        pileAnswerIsGiven(value) && JSON.stringify(value) !== JSON.stringify(engine._pileChoicePendingValue);
      // On a single-choice list, which stays put, the second press would untick the choice the first one made.
      const unticksSingleChoice =
        !pileAnswerIsGiven(value) &&
        normalizePileQuestionInputType(question) === 'multichoice' &&
        pileSelectionLimit(question) === 1;
      if (
        repeatedPress &&
        (engine._pileAdvancedIntoQuestionId === questionId ||
          (engine._pileChoicePendingQuestionId === questionId && !picksAnother) ||
          unticksSingleChoice)
      )
        return;
      // A new choice replaces any move a single choice was waiting to make.
      clearTimeout(engine._pileChoiceAdvanceTimer);
      engine._pileChoicePendingQuestionId = null;
      // An accepted interaction starts a new gesture on this card. Retaining the
      // transition marker would reject later quadratic steps in that gesture.
      engine._pileAdvancedIntoQuestionId = null;
      const inputType = normalizePileQuestionInputType(question);
      // Only agree/unsure/disagree moves on by itself; a single-choice list stays, ticked, until Next.
      const canAdvance = CHOICE_ADVANCE_DELAY_MS !== null && inputType === 'binary';
      const arrowSelection = engine._pileAnswerArrowKeyDown === true;
      const chosenAt = Date.now();
      // A tap that ended a scroll of the card picks, but never moves on; nor does a choice the person scrolled away from.
      const endedScroll = chosenAt - Number(engine._pileLastScrollAt || 0) < SCROLL_TAP_GUARD_MS;
      // Moves on only while this card is still showing one committed answer and nothing is being written on it.
      const advance = () => {
        engine._pileChoicePendingQuestionId = null;
        if (!engine._isMounted || engine.state.showComments?.[question.id]) return;
        if (Number(engine._pileLastScrollAt || 0) > chosenAt) return;
        if (!resolvePileAutoAdvanceEnabled(engine.getEffectivePileSessionConfig())) return;
        // Inspect the committed answer: clicking a selected binary option clears it.
        // Only direct card edits reach this callback; interview drafts and hydration do not.
        const savedValue = readPlainRecord(engine.state.surveysResponseState?.[0]?.answers?.[questionId]).value;
        if (typeof savedValue !== 'string' || !['Agree', 'Unsure', 'Disagree'].includes(savedValue)) return;
        const place = resolvePileActivePlace(engine.state, engine.props);
        if (place.questionId !== questionId || place.index >= place.last) return;
        engine._pileAdvancedIntoQuestionId = normalizeQuestionIdKey(place.questions[place.index + 1]?.id);
        engine.handleNext(true);
      };
      engine.handleAnswerPile(question.id, value, {
        afterUpdate: () => {
          // Free text waits until the person leaves the field, so Next does not flash while they type. A choice made
          // with the arrow keys, or by a tap that ended a scroll, stays on its card too.
          const staysOnCard = !pileCardMovesOnByItself(engine, question) || arrowSelection || endedScroll;
          if (staysOnCard && !isPileTextFieldFocused(engine)) startPileNextNudge(engine, questionId);
          // Radio arrows select within the group. An open comment editor may still
          // be receiving dictation, so leave both on this card until explicit Next.
          if (!canAdvance || arrowSelection || endedScroll) return;
          // The choice stays ticked on the card for a moment, so it reads as kept before the card moves on.
          engine._pileChoicePendingQuestionId = questionId;
          engine._pileChoicePendingValue = value;
          engine._pileChoiceAdvanceTimer = setTimeout(advance, CHOICE_ADVANCE_DELAY_MS ?? 0);
        },
      });
    });
  if (maskedAnswer) {
    return engine.renderQuestionFieldDecryptControl({
      questionId: question.id,
      fieldKey: 'answer',
      allowDecrypt: allowDecryptAnswer,
      decryptTooltip,
      actionLabel: tr('Decrypt Answer'),
      busy: isAnswerDecrypting,
      showBusySpinnerWhenAutoDecryptEnabled: true,
      wrapperStyle: { marginBottom: 8 },
    });
  }

  switch (normalizePileQuestionInputType(question)) {
    case 'binary':
      return (
        <BinaryChoiceInput
          questionId={question.id}
          value={answer.value}
          inputNamePrefix={inputNamePrefix}
          onChange={updateAnswer}
          disabled={engine.state.isSubmitting}
        />
      );

    case 'quadratic': {
      // Draft editors undo to their own draft; the pile undoes to the saved answer.
      const resetValue = onAnswerChange
        ? answerResetValue
        : resolveRevertPendingAnswerValue(question.id, {
            editBaseline: engine.state.editBaseline,
            isLoggedIn: Boolean(engine.props.loginComplete && engine.props.account),
            userAnswers: engine.state.userAnswers,
            buildSliceFromUserAnswers: (answers) => engine.buildSliceFromUserAnswers(answers),
            buildSliceFromLocalCache: () => engine.buildSliceFromLocalCache(),
          });
      const canUndo = resetValue !== undefined;

      return (
        <QuadraticAllocationInput
          questionId={question.id}
          options={engine.getQuestionOptionsForInput(question)}
          voiceCredits={question.voiceCredits}
          value={answer.value}
          disabled={engine.state.isSubmitting}
          onChange={updateAnswer}
          onReset={canUndo ? () => updateAnswer(resetValue) : undefined}
          canReset={canUndo ? JSON.stringify(answer.value ?? '') !== JSON.stringify(resetValue ?? '') : undefined}
        />
      );
    }
    case 'multichoice': {
      const options = engine.getQuestionOptionsForInput(question);
      const selectedValues = normalizeMultichoiceValue(answer.value);
      return (
        <MultichoiceQuestionInput
          questionId={question.id}
          options={options}
          selectedValues={selectedValues}
          maxSelections={pileSelectionLimit(question)}
          disabled={engine.state.isSubmitting}
          onChange={updateAnswer}
          kindInPrompt
        />
      );
    }

    case 'rating': {
      const ratingScale = normalizeRatingScale(question);
      const ratingValue = getNormalizedUiRatingValue(answer.value, ratingScale.min, ratingScale.max);
      const unanswered = answer.value == null || answer.value === '';
      let changedDuringInteraction = false;
      return (
        <div>
          <div className={styles.ratingEndpoints}>
            {ratingScale.minLabel === String(ratingScale.min)
              ? ratingScale.min
              : ratingScale.min + ' ' + ratingScale.minLabel}
            {' — '}
            {ratingScale.maxLabel === String(ratingScale.max)
              ? ratingScale.max
              : ratingScale.max + ' ' + ratingScale.maxLabel}
          </div>
          <div className={styles.ratingContainer}>
            <CESlider
              min={ratingScale.min}
              max={ratingScale.max}
              step={ratingScale.step}
              value={ratingValue}
              onChange={(val: number, event: Event) => {
                changedDuringInteraction = true;
                if (onAnswerChange) onAnswerChange(val);
                else engine.handleAnswerPile(question.id, val, buildSliderPersistOptions(event));
              }}
              onChangeComplete={(val: number) => {
                if (unanswered && !changedDuringInteraction) {
                  if (onAnswerChange) onAnswerChange(val);
                  else engine.handleAnswerPile(question.id, val);
                }
                if (!onAnswerChange) startPileNextNudge(engine, normalizeQuestionIdKey(question.id));
                engine.flushDraftPersistAfterSliderChange();
              }}
              disabled={engine.state.isSubmitting}
              className={styles.ratingSlider}
            />
            <span className={styles.ratingValueDisplay}>
              <span aria-label={tr('Current rating')}>{unanswered ? '–' : ratingValue}</span>
            </span>
          </div>
        </div>
      );
    }

    case 'freeform':
    default:
      return (
        <SurveyAudioFieldInput
          {...engine.getAudioInputWorkerProps()}
          placeholder={tr('Your response...')}
          value={answer.value || ''}
          updateFunction={updateAnswer}
          toggleEncryption={(newState) => engine.toggleAnswerEncryption(0, question.id, newState)}
          disabled={engine.state.isSubmitting}
          forceGlow={glowAnswer}
          disableEncryption={true}
          enableDownloads={false}
          enableAiRewrite={enableAiRewrite}
        />
      );
  }
};

const renderPileSliderSection = (
  engine: PileViewModeEngine,
  {
    questionId,
    showSlider,
    convictionValue,
    importanceValue,
    activeSliderValue,
    sliderMode,
    hasConvictionImportanceValue,
  }: PileSliderInput,
) => {
  return (
    <SurveyQuestionsFullQuestionSliderSection
      activeSliderValue={activeSliderValue}
      collapsedSliderMode={sliderMode}
      convictionValue={convictionValue}
      hasConvictionImportanceValue={hasConvictionImportanceValue}
      importanceToggleEnabled={ENABLE_IMPORTANCE_SLIDER_TOGGLE}
      importanceValue={importanceValue}
      isSubmitting={engine.state.isSubmitting}
      onChange={(value: unknown, event: unknown) =>
        engine.handleConvictionImportanceChange(
          0,
          questionId,
          sliderMode,
          value,
          buildSliderPersistOptions(hasPileFields(event) ? event : undefined),
        )
      }
      onChangeComplete={engine.flushDraftPersistAfterSliderChange}
      onClear={() => {
        engine.clearConvictionImportance(0, questionId);
        engine.setState((prev: { showConviction?: Record<string, boolean> }) => ({
          showConviction: { ...prev.showConviction, [questionId]: false },
        }));
      }}
      onSelectMode={(nextMode) => {
        if (ENABLE_IMPORTANCE_SLIDER_TOGGLE) {
          engine.openConvictionSlider(questionId, nextMode);
          return;
        }
        engine.toggleConviction(questionId);
      }}
      questionId={questionId}
      sliderMode={sliderMode}
      sliderOpen={showSlider}
      sliderToggleExpandedByQuestion={engine.state.sliderToggleExpandedByQuestion}
    />
  );
};

const renderPileAdditionalInput = (
  engine: PileViewModeEngine,
  { questionId, additional, glowAdditional, onChange, enableAiRewrite = true }: PileAdditionalInput,
) => {
  return (
    <SurveyAudioFieldInput
      {...engine.getAudioInputWorkerProps()}
      placeholder={tr('Additional comments...')}
      value={additional.value || ''}
      updateFunction={onChange || ((val: unknown) => engine.handleAdditionalPile(questionId, val))}
      toggleEncryption={(newState) => engine.toggleAdditionalCommentsEncryption(0, questionId, newState)}
      dataTestId={E2E_TESTIDS.SURVEY_ADDITIONAL_INPUT}
      dataCeQuestionId={String(questionId || '')
        .trim()
        .toLowerCase()}
      disabled={engine.state.isSubmitting}
      forceGlow={glowAdditional}
      encrypted={additional.encrypted || false}
      disableEncryption={true}
      enableDownloads={false}
      enableAiRewrite={enableAiRewrite}
    />
  );
};

const renderPileAdditionalEditorRow = (
  engine: PileViewModeEngine,
  { questionId, additional, glowAdditional }: PileAdditionalInput,
) => {
  return renderPileAdditionalEditorRowView({
    input: engine.renderPileAdditionalInput({
      questionId,
      additional,
      glowAdditional,
    }),
    lockControl: engine.renderQuestionAdditionalLockControl({
      surveyIndex: 0,
      questionId,
      additional,
      glowAdditional,
      visualContext: 'pile',
    }),
  });
};

const renderPileCommentsSection = (
  engine: PileViewModeEngine,
  {
    questionId,
    showComments,
    additional,
    glowAdditional,
    maskedAdditional,
    allowDecryptAdditional,
    decryptTooltip,
    isAdditionalDecrypting,
  }: PileCommentsInput,
) => {
  return renderPileCommentsSectionView({
    showComments,
    maskedAdditional,
    decryptAdditionalControl: engine.renderQuestionFieldDecryptControl({
      questionId,
      fieldKey: 'additional',
      allowDecrypt: allowDecryptAdditional,
      decryptTooltip,
      actionLabel: tr('Decrypt Comments'),
      busy: isAdditionalDecrypting,
      showBusySpinnerWhenAutoDecryptEnabled: true,
    }),
    additionalEditorRow: engine.renderPileAdditionalEditorRow({
      questionId,
      additional,
      glowAdditional,
    }),
  });
};

const renderPileQuestionIcons = (
  engine: PileViewModeEngine,
  { questionId, answer, glowAnswer, maskedAnswer, hasAdditionalContent }: PileIconsInput,
) => {
  return renderPileQuestionIconsView({
    questionId,
    hasAdditionalContent,
    onToggleComments: () => engine.toggleComments(questionId),
    answerLockControl: engine.renderQuestionAnswerLockControl({
      surveyIndex: 0,
      questionId,
      answer,
      glowAnswer,
      ...engine.getAnswerLockDisplayState({
        field: answer,
        masked: maskedAnswer,
      }),
      visualContext: 'pile',
    }),
  });
};

const renderPileFooterSection = (
  engine: PileViewModeEngine,
  {
    question,
    answer,
    glowAnswer,
    maskedAnswer,
    hasAdditionalContent,
    showSlider,
    convictionValue,
    importanceValue,
    activeSliderValue,
    sliderMode,
    hasConvictionImportanceValue,
    showComments,
    additional,
    glowAdditional,
    maskedAdditional,
    allowDecryptAdditional,
    decryptTooltip,
    isAdditionalDecrypting,
  }: PileFooterInput,
) => {
  return renderPileFooterSectionView({
    sliderSection: engine.renderPileSliderSection({
      questionId: question.id,
      showSlider,
      convictionValue,
      importanceValue,
      activeSliderValue,
      sliderMode,
      hasConvictionImportanceValue,
    }),
    questionIcons: engine.renderPileQuestionIcons({
      questionId: question.id,
      answer,
      glowAnswer,
      maskedAnswer,
      hasAdditionalContent,
    }),
    commentsSection: engine.renderPileCommentsSection({
      questionId: question.id,
      showComments,
      additional,
      glowAdditional,
      maskedAdditional,
      allowDecryptAdditional,
      decryptTooltip,
      isAdditionalDecrypting,
    }),
  });
};

const renderPileCardShell = (
  engine: PileViewModeEngine,
  {
    question,
    questionComponent,
    questionContainerClass,
    footerSection,
  }: {
    question: PileQuestion;
    questionComponent: React.ReactNode;
    questionContainerClass: string;
    footerSection?: React.ReactNode;
  },
) => {
  return renderPileCardShellView({
    promptHeader: engine.renderPromptWithManualDecrypt(question, pileChoiceKind(question)),
    questionType: question.type,
    questionComponent,
    questionContainerClass,
    footerSection,
  });
};

const renderPileGatedPromptCard = (engine: PileViewModeEngine, { question }: { question: PileQuestion }) => {
  return renderPileGatedPromptCardView({
    promptHeader: engine.renderPromptWithManualDecrypt(question),
    gatedPromptNotice: engine.renderGatedPromptNotice({
      question,
      tooltipIdSuffix: 'pile',
    }),
  });
};

const renderActiveQuestion = (engine: PileViewModeEngine, question: PileQuestion) => {
  const { surveysResponseState, showComments, showConviction } = engine.state;
  const slice = surveysResponseState[0] || {
    answers: {},
    additionalComments: {},
    importance: {},
    conviction: {},
  };
  const {
    answer,
    additional,
    convictionValue,
    importanceValue,
    hasConvictionImportanceValue,
    sliderMode,
    activeSliderValue,
    hasAdditionalContent,
    glowAnswer,
    glowAdditional,
    decryptTooltip,
    maskedAnswer,
    maskedAdditional,
    allowDecryptAnswer,
    allowDecryptAdditional,
    isAnswerDecrypting,
    isAdditionalDecrypting,
    answerTooLongMessage,
  } = engine.getQuestionRenderDisplayState({
    questionId: question.id,
    responseSlice: slice,
  });

  const responseInput = engine.renderPileResponseInput({
    question,
    answer,
    glowAnswer,
    maskedAnswer,
    allowDecryptAnswer,
    decryptTooltip,
    isAnswerDecrypting,
  });
  const questionComponent = answerTooLongMessage ? (
    <>
      {responseInput}
      <AnswerTooLongNotice message={answerTooLongMessage} />
    </>
  ) : (
    responseInput
  );

  const questionContainerClass = styles[`${question.type}QuestionContainer`] || '';
  const promptMasked = engine.isQuestionPromptMasked(question);

  return renderPileActiveQuestionCard({
    question,
    promptMasked,
    renderQuestionMaskedPromptCard: engine.renderQuestionMaskedPromptCard,
    promptHeader: engine.renderPromptWithManualDecrypt(question, pileChoiceKind(question)),
    questionComponent,
    questionContainerClass,
    footerSection: engine.renderPileFooterSection({
      question,
      answer,
      glowAnswer,
      maskedAnswer,
      hasAdditionalContent,
      showSlider: !!showConviction[question.id],
      convictionValue,
      importanceValue,
      activeSliderValue,
      sliderMode,
      hasConvictionImportanceValue,
      showComments: !!showComments[question.id],
      additional,
      glowAdditional,
      maskedAdditional,
      allowDecryptAdditional,
      decryptTooltip,
      isAdditionalDecrypting,
    }),
  });
};

const renderPileViewMode = (engine: PileViewModeEngine) => {
  bumpSurveyPerfCounter('renderCount');
  const {
    pileQuestions: statePileQuestions,
    activePileIndex,
    loading,
    showCreate,
    filterModalOpen,
    showLongLoading,
    navCounterVisible,
    showListeningPanel,
    showVoiceModeModal,
    sessionVoiceMode,
    interviewPrefillPacket,
    interviewPrefillError,
    interviewPrefillNotice,
  } = engine.state;
  // The voice modal and its large chunk load on first open, then stay mounted so closing animates. Unsent
  // recording audio kept on this device mounts it closed, so its notice shows after a reload too.
  const voiceModeModalMounted = (engine._voiceModeModalMounted ||=
    !!showVoiceModeModal || !!engine.state.keptRecordingAudio);
  const fallbackQuestionPool: EarlyVisiblePileQuestion[] =
    Array.isArray(engine.state.questionPool) && engine.state.questionPool.length > 0
      ? (engine.state.questionPool as EarlyVisiblePileQuestion[])
      : Array.isArray(engine.props.questionPool)
        ? (engine.props.questionPool as EarlyVisiblePileQuestion[])
        : [];

  const hiddenMaskSource =
    Array.isArray(engine.state.allQuestionsForFilter) && engine.state.allQuestionsForFilter.length > 0
      ? engine.state.allQuestionsForFilter
      : fallbackQuestionPool;
  const { hiddenMaskedQuestionIds } = engine.getMemoizedMaskedQuestionVisibility(hiddenMaskSource, false);
  const activeSessionSlug = getActiveSessionSlugFromProps(engine.props);
  const slug = resolveEffectiveSlug(engine.props);
  const firstBoot = !hasCacheHydratedFlag(engine.props);
  const recentRateLimit = engine.isRecentRateLimit();
  const hasError = !!engine.props.cacheInitializationError;
  const progressSlug = normalizeQuestionProgressSlug(slug);
  const questionScanProgress =
    engine.props.questionScanProgress &&
    doesQuestionProgressMatchSlug(engine.props.questionScanProgress.slug, progressSlug)
      ? engine.props.questionScanProgress
      : null;
  const scanProgressDisplay = buildQuestionScanProgressDisplay(questionScanProgress);
  const pileScanDisplay = engine.getPileLoadingScanDisplay(questionScanProgress, scanProgressDisplay);
  const scanTotalBlocks = scanProgressDisplay.totalBlocks;
  const scanPercent = pileScanDisplay.percentComplete;
  const isFilterActive = !!engine.state.isFilterActive || isSurveyToolFilterStateActive(engine.state.filterState);
  const pileQuestions = resolveEarlyVisiblePileQuestions({
    pileQuestions: Array.isArray(statePileQuestions) ? (statePileQuestions as EarlyVisiblePileQuestion[]) : [],
    questionPool: fallbackQuestionPool,
    isFilterActive,
  });
  const effectiveActivePileIndex = Math.min(
    Math.max(0, Number(activePileIndex || 0)),
    Math.max(pileQuestions.length - 1, 0),
  );
  const hasFilterBaseQuestions =
    (Array.isArray(engine.state.allQuestionsForFilter) && engine.state.allQuestionsForFilter.length > 0) ||
    fallbackQuestionPool.length > 0;
  const hasSessionQuestionGate = engine.hasRestrictedSessionQuestionGate(engine.props);
  const pileWorkspaceViewState = buildPileWorkspaceViewState({
    pileQuestions,
    activePileIndex: effectiveActivePileIndex,
    loading,
    hiddenMaskedQuestionIds,
    hasHiddenGatedQuestions: !!engine.state.hasHiddenGatedQuestions,
    firstBoot,
    cacheHasLoaded: engine.props.cacheHasLoaded,
    isQuestionCacheReady: !!engine.props.isQuestionCacheReady,
    recentRateLimit,
    scanRemainingBlocks: scanProgressDisplay.remainingBlocks,
    hydrateDiscovered: questionScanProgress?.discoveredQuestions,
    hydrateDone: questionScanProgress?.hydratedQuestions,
    pendingMetadataCount: questionScanProgress?.pendingMetadataCount,
    questionScanPhase: questionScanProgress?.phase,
    questionScanErrorMessage: questionScanProgress?.errorMessage,
    isHydratingPriorResponses: engine.state.isHydratingPriorResponses,
    isFilterActive,
    hasFilterBaseQuestions,
    hasSessionQuestionGate,
  });
  const {
    activePromptMasked,
    hydrateDiscovered,
    hydrateDone,
    isHydrating,
    hasTerminalScanError,
    scanErrorMessage,
    showGatedEmptyState,
    showFilteredEmptyState,
    priorResponsesHydrating,
    showMiniBackgroundSpinner,
  } = pileWorkspaceViewState;
  const lockedGateDetails = engine.getMemoizedLockedQuestionGateDetails(hiddenMaskedQuestionIds);
  const isStillLoading = pileWorkspaceViewState.isStillLoading;
  const accessNotice = questionAccessNotice(
    engine.getEffectivePileSessionConfig(engine.props),
    Boolean(engine.props.loginComplete && engine.props.account),
  );
  // The interview reads why its pool is empty in the same order as the pile's empty state.
  const interviewQuestionLoad =
    accessNotice === 'signIn'
      ? 'signIn'
      : hasTerminalScanError || hasError
        ? 'failed'
        : isStillLoading
          ? 'loading'
          : accessNotice === 'invite' && !pileQuestions.length && !hasFilterBaseQuestions && !showGatedEmptyState
            ? 'signIn'
            : undefined;

  /**
   * PILE MODE — Submit button label (central helper)
   */
  const _pileStats = engine.getPendingStatsSnapshot();
  const pileSubmitLabel = (engine.props.computeSubmitLabel || computeSubmitLabel)(engine, {
    pendingStats: _pileStats,
  });
  const {
    hasPendingPileChanges,
    shouldHidePileSubmitButton,
    finalSubmitText,
    pileSubmitResponderHref,
    pileTopRailVisible,
    showSubmitButton,
    showSuccessBadge,
    showClearPendingButton,
  } = buildPileSubmitRailViewState({
    pendingStats: _pileStats,
    isSubmitting: engine.state.isSubmitting,
    submittedSinceLastEdit: engine.state.submittedSinceLastEdit,
    submissionComplete: engine.state.submissionComplete,
    pileSubmitTempText: engine.state.pileSubmitTempText,
    pileSubmitLabel,
    account: engine.props.account,
    isAddress: utils.isAddress,
    sessionSlug: resolveEffectiveSlug(engine.props),
  });

  const { submitPile } = engine;
  // After Next on the last question: how many were answered, what is still unsent, and where to go from here.
  const endOfSetCard = isPileSetEndShown(engine.state, engine.props) ? (
    <PileEndOfSetCard
      answered={
        Object.values(
          readPlainRecord(
            buildSessionInterviewResponseSlice(
              engine,
              pileQuestions.map((question) => normalizeQuestionIdKey(question.id)),
            ).answers,
          ),
        ).filter((entry) => pileAnswerIsGiven(readPlainRecord(entry).value)).length
      }
      total={pileQuestions.length}
      unsent={Number(_pileStats.total || 0)}
      isSubmitting={!!engine.state.isSubmitting}
      submitCountText={engine.state.submitCountText}
      onSubmit={() =>
        void submitPile().then(() => {
          // The Submit button goes once nothing is unsent, so focus returns to the card rather than the page.
          const card = engine.pileContainer?.querySelector('[data-testid="ce-pile-end-of-set"]');
          if (card && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
        })
      }
      onSeeResults={() => openSessionResults(engine)}
      onTalkItThrough={
        isInterviewFeatureEnabled(engine.props?.sessionConfig) ? () => openSessionInterview(engine) : null
      }
      onJoinGroup={typeof engine.props.onViewSessionGroups === 'function' ? engine.props.onViewSessionGroups : null}
      answersHref={pileSubmitResponderHref}
    />
  ) : null;

  const gatedEmptyHasDetails = lockedGateDetails.length > 0;
  const gatedEmptyRequirementSentence = engine.getLockedGateRequirementSentence(lockedGateDetails);
  const inheritedSessionGateDetails = gatedEmptyHasDetails
    ? lockedGateDetails
    : engine.buildSessionQuestionGateDetails(1);
  const sessionGateDetails =
    inheritedSessionGateDetails.length > 0 ? inheritedSessionGateDetails : buildPileSessionGateDetails(engine, 1);
  const sessionGateRequirementSentence = engine.getLockedGateRequirementSentence(sessionGateDetails);
  const gatedEmptyPanel =
    hiddenMaskedQuestionIds.length > 0 ? (
      <div className={styles.gatedEmptyPanelShell}>
        {engine.renderLockedQuestionsPanel({
          hiddenMaskedQuestionIds,
          lockedGateDetails,
          title: tr("This session's questions are {gated}", { gated: t('gatedLower') }),
          subtitle: gatedEmptyHasDetails
            ? `${gatedEmptyRequirementSentence ? `${gatedEmptyRequirementSentence} ` : ''}${tr(
                'Connect an eligible {wallet} that satisfies the {gate} requirements below, then decrypt to view the questions.',
                { wallet: t('walletLower'), gate: t('gateLower') },
              )}`
            : tr('Connect an eligible {wallet} and decrypt to view the questions.', { wallet: t('walletLower') }),
          forceExpanded: false,
          surface: 'dark',
          showCaret: true,
        })}
      </div>
    ) : (
      <>
        <div className={styles.gatedEmptyHeadline}>
          {tr("This session's questions are {gated}.", { gated: t('gatedLower') })}
        </div>
        <div className={styles.gatedEmptyCopy}>
          {sessionGateRequirementSentence
            ? `${sessionGateRequirementSentence} ${tr('Connect an eligible {wallet} to decrypt.', { wallet: t('walletLower') })}`
            : tr('These questions are {gated} by a {sbt}. Connect an eligible {wallet} to decrypt.', {
                gated: t('gatedLower'),
                sbt: t('sbt'),
                wallet: t('walletLower'),
              })}
        </div>
      </>
    );

  return (
    <div
      className={styles.pileViewContainer}
      ref={(node) => {
        engine.pileContainer = node;
      }}
      onMouseDownCapture={(event) => {
        engine._pileAnswerClickCount = event.detail;
        engine._pileAnswerArrowKeyDown = false;
      }}
      onKeyDownCapture={(event) => {
        engine._pileAnswerClickCount = 0;
        engine._pileAnswerArrowKeyDown = event.key.startsWith('Arrow');
      }}
      onKeyUpCapture={() => {
        engine._pileAnswerArrowKeyDown = false;
      }}
    >
      <div className={showListeningPanel ? styles.pileListeningLayout : undefined}>
        <div className={styles.pileWrapper}>
          {renderPileInteractionSurface({
            submissionError: String(engine.state.submissionError || ''),
            draftPersistenceError: String(engine.state.draftPersistenceError || ''),
            savedAnswersNotice: buildSavedAnswersNotice(engine, pileQuestions.length > 0),
            showMiniBackgroundSpinner,
            priorResponsesHydrating,
            showLongLoading,
            loadingElapsedSec: engine.state.loadingElapsedSec,
            pileQuestions,
            activePileIndex: effectiveActivePileIndex,
            renderActiveQuestion: engine.renderActiveQuestion,
            hasTerminalScanError,
            scanErrorMessage,
            hasError,
            accessNotice,
            isStillLoading,
            hydrateDone,
            hydrateDiscovered,
            isHydrating,
            scanTotalBlocks,
            pileScanDisplay,
            scanPercent,
            showFilteredEmptyState,
            showGatedEmptyState,
            gatedEmptyPanel,
            isFilterActive,
            toggleFilterModal: engine.toggleFilterModal,
            showCreate,
            toggleCreate: engine.toggleCreate,
            toggleListeningPanel: engine.toggleListeningPanel,
            showVoiceModeControl: isInterviewFeatureEnabled(engine.props?.sessionConfig),
            voiceModeActive:
              showListeningPanel ||
              engine.state.interviewProgressContext === engine.buildSessionInterviewSubmitContextToken(engine.props),
            toggleVoiceModeModal: engine.toggleSessionVoiceModeModal,
            onViewAllClick: engine.props.onViewAllClick,
            handleViewAllFromPile: engine.handleViewAllFromPile,
            pileTopRailVisible,
            showSuccessBadge,
            showSubmitButton,
            handlePileSubmitClick: submitPile,
            hasPendingPileChanges,
            pendingAnswerCount:
              engine.state.interviewPendingNoticeContext === buildSessionInterviewSubmitContextToken(engine.props)
                ? Number(_pileStats.total || 0)
                : 0,
            shouldHidePileSubmitButton,
            isSubmitting: engine.state.isSubmitting,
            submitCountText: engine.state.submitCountText,
            activePromptMasked,
            finalSubmitText,
            showClearPendingButton,
            onSubmittedCheckShown: engine.handlePileSubmittedCheckShown,
            handleRevertPendingChanges: () => {
              engine.handleRevertPendingChanges();
              // Clear discards the answers the interview left unsaved, so their notice ends with them.
              engine.setState({ interviewPendingNoticeContext: '' });
            },
            navCounterVisible,
            // Not on the last question, where Next opens the end-of-set card.
            nextNudge:
              effectiveActivePileIndex < pileQuestions.length - 1 &&
              engine.state.pileNextNudgeQuestionId ===
                normalizeQuestionIdKey(pileQuestions[effectiveActivePileIndex]?.id),
            nextIsPrimary: pileAnswerIsGiven(
              readPlainRecord(
                engine.state.surveysResponseState?.[0]?.answers?.[
                  normalizeQuestionIdKey(pileQuestions[effectiveActivePileIndex]?.id)
                ],
              ).value,
            ),
            endOfSetCard,
            handlePrev: engine.handlePrev,
            handleNext: engine.handleNext,
          })}
        </div>
        {showListeningPanel && (
          <div className={styles.sessionListeningPanelAnchor} ref={engine.listeningPanelRef}>
            <React.Suspense fallback={<LazyFallback label={tr('Loading Listening Panel...')} minHeight="160px" />}>
              <LazySessionListeningPanel
                {...engine.props}
                {...engine.getAudioInputWorkerProps()}
                onClose={engine.closeListeningPanel}
              />
            </React.Suspense>
          </div>
        )}
      </div>

      {isInterviewFeatureEnabled(engine.props?.sessionConfig) && voiceModeModalMounted ? (
        <React.Suspense fallback={null}>
          {(() => {
            const submitContextToken = engine.buildSessionInterviewSubmitContextToken(engine.props);
            const responseReadinessContextToken = engine.getSessionInterviewResponseReadinessToken(submitContextToken);
            const interviewQuestions =
              Array.isArray(engine.state.allQuestionsForFilter) && engine.state.allQuestionsForFilter.length > 0
                ? engine.state.allQuestionsForFilter
                : fallbackQuestionPool;
            return (
              <LazySessionVoiceModeModal
                key={submitContextToken}
                onInterviewProgressChange={(inProgress: boolean) =>
                  noteInterviewProgress(engine, inProgress, submitContextToken)
                }
                questionCreatorProps={{ ...engine.props, ...engine.getAudioInputWorkerProps() }}
                {...engine.props}
                {...engine.getAudioInputWorkerProps()}
                isResponsesCacheReady={Boolean(responseReadinessContextToken)}
                questionLoad={interviewQuestionLoad}
                responseReadinessContextToken={responseReadinessContextToken}
                submitContextToken={submitContextToken}
                isOpen={!!showVoiceModeModal}
                mode={(sessionVoiceMode as SessionVoiceMode | null) || null}
                openCount={Number(engine.state.voiceModeOpenCount || 0)}
                onSelectMode={engine.selectSessionVoiceMode}
                onClose={engine.closeSessionVoiceModeModal}
                questionPool={interviewQuestions}
                existingResponseSlice={{
                  // Answers outside the pile's card window count too, so drafts never silently replace them.
                  ...buildSessionInterviewResponseSlice(
                    engine,
                    interviewQuestions.map((question: { id?: unknown }) => normalizeQuestionIdKey(question?.id)),
                  ),
                  interviewProvenance: {
                    ...engine.state.editBaseline?.interviewProvenance,
                    ...readPlainRecord(engine.state.surveysResponseState?.[0]?.interviewProvenance),
                  },
                }}
                pendingInterviewProvenance={readPlainRecord(
                  engine.state.surveysResponseState?.[0]?.interviewProvenance,
                )}
                prefillPacket={(interviewPrefillPacket as InterviewPrefillPacket | null) || null}
                claim={(engine.state.interviewClaim as TranscriptClaim | null) || null}
                claimFrame={(engine.state.interviewClaimFrame as ClaimFrame | null) || null}
                onClaimFrameDone={() => engine.setState({ interviewClaimFrame: null })}
                onClaim={(claim: TranscriptClaim) => receiveTranscriptClaim(engine, claim)}
                initialError={String(interviewPrefillError || '')}
                prefillNotice={String(interviewPrefillNotice || '')}
                onImportPrefillJson={engine.importInterviewPrefillJson}
                onApplyAnswer={(questionId: string, answer: unknown) =>
                  applySessionInterviewAnswer(engine, questionId, answer)
                }
                onApplyAdditional={(questionId: string, comments: string) =>
                  new Promise<void>((resolve) => {
                    engine.handleAdditionalPile(questionId, comments, { persistDraft: false, afterUpdate: resolve });
                  })
                }
                onApplyImportance={(questionId: string, importance: number) =>
                  new Promise<void>((resolve) => {
                    engine.handleImportance(0, questionId, importance, { persistDraft: false, afterUpdate: resolve });
                  })
                }
                onApplyConviction={(questionId: string, conviction: number) =>
                  new Promise<void>((resolve) => {
                    engine.handleConviction(0, questionId, conviction, { persistDraft: false, afterUpdate: resolve });
                  })
                }
                onRecordProvenance={engine.recordInterviewProvenance}
                onCaptureResponses={(questionIds: string[]) => prepareInterviewResponses(engine, questionIds)}
                onLoadSavedResponses={(questionIds, signal, onOtherSession) =>
                  loadSessionInterviewOwnAnswers(engine, questionIds, signal, onOtherSession)
                }
                onSubmitResponses={(questionIds, invitation) =>
                  submitSessionInterviewResponses(engine, questionIds, invitation)
                }
                onViewResults={engine.viewResultsFromSessionVoiceModeModal}
                renderAnswerInput={(questionId, value, onAnswerChange, interviewQuestion, resetValue) =>
                  engine.renderPileResponseInput({
                    // The live interview catalog can discover questions before the pile cache does.
                    question: (engine.state.allQuestionsForFilter || fallbackQuestionPool).find(
                      (question: { id: string }) => question.id === questionId,
                    ) ||
                      interviewQuestion || { id: questionId, type: 'freeform' },
                    answer: { value },
                    onAnswerChange,
                    answerResetValue: resetValue,
                    inputNamePrefix: 'interview-draft',
                    enableAiRewrite: false,
                  })
                }
                renderAdditionalInput={(questionId, value, onChange) =>
                  engine.renderPileAdditionalInput({
                    questionId,
                    additional: {
                      ...((engine.state.surveysResponseState?.[0]?.additionalComments?.[questionId] || {}) as Record<
                        string,
                        unknown
                      >),
                      value,
                    },
                    onChange,
                    enableAiRewrite: false,
                  })
                }
                renderFieldLock={(questionId, field) => {
                  const slice = engine.state.surveysResponseState?.[0];
                  const options = {
                    surveyIndex: 0,
                    questionId,
                    visualContext: 'pile',
                    lockDisabled: engine.state.isSubmitting,
                  };
                  return field === 'answer'
                    ? engine.renderQuestionAnswerLockControl({
                        ...options,
                        answer: slice?.answers?.[questionId] || {},
                      })
                    : engine.renderQuestionAdditionalLockControl({
                        ...options,
                        additional: slice?.additionalComments?.[questionId] || {},
                      });
                }}
              />
            );
          })()}
        </React.Suspense>
      ) : null}
      {isInterviewFeatureEnabled(engine.props?.sessionConfig) && !voiceModeModalMounted ? (
        <KeptRecordingProbe
          {...engine.getAudioInputWorkerProps()}
          workerUrl={engine.props.workerUrl}
          onFound={() => engine.setState({ keptRecordingAudio: true })}
        />
      ) : null}

      {showCreate && (
        <div key={activeSessionSlug} className={styles.pileFullControls} ref={engine.createSectionRef}>
          <React.Suspense fallback={<LazyFallback label={tr('Loading Question Authoring...')} minHeight="160px" />}>
            <LazyPileCreateQuestionsAndSurveys {...engine.props} hideSurveyQuestionToggleUntilAuthoring={true} />
          </React.Suspense>
        </div>
      )}

      <QuestionFilter
        filterModalOpen={filterModalOpen}
        toggleFilterModal={engine.toggleFilterModal}
        questions={
          Array.isArray(engine.state.allQuestionsForFilter) && engine.state.allQuestionsForFilter.length > 0
            ? engine.state.allQuestionsForFilter
            : fallbackQuestionPool
        }
        questionResponses={engine.getPileFilterQuestionResponses()}
        onFilter={engine.handleFilter}
        onFilterActivityChange={engine.handlePileFilterActivityChange}
        filterState={engine.state.filterState}
        enableLocalStorage={true}
        currentViewModeForUrl={'questions'}
        currentSurveyIdForUrl={null}
        provider={engine.props.provider}
        network={engine.props.network}
        sessionSlug={slug}
        activeSessionSlug={activeSessionSlug}
        sessionConfig={engine.props.sessionConfig}
        ensureLightSbtUniverse={engine.props.ensureLightSbtUniverse}
        defaultFilterState={engine.props.defaultFilterState}
        defaultTags={engine.props.defaultTags}
        defaultFeaturedSBTs={engine.props.defaultFeaturedSBTs}
        isQuestionCacheReady={engine.props.isQuestionCacheReady}
        isSurveyCacheReady={engine.props.isSurveyCacheReady}
        isSBTCacheReady={engine.props.isSBTCacheReady}
        questionResponsesNonce={engine.props.questionResponsesNonce}
        questionsCacheNonce={engine.props.questionsCacheNonce}
        storageKeyPrefix={buildQuestionFilterStorageKeyPrefix(engine.props, resolveEffectiveSlug(engine.props))}
      />
    </div>
  );
};

export function PileViewMode(props: PileInputProps): React.ReactElement {
  return <SurveyQuestions {...props} runtimeStrategy={props?.runtimeStrategy || createPileViewRuntimeStrategy()} />;
}

export default PileViewMode;
