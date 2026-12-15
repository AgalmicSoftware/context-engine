import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { SESSION_AGENT_DEFAULT_INSTRUCTIONS } from '@ce-shared/sessionAgent.mjs';
import SetupSessionAgent, { describeSessionAgentProblem } from './SetupSessionAgent';

const GROUPS = [
  { groupId: 'salon', label: 'Salon' },
  { groupId: 'hosts', label: 'Hosts' },
];
const CONTRACT = `0x${'5b'.repeat(20)}`;
const everyone = {
  who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] },
  answers: 'general',
};

// Keeps the setting as a page's draft does, so each change builds on the last.
const renderAgent = ({
  value = null,
  sbtChainId = 0,
  answeredOnlySupported,
}: { value?: unknown; sbtChainId?: number; answeredOnlySupported?: boolean } = {}) => {
  const changes: unknown[] = [];
  const Page = () => {
    const [setting, setSetting] = useState<unknown>(value);
    return (
      <SetupSessionAgent
        value={setting}
        groups={GROUPS}
        sbtChainId={sbtChainId}
        answeredOnlySupported={answeredOnlySupported}
        onChange={(next) => {
          changes.push(next);
          setSetting(next);
        }}
      />
    );
  };
  render(<Page />);
  return () => changes.at(-1);
};

