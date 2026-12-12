import { adminWorkerPorts } from '../../domains/worker/adminWorkerPorts';
import {
  buildInitialGeneratedResultsControllerState,
  resolveGeneratedResultsControllerState,
} from '../../domains/sessionResults/sessionResultsAnalysisController';
import { buildResultsAnalysisBrowserSnapshotFromCacheNode } from '../../domains/sessionResults/sessionResultsAnalysisBrowserSnapshot';
import { getBlockedQuestionIdsSet } from '../SurveyTool/surveyToolScope';
import {
  readSessionResultsAnalysisArtifact,
  readSessionResultsAnalysisStatus,
  startSessionResultsAnalysisGeneration,
} from '../../domains/sessionResults/sessionResultsAnalysisWorkerClient';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import { getUsableSessionWorkerUrl } from '../../utilities/session/sessionWorkerAvailability';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import type { ResultsAnalysisBrowserSnapshotResult } from '../../domains/sessionResults/sessionResultsAnalysisBrowserSnapshot';
import type { GeneratedResultsControllerState } from '../../domains/sessionResults/sessionResultsAnalysisController';
import { normalizeOnePageSessionSlug, type OnePageSessionPropsLike } from './onePageSessionAgentController';
import { resolveOnePageSessionSurveySlug } from './onePageSessionAggregatorCacheRuntime';
import { resolveOnePageSessionAggregatorCacheScope } from './onePageSessionRouteRuntime';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;

type OnePageGeneratedResultsHost = {
  props: UnknownRecord;
  state: UnknownRecord & {
    generatedResultsAnalysis?: GeneratedResultsControllerState;
    generatedResultsStatusBody?: unknown;
    resultsViewMode?: unknown;
  };
  _generatedResultsRequestSeq?: number;
  setState: (patch: UnknownRecord | ((prev: UnknownRecord) => UnknownRecord | null), callback?: () => void) => void;
  resolveCurrentSessionConfig: (props?: OnePageSessionPropsLike) => UnknownRecord;
  resolveCurrentSessionSlug: (props?: OnePageSessionPropsLike) => string;
};

type RuntimePorts = {
  now?: () => number;
  pollAttempts?: number;
  pollIntervalMs?: number;
  randomUUID?: () => string;
  readQuestionsCache: (slug: string) => unknown;
  readArtifact?: typeof readSessionResultsAnalysisArtifact;
  readStatus?: typeof readSessionResultsAnalysisStatus;
  sleep?: (ms: number) => Promise<void>;
  startGeneration?: typeof startSessionResultsAnalysisGeneration;
};

type GeneratedResultsRuntime = {
  capability: UnknownRecord;
  isWorkerCanonical: boolean;
  sessionId: string;
  sessionSlug: string;
  sourceKind: 'worker-canonical' | 'admin-snapshot';
  snapshotResult: ResultsAnalysisBrowserSnapshotResult | null;
  unsupportedReason: string;
  workerUrl: string;
};

const toRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};
const toText = (value: unknown): string => (value == null ? '' : String(value).trim());
const toStatusCode = (value: unknown): number => Number(toRecord(value).status || toRecord(value).httpStatus || 0) || 0;
const isAuthFailureStatus = (value: unknown): boolean => {
  const body = toRecord(value);
  const statusCode = toStatusCode(body);
  return statusCode === 401 || statusCode === 403 || body.authPending === true;
};
const isRunningJobStatus = (value: unknown): boolean => {
  const body = toRecord(value);
  const state = toRecord(body.state);
  const jobState = toText(state.jobState || body.jobState).toLowerCase();
  return jobState === 'running' || jobState === 'queued';
};
const readErrorMessage = (value: unknown, fallback: string): string => {
  const body = toRecord(value);
  return toText(body.error || body.message || body.reason) || fallback;
};
const readErrorStatus = (error: unknown): number => {
  if (!error || typeof error !== 'object') return 0;
  return Number((error as { status?: unknown }).status || (error as { httpStatus?: unknown }).httpStatus || 0) || 0;
};
const readChainId = (host: OnePageGeneratedResultsHost, sessionConfig: UnknownRecord): number =>
  Number(
    sessionConfig.networkChainId ||
      host.props.networkChainId ||
      toRecord(host.props.network).id ||
      toRecord(host.props.network).chainId ||
      1,
  ) || 1;

