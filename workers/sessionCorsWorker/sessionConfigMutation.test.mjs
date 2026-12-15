import test from 'node:test';
import assert from 'node:assert/strict';

import { applySessionConfigMutation } from './sessionConfigMutation.js';
import { resolveRealtimeInterviewModel } from '../../shared/realtimeInterviewConfig.mjs';
import { normalizeWorkerConfigRecord } from './sessionConfigNormalization.js';
import { resolveSessionConfigSessionIdHex } from './sessionConfigMutation.js';
import { projectPublicWorkerSessionConfig } from '../shared/workerSessionConfig.mjs';
import { FEATURES } from './workerCapabilities.js';

const baseConfig = {
  slug: 'session-a',
  sessionName: 'Session A',
  scopes: { ai: true, groups: true },
};
const workerGroupsBootstrap = {
  version: 2,
  state: 'fresh_empty',
  bootstrapId: 'a'.repeat(64),
};
const cloneJson = (value) => JSON.parse(JSON.stringify(value));
const workerModeProfile = {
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
        match: 'all',
        conditions: [{ kind: 'worker_role', role: 'admin' }],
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
};
const registryModeProfile = {
  ...cloneJson(workerModeProfile),
  authority: { mode: 'evm_registry_canonical' },
  evm: { registryChainId: 11155420 },
  storage: { backend: 'arweave' },
  identity: { default: 'wallet', enabled: ['wallet', 'passkey'] },
  authorization: { mechanisms: ['sbt_onchain'] },
  encryption: { mode: 'none' },
};
const canonicalWorkerStorageProfile = {
  backend: 'cloudflare',
  payloadAccessControl: {
    gate: 'role_gate',
    encryption: 'worker_envelope',
    accessConditions: {
      match: 'all',
      conditions: [{ kind: 'worker_role', role: 'admin' }],
    },
  },
};
const profileBearingConfig = {
  ...baseConfig,
  sessionModeProfile: workerModeProfile,
  storageProfile: canonicalWorkerStorageProfile,
};

test('new session IDs follow the shared grammar while padded stored IDs remain readable', () => {
  const sessionId = `0x${'12'.repeat(16)}`;
  for (const invalid of [` ${sessionId}`, `${sessionId} `, `0x12-${'12'.repeat(15)}`]) {
    const result = applySessionConfigMutation({ existingConfig: {}, slug: 'session-a',
      mutation: { kind: 'set-config', incomingConfig: { ...baseConfig, sessionId: invalid } } });
    assert.equal(result.ok, false, invalid);
    assert.equal(result.status, 400);
  }
  const stored = normalizeWorkerConfigRecord({ ...baseConfig, sessionId: ` ${sessionId} ` });
  assert.equal(resolveSessionConfigSessionIdHex(stored), sessionId);
  const updated = applySessionConfigMutation({ existingConfig: stored, slug: 'session-a',
    mutation: { kind: 'set-config', incomingConfig: { sessionName: 'Updated' } } });
  assert.equal(updated.ok, true);
  assert.equal(resolveSessionConfigSessionIdHex(updated.config), sessionId);
});

test('set-config creates and increments the server-managed authorization epoch', () => {
  const initialized = applySessionConfigMutation({
    existingConfig: {},
    mutation: { kind: 'set-config', incomingConfig: baseConfig },
    slug: 'session-a',
  });
  assert.equal(initialized.ok, true);
  assert.equal(initialized.config.authzEpoch, 1);

  const changed = applySessionConfigMutation({
    existingConfig: initialized.config,
    mutation: { kind: 'set-config', incomingConfig: { scopes: { ai: false } } },
    slug: 'session-a',
  });
  assert.equal(changed.ok, true);
  assert.equal(changed.config.authzEpoch, 2);
  assert.equal(changed.config.scopes.ai, false);
});

test('set-config does not increment the authorization epoch for an idempotent replay', () => {
  const existingConfig = { ...baseConfig, authzEpoch: 4 };
  const result = applySessionConfigMutation({
    existingConfig,
    mutation: { kind: 'set-config', incomingConfig: baseConfig },
    slug: 'session-a',
  });

  assert.equal(result.ok, true);
  assert.equal(result.config.authzEpoch, 4);
});

