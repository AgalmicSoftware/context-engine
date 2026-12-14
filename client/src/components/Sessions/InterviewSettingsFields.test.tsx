import React from 'react';
import { fireEvent, render as renderClosed, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import InterviewSettingsFields, {
  DRAFT_TEXT_NEEDS_NEWER_WORKER,
  GPT_LIVE_1_1_NEEDS_NEWER_WORKER,
} from './InterviewSettingsFields';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';

const toggle = () => screen.getByRole('button', { name: 'Interview settings' });
// The settings sit behind their toggle; the tests below read them open.
const render: typeof renderClosed = (...args: Parameters<typeof renderClosed>) => {
  const rendered = renderClosed(...args);
  if (toggle().getAttribute('aria-expanded') === 'false') fireEvent.click(toggle());
  return rendered;
};

it('keeps the settings closed until asked for, and open while one needs attention', () => {
  const { unmount } = renderClosed(<InterviewSettingsFields value={{}} onChange={jest.fn()} />);
  const settings = screen.getByLabelText('Opening question').closest('fieldset');
  expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  expect(settings).not.toBeVisible();
  fireEvent.click(toggle());
  expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  expect(settings).toBeVisible();
  unmount();
  // An owner-written opening with no text is an error inside the block.
  renderClosed(<InterviewSettingsFields value={{ openingMode: 'owner', openingPrompt: '' }} onChange={jest.fn()} />);
  expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('alert')).toBeVisible();
});
it('exposes conservative generation defaults and an editable owner opening', () => {
  const onChange = jest.fn();
  const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} />);
  expect(screen.getByLabelText('Opening question')).toHaveValue('auto');
  expect(screen.getByLabelText('Regenerate opening when the question bank grows')).not.toBeChecked();
  expect(screen.getByLabelText('Check for new session questions during interviews')).not.toBeChecked();
  expect(screen.getByLabelText('Allow admins to regenerate the opening')).toBeChecked();
  fireEvent.change(screen.getByLabelText('Opening question'), { target: { value: 'owner' } });
  rerender(<InterviewSettingsFields value={onChange.mock.calls[0][0]} onChange={onChange} />);
  // Regenerating is for a generated opening only, so it waits under that choice.
  expect(screen.queryByLabelText('Regenerate opening when the question bank grows')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Allow admins to regenerate the opening')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Owner opening question'), { target: { value: 'Your uncommon view on AI?' } });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ openingMode: 'owner', openingPrompt: 'Your uncommon view on AI?' }),
  );
  fireEvent.change(screen.getByLabelText('Interview steering prompt'), {
    target: { value: 'Follow the responder first.' },
  });
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ steeringPrompt: 'Follow the responder first.' }));
});

it('explains a blank owner opening before publication', () => {
  const { rerender } = render(
    <InterviewSettingsFields value={{ openingMode: 'owner', openingPrompt: '   ' }} onChange={jest.fn()} />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(/enter an owner opening question/i);
  expect(screen.getByLabelText('Owner opening question')).toHaveAttribute('aria-invalid', 'true');
  rerender(
    <InterviewSettingsFields
      value={{ openingMode: 'owner', openingPrompt: 'What should change?' }}
      onChange={jest.fn()}
    />,
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('edits the research-sharing default while retaining other interview settings', () => {
  const onChange = jest.fn();
  const label = 'Share AI draft changes for research by default';
  const { rerender } = render(
    <InterviewSettingsFields value={{ steeringPrompt: 'Listen first.' }} onChange={onChange} />,
  );
  // On unless the session turns it off.
  expect(screen.getByLabelText(label)).toBeChecked();
  expect(screen.getByLabelText(label)).toHaveAttribute('type', 'checkbox');
  fireEvent.click(screen.getByLabelText(label));
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ shareDraftChangesByDefault: false, steeringPrompt: 'Listen first.' }),
  );
  rerender(<InterviewSettingsFields value={onChange.mock.calls[0][0]} onChange={onChange} />);
  expect(screen.getByLabelText(label)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(label));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ shareDraftChangesByDefault: true }));
  rerender(<InterviewSettingsFields value={{ shareDraftChangesByDefault: true }} onChange={onChange} disabled />);
  expect(screen.getByLabelText(label)).toBeDisabled();
});

