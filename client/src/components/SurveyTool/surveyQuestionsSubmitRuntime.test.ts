import { buildDraftAwareCacheHydrationState, buildLocalCacheRehydrationState } from './surveyToolHydrationFlow';
import { LOGIN_FILE_DUE_EVENT, type LoginFileDueRequest } from '../../utilities/session/loginFileDue';
import { runSurveyQuestionsSubmitFailureController } from './surveyQuestionsSubmitController';
import { createSurveyQuestionsSubmitRuntime } from './surveyQuestionsSubmitRuntime';
import { ethers } from 'ethers';
import { webcrypto } from 'crypto';
import { cryptoUtils } from '../../utilities/crypto/cryptography';
import { buildSbtAccessControlConditions } from '../../utilities/crypto/litProtocol';
import { buildFieldEncryptionWorkGroups, verifyEncryptionIntegrity } from './surveyToolSubmitPrepController';
import { processRatingEnvelopesForSubmit } from './surveyToolRatingEnvelopeSubmitController';
import type { SurveyQuestionsLegacyRecord } from './surveyQuestionsTypes';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import { resendPendingDraftTextDeletes, syncDraftText } from './sessionInterviewDraftText';
import { loadSessionInterviewSavedAnswers } from './sessionInterviewSavedAnswers';
import { OWN_ANSWER_READ_LIMIT_MS } from './surveySavedAnswerGate';
import { isWithheldConsent } from './sessionInterviewConsent';

jest.mock('./sessionInterviewSavedAnswers', () => ({
  ...jest.requireActual<Record<string, unknown>>('./sessionInterviewSavedAnswers'),
  loadSessionInterviewSavedAnswers: jest.fn(),
}));
jest.mock('./sessionInterviewDraftText', () => ({
  ...jest.requireActual<Record<string, unknown>>('./sessionInterviewDraftText'),
  resendPendingDraftTextDeletes: jest.fn(async () => undefined),
  syncDraftText: jest.fn(async () => undefined),
}));

const envelopeFixture = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    cipher: 'aes-gcm-256',
    iv: btoa('i'.repeat(12)),
    ciphertext: btoa('synthetic ciphertext'),
    aad: {},
    commitments: { keccak256: `0x${'1'.repeat(64)}` },
    recipients: [{ type: 'self-eip712-v1', wrap_iv: btoa('i'.repeat(12)), wrapped_cek: btoa('k'.repeat(48)) }],
    ...overrides,
  });

