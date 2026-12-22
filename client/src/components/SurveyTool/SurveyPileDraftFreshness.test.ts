import type { SurveyQuestionsRuntimeEngine, SurveyQuestionsState } from './surveyQuestionsTypes';
import { presentFixture, readCacheFixture } from './surveyTool.testUtils';
import type { SurveyFieldFixture } from './surveyTool.testUtils';
// Drafts hold only a responder's unsaved edits, so a reload never resurrects an
// older saved answer or decrypted plaintext over what storage now holds.
import { act, waitFor } from '@testing-library/react';
import * as savedAnswersLoader from './sessionInterviewSavedAnswers';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import { createPileViewRuntimeStrategy } from './SurveyPileViewMode';
import { renderSurveyPileViewMode } from './surveyQuestionsTestHarness';

jest.mock('./CreateQuestionsAndSurveys', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionListeningPanel', () => ({ __esModule: true, default: () => null }));
jest.mock('./SessionVoiceModeModal', () => ({ __esModule: true, default: () => null }));

const ACCOUNT = '0x00000000000000000000000000000000000000a1';
const SESSION_CONFIG = {
  slug: 'edge',
  networkChainId: 84532,
  __registry: { registryChainId: 84532, sessionIdHex: '0x00112233445566778899aabbccddeeff' },
};
const PLAINTEXT = 'Only-me saved secret';
const ENVELOPE = JSON.stringify({ v: 1, recipients: [{ type: 'self-eip712-v1' }], ciphertext: 'answer-ct' });

const field = (value: unknown, extra: Partial<SurveyFieldFixture> = {}) => ({
  value,
  encrypted: false,
  encryptionAudience: 'self',
  audienceMode: 'explicit',
  hash: '',
  encryptedPortion: '',
  ...extra,
});
let saved: Record<
  string,
  { answer?: ReturnType<typeof field>; additional?: ReturnType<typeof field> } & Record<string, unknown>
> = {};
let questionTypes: Record<string, string> = {};
let prompts: Record<string, string> = {};
let questionFields: Record<string, Record<string, unknown>> = {};
const savedRow = (qid: string) => ({
  questionID: qid,
  type: readCacheFixture(questionTypes, [qid]) || 'binary',
  prompt: qid,
  answer: readCacheFixture(saved, [qid, 'answer']),
  additional: readCacheFixture(saved, [qid, 'additional']) || field(''),
  importance: null,
  conviction: null,
});

const mockCaches = () => {
  jest
    .spyOn(contractScriptsModule, 'getSessionConfigBySlug')
    .mockImplementation((slug) => (slug === 'edge' ? SESSION_CONFIG : null));
  const cache = () => ({
    84532: {
      questions: Object.fromEntries(
        ['q1', 'q2', 'q3'].map((id) => [
          id,
          {
            id,
            type: readCacheFixture(questionTypes, [id]) || 'binary',
            prompt: prompts[id] || id,
            ...questionFields[id],
          },
        ]),
      ),
      questionResponses: Object.fromEntries(
        Object.keys(saved).map((qid) => [qid, { [ACCOUNT]: JSON.stringify(savedRow(qid)) }]),
      ),
      pendingQuestionMetadata: {},
    },
  });
  jest
    .spyOn(cacheScripts, 'readCache')
    .mockImplementation(async (namespace) => (namespace === 'questionsCache' ? cache() : {}));
  jest
    .spyOn(cacheScripts, 'peekCacheSync')
    .mockImplementation((namespace) => (namespace === 'questionsCache' ? cache() : null));
  jest.spyOn(savedAnswersLoader, 'loadSessionInterviewSavedAnswers').mockResolvedValue(null);
};

const mountPile = async () => {
  let engine: SurveyQuestionsRuntimeEngine | null = null;
  const strategy = createPileViewRuntimeStrategy();
  const renderPile = strategy.render;
  strategy.render = (current) => {
    engine = current;
    return presentFixture(renderPile)(current);
  };
  const view = renderSurveyPileViewMode({
    minifiedMode: 'pile',
    network: { id: 84532 },
    networkChainId: 84532,
    account: ACCOUNT,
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
    isStandalone: true,
  });
  await waitFor(() => expect(engine?.state?.pileQuestions?.length).toBe(3), { timeout: 8000 });
  await settle();
  return { view, engine: () => engine };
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

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
  });

