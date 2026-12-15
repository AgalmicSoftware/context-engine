import test from 'node:test';
import assert from 'node:assert/strict';

import { dispatchAdminRequest } from './adminRequestDispatch.js';
import {
  getSessionConfig,
  getSessionSecrets,
  putSessionConfig,
  putSessionSecrets,
} from './sessionConfigSecretsStore.js';
import { mergeWorkerConfigRecords } from './sessionConfigNormalization.js';
import { applySessionConfigMutation } from './sessionConfigMutation.js';
import { executeWorkerGroupMutation } from './workerGroups.js';

const createJsonStub = () => (body, status, headers) => ({ body, status, headers });

const createSignedBody = (overrides = {}) => ({
  address: '0xabc',
  message: 'signed-message',
  signature: '0xsig',
  ...overrides,
});

const createWorkerSessionModeProfile = () => ({
  profileVersion: 1,
  preset: 'custom',
  authority: { mode: 'worker_canonical' },
  evm: { registryChainId: null },
  storage: {
    backend: 'cloudflare',
    payloadAccessControl: { gate: 'none', encryption: 'none' },
  },
  identity: { default: 'passkey', enabled: ['passkey'] },
  authorization: { mechanisms: ['worker_roles'] },
  encryption: { mode: 'none' },
  surfaces: {
    web: true,
    telegram: false,
    miniApp: false,
    agentHttp: false,
    mcp: false,
    ceCc: false,
  },
  results: {
    visibility: 'public_full_if_storage_public',
    exposure: {
      aggregateResultsEnabled: true,
      anonymizedGroupsEnabled: false,
      minGroupSize: 2,
    },
  },
  export: { scope: 'all_session' },
});

const createWorkerStorageProfile = () => ({
  backend: 'cloudflare',
  payloadAccessControl: { gate: 'none', encryption: 'none' },
});

const createRegistrySessionModeProfile = () => ({
  profileVersion: 1,
  preset: 'custom',
  authority: { mode: 'evm_registry_canonical' },
  evm: { registryChainId: 11155420 },
  storage: { backend: 'arweave' },
  identity: { default: 'wallet', enabled: ['wallet', 'passkey'] },
  authorization: { mechanisms: ['sbt_onchain'] },
  encryption: { mode: 'none' },
  surfaces: {
    web: true,
    telegram: false,
    miniApp: false,
    agentHttp: false,
    mcp: false,
    ceCc: false,
  },
  results: {
    visibility: 'public_full_if_storage_public',
    exposure: {
      aggregateResultsEnabled: true,
      anonymizedGroupsEnabled: false,
      minGroupSize: 2,
    },
  },
  export: { scope: 'all_session' },
});

const createMemoryKv = () => {
  const values = new Map();
  return {
    get: async (key) => values.get(key) || null,
    put: async (key, value) => {
      values.set(key, value);
    },
  };
};

const createAdminDeps = (overrides = {}) => {
  const defaultMergeConfig = ({ existingConfig, incomingConfig, slug }) => ({
    existingConfig,
    incomingConfig,
    slug,
    merged: true,
  });
  const defaultMergeLimits = ({ existingConfig, incomingLimits, slug }) => ({
    existingConfig,
    incomingLimits,
    slug,
    merged: true,
  });
  const deps = {
    json: createJsonStub(),
    resolveAdminRequestAuthority: async () => ({
      ok: true,
      address: '0xabc',
      expectedAuthority: { actor: '0xabc', revision: 1, authzEpoch: 0 },
      existingConfig: { adminAddress: '0xabc' },
      headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
      targetSlug: 'session-a',
    }),
    mergeWorkerConfigRecords: defaultMergeConfig,
    mergeWorkerLimitRecords: defaultMergeLimits,
    putSessionConfig: async () => {},
    getSessionSecrets: async () => ({ openaiKey: 'sk-existing' }),
    normalizeSecretValue: (value) => value,
    putSessionSecrets: async () => {},
    MISSING_SLUG_ERROR: 'Missing sessionSlug.',
    ...overrides,
  };
  if (!overrides.applySessionConfigMutation) {
    deps.applySessionConfigMutation = ({ existingConfig, mutation, slug }) => {
      const applied = applySessionConfigMutation({ existingConfig, mutation, slug });
      if (!applied.ok || applied.skipPersistence) return applied;

      let nextConfig = applied.config;
      if (mutation.kind === 'set-config' && deps.mergeWorkerConfigRecords !== mergeWorkerConfigRecords) {
        nextConfig = deps.mergeWorkerConfigRecords({
          existingConfig,
          incomingConfig: mutation.incomingConfig,
          slug,
        });
      } else if (mutation.kind === 'set-limits') {
        nextConfig = deps.mergeWorkerLimitRecords({
          existingConfig,
          incomingLimits: mutation.incomingLimits,
          slug,
        });
      } else if (mutation.kind === 'merge-lit-credentials' && deps.mergeWorkerConfigRecords !== mergeWorkerConfigRecords) {
        nextConfig = deps.mergeWorkerConfigRecords({
          existingConfig,
          incomingConfig: {
            litCredentials: {
              ...((existingConfig?.litCredentials && typeof existingConfig.litCredentials === 'object')
                ? existingConfig.litCredentials
                : {}),
              ...mutation.litCredentials,
            },
          },
          slug,
        });
      }
      return { ...applied, config: nextConfig };
    };
  }
  if (!Object.prototype.hasOwnProperty.call(overrides, 'executeCoordinatedSessionConfigMutation')) {
    deps.executeCoordinatedSessionConfigMutation = async ({
      env,
      slug,
      existingConfig,
      mutation,
    }) => {
      const result = deps.applySessionConfigMutation({ existingConfig, mutation, slug });
      if (!result?.ok) {
        return {
          ok: false,
          status: result?.status || 400,
          body: { error: result?.error || 'Session config mutation failed.' },
        };
      }
      if (!result.skipPersistence) await deps.putSessionConfig(env, slug, result.config);
      return { ok: true, status: 200, body: { ok: true } };
    };
  }
  deps.preflightSessionLitProvisioning ||= async () => ({});
  deps.beginSessionLitProvisioning ||= async () => ({ attemptId: 'fixture-attempt', checkpoint: {} });
  deps.checkpointSessionLitProvisioning ||= async () => ({});
  deps.releaseSessionLitProvisioning ||= async () => ({});
  if (!Object.prototype.hasOwnProperty.call(overrides, 'ensureSessionLitAuthorizationSigner')) {
    deps.ensureSessionLitAuthorizationSigner = async ({ proposedPrivateKey }) => proposedPrivateKey;
  }
  if (!Object.prototype.hasOwnProperty.call(overrides, 'updateSessionSecretsAfterLitRepair')) {
    deps.updateSessionSecretsAfterLitRepair = async ({ env, slug, incomingSecrets }) => {
      await deps.putSessionSecrets(env, slug, { ...await deps.getSessionSecrets(env, slug), ...incomingSecrets });
      return { ok: true, status: 200, body: { ok: true } };
    };
  }
  if (!Object.prototype.hasOwnProperty.call(overrides, 'finalizeSessionLitAuthorization')) {
    deps.finalizeSessionLitAuthorization = async ({ env, slug, baseConfig, litCredentials, secretOutputs }) => {
      const existingSecrets = await deps.getSessionSecrets(env, slug) || {};
      if (secretOutputs) await deps.putSessionSecrets(env, slug, { ...existingSecrets, ...secretOutputs });
      return deps.executeCoordinatedSessionConfigMutation({ env, slug, existingConfig: baseConfig,
        mutation: { kind: 'merge-lit-credentials', litCredentials } });
    };
  }
  if (overrides.provisionLitChipotleAction) {
    deps.provisionLitChipotleAction = async (options) => {
      const result = await overrides.provisionLitChipotleAction(options);
      return result.litCredentials ? result : { ...result, litCredentials: {
        ...(result.apiBase ? { litApiBase: result.apiBase } : {}),
        ...(result.litActionCid ? { litActionCid: result.litActionCid } : {}),
        ...(result.litGroupId ? { litGroupId: result.litGroupId } : {}),
        ...(result.litPkpId ? { litPkpId: result.litPkpId } : {}),
      } };
    };
  }
  return deps;
};

test('dispatchAdminRequest preserves invalid-json failure before signed request handling', async () => {
  let authorityCalled = false;

  const result = await dispatchAdminRequest({
    request: {
      json: async () => {
        throw new Error('bad json');
      },
    },
    env: { GROUP_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => {
        authorityCalled = true;
        return { ok: true };
      },
    }),
  });

  assert.equal(authorityCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Invalid JSON.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
});

test('dispatchAdminRequest fails closed without a coordinator binding', async () => {
  let putCalls = 0;
  const deps = createAdminDeps({
    executeCoordinatedSessionConfigMutation: null,
    putSessionConfig: async () => { putCalls += 1; },
  });

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        config: { sessionName: 'Persist directly' },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps,
  });

  assert.equal(result.status, 503);
  assert.match(result.body.error, /coordination is unavailable/i);
  assert.equal(putCalls, 0);
});

