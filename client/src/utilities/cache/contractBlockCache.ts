import type { ethers } from 'ethers';

export type ContractBlockProvider = {
  getBlock: (blockNumber: number | string) => Promise<ethers.providers.Block>;
};

type ContractBlockCacheEntry = {
  block: ethers.providers.Block;
  timestamp: number;
};

type ResolveContractBlockInput = {
  provider: ContractBlockProvider;
  blockNumber: number | string;
  chainKey?: string;
  ttlMs: number;
  maxEntries: number;
  callWithRetry: <T>(operation: () => Promise<T>, operationName: string) => Promise<T>;
};

const blocks = new Map<string, ContractBlockCacheEntry>();
const pending = new Map<string, Promise<ethers.providers.Block>>();
const providerKeys = new WeakMap<ContractBlockProvider, number>();
let nextProviderKey = 0;

const cacheKeyForBlock = (provider: ContractBlockProvider, chainKey: string, blockNumber: number | string): string => {
  if (chainKey && chainKey !== 'default') return `${chainKey}_${blockNumber}`;
  // Without a chain key, the same height can refer to different networks.
  if (!providerKeys.has(provider)) providerKeys.set(provider, ++nextProviderKey);
  return `provider:${providerKeys.get(provider)}_${blockNumber}`;
};

export const resolveContractBlockWithCache = async ({
  provider,
  blockNumber,
  chainKey = 'default',
  ttlMs,
  maxEntries,
  callWithRetry,
}: ResolveContractBlockInput): Promise<ethers.providers.Block> => {
  const key = cacheKeyForBlock(provider, chainKey, blockNumber);
  const cached = blocks.get(key);
  if (cached && Date.now() - cached.timestamp < ttlMs) return cached.block;

  const active = pending.get(key);
  if (active) return active;
  const request = callWithRetry(() => provider.getBlock(blockNumber), `getBlock(${blockNumber})`);
  pending.set(key, request);
  try {
    const block = await request;
    // A head that has not propagated yet may be null. Retry on the next read.
    if (!block || pending.get(key) !== request) return block;
    const limit = Math.max(0, Math.floor(Number(maxEntries) || 0));
    const now = Date.now();
    blocks.delete(key);
    // Map insertion order is the save order. Prune only the expired or
    // oversized prefix, without sorting the full cache on every block.
    for (const [oldest, entry] of blocks) {
      if (blocks.size < limit && now - entry.timestamp < ttlMs) break;
      blocks.delete(oldest);
    }
    if (limit > 0 && ttlMs > 0) blocks.set(key, { block, timestamp: now });
    return block;
  } finally {
    if (pending.get(key) === request) pending.delete(key);
  }
};

export const __test__contractBlockCache = {
  clear: (): void => {
    blocks.clear();
    pending.clear();
  },
  keys: (): string[] => Array.from(blocks.keys()),
};
