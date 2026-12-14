import { firstConfiguredProvider, type SignerFixture } from './web3.testUtils';
import { withMethodMocks } from './web3.testUtils';
import {
  fixtureRecord,
  presentFixture,
  returnedFixture,
  readFixturePath,
  optionalFixtureField,
  type WalletRequest,
  type ReceiptFixture,
  type WalletFixture,
  type ContractFixture,
} from './web3.testUtils';
import { partialEthers } from './web3.testUtils';
import { ethers } from 'ethers';
import { DEFAULT_CHAIN_ID } from '../../variables/appConfig.js';

jest.mock('../arweave/arweaveClient.js', () => ({
  arweaveClient: {
    uploadDataToArweave: jest.fn(),
    downloadDataFromArweave: jest.fn(),
  },
}));

jest.mock('../crypto/cryptography.js', () => ({
  cryptoUtils: {
    _getProvider: jest.fn((providerLike) => providerLike || null),
  },
}));

import {
  __sessionRegistryTestUtils,
  parseSessionRegistryMetadataUri,
  fetchSessionFromRegistry,
  loadSessionRegistryCache,
  registerSessionOnChain,
  refreshSessionRegistryFieldsCache,
  setResourceGatesOnChain,
  sessionRegistryStore,
  setSessionFieldsOnChain,
  SESSION_REGISTRY_CACHE_UPDATED_EVENT,
  updateSessionMetadataOnChain,
  upsertSessionRegistryCache,
  uploadSessionMetadata,
} from './sessionRegistry.js';
import { arweaveClient } from '../arweave/arweaveClient.js';
import { cryptoUtils } from '../crypto/cryptography.js';
import { getChainById, getDefaultGasPriceGwei, getSessionRegistryAddress } from '../../variables/chains.js';
import { upsertCachedSessionWorkerConfig } from '../session/sessionWorkerConfigCache.js';
import type { RegistryCache, RegistryConfig, RegistryGateSnapshot } from './contractScripts.types.js';

const TEST_SIGNER_ADDRESS = '0x00000000000000000000000000000000000000aa';
const CONFIGURED_REGISTRY_CHAIN_ID = DEFAULT_CHAIN_ID;
const CONFIGURED_REGISTRY_CHAIN_NAME =
  getChainById(CONFIGURED_REGISTRY_CHAIN_ID)?.name || `Chain ${CONFIGURED_REGISTRY_CHAIN_ID}`;

const sessionsOf = (cache: Partial<RegistryCache> | null) => presentFixture(presentFixture(cache).sessions);
const loadMetaOf = (cache: Partial<RegistryCache> | null) => presentFixture(presentFixture(cache).__loadMeta);
const registryOf = (config: RegistryConfig | null | undefined) => presentFixture(presentFixture(config).__registry);
const optionalFixturePath = (value: unknown, path: PropertyKey[]): unknown =>
  path.reduce<unknown>((current, key) => optionalFixtureField(current, key), value);

const installPublicRpcFeeMocks = ({
  feeData = {
    gasPrice: null,
    maxFeePerGas: ethers.BigNumber.from('3000000000'),
    maxPriorityFeePerGas: ethers.BigNumber.from('1000000000'),
  },
  gasPrice = null,
}: {
  feeData?: Partial<ethers.providers.FeeData> | Error | null;
  gasPrice?: ethers.BigNumberish | Error | null;
} = {}) => {
  const providerMock = {
    getFeeData: jest.fn(),
    getGasPrice: jest.fn(),
    getTransactionCount: jest.fn().mockResolvedValue(null),
  };
  if (feeData instanceof Error) {
    providerMock.getFeeData.mockRejectedValue(feeData);
  } else {
    providerMock.getFeeData.mockResolvedValue(feeData);
  }
  if (gasPrice instanceof Error) {
    providerMock.getGasPrice.mockRejectedValue(gasPrice);
  } else {
    providerMock.getGasPrice.mockResolvedValue(gasPrice);
  }
  jest.spyOn(partialEthers(ethers).providers, 'JsonRpcProvider').mockImplementation(function MockJsonRpcProvider() {
    return providerMock;
  });
  jest
    .spyOn(partialEthers(ethers).providers, 'FallbackProvider')
    .mockImplementation(function MockFallbackProvider(configs) {
      const first = configs?.[0];
      return (first && 'provider' in first ? presentFixture(first).provider : undefined) || providerMock;
    });
  return providerMock;
};

const makeWalletProvider = ({
  txHash = '0xtxhash',
  sendTxError = null,
}: { txHash?: string; sendTxError?: unknown } = {}) => ({
  request: jest.fn(async ({ method }: WalletRequest) => {
    if (method === 'eth_sendTransaction') {
      if (sendTxError) throw sendTxError;
      return txHash;
    }
    return null;
  }),
});

const installWeb3ProviderMock = ({
  signer,
  receipt = { status: 1, transactionHash: '0xtxhash' },
  network = { chainId: CONFIGURED_REGISTRY_CHAIN_ID },
}: {
  signer?: SignerFixture;
  receipt?: ReceiptFixture;
  network?: { chainId: number; name?: string };
} = {}) => {
  receipt.to ||= getSessionRegistryAddress(network.chainId);
  receipt.logs ||= ['SessionCreated', 'SessionMetadataUpdated'].map((event) => ({ address: receipt.to, event }));
  const providerMock = {
    getCode: jest.fn().mockResolvedValue('0x6000'),
    send: jest.fn().mockResolvedValue(ethers.utils.hexValue(network.chainId)),
    getSigner: () => signer,
    waitForTransaction: jest.fn().mockResolvedValue(receipt),
    getNetwork: jest.fn().mockResolvedValue(network),
  };
  jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
    return providerMock;
  });
  return providerMock;
};

const makeRegistryWriteContractMock = ({
  chainId = CONFIGURED_REGISTRY_CHAIN_ID,
  txData = '0xdeadbeef',
  methods = [],
}: { chainId?: number; txData?: string; methods?: string[] } = {}) => {
  const estimateGas: Record<string, jest.Mock> = {};
  const contract = withMethodMocks({
    address: getSessionRegistryAddress(chainId) || '0x1111111111111111111111111111111111111111',
    interface: {
      encodeFunctionData: jest.fn((..._args: Parameters<ethers.utils.Interface['encodeFunctionData']>) => txData),
      parseLog: jest.fn((entry: unknown) => ({ name: fixtureRecord(entry).event })),
    },
    estimateGas,
  });
  methods.forEach((method) => {
    contract[method] = jest.fn();
    contract.estimateGas[method] = jest.fn();
  });
  return contract;
};

const getLatestSendTxParams = (walletProvider: WalletFixture) => {
  const value =
    walletProvider.request.mock.calls.filter(([payload]) => payload?.method === 'eth_sendTransaction').at(-1)?.[0]
      ?.params?.[0] || null;
  return value === null ? null : fixtureRecord(value);
};

describe('sessionRegistry metadata upload', () => {
  beforeEach(() => {
    jest.mocked(arweaveClient.uploadDataToArweave).mockReset();
    jest.mocked(arweaveClient.uploadDataToArweave).mockResolvedValue('example_tx_id');
    jest.mocked(arweaveClient.downloadDataFromArweave).mockReset();
  });

  it('strips authoritative gate fields before Arweave upload', async () => {
    const metadata = {
      slug: 'demo',
      sessionName: 'Demo',
      sponsoredSbtAddress: '0x0000000000000000000000000000000000000001',
      sponsored: {
        defaultGateId: 'gate-1',
        gates: { 'gate-1': { sbtAddresses: ['0x0000000000000000000000000000000000000001'] } },
      },
    };

    await uploadSessionMetadata(metadata);

    expect(arweaveClient.uploadDataToArweave).toHaveBeenCalledTimes(1);
    const [payload, format] = jest.mocked(arweaveClient.uploadDataToArweave).mock.calls[0];
    expect(format).toBe('json');
    expect(payload.sponsored).toBeUndefined();
    expect(payload.sponsoredSbtAddress).toBeUndefined();

    // Original object is preserved for caller-side state.
    expect(metadata.sponsored).toBeDefined();
    expect(metadata.sponsoredSbtAddress).toBeDefined();
  });
});

describe('sessionRegistry metadata reads', () => {
  beforeEach(() => {
    jest.mocked(arweaveClient.downloadDataFromArweave).mockReset();
  });

  it('leaves session metadata preflight policy to the arweave resolver', async () => {
    const txId = 'YWNXjJUfKtOUN56pL_U4HxTv2dYfZORfBFAtZpc7q5g';
    jest.mocked(arweaveClient.downloadDataFromArweave).mockResolvedValue(
      JSON.stringify({
        slug: 'edge',
        sessionName: 'Edge',
      }),
    );

    const metadata = await __sessionRegistryTestUtils.fetchMetadataFromArweave(`ar://${txId}`, {
      caller: 'unit-test',
      slug: 'edge',
      chainId: 84532,
    });

    expect(metadata).toEqual({
      slug: 'edge',
      sessionName: 'Edge',
    });
    const [, arweaveOpts] = jest.mocked(arweaveClient.downloadDataFromArweave).mock.calls[0];
    expect(arweaveClient.downloadDataFromArweave).toHaveBeenCalledTimes(1);
    expect(arweaveClient.downloadDataFromArweave).toHaveBeenCalledWith(txId, expect.any(Object));
    expect(arweaveOpts).toEqual(
      expect.objectContaining({
        debugContext: expect.objectContaining({
          category: 'session_registry_metadata',
          caller: 'unit-test',
          slug: 'edge',
          chainId: 84532,
        }),
      }),
    );
    expect(arweaveOpts).not.toHaveProperty('disableExistencePrecheck');
    expect(arweaveOpts).not.toHaveProperty('preflightTxExistence');
  });
});