const defaultPorts: RuntimePorts = {
  now: () => Date.now(),
  pollAttempts: 96,
  pollIntervalMs: 5000,
  randomUUID: () => globalThis.crypto?.randomUUID?.() || `r${Date.now().toString(36)}`,
  readQuestionsCache: () => ({}),
  readArtifact: readSessionResultsAnalysisArtifact,
  readStatus: readSessionResultsAnalysisStatus,
  sleep: (ms: number) => new Promise((resolve) => globalThis.setTimeout(resolve, ms)),
  startGeneration: startSessionResultsAnalysisGeneration,
};

export const buildGeneratedResultsIdentityKey = ({
  account,
  loginComplete,
  sessionConfig,
  sessionId,
  sessionSlug,
  workerUrl,
}: {
  account?: unknown;
  loginComplete?: unknown;
  sessionConfig?: UnknownRecord;
  sessionId?: unknown;
  sessionSlug?: unknown;
  workerUrl?: unknown;
} = {}): string => {
  const config = toRecord(sessionConfig);
  const chainId = Number(config.networkChainId || 0) || 0;
  return [
    normalizeOnePageSessionSlug(sessionSlug || config.slug || ''),
    toText(sessionId || resolveWorkerCanonicalSessionIdHex(config)),
    toText(workerUrl),
    chainId,
    toText(account).toLowerCase(),
    loginComplete === true ? 'login' : 'anon',
  ].join('|');
};

export const resolveGeneratedResultsRuntime = (
  host: OnePageGeneratedResultsHost,
  {
    ports = defaultPorts,
    sessionConfig = host.resolveCurrentSessionConfig(),
    sessionSlug = host.resolveCurrentSessionSlug(),
  }: { ports?: Partial<RuntimePorts>; sessionConfig?: UnknownRecord; sessionSlug?: unknown } = {},
): GeneratedResultsRuntime => {
  const mergedPorts = { ...defaultPorts, ...ports };
  const normalizedSlug = normalizeOnePageSessionSlug(sessionSlug || sessionConfig.slug || '');
  const capability = resolveSessionCapabilityProjection(sessionConfig) as UnknownRecord;
  const isWorkerCanonical = capability.isWorkerCanonical === true;
  const workerUrl = getUsableSessionWorkerUrl({
    slug: normalizedSlug,
    sessionConfig,
    allowSharedFallback: false,
    requireExactWorkerSession: isWorkerCanonical,
  });
  const sessionId = toText(
    resolveWorkerCanonicalSessionIdHex(sessionConfig) || sessionConfig.sessionId || sessionConfig.sessionIdHex,
  );
  const sourceKind: GeneratedResultsRuntime['sourceKind'] = isWorkerCanonical ? 'worker-canonical' : 'admin-snapshot';
  let snapshotResult: ResultsAnalysisBrowserSnapshotResult | null = null;

  if (!isWorkerCanonical) {
    const questionSourceSlug = resolveOnePageSessionSurveySlug({ ...host.props, sessionConfig });
    const cacheScope = resolveOnePageSessionAggregatorCacheScope({ ...host.props, sessionConfig });
    const questionsCache = toRecord(mergedPorts.readQuestionsCache(questionSourceSlug));
    snapshotResult = buildResultsAnalysisBrowserSnapshotFromCacheNode({
      hiddenQuestionIds: getBlockedQuestionIdsSet(questionSourceSlug),
      networkNode: questionsCache[cacheScope],
      sessionSlug: normalizedSlug,
    });
    if (snapshotResult.ok && sessionId) {
      snapshotResult.snapshot = { ...snapshotResult.snapshot, sessionId } as typeof snapshotResult.snapshot;
    }
  }

  return {
    capability,
    isWorkerCanonical,
    sessionId,
    sessionSlug: normalizedSlug,
    sourceKind,
    snapshotResult,
    unsupportedReason: workerUrl
      ? !isWorkerCanonical && !snapshotResult?.ok
        ? snapshotResult?.reason || tr('Submitted-response cache is not ready for browser snapshot generation.')
        : ''
      : tr('Generated AI views need a configured session Worker.'),
    workerUrl,
  };
};

