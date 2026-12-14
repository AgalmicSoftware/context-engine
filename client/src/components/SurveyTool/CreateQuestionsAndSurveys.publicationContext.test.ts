import { workerCanonicalAuthoringPort } from '../../domains/surveys/workerCanonicalAuthoringPort';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  resolveWorkerCanonicalCacheIdentity,
  workerCanonicalCacheIdentityMatches,
} from '../../utilities/survey/workerCanonicalCacheIdentity';
import {
  arweaveClient,
  buildCreateSurveyDraftStorageKey,
  contractScripts,
  makeInstance,
  peekCacheSyncMock,
  resourceKeys,
  writeCacheOptimisticMock,
} from './CreateQuestionsAndSurveys.cacheTestUtils';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};
const config = (slug: string, chainId = 1) => ({ slug, networkChainId: chainId, contracts: { surveys: { chainId } } });
const setup = (standalone: boolean, props: Record<string, unknown> = {}) => {
  const subject = makeInstance({
    loginComplete: true,
    provider: 'web3auth',
    account: '0xaaa',
    activeSessionSlug: 'session-a',
    sessionSlug: 'session-a',
    sessionConfig: config('session-a'),
    network: { id: 1 },
    ...props,
  });
  subject.ensureResolvedSessionConfigForSubmit = jest.fn().mockResolvedValue(config('session-a'));
  subject.resolveGateOptions = jest.fn(() => ({ gateMap: {}, gateOptions: [], defaultGateId: '' }));
  subject.startCacheWatch = jest.fn();
  subject.state = {
    ...subject.state,
    showAutoTool: false,
    isStandaloneQuestion: standalone,
    cacheLoaded: true,
    lastSubmittedSurveyId: 'previous',
    lastSubmittedSurveyArweaveTxId: 'previous-ref',
    title: 'Submitted title',
    surveyHash: '0xsurvey',
    questions: [{ id: 'q1', type: 'freeform', prompt: 'Submitted question', tags: [] }],
  };
  subject.saveToLocalStorage({ immediate: true });
  const published = deferred<{ receipt: { status: number }; uploadedQuestions: { questionId: string }[] }>();
  const entered = deferred<void>();
  jest.spyOn(contractScripts, standalone ? 'addQuestions' : 'addSurveyWithQuestions').mockImplementation(async () => {
    entered.resolve();
    return published.promise;
  });
  return { subject, published, entered };
};