describe('sessionRegistry metadata uri parsing', () => {
  it('parses base64 data JSON metadata URIs', () => {
    const payload = {
      slug: 'codex-ui-refresh-check-27-feb-2026-11-05-am',
      contracts: { sbtFactory: { address: '0x538A48BC439A36D2A86e63114DCD9c429d2ddEcA', chainId: 84532 } },
      blockLimits: { start: 38223630, end: null },
    };
    const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
    expect(parseSessionRegistryMetadataUri(uri)).toEqual(payload);
  });

  it('parses URL-encoded data JSON metadata URIs', () => {
    const payload = { slug: 'demo-encoded', networkChainId: 84532 };
    const uri = `data:application/json,${encodeURIComponent(JSON.stringify(payload))}`;
    expect(parseSessionRegistryMetadataUri(uri)).toEqual(payload);
  });
});

describe('sessionRegistry cache notifications', () => {
  afterEach(() => {
    try {
      localStorage.removeItem('dg:sessionRegistryCache:v1');
    } catch (_) {}
  });

  it('dispatches cache update event after upserting session config', () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');

    upsertSessionRegistryCache({
      config: {
        slug: 'event-test',
        __registry: {
          registryChainId: 84532,
          sessionIdHex: '0x00000000000000000000000000000001',
        },
      },
    });

    expect(dispatchSpy).toHaveBeenCalled();
    const eventArg = dispatchSpy.mock.calls[dispatchSpy.mock.calls.length - 1]?.[0];
    expect(eventArg?.type).toBe(SESSION_REGISTRY_CACHE_UPDATED_EVENT);

    dispatchSpy.mockRestore();
  });
});

describe('loadSessionRegistryCache persistence', () => {
  afterEach(() => {
    try {
      localStorage.removeItem('dg:sessionRegistryCache:v1');
    } catch (_) {}
    jest.restoreAllMocks();
  });

  it('persists __hadLoadErrors when registry RPC loading fails', async () => {
    const walletProvider = { request: jest.fn() };
    const contractMock = {
      getSessionCount: jest.fn().mockRejectedValue(new Error('registry rpc failed')),
    };
    jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
      return {
        getNetwork: jest.fn().mockResolvedValue({ chainId: CONFIGURED_REGISTRY_CHAIN_ID }),
      };
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const { loadSessionRegistryCache } =
      jest.requireActual<typeof import('./sessionRegistry.js')>('./sessionRegistry.js');
    await loadSessionRegistryCache({
      chainIds: [CONFIGURED_REGISTRY_CHAIN_ID],
      providerLike: walletProvider,
      force: true,
    });

    const persisted = JSON.parse(localStorage.getItem('dg:sessionRegistryCache:v1') || 'null');
    expect(persisted).toEqual(
      expect.objectContaining({
        __hadLoadErrors: true,
        chains: {},
        sessions: {},
        groups: {},
        sessionsById: {},
      }),
    );
    expect(contractMock.getSessionCount).toHaveBeenCalledTimes(1);
  });

  it('keeps same-chain stale entries on refresh errors without reviving other chains', async () => {
    upsertSessionRegistryCache({
      config: {
        slug: 'op-session',
        sessionName: 'OP Session',
        networkChainId: CONFIGURED_REGISTRY_CHAIN_ID,
        __registry: {
          registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
          sessionIdHex: '0x00000000000000000000000000000011',
        },
      },
    });
    upsertSessionRegistryCache({
      config: {
        slug: 'base-session',
        sessionName: 'Base Session',
        networkChainId: 84532,
        __registry: {
          registryChainId: 84532,
          sessionIdHex: '0x00000000000000000000000000000022',
        },
      },
    });

    const walletProvider = { request: jest.fn() };
    const contractMock = {
      getSessionCount: jest.fn().mockRejectedValue(new Error('registry rpc failed')),
    };
    jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
      return {
        getNetwork: jest.fn().mockResolvedValue({ chainId: CONFIGURED_REGISTRY_CHAIN_ID }),
      };
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const { loadSessionRegistryCache } =
      jest.requireActual<typeof import('./sessionRegistry.js')>('./sessionRegistry.js');
    await loadSessionRegistryCache({
      chainIds: [CONFIGURED_REGISTRY_CHAIN_ID],
      providerLike: walletProvider,
      force: true,
    });

    const persisted = JSON.parse(localStorage.getItem('dg:sessionRegistryCache:v1') || 'null');
    expect(Object.keys(persisted.sessions || {})).toEqual(['op-session']);
    expect(persisted.sessions['op-session']?.__registry?.registryChainId).toBe(CONFIGURED_REGISTRY_CHAIN_ID);
    expect(persisted.sessions['base-session']).toBeUndefined();
    expect(Object.keys(persisted.chains || {})).toEqual([String(CONFIGURED_REGISTRY_CHAIN_ID)]);
    expect(contractMock.getSessionCount).toHaveBeenCalledTimes(1);
  });

  it('loads requested session slugs without enumerating the full registry', async () => {
    upsertSessionRegistryCache({
      config: {
        slug: 'cached-session',
        networkChainId: CONFIGURED_REGISTRY_CHAIN_ID,
        __registry: {
          registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
          sessionIdHex: '0x00000000000000000000000000000044',
        },
      },
    });
    const contractMock = {
      getSessionCount: jest.fn(),
      getSessionSlugByIndex: jest.fn(),
      getSessionBySlug: jest.fn(async (_slug: unknown) => [
        'demo-1',
        CONFIGURED_REGISTRY_CHAIN_ID,
        '',
        '',
        TEST_SIGNER_ADDRESS,
        1,
        2,
        '0x00000000000000000000000000000055',
      ]),
      getResourceGate: jest.fn(async () => [[], 0, 0, 0]),
      getSessionFields: jest.fn(async (_slug: unknown, keys: string[]) =>
        keys.map((key: string) => (key === 'corsWorkerUrl' ? 'https://demo-1-worker.example' : '')),
      ),
    };
    jest.spyOn(partialEthers(ethers).providers, 'JsonRpcProvider').mockImplementation(function MockJsonRpcProvider() {
      return { send: jest.fn() };
    });
    jest
      .spyOn(partialEthers(ethers).providers, 'FallbackProvider')
      .mockImplementation(function MockFallbackProvider(configs) {
        return firstConfiguredProvider(configs) || { send: jest.fn() };
      });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const { loadSessionRegistryCache } =
      jest.requireActual<typeof import('./sessionRegistry.js')>('./sessionRegistry.js');
    const cache = await loadSessionRegistryCache({
      chainIds: [CONFIGURED_REGISTRY_CHAIN_ID],
      slugs: ['demo-1'],
      force: true,
    });

    expect(contractMock.getSessionCount).not.toHaveBeenCalled();
    expect(contractMock.getSessionSlugByIndex).not.toHaveBeenCalled();
    expect(contractMock.getSessionBySlug).toHaveBeenCalledTimes(1);
    expect(contractMock.getSessionBySlug).toHaveBeenCalledWith('demo-1');
    expect(sessionsOf(cache)['demo-1']).toEqual(
      expect.objectContaining({ corsWorkerUrl: 'https://demo-1-worker.example' }),
    );
    expect(sessionsOf(cache)['demo-1']?.__registry?.createdAt).toBe(1);
    expect(sessionsOf(cache)['cached-session']).toBeDefined();
  });
});

describe('sessionRegistryStore worker config overlay', () => {
  afterEach(() => {
    try {
      localStorage.removeItem('dg:sessionRegistryCache:v1');
    } catch (_) {}
    try {
      localStorage.removeItem('ce:sessionWorkerConfigCache:v1');
    } catch (_) {}
  });

  it('prefers cached worker config over the registry mirror for slug and id lookups', () => {
    upsertSessionRegistryCache({
      config: {
        slug: 'edge',
        sessionName: 'Edge',
        corsWorkerUrl: 'https://registry-mirror.example',
        __registry: {
          registryChainId: 84532,
          sessionIdHex: '0x00000000000000000000000000000001',
        },
      },
    });
    upsertCachedSessionWorkerConfig({
      slug: 'edge',
      config: {
        corsWorkerUrl: 'https://worker-kv-cache.example',
      },
    });

    expect(sessionRegistryStore.getSessionConfig('edge')).toEqual(
      expect.objectContaining({
        slug: 'edge',
        corsWorkerUrl: 'https://worker-kv-cache.example',
      }),
    );
    expect(sessionRegistryStore.getSessionConfigById('0x00000000000000000000000000000001')).toEqual(
      expect.objectContaining({
        slug: 'edge',
        corsWorkerUrl: 'https://worker-kv-cache.example',
      }),
    );
    expect(sessionRegistryStore.getAllSessionEntries()).toEqual([
      [
        'edge',
        expect.objectContaining({
          slug: 'edge',
          corsWorkerUrl: 'https://worker-kv-cache.example',
        }),
      ],
    ]);
  });
});

