import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dispatchSessionAgentInstructionsRequest,
  dispatchSessionConfigBootstrapRequest,
  projectPublicWorkerSessionConfig,
} from './sessionConfigBootstrapDispatch.js';
import { json as jsonResponse } from './responseKvHelpers.js';
import {
  findForbiddenCloudflareDeploymentTokenPath,
  findForbiddenWorkerConfigSecretPath,
} from '../shared/workerSessionConfig.mjs';
import { attachSessionSecretRpcForGateRuntime } from './gateRpcResolution.js';

const buildWorkerCanonicalConfig = () => ({
  slug: 'session-a',
  sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  configRevision: 'revision-a',
  sessionName: 'Session A',
  sessionInfo: 'Worker-canonical session',
  adminAddress: '0x0000000000000000000000000000000000000001',
  corsWorkerUrl: 'https://session-a.example.workers.dev',
  allowOrigins: ['https://app.example.test'],
  sessionModeProfile: {
    profileVersion: 1,
    preset: 'custom',
    authority: { mode: 'worker_canonical' },
    evm: { registryChainId: null },
    storage: {
      backend: 'cloudflare',
      payloadAccessControl: {
        gate: 'role_gate',
        encryption: 'worker_envelope',
        accessConditions: {
          match: 'any',
          conditions: [
            { kind: 'worker_role', role: 'admin' },
            { kind: 'agent_grant_scope', scope: 'storage' },
          ],
        },
      },
    },
    identity: { default: 'passkey', enabled: ['passkey'] },
    authorization: { mechanisms: ['worker_roles'] },
    encryption: { mode: 'worker_envelope', keyProvider: 'worker_secret' },
    surfaces: {
      web: true,
      telegram: false,
      miniApp: false,
      agentHttp: false,
      mcp: false,
      ceCc: false,
    },
    results: {
      visibility: 'participant_aggregate',
      exposure: {
        aggregateResultsEnabled: true,
        anonymizedGroupsEnabled: false,
        minGroupSize: 2,
      },
    },
    export: { scope: 'admin_raw' },
  },
  workerAuthority: {
    version: 1,
    participantScopes: ['ai', 'storage'],
    anonymousScopes: ['ai'],
  },
  storageProfile: {
    backend: 'cloudflare',
    payloadAccessControl: {
      gate: 'role_gate',
      encryption: 'worker_envelope',
      accessConditions: {
        match: 'any',
        conditions: [
          { kind: 'worker_role', role: 'admin' },
          { kind: 'agent_grant_scope', scope: 'storage' },
        ],
      },
    },
    cloudflare: { apiToken: 'nested-cloudflare-token' },
  },
  ai: {
    models: {
      fast: {
        provider: 'openai',
        model: 'gpt-5',
        openaiKey: 'sk-nested-provider-key',
        apiKeys: { primary: 'sk-api-keys-alias' },
        providerKeys: ['sk-provider-keys-alias'],
        authorization: 'Bearer sk-authorization-alias',
        apiCredential: 'sk-api-credential-alias',
      },
    },
    apiKey: 'sk-never-public',
    headers: { Authorization: 'Bearer sk-header-secret' },
    provider: { key: 'sk-generic-key' },
    endpoint: 'https://user:password@127.0.0.1',
  },
  rpcUrl: 'https://user:rpc-secret@127.0.0.1',
  rpcUrlsByChainId: { 1: ['https://rpc.example.test/secret'] },
  faucet: { rpcUrl: 'https://rpc.example.test', privateKey: '0xprivate' },
  litCredentials: { litApiBase: 'https://lit.example.test', litActionCid: 'secret-cid' },
  cloudflareApiToken: 'cf-never-public',
  secrets: { openaiKey: 'sk-never-public' },
});