test('set-config rejects wildcard CORS origins that runtime routing cannot honor', () => {
  for (const allowOrigins of [['*'], ['https://*.example.test']]) {
    const result = applySessionConfigMutation({
      existingConfig: {},
      mutation: { kind: 'set-config', incomingConfig: { ...baseConfig, allowOrigins } },
      slug: 'session-a',
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.match(result.error, /exact origins/i);
  }
});

test('set-config preserves an initialized registry session identity', () => {
  const sessionId = '0x11111111111111111111111111111111';
  const existingConfig = {
    ...baseConfig,
    sessionId,
    sessionModeProfile: registryModeProfile,
    storageProfile: { backend: 'arweave' },
  };
  const replay = applySessionConfigMutation({
    existingConfig,
    mutation: { kind: 'set-config', incomingConfig: { sessionIdHex: sessionId } },
    slug: 'session-a',
  });
  const replacement = applySessionConfigMutation({
    existingConfig,
    mutation: {
      kind: 'set-config',
      incomingConfig: { sessionId: '0x22222222222222222222222222222222' },
    },
    slug: 'session-a',
  });
  const { sessionId: _legacySessionId, ...legacyConfig } = existingConfig;
  const legacyInitialization = applySessionConfigMutation({
    existingConfig: legacyConfig,
    mutation: { kind: 'set-config', incomingConfig: { sessionId } },
    slug: 'session-a',
  });

  assert.equal(replay.ok, true);
  assert.deepEqual(replacement, {
    ok: false,
    status: 409,
    error: 'Registry-canonical session identity cannot be changed after initialization.',
  });
  assert.equal(legacyInitialization.ok, true);
  assert.equal(legacyInitialization.config.sessionId, sessionId);
});

test('set-config preserves legacy registry identity during authority-mode migration', () => {
  const sessionId = '0x11111111111111111111111111111111';
  const existingConfig = {
    ...baseConfig,
    sessionId,
    sessionModeProfile: {
      ...registryModeProfile,
      authority: { mode: 'registry_canonical' },
    },
    storageProfile: { backend: 'arweave' },
  };
  const result = applySessionConfigMutation({
    existingConfig,
    mutation: {
      kind: 'set-config',
      incomingConfig: {
        sessionId: '0x22222222222222222222222222222222',
        sessionModeProfile: registryModeProfile,
      },
    },
    slug: 'session-a',
  });

  assert.deepEqual(result, {
    ok: false,
    status: 409,
    error: 'Registry-canonical session identity cannot be changed after initialization.',
  });
});

test('set-config compares the Worker URL identity as an origin', () => {
  const existingConfig = {
    ...cloneJson(profileBearingConfig),
    // The deploy helper used to stage the URL with a trailing slash.
    corsWorkerUrl: 'https://session-worker.example.test/',
  };
  const write = (corsWorkerUrl) => applySessionConfigMutation({
    existingConfig: cloneJson(existingConfig),
    mutation: { kind: 'set-config', incomingConfig: { corsWorkerUrl } },
    slug: 'session-a',
  });
  for (const same of ['https://session-worker.example.test', 'HTTPS://Session-Worker.example.test:443/']) {
    const result = write(same);
    assert.equal(result.ok, true, `${same}: ${JSON.stringify(result)}`);
  }
  for (const other of ['https://other-worker.example.test', 'https://session-worker.example.test/other', 'not a url']) {
    assert.deepEqual(write(other), {
      ok: false,
      status: 409,
      error: 'Worker-canonical session identity cannot be changed after initialization.',
    }, other);
  }
});

test('set-config rejects caller-controlled authorization epochs', () => {
  const result = applySessionConfigMutation({
    existingConfig: baseConfig,
    mutation: { kind: 'set-config', incomingConfig: { authzEpoch: 99 } },
    slug: 'session-a',
  });

  assert.deepEqual(result, {
    ok: false,
    status: 400,
    error: 'Authorization epoch is server-managed.',
  });
});

test('set-config persists only exact group creation policies', () => {
  for (const groupCreationPolicy of ['admin_only', 'participants']) {
    const result = applySessionConfigMutation({
      existingConfig: baseConfig,
      mutation: { kind: 'set-config', incomingConfig: { groupCreationPolicy } },
      slug: 'session-a',
    });
    assert.equal(result.ok, true);
    assert.equal(result.config.groupCreationPolicy, groupCreationPolicy);
  }

  for (const groupCreationPolicy of ['everyone', 'Participants', ' participants ', true]) {
    const invalid = applySessionConfigMutation({
      existingConfig: baseConfig,
      mutation: { kind: 'set-config', incomingConfig: { groupCreationPolicy } },
      slug: 'session-a',
    });
    assert.deepEqual(invalid, {
      ok: false,
      status: 400,
      error: 'Invalid group creation policy.',
    });
  }
});

test('set-config takes a group member ceiling from 1 to 10,000, and it reaches the public config', () => {
  // 0 takes a stored ceiling away.
  for (const groupMemberCeiling of [0, 1, 1000, 10000]) {
    const result = applySessionConfigMutation({
      existingConfig: baseConfig,
      mutation: { kind: 'set-config', incomingConfig: { groupMemberCeiling } },
      slug: 'session-a',
    });
    assert.equal(result.ok, true);
    assert.equal(result.config.groupMemberCeiling, groupMemberCeiling);
    assert.equal(projectPublicWorkerSessionConfig(result.config).groupMemberCeiling, groupMemberCeiling);
  }
  for (const groupMemberCeiling of [-1, 10001, 1.5, '500', null]) {
    const invalid = applySessionConfigMutation({
      existingConfig: baseConfig,
      mutation: { kind: 'set-config', incomingConfig: { groupMemberCeiling } },
      slug: 'session-a',
    });
    assert.deepEqual(invalid, {
      ok: false,
      status: 400,
      error: 'groupMemberCeiling must be a whole number from 1 to 10000, or 0 for none.',
    });
  }
});

test('set-config takes the Google sign-in switch, shows it to the page, and signs no one out', () => {
  const initialized = applySessionConfigMutation({ existingConfig: {}, mutation: { kind: 'set-config', incomingConfig: baseConfig }, slug: 'session-a' });
  // Never saved, it is absent, which the page reads as on.
  assert.equal('googleSignInEnabled' in projectPublicWorkerSessionConfig(initialized.config), false);
  for (const existingConfig of [initialized.config, profileBearingConfig]) {
    for (const googleSignInEnabled of [false, true]) {
      const saved = applySessionConfigMutation({ existingConfig, mutation: { kind: 'set-config', incomingConfig: { googleSignInEnabled } }, slug: 'session-a' });
      assert.equal(saved.ok, true, saved.error);
      assert.equal(projectPublicWorkerSessionConfig(saved.config).googleSignInEnabled, googleSignInEnabled);
      assert.equal(saved.config.authzEpoch, existingConfig.authzEpoch);
    }
  }
  const refused = applySessionConfigMutation({ existingConfig: initialized.config, mutation: { kind: 'set-config', incomingConfig: { googleSignInEnabled: 'off' } }, slug: 'session-a' });
  assert.deepEqual(refused, { ok: false, status: 400, error: 'googleSignInEnabled must be true or false.' });
  // What tells a page that this Worker takes the key.
  assert.ok(FEATURES.includes('google_sign_in_switch_v1'));
});

test('set-config keeps atlas question summary settings within their bounds, signs no one out, and null clears them', () => {
  const initialized = applySessionConfigMutation({ existingConfig: {}, mutation: { kind: 'set-config', incomingConfig: baseConfig }, slug: 'session-a' });
  const save = (atlasQuestionSummaries, existingConfig = initialized.config) => applySessionConfigMutation({
    existingConfig, mutation: { kind: 'set-config', incomingConfig: { atlasQuestionSummaries } }, slug: 'session-a',
  });
  const saved = save({ callSeconds: 90, categories: 0, answerChars: 200000 });
  assert.equal(saved.ok, true, saved.error);
  assert.deepEqual(saved.config.atlasQuestionSummaries, { callSeconds: 90, categories: 0, answerChars: 200000 });
  assert.equal(saved.config.authzEpoch, initialized.config.authzEpoch);
  // Builders read it with the build's prompts, not from the public config.
  assert.equal('atlasQuestionSummaries' in projectPublicWorkerSessionConfig(saved.config), false);
  for (const [value, error] of [
    [{ callSeconds: 19 }, 'atlasQuestionSummaries.callSeconds must be a whole number from 20 to 120.'],
    [{ answers: 1.5 }, 'atlasQuestionSummaries.answers must be a whole number from 1 to 1000.'],
    [{ categories: '5' }, 'atlasQuestionSummaries.categories must be a whole number from 0 to 10.'],
    [{ summaryChars: 1001 }, 'atlasQuestionSummaries.summaryChars must be a whole number from 100 to 1000.'],
    [{ prompt: 'Summarise.' }, 'atlasQuestionSummaries has no setting prompt.'],
    [[60], 'atlasQuestionSummaries must be an object.'],
  ]) {
    assert.deepEqual(save(value), { ok: false, status: 400, error });
  }
  // Saved whole: a later save replaces the earlier one, and {} keeps every default.
  assert.deepEqual(save({ answers: 50 }, saved.config).config.atlasQuestionSummaries, { answers: 50 });
  assert.deepEqual(save({}, saved.config).config.atlasQuestionSummaries, {});
  assert.deepEqual(save(JSON.parse('{"__proto__": {"answers": 5}}')), { ok: false, status: 400, error: 'atlasQuestionSummaries has no setting __proto__.' });
  const cleared = save(null, saved.config);
  assert.equal(cleared.ok, true, cleared.error);
  assert.equal('atlasQuestionSummaries' in cleared.config, false);
  // A Worker-canonical session takes it too.
  const canonical = applySessionConfigMutation({ existingConfig: profileBearingConfig, mutation: { kind: 'set-config', incomingConfig: { atlasQuestionSummaries: { answers: 50 } } }, slug: 'session-a' });
  assert.equal(canonical.ok, true, canonical.error);
  assert.deepEqual(canonical.config.atlasQuestionSummaries, { answers: 50 });
});

test('set-config keeps ai.serviceTier to the known tiers and signs no one out', () => {
  const initialized = applySessionConfigMutation({ existingConfig: {}, mutation: { kind: 'set-config', incomingConfig: baseConfig }, slug: 'session-a' });
  const save = (serviceTier, existingConfig = initialized.config) => applySessionConfigMutation({
    existingConfig, mutation: { kind: 'set-config', incomingConfig: { ai: { serviceTier } } }, slug: 'session-a',
  });
  for (const tier of ['priority', 'fast', 'default', null]) {
    const saved = save(tier);
    assert.equal(saved.ok, true, saved.error);
    assert.equal(saved.config.ai.serviceTier, tier);
    assert.equal(saved.config.authzEpoch, initialized.config.authzEpoch, String(tier));
  }
  // The rest of the session's AI settings stay as they were.
  assert.deepEqual({ ...save('priority').config.ai, serviceTier: undefined }, { ...initialized.config.ai, serviceTier: undefined });
  for (const tier of ['turbo', 'Priority', 2, true]) {
    assert.deepEqual(save(tier), { ok: false, status: 400, error: 'ai.serviceTier must be one of default, priority, fast.' });
  }
  // The OpenRouter privacy filter takes its two modes, or null for the default.
  const saveZdr = (openrouterZdr) => applySessionConfigMutation({
    existingConfig: initialized.config, mutation: { kind: 'set-config', incomingConfig: { ai: { openrouterZdr } } }, slug: 'session-a',
  });
  for (const mode of ['only', 'off', null]) {
    const saved = saveZdr(mode);
    assert.equal(saved.config?.ai.openrouterZdr, mode, String(mode));
    // The Worker reads it on each call and it changes nobody's rights, so it signs no one out.
    assert.equal(saved.config.authzEpoch, initialized.config.authzEpoch, String(mode));
  }
  assert.ok(FEATURES.includes('openrouter_zdr_v1'));
  for (const mode of ['prefer', true, '']) {
    assert.deepEqual(saveZdr(mode), { ok: false, status: 400, error: 'ai.openrouterZdr must be one of only, off.' });
  }
});

test('set-config accepts only the two context addition policies', () => {
  for (const contextAdditionPolicy of ['admin_only', 'participants']) {
    const result = applySessionConfigMutation({
      existingConfig: baseConfig,
      mutation: { kind: 'set-config', incomingConfig: { contextAdditionPolicy } },
      slug: 'session-a',
    });
    assert.equal(result.ok, true);
    assert.equal(result.config.contextAdditionPolicy, contextAdditionPolicy);
  }
  for (const contextAdditionPolicy of ['everyone', 'Participants', true]) {
    assert.deepEqual(applySessionConfigMutation({
      existingConfig: baseConfig,
      mutation: { kind: 'set-config', incomingConfig: { contextAdditionPolicy } },
      slug: 'session-a',
    }), { ok: false, status: 400, error: 'Invalid context addition policy.' });
  }
});

test('set-config validates profile patches against the complete canonical storage record', () => {
  const existingConfig = {
    ...cloneJson(profileBearingConfig),
    authzEpoch: 4,
  };
  const profileOnlyPatch = applySessionConfigMutation({
    existingConfig,
    mutation: {
      kind: 'set-config',
      incomingConfig: {
        sessionModeProfile: cloneJson(workerModeProfile),
        sessionName: 'Renamed Session',
      },
    },
    slug: 'session-a',
  });
  assert.equal(profileOnlyPatch.ok, true);
  assert.equal(profileOnlyPatch.config.sessionName, 'Renamed Session');
  assert.deepEqual(profileOnlyPatch.config.storageProfile, canonicalWorkerStorageProfile);

  const initializingWithoutStorage = applySessionConfigMutation({
    existingConfig: {},
    mutation: {
      kind: 'set-config',
      incomingConfig: { sessionModeProfile: cloneJson(workerModeProfile) },
    },
    slug: 'session-a',
  });
  assert.deepEqual(initializingWithoutStorage, {
    ok: false,
    status: 400,
    error: 'Invalid session config mode at storageProfile.',
  });
});

test('set-config accepts Worker lifecycle and generic Group defaults', () => {
  const result = applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: {
      kind: 'set-config',
      incomingConfig: {
        sessionEndsAt: '2030-01-02T03:04:00Z',
        sessionContext: {
          title: 'Context',
          paragraphs: ['Plain-text context survives worker-canonical config validation.'],
          links: [{ label: 'Official source', url: 'https://example.org/source' }],
        },
        defaultTags: 'governance,ai',
        defaultGroupTags: 'facilitators,reviewers',
        questionsGenPrompt: 'Prefer concrete tradeoffs.',
        interviewModeEnabled: false,
        interviewMode: { enabled: false, provider: 'openai', realtimeModel: 'gpt-realtime-2.1' },
        defaultFilterState: { sort: 'recent' },
        appearance: { colorSchemeId: 'ocean' },
      },
    },
    slug: 'session-a',
  });

  assert.equal(result.ok, true);
  assert.equal(result.config.sessionEndsAt, '2030-01-02T03:04:00Z');
  assert.deepEqual(result.config.sessionContext, {
    title: 'Context',
    paragraphs: ['Plain-text context survives worker-canonical config validation.'],
    links: [{ label: 'Official source', url: 'https://example.org/source' }],
  });
  assert.equal(result.config.defaultGroupTags, 'facilitators,reviewers');
  assert.equal(result.config.interviewModeEnabled, false);
  assert.deepEqual(result.config.interviewMode, {
    enabled: false,
    provider: 'openai',
    realtimeModel: 'gpt-realtime-2.1',
  });
  assert.deepEqual(result.config.appearance, { colorSchemeId: 'ocean' });
});

