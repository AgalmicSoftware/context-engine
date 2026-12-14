import { cacheFixtureArray, cacheFixtureObject, presentFixture, readCacheFixture } from './surveyTool.testUtils';
import { optionalArrayFixture } from './surveyPile.testUtils';
import { cryptoFixture } from './surveyQuestions.testUtils';
import type { SurveyQuestionsRuntimeEngine } from './surveyQuestionsTypes';
// Interview drafts and the pile share one response slice. These tests drive the real
// pile and interview modal to check that drafts only reach the pile for an upload.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { surveyQuestionReadsPort } from '../../domains/surveys/surveyQuestionReadsPort';
import * as sessionCapabilities from '../../utilities/session/sessionCapabilityProjection';
import * as workerHydration from '../../utilities/survey/workerResponseHydration';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import { startSessionRealtimeInterview as actualStartSessionRealtimeInterview } from '../../utilities/audio/realtimeInterviewClient';
import { realtimeInterviewFixture } from './surveyPile.testUtils';
const startSessionRealtimeInterview = realtimeInterviewFixture(actualStartSessionRealtimeInterview);
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { mapInterviewEvidenceToResponses } from './sessionInterview';
import * as savedAnswersLoader from './sessionInterviewSavedAnswers';
import { createPileViewRuntimeStrategy, receiveTranscriptClaim } from './SurveyPileViewMode';
import { renderSurveyPileViewMode } from './surveyQuestionsTestHarness';
import { TRANSCRIPT_SHARING_OFFERED } from './sessionInterviewResearch';

// Each scenario drives the real pile and modal with real timers, close to Jest's 5s default.
jest.setTimeout(20_000);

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
  networkChainId: 11155420,
  corsWorkerUrl: 'https://worker.example',
  __registry: { registryChainId: 11155420, sessionIdHex: '0x00112233445566778899aabbccddeeff' },
};
let sessionConfig: Record<string, unknown> = SESSION_CONFIG;
const WORKER_STORED = {
  storageProfile: {
    backend: 'cloudflare',
    resources: { responses: 'active' },
    payloadAccessControl: { gate: 'none', encryption: 'none' },
  },
};
const packet = (responses: Awaited<ReturnType<typeof mapInterviewEvidenceToResponses>>) => ({
  version: 1,
  sessionSlug: 'edge',
  questionSetHash: 'a'.repeat(64),
  promptVersion: 'ce-interview-brief-v5',
  source: { platform: 'claude', modelId: 'new-model', verification: 'self_reported' },
  responderContext: {},
  responses,
});
const field = (value: unknown) => ({
  value,
  encrypted: false,
  encryptionAudience: 'self',
  audienceMode: 'explicit',
  hash: '',
  encryptedPortion: '',
});
const savedNamedQ1 = {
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
    source: { platform: 'claude', modelId: 'saved-model', verification: 'self_reported' },
    promptVersion: 'ce-interview-brief-v4',
    questionSetHash: 'b'.repeat(64),
    appliedAt: 1,
  },
};
const DEFAULT_QUESTION_IDS = ['q1', 'q3'];
let questionIds = DEFAULT_QUESTION_IDS;
// The interview leaves out drafts for answered questions, so a draft for a saved answer is
// reviewed only when the person edits it before that answer loads. With `late`, neither the
// response cache nor the own-answer read returns the saved rows until answerBeforeSavedAnswersLoad().
let savedLoaded = true;
let releaseOwnRead = () => {};
let ownRead = Promise.resolve();
const mockSession = (saved: (Record<string, unknown> & { questionID: string })[] = [], { late = false } = {}) => {
  savedLoaded = !late;
  ownRead = late
    ? new Promise((resolve) => {
        releaseOwnRead = resolve;
      })
    : Promise.resolve();
  jest
    .spyOn(contractScriptsModule, 'getSessionConfigBySlug')
    .mockImplementation((slug) => (slug === 'edge' ? sessionConfig : null));
  const known = () => (savedLoaded ? saved : []);
  const cache = () => ({
    11155420: {
      questions: Object.fromEntries(questionIds.map((id) => [id, { id, type: 'binary', prompt: id.toUpperCase() }])),
      questionResponses: Object.fromEntries(known().map((row) => [row.questionID, { [A]: JSON.stringify(row) }])),
      questionResponsesMeta: Object.fromEntries(
        known().map((row) => [row.questionID, { [A]: { ts: 1000, storageRefId: `ref-${row.questionID}` } }]),
      ),
      pendingQuestionMetadata: {},
    },
  });
  jest.spyOn(cacheScripts, 'readCache').mockImplementation(async (ns) => (ns === 'questionsCache' ? cache() : {}));
  jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((ns) => (ns === 'questionsCache' ? cache() : null));
  jest.spyOn(sessionCapabilities, 'isWorkerCanonicalSessionConfig').mockReturnValue(true);
  jest.spyOn(workerHydration, 'loadWorkerResponses').mockImplementation(async () => {
    await ownRead;
    return saved.map((row) => ({
      questionId: row.questionID,
      responder: A,
      timestamp: 1000,
      storageRefId: `ref-${row.questionID}`,
      response: row,
    }));
  });
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network access'));
  jest.spyOn(surveyQuestionReadsPort, 'getResponse').mockResolvedValue(null);
  jest.spyOn(surveyQuestionReadsPort, 'getSurveyResponse').mockResolvedValue(null);
  const {
    cryptoUtils: actualCryptoUtils,
  }: typeof import('../../utilities/crypto/cryptography.js') = require('../../utilities/crypto/cryptography.js');
  const cryptoUtils = cryptoFixture(actualCryptoUtils);
  jest.spyOn(cryptoUtils, 'getProviderKind').mockReturnValue('browser');
  jest.spyOn(cryptoUtils, 'hashIdentifier').mockImplementation((value) => `hashed:${String(value)}`);
  return jest
    .spyOn(contractScriptsModule.default, 'submitResponses')
    .mockImplementation(async () => ({ hash: '0xabc', wait: async () => ({ status: 1, blockNumber: 42 }) }));
};
const settle = (ms = 600) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
afterEach(() => {
  questionIds = DEFAULT_QUESTION_IDS;
  sessionConfig = SESSION_CONFIG;
  savedLoaded = true;
  ownRead = Promise.resolve();
  jest.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

// `edit` runs on the pile before the interview opens; drafts arrive after the own-answer read.
// Without a prefill the pile mounts without opening the interview.
const mountWithInterview = async (
  prefill: ReturnType<typeof packet> | null,
  edit: ((engine: SurveyQuestionsRuntimeEngine) => unknown) | null = null,
) => {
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
    surveyIndex: 0,
    network: { id: 11155420 },
    networkChainId: 11155420,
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
    sessionConfig,
    sessionSlug: 'edge',
    activeSessionSlug: 'edge',
    toggleLoginModal: jest.fn(),
  });
  await waitFor(() => expect(engine?.state?.pileQuestions?.length).toBe(questionIds.length), { timeout: 8000 });
  await settle();
  if (edit) await run(() => edit(presentFixture<SurveyQuestionsRuntimeEngine>(engine)));
  if (!prefill) return { engine: () => engine, view };
  await act(async () =>
    presentFixture<SurveyQuestionsRuntimeEngine>(engine).setState({
      showVoiceModeModal: true,
      sessionVoiceMode: 'interview',
    }),
  );
  await settle();
  await act(async () =>
    presentFixture<SurveyQuestionsRuntimeEngine>(engine).setState({ interviewPrefillPacket: prefill }),
  );
  await screen.findByTestId(E2E_TESTIDS.SESSION_INTERVIEW_REVIEW);
  await settle();
  return { engine: () => engine, view };
};
const run = async (fn: () => unknown) => {
  let promise: unknown;
  await act(async () => {
    promise = fn();
  });
  await act(async () => {
    await promise;
  });
};
const typeInPile = (fields: Record<string, unknown>) => (engine: SurveyQuestionsRuntimeEngine) =>
  Object.entries(fields).reduce(
    (previous, [key, value]) =>
      previous.then(
        () =>
          new Promise<void>((resolve) =>
            key === 'answer'
              ? engine.handleAnswerPile('q1', value, { afterUpdate: resolve })
              : engine.handleAdditionalPile('q1', value, { afterUpdate: resolve }),
          ),
      ),
    Promise.resolve(),
  );
