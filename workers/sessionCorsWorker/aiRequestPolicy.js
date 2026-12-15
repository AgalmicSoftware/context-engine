import { DEFAULT_AI_MODEL, GROUP_TRANSCRIPTION_MODEL, TRANSCRIPTION_FALLBACK_MODEL } from '../../shared/aiDefaults.mjs';
import { interviewMapOutputTokens } from '../../shared/aiModelFamily.mjs';
import { SESSION_AGENT_LIMITS } from '../../shared/sessionAgent.mjs';
import { isChatReasoningModel, usesOpenAiResponsesApi } from './aiModelParams.js';

const trim = (value) => typeof value === 'string' ? value.trim() : '';
const record = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const tasks = new Set(['generate', 'rewrite', 'summarize', 'rank', 'analysis', 'compare', 'categorize', 'interview-map', 'interview-opening', 'context-read', 'context-card', 'session-agent']);
const taskName = (payload) => tasks.has(payload?.taskType) ? payload.taskType : '';
// OpenAI's faster processing tiers, at about twice the price; `ai.serviceTier`
// picks one for a session's OpenAI text calls, and anything else is 'default'.
export const OPENAI_FAST_SERVICE_TIERS = Object.freeze(['priority', 'fast']);
export const SESSION_AI_SERVICE_TIERS = Object.freeze(['default', ...OPENAI_FAST_SERVICE_TIERS]);
// `ai.openrouterZdr`: whether OpenRouter may route only to providers with zero data retention.
export const OPENROUTER_ZDR_MODES = Object.freeze(['only', 'off']);
const modelEntry = (entry, provider, fallback = DEFAULT_AI_MODEL) => {
  const obj = record(entry);
  return {
    model: trim(obj.model || obj.name || obj.value || entry) || fallback,
    provider: (trim(obj.provider) || provider || 'openai').toLowerCase(),
  };
};

const configuredModels = (config, task) => {
  const ai = record(config?.ai);
  const models = record(ai.models);
  const providers = record(ai.modelProviders);
  const provider = trim(ai.mode || ai.provider).toLowerCase() || 'openai';
  const fallback = trim(ai.model) || DEFAULT_AI_MODEL;
  const fast = modelEntry(models.fast || models.default, trim(providers.fast || providers.default) || provider, fallback);
  const thinking = modelEntry(models.thinking || models.reasoning, trim(providers.thinking || providers.reasoning) || provider, fallback);
  const feature = task && models[task] ? modelEntry(models[task], trim(providers[task]) || provider, fallback) : null;
  return { fast, thinking, feature, ...(trim(ai.model) ? { default: modelEntry(ai.model, provider) } : {}) };
};

export const resolveSessionAiModel = (config, { taskType = '', modelType = 'fast' } = {}) => {
  const models = configuredModels(config, tasks.has(taskType) ? taskType : '');
  return models.feature || models[modelType === 'thinking' ? 'thinking' : 'fast'];
};

export const AI_MODEL_NOT_ALLOWED = Object.freeze({
  error: 'This model is not allowed on the session\'s AI key. Use the session model or your own key.',
  reason: 'ai_model_not_allowed',
});

export const isSessionTranscriptionModelAllowed = ({ config, provider, model, groupSpeakerLabels = false }) => {
  const ai = record(config?.ai);
  const entry = record(ai.models?.transcription || ai.transcription);
  // The caller may opt into this one bounded group operation, never an arbitrary model.
  if (groupSpeakerLabels && provider === 'openai' && model === GROUP_TRANSCRIPTION_MODEL &&
      (trim(entry.provider).toLowerCase() || 'openai') === 'openai') return true;
  return provider === (trim(entry.provider).toLowerCase() || 'openai') &&
    model === (trim(entry.model) || TRANSCRIPTION_FALLBACK_MODEL);
};

