import {
  buildSessionWorkerBootstrapUrl,
  describeWorkerSessionBootstrapError,
  fetchWorkerCanonicalSessionBootstrap,
  findSecretLikeSessionWorkerBootstrapPath,
  normalizeWorkerCanonicalSessionIdHex,
  parseSessionWorkerDiscoveryOrigin,
  parseSessionWorkerDiscoveryQuery,
  resolveWorkerCanonicalSessionIdHex,
  validateWorkerCanonicalSessionBootstrap,
  WorkerSessionBootstrapRequestError,
} from './sessionWorkerDiscovery';
import { forgetGroupReadHeader, isKnownPrivateSession, saveGroupReadHeader } from '../worker/workerGroupReadProof';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from './sessionModeProfile';

const SESSION_ID = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const buildPayload = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  sessionSlug: 'session-a',
  config: {
    slug: 'session-a',
    sessionId: SESSION_ID,
    configRevision: 'revision-a',
    corsWorkerUrl: 'https://session-a.example.workers.dev',
    sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    workerAuthority: { participantScopes: ['ai', 'storage'] },
    ...overrides,
  },
});

describe('sessionWorkerDiscovery origin validation', () => {
  it('normalizes HTTPS origins without accepting path state', () => {
    expect(parseSessionWorkerDiscoveryOrigin('https://Worker.Example.COM:443/', { environment: 'production' })).toBe(
      'https://worker.example.com',
    );
    expect(parseSessionWorkerDiscoveryOrigin('https://8.8.8.8:8443', { environment: 'production' })).toBe(
      'https://8.8.8.8:8443',
    );
    expect(parseSessionWorkerDiscoveryOrigin('https://[2001:4860:4860::8888]', { environment: 'production' })).toBe(
      'https://[2001:4860:4860::8888]',
    );
  });

  it('accepts exactly one worker discovery query value', () => {
    expect(
      parseSessionWorkerDiscoveryQuery('?view=questions&worker=https%3A%2F%2Fworker.example.com', {
        environment: 'production',
      }),
    ).toBe('https://worker.example.com');
    expect(parseSessionWorkerDiscoveryQuery('?view=questions', { environment: 'production' })).toBe('');
    expect(() =>
      parseSessionWorkerDiscoveryQuery('?worker=&worker=https%3A%2F%2Fworker.example.com', {
        environment: 'production',
      }),
    ).toThrow(/exactly once/);
    expect(() => parseSessionWorkerDiscoveryQuery('?worker=', { environment: 'production' })).toThrow(/exactly once/);
  });

  it.each([
    'not-a-url',
    'ftp://worker.example.test',
    'https://user:password@127.0.0.1',
    'https://worker.example.test/path',
    'https://worker.example.test/%2e%2e',
    'https://worker.example.test?session=a',
    'https://worker.example.test/#fragment',
    'https://worker.example.test\\@127.0.0.1',
    ' http://localhost:8787',
  ])('rejects malformed or non-origin query value %s', (value) => {
    expect(() => parseSessionWorkerDiscoveryOrigin(value, { environment: 'production' })).toThrow();
  });

  it('allows HTTP loopback only outside production', () => {
    expect(parseSessionWorkerDiscoveryOrigin('http://localhost:8787', { environment: 'development' })).toBe(
      'http://localhost:8787',
    );
    expect(parseSessionWorkerDiscoveryOrigin('http://127.0.0.1:8787', { environment: 'test' })).toBe(
      'http://127.0.0.1:8787',
    );
    expect(parseSessionWorkerDiscoveryOrigin('http://[::1]:8787', { environment: 'test' })).toBe('http://[::1]:8787');
    expect(() => parseSessionWorkerDiscoveryOrigin('http://example.com', { environment: 'development' })).toThrow(
      /HTTPS/,
    );
    expect(() => parseSessionWorkerDiscoveryOrigin('http://localhost:8787', { environment: 'production' })).toThrow();
    expect(() => parseSessionWorkerDiscoveryOrigin('http://localhost:8787', { environment: 'Production' })).toThrow();
    expect(() => parseSessionWorkerDiscoveryOrigin('https://127.0.0.1', { environment: 'production' })).toThrow();
  });

  it('rejects malformed or conflicting canonical session ID aliases', () => {
    expect(resolveWorkerCanonicalSessionIdHex({ sessionId: SESSION_ID })).toBe(SESSION_ID);
    expect(resolveWorkerCanonicalSessionIdHex({ sessionIdHex: SESSION_ID })).toBe(SESSION_ID);
    expect(
      resolveWorkerCanonicalSessionIdHex({
        sessionId: SESSION_ID,
        sessionIdHex: SESSION_ID.toUpperCase(),
      }),
    ).toBe(SESSION_ID);
    expect(resolveWorkerCanonicalSessionIdHex({ sessionId: 'malformed', sessionIdHex: SESSION_ID })).toBe('');
    expect(resolveWorkerCanonicalSessionIdHex({ sessionId: SESSION_ID, sessionIdHex: 'malformed' })).toBe('');
    expect(
      resolveWorkerCanonicalSessionIdHex({
        sessionId: SESSION_ID,
        sessionIdHex: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      }),
    ).toBe('');
  });

  it.each([
    'https://0.0.0.0',
    'https://10.0.0.1',
    'https://100.64.0.1',
    'https://127.1',
    'https://0177.0.0.1',
    'https://0x7f000001',
    'https://2130706433',
    'https://168.63.129.16',
    'https://169.254.169.254',
    'https://172.16.0.1',
    'https://192.0.2.1',
    'https://192.168.1.1',
    'https://198.18.0.1',
    'https://198.51.100.1',
    'https://203.0.113.1',
    'https://224.0.0.1',
    'https://255.255.255.255',
    'https://[::]',
    'https://[::1]',
    'https://[::ffff:7f00:1]',
    'https://[::ffff:192.168.1.1]',
    'https://[fc00::1]',
    'https://[fe80::1]',
    'https://[ff02::1]',
    'https://[2001:db8::1]',
    'https://[2002:7f00:1::]',
    'https://metadata.google.internal',
    'https://instance-data.ec2.internal',
    'https://service.local',
    'https://single-label-host',
  ])('rejects private, loopback, link-local, reserved, or metadata target %s', (value) => {
    expect(() => parseSessionWorkerDiscoveryOrigin(value, { environment: 'production' })).toThrow(
      /local, private, or reserved/,
    );
  });
});

