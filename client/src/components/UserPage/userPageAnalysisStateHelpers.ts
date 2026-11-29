import { isAiRequestWithoutReply } from '../../utilities/ai/aiClientQueue';
import { normalizeUserAnalysisBreakdown } from '../../utilities/ai/userAnalysisBreakdown';
import { normalizeAnalysisCard } from '../../utilities/analysisCard/analysisCardModel';
import { isPlainAnalysisObject, toAnalysisRecord, type UserPageUnknownRecord } from './userPageCoreHelpers';
import { tr } from '../../utilities/i18n/translate';

export type UserPageAnalysisFingerprintInput = {
  address?: unknown;
  model?: unknown;
  networkId?: unknown;
  provider?: unknown;
  sessionSlug?: unknown;
  userData: unknown;
  version?: unknown;
};

export type ResolveUserPageAnalysisModalDisplayStateArgs = {
  analysisDetails?: unknown;
  analysisError?: unknown;
  analysisHistoricalFigure?: unknown;
  analysisHistoricalReasoning?: unknown;
  analyzing?: unknown;
};

export type ResolveUserPageAnalysisCacheStatusStateArgs = {
  analysisCachedAt?: unknown;
  analysisServedFromCache?: unknown;
};

export type UserPageAnalysisCacheStatusState = {
  analysisCacheAge: string;
  shouldRenderAnalysisCacheStatus: boolean;
};

export type UserPageAnalysisModalDisplayState = {
  shouldRenderAnalysisBody: boolean;
  shouldRenderAnalyzing: boolean;
  shouldRenderDetails: boolean;
  shouldRenderError: boolean;
  shouldRenderHistoricalAlignment: boolean;
  shouldRenderHistoricalFigure: boolean;
  shouldRenderHistoricalReasoning: boolean;
};

export type ResolveUserPageFullProfileModalDisplayStateArgs = {
  account?: unknown;
  explorerUrl?: unknown;
  minimized?: unknown;
  propViewAddress?: unknown;
  surveyResponseInfo?: unknown;
  surveyResponsesLoadingEmpty?: unknown;
};

export type UserPageFullProfileModalDisplayState = {
  shouldRenderBookmarksLink: boolean;
  shouldRenderModalActions: boolean;
  shouldRenderSurveyEmptyText: boolean;
  shouldRenderSurveyList: boolean;
  shouldRenderSurveySpinner: boolean;
};

export type BuildUserPageAnalysisResultStatePatchArgs = {
  cachedAt?: unknown;
  includeElapsed?: unknown;
  includeError?: unknown;
  includeModal?: unknown;
  result?: unknown;
  servedFromCache?: unknown;
};

export type BuildUserPageAnalysisResetStatePatchArgs = {
  analyzing?: unknown;
};

export type BuildUserPageAnalysisAiOptionsArgs = {
  analysisSession?: unknown;
  context?: unknown;
  defaultReason?: unknown;
};

export type BuildUserPageAnalysisErrorAction = '' | 'add-ai-key' | 'open-ai-settings';

export type UserPageAnalysisErrorPresentation = {
  action: BuildUserPageAnalysisErrorAction;
  message: string;
};

export type BuildUserPageAnalysisErrorStatePatchArgs = {
  action?: BuildUserPageAnalysisErrorAction;
  message?: unknown;
};

export type BuildUserPageAnalysisElapsedStatePatchArgs = {
  nowMs?: unknown;
  startedAt?: unknown;
};

type UserPageErrorLike = {
  message?: unknown;
};

export type UserPageTooltipTargetIds = {
  addrFragment: string;
  analyzeBtnWrapId: string;
  compareBtnWrapId: string;
  questionSpinnerId: string;
  questionsCreatedSpinnerId: string;
  sbtSpinnerId: string;
  surveySpinnerId: string;
  surveysCreatedSpinnerId: string;
};

