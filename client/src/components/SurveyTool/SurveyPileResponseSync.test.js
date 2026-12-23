import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderSurveyPileViewMode, renderSurveyQuestions, renderSurveySelector } from './surveyQuestionsTestHarness';
import { createPileViewRuntimeStrategy } from './SurveyPileViewMode';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as storageClient from '../../utilities/storage/storageClient';
import { surveyQuestionReadsPort } from '../../domains/surveys/surveyQuestionReadsPort.js';
import { cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';
import { hydrateWorkerCanonicalQuestionCache } from '../../utilities/survey/workerCanonicalCacheHydration';
import { loadWorkerCanonicalQuestions } from '../../domains/surveys/workerCanonicalMetadataHydrationPort';
import { loadWorkerResponses } from '../../utilities/survey/workerResponseHydration';
import { createSessionResponseHydrationController } from '../../utilities/survey/sessionResponseHydrationController';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { initializeMainSiteWorkerCanonicalCachesForGroup } from '../MainSite/mainSiteCapabilityHostRuntime';

jest.mock('./CreateQuestionsAndSurveys', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionListeningPanel', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionVoiceModeModal', () => ({ __esModule: true, default: () => null }));
const { cryptoUtils } = require('../../utilities/crypto/cryptography.js');
const SLUG = 'response-sync';
const OWNER = `0x${'33'.repeat(20)}`;
const OTHER_OWNER = `0x${'66'.repeat(20)}`;
const QID = `0x${'ab'.repeat(32)}`;
const OTHER_QID = `0x${'cd'.repeat(32)}`;
const SESSION_ID = `0x${'44'.repeat(16)}`;
const PUBLIC_ACCESS = { gate: 'none', encryption: 'none' };
const CONFIG = {
  slug: SLUG,
  sessionId: SESSION_ID,
  sessionIdHex: SESSION_ID,
  corsWorkerUrl: 'https://response-sync.example/',
  storageProfile: {
    backend: 'cloudflare',
    resources: { questions: 'active', surveys: 'active', responses: 'active' },
    payloadAccessControl: PUBLIC_ACCESS,
  },
  responseFieldEncryption: { mode: 'optional', version: 1 },
  sessionModeProfile: {
    ...cloneSessionModePreset('fast_cheap_cloudflare'),
    preset: 'custom',
    storage: { backend: 'cloudflare', payloadAccessControl: PUBLIC_ACCESS },
    encryption: { mode: 'none' },
    results: {
      visibility: 'public_full_if_storage_public',
      exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 },
    },
  },
};
const SAVED = {
  questionID: QID,
  type: 'freeform',
  answer: { value: 'Saved answer', encrypted: false },
  additional: { value: 'Saved comment', encrypted: false },
  importance: 7,
  conviction: 8,
};
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
const controllers = [];
afterEach(async () => {
  controllers.splice(0).forEach((controller) => controller.destroy());
  jest.restoreAllMocks();
  for (const namespace of ['questionsCache', 'surveysCache', 'userCache'])
    await cacheScripts.removeCache(namespace, SLUG);
  sessionStorage.clear();
  localStorage.clear();
});