describe('refreshSessionRegistryFieldsCache', () => {
  afterEach(() => {
    try {
      localStorage.removeItem('dg:sessionRegistryCache:v1');
    } catch (_) {}
    jest.restoreAllMocks();
  });

  it('updates worker fields without clearing cached metadata or gates', async () => {
    jest.mocked(arweaveClient.downloadDataFromArweave).mockClear();
    const sessionIdHex = '0x00000000000000000000000000000033';
    const txGasGate: RegistryGateSnapshot = {
      lookupStatus: 'ok',
      sbtAddresses: ['0x2222222222222222222222222222222222222222'],
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      mode: 'any',
      perMemberLimit: null,
    };
    upsertSessionRegistryCache({
      config: {
        slug: 'demo-1',
        sessionName: 'Demo Session',
        networkChainId: CONFIGURED_REGISTRY_CHAIN_ID,
        __registry: {
          registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
          sessionIdHex,
          metadata: { sessionName: 'Demo Session' },
          metadataURI: 'ar://metadata-tx',
          encryptedMetadataURI: '',
          gatesByResource: {
            txGas: txGasGate,
          },
          fields: {
            sponsored_faucet: '0',
          },
        },
      },
    });

    jest.spyOn(partialEthers(ethers).providers, 'JsonRpcProvider').mockImplementation(function MockJsonRpcProvider() {
      return { send: jest.fn() };
    });
    jest
      .spyOn(partialEthers(ethers).providers, 'FallbackProvider')
      .mockImplementation(function MockFallbackProvider(configs) {
        return firstConfiguredProvider(configs) || { send: jest.fn() };
      });
    const contractMock = {
      getSessionById: jest.fn().mockResolvedValue(null),
      getSessionBySlug: jest
        .fn()
        .mockResolvedValue([
          'demo-1',
          CONFIGURED_REGISTRY_CHAIN_ID,
          'ar://metadata-tx',
          '',
          TEST_SIGNER_ADDRESS,
          1,
          2,
          sessionIdHex,
        ]),
      getSessionFields: jest.fn(async (_slug: unknown, keys: string[]) =>
        keys.map(
          (key) =>
            ({
              corsWorkerUrl: 'https://demo-worker.example',
              sponsored_faucet: 'true',
            })[key] || '',
        ),
      ),
    };
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const refreshed = await refreshSessionRegistryFieldsCache({
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'demo-1',
    });

    expect(arweaveClient.downloadDataFromArweave).not.toHaveBeenCalled();
    expect(contractMock.getSessionBySlug).toHaveBeenCalledWith('demo-1');
    expect(contractMock.getSessionFields).toHaveBeenCalledWith(
      'demo-1',
      expect.arrayContaining(['corsWorkerUrl', 'sponsored_faucet']),
    );
    expect(refreshed).toEqual(
      expect.objectContaining({
        slug: 'demo-1',
        sessionName: 'Demo Session',
        corsWorkerUrl: 'https://demo-worker.example',
        sponsoredKeys: expect.objectContaining({
          faucet: true,
        }),
      }),
    );
    expect(presentFixture(registryOf(refreshed).gatesByResource).txGas).toEqual(txGasGate);
    expect(registryOf(refreshed).fields).toEqual(
      expect.objectContaining({
        corsWorkerUrl: 'https://demo-worker.example',
        sponsored_faucet: 'true',
      }),
    );
    expect(sessionRegistryStore.getSessionConfig('demo-1')).toEqual(
      expect.objectContaining({
        corsWorkerUrl: 'https://demo-worker.example',
        sessionName: 'Demo Session',
      }),
    );
  });
});

describe('targeted registry field clear semantics', () => {
  afterEach(() => {
    localStorage.removeItem('dg:sessionRegistryCache:v1');
    jest.restoreAllMocks();
    jest.mocked(arweaveClient.downloadDataFromArweave).mockReset();
  });

  const fixture = async ({ batch = true, fallback = false, cacheMetadata = true } = {}) => {
    const metadata = {
      sessionName: 'Synthetic field refresh',
      sessionInfo: 'Retain metadata and gate context.',
      ...(fallback
        ? {
            corsWorkerUrl: 'https://metadata-worker.example',
            rpc: { providers: { path: { rpcUrl: 'https://metadata-rpc.example' } } },
            sponsoredKeys: { faucet: false },
          }
        : {}),
    };
    const fields: Record<string, string> = {
      corsWorkerUrl: 'https://field-worker.example',
      rpcUrl: 'https://field-rpc.example',
      sponsored_faucet: 'true',
      sponsored_ai: 'false',
    };
    const failures = new Set();
    const tx = 'M'.repeat(43);
    jest.mocked(arweaveClient.downloadDataFromArweave).mockResolvedValue(JSON.stringify(metadata));
    installPublicRpcFeeMocks();
    const contract = {
      getSessionBySlug: jest
        .fn()
        .mockResolvedValue([
          'field-refresh',
          CONFIGURED_REGISTRY_CHAIN_ID,
          `ar://${tx}`,
          '',
          TEST_SIGNER_ADDRESS,
          1,
          2,
          '0x' + '34'.repeat(16),
        ]),
      getResourceGate: jest.fn().mockResolvedValue([[], 0, 0, 0]),
      ...(batch
        ? {
            getSessionFields: jest.fn(async (_slug: unknown, keys: string[]) =>
              keys.map((key: string) => fields[key] || ''),
            ),
          }
        : {}),
      getSessionField: jest.fn(async (_slug: unknown, key: string) => {
        if (failures.has(key)) throw new Error('Synthetic field read failure');
        return fields[key] || '';
      }),
    };
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contract;
    });
    const full = () => fetchSessionFromRegistry({ chainId: CONFIGURED_REGISTRY_CHAIN_ID, slug: 'field-refresh' });
    const initial = presentFixture(await full());
    if (!cacheMetadata) delete registryOf(initial).metadata;
    upsertSessionRegistryCache({ config: initial });
    jest.mocked(arweaveClient.downloadDataFromArweave).mockClear();
    return {
      fields,
      failures,
      contract,
      full,
      initial,
      refresh: (fieldKeys?: string[]) =>
        refreshSessionRegistryFieldsCache({ chainId: CONFIGURED_REGISTRY_CHAIN_ID, slug: 'field-refresh', fieldKeys }),
    };
  };

  it.each([true, false])(
    'cleared Worker, RPC and sponsorship overrides equal a full fetch (batch=%s)',
    async (batch) => {
      const f = await fixture({ batch });
      for (const key of ['corsWorkerUrl', 'rpcUrl', 'sponsored_faucet']) f.fields[key] = '';
      const refreshed = await f.refresh();
      expect(presentFixture(refreshed).corsWorkerUrl).toBeUndefined();
      expect(optionalFixturePath(presentFixture(refreshed), ['rpc', 'providers', 'path', 'rpcUrl'])).toBeUndefined();
      expect(optionalFixturePath(presentFixture(refreshed), ['sponsoredKeys', 'faucet'])).toBeUndefined();
      for (const key of ['corsWorkerUrl', 'rpcUrl', 'sponsored_faucet'])
        expect(registryOf(refreshed).fields).not.toHaveProperty(key);
      expect(refreshed).toEqual(await f.full());
    },
  );

  it.each([true, false])(
    'a cleared override restores metadata without retaining stale nested values (cached metadata=%s)',
    async (cacheMetadata) => {
      const f = await fixture({ fallback: true, cacheMetadata });
      for (const key of ['corsWorkerUrl', 'rpcUrl', 'sponsored_faucet']) f.fields[key] = '';
      const refreshed = await f.refresh();
      expect(presentFixture(refreshed).corsWorkerUrl).toBe('https://metadata-worker.example');
      expect(readFixturePath(presentFixture(refreshed), ['rpc', 'providers', 'path', 'rpcUrl'])).toBe(
        'https://metadata-rpc.example',
      );
      expect(readFixturePath(presentFixture(refreshed), ['sponsoredKeys', 'faucet'])).toBe(false);
      expect(arweaveClient.downloadDataFromArweave).toHaveBeenCalledTimes(cacheMetadata ? 0 : 1);
      expect(refreshed).toEqual(await f.full());
    },
  );

  it('leaves unrequested fields alone and keeps a previous value after a failed read', async () => {
    const f = await fixture({ batch: false });
    f.fields.corsWorkerUrl = '';
    f.fields.rpcUrl = 'https://unrequested-rpc.example';
    f.fields.sponsored_faucet = '';
    f.failures.add('sponsored_faucet');
    const refreshed = await f.refresh(['corsWorkerUrl', 'sponsored_faucet']);
    expect(presentFixture(refreshed).corsWorkerUrl).toBeUndefined();
    expect(readFixturePath(presentFixture(refreshed), ['rpc', 'providers', 'path', 'rpcUrl'])).toBe(
      'https://field-rpc.example',
    );
    expect(readFixturePath(presentFixture(refreshed), ['sponsoredKeys', 'faucet'])).toBe(true);
    expect(registryOf(refreshed).fields).toEqual({
      rpcUrl: 'https://field-rpc.example',
      sponsored_faucet: 'true',
      sponsored_ai: 'false',
    });
    expect(presentFixture(refreshed).sessionName).toBe(f.initial.sessionName);
    expect(registryOf(refreshed).gatesByResource).toEqual(registryOf(f.initial).gatesByResource);
  });

  it('keeps missing batch results distinct from successful empty field reads', async () => {
    const f = await fixture();
    presentFixture(f.contract.getSessionFields).mockResolvedValue(['']);
    const refreshed = await f.refresh(['corsWorkerUrl', 'rpcUrl']);
    expect(presentFixture(refreshed).corsWorkerUrl).toBeUndefined();
    expect(readFixturePath(presentFixture(refreshed), ['rpc', 'providers', 'path', 'rpcUrl'])).toBe(
      'https://field-rpc.example',
    );
    expect(presentFixture(registryOf(refreshed).fields).rpcUrl).toBe('https://field-rpc.example');
  });
});

