import { tr } from '../i18n/translate';
import { AI_PRESET_CONFIGS, AI_PROVIDERS } from './aiModelPresets';
export { AI_PRESET_CONFIGS, AI_PROVIDERS } from './aiModelPresets';
import { DEFAULT_AI_MODEL, DEFAULT_AI_MODELS, TRANSCRIPTION_FALLBACK_MODEL } from '../../../../shared/aiDefaults.mjs';
import { toModelLeaf } from '../../../../shared/aiModelFamily.mjs';
/**
 * @module aiSettings
 * @description Central AI settings resolver — merges session-level defaults with local user overrides
 *              for model selection, provider configuration, and transcription settings.
 *
 * Key exports: getEffectiveAiConfig, getEffectiveTranscriptionConfig, getSessionAiSettings, getLocalAiSettings, saveLocalAiSettings
 */
// Central AI settings resolver (session defaults + local overrides).

import store from '../../store.js';
import { cryptoUtils } from '../crypto/cryptography.js';
import { toStr } from '../shared/primitives.js';
import { sessionRegistryStore } from '../web3/sessionRegistry.js';
import { resolveSessionCapabilityProjection } from '../session/sessionCapabilityProjection';
import { canonicalizeSessionSlug, resolveSessionConfigFromSources } from '../session/canonicalSessionContext.js';
import { resolveActiveSessionSlug } from '../session/sessionNaming.js';
import { getDemoSessionConfigForDisplay } from '../session/sessionSourceResolver.js';
import { defaultStrictAllowDemoFallback } from '../worker/workerSessionResolution.js';
import { createLogger } from '../logging.js';

const log = createLogger('aiSettings');

type UnknownRecord = Record<string, unknown>;
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type AiTaskReasoningEffort = {
  generate: string | null;
  rewrite: string | null;
  summarize: string | null;
  rank: string | null;
};
type NormalizedAiProviderSettings = UnknownRecord & {
  apiKey: string;
  encryptedApiKey: string;
  rpcUrl?: string;
  functions?: string;
};
type NormalizedTranscriptionSettings = {
  provider: string;
  model: string;
  rpcUrl: string;
};
type NormalizedAiSettings = UnknownRecord & {
  useLocal?: boolean;
  preset: string;
  mode: string;
  reasoningEffort: string;
  taskReasoningEffort: AiTaskReasoningEffort;
  models: Record<string, string>;
  modelProviders: Record<string, string>;
  transcription: NormalizedTranscriptionSettings;
  providers: Record<string, NormalizedAiProviderSettings>;
  _sessionSlug?: string;
  _sessionName?: string;
  _sessionConfigSource?: string;
  _storedModels?: Record<string, boolean>;
};
type AiSettingsEnvelopeMetadata = UnknownRecord & {
  encryptedAvailable?: boolean;
  legacyPlaintextDetected?: boolean;
  requiresWallet?: boolean;
};
type AiSettingsEnvelopeRecord = UnknownRecord & {
  v?: unknown;
  kind?: unknown;
  settings?: unknown;
  metadata?: AiSettingsEnvelopeMetadata;
};
type LocalAiSettingsEnvelopeResult =
  | {
      ok: true;
      status: string;
      settings: NormalizedAiSettings;
      metadata: AiSettingsEnvelopeMetadata;
      error?: never;
    }
  | {
      ok: false;
      status: string;
      settings: null;
      metadata: AiSettingsEnvelopeMetadata;
      error?: string;
    };
type AiSecretResolutionMeta = {
  apiKey: string;
  status: string;
  encryptedAvailable: boolean;
};
type AiWalletContext = {
  account?: unknown;
  providerLike?: unknown;
  chainId?: unknown;
  lit?: unknown;
};
type LitHooksLike = UnknownRecord & {
  getKey?: (...args: unknown[]) => unknown;
};

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const asRecord = (value: unknown): UnknownRecord => (isRecord(value) ? value : {});
const asProviderEntry = (value: unknown): NormalizedAiProviderSettings => normalizeProvider(value);
const getErrorMessage = (error: unknown): string =>
  isRecord(error) && typeof error.message === 'string' ? error.message : toStr(error);

export const AI_MODEL_TYPES = Object.freeze({
  FAST: 'fast',
  THINKING: 'thinking',
});

export const AI_SETTINGS_STORAGE_KEY = 'ce:aiSettings:v1';
export const AI_SETTINGS_ENVELOPE_VERSION = 1;
export const AI_SETTINGS_ENVELOPE_KIND = 'ai-settings';

export const DEFAULT_REASONING_EFFORT = 'low';

const DEFAULT_PRESET = DEFAULT_AI_MODEL;

const DEFAULT_MODELS = DEFAULT_AI_MODELS;
const DEFAULT_MODEL_PROVIDERS = Object.freeze({
  fast: AI_PROVIDERS.OPENAI,
  thinking: AI_PROVIDERS.OPENAI,
});

// Read fallback for settings that store no transcription model; new sessions store theirs.
const DEFAULT_TRANSCRIPTION = Object.freeze({
  provider: AI_PROVIDERS.OPENAI,
  model: TRANSCRIPTION_FALLBACK_MODEL,
  rpcUrl: '',
});

const DEFAULT_PROVIDER = Object.freeze({
  apiKey: '',
  encryptedApiKey: '',
});

const PRELOGIN_PROVIDER_PRESETS: Record<string, string> = Object.freeze({
  [AI_PROVIDERS.OPENAI]: DEFAULT_AI_MODEL,
  [AI_PROVIDERS.ANTHROPIC]: 'claude-sonnet',
});