// Storage transport only; both the response controller and own-answer loader are real.
const fixture = async ({
  capped = false,
  globalGate,
  ownGate,
  legacyOwn = false,
  failGlobal = () => false,
  failOwn = () => false,
} = {}) => {
  const rows = { questions: [], surveys: [], responses: [] };
  let sequence = 0;
  const add = (resource, payload, responder = OWNER, beyondCap = false) => {
    sequence += 1;
    const storageRef = { id: `response-sync-${sequence}`, backend: 'cloudflare', resource };
    rows[resource].push({
      storageRef,
      beyondCap,
      metadata: { responder, createdAt: new Date(Date.parse('2026-01-01') + sequence * 60000).toISOString() },
      payload: { ...payload, sessionSlug: SLUG, sessionId: SESSION_ID },
    });
    return storageRef;
  };
  [QID, OTHER_QID].forEach((id) => add('questions', { id, type: 'freeform', prompt: 'Example question' }));
  const listPage = jest.fn(async ({ resource, ownResponses, cursor }) => {
    if (ownResponses) {
      if (legacyOwn) throw new storageClient.LegacyOwnResponseListingError();
      if (ownGate) await ownGate.promise;
      if (failOwn()) throw new Error('Own answers unavailable');
    }
    const filtered = rows[resource].filter((row) =>
      ownResponses ? row.metadata.responder === ownResponses.account : !row.beyondCap,
    );
    if (resource === 'responses' && !ownResponses && capped) {
      const page = cursor ? Number(cursor) : 0;
      return { items: page === 0 ? filtered : [], cursor: String(page + 1), listComplete: false };
    }
    return { items: filtered, cursor: null, listComplete: true };
  });
  const readBlob = async ({ storageRef }) => ({
    json: async () => rows[storageRef.resource].find((row) => row.storageRef.id === storageRef.id).payload,
  });
  const deps = { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob };
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network access'));
  jest.spyOn(storageClient, 'listSessionStorageRefsPage').mockImplementation(listPage);
  jest.spyOn(storageClient, 'readSessionStorageBlob').mockImplementation(readBlob);
  jest.spyOn(contractScriptsModule, 'getSessionConfigBySlug').mockReturnValue(CONFIG);
  jest.spyOn(cryptoUtils, 'getProviderKind').mockReturnValue('browser');
  jest.spyOn(surveyQuestionReadsPort, 'getResponse').mockResolvedValue(null);
  jest.spyOn(surveyQuestionReadsPort, 'getSurveyResponse').mockResolvedValue(null);
  const submitResponses = jest
    .spyOn(contractScriptsModule.default, 'submitResponses')
    .mockImplementation(async (_provider, ids, responses) => {
      const questionResponseRefs = responses.map((response, index) => ({
        questionId: ids[index],
        storageRef: add('responses', response),
      }));
      return {
        workerCanonicalSubmission: true,
        questionResponseRefs,
        sessionSlug: SLUG,
        storageRefs: questionResponseRefs.map((row) => row.storageRef),
      };
    });
  await hydrateWorkerCanonicalQuestionCache({
    host: {
      getSessionCfg: () => CONFIG,
      getAccount: () => OWNER,
      workerCanonicalMetadataHydrationPort: { loadQuestions: (opts) => loadWorkerCanonicalQuestions(opts, deps) },
    },
    sessionSlug: SLUG,
    sessionConfig: CONFIG,
    persist: async (merge) => {
      await cacheScripts.updateCacheAtomic('questionsCache', SLUG, merge);
      return true;
    },
    createPersistenceError: (message) => new Error(message),
    onSuccess: () => {},
  });
  const state = { isResponsesCacheReady: false, questionResponsesNonce: 1 };
  let view, engine;
  const host = {
    setState: (updater, cb) => {
      const patch = typeof updater === 'function' ? updater(state) : updater;
      if (patch) Object.assign(state, patch);
      view?.rerenderSurveyQuestions({
        isResponsesCacheReady: state.isResponsesCacheReady,
        questionResponsesNonce: state.questionResponsesNonce,
        questionsCacheNonce: state.questionResponsesNonce,
      });
      cb?.();
    },
    isMounted: () => true,
    getActiveSessionSlug: () => SLUG,
    getSessionCfg: () => CONFIG,
    getAccount: () => OWNER,
    getProviderLike: () => null,
    scanScopeNoop: () => false,
    dgRead: (key, slug) => cacheScripts.peekCacheSync(key, slug),
    updateQuestionsCacheAtomic: async (slug, updater) => {
      await cacheScripts.updateCacheAtomic('questionsCache', slug, updater);
      return true;
    },
    updateUserCacheAtomic: async (slug, updater) => {
      await cacheScripts.updateCacheAtomic('userCache', slug, updater);
      return true;
    },
    setReadinessStateIfChanged: (patch, cb) => host.setState(patch, cb),
    checkAllCachesReady: () => {},
    queueLocalRevisionUpdate: () => {},
    loadWorkerResponses: jest.fn(async (opts) => {
      if (globalGate) await globalGate.promise;
      if (failGlobal()) throw new Error('Response sync unavailable');
      return loadWorkerResponses(opts, deps);
    }),
  };
  const controller = createSessionResponseHydrationController(host);
  controllers.push(controller);
  const sync = () => controller.fetchQuestionResponsesChunkedForGroup(SLUG);
  const mount = async (props = {}) => {
    const strategy = createPileViewRuntimeStrategy();
    const original = strategy.render;
    strategy.render = (current) => {
      engine = current;
      return original(current);
    };
    view = renderSurveyPileViewMode({
      minifiedMode: 'pile',
      isStandalone: true,
      surveyIndex: 0,
      account: OWNER,
      loginComplete: true,
      provider: { request: jest.fn() },
      network: { id: 11155420 },
      networkChainId: 11155420,
      cacheHasLoaded: true,
      isQuestionCacheReady: true,
      isResponsesCacheReady: state.isResponsesCacheReady,
      questionResponsesNonce: state.questionResponsesNonce,
      questionsCacheNonce: state.questionResponsesNonce,
      sessionSlug: SLUG,
      activeSessionSlug: SLUG,
      sessionSlugPinned: true,
      sessionConfig: CONFIG,
      onFilterChange: jest.fn(),
      runtimeStrategy: strategy,
      refreshQuestionResponses: (ids, opts) => controller.refreshQuestionResponses(ids, opts),
      toggleLoginModal: jest.fn(),
      ...props,
    });
    await waitFor(() => expect(engine?.state?.pileQuestions?.length).toBe(2));
    await settle();
    if (engine.state.pileQuestions[engine.state.activePileIndex].id !== QID) {
      await act(async () => engine.handleNext());
      await settle();
    }
  };
  const click = async () => {
    await act(async () => fireEvent.click(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)));
  };
  // The "View all" editor: the same Worker session rendered as the full question list.
  const mountEditor = async () => {
    renderSurveyQuestions({
      isStandalone: true,
      surveyIndex: 0,
      account: OWNER,
      loginComplete: true,
      provider: { request: jest.fn() },
      network: { id: 11155420 },
      networkChainId: 11155420,
      cacheHasLoaded: true,
      isQuestionCacheReady: true,
      isResponsesCacheReady: state.isResponsesCacheReady,
      questionResponsesNonce: state.questionResponsesNonce,
      questionsCacheNonce: state.questionResponsesNonce,
      sessionSlug: SLUG,
      activeSessionSlug: SLUG,
      sessionSlugPinned: true,
      sessionConfig: CONFIG,
      questionPool: [{ id: QID, type: 'freeform', prompt: 'Example question' }],
      refreshQuestionResponses: (ids, opts) => controller.refreshQuestionResponses(ids, opts),
      toggleLoginModal: jest.fn(),
    });
    await settle();
  };
  // The All-questions page, with the props its route passes: no cache error for a failed answer list.
  const mountList = async (props = {}) => {
    view = renderSurveySelector(
      {
        account: OWNER,
        loginComplete: true,
        provider: { request: jest.fn() },
        network: { id: 11155420 },
        networkChainId: 11155420,
        filterState: {},
        isQuestionCacheReady: true,
        isSurveyCacheReady: true,
        isResponsesCacheReady: state.isResponsesCacheReady,
        questionResponsesNonce: state.questionResponsesNonce,
        questionsCacheNonce: state.questionResponsesNonce,
        sessionSlug: SLUG,
        activeSessionSlug: SLUG,
        sessionSlugPinned: true,
        sessionConfig: CONFIG,
        refreshQuestionResponses: (ids, opts) => controller.refreshQuestionResponses(ids, opts),
        toggleLoginModal: jest.fn(),
        ...props,
      },
      { route: `/session/${SLUG}/questions` },
    );
    await settle();
  };
  return {
    add,
    state,
    host,
    sync,
    mount,
    mountEditor,
    mountList,
    click,
    submitResponses,
    listPage,
    engine: () => engine,
    view: () => view,
    unmount: () => {
      view?.unmount();
      view = null;
    },
  };
};