export const getUserPageErrorMessage = (error: unknown, fallback = tr('Unknown error')): string => {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as UserPageErrorLike).message;
    if (typeof message === 'string') return message;
  }
  return fallback;
};

const AI_KEY_ERROR_RE =
  /(?:server misconfigured:\s*)?(?:openaiKey|anthropicKey|openrouterKey|customRpcKey|ai provider key|provider key|api key)\s+(?:is\s+)?missing|missing\s+(?:required\s+)?(?:ai\s+)?(?:provider\s+)?(?:api\s+)?key|no\s+(?:ai\s+)?(?:provider\s+)?(?:api\s+)?key\s+available|enter the required ai provider key/i;

export const buildUserPageAnalysisErrorPresentation = (error: unknown): UserPageAnalysisErrorPresentation => {
  const rawMessage = getUserPageErrorMessage(error, '').trim();
  const normalizedMessage = rawMessage || tr('Unable to generate analysis right now. Please try again later.');
  if (AI_KEY_ERROR_RE.test(normalizedMessage)) {
    return {
      action: 'add-ai-key',
      message: tr(
        'AI analysis needs a configured AI provider key. Add an AI key in Account Settings, then refresh this analysis.',
      ),
    };
  }
  if (isAiRequestWithoutReply(normalizedMessage)) {
    return {
      action: 'open-ai-settings',
      message: tr('Unable to reach the AI service. Check your connection or AI settings, then try again.'),
    };
  }
  return {
    action: '',
    message: normalizedMessage,
  };
};

export const sortUserAnalysisKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => sortUserAnalysisKeys(item));
  }
  if (!isPlainAnalysisObject(value)) return value;
  return Object.keys(value)
    .sort()
    .reduce<UserPageUnknownRecord>((acc, key) => {
      acc[key] = sortUserAnalysisKeys(value[key]);
      return acc;
    }, {});
};