// The person changes the AI's drafts before their saved answers load, so the drafts stay in review,
// chosen, each saying which saved answer it changes.
const answerBeforeSavedAnswersLoad = async (answers: Record<string, string>) => {
  for (const [questionId, answer] of Object.entries(answers)) {
    const card = screen
      .getAllByTestId(E2E_TESTIDS.SESSION_INTERVIEW_DRAFT)
      .find((element) => element.dataset.ceQuestionId === questionId);
    fireEvent.click(within(presentFixture(card)).getByRole('radio', { name: answer }));
  }
  savedLoaded = true;
  await act(async () => releaseOwnRead());
  await settle();
};
const submitDrafts = async () => {
  await act(async () => fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_APPLY)));
  await settle();
};
const draftText = () =>
  Object.keys(sessionStorage)
    .filter((key) => key.startsWith('dg:surveyDraft:'))
    .map((key) => sessionStorage.getItem(key))
    .join('\n');
const uploadedRows = (upload: ReturnType<typeof mockSession>, call: number) =>
  cacheFixtureArray(presentFixture(upload.mock.calls[call])[2]).map((row) => [
    readCacheFixture(row, ['questionID']),
    readCacheFixture(row, ['answer', ['value', true]]),
  ]);
const draftIds = () =>
  screen.getAllByTestId(E2E_TESTIDS.SESSION_INTERVIEW_DRAFT).map((card) => card.getAttribute('data-ce-question-id'));
const openInterview = async (pile: Awaited<ReturnType<typeof mountWithInterview>>) => {
  await act(async () =>
    presentFixture(pile.engine()).setState({ showVoiceModeModal: true, sessionVoiceMode: 'interview' }),
  );
  await settle();
};
// One voice round whose mapper returns these drafts; resolves to the interviewer's instructions.
const speak = async (drafts: Awaited<ReturnType<typeof mapInterviewEvidenceToResponses>>) => {
  const transcript = 'Responder: Here is what I think now.';
  let instructions = '';
  jest.mocked(mapInterviewEvidenceToResponses).mockResolvedValue(drafts);
  jest.mocked(startSessionRealtimeInterview).mockImplementation(async (options) => {
    instructions = options.instructions;
    options.onRecordingState?.('recording');
    options.onTranscript?.(transcript, []);
    return {
      mediaStream: {},
      stop: jest.fn(async () => ({ transcript, turns: [] })),
      pause: jest.fn(),
      resume: jest.fn(),
      getTranscript: () => transcript,
    };
  });
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_START));
  await screen.findByLabelText('Pause interview');
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_STOP));
  await screen.findByTestId(E2E_TESTIDS.SESSION_INTERVIEW_REVIEW);
  await settle();
  return instructions;
};
const savedQ1 = { ...savedNamedQ1, responderName: undefined, interviewProvenance: undefined };