it('shows feedback while the first sync and own-answer read are pending, then preserves saved fields', async () => {
  const gate = deferred();
  const h = await fixture({ globalGate: gate, ownGate: gate });
  h.add('responses', SAVED);
  let run;
  await act(async () => {
    run = h.sync();
  });
  await h.mount();
  await act(async () => h.engine().handleAdditionalPile(QID, 'New comment'));
  await h.click();
  await h.click();
  expect(screen.getByText('Loading your saved answers…')).toBeInTheDocument();
  expect(h.submitResponses).not.toHaveBeenCalled();
  expect(h.listPage.mock.calls.filter(([args]) => args.ownResponses)).toHaveLength(1);
  await act(async () => {
    gate.resolve();
    await run;
  });
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
  expect(h.submitResponses.mock.calls[0][2][0]).toMatchObject({ ...SAVED, additional: { value: 'New comment' } });
});

it('submits on the first click when an empty initial response sync is complete', async () => {
  const h = await fixture();
  await act(async () => h.sync());
  await h.mount();
  await act(async () => h.engine().handleAnswerPile(QID, 'First answer'));
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
});

it('opens login while signed out and submits after sign-in', async () => {
  const h = await fixture();
  await act(async () => h.sync());
  const toggleLoginModal = jest.fn();
  await h.mount({ account: '', loginComplete: false, toggleLoginModal });
  await act(async () => h.engine().handleAnswerPile(QID, 'First answer'));
  await h.click();
  expect(toggleLoginModal).toHaveBeenCalled();
  expect(h.submitResponses).not.toHaveBeenCalled();
  await act(async () => h.view().rerenderSurveyQuestions({ account: OWNER, loginComplete: true }));
  await settle();
  await act(async () => h.engine().handleAnswerPile(QID, 'First answer'));
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
});