const DEFAULT_TASK_REASONING_EFFORT = Object.freeze({
  generate: 'low',
  rewrite: null,
  summarize: null,
  rank: null,
});

const DEFAULT_SETTINGS = Object.freeze({
  useLocal: false,
  preset: DEFAULT_PRESET,
  mode: AI_PROVIDERS.OPENAI,
  reasoningEffort: DEFAULT_REASONING_EFFORT,
  taskReasoningEffort: DEFAULT_TASK_REASONING_EFFORT,
  models: DEFAULT_MODELS,
  modelProviders: DEFAULT_MODEL_PROVIDERS,
  transcription: DEFAULT_TRANSCRIPTION,
  providers: {
    anthropic: { ...DEFAULT_PROVIDER },
    openai: { ...DEFAULT_PROVIDER },
    openrouter: { ...DEFAULT_PROVIDER },
    custom: { ...DEFAULT_PROVIDER, rpcUrl: '', functions: '' },
  },
}) as NormalizedAiSettings;

const toLower = (val: unknown): string => toStr(val).trim().toLowerCase();
const normalizeReasoningEffort = (value: unknown, fallback = DEFAULT_REASONING_EFFORT): string => {
  const normalized = toLower(value || fallback);
  return ['low', 'medium', 'high'].includes(normalized) ? normalized : DEFAULT_REASONING_EFFORT;
};
const normalizeOptionalReasoningEffort = (value: unknown): string | null => {
  const normalized = toLower(value);
  return normalized ? normalizeReasoningEffort(normalized) : null;
};
export const deriveAiPreset = ({
  mode,
  models,
  modelProviders,
}: {
  mode?: unknown;
  models?: Record<string, unknown> | null;
  modelProviders?: Record<string, unknown> | null;
} = {}): string => {
  const fastModel = toModelLeaf(models?.fast || '');
  const thinkingModel = toModelLeaf(models?.thinking || '');
  const fastProvider = toLower(modelProviders?.fast || mode || '');
  const thinkingProvider = toLower(modelProviders?.thinking || mode || '');

  if (!fastModel || !thinkingModel) return 'custom';
  if (!fastProvider || !thinkingProvider || fastProvider !== thinkingProvider) return 'custom';

  const match = Object.entries(AI_PRESET_CONFIGS).find(
    ([, preset]) =>
      preset.provider === fastProvider &&
      toModelLeaf(preset.models.fast) === fastModel &&
      toModelLeaf(preset.models.thinking) === thinkingModel,
  );
  return match ? match[0] : 'custom';
};
const normalizeTaskReasoningEffort = (raw: unknown = {}): AiTaskReasoningEffort => {
  const obj = asRecord(raw);
  const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(obj, key);
  return {
    generate: hasOwn('generate')
      ? normalizeOptionalReasoningEffort(obj.generate)
      : DEFAULT_TASK_REASONING_EFFORT.generate,
    rewrite: hasOwn('rewrite') ? normalizeOptionalReasoningEffort(obj.rewrite) : DEFAULT_TASK_REASONING_EFFORT.rewrite,
    summarize: hasOwn('summarize')
      ? normalizeOptionalReasoningEffort(obj.summarize)
      : DEFAULT_TASK_REASONING_EFFORT.summarize,
    rank: hasOwn('rank') ? normalizeOptionalReasoningEffort(obj.rank) : DEFAULT_TASK_REASONING_EFFORT.rank,
  };
};

const WORKER_KEY_META = Object.freeze({
  apiKey: '',
  status: 'worker',
  encryptedAvailable: false,
});
const buildSkippedKeyMeta = (providerEntry: Partial<NormalizedAiProviderSettings> = {}): AiSecretResolutionMeta => ({
  apiKey: '',
  status: 'skipped',
  encryptedAvailable: !!(toStr(providerEntry.apiKey).trim() || providerEntry.encryptedApiKey),
});

const stripProviderKeys = (settings: NormalizedAiSettings): NormalizedAiSettings => {
  const providers = asRecord(settings.providers);
  const scrub = (entry: unknown): NormalizedAiProviderSettings => ({
    ...asProviderEntry(entry),
    apiKey: '',
    encryptedApiKey: '',
  });
  return {
    ...settings,
    providers: {
      anthropic: scrub(providers.anthropic || {}),
      openai: scrub(providers.openai || {}),
      openrouter: scrub(providers.openrouter || {}),
      custom: scrub(providers.custom || {}),
    },
  };
};