it('does not upload a draft removed after a failed interview submit', async () => {
  const upload = mockSession();
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  const pile = await mountWithInterview(
    packet([
      { questionId: 'q1', answer: 'Agree', confidence: 0.8 },
      { questionId: 'q3', answer: 'Disagree', confidence: 0.8 },
    ]),
  );

  await submitDrafts();
  expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('User rejected the request.');
  // The failed upload leaves nothing from the interview pending in the pile.
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(0);
  expect(
    readCacheFixture(pile.engine(), ['state', 'surveysResponseState', 0, 'answers', ['q3', true], ['value', true]]) ??
      '',
  ).toBe('');
  // Nor in stored drafts, which a page reload would restore.
  expect(draftText()).not.toMatch(/Agree|Disagree/);

  fireEvent.click(screen.getByRole('button', { name: 'Remove draft for Q3' }));
  await submitDrafts();

  expect(upload).toHaveBeenCalledTimes(2);
  expect(uploadedRows(upload, 1)).toEqual([['q1', 'Agree']]);
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(0);
});

it('shows the responder’s own words beside a translated draft, and never uploads them', async () => {
  sessionConfig = { ...SESSION_CONFIG, interviewMode: { researchDetail: 'full', shareDraftChangesByDefault: true } };
  const upload = mockSession();
  const pile = await mountWithInterview(null);
  await openInterview(pile);
  await speak([
    {
      questionId: 'q1',
      answer: 'Agree',
      additionalComments: 'Only with outside audits (translated from French)',
      confidence: 0.9,
      spokenOriginal: { language: 'French', additionalComments: 'Seulement avec des audits externes' },
    },
    {
      questionId: 'q3',
      answer: 'Disagree',
      additionalComments: 'Too slow (translated from French)',
      confidence: 0.8,
      spokenOriginal: { language: 'French', additionalComments: 'Seulement trop lent' },
    },
  ]);
  expect(
    screen.getByText(/Your comment in your words \(French\): Seulement avec des audits externes/),
  ).toBeInTheDocument();
  // A dismissed draft is kept for research at full detail, without the person's words.
  fireEvent.click(screen.getByRole('button', { name: 'Remove draft for Q3' }));
  // A refused upload leaves the page draft and the kept review (written as the page goes) in place.
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  await submitDrafts();
  act(() => {
    window.dispatchEvent(new Event('pagehide'));
  });
  const kept = [sessionStorage, localStorage].flatMap((store) =>
    Object.keys(store).map((key) => `${key}=${store.getItem(key) || ''}`),
  );
  expect(kept.join('\n')).toMatch(/Too slow/);
  expect(kept.join('\n')).not.toMatch(/Seulement|spokenOriginal/);
  await submitDrafts();
  const rows = cacheFixtureArray(presentFixture(upload.mock.calls[1])[2]);
  expect(readCacheFixture(rows, [0, 'additional', 'value'])).toBe('Only with outside audits (translated from French)');
  expect(
    optionalArrayFixture(readCacheFixture(rows, [0, 'interviewProvenance', 'unselectedPredictions']))?.map((entry) =>
      readCacheFixture(entry, ['questionId']),
    ),
  ).toEqual(['q3']);
  // Not in the answer, nor with the research sharing kept beside it.
  expect(JSON.stringify(rows)).not.toMatch(/Seulement|spokenOriginal/);
});

// Sharing a transcript is held back for now; these run again once the box is offered.
const whileTranscriptOffered = TRANSCRIPT_SHARING_OFFERED ? it : it.skip;

(TRANSCRIPT_SHARING_OFFERED ? it.skip : it)(
  'offers no transcript box while sharing is held back, and sends none',
  async () => {
    sessionConfig = { ...SESSION_CONFIG, interviewMode: { shareDraftChangesByDefault: true }, ...WORKER_STORED };
    const upload = mockSession();
    const pile = await mountWithInterview(null);
    await openInterview(pile);
    await speak([
      { questionId: 'q1', answer: 'Agree', confidence: 0.9 },
      { questionId: 'q3', answer: 'Disagree', confidence: 0.8 },
    ]);
    fireEvent.click(screen.getByText('AI submission info'));
    expect(screen.queryByLabelText('Let admins read this interview’s transcript')).not.toBeInTheDocument();
    await submitDrafts();
    const records = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]).map((row) =>
      readCacheFixture(row, ['interviewProvenance']),
    );
    expect(JSON.stringify(records)).not.toMatch(/transcript|interviewId|Here is what I think now/);
  },
  40000,
);

