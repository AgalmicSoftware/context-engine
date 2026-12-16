import {
  persistAndVerifySessionWizardWorkerConfig,
  type SessionWizardWorkerConfigFetchPort,
  type SessionWizardWorkerConfigSignInput,
  withStoredConfigKept,
} from './sessionWizardWorkerConfigPersistence';
import { buildSessionWizardWorkerConfigPayload } from './sessionWizardWriteNormalization';
import { createSessionWizardEnsureWorkerSessionConfig } from './sessionWizardWorkerDeployLitRuntime';
import { buildSessionWizardDefaultTemplate } from './sessionWizardDraftState';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';

const ADMIN_ADDRESS = '0x1111111111111111111111111111111111111111';
const SESSION_ID = '0x00112233445566778899aabbccddeeff';
const WORKER_ORIGIN = 'https://session-worker.example.test';
const CREDENTIALED_LIT_API_BASE = (() => {
  const url = new URL('https://lit.example');
  url.username = 'user';
  url.password = 'secret';
  return url.toString();
})();

const baseConfig = () => ({
  sessionName: 'Worker Canonical Session',
  appearance: { colorSchemeId: 'amber' },
  interviewModeEnabled: true,
  interviewMode: { enabled: true, provider: 'openai', realtimeModel: 'gpt-live-1' },
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  storageProfile: { backend: 'cloudflare' },
  ai: { models: { fast: { provider: 'openai', model: 'gpt-test' } } },
  // A config that states its instructions for AI agents and its Session Agent, and states both card switches
  // and Manual input as off, is written without first reading the stored one.
  agentInstructions: 'Join the open group.',
  sessionAgent: { audiences: [] },
  analysisCardEnabled: false,
  contextCardsEnabled: false,
  manualInputEnabled: false,
});

const withoutInstructions = (config: Record<string, unknown>) => {
  const rest = { ...config };
  delete rest.agentInstructions;
  return rest;
};

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn(async () => body),
  }) as unknown as Response;

const verifiedConfig = (revision: string, overrides: Record<string, unknown> = {}) => ({
  ...baseConfig(),
  slug: 'worker-session',
  sessionId: SESSION_ID,
  adminAddress: ADMIN_ADDRESS,
  corsWorkerUrl: WORKER_ORIGIN,
  configRevision: revision,
  ...overrides,
});

