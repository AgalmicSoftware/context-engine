/** @file OnePageSession.tsx */
import React, { Component } from 'react';
import { cryptoUtils } from '../../utilities/crypto/cryptography.js';
import { createLitHooks } from '../../utilities/crypto/litProtocol.js';
import {
  createGroupPasswordHashUnreadableError,
  isGroupPasswordUnverifiableError,
} from '../../utilities/crypto/sbtAuthorization';
import { ethers } from 'ethers';

import {
  getNativeBalance,
  hasNativeBalanceReader,
  type SessionBalance,
} from '../../domains/sessions/sessionBalanceReaders.js';
import { getAllSessionSlugs } from '../../domains/sessions/sessionConfig.js';
import { sbtGroupMintAuthorizationPort } from '../../domains/sbts/sbtGroupMintAuthorizationPort.js';
import { isKnownOpenSbt, resolveSbtGroupPasswordFailureMessage } from '../SBTs/sbtClaimUrlSafety';
import { sbtMetadataReadsPort } from '../../domains/sbts/sbtMetadataReadsPort.js';
import { noteWorkerAccessChanged, sbtMintExecutionPort } from '../../domains/sbts/sbtMintExecutionPort.js';

import { resolveEffectiveSlug, normalizeSurveyToolFilterState } from '../SurveyTool/surveyToolUtils';
import { captureSessionRecruitmentSource } from '../SurveyTool/sessionRecruitmentSource';
import {
  getLoadedDemoSessionFixtures,
  loadDemoSessionFixtures,
  resolveLoadedPolisDemoQuestionPool,
  showDemoFixtureLoadError,
  shouldUseBuiltInPolisDemoQuestionPool,
} from '../SurveyTool/demoSessionFixtureLoader';
import { usesDemoSessionFixtures } from '../../utilities/demo/demoFixtureSessionSlugs';
import { serializeFilterState, deserializeFilterState } from '../../utilities/survey/filterStateUtils.js';
import { createLogger } from 'utilities/logging.js';
import { peekCacheSync } from '../../utilities/cache/cacheScripts.js';
import { measureSync } from '../../utilities/ui/uiPerfStats.js';
import { readPublicUrlBasePath } from '../../utilities/ui/publicUrl.js';
import { getSbtDisplayName } from '../../utilities/sbt/sbtDisplayNames.js';
import { isDemoSessionSlug } from '../../utilities/session/demoSessionSlugs.js';
import { sbtsListPath, t } from '../../utilities/ui/terminology.js';
import { tr } from '../../utilities/i18n/translate';
import { resolveMainSiteLitSessionConfig } from '../MainSite/litSessionConfig.js';
import type { RiskMatrixRestoreState } from '../MainContent/RiskMatrix';
import { clearAgentClientLoginEnvelope, readAgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import {
  envelopeAllowsSubmit,
  loadQuestions as loadAgentQuestions,
  loadResultsDataset as loadAgentResultsDataset,
  submitAnswer as submitAgentAnswer,
} from '../../utilities/session/agentSessionBackend';
import { isAgentAuthFailure } from '../../utilities/session/agentSessionData';
import {
  buildAggregatorFromLocalCache,
  computeAggregatorDataSignature,
  computeAggregatorSourceSnapshotSignature,
} from './onePageSessionAggregator';
import OnePageSessionAgentShell from './OnePageSessionAgentShell';
import {
  buildCurrentSessionConfigRequest,
  getAgentClientLoginEnvelopeMemoryKey,
  isOnePageAgentBackendMode,
  isOnePageAgentShellMode,
  normalizeOnePageSessionSlug,
  resolveAgentClientLoginIdentityTarget,
  resolveCurrentSessionSlugForProps,
  resolveSessionAgentWorkerUrl as resolveSessionAgentWorkerUrlForSession,
  type OnePageSessionPropsLike,
} from './onePageSessionAgentController';
import {
  buildInitialAgentState,
  createOnePageSessionAgentActions,
  type OnePageSessionAgentState,
} from './onePageSessionAgentActions';
import OnePageSessionStandardShell, { DEFAULT_CORPUS_VIEWER_LOAD_STATE } from './OnePageSessionStandardShell';
import { SESSION_GROUPS_SECTION_ID } from './sessionSectionIds';
import { SESSION_LINK_HANDLED_STATE } from '../MainSite/sessionEntryRedirect';
import {
  buildInitialGeneratedResultsControllerState,
  shouldOfferGeneratedResultsAuthorization,
} from '../../domains/sessionResults/sessionResultsAnalysisController';
import {
  authorizeGeneratedResultsForHost,
  buildGeneratedResultsIdentityForHost,
  generateResultsForHost,
  loadGeneratedResultsArtifactForHost,
  resetGeneratedResultsAnalysis,
  resolveGeneratedResultsRuntime,
} from './onePageSessionGeneratedResultsRuntime';
import { getBlockedQuestionIdsSet } from '../SurveyTool/surveyToolScope';
import {
  buildOnePageSessionCanonicalBaseUrl,
  buildOnePageSessionRawResultsRoute,
  removeOnePageSessionInterviewIntent,
  readOnePageSessionOpenLink,
  readOnePageSessionReportIntent,
  resolveOnePageSessionAggregatorCacheScope,
  resolveOnePageSessionRouteUiState,
} from './onePageSessionRouteRuntime';
import {
  closeStaleSbtGroupEditor,
  hasCachedCreateSbtForm,
  hasCachedOnChainSbtGroup,
  sessionSupportsOnChainSbt,
  shouldKickoffSbtUniverseScan,
} from './onePageSessionSbtGroupRuntime';
import {
  buildSbtAutoMintCredentialCleanPath,
  clearUnsupportedSbtAutoMintState,
  hasSbtAutoMintCredential,
  initializeSbtAutoMintRuntime,
  sanitizeSbtAutoMintQueryForStorage,
} from './onePageSessionAutoMintRuntime';
import { resolveOnePageSessionNetworkRuntime, sessionAllowsLitRuntime } from './onePageSessionCapabilityRuntime';
import { readWorkerGroupAutoJoinId, removeWorkerGroupAutoJoinQuery } from '../../domains/worker/workerGroupAutoJoin';
import {
  buildOnePageSessionAggregatorCacheResult,
  resolveOnePageSessionSurveySlug,
  resolveOnePageSessionWorkerCacheIdentity,
} from './onePageSessionAggregatorCacheRuntime';

const demoLog = createLogger('demo');
const GENERATED_RESULTS_VIEWER_REFRESH_INTERVAL_MS = 15_000;
const GENERATED_RESULTS_VIEWER_MAX_INTERVAL_MS = 120_000;
const ONE_PAGE_DEMO_PERF_SCOPE = 'onePageDemo';
type OnePageGlobalState = typeof globalThis & {
  ENABLE_CE_UI_PERF_STATS?: boolean;
  ENABLE_CE_DEBUG_COUNTERS?: boolean;
  __CE_DEBUG_COUNTERS__?: boolean;
  __CE_PERF_COUNTERS__?: Record<string, Record<string, number>>;
};
type OnePageSbtCacheEntry = Record<string, unknown> & {
  burnedAddresses?: unknown[];
  burnedCountByAddress?: Record<string, unknown>;
  countsLoaded?: boolean;
  countsScanCheckpoint?: Record<string, unknown> | null;
  mintedAddresses?: unknown[];
  mintedCountByAddress?: Record<string, unknown>;
  sbtInfo?: Record<string, unknown> & {
    tokenURI?: unknown;
  };
};
type OnePageSbtNetworkCache = Record<string, unknown> & {
  sbtList?: Record<string, OnePageSbtCacheEntry>;
};
type OnePageSbtCache = Record<string, OnePageSbtNetworkCache>;
const globalState = globalThis as OnePageGlobalState;

const getErrorMessage = (error: unknown, fallback = tr('Unknown error')) =>
  error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
    ? (error as { message: string }).message
    : fallback;

const normalizeAutoMintAccount = (account: unknown): string =>
  String(account || '')
    .trim()
    .toLowerCase();

const resolveAutoFeatureBySessionSlug = (metadata: Record<string, unknown> | null | undefined) =>
  metadata?.autoFeatureSBTsBySessionSlug !== undefined
    ? metadata.autoFeatureSBTsBySessionSlug
    : metadata?.autoFeatureSBTsWithFeaturedSbtTags;

const isPerfCountersEnabled = () => {
  try {
    return (
      typeof globalThis !== 'undefined' &&
      (globalState.ENABLE_CE_UI_PERF_STATS === true ||
        globalState.ENABLE_CE_DEBUG_COUNTERS === true ||
        globalState.__CE_DEBUG_COUNTERS__ === true)
    );
  } catch (_) {
    return false;
  }
};

const bumpPerfCounter = (key: string, inc: number = 1) => {
  if (!isPerfCountersEnabled()) return;
  try {
    if (!globalState.__CE_PERF_COUNTERS__ || typeof globalState.__CE_PERF_COUNTERS__ !== 'object') {
      globalState.__CE_PERF_COUNTERS__ = {};
    }
    if (
      !globalState.__CE_PERF_COUNTERS__[ONE_PAGE_DEMO_PERF_SCOPE] ||
      typeof globalState.__CE_PERF_COUNTERS__[ONE_PAGE_DEMO_PERF_SCOPE] !== 'object'
    ) {
      globalState.__CE_PERF_COUNTERS__[ONE_PAGE_DEMO_PERF_SCOPE] = {};
    }
    const scope = globalState.__CE_PERF_COUNTERS__[ONE_PAGE_DEMO_PERF_SCOPE];
    scope[key] = Number(scope[key] || 0) + Number(inc || 0);
  } catch (e) {
    void e; /* fallback: perf counter update. */
  }
};

const buildOnePageSessionEmptyFilterState = () => ({
  topQuestions: null,
  questionTypes: [],
  sbtFilter: null,
  aiFilter: null,
  aiTopN: null,
  aiCombine: false,
  selectedTags: [],
});

const normalizeOnePageSessionFilterState = (value: unknown = {}) => {
  const normalized = normalizeSurveyToolFilterState(value && typeof value === 'object' ? value : {});
  return Object.keys(normalized).length > 0 ? normalized : buildOnePageSessionEmptyFilterState();
};

const serializeOnePageSessionFilterState = (value: unknown = {}) =>
  serializeFilterState(normalizeOnePageSessionFilterState(value));

export { buildAggregatorFromLocalCache, computeAggregatorSourceSnapshotSignature, hasCachedCreateSbtForm };

class OnePageSession extends Component<any, any> {
  [key: string]: any;

  constructor(props: any) {
    super(props);
    const initialSlug = resolveEffectiveSlug(props);
    const initialAgentLoginTarget = resolveAgentClientLoginIdentityTarget({
      sessionConfig: props.sessionConfig,
      sessionSlug: initialSlug,
    });
    const showEmbeddedCreateGroup = hasCachedOnChainSbtGroup(props.sessionConfig, initialSlug);
    const routeUiState = resolveOnePageSessionRouteUiState(props);

    // Hydrate filter state from URL if present (Consume)
    let initialFilterState = normalizeOnePageSessionFilterState(props.defaultFilterState);
    try {
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        const filterParam = url.searchParams.get('filter');
        if (filterParam) {
          initialFilterState = normalizeOnePageSessionFilterState(deserializeFilterState(filterParam));
          // Clear the filter param from the URL to keep it clean (Clear)
          url.searchParams.delete('filter');
          window.history.replaceState({}, '', url.toString());
        }
      }
    } catch (e) {
      demoLog.error('Error hydrating filter state:', e);
    }

    this.state = {
      // Demo sessions render from fixtures that load on demand.
      demoFixturesLoaded: !!getLoadedDemoSessionFixtures(),
      // Core UI sections
      showQuestions: routeUiState.showQuestions,
      showGroups: false,
      showResults: false,
      showDocuments: false,
      resultsViewMode: 'polis',
      showEmbeddedCreateGroup,
      // Removed obsolete 'About' state variables
      autoOpenResults: routeUiState.autoOpenResults,
      embeddedAtlasNodeId: null,
      embeddedAtlasReturnState: null,
      // A node of this session's built atlas that a link asked to open.
      requestedAtlasNodeId: null,
      // What a link's ?open= still asks for: the Session Agent dialog, or one group's page.
      requestedSessionAgent: false,
      requestedGroupId: '',
      riskMatrixRestoreState: null,
      aggregatorData: {},
      disclaimersActive: true,
      filterState: initialFilterState,
      pileSubmitRailVisible: false,
      corpusViewerLoadRequestNonce: 0,
      corpusViewerLoadState: DEFAULT_CORPUS_VIEWER_LOAD_STATE,
      generatedResultsAnalysis: buildInitialGeneratedResultsControllerState(),
      generatedResultsStatusBody: null,
      sessionAgentUpdateUnchanged: false,

      // Legacy (limited) group password flow state
      // Auto-mint
      autoMintingMode: false,
      autoMintTargets: [],
      autoMintStatuses: {},

      // Resolved names/images for targets
      sbtNames: {},
      sbtImages: {},
      expandedImages: {}, // Toggle state for banner previews

      // Auto-mint success state
      mintSuccess: false,

      // NEW: Banner dismissal controls
      needsLoginForAutoMint: false,
      dismissedLoginBanner: false,
      dismissedAutoMintingBanner: false,
      autoMintCountdown: null, // null = not counting, number = seconds remaining
      dismissedStatusItems: {},

      ...buildInitialAgentState(initialAgentLoginTarget, readAgentClientLoginEnvelope),
    };

    // Ensure idempotent auto-open of Groups on mount (do not fight user toggles)
    this._autoOpenedGroups = false;
    this._aggregatorInputSig = '';
    this._scheduledAggregatorSig = '';
    this._lastBuiltAggregatorInputSig = '';
    this._aggregatorDataSig = '0:0:0';
    this._aggregatorSourceSigKey = '';
    this._aggregatorResponseParseMemo = new Map();
    this._lastDefaultFilterStateSignature = serializeOnePageSessionFilterState(
      normalizeOnePageSessionFilterState(props.defaultFilterState || {}),
    );
    this._resolvedSessionConfigMemoInputs = null;
    this._resolvedSessionConfigMemoValue = null;
    this._autoMintLegacyCredentialQuery = '';
    this._autoMintParseSourceSig = '';
    this._autoMintCountdownTimer = null;
    this._autoMintParseCachedTargets = [];
    this._autoOpenResultsTimer = null;
    this._generatedResultsIdentityKey = '';
    this._generatedResultsRequestSeq = 0;
    this._generatedResultsViewerRefreshTimer = null;
    this._generatedResultsViewerRefreshDelay = GENERATED_RESULTS_VIEWER_REFRESH_INTERVAL_MS;
    this._generatedResultsViewerRefreshPromise = null;
    this.originalURL = '';
    this._pendingSectionScroll = '';
    this._sectionElements = {};

    // refs
    this.questionsSectionRef = React.createRef();
    this.resultsSectionRef = React.createRef();

    // binds
    this.handleOpenResults = this.handleOpenResults.bind(this);
    this.handleResultsModalClose = this.handleResultsModalClose.bind(this);
    this.handleCorpusAtlasIssueOpen = this.handleCorpusAtlasIssueOpen.bind(this);
    this.handleEmbeddedAtlasModalClose = this.handleEmbeddedAtlasModalClose.bind(this);
    this.handleRiskMatrixRestoreApplied = this.handleRiskMatrixRestoreApplied.bind(this);
    this.resetDemoURL = this.resetDemoURL.bind(this);
    this.toggleQuestions = this.toggleQuestions.bind(this);
    this.toggleGroups = this.toggleGroups.bind(this);
    this.toggleEmbeddedCreateGroup = this.toggleEmbeddedCreateGroup.bind(this);
    // Removed toggleGroupsAbout bind
    this.toggleResults = this.toggleResults.bind(this);
    this.viewSessionResults = this.viewSessionResults.bind(this);
    this.toggleDocuments = this.toggleDocuments.bind(this);
    this.handleCorpusViewerLoadStateChange = this.handleCorpusViewerLoadStateChange.bind(this);
    this.handleLoadFullCorpusClick = this.handleLoadFullCorpusClick.bind(this);
    this.handleGeneratedResultsAuthorize = this.handleGeneratedResultsAuthorize.bind(this);
    this.loadGeneratedResultsArtifact = this.loadGeneratedResultsArtifact.bind(this);
    this.resumeGeneratedResultsViewerRefresh = this.resumeGeneratedResultsViewerRefresh.bind(this);
    this.handleGeneratedResultsGenerate = this.handleGeneratedResultsGenerate.bind(this);
    this.handleSessionAgentUpdate = this.handleSessionAgentUpdate.bind(this);
    this.handleGroupsViewAll = this.handleGroupsViewAll.bind(this);
    this.handlePileSubmitRailVisibilityChange = this.handlePileSubmitRailVisibilityChange.bind(this);
    // Removed toggleResultsAbout bind
    this.buildAggregator = this.buildAggregator.bind(this);

    // unlimited flow helper
    this.mintUnlimitedSBTWithGroupPassword = this.mintUnlimitedSBTWithGroupPassword.bind(this);

    // auto-mint
    this.parseAutoMintFragment = this.parseAutoMintFragment.bind(this);
    this.kickoffAutoMintIfNeeded = this.kickoffAutoMintIfNeeded.bind(this);
    this.runAutoMintQueue = this.runAutoMintQueue.bind(this);
    this.prefetchTargetNames = this.prefetchTargetNames.bind(this);
    this.normalizeInviteCode = this.normalizeInviteCode.bind(this);
    this.decodeInviteInput = this.decodeInviteInput.bind(this);
    this.primeAutoMintTargets = this.primeAutoMintTargets.bind(this);
    this.hasAutoMintIntent = this.hasAutoMintIntent.bind(this);

    // NEW: dismiss handlers
    this.dismissLoginBanner = this.dismissLoginBanner.bind(this);
    this.dismissAutoMintingBanner = this.dismissAutoMintingBanner.bind(this);
    this.cancelAutoMintCountdown = this.cancelAutoMintCountdown.bind(this);
    this.dismissStatusItem = this.dismissStatusItem.bind(this);
    this.toggleStatusImagePreview = this.toggleStatusImagePreview.bind(this);

    this.onSbtMintSuccess = this.onSbtMintSuccess.bind(this);
    this.scheduleBuildAggregator = this.scheduleBuildAggregator.bind(this);
    this.buildAggregatorInputSignature = this.buildAggregatorInputSignature.bind(this);
    this.kickoffLightSbtUniverseScan = this.kickoffLightSbtUniverseScan.bind(this);

    // view-all handler
    this.handleViewAllQuestionsClick = this.handleViewAllQuestionsClick.bind(this);

    const agentActions = createOnePageSessionAgentActions({
      getState: () => this.state as OnePageSessionAgentState,
      isAgentBackendMode: (sessionConfig) => this.isAgentBackendMode(sessionConfig),
      ports: {
        clearStoredEnvelope: clearAgentClientLoginEnvelope,
        envelopeAllowsSubmit,
        fetchImpl: fetch,
        isAuthFailure: isAgentAuthFailure,
        loadQuestions: loadAgentQuestions,
        loadResultsDataset: loadAgentResultsDataset,
        readStoredEnvelope: readAgentClientLoginEnvelope,
        submitAnswer: submitAgentAnswer,
      },
      resolveCurrentSessionConfig: () => this.resolveCurrentSessionConfig(),
      resolveCurrentSessionSlug: () => this.resolveCurrentSessionSlug(),
      resolveSessionAgentWorkerUrl: (sessionConfig) => this.resolveSessionAgentWorkerUrl(sessionConfig),
      setState: (patch, callback) => this.setState(patch, callback),
    });
    Object.assign(this, agentActions);
  }

  kickoffLightSbtUniverseScan(propsIn: any = this.props) {
    if (typeof propsIn?.ensureLightSbtUniverse !== 'function') return;
    if (!shouldKickoffSbtUniverseScan(this, propsIn, this.props)) return;
    const slug = resolveEffectiveSlug(propsIn);
    try {
      const result = propsIn.ensureLightSbtUniverse([slug], { forceScopeSlug: slug });
      if (result && typeof result.catch === 'function') {
        result.catch((e: any) => {
          demoLog.warn('OnePageSession: callback', e);
        });
      }
    } catch (e) {
      demoLog.warn('OnePageSession: callback', e);
    }
  }

  clearUnsupportedAutoMintState(updateState = true) {
    clearUnsupportedSbtAutoMintState(this, updateState, (error) => demoLog.warn('OnePageSession: fallback', error));
  }

  componentDidMount() {
    // Before the address is recorded or stored, so neither a section toggle nor an auto-mint restores ?open=.
    this.openRequestedSection();
    this.openRequestedAtlas();
    const routeUiState = resolveOnePageSessionRouteUiState(this.props);
    this.recordOriginalURL(routeUiState.showQuestions ? buildOnePageSessionCanonicalBaseUrl(this.props) : null);
    captureSessionRecruitmentSource(resolveEffectiveSlug(this.props));
    this.kickoffLightSbtUniverseScan(this.props);

    // Make redirect flag group-aware (avoid cross-group bleed)
    try {
      const slug = resolveEffectiveSlug(this.props);
      sessionStorage.setItem(`dg:hasRedirectedToDemo:${slug}`, 'true');
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }

    initializeSbtAutoMintRuntime(this, (error) => demoLog.warn('OnePageSession: fallback', error));

    window.addEventListener('hashchange', this.handleReportNavigation);
    window.addEventListener('popstate', this.handleReportNavigation);
    window.addEventListener('sbt-mint-success', this.onSbtMintSuccess);
    window.addEventListener('ce-agent-client-login', this.handleAgentClientLoginEvent as EventListener);

    // Auto-open Groups section if a Create-SBT cache exists (idempotent, group-aware)
    try {
      const slug = resolveEffectiveSlug(this.props);
      if (hasCachedOnChainSbtGroup(this.resolveCurrentSessionConfig(), slug) && !this._autoOpenedGroups) {
        this.setState({ showGroups: true });
        this._autoOpenedGroups = true;
      }
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }

    this._aggregatorInputSig = this.buildAggregatorInputSignature(this.props, this.state);
    this.scheduleGeneratedResultsViewerRefresh();

    this.bootstrapAgentSession();
    this.ensureDemoSessionFixtures();
    this.handleReportNavigation();
  }

  // Loads the demo fixtures only for a demo session; the state flip rebuilds
  // the results and re-renders the demo question pool.
  ensureDemoSessionFixtures(propsIn: any = this.props) {
    if (this.state.demoFixturesLoaded) return;
    const displaySlug = resolveEffectiveSlug(propsIn);
    const sourceSlug = resolveOnePageSessionSurveySlug(propsIn);
    const pathname = typeof window !== 'undefined' ? window.location?.pathname : '';
    if (
      !usesDemoSessionFixtures(displaySlug, sourceSlug) &&
      !shouldUseBuiltInPolisDemoQuestionPool({ displaySlug, sourceSlug, pathname })
    ) {
      return;
    }
    loadDemoSessionFixtures().then(
      () => {
        if (!this._demoFixturesDisposed) this.setState({ demoFixturesLoaded: true });
      },
      (error: unknown) => {
        demoLog.warn('OnePageSession: demo fixtures failed to load', error);
        // Without the fixtures the demo has no questions or results, so never wait silently.
        if (!this._demoFixturesDisposed) showDemoFixtureLoadError((update) => this.setState(update), error);
      },
    );
  }

  componentWillUnmount() {
    window.removeEventListener('hashchange', this.handleReportNavigation);
    window.removeEventListener('popstate', this.handleReportNavigation);
    this._pendingReportScroll = false;
    this._demoFixturesDisposed = true;
    this.disposeAgentActions();
    this._autoMintLegacyCredentialQuery = '';
    window.removeEventListener('ce-agent-client-login', this.handleAgentClientLoginEvent as EventListener);
    if (this._autoOpenResultsTimer) {
      clearTimeout(this._autoOpenResultsTimer);
      this._autoOpenResultsTimer = null;
    }
    this.clearGeneratedResultsViewerRefresh();
    this._generatedResultsIdentityKey = '';
    this._generatedResultsRequestSeq = 0;
    if (this._autoMintCountdownTimer) {
      clearInterval(this._autoMintCountdownTimer);
      this._autoMintCountdownTimer = null;
    }
    if (this._buildAggregatorTimer) {
      clearTimeout(this._buildAggregatorTimer);
      this._buildAggregatorTimer = null;
    }
    this._scheduledAggregatorSig = '';
    this._aggregatorSourceSigKey = '';
    if (this._aggregatorResponseParseMemo) this._aggregatorResponseParseMemo.clear();
    window.removeEventListener('sbt-mint-success', this.onSbtMintSuccess);
  }

  buildAggregatorInputSignature(propsIn: any = this.props, stateIn: any = this.state) {
    const props = propsIn || {};
    const state = stateIn || {};
    const displaySlug = resolveEffectiveSlug(props);
    const questionCacheSlug = resolveOnePageSessionSurveySlug(props);
    const cacheScope = resolveOnePageSessionAggregatorCacheScope(props);
    const workerCacheIdentity = resolveOnePageSessionWorkerCacheIdentity(props, cacheScope);
    return [
      String(displaySlug || ''),
      String(questionCacheSlug || ''),
      cacheScope,
      cacheScope === 'worker' ? workerCacheIdentity?.key || 'invalid-worker-identity' : '',
      state.showResults ? 1 : 0,
      props.isQuestionCacheReady ? 1 : 0,
      props.isResponsesCacheReady ? 1 : 0,
      Number(props.questionResponsesNonce || 0),
      state.demoFixturesLoaded ? 1 : 0,
      // Reads the stored config, so a page with Results closed, as when recording, skips it.
      state.showResults ? [...getBlockedQuestionIdsSet(questionCacheSlug)].sort().join(',') : '',
    ].join('|');
  }

  getResolvedSessionConfig({
    slug,
    sessionName,
    questionsGenPrompt,
    autoFeatureSBTsBySessionSlug,
    autoFeatureSBTsWithFeaturedSbtTags,
    incomingSessionConfig,
    contracts,
  }: any) {
    const baseSessionConfig =
      incomingSessionConfig && typeof incomingSessionConfig === 'object' ? incomingSessionConfig : {};

    const prevInputs = this._resolvedSessionConfigMemoInputs;
    if (
      prevInputs &&
      prevInputs.slug === slug &&
      prevInputs.sessionName === sessionName &&
      prevInputs.questionsGenPrompt === questionsGenPrompt &&
      prevInputs.autoFeatureSBTsBySessionSlug === autoFeatureSBTsBySessionSlug &&
      prevInputs.autoFeatureSBTsWithFeaturedSbtTags === autoFeatureSBTsWithFeaturedSbtTags &&
      prevInputs.baseSessionConfig === baseSessionConfig &&
      prevInputs.contracts === contracts
    ) {
      return this._resolvedSessionConfigMemoValue;
    }

    const propAutoFeature =
      autoFeatureSBTsBySessionSlug !== undefined ? autoFeatureSBTsBySessionSlug : autoFeatureSBTsWithFeaturedSbtTags;
    const resolvedAutoFeature =
      propAutoFeature !== undefined ? propAutoFeature : resolveAutoFeatureBySessionSlug(baseSessionConfig);
    const resolvedSlug =
      baseSessionConfig.sessionModeProfile?.authority?.mode === 'worker_canonical'
        ? baseSessionConfig.slug || slug || ''
        : slug || baseSessionConfig.slug || '';
    const resolved = {
      ...baseSessionConfig,
      slug: resolvedSlug,
      sessionName,
      questionsGenPrompt,
      contracts: contracts && typeof contracts === 'object' ? contracts : baseSessionConfig.contracts || {},
    };
    if (resolvedAutoFeature !== undefined) {
      resolved.autoFeatureSBTsBySessionSlug = resolvedAutoFeature;
    }

    this._resolvedSessionConfigMemoInputs = {
      slug,
      sessionName,
      questionsGenPrompt,
      autoFeatureSBTsBySessionSlug,
      autoFeatureSBTsWithFeaturedSbtTags,
      baseSessionConfig,
      contracts,
    };
    this._resolvedSessionConfigMemoValue = resolved;
    return resolved;
  }

  resolveScopedLitHooks(sessionConfig: any = {}) {
    if (!sessionAllowsLitRuntime(sessionConfig)) return null;
    if (this.props.litHooks && typeof this.props.litHooks === 'object') {
      return this.props.litHooks;
    }
    const { chainId, litNetwork, litChain, accessControlConditions, userMaxPrice, chipotle } =
      resolveMainSiteLitSessionConfig({
        sessionConfig,
        networkChainIdFallback:
          this.props.networkChainId || this.props.network?.id || this.props.network?.chainId || null,
      });
    if (!chipotle) return null;
    const sessionSlug = normalizeOnePageSessionSlug(sessionConfig?.slug || this.props.slug || '');
    return createLitHooks({
      providerLike: this.props.provider,
      account: this.props.account,
      chainId,
      litChain,
      litNetwork,
      userMaxPrice,
      accessControlConditions: accessControlConditions || undefined,
      chipotle: {
        ...chipotle,
        sessionSlug,
      },
    });
  }

  resolveCurrentSessionSlug(propsIn: OnePageSessionPropsLike = this.props) {
    return resolveCurrentSessionSlugForProps(propsIn, resolveEffectiveSlug);
  }

  resolveCurrentSessionConfig(propsIn: OnePageSessionPropsLike = this.props) {
    return this.getResolvedSessionConfig(buildCurrentSessionConfigRequest(propsIn, resolveEffectiveSlug));
  }

  resolveSessionAgentWorkerUrl(sessionConfig: unknown = this.resolveCurrentSessionConfig()) {
    return resolveSessionAgentWorkerUrlForSession(sessionConfig);
  }

  isAgentBackendMode(
    sessionConfig: unknown = this.resolveCurrentSessionConfig(),
    sessionSlug: unknown = this.resolveCurrentSessionSlug(),
  ) {
    return isOnePageAgentBackendMode({
      sessionConfig,
      agentSessionMeta: this.state.agentSessionMeta,
      sessionSlug,
    });
  }

  resetGeneratedResultsAnalysis() {
    resetGeneratedResultsAnalysis(this);
  }

  handleGeneratedResultsAuthorize() {
    return authorizeGeneratedResultsForHost(this, {
      ports: { readQuestionsCache: (candidateSlug) => peekCacheSync('questionsCache', candidateSlug) },
    });
  }

  loadGeneratedResultsArtifact() {
    return loadGeneratedResultsArtifactForHost(this, {
      ports: { readQuestionsCache: (candidateSlug) => peekCacheSync('questionsCache', candidateSlug) },
    });
  }

  clearGeneratedResultsViewerRefresh() {
    clearTimeout(this._generatedResultsViewerRefreshTimer);
    this._generatedResultsViewerRefreshTimer = null;
    this._generatedResultsViewerRefreshDelay = GENERATED_RESULTS_VIEWER_REFRESH_INTERVAL_MS;
    this._generatedResultsViewerRefreshPromise = null;
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', this.resumeGeneratedResultsViewerRefresh);
    if (typeof window !== 'undefined') window.removeEventListener('focus', this.resumeGeneratedResultsViewerRefresh);
  }

  resumeGeneratedResultsViewerRefresh() {
    if (typeof document !== 'undefined' && document.hidden) return;
    this._generatedResultsViewerRefreshDelay = GENERATED_RESULTS_VIEWER_REFRESH_INTERVAL_MS;
    this.runGeneratedResultsViewerRefreshTick();
  }

  scheduleGeneratedResultsViewerRefresh() {
    if (!this.state.showResults) {
      this.clearGeneratedResultsViewerRefresh();
      return;
    }
    if (this._generatedResultsViewerRefreshTimer || this._generatedResultsViewerRefreshPromise) return;
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', this.resumeGeneratedResultsViewerRefresh);
    if (typeof window !== 'undefined') window.addEventListener('focus', this.resumeGeneratedResultsViewerRefresh);
    const delay = this._generatedResultsViewerRefreshDelay;
    const jitter = delay > GENERATED_RESULTS_VIEWER_REFRESH_INTERVAL_MS ? Math.random() * delay * 0.1 : 0;
    this._generatedResultsViewerRefreshTimer = setTimeout(
      () => this.runGeneratedResultsViewerRefreshTick(),
      delay + jitter,
    );
  }

  runGeneratedResultsViewerRefreshTick() {
    clearTimeout(this._generatedResultsViewerRefreshTimer);
    this._generatedResultsViewerRefreshTimer = null;
    if (!this.state.showResults) {
      this.clearGeneratedResultsViewerRefresh();
      return;
    }
    if (this._generatedResultsViewerRefreshPromise) return;
    // Do not supersede an active job or an in-progress manual status read.
    const analysis = this.state.generatedResultsAnalysis;
    if ((typeof document !== 'undefined' && document.hidden) || analysis?.isRunning || analysis?.status === 'loading') {
      this.scheduleGeneratedResultsViewerRefresh();
      return;
    }
    const refreshPromise = Promise.resolve(this.loadGeneratedResultsArtifact());
    this._generatedResultsViewerRefreshPromise = refreshPromise;
    const finish = (outcome: void | 'unchanged') => {
      if (this._generatedResultsViewerRefreshPromise !== refreshPromise) return;
      this._generatedResultsViewerRefreshPromise = null;
      this._generatedResultsViewerRefreshDelay =
        outcome === 'unchanged'
          ? Math.min(this._generatedResultsViewerRefreshDelay * 2, GENERATED_RESULTS_VIEWER_MAX_INTERVAL_MS)
          : GENERATED_RESULTS_VIEWER_REFRESH_INTERVAL_MS;
      this.scheduleGeneratedResultsViewerRefresh();
    };
    refreshPromise.then(finish, (error) => {
      demoLog.warn('OnePageSession: generated results refresh', error);
      finish();
    });
  }

  // The one button: checks a build that has gone quiet; otherwise proves the admin (a signature, once) and
  // starts the build, so a single press does what the label says.
  async handleSessionAgentUpdate() {
    this.setState({ sessionAgentUpdateUnchanged: false });
    if (this.state.generatedResultsAnalysis?.canCheckStatus) return this.loadGeneratedResultsArtifact();
    if (this.state.generatedResultsAnalysis?.adminAuthorized !== true) {
      // Compared by the build's time: the public read before the proof has no draft id, the status read after it does.
      const buildBefore = this.state.generatedResultsAnalysis?.lastGoodGeneratedAt || '';
      await this.handleGeneratedResultsAuthorize();
      // The status just read is in a pending state update; wait for it before reading it back.
      await new Promise<void>((resolve) => this.setState({}, resolve));
      // Proving the admin waits out a build already under way; a fresh one needs no second paid build.
      if ((this.state.generatedResultsAnalysis?.lastGoodGeneratedAt || '') !== buildBefore) return undefined;
    }
    if (this.state.generatedResultsAnalysis?.canGenerate !== true) return undefined;
    // The Worker builds only when the answers have changed since its last build, and otherwise hands that build
    // back at no cost. A retry after a failed build forces one.
    const forced = !!this.state.generatedResultsAnalysis?.lastFailure;
    const buildBefore = this.state.generatedResultsAnalysis?.lastGoodGeneratedAt || '';
    await this.handleGeneratedResultsGenerate(forced);
    await new Promise<void>((resolve) => this.setState({}, resolve));
    const after = this.state.generatedResultsAnalysis;
    // Say so when nothing was built, so the press never looks as if it did nothing.
    if (
      !forced &&
      buildBefore &&
      after &&
      !after.isRunning &&
      !after.lastFailure &&
      !after.error &&
      (after.lastGoodGeneratedAt || '') === buildBefore
    ) {
      this.setState({ sessionAgentUpdateUnchanged: true });
    }
    return undefined;
  }

  handleGeneratedResultsGenerate(refresh: boolean = true) {
    return generateResultsForHost(this, {
      refresh,
      ports: { readQuestionsCache: (candidateSlug) => peekCacheSync('questionsCache', candidateSlug) },
    });
  }

  componentDidUpdate(prevProps: any, prevState: any) {
    this.handleReportNavigation();
    const prevSlug = normalizeOnePageSessionSlug(prevProps.slug || prevProps.sessionConfig?.slug || '');
    const nextSlug = normalizeOnePageSessionSlug(this.props.slug || this.props.sessionConfig?.slug || '');
    const slugChanged = prevSlug !== nextSlug;
    if (slugChanged) {
      captureSessionRecruitmentSource(resolveEffectiveSlug(this.props));
      this.ensureDemoSessionFixtures();
      // A link's ?open= was for the session it opened.
      this._pendingSectionScroll = '';
      if (this.state.requestedSessionAgent || this.state.requestedGroupId) {
        this.setState({ requestedSessionAgent: false, requestedGroupId: '' });
      }
    }
    const agentTargetChanged =
      getAgentClientLoginEnvelopeMemoryKey(
        resolveAgentClientLoginIdentityTarget({
          sessionConfig: this.resolveCurrentSessionConfig(prevProps),
          sessionSlug: prevSlug,
        }),
      ) !==
      getAgentClientLoginEnvelopeMemoryKey(
        resolveAgentClientLoginIdentityTarget({
          sessionConfig: this.resolveCurrentSessionConfig(this.props),
          sessionSlug: nextSlug,
        }),
      );
    const agentIdentityChanged = slugChanged || agentTargetChanged;
    const currentSessionConfig = this.resolveCurrentSessionConfig(this.props);
    const previousSessionConfig = this.resolveCurrentSessionConfig(prevProps);
    const currentGeneratedRuntime = resolveGeneratedResultsRuntime(this, {
      ports: { readQuestionsCache: () => ({}) },
      sessionConfig: currentSessionConfig,
      sessionSlug: nextSlug,
    });
    const previousGeneratedRuntime = resolveGeneratedResultsRuntime(this, {
      ports: { readQuestionsCache: () => ({}) },
      sessionConfig: previousSessionConfig,
      sessionSlug: prevSlug,
    });
    const currentGeneratedIdentityKey = buildGeneratedResultsIdentityForHost(
      this,
      currentGeneratedRuntime,
      currentSessionConfig,
    );
    const previousGeneratedIdentityKey = buildGeneratedResultsIdentityForHost(
      { ...this, props: prevProps },
      previousGeneratedRuntime,
      previousSessionConfig,
    );
    const generatedIdentityChanged = currentGeneratedIdentityKey !== previousGeneratedIdentityKey;
    if (generatedIdentityChanged) {
      this._generatedResultsIdentityKey = currentGeneratedIdentityKey;
      this._generatedResultsRequestSeq = Number(this._generatedResultsRequestSeq || 0) + 1;
      this.clearGeneratedResultsViewerRefresh();
      this.resetGeneratedResultsAnalysis();
    }
    if (agentIdentityChanged) {
      this.handleAgentComponentDidUpdate({
        slugChanged: true,
        loginJustCompleted: !prevProps.loginComplete && this.props.loginComplete,
      });
    }
    const prevRouteUiState = resolveOnePageSessionRouteUiState(prevProps);
    const nextRouteUiState = resolveOnePageSessionRouteUiState(this.props);
    const routeUiPatch: Record<string, any> = {};
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) {
      this.clearUnsupportedAutoMintState();
    }
    closeStaleSbtGroupEditor(
      routeUiPatch,
      slugChanged,
      this.state.showEmbeddedCreateGroup,
      this.resolveCurrentSessionConfig(),
    );
    if (
      prevRouteUiState.showQuestions !== nextRouteUiState.showQuestions &&
      this.state.showQuestions !== nextRouteUiState.showQuestions
    ) {
      routeUiPatch.showQuestions = nextRouteUiState.showQuestions;
    }
    if (
      prevRouteUiState.autoOpenResults !== nextRouteUiState.autoOpenResults &&
      this.state.autoOpenResults !== nextRouteUiState.autoOpenResults
    ) {
      routeUiPatch.autoOpenResults = nextRouteUiState.autoOpenResults;
    }
    if (Object.keys(routeUiPatch).length > 0) {
      this.recordOriginalURL(buildOnePageSessionCanonicalBaseUrl(this.props));
      this.setState(routeUiPatch);
      return;
    }
    const prevDefaultSig =
      typeof this._lastDefaultFilterStateSignature === 'string'
        ? this._lastDefaultFilterStateSignature
        : serializeOnePageSessionFilterState(normalizeOnePageSessionFilterState(prevProps.defaultFilterState || {}));
    const nextDefaultFilterState = normalizeOnePageSessionFilterState(this.props.defaultFilterState || {});
    const nextDefaultSig = serializeOnePageSessionFilterState(nextDefaultFilterState);
    const currentFilterSig = serializeOnePageSessionFilterState(this.state.filterState || {});
    const defaultFilterChanged = prevDefaultSig !== nextDefaultSig;
    const shouldResyncFromDefault =
      (slugChanged || defaultFilterChanged) &&
      (slugChanged || currentFilterSig === prevDefaultSig) &&
      currentFilterSig !== nextDefaultSig;
    if (
      slugChanged ||
      (typeof prevProps.ensureLightSbtUniverse !== 'function' &&
        typeof this.props.ensureLightSbtUniverse === 'function')
    ) {
      this.kickoffLightSbtUniverseScan(this.props);
    }
    this._lastDefaultFilterStateSignature = nextDefaultSig;
    // Cancel any in-progress auto-mint countdown when session slug changes
    if (slugChanged && this._autoMintCountdownTimer) {
      clearInterval(this._autoMintCountdownTimer);
      this._autoMintCountdownTimer = null;
      this.setState({ autoMintCountdown: null, autoMintingMode: false });
    }
    if (slugChanged) this._autoMintLegacyCredentialQuery = '';
    const loginJustCompleted = !prevProps.loginComplete && this.props.loginComplete;
    const runLoginTransitionAutoMint = () => {
      if (!loginJustCompleted) return false;
      if ((this.state.autoMintTargets || []).length === 0 && this.hasAutoMintIntent()) {
        const retryTargets = this.parseAutoMintFragment();
        if (retryTargets.length > 0) {
          this.primeAutoMintTargets(retryTargets);
          return true;
        }
      }
      this.kickoffAutoMintIfNeeded();
      return false;
    };

    const showResultsOpened = !prevState.showResults && this.state.showResults;
    const showResultsVisible = !!this.state.showResults;
    const aggregatorInvalidated =
      slugChanged ||
      (this.props.isQuestionCacheReady && !prevProps.isQuestionCacheReady) ||
      resolveOnePageSessionAggregatorCacheScope(this.props) !== resolveOnePageSessionAggregatorCacheScope(prevProps) ||
      this.buildAggregatorInputSignature(this.props, this.state) !==
        this.buildAggregatorInputSignature(prevProps, prevState) ||
      prevProps.questionResponsesNonce !== this.props.questionResponsesNonce ||
      (prevProps.isResponsesCacheReady !== this.props.isResponsesCacheReady && this.props.isResponsesCacheReady);

    const maybeScheduleAggregatorRebuild = () => {
      if (!(showResultsOpened || (showResultsVisible && aggregatorInvalidated))) return;
      const nextSig = this.buildAggregatorInputSignature(this.props, this.state);
      const shouldSchedule = showResultsOpened || this._aggregatorInputSig !== nextSig;
      if (shouldSchedule) {
        this._aggregatorInputSig = nextSig;
        this.scheduleBuildAggregator(100, nextSig);
      } else {
        bumpPerfCounter('noopSkips');
      }
    };

    if (shouldResyncFromDefault) {
      this.setState({ filterState: nextDefaultFilterState });
      maybeScheduleAggregatorRebuild();
      runLoginTransitionAutoMint();
      return;
    }

    maybeScheduleAggregatorRebuild();
    if (
      showResultsOpened ||
      (showResultsVisible && (loginJustCompleted || generatedIdentityChanged || aggregatorInvalidated))
    ) {
      void this.loadGeneratedResultsArtifact();
    }
    if (showResultsVisible) {
      this.scheduleGeneratedResultsViewerRefresh();
    } else {
      this.clearGeneratedResultsViewerRefresh();
    }

    // Start automint right after login
    if (runLoginTransitionAutoMint()) {
      return;
    }

    // Reset dismissal flags when banners re-appear (batched)
    const bannerResetPatch: Record<string, any> = {};
    if (!prevState.autoMintingMode && this.state.autoMintingMode && this.state.dismissedAutoMintingBanner) {
      bannerResetPatch.dismissedAutoMintingBanner = false;
    }
    if (!prevState.needsLoginForAutoMint && this.state.needsLoginForAutoMint && this.state.dismissedLoginBanner) {
      bannerResetPatch.dismissedLoginBanner = false;
    }
    if (Object.keys(bannerResetPatch).length > 0) {
      this.setState(bannerResetPatch);
    }

    if ((this.state.autoMintTargets || []).length === 0 && this.hasAutoMintIntent()) {
      const retryTargets = this.parseAutoMintFragment();
      if (retryTargets.length > 0) {
        this.primeAutoMintTargets(retryTargets);
      }
    }

    if (!agentIdentityChanged) {
      this.handleAgentComponentDidUpdate({
        slugChanged: false,
        loginJustCompleted: !prevProps.loginComplete && this.props.loginComplete,
      });
    }
  }

  scheduleBuildAggregator(
    delayMs: any = 100,
    inputSig: any = this.buildAggregatorInputSignature(this.props, this.state),
  ) {
    if (!this.state.showResults) return;
    const nextSig = String(inputSig || '');
    const waitMs = Math.max(0, Number(delayMs) || 0);
    if (this._buildAggregatorTimer) {
      if (this._scheduledAggregatorSig === nextSig) {
        bumpPerfCounter('noopSkips');
        return;
      }
      clearTimeout(this._buildAggregatorTimer);
    }
    this._scheduledAggregatorSig = nextSig;
    this._buildAggregatorTimer = setTimeout(() => {
      this._buildAggregatorTimer = null;
      const scheduledSig = this._scheduledAggregatorSig;
      this._scheduledAggregatorSig = '';
      if (scheduledSig && scheduledSig === this._lastBuiltAggregatorInputSig) {
        bumpPerfCounter('noopSkips');
        return;
      }
      if (!this.state.showResults) {
        bumpPerfCounter('noopSkips');
        return;
      }
      this._lastBuiltAggregatorInputSig = scheduledSig || '';
      this.buildAggregator();
    }, waitMs);
  }

  getAutoHashStorageKey() {
    const slug = resolveEffectiveSlug(this.props); // '' for general
    // migrate legacy → dg: prefix
    const newKey = `dg:autoHash:${slug}`;
    const legacy = `demo:autoHash:${slug}`;
    try {
      const legacyVal = sessionStorage.getItem(legacy);
      if (legacyVal && !sessionStorage.getItem(newKey)) {
        const safeLegacyValue = sanitizeSbtAutoMintQueryForStorage(legacyVal);
        if (safeLegacyValue) sessionStorage.setItem(newKey, safeLegacyValue);
        sessionStorage.removeItem(legacy);
      }
      const currentValue = sessionStorage.getItem(newKey);
      if (currentValue) {
        const safeCurrentValue = sanitizeSbtAutoMintQueryForStorage(currentValue);
        if (safeCurrentValue) {
          if (safeCurrentValue !== currentValue) sessionStorage.setItem(newKey, safeCurrentValue);
        } else {
          sessionStorage.removeItem(newKey);
        }
      }
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
    return newKey;
  }

  getAutoMintChainId(): number {
    return (
      Number(
        this.props.sessionConfig?.networkChainId ||
          this.props.networkChainId ||
          this.props.network?.id ||
          this.props.network?.chainId ||
          0,
      ) || 0
    );
  }

  getAutoMintAttemptStorageKey(sbtAddress: any, account: any = this.props.account) {
    const normalized = String(sbtAddress || '')
      .trim()
      .toLowerCase();
    const accountLower = String(account || '')
      .trim()
      .toLowerCase();
    const chainId = this.getAutoMintChainId();
    return normalized && accountLower ? `autoMint:${accountLower}:${chainId || 'unknown'}:${normalized}` : '';
  }

  hasConsumedAutoMintAttempt(sbtAddress: any, account: any = this.props.account) {
    try {
      const key = this.getAutoMintAttemptStorageKey(sbtAddress, account);
      if (!key) return false;
      return sessionStorage.getItem(key) === 'done';
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
      return false;
    }
  }

  consumeAutoMintAttempt(sbtAddress: any, account: any = this.props.account) {
    try {
      const key = this.getAutoMintAttemptStorageKey(sbtAddress, account);
      if (!key) return;
      sessionStorage.setItem(key, 'done');
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
  }

  filterUnconsumedAutoMintTargets(targets: any = [], account: any = this.props.account) {
    return (Array.isArray(targets) ? targets : []).filter(
      (target: any) => !this.hasConsumedAutoMintAttempt(target?.sbt, account),
    );
  }

  buildAggregator = () =>
    measureSync('ce.onePageDemo.buildAggregator', () => {
      if (!this.state.showResults) return;
      bumpPerfCounter('aggregatorBuildCount');
      const applyAggregatorData = (nextMap: any, providedSig: any = '', sourceSigKey: any = '') => {
        const sig = providedSig || computeAggregatorDataSignature(nextMap);
        if (sourceSigKey) {
          this._aggregatorSourceSigKey = sourceSigKey;
        }
        if (sig === this._aggregatorDataSig) {
          bumpPerfCounter('noopSkips');
          return;
        }
        this._aggregatorDataSig = sig;
        this.setState({ aggregatorData: nextMap });
      };

      const displaySlug = resolveEffectiveSlug(this.props);
      const questionSourceSlug = resolveOnePageSessionSurveySlug(this.props);
      const cacheScope = resolveOnePageSessionAggregatorCacheScope(this.props);
      const workerCacheIdentity = resolveOnePageSessionWorkerCacheIdentity(this.props, cacheScope);
      try {
        const result = buildOnePageSessionAggregatorCacheResult({
          cacheScope,
          displaySlug,
          isQuestionCacheReady: !!this.props.isQuestionCacheReady,
          parseMemo: this._aggregatorResponseParseMemo,
          questionSourceSlug,
          readQuestionsCache: (candidateSlug) => peekCacheSync('questionsCache', candidateSlug),
          resolveQuestionPool: (candidateDisplaySlug, candidateSourceSlug) =>
            resolveLoadedPolisDemoQuestionPool({ displaySlug: candidateDisplaySlug, sourceSlug: candidateSourceSlug }),
          workerCacheIdentity,
        });
        if (result.sourceSignature === this._aggregatorSourceSigKey) {
          bumpPerfCounter('aggregatorSourceSkips');
          return;
        }
        applyAggregatorData(result.map, result.signature, result.sourceSignature);
      } catch (err) {
        demoLog.error('Error building aggregator in OnePageSession:', err);
        applyAggregatorData(
          {},
          '0:0:0',
          `${displaySlug}|${questionSourceSlug}|${cacheScope}|${workerCacheIdentity?.key || ''}|error`,
        );
      }
    });

  onSbtMintSuccess(eventOrSbtAddress: any = null) {
    const successfulSbtAddress =
      typeof eventOrSbtAddress === 'string' ? eventOrSbtAddress : eventOrSbtAddress?.detail?.sbtAddress;
    const successfulSbtKey = String(successfulSbtAddress || '')
      .trim()
      .toLowerCase();
    // The SBT can satisfy a gate that an earlier Worker token was issued without.
    noteWorkerAccessChanged();

    // Auto-close login modal and surface success state
    if (typeof this.props.toggleLoginModal === 'function') {
      try {
        this.props.toggleLoginModal(false);
      } catch (e) {
        demoLog.warn('OnePageSession: callback', e);
      }
    }
    this.setState(
      (prevState: Readonly<OnePageSession['state']>) => {
        const prevTargets = Array.isArray(prevState.autoMintTargets) ? prevState.autoMintTargets : [];
        const nextTargets = successfulSbtKey
          ? prevTargets.filter(
              (target: any) =>
                String(target?.sbt || '')
                  .trim()
                  .toLowerCase() !== successfulSbtKey,
            )
          : prevTargets;
        const autoMintComplete = nextTargets.length === 0;
        return {
          autoMintingMode: false,
          mintSuccess: autoMintComplete,
          autoMintTargets: nextTargets,
        };
      },
      () => {
        if ((this.state.autoMintTargets || []).length > 0) return;

        // Clear persisted auto-mint intent to prevent re-trigger on refresh
        try {
          sessionStorage.removeItem(this.getAutoHashStorageKey());
        } catch (e) {
          demoLog.warn('OnePageSession: fallback', e);
        }
        this._autoMintLegacyCredentialQuery = '';

        // --- NEW: Clear URL hash to remove the 'intent' from the browser address bar ---
        try {
          if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
            const url = new URL(window.location.href);
            const params = url.searchParams;
            url.hash = '';

            if (params.get('auto') === '1') {
              params.delete('auto');
              params.delete('sbt');
              params.delete('gp');
              params.delete('inv');
              Array.from(params.keys()).forEach((k: any) => {
                if (/^(sbt|gp|inv|auto)\d+$/.test(k)) params.delete(k);
              });
            }

            const qs = params.toString();
            const cleanUrl = url.pathname + (qs ? `?${qs}` : '');
            window.history.replaceState(null, '', cleanUrl);
          }
        } catch (e) {
          demoLog.warn('OnePageSession: fallback', e);
        }
      },
    );
  }

  recordOriginalURL(urlIn: any = null) {
    if (this.originalURL || typeof window === 'undefined') return;
    const nextUrl =
      typeof urlIn === 'string' && urlIn
        ? urlIn
        : `${window.location.pathname || ''}${window.location.search || ''}${window.location.hash || ''}`;
    const cleanCredentialPath = buildSbtAutoMintCredentialCleanPath(
      new URL(nextUrl || '/', window.location.origin).href,
    );
    // Section toggles restore this URL; consumed joins and interview launches must not return.
    this.originalURL = removeOnePageSessionInterviewIntent(
      removeWorkerGroupAutoJoinQuery(cleanCredentialPath || nextUrl || ''),
    );
  }

  /* =======================
   * Helpers: prefetch names for banner
   * ======================= */
  async prefetchTargetNames(targets: any) {
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) return;
    const slug = resolveEffectiveSlug(this.props);

    // 1. Try to read from cache first to save RPC calls
    let cachedNames: Record<string, string> = {};
    let cachedImages: Record<string, unknown> = {};
    try {
      const parsed = peekCacheSync<OnePageSbtCache>('sbtCache', slug, { clone: false });
      if (parsed && typeof parsed === 'object') {
        // Determine network key if available, else null
        const netId = this.props.network?.id || this.props.networkChainId;
        const netKey = netId ? String(netId) : null;

        // Helper to extract name from a specific network node
        const getNameFromNet = (nKey: any) => {
          const list = parsed[nKey]?.sbtList || {};
          for (const t of targets) {
            const addr = (t?.sbt || '').toLowerCase();
            if (!addr) continue;
            if (cachedNames[addr]) continue; // already found
            const entry = list[addr];
            const displayName = getSbtDisplayName(entry?.sbtInfo || null);
            if (displayName) {
              cachedNames[addr] = displayName;
            }
            if (entry?.sbtInfo?.image && !cachedImages[addr]) {
              cachedImages[addr] = entry.sbtInfo.image;
            }
          }
        };

        // A. If we know the network, check it first
        if (netKey && parsed[netKey]) {
          getNameFromNet(netKey);
        }

        // B. Iterate ALL keys to find any missing names.
        // This ensures we find the SBT name even if the wallet isn't connected yet
        // or if the cached data resides under a different chain ID key.
        Object.keys(parsed).forEach((k: any) => {
          if (k !== netKey) getNameFromNet(k);
        });
      }
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }

    // Set immediate cache hits to UI
    if (Object.keys(cachedNames).length > 0 || Object.keys(cachedImages).length > 0) {
      this.setState((prev: Readonly<OnePageSession['state']>) => {
        const updates: Record<string, any> = {};
        if (Object.keys(cachedNames).length > 0) {
          updates.sbtNames = { ...(prev.sbtNames || {}), ...cachedNames };
        }
        if (Object.keys(cachedImages).length > 0) {
          updates.sbtImages = { ...(prev.sbtImages || {}), ...cachedImages };
        }
        return updates;
      });
    }

    // 2. Fetch missing names via RPC
    try {
      const existing = { ...(this.state.sbtNames || {}), ...cachedNames };
      const fetchedNames: Record<string, any> = {};
      const fetchedImages: Record<string, any> = {};
      for (const t of targets) {
        const addr = (t?.sbt || '').toLowerCase();
        if (!addr || existing[addr]) continue;
        let info: any = null;
        try {
          // Use internal read provider ('none' resolves to read-only)
          info = await sbtMetadataReadsPort.getSbtMetadata('none', addr, slug);
        } catch (e) {
          demoLog.warn('OnePageSession: fallback', e);
        }
        const name = getSbtDisplayName(info) || tr('Group {address}...', { address: addr.slice(0, 6) });
        fetchedNames[addr] = name;
        if (info?.image) {
          fetchedImages[addr] = info.image;
        }
        existing[addr] = name;
      }

      if (Object.keys(fetchedNames).length > 0 || Object.keys(fetchedImages).length > 0) {
        this.setState((prev: Readonly<OnePageSession['state']>) => {
          const updates: Record<string, any> = {};
          if (Object.keys(fetchedNames).length > 0) {
            updates.sbtNames = { ...(prev.sbtNames || {}), ...fetchedNames };
          }
          if (Object.keys(fetchedImages).length > 0) {
            updates.sbtImages = { ...(prev.sbtImages || {}), ...fetchedImages };
          }
          return updates;
        });
      }
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
  }

  normalizeInviteCode(raw: any) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('inv:')) return trimmed.slice(4).trim();
    if (lower.startsWith('invite:')) return trimmed.slice(7).trim();
    return trimmed;
  }

  decodeInviteInput(raw: any) {
    const normalized = this.normalizeInviteCode(raw);
    if (!normalized) return null;
    const payload = cryptoUtils.decodeInvite(normalized);
    if (!payload) return null;
    return { ...payload, inviteCode: normalized };
  }

  /* =======================
   * Auto-mint logic
   * ======================= */

  parseAutoMintFragment() {
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) {
      this.clearUnsupportedAutoMintState();
      return [];
    }
    // Preserve deliberate legacy credential-link compatibility in component memory only.
    let sourceQuery = '';
    try {
      const currentSearch = typeof window !== 'undefined' && window.location.search ? window.location.search : '';
      const saved = sessionStorage.getItem(this.getAutoHashStorageKey()) || '';
      const identityQuery = currentSearch || saved;
      const legacyCredentialQuery = String(this._autoMintLegacyCredentialQuery || '');
      if (hasSbtAutoMintCredential(currentSearch)) {
        this._autoMintLegacyCredentialQuery = currentSearch;
        sourceQuery = currentSearch;
      } else if (
        legacyCredentialQuery &&
        sanitizeSbtAutoMintQueryForStorage(legacyCredentialQuery) === sanitizeSbtAutoMintQueryForStorage(identityQuery)
      ) {
        sourceQuery = legacyCredentialQuery;
      } else {
        sourceQuery = identityQuery;
      }
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }

    const rawQuery = sourceQuery ? sourceQuery.replace(/^[?#]/, '') : '';
    const sourceSig = rawQuery;
    if (sourceSig === this._autoMintParseSourceSig) {
      const cachedTargets = Array.isArray(this._autoMintParseCachedTargets) ? this._autoMintParseCachedTargets : [];
      const filteredTargets = this.filterUnconsumedAutoMintTargets(cachedTargets);
      if (filteredTargets.length > 0 && !this.props.loginComplete && !this.state.needsLoginForAutoMint) {
        this.setState({ needsLoginForAutoMint: true });
      }
      return filteredTargets.map((target: any) => ({ ...target }));
    }
    if (!rawQuery) {
      this._autoMintParseSourceSig = sourceSig;
      this._autoMintParseCachedTargets = [];
      return [];
    }

    const sp = new URLSearchParams(rawQuery);
    const globalAuto = sp.get('auto') === '1';

    // --- NEW: Robust Multi-Pair Parsing with Per-Target Auto Flag ---
    const pairs: any[] = [];
    const seen = new Set<string>();

    // Helper to add valid pair if it has an auto intent (global or local)
    const addIfAuto = (sbt: any, gp: any, inv: any, localAutoFlag: any) => {
      if (!sbt) return; // Only sbt is strictly required now
      if (!/^0x[0-9a-fA-F]{40}$/.test(sbt)) return;

      // If neither global 'auto=1' nor local 'autoN=1' is set,
      // we do NOT add it to the OnePageSession execution queue.
      // (It will still be picked up by SBTPage for pre-filling).
      if (!globalAuto && localAutoFlag !== '1') return;

      const safeGp = gp || ''; // Default to empty string
      const safeInv = inv || '';
      const key = `${sbt.toLowerCase()}__${safeGp}__${safeInv}`;
      if (seen.has(key)) return;
      seen.add(key);
      pairs.push({ sbt, gp: safeGp, inv: safeInv });
    };

    // 1. Check base pair (sbt/gp)
    addIfAuto(sp.get('sbt'), sp.get('gp'), sp.get('inv'), '0'); // '0' is dummy, relies on globalAuto check inside

    // 2. Check indexed pairs (sbt1/gp1/auto1, sbt2/gp2/auto2, etc.)
    for (const key of sp.keys()) {
      const match = key.match(/^sbt(\d+)$/);
      if (match) {
        const idx = match[1]; // e.g. "1"
        const sbtVal = sp.get(key);
        const gpVal = sp.get(`gp${idx}`);
        const invVal = sp.get(`inv${idx}`);
        const autoVal = sp.get(`auto${idx}`); // e.g. auto1=1
        addIfAuto(sbtVal, gpVal, invVal, autoVal);
      }
    }

    // If we have any *auto-minting* targets and not logged in, surface the login banner
    const normalizedPairs = this.filterUnconsumedAutoMintTargets(pairs.map((target: any) => ({ ...target })));

    if (normalizedPairs.length > 0 && !this.props.loginComplete && !this.state.needsLoginForAutoMint) {
      this.setState({ needsLoginForAutoMint: true });
    }

    this._autoMintParseSourceSig = sourceSig;
    // Cache the raw parsed targets so a later wallet switch can re-evaluate consumption
    // against the new account instead of permanently inheriting the prior wallet's filter.
    this._autoMintParseCachedTargets = pairs.map((target: any) => ({ ...target }));
    return normalizedPairs;
  }

  primeAutoMintTargets(targets: any) {
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) {
      this.clearUnsupportedAutoMintState();
      return;
    }
    if (!Array.isArray(targets) || targets.length === 0) return;
    this.setState({ autoMintTargets: targets }, () => {
      // Prefetch group names so banner can include them before login
      this.prefetchTargetNames(this.state.autoMintTargets);
      this.kickoffAutoMintIfNeeded();
    });
  }

  hasAutoMintIntent() {
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) return false;
    try {
      if (typeof window === 'undefined') return false;
      const hasAuto = (raw: any) => {
        const cleaned = String(raw || '').replace(/^[?#]/, '');
        if (!cleaned) return false;
        const params = new URLSearchParams(cleaned);
        if (params.get('auto') === '1') return true;
        for (const key of params.keys()) {
          if (/^auto\d+$/.test(key) && params.get(key) === '1') return true;
        }
        return false;
      };
      const search = window.location.search || '';
      if (hasAuto(search)) return true;
      if (hasAuto(this._autoMintLegacyCredentialQuery)) return true;
      const saved = sessionStorage.getItem(this.getAutoHashStorageKey()) || '';
      return hasAuto(saved);
    } catch (_) {
      return false;
    }
  }

  kickoffAutoMintIfNeeded() {
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) {
      this.clearUnsupportedAutoMintState();
      return;
    }
    const hasTargets = this.filterUnconsumedAutoMintTargets(this.state.autoMintTargets || []).length > 0;
    if (!hasTargets) return;

    // Do NOT auto-open login modal; show non-intrusive banner and wait for user
    if (!this.props.loginComplete) {
      if (!this.state.needsLoginForAutoMint) {
        this.setState({ needsLoginForAutoMint: true, dismissedLoginBanner: false });
      }
      return;
    }

    // Check if user cancelled on this page visit
    const cancelKey = 'ce:autoMintCancelled:' + (this.props.slug || 'general');
    try {
      if (sessionStorage.getItem(cancelKey)) return;
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }

    // Already counting down or minting - skip
    if (this._autoMintCountdownTimer || this.state.autoMintCountdown !== null || this.state.autoMintingMode) return;

    // Start countdown
    this.setState({ autoMintCountdown: 5, needsLoginForAutoMint: false, dismissedAutoMintingBanner: false });
    this._autoMintCountdownTimer = setInterval(() => {
      const next = (this.state.autoMintCountdown || 0) - 1;
      if (next <= 0) {
        clearInterval(this._autoMintCountdownTimer);
        this._autoMintCountdownTimer = null;
        this.setState({ autoMintCountdown: null, autoMintingMode: true }, () => {
          this.runAutoMintQueue();
        });
      } else {
        this.setState({ autoMintCountdown: next });
      }
    }, 1000);
  }

  // Await sufficient balance for gas if possible; otherwise skip (non-blocking UX)
  async waitForSufficientBalance(
    address: any,
    minimumBalanceWei: any,
    timeoutMs: any = 45000,
    pollIntervalMs: any = 2000,
  ) {
    try {
      const minBN = ethers.BigNumber.from(minimumBalanceWei || 0);
      if (!address || minBN.isZero()) {
        return true;
      }
      const readBalance = hasNativeBalanceReader() ? getNativeBalance : null;
      if (!readBalance) {
        return false;
      }

      // Group-aware read: rely on the session balance domain (no ad-hoc provider instantiation)
      const slug = resolveEffectiveSlug(this.props);
      const getBalance = async (): Promise<SessionBalance> => {
        try {
          return (await readBalance(address, slug)) || ethers.BigNumber.from(0);
        } catch {
          return ethers.BigNumber.from(0);
        }
      };

      const deadline = Date.now() + Number(timeoutMs || 0);
      let bal = await getBalance();
      if (bal.gte(minBN)) return true;

      while (Date.now() < deadline) {
        await new Promise((r: any) => setTimeout(r, pollIntervalMs || 0));
        try {
          bal = await getBalance();
        } catch (_) {
          continue;
        }
        if (bal.gte(minBN)) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  refreshSbtAfterMint(sbtAddress: any) {
    if (!sbtAddress) return;
    try {
      const slug = resolveEffectiveSlug(this.props);
      const result = this.props.refreshSbtData && this.props.refreshSbtData(sbtAddress, slug);
      if (result && typeof result.then === 'function') {
        result.catch((e: any) => {
          demoLog.warn('OnePageSession: fallback', e);
        });
      }
    } catch (e) {
      demoLog.warn('OnePageSession: callback', e);
    }
  }

  handleFilterChange = (newFilterState: any) => {
    // Requirement: Internal Updates: Update local state WITHOUT modifying the URL.
    const nextFilterState = normalizeOnePageSessionFilterState(newFilterState || {});
    const nextSig = serializeOnePageSessionFilterState(nextFilterState);
    const currentSig = serializeOnePageSessionFilterState(this.state.filterState || {});
    if (nextSig === currentSig) return;
    this.setState({ filterState: nextFilterState });
  };

  /* =======================
   * Core auto-mint queue, generalized
   * ======================= */
  async runAutoMintQueue() {
    if (!sessionSupportsOnChainSbt(this.resolveCurrentSessionConfig())) {
      this.clearUnsupportedAutoMintState();
      return;
    }
    const statuses = { ...(this.state.autoMintStatuses || {}) };
    const autoMintAccount = normalizeAutoMintAccount(this.props.account);
    const autoMintProvider = this.props.provider;
    const targets = this.filterUnconsumedAutoMintTargets(this.state.autoMintTargets || [], autoMintAccount).map(
      (target: any) => ({ ...target, autoMintAccount }),
    );
    const mintChainId = this.getAutoMintChainId();
    const currentSlug = resolveEffectiveSlug(this.props); // use effective slug ('' for general)
    const queuedNameUpdates: Record<string, any> = {};
    const queuedImageUpdates: Record<string, any> = {};
    let statusVersion = 0;
    let lastFlushedStatusVersion = -1;

    const flushUiState = (includeStatuses: any = false) => {
      const hasNameUpdates = Object.keys(queuedNameUpdates).length > 0;
      const hasImageUpdates = Object.keys(queuedImageUpdates).length > 0;
      const shouldFlushStatuses = includeStatuses && statusVersion !== lastFlushedStatusVersion;
      if (!shouldFlushStatuses && !hasNameUpdates && !hasImageUpdates) return;
      if (shouldFlushStatuses) {
        lastFlushedStatusVersion = statusVersion;
      }

      const namePatch = { ...queuedNameUpdates };
      const imagePatch = { ...queuedImageUpdates };
      Object.keys(queuedNameUpdates).forEach((k: any) => {
        delete queuedNameUpdates[k];
      });
      Object.keys(queuedImageUpdates).forEach((k: any) => {
        delete queuedImageUpdates[k];
      });

      this.setState((prev: Readonly<OnePageSession['state']>) => {
        const updates: Record<string, any> = {};
        if (shouldFlushStatuses) {
          updates.autoMintStatuses = { ...statuses };
        }
        if (hasNameUpdates) {
          updates.sbtNames = { ...(prev.sbtNames || {}), ...namePatch };
        }
        if (hasImageUpdates) {
          updates.sbtImages = { ...(prev.sbtImages || {}), ...imagePatch };
        }
        return Object.keys(updates).length > 0 ? updates : null;
      });
    };

    const queueSbtMetadata = (sbtKey: any, name: any, image: any) => {
      const safeKey = String(sbtKey || '').toLowerCase();
      if (!safeKey) return;
      if (name && !queuedNameUpdates[safeKey]) {
        queuedNameUpdates[safeKey] = name;
      }
      if (image && !queuedImageUpdates[safeKey]) {
        queuedImageUpdates[safeKey] = image;
      }
    };

    const updateStatus = (sbtKey: any, nextStatus: any) => {
      const safeKey = String(sbtKey || '').toLowerCase();
      if (!safeKey || !nextStatus) return;
      const prevStatus = statuses[safeKey] || {};
      if (
        prevStatus.status === nextStatus.status &&
        prevStatus.name === nextStatus.name &&
        String(prevStatus.error || '') === String(nextStatus.error || '')
      ) {
        return;
      }
      statuses[safeKey] = nextStatus;
      statusVersion += 1;
      flushUiState(true);
    };

    const MIN_BALANCE_WEI = ethers.utils.parseEther('0.00002');
    const WAIT_TIMEOUT_MS = 45000;
    const WAIT_POLL_MS = 2000;

    // Prepare list of caches to scan (Current -> General -> All Others)
    const slugsToCheck: any = new Set([currentSlug, '']);
    try {
      getAllSessionSlugs().forEach((s: any) => {
        if (s != null) slugsToCheck.add(s);
      });
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }

    for (const t of targets) {
      const sbtAddr = t.sbt;
      const sbtKey = sbtAddr.toLowerCase();
      const queuedAccount = t.autoMintAccount;
      const queuedAccountIsCurrent = () =>
        !!queuedAccount &&
        normalizeAutoMintAccount(this.props.account) === queuedAccount &&
        this.getAutoMintChainId() === mintChainId;

      if (this.hasConsumedAutoMintAttempt(sbtAddr, queuedAccount)) {
        continue;
      }

      // Default banner entry (pending)
      let sbtName = 'Group';
      let path = 'unknown';
      let invitePayload: any = null;
      let sbtInfo: any = null;

      try {
        // 1. CACHE LOOKUP (Scan all groups)
        // We look for a cache entry that has 'sbtInfo' AND 'tokenURI' to ensure it's complete enough for minting.
        for (const s of slugsToCheck) {
          try {
            const parsed = peekCacheSync<OnePageSbtCache>('sbtCache', s, { clone: false });
            if (!parsed || typeof parsed !== 'object') continue;
            // The same address on another chain is a different collection.
            for (const netKey of Object.keys(parsed)) {
              if (String(netKey) !== String(mintChainId)) continue;
              const entry = parsed[netKey]?.sbtList?.[sbtKey];
              // Must have tokenURI to be considered a valid hit for minting flows
              if (entry?.sbtInfo && entry.sbtInfo.tokenURI) {
                sbtInfo = entry.sbtInfo;
                break;
              }
            }
          } catch (e) {
            demoLog.warn('OnePageSession: fallback', e);
          }

          if (sbtInfo) break; // Found it, stop scanning slugs
        }

        // 2. NETWORK FALLBACK (Last Resort)
        if (!sbtInfo) {
          // 'none' provider = read-only RPC
          sbtInfo = await sbtMetadataReadsPort.getSbtMetadata('none', sbtAddr, currentSlug);
        }

        if (!queuedAccountIsCurrent()) {
          updateStatus(sbtKey, { status: 'info', name: tr('Skipped (wallet changed)') });
          continue;
        }

        // 3. PREFLIGHT CHECKS
        sbtName = getSbtDisplayName(sbtInfo) || tr('Group');
        // Queue banner visuals to flush with status updates (batched to reduce render bursts)
        queueSbtMetadata(sbtKey, sbtName, sbtInfo?.image);

        // Check if user already owns this SBT (from local cache; DG-scoped key)
        let alreadyOwned = false;
        try {
          const acctLower = queuedAccount;
          if (acctLower) {
            const normalizeAddressCountMap = (value: any = null) => {
              const out: Record<string, any> = {};
              Object.entries(value || {}).forEach(([addrRaw, countRaw]: any) => {
                const addr = String(addrRaw || '')
                  .toLowerCase()
                  .trim();
                if (!addr) return;
                const count = Math.max(0, Math.floor(Number(countRaw || 0)));
                if (count <= 0) return;
                out[addr] = count;
              });
              return out;
            };
            for (const s of slugsToCheck) {
              const parsed = peekCacheSync<OnePageSbtCache>('sbtCache', s, { clone: false });
              if (!parsed || typeof parsed !== 'object') continue;
              for (const netKey of Object.keys(parsed)) {
                if (String(netKey) !== String(mintChainId)) continue;
                const entry = parsed[netKey]?.sbtList?.[sbtKey];
                if (entry) {
                  const checkpointBackedPartialCounts =
                    entry?.countsLoaded !== true &&
                    !!entry?.countsScanCheckpoint &&
                    typeof entry.countsScanCheckpoint === 'object';
                  const mintedCountMap = normalizeAddressCountMap(entry.mintedCountByAddress);
                  const burnedCountMap = normalizeAddressCountMap(entry.burnedCountByAddress);
                  if (
                    !checkpointBackedPartialCounts &&
                    (Object.keys(mintedCountMap).length > 0 || Object.keys(burnedCountMap).length > 0)
                  ) {
                    if (Number(mintedCountMap[acctLower] || 0) > Number(burnedCountMap[acctLower] || 0)) {
                      alreadyOwned = true;
                      break;
                    }
                    continue;
                  }
                  if (checkpointBackedPartialCounts) {
                    continue;
                  }
                  const minted = Array.isArray(entry.mintedAddresses) ? entry.mintedAddresses : [];
                  const burned = Array.isArray(entry.burnedAddresses) ? entry.burnedAddresses : [];
                  if (minted.includes(acctLower) && !burned.includes(acctLower)) {
                    alreadyOwned = true;
                    break;
                  }
                }
              }
              if (alreadyOwned) break;
            }
          }
        } catch (e) {
          demoLog.warn('OnePageSession: fallback', e);
        }

        if (alreadyOwned) {
          this.consumeAutoMintAttempt(sbtAddr, queuedAccount);
          updateStatus(sbtKey, { status: 'success', name: tr('Group Already Joined') });
          this.onSbtMintSuccess(sbtAddr);
          continue; // do not attempt to mint again
        }

        // Announce intent
        updateStatus(sbtKey, { status: 'pending', name: tr('Joining Group: {group}', { group: sbtName }) });

        // Runtime detection: public vs unlimited vs limited vs invite
        if (t.inv) {
          invitePayload = this.decodeInviteInput(t.inv);
          if (!invitePayload) throw new Error(tr('Invalid invite code'));
          path = 'invite';
        } else {
          const gph = await sbtMetadataReadsPort.getGroupPasswordHash('none', sbtAddr, currentSlug);
          // null means the read failed: the group may still have a password, so it is only treated as open
          // when the metadata says so.
          const gphUnreadable = gph == null;
          const hasGroupPassword = !gphUnreadable && gph !== ethers.constants.HashZero;
          const mayHaveGroupPassword = gphUnreadable && !isKnownOpenSbt(sbtInfo);

          let isPublic = false;
          if (sbtInfo && typeof sbtInfo.hasPasswordMint === 'boolean') {
            isPublic = !sbtInfo.hasPasswordMint;
          } else {
            // Fallback: Use password presence as heuristic if metadata flag missing
            if (!t.gp) isPublic = true;
          }
          if (hasGroupPassword || mayHaveGroupPassword) isPublic = false;

          if (isPublic) {
            path = 'public';
          } else {
            // Password required paths
            if (!t.gp) {
              throw mayHaveGroupPassword
                ? createGroupPasswordHashUnreadableError()
                : new Error(tr('Password required for this group'));
            }

            let maxTokensLimit: any = null;
            try {
              const rawMax = sbtInfo?.maxTokens;
              if (rawMax !== undefined && rawMax !== null && rawMax !== '' && rawMax !== '0') {
                maxTokensLimit = ethers.BigNumber.from(rawMax);
              }
            } catch (_) {
              maxTokensLimit = null;
            }
            if (maxTokensLimit === null && hasGroupPassword) {
              try {
                const onchainInfo = await sbtMetadataReadsPort.getSbtMetadata('none', sbtAddr, currentSlug);
                const rawMax = onchainInfo?.maxTokens;
                if (rawMax !== undefined && rawMax !== null && rawMax !== '' && rawMax !== '0') {
                  maxTokensLimit = ethers.BigNumber.from(rawMax);
                }
              } catch (_) {
                maxTokensLimit = null;
              }
            }
            const isLimitedByMax = !!maxTokensLimit && !maxTokensLimit.isZero();

            if (isLimitedByMax) {
              path = 'invite';
              invitePayload = this.decodeInviteInput(t.gp);
              if (!invitePayload) throw new Error(tr('Invite code required for this group'));
            } else if (hasGroupPassword) {
              // The tx phase checks the password with the same slow derivation that signs.
              path = 'unlimited';
            } else if (gphUnreadable) {
              throw createGroupPasswordHashUnreadableError();
            } else {
              throw new Error(tr('Invite code required for this group'));
            }
          }
        }
      } catch (e: any) {
        // Preflight/read-only error: log diagnostic but do NOT mark as "failed" in UI. A password check that could
        // not be read is the exception: marked failed, its banner offers Retry (the target was not consumed).
        updateStatus(sbtKey, {
          status: isGroupPasswordUnverifiableError(e) ? 'failed' : 'info',
          name: tr('Skipped (read error)'),
          error: getErrorMessage(e, tr('Read error')),
        });
        continue;
      }

      // TX PHASE WITH BALANCE GATE
      const userAddr = queuedAccount;
      try {
        // i18n-ignore: matched by the catch below, never shown
        if (!userAddr) throw new Error('Wallet not connected');
        if (!queuedAccountIsCurrent()) {
          updateStatus(sbtKey, { status: 'info', name: tr('Skipped (wallet changed)') });
          continue;
        }

        // Gate before ANY gas-spending tx
        const hasFundsFirst = await this.waitForSufficientBalance(
          userAddr,
          MIN_BALANCE_WEI,
          WAIT_TIMEOUT_MS,
          WAIT_POLL_MS,
        );
        if (!hasFundsFirst) {
          updateStatus(sbtKey, { status: 'info', name: tr('Skipped (no gas funds arrived in time)') });
          continue;
        }
        if (!queuedAccountIsCurrent()) {
          updateStatus(sbtKey, { status: 'info', name: tr('Skipped (wallet changed)') });
          continue;
        }

        if (path === 'public') {
          await sbtMintExecutionPort.claim(autoMintProvider, sbtAddr, mintChainId);
          this.consumeAutoMintAttempt(sbtAddr, userAddr);
          updateStatus(sbtKey, { status: 'success', name: tr('Joined: {group}', { group: sbtName || tr('Group') }) });
          this.onSbtMintSuccess(sbtAddr);
        } else if (path === 'invite') {
          const payload = invitePayload;
          if (
            !payload ||
            String(payload.chainId) !== String(mintChainId) ||
            String(payload.sbtAddress).toLowerCase() !== sbtKey
          ) {
            // i18n-ignore: matched by the catch below, never shown
            throw new Error('Invite code does not match this collection and chain');
          }
          // i18n-ignore: matched by the catch below (includes)
          if (!queuedAccountIsCurrent()) throw new Error('Wallet changed during auto-join');
          await sbtMintExecutionPort.claimWithInvite(
            autoMintProvider,
            sbtAddr,
            String(payload.nonce),
            String(payload.signature),
            mintChainId,
          );
          this.consumeAutoMintAttempt(sbtAddr, userAddr);
          updateStatus(sbtKey, { status: 'success', name: tr('Joined: {group}', { group: sbtName || tr('Group') }) });
          this.onSbtMintSuccess(sbtAddr);
        } else if (path === 'unlimited') {
          updateStatus(sbtKey, { status: 'pending', name: tr('Checking password: {group}', { group: sbtName }) });
          await this.mintUnlimitedSBTWithGroupPassword(sbtAddr, t.gp, userAddr, autoMintProvider, () =>
            updateStatus(sbtKey, { status: 'pending', name: tr('Joining Group: {group}', { group: sbtName }) }),
          );
          this.consumeAutoMintAttempt(sbtAddr, userAddr);
          updateStatus(sbtKey, { status: 'success', name: tr('Joined: {group}', { group: sbtName || tr('Group') }) });
          this.onSbtMintSuccess(sbtAddr);
        } else {
          updateStatus(sbtKey, { status: 'info', name: tr('Skipped (unknown path)') });
        }
      } catch (e: any) {
        const msg = (getErrorMessage(e, String(e || '')) || String(e || '')).toLowerCase();
        // A wrong password, or a check that cannot run here (no WebCrypto), gets its own message.
        const groupPasswordFailure = resolveSbtGroupPasswordFailureMessage(e);

        if (msg.includes('wallet changed during auto-join')) {
          updateStatus(sbtKey, { status: 'info', name: tr('Skipped (wallet changed)') });
        } else if (groupPasswordFailure) {
          updateStatus(sbtKey, { status: 'failed', name: tr('Join Failed'), error: groupPasswordFailure });
        } else if (msg.includes('already owns') || msg.includes('already joined') || msg.includes('user already has')) {
          // Graceful handling of "already owned" revert
          this.consumeAutoMintAttempt(sbtAddr, userAddr);
          updateStatus(sbtKey, { status: 'success', name: tr('Group Already Joined') });
          this.onSbtMintSuccess(sbtAddr);
        } else if (msg.includes('minting ended') || msg.includes('minting has ended')) {
          updateStatus(sbtKey, {
            status: 'failed',
            name: tr('Join Failed'),
            error: `${t('minting')} period has ended`,
          });
        } else if (msg.includes('max tokens') || msg.includes('limit reached')) {
          // i18n-ignore: isTerminalAutoMintError matches this error by its words
          updateStatus(sbtKey, { status: 'failed', name: tr('Join Failed'), error: 'Group limit reached' });
        } else {
          updateStatus(sbtKey, {
            status: 'failed',
            name: tr('Join Failed'),
            error: tr('Join failed. Verify the credential and network, then retry.'),
          });
        }
      }

      if (statuses[sbtKey]?.status === 'success') {
        this.refreshSbtAfterMint(sbtAddr);
      }
      flushUiState(true);
    }

    flushUiState(true);
    this.setState({ autoMintingMode: false });
  }

  /* =======================
   * Unlimited helper (used by queue and can be used manually)
   * ======================= */
  async mintUnlimitedSBTWithGroupPassword(
    sbtAddress: any,
    groupPassword: any,
    expectedAccount: any = this.props.account,
    provider: any = this.props.provider,
    onPasswordAccepted: () => void = () => {},
  ) {
    if (!this.props.loginComplete) {
      this.props.toggleLoginModal(true);
      // i18n-ignore: matched by the join queue's catch, never shown
      throw new Error(`Please connect your ${t('walletLower')} first.`);
    }

    const pw = cryptoUtils.normalizeGroupPasswordInput(groupPassword);
    if (!pw) {
      // i18n-ignore: matched by the join queue's catch, never shown
      throw new Error('Group password is required.');
    }
    const mintChainId = this.getAutoMintChainId();
    const normalizedExpectedAccount = normalizeAutoMintAccount(expectedAccount);
    const assertExpectedAccountCurrent = () => {
      if (
        !normalizedExpectedAccount ||
        normalizeAutoMintAccount(this.props.account) !== normalizedExpectedAccount ||
        this.getAutoMintChainId() !== mintChainId
      ) {
        // i18n-ignore: matched by the join queue's catch (includes)
        throw new Error('Wallet changed during auto-join');
      }
    };
    assertExpectedAccountCurrent();

    const onchain = await sbtMetadataReadsPort.getGroupPasswordHash(
      'none',
      sbtAddress,
      resolveEffectiveSlug(this.props),
    );

    // One slow derivation checks the password against the on-chain hash and signs the claim;
    // a wrong password throws a group-password mismatch error before anything is sent. A failed
    // read (null) and a group without a password (zero hash) stop signing with their own messages.
    const sig = await sbtGroupMintAuthorizationPort.signGroupMintAuthorization({
      password: pw,
      sbtAddress,
      userAddress: normalizedExpectedAccount,
      chainId: mintChainId,
      groupPasswordHash: onchain ?? '',
    });
    onPasswordAccepted();
    assertExpectedAccountCurrent();

    this.setState({ mintingStatus: 'pending', lastTransactionType: 'mint' });
    const tx = await sbtMintExecutionPort.mintWithGroupSignature(provider, sbtAddress, String(sig || ''), mintChainId);

    this.setState({
      mintingStatus: 'success',
      transactionHash: tx.transactionHash,
      lastTransactionType: 'mint',
      lastMintTxHash: tx.transactionHash,
    });
  }

  handleOpenResults() {
    this.recordOriginalURL();

    const scrollQuestionsIntoView = () => {
      const el = this.questionsSectionRef && this.questionsSectionRef.current;
      if (el && typeof el.scrollIntoView === 'function') {
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (_) {
          try {
            window.scrollTo(0, el.offsetTop || 0);
          } catch (e) {
            demoLog.warn('OnePageSession: fallback', e);
          }
        }
      }
    };

    const slug = resolveEffectiveSlug(this.props); // keep group in URL

    this.setState({ showQuestions: true, autoOpenResults: false }, () => {
      scrollQuestionsIntoView();
      try {
        const nextUrl = new URL(window.location.href);
        nextUrl.pathname = buildOnePageSessionRawResultsRoute(this.props);
        nextUrl.searchParams.delete('sessionSlug');
        nextUrl.searchParams.delete('s');
        if (slug) {
          nextUrl.searchParams.set('session', slug);
        } else {
          nextUrl.searchParams.delete('session');
        }
        window.history.pushState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      } catch (e) {
        demoLog.warn('OnePageSession: fallback', e);
      }
      if (this._autoOpenResultsTimer) {
        clearTimeout(this._autoOpenResultsTimer);
      }
      this._autoOpenResultsTimer = setTimeout(() => {
        this._autoOpenResultsTimer = null;
        this.setState({ autoOpenResults: true });
      }, 0);
    });
  }

  handleResultsModalClose() {
    this.setState({ autoOpenResults: false }, () => this.resetDemoURL());
  }

  handleCorpusAtlasIssueOpen(nodeId: any, riskMatrixRestoreState: RiskMatrixRestoreState | null = null) {
    const normalizedNodeId = String(nodeId || '').trim();
    if (!normalizedNodeId) return;

    this.setState((prevState: Readonly<OnePageSession['state']>) => ({
      embeddedAtlasNodeId: normalizedNodeId,
      embeddedAtlasReturnState: prevState.embeddedAtlasReturnState || {
        showResults: prevState.showResults,
        resultsViewMode: prevState.resultsViewMode,
        riskMatrixRestoreState: riskMatrixRestoreState || null,
      },
      showResults: true,
      resultsViewMode: 'debateAtlas',
    }));
  }

  handleCorpusViewerLoadStateChange(nextLoadState: any = DEFAULT_CORPUS_VIEWER_LOAD_STATE) {
    this.setState((previousState: Readonly<OnePageSession['state']>) => {
      const currentLoadState = previousState.corpusViewerLoadState || DEFAULT_CORPUS_VIEWER_LOAD_STATE;
      const resolvedNextState = {
        ...DEFAULT_CORPUS_VIEWER_LOAD_STATE,
        ...(nextLoadState || {}),
      };

      if (
        currentLoadState.activeCorpusKey === resolvedNextState.activeCorpusKey &&
        currentLoadState.activeCorpusLabel === resolvedNextState.activeCorpusLabel &&
        currentLoadState.loadStatus === resolvedNextState.loadStatus &&
        currentLoadState.loadButtonLabel === resolvedNextState.loadButtonLabel &&
        currentLoadState.disableLoadButton === resolvedNextState.disableLoadButton &&
        currentLoadState.error === resolvedNextState.error
      ) {
        return null;
      }

      return {
        corpusViewerLoadState: resolvedNextState,
      };
    });
  }

  handleLoadFullCorpusClick(event: any) {
    if (event?.stopPropagation) event.stopPropagation();
    this.setState((previousState: Readonly<OnePageSession['state']>) => ({
      corpusViewerLoadRequestNonce: Number(previousState.corpusViewerLoadRequestNonce || 0) + 1,
    }));
  }

  // An atlas link (/atlas?session=…) lands here: Results open on the atlas, at
  // its node when one is named, and the address bar keeps the session's own URL.
  openRequestedAtlas() {
    try {
      const url = new URL(window.location.href);
      const requested = url.searchParams.get('atlas');
      if (requested === null) return;
      url.searchParams.delete('atlas');
      window.history.replaceState(window.history.state, '', url.toString());
      this.openAtlas(requested && requested !== '1' ? requested : null);
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
  }

  openAtlas(nodeId: string | null) {
    this._pendingReportScroll = true;
    this._pendingReportScrollIntent = '';
    this.setState(
      { showResults: true, resultsViewMode: 'debateAtlas', requestedAtlasNodeId: nodeId },
      this.scrollPendingReportIntoView,
    );
  }

  // A link's ?open= opens one section once and leaves the address; the Report and atlas open as their own links do.
  openRequestedSection() {
    try {
      const link = readOnePageSessionOpenLink(window.location);
      if (!link) return;
      const url = new URL(window.location.href);
      url.search = link.search;
      // The address may now be bare; the mark keeps the event entry redirect from reading it as its own link.
      window.history.replaceState({ ...window.history.state, [SESSION_LINK_HANDLED_STATE]: true }, '', url.toString());
      if (link.section === 'report') {
        this.setState({ resultsViewMode: 'polis' }, () => this.viewSessionResults());
      } else if (link.section === 'atlas') {
        this.openAtlas(null);
      } else if (link.section === 'groups') {
        this._pendingSectionScroll = 'groups';
        this.setState({ showGroups: true, requestedGroupId: link.groupId }, this.scrollRequestedSectionIntoView);
      } else if (link.section) {
        this._pendingSectionScroll = 'context';
        this.setState(
          { showDocuments: true, requestedSessionAgent: link.section === 'agent' },
          this.scrollRequestedSectionIntoView,
        );
      }
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
  }

  // The section may mount later (Groups loads apart, Context waits for its content), so its ref scrolls to it then.
  scrollRequestedSectionIntoView = () => {
    const target = this._sectionElements?.[this._pendingSectionScroll];
    if (typeof target?.scrollIntoView !== 'function') return;
    this._pendingSectionScroll = '';
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  setContextSectionRef = (target: HTMLElement | null) => {
    this._sectionElements = { ...this._sectionElements, context: target };
    this.scrollRequestedSectionIntoView();
  };

  setGroupsSectionRef = (target: HTMLElement | null) => {
    this._sectionElements = { ...this._sectionElements, groups: target };
    this.scrollRequestedSectionIntoView();
  };

  handleSessionAgentRequestHandled = () => {
    if (this.state.requestedSessionAgent) this.setState({ requestedSessionAgent: false });
  };

  handleRequestedGroupHandled = () => {
    if (this.state.requestedGroupId) this.setState({ requestedGroupId: '' });
  };

  // A built risk matrix's note opens its atlas topic as an atlas link does.
  handleRequestedAtlasNodeOpen = (nodeId: string) => {
    this.setState({ showResults: true, resultsViewMode: 'debateAtlas', requestedAtlasNodeId: nodeId });
  };

  handleRequestedAtlasNodeClose = () => {
    if (this.state.requestedAtlasNodeId) this.setState({ requestedAtlasNodeId: null });
  };

  handleEmbeddedAtlasModalClose() {
    this.setState((prevState: Readonly<OnePageSession['state']>) => {
      const returnState = prevState.embeddedAtlasReturnState;
      return {
        embeddedAtlasNodeId: null,
        embeddedAtlasReturnState: null,
        riskMatrixRestoreState:
          returnState?.resultsViewMode === 'riskMatrix' ? returnState?.riskMatrixRestoreState || null : null,
        showResults: returnState ? returnState.showResults : prevState.showResults,
        resultsViewMode: returnState?.resultsViewMode || prevState.resultsViewMode,
      };
    });
  }

  handleRiskMatrixRestoreApplied() {
    if (!this.state.riskMatrixRestoreState) return;
    this.setState({ riskMatrixRestoreState: null });
  }

  resetDemoURL() {
    if (this.hasAutoMintIntent() && !this.state.mintSuccess) return;
    if (readWorkerGroupAutoJoinId(window.location.search)) return;
    this.recordOriginalURL();

    const fallbackURL = buildOnePageSessionCanonicalBaseUrl(this.props);

    try {
      // A handled link's mark stays with its entry, which may be left bare (see openRequestedSection).
      const handled = window.history.state?.[SESSION_LINK_HANDLED_STATE] === true;
      window.history.replaceState(
        handled ? { [SESSION_LINK_HANDLED_STATE]: true } : {},
        '',
        this.originalURL || fallbackURL,
      );
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
  }

  toggleQuestions() {
    this.setState(
      (prevState: Readonly<OnePageSession['state']>) => ({ showQuestions: !prevState.showQuestions }),
      () => {
        if (!this.state.showQuestions) {
          this.setState({ autoOpenResults: false });
        }
        this.resetDemoURL();
      },
    );
  }

  viewSessionGroups = () => {
    this.setState({ showGroups: true }, () =>
      document.getElementById(SESSION_GROUPS_SECTION_ID)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
    );
  };

  toggleGroups() {
    if (this._pendingSectionScroll === 'groups') this._pendingSectionScroll = '';
    this.setState(
      (prevState: Readonly<OnePageSession['state']>) => ({ showGroups: !prevState.showGroups, requestedGroupId: '' }),
      () => this.resetDemoURL(),
    );
  }

  toggleEmbeddedCreateGroup(event: any) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.setState((prevState: Readonly<OnePageSession['state']>) => ({
      showEmbeddedCreateGroup: !prevState.showEmbeddedCreateGroup,
    }));
  }

  navigateToInternalPath(target: any) {
    const normalizedTarget = String(target || '').trim();
    if (!normalizedTarget) return;

    const basePath = readPublicUrlBasePath();
    const internalTarget = `${basePath}${normalizedTarget.startsWith('/') ? normalizedTarget : `/${normalizedTarget}`}`;

    if (typeof this.props.navigate === 'function') {
      this.props.navigate(internalTarget);
      return;
    }

    if (this.props.history && typeof this.props.history.push === 'function') {
      this.props.history.push(internalTarget);
      return;
    }

    if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
      try {
        window.history.pushState({}, '', internalTarget);
        if (typeof window.dispatchEvent === 'function') {
          const navEvent =
            typeof PopStateEvent === 'function'
              ? new PopStateEvent('popstate', { state: window.history.state })
              : new Event('popstate');
          window.dispatchEvent(navEvent);
        }
        return;
      } catch (e) {
        demoLog.warn('OnePageSession: fallback', e);
      }
    }

    if (typeof window !== 'undefined' && window.location) {
      window.location.assign(internalTarget);
    }
  }

  handleGroupsViewAll(event: any) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.navigateToInternalPath(sbtsListPath());
  }

  handlePileSubmitRailVisibilityChange(visible: any) {
    const nextVisible = !!visible;
    this.setState((prevState: Readonly<OnePageSession['state']>) =>
      prevState.pileSubmitRailVisible === nextVisible ? null : { pileSubmitRailVisible: nextVisible },
    );
  }

  toggleGroupsAbout() {
    this.setState((prevState: Readonly<OnePageSession['state']>) => ({ showGroupsAbout: !prevState.showGroupsAbout }));
  }

  isCurrentReportNavigation = (intent: string) =>
    intent === this._reportNavigationKey && readOnePageSessionReportIntent(this.props) === intent;

  handleReportNavigation = () => {
    const intent = readOnePageSessionReportIntent(this.props);
    if (!intent) {
      if (this._reportNavigationKey) this._pendingReportScroll = false;
      this._reportNavigationKey = '';
      return;
    }
    if (intent === this._reportNavigationKey) return;
    this._reportNavigationKey = intent;
    this.setState({ resultsViewMode: 'polis' }, () => {
      // Another hash/session navigation can supersede this request before React commits.
      if (this.isCurrentReportNavigation(intent)) this.viewSessionResults(intent);
    });
  };

  scrollPendingReportIntoView = () => {
    if (this._pendingReportScrollIntent && !this.isCurrentReportNavigation(this._pendingReportScrollIntent)) {
      this._pendingReportScroll = false;
      return;
    }
    const target = this.resultsSectionRef.current;
    if (!this._pendingReportScroll || typeof target?.scrollIntoView !== 'function') return;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this._pendingReportScroll = false;
  };

  setResultsSectionRef = (target: HTMLElement | null) => {
    this.resultsSectionRef.current = target;
    this.scrollPendingReportIntoView();
  };

  viewSessionResults(reportIntent = '') {
    this._pendingReportScroll = true;
    this._pendingReportScrollIntent = reportIntent;
    this.setState(
      () =>
        reportIntent && !this.isCurrentReportNavigation(reportIntent)
          ? null
          : { showResults: true, autoOpenResults: false },
      this.scrollPendingReportIntoView,
    );
  }

  toggleResults() {
    this.setState(
      (prevState: Readonly<OnePageSession['state']>) => ({ showResults: !prevState.showResults }),
      () => this.resetDemoURL(),
    );
  }

  toggleDocuments() {
    if (this._pendingSectionScroll === 'context') this._pendingSectionScroll = '';
    this.setState((prevState: Readonly<OnePageSession['state']>) => ({
      showDocuments: !prevState.showDocuments,
      requestedSessionAgent: false,
    }));
  }

  toggleResultsAbout() {
    this.setState((prevState: Readonly<OnePageSession['state']>) => ({
      showResultsAbout: !prevState.showResultsAbout,
    }));
  }

  /* =======================
   * Dismiss handlers (for “X” buttons)
   * ======================= */
  dismissLoginBanner() {
    this.setState({ dismissedLoginBanner: true });
  }
  dismissAutoMintingBanner() {
    this.setState({ dismissedAutoMintingBanner: true });
  }
  cancelAutoMintCountdown() {
    if (this._autoMintCountdownTimer) {
      clearInterval(this._autoMintCountdownTimer);
      this._autoMintCountdownTimer = null;
    }
    const cancelKey = 'ce:autoMintCancelled:' + (this.props.slug || 'general');
    try {
      sessionStorage.setItem(cancelKey, '1');
    } catch (e) {
      demoLog.warn('OnePageSession: fallback', e);
    }
    this.setState({ autoMintCountdown: null, autoMintingMode: false, dismissedAutoMintingBanner: true });
  }
  dismissStatusItem(addrKey: any) {
    const key = (addrKey || '').toLowerCase();
    this.setState((prev: Readonly<OnePageSession['state']>) => ({
      dismissedStatusItems: { ...(prev.dismissedStatusItems || {}), [key]: true },
    }));
  }

  toggleStatusImagePreview(addrKey: any) {
    const key = (addrKey || '').toLowerCase();
    this.setState((prev: Readonly<OnePageSession['state']>) => ({
      expandedImages: {
        ...prev.expandedImages,
        [key]: !prev.expandedImages[key],
      },
    }));
  }

  /* =======================
   * View All Questions handler + smooth scroll
   * ======================= */
  handleViewAllQuestionsClick() {
    this.setState({ showQuestions: true }, () => {
      const el = this.questionsSectionRef && this.questionsSectionRef.current;
      if (el && typeof el.scrollIntoView === 'function') {
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (_) {
          try {
            window.scrollTo(0, el.offsetTop || 0);
          } catch (e) {
            demoLog.warn('OnePageSession: fallback', e);
          }
        }
      }
    });
  }

  render() {
    bumpPerfCounter('renderCount');
    const {
      slug,
      sessionName,
      sessionHeader,
      sessionInfo,
      defaultTags,
      defaultSbtTags,
      defaultFilterState,
      defaultFeaturedSBTs,
      contracts,
      blockLimits,
      autoFeatureSBTsBySessionSlug,
      autoFeatureSBTsWithFeaturedSbtTags,
      questionsGenPrompt, // <-- Destructured
      sessionConfig: incomingSessionConfig,
      polisDemoDataBySlug,
    } = this.props;
    const resolvedSessionConfig = this.getResolvedSessionConfig({
      slug,
      sessionName,
      questionsGenPrompt,
      autoFeatureSBTsBySessionSlug,
      autoFeatureSBTsWithFeaturedSbtTags,
      incomingSessionConfig,
      contracts,
    });
    const resolvedPolisDemoDataBySlug =
      polisDemoDataBySlug ||
      incomingSessionConfig?.polisDemoDataBySlug ||
      resolvedSessionConfig?.polisDemoDataBySlug ||
      null;
    const { network: routedNetwork, networkChainId: routedNetworkChainId } = resolveOnePageSessionNetworkRuntime(
      resolvedSessionConfig,
      this.props.network,
    );
    const scopedLitHooks = this.resolveScopedLitHooks(resolvedSessionConfig);
    const effectiveSlug = resolveEffectiveSlug(this.props) || slug;
    const surveySessionSlug = resolveOnePageSessionSurveySlug({
      ...this.props,
      sessionConfig: resolvedSessionConfig,
    });
    // Only show demo-specific result surfaces on configured public demo sessions.
    const isDemoSlug = isDemoSessionSlug(effectiveSlug);
    const displaySessionSlug = normalizeOnePageSessionSlug(effectiveSlug || slug);
    const demoQuestionPool = resolveLoadedPolisDemoQuestionPool({
      displaySlug: displaySessionSlug,
      sourceSlug: surveySessionSlug,
    });
    // Draft ownership follows the Worker identity even when the route uses a demo alias.
    const embeddedQuestionSessionSlug =
      resolvedSessionConfig?.sessionModeProfile?.authority?.mode === 'worker_canonical'
        ? normalizeOnePageSessionSlug(resolvedSessionConfig.slug) || surveySessionSlug
        : demoQuestionPool.length > 0
          ? displaySessionSlug
          : surveySessionSlug;
    const scopedDemoQuestionPool =
      demoQuestionPool.length > 0
        ? demoQuestionPool.map((entry: any) => ({
            ...entry,
            sessionSlug: embeddedQuestionSessionSlug,
            sessionSlugExplicit: true,
          }))
        : [];
    const sharedQuestionPool = scopedDemoQuestionPool.length > 0 ? scopedDemoQuestionPool : undefined;
    const embeddedGroupsSessionSlug = displaySessionSlug || surveySessionSlug;
    const embeddedGroupsSessionConfig = isDemoSlug
      ? {
          ...resolvedSessionConfig,
          slug: embeddedGroupsSessionSlug,
        }
      : resolvedSessionConfig;
    const fallbackSessionLabel = slug && String(slug).trim() ? String(slug).trim() : tr('Session');
    const titleText = sessionName ? `${sessionName}` : fallbackSessionLabel;
    const corpusViewerLoadState = this.state.corpusViewerLoadState || DEFAULT_CORPUS_VIEWER_LOAD_STATE;
    const isAgentSession = isOnePageAgentShellMode({
      sessionConfig: resolvedSessionConfig,
      agentSessionMeta: this.state.agentSessionMeta,
      sessionSlug: displaySessionSlug,
      agentClientEnvelope: this.state.agentClientEnvelope,
      provider: this.props.provider,
    });
    const agentLoginTarget = resolveAgentClientLoginIdentityTarget({
      sessionConfig: resolvedSessionConfig,
      sessionSlug: displaySessionSlug,
    });

    if (isAgentSession) {
      return (
        <OnePageSessionAgentShell
          resultsSectionRef={this.setResultsSectionRef}
          account={this.props.account}
          blockLimits={blockLimits}
          contracts={contracts}
          defaultTags={defaultTags}
          disclaimersActive={this.state.disclaimersActive}
          displaySessionSlug={displaySessionSlug}
          filterState={this.state.filterState}
          loginComplete={this.props.loginComplete}
          network={routedNetwork}
          networkChainId={routedNetworkChainId}
          provider={this.props.provider}
          questionResponsesNonce={this.props.questionResponsesNonce}
          questionScanProgress={this.props.questionScanProgress}
          resultsViewMode={this.state.resultsViewMode}
          sessionConfig={resolvedSessionConfig}
          sessionHeader={sessionHeader}
          sessionInfo={sessionInfo}
          sessionName={sessionName}
          agentQuestions={this.state.agentQuestions || []}
          agentQuestionsStatus={this.state.agentQuestionsStatus}
          agentResults={this.state.agentResults}
          agentResultsStatus={this.state.agentResultsStatus}
          agentClientEnvelope={this.state.agentClientEnvelope}
          agentPolisDataset={this.state.agentPolisDataset}
          agentQuestionPileIndex={this.state.agentQuestionPileIndex}
          agentQuestionSubmitError={this.state.agentQuestionSubmitError}
          agentSessionMeta={this.state.agentSessionMeta}
          agentSubmittedQuestionIds={this.state.agentSubmittedQuestionIds}
          agentSubmittingQuestionIds={this.state.agentSubmittingQuestionIds}
          workerGroupSessionId={String(agentLoginTarget.sessionId || '')}
          workerGroupWorkerUrl={String(agentLoginTarget.workerUrl || '')}
          titleText={titleText}
          onLogout={this.handleAgentLogout}
          onOpenLoginModal={() => this.props.toggleLoginModal?.(true)}
          onQuestionPileIndexChange={(agentQuestionPileIndex: number) => this.setState({ agentQuestionPileIndex })}
          onRefresh={() => this.loadAgentData(true)}
          onResultsModeChange={(resultsViewMode) => this.setState({ resultsViewMode })}
          onSubmitAnswer={this.handleAgentQuestionSubmit}
        />
      );
    }

    return (
      <OnePageSessionStandardShell
        account={this.props.account}
        aggregatorData={this.state.aggregatorData}
        autoMintCountdown={this.state.autoMintCountdown}
        autoMintingMode={this.state.autoMintingMode}
        autoMintStatuses={this.state.autoMintStatuses || {}}
        autoMintTargets={this.state.autoMintTargets || []}
        autoOpenResults={this.state.autoOpenResults}
        blockLimits={blockLimits}
        cacheHasLoaded={this.props.cacheHasLoaded}
        cacheInitializationError={this.props.cacheInitializationError}
        contracts={contracts}
        corpusViewerLoadRequestNonce={this.state.corpusViewerLoadRequestNonce}
        corpusViewerLoadState={corpusViewerLoadState}
        defaultFeaturedSBTs={defaultFeaturedSBTs}
        defaultFilterState={defaultFilterState}
        defaultSbtTags={defaultSbtTags}
        defaultTags={defaultTags}
        disclaimersActive={this.state.disclaimersActive}
        displaySessionSlug={displaySessionSlug}
        dismissedLoginBanner={this.state.dismissedLoginBanner}
        dismissedStatusItems={this.state.dismissedStatusItems || {}}
        effectiveSlug={effectiveSlug}
        embeddedAtlasNodeId={this.state.embeddedAtlasNodeId}
        embeddedAtlasReturnState={this.state.embeddedAtlasReturnState}
        requestedAtlasNodeId={this.state.requestedAtlasNodeId}
        onRequestedAtlasNodeOpen={this.handleRequestedAtlasNodeOpen}
        onRequestedAtlasNodeClose={this.handleRequestedAtlasNodeClose}
        embeddedGroupsSessionConfig={embeddedGroupsSessionConfig}
        embeddedGroupsSessionSlug={embeddedGroupsSessionSlug}
        embeddedQuestionSessionSlug={embeddedQuestionSessionSlug}
        expandedImages={this.state.expandedImages || {}}
        filterState={this.state.filterState}
        isDemoSlug={isDemoSlug}
        generatedResultsAnalysis={this.state.generatedResultsAnalysis}
        sessionAgentUpdateUnchanged={this.state.sessionAgentUpdateUnchanged === true}
        generatedResultsAuthAvailable={shouldOfferGeneratedResultsAuthorization({
          account: this.props.account,
          sessionConfig: resolvedSessionConfig,
        })}
        isQuestionCacheReady={this.props.isQuestionCacheReady}
        isResponsesCacheReady={this.props.isResponsesCacheReady}
        isSBTCacheReady={this.props.isSBTCacheReady}
        isSurveyCacheReady={this.props.isSurveyCacheReady}
        litHooks={scopedLitHooks}
        loginComplete={this.props.loginComplete}
        loginModalToggled={Boolean(this.props.loginModalToggled ?? this.props.sessionState?.loginModalToggled)}
        needsLoginForAutoMint={this.state.needsLoginForAutoMint}
        network={routedNetwork}
        networkChainId={routedNetworkChainId}
        pileSubmitRailVisible={this.state.pileSubmitRailVisible}
        provider={this.props.provider}
        questionPool={sharedQuestionPool}
        questionResponsesNonce={this.props.questionResponsesNonce}
        questionScanProgress={this.props.questionScanProgress}
        questionsSectionRef={this.questionsSectionRef}
        refreshQuestionMetadata={this.props.refreshQuestionMetadata}
        refreshQuestionResponses={this.props.refreshQuestionResponses}
        refreshSbtData={this.props.refreshSbtData}
        refreshSurveyResponsesByID={this.props.refreshSurveyResponsesByID}
        resolvedPolisDemoDataBySlug={resolvedPolisDemoDataBySlug}
        resolvedSessionConfig={resolvedSessionConfig}
        resultsViewMode={this.state.resultsViewMode}
        riskMatrixRestoreState={this.state.riskMatrixRestoreState}
        sbtCacheRevision={this.props.sbtCacheRevision}
        sbtImages={this.state.sbtImages || {}}
        sbtNames={this.state.sbtNames || {}}
        sbtRealtimeCoverageBySlug={this.props.sbtRealtimeCoverageBySlug}
        sbtScanProgressBySlug={this.props.sbtScanProgressBySlug}
        sessionHeader={sessionHeader}
        sessionInfo={sessionInfo}
        sessionName={sessionName}
        sharedQuestionPool={sharedQuestionPool}
        showDocuments={this.state.showDocuments}
        showEmbeddedCreateGroup={this.state.showEmbeddedCreateGroup}
        showGroups={this.state.showGroups}
        showQuestions={this.state.showQuestions}
        showResults={this.state.showResults}
        slug={slug}
        titleText={titleText}
        toggleLoginModal={this.props.toggleLoginModal}
        ensureLightSbtDiscovery={this.props.ensureLightSbtDiscovery}
        ensureLightSbtUniverse={this.props.ensureLightSbtUniverse}
        onCancelAutoMintCountdown={this.cancelAutoMintCountdown}
        onCorpusAtlasIssueOpen={this.handleCorpusAtlasIssueOpen}
        onCorpusViewerLoadStateChange={this.handleCorpusViewerLoadStateChange}
        onDismissLoginBanner={this.dismissLoginBanner}
        onDismissStatusItem={this.dismissStatusItem}
        onEmbeddedAtlasModalClose={this.handleEmbeddedAtlasModalClose}
        onFilterChange={this.handleFilterChange}
        onGroupsViewAll={this.handleGroupsViewAll}
        onSessionAgentUpdate={this.handleSessionAgentUpdate}
        onKickoffAutoMintIfNeeded={this.kickoffAutoMintIfNeeded}
        onLoadFullCorpusClick={this.handleLoadFullCorpusClick}
        onOpenResults={this.handleOpenResults}
        onViewSessionResults={this.viewSessionResults}
        onViewSessionGroups={this.viewSessionGroups}
        resultsSectionRef={this.setResultsSectionRef}
        contextSectionRef={this.setContextSectionRef}
        groupsSectionRef={this.setGroupsSectionRef}
        sessionAgentRequested={this.state.requestedSessionAgent}
        onSessionAgentRequestHandled={this.handleSessionAgentRequestHandled}
        requestedGroupId={this.state.requestedGroupId}
        onRequestedGroupHandled={this.handleRequestedGroupHandled}
        onPileSubmitRailVisibilityChange={this.handlePileSubmitRailVisibilityChange}
        onResultsModalClose={this.handleResultsModalClose}
        onResultsModeChange={(resultsViewMode) => this.setState({ resultsViewMode })}
        onRiskMatrixRestoreApplied={this.handleRiskMatrixRestoreApplied}
        onToggleDocuments={this.toggleDocuments}
        onToggleEmbeddedCreateGroup={this.toggleEmbeddedCreateGroup}
        onToggleGroups={this.toggleGroups}
        onToggleQuestions={this.toggleQuestions}
        onToggleResults={this.toggleResults}
        onToggleStatusImagePreview={this.toggleStatusImagePreview}
        onViewAllQuestionsClick={this.handleViewAllQuestionsClick}
      />
    );
  }
}

export default OnePageSession;
