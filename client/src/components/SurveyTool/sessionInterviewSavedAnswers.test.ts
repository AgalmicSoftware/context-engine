import { LegacyOwnResponseListingError } from '../../utilities/storage/storageClient';
import {
  loadSessionInterviewSavedAnswers,
  mergeInterviewSavedAnswerBaseline,
  type InterviewSavedAnswerDiffDeps,
} from './sessionInterviewSavedAnswers';
import { responseValuesEqual } from './responseValueEquality';
import { loadWorkerResponses } from '../../utilities/survey/workerResponseHydration';
import { surveyQuestionReadsPort } from '../../domains/surveys/surveyQuestionReadsPort';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
jest.mock('../../utilities/survey/workerResponseHydration', () => ({
  ...jest.requireActual<typeof import('../../utilities/survey/workerResponseHydration')>(
    '../../utilities/survey/workerResponseHydration',
  ),
  loadWorkerResponses: jest.fn(),
}));
jest.mock('../../domains/surveys/surveyQuestionReadsPort', () => ({
  surveyQuestionReadsPort: { getResponseHash: jest.fn(), getResponse: jest.fn() },
}));
const base = {
  questionIds: ['q1', 'q2'],
  account: '0xabc',
  sessionSlug: 'alpha',
  sessionConfig: {},
  signal: new AbortController().signal,
};
beforeEach(() => {
  jest.resetAllMocks();
});
it('uses strict per-account chain reads, distinguishing missing answers from failed reads', async () => {
  jest.mocked(surveyQuestionReadsPort.getResponseHash).mockResolvedValueOnce('hash').mockResolvedValueOnce(null);
  jest.mocked(surveyQuestionReadsPort.getResponse).mockResolvedValue({ answer: { value: 'latest' } });
  await expect(loadSessionInterviewSavedAnswers(base)).resolves.toEqual([
    { questionID: 'q1', answer: { value: 'latest' }, _consentOwnRead: true },
  ]);
  expect(surveyQuestionReadsPort.getResponseHash).toHaveBeenCalledWith(
    undefined,
    '0xabc',
    'q1',
    {},
    { throwOnError: true },
  );
  jest.mocked(surveyQuestionReadsPort.getResponseHash).mockRejectedValue(new Error('RPC unavailable'));
  await expect(loadSessionInterviewSavedAnswers(base)).rejects.toThrow('RPC unavailable');
});
it('chooses the latest Hosted edit with stable same-time ordering', async () => {
  const row = {
    questionId: 'q1',
    responder: '0xabc',
    timestamp: 2,
    storageRefId: 'ref-b',
    response: { answer: 'latest' },
  };
  jest
    .mocked(loadWorkerResponses)
    .mockResolvedValue([
      row,
      { ...row, storageRefId: 'ref-a', response: { answer: 'older' } },
      { ...row, timestamp: 1, storageRefId: 'ref-z', response: { answer: 'oldest' } },
    ]);
  await expect(
    loadSessionInterviewSavedAnswers({
      ...base,
      sessionConfig: { sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE) },
    }),
  ).resolves.toEqual([
    {
      answer: 'latest',
      questionID: 'q1',
      _responseTimestamp: 2,
      _responseStorageRefId: 'ref-b',
      _consentOwnRead: true,
    },
  ]);
  expect(loadWorkerResponses).toHaveBeenCalledWith(expect.objectContaining({ ownResponses: true, account: '0xabc' }));
});
it('loads saved answers when one of them was stored under this link for another session', async () => {
  const sessionId = `0x${'5'.repeat(32)}`;
  const sessionConfig = {
    slug: 'alpha',
    sessionId,
    corsWorkerUrl: 'https://alpha-worker.example.test/',
    sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    storageProfile: {
      backend: 'cloudflare',
      resources: { questions: 'active', surveys: 'active', responses: 'active' },
      payloadAccessControl: { gate: 'role_gate', encryption: 'worker_envelope', mode: 'worker_sbt_gate' },
    },
  };
  const payloads: Record<string, Record<string, unknown>> = {
    here: { sessionSlug: 'alpha', sessionId, questionID: 'q1', answer: 'Agree' },
    elsewhere: { sessionSlug: 'alpha', sessionId: `0x${'9'.repeat(32)}`, questionID: 'q2', answer: 'Disagree' },
  };
  const actual = jest.requireActual<typeof import('../../utilities/survey/workerResponseHydration')>(
    '../../utilities/survey/workerResponseHydration',
  );
  jest.mocked(loadWorkerResponses).mockImplementation((options) =>
    actual.loadWorkerResponses(options, {
      listSessionStorageRefsPage: async () => ({
        items: Object.keys(payloads).map((id) => ({
          storageRef: { id },
          metadata: { responder: '0xabc', createdAt: '2026-11-20T12:00:00Z' },
        })),
        cursor: null,
        listComplete: true,
      }),
      readSessionStorageBlob: async ({ storageRef }: any) => new Response(JSON.stringify(payloads[storageRef.id])),
    }),
  );
  const onOtherSession = jest.fn();
  const saved = await loadSessionInterviewSavedAnswers({ ...base, sessionConfig, onOtherSession });
  // Only this session's answer: q2 stays unanswered here, so its draft is kept, shown and submitted as new.
  expect(saved?.map((row) => [row.questionID, row.answer])).toEqual([['q1', 'Agree']]);
  expect(onOtherSession).toHaveBeenCalledTimes(1);
});
const field = (value: unknown, policy: Record<string, unknown> = {}) => ({
  value,
  encrypted: false,
  encryptionAudience: 'self',
  encryptionGateId: null,
  audienceMode: 'explicit',
  hash: '',
  encryptedPortion: '',
  ...policy,
});
const slice = ({
  answers = {},
  additionalComments = {},
  importance = {},
  conviction = {},
}: Record<string, Record<string, unknown>> = {}) => ({ answers, additionalComments, importance, conviction });
const diff: InterviewSavedAnswerDiffDeps = {
  normalizeQuestionIdKey: (questionId: string) => questionId.trim().toLowerCase(),
  valuesEqual: (a: unknown, b: unknown) => responseValuesEqual(a, b),
  getDefaultResponseEncryptionAudience: () => 'self',
  normalizeResponseEncryptionAudience: (audience: unknown) => audience,
  getDefaultResponseEncryptionAudienceForQid: () => 'self',
  resolveFieldEncryptionGateId: (entry) => entry?.encryptionGateId ?? null,
  normalizeFieldAudienceMode: (mode) => mode || 'explicit',
};

