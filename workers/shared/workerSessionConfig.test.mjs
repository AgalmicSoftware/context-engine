import test from 'node:test';
import assert from 'node:assert/strict';

import {
  projectPublicWorkerSessionConfig,
  selectDeployWorkerSessionConfigFields,
} from './workerSessionConfig.mjs';
import { WORKER_SUPPORT_FIELDS } from '../../shared/workerSessionPublicConfig.mjs';

const workerProfile = ({
  onChainSbt = false,
  lit = false,
} = {}) => ({
  authority: { mode: 'worker_canonical' },
  authorization: {
    mechanisms: ['worker_roles', ...(onChainSbt ? ['sbt_onchain'] : [])],
  },
  encryption: { mode: lit ? 'lit' : 'none' },
});

test('deploy config selection strips chain and SBT fields from pure Worker sessions', () => {
  const selected = selectDeployWorkerSessionConfigFields({
    sessionModeProfile: workerProfile(),
    sessionEndsAt: '2099-01-02T03:04:00.000Z',
    sessionContext: {
      title: 'Context',
      paragraphs: ['Plain-text context for a public session.'],
      links: [{ label: 'Official event page', url: 'https://example.org/event' }],
    },
    defaultGroupTags: 'facilitators',
    pileAutoAdvanceEnabled: false,
    defaultSbtTags: 'token-holders',
    networkChainId: 11155420,
    contracts: {
      surveys: { address: '0x1' },
      sbtFactory: { address: '0x2' },
      sessionRegistry: { address: '0x3' },
    },
  });

  assert.equal(selected.sessionEndsAt, '2099-01-02T03:04:00.000Z');
  assert.deepEqual(selected.sessionContext, {
    title: 'Context',
    paragraphs: ['Plain-text context for a public session.'],
    links: [{ label: 'Official event page', url: 'https://example.org/event' }],
  });
  assert.equal(selected.defaultGroupTags, 'facilitators');
  assert.equal(selected.pileAutoAdvanceEnabled, false);
  assert.equal(Object.hasOwn(selected, 'defaultSbtTags'), false);
  assert.equal(Object.hasOwn(selected, 'networkChainId'), false);
  assert.equal(Object.hasOwn(selected, 'contracts'), false);
});

test('deploy config selection keeps only Group Factory for Worker plus on-chain SBT', () => {
  const selected = selectDeployWorkerSessionConfigFields({
    sessionModeProfile: workerProfile({ onChainSbt: true }),
    defaultSbtTags: 'token-holders',
    networkChainId: 11155420,
    contracts: {
      surveys: { address: '0x1' },
      sbtFactory: { address: '0x2' },
      sessionRegistry: { address: '0x3' },
    },
  });

  assert.equal(selected.defaultSbtTags, 'token-holders');
  assert.equal(selected.networkChainId, 11155420);
  assert.deepEqual(selected.contracts, {
    sbtFactory: { address: '0x2' },
  });
});

test('deploy config selection preserves decentralized contracts', () => {
  const contracts = {
    surveys: { address: '0x1' },
    sbtFactory: { address: '0x2' },
    sessionRegistry: { address: '0x3' },
  };
  const selected = selectDeployWorkerSessionConfigFields({
    sessionModeProfile: {
      authority: { mode: 'evm_registry_canonical' },
    },
    networkChainId: 11155420,
    contracts,
  });

  assert.equal(selected.networkChainId, 11155420);
  assert.deepEqual(selected.contracts, contracts);
});

test('public config projection includes structured session context', () => {
  const context = {
    title: 'Context',
    paragraphs: ['Public context for the session.'],
    links: [{ label: 'Official source', url: 'https://example.org/source' }],
  };
  const projected = projectPublicWorkerSessionConfig({
    slug: 'session-a',
    sessionName: 'Session A',
    sessionContext: context,
    sessionSecrets: { openaiKey: 'must-not-project' },
  });

  assert.deepEqual(projected.sessionContext, context);
  assert.equal(Object.hasOwn(projected, 'sessionSecrets'), false);
});

test('public config shows the Session Agent setting, so everyone can see who may ask and how they are answered', () => {
  const sessionAgent = { audiences: [{ who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] }, answers: 'general' }] };
  assert.deepEqual(projectPublicWorkerSessionConfig({ slug: 'session-a', sessionAgent }).sessionAgent, sessionAgent);
});