it('edits the research detail, defaulting to minimal', () => {
  const onChange = jest.fn();
  const label = 'AI draft research detail';
  const { rerender } = render(
    <InterviewSettingsFields value={{ steeringPrompt: 'Listen first.' }} onChange={onChange} />,
  );
  expect(screen.getByLabelText(label)).toHaveValue('minimal');
  fireEvent.change(screen.getByLabelText(label), { target: { value: 'full' } });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ researchDetail: 'full', steeringPrompt: 'Listen first.' }),
  );
  rerender(<InterviewSettingsFields value={onChange.mock.calls[0][0]} onChange={onChange} />);
  expect(screen.getByLabelText(label)).toHaveValue('full');
});

it('edits the note on where the data goes, empty by default, with its explanation behind its help', () => {
  const onChange = jest.fn();
  render(<InterviewSettingsFields value={{ steeringPrompt: 'Listen first.' }} onChange={onChange} />);
  const note = screen.getByLabelText('Where the data goes');
  expect(note).toHaveValue('');
  expect(note).toHaveAttribute('maxLength', '300');
  expect(note).toHaveAccessibleDescription(/shown to participants beside research sharing and hidden AI drafts/);
  fireEvent.change(note, { target: { value: 'Funded by Example. https://example.test/study' } });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      dataNote: 'Funded by Example. https://example.test/study',
      steeringPrompt: 'Listen first.',
    }),
  );
});

it('edits the share of hidden AI drafts, defaulting to off', () => {
  const onChange = jest.fn();
  const label = 'Hidden AI drafts';
  const { rerender } = render(
    <InterviewSettingsFields value={{ steeringPrompt: 'Listen first.' }} onChange={onChange} />,
  );
  expect(screen.getByLabelText(label)).toHaveDisplayValue('Off');
  fireEvent.change(screen.getByLabelText(label), { target: { value: '0.2' } });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ hiddenDraftShare: 0.2, steeringPrompt: 'Listen first.' }),
  );
  rerender(<InterviewSettingsFields value={onChange.mock.calls[0][0]} onChange={onChange} />);
  expect(screen.getByLabelText(label)).toHaveDisplayValue('1 in 5');
  // A share set elsewhere still shows as what it is.
  rerender(<InterviewSettingsFields value={{ hiddenDraftShare: 0.3 }} onChange={onChange} />);
  expect(screen.getByLabelText(label)).toHaveDisplayValue('30%');
});

it('sets how many questions a group recording drafts and when, defaulting to at most 3, once at the end', () => {
  const onChange = jest.fn();
  const count = 'Group recording questions';
  const timing = 'When group recording questions are written';
  const { rerender } = render(
    <InterviewSettingsFields value={{ steeringPrompt: 'Listen first.' }} onChange={onChange} />,
  );
  expect(screen.getByRole('combobox', { name: count })).toHaveValue('3');
  expect(screen.getByRole('combobox', { name: count })).toHaveDisplayValue('up to 3');
  expect(screen.getByLabelText(timing)).toHaveDisplayValue('once, at the end');
  // How many and when are one setting under one "?".
  expect(screen.getByRole('group', { name: count })).toContainElement(screen.getByLabelText(timing));
  expect(screen.getByRole('combobox', { name: count })).toHaveAccessibleDescription(
    /only questions the discussion clearly supports .* so fewer or none is normal/i,
  );
  fireEvent.change(screen.getByRole('combobox', { name: count }), { target: { value: '5' } });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ recordingQuestionCount: 5, steeringPrompt: 'Listen first.' }),
  );
  rerender(<InterviewSettingsFields value={onChange.mock.lastCall?.[0]} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText(timing), { target: { value: 'chunk' } });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ recordingQuestionCount: 5, recordingQuestionTiming: 'chunk' }),
  );
  rerender(<InterviewSettingsFields value={onChange.mock.lastCall?.[0]} onChange={onChange} />);
  expect(screen.getByRole('combobox', { name: count })).toHaveValue('5');
  expect(screen.getByLabelText(timing)).toHaveDisplayValue('after each part');
});

it('no longer offers the retired group suggestions box, and keeps a stored value as it is', () => {
  const onChange = jest.fn();
  const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} />);
  expect(screen.queryByLabelText('Suggest open groups that fit participants’ answers')).not.toBeInTheDocument();
  // No box turns it on, whatever its label.
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
  expect(onChange.mock.calls.some(([value]) => value.suggestGroups === true)).toBe(false);
  rerender(<InterviewSettingsFields value={{ suggestGroups: true }} onChange={onChange} />);
  fireEvent.click(screen.getByLabelText('Show participants how well their AI predicted them'));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ suggestGroups: true, showFidelityScore: true }));
});

