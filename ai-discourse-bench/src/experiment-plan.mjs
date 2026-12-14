import { DEFAULT_MAX_ATTEMPTS } from './config.mjs';
import { buildQuestionPrompt } from './normalize.mjs';
import { hashJson } from './provenance.mjs';

const round = (value, digits = 4) => Number(value.toFixed(digits));
const estimateTokens = (text) => Math.ceil(String(text || '').length / 4);

export const assertWithinEstimatedCostBudget = (plan, maxEstimatedCostUsd) => {
  const limit = Number(maxEstimatedCostUsd);
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new Error('OpenRouter estimated-cost ceiling must be a positive number');
  }
  const estimatedCostUsd = plan?.estimatedCostWithRetriesUsd ?? plan?.estimatedCostUsd;
  if (!Number.isFinite(estimatedCostUsd)) {
    throw new Error('OpenRouter run has unknown estimated cost; add current roster pricing before running');
  }
  if (estimatedCostUsd > limit) {
    throw new Error(`OpenRouter estimated cost $${estimatedCostUsd} including retries exceeds the $${limit} ceiling`);
  }
  return { estimatedCostUsd, maxEstimatedCostUsd: limit };
};

const providerReadiness = (provider, env) => {
  if (provider === 'mock') return { configured: true, requirement: 'none' };
  if (provider === 'local') {
    return {
      configured: true,
      requirement: 'OpenAI-compatible local server must be running',
      endpoint: env.AIDB_LOCAL_BASE_URL || env.OPENAI_BASE_URL || 'http://127.0.0.1:8000/v1',
    };
  }
  return {
    configured: Boolean(env.OPENROUTER_API_KEY),
    requirement: 'OPENROUTER_API_KEY',
    endpoint: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
  };
};

export const buildExperimentPlan = ({
  questionBank,
  modelRoster,
  mode = 'self',
  persona = null,
  providerOverride = '',
  repeats = 10,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  pendingTasks,
  env = process.env,
}) => {
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new Error('maxAttempts must be a positive integer');
  // On resume the runner supplies exactly the tasks that failed its reuse check.
  const pending = new Map();
  for (const { modelEntry, question, polarity } of pendingTasks || []) {
    const model = pending.get(modelEntry.id) || { calls: 0, tokens: 0 };
    model.calls++;
    model.tokens += estimateTokens(buildQuestionPrompt({ question, mode, persona, polarity }));
    pending.set(modelEntry.id, model);
  }
  const prompts = (questionBank.questions || []).flatMap((question) => (
    ['canonical', 'reversed'].map((polarity) => buildQuestionPrompt({ question, mode, persona, polarity }))
  ));
  const inputTokensPerRepeat = prompts.reduce((sum, prompt) => sum + estimateTokens(prompt), 0);
  const models = (modelRoster.models || []).map((model) => {
    const provider = providerOverride || model.provider;
    const calls = pendingTasks ? pending.get(model.id)?.calls || 0 : prompts.length * repeats;
    const structuredOutput = model.structuredOutput || 'auto';
    const maxCalls = calls * maxAttempts;
    // Each concurrent task can already be in flight when the provider
    // rejects the schema. Later retries use the cached capability.
    const maxHttpRequests = provider === 'mock' ? 0 : maxCalls + (structuredOutput === 'auto' ? calls : 0);
    const estimatedInputTokens = pendingTasks ? pending.get(model.id)?.tokens || 0 : inputTokensPerRepeat * repeats;
    const estimatedOutputTokens = calls * Number(model.maxTokens ?? 220);
    const inputRate = Number(model.pricing?.inputPerMillion);
    const outputRate = Number(model.pricing?.outputPerMillion);
    const cost = calls === 0 ? 0 : Number.isFinite(inputRate) && Number.isFinite(outputRate)
      ? (estimatedInputTokens * inputRate + estimatedOutputTokens * outputRate) / 1_000_000
      : null;
    return {
      id: model.id,
      model: model.model,
      provider,
      calls,
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedCostUsd: cost === null ? null : round(cost, 6),
      estimatedCostWithRetriesUsd: cost === null ? null : round(cost * maxAttempts, 6),
      maxCalls,
      maxHttpRequests,
      structuredOutput,
      providerRouting: model.providerRouting || null,
      readiness: providerReadiness(provider, env),
      provenance: model.provenance || {},
    };
  });
  return {
    schemaVersion: 1,
    kind: 'ai_discourse_bench_experiment_plan',
    benchmarkId: questionBank.benchmarkId,
    questionBankHash: hashJson(questionBank),
    modelRosterHash: hashJson(modelRoster),
    mode,
    personaId: persona?.id || null,
    questions: questionBank.questions?.length || 0,
    repeatsPerPolarity: repeats,
    polarities: 2,
    maxAttempts,
    maxCalls: models.reduce((sum, model) => sum + model.maxCalls, 0),
    maxHttpRequests: models.reduce((sum, model) => sum + model.maxHttpRequests, 0),
    estimatedCostWithRetriesUsd: models.every((model) => model.estimatedCostWithRetriesUsd !== null)
      ? round(models.reduce((sum, model) => sum + model.estimatedCostWithRetriesUsd, 0), 6)
      : null,
    totalCalls: models.reduce((sum, model) => sum + model.calls, 0),
    estimatedInputTokens: models.reduce((sum, model) => sum + model.estimatedInputTokens, 0),
    estimatedOutputTokens: models.reduce((sum, model) => sum + model.estimatedOutputTokens, 0),
    estimatedCostUsd: models.every((model) => model.estimatedCostUsd !== null)
      ? round(models.reduce((sum, model) => sum + model.estimatedCostUsd, 0), 6)
      : null,
    models,
    artifacts: ['run JSON', 'checkpoint JSONL', 'model roster', 'report JSON', 'report HTML'],
    caveat: 'maxCalls counts logical attempts. maxHttpRequests includes automatic fallback. Token costs assume four characters per token and exclude rejected format probes. Provider billing is authoritative.',
  };
};