const draftText = () =>
  Object.keys(sessionStorage)
    .filter((key) => key.startsWith('dg:surveyDraft:'))
    .map((key) => sessionStorage.getItem(key))
    .join('\n');

beforeEach(() => {
  questionTypes = {};
  prompts = {};
  questionFields = {};
  saved = { q1: { answer: field('Agree') }, q2: { answer: field('Agree') }, q3: { answer: field('Agree') } };
});

afterEach(() => {
  jest.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

it('keeps newer saved answers for questions the draft never edited', async () => {
  mockCaches();
  const tabA = await mountPile();
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(tabA.engine()).handleAnswerPile('q1', 'Disagree', { afterUpdate: resolve }),
      ),
  );
  await settle();
  tabA.view.unmount();

  // Another device changes q2, which this tab never edited.
  saved.q2 = { answer: field('Disagree') };
  const reloaded = await mountPile();
  const slice = presentFixture(reloaded.engine()).state.surveysResponseState[0];

  expect(readCacheFixture(slice, ['answers', 'q1', 'value'])).toBe('Disagree');
  expect(readCacheFixture(slice, ['answers', 'q2', 'value'])).toBe('Disagree');
  expect(presentFixture(reloaded.engine()).state.editBaseline.answers.q2.value).toBe('Disagree');
  expect(Array.from(presentFixture(reloaded.engine()).getChangedQidsAndFields(0).changedQids)).toEqual(['q1']);
});

it('keeps a comment draft when only the saved answer changed elsewhere', async () => {
  mockCaches();
  const tabA = await mountPile();
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(tabA.engine()).handleAdditionalPile('q1', 'Note from tab A', { afterUpdate: resolve }),
      ),
  );
  await settle();
  tabA.view.unmount();

  saved.q1 = { answer: field('Disagree') };
  const reloaded = await mountPile();
  const slice = presentFixture(reloaded.engine()).state.surveysResponseState[0];

  expect(readCacheFixture(slice, ['answers', 'q1', 'value'])).toBe('Disagree');
  expect(readCacheFixture(slice, ['additionalComments', 'q1', 'value'])).toBe('Note from tab A');
  expect(Array.from(presentFixture(reloaded.engine()).getChangedQidsAndFields(0).changedQids)).toEqual(['q1']);
});

it('drops a comment draft when the saved comment changed elsewhere', async () => {
  mockCaches();
  const tabA = await mountPile();
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(tabA.engine()).handleAdditionalPile('q1', 'Note from tab A', { afterUpdate: resolve }),
      ),
  );
  await settle();
  tabA.view.unmount();

  saved.q1 = { answer: field('Agree'), additional: field('Note from another device') };
  const reloaded = await mountPile();
  const slice = presentFixture(reloaded.engine()).state.surveysResponseState[0];

  expect(readCacheFixture(slice, ['additionalComments', 'q1', 'value'])).toBe('Note from another device');
  expect(presentFixture(reloaded.engine()).getPendingEditStats().total).toBe(0);
});