describe('targeted registry refresh when the metadata cannot load', () => {
  const CUSTOM_SURVEYS = '0x' + '5'.repeat(40);
  const metadata = {
    sessionName: 'Synthetic outage session',
    corsWorkerUrl: 'https://metadata-worker.example',
    interviewMode: true,
    contracts: { surveys: { address: CUSTOM_SURVEYS, chainId: CONFIGURED_REGISTRY_CHAIN_ID } },
  };

  afterEach(() => {
    localStorage.removeItem('dg:sessionRegistryCache:v1');
    localStorage.removeItem('ce:sessionWorkerConfigCache:v1');
    jest.restoreAllMocks();
    jest.mocked(arweaveClient.downloadDataFromArweave).mockReset();
  });

  const fixture = async ({ keepDocument }: { keepDocument: boolean }) => {
    const record = { metadataURI: `ar://${'M'.repeat(43)}`, encryptedMetadataURI: '' };
    const fields: Record<string, string> = { rpcUrl: 'https://old-rpc.example' };
    jest.mocked(arweaveClient.downloadDataFromArweave).mockResolvedValue(JSON.stringify(metadata));
    installPublicRpcFeeMocks();
    const contract = {
      getSessionBySlug: jest.fn(async (_slug: unknown) => [
        'outage',
        CONFIGURED_REGISTRY_CHAIN_ID,
        record.metadataURI,
        record.encryptedMetadataURI,
        TEST_SIGNER_ADDRESS,
        1,
        2,
        '0x' + '36'.repeat(16),
      ]),
      getResourceGate: jest.fn().mockResolvedValue([[], 0, 0, 0]),
      getSessionFields: jest.fn(async (_slug: unknown, keys: string[]) => keys.map((key: string) => fields[key] || '')),
    };
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contract;
    });
    const full = () => fetchSessionFromRegistry({ chainId: CONFIGURED_REGISTRY_CHAIN_ID, slug: 'outage' });
    const initial = presentFixture(await full());
    // An entry saved before cached entries kept their metadata document.
    if (!keepDocument) delete registryOf(initial).metadata;
    upsertSessionRegistryCache({ config: initial });
    fields.rpcUrl = 'https://new-rpc.example';
    jest.mocked(arweaveClient.downloadDataFromArweave).mockReset();
    jest.mocked(arweaveClient.downloadDataFromArweave).mockRejectedValue(new Error('Synthetic gateway outage'));
    return {
      record,
      full,
      refresh: () =>
        refreshSessionRegistryFieldsCache({
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: 'outage',
          fieldKeys: ['rpcUrl'],
        }),
    };
  };

  const expectLastUsableCopy = (config: unknown) => {
    expect(readFixturePath(config, ['rpc', 'providers', 'path', 'rpcUrl'])).toBe('https://new-rpc.example');
    expect(config).toMatchObject({
      sessionName: 'Synthetic outage session',
      corsWorkerUrl: 'https://metadata-worker.example',
      interviewMode: true,
    });
    expect(readFixturePath(config, ['contracts', 'surveys', 'address'])).toBe(CUSTOM_SURVEYS);
    // The copy isn't the record's document, so the next refresh loads that again.
    expect(readFixturePath(config, ['__registry'])).toMatchObject({ metadata: null, metadataLoadState: 'unavailable' });
  };

  it.each([
    ['an outage, for an entry saved without its document', { keepDocument: false }, () => {}],
    [
      'an outage, after the record moved to new metadata',
      { keepDocument: true },
      (f: Awaited<ReturnType<typeof fixture>>) => {
        f.record.metadataURI = `ar://${'N'.repeat(43)}`;
      },
    ],
    [
      'encrypted metadata without a key',
      { keepDocument: true },
      (f: Awaited<ReturnType<typeof fixture>>) => {
        f.record.metadataURI = '';
        f.record.encryptedMetadataURI = `ar://${'E'.repeat(43)}`;
        jest
          .mocked(arweaveClient.downloadDataFromArweave)
          .mockResolvedValue(JSON.stringify({ ciphertext: 'synthetic' }));
      },
    ],
  ])('keeps the last usable copy after %s', async (_label, options, change) => {
    const f = await fixture(options);
    change(f);
    const refreshed = await f.refresh();
    expectLastUsableCopy(refreshed);
    expectLastUsableCopy(sessionsOf(sessionRegistryStore.readCache()).outage);
  });

  it('rebuilds from the cached entry, not its Worker config overlay, then reloads the document', async () => {
    const f = await fixture({ keepDocument: false });
    upsertCachedSessionWorkerConfig({
      slug: 'outage',
      config: { corsWorkerUrl: 'https://worker-kv-cache.example' },
    });
    expect(presentFixture(sessionRegistryStore.getSessionConfig('outage')).corsWorkerUrl).toBe(
      'https://worker-kv-cache.example',
    );
    await f.refresh();
    expectLastUsableCopy(sessionsOf(sessionRegistryStore.readCache()).outage);
    jest.mocked(arweaveClient.downloadDataFromArweave).mockReset();
    jest.mocked(arweaveClient.downloadDataFromArweave).mockResolvedValue(JSON.stringify(metadata));
    const recovered = await f.refresh();
    expect(arweaveClient.downloadDataFromArweave).toHaveBeenCalledTimes(1);
    expect(presentFixture(recovered).__registry).toMatchObject({ metadata, metadataLoadState: 'loaded' });
    expect(recovered).toEqual(await f.full());
  });

  const listOutage = () =>
    loadSessionRegistryCache({ chainIds: [CONFIGURED_REGISTRY_CHAIN_ID], slugs: ['outage'], force: true });

  it.each([
    ['a single-session read', (f: Awaited<ReturnType<typeof fixture>>) => f.full()],
    ['a registry listing', async () => sessionsOf(await listOutage()).outage],
  ])('keeps the last usable copy through repeated failures of %s', async (_label, load) => {
    const f = await fixture({ keepDocument: true });
    const first = await load(f);
    expectLastUsableCopy(first);
    upsertSessionRegistryCache({ config: first });
    expectLastUsableCopy(await load(f));
  });

  it('reports an unreadable document on its row, not as a listing error', async () => {
    await fixture({ keepDocument: true });
    const listing = await listOutage();
    expect(loadMetaOf(listing).hadLoadErrors).toBe(false);
    expect(presentFixture(sessionRegistryStore.readCache()).__hadLoadErrors).toBe(false);
    expectLastUsableCopy(sessionsOf(listing).outage);
  });
});

describe('registerSessionOnChain registry address override', () => {
  it('uses explicit registryAddress when chain defaults are missing', async () => {
    await expect(
      registerSessionOnChain({
        chainId: 8453,
        registryAddress: '0x1111111111111111111111111111111111111111',
        slug: 'override-test',
        sessionId: '0x11111111111111111111111111111111',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow(
      /SessionRegistry at 0x1111111111111111111111111111111111111111 does not support sessionId\.|Wallet provider not available\./,
    );
  });

  it('still fails when neither chain default nor override is set', async () => {
    await expect(
      registerSessionOnChain({
        chainId: 8453,
        slug: 'missing-registry',
        sessionId: '0x11111111111111111111111111111111',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow('Session registry address not configured for this chain.');
  });
});

describe('registerSessionOnChain duplicate guards', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects unsafe registry slugs before resolving a wallet provider', async () => {
    jest.mocked(cryptoUtils._getProvider).mockClear();
    const contractSpy = jest.spyOn(partialEthers(ethers), 'Contract');

    await expect(
      registerSessionOnChain({
        providerLike: makeWalletProvider(),
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'Team A!',
        sessionId: '0x11111111111111111111111111111111',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow('Session slugs must use lowercase letters, numbers, "_" or "-".');

    expect(cryptoUtils._getProvider).not.toHaveBeenCalled();
    expect(contractSpy).not.toHaveBeenCalled();
  });

  it('normalizes registry slugs before duplicate checks', async () => {
    const walletProvider = makeWalletProvider();
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const contractMock = {
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(true),
      createSession: jest.fn(),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    installWeb3ProviderMock({ signer });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: ' Team_A-1 ',
        sessionId: '0x11111111111111111111111111111112',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow('Session slug "team_a-1" is already registered on-chain.');

    expect(contractMock.sessionExists).toHaveBeenCalledWith('team_a-1');
    expect(contractMock.createSession).not.toHaveBeenCalled();
  });

  it.each([
    [
      'setSessionFieldsOnChain',
      () =>
        setSessionFieldsOnChain({
          providerLike: makeWalletProvider(),
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: '__proto__',
          fields: { corsWorkerUrl: 'https://worker.example' },
        }),
    ],
    [
      'updateSessionMetadataOnChain',
      () =>
        updateSessionMetadataOnChain({
          providerLike: makeWalletProvider(),
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: '__proto__',
          metadataURI: 'ar://new-metadata',
          encryptedMetadataURI: '',
        }),
    ],
    [
      'setResourceGatesOnChain',
      () =>
        setResourceGatesOnChain({
          providerLike: makeWalletProvider(),
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: '__proto__',
          gates: [
            {
              resourceKey: 'default',
              sbtAddresses: ['0x0000000000000000000000000000000000000002'],
              chainId: CONFIGURED_REGISTRY_CHAIN_ID,
              mode: 0,
              perMemberLimit: 0,
            },
          ],
        }),
    ],
  ])('rejects unsafe registry slugs in %s before resolving a wallet provider', async (_name, runWrite) => {
    jest.mocked(cryptoUtils._getProvider).mockClear();
    const contractSpy = jest.spyOn(partialEthers(ethers), 'Contract');

    await expect(runWrite()).rejects.toThrow('This session slug is reserved.');

    expect(cryptoUtils._getProvider).not.toHaveBeenCalled();
    expect(contractSpy).not.toHaveBeenCalled();
  });

  it('throws a clear error when the connected wallet is on a different chain than the registry write target', async () => {
    const walletProvider = { request: jest.fn() };
    const signer = {
      provider: {
        getNetwork: jest.fn().mockResolvedValue({ chainId: 8453 }),
      },
    };
    const contractMock = {
      sessionIdExists: jest.fn(),
      createSession: jest.fn(),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
      return {
        getSigner: () => signer,
      };
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'wrong-wallet-network',
        sessionId: '0x11111111111111111111111111111111',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow(
      `Connected wallet is on Base (8453), but session registry writes require ${CONFIGURED_REGISTRY_CHAIN_NAME} (${CONFIGURED_REGISTRY_CHAIN_ID}). Switch the wallet network and retry.`,
    );

    expect(contractMock.sessionIdExists).not.toHaveBeenCalled();
    expect(contractMock.createSession).not.toHaveBeenCalled();
  });

  it('fails closed when the connected wallet chain cannot be verified before a registry write', async () => {
    const walletProvider = makeWalletProvider();
    const signer = {
      provider: {
        getNetwork: jest.fn().mockRejectedValue(new Error('wallet chain unavailable')),
      },
      getChainId: jest.fn().mockRejectedValue(new Error('signer chain unavailable')),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
      return {
        getSigner: () => signer,
        getNetwork: jest.fn().mockRejectedValue(new Error('provider chain unavailable')),
      };
    });
    const contractSpy = jest.spyOn(partialEthers(ethers), 'Contract');

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'unknown-wallet-network',
        sessionId: '0x11111111111111111111111111111113',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow(
      `Unable to verify the connected wallet chain. Session registry writes require ${CONFIGURED_REGISTRY_CHAIN_NAME} (${CONFIGURED_REGISTRY_CHAIN_ID}). Switch the wallet network and retry.`,
    );

    expect(contractSpy).not.toHaveBeenCalled();
    expect(walletProvider.request).not.toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_sendTransaction',
      }),
    );
  });

  it.each([
    [
      'setSessionFieldsOnChain',
      () =>
        setSessionFieldsOnChain({
          providerLike: makeWalletProvider(),
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: 'wrong-wallet-network',
          fields: { corsWorkerUrl: 'https://worker.example' },
        }),
    ],
    [
      'updateSessionMetadataOnChain',
      () =>
        updateSessionMetadataOnChain({
          providerLike: makeWalletProvider(),
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: 'wrong-wallet-network',
          metadataURI: 'ar://new-metadata',
          encryptedMetadataURI: '',
        }),
    ],
    [
      'setResourceGatesOnChain',
      () =>
        setResourceGatesOnChain({
          providerLike: makeWalletProvider(),
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          slug: 'wrong-wallet-network',
          gates: [
            {
              resourceKey: 'default',
              sbtAddresses: ['0x0000000000000000000000000000000000000002'],
              chainId: CONFIGURED_REGISTRY_CHAIN_ID,
              mode: 0,
              perMemberLimit: 0,
            },
          ],
        }),
    ],
  ])('throws before sending when %s is called from the wrong wallet chain', async (_name, runWrite) => {
    const walletProvider = makeWalletProvider();
    const signer = {
      provider: {
        getNetwork: jest.fn().mockResolvedValue({ chainId: 8453 }),
      },
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    installWeb3ProviderMock({ signer });
    const contractSpy = jest.spyOn(partialEthers(ethers), 'Contract');

    await expect(runWrite()).rejects.toThrow(
      `Connected wallet is on Base (8453), but session registry writes require ${CONFIGURED_REGISTRY_CHAIN_NAME} (${CONFIGURED_REGISTRY_CHAIN_ID}). Switch the wallet network and retry.`,
    );

    expect(contractSpy).not.toHaveBeenCalled();
    expect(walletProvider.request).not.toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_sendTransaction',
      }),
    );
  });

  it('throws a clear error before sending when the session id already exists', async () => {
    const walletProvider = makeWalletProvider();
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const contractMock = {
      sessionIdExists: jest.fn().mockResolvedValue(true),
      createSession: jest.fn(),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    installWeb3ProviderMock({ signer });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'duplicate-id',
        sessionId: '0x11111111111111111111111111111111',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow('Session ID 11111111-1111-1111-1111-111111111111 is already registered on-chain.');

    expect(contractMock.sessionIdExists).toHaveBeenCalledWith('0x11111111111111111111111111111111');
    expect(contractMock.createSession).not.toHaveBeenCalled();
  });

  it('throws a clear error before sending when the slug already exists', async () => {
    const walletProvider = makeWalletProvider();
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const contractMock = {
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(true),
      createSession: jest.fn(),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    installWeb3ProviderMock({ signer });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'duplicate-slug',
        sessionId: '0x22222222222222222222222222222222',
        metadataURI: 'ar://example',
      }),
    ).rejects.toThrow('Session slug "duplicate-slug" is already registered on-chain.');

    expect(contractMock.sessionExists).toHaveBeenCalledWith('duplicate-slug');
    expect(contractMock.createSession).not.toHaveBeenCalled();
  });

  it('uses the public read-contract path for duplicate guards instead of mislabeling signer-provider probe failures', async () => {
    const txHash = '0xcreate';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(null),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    const web3ProviderMock = installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: txHash },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'read-path-guard',
        sessionId: '0x66666666666666666666666666666666',
        metadataURI: 'ar://example',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        txs: [{ action: 'createSession', hash: '0xcreate' }],
      }),
    );

    expect(readContractMock.sessionIdExists).toHaveBeenCalledWith('0x66666666666666666666666666666666');
    expect(readContractMock.sessionExists).toHaveBeenCalledWith('read-path-guard');
    expect(signerContractMock.createSession).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        from: TEST_SIGNER_ADDRESS,
        to: signerContractMock.address,
        data: '0xdeadbeef',
        gas: ethers.BigNumber.from('550000').toHexString(),
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
      }),
    );
    expect(web3ProviderMock.waitForTransaction).toHaveBeenCalledWith(txHash);
  });
});

