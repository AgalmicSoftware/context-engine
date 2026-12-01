import {
  normalizePolisBinaryVote,
  parseReportResponse,
  readReportAnswer,
  reportQuestionMetadata,
} from './polisReportAnswers';
import * as d3 from 'd3';

import { clusterUMAPPointsKmeans, doUMAP } from '../../utilities/survey/consensusMath';
import { readStoredRating } from '../../utilities/survey/storedRating';
import demoData from '../../variables/demo/demo_polis_data.json';
import { CE_DEMO_SESSION_SLUGS, POLIS_DEMO_DATA_AUTOLOAD_SLUGS } from '../../variables/appConfig.js';
import { getChainById } from '../../variables/chains.js';
import { analyzeClusterOpinions } from '../../utilities/ai/aiClient.js';
import { peekCacheSync } from '../../utilities/cache/cacheScripts.js';
import { normalizeSessionSlug } from '../../utilities/session/sessionNaming.js';
import { isResponseAllowedForSessionSlug } from '../../utilities/session/responseSessionScope.js';
import { canonicalizeLegacySessionAlias } from '../../utilities/session/sessionDemoCompat.js';
import {
  readSurveyToolScopedCacheNode,
  resolveSurveyToolWorkerTargetSignature,
} from '../SurveyTool/surveyToolWorkerCacheIsolation';
import { WORKER_CANONICAL_CACHE_SCOPE_KEY } from '../../utilities/survey/workerCanonicalCacheIdentity';
import { resolveDemoPolisDataset } from '../../utilities/demo/demoPolisDatasets';
import { withPolisReportDemoAnswers } from '../../utilities/demo/polisReportDemoAnswers';
import { generateBlockieDataUrl } from 'utilities/ui/blockieAvatars.js';
import {
  getHistoricalFigureAvatarOrBlockie,
  getHistoricalFigureBlockie,
} from 'utilities/ui/historicalFigureAvatars.js';
import { createLogger } from 'utilities/logging.js';
import type { WorkerResponseLoadProgress } from '../../utilities/survey/workerResponseHydration';
import { tr } from '../../utilities/i18n/translate';

export { normalizePolisBinaryVote } from './polisReportAnswers';

export { resolveJsPdfConstructor } from '../../utilities/ui/browserPdfExport';

const surveyLog = createLogger('surveys');

export type UnknownRecord = Record<string, unknown>;
export type StringMap = Record<string, string>;
export type NumberMap = Record<string, number>;
export type BooleanMap = Record<string, boolean>;
export type ConcretePolisVote = -1 | 0 | 1;
export type PolisVote = ConcretePolisVote | null;
export type RatingMatrix = PolisVote[][];
export type EmbeddingChoice = 'UMAP' | 'SVD' | 'POLIS';

export interface PolisResponseRow extends UnknownRecord {
  responder?: string | null;
  questionId?: string | null;
  response?: string | null;
}

export type PolisQuestionResponses = Record<string, PolisResponseRow[]>;

export interface PolisQuestionMeta extends UnknownRecord {
  tags?: unknown[];
  type?: unknown;
  creator?: unknown;
}

export interface PolisSbtEntry extends UnknownRecord {
  name?: string;
  address?: string;
  mintedAddresses?: string[];
  burnedAddresses?: string[];
  mintedCountByAddress?: unknown;
  burnedCountByAddress?: unknown;
  countsLoaded?: boolean;
  countsScanCheckpoint?: unknown;
}

export interface PolisSbtSelection extends UnknownRecord {
  name?: string;
  address: string;
}

export interface PolisSbtFilter extends UnknownRecord {
  selectedSBTGroupsResponder?: PolisSbtSelection[];
  excludedSBTGroupsResponder?: PolisSbtSelection[];
  selectedSBTGroupsCreator?: PolisSbtSelection[];
  excludedSBTGroupsCreator?: PolisSbtSelection[];
  selectedSBTGroups?: PolisSbtSelection[];
  excludedSBTGroups?: PolisSbtSelection[];
}

export interface PolisFilterState extends UnknownRecord {
  selectedTags?: unknown[];
  tag?: string;
  tags?: string | unknown[];
  includeTags?: string | unknown[];
  questionTypes?: unknown[];
  sbtFilter?: PolisSbtFilter | null;
  workerGroupFilter?: unknown;
  topQuestions?: {
    count?: unknown;
    by?: unknown;
  };
  onlyVerifiedHumans?: boolean;
}

export interface PolisStats {
  nParticipants: number;
  nComments: number;
  totalVotes: number;
  votesPerVoterAvg: number;
}

export interface PolisPoint extends UnknownRecord {
  x: number;
  y: number;
  index: number;
}

export interface PolisRepresentativeQuestion extends UnknownRecord {
  label: string;
  questionIndex: number;
  prompt: string;
  difference: number | null;
  repfulFor?: string;
}

export type PolisRepQuestionsMap = Record<string, PolisRepresentativeQuestion[]>;

export interface PolisClusterAnalysisResult {
  short: string;
  long: string;
  name?: string;
}

export type PolisAnalysisCacheByCluster = Record<string, PolisClusterAnalysisResult>;
export type PolisAnalysisCacheByKey = Record<string, PolisAnalysisCacheByCluster>;
export type PolisAnalysisErrorsByKey = Record<string, StringMap>;

export interface PrecomputedDemoClusterState {
  clusterCount: number;
  clusterAssignments: number[];
  repQuestions: PolisRepQuestionsMap;
  clusterCollapseState: BooleanMap;
  analysisCacheByClusterIndex: PolisAnalysisCacheByCluster;
  commentStats?: PolisCommentStat[];
}

export interface PolisCommentStat extends UnknownRecord {
  commentIndex: number;
  extremity: number;
  agrees: number;
  disagrees: number;
  unsure?: number;
  total: number;
}

export interface RatingMatrixBuildResult {
  matrix: RatingMatrix | null;
  responders: string[];
  questions: string[];
  promptsMap: StringMap;
  displayNamesMap?: StringMap;
  /** Responders whose answers say they are AI agents. */
  agents?: string[];
  /** What those agents' answers say about them, where they say anything. */
  agentDetails?: Record<string, PolisAgentDetail>;
}

/** An agent's own account of its model, and the link label (`?src=`) it came in by: neither is verified. */
export type PolisAgentDetail = { model?: string; source?: string };

export interface PolisReportProps {
  [key: string]: unknown;
  onRequestLogin?: () => void;
  /** Told whether the Report shows its own Retry for answers that did not load. */
  onAnswersRetryShown?: (shown: boolean) => void;
  onFilterChange?: (filterState: unknown) => void;
  questionResponses?: PolisQuestionResponses | UnknownRecord | null;
  network?: UnknownRecord | null;
  disclaimersActive?: boolean;
  sbtFilterString?: string;
  filterState?: PolisFilterState | null;
  sessionName?: unknown;
  sessionInfo?: unknown;
  onePageDemo?: boolean;
  demoMode?: boolean;
  demoDataFirstLoad?: boolean;
  demoDataBySlug?: unknown;
  miniMode?: boolean;
  isQuestionCacheReady?: boolean;
  isResponsesCacheReady?: boolean;
  questionScanProgress?: UnknownRecord | null;
  questionResponsesNonce?: number;
  networkChainId?: number | string | null;
  slug?: string;
  sessionSlug?: string;
  sessionConfig?: unknown;
}