test('dispatchAdminRequest merges config and persists the result after authority resolution', async () => {
  const calls = [];
  const request = {
    json: async () => createSignedBody({
      config: { sessionName: 'Updated Session' },
    }),
  };
  const env = { GROUP_KV: {} };
  const baseHeaders = { 'Access-Control-Allow-Origin': '*' };

  const result = await dispatchAdminRequest({
    request,
    env,
    baseHeaders,
    slug: 'env-slug',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async (value) => {
        assert.equal(value.request, request);
        assert.equal(value.env, env);
        assert.equal(value.body.config.sessionName, 'Updated Session');
        assert.equal(value.slugHint, 'env-slug');
        assert.equal(value.action, 'set-config');
        assert.equal(value.baseHeaders, baseHeaders);
        return {
          ok: true,
          existingConfig: null,
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug: 'session-a',
        };
      },
      mergeWorkerConfigRecords: ({ existingConfig, incomingConfig, slug }) => {
        calls.push(['mergeWorkerConfigRecords', existingConfig, incomingConfig, slug]);
        return { merged: true, slug };
      },
      putSessionConfig: async (envArg, slugArg, configArg) => {
        calls.push(['putSessionConfig', envArg, slugArg, configArg]);
      },
    }),
  });

  assert.deepEqual(calls, [
    ['mergeWorkerConfigRecords', null, { sessionName: 'Updated Session' }, 'session-a'],
    ['putSessionConfig', env, 'session-a', { merged: true, slug: 'session-a' }],
  ]);
  assert.deepEqual(result, {
    body: { ok: true },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects explicit invalid security modes before config persistence', async () => {
  const invalidAuthority = createWorkerSessionModeProfile();
  invalidAuthority.authority.mode = 'registry';
  const invalidEncryption = createWorkerSessionModeProfile();
  invalidEncryption.encryption.mode = 'mystery';
  const invalidKeyProvider = createWorkerSessionModeProfile();
  invalidKeyProvider.encryption = {
    mode: 'worker_envelope',
    keyProvider: 'cloudflare_secrets_store',
  };
  const invalidConfigs = [
    {
      path: 'sessionModeProfile.authority.mode',
      config: { sessionModeProfile: invalidAuthority },
    },
    {
      path: 'sessionModeProfile.encryption.mode',
      config: { sessionModeProfile: invalidEncryption },
    },
    {
      path: 'sessionModeProfile.encryption.keyProvider',
      config: { sessionModeProfile: invalidKeyProvider },
    },
    {
      path: 'storageProfile.payloadAccessControl.gate',
      config: { storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: '   ' } } },
    },
    {
      path: 'storageProfile.payloadAccessControl.encryption',
      config: {
        storageProfile: { backend: 'cloudflare', payloadAccessControl: { encryption: 'plaintext' } },
      },
    },
    {
      path: 'storageProfile.payloadAccessControl.mode',
      config: { storageProfile: { backend: 'cloudflare', payloadAccessControl: { mode: 'public-read' } } },
    },
  ];

  for (const { path, config } of invalidConfigs) {
    let writes = 0;
    const result = await dispatchAdminRequest({
      request: { json: async () => createSignedBody({ config }) },
      env: { GROUP_KV: {} },
      baseHeaders: {},
      slug: 'session-a',
      action: 'set-config',
      deps: createAdminDeps({
        resolveAdminRequestAuthority: async () => ({
          ok: true,
          existingConfig: null,
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug: 'session-a',
        }),
        mergeWorkerConfigRecords,
        putSessionConfig: async () => { writes += 1; },
      }),
    });

    assert.equal(writes, 0, path);
    assert.deepEqual(result, {
      body: { error: `Invalid session config mode at ${path}.` },
      status: 400,
      headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    }, path);
  }
});

test('dispatchAdminRequest preserves a freshly stored storage envelope during the next config mutation', async () => {
  const env = { GROUP_KV: createMemoryKv() };
  const storageEnvelope = {
    version: 1,
    keyProvider: 'worker_secret',
    sessionKey: {
      version: 1,
      alg: 'AES-256-GCM',
      wrapAlg: 'AES-GCM-KW-v1',
      keyId: 'session:session-a:fresh-envelope',
      createdAt: '2026-07-15T00:00:00.000Z',
      iv: 'public-iv',
      wrappedKey: 'encrypted-key-material',
    },
  };
  await putSessionConfig(env, 'session-a', {
    slug: 'session-a',
    adminAddress: '0xabc',
    sessionName: 'Before mutation',
    storageEnvelope,
  });

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        config: { sessionName: 'After mutation' },
      }),
    },
    env,
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        address: '0xabc',
        existingConfig: await getSessionConfig(env, 'session-a'),
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      applySessionConfigMutation,
      mergeWorkerConfigRecords,
      putSessionConfig,
    }),
  });

  assert.equal(result.status, 200);
  const persisted = await getSessionConfig(env, 'session-a');
  assert.equal(persisted.sessionName, 'After mutation');
  assert.deepEqual(persisted.storageEnvelope, storageEnvelope);
});

test('dispatchAdminRequest rejects changes to an initialized worker-canonical identity', async () => {
  const existingConfig = {
    slug: 'session-a',
    sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    corsWorkerUrl: 'https://session-a.workers.dev',
    sessionModeProfile: createWorkerSessionModeProfile(),
    storageProfile: createWorkerStorageProfile(),
    sessionName: 'Canonical Session',
  };
  const unsafePatches = [
    {
      label: 'slug',
      config: { sessionName: 'Cross-slug update' },
      targetSlug: 'session-b',
    },
    {
      label: 'session id',
      config: { sessionId: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    },
    {
      label: 'authority mode',
      config: {
        sessionModeProfile: createRegistrySessionModeProfile(),
        storageProfile: { backend: 'arweave' },
      },
    },
    {
      label: 'worker URL',
      config: { corsWorkerUrl: 'https://replacement.workers.dev' },
    },
  ];

  for (const { label, config, targetSlug = 'session-a' } of unsafePatches) {
    let writes = 0;
    const result = await dispatchAdminRequest({
      request: {
        json: async () => createSignedBody({ config }),
      },
      env: { GROUP_KV: {} },
      baseHeaders: {},
      slug: 'session-a',
      action: 'set-config',
      deps: createAdminDeps({
        resolveAdminRequestAuthority: async () => ({
          ok: true,
          existingConfig,
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug,
        }),
        mergeWorkerConfigRecords,
        putSessionConfig: async () => { writes += 1; },
      }),
    });

    assert.equal(writes, 0, label);
    assert.deepEqual(result, {
      body: { error: 'Worker-canonical session identity cannot be changed after initialization.' },
      status: 409,
      headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    }, label);
  }
});

test('dispatchAdminRequest treats sessionId and sessionIdHex as one immutable canonical identity', async () => {
  const existingConfig = {
    slug: 'session-a',
    sessionIdHex: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    corsWorkerUrl: 'https://session-a.workers.dev',
    sessionModeProfile: createWorkerSessionModeProfile(),
    storageProfile: createWorkerStorageProfile(),
  };

  for (const config of [
    { sessionIdHex: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    { sessionId: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
  ]) {
    let writes = 0;
    const result = await dispatchAdminRequest({
      request: { json: async () => createSignedBody({ config }) },
      env: { GROUP_KV: {} },
      baseHeaders: {},
      slug: 'session-a',
      action: 'set-config',
      deps: createAdminDeps({
        resolveAdminRequestAuthority: async () => ({
          ok: true,
          existingConfig,
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug: 'session-a',
        }),
        mergeWorkerConfigRecords,
        putSessionConfig: async () => { writes += 1; },
      }),
    });

    assert.equal(result.status, 409);
    assert.equal(writes, 0);
  }

  const writes = [];
  const equivalentResult = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        config: { sessionId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      mergeWorkerConfigRecords,
      putSessionConfig: async (...args) => { writes.push(args); },
    }),
  });

  assert.equal(equivalentResult.status, 200);
  assert.equal(writes.length, 1);
});

test('dispatchAdminRequest finalizes the first canonical publication revision and rejects stale wizard revisions', async () => {
  const deploymentConfig = {
    slug: 'session-a',
    sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    configRevision: 'deployment-seed',
    corsWorkerUrl: 'https://session-a.workers.dev',
    sessionModeProfile: createWorkerSessionModeProfile(),
    storageProfile: createWorkerStorageProfile(),
    sessionName: 'Deployment seed',
  };
  let persistedConfig = deploymentConfig;
  let writeCount = 0;
  const runSetConfig = async (config) => dispatchAdminRequest({
    request: { json: async () => createSignedBody({ config }) },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: persistedConfig,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      mergeWorkerConfigRecords,
      putSessionConfig: async (_env, _slug, nextConfig) => {
        writeCount += 1;
        persistedConfig = nextConfig;
      },
    }),
  });

  const firstPublishConfig = {
    sessionName: 'Published session',
    configRevision: 'publication-a',
  };
  assert.equal((await runSetConfig(firstPublishConfig)).status, 200);
  assert.equal(persistedConfig.configRevision, 'publication-a');
  assert.equal(persistedConfig.workerCanonicalPublicationRevision, 'publication-a');

  // An exact transport replay is idempotent and cannot reapply stale fields.
  const writesAfterPublish = writeCount;
  assert.equal((await runSetConfig(firstPublishConfig)).status, 200);
  assert.equal(writeCount, writesAfterPublish);
  assert.equal(persistedConfig.workerCanonicalPublicationRevision, 'publication-a');

  const sameRevisionConflict = await runSetConfig({
    sessionName: 'Conflicting same-revision payload',
    configRevision: 'publication-a',
  });
  assert.equal(sameRevisionConflict.status, 409);
  assert.equal(writeCount, writesAfterPublish);
  assert.equal(persistedConfig.sessionName, 'Published session');

  const beforeStaleWrite = structuredClone(persistedConfig);
  const staleResult = await runSetConfig({
    sessionName: 'Stale tab overwrite',
    configRevision: 'publication-b',
  });
  assert.equal(staleResult.status, 409);
  assert.deepEqual(persistedConfig, beforeStaleWrite);

  // Later admin patches omit configRevision and preserve the finalized revision.
  assert.equal((await runSetConfig({ allowOrigins: ['https://admin.example.test'] })).status, 200);
  assert.equal(persistedConfig.configRevision, 'publication-a');
  assert.equal(persistedConfig.workerCanonicalPublicationRevision, 'publication-a');
  assert.deepEqual(persistedConfig.allowOrigins, ['https://admin.example.test']);

  const writesAfterAdminPatch = writeCount;
  assert.equal((await runSetConfig(firstPublishConfig)).status, 200);
  assert.equal(writeCount, writesAfterAdminPatch);
  assert.deepEqual(persistedConfig.allowOrigins, ['https://admin.example.test']);
});

