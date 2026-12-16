// i18n-ignore-file: schema and tool results for the voice model, which stay English
import { looksSecret } from '@ce-shared/secretText.mjs';
import { MAX_AGENT_INSTRUCTIONS_CHARS, validAgentInstructions } from '@ce-shared/sessionConfigEdits.mjs';
import { SESSION_AGENT_LIMITS, validateSessionAgent } from '@ce-shared/sessionAgent.mjs';
import { WORKERS_AI_MODEL_IDS, WORKERS_AI_PROVIDER, WORKERS_AI_TASK } from '@ce-shared/workersAiModels.mjs';
import {
  AI_PROVIDER_OPTIONS,
  getAiModelOptions,
  getSessionAgentModelOptions,
  withSessionAgentModel,
} from '../sessionWizardAiConfig';
import type { PendingWorkerGroupDraft } from '../sessionWizardPendingWorkerGroups';
import { resolveSessionWizardModeRequirements } from '../sessionWizardModeRequirements';
import { asRecord } from './setupSectionTypes';

type Fields = Record<string, unknown>;
type Role = 'fast' | 'thinking';
type Groups = readonly Pick<PendingWorkerGroupDraft, 'label' | 'groupId'>[];
const audiences = ['admins_only', 'everyone_general', 'everyone_detailed', 'group_general', 'group_detailed'];
const everyone = () => ({ kind: 'agent_grant_scope', scope: 'ai' });
const oneAudience = (condition: object, answers: string) => [
  { who: { match: 'any', conditions: [condition] }, answers },
];

const providers = AI_PROVIDER_OPTIONS.filter((option) => !option.disabled).map((option) => option.value);
const efforts = ['low', 'medium', 'high'];
const retention = ['only', 'off'];
const transcription = getAiModelOptions('transcription', 'openai');
const choices = (values: readonly string[], description: string) => ({ type: 'string', enum: values, description });
const flag = (description: string) => ({ type: 'boolean', description });
const writing = (description: string) => ({ type: 'string', description });
const roleModels = (role: Role) => [...new Set(providers.flatMap((provider) => getAiModelOptions(role, provider)))];

export const VOICE_AI_FIELDS = {
  everydayProvider: choices(
    providers,
    'Everyday text provider. A new provider selects its first model unless a model is given. Name Thinking separately to change it.',
  ),
  everydayModel: choices(roleModels('fast'), 'Everyday model, for its chosen provider.'),
  thinkingProvider: choices(
    providers,
    'Thinking text provider. A new provider selects its first model unless a model is given.',
  ),
  thinkingModel: choices(roleModels('thinking'), 'Thinking model, for its chosen provider.'),
  reasoningEffort: choices(efforts, 'Reasoning effort.'),
  transcriptionModel: choices(transcription, 'OpenAI transcription model.'),
  openrouterZdr: choices(
    retention,
    'With OpenRouter on a hosted session, only allows zero-data-retention providers; off permits other providers.',
  ),
  defaultTags: writing('Comma-separated suggested tags for AI question tagging.'),
  agentInstructions: {
    ...writing(
      'Public Markdown instructions for visiting AI agents on a hosted session. Never include private details.',
    ),
    maxLength: MAX_AGENT_INSTRUCTIONS_CHARS,
  },
  sessionAgentEnabled: flag(
    'Enable the hosted Session Agent with the page defaults, or turn it off and remove its audience settings.',
  ),
  sessionAgentProvider: choices(
    ['everyday', ...providers, 'cloudflare'],
    'Provider for the enabled Session Agent. everyday follows Everyday. cloudflare runs Workers AI on the hosting account.',
  ),
  sessionAgentModel: choices(
    [...new Set([...roleModels('fast'), ...roleModels('thinking'), ...WORKERS_AI_MODEL_IDS])],
    'Model for this Session Agent provider.',
  ),
  sessionAgentAudience: choices(
    audiences,
    'Who may ask the enabled agent. Admins always get Detailed answers. everyone means the Everyone signed in rule; signed-out access is a separate setting. A group choice takes one draft-group name. Custom rules must be edited on the page.',
  ),
  sessionAgentAudienceGroup: writing(
    'For group_general or group_detailed only, give the exact name of one group from the draft. If the name is unclear, ask. Never ask for a group ID.',
  ),
  sessionAgentHistory: flag('Let askers choose to store their Session Agent chats.'),
  sessionAgentAnyoneCanAsk: flag(
    'Allow signed-out people to ask general questions. Available unless only people who have answered may ask.',
  ),
  sessionAgentAnsweredOnly: flag('Restrict asking to signed-in people who have answered and admins.'),
  sessionAgentMinAnswers: {
    type: 'integer',
    minimum: 1,
    maximum: SESSION_AGENT_LIMITS.minAnswers,
    description: 'Fewest answers before a non-admin may hear detailed results. One disables this threshold.',
  },
  sessionAgentGeneralInstructions: {
    ...writing('Instructions for general answers. An empty string restores the default.'),
    maxLength: SESSION_AGENT_LIMITS.instructionsChars,
  },
  sessionAgentDetailedInstructions: {
    ...writing('Instructions for detailed answers. An empty string restores the default.'),
    maxLength: SESSION_AGENT_LIMITS.instructionsChars,
  },
};

