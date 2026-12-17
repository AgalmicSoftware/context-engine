import type {
  WorkerCanonicalMetadataListing,
  WorkerCanonicalMetadataRow,
  WorkerCanonicalMetadataHydrationPort,
} from '../../domains/surveys/workerCanonicalMetadataHydrationPort';
import type { SessionQuestionCacheHost } from './sessionQuestionCacheController';
import type { QuestionDecryptLitHooks } from '../session/sessionQuestionDecryption';
import { fixtureRecord, presentFixture, deferred } from '../web3/web3.testUtils';
import { readCacheFixture, cacheFixtureObject } from './survey.testUtils';
type CacheRecord = Record<string, unknown>;
type NativeQuestionsCache = NonNullable<
  Parameters<Parameters<SessionQuestionCacheHost['updateQuestionsCacheAtomic']>[1]>[0]
>;
type NativeUserCache = NonNullable<Parameters<Parameters<SessionQuestionCacheHost['updateUserCacheAtomic']>[1]>[0]>;
type QuestionNode = NativeQuestionsCache[string];
type QuestionMetadata = QuestionNode['questions'][string];
type CacheSchema = { questionsCache: NativeQuestionsCache; userCache: NativeUserCache };
type StorageKey = keyof CacheSchema;
type FixtureStorage = { [K in StorageKey]?: Record<string, CacheSchema[K] | null> };
type State = ReturnType<NonNullable<SessionQuestionCacheHost['getState']>> & {
  questionCacheInitializationError: boolean;
  questionResponsesNonce: number;
  isQuestionCacheReady: boolean;
};
type HostOverrides = Partial<
  Pick<
    SessionQuestionCacheHost,
    | 'getSessionCfg'
    | 'getAccount'
    | 'getProviderLike'
    | 'getNetwork'
    | 'getSessionChainId'
    | 'getActiveSessionSlug'
    | 'getSessionScanScope'
    | 'scanScopeNoop'
    | 'setState'
    | 'setReadinessStateIfChanged'
    | 'updateQuestionsCacheAtomic'
    | 'updateUserCacheAtomic'
    | 'workerCanonicalMetadataHydrationPort'
    | 'writeQuestionMetadataToCache'
    | 'buildMetadataSessionCacheEnvelope'
  >
> & {
  initialState?: Partial<State>;
  initialStorage?: FixtureStorage;
  mounted?: boolean;
  activeSlug?: string;
  chainId?: string | number | null;
  sessionCfg?: CacheRecord | null;
  sessionScanScope?: string;
  account?: string | null;
  providerLike?: unknown;
  network?: ReturnType<NonNullable<SessionQuestionCacheHost['getNetwork']>>;
};
type BlockWindow = { fromBlock: number; toBlock: number };
type QuestionIdRow = { questionId?: string; creationBlock?: number };
type GatewayFixture = {
  getRelevantBlockWindowForFilter: (ref: unknown) => Promise<BlockWindow>;
  fetchUserSubmittedQuestionIDs: (provider: string, from: number, to: number, slug: string) => Promise<QuestionIdRow[]>;
  getAllQuestionIDsChunkedWithCallback: (
    provider: string,
    from: number,
    to: number,
    progress: (value: CacheRecord) => void,
    partial: (rows: unknown, chunkTo: number) => void,
    slug: string,
    opts?: CacheRecord,
  ) => Promise<unknown>;
  getQuestionDataById: (
    provider: string,
    id: string,
    slug: string,
    opts?: CacheRecord,
  ) => Promise<QuestionMetadata | null>;
  getQuestionData: (provider: string, id: string, slug: string, opts?: CacheRecord) => Promise<QuestionMetadata | null>;
  getQuestionResponsesChunkedWithCallback: (...args: unknown[]) => Promise<unknown>;
  decryptQuestionPayloadInPlace: (question: QuestionMetadata, slug: string, opts?: CacheRecord) => Promise<void>;
};
type MockFixture<F extends (...args: never[]) => unknown, Result = ReturnType<F>> = jest.MockedFunction<
  (...args: Parameters<F>) => Result
>;
type ArweaveModule = typeof import('../arweave/arweaveRetryHelpers.js');
type CacheBranchMocks = {
  ensureQuestionArweaveCacheBranches: MockFixture<ArweaveModule['ensureQuestionArweaveCacheBranches'], void>;
  mergeQuestionArweaveCacheBranches: MockFixture<ArweaveModule['mergeQuestionArweaveCacheBranches'], void>;
  normalizeArweaveFailureMeta: MockFixture<
    ArweaveModule['normalizeArweaveFailureMeta'],
    Partial<ReturnType<ArweaveModule['normalizeArweaveFailureMeta']>>
  >;
  shouldStopPendingMetadataRetry: MockFixture<
    ArweaveModule['shouldStopPendingMetadataRetry'],
    Partial<ReturnType<ArweaveModule['shouldStopPendingMetadataRetry']>>
  >;
};
type ScanModule = typeof import('../session/sessionScanScope.js');
type ProgressModule = typeof import('../session/mainSiteProgressHelpers.js');
type ProgressMocks = {
  buildQuestionReadyStatePatch: jest.MockedFunction<
    (
      opts: NonNullable<Parameters<ProgressModule['buildQuestionReadyStatePatch']>[0]>,
    ) => Partial<ReturnType<ProgressModule['buildQuestionReadyStatePatch']>>
  >;
  shouldClearQuestionProgressInFinalize: MockFixture<ProgressModule['shouldClearQuestionProgressInFinalize']>;
  shouldCommitThrottledProgress: jest.MockedFunction<
    (opts: NonNullable<Parameters<ProgressModule['shouldCommitThrottledProgress']>[0]>) => boolean
  >;
  shouldFlushCoalescedRun: jest.MockedFunction<
    (opts: NonNullable<Parameters<ProgressModule['shouldFlushCoalescedRun']>[0]>) => boolean
  >;
};
type DecryptModule = typeof import('../session/sessionQuestionDecryption.js');
type DecryptArgs = Omit<
  NonNullable<Parameters<DecryptModule['buildQuestionDecryptContextForSession']>[0]>,
  'litHooks'
> & { litHooks?: QuestionDecryptLitHooks | null };
export {};

const mockCacheWarning = jest.fn();

