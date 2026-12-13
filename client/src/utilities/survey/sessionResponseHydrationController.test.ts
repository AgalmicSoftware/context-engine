import { readCacheFixture, cacheFixtureObject } from './survey.testUtils';
import type { WorkerCanonicalResponseRow } from './workerResponseHydration';
import type { SessionResponseHydrationHost } from './sessionResponseHydrationController';
import { fixtureRecord, presentFixture, deferred } from '../web3/web3.testUtils';
type CacheEnvelope = Record<string, unknown>;
type BlockWindow = { fromBlock: number; toBlock: number };
type GatewayFixture = {
  getSessionConfigBySlug: (slug: string) => CacheEnvelope | null;
  getDemoSessionConfigBySlug: (slug: string, opts?: { allowDemoFallback?: boolean }) => CacheEnvelope | null;
  getRelevantBlockWindowForFilter: (sessionRef: unknown) => Promise<BlockWindow>;
  getQuestionResponsesChunkedWithCallback: (
    provider: string,
    fromBlock: number,
    toBlock: number,
    onProgress: (info: CacheEnvelope) => void,
    onData: (rows: CacheEnvelope, chunkToBlock?: number) => void,
    slug: string,
    opts?: CacheEnvelope,
  ) => Promise<unknown>;
  getResponse: (provider: string, responder: string, questionId: string, slug: string) => Promise<unknown>;
};
type CacheBranchMocks = {
  ensureQuestionArweaveCacheBranches: jest.MockedFunction<(node: unknown) => void>;
  mergeQuestionArweaveCacheBranches: jest.MockedFunction<(target: unknown, source: unknown) => void>;
};

type FixtureStorage = Record<string, Record<string, CacheEnvelope | null>>;
type State = Record<string, unknown> & {
  questionResponsesNonce: number;
  isQuestionCacheReady: boolean;
  isResponsesCacheReady: boolean;
};
type WriteAttempt = {
  key: string;
  slug: string;
  value: CacheEnvelope | null;
  writeAttemptCount: number;
  storage?: FixtureStorage;
  shouldPersist?: boolean;
};
type HostOverrides = Partial<
  Pick<
    SessionResponseHydrationHost,
    | 'getSessionCfg'
    | 'getAccount'
    | 'getActiveSessionSlug'
    | 'getSessionChainId'
    | 'getProviderLike'
    | 'getProvider'
    | 'setState'
    | 'scanScopeNoop'
    | 'updateQuestionsCacheAtomic'
    | 'updateUserCacheAtomic'
    | 'setReadinessStateIfChanged'
    | 'checkAllCachesReady'
    | 'mergeLegacyNumericNetworkKey'
    | 'queueLocalRevisionUpdate'
    | 'loadWorkerResponses'
  >
> & {
  initialState?: Partial<State>;
  initialStorage?: FixtureStorage;
  mounted?: boolean;
  activeSlug?: string;
  chainId?: string | number | null;
  account?: string | null;
  providerLike?: unknown;
  shouldPersistWrite?: (attempt: WriteAttempt) => boolean;
  onWriteAttempt?: (attempt: WriteAttempt) => void;
};
export {};

