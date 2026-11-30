import { mockWithArgs } from './mockFunction.testUtils';
import { createSurveyQuestionsQuestionDisplayRuntime } from './surveyQuestionsQuestionDisplayRuntime';
import type { SurveyQuestionsLegacyRecord } from './surveyQuestionsTypes';

const createContext = (overrides: SurveyQuestionsLegacyRecord = {}) => ({
  E2E_TESTIDS: { DECRYPT_ANSWER: 'ce-decrypt-answer', DECRYPT_ADDITIONAL: 'ce-decrypt-additional' },
  ENABLE_IMPORTANCE_SLIDER_TOGGLE: true,
  FullQuestionFooterIcons: () => null,
  GatedPromptNotice: () => null,
  QuestionCardLinks: () => null,
  QuestionDecryptControl: () => null,
  SurveyAudioFieldInput: () => null,
  SurveyQuestionsFullQuestionCardShell: () => null,
  SurveyQuestionsFullQuestionResponseInput: () => null,
  SurveyQuestionsFullQuestionSliderSection: () => null,
  buildAnswerLockDisplayState: jest.fn((input) => input),
  buildEmptyResponseFieldState: jest.fn((questionId, fieldKey = 'answer') => ({
    encrypted: false,
    fieldKey,
    questionId,
    value: '',
  })),
  buildFieldDecryptStateHelper: jest.fn((field, input) => ({
    ...input,
    encrypted: !!field?.encrypted,
  })),
  buildGatedPromptNoticeState: jest.fn((input) => input),
  buildQuestionFieldDecryptControlDisplayStateHelper: jest.fn((input) => input),
  buildQuestionFieldDisplayStateHelper: jest.fn((input) => input),
  buildQuestionPromptDecryptDisplayState: jest.fn((input) => input),
  buildQuestionRenderDisplayStateHelper: jest.fn((input) => input),
  buildQuestionResponseDisplayStateHelper: jest.fn((input) => input),
  buildQuestionRoutePath: jest.fn(() => '/question/q1'),
  buildSliderModeStatePatch: jest.fn((prev, questionId, mode) => ({
    ...prev,
    sliderModeByQuestion: {
      ...(prev.sliderModeByQuestion || {}),
      [questionId]: mode,
    },
  })),
  buildSliderPersistOptions: jest.fn(() => ({ persistDraft: true })),
  engine: {},
  getAudioInputWorkerProps: jest.fn(() => ({})),
  getQuestionConvictionSliderValue: jest.fn(() => 7),
  getQuestionImportanceSliderValue: jest.fn(() => 5),
  getQuestionSliderMode: mockWithArgs<[unknown?]>()(() => 'importance'),
  handleAdditional: jest.fn(),
  handleAnswer: jest.fn(),
  handleBookmarkToggle: jest.fn(),
  handleConviction: jest.fn(),
  handleDecryptQuestionAnswer: jest.fn(),
  handleImportance: jest.fn(),
  handleReloadMaskedPrompt: jest.fn(),
  hasConvictionOrImportanceValueForQuestion: jest.fn(() => true),
  hasMeaningfulFieldValue: jest.fn((field) => !!field?.value),
  inst: {
    _a: null,
    _audioInputWorkerPropsMemo: null,
    _getEffectiveDraftSlug: jest.fn(() => 'edge'),
    _q: new Map(),
  },
  isMaskedPromptText: jest.fn(() => false),
  isQuestionFieldBusy: jest.fn(() => false),
  isQuestionPromptMaskedHelper: jest.fn(() => false),
  parseEncryptedEnvelopeHelper: jest.fn((field) => field),
  persistDraftSafely: jest.fn(),
  propsRef: {
    current: {
      account: '0xabc',
      isStandalone: false,
      loginComplete: true,
      singleQuestionMode: false,
      surveyIndex: 0,
    },
  },
  renderAnswerLockControl: jest.fn(() => null),
  renderPromptWithManualDecrypt: jest.fn(() => null),
  renderQuestionTagDropdown: jest.fn(() => null),
  renderQuestionTagDropdownRow: jest.fn(() => null),
  renderSurveyQuestionsFullQuestionGatedPromptCard: jest.fn(() => null),
  resolveEffectiveSlug: jest.fn(() => 'edge'),
  resolveExplicitSessionContext: jest.fn(() => ({ sessionConfig: null })),
  resolveGatedPromptGateNames: jest.fn(() => []),
  setState: jest.fn((updater) => updater({ sliderModeByQuestion: {} })),
  stateRef: {
    current: {
      autoDecryptEnabled: false,
      isDecrypting: false,
      isSubmitting: false,
      sliderModeByQuestion: {
        q1: 'importance',
      },
      surveysResponseState: [],
    },
  },
  styles: {},
  surveyResponseStoragePort: {
    buildQuestionArweaveHref: jest.fn(() => ''),
  },
  t: jest.fn((key) => key),
  toggleAdditionalCommentsEncryption: jest.fn(),
  toggleAnswerEncryption: jest.fn(),
  ...overrides,
});