const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const refuse = (message: string): never => {
  throw new Error(message);
};
const safeText = (value: unknown): value is string =>
  typeof value === 'string' &&
  !value.includes('\0') &&
  !looksSecret(value) &&
  !/\b0x[\da-f]{40}\b/i.test(value) &&
  !(value.includes('@') && /[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,63}\b/i.test(value));
const safeModel = (value: unknown): value is string =>
  safeText(value) && /^[@\w./:-]+$/.test(value) && !value.includes('://');
const workerHosted = (draft: Fields) =>
  resolveSessionWizardModeRequirements(draft.sessionModeProfile).isWorkerCanonical;

function roleChoice(models: Fields, role: Role) {
  const entry = asRecord(models[role]);
  const provider = typeof entry.provider === 'string' ? entry.provider : 'openai';
  const model = typeof entry.model === 'string' && entry.model ? entry.model : getAiModelOptions(role, provider)[0];
  return { provider, model };
}

const hasOpenRouter = (models: Fields) =>
  ['fast', 'thinking', WORKERS_AI_TASK].some((role) => asRecord(models[role]).provider === 'openrouter');

// A displayed name is usable only if it maps both ways to one draft group. Raw IDs never enter the tool reply.
export function namedGroup(label: unknown, groups: Groups) {
  if (!safeText(label) || !label.trim()) return undefined;
  const name = label.trim().toLowerCase();
  const matches = groups.filter((group) => group.label.trim().toLowerCase() === name);
  const candidate = matches[0];
  const words = new Set(name.match(/[a-z0-9]+(?:[-._][a-z0-9]+)*/g));
  if (matches.length !== 1 || groups.some((group) => words.has(group.groupId.toLowerCase()))) return undefined;
  return groups.filter((group) => group.groupId.toLowerCase() === candidate.groupId.toLowerCase()).length === 1
    ? candidate
    : undefined;
}

function readAudience(
  rules: unknown,
  groups: Groups,
): { sessionAgentAudience: string; sessionAgentAudienceGroup?: string } {
  const custom = { sessionAgentAudience: 'custom' };
  const checked = validateSessionAgent({ audiences: rules });
  if (!checked.ok || !checked.value) return custom;
  const entries = checked.value.audiences;
  if (!entries.length) return { sessionAgentAudience: 'admins_only' };
  const [entry] = entries;
  if (entries.length !== 1 || entry.who.conditions.length !== 1) return custom;
  const [rule] = entry.who.conditions;
  if (rule.kind === 'agent_grant_scope' && rule.scope === 'ai')
    return { sessionAgentAudience: 'everyone_' + entry.answers };
  if (rule.kind === 'worker_group' && rule.groupIds.length === 1) {
    const group = groups.find((item) => item.groupId.toLowerCase() === rule.groupIds[0]);
    if (group && namedGroup(group.label, groups))
      return { sessionAgentAudience: 'group_' + entry.answers, sessionAgentAudienceGroup: group.label };
  }
  return custom;
}