describe('registerSessionOnChain creation fee overrides', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('includes value override when SESSION_CREATION_FEE getter succeeds', async () => {
    const txHash = '0xcreatefee';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const creationFee = ethers.BigNumber.from('100000000000000');
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(creationFee),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    const web3ProviderMock = installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: txHash },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'fee-success',
      sessionId: '0x33333333333333333333333333333333',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
    });

    expect(readContractMock.SESSION_CREATION_FEE).toHaveBeenCalled();
    expect(signerContractMock.createSession).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        gas: ethers.BigNumber.from('550000').toHexString(),
        value: creationFee.toHexString(),
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
      }),
    );
    expect(web3ProviderMock.waitForTransaction).toHaveBeenCalledWith(txHash);
    expect(result).toEqual({ txs: [{ action: 'createSession', hash: '0xcreatefee' }] });
  });

  it('uses public RPC nonce plus static fallback gas for createSession writes by default', async () => {
    const txHash = '0xcreatenonce';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = {
      provider: {
        getTransactionCount: jest.fn(),
      },
      getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS),
    };
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(null),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    const publicRpcProviderMock = installPublicRpcFeeMocks();
    publicRpcProviderMock.getTransactionCount.mockResolvedValue(12);

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: txHash },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'fee-nonce-fallback',
      sessionId: '0x99999999999999999999999999999999',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
    });

    expect(signerContractMock.estimateGas.createSession).not.toHaveBeenCalled();
    expect(publicRpcProviderMock.getTransactionCount).toHaveBeenCalledWith(TEST_SIGNER_ADDRESS, 'pending');
    expect(signer.provider.getTransactionCount).not.toHaveBeenCalled();
    expect(signerContractMock.estimateGas.createSession).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        gas: ethers.BigNumber.from('550000').toHexString(),
        nonce: ethers.BigNumber.from('12').toHexString(),
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
      }),
    );
    expect(result).toEqual({ txs: [{ action: 'createSession', hash: '0xcreatenonce' }] });
  });

  it('advances tracked nonces across multi-step session registration when public RPC lags', async () => {
    const txHashes = ['0xcreate', '0xfields', '0xgates'];
    const walletProvider = {
      request: jest.fn(async ({ method }: WalletRequest) => {
        if (method === 'eth_sendTransaction') {
          return txHashes.shift();
        }
        return null;
      }),
    };
    const signer = {
      provider: {
        getTransactionCount: jest.fn(),
      },
      getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS),
    };
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession', 'setSessionFields', 'setResourceGates'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(null),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    const publicRpcProviderMock = installPublicRpcFeeMocks();
    publicRpcProviderMock.getTransactionCount.mockResolvedValue(6);

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xreceipt' },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'nonce-tracker',
      sessionId: '0x99999999999999999999999999999999',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
      sessionFields: { sponsored_lit: true },
      gateSelections: {
        default: {
          sbts: [{ address: '0x0000000000000000000000000000000000000002' }],
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          mode: 'any',
        },
      },
    });

    const sendCalls = walletProvider.request.mock.calls.filter(
      ([payload]) => payload?.method === 'eth_sendTransaction',
    );
    expect(sendCalls).toHaveLength(3);
    expect(sendCalls.map(([payload]) => readFixturePath(payload, ['params', 0, 'nonce']))).toEqual([
      ethers.BigNumber.from('6').toHexString(),
      ethers.BigNumber.from('7').toHexString(),
      ethers.BigNumber.from('8').toHexString(),
    ]);
    expect(publicRpcProviderMock.getTransactionCount).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      txs: [
        { action: 'createSession', hash: '0xcreate' },
        { action: 'setSessionFields', hash: '0xfields' },
        { action: 'setResourceGates', hash: '0xgates' },
      ],
    });
  });

  it('reports the createSession tx hash before the receipt wait resolves', async () => {
    const txHash = '0xcreatepending';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(null),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    let resolveReceipt: (value: ReceiptFixture) => void = () => {
      throw new Error('Expected a pending fixture');
    };
    const receiptPromise = new Promise<ReceiptFixture>((resolve) => {
      resolveReceipt = resolve;
    });
    const web3ProviderMock = installWeb3ProviderMock({ signer });
    web3ProviderMock.waitForTransaction.mockImplementation(() => receiptPromise);

    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const onTxHash = jest.fn();
    const pendingResult = registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'pending-hash',
      sessionId: '0xabababababababababababababababab',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
      onTxHash,
    });

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(onTxHash).toHaveBeenCalledTimes(1);
    expect(onTxHash).toHaveBeenCalledWith({ action: 'createSession', hash: txHash }, [
      { action: 'createSession', hash: txHash },
    ]);

    resolveReceipt({
      status: 1,
      to: getSessionRegistryAddress(CONFIGURED_REGISTRY_CHAIN_ID),
      transactionHash: txHash,
      logs: [{ address: getSessionRegistryAddress(CONFIGURED_REGISTRY_CHAIN_ID), event: 'SessionCreated' }],
    });

    await expect(pendingResult).resolves.toEqual({
      txs: [{ action: 'createSession', hash: txHash }],
    });
  });

  it('omits value override when SESSION_CREATION_FEE getter throws CALL_EXCEPTION (legacy registry)', async () => {
    const txHash = '0xcreatefallback';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const callExceptionError: Error & {
      code?: unknown;
      value?: unknown;
      data?: unknown;
      transaction?: unknown;
      shortMessage?: unknown;
      details?: unknown;
    } = new Error('call revert exception');
    callExceptionError.code = 'CALL_EXCEPTION';
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockRejectedValue(callExceptionError),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    const web3ProviderMock = installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: txHash },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'fee-fallback',
      sessionId: '0x44444444444444444444444444444444',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
    });

    expect(readContractMock.SESSION_CREATION_FEE).toHaveBeenCalled();
    expect(signerContractMock.createSession).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        gas: ethers.BigNumber.from('550000').toHexString(),
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
      }),
    );
    expect(getLatestSendTxParams(walletProvider)?.value).toBeUndefined();
    expect(web3ProviderMock.waitForTransaction).toHaveBeenCalledWith(txHash);
    expect(result).toEqual({ txs: [{ action: 'createSession', hash: '0xcreatefallback' }] });
  });

  it('rethrows transient RPC errors from SESSION_CREATION_FEE getter', async () => {
    const walletProvider = { request: jest.fn() };
    const signer = { provider: null, getChainId: jest.fn().mockResolvedValue(CONFIGURED_REGISTRY_CHAIN_ID) };
    const rpcError: Error & {
      code?: unknown;
      value?: unknown;
      data?: unknown;
      transaction?: unknown;
      shortMessage?: unknown;
      details?: unknown;
    } = new Error('network timeout');
    rpcError.code = 'SERVER_ERROR';
    const signerContractMock = {
      createSession: jest.fn(),
    };
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockRejectedValue(rpcError),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
      return {
        getSigner: () => signer,
      };
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    await expect(
      registerSessionOnChain({
        providerLike: walletProvider,
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        slug: 'fee-rpc-fail',
        sessionId: '0x55555555555555555555555555555555',
        metadataURI: 'ar://example',
        encryptedMetadataURI: '',
      }),
    ).rejects.toThrow('network timeout');

    expect(readContractMock.SESSION_CREATION_FEE).toHaveBeenCalled();
    expect(signerContractMock.createSession).not.toHaveBeenCalled();
  });

  it('falls back to a concrete public RPC read when SESSION_CREATION_FEE returns malformed null data through the shared read provider', async () => {
    const txHash = '0xcreatefee-fallback';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const creationFee = ethers.BigNumber.from('100000000000000');
    const malformedFeeError: Error & {
      code?: unknown;
      value?: unknown;
      data?: unknown;
      transaction?: unknown;
      shortMessage?: unknown;
      details?: unknown;
    } = new Error('invalid BigNumber value');
    malformedFeeError.code = 'INVALID_ARGUMENT';
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockRejectedValue(malformedFeeError),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    const retryReadContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(creationFee),
    };
    let nonSignerContractCalls = 0;
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: txHash },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      nonSignerContractCalls += 1;
      if (nonSignerContractCalls === 1) return readContractMock;
      return retryReadContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'fee-rpc-fallback',
      sessionId: '0x77777777777777777777777777777777',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
    });

    expect(readContractMock.SESSION_CREATION_FEE).toHaveBeenCalledTimes(1);
    expect(retryReadContractMock.SESSION_CREATION_FEE).toHaveBeenCalledTimes(1);
    expect(signerContractMock.createSession).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        value: creationFee.toHexString(),
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
      }),
    );
    expect(result).toEqual({ txs: [{ action: 'createSession', hash: '0xcreatefee-fallback' }] });
  });

  it('retries createSession with public RPC fee overrides when public RPC fee lookup was unavailable before the first send', async () => {
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const malformedSendError: Error & {
      code?: unknown;
      value?: unknown;
      data?: unknown;
      transaction?: unknown;
      shortMessage?: unknown;
      details?: unknown;
    } = new Error(
      'invalid BigNumber value (argument="value", value=null, code=INVALID_ARGUMENT, version=bignumber/5.7.0)',
    );
    malformedSendError.code = 'INVALID_ARGUMENT';
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(null),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    let feePhase = 'initial';
    let sendAttempts = 0;
    const walletProvider = {
      request: jest.fn(async ({ method }: WalletRequest) => {
        if (method === 'eth_sendTransaction') {
          sendAttempts += 1;
          if (sendAttempts === 1) {
            feePhase = 'retry';
            throw malformedSendError;
          }
          return '0xcreatefee-send-retry';
        }
        return null;
      }),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xcreatefee-send-retry' },
    });
    jest.spyOn(partialEthers(ethers).providers, 'JsonRpcProvider').mockImplementation(function MockJsonRpcProvider() {
      return {
        getFeeData: jest.fn().mockImplementation(async () =>
          feePhase === 'retry'
            ? {
                gasPrice: null,
                maxFeePerGas: ethers.BigNumber.from('3000000000'),
                maxPriorityFeePerGas: ethers.BigNumber.from('1000000000'),
              }
            : { gasPrice: null, maxFeePerGas: null, maxPriorityFeePerGas: null },
        ),
        getGasPrice: jest.fn().mockResolvedValue(null),
      };
    });
    jest
      .spyOn(partialEthers(ethers).providers, 'FallbackProvider')
      .mockImplementation(function MockFallbackProvider(configs) {
        return firstConfiguredProvider(configs) || {};
      });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'fee-send-retry',
      sessionId: '0x88888888888888888888888888888888',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
    });

    const sendCalls = walletProvider.request.mock.calls.filter(
      ([payload]) => payload?.method === 'eth_sendTransaction',
    );
    expect(sendCalls).toHaveLength(2);
    expect(readFixturePath(sendCalls, [0, 0, 'params', 0])).toEqual(
      expect.objectContaining({
        gasPrice: ethers.utils.parseUnits(getDefaultGasPriceGwei(CONFIGURED_REGISTRY_CHAIN_ID), 'gwei').toHexString(),
      }),
    );
    expect(readFixturePath(sendCalls, [0, 0, 'params', 0, 'maxFeePerGas'])).toBeUndefined();
    expect(readFixturePath(sendCalls, [0, 0, 'params', 0, 'maxPriorityFeePerGas'])).toBeUndefined();
    expect(readFixturePath(sendCalls, [1, 0, 'params', 0])).toEqual(
      expect.objectContaining({
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
      }),
    );
    expect(readFixturePath(sendCalls, [1, 0, 'params', 0, 'gasPrice'])).toBeUndefined();
    expect(result).toEqual({ txs: [{ action: 'createSession', hash: '0xcreatefee-send-retry' }] });
  });

  it('falls back to the chain default gas price when all fee providers return null values', async () => {
    const walletProvider = makeWalletProvider({ txHash: '0xcreatefee-default-gas' });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const signerContractMock = makeRegistryWriteContractMock({
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      methods: ['createSession'],
    });
    const readContractMock = {
      SESSION_CREATION_FEE: jest.fn().mockResolvedValue(null),
      sessionIdExists: jest.fn().mockResolvedValue(false),
      sessionExists: jest.fn().mockResolvedValue(false),
    };
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xcreatefee-default-gas' },
    });
    jest.spyOn(partialEthers(ethers).providers, 'JsonRpcProvider').mockImplementation(function MockJsonRpcProvider() {
      return {
        getFeeData: jest.fn().mockResolvedValue({
          gasPrice: null,
          maxFeePerGas: null,
          maxPriorityFeePerGas: null,
        }),
        getGasPrice: jest.fn().mockResolvedValue(null),
      };
    });
    jest
      .spyOn(partialEthers(ethers).providers, 'FallbackProvider')
      .mockImplementation(function MockFallbackProvider(configs) {
        return firstConfiguredProvider(configs) || {};
      });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      return readContractMock;
    });

    const result = await registerSessionOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'fee-default-gas',
      sessionId: '0x99999999999999999999999999999999',
      metadataURI: 'ar://example',
      encryptedMetadataURI: '',
    });

    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        gasPrice: ethers.utils.parseUnits(getDefaultGasPriceGwei(CONFIGURED_REGISTRY_CHAIN_ID), 'gwei').toHexString(),
      }),
    );
    expect(result).toEqual({ txs: [{ action: 'createSession', hash: '0xcreatefee-default-gas' }] });
  });

  it('retries setResourceGatesOnChain with public RPC fee overrides when the first send returns invalid BigNumber value=null', async () => {
    const signerProvider = { getTransactionCount: jest.fn().mockResolvedValue(7) };
    const signer = {
      provider: signerProvider,
      getAddress: jest.fn().mockResolvedValue('0x0000000000000000000000000000000000000001'),
    };
    const malformedSendError: Error & {
      code?: unknown;
      value?: unknown;
      data?: unknown;
      transaction?: unknown;
      shortMessage?: unknown;
      details?: unknown;
    } = new Error(
      'invalid BigNumber value (argument="value", value=null, code=INVALID_ARGUMENT, version=bignumber/5.7.0)',
    );
    malformedSendError.code = 'INVALID_ARGUMENT';
    let sendAttempts = 0;
    const walletProvider = {
      request: jest.fn(async ({ method }: WalletRequest) => {
        if (method === 'eth_sendTransaction') {
          sendAttempts += 1;
          if (sendAttempts === 1) throw malformedSendError;
          return '0xsetgates-send-retry';
        }
        return null;
      }),
    };
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['setResourceGates'],
    });
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xsetgates-send-retry' },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      throw new Error('Unexpected non-signer contract construction in setResourceGatesOnChain test');
    });

    const result = await setResourceGatesOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'gate-retry',
      gates: [
        {
          resourceKey: 'default',
          sbtAddresses: ['0x0000000000000000000000000000000000000002'],
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          mode: 0,
          perMemberLimit: 0,
        },
      ],
    });

    const sendCalls = walletProvider.request.mock.calls.filter(
      ([payload]) => payload?.method === 'eth_sendTransaction',
    );
    expect(sendCalls).toHaveLength(2);
    expect(readFixturePath(sendCalls, [1, 0, 'params', 0])).toEqual(
      expect.objectContaining({
        maxFeePerGas: ethers.BigNumber.from('3000000000').toHexString(),
        maxPriorityFeePerGas: ethers.BigNumber.from('1000000000').toHexString(),
        nonce: ethers.BigNumber.from('7').toHexString(),
      }),
    );
    expect(result).toEqual({ ok: true, txs: [{ action: 'setResourceGates', hash: '0xsetgates-send-retry' }] });
  });

  it('retries setResourceGatesOnChain with the next nonce from a wallet nonce-too-low error', async () => {
    const signerProvider = { getTransactionCount: jest.fn().mockResolvedValue(7) };
    const signer = {
      provider: signerProvider,
      getAddress: jest.fn().mockResolvedValue('0x0000000000000000000000000000000000000001'),
    };
    const nonceError: Error & {
      code?: unknown;
      value?: unknown;
      data?: unknown;
      transaction?: unknown;
      shortMessage?: unknown;
      details?: unknown;
    } = new Error(
      'Nonce provided for the transaction (7) is lower than the current nonce of the account. Details: nonce too low: next nonce 8, tx nonce 7',
    );
    nonceError.shortMessage = 'Nonce provided for the transaction (7) is lower than the current nonce of the account.';
    nonceError.details = 'nonce too low: next nonce 8, tx nonce 7';
    let sendAttempts = 0;
    const walletProvider = {
      request: jest.fn(async ({ method }: WalletRequest) => {
        if (method === 'eth_sendTransaction') {
          sendAttempts += 1;
          if (sendAttempts === 1) throw nonceError;
          return '0xsetgates-nonce-retry';
        }
        return null;
      }),
    };
    const signerContractMock = makeRegistryWriteContractMock({
      methods: ['setResourceGates'],
    });
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    const publicRpcProviderMock = installPublicRpcFeeMocks();
    publicRpcProviderMock.getTransactionCount.mockResolvedValue(7);

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xsetgates-nonce-retry' },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract(
      address,
      abi,
      providerOrSigner: unknown,
    ) {
      if (providerOrSigner === signer) return signerContractMock;
      throw new Error('Unexpected non-signer contract construction in setResourceGatesOnChain nonce test');
    });

    const result = await setResourceGatesOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'gate-nonce-retry',
      gates: [
        {
          resourceKey: 'default',
          sbtAddresses: ['0x0000000000000000000000000000000000000002'],
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          mode: 0,
          perMemberLimit: 0,
        },
      ],
    });

    const sendCalls = walletProvider.request.mock.calls.filter(
      ([payload]) => payload?.method === 'eth_sendTransaction',
    );
    expect(sendCalls).toHaveLength(2);
    expect(readFixturePath(sendCalls, [0, 0, 'params', 0, 'nonce'])).toBe(ethers.BigNumber.from('7').toHexString());
    expect(readFixturePath(sendCalls, [1, 0, 'params', 0, 'nonce'])).toBe(ethers.BigNumber.from('8').toHexString());
    expect(result).toEqual({ ok: true, txs: [{ action: 'setResourceGates', hash: '0xsetgates-nonce-retry' }] });
  });
});