const makeWorkerConfig = (workerOrigin: string, sessionId: string) => ({
  slug: 'draft-edge',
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

const createContext = (overrides: SurveyQuestionsLegacyRecord = {}): SurveyQuestionsLegacyRecord => ({
  buildCurrentStepState: jest.fn((step) => ({ currentStep: step })),
  buildFieldEncryptionWorkGroupsCore: jest.fn(() => ({
    groups: [],
    missingRecipients: [],
  })),
  buildSubmissionErrorState: jest.fn((message = '') => ({ submissionError: message })),
  buildSurveysResponseStatePatch: jest.fn((surveysResponseState) => ({ surveysResponseState })),
  canUpdateStateForAsyncSnapshot: jest.fn(() => true),
  clearDraft: jest.fn(),
  clearDraftFor: jest.fn(),
  cryptoUtils: {
    encryptMultipleAnswers: jest.fn(async () => ({
      additionalComments: {
        q1: { encrypted: true, value: 'encrypted-additional' },
      },
      answers: {
        q1: { encrypted: true, value: 'encrypted-answer' },
      },
    })),
    getProviderKind: jest.fn(() => 'injected'),
  },
  deepClone: jest.fn((value) => JSON.parse(JSON.stringify(value))),
  ethers: {
    utils: ethers.utils,
    constants: {
      HashZero: '0x0',
    },
  },
  getAnsweredQuestionsCount: jest.fn(() => 1),
  getChangedQidsAndFields: jest.fn(() => ({ changedQids: new Set(['q1']), changedMap: { q1: { answer: 1 } } })),
  getEffectiveRecipientsForField: jest.fn(() => []),
  getPendingEditStats: jest.fn(() => ({ encrypted: 0, total: 1 })),
  inst: {
    _activeSubmitAttemptSeq: 0,
    _emptySubmitTimer: null,
    _getEffectiveDraftSlug: jest.fn(() => 'draft-edge'),
    _isMounted: true,
    _persistTimer: null,
    _submitAttemptSeq: 0,
    _submitGuard: true,
    _userAnswersSliceCache: { source: 'old', value: {} },
  },
  invalidateDiffCaches: jest.fn(),
  isQuestionLockedForResponse: jest.fn(() => false),
  maybeBlockSubmitUntilQuestionPoolComplete: jest.fn(() => false),
  normalizeQuestionIdKey: jest.fn((value) => String(value || '').toLowerCase()),
  normalizeSessionSlugValue: jest.fn((value) =>
    String(value || '')
      .trim()
      .toLowerCase(),
  ),
  prepareJsonAndHash: jest.fn(() => ({ answers: { q1: 'Yes' } })),
  propsRef: {
    current: {
      account: '0xabc',
      isStandalone: false,
      lit: {
        connectTimeout: 1000,
        getKey: jest.fn(),
        litNetwork: 'datil-dev',
        resourceAbilityRequests: [{ resource: 'resource' }],
        saveKey: jest.fn(),
      },
      loginComplete: true,
      network: { chainId: 11155420 },
      provider: { id: 'provider' },
      questionID: 'q1',
      sessionConfig: null as unknown,
      singleQuestionMode: false,
      surveyId: 'survey-1',
      surveyIndex: 2,
      toggleLoginModal: jest.fn(),
    },
  },
  resolveDiffBaselineSlice: jest.fn(() => ({ answers: {}, additionalComments: {}, importance: {}, conviction: {} })),
  resolveEffectiveSlug: jest.fn(() => 'route-edge'),
  resolveEffectiveResponseGateConfig: jest.fn((_slug, props) => props?.sessionConfig || {}),
  resolveFieldEncryptionAudience: jest.fn((field) => field?.encryptionAudience || 'self'),
  resolveFieldEncryptionGateId: jest.fn(),
  resolveSessionChainId: jest.fn(() => 11155420),
  resolveSubmitEffectiveDraftSlug: jest.fn(({ draftSlug }) => draftSlug),
  resolveSurveyQuestionsSubmittedResponseUrl: jest.fn(() => '/response/0xabc'),
  resolveSurveyQuestionsSubmitPendingStats: jest.fn(({ getPendingEditStats }) => getPendingEditStats()),
  runSurveyQuestionsStaleSubmitController: jest.fn(({ snapshot, ports }) => {
    ports.clearSubmitGuard();
    ports.canUpdateSubmitState(snapshot);
    ports.isSubmitAttemptActive(snapshot.submitAttemptId, snapshot);
    ports.finishSubmitAttempt(snapshot.submitAttemptId);
    ports.setSubmitStaleState({ isSubmitting: false });
    return { statePatch: { isSubmitting: false } };
  }),
  runSurveyQuestionsSubmitFailureController: jest.fn(),
  runSurveyQuestionsSubmitStartController: jest.fn(({ ports }) => {
    const submitAttemptId = ports.startSubmitAttempt();
    ports.setSubmitStartState({ isSubmitting: true });
    return { statePatch: { isSubmitting: true }, submitAttemptId };
  }),
  runSurveyQuestionsSubmitSuccessController: jest.fn(),
  setState: jest.fn(),
  stateRef: {
    current: {
      hasEncryptedChanges: false,
      hasher: { id: 'hasher' },
      modifiedCount: 1,
      pileQuestions: [],
      questionPool: [{ id: 'q1' }],
      submittedSinceLastEdit: false,
      surveysResponseState: [
        { answers: {} },
        { answers: {} },
        {
          additionalComments: {},
          answers: {
            q1: { value: 'Yes' },
          },
          conviction: {},
          importance: {},
        },
      ],
    },
  },
  submitSurveyResponse: jest.fn(async () => ({
    __ceQuestionResponses: [{ questionID: 'q1' }],
    __ceSubmissionGroupKey: 'draft-edge',
    __ceSurveyId: 'survey-1',
    __ceSurveyResponse: {},
    blockNumber: 10,
  })),
  surveyLog: {
    error: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
  },
  verifyEncryption: jest.fn(async () => true),
  writeSubmittedResponsesToLocalCaches: jest.fn(async () => ({
    questionCacheWritten: true,
    surveyCacheWritten: true,
  })),
  ...overrides,
});

const sharingContext = () => {
  jest.mocked(loadSessionInterviewSavedAnswers).mockReset();
  const context = createContext();
  context.propsRef.current.sessionConfig = makeWorkerConfig(
    'https://a.example.com',
    '0x00112233445566778899aabbccddeeff',
  );
  const shared = { predictionComparison: { version: 2 }, consentSavedAt: 20000, consentStorageRefId: 'z' };
  context.stateRef.current.editBaseline = { interviewProvenance: { q1: shared, q2: shared } };
  return context;
};

describe('surveyQuestionsSubmitRuntime', () => {
  it('keeps the operation across failed and partial attempts and clears it after saving everything', async () => {
    const context = createContext();
    const receipt = { __ceQuestionResponses: [{ questionID: 'q1' }], __ceSubmissionGroupKey: 'draft-edge' };
    context.submitSurveyResponse
      .mockRejectedValueOnce(new Error('reply lost'))
      .mockResolvedValueOnce({ ...receipt, retryPending: true })
      .mockResolvedValueOnce(receipt);
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    await runtime.encryptAndUpload();
    const operation = context.inst._submitOperationId;
    const revisions = context.inst._submitUploadRevisions;
    expect(revisions).toBeInstanceOf(Map);
    expect(operation).toEqual(expect.any(String));
    await runtime.encryptAndUpload();
    expect(context.inst._submitOperationId).toBe(operation);
    expect(context.inst._submitUploadRevisions).toBe(revisions);
    await runtime.encryptAndUpload();
    expect(
      context.submitSurveyResponse.mock.calls.map(
        (call: unknown[]) => (call[2] as { operationId: string }).operationId,
      ),
    ).toEqual([operation, operation, operation]);
    expect(context.inst._submitOperationId).toBeUndefined();
    expect(context.inst._submitUploadRevisions).toBeUndefined();
  });

  it.each([
    ['writes a draft change still waiting when Submit returns', true],
    ['writes no draft when none was waiting', false],
  ])('%s, once the stored answers are the baseline', async (_name, pending) => {
    const persistDraftSafely = jest.fn();
    const context = createContext({ persistDraftSafely });
    const timer = pending ? setTimeout(() => undefined, 60_000) : null;
    context.inst._persistTimer = timer;
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    // Not before the baseline moves: written then, it would keep the stored answers' drafts.
    expect(context.inst._persistTimer).toBeNull();
    expect(persistDraftSafely).not.toHaveBeenCalled();
    await context.runSurveyQuestionsSubmitSuccessController.mock.calls[0][0].afterStateApplied();
    // Dropped, an answer changed just before the Submit returned and still unsent would be lost on reload.
    expect(persistDraftSafely).toHaveBeenCalledTimes(pending ? 1 : 0);
    if (timer) clearTimeout(timer);
  });

  describe('a Submit that finds the login file due again', () => {
    const due =
      'Your login file is needed again. Reload the page, then log in with your file. Unsent answers are kept.';
    // Stands in for the window: takes each request, and answers it as the test says.
    const withWindow = async (answer: boolean | null, run: (asked: LoginFileDueRequest[]) => Promise<void>) => {
      const asked: LoginFileDueRequest[] = [];
      const listen = (event: Event) => {
        const request = (event as CustomEvent<LoginFileDueRequest>).detail;
        if (answer === null) return;
        request.take();
        asked.push(request);
        // After the Submit has gone to wait, as a person's choice comes.
        setTimeout(() => request.answer(answer), 0);
      };
      window.addEventListener(LOGIN_FILE_DUE_EVENT, listen);
      try {
        await run(asked);
      } finally {
        window.removeEventListener(LOGIN_FILE_DUE_EVENT, listen);
      }
    };

    it.each([true, false])('resumes a sharing check only if the file is renewed (%s)', async (renew) => {
      await withWindow(renew, async (asked) => {
        const context = sharingContext();
        const typed = context.stateRef.current.surveysResponseState[2];
        jest
          .mocked(loadSessionInterviewSavedAnswers)
          .mockRejectedValueOnce(new Error(due))
          .mockResolvedValueOnce([{ questionID: 'q1', _consentOwnRead: true, _responseTimestamp: 21 }]);
        const result = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
        expect(asked).toHaveLength(1);
        expect(result.status).toBe(renew ? 'submitted' : 'failed');
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(renew ? 1 : 0);
        if (!renew) {
          expect(context.clearDraftFor).not.toHaveBeenCalled();
          expect(context.stateRef.current.surveysResponseState[2]).toEqual(typed);
        }
      });
    });

    it('waits for the file, then goes ahead as one Submit with one outcome', async () => {
      await withWindow(true, async (asked) => {
        const context = createContext();
        context.submitSurveyResponse.mockRejectedValueOnce(new Error(due));
        const runtime = createSurveyQuestionsSubmitRuntime(context);
        // The caller sees the Submit succeed: no failure in between for it to undo anything on.
        await expect(runtime.encryptAndUpload()).resolves.toEqual({ status: 'submitted' });
        expect(asked).toHaveLength(1);
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(2);
        expect(context.runSurveyQuestionsSubmitFailureController).not.toHaveBeenCalled();
        expect(context.inst._submitGuard).toBeFalsy();
      });
    });

    it('fails with its line under the bar when the window is closed', async () => {
      await withWindow(false, async (asked) => {
        const context = createContext();
        context.submitSurveyResponse.mockRejectedValueOnce(new Error(due));
        const runtime = createSurveyQuestionsSubmitRuntime(context);
        await expect(runtime.encryptAndUpload()).resolves.toEqual({ status: 'failed', message: due });
        expect(asked).toHaveLength(1);
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(1);
        expect(context.runSurveyQuestionsSubmitFailureController).toHaveBeenCalledWith(
          expect.objectContaining({ error: expect.objectContaining({ message: due }) }),
        );
      });
    });

    it('fails the same way where nothing on the page can show the window', async () => {
      await withWindow(null, async () => {
        const context = createContext();
        context.submitSurveyResponse.mockRejectedValueOnce(new Error(due));
        await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
          status: 'failed',
          message: due,
        });
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(1);
      });
    });

    it('does not ask again if the saved-answer read already renewed the file', async () => {
      await withWindow(true, async (asked) => {
        const context = createContext();
        context.submitSurveyResponse.mockRejectedValue(new Error(due));
        await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload(null, true)).resolves.toEqual({
          status: 'failed',
          message: due,
        });
        expect(asked).toHaveLength(0);
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(1);
      });
    });

    it('asks once per Submit: still due after the file, it fails rather than ask again', async () => {
      await withWindow(true, async (asked) => {
        const context = createContext();
        context.submitSurveyResponse.mockRejectedValue(new Error(due));
        await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
          status: 'failed',
          message: due,
        });
        expect(asked).toHaveLength(1);
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(2);
      });
    });

    it('sends nothing when the page moved to another session while the window was open', async () => {
      await withWindow(true, async () => {
        const context = createContext();
        context.submitSurveyResponse.mockImplementationOnce(async () => {
          // The person left for another session before choosing the file.
          context.inst._getEffectiveDraftSlug.mockReturnValue('different-session');
          throw new Error(due);
        });
        const result = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
        expect(result.status).toBe('stale');
        expect(context.submitSurveyResponse).toHaveBeenCalledTimes(1);
      });
    });

    it('asks for nothing on any other failure', async () => {
      await withWindow(true, async (asked) => {
        const context = createContext();
        context.submitSurveyResponse.mockRejectedValueOnce(new Error('Upload failed.'));
        await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
        expect(asked).toHaveLength(0);
      });
    });
  });

  it('starts a new operation when the account or session changes after a failed attempt', async () => {
    const context = createContext();
    context.submitSurveyResponse.mockRejectedValue(new Error('reply lost'));
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    await runtime.encryptAndUpload();
    const first = context.inst._submitOperationId;
    context.propsRef.current.account = '0xdef';
    await runtime.encryptAndUpload();
    const second = context.inst._submitOperationId;
    expect(second).toEqual(expect.any(String));
    expect(second).not.toBe(first);
    context.inst._getEffectiveDraftSlug.mockReturnValue('different-session');
    await runtime.encryptAndUpload();
    expect(context.inst._submitOperationId).not.toBe(second);
  });

  it('deletes withdrawn AI draft text even when the session changes during the upload', async () => {
    jest.mocked(syncDraftText).mockClear();
    const context = createContext();
    // The session no longer keeps text, but the earlier saved answer did; this submit withdraws it.
    context.propsRef.current.sessionConfig = { interviewMode: { keepDraftTextForAdmins: false } };
    context.stateRef.current.editBaseline = { interviewProvenance: { q1: { draftTextConsent: true } } };
    context.submitSurveyResponse.mockImplementationOnce(async () => {
      context.inst._getEffectiveDraftSlug.mockReturnValue('next-session');
      context.stateRef.current.editBaseline = {};
      return { __ceQuestionResponses: [{ questionID: 'q1', interviewProvenance: {} }] };
    });
    const outcome = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(outcome).toEqual(expect.objectContaining({ status: 'stale' }));
    expect(jest.mocked(syncDraftText)).toHaveBeenCalledWith(
      { put: [], remove: ['q1'] },
      expect.objectContaining({ sessionSlug: 'draft-edge', account: '0xabc' }),
    );
  });

  it('shows Submitted without waiting on AI draft text, which never asks for a sign-in', async () => {
    const context = createContext();
    context.propsRef.current.sessionConfig = { interviewMode: { keepDraftTextForAdmins: true } };
    context.submitSurveyResponse.mockResolvedValueOnce({ __ceQuestionResponses: [{ questionID: 'q1' }] });
    let failSync: (error: Error) => void = () => undefined;
    jest
      .mocked(syncDraftText)
      .mockClear()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failSync = reject;
          }),
      );
    const outcome = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(outcome).toEqual({ status: 'submitted' });
    expect(context.runSurveyQuestionsSubmitSuccessController).toHaveBeenCalled();
    expect(jest.mocked(syncDraftText)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ prompt: false }),
    );
    expect(context.setState).not.toHaveBeenCalledWith(
      expect.objectContaining({ submissionError: expect.stringContaining('AI draft text') }),
    );
    failSync(new Error('sign-in needed'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context.setState).toHaveBeenCalledWith({
      submissionError: 'Your answers were saved, but the AI draft text kept for admins could not be updated.',
    });
  });

  it.each([
    ['adds to what that Submit reported', null],
    ['says nothing while a later Submit runs', 2],
    ['says nothing once a later Submit has finished', 0],
  ])('a late AI draft text failure %s', async (_name, activeLaterSubmit) => {
    const laterSubmit = activeLaterSubmit !== null;
    const context = createContext();
    context.propsRef.current.sessionConfig = { interviewMode: { keepDraftTextForAdmins: true } };
    context.submitSurveyResponse.mockResolvedValueOnce({ __ceQuestionResponses: [{ questionID: 'q1' }] });
    let failSync: (error: Error) => void = () => undefined;
    jest.mocked(syncDraftText).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failSync = reject;
        }),
    );
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    context.stateRef.current.submissionError = "Some answers didn't save (busy).";
    if (laterSubmit) {
      context.inst._submitAttemptSeq = 2;
      context.inst._activeSubmitAttemptSeq = activeLaterSubmit;
    }
    context.setState.mockClear();
    failSync(new Error('busy'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (laterSubmit) expect(context.setState).not.toHaveBeenCalled();
    else
      expect(context.setState).toHaveBeenCalledWith({
        submissionError:
          "Some answers didn't save (busy). Your answers were saved, but the AI draft text kept for admins could not be updated.",
      });
  });

  it('resends kept AI draft text deletes for whoever is signed in, and for no one signed out', () => {
    jest.mocked(resendPendingDraftTextDeletes).mockClear();
    const context = createContext();
    context.propsRef.current.sessionConfig = { interviewMode: {} };
    createSurveyQuestionsSubmitRuntime(context).resendDraftTextDeletes();
    expect(jest.mocked(resendPendingDraftTextDeletes)).toHaveBeenCalledWith({
      sessionConfig: expect.anything(),
      sessionSlug: 'draft-edge',
      account: '0xabc',
    });
    context.propsRef.current.loginComplete = false;
    createSurveyQuestionsSubmitRuntime(context).resendDraftTextDeletes();
    expect(jest.mocked(resendPendingDraftTextDeletes)).toHaveBeenCalledTimes(1);
  });

  it('leaves AI draft text alone when another account signs in during the upload', async () => {
    jest.mocked(syncDraftText).mockClear();
    const context = createContext();
    context.propsRef.current.sessionConfig = { interviewMode: { keepDraftTextForAdmins: true } };
    context.submitSurveyResponse.mockImplementationOnce(async () => {
      context.propsRef.current.account = '0xdef';
      return { __ceQuestionResponses: [{ questionID: 'q1', interviewProvenance: {} }] };
    });
    const outcome = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(outcome).toEqual(expect.objectContaining({ status: 'stale' }));
    expect(jest.mocked(syncDraftText)).not.toHaveBeenCalled();
  });

  it('builds Lit encryption options from recipient gates and current hooks', () => {
    const context = createContext();
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    const recipient = {
      accessControlConditions: [{ contractAddress: '0x1' }],
      chain: 'optimismSepolia',
    };

    expect(runtime.buildLitEncryptionOptionsForRecipients([recipient])).toEqual(
      expect.objectContaining({
        accessControlConditions: recipient.accessControlConditions,
        chain: 'optimismSepolia',
        connectTimeout: 1000,
        litNetwork: 'datil-dev',
        providerLike: context.propsRef.current.provider,
        recipients: [recipient],
        resourceAbilityRequests: [{ resource: 'resource' }],
      }),
    );
  });

  it('builds stable submit context keys and owns active attempt cleanup', () => {
    const context = createContext();
    const runtime = createSurveyQuestionsSubmitRuntime(context);

    const snapshot = runtime.buildSubmitContextSnapshot();
    const key = runtime.buildSubmitContextKey(snapshot);
    const attemptId = runtime.startSubmitAttempt();

    expect(snapshot).toEqual(
      expect.objectContaining({
        account: '0xabc',
        chainId: 11155420,
        effectiveDraftSlug: 'draft-edge',
        providerKind: 'injected',
        surveyIndex: 2,
      }),
    );
    expect(key).toContain('0xabc|injected|draft-edge|11155420|survey|2|survey-1|q1');
    expect(attemptId).toBe(1);
    expect(context.inst._activeSubmitAttemptSeq).toBe(1);

    runtime.finishSubmitAttempt(99);
    expect(context.inst._activeSubmitAttemptSeq).toBe(1);
    runtime.finishSubmitAttempt(1);
    expect(context.inst._activeSubmitAttemptSeq).toBe(0);
  });

  it('invalidates a submit snapshot when the same slug switches Worker identity', () => {
    const configA = makeWorkerConfig('https://a.example.com', '0x00112233445566778899aabbccddeeff');
    const configB = makeWorkerConfig('https://b.example.com', '0xffeeddccbbaa99887766554433221100');
    const context = createContext();
    context.propsRef.current.sessionConfig = configA;
    context.resolveSessionChainId.mockReturnValue(null as unknown as number);
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    const snapshotA = runtime.buildSubmitContextSnapshot();

    context.propsRef.current = {
      ...context.propsRef.current,
      sessionConfig: configB,
    };
    const snapshotB = runtime.buildSubmitContextSnapshot();

    expect(snapshotA.workerTargetValid).toBe(true);
    expect(snapshotA.workerTargetKey).not.toBe(snapshotB.workerTargetKey);
    expect(runtime.isSubmitContextCurrent(snapshotA)).toBe(false);
  });

  it('runs stale submit cleanup through the submit controller ports', () => {
    const context = createContext();
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    context.inst._activeSubmitAttemptSeq = 3;

    runtime.handleStaleSubmitContext({ mounted: true, submitAttemptId: 3 });

    expect(context.inst._submitGuard).toBe(false);
    expect(context.runSurveyQuestionsStaleSubmitController).toHaveBeenCalled();
    expect(context.setState).toHaveBeenCalledWith({ isSubmitting: false });
    expect(context.inst._activeSubmitAttemptSeq).toBe(0);
  });

  it('encrypts field work groups with Lit recipients when gated', async () => {
    const context = createContext();
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    const workGroups = [
      {
        qids: ['q1'],
        recipients: [
          {
            accessControlConditions: [{ contractAddress: '0x1' }],
            chain: 'optimismSepolia',
          },
        ],
        slice: {
          additionalComments: {
            q1: { value: 'note' },
          },
          answers: {
            q1: { value: 'Yes' },
          },
        },
      },
    ];

    await expect(runtime.encryptFieldWorkGroups({ workGroups, baseOpts: { chainId: 11155420 } })).resolves.toEqual({
      additionalComments: {
        q1: { encrypted: true, value: 'encrypted-additional' },
      },
      answers: {
        q1: { encrypted: true, value: 'encrypted-answer' },
      },
    });
    expect(context.cryptoUtils.encryptMultipleAnswers).toHaveBeenCalledWith(
      workGroups[0].slice,
      expect.objectContaining({
        chainId: 11155420,
        lit: expect.objectContaining({
          chain: 'optimismSepolia',
        }),
        onlyTheseQids: ['q1'],
      }),
    );
  });

  it('passes a pre-encryption prediction comparison snapshot into submission', async () => {
    const context = createContext();
    context.getPendingEditStats.mockReturnValue({ encrypted: 1, total: 1 });
    context.buildFieldEncryptionWorkGroupsCore.mockReturnValue({
      groups: [{ qids: ['q1'], recipients: [], slice: { answers: { q1: { value: 'Final answer' } } } }],
      missingRecipients: [],
    });
    context.stateRef.current.surveysResponseState[2] = {
      additionalComments: { q1: { value: 'Final note', encrypted: true } },
      answers: { q1: { value: 'Final answer', encrypted: true } },
      conviction: {},
      importance: {},
      interviewProvenance: {
        q1: {
          includePredictionComparison: true,
          originalPrediction: { answer: 'Original answer' },
        },
      },
    };

    const runtime = createSurveyQuestionsSubmitRuntime(context);
    await expect(runtime.encryptAndUpload()).resolves.toEqual({ status: 'submitted' });

    expect(context.cryptoUtils.encryptMultipleAnswers).toHaveBeenCalled();
    expect(context.submitSurveyResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: { q1: { encrypted: true, value: 'encrypted-answer' } },
        interviewProvenance: {
          q1: expect.objectContaining({
            submissionValueSnapshot: {
              answer: 'Final answer',
              additionalComments: 'Final note',
            },
          }),
        },
      }),
      expect.any(Set),
      expect.any(Object),
    );
  });

  it('clears the submit guard and opens login instead of submitting when unauthenticated', async () => {
    const context = createContext({
      propsRef: {
        current: {
          ...createContext().propsRef.current,
          loginComplete: false,
        },
      },
    });
    const runtime = createSurveyQuestionsSubmitRuntime(context);

    await expect(runtime.encryptAndUpload()).resolves.toEqual({ status: 'login-required' });

    expect(context.inst._submitGuard).toBe(false);
    expect(context.propsRef.current.toggleLoginModal).toHaveBeenCalledWith(true);
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
  });

  it('returns a failed outcome instead of reporting success when there is nothing to submit', async () => {
    const context = createContext({
      getAnsweredQuestionsCount: jest.fn(() => 0),
    });
    const runtime = createSurveyQuestionsSubmitRuntime(context);

    await expect(runtime.encryptAndUpload()).resolves.toEqual({
      status: 'failed',
      message: 'No responses to submit.',
    });

    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
    expect(context.setState).toHaveBeenCalledWith({ submissionError: 'No responses to submit.' });
    clearTimeout(context.inst._emptySubmitTimer);
    context.inst._emptySubmitTimer = null;
  });
});