it('keeps pending interview material in memory when another saved answer loads', () => {
  const pending = {
    ...slice({ answers: { q1: field('Edited') } }),
    interviewProvenance: { q1: { interviewId: 'i', includeAiProvenance: false } },
    interviewTranscripts: { i: 'Draft' },
  };
  const merged = mergeInterviewSavedAnswerBaseline(
    pending,
    slice(),
    slice({ answers: { q2: field('Agree') } }),
    ['q2'],
    diff,
  );
  expect(merged.slice).toMatchObject(pending);
  expect(merged.baseline).not.toHaveProperty('interviewTranscripts');
  expect(merged.baseline.interviewProvenance).not.toHaveProperty('q1');
});

it('merges the saved baseline without discarding in-flight local edits or unrelated questions', () => {
  const merged = mergeInterviewSavedAnswerBaseline(
    slice({ answers: { q1: field('local edit'), q2: field('old'), q3: field('unrelated') }, importance: { q1: 0 } }),
    slice({ answers: { q1: field('old'), q2: field('old') }, importance: { q1: 0 } }),
    slice({ answers: { q1: field('saved'), q2: field('latest') }, importance: { q1: 4 } }),
    ['q1', 'q2'],
    diff,
  );
  expect(merged.slice.answers).toEqual({ q1: field('local edit'), q2: field('latest'), q3: field('unrelated') });
  expect(merged.baseline.answers).toEqual({ q1: field('saved'), q2: field('latest') });
  expect(merged.slice.importance.q1).toBe(4);
});

it('keeps a locally changed answer and comment when saved answers load', () => {
  const merged = mergeInterviewSavedAnswerBaseline(
    slice({ answers: { q1: field('Agree') }, additionalComments: { q1: field('My reason') } }),
    slice({ answers: { q1: field('Disagree') }, additionalComments: { q1: field('') } }),
    slice({ answers: { q1: field('Disagree') }, additionalComments: { q1: field('Saved reason') } }),
    ['q1'],
    diff,
  );
  expect(merged.slice.answers.q1).toEqual(field('Agree'));
  expect(merged.slice.additionalComments.q1).toEqual(field('My reason'));
  expect(merged.baseline.additionalComments.q1).toEqual(field('Saved reason'));
});