describe('publication completes in its captured session', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    peekCacheSyncMock.mockReturnValue({});
    writeCacheOptimisticMock.mockImplementation(async () => undefined);
    jest.spyOn(contractScripts, 'getLatestBlockNumber').mockResolvedValue(123);
    jest
      .spyOn(resourceKeys, 'getEffectiveArweaveKey')
      .mockResolvedValue({ arweaveJwk: '', source: 'session' } as Awaited<
        ReturnType<typeof resourceKeys.getEffectiveArweaveKey>
      >);
    jest.spyOn(arweaveClient, 'uploadDataToArweave').mockResolvedValue('fixture-arweave');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each(['clear', 'publish'])('preserves General across a named draft save and %s', async (action) => {
    const general = () => makeInstance({ activeSessionSlug: '' });
    const draft = general();
    draft.state = { ...draft.state, title: 'General draft' };
    draft.saveToLocalStorage({ immediate: true });
    const generalKey = buildCreateSurveyDraftStorageKey('');
    const saved = localStorage.getItem(generalKey);
    expect(saved).not.toBeNull();

    const { subject, entered, published } = setup(false);
    expect(localStorage.getItem(generalKey)).toBe(saved);
    if (action === 'clear') subject.clearUnfinishedSurveyDraft();
    else {
      const operation = subject.createSurvey();
      await entered.promise;
      published.resolve({ receipt: { status: 1 }, uploadedQuestions: [] });
      await operation;
    }

    expect(localStorage.getItem(buildCreateSurveyDraftStorageKey('session-a'))).toBeNull();
    const reloaded = general();
    reloaded.updateSurveyHash = jest.fn();
    expect(reloaded.loadFromLocalStorage()).toBe(true);
    expect(reloaded.state.title).toBe('General draft');
  });

  it.each([true, false])('keeps B untouched after switching from A (questions=%s)', async (standalone) => {
    const { subject, published, entered } = setup(standalone);
    const aKey = buildCreateSurveyDraftStorageKey('session-a');
    const bKey = buildCreateSurveyDraftStorageKey('session-b');
    localStorage.setItem(bKey, 'draft-b');
    const operation = subject.createSurvey();
    await entered.promise;
    subject.props = {
      ...subject.props,
      activeSessionSlug: 'session-b',
      sessionSlug: 'session-b',
      sessionConfig: config('session-b', 2),
      network: { id: 2 },
      account: '0xbbb',
    };
    subject.state = {
      ...subject.state,
      title: 'B title',
      questions: [{ id: 'q-b', type: 'freeform', prompt: 'B question', tags: [] }],
    };
    const bState = { ...subject.state, isSubmitting: false, showSubmitSteps: false, submitStep: 0, progress: 0 };
    const timer = setTimeout(() => {}, 60000);
    subject._draftSaveTimer = timer;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    expect(localStorage.getItem(bKey)).toBe('draft-b');
    expect(subject.state).toEqual(bState);
    expect(subject._draftSaveTimer).toBe(timer);
    expect(localStorage.getItem(aKey)).toBeNull();
    expect(subject.startCacheWatch).not.toHaveBeenCalled();
    expect(writeCacheOptimisticMock).toHaveBeenCalledWith(
      'questionsCache',
      'session-a',
      expect.objectContaining({
        '1': expect.objectContaining({
          questions: expect.objectContaining({
            q1: expect.objectContaining({ prompt: 'Submitted question', creator: '0xaaa' }),
          }),
        }),
      }),
    );
    expect(writeCacheOptimisticMock.mock.calls.every(([, slug]) => slug === 'session-a')).toBe(true);
    if (!standalone) expect(writeCacheOptimisticMock.mock.calls.some(([name]) => name === 'surveysCache')).toBe(true);
    clearTimeout(timer);
  });

  it.each([true, false])('shows one receipt after opening JSON during upload (questions=%s)', async (standalone) => {
    const { subject, published, entered } = setup(standalone);
    const operation = subject.createSurvey();
    await entered.promise;
    subject.toggleShowJson();
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    expect(standalone ? contractScripts.addQuestions : contractScripts.addSurveyWithQuestions).toHaveBeenCalledTimes(1);
    expect(standalone ? subject.state.questionsAddedSuccessfully : subject.state.surveyAddedSuccessfully).toBe(true);
    expect(subject.startCacheWatch).toHaveBeenCalledTimes(1);
    expect(subject.state.questions).toEqual([]);
    const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    subject.handleDraftBeforeUnload(event);
    expect(event.defaultPrevented).toBe(false);
    expect(localStorage.getItem(buildCreateSurveyDraftStorageKey('session-a'))).toBeNull();
  });

  it.each(['saved', 'conflict', 'quota'])('flushes an edit before the debounce expires on page exit (%s)', (result) => {
    jest.useFakeTimers();
    const { subject } = setup(false);
    const key = buildCreateSurveyDraftStorageKey('session-a');
    if (result === 'conflict') localStorage.setItem(key, JSON.stringify({ title: 'Other tab' }));
    if (result === 'quota')
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Storage full', 'QuotaExceededError');
      });
    subject.handleTitleChange({ target: { value: 'Last edit' } });
    // React can defer the failure notice until after this synchronous event.
    subject.setState = jest.fn();
    const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    subject.handleDraftBeforeUnload(event);
    expect(event.defaultPrevented).toBe(result !== 'saved');
    expect(JSON.parse(localStorage.getItem(key) || '{}').title).toBe(
      result === 'saved' ? 'Last edit' : result === 'conflict' ? 'Other tab' : 'Submitted title',
    );
  });

  it.each([true, false])('preserves edits made while publishing (questions=%s)', async (standalone) => {
    const { subject, published, entered } = setup(standalone);
    const operation = subject.createSurvey();
    await entered.promise;
    subject.state = {
      ...subject.state,
      title: 'Edited while pending',
      questions: [{ id: 'q2', type: 'freeform', prompt: 'New draft', tags: [] }],
    };
    subject.saveToLocalStorage({ immediate: true });
    const key = buildCreateSurveyDraftStorageKey('session-a');
    const edited = localStorage.getItem(key);
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    expect(localStorage.getItem(key)).toBe(edited);
    expect(subject.state.isSubmitting).toBe(false);
    expect(subject.state.title).toBe('Edited while pending');
    expect(subject.state.questions[0].prompt).toBe('New draft');
    expect(standalone ? subject.state.questionsAddedSuccessfully : subject.state.surveyAddedSuccessfully).toBe(true);
    expect(subject.startCacheWatch).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    'clears the stored draft even when its last debounced save predates submit (questions=%s)',
    async (standalone) => {
      const { subject, published, entered } = setup(standalone);
      subject.state = { ...subject.state, title: 'Latest submitted title' };
      const operation = subject.createSurvey();
      await entered.promise;
      published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
      await operation;
      expect(localStorage.getItem(buildCreateSurveyDraftStorageKey('session-a'))).toBeNull();
    },
  );

  it.each([true, false])(
    'clears onDraftEditedChange after non-minified publication completes without concurrent edits (questions=%s)',
    async (standalone) => {
      const onDraftEditedChange = jest.fn();
      const { subject, published, entered } = setup(standalone, {
        miniaturized: false,
        preformedQuestions: [{ id: 'q1', type: 'freeform', prompt: 'Generated question', tags: [] }],
        onDraftEditedChange,
      });
      const operation = subject.createSurvey();
      await entered.promise;
      published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
      await operation;
      expect(onDraftEditedChange).toHaveBeenLastCalledWith(false);
    },
  );

  it.each([true, false])('preserves the other editor through unmount and reload (questions=%s)', async (standalone) => {
    jest.useFakeTimers();
    const { subject, published, entered } = setup(standalone);
    const key = buildCreateSurveyDraftStorageKey('session-a');
    subject.handleTitleChange({ target: { value: 'Submitted edit' } });
    const operation = subject.createSurvey();
    await entered.promise;
    const newer = JSON.stringify({ ...subject.state, _sessionSlug: 'session-a', title: 'Draft in another tab' });
    localStorage.setItem(key, newer);
    jest.advanceTimersByTime(500);
    expect(localStorage.getItem(key)).toBe(newer);
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    expect(subject.state.title).toBe('');
    subject.componentWillUnmount();
    expect(localStorage.getItem(key)).toBe(newer);
    const reloaded = makeInstance({ activeSessionSlug: 'session-a' });
    expect(reloaded.loadFromLocalStorage()).toBe(true);
    expect(reloaded.state.title).toBe('Draft in another tab');
    reloaded.componentWillUnmount();
    expect(localStorage.getItem(key)).toBe(newer);
  });

  it('preserves another editor’s draft saved before the submission begins', async () => {
    const { subject, published, entered } = setup(true);
    const key = buildCreateSurveyDraftStorageKey('session-a');
    const newer = JSON.stringify({ title: 'Newer draft', questions: [] });
    localStorage.setItem(key, newer);
    const operation = subject.createSurvey();
    await entered.promise;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    subject.componentWillUnmount();
    expect(localStorage.getItem(key)).toBe(newer);
  });

  it('flushes a real edit made after a successful submission', async () => {
    const { subject, published, entered } = setup(false);
    const operation = subject.createSurvey();
    await entered.promise;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [] });
    await operation;
    subject.handleTitleChange({ target: { value: 'Next survey' } });
    subject.componentWillUnmount();
    const reloaded = makeInstance({ activeSessionSlug: 'session-a' });
    expect(reloaded.loadFromLocalStorage()).toBe(true);
    expect(reloaded.state.title).toBe('Next survey');
  });

  it('does not recreate a cleared draft on unmount', () => {
    const { subject } = setup(false);
    subject.handleTitleChange({ target: { value: 'Discard' } });
    subject.confirmClearForm();
    subject.componentWillUnmount();
    expect(localStorage.getItem(buildCreateSurveyDraftStorageKey('session-a'))).toBeNull();
  });

  it.each([true, false])('clears the unchanged submitted draft without a switch (questions=%s)', async (standalone) => {
    const { subject, published, entered } = setup(standalone);
    const operation = subject.createSurvey();
    await entered.promise;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    expect(localStorage.getItem(buildCreateSurveyDraftStorageKey('session-a'))).toBeNull();
    expect(subject.state.title).toBe('');
    expect(subject.startCacheWatch).toHaveBeenCalled();
    subject.componentWillUnmount();
    expect(localStorage.getItem(buildCreateSurveyDraftStorageKey('session-a'))).toBeNull();
  });
});