const getAiSettingsStorage = (storageIn?: unknown): StorageLike | null => {
  if (storageIn !== undefined) {
    const storageRecord = asRecord(storageIn);
    if (typeof storageRecord.getItem === 'function' && typeof storageRecord.setItem === 'function') {
      return storageIn as StorageLike;
    }
    return null;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch (_) {}
  return null;
};

const hasProviderPlaintextKey = (entry: unknown = {}): boolean => !!toStr(asRecord(entry).apiKey).trim();
const hasProviderEncryptedKey = (entry: unknown = {}): boolean => !!toStr(asRecord(entry).encryptedApiKey).trim();
// Regression guard: plaintext keys are runtime-only; persistence must stay on
// the envelope writer so normal saves cannot downgrade or leak apiKey values.
let volatileLocalAiProviderKeys: Record<string, string> = {};

const summarizeAiSettingsSecretMetadata = (settings: Partial<NormalizedAiSettings> | null = {}) => {
  const providers = asRecord(settings?.providers);
  const entries = Object.values(providers);
  return {
    encryptedAvailable: entries.some((entry) => hasProviderEncryptedKey(entry)),
    legacyPlaintextDetected: entries.some((entry) => hasProviderPlaintextKey(entry)),
  };
};

const rememberVolatilePlaintextProviderKeys = (settings: unknown = {}) => {
  const providers = asRecord(asRecord(settings).providers);
  volatileLocalAiProviderKeys = {
    ...volatileLocalAiProviderKeys,
    ...Object.entries(providers).reduce<Record<string, string>>((acc, [provider, entry]) => {
      const providerRecord = asRecord(entry);
      if (!Object.prototype.hasOwnProperty.call(providerRecord, 'apiKey')) {
        return acc;
      }
      const apiKey = toStr(providerRecord.apiKey).trim();
      acc[provider] = apiKey;
      return acc;
    }, {}),
  };
  Object.keys(volatileLocalAiProviderKeys).forEach((provider) => {
    if (!volatileLocalAiProviderKeys[provider]) {
      delete volatileLocalAiProviderKeys[provider];
    }
  });
};

const overlayVolatilePlaintextProviderKeys = (settings: NormalizedAiSettings): NormalizedAiSettings => {
  if (!Object.keys(volatileLocalAiProviderKeys).length) return settings;
  const normalized = normalizeAiSettings(settings, { includeUseLocal: true });
  return {
    ...normalized,
    providers: Object.entries(normalized.providers || {}).reduce<Record<string, NormalizedAiProviderSettings>>(
      (acc, [provider, entry]) => {
        acc[provider] = {
          ...entry,
          apiKey: volatileLocalAiProviderKeys[provider] || entry.apiKey || '',
        };
        return acc;
      },
      {},
    ),
  };
};

const stripPlaintextProviderKeys = (settings: NormalizedAiSettings): NormalizedAiSettings => {
  const normalized = normalizeAiSettings(settings, { includeUseLocal: true });
  const providers = asRecord(normalized.providers);
  return {
    ...normalized,
    providers: Object.entries(providers).reduce<Record<string, NormalizedAiProviderSettings>>(
      (acc, [provider, entry]) => {
        acc[provider] = {
          ...asProviderEntry(entry),
          apiKey: '',
        };
        return acc;
      },
      {},
    ),
  };
};

function normalizeProvider(raw: unknown = {}, extras: UnknownRecord = {}): NormalizedAiProviderSettings {
  const obj = asRecord(raw);
  return {
    ...extras,
    apiKey: toStr(obj.apiKey || obj.key || obj.token || ''),
    encryptedApiKey: toStr(obj.encryptedApiKey || obj.encryptedKey || obj.encrypted || ''),
  };
}

const normalizeModels = (
  raw: unknown = {},
  fallbackProvider: unknown,
  providerOverridesRaw: unknown = {},
  fallbackModel: string = DEFAULT_AI_MODEL,
) => {
  const obj = asRecord(raw);
  const providerOverrides = asRecord(providerOverridesRaw);
  const fastProviderOverride = toLower(providerOverrides.fast || providerOverrides.default || '');
  const thinkingProviderOverride = toLower(providerOverrides.thinking || providerOverrides.reasoning || '');
  const normalizeEntry = (entry: unknown, fallbackModel: string, providerFallback: unknown) => {
    if (isRecord(entry)) {
      return {
        model: toStr(entry.model || entry.name || entry.value || fallbackModel),
        provider: toLower(entry.provider || providerFallback || DEFAULT_MODEL_PROVIDERS.fast),
      };
    }
    return {
      model: toStr(entry || fallbackModel),
      provider: toLower(providerFallback || DEFAULT_MODEL_PROVIDERS.fast),
    };
  };
  const fastEntry = normalizeEntry(obj.fast || obj.default, fallbackModel, fastProviderOverride || fallbackProvider);
  const thinkingEntry = normalizeEntry(
    obj.thinking || obj.reasoning,
    fallbackModel,
    thinkingProviderOverride || fallbackProvider,
  );
  return {
    models: {
      fast: toStr(fastEntry.model || DEFAULT_MODELS.fast),
      thinking: toStr(thinkingEntry.model || DEFAULT_MODELS.thinking),
    },
    modelProviders: {
      fast: toLower(fastEntry.provider || fastProviderOverride || DEFAULT_MODEL_PROVIDERS.fast),
      thinking: toLower(thinkingEntry.provider || thinkingProviderOverride || DEFAULT_MODEL_PROVIDERS.thinking),
    },
  };
};

const normalizeTranscription = (raw: unknown = {}): NormalizedTranscriptionSettings => {
  const obj = asRecord(raw);
  return {
    provider: toLower(obj.provider || DEFAULT_TRANSCRIPTION.provider) || DEFAULT_TRANSCRIPTION.provider,
    model: toStr(obj.model || DEFAULT_TRANSCRIPTION.model),
    rpcUrl: toStr(obj.rpcUrl || ''),
  };
};

const applyAiPresetConfig = (settings: unknown = {}, presetKey = ''): NormalizedAiSettings => {
  const current = normalizeAiSettings(settings, { includeUseLocal: true });
  const nextPreset = toStr(presetKey || '').trim() || 'custom';
  if (nextPreset === 'custom') {
    return {
      ...current,
      preset: 'custom',
    };
  }

  const preset = AI_PRESET_CONFIGS[nextPreset];
  if (!preset?.provider || !preset?.models) {
    return {
      ...current,
      preset: 'custom',
    };
  }

  return {
    ...current,
    preset: nextPreset,
    mode: preset.provider,
    models: {
      ...(current.models || {}),
      ...preset.models,
    },
    modelProviders: {
      ...(current.modelProviders || {}),
      fast: preset.provider,
      thinking: preset.provider,
    },
  };
};

// A saved preset keeps its preset's current models, and a saved key that no
// longer exists falls back to the default preset. Custom settings keep theirs.
const applySavedAiPreset = (settings: NormalizedAiSettings, savedPreset: unknown): NormalizedAiSettings => {
  const key = toStr(savedPreset).trim();
  if (!key || key === 'custom') return settings;
  return applyAiPresetConfig(settings, AI_PRESET_CONFIGS[key] ? key : DEFAULT_PRESET);
};

export const applyPreLoginAiProviderKeyChange = (
  settings: unknown = {},
  { provider, apiKey }: { provider?: unknown; apiKey?: unknown } = {},
): NormalizedAiSettings => {
  const nextProvider = toLower(provider || '');
  const current = normalizeAiSettings(settings, { includeUseLocal: true });
  const nextKey = toStr(apiKey || '');
  const nextSettings = {
    ...current,
    providers: {
      ...(current.providers || {}),
      [nextProvider]: {
        ...(current.providers?.[nextProvider] || {}),
        apiKey: nextKey,
      },
    },
  };
  const presetKey = PRELOGIN_PROVIDER_PRESETS[nextProvider];

  if (!presetKey) return nextSettings;
  if (toStr(nextKey).trim()) {
    return applyAiPresetConfig(
      {
        ...nextSettings,
        useLocal: true,
      },
      presetKey,
    );
  }

  const activeProvider = toLower(nextSettings.mode || '');
  if (!nextSettings.useLocal || activeProvider !== nextProvider) {
    return nextSettings;
  }

  const fallbackProvider = Object.keys(PRELOGIN_PROVIDER_PRESETS).find(
    (candidate) => candidate !== nextProvider && !!toStr(nextSettings.providers?.[candidate]?.apiKey).trim(),
  );
  if (fallbackProvider) {
    return applyAiPresetConfig(
      {
        ...nextSettings,
        useLocal: true,
      },
      PRELOGIN_PROVIDER_PRESETS[fallbackProvider],
    );
  }

  return {
    ...nextSettings,
    useLocal: false,
  };
};

export const normalizeAiSettings = (
  raw: unknown = {},
  opts: { includeUseLocal?: boolean } = {},
): NormalizedAiSettings => {
  const includeUseLocal = opts.includeUseLocal !== false;
  const obj = asRecord(raw);

  const mode = toLower(obj.mode || obj.provider || DEFAULT_SETTINGS.mode) || DEFAULT_SETTINGS.mode;
  const reasoningEffort = normalizeReasoningEffort(obj.reasoningEffort || obj.reasoning_effort);
  const modelsRaw = asRecord(obj.models);
  const modelProvidersRaw = asRecord(obj.modelProviders);
  const normalizedModels = normalizeModels(
    modelsRaw,
    mode,
    modelProvidersRaw,
    toStr(obj.model).trim() || DEFAULT_AI_MODEL,
  );
  const transcriptionSource = modelsRaw.transcription || obj.transcription;
  const transcription = normalizeTranscription(transcriptionSource);
  const taskReasoningEffort = normalizeTaskReasoningEffort(obj.taskReasoningEffort);
  const preset = deriveAiPreset({
    mode,
    models: normalizedModels.models,
    modelProviders: normalizedModels.modelProviders,
  });

  const providersRaw = asRecord(obj.providers);
  const customRaw = asRecord(providersRaw.custom || obj.custom);
  let customFunctions = '';
  if (typeof customRaw.functions === 'string') {
    customFunctions = customRaw.functions;
  } else if (customRaw.functions != null) {
    try {
      customFunctions = JSON.stringify(customRaw.functions);
    } catch {
      customFunctions = '';
    }
  }

  return {
    ...(includeUseLocal ? { useLocal: !!obj.useLocal } : {}),
    preset,
    mode,
    reasoningEffort,
    taskReasoningEffort,
    models: normalizedModels.models,
    modelProviders: normalizedModels.modelProviders,
    transcription,
    providers: {
      anthropic: normalizeProvider(providersRaw.anthropic || obj.anthropic, DEFAULT_SETTINGS.providers.anthropic),
      openai: normalizeProvider(providersRaw.openai || obj.openai, DEFAULT_SETTINGS.providers.openai),
      openrouter: normalizeProvider(providersRaw.openrouter || obj.openrouter, DEFAULT_SETTINGS.providers.openrouter),
      custom: normalizeProvider(customRaw, {
        ...DEFAULT_SETTINGS.providers.custom,
        rpcUrl: toStr(customRaw.rpcUrl || ''),
        functions: toStr(customFunctions || ''),
      }),
    },
  };
};

const buildDefaultAiSettings = (includeUseLocal = true): NormalizedAiSettings =>
  normalizeAiSettings(DEFAULT_SETTINGS, { includeUseLocal });

export const normalizeLocalAiSettingsEnvelopeRecord = (raw: unknown = null): LocalAiSettingsEnvelopeResult => {
  if (!isRecord(raw)) {
    return {
      ok: false,
      status: 'missing',
      settings: null,
      metadata: {
        encryptedAvailable: false,
        legacyPlaintextDetected: false,
      },
    };
  }

  const record = raw as AiSettingsEnvelopeRecord;
  if (Number(record.v || 0) === AI_SETTINGS_ENVELOPE_VERSION && record.kind === AI_SETTINGS_ENVELOPE_KIND) {
    const settings = applySavedAiPreset(
      normalizeAiSettings(record.settings || {}, { includeUseLocal: true }),
      asRecord(record.settings).preset,
    );
    const secretMeta = summarizeAiSettingsSecretMetadata(settings);
    const metadata = asRecord(record.metadata);
    return {
      ok: true,
      status: 'envelope',
      settings,
      metadata: {
        encryptedAvailable: !!metadata.encryptedAvailable || secretMeta.encryptedAvailable,
        legacyPlaintextDetected: !!metadata.legacyPlaintextDetected || secretMeta.legacyPlaintextDetected,
        requiresWallet: !!metadata.requiresWallet,
      },
    };
  }

  const settings = applySavedAiPreset(normalizeAiSettings(record, { includeUseLocal: true }), record.preset);
  return {
    ok: true,
    status: 'legacy',
    settings,
    metadata: {
      ...summarizeAiSettingsSecretMetadata(settings),
      requiresWallet: false,
    },
  };
};

export const readLocalAiSettingsEnvelope = ({ storage }: { storage?: unknown } = {}): LocalAiSettingsEnvelopeResult => {
  const storageRef = getAiSettingsStorage(storage);
  if (!storageRef) {
    return {
      ok: false,
      status: 'missing-storage',
      settings: null,
      metadata: {
        encryptedAvailable: false,
        legacyPlaintextDetected: false,
      },
    };
  }
  try {
    const raw = JSON.parse(storageRef.getItem(AI_SETTINGS_STORAGE_KEY) || 'null');
    return normalizeLocalAiSettingsEnvelopeRecord(raw);
  } catch (error) {
    return {
      ok: false,
      status: 'parse-failed',
      settings: null,
      error: getErrorMessage(error),
      metadata: {
        encryptedAvailable: false,
        legacyPlaintextDetected: false,
      },
    };
  }
};

export const writeLocalAiSettingsEnvelope = (nextSettings: unknown = {}, { storage }: { storage?: unknown } = {}) => {
  const storageRef = getAiSettingsStorage(storage);
  if (!storageRef) {
    return {
      ok: false,
      status: 'missing-storage',
      error: 'localStorage is unavailable.',
    };
  }

  const normalized = normalizeAiSettings(nextSettings, { includeUseLocal: true });
  const metadata = summarizeAiSettingsSecretMetadata(normalized);
  const envelope = {
    v: AI_SETTINGS_ENVELOPE_VERSION,
    kind: AI_SETTINGS_ENVELOPE_KIND,
    updatedAt: Date.now(),
    settings: stripPlaintextProviderKeys(normalized),
    metadata: {
      encryptedAvailable: metadata.encryptedAvailable,
      legacyPlaintextDetected: metadata.legacyPlaintextDetected,
      requiresWallet: metadata.encryptedAvailable,
    },
  };

  try {
    storageRef.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(envelope));
    return {
      ok: true,
      status: 'written',
      envelope,
    };
  } catch (error) {
    return {
      ok: false,
      status: 'write-failed',
      error: getErrorMessage(error),
    };
  }
};

