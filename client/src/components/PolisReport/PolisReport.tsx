/** @file PolisReport.tsx */
import { withWorkerHintForSession } from '../../utilities/ui/currentWorkerHint';
import React, { useEffect, useLayoutEffect, useState, useRef, useMemo, useCallback, useId } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faQuestionCircle,
  faRobot,
  faSpinner,
  faMagic as faWand,
  faCog,
  faInfoCircle,
  faMinus,
  faPlus,
  faMinusSquare,
  faPlusSquare,
  faCaretDown,
  faCaretUp,
  faChevronLeft,
  faChevronRight,
} from '@fortawesome/free-solid-svg-icons';

import {
  computePolisCommentStats,
  computePolisConversationMath,
  findRepresentativeQuestions,
} from '../../utilities/survey/consensusReportMath.js';

import { getShortenedAddress } from 'utilities/ui/displayHelpers.js';
import styles from './PolisReport.module.scss';
import { PolisReportFilterButton, PolisReportFilterPanel } from './PolisReportFilters';
import { formatPolisReportSessionInfo } from './polisReportSessionInfo';
import { useWorkerGroupResultsFilter } from '../../domains/worker/useWorkerGroupResultsFilter';
import {
  filterWorkerGroupResponses,
  reportFilterStateForSession,
  buildWorkerGroupAnalysisKey,
  GROUP_FILTER_ROLES,
  hasWorkerGroupSelection,
  usesWorkerGroupFilters,
  type WorkerGroupResultsSelection,
} from '../../domains/worker/workerGroupResultsFilter';
import { QRCodeSVG } from 'qrcode.react';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { FIXED_MEDIA_DARK, FIXED_MEDIA_LIGHT } from '../../utilities/ui/fixedMediaColors';
import { generateBlockieDataUrl } from 'utilities/ui/blockieAvatars.js';
import {
  loadBrowserModuleWithRetry,
  resolveDefaultExport,
  saveCanvasAsPagedPdf,
  prepareReportCanvasClone,
} from '../../utilities/ui/browserPdfExport';
import { createLogger } from 'utilities/logging.js';
import { isDemoSessionSlug } from '../../utilities/session/demoSessionSlugs.js';
import { normalizeSessionSlug } from '../../utilities/session/sessionNaming.js';
import { QuestionStanceBar } from '../Shared/QuestionStanceCard';
import { CHART_SERIES_COLORS } from '../../utilities/ui/chartColors';
import BeeswarmPlot, { type BeeswarmPoint } from '../Shared/BeeswarmPlot/BeeswarmPlot';
import {
  buildQuestionScanProgressDisplay,
  doesQuestionProgressMatchSlug,
  normalizeQuestionProgressSlug,
} from '../SurveyTool/surveyToolUtils';
import type {
  BooleanMap,
  EmbeddingChoice,
  NumberMap,
  PolisAnalysisCacheByKey,
  PolisAnalysisErrorsByKey,
  PolisCommentStat,
  PolisPoint,
  PolisRepQuestionsMap,
  PolisReportProps,
  PolisSbtSelection,
  PolisStats,
  PolisVote,
  PrecomputedDemoClusterState,
  RatingMatrix,
  RatingMatrixBuildResult,
  StringMap,
  UnknownRecord,
} from './polisReportRuntime';
import { sessionAnswersRequireLogin } from '../../utilities/session/sessionCapabilityProjection';
import {
  DEFAULT_EXPLORATORY_CLUSTER_COUNT,
  OPINION_GROUPS_TOOLTIP_TEXT,
  PARTICIPANTS_GRAPH_TOOLTIP_TEXT,
  REPORT_DEFAULT_EMBEDDING_LABEL,
  REPORT_DEFAULT_EMBEDDING_TOOLTIP_TEXT,
  analyzeClusterOpinionsTyped,
  applyFilterStateToAggregator,
  buildClusterAnalysisDataKey,
  buildPolisDemoDatasetsBySlug,
  buildPolisReportPdfFilename,
  buildPrecomputedDemoClusterState,
  buildRatingMatrixFromDemo,
  buildRatingMatrixFromRealData,
  buildUmapParticipantData,
  clusterExploratoryPoints,
  d3Report,
  type ExploratoryGroups,
  doUMAPTyped,
  formatBlockchainNetworkLabel,
  formatSuperscriptNumber,
  getErrorMessage,
  getPolisDemoDatasetForSlug as getPolisDemoDatasetForSlugRuntime,
  getPolisHistoricalParticipantAvatar,
  getPolisHistoricalParticipantBlockie,
  getRenderableParticipantList,
  getUTCDataTimestamp,
  isBuiltInPolisDemoDataset,
  rememberClusterAnalysis,
  resolveExploratoryClusterCount,
  resolveJsPdfConstructor,
  shouldAutoEnablePolisDemoData,
} from './polisReportRuntime';
import PolisAnswerSections, { type AnswerSectionsOpen } from './PolisAnswerSections';
import { buildReportResponseStats, buildReportAnswerQuestions } from './polisReportAnswers';
import {
  firstAnswerTimes,
  orderByFirstAnswer,
  polisAgentLabel,
  readPolisReportCacheContext,
  type PolisAgentDetail,
} from './polisReportRuntime';
import { useSessionNames } from '../../utilities/session/useSessionNames';
import ShowSessionNames from '../Shared/ShowSessionNames';
import ParticipantsGraphControls from './ParticipantsGraphControls';
import { sessionNameLabels } from '../../utilities/session/sessionNames';
import {
  buildPolisDemoSurveyResultsNetworkData,
  buildPolisDemoSurveyResultsAggregatorData,
} from '../SurveyTool/surveyPolisDemoResultsData';
import PolisReportFidelitySection from './PolisReportFidelitySection';
import PolisReportSectionToggleLabel from './PolisReportSectionToggleLabel';
import { displayLocale, displayNumber, tr, trPlural } from '../../utilities/i18n/translate';
export {
  OPINION_GROUPS_TOOLTIP_TEXT,
  PARTICIPANTS_GRAPH_TOOLTIP_TEXT,
  REPORT_DEFAULT_EMBEDDING_LABEL,
  REPORT_DEFAULT_EMBEDDING_TOOLTIP_TEXT,
  applyFilterStateToAggregator,
  buildClusterAnalysisDataKey,
  buildPolisReportPdfFilename,
  buildPrecomputedDemoClusterState,
  buildRatingMatrixFromDemo,
  buildRatingMatrixFromRealData,
  formatBlockchainNetworkLabel,
  getPolisHistoricalParticipantAvatar,
  getRenderableParticipantList,
  normalizePolisBinaryVote,
  resolveExploratoryClusterCount,
  resolveJsPdfConstructor,
  resolvePrecomputedClusterDifference,
  shouldAutoEnablePolisDemoData,
} from './polisReportRuntime';

const formatSummaryStat = (all: number | string, binary: number | string) =>
  all === binary ? all : tr('{all} ({binary} Binary)', { all, binary });

const surveyLog = createLogger('surveys');
export const POLIS_CLUSTER_COLORS = CHART_SERIES_COLORS;
// By group number, so a group keeps its colour on the map, in the legend and in comparisons.
const polisClusterColor = (clusterId: number): string =>
  POLIS_CLUSTER_COLORS[Math.abs(clusterId) % POLIS_CLUSTER_COLORS.length];
const NO_EXPLORATORY_GROUPS: ExploratoryGroups = { assignments: [], analytical: [] };
export const getPolisDemoDatasetForSlug = (...args: Parameters<typeof getPolisDemoDatasetForSlugRuntime>) =>
  getPolisDemoDatasetForSlugRuntime(...args);

export const buildPolisParticipantProfileHref = ({
  address = '',
  displayName = '',
  sessionSlug = '',
  simulated = false,
}: {
  address?: unknown;
  displayName?: unknown;
  sessionSlug?: unknown;
  simulated?: boolean;
} = {}): string => {
  const name = String(displayName || '').trim();
  const addr = String(address || '').trim();
  const isEth = /^0x[0-9a-fA-F]{40}$/.test(addr);
  // Simulated-user pages exist only for built-in demo participants. A real
  // participant's chosen name is only a label for their own profile.
  const base = simulated && name ? `/su/${encodeURIComponent(name)}` : isEth ? `/u/${encodeURIComponent(addr)}` : '';
  if (!base) return '';
  const normalizedSlug = normalizeSessionSlug(sessionSlug || '');
  // An unlisted session is found only through its Worker, so the profile link keeps the page's `worker`.
  return normalizedSlug
    ? withWorkerHintForSession(`${base}?session=${encodeURIComponent(normalizedSlug)}`, normalizedSlug)
    : base;
};

/***************************************************************
 * The main PolisReport component
 ***************************************************************/