it('turns on suggesting groups to join, off by default, with its explanation behind its help', () => {
  const onChange = jest.fn();
  const label = 'Suggest groups to join';
  const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} />);
  const box = screen.getByLabelText(label);
  expect(box).not.toBeChecked();
  expect(box).toHaveAccessibleDescription(
    /They tick any they want, and submitting joins them.*Off, no groups are matched/,
  );
  const helpButton = screen.getByRole('button', { name: 'About suggesting groups to join' });
  fireEvent.click(helpButton);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(box);
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ joinMatchingGroups: true }));
  rerender(<InterviewSettingsFields value={onChange.mock.calls.at(-1)?.[0]} onChange={onChange} />);
  expect(screen.getByLabelText(label)).toBeChecked();
  fireEvent.click(screen.getByLabelText(label));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ joinMatchingGroups: false }));
});

it('asks what the AI may use to suggest groups only while suggesting them', () => {
  const onChange = jest.fn();
  const latest = () => onChange.mock.calls.at(-1)?.[0];
  const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} />);
  expect(screen.queryByRole('group', { name: 'The AI may use' })).not.toBeInTheDocument();
  rerender(<InterviewSettingsFields value={{ joinMatchingGroups: true }} onChange={onChange} />);
  const group = screen.getByRole('group', { name: 'The AI may use' });
  expect(group).toHaveAccessibleDescription(
    /with none ticked, neither suggests any.*Town or city means anywhere smaller than a country.*Every AI is instructed never to go on health.*suggested either way/,
  );
  fireEvent.click(within(group).getByRole('button', { name: 'About what the AI may use' }));
  expect(onChange).not.toHaveBeenCalled();
  // Country, work and interests by default; where in a country only when ticked, and nothing more personal.
  expect(
    within(group)
      .getAllByRole('checkbox')
      .map((box) => [box.closest('label')?.textContent?.trim(), (box as HTMLInputElement).checked]),
  ).toEqual([
    ['Country', true],
    ['Town or city', false],
    ['Work', true],
    ['Interests and causes', true],
  ]);
  fireEvent.click(within(group).getByLabelText('Town or city'));
  expect(latest()).toEqual(
    expect.objectContaining({
      joinMatchingGroups: true,
      groupSuggestionData: ['country', 'town', 'work', 'interests'],
    }),
  );
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  fireEvent.click(screen.getByLabelText('Country'));
  expect(latest().groupSuggestionData).toEqual(['town', 'work', 'interests']);
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  // Off, the choice is hidden but kept in the draft; saves leave it out while it's off.
  fireEvent.click(screen.getByLabelText('Suggest groups to join'));
  expect(latest()).toEqual(
    expect.objectContaining({ joinMatchingGroups: false, groupSuggestionData: ['town', 'work', 'interests'] }),
  );
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  expect(screen.queryByRole('group', { name: 'The AI may use' })).not.toBeInTheDocument();
});

it('turns on the private fidelity score, off by default', () => {
  const onChange = jest.fn();
  render(<InterviewSettingsFields value={{}} onChange={onChange} />);
  const box = screen.getByLabelText('Show participants how well their AI predicted them');
  expect(box).not.toBeChecked();
  fireEvent.click(box);
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ showFidelityScore: true }));
});