const resolveSessionConfigEntry = (slugIn = '', suppliedConfig?: unknown) => {
  const supplied = asRecord(suppliedConfig);
  const projection = resolveSessionCapabilityProjection(supplied);
  const slug = canonicalizeSessionSlug(slugIn);
  // Worker-backed tools already hold a validated config. Keep its model choices
  // with its endpoint instead of looking up an unrelated registry/default record.
  if (projection.profileValid && projection.isWorkerCanonical && canonicalizeSessionSlug(supplied.slug) === slug) {
    return { sessionSlug: slug, sessionConfig: supplied, sessionConfigSource: 'worker', warnings: [] };
  }
  const resolved = resolveSessionConfigFromSources({
    sessionSlug: slugIn,
    getRegistrySessionConfig: (slug) => sessionRegistryStore.getSessionConfig(slug),
    preferRegistry: true,
    allowDemoFallback: false,
  });
  if (resolved.sessionConfig || !defaultStrictAllowDemoFallback()) return resolved;
  const demoConfig = getDemoSessionConfigForDisplay(resolved.sessionSlug);
  return {
    ...resolved,
    sessionConfig: demoConfig,
    sessionConfigSource: demoConfig ? 'demo' : 'missing',
    warnings: resolved.warnings || [],
  };
};

const getActiveSessionSlugFromStore = (): string => {
  try {
    return resolveActiveSessionSlug(asRecord(store?.getState?.()?.sessionState));
  } catch {
    return '';
  }
};

