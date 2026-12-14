import type { BigNumber, BigNumberish, BytesLike, Contract, EventFilter, ethers, providers, utils } from 'ethers';
import type { ArweaveDownloadOps } from '../arweave/arweaveDownload.js';
import type { createLogger } from '../logging.js';
import type { notify } from '../ui/notify.js';
import type { GAS_FALLBACKS, runWithSoftTimeout } from './contractScripts.corePureHelpers.js';
import type { hasNonZeroHashValue, normalizeCreate2Salt } from './deterministicFactoryHelpers.js';
import type { maybeWrapUnsupportedConfiguredDeterministicFactoryError } from './errorClassifiers.js';
import type { extractChainId } from './chainIdResolution.js';
import type { normalizeAddress } from './addressNormalization.js';
import type { normalizeArweaveUrl, parseArweaveTxId } from '../arweave/arweaveUrls.js';
import type { hasPasswordMintForSbtMintMode } from '../sbt/sbtMintMode.js';
import type {
  normalizeSbtSessionLinkFields,
  normalizeSessionNameFields,
  resolveSessionNameValue,
} from './sessionMetadataFormatting.js';
import type { normalizeSessionSlug } from './sessionConfigResolvers.js';
import type { resolveTxGasOverrides, sendContractWriteViaProvider } from './contractWrites.js';
import type { cryptoUtils } from '../crypto/cryptography.js';
import type { normalizeSbtHistorySummary } from './contractScripts.sbtHistoryHelpers.js';
import type { resolveReadProvider } from './providerAdapter.js';

export type InjectedProviderWindow = Window & { ethereum?: providers.ExternalProvider };

export type SessionConfig = {
  BLOCKED_SURVEY_IDS?: string[];
  slug?: string;
  networkChainId?: number | string | null;
  contracts?: Record<string, unknown>;
  blockLimits?: { start?: unknown; end?: unknown };
  [key: string]: unknown;
};
export type SessionInput = string | SessionConfig | null | undefined;
export type BlockInput = number | string | null | undefined;
export type ReadProviderOptions = { contractKey?: string; _resolvedCfg?: SessionConfig | null };
export type CountMap = Record<string, number>;

export type ScanProgress = {
  phase?: unknown;
  fromBlock?: unknown;
  toBlock?: unknown;
  totalBlocks?: number;
  scannedBlocks?: number;
  remainingBlocks?: number;
  completionRatio?: number;
  [key: string]: unknown;
};
export type ScanLogBatch = {
  logs?: providers.Log[];
  scanTo?: number;
  [key: string]: unknown;
};
export type ScanProgressState = {
  maxConcurrency?: unknown;
  onProgress?: ((payload: ScanProgress) => unknown) | null;
  totalBlocks?: unknown;
  scannedBlocks?: number;
  phase?: unknown;
  fromBlock?: unknown;
  toBlock?: unknown;
  onLogs?: ((payload: ScanLogBatch) => Promise<unknown> | unknown) | null;
};
export type CreateScanProgressState = (options: {
  onProgress?: ((payload: ScanProgress) => unknown) | null;
  onLogs?: ((payload: ScanLogBatch) => Promise<unknown> | unknown) | null;
  phase?: unknown;
  fromBlock?: unknown;
  toBlock?: unknown;
  scanTotalBlocks?: unknown;
  phaseTotalBlocks?: unknown;
  passOffsetBlocks?: unknown;
  initialScannedBlocks?: unknown;
  maxConcurrency?: unknown;
}) => ScanProgressState | null;
export type FetchChainLogs = (
  provider: providers.Provider,
  filter: EventFilter,
  fromBlock: number,
  toBlock: number,
  depth?: number,
  maxDepth?: number,
  progressState?: ScanProgressState | null,
) => Promise<providers.Log[]>;