const preserveViewerArtifactOnAdminAuthFailure = ({
  fallbackBody,
  previousStatusBody,
}: {
  fallbackBody: unknown;
  previousStatusBody: unknown;
}): UnknownRecord => {
  const previous = toRecord(previousStatusBody);
  const previousState = toRecord(previous.state);
  const previousLastGood = toRecord(previousState.lastGood);
  const hasViewerArtifact = previous.viewerAuthorized === true && !!toRecord(previousLastGood.artifact).kind;
  if (!hasViewerArtifact) return toRecord(fallbackBody);
  return {
    ...previous,
    ok: true,
    adminAuthorized: false,
    viewerAuthorized: true,
    capability: {
      ...toRecord(previous.capability),
      manual: {
        ...toRecord(toRecord(previous.capability).manual),
        supported: false,
        reason: readErrorMessage(fallbackBody, tr('Authenticate with the session Worker to refresh generated views.')),
      },
    },
    state: {
      ...previousState,
      active: null,
      jobState: 'idle',
      lastFailure: {
        error: readErrorMessage(fallbackBody, tr('Authenticate with the session Worker to refresh generated views.')),
      },
      lastGood: previousState.lastGood,
    },
  };
};

const normalizeArtifactResponseBody = ({
  artifactBody,
  previousStatusBody,
}: {
  artifactBody: unknown;
  previousStatusBody: unknown;
}): UnknownRecord => {
  const body = toRecord(artifactBody);
  if (body.ok === false) return body;
  const previous = toRecord(previousStatusBody);
  const bodyState: UnknownRecord = { ...toRecord(body.state), ...(body.jobState ? { jobState: body.jobState } : {}) };
  const stateLastGood = toRecord(bodyState.lastGood);
  const draft = toRecord(body.draft);
  const artifact = toRecord(body.artifact);
  const lastGood =
    stateLastGood.kind || stateLastGood.artifact
      ? stateLastGood
      : draft.artifact
        ? draft
        : artifact.kind
          ? {
              draftId: body.draftId || body.requestId || '',
              generatedAt: body.generatedAt || artifact.generatedAt || '',
              source: body.source || {},
              artifact,
              snapshot: body.snapshot || {},
            }
          : {};
  return {
    ...previous,
    ok: true,
    pollExpired: false,
    adminAuthorized: previous.adminAuthorized === true,
    viewerAuthorized: true,
    settings: body.settings || previous.settings,
    capability: previous.capability || {
      manual: { supported: false, reason: tr('Sign in as an admin to generate or refresh.') },
    },
    state: {
      ...toRecord(previous.state),
      ...bodyState,
      jobState: toText(bodyState.jobState || 'succeeded'),
      active: null,
      lastFailure: null,
      lastGood,
    },
  };
};

const normalizePendingArtifactResponseBody = ({
  artifactBody,
  previousStatusBody,
  sessionConfig,
}: {
  artifactBody: unknown;
  previousStatusBody: unknown;
  sessionConfig: UnknownRecord;
}): UnknownRecord => {
  const body = toRecord(artifactBody);
  const previous = toRecord(previousStatusBody);
  const previousState = toRecord(previous.state);
  const bodyState: UnknownRecord = { ...toRecord(body.state), ...(body.jobState ? { jobState: body.jobState } : {}) };
  const jobState = toText(bodyState.jobState || 'queued') || 'queued';
  return {
    ...previous,
    ok: true,
    pollExpired: false,
    adminAuthorized: previous.adminAuthorized === true,
    viewerAuthorized: true,
    settings: body.settings || previous.settings || toRecord(sessionConfig).resultsAnalysis,
    capability: previous.capability || {
      manual: { supported: false, reason: tr('Sign in as an admin to generate or refresh.') },
    },
    state: {
      ...previousState,
      ...bodyState,
      jobState,
      active: bodyState.active || previousState.active || { requestId: body.requestId || 'viewer-artifact-pending' },
      lastFailure: null,
      lastGood: bodyState.lastGood || previousState.lastGood || null,
    },
  };
};

