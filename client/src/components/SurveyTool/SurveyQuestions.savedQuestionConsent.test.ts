import {
  cacheFixtureArray,
  cryptoFixture,
  fixtureRecord,
  presentFixture,
  readCacheFixture,
} from './surveyQuestions.testUtils';
import type { SurveyQuestionsRuntimeEngine } from './surveyQuestionsTypes';
import { responseEnvelopeFixture } from '../../testUtils/responseEnvelopeFixture';
import { act, waitFor } from '@testing-library/react';
import { renderSurveyQuestions } from './surveyQuestionsTestHarness';
import { surveyQuestionReadsPort } from '../../domains/surveys/surveyQuestionReadsPort.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';

jest.mock('./CreateQuestionsAndSurveys', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionListeningPanel', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionVoiceModeModal', () => ({ __esModule: true, default: () => null }));

const {
  cryptoUtils: actualCryptoUtils,
}: typeof import('../../utilities/crypto/cryptography.js') = require('../../utilities/crypto/cryptography.js');
const cryptoUtils = cryptoFixture(actualCryptoUtils);
const ACCOUNT = '0x3333333333333333333333333333333333333333';
const SURVEY_ID = `0x${'ab'.repeat(32)}`;
const SESSION_CONFIG = {
  slug: 'edge',
  networkChainId: 84532,
  __registry: { registryChainId: 84532, sessionIdHex: '0x00112233445566778899aabbccddeeff' },
};
const POOL = ['q1', 'q2'].map((id) => ({ id, type: 'freeform', prompt: `Question ${id}` }));
const AI = {
  version: 1,
  source: { platform: 'claude', modelId: 'saved-model', verification: 'self_reported' },
  promptVersion: 'ce-interview-brief-v5',
  questionSetHash: 'a'.repeat(64),
  appliedAt: 1,
};
const plain = (value: string) => ({
  value,
  encrypted: false,
  encryptionAudience: 'self',
  audienceMode: 'explicit',
  hash: '',
});
const ENVELOPE = responseEnvelopeFixture('saved-answer');
const response = (id: string, named = false) => ({
  questionID: id,
  type: 'freeform',
  prompt: `Question ${id}`,
  answer:
    id === 'q1'
      ? { ...plain('*'), encrypted: true, encryptedPortion: ENVELOPE, hash: '0xhash' }
      : plain(`Answer ${id}`),
  additional: plain('Saved comment'),
  importance: null,
  conviction: null,
  ...(named ? { responderName: 'Participant A', interviewProvenance: AI } : {}),
});
const run = async (fn: () => unknown) => {
  let promise: unknown;
  await act(async () => {
    promise = fn();
  });
  await act(async () => {
    await promise;
  });
};
const mountFull = async ({
  survey = null,
  records,
  timestamp = 1700000000,
}: {
  survey?: import('../../domains/surveys/surveyQuestionReadsPort').SurveyQuestionReadRecord | null;
  records: ReturnType<typeof response>[];
  timestamp?: number;
}) => {
  const world = { survey };
  jest.spyOn(surveyQuestionReadsPort, 'getSurveyResponse').mockImplementation(async () => world.survey);
  jest.spyOn(surveyQuestionReadsPort, 'getResponse').mockResolvedValue(null);
  const cache = {
    84532: {
      questions: Object.fromEntries(POOL.map((q) => [q.id, q])),
      questionResponses: Object.fromEntries(records.map((r) => [r.questionID, { [ACCOUNT]: JSON.stringify(r) }])),
      questionResponsesMeta: Object.fromEntries(
        records.map((r) => [r.questionID, { [ACCOUNT]: { ts: timestamp, storageRefId: `saved-${r.questionID}` } }]),
      ),
      pendingQuestionMetadata: {},
    },
  };
  jest
    .spyOn(cacheScripts, 'readCache')
    .mockImplementation(async (namespace) => (namespace === 'questionsCache' ? cache : {}));
  jest
    .spyOn(cacheScripts, 'peekCacheSync')
    .mockImplementation((namespace) => (namespace === 'questionsCache' ? cache : null));
  jest.spyOn(contractScriptsModule, 'getSessionConfigBySlug').mockReturnValue(SESSION_CONFIG);
  jest.spyOn(cryptoUtils, 'getProviderKind').mockReturnValue('browser');
  jest.spyOn(cryptoUtils, 'hashIdentifier').mockImplementation((value) => `hashed:${value}`);
  const decrypt = jest.spyOn(cryptoUtils, 'decryptMultipleAnswers').mockResolvedValue({
    answers: { q1: { value: 'Answer q1', zkSalt: '0x01' } },
    additionalComments: {},
    importance: {},
  });
  jest.spyOn(cryptoUtils, 'encryptMultipleAnswers').mockImplementation(async (slice) => ({
    answers: Object.fromEntries(
      Object.entries(presentFixture(slice).answers || {}).map(([id, field]) => [
        id,
        { ...field, value: '*', encrypted: true, encryptedPortion: ENVELOPE, hash: '0xhash' },
      ]),
    ),
    additionalComments: {},
    importance: {},
  }));
  const submitResponses = jest.spyOn(contractScriptsModule.default, 'submitResponses').mockResolvedValue({
    hash: '0xabc',
    wait: async () => ({ status: 1, blockNumber: 42 }),
  });
  let engine: SurveyQuestionsRuntimeEngine | undefined;
  const view = renderSurveyQuestions({
    account: ACCOUNT,
    loginComplete: true,
    provider: { request: async () => null },
    surveyId: SURVEY_ID,
    surveyIndex: 0,
    questionPool: POOL,
    surveys: [{ id: SURVEY_ID, surveyID: SURVEY_ID, questionIDs: ['q1', 'q2'], title: 'Survey' }],
    isQuestionCacheReady: true,
    isResponsesCacheReady: true,
    toggleLoginModal: jest.fn(),
    sessionConfig: SESSION_CONFIG,
    sessionSlug: 'edge',
    activeSessionSlug: 'edge',
    network: { id: 84532 },
    networkChainId: 84532,
    runtimeStrategy: {
      render: (current) => {
        engine = current;
        return null;
      },
    },
  });
  await waitFor(() =>
    expect(
      readCacheFixture(engine, [
        ['state', true],
        'surveysResponseState',
        [0, true],
        ['answers', true],
        ['q1', true],
        ['value', true],
      ]),
    ).toBeDefined(),
  );
  await waitFor(() => expect(presentFixture<SurveyQuestionsRuntimeEngine>(engine).state.isLoadingResponse).toBe(false));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  return { getEngine: () => engine, world, view, submitResponses, decrypt };
};
const uploadComment = async (h: Awaited<ReturnType<typeof mountFull>>, qid: string, comment: string) => {
  await act(async () => presentFixture(h.getEngine()).handleAdditional(0, qid, comment));
  await run(() => presentFixture(h.getEngine()).encryptAndUpload());
  const uploaded = h.submitResponses.mock.calls.at(-1)?.[2];
  return uploaded == null
    ? undefined
    : cacheFixtureArray(uploaded).find((r) => readCacheFixture(r, ['questionID']) === qid);
};