it('loads an owner answer beyond a capped public listing before submitting its new comment', async () => {
  const h = await fixture({ capped: true });
  h.add('responses', { ...SAVED, questionID: OTHER_QID }, OTHER_OWNER);
  h.add('responses', SAVED, OWNER, true);
  await act(async () => h.sync());
  expect(h.state.isResponsesCacheReady).toBe(false);
  await h.mount();
  // The saved-answers pass lists the owner's own answers, so the one the capped listing missed loads at mount.
  expect(h.engine().state.surveysResponseState[0].answers[QID].value).toBe(SAVED.answer.value);
  await act(async () => h.engine().handleAdditionalPile(QID, 'New comment'));
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
  expect(h.submitResponses.mock.calls[0][2][0]).toMatchObject({ ...SAVED, additional: { value: 'New comment' } });
  expect(h.listPage.mock.calls.some(([args]) => args.ownResponses?.account === OWNER)).toBe(true);
});

it('keeps a failed initial load blocked with a retry message, then retries the own read on the next click', async () => {
  let failOwn = true;
  const h = await fixture({ failGlobal: () => true, failOwn: () => failOwn });
  h.add('responses', SAVED);
  await act(async () => {
    await expect(h.sync()).rejects.toThrow('Response sync unavailable');
  });
  await h.mount();
  await act(async () => h.engine().handleAdditionalPile(QID, 'New comment'));
  await h.click();
  await waitFor(() =>
    expect(screen.getByText(/could not load your saved answers.*try submit again/i)).toBeInTheDocument(),
  );
  expect(h.state.isResponsesCacheReady).toBe(false);
  expect(h.submitResponses).not.toHaveBeenCalled();
  failOwn = false;
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
  expect(h.submitResponses.mock.calls[0][2][0]).toMatchObject({ ...SAVED, additional: { value: 'New comment' } });
});

it('keeps a legacy Worker with an incomplete public listing blocked instead of overwriting omitted answers', async () => {
  const h = await fixture({ capped: true, legacyOwn: true });
  h.add('responses', SAVED, OWNER, true);
  await act(async () => h.sync());
  await h.mount();
  await act(async () => h.engine().handleAdditionalPile(QID, 'New comment'));
  await h.click();
  await waitFor(() =>
    expect(screen.getByText(/saved answers are still loading.*try submit again/i)).toBeInTheDocument(),
  );
  expect(h.submitResponses).not.toHaveBeenCalled();
  expect(h.state.isResponsesCacheReady).toBe(false);
});

it('restores completed readiness after the mount-time refresh fails once', async () => {
  let calls = 0;
  const h = await fixture({ failGlobal: () => [2, 3].includes(++calls) });
  await act(async () => h.sync());
  await h.mount();
  // The mount-time refresh fails both its own-answer read and its full listing fallback.
  await waitFor(() => expect(h.host.loadWorkerResponses).toHaveBeenCalledTimes(3));
  expect(h.host.loadWorkerResponses.mock.calls.map(([opts]) => !!opts.ownResponses)).toEqual([false, true, false]);
  expect(h.state.isResponsesCacheReady).toBe(true);
  await act(async () => h.engine().handleAnswerPile(QID, 'First answer'));
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
});