// The lanes a session names a model for. A request on a lane it leaves empty
// names no model, so each Worker applies its own fallback: an older Worker
// refuses today's default model.
const readStoredModelLanes = (ai: unknown): Record<string, boolean> => {
  const record = asRecord(ai);
  const models = asRecord(record.models);
  const names = (entry: unknown) => !!toStr(isRecord(entry) ? entry.model || entry.name || entry.value : entry).trim();
  const legacy = names(record.model);
  return {
    fast: legacy || names(models.fast || models.default),
    thinking: legacy || names(models.thinking || models.reasoning),
  };
};

export const getSessionAiSettings = (slugIn = '', sessionConfig?: unknown): NormalizedAiSettings => {
  const resolved = resolveSessionConfigEntry(slugIn, sessionConfig);
  const session = resolved.sessionConfig;
  const normalized = normalizeAiSettings(session?.ai || {}, { includeUseLocal: false });
  const sanitized = stripProviderKeys(normalized);
  return {
    ...sanitized,
    _sessionSlug: toStr(resolved.sessionSlug || session?.slug || ''),
    _sessionName: toStr(session?.sessionName || ''),
    _sessionConfigSource: resolved.sessionConfigSource || 'missing',
    _storedModels: readStoredModelLanes(session?.ai),
  };
};