describe('sessionRegistry contract defaults', () => {
  it('keeps sessionRegistry default and does not inject the removed release-one XP contract into resolved config contracts', () => {
    const config = __sessionRegistryTestUtils.buildSessionConfigFromRegistry({
      session: {
        slug: 'test-7',
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        metadataURI: 'ar://tx',
        encryptedMetadataURI: '',
        adminAddress: '0x0000000000000000000000000000000000000001',
        updatedAt: 1,
        sessionId: '0xb20bcc6d40274759b4a5cd94d949b577',
        sessionIdHex: '0xb20bcc6d40274759b4a5cd94d949b577',
      },
      metadata: {
        contracts: {
          surveys: { address: '0x0000000000000000000000000000000000000002', chainId: CONFIGURED_REGISTRY_CHAIN_ID },
        },
      },
      gatesByResource: {},
      fieldsByKey: {},
      registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
      metadataLoadState: 'loaded',
    });

    expect(presentFixture(config.contracts).sessionRegistry).toEqual({
      address: getSessionRegistryAddress(CONFIGURED_REGISTRY_CHAIN_ID),
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
    });
    expect(optionalFixtureField(presentFixture(config.contracts), 'xp')).toBeUndefined();
    expect(registryOf(config).metadataLoadState).toBe('loaded');
    expect(registryOf(config).metadataDefaultedContractKeys).toEqual(
      expect.arrayContaining(['sessionRegistry', 'sbtFactory']),
    );
    expect(registryOf(config).metadataDefaultedContractKeys).not.toContain('surveys');
  });

  it('derives sponsored gates without reintroducing the legacy sponsoredSbtAddress root field', () => {
    const config = __sessionRegistryTestUtils.buildSessionConfigFromRegistry({
      session: {
        slug: 'sponsored-edge',
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        metadataURI: 'ar://tx',
        encryptedMetadataURI: '',
        adminAddress: '0x0000000000000000000000000000000000000001',
        updatedAt: 1,
        sessionId: '0xb20bcc6d40274759b4a5cd94d949b578',
        sessionIdHex: '0xb20bcc6d40274759b4a5cd94d949b578',
      },
      metadata: {
        ai: {
          models: {
            fast: { provider: 'openai' },
          },
        },
      },
      gatesByResource: {
        default: {
          lookupStatus: 'ok',
          sbtAddresses: ['0x00000000000000000000000000000000000000f1'],
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          mode: 'any',
        },
        ai: {
          lookupStatus: 'ok',
          sbtAddresses: ['0x00000000000000000000000000000000000000f1'],
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          mode: 'any',
        },
      },
      fieldsByKey: {},
      registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
      metadataLoadState: 'loaded',
    });

    expect(config.sponsored).toEqual(
      expect.objectContaining({
        defaultGateId: 'registry-default',
        resources: expect.objectContaining({
          ai: expect.objectContaining({
            gateId: 'registry-ai',
            provider: 'openai',
          }),
        }),
      }),
    );
    expect(readFixturePath(config, ['sponsored', 'gates', 'registry-default'])).toEqual(
      expect.objectContaining({
        sbtAddress: '0x00000000000000000000000000000000000000f1',
        sbtAddresses: ['0x00000000000000000000000000000000000000f1'],
      }),
    );
    expect(config).not.toHaveProperty('sponsoredSbtAddress');
  });

  it('hydrates registry rpcUrl fields into the client read-provider path config', () => {
    const config = __sessionRegistryTestUtils.buildSessionConfigFromRegistry({
      session: {
        slug: 'rpc-sponsored-edge',
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        metadataURI: 'ar://tx',
        encryptedMetadataURI: '',
        adminAddress: '0x0000000000000000000000000000000000000001',
        updatedAt: 1,
        sessionId: '0xb20bcc6d40274759b4a5cd94d949b579',
        sessionIdHex: '0xb20bcc6d40274759b4a5cd94d949b579',
      },
      metadata: {},
      gatesByResource: {
        rpc: {
          lookupStatus: 'ok',
          sbtAddresses: [],
          chainId: CONFIGURED_REGISTRY_CHAIN_ID,
          mode: 'any',
        },
      },
      fieldsByKey: {
        rpcUrl: ' https://browser-safe-rpc.example ',
        sponsored_rpc: '1',
      },
      registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
      metadataLoadState: 'loaded',
    });

    expect(readFixturePath(config, ['rpc', 'providers', 'path', 'rpcUrl'])).toBe('https://browser-safe-rpc.example');
    expect(readFixturePath(config, ['sponsoredKeys', 'rpc'])).toBe(true);
    expect(presentFixture(presentFixture(registryOf(config).gatesByResource).rpc).lookupStatus).toBe('ok');
  });

  it('marks synthesized contract defaults when registry metadata could not be loaded', () => {
    const config = __sessionRegistryTestUtils.buildSessionConfigFromRegistry({
      session: {
        slug: 'demo',
        chainId: CONFIGURED_REGISTRY_CHAIN_ID,
        metadataURI: 'ar://missing',
        encryptedMetadataURI: '',
        adminAddress: '0x0000000000000000000000000000000000000001',
        updatedAt: 1,
        sessionId: '0xb20bcc6d40274759b4a5cd94d949b577',
        sessionIdHex: '0xb20bcc6d40274759b4a5cd94d949b577',
      },
      metadata: null,
      gatesByResource: {},
      fieldsByKey: {},
      registryChainId: CONFIGURED_REGISTRY_CHAIN_ID,
      metadataLoadState: 'unavailable',
    });

    expect(registryOf(config).metadataLoadState).toBe('unavailable');
    expect(registryOf(config).metadataDefaultedContractKeys).toEqual(
      expect.arrayContaining(['surveys', 'sbtFactory', 'sessionRegistry']),
    );
  });
});