test('projectPublicWorkerSessionConfig returns canonical fields and recursively redacts secret-adjacent data', () => {
  const projected = projectPublicWorkerSessionConfig({
    ...buildWorkerCanonicalConfig(),
    authzEpoch: 7,
  });
  const serialized = JSON.stringify(projected);

  assert.deepEqual(projected, {
    slug: 'session-a',
    authzEpoch: 7,
    sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    configRevision: 'revision-a',
    sessionName: 'Session A',
    sessionInfo: 'Worker-canonical session',
    adminAddress: '0x0000000000000000000000000000000000000001',
    corsWorkerUrl: 'https://session-a.example.workers.dev',
    allowOrigins: ['https://app.example.test'],
    sessionModeProfile: {
      profileVersion: 1,
      preset: 'custom',
      authority: { mode: 'worker_canonical' },
      evm: { registryChainId: null },
      storage: {
        backend: 'cloudflare',
        payloadAccessControl: {
          gate: 'role_gate',
          encryption: 'worker_envelope',
          accessConditions: {
            match: 'any',
            conditions: [
              { kind: 'worker_role', role: 'admin' },
              { kind: 'agent_grant_scope', scope: 'storage' },
            ],
          },
        },
      },
      identity: { default: 'passkey', enabled: ['passkey'] },
      authorization: { mechanisms: ['worker_roles'] },
      encryption: { mode: 'worker_envelope', keyProvider: 'worker_secret' },
      surfaces: {
        web: true,
        telegram: false,
        miniApp: false,
        agentHttp: false,
        mcp: false,
        ceCc: false,
      },
      results: {
        visibility: 'participant_aggregate',
        exposure: {
          aggregateResultsEnabled: true,
          anonymizedGroupsEnabled: false,
          minGroupSize: 2,
        },
      },
      export: { scope: 'admin_raw' },
    },
    workerAuthority: {
      version: 1,
      participantScopes: ['ai', 'storage'],
      anonymousScopes: ['ai'],
    },
    storageProfile: {
      backend: 'cloudflare',
      payloadAccessControl: {
        gate: 'role_gate',
        encryption: 'worker_envelope',
        accessConditions: {
          match: 'any',
          conditions: [
            { kind: 'worker_role', role: 'admin' },
            { kind: 'agent_grant_scope', scope: 'storage' },
          ],
        },
      },
      cloudflare: {},
    },
    ai: {
      models: { fast: { provider: 'openai', model: 'gpt-5' } },
    },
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
  for (const secret of [
    'sk-never-public',
    'sk-header-secret',
    'sk-generic-key',
    'sk-nested-provider-key',
    'sk-api-keys-alias',
    'sk-provider-keys-alias',
    'sk-authorization-alias',
    'sk-api-credential-alias',
    'user:password',
    'cf-never-public',
    'rpc-secret',
    '0xprivate',
    'secret-cid',
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
});

test('projectPublicWorkerSessionConfig omits the complete persisted Lit descriptor', () => {
  const projected = projectPublicWorkerSessionConfig({
    ...buildWorkerCanonicalConfig(),
    litCredentials: {
      litApiBase: 'https://api2.chipotle.litprotocol.com',
      litGroupId: 'group_123',
      litPkpId: 'pkp_123',
      litActionCid: 'bafy123',
    },
  });

  assert.equal(Object.prototype.hasOwnProperty.call(projected, 'litCredentials'), false);
  assert.equal(JSON.stringify(projected).includes('bafy123'), false);
});

test('projectPublicWorkerSessionConfig cannot expose the non-enumerable runtime gate RPC credential', () => {
  const secretRpcUrl = 'https://private-rpc.example.test/eth';
  const runtimeConfig = attachSessionSecretRpcForGateRuntime({
    config: {
      slug: 'session-a',
      networkChainId: 31337,
      sessionModeProfile: { authority: { mode: 'worker_canonical' } },
    },
    secrets: { customRpcUrl: secretRpcUrl },
  });

  const projected = projectPublicWorkerSessionConfig(runtimeConfig);

  assert.deepEqual(projected, {
    slug: 'session-a',
    networkChainId: 31337,
    sessionModeProfile: { authority: { mode: 'worker_canonical' } },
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
  assert.equal(JSON.stringify(projected).includes(secretRpcUrl), false);
});

test('projectPublicWorkerSessionConfig keeps worker-canonical editable text metadata reload-safe', () => {
  const projected = projectPublicWorkerSessionConfig({
    sessionEndsAt: '2099-01-02T03:04:00.000Z',
    interviewModeEnabled: false,
    pileAutoAdvanceEnabled: false,
    interviewMode: { enabled: false, provider: 'openai', realtimeModel: 'gpt-live-1' },
    defaultTags: 'worker, canonical',
    defaultGroupTags: 'facilitators,reviewers',
    defaultSbtTags: 'member',
    questionsGenPrompt: 'Ask a worker-owned question',
    agentInstructions: '# Taking part\n\nJoin the Reviewers group.',
    defaultFilterState: { sort: 'recent' },
    defaultFeaturedSBTs: ['0x0000000000000000000000000000000000000001'],
    autoFeatureSBTsBySessionSlug: true,
    HIGHLIGHTED_QUESTION_IDS: ['q1'],
    BLOCKED_QUESTION_IDS: ['q2'],
    HIGHLIGHTED_SURVEY_IDS: ['s1'],
    BLOCKED_SURVEY_IDS: ['s2'],
    ignored_SBTs_LIST: ['0x0000000000000000000000000000000000000002'],
    featured_SBTs_LIST: ['0x0000000000000000000000000000000000000003'],
  });

  assert.deepEqual(projected, {
    sessionEndsAt: '2099-01-02T03:04:00.000Z',
    interviewModeEnabled: false,
    pileAutoAdvanceEnabled: false,
    interviewMode: { enabled: false, provider: 'openai', realtimeModel: 'gpt-live-1' },
    defaultTags: 'worker, canonical',
    defaultGroupTags: 'facilitators,reviewers',
    defaultSbtTags: 'member',
    questionsGenPrompt: 'Ask a worker-owned question',
    agentInstructions: '# Taking part\n\nJoin the Reviewers group.',
    defaultFilterState: { sort: 'recent' },
    defaultFeaturedSBTs: ['0x0000000000000000000000000000000000000001'],
    autoFeatureSBTsBySessionSlug: true,
    HIGHLIGHTED_QUESTION_IDS: ['q1'],
    BLOCKED_QUESTION_IDS: ['q2'],
    HIGHLIGHTED_SURVEY_IDS: ['s1'],
    BLOCKED_SURVEY_IDS: ['s2'],
    ignored_SBTs_LIST: ['0x0000000000000000000000000000000000000002'],
    featured_SBTs_LIST: ['0x0000000000000000000000000000000000000003'],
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

test('projectPublicWorkerSessionConfig publishes only the versioned Agent Session Wrapped capability record', () => {
  const projected = projectPublicWorkerSessionConfig({
    slug: 'session-a',
    agentSessionWrapped: {
      version: 1,
      enabled: true,
      origin: 'https://wrapped-session-a.example.workers.dev',
      protocolVersion: 'agent-session-wrapped-v1',
      revision: 'wrapped-revision-1',
      verifiedAt: '2026-07-20T18:00:00.000Z',
      cloudflareApiToken: 'must-not-publish',
      generatedSecret: 'must-not-publish',
    },
  });

  assert.deepEqual(projected, {
    slug: 'session-a',
    agentSessionWrapped: {
      version: 1,
      enabled: true,
      origin: 'https://wrapped-session-a.example.workers.dev',
      protocolVersion: 'agent-session-wrapped-v1',
      revision: 'wrapped-revision-1',
      verifiedAt: '2026-07-20T18:00:00.000Z',
    },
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
  assert.equal(JSON.stringify(projected).includes('must-not-publish'), false);
});

test('Cloudflare deployment-token detection covers aliases and nested Cloudflare token fields', () => {
  assert.equal(findForbiddenCloudflareDeploymentTokenPath({ cfApiToken: 'secret' }), 'config.cfApiToken');
  assert.equal(
    findForbiddenCloudflareDeploymentTokenPath({ cloudflare: { credentials: { token: 'secret' } } }),
    'config.cloudflare.credentials.token',
  );
  assert.equal(findForbiddenCloudflareDeploymentTokenPath({ ai: { models: {} } }), '');
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ ai: { headers: { Authorization: 'Bearer secret' } } }),
    'config.ai.headers',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ ai: { endpoint: 'https://user:password@127.0.0.1' } }),
    'config.ai.endpoint',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ sessionModeProfile: { authorization: { mechanisms: ['worker_roles'] } } }),
    '',
  );
  assert.equal(findForbiddenWorkerConfigSecretPath({ openaiKey: 'secret' }), 'config.openaiKey');
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ ai: { models: { fast: { openaiKey: 'secret' } } } }),
    'config.ai.models.fast.openaiKey',
  );
  for (const alias of ['apiKeys', 'providerKeys', 'authorization', 'apiCredential']) {
    assert.equal(
      findForbiddenWorkerConfigSecretPath({ ai: { models: { fast: { [alias]: 'secret' } } } }),
      `config.ai.models.fast.${alias}`,
    );
  }
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ nested: { provider: { apiKeys: { primary: 'secret' } } } }),
    'config.nested.provider.apiKeys',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ nested: { customProviderKey: 'secret' } }),
    'config.nested.customProviderKey',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ nested: { requestKey: 'secret' } }),
    'config.nested.requestKey',
  );
  for (const [config, expectedPath] of [
    [{ nested: { faucet: 'secret' } }, 'config.nested.faucet'],
    [{ arbitrary: [{ deeper: { faucet: { amountEth: '0.001' } } }] }, 'config.arbitrary.0.deeper.faucet'],
    [{ nested: { password: 'secret' } }, 'config.nested.password'],
    [{ nested: { token: 'secret' } }, 'config.nested.token'],
    [{ nested: { arweaveJwk: { kty: 'RSA' } } }, 'config.nested.arweaveJwk'],
    [{ arbitrary: [{ deeper: { password: 'secret' } }] }, 'config.arbitrary.0.deeper.password'],
    [{ arbitrary: [{ deeper: { token: 'secret' } }] }, 'config.arbitrary.0.deeper.token'],
    [{ arbitrary: [{ deeper: { arweaveJwk: 'secret' } }] }, 'config.arbitrary.0.deeper.arweaveJwk'],
  ]) {
    assert.equal(findForbiddenWorkerConfigSecretPath(config), expectedPath);
  }
  assert.equal(findForbiddenWorkerConfigSecretPath({ requestKey: 'secret' }), 'config.requestKey');
  assert.equal(findForbiddenWorkerConfigSecretPath({ customProviderKey: 'secret' }), 'config.customProviderKey');
  assert.equal(findForbiddenWorkerConfigSecretPath({
    litCredentials: {
      litApiBase: 'https://api2.chipotle.litprotocol.com',
      litGroupId: 'group_123',
      litPkpId: 'pkp_123',
      litActionCid: 'bafy123',
    },
  }), '');
  for (const unsafeLitCredentials of [
    { litAccountApiKey: 'account-secret' },
    { litUsageApiKey: 'usage-secret' },
    { apiKey: 'generic-secret' },
    { token: 'generic-secret' },
    { litNetwork: 'datil' },
    { metadata: { clientSecret: 'nested-secret' } },
    { litApiBase: 'https://user:secret@127.0.0.1' },
  ]) {
    assert.match(
      findForbiddenWorkerConfigSecretPath({ litCredentials: unsafeLitCredentials }),
      /^config\.litCredentials\./,
    );
  }
  assert.equal(findForbiddenWorkerConfigSecretPath({ authorization: 'Bearer secret' }), 'config.authorization');
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ sessionModeProfile: { authorization: 'Bearer secret' } }),
    'config.sessionModeProfile.authorization',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ sessionModeProfile: { authorization: ['Bearer secret'] } }),
    'config.sessionModeProfile.authorization',
  );
  assert.deepEqual(
    projectPublicWorkerSessionConfig({ sessionModeProfile: { authorization: 'Bearer secret' } }),
    {
      sessionModeProfile: {},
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
    },
  );
  assert.equal(findForbiddenWorkerConfigSecretPath({ keyProvider: 'worker_secret' }), '');
  assert.equal(findForbiddenWorkerConfigSecretPath({ publicKey: 'public-id' }), '');
  assert.equal(findForbiddenWorkerConfigSecretPath({ resourceKey: 'default' }), '');
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ authorization: { roles: { moderator: [] } } }),
    '',
  );
  assert.equal(findForbiddenWorkerConfigSecretPath({ workerAuthority: { resourceKey: 'public-id' } }), '');
  assert.equal(findForbiddenWorkerConfigSecretPath({ nested: { publicKey: 'public-id' } }), '');
  assert.equal(findForbiddenWorkerConfigSecretPath({ nested: { resourceKey: 'default' } }), '');
  assert.equal(
    findForbiddenWorkerConfigSecretPath({
      scopes: {
        ai: true,
        faucet: false,
        token: false,
        password: false,
        arweaveJwk: false,
      },
    }),
    '',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ scopes: { faucet: 'secret' } }),
    'config.scopes.faucet',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({ scopes: { nested: { token: false } } }),
    'config.scopes.nested.token',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({
      faucet: {
        rpcUrl: 'https://rpc.example.test',
        amountEth: '0.001',
      },
    }),
    '',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({
      nested: {
        exposesWorkerToken: false,
        passwordProtected: true,
        tokenType: 'Bearer',
      },
    }),
    '',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({
      storageEnvelope: {
        keyProvider: 'worker_secret',
        sessionKey: {
          version: 1,
          alg: 'AES-256-GCM',
          wrapAlg: 'AES-GCM-KW-v1',
          iv: 'public-iv',
          wrappedKey: 'encrypted-key-material',
        },
      },
    }),
    '',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({
      storageEnvelope: { sessionKey: { privateKey: 'plaintext-secret' } },
    }),
    'config.storageEnvelope.sessionKey.privateKey',
  );
  assert.equal(
    findForbiddenWorkerConfigSecretPath({
      storageEnvelope: { unrelatedKey: 'plaintext-secret' },
    }),
    'config.storageEnvelope.unrelatedKey',
  );
});

