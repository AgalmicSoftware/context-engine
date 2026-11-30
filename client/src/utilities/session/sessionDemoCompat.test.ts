import { presentFixture, fixtureRecord } from './session.testUtils';
import demoSessions from '../../variables/demo/demo_sessions.json';
import { KNOWN_SESSION_CONFIGS, KNOWN_SESSIONS } from './knownSessionsFile';
import {
  canonicalizeLegacySessionAlias,
  getBaselineDemoPlaceholderSlugs,
  getBaselineDemoSessionSlugs,
  getDemoSessionConfigByKey,
  getDemoSessionMap,
  getDemoTemplateSeed,
  getReservedLegacySessionSlugs,
} from './sessionDemoCompat.js';

describe('sessionDemoCompat', () => {
  it('canonicalizes the general alias and preserves non-alias slugs', () => {
    expect(canonicalizeLegacySessionAlias('debate')).toBe('debate');
    expect(canonicalizeLegacySessionAlias('general')).toBe('');
    expect(canonicalizeLegacySessionAlias('anything-else')).toBe('anything-else');
  });

  it('returns the reserved legacy session slug set', () => {
    const reserved = getReservedLegacySessionSlugs();

    expect(reserved).toBeInstanceOf(Set);
    expect([...reserved]).toEqual(['general']);
  });

  it('returns baseline demo session slugs for every demo session entry and known session', () => {
    const slugs = getBaselineDemoSessionSlugs();

    expect(slugs).toHaveLength(Object.keys({ ...demoSessions, ...KNOWN_SESSIONS }).length);
    expect(slugs).toEqual(expect.arrayContaining(Object.keys(KNOWN_SESSIONS)));
    expect(slugs.every((slug) => typeof slug === 'string')).toBe(true);
  });

  it('bundles each known session without demo data as its clean-route config', () => {
    const slugs = Object.keys(KNOWN_SESSIONS).filter((slug) => !(slug in demoSessions));
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      expect(getDemoSessionConfigByKey(slug)).toBe(KNOWN_SESSION_CONFIGS[slug]);
      expect(getDemoSessionMap()[slug]).toBe(KNOWN_SESSION_CONFIGS[slug]);
    }
  });

  it('keeps the demo data of a listed demo session and takes its Worker from the list', () => {
    const { worker, sessionId } = KNOWN_SESSIONS['demo-sh'];
    const config = presentFixture(getDemoSessionConfigByKey('demo-sh'));

    // /about checks the allowed origins before preloading it; fixtures read its seed.
    expect(config.allowOrigins).toEqual(demoSessions['demo-sh'].allowOrigins);
    expect(config.demoCompatibilitySeed).toEqual(demoSessions['demo-sh'].demoCompatibilitySeed);
    expect(config).toMatchObject({ corsWorkerUrl: worker, sessionId, workerCanonicalCleanRoute: true });
  });

  it('returns baseline demo placeholder slugs without the default session alias', () => {
    const slugs = getBaselineDemoSessionSlugs();
    const placeholderSlugs = getBaselineDemoPlaceholderSlugs();

    expect(placeholderSlugs).toEqual(slugs.filter((slug) => slug !== ''));
    expect(placeholderSlugs).not.toContain('');
  });

  it('returns the merged wizard base template seed with expected shape', () => {
    const seed = getDemoTemplateSeed('wizardBase');

    expect(seed).not.toBeNull();
    expect(seed).toEqual(expect.any(Object));
    expect(seed).toEqual(
      expect.objectContaining({
        sessionName: demoSessions.general.sessionName,
        contracts: demoSessions.general.contracts,
        ai: expect.objectContaining({
          reasoningEffort: 'low',
          models: expect.objectContaining({
            fast: expect.objectContaining({ provider: 'openai', model: 'gpt-6.1-terra' }),
            thinking: expect.objectContaining({ provider: 'openai', model: 'gpt-6.1-sol' }),
            transcription: expect.objectContaining({ provider: 'openai', model: 'gpt-transcribe' }),
          }),
        }),
      }),
    );
  });

  it('returns an empty result for an unknown template seed', () => {
    const seed = getDemoTemplateSeed('nonexistent');

    expect(seed == null || Object.keys(seed).length === 0).toBe(true);
  });

  it('returns a cloned wizard base template seed', () => {
    const seed = getDemoTemplateSeed('wizardBase');
    const originalModel = demoSessions.general.ai.models.fast.model;
    const originalContracts = demoSessions.general.contracts;

    expect(seed.ai).not.toBe(demoSessions.general.ai);
    expect(seed.contracts).not.toBe(demoSessions.general.contracts);

    fixtureRecord(fixtureRecord(fixtureRecord(seed.ai).models).fast).model = 'gpt-test';
    fixtureRecord(seed.contracts).surveys = { address: '0x123' };

    expect(demoSessions.general.ai.models.fast.model).toBe(originalModel);
    expect(demoSessions.general.contracts).toBe(originalContracts);
  });
});
