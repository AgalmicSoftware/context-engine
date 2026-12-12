import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import SurveyQuestionsFullQuestionResponseInput from './SurveyQuestionsFullQuestionResponseInput';
import {
  buildSurveyQuestionsFullQuestionResponseInputActionDescriptor,
  buildSurveyQuestionsFullQuestionResponseInputDescriptor,
  shouldDispatchSurveyQuestionsFullQuestionResponseInputAction,
} from './surveyQuestionsFullQuestionResponseInputState';

const mockSurveyAudioFieldInputProps: any[] = [];

jest.mock('./SurveyAudioFieldInput', () => {
  const React = require('react');

  return {
    __esModule: true,
    default: (props: any) => {
      mockSurveyAudioFieldInputProps.push(props);
      return (
        <div
          data-testid="mock-survey-audio-field-input"
          data-ce-question-id={props.dataCeQuestionId || ''}
          data-disabled={String(!!props.disabled)}
          data-encrypted={String(!!props.encrypted)}
          data-force-glow={String(!!props.forceGlow)}
          data-input-testid={props.dataTestId || ''}
          data-session-slug={props.sessionSlug || ''}
          data-value={String(props.value)}
          data-worker-url={props.workerUrl || ''}
        >
          <button type="button" onClick={() => props.updateFunction('next answer')}>
            update answer
          </button>
          <button type="button" onClick={() => props.toggleEncryption(true)}>
            toggle encryption
          </button>
        </div>
      );
    },
  };
});

