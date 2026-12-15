import {
  DEFAULT_AI_MODELS as SHARED_AI_MODELS,
  DEFAULT_TRANSCRIPTION_MODEL,
  TRANSCRIPTION_FALLBACK_MODEL,
} from '../../../../shared/aiDefaults.mjs';
import {
  DEFAULT_WORKERS_AI_MODEL,
  WORKERS_AI_MODEL_IDS,
  WORKERS_AI_PROVIDER,
  WORKERS_AI_TASK,
} from '../../../../shared/workersAiModels.mjs';
import { toStr } from '../../utilities/shared/primitives.js';
import { tr } from '../../utilities/i18n/translate';
import type { AnyRecord } from '../shellTypes';

export const DEFAULT_AI_MODELS = SHARED_AI_MODELS;

export const AI_PROVIDER_OPTIONS = [
  { value: 'openai', label: 'OpenAI' }, // i18n-ignore: brand name
  { value: 'anthropic', label: 'Anthropic' }, // i18n-ignore: brand name
  { value: 'openrouter', label: 'OpenRouter' }, // i18n-ignore: brand name
  { value: 'custom', label: tr('Custom'), disabled: true },
];

// The one model list for setup, editing and the admin AI test. The first entry
// is each role's default. Sessions keep a stored model that is no longer listed.
export const AI_MODEL_OPTIONS = Object.freeze({
  anthropic: {
    fast: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-fable-5-1'],
    thinking: ['claude-opus-5-5', 'claude-fable-5-1', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  },
  openai: {
    fast: ['gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-astra'],
    thinking: ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.1-terra'],
  },
  // Open models first, then OpenAI's and Anthropic's defaults on the same key. Each takes
  // tool calls and JSON-schema replies on OpenRouter and has zero-data-retention providers
  // there (OpenRouter's model list, read 13 December 2026). GLM 5.3 is the model the
  // Session Agent already runs on Cloudflare.
  openrouter: {
    fast: [
      'z-ai/glm-5.3',
      'deepseek/deepseek-v4.1-flash',
      'openai/gpt-oss-120b',
      'openai/gpt-6.1-terra',
      'anthropic/claude-sonnet-5.5',
    ],
    thinking: [
      'z-ai/glm-5.4',
      'deepseek/deepseek-v4-pro',
      'moonshotai/kimi-k3.1-pro',
      'openai/gpt-6.1-sol',
      'anthropic/claude-opus-5.5',
    ],
  },
  custom: {
    fast: [],
    thinking: [],
  },
  transcription: [DEFAULT_TRANSCRIPTION_MODEL, TRANSCRIPTION_FALLBACK_MODEL],
});

export const normalizeAiProvider = (value: unknown, fallback = 'openai'): string => {
  const lowered = toStr(value).trim().toLowerCase();
  return lowered || fallback;
};

const normalizeAiModelEntry = (
  entry: AnyRecord | string | null | undefined,
  fallbackModel: string,
  fallbackProvider: string,
): { model: string; provider: string } => {
  if (entry && typeof entry === 'object') {
    const model = toStr(entry.model || entry.name || entry.value || fallbackModel).trim();
    const provider = normalizeAiProvider(entry.provider, fallbackProvider);
    return { model: model || fallbackModel || '', provider };
  }
  const model = toStr(entry || fallbackModel).trim();
  return { model: model || fallbackModel || '', provider: normalizeAiProvider(fallbackProvider) };
};

const normalizeAiTranscriptionEntry = (entry: AnyRecord | null | undefined): AnyRecord => {
  const obj: AnyRecord = entry && typeof entry === 'object' ? entry : {};
  return {
    provider: normalizeAiProvider(obj.provider || 'openai'),
    model: toStr(obj.model || DEFAULT_TRANSCRIPTION_MODEL).trim(),
    rpcUrl: toStr(obj.rpcUrl || '').trim(),
  };
};

const asFields = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : null;

// The providers a session's key can pay for the Session Agent on.
const SESSION_AGENT_KEY_PROVIDERS = ['openai', 'anthropic', 'openrouter'];

/**
 * The Session Agent's own model, or nothing while it follows the everyday model: a listed Workers AI model on
 * Cloudflare, or a model on a provider the session holds a key for. Every other task uses the fast and thinking models.
 */
export const readSessionAgentModel = (models: unknown): { provider: string; model: string } | null => {
  const entry = asFields(asFields(models)?.[WORKERS_AI_TASK]);
  const provider = entry ? normalizeAiProvider(entry.provider, '') : '';
  const model = toStr(entry?.model).trim();
  if (provider === WORKERS_AI_PROVIDER) {
    return {
      provider,
      model: (WORKERS_AI_MODEL_IDS as readonly string[]).includes(model) ? model : DEFAULT_WORKERS_AI_MODEL,
    };
  }
  return SESSION_AGENT_KEY_PROVIDERS.includes(provider) && model ? { provider, model } : null;
};

export const sessionAgentOnCloudflare = (ai: unknown): boolean =>
  readSessionAgentModel(asFields(ai)?.models)?.provider === WORKERS_AI_PROVIDER;

/** The models with the Session Agent on a model of its own, or following the everyday model again. */
export const withSessionAgentModel = (
  models: unknown,
  entry: { provider: string; model: string } | null,
): Record<string, unknown> => {
  const { [WORKERS_AI_TASK]: _previous, ...rest } = asFields(models) ?? {};
  return entry ? { ...rest, [WORKERS_AI_TASK]: { provider: entry.provider, model: entry.model } } : rest;
};

/** The models a provider offers the Session Agent: its everyday ones, then its thinking ones. */
export const getSessionAgentModelOptions = (provider: string): string[] => [
  ...new Set([...getAiModelOptions('fast', provider), ...getAiModelOptions('thinking', provider)]),
];

/** The models with the Session Agent answering on Cloudflare's open model, or on the session's own. */
export const withSessionAgentOnCloudflare = (models: unknown, on: boolean): Record<string, unknown> =>
  withSessionAgentModel(models, on ? { provider: WORKERS_AI_PROVIDER, model: DEFAULT_WORKERS_AI_MODEL } : null);

export const normalizeAiModels = (
  raw: AnyRecord | null | undefined,
  fallbackProvider: string,
  transcriptionRaw: AnyRecord | null | undefined,
): AnyRecord => {
  const obj: AnyRecord = raw && typeof raw === 'object' ? raw : {};
  const transcriptionSource =
    transcriptionRaw && typeof transcriptionRaw === 'object' ? transcriptionRaw : obj.transcription;
  const sessionAgent = readSessionAgentModel(obj);
  return {
    fast: normalizeAiModelEntry(obj.fast || obj.default, DEFAULT_AI_MODELS.fast, fallbackProvider),
    thinking: normalizeAiModelEntry(obj.thinking || obj.reasoning, DEFAULT_AI_MODELS.thinking, fallbackProvider),
    transcription: normalizeAiTranscriptionEntry(transcriptionSource),
    ...(sessionAgent ? { [WORKERS_AI_TASK]: sessionAgent } : {}),
  };
};

export const getAiModelOptions = (modelType: string, providerValue: unknown): string[] => {
  if (modelType === 'transcription') return AI_MODEL_OPTIONS.transcription;
  const provider = normalizeAiProvider(providerValue, 'openai');
  const providerOptions = (AI_MODEL_OPTIONS as Record<string, AnyRecord>)[provider] || {};
  const openAiOptions = AI_MODEL_OPTIONS.openai as Record<string, string[] | undefined>;
  return providerOptions[modelType] || openAiOptions[modelType] || [];
};

export const normalizeAiModelForProvider = (modelType: string, providerValue: unknown, modelValue: unknown): string => {
  const options = getAiModelOptions(modelType, providerValue);
  const model = toStr(modelValue).trim();
  if (!options.length) return model;
  return options.includes(model) ? model : options[0];
};

type AiModelPatchKey = 'fast' | 'thinking';

export type SessionWizardAiModelProviderPatch = {
  hasChanges: boolean;
  models: Partial<Record<AiModelPatchKey, string>>;
};

const isAiConfigRecord = (value: unknown): value is AnyRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const readAiModelRecord = (ai: unknown, modelKey: AiModelPatchKey): AnyRecord => {
  const aiRecord = isAiConfigRecord(ai) ? ai : {};
  const models = isAiConfigRecord(aiRecord.models) ? aiRecord.models : {};
  const model = models[modelKey];
  return isAiConfigRecord(model) ? model : {};
};

export const resolveSessionWizardAiModelProviderPatch = (ai: unknown): SessionWizardAiModelProviderPatch => {
  const fast = readAiModelRecord(ai, 'fast');
  const thinking = readAiModelRecord(ai, 'thinking');
  const fastProvider = normalizeAiProvider(fast.provider || 'openai');
  const thinkingProvider = normalizeAiProvider(thinking.provider || 'openai');
  const fastCurrent = toStr(fast.model).trim();
  const thinkingCurrent = toStr(thinking.model).trim();
  const fastNext = normalizeAiModelForProvider('fast', fastProvider, fastCurrent);
  const thinkingNext = normalizeAiModelForProvider('thinking', thinkingProvider, thinkingCurrent);
  const models: SessionWizardAiModelProviderPatch['models'] = {};
  if (fastNext !== fastCurrent) {
    models.fast = fastNext;
  }
  if (thinkingNext !== thinkingCurrent) {
    models.thinking = thinkingNext;
  }
  return {
    hasChanges: Object.keys(models).length > 0,
    models,
  };
};

export const resolveSessionWizardAutoFeatureBySessionSlug = (metadata: AnyRecord | null | undefined) =>
  metadata?.autoFeatureSBTsBySessionSlug !== undefined
    ? metadata.autoFeatureSBTsBySessionSlug
    : metadata?.autoFeatureSBTsWithFeaturedSbtTags;
