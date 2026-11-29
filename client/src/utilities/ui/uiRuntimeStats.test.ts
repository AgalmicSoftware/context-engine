import {
  recordCeRuntimeCacheEvent,
  resetCeRuntimeStats,
  snapshotCeRuntimeStats,
  startCeRuntimeStats,
  statusCeRuntimeStats,
  stopCeRuntimeStats,
} from './uiRuntimeStats.js';

const runtimeGlobals: {
  __CE_PERF_COUNTERS__?: unknown;
  __CE_UI_PERF__?: unknown;
} = globalThis;
const runtimePerformance: Performance & {
  memory?: unknown;
  measureUserAgentSpecificMemory?: unknown;
} = performance;
type ObserverEntries = { getEntries: () => Array<Pick<PerformanceEntry, 'duration'>> };
type ObserverCallback = (entries: ObserverEntries) => void;
type ObserverFixture = { observe: (options?: PerformanceObserverInit) => void; disconnect: () => void };

const readNumberAtPath = (value: unknown, path: PropertyKey[]): number => {
  let current: unknown = value;
  for (const key of path) {
    if (current === null || typeof current !== 'object') throw new Error('Expected a statistics record');
    current = Reflect.get(current, key);
  }
  if (typeof current !== 'number') throw new Error('Expected a numeric statistic');
  return current;
};

const setGlobalValue = (key: PropertyKey, value: unknown) => {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
};

