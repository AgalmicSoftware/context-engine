import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { SetupAiSection } from './SetupAiSection';
import type { SetupDraft, SetupMode } from './setupSectionTypes';

const draft: SetupDraft = {
  ai: {
    models: {
      fast: { provider: 'openai', model: 'gpt-5.6-terra' },
      thinking: { provider: 'openai', model: 'gpt-5.6-terra' },
    },
    reasoningEffort: 'medium',
  },
  questionsGenPrompt: 'Prefer concrete next steps.',
};

const renderAi = (mode: SetupMode) => {
  const onChange = jest.fn();
  render(<SetupAiSection draft={draft} onChange={onChange} mode={mode} open onToggle={() => {}} conflicts={[]} />);
  return onChange;
};

describe('SetupAiSection', () => {
  it('moves both models onto a newly chosen provider’s list', () => {
    const onChange = renderAi('create');
    fireEvent.change(screen.getByTestId('ce-setup-ai-provider'), { target: { value: 'anthropic' } });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models'], {
      fast: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
      thinking: { provider: 'anthropic', model: 'claude-opus-5-5' },
    });
    expect(screen.getByTestId('ce-setup-summary-ai')).toHaveTextContent('OpenAI gpt-5.6-terra · medium effort');
  });

  it('offers OpenRouter and moves both models onto its list', () => {
    const onChange = renderAi('create');
    for (const option of screen.getAllByRole('option', { name: 'OpenRouter' })) {
      expect(option).toBeEnabled();
    }
    fireEvent.change(screen.getByTestId('ce-setup-ai-provider'), { target: { value: 'openrouter' } });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models'], {
      fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
      thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' },
    });
  });

  it('shows what each use runs on before More is opened, each with its own "?"', () => {
    const onChange = jest.fn();
    render(
      <SetupAiSection
        draft={draft}
        onChange={onChange}
        mode="create"
        open={false}
        onToggle={() => {}}
        conflicts={[]}
      />,
    );
    for (const use of ['Everyday', 'Thinking', 'Transcription', 'Voice interview']) {
      expect(screen.getByRole('group', { name: use })).toBeVisible();
      expect(screen.getByRole('button', { name: `About ${use}` })).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Transcription model')).toHaveAccessibleDescription(/Transcription uses OpenAI\./);
  });

  it('offers the zero-data-retention choice only where OpenRouter is used on a Session Worker, ticked by default', () => {
    const renderWith = (ai: SetupDraft['ai'], workerHosted = true) => {
      cleanup();
      const onChange = jest.fn();
      render(
        <SetupAiSection
          draft={{ ...draft, ai }}
          onChange={onChange}
          mode="create"
          open
          onToggle={() => {}}
          conflicts={[]}
          workerHosted={workerHosted}
        />,
      );
      return onChange;
    };
    const openai = { provider: 'openai', model: 'gpt-6.1-sol' };
    const router = { provider: 'openrouter', model: 'z-ai/glm-5.3' };
    renderWith({ models: { fast: openai, thinking: openai } });
    expect(screen.queryByTestId('ce-setup-ai-openrouter-zdr')).toBeNull();
    renderWith({ models: { fast: router, thinking: openai } }, false);
    expect(screen.queryByTestId('ce-setup-ai-openrouter-zdr')).toBeNull();
    // Any use on OpenRouter shows it, the Session Agent's own model included.
    renderWith({ models: { fast: openai, thinking: openai, 'session-agent': router } });
    expect(screen.getByTestId('ce-setup-ai-openrouter-zdr')).toBeChecked();
    const onChange = renderWith({ models: { fast: router, thinking: openai } });
    fireEvent.click(screen.getByTestId('ce-setup-ai-openrouter-zdr'));
    expect(onChange).toHaveBeenCalledWith(['ai', 'openrouterZdr'], 'off');
    const back = renderWith({ models: { fast: router, thinking: openai }, openrouterZdr: 'off' });
    expect(screen.getByTestId('ce-setup-ai-openrouter-zdr')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('ce-setup-ai-openrouter-zdr'));
    expect(back).toHaveBeenCalledWith(['ai', 'openrouterZdr'], 'only');
  });

  it('offers the Analysis card on a Session Worker, ticked unless turned off, with what it does behind its "?"', () => {
    const renderCard = (extra: SetupDraft, workerHosted: boolean) => {
      cleanup();
      const onChange = jest.fn();
      render(
        <SetupAiSection
          draft={{ ...draft, ...extra }}
          onChange={onChange}
          mode="create"
          open
          onToggle={() => {}}
          conflicts={[]}
          workerHosted={workerHosted}
        />,
      );
      return onChange;
    };
    // A new session's draft has it on; turning it off says so on the closed section too.
    const onChange = renderCard({ analysisCardEnabled: true }, true);
    const box = screen.getByLabelText('Analysis card');
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription(/two-page picture card.*OpenAI key.*Existing cards are hidden/);
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(['analysisCardEnabled'], false);
    renderCard({ analysisCardEnabled: false }, true);
    expect(screen.getByLabelText('Analysis card')).not.toBeChecked();
    expect(screen.getByTestId('ce-setup-summary-ai')).toHaveTextContent('Analysis card off');
    // An on-chain session keeps no such setting.
    renderCard({ analysisCardEnabled: true }, false);
    expect(screen.queryByLabelText('Analysis card')).not.toBeInTheDocument();
  });

  describe('Session Agent on Cloudflare', () => {
    const agent = { audiences: [] };
    const cloudflare = { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' };
    const ai = draft.ai as { models: Record<string, unknown> };
    const renderAgent = (extra: SetupDraft) => {
      const onChange = jest.fn();
      render(
        <SetupAiSection
          draft={{ ...draft, ...extra }}
          onChange={onChange}
          mode="create"
          open
          onToggle={() => {}}
          conflicts={[]}
          sessionAgent={<div />}
        />,
      );
      return onChange;
    };

    it('offers it only while the Session Agent is on, on the everyday provider by default', () => {
      renderAgent({ sessionAgent: null });
      expect(screen.queryByTestId('ce-ai-session-agent-provider')).not.toBeInTheDocument();
      cleanup();
      const onChange = renderAgent({ sessionAgent: agent });
      const provider = screen.getByTestId('ce-ai-session-agent-provider');
      expect(provider).toHaveValue('openai');
      expect(provider).toHaveAccessibleDescription(/billed to that account, with no key to add/);
      fireEvent.change(provider, { target: { value: 'cloudflare' } });
      expect(onChange).toHaveBeenCalledWith(['ai', 'models'], { ...ai.models, 'session-agent': cloudflare });
    });

    it('choosing the everyday provider again takes the Session Agent off Cloudflare', () => {
      const onChange = renderAgent({
        sessionAgent: agent,
        ai: { ...ai, models: { ...ai.models, 'session-agent': cloudflare } },
      });
      const provider = screen.getByTestId('ce-ai-session-agent-provider');
      expect(provider).toHaveValue('cloudflare');
      expect(screen.getByRole('group', { name: 'Session Agent' })).toHaveTextContent('glm-5.3');
      fireEvent.change(provider, { target: { value: 'openai' } });
      expect(onChange).toHaveBeenCalledWith(['ai', 'models'], ai.models);
    });
  });
});
