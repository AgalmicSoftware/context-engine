import { optionalFixtureField } from './cache.testUtils';
import {
  presentFixture,
  fixtureRecord,
  readFixturePath,
  fireFixtureHandler,
  type CacheData,
  type CacheUpdateFixture,
  type TabBroadcastFixture,
  type SentFixture,
  type TransactionFixture,
  type RequestFixture,
} from './cache.testUtils';
import {
  cacheRuntime,
  navigatorRuntime,
  type StoreFixture,
  type BroadcastFixture,
  type MessageFixture,
  type MessageHandler,
} from './cache.testUtils';
import { deepClone } from './cache.testUtils';
export {};

const makeLogger = () => ({
  log: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
});

const { installFakeWebLocks }: typeof import('../audio/webLocks.testUtils') = require('../audio/webLocks.testUtils');

const BROADCAST_CHANNEL_NAME = 'ce_dg_cache_updates_v1';
const BASELINE_BROADCAST_CHANNEL = global.BroadcastChannel;

const shouldFail = (counterMap: Record<string, number> = {}, key = '') => {
  const raw = Number(counterMap[key] || 0);
  if (!Number.isFinite(raw) || raw <= 0) return false;
  counterMap[key] = raw - 1;
  return true;
};

const waitForCondition = async (predicate: () => boolean, label = 'condition') => {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const loadCacheScripts = ({
  failProbe = false,
  failSetByKey = {},
  failGetByKey = {},
  failDelByKey = {},
  withBroadcastChannel = false,
}: {
  failProbe?: boolean;
  failSetByKey?: Record<string, number>;
  failGetByKey?: Record<string, number>;
  failDelByKey?: Record<string, number>;
  withBroadcastChannel?: boolean;
} = {}) => {
  jest.resetModules();
  const idbStatesByStore = new Map<string, Map<string, unknown>>();
  const setFailures = { ...failSetByKey };
  const getFailures = { ...failGetByKey };
  const delFailures = { ...failDelByKey };
  const broadcastChannels: BroadcastFixture[] = [];
  let idbState: Map<string, unknown> | null = null;
  let defaultStore: StoreFixture | null = null;

  const resolveStoreKey = (store?: StoreFixture) => {
    const effectiveStore = store || defaultStore;
    const dbName = String(effectiveStore?.dbName || 'default');
    const storeName = String(effectiveStore?.storeName || 'default');
    return `${dbName}::${storeName}`;
  };
  const getStoreState = (store?: StoreFixture) => {
    const key = resolveStoreKey(store);
    if (!idbStatesByStore.has(key)) {
      const next = new Map<string, unknown>();
      idbStatesByStore.set(key, next);
      if (!idbState) idbState = next;
    }
    const state = idbStatesByStore.get(key);
    if (!state) throw new Error('Expected the fixture store');
    return state;
  };

  if (withBroadcastChannel) {
    class MockBroadcastChannel {
      name: string;
      listeners: Set<MessageHandler>;
      onmessage: MessageHandler | null;
      postMessage: jest.Mock<void, [unknown]>;
      constructor(name: string) {
        this.name = name;
        this.listeners = new Set();
        this.onmessage = null;
        this.postMessage = jest.fn();
        broadcastChannels.push(this);
      }

      addEventListener(type: string, handler: MessageHandler) {
        if (type !== 'message' || typeof handler !== 'function') return;
        this.listeners.add(handler);
      }

      removeEventListener(type: string, handler: MessageHandler) {
        if (type !== 'message' || typeof handler !== 'function') return;
        this.listeners.delete(handler);
      }

      emitMessage(data: unknown) {
        const evt = { data };
        this.listeners.forEach((handler) => {
          try {
            handler(evt);
          } catch (_) {}
        });
        if (typeof this.onmessage === 'function') {
          this.onmessage(evt);
        }
      }

      close() {}
    }

    cacheRuntime.BroadcastChannel = MockBroadcastChannel;
  } else {
    cacheRuntime.BroadcastChannel = BASELINE_BROADCAST_CHANNEL;
  }

  const idb = {
    createStore: jest.fn((dbName: string, storeName: string) => {
      const store = { dbName, storeName };
      if (!defaultStore) defaultStore = store;
      getStoreState(store);
      return store;
    }),
    get: jest.fn(async (key: string, store?: StoreFixture) => {
      if (shouldFail(getFailures, key)) {
        throw new Error(`IDB get failed for ${key}`);
      }
      const state = getStoreState(store);
      return state.has(key) ? deepClone(state.get(key)) : undefined;
    }),
    set: jest.fn(async (key: string, value: unknown, store?: StoreFixture) => {
      if (failProbe && key === '__dg_cache_probe__') {
        throw new Error('IDB probe failed');
      }
      if (shouldFail(setFailures, key)) {
        throw new Error(`IDB set failed for ${key}`);
      }
      const state = getStoreState(store);
      state.set(key, deepClone(value));
    }),
    del: jest.fn(async (key: string, store?: StoreFixture) => {
      if (shouldFail(delFailures, key)) {
        throw new Error(`IDB del failed for ${key}`);
      }
      const state = getStoreState(store);
      state.delete(key);
    }),
    entries: jest.fn(async (store?: StoreFixture) => {
      const state = getStoreState(store);
      return Array.from(state.entries()).map(([key, value]) => [key, deepClone(value)]);
    }),
    getStoreState: (dbName: string, storeName: string) => getStoreState({ dbName, storeName }),
  };

  jest.doMock('./cacheScripts.idb.impl.js', () => ({
    createStore: idb.createStore,
    get: idb.get,
    set: idb.set,
    del: idb.del,
    entries: idb.entries,
  }));
  jest.doMock('../logging.js', () => ({
    createLogger: () => makeLogger(),
  }));

  const cacheScripts: typeof import('./cacheScripts.js') = require('./cacheScripts.js');
  const emitBroadcastMessage = (data: unknown, name = BROADCAST_CHANNEL_NAME) => {
    broadcastChannels
      .filter((channel) => channel && channel.name === name)
      .forEach((channel) => channel.emitMessage(data));
  };
  const initialState = (): Map<string, unknown> => {
    if (!idbState) throw new Error('Expected the initial fixture store');
    return idbState;
  };
  return { cacheScripts, idb, idbState: initialState(), broadcastChannels, emitBroadcastMessage };
};

describe('cacheScripts', () => {
  beforeEach(() => {
    localStorage.clear();
    cacheRuntime.BroadcastChannel = BASELINE_BROADCAST_CHANNEL;
  });

  afterEach(() => {
    cacheRuntime.BroadcastChannel = BASELINE_BROADCAST_CHANNEL;
  });

  it('discards old SBT entries and resets discovery before reads and atomic updates', async () => {
    const { cacheScripts, idbState } = loadCacheScripts();
    const {
      buildSbtActivityCacheEntry,
    }: typeof import('../sbt/sbtActivityCacheEntry.js') = require('../sbt/sbtActivityCacheEntry.js');
    const valid = buildSbtActivityCacheEntry({ sbtAddress: '0xcurrent' });
    idbState.set('dg:sbtCache:old-shape', {
      1: {
        lastBlock: 200,
        lightDiscoveryLatestBlock: 200,
        sbtList: {
          '0xold': { schemaVersion: 1, blockNumber: 200, countsLoaded: true, mintedCountByAddress: { '0xorphan': 1 } },
          '0xcurrent': valid,
        },
      },
    });
    const expected = { 1: { lastBlock: 0, sbtList: { '0xcurrent': valid } } };
    await cacheScripts.initCacheManager();
    expect(cacheScripts.peekCacheSync<CacheData>('sbtCache', 'old-shape')).toEqual(expected);
    expect(await cacheScripts.readCache<CacheData>('sbtCache', 'old-shape')).toEqual(expected);
    const updater = jest.fn((current) => {
      if (!current) throw new Error('Expected an existing cache fixture');
      return current;
    });
    await cacheScripts.updateCacheAtomic<CacheData>('sbtCache', 'old-shape', updater);
    expect(updater).toHaveBeenCalledWith(expected);
    expect(idbState.get('dg:sbtCache:old-shape')).toEqual(expected);
  });

  it('reconciles managed namespace dg keys from localStorage into IDB and mirror during init', async () => {
    const seed: Record<string, unknown> = {
      'dg:questionsCache:alpha': { 1: { questions: { q1: { id: 'q1' } } } },
      'dg:surveysCache:alpha': { 1: { surveys: { s1: { id: 's1' } } } },
      'dg:bookmarksCache:alpha': { users: [{ address: '0xabc' }] },
      'dg:filters:alpha': { active: ['x'] },
      'dg:sbtCache:alpha': { 1: { sbtList: {} } },
      'dg:userCache:alpha': { '0xabc': { 1: { lastBlockScanned: 12 } } },
      'dg:analysisCache:alpha': { 1: { '0xabc': { sha: { version: 1 } } } },
    };
    Object.entries(seed).forEach(([key, value]) => {
      localStorage.setItem(key, JSON.stringify(value));
    });

    const { cacheScripts, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    Object.keys(seed).forEach((key) => {
      expect(localStorage.getItem(key)).toBeNull();
      expect(idbState.get(key)).toEqual(seed[key]);
    });

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'alpha')).toEqual(seed['dg:questionsCache:alpha']);
    expect(cacheScripts.listNamespaceEntriesSync<CacheData>('sbtCache')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          namespace: 'sbtCache',
          slug: 'alpha',
          key: 'dg:sbtCache:alpha',
          value: seed['dg:sbtCache:alpha'],
        }),
      ]),
    );

    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'alpha')).toEqual(seed['dg:questionsCache:alpha']);
    expect(idbState.get('dg:questionsCache:alpha')).toEqual(seed['dg:questionsCache:alpha']);
    expect(localStorage.getItem('dg:questionsCache:alpha')).toBeNull();
  });

  it('merges overlapping fallback localStorage data into existing IDB data during init', async () => {
    const key = 'dg:questionsCache:alpha';
    const idbSeed = {
      1: {
        questions: {
          q1: { id: 'q1', prompt: 'old prompt' },
          q2: { id: 'q2', prompt: 'keep me' },
        },
        questionsLatestBlock: 3,
      },
      preserved: { marker: true },
    };
    const localSeed = {
      1: {
        questions: {
          q1: { id: 'q1', prompt: 'new prompt' },
        },
        questionsLatestBlock: 8,
      },
      recovered: { source: 'localStorage' },
    };
    const merged = {
      1: {
        questions: {
          q1: { id: 'q1', prompt: 'new prompt' },
          q2: { id: 'q2', prompt: 'keep me' },
        },
        questionsLatestBlock: 8,
      },
      preserved: { marker: true },
      recovered: { source: 'localStorage' },
    };
    localStorage.setItem(key, JSON.stringify(localSeed));

    const { cacheScripts, idbState } = loadCacheScripts();
    idbState.set(key, deepClone(idbSeed));
    await cacheScripts.initCacheManager();

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'alpha')).toEqual(merged);
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'alpha')).toEqual(merged);
    expect(localStorage.getItem(key)).toBeNull();
    expect(idbState.get(key)).toEqual(merged);
  });

  it('ignores legacy bookmarks and filters keys outside the managed dg namespace', async () => {
    const legacyBookmarks = {
      users: [{ address: '0x111', nickname: 'legacy' }],
      surveys: ['0xsurvey'],
    };
    localStorage.setItem('bookmarksCache', JSON.stringify(legacyBookmarks));
    localStorage.setItem('questionFilterState_questions', JSON.stringify({ sort: 'newest' }));
    localStorage.setItem('questionFilterState_results', JSON.stringify({ openOnly: true }));
    localStorage.setItem('bookmarkedFilters', JSON.stringify(['a', 'b']));
    localStorage.setItem('dg:filters:', JSON.stringify({ existing: true }));

    const { cacheScripts, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    expect(await cacheScripts.readCache<CacheData>('bookmarksCache', '')).toBeNull();
    expect(await cacheScripts.readCache<CacheData>('filters', '')).toEqual({ existing: true });
    expect(idbState.get('dg:bookmarksCache:')).toBeUndefined();
    expect(idbState.get('dg:filters:')).toEqual({ existing: true });
    expect(JSON.parse(String(localStorage.getItem('bookmarksCache')))).toEqual(legacyBookmarks);
    expect(JSON.parse(String(localStorage.getItem('questionFilterState_questions')))).toEqual({ sort: 'newest' });
    expect(JSON.parse(String(localStorage.getItem('questionFilterState_results')))).toEqual({ openOnly: true });
    expect(JSON.parse(String(localStorage.getItem('bookmarkedFilters')))).toEqual(['a', 'b']);
  });

  it('does not merge legacy namespace keys into managed namespace keys', async () => {
    const legacyBookmarks = {
      surveys: ['legacy-survey'],
      users: [{ address: '0xlegacy' }],
    };
    localStorage.setItem('bookmarksCache', JSON.stringify(legacyBookmarks));

    const { cacheScripts, idbState } = loadCacheScripts();
    idbState.set('dg:bookmarksCache:', {
      notes: { keep: true },
      surveys: ['idb-survey'],
    });

    await cacheScripts.initCacheManager();

    expect(cacheScripts.peekCacheSync<CacheData>('bookmarksCache', '')).toEqual({
      notes: { keep: true },
      surveys: ['idb-survey'],
    });
    expect(await cacheScripts.readCache<CacheData>('bookmarksCache', '')).toEqual({
      notes: { keep: true },
      surveys: ['idb-survey'],
    });
    expect(JSON.parse(String(localStorage.getItem('bookmarksCache')))).toEqual(legacyBookmarks);
    expect(idbState.get('dg:bookmarksCache:')).toEqual({
      notes: { keep: true },
      surveys: ['idb-survey'],
    });
  });

  it('keeps managed keys readable when initial IDB reads fail transiently', async () => {
    const key = 'dg:questionsCache:alpha';
    const seed = { 1: { questions: { q1: { id: 'q1' } } } };
    localStorage.setItem(key, JSON.stringify(seed));

    const { cacheScripts, idbState } = loadCacheScripts({
      failGetByKey: { [key]: 1 },
    });
    await cacheScripts.initCacheManager();

    // Startup hydration should retain a mirror copy from localStorage fallback data.
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'alpha')).toEqual(seed);

    // First read self-heals by promoting the fallback key into IDB.
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'alpha')).toEqual(seed);
    expect(idbState.get(key)).toEqual(seed);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('falls back to localStorage when IndexedDB is unavailable', async () => {
    const key = 'dg:questionsCache:beta';
    const seed = { 1: { questions: { q1: { id: 'q1' } } } };
    localStorage.setItem(key, JSON.stringify(seed));

    const { cacheScripts } = loadCacheScripts({ failProbe: true });
    await cacheScripts.initCacheManager();

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'beta')).toEqual(seed);
    expect(JSON.parse(String(localStorage.getItem(key)))).toEqual(seed);

    const next = { 1: { questions: { q2: { id: 'q2' } } } };
    await cacheScripts.writeCache('questionsCache', 'beta', next);
    expect(JSON.parse(String(localStorage.getItem(key)))).toEqual(next);
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'beta')).toEqual(next);

    await expect(cacheScripts.removeCache('questionsCache', 'beta')).resolves.toBe(true);
    expect(cacheScripts.peekCacheSync('questionsCache', 'beta')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('reports indexeddb as the active managed cache backend after a healthy init', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    expect(cacheScripts.getCacheBackendDiagnostics()).toEqual(
      expect.objectContaining({
        persistentBackend: 'indexeddb',
        probeState: 'ready',
        idbAvailable: true,
        didHydrateMirror: true,
      }),
    );
  });

  it('reports localstorage fallback as the managed cache backend when the idb probe fails', async () => {
    const { cacheScripts } = loadCacheScripts({ failProbe: true });
    await cacheScripts.initCacheManager();

    expect(cacheScripts.getCacheBackendDiagnostics()).toEqual(
      expect.objectContaining({
        persistentBackend: 'localstorage',
        probeState: 'ready',
        idbAvailable: false,
        didHydrateMirror: true,
      }),
    );
  });

  it('serializes atomic updates per key to avoid lost merges', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'queue', { counter: 0, items: [] });

    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const p1 = cacheScripts.updateCacheAtomic<CacheData>('questionsCache', 'queue', async (current) => {
      await wait(20);
      return {
        ...current,
        counter: Number(current?.counter || 0) + 1,
        items: [...(current?.items || []), 'a'],
      };
    });
    const p2 = cacheScripts.updateCacheAtomic<CacheData>('questionsCache', 'queue', async (current) => ({
      ...current,
      counter: Number(current?.counter || 0) + 1,
      items: [...(current?.items || []), 'b'],
    }));
    const p3 = cacheScripts.updateCacheAtomic<CacheData>('questionsCache', 'queue', async (current) => ({
      ...current,
      counter: Number(current?.counter || 0) + 1,
      items: [...(current?.items || []), 'c'],
    }));

    await Promise.all([p1, p2, p3]);
    const finalValue = await cacheScripts.readCache<CacheData>('questionsCache', 'queue');
    expect(finalValue).toEqual({ counter: 3, items: ['a', 'b', 'c'] });
  });

  it('serializes concurrent writes for the same key to prevent stale final state', async () => {
    const key = 'dg:questionsCache:write-race';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    const baseSet = presentFixture(idb.set.getMockImplementation());
    let releaseBlockedWrite: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const blockedWriteGate = new Promise((resolve) => {
      releaseBlockedWrite = resolve;
    });
    let blockedOnce = false;
    idb.set.mockImplementation(async (storageKey, value) => {
      if (!blockedOnce && storageKey === key && Number(optionalFixtureField(value, 'value')) === 1) {
        blockedOnce = true;
        await blockedWriteGate;
      }
      return baseSet(storageKey, value);
    });

    const writeA = cacheScripts.writeCache('questionsCache', 'write-race', { value: 1 });
    const writeB = cacheScripts.writeCache('questionsCache', 'write-race', { value: 2 });

    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseBlockedWrite();

    await expect(writeA).resolves.toBe(true);
    await expect(writeB).resolves.toBe(true);
    expect(idbState.get(key)).toEqual({ value: 2 });
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'write-race')).toEqual({ value: 2 });
  });

  it('serializes remove after pending write for the same key', async () => {
    const key = 'dg:questionsCache:remove-race';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    const baseSet = presentFixture(idb.set.getMockImplementation());
    let releaseBlockedWrite: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const blockedWriteGate = new Promise((resolve) => {
      releaseBlockedWrite = resolve;
    });
    let blockedOnce = false;
    idb.set.mockImplementation(async (storageKey, value) => {
      if (!blockedOnce && storageKey === key && Number(optionalFixtureField(value, 'value')) === 5) {
        blockedOnce = true;
        await blockedWriteGate;
      }
      return baseSet(storageKey, value);
    });

    const writePending = cacheScripts.writeCache('questionsCache', 'remove-race', { value: 5 });
    const removePending = cacheScripts.removeCache('questionsCache', 'remove-race');

    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseBlockedWrite();

    await expect(writePending).resolves.toBe(true);
    await expect(removePending).resolves.toBe(true);
    expect(idbState.has(key)).toBe(false);
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'remove-race')).toBeNull();
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'remove-race')).toBeNull();
  });

  it('updateCacheAtomic rejects when persistence fails', async () => {
    const key = 'dg:questionsCache:atomic-fail';
    const { cacheScripts, idbState } = loadCacheScripts({
      failSetByKey: { [key]: 2 },
    });
    await cacheScripts.initCacheManager();

    await expect(
      cacheScripts.updateCacheAtomic<CacheData>('questionsCache', 'atomic-fail', (current) => ({
        ...(current || {}),
        value: 1,
      })),
    ).rejects.toThrow('Failed to persist atomic update');
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'atomic-fail')).toBeNull();
    expect(idbState.has(key)).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('emits subscribeCacheUpdates events for writes and removals', async () => {
    const { cacheScripts } = loadCacheScripts();
    const updates: CacheUpdateFixture[] = [];
    const unsubscribe = cacheScripts.subscribeCacheUpdates((payload) => {
      updates.push(payload);
    });

    await cacheScripts.writeCache('userCache', 'sub', { count: 1 });
    await cacheScripts.removeCache('userCache', 'sub');
    unsubscribe();

    expect(updates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'write',
          namespace: 'userCache',
          slug: 'sub',
          key: 'dg:userCache:sub',
          source: 'local',
        }),
        expect.objectContaining({
          action: 'remove',
          namespace: 'userCache',
          slug: 'sub',
          key: 'dg:userCache:sub',
          source: 'local',
        }),
      ]),
    );
  });

  it('clears all namespace stores while preserving other namespaces', async () => {
    const { cacheScripts, idbState } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'clear-healthy', { old: true });
    await cacheScripts.writeCache('surveysCache', 'keep', { keep: true });
    localStorage.setItem('dg:questionsCache:hidden-local', JSON.stringify({ old: true }));
    idbState.set('dg:questionsCache:hidden-idb', { old: true });
    await expect(cacheScripts.clearCacheNamespace('questionsCache')).resolves.toBe(true);
    expect(cacheScripts.listNamespaceEntriesSync<CacheData>('questionsCache')).toEqual([]);
    expect([...idbState.keys()].some((key) => key.startsWith('dg:questionsCache:'))).toBe(false);
    expect(localStorage.getItem('dg:questionsCache:hidden-local')).toBeNull();
    expect(await cacheScripts.readCache<CacheData>('surveysCache', 'keep')).toEqual({ keep: true });
  });

  it('shares a delayed read and keeps a later committed write in the mirror', async () => {
    const { cacheScripts, idb } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'slow', { value: 1 });
    idb.get.mockClear();
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    idb.get.mockImplementationOnce(async () => {
      await delayed;
      return { value: 1 };
    });
    const read = () => cacheScripts.readCache<CacheData>('questionsCache', 'slow');
    const responses = [read(), read()];
    await waitForCondition(() => idb.get.mock.calls.length > 0);
    await cacheScripts.writeCache('questionsCache', 'slow', { value: 2 });
    release();
    expect(await Promise.all(responses)).toEqual([{ value: 2 }, { value: 2 }]);
    expect(cacheScripts.peekCacheSync('questionsCache', 'slow')).toEqual({ value: 2 });
    expect(idb.get).toHaveBeenCalledTimes(1);
  });

  it('cannot retry a delete into a namespace recreated in another tab', async () => {
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    const key = 'dg:questionsCache:slow-remove';
    await cacheScripts.writeCache('questionsCache', 'slow-remove', { value: 1 });
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = false;
    idb.del.mockImplementationOnce(async () => {
      started = true;
      await delayed;
      throw new Error('Retry a failed delete');
    });
    const pending = cacheScripts.removeCache('questionsCache', 'slow-remove');
    await waitForCondition(() => started);
    localStorage.setItem('ce:cache-generation:questionsCache', 'other');
    idbState.set(key + '\u0000other', { value: 2 });
    release();
    await expect(pending).resolves.toBe(false);
    expect(await cacheScripts.readCache('questionsCache', 'slow-remove')).toEqual({ value: 2 });
  });

  it('notifies subscribers when another tab clears a namespace', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'remote-clear', { value: 1 });
    const listener = jest.fn();
    const unsubscribe = cacheScripts.subscribeCacheUpdates(listener);
    const key = 'ce:cache-generation:questionsCache';
    localStorage.setItem(key, 'next');
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'next', storageArea: localStorage }));
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'remove',
        namespace: 'questionsCache',
        source: 'storage',
      }),
    );
    expect(cacheScripts.peekCacheSync('questionsCache', 'remote-clear')).toBeNull();
    unsubscribe();
  });

  it('ignores stale storage notifications after another tab has already stored a newer value', async () => {
    const { cacheScripts } = loadCacheScripts({ failProbe: true });
    await cacheScripts.initCacheManager();
    const key = 'dg:userCache:latest';
    localStorage.setItem(key, JSON.stringify({ count: 2 }));
    for (const newValue of [JSON.stringify({ count: 1 }), null]) {
      window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }));
      expect(cacheScripts.peekCacheSync('userCache', 'latest')).toEqual({ count: 2 });
    }
  });

  it('does not retry a pre-clear write into the new cache generation', async () => {
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();
    const baseSet = presentFixture(idb.set.getMockImplementation());
    let release: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let started = false;
    idb.set.mockImplementation(async (...args) => {
      if (args[0] === 'dg:questionsCache:pending-clear') {
        started = true;
        await gate;
      }
      return baseSet(...args);
    });
    const pending = cacheScripts.writeCache('questionsCache', 'pending-clear', { old: true });
    await waitForCondition(() => started, 'write start');
    await cacheScripts.clearCacheNamespace('questionsCache');
    release();
    await expect(pending).resolves.toBe(false);
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'pending-clear')).toBeNull();
    expect([...idbState.keys()].some((key) => key.startsWith('dg:questionsCache:'))).toBe(false);
  });

  it('discards an atomic update whose updater was still running when the namespace was cleared', async () => {
    const { cacheScripts, idbState } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'atomic-clear', { old: true });
    let release: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let started = false;
    const pending = cacheScripts.updateCacheAtomic<CacheData>('questionsCache', 'atomic-clear', async (current) => {
      started = true;
      await gate;
      return { ...(current || {}), touched: true };
    });
    await waitForCondition(() => started, 'updater start');
    await expect(cacheScripts.clearCacheNamespace('questionsCache')).resolves.toBe(true);
    release();
    await expect(pending).rejects.toThrow('Failed to persist atomic update');
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'atomic-clear')).toBeNull();
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'atomic-clear')).toBeNull();
    expect([...idbState.keys()].some((key) => key.startsWith('dg:questionsCache:'))).toBe(false);
  });

  it.each(['writeCache', 'writeCacheOptimistic'] as const)('discards a %s queued before a clear', async (method) => {
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();
    const baseSet = presentFixture(idb.set.getMockImplementation());
    let release: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let started = false;
    idb.set.mockImplementation(async (...args) => {
      if (args[0] === 'dg:questionsCache:queued-clear' && !started) {
        started = true;
        await gate;
      }
      return baseSet(...args);
    });
    const first = cacheScripts.writeCache('questionsCache', 'queued-clear', { first: true });
    await waitForCondition(() => started, 'first write start');
    const queued = cacheScripts[method]('questionsCache', 'queued-clear', { queued: true });
    await expect(cacheScripts.clearCacheNamespace('questionsCache')).resolves.toBe(true);
    release();
    await expect(Promise.all([first, queued])).resolves.toEqual([false, false]);
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'queued-clear')).toBeNull();
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'queued-clear')).toBeNull();
    expect([...idbState.keys()].some((key) => key.startsWith('dg:questionsCache:'))).toBe(false);
    await expect(cacheScripts.writeCache('questionsCache', 'queued-clear', { fresh: true })).resolves.toBe(true);
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'queued-clear')).toEqual({ fresh: true });
  });

  it('keeps all cleared namespaces empty when IndexedDB recovers', async () => {
    const namespaces = ['questionsCache', 'surveysCache', 'bookmarksCache'];
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    for (const namespace of namespaces) {
      await cacheScripts.writeCache(namespace, 'clear-outage', { old: true });
    }
    const baseDel = presentFixture(idb.del.getMockImplementation());
    idb.del.mockImplementation(async () => {
      throw new Error('IDB offline');
    });
    for (const namespace of namespaces) {
      await expect(cacheScripts.clearCacheNamespace(namespace)).resolves.toBe(false);
      expect(cacheScripts.peekCacheSync<CacheData>(namespace, 'clear-outage')).toBeNull();
    }
    idb.del.mockImplementation(baseDel);
    for (const namespace of namespaces) {
      expect(await cacheScripts.readCache<CacheData>(namespace, 'clear-outage')).toBeNull();
      expect(cacheScripts.listNamespaceEntriesSync<CacheData>(namespace)).toEqual([]);
      expect(idbState.has(`dg:${namespace}:clear-outage`)).toBe(false);
    }
    await expect(cacheScripts.writeCache('questionsCache', 'clear-outage', { fresh: true })).resolves.toBe(true);
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'clear-outage')).toEqual({ fresh: true });
  });

  it('clears IDB-only entries after an outage hides them from the mirror', async () => {
    const { cacheScripts, idb, idbState } = loadCacheScripts({ failProbe: true });
    idbState.set('dg:questionsCache:hidden', { stale: true });
    await cacheScripts.initCacheManager();
    await expect(cacheScripts.clearCacheNamespace('questionsCache')).resolves.toBe(false);
    const baseSet = presentFixture(idb.set.getMockImplementation());
    idb.set.mockImplementation(async (key, value, store) => {
      if (key === '__dg_cache_probe__') return;
      return baseSet(key, value, store);
    });
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'hidden')).toBeNull();
    expect(idbState.has('dg:questionsCache:hidden')).toBe(false);
  });

  it('reports a failed local deletion even when the IndexedDB delete succeeds', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'clear-local-failure', { old: true });
    localStorage.setItem('dg:questionsCache:clear-local-failure', JSON.stringify({ old: true }));
    const remove = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage locked');
    });
    try {
      await expect(cacheScripts.removeCache('questionsCache', 'clear-local-failure')).resolves.toBe(false);
    } finally {
      remove.mockRestore();
    }
  });

  const denyLocalStorageReads = () =>
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });

  it('keeps memory and IndexedDB access when the generation marker cannot be read', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'marker-denied', { value: 1 });
    const get = denyLocalStorageReads();
    try {
      expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'marker-denied')).toEqual({ value: 1 });
      expect(await cacheScripts.readCache<CacheData>('questionsCache', 'marker-denied')).toEqual({ value: 1 });
      await expect(cacheScripts.writeCache('questionsCache', 'marker-denied', { value: 2 })).resolves.toBe(true);
      expect(await cacheScripts.readCache<CacheData>('questionsCache', 'marker-denied')).toEqual({ value: 2 });
    } finally {
      get.mockRestore();
    }
  });

  it('keeps a namespace cleared in this tab cleared when its marker later cannot be read', async () => {
    const { cacheScripts, idbState } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'marker-cleared', { old: true });
    await expect(cacheScripts.clearCacheNamespace('questionsCache')).resolves.toBe(true);
    // The pre-clear entry, as a clear during an IndexedDB outage leaves it.
    idbState.set('dg:questionsCache:marker-cleared', { old: true });
    const get = denyLocalStorageReads();
    try {
      expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'marker-cleared')).toBeNull();
      expect(await cacheScripts.readCache<CacheData>('questionsCache', 'marker-cleared')).toBeNull();
    } finally {
      get.mockRestore();
    }
  });

  it('reports a generation marker failure without claiming the namespace was cleared', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.writeCache('questionsCache', 'clear-marker-failure', { old: true });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage locked');
    });
    try {
      await expect(cacheScripts.clearCacheNamespace('questionsCache')).resolves.toBe(false);
      expect(await cacheScripts.readCache<CacheData>('questionsCache', 'clear-marker-failure')).toEqual({ old: true });
    } finally {
      set.mockRestore();
    }
  });

  it('retries transient IDB failures once and keeps IDB active', async () => {
    const key = 'dg:questionsCache:transient';
    const { cacheScripts, idbState } = loadCacheScripts({
      failSetByKey: { [key]: 1 },
      failGetByKey: { [key]: 1 },
      failDelByKey: { [key]: 1 },
    });
    await cacheScripts.initCacheManager();

    const firstWriteOk = await cacheScripts.writeCache('questionsCache', 'transient', { value: 1 });
    expect(firstWriteOk).toBe(true);
    expect(idbState.get(key)).toEqual({ value: 1 });
    expect(localStorage.getItem(key)).toBeNull();
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'transient')).toEqual({ value: 1 });

    const secondWriteOk = await cacheScripts.writeCache('questionsCache', 'transient', { value: 2 });
    expect(secondWriteOk).toBe(true);
    expect(idbState.get(key)).toEqual({ value: 2 });
    expect(localStorage.getItem(key)).toBeNull();

    const firstRead = await cacheScripts.readCache<CacheData>('questionsCache', 'transient');
    expect(firstRead).toEqual({ value: 2 });
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'transient')).toEqual({ value: 2 });

    const secondRead = await cacheScripts.readCache<CacheData>('questionsCache', 'transient');
    expect(secondRead).toEqual({ value: 2 });

    const firstRemoveOk = await cacheScripts.removeCache('questionsCache', 'transient');
    expect(firstRemoveOk).toBe(true);
    expect(idbState.has(key)).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('recovers IndexedDB backend by reconciling fallback localStorage data before rehydrating mirror', async () => {
    const key = 'dg:questionsCache:recover';
    const idbSeed = {
      1: {
        questions: {
          q1: { id: 'q1', prompt: 'old prompt' },
          q2: { id: 'q2', prompt: 'keep me' },
        },
        questionsLatestBlock: 3,
      },
      preserved: { marker: true },
    };
    const fallbackSeed = {
      1: {
        questions: {
          q1: { id: 'q1', prompt: 'new prompt' },
        },
        questionsLatestBlock: 9,
      },
      recovered: { source: 'localStorage' },
    };
    const merged = {
      1: {
        questions: {
          q1: { id: 'q1', prompt: 'new prompt' },
          q2: { id: 'q2', prompt: 'keep me' },
        },
        questionsLatestBlock: 9,
      },
      preserved: { marker: true },
      recovered: { source: 'localStorage' },
    };
    const { cacheScripts, idbState } = loadCacheScripts({
      failSetByKey: { [key]: 6 },
    });
    idbState.set(key, deepClone(idbSeed));
    await cacheScripts.initCacheManager();

    const first = await cacheScripts.writeCache('questionsCache', 'recover', { value: 1 });
    const second = await cacheScripts.writeCache('questionsCache', 'recover', { value: 2 });
    const fallback = await cacheScripts.writeCache('questionsCache', 'recover', fallbackSeed);

    expect(first).toBe(false);
    expect(second).toBe(false);
    expect(fallback).toBe(true);
    expect(idbState.get(key)).toEqual(idbSeed);
    expect(JSON.parse(String(localStorage.getItem(key)))).toEqual(fallbackSeed);
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'recover')).toEqual(fallbackSeed);

    const recovered = await cacheScripts.readCache<CacheData>('questionsCache', 'recover');
    expect(recovered).toEqual(merged);
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'recover')).toEqual(merged);
    expect(idbState.get(key)).toEqual(merged);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('preserves optimistic mirror entries during IDB recovery hydration', async () => {
    const forceFallbackKey = 'dg:questionsCache:force-recovery';
    const optimisticKey = 'dg:questionsCache:optimistic-recovery';
    const unrelatedKey = 'dg:sbtCache:recovery-unrelated';
    const { cacheScripts, idb, idbState } = loadCacheScripts({
      failSetByKey: { [forceFallbackKey]: 6 },
    });
    idbState.set(optimisticKey, { value: 0 });
    idbState.set(unrelatedKey, { value: 'keep' });
    await cacheScripts.initCacheManager();

    await expect(cacheScripts.writeCache('questionsCache', 'force-recovery', { attempt: 1 })).resolves.toBe(false);
    await expect(cacheScripts.writeCache('questionsCache', 'force-recovery', { attempt: 2 })).resolves.toBe(false);
    await expect(cacheScripts.writeCache('questionsCache', 'force-recovery', { attempt: 3 })).resolves.toBe(true);

    const baseEntries = presentFixture(idb.entries.getMockImplementation());
    const baseSet = presentFixture(idb.set.getMockImplementation());
    let recoveryEntriesRead = false;
    let releaseOptimisticPersist: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const optimisticPersistGate = new Promise((resolve) => {
      releaseOptimisticPersist = resolve;
    });
    idb.entries.mockImplementation(async (...args) => {
      const result = await baseEntries(...args);
      recoveryEntriesRead = true;
      return result;
    });
    idb.set.mockImplementation(async (storageKey, value, store) => {
      if (storageKey === optimisticKey && Number(optionalFixtureField(value, 'value')) === 1) {
        await optimisticPersistGate;
      }
      return baseSet(storageKey, value, store);
    });

    const pending = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-recovery', { value: 1 });
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-recovery')).toEqual({ value: 1 });

    await waitForCondition(() => recoveryEntriesRead, 'recovery IDB entries read');
    await Promise.resolve();

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-recovery')).toEqual({ value: 1 });
    expect(cacheScripts.listNamespaceEntriesSync<CacheData>('sbtCache')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          namespace: 'sbtCache',
          slug: 'recovery-unrelated',
          value: { value: 'keep' },
        }),
      ]),
    );

    releaseOptimisticPersist();
    await expect(pending).resolves.toBe(true);
    expect(idbState.get(optimisticKey)).toEqual({ value: 1 });
  });

  it('writeCacheOptimistic updates mirror immediately for non-awaited writes', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    const pending = cacheScripts.writeCacheOptimistic('sbtCache', 'optimistic', { value: 1 });
    expect(cacheScripts.peekCacheSync<CacheData>('sbtCache', 'optimistic')).toEqual({ value: 1 });

    const ok = await pending;
    expect(ok).toBe(true);
    expect(await cacheScripts.readCache<CacheData>('sbtCache', 'optimistic')).toEqual({ value: 1 });
  });

  it('preserves optimistic mirror while persistence is still pending', async () => {
    const key = 'dg:questionsCache:optimistic-pending-read';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();
    await cacheScripts.writeCache('questionsCache', 'optimistic-pending-read', { value: 0 });

    const baseSet = presentFixture(idb.set.getMockImplementation());
    let releasePendingWrite: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const pendingWriteGate = new Promise((resolve) => {
      releasePendingWrite = resolve;
    });
    let blockedOnce = false;
    idb.set.mockImplementation(async (storageKey, value) => {
      if (!blockedOnce && storageKey === key) {
        blockedOnce = true;
        await pendingWriteGate;
      }
      return baseSet(storageKey, value);
    });

    const pendingWrite = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-pending-read', { value: 1 });
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-pending-read')).toEqual({ value: 1 });

    const readWhilePending = await cacheScripts.readCache<CacheData>('questionsCache', 'optimistic-pending-read');
    expect(readWhilePending).toEqual({ value: 1 });
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-pending-read')).toEqual({ value: 1 });

    releasePendingWrite();
    await expect(pendingWrite).resolves.toBe(true);
    expect(idbState.get(key)).toEqual({ value: 1 });
  });

  it('writeCacheOptimistic rolls back mirror when persistence fails', async () => {
    const key = 'dg:questionsCache:optimistic-fail';
    const { cacheScripts } = loadCacheScripts({
      failSetByKey: { [key]: 2 },
    });
    await cacheScripts.initCacheManager();

    const ok = await cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-fail', { value: 1 });
    expect(ok).toBe(false);
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-fail')).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('writeCacheOptimistic does not roll back newer mirror state when an older write fails', async () => {
    const key = 'dg:questionsCache:optimistic-ordering';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    const baseSet = presentFixture(idb.set.getMockImplementation());
    idb.set.mockImplementation(async (storageKey, value) => {
      if (storageKey === key && Number(optionalFixtureField(value, 'value')) === 1) {
        throw new Error('forced stale write failure');
      }
      return baseSet(storageKey, value);
    });

    const staleWrite = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-ordering', { value: 1 });
    const latestWrite = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-ordering', { value: 2 });

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-ordering')).toEqual({ value: 2 });
    await expect(staleWrite).resolves.toBe(false);
    await expect(latestWrite).resolves.toBe(true);

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-ordering')).toEqual({ value: 2 });
    expect(idbState.get(key)).toEqual({ value: 2 });
  });

  it('writeCacheOptimistic serializes same-key persistence and keeps latest committed value', async () => {
    const key = 'dg:questionsCache:optimistic-stale-success';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const baseSet = presentFixture(idb.set.getMockImplementation());
    idb.set.mockImplementation(async (storageKey, value) => {
      if (storageKey === key && Number(optionalFixtureField(value, 'value')) === 1) {
        await wait(30);
      }
      if (storageKey === key && Number(optionalFixtureField(value, 'value')) === 2) {
        await wait(5);
      }
      return baseSet(storageKey, value);
    });

    const staleWrite = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-stale-success', { value: 1 });
    const latestWrite = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-stale-success', { value: 2 });

    await expect(staleWrite).resolves.toBe(true);
    await expect(latestWrite).resolves.toBe(true);
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-stale-success')).toEqual({ value: 2 });
    expect(idbState.get(key)).toEqual({ value: 2 });
  });

  it('writeCacheOptimistic restores last committed value when queued writes both fail', async () => {
    const key = 'dg:questionsCache:optimistic-double-fail';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();
    await cacheScripts.writeCache('questionsCache', 'optimistic-double-fail', { value: 0 });

    const baseSet = presentFixture(idb.set.getMockImplementation());
    idb.set.mockImplementation(async (storageKey, value) => {
      if (
        storageKey === key &&
        (Number(optionalFixtureField(value, 'value')) === 1 || Number(optionalFixtureField(value, 'value')) === 2)
      ) {
        throw new Error(`forced failure for value=${optionalFixtureField(value, 'value')}`);
      }
      return baseSet(storageKey, value);
    });

    const writeA = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-double-fail', { value: 1 });
    const writeB = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-double-fail', { value: 2 });

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-double-fail')).toEqual({ value: 2 });
    await expect(writeA).resolves.toBe(false);
    await expect(writeB).resolves.toBe(false);

    expect(idbState.get(key)).toEqual({ value: 0 });
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-double-fail')).toEqual({ value: 0 });
    expect(await cacheScripts.readCache<CacheData>('questionsCache', 'optimistic-double-fail')).toEqual({ value: 0 });
  });

  it('writeCacheOptimistic restores previous optimistic mirror when storage snapshot is empty', async () => {
    const key = 'dg:questionsCache:optimistic-empty-snapshot';
    const { cacheScripts, idb, idbState } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    const baseSet = presentFixture(idb.set.getMockImplementation());
    idb.set.mockImplementation(async (storageKey, value) => {
      if (
        storageKey === key &&
        (Number(optionalFixtureField(value, 'value')) === 1 || Number(optionalFixtureField(value, 'value')) === 2)
      ) {
        throw new Error(`forced failure for value=${optionalFixtureField(value, 'value')}`);
      }
      return baseSet(storageKey, value);
    });

    const writeA = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-empty-snapshot', { value: 1 });
    const writeB = cacheScripts.writeCacheOptimistic('questionsCache', 'optimistic-empty-snapshot', { value: 2 });

    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-empty-snapshot')).toEqual({ value: 2 });
    await expect(writeA).resolves.toBe(false);
    await expect(writeB).resolves.toBe(false);

    expect(idbState.has(key)).toBe(false);
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'optimistic-empty-snapshot')).toEqual({ value: 1 });
  });

  it('does not update mirror when persistence fails after retries', async () => {
    const key = 'dg:questionsCache:hard-fail';
    const { cacheScripts, idbState } = loadCacheScripts({
      failSetByKey: { [key]: 2 },
    });
    await cacheScripts.initCacheManager();

    const ok = await cacheScripts.writeCache('questionsCache', 'hard-fail', { value: 1 });
    expect(ok).toBe(false);
    expect(idbState.has(key)).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
    expect(cacheScripts.peekCacheSync<CacheData>('questionsCache', 'hard-fail')).toBeNull();
  });

  it('keeps an optimistic write started while a cross-tab reload is reading storage', async () => {
    const { cacheScripts, idb, emitBroadcastMessage } = loadCacheScripts({ withBroadcastChannel: true });
    await cacheScripts.initCacheManager();
    await cacheScripts.writeCache('filters', 'shared', { value: 'saved' });
    let releaseRead: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    let releaseWrite: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    let readStarted: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    let writeStarted: (value?: unknown) => void = () => {
      throw new Error('Expected a deferred fixture callback');
    };
    const reading = new Promise((resolve) => {
      readStarted = resolve;
    });
    const writing = new Promise((resolve) => {
      writeStarted = resolve;
    });
    const read = new Promise((resolve) => {
      releaseRead = resolve;
    });
    const write = new Promise((resolve) => {
      releaseWrite = resolve;
    });
    idb.get.mockImplementationOnce(async () => {
      readStarted();
      return read;
    });
    idb.set.mockImplementationOnce(async () => {
      writeStarted();
      await write;
    });
    emitBroadcastMessage({ _dgCacheScripts: true, sourceId: 'other-tab', action: 'write', key: 'dg:filters:shared' });
    await reading;
    const pending = cacheScripts.writeCacheOptimistic('filters', 'shared', { value: 'pending' });
    releaseRead({ value: 'saved' });
    await writing;
    try {
      expect(cacheScripts.peekCacheSync<CacheData>('filters', 'shared')).toEqual({ value: 'pending' });
    } finally {
      releaseWrite();
      await pending;
    }
  });

  it('broadcasts only the changed key and keeps the data on the local notification', async () => {
    const { cacheScripts, broadcastChannels } = loadCacheScripts({ withBroadcastChannel: true });
    await cacheScripts.initCacheManager();
    const listener = jest.fn();
    const stop = cacheScripts.subscribeCacheUpdates(listener);
    const value = { responses: [1, 2] };
    await cacheScripts.writeCache('questionsCache', 'notice', value);
    const key = 'dg:questionsCache:notice';
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ key, value, source: 'local' }));
    expect(broadcastChannels[0].postMessage).toHaveBeenCalledWith(expect.objectContaining({ key, action: 'write' }));
    expect(broadcastChannels[0].postMessage.mock.calls[0][0]).not.toHaveProperty('value');
    stop();
  });

  it('uses storage-only cross-tab handling in fallback mode to avoid duplicate updates', async () => {
    const { cacheScripts, broadcastChannels, emitBroadcastMessage } = loadCacheScripts({
      failProbe: true,
      withBroadcastChannel: true,
    });
    await cacheScripts.initCacheManager();

    const updates: CacheUpdateFixture[] = [];
    const unsubscribe = cacheScripts.subscribeCacheUpdates((payload) => {
      updates.push(payload);
    });

    const key = 'dg:userCache:shared';
    const value = { count: 1 };

    const storageWrite = new Event('storage');
    Object.defineProperty(storageWrite, 'key', { value: key });
    Object.defineProperty(storageWrite, 'newValue', { value: JSON.stringify(value) });
    window.dispatchEvent(storageWrite);

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      action: 'write',
      key,
      source: 'storage',
    });

    emitBroadcastMessage({
      _dgCacheScripts: true,
      sourceId: 'remote-tab',
      action: 'write',
      key,
      value,
    });
    expect(updates).toHaveLength(1);

    const storageRemove = new Event('storage');
    Object.defineProperty(storageRemove, 'key', { value: key });
    Object.defineProperty(storageRemove, 'newValue', { value: null });
    window.dispatchEvent(storageRemove);

    expect(updates).toHaveLength(2);
    expect(updates[1]).toMatchObject({
      action: 'remove',
      key,
      source: 'storage',
    });

    emitBroadcastMessage({
      _dgCacheScripts: true,
      sourceId: 'remote-tab',
      action: 'remove',
      key,
    });
    expect(updates).toHaveLength(2);

    await cacheScripts.writeCache('userCache', 'shared', { count: 2 });
    expect(broadcastChannels.length).toBeGreaterThan(0);
    expect(broadcastChannels[0].postMessage).toHaveBeenCalledTimes(0);

    unsubscribe();
  });

  it('peekCacheSync keeps clone-by-default and allows opt-out with clone:false', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.initCacheManager();
    await cacheScripts.writeCache('questionsCache', 'alpha', {
      nested: { count: 1 },
    });

    const cloned = cacheScripts.peekCacheSync<{ nested: { count: number } }>('questionsCache', 'alpha');
    if (!cloned) throw new Error('Expected a cached clone');
    cloned.nested.count = 99;
    expect(cacheScripts.peekCacheSync<{ nested: { count: number } }>('questionsCache', 'alpha')).toEqual({
      nested: { count: 1 },
    });

    const refValue = cacheScripts.peekCacheSync<{ nested: { count: number } }>('questionsCache', 'alpha', {
      clone: false,
    });
    if (!refValue) throw new Error('Expected the cached reference');
    refValue.nested.count = 42;
    expect(
      cacheScripts.peekCacheSync<{ nested: { count: number } }>('questionsCache', 'alpha', { clone: false }),
    ).toEqual({
      nested: { count: 42 },
    });
  });

  it('listNamespaceEntriesSync keeps cloned values by default and allows cloneValues:false', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.initCacheManager();
    await cacheScripts.writeCache('filters', 'alpha', {
      byMode: { questions: { active: true } },
    });

    const clonedEntries = cacheScripts.listNamespaceEntriesSync<{ byMode: { questions: { active: boolean } } }>(
      'filters',
    );
    const clonedEntry = clonedEntries.find((entry) => entry.slug === 'alpha');
    expect(clonedEntry).toBeTruthy();
    if (!clonedEntry) throw new Error('Expected the cloned entry');
    clonedEntry.value.byMode.questions.active = false;

    const stillStored = cacheScripts.peekCacheSync<{ byMode: { questions: { active: boolean } } }>('filters', 'alpha');
    expect(stillStored).toEqual({
      byMode: { questions: { active: true } },
    });

    const refEntries = cacheScripts.listNamespaceEntriesSync<{ byMode: { questions: { active: boolean } } }>(
      'filters',
      { cloneValues: false },
    );
    const refEntry = refEntries.find((entry) => entry.slug === 'alpha');
    expect(refEntry).toBeTruthy();
    if (!refEntry) throw new Error('Expected the referenced entry');
    refEntry.value.byMode.questions.active = false;

    const rawStored = cacheScripts.peekCacheSync<{ byMode: { questions: { active: boolean } } }>('filters', 'alpha', {
      clone: false,
    });
    expect(rawStored).toEqual({
      byMode: { questions: { active: false } },
    });
  });

  it('tracks namespace presence and slug listings without materializing entry objects', async () => {
    const { cacheScripts } = loadCacheScripts();
    await cacheScripts.initCacheManager();

    expect(cacheScripts.hasNamespaceEntriesSync('questionsCache')).toBe(false);
    expect(cacheScripts.listNamespaceSlugsSync('questionsCache')).toEqual([]);

    await cacheScripts.writeCache('questionsCache', 'edge', { count: 1 });
    await cacheScripts.writeCache('questionsCache', '', { count: 2 });

    expect(cacheScripts.hasNamespaceEntriesSync('questionsCache')).toBe(true);
    expect(cacheScripts.listNamespaceSlugsSync('questionsCache')).toEqual(['edge', '']);
    expect(cacheScripts.hasNamespaceEntriesSync('unknownNamespace')).toBe(false);
    expect(cacheScripts.listNamespaceSlugsSync('unknownNamespace')).toEqual([]);
  });

  describe('two tabs', () => {
    // Each tab is its own module instance; they share IndexedDB, Web Locks and
    // BroadcastChannel delivery, which the test releases by hand.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
    let sent: SentFixture[];
    afterEach(() => {
      delete navigatorRuntime.locks;
    });
    const openTabs = () => {
      const stores = new Map<string, Map<string, unknown>>();
      const channels: TabBroadcastFixture[] = [];
      sent = [];
      const tails = new Map<string, Promise<unknown>>();
      Object.defineProperty(global.navigator, 'locks', {
        configurable: true,
        value: {
          request: (name: string, _options: unknown, task: () => unknown) => {
            const run = (tails.get(name) || Promise.resolve()).then(() => task());
            tails.set(
              name,
              run.catch(() => undefined),
            );
            return run;
          },
        },
      });
      cacheRuntime.BroadcastChannel = class {
        name: string;
        listeners: import('./cache.testUtils').MessageHandler[];
        constructor(name: string) {
          this.name = name;
          this.listeners = [];
          channels.push(this);
        }
        addEventListener(_type: string, handler: import('./cache.testUtils').MessageHandler) {
          this.listeners.push(handler);
        }
        postMessage(data: unknown) {
          sent.push({ from: this, data: deepClone(data) });
        }
        close() {}
      };
      const store = (name: string) => {
        if (!stores.has(name)) stores.set(name, new Map());
        return presentFixture(stores.get(name));
      };
      const open = () => {
        jest.resetModules();
        jest.doMock('./cacheScripts.idb.impl.js', () => ({
          createStore: (dbName: string, storeName: string) => `${dbName}::${storeName}`,
          get: async (key: string, name: string) => deepClone(store(name).get(key)),
          set: async (key: string, value: unknown, name: string) => {
            store(name).set(key, deepClone(value));
          },
          del: async (key: string, name: string) => {
            store(name).delete(key);
          },
          entries: async (name: string) =>
            Array.from(store(name).entries()).map(([key, value]) => [key, deepClone(value)]),
        }));
        jest.doMock('../logging.js', () => ({ createLogger: () => makeLogger() }));
        return jest.requireActual<typeof import('./cacheScripts.js')>('./cacheScripts.js');
      };
      const tabs = [open(), open()];
      const deliver = (message: SentFixture) =>
        channels
          .filter((channel) => channel !== message.from && channel.name === BROADCAST_CHANNEL_NAME)
          .forEach((channel) => channel.listeners.forEach((handler) => handler({ data: message.data })));
      return { tabs, deliver, saved: () => store('ce_cache_v1::ce_cache_entries_v1').get('dg:bookmarksCache:s') };
    };

    it('keeps disjoint atomic updates from both tabs', async () => {
      const { tabs, saved } = openTabs();
      await Promise.all(tabs.map((tab) => tab.initCacheManager()));
      const add = (id: string) => (current: { questions?: string[] } | null) => ({
        questions: [...(current?.questions || []), id],
      });
      let release: (value?: unknown) => void = () => {
        throw new Error('Expected a deferred fixture callback');
      };
      const held = new Promise((resolve) => {
        release = resolve;
      });
      const first = tabs[0].updateCacheAtomic<CacheData>('bookmarksCache', 's', async (current) => {
        await held;
        return add('q1')(current);
      });
      const second = tabs[1].updateCacheAtomic<CacheData>('bookmarksCache', 's', add('q2'));
      await settle();
      release();
      await Promise.all([first, second]);
      expect(saved()).toEqual({ questions: ['q1', 'q2'] });
    });

    it('does not move a tab back when an older change arrives late', async () => {
      const { tabs, deliver, saved } = openTabs();
      await Promise.all(tabs.map((tab) => tab.initCacheManager()));
      await tabs[0].writeCache('bookmarksCache', 's', { questions: ['q1'] });
      await tabs[1].updateCacheAtomic<CacheData>('bookmarksCache', 's', (current) => ({
        questions: [...(current?.questions || []), 'q2'],
      }));
      // The second tab's message arrives first, then the first tab's older one.
      [...sent].reverse().forEach(deliver);
      await settle();
      expect(saved()).toEqual({ questions: ['q1', 'q2'] });
      tabs.forEach((tab) =>
        expect(tab.peekCacheSync<CacheData>('bookmarksCache', 's')).toEqual({ questions: ['q1', 'q2'] }),
      );
    });
  });

  // A phone can suspend a background tab in the middle of a cache write, and what that tab holds stays held while it
  // sleeps. The other tabs carry on after a wait instead of loading nothing.
  describe('another tab that never lets go', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
      delete cacheRuntime.indexedDB;
    });
    // Another tab's hold on a cache key's lock, until it lets go.
    const holdLock = (key: string) => {
      let release: (value?: unknown) => void = () => {
        throw new Error('Expected a deferred fixture callback');
      };
      void navigator.locks.request(
        `ce-cache:${key}`,
        {},
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      return release;
    };

    it('loads on the fallback when another tab holds the cache store', async () => {
      const key = 'dg:questionsCache:held-store';
      const stalled: TransactionFixture[] = [];
      // The real IndexedDB helper, over a store another tab's write holds: no transaction here ever ends.
      const db = {
        objectStoreNames: { contains: () => true },
        transaction: () => {
          const tx = {
            objectStore: () => ({ put: () => ({}) }),
            abort: () => setTimeout(() => fireFixtureHandler(tx, 'onabort'), 0),
          };
          stalled.push(tx);
          return tx;
        },
      };
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: {
          open: () => {
            const request: RequestFixture = { result: db };
            setTimeout(() => fireFixtureHandler(request, 'onsuccess'), 0);
            return request;
          },
        },
      });
      jest.resetModules();
      jest.dontMock('./cacheScripts.idb.impl.js');
      jest.doMock('../logging.js', () => ({ createLogger: () => makeLogger() }));
      const cacheScripts: typeof import('./cacheScripts.js') = require('./cacheScripts.js');
      const { IDB_STALL_MS }: typeof import('./cacheScripts.idb.impl.js') = require('./cacheScripts.idb.impl.js');

      const ready = jest.fn();
      const init = cacheScripts.initCacheManager().then(ready);
      await jest.advanceTimersByTimeAsync(IDB_STALL_MS - 1);
      expect(ready).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await init;
      expect(stalled).toHaveLength(1);
      expect(cacheScripts.getCacheBackendDiagnostics()).toEqual(
        expect.objectContaining({ persistentBackend: 'localstorage', idbAvailable: false }),
      );

      // The page's own writes and reads now go ahead at once, without trying the held store again.
      await expect(cacheScripts.writeCache('questionsCache', 'held-store', { answers: 1 })).resolves.toBe(true);
      expect(JSON.parse(String(localStorage.getItem(key)))).toEqual({ answers: 1 });
      await expect(cacheScripts.readCache<CacheData>('questionsCache', 'held-store')).resolves.toEqual({ answers: 1 });
      expect(stalled).toHaveLength(1);
      localStorage.removeItem(key);
    });

    it('writes a key another tab has held past the wait, and does not wait for it again', async () => {
      const uninstall = installFakeWebLocks();
      try {
        const { cacheScripts, idbState } = loadCacheScripts();
        await cacheScripts.initCacheManager();
        const release = holdLock('dg:questionsCache:held-lock');
        const saved = jest.fn();
        const write = cacheScripts.writeCache('questionsCache', 'held-lock', { answers: 1 }).then(saved);
        await jest.advanceTimersByTimeAsync(cacheScripts.CROSS_TAB_LOCK_WAIT_MS - 1);
        expect(saved).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await write;
        expect(saved).toHaveBeenCalledWith(true);
        expect(idbState.get('dg:questionsCache:held-lock')).toEqual({ answers: 1 });

        // Still held: the next write goes ahead without waiting again.
        await expect(cacheScripts.writeCache('questionsCache', 'held-lock', { answers: 2 })).resolves.toBe(true);
        expect(idbState.get('dg:questionsCache:held-lock')).toEqual({ answers: 2 });

        // The other tab wakes and lets go: from the next write, the key waits its turn again.
        release();
        await expect(cacheScripts.writeCache('questionsCache', 'held-lock', { answers: 3 })).resolves.toBe(true);
        const releaseAgain = holdLock('dg:questionsCache:held-lock');
        const savedAgain = jest.fn();
        const writeAgain = cacheScripts.writeCache('questionsCache', 'held-lock', { answers: 4 }).then(savedAgain);
        await jest.advanceTimersByTimeAsync(cacheScripts.CROSS_TAB_LOCK_WAIT_MS / 2);
        expect(savedAgain).not.toHaveBeenCalled();
        releaseAgain();
        await jest.advanceTimersByTimeAsync(1);
        await writeAgain;
        expect(idbState.get('dg:questionsCache:held-lock')).toEqual({ answers: 4 });
      } finally {
        uninstall();
      }
    });

    it('waits its turn, every time, behind a tab that lets go in time', async () => {
      const uninstall = installFakeWebLocks();
      try {
        const { cacheScripts, idbState } = loadCacheScripts();
        await cacheScripts.initCacheManager();
        const key = 'dg:questionsCache:busy-lock';
        for (const answers of [1, 2]) {
          const release = holdLock(key);
          const saved = jest.fn();
          const write = cacheScripts.writeCache('questionsCache', 'busy-lock', { answers }).then(saved);
          await jest.advanceTimersByTimeAsync(cacheScripts.CROSS_TAB_LOCK_WAIT_MS / 2);
          expect(saved).not.toHaveBeenCalled();
          release();
          await jest.advanceTimersByTimeAsync(1);
          await write;
          expect(idbState.get(key)).toEqual({ answers });
        }
      } finally {
        uninstall();
      }
    });
  });
});