test('deployment retains optional response encryption and exact linked group references', () => {
  const fields = { responseFieldEncryption: { mode: 'optional' }, linkedWorkerGroups: [{ sessionSlug: 'source', sessionId: `0x${'11'.repeat(16)}`, workerUrl: 'https://source.example/', groupId: 'community' }] };
  assert.deepEqual(selectDeployWorkerSessionConfigFields(fields), fields);
});

// A session is made with these as the page states them, so there is no moment before its first save
// in which Google sign-in is offered against the admin's choice, or groups' agents are off against it.
test('deployment keeps the Google sign-in choice and whether groups may have agents', () => {
  const fields = { googleSignInEnabled: false, groupAgents: { answers: 'general' } };
  assert.deepEqual(selectDeployWorkerSessionConfigFields(fields), fields);
  assert.deepEqual(selectDeployWorkerSessionConfigFields({ sessionName: 'Session A' }), { sessionName: 'Session A' });
});

test('public config shows the AI models and effort, hides the rest of ai, and says set-config merges ai and atlases build', () => {
  const projected = projectPublicWorkerSessionConfig({
    slug: 'session-a',
    ai: {
      models: { fast: { provider: 'openai', model: 'gpt-5' }, transcription: { provider: 'openai', model: 'whisper-1' } },
      reasoningEffort: 'medium',
      taskReasoningEffort: { 'interview-map': 'high' },
      providers: { custom: { functions: '[{"name":"lookup"}]' } },
      modelProviders: { fast: 'openai' },
      mode: 'openai',
    },
    setConfigMergesAi: false,
    debateAtlas: false,
    riskMatrix: false,
    memberResults: false,
    sessionAgentReady: false,
    groupJoinChoices: false,
  });

  assert.deepEqual(projected, {
    slug: 'session-a',
    ai: {
      models: { fast: { provider: 'openai', model: 'gpt-5' }, transcription: { provider: 'openai', model: 'whisper-1' } },
      reasoningEffort: 'medium',
      taskReasoningEffort: { 'interview-map': 'high' },
    },
    // Set by this code on every read, never taken from storage.
    setConfigMergesAi: true,
    debateAtlas: true,
    riskMatrix: true,
    memberResults: true,
    sessionAgentReady: true,
    groupJoinChoices: true,
    debateAtlasQuestionAnalysis: true,
    groupAdmins: true,
    groupCeilingOptional: true,
    groupAgentsReady: true,
  });
});

test('whether a session’s groups may have agents is public beside its Session Agent', () => {
  const sessionAgent = { audiences: [] };
  const groupAgents = { answers: 'general' };
  const projected = projectPublicWorkerSessionConfig({ slug: 'session-a', sessionAgent, groupAgents });
  assert.deepEqual([projected.sessionAgent, projected.groupAgents, projected.groupAgentsReady], [sessionAgent, groupAgents, true]);
});

// Sites read these to decide what an existing Worker can do, and Create's
// readback skips them, so a new one is added to the shared list alone.
test('a public config read sets every "this Worker supports X" field, and no other is true', () => {
  assert.deepEqual([...WORKER_SUPPORT_FIELDS],
    ['setConfigMergesAi', 'debateAtlas', 'riskMatrix', 'memberResults', 'sessionAgentReady', 'groupJoinChoices', 'debateAtlasQuestionAnalysis',
      'groupAdmins', 'groupCeilingOptional', 'groupAgentsReady']);
  const projected = projectPublicWorkerSessionConfig({ slug: 'session-a' });
  assert.deepEqual(Object.keys(projected).filter((key) => projected[key] === true).sort(), [...WORKER_SUPPORT_FIELDS].sort());
});

test('instructions for AI agents are public and kept at deploy', () => {
  const agentInstructions = '# Taking part\n\nJoin the Reviewers group.';
  assert.equal(projectPublicWorkerSessionConfig({ agentInstructions }).agentInstructions, agentInstructions);
  assert.deepEqual(selectDeployWorkerSessionConfigFields({ agentInstructions }), { agentInstructions });
});
