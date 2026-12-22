import test from 'node:test';
import assert from 'node:assert/strict';
import { corsHeaders } from './corsPrimitives.js';
import { DEFAULT_AI_MODEL } from '../../shared/aiDefaults.mjs';

import {
  CUSTOM_RPC_URL_OVERRIDE_REQUIRES_REQUEST_KEY_ERROR,
  proxyAnthropic,
  proxyCustomRPC,
  proxyOpenAI,
  proxyOpenRouter,
} from './aiProviderExecution.js';

const createJsonStub = () => (body, status, headers) => ({ body, status, headers });
const createCustomRpcAuth = (scopes = { ai: true }) => ({
  address: '0xAbC',
  scopes,
});

for (const proxy of [proxyAnthropic, proxyOpenAI, proxyOpenRouter, proxyCustomRPC]) {
  test(`${proxy.name} forwards cancellation and preserves the provider Retry-After header on failure`, async () => {
    const { signal } = new AbortController();
    const fetch = async (_, init) => {
      assert.equal(init.signal, signal);
      return Response.json({ error: { message: 'Busy' } }, { status: 429, headers: { 'Retry-After': '120' } });
    };
    const provider = new Map([[proxyAnthropic, 'anthropic'], [proxyOpenAI, 'openai'], [proxyOpenRouter, 'openrouter'], [proxyCustomRPC, 'custom']]).get(proxy);
    const result = await proxy({ signal, payload: { prompt: 'Test' }, config: { ai: { mode: provider } },
      secrets: { anthropicKey: 'synthetic', openaiKey: 'synthetic', openrouterKey: 'synthetic', customRpcUrl: 'https://rpc.example.test', customRpcKey: 'synthetic' },
      auth: createCustomRpcAuth(), baseHeaders: corsHeaders('https://app.example', ['https://app.example']),
      deps: { json: (body, status, headers) => Response.json(body, { status, headers }), fetch, safeFetch: fetch, log: () => {} },
    });
    assert.equal(result.status, 429);
    assert.equal(result.headers.get('retry-after'), '120');
    assert.equal(result.headers.get('Access-Control-Allow-Origin'), 'https://app.example');
    assert.equal(result.headers.get('Vary'), 'Origin');
  });
}

