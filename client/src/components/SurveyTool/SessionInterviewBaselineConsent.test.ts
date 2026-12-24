import { presentFixture, cacheFixtureArray } from './surveyTool.testUtils';
import type { InterviewPrefillPacket } from './sessionInterview';
import { readCacheFixture } from './surveyTool.testUtils';
import { cryptoFixture } from './surveyQuestions.testUtils';
import type { SurveyQuestionsRuntimeEngine } from './surveyQuestionsTypes';
// Saved consent displayed by the real pile interview and submitted through its callbacks.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import * as savedAnswersLoader from './sessionInterviewSavedAnswers';
import * as sessionCapabilities from '../../utilities/session/sessionCapabilityProjection';
import * as workerHydration from '../../utilities/survey/workerResponseHydration';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { createPileViewRuntimeStrategy, recordInterviewProvenance } from './SurveyPileViewMode';
import { renderSurveyPileViewMode } from './surveyQuestionsTestHarness';

jest.mock('./CreateQuestionsAndSurveys', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionListeningPanel', () => ({
  __esModule: true,
  default: () => null,
  SessionListeningWaveform: () => null,
  formatSessionRecordingElapsed: (seconds: unknown) => `0:${seconds}`,
}));
jest.mock('./SessionInterviewRecommendedGroups', () => ({ __esModule: true, default: () => null }));
jest.mock('./useSessionInterviewGroupRecommendations', () => ({
  useSessionInterviewGroupRecommendations: jest.fn(() => ({ availability: 'idle', recommendations: [] })),
}));
jest.mock('./useInterviewReadiness', () => ({
  useInterviewReadiness: jest.fn(() => ({ state: 'ready', detail: 'Voice setup ready.', retry: jest.fn() })),
}));
jest.mock('./useInterviewOpening', () => ({
  useInterviewOpening: () => ({ opening: '', notice: '', loading: false }),
}));
jest.mock('./sessionInterview', () => {
  const actual = jest.requireActual<typeof import('./sessionInterview')>('./sessionInterview');
  return {
    ...actual,
    hashInterviewQuestions: jest.fn(async () => 'a'.repeat(64)),
    mapInterviewEvidenceToResponses: jest.fn(),
  };
});
jest.mock('../../utilities/worker/corsProxy.js', () => ({
  ...jest.requireActual<typeof import('../../utilities/worker/corsProxy.js')>('../../utilities/worker/corsProxy.js'),
  getCorsProxyUrlOrThrow: jest.fn(async () => 'https://worker.example'),
}));
jest.mock('../../utilities/audio/realtimeInterviewClient', () => ({ startSessionRealtimeInterview: jest.fn() }));

const A = '0x00000000000000000000000000000000000000a1';
const SESSION_CONFIG = {
  slug: 'edge',
  networkChainId: 84532,
  __registry: { registryChainId: 84532, sessionIdHex: '0x00112233445566778899aabbccddeeff' },
};
const SAVED_SOURCE: NonNullable<Parameters<typeof recordInterviewProvenance>[2]> = {
  platform: 'claude',
  modelId: 'saved-model',
  verification: 'self_reported',
};
const field = (value: unknown) => ({
  value,
  encrypted: false,
  encryptionAudience: 'self',
  audienceMode: 'explicit',
  hash: '',
  encryptedPortion: '',
});
const savedNamedAi = {
  questionID: 'q1',
  type: 'binary',
  prompt: 'Q1',
  answer: field('Agree'),
  additional: field(''),
  importance: null,
  conviction: null,
  responderName: 'Participant A',
  interviewProvenance: {
    version: 1,
    source: SAVED_SOURCE,
    promptVersion: 'ce-interview-brief-v4',
    questionSetHash: 'b'.repeat(64),
    appliedAt: 1,
  },
};
const packet = (
  responderContext: InterviewPrefillPacket['responderContext'],
  answer = 'Agree',
): InterviewPrefillPacket => ({
  version: 1,
  sessionSlug: 'edge',
  questionSetHash: 'a'.repeat(64),
  promptVersion: 'ce-interview-brief-v5',
  source: { platform: 'claude', modelId: 'new-model', verification: 'self_reported' },
  responderContext,
  responses: [{ questionId: 'q1', answer, confidence: 0.8 }],
});

