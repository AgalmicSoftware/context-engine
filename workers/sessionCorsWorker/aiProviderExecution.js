import { AI_MODEL_NOT_ALLOWED, boundSessionAiRequest } from './aiRequestPolicy.js';
import { STRICT_HTTPS_NO_CREDENTIALS_POLICY } from './outboundUrlSafetyBinding.js';
import { DEFAULT_AI_MODEL, DEFAULT_ANTHROPIC_MODEL } from '../../shared/aiDefaults.mjs';
import { fitReasoningEffort, isOpenAiReasoningModel, takesReasoningEffort, toModelLeaf } from '../../shared/aiModelFamily.mjs';
import {
  applyChatCompletionBudget,
  isChatReasoningModel,
  resolveResponsesOutputTokens,
  usesOpenAiResponsesApi,
} from './aiModelParams.js';
import {
  json as jsonResponse,
} from './responseKvHelpers.js';
import { toStr } from './stringCoercion.js';
import { WORKERS_AI_PROVIDER, WORKERS_AI_TASK, workersAiModel } from '../../shared/workersAiModels.mjs';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
// Route only to providers that keep no prompts or replies (zero data retention), never to ones that
// may store them, and only to ones that take every parameter sent, so a JSON schema is never ignored.
// A session's `ai.openrouterZdr`: 'off' lets OpenRouter route to any provider; anything else, a config that says
// nothing included, asks only for providers with zero data retention. Calls on a caller's own key follow it too.
// `require_parameters` is about the reply's format, not privacy, so it is always sent.
const OPENROUTER_ZDR_ONLY = Object.freeze({ zdr: true, data_collection: 'deny' });
const openRouterZdrOnly = (config) => config?.ai?.openrouterZdr !== 'off';

export const CUSTOM_RPC_URL_OVERRIDE_REQUIRES_REQUEST_KEY_ERROR =
  'Custom provider rpcUrl override requires a request apiKey/rpcKey.';

export const extractOpenAiCompletion = (data, useResponses = false) => {
  if (!data || typeof data !== 'object') return '';
  if (useResponses) {
    if (typeof data.output_text === 'string') return data.output_text;
    if (Array.isArray(data.output)) {
      const parts = [];
      const push = (value) => {
        if (typeof value === 'string' && value.trim() !== '') parts.push(value);
      };
      data.output.forEach((item) => {
        if (!item || typeof item !== 'object') return;
        push(item.text);
        push(item.output_text);
        const content = item.content ?? item.message?.content;
        if (Array.isArray(content)) {
          content.forEach((part) => {
            if (part && typeof part === 'object') {
              push(part.text);
              push(part.output_text);
            } else {
              push(part);
            }
          });
        } else if (content && typeof content === 'object') {
          push(content.text);
          push(content.output_text);
        } else {
          push(content);
        }
      });
      return parts.join('');
    }
    return '';
  }
  return data?.choices?.[0]?.message?.content || '';
};