test('set-config checks a sent session context and stores its trimmed form', () => {
  const setContext = (sessionContext, existing = profileBearingConfig) => applySessionConfigMutation({
    existingConfig: cloneJson(existing),
    mutation: { kind: 'set-config', incomingConfig: { sessionContext } },
    slug: 'session-a',
  });
  const stored = setContext({
    title: ' Context ',
    paragraphs: [' Notes. ', ' '],
    links: [{ label: ' Essay ', url: ' https://example.org/essay ' }, { label: '', url: '' }],
  });
  assert.equal(stored.ok, true, JSON.stringify(stored));
  assert.deepEqual(stored.config.sessionContext, {
    title: 'Context',
    paragraphs: ['Notes.'],
    links: [{ label: 'Essay', url: 'https://example.org/essay' }],
  });
  for (const [sessionContext, message] of [
    ['notes', /must be an object/],
    [{ paragraphs: ['x'.repeat(2001)] }, /longer than 2,000 characters/],
    [{ paragraphs: Array(7).fill('p') }, /at most 6 paragraphs/],
    [{ links: [{ label: 'Plain', url: 'http://example.org' }] }, /must be an https:\/\/ link/],
    [{ links: Array.from({ length: 9 }, (_, index) => ({ label: `L${index}`, url: `https://example.org/${index}` })) }, /at most 8 links/],
    [{ title: 'x'.repeat(81) }, /title is longer than 80/],
    [{ paragraphs: [], extra: true }, /unknown field: extra/],
    [{ paragraphs: ['Key: sk-live-0123456789abcdefghij'] }, /secrets never go in context/],
    [{ html: '<p>Page</p>', paragraphs: ['Typed'] }, /typed text or an HTML file, not both/],
    [{ html: 'x'.repeat(20001) }, /HTML is longer than 20,000 characters/],
  ]) {
    const refused = setContext(sessionContext);
    assert.equal(refused.ok, false, JSON.stringify(sessionContext));
    assert.equal(refused.status, 400);
    assert.match(refused.error, /^Invalid session context: /);
    assert.match(refused.error, message);
  }
  assert.equal(setContext(null).ok, true);
  // Uploaded HTML is stored as sent, trimmed; only the page's sanitizer renders it.
  const page = setContext({ title: 'Atlas', html: ' <h2>Areas</h2><script>x()</script> ' });
  assert.equal(page.ok, true, JSON.stringify(page));
  assert.deepEqual(page.config.sessionContext, {
    title: 'Atlas',
    html: '<h2>Areas</h2><script>x()</script>',
    paragraphs: [],
    links: [],
  });
  // A stored context from before these limits does not block other edits.
  const legacy = { ...cloneJson(profileBearingConfig), sessionContext: { links: [{ label: 'Plain', url: 'http://example.org' }] } };
  const renamed = applySessionConfigMutation({
    existingConfig: legacy,
    mutation: { kind: 'set-config', incomingConfig: { sessionName: 'Renamed' } },
    slug: 'session-a',
  });
  assert.equal(renamed.ok, true, JSON.stringify(renamed));
  assert.deepEqual(renamed.config.sessionContext, legacy.sessionContext);
});