const markGeneratedResultsPollExpired = ({
  host,
  previousStatusBody,
}: {
  host: OnePageGeneratedResultsHost;
  previousStatusBody: unknown;
}): void => {
  const previous = toRecord(previousStatusBody);
  const previousState = toRecord(previous.state);
  applyGeneratedResultsStatusBody(host, {
    ...previous,
    ok: true,
    pollExpired: true,
    state: {
      ...previousState,
      active: null,
      jobState: 'idle',
      lastFailure: null,
      lastGood: previousState.lastGood || null,
    },
  });
};

const normalizeTransientStatusFailureBody = ({
  failureBody,
  previousStatusBody,
}: {
  failureBody: unknown;
  previousStatusBody: unknown;
}): UnknownRecord => {
  const previous = toRecord(previousStatusBody);
  const previousState = toRecord(previous.state);
  return {
    ...previous,
    ok: true,
    pollExpired: false,
    state: {
      ...previousState,
      active: null,
      jobState: 'idle',
      lastFailure: { error: readErrorMessage(failureBody, tr('Generated results status refresh failed.')) },
      lastGood: previousState.lastGood || null,
    },
  };
};

export const resetGeneratedResultsAnalysis = (host: OnePageGeneratedResultsHost): void => {
  host._generatedResultsRequestSeq = Number(host._generatedResultsRequestSeq || 0) + 1;
  host.setState({
    generatedResultsAnalysis: buildInitialGeneratedResultsControllerState(),
    generatedResultsStatusBody: null,
  });
};

export const buildGeneratedResultsIdentityForHost = (
  host: OnePageGeneratedResultsHost,
  runtime: Pick<GeneratedResultsRuntime, 'sessionId' | 'sessionSlug' | 'workerUrl'>,
  sessionConfig: UnknownRecord,
): string =>
  buildGeneratedResultsIdentityKey({
    account: host.props.account,
    loginComplete: host.props.loginComplete,
    sessionConfig,
    sessionId: runtime.sessionId,
    sessionSlug: runtime.sessionSlug,
    workerUrl: runtime.workerUrl,
  });

export const authorizeGeneratedResultsForHost = async (
  host: OnePageGeneratedResultsHost,
  { ports = defaultPorts }: { ports?: Partial<RuntimePorts> } = {},
): Promise<void> => {
  const mergedPorts = { ...defaultPorts, ...ports };
  const sessionConfig = host.resolveCurrentSessionConfig();
  const runtime = resolveGeneratedResultsRuntime(host, {
    ports,
    sessionConfig,
    sessionSlug: host.resolveCurrentSessionSlug(),
  });
  if (!runtime.workerUrl) {
    const body = { ok: false, unsupported: true, error: runtime.unsupportedReason };
    host.setState({
      generatedResultsStatusBody: body,
      generatedResultsAnalysis: resolveGeneratedResultsControllerState({ statusBody: body }),
    });
    return;
  }

  const requestSeq = Number(host._generatedResultsRequestSeq || 0) + 1;
  host._generatedResultsRequestSeq = requestSeq;
  host.setState({
    generatedResultsAnalysis: {
      ...(host.state.generatedResultsAnalysis || buildInitialGeneratedResultsControllerState()),
      status: 'loading',
      statusLabel: tr('Checking generated AI views…'),
      error: '',
    },
  });
  const body = await (mergedPorts.readStatus || readSessionResultsAnalysisStatus)({
    account: host.props.account,
    chainId: readChainId(host, sessionConfig),
    provider: host.props.provider,
    sessionConfig,
    sessionSlug: runtime.sessionSlug,
    sessionId: runtime.sessionId,
    workerUrl: runtime.workerUrl,
  });
  if (requestSeq !== host._generatedResultsRequestSeq) return;
  const nextBody = isAuthFailureStatus(body)
    ? preserveViewerArtifactOnAdminAuthFailure({
        fallbackBody: body,
        previousStatusBody: host.state.generatedResultsStatusBody,
      })
    : body;
  applyGeneratedResultsStatusBody(host, nextBody);
  if (isRunningJobStatus(nextBody)) {
    await pollGeneratedResultsStatusForHost({ host, mergedPorts, requestSeq, runtime, sessionConfig });
  }
};