describe('sessionRegistry gas buffering', () => {
  it('applies a 20 percent buffer when estimate exceeds the fallback floor', () => {
    const gasLimit = __sessionRegistryTestUtils.resolveBufferedGasLimit(ethers.BigNumber.from('600000'), 550000);

    expect(gasLimit.toString()).toBe('720000');
  });

  it('keeps the fallback floor when buffered estimate is smaller', () => {
    const gasLimit = __sessionRegistryTestUtils.resolveBufferedGasLimit(ethers.BigNumber.from('200000'), 550000);

    expect(gasLimit.toString()).toBe('550000');
  });
});

describe('updateSessionMetadataOnChain gas fallback', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends metadata updates with a buffered gas limit', async () => {
    const txHash = '0xmetadatahash';
    const walletProvider = makeWalletProvider({ txHash });
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const contractMock = makeRegistryWriteContractMock({
      methods: ['updateSessionMetadata'],
    });
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    const web3ProviderMock = installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: txHash },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const result = await updateSessionMetadataOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'edge',
      metadataURI: 'ar://new-metadata',
      encryptedMetadataURI: '',
    });

    expect(contractMock.estimateGas.updateSessionMetadata).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        gas: ethers.BigNumber.from('350000').toHexString(),
      }),
    );
    expect(web3ProviderMock.waitForTransaction).toHaveBeenCalledWith(txHash);
    expect(result).toEqual({ ok: true, txHash: '0xmetadatahash' });
  });
});