const normalizeComparableRpcUrl = (raw) => {
  const url = toStr(raw).trim();
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${path}${parsed.search}`;
  } catch {
    return url.replace(/\/+$/, '');
  }
};

const resolveJson = (deps) => deps?.json || jsonResponse;

// A response_format's JSON schema, from the Chat Completions or Responses shape.
const jsonSchemaOf = (format) => {
  if (format?.type !== 'json_schema') return null;
  const schema = format.json_schema?.schema ?? format.schema;
  return schema && typeof schema === 'object' ? schema : null;
};

// The Responses API takes a schema's name and fields at the top of text.format.
const toResponsesTextFormat = (format) => (
  format?.type === 'json_schema' && format.json_schema && typeof format.json_schema === 'object'
    ? { type: 'json_schema', ...format.json_schema }
    : format
);

// Effort and a JSON schema go in output_config, for the Claude models the shared
// rule knows; older ones keep a plain request. A JSON object with no schema has
// no Claude form, so its request relies on the prompt's wording.
const claudeOutputConfig = ({ model, effort, responseFormat }) => {
  if (!takesReasoningEffort(model)) return null;
  const schema = jsonSchemaOf(responseFormat);
  const config = {
    ...(effort ? { effort: fitReasoningEffort(model, effort) } : {}),
    ...(schema ? { format: { type: 'json_schema', schema } } : {}),
  };
  return Object.keys(config).length ? config : null;
};

export const proxyAnthropic = async ({
  payload,
  signal,
  secrets,
  config,
  baseHeaders,
  deps,
  constants,
} = {}) => {
  const json = resolveJson(deps);
  const fetchImpl = deps?.fetch || fetch;
  const payloadKey = toStr(payload?.apiKey).trim();
  const key = payloadKey || toStr(secrets?.anthropicKey).trim();
  if (!key) {
    return json({ error: 'Server misconfigured: anthropicKey is missing.' }, 401, baseHeaders);
  }

  const policy = boundSessionAiRequest({ payload, provider: 'anthropic', config, requestKey: payloadKey });
  if (!policy.ok) return json({ error: policy.error, reason: policy.reason }, 403, baseHeaders);
  payload = policy.payload;

  const {
    model,
    max_tokens,
    messages,
    prompt,
    max_tokens_to_sample,
    reasoning_effort,
    response_format,
  } = payload || {};
  const claudeModel = model || DEFAULT_ANTHROPIC_MODEL;
  // Anthropic takes the system prompt as its own field, not as a message.
  const system = (Array.isArray(messages) ? messages : [])
    .filter((message) => message?.role === 'system')
    .map((message) => toStr(message.content))
    .join('\n\n');
  // No temperature: current Claude models refuse it (Opus 5.5 and Fable 5.1 any value,
  // Sonnet and Haiku 5.5 anything but the default), so they sample at their default.
  const body = messages
    ? {
        model: claudeModel,
        max_tokens: max_tokens ?? 4096,
        ...(system ? { system } : {}),
        messages: Array.isArray(messages) ? messages.filter((message) => message?.role !== 'system') : messages,
      }
    : {
        model: claudeModel,
        max_tokens: max_tokens ?? max_tokens_to_sample ?? 4096,
        messages: [{ role: 'user', content: String(prompt || '') }],
      };
  const outputConfig = claudeOutputConfig({ model: claudeModel, effort: reasoning_effort, responseFormat: response_format });
  if (outputConfig) body.output_config = outputConfig;

  const response = await fetchImpl(constants?.anthropicUrl || ANTHROPIC_URL, {
    ...(signal ? { signal } : {}),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      'x-api-key': key,
    },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const retryAfter = response.headers?.get?.('retry-after');
    const responseHeaders = new Headers(baseHeaders);
    if (retryAfter) responseHeaders.set('retry-after', retryAfter);
    return json({ error: data?.error?.message || 'Anthropic error', details: data }, response.status,
      retryAfter ? responseHeaders : baseHeaders);
  }

  // A refusal or an empty answer is a failure the caller sees, not blank text.
  if (data?.stop_reason === 'refusal') {
    return json({ error: 'Claude declined this request.', reason: 'ai_refused', details: data }, 422, baseHeaders);
  }
  // Models that think reply with thinking blocks before the answer, so the reply is its text blocks.
  const completion = (Array.isArray(data?.content) ? data.content : [])
    .filter((block) => block?.type === 'text')
    .map((block) => toStr(block.text))
    .join('');
  if (!completion.trim()) {
    const error = data?.stop_reason === 'max_tokens'
      ? 'Claude used its whole token budget before answering.'
      : 'Claude returned an empty answer.';
    return json({ error, reason: 'ai_empty', details: data }, 422, baseHeaders);
  }
  return json({ completion, raw: data }, 200, baseHeaders);
};

export const proxyOpenAI = async ({
  payload,
  signal,
  secrets,
  config,
  baseHeaders,
  deps,
  constants,
} = {}) => {
  const json = resolveJson(deps);
  const fetchImpl = deps?.fetch || fetch;
  const payloadKey = toStr(payload?.apiKey).trim();
  const key = payloadKey || toStr(secrets?.openaiKey).trim();
  if (!key) {
    return json({ error: 'Server misconfigured: openaiKey is missing.' }, 401, baseHeaders);
  }

  const policy = boundSessionAiRequest({ payload, provider: 'openai', config, requestKey: payloadKey });
  if (!policy.ok) return json({ error: policy.error, reason: policy.reason }, 403, baseHeaders);
  payload = policy.payload;

  const {
    model,
    temperature,
    max_tokens,
    max_output_tokens,
    messages,
    prompt,
    response_format,
    max_completion_tokens,
    reasoning_effort,
  } = payload || {};
  const requestedEndpoint = toStr(payload?.endpoint).trim();
  const defaultModel = model || DEFAULT_AI_MODEL;
  const useResponses = usesOpenAiResponsesApi({
    provider: 'openai',
    model: defaultModel,
    endpoint: requestedEndpoint,
  });
  const isReasoning = isChatReasoningModel({ model: defaultModel, thinking: payload?.thinking === true });

  const body = useResponses
    ? {
        model: defaultModel,
        input: messages || prompt || '',
        store: false,
      }
    : {
        model: defaultModel,
        messages: messages || [{ role: 'user', content: String(prompt || '') }],
      };

  body.service_tier = ['fast', 'priority', 'default', 'auto'].includes(payload?.service_tier) ? payload.service_tier : 'default';

  if (useResponses) {
    if (response_format) body.text = { format: toResponsesTextFormat(response_format) };
    if (payload?.tools) body.tools = payload.tools;
    if (payload?.functions && !payload?.tools) body.functions = payload.functions;
    body.reasoning = { effort: fitReasoningEffort(defaultModel, reasoning_effort || 'low') };
    body.max_output_tokens = resolveResponsesOutputTokens({
      max_output_tokens,
      max_completion_tokens,
      max_tokens,
      fallback: 16000,
    });
  } else {
    if (response_format) body.response_format = response_format;
    if (payload?.tools) body.tools = payload.tools;
    if (payload?.functions && !payload?.tools) body.functions = payload.functions;
    if (reasoning_effort && isOpenAiReasoningModel(body.model)) {
      body.reasoning_effort = fitReasoningEffort(body.model, reasoning_effort);
    }
    applyChatCompletionBudget({
      body,
      model: body.model,
      thinking: isReasoning,
      max_tokens,
      max_completion_tokens,
      temperature,
    });
  }

  const send = () => fetchImpl(
    useResponses
      ? (constants?.openAiResponsesUrl || OPENAI_RESPONSES_URL)
      : (constants?.openAiChatUrl || OPENAI_CHAT_URL),
    {
      ...(signal ? { signal } : {}),
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    }
  );
  let response = await send();
  let data = await response.json().catch(() => ({}));
  // A model or account that refuses the faster tier gets the request again, once, at the default tier.
  if (response.status === 400 && body.service_tier !== 'default' && body.service_tier !== 'auto' &&
      (data?.error?.param === 'service_tier' || /service[_ ]tier/i.test(String(data?.error?.message || '')))) {
    body.service_tier = 'default';
    response = await send();
    data = await response.json().catch(() => ({}));
  }
  if (!response.ok) {
    const retryAfter = response.headers?.get?.('retry-after');
    const responseHeaders = new Headers(baseHeaders);
    if (retryAfter) responseHeaders.set('retry-after', retryAfter);
    return json({ error: data?.error?.message || 'OpenAI error', details: data }, response.status,
      retryAfter ? responseHeaders : baseHeaders);
  }
  const completion = extractOpenAiCompletion(data, useResponses);
  return json({ completion, raw: data }, 200, baseHeaders);
};

export const proxyOpenRouter = async ({
  payload,
  signal,
  secrets,
  config,
  baseHeaders,
  deps,
  constants,
} = {}) => {
  const json = resolveJson(deps);
  const fetchImpl = deps?.fetch || fetch;
  const payloadKey = toStr(payload?.apiKey).trim();
  const key = payloadKey || toStr(secrets?.openrouterKey).trim();
  if (!key) {
    return json({ error: 'Server misconfigured: openrouterKey is missing.' }, 401, baseHeaders);
  }

  const policy = boundSessionAiRequest({ payload, provider: 'openrouter', config, requestKey: payloadKey });
  if (!policy.ok) return json({ error: policy.error, reason: policy.reason }, 403, baseHeaders);
  payload = policy.payload;

  const {
    model,
    temperature,
    max_tokens,
    messages,
    prompt,
    response_format,
    max_completion_tokens,
    reasoning_effort,
  } = payload || {};
  const isReasoning = isChatReasoningModel({ model, thinking: payload?.thinking === true, provider: 'openrouter' });

  const zdrOnly = openRouterZdrOnly(config);
  const body = {
    model: model || 'openrouter/auto',
    messages: messages || [{ role: 'user', content: String(prompt || '') }],
    provider: { ...(zdrOnly ? OPENROUTER_ZDR_ONLY : {}), require_parameters: true },
  };
  // A JSON object with no schema has no Claude form, as on the direct Claude path: sent with `require_parameters`
  // it would leave OpenRouter no provider to route to, so the request relies on the prompt's wording.
  const schemalessToClaude = response_format?.type === 'json_object' && toModelLeaf(body.model).startsWith('claude-');
  if (response_format && !schemalessToClaude) body.response_format = response_format;
  if (payload?.tools) body.tools = payload.tools;
  if (payload?.functions && !payload?.tools) body.functions = payload.functions;
  if (reasoning_effort) body.reasoning_effort = fitReasoningEffort(body.model, reasoning_effort);

  applyChatCompletionBudget({
    body,
    model: body.model,
    thinking: isReasoning,
    max_tokens,
    max_completion_tokens,
    temperature,
  });
  // OpenRouter's own name for the same limit, which every model there takes.
  body.max_tokens = body.max_completion_tokens;
  delete body.max_completion_tokens;

  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${key}`,
  };
  const ref = payload?.referer || payload?.referrer || payload?.appUrl || payload?.origin;
  const title = payload?.appName || payload?.title;
  if (ref) headers['HTTP-Referer'] = ref;
  if (title) headers['X-Title'] = title;

  const response = await fetchImpl(constants?.openRouterChatUrl || OPENROUTER_CHAT_URL, {
    ...(signal ? { signal } : {}),
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const retryAfter = response.headers?.get?.('retry-after');
    const responseHeaders = new Headers(baseHeaders);
    if (retryAfter) responseHeaders.set('retry-after', retryAfter);
    // OpenRouter answers 404 when no provider fits what was asked, which under this setting is most likely the filter.
    const noRoute = zdrOnly && response.status === 404
      ? ` This session only uses providers with zero data retention, and ${body.model} may have none.`
      : '';
    return json({ error: `${data?.error?.message || 'OpenRouter error'}${noRoute}`, details: data }, response.status,
      retryAfter ? responseHeaders : baseHeaders);
  }

  const completion = data?.choices?.[0]?.message?.content || '';
  // A model that spent its whole limit thinking returns no answer at all: an error the caller can show or retry,
  // as on Cloudflare's models, where an empty text would pass for a reply.
  if (!toStr(completion).trim() && data?.choices?.[0]?.finish_reason === 'length') {
    return json({ error: 'The model ran out of room before it answered. Try again, or use a lower reasoning effort.', reason: 'ai_empty' },
      422, baseHeaders);
  }
  return json({ completion, raw: data }, 200, baseHeaders);
};

