import { ethers } from 'ethers';
import { getArweaveTextCacheEntry } from './arweaveClientCaches';
import { getFailureCacheEntry } from './arweaveFailureCache';
import { createArweaveDownloadOps } from './arweaveDownload';
import { createContractScriptsCache } from '../cache/contractScriptsCache';
import { initCacheManager, removeCache } from '../cache/cacheScripts';

const groupKeyOrCfg = { slug: 'refresh-fixture', networkChainId: 11155420, contracts: {} };
const cache = createContractScriptsCache({
  resolveSession: () => groupKeyOrCfg,
  normalizeSessionSlug: (value) => String(value || ''),
  getSessionAddresses: () => ({}),
  shouldBypassSessionScopeWindow: () => false,
  sessionRegistryStore: { getSessionConfig: () => null },
  sessionRegistryUtils: {
    toRegistrySlug: (value) => value,
    getRegistryContract: () => null,
    upsertSessionRegistryCache: () => {},
  },
  DEFAULT_CHAIN_ID: 11155420,
  contractsLog: { warn: () => {} },
  parsePositiveBlockNumber: (value) => Number(value) || null,
  ethers,
});
const ops = createArweaveDownloadOps(cache);
const options = {
  gateways: ['https://gateway.example.test'],
  retries: 0,
  disableExistencePrecheck: true,
  includeRawRoute: false,
  includeTxDataRoute: false,
  useWayfinder: false,
};
const response = (body, status = 200) => ({
  ok: status === 200,
  status,
  text: async () => body,
  headers: { get: () => 'application/json' },
});
const read = (txId, arweaveOpts = {}) =>
  ops.downloadArweaveTextForGroup({ txId, groupKeyOrCfg, arweaveOpts: { ...options, ...arweaveOpts } });

beforeAll(() => initCacheManager());
beforeEach(async () => {
  globalThis.CE_ARWEAVE_DIRECT_TO_AR_IO = false;
  global.fetch = jest.fn();
  await removeCache('questionsCache', groupKeyOrCfg.slug);
  cache.clearReadCachesForGroup(groupKeyOrCfg);
});
afterAll(async () => {
  delete globalThis.CE_ARWEAVE_DIRECT_TO_AR_IO;
  await removeCache('questionsCache', groupKeyOrCfg.slug);
});