function writeAudience(rules: unknown, changes: Fields, groups: Groups) {
  if (readAudience(rules, groups).sessionAgentAudience === 'custom')
    refuse('Edit the existing custom Session Agent audience rules on the page.');
  const choice = changes.sessionAgentAudience;
  const groupChoice = choice === 'group_general' || choice === 'group_detailed';
  if (groupChoice !== own(changes, 'sessionAgentAudienceGroup'))
    refuse('Give a group audience and one draft-group name together.');
  if (choice === 'admins_only') return [];
  if (!groupChoice) return oneAudience(everyone(), choice === 'everyone_detailed' ? 'detailed' : 'general');
  const group = namedGroup(changes.sessionAgentAudienceGroup, groups);
  if (!group)
    throw new Error('Choose a uniquely named group from the draft. Resolve duplicate or missing names on the page.');
  return oneAudience(
    { kind: 'worker_group', groupIds: [group.groupId] },
    choice === 'group_detailed' ? 'detailed' : 'general',
  );
}

export function readVoiceAi(draft: Fields, groups: Groups = []): Fields {
  const ai = asRecord(draft.ai);
  const models = asRecord(ai.models);
  const out: Fields = {};
  for (const [role, label] of [
    ['fast', 'everyday'],
    ['thinking', 'thinking'],
  ] as const) {
    const { provider, model } = roleChoice(models, role);
    if (!providers.includes(provider)) continue;
    out[label + 'Provider'] = provider;
    if (safeModel(model)) out[label + 'Model'] = model;
  }
  const speech = asRecord(models.transcription);
  if (safeModel(speech.model ?? transcription[0])) out.transcriptionModel = speech.model ?? transcription[0];
  const effort = ai.reasoningEffort ?? 'low';
  if (typeof effort === 'string' && efforts.includes(effort)) out.reasoningEffort = effort;
  if (safeText(draft.defaultTags ?? '')) out.defaultTags = draft.defaultTags ?? '';
  if (!workerHosted(draft)) return out;
  const zdr = ai.openrouterZdr ?? 'only';
  if (hasOpenRouter(models) && typeof zdr === 'string' && retention.includes(zdr)) out.openrouterZdr = zdr;
  if (safeText(draft.agentInstructions ?? '') && validAgentInstructions(draft.agentInstructions ?? ''))
    out.agentInstructions = draft.agentInstructions ?? '';
  out.sessionAgentEnabled = !!draft.sessionAgent;
  if (!draft.sessionAgent) return out;
  const agent = asRecord(draft.sessionAgent);
  const selected = asRecord(models[WORKERS_AI_TASK]);
  const follows = !models[WORKERS_AI_TASK];
  const provider = follows ? 'everyday' : selected.provider === WORKERS_AI_PROVIDER ? 'cloudflare' : selected.provider;
  if (typeof provider === 'string' && VOICE_AI_FIELDS.sessionAgentProvider.enum.includes(provider)) {
    out.sessionAgentProvider = provider;
    const model = follows ? out.everydayModel : selected.model;
    if (safeModel(model)) out.sessionAgentModel = model;
  }
  Object.assign(out, readAudience(agent.audiences, groups));
  out.sessionAgentHistory = agent.history === true;
  out.sessionAgentAnsweredOnly = agent.askersMustHaveAnswered === true;
  if (!out.sessionAgentAnsweredOnly) out.sessionAgentAnyoneCanAsk = agent.anyoneCanAsk !== false;
  const min = agent.minAnswers ?? SESSION_AGENT_LIMITS.minAnswers;
  if (typeof min === 'number' && Number.isInteger(min) && min >= 1 && min <= SESSION_AGENT_LIMITS.minAnswers)
    out.sessionAgentMinAnswers = min;
  for (const [style, key] of [
    ['general', 'sessionAgentGeneralInstructions'],
    ['detailed', 'sessionAgentDetailedInstructions'],
  ] as const) {
    const written = asRecord(agent.instructions)[style] ?? '';
    if (safeText(written) && written.length <= SESSION_AGENT_LIMITS.instructionsChars) out[key] = written;
  }
  return out;
}