it('never writes the plaintext of a decrypted saved answer into drafts', async () => {
  const { buildSelfQuestionDecryptSuccessState } = require('./surveyToolDecryptFlow');
  saved.q1 = { answer: field('*', { encrypted: true, hash: '0xhash', encryptedPortion: ENVELOPE }) };
  mockCaches();
  const pile = await mountPile();
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(pile.engine()).setState(
          (prev: SurveyQuestionsState) =>
            buildSelfQuestionDecryptSuccessState(
              prev,
              {
                surveyIndex: 0,
                questionId: 'q1',
                clearMode: 'both',
                didUpdate: true,
                baselineSlice: prev.editBaseline,
                decryptedStateSlice: { answers: { q1: { value: PLAINTEXT } }, additionalComments: {} },
              },
              <T>(value: T): T => JSON.parse(JSON.stringify(value)),
            ),
          resolve,
        ),
      ),
  );
  expect(
    readCacheFixture(presentFixture(presentFixture(pile.engine()).state.surveysResponseState[0].answers), [
      'q1',
      'value',
    ]),
  ).toBe(PLAINTEXT);

  // A later edit elsewhere persists the draft; the decrypted answer is not an edit.
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(pile.engine()).handleAnswerPile('q2', 'Disagree', { afterUpdate: resolve }),
      ),
  );
  await act(async () => presentFixture(pile.engine()).persistDraft());

  expect(draftText()).toContain('Disagree');
  expect(draftText()).not.toContain(PLAINTEXT);
});

it('drops an older draft after the saved answer is cleared elsewhere', async () => {
  mockCaches();
  const tabA = await mountPile();
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(tabA.engine()).handleAnswerPile('q1', 'Disagree', { afterUpdate: resolve }),
      ),
  );
  await settle();
  tabA.view.unmount();
  saved.q1 = { answer: field('') };
  const reloaded = await mountPile();
  expect(
    readCacheFixture(presentFixture(presentFixture(reloaded.engine()).state.surveysResponseState[0].answers), [
      'q1',
      'value',
    ]),
  ).toBe('');
  expect(presentFixture(reloaded.engine()).getPendingEditStats().total).toBe(0);
});

it.each([
  ['0', '00'],
  ['9007199254740992', '9007199254740993'],
  ['01', '1'],
  ['Earlier text', 'Different text'],
])('keeps text edits from %s to %s in answers, comments and submission differences', async (before, after) => {
  questionTypes.q1 = 'freeform';
  saved.q1 = { answer: field(before, { hash: 'saved-hash' }), additional: field(before, { hash: 'saved-note-hash' }) };
  mockCaches();
  const pile = await mountPile();
  await run(
    () =>
      new Promise((resolve) => presentFixture(pile.engine()).handleAnswerPile('q1', after, { afterUpdate: resolve })),
  );
  await run(
    () =>
      new Promise((resolve) =>
        presentFixture(pile.engine()).handleAdditionalPile('q1', after, { afterUpdate: resolve }),
      ),
  );
  const slice = presentFixture(pile.engine()).state.surveysResponseState[0];
  expect(readCacheFixture(slice, ['answers', 'q1', 'value'])).toBe(after);
  expect(readCacheFixture(slice, ['additionalComments', 'q1', 'value'])).toBe(after);
  expect(
    presentFixture(pile.engine()).computeModifiedQuestionsCount(
      presentFixture(pile.engine()).state.editBaseline,
      slice,
    ),
  ).toBe(1);
  const diff = presentFixture(pile.engine()).getChangedQidsAndFields(0);
  expect([...diff.changedQids]).toEqual(['q1']);
  expect(diff.changedMap.q1).toMatchObject({ answer: 1, additional: 1 });
});

it('treats a numeric rating as unchanged but keeps numeric-looking comments exact', async () => {
  questionTypes.q1 = 'rating';
  saved.q1 = { answer: field(5), additional: field('01', { hash: 'saved-note-hash' }) };
  mockCaches();
  const pile = await mountPile();
  await run(
    () => new Promise((resolve) => presentFixture(pile.engine()).handleAnswerPile('q1', '5', { afterUpdate: resolve })),
  );
  expect(presentFixture(pile.engine()).getPendingEditStats().total).toBe(0);
  await run(
    () =>
      new Promise((resolve) => presentFixture(pile.engine()).handleAdditionalPile('q1', '1', { afterUpdate: resolve })),
  );
  expect(
    readCacheFixture(presentFixture(presentFixture(pile.engine()).state.surveysResponseState[0].additionalComments), [
      'q1',
      'value',
    ]),
  ).toBe('1');
  expect(presentFixture(pile.engine()).getChangedQidsAndFields(0).changedMap.q1).toMatchObject({ additional: 1 });
  expect(presentFixture(pile.engine()).getChangedQidsAndFields(0).changedMap.q1).not.toHaveProperty('answer');
});