test('a forced refresh fetches healthy metadata after cached malformed text', async () => {
  global.fetch.mockResolvedValueOnce(response('{bad')).mockResolvedValueOnce(response('{"title":"Recovered"}'));
  expect(await read('forced-recovery')).toBe('{bad');
  expect(JSON.parse(await read('forced-recovery', { cacheBypass: true }))).toEqual({ title: 'Recovered' });
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('invalid JSON is evicted from both caches and the next ordinary read recovers', async () => {
  global.fetch.mockResolvedValueOnce(response('{bad')).mockResolvedValueOnce(response('{"title":"Recovered"}'));
  expect(await read('ordinary-recovery')).toBe('{bad');
  await ops.recordTerminalArweaveInvalidFailure({ txId: 'ordinary-recovery', groupKeyOrCfg, message: 'Invalid JSON' });
  expect(await cache.readArweaveTxCacheEntry({ txId: 'ordinary-recovery', groupKeyOrCfg })).toBeNull();
  expect(JSON.parse(await read('ordinary-recovery'))).toEqual({ title: 'Recovered' });
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('ordinary good reads stay cached', async () => {
  global.fetch.mockResolvedValue(response('{"title":"Cached"}'));
  expect(await read('normal-cache')).toBe(await read('normal-cache'));
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('a forced refresh does not reuse either layer of an in-flight request', async () => {
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  global.fetch
    .mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    })
    .mockResolvedValue(response('{"fresh":true}'));
  const earlier = read('inflight-refresh');
  await ready;
  const fresh = read('inflight-refresh', { cacheBypass: true });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const count = global.fetch.mock.calls.length;
  release(response('{"old":true}'));
  expect(await fresh).toBe('{"fresh":true}');
  await earlier;
  expect(count).toBe(2);
});

test.each([200, 503])('a late HTTP %i cannot undo a newer forced refresh in either cache', async (status) => {
  const txId = 'late-refresh-' + status;
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  global.fetch
    .mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    })
    .mockResolvedValue(response('fresh'));
  const earlier = read(txId).catch(() => null);
  await ready;
  expect(await read(txId, { cacheBypass: true })).toBe('fresh');
  const later = read(txId);
  release(response('old', status));
  await earlier;
  expect(await later).toBe('fresh');
  expect(await read(txId)).toBe('fresh');
  expect(getArweaveTextCacheEntry(txId)?.text).toBe('fresh');
  expect(getFailureCacheEntry(txId)).toBeNull();
  expect(await cache.readArweaveTxFailureCacheEntry({ txId, groupKeyOrCfg })).toBeNull();
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('only the newest of two forced refreshes can populate the text caches', async () => {
  const txId = 'two-forced-refreshes';
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  global.fetch
    .mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    })
    .mockResolvedValue(response('new'));
  const earlier = read(txId, { cacheBypass: true });
  await ready;
  expect(await read(txId, { cacheBypass: true })).toBe('new');
  release(response('old'));
  await earlier;
  expect(await read(txId)).toBe('new');
  expect(getArweaveTextCacheEntry(txId)?.text).toBe('new');
});

test('a forced refresh bypasses both layers of failure cooldowns', async () => {
  global.fetch.mockResolvedValueOnce(response('Unavailable', 503)).mockResolvedValue(response('{"recovered":true}'));
  await expect(read('failure-refresh')).rejects.toThrow();
  expect(await read('failure-refresh', { cacheBypass: true })).toBe('{"recovered":true}');
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('a forced refresh does not read unavailable persistent caches', async () => {
  const unavailable = jest.fn(async () => {
    throw new Error('Cache unavailable');
  });
  const forced = createArweaveDownloadOps({
    ...cache,
    readArweaveTxCacheEntry: unavailable,
    readArweaveTxFailureCacheEntry: unavailable,
  });
  global.fetch.mockResolvedValue(response('{"fresh":true}'));
  expect(
    await forced.downloadArweaveTextForGroup({
      txId: 'unavailable-cache',
      groupKeyOrCfg,
      arweaveOpts: { ...options, cacheBypass: true },
    }),
  ).toBe('{"fresh":true}');
  expect(unavailable).not.toHaveBeenCalled();
});

test('a gateway invalid failure can recover after its bounded terminal recheck', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  global.fetch
    .mockResolvedValueOnce(response('Gateway unavailable', 522))
    .mockResolvedValue(response('{"recovered":true}'));
  try {
    await expect(read('terminal-recovery')).rejects.toThrow();
    await expect(read('terminal-recovery')).rejects.toThrow();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 30 * 60 * 1000 + 1);
    expect(await read('terminal-recovery')).toBe('{"recovered":true}');
    expect(await read('terminal-recovery')).toBe('{"recovered":true}');
    expect(global.fetch).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});

test.each(['refresh-fails-first', 'refresh-fails-second'])(
  'an ordinary read overtaken by a failing forced refresh stays cached (%s)',
  async (order) => {
    const txId = `overtaken-failed-refresh-${order}`;
    let releaseFirst;
    let releaseSecond;
    let firstStarted;
    let secondStarted;
    const firstReady = new Promise((resolve) => {
      firstStarted = resolve;
    });
    const secondReady = new Promise((resolve) => {
      secondStarted = resolve;
    });
    global.fetch
      .mockImplementationOnce(() => {
        firstStarted();
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      })
      .mockImplementationOnce(() => {
        secondStarted();
        return new Promise((resolve) => {
          releaseSecond = resolve;
        });
      });

    const earlier = read(txId);
    await firstReady;
    const forced = read(txId, { cacheBypass: true });
    await secondReady;

    if (order === 'refresh-fails-first') {
      releaseSecond(response('Gateway error', 503));
      await expect(forced).rejects.toThrow();
      releaseFirst(response('{"cached":true}'));
      expect(await earlier).toBe('{"cached":true}');
    } else {
      releaseFirst(response('{"cached":true}'));
      expect(await earlier).toBe('{"cached":true}');
      releaseSecond(response('Gateway error', 503));
      await expect(forced).rejects.toThrow();
    }

    expect(getArweaveTextCacheEntry(txId)?.text).toBe('{"cached":true}');
    expect(getFailureCacheEntry(txId)).toBeNull();
    expect((await cache.readArweaveTxCacheEntry({ txId, groupKeyOrCfg }))?.text).toBe('{"cached":true}');
    expect(await cache.readArweaveTxFailureCacheEntry({ txId, groupKeyOrCfg })).toBeNull();
    expect(await read(txId)).toBe('{"cached":true}');
    expect(global.fetch).toHaveBeenCalledTimes(2);
  },
);

test('settles fetch sequence before async IndexedDB persistence so slow stale reads cannot overwrite fresh writes', async () => {
  const txId = 'mid-persist-race';
  let releaseFirstFetch;
  let firstFetchStarted;
  const firstReady = new Promise((resolve) => {
    firstFetchStarted = resolve;
  });
  let releasePersist;
  let persistStarted;
  const persistEntered = new Promise((resolve) => {
    persistStarted = resolve;
  });
  const delayedOps = createArweaveDownloadOps({
    ...cache,
    writeArweaveTxCacheEntry: async (entry) => {
      if (entry.text === '{"fresh":true}') {
        persistStarted();
        await new Promise((resolve) => {
          releasePersist = resolve;
        });
      }
      return cache.writeArweaveTxCacheEntry(entry);
    },
  });
  global.fetch
    .mockImplementationOnce(() => {
      firstFetchStarted();
      return new Promise((resolve) => {
        releaseFirstFetch = resolve;
      });
    })
    .mockResolvedValueOnce(response('{"fresh":true}'));

  const stalePromise = delayedOps.downloadArweaveTextForGroup({
    txId,
    groupKeyOrCfg,
    arweaveOpts: options,
  });
  await firstReady;

  const freshPromise = delayedOps.downloadArweaveTextForGroup({
    txId,
    groupKeyOrCfg,
    arweaveOpts: { ...options, cacheBypass: true },
  });
  await persistEntered;

  // Stale fetch resolves while fresh fetch is still awaiting writeArweaveTxCacheEntry
  releaseFirstFetch(response('{"stale":true}'));
  expect(await stalePromise).toBe('{"stale":true}');
  releasePersist();
  expect(await freshPromise).toBe('{"fresh":true}');

  expect((await cache.readArweaveTxCacheEntry({ txId, groupKeyOrCfg }))?.text).toBe('{"fresh":true}');
});