describe('publication capture boundaries', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    peekCacheSyncMock.mockReturnValue({});
    writeCacheOptimisticMock.mockImplementation(async () => undefined);
    jest.spyOn(contractScripts, 'getLatestBlockNumber').mockResolvedValue(123);
    jest
      .spyOn(resourceKeys, 'getEffectiveArweaveKey')
      .mockResolvedValue({ arweaveJwk: '', source: 'session' } as Awaited<
        ReturnType<typeof resourceKeys.getEffectiveArweaveKey>
      >);
    jest.spyOn(arweaveClient, 'uploadDataToArweave').mockResolvedValue('fixture-arweave');
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['account', 'chain'])('leaves the current form and timer alone after a %s change', async (change) => {
    const { subject, published, entered } = setup(true);
    const operation = subject.createSurvey();
    await entered.promise;
    subject.props =
      change === 'account'
        ? { ...subject.props, account: '0xbbb' }
        : { ...subject.props, sessionConfig: config('session-a', 2), network: { id: 2 } };
    const stateBefore = { ...subject.state, isSubmitting: false, showSubmitSteps: false, submitStep: 0, progress: 0 };
    const timer = setTimeout(() => {}, 60000);
    subject._draftSaveTimer = timer;
    try {
      published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
      await operation;
      expect(subject.state).toEqual(stateBefore);
      expect(subject._draftSaveTimer).toBe(timer);
      expect(subject.startCacheWatch).not.toHaveBeenCalled();
    } finally {
      clearTimeout(timer);
    }
  });

  it.each(['registry', 'wallet'])('accepts only one click during the %s lookup', async (lookup) => {
    const { subject, published, entered } = setup(false, { provider: 'wagmi' });
    const registry = deferred<ReturnType<typeof config>>();
    const wallet = deferred<string>();
    const queryingWallet = deferred<void>();
    subject.ensureResolvedSessionConfigForSubmit = jest.fn(() => registry.promise);
    subject.getWalletChainId = jest.fn(() => {
      queryingWallet.resolve();
      return wallet.promise;
    });
    const create = jest.spyOn(subject, 'createSurvey');
    subject.handleSubmitButtonClick();
    if (lookup === 'wallet') {
      registry.resolve(config('session-a'));
      await queryingWallet.promise;
    }
    subject.handleSubmitButtonClick();
    const busyWhilePreparing = subject.state.isSubmitting;
    registry.resolve(config('session-a'));
    wallet.resolve('0x1');
    await entered.promise;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [] });
    await Promise.all(create.mock.results.map(({ value }) => value));
    expect(arweaveClient.uploadDataToArweave).toHaveBeenCalledTimes(1);
    expect(contractScripts.addSurveyWithQuestions).toHaveBeenCalledTimes(1);
    expect(busyWhilePreparing).toBe(true);
    expect(subject.state.isSubmitting).toBe(false);
  });

  it('allows a fresh submission after preparation fails', async () => {
    const { subject, entered, published } = setup(true);
    subject.ensureResolvedSessionConfigForSubmit = jest
      .fn()
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue(config('session-a'));
    await subject.createSurvey();
    expect(subject.state.isSubmitting).toBe(false);
    expect(subject.state.submissionError).toContain('Unavailable');
    expect(contractScripts.addQuestions).not.toHaveBeenCalled();
    const retry = subject.createSurvey();
    await entered.promise;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await retry;
    expect(contractScripts.addQuestions).toHaveBeenCalledTimes(1);
    expect(subject.state.questionsAddedSuccessfully).toBe(true);
  });

  it('releases the button after a failed publication for the previous account', async () => {
    const { subject, entered, published } = setup(true);
    const operation = subject.createSurvey();
    await entered.promise;
    const oldProps = subject.props;
    subject.props = { ...oldProps, account: '0xbbb' };
    subject.componentDidUpdate(oldProps, subject.state);
    published.reject(new Error('Publication failed'));
    await operation;
    expect(subject.state).toMatchObject({ title: 'Submitted title', isSubmitting: false, submissionError: '' });
    await subject.createSurvey();
    expect(contractScripts.addQuestions).toHaveBeenCalledTimes(2);
  });

  it('captures the submitted draft and account before resolving session configuration', async () => {
    const { subject, published, entered } = setup(true);
    const resolveConfig = deferred<ReturnType<typeof config>>();
    subject.ensureResolvedSessionConfigForSubmit = jest.fn(() => resolveConfig.promise);
    const operation = subject.createSurvey();
    subject.props = {
      ...subject.props,
      activeSessionSlug: 'session-b',
      sessionSlug: 'session-b',
      account: '0xbbb',
      sessionConfig: config('session-b', 2),
      network: { id: 2 },
    };
    subject.state = {
      ...subject.state,
      title: 'B',
      questions: [{ id: 'b', type: 'freeform', prompt: 'B question', tags: [] }],
    };
    resolveConfig.resolve(config('session-a'));
    await entered.promise;
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
    expect(subject.state.title).toBe('B');
    expect(contractScripts.addQuestions).toHaveBeenCalledWith(
      'web3auth',
      ['q1'],
      [expect.objectContaining({ prompt: 'Submitted question', creator: '0xaaa', sessionSlug: 'session-a' })],
      expect.anything(),
      expect.objectContaining({ slug: 'session-a' }),
    );
  });

  it.each([true, false])(
    'keeps the captured Worker cache identity after switching sessions (questions=%s)',
    async (standalone) => {
      const { subject } = setup(standalone);
      const workerConfig = {
        slug: 'session-a',
        sessionId: `0x${'1'.repeat(32)}`,
        corsWorkerUrl: 'https://worker-a.example.test',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        contracts: {},
      };
      subject.props = { ...subject.props, sessionConfig: workerConfig };
      subject.saveToLocalStorage({ immediate: true });
      const published = deferred<Awaited<ReturnType<typeof workerCanonicalAuthoringPort.publishSurvey>>>();
      const entered = deferred<void>();
      jest
        .spyOn(workerCanonicalAuthoringPort, standalone ? 'publishQuestions' : 'publishSurvey')
        .mockImplementation(async () => {
          entered.resolve();
          return published.promise;
        });
      const operation = subject.createSurvey();
      await entered.promise;
      subject.props = {
        ...subject.props,
        activeSessionSlug: 'session-b',
        sessionSlug: 'session-b',
        sessionConfig: { ...workerConfig, slug: 'session-b', corsWorkerUrl: 'https://worker-b.example.test' },
      };
      published.resolve({
        sessionConfig: workerConfig,
        sessionSlug: 'session-a',
        sessionId: workerConfig.sessionId,
        workerUrl: workerConfig.corsWorkerUrl,
        workerCanonicalSubmission: true,
        uploadedQuestions: [{ questionId: 'q1', resource: 'questions' }],
        surveyStorageRef: { backend: 'cloudflare', id: 'survey', resource: 'surveys' },
      });
      await operation;
      const expectedIdentity = resolveWorkerCanonicalCacheIdentity({
        sessionConfig: workerConfig,
        sessionSlug: 'session-a',
      });
      const calls = writeCacheOptimisticMock.mock.calls;
      expect(calls).toHaveLength(standalone ? 1 : 2);
      for (const [, slug, snapshot] of calls) {
        expect(slug).toBe('session-a');
        expect(
          workerCanonicalCacheIdentityMatches((snapshot as Record<string, unknown>).worker, expectedIdentity),
        ).toBe(true);
      }
    },
  );
});