describe('SurveyQuestionsFullQuestionResponseInput', () => {
  it('keeps list rating drags local and commits the final value on release', () => {
    const onCommit = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{ id: 'q-rating', type: 'rating' }}
        answer={{ value: 4 }}
        onDeferredRatingCommit={onCommit}
      />,
    );
    const slider = screen.getByRole('slider');
    fireEvent.mouseDown(slider);
    fireEvent.change(slider, { target: { value: '6' } });
    fireEvent.change(slider, { target: { value: '8' } });
    expect(slider).toHaveValue('8');
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.mouseUp(slider);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(8);
  });

  beforeEach(() => {
    mockSurveyAudioFieldInputProps.length = 0;
  });

  it('builds pure response input descriptors for supported question types', () => {
    expect(
      buildSurveyQuestionsFullQuestionResponseInputDescriptor({
        question: { id: 'q1', type: 'multichoice', options: ['A', 'B'] },
        answer: { value: ['A'] },
        isSubmitting: true,
      }),
    ).toEqual({
      kind: 'multichoice',
      questionId: 'q1',
      options: ['A', 'B'],
      selectedValues: ['A'],
      isSingleSelect: false,
      maxSelections: null,
      disabled: true,
    });

    expect(
      buildSurveyQuestionsFullQuestionResponseInputDescriptor({
        question: { id: 'q2', type: 'rating' },
        answer: { value: '7' },
        singleQuestionMode: true,
      }),
    ).toEqual({
      kind: 'rating',
      questionId: 'q2',
      ratingValue: 7,
      ratingScale: { min: 0, max: 10, minLabel: '0', maxLabel: '10', step: 1 },
      answered: true,
      disabled: false,
    });

    expect(
      buildSurveyQuestionsFullQuestionResponseInputDescriptor({
        question: { id: ' Q3 ', type: 'freeform' },
        answer: { value: { ignored: true }, encrypted: true },
        glowAnswer: true,
      }),
    ).toEqual({
      kind: 'audio',
      questionId: ' Q3 ',
      value: '',
      encrypted: true,
      dataTestId: E2E_TESTIDS.SURVEY_ANSWER_INPUT,
      dataCeQuestionId: 'q3',
      disabled: false,
      forceGlow: true,
      placeholder: 'response (optional)',
    });
  });

  it('honors per-question rating scale metadata in full-question descriptors and sliders', () => {
    const descriptor = buildSurveyQuestionsFullQuestionResponseInputDescriptor({
      question: {
        id: 'q-rating',
        type: 'rating',
        scale: { min: 1, max: 10, minLabel: 'Almost none of it', maxLabel: 'All of it' },
      },
      answer: { value: 0 },
    });

    expect(descriptor).toEqual({
      kind: 'rating',
      questionId: 'q-rating',
      ratingValue: 1,
      ratingScale: { min: 1, max: 10, minLabel: 'Almost none of it', maxLabel: 'All of it', step: 1 },
      answered: true,
      disabled: false,
    });

    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q-rating',
          type: 'rating',
          scale: { min: 1, max: 10, minLabel: 'Almost none of it', maxLabel: 'All of it' },
        }}
        answer={{ value: 0 }}
        onDeferredRatingCommit={jest.fn()}
      />,
    );

    const slider = screen.getByRole('slider');
    expect(slider).toHaveAttribute('min', '1');
    expect(slider).toHaveAttribute('max', '10');
    expect(slider).toHaveValue('1');
    expect(screen.getByLabelText('Current rating')).toHaveTextContent(/^1$/);
    expect(screen.queryByText('Almost none of it')).not.toBeInTheDocument();
    expect(screen.queryByText('All of it')).not.toBeInTheDocument();
    expect(screen.queryByText('10')).not.toBeInTheDocument();
  });

  it('describes response input actions with question identity and dispatch readiness', () => {
    const inputDescriptor = buildSurveyQuestionsFullQuestionResponseInputDescriptor({
      question: { id: 'q-rating', type: 'rating' },
      answer: { value: '5' },
    });
    const ratingCommit = buildSurveyQuestionsFullQuestionResponseInputActionDescriptor({
      inputDescriptor,
      kind: 'rating-commit',
      nextValue: '9',
    });
    expect(ratingCommit).toEqual({
      kind: 'rating-commit',
      questionId: 'q-rating',
      responseKey: 'answer',
      disabled: false,
      nextValue: 9,
      persistDraft: false,
      flushAfterUpdate: true,
    });

    const encryptionToggle = buildSurveyQuestionsFullQuestionResponseInputActionDescriptor({
      inputDescriptor,
      kind: 'answer-encryption-toggle',
      nextEncryptedState: true,
    });
    expect(encryptionToggle).toEqual({
      kind: 'answer-encryption-toggle',
      questionId: 'q-rating',
      responseKey: 'answer',
      disabled: false,
      nextEncryptedState: true,
    });

    const disabledDescriptor = buildSurveyQuestionsFullQuestionResponseInputDescriptor({
      question: { id: 'q-disabled', type: 'binary' },
      answer: { value: 'Agree' },
      isSubmitting: true,
    });
    const disabledAction = buildSurveyQuestionsFullQuestionResponseInputActionDescriptor({
      inputDescriptor: disabledDescriptor,
      kind: 'answer-change',
      nextValue: 'Disagree',
    });
    expect(shouldDispatchSurveyQuestionsFullQuestionResponseInputAction(disabledAction)).toBe(false);
  });

  it('renders multichoice input and forwards selected values', () => {
    const onAnswerChange = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q1',
          type: 'multichoice',
          options: ['Alpha', 'Beta'],
        }}
        qIndex={0}
        answer={{ value: ['Alpha'] }}
        onAnswerChange={onAnswerChange}
      />,
    );

    fireEvent.click(screen.getByLabelText('Beta'));

    expect(onAnswerChange).toHaveBeenCalledWith(['Alpha', 'Beta']);
  });

  it.each([{ maxSelections: 1 }, { oneSelectionOnly: true }, { singleChoice: true, maxSelections: 2 }])(
    'replaces a single selection for %j',
    (rules) => {
      const onAnswerChange = jest.fn();
      render(
        <SurveyQuestionsFullQuestionResponseInput
          question={{ id: 'choice', type: 'multichoice', options: ['A', 'B'], ...rules }}
          answer={{ value: ['A'] }}
          onAnswerChange={onAnswerChange}
        />,
      );
      expect(screen.getByRole('group', { name: 'Pick one' })).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('B'));
      expect(onAnswerChange).toHaveBeenLastCalledWith(['B']);
    },
  );

  it('allows deselection at a numeric limit and accepts a replacement', () => {
    const onAnswerChange = jest.fn();
    const question = { id: 'choice', type: 'multichoice', options: ['A', 'B', 'C'], maxSelections: '2' };
    const input = (value: string[]) => (
      <SurveyQuestionsFullQuestionResponseInput
        question={question}
        answer={{ value }}
        onAnswerChange={onAnswerChange}
      />
    );
    const { rerender } = render(input(['A', 'B']));
    expect(screen.getByRole('group', { name: 'up to 2' })).toBeInTheDocument();
    expect(screen.getByLabelText('C')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('C'));
    expect(onAnswerChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('A'));
    expect(onAnswerChange).toHaveBeenLastCalledWith(['B']);
    rerender(input(['B']));
    fireEvent.click(screen.getByLabelText('C'));
    expect(onAnswerChange).toHaveBeenLastCalledWith(['B', 'C']);
  });

  it('renders binary input and forwards the selected option', () => {
    const onAnswerChange = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q1',
          type: 'binary',
        }}
        qIndex={0}
        answer={{ value: 'Unsure' }}
        onAnswerChange={onAnswerChange}
      />,
    );

    fireEvent.click(screen.getByLabelText('Agree'));

    expect(onAnswerChange).toHaveBeenCalledWith('Agree');
  });

  it('buffers full-question rating drag ticks locally and commits the final value once', () => {
    const onDeferredRatingCommit = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q1',
          type: 'rating',
        }}
        qIndex={0}
        answer={{ value: '5' }}
        onDeferredRatingCommit={onDeferredRatingCommit}
      />,
    );

    const slider = screen.getByRole('slider');
    expect(screen.getByText('5')).toBeInTheDocument();

    fireEvent.mouseDown(slider);
    fireEvent.change(slider, { target: { value: '6' } });
    fireEvent.change(slider, { target: { value: '7' } });
    fireEvent.change(slider, { target: { value: '8' } });

    expect(screen.getByText('8')).toBeInTheDocument();
    expect(onDeferredRatingCommit).not.toHaveBeenCalled();

    fireEvent.mouseUp(slider, { currentTarget: { value: '8' } });

    expect(onDeferredRatingCommit).toHaveBeenCalledTimes(1);
    expect(onDeferredRatingCommit).toHaveBeenCalledWith(8);
  });

  it('routes single-question rating changes through deferred commits', () => {
    const onDeferredRatingCommit = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q1',
          type: 'rating',
        }}
        qIndex={0}
        answer={{ value: 4 }}
        singleQuestionMode
        onDeferredRatingCommit={onDeferredRatingCommit}
      />,
    );

    const slider = screen.getByRole('slider');

    fireEvent.mouseDown(slider);
    fireEvent.change(slider, { target: { value: '7' } });
    fireEvent.mouseUp(slider, { currentTarget: { value: '7' } });

    expect(onDeferredRatingCommit).toHaveBeenCalledWith(7);
  });

  it('renders default answer input props and preserves handler wiring', () => {
    const onAnswerChange = jest.fn();
    const onToggleAnswerEncryption = jest.fn();
    const { rerender } = render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: ' Q Freeform ',
          type: 'freeform',
        }}
        qIndex={2}
        answer={{ value: { unexpected: true }, encrypted: true }}
        glowAnswer
        onAnswerChange={onAnswerChange}
        onToggleAnswerEncryption={onToggleAnswerEncryption}
      />,
    );

    const input = screen.getByTestId('mock-survey-audio-field-input');
    expect(input).toHaveAttribute('data-ce-question-id', 'q freeform');
    expect(input).toHaveAttribute('data-disabled', 'false');
    expect(input).toHaveAttribute('data-encrypted', 'true');
    expect(input).toHaveAttribute('data-force-glow', 'true');
    expect(input).toHaveAttribute('data-input-testid', E2E_TESTIDS.SURVEY_ANSWER_INPUT);
    expect(input).toHaveAttribute('data-value', '');

    fireEvent.click(screen.getByRole('button', { name: 'update answer' }));
    fireEvent.click(screen.getByRole('button', { name: 'toggle encryption' }));

    expect(onAnswerChange).toHaveBeenCalledWith('next answer');
    expect(onToggleAnswerEncryption).toHaveBeenCalledWith(true);

    rerender(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: ' Q Freeform ',
          type: 'freeform',
        }}
        qIndex={2}
        answer={{ value: 'ready', encrypted: false }}
        isSubmitting
        onAnswerChange={onAnswerChange}
        onToggleAnswerEncryption={onToggleAnswerEncryption}
      />,
    );

    expect(screen.getByTestId('mock-survey-audio-field-input')).toHaveAttribute('data-disabled', 'true');
  });

  it('preserves audio worker identity through default answer input rendering', () => {
    const sessionConfig = { worker: 'config' };
    const context = { chainId: 84532 };
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q-audio',
          type: 'freeform',
        }}
        qIndex={1}
        answer={{ value: 'ready', encrypted: false }}
        audioInputWorkerProps={{
          sessionSlug: 'edge',
          sessionConfig,
          context,
          workerUrl: 'https://worker.example/audio',
        }}
      />,
    );

    const input = screen.getByTestId('mock-survey-audio-field-input');
    expect(input).toHaveAttribute('data-session-slug', 'edge');
    expect(input).toHaveAttribute('data-worker-url', 'https://worker.example/audio');

    const props = mockSurveyAudioFieldInputProps[mockSurveyAudioFieldInputProps.length - 1];
    expect(props.sessionConfig).toBe(sessionConfig);
    expect(props.context).toBe(context);
  });

  it('skips non-edited answer inputs when stable parent props are reused', () => {
    const audioInputWorkerProps = { sessionSlug: 'edge' };
    const onAnswerChange = jest.fn();
    const onToggleAnswerEncryption = jest.fn();
    const firstQuestion = { id: 'q-one', type: 'freeform' };
    const secondQuestion = { id: 'q-two', type: 'freeform' };
    const firstAnswer = { value: 'first', encrypted: false };
    const secondAnswer = { value: 'second', encrypted: false };
    const secondAnswerUpdated = { value: 'second edited', encrypted: false };
    const renderInputs = (nextSecondAnswer = secondAnswer) => (
      <>
        <SurveyQuestionsFullQuestionResponseInput
          question={firstQuestion}
          answer={firstAnswer}
          audioInputWorkerProps={audioInputWorkerProps}
          onAnswerChange={onAnswerChange}
          onToggleAnswerEncryption={onToggleAnswerEncryption}
        />
        <SurveyQuestionsFullQuestionResponseInput
          question={secondQuestion}
          answer={nextSecondAnswer}
          audioInputWorkerProps={audioInputWorkerProps}
          onAnswerChange={onAnswerChange}
          onToggleAnswerEncryption={onToggleAnswerEncryption}
        />
      </>
    );
    const { rerender } = render(renderInputs());

    expect(mockSurveyAudioFieldInputProps.map((props) => props.dataCeQuestionId)).toEqual(['q-one', 'q-two']);

    rerender(renderInputs(secondAnswerUpdated));

    expect(mockSurveyAudioFieldInputProps.map((props) => props.dataCeQuestionId)).toEqual(['q-one', 'q-two', 'q-two']);
  });

  it('keeps submitting default answer actions inert even if a child emits', () => {
    const onAnswerChange = jest.fn();
    const onToggleAnswerEncryption = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={{
          id: 'q-audio',
          type: 'freeform',
        }}
        qIndex={1}
        answer={{ value: 'ready', encrypted: false }}
        isSubmitting
        onAnswerChange={onAnswerChange}
        onToggleAnswerEncryption={onToggleAnswerEncryption}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'update answer' }));
    fireEvent.click(screen.getByRole('button', { name: 'toggle encryption' }));

    expect(onAnswerChange).not.toHaveBeenCalled();
    expect(onToggleAnswerEncryption).not.toHaveBeenCalled();
  });
});