whileTranscriptOffered.each([false, true])(
  'shares the voice interview transcript only when ticked (ticked: %s)',
  async (ticked) => {
    sessionConfig = { ...SESSION_CONFIG, interviewMode: { shareDraftChangesByDefault: true }, ...WORKER_STORED };
    const upload = mockSession();
    const pile = await mountWithInterview(null);
    await openInterview(pile);
    await speak([
      { questionId: 'q1', answer: 'Agree', confidence: 0.9 },
      { questionId: 'q3', answer: 'Disagree', confidence: 0.8 },
    ]);
    fireEvent.click(screen.getByText('AI submission info'));
    const box = screen.getByLabelText('Let admins read this interview’s transcript');
    expect(box).not.toBeChecked();
    if (ticked) fireEvent.click(box);
    // Without research sharing there is nothing to attach it to, so the box goes too.
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_INCLUDE_PREDICTION_COMPARISON));
    expect(screen.queryByLabelText('Let admins read this interview’s transcript')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_INCLUDE_PREDICTION_COMPARISON));

    await submitDrafts();

    const records = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]).map((row) =>
      readCacheFixture(row, ['interviewProvenance']),
    );
    const carrying = records.filter((record) => readCacheFixture(record, ['transcript']));
    if (!ticked) {
      expect(JSON.stringify(records)).not.toMatch(/transcript|interviewId|Here is what I think now/);
      return;
    }
    expect(carrying).toHaveLength(1);
    expect(readCacheFixture(carrying, [0, 'transcript'])).toContain('Here is what I think now.');
    expect(new Set(records.map((record) => readCacheFixture(record, ['interviewId']))).size).toBe(1);
    expect(readCacheFixture(records, [0, 'interviewId'])).toMatch(/^interview-/);
    // Another round asks again: the earlier tick doesn't share the longer transcript.
    await speak([{ questionId: 'q1', answer: 'Disagree', confidence: 0.9 }]);
    if (!screen.queryByLabelText('Let admins read this interview’s transcript'))
      fireEvent.click(screen.getByText('AI submission info'));
    expect(screen.getByLabelText('Let admins read this interview’s transcript')).not.toBeChecked();
  },
  40000,
);

// Submitting the AI's drafts, then talking: the next upload sends only the voice drafts, so the transcript rides on one.
whileTranscriptOffered(
  'keeps a transcript ticked after AI drafts were submitted with an answer the next upload sends',
  async () => {
    sessionConfig = { ...SESSION_CONFIG, interviewMode: { shareDraftChangesByDefault: true }, ...WORKER_STORED };
    const upload = mockSession();
    await mountWithInterview(packet([{ questionId: 'q1', answer: 'Agree', confidence: 0.8, evidence: 'Said so' }]));
    await submitDrafts();
    expect(uploadedRows(upload, 0)).toEqual([['q1', 'Agree']]);
    await speak([{ questionId: 'q3', answer: 'Disagree', confidence: 0.8 }]);
    if (!screen.queryByLabelText('Let admins read this interview’s transcript'))
      fireEvent.click(screen.getByText('AI submission info'));
    fireEvent.click(screen.getByLabelText('Let admins read this interview’s transcript'));
    await submitDrafts();
    const rows = cacheFixtureArray(presentFixture(upload.mock.calls[1])[2]);
    expect(rows.map((row) => readCacheFixture(row, ['questionID']))).toEqual(['q3']);
    expect(readCacheFixture(rows, [0, 'interviewProvenance', 'transcript'])).toContain('Here is what I think now.');
  },
  40000,
);

// An Arweave session publishes answers whole, so admins couldn't be the only readers.
it('offers no transcript box where answers are stored on Arweave', async () => {
  sessionConfig = { ...SESSION_CONFIG, interviewMode: { shareDraftChangesByDefault: true } };
  mockSession();
  const pile = await mountWithInterview(null);
  await openInterview(pile);
  await speak([{ questionId: 'q1', answer: 'Agree', confidence: 0.9 }]);
  fireEvent.click(screen.getByText('AI submission info'));
  expect(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_INCLUDE_PREDICTION_COMPARISON)).toBeChecked();
  expect(screen.queryByLabelText('Let admins read this interview’s transcript')).not.toBeInTheDocument();
}, 40000);

it('keeps an unsaved pile comment when the AI proposes no comment', async () => {
  const upload = mockSession();
  await mountWithInterview(
    packet([{ questionId: 'q1', answer: 'Agree', confidence: 0.8 }]),
    typeInPile({ comment: 'My unsaved note' }),
  );
  // Review shows the pending comment and selects the draft for the unanswered question.
  expect(screen.getByText('My unsaved note')).toBeInTheDocument();

  await submitDrafts();

  expect(upload).toHaveBeenCalledTimes(1);
  const [row] = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]);
  expect(readCacheFixture(row, ['answer', 'value'])).toBe('Agree');
  expect(readCacheFixture(row, ['additional', 'value'])).toBe('My unsaved note');
});

it('uploads an unsaved pile comment with the AI’s comment after it', async () => {
  const upload = mockSession();
  await mountWithInterview(
    packet([{ questionId: 'q1', answer: 'Agree', additionalComments: 'And keep it short', confidence: 0.8 }]),
    typeInPile({ comment: 'My unsaved note' }),
  );

  await submitDrafts();

  expect(upload).toHaveBeenCalledTimes(1);
  const [row] = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]);
  expect(readCacheFixture(row, ['answer', 'value'])).toBe('Agree');
  expect(readCacheFixture(row, ['additional', 'value'])).toBe('My unsaved note\n\nAnd keep it short');
});