export type DoUMAPFn = (data: number[][], nNeighbors: number, randomSeed: number) => [number, number][];
export type ClusterPointsFn = (points: PolisPoint[], clusterCount: number, randomSeed: number) => number[];
export type AnalyzeClusterOpinionsFn = (
  payload: UnknownRecord,
  allClustersData: UnknownRecord,
  options: { sessionSlug: string; sessionConfig?: unknown; context?: UnknownRecord },
) => Promise<Partial<PolisClusterAnalysisResult>>;

export type D3LinearScale = {
  domain(values: [number, number]): {
    range(values: [number, number]): (value: number) => number;
  };
};

export type D3ReportApi = {
  schemeCategory10: readonly string[];
  polygonHull(points: [number, number][]): [number, number][] | null;
  min(values: number[]): number | undefined;
  max(values: number[]): number | undefined;
  scaleLinear(): D3LinearScale;
  line(): (points: [number, number][]) => string | null;
};

export type RuntimeFunction = (...args: unknown[]) => unknown;
const d3Runtime = Object(d3) as Record<string, unknown>;
const getD3Function = (key: string): RuntimeFunction => {
  const fn = d3Runtime[key];
  if (typeof fn !== 'function') {
    throw new Error(`d3.${key} is not available.`);
  }
  return fn as RuntimeFunction;
};
const getD3StringArray = (key: string): readonly string[] => {
  const value = d3Runtime[key];
  if (!Array.isArray(value)) {
    throw new Error(`d3.${key} is not available.`);
  }
  return value.map(String);
};

export const d3Report: D3ReportApi = {
  schemeCategory10: getD3StringArray('schemeCategory10'),
  polygonHull: (points) => Reflect.apply(getD3Function('polygonHull'), d3, [points]) as [number, number][] | null,
  min: (values) => Reflect.apply(getD3Function('min'), d3, [values]) as number | undefined,
  max: (values) => Reflect.apply(getD3Function('max'), d3, [values]) as number | undefined,
  scaleLinear: () => Reflect.apply(getD3Function('scaleLinear'), d3, []) as D3LinearScale,
  line: () => Reflect.apply(getD3Function('line'), d3, []) as (points: [number, number][]) => string | null,
};
export const doUMAPTyped: DoUMAPFn = (data, nNeighbors, randomSeed) =>
  Reflect.apply(doUMAP, null, [data, nNeighbors, randomSeed]) as [number, number][];
export const clusterUMAPPointsKmeansTyped: ClusterPointsFn = (points, clusterCount, randomSeed) =>
  Reflect.apply(clusterUMAPPointsKmeans, null, [points, clusterCount, randomSeed]) as number[];

export interface ExploratoryGroups {
  /** Each participant's group on the map, by participant index. */
  assignments: number[];
  /** The same, with -1 for anyone outside the analysis, for every count and comparison. */
  analytical: number[];
}

/**
 * Exploratory groups, formed the way automatic ones are: people in the analysis define the groups, and everyone
 * else is shown in the nearest one without counting towards it. Without a member list, everyone counts.
 */
export function clusterExploratoryPoints(
  points: PolisPoint[],
  memberIndices: number[] | null | undefined,
  clusterCount: number,
  randomSeed: number,
): ExploratoryGroups {
  const members = memberIndices?.length ? new Set(memberIndices) : null;
  const listedPoints = members ? points.filter((point) => members.has(point.index)) : points;
  const groupPoints = listedPoints.length ? listedPoints : points;
  const groups =
    groupPoints.length < clusterCount
      ? new Array<number>(groupPoints.length).fill(0)
      : clusterUMAPPointsKmeansTyped(groupPoints, clusterCount, randomSeed);

  const groupByPoint = new Map(groupPoints.map((point, position) => [point, groups[position]]));
  const totals = new Map<number, { x: number; y: number; count: number }>();
  groupPoints.forEach((point, position) => {
    const total = totals.get(groups[position]) ?? { x: 0, y: 0, count: 0 };
    totals.set(groups[position], { x: total.x + point.x, y: total.y + point.y, count: total.count + 1 });
  });
  const centers = Array.from(totals, ([group, { x, y, count }]) => ({ group, x: x / count, y: y / count }));
  const nearestGroup = (point: PolisPoint) =>
    centers.reduce(
      (nearest, center) => {
        const distance = (point.x - center.x) ** 2 + (point.y - center.y) ** 2;
        return distance < nearest.distance ? { group: center.group, distance } : nearest;
      },
      { group: 0, distance: Infinity },
    ).group;

  const assignments: number[] = [];
  const analytical: number[] = [];
  points.forEach((point) => {
    const group = groupByPoint.get(point);
    assignments[point.index] = group ?? nearestGroup(point);
    analytical[point.index] = group ?? -1;
  });
  return { assignments, analytical };
}

export const analyzeClusterOpinionsTyped: AnalyzeClusterOpinionsFn = (payload, allClustersData, options) =>
  Reflect.apply(analyzeClusterOpinions, null, [payload, allClustersData, options]) as Promise<
    Partial<PolisClusterAnalysisResult>
  >;
export const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' ? (value as UnknownRecord) : {};
export const getErrorMessage = (error: unknown, fallback = tr('Unknown error')) => {
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string' &&
    error.message.trim()
  ) {
    return error.message;
  }
  return fallback;
};

export const sanitizePolisReportPdfNamePart = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.,-]+|[_.,-]+$/g, '')
    .slice(0, 80);

export const buildPolisReportPdfFilename = (sessionName: unknown, now: Date = new Date()): string => {
  const sessionPart = sanitizePolisReportPdfNamePart(sessionName);
  const timestamp = now.toISOString().replace(/[:.-]/g, '_');
  return `contextEngine_report${sessionPart ? `_${sessionPart}` : ''}_${timestamp}.pdf`;
};

/**************************************************************
 * Helper: parse JSON safely
 **************************************************************/
function safeJsonParse(str: unknown): UnknownRecord | null {
  if (!str) return null;
  if (typeof str === 'object' && !Array.isArray(str)) return str as UnknownRecord;
  try {
    const parsed = JSON.parse(String(str));
    return parsed && typeof parsed === 'object' ? (parsed as UnknownRecord) : null;
  } catch (e) {
    return null;
  }
}

const isPolisDemoFixturePayload = (value: UnknownRecord | null | undefined): boolean =>
  !!value && value.source === 'demo-polis-data';

export const DEFAULT_POLIS_DEMO_DATA = withPolisReportDemoAnswers(demoData);
export const DEFAULT_EXPLORATORY_CLUSTER_COUNT = 3;
const POLIS_DEMO_CLUSTER_ANALYSIS_VERSION = 2;
// Registry-backed demo pages can reuse the shared Context corpus fixture while
// their question/response storage migrates independently.
const BUILT_IN_POLIS_DEMO_DATASETS_BY_SLUG = Object.freeze(
  (Array.isArray(CE_DEMO_SESSION_SLUGS) ? CE_DEMO_SESSION_SLUGS : ['demo']).reduce<Record<string, unknown>>(
    (acc, rawSlug) => {
      const slug = normalizeSessionSlug(rawSlug);
      if (slug) acc[slug] = withPolisReportDemoAnswers(resolveDemoPolisDataset(slug, demoData));
      return acc;
    },
    { demo: DEFAULT_POLIS_DEMO_DATA },
  ),
);