jest.mock('utilities/logging.js', () => ({
  __esModule: true,
  createLogger: () => ({
    log: jest.fn(),
    info: jest.fn(),
    warn: (...args: unknown[]) => mockCacheWarning(...args),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../web3/chainGateway.js', () => ({
  __esModule: true,
  default: {
    getRelevantBlockWindowForFilter: jest.fn(),
    fetchUserSubmittedQuestionIDs: jest.fn(),
    getAllQuestionIDsChunkedWithCallback: jest.fn(),
    getQuestionDataById: jest.fn(),
    getQuestionData: jest.fn(),
    getQuestionResponsesChunkedWithCallback: jest.fn(),
    decryptQuestionPayloadInPlace: jest.fn(),
  },
}));

jest.mock('../session/sessionSlug.js', () => ({
  __esModule: true,
  canonicalizeSessionSlug: jest.fn((s) => String(s || '')),
}));

jest.mock('../arweave/arweaveRetryHelpers.js', () => ({
  __esModule: true,
  ensureQuestionArweaveCacheBranches: jest.fn(),
  mergeQuestionArweaveCacheBranches: jest.fn(),
  normalizeArweaveFailureMeta: jest.fn(),
  shouldStopPendingMetadataRetry: jest.fn(),
}));

jest.mock('../session/sessionScanScope.js', () => ({
  __esModule: true,
  DEFAULT_SESSION_SCAN_MAX_BLOCK_RANGE: 50000,
  readSessionScanMaxBlockRange: jest.fn(),
  resolveValidatedSessionScanWindow: jest.fn(),
}));

jest.mock('../session/demoSessionQuestionFixtures.js', () => ({
  __esModule: true,
  getTemporaryDemoSessionQuestionFixtures: jest.fn(() => []),
}));

jest.mock('../crypto/litProtocol.js', () => ({
  __esModule: true,
  getGlobalLitHooks: jest.fn(),
}));

jest.mock('../session/sessionQuestionDecryption.js', () => ({
  __esModule: true,
  buildQuestionDecryptContextForSession: jest.fn(),
  hasMaskedQuestionPayloadImproved: jest.fn(),
}));

jest.mock('../session/mainSiteProgressHelpers.js', () => ({
  __esModule: true,
  buildQuestionReadyStatePatch: jest.fn(),
  shouldClearQuestionProgressInFinalize: jest.fn(),
  shouldCommitThrottledProgress: jest.fn(),
  shouldFlushCoalescedRun: jest.fn(() => false),
}));

jest.mock('../cache/sessionCacheConstants.js', () => ({
  __esModule: true,
  MASKED_Q_DECRYPT_BACKOFF_MAX: 12,
  MASKED_Q_DECRYPT_BACKOFF_TTL_MS: 30000,
}));

jest.mock('./questionRouting.js', () => ({
  __esModule: true,
  isMaskedQuestionPayload: jest.fn(),
  pickBetterQuestionPayload: jest.fn(),
}));

const metadataListing = (rows: WorkerCanonicalMetadataRow[]): WorkerCanonicalMetadataListing => ({
  rows,
  listedStorageRefIds: new Set(rows.map((row) => row.storageRefId)),
});

const {
  createSessionQuestionCacheController,
  mayHaveTemporaryDemoQuestionFixtures,
}: typeof import('./sessionQuestionCacheController.js') = require('./sessionQuestionCacheController.js');
const contractScriptsModule: { default: jest.Mocked<GatewayFixture> } = require('../web3/chainGateway.js');
const contractScripts = contractScriptsModule.default;
const {
  canonicalizeSessionSlug: normalizeSessionSlug,
}: jest.Mocked<typeof import('../session/sessionSlug.js')> = require('../session/sessionSlug.js');
const {
  ensureQuestionArweaveCacheBranches,
  mergeQuestionArweaveCacheBranches,
  normalizeArweaveFailureMeta,
  shouldStopPendingMetadataRetry,
}: CacheBranchMocks = require('../arweave/arweaveRetryHelpers.js');
const {
  DEFAULT_SESSION_SCAN_MAX_BLOCK_RANGE,
  readSessionScanMaxBlockRange,
  resolveValidatedSessionScanWindow,
}: {
  DEFAULT_SESSION_SCAN_MAX_BLOCK_RANGE: number;
  readSessionScanMaxBlockRange: jest.MockedFunction<(fallback: number) => number>;
  resolveValidatedSessionScanWindow: jest.MockedFunction<
    (
      opts: Omit<NonNullable<Parameters<ScanModule['resolveValidatedSessionScanWindow']>[0]>, 'maxBlockRange'> & {
        maxBlockRange?: number;
      },
    ) => Partial<ReturnType<ScanModule['resolveValidatedSessionScanWindow']>>
  >;
} = require('../session/sessionScanScope.js');
const {
  getTemporaryDemoSessionQuestionFixtures,
}: jest.Mocked<
  typeof import('../session/demoSessionQuestionFixtures.js')
> = require('../session/demoSessionQuestionFixtures.js');
const {
  getGlobalLitHooks,
}: {
  getGlobalLitHooks: jest.MockedFunction<() => QuestionDecryptLitHooks | null>;
} = require('../crypto/litProtocol.js');
const {
  buildQuestionDecryptContextForSession,
  hasMaskedQuestionPayloadImproved,
}: {
  buildQuestionDecryptContextForSession: jest.MockedFunction<
    (args?: DecryptArgs) => ReturnType<DecryptModule['buildQuestionDecryptContextForSession']>
  >;
  hasMaskedQuestionPayloadImproved: MockFixture<DecryptModule['hasMaskedQuestionPayloadImproved']>;
} = require('../session/sessionQuestionDecryption.js');
const {
  buildQuestionReadyStatePatch,
  shouldClearQuestionProgressInFinalize,
  shouldCommitThrottledProgress,
  shouldFlushCoalescedRun,
}: ProgressMocks = require('../session/mainSiteProgressHelpers.js');
const {
  isMaskedQuestionPayload,
  pickBetterQuestionPayload,
}: {
  isMaskedQuestionPayload: jest.MockedFunction<(question: unknown) => boolean>;
  pickBetterQuestionPayload: MockFixture<typeof import('./questionRouting.js').pickBetterQuestionPayload, unknown>;
} = require('./questionRouting.js');
const {
  resolveWorkerCanonicalCacheIdentity,
}: typeof import('./workerCanonicalCacheIdentity.js') = require('./workerCanonicalCacheIdentity.js');
const { clearDecryptCaches }: typeof import('../crypto/cryptography.js') = require('../crypto/cryptography.js');

const NETWORK_ID = '11155420';
const SESSION_SLUG = 'alpha';
const ACCOUNT = '0xUser';
const PROVIDER_LIKE = 'provider-like';
const WORKER_SESSION_ID = `0x${'3'.repeat(32)}`;

const createWorkerCanonicalSessionConfig = ({
  hybrid = false,
  sessionId = WORKER_SESSION_ID,
  workerUrl = 'https://alpha-worker.example.test',
} = {}) => ({
  slug: SESSION_SLUG,
  sessionId,
  corsWorkerUrl: workerUrl,
  sessionModeProfile: {
    profileVersion: 1,
    preset: 'custom',
    authority: { mode: 'worker_canonical' },
    evm: { registryChainId: hybrid ? 11155420 : null },
    storage: {
      backend: 'cloudflare',
      payloadAccessControl: { gate: 'none', encryption: hybrid ? 'worker_envelope' : 'none' },
    },
    identity: { default: 'passkey', enabled: ['passkey'] },
    authorization: { mechanisms: ['worker_roles'] },
    encryption: hybrid
      ? {
          mode: 'worker_envelope',
          keyProvider: 'worker_secret',
          accessConditions: {
            match: 'any',
            conditions: [
              {
                kind: 'sbt_onchain',
                chainId: 11155420,
                contract: '0x1111111111111111111111111111111111111111',
                anyOrAll: 'any',
              },
            ],
          },
        }
      : { mode: 'none' },
    surfaces: {
      web: true,
      telegram: false,
      miniApp: false,
      agentHttp: false,
      mcp: false,
      ceCc: false,
    },
    results: {
      visibility: hybrid ? 'participant_aggregate' : 'public_full_if_storage_public',
      exposure: {
        aggregateResultsEnabled: true,
        anonymizedGroupsEnabled: false,
        minGroupSize: 2,
      },
    },
    export: { scope: 'all_session' },
  },
  storageProfile: {
    backend: 'cloudflare',
    resources: { questions: 'active', surveys: 'active' },
    payloadAccessControl: {
      gate: 'none',
      encryption: 'none',
      mode: 'public_read',
    },
  },
});

const deepClone = <T>(value: T): T => (value == null ? value : JSON.parse(JSON.stringify(value)));

const createDeferred = deferred;

const flushMicrotasks = async (count = 6) => {
  for (let index = 0; index < count; index += 1) {
    await Promise.resolve();
  }
};

const createQuestionCacheNetworkNode = (overrides: Partial<QuestionNode> = {}): QuestionNode => ({
  questionsLatestBlock: 9,
  questionsDiscoveryCheckpointBlock: 9,
  questions: {},
  questionResponses: {},
  questionResponsesMeta: {},
  pendingQuestionMetadata: {},
  questionResponsesLatestBlock: 9,
  arweaveTxCache: {},
  arweaveTxFailureCache: {},
  questionHydrationMeta: {},
  ...deepClone(overrides),
});

const createMaskedQuestion = (id: string, overrides: Partial<QuestionMetadata> = {}): QuestionMetadata => ({
  id,
  prompt: '[encrypted]',
  masked: true,
  promptDecrypted: false,
  ...deepClone(overrides),
});

const createPlainQuestion = (id: string, overrides: Partial<QuestionMetadata> = {}): QuestionMetadata => ({
  id,
  prompt: 'Open question',
  masked: false,
  promptDecrypted: true,
  ...deepClone(overrides),
});

const createQuestionsCacheEnvelope = (
  questions: QuestionNode['questions'] = {},
  overrides: Partial<QuestionNode> = {},
): NativeQuestionsCache => ({
  [NETWORK_ID]: createQuestionCacheNetworkNode({
    questions,
    ...overrides,
  }),
});

const createMockHost = (overrides: HostOverrides = {}) => {
  const {
    initialState,
    initialStorage,
    mounted,
    activeSlug,
    chainId,
    sessionCfg,
    sessionScanScope,
    account,
    providerLike,
    network,
    ...rest
  } = overrides;

  const state: State = {
    questionCacheInitializationError: false,
    questionResponsesNonce: 0,
    isQuestionCacheReady: false,
    ...(initialState || {}),
  };
  const storage: FixtureStorage = deepClone(initialStorage || {});
  let atomicUpdateTail: Promise<unknown> = Promise.resolve();

  const createAtomicUpdater = <K extends StorageKey>(key: K) =>
    jest.fn((slug: string, updater: (current: CacheSchema[K] | null) => CacheSchema[K] | Promise<CacheSchema[K]>) => {
      const operation = atomicUpdateTail.then(async () => {
        const current = storage[key]?.[slug] ?? null;
        const next = await updater(deepClone(current));
        if (!storage[key]) storage[key] = {};
        storage[key][slug] = deepClone(next);
        return true;
      });
      atomicUpdateTail = operation.catch(() => undefined);
      return operation;
    });

  const updateQuestionsCacheAtomic = createAtomicUpdater('questionsCache');
  const updateUserCacheAtomic = createAtomicUpdater('userCache');

  return {
    setState: jest.fn((updater: Parameters<NonNullable<SessionQuestionCacheHost['setState']>>[0], cb?: () => void) => {
      const patch = typeof updater === 'function' ? updater(state) : updater;
      if (patch) Object.assign(state, patch);
      if (typeof cb === 'function') cb();
    }),
    getState: jest.fn(() => state),
    isMounted: jest.fn(() => mounted !== false),
    dgRead: jest.fn((key: string, slug: string) => {
      if (key !== 'questionsCache' && key !== 'userCache') return null;
      const bucket = storage[key];
      if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, slug)) {
        return null;
      }
      return deepClone(bucket[slug]);
    }),
    dgWrite: jest.fn(<K extends StorageKey>(key: K, slug: string, value: CacheSchema[K] | null) => {
      if (!storage[key]) storage[key] = {};
      storage[key][slug] = deepClone(value);
      return true;
    }),
    updateQuestionsCacheAtomic,
    updateUserCacheAtomic,
    getActiveSessionSlug: jest.fn(() => activeSlug || SESSION_SLUG),
    getSessionCfg: jest.fn(() =>
      Object.prototype.hasOwnProperty.call(overrides, 'sessionCfg')
        ? sessionCfg
        : { networkChainId: NETWORK_ID, blockLimits: null },
    ),
    getSessionChainId: jest.fn(() =>
      Object.prototype.hasOwnProperty.call(overrides, 'chainId') ? chainId : NETWORK_ID,
    ),
    getSessionScanScope: jest.fn(() => sessionScanScope || 'session'),
    getAccount: jest.fn(() => (Object.prototype.hasOwnProperty.call(overrides, 'account') ? account : ACCOUNT)),
    getProviderLike: jest.fn(() =>
      Object.prototype.hasOwnProperty.call(overrides, 'providerLike') ? providerLike : PROVIDER_LIKE,
    ),
    getNetwork: jest.fn(() => (Object.prototype.hasOwnProperty.call(overrides, 'network') ? network : { id: 84532 })),
    scanScopeNoop: jest.fn(() => false),
    setReadinessStateIfChanged: jest.fn((patch: CacheRecord | null | undefined) => {
      if (patch) Object.assign(state, patch);
    }),
    checkAllCachesReady: jest.fn(),
    mergeLegacyNumericNetworkKey: jest.fn(() => false),
    queueLocalRevisionUpdate: jest.fn(),
    writeQuestionMetadataToCache: jest.fn(async () => true),
    getStateSnapshot: () => deepClone(state),
    getStored: <K extends StorageKey>(key: K, slug: string): CacheSchema[K] | null => {
      const bucket = storage[key];
      if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, slug)) {
        return null;
      }
      return deepClone(bucket[slug]);
    },
    setStored: <K extends StorageKey>(key: K, slug: string, value: CacheSchema[K] | null) => {
      if (!storage[key]) storage[key] = {};
      storage[key][slug] = deepClone(value);
    },
    ...rest,
  };
};

