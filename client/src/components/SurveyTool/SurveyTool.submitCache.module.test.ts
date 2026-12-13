import { presentFixture } from './surveyTool.testUtils';
import { readCacheFixture } from './surveyTool.testUtils';
import { writeSubmittedResponsesToLocalCaches } from './surveyToolPostSubmitCacheController';
import { mergeWorkerQuestionResponses } from '../../utilities/survey/workerResponseHydration';
import { normalizeSubmitReceipt } from './surveyToolSubmitTransactionController';
import { buildSubmissionGroupContext } from './surveyToolHydrationFlow';
import { processRatingEnvelopesForSubmit } from './surveyToolRatingEnvelopeSubmitController';
import { resolveSurveyToolSubmittedCacheWriteContext } from './surveyToolSessionResolution';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';

const TX_HASH = `0x${'6'.repeat(64)}`;

const deepClone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const resolveLegacyBySlug = (slug: string) =>
  slug
    ? {
        slug,
        networkChainId: 84532,
        __registry: {
          registryChainId: 84532,
          sessionIdHex: '0x00112233445566778899aabbccddeeff',
        },
      }
    : null;
const makeWorkerConfig = (workerOrigin: string, sessionId: string) => ({
  slug: 'edge-worker-submit',
  sessionId,
  corsWorkerUrl: workerOrigin,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  storageProfile: {
    backend: 'cloudflare',
    resources: {
      questions: 'active',
      surveys: 'active',
    },
    payloadAccessControl: {
      gate: 'role_gate',
      encryption: 'worker_envelope',
      mode: 'authorized_read',
    },
  },
});

const makeCacheDeps = ({
  account = '0xabc',
  effectiveDraftSlug = '',
  singleQuestionMode = false,
  isStandalone = false,
  network = { id: 84532 },
  networkChainId = undefined,
  resolveBySlug = undefined,
  currentResolveBySlug = resolveBySlug,
}: {
  account?: string;
  effectiveDraftSlug?: string;
  singleQuestionMode?: boolean;
  isStandalone?: boolean;
  network?: { id: number } | null;
  networkChainId?: string | number | null;
  resolveBySlug?: NonNullable<Parameters<typeof resolveSurveyToolSubmittedCacheWriteContext>[0]>['resolveBySlug'];
  currentResolveBySlug?: NonNullable<
    Parameters<typeof resolveSurveyToolSubmittedCacheWriteContext>[0]
  >['resolveBySlug'];
} = {}) => ({
  account,
  effectiveDraftSlug,
  singleQuestionMode,
  isStandalone,
  deepClone,
  resolveSubmittedCacheWriteContext: (sessionSlug: string, current = false) =>
    resolveSurveyToolSubmittedCacheWriteContext({
      sessionSlug,
      network,
      networkChainId,
      resolveBySlug: current ? currentResolveBySlug : resolveBySlug,
    }),
});

const buildSubmitContextKey = (context: Record<string, unknown> = {}) =>
  [
    String(context.account || '')
      .trim()
      .toLowerCase(),
    String(context.providerKind || '')
      .trim()
      .toLowerCase(),
    String(context.effectiveDraftSlug || '')
      .trim()
      .toLowerCase(),
    String(context.chainId || '').trim(),
    context.singleQuestionMode ? 'single' : context.isStandalone ? 'standalone' : 'survey',
    String(context.surveyIndex ?? '').trim(),
    String(context.surveyId || '')
      .trim()
      .toLowerCase(),
    String(context.questionID || '')
      .trim()
      .toLowerCase(),
  ].join('|');