it('treats an unsaved pile answer as answered, so the interview leaves its draft out', async () => {
  const upload = mockSession();
  const pile = await mountWithInterview(
    packet([
      { questionId: 'q1', answer: 'Agree', confidence: 0.8 },
      { questionId: 'q3', answer: 'Agree', confidence: 0.8 },
    ]),
    typeInPile({ answer: 'Disagree' }),
  );

  expect(screen.getAllByTestId(E2E_TESTIDS.SESSION_INTERVIEW_DRAFT).map((card) => card.dataset.ceQuestionId)).toEqual([
    'q3',
  ]);
  expect(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_MAPPING_NOTICE)).toHaveTextContent(
    'Left out 1 draft for a question you’ve already answered.',
  );
  await submitDrafts();
  // Only the selected interview draft is uploaded; the page answer stays pending.
  expect(uploadedRows(upload, 0)).toEqual([['q3', 'Agree']]);
  expect(
    readCacheFixture(presentFixture(presentFixture(pile.engine()).state.surveysResponseState[0].answers), [
      'q1',
      'value',
    ]),
  ).toBe('Disagree');
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(1);
  expect(screen.getByText("1 answer on the page isn't submitted yet.")).toBeInTheDocument();
  expect(screen.getByTestId(E2E_TESTIDS.SURVEY_SUBMIT)).toBeEnabled();
  await act(async () => {
    await presentFixture(pile.engine()).handlePileSubmitClick();
  });
  expect(uploadedRows(upload, 1)).toEqual([['q1', 'Disagree']]);
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(0);
  expect(screen.queryByText(/answer.*on the page.*submitted yet/)).not.toBeInTheDocument();
});

it('writes no name into submitted responses and withdraws a saved one', async () => {
  const upload = mockSession([savedNamedQ1], { late: true });
  await mountWithInterview(
    packet([
      { questionId: 'q1', answer: 'Unsure', confidence: 0.8 },
      { questionId: 'q3', answer: 'Agree', confidence: 0.8 },
    ]),
  );
  await answerBeforeSavedAnswersLoad({ q1: 'Disagree' });
  expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();
  fireEvent.click(screen.getByText('AI submission info'));
  expect(screen.queryByText(/as the responder name/)).not.toBeInTheDocument();

  await submitDrafts();

  expect(upload).toHaveBeenCalledTimes(1);
  expect(
    cacheFixtureArray(presentFixture(upload.mock.calls[0])[2])
      .map((row) => [readCacheFixture(row, ['questionID']), 'responderName' in cacheFixtureObject(row)])
      .sort(),
  ).toEqual([
    ['q1', false],
    ['q3', false],
  ]);
});

it('undoes a rejected draft but keeps its name withdrawal for the next pile Submit', async () => {
  const upload = mockSession([savedNamedQ1], { late: true });
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  const pile = await mountWithInterview(packet([{ questionId: 'q1', answer: 'Unsure', confidence: 0.8 }]));
  await answerBeforeSavedAnswersLoad({ q1: 'Disagree' });
  expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();

  await submitDrafts();
  await act(async () => presentFixture(pile.engine()).closeSessionVoiceModeModal());
  await settle(300);

  const slice = presentFixture(pile.engine()).state.surveysResponseState[0];
  // The draft answer is undone; the withdrawal stays and is the only pending change.
  expect(readCacheFixture(slice, ['answers', 'q1', 'value'])).toBe('Agree');
  expect(readCacheFixture(slice, ['interviewProvenance', 'q1'])).not.toHaveProperty('responderName');
  expect(Array.from(presentFixture(pile.engine()).getChangedQidsAndFields(0).changedQids)).toEqual(['q1']);

  await act(async () => {
    await presentFixture(pile.engine()).handlePileSubmitClick();
  });
  await settle();
  const [row] = cacheFixtureArray(presentFixture(upload.mock.calls.at(-1))[2]);
  expect(readCacheFixture(row, ['answer', 'value'])).toBe('Agree');
  expect(row).not.toHaveProperty('responderName');
});

it('keeps a saved comment that loads during a rejected interview upload', async () => {
  const saved = { ...savedNamedQ1, responderName: undefined, interviewProvenance: undefined };
  const upload = mockSession([saved], { late: true });
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  const pile = await mountWithInterview(packet([{ questionId: 'q1', answer: 'Unsure', confidence: 0.8 }]));
  await answerBeforeSavedAnswersLoad({ q1: 'Disagree' });
  expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();
  // Another device saves a comment while this upload waits for its own-answer read.
  const newer = { ...saved, additional: field('Note from another device') };
  jest
    .mocked(workerHydration.loadWorkerResponses)
    .mockResolvedValue([
      { questionId: 'q1', responder: A, timestamp: 2000, storageRefId: 'ref-q1-b', response: newer },
    ]);
  await act(async () => pile.view.rerenderSurveyQuestions({ isResponsesCacheReady: false }));

  await submitDrafts();

  const slice = presentFixture(pile.engine()).state.surveysResponseState[0];
  expect(readCacheFixture(slice, ['answers', 'q1', 'value'])).toBe('Agree');
  expect(readCacheFixture(slice, ['additionalComments', 'q1', 'value'])).toBe('Note from another device');
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(0);
});