let globalLitHooks: QuestionDecryptLitHooks | null;

describe('createSessionQuestionCacheController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    normalizeSessionSlug.mockImplementation((s) => String(s || ''));
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 12 });
    contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([]);
    contractScripts.getAllQuestionIDsChunkedWithCallback.mockImplementation(
      async (mode, fromBlock, toBlock, progressCb, partialCb, slug) => {
        if (typeof progressCb === 'function') {
          progressCb({
            totalRangeBlocks: Math.max(1, Number(toBlock) - Number(fromBlock) + 1),
            doneSoFarBlocks: Math.max(0, Number(toBlock) - Number(fromBlock) + 1),
            chunkFrom: fromBlock,
            chunkTo: toBlock,
            chunkEventCount: 0,
          });
        }
        const rows = await contractScripts.fetchUserSubmittedQuestionIDs(mode, fromBlock, toBlock, slug);
        if (typeof partialCb === 'function') partialCb(rows, toBlock);
        return (rows || []).map((row) => String(row?.questionId || '').toLowerCase()).filter(Boolean);
      },
    );
    contractScripts.getQuestionDataById.mockResolvedValue(null);
    contractScripts.getQuestionData.mockImplementation((mode, qId, slug, opts) =>
      contractScripts.getQuestionDataById(mode, qId, slug, opts),
    );
    contractScripts.decryptQuestionPayloadInPlace.mockImplementation(async () => undefined);
    ensureQuestionArweaveCacheBranches.mockImplementation((node) => {
      if (!node || typeof node !== 'object') return;
      const record = fixtureRecord(node);
      if (!record.arweaveTxCache || typeof record.arweaveTxCache !== 'object') record.arweaveTxCache = {};
      if (!record.arweaveTxFailureCache || typeof record.arweaveTxFailureCache !== 'object') {
        record.arweaveTxFailureCache = {};
      }
    });
    mergeQuestionArweaveCacheBranches.mockImplementation((target, source) => {
      if (!target || typeof target !== 'object' || !source || typeof source !== 'object') return;
      const targetRecord = fixtureRecord(target);
      const sourceRecord = fixtureRecord(source);
      targetRecord.arweaveTxCache = {
        ...fixtureRecord(sourceRecord.arweaveTxCache || {}),
        ...fixtureRecord(targetRecord.arweaveTxCache || {}),
      };
      targetRecord.arweaveTxFailureCache = {
        ...fixtureRecord(sourceRecord.arweaveTxFailureCache || {}),
        ...fixtureRecord(targetRecord.arweaveTxFailureCache || {}),
      };
    });
    normalizeArweaveFailureMeta.mockImplementation(() => ({
      state: 'transient',
      status: 503,
      message: 'retry later',
      nextRetryAtMs: 0,
    }));
    shouldStopPendingMetadataRetry.mockImplementation(() => ({
      stop: false,
      terminal: false,
      reachedMaxAttempts: false,
    }));
    readSessionScanMaxBlockRange.mockImplementation((fallback) => fallback);
    resolveValidatedSessionScanWindow.mockImplementation(({ resolvedWindow, maxBlockRange }) => {
      const fromBlock = Number(resolvedWindow?.fromBlock || 0);
      const toBlock = Number(resolvedWindow?.toBlock || 0);
      return {
        ok: true,
        fromBlock,
        toBlock,
        requestedToBlock: toBlock,
        requestedRangeBlocks: fromBlock <= toBlock ? toBlock - fromBlock + 1 : 0,
        maxBlockRange: presentFixture(maxBlockRange || DEFAULT_SESSION_SCAN_MAX_BLOCK_RANGE),
        wasCapped: false,
      };
    });
    globalLitHooks = { getKey: jest.fn(() => 'lit-key') };
    getGlobalLitHooks.mockReturnValue(globalLitHooks);
    buildQuestionDecryptContextForSession.mockImplementation(
      ({ cfg = null, account = '', providerLike = '', litHooks = null, fallbackChainId = null } = {}) => ({
        account,
        providerLike,
        chainId: Number(cfg?.networkChainId || fallbackChainId || 0) || null,
        litHooks: litHooks || null,
        litOpts: litHooks && typeof litHooks.getKey === 'function' ? { getKey: litHooks.getKey } : null,
      }),
    );
    hasMaskedQuestionPayloadImproved.mockImplementation((prev, next) => !!prev?.masked && !next?.masked);
    buildQuestionReadyStatePatch.mockImplementation(({ prevState, ready, incrementNonce }) => ({
      isQuestionCacheReady: ready,
      questionResponsesNonce: Number(prevState?.questionResponsesNonce || 0) + (incrementNonce ? 1 : 0),
    }));
    shouldClearQuestionProgressInFinalize.mockImplementation(() => false);
    shouldCommitThrottledProgress.mockImplementation(({ force }) => !!force);
    shouldFlushCoalescedRun.mockImplementation(({ force }) => !!force);
    getTemporaryDemoSessionQuestionFixtures.mockReturnValue([]);
    isMaskedQuestionPayload.mockImplementation(
      (question) =>
        !!readCacheFixture(question, [['masked', true]]) ||
        String(readCacheFixture(question, [['prompt', true]]) || '') === '[encrypted]' ||
        readCacheFixture(question, [['promptDecrypted', true]]) === false,
    );
    pickBetterQuestionPayload.mockImplementation((prev, next) => next);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('isInitInFlight', () => {
    it('returns false when no init is running', () => {
      const controller = createSessionQuestionCacheController(createMockHost());

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
    });
  });

  describe('readiness ownership', () => {
    it('an earlier session finishing late does not mark the newer load ready', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const [alphaWindow, betaWindow] = [createDeferred<BlockWindow>(), createDeferred<BlockWindow>()];
      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(alphaWindow.promise)
        .mockReturnValueOnce(betaWindow.promise);

      const alpha = controller.initializeQuestionCacheForGroup('alpha');
      const beta = controller.initializeQuestionCacheForGroup('beta');
      alphaWindow.resolve({ fromBlock: 4, toBlock: 3 });
      await alpha;
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(false);

      betaWindow.resolve({ fromBlock: 4, toBlock: 3 });
      await beta;
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(true);
    });

    it('an earlier session failing after the newer load finished cannot overwrite it', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const alphaScan = createDeferred();
      contractScripts.getRelevantBlockWindowForFilter
        .mockResolvedValueOnce({ fromBlock: 10, toBlock: 12 })
        .mockResolvedValueOnce({ fromBlock: 4, toBlock: 3 });
      contractScripts.getAllQuestionIDsChunkedWithCallback.mockReturnValueOnce(alphaScan.promise);

      const alpha = controller.initializeQuestionCacheForGroup('alpha');
      await controller.initializeQuestionCacheForGroup('beta');
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 0));
      alphaScan.reject(new Error('fixture: read failed'));
      await alpha;

      expect(host.getStateSnapshot()).toMatchObject({
        isQuestionCacheReady: true,
        questionCacheInitializationError: false,
      });
    });

    it('a skipped session is ready at once while an earlier load still runs', async () => {
      const host = createMockHost({
        scanScopeNoop: jest.fn((slug, _operation, onSkipped) => {
          if (slug !== 'beta') return false;
          onSkipped();
          return true;
        }),
      });
      const controller = createSessionQuestionCacheController(host);
      const alphaWindow = createDeferred<BlockWindow>();
      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(alphaWindow.promise);

      const alpha = controller.initializeQuestionCacheForGroup('alpha');
      await controller.initializeQuestionCacheForGroup('beta');
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(true);

      alphaWindow.resolve({ fromBlock: 4, toBlock: 3 });
      await alpha;
    });

    it('a queued rerun of the earlier session does not take readiness from the newer load', async () => {
      // Earlier tests may leave a rerun timer that would use this test's mocks.
      await new Promise((resolve) => setTimeout(resolve, 0));
      contractScripts.getRelevantBlockWindowForFilter.mockClear();
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const [alphaWindow, betaWindow, rerunWindow] = [
        createDeferred<BlockWindow>(),
        createDeferred<BlockWindow>(),
        createDeferred<BlockWindow>(),
      ];
      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(alphaWindow.promise)
        .mockReturnValueOnce(betaWindow.promise)
        .mockReturnValueOnce(rerunWindow.promise);

      const alpha = controller.initializeQuestionCacheForGroup('alpha');
      void controller.initializeQuestionCacheForGroup('alpha');
      const beta = controller.initializeQuestionCacheForGroup('beta');
      alphaWindow.resolve({ fromBlock: 4, toBlock: 3 });
      await alpha;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(3);

      betaWindow.resolve({ fromBlock: 4, toBlock: 3 });
      await beta;
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(true);

      rerunWindow.resolve({ fromBlock: 4, toBlock: 3 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  describe('destroy', () => {
    it('clears timers and prevents queued continuation runs', async () => {
      jest.useFakeTimers();
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(deferred.promise)
        .mockResolvedValueOnce({ fromBlock: 4, toBlock: 3 });

      const firstPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      const secondPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG, {
        background: true,
      });

      deferred.resolve({ fromBlock: 2, toBlock: 1 });
      await Promise.all([firstPromise, secondPromise]);

      controller.destroy();

      expect(clearTimeoutSpy).toHaveBeenCalled();

      jest.runOnlyPendingTimers();
      await flushMicrotasks();

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);
    });

    it('resets all in-flight tracking', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter.mockReturnValue(deferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);

      controller.destroy();

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);

      deferred.resolve({ fromBlock: 2, toBlock: 1 });
      await initPromise;
    });
  });

  describe('initializeQuestionCacheForGroup', () => {
    it('handles a signed-out Worker refusal on the queued read and retries after sign-in', async () => {
      jest.useFakeTimers();
      const denied = new Error('Sign in to view the questions');
      const loadQuestions = jest
        .fn()
        .mockRejectedValueOnce(denied)
        .mockRejectedValueOnce(denied)
        .mockResolvedValue(metadataListing([]));
      let account = '';
      const host = createMockHost({
        sessionCfg: createWorkerCanonicalSessionConfig(),
        getAccount: () => account,
        workerCanonicalMetadataHydrationPort: { loadQuestions },
      });
      const controller = createSessionQuestionCacheController(host);
      const load = () => controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      // Both callers must see the original refusal. The queued read has no caller to catch it.
      const results = await Promise.allSettled([load(), load()]);
      expect(results).toEqual(Array(2).fill({ status: 'rejected', reason: denied }));
      await jest.runOnlyPendingTimersAsync();
      expect(loadQuestions).toHaveBeenCalledTimes(2);
      expect(mockCacheWarning).toHaveBeenCalledWith('Deferred question cache rerun failed', {
        slug: SESSION_SLUG,
        error: denied,
      });
      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(false);

      account = ACCOUNT;
      await load();
      expect(loadQuestions).toHaveBeenLastCalledWith(expect.objectContaining({ account: ACCOUNT }));
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(true);
    });

    it('hydrates fresh Worker/SBT question metadata before the chain-scan no-op without RPC calls', async () => {
      const sessionCfg = createWorkerCanonicalSessionConfig({ hybrid: true });
      const loadQuestions = jest.fn().mockResolvedValue(
        metadataListing([
          {
            id: '0xworkerquestion',
            createdAtMs: 123,
            storageRefId: 'cf_question_fresh',
            storageRef: {
              backend: 'cloudflare',
              id: 'cf_question_fresh',
              resource: 'questions',
            },
            payload: {
              id: '0xworkerquestion',
              prompt: 'Fresh Worker question',
              sessionId: WORKER_SESSION_ID,
              sessionSlug: SESSION_SLUG,
            },
          },
        ]),
      );
      const host = createMockHost({
        sessionCfg,
        chainId: null,
        scanScopeNoop: jest.fn(() => true),
        workerCanonicalMetadataHydrationPort: { loadQuestions },
      });
      const controller = createSessionQuestionCacheController(host);

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(loadQuestions).toHaveBeenCalledWith({
        account: ACCOUNT,
        providerLike: PROVIDER_LIKE,
        sessionSlug: SESSION_SLUG,
        sessionConfig: sessionCfg,
      });
      expect(host.scanScopeNoop).not.toHaveBeenCalled();
      expect(host.getSessionChainId).not.toHaveBeenCalled();
      expect(contractScripts.getRelevantBlockWindowForFilter).not.toHaveBeenCalled();
      expect(contractScripts.getAllQuestionIDsChunkedWithCallback).not.toHaveBeenCalled();
      expect(contractScripts.getQuestionData).not.toHaveBeenCalled();
      expect(host.getStored('questionsCache', SESSION_SLUG)).toEqual(
        expect.objectContaining({
          worker: expect.objectContaining({
            questions: {
              '0xworkerquestion': expect.objectContaining({
                id: '0xworkerquestion',
                prompt: 'Fresh Worker question',
              }),
            },
          }),
        }),
      );
      expect(host.getStateSnapshot()).toMatchObject({ isQuestionCacheReady: true });
    });

    it('starts same-slug Worker B independently, clears empty B, and discards delayed Worker A metadata', async () => {
      const sessionConfigA = createWorkerCanonicalSessionConfig();
      const sessionConfigB = createWorkerCanonicalSessionConfig({
        sessionId: `0x${'6'.repeat(32)}`,
        workerUrl: 'https://alpha-worker-b.example.test',
      });
      // Hydration stamps the account its Worker listing authenticates as.
      const identityA = resolveWorkerCanonicalCacheIdentity({
        sessionConfig: sessionConfigA,
        sessionSlug: SESSION_SLUG,
        reader: ACCOUNT,
      });
      const identityB = resolveWorkerCanonicalCacheIdentity({
        sessionConfig: sessionConfigB,
        sessionSlug: SESSION_SLUG,
        reader: ACCOUNT,
      });
      const delayedA = createDeferred<WorkerCanonicalMetadataListing>();
      const delayedB = createDeferred<WorkerCanonicalMetadataListing>();
      const workerALoaderStarted = createDeferred<void>();
      const workerBLoaderStarted = createDeferred<void>();
      let currentSessionConfig = sessionConfigA;
      const loadQuestions = jest.fn((input: Parameters<WorkerCanonicalMetadataHydrationPort['loadQuestions']>[0]) => {
        const { sessionConfig } = presentFixture(input);
        if (sessionConfig === sessionConfigA) {
          workerALoaderStarted.resolve();
          return delayedA.promise;
        }
        workerBLoaderStarted.resolve();
        return delayedB.promise;
      });
      const host = createMockHost({
        chainId: null,
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: {
              worker: {
                ...createQuestionCacheNetworkNode({
                  questions: {
                    'question-a-cached': {
                      id: 'question-a-cached',
                      prompt: 'Cached Session A question',
                    },
                  },
                }),
                workerCanonicalIdentity: identityA,
              },
            },
          },
        },
        getSessionCfg: jest.fn(() => currentSessionConfig),
        workerCanonicalMetadataHydrationPort: { loadQuestions },
      });
      const controller = createSessionQuestionCacheController(host);

      const runA = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await workerALoaderStarted.promise;
      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);

      currentSessionConfig = sessionConfigB;
      const runB = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await workerBLoaderStarted.promise;

      expect(loadQuestions).toHaveBeenCalledTimes(2);
      expect(presentFixture(host.getStored('questionsCache', SESSION_SLUG)).worker).toMatchObject({
        questions: {},
        workerCanonicalIdentity: identityB,
      });

      delayedB.resolve(metadataListing([]));
      await runB;
      delayedA.resolve(
        metadataListing([
          {
            id: 'question-a-delayed',
            createdAtMs: 789,
            storageRefId: 'cf_question_a_delayed',
            storageRef: {
              backend: 'cloudflare',
              id: 'cf_question_a_delayed',
              resource: 'questions',
            },
            payload: {
              id: 'question-a-delayed',
              prompt: 'Delayed Session A question',
              sessionId: sessionConfigA.sessionId,
              sessionSlug: SESSION_SLUG,
            },
          },
        ]),
      );
      await runA;

      expect(presentFixture(host.getStored('questionsCache', SESSION_SLUG)).worker).toMatchObject({
        questions: {},
        workerCanonicalIdentity: identityB,
      });
      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
    });

    it('short-circuits via scanScopeNoop and marks question cache ready', async () => {
      const host = createMockHost({
        scanScopeNoop: jest.fn((slug, op, onSkipped) => {
          onSkipped();
          return true;
        }),
      });
      const controller = createSessionQuestionCacheController(host);

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(host.getStateSnapshot()).toMatchObject({ isQuestionCacheReady: true });
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
      expect(contractScripts.getRelevantBlockWindowForFilter).not.toHaveBeenCalled();
    });

    it('deduplicates concurrent calls for the same slug', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(deferred.promise);

      const firstPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      const secondPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);
      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);

      deferred.resolve({ fromBlock: 2, toBlock: 1 });
      await Promise.all([firstPromise, secondPromise]);

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
    });

    it('queues pending init when one is already in flight', async () => {
      jest.useFakeTimers();
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(deferred.promise)
        .mockResolvedValueOnce({ fromBlock: 4, toBlock: 3 });

      const firstPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      const secondPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG, {
        background: true,
      });

      deferred.resolve({ fromBlock: 2, toBlock: 1 });
      await Promise.all([firstPromise, secondPromise]);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);

      jest.runOnlyPendingTimers();
      await flushMicrotasks();

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(2);
    });

    it('handles empty block window', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);

      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({
        fromBlock: 8,
        toBlock: 7,
      });

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledWith(
        expect.objectContaining({ slug: SESSION_SLUG, networkChainId: NETWORK_ID }),
      );
      expect(contractScripts.getAllQuestionIDsChunkedWithCallback).not.toHaveBeenCalled();
      expect(host.getStateSnapshot()).toMatchObject({ isQuestionCacheReady: true });
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
    });

    it('initializes cache structure on first run', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      const stored = host.getStored('questionsCache', SESSION_SLUG);

      expect(stored?.[NETWORK_ID]).toEqual(
        expect.objectContaining({
          questionsLatestBlock: 12,
          questions: {},
          questionResponses: {},
          questionResponsesMeta: {},
          pendingQuestionMetadata: {},
          questionResponsesLatestBlock: 9,
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        }),
      );
      expect(stored?.[NETWORK_ID]?.questionsDiscoveryCheckpointBlock).toBeUndefined();
    });

    it('resets empty discovery watermarks when a gated empty recovery forces a rescan', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(
              {},
              {
                questionsLatestBlock: 12,
                questionsDiscoveryCheckpointBlock: 12,
              },
            ),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG, { forceDiscoveryRescan: true });

      expect(contractScripts.fetchUserSubmittedQuestionIDs).toHaveBeenCalledWith('none', 10, 12, SESSION_SLUG);
    });

    it('fetches question IDs via contractScripts.fetchUserSubmittedQuestionIDs', async () => {
      const controller = createSessionQuestionCacheController(createMockHost());

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(contractScripts.fetchUserSubmittedQuestionIDs).toHaveBeenCalledWith('none', 10, 12, SESSION_SLUG);
    });

    it('handles question metadata fetch success', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockResolvedValue({
        creator: '0xCreator',
        prompt: 'Prompt text',
      });

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(contractScripts.getQuestionDataById).toHaveBeenCalledWith(
        'none',
        'q1',
        SESSION_SLUG,
        expect.objectContaining({
          skipDecrypt: true,
          throwOnFailure: true,
          arweaveRetries: 0,
          arweaveGatewayTimeoutMs: 4500,
        }),
      );
      expect(host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.questions?.q1).toMatchObject({
        id: 'q1',
        creator: '0xCreator',
        prompt: 'Prompt text',
      });
    });

    it('does not load demo question fixtures for non-demo sessions', async () => {
      const host = createMockHost({
        activeSlug: SESSION_SLUG,
        sessionCfg: { networkChainId: NETWORK_ID, blockLimits: { start: 44967477, end: null } },
      });
      const controller = createSessionQuestionCacheController(host);
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({ fromBlock: 44967477, toBlock: 44967476 });

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalled();
      expect(getTemporaryDemoSessionQuestionFixtures).not.toHaveBeenCalled();
      controller.destroy();
    });

    it('treats every configured session with demo question fixtures as a demo slug', () => {
      const { getTemporaryDemoSessionQuestionFixtures: buildDemoFixtures } = jest.requireActual<
        typeof import('../session/demoSessionQuestionFixtures.js')
      >('../session/demoSessionQuestionFixtures.js');
      const demoSessions = jest.requireActual<typeof import('../../variables/demo/demo_sessions.json')>(
        '../../variables/demo/demo_sessions.json',
      );
      const fixtureSlugs = Object.values(demoSessions)
        .filter((config) => buildDemoFixtures(config.slug, config).length > 0)
        .map((config) => config.slug);

      expect(fixtureSlugs).toEqual(expect.arrayContaining(['demo-1', 'demo-2']));
      fixtureSlugs.forEach((slug) => expect(mayHaveTemporaryDemoQuestionFixtures(slug)).toBe(true));
      expect(mayHaveTemporaryDemoQuestionFixtures('rxc-ra-test')).toBe(false);
      expect(mayHaveTemporaryDemoQuestionFixtures('')).toBe(false);
    });

    it('publishes temporary demo fixtures before block window resolution settles', async () => {
      const windowDeferred = createDeferred<BlockWindow>();
      const host = createMockHost({
        activeSlug: 'demo-1',
        sessionCfg: {
          networkChainId: NETWORK_ID,
          blockLimits: { start: 44967477, end: null },
          demoCompatibilitySeed: { temporary: true },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      getTemporaryDemoSessionQuestionFixtures.mockReturnValue([
        {
          id: '0xABCDEF',
          type: 'binary',
          prompt: 'Fixture prompt',
          sessionSlug: 'demo-1',
          temporaryDemoSeed: true,
        },
      ]);
      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(windowDeferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup('demo-1');
      await flushMicrotasks(6);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: 'demo-1',
          blockLimits: { start: 44967477, end: null },
        }),
      );
      expect(host.getStored('questionsCache', 'demo-1')?.[NETWORK_ID]?.questions?.['0xabcdef']).toMatchObject({
        id: '0xabcdef',
        prompt: 'Fixture prompt',
        sessionSlug: 'demo-1',
        temporaryDemoSeed: true,
      });
      expect(host.getStateSnapshot()).toMatchObject({
        isQuestionCacheReady: true,
        questionResponsesNonce: 1,
      });

      windowDeferred.resolve({
        fromBlock: 44967477,
        toBlock: 44967476,
      });
      await initPromise;
      controller.destroy();
    });

    it('does not replace concurrently hydrated metadata with a temporary demo fixture', async () => {
      const windowDeferred = createDeferred<BlockWindow>();
      const host = createMockHost({
        activeSlug: 'demo-1',
        sessionCfg: {
          networkChainId: NETWORK_ID,
          blockLimits: { start: 44967477, end: null },
          demoCompatibilitySeed: { temporary: true },
        },
      });
      const baseAtomicUpdate = host.updateQuestionsCacheAtomic;
      host.updateQuestionsCacheAtomic = jest.fn((slug, updater) =>
        baseAtomicUpdate(slug, (current) => {
          const fresh = current || createQuestionsCacheEnvelope();
          fresh[NETWORK_ID].questions['0xabcdef'] = createPlainQuestion('0xabcdef', {
            prompt: 'Hydrated chain metadata',
            temporaryDemoSeed: false,
          });
          return updater(fresh);
        }),
      );
      const controller = createSessionQuestionCacheController(host);
      getTemporaryDemoSessionQuestionFixtures.mockReturnValue([
        {
          id: '0xABCDEF',
          type: 'binary',
          prompt: 'Temporary fixture prompt',
          sessionSlug: 'demo-1',
          temporaryDemoSeed: true,
        },
      ]);
      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(windowDeferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup('demo-1');
      await flushMicrotasks(6);

      expect(presentFixture(host.getStored('questionsCache', 'demo-1'))[NETWORK_ID].questions['0xabcdef']).toEqual(
        expect.objectContaining({ prompt: 'Hydrated chain metadata', temporaryDemoSeed: false }),
      );

      windowDeferred.resolve({ fromBlock: 44967477, toBlock: 44967476 });
      await initPromise;
      controller.destroy();
    });

    it('refreshes cached temporary demo metadata when fixture tags change', async () => {
      const windowDeferred = createDeferred<BlockWindow>();
      const staleQuestion = {
        id: '0xabcdef',
        type: 'binary',
        prompt: 'Fixture prompt',
        tags: ['demo-fixture', 'context-corpus', 'binary'],
        sessionSlug: 'demo-1',
        temporaryDemoSeed: true,
      };
      const host = createMockHost({
        activeSlug: 'demo-1',
        sessionCfg: {
          networkChainId: NETWORK_ID,
          blockLimits: { start: 44967477, end: null },
          demoCompatibilitySeed: { temporary: true },
        },
        initialStorage: {
          questionsCache: {
            'demo-1': createQuestionsCacheEnvelope({ '0xabcdef': staleQuestion }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      getTemporaryDemoSessionQuestionFixtures.mockReturnValue([
        {
          ...staleQuestion,
          tags: ['binary', 'AI SAFETY', 'arxiv'],
        },
      ]);
      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(windowDeferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup('demo-1');
      await flushMicrotasks(6);

      expect(host.getStored('questionsCache', 'demo-1')?.[NETWORK_ID]?.questions?.['0xabcdef']?.tags).toEqual([
        'binary',
        'AI SAFETY',
        'arxiv',
      ]);

      windowDeferred.resolve({ fromBlock: 44967477, toBlock: 44967476 });
      await initPromise;
      controller.destroy();
    });

    it('publishes temporary demo fixtures before chain discovery settles', async () => {
      const discoveryDeferred = createDeferred<unknown[]>();
      const host = createMockHost({
        activeSlug: 'demo-1',
        sessionCfg: {
          networkChainId: NETWORK_ID,
          blockLimits: { start: 44967477, end: null },
          demoCompatibilitySeed: { temporary: true },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      getTemporaryDemoSessionQuestionFixtures.mockReturnValue([
        {
          id: '0xABCDEF',
          type: 'binary',
          prompt: 'Fixture prompt',
          sessionSlug: 'demo-1',
          temporaryDemoSeed: true,
        },
      ]);
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({
        fromBlock: 44967477,
        toBlock: 44967477,
      });
      resolveValidatedSessionScanWindow.mockReturnValueOnce({
        ok: true,
        fromBlock: 44967477,
        toBlock: 44967477,
        requestedToBlock: 44967477,
        requestedRangeBlocks: 1,
        maxBlockRange: DEFAULT_SESSION_SCAN_MAX_BLOCK_RANGE,
        wasCapped: false,
      });
      contractScripts.getAllQuestionIDsChunkedWithCallback.mockReturnValueOnce(discoveryDeferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup('demo-1');
      await flushMicrotasks(10);

      expect(getTemporaryDemoSessionQuestionFixtures).toHaveBeenCalledWith(
        'demo-1',
        expect.objectContaining({
          demoCompatibilitySeed: { temporary: true },
        }),
      );
      expect(host.getStored('questionsCache', 'demo-1')?.[NETWORK_ID]?.questions?.['0xabcdef']).toMatchObject({
        id: '0xabcdef',
        prompt: 'Fixture prompt',
        sessionSlug: 'demo-1',
        temporaryDemoSeed: true,
      });
      expect(
        host.getStored('questionsCache', 'demo-1')?.[NETWORK_ID]?.pendingQuestionMetadata?.['0xabcdef'],
      ).toBeUndefined();
      expect(host.getStateSnapshot()).toMatchObject({
        isQuestionCacheReady: true,
        questionResponsesNonce: 1,
      });

      discoveryDeferred.resolve([]);
      await initPromise;
      controller.destroy();
    });

    it('persists discovered question IDs as pending before slow metadata hydration completes', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const metadataDeferred = createDeferred<QuestionMetadata>();

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadataDeferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      await flushMicrotasks(10);

      const pendingDuringHydration = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]
        ?.pendingQuestionMetadata?.q1;

      expect(pendingDuringHydration).toMatchObject({
        attempts: 0,
        nextRetryAtMs: 0,
        state: 'discovered',
        lastStatus: null,
      });
      expect(host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.questionsLatestBlock).toBe(12);

      metadataDeferred.resolve({
        creator: '0xCreator',
        prompt: 'Late prompt',
      });
      await initPromise;

      const stored = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];
      expect(stored?.pendingQuestionMetadata?.q1).toBeUndefined();
      expect(stored?.questions?.q1).toMatchObject({
        id: 'q1',
        creator: '0xCreator',
        prompt: 'Late prompt',
      });
    });

    it('publishes the first hydrated question before the rest of the metadata batch settles', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);
      const firstMetadata = createDeferred<QuestionMetadata>();
      const secondMetadata = createDeferred<QuestionMetadata>();

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([
        { questionId: 'Q1', creationBlock: 11 },
        { questionId: 'Q2', creationBlock: 12 },
      ]);
      contractScripts.getQuestionDataById.mockImplementation((_mode, qId) => {
        if (qId === 'q1') return firstMetadata.promise;
        if (qId === 'q2') return secondMetadata.promise;
        return Promise.resolve(null);
      });

      let initSettled = false;
      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      initPromise.finally(() => {
        initSettled = true;
      });

      await flushMicrotasks(10);

      firstMetadata.resolve({
        creator: '0xCreatorA',
        prompt: 'First prompt',
      });
      await flushMicrotasks(12);

      const storedDuringBatch = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];
      expect(storedDuringBatch?.questions?.q1).toMatchObject({
        id: 'q1',
        creator: '0xCreatorA',
        prompt: 'First prompt',
      });
      expect(storedDuringBatch?.questions?.q2).toBeUndefined();
      expect(storedDuringBatch?.pendingQuestionMetadata?.q1).toBeUndefined();
      expect(storedDuringBatch?.pendingQuestionMetadata?.q2).toMatchObject({
        state: 'discovered',
      });
      expect(host.getStateSnapshot()).toMatchObject({
        isQuestionCacheReady: true,
        questionResponsesNonce: 1,
      });
      expect(initSettled).toBe(false);

      secondMetadata.resolve({
        creator: '0xCreatorB',
        prompt: 'Second prompt',
      });
      await initPromise;

      const storedAfterBatch = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];
      expect(storedAfterBatch?.questions?.q2).toMatchObject({
        id: 'q2',
        creator: '0xCreatorB',
        prompt: 'Second prompt',
      });

      controller.destroy();
    });

    it('handles question metadata fetch failure by marking the question pending', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const host = createMockHost({ activeSlug: SESSION_SLUG });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockRejectedValue(new Error('metadata missing'));

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      const pendingEntry = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.pendingQuestionMetadata?.q1;

      expect(pendingEntry).toMatchObject({
        attempts: 1,
        state: 'transient',
        lastStatus: 503,
        message: 'retry later',
      });
      expect(presentFixture(pendingEntry).nextRetryAtMs).toBe(2000);
      expect(host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.questions?.q1).toMatchObject({
        id: 'q1',
        prompt: '[encrypted]',
        sessionName: SESSION_SLUG,
        __ceQuestionMetadataPending: true,
      });
      expect(host.getStateSnapshot()).toMatchObject({
        isQuestionCacheReady: false,
      });

      controller.destroy();
    });

    it('keeps the higher persisted question responses watermark during a stale whole-cache write', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(
              {},
              {
                questionResponsesLatestBlock: 11,
              },
            ),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);
      const metadataDeferred = createDeferred<QuestionMetadata>();

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadataDeferred.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      await flushMicrotasks();

      host.setStored(
        'questionsCache',
        SESSION_SLUG,
        createQuestionsCacheEnvelope(
          {},
          {
            questionResponsesLatestBlock: 17,
          },
        ),
      );

      metadataDeferred.resolve({
        creator: '0xConcurrent',
        prompt: 'Recovered after concurrent write',
      });
      await initPromise;

      const stored = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];

      expect(stored?.questionResponsesLatestBlock).toBe(17);
      expect(stored?.questions?.q1).toMatchObject({
        id: 'q1',
        creator: '0xConcurrent',
        prompt: 'Recovered after concurrent write',
      });
    });

    it('atomically preserves a concurrent hydrated question at the terminal write boundary', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);
      const metadata = createDeferred<QuestionMetadata>();

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadata.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await flushMicrotasks();
      host.setStored(
        'questionsCache',
        SESSION_SLUG,
        createQuestionsCacheEnvelope({
          concurrent: createPlainQuestion('concurrent', { prompt: 'Concurrent event question' }),
        }),
      );
      metadata.resolve({ creator: '0xCreator', prompt: 'Hydrated question' });
      await initPromise;

      const stored = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];
      expect(stored?.questions?.concurrent).toEqual(expect.objectContaining({ prompt: 'Concurrent event question' }));
      expect(stored?.questions?.q1).toEqual(expect.objectContaining({ prompt: 'Hydrated question' }));
      expect(host.updateQuestionsCacheAtomic).toHaveBeenCalled();
    });

    it('does not restore stale metadata for a hydrated question the active scan did not produce', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              existing: createPlainQuestion('existing', {
                prompt: 'Metadata before the scan',
                sessionSlugExplicit: true,
              }),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);
      const metadata = createDeferred<QuestionMetadata>();

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadata.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await flushMicrotasks();
      host.setStored(
        'questionsCache',
        SESSION_SLUG,
        createQuestionsCacheEnvelope({
          existing: createPlainQuestion('existing', {
            prompt: 'Concurrently refreshed metadata',
            sessionSlugExplicit: true,
          }),
        }),
      );
      metadata.resolve({ creator: '0xCreator', prompt: 'Hydrated question' });
      await initPromise;

      const stored = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];
      expect(stored?.questions?.existing).toEqual(
        expect.objectContaining({ prompt: 'Concurrently refreshed metadata' }),
      );
      expect(stored?.questions?.q1).toEqual(expect.objectContaining({ prompt: 'Hydrated question' }));
    });

    it('preserves a concurrently added network branch at the terminal write boundary', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);
      const metadata = createDeferred<QuestionMetadata>();
      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadata.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await flushMicrotasks();
      const concurrent = presentFixture(host.getStored('questionsCache', SESSION_SLUG));
      concurrent['84532'] = createQuestionCacheNetworkNode({
        questions: { other: createPlainQuestion('other', { prompt: 'Other network question' }) },
      });
      host.setStored('questionsCache', SESSION_SLUG, concurrent);
      metadata.resolve({ creator: '0xCreator', prompt: 'Hydrated question' });
      await initPromise;

      expect(presentFixture(host.getStored('questionsCache', SESSION_SLUG))['84532'].questions.other).toEqual(
        expect.objectContaining({ prompt: 'Other network question' }),
      );
    });

    it('preserves concurrent question hydration metadata at the terminal write boundary', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);
      const metadata = createDeferred<QuestionMetadata>();
      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadata.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await flushMicrotasks();
      const concurrent = presentFixture(host.getStored('questionsCache', SESSION_SLUG));
      concurrent[NETWORK_ID].questionHydrationMeta = { concurrent: { status: 'ready' } };
      host.setStored('questionsCache', SESSION_SLUG, concurrent);
      metadata.resolve({ creator: '0xCreator', prompt: 'Hydrated question' });
      await initPromise;

      expect(presentFixture(host.getStored('questionsCache', SESSION_SLUG))[NETWORK_ID].questionHydrationMeta).toEqual({
        concurrent: { status: 'ready' },
      });
    });

    it('does not overwrite unrelated concurrent user-cache fields while adding a created question', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);
      const metadata = createDeferred<QuestionMetadata>();
      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockReturnValue(metadata.promise);

      const initPromise = controller.initializeQuestionCacheForGroup(SESSION_SLUG);
      await flushMicrotasks();
      host.setStored('userCache', SESSION_SLUG, {
        '0xcreator': {
          [NETWORK_ID]: {
            lastBlockScanned: 15,
            lastScanTimestamp: 15,
            data: {
              sbts: [{ address: '0xsbt' }],
              createdSurveys: [{ id: 'survey-kept' }],
              createdQuestions: [],
              surveyResponses: [],
              questionResponses: [],
            },
          },
        },
      });
      metadata.resolve({ creator: '0xCreator', prompt: 'Hydrated question' });
      await initPromise;

      const userData = presentFixture(host.getStored('userCache', SESSION_SLUG))['0xcreator'][NETWORK_ID].data;
      expect(userData.sbts).toEqual([{ address: '0xsbt' }]);
      expect(userData.createdSurveys).toEqual([{ id: 'survey-kept' }]);
      expect(userData.createdQuestions).toEqual([expect.objectContaining({ id: 'q1' })]);
    });

    it('does not publish question readiness when atomic persistence fails', async () => {
      const host = createMockHost({
        updateQuestionsCacheAtomic: jest.fn(async () => false),
      });
      const controller = createSessionQuestionCacheController(host);

      await expect(controller.initializeQuestionCacheForGroup(SESSION_SLUG)).rejects.toThrow(
        'Failed to persist questions cache',
      );
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(false);
      expect(host.getStateSnapshot().questionResponsesNonce).toBe(0);
    });

    it('persists incremental questionsDiscoveryCheckpointBlock frontiers before the final discovery write', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const host = createMockHost();
      const checkpointSnapshots: { slug: string; value: NativeQuestionsCache }[] = [];
      const baseAtomicUpdate = host.updateQuestionsCacheAtomic;
      host.updateQuestionsCacheAtomic = jest.fn((slug, updater) => {
        return baseAtomicUpdate(slug, async (current) => {
          const value = await updater(current);
          checkpointSnapshots.push({ slug, value: deepClone(value) });
          return value;
        });
      });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.getAllQuestionIDsChunkedWithCallback.mockImplementation(
        async (mode, fromBlock, toBlock, progressCb) => {
          nowRef.value = 2000;
          progressCb({
            totalRangeBlocks: 3,
            doneSoFarBlocks: 1,
            chunkFrom: fromBlock,
            chunkTo: fromBlock,
            chunkEventCount: 0,
          });
          nowRef.value = 3301;
          progressCb({
            totalRangeBlocks: 3,
            doneSoFarBlocks: 2,
            chunkFrom: fromBlock + 1,
            chunkTo: fromBlock + 1,
            chunkEventCount: 0,
          });
          nowRef.value = 4602;
          progressCb({
            totalRangeBlocks: 3,
            doneSoFarBlocks: 3,
            chunkFrom: toBlock,
            chunkTo: toBlock,
            chunkEventCount: 0,
          });
          return [];
        },
      );

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      const checkpointWrites = checkpointSnapshots
        .filter(({ slug }) => slug === SESSION_SLUG)
        .map(({ value }) => Number(value?.[NETWORK_ID]?.questionsDiscoveryCheckpointBlock))
        .filter(Number.isFinite);

      expect(checkpointWrites).toEqual(expect.arrayContaining([10, 11, 12]));
      expect(checkpointWrites.indexOf(10)).toBeLessThan(checkpointWrites.indexOf(11));
      expect(checkpointWrites.indexOf(11)).toBeLessThan(checkpointWrites.indexOf(12));
      expect(
        host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.questionsDiscoveryCheckpointBlock,
      ).toBeUndefined();
    });

    it('retries pending metadata once nextRetryAtMs has passed during a skipDiscoveryScan rerun', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const host = createMockHost({ activeSlug: SESSION_SLUG });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockRejectedValueOnce(new Error('metadata missing')).mockResolvedValueOnce({
        creator: '0xRecovered',
        prompt: 'Recovered prompt',
      });

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      const firstPending = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.pendingQuestionMetadata?.q1;

      expect(firstPending).toMatchObject({
        attempts: 1,
        nextRetryAtMs: 2000,
      });
      expect(host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.questions?.q1).toMatchObject({
        id: 'q1',
        prompt: '[encrypted]',
        __ceQuestionMetadataPending: true,
      });

      nowRef.value = presentFixture(presentFixture(firstPending).nextRetryAtMs) + 1;
      await controller.initializeQuestionCacheForGroup(SESSION_SLUG, {
        skipDiscoveryScan: true,
      });

      const stored = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID];

      expect(contractScripts.fetchUserSubmittedQuestionIDs).toHaveBeenCalledTimes(1);
      expect(contractScripts.getQuestionDataById).toHaveBeenCalledTimes(2);
      expect(stored?.questions?.q1).toMatchObject({
        id: 'q1',
        creator: '0xRecovered',
        prompt: 'Recovered prompt',
      });
      expect(stored?.questions?.q1?.__ceQuestionMetadataPending).toBeUndefined();
      expect(stored?.pendingQuestionMetadata?.q1).toBeUndefined();

      controller.destroy();
    });

    it('does not swallow a pending-metadata atomic persistence failure', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(
              {},
              {
                questionsLatestBlock: 12,
                questionsDiscoveryCheckpointBlock: 12,
                pendingQuestionMetadata: {
                  q1: { attempts: 1, nextRetryAtMs: 0, state: 'transient' },
                },
              },
            ),
          },
        },
      });
      const baseAtomicUpdate = host.updateQuestionsCacheAtomic;
      host.updateQuestionsCacheAtomic = jest
        .fn()
        .mockResolvedValueOnce(false)
        .mockImplementation((...args: Parameters<SessionQuestionCacheHost['updateQuestionsCacheAtomic']>) =>
          baseAtomicUpdate(...args),
        );
      const controller = createSessionQuestionCacheController(host);
      contractScripts.getQuestionDataById.mockResolvedValue({ creator: '0xRecovered', prompt: 'Recovered prompt' });

      await expect(controller.initializeQuestionCacheForGroup(SESSION_SLUG)).rejects.toThrow(
        'Failed to persist questions cache',
      );
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(false);
    });

    it('does not swallow a cross-slug pending-metadata persistence rejection', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(
              {},
              {
                questionsLatestBlock: 12,
                questionsDiscoveryCheckpointBlock: 12,
                pendingQuestionMetadata: {
                  q1: { attempts: 1, nextRetryAtMs: 0, state: 'transient' },
                },
              },
            ),
          },
        },
        buildMetadataSessionCacheEnvelope: jest.fn((questionData) => ({
          metadata: questionData,
          targetSlug: 'other',
        })),
        writeQuestionMetadataToCache: jest.fn().mockRejectedValue(new Error('indexeddb unavailable')),
      });
      const controller = createSessionQuestionCacheController(host);
      contractScripts.getQuestionDataById.mockResolvedValue({ creator: '0xRecovered', prompt: 'Recovered prompt' });

      await expect(controller.initializeQuestionCacheForGroup(SESSION_SLUG)).rejects.toThrow(
        'Failed to persist questions cache for other',
      );
      expect(host.getStateSnapshot().isQuestionCacheReady).toBe(false);
    });

    it('locks terminal pending metadata entries when retry policy stops further attempts', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const host = createMockHost({ activeSlug: SESSION_SLUG });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.fetchUserSubmittedQuestionIDs.mockResolvedValue([{ questionId: 'Q1', creationBlock: 11 }]);
      contractScripts.getQuestionDataById.mockRejectedValue(new Error('gone'));
      shouldStopPendingMetadataRetry.mockReturnValue({
        stop: true,
        terminal: true,
        reachedMaxAttempts: false,
      });
      normalizeArweaveFailureMeta.mockReturnValue({
        state: 'terminal_not_found',
        status: 404,
        message: 'permanent miss',
        nextRetryAtMs: 9000,
      });

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      const pendingEntry = host.getStored('questionsCache', SESSION_SLUG)?.[NETWORK_ID]?.pendingQuestionMetadata?.q1;

      expect(pendingEntry).toBeDefined();
      expect(pendingEntry).toMatchObject({
        attempts: 1,
        nextRetryAtMs: 9000,
        state: 'terminal_not_found',
        lastStatus: 404,
        message: 'permanent miss',
      });

      controller.destroy();
    });

    it('sets questionCacheInitializationError on failure', async () => {
      const host = createMockHost();
      const controller = createSessionQuestionCacheController(host);

      contractScripts.getAllQuestionIDsChunkedWithCallback.mockRejectedValue(new Error('rpc down'));

      await controller.initializeQuestionCacheForGroup(SESSION_SLUG);

      expect(host.getStateSnapshot()).toMatchObject({
        questionCacheInitializationError: true,
      });
      expect(host.updateQuestionsCacheAtomic).toHaveBeenCalled();
    });
  });

  describe('refreshEncryptedQuestionPayloadsForGroup', () => {
    it('skips when no masked payloads exist', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createPlainQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      expect(buildQuestionDecryptContextForSession).not.toHaveBeenCalled();
      expect(contractScripts.decryptQuestionPayloadInPlace).not.toHaveBeenCalled();
      expect(host.dgWrite).not.toHaveBeenCalled();
    });

    it('respects decrypt backoff timing', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.decryptQuestionPayloadInPlace.mockRejectedValue(new Error('decrypt failed'));

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      nowRef.value = 5001;
      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      expect(contractScripts.decryptQuestionPayloadInPlace).toHaveBeenCalledTimes(1);
    });

    it('calls buildQuestionDecryptContextForSession with the expected params', async () => {
      const host = createMockHost({
        network: { id: 777 },
        initialState: { litHooks: globalLitHooks },
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.decryptQuestionPayloadInPlace.mockImplementation(async (question) => {
        question.masked = false;
        question.prompt = 'Open';
        question.promptDecrypted = true;
      });

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      expect(buildQuestionDecryptContextForSession).toHaveBeenCalledWith(
        expect.objectContaining({
          cfg: { networkChainId: NETWORK_ID, blockLimits: null },
          account: ACCOUNT,
          providerLike: PROVIDER_LIKE,
          litHooks: globalLitHooks,
          fallbackChainId: 777,
        }),
      );
    });

    it('skips entries that have not improved', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      hasMaskedQuestionPayloadImproved.mockReturnValue(false);

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      expect(pickBetterQuestionPayload).not.toHaveBeenCalled();
      expect(host.dgWrite).not.toHaveBeenCalled();
      expect(host.queueLocalRevisionUpdate).not.toHaveBeenCalled();
    });

    it('writes improved masked payloads for their reader and queues a local revision update', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      hasMaskedQuestionPayloadImproved.mockReturnValue(true);
      contractScripts.decryptQuestionPayloadInPlace.mockImplementation(async (question) => {
        question.masked = false;
        question.prompt = 'Decrypted prompt';
        question.promptDecrypted = true;
      });

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      expect(pickBetterQuestionPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'q1',
          masked: true,
          prompt: '[encrypted]',
        }),
        expect.objectContaining({
          id: 'q1',
          masked: false,
          prompt: 'Decrypted prompt',
          promptDecrypted: true,
        }),
      );
      expect(host.getStored('questionsCache', SESSION_SLUG)).toEqual(
        expect.objectContaining({
          [NETWORK_ID]: expect.objectContaining({
            questions: expect.objectContaining({
              q1: expect.objectContaining({
                id: 'q1',
                masked: false,
                prompt: 'Decrypted prompt',
                promptDecrypted: true,
                decryptedFor: ACCOUNT.toLowerCase(),
              }),
            }),
          }),
        }),
      );
      expect(host.queueLocalRevisionUpdate).toHaveBeenCalledWith({
        needsQuestionResponsesNonce: true,
      });
    });

    it('keeps text decrypted before an account change out of the cache', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      hasMaskedQuestionPayloadImproved.mockReturnValue(true);
      contractScripts.decryptQuestionPayloadInPlace.mockImplementation(async (question) => {
        question.masked = false;
        question.prompt = 'Previous reader prompt';
        question.promptDecrypted = true;
        // AppShell clears the decrypt caches on every account change and sign-out.
        clearDecryptCaches();
      });

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      expect(contractScripts.decryptQuestionPayloadInPlace).toHaveBeenCalled();
      expect(JSON.stringify(host.getStored('questionsCache', SESSION_SLUG))).not.toContain('Previous reader prompt');
    });

    it('preserves backoff entries created across multiple refresh batches', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const questions: QuestionNode['questions'] = {};
      for (let index = 1; index <= 5; index += 1) {
        questions[`q${index}`] = createMaskedQuestion(`q${index}`);
      }
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(questions),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.decryptQuestionPayloadInPlace.mockRejectedValue(new Error('decrypt failed'));

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      contractScripts.decryptQuestionPayloadInPlace.mockClear();
      nowRef.value = 2000;
      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      expect(contractScripts.decryptQuestionPayloadInPlace).not.toHaveBeenCalled();
    });
  });

  describe('hasMaskedQuestionPayloadInCache', () => {
    it('returns false when no masked payloads exist', () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createPlainQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      expect(controller.hasMaskedQuestionPayloadInCache(SESSION_SLUG)).toBe(false);
    });

    it('returns true when masked payloads are in the cache', () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      expect(controller.hasMaskedQuestionPayloadInCache(SESSION_SLUG)).toBe(true);
    });
  });

  describe('pruneMaskedQuestionDecryptBackoff', () => {
    const seedStaggeredBackoffEntries = async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope({
              q1: createMaskedQuestion('q1'),
            }),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.decryptQuestionPayloadInPlace.mockRejectedValue(new Error('decrypt failed'));

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      host.setStored(
        'questionsCache',
        SESSION_SLUG,
        createQuestionsCacheEnvelope({
          q1: createMaskedQuestion('q1'),
          q2: createMaskedQuestion('q2'),
        }),
      );

      nowRef.value = 10000;
      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      controller.pruneMaskedQuestionDecryptBackoff(32001);
      nowRef.value = 32001;
      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      return contractScripts.decryptQuestionPayloadInPlace.mock.calls.map(([question]) => question.id);
    };

    it('removes expired backoff entries', async () => {
      const callIds = await seedStaggeredBackoffEntries();

      expect(callIds).toEqual(['q1', 'q2', 'q1']);
    });

    it('preserves non-expired backoff entries', async () => {
      const callIds = await seedStaggeredBackoffEntries();

      expect(callIds.filter((id) => id === 'q2')).toEqual(['q2']);
    });

    it('evicts the oldest backoff entries once the memo exceeds MASKED_Q_DECRYPT_BACKOFF_MAX', async () => {
      const nowRef = { value: 1000 };
      jest.spyOn(Date, 'now').mockImplementation(() => nowRef.value);
      const questions: QuestionNode['questions'] = {};
      for (let index = 1; index <= 15; index += 1) {
        questions[`q${index}`] = createMaskedQuestion(`q${index}`);
      }

      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionsCacheEnvelope(questions),
          },
        },
      });
      const controller = createSessionQuestionCacheController(host);

      contractScripts.decryptQuestionPayloadInPlace.mockRejectedValue(new Error('decrypt failed'));

      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG, { force: true });

      controller.pruneMaskedQuestionDecryptBackoff(nowRef.value);
      contractScripts.decryptQuestionPayloadInPlace.mockClear();

      nowRef.value = 6000;
      await controller.refreshEncryptedQuestionPayloadsForGroup(SESSION_SLUG);

      expect(contractScripts.decryptQuestionPayloadInPlace.mock.calls.map(([question]) => question.id)).toEqual([
        'q1',
        'q2',
        'q3',
      ]);
    });
  });

  describe('buildQuestionDecryptContext', () => {
    it('delegates to buildQuestionDecryptContextForSession with correct params', () => {
      const litHooks = { getKey: jest.fn(() => 'local-lit-key') };
      const host = createMockHost({
        initialState: { litHooks },
        sessionCfg: { networkChainId: '84532', blockLimits: null },
        network: { chainId: 777 },
      });
      const controller = createSessionQuestionCacheController(host);

      const result = controller.buildQuestionDecryptContext(SESSION_SLUG);

      expect(getGlobalLitHooks).not.toHaveBeenCalled();
      expect(buildQuestionDecryptContextForSession).toHaveBeenCalledWith({
        cfg: { networkChainId: '84532', blockLimits: null },
        account: ACCOUNT,
        providerLike: PROVIDER_LIKE,
        litHooks,
        fallbackChainId: 777,
      });
      expect(result).toMatchObject({
        account: ACCOUNT,
        providerLike: PROVIDER_LIKE,
        chainId: 84532,
        litHooks,
      });
    });
  });
});