describe('persistAndVerifySessionWizardWorkerConfig', () => {
  it('reads a Session Agent sent as null as off, which the Worker stores as no setting', async () => {
    const publish = (readback: (signed: Record<string, unknown>) => Record<string, unknown>) => {
      let signed: Record<string, unknown> = {};
      return persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), sessionAgent: null },
        signAdminAction: async (input: SessionWizardWorkerConfigSignInput) => {
          signed = input.body.config;
          return { address: ADMIN_ADDRESS, message: 'signed set-config message', signature: '0xsigned' };
        },
        fetchImpl: jest.fn(async (_url, init) =>
          init?.method === 'POST' ? jsonResponse(200, { ok: true }) : jsonResponse(200, { config: readback(signed) }),
        ),
        retryDelaysMs: [],
      });
    };
    await expect(publish(({ sessionAgent: _off, ...stored }) => stored)).resolves.toMatchObject({
      workerOrigin: WORKER_ORIGIN,
    });
    await expect(publish((signed) => signed)).resolves.toMatchObject({ workerOrigin: WORKER_ORIGIN });
    // A setting an earlier write left behind is still caught.
    await expect(publish((signed) => ({ ...signed, sessionAgent: { audiences: [] } }))).rejects.toThrow(
      'unexpected sessionAgent',
    );
  });

  it('keeps a setting the page has no control for: whether groups may have agents', async () => {
    const publish = (config: Record<string, unknown>, held: Record<string, unknown>) =>
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config,
        signAdminAction: async () => ({
          address: ADMIN_ADDRESS,
          message: 'signed set-config message',
          signature: '0xsigned',
        }),
        // set-config merges, so the Worker shows what was sent over what it held.
        fetchImpl: jest.fn(async (_url, init) =>
          init?.method === 'POST'
            ? jsonResponse(200, { ok: true })
            : jsonResponse(200, {
                config: { ...held, ...verifiedConfig('unused'), ...config, configRevision: undefined },
              }),
        ),
        retryDelaysMs: [],
        finalizePublication: false,
      });
    const groupAgents = { answers: 'detailed' };
    // A save that says nothing of the setting leaves the Worker's own, and is not failed for it.
    await expect(publish(baseConfig(), { groupAgents })).resolves.toMatchObject({ workerOrigin: WORKER_ORIGIN });
    await expect(publish(baseConfig(), {})).resolves.toMatchObject({ workerOrigin: WORKER_ORIGIN });
    // One that states it is checked like every other field.
    await expect(publish({ ...baseConfig(), groupAgents }, {})).resolves.toMatchObject({ workerOrigin: WORKER_ORIGIN });
    const dropped = persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: { ...baseConfig(), groupAgents },
      signAdminAction: async () => ({
        address: ADMIN_ADDRESS,
        message: 'signed set-config message',
        signature: '0xsigned',
      }),
      fetchImpl: jest.fn(async (_url, init) =>
        init?.method === 'POST'
          ? jsonResponse(200, { ok: true })
          : jsonResponse(200, { config: { ...verifiedConfig('unused'), configRevision: undefined } }),
      ),
      retryDelaysMs: [],
      finalizePublication: false,
    });
    await expect(dropped).rejects.toThrow('missing groupAgents');
  });

  it('preserves the answer store selected by preliminary setup and repeats the publication revision', async () => {
    const revisions: unknown[] = [];
    const publish = (finalizePublication: boolean) => {
      let signed: Record<string, unknown> = {};
      return persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async (input) => {
          signed = input.body.config;
          revisions.push(signed.configRevision);
          expect(signed).not.toHaveProperty('answerStore');
          return { address: ADMIN_ADDRESS, message: 'signed set-config message', signature: '0xsigned' };
        },
        fetchImpl: jest.fn(async (_url, init) =>
          init?.method === 'POST'
            ? jsonResponse(200, { ok: true })
            : jsonResponse(200, { config: { ...signed, answerStore: 'coordinator-v1' } }),
        ),
        retryDelaysMs: [],
        finalizePublication,
      });
    };
    window.history.pushState({}, '', '/new');
    try {
      await expect(publish(false)).resolves.toMatchObject({ publicConfig: { answerStore: 'coordinator-v1' } });
      await expect(publish(true)).resolves.toMatchObject({ publicConfig: { answerStore: 'coordinator-v1' } });
      await expect(publish(true)).resolves.toMatchObject({ publicConfig: { answerStore: 'coordinator-v1' } });
      expect(revisions[1]).toEqual(revisions[2]);
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  it('signs and writes non-secret config, then returns only an exactly verified public config', async () => {
    let signedConfig: Record<string, unknown> | null = null;
    const signAdminAction = jest.fn(async (_input: SessionWizardWorkerConfigSignInput) => ({
      address: ADMIN_ADDRESS,
      message: 'signed set-config message',
      signature: '0xsigned',
    }));
    signAdminAction.mockImplementationOnce(async (input: SessionWizardWorkerConfigSignInput) => {
      signedConfig = input.body.config;
      return { address: ADMIN_ADDRESS, message: 'signed set-config message', signature: '0xsigned' };
    });
    const fetchImpl = jest.fn(async (_url, init) =>
      init?.method === 'POST' ? jsonResponse(200, { ok: true }) : jsonResponse(200, { config: signedConfig }),
    );

    const result = await persistAndVerifySessionWizardWorkerConfig({
      workerUrl: `${WORKER_ORIGIN}/`,
      slug: ' Worker-Session ',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: baseConfig(),
      signAdminAction,
      fetchImpl,
      retryDelaysMs: [],
    });

    const revision = result.configRevision;
    expect(revision).toMatch(/^config:[a-f0-9]{64}$/);

    expect(signAdminAction).toHaveBeenCalledWith({
      action: 'set-config',
      body: {
        sessionSlug: 'worker-session',
        adminAddress: ADMIN_ADDRESS,
        config: verifiedConfig(revision),
      },
      targetSlug: 'worker-session',
      workerUrl: WORKER_ORIGIN,
    });

    const [postUrl, postInit] = fetchImpl.mock.calls[0];
    expect(postUrl).toBe(`${WORKER_ORIGIN}/admin/set-config`);
    expect(postInit).toEqual(
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(JSON.parse(postInit.body)).toEqual({
      address: ADMIN_ADDRESS,
      message: 'signed set-config message',
      signature: '0xsigned',
      sessionSlug: 'worker-session',
      adminAddress: ADMIN_ADDRESS,
      config: verifiedConfig(revision),
    });

    expect(fetchImpl.mock.calls[1]).toEqual([
      `${WORKER_ORIGIN}/session-config`,
      {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'X-Session-Slug': 'worker-session',
        },
      },
    ]);
    expect(result).toEqual({
      workerOrigin: WORKER_ORIGIN,
      configRevision: revision,
      publicConfig: verifiedConfig(revision),
    });
    expect(result.publicConfig.appearance).toEqual({ colorSchemeId: 'amber' });
  });

  it('rejects an unsupported profile before signing or transport', async () => {
    const signAdminAction = jest.fn();
    const fetchImpl = jest.fn();
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.authority.mode = 'worker_with_public_anchor';
    sessionModeProfile.evm.registryChainId = 11155420;

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), sessionModeProfile },
        signAdminAction,
        fetchImpl,
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(/unsupported session mode profile/i);

    expect(signAdminAction).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects an all-zero session ID before signing or transport', async () => {
    const signAdminAction = jest.fn();
    const fetchImpl = jest.fn();

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: '0x00000000000000000000000000000000',
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction,
        fetchImpl,
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(/valid 16-byte session id/i);

    expect(signAdminAction).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('emits the same deterministic revision from two independent persistence invocations', async () => {
    const revisions: string[] = [];
    const runPersistence = async () => {
      let persistedConfig: Record<string, unknown> | null = null;
      const result = await persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async (input) => {
          persistedConfig = input.body.config;
          return { signature: '0xsigned' };
        },
        fetchImpl: async (_url, init) =>
          init?.method === 'POST' ? jsonResponse(200, { ok: true }) : jsonResponse(200, { config: persistedConfig }),
        retryDelaysMs: [],
      });
      revisions.push(result.configRevision);
    };

    await runPersistence();
    await runPersistence();

    expect(revisions).toHaveLength(2);
    expect(revisions[1]).toBe(revisions[0]);
  });

  it('persists the real default worker-canonical draft without exposing its transcription RPC field', async () => {
    const draft = buildSessionWizardDefaultTemplate();
    draft.slug = 'worker-session';
    draft.sessionName = 'Default Worker Session';
    draft.sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    draft.storageProfile = { backend: 'cloudflare' };
    const config = buildSessionWizardWorkerConfigPayload({
      slug: draft.slug,
      draft,
      account: ADMIN_ADDRESS,
      sessionId: SESSION_ID,
      workerUrl: WORKER_ORIGIN,
    });
    const revision = 'revision-default-draft';
    const persistedConfig = {
      ...config,
      ai: { models: config.ai.models },
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      corsWorkerUrl: WORKER_ORIGIN,
      configRevision: revision,
    };
    const signAdminAction = jest.fn(async () => ({ signature: '0xsigned' }));
    // The default draft has no instructions for AI agents, so the stored config is read first. Its analysis card
    // box starts ticked, so the Worker is asked whether it has the card before the switch is sent. Every new
    // session asks for random question IDs, so the Worker is asked whether it keeps that choice: this one
    // does not, so the key is left out and its read-back, which has none, still matches.
    expect(config.analysisCardEnabled).toBe(true);
    expect(config.questionIds).toBe('random');
    delete (persistedConfig as Record<string, unknown>).questionIds;
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(404, { error: 'Session not found.' }))
      .mockResolvedValueOnce(jsonResponse(200, { features: ['analysis_card_v1', 'interview_research_v1'] }))
      .mockResolvedValueOnce(jsonResponse(200, { features: ['analysis_card_v1', 'interview_research_v1'] }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { config: persistedConfig }));

    // Whatever the default model, the transcription block is just provider and model.
    expect(config.ai).toEqual(
      expect.objectContaining({
        models: expect.objectContaining({
          transcription: { provider: 'openai', model: expect.any(String) },
        }),
      }),
    );
    expect(config.ai.models.transcription).not.toHaveProperty('rpcUrl');
    expect(config.appearance).toEqual({ colorSchemeId: 'context-engine' });

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: draft.slug,
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config,
        signAdminAction,
        fetchImpl,
        configRevision: revision,
        retryDelaysMs: [],
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        workerOrigin: WORKER_ORIGIN,
        configRevision: revision,
      }),
    );
    expect(signAdminAction).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchImpl.mock.calls[3][1].body).config).not.toHaveProperty('agentInstructions');
    expect(JSON.parse(fetchImpl.mock.calls[3][1].body).config).toHaveProperty('analysisCardEnabled', true);
    expect(JSON.parse(fetchImpl.mock.calls[3][1].body).config).not.toHaveProperty('questionIds');
  });

  // Serves reads from a stored config that each write replaces.
  const createWorkerFetch = (firstRead: () => Promise<Response>) => {
    let stored: Record<string, unknown> | null = null;
    const fetchImpl = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== 'POST') return stored ? jsonResponse(200, { config: stored }) : firstRead();
      stored = JSON.parse(String(init.body)).config;
      return jsonResponse(200, { ok: true });
    });
    return { fetchImpl, written: () => stored };
  };
  const persistWithoutInstructions = (
    fetchImpl: SessionWizardWorkerConfigFetchPort,
    signAdminAction = async (_input: SessionWizardWorkerConfigSignInput) => ({ signature: '0xsigned' }),
  ) =>
    persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: withoutInstructions(baseConfig()),
      signAdminAction,
      fetchImpl,
      retryDelaysMs: [],
    });

  // A config that once had instructions keeps the field, so even an earlier clear must be resent.
  it.each(['Join the open group.', ''])(
    'clears stored instructions for AI agents (%p) that the config leaves out',
    async (stored) => {
      const worker = createWorkerFetch(async () =>
        jsonResponse(200, { config: verifiedConfig('earlier', { agentInstructions: stored }) }),
      );

      await persistWithoutInstructions(worker.fetchImpl);

      expect(worker.fetchImpl.mock.calls[0]).toEqual([
        `${WORKER_ORIGIN}/session-config`,
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({ 'X-Session-Slug': 'worker-session' }),
        }),
      ]);
      expect(worker.written()).toHaveProperty('agentInstructions', '');
    },
  );

  it('clears a stored Session Agent that the config leaves out, and only on a Worker that has one', async () => {
    const withoutSessionAgent = ({ sessionAgent: _off, ...rest }: Record<string, unknown>) => rest;
    const persist = (fetchImpl: SessionWizardWorkerConfigFetchPort) =>
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: withoutSessionAgent(baseConfig()),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        retryDelaysMs: [],
      });
    const has = createWorkerFetch(async () =>
      jsonResponse(200, { config: verifiedConfig('earlier', { sessionAgent: { audiences: [] } }) }),
    );
    await persist(has.fetchImpl);
    expect(has.written()).toHaveProperty('sessionAgent', null);
    // Older Workers refuse the field, and none of them has stored it.
    const lacks = createWorkerFetch(async () =>
      jsonResponse(200, { config: withoutSessionAgent(verifiedConfig('earlier')) }),
    );
    await persist(lacks.fetchImpl);
    expect(lacks.written()).not.toHaveProperty('sessionAgent');
    expect(lacks.written()).toHaveProperty('agentInstructions', 'Join the open group.');
  });

  it('makes a session with Context cards on only after the Worker says it keeps them, and reads them back', async () => {
    const persist = (features: string[]) => {
      let stored: Record<string, unknown> | null = null;
      const fetchImpl = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).includes('/capabilities')) return jsonResponse(200, { features });
        if (init?.method !== 'POST') return stored ? jsonResponse(200, { config: stored }) : jsonResponse(404, {});
        stored = JSON.parse(String(init.body)).config;
        return jsonResponse(200, { ok: true });
      });
      const saved = persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), contextCardsEnabled: true },
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        retryDelaysMs: [],
      });
      return { saved, fetchImpl, written: () => stored };
    };
    const keeps = persist(['context_cards_v1']);
    await expect(keeps.saved).resolves.toMatchObject({ publicConfig: { contextCardsEnabled: true } });
    // Asked before anything is written, and asked afresh.
    const asked = keeps.fetchImpl.mock.calls.findIndex(([url]) => String(url).includes('/capabilities'));
    const wrote = keeps.fetchImpl.mock.calls.findIndex(([, init]) => init?.method === 'POST');
    expect(String(keeps.fetchImpl.mock.calls[asked][0])).toBe(`${WORKER_ORIGIN}/capabilities?slug=worker-session`);
    expect(keeps.fetchImpl.mock.calls[asked][1]).toMatchObject({ method: 'GET', cache: 'no-store' });
    expect(asked).toBeLessThan(wrote);
    expect(keeps.written()).toHaveProperty('contextCardsEnabled', true);
    const older = persist(['worker_groups']);
    await expect(older.saved).rejects.toThrow('too old to keep Context cards');
    expect(older.written()).toBeNull();
  });

  // What the wizard would write, given what the Worker holds and has.
  const kept = (
    page: Record<string, unknown>,
    stored: Record<string, unknown> | null,
    features: string[] | null = ['context_cards_v1', 'analysis_card_v1'],
  ) =>
    withStoredConfigKept({
      config: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        ...page,
      } as Record<string, unknown>,
      workerOrigin: WORKER_ORIGIN,
      slug: 'worker-session',
      fetchImpl: async (url: RequestInfo | URL) => {
        if (String(url).includes('/capabilities')) {
          return features ? jsonResponse(200, { features }) : jsonResponse(503, {});
        }
        return stored ? jsonResponse(200, { config: stored }) : jsonResponse(404, { error: 'Session not found.' });
      },
    }).then(
      (config: Record<string, unknown>) => ({
        contextCardsEnabled: config.contextCardsEnabled,
        analysisCardEnabled: config.analysisCardEnabled,
      }),
      (error: Error) => error.message,
    );
  test('a save from ?answersPull=on or off sends the choice, only to a Worker that has the route', async () => {
    const written = (features: string[] | null) =>
      withStoredConfigKept({
        config: { sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE) } as Record<
          string,
          unknown
        >,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) =>
          String(url).includes('/capabilities')
            ? jsonResponse(features ? 200 : 503, { features })
            : jsonResponse(404, { error: 'Session not found.' }),
      }).then(
        (config: Record<string, unknown>) => config.answersPull,
        (error: Error) => error.message,
      );
    // The address does not ask: the key is left out, so the Worker keeps what it holds.
    expect(await written(['session_answers_pull'])).toBeUndefined();
    try {
      window.history.pushState({}, '', '/new?answersPull=on');
      expect(await written(['session_answers_pull'])).toBe(true);
      expect(await written(['context_cards_v1'])).toBe('Worker update required');
      expect(await written(null)).toMatch(/couldn't be reached, so the settings weren't saved/);
      window.history.pushState({}, '', '/new?answersPull=off');
      expect(await written(['session_answers_pull'])).toBe(false);
      window.history.pushState({}, '', '/new?answersPull=yes');
      expect(await written(['session_answers_pull'])).toBeUndefined();
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  test('a session made from /new?answerStore=coordinator-v1 asks for it, only of a Worker that can', async () => {
    const written = (features: string[] | null) =>
      withStoredConfigKept({
        config: { sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE) } as Record<
          string,
          unknown
        >,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) =>
          String(url).includes('/capabilities')
            ? jsonResponse(features ? 200 : 503, { features })
            : jsonResponse(404, { error: 'Session not found.' }),
      }).then(
        (config: Record<string, unknown>) => config.answerStore,
        (error: Error) => error.message,
      );
    // The address does not ask: the key is never sent, whatever the Worker can do.
    expect(await written(['answer_store_coordinator_v1'])).toBeUndefined();
    window.history.pushState({}, '', '/new?answerStore=coordinator-v1');
    try {
      expect(await written(['answer_store_coordinator_v1'])).toBe('coordinator-v1');
      expect(await written(['context_cards_v1'])).toBe('Worker update required');
      expect(await written(null)).toMatch(/couldn't be reached, so the settings weren't saved/);
      window.history.pushState({}, '', '/new?answerStore=other');
      expect(await written(['answer_store_coordinator_v1'])).toBeUndefined();
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  test('plain setup asks for coordinator answers only on a blank Worker or its matching deploy-helper seed', async () => {
    const stored = (configRevision: string) => ({ slug: 'worker-session', configRevision });
    const supported = ['answer_store_coordinator_v1'];
    const written = (
      config: Record<string, unknown> | null,
      newWorkerConfig: { seedRevision?: string } | undefined,
      features: string[] | null = supported,
      configAuthority = config ? 'ok' : 'seeding',
    ) =>
      withStoredConfigKept<ReturnType<typeof baseConfig> & { answerStore?: string }>({
        config: baseConfig(),
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        newWorkerConfig,
        fetchImpl: async (url) =>
          String(url).includes('/capabilities')
            ? jsonResponse(features ? 200 : 503, { features, session: { readiness: { configAuthority } } })
            : config
              ? jsonResponse(200, { config })
              : jsonResponse(404, {}),
      }).then((prepared) => prepared.answerStore);

    window.history.pushState({}, '', '/new');
    try {
      expect(await written(null, {})).toBe('coordinator-v1');
      expect(await written(stored('seed-revision'), { seedRevision: 'seed-revision' })).toBe('coordinator-v1');
      expect(await written(stored('published-revision'), { seedRevision: 'seed-revision' })).toBeUndefined();
      expect(await written(stored('seed-revision'), {})).toBeUndefined();
      expect(await written(stored('seed-revision'), undefined)).toBeUndefined();
      expect(await written(null, {}, supported, 'ok')).toBeUndefined();
      expect(await written(null, {}, supported, 'migration_required')).toBeUndefined();
      expect(await written(null, {}, [])).toBeUndefined();
      await expect(written(null, {}, null)).rejects.toThrow("couldn't be reached");
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  describe('resuming an unfinished helper deployment', () => {
    const seedRevision = 'revision:helper-seed';
    const fixed = 'answerStore can only be set when the session is created.';
    const setup = ({
      held = verifiedConfig(seedRevision),
      refusal = fixed,
      status = 409,
      suppliedStore = false,
      secondRefusal = false,
    } = {}) => {
      const writes: Record<string, unknown>[] = [];
      let accepted: Record<string, unknown> | undefined;
      const signAdminAction = jest.fn(async ({ body }: SessionWizardWorkerConfigSignInput) => ({
        address: body.adminAddress,
        signature: 'signature-' + (writes.length + 1),
      }));
      const fetchImpl: SessionWizardWorkerConfigFetchPort = async (url, init) => {
        if (String(url).includes('/capabilities')) {
          return jsonResponse(200, { features: ['answer_store_coordinator_v1'] });
        }
        if (init?.method === 'POST') {
          const write = JSON.parse(String(init.body));
          writes.push(write.config);
          expect(write.signature).toBe('signature-' + writes.length);
          expect(write.config).toEqual(signAdminAction.mock.calls[writes.length - 1][0].body.config);
          if (status !== 200 && (writes.length === 1 || secondRefusal)) return jsonResponse(status, { error: refusal });
          accepted = write.config;
          return jsonResponse(200, { ok: true });
        }
        const config = writes.length === 0 ? verifiedConfig(seedRevision) : { ...held, ...accepted };
        return jsonResponse(200, { config });
      };
      const input = {
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), ...(suppliedStore ? { answerStore: 'coordinator-v1' } : {}) },
        newWorkerConfig: { seedRevision },
        signAdminAction,
        fetchImpl,
        finalizePublication: false,
        retryDelaysMs: [],
      };
      return { input, writes };
    };

    beforeEach(() => window.history.pushState({}, '', '/new'));
    afterEach(() => window.history.pushState({}, '', '/'));

    it('keeps the coordinator choice on the first accepted save', async () => {
      const { input, writes } = setup({ status: 200 });
      const result = await persistAndVerifySessionWizardWorkerConfig(input);
      expect(writes).toHaveLength(1);
      expect(result.publicConfig.answerStore).toBe('coordinator-v1');
    });

    it('signs again without the automatic choice and verifies the unchanged KV session', async () => {
      const { input, writes } = setup();
      const result = await persistAndVerifySessionWizardWorkerConfig(input);
      expect(writes).toHaveLength(2);
      expect(writes[0]).toEqual({ ...writes[1], answerStore: 'coordinator-v1' });
      expect(writes[1]).not.toHaveProperty('answerStore');
      expect(result.publicConfig).toEqual(verifiedConfig(seedRevision));
    });

    it('can also resume the earlier partial-deploy sync over the same stored revision', async () => {
      const { input, writes } = setup();
      const ensure = createSessionWizardEnsureWorkerSessionConfig({
        getWorkerConfig: () => ({ ...input.config, sessionId: SESSION_ID }),
        getAdminAddress: () => ADMIN_ADDRESS,
        signTypedAdminAction: (request) => input.signAdminAction(request as SessionWizardWorkerConfigSignInput),
        fetchImpl: input.fetchImpl,
        newWorkerConfig: input.newWorkerConfig,
      });
      await ensure({ workerUrl: WORKER_ORIGIN, slug: input.slug });
      expect(writes).toHaveLength(2);
      expect(writes[0].answerStore).toBe('coordinator-v1');
      expect(writes[1]).not.toHaveProperty('answerStore');
    });

    it.each([
      ['an unrelated conflict', { refusal: 'Worker-canonical publication is already finalized.' }],
      ['a different status', { status: 503 }],
      ['a supplied store', { suppliedStore: true }],
      ['a published revision', { held: verifiedConfig('published') }],
      ['a different admin', { held: verifiedConfig(seedRevision, { adminAddress: '0x' + 'ef'.repeat(20) }) }],
      ['a different session', { held: verifiedConfig(seedRevision, { sessionId: '0x' + 'ef'.repeat(16) }) }],
      ['an existing store', { held: verifiedConfig(seedRevision, { answerStore: 'coordinator-v1' }) }],
    ] as const)('does not retry %s', async (_name, options) => {
      const { input, writes } = setup(options);
      await expect(persistAndVerifySessionWizardWorkerConfig(input)).rejects.toThrow('Worker config write failed');
      expect(writes).toHaveLength(1);
    });

    it('never falls back for a storage choice in the setup URL or for the final publication', async () => {
      for (const finalizePublication of [false, true]) {
        window.history.pushState({}, '', finalizePublication ? '/new' : '/new?answerStore=coordinator-v1');
        const { input, writes } = setup();
        await expect(persistAndVerifySessionWizardWorkerConfig({ ...input, finalizePublication })).rejects.toThrow(
          fixed,
        );
        expect(writes).toHaveLength(1);
      }
    });

    it('stops after one retry', async () => {
      const { input, writes } = setup({ secondRefusal: true });
      await expect(persistAndVerifySessionWizardWorkerConfig(input)).rejects.toThrow(fixed);
      expect(writes).toHaveLength(2);
    });
  });

  test('random question IDs are asked only of a Worker that keeps the choice, and never stop a save', async () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const calls: string[] = [];
    const written = (config: Record<string, unknown>, features: string[] | null) =>
      withStoredConfigKept({
        config: { sessionModeProfile: profile, ...config } as Record<string, unknown>,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) => {
          calls.push(String(url));
          return String(url).includes('/capabilities')
            ? jsonResponse(features ? 200 : 503, { features })
            : jsonResponse(404, { error: 'Session not found.' });
        },
      }).then((kept: Record<string, unknown>) => kept.questionIds);
    expect(await written({ questionIds: 'random' }, ['question_ids_random_v1'])).toBe('random');
    // A released Worker refuses a key it does not know, so it is sent none; nor is one that cannot be asked.
    expect(await written({ questionIds: 'random' }, ['context_cards_v1'])).toBeUndefined();
    expect(await written({ questionIds: 'random' }, null)).toBeUndefined();
    // A save that does not ask sends nothing and asks nothing.
    calls.length = 0;
    expect(await written({}, ['question_ids_random_v1'])).toBeUndefined();
    expect(calls.some((url) => url.includes('/capabilities'))).toBe(false);
  });

  it('keeps an explicit opt-out and never finalizes stale permission when capability reads fail', async () => {
    const save = (features: string[] | null, sessionDirectory: string) =>
      withStoredConfigKept({
        config: {
          sessionDirectory,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) =>
          String(url).includes('/capabilities')
            ? jsonResponse(features ? 200 : 503, { features })
            : jsonResponse(404, { error: 'Session not found.' }),
      });
    await expect(save(['session_directory_v1'], 'off')).resolves.toMatchObject({ sessionDirectory: 'off' });
    await expect(save(null, 'off')).rejects.toThrow();
    await expect(save([], 'listed')).rejects.toThrow();
    await expect(save([], 'off')).resolves.not.toHaveProperty('sessionDirectory');
  });

  it('the read-back of a save is not held to the kind of question ID, which only the Worker decides', async () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const config = {
      sessionModeProfile: profile,
      sessionName: 'Asked too late',
      agentInstructions: '',
      questionIds: 'random',
    };
    const identity = {
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      corsWorkerUrl: WORKER_ORIGIN,
    };
    const { questionIds: _dropped, ...held } = config;
    const posted: Array<Record<string, unknown>> = [];
    const fetchImpl = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/capabilities')) return jsonResponse(200, { features: ['question_ids_random_v1'] });
      if (init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)).config);
        return jsonResponse(200, { ok: true });
      }
      // The session already has questions, so its Worker left the key out of what it kept.
      return jsonResponse(200, { config: { ...held, ...identity } });
    });
    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config,
        signAdminAction: jest.fn(async () => ({ signature: '0xsigned' })),
        fetchImpl,
        finalizePublication: false,
        retryDelaysMs: [],
      }),
    ).resolves.toEqual(expect.objectContaining({ workerOrigin: WORKER_ORIGIN }));
    expect(posted).toEqual([expect.objectContaining({ questionIds: 'random' })]);
  });

  // As /new sends them: the analysis card's box starts ticked, and off is left out.
  const PAGE_DEFAULT = { analysisCardEnabled: true };
  // A session that exists, as the Worker shows it; one from before the card never saved either switch.
  const EXISTS = { sessionName: 'A session that exists', configRevision: 'config:earlier' };

  it('a session with no config yet is made as the page says, with the analysis card on where the Worker has it', async () => {
    expect(await kept(PAGE_DEFAULT, null)).toEqual({ analysisCardEnabled: true });
    expect(await kept({ ...PAGE_DEFAULT, contextCardsEnabled: true }, null)).toEqual({
      contextCardsEnabled: true,
      analysisCardEnabled: true,
    });
    // Unticked: off is the resting state, so nothing is sent.
    expect(await kept({}, null)).toEqual({});
    // A Worker without the card: the session is made without it, not refused.
    expect(await kept(PAGE_DEFAULT, null, ['worker_groups'])).toEqual({});
    // Nor is one that cannot be asked: the box is only ticked by default, so the session is still made.
    expect(await kept(PAGE_DEFAULT, null, null)).toEqual({});
    // Context cards were a choice made on the page, so a Worker too old for them, or unasked, stops the save.
    expect(await kept({ contextCardsEnabled: true }, null, ['analysis_card_v1'])).toMatch(
      /too old to keep Context cards/,
    );
    expect(await kept({ contextCardsEnabled: true }, null, null)).toMatch(/couldn't be checked for Context cards/);
  });

  it('never gives the analysis card to a session that exists and never saved it, though the box on /new is ticked', async () => {
    // The real case: every session from before the card. The box on /new always starts ticked.
    expect(await kept(PAGE_DEFAULT, EXISTS)).toEqual({});
    // Nor does a ticked box turn back on a card an admin turned off, or change one that is on.
    expect(await kept(PAGE_DEFAULT, { ...EXISTS, analysisCardEnabled: false })).toEqual({ analysisCardEnabled: false });
    expect(await kept(PAGE_DEFAULT, { ...EXISTS, analysisCardEnabled: true })).toEqual({ analysisCardEnabled: true });
    // What the session holds it could already take, so no Worker is asked what it has.
    expect(await kept(PAGE_DEFAULT, { ...EXISTS, analysisCardEnabled: true }, null)).toEqual({
      analysisCardEnabled: true,
    });
    // Unticking is a choice: the card is turned off where the session holds the switch.
    expect(await kept({}, { ...EXISTS, analysisCardEnabled: true })).toEqual({ analysisCardEnabled: false });
    expect(await kept({}, { ...EXISTS, analysisCardEnabled: false })).toEqual({ analysisCardEnabled: false });
    expect(await kept({}, EXISTS)).toEqual({});
  });

  it('keeps the Context cards a session has when the page leaves them unticked, and follows a tick', async () => {
    // Unticked is where the box starts: it says nothing, so cards an admin turned on in Settings stay on.
    expect(await kept({}, { ...EXISTS, contextCardsEnabled: true })).toEqual({ contextCardsEnabled: true });
    expect(await kept({}, { ...EXISTS, contextCardsEnabled: false })).toEqual({ contextCardsEnabled: false });
    // Ticking is a choice, sent where the Worker keeps cards.
    expect(await kept({ contextCardsEnabled: true }, { ...EXISTS, contextCardsEnabled: false })).toEqual({
      contextCardsEnabled: true,
    });
    expect(await kept({ contextCardsEnabled: true }, EXISTS, ['worker_groups'])).toMatch(
      /too old to keep Context cards/,
    );
  });

  it('settles OpenRouter’s zero-data-retention choice against the uses and the Worker', async () => {
    const router = { provider: 'openrouter', model: 'z-ai/glm-5.3' };
    const openai = { provider: 'openai', model: 'gpt-6.1-sol' };
    const zdr = (ai: Record<string, unknown>, features: string[] | null = ['openrouter_zdr_v1']) =>
      withStoredConfigKept({
        config: {
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          googleSignInEnabled: true,
          ai,
        } as Record<string, unknown>,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) =>
          String(url).includes('/capabilities')
            ? features
              ? jsonResponse(200, { features })
              : jsonResponse(503, {})
            : jsonResponse(404, { error: 'Session not found.' }),
      }).then(
        (config: Record<string, unknown>) => {
          const sent = config.ai as Record<string, unknown>;
          return 'openrouterZdr' in sent ? sent.openrouterZdr : 'no key';
        },
        (error: Error) => error.message,
      );
    // No use on OpenRouter: the choice is left out, so an unseen "off" can't outlive a change of provider.
    expect(await zdr({ models: { fast: openai, thinking: openai }, openrouterZdr: 'off' })).toBe('no key');
    expect(await zdr({ models: { fast: openai, thinking: openai }, openrouterZdr: 'only' }, null)).toBe('no key');
    // On OpenRouter, the Session Agent's own model included, it is sent to a Worker that applies it.
    expect(await zdr({ models: { fast: router, thinking: openai }, openrouterZdr: 'only' })).toBe('only');
    expect(
      await zdr({ models: { fast: openai, thinking: openai, 'session-agent': router }, openrouterZdr: 'off' }),
    ).toBe('off');
    // "only" is a promise: a Worker too old to keep it, or one that can't be asked, stops the save.
    expect(await zdr({ models: { fast: router, thinking: router }, openrouterZdr: 'only' }, ['worker_groups'])).toMatch(
      /too old to keep OpenRouter to zero-data-retention providers/,
    );
    expect(await zdr({ models: { fast: router, thinking: router }, openrouterZdr: 'only' }, null)).toMatch(
      /couldn't be checked for the zero-data-retention choice/,
    );
    // "off" promises nothing, and a page that states nothing leaves the Worker's own default.
    expect(await zdr({ models: { fast: router, thinking: router }, openrouterZdr: 'off' }, ['worker_groups'])).toBe(
      'off',
    );
    expect(await zdr({ models: { fast: router, thinking: router } }, ['worker_groups'])).toBe('no key');
  });

  it('keeps research off or stops for an update before saving to an older Worker', async () => {
    const config = {
      ...baseConfig(),
      interviewMode: { ...baseConfig().interviewMode, researchEnabled: false, shareDraftChangesByDefault: false },
    };
    const start = (features: string[] | null, retry = false) =>
      withStoredConfigKept({
        config,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) =>
          String(url).includes('/capabilities')
            ? features
              ? jsonResponse(200, { features })
              : jsonResponse(503, {})
            : retry
              ? jsonResponse(200, { config: EXISTS })
              : jsonResponse(404, {}),
      });
    for (const retry of [false, true]) {
      await expect(start(['answer_store_coordinator_v1'], retry)).rejects.toThrow(/Update the Worker to 0\.9\.68/i);
      await expect(start(null, retry)).rejects.toThrow(/couldn't be reached/i);
      await expect(start(['interview_research_v1'], retry)).resolves.toMatchObject({
        interviewMode: { researchEnabled: false, shareDraftChangesByDefault: false },
      });
    }
  });

  it('sends the Google sign-in choice where the page states one, and keeps what a session holds', async () => {
    const google = (
      page: Record<string, unknown>,
      stored: Record<string, unknown> | null,
      features: string[] | null = ['google_sign_in_switch_v1'],
    ) =>
      withStoredConfigKept({
        config: {
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          ...page,
        } as Record<string, unknown>,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) => {
          if (String(url).includes('/capabilities')) {
            return features ? jsonResponse(200, { features }) : jsonResponse(503, {});
          }
          return stored ? jsonResponse(200, { config: stored }) : jsonResponse(404, { error: 'Session not found.' });
        },
      }).then(
        (config: Record<string, unknown>) => ('googleSignInEnabled' in config ? config.googleSignInEnabled : 'no key'),
        (error: Error) => error.message,
      );
    // A box never moved says nothing. A new session, and one that never saved the switch, is sent no key, so
    // any Worker takes the save; a session that holds the switch is sent it back as it is, and the Worker's
    // answer then matches what was sent.
    expect(await google({}, null, null)).toBe('no key');
    expect(await google({}, EXISTS, null)).toBe('no key');
    expect(await google({}, { ...EXISTS, googleSignInEnabled: false }, null)).toBe(false);
    expect(await google({}, { ...EXISTS, googleSignInEnabled: true }, null)).toBe(true);
    // Ticked again is a choice made on the page: it turns a session that holds the switch back on, and a
    // session that holds none is still sent no key.
    expect(await google({ googleSignInEnabled: true }, { ...EXISTS, googleSignInEnabled: false }, null)).toBe(true);
    expect(await google({ googleSignInEnabled: true }, EXISTS, null)).toBe('no key');
    expect(await google({ googleSignInEnabled: true }, null, null)).toBe('no key');
    // Unticked is a choice made on the page: sent where the Worker keeps it, and the save stops where it can't.
    expect(await google({ googleSignInEnabled: false }, null)).toBe(false);
    expect(await google({ googleSignInEnabled: false }, EXISTS)).toBe(false);
    expect(await google({ googleSignInEnabled: false }, null, ['manual_input_v1'])).toBe(
      'This Session Worker is too old to leave out Google sign-in. Tick Offer Google sign-in under Access and identity, or update the Worker, then try again.',
    );
    expect(await google({ googleSignInEnabled: false }, null, null)).toBe(
      "The Session Worker couldn't be checked for the Google sign-in choice, so the settings weren't saved. Try again.",
    );
  });

  it('sends Manual input only when ticked, to a Worker that takes it, and keeps what a session holds', async () => {
    const manual = (
      page: Record<string, unknown>,
      stored: Record<string, unknown> | null,
      features: string[] | null = ['manual_input_v1'],
    ) => {
      const asked: string[] = [];
      return withStoredConfigKept({
        config: {
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          ...page,
        } as Record<string, unknown>,
        workerOrigin: WORKER_ORIGIN,
        slug: 'worker-session',
        fetchImpl: async (url: RequestInfo | URL) => {
          asked.push(new URL(String(url)).pathname);
          if (String(url).includes('/capabilities')) {
            return features ? jsonResponse(200, { features }) : jsonResponse(503, {});
          }
          return stored ? jsonResponse(200, { config: stored }) : jsonResponse(404, { error: 'Session not found.' });
        },
      }).then(
        (config: Record<string, unknown>) => ({
          sent: 'manualInputEnabled' in config ? config.manualInputEnabled : 'no key',
          askedWhatItHas: asked.includes('/capabilities'),
        }),
        (error: Error) => error.message,
      );
    };
    // Unticked, where the box starts: no key is sent and the Worker is not asked what it has.
    expect(await manual({}, null, null)).toEqual({ sent: 'no key', askedWhatItHas: false });
    expect(await manual({}, EXISTS, null)).toEqual({ sent: 'no key', askedWhatItHas: false });
    // Ticked is a choice made on the page: sent where the Worker takes it, and the save stops where it can't.
    expect(await manual({ manualInputEnabled: true }, null)).toEqual({ sent: true, askedWhatItHas: true });
    expect(await manual({ manualInputEnabled: true }, null, ['context_cards_v1'])).toBe(
      'This Session Worker is too old for Manual input. Untick Manual input under Participation, or update the Worker, then try again.',
    );
    expect(await manual({ manualInputEnabled: true }, null, null)).toBe(
      "The Session Worker couldn't be checked for Manual input, so the settings weren't saved. Try again.",
    );
    expect(await manual({ manualInputEnabled: true }, EXISTS, ['worker_groups'])).toMatch(/too old for Manual input/);
    expect(await manual({ manualInputEnabled: true }, { ...EXISTS, manualInputEnabled: false })).toMatchObject({
      sent: true,
    });
    // A session that exists keeps what an admin set in Settings: the unticked box on /new says nothing.
    expect(await manual({}, { ...EXISTS, manualInputEnabled: true }, null)).toMatchObject({ sent: true });
    expect(await manual({}, { ...EXISTS, manualInputEnabled: false }, null)).toMatchObject({ sent: false });
  });

  it('makes a session with Manual input on and reads it back, and writes nothing to a Worker too old for it', async () => {
    const persist = (features: string[]) => {
      let stored: Record<string, unknown> | null = null;
      const fetchImpl = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).includes('/capabilities')) return jsonResponse(200, { features });
        if (init?.method !== 'POST') return stored ? jsonResponse(200, { config: stored }) : jsonResponse(404, {});
        stored = JSON.parse(String(init.body)).config;
        return jsonResponse(200, { ok: true });
      });
      const saved = persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), manualInputEnabled: true },
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        retryDelaysMs: [],
      });
      return { saved, written: () => stored };
    };
    const takes = persist(['manual_input_v1']);
    await expect(takes.saved).resolves.toMatchObject({ publicConfig: { manualInputEnabled: true } });
    expect(takes.written()).toHaveProperty('manualInputEnabled', true);
    const older = persist(['context_cards_v1']);
    await expect(older.saved).rejects.toThrow('too old for Manual input');
    expect(older.written()).toBeNull();
  });

  it('reads back what it kept or turned off, with the same revision on a retry', async () => {
    const withoutCards = ({
      contextCardsEnabled: _cards,
      analysisCardEnabled: _card,
      ...rest
    }: Record<string, unknown>) => rest;
    const persist = (fetchImpl: SessionWizardWorkerConfigFetchPort) =>
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: withoutCards(baseConfig()),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        retryDelaysMs: [],
      });
    // An earlier attempt stored both on; the page now has both boxes unticked.
    const has = createWorkerFetch(async () =>
      jsonResponse(200, {
        config: verifiedConfig('earlier', { contextCardsEnabled: true, analysisCardEnabled: true }),
      }),
    );
    const first = await persist(has.fetchImpl);
    expect(has.written()).toMatchObject({ contextCardsEnabled: true, analysisCardEnabled: false });
    expect(first.publicConfig).toMatchObject({ contextCardsEnabled: true, analysisCardEnabled: false });
    // What was sent is what is stored now, so a retry signs the revision the first write claimed.
    const second = await persist(has.fetchImpl);
    expect(second.configRevision).toBe(first.configRevision);
    // A Worker whose config never had either setting is not sent it.
    const lacks = createWorkerFetch(async () => jsonResponse(200, { config: withoutCards(verifiedConfig('earlier')) }));
    await persist(lacks.fetchImpl);
    expect(lacks.written()).not.toHaveProperty('contextCardsEnabled');
    expect(lacks.written()).not.toHaveProperty('analysisCardEnabled');
  });

  // Older Workers refuse the field, and none of them has stored it.
  it.each([
    ['has none', async () => jsonResponse(200, { config: withoutInstructions(verifiedConfig('earlier')) })],
    ['is not found', async () => jsonResponse(404, { error: 'Session not found.' })],
  ])('leaves instructions for AI agents out when the stored config %s', async (_label, firstRead) => {
    const worker = createWorkerFetch(firstRead);

    await persistWithoutInstructions(worker.fetchImpl);

    expect(worker.written()).not.toHaveProperty('agentInstructions');
  });

  // An unread config may hold instructions the admin removed, and a retry must sign the same revision.
  it.each([
    ['cannot be reached', async (): Promise<Response> => Promise.reject(new Error('offline')), "couldn't be reached"],
    ['answers 503', async () => jsonResponse(503, { error: 'Unavailable.' }), "couldn't be read (503)"],
  ])('stops before signing when the stored config %s', async (_label, firstRead, message) => {
    const worker = createWorkerFetch(firstRead);
    const signAdminAction = jest.fn(async (_input: SessionWizardWorkerConfigSignInput) => ({
      signature: '0xsigned',
    }));

    await expect(persistWithoutInstructions(worker.fetchImpl, signAdminAction)).rejects.toThrow(message);

    expect(signAdminAction).not.toHaveBeenCalled();
    expect(worker.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries a stale successful read until the requested config revision is visible', async () => {
    const sleep = jest.fn(async (_delayMs: number) => undefined);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { config: verifiedConfig('stale-revision') }))
      .mockResolvedValueOnce(jsonResponse(200, { config: verifiedConfig('revision-2') }));

    const result = await persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: baseConfig(),
      signAdminAction: async () => ({ signature: '0xsigned' }),
      fetchImpl,
      configRevision: 'revision-2',
      sleep,
      retryDelaysMs: [25],
    });

    expect(sleep).toHaveBeenCalledWith(25);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(result.configRevision).toBe('revision-2');
  });

  it('retries every transient post-write read status until the committed config becomes visible', async () => {
    const sleep = jest.fn(async () => undefined);
    const transientStatuses = [404, 408, 425, 429, 500, 502, 503, 504, 520, 599];
    const fetchImpl = jest.fn().mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    transientStatuses.forEach((status) => {
      fetchImpl.mockResolvedValueOnce(jsonResponse(status, { error: `transient-${status}` }));
    });
    fetchImpl.mockResolvedValueOnce(jsonResponse(200, { config: verifiedConfig('revision-transient') }));

    const result = await persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: baseConfig(),
      signAdminAction: async () => ({ signature: '0xsigned' }),
      fetchImpl,
      configRevision: 'revision-transient',
      sleep,
      retryDelaysMs: transientStatuses.map(() => 0),
    });

    expect(result.publicConfig).toEqual(verifiedConfig('revision-transient'));
    expect(sleep).toHaveBeenCalledTimes(transientStatuses.length);
    expect(fetchImpl).toHaveBeenCalledTimes(transientStatuses.length + 2);
  });

  it('retries a post-write GET transport exception without replaying the POST', async () => {
    const sleep = jest.fn(async () => undefined);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(200, { config: verifiedConfig('revision-network-retry') }));

    const result = await persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: baseConfig(),
      signAdminAction: async () => ({ signature: '0xsigned' }),
      fetchImpl,
      configRevision: 'revision-network-retry',
      sleep,
      retryDelaysMs: [0],
    });

    expect(result.configRevision).toBe('revision-network-retry');
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('fails closed when the matching revision exposes a different nested public config', async () => {
    const sleep = jest.fn(async () => undefined);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: verifiedConfig('revision-wrong-model', {
            ai: { models: { fast: { provider: 'openai', model: 'wrong-model' } } },
          }),
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-wrong-model',
        sleep,
        retryDelaysMs: [0],
      }),
    ).rejects.toThrow(/public config mismatch at "config\.ai\.models\.fast\.model"/i);
    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('checks the AI effort a Worker that merges ai shows, and only the models an older Worker shows', async () => {
    const ai = { models: baseConfig().ai.models, reasoningEffort: 'low', taskReasoningEffort: { generate: 'medium' } };
    const persist = (readbackAi: unknown, readbackExtras: Record<string, unknown>) =>
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), ai },
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl: jest
          .fn()
          .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
          .mockResolvedValueOnce(
            jsonResponse(200, { config: verifiedConfig('revision-ai', { ai: readbackAi, ...readbackExtras }) }),
          ),
        configRevision: 'revision-ai',
        retryDelaysMs: [],
      });

    await expect(persist(ai, { setConfigMergesAi: true })).resolves.toEqual(
      expect.objectContaining({ configRevision: 'revision-ai' }),
    );
    await expect(persist({ ...ai, reasoningEffort: 'high' }, { setConfigMergesAi: true })).rejects.toThrow(
      /public config mismatch at "config\.ai\.reasoningEffort"/i,
    );
    await expect(persist({ models: ai.models }, { setConfigMergesAi: true })).rejects.toThrow(
      /config\.ai" \(missing reasoningEffort, taskReasoningEffort\)/i,
    );
    // An older Worker shows only ai.models and has no merges-ai field.
    await expect(persist({ models: ai.models }, {})).resolves.toEqual(
      expect.objectContaining({ configRevision: 'revision-ai' }),
    );
  });

  it('fails closed when the matching revision contains an unexpected nested public field', async () => {
    const fetchImpl = jest
      .fn()
      // The stored config read that keeps a Settings-set AI limit; a new session has none.
      .mockResolvedValueOnce(jsonResponse(404, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: verifiedConfig('revision-extra-limit', { limits: { perWalletPerDay: 1 } }),
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), limits: {} },
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-extra-limit',
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(/public config mismatch at "config\.limits"/i);
  });

  it('names the fields a read-back object lacks or adds', async () => {
    const readback = verifiedConfig('revision-field-names', { limits: { perWalletPerDay: 1 } });
    delete (readback as Record<string, unknown>).appearance;
    const fetchImpl = jest
      .fn()
      // The stored config read that keeps a Settings-set AI limit; a new session has none.
      .mockResolvedValueOnce(jsonResponse(404, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { config: readback }));

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), limits: {} },
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-field-names',
        retryDelaysMs: [],
      }),
    ).rejects.toThrow('Worker config verification failed: public config mismatch at "config" (missing appearance).');
  });

  it('accepts the matching server publication marker while exactly verifying expected nested fields', async () => {
    const revision = 'revision-server-marker';
    const limits = { perWalletPerDay: 2 };
    const fetchImpl = jest
      .fn()
      // The stored config read that keeps a Settings-set AI limit; a new session has none.
      .mockResolvedValueOnce(jsonResponse(404, {}))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: verifiedConfig(revision, {
            limits,
            workerCanonicalPublicationRevision: revision,
          }),
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: { ...baseConfig(), limits },
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: revision,
        retryDelaysMs: [],
      }),
    ).resolves.toEqual(expect.objectContaining({ configRevision: revision }));
  });

  it('rejects a server publication marker that does not match the requested revision', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: verifiedConfig('revision-marker-mismatch', {
            workerCanonicalPublicationRevision: 'different-revision',
          }),
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-marker-mismatch',
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(/publication revision mismatch/i);
  });

  it('ignores fields the Worker manages or advertises on every read', async () => {
    const revision = 'revision-worker-managed';
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: verifiedConfig(revision, {
            authzEpoch: 3,
            workerCanonicalPublicationRevision: revision,
            responseFieldEncryption: { version: 1 },
            setConfigMergesAi: true,
            riskMatrix: true,
            corsWorkerUrl: `${WORKER_ORIGIN.toUpperCase()}/`,
          }),
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: revision,
        retryDelaysMs: [],
      }),
    ).resolves.toEqual(expect.objectContaining({ configRevision: revision }));
  });

  it('ignores a staged config revision until publication claims its own', async () => {
    const stagedReadback = verifiedConfig('deploy-attempt-revision', {
      responseFieldEncryption: { mode: 'none', version: 0 },
    });
    const fetchImpl = jest.fn(async (_url: unknown, init?: RequestInit) =>
      init?.method === 'POST' ? jsonResponse(200, { ok: true }) : jsonResponse(200, { config: stagedReadback }),
    );
    const input = {
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: baseConfig(),
      signAdminAction: async () => ({ signature: '0xsigned' }),
      fetchImpl,
      retryDelaysMs: [],
    };

    await expect(persistAndVerifySessionWizardWorkerConfig({ ...input, finalizePublication: false })).resolves.toEqual(
      expect.objectContaining({ workerOrigin: WORKER_ORIGIN, configRevision: '' }),
    );
    await expect(
      persistAndVerifySessionWizardWorkerConfig({ ...input, configRevision: 'publication-revision' }),
    ).rejects.toThrow(/timed out waiting for worker config revision "publication-revision"/i);
  });

  it('recognizes a publication that committed before an edit, and only for this session', async () => {
    const finalizedWrite = () => jsonResponse(409, { error: 'Worker-canonical publication is already finalized.' });
    const publishWith = (readback: Record<string, unknown>) =>
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl: jest
          .fn()
          .mockResolvedValueOnce(finalizedWrite())
          .mockResolvedValueOnce(jsonResponse(200, { config: readback })),
        retryDelaysMs: [],
      });

    await expect(publishWith(verifiedConfig('earlier-revision'))).rejects.toMatchObject({
      message: 'This session is already published. Its earlier settings are live; later edits were not applied.',
      workerCanonicalAlreadyPublished: true,
    });
    await expect(
      publishWith(verifiedConfig('earlier-revision', { adminAddress: '0x2222222222222222222222222222222222222222' })),
    ).rejects.toThrow('Worker config write failed (409): Worker-canonical publication is already finalized.');
  });

  it('signs the exact non-secret Lit descriptor fields for a worker-canonical Lit session', async () => {
    const litCredentials = {
      litApiBase: 'https://api2.chipotle.litprotocol.com',
      litGroupId: 'group_123',
      litPkpId: 'pkp_123',
      litActionCid: 'bafy123',
    };
    const signAdminAction = jest.fn(async (_input: SessionWizardWorkerConfigSignInput) => ({
      signature: '0xsigned',
    }));
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { config: verifiedConfig('revision-lit') }));

    await persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config: {
        ...baseConfig(),
        litCredentials,
      },
      signAdminAction,
      fetchImpl,
      configRevision: 'revision-lit',
      retryDelaysMs: [],
    });

    expect(signAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          config: expect.objectContaining({ litCredentials }),
        }),
      }),
    );
  });

  it('composes an explicit-Lit worker payload through signed persistence while config and public verification stay RPC-free', async () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.encryption = { mode: 'lit' };
    sessionModeProfile.evm.registryChainId = 11155420;
    sessionModeProfile.storage.payloadAccessControl = {
      ...sessionModeProfile.storage.payloadAccessControl!,
      encryption: 'lit',
    };
    const config = buildSessionWizardWorkerConfigPayload({
      slug: 'worker-session',
      draft: {
        sessionName: 'Worker Lit Session',
        networkChainId: 11155420,
        sessionModeProfile,
      },
      deployPayload: {
        rpcUrl: 'https://rpc.example.test',
        rpcUrlsByChainId: { 11155420: ['https://rpc.example.test'] },
      },
      workerSecrets: {
        litApiBase: 'https://api2.chipotle.litprotocol.com',
        litGroupId: 'group_123',
        litPkpId: 'pkp_123',
        litActionCid: 'bafy123',
      },
      account: ADMIN_ADDRESS,
      sessionId: SESSION_ID,
      workerUrl: WORKER_ORIGIN,
    });
    let persistedPublicConfig: Record<string, unknown> = {};
    const signAdminAction = jest.fn(async (input) => {
      const { litCredentials: _privateDescriptor, ...publicConfig } = input.body.config;
      persistedPublicConfig = publicConfig;
      return { signature: '0xsigned' };
    });
    const fetchImpl = jest.fn(async (url, init) => {
      if (String(url).includes('/capabilities'))
        return jsonResponse(200, { features: ['analysis_card_v1', 'interview_research_v1'] });
      return init?.method === 'POST'
        ? jsonResponse(200, { ok: true })
        : jsonResponse(200, { config: persistedPublicConfig });
    });

    const result = await persistAndVerifySessionWizardWorkerConfig({
      workerUrl: WORKER_ORIGIN,
      slug: 'worker-session',
      sessionId: SESSION_ID,
      adminAddress: ADMIN_ADDRESS,
      config,
      signAdminAction,
      fetchImpl,
      configRevision: 'revision-lit-rpc',
      retryDelaysMs: [],
    });

    const signedConfig = signAdminAction.mock.calls[0][0].body.config;
    expect(signedConfig).not.toHaveProperty('rpcUrl');
    expect(signedConfig).not.toHaveProperty('rpcUrlsByChainId');
    expect(signedConfig).toEqual(expect.objectContaining({ networkChainId: 11155420 }));
    expect(result.publicConfig).not.toHaveProperty('rpcUrl');
    expect(result.publicConfig).not.toHaveProperty('rpcUrlsByChainId');
  });

  it.each([
    ['slug', { slug: 'different-session' }],
    ['session id', { sessionId: '0xffeeddccbbaa99887766554433221100' }],
    ['zero session id', { sessionId: '0x00000000000000000000000000000000' }],
    [
      'authority profile',
      {
        sessionModeProfile: {
          ...baseConfig().sessionModeProfile,
          authority: { mode: 'evm_registry_canonical' },
        },
      },
    ],
    ['worker origin', { corsWorkerUrl: 'https://different-worker.example.test' }],
  ])('fails closed on a verified-read %s mismatch', async (_label, overrides) => {
    const sleep = jest.fn(async () => undefined);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, { config: verifiedConfig('revision-3', overrides) }));

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-3',
        sleep,
        retryDelaysMs: [1, 2],
      }),
    ).rejects.toThrow(/verification failed/i);

    expect(sleep).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('times out after bounded stale-revision retries', async () => {
    const sleep = jest.fn(async () => undefined);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValue(jsonResponse(200, { config: verifiedConfig('stale-revision') }));

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-timeout',
        sleep,
        retryDelaysMs: [10, 20],
      }),
    ).rejects.toThrow(/timed out/i);

    expect(sleep.mock.calls).toEqual([[10], [20]]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['write', 500, { error: 'write failed' }],
    ['read', 403, { error: 'read forbidden' }],
  ])('fails closed on a non-2xx %s response', async (phase, status, body) => {
    const fetchImpl =
      phase === 'write'
        ? jest.fn().mockResolvedValueOnce(jsonResponse(status, body))
        : jest
            .fn()
            .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
            .mockResolvedValueOnce(jsonResponse(status, body));

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-4',
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(new RegExp(`${phase} failed`, 'i'));
  });

  it.each([
    ['Cloudflare token', { cloudflareApiToken: 'cloudflare-secret' }],
    ['AI provider key', { ai: { anthropicKey: 'ai-secret' } }],
    ['Arweave JWK', { storage: { arweaveJwk: 'arweave-secret' } }],
    ['Lit credential', { litCredentials: { litUsageApiKey: 'lit-secret' } }],
    ['Lit account credential', { litCredentials: { litAccountApiKey: 'lit-secret' } }],
    ['generic Lit API key', { litCredentials: { apiKey: 'lit-secret' } }],
    ['generic Lit token', { litCredentials: { token: 'lit-secret' } }],
    ['unknown Lit descriptor field', { litCredentials: { litNetwork: 'datil' } }],
    ['nested Lit secret alias', { litCredentials: { metadata: { clientSecret: 'lit-secret' } } }],
    ['credential-bearing Lit API base', { litCredentials: { litApiBase: CREDENTIALED_LIT_API_BASE } }],
    ['RPC config', { rpcUrlsByChainId: { '1': ['https://rpc-key.example'] } }],
    ['faucet config', { faucet: { privateKey: 'faucet-secret' } }],
  ])('rejects a secret-bearing %s before signing or persistence', async (_label, secretConfig) => {
    const signAdminAction = jest.fn();
    const fetchImpl = jest.fn();

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: {
          ...baseConfig(),
          ...secretConfig,
        },
        signAdminAction,
        fetchImpl,
        configRevision: 'revision-secret',
      }),
    ).rejects.toThrow(/secret-bearing worker config field/i);

    expect(signAdminAction).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a verified response that exposes a redacted secret field', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: {
            ...verifiedConfig('revision-public'),
            openaiKey: 'unexpected-secret',
          },
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-public',
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(/secret-bearing worker config field/i);
  });

  it('rejects a verified public response that exposes even a non-secret Lit descriptor', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          config: {
            ...verifiedConfig('revision-public-lit'),
            litCredentials: {
              litApiBase: 'https://api2.chipotle.litprotocol.com',
              litActionCid: 'bafy123',
            },
          },
        }),
      );

    await expect(
      persistAndVerifySessionWizardWorkerConfig({
        workerUrl: WORKER_ORIGIN,
        slug: 'worker-session',
        sessionId: SESSION_ID,
        adminAddress: ADMIN_ADDRESS,
        config: baseConfig(),
        signAdminAction: async () => ({ signature: '0xsigned' }),
        fetchImpl,
        configRevision: 'revision-public-lit',
        retryDelaysMs: [],
      }),
    ).rejects.toThrow(/public worker config response exposed litCredentials/i);
  });
});
