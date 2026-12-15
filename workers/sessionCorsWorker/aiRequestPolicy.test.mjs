import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyOpenAI, proxyAnthropic, proxyOpenRouter, proxyCustomRPC } from './aiProviderExecution.js';
import { transcribe } from './transcribeExecution.js';
import { boundSessionAiRequest, isSessionTranscriptionModelAllowed } from './aiRequestPolicy.js';
import { normalizeTranscribeRequestPayload } from './transcribeRequestNormalization.js';

const adapters = [
  ['openai', proxyOpenAI, 'gpt-4o-mini', 'gpt-5', 'openaiKey'],
  ['anthropic', proxyAnthropic, 'claude-sonnet-4-6', 'claude-opus-4-6', 'anthropicKey'],
  ['openrouter', proxyOpenRouter, 'openai/gpt-4o-mini', 'openai/gpt-5', 'openrouterKey'],
  ['custom', proxyCustomRPC, 'configured-model', 'other-model', 'customRpcKey'],
];
const configFor = (provider, model) => ({ ai: { mode: provider, models: { fast: model, thinking: 'configured-thinking-model' } } });
const invoke = async (adapter, payload = {}, config) => {
  const [provider, proxy, model, , secret] = adapter;
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    return Response.json({ choices: [{ message: { content: 'answer' } }], content: [{ type: 'text', text: 'answer' }], output_text: 'answer' });
  };
  const response = await proxy({ payload: { model, messages: [{ role: 'user', content: 'Synthetic request' }], ...payload },
    config: config || configFor(provider, model), secrets: { [secret]: 'synthetic-session-key', customRpcUrl: 'https://rpc.example.test' },
    auth: { address: '0xabc', scopes: { ai: true, custom_rpc: true } },
    deps: { fetch, safeFetch: fetch, json: (body, status, headers) => Response.json(body, { status, headers }), log: () => {} },
  });
  return { response, calls };
};

for (const adapter of adapters) {
  const [provider, , model, otherModel] = adapter;
  // OpenRouter counts thinking against the limit, so its requests get a reasoning model's room.
  const chatCeiling = provider === 'openrouter' ? 16000 : 2048;
  test(`${provider}: session model swaps are refused before contacting a provider`, async () => {
    const { response, calls } = await invoke(adapter, { model: otherModel });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).reason, 'ai_model_not_allowed');
    assert.equal(calls.length, 0);
  });
  test(`${provider}: all token aliases, invalid bounds and thinking flags stay within the chat ceiling`, async () => {
    for (const name of ['max_tokens', 'max_completion_tokens', 'max_output_tokens', 'max_tokens_to_sample', 'maxTokens']) {
      for (const value of [64000, '64000', -1, 0, null, {}, 'unlimited']) {
        const { response, calls } = await invoke(adapter, { [name]: value, thinking: true });
        assert.equal(response.status, 200);
        assert.equal(calls[0].body.max_tokens, chatCeiling, `${name}: ${JSON.stringify(value)}`);
        assert.equal(calls[0].body.max_completion_tokens, undefined);
      }
    }
    const { calls } = await invoke(adapter, { max_tokens: 100, max_completion_tokens: 500, max_output_tokens: 64000 });
    assert.equal(calls[0].body.max_tokens, 100);
  });
  test(`${provider}: participant tools are dropped and BYO requests keep their own settings`, async () => {
    const tools = [{ type: 'function', function: { name: 'expensive_tool' } }];
    const payload = { tools, functions: [{ name: 'other_tool' }], service_tier: 'priority', reasoning_effort: 'high', max_tokens: 64000 };
    const funded = await invoke(adapter, payload);
    assert.equal(funded.calls[0].body.tools, undefined);
    assert.equal(funded.calls[0].body.functions, undefined);
    if (provider === 'openai') assert.equal(funded.calls[0].body.service_tier, 'default');
    const byo = await invoke(adapter, { ...payload, apiKey: 'synthetic-byo-key', model: otherModel });
    assert.equal(byo.response.status, 200);
    const output = byo.calls[0].body;
    assert.equal(output.model, otherModel);
    assert.equal(output.max_tokens ?? output.max_output_tokens ?? output.max_completion_tokens, 64000);
    if (provider !== 'anthropic') assert.deepEqual(output.tools, tools);
    if (provider === 'openai') {
      assert.equal(output.service_tier, 'priority');
      assert.equal(output.reasoning.effort, 'high');
    }
  });
  test(`${provider}: feature ceilings preserve generation, report, interview and photo requests`, async () => {
    for (const [taskType, requested, expected] of [
      ['generate', 32768, 16000], ['analysis', 7000, 7000], ['interview-map', 8000, 8000],
      ['summarize', 1200, 1200], ['interview-opening', 2000, 2000], ['interview-opening', 8000, 2000], ['rewrite', 64000, 16000], ['rank', 64000, 16000], ['summarize', 32768, 16000],
      ['compare', 16384, 16000], ['categorize', 16384, 16000], ['session-agent', 64000, 16000], ['unknown-task', 64000, chatCeiling],
    ]) {
      const { calls } = await invoke(adapter, { taskType, max_output_tokens: requested });
      assert.equal(calls[0].body.max_tokens, expected, taskType);
    }
    const configured = configFor(provider, model);
    configured.ai.models.analysis = { provider, model: otherModel };
    const result = await invoke(adapter, { taskType: 'analysis', model: otherModel }, configured);
    assert.equal(result.response.status, 200);
    assert.equal((await invoke(adapter, { taskType: 'rewrite', model: otherModel }, configured)).response.status, 403);
  });
}