// Only the fixtures that ship with the app have simulated-user profile pages.
export function isBuiltInPolisDemoDataset(dataset: unknown): boolean {
  return !!dataset && Object.values(BUILT_IN_POLIS_DEMO_DATASETS_BY_SLUG).includes(dataset);
}

export function buildPolisDemoDatasetsBySlug(demoDataBySlug: unknown = null) {
  const out: Record<string, unknown> = { ...BUILT_IN_POLIS_DEMO_DATASETS_BY_SLUG };
  if (!demoDataBySlug || typeof demoDataBySlug !== 'object' || Array.isArray(demoDataBySlug)) {
    return out;
  }
  Object.entries(demoDataBySlug).forEach(([rawSlug, value]) => {
    const slug = normalizeSessionSlug(rawSlug);
    if (!slug || !value || typeof value !== 'object') return;
    out[slug] = value;
  });
  return out;
}

function resolvePolisDemoDatasetsBySlug(options: { datasetsBySlug?: unknown; demoDataBySlug?: unknown } = {}) {
  if (options?.datasetsBySlug && typeof options.datasetsBySlug === 'object' && !Array.isArray(options.datasetsBySlug)) {
    return options.datasetsBySlug as Record<string, unknown>;
  }
  return buildPolisDemoDatasetsBySlug(options?.demoDataBySlug);
}

const resolvePolisReadSlugs = (baseSlug: unknown = '') => {
  const normalizedBaseSlug = normalizeSessionSlug(baseSlug);
  return [normalizedBaseSlug];
};

const POLIS_DEMO_AUTOLOAD_SLUG_SET = new Set<string>(
  Array.isArray(POLIS_DEMO_DATA_AUTOLOAD_SLUGS)
    ? POLIS_DEMO_DATA_AUTOLOAD_SLUGS.map((slug: unknown) => normalizeSessionSlug(slug))
    : [],
);

export function getPolisHistoricalParticipantAvatar(displayName: unknown = '', fallbackSeed: unknown = '') {
  const normalizedDisplayName = String(displayName || '').trim();
  if (!normalizedDisplayName) return '';
  return getHistoricalFigureAvatarOrBlockie(normalizedDisplayName, {
    preferBlockie: false,
    fallbackSeed: normalizedDisplayName || String(fallbackSeed || ''),
  });
}

export function getPolisHistoricalParticipantBlockie(displayName: unknown = '', fallbackSeed: unknown = '') {
  const normalizedDisplayName = String(displayName || '').trim();
  if (!normalizedDisplayName) return generateBlockieDataUrl(String(fallbackSeed || '').toLowerCase(), 8, 4);
  return getHistoricalFigureBlockie(normalizedDisplayName, {
    fallbackSeed: normalizedDisplayName || String(fallbackSeed || ''),
  });
}

const SUPERSCRIPT_DIGITS: Record<string, string> = Object.freeze({
  0: '⁰',
  1: '¹',
  2: '²',
  3: '³',
  4: '⁴',
  5: '⁵',
  6: '⁶',
  7: '⁷',
  8: '⁸',
  9: '⁹',
});

export function formatSuperscriptNumber(value: unknown) {
  return String(value ?? '')
    .split('')
    .map((char) => SUPERSCRIPT_DIGITS[char] || char)
    .join('');
}

export function hasPolisDemoDatasetForSlug(
  slugIn: unknown = '',
  options: { datasetsBySlug?: unknown; demoDataBySlug?: unknown } = {},
) {
  const datasetsBySlug = resolvePolisDemoDatasetsBySlug(options);
  const slug = normalizeSessionSlug(slugIn);
  if (!slug) return false;
  return Object.prototype.hasOwnProperty.call(datasetsBySlug, slug);
}

export function getPolisDemoDatasetForSlug(
  slugIn: unknown = '',
  options: { datasetsBySlug?: unknown; demoDataBySlug?: unknown; allowFallback?: boolean } = {},
) {
  const datasetsBySlug = resolvePolisDemoDatasetsBySlug(options);
  const allowFallback = options?.allowFallback !== false;
  const slug = normalizeSessionSlug(slugIn);
  if (slug && Object.prototype.hasOwnProperty.call(datasetsBySlug, slug)) return datasetsBySlug[slug];
  return allowFallback ? DEFAULT_POLIS_DEMO_DATA : null;
}

export function shouldAutoEnablePolisDemoData(
  input: {
    slug?: unknown;
    sessionSlug?: unknown;
    demoDataFirstLoad?: boolean;
    datasetsBySlug?: unknown;
    demoDataBySlug?: unknown;
  } = {},
) {
  const slug = normalizeSessionSlug(input?.slug ?? input?.sessionSlug ?? '');
  if (input?.demoDataFirstLoad) {
    return slug === 'demo' || hasPolisDemoDatasetForSlug(slug, input);
  }
  return POLIS_DEMO_AUTOLOAD_SLUG_SET.has(slug) && hasPolisDemoDatasetForSlug(slug, input);
}

// AI cluster summaries are keyed on what they were written from: the prompts,
// who is in each cluster, and the votes. A refresh that changes none of these
// keeps its summaries; any changed vote, prompt or membership replaces them.
export function buildClusterAnalysisDataKey({
  activeClusterAssignments = [],
  activeClusterCount = 0,
  activeRepQuestions = {},
  embeddingChoice = '',
  ratingMatrix = [],
  questionPrompts = {},
  allQuestions = [],
  allResponders = [],
}: {
  activeClusterAssignments?: number[];
  activeClusterCount?: number;
  activeRepQuestions?: PolisRepQuestionsMap;
  embeddingChoice?: string;
  ratingMatrix?: RatingMatrix | null;
  questionPrompts?: StringMap;
  allQuestions?: string[];
  allResponders?: string[];
} = {}) {
  const assignmentHash = (Array.isArray(activeClusterAssignments) ? activeClusterAssignments : []).reduce(
    (acc, val) => {
      return (acc * 31 + (val + 1)) % 1000000007;
    },
    7,
  );
  const promptEntries = Object.entries(questionPrompts || {});
  let promptsHash = 0;
  promptEntries.forEach(([key, value]) => {
    const text = `${key}:${value || ''}`;
    for (let i = 0; i < text.length; i += 1) {
      promptsHash = (promptsHash * 33 + text.charCodeAt(i)) % 1000000007;
    }
  });
  const questionCount = allQuestions?.length || 0;
  const repCount = Object.keys(activeRepQuestions || {}).length;
  // The votes decide each cluster's statements and counts. Two independent
  // hashes keep an accidental match between different vote sets negligible.
  let votesHash = 0;
  let votesCheck = 0;
  (Array.isArray(ratingMatrix) ? ratingMatrix : []).forEach((row) => {
    [...(Array.isArray(row) ? row : []), 'end'].forEach((vote) => {
      const code = vote === 1 ? 1 : vote === -1 ? 2 : vote === 0 ? 3 : vote === 'end' ? 5 : 4;
      votesHash = (votesHash * 7 + code) % 1000000007;
      votesCheck = (votesCheck * 11 + code) % 998244353;
    });
  });

  return `${embeddingChoice}-${activeClusterCount}-${questionCount}-${promptEntries.length}-${repCount}-${assignmentHash}-${promptsHash}-${votesHash}.${votesCheck}-${JSON.stringify(allResponders)}`;
}