test('dispatchAdminRequest permits non-identity updates to an initialized worker-canonical session', async () => {
  const existingConfig = {
    slug: 'session-a',
    sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    corsWorkerUrl: 'https://session-a.workers.dev',
    sessionModeProfile: createWorkerSessionModeProfile(),
    storageProfile: createWorkerStorageProfile(),
    sessionName: 'Canonical Session',
  };
  const writes = [];

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        config: { sessionName: 'Updated Canonical Session' },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      mergeWorkerConfigRecords,
      putSessionConfig: async (...args) => { writes.push(args); },
    }),
  });

  assert.equal(result.status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][2].sessionName, 'Updated Canonical Session');
  assert.equal(writes[0][2].sessionId, existingConfig.sessionId);
});

test('dispatchAdminRequest seeds bootstrap adminAddress from the top-level body when the first config patch omits it', async () => {
  const calls = [];

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        adminAddress: '0xabc',
        config: {
          allowOrigins: ['https://allowed.example.test'],
        },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: null,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      isAddress: (value) => value === '0xabc',
      mergeWorkerConfigRecords: ({ existingConfig, incomingConfig, slug }) => {
        calls.push(['mergeWorkerConfigRecords', existingConfig, incomingConfig, slug]);
        return { merged: true, slug, incomingConfig };
      },
      putSessionConfig: async (envArg, slugArg, configArg) => {
        calls.push(['putSessionConfig', envArg, slugArg, configArg]);
      },
    }),
  });

  assert.deepEqual(calls, [
    ['mergeWorkerConfigRecords', null, {
      allowOrigins: ['https://allowed.example.test'],
      adminAddress: '0xabc',
    }, 'session-a'],
    ['putSessionConfig', { GROUP_KV: {} }, 'session-a', {
      merged: true,
      slug: 'session-a',
      incomingConfig: {
        allowOrigins: ['https://allowed.example.test'],
        adminAddress: '0xabc',
      },
    }],
  ]);
  assert.deepEqual(result, {
    body: { ok: true },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects Cloudflare deployment tokens in session config before persistence', async () => {
  let writes = 0;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        config: {
          sessionModeProfile: { authority: { mode: 'worker_canonical' } },
          nested: { cloudflareApiToken: 'cf-never-store' },
        },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      putSessionConfig: async () => { writes += 1; },
    }),
  });

  assert.equal(writes, 0);
  assert.deepEqual(result, {
    body: { error: 'Cloudflare deployment tokens are not allowed in session config.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects secret-like values in open config subtrees before persistence', async () => {
  let writes = 0;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        config: {
          ai: {
            models: { fast: { provider: 'openai', model: 'gpt-5' } },
            headers: { Authorization: 'Bearer secret' },
          },
        },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      putSessionConfig: async () => { writes += 1; },
    }),
  });

  assert.equal(writes, 0);
  assert.deepEqual(result, {
    body: { error: 'Secret-like values are not allowed in public session config fields.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects secret-like limit mutations before config persistence', async () => {
  let writes = 0;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        limits: { providerApiKey: 'limit-secret-must-not-persist' },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-limits',
    deps: createAdminDeps({
      applySessionConfigMutation,
      putSessionConfig: async () => { writes += 1; },
    }),
  });

  assert.equal(writes, 0);
  assert.deepEqual(result, {
    body: { error: 'Secret-like values are not allowed in public session config fields.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects secret-like Lit descriptor merges before config persistence', async () => {
  let writes = 0;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({}),
    },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'lit-chipotle-bootstrap-session',
    deps: createAdminDeps({
      getSessionSecrets: async () => ({}),
      bootstrapLitChipotleSession: async () => ({
        ok: true,
        litCredentials: {
          litApiBase: 'https://api2.chipotle.litprotocol.com',
          litAccountApiKey: 'lit-secret-must-not-persist',
        },
      }),
      applySessionConfigMutation,
      putSessionConfig: async () => { writes += 1; },
    }),
  });

  assert.equal(writes, 0);
  assert.deepEqual(result, {
    body: { error: 'Secret-like values are not allowed in public session config fields.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects nested provider secret aliases and generic top-level keys', async () => {
  const unsafeConfigs = [
    { ai: { models: { fast: { apiKeys: { primary: 'secret' } } } } },
    { ai: { models: { fast: { providerKeys: ['secret'] } } } },
    { ai: { models: { fast: { authorization: 'Bearer secret' } } } },
    { ai: { models: { fast: { apiCredential: 'secret' } } } },
    { nested: { provider: { apiKeys: { primary: 'secret' } } } },
    { nested: { customProviderKey: 'secret' } },
    { nested: { requestKey: 'secret' } },
    { authorization: 'Bearer secret' },
    { sessionModeProfile: { authorization: 'Bearer secret' } },
    { sessionModeProfile: { authorization: ['Bearer secret'] } },
    { requestKey: 'secret' },
    { customProviderKey: 'secret' },
  ];
  let writes = 0;

  for (const config of unsafeConfigs) {
    const result = await dispatchAdminRequest({
      request: { json: async () => createSignedBody({ config }) },
      env: { GROUP_KV: {} },
      baseHeaders: {},
      slug: 'session-a',
      action: 'set-config',
      deps: createAdminDeps({
        putSessionConfig: async () => { writes += 1; },
      }),
    });

    assert.equal(result.status, 400, JSON.stringify(config));
    assert.equal(
      result.body.error,
      'Secret-like values are not allowed in public session config fields.',
      JSON.stringify(config),
    );
  }

  assert.equal(writes, 0);
});

test('dispatchAdminRequest preserves allowlisted structural authorization', async () => {
  const writes = [];
  const config = {
    authorization: { roles: { moderator: ['0x00000000000000000000000000000000000000aa'] } },
    sessionModeProfile: createWorkerSessionModeProfile(),
    storageProfile: createWorkerStorageProfile(),
  };

  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody({ config }) },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      putSessionConfig: async (...args) => { writes.push(args); },
    }),
  });

  assert.equal(result.status, 200);
  assert.equal(writes.length, 1);
});

test('dispatchAdminRequest filters and normalizes allowed secrets before persisting', async () => {
  const calls = [];

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        secrets: {
          openaiKey: '  sk-new  ',
          arweaveJwk: { kty: 'RSA' },
          litAccountApiKey: '  account-secret  ',
          litUsageApiKey: '  lit-secret  ',
          ignoredSecret: 'skip-me',
        },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'set-secrets',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: { adminAddress: '0xabc' },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets: async () => ({ openaiKey: 'sk-existing', customRpcUrl: 'https://rpc.example.test' }),
      normalizeSecretValue: (value) => {
        calls.push(['normalizeSecretValue', value]);
        if (typeof value === 'string') return value.trim();
        return JSON.stringify(value);
      },
      putSessionSecrets: async (env, targetSlug, secrets) => {
        calls.push(['putSessionSecrets', env, targetSlug, secrets]);
      },
    }),
  });

  assert.deepEqual(calls, [
    ['normalizeSecretValue', '  sk-new  '],
    ['normalizeSecretValue', { kty: 'RSA' }],
    ['normalizeSecretValue', '  account-secret  '],
    ['normalizeSecretValue', '  lit-secret  '],
    ['putSessionSecrets', { GROUP_KV: {} }, 'session-a', {
      openaiKey: 'sk-new',
      customRpcUrl: 'https://rpc.example.test',
      arweaveJwk: '{"kty":"RSA"}',
      litAccountApiKey: 'account-secret',
      litUsageApiKey: 'lit-secret',
    }],
  ]);
  assert.deepEqual(result, {
    body: { ok: true },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('set-secrets sends only the normalized patch and propagates pending repair failures', async () => {
  const calls = [];
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody({ secrets: {
      openaiKey: '  fixture-provider-key  ', litAccountApiKey: null,
      litAuthorizationPrivateKey: 'must-not-be-admin-settable', unexpected: 'ignored',
    } }) },
    env: {}, baseHeaders: {}, slug: '', action: 'set-secrets',
    deps: createAdminDeps({
      getSessionSecrets: () => assert.fail('Dispatcher must not pre-read a stale whole-secrets snapshot'),
      putSessionSecrets: () => assert.fail('Dispatcher must use coordinated persistence'),
      normalizeSecretValue: (value) => value == null ? '' : String(value).trim(),
      updateSessionSecretsAfterLitRepair: async (options) => {
        calls.push(options);
        return { ok: false, status: 503, body: { error: 'Lit setup projection is pending; retry before using the new authority.' } };
      },
    }),
  });
  assert.deepEqual(calls, [{ env: {}, slug: 'session-a', expectedAuthority: { actor: '0xabc', revision: 1, authzEpoch: 0 }, incomingSecrets: { openaiKey: 'fixture-provider-key', litAccountApiKey: '' } }]);
  assert.equal(result.status, 503);
  assert.match(result.body.error, /projection is pending/);
});

