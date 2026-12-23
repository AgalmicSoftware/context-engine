import React, { useState } from 'react';
import fs from 'fs';
import path from 'path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SessionInterviewDraftCard from './SessionInterviewDraftCard';
import QuadraticAllocationInput from './QuadraticAllocationInput';
import MultichoiceQuestionInput from './MultichoiceQuestionInput';
import draftCardStyles from './SessionInterviewDraftCard.module.scss';
import { startingInterviewComment } from './sessionInterviewComments';
import type { InterviewDraftResponse } from './sessionInterview';

const readDraftCardScss = () => fs.readFileSync(path.join(__dirname, 'SessionInterviewDraftCard.module.scss'), 'utf8');

describe('SessionInterviewDraftCard sliders', () => {
  it.each([
    [undefined, undefined, false],
    [0, 0, false],
    [0, 4, true],
    [5, 0, true],
  ])('shows intensity activity only for nonzero values (%s, %s)', (conviction, importance, active) => {
    const draft = { questionId: 'q-intensity', answer: 'Agree', conviction, importance };
    render(
      <SessionInterviewDraftCard
        draft={draft}
        edited={draft}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={jest.fn()}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Conviction / importance' });
    if (active) expect(toggle).toHaveClass('iconButtonActive');
    else expect(toggle).not.toHaveClass('iconButtonActive');
  });

  it('exposes both modes and preserves their independent values when editing', () => {
    const draft = { questionId: 'q1', answer: 'Agree', conviction: 4, importance: 6 };
    const onEdit = jest.fn();
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => {
            onEdit(patch);
            setEdited((current) => ({ ...current, ...patch }));
          }}
        />
      );
    }
    render(<Review />);
    fireEvent.click(screen.getByRole('button', { name: 'Conviction / importance' }));
    expect(screen.getByRole('button', { name: /Conviction/ })).toHaveTextContent('4');
    fireEvent.click(screen.getByRole('button', { name: /Importance/ }));
    expect(screen.getByRole('slider')).toHaveValue('6');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '7' } });
    expect(onEdit).toHaveBeenLastCalledWith({ importance: 7, userEditedFields: ['importance'] });
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Conviction/ }));
    expect(screen.getByRole('slider')).toHaveValue('4');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '8' } });
    expect(onEdit).toHaveBeenLastCalledWith({ conviction: 8, userEditedFields: ['importance', 'conviction'] });
    fireEvent.click(screen.getByRole('button', { name: /Importance/ }));
    expect(screen.getByRole('slider')).toHaveValue('7');
  });
});

describe('SessionInterviewDraftCard slider X', () => {
  const Review = ({ draft, onEdit }: { draft: InterviewDraftResponse; onEdit: jest.Mock }) => {
    const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
    return (
      <SessionInterviewDraftCard
        draft={draft}
        edited={edited}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={(patch) => {
          onEdit(patch);
          setEdited((current) => ({ ...current, ...patch }));
        }}
      />
    );
  };

  it('closes the slider and drops the ratings the AI proposed, as an edit', () => {
    const onEdit = jest.fn();
    render(<Review draft={{ questionId: 'q1', answer: 'Agree', conviction: 4, importance: 6 }} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Conviction / importance' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo conviction and importance' }));

    expect(onEdit).toHaveBeenLastCalledWith({
      conviction: undefined,
      importance: undefined,
      userEditedFields: ['conviction', 'importance'],
    });
    expect(JSON.parse(JSON.stringify(onEdit.mock.lastCall?.[0]))).toEqual({
      userEditedFields: ['conviction', 'importance'],
    });
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.getByRole('button', { name: 'Conviction / importance' })).not.toHaveClass('iconButtonActive');
  });

  it('returns ratings the person set on a blank draft to an untouched card', () => {
    const onEdit = jest.fn();
    render(<Review draft={{ questionId: 'q1', answer: 'Agree' }} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Conviction / importance' }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '7' } });
    expect(screen.getByRole('button', { name: /^Conviction/ })).toHaveTextContent('7');
    fireEvent.click(screen.getByRole('button', { name: 'Undo conviction and importance' }));

    expect(onEdit).toHaveBeenLastCalledWith({ conviction: undefined, importance: undefined, userEditedFields: [] });
    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conviction / importance' })).not.toHaveClass('iconButtonActive');
  });
});