test('the directory receives only the address authorised by a completed publication', async () => {
  const config = buildWorkerCanonicalConfig();
  const read = () => dispatchSessionConfigBootstrapRequest({
    request: new Request(config.corsWorkerUrl + '/session-config?slug=session-a&directory=1'),
    env: {},
    deps: {
      resolveRequestSlugWithoutToken: () => ({ ok: true, slug: config.slug, explicitSlugProvided: true }),
      getSessionConfig: async () => config,
      getCorsContext: async () => ({ ok: true, headers: {} }),
      json: (body, status) => ({ body, status }),
    },
  });
  assert.equal((await read()).status, 404);
  config.sessionDirectory = 'link';
  assert.equal((await read()).status, 404);
  config.workerCanonicalPublicationRevision = config.configRevision;
  const address = { worker: config.corsWorkerUrl, slug: config.slug, sessionId: config.sessionId };
  assert.deepEqual(await read(), { status: 200, body: { ...address, mode: 'link' } });
  config.sessionDirectory = 'listed';
  assert.deepEqual((await read()).body, { ...address, mode: 'listed' });
  delete config.sessionDirectory;
  assert.equal((await read()).status, 404);
});

test('dispatchSessionConfigBootstrapRequest returns only CORS-scoped worker-canonical config', async () => {
  const config = buildWorkerCanonicalConfig();
  const response = await dispatchSessionConfigBootstrapRequest({
    request: new Request('https://worker.example/session-config?slug=session-a', {
      headers: { Origin: 'https://app.example.test', 'X-Session-Slug': 'session-a' },
    }),
    env: { GROUP_KV: {} },
    slugHint: '',
    baseHeaders: {},
    deps: {
      resolveRequestSlugWithoutToken: () => ({ ok: true, slug: 'session-a', explicitSlugProvided: true }),
      getSessionConfig: async () => config,
      getCorsContext: async () => ({
        ok: true,
        headers: { 'Access-Control-Allow-Origin': 'https://app.example.test' },
      }),
      json: (body, status, headers) => ({ body, status, headers }),
    },
    constants: {
      missingSlugError: 'Session slug is required.',
      sessionConfigNotFoundError: 'Session config not found.',
    },
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.sessionSlug, 'session-a');
  assert.equal(response.body.config.configRevision, 'revision-a');
  assert.equal(JSON.stringify(response).includes('sk-never-public'), false);
  assert.deepEqual(Object.fromEntries(response.headers.entries()), {
    'access-control-allow-origin': 'https://app.example.test',
    'cache-control': 'no-store',
    vary: 'Origin, X-Session-Slug, Authorization, X-CE-Group-Invite',
  });
});

test('dispatchSessionConfigBootstrapRequest fails closed on incoherent profile/storage readback', async () => {
  const conditionMismatch = buildWorkerCanonicalConfig();
  conditionMismatch.storageProfile.payloadAccessControl.accessConditions = {
    match: 'any',
    conditions: [{ kind: 'worker_role', role: 'member' }],
  };
  const backendMismatch = buildWorkerCanonicalConfig();
  backendMismatch.storageProfile = { backend: 'arweave' };
  const missingStorage = buildWorkerCanonicalConfig();
  delete missingStorage.storageProfile;

  let corsReads = 0;
  for (const config of [conditionMismatch, backendMismatch, missingStorage]) {
    const response = await dispatchSessionConfigBootstrapRequest({
      request: new Request('https://worker.example/session-config?slug=session-a', {
        headers: { Origin: 'https://app.example.test', 'X-Session-Slug': 'session-a' },
      }),
      env: {},
      slugHint: '',
      baseHeaders: {},
      deps: {
        resolveRequestSlugWithoutToken: () => ({ ok: true, slug: 'session-a', explicitSlugProvided: true }),
        getSessionConfig: async () => config,
        getCorsContext: async () => {
          corsReads += 1;
          return { ok: true, headers: {} };
        },
        json: (body, status, headers) => ({ body, status, headers }),
      },
      constants: {
        missingSlugError: 'Session slug is required.',
        sessionConfigNotFoundError: 'Session config not found.',
      },
    });

    assert.equal(response.status, 404);
    assert.deepEqual(response.body, { error: 'Session config not found.' });
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
  assert.equal(corsReads, 0);
});

test('dispatchSessionConfigBootstrapRequest rejects invalid or mismatched slug query aliases', async () => {
  let configReads = 0;
  const json = (body, status, headers) => ({ body, status, headers });
  const base = {
    env: {},
    slugHint: '',
    baseHeaders: {},
    deps: {
      resolveRequestSlugWithoutToken: () => ({
        ok: true,
        slug: 'session-a',
        explicitSlugProvided: true,
      }),
      getSessionConfig: async () => {
        configReads += 1;
        return buildWorkerCanonicalConfig();
      },
      json,
    },
    constants: {
      missingSlugError: 'Session slug is required.',
      sessionConfigNotFoundError: 'Session config not found.',
    },
  };

  const mismatch = await dispatchSessionConfigBootstrapRequest({
    ...base,
    request: new Request('https://worker.example/session-config?slug=session-b', {
      headers: { 'X-Session-Slug': 'session-a' },
    }),
  });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error, 'Session config slug query does not match X-Session-Slug.');

  const invalid = await dispatchSessionConfigBootstrapRequest({
    ...base,
    request: new Request('https://worker.example/session-config?slug=Session%20A', {
      headers: { 'X-Session-Slug': 'session-a' },
    }),
  });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /Invalid session slug/);
  assert.equal(configReads, 0);
});