test('dispatchAdminRequest returns allowed-key secret presence without exposing values', async () => {
  let putCalled = false;

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({}),
    },
    env: { GROUP_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'secret-presence',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: { adminAddress: '0xabc' },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets: async () => ({
        openaiKey: 'sk-existing',
        anthropicKey: '   ',
        customRpcUrl: 'https://rpc.example.test',
        arweaveJwk: { kty: 'RSA' },
        ignoredSecret: 'do-not-report',
      }),
      putSessionSecrets: async () => {
        putCalled = true;
      },
    }),
  });

  assert.equal(putCalled, false);
  assert.deepEqual(result, {
    body: {
      ok: true,
      sessionSlug: 'session-a',
      secrets: {
        openaiKey: true,
        anthropicKey: false,
        openrouterKey: false,
        customRpcUrl: true,
        customRpcKey: false,
        arweaveJwk: true,
        faucetPrivateKey: false,
        litAccountApiKey: false,
        litUsageApiKey: false,
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
  assert.doesNotMatch(JSON.stringify(result.body), /sk-existing|rpc\.example|do-not-report|RSA/);
});

test('dispatchAdminRequest routes signed worker group CRUD through admin auth', async () => {
  let authorityCalled = false;
  const sessionId = '0x00112233445566778899aabbccddeeff';
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        sessionId,
        group: {
          groupId: 'reviewers',
          label: 'Reviewers',
          joinMode: 'admin_add',
          memberVisibility: 'members',
        },
      }),
    },
    env: { CE_WORKER_GROUPS_KV: {
      store: new Map(),
      async put(key, value) { this.store.set(key, value); },
      async get(key) { return this.store.get(key) || null; },
      async list({ prefix = '' } = {}) {
        return { keys: [...this.store.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })) };
      },
    } },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'groups/create',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => {
        authorityCalled = true;
        return {
          ok: true,
          address: '0x0000000000000000000000000000000000000abc',
          existingConfig: {
            adminAddress: '0x0000000000000000000000000000000000000abc',
            sessionId,
          },
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug: 'session-a',
        };
      },
      now: () => Date.parse('2026-02-03T04:05:06.000Z'),
      executeCoordinatedWorkerGroupMutation: (args) => executeWorkerGroupMutation({
        ...args,
        deps: { now: () => Date.parse('2026-02-03T04:05:06.000Z') },
      }),
    }),
  });

  assert.equal(authorityCalled, true);
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.group.groupId, 'reviewers');
  assert.equal(result.body.group.createdBy.kind, 'evm_address');
});

test('dispatchAdminRequest keeps empty group-state reconciliation behind signed admin auth', async () => {
  const sessionId = '0x00112233445566778899aabbccddeeff';
  let reconcileArgs = null;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({ sessionId }),
    },
    env: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'groups/reconcile-empty',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        address: '0x0000000000000000000000000000000000000abc',
        existingConfig: {
          adminAddress: '0x0000000000000000000000000000000000000abc',
          sessionId,
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      reconcileCoordinatedWorkerGroupCapacity: async (args) => {
        reconcileArgs = args;
        return { ok: true, repaired: true, meta: { groupCount: 0 } };
      },
    }),
  });

  assert.deepEqual(reconcileArgs, {
    env: {},
    slug: 'session-a',
    sessionId,
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.repaired, true);
  assert.equal(result.body.groupCount, 0);
});

test('dispatchAdminRequest does not touch groups when admin auth fails', async () => {
  const response = { body: { error: 'Admin denied.' }, status: 403, headers: {} };
  let groupDispatchCalled = false;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        group: { groupId: 'blocked', label: 'Blocked', joinMode: 'admin_add' },
      }),
    },
    env: {},
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'groups/create',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: false, response }),
      dispatchAdminWorkerGroupRequest: async () => {
        groupDispatchCalled = true;
        return null;
      },
    }),
  });

  assert.equal(result, response);
  assert.equal(groupDispatchCalled, false);
});

test('dispatchAdminRequest reads Lit Chipotle status from worker config plus session secrets', async () => {
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({}),
    },
    env: { GROUP_KV: {}, LIT_ACCOUNT_API_KEY: 'env-key' },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'lit-chipotle-status',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          adminAddress: '0xabc',
          litCredentials: {
            litApiBase: 'https://api2.chipotle.litprotocol.com',
            litGroupId: 'group_123',
            litPkpId: 'pkp_123',
            litActionCid: 'bafy123',
          },
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets: async () => ({ litUsageApiKey: 'lit-secret' }),
      resolveLitChipotleRuntime: ({ env, config, secrets }) => {
        assert.equal(env.LIT_ACCOUNT_API_KEY, 'env-key');
        assert.equal(config.litCredentials.litGroupId, 'group_123');
        assert.equal(secrets.litUsageApiKey, 'lit-secret');
        return {
          litApiBase: 'https://api2.chipotle.litprotocol.com',
          litUsageApiKey: 'lit-secret',
          apiKeySource: 'session-secret',
          litGroupId: 'group_123',
          litPkpId: 'pkp_123',
          litActionCid: 'bafy123',
        };
      },
      readLitChipotleStatus: async ({ runtime }) => {
        assert.equal(runtime.litActionCid, 'bafy123');
        return { ok: true, ready: true, apiKeySource: 'session-secret' };
      },
    }),
  });

  assert.deepEqual(result, {
    body: { ok: true, ready: true, apiKeySource: 'session-secret' },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest rejects unsafe Lit Chipotle status API bases before status fetch', async () => {
  let readCalled = false;
  let fetchCalled = false;

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        litApiBase: 'https://attacker.example',
      }),
    },
    env: { GROUP_KV: {}, LIT_ACCOUNT_API_KEY: 'env-key' },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'lit-chipotle-status',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          adminAddress: '0xabc',
          litCredentials: {
            litApiBase: 'https://api2.chipotle.litprotocol.com',
            litGroupId: 'group_123',
            litPkpId: 'pkp_123',
            litActionCid: 'bafy123',
          },
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets: async () => ({ litUsageApiKey: 'lit-secret' }),
      readLitChipotleStatus: async () => {
        readCalled = true;
        return { ok: true };
      },
      fetchImpl: async () => {
        fetchCalled = true;
        return { ok: true, text: async () => '{}' };
      },
    }),
  });

  assert.equal(readCalled, false);
  assert.equal(fetchCalled, false);
  assert.deepEqual(result, {
    body: { error: 'Lit Chipotle API base URL host is not approved.' },
    status: 502,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

// A deploy grant deploys the release recorded on the sponsoring Worker.
const SPONSOR_RELEASE_ENV = Object.freeze({
  WORKER_BUNDLE_URL: 'https://releases.example.test/sessionCorsWorker.bundle.js',
  WORKER_BUNDLE_MANIFEST_URL: 'https://releases.example.test/worker-release-manifest.json',
});

test('dispatchAdminRequest issues one-time sponsored deploy and faucet grants', async () => {
  const kvCalls = [];
  const env = {
    ...SPONSOR_RELEASE_ENV,
    DEPLOY_HELPER_ENABLED: '1',
    GROUP_KV: {
      put: async (key, value, opts) => {
        kvCalls.push([key, JSON.parse(value), opts]);
      },
    },
  };

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        grantRequest: {
          bootstrapWorkerUrl: 'https://source-worker.example.test',
          expiresAt: '2099-03-21T12:00:00.000Z',
          deploy: {
            cloudflareApiToken: 'cf-sponsored-token',
          },
          faucet: {
            faucetPrivateKey: ' 0xfaucet ',
          },
        },
      }),
    },
    env,
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'issue-sponsored-grants',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          corsWorkerUrl: 'https://source-worker.example.test',
          allowOrigins: ['https://allowed.example.test'],
          faucet: { amountEth: '0.0002' },
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      now: () => Date.parse('2099-03-20T12:00:00.000Z'),
      normalizeSecretValue: (value) => String(value || '').trim(),
    }),
  });

  assert.equal(result.status, 200);
  assert.equal(result.headers['Access-Control-Allow-Origin'], 'https://allowed.example.test');
  assert.equal(result.body.ok, true);
  assert.equal(typeof result.body.deployGrantToken, 'string');
  assert.equal(typeof result.body.faucetGrantToken, 'string');
  assert.equal(result.body.bootstrapWorkerUrl, 'https://source-worker.example.test');
  assert.equal(kvCalls.length, 2);
  assert.deepEqual(kvCalls[0][2], { expirationTtl: 86400 });
  assert.deepEqual(kvCalls[1][2], { expirationTtl: 86400 });
  assert.deepEqual(kvCalls[0][1], {
    type: 'deploy-worker',
    sourceSessionSlug: 'session-a',
    sourceConfig: {
      corsWorkerUrl: 'https://source-worker.example.test',
      allowOrigins: ['https://allowed.example.test'],
      faucet: { amountEth: '0.0002' },
    },
    cloudflareApiToken: 'cf-sponsored-token',
    issuedAt: '2099-03-20T12:00:00.000Z',
    expiresAt: '2099-03-21T12:00:00.000Z',
  });
  assert.deepEqual(kvCalls[1][1], {
    type: 'faucet-tx',
    sourceSessionSlug: 'session-a',
    sourceConfig: {
      corsWorkerUrl: 'https://source-worker.example.test',
      allowOrigins: ['https://allowed.example.test'],
      faucet: { amountEth: '0.0002' },
    },
    faucetPrivateKey: '0xfaucet',
    issuedAt: '2099-03-20T12:00:00.000Z',
    expiresAt: '2099-03-21T12:00:00.000Z',
  });
});