test('Responses and reasoning limits converge aliases and cap saved task/global effort', async () => {
  for (const model of ['gpt-5', 'o3-mini']) {
    const config = configFor('openai', model);
    config.ai.reasoningEffort = 'medium';
    config.ai.taskReasoningEffort = { rewrite: 'low' };
    for (const field of ['max_tokens', 'max_completion_tokens', 'max_output_tokens', 'max_tokens_to_sample', 'maxTokens']) {
      const result = await invoke(adapters[0], { model, [field]: 64000, reasoning_effort: 'high', service_tier: 'priority' }, config);
      const body = result.calls[0].body;
      assert.equal(body.max_output_tokens ?? body.max_completion_tokens, 16000);
      assert.equal(body.reasoning?.effort ?? body.reasoning_effort, 'medium');
      assert.equal(body.service_tier, 'default');
    }
    const result = await invoke(adapters[0], { model, taskType: 'rewrite', reasoning_effort: 'xhigh', max_tokens: 2000, max_output_tokens: 20 }, config);
    assert.equal(result.calls[0].body.reasoning?.effort ?? result.calls[0].body.reasoning_effort, 'low');
    assert.equal(result.calls[0].body.max_output_tokens ?? result.calls[0].body.max_completion_tokens, 20);
  }
});

test('interview mapping gets a long reply only on a model documented to take one', async () => {
  const bound = (provider, model, requested) => boundSessionAiRequest({
    provider, config: configFor(provider, model), payload: { taskType: 'interview-map', model, max_tokens: requested },
  }).payload.max_tokens;
  for (const [provider, model] of [
    ['openai', 'gpt-6.1-terra'], ['openai', 'gpt-6.1-sol'], ['openai', 'gpt-6-astra'], ['openai', 'gpt-5'],
    ['openai', 'gpt-4.1'], ['openai', 'o4-mini'], ['anthropic', 'claude-opus-5-5'], ['anthropic', 'claude-sonnet-5-5'],
    ['anthropic', 'claude-haiku-4-5'], ['anthropic', 'claude-opus-4-5-20251101'], ['openrouter', 'openai/gpt-6.1-sol'],
    ['openrouter', 'anthropic/claude-opus-5-5'], ['openrouter', 'anthropic/claude-sonnet-4.5'], ['openrouter', 'anthropic/claude-opus-5.5'],
    ['openrouter', 'z-ai/glm-5.4'], ['openrouter', 'z-ai/glm-5.3'], ['openrouter', 'deepseek/deepseek-v4-pro'],
    ['openrouter', 'deepseek/deepseek-v4.1-flash'], ['openrouter', 'moonshotai/kimi-k3.1-pro'], ['openrouter', 'openai/gpt-oss-120b'],
  ]) {
    assert.equal(bound(provider, model, 64000), 32000, model);
    assert.equal(bound(provider, model, 12000), 12000, model);
  }
  for (const [provider, model] of [
    ['openai', 'gpt-4o'], ['openai', 'gpt-4o-mini'], ['openai', 'gpt-5-chat-latest'], ['anthropic', 'claude-opus-4-1'],
    ['anthropic', 'claude-sonnet-4-20250514'], ['openrouter', 'anthropic/claude-opus-4.1'],
    ['openrouter', 'meta-llama/llama-3.3-70b-instruct'], ['custom', 'configured-model'],
    // A custom endpoint's model is whatever the endpoint says it is.
    ['custom', 'gpt-6.1-sol'], ['custom', 'claude-opus-5-5'],
  ]) assert.equal(bound(provider, model, 64000), 8000, `${provider} ${model}`);
  // The bound reaches the provider: Claude counts its thinking toward it.
  const claude = adapters[1];
  const { calls } = await invoke(claude, { taskType: 'interview-map', model: 'claude-opus-5-5', max_tokens: 32000 },
    configFor('anthropic', 'claude-opus-5-5'));
  assert.equal(calls[0].body.max_tokens, 32000);
  const responses = await invoke(adapters[0], { taskType: 'interview-map', model: 'gpt-6.1-terra', max_output_tokens: 32000 },
    configFor('openai', 'gpt-6.1-terra'));
  assert.equal(responses.calls[0].body.max_output_tokens, 32000);
});