it('keeps omitted saved fields after the pile resets to another window during interview review', async () => {
  questionIds = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'];
  const upload = mockSession([{ ...savedNamedQ1, additional: field('Keep this saved comment'), importance: 7 }], {
    late: true,
  });
  const pile = await mountWithInterview(packet([{ questionId: 'q1', answer: 'Unsure', confidence: 0.8 }]));
  await answerBeforeSavedAnswersLoad({ q1: 'Disagree' });
  expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();

  // Rebuilding a different card window leaves the reviewed question outside the form.
  await act(async () => presentFixture(pile.engine()).setState({ activePileIndex: 7 }));
  await run(() => new Promise((resolve) => presentFixture(pile.engine()).initializeResponseState(resolve)));
  expect(
    readCacheFixture(pile.engine(), [
      'state',
      'surveysResponseState',
      0,
      'additionalComments',
      'q1',
      ['value', true],
    ]) ?? '',
  ).toBe('');
  expect(presentFixture(pile.engine()).props.isResponsesCacheReady).toBe(true);

  await submitDrafts();

  expect(upload).toHaveBeenCalledTimes(1);
  const [row] = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]);
  expect(readCacheFixture(row, ['answer', 'value'])).toBe('Disagree');
  expect(readCacheFixture(row, ['additional', 'value'])).toBe('Keep this saved comment');
  expect(readCacheFixture(row, ['importance'])).toBe(7);
});

it.each(['', 'My edited comment'])(
  'keeps an explicit comment edit %j when an imported question needs hydration',
  async (comment) => {
    // A saved comment on a question without an answer, so its draft is offered.
    const upload = mockSession([{ ...savedNamedQ1, answer: field(''), additional: field('Saved comment') }]);
    const pile = await mountWithInterview(
      packet([{ questionId: 'q1', answer: 'Disagree', confidence: 0.8 }]),
      typeInPile({ comment }),
    );
    presentFixture(pile.engine())._savedAnswersLoadedQids.clear();

    await submitDrafts();

    expect(upload).toHaveBeenCalledTimes(1);
    expect(readCacheFixture(upload, ['mock', 'calls', 0, 2, 0, 'additional', 'value'])).toBe(comment);
  },
);

it('keeps a withdrawal from a rejected interview upload through Clear changes', async () => {
  const upload = mockSession([savedNamedQ1], { late: true });
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  const pile = await mountWithInterview(packet([{ questionId: 'q1', answer: 'Unsure', confidence: 0.8 }]));
  await answerBeforeSavedAnswersLoad({ q1: 'Disagree' });
  expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();
  await submitDrafts();
  await act(async () => presentFixture(pile.engine()).closeSessionVoiceModeModal());
  await settle(300);
  await act(async () => presentFixture(pile.engine()).handleAnswerPile('q3', 'Agree'));
  await settle(300);
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(2);

  await act(async () => presentFixture(pile.engine()).handleRevertPendingChanges());
  await settle(300);

  const slice = presentFixture(pile.engine()).state.surveysResponseState[0];
  expect(readCacheFixture(slice, ['answers', 'q3', ['value', true]]) ?? '').toBe('');
  expect(readCacheFixture(slice, ['interviewProvenance', 'q1'])).not.toHaveProperty('responderName');
  expect(Array.from(presentFixture(pile.engine()).getChangedQidsAndFields(0).changedQids)).toEqual(['q1']);
  expect(draftText()).toContain('"includeAiProvenance":true');
  await act(async () => {
    await presentFixture(pile.engine()).handlePileSubmitClick();
  });
  await settle();
  const [row] = cacheFixtureArray(presentFixture(upload.mock.calls.at(-1))[2]);
  expect(readCacheFixture(row, ['answer', 'value'])).toBe('Agree');
  expect(row).not.toHaveProperty('responderName');
});

it('stores every kept withdrawal on Clear changes, not only the cards near the current one', async () => {
  questionIds = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'];
  const upload = mockSession(
    questionIds.map((id) => ({ ...savedNamedQ1, questionID: id, prompt: id.toUpperCase() })),
    { late: true },
  );
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  const pile = await mountWithInterview(
    packet(questionIds.map((questionId) => ({ questionId, answer: 'Unsure', confidence: 0.8 }))),
  );
  await answerBeforeSavedAnswersLoad(Object.fromEntries(questionIds.map((id) => [id, 'Disagree'])));
  expect(screen.getAllByText('Changes your earlier answer: Agree')).toHaveLength(questionIds.length);
  await submitDrafts();
  await act(async () => presentFixture(pile.engine()).closeSessionVoiceModeModal());
  await settle(300);

  await act(async () => presentFixture(pile.engine()).handleRevertPendingChanges());
  await settle(300);
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(questionIds.length);

  // The pile shows only a few cards around the current one, but every withdrawal is stored,
  // and a reload keeps them all; each comes back as its card comes into view.
  const storedWithdrawals = () =>
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith('dg:surveyDraft:'))
      .flatMap((key) =>
        Object.entries(JSON.parse(presentFixture(sessionStorage.getItem(key))).answers || {})
          .filter(
            ([, entry]) =>
              readCacheFixture(entry, [['interviewProvenance', true]]) &&
              !('responderName' in cacheFixtureObject(readCacheFixture(entry, ['interviewProvenance']))),
          )
          .map(([id]) => id),
      )
      .sort();
  expect(storedWithdrawals()).toEqual(questionIds);
  pile.view.unmount();
  const reloaded = await mountWithInterview(null);
  await act(async () => presentFixture(reloaded.engine()).handleAnswerPile('q1', 'Agree'));
  await settle(300);
  expect(storedWithdrawals()).toEqual(questionIds);
}, 40000);