test('dispatchAdminRequest returns a CORS-safe error when sponsored grant persistence throws', async () => {
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        grantRequest: {
          bootstrapWorkerUrl: 'https://source-worker.example.test',
          deploy: {
            cloudflareApiToken: 'cf-sponsored-token',
          },
        },
      }),
    },
    env: {
      ...SPONSOR_RELEASE_ENV,
      DEPLOY_HELPER_ENABLED: '1',
      GROUP_KV: {
        put: async () => {
          throw new Error('KV write exploded');
        },
      },
    },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'issue-sponsored-grants',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          corsWorkerUrl: 'https://source-worker.example.test',
          allowOrigins: ['https://allowed.example.test'],
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
    }),
  });

  assert.deepEqual(result, {
    body: { error: 'KV write exploded' },
    status: 500,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest allows sponsored deploy grants without a standalone helper when embedded deploy-helper is enabled at deploy time', async () => {
  const kvCalls = [];
  const env = {
    ...SPONSOR_RELEASE_ENV,
    DEPLOY_HELPER_ENABLED: '1',
    GROUP_KV: {
      put: async (key, value, opts) => {
        kvCalls.push([key, JSON.parse(value), opts]);
      },
    },
  };

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        grantRequest: {
          bootstrapWorkerUrl: 'https://source-worker.example.test',
          deploy: {
            cloudflareApiToken: 'cf-sponsored-token',
          },
        },
      }),
    },
    env,
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'issue-sponsored-grants',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          corsWorkerUrl: 'https://source-worker.example.test',
          allowOrigins: ['https://allowed.example.test'],
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      now: () => Date.parse('2099-03-20T12:00:00.000Z'),
    }),
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(typeof result.body.deployGrantToken, 'string');
  assert.equal(kvCalls.length, 1);
  assert.equal(kvCalls[0][1].cloudflareApiToken, 'cf-sponsored-token');
});

test('dispatchAdminRequest rejects sponsored deploy grants when embedded deploy-helper was disabled at deploy time', async () => {
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        grantRequest: {
          bootstrapWorkerUrl: 'https://source-worker.example.test',
          deploy: {
            cloudflareApiToken: 'cf-sponsored-token',
          },
        },
      }),
    },
    env: {
      DEPLOY_HELPER_ENABLED: '0',
      GROUP_KV: {},
    },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'issue-sponsored-grants',
    deps: createAdminDeps(),
  });

  assert.deepEqual(result, {
    body: { error: 'Deploy grants require embedded deploy-helper to be enabled on the sponsoring worker.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest ignores unexpected helper/account fields and still stores only the new deploy grant shape', async () => {
  const kvCalls = [];

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        grantRequest: {
          deployHelperUrl: 'https://ignored-helper.example.test',
          bootstrapWorkerUrl: 'https://source-worker.example.test',
          deploy: {
            cloudflareApiToken: 'cf-sponsored-token',
            cloudflareAccountId: 'ignored-account-id',
          },
        },
      }),
    },
    env: {
      ...SPONSOR_RELEASE_ENV,
      DEPLOY_HELPER_ENABLED: '1',
      GROUP_KV: {
        put: async (key, value, opts) => {
          kvCalls.push([key, JSON.parse(value), opts]);
        },
      },
    },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'issue-sponsored-grants',
    deps: createAdminDeps(),
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.equal(typeof result.body.deployGrantToken, 'string');
  assert.equal(kvCalls.length, 1);
  assert.equal(kvCalls[0][1].cloudflareApiToken, 'cf-sponsored-token');
  assert.equal(Object.prototype.hasOwnProperty.call(kvCalls[0][1], 'deployHelperUrl'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(kvCalls[0][1], 'cloudflareAccountId'), false);
});

test('dispatchAdminRequest refuses deploy grants until the Worker records its release', async () => {
  for (const releaseEnv of [
    {},
    { WORKER_BUNDLE_URL: SPONSOR_RELEASE_ENV.WORKER_BUNDLE_URL },
    { WORKER_BUNDLE_URL: '  ', WORKER_BUNDLE_MANIFEST_URL: SPONSOR_RELEASE_ENV.WORKER_BUNDLE_MANIFEST_URL },
  ]) {
    const kvCalls = [];
    const result = await dispatchAdminRequest({
      request: {
        json: async () => createSignedBody({
          grantRequest: {
            bootstrapWorkerUrl: 'https://source-worker.example.test',
            deploy: { cloudflareApiToken: 'cf-sponsored-token' },
            faucet: { faucetPrivateKey: '0xfaucet' },
          },
        }),
      },
      env: {
        ...releaseEnv,
        DEPLOY_HELPER_ENABLED: '1',
        GROUP_KV: {
          put: async (key, value, opts) => {
            kvCalls.push([key, JSON.parse(value), opts]);
          },
        },
      },
      baseHeaders: { 'Access-Control-Allow-Origin': '*' },
      slug: '',
      action: 'issue-sponsored-grants',
      deps: createAdminDeps(),
    });

    assert.deepEqual(result, {
      body: {
        error: 'Deploy grants need WORKER_BUNDLE_URL and WORKER_BUNDLE_MANIFEST_URL on this Worker, because a grant deploys the release recorded there. Set both, then issue the grant again.',
        reason: 'sponsored_release_missing',
      },
      status: 409,
      headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
    });
    // Nothing is issued, not even the faucet grant in the same request.
    assert.equal(kvCalls.length, 0);
  }
});

test('dispatchAdminRequest issues faucet-only grants without a recorded release', async () => {
  const kvCalls = [];
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        grantRequest: {
          bootstrapWorkerUrl: 'https://source-worker.example.test',
          faucet: { faucetPrivateKey: '0xfaucet' },
        },
      }),
    },
    env: {
      DEPLOY_HELPER_ENABLED: '1',
      GROUP_KV: {
        put: async (key, value, opts) => {
          kvCalls.push([key, JSON.parse(value), opts]);
        },
      },
    },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'issue-sponsored-grants',
    deps: createAdminDeps(),
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.deployGrantToken, '');
  assert.equal(typeof result.body.faucetGrantToken, 'string');
  assert.equal(kvCalls.length, 1);
  assert.equal(kvCalls[0][1].type, 'faucet-tx');
});

test('dispatchAdminRequest merges limits and persists the result for set-limits', async () => {
  const calls = [];

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        limits: {
          perWalletPerDay: 5,
          perIpPerHour: 8,
          perAnonymousIpPerDay: 4,
        },
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'set-limits',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: { adminAddress: '0xabc', limits: { perWalletPerDay: 3 } },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      mergeWorkerLimitRecords: ({ existingConfig, incomingLimits, slug }) => {
        calls.push(['mergeWorkerLimitRecords', existingConfig, incomingLimits, slug]);
        return { merged: true, slug, incomingLimits };
      },
      putSessionConfig: async (env, targetSlug, config) => {
        calls.push(['putSessionConfig', env, targetSlug, config]);
      },
    }),
  });

  assert.deepEqual(calls, [
    ['mergeWorkerLimitRecords', { adminAddress: '0xabc', limits: { perWalletPerDay: 3 } }, {
      perWalletPerDay: 5,
      perIpPerHour: 8,
      perAnonymousIpPerDay: 4,
    }, 'session-a'],
    ['putSessionConfig', { GROUP_KV: {} }, 'session-a', {
      merged: true,
      slug: 'session-a',
      incomingLimits: { perWalletPerDay: 5, perIpPerHour: 8, perAnonymousIpPerDay: 4 },
    }],
  ]);
  assert.deepEqual(result, {
    body: { ok: true },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest hides a question id for the signed session admin', async () => {
  const calls = [];
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody({ resource: 'questions', id: '0xq1', hidden: true }) },
    env: { CE_STORAGE_INDEX_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: 'session-a',
    action: 'storage/set-hidden',
    deps: createAdminDeps({
      now: () => 123,
      executeCoordinatedStorageVisibilityMutation: async (value) => {
        calls.push(value);
        return { ok: true, status: 200, body: { ok: true, resource: 'questions', id: '0xq1', hidden: true, hiddenIds: ['0xq1'] } };
      },
    }),
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].slug, 'session-a');
  assert.deepEqual(calls[0].expectedAuthority, { actor: '0xabc', revision: 1, authzEpoch: 0 });
  assert.deepEqual(calls[0].config, { adminAddress: '0xabc' });
  assert.equal(calls[0].body.id, '0xq1');
  assert.equal(calls[0].deps.now(), 123);
  assert.deepEqual(result, {
    body: { ok: true, resource: 'questions', id: '0xq1', hidden: true, hiddenIds: ['0xq1'] },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest refuses storage hides without admin authority', async () => {
  let called = false;
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody({ resource: 'questions', id: '0xq1', hidden: true }) },
    env: {},
    baseHeaders: {},
    slug: 'session-a',
    action: 'storage/set-hidden',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: false,
        response: { body: { error: 'Admin authorization failed.' }, status: 403 },
      }),
      recordAbuseEvent: async () => {},
      executeCoordinatedStorageVisibilityMutation: async () => {
        called = true;
        return { ok: true, status: 200, body: {} };
      },
    }),
  });
  assert.equal(called, false);
  assert.deepEqual(result, { body: { error: 'Admin authorization failed.' }, status: 403 });
});

test('dispatchAdminRequest exports encrypted storage envelopes through the admin gate', async () => {
  const calls = [];
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({ resource: 'responses', cursor: 'resume-token' }),
    },
    env: { CE_STORAGE_INDEX_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: 'session-a',
    action: 'export-storage-envelopes',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: { storageProfile: { backend: 'cloudflare' } },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      exportCloudflareEncryptedPayloadEnvelopes: async (value) => {
        calls.push(value);
        return {
          ok: true,
          manifest: {
            exportScope: 'encrypted_envelopes_only',
            encryptedPayloadCount: 1,
          },
          payloads: [{ storageRef: { id: 'payload-1' } }],
        };
      },
    }),
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].slug, 'session-a');
  assert.equal(calls[0].resource, 'responses');
  assert.equal(calls[0].cursor, 'resume-token');
  assert.equal(calls[0].includeSessionEnvelope, true);
  assert.deepEqual(result, {
    body: {
      ok: true,
      manifest: {
        exportScope: 'encrypted_envelopes_only',
        encryptedPayloadCount: 1,
      },
      payloads: [{ storageRef: { id: 'payload-1' } }],
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest does not export envelopes when admin authority fails', async () => {
  let exportCalled = false;
  const response = { body: { error: 'Admin authorization failed.' }, status: 403, headers: {} };
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({ resource: 'responses' }),
    },
    env: { CE_STORAGE_INDEX_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: 'session-a',
    action: 'export-storage-envelopes',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: false, response }),
      exportCloudflareEncryptedPayloadEnvelopes: async () => {
        exportCalled = true;
        return { ok: true };
      },
    }),
  });

  assert.equal(result, response);
  assert.equal(exportCalled, false);
});