test('set-config accepts boolean pile navigation overrides and preserves them in later patches', () => {
  for (const pileAutoAdvanceEnabled of [false, true]) {
    const result = applySessionConfigMutation({
      existingConfig: cloneJson(profileBearingConfig),
      mutation: { kind: 'set-config', incomingConfig: { pileAutoAdvanceEnabled } },
      slug: 'session-a',
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.config.pileAutoAdvanceEnabled, pileAutoAdvanceEnabled);
    const patched = applySessionConfigMutation({
      existingConfig: result.config,
      mutation: { kind: 'set-config', incomingConfig: { sessionName: 'Renamed' } },
      slug: 'session-a',
    });
    assert.equal(patched.ok, true);
    assert.equal(patched.config.pileAutoAdvanceEnabled, pileAutoAdvanceEnabled);
  }
});

test('session config rejects malformed pile navigation values before persistence', () => {
  for (const pileAutoAdvanceEnabled of ['false', 0, null, {}, []]) {
    for (const authorityConfig of [profileBearingConfig, baseConfig]) {
      const existingConfig = cloneJson(authorityConfig);
      const result = applySessionConfigMutation({
        existingConfig,
        mutation: { kind: 'set-config', incomingConfig: { pileAutoAdvanceEnabled } },
        slug: 'session-a',
      });
      assert.deepEqual(result, { ok: false, status: 400, error: 'Invalid pile auto-advance config.' });
      assert.deepEqual(existingConfig, authorityConfig);
    }
  }
});

test('set-config sets optional field encryption and linked groups on Worker sessions', () => {
  const linkedWorkerGroups = [{
    sessionSlug: 'source-session',
    sessionId: `0x${'11'.repeat(16)}`,
    workerUrl: 'https://source.example.test/',
    groupId: 'community',
  }];
  const apply = (existingConfig, incomingConfig) => applySessionConfigMutation({
    existingConfig: cloneJson(existingConfig),
    mutation: { kind: 'set-config', incomingConfig },
    slug: 'session-a',
  });
  // A patch may carry only the new field; the merged record is checked.
  const patched = apply(profileBearingConfig, { responseFieldEncryption: { mode: 'optional' }, linkedWorkerGroups });
  assert.equal(patched.ok, true, JSON.stringify(patched));
  assert.deepEqual(patched.config.responseFieldEncryption, { mode: 'optional' });
  assert.deepEqual(patched.config.linkedWorkerGroups, linkedWorkerGroups);
  const full = apply(profileBearingConfig, { ...cloneJson(profileBearingConfig), responseFieldEncryption: { mode: 'none' } });
  assert.equal(full.ok, true, JSON.stringify(full));

  for (const [incomingConfig, path] of [
    [{ responseFieldEncryption: { mode: 'always' } }, 'responseFieldEncryption'],
    [{ linkedWorkerGroups: [{ ...linkedWorkerGroups[0], workerUrl: 'http://source.example.test/' }] }, 'linkedWorkerGroups.workerUrl'],
  ]) {
    assert.deepEqual(apply(profileBearingConfig, incomingConfig), {
      ok: false, status: 400, error: `Invalid session config mode at ${path}.`,
    });
  }
  // Optional field encryption still needs a Worker-canonical Cloudflare session.
  const registry = { ...baseConfig, sessionModeProfile: registryModeProfile, storageProfile: { backend: 'arweave' } };
  assert.deepEqual(apply(registry, { responseFieldEncryption: { mode: 'optional' } }), {
    ok: false, status: 400, error: 'Invalid session config mode at responseFieldEncryption.mode.',
  });
});

test('set-config lets an edit clear the end time and a limit', () => {
  const apply = (existingConfig, incomingConfig) => applySessionConfigMutation({
    existingConfig,
    mutation: { kind: 'set-config', incomingConfig },
    slug: 'session-a',
  });
  const first = apply(cloneJson(profileBearingConfig), {
    sessionEndsAt: '2030-01-02T03:04:00Z',
    limits: { perWalletPerDay: 100, perAnonymousIpPerDay: 5 },
  });
  assert.equal(first.ok, true);
  // A supplied limits object replaces the stored one; an explicit '' clears the end time.
  const cleared = apply(first.config, { sessionEndsAt: '', limits: { perWalletPerDay: 100 } });
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(cleared.config.sessionEndsAt, '');
  assert.deepEqual(cleared.config.limits, { perWalletPerDay: 100 });
  assert.deepEqual(apply(cleared.config, { limits: {} }).config.limits, {});
  // Patches without limits keep them, and /admin/set-limits still merges.
  assert.deepEqual(apply(first.config, { sessionName: 'Renamed' }).config.limits, { perWalletPerDay: 100, perAnonymousIpPerDay: 5 });
  const merged = applySessionConfigMutation({
    existingConfig: first.config,
    mutation: { kind: 'set-limits', incomingLimits: { perAnonymousIpPerDay: 7 } },
    slug: 'session-a',
  });
  assert.deepEqual(merged.config.limits, { perWalletPerDay: 100, perAnonymousIpPerDay: 7 });
});

test('set-config rejects malformed or unsupported interview mode config', () => {
  for (const incomingConfig of [
    { interviewModeEnabled: 'false' },
    { interviewMode: { enabled: 'false' } },
    { interviewMode: { provider: 'openrouter' } },
    { interviewMode: { realtimeModel: 'gpt-5' } },
    { interviewMode: { enabled: true, apiKey: 'must-not-be-public' } },
    { interviewMode: { openingMode: 'owner', openingPrompt: '' } },
    { interviewMode: { followNewQuestions: 'true' } },
    { interviewMode: { shareDraftChangesByDefault: 'true' } },
    { interviewMode: { researchDetail: 'everything' } },
    { interviewMode: { hiddenDraftShare: 0.75 } },
    { interviewMode: { questionGrowthPercent: 0 } },
    { interviewMode: { steeringPrompt: 42 } },
    { interviewMode: { steeringPrompt: 'x'.repeat(3001) } },
    { interviewMode: { groupSuggestionData: 'country' } },
    { interviewMode: { groupSuggestionData: ['address'] } },
    { interviewMode: { groupSuggestionData: ['work', 'work'] } },
  ]) {
    const result = applySessionConfigMutation({
      existingConfig: cloneJson(profileBearingConfig),
      mutation: { kind: 'set-config', incomingConfig },
      slug: 'session-a',
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
  }
});

test('set-config keeps a note on where the data goes only as text of up to 300 characters', () => {
  const apply = (dataNote) => applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true, dataNote } } },
    slug: 'session-a',
  });
  for (const dataNote of ['', 'Part of a funded study: https://example.test/study', 'x'.repeat(300)]) {
    const result = apply(dataNote);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.config.interviewMode.dataNote, dataNote);
  }
  for (const dataNote of ['x'.repeat(301), 42, null, ['a note']]) {
    const result = apply(dataNote);
    assert.equal(result.ok, false, JSON.stringify(dataNote));
    assert.equal(result.status, 400);
  }
});

