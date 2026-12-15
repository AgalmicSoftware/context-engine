import { AI_MODEL_OPTIONS } from '../../components/Sessions/sessionWizardAiConfig';
import { estimateAiCost, formatAiCost } from './aiCostEstimate';

const openrouter = {
  participants: 50,
  answersEach: 40,
  fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
  thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' },
};

describe('estimateAiCost', () => {
  it('prices every listed text model', () => {
    for (const provider of ['openai', 'anthropic', 'openrouter'] as const) {
      for (const role of ['fast', 'thinking'] as const) {
        for (const model of AI_MODEL_OPTIONS[provider][role]) {
          const { unpriced } = estimateAiCost({ ...openrouter, [role]: { provider, model } });
          expect([provider, model, unpriced]).toEqual([provider, model, false]);
        }
      }
    }
  });

  it('adds up the lines and divides by the participants', () => {
    const estimate = estimateAiCost(openrouter);
    // Everyday: 5 context cards; 20,000 tokens in and 1,500 out.
    expect(estimate.lines[0].cost).toBeCloseTo((20_000 * 0.07 + 1_500 * 1.4) / 1e6, 6);
    // Thinking: question generation, 50 analyses and 3 results builds.
    expect(estimate.lines[1].cost).toBeCloseTo((775_000 * 1.4 + 81_000 * 4.4) / 1e6, 6);
    expect(estimate.total).toBeCloseTo(estimate.lines[0].cost! + estimate.lines[1].cost!, 9);
    expect(estimate.perParticipant).toBeCloseTo(estimate.total / 50, 9);
  });

  it('grows with participants, answers and effort', () => {
    const base = estimateAiCost(openrouter).total;
    expect(estimateAiCost({ ...openrouter, participants: 100 }).total).toBeGreaterThan(base);
    expect(estimateAiCost({ ...openrouter, answersEach: 80 }).total).toBeGreaterThan(base);
    expect(estimateAiCost({ ...openrouter, effort: 'high' }).total).toBeGreaterThan(base);
  });

  it('adds one answer-fitting call a person where the session offers interviews', () => {
    const estimate = estimateAiCost({ ...openrouter, interviews: true });
    // 50 people: 4,000 + 40 × 120 tokens in and 300 + 40 × 80 out each, on the thinking model.
    expect(estimate.lines[1].cost).toBeCloseTo(((775_000 + 440_000) * 1.4 + (81_000 + 175_000) * 4.4) / 1e6, 6);
    // And one interview opening a person on the everyday model: 3,000 tokens in and 150 out each.
    expect(estimate.lines[0].cost).toBeCloseTo(((20_000 + 150_000) * 0.07 + (1_500 + 7_500) * 1.4) / 1e6, 6);
  });

  it('adds the Session Agent and voice interviews only when they are on', () => {
    const estimate = estimateAiCost({
      ...openrouter,
      sessionAgent: { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' },
      voice: { model: 'gpt-live-1.1', minutesEach: 10 },
    });
    expect(estimate.lines.map((line) => line.use)).toEqual(['fast', 'thinking', 'sessionAgent', 'voice']);
    expect(estimate.lines[2].cost).toBeCloseTo((25 * 8000 * 1.4 + 25 * 500 * 4.4) / 1e6, 6);
    expect(estimate.lines[3].cost).toBeCloseTo(50 * 10 * 0.05, 9);
    const five = estimateAiCost({ ...openrouter, sessionAgent: openrouter.fast, agentQuestionsEach: 5 });
    expect(five.lines[2].cost).toBeCloseTo((250 * 8000 * 0.07 + 250 * 500 * 1.4) / 1e6, 6);
  });

  it('says so when a model has no list price, and leaves it out of the total', () => {
    const estimate = estimateAiCost({
      ...openrouter,
      thinking: { provider: 'openrouter', model: 'someone/custom-model' },
      voice: { model: 'gpt-realtime-2.1', minutesEach: 10 },
    });
    expect(estimate.unpriced).toBe(true);
    expect(estimate.lines[1].cost).toBeNull();
    expect(estimate.total).toBeCloseTo(estimate.lines[0].cost!, 9);
  });

  it('is zero for an empty session', () => {
    expect(estimateAiCost({ ...openrouter, participants: 0 }).perParticipant).toBe(0);
    expect(estimateAiCost({ ...openrouter, participants: Number.NaN }).total).toBeGreaterThanOrEqual(0);
  });
});

describe('formatAiCost', () => {
  it('rounds to whole dollars from $10 and to cents below', () => {
    expect(formatAiCost(42.4)).toBe('$42');
    expect(formatAiCost(3.456)).toBe('$3.46');
    expect(formatAiCost(0.004)).toBe('<$0.01');
    expect(formatAiCost(0)).toBe('$0.00');
  });
});