// The interview leaves out drafts for answered questions, so a draft shows saved consent only
// when its saved answer loads after the person edited the draft. Until
// editDraftBeforeSavedAnswerLoads(), neither the response cache nor the own-answer read returns it.
let savedLoaded = false;
let releaseOwnRead = () => {};
let ownRead = Promise.resolve();
const holdSavedAnswers = () => {
  savedLoaded = false;
  ownRead = new Promise((resolve) => {
    releaseOwnRead = resolve;
  });
};
const mockCaches = () => {
  holdSavedAnswers();
  jest
    .spyOn(contractScriptsModule, 'getSessionConfigBySlug')
    .mockImplementation((slug) => (slug === 'edge' ? SESSION_CONFIG : null));
  const cache = () => ({
    84532: {
      questions: { q1: { id: 'q1', type: 'binary', prompt: 'Q1' } },
      questionResponses: savedLoaded ? { q1: { [A]: JSON.stringify(savedNamedAi) } } : {},
      questionResponsesMeta: savedLoaded ? { q1: { [A]: { ts: 1000, storageRefId: 'ref-a' } } } : {},
      pendingQuestionMetadata: {},
    },
  });
  jest.spyOn(cacheScripts, 'readCache').mockImplementation(async (ns) => (ns === 'questionsCache' ? cache() : {}));
  jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((ns) => (ns === 'questionsCache' ? cache() : null));
};
const {
  cryptoUtils: actualCryptoUtils,
}: typeof import('../../utilities/crypto/cryptography.js') = require('../../utilities/crypto/cryptography.js');
const cryptoUtils = cryptoFixture(actualCryptoUtils);
const mockSubmit = () => {
  jest.spyOn(cryptoUtils, 'getProviderKind').mockReturnValue('browser');
  jest.spyOn(cryptoUtils, 'hashIdentifier').mockImplementation((value) => `hashed:${String(value)}`);
  return jest
    .spyOn(contractScriptsModule.default, 'submitResponses')
    .mockImplementation(async () => ({ hash: '0xabc', wait: async () => ({ status: 1, blockNumber: 42 }) }));
};
const settle = (ms = 600) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