test('set-config takes the voice interview context switch only as a boolean', () => {
  const apply = (voiceSessionContext) => applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true, voiceSessionContext } } },
    slug: 'session-a',
  });
  for (const voiceSessionContext of [true, false]) {
    const result = apply(voiceSessionContext);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.config.interviewMode.voiceSessionContext, voiceSessionContext);
  }
  for (const voiceSessionContext of ['true', 1, null]) {
    const result = apply(voiceSessionContext);
    assert.equal(result.ok, false, JSON.stringify(voiceSessionContext));
    assert.equal(result.status, 400);
  }
});

test('set-config takes the interview question order only as newest or arranged', () => {
  const apply = (questionOrder) => applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true, questionOrder } } },
    slug: 'session-a',
  });
  for (const questionOrder of ['newest', 'arranged']) {
    const result = apply(questionOrder);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.config.interviewMode.questionOrder, questionOrder);
  }
  for (const questionOrder of ['oldest', 'Arranged', 1, null, ['arranged']]) {
    const result = apply(questionOrder);
    assert.equal(result.ok, false, JSON.stringify(questionOrder));
    assert.equal(result.status, 400);
  }
});

test('set-config accepts the switch that shows fidelity results in Results only as a boolean', () => {
  const apply = (showFidelityResults) => applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true, showFidelityResults } } },
    slug: 'session-a',
  });
  for (const showFidelityResults of [true, false]) {
    const result = apply(showFidelityResults);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.config.interviewMode.showFidelityResults, showFidelityResults);
  }
  for (const showFidelityResults of ['true', 1, null]) {
    const result = apply(showFidelityResults);
    assert.equal(result.ok, false, String(showFidelityResults));
    assert.equal(result.status, 400);
  }
});