it('turns on every setting that measures how well AI represents people, and back to their defaults', () => {
  const onChange = jest.fn();
  const label = 'Measure how well AI represents participants';
  const latest = () => onChange.mock.calls.at(-1)?.[0];
  const { rerender } = render(
    <InterviewSettingsFields
      value={{ realtimeModel: 'gpt-live-1', researchDetail: 'full', suggestGroups: true, enabled: false }}
      onChange={onChange}
    />,
  );
  expect(screen.getByLabelText(label)).not.toBeChecked();
  expect(screen.getByLabelText(label)).toHaveAccessibleDescription(
    /hidden drafts for 1 in 5 of each person’s AI-prefill drafts/,
  );

  fireEvent.click(screen.getByLabelText(label));
  expect(latest()).toEqual(
    expect.objectContaining({
      shareDraftChangesByDefault: true,
      hiddenDraftShare: 0.2,
      showFidelityScore: true,
      enabled: true,
      researchDetail: 'full',
      suggestGroups: true,
      realtimeModel: 'gpt-live-1',
    }),
  );
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  expect(screen.getByLabelText(label)).toBeChecked();

  // Each setting can still change: another hidden share keeps it on, none turns it off.
  fireEvent.change(screen.getByLabelText('Hidden AI drafts'), { target: { value: String(1 / 4) } });
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  expect(screen.getByLabelText(label)).toBeChecked();
  fireEvent.change(screen.getByLabelText('Hidden AI drafts'), { target: { value: '0' } });
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  expect(screen.getByLabelText(label)).not.toBeChecked();

  fireEvent.click(screen.getByLabelText(label));
  rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
  fireEvent.click(screen.getByLabelText(label));
  // Research sharing's own default is on, so turning measuring off leaves it on.
  expect(latest()).toEqual(
    expect.objectContaining({
      shareDraftChangesByDefault: true,
      hiddenDraftShare: 0,
      showFidelityScore: false,
      researchDetail: 'full',
      suggestGroups: true,
    }),
  );
});

describe('the switch that measures how well AI represents people', () => {
  const label = 'Measure how well AI represents participants';
  const help = 'About measuring how well AI represents participants';

  it('leaves interviews on when turned off, and turns them on through the page that can', () => {
    const onChange = jest.fn();
    const onTurnOnInterviews = jest.fn();
    const latest = () => onChange.mock.calls.at(-1)?.[0];
    const { rerender } = render(
      <InterviewSettingsFields value={{}} onChange={onChange} onTurnOnInterviews={onTurnOnInterviews} />,
    );
    fireEvent.click(screen.getByLabelText(label));
    expect(onTurnOnInterviews).toHaveBeenCalledTimes(1);
    rerender(<InterviewSettingsFields value={latest()} onChange={onChange} onTurnOnInterviews={onTurnOnInterviews} />);
    fireEvent.click(screen.getByLabelText(label));
    expect(onTurnOnInterviews).toHaveBeenCalledTimes(1);
    expect(latest()).toEqual(expect.objectContaining({ enabled: true, showFidelityScore: false }));
  });

  it('opens its help without changing the switch', () => {
    const onChange = jest.fn();
    render(<InterviewSettingsFields value={{}} onChange={onChange} />);
    const helpButton = screen.getByRole('button', { name: help });
    fireEvent.click(helpButton);
    fireEvent.keyDown(helpButton, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText(label)).not.toBeChecked();
  });

  it('is disabled with the other settings, and hides its help when tooltips are off', () => {
    const store = createStore(() => ({ sessionState: { tooltipsEnabled: false } }));
    render(
      <Provider store={store}>
        <InterviewSettingsFields value={{}} onChange={jest.fn()} disabled />
      </Provider>,
    );
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.queryByRole('button', { name: help })).not.toBeInTheDocument();
    // Screen readers still get the explanation with the switch.
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(/research sharing by default/);
  });
});