it('renders signed quadratic votes in the full response view and forwards valid allocations', () => {
  const onAnswerChange = jest.fn();
  render(
    <SurveyQuestionsFullQuestionResponseInput
      question={{ id: 'quadratic-q', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 25 }}
      answer={{ value: [3, -4] }}
      onAnswerChange={onAnswerChange}
    />,
  );
  expect(screen.getByTestId('ce-quadratic-budget')).toHaveTextContent('0 credits left');
  fireEvent.change(screen.getByLabelText('Parks'), { target: { value: '-2' } });
  expect(onAnswerChange).toHaveBeenCalledWith([-2, -4]);
});

describe('full-view quadratic Reset', () => {
  const question = { id: 'quadratic-q', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 25 };
  const renderReset = (value: unknown, answerResetValue: unknown) => {
    const onAnswerChange = jest.fn();
    render(
      <SurveyQuestionsFullQuestionResponseInput
        question={question}
        answer={{ value }}
        answerResetValue={answerResetValue}
        onAnswerChange={onAnswerChange}
      />,
    );
    const reset = screen.getByRole('button', { name: 'Reset' });
    return { onAnswerChange, reset };
  };

  it('keeps Reset disabled for an untouched saved allocation', () => {
    const { onAnswerChange, reset } = renderReset([3, -4], [3, -4]);
    expect(reset).toHaveAttribute('title', 'Undo answer changes');
    expect(reset).toBeDisabled();
    fireEvent.click(reset);
    expect(onAnswerChange).not.toHaveBeenCalled();
  });

  it('undoes an edited allocation to the saved answer instead of zeroing it', () => {
    const { onAnswerChange, reset } = renderReset([1, 2], [3, -4]);
    fireEvent.click(reset);
    expect(onAnswerChange.mock.calls).toEqual([[[3, -4]]]);
  });

  it('restores a saved all-zero allocation', () => {
    const { onAnswerChange, reset } = renderReset([1, 2], [0, 0]);
    expect(reset).toHaveAttribute('title', 'Undo answer changes');
    fireEvent.click(reset);
    expect(onAnswerChange.mock.calls).toEqual([[[0, 0]]]);
  });

  it('undoes an unsaved allocation back to unanswered, as the pile does', () => {
    const { onAnswerChange, reset } = renderReset([1, 2], '');
    fireEvent.click(reset);
    expect(onAnswerChange.mock.calls).toEqual([['']]);
  });
});

it('defers only pointer drags on the standalone question route', () => {
  const onAnswerChange = jest.fn();
  render(
    <SurveyQuestionsFullQuestionResponseInput
      question={{ id: 'quadratic-q', type: 'quadratic', options: ['Parks', 'Transit'], voiceCredits: 25 }}
      answer={{ value: [3, -4] }}
      singleQuestionMode
      onAnswerChange={onAnswerChange}
    />,
  );
  const slider = screen.getByLabelText('Parks');
  fireEvent.pointerDown(slider);
  fireEvent.change(slider, { target: { value: '-2' } });
  expect(onAnswerChange).not.toHaveBeenCalled();
  expect(screen.getByTestId('ce-quadratic-budget')).toHaveTextContent('5 credits left');
  fireEvent.pointerUp(window);
  expect(onAnswerChange).toHaveBeenCalledWith([-2, -4]);
});