describe('quadratic submission boundary', () => {
  it.each([[8, -6], [1.5, 0], ['3', -4], [1]])(
    'rejects invalid allocation %j before encryption or upload',
    async (...values) => {
      const context = createContext();
      context.stateRef.current.questionPool = [
        { id: 'q1', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 99 },
      ];
      context.stateRef.current.surveysResponseState[2].answers.q1.value = values;
      await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
      expect(context.submitSurveyResponse).not.toHaveBeenCalled();
      expect(context.cryptoUtils.encryptMultipleAnswers).not.toHaveBeenCalled();
      expect(context.runSurveyQuestionsSubmitFailureController).toHaveBeenCalled();
    },
  );

  it.each(['cloudflare', 'smart-contracts'])('submits valid quadratic answers unchanged in %s mode', async (mode) => {
    const context = createContext();
    context.propsRef.current.sessionConfig =
      mode === 'cloudflare' ? makeWorkerConfig('https://worker.example', 'fixture') : {};
    context.stateRef.current.questionPool = [
      { id: 'q1', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 25 },
    ];
    context.stateRef.current.surveysResponseState[2].answers.q1.value = [3, -4];
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(context.submitSurveyResponse).toHaveBeenCalledWith(
      expect.objectContaining({ answers: { q1: { value: [3, -4] } } }),
      expect.any(Set),
      expect.any(Object),
    );
    expect(context.runSurveyQuestionsSubmitFailureController).not.toHaveBeenCalled();
  });

  it('validates a quadratic answer whose pool id differs in case from the edited key', async () => {
    const context = createContext();
    context.stateRef.current.questionPool = [
      { id: 'Q1', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 99 },
    ];
    context.stateRef.current.surveysResponseState[2].answers.q1.value = [8, -6];
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
    expect(context.runSurveyQuestionsSubmitFailureController).toHaveBeenCalled();
  });

  it('allows a comment-only edit while the existing allocation remains encrypted', async () => {
    const context = createContext();
    context.stateRef.current.questionPool = [{ id: 'q1', type: 'quadratic', options: ['Parks', 'Transit'] }];
    context.stateRef.current.surveysResponseState[2].answers.q1 = {
      value: '*',
      encrypted: true,
      encryptedPortion: envelopeFixture(),
    };
    context.getChangedQidsAndFields.mockReturnValue({
      changedQids: new Set(['q1']),
      changedMap: { q1: { additional: 1 } },
    });
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(context.submitSurveyResponse).toHaveBeenCalled();
  });
});