describe('the Results section on how well AIs predicted people', () => {
  const results = 'Show “How well AIs predicted people” in Results';
  const label = 'Smallest group shown in “How well AIs predicted people”';
  const help = 'About the smallest group shown';
  const optionsOf = (select: HTMLElement) =>
    within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);

  it('is off by default, and shows its smallest group directly under it while on', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <InterviewSettingsFields value={{ steeringPrompt: 'Listen first.' }} onChange={onChange} />,
    );
    const box = screen.getByLabelText(results);
    expect(box).not.toBeChecked();
    expect(box).toHaveAttribute('data-testid', E2E_TESTIDS.WIZARD_INTERVIEW_FIDELITY_RESULTS);
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();

    fireEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ showFidelityResults: true, steeringPrompt: 'Listen first.' }),
    );
    rerender(<InterviewSettingsFields value={onChange.mock.calls[0][0]} onChange={onChange} />);
    expect(screen.getByLabelText(results)).toBeChecked();
    // The switch's row, with its "?", then the smallest group directly under it.
    expect(screen.getByLabelText(results).closest('label')?.parentElement?.nextElementSibling).toContainElement(
      screen.getByText(label),
    );
  });

  it('defaults to 5 people, can be turned off, and shows a minimum set elsewhere in order', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <InterviewSettingsFields
        value={{ showFidelityResults: true, steeringPrompt: 'Listen first.' }}
        onChange={onChange}
      />,
    );
    const select = screen.getByLabelText(label);
    expect(select).toHaveAttribute('data-testid', E2E_TESTIDS.WIZARD_INTERVIEW_FIDELITY_MINIMUM);
    expect(select).toHaveDisplayValue('5 people');
    expect(optionsOf(select)).toEqual(['Off: show every result', '3 people', '5 people', '10 people']);

    fireEvent.change(select, { target: { value: '1' } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ fidelityMinimumPeople: 1, showFidelityResults: true, steeringPrompt: 'Listen first.' }),
    );
    rerender(<InterviewSettingsFields value={onChange.mock.calls[0][0]} onChange={onChange} />);
    expect(screen.getByLabelText(label)).toHaveDisplayValue('Off: show every result');

    rerender(
      <InterviewSettingsFields value={{ showFidelityResults: true, fidelityMinimumPeople: 7 }} onChange={onChange} />,
    );
    expect(screen.getByLabelText(label)).toHaveDisplayValue('7 people');
    expect(optionsOf(screen.getByLabelText(label))).toEqual([
      'Off: show every result',
      '3 people',
      '5 people',
      '7 people',
      '10 people',
    ]);
  });

  it('resets the smallest group when the section is turned off, so no hidden setting is saved', () => {
    const onChange = jest.fn();
    render(
      <InterviewSettingsFields value={{ showFidelityResults: true, fidelityMinimumPeople: 1 }} onChange={onChange} />,
    );
    fireEvent.click(screen.getByLabelText(results));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ showFidelityResults: false, fidelityMinimumPeople: 5 }),
    );
  });

  it('is left alone by the switch that measures how well AI represents people', () => {
    const onChange = jest.fn();
    const latest = () => onChange.mock.calls.at(-1)?.[0];
    const measure = 'Measure how well AI represents participants';
    const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} />);
    // The switch shows people their own score; the Results section stays off.
    fireEvent.click(screen.getByLabelText(measure));
    expect(latest()).toEqual(expect.objectContaining({ showFidelityScore: true, showFidelityResults: false }));

    const kept = { showFidelityResults: true, fidelityMinimumPeople: 1 };
    rerender(<InterviewSettingsFields value={kept} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(measure));
    expect(latest()).toEqual(expect.objectContaining({ showFidelityScore: true, ...kept }));
    rerender(<InterviewSettingsFields value={latest()} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(measure));
    expect(latest()).toEqual(expect.objectContaining({ showFidelityScore: false, ...kept }));
  });

  it('explains the smallest group behind a question mark, and to screen readers when tooltips are off', () => {
    const { unmount } = render(<InterviewSettingsFields value={{ showFidelityResults: true }} onChange={jest.fn()} />);
    expect(screen.getByRole('button', { name: help })).toBeInTheDocument();
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(/no one’s AI score can be singled out/);
    unmount();

    const store = createStore(() => ({ sessionState: { tooltipsEnabled: false } }));
    render(
      <Provider store={store}>
        <InterviewSettingsFields value={{ showFidelityResults: true }} onChange={jest.fn()} disabled />
      </Provider>,
    );
    expect(screen.getByLabelText(results)).toBeDisabled();
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.queryByRole('button', { name: help })).not.toBeInTheDocument();
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(/Turn it off only where everyone knows/);
  });
});

it('explains each setting behind its own "?", not in text under it', () => {
  const { rerender } = render(
    <InterviewSettingsFields
      value={{ openingMode: 'owner', openingPrompt: 'What should change?', followNewQuestions: true }}
      onChange={jest.fn()}
    />,
  );
  expect(screen.getByLabelText('Owner opening question')).toHaveAccessibleDescription(/up to 1,200 characters/);
  rerender(<InterviewSettingsFields value={{ followNewQuestions: true }} onChange={jest.fn()} />);
  const explained = {
    'Share AI draft changes for research by default': /choices already saved stay as they are/,
    'AI draft research detail': /Minimal keeps none of the AI’s notes/,
    'Keep AI draft text for admins': /stays until each person withdraws it\. Session backups leave it out/,
    'Hidden AI drafts': /how much seeing a draft sways answers/,
    'Interview voice model': /OpenAI model that holds voice interviews/,
    'Opening question': /Owner-written: every interview opens with your question/,
    'Interview steering prompt': /public settings, so anyone can read them/,
    'Regenerate opening when the question bank grows': /Off while the opening is owner-written/,
    'Check for new session questions during interviews': /every 30 seconds/,
    'Suggest new question drafts from interview evidence': /up to three new questions/,
    'Allow admins to regenerate the opening': /Regenerate interview opening/,
    'Show participants how well their AI predicted them': /see privately/,
    'Show “How well AIs predicted people” in Results': /at least the smallest group/,
    'Question growth threshold (%)': /at 20%, 42 questions need nine more/,
  };
  for (const [label, help] of Object.entries(explained)) {
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(help);
    expect(screen.getByRole('button', { name: `About ${label}` })).toBeInTheDocument();
  }
  expect(screen.queryByText(/^Sets the initial research-sharing checkbox/)).not.toBeInTheDocument();
  expect(screen.queryByText(/^Additions accumulate since/)).not.toBeInTheDocument();
});