export type SbtScanCheckpoint = {
  phase: string;
  blockNumber: number;
  scanStartBlock: number;
  scanToBlock: number;
  mintedCountByAddress: CountMap;
  burnedCountByAddress: CountMap;
  mintedEventCount: number;
  burnedEventCount: number;
};
export type SbtScanResumeInput = {
  phase?: unknown;
  blockNumber?: unknown;
  mintedCountByAddress?: Record<string, unknown> | null;
  burnedCountByAddress?: Record<string, unknown> | null;
  mintedEventCount?: unknown;
  burnedEventCount?: unknown;
};
export type SbtScanOptions = {
  onProgress?: ((progress: ScanProgress) => unknown) | null;
  onCheckpoint?: ((checkpoint: SbtScanCheckpoint) => unknown) | null;
  resumeState?: SbtScanResumeInput | null;
};
export type SbtMetadata = {
  contractName: string | null;
  name: string | null;
  symbol: string | null;
  admin: string;
  admin_?: string;
  tokenURI: string | null;
  chainID: number;
  image?: string;
  description?: string;
  nameEncrypted?: unknown;
  imageEncrypted?: unknown;
  descriptionEncrypted?: unknown;
  tagsEncrypted?: unknown;
  documentURLsEncrypted?: unknown;
  encryptedFields?: Record<string, unknown>;
  encryption?: unknown;
  descriptionAccess?: unknown;
  tagsAccess?: unknown;
  documentURLsAccess?: unknown;
  encryptedFieldGates?: unknown;
  nameLocked?: boolean;
  imageLocked?: boolean;
  descriptionLocked?: boolean;
  tagsLocked?: boolean;
  documentURLsLocked?: boolean;
  tokenUriMetadataFetched?: boolean;
  mintingEndTime?: number;
  unlisted?: boolean;
  burnAuth?: unknown;
  hasPasswordMint?: boolean;
  maxTokens?: string;
  mintMode?: number;
  tags?: unknown[];
  documentURLs?: unknown[];
  creator?: string;
  deployer?: string;
  sessionSlug?: string;
  sessionName?: string;
  network?: unknown;
  creationBlock?: number;
};
export type SbtCreationBlockOptions = {
  sessionSlug?: unknown;
  sessionName?: unknown;
  metadata?: { sessionSlug?: unknown; sessionName?: unknown } | null;
  meta?: { sessionSlug?: unknown; sessionName?: unknown } | null;
};
export type DeterministicSbtOptions = {
  useConfiguredDeterministic?: boolean;
  initializeGroupPasswordHash?: boolean;
};

type SbtFactoryDefinition = [
  name: string,
  symbol: string,
  limitedNumber: BigNumberish,
  adminAddress: string,
  mintingEndTime: BigNumberish,
  hasPasswordMint: boolean,
  burnAuth: BigNumberish,
  hashedPasswords: BytesLike[],
];
export type SbtFactoryContract = Contract & {
  sbtCount(): Promise<BigNumber>;
  predictSBTAddress(
    ...args: [salt: string, ...SbtFactoryDefinition, tokenURI: string, groupPasswordHash: string]
  ): Promise<string>;
  predictConfiguredSBTAddress(
    ...args: [salt: string, ...SbtFactoryDefinition, initializeGroupPasswordHash: boolean]
  ): Promise<string>;
  filters: Contract['filters'] & { SBTCreated(address?: string | null): EventFilter };
};
export type SbtReadContract = Contract & {
  name(): Promise<string>;
  symbol(): Promise<string>;
  admin(): Promise<string>;
  getSBTMetadata(): Promise<utils.Result>;
  tokenURI(tokenId: BigNumberish): Promise<string>;
  maxTokens(): Promise<BigNumber>;
  collectionBurnAuth(): Promise<number>;
  mintingEndTime(): Promise<BigNumber>;
  hasPasswordMint(): Promise<boolean>;
  mintMode(): Promise<number>;
  groupPasswordHash(): Promise<string>;
  mintedTokens(): Promise<BigNumber>;
  getHistorySummary(): Promise<utils.Result>;
  isPasswordValid(hashedPassword: BytesLike): Promise<boolean>;
  getTokenIdByOwner(address: string): Promise<BigNumber>;
  balanceOf(address: string): Promise<BigNumber>;
  callStatic: Contract['callStatic'] & {
    claimWithInvite(nonce: BigNumberish, signature: BytesLike): Promise<void>;
  };
  filters: Contract['filters'] & { SBTActivity(): EventFilter };
};