const enabledSectionsFromStatus = (statusBody: unknown): string[] => {
  const settings = toRecord(toRecord(statusBody).settings);
  const views = toRecord(settings.views);
  const out = [];
  if (views.circles !== false) out.push('circles');
  if (views.breakdown !== false) out.push('breakdown');
  if (views.riskMatrix !== false) out.push('riskMatrix');
  return out;
};

// Results has no AI Views tab, so a status read leaves the reader's view as it is.
const applyGeneratedResultsStatusBody = (host: OnePageGeneratedResultsHost, statusBody: unknown): void => {
  host.setState({
    generatedResultsStatusBody: statusBody,
    generatedResultsAnalysis: resolveGeneratedResultsControllerState({
      previousSelectedView: host.state.resultsViewMode,
      statusBody,
    }),
  });
};

const pollGeneratedResultsStatusForHost = async ({
  host,
  mergedPorts,
  requestSeq,
  runtime,
  sessionConfig,
}: {
  host: OnePageGeneratedResultsHost;
  mergedPorts: RuntimePorts;
  requestSeq: number;
  runtime: GeneratedResultsRuntime;
  sessionConfig: UnknownRecord;
}): Promise<void> => {
  const attempts = Math.max(0, Number(mergedPorts.pollAttempts ?? defaultPorts.pollAttempts) || 0);
  const intervalMs = Math.max(0, Number(mergedPorts.pollIntervalMs ?? defaultPorts.pollIntervalMs) || 0);
  for (let index = 0; index < attempts; index += 1) {
    if (intervalMs > 0) await (mergedPorts.sleep || defaultPorts.sleep || (() => Promise.resolve()))(intervalMs);
    if (requestSeq !== host._generatedResultsRequestSeq) return;
    const body = await (mergedPorts.readStatus || readSessionResultsAnalysisStatus)({
      account: host.props.account,
      chainId: readChainId(host, sessionConfig),
      provider: host.props.provider,
      sessionConfig,
      sessionSlug: runtime.sessionSlug,
      sessionId: runtime.sessionId,
      workerUrl: runtime.workerUrl,
    });
    if (requestSeq !== host._generatedResultsRequestSeq) return;
    const nextBody = isAuthFailureStatus(body)
      ? preserveViewerArtifactOnAdminAuthFailure({
          fallbackBody: body,
          previousStatusBody: host.state.generatedResultsStatusBody,
        })
      : toRecord(body).ok === false
        ? normalizeTransientStatusFailureBody({
            failureBody: body,
            previousStatusBody: host.state.generatedResultsStatusBody,
          })
        : body;
    applyGeneratedResultsStatusBody(host, nextBody);
    if (isAuthFailureStatus(body)) return;
    if (!isRunningJobStatus(nextBody)) return;
  }
  if (requestSeq !== host._generatedResultsRequestSeq) return;
  markGeneratedResultsPollExpired({
    host,
    previousStatusBody: host.state.generatedResultsStatusBody,
  });
};