it('ranks submitted consent using the Worker receipt instead of the browser clock', async () => {
  const context = createContext();
  context.prepareJsonAndHash.mockReturnValue({
    timeStamp: 9999999999,
    responses: [{ questionID: 'q1', responderName: 'Participant' }],
  });
  context.submitSurveyResponse.mockResolvedValue({
    __ceQuestionResponses: [{ questionID: 'q1' }],
    questionResponseRefs: [
      { questionId: 'q1', storageRef: { id: 'server-ref', createdAt: '2026-10-02T10:00:00.000Z' } },
    ],
  });
  await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
  const { editBaseline } = context.runSurveyQuestionsSubmitSuccessController.mock.calls[0][0];
  expect(editBaseline.interviewProvenance.q1).toMatchObject({
    consentSavedAt: Date.parse('2026-10-02T10:00:00.000Z'),
    consentStorageRefId: 'server-ref',
  });
});

it.each(['q1', 'Q1'])(
  'keeps a submitted withdrawal on %s over a public copy with the same timestamp',
  async (questionID) => {
    const context = createContext();
    const createdAt = '2026-10-02T10:00:00.000Z';
    const withdrawn = { questionID, interviewProvenance: { includePredictionComparison: false } };
    context.prepareJsonAndHash.mockReturnValue({ responses: [withdrawn] });
    context.submitSurveyResponse.mockResolvedValue({
      __ceQuestionResponses: [withdrawn],
      questionResponseRefs: [{ questionId: 'q1', storageRef: { id: 'withdrawal', createdAt } }],
    });
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    const { editBaseline } = context.runSurveyQuestionsSubmitSuccessController.mock.calls[0][0];
    const { nextBaseline } = buildLocalCacheRehydrationState({
      renderedQuestionIds: ['q1'],
      prevBaseline: editBaseline,
      cacheSlice: {
        interviewProvenance: {
          q1: {
            includePredictionComparison: true,
            consentSavedAt: Date.parse(createdAt),
            consentStorageRefId: 'earlier',
          },
        },
      },
      cloneBaseline: (value: unknown) => JSON.parse(JSON.stringify(value)),
      buildDraftAwareCacheHydrationState,
      applyLocalCacheHydrationEntryToSlice: () => false,
    });
    expect(nextBaseline.interviewProvenance).toMatchObject({
      q1: { includePredictionComparison: false, consentStorageRefId: 'withdrawal' },
    });
  },
);

it('marks only the uploaded questions saved and keeps other changes drafted', async () => {
  const context = createContext();
  context.getChangedQidsAndFields.mockReturnValue({
    changedQids: new Set(['q1', 'q2']),
    changedMap: { q1: { answer: 1 }, q2: { answer: 1 } },
  });
  context.resolveDiffBaselineSlice.mockReturnValue({
    answers: { q1: { value: 'Old' }, q2: { value: 'Saved' } },
    additionalComments: {},
    importance: {},
    conviction: {},
  });
  context.stateRef.current.surveysResponseState[2] = {
    answers: { q1: { value: 'Yes' }, q2: { value: '' } },
    additionalComments: {},
    importance: {},
    conviction: {},
  };

  await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
    status: 'submitted',
  });

  expect(context.clearDraftFor.mock.calls).toEqual([['q1']]);
  const { editBaseline } = context.runSurveyQuestionsSubmitSuccessController.mock.calls[0][0];
  expect(editBaseline.answers).toEqual({ q1: { value: 'Yes' }, q2: { value: 'Saved' } });
});