export type SbtRegistryContext = {
  getProviderLocation(providerName: string): providers.ExternalProvider | providers.JsonRpcFetchFunc;
  getRelevantBlockWindowForFilter(
    groupKeyOrCfg: SessionInput,
    options: ReadProviderOptions,
  ): Promise<{ fromBlock: number; toBlock: number }>;
  getSbtMetadata(providerName: string, sbtAddress: string, groupKeyOrCfg?: SessionInput): Promise<SbtMetadata | null>;
};

export type SbtRegistryDeps = {
  ethers: typeof ethers;
  CUSTOM_SBT_ABI: ConstructorParameters<typeof Contract>[1];
  CUSTOM_SBT_INTERFACE: utils.Interface;
  SBT_FACTORY_ABI: ConstructorParameters<typeof Contract>[1];
  SBT_FACTORY_INTERFACE: utils.Interface;
  GAS_FALLBACKS: typeof GAS_FALLBACKS;
  SBT_READ_PROVIDER_OPTIONS: ReadProviderOptions;
  SBT_TOKENURI_METADATA_TIMEOUT_MS: number;
  getSessionAddresses(cfg: SessionConfig | null): Record<string, { address: string; chainId?: number }>;
  normalizeSbtSessionLinkFields: typeof normalizeSbtSessionLinkFields;
  resolveSessionNameValue: typeof resolveSessionNameValue;
  buildArweaveDebugContext(groupKeyOrCfg: SessionInput, source: string, extra: Record<string, unknown>): unknown;
  callWithRetry<T>(fn: () => Promise<T>, label: string): Promise<T>;
  contractsLog: ReturnType<typeof createLogger>;
  createSbtEventScanProgressState: CreateScanProgressState;
  downloadArweaveTextForGroup: ArweaveDownloadOps['downloadArweaveTextForGroup'];
  extractChainId: typeof extractChainId;
  fetchLogsSmartWithProvider: FetchChainLogs;
  getLocalAwareReadProviderForGroup(groupKeyOrCfg: SessionInput, options: ReadProviderOptions): providers.Provider;
  getReadProviderForChain(chainId: number): providers.Provider;
  hasNonZeroHashValue: typeof hasNonZeroHashValue;
  hasPasswordMintForSbtMintMode: typeof hasPasswordMintForSbtMintMode;
  isObj(value: unknown): value is Record<string, unknown>;
  maybeWrapUnsupportedConfiguredDeterministicFactoryError: typeof maybeWrapUnsupportedConfiguredDeterministicFactoryError;
  memoizedResolveSession(groupKeyOrCfg: SessionInput): SessionConfig | null;
  normalizeAddress: typeof normalizeAddress;
  normalizeArweaveUrl: typeof normalizeArweaveUrl;
  normalizeCreate2Salt: typeof normalizeCreate2Salt;
  normalizeSessionNameFields: typeof normalizeSessionNameFields;
  normalizeSessionSlug: typeof normalizeSessionSlug;
  notify: typeof notify;
  parseArweaveTxId: typeof parseArweaveTxId;
  resolveSession(groupKeyOrCfg: SessionInput): SessionConfig | null;
  resolveSessionByName(name: unknown): SessionConfig | null;
  resolveTxGasOverrides: typeof resolveTxGasOverrides;
  rpcLog(...args: unknown[]): void;
  runWithSoftTimeout: typeof runWithSoftTimeout;
  sendContractWriteViaProvider: typeof sendContractWriteViaProvider;
};

export type UriNormalizationOptions = Parameters<typeof normalizeArweaveUrl>[1];