const pollGeneratedResultsArtifactForHost = async ({
  host,
  mergedPorts,
  requestSeq,
  readArtifact,
  sessionConfig,
}: {
  host: OnePageGeneratedResultsHost;
  mergedPorts: RuntimePorts;
  requestSeq: number;
  readArtifact: () => Promise<UnknownRecord>;
  sessionConfig: UnknownRecord;
}): Promise<void> => {
  const attempts = Math.max(0, Number(mergedPorts.pollAttempts ?? defaultPorts.pollAttempts) || 0);
  const intervalMs = Math.max(0, Number(mergedPorts.pollIntervalMs ?? defaultPorts.pollIntervalMs) || 0);
  for (let index = 0; index < attempts; index += 1) {
    if (intervalMs > 0) await (mergedPorts.sleep || defaultPorts.sleep || (() => Promise.resolve()))(intervalMs);
    if (requestSeq !== host._generatedResultsRequestSeq) return;
    const artifactBody = await readArtifact();
    if (requestSeq !== host._generatedResultsRequestSeq) return;
    if (artifactBody.ok === true) {
      const previousStatusBody = toRecord(host.state.generatedResultsStatusBody);
      const statusBody = normalizeArtifactResponseBody({
        artifactBody,
        previousStatusBody: previousStatusBody.settings
          ? previousStatusBody
          : { ...previousStatusBody, settings: toRecord(sessionConfig).resultsAnalysis },
      });
      applyGeneratedResultsStatusBody(host, statusBody);
      if (!isRunningJobStatus(statusBody)) return;
      continue;
    }
    if (isAuthFailureStatus(artifactBody)) {
      applyGeneratedResultsStatusBody(host, artifactBody);
      return;
    }
    if (!isRunningJobStatus(artifactBody)) {
      markGeneratedResultsPollExpired({
        host,
        previousStatusBody: host.state.generatedResultsStatusBody,
      });
      return;
    }
    const pendingStatusBody = normalizePendingArtifactResponseBody({
      artifactBody,
      previousStatusBody: host.state.generatedResultsStatusBody,
      sessionConfig,
    });
    applyGeneratedResultsStatusBody(host, pendingStatusBody);
  }
  if (requestSeq !== host._generatedResultsRequestSeq) return;
  markGeneratedResultsPollExpired({
    host,
    previousStatusBody: host.state.generatedResultsStatusBody,
  });
};

