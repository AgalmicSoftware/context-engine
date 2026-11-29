import type { SurveyStateUpdate } from './surveyTool.testUtils';
import { nullableRecordFixture } from './surveyTool.testUtils';
import { fixtureString } from '../../utilities/web3/web3.testUtils';
import { fixtureRecord } from './surveyTool.testUtils';
import type { ResponseSlice } from './surveyToolTypes';
type DraftApplyArgs = Parameters<
  NonNullable<NonNullable<Parameters<typeof buildDraftHydrationState>[0]>['applyDraftEntryToSlice']>
>[0];
type HydrationApplyArgs = Parameters<
  NonNullable<NonNullable<Parameters<typeof buildHydratedResponseSlice>[0]>['applyResponseHydrationListToSlice']>
>[0];
import { presentFixture } from './surveyTool.testUtils';
import { readCacheFixture } from './surveyTool.testUtils';
import type { SurveyResponseFixture, SurveyStateRef } from './surveyTool.testUtils';
import type { SurveyQuestionsRuntimeEngine } from './surveyQuestionsTypes';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';
import * as cacheScripts from '../../utilities/cache/cacheScripts';
import { surveyQuestionReadsPort } from '../../domains/surveys/surveyQuestionReadsPort';
import { act, waitFor } from '@testing-library/react';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import {
  buildDraftHydrationPatchForQuestion,
  buildPersistDraftAllowedQuestionIds,
  buildPersistedDraftMapsForAllowedIds,
  buildPersistedDraftPayload,
  buildPersistedDraftQuestionRemovalPlan,
  buildPersistedDraftTrackingAfterLoad,
  buildPersistedDraftTrackingAfterScopedDelete,
  buildPersistedDraftWritePlan,
  buildSurveyDraftLoadPlan,
  buildSurveyDraftSemanticSignature,
  buildSurveyDraftStorageKey,
  buildSurveyDraftStorageVariantKeys,
  mergePersistedDraftPayloads,
  parsePersistedDraftStorageValue,
} from './surveyToolDraftState';
import { executeSurveyResponsePrefill, executeSurveySingleQuestionPrefill } from './surveyToolHydrationController';
import {
  buildDraftHydrationState,
  buildDraftHydrationUpdatePlan,
  buildHydratedResponseSlice,
  buildMergedSurveyResponseState,
} from './surveyToolHydrationFlow';
import { buildQuestionResponseHydrationPatch } from './surveyToolResponseState';
import { buildSurveyQuestionsPrimarySubmitPlan } from './surveyQuestionsTypes';
import { renderSurveyQuestions } from './surveyQuestionsTestHarness';

const buildEmptySlice = (): SurveyResponseFixture => ({
  answers: {},
  importance: {},
  conviction: {},
  additionalComments: {},
});

const normalizeResponseEncryptionAudience = (audience: unknown) => (audience === 'gate' ? 'self' : audience || 'self');

const normalizeFieldAudienceMode = (audienceMode: unknown) => audienceMode || 'explicit';

const buildEmptyResponseFieldState = (questionId = '', fieldKey = 'answer') => ({
  value: '',
  encrypted: false,
  encryptionAudience: 'self',
  questionId,
  fieldKey,
});

const buildInheritedAdditionalFieldState = (additionalState: Record<string, unknown>) => ({
  ...additionalState,
  audienceMode: 'inherit',
});

const areEnvelopesEquivalent = (
  incomingEnvelope: unknown,
  currentEnvelope: unknown,
  incomingEncrypted: unknown,
  currentEncrypted: unknown,
) => String(incomingEnvelope || '') === String(currentEnvelope || '') && !!incomingEncrypted === !!currentEncrypted;

const draftEntryResolvers = {
  resolveFieldEncryptionAudience: (field: Record<string, unknown>) => field.encryptionAudience || 'self',
  resolveFieldEncryptionGateId: (field: Record<string, unknown>) => field.encryptionGateId || null,
  normalizeFieldAudienceMode,
};

const applyDraftEntryToSlice = ({
  targetSlice = null,
  questionId = '',
  draftEntry = null,
  allowOverwrite = false,
}: DraftApplyArgs = {}) => {
  if (!targetSlice || !questionId || !draftEntry) return false;
  const patch = buildDraftHydrationPatchForQuestion({
    questionId,
    draftEntry,
    currentAnswer: nullableRecordFixture(targetSlice.answers?.[questionId]),
    currentAdditional: nullableRecordFixture(targetSlice.additionalComments?.[questionId]),
    hasCurrentImportance: Object.prototype.hasOwnProperty.call(targetSlice.importance || {}, questionId),
    hasCurrentConviction: Object.prototype.hasOwnProperty.call(targetSlice.conviction || {}, questionId),
    allowOverwrite,
    deps: {
      normalizeResponseEncryptionAudience,
      normalizeFieldAudienceMode,
      buildInheritedAdditionalFieldState,
      buildEmptyResponseFieldState,
    },
  });
  if (patch.answerState) presentFixture(targetSlice.answers)[questionId] = patch.answerState;
  if (patch.additionalState) presentFixture(targetSlice.additionalComments)[questionId] = patch.additionalState;
  if (patch.importanceChanged) presentFixture(targetSlice.importance)[questionId] = patch.importanceValue;
  if (patch.convictionChanged) presentFixture(targetSlice.conviction)[questionId] = patch.convictionValue;
  return !!patch.changed;
};