describe('SessionInterviewDraftCard readable draft editors', () => {
  it.each([true, false])('preserves numeric quadratic drafts through review controls (injected: %s)', (injected) => {
    const draft = { questionId: 'q-budget', answer: [3, -4], confidence: 0.6 };
    const question = {
      id: 'q-budget',
      type: 'quadratic',
      prompt: 'Allocate support',
      options: ['Parks', 'Transit'],
      voiceCredits: 25,
    };
    const onEdit = jest.fn();
    const renderAnswerInput = jest.fn((questionId, value, onChange) => (
      <QuadraticAllocationInput
        questionId={questionId}
        options={question.options}
        voiceCredits={question.voiceCredits}
        value={value}
        onChange={onChange}
      />
    ));
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          question={question}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          renderAnswerInput={injected ? renderAnswerInput : undefined}
          onEdit={(patch) => {
            onEdit(patch);
            setEdited((current) => ({ ...current, ...patch }));
          }}
        />
      );
    }
    render(<Review />);
    expect(screen.getByRole('slider', { name: 'Parks' })).toHaveValue('3');
    expect(screen.getByRole('slider', { name: 'Transit' })).toHaveValue('-4');
    expect(screen.queryByRole('button', { name: /Draft answer for/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('slider', { name: 'Transit' }), { target: { value: '-2' } });
    expect(onEdit).toHaveBeenLastCalledWith({ answer: [3, -2], userEditedFields: ['answer'] });
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();
    if (injected) {
      expect(renderAnswerInput.mock.calls.at(-1)).toEqual([
        'q-budget',
        [3, -2],
        expect.any(Function),
        question,
        [3, -4],
      ]);
    }
  });

  it('undoes quadratic edits to the AI allocation and clears only that edited marker', () => {
    const draft = { questionId: 'q-budget', answer: [3, -4], additionalComments: 'AI note', confidence: 0.6 };
    const question = {
      id: 'q-budget',
      type: 'quadratic',
      prompt: 'Allocate support',
      options: ['Parks', 'Transit'],
      voiceCredits: 25,
    };
    const onEdit = jest.fn();
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          question={question}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => {
            onEdit(patch);
            setEdited((current) => ({ ...current, ...patch }));
          }}
        />
      );
    }
    render(<Review />);
    const reset = screen.getByRole('button', { name: 'Reset' });
    expect(reset).toHaveAttribute('title', 'Undo answer changes');
    expect(reset).toBeDisabled();

    fireEvent.change(screen.getByRole('slider', { name: 'Transit' }), { target: { value: '-2' } });
    fireEvent.click(screen.getByRole('button', { name: /Additional comments for Allocate support/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /Additional comments for Allocate support/i }), {
      target: { value: 'Human note' },
    });
    expect(onEdit).toHaveBeenLastCalledWith({
      additionalComments: 'Human note',
      userEditedFields: ['answer', 'additionalComments'],
    });

    fireEvent.click(reset);
    expect(onEdit).toHaveBeenLastCalledWith({ answer: [3, -4], userEditedFields: ['additionalComments'] });
    expect(screen.getByRole('slider', { name: 'Transit' })).toHaveValue('-4');
    expect(screen.getByRole('textbox', { name: /Additional comments for Allocate support/i })).toHaveValue(
      'Human note',
    );
    expect(reset).toBeDisabled();
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();
    const writtenAnswers = onEdit.mock.calls.flatMap(([patch]) => ('answer' in patch ? [patch.answer] : []));
    expect(writtenAnswers).toEqual([
      [3, -2],
      [3, -4],
    ]);
  });

  it('restores an all-zero AI allocation and returns the card to its unedited state', () => {
    const draft = { questionId: 'q-budget', answer: [0, 0], confidence: 0.6 };
    const question = {
      id: 'q-budget',
      type: 'quadratic',
      prompt: 'Allocate support',
      options: ['Parks', 'Transit'],
      voiceCredits: 25,
    };
    const onEdit = jest.fn();
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          question={question}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => {
            onEdit(patch);
            setEdited((current) => ({ ...current, ...patch }));
          }}
        />
      );
    }
    render(<Review />);
    fireEvent.change(screen.getByRole('slider', { name: 'Parks' }), { target: { value: '2' } });
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onEdit).toHaveBeenLastCalledWith({ answer: [0, 0], userEditedFields: [] });
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();
  });

  it('keeps the editor open through a press on another draft’s Remove button and waits for the click', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    const card = (id: string) => {
      const draft = { questionId: id, answer: 'Draft' };
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={draft}
          selected
          existing={false}
          disabled={false}
          onSelect={(selected) => onSelect(id, selected)}
          onEdit={jest.fn()}
        />
      );
    };
    render(
      <>
        {card('first')}
        {card('second')}
      </>,
    );
    await user.click(screen.getByRole('button', { name: /Draft answer for first/ }));
    const editor = screen.getByRole('textbox');
    const remove = screen.getByRole('button', { name: 'Remove draft for second' });
    await user.pointer({ keys: '[MouseLeft>]', target: remove });
    expect(editor).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
    await user.pointer({ keys: '[/MouseLeft]', target: document.body });
    expect(onSelect).not.toHaveBeenCalled();
    await user.click(remove);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('second', false);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows full prose by default and enters edit mode by keyboard without Agent/User labels', () => {
    const draft = {
      questionId: 'q1',
      answer: 'A complete draft answer that should be readable without opening an inner editor.',
      additionalComments: 'Source-backed note.',
    };
    const onEdit = jest.fn();
    render(
      <SessionInterviewDraftCard
        draft={draft}
        edited={draft}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={onEdit}
      />,
    );

    const readableAnswer = screen.getByRole('button', { name: /Draft answer for q1/i });
    expect(readableAnswer).toHaveTextContent('A complete draft answer that should be readable');
    expect(screen.queryByText(/^Agent:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^User:/)).not.toBeInTheDocument();
    fireEvent.keyDown(readableAnswer, { key: 'Enter' });
    expect(screen.getByRole('textbox', { name: /Draft answer for q1/i })).toHaveValue(
      'A complete draft answer that should be readable without opening an inner editor.',
    );
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('marks an untouched AI proposal until the human changes any draft field', () => {
    const draft = { questionId: 'q1', answer: 'Draft', additionalComments: 'Agent: Proposed note' };
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => setEdited((current) => ({ ...current, ...patch }))}
        />
      );
    }
    render(<Review />);

    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Additional comments for q1/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /Additional comments for q1/i }), {
      target: { value: 'Human revised note' },
    });
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();
    fireEvent.keyUp(screen.getByRole('textbox', { name: /Additional comments for q1/i }), { key: 'Escape' });
    const revisedComment = screen.getByRole('button', { name: /Additional comments for q1/i });
    expect(revisedComment).toHaveTextContent('Human revised note');
    expect(revisedComment).toHaveFocus();
  });

  it('keeps the proposal marker through focus-only editing and restores it after a full revert', () => {
    const draft = { questionId: 'q1', answer: 'Draft', additionalComments: '' };
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => setEdited((current) => ({ ...current, ...patch }))}
        />
      );
    }
    render(<Review />);

    fireEvent.click(screen.getByRole('button', { name: /Draft answer for q1/i }));
    fireEvent.blur(screen.getByRole('textbox', { name: /Draft answer for q1/i }));
    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Draft answer for q1/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /Draft answer for q1/i }), { target: { value: 'Changed' } });
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: /Draft answer for q1/i }), { target: { value: 'Draft' } });
    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();
  });

  it('keeps a cleared saved comment marked as a human edit', () => {
    // The review shows the saved comment when the AI proposed none.
    const draft = { questionId: 'q1', answer: 'Draft' };
    const onEdit = jest.fn();
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>({ ...draft, additionalComments: 'Saved note' });
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          selected
          existing
          earlierComment="Saved note"
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => {
            onEdit(patch);
            setEdited((current) => ({ ...current, ...patch }));
          }}
        />
      );
    }
    render(<Review />);

    fireEvent.click(screen.getByRole('button', { name: /Additional comments for q1/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /Additional comments for q1/i }), {
      target: { value: '' },
    });
    expect(onEdit).toHaveBeenLastCalledWith({ additionalComments: '', userEditedFields: ['additionalComments'] });
    expect(screen.queryByLabelText('AI-proposed response')).not.toBeInTheDocument();
  });

  it('wraps injected prose editors with focus, bounded autosize and a blur and Escape return path', async () => {
    const renderAnswerInput = jest.fn((_questionId, value, onChange) => (
      <textarea
        aria-label="Injected answer"
        value={String(value)}
        onChange={(event) => onChange(event.target.value)}
        ref={(node) => {
          if (!node) return;
          Object.defineProperty(node, 'scrollHeight', { configurable: true, value: 120 });
        }}
        style={{ boxSizing: 'border-box', borderTopWidth: '3px', borderBottomWidth: '4px', maxHeight: '96px' }}
      />
    ));
    render(
      <SessionInterviewDraftCard
        draft={{ questionId: 'q1', answer: 'Long draft' }}
        edited={{ questionId: 'q1', answer: 'Long draft' }}
        question={{ id: 'q1', type: 'freeform', prompt: 'Explain this', options: [] }}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={jest.fn()}
        renderAnswerInput={renderAnswerInput}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Draft answer for Explain this/i }));
    const injected = screen.getByLabelText('Injected answer') as HTMLTextAreaElement;
    expect(injected).toHaveFocus();
    await waitFor(() => expect(injected.style.height).toBe('96px'));
    expect(injected.style.overflow).toBe('hidden');
    expect(injected.style.overflowY).toBe('auto');
    expect(screen.queryByRole('button', { name: 'Done editing' })).not.toBeInTheDocument();
    expect(screen.queryByText('Tap or press Enter to edit.')).not.toBeInTheDocument();
    fireEvent.blur(injected, { relatedTarget: document.body });
    fireEvent.click(screen.getByRole('button', { name: /Draft answer for Explain this/i }));
    fireEvent.keyUp(screen.getByLabelText('Injected answer'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: /Draft answer for Explain this/i })).toHaveFocus();
    expect(screen.getByRole('button', { name: /Draft answer for Explain this/i })).toBeInTheDocument();
  });

  it('uses native controls for structured answers but keeps prose in the readable editor', () => {
    const renderAnswerInput = jest.fn((_questionId, value, onChange) => (
      <button type="button" onClick={() => onChange('7')}>
        Native value {String(value)}
      </button>
    ));
    const onEdit = jest.fn();
    const { rerender } = render(
      <SessionInterviewDraftCard
        draft={{ questionId: 'q1', answer: 5 }}
        edited={{ questionId: 'q1', answer: 5 }}
        question={{ id: 'q1', type: 'rating', prompt: 'Rate this', options: [] }}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={onEdit}
        renderAnswerInput={renderAnswerInput}
      />,
    );
    expect(screen.getByRole('button', { name: /Native value 5/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Native value 5/ }));
    expect(onEdit).toHaveBeenLastCalledWith({ answer: '7', userEditedFields: ['answer'] });

    renderAnswerInput.mockClear();
    rerender(
      <SessionInterviewDraftCard
        draft={{ questionId: 'q2', answer: 'Freeform draft' }}
        edited={{ questionId: 'q2', answer: 'Freeform draft' }}
        question={{ id: 'q2', type: 'freeform', prompt: 'Explain this', options: [] }}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={onEdit}
        renderAnswerInput={renderAnswerInput}
      />,
    );
    expect(renderAnswerInput).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Draft answer for Explain this/i })).toHaveTextContent('Freeform draft');
  });
});

