import { act, renderHook, waitFor } from '@testing-library/react';

import { settingsSectionSupport, useSessionSettingsWorker, type SessionSettingsWorker } from './sessionSettingsWorker';

// Every read answers from the Worker it is asked; the release read can be held back to land late.
const mockRelease = jest.fn();
const answer =
  (value: unknown) =>
  (...args: unknown[]) =>
    Promise.resolve(typeof value === 'function' ? value(...args) : value);
jest.mock('../../../domains/worker/workerRelease', () => ({
  readWorkerReleaseLabel: (...args: unknown[]) => mockRelease(...args),
  readWorkerTakesGroupAccess: answer(true),
  readWorkerKeepsDraftText: answer(true),
  readWorkerTakesFeedback: answer(true),
  readWorkerKeepsContextCards: answer(false),
  readWorkerShowsPublicNames: answer(true),
  readWorkerReadsSessionLinks: answer(false),
  readWorkerHasAgentSignIn: answer(true),
  readWorkerTakesManualInput: answer(false),
  readWorkerHasGoogleSignInSwitch: answer(true),
  readWorkerCountsAiLimit: answer(true),
  readWorkerRunsWorkersAi: answer(false),
  readWorkerKeepsOpenRouterZdr: answer(true),
  readWorkerHasAnalysisCard: answer(true),
  readWorkerTakesDataNote: answer(true),
  readWorkerTakesVoiceContext: answer(null),
  readWorkerTakesQuestionOrder: answer(true),
  readWorkerTakesResearchSwitch: answer(true),
  readWorkerTakesGptLive11: answer(false),
  readWorkerSessionAgentOptions: answer({ recordChats: true, anyoneCanAsk: false, answeredOnly: true }),
}));

const TOWN_HALL = 'https://town-hall.example.test';
const BOOK_CLUB = 'https://book-club.example.test';

describe('useSessionSettingsWorker', () => {
  beforeEach(() => {
    mockRelease.mockReset();
  });

  it('starts unknown, then holds what the Worker takes', async () => {
    mockRelease.mockResolvedValue('0.9.62');
    const { result } = renderHook(() => useSessionSettingsWorker(TOWN_HALL, 'town-hall'));
    expect(result.current.release).toBe('');
    expect(result.current.keepsDraftText).toBeNull();
    await waitFor(() => expect(result.current.release).toBe('0.9.62'));
    expect(result.current).toMatchObject({
      takesGroupAccess: true,
      keepsDraftText: true,
      takesFeedback: true,
      keepsCards: false,
      hasAgentSwitch: true,
      takesVoiceContext: null,
      takesQuestionOrder: true,
      takesResearchSwitch: true,
      keepsOpenRouterZdr: true,
      agentOptions: { recordChats: true, anyoneCanAsk: false, answeredOnly: true },
    });
    expect(mockRelease).toHaveBeenCalledWith(TOWN_HALL, 'town-hall', undefined);
  });

  it('drops an answer that lands after the page moved to another Worker', async () => {
    let landLate: (release: string) => void = () => undefined;
    mockRelease.mockImplementation((origin: string) =>
      origin === TOWN_HALL ? new Promise((resolve) => (landLate = resolve)) : Promise.resolve('0.9.60'),
    );
    const { result, rerender } = renderHook(({ origin, slug }) => useSessionSettingsWorker(origin, slug), {
      initialProps: { origin: TOWN_HALL, slug: 'town-hall' },
    });
    rerender({ origin: BOOK_CLUB, slug: 'book-club' });
    await waitFor(() => expect(result.current.release).toBe('0.9.60'));
    await act(async () => landLate('0.9.62'));
    expect(result.current.release).toBe('0.9.60');
  });
});

const WORKER: SessionSettingsWorker = {
  release: '0.9.62',
  takesGroupAccess: true,
  keepsDraftText: false,
  takesFeedback: true,
  hasAgentSwitch: true,
  takesManualInput: true,
  hasGoogleSwitch: true,
  keepsCards: true,
  showsPublicNames: true,
  readsLinks: false,
  countsAiLimit: true,
  runsWorkersAi: true,
  keepsOpenRouterZdr: true,
  hasAnalysisCard: true,
  takesDataNote: false,
  takesVoiceContext: false,
  takesQuestionOrder: null,
  takesResearchSwitch: null,
  takesGptLive11: true,
  agentOptions: { recordChats: false, anyoneCanAsk: false, answeredOnly: false },
};

describe('settingsSectionSupport', () => {
  it('offers a Worker-hosted session what its Worker takes', () => {
    const support = settingsSectionSupport({ saved: {}, worker: WORKER, onChain: false, workerOrigin: TOWN_HALL });
    expect(support.participation).toEqual({
      workerHosted: true,
      draftTextSupported: false,
      dataNoteSupported: false,
      voiceContextSupported: false,
      questionOrderSupported: null,
      researchSupported: null,
      gptLive11Supported: true,
    });
    // The test site has no Google sign-in configured.
    expect(support.access).toEqual({ googleSignInSupported: false });
    expect(support.ai).toEqual({ dailyLimit: true, workersAi: true, openRouter: true });
    expect(support.agents).toEqual({ agentSwitch: true, manualInput: true });
    expect(support).toMatchObject({ namesPublic: true, analysisCard: true, policy: { registryChainId: null } });
  });

  it('gives an on-chain session none of the Worker’s own fields, and the registry’s interview settings', () => {
    const support = settingsSectionSupport({ saved: {}, worker: WORKER, onChain: true, workerOrigin: '' });
    expect(support.participation).toMatchObject({
      workerHosted: false,
      dataNoteSupported: true,
      voiceContextSupported: true,
      questionOrderSupported: true,
      researchSupported: true,
      gptLive11Supported: null,
    });
    expect(support.access).toEqual({ googleSignInSupported: false });
    expect(support.ai).toEqual({ dailyLimit: false, workersAi: false, openRouter: true });
    expect(support.agents).toEqual({ agentSwitch: false, manualInput: false });
    expect(support).toMatchObject({ namesPublic: false, analysisCard: false, sessionAgent: false });
  });

  it('asks the Worker of an on-chain session that has one, which must take the interview settings', () => {
    const support = settingsSectionSupport({ saved: {}, worker: WORKER, onChain: true, workerOrigin: TOWN_HALL });
    expect(support.participation).toMatchObject({ voiceContextSupported: false, questionOrderSupported: null });
  });
});
