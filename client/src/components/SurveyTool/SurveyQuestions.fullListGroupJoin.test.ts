import { act, waitFor } from '@testing-library/react';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import * as group from '../../domains/worker/workerGroupAutoJoinContext';
import * as saved from './surveySavedAnswerGate';
import { renderSurveyQuestions } from './surveyQuestionsTestHarness';
import { presentFixture } from './surveyQuestions.testUtils';
import type { SurveyQuestionsRuntimeEngine } from './surveyQuestionsTypes';
import { resolveSurveySelectorHeaderSubmitFailure } from './surveySelectorHelpers';

afterEach(() => {
  jest.restoreAllMocks();
});

const editList = async () => {
  const onPendingStatsChange = jest.fn();
  let engine: SurveyQuestionsRuntimeEngine | undefined;
  renderSurveyQuestions({
    account: '0x' + '3'.repeat(40),
    isStandalone: true,
    loginComplete: true,
    questionPool: [{ id: 'q1', type: 'freeform', prompt: 'Which day?' }],
    sessionSlug: 'alpha',
    sessionConfig: {
      slug: 'alpha',
      sessionId: '0x' + '1'.repeat(32),
      corsWorkerUrl: 'https://worker.example',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    },
    onPendingStatsChange,
    runtimeStrategy: { render: (e) => ((engine = e), null) },
  });
  const list = presentFixture<SurveyQuestionsRuntimeEngine>(engine);
  await act(async () => list.handleAnswer(0, 'q1', 'Saturday'));
  await waitFor(() => expect(list.getPendingEditStats().total).toBe(1));
  return { list, onPendingStatsChange };
};

it('hands the full list’s Submit its group invitation, so a failed join sends nothing', async () => {
  const { list } = await editList();
  jest.spyOn(saved, 'readOwnAnswersBeforeUpload').mockResolvedValue({ status: 'ready' });
  const join = jest.spyOn(group, 'groupJoinForSubmit').mockReturnValue(Promise.resolve(false));
  await act(async () => list.handlePrimarySubmitClick('group-invite'));
  await waitFor(() => expect(join).toHaveBeenCalled());
  expect(join).toHaveBeenCalledWith(expect.objectContaining({ sessionSlug: 'alpha' }), 'group-invite');
  await waitFor(() => expect(list.state.isSubmitting).toBe(false));
  expect(list.getPendingEditStats().total).toBe(1);
});

it('reports an immediate saved-answer failure to the header when Submit resumes after login', async () => {
  const { list, onPendingStatsChange } = await editList();
  jest.spyOn(saved, 'readOwnAnswersBeforeUpload').mockResolvedValue({ status: 'failed', message: 'Please retry.' });
  // The login round trip has cleared the original header press. React can batch both read updates.
  await act(async () => list.handlePrimarySubmitClick());
  await waitFor(() => expect(list.state.submissionError).toBe('Please retry.'));
  const [[prev], [next]] = onPendingStatsChange.mock.calls.slice(-2);
  expect(resolveSurveySelectorHeaderSubmitFailure({ prev, next })).toBe('Please retry.');
});