afterEach(() => {
  jest.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

const mountPileEngine = async () => {
  let engine: SurveyQuestionsRuntimeEngine | null = null;
  const strategy = createPileViewRuntimeStrategy();
  const renderPile = strategy.render;
  strategy.render = (current) => {
    engine = current;
    return presentFixture(renderPile)(current);
  };
  const view = renderSurveyPileViewMode({
    minifiedMode: 'pile',
    isStandalone: true,
    network: { id: 84532 },
    networkChainId: 84532,
    account: A,
    loginComplete: true,
    provider: { request: jest.fn() },
    cacheHasLoaded: true,
    isQuestionCacheReady: true,
    isResponsesCacheReady: true,
    questionResponsesNonce: 2,
    questionsCacheNonce: 2,
    onFilterChange: jest.fn(),
    runtimeStrategy: strategy,
    sessionConfig: SESSION_CONFIG,
    sessionSlug: 'edge',
    activeSessionSlug: 'edge',
  });
  await waitFor(() => expect(engine?.state?.pileQuestions?.length).toBe(1), { timeout: 8000 });
  await settle();
  return Object.assign(() => engine, { view });
};

type EngineGetter = Awaited<ReturnType<typeof mountPileEngine>>;
const renderModal = async (getEngine: EngineGetter, prefillPacket: InterviewPrefillPacket) => {
  await act(async () =>
    presentFixture(getEngine()).setState({
      showVoiceModeModal: true,
      sessionVoiceMode: 'interview',
      interviewPrefillPacket: prefillPacket,
    }),
  );
};

const consentControls = () => {
  fireEvent.click(screen.getByText('AI submission info'));
  const ai = screen.queryByLabelText<HTMLInputElement>(/Include platform\/model provenance/i);
  return {
    nameShown: screen.queryByText(/as the responder name/) !== null,
    aiShown: !!ai,
    aiChecked: ai ? ai.checked : null,
  };
};
// The person changes the q1 draft before its saved answer loads, so the draft stays in review.
const editDraftBeforeSavedAnswerLoads = async (getEngine: EngineGetter, answer: string) => {
  await screen.findByTestId(E2E_TESTIDS.SESSION_INTERVIEW_REVIEW);
  await settle();
  const card = screen
    .getAllByTestId(E2E_TESTIDS.SESSION_INTERVIEW_DRAFT)
    .find((element) => element.dataset.ceQuestionId === 'q1');
  fireEvent.click(within(presentFixture(card)).getByRole('radio', { name: answer }));
  savedLoaded = true;
  releaseOwnRead();
  // Without an own-answer listing, the pile finds the saved answer when its response cache refreshes.
  await act(async () => getEngine.view.rerenderSurveyQuestions({ questionResponsesNonce: 3 }));
  await settle();
};
const submitAndCapture = async (submitResponses: ReturnType<typeof mockSubmit>) => {
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
  await waitFor(() => expect(submitResponses).toHaveBeenCalled(), { timeout: 8000 });
  await settle();
  return cacheFixtureArray(submitResponses.mock.calls[0][2])[0];
};

// An interview writes no name into answers, so one an earlier answer carried is withdrawn when it is replaced,
// whatever name the imported context gives.
it.each([
  [true, {}],
  [false, {}],
  [true, { name: 'Fixture Responder' }],
  [false, { name: 'Fixture Responder' }],
])(
  'withdraws the saved answer name (own listing: %s, context: %j)',
  async (available, context) => {
    mockCaches();
    mockOwnAnswerListing(available);
    const submitResponses = mockSubmit();
    const getEngine = await mountPileEngine();
    await renderModal(getEngine, packet(context));
    await editDraftBeforeSavedAnswerLoads(getEngine, 'Disagree');
    // The edited draft stays chosen and says which saved answer it changes.
    expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();
    const controls = consentControls();
    const uploaded = await submitAndCapture(submitResponses);
    expect(controls.nameShown).toBe(false);
    expect(readCacheFixture(uploaded, ['answer', 'value'])).toBe('Disagree');
    expect(uploaded).not.toHaveProperty('responderName');
    expect(readCacheFixture(uploaded, ['interviewProvenance'])).toMatchObject({
      source: { modelId: 'new-model' },
      promptVersion: 'ce-interview-brief-v5',
      questionSetHash: 'a'.repeat(64),
    });
  },
  40000,
);

// The upload's request ID covers the whole record, so a changed one is stored again when only its reply was lost.
it('sends the same record again when a failed submit is retried', async () => {
  mockCaches();
  mockOwnAnswerListing(false);
  const submitResponses = mockSubmit();
  const getEngine = await mountPileEngine();
  await renderModal(getEngine, packet({}));
  await screen.findByTestId(E2E_TESTIDS.SESSION_INTERVIEW_REVIEW);
  submitResponses.mockRejectedValueOnce(new Error('The reply was lost.'));
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
  await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(1));
  await settle();
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
  await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(2));
  const [first, second] = submitResponses.mock.calls.map((call) => cacheFixtureArray(call[2])[0]);
  expect(readCacheFixture(first, ['interviewProvenance', 'appliedAt'])).toEqual(expect.any(Number));
  expect(second).toEqual(first);
}, 20000);