describe('uiRuntimeStats', () => {
  const originalPerformanceObserver = globalThis.PerformanceObserver;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  const originalPerfMemory = runtimePerformance.memory;
  const originalUaMemory = runtimePerformance.measureUserAgentSpecificMemory;

  beforeEach(() => {
    jest.useFakeTimers();
    stopCeRuntimeStats();
    resetCeRuntimeStats();
    delete runtimeGlobals.__CE_PERF_COUNTERS__;
    delete runtimeGlobals.__CE_UI_PERF__;
  });

  afterEach(() => {
    stopCeRuntimeStats();
    resetCeRuntimeStats();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();

    setGlobalValue('PerformanceObserver', originalPerformanceObserver);
    setGlobalValue('requestAnimationFrame', originalRaf);
    setGlobalValue('cancelAnimationFrame', originalCancelRaf);
    setGlobalValue('__CE_PERF_COUNTERS__', undefined);
    setGlobalValue('__CE_UI_PERF__', undefined);

    Object.defineProperty(performance, 'memory', {
      configurable: true,
      writable: true,
      value: originalPerfMemory,
    });
    Object.defineProperty(performance, 'measureUserAgentSpecificMemory', {
      configurable: true,
      writable: true,
      value: originalUaMemory,
    });
  });

  it('starts/stops cleanly without duplicate timers or observers', () => {
    const setIntervalSpy = jest.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = jest.spyOn(globalThis, 'clearInterval');
    const observeSpy = jest.fn<void, [PerformanceObserverInit?]>();
    const disconnectSpy = jest.fn<void, []>();

    const PerformanceObserverMock = Object.assign(
      jest.fn(function PerformanceObserverMock(this: ObserverFixture) {
        this.observe = observeSpy;
        this.disconnect = disconnectSpy;
      }),
      { supportedEntryTypes: ['longtask'] },
    );
    setGlobalValue('PerformanceObserver', PerformanceObserverMock);
    setGlobalValue(
      'requestAnimationFrame',
      jest.fn(() => 1),
    );
    setGlobalValue('cancelAnimationFrame', jest.fn());

    startCeRuntimeStats({ sampleIntervalMs: 250 });
    startCeRuntimeStats({ sampleIntervalMs: 250 });
    const runningStatus = statusCeRuntimeStats();

    expect(runningStatus.running).toBe(true);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(observeSpy).toHaveBeenCalledTimes(1);

    stopCeRuntimeStats();
    const stoppedStatus = statusCeRuntimeStats();

    expect(stoppedStatus.running).toBe(false);
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('caps the sample ring buffer', () => {
    startCeRuntimeStats({
      sampleIntervalMs: 100,
      maxSamples: 3,
    });

    jest.advanceTimersByTime(1000);
    const snapshot = snapshotCeRuntimeStats();

    expect(snapshot.recentSamples).toHaveLength(3);
    expect(readNumberAtPath(snapshot.recentSamples, [2, 'seq'])).toBeGreaterThan(
      readNumberAtPath(snapshot.recentSamples, [0, 'seq']),
    );
  });

  it('falls back safely when browser APIs are missing', () => {
    setGlobalValue('PerformanceObserver', undefined);
    setGlobalValue('requestAnimationFrame', undefined);
    setGlobalValue('cancelAnimationFrame', undefined);
    Object.defineProperty(performance, 'memory', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    Object.defineProperty(performance, 'measureUserAgentSpecificMemory', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    startCeRuntimeStats({ sampleIntervalMs: 100 });
    jest.advanceTimersByTime(200);

    const snapshot = snapshotCeRuntimeStats();

    expect(snapshot.capabilities.longTaskObserver).toBe(false);
    expect(snapshot.capabilities.requestAnimationFrame).toBe(false);
    expect(snapshot.latestSample).toHaveProperty(['memory', 'heap', 'supported'], false);
    expect(() => JSON.stringify(snapshot)).not.toThrow();
  });

  it('updates long-task and jank counters when simulated', () => {
    const observerState: { callback: ObserverCallback | null } = { callback: null };
    const observeSpy = jest.fn<void, [PerformanceObserverInit?]>();
    const PerformanceObserverMock = Object.assign(
      jest.fn(function PerformanceObserverMock(this: ObserverFixture, cb: ObserverCallback) {
        observerState.callback = cb;
        this.observe = observeSpy;
        this.disconnect = jest.fn<void, []>();
      }),
      { supportedEntryTypes: ['longtask'] },
    );
    setGlobalValue('PerformanceObserver', PerformanceObserverMock);

    const rafQueue: FrameRequestCallback[] = [];
    setGlobalValue(
      'requestAnimationFrame',
      jest.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      }),
    );
    setGlobalValue('cancelAnimationFrame', jest.fn());

    startCeRuntimeStats({ sampleIntervalMs: 1000, maxSamples: 10 });
    expect(observeSpy).toHaveBeenCalledTimes(1);

    const runNextFrame = (ts: number) => {
      const cb = rafQueue.shift();
      if (!cb) throw new Error('Expected a queued animation frame');
      cb(ts);
    };
    runNextFrame(0);
    runNextFrame(16);
    runNextFrame(96);

    if (!observerState.callback) throw new Error('Expected a performance observer callback');
    observerState.callback({
      getEntries: () => [{ duration: 60 }, { duration: 140 }],
    });

    jest.advanceTimersByTime(1000);
    const latest = snapshotCeRuntimeStats().latestSample;

    expect(latest).toHaveProperty(['longTasks', 'sinceLast', 'count'], 2);
    expect(latest).toHaveProperty(['longTasks', 'sinceLast', 'totalDurationMs'], 200);
    expect(readNumberAtPath(latest, ['frame', 'sinceLast', 'stalledFrames'])).toBeGreaterThanOrEqual(1);
    expect(readNumberAtPath(latest, ['frame', 'sinceLast', 'maxDeltaMs'])).toBeGreaterThanOrEqual(80);
  });

  it('returns a stable serializable snapshot shape', () => {
    runtimeGlobals.__CE_PERF_COUNTERS__ = {
      onePageDemo: { renderPasses: 4 },
      surveyTool: { filterRecomputes: 2 },
    };
    runtimeGlobals.__CE_UI_PERF__ = {
      snapshot: jest.fn(() => ({
        enabled: true,
        byLabel: {
          heavyStep: { count: 2, avgMs: 3.5 },
        },
      })),
    };

    startCeRuntimeStats({ sampleIntervalMs: 1000, maxSamples: 10 });

    const counters = runtimeGlobals.__CE_PERF_COUNTERS__;
    if (!counters || typeof counters !== 'object' || !('onePageDemo' in counters)) {
      throw new Error('Expected the performance counter store');
    }
    const onePageDemo = counters.onePageDemo;
    if (
      !onePageDemo ||
      typeof onePageDemo !== 'object' ||
      !('renderPasses' in onePageDemo) ||
      typeof onePageDemo.renderPasses !== 'number'
    ) {
      throw new Error('Expected the render pass counter');
    }
    onePageDemo.renderPasses += 3;
    recordCeRuntimeCacheEvent({ namespace: 'questionsCache' });
    recordCeRuntimeCacheEvent({ namespace: 'questionsCache' });
    recordCeRuntimeCacheEvent({ namespace: 'sbtCache' });

    jest.advanceTimersByTime(1000);

    const snapshot = snapshotCeRuntimeStats();
    const latest = snapshot.latestSample;

    expect(snapshot).toEqual(
      expect.objectContaining({
        v: 1,
        running: true,
        cachePressure: expect.any(Object),
        latestSample: expect.any(Object),
        recentSamples: expect.any(Array),
      }),
    );
    expect(latest).toHaveProperty(['perfCounterDelta', 'onePageDemo.renderPasses'], 3);
    expect(latest).toHaveProperty('uiPerf', expect.objectContaining({ enabled: true }));
    expect(snapshot.cachePressure.perMinute.questionsCache).toBeGreaterThanOrEqual(2);
    expect(() => JSON.stringify(snapshot)).not.toThrow();
  });
});