describe('keeping AI draft text for admins', () => {
  const label = 'Keep AI draft text for admins';

  it('is off by default, offered only at minimal detail, and saved when turned on', () => {
    const onChange = jest.fn();
    const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} />);
    expect(screen.getByLabelText(label)).not.toBeChecked();
    fireEvent.click(screen.getByLabelText(label));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ keepDraftTextForAdmins: true }));
    rerender(<InterviewSettingsFields value={{ researchDetail: 'full' }} onChange={onChange} />);
    expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
  });

  it('says an older Worker needs updating, and still lets it be turned off', () => {
    const { rerender } = render(
      <InterviewSettingsFields value={{}} onChange={jest.fn()} draftTextUnavailable={DRAFT_TEXT_NEEDS_NEWER_WORKER} />,
    );
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.getByText('Needs a newer Session Worker (0.9.6 or later).')).toBeInTheDocument();
    rerender(
      <InterviewSettingsFields
        value={{ keepDraftTextForAdmins: true }}
        onChange={jest.fn()}
        draftTextUnavailable={DRAFT_TEXT_NEEDS_NEWER_WORKER}
      />,
    );
    expect(screen.getByLabelText(label)).toBeEnabled();
  });
});

// An older Worker refuses gpt-live-1.1 on save, so the list offers it only
// where the session's Worker says it takes it.
describe('the interview voice model', () => {
  const options = () =>
    Array.from((screen.getByLabelText('Interview voice model') as HTMLSelectElement).options).map(
      (option) => option.value,
    );

  const labels = () =>
    Array.from((screen.getByLabelText('Interview voice model') as HTMLSelectElement).options).map(
      (option) => option.textContent,
    );

  it('lists gpt-live-1.1 as the default where the Worker takes it, and sets it', () => {
    const onChange = jest.fn();
    const { rerender } = render(<InterviewSettingsFields value={{}} onChange={onChange} gptLive11Supported />);
    expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1.1');
    expect(labels().slice(0, 2)).toEqual(['gpt-live-1.1 (default)', 'gpt-live-1']);
    rerender(
      <InterviewSettingsFields value={{ realtimeModel: 'gpt-live-1' }} onChange={onChange} gptLive11Supported />,
    );
    expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1');
    expect(options()).toEqual([
      'gpt-live-1.1',
      'gpt-live-1',
      'gpt-realtime-2.1',
      'gpt-realtime-2.1-mini',
      'gpt-realtime-2',
      'gpt-realtime-1.5',
    ]);
    fireEvent.change(screen.getByLabelText('Interview voice model'), { target: { value: 'gpt-live-1.1' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ realtimeModel: 'gpt-live-1.1' }));
  });

  it.each([false, null])(
    'leaves gpt-live-1.1 out where the Worker support is %p, and shows its default',
    (supported) => {
      render(<InterviewSettingsFields value={{}} onChange={jest.fn()} gptLive11Supported={supported} />);
      expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1');
      expect(labels()[0]).toBe('gpt-live-1 (default)');
      expect(options()).not.toContain('gpt-live-1.1');
      expect(screen.queryByText(GPT_LIVE_1_1_NEEDS_NEWER_WORKER)).not.toBeInTheDocument();
    },
  );

  it('shows gpt-live-1.1 already set on a Worker that refuses it, and says to choose gpt-live-1', () => {
    const { rerender } = render(
      <InterviewSettingsFields
        value={{ realtimeModel: 'gpt-live-1.1' }}
        onChange={jest.fn()}
        gptLive11Supported={false}
      />,
    );
    expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1.1');
    expect(screen.getByRole('alert')).toHaveTextContent(GPT_LIVE_1_1_NEEDS_NEWER_WORKER);
    expect(screen.getByLabelText('Interview voice model')).toHaveAccessibleDescription(
      expect.stringContaining('refuses every save'),
    );
    // While support is still being read, it stays listed with no warning yet.
    rerender(
      <InterviewSettingsFields
        value={{ realtimeModel: 'gpt-live-1.1' }}
        onChange={jest.fn()}
        gptLive11Supported={null}
      />,
    );
    expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1.1');
    expect(screen.queryByText(GPT_LIVE_1_1_NEEDS_NEWER_WORKER)).not.toBeInTheDocument();
  });

  it('shows a model no Worker takes as that Worker’s default, as interviews run it', () => {
    const { rerender } = render(
      <InterviewSettingsFields value={{ realtimeModel: 'gpt-live-invented' }} onChange={jest.fn()} />,
    );
    expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1.1');
    rerender(
      <InterviewSettingsFields
        value={{ realtimeModel: 'gpt-live-invented' }}
        onChange={jest.fn()}
        gptLive11Supported={false}
      />,
    );
    expect(screen.getByLabelText('Interview voice model')).toHaveValue('gpt-live-1');
  });
});