export const getLocalAiSettings = (): NormalizedAiSettings => {
  const result = readLocalAiSettingsEnvelope();
  const settings =
    result.ok && result.settings
      ? normalizeAiSettings(result.settings, { includeUseLocal: true })
      : buildDefaultAiSettings(true);
  return overlayVolatilePlaintextProviderKeys(settings);
};

export const saveLocalAiSettings = (nextSettings: unknown = {}): NormalizedAiSettings => {
  if (typeof window === 'undefined') return buildDefaultAiSettings(true);
  try {
    const current = getLocalAiSettings();
    const next = asRecord(nextSettings);
    const nextProviders = asRecord(next.providers);
    const currentProviders = current.providers || {};
    const merged = normalizeAiSettings(
      {
        ...current,
        ...next,
        models: {
          ...(current.models || {}),
          ...asRecord(next.models),
        },
        modelProviders: {
          ...(current.modelProviders || {}),
          ...asRecord(next.modelProviders),
        },
        taskReasoningEffort: {
          ...(current.taskReasoningEffort || {}),
          ...asRecord(next.taskReasoningEffort),
        },
        transcription: {
          ...(current.transcription || {}),
          ...asRecord(next.transcription),
        },
        providers: {
          ...currentProviders,
          ...nextProviders,
          anthropic: {
            ...(currentProviders.anthropic || {}),
            ...asRecord(nextProviders.anthropic),
          },
          openai: {
            ...(currentProviders.openai || {}),
            ...asRecord(nextProviders.openai),
          },
          openrouter: {
            ...(currentProviders.openrouter || {}),
            ...asRecord(nextProviders.openrouter),
          },
          custom: {
            ...(currentProviders.custom || {}),
            ...asRecord(nextProviders.custom),
          },
        },
      },
      { includeUseLocal: true },
    );
    rememberVolatilePlaintextProviderKeys(next);
    const result = writeLocalAiSettingsEnvelope(merged);
    // i18n-ignore: caught just below, never shown
    if (!result.ok) throw new Error(result.error || result.status || 'Failed to save local AI settings.');
    return overlayVolatilePlaintextProviderKeys(
      normalizeAiSettings(result.envelope?.settings || merged, { includeUseLocal: true }),
    );
  } catch {
    return buildDefaultAiSettings(true);
  }
};

export const clearLocalAiSettings = () => {
  volatileLocalAiProviderKeys = {};
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AI_SETTINGS_STORAGE_KEY);
  } catch (e) {
    log.warn('aiSettings: fallback', e);
  }
};

export const resolveAiSettings = ({
  sessionSlug,
  sessionConfig,
  preferLocal,
}: {
  sessionSlug?: unknown;
  sessionConfig?: unknown;
  preferLocal?: unknown;
} = {}) => {
  const effectiveSlug =
    typeof sessionSlug === 'string' && sessionSlug.length >= 0 ? sessionSlug : getActiveSessionSlugFromStore();
  const local = getLocalAiSettings();
  const session = getSessionAiSettings(effectiveSlug || '', sessionConfig);
  const useLocal = typeof preferLocal === 'boolean' ? preferLocal : !!local.useLocal;
  const settings = useLocal ? local : session;
  return {
    settings,
    source: useLocal ? 'local' : 'session',
    local,
    session,
    group: session,
  };
};

const getWalletContext = (override: AiWalletContext = {}) => {
  try {
    const state = store?.getState?.();
    const profile = state?.profile || {};
    const network = asRecord(profile.network);
    const chainId = override.chainId || network.id || network.chainId || null;
    return {
      account: override.account || profile.account || '',
      providerLike: override.providerLike || profile.provider || 'wagmi',
      chainId,
    };
  } catch {
    return {
      account: override.account || '',
      providerLike: override.providerLike || 'wagmi',
      chainId: override.chainId || null,
    };
  }
};

const getLitHooks = (override: AiWalletContext = {}): LitHooksLike | null => {
  if (override.lit && isRecord(override.lit)) return override.lit as LitHooksLike;
  if (typeof window === 'undefined') return null;
  const litWindow = window as Window & { __litHooks?: unknown; litHooks?: unknown };
  const hooks = litWindow.__litHooks || litWindow.litHooks || null;
  return isRecord(hooks) ? (hooks as LitHooksLike) : null;
};

const parseFunctionsJson = (raw: unknown): unknown => {
  const str = toStr(raw).trim();
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
};