test('dispatchAdminRequest leaves removed key-changing actions unknown and non-mutating', async () => {
  let putCalled = false;
  const actions = [
    'not-a-route',
    'rotate-envelope-keys',
    'rewrap-envelope-deployment-key',
  ];
  const results = [];
  for (const action of actions) {
    results.push(await dispatchAdminRequest({
      request: {
        json: async () => createSignedBody(),
      },
      env: { GROUP_KV: {} },
      baseHeaders: { 'Access-Control-Allow-Origin': '*' },
      slug: '',
      action,
      deps: createAdminDeps({
        resolveAdminRequestAuthority: async () => ({
          ok: true,
          existingConfig: { adminAddress: '0xabc' },
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug: 'session-a',
        }),
        putSessionConfig: async () => {
          putCalled = true;
        },
        putSessionSecrets: async () => {
          putCalled = true;
        },
      }),
    }));
  }

  assert.equal(putCalled, false);
  assert.deepEqual(results, actions.map(() => ({
    body: { error: 'Unknown admin action.' },
    status: 400,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  })));
});


test('dispatchAdminRequest provisions Lit Chipotle actions through the worker adapter', async () => {
  let persistedConfig = null;
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        actionCode: 'async function main() { return { ok: true }; }',
        actionName: 'ce-sbt-gated-crypto-v3',
      }),
    },
    env: { GROUP_KV: {}, LIT_ACCOUNT_API_KEY: 'account-key' },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'lit-chipotle-provision',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          adminAddress: '0xabc',
          litCredentials: {
            litApiBase: 'https://api2.chipotle.litprotocol.com',
            litGroupId: 'ce-session-content-prod',
            litPkpId: '0xpkp123',
          },
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets: async () => ({
        litAccountApiKey: 'session-account-key',
      }),
      resolveLitChipotleProvisioningRuntime: ({ config, body, env }) => {
        assert.equal(config.litCredentials.litGroupId, 'ce-session-content-prod');
        assert.equal(body.actionName, 'ce-sbt-gated-crypto-v3');
        assert.equal(env.LIT_ACCOUNT_API_KEY, 'account-key');
        return {
          litApiBase: 'https://api2.chipotle.litprotocol.com',
          litManagementApiKey: 'session-account-key',
          apiKeySource: 'session-secret',
          litGroupId: 'ce-session-content-prod',
          litPkpId: '0xpkp123',
        };
      },
      provisionLitChipotleAction: async ({ runtime, request }) => {
        assert.equal(runtime.litManagementApiKey, 'session-account-key');
        assert.equal(request.actionCode, 'async function main() { return { ok: true }; }');
        return {
          ok: true,
          apiBase: 'https://api2.chipotle.litprotocol.com',
          litActionCid: 'QmAction123',
          litGroupId: '7',
          litPkpId: '0xpkp123',
        };
      },
      putSessionConfig: async (_env, _slug, value) => {
        persistedConfig = value;
      },
    }),
  });

  assert.deepEqual(persistedConfig?.incomingConfig?.litCredentials, {
    litApiBase: 'https://api2.chipotle.litprotocol.com',
    litGroupId: '7',
    litPkpId: '0xpkp123',
    litActionCid: 'QmAction123',
  });
  assert.deepEqual(result, {
    body: {
      ok: true,
      apiBase: 'https://api2.chipotle.litprotocol.com',
      litActionCid: 'QmAction123',
      litGroupId: '7',
      litPkpId: '0xpkp123',
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest bootstraps a per-session Lit account and writes both config and secrets', async () => {
  const calls = [];

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        litApiBase: 'https://api2.chipotle.litprotocol.com',
        sessionName: 'Session A',
        actionCode: 'async function main() { return { ok: true }; }',
        actionName: 'ce-sbt-gated-crypto-v3',
      }),
    },
    env: { GROUP_KV: {} },
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'lit-chipotle-bootstrap-session',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: {
          adminAddress: '0xabc',
          litCredentials: {
            litApiBase: 'https://api2.chipotle.litprotocol.com',
          },
        },
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets: async () => ({ openaiKey: 'sk-existing' }),
      bootstrapLitChipotleSession: async ({ config, secrets, request, sessionSlug }) => {
        assert.equal(config.litCredentials.litApiBase, 'https://api2.chipotle.litprotocol.com');
        assert.equal(secrets.openaiKey, 'sk-existing');
        assert.equal(request.actionName, 'ce-sbt-gated-crypto-v3');
        assert.equal(sessionSlug, 'session-a');
        return {
          ok: true,
          bootstrapMode: 'session-account',
          apiBase: 'https://api2.chipotle.litprotocol.com',
          litActionCid: 'QmAction123',
          litGroupId: '7',
          litPkpId: '0xpkp123',
          accountWalletAddress: '0xmasterwallet',
          billingBalance: {
            balance_cents: 0,
            balance_display: '$0.00',
          },
          litCredentials: {
            litApiBase: 'https://api2.chipotle.litprotocol.com',
            litActionCid: 'QmAction123',
            litGroupId: '7',
            litPkpId: '0xpkp123',
          },
          secretOutputs: {
            litAccountApiKey: 'account-key',
            litUsageApiKey: 'usage-key',
          },
          steps: {
            createdAccount: true,
            createdGroup: true,
            createdWallet: true,
            derivedCid: true,
            registeredAction: true,
            addedActionToGroup: true,
            addedPkpToGroup: true,
            createdUsageKey: true,
          },
        };
      },
      normalizeSecretValue: (value) => {
        calls.push(['normalizeSecretValue', value]);
        return value;
      },
      putSessionSecrets: async (envArg, targetSlugArg, nextSecrets) => {
        calls.push(['putSessionSecrets', envArg, targetSlugArg, nextSecrets]);
      },
      mergeWorkerConfigRecords: ({ existingConfig, incomingConfig, slug }) => {
        calls.push(['mergeWorkerConfigRecords', existingConfig, incomingConfig, slug]);
        return { merged: true, incomingConfig, slug };
      },
      putSessionConfig: async (envArg, targetSlugArg, nextConfig) => {
        calls.push(['putSessionConfig', envArg, targetSlugArg, nextConfig]);
      },
    }),
  });

  assert.deepEqual(calls, [
    ['putSessionSecrets', { GROUP_KV: {} }, 'session-a', {
      openaiKey: 'sk-existing',
      litAccountApiKey: 'account-key',
      litUsageApiKey: 'usage-key',
    }],
    ['mergeWorkerConfigRecords', {
      adminAddress: '0xabc',
      litCredentials: {
        litApiBase: 'https://api2.chipotle.litprotocol.com',
      },
    }, {
      litCredentials: {
        litApiBase: 'https://api2.chipotle.litprotocol.com',
        litActionCid: 'QmAction123',
        litGroupId: '7',
        litPkpId: '0xpkp123',
      },
    }, 'session-a'],
    ['putSessionConfig', { GROUP_KV: {} }, 'session-a', {
      merged: true,
      incomingConfig: {
        litCredentials: {
          litApiBase: 'https://api2.chipotle.litprotocol.com',
          litActionCid: 'QmAction123',
          litGroupId: '7',
          litPkpId: '0xpkp123',
        },
      },
      slug: 'session-a',
    }],
  ]);
  assert.deepEqual(result, {
    body: {
      ok: true,
      bootstrapMode: 'session-account',
      apiBase: 'https://api2.chipotle.litprotocol.com',
      litActionCid: 'QmAction123',
      litGroupId: '7',
      litPkpId: '0xpkp123',
      accountWalletAddress: '0xmasterwallet',
      billingBalance: {
        balance_cents: 0,
        balance_display: '$0.00',
      },
      steps: {
        createdAccount: true,
        createdGroup: true,
        createdWallet: true,
        derivedCid: true,
        registeredAction: true,
        addedActionToGroup: true,
        addedPkpToGroup: true,
        createdUsageKey: true,
      },
    },
    status: 200,
    headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
  });
});

test('dispatchAdminRequest persists a signed Lit descriptor through the real config store', async () => {
  const env = { GROUP_KV: createMemoryKv() };
  const litCredentials = {
    litApiBase: 'https://api2.chipotle.litprotocol.com',
    litGroupId: 'group_123',
    litPkpId: 'pkp_123',
    litActionCid: 'bafy123',
  };

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        adminAddress: '0xabc',
        config: {
          slug: 'session-a',
          sessionName: 'Worker Lit Session',
          litCredentials,
        },
      }),
    },
    env,
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: null,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      isAddress: (value) => value === '0xabc',
      mergeWorkerConfigRecords,
      putSessionConfig,
    }),
  });

  assert.equal(result.status, 200);
  assert.deepEqual(await getSessionConfig(env, 'session-a'), {
    slug: 'session-a',
    authzEpoch: 1,
    adminAddress: '0xabc',
    sessionName: 'Worker Lit Session',
    litCredentials,
    limits: {},
    scopes: {},
  });
});