const parseValue = (value: unknown) => {
  try {
    if (typeof value === 'string' && (value.startsWith('{') || value.startsWith('['))) {
      return JSON.parse(value);
    }
  } catch (_) {
    return value;
  }
  return value;
};

const applyResponseHydrationEntryToSlice = ({
  targetSlice = null,
  currentSlice = null,
  questionId = '',
  response = null,
  allowOverwrite = false,
}: {
  targetSlice?: ResponseSlice | null;
  currentSlice?: ResponseSlice | null;
  questionId?: string;
  response?: unknown;
  allowOverwrite?: boolean;
} = {}) => {
  if (!targetSlice || !questionId || !response) return false;
  const sourceSlice = currentSlice || targetSlice;
  const patch = buildQuestionResponseHydrationPatch({
    questionId,
    response: fixtureRecord(response),
    currentAnswer: nullableRecordFixture(sourceSlice?.answers?.[questionId]),
    currentAdditional: nullableRecordFixture(sourceSlice?.additionalComments?.[questionId]),
    hasCurrentImportance: Object.prototype.hasOwnProperty.call(sourceSlice?.importance || {}, questionId),
    hasCurrentConviction: Object.prototype.hasOwnProperty.call(sourceSlice?.conviction || {}, questionId),
    allowOverwrite,
    deps: {
      parseValue,
      areEnvelopesEquivalent,
      normalizeResponseEncryptionAudience,
      getDefaultResponseEncryptionAudienceForQid: () => 'gate',
      resolveFieldEncryptionGateId: (field: Record<string, unknown>) => field.encryptionGateId || null,
      normalizeFieldAudienceMode,
      buildInheritedAdditionalFieldState,
      buildEmptyResponseFieldState,
    },
  });
  if (patch.answerState) presentFixture(targetSlice.answers)[questionId] = patch.answerState;
  if (patch.additionalState) presentFixture(targetSlice.additionalComments)[questionId] = patch.additionalState;
  if (patch.importanceChanged) presentFixture(targetSlice.importance)[questionId] = patch.importanceValue;
  if (patch.convictionChanged) presentFixture(targetSlice.conviction)[questionId] = patch.convictionValue;
  return !!patch.changed;
};

const applyResponseHydrationListToSlice = ({
  targetSlice = null,
  currentSlice = null,
  responses = [],
  allowOverwrite = false,
  questionIdResolver = (response: unknown) =>
    readCacheFixture(response, [['questionID', true]]) || readCacheFixture(response, [['questionId', true]]),
}: Omit<HydrationApplyArgs, 'questionIdResolver'> & {
  questionIdResolver?: ((response: unknown) => unknown) | null;
} = {}) => {
  if (!targetSlice) return false;
  const list = Array.isArray(responses) ? responses : [responses];
  let changed = false;
  list.forEach((response) => {
    const questionId = String(presentFixture(questionIdResolver)(response) || '').toLowerCase();
    if (!questionId) return;
    if (
      applyResponseHydrationEntryToSlice({
        targetSlice,
        currentSlice,
        questionId,
        response,
        allowOverwrite,
      })
    ) {
      changed = true;
    }
  });
  return changed;
};

const buildSliceFromUserAnswers = (userAnswers: unknown, prevSlice: ResponseSlice | null = null) =>
  buildHydratedResponseSlice({
    userAnswers,
    prevSlice,
    applyResponseHydrationListToSlice,
    parseValue,
  });

const draftContext = {
  sessionSlug: 'edge',
  networkId: 84532,
};
const legacyEdgeSessionConfig = {
  slug: 'edge',
  networkChainId: 84532,
  __registry: {
    registryChainId: 84532,
    sessionIdHex: '0x00112233445566778899aabbccddeeff',
  },
};