it('reads the latest committed answer before restoring the original choice after a lost reply', async () => {
  mockCaches();
  jest.spyOn(sessionCapabilities, 'isWorkerCanonicalSessionConfig').mockReturnValue(true);
  let answer = 'Agree';
  const payload = {
    ...savedNamedAi,
    responderName: '',
    interviewProvenance: {
      ...savedNamedAi.interviewProvenance,
      source: packet({}).source,
      questionSetHash: packet({}).questionSetHash,
      promptVersion: packet({}).promptVersion,
    },
  };
  const load = jest.spyOn(workerHydration, 'loadWorkerResponses').mockImplementation(async () => {
    await ownRead;
    return [
      {
        questionId: 'q1',
        responder: A,
        timestamp: answer === 'Agree' ? 1000 : 2000,
        storageRefId: 'stored-' + answer,
        response: { ...payload, answer: field(answer) },
      },
    ];
  });
  const send = mockSubmit();
  const getEngine = await mountPileEngine();
  await renderModal(getEngine, packet({}));
  await editDraftBeforeSavedAnswerLoads(getEngine, 'Disagree');
  send.mockImplementationOnce(async () => {
    answer = 'Disagree';
    throw new Error('The reply was lost.');
  });
  await submitAndCapture(send);
  expect(answer).toBe('Disagree');
  const reads = load.mock.calls.length;
  fireEvent.click(
    within(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_DRAFT)).getByRole('radio', { name: 'Agree' }),
  );
  // A failed confirmation cannot discard the selected answer or report it as saved.
  load.mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Could not load your saved answers. Try Submit again to retry.')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
  await settle();
  expect(load.mock.calls.length).toBeGreaterThan(reads);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(readCacheFixture(send, ['mock', 'calls', 1, 2, 0, 'answer', 'value'])).toBe('Agree');
}, 20000);

const mockOwnAnswerListing = (available: boolean) => {
  if (!available) {
    jest.spyOn(savedAnswersLoader, 'loadSessionInterviewSavedAnswers').mockResolvedValue(null);
    return;
  }
  jest.spyOn(sessionCapabilities, 'isWorkerCanonicalSessionConfig').mockReturnValue(true);
  jest.spyOn(workerHydration, 'loadWorkerResponses').mockImplementation(async () => {
    await ownRead;
    return [{ questionId: 'q1', responder: A, timestamp: 1000, storageRefId: 'ref-a', response: savedNamedAi }];
  });
};
// Opens review on a q1 draft the person changed to `answer` before q1's saved answer loaded.
const openReplacementDraft = async (getEngine: EngineGetter, answer: string) => {
  await renderModal(getEngine, packet({}));
  await editDraftBeforeSavedAnswerLoads(getEngine, answer);
  consentControls();
};

it.each([
  [false, 'name', false],
  [true, 'name', false],
  [false, 'AI attribution', false],
  [true, 'AI attribution', false],
  [false, 'name', true],
  [true, 'AI attribution', true],
])(
  'keeps a pending withdrawal with own listing %s for %s after a rejected apply (reload: %s)',
  async (listingAvailable, choice, reload) => {
    mockCaches();
    mockOwnAnswerListing(listingAvailable);
    const submitResponses = mockSubmit();
    let getEngine = await mountPileEngine();
    await openReplacementDraft(getEngine, 'Disagree');
    // The name goes without a choice; AI attribution only when it is unticked.
    if (choice === 'AI attribution') {
      const checkbox = screen.getByLabelText(/Include platform\/model provenance/i);
      expect(checkbox).toBeChecked();
      fireEvent.click(checkbox);
    }
    submitResponses.mockRejectedValueOnce(new Error('User rejected the request.'));
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
    await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(1));
    await settle();
    if (!reload) {
      // Reopened on the same page, the interview leaves out the draft for the answered question,
      // so the withdrawal goes up with the next pile Submit, alongside the saved answer.
      await act(async () => presentFixture(getEngine()).closeSessionVoiceModeModal());
      await settle(300);
      await renderModal(getEngine, packet({}, 'Unsure'));
      expect(await screen.findByTestId(E2E_TESTIDS.SESSION_INTERVIEW_MAPPING_NOTICE)).toHaveTextContent(
        'You’ve already answered the question this draft covers.',
      );
      expect(screen.queryByTestId(E2E_TESTIDS.SESSION_INTERVIEW_REVIEW)).not.toBeInTheDocument();
      await act(async () => presentFixture(getEngine()).closeSessionVoiceModeModal());
      await settle(300);
      await act(async () => {
        await presentFixture(getEngine()).handlePileSubmitClick();
      });
      await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(2));
      await settle();
      // The undone draft takes its own attribution with it; the saved answer keeps the saved one.
      const row = readCacheFixture(submitResponses, ['mock', 'calls', 1, 2, 0]);
      expect(readCacheFixture(row, ['answer', 'value'])).toBe('Agree');
      expect(row).not.toHaveProperty('responderName');
      if (choice === 'name') {
        expect(readCacheFixture(row, ['interviewProvenance'])).toMatchObject({ source: { modelId: 'saved-model' } });
      } else {
        expect(row).not.toHaveProperty('interviewProvenance');
      }
      return;
    }
    // After a reload, the saved answer again loads after the person edits the draft.
    holdSavedAnswers();
    getEngine.view.unmount();
    getEngine = await mountPileEngine();
    await openReplacementDraft(getEngine, 'Unsure');
    if (choice !== 'name') {
      expect(screen.getByLabelText(/Include platform\/model provenance/i)).not.toBeChecked();
    }
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
    await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(2));
    await settle();
    const uploaded = readCacheFixture(submitResponses, ['mock', 'calls', 1, 2, 0]);
    expect(readCacheFixture(uploaded, ['answer', 'value'])).toBe('Unsure');
    expect(uploaded).not.toHaveProperty('responderName');
    if (choice === 'name') {
      expect(readCacheFixture(uploaded, ['interviewProvenance'])).toMatchObject({
        source: { modelId: 'new-model' },
        promptVersion: 'ce-interview-brief-v5',
        questionSetHash: 'a'.repeat(64),
      });
    } else {
      expect(uploaded).not.toHaveProperty('interviewProvenance');
    }
  },
  40000,
);

