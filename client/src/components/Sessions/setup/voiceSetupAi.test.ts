import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../../utilities/session/sessionModeProfile';
import { DEFAULT_WORKERS_AI_MODEL } from '@ce-shared/workersAiModels.mjs';
import { getAiModelOptions } from '../sessionWizardAiConfig';
import { applyVoiceAi, readVoiceAi, VOICE_AI_FIELDS } from './voiceSetupAi';

const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
const hosted = { sessionModeProfile: profile };
const faster = getAiModelOptions('fast', 'openrouter');
const deeper = getAiModelOptions('thinking', 'openrouter');
const privateText = 'Contact test' + '@example.invalid';
const agent = { audiences: [], instructions: { general: 'Use neutral language.' } };

describe('voice setup AI options', () => {
  it('switches the two named roles with valid models, preserves other fields, and applies the requested retention choice', () => {
    const draft = {
      ...hosted,
      untouched: true,
      ai: { other: true, models: { transcription: { provider: 'openai', model: 'kept' } } },
    };
    const next = applyVoiceAi(draft, {
      everydayProvider: 'openrouter',
      everydayModel: faster[1],
      thinkingProvider: 'openrouter',
      thinkingModel: deeper[0],
      openrouterZdr: 'only',
      reasoningEffort: 'medium',
    });
    expect(next).toMatchObject({
      untouched: true,
      ai: {
        other: true,
        ...{
          models: {
            fast: { provider: 'openrouter', model: faster[1] },
            thinking: { provider: 'openrouter', model: deeper[0] },
            transcription: { model: 'kept' },
          },
        },
        openrouterZdr: 'only',
        reasoningEffort: 'medium',
      },
    });
    expect(draft.ai.models).not.toHaveProperty('fast');
    expect(readVoiceAi(next)).toMatchObject({
      everydayModel: faster[1],
      thinkingProvider: 'openrouter',
      thinkingModel: deeper[0],
      openrouterZdr: 'only',
      reasoningEffort: 'medium',
    });
  });
  it('retains an existing model on a repeated provider selection without leaking other AI properties', () => {
    const draft = {
      ...hosted,
      ai: { rpcUrl: privateText, models: { fast: { provider: 'openai', model: 'legacy-model' } } },
    };
    const next = applyVoiceAi(draft, { everydayProvider: 'openai', defaultTags: 'water, parks' });
    expect(readVoiceAi(next)).toMatchObject({ everydayModel: 'legacy-model', defaultTags: 'water, parks' });
    expect(JSON.stringify(readVoiceAi(next))).not.toContain(privateText);
  });
  it('does not invent AI settings when changing only tags or agent instructions', () => {
    expect(applyVoiceAi(hosted, { defaultTags: 'parks' })).toEqual({ ...hosted, defaultTags: 'parks' });
  });

  it('changes public instructions, transcription and only the selected agent options', () => {
    const model = getAiModelOptions('transcription', 'openai')[0];
    const next = applyVoiceAi(
      { ...hosted, sessionAgent: agent },
      {
        agentInstructions: 'Read the brief.',
        transcriptionModel: model,
        sessionAgentHistory: true,
        sessionAgentAnyoneCanAsk: false,
        sessionAgentMinAnswers: 1,
        sessionAgentDetailedInstructions: 'Describe the themes.',
      },
    );
    expect(next).toMatchObject({
      agentInstructions: 'Read the brief.',
      sessionAgent: {
        ...agent,
        instructions: { ...agent.instructions, detailed: 'Describe the themes.' },
        history: true,
        anyoneCanAsk: false,
        minAnswers: 1,
      },
    });
    expect(readVoiceAi(next)).toMatchObject({
      transcriptionModel: model,
      sessionAgentHistory: true,
      sessionAgentAnyoneCanAsk: false,
      sessionAgentDetailedInstructions: 'Describe the themes.',
    });
    expect(agent).not.toHaveProperty('history');
  });
  it('handles enabling, selecting Cloudflare for the agent, following Everyday and disabling', () => {
    const next = applyVoiceAi(hosted, { sessionAgentEnabled: true, sessionAgentProvider: 'cloudflare' });
    expect(next).toMatchObject({
      sessionAgent: {
        audiences: [
          { who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] }, answers: 'general' },
        ],
      },
      ai: { models: { 'session-agent': { provider: 'workers-ai', model: DEFAULT_WORKERS_AI_MODEL } } },
    });
    expect(readVoiceAi(next)).toMatchObject({ sessionAgentEnabled: true, sessionAgentProvider: 'cloudflare' });
    const follows = applyVoiceAi(next, { sessionAgentProvider: 'everyday' });
    expect(follows.ai).toMatchObject({ models: {} });
    expect((follows.ai as { models: object }).models).not.toHaveProperty('session-agent');
    expect(applyVoiceAi(follows, { sessionAgentEnabled: false }).sessionAgent).toBeNull();
  });
  it.each([
    { everydayProvider: 'custom' },
    { everydayModel: 'unlisted' },
    { everydayProvider: 'workers-ai' },
    { thinkingProvider: 'openrouter', thinkingModel: 'unlisted' },
    { reasoningEffort: 'extreme' },
    { transcriptionModel: 'unlisted' },
    { openrouterZdr: 'only' },
    { sessionAgentEnabled: 'yes' },
    { sessionAgentEnabled: false, sessionAgentHistory: true },
    { sessionAgentMinAnswers: 4 },
    { arbitrary: privateText },
    { defaultTags: privateText },
    { agentInstructions: 'x'.repeat(8001) },
  ])('refuses unsupported changes with a private, static error', (changes) => {
    expect(() => applyVoiceAi(hosted, changes)).toThrow();
    try {
      applyVoiceAi(hosted, changes);
    } catch (error) {
      expect(String(error)).not.toContain(privateText);
    }
  });
  it('requires Worker hosting and an enabled agent, and rejects conflicting access options', () => {
    const chain = {
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
    };
    expect(() => applyVoiceAi(chain, { sessionAgentEnabled: true })).toThrow();
    expect(() => applyVoiceAi(chain, { agentInstructions: 'Some guidance' })).toThrow();
    expect(() => applyVoiceAi(hosted, { sessionAgentHistory: true })).toThrow();
    expect(() =>
      applyVoiceAi(
        { ...hosted, sessionAgent: agent },
        { sessionAgentAnsweredOnly: true, sessionAgentAnyoneCanAsk: true },
      ),
    ).toThrow();
    expect(readVoiceAi(chain)).not.toHaveProperty('sessionAgentEnabled');
  });
  it('returns only approved settings and filters sensitive text already in the draft', () => {
    const read = readVoiceAi({
      ...hosted,
      workerSecrets: { marker: privateText },
      defaultTags: privateText,
      agentInstructions: privateText,
      sessionAgent: { ...agent, instructions: { general: privateText } },
      ai: { models: { thinking: { provider: 'openai', model: privateText } } },
    });
    expect(Object.keys(read).every((key) => Object.hasOwn(VOICE_AI_FIELDS, key))).toBe(true);
    expect(JSON.stringify(read)).not.toContain(privateText);
  });
});