test('interview mapping may use medium effort on a low-effort session', () => {
  const config = configFor('openai', 'gpt-6.1-terra');
  const effort = (payload, cfg = config) =>
    boundSessionAiRequest({ provider: 'openai', config: cfg, payload: { model: 'gpt-6.1-terra', ...payload } }).payload.reasoning_effort;
  assert.equal(effort({ taskType: 'interview-map', reasoning_effort: 'medium' }), 'medium');
  // Group suggestions ask for low and get it; other tasks keep the session's effort.
  assert.equal(effort({ taskType: 'interview-map', reasoning_effort: 'low' }), 'low');
  assert.equal(effort({ taskType: 'generate', reasoning_effort: 'medium' }), 'low');
  // A per-task effort the session sets still decides, and a higher session effort still bounds.
  assert.equal(effort({ taskType: 'interview-map', reasoning_effort: 'medium' }, { ai: { ...config.ai, taskReasoningEffort: { 'interview-map': 'low' } } }), 'low');
  assert.equal(effort({ taskType: 'interview-map', reasoning_effort: 'high' }, { ai: { ...config.ai, reasoningEffort: 'high' } }), 'high');
});

test('stored custom Functions remain usable but caller definitions cannot replace them', async () => {
  const config = configFor('custom', 'configured-model');
  const functions = [{ name: 'owner_function', parameters: { type: 'object' } }];
  config.ai.providers = { custom: { functions: JSON.stringify(functions) } };
  const { calls } = await invoke(adapters[3], { tools: [{ type: 'web_search' }], functions: [{ name: 'injected' }] }, config);
  assert.equal(calls[0].body.tools, undefined);
  assert.deepEqual(calls[0].body.functions, functions);
});

test('custom rpcKey and credential-free endpoints do not spend the stored key', async () => {
  const byo = await invoke(adapters[3], { model: 'other-model', rpcKey: 'synthetic-rpc-key', max_tokens: 64000 });
  assert.equal(byo.response.status, 200);
  assert.equal(byo.calls[0].headers.authorization, 'Bearer synthetic-rpc-key');
  assert.equal(byo.calls[0].body.max_tokens, 64000);
  let body;
  const result = await proxyCustomRPC({ payload: { model: 'public-model', rpcUrl: 'https://public.example.test', max_tokens: 5000 },
    secrets: {}, config: {}, auth: { scopes: { ai: true, custom_rpc: true } },
    deps: { log: () => {}, safeFetch: async (_, init) => {
      assert.equal(init.headers.authorization, undefined);
      body = JSON.parse(init.body);
      return Response.json({ completion: 'Synthetic output' });
    } },
  });
  assert.equal(result.status, 200);
  assert.equal(body.max_tokens, 5000);
});