// The answer in a Workers AI reply: { response }, a chat completion, or
// Responses output. Only parts known to be answer text are read, never a
// reasoning model's thinking, which can name participants. Some models also
// write their thinking inline, ending with </think>, with or without the
// opening tag, so only text after the last </think> counts, and thinking left
// open is dropped. An answer that itself mentions </think> loses what comes
// before it; that is the price of never showing thinking.
const answerText = (parts) => (Array.isArray(parts) ? parts : [])
  .filter((part) => ['text', 'output_text'].includes(part?.type) && typeof part.text === 'string')
  .map((part) => part.text).join('');
const workersAiReply = (data) => {
  if (typeof data?.response === 'string' && data.response.trim()) return data.response;
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return answerText(content);
  if (typeof data?.output_text === 'string') return data.output_text;
  return (Array.isArray(data?.output) ? data.output : [])
    .filter((item) => item?.type === 'message').map((item) => answerText(item.content)).join('');
};
export const workersAiAnswer = (data) => {
  const afterThinking = workersAiReply(data).split(/<\/think>/i).pop();
  return afterThinking.replace(/<think>[\s\S]*$/i, '').trim();
};

// Cloudflare's messages for a busy or rate-limited model: out of capacity
// (3040), the account's daily allocation used (3036), or a plain 429.
const WORKERS_AI_BUSY = /\b(?:3036|3040|429)\b|capacity|rate limit|too many requests/i;