async function resolveApiKey(
  providerEntry: Partial<NormalizedAiProviderSettings>,
  context: AiWalletContext,
  opts: { includeMeta?: false },
): Promise<string>;
async function resolveApiKey(
  providerEntry: Partial<NormalizedAiProviderSettings>,
  context: AiWalletContext,
  opts: { includeMeta: true },
): Promise<AiSecretResolutionMeta>;
async function resolveApiKey(
  providerEntry: Partial<NormalizedAiProviderSettings> = {},
  context: AiWalletContext = {},
  opts: { includeMeta?: boolean } = {},
): Promise<string | AiSecretResolutionMeta> {
  const includeMeta = !!opts.includeMeta;
  const apiKey = toStr(providerEntry.apiKey).trim();
  if (apiKey) {
    return includeMeta ? { apiKey, status: 'plain', encryptedAvailable: false } : apiKey;
  }

  const encrypted = providerEntry.encryptedApiKey;
  if (!encrypted) {
    return includeMeta ? { apiKey: '', status: 'missing', encryptedAvailable: false } : '';
  }

  const envelopeJson = typeof encrypted === 'string' ? encrypted : JSON.stringify(encrypted);
  if (!envelopeJson || envelopeJson === 'null') {
    return includeMeta ? { apiKey: '', status: 'missing', encryptedAvailable: false } : '';
  }

  const wallet = getWalletContext(context);
  const lit = getLitHooks(context);

  if (!wallet.account) {
    return includeMeta ? { apiKey: '', status: 'wallet-required', encryptedAvailable: true } : '';
  }
  if (!lit || typeof lit.getKey !== 'function') {
    return includeMeta ? { apiKey: '', status: 'lit-unavailable', encryptedAvailable: true } : '';
  }

  try {
    const value = await cryptoUtils.decryptEnvelopeValue(envelopeJson, {
      account: wallet.account,
      chainId: wallet.chainId,
      providerLike: wallet.providerLike,
      litOpts: lit || undefined,
    });
    const decoded = toStr(value).trim();
    return includeMeta
      ? { apiKey: decoded, status: decoded ? 'encrypted' : 'locked', encryptedAvailable: true }
      : decoded;
  } catch {
    return includeMeta ? { apiKey: '', status: 'locked', encryptedAvailable: true } : '';
  }
}

export const getEffectiveAiConfig = async ({
  sessionSlug,
  sessionConfig,
  preferLocal,
  provider,
  model,
  thinking,
  context,
  resolveSecrets = true,
}: {
  sessionSlug?: unknown;
  sessionConfig?: unknown;
  preferLocal?: unknown;
  provider?: unknown;
  model?: unknown;
  thinking?: unknown;
  context?: AiWalletContext;
  resolveSecrets?: boolean;
} = {}) => {
  const { source, settings, local, session } = resolveAiSettings({ sessionSlug, sessionConfig, preferLocal });
  const preferLocalResolved = typeof preferLocal === 'boolean' ? preferLocal : !!local.useLocal;
  const modelType = thinking ? AI_MODEL_TYPES.THINKING : AI_MODEL_TYPES.FAST;
  const sessionProvider =
    toLower(provider || session.modelProviders?.[modelType] || session.mode || DEFAULT_SETTINGS.mode) ||
    DEFAULT_SETTINGS.mode;
  const localProvider =
    toLower(provider || local.modelProviders?.[modelType] || local.mode || DEFAULT_SETTINGS.mode) ||
    DEFAULT_SETTINGS.mode;
  const sessionModel = toStr(model || session.models?.[modelType] || DEFAULT_SETTINGS.models[modelType]);
  const localModel = toStr(model || local.models?.[modelType] || DEFAULT_SETTINGS.models[modelType]);

  const sessionProviderEntry =
    session.providers?.[sessionProvider] || DEFAULT_SETTINGS.providers[sessionProvider] || {};
  const localProviderEntry = local.providers?.[localProvider] || DEFAULT_SETTINGS.providers[localProvider] || {};
  const sessionKey = { ...WORKER_KEY_META };
  const shouldResolveLocalKey = preferLocalResolved && resolveSecrets;
  const localKey = shouldResolveLocalKey
    ? await resolveApiKey(localProviderEntry, context || {}, { includeMeta: true })
    : buildSkippedKeyMeta(localProviderEntry);
  const useLocalKey = preferLocalResolved;
  const selectedProvider = useLocalKey ? localProvider : sessionProvider;
  const providerEntry = useLocalKey ? localProviderEntry : sessionProviderEntry;
  const resolvedKey = useLocalKey ? localKey : sessionKey;
  const apiKey = resolvedKey.apiKey || '';
  const selectedModel = useLocalKey ? localModel : sessionModel;
  const sessionNamesModel = !!toStr(model).trim() || session._storedModels?.[modelType] !== false;

  return {
    provider: selectedProvider,
    model: selectedModel,
    // Empty when the session names no model for this lane: the request then names none.
    requestModel: useLocalKey || sessionNamesModel ? selectedModel : '',
    modelType,
    preset:
      toStr(
        settings?.preset ||
          deriveAiPreset({
            mode: settings?.mode,
            models: settings?.models,
            modelProviders: settings?.modelProviders,
          }) ||
          DEFAULT_PRESET,
      ) || DEFAULT_PRESET,
    reasoningEffort: normalizeReasoningEffort(settings?.reasoningEffort || DEFAULT_REASONING_EFFORT),
    reasoning_effort: normalizeReasoningEffort(settings?.reasoningEffort || DEFAULT_REASONING_EFFORT),
    taskReasoningEffort: normalizeTaskReasoningEffort(settings?.taskReasoningEffort),
    apiKey,
    apiKeyStatus: resolvedKey.status || 'missing',
    apiKeyEncryptedAvailable: !!resolvedKey.encryptedAvailable,
    apiKeySource: useLocalKey ? 'local' : 'session',
    sessionApiKeySource: useLocalKey ? 'local' : 'session',
    preferLocal: preferLocalResolved,
    sessionKeyStatus: sessionKey.status || 'missing',
    groupKeyStatus: sessionKey.status || 'missing',
    localKeyStatus: localKey.status || 'missing',
    providerEntry,
    source,
    local,
    session,
    group: session,
    customRpcUrl: selectedProvider === AI_PROVIDERS.CUSTOM ? toStr(providerEntry.rpcUrl || '') : '',
    customFunctions: selectedProvider === AI_PROVIDERS.CUSTOM ? toStr(providerEntry.functions || '') : '',
    customFunctionsParsed:
      selectedProvider === AI_PROVIDERS.CUSTOM ? parseFunctionsJson(providerEntry.functions) : null,
  };
};