test('proxyAnthropic preserves missing worker anthropicKey failure before upstream fetch', async () => {
  let fetchCalled = false;

  const result = await proxyAnthropic({
    payload: { prompt: 'ping' },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Server misconfigured: anthropicKey is missing.' },
    status: 401,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyAnthropic preserves request apiKey precedence, prompt body shaping, and success normalization', async () => {
  let fetchArgs = null;

  const result = await proxyAnthropic({
    payload: {
      apiKey: ' sk-request ',
      prompt: 'hello',
      max_tokens_to_sample: 321,
      temperature: 0.4,
    },
    secrets: { anthropicKey: ' sk-worker ' },
    baseHeaders: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    deps: {
      json: createJsonStub(),
      fetch: async (...args) => {
        fetchArgs = args;
        return new Response(JSON.stringify({
          content: [{ type: 'text', text: 'pong' }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
    constants: {
      anthropicUrl: 'https://api.anthropic.example.test/v1/messages',
    },
  });

  assert.equal(fetchArgs?.[0], 'https://api.anthropic.example.test/v1/messages');
  assert.deepEqual(fetchArgs?.[1]?.headers, {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
    'x-api-key': 'sk-request',
  });
  assert.deepEqual(JSON.parse(fetchArgs?.[1]?.body), {
    model: 'claude-opus-5-5',
    max_tokens: 321,
    messages: [{ role: 'user', content: 'hello' }],
  });
  assert.deepEqual(result, {
    body: {
      completion: 'pong',
      raw: {
        content: [{ type: 'text', text: 'pong' }],
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('proxyAnthropic sends no temperature and answers with the text after thinking', async () => {
  let sent = null;
  const result = await proxyAnthropic({
    payload: {
      apiKey: 'sk-request',
      model: 'claude-opus-5-5',
      temperature: 0.2,
      max_tokens: 900,
      messages: [{ role: 'user', content: 'Summarize.' }],
    },
    secrets: {},
    baseHeaders: {},
    deps: {
      json: createJsonStub(),
      fetch: async (_url, init) => {
        sent = JSON.parse(init.body);
        return Response.json({
          content: [
            { type: 'thinking', thinking: '', signature: 'sig' },
            { type: 'text', text: 'Two ' },
            { type: 'text', text: 'points.' },
          ],
        });
      },
    },
  });

  assert.deepEqual(sent, {
    model: 'claude-opus-5-5',
    max_tokens: 900,
    messages: [{ role: 'user', content: 'Summarize.' }],
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.completion, 'Two points.');
});

const claudeRequest = async (payload, reply) => {
  let sent = null;
  const result = await proxyAnthropic({
    payload: { apiKey: 'sk-request', messages: [{ role: 'user', content: 'Map this.' }], ...payload },
    secrets: {},
    baseHeaders: {},
    deps: { json: createJsonStub(), fetch: async (_url, init) => { sent = JSON.parse(init.body); return Response.json(reply); } },
  });
  return { sent, result };
};

test('proxyAnthropic sends the effort and a JSON schema in output_config', async () => {
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
  for (const response_format of [
    { type: 'json_schema', json_schema: { name: 'result', schema, strict: true } },
    { type: 'json_schema', name: 'result', schema, strict: true },
  ]) {
    const { sent, result } = await claudeRequest(
      { model: 'claude-sonnet-5-5', reasoning_effort: 'none', response_format },
      { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn' },
    );
    // Claude has no none level, so the nearest one above it is sent.
    assert.deepEqual(sent.output_config, { effort: 'low', format: { type: 'json_schema', schema } });
    assert.equal(result.body.completion, '{"ok":true}');
  }
  // A JSON object without a schema has no Claude form; the prompt carries it.
  const plain = await claudeRequest(
    { model: 'claude-opus-5-5', reasoning_effort: 'medium', response_format: { type: 'json_object' } },
    { content: [{ type: 'text', text: '{}' }] },
  );
  assert.deepEqual(plain.sent.output_config, { effort: 'medium' });
  // Older Claude models keep a plain request.
  const older = await claudeRequest(
    { model: 'claude-haiku-4-5', reasoning_effort: 'low', response_format: { type: 'json_schema', json_schema: { schema } } },
    { content: [{ type: 'text', text: '{}' }] },
  );
  assert.equal('output_config' in older.sent, false);
});

test('proxyAnthropic sends a system message as its system field', async () => {
  const { sent, result } = await claudeRequest(
    { model: 'claude-opus-5-5', messages: [{ role: 'system', content: 'Rules.' }, { role: 'user', content: 'Map this.' }] },
    { content: [{ type: 'text', text: 'Mapped.' }] },
  );
  assert.equal(sent.system, 'Rules.');
  assert.deepEqual(sent.messages, [{ role: 'user', content: 'Map this.' }]);
  assert.equal(result.body.completion, 'Mapped.');
});

test('proxyAnthropic reports a refusal and an empty answer as errors', async () => {
  const refused = await claudeRequest({ model: 'claude-opus-5-5' }, { content: [], stop_reason: 'refusal' });
  assert.equal(refused.result.status, 422);
  assert.equal(refused.result.body.reason, 'ai_refused');
  assert.match(refused.result.body.error, /declined/);
  const truncated = await claudeRequest(
    { model: 'claude-opus-5-5' },
    { content: [{ type: 'thinking', thinking: '', signature: 'sig' }], stop_reason: 'max_tokens' },
  );
  assert.equal(truncated.result.status, 422);
  assert.equal(truncated.result.body.reason, 'ai_empty');
  assert.match(truncated.result.body.error, /token budget/);
  const blank = await claudeRequest({ model: 'claude-opus-5-5' }, { content: [{ type: 'text', text: '  ' }], stop_reason: 'end_turn' });
  assert.equal(blank.result.status, 422);
  assert.equal(blank.result.body.reason, 'ai_empty');
});

test('proxyOpenAI fits the effort to the model and flattens a JSON schema for Responses', async () => {
  const schema = { type: 'object', properties: {}, additionalProperties: false };
  let body;
  await proxyOpenAI({
    payload: { apiKey: 'sk-request', model: 'gpt-6.1-sol', prompt: 'Analyse.', reasoning_effort: 'none',
      response_format: { type: 'json_schema', json_schema: { name: 'analysis', schema, strict: true } } },
    secrets: {},
    deps: { json: createJsonStub(), fetch: async (_url, init) => { body = JSON.parse(init.body); return Response.json({ output_text: '{}' }); } },
  });
  assert.deepEqual(body.reasoning, { effort: 'low' });
  assert.deepEqual(body.text, { format: { type: 'json_schema', name: 'analysis', schema, strict: true } });
});

test('proxyAnthropic preserves upstream error fallback to Anthropic error', async () => {
  const result = await proxyAnthropic({
    payload: {
      apiKey: 'sk-request',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async () => new Response('{}', {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    },
  });

  assert.deepEqual(result, {
    body: {
      error: 'Anthropic error',
      details: {},
    },
    status: 502,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyOpenAI preserves missing worker openaiKey failure before upstream fetch', async () => {
  let fetchCalled = false;

  const result = await proxyOpenAI({
    payload: { prompt: 'ping' },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Server misconfigured: openaiKey is missing.' },
    status: 401,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyOpenAI preserves request apiKey precedence and responses request shaping', async () => {
  let fetchArgs = null;

  const result = await proxyOpenAI({
    payload: {
      apiKey: ' sk-request ',
      model: 'gpt-5',
      messages: [{ role: 'user', content: 'hello' }],
      response_format: { type: 'json_schema' },
      tools: [{ type: 'function', function: { name: 'lookup' } }],
      functions: [{ name: 'ignored-when-tools-exist' }],
      reasoning_effort: 'high',
    },
    secrets: { openaiKey: ' sk-worker ' },
    baseHeaders: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    deps: {
      json: createJsonStub(),
      fetch: async (...args) => {
        fetchArgs = args;
        return new Response(JSON.stringify({
          output: [{
            content: [
              { text: 'hello ' },
              { output_text: 'world' },
            ],
          }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
    constants: {
      openAiResponsesUrl: 'https://api.openai.example.test/v1/responses',
    },
  });

  assert.equal(fetchArgs?.[0], 'https://api.openai.example.test/v1/responses');
  assert.deepEqual(fetchArgs?.[1]?.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer sk-request',
  });
  assert.deepEqual(JSON.parse(fetchArgs?.[1]?.body), {
    model: 'gpt-5',
    service_tier: 'default',
    input: [{ role: 'user', content: 'hello' }],
    store: false,
    text: { format: { type: 'json_schema' } },
    tools: [{ type: 'function', function: { name: 'lookup' } }],
    reasoning: { effort: 'high' },
    max_output_tokens: 16000,
  });
  assert.deepEqual(result, {
    body: {
      completion: 'hello world',
      raw: {
        output: [{
          content: [
            { text: 'hello ' },
            { output_text: 'world' },
          ],
        }],
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('proxyOpenAI preserves chat-completions reasoning request shaping for non-responses models', async () => {
  let fetchArgs = null;

  const result = await proxyOpenAI({
    payload: {
      apiKey: 'sk-request',
      model: 'o3-mini',
      prompt: 'solve this',
      response_format: { type: 'json_object' },
      functions: [{ name: 'tool-a' }],
      reasoning_effort: 'medium',
      max_tokens: 222,
      temperature: 0.1,
    },
    secrets: { openaiKey: 'sk-worker' },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async (...args) => {
        fetchArgs = args;
        return new Response(JSON.stringify({
          choices: [{ message: { content: 'pong' } }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
    constants: {
      openAiChatUrl: 'https://api.openai.example.test/v1/chat/completions',
    },
  });

  assert.equal(fetchArgs?.[0], 'https://api.openai.example.test/v1/chat/completions');
  assert.deepEqual(JSON.parse(fetchArgs?.[1]?.body), {
    model: 'o3-mini',
    service_tier: 'default',
    messages: [{ role: 'user', content: 'solve this' }],
    response_format: { type: 'json_object' },
    functions: [{ name: 'tool-a' }],
    reasoning_effort: 'medium',
    max_completion_tokens: 222,
  });
  assert.deepEqual(result, {
    body: {
      completion: 'pong',
      raw: {
        choices: [{ message: { content: 'pong' } }],
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyOpenAI preserves upstream error fallback to OpenAI error', async () => {
  const result = await proxyOpenAI({
    payload: {
      apiKey: 'sk-request',
      model: 'gpt-4o-mini',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async () => new Response('{}', {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    },
  });

  assert.deepEqual(result, {
    body: {
      error: 'OpenAI error',
      details: {},
    },
    status: 502,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyOpenRouter preserves missing worker openrouterKey failure before upstream fetch', async () => {
  let fetchCalled = false;

  const result = await proxyOpenRouter({
    payload: { prompt: 'ping' },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Server misconfigured: openrouterKey is missing.' },
    status: 401,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyOpenRouter preserves request apiKey precedence, header shaping, and success normalization', async () => {
  let fetchArgs = null;

  const result = await proxyOpenRouter({
    payload: {
      apiKey: ' sk-request ',
      model: 'openai/o3-mini',
      prompt: 'hello',
      response_format: { type: 'json_schema' },
      tools: [{ type: 'function', function: { name: 'lookup' } }],
      functions: [{ name: 'ignored-when-tools-exist' }],
      reasoning_effort: 'high',
      max_tokens: 88,
      appUrl: 'https://app.example.test',
      appName: 'Context Engine',
    },
    secrets: { openrouterKey: ' sk-worker ' },
    baseHeaders: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    deps: {
      json: createJsonStub(),
      fetch: async (...args) => {
        fetchArgs = args;
        return new Response(JSON.stringify({
          choices: [{ message: { content: 'pong' } }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
    constants: {
      openRouterChatUrl: 'https://openrouter.example.test/api/v1/chat/completions',
    },
  });

  assert.equal(fetchArgs?.[0], 'https://openrouter.example.test/api/v1/chat/completions');
  assert.deepEqual(fetchArgs?.[1]?.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer sk-request',
    'HTTP-Referer': 'https://app.example.test',
    'X-Title': 'Context Engine',
  });
  assert.deepEqual(JSON.parse(fetchArgs?.[1]?.body), {
    model: 'openai/o3-mini',
    messages: [{ role: 'user', content: 'hello' }],
    provider: { zdr: true, data_collection: 'deny', require_parameters: true },
    response_format: { type: 'json_schema' },
    tools: [{ type: 'function', function: { name: 'lookup' } }],
    reasoning_effort: 'high',
    max_tokens: 88,
  });
  assert.deepEqual(result, {
    body: {
      completion: 'pong',
      raw: {
        choices: [{ message: { content: 'pong' } }],
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('proxyOpenRouter gives an open thinking model room to think and sends no temperature', async () => {
  let sent = null;
  await proxyOpenRouter({
    payload: { apiKey: 'sk-request', model: 'z-ai/glm-5.4', prompt: 'hello', temperature: 0.2 },
    deps: {
      json: createJsonStub(),
      fetch: async (_url, init) => {
        sent = JSON.parse(init.body);
        return Response.json({ choices: [{ message: { content: '{}' } }] });
      },
    },
  });
  assert.equal(sent.max_tokens, 16000);
  assert.equal(sent.max_completion_tokens, undefined);
  assert.equal(sent.temperature, undefined);
  // Only zero-data-retention providers that take every parameter sent.
  assert.deepEqual(sent.provider, { zdr: true, data_collection: 'deny', require_parameters: true });
});

test('proxyOpenRouter follows the session’s zero-data-retention setting, on a caller’s own key too', async () => {
  const ask = async (config, status = 200) => {
    let sent = null;
    const result = await proxyOpenRouter({
      payload: { apiKey: 'sk-request', model: 'z-ai/glm-5.3', prompt: 'hello' },
      config,
      deps: {
        json: createJsonStub(),
        fetch: async (_url, init) => {
          sent = JSON.parse(init.body);
          return status === 200
            ? Response.json({ choices: [{ message: { content: '{}' } }] })
            : Response.json({ error: { message: 'No endpoints found.' } }, { status });
        },
      },
    });
    return { sent, result };
  };
  const strict = { zdr: true, data_collection: 'deny', require_parameters: true };
  for (const ai of [undefined, {}, { openrouterZdr: 'only' }, { openrouterZdr: null }, { openrouterZdr: 'prefer' }]) {
    assert.deepEqual((await ask({ ai })).sent.provider, strict, JSON.stringify(ai));
  }
  // Off drops the privacy filter and keeps the format one.
  assert.deepEqual((await ask({ ai: { openrouterZdr: 'off' } })).sent.provider, { require_parameters: true });
  // With the filter on, a no-route refusal names the model and the likely reason; without it, or on another error, it doesn't.
  const refused = await ask({ ai: {} }, 404);
  assert.equal(refused.result.status, 404);
  assert.equal(refused.result.body.error,
    'No endpoints found. This session only uses providers with zero data retention, and z-ai/glm-5.3 may have none.');
  assert.equal((await ask({ ai: { openrouterZdr: 'off' } }, 404)).result.body.error, 'No endpoints found.');
  assert.equal((await ask({ ai: {} }, 429)).result.body.error, 'No endpoints found.');
});

test('proxyOpenRouter sends Claude no schemaless JSON format, and every other format as asked', async () => {
  const sentFormat = async (model, response_format) => {
    let sent = null;
    await proxyOpenRouter({
      payload: { apiKey: 'sk-request', model, prompt: 'hello', response_format },
      deps: {
        json: createJsonStub(),
        fetch: async (_url, init) => {
          sent = JSON.parse(init.body);
          return Response.json({ choices: [{ message: { content: '{}' } }] });
        },
      },
    });
    return sent.response_format;
  };
  const object = { type: 'json_object' };
  const schema = { type: 'json_schema', json_schema: { name: 'x', schema: { type: 'object' } } };
  // With require_parameters, a format Claude has no form for would leave no provider to route to.
  assert.equal(await sentFormat('anthropic/claude-opus-5.5', object), undefined);
  assert.equal(await sentFormat('anthropic/claude-sonnet-5.5', object), undefined);
  assert.deepEqual(await sentFormat('anthropic/claude-opus-5.5', schema), schema);
  assert.deepEqual(await sentFormat('z-ai/glm-5.4', object), object);
  assert.deepEqual(await sentFormat('openai/gpt-6.1-sol', object), object);
});

test('proxyOpenRouter reports a reply that ran out of room before any answer', async () => {
  const reply = async (message, finish_reason) => proxyOpenRouter({
    payload: { apiKey: 'sk-request', model: 'z-ai/glm-5.4', prompt: 'hello' },
    deps: { json: createJsonStub(), fetch: async () => Response.json({ choices: [{ message, finish_reason }] }) },
  });
  for (const content of [null, '', '  ']) {
    const empty = await reply({ content }, 'length');
    assert.equal(empty.status, 422);
    assert.equal(empty.body.reason, 'ai_empty');
    assert.match(empty.body.error, /ran out of room/);
  }
  // A cut-off answer is still an answer, and an empty one that finished is the model's own reply.
  assert.deepEqual([(await reply({ content: 'half' }, 'length')).status, (await reply({ content: '' }, 'stop')).status], [200, 200]);
});

test('proxyOpenRouter preserves upstream error fallback to OpenRouter error', async () => {
  const result = await proxyOpenRouter({
    payload: {
      apiKey: 'sk-request',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      fetch: async () => new Response('{}', {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    },
  });

  assert.deepEqual(result, {
    body: {
      error: 'OpenRouter error',
      details: {},
    },
    status: 503,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC preserves override-without-request-key rejection before fetch', async () => {
  let fetchCalled = false;

  const result = await proxyCustomRPC({
    payload: {
      rpcUrl: 'https://rpc.attacker.example.test/v1/chat/completions',
      prompt: 'ping',
    },
    secrets: {
      customRpcUrl: 'https://rpc.safe.example.test/v1/chat/completions',
      customRpcKey: 'sk-worker',
    },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: CUSTOM_RPC_URL_OVERRIDE_REQUIRES_REQUEST_KEY_ERROR },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC rejects non-https localhost targets before outbound-block checks', async () => {
  let fetchCalled = false;
  let outboundCheckCalled = false;

  const result = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'http://localhost:8545',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => {
        outboundCheckCalled = true;
        return true;
      },
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.equal(outboundCheckCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Custom RPC must use HTTPS' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC rejects non-https private-network targets before outbound-block checks', async () => {
  let fetchCalled = false;
  let outboundCheckCalled = false;

  const result = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'http://10.0.0.1:8545',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => {
        outboundCheckCalled = true;
        return true;
      },
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.equal(outboundCheckCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Custom RPC must use HTTPS' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC rejects custom RPC URLs with userinfo before fetch', async () => {
  let fetchCalled = false;
  const credentialedRpcUrl = new URL('https://rpc.example.test');
  credentialedRpcUrl.username = 'user';
  credentialedRpcUrl.password = 'pass';

  const result = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: credentialedRpcUrl.toString(),
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Custom RPC URL must not contain credentials' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC rejects missing auth or missing auth scopes before fetch', async () => {
  let fetchCalled = false;

  const missingAuthResult = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'https://rpc.example.test/v1/chat/completions',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  const missingScopesResult = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'https://rpc.example.test/v1/chat/completions',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: { address: '0xAbC' },
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(missingAuthResult, {
    body: { error: 'Custom RPC requires authentication' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
  assert.deepEqual(missingScopesResult, {
    body: { error: 'Custom RPC requires authentication' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC preserves blocked-target rejection before safeFetch', async () => {
  let fetchCalled = false;

  const result = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'https://127.0.0.1/v1/chat/completions',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => true,
      safeFetch: async () => {
        fetchCalled = true;
        return new Response();
      },
      log: () => {},
    },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Custom RPC URL target is not allowed' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC preserves non-Response passthrough from safeFetch', async () => {
  const result = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'https://rpc.example.test/v1/chat/completions',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      log: () => {},
      safeFetch: async () => ({ error: 'Redirect to blocked target', status: 403 }),
    },
  });

  assert.deepEqual(result, {
    body: { error: 'Redirect to blocked target' },
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC preserves upstream error fallback to Custom RPC error', async () => {
  const result = await proxyCustomRPC({
    payload: {
      apiKey: 'sk-request',
      rpcUrl: 'https://rpc.example.test/v1/chat/completions',
      prompt: 'ping',
    },
    secrets: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    auth: createCustomRpcAuth(),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      log: () => {},
      safeFetch: async () => new Response('{}', {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    },
  });

  assert.deepEqual(result, {
    body: {
      error: 'Custom RPC error',
      details: {},
    },
    status: 503,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('proxyCustomRPC allows authenticated requests without custom_rpc scope and preserves success normalization', async () => {
  let fetchArgs = null;
  const logCalls = [];

  const result = await proxyCustomRPC({
    payload: {
      apiKey: ' sk-request ',
      rpcUrl: 'https://rpc.example.test/eth',
      model: 'o3-mini',
      prompt: 'solve this',
      response_format: { type: 'json_schema' },
      tools: [{ type: 'function', function: { name: 'lookup' } }],
      functions: [{ name: 'ignored-when-tools-exist' }],
      reasoning_effort: 'low',
      max_tokens: 321,
      temperature: 0.3,
    },
    secrets: {
      customRpcUrl: 'https://rpc.secret.example.test/v1/chat/completions',
      customRpcKey: 'sk-worker',
    },
    baseHeaders: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    auth: createCustomRpcAuth({ ai: true }),
    deps: {
      json: createJsonStub(),
      isBlockedOutboundUrl: () => false,
      log: (...args) => {
        logCalls.push(args);
      },
      safeFetch: async (...args) => {
        fetchArgs = args;
        return new Response(JSON.stringify({
          content: [{ text: 'pong' }],
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  });

  assert.equal(fetchArgs?.[0], 'https://rpc.example.test/eth');
  assert.deepEqual(fetchArgs?.[1]?.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer sk-request',
  });
  assert.deepEqual(JSON.parse(fetchArgs?.[1]?.body), {
    model: 'o3-mini',
    messages: [{ role: 'user', content: 'solve this' }],
    response_format: { type: 'json_schema' },
    tools: [{ type: 'function', function: { name: 'lookup' } }],
    reasoning_effort: 'low',
    max_completion_tokens: 321,
  });
  assert.deepEqual(result, {
    body: {
      completion: 'pong',
      raw: {
        content: [{ text: 'pong' }],
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
  assert.deepEqual(logCalls, [[
    '[ai] custom rpc request',
    {
      walletAddress: '0xabc',
      rpcDomain: 'rpc.example.test',
    },
  ]]);
});

test('proxyOpenAI sends configured Astra mapping to Responses at the standard tier', async () => {
  let request;
  const result = await proxyOpenAI({
    payload: { model: 'gpt-6-astra', messages: [{ role: 'user', content: 'Map rating four.' }], reasoning_effort: 'low', service_tier: 'fast', temperature: 0.1, max_output_tokens: 8000, response_format: { type: 'json_object' } },
    secrets: { openaiKey: 'worker-test-key' },
    config: { ai: { models: { fast: 'gpt-6-astra' } } },
    deps: { json: createJsonStub(), fetch: async (url, init) => {
      request = { url, body: JSON.parse(init.body) };
      return new Response(JSON.stringify({ output_text: '{"responses":[{"questionId":"trust","answer":4,"confidence":1}]}' }));
    } },
  });
  assert.equal(result.status, 200);
  assert.equal(request.url, 'https://api.openai.com/v1/responses');
  assert.equal(request.body.model, 'gpt-6-astra');
  assert.equal(request.body.service_tier, 'default');
  assert.deepEqual(request.body.reasoning, { effort: 'low' });
  assert.deepEqual(request.body.text, { format: { type: 'json_object' } });
  assert.equal(request.body.max_output_tokens, 8000);
  assert.equal('temperature' in request.body, false);
  assert.equal('max_tokens' in request.body, false);
});


test('proxyOpenAI defaults missing model and processing options to standard Terra with low effort', async () => {
  let body;
  await proxyOpenAI({ payload: { prompt: 'Name this group.' }, secrets: { openaiKey: 'test-worker-key' }, deps: {
    json: createJsonStub(), fetch: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ output_text: 'Group label' }));
    },
  } });
  assert.equal(body.model, 'gpt-6.1-terra');
  assert.equal(body.service_tier, 'default');
  assert.deepEqual(body.reasoning, { effort: 'low' });
});

test('proxyOpenAI preserves owner-configured medium reasoning for Terra interview mapping', async () => {
  let body;
  await proxyOpenAI({ config: { ai: { reasoningEffort: 'medium' } }, payload: { model: DEFAULT_AI_MODEL, prompt: 'Map interview evidence.', reasoning_effort: 'medium', service_tier: 'default' }, secrets: { openaiKey: 'test-worker-key' }, deps: {
    json: createJsonStub(), fetch: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ output_text: '{"responses":[]}' }));
    },
  } });
  assert.equal(body.model, DEFAULT_AI_MODEL);
  assert.equal(body.service_tier, 'default');
  assert.deepEqual(body.reasoning, { effort: 'medium' });
});

test('custom AI fails closed when no checked outbound fetch is installed', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: 'Unsafe fallback' } }] });
  });
  const response = await proxyCustomRPC({ payload: { rpcUrl: 'https://provider.example.test/chat', prompt: 'Synthetic prompt' },
    auth: createCustomRpcAuth({ ai: true }), deps: { json: createJsonStub(), log: () => {} } });
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
});