// These are per-call ceilings, not allowances. Labels are caller-controlled but
// can select only these bounded operations, never a caller-supplied maximum.
// Built-ins using the common 16,384-token (Anthropic 32,768) transport
// default retain up to 16,000; reports and the interview opening keep smaller
// bounds. Interview mapping's bound depends on its model (interviewMapOutputTokens).
const operationCeilings = Object.freeze({
  generate: 16000, rewrite: 16000, summarize: 16000, rank: 16000, compare: 16000, categorize: 16000,
  analysis: 7000,
  // One short question, but models that think spend part of the cap on thinking.
  'interview-opening': 2000,
  // A context PDF's text, read once by an admin's request.
  'context-read': 8000,
  // A context source's card: a summary, tags and names, thinking included.
  'context-card': 1500,
  // One Session Agent answer at its longest, thinking included.
  'session-agent': SESSION_AGENT_LIMITS.answerTokens,
});
const tokenFields = ['max_tokens', 'max_completion_tokens', 'max_output_tokens', 'max_tokens_to_sample', 'maxTokens'];
const effortOrder = ['none', 'minimal', 'low', 'medium', 'high'];
// Interview mapping may use medium effort on a low-effort session; a per-task
// effort the session sets for it still decides.
const minimumTaskEffort = Object.freeze({ 'interview-map': 'medium' });
const configuredFunctions = (config) => {
  const value = config?.ai?.providers?.custom?.functions ?? config?.ai?.custom?.functions;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value.trim() || undefined; }
};

export const boundSessionAiRequest = ({ payload = {}, provider, config, requestKey = '' }) => {
  // Determine the payer from the key the adapter actually uses. A rejected BYO
  // key must never be retried with session credentials or treated as funded.
  if (requestKey) return { ok: true, payload };
  const task = taskName(payload);
  const models = configuredModels(config, task);
  const allowed = Object.values(models).filter((entry) => entry?.provider === provider);
  const model = trim(payload.model) || (models.feature?.provider === provider ? models.feature.model : allowed[0]?.model);
  if (!model || !allowed.some((entry) => entry.model === model)) return { ok: false, ...AI_MODEL_NOT_ALLOWED };

  const reasoning = isChatReasoningModel({ model, provider }) ||
    (models.thinking.provider === provider && models.thinking.model === model);
  const responses = usesOpenAiResponsesApi({ provider, model, endpoint: payload.endpoint });
  const ceiling = task === 'interview-map'
    ? interviewMapOutputTokens(model, provider)
    : operationCeilings[task] || (reasoning || responses ? 16000 : 2048);
  const requested = tokenFields.filter((key) => Object.hasOwn(payload, key)).map((key) => {
    const value = payload[key];
    return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.floor(value) : ceiling;
  });
  const tokens = Math.min(ceiling, ...requested);
  const ai = record(config?.ai);
  const savedEffort = ai.taskReasoningEffort?.[task] || (task === 'analysis' && ai.taskReasoningEffort?.generate) || ai.reasoningEffort || ai.reasoning_effort || 'low';
  const sessionEffort = ['low', 'medium', 'high'].includes(savedEffort) ? savedEffort : 'low';
  const floor = ai.taskReasoningEffort?.[task] ? '' : minimumTaskEffort[task];
  const maximumEffort = floor && effortOrder.indexOf(floor) > effortOrder.indexOf(sessionEffort) ? floor : sessionEffort;
  const requestedEffort = trim(payload.reasoning_effort || payload.reasoningEffort || payload.reasoning?.effort);
  const effort = effortOrder.includes(requestedEffort) && effortOrder.indexOf(requestedEffort) < effortOrder.indexOf(maximumEffort)
    ? requestedEffort : maximumEffort;
  const serviceTier = provider === 'openai' && OPENAI_FAST_SERVICE_TIERS.includes(ai.serviceTier) ? ai.serviceTier : 'default';
  const bounded = { ...payload, model, service_tier: serviceTier, reasoning_effort: effort, thinking: reasoning };
  // Normalize every alias together, including aliases an individual adapter
  // ignores, so conflicting names cannot bypass a smaller requested bound.
  for (const key of tokenFields) bounded[key] = tokens;
  delete bounded.tools;
  delete bounded.functions;
  if (provider === 'custom') {
    const functions = configuredFunctions(config);
    if (functions) bounded.functions = functions;
  }
  return { ok: true, payload: bounded };
};