describe('voice Session Agent audiences', () => {
  const groups = [
    { label: 'Review team', groupId: 'local-group-1' },
    { label: 'Editors', groupId: 'local-group-2' },
  ];
  const everyone = { kind: 'agent_grant_scope', scope: 'ai' };
  const audience = (condition: object, answers: string) => ({
    who: { match: 'any', conditions: [condition] },
    answers,
  });
  it.each([
    ['admins_only', []],
    ['everyone_general', [audience(everyone, 'general')]],
    ['everyone_detailed', [audience(everyone, 'detailed')]],
  ])('maps %s to the same audience policy as the editor', (choice, audiences) => {
    const next = applyVoiceAi(
      { ...hosted, sessionAgent: { ...agent, history: true, anyoneCanAsk: false } },
      { sessionAgentAudience: choice },
    );
    expect(next.sessionAgent).toMatchObject({
      audiences,
      history: true,
      anyoneCanAsk: false,
      instructions: agent.instructions,
    });
    expect(readVoiceAi(next)).toMatchObject({ sessionAgentAudience: choice });
  });
  it.each(['general', 'detailed'])('resolves a named draft group locally for %s answers', (style) => {
    const input = {
      sessionAgentEnabled: true,
      sessionAgentAudience: 'group_' + style,
      sessionAgentAudienceGroup: ' review TEAM ',
    };
    const next = applyVoiceAi(hosted, input, groups);
    expect(next.sessionAgent).toMatchObject({
      audiences: [audience({ kind: 'worker_group', groupIds: ['local-group-1'] }, style)],
    });
    const read = readVoiceAi(next, groups);
    expect(read).toMatchObject({ sessionAgentAudience: 'group_' + style, sessionAgentAudienceGroup: 'Review team' });
    expect(JSON.stringify(read)).not.toContain('local-group-');
    expect(readVoiceAi(next)).toMatchObject({ sessionAgentAudience: 'custom' });
    expect(() => applyVoiceAi(next, { sessionAgentAudience: 'everyone_general' })).toThrow(/page/i);
  });
  it('refuses replacing complex rules and omits all of their identifiers in readback', () => {
    const audiences = [
      audience({ kind: 'worker_group', groupIds: ['local-group-1', 'local-group-2'] }, 'detailed'),
      audience(everyone, 'general'),
    ];
    const draft = { ...hosted, sessionAgent: { audiences } };
    const read = readVoiceAi(draft, groups);
    expect(read.sessionAgentAudience).toBe('custom');
    expect(JSON.stringify(read)).not.toContain('local-group-');
    expect(() => applyVoiceAi(draft, { sessionAgentAudience: 'admins_only' }, groups)).toThrow(/page/i);
    expect(applyVoiceAi(draft, { sessionAgentHistory: true }, groups).sessionAgent).toMatchObject({
      audiences,
      history: true,
    });
  });
  it('does not read back an identifier embedded in a group label', () => {
    const hiddenId = 'local-group-1';
    const unsafe = [{ groupId: hiddenId, label: 'Review (' + hiddenId + ')' }];
    const rules = [audience({ kind: 'worker_group', groupIds: [hiddenId] }, 'general')];
    const draft = { ...hosted, sessionAgent: { audiences: rules } };
    expect(readVoiceAi(draft, unsafe).sessionAgentAudience).toBe('custom');
    expect(JSON.stringify(readVoiceAi(draft, unsafe))).not.toContain(hiddenId);
  });

  it('requires one known, safe group label and the matching group audience choice', () => {
    const base = { ...hosted, sessionAgent: agent };
    const group = { sessionAgentAudience: 'group_general', sessionAgentAudienceGroup: 'Review team' };
    expect(() => applyVoiceAi(base, group, [])).toThrow();
    expect(() => applyVoiceAi(base, group, [...groups, { groupId: 'other', label: 'Review TEAM' }])).toThrow();
    expect(() => applyVoiceAi(base, { ...group, sessionAgentAudienceGroup: 'local-group-1' }, groups)).toThrow();
    expect(() => applyVoiceAi(base, { sessionAgentAudience: 'group_general' }, groups)).toThrow();
    expect(() => applyVoiceAi(base, { ...group, sessionAgentAudience: 'admins_only' }, groups)).toThrow();
    expect(() => applyVoiceAi(base, { sessionAgentAudienceGroup: 'Review team' }, groups)).toThrow();
    expect(() => applyVoiceAi(hosted, group, groups)).toThrow();
  });
});