export const digestUserPageAnalysisCanonicalString = async (canonical: string): Promise<string> => {
  const subtle = globalThis?.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function' && typeof TextEncoder !== 'undefined') {
    const buffer = await subtle.digest('SHA-256', new TextEncoder().encode(canonical));
    return Array.from(new Uint8Array(buffer))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }

  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a:${hash.toString(16).padStart(8, '0')}`;
};

export const buildUserPageAnalysisFingerprint = async ({
  userData,
  address,
  networkId,
  sessionSlug,
  provider,
  model,
  version = 1,
}: UserPageAnalysisFingerprintInput): Promise<string> => {
  const canonical = JSON.stringify(
    sortUserAnalysisKeys({
      version,
      userData,
      address: String(address || '')
        .trim()
        .toLowerCase(),
      networkId: String(networkId || ''),
      sessionSlug: String(sessionSlug || ''),
      provider: String(provider || '')
        .trim()
        .toLowerCase(),
      model: String(model || '').trim(),
    }),
  );
  return digestUserPageAnalysisCanonicalString(canonical);
};

export const formatAnalysisCacheAge = (cachedAt: unknown): string => {
  const ts = Number(cachedAt || 0);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const ageMs = Math.max(0, Date.now() - ts);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (ageMs < minute) return tr('just now');
  if (ageMs < hour) return tr('{count}m ago', { count: Math.max(1, Math.floor(ageMs / minute)) });
  if (ageMs < day) return tr('{count}h ago', { count: Math.max(1, Math.floor(ageMs / hour)) });
  return tr('{count}d ago', { count: Math.max(1, Math.floor(ageMs / day)) });
};

export const resolveUserPageAnalysisCacheStatusState = ({
  analysisCachedAt = null,
  analysisServedFromCache = false,
}: ResolveUserPageAnalysisCacheStatusStateArgs = {}): UserPageAnalysisCacheStatusState => {
  const analysisCacheAge = analysisServedFromCache ? formatAnalysisCacheAge(analysisCachedAt) : '';
  return {
    analysisCacheAge,
    shouldRenderAnalysisCacheStatus: !!analysisCacheAge,
  };
};

export const resolveUserPageAnalysisModalDisplayState = ({
  analysisDetails = '',
  analysisError = '',
  analysisHistoricalFigure = '',
  analysisHistoricalReasoning = '',
  analyzing = false,
}: ResolveUserPageAnalysisModalDisplayStateArgs = {}): UserPageAnalysisModalDisplayState => {
  const shouldRenderAnalyzing = !!analyzing;
  const shouldRenderError = !shouldRenderAnalyzing && !!analysisError;
  const shouldRenderAnalysisBody = !shouldRenderAnalyzing && !shouldRenderError;
  const shouldRenderHistoricalFigure = shouldRenderAnalysisBody && !!analysisHistoricalFigure;
  const shouldRenderHistoricalReasoning = shouldRenderAnalysisBody && !!analysisHistoricalReasoning;
  return {
    shouldRenderAnalysisBody,
    shouldRenderAnalyzing,
    shouldRenderDetails: shouldRenderAnalysisBody && !!analysisDetails,
    shouldRenderError,
    shouldRenderHistoricalAlignment: shouldRenderHistoricalFigure || shouldRenderHistoricalReasoning,
    shouldRenderHistoricalFigure,
    shouldRenderHistoricalReasoning,
  };
};

export const resolveUserPageFullProfileModalDisplayState = ({
  account = '',
  explorerUrl = '',
  minimized = false,
  propViewAddress = '',
  surveyResponseInfo = [],
  surveyResponsesLoadingEmpty = false,
}: ResolveUserPageFullProfileModalDisplayStateArgs = {}): UserPageFullProfileModalDisplayState => {
  const surveyResponseCount = Number((surveyResponseInfo as { length?: unknown })?.length || 0);
  const shouldRenderSurveySpinner = !!surveyResponsesLoadingEmpty;
  const shouldRenderModalActions = !minimized && !!propViewAddress && !!explorerUrl;
  const accountLower = String(account || '').toLowerCase();
  const propViewAddressLower = String(propViewAddress || '').toLowerCase();
  return {
    shouldRenderBookmarksLink: shouldRenderModalActions && !!accountLower && accountLower === propViewAddressLower,
    shouldRenderModalActions,
    shouldRenderSurveyEmptyText: !shouldRenderSurveySpinner && surveyResponseCount === 0,
    shouldRenderSurveyList: !shouldRenderSurveySpinner && surveyResponseCount > 0,
    shouldRenderSurveySpinner,
  };
};

export const buildUserPageTooltipTargetIds = (viewAddress: unknown = ''): UserPageTooltipTargetIds => {
  const rawAddrSeed = String(viewAddress || 'addr');
  const sanitizedAddrSeed = rawAddrSeed.replace(/[^A-Za-z0-9_-]/g, '');
  const normalizedAddrSeed = sanitizedAddrSeed.toLowerCase();
  const addrFragment =
    (normalizedAddrSeed.startsWith('0x') ? normalizedAddrSeed.slice(2) : normalizedAddrSeed).slice(0, 6) || 'addr';
  return {
    addrFragment,
    analyzeBtnWrapId: `analyzeBtnWrap_${addrFragment}`,
    compareBtnWrapId: `compareBtnWrap_${addrFragment}`,
    questionSpinnerId: `questionSpinner_${addrFragment}`,
    questionsCreatedSpinnerId: `questionsCreatedSpinner_${addrFragment}`,
    sbtSpinnerId: `sbtSpinner_${addrFragment}`,
    surveySpinnerId: `surveySpinner_${addrFragment}`,
    surveysCreatedSpinnerId: `surveysCreatedSpinner_${addrFragment}`,
  };
};

export type UserAnalysisGeneration = { model: string; provider: string; source: 'reported' | 'requested' };

export const normalizeUserAnalysisResult = (result: unknown = {}) => {
  const resultRecord = toAnalysisRecord(result);
  const historicalAlignment = toAnalysisRecord(resultRecord.historicalAlignment);
  const metadata = toAnalysisRecord(resultRecord.generation);
  const model = typeof metadata.model === 'string' ? metadata.model.trim() : '';
  const generation: UserAnalysisGeneration | null = model
    ? {
        model,
        provider: typeof metadata.provider === 'string' ? metadata.provider.trim() : '',
        source: metadata.source === 'reported' ? 'reported' : 'requested',
      }
    : null;
  return {
    ...(generation ? { generation } : {}),
    name: resultRecord.name || tr('User Analysis'),
    summary: resultRecord.summary || '',
    details: resultRecord.details || '',
    historicalAlignment: {
      figure: historicalAlignment.figure || '',
      reasoning: historicalAlignment.reasoning || '',
    },
    breakdown: normalizeUserAnalysisBreakdown(resultRecord.breakdown),
    card: normalizeAnalysisCard(resultRecord.card),
  };
};

export const buildUserPageAnalysisResultStatePatch = ({
  cachedAt = null,
  includeElapsed = false,
  includeError = false,
  includeModal = false,
  result = {},
  servedFromCache = false,
}: BuildUserPageAnalysisResultStatePatchArgs = {}): UserPageUnknownRecord => {
  const normalizedResult = normalizeUserAnalysisResult(result);
  return {
    ...(includeModal ? { showAnalysisModal: true } : {}),
    aiAnalysis: normalizedResult.summary,
    analysisGeneration: normalizedResult.generation || null,
    analysisDetails: normalizedResult.details,
    analysisName: normalizedResult.name,
    analysisHistoricalFigure: normalizedResult.historicalAlignment.figure,
    analysisHistoricalReasoning: normalizedResult.historicalAlignment.reasoning,
    analysisBreakdown: normalizedResult.breakdown,
    // A card kept with the analysis is shown by the card step, once the session and its Worker are known to
    // have the card: shown here, it would flash up where the card is off.
    analysisCard: null,
    analysisCardPending: false,
    analysisCardPicture: null,
    analysisCardPublish: null,
    analysisCardSavedAt: null,
    ...(includeElapsed ? { analysisElapsedMs: 0 } : {}),
    ...(includeError ? { analysisError: '', analysisErrorAction: '' } : {}),
    analyzing: false,
    analysisServedFromCache: servedFromCache === true,
    analysisCachedAt: Number(cachedAt || 0) || null,
  };
};

export const buildUserPageAnalysisResetStatePatch = ({
  analyzing = false,
}: BuildUserPageAnalysisResetStatePatchArgs = {}): UserPageUnknownRecord => ({
  showAnalysisModal: true,
  analyzing: analyzing === true,
  analysisError: '',
  analysisErrorAction: '',
  aiAnalysis: '',
  analysisGeneration: null,
  analysisDetails: '',
  analysisName: '',
  analysisElapsedMs: 0,
  analysisHistoricalFigure: '',
  analysisHistoricalReasoning: '',
  analysisBreakdown: null,
  analysisCard: null,
  analysisCardPending: false,
  analysisCardPicture: null,
  analysisCardPublish: null,
  analysisCardSavedAt: null,
  analysisServedFromCache: false,
  analysisCachedAt: null,
});

// About how long the full analysis takes on a session's thinking model, as timed on a test session. Shown beside
// the elapsed time so a person knows what to expect; it is a guide, not a limit, and nothing is cut off at it.
export const ANALYSIS_EXPECTED_SECONDS = 19;

// "8 of about 19 seconds", and past that only the seconds, as the guide no longer says anything.
export const formatUserPageAnalysisWait = (elapsedMs: unknown): string => {
  const seconds = Math.max(0, Math.floor(Number(elapsedMs || 0) / 1000));
  return seconds <= ANALYSIS_EXPECTED_SECONDS
    ? tr('{seconds} of about {total} seconds', { seconds, total: ANALYSIS_EXPECTED_SECONDS })
    : tr('{seconds} seconds, longer than usual', { seconds });
};

// The quick first read, shown while the analysis is written. It sits in the summary's and the details' own places,
// so the analysis replaces it when it arrives and the two never stand side by side; its lines are kept one per row.
export const buildUserPageAnalysisFirstReadStatePatch = (firstRead: unknown): UserPageUnknownRecord => {
  const record = toAnalysisRecord(firstRead);
  const points = Array.isArray(record.points) ? record.points : [];
  return {
    aiAnalysis: String(record.headline || '').trim(),
    analysisDetails: points
      .map((point: unknown) => String(point || '').trim())
      .filter(Boolean)
      .join('\n'),
  };
};

export const buildUserPageAnalysisElapsedStatePatch = ({
  nowMs = Date.now(),
  startedAt = 0,
}: BuildUserPageAnalysisElapsedStatePatchArgs = {}): UserPageUnknownRecord => ({
  analysisElapsedMs: Number(nowMs) - Number(startedAt),
});

export const buildUserPageAnalysisAiOptions = ({
  analysisSession = {},
  context,
  defaultReason = 'unknown',
}: BuildUserPageAnalysisAiOptionsArgs = {}): UserPageUnknownRecord => {
  const session = toAnalysisRecord(analysisSession);
  return {
    context,
    sessionSlug: String(session.slug || ''),
    sessionConfig: session.sessionConfig,
    throwOnError: true,
    sessionSelection: {
      gateStatus: String(session.status || 'unknown'),
      reason: String(session.reason || defaultReason || 'unknown'),
    },
  };
};

export const buildUserPageAnalysisErrorStatePatch = ({
  action = '',
  message = tr('Unable to generate analysis right now. Please try again later.'),
}: BuildUserPageAnalysisErrorStatePatchArgs = {}): UserPageUnknownRecord => ({
  analyzing: false,
  analysisError: String(message || tr('Unable to generate analysis right now. Please try again later.')),
  analysisErrorAction: action || '',
  showAnalysisModal: true,
  analysisServedFromCache: false,
  analysisCachedAt: null,
});

// Analysis sends text to the session's AI provider and caches the result, so it
// reads only fields that were public when submitted. A field the viewer
// decrypted in this browser stays marked encrypted and is skipped.
// encryptionAudience is no signal: writers stamp it on public fields too.
export const readUserPageAnalysisPublicValue = (field: unknown): unknown => {
  const record = toAnalysisRecord(field);
  if (record.encrypted || record.decryptedLocally || record.encryptedPortion) return undefined;
  return record.value === '*' || record.value === '' ? undefined : record.value;
};

export const extractUserPageAnalysisAdditionalComment = (value: unknown): string | null => {
  const record = toAnalysisRecord(value);
  if (!Object.keys(record).length) return null;
  // Writers store comments in `additional`; older payloads used the other keys.
  const candidates = [
    record.additional,
    record.additionalComment,
    record.additionalComments,
    record.comment,
    record.comments,
  ];
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const candidateRecord = toAnalysisRecord(candidate);
    const val =
      typeof candidate === 'string'
        ? candidate
        : readUserPageAnalysisPublicValue({ ...candidateRecord, value: candidateRecord.value ?? candidateRecord.text });
    if (val && String(val).trim() && String(val).trim() !== '*') return String(val);
  }
  return null;
};

export const extractUserPageAnalysisImportance = (value: unknown): unknown => {
  const record = toAnalysisRecord(value);
  const meta = toAnalysisRecord(record.meta);
  const answer = toAnalysisRecord(record.answer);
  const candidate =
    record.importance ??
    record.conviction ??
    meta.importance ??
    meta.conviction ??
    answer.importance ??
    answer.conviction;
  const candidateRecord = toAnalysisRecord(candidate);
  return candidate === '*' || (candidate && typeof candidate === 'object' && candidateRecord.encrypted === true)
    ? undefined
    : candidate;
};