describe('setSessionFieldsOnChain gas fallback', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes session field update slugs before encoding registry writes', async () => {
    const walletProvider = makeWalletProvider();
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const contractMock = makeRegistryWriteContractMock({
      methods: ['setSessionFields'],
    });
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xtxhash' },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const result = await setSessionFieldsOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: ' Team_A-1 ',
      fields: {
        corsWorkerUrl: 'https://worker.example',
      },
    });

    expect(contractMock.interface.encodeFunctionData).toHaveBeenCalledWith('setSessionFields', [
      'team_a-1',
      ['corsWorkerUrl'],
      ['https://worker.example'],
    ]);
    expect(result).toEqual({ ok: true });
  });

  it('falls back to the session-field gas floor when estimation fails', async () => {
    const walletProvider = makeWalletProvider();
    const signer = { provider: null, getAddress: jest.fn().mockResolvedValue(TEST_SIGNER_ADDRESS) };
    const contractMock = makeRegistryWriteContractMock({
      methods: ['setSessionFields'],
    });
    jest.mocked(cryptoUtils._getProvider).mockReturnValue(walletProvider);
    installPublicRpcFeeMocks();

    installWeb3ProviderMock({
      signer,
      receipt: { status: 1, transactionHash: '0xtxhash' },
    });
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return contractMock;
    });

    const result = await setSessionFieldsOnChain({
      providerLike: walletProvider,
      chainId: CONFIGURED_REGISTRY_CHAIN_ID,
      slug: 'edge',
      fields: {
        corsWorkerUrl: 'https://worker.example',
      },
    });

    expect(contractMock.estimateGas.setSessionFields).not.toHaveBeenCalled();
    expect(getLatestSendTxParams(walletProvider)).toEqual(
      expect.objectContaining({
        gas: ethers.BigNumber.from('300000').toHexString(),
      }),
    );
    expect(result).toEqual({ ok: true });
  });
});

describe('registry listing pages', () => {
  let contract: {
    getSessionCount: jest.Mock<Promise<number>, []>;
    getSessionSlugByIndex: jest.Mock<Promise<string>, [number]>;
    getSessionBySlug: jest.Mock<Promise<unknown[]>, [string]>;
    getResourceGate: jest.Mock<Promise<unknown[]>, []>;
    getSessionFields: jest.Mock<Promise<string[]>, [unknown, string[]]>;
  };
  const load = (options = {}) =>
    jest.requireActual<typeof import('./sessionRegistry.js')>('./sessionRegistry.js').loadSessionRegistryCache({
      chainIds: [CONFIGURED_REGISTRY_CHAIN_ID],
      force: true,
      ...options,
    });
  beforeEach(() => {
    localStorage.removeItem('dg:sessionRegistryCache:v1');
    contract = {
      getSessionCount: jest.fn().mockResolvedValue(301),
      getSessionSlugByIndex: jest.fn(async (index: number) => `fixture-${index}`),
      getSessionBySlug: jest.fn(async (slug: string) => [
        slug,
        CONFIGURED_REGISTRY_CHAIN_ID,
        '',
        '',
        TEST_SIGNER_ADDRESS,
        1,
        2,
        '0x00000000000000000000000000000055',
      ]),
      getResourceGate: jest.fn(async () => [[], 0, 0, 0]),
      getSessionFields: jest.fn(async (_slug: unknown, keys: string[]) => keys.map(() => '')),
    };
    jest.spyOn(partialEthers(ethers).providers, 'JsonRpcProvider').mockImplementation(() => ({ send: jest.fn() }));
    jest
      .spyOn(partialEthers(ethers).providers, 'FallbackProvider')
      .mockImplementation((configs) => presentFixture(firstConfiguredProvider(configs)));
    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(() => contract);
  });
  afterEach(() => {
    localStorage.removeItem('dg:sessionRegistryCache:v1');
    jest.restoreAllMocks();
  });

  it('loads only the newest 100 entries by default and caps explicit pages at 250', async () => {
    const first = await load();
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual(
      Array.from({ length: 100 }, (_, i) => 300 - i),
    );
    expect(loadMetaOf(first).hasOlder).toBe(true);
    contract.getSessionSlugByIndex.mockClear();
    await load({ pageSize: 10000 });
    expect(contract.getSessionSlugByIndex).toHaveBeenCalledTimes(250);
  });

  it('retains loaded pages, resumes by index, and does not advance the cursor on partial failure', async () => {
    contract.getSessionCount.mockResolvedValue(5);
    await load({ pageSize: 2 });
    contract.getSessionSlugByIndex.mockClear();
    contract.getSessionBySlug.mockRejectedValueOnce(new Error('temporary RPC failure'));
    const failed = await load({ pageSize: 2, loadOlder: true });
    expect(loadMetaOf(failed).hadLoadErrors).toBe(true);
    expect(sessionsOf(failed)['fixture-4']).toBeDefined();
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([2, 1]);
    contract.getSessionSlugByIndex.mockClear();
    await load({ pageSize: 2, loadOlder: true });
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([2, 1]);
    const complete = await load({ pageSize: 2, loadOlder: true });
    expect(Object.keys(sessionsOf(complete))).toHaveLength(5);
    expect(loadMetaOf(complete).hasOlder).toBe(false);
    contract.getSessionSlugByIndex.mockClear();
    await load({ pageSize: 2, loadOlder: true });
    expect(contract.getSessionSlugByIndex).not.toHaveBeenCalled();
  });

  it('moves past a row whose metadata document never loads', async () => {
    contract.getSessionCount.mockResolvedValue(5);
    contract.getSessionBySlug.mockImplementation(async (slug) => [
      slug,
      CONFIGURED_REGISTRY_CHAIN_ID,
      slug === 'fixture-2' ? 'not-a-metadata-uri' : '',
      '',
      TEST_SIGNER_ADDRESS,
      1,
      2,
      '0x00000000000000000000000000000055',
    ]);
    await load({ pageSize: 2 });
    const older = await load({ pageSize: 2, loadOlder: true });
    expect(loadMetaOf(older).hadLoadErrors).toBe(false);
    expect(registryOf(sessionsOf(older)['fixture-2']).metadataLoadState).toBe('unavailable');
    contract.getSessionSlugByIndex.mockClear();
    await load({ pageSize: 2, loadOlder: true });
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([0]);
  });

  it('refreshes the newest session page without reloading previously covered pages', async () => {
    contract.getSessionCount.mockResolvedValue(5);
    await load({ pageSize: 2 });
    await load({ pageSize: 2, loadOlder: true });
    await load({ pageSize: 2 });
    contract.getSessionSlugByIndex.mockClear();
    const complete = await load({ pageSize: 2, loadOlder: true });
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([0]);
    expect(loadMetaOf(complete).hasOlder).toBe(false);
    contract.getSessionCount.mockResolvedValue(7);
    const appended = await load({ pageSize: 2 });
    expect(loadMetaOf(appended).hasOlder).toBe(false);
    contract.getSessionCount.mockResolvedValue(10);
    const gap = await load({ pageSize: 2 });
    expect(loadMetaOf(gap).hasOlder).toBe(true);
    contract.getSessionSlugByIndex.mockClear();
    await load({ pageSize: 2, loadOlder: true });
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toContain(7);
  });

  it('keeps the newest metadata when a prior listing finishes after a newer registry read', async () => {
    contract.getSessionCount.mockResolvedValue(1);
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const tuple = (updatedAt: number) => [
      'fixture-0',
      CONFIGURED_REGISTRY_CHAIN_ID,
      '',
      '',
      TEST_SIGNER_ADDRESS,
      1,
      updatedAt,
      '0x00000000000000000000000000000055',
    ];
    contract.getSessionBySlug
      .mockImplementationOnce(async () => {
        started();
        await delayed;
        return tuple(2);
      })
      .mockResolvedValue(tuple(3));
    const first = load({ pageSize: 1 });
    await ready;
    const newer = await load({ slugs: ['fixture-0'] });
    expect(registryOf(sessionsOf(newer)['fixture-0']).updatedAt).toBe(3);
    release();
    const late = await first;
    expect(registryOf(sessionsOf(late)['fixture-0']).updatedAt).toBe(3);
    expect(registryOf(sessionsOf(sessionRegistryStore.readCache())['fixture-0']).updatedAt).toBe(3);
  });

  it('does not replace a newer listing with a stale single-session refresh', async () => {
    contract.getSessionCount.mockResolvedValue(1);
    const loaded = await load({ pageSize: 1 });
    const latest = presentFixture(loaded?.sessions?.['fixture-0']);
    const stale = { ...latest, __registry: { ...latest.__registry, updatedAt: 1 } };
    const merged = upsertSessionRegistryCache({ config: stale });
    expect(registryOf(sessionsOf(merged)['fixture-0']).updatedAt).toBe(2);
    expect(registryOf(sessionsOf(sessionRegistryStore.readCache())['fixture-0']).updatedAt).toBe(2);
  });

  it('keeps direct slug lookups direct and preserves the listing cursor', async () => {
    contract.getSessionCount.mockResolvedValue(5);
    await load({ pageSize: 2 });
    contract.getSessionCount.mockClear();
    contract.getSessionSlugByIndex.mockClear();
    await load({ slugs: ['fixture-0'] });
    expect(contract.getSessionCount).not.toHaveBeenCalled();
    expect(contract.getSessionSlugByIndex).not.toHaveBeenCalled();
    await load({ pageSize: 2, loadOlder: true });
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([2, 1]);
  });

  it('does not skip unfetched middle sessions when on-chain count grows before loadOlder', async () => {
    contract.getSessionCount.mockResolvedValue(5);
    await load({ pageSize: 2 }); // covers [3, 5)
    contract.getSessionCount.mockResolvedValue(10);
    await load({ pageSize: 2, loadOlder: true }); // fetches [1, 3), covered range is [1, 5), NOT [1, 10)

    const headRefresh = await load({ pageSize: 2 }); // fetches [8, 10); gap [5, 8) still unfetched
    expect(loadMetaOf(headRefresh).hasOlder).toBe(true);
    contract.getSessionSlugByIndex.mockClear();

    await load({ pageSize: 2, loadOlder: true }); // must fetch [6, 8) instead of skipping straight to 0
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([7, 6]);
    contract.getSessionSlugByIndex.mockClear();

    await load({ pageSize: 2, loadOlder: true }); // fetches [4, 6), bridging into [1, 5) -> next cursor jumps to 1
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([5, 4]);
    contract.getSessionSlugByIndex.mockClear();

    const finalPage = await load({ pageSize: 2, loadOlder: true }); // fetches [0, 1)
    expect(contract.getSessionSlugByIndex.mock.calls.map(([index]) => index)).toEqual([0]);
    expect(loadMetaOf(finalPage).hasOlder).toBe(false);
  });
});