it('makes every stored withdrawal pending after a reload, and uploads them all', async () => {
  questionIds = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'];
  const upload = mockSession(
    questionIds.map((id) => ({ ...savedNamedQ1, questionID: id, prompt: id.toUpperCase() })),
    { late: true },
  );
  upload.mockRejectedValueOnce(new Error('User rejected the request.'));
  const pile = await mountWithInterview(
    packet(questionIds.map((questionId) => ({ questionId, answer: 'Unsure', confidence: 0.8 }))),
  );
  await answerBeforeSavedAnswersLoad(Object.fromEntries(questionIds.map((id) => [id, 'Disagree'])));
  expect(screen.getAllByText('Changes your earlier answer: Agree')).toHaveLength(questionIds.length);
  await submitDrafts();
  await act(async () => presentFixture(pile.engine()).closeSessionVoiceModeModal());
  await settle(300);
  await act(async () => presentFixture(pile.engine()).handleRevertPendingChanges());
  await settle(300);
  pile.view.unmount();

  // The reloaded pile shows a few cards around the first one, but all eight withdrawals are pending.
  const reloaded = await mountWithInterview(null);
  expect(presentFixture(reloaded.engine()).getPendingEditStats().total).toBe(questionIds.length);
  await act(async () => {
    await presentFixture(reloaded.engine()).handlePileSubmitClick();
  });
  await settle();
  const rows = cacheFixtureArray(presentFixture(upload.mock.calls.at(-1))[2]);
  expect(rows.map((row) => readCacheFixture(row, ['questionID'])).sort()).toEqual(questionIds);
  rows.forEach((row) => {
    expect(readCacheFixture(row, ['answer', 'value'])).toBe('Agree');
    expect(row).not.toHaveProperty('responderName');
  });
}, 60000);

it('loads a card that scrolls into view after a Submit, before a rating-only change uploads it', async () => {
  questionIds = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'];
  const saved = (id: string) => ({
    ...savedNamedQ1,
    questionID: id,
    prompt: id.toUpperCase(),
    additional: field(id === 'q5' ? 'Saved comment q5' : ''),
  });
  const upload = mockSession(questionIds.map(saved));
  const pile = await mountWithInterview(null);
  await act(async () => presentFixture(pile.engine()).handleAnswerPile('q1', 'Disagree'));
  await settle(300);
  await act(async () => {
    await presentFixture(pile.engine()).handlePileSubmitClick();
  });
  await settle();
  expect(presentFixture(pile.engine()).state.submissionComplete).toBe(true);
  for (let step = 0; step < 4; step += 1) {
    await act(async () => presentFixture(pile.engine()).handleNext());
    await settle(250);
  }
  const slice = presentFixture(pile.engine()).state.surveysResponseState[0];
  expect(presentFixture(slice.answers).q5).toMatchObject({ value: 'Agree' });
  expect(presentFixture(slice.additionalComments).q5).toMatchObject({ value: 'Saved comment q5' });
  await act(async () => presentFixture(pile.engine()).handleImportance(0, 'q5', 7));
  await settle(400);
  await act(async () => {
    await presentFixture(pile.engine()).handlePileSubmitClick();
  });
  await settle();
  const [row] = cacheFixtureArray(presentFixture(upload.mock.calls.at(-1))[2]);
  expect(row).toMatchObject({
    questionID: 'q5',
    answer: { value: 'Agree' },
    additional: { value: 'Saved comment q5' },
  });
  expect(readCacheFixture(row, ['importance'])).toBe(7);
}, 60000);

it('leaves out an AI draft for an answer saved outside the card window when the Worker lists no own answers', async () => {
  questionIds = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'];
  const upload = mockSession([savedQ1]);
  jest.spyOn(savedAnswersLoader, 'loadSessionInterviewSavedAnswers').mockResolvedValue(null);
  const pile = await mountWithInterview(
    packet([
      { questionId: 'q1', answer: 'Disagree', confidence: 0.8 },
      { questionId: 'q2', answer: 'Agree', confidence: 0.8 },
    ]),
  );
  // The pile puts answered questions last, so q1's saved answer sits outside its card window.
  expect(presentFixture(presentFixture(pile.engine()).state.surveysResponseState[0].answers).q1).toBeUndefined();
  expect(draftIds()).toEqual(['q2']);
  expect(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_MAPPING_NOTICE)).toHaveTextContent(
    'Left out 1 draft for a question you’ve already answered.',
  );

  await submitDrafts();

  expect(uploadedRows(upload, 0)).toEqual([['q2', 'Agree']]);
}, 40000);

it('reads answers saved outside a rebuilt card window for the voice interviewer, its drafts and the upload', async () => {
  questionIds = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'];
  const upload = mockSession([savedQ1, { ...savedQ1, questionID: 'q2', prompt: 'Q2' }]);
  const pile = await mountWithInterview(null);
  await openInterview(pile);
  // Moving the card window drops the saved answers the interview loaded from the form.
  await act(async () => presentFixture(pile.engine()).setState({ activePileIndex: 3 }));
  await run(() => new Promise((resolve) => presentFixture(pile.engine()).initializeResponseState(resolve)));
  const form = presentFixture(pile.engine()).state.surveysResponseState[0].answers;
  expect([
    readCacheFixture(form, ['q1', ['value', true]]) ?? '',
    readCacheFixture(form, ['q2', ['value', true]]) ?? '',
  ]).toEqual(['', '']);

  const instructions = await speak([
    { questionId: 'q1', answer: 'Agree', confidence: 0.9 },
    { questionId: 'q2', answer: 'Disagree', confidence: 0.9 },
    { questionId: 'q3', answer: 'Agree', confidence: 0.9 },
  ]);

  // The question rows, before the answered list that names q1 and q2.
  const bank = instructions.slice(instructions.indexOf('\nQuestions:')).split('\n\n')[0];
  expect(bank).toMatch(/\) Q3\b/);
  expect(bank).not.toMatch(/\) Q[12]\b/);
  // Repeating the saved q1 adds nothing; the new q2 answer says what it changes.
  expect(draftIds()).toEqual(['q2', 'q3']);
  expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();
  await submitDrafts();
  expect(uploadedRows(upload, 0).sort()).toEqual([
    ['q2', 'Disagree'],
    ['q3', 'Agree'],
  ]);
}, 40000);