it.each(['account', 'worker'])('discards a pending own-answer read after the %s changes', async (target) => {
  const ownGate = deferred();
  const h = await fixture({ failGlobal: () => true, ownGate });
  h.add('responses', SAVED);
  await h.mount();
  await act(async () => h.engine().handleAdditionalPile(QID, 'New comment'));
  await h.click();
  await waitFor(() => expect(h.listPage.mock.calls.some(([args]) => args.ownResponses)).toBe(true));
  await act(async () =>
    h
      .view()
      .rerenderSurveyQuestions(
        target === 'account'
          ? { account: OTHER_OWNER }
          : { sessionConfig: { ...CONFIG, corsWorkerUrl: 'https://other-response-sync.example/' } },
      ),
  );
  await act(async () => ownGate.resolve());
  await settle();
  expect(h.submitResponses).not.toHaveBeenCalled();
});

// The session shell runs the Worker load through MainSite; a failed listing must not
// mark saved answers ready, so the next upload still reads the responder's own rows.
const initializeSessionThroughMainSite = (h) =>
  act(async () => {
    await initializeMainSiteWorkerCanonicalCachesForGroup(
      {
        getCacheSessionCfg: () => CONFIG,
        startCacheReinitRun: () => 1,
        isCacheReinitRunActive: () => true,
        setReadinessStateIfChanged: (patch, callback) => h.host.setState(patch, callback),
        checkAllCachesReady: () => {},
        initializeQuestionCacheForGroup: async () => {},
        initializeSbtCacheForGroup: async () => {},
        initializeSurveyCacheForGroup: async () => {},
        startSbtEventListenerForGroup: () => {},
        fetchQuestionResponsesChunkedForGroup: () => h.sync(),
      },
      SLUG,
      { resetReadiness: true },
      () => {},
    );
  });

it('reads own answers before uploading after the MainSite Worker load fails', async () => {
  const h = await fixture({ failGlobal: () => true });
  h.add('responses', SAVED);
  await initializeSessionThroughMainSite(h);
  expect(h.state.isResponsesCacheReady).toBe(false);
  await h.mount({ cacheInitializationError: true });
  await act(async () => h.engine().handleAdditionalPile(QID, 'New comment'));
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
  expect(h.listPage.mock.calls.some(([args]) => args.ownResponses?.account === OWNER)).toBe(true);
  expect(h.submitResponses.mock.calls[0][2][0]).toMatchObject({ ...SAVED, additional: { value: 'New comment' } });
});

// A cut or refused answer list fails only the answers: the route passes no cache error, so the form must learn of
// the failure from the load itself, not wait on answers that will never come.
it('says saved answers did not load when only the answer list failed, and retries it', async () => {
  let failGlobal = true;
  const h = await fixture({ failGlobal: () => failGlobal });
  h.add('responses', SAVED);
  await initializeSessionThroughMainSite(h);
  expect(h.state.isResponsesCacheReady).toBe(false);
  await h.mount({ cacheInitializationError: false });
  expect(screen.getByText(/your saved answers did not load/i)).toBeInTheDocument();

  failGlobal = false;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
  await waitFor(() => expect(h.state.isResponsesCacheReady).toBe(true));
  await settle();
  expect(screen.queryByText(/your saved answers did not load/i)).not.toBeInTheDocument();
  expect(h.engine().state.surveysResponseState[0].additionalComments[QID].value).toBe('Saved comment');
});

// The page's notice steps aside for a failed answer list, so the All-questions list must say so itself.
it('says saved answers did not load on the All-questions list, and retries them there', async () => {
  let failGlobal = true;
  const h = await fixture({ failGlobal: () => failGlobal });
  h.add('responses', SAVED);
  await initializeSessionThroughMainSite(h);
  expect(h.state.isResponsesCacheReady).toBe(false);
  await h.mountList();
  expect(screen.getByText(/your saved answers did not load/i)).toBeInTheDocument();

  failGlobal = false;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
  await waitFor(() => expect(h.state.isResponsesCacheReady).toBe(true));
  await settle();
  expect(screen.queryByText(/your saved answers did not load/i)).not.toBeInTheDocument();
});