test('set-config accepts a whole number of people from 1 to 50 as the smallest group shown in fidelity results', () => {
  const apply = (fidelityMinimumPeople) => applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true, fidelityMinimumPeople } } },
    slug: 'session-a',
  });
  for (const fidelityMinimumPeople of [1, 5, 10, 50]) {
    const result = apply(fidelityMinimumPeople);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.config.interviewMode.fidelityMinimumPeople, fidelityMinimumPeople);
  }
  for (const fidelityMinimumPeople of [0, 51, 2.5, '5']) {
    const result = apply(fidelityMinimumPeople);
    assert.equal(result.ok, false, String(fidelityMinimumPeople));
    assert.equal(result.status, 400);
  }
  // Clients leave the default out, so a saved interviewMode replaces the stored one whole.
  const reset = applySessionConfigMutation({
    existingConfig: apply(1).config,
    mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true } } },
    slug: 'session-a',
  });
  assert.equal(reset.ok, true, JSON.stringify(reset));
  assert.deepEqual(reset.config.interviewMode, { enabled: true });
});

test('set-config rejects unsafe or unregistered session appearance config', () => {
  for (const appearance of [
    { colorSchemeId: '../remote.css' },
    { colorSchemeId: 'classic-95' },
    { colorSchemeId: 'ocean', stylesheet: 'https://example.invalid/theme.css' },
    { colorSchemeId: { value: 'ocean' } },
    { '--ce-session-accent': '#ffffff' },
  ]) {
    const result = applySessionConfigMutation({
      existingConfig: cloneJson(profileBearingConfig),
      mutation: { kind: 'set-config', incomingConfig: { appearance } },
      slug: 'session-a',
    });
    assert.deepEqual(result, {
      ok: false,
      status: 400,
      error: 'Invalid session appearance config.',
    });
  }
});

test('set-config rejects chain-only and SBT-only fields for pure Worker sessions', () => {
  for (const [field, value, error] of [
    ['blockLimits', { start: 100 }, 'Unsupported worker-canonical session config field: blockLimits.'],
    ['faucet', { amountEth: '0.001' }, 'Unsupported worker-canonical session config field: faucet.'],
    ['registryAddress', '0x0000000000000000000000000000000000000001', 'Unsupported worker-canonical session config field: registryAddress.'],
    ['networkChainId', 11155420, 'Worker-native Group sessions do not accept networkChainId.'],
    ['defaultSbtTags', 'token-holders', 'Worker-native Group sessions do not accept defaultSbtTags.'],
    [
      'contracts',
      { sbtFactory: { address: '0x0000000000000000000000000000000000000001', chainId: 11155420 } },
      'Worker-canonical sessions accept only the on-chain SBT Group Factory contract.',
    ],
  ]) {
    const result = applySessionConfigMutation({
      existingConfig: cloneJson(profileBearingConfig),
      mutation: { kind: 'set-config', incomingConfig: { [field]: value } },
      slug: 'session-a',
    });
    assert.deepEqual(result, { ok: false, status: 400, error }, field);
  }
});

test('set-config rejects public-looking fields outside the Worker allowlist', () => {
  for (const [field, value] of [
    ['publicKey', 'public-id'],
    ['resourceKey', 'default'],
    ['keyProvider', 'worker_secret'],
  ]) {
    const result = applySessionConfigMutation({
      existingConfig: cloneJson(profileBearingConfig),
      mutation: { kind: 'set-config', incomingConfig: { [field]: value } },
      slug: 'session-a',
    });
    assert.deepEqual(result, {
      ok: false,
      status: 400,
      error: `Unsupported worker-canonical session config field: ${field}.`,
    });
  }
});

test('set-config accepts only Group Factory chain config for explicit Worker plus on-chain SBT', () => {
  const sessionModeProfile = cloneJson(workerModeProfile);
  sessionModeProfile.evm.registryChainId = 11155420;
  sessionModeProfile.authorization.mechanisms.push('sbt_onchain');
  sessionModeProfile.storage.payloadAccessControl.accessConditions = {
    match: 'any',
    conditions: [
      { kind: 'worker_role', role: 'admin' },
      {
        kind: 'sbt_onchain',
        chainId: 11155420,
        contract: '0x0000000000000000000000000000000000000001',
        anyOrAll: 'any',
      },
    ],
  };
  const storageProfile = cloneJson(canonicalWorkerStorageProfile);
  storageProfile.payloadAccessControl.accessConditions =
    cloneJson(sessionModeProfile.storage.payloadAccessControl.accessConditions);
  const existingConfig = {
    ...baseConfig,
    sessionModeProfile,
    storageProfile,
  };
  const accepted = applySessionConfigMutation({
    existingConfig,
    mutation: {
      kind: 'set-config',
      incomingConfig: {
        networkChainId: 11155420,
        defaultSbtTags: 'token-holders',
        contracts: {
          sbtFactory: {
            address: '0x0000000000000000000000000000000000000002',
            chainId: 11155420,
          },
        },
      },
    },
    slug: 'session-a',
  });
  assert.equal(accepted.ok, true);
  assert.deepEqual(Object.keys(accepted.config.contracts), ['sbtFactory']);

  const rejected = applySessionConfigMutation({
    existingConfig,
    mutation: {
      kind: 'set-config',
      incomingConfig: {
        contracts: {
          surveys: {
            address: '0x0000000000000000000000000000000000000003',
            chainId: 11155420,
          },
        },
      },
    },
    slug: 'session-a',
  });
  assert.deepEqual(rejected, {
    ok: false,
    status: 400,
    error: 'Worker-canonical sessions accept only the on-chain SBT Group Factory contract.',
  });
});