describe('settings that matter only under another', () => {
  // The wrapper that indents a control under its parent.
  const indented = (element: HTMLElement) => element.closest('div[style*="margin-left: 24px"]');

  it('sits indented under its parent and shows only while that parent is set', () => {
    const { rerender } = render(<InterviewSettingsFields value={{}} onChange={jest.fn()} />);
    for (const label of [
      'Keep AI draft text for admins',
      'Regenerate opening when the question bank grows',
      'Allow admins to regenerate the opening',
    ]) {
      expect(indented(screen.getByLabelText(label))).not.toBeNull();
    }
    expect(indented(screen.getByLabelText('Share AI draft changes for research by default'))).toBeNull();
    expect(screen.queryByLabelText('Question growth threshold (%)')).not.toBeInTheDocument();

    // The threshold counts for regenerating a generated opening and for bringing in new questions.
    rerender(<InterviewSettingsFields value={{ autoRegenerate: true }} onChange={jest.fn()} />);
    expect(screen.getByLabelText('Question growth threshold (%)')).toBeInTheDocument();
    rerender(<InterviewSettingsFields value={{ autoRegenerate: true, openingMode: 'owner' }} onChange={jest.fn()} />);
    expect(screen.queryByLabelText('Question growth threshold (%)')).not.toBeInTheDocument();
    expect(indented(screen.getByLabelText('Owner opening question'))).not.toBeNull();
    rerender(
      <InterviewSettingsFields value={{ followNewQuestions: true, openingMode: 'owner' }} onChange={jest.fn()} />,
    );
    expect(screen.getByLabelText('Question growth threshold (%)')).toBeInTheDocument();

    rerender(<InterviewSettingsFields value={{ showFidelityResults: true }} onChange={jest.fn()} />);
    expect(indented(screen.getByLabelText('Smallest group shown in “How well AIs predicted people”'))).not.toBeNull();
  });

  it('keeps every hidden setting’s stored value when another setting changes', () => {
    const hidden = {
      openingMode: 'owner',
      openingPrompt: 'What should change?',
      autoRegenerate: true,
      allowManualRefresh: false,
      researchDetail: 'full',
      keepDraftTextForAdmins: true,
      followNewQuestions: false,
      questionGrowthPercent: 35,
      joinMatchingGroups: false,
      groupSuggestionData: ['town'],
      showFidelityResults: false,
      fidelityMinimumPeople: 10,
    };
    const onChange = jest.fn();
    render(<InterviewSettingsFields value={hidden} onChange={onChange} />);
    for (const label of [
      'Regenerate opening when the question bank grows',
      'Allow admins to regenerate the opening',
      'Keep AI draft text for admins',
      'Question growth threshold (%)',
      'Town or city',
      'Smallest group shown in “How well AIs predicted people”',
    ]) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText('Interview steering prompt'), { target: { value: 'Listen first.' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ ...hidden, steeringPrompt: 'Listen first.' }));
  });
});