export default function PolisReport({
  account,
  provider,
  loginComplete,
  questionResponses, // Aggregator object { questionId -> [ { responder, questionId, response }, ... ] }
  network, // blockchain network object
  sbtFilterString, // (Optional) String describing SBT filters applied by parent
  filterState, // (Optional) Object with detailed filter state from parent
  sessionName = null, // Optional session name
  sessionInfo = null, // Optional session info (string or object)
  onePageDemo = false, // whether we are embedded in demo page
  demoDataFirstLoad = false,
  demoDataBySlug = null,
  // NEW: loading flag – default true to preserve existing behavior where this prop isn't passed
  isQuestionCacheReady = false,
  isResponsesCacheReady = false,
  questionScanProgress = null,
  // NEW: bump recalculation when fresh responses land
  questionResponsesNonce,
  networkChainId = null,
  slug = '',
  sessionSlug = '',
  sessionConfig = null,
  cacheInitializationError = false,
  onRetryLoad,
  onRequestLogin,
  onAnswersRetryShown,
  // Optional: given these, the Report's Filter opens Raw Results' filter panel.
  onFilterChange,
  defaultTags,
  isSBTCacheReady,
  sbtCacheRevision,
  ensureLightSbtUniverse,
}: PolisReportProps) {
  const [ratingMatrix, setRatingMatrix] = useState<RatingMatrix | null>(null);
  const [retryingLoad, setRetryingLoad] = useState(false);
  const [allResponders, setAllResponders] = useState<string[]>([]);
  const [allQuestions, setAllQuestions] = useState<string[]>([]);
  const [stats, setStats] = useState<PolisStats | null>(null);
  const [demoDisplayNames, setDemoDisplayNames] = useState<StringMap>({});
  const [agentResponders, setAgentResponders] = useState<string[]>([]);
  const [agentDetails, setAgentDetails] = useState<Record<string, PolisAgentDetail>>({});

  // Single SVD-based approach (statements + participants):
  const [participantCoords, setParticipantCoords] = useState<PolisPoint[]>([]);
  const [statementCoords, setStatementCoords] = useState<PolisPoint[]>([]);
  const [umapParticipantCoords, setUmapParticipantCoords] = useState<PolisPoint[]>([]);

  const [questionPrompts, setQuestionPrompts] = useState<StringMap>({});
  const [questionLabels, setQuestionLabels] = useState<string[]>([]);
  const resolvedSessionName = sessionName;
  const resolvedSessionInfo = sessionInfo;
  const hasActiveReportFilters = Boolean(
    filterState &&
    (['selectedTags', 'tag', 'tags', 'includeTags', 'questionTypes'].some((key) => {
      const value = filterState[key];
      return Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.trim().length > 0;
    }) ||
      Number(filterState.topQuestions?.count) > 0 ||
      filterState.onlyVerifiedHumans ||
      (usesWorkerGroupFilters(sessionConfig) && hasWorkerGroupSelection(filterState.workerGroupFilter)) ||
      Object.values(filterState.sbtFilter || {}).some((value) => Array.isArray(value) && value.length > 0)),
  );
  const activeReportSlug = normalizeSessionSlug(slug || sessionSlug || '');
  const resolvedSessionSlug = activeReportSlug;
  const groupResolution = useWorkerGroupResultsFilter({
    sessionConfig,
    sessionSlug: activeReportSlug,
    account,
    provider,
    selection: filterState?.workerGroupFilter,
  });
  const hasBlockchainContext = Number(networkChainId || network?.id || network?.chainId || 0) > 0;
  const reportProgressSlug = useMemo(() => normalizeQuestionProgressSlug(resolvedSessionSlug), [resolvedSessionSlug]);
  const resolvedDemoDataBySlug = useMemo(() => buildPolisDemoDatasetsBySlug(demoDataBySlug), [demoDataBySlug]);
  const autoUseDemoData = useMemo(
    () =>
      shouldAutoEnablePolisDemoData({
        slug: activeReportSlug,
        demoDataFirstLoad,
        datasetsBySlug: resolvedDemoDataBySlug,
      }),
    [activeReportSlug, demoDataFirstLoad, resolvedDemoDataBySlug],
  );
  const activeDemoData = useMemo(
    () => getPolisDemoDatasetForSlug(activeReportSlug, { datasetsBySlug: resolvedDemoDataBySlug }),
    [activeReportSlug, resolvedDemoDataBySlug],
  );
  const trustedBuiltInDemoData = useMemo(
    () => getPolisDemoDatasetForSlug(activeReportSlug, { allowFallback: false }),
    [activeReportSlug],
  );
  // Keep the canonical built-in demo aligned with other demo datasets by
  // starting in the shared exploratory UMAP view instead of special-casing
  // a first-load Polis Auto mode.
  const defaultEmbeddingChoice = 'UMAP' as EmbeddingChoice;
  // Every report opens on the automatic number of clusters; a person's own number replaces it until Reset.
  const defaultManualClusterCount = '';
  const currentPathname = typeof window !== 'undefined' && window.location?.pathname ? window.location.pathname : '';
  const currentSearch =
    typeof window !== 'undefined' && typeof window.location?.search === 'string' ? window.location.search : '';
  const liveReportUrl = useMemo(() => {
    if (!resolvedSessionSlug || !currentPathname) return '';
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    // Strip auth/claim params that should never appear in exported PDFs
    const SENSITIVE_PARAMS = new Set(['gp', 'password', 'inv', 'sbt', 'auto']);
    const params = new URLSearchParams(currentSearch);
    for (const key of [...params.keys()]) {
      if (SENSITIVE_PARAMS.has(key) || /^(?:sbt|gp|inv|auto)\d+$/.test(key)) params.delete(key);
    }
    const sanitizedSearch = params.toString() ? `?${params.toString()}` : '';
    return `${origin}${currentPathname}${sanitizedSearch}`;
  }, [currentPathname, currentSearch, resolvedSessionSlug]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const footnoteTextsRef = useRef<string[]>([]);
  const footnoteIndexByTextRef = useRef<Map<string, number>>(new Map());
  const footnoteTexts = footnoteTextsRef.current;
  const footnoteIndexByText = footnoteIndexByTextRef.current;
  footnoteTexts.length = 0;
  footnoteIndexByText.clear();

  // Toggling between demo data or real data
  const [useDemoData, setUseDemoData] = useState<boolean>(() => autoUseDemoData);
  const effectiveUseDemoData = useDemoData;
  // Where the session keeps names, they replace any name an answer carried; answers' own names show only where
  // the session has no place for names, never while that's still unknown.
  const sessionNames = useSessionNames({
    sessionSlug: activeReportSlug,
    sessionConfig,
    account: String(account || ''),
  });
  const participantNames = useMemo(
    () =>
      effectiveUseDemoData || sessionNames.answerNamesShown ? demoDisplayNames : sessionNameLabels(sessionNames.names),
    [sessionNames, effectiveUseDemoData, demoDisplayNames],
  );
  // An agent's mark says what its answers say about it: on hover or focus only, so the list stays plain.
  const agentLabels = useMemo(
    () => new Map(agentResponders.map((addr) => [addr, polisAgentLabel(agentDetails[addr])])),
    [agentResponders, agentDetails],
  );
  // While the first names read is out, each address still without a name carries a mark saying so; it goes when
  // the read comes back, failed or not, and is never shown to someone names can't be read for.
  const nameLookupMark =
    !effectiveUseDemoData && sessionNames.status === 'pending' ? (
      <span className={`${styles.nameLookup} ${styles.pdfIgnore}`} role="img" aria-label={tr('Looking up name')} />
    ) : null;
  const usesSimulatedProfiles = effectiveUseDemoData && isBuiltInPolisDemoDataset(activeDemoData);
  const scopedQuestionScanProgress = useMemo(() => {
    if (!questionScanProgress) return null;
    return doesQuestionProgressMatchSlug(String(questionScanProgress.slug || ''), reportProgressSlug)
      ? questionScanProgress
      : null;
  }, [questionScanProgress, reportProgressSlug]);
  const loadingScanProgress = useMemo(
    () => buildQuestionScanProgressDisplay(scopedQuestionScanProgress),
    [scopedQuestionScanProgress],
  );
  const autoUseDemoDataSignatureRef = useRef<string>(`${activeReportSlug}|${autoUseDemoData ? '1' : '0'}`);
  const precomputedDemoClusterState = useMemo<PrecomputedDemoClusterState | null>(() => {
    if (!effectiveUseDemoData) return null;
    return buildPrecomputedDemoClusterState(activeDemoData);
  }, [activeDemoData, effectiveUseDemoData]);

  // For cluster assignments
  const [clusterCount, setClusterCount] = useState<number>(0);
  const [clusterAssignments, setClusterAssignments] = useState<number[]>([]);
  const [embeddingChoice, setEmbeddingChoice] = useState<EmbeddingChoice>(
    () => defaultEmbeddingChoice as EmbeddingChoice,
  );
  const [manualClusterCount, setManualClusterCount] = useState<string>(() => defaultManualClusterCount);
  const [exploratoryGroups, setExploratoryGroups] = useState<ExploratoryGroups>(NO_EXPLORATORY_GROUPS);
  const exploratoryClusterAssignments = exploratoryGroups.assignments;
  const [exploratoryRepQuestions, setExploratoryRepQuestions] = useState<PolisRepQuestionsMap>({});

  // Representative questions
  const [repQuestions, setRepQuestions] = useState<PolisRepQuestionsMap>({});

  // Collapsible states
  const [beeswarmOpen, setBeeswarmOpen] = useState<boolean>(true);
  const [participantsGraphOpen, setParticipantsGraphOpen] = useState<boolean>(true);
  const allQuestionsBodyId = useId();
  const [allQuestionsOpen, setAllQuestionsOpen] = useState<boolean>(true);
  const [openAnswerQuestions, setOpenAnswerQuestions] = useState<ReadonlySet<string>>(() => new Set());
  const [answerSectionsOpen, setAnswerSectionsOpen] = useState<AnswerSectionsOpen>({
    binary: true,
    freeform: true,
    rating: true,
    multichoice: true,
    quadratic: true,
  });
  const [statsOpen, setStatsOpen] = useState<boolean>(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersPanelId = useId();
  const [participantsListOpen, setParticipantsListOpen] = useState<boolean>(true); // NEW: List of Participants section toggle

  // Collapsible clusters
  const [clusterCollapseState, setClusterCollapseState] = useState<BooleanMap>({});

  // Show/hide tooltips
  const [enableTooltips, setEnableTooltips] = useState<boolean>(true);
  const [hoveredContent, setHoveredContent] = useState<React.ReactNode | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkScrollableTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTooltipHide = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);
  const cancelCheckScrollableTimeout = useCallback(() => {
    if (checkScrollableTimeoutRef.current) {
      clearTimeout(checkScrollableTimeoutRef.current);
      checkScrollableTimeoutRef.current = null;
    }
  }, []);
  const scheduleTooltipHide = useCallback(
    (delay: number = 400) => {
      cancelTooltipHide();
      hideTimerRef.current = setTimeout(() => setHoveredContent(null), delay);
    },
    [cancelTooltipHide],
  );

  useEffect(() => {
    return () => {
      cancelTooltipHide();
      cancelCheckScrollableTimeout();
    };
  }, [cancelCheckScrollableTimeout, cancelTooltipHide]);

  const registerFootnote = (text: unknown) => {
    const normalizedText = typeof text === 'string' ? text.trim() : '';
    if (!normalizedText) return null;
    if (!footnoteIndexByText.has(normalizedText)) {
      footnoteTexts.push(normalizedText);
      footnoteIndexByText.set(normalizedText, footnoteTexts.length);
    }
    return footnoteIndexByText.get(normalizedText);
  };

  const renderTooltipReference = (
    text: string,
    options: {
      ariaLabel?: string;
      className?: string;
      style?: React.CSSProperties;
      title?: string;
      // The PDF's footnote, when it should differ from the tooltip.
      footnote?: string;
    } = {},
  ) => {
    const { ariaLabel, className = styles.tooltipIcon, style, title, footnote = text } = options;
    const footnoteNumber = registerFootnote(footnote);

    return (
      <>
        {enableTooltips && (
          <span className={styles.pdfIgnore} style={{ display: 'inline-flex' }}>
            <FontAwesomeIcon
              icon={faQuestionCircle}
              className={className}
              style={style}
              aria-label={ariaLabel}
              title={title}
              onMouseEnter={() => {
                cancelTooltipHide();
                setHoveredContent(text);
              }}
              onMouseLeave={() => scheduleTooltipHide(400)}
            />
          </span>
        )}
        {footnoteNumber ? (
          <sup className={`${styles.showWhenPdf} ${styles.footnoteRef}`}>{formatSuperscriptNumber(footnoteNumber)}</sup>
        ) : null}
      </>
    );
  };

  // Show/hide the top settings row
  const [showSettingsRow, setShowSettingsRow] = useState<boolean>(() => isDemoSessionSlug(activeReportSlug));
  const [reportStyle, setReportStyle] = useState<string>('original');
  const embeddingDefaultSignatureRef = useRef<string>(
    `${activeReportSlug}|${defaultEmbeddingChoice}|${defaultManualClusterCount}`,
  );

  // Toggles for participant graph
  const [showAxes, setShowAxes] = useState<boolean>(true);
  const [showRadialAxes, setShowRadialAxes] = useState<boolean>(true);
  const [showComments, setShowComments] = useState<boolean>(false);
  const [showParticipants, setShowParticipants] = useState<boolean>(true);
  const [showGroupOutline, setShowGroupOutline] = useState<boolean>(true);

  // PDF capture ref
  const reportRef = useRef<HTMLDivElement | null>(null);

  // Error handling
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Local state for toggling PDF link in the heading
  const [isPdfModeActive, setIsPdfModeActive] = useState<boolean>(false);

  // ADDED: Ref and state for Bee Swarm scroller buttons
  const swarmContainerRef = useRef<HTMLDivElement | null>(null);
  const [isSwarmScrollable, setIsSwarmScrollable] = useState<boolean>(false);

  // 🔐 Deterministic seed for embeddings & clustering
  const DETERMINISTIC_SEED = 42;
  const [polisMathResult, setPolisMathResult] = useState<{
    stats: PolisStats;
    participantCoords: PolisPoint[];
    statementCoords: PolisPoint[];
    commentStats?: PolisCommentStat[];
    clusterAssignments: number[];
    analyticalClusterAssignments: number[];
    inConversationParticipantIndices?: number[];
    clusterCount: number;
    repQuestions: PolisRepQuestionsMap;
  } | null>(null);
  const [polisMathError, setPolisMathError] = useState<unknown>(null);
  useEffect(() => {
    if (!ratingMatrix || !ratingMatrix.length) {
      setPolisMathResult(null);
      setPolisMathError(null);
      return;
    }

    try {
      setPolisMathResult(
        computePolisConversationMath(ratingMatrix, questionPrompts, allQuestions, {
          randomSeed: DETERMINISTIC_SEED,
        }) as {
          stats: PolisStats;
          participantCoords: PolisPoint[];
          statementCoords: PolisPoint[];
          commentStats?: PolisCommentStat[];
          clusterAssignments: number[];
          analyticalClusterAssignments: number[];
          inConversationParticipantIndices?: number[];
          clusterCount: number;
          repQuestions: PolisRepQuestionsMap;
        },
      );
      setPolisMathError(null);
    } catch (error) {
      setPolisMathResult(null);
      setPolisMathError(error);
    }
  }, [DETERMINISTIC_SEED, allQuestions, questionPrompts, ratingMatrix]);

  useEffect(() => {
    const nextSig = `${activeReportSlug}|${autoUseDemoData ? '1' : '0'}`;
    if (autoUseDemoDataSignatureRef.current === nextSig) return;
    autoUseDemoDataSignatureRef.current = nextSig;
    // Reset the local toggle default when the session changes, while preserving manual toggles within a session.
    setUseDemoData(autoUseDemoData);
    setShowSettingsRow(isDemoSessionSlug(activeReportSlug));
  }, [activeReportSlug, autoUseDemoData]);

  useEffect(() => {
    const nextSig = `${activeReportSlug}|${defaultEmbeddingChoice}|${defaultManualClusterCount}`;
    if (embeddingDefaultSignatureRef.current === nextSig) return;
    embeddingDefaultSignatureRef.current = nextSig;
    setEmbeddingChoice(defaultEmbeddingChoice);
    setManualClusterCount(defaultManualClusterCount);
    if (defaultEmbeddingChoice !== 'SVD') {
      setShowComments(false);
    }
  }, [activeReportSlug, defaultEmbeddingChoice, defaultManualClusterCount]);

  const manualClusterCountValue = useMemo(() => {
    const parsed = parseInt(manualClusterCount, 10);
    return Number.isFinite(parsed) && parsed >= 2 ? parsed : null;
  }, [manualClusterCount]);
  // Only the exact built-in dataset object may hydrate authored summaries.
  // Caller overrides stay on the normal computed/AI path even for demo slugs.
  const shouldUsePrecomputedDemoClusters = !!(
    precomputedDemoClusterState &&
    !hasActiveReportFilters &&
    isDemoSessionSlug(activeReportSlug) &&
    effectiveUseDemoData &&
    activeDemoData === trustedBuiltInDemoData &&
    embeddingChoice === 'POLIS' &&
    manualClusterCountValue === null
  );
  const isExploratoryMode = embeddingChoice !== 'POLIS' || manualClusterCountValue !== null;
  const inConversationParticipantIndices = polisMathResult?.inConversationParticipantIndices;
  const isUmapView = embeddingChoice === 'UMAP';
  // UMAP needs two neighbours, fewer than the number of participants, so small reports keep the PCA layout.
  const participantCount = (ratingMatrix || []).reduce((widest, votes) => Math.max(widest, votes.length), 0);
  const activeParticipantCoords = isUmapView && participantCount >= 3 ? umapParticipantCoords : participantCoords;
  const activeStatementCoords = embeddingChoice === 'SVD' ? statementCoords : [];
  const activeClusterCount = useMemo(() => {
    if (manualClusterCountValue !== null) return manualClusterCountValue;
    if (
      !isExploratoryMode &&
      shouldUsePrecomputedDemoClusters &&
      Number.isInteger(precomputedDemoClusterState?.clusterCount)
    ) {
      return precomputedDemoClusterState.clusterCount;
    }
    return clusterCount || 0;
  }, [
    clusterCount,
    isExploratoryMode,
    manualClusterCountValue,
    precomputedDemoClusterState,
    shouldUsePrecomputedDemoClusters,
  ]);
  const activeClusterAssignments = useMemo(() => {
    const source = isExploratoryMode ? exploratoryClusterAssignments : clusterAssignments;
    if (Array.isArray(source) && source.length) return source;
    if (
      !isExploratoryMode &&
      shouldUsePrecomputedDemoClusters &&
      Array.isArray(precomputedDemoClusterState?.clusterAssignments)
    ) {
      return precomputedDemoClusterState.clusterAssignments;
    }
    return Array.isArray(source) ? source : [];
  }, [
    clusterAssignments,
    exploratoryClusterAssignments,
    isExploratoryMode,
    precomputedDemoClusterState,
    shouldUsePrecomputedDemoClusters,
  ]);
  const activeAnalyticalClusterAssignments = useMemo(() => {
    if (!isExploratoryMode && shouldUsePrecomputedDemoClusters) return activeClusterAssignments;
    const analytical = isExploratoryMode ? exploratoryGroups.analytical : polisMathResult?.analyticalClusterAssignments;
    return Array.isArray(analytical) && analytical.length ? analytical : activeClusterAssignments;
  }, [
    activeClusterAssignments,
    exploratoryGroups,
    isExploratoryMode,
    polisMathResult,
    shouldUsePrecomputedDemoClusters,
  ]);
  const activeAnalyticalClusterIds = useMemo(
    () =>
      Array.from(
        new Set(
          activeAnalyticalClusterAssignments.filter((clusterId) => Number.isInteger(clusterId) && clusterId >= 0),
        ),
      ).sort((left, right) => left - right),
    [activeAnalyticalClusterAssignments],
  );
  const activeRepQuestions = useMemo(() => {
    const source = isExploratoryMode ? exploratoryRepQuestions : repQuestions;
    if (source && typeof source === 'object' && Object.keys(source).length) return source;
    if (
      !isExploratoryMode &&
      shouldUsePrecomputedDemoClusters &&
      precomputedDemoClusterState?.repQuestions &&
      typeof precomputedDemoClusterState.repQuestions === 'object'
    ) {
      return precomputedDemoClusterState.repQuestions;
    }
    return source && typeof source === 'object' ? source : {};
  }, [
    exploratoryRepQuestions,
    isExploratoryMode,
    precomputedDemoClusterState,
    repQuestions,
    shouldUsePrecomputedDemoClusters,
  ]);
  const memoizedCommentSwarmResult = useMemo(() => {
    if (!ratingMatrix || !ratingMatrix.length) {
      return { commentStats: [], error: null };
    }
    const precomputedCommentStats = Array.isArray(precomputedDemoClusterState?.commentStats)
      ? precomputedDemoClusterState.commentStats
      : null;
    if (precomputedCommentStats) {
      return { commentStats: precomputedCommentStats, error: null };
    }
    if (!polisMathResult && !polisMathError) {
      return { commentStats: [], error: null };
    }
    if (Array.isArray(polisMathResult?.commentStats)) {
      return { commentStats: polisMathResult.commentStats, error: null };
    }
    try {
      return {
        commentStats: computePolisCommentStats(ratingMatrix, { randomSeed: DETERMINISTIC_SEED }),
        error: null,
      };
    } catch (error) {
      return { commentStats: [], error };
    }
  }, [DETERMINISTIC_SEED, polisMathError, polisMathResult, precomputedDemoClusterState, ratingMatrix]);

  // ====== NEW: AI Cluster Analysis State ======
  const analysisStartTimesRef = useRef<NumberMap>({}); // { [clusterIndex]: startMs }
  const [, setAnalysisTicker] = useState<number>(0); // triggers re-render for timers
  const [analysisLoadingKey, setAnalysisLoadingKey] = useState<string | null>(null); // string | null (current analysis key)
  const [analysisCacheByKey, setAnalysisCacheByKey] = useState<PolisAnalysisCacheByKey>({}); // { [key]: { [clusterIndex]: {short,long} } }
  const [analysisErrorsByKey, setAnalysisErrorsByKey] = useState<PolisAnalysisErrorsByKey>({}); // { [key]: { [clusterIndex]: string } }
  const [isDocumentHidden, setIsDocumentHidden] = useState<boolean>(() => {
    try {
      return typeof document !== 'undefined' && !!document.hidden;
    } catch (_) {
      return false;
    }
  });
  const analysisDataKey = useMemo(
    () =>
      buildClusterAnalysisDataKey({
        activeClusterAssignments: activeAnalyticalClusterAssignments,
        activeClusterCount,
        activeRepQuestions,
        embeddingChoice,
        ratingMatrix,
        questionPrompts,
        allQuestions,
        allResponders,
      }),
    [
      activeAnalyticalClusterAssignments,
      activeClusterCount,
      activeRepQuestions,
      embeddingChoice,
      ratingMatrix,
      questionPrompts,
      allQuestions,
      allResponders,
    ],
  );
  const currentAnalysisKey = groupResolution.cohort.active
    ? buildWorkerGroupAnalysisKey(analysisDataKey, filterState?.workerGroupFilter, allResponders, ratingMatrix)
    : analysisDataKey;

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVisibilityChange = () => {
      try {
        setIsDocumentHidden(!!document.hidden);
      } catch (_) {
        setIsDocumentHidden(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Tick elapsed timers while analyzing
  useEffect(() => {
    if (!analysisLoadingKey || isDocumentHidden) return;
    const iv = setInterval(() => setAnalysisTicker((t) => (t + 1) % 1_000_000), 500);
    return () => clearInterval(iv);
  }, [analysisLoadingKey, isDocumentHidden]);

  // Utility: format elapsed mm:ss
  const formatElapsed = (startMs: number | undefined) => {
    if (!startMs) return '00:00';
    const s = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  /***************************************************************
   * handleCollapseAll / handleExpandAll
   ***************************************************************/
  function handleCollapseAll() {
    setAnswerSectionsOpen({});
    setOpenAnswerQuestions(new Set());
    setBeeswarmOpen(false);
    setParticipantsGraphOpen(false);
    setAllQuestionsOpen(false);
    setStatsOpen(false);
    setParticipantsListOpen(false);

    const newObj: BooleanMap = {};
    Object.keys(activeRepQuestions || {}).forEach((c) => {
      newObj[c] = false;
    });
    setClusterCollapseState(newObj);
  }

  function handleExpandAll() {
    setAnswerSectionsOpen({ binary: true, freeform: true, rating: true, multichoice: true, quadratic: true });
    setOpenAnswerQuestions(new Set((reportData?.answers || []).map((question) => question.id)));
    setBeeswarmOpen(true);
    setParticipantsGraphOpen(true);
    setAllQuestionsOpen(true);
    setStatsOpen(true);
    setParticipantsListOpen(true);

    const newObj: BooleanMap = {};
    Object.keys(activeRepQuestions || {}).forEach((c) => {
      newObj[c] = true;
    });
    setClusterCollapseState(newObj);
  }

  function handleCollapseAllClusters() {
    const newObj: BooleanMap = {};
    Object.keys(activeRepQuestions || {}).forEach((c) => {
      newObj[c] = false;
    });
    setClusterCollapseState(newObj);
  }

  function handleExpandAllClusters() {
    const newObj: BooleanMap = {};
    Object.keys(activeRepQuestions || {}).forEach((c) => {
      newObj[c] = true;
    });
    setClusterCollapseState(newObj);
  }

  const handleManualClusterCountChange = (nextValue: string) => {
    if (nextValue === '') {
      setManualClusterCount('');
      return;
    }
    const parsed = parseInt(nextValue, 10);
    if (Number.isFinite(parsed)) {
      setManualClusterCount(String(Math.max(2, parsed)));
    }
  };

  const handleManualClusterCountBlur = () => {
    if (manualClusterCount === '') return;
    const parsed = parseInt(manualClusterCount, 10);
    if (!Number.isFinite(parsed) || parsed < 2) {
      setManualClusterCount('');
      return;
    }
    setManualClusterCount(String(parsed));
  };

  const stepManualClusterCount = (delta: number) => {
    // Steps from the number in the box, which is the automatic one until a person changes it.
    const base = activeClusterCount || clusterCount || DEFAULT_EXPLORATORY_CLUSTER_COUNT;
    setManualClusterCount(String(Math.max(2, base + delta)));
  };

  const handleEmbeddingChoiceChange = (nextChoice: EmbeddingChoice) => {
    setEmbeddingChoice(nextChoice);
    if (nextChoice === 'POLIS') setManualClusterCount('');
    if (nextChoice !== 'SVD') {
      setShowComments(false);
    }
  };

  const pendingReportData = useMemo(() => {
    const cacheContext = readPolisReportCacheContext(network, activeReportSlug, sessionConfig);
    const metadata = effectiveUseDemoData
      ? buildPolisDemoSurveyResultsNetworkData(activeDemoData, { sessionSlug: activeReportSlug }).questions
      : cacheContext.qMap;
    const source = effectiveUseDemoData
      ? buildPolisDemoSurveyResultsAggregatorData(activeDemoData, { sessionSlug: activeReportSlug })
      : questionResponses;
    // One resolved cohort feeds answers, charts, participant stats and downstream analysis.
    // Keep native Group principals separate from the on-chain SBT holder cache.
    const cohortSource = filterWorkerGroupResponses(source, metadata, groupResolution.cohort);
    const filtered = applyFilterStateToAggregator(
      cohortSource,
      network,
      reportFilterStateForSession(sessionConfig, filterState),
      activeReportSlug,
      sessionConfig,
      metadata,
      { allowDemo: effectiveUseDemoData },
    );
    return {
      source,
      filtered,
      metadata,
      workerResponseHydrationStatus: cacheContext.workerResponseHydrationStatus,
      workerResponseOverReadLimit: cacheContext.workerResponseOverReadLimit,
      workerResponseLoadProgress: cacheContext.workerResponseLoadProgress,
      responseStats: buildReportResponseStats(filtered, metadata, {
        sessionSlug: activeReportSlug,
        allowDemo: effectiveUseDemoData,
      }),
      answers: buildReportAnswerQuestions(filtered, metadata, {
        sessionSlug: activeReportSlug,
        allowDemo: effectiveUseDemoData,
      }),
    };
    // Cache writes may preserve aggregator identity; the nonce/readiness signals
    // must also rebuild metadata so tags and option labels cannot remain stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Cache metadata can change without a new response object.
  }, [
    questionResponses,
    groupResolution.cohort,
    network,
    filterState,
    activeReportSlug,
    sessionConfig,
    effectiveUseDemoData,
    activeDemoData,
    questionResponsesNonce,
    isQuestionCacheReady,
    isResponsesCacheReady,
  ]);

  // Hydration can temporarily replace the aggregator with an empty or partial
  // map. Keep one consistent report until the replacement is ready, scoped to
  // this session, viewer and filters so prior results cannot bleed over.
  const reportSessionConfig = (sessionConfig || {}) as UnknownRecord;
  const resultsScope = (reportSessionConfig.sessionModeProfile as { results?: { visibility?: string } } | undefined)
    ?.results?.visibility;
  const ownAnswers = resultsScope === 'participant_aggregate' || resultsScope === 'session_member_aggregate';
  const reportScope = JSON.stringify([
    activeReportSlug,
    reportSessionConfig.sessionId,
    reportSessionConfig.corsWorkerUrl,
    networkChainId || network?.id || network?.chainId,
    account,
    loginComplete,
    effectiveUseDemoData,
    filterState,
  ]);
  const retainedReport = useRef<{ scope: string; data: typeof pendingReportData } | null>(null);
  // Worker pagination can settle with a partial snapshot. Accept that snapshot
  // without claiming complete response readiness or freezing all future refreshes.
  const partialWorkerSnapshotSettled = pendingReportData.workerResponseHydrationStatus === 'partial';
  const cacheRefreshPending =
    !effectiveUseDemoData && (!isQuestionCacheReady || (!isResponsesCacheReady && !partialWorkerSnapshotSettled));
  // Answers merged in while a load runs, or before it failed, only add to what is shown: show them as they arrive.
  const responsesLoadFailed = pendingReportData.workerResponseHydrationStatus === 'failed';
  const showsArrivedAnswers =
    (!!pendingReportData.workerResponseLoadProgress || responsesLoadFailed) &&
    Object.keys(pendingReportData.filtered || {}).length > 0;
  const reportData =
    cacheRefreshPending &&
    !showsArrivedAnswers &&
    retainedReport.current?.scope === reportScope &&
    Object.keys(retainedReport.current.data.filtered || {}).length > 0
      ? retainedReport.current.data
      : pendingReportData;
  useEffect(() => {
    if (retainedReport.current?.scope !== reportScope) retainedReport.current = null;
    if (
      !cacheRefreshPending ||
      showsArrivedAnswers ||
      (!Object.keys(retainedReport.current?.data.filtered || {}).length &&
        Object.keys(pendingReportData.filtered || {}).length > 0)
    ) {
      retainedReport.current = { scope: reportScope, data: pendingReportData };
    }
  }, [cacheRefreshPending, showsArrivedAnswers, pendingReportData, reportScope]);
  // When each participant first answered, for the order of the List of Participants.
  const participantFirstAnswers = useMemo(() => firstAnswerTimes(reportData.filtered), [reportData.filtered]);

  /***************************************************************
   * Build rating matrix from real or demo
   ***************************************************************/
  const ratingMatrixSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    let buildResult: RatingMatrixBuildResult;
    try {
      if (!effectiveUseDemoData) {
        buildResult = buildRatingMatrixFromRealData(reportData.filtered, {
          sessionSlug: activeReportSlug,
          metadata: reportData.metadata,
        });
      } else {
        const demoResult = buildRatingMatrixFromDemo(activeDemoData);
        buildResult = hasActiveReportFilters
          ? {
              ...buildRatingMatrixFromRealData(reportData.filtered, {
                sessionSlug: activeReportSlug,
                allowDemo: true,
                metadata: reportData.metadata,
              }),
              displayNamesMap: demoResult.displayNamesMap,
            }
          : demoResult;
      }
      // Refreshes often rebuild identical data. Keeping the same matrix object
      // skips recomputing PCA, clusters and UMAP for nothing.
      const signature = JSON.stringify(buildResult);
      if (signature === ratingMatrixSignatureRef.current) return;
      ratingMatrixSignatureRef.current = signature;
      setErrorMessage(null);
      if (!buildResult.matrix || !buildResult.matrix.length) {
        setRatingMatrix(null);
        setAllResponders([]);
        setAllQuestions([]);
        setStats(null);
        setQuestionPrompts({});
        setQuestionLabels([]);
        setParticipantCoords([]);
        setStatementCoords([]);
        setClusterCount(0);
        setClusterAssignments([]);
        setRepQuestions({});
        setClusterCollapseState({});
        return;
      }
      setRatingMatrix(buildResult.matrix);
      setAllResponders(buildResult.responders);
      setAllQuestions(buildResult.questions);
      setQuestionPrompts(buildResult.promptsMap);
      setDemoDisplayNames(buildResult.displayNamesMap || {});
      setAgentResponders(buildResult.agents || []);
      setAgentDetails(buildResult.agentDetails || {});

      const labels = buildResult.questions.map((_q, idx) => `#${idx + 1}`);
      setQuestionLabels(labels);
    } catch (e: unknown) {
      ratingMatrixSignatureRef.current = null;
      setErrorMessage(tr('Error building rating matrix: {error}', { error: getErrorMessage(e) }));
    }
  }, [
    reportData,
    hasActiveReportFilters,
    effectiveUseDemoData,
    filterState,
    network,
    questionResponsesNonce,
    activeReportSlug,
    activeDemoData,
    sessionConfig,
  ]);

  useEffect(() => {
    if (!shouldUsePrecomputedDemoClusters) return;
    setClusterCount(precomputedDemoClusterState.clusterCount);
    setClusterAssignments(precomputedDemoClusterState.clusterAssignments);
    setRepQuestions(precomputedDemoClusterState.repQuestions);
    setClusterCollapseState(precomputedDemoClusterState.clusterCollapseState);
  }, [precomputedDemoClusterState, shouldUsePrecomputedDemoClusters]);

  /***************************************************************
   * Polis-style PCA + clustering + representative comments
   ***************************************************************/
  useEffect(() => {
    setErrorMessage(null);
    if (!ratingMatrix || !ratingMatrix.length) {
      setStats(null);
      setParticipantCoords([]);
      setStatementCoords([]);
      setUmapParticipantCoords([]);
      setClusterCount(0);
      setClusterAssignments([]);
      setRepQuestions({});
      setExploratoryGroups(NO_EXPLORATORY_GROUPS);
      setExploratoryRepQuestions({});
      setClusterCollapseState({});
      return;
    }

    if (polisMathError) {
      setErrorMessage(tr('Report math error: {error}', { error: getErrorMessage(polisMathError) }));
      return;
    }
    if (!polisMathResult) return;

    setStats(polisMathResult.stats);
    setParticipantCoords(polisMathResult.participantCoords);
    setStatementCoords(polisMathResult.statementCoords);
    if (!shouldUsePrecomputedDemoClusters) {
      setClusterCount(polisMathResult.clusterCount);
      setClusterAssignments(polisMathResult.clusterAssignments);
      setRepQuestions(polisMathResult.repQuestions);
      setClusterCollapseState((previous) => {
        const next: BooleanMap = {};
        Object.keys(polisMathResult.repQuestions || {}).forEach((clusterKey) => {
          next[clusterKey] = previous[clusterKey] ?? false;
        });
        return next;
      });
    }
  }, [polisMathError, polisMathResult, ratingMatrix, shouldUsePrecomputedDemoClusters]);

  // UMAP is the slowest step: run it only for the UMAP view, once per matrix.
  const umapMatrixRef = useRef<RatingMatrix | null>(null);
  useEffect(() => {
    if (!isUmapView || umapMatrixRef.current === ratingMatrix) return;
    umapMatrixRef.current = ratingMatrix;
    const participantData = ratingMatrix ? buildUmapParticipantData(ratingMatrix) : [];
    if (participantData.length < 3) {
      setUmapParticipantCoords([]);
      return;
    }

    try {
      const nNeighbors = Math.max(2, Math.min(15, participantData.length - 1));
      const embedding = doUMAPTyped(participantData, nNeighbors, DETERMINISTIC_SEED);
      setUmapParticipantCoords(
        embedding.map((point, index) => ({
          x: point[0],
          y: point[1],
          index,
        })),
      );
    } catch (e: unknown) {
      surveyLog.error('UMAP error caught:', e);
      setErrorMessage(tr('UMAP error: {error}', { error: getErrorMessage(e) }));
      setUmapParticipantCoords([]);
    }
  }, [DETERMINISTIC_SEED, isUmapView, ratingMatrix]);

  useEffect(() => {
    if (!ratingMatrix || !ratingMatrix.length) {
      setExploratoryGroups(NO_EXPLORATORY_GROUPS);
      setExploratoryRepQuestions({});
      return;
    }
    if (!isExploratoryMode) {
      setExploratoryGroups(NO_EXPLORATORY_GROUPS);
      setExploratoryRepQuestions({});
      return;
    }

    const pointsToUse = activeParticipantCoords;
    if (!pointsToUse || !pointsToUse.length) {
      setExploratoryGroups(NO_EXPLORATORY_GROUPS);
      setExploratoryRepQuestions({});
      return;
    }

    const nextClusterCount = resolveExploratoryClusterCount({
      activeClusterCount,
      manualClusterCountValue,
    });
    if (nextClusterCount < 1) {
      setExploratoryGroups(NO_EXPLORATORY_GROUPS);
      setExploratoryRepQuestions({});
      return;
    }
    try {
      const groups = clusterExploratoryPoints(
        pointsToUse,
        inConversationParticipantIndices,
        nextClusterCount,
        DETERMINISTIC_SEED,
      );
      const nextRepQuestions = findRepresentativeQuestions(
        ratingMatrix,
        groups.analytical,
        questionPrompts,
        allQuestions,
      ) as PolisRepQuestionsMap;
      setExploratoryGroups(groups);
      setExploratoryRepQuestions(nextRepQuestions);
      setClusterCollapseState((prev) => {
        const next = { ...prev };
        Object.keys(nextRepQuestions || {}).forEach((clusterKey) => {
          if (!Object.prototype.hasOwnProperty.call(next, clusterKey)) {
            next[clusterKey] = false;
          }
        });
        return next;
      });
    } catch (e: unknown) {
      setErrorMessage(tr('Exploratory clustering error: {error}', { error: getErrorMessage(e) }));
      setExploratoryGroups(NO_EXPLORATORY_GROUPS);
      setExploratoryRepQuestions({});
    }
  }, [
    DETERMINISTIC_SEED,
    activeClusterCount,
    activeParticipantCoords,
    allQuestions,
    inConversationParticipantIndices,
    isExploratoryMode,
    manualClusterCountValue,
    questionPrompts,
    ratingMatrix,
  ]);

  useEffect(() => {
    if (!shouldUsePrecomputedDemoClusters) return;
    setAnalysisLoadingKey(null);
    setAnalysisErrorsByKey((prev) => rememberClusterAnalysis(prev, currentAnalysisKey, {}));
    setAnalysisCacheByKey((prev) =>
      rememberClusterAnalysis(prev, currentAnalysisKey, {
        ...(prev[currentAnalysisKey] || {}),
        ...precomputedDemoClusterState.analysisCacheByClusterIndex,
      }),
    );
  }, [currentAnalysisKey, precomputedDemoClusterState, shouldUsePrecomputedDemoClusters]);

  /***************************************************************
   * ADDED: Effect to check if Bee Swarm is scrollable
   ***************************************************************/
  useEffect(() => {
    const checkScrollable = () => {
      if (swarmContainerRef.current) {
        const { scrollWidth, clientWidth } = swarmContainerRef.current;
        setIsSwarmScrollable(scrollWidth > clientWidth);
      }
    };

    // Check initially and after a short delay to allow for rendering
    cancelCheckScrollableTimeout();
    checkScrollableTimeoutRef.current = setTimeout(() => {
      checkScrollableTimeoutRef.current = null;
      checkScrollable();
    }, 100);

    const resizeObserver = new ResizeObserver(checkScrollable);
    const container = swarmContainerRef.current;
    if (container) {
      resizeObserver.observe(container);
    }

    return () => {
      cancelCheckScrollableTimeout();
      if (container && typeof resizeObserver.unobserve === 'function') resizeObserver.unobserve(container);
      if (typeof resizeObserver.disconnect === 'function') resizeObserver.disconnect();
    };
  }, [ratingMatrix, beeswarmOpen, cancelCheckScrollableTimeout]); // Rerun when data changes or section is opened/closed

  /***************************************************************
   * ADDED: Handler for Bee Swarm scroll buttons
   ***************************************************************/
  const handleSwarmScroll = (direction: 'left' | 'right') => {
    if (swarmContainerRef.current) {
      const container = swarmContainerRef.current;
      if (direction === 'left') {
        container.scrollTo({
          left: 0,
          behavior: 'smooth',
        });
      } else if (direction === 'right') {
        container.scrollTo({
          left: container.scrollWidth,
          behavior: 'smooth',
        });
      }
    }
  };

  /***************************************************************
   * PDF Download (UPDATED for layout + BeeSwarm numeric dots + size)
   ***************************************************************/
  const handleDownloadPDF = async () => {
    if (!reportRef.current || isPdfModeActive) return;
    const input = reportRef.current;
    setErrorMessage(null);

    // Enter PDF mode (BeeSwarm numbers; hide tooltips via CSS)
    setIsPdfModeActive(true);
    input.classList.add(styles.pdfMode);
    // Force a consistent, desktop-like width for capture regardless of device viewport
    input.classList.add(styles.pdfDesktopWidth);

    // === NEW: ensure clusters expanded for PDF capture ===
    const prevClusterState = { ...clusterCollapseState };
    const expandAllForPdf: BooleanMap = {};
    Object.keys(activeRepQuestions || {}).forEach((c) => {
      expandAllForPdf[c] = true;
    });
    setClusterCollapseState(expandAllForPdf);

    // === NEW: ensure "All Questions" is open during PDF capture ===
    const prevAllQuestionsOpen = allQuestionsOpen;
    setAllQuestionsOpen(true);

    // allow reflow
    await new Promise((r) => setTimeout(r, 100));

    // Hide any floating tooltips
    const tooltipEls = document.querySelectorAll(`.${styles.beeTooltip}`);
    tooltipEls.forEach((el) => {
      const tooltipEl = el as HTMLElement;
      tooltipEl.style.display = 'none';
      tooltipEl.style.visibility = 'hidden';
    });

    try {
      const [html2canvasModule, jsPdfModule] = await Promise.all([
        loadBrowserModuleWithRetry(() => import('html2canvas'), { delayMs: 500 }),
        loadBrowserModuleWithRetry(() => import('jspdf'), { delayMs: 500 }),
      ]);
      const html2canvas = resolveDefaultExport<(typeof import('html2canvas'))['default']>(html2canvasModule);
      const jsPDF = resolveJsPdfConstructor(jsPdfModule);

      // Measure the desktop capture clone, not the mobile live layout: media
      // queries change chart heights when html2canvas uses the export viewport.
      let captureWidth = input.getBoundingClientRect().width;
      let captureBlocks: { top: number; bottom: number }[] = [];
      const canvas = await html2canvas(input, {
        scale: 2,
        useCORS: true,
        backgroundColor: FIXED_MEDIA_LIGHT,
        scrollX: 0,
        scrollY: -window.scrollY,
        windowWidth: input.scrollWidth,
        windowHeight: input.scrollHeight,
        ignoreElements: (el) => el.classList && el.classList.contains(styles.pdfIgnore),
        onclone: (_document, element) => {
          prepareReportCanvasClone(element);
          const reportBounds = element.getBoundingClientRect();
          captureWidth = reportBounds.width;
          captureBlocks = Array.from(element.querySelectorAll<HTMLElement>('[data-pdf-keep-together]')).map((block) => {
            const bounds = block.getBoundingClientRect();
            return { top: bounds.top - reportBounds.top, bottom: bounds.bottom - reportBounds.top };
          });
        },
      });

      const captureScale = canvas.width / captureWidth;
      const keepTogether = captureBlocks.map((block) => ({
        top: Math.floor(block.top * captureScale),
        bottom: Math.ceil(block.bottom * captureScale),
      }));
      saveCanvasAsPagedPdf({
        canvas,
        keepTogether,
        filename: buildPolisReportPdfFilename(resolvedSessionName),
        JsPdf: jsPDF,
        exporter: loginComplete && account ? String(account) : '',
      });
    } catch (e) {
      surveyLog.error('Polis report PDF export failed', e);
      setErrorMessage(tr('PDF export failed — please try refreshing the page and downloading again.'));
    } finally {
      // Restore tooltips
      tooltipEls.forEach((el) => {
        const tooltipEl = el as HTMLElement;
        tooltipEl.style.display = '';
        tooltipEl.style.visibility = '';
      });

      // Restore cluster open/close state after PDF
      setClusterCollapseState(prevClusterState);

      // Restore the All Questions section to its previous state
      setAllQuestionsOpen(prevAllQuestionsOpen);

      input.classList.remove(styles.pdfMode);
      input.classList.remove(styles.pdfDesktopWidth);
      setIsPdfModeActive(false);
    }
  };

  /***************************************************************
   * Mouse move for tooltips
   ***************************************************************/
  function handleContainerMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (containerRef.current && enableTooltips) {
      const rect = containerRef.current.getBoundingClientRect();
      setTooltipPos({
        x: e.clientX - rect.left + 10,
        y: e.clientY - rect.top + 10,
      });
    }
  }

  // Reuse the beeswarm's difference score so the list and graph rank the same data.
  const rankedBinaryQuestions = useMemo(() => {
    const scores = new Map(memoizedCommentSwarmResult.commentStats.map((item) => [item.commentIndex, item.extremity]));
    return (ratingMatrix || [])
      .map((votes, index) => ({
        votes,
        index,
        score: Number(scores.get(index)) || 0,
        responses: votes.filter((vote) => vote !== null && vote !== undefined).length,
      }))
      .sort((a, b) => b.score - a.score || b.responses - a.responses || a.index - b.index);
  }, [ratingMatrix, memoizedCommentSwarmResult.commentStats]);

  /***************************************************************
   * Build question list with box plots
   ***************************************************************/
  function buildQuestionList(heading: React.ReactNode, limit?: number) {
    if (!ratingMatrix || !ratingMatrix.length) {
      return (
        <p className={styles.hiddenInPdf} style={{ fontStyle: 'italic', marginLeft: '10px' }}>
          {tr('(No questions or rating matrix)')}
        </p>
      );
    }
    const lines = rankedBinaryQuestions.slice(0, limit).map(({ votes, index: i }, position) => {
      const label = questionLabels[i] || `#${i + 1}`;
      const originalId = allQuestions[i];
      const prompt = questionPrompts[originalId] || tr('(No prompt)');

      const agrees = votes.filter((v) => v === 1).length;
      const disagrees = votes.filter((v) => v === -1).length;
      const unsures = votes.filter((v) => v === 0).length;
      const responses = agrees + unsures + disagrees;
      // Report participants who voted on other questions but skipped this one.
      const noResponse = votes.length - responses;

      return (
        <div
          key={i}
          data-pdf-keep-together
          style={{
            marginBottom: '6px',
            borderBottom: '1px solid var(--ce-document-border)',
            paddingBottom: '6px',
          }}
        >
          {position === 0 && heading}
          <div style={{ fontWeight: 'bold', fontSize: '0.9rem' }}>
            {label}: {prompt}
          </div>
          {/* UPDATED: Added className for mobile styling */}
          <div className={styles.questionVoteRow}>
            <span style={{ fontSize: '0.8rem', marginRight: '8px' }}>
              <strong>{tr('Agree:')}</strong> {agrees} / <strong>{tr('Unsure:')}</strong> {unsures} /{' '}
              <strong>{tr('Disagree:')}</strong> {disagrees} / <strong>{tr('Responses:')}</strong> {responses}
              {noResponse > 0 ? (
                <>
                  {' '}
                  / <strong>{tr('No response:')}</strong> {noResponse}
                </>
              ) : null}
            </span>
            <QuestionStanceBar votes={votes} />
          </div>
        </div>
      );
    });

    return <div style={{ marginTop: 10 }}>{lines}</div>;
  }

  /***************************************************************
   * NEW: Build "List of Participants" with blockies + full address
   ***************************************************************/
  const blockieCacheRef = useRef<StringMap>({});
  function getBlockieFor(addr: unknown) {
    const key = String(addr || '').toLowerCase();
    if (!blockieCacheRef.current[key]) {
      blockieCacheRef.current[key] = generateBlockieDataUrl(key, 8, 4);
    }
    return blockieCacheRef.current[key];
  }

  function renderAgentMark(addr: string) {
    const label = agentLabels.get(addr);
    return label ? (
      // A button so a tap focuses it and opens the tip; Escape closes it. An empty title keeps the row's own
      // tooltip from showing over it. A PDF has no tips, so it says "AI agent" in words.
      <button
        type="button"
        className={styles.agentMark}
        aria-label={label}
        title=""
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.blur();
        }}
      >
        <FontAwesomeIcon icon={faRobot} aria-hidden="true" />
        <span className={styles.showWhenPdf}>{tr(' AI agent')}</span>
        <span className={`${styles.agentTip} ${styles.pdfIgnore}`} aria-hidden="true">
          {label}
        </span>
      </button>
    ) : null;
  }

  function renderParticipantsList() {
    if (!Array.isArray(allResponders) || allResponders.length === 0) {
      return <p style={{ fontStyle: 'italic', marginLeft: '10px' }}>{tr('(No participants found.)')}</p>;
    }

    // Earliest first answer at the top; those with no answer time after them.
    const unique = orderByFirstAnswer(
      getRenderableParticipantList(allResponders, participantNames),
      participantFirstAnswers,
    );

    if (unique.length === 0) {
      return <p style={{ fontStyle: 'italic', marginLeft: '10px' }}>{tr('(No valid participant addresses.)')}</p>;
    }

    return (
      <div className={styles.participantsList}>
        {!effectiveUseDemoData && <ShowSessionNames signIn={sessionNames.signIn} />}
        {unique.map((addr, idx) => {
          const displayName = participantNames[addr];
          const simulatedName = usesSimulatedProfiles ? displayName : '';
          const isEth = typeof addr === 'string' && /^0x[0-9a-fA-F]{40}$/.test(addr);
          const imgSrc = simulatedName ? getPolisHistoricalParticipantAvatar(simulatedName, addr) : getBlockieFor(addr);
          const shortAddr = getShortenedAddress(addr, false) || addr;
          const linkHref = buildPolisParticipantProfileHref({
            address: isEth ? addr : '',
            displayName,
            sessionSlug: resolvedSessionSlug,
            simulated: usesSimulatedProfiles,
          });
          const label = displayName || addr;
          const shortLabel = displayName || shortAddr;
          return (
            <div key={addr} className={styles.participantListItem} title={displayName || addr}>
              <span className={`${styles.showWhenPdf} ${styles.participantIndex}`}>{idx + 1}.</span>
              {imgSrc ? (
                <img
                  src={imgSrc}
                  alt=""
                  width={24}
                  height={24}
                  className={styles.participantBlockie}
                  data-testid={simulatedName ? `ce-polis-participant-avatar-${simulatedName}` : undefined}
                  onError={(event: React.SyntheticEvent<HTMLImageElement>) => {
                    const fallbackSrc = simulatedName
                      ? getPolisHistoricalParticipantBlockie(simulatedName, addr)
                      : getBlockieFor(addr);
                    if (fallbackSrc && event.currentTarget.src !== fallbackSrc) {
                      event.currentTarget.src = fallbackSrc;
                    }
                  }}
                />
              ) : null}
              {linkHref ? (
                <a href={linkHref} target="_blank" rel="noopener noreferrer" className={styles.participantAddressLink}>
                  <span className={styles.participantAddressFull}>{label}</span>
                  <span className={styles.participantAddressShort}>{shortLabel}</span>
                </a>
              ) : (
                <span className={styles.participantAddressLink}>
                  <span className={styles.participantAddressFull}>{label}</span>
                  <span className={styles.participantAddressShort}>{shortLabel}</span>
                </span>
              )}
              {renderAgentMark(addr)}
              {displayName ? null : nameLookupMark}
            </div>
          );
        })}
      </div>
    );
  }

  /***************************************************************
   * getVotesForQuestionInCluster
   ***************************************************************/
  function getVotesForQuestionInCluster(
    questionIndex: number,
    clusterIndex: number,
    rMatrix: RatingMatrix | null,
    assignments: number[],
  ): PolisVote[] {
    // Safely handle edge cases
    if (!rMatrix || !rMatrix.length) return [];
    if (questionIndex < 0 || questionIndex >= rMatrix.length) return [];
    if (!rMatrix[questionIndex]) return [];
    if (!assignments) return [];

    const nParticipants = rMatrix[questionIndex].length;
    const votes: PolisVote[] = [];
    for (let p = 0; p < nParticipants; p++) {
      if (assignments[p] === clusterIndex) {
        const val =
          rMatrix[questionIndex][p] !== undefined && rMatrix[questionIndex][p] !== null
            ? rMatrix[questionIndex][p]
            : null;
        votes.push(val);
      }
    }
    return votes;
  }

  // Everyone in the analysis: who the groups, and their differences, are measured against.
  const getAnalysedVotesForQuestion = (questionIndex: number): PolisVote[] =>
    (ratingMatrix?.[questionIndex] || []).filter(
      (_, participant) => (activeAnalyticalClusterAssignments[participant] ?? -1) >= 0,
    );

  /***************************************************************
   * Helpers for AI payload construction
   ***************************************************************/
  const countVotes = (votesArr: PolisVote[]) => {
    const res = { agree: 0, disagree: 0, unsure: 0, responded: 0 };
    (votesArr || []).forEach((v) => {
      if (v === 1) {
        res.agree += 1;
        res.responded += 1;
      } else if (v === -1) {
        res.disagree += 1;
        res.responded += 1;
      } else if (v === 0) {
        res.unsure += 1;
        res.responded += 1;
      }
    });
    return {
      ...res,
      agreeRate: res.responded ? +((res.agree * 100) / res.responded).toFixed(1) : 0,
      disagreeRate: res.responded ? +((res.disagree * 100) / res.responded).toFixed(1) : 0,
      unsureRate: res.responded ? +((res.unsure * 100) / res.responded).toFixed(1) : 0,
    };
  };

  const buildClusterPayload = (clusterIndex: number, uniqueClusters: number[]): UnknownRecord => {
    const clusterSize = activeAnalyticalClusterAssignments.filter((c) => c === clusterIndex).length;
    const totalClusters = uniqueClusters.length;
    const matrix = ratingMatrix || [];

    const reps = Array.isArray(activeRepQuestions[clusterIndex]) ? activeRepQuestions[clusterIndex].slice(0, 5) : [];
    const topStatements = reps.map((rq) => {
      const qIdx = rq.questionIndex;
      const promptKey = allQuestions[qIdx];
      const prompt = (questionPrompts[promptKey] || rq.prompt || '').trim();
      const clusterVotes = getVotesForQuestionInCluster(qIdx, clusterIndex, matrix, activeAnalyticalClusterAssignments);
      const overallVotes = getAnalysedVotesForQuestion(qIdx);
      return {
        label: rq.label,
        questionIndex: qIdx,
        prompt,
        cluster: countVotes(clusterVotes),
        overall: countVotes(overallVotes),
        differenceScore: rq.difference,
      };
    });

    return { clusterIndex, clusterSize, totalClusters, topStatements };
  };

  /***************************************************************
   * NEW: Analyze clusters (parallel AI calls + caching)
   * (UPDATED to pass previous names and enforce uniqueness)
   ***************************************************************/
  const handleAnalyzeClustersClick = async () => {
    try {
      if (!activeAnalyticalClusterAssignments.length) return;

      const key = currentAnalysisKey;
      const uniqueClusters = activeAnalyticalClusterIds;
      if (uniqueClusters.length === 0) return;

      const cacheForKey = analysisCacheByKey[key] || {};
      const errorsForKey = analysisErrorsByKey[key] || {};
      const hasAllClusters = uniqueClusters.every((c) => cacheForKey[c]);
      const hasErrors = uniqueClusters.some((c) => errorsForKey[c]);
      if (hasAllClusters && !hasErrors) {
        // Already have cached results for this k – nothing to re-fetch
        return;
      }

      const clustersToAnalyze = uniqueClusters.filter((c) => !cacheForKey[c] || errorsForKey[c]);
      if (clustersToAnalyze.length === 0) return;

      // Reset start times; we'll set each cluster's start at call time
      analysisStartTimesRef.current = {};

      // Prepare fresh error bucket and mark as loading for this key
      setAnalysisErrorsByKey((prev) => rememberClusterAnalysis(prev, key, {}));
      setAnalysisLoadingKey(key);

      // Optional all-clusters context (sizes only) for the template
      const clusterSizes: NumberMap = {};
      uniqueClusters.forEach((c) => {
        clusterSizes[c] = activeAnalyticalClusterAssignments.filter((x) => x === c).length;
      });
      const baseAllClustersData = { clusterCount: uniqueClusters.length, sizes: clusterSizes };

      // Track names we’ve already accepted to guarantee uniqueness
      const usedNames: string[] = [];
      uniqueClusters.forEach((c) => {
        const cachedName = cacheForKey[c]?.name;
        if (cachedName) {
          usedNames.push(cachedName);
        }
      });

      // Sequentially analyze each missing/failed cluster
      for (const c of clustersToAnalyze) {
        const clusterKey = String(c);
        // Set this cluster's timer start at call time
        analysisStartTimesRef.current[clusterKey] = Date.now();

        const payload = buildClusterPayload(c, uniqueClusters);

        try {
          // Pass prior names to instruct the AI to choose a distinct title
          const allClustersDataWithNames = {
            ...baseAllClustersData,
            previousNames: usedNames.slice(),
            nameUniqueness: true,
          };

          const aiRes = await analyzeClusterOpinionsTyped(payload, allClustersDataWithNames, {
            sessionSlug: activeReportSlug,
            sessionConfig,
            context: { account, providerLike: provider, chainId: networkChainId || network?.id || network?.chainId },
          });

          // Enforce uniqueness in UI even if AI repeats a name
          const baseNameCandidate =
            aiRes && (aiRes.name || aiRes.short) ? String(aiRes.name || aiRes.short).trim() : '';

          let proposed = baseNameCandidate || `Group ${usedNames.length + 1}`;
          const seenLower = new Set(usedNames.map((n) => n.toLowerCase()));
          if (seenLower.has(proposed.toLowerCase())) {
            let suffix = 2;
            let candidate = `${proposed} (${suffix})`;
            while (seenLower.has(candidate.toLowerCase())) {
              suffix += 1;
              candidate = `${proposed} (${suffix})`;
            }
            proposed = candidate;
          }
          usedNames.push(proposed);

          setAnalysisCacheByKey((prev) =>
            rememberClusterAnalysis(prev, key, {
              ...(prev[key] || {}),
              [clusterKey]: {
                short: String(aiRes.short || ''),
                long: String(aiRes.long || ''),
                name: proposed,
              },
            }),
          );
        } catch (err: unknown) {
          setAnalysisErrorsByKey((prev) =>
            rememberClusterAnalysis(prev, key, {
              ...(prev[key] || {}),
              [clusterKey]: getErrorMessage(err, tr('AI request failed')),
            }),
          );
        }
      }
    } catch (e) {
      surveyLog.error('Analyze clusters failed:', e);
    } finally {
      // Clear loading flag only after all clusters have been processed
      setAnalysisLoadingKey(null);
    }
  };

  /***************************************************************
   * renderClusterRepresentativesFor
   ***************************************************************/
  function renderClusterRepresentativesFor(clusterIndex: number) {
    if (!activeRepQuestions[clusterIndex] || !activeRepQuestions[clusterIndex].length) {
      return (
        <p style={{ marginLeft: '20px', marginTop: '6px' }}>
          {tr('No representative questions found for cluster {cluster}', { cluster: clusterIndex })}
        </p>
      );
    }
    const arr = activeRepQuestions[clusterIndex].slice(0, 3);
    const uniqueClusters = activeAnalyticalClusterIds;

    return (
      <div style={{ marginTop: '6px' }}>
        {arr.map((rq, idx) => {
          const qIndex = rq.questionIndex;
          const questionPrompt = rq.prompt;
          const clusterVotes = getVotesForQuestionInCluster(
            qIndex,
            clusterIndex,
            ratingMatrix,
            activeAnalyticalClusterAssignments,
          );

          const stance = rq.repfulFor === 'disagree' ? 'disagree' : 'agree';
          const clusterCounts = countVotes(clusterVotes);
          const overallCounts = countVotes(getAnalysedVotesForQuestion(qIndex));
          const comparison =
            clusterCounts.responded && overallCounts.responded
              ? (() => {
                  const percents = {
                    clusterPercent: Math.round((clusterCounts[stance] / clusterCounts.responded) * 100),
                    overallPercent: Math.round((overallCounts[stance] / overallCounts.responded) * 100),
                  };
                  return stance === 'disagree'
                    ? tr('{clusterPercent}% disagree in this cluster · {overallPercent}% overall', percents)
                    : tr('{clusterPercent}% agree in this cluster · {overallPercent}% overall', percents);
                })()
              : tr('No responses to compare in this cluster');

          return (
            <div
              key={idx}
              style={{
                marginLeft: '20px',
                marginBottom: '8px',
                borderLeft: '2px solid var(--ce-document-border)',
                paddingLeft: '8px',
              }}
            >
              <strong>{rq.label}</strong>: {questionPrompt} <br />
              <small
                style={{ color: 'var(--ce-document-text-muted)' }}
                title={tr(
                  'Percentages use responses to this question, including Unsure. Overall counts everyone in the analysis, including this cluster, and respects the report filters.',
                )}
              >
                {comparison}
              </small>
              <div style={{ marginTop: '4px' }}>
                <QuestionStanceBar votes={clusterVotes} />
              </div>
              {/* Compare all other clusters */}
              <div style={{ marginTop: '6px', marginBottom: '6px' }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  {uniqueClusters.map((cl) => {
                    if (cl === clusterIndex) return null;
                    const otherClusterVotes = getVotesForQuestionInCluster(
                      qIndex,
                      cl,
                      ratingMatrix,
                      activeAnalyticalClusterAssignments,
                    );
                    const clusterColor = polisClusterColor(cl);
                    return (
                      <div
                        key={cl}
                        style={{
                          border: `1px solid ${clusterColor}`,
                          padding: '4px',
                        }}
                      >
                        <div
                          style={{
                            color: clusterColor,
                            fontWeight: 'bold',
                            marginBottom: '4px',
                          }}
                        >
                          {tr('Cluster {cluster}', { cluster: cl })}
                        </div>
                        <QuestionStanceBar votes={otherClusterVotes} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  /***************************************************************
   * buildClusterHulls
   ***************************************************************/
  function buildClusterHulls(points: PolisPoint[], assignments: number[]) {
    const grouped: Record<string, [number, number][]> = {};
    points.forEach((pt) => {
      const cl = assignments[pt.index];
      if (!grouped[cl]) grouped[cl] = [];
      grouped[cl].push([pt.x, pt.y]);
    });

    const hulls: Array<{ cluster: number; path: [number, number][] | null }> = [];
    Object.keys(grouped).forEach((clstr) => {
      const arr = grouped[clstr];
      if (arr.length < 3) {
        hulls.push({ cluster: +clstr, path: null });
        return;
      }
      const hull = d3Report.polygonHull(arr);
      hulls.push({ cluster: +clstr, path: hull });
    });
    return hulls;
  }

  /***************************************************************
   * renderClusterLegend (augmented with AI summaries + timers)
   ***************************************************************/
  function renderClusterLegend() {
    if (!activeAnalyticalClusterIds.length) return null;
    const uniqueClusters = activeAnalyticalClusterIds;

    const cacheForKey = analysisCacheByKey[currentAnalysisKey] || {};
    const errorsForKey = analysisErrorsByKey[currentAnalysisKey] || {};

    return (
      <div style={{ marginTop: '12px', marginBottom: '20px' }}>
        <div className={styles.clusterHeader}>
          <strong className={styles.clusterHeading}>
            {tr('Opinion Clusters')}
            {renderTooltipReference(tr('Clusters contain participants who voted similarly on statements.'), {
              title: tr('Clusters contain participants who voted similarly on statements.'),
              style: { cursor: 'help', marginLeft: '4px' },
            })}
          </strong>
          <div className={`${styles.clusterHeaderActions} ${styles.pdfIgnore}`}>
            <button
              className={styles.analyzeClustersBtn}
              onClick={handleAnalyzeClustersClick}
              disabled={!!analysisLoadingKey}
              data-testid={E2E_TESTIDS.POLIS_ANALYZE_CLUSTERS}
              title={tr('Use AI to summarize each cluster’s unique viewpoint')}
            >
              {analysisLoadingKey ? (
                <>
                  <FontAwesomeIcon icon={faSpinner} spin className={styles.analysisSpinner} />
                  <span>{tr('Analyzing…')}</span>
                </>
              ) : (
                <>
                  <FontAwesomeIcon icon={faWand} />
                  <span>{tr('Analyze clusters')}</span>
                </>
              )}
            </button>
            <div className={styles.clusterToggles}>
              <button
                type="button"
                className={styles.clusterToggle}
                onClick={handleCollapseAllClusters}
                aria-label={tr('Collapse Clusters')}
                title={tr('Collapse Clusters')}
              >
                <FontAwesomeIcon icon={faMinus} />
              </button>
              <button
                type="button"
                className={styles.clusterToggle}
                onClick={handleExpandAllClusters}
                aria-label={tr('Expand Clusters')}
                title={tr('Expand Clusters')}
              >
                <FontAwesomeIcon icon={faPlus} />
              </button>
            </div>
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            marginTop: '6px',
          }}
        >
          {uniqueClusters.map((c) => {
            const cColor = polisClusterColor(c);
            const clusterIsOpen = clusterCollapseState[c];
            const handleToggleCluster = () => {
              setClusterCollapseState((prev) => ({
                ...prev,
                [c]: !prev[c],
              }));
            };

            const analysis = cacheForKey[c];
            const errText = errorsForKey[c];
            const isLoadingThis = analysisLoadingKey === currentAnalysisKey && !analysis && !errText;
            const analysisState = analysis ? 'ready' : errText ? 'error' : isLoadingThis ? 'loading' : 'idle';
            const startedAt = analysisStartTimesRef.current?.[c];
            const elapsed = formatElapsed(startedAt); // analysisTicker used to re-render
            const shouldRenderAnalysisState = isLoadingThis || !!analysis || !!errText;

            return (
              <div
                key={c}
                style={{
                  marginBottom: '8px',
                  border: '1px dashed var(--ce-document-border)',
                  padding: '6px',
                }}
              >
                <div
                  onClick={handleToggleCluster}
                  style={{
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center' }}>
                    <svg width={16} height={16} className={styles.clusterSwatchSvg}>
                      <circle cx={8} cy={8} r={6} fill={cColor} />
                    </svg>
                    <span style={{ marginLeft: '4px', fontWeight: 'bold' }}>
                      {analysis?.name
                        ? tr('Cluster {cluster}: {name}', { cluster: c, name: analysis.name })
                        : tr('Cluster {cluster}', { cluster: c })}
                    </span>
                  </div>
                  <FontAwesomeIcon icon={clusterIsOpen ? faMinusSquare : faPlusSquare} style={{ marginRight: '8px' }} />
                </div>

                {/* NEW: AI Analysis Summary / Spinner / Error */}
                {shouldRenderAnalysisState && (
                  <div
                    className={styles.clusterAnalysis}
                    data-testid={E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS}
                    data-ce-cluster-index={String(c)}
                    data-ce-analysis-state={analysisState}
                  >
                    {isLoadingThis && (
                      <div className={styles.clusterAnalysisRow}>
                        <FontAwesomeIcon icon={faSpinner} spin className={styles.analysisSpinner} />
                        <span className={styles.elapsedTimer} aria-live="polite">
                          {elapsed}
                        </span>
                        <span className={styles.analysisNote}>{tr('Analyzing cluster…')}</span>
                      </div>
                    )}
                    {analysis && (
                      <div className={styles.clusterAnalysisText}>
                        <div className={styles.clusterAnalysisShort}>
                          {tr('"{summary}"', { summary: analysis.short })}
                        </div>
                        <div className={styles.clusterAnalysisLong}>{analysis.long}</div>
                      </div>
                    )}
                    {errText && !analysis && (
                      <div className={styles.clusterAnalysisError}>
                        {tr('Couldn’t analyze this cluster: {error}', { error: errText })}
                      </div>
                    )}
                  </div>
                )}

                {clusterIsOpen ? (
                  renderClusterRepresentativesFor(c)
                ) : (
                  <div style={{ marginLeft: '20px', marginTop: '6px' }}>
                    <em className={styles.showWhenPdf}>{tr('Omitted')}</em>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  /***************************************************************
   * renderParticipantGraph (UPDATED hover + links)
   ***************************************************************/
  function renderParticipantGraph() {
    try {
      const pointsToUse = activeParticipantCoords;
      const matrix = ratingMatrix || [];

      if (!pointsToUse || !pointsToUse.length) {
        return (
          <p
            className={styles.hiddenInPdf}
            style={{ fontStyle: 'italic', marginLeft: '10px', color: 'var(--ce-status-danger-text)' }}
          >
            {tr('(Not enough participant data to plot.)')}
          </p>
        );
      }

      const statementPoints = showComments ? activeStatementCoords : [];
      const allXs = pointsToUse.map((d) => d.x).concat(statementPoints.map((d) => d.x));
      const allYs = pointsToUse.map((d) => d.y).concat(statementPoints.map((d) => d.y));

      const minx = d3Report.min(allXs) ?? 0;
      const maxx = d3Report.max(allXs) ?? 1;
      const miny = d3Report.min(allYs) ?? 0;
      const maxy = d3Report.max(allYs) ?? 1;

      const w = 500;
      const h = 400;
      const pad = 40;
      const xScale = d3Report
        .scaleLinear()
        .domain([minx, maxx])
        .range([-(w / 2 - pad), w / 2 - pad]);
      const yScale = d3Report
        .scaleLinear()
        .domain([miny, maxy])
        .range([h / 2 - pad, -(h / 2 - pad)]);

      const hulls = buildClusterHulls(pointsToUse, activeClusterAssignments);

      const centerX = w / 2;
      const centerY = h / 2;

      return (
        <div className={styles.graphItem}>
          <svg
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`} // UPDATED: Added viewBox for responsiveness
            className={styles.participantSvg}
          >
            <g transform={`translate(${centerX}, ${centerY})`}>
              {showRadialAxes && (
                <g>
                  <circle
                    strokeWidth={1}
                    stroke="var(--ce-document-border)"
                    fill="var(--ce-document-surface)"
                    r={Math.min(w, h) / 2.3}
                  />
                  <circle
                    strokeWidth={1}
                    stroke="var(--ce-document-border)"
                    fill="var(--ce-document-canvas)"
                    r={Math.min(w, h) / 4}
                  />
                  <circle
                    strokeWidth={1}
                    stroke="var(--ce-document-border)"
                    fill="var(--ce-document-surface)"
                    r={Math.min(w, h) / 8}
                  />
                </g>
              )}

              {showAxes && (
                <g>
                  <line
                    x1={-(w / 2) + pad}
                    y1={0}
                    x2={w / 2 - pad}
                    y2={0}
                    stroke="var(--ce-document-text)"
                    strokeWidth={1}
                  />
                  <line
                    x1={0}
                    y1={-(h / 2) + pad}
                    x2={0}
                    y2={h / 2 - pad}
                    stroke="var(--ce-document-text)"
                    strokeWidth={1}
                  />
                </g>
              )}

              {showGroupOutline &&
                hulls.map((hullObj, i) => {
                  if (!hullObj.path) return null;
                  const cColor = polisClusterColor(hullObj.cluster);
                  const lineGenerator = d3Report.line();
                  const pathStr = lineGenerator(hullObj.path.map((pt) => [xScale(pt[0]), yScale(pt[1])])) + 'Z';
                  return (
                    <path
                      key={i}
                      d={pathStr}
                      fill={cColor}
                      fillOpacity={0.1}
                      stroke={cColor}
                      strokeOpacity={0.7}
                      strokeWidth={1}
                    />
                  );
                })}

              {showParticipants &&
                pointsToUse.map((d, i) => {
                  const c = activeClusterAssignments[d.index] ?? 0;
                  const col = polisClusterColor(c);
                  const px = xScale(d.x);
                  const py = yScale(d.y);
                  const addr = allResponders?.[d.index];
                  const displayName = participantNames[addr];
                  const linkHref = buildPolisParticipantProfileHref({
                    address: addr,
                    displayName,
                    sessionSlug: resolvedSessionSlug,
                    simulated: usesSimulatedProfiles,
                  });
                  const hasLink = !!linkHref;
                  const linkLabel = displayName || getShortenedAddress(addr, false);
                  const agentLabel = agentLabels.get(addr);
                  const historicalAvatar =
                    usesSimulatedProfiles && displayName ? getPolisHistoricalParticipantAvatar(displayName, addr) : '';

                  return (
                    <g key={i}>
                      <circle
                        cx={px}
                        cy={py}
                        r={5}
                        fill={col}
                        style={{ cursor: hasLink ? 'pointer' : 'default' }}
                        onMouseEnter={() => {
                          if (!enableTooltips) return;
                          cancelTooltipHide();

                          if (hasLink) {
                            setHoveredContent(
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                {historicalAvatar ? (
                                  <img
                                    src={historicalAvatar}
                                    alt=""
                                    width={26}
                                    height={26}
                                    style={{ borderRadius: '8px', flexShrink: 0 }}
                                  />
                                ) : null}
                                <div>
                                  <a
                                    href={linkHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{ textDecoration: 'none', fontWeight: 600 }}
                                  >
                                    {linkLabel}
                                  </a>
                                  {agentLabel ? (
                                    <FontAwesomeIcon icon={faRobot} className={styles.agentIcon} aria-hidden="true" />
                                  ) : null}
                                  {displayName ? null : nameLookupMark}
                                  {agentLabel ? <div className={styles.agentDetail}>{agentLabel}</div> : null}
                                  <div>{tr('Cluster {cluster}', { cluster: c })}</div>
                                </div>
                              </div>,
                            );
                          } else {
                            setHoveredContent(tr('Cluster {cluster}', { cluster: c }));
                          }
                        }}
                        onMouseLeave={() => scheduleTooltipHide(450)}
                        onClick={() => {
                          if (hasLink) {
                            window.open(linkHref, '_blank', 'noopener');
                          }
                        }}
                      />
                      {/* Participant index label for PDF export only */}
                      {isPdfModeActive && (
                        <text
                          x={px}
                          y={py + 3}
                          textAnchor="middle"
                          fontSize="8"
                          fill={FIXED_MEDIA_LIGHT}
                          fontWeight="600"
                        >
                          {d.index + 1}
                        </text>
                      )}
                    </g>
                  );
                })}

              {showComments &&
                activeStatementCoords.map((d, i) => {
                  const label = questionLabels[d.index] || `#${d.index + 1}`;
                  const promptKey = allQuestions[d.index];
                  const prompt = questionPrompts[promptKey] || tr('(No prompt)');
                  const px = xScale(d.x);
                  const py = yScale(d.y);
                  const votesForThis = matrix[d.index] || [];
                  const agrees = votesForThis.filter((v) => v === 1).length;
                  const disagrees = votesForThis.filter((v) => v === -1).length;
                  const unsures = votesForThis.filter((v) => v === 0).length;
                  const noresps = votesForThis.filter((v) => v === null || v === undefined).length;

                  const rowVotes = matrix[d.index] || [];
                  const statementHoverContent = (
                    <div>
                      <div style={{ marginBottom: '6px' }}>
                        <strong>{label}:</strong> {prompt}
                      </div>
                      <div style={{ fontSize: '0.85rem', marginBottom: '6px' }}>
                        <strong>{tr('Agree:')}</strong> {agrees}, <strong>{tr('Unsure:')}</strong> {unsures},{' '}
                        <strong>{tr('Disagree:')}</strong> {disagrees}, <strong>{tr('No Resp:')}</strong> {noresps}
                      </div>
                      <QuestionStanceBar votes={rowVotes} />
                    </div>
                  );

                  return (
                    <circle
                      key={i}
                      cx={px}
                      cy={py}
                      r={3}
                      fill="var(--ce-document-text)"
                      onMouseEnter={() => {
                        if (enableTooltips) {
                          cancelTooltipHide();
                          setHoveredContent(statementHoverContent);
                        }
                      }}
                      onMouseLeave={() => scheduleTooltipHide(450)}
                    />
                  );
                })}
            </g>
          </svg>
        </div>
      );
    } catch (err: unknown) {
      return (
        <p style={{ color: 'var(--ce-status-danger-text)', marginLeft: '10px' }}>
          {tr('Error rendering participant graph: {error}', { error: getErrorMessage(err) })}
        </p>
      );
    }
  }

  /***************************************************************
   * renderCommentSwarm (UPDATED to show numbers in PDF mode)
   ***************************************************************/
  function renderCommentSwarm() {
    try {
      const matrix = ratingMatrix;
      if (!matrix || !matrix.length) {
        return (
          <p className={styles.hiddenInPdf} style={{ fontStyle: 'italic', marginLeft: '10px' }}>
            {tr('(No question data for beeswarm)')}
          </p>
        );
      }

      if (memoizedCommentSwarmResult.error) {
        throw memoizedCommentSwarmResult.error;
      }

      const points: BeeswarmPoint[] = memoizedCommentSwarmResult.commentStats.map((item) => {
        const questionIndex = item.commentIndex;
        const questionKey = allQuestions[questionIndex];
        const label = questionLabels[questionIndex] || `#${questionIndex + 1}`;
        const prompt = questionPrompts[questionKey] || tr('(No prompt)');
        return {
          key: `${questionKey || 'question'}:${questionIndex}`,
          index: item.commentIndex,
          value: item.extremity,
          label: `${label}: ${prompt}`,
          agrees: item.agrees,
          disagrees: item.disagrees,
          unsure: item.unsure,
          total: item.total,
        };
      });

      if (!points.length) {
        return (
          <p className={styles.hiddenInPdf} style={{ fontStyle: 'italic', marginLeft: '10px' }}>
            {tr('(No valid report comment data)')}
          </p>
        );
      }

      return (
        <div className={styles.swarmLayoutContainer}>
          <BeeswarmPlot
            points={points}
            className={styles.reportBeeswarm}
            width={700}
            height={200}
            minPlotWidth={700}
            pointRadius={5}
            axisLabels={[tr('Consensus'), tr('Difference')]}
            ariaLabel={tr('Question consensus and difference beeswarm')}
            testIdPrefix="ce-polis-beeswarm"
            responsesAvailable={points.length > 0}
            tooltipsEnabled={enableTooltips}
            showIdleSummary={false}
            scrollContainerRef={swarmContainerRef}
            renderTooltip={(point) => {
              const cIndex = Number(point.index);
              const promptKey = allQuestions[cIndex];
              const label = questionLabels[cIndex] || `#${cIndex + 1}`;
              const rowVotes = matrix[cIndex] || [];
              const agrees = rowVotes.filter((v) => v === 1).length;
              const disagrees = rowVotes.filter((v) => v === -1).length;
              const unsures = rowVotes.filter((v) => v === 0).length;
              const prompt = questionPrompts[promptKey] || tr('(No prompt)');
              return (
                <div>
                  <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>
                    {label}: {prompt}
                  </div>
                  <div style={{ fontSize: '0.85rem', marginBottom: '6px' }}>
                    <strong>{tr('Agree:')}</strong> {agrees}, <strong>{tr('Unsure:')}</strong> {unsures},{' '}
                    <strong>{tr('Disagree:')}</strong> {disagrees}
                  </div>
                  <QuestionStanceBar votes={rowVotes} />
                </div>
              );
            }}
            renderPointLabel={(point, index) =>
              isPdfModeActive ? (
                <text
                  x={point.x}
                  y={Number(point.y) + 3}
                  textAnchor="middle"
                  fontSize="8"
                  fill={FIXED_MEDIA_LIGHT}
                  fontWeight="600"
                  style={{ pointerEvents: 'none' }}
                >
                  {index + 1}
                </text>
              ) : null
            }
          />
          {isSwarmScrollable && (
            <div className={styles.swarmScrollControls}>
              <button
                className={styles.scrollButton}
                onClick={() => handleSwarmScroll('left')}
                title={tr('Scroll to Start')}
              >
                <FontAwesomeIcon icon={faChevronLeft} />
              </button>
              <button
                className={styles.scrollButton}
                onClick={() => handleSwarmScroll('right')}
                title={tr('Scroll to End')}
              >
                <FontAwesomeIcon icon={faChevronRight} />
              </button>
            </div>
          )}
        </div>
      );
    } catch (err: unknown) {
      return (
        <p style={{ color: 'var(--ce-status-danger-text)', marginLeft: '10px' }}>
          {tr('Error rendering Bee Swarm: {error}', { error: getErrorMessage(err) })}
        </p>
      );
    }
  }

  /***************************************************************
   * Render Filter Info (from filterState) - Comprehensive Version
   ***************************************************************/
  // The filters in use, as the Active Filters row lists them, and how many it lists, which the Filter button's name
  // gives in the label's place.
  function renderActiveFilters(): { count: number; node: React.ReactNode } {
    if (effectiveUseDemoData && !hasActiveReportFilters) {
      return { count: 0, node: <span>{tr('None (Demo Data Active)')}</span> };
    }

    if (!filterState || typeof filterState !== 'object') {
      return { count: 0, node: <span>{tr('None')}</span> };
    }

    const { onlyVerifiedHumans, questionTypes, selectedTags, topQuestions } = filterState;
    const sbtFilter = reportFilterStateForSession(sessionConfig, filterState)?.sbtFilter;

    const activeFilterElements: React.ReactNode[] = [];

    // 1. Verified Humans
    if (onlyVerifiedHumans) {
      activeFilterElements.push(
        <div key="verified">
          <strong>{tr('Only Verified Humans')}</strong>
        </div>,
      );
    }

    // 2. Top Questions
    if (topQuestions && topQuestions.count) {
      const top = { count: String(topQuestions.count) };
      const topText =
        topQuestions.by === 'responses'
          ? tr('Top {count} by # of responses', top)
          : topQuestions.by === 'conviction'
            ? tr('Top {count} by conviction', top)
            : tr('Top {count} by importance', top);
      activeFilterElements.push(
        <div key="top-questions">
          <strong>{tr('Showing:')}</strong> {topText}
        </div>,
      );
    }

    // 3. Question Types
    if (questionTypes && questionTypes.length > 0) {
      activeFilterElements.push(
        <div key="q-types">
          <strong>{tr('Types:')}</strong> {questionTypes.join(', ')}
        </div>,
      );
    }

    // 4. Selected Tags
    if (selectedTags && selectedTags.length > 0) {
      activeFilterElements.push(
        <div key="tags">
          <strong>{tr('Tags:')}</strong> {selectedTags.map((t) => `#${t}`).join(', ')}
        </div>,
      );
    }

    // 5. SBT Filters
    const renderSBTList = (sbtArr: PolisSbtSelection[]) =>
      sbtArr.map((sbt) => sbt.name || `${sbt.address.slice(0, 6)}...`).join(', ');

    if (sbtFilter) {
      if (sbtFilter.selectedSBTGroupsCreator?.length) {
        activeFilterElements.push(
          <div key="sbt-c-in">
            <strong>{tr('Creator Include:')}</strong> {renderSBTList(sbtFilter.selectedSBTGroupsCreator)}
          </div>,
        );
      }
      if (sbtFilter.excludedSBTGroupsCreator?.length) {
        activeFilterElements.push(
          <div key="sbt-c-ex">
            <strong>{tr('Creator Exclude:')}</strong> {renderSBTList(sbtFilter.excludedSBTGroupsCreator)}
          </div>,
        );
      }
      if (sbtFilter.selectedSBTGroupsResponder?.length) {
        activeFilterElements.push(
          <div key="sbt-r-in">
            <strong>{tr('Responder Include:')}</strong> {renderSBTList(sbtFilter.selectedSBTGroupsResponder)}
          </div>,
        );
      }
      if (sbtFilter.excludedSBTGroupsResponder?.length) {
        activeFilterElements.push(
          <div key="sbt-r-ex">
            <strong>{tr('Responder Exclude:')}</strong> {renderSBTList(sbtFilter.excludedSBTGroupsResponder)}
          </div>,
        );
      }
      // Handle single-role 'addresses' mode from older filter structures for compatibility
      if (sbtFilter.selectedSBTGroups?.length) {
        activeFilterElements.push(
          <div key="sbt-a-in">
            <strong>{tr('Include:')}</strong> {renderSBTList(sbtFilter.selectedSBTGroups)}
          </div>,
        );
      }
      if (sbtFilter.excludedSBTGroups?.length) {
        activeFilterElements.push(
          <div key="sbt-a-ex">
            <strong>{tr('Exclude:')}</strong> {renderSBTList(sbtFilter.excludedSBTGroups)}
          </div>,
        );
      }
    }

    if (groupResolution.enabled && hasWorkerGroupSelection(filterState.workerGroupFilter)) {
      const selection = filterState.workerGroupFilter as WorkerGroupResultsSelection;
      const labels = {
        creatorInclude: tr('Creator Groups include'),
        creatorExclude: tr('Creator Groups exclude'),
        responderInclude: tr('Responder Groups include'),
        responderExclude: tr('Responder Groups exclude'),
      };
      for (const role of GROUP_FILTER_ROLES) {
        if (Array.isArray(selection[role]) && selection[role].length)
          activeFilterElements.push(
            <div key={role}>
              <strong>{labels[role]}:</strong> {selection[role].map((group) => group.label || group.groupId).join(', ')}
            </div>,
          );
      }
    }

    // Handle the old `sbtFilterString` for basic backward compatibility if `filterState` is simple
    if (activeFilterElements.length === 0 && sbtFilterString) {
      return { count: 1, node: <span>{sbtFilterString}</span> };
    }

    if (activeFilterElements.length === 0) {
      return { count: 0, node: <span>{tr('None')}</span> };
    }

    return {
      count: activeFilterElements.length,
      node: <div className={styles.filterList}>{activeFilterElements}</div>,
    };
  }

  /***************************************************************
   * Loading flag (component always renders; content spinners inline)
   ***************************************************************/
  // When Demo Data is active, bypass cache readiness gates so the report renders deterministically.
  const hasRenderableReport = !!stats || reportData.answers.length > 0;
  // Raw Results' filter panel, opened here: a change applies to the filter the Report and Raw Results share.
  // Demo data has questions and tags of its own, while that filter also drives Raw Results on the session's
  // own answers, so there is no Filter over demo data.
  const canChangeFilter = !!onFilterChange && !effectiveUseDemoData;
  // An active filter keeps Summary and Statistics in place even when it leaves nothing to show, so the filter
  // can be changed back there, and an open panel stays where it is.
  const keepFilterBox = canChangeFilter && hasActiveReportFilters;
  const activeFilters = renderActiveFilters();
  const filterButton = canChangeFilter ? (
    <PolisReportFilterButton
      open={filtersOpen}
      panelId={filtersPanelId}
      activeCount={activeFilters.count}
      onToggle={() => setFiltersOpen((open) => !open)}
    />
  ) : null;
  const filterPanel =
    canChangeFilter && filtersOpen ? (
      <PolisReportFilterPanel
        id={filtersPanelId}
        rows={reportData.source}
        questions={reportData.metadata}
        filterState={filterState}
        onFilterChange={onFilterChange}
        provider={provider}
        network={network}
        defaultTags={defaultTags}
        isQuestionCacheReady={isQuestionCacheReady}
        isSBTCacheReady={isSBTCacheReady}
        sbtCacheRevision={sbtCacheRevision}
        questionResponsesNonce={questionResponsesNonce}
        sessionSlug={activeReportSlug}
        sessionConfig={sessionConfig}
        ensureLightSbtUniverse={ensureLightSbtUniverse}
      />
    ) : null;
  const isModernStyle = reportStyle === 'modern';
  const isDarkStyle = reportStyle === 'dark';
  const sessionInfoText = formatPolisReportSessionInfo(resolvedSessionInfo, resolvedSessionSlug);
  const hydrateDiscovered = Math.max(0, Number(scopedQuestionScanProgress?.discoveredQuestions || 0));
  const hydrateDone = Math.max(0, Number(scopedQuestionScanProgress?.hydratedQuestions || 0));
  const isHydratingLoading = scopedQuestionScanProgress?.phase === 'hydrate';
  const hasHydrateProgressDetails = isHydratingLoading && hydrateDiscovered > 0;
  const hasCompletedScopedBlockScan =
    scopedQuestionScanProgress?.phase === 'scan' &&
    loadingScanProgress.requestedTotalBlocks > 0 &&
    loadingScanProgress.remainingBlocks === 0 &&
    loadingScanProgress.percentComplete >= 100;
  const isRefreshing = !hasCompletedScopedBlockScan && cacheRefreshPending;
  const isLoading = isRefreshing && !hasRenderableReport;
  // A failed session load never settles on its own; say so and offer a retry instead of spinning.
  const loadFailed =
    isLoading && (!!cacheInitializationError || responsesLoadFailed) && typeof onRetryLoad === 'function';
  const loadProgress = pendingReportData.workerResponseLoadProgress;
  const loadProgressCounts = loadProgress
    ? {
        loaded: loadProgress.loaded.toLocaleString(displayLocale()),
        listed: loadProgress.listed.toLocaleString(displayLocale()),
      }
    : null;
  const loadProgressText = !loadProgressCounts
    ? ''
    : loadProgress?.listComplete
      ? tr('Loaded {loaded} of {listed} answers', loadProgressCounts)
      : tr('Loaded {loaded} of {listed}+ answers', loadProgressCounts);
  // Retrying can't help someone the Worker refuses until they log in, so ask for that instead.
  const loginRequired = loadFailed && !(loginComplete && account) && sessionAnswersRequireLogin(sessionConfig);
  // A session holding more answers than one load reads loads in parts, slowly; say so, and that a retry may take minutes.
  const overReadLimit = loadFailed && pendingReportData.workerResponseOverReadLimit;
  // The page's own "did not load… Retry" steps aside while this one shows, so the page has one Retry;
  // told before paint, so the two never show together.
  const showsAnswersRetry =
    !(groupResolution.cohort.active && groupResolution.cohort.status !== 'ready') &&
    ((loadFailed && !loginRequired) ||
      (isRefreshing && hasRenderableReport && responsesLoadFailed && typeof onRetryLoad === 'function'));
  useLayoutEffect(() => {
    if (!onAnswersRetryShown) return undefined;
    onAnswersRetryShown(showsAnswersRetry);
    return () => onAnswersRetryShown(false);
  }, [onAnswersRetryShown, showsAnswersRetry]);
  const retryLoad = async () => {
    if (retryingLoad || typeof onRetryLoad !== 'function') return;
    setRetryingLoad(true);
    try {
      await onRetryLoad();
    } catch (_) {
      // The load stays failed, so the message and Retry stay visible.
    } finally {
      setRetryingLoad(false);
    }
  };
  const showLoadingProgress = isLoading && (loadingScanProgress.requestedTotalBlocks > 0 || isHydratingLoading);
  const showLoadingProgressDetails = !isHydratingLoading || hasHydrateProgressDetails;
  const loadingProgressPercent = isHydratingLoading
    ? hydrateDiscovered > 0
      ? Math.round((Math.min(hydrateDone, hydrateDiscovered) / hydrateDiscovered) * 100)
      : 0
    : loadingScanProgress.percentComplete;
  const loadingProgressStatusText = isHydratingLoading ? tr('Loading report data') : tr('Scanning session blocks');
  const hydrateLeft = Math.max(0, hydrateDiscovered - Math.min(hydrateDone, hydrateDiscovered));
  const loadingProgressLeftText = isHydratingLoading
    ? // English says "items" even for one, as before.
      trPlural(hydrateLeft, '{count} items left', '{count} items left', { count: hydrateLeft })
    : loadingScanProgress.metaLeftText;
  const loadingProgressRightText = isHydratingLoading
    ? `${Math.min(hydrateDone, hydrateDiscovered)} / ${hydrateDiscovered}`
    : loadingScanProgress.metaRightText;

  /***************************************************************
   * Render
   ***************************************************************/
  if (groupResolution.cohort.active && groupResolution.cohort.status !== 'ready')
    return (
      <div
        className={`${styles.polisReportContainer} ${onePageDemo ? styles.sessionEmbeddedReport : ''}`}
        data-testid={E2E_TESTIDS.POLIS_REPORT_ROOT}
      >
        <p role={groupResolution.cohort.status === 'error' ? 'alert' : 'status'}>{groupResolution.cohort.message}</p>
        <button type="button" onClick={groupResolution.refresh}>
          {tr('Retry Group filter')}
        </button>
        {/* The message says to clear the Group filter, so the Filter button stays to clear it with. */}
        {filterButton}
        {filterPanel}
      </div>
    );
  return (
    <div
      className={`${styles.polisReportContainer} ${onePageDemo ? styles.sessionEmbeddedReport : ''} ${isModernStyle ? styles.polisReportModern : ''} ${isDarkStyle ? styles.polisReportDark : ''}`}
      data-testid={E2E_TESTIDS.POLIS_REPORT_ROOT}
      ref={containerRef}
      onMouseMove={handleContainerMouseMove}
    >
      {/* The gear icon to toggle top settings row */}
      <div
        style={{ textAlign: 'right', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px' }}
      >
        {isRefreshing && hasRenderableReport && responsesLoadFailed && typeof onRetryLoad === 'function' ? (
          <div role="alert" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
            <span>{tr('Not all answers loaded')}</span>
            <button type="button" className={styles.downloadButton} onClick={retryLoad} disabled={retryingLoad}>
              {retryingLoad ? tr('Retrying…') : tr('Retry')}
            </button>
          </div>
        ) : (
          isRefreshing &&
          hasRenderableReport && (
            <div
              aria-label={tr('Refreshing report')}
              title={tr('Refreshing report')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: 'var(--ce-panel-text-muted)',
                fontSize: '0.9rem',
              }}
            >
              <FontAwesomeIcon icon={faSpinner} spin />
              <span>{loadProgressText || tr('Refreshing')}</span>
            </div>
          )
        )}
        <button
          type="button"
          className={styles.reportSettingsToggle}
          data-ce-control-appearance="frameless"
          data-testid={E2E_TESTIDS.POLIS_SETTINGS_TOGGLE}
          aria-label={showSettingsRow ? tr('Hide report settings') : tr('Show report settings')}
          onClick={() => setShowSettingsRow(!showSettingsRow)}
          title={tr('Toggle settings row')}
        >
          <FontAwesomeIcon icon={faCog} style={{ fontSize: '1.3rem' }} />
        </button>
      </div>

      {showSettingsRow && (
        <div className={`${styles.pdfIgnore} ${styles.settingsRow}`}>
          <div className={styles.settingsItem}>
            <button
              onClick={handleDownloadPDF}
              disabled={isPdfModeActive}
              className={styles.downloadButton}
              onMouseEnter={() => {
                if (enableTooltips) {
                  cancelTooltipHide();
                  setHoveredContent(
                    tr('Downloads this filtered report, including all answered questions in the response sections'),
                  );
                }
              }}
              onMouseLeave={() => scheduleTooltipHide(400)}
              title={tr('Download the filtered report')}
            >
              {tr('Download as PDF')}{' '}
              {enableTooltips && <FontAwesomeIcon icon={faInfoCircle} style={{ marginLeft: '4px' }} />}
            </button>
          </div>

          <div className={styles.settingsItem}>
            <label className={styles.demoToggleLabel}>
              <input
                type="checkbox"
                data-testid={E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE}
                checked={effectiveUseDemoData}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  setUseDemoData(e.target.checked);
                }}
                className={styles.demoToggleCheckbox}
              />
              {tr('Demo Data')}
            </label>
          </div>

          <div className={styles.settingsItem}>
            <label className={styles.demoToggleLabel}>
              <input
                type="checkbox"
                checked={enableTooltips}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEnableTooltips(e.target.checked)}
                className={styles.demoToggleCheckbox}
              />
              {tr('Show Explainers')}
            </label>
          </div>

          <div className={styles.settingsItem}>
            <label className={styles.demoToggleLabel} htmlFor="report-style-select">
              {tr('Report style:')}
            </label>
            <select
              id="report-style-select"
              className={styles.reportStyleSelect}
              value={reportStyle}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setReportStyle(e.target.value)}
            >
              <option value="original">{tr('Original')}</option>
              <option value="modern">{tr('Modern')}</option>
              <option value="dark">{tr('Dark')}</option>
            </select>
          </div>

          <div className={styles.settingsActions}>
            <button onClick={handleCollapseAll}>{tr('Collapse All')}</button>
            <button onClick={handleExpandAll}>{tr('Expand All')}</button>
          </div>
        </div>
      )}

      {/* --- Start Report Content --- */}
      <div
        ref={reportRef}
        className={`${styles.reportInner} ${isModernStyle ? styles.reportInnerModern : ''} ${isDarkStyle ? styles.reportInnerDark : ''}`}
      >
        {/* --- ORGANIZATION BRANDING SECTION --- */}
        <div className={styles.brandingHeader}>
          {!!resolvedSessionInfo && !!sessionInfoText && <p className={styles.sessionInfo}>{sessionInfoText}</p>}
        </div>
        {/* --- END ORGANIZATION BRANDING SECTION --- */}

        {/* Heading with link only in PDF mode */}
        {isPdfModeActive ? (
          <h4 className={styles.heading}>
            {/* <a href="https://contextengine.sh" target="_blank" rel="noopener noreferrer">
              Context Engine
            </a> Report  */}
            {/* (Pol.is Style) */}
          </h4>
        ) : (
          <h4 className={styles.heading}>
            {/* Context Engine Report  */}
            {/* (Pol.is Style) */}
          </h4>
        )}

        {errorMessage && (
          <div style={{ color: 'var(--ce-status-danger-text)', marginBottom: '10px', fontWeight: 'bold' }}>
            {tr('Error: {error}', { error: errorMessage })}
          </div>
        )}

        {loginRequired ? (
          <p className={styles.noData} role="status">
            {tr('Log in to see your answers.')}{' '}
            {onRequestLogin && (
              <button type="button" className={styles.downloadButton} onClick={onRequestLogin}>
                {tr('Log in')}
              </button>
            )}
          </p>
        ) : overReadLimit ? (
          <div className={styles.noData} role="alert" data-testid="ce-report-over-read-limit">
            <p>
              {tr(
                'This session holds more answers than Results can read at once, so its report is slow to load and may not load.',
              )}
            </p>
            <p>{tr('An admin can start a new session for new answers.')}</p>
            <button type="button" className={styles.downloadButton} onClick={retryLoad} disabled={retryingLoad}>
              {retryingLoad ? tr('Loading, which can take minutes…') : tr('Try again')}
            </button>
          </div>
        ) : loadFailed ? (
          <p className={styles.noData} role="alert">
            {tr("Responses could not be loaded, so the report can't be shown yet.")}{' '}
            <button type="button" className={styles.downloadButton} onClick={retryLoad} disabled={retryingLoad}>
              {retryingLoad ? tr('Retrying…') : tr('Retry')}
            </button>
          </p>
        ) : isLoading ? (
          <div className={styles.loadingState}>
            <FontAwesomeIcon
              icon={faSpinner}
              spin
              size="4x"
              aria-label={tr('Loading report')}
              className={styles.loadingSpinner}
            />
            {loadProgressText && !showLoadingProgress && (
              <div className={styles.loadingProgressLabel} role="status">
                {loadProgressText}
              </div>
            )}
            {showLoadingProgress && (
              <div className={styles.loadingProgressWrap}>
                <div className={styles.loadingProgressLabel}>{loadingProgressStatusText}</div>
                {showLoadingProgressDetails && (
                  <>
                    <div className={styles.loadingProgressMeta}>
                      <span>{loadingProgressLeftText}</span>
                      <span>{loadingProgressRightText}</span>
                    </div>
                    <div
                      className={styles.loadingProgressBar}
                      role="progressbar"
                      aria-label={tr('Polis report loading progress')}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={loadingProgressPercent}
                      data-testid={E2E_TESTIDS.POLIS_REPORT_LOADING_PROGRESS}
                    >
                      <div className={styles.loadingProgressFill} style={{ width: `${loadingProgressPercent}%` }} />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ) : !hasRenderableReport && !keepFilterBox ? (
          <p className={styles.noData}>{tr('No readable responses match the current filters.')}</p>
        ) : (
          <>
            {ownAnswers && !effectiveUseDemoData && (
              <p>
                {tr('Each person sees their own answers')}. {tr('Admins always see every answer.')}
              </p>
            )}
            {(reportData.responseStats.all.responses > 0 || keepFilterBox) && (
              <div className={styles.sectionCollapse}>
                <div
                  className={styles.sectionHeaderRow}
                  style={{ width: '100%', cursor: 'pointer' }}
                  onClick={() => setStatsOpen(!statsOpen)}
                >
                  <h5 className={`${styles.sectionHeader} ${styles.sectionTitle}`}>
                    <FontAwesomeIcon icon={faCaretUp} style={{ marginRight: '6px' }} />
                    {tr('Summary and Statistics')}
                  </h5>
                  <div className={styles.pdfIgnore} style={{ textAlign: 'right', flex: '1' }}>
                    <PolisReportSectionToggleLabel open={statsOpen} />
                  </div>
                </div>
                {statsOpen ? (
                  <div className={styles.statsSectionCollapsible}>
                    <div className={styles.statsSection}>
                      <div className={styles.statsRow}>
                        <div className={styles.statsItem}>
                          <span className={styles.statLabel}>
                            {tr('Participants')}
                            {renderTooltipReference(
                              tr(
                                'Participants with at least one readable response of any type. The binary subset answered Agree, Unsure, or Disagree.',
                              ),
                            )}
                            :
                          </span>
                          <span className={styles.statValue}>
                            {formatSummaryStat(
                              reportData.responseStats.all.participants,
                              reportData.responseStats.binary.participants,
                            )}
                          </span>
                        </div>
                        <div className={styles.statsItem}>
                          <span className={styles.statLabel}>
                            {tr('Questions')}
                            {renderTooltipReference(
                              tr('Questions with at least one readable response, across all question types.'),
                            )}
                            :
                          </span>
                          <span className={styles.statValue}>
                            {formatSummaryStat(
                              reportData.responseStats.all.questions,
                              reportData.responseStats.binary.questions,
                            )}
                          </span>
                        </div>
                        <div className={styles.statsItem}>
                          <span className={styles.statLabel}>
                            {tr('Responses')}
                            {renderTooltipReference(
                              tr(
                                'One response per participant and question, including all question types. Multiple selections count as one response; edits replace earlier answers. Binary includes Agree, Unsure, and Disagree.',
                              ),
                            )}
                            :
                          </span>
                          <span className={styles.statValue}>
                            {formatSummaryStat(
                              reportData.responseStats.all.responses,
                              reportData.responseStats.binary.responses,
                            )}
                          </span>
                        </div>
                        <div className={styles.statsItem}>
                          <span className={styles.statLabel}>
                            {tr('Responses/Participant Avg')}
                            {renderTooltipReference(
                              tr(
                                'Responses divided by participants with readable answers. The binary average uses only participants with binary answers.',
                              ),
                            )}
                            :
                          </span>
                          <span className={styles.statValue}>
                            {formatSummaryStat(
                              displayNumber(reportData.responseStats.all.responsesPerParticipant, 2),
                              displayNumber(reportData.responseStats.binary.responsesPerParticipant, 2),
                            )}
                          </span>
                        </div>
                      </div>
                      <div className={styles.statsRow}>
                        {/* One row: the Filter button in the Active Filters label's place, its (?) beside it, then the
                            filters, wrapping only when they don't fit. The PDF and print leave the button out and keep
                            the label and its colon, as a Report with no Filter button does. */}
                        <div className={`${styles.statsItem} ${styles.activeFiltersItem}`}>
                          {filterButton}
                          <span className={styles.statLabel}>
                            <span className={filterButton ? styles.replacedLabel : undefined}>
                              {tr('Active Filters')}
                            </span>
                            {renderTooltipReference(
                              filterButton
                                ? tr(
                                    'Summary of all active filters applied to this data. In Results, the Filter button changes them for the Report and Raw Results alike.',
                                  )
                                : tr('Summary of all active filters applied to this data.'),
                              // The PDF leaves the button out, so its footnote does too.
                              { footnote: tr('Summary of all active filters applied to this data.') },
                            )}
                            <span className={filterButton ? styles.replacedLabel : undefined}>:</span>
                          </span>
                          <div className={styles.statValue}>{activeFilters.node}</div>
                        </div>
                      </div>
                      {filterPanel}

                      {/* Added row for network and block info */}
                      <div className={styles.statsRow}>
                        {hasBlockchainContext ? (
                          <div className={styles.statsItem}>
                            <span className={styles.statLabel}>{tr('Blockchain:')}</span>
                            <span className={styles.statValue}>
                              {formatBlockchainNetworkLabel(network, networkChainId)}
                            </span>
                          </div>
                        ) : null}
                        <div className={styles.statsItem}>
                          <span className={styles.statLabel}>{tr('Timestamp:')}</span>
                          <span className={styles.statValue}>{getUTCDataTimestamp()}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
            {!hasRenderableReport && (
              <p className={styles.noData}>{tr('No readable responses match the current filters.')}</p>
            )}
            <PolisReportFidelitySection
              sessionConfig={sessionConfig}
              questions={reportData.metadata}
              questionResponses={reportData.filtered}
              pdfMode={isPdfModeActive}
            />
            {stats && (
              <>
                {/* CONSENSUS SECTION */}
                <div className={styles.sectionCollapse}>
                  <div
                    className={styles.sectionHeaderRow}
                    style={{ width: '100%', cursor: 'pointer' }}
                    onClick={() => setBeeswarmOpen(!beeswarmOpen)}
                  >
                    <h5 className={`${styles.sectionHeader} ${styles.sectionTitle}`}>
                      <FontAwesomeIcon icon={beeswarmOpen ? faCaretUp : faCaretDown} style={{ marginRight: '6px' }} />
                      {tr('Consensus and Difference')}
                    </h5>
                    <div className={styles.pdfIgnore} style={{ textAlign: 'right', flex: '1' }}>
                      <PolisReportSectionToggleLabel open={beeswarmOpen} />
                    </div>
                  </div>
                  {beeswarmOpen ? <div className={styles.graphSection}>{renderCommentSwarm()}</div> : null}
                </div>

                {/* PARTICIPANTS + STATEMENTS GRAPH */}
                <div className={styles.sectionCollapse}>
                  <div
                    className={`${styles.sectionHeaderRow} ${styles.graphTitleRow}`}
                    style={{ width: '100%', cursor: 'pointer' }}
                    onClick={() => setParticipantsGraphOpen(!participantsGraphOpen)}
                  >
                    <h5 className={`${styles.sectionHeader} ${styles.sectionTitle}`}>
                      <FontAwesomeIcon
                        icon={participantsGraphOpen ? faCaretUp : faCaretDown}
                        style={{ marginRight: '6px' }}
                      />
                      {tr('Participants Graph')}
                      {renderTooltipReference(PARTICIPANTS_GRAPH_TOOLTIP_TEXT, {
                        ariaLabel: tr('Participants graph view details'),
                      })}
                    </h5>
                    {participantsGraphOpen ? (
                      <ParticipantsGraphControls
                        clusterCount={manualClusterCount === '' ? String(activeClusterCount || 0) : manualClusterCount}
                        clustersAutomatic={manualClusterCountValue === null}
                        onClusterStep={stepManualClusterCount}
                        onClusterChange={handleManualClusterCountChange}
                        onClusterBlur={handleManualClusterCountBlur}
                        projection={embeddingChoice}
                        projections={[
                          // i18n-ignore: method names
                          { value: 'UMAP', label: 'UMAP' },
                          // i18n-ignore: method names
                          { value: 'SVD', label: 'SVD/PCA' },
                          { value: 'POLIS', label: REPORT_DEFAULT_EMBEDDING_LABEL },
                        ]}
                        onProjectionChange={(value) => handleEmbeddingChoiceChange(value as EmbeddingChoice)}
                        // These controls are left out of a PDF, so their help adds no footnote to one.
                        projectionHelp={
                          isPdfModeActive ? null : renderTooltipReference(REPORT_DEFAULT_EMBEDDING_TOOLTIP_TEXT)
                        }
                        toggles={[
                          {
                            label: tr('Statements'),
                            checked: showComments && embeddingChoice === 'SVD',
                            // Statements are placed only in the SVD/PCA view, so ticking this switches to it.
                            onChange: () => {
                              const shown = showComments && embeddingChoice === 'SVD';
                              if (!shown && embeddingChoice !== 'SVD') handleEmbeddingChoiceChange('SVD');
                              setShowComments(!shown);
                            },
                          },
                          {
                            label: tr('Participants'),
                            checked: showParticipants,
                            onChange: () => setShowParticipants(!showParticipants),
                          },
                          {
                            label: tr('Outline'),
                            checked: showGroupOutline,
                            onChange: () => setShowGroupOutline(!showGroupOutline),
                          },
                          { label: tr('Axes'), checked: showAxes, onChange: () => setShowAxes(!showAxes) },
                          {
                            label: tr('Radial axes'),
                            checked: showRadialAxes,
                            onChange: () => setShowRadialAxes(!showRadialAxes),
                          },
                        ]}
                        onReset={() => {
                          handleEmbeddingChoiceChange(defaultEmbeddingChoice);
                          setManualClusterCount('');
                          setShowParticipants(true);
                          setShowGroupOutline(true);
                          setShowAxes(true);
                          setShowRadialAxes(true);
                        }}
                      />
                    ) : null}
                    <div
                      className={styles.pdfIgnore}
                      style={{ textAlign: 'right', marginLeft: participantsGraphOpen ? 0 : 'auto' }}
                    >
                      <PolisReportSectionToggleLabel open={participantsGraphOpen} />
                    </div>
                  </div>
                  {participantsGraphOpen ? (
                    <>
                      <div className={styles.graphSection}>{renderParticipantGraph()}</div>

                      {renderClusterLegend()}
                    </>
                  ) : (
                    <div style={{ width: '900px', height: '1px', opacity: 0, pointerEvents: 'none' }} />
                  )}
                </div>
              </>
            )}
            <section
              className={styles.sectionCollapse}
              aria-label={tr('All Questions')}
              data-testid="ce-polis-all-questions"
              // Only a kept Summary and Statistics shows when a filter leaves nothing to show.
              style={hasRenderableReport ? undefined : { display: 'none' }}
            >
              <h2 className={`${styles.sectionHeader} ${styles.sectionTitle}`}>
                <button
                  type="button"
                  className={styles.allQuestionsToggle}
                  aria-label={tr('All Questions')}
                  aria-expanded={allQuestionsOpen || isPdfModeActive}
                  aria-controls={allQuestionsBodyId}
                  onClick={() => {
                    if (!allQuestionsOpen) {
                      setAnswerSectionsOpen({
                        binary: true,
                        freeform: true,
                        rating: true,
                        multichoice: true,
                        quadratic: true,
                      });
                    }
                    setAllQuestionsOpen(!allQuestionsOpen);
                  }}
                >
                  <FontAwesomeIcon icon={allQuestionsOpen || isPdfModeActive ? faCaretUp : faCaretDown} />
                  {tr('All Questions')}
                  <span className={`${styles.pdfIgnore} ${styles.allQuestionsToggleLabel}`}>
                    <PolisReportSectionToggleLabel open={allQuestionsOpen} />
                  </span>
                </button>
              </h2>
              <div
                id={allQuestionsBodyId}
                className={styles.allQuestionsBody}
                hidden={!allQuestionsOpen && !isPdfModeActive}
              >
                <PolisAnswerSections
                  questions={reportData.answers}
                  pdfMode={isPdfModeActive}
                  openSections={answerSectionsOpen}
                  onToggleSection={(type) => setAnswerSectionsOpen((prev) => ({ ...prev, [type]: !prev[type] }))}
                  openQuestions={openAnswerQuestions}
                  onOpenQuestionsChange={setOpenAnswerQuestions}
                  renderBinaryQuestions={ratingMatrix?.length ? buildQuestionList : undefined}
                  binaryQuestionCount={rankedBinaryQuestions.length}
                />
              </div>
            </section>
            {stats && (
              <>
                {/* LIST OF PARTICIPANTS (NEW) – Appears directly BELOW "All Questions" */}
                <div className={styles.sectionCollapse}>
                  <div
                    className={styles.sectionHeaderRow}
                    style={{ width: '100%', cursor: 'pointer' }}
                    onClick={() => setParticipantsListOpen(!participantsListOpen)}
                  >
                    <h5 className={`${styles.sectionHeader} ${styles.sectionTitle}`}>
                      <FontAwesomeIcon
                        icon={participantsListOpen ? faCaretUp : faCaretDown}
                        style={{ marginRight: '6px' }}
                      />
                      {tr('List of Participants')}
                    </h5>
                    <div className={styles.pdfIgnore} style={{ textAlign: 'right', flex: '1' }}>
                      <PolisReportSectionToggleLabel open={participantsListOpen} />
                    </div>
                  </div>
                  {participantsListOpen ? renderParticipantsList() : null}
                </div>
              </>
            )}

            {footnoteTexts.length > 0 && (
              <div className={`${styles.showWhenPdf} ${styles.footnotesSection}`}>
                <h5 className={styles.footnotesHeading}>{tr('Footnotes')}</h5>
                <ol className={styles.footnotesList}>
                  {footnoteTexts.map((text, index) => (
                    <li key={`polis-footnote-${index + 1}`}>{text}</li>
                  ))}
                </ol>
              </div>
            )}

            {liveReportUrl && (
              <div data-pdf-keep-together className={`${styles.showWhenPdf} ${styles.pdfFooter}`}>
                <div className={styles.pdfFooterQr}>
                  <QRCodeSVG
                    value={liveReportUrl}
                    size={128}
                    bgColor={FIXED_MEDIA_LIGHT}
                    fgColor={FIXED_MEDIA_DARK}
                    level="Q"
                    includeMargin={true}
                  />
                </div>
                <div className={styles.pdfFooterMeta}>
                  <div className={styles.pdfFooterLabel}>{tr('Live report')}</div>
                  <div className={styles.pdfFooterLink}>{liveReportUrl}</div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {/* --- End Report Content --- */}

      {/* Tooltips should not appear in PDF; forcibly hidden above but also .pdfIgnore */}
      {enableTooltips && hoveredContent && (
        <div
          className={`${styles.beeTooltip} ${styles.pdfIgnore}`}
          role="tooltip"
          style={{
            left: tooltipPos.x,
            top: tooltipPos.y,
          }}
          onMouseEnter={cancelTooltipHide}
          onMouseLeave={() => scheduleTooltipHide(450)}
        >
          {hoveredContent}
        </div>
      )}
    </div>
  );
}
