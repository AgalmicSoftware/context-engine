import { waitFor } from '@testing-library/react';
import {
  LOGIN_FILE_DUE_EVENT,
  LOGIN_FILE_DUE_TEXT,
  type LoginFileDueRequest,
} from '../../utilities/session/loginFileDue';
import { readOwnAnswersBeforeUpload } from './surveySavedAnswerGate';
import { createSurveyQuestionsJsonRuntime } from './surveyQuestionsJsonRuntime';
import { runSurveyQuestionsSubmitController } from './surveyQuestionsSubmitController';
import { captureSessionRecruitmentSource } from './sessionRecruitmentSource';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';

jest.mock('./surveySavedAnswerGate', () => ({
  ...jest.requireActual<object>('./surveySavedAnswerGate'),
  readOwnAnswersBeforeUpload: jest.fn(() => new Promise(() => {})),
}));

describe('surveyQuestionsJsonRuntime', () => {
  it("clears the last Submit's count while a Submit first reads the person's saved answers", () => {
    const setState = jest.fn();
    const runtime = createSurveyQuestionsJsonRuntime({
      buildSurveyQuestionsPrimarySubmitPlan: () => ({ action: 'submit' }),
      encryptAndUpload: jest.fn(),
      resolveSurveyQuestionsSubmitPendingStats: () => ({ total: 1, encrypted: 0 }),
      runSurveyQuestionsSubmitController,
      inst: { _isMounted: true, _getEffectiveDraftSlug: () => 'alpha' },
      propsRef: {
        current: {
          account: '0xUser',
          loginComplete: true,
          isResponsesCacheReady: false,
          isStandalone: true,
          sessionConfig: {
            slug: 'alpha',
            sessionId: `0x${'1'.repeat(32)}`,
            corsWorkerUrl: 'https://worker.example',
            sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          },
        },
      },
      setState,
      stateRef: { current: { modifiedCount: 1, questionPool: [], submitCountText: '40 of 40' } },
    });
    runtime.handlePrimarySubmitClick();
    expect(setState).toHaveBeenCalledWith(expect.objectContaining({ isSubmitting: true, submitCountText: '' }));
  });

  it.each([
    'given',
    'given without invite',
    'navigated during retry',
    'declined',
    'still due',
    'different account',
    'edited',
    'different survey',
    'unmounted',
  ])('checks a renewed login file once before continuing the original Submit (%s)', async (outcome) => {
    const inst = {
      _isMounted: true,
      _submitGuard: false,
      _answerEditRevision: 0,
      _getEffectiveDraftSlug: () => 'alpha',
    };
    const propsRef = {
      current: {
        surveyId: 'survey',
        account: '0xUser',
        loginComplete: true,
        isResponsesCacheReady: false,
        isStandalone: true,
        sessionConfig: {
          slug: 'alpha',
          sessionId: `0x${'1'.repeat(32)}`,
          corsWorkerUrl: 'https://worker.example',
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
      },
    };
    const read = jest.mocked(readOwnAnswersBeforeUpload);
    read.mockReset();
    read.mockResolvedValueOnce({ status: 'failed', message: LOGIN_FILE_DUE_TEXT });
    read.mockImplementationOnce(async () => {
      if (outcome === 'navigated during retry') propsRef.current = { ...propsRef.current, surveyId: 'other' };
      return outcome === 'still due' ? { status: 'failed', message: LOGIN_FILE_DUE_TEXT } : { status: 'ready' };
    });
    let guarded = false;
    const prompt = jest.fn((event: Event) => {
      const request = (event as CustomEvent<LoginFileDueRequest>).detail;
      request.take();
      guarded = inst._submitGuard;
      if (outcome === 'different account') propsRef.current = { ...propsRef.current, account: 'someone-else' };
      if (outcome === 'different survey') propsRef.current = { ...propsRef.current, surveyId: 'different' };
      if (outcome === 'edited') inst._answerEditRevision++;
      if (outcome === 'unmounted') inst._isMounted = false;
      request.answer(outcome !== 'declined');
    });
    window.addEventListener(LOGIN_FILE_DUE_EVENT, prompt);
    const encryptAndUpload = jest.fn();
    const setState = jest.fn();
    const runtime = createSurveyQuestionsJsonRuntime({
      buildSurveyQuestionsPrimarySubmitPlan: () => ({ action: 'submit' }),
      encryptAndUpload,
      resolveSurveyQuestionsSubmitPendingStats: () => ({ total: 1, encrypted: 0 }),
      runSurveyQuestionsSubmitController,
      inst,
      propsRef,
      setState,
      stateRef: { current: { modifiedCount: 1, questionPool: [] } },
    });
    try {
      const invitation = outcome === 'given without invite' ? undefined : 'group-invite';
      runtime.handlePrimarySubmitClick(invitation);
      await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
      if (outcome.startsWith('given')) {
        await waitFor(() => expect(encryptAndUpload).toHaveBeenCalledWith(null, true, invitation));
        expect(encryptAndUpload).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(() => expect(inst._submitGuard).toBe(false));
        expect(encryptAndUpload).not.toHaveBeenCalled();
        if (outcome === 'declined' || outcome === 'still due')
          expect(setState).toHaveBeenLastCalledWith(expect.objectContaining({ submissionError: LOGIN_FILE_DUE_TEXT }));
        if (outcome === 'edited')
          expect(setState).toHaveBeenLastCalledWith(
            expect.objectContaining({ submissionError: 'Your answers changed. Press Submit again.' }),
          );
      }
      expect(guarded).toBe(true);
      expect(read).toHaveBeenCalledTimes(
        outcome.startsWith('given') || outcome === 'still due' || outcome === 'navigated during retry' ? 2 : 1,
      );
    } finally {
      window.removeEventListener(LOGIN_FILE_DUE_EVENT, prompt);
    }
  });

  it('delegates comment toggles through the runtime strategy when present', () => {
    const toggleComments = jest.fn();
    const engine = {};
    const runtime = createSurveyQuestionsJsonRuntime({
      engine,
      getRuntimeStrategy: () => ({ toggleComments }),
      setState: jest.fn(),
    });

    runtime.toggleComments('q1', true);

    expect(toggleComments).toHaveBeenCalledWith(engine, 'q1', true);
  });

  it('falls back to the comments state builder when no strategy handles toggles', () => {
    const buildCommentsToggleState = jest.fn((prev, questionId, defaultOpen) => ({
      ...prev,
      showComments: {
        ...(prev.showComments || {}),
        [questionId]: defaultOpen,
      },
    }));
    const setState = jest.fn((updater) => updater({ showComments: {} }));
    const runtime = createSurveyQuestionsJsonRuntime({
      buildCommentsToggleState,
      engine: {},
      getRuntimeStrategy: () => ({}),
      setState,
    });

    runtime.toggleComments('q2', false);

    expect(buildCommentsToggleState).toHaveBeenCalledWith({ showComments: {} }, 'q2', false);
  });

  it('passes the captured session recruitment source into response JSON payloads', () => {
    sessionStorage.clear();
    captureSessionRecruitmentSource('alpha', '?src=partner-outreach');
    const buildResponsePayload = jest.fn((_payload: unknown) => ({ responses: [] }));
    const runtime = createSurveyQuestionsJsonRuntime({
      buildResponsePayload,
      propsRef: { current: { sessionSlug: 'alpha', account: '0xUser' } },
      stateRef: {
        current: {
          questionPool: [{ id: 'q1', prompt: 'Question?' }],
          pileQuestions: [],
          surveysResponseState: [{ answers: { q1: { value: 'Yes' } }, additionalComments: {} }],
        },
      },
      resolveEffectiveSlug: () => 'alpha',
      resolveFieldEncryptionAudience: () => null,
      getQuestionEncryptionGates: () => [],
      resolveFieldEncryptionGateId: () => null,
      normalizeFieldAudienceMode: () => 'default',
      resolveResponseJsonContext: () => ({ sessionConfig: {} }),
      resolveSlugForIds: () => 'alpha',
      readSurveysCacheRef: () => ({}),
      surveyResponseStoragePort: {
        sanitizeQuestionPromptForResponsePayload: (q: { prompt?: string }) => q.prompt || '',
      },
      getConvictionFromSlice: () => null,
      getImportanceFromSlice: () => null,
      inst: { _surveyJsonMetaCache: {} },
    });

    runtime.prepareJsonAndHash(0);

    expect(buildResponsePayload).toHaveBeenCalledWith(
      expect.objectContaining({ recruitmentSource: 'partner-outreach' }),
    );
    // Only an upload refuses answers whose saved research choices didn't load; a preview never does.
    expect(buildResponsePayload).toHaveBeenLastCalledWith(expect.objectContaining({ refuseWithheldConsent: false }));
    runtime.prepareJsonAndHash(0, undefined, null, null, true);
    expect(buildResponsePayload).toHaveBeenLastCalledWith(expect.objectContaining({ refuseWithheldConsent: true }));
  });

  it('says when copying JSON is refused, and shows no copied tick', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: jest.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    const notify = { success: jest.fn(), error: jest.fn() };
    const setState = jest.fn();
    const runtime = createSurveyQuestionsJsonRuntime({ notify, setState, buildCopiedQuestionsJsonState: jest.fn() });

    runtime.copyJsonToClipboard({ questions: [] }, 'questions');

    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith("Copying isn't allowed here, so the JSON wasn't copied."),
    );
    expect(notify.success).not.toHaveBeenCalled();
    expect(setState).not.toHaveBeenCalled();
  });
});