// The Session Agent's answers on Workers AI, through the Worker's own AI
// binding, billed to the Cloudflare account that hosts it. Only that task may
// use it. No request key pays for it, so every call takes the session's model,
// token ceiling and limits. Cloudflare's own error text never reaches the page.
export const proxyWorkersAi = async ({ payload, config, env, baseHeaders, deps } = {}) => {
  const json = resolveJson(deps);
  if (payload?.taskType !== WORKERS_AI_TASK) {
    return json({ error: 'Cloudflare’s models answer only the Session Agent.', reason: 'workers_ai_task_not_allowed' }, 403, baseHeaders);
  }
  const ai = env?.AI;
  if (typeof ai?.run !== 'function') {
    return json({
      error: 'This Session Worker has no Workers AI binding. Redeploy it to use Cloudflare’s models.',
      reason: 'workers_ai_unbound',
    }, 503, baseHeaders);
  }
  const policy = boundSessionAiRequest({ payload, provider: WORKERS_AI_PROVIDER, config });
  if (!policy.ok) return json({ error: policy.error, reason: policy.reason }, 403, baseHeaders);
  const { model, messages, prompt, max_tokens: maxTokens } = policy.payload;
  const listed = workersAiModel(model);
  if (!listed) return json({ error: AI_MODEL_NOT_ALLOWED.error, reason: AI_MODEL_NOT_ALLOWED.reason }, 403, baseHeaders);
  const inputs = {
    messages: Array.isArray(messages) ? messages : [{ role: 'user', content: String(prompt || '') }],
    [listed.tokenField]: maxTokens,
    ...(listed.reasoningEffort ? { reasoning_effort: listed.reasoningEffort } : {}),
  };
  let data;
  try {
    data = await ai.run(listed.id, inputs);
  } catch (error) {
    const busy = WORKERS_AI_BUSY.test(toStr(error?.message));
    return json(busy
      ? { error: 'Cloudflare’s AI is busy. Try again shortly.', reason: 'workers_ai_busy' }
      : { error: 'Cloudflare’s AI couldn’t answer. Try again.', reason: 'workers_ai_failed' },
    busy ? 429 : 502, baseHeaders);
  }
  const completion = workersAiAnswer(data);
  if (!completion) {
    return json({ error: 'Cloudflare’s AI returned an empty answer.', reason: 'ai_empty' }, 422, baseHeaders);
  }
  // Only the answer leaves: the raw reply can hold the model's thinking.
  return json({ completion }, 200, baseHeaders);
};