test('dispatchAdminRequest rejects deeply nested secrets through the real config store', async () => {
  const unsafeConfigs = [
    { nested: { faucet: 'secret' } },
    { arbitrary: [{ deeper: { faucet: { amountEth: '0.001' } } }] },
    { nested: { password: 'secret' } },
    { arbitrary: [{ deeper: { token: 'secret' } }] },
    { arbitrary: [{ deeper: { arweaveJwk: { kty: 'RSA' } } }] },
  ];

  for (const config of unsafeConfigs) {
    const env = { GROUP_KV: createMemoryKv() };
    const result = await dispatchAdminRequest({
      request: {
        json: async () => createSignedBody({
          adminAddress: '0xabc',
          config: {
            slug: 'session-a',
            sessionName: 'Worker Session',
            ...config,
          },
        }),
      },
      env,
      baseHeaders: { 'Access-Control-Allow-Origin': '*' },
      slug: '',
      action: 'set-config',
      deps: createAdminDeps({
        resolveAdminRequestAuthority: async () => ({
          ok: true,
          existingConfig: null,
          headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
          targetSlug: 'session-a',
        }),
        isAddress: (value) => value === '0xabc',
        mergeWorkerConfigRecords,
        putSessionConfig,
      }),
    });

    assert.equal(result.status, 400, JSON.stringify(config));
    assert.equal(
      result.body.error,
      'Secret-like values are not allowed in public session config fields.',
      JSON.stringify(config),
    );
    assert.equal(await getSessionConfig(env, 'session-a'), null, JSON.stringify(config));
  }
});

test('dispatchAdminRequest persists boolean scope permissions through the real config store', async () => {
  const env = { GROUP_KV: createMemoryKv() };
  const scopes = {
    ai: true,
    faucet: false,
    token: false,
    password: false,
    arweaveJwk: false,
  };
  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        adminAddress: '0xabc',
        config: {
          slug: 'session-a',
          sessionName: 'Worker Session',
          scopes,
        },
      }),
    },
    env,
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: null,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      isAddress: (value) => value === '0xabc',
      mergeWorkerConfigRecords,
      putSessionConfig,
    }),
  });

  assert.equal(result.status, 200);
  assert.deepEqual(await getSessionConfig(env, 'session-a'), {
    slug: 'session-a',
    authzEpoch: 1,
    adminAddress: '0xabc',
    sessionName: 'Worker Session',
    scopes,
    limits: {},
  });
});

test('dispatchAdminRequest provisions Lit descriptors through the real worker config store', async () => {
  const env = {
    GROUP_KV: createMemoryKv(),
    LIT_ACCOUNT_API_KEY: 'account-key',
    CE_STORAGE_ENVELOPE_KEK: 'session-secrets-test-kek',
  };
  const existingConfig = {
    slug: 'session-a',
    adminAddress: '0xabc',
    litCredentials: {
      litApiBase: 'https://api2.chipotle.litprotocol.com',
      litGroupId: 'group_123',
      litPkpId: 'pkp_123',
    },
  };
  await putSessionConfig(env, 'session-a', existingConfig);
  await putSessionSecrets(env, 'session-a', { litAccountApiKey: 'account-key' });

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        actionCode: 'async function main() { return { ok: true }; }',
        actionName: 'ce-sbt-gated-crypto-v3',
      }),
    },
    env,
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'lit-chipotle-provision',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets,
      mergeWorkerConfigRecords,
      putSessionConfig,
      resolveLitChipotleProvisioningRuntime: () => ({
        litApiBase: 'https://api2.chipotle.litprotocol.com',
        litManagementApiKey: 'account-key',
        litGroupId: 'group_123',
        litPkpId: 'pkp_123',
      }),
      provisionLitChipotleAction: async () => ({
        ok: true,
        apiBase: 'https://api2.chipotle.litprotocol.com',
        litActionCid: 'bafy123',
        litGroupId: 'group_123',
        litPkpId: 'pkp_123',
      }),
    }),
  });

  assert.equal(result.status, 200);
  assert.deepEqual((await getSessionConfig(env, 'session-a'))?.litCredentials, {
    litApiBase: 'https://api2.chipotle.litprotocol.com',
    litGroupId: 'group_123',
    litPkpId: 'pkp_123',
    litActionCid: 'bafy123',
  });
});

test('dispatchAdminRequest bootstraps Lit config and secrets through the real worker stores', async () => {
  const env = {
    GROUP_KV: createMemoryKv(),
    CE_STORAGE_ENVELOPE_KEK: 'session-secrets-test-kek',
  };
  const existingConfig = {
    slug: 'session-a',
    adminAddress: '0xabc',
    litCredentials: {
      litApiBase: 'https://api2.chipotle.litprotocol.com',
    },
  };
  await putSessionConfig(env, 'session-a', existingConfig);
  await putSessionSecrets(env, 'session-a', { openaiKey: 'sk-existing' });

  const result = await dispatchAdminRequest({
    request: {
      json: async () => createSignedBody({
        litApiBase: 'https://api2.chipotle.litprotocol.com',
        sessionName: 'Session A',
      }),
    },
    env,
    baseHeaders: { 'Access-Control-Allow-Origin': '*' },
    slug: '',
    action: 'lit-chipotle-bootstrap-session',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig,
        headers: { 'Access-Control-Allow-Origin': 'https://allowed.example.test' },
        targetSlug: 'session-a',
      }),
      getSessionSecrets,
      putSessionSecrets,
      mergeWorkerConfigRecords,
      putSessionConfig,
      bootstrapLitChipotleSession: async () => ({
        ok: true,
        bootstrapMode: 'session-account',
        apiBase: 'https://api2.chipotle.litprotocol.com',
        litActionCid: 'bafy123',
        litGroupId: 'group_123',
        litPkpId: 'pkp_123',
        litCredentials: {
          litApiBase: 'https://api2.chipotle.litprotocol.com',
          litActionCid: 'bafy123',
          litGroupId: 'group_123',
          litPkpId: 'pkp_123',
        },
        secretOutputs: {
          litAccountApiKey: 'account-key',
          litUsageApiKey: 'usage-key',
        },
      }),
    }),
  });

  assert.equal(result.status, 200);
  assert.deepEqual((await getSessionConfig(env, 'session-a'))?.litCredentials, {
    litApiBase: 'https://api2.chipotle.litprotocol.com',
    litActionCid: 'bafy123',
    litGroupId: 'group_123',
    litPkpId: 'pkp_123',
  });
  assert.deepEqual(await getSessionSecrets(env, 'session-a'), {
    openaiKey: 'sk-existing',
    litAccountApiKey: 'account-key',
    litUsageApiKey: 'usage-key',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, 'litCredentials'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.body, 'secretOutputs'), false);
});

test('opening refresh requires admin authority and respects the session switch', async () => {
  const request = { json: async () => createSignedBody() };
  let generationCalls = 0;
  const args = {
    request,
    env: { GROUP_KV: createMemoryKv() },
    baseHeaders: {},
    slug: 'session-a',
    action: 'refresh-interview-opening',
  };
  const deps = createAdminDeps({
    loadPublicInterviewQuestions: async () => ({ questions: [{ id: 'q1', prompt: 'An AI question' }], incomplete: false }),
    proxyOpenAI: async () => {
      generationCalls++;
      return Response.json({ completion: 'What is your AI expertise?' });
    },
  });
  const unauthorized = await dispatchAdminRequest({
    ...args,
    deps: { ...deps, resolveAdminRequestAuthority: async () => ({ ok: false, response: { status: 403 } }) },
  });
  assert.equal(unauthorized.status, 403);
  assert.equal(generationCalls, 0);
  const disabled = await dispatchAdminRequest({
    ...args,
    deps: {
      ...deps,
      resolveAdminRequestAuthority: async () => ({
        ok: true,
        existingConfig: { interviewMode: { allowManualRefresh: false } },
        targetSlug: 'session-a',
        headers: {},
      }),
    },
  });
  assert.equal(disabled.status, 400);
  assert.equal(generationCalls, 0);
  const refreshed = await dispatchAdminRequest({ ...args, deps });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.openingPrompt, 'What is your AI expertise?');
  assert.equal(generationCalls, 1);
});

test('Lit bootstrap reserves the coordinator signer before upstream calls and keeps failures private', async () => {
  const env = { GROUP_KV: createMemoryKv(), CE_STORAGE_ENVELOPE_KEK: 'session-secrets-test-kek' };
  const existingConfig = { slug: 'session-a', adminAddress: '0xabc', litCredentials: {} };
  await putSessionConfig(env, 'session-a', existingConfig);
  await putSessionSecrets(env, 'session-a', { litAccountApiKey: 'account-key' });
  let winner;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let reserved = false;
    const result = await dispatchAdminRequest({
      request: { json: async () => createSignedBody() }, env, baseHeaders: {}, slug: '', action: 'lit-chipotle-bootstrap-session',
      deps: createAdminDeps({
        resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig, headers: {}, targetSlug: 'session-a' }),
        getSessionSecrets, putSessionSecrets, putSessionConfig, mergeWorkerConfigRecords,
        ensureSessionLitAuthorizationSigner: async ({ proposedPrivateKey, slug }) => {
          assert.equal(slug, 'session-a');
          winner ||= proposedPrivateKey;
          reserved = true;
          return winner;
        },
        fetchImpl: async () => {
          assert.equal(reserved, true);
          assert.equal((await getSessionSecrets(env, 'session-a')).litAuthorizationPrivateKey, undefined);
          throw new Error('Simulated provider outage');
        },
      }),
    });
    assert.equal(result.status, 502);
    assert.equal(JSON.stringify(result).includes(winner), false);
    assert.deepEqual((await getSessionConfig(env, 'session-a')).litCredentials, {});
  }
});