// Group Conversation reviews drafts that each recorded chunk appends. A batch that lands while a submit is
// publishing must not cost the host the success view or leave the uploaded drafts open to a second submit.
describe('drafts generated while publishing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    peekCacheSyncMock.mockReturnValue({});
    writeCacheOptimisticMock.mockImplementation(async () => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const draft = (id: string) => ({ id, type: 'freeform', prompt: `Question ${id}?`, tags: [] });
  const ids = (subject: { state: { questions: { id?: string }[] } }) => subject.state.questions.map((q) => q.id);
  // A review list as the recorder mounts it, updating in React's order: an update, then componentDidUpdate,
  // then its callback, with updates made inside either queued until then.
  const reviewSetup = () => {
    const onDraftQuestionsChange = jest.fn();
    const onSubmittingChange = jest.fn();
    const onQuestionsSubmitted = jest.fn();
    const { subject, published, entered } = setup(true, {
      interviewQuestionReview: true,
      appendPreformedQuestions: true,
      preformedMode: 'questions',
      preformedQuestions: [draft('q1'), draft('q2')],
      onDraftQuestionsChange,
      onSubmittingChange,
      onQuestionsSubmitted,
    });
    subject.state = { ...subject.state, questions: [draft('q1'), draft('q2')] };
    const applyState = subject.setState;
    const queue: [unknown, (() => void) | undefined][] = [];
    let flushing = false;
    subject.setState = jest.fn((update: unknown, cb?: () => void) => {
      queue.push([update, cb]);
      if (flushing) return;
      flushing = true;
      for (let next = queue.shift(); next; next = queue.shift()) {
        const prevState = subject.state;
        applyState(next[0]);
        subject.componentDidUpdate(subject.props, prevState as typeof subject.state);
        next[1]?.();
      }
      flushing = false;
    });
    // The next chunk's drafts arrive.
    const lateBatch = () => {
      const prevProps = subject.props;
      subject.props = { ...prevProps, preformedQuestions: [draft('q1'), draft('q2'), draft('q3')] };
      subject.componentDidUpdate(prevProps, subject.state as typeof subject.state);
    };
    // The draft lists reported so far, as ids.
    const reported = () =>
      onDraftQuestionsChange.mock.calls.map(([questions]) => questions.map((q: { id: string }) => q.id));
    return {
      subject,
      published,
      entered,
      lateBatch,
      reported,
      onDraftQuestionsChange,
      onSubmittingChange,
      onQuestionsSubmitted,
    };
  };

  it('holds a batch that lands mid-submit, then shows the upload and adds the batch as new drafts', async () => {
    const { subject, published, entered, lateBatch, reported } = reviewSetup();
    const operation = subject.createSurvey();
    await entered.promise;
    lateBatch();
    expect(ids(subject)).toEqual(['q1', 'q2']);
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }, { questionId: 'q2' }] });
    await operation;

    expect(subject.state.questionsAddedSuccessfully).toBe(true);
    expect(subject.state.uploadedQuestions).toEqual([{ questionId: 'q1' }, { questionId: 'q2' }]);
    expect(ids(subject)).toEqual(['q3']);
    // The uploaded drafts leave before the batch joins, so the new-drafts cue counts it as new.
    expect(reported().slice(-2)).toEqual([[], ['q3']]);
    expect(contractScripts.addQuestions).toHaveBeenCalledTimes(1);
    expect(contractScripts.addQuestions).toHaveBeenCalledWith(
      'web3auth',
      ['q1', 'q2'],
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('says the questions uploaded only once they have', async () => {
    const { subject, published, entered, onQuestionsSubmitted } = reviewSetup();
    const operation = subject.createSurvey();
    await entered.promise;
    expect(onQuestionsSubmitted).not.toHaveBeenCalled();
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }, { questionId: 'q2' }] });
    await operation;
    expect(onQuestionsSubmitted).toHaveBeenCalledTimes(1);
  });

  // The recorder keeps the list with its recording, so a reopened dialog shows the drafts as the host left them.
  it('reports each edit and removal of a draft', () => {
    const { subject, reported } = reviewSetup();
    subject.handleQuestionChange(1, 'prompt', 'Edited by the host?');
    expect(subject.state.questions[1].prompt).toBe('Edited by the host?');
    subject.removeQuestion(0);
    expect(reported().slice(-2)).toEqual([['q1', subject.state.questions[0].id], [subject.state.questions[0].id]]);
    expect(subject.state.questions).toEqual([expect.objectContaining({ prompt: 'Edited by the host?' })]);
  });

  // The recorder waits for it before closing, and leaving the page meanwhile would bring the drafts back.
  it('reports a submit in flight, after its uploaded drafts leave, and asks before the page is left', async () => {
    const { subject, published, entered, onDraftQuestionsChange, onSubmittingChange } = reviewSetup();
    const operation = subject.createSurvey();
    await entered.promise;
    expect(onSubmittingChange.mock.calls).toEqual([[true]]);
    const leaving = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    subject.handleDraftBeforeUnload(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    // A link that would swap the page inside the app is told the same.
    expect(subject.holdsUnsavedDrafts()).toBe(true);
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }, { questionId: 'q2' }] });
    await operation;

    expect(onSubmittingChange.mock.calls).toEqual([[true], [false]]);
    const emptied = onDraftQuestionsChange.mock.calls.findIndex(([questions]) => questions.length === 0);
    expect(onDraftQuestionsChange.mock.invocationCallOrder[emptied]).toBeLessThan(
      onSubmittingChange.mock.invocationCallOrder[1],
    );
    const settled = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    subject.handleDraftBeforeUnload(settled);
    expect(settled.defaultPrevented).toBe(false);
    expect(subject.holdsUnsavedDrafts()).toBe(false);
  });

  it('adds a held batch after a failed submit', async () => {
    const { subject, entered, lateBatch } = reviewSetup();
    (contractScripts.addQuestions as jest.Mock).mockImplementation(async () => {
      entered.resolve();
      throw new Error('Worker unavailable');
    });
    const operation = subject.createSurvey();
    lateBatch();
    await operation;
    expect(subject.state.questionsAddedSuccessfully).toBe(false);
    expect(ids(subject)).toEqual(['q1', 'q2', 'q3']);
  });

  it('stops holding once the publication no longer applies here', async () => {
    const { subject, published, entered, lateBatch } = reviewSetup();
    const operation = subject.createSurvey();
    await entered.promise;
    subject.props = { ...subject.props, account: '0xbbb' };
    lateBatch();
    expect(ids(subject)).toEqual(['q1', 'q2', 'q3']);
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }] });
    await operation;
  });

  it('keeps the success view and drops the uploaded drafts after an edit made while publishing', async () => {
    const { subject, published, entered } = reviewSetup();
    const operation = subject.createSurvey();
    await entered.promise;
    subject.setState({ questions: [draft('q1'), { ...draft('q2'), prompt: 'Edited while uploading?' }] });
    published.resolve({ receipt: { status: 1 }, uploadedQuestions: [{ questionId: 'q1' }, { questionId: 'q2' }] });
    await operation;

    expect(subject.state.questionsAddedSuccessfully).toBe(true);
    expect(subject.state.questions).toEqual([]);
  });
});