// AI cluster summaries are kept for the few most recent views, so switching
// back to one does not repeat paid analysis, but the cache cannot grow forever.
export const POLIS_ANALYSIS_CACHE_KEY_LIMIT = 6;

export function rememberClusterAnalysis<T>(cache: Record<string, T>, key: string, entry: T): Record<string, T> {
  const recentKeys = Object.keys(cache)
    .filter((cachedKey) => cachedKey !== key)
    .slice(1 - POLIS_ANALYSIS_CACHE_KEY_LIMIT);
  return { ...Object.fromEntries(recentKeys.map((cachedKey) => [cachedKey, cache[cachedKey]])), [key]: entry };
}

/**************************************************************
 * Helper: applyFilterStateToAggregator
 * Filters the aggregator BEFORE building the rating matrix.
 * - questionResponses: { [qId]: Array<{ responder, questionId, response }> }
 * - network: chain object (uses network.id to read caches)
 * - filterState: QuestionFilter state from parent (see types in prompt)
 *
 * Returns a pruned aggregator with only filtered question IDs and
 * per-question filtered response arrays.
 *
 * Notes:
 *  - Active tag/type filters require a metadata match.
 *  - Demo callers supply fixture question metadata instead of relying on caches.
 **************************************************************/
export function readPolisReportCacheContext(
  network: UnknownRecord | null | undefined,
  sessionSlug: unknown,
  sessionConfig?: unknown,
) {
  // Resolve group slug (optional param -> URL path fallback)
  const resolveSlug = () => {
    if (typeof sessionSlug === 'string') {
      return canonicalizeLegacySessionAlias(sessionSlug);
    }
    try {
      const p =
        typeof window !== 'undefined' && window.location && window.location.pathname ? window.location.pathname : '';
      if (p.startsWith('/session/')) {
        const s = (p.split('/').filter(Boolean)[1] || '').trim();
        if (!s) return '';
        return canonicalizeLegacySessionAlias(s);
      }
    } catch (e) {
      surveyLog.warn('PolisReport: fallback', e);
    }
    return ''; // default to general
  };
  const slug = resolveSlug();
  const readSlugs = resolvePolisReadSlugs(slug);
  const workerTarget = resolveSurveyToolWorkerTargetSignature({ sessionConfig, sessionSlug: slug });
  const cacheScope = workerTarget.isWorkerCanonical
    ? workerTarget.valid
      ? WORKER_CANONICAL_CACHE_SCOPE_KEY
      : null
    : network?.id != null
      ? String(network.id)
      : null;

  // Safe cache reads (group-aware dg:* keys)
  const qMap: Record<string, PolisQuestionMeta> = {};
  let workerResponseHydrationStatus = '';
  let workerResponseOverReadLimit = false;
  let workerResponseLoadProgress: WorkerResponseLoadProgress | null = null;
  const sbtList: Record<string, PolisSbtEntry> = {};
  readSlugs.forEach((readSlug) => {
    const qParsed = peekCacheSync('questionsCache', readSlug, { clone: false });
    const sParsed = peekCacheSync('sbtCache', readSlug, { clone: false });
    const qCache = (qParsed || null) as Record<string, { questions?: Record<string, PolisQuestionMeta> }> | null;
    const sCache = (sParsed || null) as Record<string, { sbtList?: Record<string, PolisSbtEntry> }> | null;
    // Regression guard: Worker sessions have no numeric network ID, and their
    // shared `worker` bucket is readable only when its canonical identity matches.
    const questionNode = cacheScope
      ? readSurveyToolScopedCacheNode({
          cache: qCache,
          cacheScope,
          sessionConfig,
          sessionSlug: readSlug,
        })
      : null;
    const sbtNode = cacheScope
      ? readSurveyToolScopedCacheNode({
          cache: sCache,
          cacheScope,
          sessionConfig,
          sessionSlug: readSlug,
        })
      : null;
    if (workerTarget.isWorkerCanonical && readSlug === slug) {
      workerResponseHydrationStatus = String(questionNode?.workerResponseHydrationStatus || '');
      workerResponseOverReadLimit = questionNode?.workerResponseOverReadLimit === true;
      const progress = questionNode?.workerResponseLoadProgress as WorkerResponseLoadProgress | undefined;
      workerResponseLoadProgress =
        progress && Number.isFinite(progress.loaded) && Number.isFinite(progress.listed) ? progress : null;
    }
    const scopedQuestions =
      questionNode?.questions && typeof questionNode.questions === 'object'
        ? (questionNode.questions as Record<string, PolisQuestionMeta>)
        : {};
    const scopedSbtList =
      sbtNode?.sbtList && typeof sbtNode.sbtList === 'object' ? (sbtNode.sbtList as Record<string, PolisSbtEntry>) : {};

    Object.keys(scopedQuestions).forEach((questionId) => {
      const lowerQuestionId = String(questionId || '').toLowerCase();
      if (!lowerQuestionId || Object.prototype.hasOwnProperty.call(qMap, lowerQuestionId)) return;
      qMap[lowerQuestionId] = scopedQuestions[questionId];
    });
    Object.assign(sbtList, scopedSbtList);
  });

  return {
    qMap,
    sbtList,
    workerResponseHydrationStatus,
    workerResponseOverReadLimit,
    // Assigned inside the forEach above, which narrowing does not see.
    workerResponseLoadProgress: workerResponseLoadProgress as WorkerResponseLoadProgress | null,
  };
}