test('a session that stores a retired transcription model keeps its name and reaches gpt-transcribe', async () => {
  for (const stored of ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe']) {
    for (const model of [stored, 'gpt-transcribe']) {
      const formData = new FormData();
      formData.set('file', new File(['synthetic audio'], 'clip.wav'));
      formData.set('model', model);
      const calls = [];
      const result = await transcribe({ transcribeRequest: normalizeTranscribeRequestPayload({ formData }),
        config: { ai: { models: { transcription: { provider: 'openai', model: stored } } } },
        secrets: { openaiKey: 'synthetic-session-key' },
        deps: { json: (body, status) => Response.json(body, { status }), safeFetch: async (_, init) => {
          calls.push(init.body.get('model'));
          return Response.json({ text: 'Synthetic transcript' });
        } },
      });
      // The stored name is still the only one allowed: a request naming the replacement is a swap.
      assert.equal(result.status, model === stored ? 200 : 403);
      assert.deepEqual(calls, model === stored ? ['gpt-transcribe'] : []);
    }
  }
});

test('transcription accepts only the configured session model and leaves BYO unchanged', async () => {
  for (const apiKey of ['', 'synthetic-byo-key']) {
    for (const model of ['whisper-1', 'gpt-transcribe']) {
      const formData = new FormData();
      formData.set('file', new File(['synthetic audio'], 'clip.wav'));
      formData.set('model', model);
      if (apiKey) formData.set('apiKey', apiKey);
      const calls = [];
      const result = await transcribe({ transcribeRequest: normalizeTranscribeRequestPayload({ formData }),
        config: { ai: { transcription: { provider: 'openai', model: 'whisper-1' } } },
        secrets: { openaiKey: 'synthetic-session-key' },
        deps: { json: (body, status) => Response.json(body, { status }), safeFetch: async (_, init) => {
          calls.push(init.body.get('model'));
          return Response.json({ text: 'Synthetic transcript' });
        } },
      });
      const allowed = apiKey || model === 'whisper-1';
      assert.equal(result.status, allowed ? 200 : 403);
      // OpenAI retires whisper-1 for every key, so a participant's own key gets the replacement too.
      assert.deepEqual(calls, allowed ? ['gpt-transcribe'] : []);
      if (!allowed) assert.equal((await result.json()).reason, 'ai_model_not_allowed');
    }
  }
});

for (const [provider, model] of [['openrouter', 'openai/gpt-5'], ['openrouter', 'deepseek/deepseek-r1'], ['custom', 'deepseek-r1'], ['custom', 'owner-reasoner']]) {
  test(`${provider}: the configured thinking model gets a reasoning budget regardless of its name (${model})`, async () => {
    const adapter = adapters.find(([name]) => name === provider);
    const config = configFor(provider, adapter[2]);
    config.ai.models.thinking = model;
    for (const [requested, expected] of [[64000, 16000], [700, 700]]) {
      const payload = { model, thinking: false, max_tokens: requested, reasoning_effort: 'high' };
      const bounded = boundSessionAiRequest({ provider, payload, config });
      assert.equal(bounded.payload.thinking, true, 'The saved model selection, not a caller flag, determines reasoning');
      assert.equal(bounded.payload.reasoning_effort, 'low');
      const { response, calls } = await invoke(adapter, payload, config);
      assert.equal(response.status, 200);
      // OpenRouter names the same limit max_tokens.
      const [field, other] = provider === 'openrouter' ? ['max_tokens', 'max_completion_tokens'] : ['max_completion_tokens', 'max_tokens'];
      assert.equal(calls[0].body[field], expected);
      assert.equal(calls[0].body[other], undefined);
    }
    const photo = await invoke(adapter, { model, taskType: 'summarize', max_tokens: 1200 }, config);
    const sent = photo.calls[0].body;
    assert.equal(sent.max_completion_tokens ?? sent.max_tokens, 1200, 'A smaller caller bound still wins');
  });
}

test('only explicit group labeling adds the curated diarization model', () => {
  const request = { provider: 'openai', model: 'gpt-4o-transcribe-diarize' };
  assert.equal(isSessionTranscriptionModelAllowed(request), false);
  assert.equal(isSessionTranscriptionModelAllowed({ ...request, groupSpeakerLabels: true }), true);
  assert.equal(isSessionTranscriptionModelAllowed({ ...request, model: 'unbounded-model', groupSpeakerLabels: true }), false);
  assert.equal(isSessionTranscriptionModelAllowed({ ...request, config: { ai: { transcription: { provider: 'custom' } } }, groupSpeakerLabels: true }), false);
});