export const loadGeneratedResultsArtifactForHost = async (
  host: OnePageGeneratedResultsHost,
  { ports = defaultPorts }: { ports?: Partial<RuntimePorts> } = {},
): Promise<void | 'unchanged'> => {
  const mergedPorts = { ...defaultPorts, ...ports };
  const sessionConfig = host.resolveCurrentSessionConfig();
  const runtime = resolveGeneratedResultsRuntime(host, {
    ports: { ...ports, readQuestionsCache: () => ({}) },
    sessionConfig,
    sessionSlug: host.resolveCurrentSessionSlug(),
  });
  if (!runtime.workerUrl) return;
  const requestSeq = Number(host._generatedResultsRequestSeq || 0) + 1;
  host._generatedResultsRequestSeq = requestSeq;
  const read = (includeSnapshot: boolean) =>
    (mergedPorts.readArtifact || readSessionResultsAnalysisArtifact)({
      account: host.props.account,
      includeSnapshot,
      sessionSlug: runtime.sessionSlug,
      sessionId: runtime.sessionId,
      workerUrl: runtime.workerUrl,
    });
  // After the initial read, even a session with no build needs only a
  // lightweight check. Active polls follow the same rule. A light response
  // includes the currently visible views, which can change between builds.
  const readArtifact = async (): Promise<UnknownRecord> => {
    const shown = toRecord(host.state.generatedResultsStatusBody);
    if (shown.ok !== true) return read(true);
    const draft = toRecord(toRecord(shown.state).lastGood);
    const light = await read(false);
    if (requestSeq !== host._generatedResultsRequestSeq || light.ok !== true) return light;
    // Older Workers may already supply the snapshot or use the nested shape.
    if (light.snapshot || toRecord(light.draft).snapshot || toRecord(toRecord(light.state).lastGood).snapshot)
      return light;
    if (!light.artifact && isRunningJobStatus(light)) return light;
    const signature = (value: UnknownRecord) =>
      toText(toRecord(value.source).signature || toRecord(value.artifact).inputSignature);
    if (
      draft.snapshot &&
      toText(draft.generatedAt) &&
      toText(light.generatedAt) === toText(draft.generatedAt) &&
      signature(light) === signature(draft)
    ) {
      return { ...light, snapshot: draft.snapshot };
    }
    return read(true);
  };
  const shown = toRecord(host.state.generatedResultsStatusBody);
  const shownState = toRecord(shown.state);
  const shownDraft = toRecord(shownState.lastGood);
  const artifactBody = await readArtifact();
  if (requestSeq !== host._generatedResultsRequestSeq) return;
  if (
    artifactBody.ok === true &&
    !isRunningJobStatus(artifactBody) &&
    shownDraft.snapshot &&
    artifactBody.snapshot === shownDraft.snapshot &&
    toText(artifactBody.jobState) === toText(shownState.jobState) &&
    JSON.stringify(artifactBody.artifact) === JSON.stringify(shownDraft.artifact)
  )
    return 'unchanged';
  if (artifactBody.ok !== true) {
    if (isAuthFailureStatus(artifactBody)) {
      applyGeneratedResultsStatusBody(host, artifactBody);
      return;
    }
    if (isRunningJobStatus(artifactBody)) {
      const pendingStatusBody = normalizePendingArtifactResponseBody({
        artifactBody,
        previousStatusBody: host.state.generatedResultsStatusBody,
        sessionConfig,
      });
      applyGeneratedResultsStatusBody(host, pendingStatusBody);
      await pollGeneratedResultsArtifactForHost({ host, mergedPorts, requestSeq, readArtifact, sessionConfig });
      return;
    }
    if (toStatusCode(artifactBody) === 404) {
      // No report yet, which is not an expired poll: an admin must still be able to sign in and generate one.
      if (
        shown.ok === true &&
        shown.viewerAuthorized &&
        shownState.jobState === 'idle' &&
        !shownState.lastGood &&
        !shown.pollExpired
      )
        return 'unchanged';
      const previous = toRecord(host.state.generatedResultsStatusBody);
      applyGeneratedResultsStatusBody(host, {
        ...previous,
        ok: true,
        viewerAuthorized: true,
        pollExpired: false,
        settings: previous.settings || toRecord(sessionConfig).resultsAnalysis,
        state: { ...toRecord(previous.state), active: null, jobState: 'idle' },
      });
      return;
    }
    markGeneratedResultsPollExpired({
      host,
      previousStatusBody: host.state.generatedResultsStatusBody,
    });
    return;
  }
  const previousStatusBody = toRecord(host.state.generatedResultsStatusBody);
  const statusBody = normalizeArtifactResponseBody({
    artifactBody,
    previousStatusBody: previousStatusBody.settings
      ? previousStatusBody
      : { ...previousStatusBody, settings: toRecord(sessionConfig).resultsAnalysis },
  });
  applyGeneratedResultsStatusBody(host, statusBody);
  if (isRunningJobStatus(statusBody)) {
    await pollGeneratedResultsArtifactForHost({ host, mergedPorts, requestSeq, readArtifact, sessionConfig });
  }
};