test('dispatchSessionConfigBootstrapRequest rejects missing config, wrong authority, and blocked CORS', async () => {
  const base = {
    request: new Request('https://worker.example/session-config', {
      headers: { Origin: 'https://blocked.example', 'X-Session-Slug': 'session-a' },
    }),
    env: {},
    baseHeaders: {},
    constants: {
      missingSlugError: 'Session slug is required.',
      sessionConfigNotFoundError: 'Session config not found.',
    },
  };
  const json = (body, status, headers) => ({ body, status, headers });
  const slugResolver = () => ({ ok: true, slug: 'session-a', explicitSlugProvided: true });

  const missingResponse = await dispatchSessionConfigBootstrapRequest({
    ...base,
    deps: { resolveRequestSlugWithoutToken: slugResolver, getSessionConfig: async () => null, json },
  });
  assert.equal(missingResponse.status, 404);
  assert.equal(missingResponse.headers.get('Cache-Control'), 'no-store');
  assert.equal(missingResponse.headers.get('Vary'), 'Origin, X-Session-Slug, Authorization, X-CE-Group-Invite');
  assert.equal((await dispatchSessionConfigBootstrapRequest({
    ...base,
    deps: {
      resolveRequestSlugWithoutToken: slugResolver,
      getSessionConfig: async () => ({
        sessionModeProfile: { authority: { mode: 'evm_registry_canonical' } },
      }),
      json,
    },
  })).status, 404);
  const blockedCorsResponse = await dispatchSessionConfigBootstrapRequest({
    ...base,
    deps: {
      resolveRequestSlugWithoutToken: slugResolver,
      getSessionConfig: async () => buildWorkerCanonicalConfig(),
      getCorsContext: async () => ({
        ok: false,
        response: new Response(JSON.stringify({ error: 'Origin not allowed.' }), {
          status: 403,
          headers: { Vary: 'Origin' },
        }),
      }),
      json,
    },
  });
  assert.equal(blockedCorsResponse.status, 403);
  assert.equal(blockedCorsResponse.headers.get('Cache-Control'), 'no-store');
  assert.equal(blockedCorsResponse.headers.get('Vary'), 'Origin, X-Session-Slug, Authorization, X-CE-Group-Invite');
});