afterEach(() => {
  jest.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

it.each(['none', 'exit', 'decrypt'])(
  'keeps a per-question withdrawal after the full-view %s transition',
  async (transition) => {
    const h = await mountFull({
      survey: { responses: [response('q1', true)], timeStamp: 1700000000000 },
      records: [response('q1'), response('q2')],
      timestamp: 1700000500,
    });
    if (transition === 'exit') await run(() => presentFixture(h.getEngine()).handleExitEditing());
    if (transition !== 'none') await run(() => presentFixture(h.getEngine()).handleDecryptEdit());
    if (transition !== 'none') expect(h.decrypt).toHaveBeenCalledTimes(1);
    const uploaded = await uploadComment(h, 'q1', 'Updated comment');
    expect(uploaded).toBeDefined();
    expect(uploaded).not.toHaveProperty('responderName');
    expect(uploaded).not.toHaveProperty('interviewProvenance');
  },
);

it('honors a later pile withdrawal after a full-view submit saved the earlier name', async () => {
  const first = await mountFull({ records: [response('q1', true), response('q2')] });
  const firstUpload = await uploadComment(first, 'q1', 'First visit comment');
  expect(readCacheFixture(firstUpload, ['responderName'])).toBe('Participant A');
  const survey = fixtureRecord(first.submitResponses.mock.calls[0][4]);
  first.view.unmount();
  jest.restoreAllMocks();
  const second = await mountFull({ survey, records: [response('q1'), response('q2')], timestamp: 1700000500 });
  const secondUpload = await uploadComment(second, 'q1', 'Second visit comment');
  expect(secondUpload).toBeDefined();
  expect(secondUpload).not.toHaveProperty('responderName');
  expect(secondUpload).not.toHaveProperty('interviewProvenance');
});

it('preserves consent and its timestamp for an unsubmitted question across editing transitions', async () => {
  const h = await mountFull({ records: [response('q1', true), response('q2', true)] });
  const q2Consent = presentFixture(h.getEngine()).state.editBaseline.interviewProvenance.q2;
  await uploadComment(h, 'q1', 'First question edit');
  h.world.survey = fixtureRecord(h.submitResponses.mock.calls[0][4]);
  expect(
    cacheFixtureArray(readCacheFixture(presentFixture(h.world.survey), ['responses'])).map((r) =>
      readCacheFixture(r, ['questionID']),
    ),
  ).toEqual(['q1']);
  await run(() => presentFixture(h.getEngine()).handleExitEditing());
  expect(presentFixture(h.getEngine()).state.editBaseline.interviewProvenance.q2).toEqual(q2Consent);
  await run(() => presentFixture(h.getEngine()).handleDecryptEdit());
  expect(h.decrypt).toHaveBeenCalledTimes(1);
  const uploaded = await uploadComment(h, 'q2', 'Second question edit');
  expect(readCacheFixture(uploaded, ['responderName'])).toBe('Participant A');
  expect(readCacheFixture(uploaded, ['interviewProvenance', 'source'])).toEqual(AI.source);
});