export type SbtMintBurnCountsResult = {
  mintedCountByAddress: CountMap;
  burnedCountByAddress: CountMap;
  mintedEventCount?: number;
  burnedEventCount?: number;
  scannedToBlock?: number | null;
  ok?: boolean;
  [key: string]: unknown;
};
type SbtAddressScan = {
  (
    this: SbtMintContext,
    providerName: string,
    sbtAddress: string,
    fromBlock?: BlockInput,
    toBlock?: BlockInput,
    groupKeyOrCfg?: SessionInput,
  ): Promise<SbtMintBurnCountsResult>;
  _sharedAddressMemo?: Partial<Record<string, { ts: number; value: SbtMintBurnCountsResult }>>;
  _sharedAddressInflight?: Partial<Record<string, Promise<SbtMintBurnCountsResult>>>;
};
export type SbtMintContext = Pick<SbtRegistryContext, 'getProviderLocation'> & {
  getBigNumber(value: BigNumberish): BigNumber;
  getSbtMintBurnCountsByAddress?: SbtAddressScan;
  getCachedSbtMintBurnCountsByAddress: SbtAddressScan;
};
export type SbtMintDeps = Pick<
  SbtRegistryDeps,
  | 'CUSTOM_SBT_ABI'
  | 'GAS_FALLBACKS'
  | 'SBT_READ_PROVIDER_OPTIONS'
  | 'callWithRetry'
  | 'ethers'
  | 'getLocalAwareReadProviderForGroup'
  | 'memoizedResolveSession'
  | 'normalizeAddress'
  | 'resolveTxGasOverrides'
  | 'rpcLog'
  | 'sendContractWriteViaProvider'
> & {
  buildSbtScopeMemoTag(groupKeyOrCfg: SessionInput, config: SessionConfig | null): string;
  cryptoUtils: typeof cryptoUtils;
  inviteLog: ReturnType<typeof createLogger>;
  normalizeSbtHistorySummary: typeof normalizeSbtHistorySummary;
  resolveReadProvider: typeof resolveReadProvider;
};