export const getEffectiveTranscriptionConfig = async ({
  sessionSlug,
  sessionConfig,
  preferLocal,
  provider,
  model,
  apiKey,
  rpcUrl,
  context,
}: {
  sessionSlug?: unknown;
  sessionConfig?: unknown;
  preferLocal?: unknown;
  provider?: unknown;
  model?: unknown;
  apiKey?: unknown;
  rpcUrl?: unknown;
  context?: AiWalletContext;
} = {}) => {
  const { local, session } = resolveAiSettings({ sessionSlug, sessionConfig, preferLocal });
  const preferLocalResolved = typeof preferLocal === 'boolean' ? preferLocal : !!local.useLocal;
  const hasExplicitKey = !!toStr(apiKey).trim();
  const sessionTranscription = isRecord(session.models?.transcription)
    ? normalizeTranscription(session.models.transcription)
    : session.transcription;
  const localTranscription = isRecord(local.models?.transcription)
    ? normalizeTranscription(local.models.transcription)
    : local.transcription;
  const sessionProvider =
    toLower(provider || sessionTranscription?.provider || DEFAULT_TRANSCRIPTION.provider) ||
    DEFAULT_TRANSCRIPTION.provider;
  const localProvider =
    toLower(provider || localTranscription?.provider || DEFAULT_TRANSCRIPTION.provider) ||
    DEFAULT_TRANSCRIPTION.provider;
  const sessionModel = toStr(model || sessionTranscription?.model || DEFAULT_TRANSCRIPTION.model);
  const localModel = toStr(model || localTranscription?.model || DEFAULT_TRANSCRIPTION.model);
  const sessionProviderEntry =
    session.providers?.[sessionProvider] || DEFAULT_SETTINGS.providers[sessionProvider] || {};
  const localProviderEntry = local.providers?.[localProvider] || DEFAULT_SETTINGS.providers[localProvider] || {};
  const sessionKey = { ...WORKER_KEY_META };
  const localKey = preferLocalResolved
    ? await resolveApiKey(localProviderEntry, context || {}, { includeMeta: true })
    : buildSkippedKeyMeta(localProviderEntry);
  const localRpcUrl = toStr(rpcUrl || localTranscription?.rpcUrl || localProviderEntry.rpcUrl || '');
  const useInlineKey = hasExplicitKey;
  const localTranscriptionHasKey = !!(toStr(apiKey).trim() || toStr(localKey.apiKey).trim());
  const shouldUseLocalSettings =
    preferLocalResolved &&
    (localProvider === AI_PROVIDERS.LOCAL ||
      (localProvider === AI_PROVIDERS.OPENAI && localTranscriptionHasKey) ||
      (localProvider === AI_PROVIDERS.CUSTOM && !!localRpcUrl));
  if (preferLocalResolved && localProvider === AI_PROVIDERS.CUSTOM && !localRpcUrl) {
    throw new Error(tr('Custom transcription requires an RPC URL.'));
  }

  // Regression guard: local text overrides are not automatically local audio
  // overrides. Anthropic/openrouter text presets should fall back to the
  // session transcription path unless a real local OpenAI/custom path exists.
  const selectedProvider = shouldUseLocalSettings ? localProvider : sessionProvider;
  const selectedModel = shouldUseLocalSettings ? localModel : sessionModel;
  const providerEntry = shouldUseLocalSettings ? localProviderEntry : sessionProviderEntry;
  const resolvedMeta = shouldUseLocalSettings ? localKey : sessionKey;
  const resolvedKey = selectedProvider === AI_PROVIDERS.LOCAL ? '' : toStr(apiKey).trim() || resolvedMeta.apiKey || '';

  const finalRpcUrl =
    selectedProvider === AI_PROVIDERS.CUSTOM
      ? toStr(
          rpcUrl ||
            (shouldUseLocalSettings ? localTranscription?.rpcUrl : sessionTranscription?.rpcUrl) ||
            providerEntry.rpcUrl ||
            '',
        )
      : '';
  if (selectedProvider === AI_PROVIDERS.CUSTOM && !finalRpcUrl) {
    throw new Error(tr('Custom transcription requires an RPC URL.'));
  }

  return {
    provider: selectedProvider,
    model: selectedModel,
    apiKey: resolvedKey,
    apiKeyStatus: resolvedMeta.status || 'missing',
    apiKeyEncryptedAvailable: !!resolvedMeta.encryptedAvailable,
    apiKeySource: shouldUseLocalSettings || useInlineKey ? 'local' : 'session',
    sessionApiKeySource: shouldUseLocalSettings || useInlineKey ? 'local' : 'session',
    preferLocal: preferLocalResolved,
    sessionKeyStatus: sessionKey.status || 'missing',
    groupKeyStatus: sessionKey.status || 'missing',
    localKeyStatus: localKey.status || 'missing',
    rpcUrl: finalRpcUrl,
    source: shouldUseLocalSettings ? 'local' : 'session',
    local,
    session,
    group: session,
  };
};