export const proxyCustomRPC = async ({
  payload,
  signal,
  secrets,
  config,
  baseHeaders,
  deps,
  auth,
} = {}) => {
  const json = resolveJson(deps);
  const safeFetch = deps?.safeFetch;
  const isBlockedOutboundUrl = deps?.isBlockedOutboundUrl || (() => false);
  const payloadRpcUrl = toStr(payload?.rpcUrl).trim();
  const secretRpcUrl = toStr(secrets?.customRpcUrl).trim();
  const payloadKey = toStr(payload?.apiKey || payload?.rpcKey).trim();
  const secretKey = toStr(secrets?.customRpcKey).trim();
  const requestOverridesRpcUrl = (
    !!payloadRpcUrl &&
    normalizeComparableRpcUrl(payloadRpcUrl) !== normalizeComparableRpcUrl(secretRpcUrl)
  );
  if (!payloadKey && requestOverridesRpcUrl && (secretRpcUrl || secretKey)) {
    return json({ error: CUSTOM_RPC_URL_OVERRIDE_REQUIRES_REQUEST_KEY_ERROR }, 400, baseHeaders);
  }

  const rpcUrl = payloadRpcUrl || secretRpcUrl;
  if (!rpcUrl) {
    return json({ error: 'Server misconfigured: customRpcUrl is missing.' }, 400, baseHeaders);
  }
  let parsedRpcUrl;
  try {
    parsedRpcUrl = new URL(rpcUrl);
  } catch {
    return json({ error: 'Custom RPC URL target is not allowed' }, 403, baseHeaders);
  }
  if (parsedRpcUrl.protocol !== 'https:') {
    return json({ error: 'Custom RPC must use HTTPS' }, 403, baseHeaders);
  }
  if (parsedRpcUrl.username || parsedRpcUrl.password) {
    return json({ error: 'Custom RPC URL must not contain credentials' }, 403, baseHeaders);
  }
  if (!auth || !auth?.scopes) {
    return json({ error: 'Custom RPC requires authentication' }, 403, baseHeaders);
  }
  const walletAddress = toStr(auth?.address || auth?.walletAddress || auth?.sub).trim().toLowerCase();
  // A debug line: written only when the Worker's debug logs are on, never by default.
  if (typeof deps?.log === 'function') deps.log('[ai] custom rpc request', {
    walletAddress: walletAddress || null,
    rpcDomain: parsedRpcUrl.hostname,
  });
  if (isBlockedOutboundUrl(rpcUrl)) {
    return json({ error: 'Custom RPC URL target is not allowed' }, 403, baseHeaders);
  }

  const policy = !payloadKey && secretKey
    ? boundSessionAiRequest({ payload, provider: 'custom', config, requestKey: payloadKey })
    : { ok: true, payload };
  if (!policy.ok) return json({ error: policy.error, reason: policy.reason }, 403, baseHeaders);
  payload = policy.payload;

  const {
    model,
    temperature,
    max_tokens,
    messages,
    prompt,
    response_format,
    max_completion_tokens,
    reasoning_effort,
  } = payload || {};
  const isReasoning = isChatReasoningModel({ model, thinking: payload?.thinking === true });

  const body = {
    model: model || DEFAULT_AI_MODEL,
    messages: messages || [{ role: 'user', content: String(prompt || '') }],
  };
  if (response_format) body.response_format = response_format;
  if (payload?.tools) body.tools = payload.tools;
  if (payload?.functions && !payload?.tools) body.functions = payload.functions;
  if (reasoning_effort && isOpenAiReasoningModel(body.model)) {
    body.reasoning_effort = fitReasoningEffort(body.model, reasoning_effort);
  }

  applyChatCompletionBudget({
    body,
    model: body.model,
    thinking: isReasoning,
    max_tokens,
    max_completion_tokens,
    temperature,
  });

  const key = payloadKey || secretKey;
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;

  if (typeof safeFetch !== 'function') {
    return json({ error: 'Custom provider outbound checks are unavailable.' }, 503, baseHeaders);
  }
  const response = await safeFetch(rpcUrl, {
    ...(signal ? { signal } : {}),
    outboundUrlPolicy: STRICT_HTTPS_NO_CREDENTIALS_POLICY,
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!(response instanceof Response)) {
    return json({ error: response?.error }, response?.status, baseHeaders);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const retryAfter = response.headers?.get?.('retry-after');
    const responseHeaders = new Headers(baseHeaders);
    if (retryAfter) responseHeaders.set('retry-after', retryAfter);
    return json({ error: data?.error?.message || 'Custom RPC error', details: data }, response.status,
      retryAfter ? responseHeaders : baseHeaders);
  }

  const completion =
    data?.choices?.[0]?.message?.content ||
    data?.completion ||
    data?.content?.[0]?.text ||
    '';
  return json({ completion, raw: data }, 200, baseHeaders);
};