export type RegistryGateSnapshot = {
  lookupStatus: string;
  sbtAddresses: string[];
  chainId: number | null;
  mode: 'any' | 'all';
  perMemberLimit: number | null;
  error?: string;
};
export type RegistryGateInput = {
  resourceKey?: unknown;
  sbtAddresses?: string[];
  sbts?: Array<{ address?: string }>;
  chainId?: unknown;
  mode?: unknown;
  perMemberLimit?: unknown;
};
export type RegistryGateMap = Record<string, Partial<RegistryGateSnapshot> | undefined>;
export type RegistrySession = {
  slug: string;
  chainId: number | null;
  metadataURI: string;
  encryptedMetadataURI: string;
  adminAddress: string;
  createdAt: number | null;
  updatedAt: number | null;
  sessionId: string;
  sessionIdHex: string;
};
export type RegistrySessionTuple = [string, BigNumberish, string, string, string, BigNumberish, BigNumberish, string?];
export type RegistryReadResults = {
  sessionIdExists: boolean;
  sessionExists: boolean;
  SESSION_CREATION_FEE: BigNumber;
};
export type RegistryReadContract = Contract & {
  [K in keyof RegistryReadResults]: (...args: unknown[]) => Promise<RegistryReadResults[K]>;
} & {
  getSessionBySlug(slug: string): Promise<RegistrySessionTuple>;
  getSessionById(id: string): Promise<RegistrySessionTuple>;
  getSessionCount(): Promise<BigNumber>;
  getSessionSlugByIndex(index: BigNumberish): Promise<string>;
  getResourceGate(slug: unknown, resourceKey: string): Promise<[string[], BigNumber, number, BigNumber]>;
  getSessionFields(slug: unknown, keys: string[]): Promise<string[]>;
  getSessionField(slug: unknown, key: string): Promise<string>;
};
export type RegistryDetails = {
  registryChainId?: number | null;
  chainId?: number | null;
  metadataURI?: string;
  encryptedMetadataURI?: string;
  adminAddress?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  sessionId?: string | null;
  sessionIdHex?: string | null;
  fields?: Record<string, unknown>;
  gateAuthority?: string;
  gatesByResource?: RegistryGateMap;
  metadataLoadState?: string;
  metadata?: Record<string, unknown> | null;
  lastUsableMetadata?: unknown;
  metadataDefaultedContractKeys?: string[];
};
export type RegistryConfig = {
  slug?: string;
  sessionId?: string;
  networkChainId?: number | string | null;
  contracts?: {
    surveys?: { address?: string; chainId?: number | string | null } | null;
    sbtFactory?: { address?: string; chainId?: number | string | null } | null;
    sessionRegistry?: { address?: string; chainId?: number | string | null } | null;
  } | null;
  __registry?: RegistryDetails;
  [key: string]: unknown;
};
export type RegistryChainCache = {
  registryAddress: string;
  chainId: unknown;
  sessions: Record<string, RegistryConfig>;
  sessionsById: Record<string, RegistryConfig>;
  pagination?: { totalCount: number; nextIndex: number; coveredRanges?: Array<[number, number]> };
};
export type RegistryCache = {
  ts: number;
  chains: Record<string, RegistryChainCache>;
  sessions: Record<string, RegistryConfig>;
  groups: Record<string, RegistryConfig>;
  sessionsById: Record<string, RegistryConfig>;
  __hadLoadErrors?: boolean;
  __loadMeta?: {
    hadLoadErrors: boolean;
    hasOlder: boolean;
    pageSize: number;
    loadedChainIds: unknown[];
    requestedSlugs: string[];
    sessionCount: number;
    ts: number;
  };
};
export type RegistryProviderInput = Parameters<typeof cryptoUtils._getProvider>[0];
export type RegistryReadOptions = {
  chainId?: unknown;
  slug?: unknown;
  sessionId?: unknown;
  providerLike?: unknown;
  account?: unknown;
  lit?: { getKey?: unknown } | null;
  bootstrapRpc?: boolean;
  caller?: unknown;
};
export type RegistryWriteOptions = RegistryReadOptions & {
  registryAddress?: unknown;
  sessionChainId?: unknown;
  metadataURI?: unknown;
  encryptedMetadataURI?: unknown;
  gateSelections?: Record<string, RegistryGateInput | null>;
  sessionFields?: Record<string, unknown>;
  fields?: Record<string, unknown>;
  gates?: RegistryGateInput[];
  gasLimitOverride?: unknown;
  gasPriceGwei?: unknown;
  maxFeePerGasGwei?: unknown;
  maxPriorityFeePerGasGwei?: unknown;
  onTxHash?: (entry: { action: string; hash: unknown }, txs: Array<{ action: string; hash: unknown }>) => void;
};