describe('answer size budget', () => {
  const KIB = 1024;
  const half = 49_152 / 2;
  // Counted as JSON strings: these fill half the locked-text budget each, quotes included.
  const fill = (bytes: number, char = 'x') => char.repeat(bytes - 2);
  const locked = (value: string) => ({ value, encrypted: true, encryptionAudience: 'self_admin' });
  const TOO_LONG = /This answer( or comment)? is too long to save\. Shorten (it|them) by about [\d,]+ characters?\./;
  const prepare = (
    mode: 'cloudflare' | 'smart-contracts',
    answer: unknown,
    comment: unknown,
    questionPool: Array<Record<string, unknown>> = [{ id: 'q1', type: 'freeform', prompt: 'Tell us more' }],
  ) => {
    const context = createContext();
    context.propsRef.current.sessionConfig =
      mode === 'cloudflare' ? makeWorkerConfig('https://worker.example', '0x00112233445566778899aabbccddeeff') : {};
    context.stateRef.current.questionPool = questionPool;
    context.stateRef.current.surveysResponseState[2] = {
      answers: { q1: typeof answer === 'string' ? { value: answer } : answer },
      additionalComments: { q1: typeof comment === 'string' ? { value: comment } : comment },
      importance: {},
      conviction: {},
    };
    return context;
  };

  it('refuses an oversized Worker answer before locking or upload, by name', async () => {
    const context = prepare('cloudflare', locked(fill(half)), locked(fill(half + 10)));
    const message =
      "“Tell us more” wasn't submitted. This answer or comment is too long to save. Shorten them by about 10 characters.";

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'failed',
      message,
    });
    expect(context.cryptoUtils.encryptMultipleAnswers).not.toHaveBeenCalled();
    expect(context.verifyEncryption).not.toHaveBeenCalled();
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
    expect(context.runSurveyQuestionsSubmitFailureController).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.objectContaining({ message }) }),
    );
  });

  it('keeps the plain message on a single-question page', async () => {
    const context = prepare('cloudflare', locked(fill(half)), locked(fill(half + 10)));
    context.propsRef.current.singleQuestionMode = true;
    // A single-question page keeps its answers in the first slice.
    context.stateRef.current.surveysResponseState[0] = context.stateRef.current.surveysResponseState[2];

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'failed',
      message: 'This answer or comment is too long to save. Shorten them by about 10 characters.',
    });
  });

  it('submits a Worker answer that exactly fills the budget', async () => {
    const context = prepare('cloudflare', locked(fill(half)), locked(fill(half)));
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'submitted',
    });
    expect(context.submitSurveyResponse).toHaveBeenCalled();
  });

  it('lets unlocked text use the whole stored answer', async () => {
    const context = prepare('cloudflare', fill(40 * KIB), fill(20 * KIB, 'c'));
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'submitted',
    });
  });

  it('leaves answers stored outside the Worker unchanged', async () => {
    const context = prepare('smart-contracts', locked(fill(half)), locked(fill(half + 10)));
    await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    expect(context.submitSurveyResponse).toHaveBeenCalled();
  });

  it('holds back only the oversized answers, names them, and submits the rest', async () => {
    const context = prepare('cloudflare', 'Yes', '', [
      { id: 'q1', type: 'freeform', prompt: 'First question' },
      { id: 'q2', type: 'freeform', prompt: 'Second question' },
    ]);
    context.getChangedQidsAndFields.mockReturnValue({
      changedQids: new Set(['q1', 'q2']),
      changedMap: { q1: { answer: 1 }, q2: { answer: 1 } },
    });
    const slice = context.stateRef.current.surveysResponseState[2];
    slice.answers.q2 = { value: fill(100 * KIB) };
    slice.additionalComments.q2 = { value: '' };

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'submitted',
    });

    expect(context.submitSurveyResponse).toHaveBeenCalledWith(expect.anything(), new Set(['q1']), expect.anything());
    expect(context.inst._heldBackSubmitQids).toEqual(['q2']);
    expect(context.inst._heldBackSubmitMessage).toMatch(
      /^“Second question” wasn't submitted\. This answer is too long/,
    );
    expect(context.setState).toHaveBeenCalledWith({ submissionError: context.inst._heldBackSubmitMessage });
    // The held-back answer keeps its draft; only the uploaded one is cleared.
    expect(context.clearDraftFor.mock.calls).toEqual([['q1']]);
    context.stateRef.current.draftPersistenceError = 'Draft changes are only in memory.';
    context.getChangedQidsAndFields.mockReturnValue({
      changedQids: new Set(['q2']),
      changedMap: { q2: { answer: 1 } },
    });
    await context.runSurveyQuestionsSubmitSuccessController.mock.calls[0][0].afterStateApplied();
    expect(context.setState).not.toHaveBeenCalledWith({ draftPersistenceError: '' });
  });

  it('keeps a held-back answer out of the saved answers it reports', async () => {
    const context = prepare('cloudflare', 'Yes', '', [
      { id: 'q1', type: 'freeform', prompt: 'First question' },
      { id: 'q2', type: 'freeform', prompt: 'Second question' },
      { id: 'q3', type: 'freeform', prompt: 'Third question' },
    ]);
    context.getChangedQidsAndFields.mockReturnValue({
      changedQids: new Set(['q1', 'q2', 'q3']),
      changedMap: { q1: { answer: 1 }, q2: { answer: 1 }, q3: { answer: 1 } },
    });
    const slice = context.stateRef.current.surveysResponseState[2];
    slice.answers.q2 = { value: fill(100 * KIB) };
    slice.answers.q3 = { value: fill(100 * KIB, 'z') };
    const builtRow = (questionID: string, value: string) => ({ questionID, answer: { value } });
    context.prepareJsonAndHash.mockImplementation((_index: number, _account: unknown, overrideSlice: any) => ({
      responses: Object.entries(overrideSlice?.answers || {}).map(([qid, field]: [string, any]) =>
        builtRow(qid, field.value),
      ),
    }));
    // q2 has a saved answer; q3 was never saved.
    const savedQ2 = { questionID: 'q2', answer: { value: 'Saved second answer' } };
    context.stateRef.current.userAnswers = { responses: [savedQ2] };

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'submitted',
    });

    const [{ userAnswers }] = context.runSurveyQuestionsSubmitSuccessController.mock.calls[0];
    expect(userAnswers.responses).toEqual([expect.objectContaining(builtRow('q1', 'Yes')), savedQ2]);
  });

  it('names every oversized answer when none can be submitted', async () => {
    const context = prepare('cloudflare', fill(100 * KIB), '', [
      { id: 'q1', type: 'freeform', prompt: 'First question' },
      { id: 'q2', type: 'freeform', prompt: '[encrypted]' },
    ]);
    context.getChangedQidsAndFields.mockReturnValue({
      changedQids: new Set(['q1', 'q2']),
      changedMap: { q1: { answer: 1 }, q2: { answer: 1 } },
    });
    const slice = context.stateRef.current.surveysResponseState[2];
    slice.answers.q2 = { value: fill(100 * KIB) };
    slice.additionalComments.q2 = { value: '' };

    const result = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();

    expect(result.status).toBe('failed');
    expect(result.message).toMatch(/^“First question” wasn't submitted\. This answer is too long/);
    expect(result.message).toMatch(/ Question q2… wasn't submitted\. This answer is too long/);
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
  });

  it('keeps a held-back answer named when the rest then fails', async () => {
    const context = prepare('cloudflare', 'Yes', '', [
      { id: 'q1', type: 'freeform', prompt: 'First question' },
      { id: 'q2', type: 'freeform', prompt: 'Second question' },
    ]);
    context.getChangedQidsAndFields.mockReturnValue({
      changedQids: new Set(['q1', 'q2']),
      changedMap: { q1: { answer: 1 }, q2: { answer: 1 } },
    });
    context.stateRef.current.surveysResponseState[2].answers.q2 = { value: fill(100 * KIB) };
    context.submitSurveyResponse.mockRejectedValueOnce(new Error('Upload failed.'));

    const result = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();

    expect(result.status).toBe('failed');
    expect(result.message).toMatch(/^Upload failed\. “Second question” wasn't submitted\./);
  });

  it('counts the prompt copy and locking against the stored answer cap', async () => {
    // Inside the locked-text budget, but the 40 KiB prompt each stored answer
    // repeats plus both locked envelopes pass the Worker's 96 KiB cap.
    const context = prepare('cloudflare', locked(fill(24 * KIB)), locked(fill(23 * KIB)), [
      { id: 'Q1', type: 'freeform', prompt: 'p'.repeat(40 * KIB) },
    ]);

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'failed',
      message: expect.stringMatching(TOO_LONG),
    });
    expect(context.cryptoUtils.encryptMultipleAnswers).not.toHaveBeenCalled();
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
  });

  it('counts the saved rating envelopes the upload keeps', async () => {
    // The answer's lock is unchanged and the comment is newly locked; both saved
    // ratings keep their envelopes, which take the stored answer over the cap.
    const savedEnvelope = 'e'.repeat(3 * KIB);
    const answer = {
      value: '*',
      encrypted: true,
      encryptionAudience: 'self_admin',
      encryptedPortion: envelopeFixture({
        recipients: [
          { type: 'self-eip712-v1', wrap_iv: btoa('i'.repeat(12)), wrapped_cek: btoa('k'.repeat(48)) },
          { type: 'worker-response-field-v1', policy: { audience: 'self_admin' } },
        ],
        ciphertext: 'a'.repeat(2 * KIB - 150),
      }),
    };
    const context = prepare('cloudflare', answer, locked(fill(46 * KIB)), [
      { id: 'q1', type: 'freeform', prompt: 'p'.repeat(28 * KIB) },
    ]);
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'submitted',
    });

    const withSavedRatings = prepare('cloudflare', answer, locked(fill(46 * KIB)), [
      { id: 'q1', type: 'freeform', prompt: 'p'.repeat(28 * KIB) },
    ]);
    withSavedRatings.stateRef.current.userAnswers = {
      responses: [{ questionID: 'q1', importanceEncrypted: savedEnvelope, convictionEncrypted: savedEnvelope }],
    };
    await expect(createSurveyQuestionsSubmitRuntime(withSavedRatings).encryptAndUpload()).resolves.toEqual({
      status: 'failed',
      message: expect.stringMatching(TOO_LONG),
    });
  });

  it('counts saved rating envelopes kept under a blank locked comment', async () => {
    // The comment's lock still covers the ratings, so the upload keeps their
    // saved envelopes even though the comment itself is sent empty.
    const savedEnvelope = 'e'.repeat(3 * KIB);
    const answerText = fill(93 * KIB);
    const run = async (commentLocked: boolean) => {
      const context = prepare('cloudflare', answerText, {
        value: '',
        ...(commentLocked ? { encrypted: true, encryptionAudience: 'self_admin' } : {}),
      });
      const slice = context.stateRef.current.surveysResponseState[2];
      slice.importance = { q1: 4 };
      slice.conviction = { q1: 7 };
      context.stateRef.current.userAnswers = {
        responses: [
          {
            questionID: 'q1',
            importance: null,
            conviction: null,
            importanceEncrypted: savedEnvelope,
            convictionEncrypted: savedEnvelope,
          },
        ],
      };
      // The built answer sends a blank comment unlocked.
      context.prepareJsonAndHash.mockReturnValue({
        responses: [
          {
            questionID: 'q1',
            prompt: 'Tell us more',
            importance: 4,
            conviction: 7,
            answer: { value: answerText, encrypted: false, encryptedPortion: '' },
            additional: { value: '', encrypted: false, encryptionAudience: 'self_admin', encryptedPortion: '' },
          },
        ],
      });
      return createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    };

    await expect(run(true)).resolves.toEqual({ status: 'failed', message: expect.stringMatching(TOO_LONG) });
    // Unlocked, the known ratings go public and their envelopes are dropped.
    await expect(run(false)).resolves.toEqual({ status: 'submitted' });
  });

  it('sizes a gate lock by the SBTs its recipients list', async () => {
    const gateRecipient = (sbtCount: number) => ({
      chain: 'optimismSepolia',
      accessControlConditions: Array.from({ length: sbtCount }, (_, index) => ({
        contractAddress: `0x${String(index + 1).padStart(40, '0')}`,
      })),
    });
    const run = async (sbtCount: number) => {
      const gated = { value: fill(23 * KIB), encrypted: true, encryptionAudience: 'gate' };
      const context = prepare('cloudflare', gated, { ...gated }, [
        { id: 'q1', type: 'freeform', prompt: 'p'.repeat(12 * KIB) },
      ]);
      context.stateRef.current.surveysResponseState[2].importance = { q1: 4 };
      context.stateRef.current.surveysResponseState[2].conviction = { q1: 7 };
      context.buildFieldEncryptionWorkGroupsCore.mockReturnValue({
        groups: [
          {
            recipients: [gateRecipient(sbtCount)],
            qids: ['q1'],
            slice: { answers: { q1: gated }, additionalComments: { q1: gated } },
          },
        ],
        missingRecipients: [],
      });
      return createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    };

    await expect(run(8)).resolves.toEqual({ status: 'failed', message: expect.stringMatching(TOO_LONG) });
    await expect(run(1)).resolves.toEqual(expect.objectContaining({ status: 'submitted' }));
  });

  it('counts copies of the answer in the built upload, such as an interview record', async () => {
    const text = fill(33 * KIB);
    const run = async (withRecord: boolean) => {
      const context = prepare('cloudflare', text, '');
      context.prepareJsonAndHash.mockReturnValue({
        responses: [
          {
            questionID: 'q1',
            prompt: 'Tell us more',
            answer: { value: text, encrypted: false, encryptedPortion: '' },
            additional: { value: '', encrypted: false, encryptedPortion: '' },
            ...(withRecord
              ? {
                  interviewProvenance: {
                    finalSubmitted: { answer: text },
                    predictionComparison: { submitted: { answer: text } },
                  },
                }
              : {}),
          },
        ],
      });
      return createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
    };

    await expect(run(false)).resolves.toEqual({ status: 'submitted' });
    await expect(run(true)).resolves.toEqual({ status: 'failed', message: expect.stringMatching(TOO_LONG) });
  });

  it('refuses answers to a question whose prompt alone fills the stored answer', async () => {
    const context = prepare('cloudflare', 'Yes', '', [{ id: 'q1', type: 'freeform', prompt: 'p'.repeat(96 * KIB) }]);

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'failed',
      message: expect.stringMatching(
        /wasn't submitted\. Answers to this question can't be saved because its prompt is too long\. Ask the session admin to shorten it\.$/,
      ),
    });
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
  });

  it('counts a locked question by its masked prompt copy', async () => {
    const context = prepare('cloudflare', 'Yes', '', [
      { id: 'q1', type: 'freeform', prompt: 'p'.repeat(96 * KIB), encryption: { gates: [{ sbtAddress: '0xabc' }] } },
    ]);

    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toEqual({
      status: 'submitted',
    });
  });
});