describe('sessionWorkerDiscovery bootstrap validation', () => {
  it('accepts an exact, secret-free worker-canonical response', () => {
    expect(
      validateWorkerCanonicalSessionBootstrap(buildPayload(), {
        expectedSlug: 'session-a',
        workerOrigin: 'https://session-a.example.workers.dev',
        environment: 'production',
      }),
    ).toEqual(
      expect.objectContaining({
        configRevision: 'revision-a',
        sessionId: SESSION_ID,
        sessionSlug: 'session-a',
        workerOrigin: 'https://session-a.example.workers.dev',
      }),
    );
  });

  it('rejects a schema-only or malformed profile before accepting canonical readback', () => {
    const schemaOnly = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    schemaOnly.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    schemaOnly.authority.mode = 'worker_with_public_anchor';
    schemaOnly.evm.registryChainId = 11155420;

    for (const sessionModeProfile of [schemaOnly, { profileVersion: 1, authority: { mode: 'worker_canonical' } }]) {
      expect(() =>
        validateWorkerCanonicalSessionBootstrap(buildPayload({ sessionModeProfile }), {
          expectedSlug: 'session-a',
          workerOrigin: 'https://session-a.example.workers.dev',
          environment: 'production',
        }),
      ).toThrow(/unsupported worker-canonical profile/i);
    }
  });

  it('canonicalizes UUID session identity to bytes16 hex and rejects conflicting identity fields', () => {
    const uuid = '3b241101-e2bb-4255-8caf-4136c566a962';
    expect(
      validateWorkerCanonicalSessionBootstrap(buildPayload({ sessionId: uuid }), {
        expectedSlug: 'session-a',
        workerOrigin: 'https://session-a.example.workers.dev',
        environment: 'production',
      }).sessionId,
    ).toBe('0x3b241101e2bb42558caf4136c566a962');
    expect(() =>
      validateWorkerCanonicalSessionBootstrap(
        buildPayload({ sessionId: uuid, sessionIdHex: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }),
        {
          expectedSlug: 'session-a',
          workerOrigin: 'https://session-a.example.workers.dev',
          environment: 'production',
        },
      ),
    ).toThrow(/conflicting session IDs/);
  });

  it('opens only the session a session list names, in either ID form', () => {
    const validate = (payload: unknown, expectedSessionId?: string) =>
      validateWorkerCanonicalSessionBootstrap(payload, {
        expectedSlug: 'session-a',
        workerOrigin: 'https://session-a.example.workers.dev',
        expectedSessionId,
        environment: 'production',
      });
    expect(validate(buildPayload(), SESSION_ID).sessionId).toBe(SESSION_ID);
    expect(
      validate(buildPayload({ sessionId: SESSION_ID.toUpperCase().replace('0X', '0x') }), SESSION_ID).sessionId,
    ).toBe(SESSION_ID);
    expect(() => validate(buildPayload(), '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')).toThrow(
      'Worker bootstrap session ID does not match the requested session.',
    );
    // A malformed expected ID matches nothing.
    expect(() => validate(buildPayload(), 'not-an-id')).toThrow(/session ID does not match/);
    expect(() => validate(buildPayload(), '')).toThrow(/session ID does not match/);
  });

  it('normalizes only non-zero bytes16 or UUID session identities', () => {
    expect(normalizeWorkerCanonicalSessionIdHex(SESSION_ID)).toBe(SESSION_ID);
    expect(normalizeWorkerCanonicalSessionIdHex('3b241101-e2bb-4255-8caf-4136c566a962')).toBe(
      '0x3b241101e2bb42558caf4136c566a962',
    );
    expect(normalizeWorkerCanonicalSessionIdHex('00000000-0000-0000-0000-000000000000')).toBe('');
    expect(normalizeWorkerCanonicalSessionIdHex('not-an-id')).toBe('');
  });

  it.each([
    ['envelope slug', { sessionSlug: 'session-b' }],
    ['config slug', { config: { ...buildPayload().config, slug: 'session-b' } }],
    ['session id', { config: { ...buildPayload().config, sessionId: 'not-an-id' } }],
    ['revision', { config: { ...buildPayload().config, configRevision: '' } }],
    ['oversized revision', { config: { ...buildPayload().config, configRevision: 'a'.repeat(129) } }],
    [
      'authority',
      {
        config: {
          ...buildPayload().config,
          sessionModeProfile: { authority: { mode: 'evm_registry_canonical' } },
        },
      },
    ],
    ['worker origin', { config: { ...buildPayload().config, corsWorkerUrl: 'https://other.example.workers.dev' } }],
  ])('rejects invalid %s', (_label, patch) => {
    expect(() =>
      validateWorkerCanonicalSessionBootstrap(
        { ...buildPayload(), ...patch },
        {
          expectedSlug: 'session-a',
          workerOrigin: 'https://session-a.example.workers.dev',
          environment: 'production',
        },
      ),
    ).toThrow();
  });

  it.each([
    ['secrets', { openaiKey: 'secret' }],
    ['storage.cloudflare.apiToken', { storage: { cloudflare: { apiToken: 'secret' } } }],
    ['storage.cloudflare.apiTokenPreview', { storage: { cloudflare: { apiTokenPreview: 'secret' } } }],
    ['items.0.litCredentials', { items: [{ litCredentials: { group: 'secret' } }] }],
    ['rpcUrlsByChainId', { rpcUrlsByChainId: { 1: ['https://rpc.example'] } }],
    ['faucet', { faucet: { enabled: false } }],
  ])('rejects recursive secret-like field %s', (_label, secretPatch) => {
    expect(findSecretLikeSessionWorkerBootstrapPath(secretPatch)).not.toBe('');
    expect(() =>
      validateWorkerCanonicalSessionBootstrap(buildPayload(secretPatch), {
        expectedSlug: 'session-a',
        workerOrigin: 'https://session-a.example.workers.dev',
        environment: 'production',
      }),
    ).toThrow(/secret-like field/);
  });

  it('rejects secret-like response-envelope fields outside config', () => {
    expect(() =>
      validateWorkerCanonicalSessionBootstrap(
        { ...buildPayload(), accessToken: 'must-not-be-accepted' },
        {
          expectedSlug: 'session-a',
          workerOrigin: 'https://session-a.example.workers.dev',
          environment: 'production',
        },
      ),
    ).toThrow(/response\.accessToken/);
  });

  it('keeps worker-envelope keyProvider and public AI model config valid', () => {
    expect(
      findSecretLikeSessionWorkerBootstrapPath({
        sessionModeProfile: { encryption: { keyProvider: 'worker_secret' } },
        storageProfile: {
          cloudflare: {
            credentialSource: 'worker_secret_or_cloudflare_binding',
            exposesWorkerToken: false,
          },
        },
        ai: { models: { fast: { provider: 'openai', model: 'gpt-5' } } },
      }),
    ).toBe('');
  });
});