test('set-config rejects merged backend aliases and access-condition divergence', () => {
  const existingConfig = {
    ...cloneJson(profileBearingConfig),
    authzEpoch: 4,
  };
  const cases = [
    {
      name: 'condition mismatch',
      incomingConfig: {
        storageProfile: {
          ...cloneJson(canonicalWorkerStorageProfile),
          payloadAccessControl: {
            ...cloneJson(canonicalWorkerStorageProfile.payloadAccessControl),
            accessConditions: {
              match: 'any',
              conditions: [{ kind: 'agent_grant_scope', scope: 'storage' }],
            },
          },
        },
      },
      path: 'storageProfile.payloadAccessControl.accessConditions',
    },
    {
      name: 'backend mismatch',
      incomingConfig: {
        storageProfile: { backend: 'arweave' },
      },
      path: 'storageProfile.backend',
    },
    {
      name: 'second storage source',
      incomingConfig: {
        storageBackend: cloneJson(canonicalWorkerStorageProfile),
      },
      path: 'storageBackend',
    },
  ];

  for (const testCase of cases) {
    const result = applySessionConfigMutation({
      existingConfig,
      mutation: {
        kind: 'set-config',
        incomingConfig: testCase.incomingConfig,
      },
      slug: 'session-a',
    });
    assert.deepEqual(result, {
      ok: false,
      status: 400,
      error: `Invalid session config mode at ${testCase.path}.`,
    }, testCase.name);
  }
});

test('set-config preserves an identical server-managed Worker Group bootstrap marker', () => {
  const existingConfig = {
    ...baseConfig,
    authzEpoch: 3,
    workerGroupsBootstrap,
  };
  const result = applySessionConfigMutation({
    existingConfig,
    mutation: {
      kind: 'set-config',
      incomingConfig: {
        sessionName: 'Renamed Session',
        workerGroupsBootstrap: { ...workerGroupsBootstrap },
      },
    },
    slug: 'session-a',
  });

  assert.equal(result.ok, true);
  assert.equal(result.config.authzEpoch, 3);
  assert.equal(result.config.sessionName, 'Renamed Session');
  assert.deepEqual(result.config.workerGroupsBootstrap, workerGroupsBootstrap);
});

test('set-config rejects adding, changing, or deleting Worker Group bootstrap state', () => {
  const cases = [
    {
      name: 'add',
      existingConfig: baseConfig,
      incomingValue: workerGroupsBootstrap,
    },
    {
      name: 'change',
      existingConfig: { ...baseConfig, workerGroupsBootstrap },
      incomingValue: { ...workerGroupsBootstrap, bootstrapId: 'deployment-b' },
    },
    {
      name: 'delete',
      existingConfig: { ...baseConfig, workerGroupsBootstrap },
      incomingValue: null,
    },
  ];

  for (const testCase of cases) {
    const result = applySessionConfigMutation({
      existingConfig: testCase.existingConfig,
      mutation: {
        kind: 'set-config',
        incomingConfig: { workerGroupsBootstrap: testCase.incomingValue },
      },
      slug: 'session-a',
    });

    assert.deepEqual(result, {
      ok: false,
      status: 400,
      error: 'Worker Group bootstrap state is server-managed.',
    }, testCase.name);
  }
});

test('non-authorization config mutation preserves the current epoch', () => {
  const result = applySessionConfigMutation({
    existingConfig: { ...baseConfig, authzEpoch: 6, limits: { perWalletPerDay: 2 } },
    mutation: { kind: 'set-limits', incomingLimits: { perWalletPerDay: 3 } },
    slug: 'session-a',
  });

  assert.equal(result.ok, true);
  assert.equal(result.config.authzEpoch, 6);
  assert.equal(result.config.limits.perWalletPerDay, 3);
});

test('accepts gpt-live-1, gpt-live-1.1 and documented legacy models while rejecting invented or retired values', () => {
  for (const model of ['gpt-live-1', 'gpt-live-1.1', 'gpt-realtime-2.1', 'gpt-realtime-2', 'gpt-realtime-1.5']) {
    const result = applySessionConfigMutation({ existingConfig: cloneJson(profileBearingConfig), mutation: { kind: 'set-config', incomingConfig: { interviewMode: { enabled: true, provider: 'openai', realtimeModel: model } } }, slug: 'session-a' });
    assert.equal(result.ok, true); assert.equal(result.config.interviewMode.realtimeModel, model);
  }
  for (const model of ['gpt-realtime-custom', 'gpt-realtime', 'gpt-live-invented', 'GPT-LIVE-1', 'gpt-live-1.10', 'gpt-live-1.1-mini', ' gpt-live-1.1', 'gpt-live-2']) {
    const result = applySessionConfigMutation({ existingConfig: cloneJson(profileBearingConfig), mutation: { kind: 'set-config', incomingConfig: { interviewMode: { realtimeModel: model } } }, slug: 'session-a' });
    assert.equal(result.ok, false); assert.equal(result.status, 400);
  }
});