test('a session set to a faster OpenAI tier sends it on its text calls, and only to OpenAI', async () => {
  const fastConfig = (provider, model) => {
    const config = configFor(provider, model);
    config.ai.serviceTier = 'priority';
    return config;
  };
  // With no setting, or the default one, the request is exactly as before.
  for (const adapter of adapters) {
    const [provider, , model] = adapter;
    const today = await invoke(adapter, { taskType: 'interview-map', service_tier: 'priority' });
    const explicit = configFor(provider, model);
    explicit.ai.serviceTier = 'default';
    const same = await invoke(adapter, { taskType: 'interview-map', service_tier: 'priority' }, explicit);
    assert.deepEqual(same.calls, today.calls, provider);
    const fast = await invoke(adapter, { taskType: 'interview-map' }, fastConfig(provider, model));
    if (provider === 'openai') {
      assert.equal(today.calls[0].body.service_tier, 'default');
      assert.equal(fast.calls[0].body.service_tier, 'priority');
      // Nothing but the tier changes.
      assert.deepEqual({ ...fast.calls[0].body, service_tier: 'default' }, (await invoke(adapter, { taskType: 'interview-map' })).calls[0].body);
    } else {
      assert.deepEqual(fast.calls, (await invoke(adapter, { taskType: 'interview-map' })).calls, provider);
    }
  }
  // Every session task through the policy, drafting first; an unknown value is the default.
  for (const taskType of ['interview-map', 'interview-opening', 'analysis', 'generate', 'session-agent', '']) {
    assert.equal(boundSessionAiRequest({ provider: 'openai', config: fastConfig('openai', 'gpt-6.1-sol'), payload: { taskType, model: 'gpt-6.1-sol' } }).payload.service_tier, 'priority', taskType);
  }
  const odd = configFor('openai', 'gpt-6.1-sol');
  odd.ai.serviceTier = 'turbo';
  assert.equal(boundSessionAiRequest({ provider: 'openai', config: odd, payload: { model: 'gpt-6.1-sol' } }).payload.service_tier, 'default');
});

test('a faster tier OpenAI refuses is asked again, once, at the default tier', async () => {
  const config = configFor('openai', 'gpt-6.1-sol');
  config.ai.serviceTier = 'priority';
  const run = async (first) => {
    const bodies = [];
    const fetch = async (url, init) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? first() : Response.json({ output_text: 'answer' });
    };
    const response = await proxyOpenAI({ payload: { model: 'gpt-6.1-sol', taskType: 'interview-map', messages: [{ role: 'user', content: 'Synthetic request' }] },
      config, secrets: { openaiKey: 'synthetic-session-key' }, auth: { address: '0xabc', scopes: { ai: true } },
      deps: { fetch, json: (body, status, headers) => Response.json(body, { status, headers }), log: () => {} },
    });
    return { response, tiers: bodies.map((body) => body.service_tier) };
  };
  const refused = (error) => () => Response.json({ error }, { status: 400 });
  for (const error of [
    { message: 'Unsupported value for service_tier.', param: 'service_tier' },
    { message: 'The priority service tier is not available for this model.' },
  ]) {
    const { response, tiers } = await run(refused(error));
    assert.equal(response.status, 200);
    assert.deepEqual(tiers, ['priority', 'default']);
  }
  // Any other refusal or failure is not retried.
  for (const first of [refused({ message: 'Invalid input.', param: 'input' }), () => Response.json({ error: { message: 'busy' } }, { status: 429 })]) {
    const { response, tiers } = await run(first);
    assert.notEqual(response.status, 200);
    assert.deepEqual(tiers, ['priority']);
  }
  // A refusal at the default tier is the provider's answer, as before.
  const plain = configFor('openai', 'gpt-6.1-sol');
  const bodies = [];
  const response = await proxyOpenAI({ payload: { model: 'gpt-6.1-sol', messages: [{ role: 'user', content: 'Synthetic request' }] },
    config: plain, secrets: { openaiKey: 'synthetic-session-key' }, auth: { address: '0xabc', scopes: { ai: true } },
    deps: { fetch: async (url, init) => { bodies.push(JSON.parse(init.body)); return refused({ message: 'Unsupported value for service_tier.', param: 'service_tier' })(); }, json: (body, status, headers) => Response.json(body, { status, headers }), log: () => {} },
  });
  assert.equal(response.status, 400);
  assert.equal(bodies.length, 1);
});