it('keeps local encryption, audience, and gate changes when the answer text is unchanged', () => {
  const plain = field('Agree');
  const encryptedSelf = field('Agree', { encrypted: true });
  const gated = (gateId: string) =>
    field('Agree', { encrypted: true, encryptionAudience: 'gate', encryptionGateId: gateId });
  const merged = mergeInterviewSavedAnswerBaseline(
    slice({ answers: { q1: encryptedSelf, q2: gated('gate-1'), q3: gated('gate-2') } }),
    slice({ answers: { q1: plain, q2: encryptedSelf, q3: gated('gate-1') } }),
    slice({ answers: { q1: plain, q2: encryptedSelf, q3: gated('gate-1') } }),
    ['q1', 'q2', 'q3'],
    diff,
  );
  expect(merged.slice.answers).toEqual({ q1: encryptedSelf, q2: gated('gate-1'), q3: gated('gate-2') });
});

it('keeps a local edit whose saved answer is missing', () => {
  const merged = mergeInterviewSavedAnswerBaseline(
    slice({ answers: { q1: field('Agree') } }),
    slice({ answers: { q1: field('Disagree') } }),
    slice(),
    ['q1'],
    diff,
  );
  expect(merged.slice.answers.q1).toEqual(field('Agree'));
  expect(merged.baseline.answers).toEqual({});
});

it('lets untouched local state, including re-derived metadata, take the refreshed saved answer', () => {
  const saved = field('Agree', { hash: '0xsaved' });
  const merged = mergeInterviewSavedAnswerBaseline(
    slice({
      answers: {
        q1: field('Disagree', { encrypted: true, encryptedPortion: 'ciphertext-b', hash: '0xlocal' }),
        q2: field('Unsure'),
      },
    }),
    slice({
      answers: { q1: field('Disagree', { encrypted: true, encryptedPortion: 'ciphertext-a' }), q2: field('Unsure') },
    }),
    slice({ answers: { q1: saved } }),
    ['q1', 'q2'],
    diff,
  );
  expect(merged.slice.answers).toEqual({ q1: saved });
  expect(merged.baseline.answers).toEqual({ q1: saved });
});

it('requests the public-cache fallback only for the verified legacy listing', async () => {
  const options = {
    ...base,
    sessionConfig: { sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE) },
  };
  jest.mocked(loadWorkerResponses).mockRejectedValueOnce(new LegacyOwnResponseListingError());
  await expect(loadSessionInterviewSavedAnswers(options)).resolves.toBeNull();
  jest
    .mocked(loadWorkerResponses)
    .mockRejectedValueOnce(new Error('This Worker could not verify your complete saved answers.'));
  await expect(loadSessionInterviewSavedAnswers(options)).rejects.toThrow('complete saved answers');
});

it.each(['answers', 'additionalComments'] as const)(
  'keeps a blank %s encryption policy when no saved row exists',
  (key) => {
    const blankLocked = field('', { encrypted: true });
    const merged = mergeInterviewSavedAnswerBaseline(
      slice({ [key]: { q1: blankLocked } }),
      slice({ [key]: { q1: field('') } }),
      slice(),
      ['q1'],
      diff,
    );
    expect(merged.slice[key].q1).toEqual(blankLocked);
    expect(merged.baseline[key]).toEqual({});
  },
);

it('removes untouched values and numeric ratings when the refreshed saved row is absent', () => {
  const previous = slice({
    answers: { q1: field('Old answer') },
    additionalComments: { q1: field('Old comment') },
    importance: { q1: 7, q2: 0 },
    conviction: { q1: 0, q2: 5 },
  });
  const merged = mergeInterviewSavedAnswerBaseline(previous, previous, slice(), ['q1', 'q2'], diff);
  expect(merged.slice).toEqual(slice());
  expect(merged.baseline).toEqual({ ...slice(), interviewProvenance: {} });
});

it.each(['answers', 'additionalComments'] as const)(
  'keeps an explicit blank %s lock against a saved empty public field',
  (key) => {
    const locked = field('', { encrypted: true });
    const publicBlank = field('');
    const merge = (savedField: ReturnType<typeof field>, current = locked) =>
      mergeInterviewSavedAnswerBaseline(
        slice({ [key]: { q1: current } }),
        slice({ [key]: { q1: publicBlank } }),
        slice({ [key]: { q1: savedField } }),
        ['q1'],
        diff,
      );
    const blank = merge(publicBlank);
    expect(blank.slice[key].q1).toEqual(locked);
    expect(blank.baseline[key].q1).toEqual(publicBlank);
    for (const savedField of [field('Saved text'), field('*', { encrypted: true, encryptedPortion: 'saved-cipher' })]) {
      const result = merge(savedField);
      expect(result.slice[key].q1).toEqual(savedField);
      expect(result.baseline[key].q1).toEqual(savedField);
    }
    expect(merge(publicBlank, field('', { encrypted: true, audienceMode: 'inherited' })).slice[key].q1).toEqual(
      publicBlank,
    );
  },
);