test('GET /llms.txt serves the session\'s instructions for AI agents as text that never runs as a page', async () => {
  const instructions = '# Taking part\n\nJoin the Reviewers group.\n\n<script>alert(1)</script>';
  const read = (config, cors = { ok: true, headers: {} }) => dispatchSessionAgentInstructionsRequest({
    request: new Request('https://worker.example/llms.txt'),
    env: {},
    slugHint: 'session-a',
    baseHeaders: {},
    deps: {
      resolveRequestSlugWithoutToken: () => ({ ok: true, slug: 'session-a', explicitSlugProvided: true }),
      getSessionConfig: async () => config,
      getCorsContext: async () => cors,
      json: jsonResponse,
    },
    constants: {
      missingSlugError: 'Session slug is required.',
      sessionConfigNotFoundError: 'Session config not found.',
    },
  });

  const response = await read({ ...buildWorkerCanonicalConfig(), agentInstructions: instructions });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), instructions);
  assert.deepEqual(Object.fromEntries(response.headers.entries()), {
    'cache-control': 'no-store',
    'content-security-policy': "sandbox; default-src 'none'",
    'content-type': 'text/markdown; charset=utf-8',
    vary: 'Origin, X-Session-Slug, Authorization, X-CE-Group-Invite',
    'x-content-type-options': 'nosniff',
  });

  for (const empty of [{}, { agentInstructions: '' }, { agentInstructions: ' \n ' }]) {
    const none = await read({ ...buildWorkerCanonicalConfig(), ...empty });
    assert.equal(none.status, 404, JSON.stringify(empty));
    assert.deepEqual(await none.json(), { error: 'This session has no instructions for AI agents.' });
    assert.equal(none.headers.get('Cache-Control'), 'no-store');
  }
  // The same refusals as /session-config: a session this Worker doesn't hold,
  // one it holds for the chain, and a browser origin it doesn't accept.
  assert.equal((await read(null)).status, 404);
  assert.equal((await read({
    sessionModeProfile: { authority: { mode: 'evm_registry_canonical' } },
    agentInstructions: instructions,
  })).status, 404);
  const blocked = await read(
    { ...buildWorkerCanonicalConfig(), agentInstructions: instructions },
    { ok: false, response: jsonResponse({ error: 'Origin not allowed.' }, 403, {}) },
  );
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.text()).includes(instructions), false);
});

