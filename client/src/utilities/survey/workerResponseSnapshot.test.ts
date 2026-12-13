import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../session/sessionModeProfile';
import {
  mergeWorkerQuestionResponses,
  mergeWorkerUserResponses,
  type WorkerCanonicalResponseRow,
} from './workerResponseHydration';
import { hydrateWorkerCanonicalResponses, resolveWorkerResponseHydrationRun } from './workerResponseHydrationRuntime';

const sessionConfig = {
  slug: 'snapshot',
  sessionId: `0x${'4'.repeat(32)}`,
  corsWorkerUrl: 'https://snapshot-worker.example.test',
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
};

const cached = {
  responder: 'p',
  questionId: 'q',
  response: { answer: { value: 'Withdrawn' } },
  timestamp: 1,
  storageRefId: 'previous',
};

const setup = () => {
  const run = resolveWorkerResponseHydrationRun({ sessionConfig, sessionSlug: sessionConfig.slug })!;
  let questions: unknown = mergeWorkerQuestionResponses({}, [cached], sessionConfig.slug, run.identity);
  let users: unknown = mergeWorkerUserResponses({}, [cached], run.identity);
  const hydrate = (
    loadWorkerResponses: NonNullable<Parameters<typeof hydrateWorkerCanonicalResponses>[0]['loadWorkerResponses']>,
    failUserWrite = false,
  ) => {
    let writes = 0;
    return hydrateWorkerCanonicalResponses({
      sessionSlug: sessionConfig.slug,
      sessionConfig,
      run,
      loadWorkerResponses,
      getAccount: () => '',
      getProviderLike: () => null,
      getCurrentSessionConfig: () => sessionConfig,
      shouldAbort: () => false,
      markLoading: jest.fn(),
      markReady: jest.fn(),
      updateQuestionsCacheAtomic: async (update) => {
        questions = update(questions);
        return true;
      },
      updateUserCacheAtomic: async (update) => {
        if (failUserWrite && ++writes === 2) return false;
        users = update(users);
        return true;
      },
      createPersistenceError: (message) => new Error(message),
    });
  };
  return { hydrate, questions: () => questions, users: () => users };
};

it('drops a progress row withdrawn between the first listing and the complete reread', async () => {
  const { hydrate, questions } = setup();
  let listings = 0;
  jest.useFakeTimers();
  try {
    await hydrate(async ({ onRows, onListed }) => {
      listings++;
      if (listings === 1) {
        const landed = { ...cached, storageRefId: 'during', timestamp: 2 };
        onListed?.(new Set(['during']));
        onRows?.([landed], { loaded: 1, listed: 1, listComplete: true });
        await jest.advanceTimersByTimeAsync(0);
        expect(questions()).toMatchObject({
          worker: { questionResponsesMeta: { q: { p: { storageRefId: 'during' } } } },
        });
        return [landed];
      }
      onListed?.(new Set());
      return [];
    });
    expect(listings).toBe(2);
    expect(questions()).toMatchObject({ worker: { workerResponseHydrationStatus: 'complete' } });
    expect(questions()).not.toHaveProperty('worker.questionResponses.q.p');
    expect(questions()).not.toHaveProperty('worker.workerResponseStorageRefs.during');
  } finally {
    jest.useRealTimers();
  }
});

it('retries stale-answer removal in both caches after the final user write failed', async () => {
  const { hydrate, questions, users } = setup();
  const empty = async ({ onListed }: { onListed?: (ids: ReadonlySet<string>) => void }) => {
    onListed?.(new Set());
    return [];
  };
  await expect(hydrate(empty, true)).rejects.toThrow(/persist Worker user cache/);
  await hydrate(empty);
  expect(questions()).not.toHaveProperty('worker.questionResponses.q.p');
  expect(users()).toMatchObject({ p: { worker: { data: { questionResponses: [] } } } });
});

it('publishes a settled partial snapshot only after its response blobs have finished loading', async () => {
  let cache: unknown = {};
  const status = () =>
    (cache as { worker: { workerResponseHydrationStatus?: string } }).worker.workerResponseHydrationStatus;
  const markReady = jest.fn();
  const run = resolveWorkerResponseHydrationRun({ sessionConfig, sessionSlug: sessionConfig.slug })!;
  for (const partial of [true, false]) {
    let finish: (rows: WorkerCanonicalResponseRow[]) => void = () => {};
    let didStart: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      didStart = resolve;
    });
    const hydration = hydrateWorkerCanonicalResponses({
      sessionSlug: sessionConfig.slug,
      sessionConfig,
      run,
      getAccount: () => '',
      getProviderLike: () => null,
      getCurrentSessionConfig: () => sessionConfig,
      shouldAbort: () => false,
      markLoading: jest.fn(),
      markReady,
      loadWorkerResponses: async ({ onPartial }) => {
        if (partial) onPartial?.();
        return new Promise((resolve) => {
          finish = resolve;
          didStart();
        });
      },
      updateQuestionsCacheAtomic: async (update) => {
        cache = update(cache);
        return true;
      },
      updateUserCacheAtomic: async () => true,
      createPersistenceError: (message) => new Error(message),
    });
    await started;
    expect(status()).toBe('loading');
    finish([]);
    await hydration;
    expect(status()).toBe(partial ? 'partial' : 'complete');
    expect(markReady).toHaveBeenLastCalledWith(partial);
  }
});