describe('cacheScripts question and survey text decrypted for one account', () => {
  const NET = 11155420;
  const lockedQuestion = {
    id: 'q',
    prompt: '[encrypted]',
    promptEncrypted: 'envelope',
    options: [],
    optionsEncrypted: 'envelope',
  };
  const questionFor = (reader?: string) => ({
    ...lockedQuestion,
    prompt: 'Private prompt',
    promptDecrypted: true,
    options: ['Private option'],
    optionsDecrypted: true,
    ...(reader === undefined ? {} : { decryptedFor: reader }),
  });
  const lockedSurvey = {
    id: 's',
    title: '[encrypted]',
    titleEncrypted: 'envelope',
    documentURLs: [],
    documentURLsEncrypted: 'envelope',
  };
  const surveyFor = (reader?: string) => ({
    ...lockedSurvey,
    title: 'Private title',
    titleDecrypted: true,
    documentURLs: ['https://docs.example/private'],
    documentURLsDecrypted: true,
    ...(reader === undefined ? {} : { decryptedFor: reader }),
  });

  type QuestionCacheFixture = Record<
    string,
    { questions: Record<string, Partial<ReturnType<typeof questionFor>>>; questionResponses?: Record<string, unknown> }
  >;
  type SurveyCacheFixture = Record<string, { surveys: Record<string, Partial<ReturnType<typeof surveyFor>>> }>;

  // Each load is a fresh page: storage is seeded before the cache starts.
  const openPage = ({ reader = '', seed = {} } = {}) => {
    const loaded = loadCacheScripts();
    const {
      setWorkerCanonicalCacheReader,
    }: typeof import('../survey/workerCanonicalCacheReader') = require('../survey/workerCanonicalCacheReader');
    setWorkerCanonicalCacheReader(reader);
    Object.entries(seed).forEach(([key, value]) => loaded.idbState.set(key, value));
    return { ...loaded, setReader: setWorkerCanonicalCacheReader };
  };
  const seeded = () => ({
    'dg:questionsCache:s1': {
      [NET]: {
        questions: { admin: questionFor('0xadmin'), legacy: questionFor(), blank: questionFor('') },
        questionResponses: { admin: {} },
      },
      worker: { questions: { w: questionFor('0xworker') } },
    },
    'dg:surveysCache:s1': { [NET]: { surveys: { admin: surveyFor('0xadmin') } } },
  });

  beforeEach(() => {
    localStorage.clear();
  });

  it("shows a signed-out page another account's decrypted text locked", async () => {
    const { cacheScripts, idbState } = openPage({ seed: seeded() });
    await cacheScripts.initCacheManager();

    const lockedQuestions = { admin: lockedQuestion, legacy: lockedQuestion, blank: lockedQuestion };
    expect(presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'))[NET]).toEqual({
      questions: lockedQuestions,
      questionResponses: { admin: {} },
    });
    expect(
      presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1', { clone: false }))[NET]
        .questions,
    ).toEqual(lockedQuestions);
    expect(
      presentFixture(await cacheScripts.readCache<QuestionCacheFixture>('questionsCache', 's1'))[NET].questions,
    ).toEqual(lockedQuestions);
    expect(
      cacheScripts.listNamespaceEntriesSync<SurveyCacheFixture>('surveysCache', { cloneValues: false })[0].value,
    ).toEqual({
      [NET]: { surveys: { admin: lockedSurvey } },
    });
    // Worker nodes carry their own reader check; storage keeps the text for its account.
    expect(
      presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1')).worker.questions.w,
    ).toEqual(questionFor('0xworker'));
    expect(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET, 'questions', 'admin'])).toEqual(
      questionFor('0xadmin'),
    );
  });

  it('shows the account that decrypted the text its own text, and only that account', async () => {
    const { cacheScripts, setReader } = openPage({ reader: '0xadmin', seed: seeded() });
    await cacheScripts.initCacheManager();
    expect(
      presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'))[NET].questions.admin,
    ).toEqual(questionFor('0xadmin'));
    expect(
      presentFixture(cacheScripts.peekCacheSync<SurveyCacheFixture>('surveysCache', 's1'))[NET].surveys.admin,
    ).toEqual(surveyFor('0xadmin'));

    setReader('0xother');
    expect(
      presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'))[NET].questions.admin,
    ).toEqual(lockedQuestion);
    setReader('0xADMIN');
    expect(
      presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'))[NET].questions.admin,
    ).toEqual(questionFor('0xadmin'));
  });

  it('keeps the text a writer saw locked when it saves what it read', async () => {
    const { cacheScripts, idbState } = openPage({ seed: seeded() });
    await cacheScripts.initCacheManager();

    const read = presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'));
    read[NET].questions.added = { id: 'added', prompt: 'Open prompt' };
    await cacheScripts.writeCache('questionsCache', 's1', read);
    expect(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET, 'questions'])).toEqual({
      admin: questionFor('0xadmin'),
      legacy: questionFor(),
      blank: questionFor(''),
      added: { id: 'added', prompt: 'Open prompt' },
    });

    const surveys = presentFixture(cacheScripts.peekCacheSync<SurveyCacheFixture>('surveysCache', 's1'));
    surveys[NET].surveys.open = { id: 'open', title: 'Open title' };
    await cacheScripts.writeCacheOptimistic('surveysCache', 's1', surveys);
    expect(readFixturePath(idbState.get('dg:surveysCache:s1'), [NET, 'surveys', 'admin'])).toEqual(
      surveyFor('0xadmin'),
    );

    // An updater reads the text locked too, keeps it, and gets it back locked.
    let seenByUpdater: unknown = null;
    const returned = presentFixture(
      await cacheScripts.updateCacheAtomic<QuestionCacheFixture>('questionsCache', 's1', (current) => {
        if (!current) throw new Error('Expected an existing cache fixture');
        seenByUpdater = { ...current[NET].questions };
        current[NET].questions.added = { id: 'added', prompt: 'Changed prompt' };
        return current;
      }),
    );
    expect(readFixturePath(seenByUpdater, ['admin'])).toEqual(lockedQuestion);
    expect(readFixturePath(seenByUpdater, ['blank'])).toEqual(lockedQuestion);
    expect(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET, 'questions', 'admin'])).toEqual(
      questionFor('0xadmin'),
    );
    expect(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET, 'questions', 'added', 'prompt'])).toBe(
      'Changed prompt',
    );
    expect(returned[NET].questions.admin).toEqual(lockedQuestion);
  });

  it('saves text a writer decrypted itself and leaves out the entries it removed', async () => {
    const { cacheScripts, idbState } = openPage({ reader: '0xnext', seed: seeded() });
    await cacheScripts.initCacheManager();

    await cacheScripts.updateCacheAtomic<QuestionCacheFixture>('questionsCache', 's1', (current) => {
      if (!current) throw new Error('Expected an existing cache fixture');
      return {
        ...current,
        [NET]: { ...current[NET], questions: { admin: questionFor('0xnext') } },
      };
    });
    expect(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET, 'questions'])).toEqual({
      admin: questionFor('0xnext'),
    });
  });

  it("keeps an account's text when it signs in between a read and its write", async () => {
    const { cacheScripts, idbState, setReader } = openPage({ seed: seeded() });
    await cacheScripts.initCacheManager();
    const questions = presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'));
    const surveys = presentFixture(cacheScripts.peekCacheSync<SurveyCacheFixture>('surveysCache', 's1'));

    setReader('0xadmin');
    await cacheScripts.writeCache('questionsCache', 's1', questions);
    await cacheScripts.updateCacheAtomic<QuestionCacheFixture>('questionsCache', 's1', () => questions);
    await cacheScripts.writeCacheOptimistic('surveysCache', 's1', surveys);
    expect(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET, 'questions', 'admin'])).toEqual(
      questionFor('0xadmin'),
    );
    expect(readFixturePath(idbState.get('dg:surveysCache:s1'), [NET, 'surveys', 'admin'])).toEqual(
      surveyFor('0xadmin'),
    );
    expect(
      presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'))[NET].questions.admin,
    ).toEqual(questionFor('0xadmin'));
  });

  it('never saves text the current reader may not see', async () => {
    const { cacheScripts, idbState, setReader } = openPage({ reader: '0xadmin', seed: seeded() });
    await cacheScripts.initCacheManager();
    const questions = presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'));
    const surveys = presentFixture(cacheScripts.peekCacheSync<SurveyCacheFixture>('surveysCache', 's1'));

    setReader('');
    await cacheScripts.lockChainTextHiddenFromReader();
    // What the account read before signing out is saved after the lock.
    await cacheScripts.writeCache('questionsCache', 's1', questions);
    await cacheScripts.writeCacheOptimistic('surveysCache', 's1', surveys);
    // So is text decrypted for it that lands late, added in place by an updater.
    const returned = presentFixture(
      await cacheScripts.updateCacheAtomic<QuestionCacheFixture>('questionsCache', 's1', (current) => {
        if (!current) throw new Error('Expected an existing cache fixture');
        current[NET].questions.late = questionFor('0xadmin');
        return current;
      }),
    );
    expect(returned[NET].questions.late).toEqual(lockedQuestion);
    expect(JSON.stringify(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET]))).not.toContain('Private');
    expect(JSON.stringify(idbState.get('dg:surveysCache:s1'))).not.toContain('Private');
  });

  it('keeps the text locked when a write lands during the sign-out lock', async () => {
    const { cacheScripts, idb, idbState, setReader } = openPage({ reader: '0xadmin', seed: seeded() });
    await cacheScripts.initCacheManager();
    setReader('');
    // Storage answers reads only after the write below has been issued.
    let answerReads: (value?: unknown) => void = () => {
      throw new Error('Expected the deferred read callback');
    };
    const reading = new Promise((resolve) => {
      answerReads = resolve;
    });
    const get = presentFixture(idb.get.getMockImplementation());
    idb.get.mockImplementation(async (...args) => {
      await reading;
      return get(...args);
    });

    const lock = cacheScripts.lockChainTextHiddenFromReader();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const read = presentFixture(cacheScripts.peekCacheSync<QuestionCacheFixture>('questionsCache', 's1'));
    const write = cacheScripts.writeCacheOptimistic('questionsCache', 's1', read);
    answerReads();
    await Promise.all([lock, write]);
    expect(JSON.stringify(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET]))).not.toContain('Private');
  });

  it('puts kept text back only on the envelope it was decrypted from', async () => {
    const { cacheScripts, idbState } = openPage({ seed: seeded() });
    await cacheScripts.initCacheManager();

    const surveys = presentFixture(cacheScripts.peekCacheSync<SurveyCacheFixture>('surveysCache', 's1'));
    surveys[NET].surveys.admin = { ...surveys[NET].surveys.admin, titleEncrypted: 'edited envelope' };
    await cacheScripts.writeCache('surveysCache', 's1', surveys);
    expect(readFixturePath(idbState.get('dg:surveysCache:s1'), [NET, 'surveys', 'admin'])).toEqual({
      ...lockedSurvey,
      titleEncrypted: 'edited envelope',
    });
  });

  it("sends each update as the reader's view", async () => {
    const { cacheScripts } = openPage({ seed: seeded() });
    await cacheScripts.initCacheManager();
    const updates: CacheUpdateFixture[] = [];
    cacheScripts.subscribeCacheUpdates((update) => updates.push(update));

    // The write keeps the account's text, and its update shows that text locked.
    await cacheScripts.writeCache(
      'surveysCache',
      's1',
      presentFixture(cacheScripts.peekCacheSync<SurveyCacheFixture>('surveysCache', 's1')),
    );
    expect(readFixturePath(updates.at(-1), ['value', NET, 'surveys', 'admin'])).toEqual(lockedSurvey);
  });

  it('locks the text in storage on an account change and tells every view to read again', async () => {
    const { cacheScripts, idbState } = openPage({
      reader: '0xnext',
      seed: {
        'dg:questionsCache:s1': {
          [NET]: { questions: { admin: questionFor('0xadmin'), own: questionFor('0xnext'), legacy: questionFor() } },
          worker: { questions: { w: questionFor('0xnext') } },
        },
        'dg:surveysCache:s1': { [NET]: { surveys: { admin: surveyFor('0xadmin'), own: surveyFor('0xnext') } } },
        'dg:surveysCache:s2': { [NET]: { surveys: { own: surveyFor('0xnext') } } },
      },
    });
    await cacheScripts.initCacheManager();
    const updates: CacheUpdateFixture[] = [];
    cacheScripts.subscribeCacheUpdates((update) => updates.push(update));

    await cacheScripts.lockChainTextHiddenFromReader();
    expect(idbState.get('dg:questionsCache:s1')).toEqual({
      [NET]: { questions: { admin: lockedQuestion, own: questionFor('0xnext'), legacy: lockedQuestion } },
      worker: { questions: { w: questionFor('0xnext') } },
    });
    expect(readFixturePath(idbState.get('dg:surveysCache:s1'), [NET, 'surveys'])).toEqual({
      admin: lockedSurvey,
      own: surveyFor('0xnext'),
    });
    expect(idbState.get('dg:surveysCache:s2')).toEqual({ [NET]: { surveys: { own: surveyFor('0xnext') } } });
    expect(
      updates
        .filter((update) => update.source === 'reader')
        .map((update) => `${update.namespace}:${update.slug}`)
        .sort(),
    ).toEqual(['questionsCache:s1', 'surveysCache:s1', 'surveysCache:s2']);
  });

  it('locks every decrypted text in storage on sign-out', async () => {
    const { cacheScripts, idbState } = openPage({ seed: seeded() });
    await cacheScripts.initCacheManager();

    await cacheScripts.lockChainTextHiddenFromReader();
    expect(JSON.stringify(readFixturePath(idbState.get('dg:questionsCache:s1'), [NET]))).not.toContain('Private');
    expect(JSON.stringify(idbState.get('dg:surveysCache:s1'))).not.toContain('Private');
  });
});
