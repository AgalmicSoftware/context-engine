import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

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

const total = () => screen.getByTestId('ce-ai-cost-total').textContent;

describe('AiCostCalculator', () => {
  afterEach(() => window.history.replaceState(null, '', window.location.pathname));

  it('opens from its button and prices the models chosen on the page', () => {
    render(<AiCostCalculator draft={draft} sessionAgent />);
    expect(screen.queryByTestId('ce-ai-cost-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByTestId('ce-ai-cost-line-fast')).toHaveTextContent('z-ai/glm-5.3');
    expect(screen.getByTestId('ce-ai-cost-line-thinking')).toHaveTextContent('z-ai/glm-5.4');
    // The Session Agent is on and not on Cloudflare, so it answers with the everyday model.
    expect(screen.getByTestId('ce-ai-cost-line-sessionAgent')).toHaveTextContent('z-ai/glm-5.3');
    expect(screen.queryByTestId('ce-ai-cost-line-voice')).toBeNull();
    expect(total()).toMatch(/About \$\d/);
  });

  it('follows the number of people and the voice interview minutes', () => {
    render(<AiCostCalculator draft={draft} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    const before = total();
    fireEvent.change(screen.getByTestId('ce-ai-cost-participants'), { target: { value: '500' } });
    expect(total()).not.toBe(before);
    fireEvent.click(screen.getByTestId('ce-ai-cost-voice'));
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
    render(<AiCostCalculator draft={custom} sessionAgent />);
    fireEvent.click(screen.getByTestId('ce-ai-cost-open'));
    expect(screen.getByTestId('ce-ai-cost-line-fast')).toHaveTextContent('no list price');
    expect(screen.getByTestId('ce-ai-cost-dialog')).toHaveTextContent('left out of the total');
  });

  it('opens from its own address and clears it on close', () => {
    window.history.replaceState(null, '', `${window.location.pathname}${AI_COST_HASH}`);
    render(<AiCostCalculator draft={draft} sessionAgent />);
    expect(screen.getByTestId('ce-ai-cost-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.hash).toBe('');
  });
});