describe('sessionWorkerDiscovery bootstrap fetch', () => {
  it('keeps the exported bootstrap URL builder on the same origin and slug validation boundary', () => {
    expect(
      buildSessionWorkerBootstrapUrl('https://worker.example.test/', 'session-a', { environment: 'production' }),
    ).toBe('https://worker.example.test/session-config?slug=session-a');
    expect(() =>
      buildSessionWorkerBootstrapUrl('https://127.0.0.1', 'session-a', { environment: 'production' }),
    ).toThrow();
    expect(() =>
      buildSessionWorkerBootstrapUrl('https://worker.example.test', '../session-a', { environment: 'production' }),
    ).toThrow();
  });

  it('uses an origin-scoped, credentialless, no-redirect request with exact slug in query and header', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(JSON.stringify(buildPayload()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

    const result = await fetchWorkerCanonicalSessionBootstrap({
      fetchImpl,
      sessionSlug: 'session-a',
      workerQueryValue: 'https://session-a.example.workers.dev/',
      environment: 'production',
    });

    expect(buildSessionWorkerBootstrapUrl(result.workerOrigin, result.sessionSlug)).toBe(
      'https://session-a.example.workers.dev/session-config?slug=session-a',
    );
    expect(fetchImpl as jest.Mock).toHaveBeenCalledWith(
      'https://session-a.example.workers.dev/session-config?slug=session-a',
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        mode: 'cors',
        referrerPolicy: 'no-referrer',
        headers: {
          Accept: 'application/json',
          'X-Session-Slug': 'session-a',
        },
      }),
    );
    expect(result.sessionId).toBe(SESSION_ID);
  });

  it('sends a private session’s invite proof held for that Worker and session, and nothing for another', async () => {
    const header = `rxc:0x${'ab'.repeat(65)}`;
    const worker = 'https://session-a.example.workers.dev';
    saveGroupReadHeader({ workerUrl: worker, sessionSlug: 'session-a', sessionId: SESSION_ID, header });
    // Proofs for the same session on another Worker, and for another session on this one, are never sent here.
    const otherWorker = 'https://session-b.example.workers.dev';
    const decoy = `rxc:0x${'cd'.repeat(65)}`;
    saveGroupReadHeader({ workerUrl: otherWorker, sessionSlug: 'session-a', sessionId: SESSION_ID, header: decoy });
    saveGroupReadHeader({ workerUrl: worker, sessionSlug: 'session-b', sessionId: SESSION_ID, header: decoy });
    const respond = async () =>
      new Response(JSON.stringify(buildPayload()), { status: 200, headers: { 'Content-Type': 'application/json' } });
    try {
      const fetchImpl = jest.fn(respond);
      await fetchWorkerCanonicalSessionBootstrap({
        fetchImpl,
        sessionSlug: 'session-a',
        workerQueryValue: `${worker}/`,
        environment: 'production',
      });
      expect(jest.mocked(fetchImpl as unknown as typeof fetch).mock.calls[0][1]?.headers).toEqual({
        Accept: 'application/json',
        'X-Session-Slug': 'session-a',
        'X-CE-Group-Invite': header,
      });
    } finally {
      forgetGroupReadHeader(worker, 'session-a');
      forgetGroupReadHeader(otherWorker, 'session-a');
      forgetGroupReadHeader(worker, 'session-b');
    }
  });

  it('knows a session private only once its Worker answers with a private shell', async () => {
    const reply = (payload: unknown) =>
      new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const load = (worker: string, payload: unknown) =>
      fetchWorkerCanonicalSessionBootstrap({
        fetchImpl: jest.fn().mockResolvedValue(reply(payload)) as unknown as typeof fetch,
        sessionSlug: 'session-a',
        workerQueryValue: worker,
        environment: 'production',
      });
    const open = 'https://session-a.example.workers.dev';
    await load(open, buildPayload());
    expect(isKnownPrivateSession(open, 'session-a')).toBe(false);
    await load(open, { ...buildPayload(), privateSession: 'invite_required' });
    expect(isKnownPrivateSession(open, 'session-a')).toBe(true);
  });

  it('forgets only a session sign-in explicitly rejected by the same Worker after access changes', async () => {
    const rejected = jest.fn();
    const check = (signedIn?: boolean) => {
      const reply = (accepted?: boolean) =>
        new Response(
          JSON.stringify({
            ...buildPayload(),
            privateSession: 'invite_required',
            signedIn: accepted,
          }),
          { status: 200 },
        );
      return fetchWorkerCanonicalSessionBootstrap({
        sessionSlug: 'session-a',
        workerQueryValue: 'https://session-a.example.workers.dev',
        fetchImpl: jest.fn().mockResolvedValueOnce(reply(false)).mockResolvedValueOnce(reply(signedIn)),
        memberToken: () => 'held-session',
        onRejectedToken: rejected,
      });
    };
    await check(true);
    await check();
    expect(rejected).not.toHaveBeenCalled();
    await check(false);
    expect(rejected).toHaveBeenCalledTimes(1);
    expect(rejected).toHaveBeenCalledWith('held-session');
  });

  it('marks a private session’s shell, and asks again with this tab’s sign-in only then', async () => {
    const worker = 'https://session-a.example.workers.dev';
    const shell = { ...buildPayload(), privateSession: 'invite_required' };
    const reply = (payload: unknown) =>
      new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const load = (fetchImpl: jest.Mock, memberToken?: (origin: string, slug: string) => string) =>
      fetchWorkerCanonicalSessionBootstrap({
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sessionSlug: 'session-a',
        workerQueryValue: worker,
        environment: 'production',
        memberToken,
      });

    // A member: the shell, then the full config for the sign-in.
    const member = jest.fn().mockResolvedValueOnce(reply(shell)).mockResolvedValueOnce(reply(buildPayload()));
    const memberToken = jest.fn((_origin: string, _slug: string) => 'member-token');
    const authorizationOf = (call: number) =>
      (member.mock.calls[call] as [string, RequestInit])[1].headers as Record<string, string | undefined>;
    const admitted = await load(member, memberToken);
    expect(admitted.config.privateSession).toBeUndefined();
    expect(memberToken).toHaveBeenCalledWith(worker, 'session-a');
    expect(authorizationOf(0).Authorization).toBeUndefined();
    expect(authorizationOf(1).Authorization).toBe('Bearer member-token');

    // Signed out: the shell, marked, from one request.
    const signedOut = jest.fn().mockResolvedValue(reply(shell));
    expect((await load(signedOut, () => '')).config.privateSession).toBe('invite_required');
    expect(signedOut).toHaveBeenCalledTimes(1);

    // A refused proof says so; an unknown reason still shows only the way in.
    const refused = jest.fn().mockResolvedValue(reply({ ...shell, privateSession: 'invite_invalid' }));
    expect((await load(refused)).config.privateSession).toBe('invite_invalid');
    const unknown = jest.fn().mockResolvedValue(reply({ ...shell, privateSession: 'something_new' }));
    expect((await load(unknown)).config.privateSession).toBe('invite_required');

    // Any other session never sends the sign-in to its config.
    const open = jest.fn().mockResolvedValue(reply(buildPayload()));
    const unused = jest.fn((_origin: string, _slug: string) => 'member-token');
    expect((await load(open, unused)).config.privateSession).toBeUndefined();
    expect(open).toHaveBeenCalledTimes(1);
    expect(unused).not.toHaveBeenCalled();
  });

  it('fails before fetch for unsafe origins and rejects HTTP or JSON failures', async () => {
    const unusedFetch = jest.fn();
    await expect(
      fetchWorkerCanonicalSessionBootstrap({
        fetchImpl: unusedFetch,
        sessionSlug: 'session-a',
        workerQueryValue: 'https://127.0.0.1',
        environment: 'production',
      }),
    ).rejects.toThrow();
    expect(unusedFetch).not.toHaveBeenCalled();

    await expect(
      fetchWorkerCanonicalSessionBootstrap({
        fetchImpl: jest.fn(async () => new Response('no', { status: 404 })),
        sessionSlug: 'session-a',
        workerQueryValue: 'https://session-a.example.workers.dev',
        environment: 'production',
      }),
    ).rejects.toThrow(/status 404/);

    await expect(
      fetchWorkerCanonicalSessionBootstrap({
        fetchImpl: jest.fn(async () => new Response('not-json', { status: 200 })),
        sessionSlug: 'session-a',
        workerQueryValue: 'https://session-a.example.workers.dev',
        environment: 'production',
      }),
    ).rejects.toThrow(/valid JSON/);
  });

  it('marks every server failure retryable while keeping client failures permanent', async () => {
    const request = (status: number) =>
      fetchWorkerCanonicalSessionBootstrap({
        fetchImpl: jest.fn(async () => new Response('no', { status })),
        sessionSlug: 'session-a',
        workerQueryValue: 'https://session-a.example.workers.dev',
        environment: 'production',
      });

    for (const status of [404, 408, 425, 429, 500, 503, 598, 599]) {
      const transient = await request(status).catch((error) => error);
      expect(transient).toBeInstanceOf(WorkerSessionBootstrapRequestError);
      expect(transient).toMatchObject({
        name: 'WorkerSessionBootstrapRequestError',
        retryable: true,
        status,
      });
    }
    for (const status of [400, 401, 403, 409]) {
      const permanent = await request(status).catch((error) => error);
      expect(permanent).toBeInstanceOf(WorkerSessionBootstrapRequestError);
      expect(permanent).toMatchObject({
        name: 'WorkerSessionBootstrapRequestError',
        retryable: false,
        status,
      });
    }
  });

  it('classifies CORS, reachability, missing config, and identity mismatch without exposing raw responses', async () => {
    const corsFetch = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const corsError = await fetchWorkerCanonicalSessionBootstrap({
      fetchImpl: corsFetch,
      sessionSlug: 'session-a',
      workerQueryValue: 'https://session-a.example.workers.dev',
      environment: 'production',
    }).catch((error) => error);
    expect(describeWorkerSessionBootstrapError(corsError)).toEqual(
      expect.objectContaining({ kind: 'cors', title: 'Browser origin not allowed', canRetry: true }),
    );

    const unreachableFetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const unreachableError = await fetchWorkerCanonicalSessionBootstrap({
      fetchImpl: unreachableFetch,
      sessionSlug: 'session-a',
      workerQueryValue: 'https://session-a.example.workers.dev',
      environment: 'production',
    }).catch((error) => error);
    expect(describeWorkerSessionBootstrapError(unreachableError)).toEqual(
      expect.objectContaining({ kind: 'unreachable', title: 'Session Worker unreachable', canRetry: true }),
    );

    const missingError = await fetchWorkerCanonicalSessionBootstrap({
      fetchImpl: jest.fn(async () => new Response('missing', { status: 404 })),
      sessionSlug: 'session-a',
      workerQueryValue: 'https://session-a.example.workers.dev',
      environment: 'production',
    }).catch((error) => error);
    expect(describeWorkerSessionBootstrapError(missingError)).toEqual(
      expect.objectContaining({ kind: 'missing_config', title: 'Canonical Worker config missing', canRetry: true }),
    );

    const identityError = await fetchWorkerCanonicalSessionBootstrap({
      fetchImpl: jest.fn(
        async () =>
          new Response(JSON.stringify({ ...buildPayload(), sessionSlug: 'other-session' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
      sessionSlug: 'session-a',
      workerQueryValue: 'https://session-a.example.workers.dev',
      environment: 'production',
    }).catch((error) => error);
    expect(describeWorkerSessionBootstrapError(identityError)).toEqual(
      expect.objectContaining({ kind: 'identity_mismatch', title: 'Worker identity mismatch', canRetry: false }),
    );

    const otherSessionError = await fetchWorkerCanonicalSessionBootstrap({
      fetchImpl: jest.fn(
        async () =>
          new Response(JSON.stringify(buildPayload()), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
      sessionSlug: 'session-a',
      workerQueryValue: 'https://session-a.example.workers.dev',
      expectedSessionId: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      environment: 'production',
    }).catch((error) => error);
    expect(describeWorkerSessionBootstrapError(otherSessionError)).toEqual(
      expect.objectContaining({ kind: 'identity_mismatch', title: 'Worker identity mismatch', canRetry: false }),
    );
  });
});