it.each(['name', 'AI attribution'])(
  'keeps a %s withdrawal when Submit is retried after a rejection',
  async (choice) => {
    mockCaches();
    mockOwnAnswerListing(true);
    const submitResponses = mockSubmit();
    const getEngine = await mountPileEngine();
    await openReplacementDraft(getEngine, 'Disagree');
    if (choice === 'AI attribution') fireEvent.click(screen.getByLabelText(/Include platform\/model provenance/i));
    submitResponses.mockRejectedValueOnce(new Error('User rejected the request.'));
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
    await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(1));
    await settle();
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY));
    await waitFor(() => expect(submitResponses).toHaveBeenCalledTimes(2));
    await settle();
    const uploaded = readCacheFixture(submitResponses, ['mock', 'calls', 1, 2, 0]);
    expect(readCacheFixture(uploaded, ['answer', 'value'])).toBe('Disagree');
    expect(uploaded).not.toHaveProperty('responderName');
    if (choice === 'name') {
      expect(readCacheFixture(uploaded, ['interviewProvenance'])).toMatchObject({ source: { modelId: 'new-model' } });
    } else {
      expect(uploaded).not.toHaveProperty('interviewProvenance');
    }
  },
  40000,
);

it.each([false, true])(
  'uses a directly recorded pending withdrawal with own listing %s',
  async (available) => {
    mockCaches();
    mockOwnAnswerListing(available);
    const submitResponses = mockSubmit();
    const getEngine = await mountPileEngine();
    let recorded: ReturnType<typeof recordInterviewProvenance> | undefined;
    await act(async () => {
      recorded = recordInterviewProvenance(
        presentFixture(getEngine()),
        [{ questionId: 'q1', answer: 'Agree' }],
        SAVED_SOURCE,
        packet({}),
        false,
        false,
        '',
        [],
        { includeAiProvenance: false, includeResponderName: false },
      );
    });
    await act(async () => recorded);
    await openReplacementDraft(getEngine, 'Disagree');
    expect(screen.getByLabelText(/Include platform\/model provenance/i)).not.toBeChecked();
    const uploaded = await submitAndCapture(submitResponses);
    expect(uploaded).not.toHaveProperty('responderName');
    expect(uploaded).not.toHaveProperty('interviewProvenance');
  },
  40000,
);