// The Report open on the same page says so with its own Retry, so the page shows one.
it.each([
  ['form', (h) => h.mount({ cacheInitializationError: false, answersRetryInResults: true })],
  ['All-questions list', (h) => h.mountList({ answersRetryInResults: true })],
])('leaves a failed answer list to the Report beside the %s', async (_where, mount) => {
  const h = await fixture({ failGlobal: () => true });
  h.add('responses', SAVED);
  await initializeSessionThroughMainSite(h);
  expect(h.state.isResponsesCacheReady).toBe(false);
  await mount(h);
  expect(screen.queryByText(/your saved answers did not load/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
});

it('tells the responder saved answers did not load and retries the load', async () => {
  let failGlobal = true;
  const h = await fixture({ failGlobal: () => failGlobal });
  h.add('responses', SAVED);
  await initializeSessionThroughMainSite(h);
  await h.mount({ cacheInitializationError: true });
  expect(screen.getByText(/your saved answers did not load/i)).toBeInTheDocument();

  failGlobal = false;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })));
  await waitFor(() => expect(h.state.isResponsesCacheReady).toBe(true));
  await settle();
  expect(screen.queryByText(/your saved answers did not load/i)).not.toBeInTheDocument();
  expect(h.engine().state.surveysResponseState[0].additionalComments[QID].value).toBe('Saved comment');
});

it('keeps a saved comment and ratings when All questions opens before saved answers load', async () => {
  const h = await fixture();
  await h.mountList();
  const answer = () =>
    screen.getAllByTestId(E2E_TESTIDS.SURVEY_ANSWER_INPUT).find((input) => input.dataset.ceQuestionId === QID);
  await waitFor(() => expect(answer()).toHaveValue(''));

  // The listing completes after the editor first read the empty cache.
  h.add('responses', SAVED);
  await act(async () => h.sync());
  expect(h.state.isResponsesCacheReady).toBe(true);
  fireEvent.change(answer(), { target: { value: 'Edited answer' } });
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
  expect(h.submitResponses.mock.calls[0][2]).toMatchObject([{ ...SAVED, answer: { value: 'Edited answer' } }]);
});

it.each([
  ['a capped listing', { capped: true }],
  ['a failed listing', { failGlobal: () => true }],
])('reads own answers before the View all editor uploads over %s', async (_label, options) => {
  const h = await fixture(options);
  h.add('responses', SAVED, OWNER, !!options.capped);
  await act(async () => {
    await h.sync().catch(() => {});
  });
  expect(h.state.isResponsesCacheReady).toBe(false);
  await h.mountEditor();
  if (!screen.queryByTestId(E2E_TESTIDS.SURVEY_ADDITIONAL_INPUT)) {
    fireEvent.click(await screen.findByTestId(E2E_TESTIDS.SURVEY_ADDITIONAL_TOGGLE));
  }
  fireEvent.change(await screen.findByTestId(E2E_TESTIDS.SURVEY_ADDITIONAL_INPUT), {
    target: { value: 'New comment' },
  });
  await settle();
  await h.click();
  await waitFor(() => expect(h.submitResponses).toHaveBeenCalledTimes(1));
  expect(h.listPage.mock.calls.some(([args]) => args.ownResponses?.account === OWNER)).toBe(true);
  expect(h.submitResponses.mock.calls[0][2][0]).toMatchObject({ ...SAVED, additional: { value: 'New comment' } });
});

it('keeps a comment typed before saved answers loaded when a reload loads them', async () => {
  let failGlobal = true;
  const h = await fixture({ failGlobal: () => failGlobal });
  h.add('responses', SAVED);
  // First visit: the response listing fails, so this browser does not know the saved answers.
  await initializeSessionThroughMainSite(h);
  await h.mount({ cacheInitializationError: true });
  await act(async () => h.engine().handleAdditionalPile(QID, 'Typed before saved answers loaded'));
  await settle();
  h.unmount();

  // Reload: the listing works and the saved answers load before drafts are restored.
  failGlobal = false;
  await act(async () => h.sync());
  expect(h.state.isResponsesCacheReady).toBe(true);
  await h.mount();
  await settle();

  const slice = h.engine().state.surveysResponseState[0];
  expect(slice.answers[QID].value).toBe('Saved answer');
  expect(slice.additionalComments[QID].value).toBe('Typed before saved answers loaded');
  expect(h.engine().getPendingEditStats().total).toBe(1);
});
