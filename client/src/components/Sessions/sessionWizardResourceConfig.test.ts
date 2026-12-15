import {
  RESOURCE_LABELS,
  RESOURCE_SECTION_TOOLTIPS,
  resolveSessionWizardAiModelProviders,
  resolveSessionWizardAiSecretFieldsToSend,
  resolveSessionWizardResourceSecretFields,
} from './sessionWizardResourceConfig';

describe('sessionWizardResourceConfig', () => {
  it('resolves normalized ai model providers', () => {
    expect(
      resolveSessionWizardAiModelProviders({
        models: {
          fast: { provider: 'Anthropic' },
          thinking: { provider: 'openrouter' },
        },
      }),
    ).toEqual({
      fastProvider: 'anthropic',
      thinkingProvider: 'openrouter',
      transcriptionProvider: 'openai',
    });
  });

  it('returns the default OpenAI secret field when no model providers are selected', () => {
    expect(resolveSessionWizardResourceSecretFields('ai', null).map((field) => field.key)).toEqual(['openaiKey']);
  });

  it('returns the secret fields selected by the AI models', () => {
    expect(
      resolveSessionWizardResourceSecretFields('ai', {
        models: {
          fast: { provider: 'anthropic' },
          thinking: { provider: 'openrouter' },
        },
      }).map((field) => field.key),
    ).toEqual(['anthropicKey', 'openrouterKey', 'openaiKey']);
  });

  it('returns non-ai secret fields without mutation', () => {
    const first = resolveSessionWizardResourceSecretFields('rpc', null);
    const second = resolveSessionWizardResourceSecretFields('rpc', null);
    expect(first).toEqual([
      expect.objectContaining({
        key: 'customRpcUrl',
        label: 'Custom RPC URL',
        type: 'text',
        placeholder: 'https://...',
      }),
    ]);
    expect(first).not.toBe(second);
  });

  it('gives every secret field its own help', () => {
    const ai = { models: { fast: { provider: 'anthropic' }, thinking: { provider: 'openrouter' } } };
    const fields = ['ai', 'rpc', 'arweave', 'txGas', 'lit'].flatMap((key) =>
      resolveSessionWizardResourceSecretFields(key, ai),
    );
    expect(fields.map((field) => field.key)).toEqual([
      'anthropicKey',
      'openrouterKey',
      'openaiKey',
      'customRpcUrl',
      'arweaveJwk',
      'faucetPrivateKey',
      'litAccountApiKey',
    ]);
    for (const field of fields) expect(field.help).toMatch(/\w.*\./);
    for (const [provider, name] of [
      ['openai', 'OpenAI'],
      ['openrouter', 'OpenRouter'],
      ['anthropic', 'Anthropic'],
    ]) {
      const ai = { models: { thinking: { provider } } };
      const field = resolveSessionWizardResourceSecretFields('ai', ai).find((entry) => entry.key === `${provider}Key`);
      expect(field?.help).toContain(
        `When ${name} is your Thinking provider, Suggest questions sends it straight to ${name}.`,
      );
    }
  });

  it('asks for an OpenAI key, but optionally, where only transcription uses OpenAI', () => {
    const openRouter = { models: { fast: { provider: 'openrouter' }, thinking: { provider: 'openrouter' } } };
    const [router, openai] = resolveSessionWizardResourceSecretFields('ai', openRouter);
    expect(router).toMatchObject({ key: 'openrouterKey', required: true });
    expect(openai).toMatchObject({ key: 'openaiKey', required: false });
    expect(openai.help).toContain('An OpenAI key is optional');
    expect(openai.help).not.toContain('Suggest questions');
    // Create sends the optional key only once it is typed.
    expect(resolveSessionWizardAiSecretFieldsToSend(openRouter, {})).toEqual(['openrouterKey']);
    expect(resolveSessionWizardAiSecretFieldsToSend(openRouter, { openaiKey: ' sk-1 ' })).toEqual([
      'openrouterKey',
      'openaiKey',
    ]);
    // Voice interviews and recordings run on OpenAI, so with them on its key is needed.
    const [, voiced] = resolveSessionWizardResourceSecretFields('ai', openRouter, true);
    expect(voiced).toMatchObject({ key: 'openaiKey', required: true });
    expect(voiced.help).not.toMatch(/^Optional/);
    // So does a Session Agent with an OpenAI model of its own; one on Cloudflare adds no key.
    const agentOn = (entry: object) => ({ models: { ...openRouter.models, 'session-agent': entry } });
    const [, forAgent] = resolveSessionWizardResourceSecretFields(
      'ai',
      agentOn({ provider: 'openai', model: 'gpt-6.1-sol' }),
    );
    expect(forAgent).toMatchObject({ key: 'openaiKey', required: true });
    const onCloudflare = resolveSessionWizardResourceSecretFields(
      'ai',
      agentOn({ provider: 'workers-ai', model: 'x' }),
    );
    expect(onCloudflare.map((field) => [field.key, field.required])).toEqual([
      ['openrouterKey', true],
      ['openaiKey', false],
    ]);
    // An OpenAI session still needs its key.
    expect(resolveSessionWizardResourceSecretFields('ai', null)[0]).toMatchObject({ key: 'openaiKey', required: true });
    expect(resolveSessionWizardAiSecretFieldsToSend(null, {})).toEqual(['openaiKey']);
  });

  it('keeps the /new Lit secret surface to one account authority field', () => {
    expect(resolveSessionWizardResourceSecretFields('lit', null).map((field) => field.key)).toEqual([
      'litAccountApiKey',
    ]);
  });

  it('exposes resource labels and tooltips', () => {
    expect(RESOURCE_LABELS.ai).toBe('AI');
    // Card titles are words, not resource codes.
    expect(RESOURCE_LABELS.txGas).toBe('Test gas faucet');
    expect(RESOURCE_SECTION_TOOLTIPS.ai).toMatch(/provider key/i);
    expect(RESOURCE_SECTION_TOOLTIPS.rpc).toMatch(/Authenticated RPC endpoint/i);
    expect(RESOURCE_SECTION_TOOLTIPS.lit).toMatch(/Paste one Lit API key/i);
  });
});
