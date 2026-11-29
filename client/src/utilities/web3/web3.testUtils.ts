import type { ethers } from 'ethers';
import type store from '../../store';

export const presentFixture = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('Expected a populated fixture');
  return value;
};
export const fixtureRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a fixture record');
  return value as Record<string, unknown>;
};
export const readFixturePath = (value: unknown, path: PropertyKey[]): unknown => {
  let current = value;
  for (const key of path) {
    if (current === null || (typeof current !== 'object' && typeof current !== 'function'))
      throw new Error('Expected a fixture object');
    current = Reflect.get(current, key);
  }
  return current;
};
export type WalletRequest = { method: string; params?: unknown[] };
export type WalletFixture = { request: jest.Mock<Promise<unknown>, [WalletRequest]> };
export type RpcCacheFixture = {
  cacheByMethod: Record<
    'eth_call' | 'eth_getLogs' | 'eth_blockNumber' | 'eth_chainId',
    Map<string, { value: unknown; expiresAt: number }>
  >;
  rateLimits: Map<string, { retryAfterMs: number }>;
};
export const web3Runtime: {
  document: Document;
  ethereum?: unknown;
  web3authProvider?: unknown;
  CE_ARWEAVE_DIRECT_TO_AR_IO?: unknown;
  CE_ARWEAVE_PREFLIGHT_SBT_METADATA?: unknown;
  CE_PREFER_PATH_RPC?: unknown;
  CE_RPC_CACHE_DISABLED?: unknown;
  CE_RPC_PROVIDER_MODE?: unknown;
  CE_SESSION_SCAN_SCOPE?: unknown;
  CE_SESSION_SCAN_SLUGS?: unknown;
  ENABLE_RPC_DEBUG_STATS?: unknown;
  ENABLE_RPC_DEBUG_TRACE?: unknown;
  __CE_E2E_MOCKED_VIEWED_RESPONSES__?: unknown;
  __CE_RPC_READ_CACHE__?: RpcCacheFixture;
} = globalThis;
export type ReceiptFixture = Partial<Omit<ethers.providers.TransactionReceipt, 'logs'>> & {
  logs?: (Partial<ethers.providers.Log> & { event?: string })[];
};
export type ProviderFixture = Partial<
  Omit<ethers.providers.Provider, 'getNetwork' | 'getSigner' | 'waitForTransaction' | 'getFeeData' | 'getGasPrice'>
> & {
  send?: (method: string, params: unknown[]) => Promise<unknown>;
  getNetwork?: () => Promise<Partial<ethers.providers.Network>>;
  getSigner?: (...args: Parameters<ethers.providers.JsonRpcProvider['getSigner']>) => SignerFixture | undefined;
  waitForTransaction?: (
    ...args: Parameters<ethers.providers.Provider['waitForTransaction']>
  ) => Promise<ReceiptFixture>;
  getFeeData?: () => Promise<Partial<ethers.providers.FeeData> | null>;
  getGasPrice?: () => Promise<ethers.BigNumberish | null>;
};
export type ContractFixture = Partial<
  Omit<ethers.Contract, 'interface' | 'provider' | 'signer' | 'estimateGas' | 'callStatic'>
> & {
  interface?: Partial<Omit<ethers.utils.Interface, 'parseLog'>> & {
    parseLog?: (entry: Parameters<ethers.utils.Interface['parseLog']>[0]) => unknown;
  };
  provider?: unknown;
  signer?: SignerFixture;
  estimateGas?: Record<string, (...args: unknown[]) => unknown>;
  callStatic?: Record<string, (...args: unknown[]) => unknown>;
};
export const partialEthers = (
  sdk: typeof ethers,
): {
  Contract: new (...args: ConstructorParameters<typeof ethers.Contract>) => ContractFixture;
  providers: {
    JsonRpcProvider: new (...args: ConstructorParameters<typeof ethers.providers.JsonRpcProvider>) => ProviderFixture;
    Web3Provider: new (...args: ConstructorParameters<typeof ethers.providers.Web3Provider>) => ProviderFixture;
    FallbackProvider: new (...args: ConstructorParameters<typeof ethers.providers.FallbackProvider>) => ProviderFixture;
  };
} => sdk;
type StoreState = ReturnType<typeof store.getState>;
export const partialStore = (
  value: typeof store,
): { getState: () => { [K in keyof StoreState]?: Partial<StoreState[K]> } } => value;
export type Deferred<T = unknown> = {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
};
export const deferred = <T = unknown>(): Deferred<T> => {
  let resolve: Deferred<T>['resolve'] = () => {
    throw new Error('Expected a pending fixture');
  };
  let reject: Deferred<T>['reject'] = () => {
    throw new Error('Expected a pending fixture');
  };
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
export const returnedFixture = <T>(
  result: { type: 'return'; value: T } | { type: 'throw' | 'incomplete'; value: unknown },
): T => {
  if (result.type !== 'return') throw new Error('Expected a returned fixture');
  return result.value;
};
export const fixtureString = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('Expected a fixture string');
  return value;
};
export type RpcProviderConfigFixture = { provider?: { connection?: { url?: string }; [key: string]: unknown } };
export type ResponseFixture = Partial<Omit<Response, 'headers' | 'clone'>> & {
  headers?: Pick<Headers, 'get'>;
  clone?: () => ResponseFixture;
};
export type FetchFixture = (...args: Parameters<typeof fetch>) => Promise<ResponseFixture>;
export const fetchRuntime: { fetch: FetchFixture } = globalThis;
export type ContractSpy = jest.SpyInstance<ContractFixture, ConstructorParameters<typeof ethers.Contract>>;
export type FetchSpy = jest.SpyInstance<ReturnType<FetchFixture>, Parameters<FetchFixture>>;
export const withMethodMocks = <T extends object>(fixture: T): T & Record<string, jest.Mock> => {
  const methods: Record<string, jest.Mock> = {};
  return Object.assign(fixture, methods);
};

export type SignerFixture = Partial<Omit<ethers.Signer, 'provider'>> & { provider?: ProviderFixture | null };
export const firstConfiguredProvider = (
  configs: ConstructorParameters<typeof ethers.providers.FallbackProvider>[0],
): ethers.providers.Provider | undefined => {
  const first = configs?.[0];
  return first && 'provider' in first ? first.provider : undefined;
};
export const optionalFixtureField = (value: unknown, key: PropertyKey): unknown =>
  value !== null && (typeof value === 'object' || typeof value === 'function') ? Reflect.get(value, key) : undefined;