it.each([
  ['full', ['q3']],
  ['minimal', undefined],
])(
  'records a voice draft that changes a saved answer as shown, and a dismissed one only at %s detail',
  async (researchDetail, unselected) => {
    sessionConfig = { ...SESSION_CONFIG, interviewMode: { researchDetail, shareDraftChangesByDefault: true } };
    const upload = mockSession([savedQ1, { ...savedQ1, questionID: 'q3', prompt: 'Q3' }]);
    const pile = await mountWithInterview(null);
    await openInterview(pile);
    await speak([
      { questionId: 'q1', answer: 'Disagree', confidence: 0.9 },
      { questionId: 'q3', answer: 'Disagree', confidence: 0.9 },
    ]);
    expect(screen.getAllByText('Changes your earlier answer: Agree')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Remove draft for Q3' }));
    // The earlier answer kept its own research choice, so sharing this one is an explicit choice.
    const sharing = screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_INCLUDE_PREDICTION_COMPARISON);
    expect(sharing).not.toBeChecked();
    fireEvent.click(sharing);

    await submitDrafts();

    const rows = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]);
    expect(
      rows.map((row) => [readCacheFixture(row, ['questionID']), readCacheFixture(row, ['answer', 'value'])]),
    ).toEqual([['q1', 'Disagree']]);
    expect(readCacheFixture(rows, [0, 'interviewProvenance'])).toMatchObject({
      predictionCondition: 'shown',
      draftOrigin: 'voice_interview',
      voiceModel: 'gpt-live-1.1',
      voiceBriefRevision: 'ce-voice-brief-6',
      mappingPromptVersion: 'ce-interview-mapping-v4',
    });
    expect(
      optionalArrayFixture(readCacheFixture(rows, [0, 'interviewProvenance', 'unselectedPredictions']))?.map((entry) =>
        readCacheFixture(entry, ['questionId']),
      ),
    ).toEqual(unselected);
  },
  40000,
);

it('records drafts from a claimed part of a group recording apart from a solo voice interview', async () => {
  sessionConfig = { ...SESSION_CONFIG, interviewMode: { shareDraftChangesByDefault: true } };
  const upload = mockSession();
  const pile = await mountWithInterview(null);
  // As the real mapper does: a claim brings answers to reconsider, and its drafts say where they came from.
  jest
    .mocked(mapInterviewEvidenceToResponses)
    .mockImplementation(async ({ reconsideration }) => [
      { questionId: 'q1', answer: 'Agree', confidence: 0.7, ...(reconsideration ? { origin: 'group_recording' } : {}) },
    ]);
  await act(async () =>
    receiveTranscriptClaim(presentFixture(pile.engine()), {
      sessionSlug: 'edge',
      person: 'Person 2',
      transcript: 'Other person: Do you agree?\nResponder: I agree.',
    }),
  );
  await screen.findByTestId(E2E_TESTIDS.SESSION_INTERVIEW_REVIEW);
  await settle();

  await submitDrafts();

  const rows = cacheFixtureArray(presentFixture(upload.mock.calls[0])[2]);
  expect(
    rows.map((row) => [readCacheFixture(row, ['questionID']), readCacheFixture(row, ['answer', 'value'])]),
  ).toEqual([['q1', 'Agree']]);
  expect(readCacheFixture(rows, [0, 'interviewProvenance'])).toMatchObject({
    draftOrigin: 'group_recording',
    predictionCondition: 'shown',
  });
}, 40000);

it('submits each question’s type and prompt while the question cache refills, as after a sign-in', async () => {
  const upload = mockSession();
  const pile = await mountWithInterview(packet([{ questionId: 'q1', answer: 'Agree', confidence: 0.8 }]));
  // The cache reads empty for a moment while it refills, so the pile clears its cards and keeps loading.
  questionIds = [];
  await act(async () => pile.view.rerenderSurveyQuestions({ isQuestionCacheReady: false, questionsCacheNonce: 3 }));
  await waitFor(() => expect(presentFixture(pile.engine()).state.pileQuestions).toEqual([]));
  expect(presentFixture(pile.engine()).state.loading).toBe(true);
  expect(screen.getByTestId(E2E_TESTIDS.SESSION_INTERVIEW_DRAFT_REMOVE).getAttribute('aria-label')).toBe(
    'Remove draft for Q1',
  );

  await submitDrafts();
  expect(upload).toHaveBeenCalledTimes(1);
  expect(cacheFixtureArray(presentFixture(upload.mock.calls[0])[2])).toEqual([
    expect.objectContaining({ questionID: 'q1', type: 'binary', prompt: 'Q1' }),
  ]);

  // The questions show again once they load, though the submit has finished.
  questionIds = DEFAULT_QUESTION_IDS;
  await act(async () => pile.view.rerenderSurveyQuestions({ isQuestionCacheReady: true, questionsCacheNonce: 4 }));
  await waitFor(() => expect(presentFixture(pile.engine()).state.pileQuestions).toHaveLength(2));
});