export type SurveyPayloadReadOptions = import('./chainMetadataResolution.js').MetadataReadOptions & {
  withMeta?: boolean;
  _resolvedCfg?: SessionConfig | null;
  _responseReadWindow?: import('./responseReadWindow.js').ResponseReadWindow;
  blockTag?: providers.BlockTag;
};
export type SurveyPayloadReadContext = {
  getBoundedResponseReadWindow(
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<import('./responseReadWindow.js').ResponseReadWindow>;
  getSurveyHash(
    provider: unknown,
    id: unknown,
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<string | null>;
  getQuestionHash(
    provider: unknown,
    id: unknown,
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<string | null>;
  getResponseHash(
    provider: unknown,
    user: unknown,
    id: unknown,
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<string | null>;
  getResponse(
    provider: unknown,
    user: unknown,
    id: unknown,
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<unknown>;
};
export type SurveyReadContract = Contract & {
  getResponse(user: string, id: string, overrides?: { blockTag: providers.BlockTag }): Promise<string>;
  getQuestionHash(id: string): Promise<string>;
  getSurveyHash(id: string): Promise<string>;
};
export type SurveyPayloadReadDeps = {
  ARWEAVE_ACTIVE: boolean;
  HASH_MISS_SENTINEL: string;
  HASH_READ_MAX_ENTRIES: number;
  HASH_READ_TTL_MS: number;
  READ_INFLIGHT: typeof import('../cache/contractScriptsCache.js').READ_INFLIGHT;
  READ_MEMO: typeof import('../cache/contractScriptsCache.js').READ_MEMO;
  STORAGE_BACKENDS: typeof import('../storage/storageRefs.js').STORAGE_BACKENDS;
  STORAGE_RESOURCE_KEYS: typeof import('../storage/storageRefs.js').STORAGE_RESOURCE_KEYS;
  SURVEYS: ethers.ContractInterface;
  arweaveClient: typeof import('../arweave/arweaveClient.js').arweaveClient;
  getSessionAddresses: typeof import('./sessionAddressHelpers.js').getSessionAddresses;
  getTimedMemoValue: typeof import('../cache/contractScriptsCache.js').getTimedMemoValue;
  attachPayloadPointerFields(
    payload: unknown,
    pointer: unknown,
    resource: string,
    storageRef?: import('../storage/storageRefs.js').StorageRef | null,
  ): Record<string, unknown>;
  buildArweaveDebugContext(group: unknown, category: string, extra: Record<string, unknown>): Record<string, unknown>;
  buildArweaveReadModeTag: typeof import('./chainMetadataResolution.js').buildArweaveReadModeTag;
  buildDecryptModeTag: typeof import('./chainMetadataResolution.js').buildDecryptModeTag;
  buildFailureModeTag: typeof import('./chainMetadataResolution.js').buildFailureModeTag;
  buildHashReadInflightKey: typeof import('../cache/contractScriptsCache.js').buildHashReadInflightKey;
  buildHashReadMemoKey: typeof import('../cache/contractScriptsCache.js').buildHashReadMemoKey;
  buildHashUnavailableMetadataError: typeof import('../arweave/arweaveFailureClassifiers.js').buildHashUnavailableMetadataError;
  callWithRetry<T>(task: () => Promise<T>, label: string): Promise<T>;
  cloneJsonSafe(value: unknown): unknown;
  contractsLog: ReturnType<typeof createLogger>;
  cryptoUtils: typeof cryptoUtils;
  ethers: typeof ethers;
  getSurveysReadProviderForSession(group: unknown, cfg: SessionConfig | null, chain: unknown): providers.Provider;
  isCallExceptionError: typeof import('../arweave/arweaveMetadataFailureLog.js').isCallExceptionError;
  isCloudflareStorageResource(cfg: unknown, resource: string): boolean;
  logArweaveMetadataFetchFailure: typeof import('../arweave/arweaveMetadataFailureLog.js').logArweaveMetadataFetchFailure;
  markHashRevertLoggedOnce: typeof import('../cache/contractScriptsCache.js').markHashRevertLoggedOnce;
  normalizeConvictionImportance: typeof import('./contractScripts.payloadNormalizers.js').normalizeConvictionImportance;
  normalizeQuestionFlags: typeof import('./contractScripts.payloadNormalizers.js').normalizeQuestionFlags;
  normalizeSessionNameFields: typeof normalizeSessionNameFields;
  normalizeStorageRef: typeof import('../storage/storageRefs.js').normalizeStorageRef;
  questionHashRevertLogged: Set<string>;
  readPayloadPointerTextForGroup(opts: {
    pointerId: string;
    resource: string;
    groupKeyOrCfg: unknown;
    cfg: SessionConfig | null;
    arweaveOpts?: import('../arweave/arweaveFetchPolicy.js').ArweaveFetchOptions;
  }): Promise<{ text: string; storageRef?: import('../storage/storageRefs.js').StorageRef | null } | null>;
  recordTerminalArweaveInvalidFailure: ArweaveDownloadOps['recordTerminalArweaveInvalidFailure'];
  resolveReadContext(group: unknown): { baseKey: string };
  resolveSession(group: unknown): SessionConfig | null;
  rpcLog(...args: unknown[]): void;
  runInFlightCoalesced<T>(map: Map<string, Promise<T>>, key: string, task: () => Promise<T> | T): Promise<T>;
  setTimedMemoValue: typeof import('../cache/contractScriptsCache.js').setTimedMemoValue;
  surveyHashRevertLogged: Set<string>;
  utils: typeof utils;
  contractMetadataResolutionHelpers: ReturnType<
    typeof import('./chainMetadataResolution.js').createChainMetadataResolutionHelpers
  >;
};

export type SurveyEventReadDeps = Pick<
  SurveyPayloadReadDeps,
  | 'SURVEYS'
  | 'getSessionAddresses'
  | 'contractsLog'
  | 'cryptoUtils'
  | 'ethers'
  | 'getSurveysReadProviderForSession'
  | 'resolveSession'
  | 'rpcLog'
  | 'utils'
> & {
  SURVEYS_INTERFACE: utils.Interface;
  contractEventScanMethods: ReturnType<typeof import('./chainEventScans.js').createChainEventScanMethods>;
  fetchLogsSmartWithProvider: FetchChainLogs;
  isRetryableSurveyResponseReadError(error: unknown): boolean;
};
export type SurveyEventReadContext = SurveyPayloadReadContext &
  Omit<
    ReturnType<typeof import('./contractHelpers.js').createContractHelperMethods>,
    'getRelevantBlockWindowForFilter'
  > & {
    getRelevantBlockWindowForFilter(
      group: unknown,
      opts?: Record<string, unknown> | null,
    ): Promise<{ fromBlock: number; toBlock: number }>;
    getSurveyResponse(
      provider: unknown,
      user: unknown,
      id: unknown,
      group: unknown,
      opts?: SurveyPayloadReadOptions,
    ): Promise<unknown>;
  };

export type SurveyWriteSigner = Pick<import('ethers').Signer, 'getAddress'>;
export type SurveyWriteContract = Partial<Pick<Contract, 'address' | 'interface'>> & {
  surveyHashes?: unknown;
  questionHashes?: unknown;
};
type SurveyWriteProvider<TSigner extends SurveyWriteSigner> = NonNullable<
  Parameters<typeof sendContractWriteViaProvider>[0]['ethersProvider']
> & {
  getSigner(): TSigner;
};
type SurveyWriteReceipt = Partial<Awaited<ReturnType<typeof sendContractWriteViaProvider>>['receipt']> &
  Record<string, unknown>;
type SurveyWriteGasOptions = Parameters<typeof resolveTxGasOverrides>[0];
type SurveyWriteSendOptions = Parameters<typeof sendContractWriteViaProvider>[0];
// Each method resolves its callbacks when needed, so partial adapters can stop at validation.
export type SurveyWriteDeps<
  TContract extends SurveyWriteContract,
  TSigner extends SurveyWriteSigner,
  TReadProvider = never,
> = {
  ARWEAVE_ACTIVE: boolean;
  GAS_FALLBACKS?: Partial<Pick<typeof GAS_FALLBACKS, 'addSurvey' | 'addQuestions' | 'submitResponses'>>;
  STORAGE_RESOURCE_KEYS: Pick<
    typeof import('../storage/storageRefs.js').STORAGE_RESOURCE_KEYS,
    'QUESTIONS' | 'SURVEYS'
  > &
    Partial<Pick<typeof import('../storage/storageRefs.js').STORAGE_RESOURCE_KEYS, 'RESPONSES'>>;
  SURVEYS: ethers.ContractInterface;
  attachStorageRefCompatibilityFields?(
    ...args: Parameters<typeof import('../storage/storageRefs.js').attachStorageRefCompatibilityFields>
  ): unknown;
  clearReadCachesForGroup?(group: unknown): void;
  getSessionAddresses?: typeof import('./sessionAddressHelpers.js').getSessionAddresses;
  getSurveysReadProviderForSession?(group: unknown, cfg: unknown, chain: unknown): TReadProvider | null | undefined;
  resolveArweaveUploadOpts(
    group?: unknown,
    options?: Parameters<typeof import('../arweave/arweaveUploadHelpers.js').resolveArweaveUploadOpts>[1],
  ): Promise<Partial<import('../arweave/arweaveUploadHelpers.js').ArweaveUploadOpts>>;
  refreshSessionRegistryFieldsCache?: typeof import('./sessionRegistry.js').refreshSessionRegistryFieldsCache;
  contractsLog: Pick<ReturnType<typeof createLogger>, 'warn'> &
    Partial<Pick<ReturnType<typeof createLogger>, 'log' | 'error'>>;
  cryptoUtils: Partial<Pick<typeof cryptoUtils, 'hashIdentifier'>> | null;
  ethers: Pick<typeof ethers, 'constants'> & {
    Contract: new (
      address: string,
      contractInterface: ethers.ContractInterface,
      signerOrProvider?: TSigner | TReadProvider,
    ) => TContract;
    providers: {
      Web3Provider: new (
        provider: ConstructorParameters<typeof providers.Web3Provider>[0],
        network?: ConstructorParameters<typeof providers.Web3Provider>[1],
      ) => SurveyWriteProvider<TSigner>;
    };
  };
  hasNonZeroHashValue: typeof hasNonZeroHashValue;
  isCloudflareStorageResource(cfg: unknown, resource: string): boolean;
  memoizedResolveSession?(group: unknown): SessionConfig | null;
  normalizeSessionNameFields?(...args: Parameters<typeof normalizeSessionNameFields>): unknown;
  normalizeSessionSlug(value: unknown): unknown;
  notifyUserFacingTransactionError?: typeof import('./errorClassifiers.js').notifyUserFacingTransactionError;
  resolveSession?(group: unknown): SessionConfig | null;
  resolveStorageSessionSlug(group: unknown, cfg: SessionConfig | null): unknown;
  resolveTxGasOverrides?(
    options: Omit<NonNullable<SurveyWriteGasOptions>, 'contract'> & { contract?: TContract | null },
  ): Promise<NonNullable<NonNullable<SurveyWriteGasOptions>['existingOverrides']>>;
  rpcLog?(...args: unknown[]): void;
  sendContractWriteViaProvider?(
    options: Omit<SurveyWriteSendOptions, 'contract' | 'signer' | 'ethersProvider' | 'expectedFrom'> & {
      contract?: TContract | null;
      signer?: TSigner | null;
      ethersProvider?: SurveyWriteProvider<TSigner> | null;
      expectedFrom?: string;
    },
  ): Promise<{ receipt: SurveyWriteReceipt }>;
  uploadJsonPayloadForContractPointer(options: {
    payload: unknown;
    resource: string;
    groupKeyOrCfg: unknown;
    cfg: SessionConfig | null;
    arweaveUploadOpts?: Partial<import('../arweave/arweaveUploadHelpers.js').ArweaveUploadOpts>;
    uploadWithRetry?: boolean;
    storageContext?: Record<string, unknown>;
    requestId?: string;
  }): Promise<{ pointerBytes: string; arweaveTxId?: unknown; storageRef?: unknown }>;
  utils: typeof utils;
  validateNoLockedPlaintextInPayload: typeof import('../arweave/noLeakPayloads.js').validateNoLockedPlaintextInPayload;
};

export type SurveyWriteContext = Pick<SurveyPayloadReadContext, 'getResponseHash' | 'getResponse'> & {
  getSurveyDataById(
    provider: unknown,
    id: unknown,
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<unknown>;
  getProviderLocation(providerName: unknown): providers.ExternalProvider | providers.JsonRpcFetchFunc;
  getSurveyResponse(
    provider: unknown,
    user: unknown,
    id: unknown,
    group: unknown,
    opts?: SurveyPayloadReadOptions,
  ): Promise<unknown>;
};