test('unrelated mutations drop only previously accepted stored realtime aliases', () => {
  for (const legacyModel of ['gpt-realtime', 'gpt-realtime-preview', 'GPT-REALTIME']) {
    const existingConfig = { ...cloneJson(baseConfig), interviewMode: { enabled: true, realtimeModel: legacyModel } };
    for (const mutation of [
      { kind: 'set-config', incomingConfig: { sessionName: 'Renamed' } },
      { kind: 'set-config', incomingConfig: { interviewMode: { enabled: false } } },
      { kind: 'set-config', incomingConfig: { sessionName: 'Renamed', interviewMode: { ...existingConfig.interviewMode } } },
      { kind: 'set-limits', incomingLimits: { perAnonymousIpPerDay: 20 } },
      { kind: 'merge-lit-credentials', litCredentials: { litActionCid: 'bafy-synthetic-action' } },
    ]) {
      const result = applySessionConfigMutation({ existingConfig, mutation, slug: 'session-a' });
      assert.equal(result.ok, true, JSON.stringify({ legacyModel, mutation, result }));
      assert.equal(resolveRealtimeInterviewModel(result.config), 'gpt-live-1.1');
      // Dropped, never written as the default: older Workers refuse gpt-live-1.1.
      assert.equal(Object.hasOwn(result.config.interviewMode || {}, 'realtimeModel'), false);
      assert.equal(existingConfig.interviewMode.realtimeModel, legacyModel);
    }
    const replacement = applySessionConfigMutation({ existingConfig, slug: 'session-a',
      mutation: { kind: 'set-config', incomingConfig: { interviewMode: { realtimeModel: 'gpt-realtime-invented' } } } });
    assert.equal(replacement.ok, false);
    assert.equal(replacement.status, 400);
  }
  for (const realtimeModel of ['gpt-5', 42, '', 'gpt-live-invented']) {
    const result = applySessionConfigMutation({ existingConfig: { ...baseConfig, interviewMode: { realtimeModel } },
      mutation: { kind: 'set-limits', incomingLimits: { perWalletPerDay: 5 } }, slug: 'session-a' });
    assert.equal(result.ok, false);
  }
});

test('set-config preserves owner opening and optional interview features', () => {
  const interviewMode = {
    enabled: true,
    realtimeModel: 'gpt-live-1',
    openingMode: 'owner',
    openingPrompt: 'Which AI view is overlooked?',
    steeringPrompt: 'Follow what the participant cares about first.',
    autoRegenerate: false,
    questionGrowthPercent: 20,
    followNewQuestions: true,
    suggestQuestions: true,
    allowManualRefresh: false,
    shareDraftChangesByDefault: true,
    researchDetail: 'full',
    hiddenDraftShare: 0.2,
    showFidelityScore: true,
    suggestGroups: true,
    joinMatchingGroups: true,
    groupSuggestionData: ['country', 'town'],
  };
  const result = applySessionConfigMutation({
    existingConfig: cloneJson(profileBearingConfig),
    mutation: { kind: 'set-config', incomingConfig: { interviewMode } },
    slug: 'session-a',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.config.interviewMode, interviewMode);
});

test('set-config merges ai one level deep, so an edit of one part keeps the rest', () => {
  const ai = {
    models: { fast: { provider: 'openai', model: 'gpt-5' }, transcription: { provider: 'openai', model: 'whisper-1' } },
    reasoningEffort: 'high',
    taskReasoningEffort: { generate: 'medium' },
    providers: { custom: { functions: '[{"name":"lookup"}]' } },
  };
  const stored = applySessionConfigMutation({
    existingConfig: {},
    mutation: { kind: 'set-config', incomingConfig: { ...cloneJson(profileBearingConfig), ai } },
    slug: 'session-a',
  }).config;
  const save = (incomingConfig) =>
    applySessionConfigMutation({ existingConfig: stored, mutation: { kind: 'set-config', incomingConfig }, slug: 'session-a' });

  // A sent subkey replaces that subkey whole; the omitted ones stay.
  const models = { fast: { provider: 'anthropic', model: 'claude-sonnet-5-5' } };
  const edited = save({ ai: { models } });
  assert.equal(edited.ok, true);
  assert.deepEqual(edited.config.ai, { ...ai, models });
  assert.notEqual(edited.config.authzEpoch, stored.authzEpoch);

  assert.deepEqual(save({ ai: { reasoningEffort: 'low' } }).config.ai, { ...ai, reasoningEffort: 'low' });
  assert.deepEqual(save({ ai: { taskReasoningEffort: {} } }).config.ai, { ...ai, taskReasoningEffort: {} });

  // Resending what is stored changes nothing, so no one is signed out.
  const resent = save({ ai: { reasoningEffort: 'high', models: ai.models } });
  assert.equal(resent.ok, true);
  assert.deepEqual(resent.config.ai, ai);
  assert.equal(resent.config.authzEpoch, stored.authzEpoch);

  // Merging never lets a secret in.
  assert.deepEqual(save({ ai: { models: { fast: { apiKey: 'sk-secret' } } } }), {
    ok: false,
    status: 400,
    error: 'Secret-like values are not allowed in public session config fields.',
  });
});

// One list of settings checks runs on the settings sent and again on the
// merged record, so each refuses the same way on either path.
test('each settings check refuses a value sent or already stored, with the same message', () => {
  const invalid = {
    allowOrigins: ['https://*.example'],
    groupCreationPolicy: 'anyone',
    contextAdditionPolicy: 'anyone',
    groupMemberCeiling: -1,
    pileAutoAdvanceEnabled: 'yes',
    feedbackEnabled: 'yes',
    namesPublic: 'yes',
    googleSignInEnabled: 'yes',
    interviewModeEnabled: 'yes',
  };
  const messages = new Set();
  for (const [key, value] of Object.entries(invalid)) {
    const sent = applySessionConfigMutation({ existingConfig: baseConfig, slug: baseConfig.slug,
      mutation: { kind: 'set-config', incomingConfig: { ...baseConfig, [key]: value } } });
    const stored = applySessionConfigMutation({ existingConfig: { ...baseConfig, [key]: value }, slug: baseConfig.slug,
      mutation: { kind: 'set-limits', incomingLimits: {} } });
    assert.equal(sent.status, 400, key);
    assert.equal(stored.error, sent.error, key);
    messages.add(sent.error);
  }
  assert.equal(messages.size, Object.keys(invalid).length);
  // The daily AI limit arrives with the limits, so only the merged record is checked.
  const limit = applySessionConfigMutation({ existingConfig: baseConfig, slug: baseConfig.slug,
    mutation: { kind: 'set-limits', incomingLimits: { aiPerWalletPerDay: -1 } } });
  assert.match(limit.error, /^limits\.aiPerWalletPerDay must be a whole number/);
  // Settings sent are checked first, without it, so their own refusal comes first.
  const both = applySessionConfigMutation({ existingConfig: baseConfig, slug: baseConfig.slug,
    mutation: { kind: 'set-config', incomingConfig: { ...baseConfig, limits: { aiPerWalletPerDay: -1 }, interviewModeEnabled: 'yes' } } });
  assert.equal(both.error, 'Invalid interview mode config.');
});