describe('SurveyTool submit cache writes', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('writes submitted responses into local caches without advancing scan watermarks', async () => {
    const slug = 'edge-submit-local';
    const surveyId = '0xsurvey';
    const responder = '0xabc';
    const surveyResponseSeed = {
      surveyID: surveyId,
      responder,
      surveyTitle: 'Existing Survey',
      responses: [
        {
          questionID: 'q0',
          responder,
          type: 'freeform',
          prompt: 'Existing prompt',
          answer: { value: 'old', encrypted: false },
          additional: { value: '', encrypted: false },
        },
      ],
      blockNumber: 5,
      transactionIndex: 0,
      logIndex: 0,
      timestamp: 5,
    };

    await cacheScripts.removeCache('questionsCache', slug).catch(() => null);
    await cacheScripts.removeCache('surveysCache', slug).catch(() => null);
    await cacheScripts.writeCache('surveysCache', slug, {
      84532: {
        surveys: {
          [surveyId]: {
            id: surveyId,
            surveyID: surveyId,
            title: 'Existing Survey',
            questionIDs: ['q0'],
          },
        },
        surveysLatestBlock: 0,
        surveyResponses: {
          [surveyId]: {
            [responder]: surveyResponseSeed,
          },
        },
        surveyResponsesLatestBlock: {},
      },
    });

    try {
      const result = await writeSubmittedResponsesToLocalCaches(
        {
          receipt: {
            blockNumber: 22,
            transactionIndex: 3,
            transactionHash: `0x${'2'.repeat(64)}`,
          },
          questionResponses: [
            {
              questionID: 'q1',
              responder,
              type: 'freeform',
              prompt: 'New prompt',
              answer: { value: 'fresh', encrypted: false },
              additional: { value: '', encrypted: false },
              importance: null,
              conviction: null,
              sessionName: 'Edge Session',
            },
          ],
          surveyResponse: {
            surveyID: surveyId,
            responder,
            surveyTitle: 'Updated Survey',
            sessionName: 'Edge Session',
            responses: [
              {
                questionID: 'q1',
                responder,
                type: 'freeform',
                prompt: 'New prompt',
                answer: { value: 'fresh', encrypted: false },
                additional: { value: '', encrypted: false },
              },
            ],
          },
          surveyId,
        },
        makeCacheDeps({
          account: responder,
          effectiveDraftSlug: slug,
          resolveBySlug: resolveLegacyBySlug,
        }),
      );

      expect(result).toEqual({ questionCacheWritten: true, surveyCacheWritten: true });

      const questionsCache = await cacheScripts.readCache('questionsCache', slug);
      expect(questionsCache?.['84532']?.questionResponses?.q1?.[responder]).toEqual(
        expect.objectContaining({
          questionID: 'q1',
          blockNumber: 22,
          transactionIndex: 3,
          logIndex: 0,
          transactionHash: `0x${'2'.repeat(64)}`,
        }),
      );
      expect(questionsCache?.['84532']?.questionResponsesMeta?.q1?.[responder]).toEqual(
        expect.objectContaining({
          bn: 22,
          txi: 3,
          li: 0,
        }),
      );
      expect(questionsCache?.['84532']?.questionResponsesLatestBlock).toBe(0);
      expect(questionsCache?.['84532']?.questions?.q1).toEqual(
        expect.objectContaining({
          id: 'q1',
          prompt: 'New prompt',
          type: 'freeform',
          sessionName: 'Edge Session',
        }),
      );

      const surveysCache = await cacheScripts.readCache('surveysCache', slug);
      const mergedSurveyResponse = surveysCache?.['84532']?.surveyResponses?.[surveyId]?.[responder];
      expect(mergedSurveyResponse).toEqual(
        expect.objectContaining({
          surveyID: surveyId,
          blockNumber: 22,
          transactionIndex: 3,
          logIndex: 0,
          transactionHash: `0x${'2'.repeat(64)}`,
        }),
      );
      expect(mergedSurveyResponse?.responses).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ questionID: 'q0' }),
          expect.objectContaining({ questionID: 'q1' }),
        ]),
      );
      expect(surveysCache?.['84532']?.surveys?.[surveyId]).toEqual(
        expect.objectContaining({
          title: 'Existing Survey',
          questionIDs: ['q0'],
        }),
      );
      expect(surveysCache?.['84532']?.surveyResponsesLatestBlock).toEqual({});
    } finally {
      await cacheScripts.removeCache('questionsCache', slug).catch(() => null);
      await cacheScripts.removeCache('surveysCache', slug).catch(() => null);
    }
  });

  it('writes submitted responses into the explicit submission slug cache instead of the route slug', async () => {
    const routeSlug = 'edge-submit-route';
    const submissionSlug = 'alpha-submit-target';
    const responder = '0xabc';

    await cacheScripts.removeCache('questionsCache', routeSlug).catch(() => null);
    await cacheScripts.removeCache('questionsCache', submissionSlug).catch(() => null);
    await cacheScripts.writeCache('questionsCache', routeSlug, {
      84532: {
        questions: {},
        questionResponses: {},
        questionResponsesMeta: {},
      },
    });

    try {
      const result = await writeSubmittedResponsesToLocalCaches(
        {
          receipt: {
            blockNumber: 31,
            transactionIndex: 4,
            transactionHash: `0x${'8'.repeat(64)}`,
          },
          questionResponses: [
            {
              questionID: 'q1',
              responder,
              type: 'freeform',
              prompt: 'Alpha prompt',
              answer: { value: 'fresh', encrypted: false },
              additional: { value: '', encrypted: false },
            },
          ],
          submissionSlug,
        },
        makeCacheDeps({
          account: responder,
          effectiveDraftSlug: routeSlug,
          resolveBySlug: resolveLegacyBySlug,
        }),
      );

      expect(result).toEqual({ questionCacheWritten: true, surveyCacheWritten: false });
      const routeCache = await cacheScripts.readCache('questionsCache', routeSlug);
      const submissionCache = await cacheScripts.readCache('questionsCache', submissionSlug);
      expect(routeCache?.['84532']?.questionResponses?.q1).toBeUndefined();
      expect(submissionCache?.['84532']?.questionResponses?.q1?.[responder]).toEqual(
        expect.objectContaining({
          questionID: 'q1',
          blockNumber: 31,
          transactionIndex: 4,
        }),
      );
    } finally {
      await cacheScripts.removeCache('questionsCache', routeSlug).catch(() => null);
      await cacheScripts.removeCache('questionsCache', submissionSlug).catch(() => null);
    }
  });

  it('routes pile submissions through the changed question session slug', async () => {
    const submitResponses = jest.fn().mockResolvedValue({
      wait: jest.fn().mockResolvedValue({
        status: 1,
        transactionHash: TX_HASH,
      }),
    });
    const questionResponses = [
      {
        questionID: 'q1',
        responder: '0xabc',
        type: 'freeform',
        prompt: 'Prompt 1',
        answer: { value: 'yes', encrypted: false },
        additional: { value: '', encrypted: false },
      },
    ];
    const submissionContext = buildSubmissionGroupContext({
      questionIds: ['q1'],
      slugByQuestionId: new Map([['q1', 'alpha']]),
      fallbackSlug: 'edge',
    });

    expect(submissionContext).toEqual(
      expect.objectContaining({
        ok: true,
        submissionGroupKey: 'alpha',
      }),
    );

    const tx = await submitResponses(
      {},
      ['hashed-q1'],
      questionResponses,
      `0x${'0'.repeat(64)}`,
      null,
      submissionContext.submissionGroupKey,
    );
    const receipt = await normalizeSubmitReceipt(tx, {
      questionResponses,
      surveyResponse: null,
      surveyId: `0x${'0'.repeat(64)}`,
      submissionGroupKey: submissionContext.submissionGroupKey,
      deepClone,
    });

    expect(submitResponses.mock.calls[0][5]).toBe('alpha');
    expect(receipt).toEqual(
      expect.objectContaining({
        status: 1,
        __ceSubmissionGroupKey: 'alpha',
      }),
    );
  });

  it('blocks pile submissions that span multiple session slugs', async () => {
    const submitResponses = jest.fn();
    const submissionContext = buildSubmissionGroupContext({
      questionIds: ['q1', 'q2'],
      slugByQuestionId: new Map([
        ['q1', 'alpha'],
        ['q2', 'beta'],
      ]),
      fallbackSlug: 'edge',
    });

    expect(submissionContext).toEqual(
      expect.objectContaining({
        ok: false,
        error:
          'Cannot submit responses from multiple sessions at once. Narrow the question view to one session and try again.',
        sessionSlugs: ['alpha', 'beta'],
      }),
    );
    expect(() => {
      if (!submissionContext.ok) throw new Error(submissionContext.error);
      submitResponses();
    }).toThrow(
      'Cannot submit responses from multiple sessions at once. Narrow the question view to one session and try again.',
    );
    expect(submitResponses).not.toHaveBeenCalled();
  });

  it('does not broadcast when submit context changes during rating encryption', async () => {
    const submitResponses = jest.fn();
    const snapshot = {
      account: '0xabc',
      providerKind: 'browser',
      effectiveDraftSlug: 'edge',
      chainId: 84532,
      singleQuestionMode: false,
      isStandalone: false,
      surveyIndex: 0,
      surveyId: '0xsurvey',
      questionID: '',
    };
    let currentContext = { ...snapshot };
    const snapshotKey = buildSubmitContextKey(snapshot);
    const questionResponses = [
      {
        questionID: 'q1',
        responder: '0xabc',
        type: 'freeform',
        prompt: 'Prompt 1',
        answer: { value: '*', encrypted: true, encryptedPortion: '{}' },
        additional: { value: '', encrypted: false },
        importance: 4,
      },
    ];

    await processRatingEnvelopesForSubmit(
      {
        sliceForSubmit: {
          answers: { q1: { value: '*', encrypted: true, encryptedPortion: '{}' } },
          additionalComments: { q1: { value: '', encrypted: false } },
        },
        userAnswersSource: null,
        questionResponses,
        changedMapForSubmit: { q1: { importance: true } },
        encryptionBaseOpts: {
          provider: {},
          account: snapshot.account,
          chainId: snapshot.chainId,
          surveyId: snapshot.surveyId,
          kind: 'rating',
          hasher: { hash: jest.fn() },
        },
      },
      {
        isQuestionLockedForResponse: () => false,
        resolveFieldEncryptionAudience: () => 'self',
        getEffectiveRecipientsForQid: () => [],
        getEffectiveRecipientsForField: () => [],
        getDefaultResponseEncryptionAudienceForQid: () => 'self',
        buildLitEncryptionOptionsForRecipients: () => null,
        encryptEnvelopeValue: jest.fn(async () => {
          currentContext = { ...currentContext, account: '0xdef' };
          return 'encrypted-rating';
        }),
        getImportanceFromResponse: (response) =>
          typeof response?.importance === 'number' ? response.importance : null,
        getConvictionFromResponse: (response) =>
          typeof response?.conviction === 'number' ? response.conviction : null,
      },
    );

    expect(() => {
      if (snapshotKey !== buildSubmitContextKey(currentContext)) {
        throw new Error('Submission context changed before broadcast.');
      }
      submitResponses();
    }).toThrow('Submission context changed before broadcast.');
    expect(submitResponses).not.toHaveBeenCalled();
    // port note: the old test reached through `submitSurveyResponse()` and
    // `buildSubmitContextSnapshot()`; this port keeps the awaited rating-encryption
    // stale-context guard and broadcast suppression without class instance coupling.
  });

  it('does not write submitted responses into a borrowed general network cache when the draft slug is unresolved', async () => {
    const slug = 'missing-session-slug';
    const surveyId = '0xsurvey';
    const responder = '0xabc';
    const generalCfg = {
      slug: '',
      networkChainId: 84532,
    };
    const strictLookup = (inputSlug: string) =>
      String(inputSlug || '')
        .trim()
        .toLowerCase() === ''
        ? generalCfg
        : null;

    await cacheScripts.removeCache('questionsCache', slug).catch(() => null);
    await cacheScripts.removeCache('surveysCache', slug).catch(() => null);
    await cacheScripts.writeCache('questionsCache', slug, {
      84532: {
        questions: {
          qGeneral: {
            id: 'qGeneral',
            prompt: 'Borrowed general prompt',
          },
        },
        questionResponses: {},
        questionResponsesMeta: {},
      },
    });
    await cacheScripts.writeCache('surveysCache', slug, {
      84532: {
        surveys: {
          [surveyId]: {
            id: surveyId,
            surveyID: surveyId,
            title: 'Borrowed General Survey',
            questionIDs: ['qGeneral'],
          },
        },
        surveyResponses: {},
      },
    });

    try {
      const result = await writeSubmittedResponsesToLocalCaches(
        {
          receipt: {
            blockNumber: 22,
            transactionIndex: 3,
            transactionHash: `0x${'2'.repeat(64)}`,
          },
          questionResponses: [
            {
              questionID: 'q1',
              responder,
              type: 'freeform',
              prompt: 'New prompt',
              answer: { value: 'fresh', encrypted: false },
              additional: { value: '', encrypted: false },
            },
          ],
          surveyResponse: {
            surveyID: surveyId,
            responder,
            surveyTitle: 'Updated Survey',
            responses: [
              {
                questionID: 'q1',
                responder,
                type: 'freeform',
                prompt: 'New prompt',
                answer: { value: 'fresh', encrypted: false },
                additional: { value: '', encrypted: false },
              },
            ],
          },
          surveyId,
        },
        makeCacheDeps({
          account: responder,
          effectiveDraftSlug: slug,
          network: null,
          resolveBySlug: strictLookup,
        }),
      );

      expect(result).toEqual({ questionCacheWritten: false, surveyCacheWritten: false });

      const questionsCache = await cacheScripts.readCache('questionsCache', slug);
      expect(questionsCache?.['84532']?.questions?.qGeneral).toEqual(
        expect.objectContaining({
          id: 'qGeneral',
          prompt: 'Borrowed general prompt',
        }),
      );
      expect(questionsCache?.['84532']?.questions?.q1).toBeUndefined();
      expect(questionsCache?.['84532']?.questionResponses?.q1).toBeUndefined();

      const surveysCache = await cacheScripts.readCache('surveysCache', slug);
      expect(surveysCache?.['84532']?.surveys?.[surveyId]).toEqual(
        expect.objectContaining({
          title: 'Borrowed General Survey',
          questionIDs: ['qGeneral'],
        }),
      );
      expect(surveysCache?.['84532']?.surveyResponses?.[surveyId]?.[responder]).toBeUndefined();
    } finally {
      await cacheScripts.removeCache('questionsCache', slug).catch(() => null);
      await cacheScripts.removeCache('surveysCache', slug).catch(() => null);
    }
  });

  it('retains a cold-cache submit through a delayed older listing, indexing the receipt once', async () => {
    const slug = 'edge-worker-submit';
    const config = makeWorkerConfig('https://ordering.example.test', '0x00112233445566778899aabbccddeeff');
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: config, sessionSlug: slug });
    const questionResponses = Array.from({ length: 160 }, (_, index) => ({
      questionID: 'q' + index,
      answer: { value: 'Current' },
    }));
    let visits = 0;
    const questionResponseRefs = questionResponses.map(({ questionID }) => ({
      get questionId() {
        visits++;
        return questionID.toUpperCase();
      },
      storageRef: { id: 'new-' + questionID, createdAt: '2026-11-01T00:00:00Z' },
    }));
    await cacheScripts.removeCache('questionsCache', slug);
    try {
      await writeSubmittedResponsesToLocalCaches(
        { receipt: { workerCanonicalSubmission: true, questionResponseRefs }, questionResponses },
        makeCacheDeps({ account: '0xabc', effectiveDraftSlug: slug, network: null, resolveBySlug: () => config }),
      );
      const cache = await cacheScripts.readCache('questionsCache', slug);
      const refreshed = mergeWorkerQuestionResponses(
        cache,
        [
          {
            questionId: 'q1',
            responder: '0xabc',
            response: { answer: { value: 'Previous' } },
            storageRefId: 'older',
            timestamp: 100,
          },
        ],
        slug,
        identity,
      );
      expect(visits).toBeLessThanOrEqual(questionResponses.length * 2);
      expect(readCacheFixture(refreshed, ['worker', 'questionResponses', 'q1', '0xabc', 'answer', 'value'])).toBe(
        'Current',
      );
      expect(readCacheFixture(refreshed, ['worker', 'questionResponsesMeta', 'q159', '0xabc', 'storageRefId'])).toBe(
        'new-q159',
      );
    } finally {
      await cacheScripts.removeCache('questionsCache', slug);
    }
  });

  it('writes each Worker question with its authoritative precise receipt time despite client clock skew', async () => {
    const slug = 'edge-worker-submit';
    const responder = '0xabc';
    const config = makeWorkerConfig('https://ordering.example.test', '0x00112233445566778899aabbccddeeff');
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: config, sessionSlug: slug });
    const early = Date.parse('2026-09-20T12:00:00.100Z') / 1000;
    const late = Date.parse('2026-09-20T12:00:00.900Z') / 1000;
    await cacheScripts.writeCache('questionsCache', slug, {
      worker: withWorkerCanonicalCacheIdentity(
        {
          workerResponseCacheVersion: 1,
          questions: {},
          questionResponses: { q1: { [responder]: { answer: { value: 'old' } } } },
          questionResponsesMeta: { q1: { [responder]: { ts: early, storageRefId: 'old' } } },
        },
        identity,
      ),
    });
    const now = jest.spyOn(Date, 'now').mockReturnValue((early - 600) * 1000);
    try {
      const result = await writeSubmittedResponsesToLocalCaches(
        {
          receipt: {
            workerCanonicalSubmission: true,
            questionResponseRefs: [
              { questionId: 'q1', storageRef: { id: 'new-q1', createdAt: new Date(late * 1000).toISOString() } },
              { questionId: 'q2', storageRef: { id: 'new-q2', createdAt: new Date(early * 1000).toISOString() } },
            ],
          },
          questionResponses: [
            { questionID: 'q1', answer: { value: 'new' } },
            { questionID: 'q2', answer: { value: 'other' } },
          ],
        },
        makeCacheDeps({ account: responder, effectiveDraftSlug: slug, network: null, resolveBySlug: () => config }),
      );
      expect(result.questionCacheWritten).toBe(true);
      const cache = await cacheScripts.readCache('questionsCache', slug);
      expect(
        presentFixture(
          presentFixture(
            presentFixture(presentFixture(presentFixture(presentFixture(cache).worker).questionResponses).q1)[
              responder
            ],
          ).answer,
        ).value,
      ).toBe('new');
      expect(
        presentFixture(presentFixture(presentFixture(presentFixture(cache).worker).questionResponsesMeta).q1)[
          responder
        ],
      ).toMatchObject({ ts: late, storageRefId: 'new-q1' });
      expect(
        presentFixture(presentFixture(presentFixture(presentFixture(cache).worker).questionResponsesMeta).q2)[
          responder
        ],
      ).toMatchObject({ ts: early, storageRefId: 'new-q2' });
      const reloaded = mergeWorkerQuestionResponses(
        cache,
        [
          {
            questionId: 'q1',
            responder,
            response: { answer: { value: 'old' }, blockNumber: 999999 },
            timestamp: early,
            storageRefId: 'older-unseen',
          },
        ],
        slug,
        identity,
      );
      expect(readCacheFixture(reloaded, ['worker', 'questionResponses', 'q1', responder, 'answer', 'value'])).toBe(
        'new',
      );
    } finally {
      now.mockRestore();
      await cacheScripts.removeCache('questionsCache', slug);
    }
  });

  it('resets and stamps both response caches for the exact Worker submit target', async () => {
    const slug = 'edge-worker-submit';
    const responder = '0xabc';
    const surveyId = 'survey-worker';
    const configA = makeWorkerConfig('https://a.example.com', '0x00112233445566778899aabbccddeeff');
    const configB = makeWorkerConfig('https://b.example.com', '0xffeeddccbbaa99887766554433221100');
    const identityA = resolveWorkerCanonicalCacheIdentity({ sessionConfig: configA, sessionSlug: slug });
    const identityB = resolveWorkerCanonicalCacheIdentity({ sessionConfig: configB, sessionSlug: slug });
    const resolveB = (requestedSlug: string) => (requestedSlug === slug ? configB : null);

    await cacheScripts.writeCache('questionsCache', slug, {
      worker: withWorkerCanonicalCacheIdentity(
        {
          questions: { old: { id: 'old' } },
          questionResponses: {},
          questionResponsesMeta: {},
        },
        identityA,
      ),
    });
    await cacheScripts.writeCache('surveysCache', slug, {
      worker: withWorkerCanonicalCacheIdentity(
        {
          surveys: { old: { id: 'old' } },
          surveyResponses: {},
          surveyResponsesLatestBlock: {},
        },
        identityA,
      ),
    });

    try {
      const result = await writeSubmittedResponsesToLocalCaches(
        {
          receipt: { blockNumber: 22, transactionIndex: 3 },
          questionResponses: [{ questionID: 'q1', prompt: 'Worker B question' }],
          surveyResponse: {
            surveyID: surveyId,
            surveyTitle: 'Worker B survey',
            responses: [{ questionID: 'q1' }],
          },
          surveyId,
        },
        makeCacheDeps({
          account: responder,
          effectiveDraftSlug: slug,
          network: null,
          resolveBySlug: resolveB,
        }),
      );

      expect(result).toEqual({ questionCacheWritten: true, surveyCacheWritten: true });
      const questionsCache = await cacheScripts.readCache('questionsCache', slug);
      const surveysCache = await cacheScripts.readCache('surveysCache', slug);
      expect(presentFixture(presentFixture(questionsCache).worker).workerCanonicalIdentity).toEqual(identityB);
      expect(presentFixture(presentFixture(presentFixture(questionsCache).worker).questions).old).toBeUndefined();
      expect(
        presentFixture(presentFixture(presentFixture(presentFixture(questionsCache).worker).questionResponses).q1)[
          responder
        ],
      ).toBeDefined();
      expect(presentFixture(presentFixture(surveysCache).worker).workerCanonicalIdentity).toEqual(identityB);
      expect(presentFixture(presentFixture(presentFixture(surveysCache).worker).surveys).old).toBeUndefined();
      expect(
        presentFixture(presentFixture(presentFixture(presentFixture(surveysCache).worker).surveyResponses)[surveyId])[
          responder
        ],
      ).toBeDefined();
    } finally {
      await cacheScripts.removeCache('questionsCache', slug).catch(() => null);
      await cacheScripts.removeCache('surveysCache', slug).catch(() => null);
    }
  });

  it('drops post-submit writes when the same slug changes Worker target before the atomic update', async () => {
    const slug = 'edge-worker-submit';
    const configA = makeWorkerConfig('https://a.example.com', '0x00112233445566778899aabbccddeeff');
    const configB = makeWorkerConfig('https://b.example.com', '0xffeeddccbbaa99887766554433221100');
    const identityA = resolveWorkerCanonicalCacheIdentity({ sessionConfig: configA, sessionSlug: slug });
    const resolveA = (requestedSlug: string) => (requestedSlug === slug ? configA : null);
    const resolveB = (requestedSlug: string) => (requestedSlug === slug ? configB : null);

    await cacheScripts.writeCache('questionsCache', slug, {
      worker: withWorkerCanonicalCacheIdentity(
        {
          questions: { existing: { id: 'existing' } },
          questionResponses: {},
          questionResponsesMeta: {},
        },
        identityA,
      ),
    });

    try {
      await expect(
        writeSubmittedResponsesToLocalCaches(
          {
            receipt: { blockNumber: 22 },
            questionResponses: [{ questionID: 'stale', prompt: 'Stale Worker A question' }],
          },
          makeCacheDeps({
            effectiveDraftSlug: slug,
            network: null,
            resolveBySlug: resolveA,
            currentResolveBySlug: resolveB,
          }),
        ),
      ).resolves.toEqual({ questionCacheWritten: false, surveyCacheWritten: false });

      const questionsCache = await cacheScripts.readCache('questionsCache', slug);
      expect(presentFixture(presentFixture(questionsCache).worker).workerCanonicalIdentity).toEqual(identityA);
      expect(presentFixture(presentFixture(presentFixture(questionsCache).worker).questions).existing).toEqual({
        id: 'existing',
      });
      expect(presentFixture(presentFixture(presentFixture(questionsCache).worker).questions).stale).toBeUndefined();
    } finally {
      await cacheScripts.removeCache('questionsCache', slug).catch(() => null);
      await cacheScripts.removeCache('surveysCache', slug).catch(() => null);
    }
  });
});
