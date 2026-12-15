// A session's AI cost, estimated from list prices and typical use. Prices are
// the providers' public list prices on PRICES_READ_ON; USAGE is a working
// assumption about how much each task reads and writes, not a measurement.

export const PRICES_READ_ON = '2026-12-14';

/** US dollars per million tokens: [input, output]. */
const TEXT_PRICES: Record<string, Record<string, readonly [number, number]>> = {
  openai: {
    'gpt-6.1-terra': [1, 5],
    'gpt-6.1-sol': [2, 10],
    'gpt-6-luna': [0.1, 0.5],
    'gpt-6-astra': [10, 50],
  },
  anthropic: {
    'claude-haiku-5-5': [0.1, 0.5],
    'claude-sonnet-5-5': [2, 10],
    'claude-opus-5-5': [4, 20],
    'claude-fable-5-1': [10, 50],
  },
  openrouter: {
    'z-ai/glm-5.3': [0.07, 1.4],
    'z-ai/glm-5.4': [1.4, 4.4],
    'deepseek/deepseek-v4.1-flash': [0.05, 0.48],
    'deepseek/deepseek-v4-pro': [0.89, 1.51],
    'openai/gpt-oss-120b': [0.09, 0.36],
    'moonshotai/kimi-k3.1-pro': [0.23, 8.1],
    'openai/gpt-6.1-terra': [1, 5],
    'openai/gpt-6.1-sol': [2, 10],
    'anthropic/claude-sonnet-5.5': [2, 10],
    'anthropic/claude-opus-5.5': [4, 20],
  },
  'workers-ai': {
    '@cf/zai-org/glm-5.3': [1.4, 4.4],
  },
};

/**
 * US dollars per minute. The gpt-realtime models are listed by the token only, with no per-minute price or
 * tokens-a-minute figure, so a voice interview on one of them has no price here.
 */
const VOICE_PRICES: Record<string, number> = { 'gpt-live-1.1': 0.05, 'gpt-live-1': 0.05 };

// Tokens one call reads and writes, and how often it runs.
const USAGE = {
  questionGeneration: { input: 6000, output: 3000 },
  contextCard: { input: 4000, output: 300, sources: 5 },
  // One call a person: the question that opens their interview.
  interviewOpening: { input: 3000, output: 150 },
  // One call a person: what they said in an interview, or their own AI's prefill, turned into answers.
  interviewMap: { input: 4000, inputPerAnswer: 120, output: 300, outputPerAnswer: 80 },
  personalAnalysis: { input: 2000, inputPerAnswer: 150, output: 1200 },
  resultsBuild: { input: 3000, inputPerAnswer: 60, output: 6000, builds: 3 },
  sessionAgent: { input: 8000, output: 500, questionsPerPerson: 0.5 },
};

// A model that reasons longer writes more (its thinking is billed as output).
const EFFORT_OUTPUT: Record<string, number> = { low: 1, medium: 1.6, high: 2.5 };

export type AiCostModel = { provider: string; model: string };

export type AiCostInput = {
  participants: number;
  answersEach: number;
  fast: AiCostModel;
  thinking: AiCostModel;
  effort?: string;
  /** Left out when the Session Agent is off. */
  sessionAgent?: AiCostModel | null;
  /** Questions a person asks the Session Agent, on average; half a question when left out. */
  agentQuestionsEach?: number;
  /** The session offers interviews and prefill, which the thinking model turns into answers. */
  interviews?: boolean;
  /** Left out when voice interviews are off. */
  voice?: { model: string; minutesEach: number } | null;
};

export type AiCostLine = {
  use: 'fast' | 'thinking' | 'sessionAgent' | 'voice';
  model: string;
  /** Null when the model has no list price here. */
  cost: number | null;
};

export type AiCostEstimate = { lines: AiCostLine[]; total: number; perParticipant: number; unpriced: boolean };

const count = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

const textCost = ({ provider, model }: AiCostModel, input: number, output: number, effort = 'low') => {
  const price = TEXT_PRICES[provider]?.[model];
  if (!price) return null;
  return (input * price[0] + output * (EFFORT_OUTPUT[effort] || 1) * price[1]) / 1e6;
};

export const estimateAiCost = (input: AiCostInput): AiCostEstimate => {
  const people = count(input.participants);
  const answers = people * count(input.answersEach);
  const u = USAGE;

  const mapped = input.interviews ? 1 : 0;
  const fast = textCost(
    input.fast,
    u.contextCard.input * u.contextCard.sources + mapped * people * u.interviewOpening.input,
    u.contextCard.output * u.contextCard.sources + mapped * people * u.interviewOpening.output,
    input.effort,
  );
  const thinking = textCost(
    input.thinking,
    u.questionGeneration.input +
      people * u.personalAnalysis.input +
      answers * u.personalAnalysis.inputPerAnswer +
      u.resultsBuild.builds * (u.resultsBuild.input + answers * u.resultsBuild.inputPerAnswer) +
      mapped * (people * u.interviewMap.input + answers * u.interviewMap.inputPerAnswer),
    u.questionGeneration.output +
      people * u.personalAnalysis.output +
      u.resultsBuild.builds * u.resultsBuild.output +
      mapped * (people * u.interviewMap.output + answers * u.interviewMap.outputPerAnswer),
    input.effort,
  );
  const lines: AiCostLine[] = [
    { use: 'fast', model: input.fast.model, cost: fast },
    { use: 'thinking', model: input.thinking.model, cost: thinking },
  ];
  if (input.sessionAgent) {
    const asks = people * count(input.agentQuestionsEach ?? u.sessionAgent.questionsPerPerson);
    lines.push({
      use: 'sessionAgent',
      model: input.sessionAgent.model,
      cost: textCost(input.sessionAgent, asks * u.sessionAgent.input, asks * u.sessionAgent.output),
    });
  }
  if (input.voice) {
    const perMinute = VOICE_PRICES[input.voice.model];
    lines.push({
      use: 'voice',
      model: input.voice.model,
      cost: perMinute === undefined ? null : people * count(input.voice.minutesEach) * perMinute,
    });
  }
  const total = lines.reduce((sum, line) => sum + (line.cost || 0), 0);
  return {
    lines,
    total,
    perParticipant: people ? total / people : 0,
    unpriced: lines.some((line) => line.cost === null),
  };
};

/** "$4", "$0.08", "$1.20": whole dollars from $10 up, cents below. */
export const formatAiCost = (dollars: number): string => {
  if (dollars >= 10) return `$${Math.round(dollars)}`;
  if (dollars > 0 && dollars < 0.01) return '<$0.01';
  return `$${dollars.toFixed(2)}`;
};