it.each(['answers', 'additionalComments'] as const)(
  'recognizes inherit as a blank lock only for comments when merging %s',
  (key) => {
    const inherited = field('', { encrypted: true, audienceMode: 'inherit' });
    const publicBlank = field('');
    const merged = mergeInterviewSavedAnswerBaseline(
      slice({ [key]: { q1: inherited } }),
      slice({ [key]: { q1: publicBlank } }),
      slice({ [key]: { q1: publicBlank } }),
      ['q1'],
      diff,
    );
    expect(merged.slice[key].q1).toEqual(key === 'additionalComments' ? inherited : publicBlank);
    expect(merged.baseline[key].q1).toEqual(publicBlank);
  },
);

it('never lets a copy read without research material replace the consent the page holds', () => {
  const whole = { includePredictionComparison: true, predictionComparison: { version: 2 }, consentSavedAt: 1 };
  const withheld = { consentWithheld: true, consentSavedAt: 2 };
  const merged = mergeInterviewSavedAnswerBaseline(
    slice({ answers: { q1: field('Agree') } }),
    { ...slice({ answers: { q1: field('Agree') } }), interviewProvenance: { q1: whole } },
    {
      ...slice({ answers: { q1: field('Agree'), q2: field('Agree') } }),
      interviewProvenance: { q1: withheld, q2: withheld },
    },
    ['q1', 'q2'],
    diff,
  );
  // Where the page holds nothing, the stripped copy is all there is, and stays marked as such.
  expect(merged.baseline.interviewProvenance).toEqual({ q1: whole, q2: withheld });
});

it('keeps a confirmed withdrawal when loading a card from a stale cache for interview review', () => {
  const own = {
    includePredictionComparison: false,
    consentReadAuthority: 'own',
    consentSavedAt: 2,
  };
  const stale = { includePredictionComparison: true, consentSavedAt: 2 };
  const newer = {
    includePredictionComparison: true,
    consentReadAuthority: 'own',
    consentSavedAt: 3,
  };
  const merged = mergeInterviewSavedAnswerBaseline(
    slice(),
    { ...slice(), interviewProvenance: { q1: own, q2: own, q3: own } },
    {
      ...slice(),
      interviewProvenance: {
        q1: stale,
        q2: { ...stale, consentSavedAt: 1 },
        q3: newer,
      },
    },
    ['q1', 'q2', 'q3'],
    diff,
  );
  expect(merged.baseline.interviewProvenance).toEqual({
    q1: own,
    q2: own,
    q3: newer,
  });
});

it.each([true, false])(
  'never infers research permission from a tied storage ID (shared first: %s)',
  async (sharedFirst) => {
    const row = { questionId: 'q1', responder: '0xabc', timestamp: 20 };
    const shared = {
      ...row,
      storageRefId: 'z',
      response: {
        answer: 'stable',
        interviewProvenance: { source: { platform: 'test' }, predictionComparison: { version: 2 } },
      },
    };
    const withdrawn = {
      ...row,
      storageRefId: 'a',
      response: { answer: 'other', interviewProvenance: { source: { platform: 'test' } } },
    };
    const rows = sharedFirst ? [shared, withdrawn] : [withdrawn, shared];
    jest.mocked(loadWorkerResponses).mockResolvedValueOnce(rows);
    const options = {
      ...base,
      sessionConfig: { sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE) },
    };
    const [saved] = (await loadSessionInterviewSavedAnswers(options))!;
    expect(saved.answer).toBe('stable');
    expect(saved.interviewProvenance).toMatchObject({ source: { platform: 'test' } });
    expect(saved.interviewProvenance).not.toHaveProperty('predictionComparison');

    jest.mocked(loadWorkerResponses).mockResolvedValueOnce([...rows, { ...shared, timestamp: 21, storageRefId: 'b' }]);
    const [newer] = (await loadSessionInterviewSavedAnswers(options))!;
    expect(newer.interviewProvenance).toHaveProperty('predictionComparison');
  },
);