test('field-key capability requires the deployed KEK and audit binding, not a persisted advertisement', async () => {
  const config = { ...buildWorkerCanonicalConfig(), responseFieldEncryption: { version: 1 } };
  for (const [env, version] of [
    [{}, 0], [{ CE_STORAGE_ENVELOPE_KEK: 'test-key' }, 0],
    [{ CE_STORAGE_ENVELOPE_KEK: 'test-key', CE_STORAGE_INDEX_KV: { put: async () => {} } }, 1],
    [{ CE_STORAGE_ENVELOPE_KEK: 'test-key', GROUP_KV: { put: async () => {} } }, 0],
    [{ CE_STORAGE_ENVELOPE_KEK: 'test-key', GROUP_KV: { put: async () => {} }, CE_STORAGE_IN_GROUP_KV: '1' }, 1],
  ]) {
    const response = await dispatchSessionConfigBootstrapRequest({
      request: new Request('https://worker.example/session-config?slug=session-a'), env,
      deps: {
        resolveRequestSlugWithoutToken: () => ({ ok: true, slug: 'session-a', explicitSlugProvided: true }),
        getSessionConfig: async () => config,
        getCorsContext: async () => ({ ok: true, headers: {} }),
        json: (body, status, headers) => ({ body, status, headers }),
      },
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.config.responseFieldEncryption.version, version);
  }
});

test('public Results can advertise optional field encryption only with runtime bindings', async () => {
  const config = buildWorkerCanonicalConfig();
  config.sessionModeProfile.encryption = { mode: 'none' };
  config.sessionModeProfile.storage.payloadAccessControl = { gate: 'none', encryption: 'none' };
  config.storageProfile.payloadAccessControl = { gate: 'none', encryption: 'none' };
  config.sessionModeProfile.results.visibility = 'public_full_if_storage_public';
  config.responseFieldEncryption = { mode: 'optional', version: 1 };
  for (const [env, version] of [[{}, 0], [{ CE_STORAGE_ENVELOPE_KEK: 'test', CE_STORAGE_INDEX_KV: { put: async () => {} } }, 1]]) {
    const result = await dispatchSessionConfigBootstrapRequest({
      request: new Request('https://worker.example/session-config?slug=session-a'), env,
      deps: {
        resolveRequestSlugWithoutToken: () => ({ ok: true, slug: 'session-a', explicitSlugProvided: true }),
        getSessionConfig: async () => config, getCorsContext: async () => ({ ok: true, headers: {} }),
        json: (body, status) => ({ body, status }),
      },
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.deepEqual(result.body.config.responseFieldEncryption, { mode: 'optional', version });
    assert.equal(result.body.config.sessionModeProfile.results.visibility, 'public_full_if_storage_public');
  }
});