describe('literal asterisk submission', () => {
  it.each(['answers', 'additionalComments'] as const)(
    'refuses a lone asterisk in %s before any upload',
    async (bucket) => {
      for (const encrypted of [false, true]) {
        const context = createContext();
        context.stateRef.current.surveysResponseState[2][bucket] = {
          q1: { value: '*', encrypted, encryptionAudience: 'self', encryptedPortion: '' },
        };
        const result = await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
        expect(result).toEqual(
          expect.objectContaining({
            status: 'failed',
            message: expect.stringContaining("A lone * can't be saved; add more text."),
          }),
        );
        expect(context.cryptoUtils.encryptMultipleAnswers).not.toHaveBeenCalled();
        expect(context.submitSurveyResponse).not.toHaveBeenCalled();
      }
    },
  );

  it('keeps asterisks inside ordinary public answer and comment text', async () => {
    const context = createContext();
    context.stateRef.current.surveysResponseState[2] = {
      answers: { q1: { value: 'a * b' } },
      additionalComments: { q1: { value: 'a * b' } },
    };
    expect(await createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).toEqual({ status: 'submitted' });
    expect(context.submitSurveyResponse.mock.calls[0][0]).toEqual({
      answers: { q1: { value: 'a * b' } },
      additionalComments: { q1: { value: 'a * b' } },
    });
  });
});

