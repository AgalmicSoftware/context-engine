import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { copyText } from '../../../utilities/ui/copyText';
import { AI_COST_HASH, AiCostCalculator } from './AiCostCalculator';
import type { SetupDraft } from './setupSectionTypes';

const draft: SetupDraft = {
  ai: {
    models: {
      fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
      thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' },
    },
  },
  sessionAgent: true,
};

const onChange = jest.fn();
jest.mock('../../../utilities/ui/copyText', () => ({ copyText: jest.fn(async () => true) }));

const total = () => screen.getByTestId('ce-ai-cost-total').textContent;

describe('AiCostCalculator', () => {
  afterEach(() => {
    window.history.replaceState(null, '', window.location.pathname);
    jest.clearAllMocks();
  });

  it('opens from its button and prices the models chosen on the page', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    expect(screen.queryByTestId('ce-ai-cost-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByTestId('ce-ai-cost-line-fast')).toHaveTextContent('z-ai/glm-5.3');
    expect(screen.getByTestId('ce-ai-cost-line-thinking')).toHaveTextContent('z-ai/glm-5.4');
    // The Session Agent is on and not on Cloudflare, so it answers with the everyday model.
    expect(screen.getByTestId('ce-ai-cost-line-sessionAgent')).toHaveTextContent('z-ai/glm-5.3');
    // Voice interviews are on for the session, so they are counted until unticked.
    expect(screen.getByTestId('ce-ai-cost-voice')).toBeChecked();
    expect(screen.getByTestId('ce-ai-cost-line-voice')).toHaveTextContent('$13');
    expect(total()).toMatch(/About \$\d/);
    fireEvent.click(screen.getByTestId('ce-ai-cost-voice'));
    expect(screen.queryByTestId('ce-ai-cost-line-voice')).toBeNull();
  });

  it('follows the number of people and the voice interview minutes', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    const before = total();
    fireEvent.change(screen.getByTestId('ce-ai-cost-participants'), { target: { value: '500' } });
    expect(total()).not.toBe(before);
    fireEvent.change(screen.getByTestId('ce-ai-cost-minutes'), { target: { value: '10' } });
    // The plus and minus buttons move it five minutes at a time.
    fireEvent.click(screen.getByRole('button', { name: 'More minutes' }));
    fireEvent.click(screen.getByRole('button', { name: 'More minutes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fewer minutes' }));
    fireEvent.change(screen.getByTestId('ce-ai-cost-minutes'), { target: { value: '20' } });
    // 500 people for 20 minutes at $0.05 a minute.
    expect(screen.getByTestId('ce-ai-cost-line-voice')).toHaveTextContent('gpt-live-1.1');
    expect(screen.getByTestId('ce-ai-cost-line-voice')).toHaveTextContent('$500');
  });

  it('says when a chosen model has no list price', () => {
    const custom = { ai: { models: { fast: { provider: 'openrouter', model: 'someone/else' }, thinking: {} } } };
    render(<AiCostCalculator draft={custom} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByTestId('ce-ai-cost-line-fast')).toHaveTextContent('no list price');
    // The total names what it leaves out, so it never passes for the whole.
    expect(total()).toMatch(/About \$[\d.]+ \+ Everyday, Thinking, Session Agent \(no list price\) for this session/);
  });

  it('names a voice model with no per-minute price in the total', () => {
    const realtime = { ...draft, interviewMode: { realtimeModel: 'gpt-realtime-2.1' } };
    render(<AiCostCalculator draft={realtime} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByTestId('ce-ai-cost-line-voice')).toHaveTextContent('no list price');
    expect(total()).toContain('+ Voice interview (no list price)');
    fireEvent.click(screen.getByTestId('ce-ai-cost-voice'));
    expect(total()).not.toContain('no list price');
  });

  it('opens from its own address and clears it on close', () => {
    window.history.replaceState(null, '', `${window.location.pathname}${AI_COST_HASH}`);
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    expect(screen.getByTestId('ce-ai-cost-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.hash).toBe('');
  });

  it('changes the page’s model from a row, and says what each model is for', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByLabelText('Thinking model')).toHaveAccessibleDescription(/builds the results/);
    expect(screen.getByRole('button', { name: 'About Everyday' })).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('ce-ai-cost-model-thinking'), {
      target: { value: 'deepseek/deepseek-v4-pro' },
    });
    expect(onChange).toHaveBeenCalledWith(['ai', 'models', 'thinking', 'model'], 'deepseek/deepseek-v4-pro');
  });

  it('prices the Session Agent by questions each, or leaves it out', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    const line = () => screen.getByTestId('ce-ai-cost-line-sessionAgent').textContent;
    const half = line();
    expect(screen.getByTestId('ce-ai-cost-questions')).toHaveValue(0.5);
    fireEvent.click(screen.getByRole('button', { name: 'More questions' }));
    expect(screen.getByTestId('ce-ai-cost-questions')).toHaveValue(1);
    expect(line()).not.toBe(half);
    fireEvent.click(screen.getByTestId('ce-ai-cost-agent'));
    expect(screen.queryByTestId('ce-ai-cost-line-sessionAgent')).toBeNull();
    expect(screen.queryByTestId('ce-ai-cost-questions')).toBeNull();
  });

  it('offers no Session Agent line where the session has none', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.queryByTestId('ce-ai-cost-agent')).toBeNull();
    expect(screen.queryByTestId('ce-ai-cost-line-sessionAgent')).toBeNull();
  });

  it('shares an estimate as a link that carries its inputs', async () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    fireEvent.change(screen.getByTestId('ce-ai-cost-participants'), { target: { value: '120' } });
    fireEvent.click(screen.getByTestId('ce-ai-cost-share'));
    expect(await screen.findByText(/Link copied/)).toBeInTheDocument();
    expect(copyText).toHaveBeenCalledWith(
      `${window.location.origin}${window.location.pathname}#ai-cost&p=120&a=40&v=5&q=0.5&m=1&fast=openrouter%3Az-ai%2Fglm-5.3&thinking=openrouter%3Az-ai%2Fglm-5.4&agent=openrouter%3Az-ai%2Fglm-5.3&effort=low&voice=gpt-live-1.1`,
    );
  });

  it('opens a shared estimate with its numbers and models, and leaves the page’s own as they are', () => {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}#ai-cost&p=120&a=25&v=15&q=2&fast=openai%3Agpt-6.1-terra&thinking=nobody%3Amade-up&agent=openai%3Agpt-6.1-sol&effort=high`,
    );
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    expect(screen.getByTestId('ce-ai-cost-participants')).toHaveValue(120);
    expect(screen.getByTestId('ce-ai-cost-answers')).toHaveValue(25);
    expect(screen.getByTestId('ce-ai-cost-minutes')).toHaveValue(15);
    expect(screen.getByTestId('ce-ai-cost-questions')).toHaveValue(2);
    // The estimate is priced with the sender's models and effort; a model no provider lists is ignored.
    expect(screen.getByTestId('ce-ai-cost-line-fast')).toHaveTextContent('OpenAI');
    expect(screen.getByTestId('ce-ai-cost-model-fast')).toHaveValue('gpt-6.1-terra');
    expect(screen.getByTestId('ce-ai-cost-model-thinking')).toHaveValue('z-ai/glm-5.4');
    const agent = screen.getByTestId('ce-ai-cost-model-sessionAgent') as HTMLSelectElement;
    expect(agent.options[agent.selectedIndex].text).toBe('gpt-6.1-sol');
    // 120 people × 2 questions on gpt-6.1-sol: 1.92M tokens in at $2 and 120k out at $10.
    expect(screen.getByTestId('ce-ai-cost-line-sessionAgent')).toHaveTextContent('$5.04');
    // Opening a link someone sent changes nothing on the page.
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.hash).toBe('');
  });

  it('adds Cloudflare hosting by the month and names each model’s provider', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByTestId('ce-ai-cost-part-hosting')).toHaveTextContent('$5');
    expect(screen.getByRole('button', { name: 'About Hosting' })).toBeInTheDocument();
    const one = total();
    fireEvent.click(screen.getByRole('button', { name: 'More months' }));
    // Folded, a part is one line: its name, what it holds and its sum.
    fireEvent.click(screen.getByRole('button', { name: 'Hide Hosting' }));
    expect(screen.getByTestId('ce-ai-cost-part-hosting')).toHaveTextContent('HostingMonths 2$10');
    expect(screen.queryByTestId('ce-ai-cost-months')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Participation' }));
    expect(screen.getByTestId('ce-ai-cost-part-participation')).toHaveTextContent(
      'ParticipationParticipants 50 · Answers each 40 · Voice interviews · Session Agent',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show Participation' }));
    expect(screen.getByTestId('ce-ai-cost-participants')).toHaveValue(50);
    expect(total()).not.toBe(one);
    expect(screen.getByTestId('ce-ai-cost-line-fast')).toHaveTextContent('OpenRouter');
    expect(screen.getByTestId('ce-ai-cost-line-sessionAgent')).toHaveTextContent('OpenRouter');
  });

  it('moves the Session Agent to Cloudflare’s model from its row', () => {
    render(<AiCostCalculator draft={draft} onChange={onChange} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    const agent = screen.getByTestId('ce-ai-cost-model-sessionAgent') as HTMLSelectElement;
    // The page's two models, then Cloudflare's.
    expect([...agent.options].map((option) => option.text)).toEqual(['z-ai/glm-5.3', 'z-ai/glm-5.4', 'glm-5.3']);
    fireEvent.change(agent, { target: { value: '2' } });
    expect(onChange.mock.calls[0][0]).toEqual(['ai', 'models']);
    expect(onChange.mock.calls[0][1]['session-agent']).toEqual({
      provider: 'workers-ai',
      model: '@cf/zai-org/glm-5.3',
    });
    // The thinking model is a choice of its own; the everyday model is stored as no choice.
    fireEvent.change(agent, { target: { value: '1' } });
    expect(onChange.mock.calls[1][1]['session-agent']).toEqual({ provider: 'openrouter', model: 'z-ai/glm-5.4' });
    fireEvent.change(agent, { target: { value: '0' } });
    expect(onChange.mock.calls[2][1]).not.toHaveProperty('session-agent');
  });
});