it.each([
  ['multichoice', { options: ['A', 'B'] }, { singleSelect: true }],
  ['multichoice', { options: ['A', 'B', 'C'] }, { maxSelections: 2 }],
  ['multichoice', { options: ['AB', 'C'] }, { options: ['A', 'BC'] }],
  ['rating', { scale: { min: 1, max: 5 } }, { scale: { min: 1, max: 10 } }],
  ['quadratic', { options: ['A', 'B'], voiceCredits: 20 }, { voiceCredits: 5 }],
] as const)('defers wording when %s answer controls change from %j by %j', async (type, initial, changes) => {
  questionTypes.q2 = type;
  questionFields.q2 = initial;
  delete saved.q2;
  mockCaches();
  const pile = await mountPile();
  const engine = () => presentFixture(pile.engine());
  await run(() => new Promise((resolve) => engine().handleAnswerPile('q1', 'Disagree', { afterUpdate: resolve })));
  const selected = 'singleSelect' in changes;
  if (selected) {
    await run(() => new Promise((resolve) => engine().handleAnswerPile('q2', ['A', 'B'], { afterUpdate: resolve })));
  }
  prompts = { q2: 'New wording incompatible with the previous controls' };
  questionFields.q2 = { ...initial, ...changes };
  await run(() => pile.view.rerenderSurveyQuestions({ questionsCacheNonce: 5 }));
  await settle();
  for (const cards of [engine().state.pileQuestions, engine().state.allQuestionsForFilter]) {
    expect(cards).toContainEqual(expect.objectContaining({ id: 'q2', prompt: 'q2', ...initial }));
  }
  expect(readCacheFixture(engine().state.surveysResponseState[0], ['answers', 'q1', 'value'])).toBe('Disagree');
  if (selected) {
    expect(readCacheFixture(engine().state.surveysResponseState[0], ['answers', 'q2', 'value'])).toEqual(['A', 'B']);
  }
});

it('shows new wording beside an unsent answer, and keeps the answer, the order and a changed type', async () => {
  mockCaches();
  const pile = await mountPile();
  const engine = () => presentFixture(pile.engine());
  const cards = () =>
    engine().state.pileQuestions.map(({ id, type, prompt }: Record<string, string>) => [id, type, prompt]);
  await run(() => new Promise((resolve) => engine().handleAnswerPile('q1', 'Disagree', { afterUpdate: resolve })));
  const before = cards();

  prompts = { q1: 'q1, reworded', q2: 'q2, now another kind of question' };
  questionTypes = { q2: 'freeform' };
  await run(() => pile.view.rerenderSurveyQuestions({ questionsCacheNonce: 3 }));
  await settle();

  // An unsent answer may not fit a question whose type changed, so that one waits for a full reload.
  expect(cards()).toEqual(
    before.map(([id, type, prompt]: string[]) => [id, type, id === 'q1' ? 'q1, reworded' : prompt]),
  );
  // The interview and the filter read this second list.
  const listed = Object.fromEntries(
    engine().state.allQuestionsForFilter.map(({ id, prompt }: Record<string, string>) => [id, prompt]),
  );
  expect(listed).toEqual({ q1: 'q1, reworded', q2: 'q2', q3: 'q3' });
  expect(readCacheFixture(engine().state.surveysResponseState[0], ['answers', 'q1', 'value'])).toBe('Disagree');
  expect(Array.from(engine().getChangedQidsAndFields(0).changedQids)).toEqual(['q1']);
});