describe('gate policy changes use fresh ciphertext', () => {
  const wallet = new ethers.Wallet(`0x${'47'.repeat(32)}`);
  const provider = {
    request: async ({ method, params }: { method: string; params: string[] }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [wallet.address];
      if (method === 'eth_chainId') return '0xaa37dc';
      if (method === 'eth_signTypedData_v4') {
        const { domain, types, message } = JSON.parse(params[1]);
        delete types.EIP712Domain;
        return wallet._signTypedData(domain, types, message);
      }
      throw new Error(`Unexpected synthetic wallet call: ${method}`);
    },
  };
  const gate = (address: string, mode = 'any') => ({
    chain: 'optimismSepolia',
    accessControlConditions: buildSbtAccessControlConditions({
      sbtAddresses: [address, `0x${'03'.repeat(20)}`],
      chainId: 11155420,
      litChain: 'optimismSepolia',
      mode,
    }),
  });
  const gateA = gate(`0x${'01'.repeat(20)}`);
  const gateB = gate(`0x${'02'.repeat(20)}`);
  beforeAll(() => {
    Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
  });

  const fixture = async (bucket: 'answers' | 'additionalComments' = 'answers') => {
    const context = createContext();
    context.propsRef.current.account = wallet.address;
    context.propsRef.current.provider = provider;
    context.propsRef.current.surveyId = `0x${'12'.repeat(32)}`;
    context.propsRef.current.lit.saveKey = jest.fn(async () => ({ encryptedSymmetricKey: 'synthetic-key' }));
    context.stateRef.current.hasher = null;
    context.stateRef.current.questionPool = [{ id: 'q1', type: 'freeform' }];
    context.cryptoUtils = cryptoUtils;
    context.buildFieldEncryptionWorkGroupsCore = buildFieldEncryptionWorkGroups;
    context.resolveFieldEncryptionAudience = (field: { encryptionAudience?: string }) => field.encryptionAudience;
    context.getEffectiveRecipientsForField = jest.fn(() => [gateA]);
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    context.verifyEncryption.mockImplementation(
      async (qids: Set<string>, slice: Parameters<typeof verifyEncryptionIntegrity>[0]) => {
        const result = verifyEncryptionIntegrity(slice, qids, runtime.resolveFieldEncryptionPolicy);
        if (!result.passed) throw new Error(result.failures[0]);
      },
    );
    const opts = {
      provider,
      account: wallet.address,
      chainId: 11155420,
      surveyId: context.propsRef.current.surveyId,
      questionPool: context.stateRef.current.questionPool,
      lit: runtime.buildLitEncryptionOptionsForRecipients([gateA]),
    };
    const encrypted = await cryptoUtils.encryptMultipleAnswers(
      {
        [bucket]: {
          q1: {
            value: 'Synthetic private text',
            encrypted: true,
            encryptionAudience: 'gate',
            encryptionGateId: 'gate-a',
          },
        },
      },
      opts,
    );
    context.stateRef.current.surveysResponseState[2] = encrypted;
    context.stateRef.current.editBaseline = JSON.parse(JSON.stringify(encrypted));
    return { context, runtime, opts, encrypted, bucket };
  };

  it.each(['answers', 'additionalComments'] as const)(
    '%s waits for decryption, then encrypts for gate B',
    async (bucket) => {
      const f = await fixture(bucket);
      const old = f.encrypted[bucket]!.q1!.encryptedPortion;
      f.context.getEffectiveRecipientsForField.mockReturnValue([gateB]);
      f.context.stateRef.current.surveysResponseState[2][bucket].q1.encryptionGateId = 'gate-b';
      expect(await f.runtime.encryptAndUpload()).toEqual(
        expect.objectContaining({ status: 'failed', message: expect.stringMatching(/Decrypt/) }),
      );
      expect(f.context.submitSurveyResponse).not.toHaveBeenCalled();
      const plain = await cryptoUtils.decryptMultipleAnswers(f.encrypted, f.opts.questionPool, f.opts);
      const readable = { ...f.encrypted, [bucket]: { q1: { ...f.encrypted[bucket]!.q1, ...plain[bucket]!.q1 } } };
      expect(readable[bucket].q1.value).toBe('Synthetic private text');
      f.context.stateRef.current.surveysResponseState[2] = readable;
      f.context.stateRef.current.editBaseline = JSON.parse(JSON.stringify(readable));
      expect(await f.runtime.encryptAndUpload()).toEqual({ status: 'submitted' });
      const saved = f.context.submitSurveyResponse.mock.calls[0][0][bucket].q1;
      expect(saved.encryptedPortion).not.toBe(old);
      expect(
        JSON.parse(saved.encryptedPortion).recipients.find((r: { type: string }) => r.type === 'lit-sbt-v1').lit,
      ).toEqual(expect.objectContaining(gateB));
    },
  );

  it('refuses reuse when conditions change behind the same gate ID', async () => {
    const f = await fixture();
    f.context.getEffectiveRecipientsForField.mockReturnValue([gate(`0x${'01'.repeat(20)}`, 'all')]);
    expect(await f.runtime.encryptAndUpload()).toEqual(expect.objectContaining({ status: 'failed' }));
    expect(f.context.submitSurveyResponse).not.toHaveBeenCalled();
  });

  it('reuses an unchanged gate envelope and fails closed for an unresolved policy', async () => {
    const f = await fixture();
    expect(await f.runtime.encryptAndUpload()).toEqual({ status: 'submitted' });
    expect(f.context.submitSurveyResponse.mock.calls[0][0].answers.q1.encryptedPortion).toBe(
      f.encrypted.answers!.q1!.encryptedPortion,
    );
    f.context.getEffectiveRecipientsForField.mockReturnValue([]);
    expect(await f.runtime.encryptAndUpload()).toEqual(expect.objectContaining({ status: 'failed' }));
    expect(f.context.submitSurveyResponse).toHaveBeenCalledTimes(1);
  });

  it('re-encrypts unchanged known ratings for the new gate and blocks unknown ratings', async () => {
    const f = await fixture();
    const old = await cryptoUtils.encryptEnvelopeValue(7, {
      ...f.opts,
      qId: 'importance:q1',
      kind: 'rating',
      encryptionAudience: 'gate',
    });
    const encrypt = jest.fn((value: unknown, opts: Record<string, unknown>) =>
      cryptoUtils.encryptEnvelopeValue(value, opts),
    );
    const deps = {
      isQuestionLockedForResponse: () => false,
      resolveFieldEncryptionAudience: () => 'gate',
      getEffectiveRecipientsForQid: () => [gateB],
      getEffectiveRecipientsForField: () => [gateB],
      getDefaultResponseEncryptionAudienceForQid: () => 'gate',
      buildLitEncryptionOptionsForRecipients: f.runtime.buildLitEncryptionOptionsForRecipients,
      encryptEnvelopeValue: encrypt,
      getImportanceFromResponse: () => null,
      getConvictionFromResponse: () => null,
    };
    const row = { questionID: 'q1', importance: 7, importanceEncrypted: old };
    const input = {
      sliceForSubmit: f.encrypted,
      userAnswersSource: null,
      questionResponses: [row],
      changedMapForSubmit: {},
      encryptionBaseOpts: { ...f.opts, kind: 'rating', hasher: null },
    };
    await processRatingEnvelopesForSubmit(input, deps);
    expect(encrypt).toHaveBeenCalledTimes(1);
    expect(row.importanceEncrypted).not.toBe(old);
    expect(
      JSON.parse(row.importanceEncrypted).recipients.find((r: { type: string }) => r.type === 'lit-sbt-v1').lit,
    ).toEqual(expect.objectContaining(gateB));
    await expect(
      processRatingEnvelopesForSubmit(
        { ...input, questionResponses: [{ questionID: 'q1', importance: null, importanceEncrypted: old }] },
        deps,
      ),
    ).rejects.toThrow(/Decrypt the ratings/);
  });
  it.each(['answers', 'additionalComments'] as const)(
    'encrypts and decrypts longer asterisk text in %s with a fresh envelope',
    async (bucket) => {
      const f = await fixture(bucket);
      const old = f.encrypted[bucket]!.q1!.encryptedPortion;
      const readable = await cryptoUtils.decryptMultipleAnswers(f.encrypted, f.opts.questionPool, f.opts);
      expect(readable[bucket]!.q1!.value).toBe('Synthetic private text');
      f.context.stateRef.current.surveysResponseState[2][bucket].q1 = {
        ...f.encrypted[bucket]!.q1,
        value: 'a * b',
        encryptedPortion: '',
      };
      expect(await f.runtime.encryptAndUpload()).toEqual({ status: 'submitted' });
      const saved = f.context.submitSurveyResponse.mock.calls[0][0];
      expect(saved[bucket].q1.encryptedPortion).not.toBe(old);
      const decrypted = await cryptoUtils.decryptMultipleAnswers(saved, f.opts.questionPool, f.opts);
      expect(decrypted[bucket]!.q1!.value).toBe('a * b');
    },
  );
});

