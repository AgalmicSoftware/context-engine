import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { AiUseTable } from './AiUseTable';
import type { SetupDraft } from './setupSectionTypes';

const models = {
  fast: { provider: 'openai', model: 'gpt-6.1-terra' },
  thinking: { provider: 'openai', model: 'gpt-6.1-sol' },
};

const renderTable = (draft: SetupDraft, sessionAgent = false) => {
  const onChange = jest.fn();
  render(<AiUseTable draft={draft} onChange={onChange} sessionAgent={sessionAgent} />);
  return onChange;
};

describe('AiUseTable', () => {
  it('moves the thinking model along with the everyday one while they share a provider', () => {
    const onChange = renderTable({ ai: { models } });
    fireEvent.change(screen.getByTestId('ce-setup-ai-provider'), { target: { value: 'openrouter' } });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models'], {
      fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
      thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' },
    });
  });

  it('gives each text model its own provider', () => {
    const onChange = renderTable({ ai: { models } });
    fireEvent.change(screen.getByTestId('ce-setup-ai-thinking-provider'), { target: { value: 'anthropic' } });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models'], {
      fast: models.fast,
      thinking: { provider: 'anthropic', model: 'claude-opus-5-5' },
    });
  });

  it('leaves the thinking model alone once the two providers differ', () => {
    const split = { fast: models.fast, thinking: { provider: 'anthropic', model: 'claude-opus-5-5' } };
    const onChange = renderTable({ ai: { models: split } });
    fireEvent.change(screen.getByTestId('ce-setup-ai-provider'), { target: { value: 'openrouter' } });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models'], {
      fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
      thinking: split.thinking,
    });
  });

  it('puts the Session Agent on Cloudflare or back on the everyday model', () => {
    const onChange = renderTable({ ai: { models } }, true);
    const agent = screen.getByTestId('ce-ai-session-agent-provider') as HTMLSelectElement;
    expect(agent.value).toBe('openai');
    // Without a choice of its own it shows the everyday model.
    expect(screen.getByTestId('ce-setup-ai-agent')).toHaveValue(models.fast.model);
    fireEvent.change(agent, { target: { value: 'cloudflare' } });
    const next = onChange.mock.calls[0][1];
    expect(next['session-agent']).toEqual({ provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' });
    expect(next.fast).toEqual(models.fast);
  });

  // Everyday on OpenRouter, Thinking on OpenAI.
  const mixed = {
    fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
    thinking: { provider: 'openai', model: 'gpt-6.1-sol' },
  };

  it('gives the Session Agent a provider and model of its own', () => {
    const onChange = renderTable({ ai: { models: mixed } }, true);
    // OpenAI starts on the page's OpenAI model.
    fireEvent.change(screen.getByTestId('ce-ai-session-agent-provider'), { target: { value: 'openai' } });
    expect(onChange.mock.calls[0][1]['session-agent']).toEqual(mixed.thinking);
    // A provider the page doesn't use starts on its first everyday model.
    fireEvent.change(screen.getByTestId('ce-ai-session-agent-provider'), { target: { value: 'anthropic' } });
    expect(onChange.mock.calls[1][1]['session-agent']).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
    fireEvent.change(screen.getByTestId('ce-setup-ai-agent'), { target: { value: 'z-ai/glm-5.4' } });
    expect(onChange.mock.calls[2][1]['session-agent']).toEqual({ provider: 'openrouter', model: 'z-ai/glm-5.4' });
  });

  it('shows the Session Agent’s own model and stores none for the everyday one', () => {
    const own = { ...mixed, 'session-agent': mixed.thinking };
    const onChange = renderTable({ ai: { models: own } }, true);
    expect(screen.getByTestId('ce-ai-session-agent-provider')).toHaveValue('openai');
    expect(screen.getByTestId('ce-setup-ai-agent')).toHaveValue(mixed.thinking.model);
    fireEvent.change(screen.getByTestId('ce-ai-session-agent-provider'), { target: { value: 'openrouter' } });
    expect(onChange.mock.calls[0][1]).not.toHaveProperty('session-agent');
  });

  it('shows the Session Agent row only while the agent is on', () => {
    renderTable({ ai: { models } });
    expect(screen.queryByTestId('ce-ai-session-agent-provider')).toBeNull();
  });

  it('saves the transcription model on OpenAI', () => {
    const onChange = renderTable({ ai: { models } });
    fireEvent.change(screen.getByTestId('ce-setup-ai-transcription'), { target: { value: 'whisper-1' } });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models', 'transcription'], {
      provider: 'openai',
      model: 'whisper-1',
    });
  });

  it('edits only the participant voice model in AI and identifies the default', () => {
    const onChange = renderTable({ ai: { models }, interviewMode: { openingMode: 'owner' } });
    const picker = screen.getByRole('combobox', { name: 'Interview voice model' });
    expect(picker).toHaveValue('gpt-live-1.1');
    expect(picker).toHaveAccessibleDescription(/participant/i);
    expect(picker).toHaveDisplayValue('gpt-live-1.1 (default)');
    fireEvent.change(picker, { target: { value: 'gpt-realtime-2.1' } });
    expect(onChange).toHaveBeenCalledWith(['interviewMode', 'realtimeModel'], 'gpt-realtime-2.1');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('names the voice interview model, and drops the row when interviews are off', () => {
    const { unmount } = render(
      <AiUseTable
        draft={{ ai: { models }, interviewMode: { realtimeModel: 'gpt-realtime-2.1' } }}
        onChange={jest.fn()}
      />,
    );
    expect(screen.getByTestId('ce-setup-ai-uses')).toHaveTextContent('gpt-realtime-2.1');
    unmount();
    renderTable({ ai: { models }, interviewModeEnabled: false });
    expect(screen.getByTestId('ce-setup-ai-uses')).not.toHaveTextContent('Voice interview');
  });
});