jest.mock('utilities/logging.js', () => ({
  __esModule: true,
  createLogger: () => ({
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('ethers', () => ({
  __esModule: true,
  ethers: {
    utils: {
      isHexString: jest.fn((value, size) => size === 32 && /^0x[0-9a-fA-F]{64}$/.test(String(value || ''))),
      id: jest.fn((value) => {
        const suffix = String(value || '')
          .slice(0, 2)
          .padEnd(2, '0')
          .toLowerCase();
        return `0x${'0'.repeat(62)}${suffix}`;
      }),
    },
  },
}));

jest.mock('../web3/chainGateway.js', () => ({
  __esModule: true,
  default: {
    getSessionConfigBySlug: jest.fn(),
    getDemoSessionConfigBySlug: jest.fn(),
    getRelevantBlockWindowForFilter: jest.fn(),
    getQuestionResponsesChunkedWithCallback: jest.fn(),
    getResponse: jest.fn(),
  },
}));

jest.mock('../session/sessionSlug.js', () => ({
  __esModule: true,
  canonicalizeSessionSlug: jest.fn((s) => String(s || '')),
}));

jest.mock('../crypto/cryptography.js', () => ({
  __esModule: true,
  cryptoUtils: {
    hashIdentifier: jest.fn(),
  },
}));

jest.mock('../arweave/arweaveRetryHelpers.js', () => ({
  __esModule: true,
  ensureQuestionArweaveCacheBranches: jest.fn(),
  mergeQuestionArweaveCacheBranches: jest.fn(),
}));

jest.mock('./questionResponsesWatermark.js', () => ({
  __esModule: true,
  resolvePersistedQuestionResponsesWatermark: jest.fn(),
}));

jest.mock('../session/mainSiteProgressHelpers.js', () => ({
  __esModule: true,
  shouldFlushCoalescedRun: jest.fn(),
}));

const {
  createSessionResponseHydrationController,
}: typeof import('./sessionResponseHydrationController.js') = require('./sessionResponseHydrationController.js');
const {
  ethers,
}: {
  ethers: { utils: jest.Mocked<Pick<typeof import('ethers').ethers.utils, 'id' | 'isHexString'>> };
} = require('ethers');
const contractScriptsModule: { default: jest.Mocked<GatewayFixture> } = require('../web3/chainGateway.js');
const contractScripts = contractScriptsModule.default;
const {
  canonicalizeSessionSlug: normalizeSessionSlug,
}: jest.Mocked<typeof import('../session/sessionSlug.js')> = require('../session/sessionSlug.js');
const {
  cryptoUtils,
}: {
  cryptoUtils: jest.Mocked<typeof import('../crypto/cryptography.js').cryptoUtils>;
} = require('../crypto/cryptography.js');
const {
  ensureQuestionArweaveCacheBranches,
  mergeQuestionArweaveCacheBranches,
}: CacheBranchMocks = require('../arweave/arweaveRetryHelpers.js');
const {
  resolvePersistedQuestionResponsesWatermark,
}: jest.Mocked<typeof import('./questionResponsesWatermark.js')> = require('./questionResponsesWatermark.js');
const {
  shouldFlushCoalescedRun,
}: {
  shouldFlushCoalescedRun: jest.MockedFunction<
    (
      opts: NonNullable<Parameters<typeof import('../session/mainSiteProgressHelpers.js').shouldFlushCoalescedRun>[0]>,
    ) => boolean
  >;
} = require('../session/mainSiteProgressHelpers.js');
const {
  cloneSessionModePreset,
  SESSION_MODE_PRESET_IDS,
}: typeof import('../session/sessionModeProfile.js') = require('../session/sessionModeProfile.js');
const {
  resolveWorkerCanonicalCacheIdentity,
}: typeof import('./workerCanonicalCacheIdentity.js') = require('./workerCanonicalCacheIdentity.js');

const NETWORK_ID = '11155420';
const SESSION_SLUG = 'alpha';
const RESPONDER = '0xResponder';
const RESPONDER_LOWER = RESPONDER.toLowerCase();
const QUESTION_ID_A = `0x${'a'.repeat(64)}`;
const QUESTION_ID_B = `0x${'b'.repeat(64)}`;
const WORKER_SESSION_ID = `0x${'5'.repeat(32)}`;

const createWorkerCanonicalSessionConfig = ({
  sessionId = WORKER_SESSION_ID,
  slug = SESSION_SLUG,
  workerUrl = 'https://alpha-response-worker.example.test',
} = {}) => ({
  slug,
  sessionId,
  corsWorkerUrl: workerUrl,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  storageProfile: {
    backend: 'cloudflare',
    resources: {
      questions: 'active',
      surveys: 'active',
      responses: 'active',
    },
    payloadAccessControl: {
      gate: 'role_gate',
      encryption: 'worker_envelope',
      mode: 'worker_sbt_gate',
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

const createQuestionCacheNetworkNode = (overrides = {}) => ({
  questionsLatestBlock: 9,
  questionsDiscoveryCheckpointBlock: 9,
  questions: {},
  questionResponses: {},
  questionResponsesMeta: {},
  questionResponsesLatestBlock: 9,
  pendingQuestionMetadata: {},
  arweaveTxCache: {},
  arweaveTxFailureCache: {},
  questionHydrationMeta: {},
  ...deepClone(overrides),
});

const createMockHost = (overrides: HostOverrides = {}) => {
  const {
    initialState,
    initialStorage,
    mounted,
    activeSlug,
    chainId,
    account,
    providerLike,
    shouldPersistWrite,
    onWriteAttempt,
    ...rest
  } = overrides;

  const state: State = {
    questionResponsesNonce: 0,
    isQuestionCacheReady: false,
    isResponsesCacheReady: false,
    ...deepClone(initialState || {}),
  };
  const storage: FixtureStorage = deepClone(initialStorage || {});
  let writeAttemptCount = 0;

  const dgWrite = jest.fn((key: string, slug: string, value: CacheEnvelope | null) => {
    writeAttemptCount += 1;
    const nextValue = deepClone(value);
    const shouldPersist =
      typeof shouldPersistWrite === 'function'
        ? shouldPersistWrite({
            key,
            slug,
            value: nextValue,
            writeAttemptCount,
            storage: deepClone(storage),
          })
        : true;

    if (typeof onWriteAttempt === 'function') {
      onWriteAttempt({
        key,
        slug,
        value: nextValue,
        writeAttemptCount,
        shouldPersist,
      });
    }
    if (!shouldPersist) return false;

    if (!storage[key]) storage[key] = {};
    storage[key][slug] = nextValue;
    return true;
  });

  const createAtomicUpdater = (key: string) =>
    jest.fn(
      async (slug: string, updater: Parameters<SessionResponseHydrationHost['updateQuestionsCacheAtomic']>[1]) => {
        const current = storage[key]?.[slug] ?? null;
        const next = await updater(deepClone(current));
        return dgWrite(key, slug, next);
      },
    );

  return {
    setState: jest.fn(
      (updater: Parameters<NonNullable<SessionResponseHydrationHost['setState']>>[0], cb?: () => void) => {
        const patch = typeof updater === 'function' ? updater(state) : updater;
        if (patch) Object.assign(state, patch);
        if (typeof cb === 'function') cb();
      },
    ),
    isMounted: jest.fn(() => mounted !== false),
    dgRead: jest.fn((key: string, slug: string) => {
      const bucket = storage[key];
      if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, slug)) {
        return null;
      }
      return deepClone(bucket[slug]);
    }),
    dgWrite,
    updateQuestionsCacheAtomic: createAtomicUpdater('questionsCache'),
    updateUserCacheAtomic: createAtomicUpdater('userCache'),
    getActiveSessionSlug: jest.fn(() => activeSlug || SESSION_SLUG),
    getSessionCfg: jest.fn((slug: string): CacheEnvelope => ({
      slug,
      networkChainId: NETWORK_ID,
      blockLimits: { start: 10, end: null },
    })),
    getSessionChainId: jest.fn(() =>
      Object.prototype.hasOwnProperty.call(overrides, 'chainId') ? chainId : NETWORK_ID,
    ),
    getAccount: jest.fn(() => (Object.prototype.hasOwnProperty.call(overrides, 'account') ? account : RESPONDER)),
    getProviderLike: jest.fn(() =>
      Object.prototype.hasOwnProperty.call(overrides, 'providerLike') ? providerLike : 'provider-like',
    ),
    scanScopeNoop: jest.fn(() => false),
    setReadinessStateIfChanged: jest.fn((patch: CacheEnvelope | null | undefined) => {
      if (patch) Object.assign(state, patch);
    }),
    checkAllCachesReady: jest.fn(),
    mergeLegacyNumericNetworkKey: jest.fn(() => false),
    queueLocalRevisionUpdate: jest.fn(),
    getStateSnapshot: () => deepClone(state),
    getWriteAttemptCount: () => writeAttemptCount,
    getStored: (key: string, slug: string) => {
      const bucket = storage[key];
      if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, slug)) {
        return null;
      }
      return deepClone(bucket[slug]);
    },
    setStored: (key: string, slug: string, value: CacheEnvelope | null) => {
      if (!storage[key]) storage[key] = {};
      storage[key][slug] = deepClone(value);
    },
    ...rest,
  };
};

describe('createSessionResponseHydrationController', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    normalizeSessionSlug.mockImplementation((s) => String(s || ''));
    ethers.utils.isHexString.mockImplementation(
      (value, size) => size === 32 && /^0x[0-9a-fA-F]{64}$/.test(String(value || '')),
    );
    ethers.utils.id.mockImplementation((value) => {
      const suffix = String(value || '')
        .slice(0, 2)
        .padEnd(2, '0')
        .toLowerCase();
      return `0x${'0'.repeat(62)}${suffix}`;
    });
    cryptoUtils.hashIdentifier.mockImplementation((value) => {
      const suffix = String(value || '')
        .slice(0, 2)
        .padEnd(2, '0')
        .toLowerCase();
      return `0x${'0'.repeat(62)}${suffix}`;
    });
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
    resolvePersistedQuestionResponsesWatermark.mockImplementation(({ floorBlock, processedToBlock } = {}) =>
      Math.max(Number(floorBlock) || 0, Number(processedToBlock) || 0),
    );
    shouldFlushCoalescedRun.mockImplementation(({ force }) => !!force);
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 12 });
    contractScripts.getSessionConfigBySlug.mockReturnValue(null);
    contractScripts.getDemoSessionConfigBySlug.mockReturnValue(null);
    contractScripts.getQuestionResponsesChunkedWithCallback.mockResolvedValue(undefined);
    contractScripts.getResponse.mockResolvedValue(null);
  });

  it('publishes partial data with a scoped warning and without complete readiness', async () => {
    const sessionConfig = createWorkerCanonicalSessionConfig({ slug: 'demo-sh' });
    const host = createMockHost({
      chainId: null,
      getSessionCfg: () => sessionConfig,
      loadWorkerResponses: async ({ onPartial }) => {
        presentFixture(onPartial)();
        return [
          {
            questionId: QUESTION_ID_A,
            responder: RESPONDER_LOWER,
            response: { answer: { value: true } },
            storageRefId: 'partial-ref',
            timestamp: 1,
          },
        ];
      },
    });
    const controller = createSessionResponseHydrationController(host);
    await controller.fetchQuestionResponsesChunkedForGroup('demo-sh');
    expect(
      readCacheFixture(host.getStored('questionsCache', 'demo-sh'), [
        'worker',
        'questionResponses',
        QUESTION_ID_A,
        RESPONDER_LOWER,
        'answer',
        'value',
      ]),
    ).toBe(true);
    expect(host.getStateSnapshot()).toMatchObject({ isResponsesCacheReady: false, questionResponsesNonce: 1 });
    expect(Object.values(fixtureRecord(host.getStateSnapshot().partialWorkerResponseRuns))).toEqual([true]);
    host.loadWorkerResponses = async () => [];
    await controller.fetchQuestionResponsesChunkedForGroup('demo-sh');
    expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);
    expect(Object.values(fixtureRecord(host.getStateSnapshot().partialWorkerResponseRuns))).toEqual([false]);
  });

  it.each(['initial', 'readiness-reset', 'worker-changed', 'session-changed'])(
    'does not restore unavailable response readiness after a failed %s run',
    async (scenario) => {
      let sessionConfig = createWorkerCanonicalSessionConfig();
      const response = createDeferred<WorkerCanonicalResponseRow[]>();
      const host = createMockHost({
        getSessionCfg: () => sessionConfig,
        loadWorkerResponses: jest.fn().mockResolvedValue([]),
      });
      const controller = createSessionResponseHydrationController(host);
      if (scenario !== 'initial') await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      if (scenario === 'readiness-reset') host.setState({ isResponsesCacheReady: false });
      jest.mocked(presentFixture(host.loadWorkerResponses)).mockImplementation(() => response.promise);
      const run = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      const rejection = expect(run).rejects.toThrow('Read failed');
      await flushMicrotasks(20);
      if (scenario === 'worker-changed') {
        sessionConfig = createWorkerCanonicalSessionConfig({ workerUrl: 'https://other-worker.example.test' });
      }
      if (scenario === 'session-changed')
        jest.mocked(presentFixture(host.getActiveSessionSlug)).mockReturnValue('another-session');
      response.reject(new Error('Read failed'));
      await rejection;
      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(false);
      controller.destroy();
    },
  );

  it('hydrates fresh worker-canonical question responses without starting an EVM scan', async () => {
    const sessionConfig = createWorkerCanonicalSessionConfig({ slug: 'demo-sh' });
    const loadWorkerResponses = jest.fn().mockResolvedValue([
      {
        questionId: QUESTION_ID_A,
        responder: RESPONDER_LOWER,
        response: {
          questionID: QUESTION_ID_A,
          responder: RESPONDER,
          prompt: 'Worker-backed question',
          type: 'binary',
          answer: { value: true },
        },
        storageRefId: 'worker-response-ref',
        timestamp: Math.floor(Date.parse('2026-07-22T12:00:00.000Z') / 1000),
      },
    ]);
    const host = createMockHost({
      chainId: null,
      getSessionCfg: jest.fn(() => sessionConfig),
      scanScopeNoop: jest.fn(() => true),
      loadWorkerResponses,
    });
    const controller = createSessionResponseHydrationController(host);

    await controller.fetchQuestionResponsesChunkedForGroup('demo-sh');

    expect(loadWorkerResponses).toHaveBeenCalledWith(
      expect.objectContaining({
        account: RESPONDER,
        providerLike: 'provider-like',
        sessionSlug: 'demo-sh',
        sessionConfig: expect.objectContaining({ slug: 'demo-sh' }),
      }),
    );
    expect(contractScripts.getRelevantBlockWindowForFilter).not.toHaveBeenCalled();
    expect(contractScripts.getQuestionResponsesChunkedWithCallback).not.toHaveBeenCalled();
    expect(host.getStored('questionsCache', 'demo-sh')).toMatchObject({
      worker: {
        questionResponses: {
          [QUESTION_ID_A]: {
            [RESPONDER_LOWER]: expect.objectContaining({ answer: { value: true } }),
          },
        },
        workerResponseStorageRefs: {
          'worker-response-ref': Math.floor(Date.parse('2026-07-22T12:00:00.000Z') / 1000),
        },
      },
    });
    expect(host.getStateSnapshot()).toMatchObject({
      isResponsesCacheReady: true,
      questionResponsesNonce: 1,
    });

    host.dgWrite('userCache', 'demo-sh', {});
    loadWorkerResponses.mockResolvedValueOnce([]);
    host.setState({ isQuestionCacheReady: true });
    await controller.refreshQuestionResponses([QUESTION_ID_A], { slug: 'demo-sh' });
    expect(host.getStateSnapshot().isQuestionCacheReady).toBe(true);
    expect(loadWorkerResponses).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cachedStorageRefIds: new Set(['worker-response-ref']),
      }),
    );
    expect(
      readCacheFixture(host.getStored('userCache', 'demo-sh'), [
        RESPONDER_LOWER,
        'worker',
        'data',
        'questionResponses',
      ]),
    ).toEqual([
      expect.objectContaining({
        questionId: QUESTION_ID_A,
        response: expect.objectContaining({ answer: { value: true } }),
      }),
    ]);
    expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);
  });

  it('fills the reader’s saved answers from their own listing, not a second full one', async () => {
    const sessionConfig = createWorkerCanonicalSessionConfig({ slug: 'demo-sh' });
    const own = {
      questionId: QUESTION_ID_B,
      responder: RESPONDER_LOWER,
      response: { questionID: QUESTION_ID_B, type: 'binary', answer: { value: false } },
      storageRefId: 'own-ref',
      timestamp: 100,
    };
    const loadWorkerResponses = jest.fn(async ({ ownResponses }) => (ownResponses ? [own] : []));
    const host = createMockHost({
      chainId: null,
      getSessionCfg: jest.fn(() => sessionConfig),
      scanScopeNoop: jest.fn(() => true),
      loadWorkerResponses,
    });
    const controller = createSessionResponseHydrationController(host);
    await controller.fetchQuestionResponsesChunkedForGroup('demo-sh');
    const nonce = host.getStateSnapshot().questionResponsesNonce;
    loadWorkerResponses.mockClear();

    await controller.refreshQuestionResponses([QUESTION_ID_B], { slug: 'demo-sh', responder: RESPONDER_LOWER });
    expect(loadWorkerResponses).toHaveBeenCalledTimes(1);
    expect(loadWorkerResponses).toHaveBeenCalledWith(expect.objectContaining({ ownResponses: true }));
    expect(
      readCacheFixture(host.getStored('questionsCache', 'demo-sh'), ['worker', 'questionResponses', QUESTION_ID_B]),
    ).toEqual({
      [RESPONDER_LOWER]: expect.objectContaining({ answer: { value: false } }),
    });
    expect(host.getStateSnapshot()).toMatchObject({ isResponsesCacheReady: true, questionResponsesNonce: nonce + 1 });

    // A Worker that can't list one person's answers gets the full listing, as before.
    loadWorkerResponses.mockClear();
    loadWorkerResponses.mockImplementation(async ({ ownResponses }) => {
      if (ownResponses) throw new Error('This Worker could not verify your complete saved answers.');
      return [];
    });
    await controller.refreshQuestionResponses([QUESTION_ID_B], { slug: 'demo-sh', responder: RESPONDER_LOWER });
    expect(loadWorkerResponses.mock.calls.map(([options]) => !!options.ownResponses)).toEqual([true, false]);
  });

  it.each(['updateQuestionsCacheAtomic', 'updateUserCacheAtomic'] as const)(
    'uses a full load when saving a reader’s own rows failed in %s',
    async (write) => {
      const sessionConfig = createWorkerCanonicalSessionConfig({ slug: 'demo-sh' });
      const row = {
        questionId: QUESTION_ID_A,
        responder: RESPONDER_LOWER,
        storageRefId: 'ref',
        timestamp: 100,
        response: { questionID: QUESTION_ID_A, answer: { value: true } },
      };
      const loadWorkerResponses = jest.fn(async (_options: { ownResponses?: boolean }) => [row]);
      const host = createMockHost({
        chainId: null,
        getSessionCfg: () => sessionConfig,
        scanScopeNoop: () => true,
        loadWorkerResponses,
      });
      const controller = createSessionResponseHydrationController(host);
      jest.mocked(host[write]).mockResolvedValueOnce(false);
      await controller.refreshQuestionResponses([QUESTION_ID_A], { slug: 'demo-sh', responder: RESPONDER_LOWER });
      expect(loadWorkerResponses.mock.calls.map(([options]) => !!options.ownResponses)).toEqual([true, false]);
      expect(
        readCacheFixture(host.getStored('questionsCache', 'demo-sh'), [
          'worker',
          'questionResponses',
          QUESTION_ID_A,
          RESPONDER_LOWER,
        ]),
      ).toEqual(row.response);
      expect(
        readCacheFixture(host.getStored('userCache', 'demo-sh'), [
          RESPONDER_LOWER,
          'worker',
          'data',
          'questionResponses',
        ]),
      ).toEqual([row]);
    },
  );

  it('starts same-slug Worker B independently, clears empty B, and discards delayed Worker A responses', async () => {
    const sessionConfigA = createWorkerCanonicalSessionConfig();
    const sessionConfigB = createWorkerCanonicalSessionConfig({
      sessionId: `0x${'8'.repeat(32)}`,
      workerUrl: 'https://alpha-response-worker-b.example.test',
    });
    // Hydration stamps the account its Worker listing authenticates as.
    const identityA = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: sessionConfigA,
      sessionSlug: SESSION_SLUG,
      reader: RESPONDER,
    });
    const identityB = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: sessionConfigB,
      sessionSlug: SESSION_SLUG,
      reader: RESPONDER,
    });
    const delayedA = createDeferred<WorkerCanonicalResponseRow[]>();
    const delayedB = createDeferred<WorkerCanonicalResponseRow[]>();
    const workerALoaderStarted = createDeferred<void>();
    const workerBLoaderStarted = createDeferred<void>();
    let currentSessionConfig = sessionConfigA;
    const loadWorkerResponses = jest.fn(({ sessionConfig }) => {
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
                  [QUESTION_ID_A]: {
                    id: QUESTION_ID_A,
                    prompt: 'Cached Session A question',
                  },
                },
                questionResponses: {
                  [QUESTION_ID_A]: {
                    [RESPONDER_LOWER]: { answer: { value: true } },
                  },
                },
              }),
              workerCanonicalIdentity: identityA,
            },
          },
        },
        userCache: {
          [SESSION_SLUG]: {
            [RESPONDER_LOWER]: {
              worker: {
                lastBlockScanned: 0,
                lastScanTimestamp: 1,
                data: {
                  sbts: [],
                  createdSurveys: [],
                  createdQuestions: [],
                  surveyResponses: [],
                  questionResponses: [{ questionId: QUESTION_ID_A }],
                },
                workerCanonicalIdentity: identityA,
              },
            },
          },
        },
      },
      getSessionCfg: jest.fn(() => currentSessionConfig),
      loadWorkerResponses,
    });
    const controller = createSessionResponseHydrationController(host);

    const runA = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
    await workerALoaderStarted.promise;
    expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);

    currentSessionConfig = sessionConfigB;
    const runB = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
    await workerBLoaderStarted.promise;

    expect(loadWorkerResponses).toHaveBeenCalledTimes(2);
    expect(readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), ['worker'])).toMatchObject({
      questions: {},
      questionResponses: {},
      workerCanonicalIdentity: identityB,
    });
    expect(readCacheFixture(host.getStored('userCache', SESSION_SLUG), [RESPONDER_LOWER, 'worker'])).toBeUndefined();

    delayedB.resolve([]);
    await runB;
    delayedA.resolve([
      {
        questionId: QUESTION_ID_B,
        responder: RESPONDER_LOWER,
        response: {
          questionID: QUESTION_ID_B,
          prompt: 'Delayed Session A question',
          answer: { value: false },
        },
        storageRefId: 'worker-response-a-delayed',
        timestamp: 2,
      },
    ]);
    await runA;

    expect(readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), ['worker'])).toMatchObject({
      questions: {},
      questionResponses: {},
      workerCanonicalIdentity: identityB,
    });
    expect(readCacheFixture(host.getStored('userCache', SESSION_SLUG), [RESPONDER_LOWER, 'worker'])).toBeUndefined();
    expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('isInitInFlight', () => {
    it('returns false when no hydration is running', () => {
      const controller = createSessionResponseHydrationController(createMockHost());

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
    });
  });

  describe('destroy', () => {
    it('marks as destroyed and clears continuation timers', async () => {
      jest.useFakeTimers();
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const firstRun = createDeferred<void>();

      contractScripts.getQuestionResponsesChunkedWithCallback
        .mockImplementationOnce(() => firstRun.promise)
        .mockResolvedValueOnce(undefined);

      const firstPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      const secondPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG, {
        forceArweaveFetch: true,
      });

      firstRun.resolve();
      await Promise.all([firstPromise, secondPromise]);

      controller.destroy();

      expect(clearTimeoutSpy).toHaveBeenCalled();

      jest.runOnlyPendingTimers();
      await flushMicrotasks();

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(1);
    });

    it('resets in-flight tracking', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter.mockReturnValue(deferred.promise);

      const hydrationPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);

      controller.destroy();

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);

      deferred.resolve({ fromBlock: 2, toBlock: 1 });
      await hydrationPromise;
    });
  });

  describe('fetchQuestionResponsesChunkedForGroup', () => {
    it('short-circuits via scanScopeNoop and marks responses ready', async () => {
      const host = createMockHost({
        scanScopeNoop: jest.fn((slug, op, onSkipped) => {
          onSkipped();
          return true;
        }),
      });
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 1,
      });
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
      expect(contractScripts.getRelevantBlockWindowForFilter).not.toHaveBeenCalled();
    });

    it('deduplicates concurrent calls for the same slug', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(deferred.promise);

      const firstPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      const secondPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);
      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);

      deferred.resolve({ fromBlock: 12, toBlock: 11 });
      await Promise.all([firstPromise, secondPromise]);

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
    });

    it('an earlier session finishing late does not mark the newer load ready', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const [alphaWindow, betaWindow] = [createDeferred<BlockWindow>(), createDeferred<BlockWindow>()];
      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(alphaWindow.promise)
        .mockReturnValueOnce(betaWindow.promise);

      const alpha = controller.fetchQuestionResponsesChunkedForGroup('alpha');
      const beta = controller.fetchQuestionResponsesChunkedForGroup('beta');
      alphaWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await alpha;

      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(false);
      expect(host.checkAllCachesReady).not.toHaveBeenCalled();

      betaWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await beta;

      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
    });

    it('an earlier Worker load finishing late does not mark the newer load ready', async () => {
      const [alphaLoad, betaLoad] = [
        createDeferred<WorkerCanonicalResponseRow[]>(),
        createDeferred<WorkerCanonicalResponseRow[]>(),
      ];
      const loadWorkerResponses = jest.fn(
        ({ sessionSlug }) => (sessionSlug === 'alpha' ? alphaLoad : betaLoad).promise,
      );
      const host = createMockHost({
        chainId: null,
        getSessionCfg: jest.fn((slug: string): CacheEnvelope => createWorkerCanonicalSessionConfig({ slug })),
        scanScopeNoop: jest.fn(() => true),
        loadWorkerResponses,
      });
      const controller = createSessionResponseHydrationController(host);

      const alpha = controller.fetchQuestionResponsesChunkedForGroup('alpha');
      const beta = controller.fetchQuestionResponsesChunkedForGroup('beta');
      alphaLoad.resolve([]);
      await alpha;

      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(false);

      betaLoad.resolve([]);
      await beta;

      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);
    });

    it('an earlier session finishing after the newer load failed does not mark it ready', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const [alphaWindow, betaWindow] = [createDeferred<BlockWindow>(), createDeferred<BlockWindow>()];
      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(alphaWindow.promise)
        .mockReturnValueOnce(betaWindow.promise);

      const alpha = controller.fetchQuestionResponsesChunkedForGroup('alpha');
      const beta = controller.fetchQuestionResponsesChunkedForGroup('beta');
      betaWindow.reject(new Error('fixture: read failed'));
      await expect(beta).rejects.toThrow('fixture: read failed');
      alphaWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await alpha;

      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(false);
      expect(host.checkAllCachesReady).not.toHaveBeenCalled();
    });

    it('an earlier Worker load ending partial after the newer one finished leaves it ready', async () => {
      const alphaLoad = createDeferred<void>();
      const loadWorkerResponses = jest.fn(({ sessionSlug, onPartial }) => {
        if (sessionSlug === 'beta') return Promise.resolve([]);
        return alphaLoad.promise.then(() => {
          presentFixture(onPartial)();
          return [];
        });
      });
      const host = createMockHost({
        chainId: null,
        getSessionCfg: jest.fn((slug: string): CacheEnvelope => createWorkerCanonicalSessionConfig({ slug })),
        scanScopeNoop: jest.fn(() => true),
        loadWorkerResponses,
      });
      const controller = createSessionResponseHydrationController(host);

      const alpha = controller.fetchQuestionResponsesChunkedForGroup('alpha');
      await controller.fetchQuestionResponsesChunkedForGroup('beta');
      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);

      alphaLoad.resolve();
      await alpha;

      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);
      // Its answers are cached, so anything reading that session still hears about them.
      expect(host.queueLocalRevisionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ needsQuestionResponsesNonce: true }),
      );
    });

    it('a queued rerun of the earlier session does not take readiness from the newer load', async () => {
      // Earlier tests may leave a rerun timer that would use this test's mocks.
      await new Promise((resolve) => setTimeout(resolve, 0));
      contractScripts.getRelevantBlockWindowForFilter.mockClear();
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const [alphaWindow, betaWindow, rerunWindow] = [
        createDeferred<BlockWindow>(),
        createDeferred<BlockWindow>(),
        createDeferred<BlockWindow>(),
      ];
      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(alphaWindow.promise)
        .mockReturnValueOnce(betaWindow.promise)
        .mockReturnValueOnce(rerunWindow.promise);

      const alpha = controller.fetchQuestionResponsesChunkedForGroup('alpha');
      void controller.fetchQuestionResponsesChunkedForGroup('alpha');
      const beta = controller.fetchQuestionResponsesChunkedForGroup('beta');
      alphaWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await alpha;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(3);

      betaWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await beta;
      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);

      rerunWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
    });

    it('settles concurrent calls after the shared in-flight run completes', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const deferred = createDeferred<BlockWindow>();
      const firstSettled = jest.fn();
      const secondSettled = jest.fn();

      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(deferred.promise);

      const firstPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      const secondPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      firstPromise.then(firstSettled);
      secondPromise.then(secondSettled);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);
      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(true);
      await flushMicrotasks();
      expect(firstSettled).not.toHaveBeenCalled();
      expect(secondSettled).not.toHaveBeenCalled();

      deferred.resolve({ fromBlock: 12, toBlock: 11 });
      await Promise.all([firstPromise, secondPromise]);

      expect(controller.isInitInFlight(SESSION_SLUG)).toBe(false);
      expect(firstSettled).toHaveBeenCalledTimes(1);
      expect(secondSettled).toHaveBeenCalledTimes(1);
    });

    it('queues pending hydration when one is already in flight', async () => {
      jest.useFakeTimers();
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const deferred = createDeferred<BlockWindow>();

      contractScripts.getRelevantBlockWindowForFilter
        .mockReturnValueOnce(deferred.promise)
        .mockResolvedValueOnce({ fromBlock: 10, toBlock: 12 });

      const firstPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      const secondPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG, {
        forceArweaveFetch: true,
      });

      deferred.resolve({ fromBlock: 12, toBlock: 11 });
      await Promise.all([firstPromise, secondPromise]);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);

      jest.runOnlyPendingTimers();
      await flushMicrotasks();

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledTimes(2);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(1);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[0][6]).toEqual({
        forceArweaveFetch: true,
      });
    });

    it('retains a pending forced rescan when another refresh joins the in-flight run', async () => {
      jest.useFakeTimers();
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const deferred = createDeferred<BlockWindow>();
      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(deferred.promise);
      const first = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      const forced = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG, { forceFull: true });
      const recovery = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG, { forceArweaveFetch: true });
      deferred.resolve({ fromBlock: 10, toBlock: 12 });
      await Promise.all([first, forced, recovery]);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(1);
      jest.runOnlyPendingTimers();
      await flushMicrotasks(50);
      expect(
        contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls.map((call) => [call[1], call[2]]),
      ).toEqual([
        [10, 12],
        [10, 12],
      ]);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[1][6]).toEqual({
        forceArweaveFetch: true,
      });
      controller.destroy();
    });

    it('aborts when no chainId is available', async () => {
      const host = createMockHost({ chainId: null });
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(contractScripts.getRelevantBlockWindowForFilter).not.toHaveBeenCalled();
      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 1,
      });
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
    });

    it('handles empty block window when fromBlock is greater than toBlock', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({ fromBlock: 12, toBlock: 11 });

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(contractScripts.getRelevantBlockWindowForFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: SESSION_SLUG,
          blockLimits: { start: 10, end: null },
        }),
      );
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).not.toHaveBeenCalled();
      expect(resolvePersistedQuestionResponsesWatermark).not.toHaveBeenCalled();
      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 1,
      });
    });

    it('skips when already up-to-date', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: {
              [NETWORK_ID]: createQuestionCacheNetworkNode({
                questionResponsesLatestBlock: 12,
              }),
            },
          },
        },
      });
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(contractScripts.getQuestionResponsesChunkedWithCallback).not.toHaveBeenCalled();
      expect(host.dgWrite).not.toHaveBeenCalled();
      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 1,
      });
    });

    describe('answers cached past the block window', () => {
      const LATE_RESPONDER = `0x${'c'.repeat(40)}`;
      const UNDATED_RESPONDER = `0x${'d'.repeat(40)}`;
      const late = { bn: 15, txi: 0, li: 0, ts: 2 };
      const userBucket = (questionResponses: unknown[]) => ({
        [NETWORK_ID]: {
          lastBlockScanned: 15,
          lastScanTimestamp: 1,
          data: { sbts: [], createdSurveys: [], createdQuestions: [], surveyResponses: [], questionResponses },
        },
      });
      const sessionConfigWith = (blockLimits: { start?: number; end?: number | null }) => (slug: string) => ({
        slug,
        networkChainId: NETWORK_ID,
        blockLimits,
      });
      const createHostWithLateAnswers = (blockLimits: { start?: number; end?: number | null }) =>
        createMockHost({
          getSessionCfg: jest.fn(sessionConfigWith(blockLimits)),
          initialStorage: {
            questionsCache: {
              [SESSION_SLUG]: {
                [NETWORK_ID]: createQuestionCacheNetworkNode({
                  questionResponsesLatestBlock: 20,
                  questionResponses: {
                    [QUESTION_ID_A]: {
                      [RESPONDER_LOWER]: 'in',
                      [LATE_RESPONDER]: 'late',
                      [UNDATED_RESPONDER]: 'undated',
                    },
                    [QUESTION_ID_B]: { [LATE_RESPONDER]: 'late' },
                  },
                  questionResponsesMeta: {
                    [QUESTION_ID_A]: { [RESPONDER_LOWER]: { bn: 11, txi: 0, li: 0, ts: 1 }, [LATE_RESPONDER]: late },
                    [QUESTION_ID_B]: { [LATE_RESPONDER]: late },
                  },
                }),
              },
            },
            userCache: {
              [SESSION_SLUG]: {
                [RESPONDER_LOWER]: userBucket([{ questionId: QUESTION_ID_A, response: 'in', blockNumber: 11 }]),
                [LATE_RESPONDER]: userBucket([
                  { questionId: QUESTION_ID_A, response: 'late', blockNumber: 15 },
                  { questionId: QUESTION_ID_B, response: 'late', blockNumber: 15 },
                ]),
                [UNDATED_RESPONDER]: userBucket([{ questionId: QUESTION_ID_A, response: 'undated' }]),
              },
            },
          },
        });
      const respondersByQuestion = (map: unknown) =>
        Object.fromEntries(
          Object.entries(fixtureRecord(map)).map(([qid, byResponder]) => [
            qid,
            Object.keys(fixtureRecord(byResponder)).sort(),
          ]),
        );
      const storedAnswers = (host: ReturnType<typeof createMockHost>) => {
        const net = readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [NETWORK_ID]);
        const users = host.getStored('userCache', SESSION_SLUG);
        return {
          responders: respondersByQuestion(readCacheFixture(net, ['questionResponses'])),
          metaResponders: respondersByQuestion(readCacheFixture(net, ['questionResponsesMeta'])),
          watermark: readCacheFixture(net, ['questionResponsesLatestBlock']),
          userRowCounts: Object.fromEntries(
            Object.entries(presentFixture(users)).map(([address, byNetwork]) => [
              address,
              readCacheFixture(byNetwork, [NETWORK_ID, 'data', 'questionResponses', 'length']),
            ]),
          ),
        };
      };

      const scannedRanges = () =>
        contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls.map((call) => call.slice(1, 3));

      it('drops answers after a lowered end block and rescans the window', async () => {
        const host = createHostWithLateAnswers({ start: 10, end: 12 });
        const controller = createSessionResponseHydrationController(host);

        await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

        expect(storedAnswers(host)).toEqual({
          responders: { [QUESTION_ID_A]: [RESPONDER_LOWER, UNDATED_RESPONDER].sort() },
          metaResponders: { [QUESTION_ID_A]: [RESPONDER_LOWER] },
          watermark: 12,
          userRowCounts: { [RESPONDER_LOWER]: 1, [LATE_RESPONDER]: 0, [UNDATED_RESPONDER]: 1 },
        });
        expect(host.getStateSnapshot()).toMatchObject({ isResponsesCacheReady: true, questionResponsesNonce: 1 });

        jest.mocked(presentFixture(host.getSessionCfg)).mockImplementation(sessionConfigWith({ start: 10, end: 20 }));
        contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({ fromBlock: 10, toBlock: 20 });
        await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

        // Raising the end again scans the dropped blocks.
        expect(scannedRanges()).toEqual([
          [10, 12],
          [13, 20],
        ]);
      });

      it('finds the earlier answer in the window once a later one is dropped', async () => {
        // The responder answered at blocks 11 and 15; the cache kept only the later answer.
        const host = createMockHost({
          getSessionCfg: jest.fn(sessionConfigWith({ start: 10, end: 12 })),
          initialStorage: {
            questionsCache: {
              [SESSION_SLUG]: {
                [NETWORK_ID]: createQuestionCacheNetworkNode({
                  questionResponsesLatestBlock: 20,
                  questionResponses: { [QUESTION_ID_A]: { [RESPONDER_LOWER]: 'answer at 15' } },
                  questionResponsesMeta: { [QUESTION_ID_A]: { [RESPONDER_LOWER]: late } },
                }),
              },
            },
          },
        });
        contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
          async (_mode, _from, toBlock, _progress, onData) => {
            const row = { responder: RESPONDER, response: 'answer at 11', blockNumber: 11, timestamp: 1 };
            onData({ [QUESTION_ID_A]: [row] }, toBlock);
          },
        );
        const controller = createSessionResponseHydrationController(host);

        await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

        expect(scannedRanges()).toEqual([[10, 12]]);
        const net = readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [NETWORK_ID]);
        expect(readCacheFixture(net, ['questionResponses', QUESTION_ID_A])).toEqual({
          [RESPONDER_LOWER]: 'answer at 11',
        });
        expect(readCacheFixture(net, ['questionResponsesLatestBlock'])).toBe(12);
      });

      it('only moves the watermark back to a lowered end block with no answers past it', async () => {
        const host = createMockHost({
          getSessionCfg: jest.fn(sessionConfigWith({ start: 10, end: 12 })),
          initialStorage: {
            questionsCache: {
              [SESSION_SLUG]: { [NETWORK_ID]: createQuestionCacheNetworkNode({ questionResponsesLatestBlock: 20 }) },
            },
          },
        });
        const controller = createSessionResponseHydrationController(host);

        await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

        expect(scannedRanges()).toEqual([]);
        expect(
          readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
            NETWORK_ID,
            'questionResponsesLatestBlock',
          ]),
        ).toBe(12);
      });

      it.each([
        ['without an end block', { start: 10, end: null }],
        ['with an end block past the chain head', { start: 10, end: 30 }],
      ])('keeps answers past the chain head %s', async (_label, blockLimits) => {
        const host = createHostWithLateAnswers(blockLimits);
        const controller = createSessionResponseHydrationController(host);

        await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

        expect(host.dgWrite).not.toHaveBeenCalled();
        expect(storedAnswers(host)).toEqual({
          responders: {
            [QUESTION_ID_A]: [RESPONDER_LOWER, LATE_RESPONDER, UNDATED_RESPONDER].sort(),
            [QUESTION_ID_B]: [LATE_RESPONDER],
          },
          metaResponders: {
            [QUESTION_ID_A]: [RESPONDER_LOWER, LATE_RESPONDER].sort(),
            [QUESTION_ID_B]: [LATE_RESPONDER],
          },
          watermark: 20,
          userRowCounts: { [RESPONDER_LOWER]: 1, [LATE_RESPONDER]: 2, [UNDATED_RESPONDER]: 1 },
        });
      });
    });

    it('initializes cache structure on first run and calls getQuestionResponsesChunkedWithCallback', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG, {
        forceArweaveFetch: true,
      });

      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledWith(
        'none',
        10,
        12,
        expect.any(Function),
        expect.any(Function),
        SESSION_SLUG,
        { forceArweaveFetch: true },
      );

      const stored = host.getStored('questionsCache', SESSION_SLUG);

      expect(readCacheFixture(stored, [[NETWORK_ID, true]])).toEqual(
        expect.objectContaining({
          questionsLatestBlock: 9,
          questionsDiscoveryCheckpointBlock: 9,
          questions: {},
          questionResponses: {},
          questionResponsesMeta: {},
          questionResponsesLatestBlock: 12,
          pendingQuestionMetadata: {},
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        }),
      );
      expect(ensureQuestionArweaveCacheBranches).toHaveBeenCalled();
    });

    it('keeps response payloads for the active session name and filters explicit foreign sessions', async () => {
      contractScripts.getSessionConfigBySlug.mockReturnValue({
        slug: SESSION_SLUG,
        sessionName: 'Alpha Session',
      });
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: {
                    type: 'binary',
                    sessionName: 'Alpha Session',
                    answer: { value: 'Agree', encrypted: false },
                  },
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                },
                {
                  responder: '0xForeign',
                  response: {
                    type: 'binary',
                    sessionName: 'Beta Session',
                    answer: { value: 'Disagree', encrypted: false },
                  },
                  blockNumber: 11,
                  transactionIndex: 0,
                  logIndex: 0,
                },
                {
                  responder: '0xStringForeign',
                  response: JSON.stringify({
                    type: 'binary',
                    sessionSlug: 'beta',
                    answer: { value: 'Unsure', encrypted: false },
                  }),
                  blockNumber: 11,
                  transactionIndex: 1,
                  logIndex: 0,
                },
                {
                  responder: '0xLegacy',
                  response: {
                    type: 'binary',
                    answer: { value: 'Agree', encrypted: false },
                  },
                  blockNumber: 12,
                  transactionIndex: 0,
                  logIndex: 0,
                },
              ],
            },
            12,
          );
        },
      );
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      const questionResponses =
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponses', true],
          [QUESTION_ID_A, true],
        ]) || {};
      expect(readCacheFixture(questionResponses, [RESPONDER_LOWER])).toEqual(
        expect.objectContaining({
          sessionName: 'Alpha Session',
        }),
      );
      expect(readCacheFixture(questionResponses, ['0xlegacy'])).toEqual(
        expect.objectContaining({
          type: 'binary',
        }),
      );
      expect(readCacheFixture(questionResponses, ['0xforeign'])).toBeUndefined();
      expect(readCacheFixture(questionResponses, ['0xstringforeign'])).toBeUndefined();
      expect(
        readCacheFixture(host.getStored('userCache', SESSION_SLUG), [
          ['0xforeign', true],
          [NETWORK_ID, true],
          ['data', true],
          ['questionResponses', true],
        ]),
      ).toBeUndefined();
    });

    it('keeps historical built-in demo responses when the route writes to the legacy general bucket', async () => {
      contractScripts.getDemoSessionConfigBySlug.mockImplementation((slug, opts = {}) => {
        if (slug === '' && opts?.allowDemoFallback === true) {
          return {
            slug: '',
            sessionName: 'Context Engine',
          };
        }
        return null;
      });
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: '0xContext',
                  response: {
                    type: 'binary',
                    sessionName: 'Context Engine',
                    answer: { value: 'yes', encrypted: false },
                  },
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                },
                {
                  responder: '0xDemoSlug',
                  response: JSON.stringify({
                    type: 'binary',
                    sessionSlug: 'demo',
                    answer: { value: 'no', encrypted: false },
                  }),
                  blockNumber: 11,
                  transactionIndex: 0,
                  logIndex: 0,
                },
                {
                  responder: '0xForeign',
                  response: {
                    type: 'binary',
                    sessionName: 'Beta Session',
                    answer: { value: 'Agree', encrypted: false },
                  },
                  blockNumber: 12,
                  transactionIndex: 0,
                  logIndex: 0,
                },
              ],
            },
            12,
          );
        },
      );
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup('');

      const questionResponses =
        readCacheFixture(host.getStored('questionsCache', ''), [
          [NETWORK_ID, true],
          ['questionResponses', true],
          [QUESTION_ID_A, true],
        ]) || {};
      expect(readCacheFixture(questionResponses, ['0xcontext'])).toEqual(
        expect.objectContaining({
          sessionName: 'Context Engine',
        }),
      );
      expect(readCacheFixture(questionResponses, ['0xdemoslug'])).toEqual(
        expect.stringContaining('"sessionSlug":"demo"'),
      );
      expect(readCacheFixture(questionResponses, ['0xforeign'])).toBeUndefined();
      expect(
        readCacheFixture(host.getStored('userCache', ''), [
          ['0xforeign', true],
          [NETWORK_ID, true],
          ['data', true],
          ['questionResponses', true],
        ]),
      ).toBeUndefined();
    });

    it('splits broad response scans into bounded persisted windows', async () => {
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({
        fromBlock: 10,
        toBlock: 20015,
      });
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementation(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb({}, toBlock);
        },
      );
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(3);
      expect(
        contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls.map((call) => [call[1], call[2]]),
      ).toEqual([
        [10, 10009],
        [10010, 20009],
        [20010, 20015],
      ]);
      expect(resolvePersistedQuestionResponsesWatermark).toHaveBeenCalledWith({
        floorBlock: 9,
        processedToBlock: 20015,
      });
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(20015);
    });

    it('advances the response watermark when a completed scan emits no partial data callback', async () => {
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({
        fromBlock: 10,
        toBlock: 12,
      });
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(async () => {
        // Some reader implementations resolve an empty window without invoking
        // the partial-data callback. The controller still owns the scan watermark.
      });
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(resolvePersistedQuestionResponsesWatermark).toHaveBeenCalledWith({
        floorBlock: 9,
        processedToBlock: 12,
      });
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(12);
    });

    it('scans the first historical response window before recent prefetch', async () => {
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({
        fromBlock: 10,
        toBlock: 140010,
      });
      let callCount = 0;
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementation(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          callCount += 1;
          if (callCount === 1) {
            dataCb(
              {
                [QUESTION_ID_A]: [
                  {
                    responder: RESPONDER,
                    response: 'early-live-response',
                    blockNumber: toBlock,
                    transactionIndex: 0,
                    logIndex: 0,
                    timestamp: 120,
                  },
                ],
              },
              toBlock,
            );
            return;
          }
          if (callCount === 2) {
            throw new Error('stop recent prefetch after first attempted window');
          }
          throw new Error('stop historical scan after first persisted window');
        },
      );
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[0].slice(1, 3)).toEqual([10, 10009]);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[1].slice(1, 3)).toEqual([20011, 30010]);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[2].slice(1, 3)).toEqual([10010, 20009]);
      expect(resolvePersistedQuestionResponsesWatermark).toHaveBeenCalledWith({
        floorBlock: 9,
        processedToBlock: 10009,
      });
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponses', true],
          [QUESTION_ID_A, true],
          [RESPONDER_LOWER, true],
        ]),
      ).toBe('early-live-response');
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(10009);
      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 2,
      });
    });

    it('calls resolvePersistedQuestionResponsesWatermark to clamp the final watermark', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: 'yes',
                  blockNumber: 12,
                },
              ],
            },
            12,
          );
        },
      );

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(resolvePersistedQuestionResponsesWatermark).toHaveBeenCalledWith({
        floorBlock: 9,
        processedToBlock: 12,
      });
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(12);
    });

    it('flushes intermediate partial chunks and preserves merged cache state across later chunks', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const deferred = createDeferred<void>();
      let partialFlushChecks = 0;
      let intermediateWriteKeys: string[] = [];

      shouldFlushCoalescedRun.mockImplementation(({ force }) => {
        if (force) return true;
        partialFlushChecks += 1;
        return partialFlushChecks === 2;
      });
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: 'chunk-one',
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
          dataCb(
            {
              [QUESTION_ID_B]: [
                {
                  responder: RESPONDER,
                  response: 'chunk-two',
                  blockNumber: 11,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 101,
                },
              ],
            },
            11,
          );
          intermediateWriteKeys = [
            ...(jest.mocked(host.updateQuestionsCacheAtomic).mock.calls.length ? ['questionsCache'] : []),
            ...(jest.mocked(host.updateUserCacheAtomic).mock.calls.length ? ['userCache'] : []),
          ];
          await deferred.promise;
        },
      );

      const hydrationPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      await flushMicrotasks();

      expect(intermediateWriteKeys).toEqual(['questionsCache', 'userCache']);

      deferred.resolve();
      await hydrationPromise;

      const storedQuestionsCache = host.getStored('questionsCache', SESSION_SLUG);
      const storedUserCache = host.getStored('userCache', SESSION_SLUG);

      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['questionResponses', true],
        ]),
      ).toMatchObject({
        [QUESTION_ID_A]: {
          [RESPONDER_LOWER]: 'chunk-one',
        },
        [QUESTION_ID_B]: {
          [RESPONDER_LOWER]: 'chunk-two',
        },
      });
      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(12);
      expect(
        readCacheFixture(storedUserCache, [
          [RESPONDER_LOWER, true],
          [NETWORK_ID, true],
          ['data', true],
          ['questionResponses', true],
        ]),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            questionId: QUESTION_ID_A,
            responder: RESPONDER_LOWER,
            response: 'chunk-one',
          }),
          expect.objectContaining({
            questionId: QUESTION_ID_B,
            responder: RESPONDER_LOWER,
            response: 'chunk-two',
          }),
        ]),
      );
      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['pendingQuestionMetadata', true],
          [QUESTION_ID_A, true],
        ]),
      ).toEqual(expect.objectContaining({ state: 'discovered-from-response' }));
      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['questions', true],
          [QUESTION_ID_A, true],
        ]),
      ).toBeUndefined();
    });

    it('seeds provisional question metadata from live response payloads with prompt and type', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const responsePayload = {
        type: 'binary',
        prompt: 'AI development should pause until safety challenges are resolved.',
        answer: { value: 'Agree', encrypted: false },
      };

      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: responsePayload,
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
        },
      );

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      const storedNet = readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [[NETWORK_ID, true]]);
      expect(
        readCacheFixture(storedNet, [
          ['questionResponses', true],
          [QUESTION_ID_A, true],
          [RESPONDER_LOWER, true],
        ]),
      ).toEqual(responsePayload);
      expect(
        readCacheFixture(storedNet, [
          ['questions', true],
          [QUESTION_ID_A, true],
        ]),
      ).toEqual(
        expect.objectContaining({
          id: QUESTION_ID_A,
          prompt: responsePayload.prompt,
          type: 'binary',
          questionType: 'binary',
          sessionSlug: SESSION_SLUG,
          sessionSlugExplicit: true,
          source: 'response-payload',
          __ceQuestionMetadataFromResponse: true,
        }),
      );
      expect(
        readCacheFixture(storedNet, [
          ['pendingQuestionMetadata', true],
          [QUESTION_ID_A, true],
        ]),
      ).toBeUndefined();
    });

    it('does not resurrect a concurrent pending row after response-backed metadata is produced', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: createQuestionCacheNetworkNode({
              pendingQuestionMetadata: {
                [QUESTION_ID_A]: { attempts: 2, nextRetryAtMs: 5000, state: 'transient' },
              },
            }),
          },
        },
      });
      const controller = createSessionResponseHydrationController(host);
      const responsePayload = {
        type: 'binary',
        prompt: 'Response-backed prompt wins over a pending retry row.',
        answer: { value: 'Agree', encrypted: false },
      };
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: responsePayload,
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
        },
      );

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      const storedNet = readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [[NETWORK_ID, true]]);
      expect(
        readCacheFixture(storedNet, [
          ['questions', true],
          [QUESTION_ID_A, true],
        ]),
      ).toEqual(expect.objectContaining({ prompt: responsePayload.prompt, __ceQuestionMetadataFromResponse: true }));
      expect(
        readCacheFixture(storedNet, [
          ['pendingQuestionMetadata', true],
          [QUESTION_ID_A, true],
        ]),
      ).toBeUndefined();
    });

    it('preserves a network branch added while response hydration is in flight', async () => {
      const deferred = createDeferred<void>();
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          await deferred.promise;
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: 'response',
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
        },
      );

      const hydrationPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      await flushMicrotasks();
      const current = host.getStored('questionsCache', SESSION_SLUG) || {};
      cacheFixtureObject(current)['84532'] = createQuestionCacheNetworkNode({
        questions: { other: { id: 'other', prompt: 'Other network question' } },
      });
      host.setStored('questionsCache', SESSION_SLUG, current);
      deferred.resolve();
      await hydrationPromise;

      expect(readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), ['84532', 'questions', 'other'])).toEqual(
        expect.objectContaining({ prompt: 'Other network question' }),
      );
    });

    it('preserves independent concurrent user scan flags during response hydration', async () => {
      const deferred = createDeferred<void>();
      const host = createMockHost({
        initialStorage: {
          userCache: {
            [SESSION_SLUG]: {
              [RESPONDER_LOWER]: {
                [NETWORK_ID]: {
                  lastBlockScanned: 5,
                  lastScanTimestamp: 5,
                  scanIncomplete: false,
                  sbtLastBlockScanned: 5,
                  data: {
                    sbts: [],
                    createdSurveys: [],
                    createdQuestions: [],
                    surveyResponses: [],
                    questionResponses: [],
                  },
                },
              },
            },
          },
        },
      });
      const controller = createSessionResponseHydrationController(host);
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          await deferred.promise;
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: 'response',
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
        },
      );

      const hydrationPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      await flushMicrotasks();
      const concurrentUserCache = host.getStored('userCache', SESSION_SLUG);
      cacheFixtureObject(readCacheFixture(concurrentUserCache, [RESPONDER_LOWER, NETWORK_ID]))['scanIncomplete'] = true;
      cacheFixtureObject(readCacheFixture(concurrentUserCache, [RESPONDER_LOWER, NETWORK_ID]))['sbtLastBlockScanned'] =
        50;
      host.setStored('userCache', SESSION_SLUG, concurrentUserCache);
      deferred.resolve();
      await hydrationPromise;

      const storedNode = readCacheFixture(host.getStored('userCache', SESSION_SLUG), [RESPONDER_LOWER, NETWORK_ID]);
      expect(readCacheFixture(storedNode, ['scanIncomplete'])).toBe(true);
      expect(readCacheFixture(storedNode, ['sbtLastBlockScanned'])).toBe(50);
      expect(readCacheFixture(storedNode, ['data', 'questionResponses'])).toEqual([
        expect.objectContaining({ questionId: QUESTION_ID_A, response: 'response' }),
      ]);
    });

    it('preserves a concurrent unorderable response over an older pending snapshot', async () => {
      const deferred = createDeferred<void>();
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: {
              [NETWORK_ID]: createQuestionCacheNetworkNode({
                questionResponses: {
                  [QUESTION_ID_A]: { [RESPONDER_LOWER]: 'older-local' },
                },
                questionResponsesMeta: {
                  [QUESTION_ID_A]: { [RESPONDER_LOWER]: { bn: 0, txi: 0, li: 0, ts: 0 } },
                },
              }),
            },
          },
          userCache: {
            [SESSION_SLUG]: {
              [RESPONDER_LOWER]: {
                [NETWORK_ID]: {
                  lastBlockScanned: 9,
                  lastScanTimestamp: 9,
                  data: {
                    sbts: [],
                    createdSurveys: [],
                    createdQuestions: [],
                    surveyResponses: [],
                    questionResponses: [
                      {
                        questionId: QUESTION_ID_A,
                        responder: RESPONDER_LOWER,
                        response: 'older-local',
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      });
      const controller = createSessionResponseHydrationController(host);
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          await deferred.promise;
          dataCb(
            {
              [QUESTION_ID_B]: [
                {
                  responder: RESPONDER,
                  response: 'ordered-new-response',
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
        },
      );

      const hydrationPromise = controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);
      await flushMicrotasks();
      const concurrent = host.getStored('questionsCache', SESSION_SLUG);
      cacheFixtureObject(readCacheFixture(concurrent, [NETWORK_ID, 'questionResponses', QUESTION_ID_A]))[
        RESPONDER_LOWER
      ] = 'concurrent-unorderable';
      host.setStored('questionsCache', SESSION_SLUG, concurrent);
      const concurrentUser = host.getStored('userCache', SESSION_SLUG);
      cacheFixtureObject(
        readCacheFixture(concurrentUser, [RESPONDER_LOWER, NETWORK_ID, 'data', 'questionResponses', 0]),
      )['response'] = 'concurrent-unorderable';
      host.setStored('userCache', SESSION_SLUG, concurrentUser);
      deferred.resolve();
      await hydrationPromise;

      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          NETWORK_ID,
          'questionResponses',
          QUESTION_ID_A,
          RESPONDER_LOWER,
        ]),
      ).toBe('concurrent-unorderable');
      expect(
        readCacheFixture(host.getStored('userCache', SESSION_SLUG), [
          RESPONDER_LOWER,
          NETWORK_ID,
          'data',
          'questionResponses',
          0,
          'response',
        ]),
      ).toBe('concurrent-unorderable');
    });

    it('marks response metadata from the general bucket as authoritative for legacy demo route reads', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const responsePayload = {
        type: 'binary',
        prompt: 'Historical demo response-backed prompt.',
        answer: { value: 'Unsure', encrypted: false },
      };

      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: responsePayload,
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
        },
      );

      await controller.fetchQuestionResponsesChunkedForGroup('');

      const storedNet = readCacheFixture(host.getStored('questionsCache', ''), [[NETWORK_ID, true]]);
      expect(
        readCacheFixture(storedNet, [
          ['questions', true],
          [QUESTION_ID_A, true],
        ]),
      ).toEqual(
        expect.objectContaining({
          id: QUESTION_ID_A,
          prompt: responsePayload.prompt,
          type: 'binary',
          questionType: 'binary',
          sessionSlug: '',
          sessionSlugExplicit: true,
          source: 'response-payload',
          __ceQuestionMetadataFromResponse: true,
        }),
      );
      expect(
        readCacheFixture(storedNet, [
          ['pendingQuestionMetadata', true],
          [QUESTION_ID_A, true],
        ]),
      ).toBeUndefined();
    });

    it('rejects and keeps responses unready when an atomic questionsCache write returns false', async () => {
      let partialFlushChecks = 0;
      let failedQuestionsWrites = 0;
      const host = createMockHost({
        shouldPersistWrite: ({ key, value }) => {
          const shouldFail =
            key === 'questionsCache' &&
            readCacheFixture(value, [
              [NETWORK_ID, true],
              ['questionResponsesLatestBlock', true],
            ]) === 12;
          if (shouldFail) failedQuestionsWrites += 1;
          return !shouldFail;
        },
      });
      const controller = createSessionResponseHydrationController(host);

      shouldFlushCoalescedRun.mockImplementation(({ force }) => {
        if (force) return true;
        partialFlushChecks += 1;
        return partialFlushChecks === 1;
      });
      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: 'persisted-chunk',
                  blockNumber: 10,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 100,
                },
              ],
            },
            10,
          );
          dataCb(
            {
              [QUESTION_ID_B]: [
                {
                  responder: RESPONDER,
                  response: 'failed-chunk',
                  blockNumber: 12,
                  transactionIndex: 0,
                  logIndex: 0,
                  timestamp: 101,
                },
              ],
            },
            12,
          );
        },
      );

      await expect(controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG)).rejects.toThrow(
        'Failed to persist questions cache',
      );

      expect(failedQuestionsWrites).toBeGreaterThanOrEqual(1);
      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: false,
        questionResponsesNonce: 0,
      });
      expect(resolvePersistedQuestionResponsesWatermark).not.toHaveBeenCalled();
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(10);
    });

    it('marks responses ready when chunk fetching rejects after emitting partial data', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementationOnce(
        async (mode, fromBlock, toBlock, progressCb, dataCb) => {
          dataCb(
            {
              [QUESTION_ID_A]: [
                {
                  responder: RESPONDER,
                  response: 'partial-before-error',
                  blockNumber: 12,
                  transactionIndex: 1,
                  logIndex: 0,
                  timestamp: 111,
                },
              ],
            },
            12,
          );
          throw new Error('partial failure');
        },
      );

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 1,
      });
      expect(resolvePersistedQuestionResponsesWatermark).toHaveBeenCalledWith({
        floorBlock: 9,
        processedToBlock: 12,
      });
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponsesLatestBlock', true],
        ]),
      ).toBe(12);
      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          [NETWORK_ID, true],
          ['questionResponses', true],
          [QUESTION_ID_A, true],
          [RESPONDER_LOWER, true],
        ]),
      ).toBe('partial-before-error');
    });

    it('sets isResponsesCacheReady true and bumps nonce on completion', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG);

      expect(host.getStateSnapshot()).toMatchObject({
        isResponsesCacheReady: true,
        questionResponsesNonce: 1,
      });
      expect(host.checkAllCachesReady).toHaveBeenCalledTimes(1);
    });

    it('notifies on background completion when notifyOnCompletion is set', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValueOnce({ fromBlock: 12, toBlock: 11 });

      await controller.fetchQuestionResponsesChunkedForGroup(SESSION_SLUG, {
        background: true,
        notifyOnCompletion: true,
      });

      expect(host.queueLocalRevisionUpdate).toHaveBeenCalledWith({
        needsQuestionResponsesNonce: true,
      });
      expect(host.setState).not.toHaveBeenCalled();
      expect(host.checkAllCachesReady).not.toHaveBeenCalled();
    });
  });

  describe('refreshQuestionResponses', () => {
    it("a targeted refresh of another session leaves the current load's readiness alone", async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const pendingWindow = createDeferred<BlockWindow>();
      contractScripts.getRelevantBlockWindowForFilter.mockReturnValueOnce(pendingWindow.promise);
      const current = controller.fetchQuestionResponsesChunkedForGroup('current');
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 12 });

      await controller.refreshQuestionResponses([QUESTION_ID_A], { slug: 'other', responder: RESPONDER_LOWER });
      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(false);

      pendingWindow.resolve({ fromBlock: 12, toBlock: 11 });
      await current;
      expect(host.getStateSnapshot().isResponsesCacheReady).toBe(true);
    });

    it.each([false, true])(
      'retries an incomplete chain scan on the next ordinary refresh (forceFull=%s)',
      async (forceFull) => {
        const host = createMockHost({
          initialStorage: {
            questionsCache: {
              [SESSION_SLUG]: {
                [NETWORK_ID]: createQuestionCacheNetworkNode({ questionResponsesLatestBlock: forceFull ? 12 : 0 }),
              },
            },
          },
        });
        contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 12 });
        let available = false;
        const payload = { sessionSlug: SESSION_SLUG, answer: 'recovered' };
        contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementation(
          async (_provider, _from, to, _onProgress, onPartialData) => {
            onPartialData(
              available
                ? {
                    [QUESTION_ID_A]: [
                      {
                        responder: RESPONDER_LOWER,
                        questionId: QUESTION_ID_A,
                        blockNumber: 7,
                        transactionIndex: 0,
                        logIndex: 0,
                        timestamp: 100,
                        response: payload,
                      },
                    ],
                  }
                : {},
              available ? to : 6,
            );
          },
        );
        const controller = createSessionResponseHydrationController(host);
        await controller.refreshQuestionResponses(null, { forceFull });
        expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[0]?.[1]).toBe(1);
        expect(
          readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
            NETWORK_ID,
            'questionResponsesLatestBlock',
          ]),
        ).toBe(6);

        available = true;
        contractScripts.getQuestionResponsesChunkedWithCallback.mockClear();
        await controller.refreshQuestionResponses();
        expect(contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls[0][1]).toBe(7);
        const network = readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [NETWORK_ID]);
        expect(readCacheFixture(network, ['questionResponses', QUESTION_ID_A, RESPONDER_LOWER])).toEqual(payload);
        expect(readCacheFixture(network, ['questionResponsesLatestBlock'])).toBe(12);
      },
    );

    it('rescans from the session start when a forced refresh follows a complete scan', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: {
              [NETWORK_ID]: createQuestionCacheNetworkNode({ questionResponsesLatestBlock: 12 }),
            },
          },
        },
      });
      const controller = createSessionResponseHydrationController(host);
      await controller.refreshQuestionResponses(null, { forceFull: true });
      expect(
        contractScripts.getQuestionResponsesChunkedWithCallback.mock.calls.map((call) => [call[1], call[2]]),
      ).toEqual([[10, 12]]);
    });

    it('falls back to full refresh when forceFull is true', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.refreshQuestionResponses([QUESTION_ID_A], {
        forceFull: true,
        responder: RESPONDER,
      });

      expect(host.setReadinessStateIfChanged).toHaveBeenCalledWith({
        isQuestionCacheReady: false,
        isResponsesCacheReady: false,
      });
      expect(contractScripts.getResponse).not.toHaveBeenCalled();
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(1);
    });

    it('falls back to full refresh when no responder is available', async () => {
      const host = createMockHost({ account: '' });
      const controller = createSessionResponseHydrationController(host);

      await controller.refreshQuestionResponses([QUESTION_ID_A]);

      expect(host.setReadinessStateIfChanged).toHaveBeenCalledWith({
        isQuestionCacheReady: false,
        isResponsesCacheReady: false,
      });
      expect(contractScripts.getResponse).not.toHaveBeenCalled();
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(1);
    });

    it('falls back to full refresh when no questionIds are provided', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      await controller.refreshQuestionResponses([]);

      expect(host.setReadinessStateIfChanged).toHaveBeenCalledWith({
        isQuestionCacheReady: false,
        isResponsesCacheReady: false,
      });
      expect(contractScripts.getResponse).not.toHaveBeenCalled();
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledTimes(1);
    });

    it('runs targeted refresh when canTarget conditions are met and bumps questionResponsesNonce', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);

      contractScripts.getResponse.mockResolvedValueOnce('targeted-answer');

      await controller.refreshQuestionResponses([QUESTION_ID_A], {
        responder: RESPONDER,
      });

      expect(contractScripts.getResponse).toHaveBeenCalledWith('none', RESPONDER_LOWER, QUESTION_ID_A, SESSION_SLUG);
      expect(contractScripts.getQuestionResponsesChunkedWithCallback).not.toHaveBeenCalled();
      expect(host.queueLocalRevisionUpdate).toHaveBeenCalledWith({
        needsQuestionResponsesNonce: true,
        checkAllCachesReady: true,
      });
      expect(host.getStateSnapshot()).toMatchObject({
        isQuestionCacheReady: true,
        isResponsesCacheReady: true,
      });
    });

    it('normalizes raw ids via ethers.utils.id, filters invalid hashes, and deduplicates mixed-case ids before targeted queries', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const upperCaseQuestionIdA = `0x${'A'.repeat(64)}`;
      cryptoUtils.hashIdentifier
        .mockReset()
        .mockImplementationOnce(() => {
          throw new Error('fallback to ethers.utils.id');
        })
        .mockReturnValueOnce('not-a-hex-hash')
        .mockImplementationOnce(() => {
          throw new Error('fallback to ethers.utils.id');
        });

      contractScripts.getResponse.mockImplementation(async (mode, responder, qId) => `response-for:${qId.slice(-4)}`);

      await controller.refreshQuestionResponses(
        [upperCaseQuestionIdA, QUESTION_ID_A, 'ab-topic-1', 'bad-id', 'ab-topic-1'],
        { responder: RESPONDER },
      );

      expect(cryptoUtils.hashIdentifier).toHaveBeenCalledWith('ab-topic-1');
      expect(cryptoUtils.hashIdentifier).toHaveBeenCalledWith('bad-id');
      expect(contractScripts.getResponse).toHaveBeenCalledTimes(2);
      const targetedQuestionIds = contractScripts.getResponse.mock.calls.map((args) => args[2]);
      expect(targetedQuestionIds[0]).toBe(QUESTION_ID_A);
      expect(targetedQuestionIds[1]).toMatch(/^0x[0-9a-f]{64}$/);
      expect(targetedQuestionIds[1]).not.toBe(QUESTION_ID_A);
      expect(targetedQuestionIds).not.toContain('not-a-hex-hash');
      expect(new Set(targetedQuestionIds).size).toBe(2);
    });

    it('writes updated responses to questionsCache and userCache', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const responseValue = { choice: 'A' };

      contractScripts.getResponse.mockResolvedValueOnce(responseValue);

      await controller.refreshQuestionResponses([QUESTION_ID_A], {
        responder: RESPONDER,
      });

      const storedQuestionsCache = host.getStored('questionsCache', SESSION_SLUG);
      const storedUserCache = host.getStored('userCache', SESSION_SLUG);
      const userResponses =
        readCacheFixture(storedUserCache, [
          [RESPONDER_LOWER, true],
          [NETWORK_ID, true],
          ['data', true],
          ['questionResponses', true],
        ]) || [];

      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['questionResponses', true],
          [QUESTION_ID_A, true],
          [RESPONDER_LOWER, true],
        ]),
      ).toEqual(responseValue);
      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['pendingQuestionMetadata', true],
          [QUESTION_ID_A, true],
        ]),
      ).toEqual(expect.objectContaining({ state: 'discovered-from-response' }));
      expect(
        readCacheFixture(storedQuestionsCache, [
          [NETWORK_ID, true],
          ['questions', true],
          [QUESTION_ID_A, true],
        ]),
      ).toBeUndefined();
      expect(userResponses).toContainEqual({
        questionId: QUESTION_ID_A,
        responder: RESPONDER_LOWER,
        response: responseValue,
        blockNumber: 0,
        transactionIndex: 0,
        logIndex: 0,
        timestamp: 0,
      });
    });

    it('preserves an ordered response written while a targeted RPC read is in flight', async () => {
      const responseDeferred = createDeferred<string>();
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      contractScripts.getResponse.mockReturnValueOnce(responseDeferred.promise);

      const refreshPromise = controller.refreshQuestionResponses([QUESTION_ID_A], {
        responder: RESPONDER,
      });
      await flushMicrotasks();
      host.setStored('questionsCache', SESSION_SLUG, {
        [NETWORK_ID]: createQuestionCacheNetworkNode({
          questionResponses: {
            [QUESTION_ID_A]: { [RESPONDER_LOWER]: 'concurrent-newer' },
          },
          questionResponsesMeta: {
            [QUESTION_ID_A]: {
              [RESPONDER_LOWER]: { bn: 15, txi: 1, li: 2, ts: 150 },
            },
          },
          questionResponsesLatestBlock: 15,
        }),
      });
      host.setStored('userCache', SESSION_SLUG, {
        [RESPONDER_LOWER]: {
          [NETWORK_ID]: {
            lastBlockScanned: 15,
            lastScanTimestamp: 15,
            data: {
              sbts: [],
              createdSurveys: [],
              createdQuestions: [],
              surveyResponses: [],
              questionResponses: [
                {
                  questionId: QUESTION_ID_A,
                  responder: RESPONDER_LOWER,
                  response: 'concurrent-newer',
                  blockNumber: 15,
                  transactionIndex: 1,
                  logIndex: 2,
                  timestamp: 150,
                },
              ],
            },
          },
        },
      });
      responseDeferred.resolve('stale-rpc-result');
      await refreshPromise;

      expect(
        readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [
          NETWORK_ID,
          'questionResponses',
          QUESTION_ID_A,
          RESPONDER_LOWER,
        ]),
      ).toBe('concurrent-newer');
      expect(
        readCacheFixture(host.getStored('userCache', SESSION_SLUG), [
          RESPONDER_LOWER,
          NETWORK_ID,
          'data',
          'questionResponses',
          0,
          'response',
        ]),
      ).toBe('concurrent-newer');
    });

    it('seeds provisional question metadata from targeted response refresh payloads', async () => {
      const host = createMockHost();
      const controller = createSessionResponseHydrationController(host);
      const responseValue = {
        type: 'binary',
        prompt: 'Open-source frontier AI models should be encouraged.',
        answer: { value: 'Unsure', encrypted: false },
      };

      contractScripts.getResponse.mockResolvedValueOnce(responseValue);

      await controller.refreshQuestionResponses([QUESTION_ID_A], {
        responder: RESPONDER,
      });

      const storedNet = readCacheFixture(host.getStored('questionsCache', SESSION_SLUG), [[NETWORK_ID, true]]);
      expect(
        readCacheFixture(storedNet, [
          ['questions', true],
          [QUESTION_ID_A, true],
        ]),
      ).toEqual(
        expect.objectContaining({
          id: QUESTION_ID_A,
          prompt: responseValue.prompt,
          type: 'binary',
          questionType: 'binary',
          sessionSlug: SESSION_SLUG,
          sessionSlugExplicit: true,
          source: 'response-payload',
          __ceQuestionMetadataFromResponse: true,
        }),
      );
      expect(
        readCacheFixture(storedNet, [
          ['pendingQuestionMetadata', true],
          [QUESTION_ID_A, true],
        ]),
      ).toBeUndefined();
      expect(
        readCacheFixture(storedNet, [
          ['questionResponses', true],
          [QUESTION_ID_A, true],
          [RESPONDER_LOWER, true],
        ]),
      ).toEqual(responseValue);
    });

    it('clamps legacy synthetic logIndex values', async () => {
      const host = createMockHost({
        initialStorage: {
          questionsCache: {
            [SESSION_SLUG]: {
              [NETWORK_ID]: createQuestionCacheNetworkNode({
                questionResponses: {
                  [QUESTION_ID_B]: {
                    [RESPONDER_LOWER]: 'stale-response',
                  },
                },
                questionResponsesMeta: {
                  [QUESTION_ID_B]: {
                    [RESPONDER_LOWER]: {
                      bn: 50,
                      txi: 4,
                      li: 1005,
                      ts: 99,
                    },
                  },
                },
              }),
            },
          },
        },
      });
      const controller = createSessionResponseHydrationController(host);

      contractScripts.getResponse.mockResolvedValueOnce('fresh-response');

      await controller.refreshQuestionResponses([QUESTION_ID_B], {
        responder: RESPONDER,
      });

      const storedQuestionsCache = host.getStored('questionsCache', SESSION_SLUG);
      const storedUserCache = host.getStored('userCache', SESSION_SLUG);
      const storedMeta = readCacheFixture(storedQuestionsCache, [
        [NETWORK_ID, true],
        ['questionResponsesMeta', true],
        [QUESTION_ID_B, true],
        [RESPONDER_LOWER, true],
      ]);
      const userEntry = readCacheFixture(storedUserCache, [
        [RESPONDER_LOWER, true],
        [NETWORK_ID, true],
        ['data', true],
        ['questionResponses', true],
        [0, true],
      ]);

      expect(storedMeta).toEqual({ bn: 0, txi: 0, li: 0, ts: 0 });
      expect(userEntry).toMatchObject({
        questionId: QUESTION_ID_B,
        responder: RESPONDER_LOWER,
        response: 'fresh-response',
        blockNumber: 0,
        transactionIndex: 0,
        logIndex: 0,
        timestamp: 0,
      });
    });
  });
});