export const generateResultsForHost = async (
  host: OnePageGeneratedResultsHost,
  { ports = defaultPorts, refresh = true }: { ports?: Partial<RuntimePorts>; refresh?: boolean } = {},
): Promise<void> => {
  const mergedPorts = { ...defaultPorts, ...ports };
  const current = host.state.generatedResultsAnalysis;
  if (current?.isRunning) return;
  const sessionConfig = host.resolveCurrentSessionConfig();
  const runtime = resolveGeneratedResultsRuntime(host, {
    ports,
    sessionConfig,
    sessionSlug: host.resolveCurrentSessionSlug(),
  });
  if (!runtime.workerUrl || (runtime.sourceKind === 'admin-snapshot' && !runtime.snapshotResult?.ok)) {
    const body = { ok: false, unsupported: true, error: runtime.unsupportedReason };
    host.setState({
      generatedResultsStatusBody: body,
      generatedResultsAnalysis: resolveGeneratedResultsControllerState({ statusBody: body }),
    });
    return;
  }

  const previousStatusBody = toRecord(host.state.generatedResultsStatusBody);
  const requestSeq = Number(host._generatedResultsRequestSeq || 0) + 1;
  host._generatedResultsRequestSeq = requestSeq;
  const requestId = `manual:${mergedPorts.randomUUID?.() || defaultPorts.randomUUID?.()}`;
  const source: UnknownRecord = { kind: 'worker-canonical' };
  if (runtime.sourceKind === 'admin-snapshot') {
    const snapshotResult = runtime.snapshotResult;
    if (!snapshotResult?.ok) return;
    source.kind = 'admin-snapshot';
    source.snapshot = snapshotResult.snapshot;
  }
  const requestBody: UnknownRecord = {
    sessionSlug: runtime.sessionSlug,
    requestId,
    refresh: refresh === true,
    sections: enabledSectionsFromStatus(previousStatusBody),
    source,
  };
  host.setState({
    generatedResultsAnalysis: {
      ...(current || buildInitialGeneratedResultsControllerState()),
      isRunning: true,
      status: 'running',
      statusLabel: refresh ? tr('Refreshing generated views…') : tr('Generating views…'),
      error: '',
    },
  });
  const chainId = readChainId(host, sessionConfig);
  const result: UnknownRecord = await (mergedPorts.startGeneration || startSessionResultsAnalysisGeneration)({
    body: requestBody,
    chainId,
    signAdminAction: ({ action, body, workerUrl }) =>
      adminWorkerPorts.adminAuth.buildSignedAdminActionAuth({
        action,
        slug: runtime.sessionSlug,
        sessionId: runtime.sessionId || undefined,
        sessionAuthorityMode: toText(toRecord(toRecord(sessionConfig.sessionModeProfile).authority).mode) || undefined,
        body,
        workerUrl,
        context: {
          account: host.props.account,
          chainId,
          providerLike: host.props.provider,
        },
      }),
    workerUrl: runtime.workerUrl,
  }).catch((error) => ({
    ok: false,
    status: readErrorStatus(error),
    error: error instanceof Error ? error.message : tr('Generated results request failed.'),
  }));
  if (requestSeq !== host._generatedResultsRequestSeq) return;

  const previousState = toRecord(previousStatusBody.state);
  const transientFailure = result.ok === false;
  if (isAuthFailureStatus(result)) {
    const authFailureBody = {
      ok: false,
      status: toStatusCode(result),
      adminAuthorized: false,
      error: readErrorMessage(result, tr('Generated results authorization expired.')),
    };
    const nextBody = preserveViewerArtifactOnAdminAuthFailure({
      fallbackBody: authFailureBody,
      previousStatusBody,
    });
    applyGeneratedResultsStatusBody(host, nextBody);
    return;
  }
  const nextStatusBody = {
    ...previousStatusBody,
    ok: true,
    adminAuthorized: true,
    capability: result.capability || previousStatusBody.capability,
    state: {
      ...previousState,
      active: isRunningJobStatus(result) ? result.reservation || previousState.active || { requestId } : null,
      jobState: result.jobState || (transientFailure ? 'failed' : 'succeeded'),
      lastFailure: transientFailure ? { error: result.error || tr('Generated results request failed.') } : null,
      lastGood: result.draft || previousState.lastGood || null,
    },
  };
  applyGeneratedResultsStatusBody(host, nextStatusBody);
  if (
    (result.jobState === 'running' || result.jobState === 'queued' || toStatusCode(result) === 202) &&
    !transientFailure
  ) {
    await pollGeneratedResultsStatusForHost({ host, mergedPorts, requestSeq, runtime, sessionConfig });
  }
};