test('manual Lit provisioning strips generated secret outputs and persists only public authorization metadata in config', async () => {
  const env = { LIT_ACCOUNT_API_KEY: 'fixture-management-key', GROUP_KV: createMemoryKv(), CE_STORAGE_ENVELOPE_KEK: 'session-secrets-test-kek' };
  const existingConfig = { slug: 'session-a', adminAddress: '0xabc', litCredentials: {} };
  await putSessionConfig(env, 'session-a', existingConfig);
  const privateKey = `0x${'12'.repeat(32)}`;
  const credentials = { litApiBase: 'https://api2.chipotle.litprotocol.com', litGroupId: '8', litPkpId: 'fresh-pkp', litActionCid: 'fresh-action',
    litAuthorizationVersion: 'worker-signed-v1', litAuthorizationSigner: '0x00000000000000000000000000000000000000aa' };
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody() }, env, baseHeaders: {}, slug: '', action: 'lit-chipotle-provision',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig, headers: {}, targetSlug: 'session-a' }),
      getSessionSecrets, putSessionSecrets, putSessionConfig, mergeWorkerConfigRecords,
      provisionLitChipotleAction: async ({ persistAuthorizationSecret, sessionSlug }) => {
        assert.equal(sessionSlug, 'session-a');
        await persistAuthorizationSecret(privateKey);
        return { ok: true, litCredentials: credentials, secretOutputs: { litAuthorizationPrivateKey: privateKey, litUsageApiKey: 'fresh-key' } };
      },
    }),
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true });
  assert.deepEqual((await getSessionConfig(env, 'session-a')).litCredentials, credentials);
  assert.equal((await getSessionSecrets(env, 'session-a')).litAuthorizationPrivateKey, privateKey);
  assert.equal((await getSessionSecrets(env, 'session-a')).litUsageApiKey, 'fresh-key');
});

test('the admin Lit route resumes only its reserved checkpoint and releases failures without exposing keys', async () => {
  const checkpoint = { litAccountApiKey: 'private-recovery-key', litGroupId: '7' };
  let released = 0;
  let saved = 0;
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody() }, env: { GROUP_KV: {} }, baseHeaders: {}, slug: '', action: 'lit-chipotle-bootstrap-session',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig: { adminAddress: '0xabc' }, headers: {}, targetSlug: 'session-a' }),
      getSessionSecrets: async () => ({}),
      beginSessionLitProvisioning: async () => ({ attemptId: 'reserved', checkpoint }),
      checkpointSessionLitProvisioning: async args => { assert.equal(args.attemptId, 'reserved'); saved++; },
      bootstrapLitChipotleSession: async options => {
        assert.deepEqual(options.provisioning, checkpoint);
        await options.checkpointProvisioning({ ...checkpoint, litPkpId: 'wallet' });
        throw new Error('upstream echoed private-recovery-key');
      },
      releaseSessionLitProvisioning: async args => { assert.equal(args.attemptId, 'reserved'); released++; },
    }),
  });
  assert.equal(result.status, 502);
  assert.equal(saved, 1);
  assert.equal(released, 1);
  assert.ok(!JSON.stringify(result).includes('private-recovery-key'));
});

test('Lit setup reports credential conflicts with safe actionable text', async () => {
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody() }, env: { GROUP_KV: {} }, baseHeaders: {}, slug: '', action: 'lit-chipotle-bootstrap-session',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig: { adminAddress: '0xabc' }, headers: {}, targetSlug: 'session-a' }),
      bootstrapLitChipotleSession: async () => { throw Object.assign(new Error('secret must not escape'), { status: 409, code: 'lit_provisioning_credentials_conflict' }); },
    }),
  });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /conflict with saved setup/);
  assert.ok(!result.body.error.includes('secret must not escape'));
});


test('the Lit admin route checks supplied keys before beginning an attempt', async () => {
  let began = 0;
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody({ litAccountApiKey: 'wrong-private-key' }) }, env: { GROUP_KV: {} },
    baseHeaders: {}, slug: '', action: 'lit-chipotle-bootstrap-session',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig: { adminAddress: '0xabc' }, headers: {}, targetSlug: 'session-a' }),
      getSessionSecrets: async () => ({}),
      preflightSessionLitProvisioning: async args => {
        assert.ok(args.accountApiKeys.includes('wrong-private-key'));
        throw Object.assign(new Error('do not expose wrong-private-key'), { status: 409, code: 'lit_provisioning_credentials_conflict' });
      },
      beginSessionLitProvisioning: async () => { began++; return { attemptId: 'fixture' }; },
      bootstrapLitChipotleSession: async () => ({ ok: true }),
    }),
  });
  assert.equal(result.status, 409);
  assert.equal(began, 0);
  assert.ok(!JSON.stringify(result).includes('wrong-private-key'));
});

test('provisioning without a management key does not begin an attempt', async () => {
  let began = 0;
  const result = await dispatchAdminRequest({
    request: { json: async () => createSignedBody() }, env: { GROUP_KV: {} }, baseHeaders: {}, slug: '', action: 'lit-chipotle-provision',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig: { adminAddress: '0xabc' }, headers: {}, targetSlug: 'session-a' }),
      getSessionSecrets: async () => ({}),
      beginSessionLitProvisioning: async () => { began++; return { attemptId: 'fixture' }; },
    }),
  });
  assert.equal(began, 0);
  assert.match(result.body.error, /account API key not configured/);
});

test('a saved change to the session context or link reading starts the background read; other saves and refused ones do not', async () => {
  const existingConfig = {
    slug: 'session-a',
    sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    corsWorkerUrl: 'https://session-a.workers.dev',
    sessionModeProfile: createWorkerSessionModeProfile(),
    storageProfile: createWorkerStorageProfile(),
    sessionName: 'Canonical Session',
  };
  const save = async (config, readSessionLinks) => dispatchAdminRequest({
    request: { json: async () => createSignedBody({ config }) },
    env: { GROUP_KV: {} },
    baseHeaders: {},
    slug: 'session-a',
    action: 'set-config',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig, headers: {}, targetSlug: 'session-a' }),
      mergeWorkerConfigRecords,
      putSessionConfig: async () => {},
      readSessionLinks,
    }),
  });
  const started = [];
  // A read that never finishes: the save answers anyway.
  const reader = (value) => { started.push(Object.keys(value).sort()); return new Promise(() => {}); };
  const links = { title: 'Background', paragraphs: [], links: [{ label: 'Essay', url: 'https://essays.example/commons' }] };
  assert.equal((await save({ sessionContext: links }, reader)).status, 200);
  assert.equal((await save({ sessionLinkReading: { links: 2 } }, reader)).status, 200);
  assert.deepEqual(started, [['afterSave', 'env', 'slug'], ['afterSave', 'env', 'slug']]);
  assert.equal((await save({ sessionName: 'Renamed' }, reader)).status, 200);
  assert.equal((await save({ sessionLinkReading: { links: 99 } }, reader)).status, 400);
  assert.equal(started.length, 2);
});

test('a refused group action is a failed admin sign-in only when its signer runs neither the session nor the group', async () => {
  for (const [sessionAdmin, reason, counted] of [
    [false, 'worker_group_admin_required', ['auth_failures']],
    [false, 'worker_group_removal_denied', []],
    [true, 'worker_group_removal_denied', []],
  ]) {
    const events = [];
    const result = await dispatchAdminRequest({
      request: { json: async () => createSignedBody({ groupId: 'reviewers' }) },
      env: { GROUP_KV: {} },
      baseHeaders: {},
      slug: 'session-a',
      action: 'groups/remove-member',
      deps: createAdminDeps({
        validateAdmin: async () => sessionAdmin,
        recordAbuseEvent: async (event) => {
          events.push(event.type);
          return { ok: true };
        },
        dispatchAdminWorkerGroupRequest: async ({ asGroupAdmin }) => {
          assert.equal(asGroupAdmin, !sessionAdmin);
          return { body: { error: 'Worker group request failed.', reason }, status: 403 };
        },
      }),
    });
    assert.equal(result.status, 403);
    assert.deepEqual(events, counted, `${sessionAdmin ? 'session admin' : 'signer'}: ${reason}`);
  }
});

test('update-worker passes the signed token to the updater and never caches the reply', async () => {
  const seen = [];
  const result = await dispatchAdminRequest({
    request: {
      url: 'https://ce-session-a.example-sub.workers.dev/admin/update-worker',
      json: async () => createSignedBody({ cloudflareApiToken: 'cf-token', targetBundleSha256: 'a'.repeat(64) }),
    },
    env: { CE_DEPLOYMENT_ID: 'deployment-1' },
    baseHeaders: {},
    slug: 'session-a',
    action: 'update-worker',
    deps: createAdminDeps({
      executeWorkerSelfUpdate: async (args) => {
        seen.push(args);
        return { ok: true, status: 200, body: { ok: true, updated: true } };
      },
    }),
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, updated: true });
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].apiToken, 'cf-token');
  assert.equal(seen[0].requestUrl, 'https://ce-session-a.example-sub.workers.dev/admin/update-worker');
  assert.equal(seen[0].env.CE_DEPLOYMENT_ID, 'deployment-1');
});

test('update-worker is refused before the updater runs when the signer is not an admin', async () => {
  let ran = false;
  const result = await dispatchAdminRequest({
    request: { url: 'https://ce-session-a.example-sub.workers.dev/admin/update-worker', json: async () => createSignedBody({ cloudflareApiToken: 'cf-token' }) },
    env: {},
    baseHeaders: {},
    slug: 'session-a',
    action: 'update-worker',
    deps: createAdminDeps({
      resolveAdminRequestAuthority: async () => ({ ok: false, response: { body: { error: 'Not an admin.' }, status: 403 } }),
      recordAbuseEvent: async () => ({ ok: true }),
      executeWorkerSelfUpdate: async () => {
        ran = true;
        return { ok: true, status: 200, body: {} };
      },
    }),
  });
  assert.equal(result.status, 403);
  assert.equal(ran, false);
});