describe('SetupSessionAgent', () => {
  it.each(['general', 'detailed'] as const)(
    'previews the %s override with the effective rules and fallback',
    (style) => {
      renderAgent({ value: { audiences: [everyone], instructions: { [style]: 'Be brief.' } } });
      const input = screen.getByTestId(`ce-setup-session-agent-${style}`);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`Preview ${style} instructions`, 'i') }));
      expect(input).toHaveValue('Be brief.');
      const rules = screen.getByText(/These rules always apply/);
      expect(input.compareDocumentPosition(rules)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(rules).toHaveTextContent('this session does not record chats');
      fireEvent.click(screen.getByTestId('ce-setup-session-agent-record-chats'));
      expect(rules).toHaveTextContent('this session stores a chat');
      fireEvent.change(input, { target: { value: '' } });
      expect(screen.getByText(SESSION_AGENT_DEFAULT_INSTRUCTIONS[style])).toBeInTheDocument();
    },
  );

  it('is off until turned on, then lets everyone signed in ask for General answers', () => {
    const last = renderAgent();
    expect(screen.getByTestId('ce-setup-session-agent')).not.toBeChecked();
    expect(screen.queryByTestId('ce-setup-session-agent-audience-0')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-setup-session-agent'));
    expect(last()).toEqual({ audiences: [everyone] });
    expect(screen.getByTestId('ce-setup-session-agent-0-answers')).toHaveValue('general');
    // Each style's instructions start as its default.
    const detailed = screen.getByTestId('ce-setup-session-agent-detailed');
    expect(detailed).toHaveValue(SESSION_AGENT_DEFAULT_INSTRUCTIONS.detailed);
    // The session's settings are public, and the "?" says so for what an admin writes here.
    expect(detailed).toHaveAccessibleDescription(expect.stringContaining('these instructions can be read by anyone'));
    fireEvent.click(screen.getByTestId('ce-setup-session-agent'));
    expect(last()).toBeNull();
  });

  it('puts a new audience first, for the groups an admin ticks, with Detailed answers', () => {
    const last = renderAgent({ value: { audiences: [everyone] } });
    fireEvent.click(screen.getByTestId('ce-setup-session-agent-add'));
    // A rule naming no group can't be saved yet, and says so.
    expect(screen.getByTestId('ce-setup-session-agent-error')).toHaveTextContent(
      'Audience 1, rule 1, needs at least one group.',
    );
    const first = within(screen.getByTestId('ce-setup-session-agent-audience-0'));
    fireEvent.click(within(first.getByRole('group', { name: 'Audience 1, rule 1: groups' })).getByLabelText('Salon'));
    expect(last()).toEqual({
      audiences: [
        { who: { match: 'any', conditions: [{ kind: 'worker_group', groupIds: ['salon'] }] }, answers: 'detailed' },
        everyone,
      ],
    });
    expect(screen.queryByTestId('ce-setup-session-agent-error')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move audience 2 up' }));
    expect((last() as { audiences: unknown[] }).audiences[0]).toEqual(everyone);
  });

  it('asks whether people must meet any or every rule once an audience has two', () => {
    const last = renderAgent({ value: { audiences: [everyone] }, sbtChainId: 84532 });
    expect(screen.queryByLabelText('Who')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule to audience 1' }));
    fireEvent.change(screen.getByTestId('ce-setup-session-agent-rule-0-1'), { target: { value: 'sbt_onchain' } });
    fireEvent.change(screen.getByLabelText('Audience 1, rule 2: SBT contract'), { target: { value: CONTRACT } });
    fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'all' } });
    expect(last()).toEqual({
      audiences: [
        {
          who: {
            match: 'all',
            conditions: [
              { kind: 'agent_grant_scope', scope: 'ai' },
              { kind: 'sbt_onchain', chainId: 84532, contract: CONTRACT, anyOrAll: 'any' },
            ],
          },
          answers: 'general',
        },
      ],
    });
  });

  it('offers SBT holders only on a session that checks SBTs', () => {
    renderAgent({ value: { audiences: [everyone] } });
    const kinds = within(screen.getByTestId('ce-setup-session-agent-rule-0-0')).getAllByRole('option');
    expect(kinds.map((option) => option.textContent)).toEqual(['Everyone signed in', 'Members of groups']);
  });

  it('leaves only admins able to ask when every audience is removed', () => {
    const last = renderAgent({ value: { audiences: [everyone] } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove audience 1' }));
    expect(last()).toEqual({ audiences: [] });
    expect(screen.getByText('Only admins may ask.')).toBeInTheDocument();
  });

  it('keeps an edited instruction with the setting', () => {
    const last = renderAgent({ value: { audiences: [everyone] } });
    fireEvent.change(screen.getByTestId('ce-setup-session-agent-general'), { target: { value: 'Be brief.' } });
    expect(last()).toEqual({ audiences: [everyone], instructions: { general: 'Be brief.' } });
  });

  it('skips thinly answered questions unless an admin turns that off, and says what off allows', () => {
    const last = renderAgent({ value: { audiences: [everyone] } });
    const skip = screen.getByRole('checkbox', { name: 'Skip questions with under 3 answers' });
    expect(skip).toBeChecked();
    expect(skip).toHaveAccessibleDescription(expect.stringContaining('one person’s answer can come back'));
    fireEvent.click(skip);
    expect(last()).toEqual({ audiences: [everyone], minAnswers: 1 });
    expect(skip).not.toBeChecked();
    // Off stays off through other edits.
    fireEvent.change(screen.getByTestId('ce-setup-session-agent-general'), { target: { value: 'Be brief.' } });
    expect(last()).toEqual({ audiences: [everyone], instructions: { general: 'Be brief.' }, minAnswers: 1 });
    fireEvent.click(skip);
    expect(last()).toEqual({ audiences: [everyone], instructions: { general: 'Be brief.' } });
  });

  it('records chats only once an admin turns that on, and keeps the choice through other edits', () => {
    const last = renderAgent({ value: { audiences: [everyone] } });
    const record = screen.getByRole('checkbox', { name: 'Record chats' });
    // Off to start: nothing asked or answered is kept.
    expect(record).not.toBeChecked();
    expect(record).toHaveAccessibleDescription(
      expect.stringContaining('A chat is kept when the person asking leaves it ticked'),
    );
    expect(record).toHaveAccessibleDescription(expect.stringContaining('stay until an admin clears them in Admin'));
    fireEvent.click(record);
    expect(last()).toEqual({ audiences: [everyone], history: true });
    expect(record).toBeChecked();
    fireEvent.change(screen.getByTestId('ce-setup-session-agent-general'), { target: { value: 'Be brief.' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Skip questions with under 3 answers' }));
    expect(last()).toEqual({
      audiences: [everyone],
      instructions: { general: 'Be brief.' },
      minAnswers: 1,
      history: true,
    });
    // Off is stored as nothing, and the setting still saves.
    fireEvent.click(record);
    expect(last()).toEqual({ audiences: [everyone], instructions: { general: 'Be brief.' }, minAnswers: 1 });
    expect(describeSessionAgentProblem({ audiences: [everyone], history: true })).toBe('');
  });

  it('lets people who aren’t signed in ask unless an admin turns that off, and says what it costs', () => {
    const last = renderAgent({ value: { audiences: [everyone] } });
    const anyone = screen.getByRole('checkbox', { name: 'Anyone can ask' });
    // On to start, stored as nothing.
    expect(anyone).toBeChecked();
    expect(anyone).toHaveAccessibleDescription(expect.stringContaining('They get General answers only.'));
    expect(anyone).toHaveAccessibleDescription(
      expect.stringContaining('At most 10 questions a day from one network address and 300 a day in all'),
    );
    fireEvent.click(anyone);
    expect(last()).toEqual({ audiences: [everyone], anyoneCanAsk: false });
    expect(anyone).not.toBeChecked();
    // Off stays off through other edits, and on again is stored as nothing.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Record chats' }));
    expect(last()).toEqual({ audiences: [everyone], history: true, anyoneCanAsk: false });
    fireEvent.click(anyone);
    expect(last()).toEqual({ audiences: [everyone], history: true });
    expect(describeSessionAgentProblem({ audiences: [everyone], anyoneCanAsk: false })).toBe('');
  });

  it('lets only people who have answered ask when an admin turns that on, and stores off as nothing', () => {
    const last = renderAgent({ value: { audiences: [everyone], anyoneCanAsk: false } });
    const answeredOnly = screen.getByRole('checkbox', { name: 'Only people who have answered can ask' });
    expect(answeredOnly).not.toBeChecked();
    expect(answeredOnly).toHaveAccessibleDescription(
      expect.stringContaining(
        'submitted at least one answer in this session can ask the Session Agent. Admins can always ask.',
      ),
    );
    fireEvent.click(answeredOnly);
    expect(last()).toEqual({ audiences: [everyone], anyoneCanAsk: false, askersMustHaveAnswered: true });
    expect(answeredOnly).toBeChecked();
    // No one signed out has answered, so that choice is put away while this is on, and kept as it was.
    expect(screen.queryByRole('checkbox', { name: 'Anyone can ask' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Record chats' }));
    expect(last()).toEqual({ audiences: [everyone], history: true, anyoneCanAsk: false, askersMustHaveAnswered: true });
    expect(describeSessionAgentProblem(last())).toBe('');
    fireEvent.click(answeredOnly);
    expect(last()).toEqual({ audiences: [everyone], history: true, anyoneCanAsk: false });
    expect(screen.getByRole('checkbox', { name: 'Anyone can ask' })).not.toBeChecked();
  });

  it('leaves the choice out where the Worker doesn’t take it', () => {
    renderAgent({ value: { audiences: [everyone] }, answeredOnlySupported: false });
    expect(screen.queryByRole('checkbox', { name: 'Only people who have answered can ask' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Anyone can ask' })).toBeChecked();
  });

  it('still shows the choice while it is on, so it can be turned off before the Worker is known', () => {
    const last = renderAgent({
      value: { audiences: [everyone], askersMustHaveAnswered: true },
      answeredOnlySupported: false,
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Only people who have answered can ask' }));
    expect(last()).toEqual({ audiences: [everyone] });
    expect(screen.queryByRole('checkbox', { name: 'Only people who have answered can ask' })).not.toBeInTheDocument();
  });

  it('names the number a stored rule holds, and returns to 3 when turned off and on again', () => {
    const last = renderAgent({ value: { audiences: [everyone], minAnswers: 2 } });
    const skip = screen.getByRole('checkbox', { name: 'Skip questions with under 2 answers' });
    expect(skip).toBeChecked();
    expect(skip).toHaveAccessibleDescription(expect.stringContaining('fewer than 2 members'));
    fireEvent.click(skip);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Skip questions with under 3 answers' }));
    expect(last()).toEqual({ audiences: [everyone] });
  });
});
