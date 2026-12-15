import {
  AI_PROVIDER_OPTIONS,
  DEFAULT_AI_MODELS,
  getAiModelOptions,
  normalizeAiModelForProvider,
  normalizeAiModels,
  normalizeAiProvider,
  resolveSessionWizardAiModelProviderPatch,
  resolveSessionWizardAutoFeatureBySessionSlug,
  sessionAgentOnCloudflare,
} from './sessionWizardAiConfig';

describe('sessionWizardAiConfig', () => {
  it('normalizes providers and exposes stable provider options', () => {
    expect(normalizeAiProvider('ANTHROPIC')).toBe('anthropic');
    expect(normalizeAiProvider('', 'openai')).toBe('openai');
    expect(AI_PROVIDER_OPTIONS.map((option) => option.value)).toEqual(['openai', 'anthropic', 'openrouter', 'custom']);
  });

  it('normalizes ai model groups from legacy and sparse shapes', () => {
    expect(
      normalizeAiModels(
        {
          default: { model: 'gpt-4o-mini', provider: 'openai' },
          reasoning: { model: 'gpt-5', provider: 'anthropic' },
        },
        'openai',
        null,
      ),
    ).toEqual({
      fast: { model: 'gpt-4o-mini', provider: 'openai' },
      thinking: { model: 'gpt-5', provider: 'anthropic' },
      transcription: { provider: 'openai', model: 'gpt-transcribe', rpcUrl: '' },
    });

    expect(
      normalizeAiModels(null, 'anthropic', {
        provider: 'openai',
        model: 'whisper-1',
        rpcUrl: 'https://rpc.example',
      }),
    ).toEqual({
      fast: { model: DEFAULT_AI_MODELS.fast, provider: 'anthropic' },
      thinking: { model: DEFAULT_AI_MODELS.thinking, provider: 'anthropic' },
      transcription: { provider: 'openai', model: 'whisper-1', rpcUrl: 'https://rpc.example' },
    });
  });

  it('returns provider-specific model options and normalizes invalid model picks', () => {
    expect(getAiModelOptions('fast', 'openai')).toContain('gpt-6-luna');
    expect(getAiModelOptions('transcription', 'openai')).toEqual(['gpt-transcribe', 'whisper-1']);

    expect(normalizeAiModelForProvider('fast', 'openai', 'not-a-real-model')).toBe('gpt-6.1-terra');
    expect(normalizeAiModelForProvider('thinking', 'anthropic', 'claude-fable-5-1')).toBe('claude-fable-5-1');
    expect(normalizeAiModelForProvider('fast', 'custom', 'my/model')).toBe('my/model');
  });

  it('offers OpenRouter with its own short model lists, open models first', () => {
    expect(AI_PROVIDER_OPTIONS.find((option) => option.value === 'openrouter')).not.toHaveProperty('disabled');
    expect(getAiModelOptions('fast', 'openrouter')[0]).toBe('z-ai/glm-5.3');
    expect(getAiModelOptions('thinking', 'openrouter')[0]).toBe('z-ai/glm-5.4');
    // Every listed id names its maker, as OpenRouter spells it.
    for (const role of ['fast', 'thinking']) {
      for (const model of getAiModelOptions(role, 'openrouter')) expect(model).toMatch(/^[a-z0-9-]+\/[a-z0-9.-]+$/);
    }
    // An OpenAI or Claude id carried over from another provider moves to OpenRouter's default.
    expect(normalizeAiModelForProvider('fast', 'openrouter', 'gpt-6.1-terra')).toBe('z-ai/glm-5.3');
    expect(normalizeAiModelForProvider('thinking', 'openrouter', 'deepseek/deepseek-v4-pro')).toBe(
      'deepseek/deepseek-v4-pro',
    );
  });

  it('lists only current Anthropic models, the everyday and thinking defaults first', () => {
    const current = ['claude-fable-5-1', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5'];
    expect([...getAiModelOptions('fast', 'anthropic')].sort()).toEqual(current);
    expect([...getAiModelOptions('thinking', 'anthropic')].sort()).toEqual(current);
    expect(getAiModelOptions('fast', 'anthropic')[0]).toBe('claude-sonnet-5-5');
    expect(getAiModelOptions('thinking', 'anthropic')[0]).toBe('claude-opus-5-5');
    // A retired model moves to the current default.
    expect(normalizeAiModelForProvider('thinking', 'anthropic', 'claude-3-5-sonnet-20240620')).toBe('claude-opus-5-5');
  });

  it('lists only current OpenAI models, the everyday and thinking defaults first', () => {
    expect(getAiModelOptions('fast', 'openai')).toEqual(['gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-astra']);
    expect(getAiModelOptions('thinking', 'openai')).toEqual(['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.1-terra']);
    expect(getAiModelOptions('fast', 'openai')[0]).toBe(DEFAULT_AI_MODELS.fast);
    expect(getAiModelOptions('thinking', 'openai')[0]).toBe(DEFAULT_AI_MODELS.thinking);
    // Setup no longer offers older models; a draft that carries one moves to the default.
    for (const model of ['gpt-4o', 'gpt-4o-mini', 'o3-mini', 'gpt-5', 'gpt-5.6-terra', 'gpt-5.6-sol']) {
      expect(normalizeAiModelForProvider('thinking', 'openai', model)).toBe('gpt-6.1-sol');
    }
  });

  it('describes provider-specific ai model corrections for the wizard draft', () => {
    expect(
      resolveSessionWizardAiModelProviderPatch({
        models: {
          fast: { provider: 'anthropic', model: 'gpt-5' },
          thinking: { provider: 'openai', model: 'gpt-5' },
        },
      }),
    ).toEqual({
      hasChanges: true,
      models: {
        fast: 'claude-sonnet-5-5',
        thinking: 'gpt-6.1-sol',
      },
    });
  });

  it('keeps valid and custom ai model picks unchanged', () => {
    expect(
      resolveSessionWizardAiModelProviderPatch({
        models: {
          fast: { provider: 'openai', model: 'gpt-6-luna' },
          thinking: { provider: 'custom', model: 'custom/thinking' },
        },
      }),
    ).toEqual({
      hasChanges: false,
      models: {},
    });
    expect(
      resolveSessionWizardAiModelProviderPatch({
        models: {
          fast: { provider: 'openrouter', model: 'openai/gpt-oss-120b' },
          thinking: { provider: 'openrouter', model: 'moonshotai/kimi-k3.1-pro' },
        },
      }),
    ).toEqual({
      hasChanges: false,
      models: {},
    });
  });

  it('prefers the explicit auto-feature field and falls back to the legacy alias', () => {
    expect(
      resolveSessionWizardAutoFeatureBySessionSlug({
        autoFeatureSBTsBySessionSlug: true,
        autoFeatureSBTsWithFeaturedSbtTags: false,
      }),
    ).toBe(true);

    expect(
      resolveSessionWizardAutoFeatureBySessionSlug({
        autoFeatureSBTsWithFeaturedSbtTags: true,
      }),
    ).toBe(true);
  });
});

const cloudflare = { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' };

describe('normalizeAiModels and the Session Agent on Cloudflare', () => {
  it('keeps the Session Agent’s Cloudflare model through a save', () => {
    const models = normalizeAiModels({ 'session-agent': cloudflare }, 'openai', null);
    expect(models['session-agent']).toEqual(cloudflare);
    expect(sessionAgentOnCloudflare({ models })).toBe(true);
  });

  it('puts an unlisted Cloudflare model back on the listed one', () => {
    const models = normalizeAiModels(
      { 'session-agent': { provider: 'workers-ai', model: '@cf/other' } },
      'openai',
      null,
    );
    expect(models['session-agent']).toEqual(cloudflare);
  });

  it('keeps a Session Agent entry on a provider with a key, and drops other task entries', () => {
    const models = normalizeAiModels(
      { 'session-agent': { provider: 'OpenAI', model: 'gpt-5' }, summarize: cloudflare },
      'openai',
      null,
    );
    expect(Object.keys(models).sort()).toEqual(['fast', 'session-agent', 'thinking', 'transcription']);
    expect(models['session-agent']).toEqual({ provider: 'openai', model: 'gpt-5' });
    expect(sessionAgentOnCloudflare({ models })).toBe(false);
  });

  it('drops a Session Agent entry with no model or on a provider that takes no key', () => {
    for (const entry of [{ provider: 'openai' }, { provider: 'custom', model: 'x' }, 'gpt-5']) {
      expect(normalizeAiModels({ 'session-agent': entry }, 'openai', null)).not.toHaveProperty('session-agent');
    }
  });
});
