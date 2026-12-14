// The one rule for what each model family takes: which OpenAI API, which token
// field, which reasoning efforts, and whether it reads images. The client and
// the Session Worker both use it. A model it doesn't name keeps the plain Chat
// Completions path: max_tokens and temperature, and no reasoning effort.

export const toModelLeaf = (model) => String(model ?? '').trim().toLowerCase().split('/').pop() || '';

// The provider a model's name implies, or '' when it names none.
export const inferAiProviderFromModel = (model) => {
  const name = String(model ?? '').trim().toLowerCase();
  if (!name) return '';
  if (name.startsWith('claude')) return 'anthropic';
  if (/^(?:gpt-|o[1-9]|chatgpt)/.test(name)) return 'openai';
  if (name.startsWith('@cf/')) return 'workers-ai';
  return name.includes('/') ? 'openrouter' : '';
};

// gpt-5, gpt-5-mini, gpt-5.6-terra, gpt-6-astra, gpt-6.1-sol and so on.
const isGpt5Or6 = (leaf) => /^gpt-[56](?:$|[.-])/.test(leaf);
// o1, o3-mini, o4-mini and so on.
const isOSeries = (leaf) => /^o[1-9](?:$|-)/.test(leaf);

// GPT-5, GPT-6 and o-series models reason. They take a reasoning effort and,
// on Chat Completions, max_completion_tokens and no temperature.
export const isOpenAiReasoningModel = (model) => {
  const leaf = toModelLeaf(model);
  return isGpt5Or6(leaf) || isOSeries(leaf);
};

// OpenAI itself serves GPT-5 and GPT-6 models through the Responses API.
export const usesOpenAiResponsesApi = ({ provider = '', model = '', endpoint = '' } = {}) => {
  if (String(provider || '').trim().toLowerCase() !== 'openai') return false;
  const route = String(endpoint || '').trim().toLowerCase();
  return route === 'responses' || route.includes('/responses') || isGpt5Or6(toModelLeaf(model));
};

// Models whose provider documents room for a 32,000-token reply: GPT-5 and
// GPT-6 (128,000), the o-series (100,000), GPT-4.1 (32,768) and Claude from 4.5
// on (64,000 or more), and the open models listed for OpenRouter: GLM 5,
// DeepSeek V4, Kimi K3 and gpt-oss (over 100,000 on OpenRouter). GPT-4o and the
// GPT-5 chat models stop at 16,384, and a model this doesn't name is assumed to
// stop sooner too. OpenRouter spells Claude versions with a dot (claude-sonnet-4.5).
const takesLongReply = (model) => {
  const leaf = toModelLeaf(model);
  if (/-chat(?:$|-)/.test(leaf)) return false;
  return isGpt5Or6(leaf) || isOSeries(leaf) || /^gpt-4\.1(?:$|-)/.test(leaf) ||
    /^claude-(?:opus|sonnet|haiku|fable|mythos)-(?:[5-9]|4[.-][5-9])(?:$|[.-])/.test(leaf) ||
    /^(?:glm-5|deepseek-v4|kimi-k3|gpt-oss-)/.test(leaf);
};

// The reply room interview mapping asks for. The reply drafts an answer to
// every question, and a model's reasoning counts toward the same limit, so a
// long question list overflowed 8,000 and lost every draft. A model without
// the room keeps 8,000, which every model has taken so far, and so does a
// custom endpoint, whose model is whatever the endpoint says it is.
export const interviewMapOutputTokens = (model, provider = '') => (
  String(provider || '').trim().toLowerCase() !== 'custom' && takesLongReply(model) ? 32000 : 8000
);

// GPT-4o, GPT-4.1, GPT-5, GPT-6 and Claude models read images.
export const takesImageInput = (model) => /^(?:gpt-(?:4o|4\.1|[56])(?:$|[.-])|claude-)/.test(toModelLeaf(model));

// Reasoning efforts, lowest first, and the levels each family accepts as its
// provider documents them. Claude has no none or minimal level.
const LADDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const GPT_FULL = Object.freeze(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
const GPT_FROM_LOW = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const GPT_5 = Object.freeze(['minimal', 'low', 'medium', 'high']);
const GPT_5_POINT = Object.freeze(['none', 'low', 'medium', 'high']);
const LOW_TO_HIGH = Object.freeze(['low', 'medium', 'high']);
const CLAUDE = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

const reasoningEffortsOf = (model) => {
  const leaf = toModelLeaf(model);
  if (/^gpt-6(?:\.\d+)?-(?:sol|astra)(?:$|-)/.test(leaf)) return GPT_FROM_LOW;
  if (/^gpt-(?:5\.6|6)(?:$|[.-])/.test(leaf)) return GPT_FULL;
  if (/^gpt-5(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/.test(leaf)) return GPT_5;
  if (isGpt5Or6(leaf)) return GPT_5_POINT;
  if (isOSeries(leaf)) return LOW_TO_HIGH;
  if (/^claude-(?:opus|sonnet|haiku|fable|mythos)-[5-9]/.test(leaf)) return CLAUDE;
  if (/^claude-(?:opus-4-[5-9]|sonnet-4-[6-9])/.test(leaf)) return LOW_TO_HIGH;
  return null;
};

export const takesReasoningEffort = (model) => reasoningEffortsOf(model) !== null;

// The effort to send: the request's own when the model accepts it, else the
// nearest level above it, else the model's highest. An effort the ladder lacks
// counts as low. A model this rule doesn't know gets the effort unchanged.
export const fitReasoningEffort = (model, effort) => {
  const wanted = String(effort ?? '').trim().toLowerCase();
  const accepted = reasoningEffortsOf(model);
  if (!wanted || !accepted || accepted.includes(wanted)) return wanted;
  const rank = LADDER.includes(wanted) ? LADDER.indexOf(wanted) : LADDER.indexOf('low');
  return accepted.find((level) => LADDER.indexOf(level) >= rank) || accepted[accepted.length - 1];
};