function pick(value: unknown, options: readonly string[], message: string): string {
  return typeof value === 'string' && options.includes(value) ? value : refuse(message);
}

function selectModel(options: readonly string[], wanted: unknown, previous: unknown, keepPrevious: boolean): string {
  const current = keepPrevious && safeModel(previous) ? previous : options[0];
  if (wanted === undefined) return current;
  if (wanted === current && safeModel(wanted)) return wanted;
  return pick(wanted, options, 'Choose a listed model for the selected provider and task.');
}

function editAgent(
  draft: Fields,
  changes: Fields,
  models: Fields,
  groups: Groups,
): { setting: unknown; models: Fields } {
  const enabled = changes.sessionAgentEnabled ?? !!draft.sessionAgent;
  const options = Object.keys(changes).filter((key) => key.startsWith('sessionAgent') && key !== 'sessionAgentEnabled');
  if (!enabled) {
    if (options.length) refuse('Enable the Session Agent before choosing its options.');
    return { setting: null, models };
  }
  const agent: Fields = {
    ...(draft.sessionAgent
      ? asRecord(draft.sessionAgent)
      : {
          audiences: oneAudience(everyone(), 'general'),
        }),
  };
  if (own(changes, 'sessionAgentAudience') || own(changes, 'sessionAgentAudienceGroup')) {
    agent.audiences = writeAudience(agent.audiences, changes, groups);
  }
  const fields = [
    ['sessionAgentHistory', 'history'],
    ['sessionAgentAnyoneCanAsk', 'anyoneCanAsk'],
    ['sessionAgentAnsweredOnly', 'askersMustHaveAnswered'],
    ['sessionAgentMinAnswers', 'minAnswers'],
  ] as const;
  for (const [key, property] of fields) if (own(changes, key)) agent[property] = changes[key];
  if (agent.askersMustHaveAnswered && changes.sessionAgentAnyoneCanAsk !== undefined)
    refuse('Turn off the answered-only restriction before changing signed-out access.');
  for (const [style, key] of [
    ['general', 'sessionAgentGeneralInstructions'],
    ['detailed', 'sessionAgentDetailedInstructions'],
  ] as const) {
    if (own(changes, key)) agent.instructions = { ...asRecord(agent.instructions), [style]: changes[key] };
  }
  const checked = validateSessionAgent(agent);
  if (!checked.ok) refuse('Check the Session Agent instructions, access rules and minimum-answer count on the page.');
  const current = asRecord(models[WORKERS_AI_TASK]);
  if (own(changes, 'sessionAgentModel') || own(changes, 'sessionAgentProvider')) {
    const fast = roleChoice(models, 'fast');
    const routes = VOICE_AI_FIELDS.sessionAgentProvider.enum;
    const previous = current.provider === WORKERS_AI_PROVIDER ? 'cloudflare' : current.provider;
    const provider = pick(
      changes.sessionAgentProvider ?? previous ?? fast.provider,
      routes,
      'Choose a supported Session Agent provider.',
    );
    if (provider === 'everyday') {
      if (own(changes, 'sessionAgentModel') && changes.sessionAgentModel !== fast.model)
        refuse('Following Everyday uses its model. Choose a provider for a separate agent model.');
      models = withSessionAgentModel(models, null);
    } else {
      const menu = provider === 'cloudflare' ? WORKERS_AI_MODEL_IDS : getSessionAgentModelOptions(provider);
      const thinking = roleChoice(models, 'thinking');
      const pageChoice = [fast, thinking].find((entry) => entry.provider === provider);
      const same = previous === provider;
      const model = selectModel(
        menu,
        changes.sessionAgentModel,
        same ? current.model : pageChoice?.model,
        same || !!pageChoice,
      );
      models = withSessionAgentModel(
        models,
        provider === fast.provider && model === fast.model
          ? null
          : { provider: provider === 'cloudflare' ? WORKERS_AI_PROVIDER : provider, model },
      );
    }
  }
  return { setting: checked.ok ? checked.value : null, models };
}