describe('surveyQuestionsQuestionDisplayRuntime', () => {
  it('delegates slider mode reads and writes through shared slider helpers', () => {
    const context = createContext();
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(context);

    expect(runtime.getSliderMode('q1')).toBe('importance');
    expect(context.getQuestionSliderMode).toHaveBeenCalledWith(
      expect.objectContaining({
        explicitMode: 'importance',
        questionId: 'q1',
        surveyIndex: 0,
      }),
    );

    runtime.setSliderMode('q1', 'conviction');
    expect(context.buildSliderModeStatePatch).toHaveBeenCalledWith({ sliderModeByQuestion: {} }, 'q1', 'conviction');
  });

  it('assembles question response and decrypt display state', () => {
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(createContext());
    const responseSlice = {
      additionalComments: {
        q1: {
          encrypted: true,
          value: 'notes',
        },
      },
      answers: {
        q1: {
          encrypted: false,
          value: 'answer',
        },
      },
    };

    expect(
      runtime.getQuestionRenderDisplayState({
        questionId: 'q1',
        responseSlice,
      }),
    ).toEqual(
      expect.objectContaining({
        fieldDisplayState: expect.objectContaining({
          hasAdditionalContent: true,
        }),
        responseDisplayState: expect.objectContaining({
          convictionValue: 7,
          importanceValue: 5,
          sliderMode: 'importance',
        }),
      }),
    );
  });

  it('gives full-question decrypt controls the stable hooks of single responses', () => {
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(createContext());

    for (const [fieldKey, testId] of [
      ['answer', 'ce-decrypt-answer'],
      ['additional', 'ce-decrypt-additional'],
    ]) {
      const control = runtime.renderQuestionFieldDecryptControl({
        questionId: '0xABC',
        fieldKey,
        actionLabel: 'Decrypt',
      });
      expect(control.props).toEqual(expect.objectContaining({ testId, questionId: '0xabc' }));
    }
  });

  it('flags an answer the session Worker would refuse as too long', () => {
    const resolveEffectiveResponseGateConfig = jest.fn((_slug: string, _props: unknown): Record<string, unknown> => ({
      storageProfile: { backend: 'cloudflare' },
    }));
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(createContext({ resolveEffectiveResponseGateConfig }));
    // A locked answer of 49,162 bytes as a JSON string: 10 over the locked-text budget.
    const responseSlice = { answers: { q1: { value: 'x'.repeat(49_160), encrypted: true } }, additionalComments: {} };

    expect(runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice }).answerTooLongMessage).toBe(
      'This answer is too long to save. Shorten it by about 10 characters.',
    );
    expect(resolveEffectiveResponseGateConfig).toHaveBeenCalledWith('edge', expect.any(Object));

    // Unlocked, the same text fits the stored answer.
    const unlockedSlice = { answers: { q1: { value: 'x'.repeat(49_160) } }, additionalComments: {} };
    expect(
      runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice: unlockedSlice }).answerTooLongMessage,
    ).toBe('');

    resolveEffectiveResponseGateConfig.mockReturnValue({ storageProfile: { backend: 'arweave' } });
    expect(runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice }).answerTooLongMessage).toBe('');

    const shortSlice = { answers: { q1: { value: 'short' } }, additionalComments: {} };
    expect(
      runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice: shortSlice }).answerTooLongMessage,
    ).toBe('');
  });

  it('flags a question whose prompt leaves no room for an answer, given the question or only its id', () => {
    const resolveEffectiveResponseGateConfig = jest.fn((_slug: string, _props: unknown): Record<string, unknown> => ({
      storageProfile: { backend: 'cloudflare' },
    }));
    const context = createContext({ resolveEffectiveResponseGateConfig });
    const question = { id: 'Q1', type: 'freeform', prompt: 'p'.repeat(96 * 1024) };
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(context);
    const responseSlice = { answers: { q1: { value: '' } }, additionalComments: {} };
    const promptTooLong =
      "Answers to this question can't be saved because its prompt is too long. Ask the session admin to shorten it.";

    expect(
      runtime.getQuestionRenderDisplayState({ question, questionId: 'q1', responseSlice }).answerTooLongMessage,
    ).toBe(promptTooLong);
    // The pile view passes only the id; the question comes from the editable pool.
    expect(runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice }).answerTooLongMessage).toBe('');
    const state = context.stateRef.current as Record<string, unknown>;
    state.allQuestionsForFilter = [question];
    expect(runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice }).answerTooLongMessage).toBe(
      promptTooLong,
    );
    state.questionPool = [{ ...question, encryption: { gates: [{ sbtAddress: '0xabc' }] } }];
    expect(runtime.getQuestionRenderDisplayState({ questionId: 'q1', responseSlice }).answerTooLongMessage).toBe('');
  });

  it('reuses per-question input handlers while preserving answer semantics', () => {
    const handleAnswer = jest.fn();
    const toggleAnswerEncryption = jest.fn();
    const context = createContext({ handleAnswer, toggleAnswerEncryption });
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(context);
    const question = { id: 'q1', type: 'freeform' };

    const first = runtime.renderFullQuestionResponseInput({
      question,
      qIndex: 0,
      surveyIndex: 2,
      answer: { value: '' },
    });
    const second = runtime.renderFullQuestionResponseInput({
      question,
      qIndex: 0,
      surveyIndex: 2,
      answer: { value: '' },
    });
    const otherQuestion = runtime.renderFullQuestionResponseInput({
      question: { id: 'q2', type: 'freeform' },
      qIndex: 1,
      surveyIndex: 2,
      answer: { value: '' },
    });

    expect(first.props.onAnswerChange).toBe(second.props.onAnswerChange);
    expect(first.props.onToggleAnswerEncryption).toBe(second.props.onToggleAnswerEncryption);
    expect(first.props.onAnswerChange).not.toBe(otherQuestion.props.onAnswerChange);

    first.props.onAnswerChange('answer text');
    first.props.onToggleAnswerEncryption(true);

    expect(handleAnswer).toHaveBeenCalledWith(2, 'q1', 'answer text');
    expect(toggleAnswerEncryption).toHaveBeenCalledWith(2, 'q1', true);
  });

  it('gives quadratic inputs the saved answer as their undo target', () => {
    const stateRef = {
      current: {
        ...createContext().stateRef.current,
        editBaseline: { answers: { q1: { value: [1, 2] } } },
      },
    };
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(createContext({ stateRef }));
    const render = (question: SurveyQuestionsLegacyRecord) =>
      runtime.renderFullQuestionResponseInput({ question, qIndex: 0, surveyIndex: 0, answer: { value: [3, -2] } });

    expect(render({ id: 'q1', type: 'quadratic' }).props.answerResetValue).toEqual([1, 2]);
    expect(render({ id: 'q2', type: 'quadratic' }).props.answerResetValue).toBe('');
    expect(render({ id: 'q1', type: 'freeform' }).props.answerResetValue).toBeUndefined();
  });

  it('computes audio input worker props once per question display render', () => {
    const firstWorkerProps = {
      context: { account: '0xabc', chainId: 11155420 },
      sessionConfig: { slug: 'edge' },
      sessionSlug: 'edge',
    };
    const secondWorkerProps = {
      context: { account: '0xdef', chainId: 11155420 },
      sessionConfig: { slug: 'next' },
      sessionSlug: 'next',
    };
    const getAudioInputWorkerProps = jest
      .fn()
      .mockReturnValueOnce(firstWorkerProps)
      .mockReturnValueOnce(secondWorkerProps);
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(createContext({ getAudioInputWorkerProps }));

    runtime.beginQuestionDisplayRender();
    const answerInput = runtime.renderFullQuestionResponseInput({
      question: { id: 'q1', type: 'freeform' },
      qIndex: 0,
      surveyIndex: 0,
      answer: { value: '' },
    });
    const additionalInput = runtime.renderFullQuestionAdditionalInput({
      qIndex: 0,
      surveyIndex: 0,
      questionId: 'q1',
      additional: { value: '' },
    });

    expect(getAudioInputWorkerProps).toHaveBeenCalledTimes(1);
    expect(answerInput.props.audioInputWorkerProps).toBe(firstWorkerProps);
    expect(additionalInput.props.sessionSlug).toBe('edge');
    expect(additionalInput.props.context).toBe(firstWorkerProps.context);

    runtime.beginQuestionDisplayRender();
    const nextInput = runtime.renderFullQuestionResponseInput({
      question: { id: 'q1', type: 'freeform' },
      qIndex: 0,
      surveyIndex: 0,
      answer: { value: '' },
    });

    expect(getAudioInputWorkerProps).toHaveBeenCalledTimes(2);
    expect(nextInput.props.audioInputWorkerProps).toBe(secondWorkerProps);
  });

  it('preserves equivalent audio worker props so unchanged response inputs remain memoized', () => {
    const sessionConfig = { slug: 'edge' };
    const createWorkerProps = (account = '0xabc') => ({
      context: { account, chainId: 11155420, providerLike: 'https://rpc.example' },
      sessionConfig,
      sessionSlug: 'edge',
    });
    const getAudioInputWorkerProps = jest
      .fn()
      .mockImplementationOnce(() => createWorkerProps())
      .mockImplementationOnce(() => createWorkerProps())
      .mockImplementationOnce(() => createWorkerProps('0xdef'));
    const runtime = createSurveyQuestionsQuestionDisplayRuntime(createContext({ getAudioInputWorkerProps }));
    const renderInput = () =>
      runtime.renderFullQuestionResponseInput({
        question: { id: 'q1', type: 'binary' },
        qIndex: 0,
        surveyIndex: 0,
        answer: { value: '' },
      });

    runtime.beginQuestionDisplayRender();
    const firstInput = renderInput();
    runtime.beginQuestionDisplayRender();
    const equivalentInput = renderInput();

    expect(getAudioInputWorkerProps).toHaveBeenCalledTimes(2);
    expect(equivalentInput.props.audioInputWorkerProps).toBe(firstInput.props.audioInputWorkerProps);

    runtime.beginQuestionDisplayRender();
    const changedAccountInput = renderInput();

    expect(changedAccountInput.props.audioInputWorkerProps).not.toBe(firstInput.props.audioInputWorkerProps);
    expect(changedAccountInput.props.audioInputWorkerProps.context.account).toBe('0xdef');
  });
});
