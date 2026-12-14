import { presentFixture } from './web3.testUtils';
import { web3Runtime } from './web3.testUtils';
import { __test__resetRpcReadCache, evictExpiredEntries, wrapEthersJsonRpcSend } from './rpcReadCache.js';

const getCache = () => presentFixture(web3Runtime.__CE_RPC_READ_CACHE__);
const RPC_META = Object.freeze({
  chainId: 84532,
  providerKey: 'base-sepolia-test',
  url: 'https://rpc.test.invalid',
});
const LOG_ADDRESS = '0x00000000000000000000000000000000000000aa';

const createWrappedProvider = (
  sendImpl: (method: string, params: unknown[]) => Promise<unknown>,
  meta: { chainId: number; providerKey: string; url: string } = RPC_META,
) => {
  const originalSend = jest.fn(sendImpl);
  const provider = { send: originalSend };
  wrapEthersJsonRpcSend(provider, meta);
  return { originalSend, provider };
};

describe('rpcReadCache evictExpiredEntries', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    delete web3Runtime.CE_RPC_CACHE_DISABLED;
    delete web3Runtime.ENABLE_RPC_DEBUG_STATS;
    delete web3Runtime.ENABLE_RPC_DEBUG_TRACE;
    delete web3Runtime.__CE_RPC_READ_CACHE__;
    evictExpiredEntries();
    __test__resetRpcReadCache();
  });

  afterEach(() => {
    __test__resetRpcReadCache();
    delete web3Runtime.CE_RPC_CACHE_DISABLED;
    delete web3Runtime.ENABLE_RPC_DEBUG_STATS;
    delete web3Runtime.ENABLE_RPC_DEBUG_TRACE;
    delete web3Runtime.__CE_RPC_READ_CACHE__;
    jest.restoreAllMocks();
  });

  it('removes entries where expiresAt is before Date.now()', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000);

    const cache = getCache();
    cache.cacheByMethod.eth_call.set('expired-call', { value: 'call', expiresAt: 999 });
    cache.cacheByMethod.eth_call.set('fresh-call', { value: 'call-fresh', expiresAt: 1_001 });
    cache.cacheByMethod.eth_getLogs.set('expired-logs', { value: 'logs', expiresAt: 500 });

    expect(evictExpiredEntries()).toBe(2);
    expect(Array.from(cache.cacheByMethod.eth_call.keys())).toEqual(['fresh-call']);
    expect(Array.from(cache.cacheByMethod.eth_getLogs.keys())).toEqual([]);
  });

  it('keeps entries where expiresAt is after Date.now()', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000);

    const cache = getCache();
    cache.cacheByMethod.eth_blockNumber.set('fresh-block', { value: '0x10', expiresAt: 1_001 });
    cache.cacheByMethod.eth_chainId.set('fresh-chain', { value: '0x14a34', expiresAt: 2_000 });

    expect(evictExpiredEntries()).toBe(0);
    expect(Array.from(cache.cacheByMethod.eth_blockNumber.keys())).toEqual(['fresh-block']);
    expect(Array.from(cache.cacheByMethod.eth_chainId.keys())).toEqual(['fresh-chain']);
  });

  it('separates structured block references, transaction input and call overrides', async () => {
    let reads = 0;
    const { provider } = createWrappedProvider(async () => ++reads);
    const tx = { to: LOG_ADDRESS, input: '0x1111' };
    const hash = '0x' + '12'.repeat(32);
    const first = [tx, { blockHash: hash, requireCanonical: true }];
    for (const params of [
      first,
      [tx, { blockHash: hash, requireCanonical: false }],
      [tx, { blockNumber: '0x20' }],
      [tx, 'latest'],
      [{ ...tx, input: '0x2222' }, 'latest'],
      [tx, 'latest', { [LOG_ADDRESS]: { balance: '0x1' } }],
      [tx, 'latest', { [LOG_ADDRESS]: { balance: '0x2' } }],
    ]) {
      const expected = reads + 1;
      expect(await provider.send('eth_call', params)).toBe(expected);
    }
    expect(await provider.send('eth_call', [tx, { requireCanonical: true, blockHash: hash }])).toBe(1);
  });

  it('rechecks latest reads when this provider observes a newer block inside the TTL', async () => {
    let head = 100;
    const { provider } = createWrappedProvider(async (method) =>
      method === 'eth_getBlockByNumber' ? { number: head } : method === 'eth_getLogs' ? [head] : head,
    );
    const block = () => provider.send('eth_getBlockByNumber', ['latest', false]);
    const latest = () =>
      Promise.all([
        provider.send('eth_blockNumber', []),
        provider.send('eth_call', [{ to: LOG_ADDRESS, data: '0x1234' }, 'latest']),
        provider.send('eth_getLogs', [{ address: LOG_ADDRESS, fromBlock: '0x10', toBlock: 'latest' }]),
      ]);
    await block();
    expect(await latest()).toEqual([100, 100, [100]]);
    head = 101;
    await block();
    expect(await latest()).toEqual([101, 101, [101]]);
  });

  it('treats safe-to-numeric eth_getLogs filters as short-lived instead of immutable', async () => {
    let now = 1_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    let callCount = 0;
    const { originalSend, provider } = createWrappedProvider(async () => ({ id: ++callCount }));
    const filter = { fromBlock: 'safe', toBlock: '0x10', topics: [] };

    await expect(provider.send('eth_getLogs', [filter])).resolves.toEqual({ id: 1 });

    now = 4_100;

    await expect(provider.send('eth_getLogs', [{ ...filter }])).resolves.toEqual({ id: 2 });
    expect(originalSend).toHaveBeenCalledTimes(2);
  });

  describe.each(['eth_call', 'eth_getLogs'])('%s near the chain head', (method) => {
    const paramsAt = (block: number) =>
      method === 'eth_call'
        ? [{ to: LOG_ADDRESS, data: '0x1234' }, `0x${block.toString(16)}`]
        : [{ address: LOG_ADDRESS, fromBlock: '0x1', toBlock: `0x${block.toString(16)}` }];

    it.each([0, 64, 65])('expires a read %i blocks behind the observed head at the right boundary', async (depth) => {
      let now = 1_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      let reads = 0;
      const { provider } = createWrappedProvider(async (rpcMethod) =>
        rpcMethod === 'eth_blockNumber' ? '0x100' : ++reads,
      );
      await provider.send('eth_blockNumber', []);
      const params = paramsAt(256 - depth);
      expect(await provider.send(method, params)).toBe(1);
      now += 1_999;
      expect(await provider.send(method, params)).toBe(1);
      now += 1;
      expect(await provider.send(method, params)).toBe(depth <= 64 ? 2 : 1);
      now = 601_000;
      expect(await provider.send(method, params)).toBe(depth <= 64 ? 3 : 2);
    });

    it('uses short caching until this provider has observed a head', async () => {
      let now = 1_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const other = createWrappedProvider(async () => '0x1000', { ...RPC_META, url: 'https://other.invalid' });
      await other.provider.send('eth_blockNumber', []);
      let reads = 0;
      const { provider } = createWrappedProvider(async () => ++reads);
      expect(await provider.send(method, paramsAt(10))).toBe(1);
      now += 2_000;
      expect(await provider.send(method, paramsAt(10))).toBe(2);
    });

    it('learns the latest block from block details and shares it only with the same provider', async () => {
      let now = 1_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const observer = createWrappedProvider(async () => ({ number: '0x100' }));
      await observer.provider.send('eth_getBlockByNumber', ['latest', false]);
      let reads = 0;
      const { provider } = createWrappedProvider(async () => ++reads);
      expect(await provider.send(method, paramsAt(192))).toBe(1);
      expect(await provider.send(method, paramsAt(191))).toBe(2);
      now += 2_000;
      expect(await provider.send(method, paramsAt(192))).toBe(3);
      expect(await provider.send(method, paramsAt(191))).toBe(2);
    });
  });

  it.each([
    [
      'single-address arrays to the same key as a plain address',
      { address: LOG_ADDRESS, fromBlock: '0x1', toBlock: '0x1', topics: [] },
      { address: [LOG_ADDRESS], fromBlock: '0x1', toBlock: '0x1', topics: [] },
    ],
    [
      'empty-address arrays to the same key as a missing address',
      { address: [], fromBlock: '0x1', toBlock: '0x1', topics: [] },
      { fromBlock: '0x1', toBlock: '0x1', topics: [] },
    ],
    [
      'missing block tags to the same key as explicit latest tags',
      { address: LOG_ADDRESS, topics: [] },
      { address: LOG_ADDRESS, fromBlock: 'latest', toBlock: 'latest', topics: [] },
    ],
  ])('normalizes eth_getLogs cache keys for %s', async (_label, firstFilter, secondFilter) => {
    let callCount = 0;
    const { originalSend, provider } = createWrappedProvider(async () => ({ id: ++callCount }));

    await expect(provider.send('eth_getLogs', [firstFilter])).resolves.toEqual({ id: 1 });
    await expect(provider.send('eth_getLogs', [secondFilter])).resolves.toEqual({ id: 1 });

    expect(originalSend).toHaveBeenCalledTimes(1);
  });

  it('backs off an endpoint exponentially after HTTP 429s instead of issuing more sends', async () => {
    let now = 10_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    let callCount = 0;
    const { originalSend, provider } = createWrappedProvider(async () => {
      callCount += 1;
      if (callCount <= 2) {
        throw Object.assign(new Error('Too Many Requests'), { status: 429 });
      }
      return '0x14a34';
    });

    await expect(provider.send('eth_blockNumber', [])).rejects.toMatchObject({ status: 429 });

    let state = Array.from(getCache().rateLimits.values())[0];
    expect(state.retryAfterMs).toBe(60000);

    await expect(provider.send('eth_getBalance', [LOG_ADDRESS, 'latest'])).rejects.toMatchObject({
      code: 'CE_RPC_RATE_LIMIT_BACKOFF',
      status: 429,
    });
    expect(originalSend).toHaveBeenCalledTimes(1);

    now += state.retryAfterMs + 1;
    await expect(provider.send('eth_getBalance', [LOG_ADDRESS, 'latest'])).rejects.toMatchObject({ status: 429 });

    state = Array.from(getCache().rateLimits.values())[0];
    expect(state.retryAfterMs).toBe(120000);

    await expect(provider.send('eth_chainId', [])).rejects.toMatchObject({
      code: 'CE_RPC_RATE_LIMIT_BACKOFF',
      status: 429,
    });
    expect(originalSend).toHaveBeenCalledTimes(2);

    now += state.retryAfterMs + 1;
    await expect(provider.send('eth_chainId', [])).resolves.toBe('0x14a34');

    expect(originalSend).toHaveBeenCalledTimes(3);
    expect(Array.from(getCache().rateLimits.values())).toEqual([]);
  });

  it('shields neighboring in-flight endpoint reads after the first request records a 429', async () => {
    let rejectFirst: (reason?: unknown) => void = () => {
      throw new Error('Expected a pending fixture');
    };
    let callCount = 0;
    const { originalSend, provider } = createWrappedProvider(async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      }
      return '0x14a34';
    });

    const first = provider.send('eth_blockNumber', []);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = provider.send('eth_getBalance', [LOG_ADDRESS, 'latest']);
    await Promise.resolve();

    rejectFirst(Object.assign(new Error('Too Many Requests'), { status: 429 }));

    await expect(first).rejects.toMatchObject({ status: 429 });
    await expect(second).rejects.toMatchObject({
      code: 'CE_RPC_RATE_LIMIT_BACKOFF',
      status: 429,
    });
    expect(originalSend).toHaveBeenCalledTimes(1);
  });

  it('keeps a slow neighboring request behind the endpoint gate before applying 429 backoff', async () => {
    jest.useFakeTimers();
    let rejectFirst: (reason?: unknown) => void = () => {
      throw new Error('Expected a pending fixture');
    };
    const { originalSend, provider } = createWrappedProvider(async () => {
      if (originalSend.mock.calls.length === 1) {
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      }
      return '0x14a34';
    });

    const first = provider.send('eth_blockNumber', []);
    await Promise.resolve();
    const second = provider.send('eth_getBalance', [LOG_ADDRESS, 'latest']);
    await Promise.resolve();

    jest.advanceTimersByTime(501);
    await Promise.resolve();
    expect(originalSend).toHaveBeenCalledTimes(1);

    rejectFirst(Object.assign(new Error('Too Many Requests'), { status: 429 }));
    await expect(first).rejects.toMatchObject({ status: 429 });
    await expect(second).rejects.toMatchObject({
      code: 'CE_RPC_RATE_LIMIT_BACKOFF',
      status: 429,
    });
    expect(originalSend).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('does not release a thundering herd after a successful endpoint read', async () => {
    let resolveFirst: (value: unknown) => void = () => {
      throw new Error('Expected a pending fixture');
    };
    let callCount = 0;
    const { originalSend, provider } = createWrappedProvider(async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      if (callCount === 2) {
        throw Object.assign(new Error('Too Many Requests'), { status: 429 });
      }
      return 'unexpected-network-send';
    });

    const first = provider.send('eth_blockNumber', []);
    const neighbors = Array.from({ length: 12 }, (_, index) =>
      provider.send('eth_getBalance', [`0x${String(index + 1).padStart(40, '0')}`, 'latest']),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(originalSend).toHaveBeenCalledTimes(1);

    resolveFirst('0x1');
    await expect(first).resolves.toBe('0x1');
    const settled = await Promise.allSettled(neighbors);

    expect(settled).toHaveLength(12);
    expect(settled.every((entry) => entry.status === 'rejected')).toBe(true);
    expect(originalSend).toHaveBeenCalledTimes(2);
    expect(Array.from(getCache().rateLimits.values())[0]?.retryAfterMs).toBe(60000);
  });

  it('opens the endpoint cooldown circuit after HTTP 403 responses', async () => {
    const { originalSend, provider } = createWrappedProvider(async () => {
      throw Object.assign(new Error('Forbidden'), { status: 403 });
    });

    await expect(provider.send('eth_getLogs', [{ fromBlock: '0x1', toBlock: 'latest' }])).rejects.toMatchObject({
      status: 403,
    });
    await expect(provider.send('eth_getBalance', [LOG_ADDRESS, 'latest'])).rejects.toMatchObject({
      code: 'CE_RPC_RATE_LIMIT_BACKOFF',
    });

    expect(originalSend).toHaveBeenCalledTimes(1);
  });

  it('lets fallback callers skip a cooling-down primary endpoint without another network send', async () => {
    const primary = createWrappedProvider(async () => {
      throw Object.assign(new Error('Too Many Requests'), { status: 429 });
    });
    const secondary = createWrappedProvider(async () => '0x14a34', {
      ...RPC_META,
      url: 'https://rpc-fallback.test.invalid',
    });
    const requestWithFallback = async () => {
      try {
        return await primary.provider.send('eth_getBalance', [LOG_ADDRESS, 'latest']);
      } catch (_) {
        return secondary.provider.send('eth_getBalance', [LOG_ADDRESS, 'latest']);
      }
    };

    await expect(requestWithFallback()).resolves.toBe('0x14a34');
    await expect(requestWithFallback()).resolves.toBe('0x14a34');

    expect(primary.originalSend).toHaveBeenCalledTimes(1);
    expect(secondary.originalSend).toHaveBeenCalledTimes(2);
  });
});