it('an unselected draft is neither validated nor encrypted nor cleared', async () => {
  const context = createContext();
  const slice = context.stateRef.current.surveysResponseState[2];
  slice.answers.q2 = { value: '*', encrypted: true, encryptionAudience: 'self' };
  context.getChangedQidsAndFields.mockReturnValue({
    changedQids: new Set(['q1', 'q2']),
    changedMap: { q1: { answer: 1 }, q2: { answer: 1 } },
  });
  const before = { ...slice.answers.q2 };
  const runtime = createSurveyQuestionsSubmitRuntime(context);
  expect(await runtime.encryptAndUpload(new Set(['q1', 'unchanged-question']))).toEqual({ status: 'submitted' });
  expect(context.verifyEncryption).toHaveBeenCalledWith(new Set(['q1']), expect.anything());
  expect(context.submitSurveyResponse).toHaveBeenCalledWith(expect.anything(), new Set(['q1']), expect.anything());
  expect(context.cryptoUtils.encryptMultipleAnswers).not.toHaveBeenCalled();
  expect(context.clearDraftFor.mock.calls).toEqual([['q1']]);
  expect(slice.answers.q2).toEqual(before);
});

describe('answers loaded without their research material', () => {
  // Another device, a cleared cache, or a sign-in that would have to ask: the person's saved answers were read
  // signed out, so their saved research choices are unknown.
  const withheld = { consentWithheld: true, consentSavedAt: 1 };
  const setUp = () => {
    jest.mocked(loadSessionInterviewSavedAnswers).mockReset();
    const context = createContext();
    context.stateRef.current.editBaseline = { interviewProvenance: { q1: withheld, q2: withheld } };
    const seen: unknown[] = [];
    // As prepareJsonAndHash does for an upload: refuse an answer built from unknown choices.
    context.prepareJsonAndHash.mockImplementation((...args: unknown[]) => {
      const provenance = context.stateRef.current.editBaseline.interviewProvenance;
      if (args[4] === true && Object.values(provenance).some(isWithheldConsent))
        throw new Error('Your research choices need a sign-in to load: submit again and approve it.');
      seen.push(provenance);
      return { answers: { q1: 'Yes' } };
    });
    // The upload builds its payload as surveyQuestionsRuntimeMethods does.
    const upload = context.submitSurveyResponse.getMockImplementation();
    context.submitSurveyResponse.mockImplementation(async (slice: unknown, qids: Set<string>, ...rest: unknown[]) => {
      context.prepareJsonAndHash(2, undefined, slice, qids, true);
      return upload(slice, qids, ...rest);
    });
    return { context, seen };
  };

  it('reads them again signed in once, and every answer is sent with its material', async () => {
    const { context, seen } = setUp();
    jest.mocked(loadSessionInterviewSavedAnswers).mockResolvedValueOnce(
      ['q1', 'q2'].map((questionID) => ({
        questionID,
        answer: { value: 'Yes' },
        interviewProvenance: { predictionComparison: { version: 2 }, source: { platform: 'claude' } },
        _consentOwnRead: true,
      })),
    );
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    await expect(runtime.encryptAndUpload()).resolves.toEqual({ status: 'submitted' });
    expect(loadSessionInterviewSavedAnswers).toHaveBeenCalledTimes(1);
    expect(jest.mocked(loadSessionInterviewSavedAnswers).mock.calls[0][0]).toMatchObject({
      questionIds: ['q1', 'q2'],
      account: '0xabc',
    });
    expect(context.submitSurveyResponse).toHaveBeenCalled();
    for (const provenance of seen as Record<string, any>[]) {
      expect(provenance.q1).toMatchObject({ predictionComparison: { version: 2 } });
      expect(provenance.q2).toMatchObject({ predictionComparison: { version: 2 } });
    }
    expect(context.setState).toHaveBeenCalledWith({ editBaseline: context.stateRef.current.editBaseline });
  });

  it('refuses when the sign-in is declined, and keeps the typed answer', async () => {
    const { context } = setUp();
    jest.mocked(loadSessionInterviewSavedAnswers).mockRejectedValueOnce(new Error('User rejected the request.'));
    const typed = JSON.parse(JSON.stringify(context.stateRef.current.surveysResponseState[2]));
    const runtime = createSurveyQuestionsSubmitRuntime(context);
    await expect(runtime.encryptAndUpload()).resolves.toMatchObject({ status: 'failed' });
    expect(context.stateRef.current.surveysResponseState[2]).toEqual(typed);
    expect(context.runSurveyQuestionsSubmitFailureController).toHaveBeenCalled();
    expect(context.runSurveyQuestionsSubmitFailureController.mock.calls[0][0].error.message).toMatch(/need a sign-in/);
  });
});

describe('sharing on an ordinary edit', () => {
  it.each([{ consentStorageRefId: 'z' }, { consentStorageRefId: '' }, { consentReadAuthority: 'own' }])(
    'rechecks carried sharing even with stale metadata %j',
    async (meta) => {
      const context = sharingContext();
      const held = context.stateRef.current.editBaseline.interviewProvenance;
      held.q1 = { ...held.q1, ...meta };
      const upload = context.submitSurveyResponse.getMockImplementation();
      context.submitSurveyResponse.mockImplementationOnce((...args: unknown[]) => {
        expect(context.stateRef.current.editBaseline.interviewProvenance.q1).not.toHaveProperty('predictionComparison');
        return upload(...args);
      });
      jest
        .mocked(loadSessionInterviewSavedAnswers)
        .mockResolvedValueOnce([
          { questionID: 'Q1', _consentOwnRead: true, _responseTimestamp: 20, _responseStorageRefId: 'a' },
        ]);
      await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toMatchObject({
        status: 'submitted',
      });
      expect(loadSessionInterviewSavedAnswers).toHaveBeenCalledWith(expect.objectContaining({ questionIds: ['q1'] }));
      expect(context.stateRef.current.editBaseline.interviewProvenance.q1).not.toHaveProperty('predictionComparison');
      expect(context.stateRef.current.editBaseline.interviewProvenance.q2).toHaveProperty('predictionComparison');
    },
  );

  it('ends an unresponsive read and leaves Submit available for retry', async () => {
    const context = sharingContext();
    context.runSurveyQuestionsSubmitFailureController = runSurveyQuestionsSubmitFailureController;
    jest.useFakeTimers();
    try {
      const read = jest.mocked(loadSessionInterviewSavedAnswers).mockImplementationOnce(() => new Promise(() => {}));
      const outcome = createSurveyQuestionsSubmitRuntime(context).encryptAndUpload();
      await jest.advanceTimersByTimeAsync(OWN_ANSWER_READ_LIMIT_MS + 1);
      expect(read.mock.calls[0][0].signal.aborted).toBe(true);
      await expect(outcome).resolves.toMatchObject({ status: 'failed' });
      expect(context.inst._submitGuard).toBeFalsy();
      expect(context.submitSurveyResponse).not.toHaveBeenCalled();
      expect(context.clearDraftFor).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a later explicit opt-in on a verified answer', async () => {
    const context = sharingContext();
    jest.mocked(loadSessionInterviewSavedAnswers).mockResolvedValueOnce([
      {
        questionID: 'q1',
        _consentOwnRead: true,
        _responseTimestamp: 21,
        interviewProvenance: { predictionComparison: { version: 2 }, source: { platform: 'openai' } },
      },
    ]);
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toMatchObject({
      status: 'submitted',
    });
    expect(context.stateRef.current.editBaseline.interviewProvenance.q1).toMatchObject({
      predictionComparison: { version: 2 },
      source: { platform: 'openai' },
    });
  });

  it('does not apply an old reply to a different account', async () => {
    const context = sharingContext();
    jest.mocked(loadSessionInterviewSavedAnswers).mockImplementationOnce(async () => {
      context.propsRef.current.account = '0xdef';
      return [{ questionID: 'q1', _consentOwnRead: true, _responseTimestamp: 21 }];
    });
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toMatchObject({
      status: 'stale',
    });
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
    expect(context.setState).not.toHaveBeenCalledWith(expect.objectContaining({ editBaseline: expect.anything() }));
  });

  it('keeps the edit unsent when the previous sharing choice cannot be verified', async () => {
    const context = sharingContext();
    jest.mocked(loadSessionInterviewSavedAnswers).mockRejectedValueOnce(new Error('Unavailable'));
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toMatchObject({
      status: 'failed',
    });
    expect(context.submitSurveyResponse).not.toHaveBeenCalled();
    expect(context.clearDraftFor).not.toHaveBeenCalled();
  });

  it('does not reread a sharing choice the participant just made', async () => {
    const context = sharingContext();
    context.stateRef.current.surveysResponseState[2].interviewProvenance = {
      q1: { includePredictionComparison: false },
    };
    await expect(createSurveyQuestionsSubmitRuntime(context).encryptAndUpload()).resolves.toMatchObject({
      status: 'submitted',
    });
    expect(loadSessionInterviewSavedAnswers).not.toHaveBeenCalled();
  });
});