describe('SessionInterviewDraftCard comments beside the person’s own', () => {
  const draft = { questionId: 'q1', answer: 'Agree', additionalComments: 'With a small rota' };
  const Review = ({
    earlierComment,
    blindNote,
    onEdit = jest.fn(),
  }: {
    earlierComment: string;
    blindNote?: string;
    onEdit?: jest.Mock;
  }) => {
    const [edited, setEdited] = useState<InterviewDraftResponse>({
      ...draft,
      additionalComments: startingInterviewComment(draft.additionalComments, earlierComment),
    });
    return (
      <SessionInterviewDraftCard
        draft={draft}
        edited={edited}
        selected
        existing
        earlierComment={earlierComment}
        blindNote={blindNote}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={(patch) => {
          onEdit(patch);
          setEdited((current) => ({ ...current, ...patch }));
        }}
      />
    );
  };
  const comment = () => screen.getByRole('button', { name: /Additional comments for q1/ });
  const choice = (name: string) =>
    within(screen.getByRole('group', { name: 'Comment to submit' })).getByRole('button', { name });

  it('shows their comment with the AI’s after it, and keeps either, both, or an edit', () => {
    const onEdit = jest.fn();
    render(<Review earlierComment="Saved note" onEdit={onEdit} />);
    expect(comment()).toHaveTextContent('Saved note With a small rota');
    expect(choice('Both')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();

    fireEvent.click(choice('Mine'));
    expect(onEdit).toHaveBeenLastCalledWith({
      additionalComments: 'Saved note',
      userEditedFields: ['additionalComments'],
    });
    expect(comment()).toHaveTextContent(/^Saved note$/);
    expect(choice('Mine')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(choice('AI’s'));
    expect(onEdit).toHaveBeenLastCalledWith({
      additionalComments: 'With a small rota',
      userEditedFields: ['additionalComments'],
    });
    expect(choice('Both')).toHaveAttribute('aria-pressed', 'false');

    // Both is where the card started, so it is no longer an edit.
    fireEvent.click(choice('Both'));
    expect(onEdit).toHaveBeenLastCalledWith({
      additionalComments: 'Saved note\n\nWith a small rota',
      userEditedFields: [],
    });
    expect(screen.getByLabelText('AI-proposed response')).toBeInTheDocument();

    fireEvent.click(comment());
    fireEvent.change(screen.getByRole('textbox', { name: /Additional comments for q1/ }), {
      target: { value: 'Saved note, and a rota' },
    });
    expect(['Both', 'Mine', 'AI’s'].map((name) => choice(name).getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'false',
    ]);
  });

  it('keeps their earlier comment in view above the choices, whatever the box holds', () => {
    render(<Review earlierComment="Saved note" />);
    const quoted = () => screen.getByText('Your earlier comment: Saved note', { exact: true });
    expect(quoted().compareDocumentPosition(screen.getByRole('group', { name: 'Comment to submit' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    fireEvent.click(choice('AI’s'));
    expect(comment()).toHaveTextContent(/^With a small rota$/);
    expect(quoted()).toBeInTheDocument();
    fireEvent.click(comment());
    fireEvent.change(screen.getByRole('textbox', { name: /Additional comments for q1/ }), {
      target: { value: 'A rota, in my words' },
    });
    expect(quoted()).toBeInTheDocument();
  });

  it('keeps a locked comment until they choose the AI’s, and explains why', () => {
    const onEdit = jest.fn();
    render(<Review earlierComment="*" onEdit={onEdit} />);
    expect(screen.getByText('Your earlier comment is locked', { exact: true })).toBeInTheDocument();
    expect(choice('Mine')).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('group', { name: 'Comment to submit' })).queryByText('Both')).toBeNull();
    expect(comment()).toHaveTextContent('Your locked comment stays.');
    expect(screen.getByRole('button', { name: 'About these comment choices' })).toHaveAccessibleDescription(
      /locked, so it stays unless you choose the AI’s/,
    );
    fireEvent.click(choice('AI’s'));
    expect(onEdit).toHaveBeenLastCalledWith({
      additionalComments: 'With a small rota',
      userEditedFields: ['additionalComments'],
    });
  });

  it('offers no choice on a hidden draft, or when the AI adds nothing', () => {
    const { unmount } = render(<Review earlierComment="Saved note" blindNote="Hidden" />);
    expect(screen.queryByRole('group', { name: 'Comment to submit' })).toBeNull();
    unmount();
    render(<Review earlierComment="Saved note, with a small rota" />);
    expect(screen.queryByRole('group', { name: 'Comment to submit' })).toBeNull();
    expect(comment()).toHaveTextContent('Saved note, with a small rota');
    // The box holds their comment alone, so it isn't quoted again.
    expect(screen.queryByText(/Your earlier comment/)).toBeNull();
  });
});

describe('SessionInterviewDraftCard styles', () => {
  it('keeps long freeform editors scrollable and the AI marker borderless', () => {
    const scss = readDraftCardScss();

    expect(scss).toMatch(/\.autosizeTextArea\s*\{[\s\S]*?max-height:\s*min\(34vh, 320px\);[\s\S]*?overflow:\s*hidden;/);
    expect(scss).toMatch(
      /\.injectedEditorShell textarea\s*\{[\s\S]*?max-height:\s*min\(34vh, 320px\);[\s\S]*?overflow:\s*hidden;[\s\S]*?overflow-y:\s*hidden;/,
    );
    expect(scss).not.toMatch(/\.injectedEditorShell textarea\s*\{[\s\S]*?overflow(?:-y)?:\s*[^;]+!important/);
    expect(scss).toMatch(
      /\.agentCommentMarker\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;[\s\S]*?box-shadow:\s*none;/,
    );
  });
});

describe('interview multiple-choice review', () => {
  it('allows removing but not adding a third selection at a limit of two', () => {
    const draft = { questionId: 'choice', answer: ['Parks', 'Transit'], confidence: 0.8 };
    const onEdit = jest.fn();
    render(
      <SessionInterviewDraftCard
        draft={draft}
        edited={draft}
        question={{
          id: 'choice',
          type: 'multichoice',
          prompt: 'Pick topics',
          options: ['Parks', 'Transit', 'Homes'],
          maxSelections: 2,
        }}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={onEdit}
      />,
    );
    expect(screen.getByRole('checkbox', { name: 'Homes' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Transit' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ answer: ['Parks'] }));
  });

  it.each([false, true])('uses the question selection setting (singleSelect: %s)', (singleSelect) => {
    const question = {
      id: 'choice',
      type: 'multichoice',
      prompt: 'Pick topics',
      options: ['Parks', 'Transit'],
      singleSelect,
    };
    const draft = { questionId: 'choice', answer: ['Parks'], confidence: 0.8 };
    const onEdit = jest.fn();
    function Review() {
      const [edited, setEdited] = useState<InterviewDraftResponse>(draft);
      return (
        <SessionInterviewDraftCard
          draft={draft}
          edited={edited}
          question={question}
          selected
          existing={false}
          disabled={false}
          onSelect={jest.fn()}
          onEdit={(patch) => {
            onEdit(patch);
            setEdited((value) => ({ ...value, ...patch }));
          }}
        />
      );
    }
    render(<Review />);
    expect(screen.getByRole('checkbox', { name: 'Parks' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Transit' }));
    expect(onEdit).toHaveBeenLastCalledWith({
      answer: singleSelect ? ['Transit'] : ['Parks', 'Transit'],
      userEditedFields: ['answer'],
    });
    expect(screen.getByRole('checkbox', { name: 'Transit' })).toBeChecked();
    if (singleSelect) expect(screen.getByRole('checkbox', { name: 'Parks' })).not.toBeChecked();
    else expect(screen.getByRole('checkbox', { name: 'Parks' })).toBeChecked();
  });
});

// A long list made the review card as tall as its options, in a row of pills that wrapped on a computer. The review
// lists them as the pile does, one per line, in an answer area that scrolls inside the card.
describe('interview multiple-choice review list', () => {
  it.each([false, true])('lists the options in a scrolling answer area (with the pile input: %s)', (injected) => {
    const question = { id: 'choice', type: 'multichoice', prompt: 'Pick topics', options: ['Parks', 'Transit'] };
    const draft = { questionId: 'choice', answer: ['Parks'], confidence: 0.8 };
    render(
      <SessionInterviewDraftCard
        draft={draft}
        edited={draft}
        question={question}
        selected
        existing={false}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={jest.fn()}
        renderAnswerInput={
          injected
            ? (questionId, value, onChange) => (
                <MultichoiceQuestionInput
                  questionId={questionId}
                  options={question.options}
                  selectedValues={value as unknown[]}
                  onChange={onChange}
                  kindInPrompt
                />
              )
            : undefined
        }
      />,
    );
    const area = screen.getByRole('checkbox', { name: 'Transit' }).closest(`.${draftCardStyles.choiceList}`);
    expect(area).toBeInstanceOf(HTMLElement);
    expect(area).toHaveAttribute('id');
    expect(readDraftCardScss()).toMatch(
      /\.choiceList \{\s*max-height: 42vh;[^{}]*@include choiceListScroll\.choice-list-scroll;\s*\}/,
    );
  });
});

describe('SessionInterviewDraftCard earlier answers', () => {
  const question = (type: string, extra: Record<string, unknown> = {}) => ({
    id: 'q1',
    prompt: 'Which?',
    type,
    options: ['Parks', 'Transit', 'Housing'],
    ...extra,
  });
  const renderCard = (
    type: string,
    answer: unknown,
    earlierAnswer: unknown,
    extra: Record<string, unknown> = {},
    selected = true,
  ) => {
    const draft = { questionId: 'q1', answer };
    render(
      <SessionInterviewDraftCard
        draft={draft}
        edited={draft}
        question={question(type, extra)}
        selected={selected}
        existing={earlierAnswer !== undefined}
        earlierAnswer={earlierAnswer}
        disabled={false}
        onSelect={jest.fn()}
        onEdit={jest.fn()}
      />,
    );
  };

  it.each([
    ['binary', 'Disagree', 'Agree', {}, 'Changes your earlier answer: Agree'],
    ['multichoice', 'Transit', 'Parks', { singleSelect: true }, 'Changes your earlier answer: Parks'],
    ['multichoice', ['Housing'], ['Parks', 'Transit'], {}, 'Changes your earlier answer: Parks, Transit'],
    ['rating', 3, 7, { scale: { min: 0, max: 10 } }, 'Changes your earlier answer: 7 of 10'],
    ['quadratic', [1, 0, -1], [0, 1, -2], {}, 'Changes your earlier answer: Housing -2, Transit +1'],
    ['freeform', 'New view', 'Old view', {}, 'Changes your earlier answer: Old view'],
    // A locked earlier answer can't be read, so it is only mentioned.
    ['binary', 'Disagree', '*', {}, 'Changes your earlier answer'],
    ['freeform', 'New view', '*', {}, 'Changes your earlier answer'],
  ])('says a %s draft changes the earlier answer', (type, answer, earlier, extra, note) => {
    renderCard(type, answer, earlier, extra);
    expect(screen.getByText(note, { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('shortens a long earlier answer, with a way to read all of it', () => {
    const earlier = `First line of what I said before.\nThen ${'a much longer explanation of my view '.repeat(4)}ending here.`;
    renderCard('freeform', 'New view', earlier);
    const note = screen.getByText(/^Changes your earlier answer: /);
    // Cut at a word, on one line.
    expect(note.firstChild?.textContent).toBe(
      'Changes your earlier answer: First line of what I said before. Then a much longer explanation of my view a much longer explanation of my view a much…',
    );
    const toggle = within(note).getByRole('button', { name: 'Show all' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(note.firstChild?.textContent).toBe(`Changes your earlier answer: ${earlier}`);
    expect(within(note).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(within(note).getByRole('button', { name: 'Show less' }));
    expect(note.firstChild?.textContent).toMatch(/…$/);
  });

  it('says nothing when there is no earlier answer or the draft repeats it, and still says it when not chosen', () => {
    renderCard('binary', 'Agree', undefined);
    renderCard('multichoice', ['Transit', 'Parks'], ['Parks', 'Transit']);
    expect(screen.queryByText(/Changes your earlier answer/)).not.toBeInTheDocument();
    renderCard('binary', 'Disagree', 'Agree', {}, false);
    expect(screen.getByText('Changes your earlier answer: Agree')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace with draft' })).toBeEnabled();
  });
});