describe('SurveyTool draft persistence', () => {
  afterEach(() => {
    sessionStorage.clear();
    jest.clearAllMocks();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each(['single', 'standalone', 'survey'])(
    'resets live edits across a same-slug Worker change (%s)',
    async (mode) => {
      const singleQuestionMode = mode === 'single';
      const makeConfig = (corsWorkerUrl: string) => ({
        slug: 'edge',
        corsWorkerUrl,
        sessionId: '0x00112233445566778899aabbccddeeff',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        storageProfile: { backend: 'cloudflare', resources: { questions: 'active', surveys: 'active' } },
      });
      let config = makeConfig('https://a.example.com');
      const question = { id: 'q1', type: 'freeform', prompt: 'Shared question ID' };
      const cache = () => ({
        worker: withWorkerCanonicalCacheIdentity(
          {
            questions: { q1: question },
            questionResponses: {},
            pendingQuestionMetadata: {},
            surveys: { 'survey-1': { id: 'survey-1', questionIDs: ['q1'] } },
          },
          resolveWorkerCanonicalCacheIdentity({ sessionConfig: config, sessionSlug: 'edge' }),
        ),
      });
      jest
        .spyOn(cacheScripts, 'readCache')
        .mockImplementation(async (name) =>
          ['questionsCache', 'surveysCache'].includes(fixtureString(name)) ? cache() : {},
        );
      jest
        .spyOn(cacheScripts, 'peekCacheSync')
        .mockImplementation((name) =>
          ['questionsCache', 'surveysCache'].includes(fixtureString(name)) ? cache() : {},
        );
      jest.spyOn(surveyQuestionReadsPort, 'getQuestionData').mockResolvedValue(question);
      jest.spyOn(surveyQuestionReadsPort, 'getResponse').mockResolvedValue(null);
      jest.spyOn(surveyQuestionReadsPort, 'getSurveyResponse').mockResolvedValue(null);
      let engine: SurveyQuestionsRuntimeEngine | undefined;
      const view = renderSurveyQuestions({
        account: '0x00000000000000000000000000000000000000a1',
        loginComplete: true,
        singleQuestionMode,
        isStandalone: mode === 'standalone',
        surveyId: mode === 'survey' ? 'survey-1' : undefined,
        questionID: 'q1',
        questionPool: [question],
        sessionSlug: 'edge',
        sessionSlugPinned: true,
        sessionConfig: config,
        isQuestionCacheReady: true,
        isResponsesCacheReady: true,
        runtimeStrategy: {
          render: (current) => {
            engine = current;
            return null;
          },
        },
      });
      await waitFor(() => expect(engine?.state?.surveysResponseState?.[0]?.answers?.q1).toBeDefined());
      await act(async () => {
        presentFixture<SurveyQuestionsRuntimeEngine>(engine).handleAnswer(0, 'q1', 'A saved answer');
      });
      await act(async () => {
        presentFixture<SurveyQuestionsRuntimeEngine>(engine).persistDraft();
      });
      const keyA = presentFixture<SurveyQuestionsRuntimeEngine>(engine).getDraftKey();
      const rawA = sessionStorage.getItem(keyA);
      await act(async () => {
        presentFixture<SurveyQuestionsRuntimeEngine>(engine).handleAnswer(0, 'q1', 'A-only answer');
      });
      expect(readCacheFixture(engine, ['state', 'surveysResponseState', 0, 'answers', 'q1', 'value'])).toBe(
        'A-only answer',
      );
      expect(presentFixture<SurveyQuestionsRuntimeEngine>(engine)._persistTimer).toBeTruthy();
      config = makeConfig('https://b.example.com');
      await act(async () => {
        view.rerenderSurveyQuestions({ sessionConfig: config });
      });
      await waitFor(() =>
        expect(readCacheFixture(engine, ['state', 'surveysResponseState', 0, 'answers', 'q1', 'value'])).toBe(''),
      );
      expect(presentFixture<SurveyQuestionsRuntimeEngine>(engine).getDraftKey()).toContain(
        encodeURIComponent('https://b.example.com'),
      );
      await act(async () => {
        presentFixture<SurveyQuestionsRuntimeEngine>(engine).handleAdditional(0, 'q1', 'B-only comment');
      });
      await act(async () => {
        presentFixture<SurveyQuestionsRuntimeEngine>(engine).persistDraft();
      });
      const persisted = JSON.parse(
        presentFixture(sessionStorage.getItem(presentFixture<SurveyQuestionsRuntimeEngine>(engine).getDraftKey())),
      );
      expect(persisted.answers.q1.additional).toBe('B-only comment');
      expect(JSON.stringify(persisted)).not.toContain('A-only answer');
      expect(
        presentFixture<SurveyQuestionsRuntimeEngine>(engine).getChangedQidsAndFields(0).changedMap.q1.answer,
      ).toBeFalsy();
      expect(sessionStorage.getItem(keyA)).toBe(rawA);
      config = makeConfig('https://a.example.com');
      await act(async () => {
        view.rerenderSurveyQuestions({ sessionConfig: config });
      });
      await waitFor(() =>
        expect(readCacheFixture(engine, ['state', 'surveysResponseState', 0, 'answers', 'q1', 'value'])).toBe(
          'A saved answer',
        ),
      );
      view.unmount();
    },
  );

  it('blocks submit click when submitted latch is active and no pending edits exist', () => {
    const plan = buildSurveyQuestionsPrimarySubmitPlan({
      isSubmitting: false,
      submitGuardActive: false,
      submittedSinceLastEdit: true,
      submissionComplete: false,
      pendingEditCount: 0,
    });

    expect(plan).toEqual({
      action: 'inert',
      reason: 'submitted_without_new_edits',
      path: '',
    });
    // port note: dropped direct private submit-guard field read; the public submit plan now preserves the no-upload branch.
  });

  it('canonicalizes reserved session aliases when reopening a submitted survey response', () => {
    const debatePlan = buildSurveyQuestionsPrimarySubmitPlan({
      account: '0xAbC',
      draftSlug: canonicalizeSessionSlug('DEBATE'),
      isStandalone: false,
      pendingEditCount: 0,
      submissionComplete: true,
      surveyId: '0xSurvey',
    });
    const generalPlan = buildSurveyQuestionsPrimarySubmitPlan({
      account: '0xAbC',
      draftSlug: canonicalizeSessionSlug('general'),
      isStandalone: false,
      pendingEditCount: 0,
      submissionComplete: true,
      surveyId: '0xSurvey',
    });

    expect(debatePlan.path).toBe('/survey/0xsurvey/0xabc?session=DEBATE');
    expect(generalPlan.path).toBe('/survey/0xsurvey/0xabc');
  });

  it('flushes pending standalone draft to storage on unmount', async () => {
    jest.useFakeTimers();
    jest
      .spyOn(contractScriptsModule, 'getSessionConfigBySlug')
      .mockImplementation((slug) => (slug === 'edge' ? legacyEdgeSessionConfig : null));
    const key = buildSurveyDraftStorageKey({
      sessionSlug: 'edge',
      networkIdStr: '84532',
      account: '0xabc',
      surveyScope: 'questions',
    });
    let runtimeEngine: SurveyQuestionsRuntimeEngine | null = null;
    const view = renderSurveyQuestions({
      account: '0xabc',
      activeSessionSlug: 'edge',
      isStandalone: true,
      loginComplete: true,
      network: { id: 84532 },
      networkChainId: 84532,
      questionPool: [{ id: 'q1', type: 'freeform', prompt: 'Question one' }],
      sessionConfig: legacyEdgeSessionConfig,
      runtimeStrategy: {
        render: (engine) => {
          runtimeEngine = engine;
          return null;
        },
      },
      sessionSlug: 'edge',
    });

    await waitFor(() => expect(runtimeEngine).not.toBeNull());
    await act(async () => {
      presentFixture<SurveyQuestionsRuntimeEngine>(runtimeEngine).handleAnswer(0, 'q1', 'carry');
      await Promise.resolve();
    });
    await waitFor(() => expect(presentFixture<SurveyQuestionsRuntimeEngine>(runtimeEngine)._persistTimer).toBeTruthy());
    expect(sessionStorage.getItem(key)).toBeNull();

    view.unmount();

    const parsed = JSON.parse(presentFixture(sessionStorage.getItem(key)));
    expect(parsed?.answers?.q1?.value).toBe('carry');
    expect(presentFixture<SurveyQuestionsRuntimeEngine>(runtimeEngine)._persistTimer).toBeNull();
  });

  it('keeps unresolved draft storage scoped to __pending__ instead of inheriting the general network key', () => {
    const variants = buildSurveyDraftStorageVariantKeys({
      sessionSlug: 'missing-session-slug',
      networkIdStr: '',
      account: '0xabc',
      surveyScope: 'questions',
    });
    const pendingKey = 'dg:surveyDraft:missing-session-slug:__pending__:0xabc:questions';
    const legacyGeneralKey = 'dg:surveyDraft:missing-session-slug:84532:0xabc:questions';

    sessionStorage.setItem(
      pendingKey,
      JSON.stringify({
        meta: { networkId: null, surveyId: 'questions', ts: 111 },
        answers: { q1: { value: 'pending-draft' } },
      }),
    );
    sessionStorage.setItem(
      legacyGeneralKey,
      JSON.stringify({
        meta: { networkId: 84532, surveyId: 'questions', ts: 222 },
        answers: { q1: { value: 'wrong-general-draft' } },
      }),
    );

    const plan = buildSurveyDraftLoadPlan({
      hasAccount: true,
      ...variants,
    });
    const hit = plan.find(({ readKey }) => sessionStorage.getItem(readKey));
    const parsed = parsePersistedDraftStorageValue({
      raw: sessionStorage.getItem(presentFixture(hit?.readKey)) || '',
    });

    expect(variants.primaryAccountKey).toBe(pendingKey);
    expect(variants.primaryAccountKey).not.toBe(legacyGeneralKey);
    expect(hit?.readKey).toBe(pendingKey);
    expect(readCacheFixture(parsed, ['payload', ['answers', true], ['q1', true], ['value', true]])).toBe(
      'pending-draft',
    );
  });

  it('drops invalid persisted draft payloads during loadDraft', () => {
    const key = buildSurveyDraftStorageKey({
      sessionSlug: 'edge',
      networkIdStr: '84532',
      account: '0xabc',
      surveyScope: 'questions',
    });
    const raw = JSON.stringify({
      meta: { networkId: 84532, surveyId: 'questions', ts: 111 },
      baseline: { q1: { value: 'invalid-without-answers' } },
    });

    sessionStorage.setItem(key, raw);
    const parsed = parsePersistedDraftStorageValue({ raw });
    if (parsed.status !== 'valid') sessionStorage.removeItem(key);

    expect(parsed.status).toBe('invalid');
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('migrates richer anonymous drafts into the account draft on login', () => {
    const accountDraft = {
      meta: { networkId: 84532, surveyId: 'questions', ts: 100 },
      answers: {
        q1: { value: 'account q1' },
        q2: { value: 'account q2' },
        q3: { value: 'account q3' },
      },
    };
    const anonDraft = {
      meta: { networkId: 84532, surveyId: 'questions', ts: 200 },
      answers: Object.fromEntries(
        Array.from({ length: 10 }, (_, index) => {
          const qid = `q${index + 1}`;
          return [qid, { value: `anon ${qid}` }];
        }),
      ),
    };

    const loaded = mergePersistedDraftPayloads({ drafts: [accountDraft, anonDraft] });
    const { answersObj } = buildPersistedDraftMapsForAllowedIds({
      allowedQuestionIds: ['q1', 'q2', 'q3'],
      slice: {
        answers: {
          q1: { value: 'live q1', encrypted: false, encryptionAudience: 'self' },
          q2: { value: 'live q2', encrypted: false, encryptionAudience: 'self' },
          q3: { value: 'live q3', encrypted: false, encryptionAudience: 'self' },
        },
        additionalComments: {},
        importance: {},
        conviction: {},
      },
      baselineSlice: buildEmptySlice(),
      changedFieldsByQid: { q1: { answer: 1 }, q2: { answer: 1 }, q3: { answer: 1 } },
      prevAnswers: loaded?.answers,
      resolvers: draftEntryResolvers,
    });
    const writePlan = buildPersistedDraftWritePlan({
      draftKey: buildSurveyDraftStorageKey({
        sessionSlug: 'edge',
        networkIdStr: '84532',
        account: '0xabc',
        surveyScope: 'questions',
      }),
      sessionSlug: 'edge',
      networkIdStr: '84532',
      account: '0xabc',
      surveyScope: 'questions',
    });

    expect(Object.keys(loaded?.answers || {})).toHaveLength(10);
    expect(
      readCacheFixture(loaded, [
        ['answers', true],
        ['q10', true],
        ['value', true],
      ]),
    ).toBe('anon q10');
    expect(Object.keys(answersObj)).toHaveLength(10);
    expect(readCacheFixture(answersObj, ['q1', 'value'])).toBe('live q1');
    expect(readCacheFixture(answersObj, ['q10', 'value'])).toBe('anon q10');
    expect(writePlan.staleAnonKeys).toContain('dg:surveyDraft:edge:84532:anon:questions');
  });

  it('applies draft tracking patches without clobbering omitted fields', () => {
    const draftParseCache = { key: 'draft-key', raw: '{"answers":{}}', parsed: { answers: {} } };
    const next = buildPersistedDraftTrackingAfterLoad({
      draftParseCache,
      lastDraftKey: 'draft-key',
      lastDraftJSON: null,
      lastDraftSemanticSignature: 'sig:new',
    });

    expect(next).toEqual({
      draftParseCache,
      lastDraftKey: 'draft-key',
      lastDraftJSON: null,
      lastDraftSemanticSignature: 'sig:new',
    });
  });

  it('applies draft hydration entries to a target slice through one local shell helper', () => {
    const targetSlice = buildEmptySlice();

    const changed = applyDraftEntryToSlice({
      targetSlice,
      questionId: 'q1',
      draftEntry: {
        value: 'draft answer',
        answerEncrypted: true,
        answerEncryptionAudience: 'gate',
        additional: 'draft notes',
        additionalEncrypted: true,
        additionalAudienceMode: 'inherit',
        importance: 4,
        conviction: 7,
      },
      allowOverwrite: false,
    });

    expect(changed).toBe(true);
    expect(targetSlice.answers.q1).toMatchObject({
      value: 'draft answer',
      encrypted: true,
      encryptionAudience: 'self',
    });
    expect(targetSlice.additionalComments.q1).toMatchObject({
      value: 'draft notes',
      encrypted: true,
      audienceMode: 'inherit',
    });
    expect(targetSlice.importance.q1).toBe(4);
    expect(targetSlice.conviction.q1).toBe(7);
  });

  it('applies response hydration entries to a target slice through one local shell helper', () => {
    const targetSlice = buildEmptySlice();

    const changed = applyResponseHydrationEntryToSlice({
      targetSlice,
      questionId: 'q1',
      response: {
        answer: {
          value: 'hydrated answer',
          encrypted: true,
        },
        additional: {
          value: 'hydrated notes',
          encrypted: true,
          audienceMode: 'inherit',
        },
        importance: 4,
        conviction: 7,
      },
      allowOverwrite: true,
    });

    expect(changed).toBe(true);
    expect(targetSlice.answers.q1).toMatchObject({
      value: 'hydrated answer',
      encrypted: true,
    });
    expect(targetSlice.additionalComments.q1).toMatchObject({
      value: 'hydrated notes',
      encrypted: true,
      audienceMode: 'inherit',
    });
    expect(targetSlice.importance.q1).toBe(4);
    expect(targetSlice.conviction.q1).toBe(7);
  });

  it('skips draft rewrites when only timestamp would change and writes again after semantic edits', () => {
    const firstPayload = buildPersistedDraftPayload({
      draftContext,
      answersObj: {
        q1: { value: 'carry', answerEncrypted: false, answerEncryptionAudience: 'self' },
      },
      baselineObj: {},
      now: 1000,
    });
    const timestampOnlyPayload = buildPersistedDraftPayload({
      draftContext,
      answersObj: firstPayload.answers,
      baselineObj: firstPayload.baseline,
      now: 2000,
    });
    const editedPayload = buildPersistedDraftPayload({
      draftContext,
      answersObj: {
        q1: { value: 'carry-updated', answerEncrypted: false, answerEncryptionAudience: 'self' },
      },
      baselineObj: {},
      now: 3000,
    });

    const firstRaw = JSON.stringify(firstPayload);
    let storedRaw = firstRaw;
    const firstSignature = buildSurveyDraftSemanticSignature(firstPayload);
    if (buildSurveyDraftSemanticSignature(timestampOnlyPayload) !== firstSignature) {
      storedRaw = JSON.stringify(timestampOnlyPayload);
    }
    if (buildSurveyDraftSemanticSignature(editedPayload) !== firstSignature) {
      storedRaw = JSON.stringify(editedPayload);
    }

    expect(buildSurveyDraftSemanticSignature(timestampOnlyPayload)).toBe(firstSignature);
    expect(JSON.parse(firstRaw).meta.ts).toBe(1000);
    expect(JSON.parse(storedRaw).meta.ts).toBe(3000);
    expect(JSON.parse(storedRaw).answers.q1.value).toBe('carry-updated');
  });

  it('persists edited locked fields with their envelopes and stores the saved baseline masked', () => {
    const { answersObj, baselineObj } = buildPersistedDraftMapsForAllowedIds({
      allowedQuestionIds: ['q1'],
      slice: {
        answers: {
          q1: {
            value: 'edited answer',
            encrypted: true,
            encryptionAudience: 'gate',
            encryptedPortion: 'ans-base-1',
          },
        },
        additionalComments: {
          q1: {
            value: 'decrypted comment',
            encrypted: true,
            encryptionAudience: 'gate',
            encryptedPortion: 'add-base-1',
          },
        },
        importance: {},
        conviction: {},
      },
      baselineSlice: {
        answers: {
          q1: {
            value: 'decrypted saved answer',
            encrypted: true,
            encryptionAudience: 'gate',
            encryptedPortion: 'ans-base-1',
          },
        },
        additionalComments: {
          q1: {
            value: 'decrypted comment',
            encrypted: true,
            encryptionAudience: 'gate',
            encryptedPortion: 'add-base-1',
          },
        },
        importance: { q1: 6 },
        conviction: {},
      },
      changedFieldsByQid: { q1: { answer: 1 } },
      resolvers: draftEntryResolvers,
    });
    const draft = buildPersistedDraftPayload({ draftContext, answersObj, baselineObj, now: 1000 });
    const hydrated = buildDraftHydrationState({
      renderedQuestionIds: ['q1'],
      draft,
      prevSlice: {
        answers: { q1: { value: '*', encrypted: true, encryptionAudience: 'gate', encryptedPortion: 'ans-base-1' } },
        additionalComments: {
          q1: { value: '*', encrypted: true, encryptionAudience: 'gate', encryptedPortion: 'add-base-1' },
        },
        importance: {},
        conviction: {},
      },
      prevBaseline: {
        answers: { q1: { value: '*', encrypted: true, encryptedPortion: 'ans-base-1' } },
        additionalComments: { q1: { value: '*', encrypted: true, encryptedPortion: 'add-base-1' } },
        importance: {},
        conviction: {},
      },
      allowOverwrite: true,
      applyDraftEntryToSlice,
    });

    expect(presentFixture(draft.answers).q1).toMatchObject({
      value: 'edited answer',
      answerEncryptedPortion: 'ans-base-1',
    });
    expect(presentFixture(draft.answers).q1).not.toHaveProperty('additional');
    expect(presentFixture(draft.baseline).q1).toEqual({
      value: '*',
      answerEncryptedPortion: 'ans-base-1',
      additional: '*',
      additionalEncryptedPortion: 'add-base-1',
    });
    expect(JSON.stringify(draft)).not.toContain('decrypted');
    expect(readCacheFixture(hydrated, ['nextSlice', 'answers', 'q1', 'value'])).toBe('edited answer');
    expect(readCacheFixture(hydrated, ['nextSlice', 'additionalComments', 'q1', 'value'])).toBe('*');
    expect(hydrated).not.toHaveProperty('nextBaseline');
  });

  it('rewrites draft payload when only baseline changes', () => {
    const stableAnswers = {
      q1: { value: 'stable-answer', answerEncrypted: false, answerEncryptionAudience: 'self' },
    };
    const firstPayload = buildPersistedDraftPayload({
      draftContext,
      answersObj: stableAnswers,
      baselineObj: {
        q1: {
          value: 'baseline-v1',
          answerEncrypted: true,
          answerEncryptionAudience: 'gate',
          answerEncryptedPortion: 'ans-base-1',
        },
      },
      now: 1000,
    });
    const secondPayload = buildPersistedDraftPayload({
      draftContext,
      answersObj: stableAnswers,
      baselineObj: {
        q1: {
          value: 'baseline-v2',
          answerEncrypted: true,
          answerEncryptionAudience: 'gate',
          answerEncryptedPortion: 'ans-base-2',
        },
      },
      now: 2000,
    });

    expect(readCacheFixture(firstPayload, ['answers', 'q1', 'value'])).toBe('stable-answer');
    expect(readCacheFixture(firstPayload, ['baseline', 'q1', 'value'])).toBe('baseline-v1');
    expect(readCacheFixture(secondPayload, ['answers', 'q1', 'value'])).toBe('stable-answer');
    expect(readCacheFixture(secondPayload, ['baseline', 'q1', 'value'])).toBe('baseline-v2');
    expect(readCacheFixture(secondPayload, ['baseline', 'q1', 'answerEncryptedPortion'])).toBe('ans-base-2');
    expect(buildSurveyDraftSemanticSignature(secondPayload)).not.toBe(buildSurveyDraftSemanticSignature(firstPayload));
  });

  it('never restores a stored draft baseline over the loaded saved answers', () => {
    const hydrated = buildDraftHydrationUpdatePlan({
      prevSurveysResponseState: [buildEmptySlice()],
      surveyIndex: 0,
      renderedQuestionIds: ['q1'],
      draft: {
        meta: { networkId: 84532, surveyId: 'questions', ts: 111 },
        answers: {},
        baseline: { q1: { value: 'baseline-only' } },
      },
      prevSlice: buildEmptySlice(),
      prevBaseline: buildEmptySlice(),
      allowOverwrite: true,
      applyDraftEntryToSlice,
    });

    expect(hydrated.updates).toEqual({});
  });

  it('skips only the draft fields whose saved value has since changed', () => {
    const draft = {
      answers: { q1: { additional: 'draft comment' } },
      baseline: { q1: { value: 'Agree', additional: 'old comment' } },
    };
    const restore = (savedAnswer: string, savedComment: string) =>
      buildDraftHydrationState({
        renderedQuestionIds: ['q1'],
        draft,
        prevSlice: {
          answers: { q1: { value: savedAnswer } },
          additionalComments: { q1: { value: savedComment } },
          importance: {},
          conviction: {},
        },
        prevBaseline: {
          answers: { q1: { value: savedAnswer } },
          additionalComments: { q1: { value: savedComment } },
          importance: {},
          conviction: {},
        },
        allowOverwrite: true,
        applyDraftEntryToSlice,
      });

    expect(readCacheFixture(restore('Agree', 'old comment'), ['nextSlice', 'additionalComments', 'q1', 'value'])).toBe(
      'draft comment',
    );
    // Only the answer changed elsewhere: the comment draft does not conflict with it.
    const answerChanged = restore('Disagree', 'old comment');
    expect(readCacheFixture(answerChanged, ['nextSlice', 'answers', 'q1', 'value'])).toBe('Disagree');
    expect(readCacheFixture(answerChanged, ['nextSlice', 'additionalComments', 'q1', 'value'])).toBe('draft comment');
    // The comment itself changed elsewhere: its older draft is dropped.
    const commentChanged = restore('Agree', 'newer comment');
    expect(commentChanged.changed).toBe(false);
    expect(readCacheFixture(commentChanged, ['nextSlice', 'additionalComments', 'q1', 'value'])).toBe('newer comment');
  });

  it('keeps decrypted-empty answer aligned when masked response has encrypted=true without envelope', () => {
    const prevSlice = {
      answers: {
        q1: {
          value: '',
          encrypted: true,
          encryptedPortion: '',
          encryptionAudience: 'gate',
        },
      },
      additionalComments: {},
      importance: {},
      conviction: {},
    };
    const nextSlice = buildSliceFromUserAnswers(
      {
        responses: [
          {
            questionID: 'q1',
            answer: { value: '*', encrypted: true, encryptedPortion: '' },
            additional: { value: '*', encrypted: true, encryptedPortion: '' },
          },
        ],
      },
      prevSlice,
    );

    expect(readCacheFixture(nextSlice, ['answers', 'q1', 'value'])).toBe('');
    expect(readCacheFixture(nextSlice, ['additionalComments', 'q1', 'value'])).toBe('*');
  });

  it('prefills single-question responses into ensured survey slots', () => {
    const stateRef: SurveyStateRef = {
      current: {
        surveysResponseState: [],
        editBaseline: null,
        isDirty: false,
        submissionComplete: false,
      },
    };
    const updateJsonPreview = jest.fn();
    const recalculateEditStats = jest.fn();

    const result = executeSurveySingleQuestionPrefill({
      questionId: 'q1',
      userAnswer: {
        questionID: 'q1',
        answer: { value: 'hydrated answer' },
        additional: { value: 'hydrated notes' },
      },
      buildSliceFromUserAnswers: () => ({
        answers: { q1: { value: 'baseline answer' } },
        additionalComments: { q1: { value: 'baseline notes' } },
        importance: {},
        conviction: {},
      }),
      applyResponseHydrationListToSlice,
      setState: applyState(stateRef),
      updateJsonPreview,
      recalculateEditStats,
    });

    expect(result).toEqual({ applied: true, reason: 'applied' });
    expect(stateRef.current.surveysResponseState).toHaveLength(1);
    expect(presentFixture(stateRef.current.surveysResponseState)[0]).toMatchObject({
      answers: { q1: { value: 'hydrated answer' } },
      additionalComments: { q1: { value: 'hydrated notes' } },
    });
    expect(stateRef.current.editBaseline).toMatchObject({
      answers: { q1: { value: 'baseline answer' } },
      additionalComments: { q1: { value: 'baseline notes' } },
    });
    expect(updateJsonPreview).toHaveBeenCalled();
    expect(recalculateEditStats).toHaveBeenCalled();
  });

  it('prefills multi-question responses into ensured survey slots', () => {
    const stateRef: SurveyStateRef = {
      current: {
        surveysResponseState: [
          { answers: { keep: { value: 'persisted' } }, importance: {}, conviction: {}, additionalComments: {} },
        ],
        editBaseline: { answers: {}, importance: {}, conviction: {}, additionalComments: {} },
        isDirty: false,
        submissionComplete: false,
      },
    };
    const updateJsonPreview = jest.fn();
    const recalculateEditStats = jest.fn();

    const result = executeSurveyResponsePrefill({
      surveyIndex: 1,
      userAnswers: {
        responses: [
          {
            questionID: 'q1',
            answer: { value: 'hydrated answer' },
            additional: { value: 'hydrated notes' },
            importance: 4,
            conviction: 7,
          },
        ],
      },
      buildSliceFromUserAnswers: () => ({
        answers: { q1: { value: 'baseline answer' } },
        additionalComments: { q1: { value: 'baseline notes' } },
        importance: { q1: 4 },
        conviction: { q1: 7 },
      }),
      applyResponseHydrationListToSlice,
      setState: applyState(stateRef),
      updateJsonPreview,
      recalculateEditStats,
    });

    expect(result).toEqual({ applied: true, reason: 'applied' });
    expect(stateRef.current.surveysResponseState).toHaveLength(2);
    expect(presentFixture(stateRef.current.surveysResponseState)[0]).toEqual({
      answers: { keep: { value: 'persisted' } },
      importance: {},
      conviction: {},
      additionalComments: {},
    });
    expect(presentFixture(stateRef.current.surveysResponseState)[1]).toMatchObject({
      answers: { q1: { value: 'hydrated answer' } },
      importance: { q1: 4 },
      conviction: { q1: 7 },
      additionalComments: { q1: { value: 'hydrated notes' } },
    });
    expect(stateRef.current.editBaseline).toMatchObject({
      answers: { q1: { value: 'baseline answer' } },
      additionalComments: { q1: { value: 'baseline notes' } },
      importance: { q1: 4 },
      conviction: { q1: 7 },
    });
    expect(updateJsonPreview).toHaveBeenCalled();
    expect(recalculateEditStats).toHaveBeenCalled();
  });

  it('merges survey response state into ensured survey slots', () => {
    expect(
      buildMergedSurveyResponseState({
        currentState: [
          {
            answers: { keep: { value: 'persisted' } },
            importance: {},
            conviction: {},
            additionalComments: {},
          },
        ],
        newQuestionPool: [{ id: 'q1' }],
        surveyIndex: 2,
        buildEmptyResponseFieldState: (qid, fieldKey = 'answer') => ({
          value: '',
          qid,
          fieldKey,
        }),
      }),
    ).toEqual([
      {
        answers: { keep: { value: 'persisted' } },
        importance: {},
        conviction: {},
        additionalComments: {},
      },
      { answers: {}, importance: {}, conviction: {}, additionalComments: {} },
      {
        answers: { q1: { value: '', qid: 'q1', fieldKey: 'answer' } },
        importance: {},
        conviction: {},
        additionalComments: { q1: { value: '', qid: 'q1', fieldKey: 'additional' } },
      },
    ]);
  });

  it('does not resurrect cleared draft answers from stale cache', () => {
    const seedPayload = {
      meta: { networkId: 84532, surveyId: 'questions', ts: 111 },
      answers: {
        q1: {
          value: 'keep',
          answerEncrypted: false,
          answerEncryptionAudience: 'self',
          additional: '',
          additionalEncrypted: false,
          additionalEncryptionAudience: 'self',
          importance: null,
          conviction: null,
        },
        q2: {
          value: 'remove-me',
          answerEncrypted: false,
          answerEncryptionAudience: 'self',
          additional: '',
          additionalEncrypted: false,
          additionalEncryptionAudience: 'self',
          importance: null,
          conviction: null,
        },
      },
      baseline: {
        q1: {
          value: 'keep-baseline',
          answerEncrypted: false,
          answerEncryptionAudience: 'self',
          additional: '',
          additionalEncrypted: false,
          additionalEncryptionAudience: 'self',
          importance: null,
          conviction: null,
        },
        q2: {
          value: 'remove-baseline',
          answerEncrypted: false,
          answerEncryptionAudience: 'self',
          additional: '',
          additionalEncrypted: false,
          additionalEncryptionAudience: 'self',
          importance: null,
          conviction: null,
        },
      },
    };
    const key = buildSurveyDraftStorageKey({
      sessionSlug: 'edge',
      networkIdStr: '84532',
      account: '0xabc',
      surveyScope: 'questions',
    });
    const removalPlan = buildPersistedDraftQuestionRemovalPlan({
      raw: JSON.stringify(seedPayload),
      questionId: 'q2',
      buildSemanticSignature: buildSurveyDraftSemanticSignature,
    });
    const tracking = buildPersistedDraftTrackingAfterScopedDelete({
      key,
      lastDraftKey: key,
      lastDraftJSON: JSON.stringify(seedPayload),
      lastDraftSemanticSignature: buildSurveyDraftSemanticSignature(seedPayload),
      draftParseCache: { key, raw: JSON.stringify(seedPayload), parsed: seedPayload },
    });
    const { answersObj, baselineObj } = buildPersistedDraftMapsForAllowedIds({
      allowedQuestionIds: buildPersistDraftAllowedQuestionIds({
        renderedQuestionIds: ['q1'],
        dirtyQuestionIds: [],
        slice: {
          answers: {
            q1: { value: 'keep', encrypted: false, encryptionAudience: 'self' },
          },
          additionalComments: {
            q1: { value: '', encrypted: false, encryptionAudience: 'self' },
          },
          importance: {},
          conviction: {},
        },
      }),
      slice: {
        answers: {
          q1: { value: 'keep', encrypted: false, encryptionAudience: 'self' },
        },
        additionalComments: {
          q1: { value: '', encrypted: false, encryptionAudience: 'self' },
        },
        importance: {},
        conviction: {},
      },
      baselineSlice: {
        answers: {
          q1: { value: 'keep-baseline', encrypted: false, encryptionAudience: 'self' },
        },
        additionalComments: {
          q1: { value: '', encrypted: false, encryptionAudience: 'self' },
        },
        importance: {},
        conviction: {},
      },
      changedFieldsByQid: { q1: { answer: 1 } },
      prevAnswers: nullableRecordFixture(removalPlan.nextPayload?.answers),
      prevBaseline: nullableRecordFixture(removalPlan.nextPayload?.baseline),
      resolvers: draftEntryResolvers,
    });
    const persisted = buildPersistedDraftPayload({
      draftContext,
      answersObj,
      baselineObj,
      now: 222,
    });

    expect(removalPlan.action).toBe('update-storage');
    expect(readCacheFixture(removalPlan, ['nextPayload', ['answers', true], ['q2', true]])).toBeUndefined();
    expect(readCacheFixture(removalPlan, ['nextPayload', ['baseline', true], ['q2', true]])).toBeUndefined();
    expect(tracking.draftParseCache).toBeNull();
    expect(presentFixture(persisted.answers).q2).toBeUndefined();
    expect(presentFixture(persisted.baseline).q2).toBeUndefined();
    expect(readCacheFixture(persisted, ['answers', 'q1', 'value'])).toBe('keep');
    expect(readCacheFixture(persisted, ['baseline', 'q1', 'value'])).toBe('keep-baseline');
  });
});

const applyState = (stateRef: SurveyStateRef) => (update: SurveyStateUpdate, callback?: () => void) => {
  const patch = typeof update === 'function' ? update(stateRef.current) : update;
  stateRef.current = { ...stateRef.current, ...(patch || {}) };
  if (typeof callback === 'function') callback();
  return patch;
};