export function applyFilterStateToAggregator(
  questionResponses: PolisQuestionResponses | UnknownRecord | null | undefined,
  network: UnknownRecord | null | undefined,
  filterState: PolisFilterState | null | undefined,
  sessionSlug: unknown,
  sessionConfig?: unknown,
  questionMetadata: Record<string, PolisQuestionMeta> = {},
  options: { allowDemo?: boolean } = {},
): PolisQuestionResponses {
  if (!questionResponses || typeof questionResponses !== 'object') return {};

  const { qMap: cachedQuestions, sbtList } = readPolisReportCacheContext(network, sessionSlug, sessionConfig);
  const qMap = { ...cachedQuestions, ...questionMetadata };

  // ---- Build combined tag set (lowercased) ----
  const combinedTagSet = new Set<string>();
  if (Array.isArray(filterState?.selectedTags)) {
    filterState.selectedTags
      .map((t) => String(t).trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => combinedTagSet.add(t));
  }
  // ---- NEW: accept additional tag filter shapes (comma-strings or arrays) ----
  if (typeof filterState?.tag === 'string' && filterState.tag.trim() !== '') {
    filterState.tag
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => combinedTagSet.add(t));
  }
  if (Array.isArray(filterState?.tags)) {
    filterState.tags
      .map((t) => String(t).trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => combinedTagSet.add(t));
  }
  if (typeof filterState?.tags === 'string' && filterState.tags.trim() !== '') {
    filterState.tags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => combinedTagSet.add(t));
  }
  if (Array.isArray(filterState?.includeTags)) {
    filterState.includeTags
      .map((t) => String(t).trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => combinedTagSet.add(t));
  }
  if (typeof filterState?.includeTags === 'string' && filterState.includeTags.trim() !== '') {
    filterState.includeTags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .forEach((t) => combinedTagSet.add(t));
  }

  // ---- Question types set (lowercased) ----
  const typesSet = new Set<string>(
    Array.isArray(filterState?.questionTypes) ? filterState.questionTypes.map((s) => String(s).toLowerCase()) : [],
  );

  // ---- SBT helpers ----
  const sbtFilter = filterState?.sbtFilter || null;
  const toLowerAddr = (x: unknown) =>
    (x && typeof x === 'object' && 'address' in x ? String(x.address).toLowerCase() : '').trim();
  const normalizeAddressCountMap = (value: unknown = null): NumberMap => {
    const out: NumberMap = {};
    Object.entries(value && typeof value === 'object' ? value : {}).forEach(([addrRaw, countRaw]) => {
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

  function isAddrInSbt(sbtAddrLower: string, personLower: string) {
    if (!sbtAddrLower || !personLower) return false;
    const entry = sbtList[sbtAddrLower];
    if (!entry) return false;
    const checkpointBackedPartialCounts =
      entry?.countsLoaded !== true && !!entry?.countsScanCheckpoint && typeof entry.countsScanCheckpoint === 'object';
    const mintedCountMap = normalizeAddressCountMap(entry.mintedCountByAddress);
    const burnedCountMap = normalizeAddressCountMap(entry.burnedCountByAddress);
    if (
      !checkpointBackedPartialCounts &&
      (Object.keys(mintedCountMap).length > 0 || Object.keys(burnedCountMap).length > 0)
    ) {
      return Number(mintedCountMap[personLower] || 0) > Number(burnedCountMap[personLower] || 0);
    }
    if (checkpointBackedPartialCounts) return false;
    const minted = Array.isArray(entry.mintedAddresses) ? entry.mintedAddresses : [];
    const burned = Array.isArray(entry.burnedAddresses) ? entry.burnedAddresses : [];
    const inMinted = minted.includes(personLower);
    const inBurned = burned.includes(personLower);
    return inMinted && !inBurned;
  }

  function isMemberOfAny(personLower: string, groupListLower: string[]) {
    if (!personLower || !Array.isArray(groupListLower) || groupListLower.length === 0) return false;
    for (const g of groupListLower) {
      if (!g) continue;
      if (isAddrInSbt(g, personLower)) return true;
    }
    return false;
  }

  // Responder SBT lists (new + legacy)
  const incResponderGroupsLower = [
    ...(Array.isArray(sbtFilter?.selectedSBTGroupsResponder) ? sbtFilter.selectedSBTGroupsResponder : []),
    ...(Array.isArray(sbtFilter?.selectedSBTGroups) ? sbtFilter.selectedSBTGroups : []),
  ]
    .map(toLowerAddr)
    .filter(Boolean);

  const excResponderGroupsLower = [
    ...(Array.isArray(sbtFilter?.excludedSBTGroupsResponder) ? sbtFilter.excludedSBTGroupsResponder : []),
    ...(Array.isArray(sbtFilter?.excludedSBTGroups) ? sbtFilter.excludedSBTGroups : []),
  ]
    .map(toLowerAddr)
    .filter(Boolean);

  // Creator SBT lists (new only)
  const incCreatorGroupsLower = Array.isArray(sbtFilter?.selectedSBTGroupsCreator)
    ? sbtFilter.selectedSBTGroupsCreator.map(toLowerAddr).filter(Boolean)
    : [];
  const excCreatorGroupsLower = Array.isArray(sbtFilter?.excludedSBTGroupsCreator)
    ? sbtFilter.excludedSBTGroupsCreator.map(toLowerAddr).filter(Boolean)
    : [];

  // --- Build filtered aggregator ---
  let filteredAgg: PolisQuestionResponses = {};

  Object.entries(questionResponses).forEach(([qId, arr]) => {
    const qIdLower = String(qId || '').toLowerCase();

    // Question metadata (may be missing)
    const firstPayload = Array.isArray(arr) ? parseReportResponse(arr[0]?.response) : {};
    const qMeta = reportQuestionMetadata(qMap[qIdLower], firstPayload);
    const qTagsLower = Array.isArray(qMeta?.tags) ? qMeta.tags.map((t) => String(t).trim().toLowerCase()) : null;
    const qTypeLower = qMeta?.type ? String(qMeta.type).toLowerCase() : null;
    const creatorLower = qMeta?.creator ? String(qMeta.creator).toLowerCase() : null;

    // 1) Tags belong to the question; never match respondent attributes.
    if (combinedTagSet.size > 0) {
      const hasAny = qTagsLower?.some((t) => combinedTagSet.has(t));
      if (!hasAny) return; // skip this question
    }
    // Missing question tags cannot establish a match to an active tag filter.

    // 2) Explicit type filters require a known matching question type.
    if (typesSet.size > 0 && (!qTypeLower || !typesSet.has(qTypeLower))) {
      return;
    }

    // 3) Creator SBT rules: gate entire question
    if (incCreatorGroupsLower.length > 0) {
      // If creator unknown, skip gating (do NOT drop due to cache miss).
      if (creatorLower) {
        const ok = isMemberOfAny(creatorLower, incCreatorGroupsLower);
        if (!ok) return;
      }
    }
    if (excCreatorGroupsLower.length > 0) {
      if (creatorLower) {
        const bad = isMemberOfAny(creatorLower, excCreatorGroupsLower);
        if (bad) return;
      }
    }

    // 4) Responder SBT rules: filter per-response
    const nextArr: PolisResponseRow[] = [];
    const originalArr = Array.isArray(arr) ? (arr as PolisResponseRow[]) : [];
    for (const respObj of originalArr) {
      const payload = parseReportResponse(respObj?.response);
      if (!options.allowDemo && isPolisDemoFixturePayload(payload)) continue;
      if (!isPolisRealRowAllowedForSession(respObj, payload, sessionSlug)) continue;
      const responderLower = respObj?.responder ? String(respObj.responder).toLowerCase() : '';
      if (!responderLower) continue;

      // Inclusion lists (union): if present, responder must be in at least one
      if (incResponderGroupsLower.length > 0) {
        if (!isMemberOfAny(responderLower, incResponderGroupsLower)) {
          continue;
        }
      }
      // Exclusion lists (union): drop if responder is in any excluded group
      if (excResponderGroupsLower.length > 0) {
        if (isMemberOfAny(responderLower, excResponderGroupsLower)) {
          continue;
        }
      }
      nextArr.push(respObj);
    }

    if (nextArr.length > 0) {
      filteredAgg[qId] = nextArr;
    }
  });

  // 5) Top questions (after the above)
  const top = filterState?.topQuestions;
  const topCount = Number(top?.count || 0);
  const topBy =
    top?.by === 'responses' ? 'responses' : top?.by === 'conviction' || top?.by === 'importance' ? 'importance' : null;

  if (topBy && topCount > 0) {
    const scored = Object.entries(filteredAgg).map(([qId, arr]) => {
      let score = 0;
      for (const r of arr) {
        const parsed = safeJsonParse(r?.response);
        if (!parsed) continue;
        const question = reportQuestionMetadata(qMap[qId.toLowerCase()], parsed);
        const answer = asRecord(parsed.answer);
        if (answer.encrypted) continue;

        if (topBy === 'responses') {
          if (
            question.type === 'binary'
              ? normalizePolisBinaryVote(answer.value) !== null
              : readReportAnswer(parsed, question) !== null
          ) {
            score += 1;
          }
        } else {
          score += readStoredRating(parsed.importance) ?? readStoredRating(parsed.conviction) ?? 0;
        }
      }
      return { qId, score };
    });

    // Sort descending by score
    scored.sort((a, b) => b.score - a.score);

    const keep = scored.slice(0, Math.min(topCount, scored.length)).map((s) => s.qId);
    const keepSet = new Set(keep);

    const limited: PolisQuestionResponses = {};
    Object.keys(filteredAgg).forEach((qid) => {
      if (keepSet.has(qid)) limited[qid] = filteredAgg[qid];
    });
    filteredAgg = limited;
  }

  // onlyVerifiedHumans: If true but no SBT constraints exist, no-op per spec.
  // (If there is already an SBT include list for humans, it's already applied above.)

  return filteredAgg;
}

/***************************************************************
 * Build rating matrix from real or from the included demo
 *
 * We only consider question responses of type 'binary'.
 *   That means we only parse if r.response has { type: 'binary' } and
 *   answer { value: 'Agree' | 'Disagree' | 'Unsure' }, including
 *   legacy yes/no/0/1 encodings from older response payloads.
 ***************************************************************/
function isPolisRealRowAllowedForSession(
  row: PolisResponseRow,
  parsedResponse: UnknownRecord | null,
  sessionSlug: unknown = '',
): boolean {
  return (
    isResponseAllowedForSessionSlug(row, sessionSlug) && isResponseAllowedForSessionSlug(parsedResponse, sessionSlug)
  );
}

// Stored text from an answer: shown as plain text, without control characters, and short.
const AGENT_DETAIL_CHARS = 40;
const cleanAgentDetail = (value: unknown): string => {
  const text = typeof value === 'string' ? value.replace(/\p{C}/gu, '').trim().replace(/\s+/g, ' ') : '';
  const chars = Array.from(text);
  return chars.length > AGENT_DETAIL_CHARS ? `${chars.slice(0, AGENT_DETAIL_CHARS - 1).join('')}…` : text;
};

/** The model and source an agent's answer gives, or null when it gives neither. */
export const readPolisAgentDetail = (parsed: UnknownRecord): PolisAgentDetail | null => {
  const model = cleanAgentDetail(asRecord(parsed.participant).modelId);
  const source = cleanAgentDetail(asRecord(parsed.recruitment).source);
  return model || source ? { ...(model ? { model } : {}), ...(source ? { source } : {}) } : null;
};

/**
 * What an agent's mark says on hover or focus. An agent's answers say it is one, unverified, so the mark sits
 * beside the name rather than in it, where a bracket could be taken for part of the name.
 */
export const polisAgentLabel = (detail?: PolisAgentDetail): string => {
  const model = detail?.model || '';
  const source = detail?.source || '';
  if (model && source) return tr('AI agent · {model} · from {source} · self-reported', { model, source });
  if (model) return tr('AI agent · {model} · self-reported', { model });
  if (source) return tr('AI agent · from {source} · self-reported', { source });
  return tr('AI agent · self-reported');
};

export function buildRatingMatrixFromRealData(
  realQR: PolisQuestionResponses | UnknownRecord,
  options: { sessionSlug?: unknown; allowDemo?: boolean; metadata?: Record<string, unknown> } = {},
): RatingMatrixBuildResult {
  if (!realQR || typeof realQR !== 'object') {
    return { matrix: null, responders: [], questions: [], promptsMap: {}, displayNamesMap: {} };
  }
  const sessionSlug = options.sessionSlug || '';

  // Collect binary questions deterministically and gather prompts
  const participantsSet = new Set<string>();
  const binaryQuestions: Array<{ qId: string; prompt: string }> = [];
  const promptsMap: StringMap = {};
  const displayNamesMap: StringMap = {};
  const agents = new Set<string>();
  const agentDetails: Record<string, PolisAgentDetail> = {};
  const votesByQuestion = new Map<string, Map<string, ConcretePolisVote>>();

  Object.entries(realQR).forEach(([qId, arr]) => {
    if (!Array.isArray(arr) || arr.length === 0) return;

    // Question metadata decides the type and prompt. A participant payload only
    // fills gaps, as in the answer sections and the summary statistics.
    const firstPayload = (arr as PolisResponseRow[])
      .map((r) => ({ r, parsed: safeJsonParse(r?.response) }))
      .find(
        ({ r, parsed }) =>
          (options.allowDemo || !isPolisDemoFixturePayload(parsed)) &&
          isPolisRealRowAllowedForSession(r, parsed, sessionSlug),
      )?.parsed;
    const question = reportQuestionMetadata(options.metadata?.[qId.toLowerCase()], firstPayload || {});
    if ((question.type || question.questionType) !== 'binary') return; // we only include binary questions
    // i18n-ignore: stored prompts feed the AI's cluster analysis and its cache key, which stay English
    const prompt = String(question.prompt || '').trim() || '(No prompt)';

    binaryQuestions.push({ qId, prompt });
    promptsMap[qId] = prompt;

    // Only a readable Agree/Unsure/Disagree vote makes someone a participant.
    // Comment-only, rating-only, cleared and encrypted rows would otherwise be
    // plotted and clustered as participants who voted on nothing.
    const votes = new Map<string, ConcretePolisVote>();
    votesByQuestion.set(qId, votes);
    for (const r of arr) {
      const parsed = safeJsonParse(r?.response);
      // Skip a row whose payload claims another question type.
      if (!parsed || (parsed.type && parsed.type !== 'binary')) continue;
      if (!options.allowDemo && isPolisDemoFixturePayload(parsed)) continue;
      if (!isPolisRealRowAllowedForSession(r, parsed, sessionSlug)) continue;
      const answer = asRecord(parsed.answer);
      const vote = answer.encrypted ? null : normalizePolisBinaryVote(answer.value);
      const responder = String(r?.responder || '').toLowerCase();
      if (!responder || vote === null) continue;
      votes.set(responder, vote);
      participantsSet.add(responder);
      const responderName = String(parsed.responderName || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 160);
      if (responderName && !displayNamesMap[responder]) displayNamesMap[responder] = responderName;
      if (asRecord(parsed.participant).kind === 'agent') {
        agents.add(responder);
        // The first answer to give each field speaks for the agent; later ones fill what it left out.
        const detail = readPolisAgentDetail(parsed);
        if (detail) agentDetails[responder] = { ...detail, ...agentDetails[responder] };
      }
    }
  });

  // No usable questions or participants => bail out
  if (binaryQuestions.length === 0 || participantsSet.size === 0) {
    return { matrix: null, responders: [], questions: [], promptsMap: {}, displayNamesMap: {} };
  }

  // Deterministic ordering
  const questionsSorted = binaryQuestions.map(({ qId }) => qId).sort((a, b) => String(a).localeCompare(String(b)));

  const respondersSorted = Array.from(participantsSet).sort((a, b) => String(a).localeCompare(String(b)));

  // Build index maps
  const questionIndexMap: NumberMap = {};
  questionsSorted.forEach((qId, idx) => {
    questionIndexMap[qId] = idx;
  });

  const participantIndexMap: NumberMap = {};
  respondersSorted.forEach((addr, idx) => {
    participantIndexMap[addr] = idx;
  });

  // Initialize matrix [nQuestions x nParticipants] with nulls
  const numQ = questionsSorted.length;
  const numP = respondersSorted.length;
  const matrix: RatingMatrix = Array.from({ length: numQ }, () => Array(numP).fill(null));

  // Fill matrix with -1 / 0 / 1 for Disagree / Unsure / Agree
  questionsSorted.forEach((qId) => {
    const rowIndex = questionIndexMap[qId];
    votesByQuestion.get(qId)?.forEach((vote, responder) => {
      matrix[rowIndex][participantIndexMap[responder]] = vote;
    });
  });

  return {
    matrix,
    responders: respondersSorted,
    questions: questionsSorted,
    promptsMap,
    displayNamesMap,
    agents: [...agents],
    agentDetails,
  };
}

/**
 * UMAP input: one row per participant. A skipped question takes that
 * question's mean vote, as in the PCA projection; reading a skip as Unsure (0)
 * would pull participants who skipped the same questions together.
 */
export function buildUmapParticipantData(ratingMatrix: RatingMatrix): number[][] {
  const nParticipants = ratingMatrix.reduce((widest, votes) => Math.max(widest, votes.length), 0);
  const means = ratingMatrix.map((votes) => {
    const answered = votes.filter((vote): vote is ConcretePolisVote => vote !== null && vote !== undefined);
    return answered.length ? answered.reduce<number>((sum, vote) => sum + vote, 0) / answered.length : 0;
  });
  return Array.from({ length: nParticipants }, (_, participantIndex) =>
    ratingMatrix.map((votes, questionIndex) => votes[participantIndex] ?? means[questionIndex]),
  );
}

export function buildRatingMatrixFromDemo(demoDataSource: unknown = DEFAULT_POLIS_DEMO_DATA): RatingMatrixBuildResult {
  const demoRecord = demoDataSource && typeof demoDataSource === 'object' ? (demoDataSource as UnknownRecord) : {};
  const commentsArr = Array.isArray(demoRecord.comments) ? (demoRecord.comments as UnknownRecord[]) : [];
  const participantsArr = Array.isArray(demoRecord.participantsVotes)
    ? (demoRecord.participantsVotes as UnknownRecord[])
    : [];

  if (!commentsArr.length || !participantsArr.length) {
    return { matrix: null, responders: [], questions: [], promptsMap: {}, displayNamesMap: {} };
  }

  const binaryComments = commentsArr.filter((c) => {
    const t = String(c?.type || '')
      .trim()
      .toLowerCase();
    return !t || t === 'binary';
  });
  const binaryOriginalIndices: number[] = [];
  commentsArr.forEach((c, i) => {
    const t = String(c?.type || '')
      .trim()
      .toLowerCase();
    if (!t || t === 'binary') binaryOriginalIndices.push(i);
  });

  const promptsMap: StringMap = {};
  const questionList: string[] = [];
  binaryComments.forEach((comment) => {
    const commentId = String(comment.commentId || '');
    questionList.push(commentId);
    // i18n-ignore: as above, read by the AI
    promptsMap[commentId] = String(comment.commentBody || '(No prompt)');
  });

  const participantsSet = new Set<string>();
  participantsArr.forEach((p) => {
    participantsSet.add(String(p.participant || ''));
  });

  const participantArray = Array.from(participantsSet);
  const participantIndexMap: NumberMap = {};
  participantArray.forEach((addr, i) => {
    participantIndexMap[addr] = i;
  });

  // Build display names map from xid field (e.g. historical figure usernames)
  const displayNamesMap: StringMap = {};
  participantsArr.forEach((p) => {
    if (p.xid && p.participant) {
      displayNamesMap[String(p.participant)] = String(p.xid);
    }
  });

  const numC = binaryComments.length;
  const numP = participantArray.length;
  const matrix: RatingMatrix = [];
  for (let i = 0; i < numC; i++) {
    matrix.push(new Array(numP).fill(null));
  }

  participantsArr.forEach((p) => {
    const pIdx = participantIndexMap[String(p.participant || '')];
    if (pIdx === undefined) return;
    const vs = p.votes && typeof p.votes === 'object' ? (p.votes as UnknownRecord) : {};
    binaryOriginalIndices.forEach((origIdx, filteredIdx) => {
      const val = vs[String(origIdx)];
      if ((val === 1 || val === 0 || val === -1 || val === null) && filteredIdx < numC) {
        matrix[filteredIdx][pIdx] = val;
      }
    });
  });

  return {
    matrix,
    responders: participantArray,
    questions: questionList,
    promptsMap,
    displayNamesMap,
  };
}

export const resolvePrecomputedClusterDifference = (
  differenceFromData: unknown,
  clusterAgreeRate: unknown,
  overallAgreeRate: unknown,
): number | null => {
  const toFiniteNumber = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const difference = toFiniteNumber(differenceFromData);
  if (difference !== null) return difference;
  const clusterRate = toFiniteNumber(clusterAgreeRate);
  const overallRate = toFiniteNumber(overallAgreeRate);
  if (clusterRate === null || overallRate === null) return null;
  return +Math.abs(clusterRate - overallRate).toFixed(1);
};

export const resolveExploratoryClusterCount = ({
  activeClusterCount = 0,
  manualClusterCountValue = null,
}: {
  activeClusterCount?: unknown;
  manualClusterCountValue?: unknown;
} = {}): number => {
  const count = Number(activeClusterCount || 0);
  const safeCount = Number.isFinite(count) ? count : 0;
  return manualClusterCountValue !== null ? Math.max(safeCount, 2) : safeCount;
};

export function buildPrecomputedDemoClusterState(
  demoDataSource: unknown = DEFAULT_POLIS_DEMO_DATA,
): PrecomputedDemoClusterState | null {
  const demoRecord = demoDataSource && typeof demoDataSource === 'object' ? (demoDataSource as UnknownRecord) : {};
  if (Number(demoRecord.clusterAnalysisVersion) !== POLIS_DEMO_CLUSTER_ANALYSIS_VERSION) {
    return null;
  }
  const clusterAnalysis = Array.isArray(demoRecord.clusterAnalysis)
    ? (demoRecord.clusterAnalysis as UnknownRecord[])
    : [];
  const participantsArr = Array.isArray(demoRecord.participantsVotes)
    ? (demoRecord.participantsVotes as UnknownRecord[])
    : [];

  if (!clusterAnalysis.length || !participantsArr.length) return null;

  const participantOrder: string[] = [];
  const participantGroupIdByAddress: NumberMap = {};
  participantsArr.forEach((participant) => {
    const address = String(participant?.participant || '').trim();
    const groupId = Number(participant?.groupId);
    if (!address || !Number.isInteger(groupId)) return;
    if (Object.prototype.hasOwnProperty.call(participantGroupIdByAddress, address)) return;
    participantGroupIdByAddress[address] = groupId;
    participantOrder.push(address);
  });

  const uniqueGroupIds = Array.from(
    new Set(
      participantOrder
        .map((address) => participantGroupIdByAddress[address])
        .filter((groupId) => Number.isInteger(groupId)),
    ),
  ).sort((a, b) => a - b);

  if (!uniqueGroupIds.length || uniqueGroupIds.length !== clusterAnalysis.length) return null;

  const clusterIndexByGroupId = new Map(uniqueGroupIds.map((groupId, index) => [groupId, index]));
  const clusterAssignmentsMaybe = participantOrder.map((address) =>
    clusterIndexByGroupId.get(participantGroupIdByAddress[address]),
  );
  if (clusterAssignmentsMaybe.some((clusterIndex) => !Number.isInteger(clusterIndex))) return null;
  const clusterAssignments = clusterAssignmentsMaybe as number[];

  const repQuestions: PolisRepQuestionsMap = {};
  const clusterCollapseState: BooleanMap = {};
  const analysisCacheByClusterIndex: PolisAnalysisCacheByCluster = {};

  clusterAnalysis.forEach((cluster, clusterIndex) => {
    const topStatements = Array.isArray(cluster?.topStatements) ? (cluster.topStatements as UnknownRecord[]) : [];
    repQuestions[clusterIndex] = topStatements
      .map((statement): PolisRepresentativeQuestion | null => {
        const questionIndex = Number(statement?.questionIndex);
        if (!Number.isInteger(questionIndex) || questionIndex < 0) return null;
        const difference = resolvePrecomputedClusterDifference(
          statement?.differenceScore,
          asRecord(statement?.cluster).agreeRate,
          asRecord(statement?.overall).agreeRate,
        );

        return {
          label: String(statement?.label || `#${questionIndex + 1}`),
          questionIndex,
          prompt: String(statement?.prompt || ''),
          difference,
        };
      })
      .filter((statement): statement is PolisRepresentativeQuestion => !!statement);

    clusterCollapseState[clusterIndex] = true;

    const participantCount = Number(cluster?.participantCount);
    const topLabels = repQuestions[clusterIndex].map((statement) => statement.label);
    const details: string[] = [];
    if (Number.isFinite(participantCount) && participantCount > 0) {
      details.push(tr('{count} demo participants.', { count: participantCount }));
    }
    if (topLabels.length) {
      details.push(tr('Most distinctive questions: {questions}.', { questions: topLabels.join(', ') }));
    }

    analysisCacheByClusterIndex[clusterIndex] = {
      name: String(cluster?.clusterLabel || tr('Cluster {index}', { index: clusterIndex })),
      short: String(cluster?.characteristics || '').trim(),
      long: details.join(' ').trim(),
    };
  });

  return {
    clusterCount: uniqueGroupIds.length,
    clusterAssignments,
    repQuestions,
    clusterCollapseState,
    analysisCacheByClusterIndex,
  };
}

export function getRenderableParticipantList(responders: unknown[] = [], displayNames: StringMap = {}) {
  const isEth = (value: unknown) => typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value);
  const hasDisplayNames = !!(displayNames && Object.keys(displayNames).length > 0);
  const unique = Array.from(new Set(Array.isArray(responders) ? responders : []))
    .filter((addr) => {
      const displayName = displayNames?.[String(addr)];
      return !!displayName || isEth(addr);
    })
    .map((addr) => String(addr));

  if (!hasDisplayNames) {
    unique.sort();
  }

  return unique;
}

// When each participant first answered: the earliest time on their answers in the report. An answer's time is the
// `timeStamp` the answering page put on it when it was saved (milliseconds; seconds are read as such), so an edited
// answer carries the time of its edit. An answer without one, as from an agent's client, gives no time.
export function firstAnswerTimes(responses: PolisQuestionResponses | UnknownRecord = {}): Map<string, number> {
  const first = new Map<string, number>();
  Object.values(responses || {}).forEach((rows) => {
    if (!Array.isArray(rows)) return;
    (rows as PolisResponseRow[]).forEach((row) => {
      const responder = String(row?.responder || '').toLowerCase();
      const payload = safeJsonParse(row?.response) || {};
      const value = Number(payload.timeStamp ?? payload.timestamp);
      if (!responder || !Number.isFinite(value) || value <= 0) return;
      const ms = value < 1e12 ? value * 1000 : value;
      if (ms < (first.get(responder) ?? Infinity)) first.set(responder, ms);
    });
  });
  return first;
}

// Earliest first answer first. Participants with no answer time follow, in the order they came in.
export function orderByFirstAnswer(participants: string[], times: Map<string, number>): string[] {
  const timeOf = (participant: string) => times.get(participant.toLowerCase()) ?? Infinity;
  return [...participants].sort((a, b) => (timeOf(a) === timeOf(b) ? 0 : timeOf(a) < timeOf(b) ? -1 : 1));
}

export function formatBlockchainNetworkLabel(network: UnknownRecord | null = null, fallbackChainId: unknown = null) {
  const networkChainId = Number(network?.id ?? network?.chainId ?? network?.networkChainId ?? 0) || 0;
  const chainId = Number(fallbackChainId ?? networkChainId ?? 0) || 0;
  const chain = chainId ? getChainById(chainId) : null;
  const shouldUseWalletName = !!networkChainId && networkChainId === chainId;
  const name = shouldUseWalletName
    ? String(network?.name || '').trim() || String(chain?.name || '').trim()
    : String(chain?.name || '').trim() || String(network?.name || '').trim();
  if (name && chainId) return `${name} (${chainId})`;
  if (name) return name;
  if (chainId) return tr('Chain {chainId}', { chainId });
  return tr('Unknown');
}

export function getUTCDataTimestamp() {
  const now = new Date();
  return now.toISOString().replace('T', ' ').split('.')[0] + ' UTC';
}

export const REPORT_DEFAULT_EMBEDDING_LABEL = tr('Polis Auto');
export const PARTICIPANTS_GRAPH_TOOLTIP_TEXT = tr(
  "This diagram opens in UMAP with the number of clusters chosen automatically. The gear holds the other views: SVD/PCA for the PCA view, or {label} for the report's Polis-inspired automatic clustering. People with too few answers appear in their nearest cluster but aren't counted in its results.",
  { label: REPORT_DEFAULT_EMBEDDING_LABEL },
);
export const REPORT_DEFAULT_EMBEDDING_TOOLTIP_TEXT = tr(
  "{label} uses Context Engine's Polis-inspired automatic clustering. It keeps the report's PCA-based participant layout and auto-selects opinion clusters from that layout. UMAP and SVD/PCA are exploratory views where you can override K manually. This is Polis-inspired analysis inside Context Engine, not an official Polis/Pol.is integration or endorsement.",
  { label: REPORT_DEFAULT_EMBEDDING_LABEL },
);
export const OPINION_GROUPS_TOOLTIP_TEXT = tr(
  "Leave K on auto to use {label}'s automatic clustering, or set K manually when exploring UMAP or SVD/PCA layouts.",
  {
    label: REPORT_DEFAULT_EMBEDDING_LABEL,
  },
);