export function applyVoiceAi(draft: Fields, changes: Fields, groups: Groups = []): Fields {
  const keys = Object.keys(changes);
  if (!keys.length) return draft;
  for (const key of keys) {
    if (!own(VOICE_AI_FIELDS, key)) refuse('Choose an available AI setting.');
    const field = VOICE_AI_FIELDS[key as keyof typeof VOICE_AI_FIELDS];
    const value = changes[key];
    if (
      'minimum' in field &&
      (!Number.isInteger(value) || typeof value !== 'number' || value < field.minimum || value > field.maximum)
    )
      refuse('Choose a supported whole-number minimum answer count.');
    if (field.type === 'boolean' && typeof value !== 'boolean') refuse('Use true or false for an AI switch.');
    if (field.type === 'string' && !safeText(value))
      refuse('Use public text without private contact details, addresses or credentials.');
    if ('enum' in field && !key.endsWith('Model')) pick(value, field.enum, 'Choose a listed AI option.');
  }
  const hosted = workerHosted(draft);
  const agentChanged = keys.some((key) => key.startsWith('sessionAgent'));
  if (!hosted && (agentChanged || own(changes, 'agentInstructions') || own(changes, 'openrouterZdr')))
    refuse('This option needs a Worker-hosted session.');
  const next = { ...draft };
  const ai = { ...asRecord(draft.ai) };
  const beforeModels = asRecord(ai.models);
  let models = beforeModels;
  for (const [role, label] of [
    ['fast', 'everyday'],
    ['thinking', 'thinking'],
  ] as const) {
    const providerKey = label + 'Provider',
      modelKey = label + 'Model';
    if (!own(changes, providerKey) && !own(changes, modelKey)) continue;
    const before = roleChoice(models, role);
    const provider = pick(changes[providerKey] ?? before.provider, providers, 'Choose a supported text provider.');
    const model = selectModel(
      getAiModelOptions(role, provider),
      changes[modelKey],
      before.model,
      before.provider === provider,
    );
    models = { ...models, [role]: { ...asRecord(models[role]), provider, model } };
  }
  if (own(changes, 'transcriptionModel')) {
    const prev = asRecord(models.transcription);
    models = {
      ...models,
      transcription: {
        ...prev,
        provider: 'openai',
        model: selectModel(
          transcription,
          changes.transcriptionModel,
          prev.model,
          !prev.provider || prev.provider === 'openai',
        ),
      },
    };
  }
  if (own(changes, 'reasoningEffort')) ai.reasoningEffort = changes.reasoningEffort;
  if (own(changes, 'defaultTags')) next.defaultTags = changes.defaultTags;
  if (own(changes, 'agentInstructions')) {
    if (!validAgentInstructions(changes.agentInstructions))
      refuse('Keep public agent instructions within the page limit.');
    next.agentInstructions = changes.agentInstructions;
  }
  if (agentChanged) {
    const edited = editAgent(draft, changes, models, groups);
    next.sessionAgent = edited.setting;
    models = edited.models;
  }
  if (own(changes, 'openrouterZdr')) {
    if (!hasOpenRouter(models)) refuse('Choose OpenRouter for a model before setting its retention policy.');
    ai.openrouterZdr = changes.openrouterZdr;
  }
  if (models !== beforeModels) ai.models = models;
  if (models !== beforeModels || own(changes, 'reasoningEffort') || own(changes, 'openrouterZdr')) next.ai = ai;
  return next;
}
