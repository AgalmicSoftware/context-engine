import {
  broadcastRuntime,
  fixtureString,
  fetchRuntime,
  mockFetch,
  fetchInit,
  presentFixture,
  loadStore,
  type FetchFixture,
  type ResponseFixture,
  type StoreFixture,
  type WalletRequest,
} from './worker.testUtils';
import {
  buildSiweMessage,
  buildSignedAdminActionAuth,
  buildSignedBootstrapAdminAuth,
  clearAllWorkerSessionTokens,
  __test__workerAuthTokenCache,
  fetchWorkerWithAuth,
  getCachedWorkerSessionToken,
  getWorkerAuthHeaders,
  getWorkerSessionToken,
  hasCachedWorkerSessionToken,
  isWorkerSignInNeededError,
  subscribeWorkerSessionToken,
  normalizeWorkerUrl,
  noteWorkerAccessChanged,
} from './workerAuth.js';
import { forgetGroupReadHeader, saveGroupReadHeader } from './workerGroupReadProof';
import { isSignInRequestFailure } from './coordinatorRetry';
import { getCorsProxyUrlOrThrow } from './corsProxy.js';
import { invalidateClientAuthGeneration } from '../session/clientAuthGeneration';
import {
  AGENT_LINK_PROVIDER,
  forgetAgentLinkAccount,
  holdAgentLinkAccount,
  setAgentLinkRenewer,
} from '../session/agentLinkAccount';
import {
  markWorkerCanonicalSessionBootstrapVerified,
  upsertWorkerCanonicalSessionBootstrap,
} from '../session/sessionWorkerConfigCache.js';

const TEST_ADDRESS = '0x00000000000000000000000000000000000000aa';
const AUTH_STATE_BUSY = 'Authorization state coordination is unavailable.';
const NEXT_TEST_ADDRESS = '0x00000000000000000000000000000000000000bb';
const CANONICAL_SESSION_ID = '0x1234567890abcdef1234567890abcdef';
const NEXT_CANONICAL_SESSION_ID = '0xfedcba0987654321fedcba0987654321';

const mockSignMessage = jest.fn(async () => '0xsigned');
jest.mock('ethers', () => {
  class MockWeb3Provider {
    provider: unknown;
    constructor(provider: unknown) {
      this.provider = provider;
    }

    getSigner(address?: string) {
      return {
        getAddress: jest.fn(async () => address || TEST_ADDRESS),
        signMessage: mockSignMessage,
      };
    }
  }

  return {
    ethers: {
      providers: {
        Web3Provider: MockWeb3Provider,
      },
      utils: {
        keccak256: jest.fn(() => `0x${'ab'.repeat(32)}`),
        toUtf8Bytes: jest.fn((value) => value),
        verifyTypedData: jest.fn(() => TEST_ADDRESS),
      },
    },
  };
});

jest.mock('../../store.js', () => ({
  __esModule: true,
  default: {
    getState: jest.fn(() => ({
      profile: {
        account: TEST_ADDRESS,
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    })),
    subscribe: jest.fn(() => () => {}),
  },
}));

jest.mock('./corsProxy.js', () => ({
  getCorsProxyUrlOrThrow: jest.fn(async () => 'https://worker.example'),
}));

jest.mock('../../variables/appConfig.js', () => ({
  USE_ONCHAIN_SESSION_REGISTRY: true,
}));

jest.mock('../session/sessionRegistryReader.js', () => ({
  getRegistrySessionConfig: jest.fn(() => null),
}));

const defaultProviderRequest = async ({ method }: WalletRequest) => {
  if (method === 'eth_accounts') return [TEST_ADDRESS];
  if (method === 'eth_requestAccounts') return [TEST_ADDRESS];
  if (method === 'eth_signTypedData_v4') return '0xtyped-signed';
  return [];
};
const mockProviderRequest = jest.fn(defaultProviderRequest);

jest.mock('../crypto/cryptography.js', () => ({
  cryptoUtils: {
    _getProvider: jest.fn(() => ({
      request: mockProviderRequest,
    })),
  },
}));

jest.mock('../urlUtils.js', () => ({
  ensureHttpUrl: jest.fn((url) => url),
}));

jest.mock('../session/sessionNaming.js', () => {
  const actual = jest.requireActual<typeof import('../session/sessionNaming.js')>('../session/sessionNaming.js');
  return {
    ...actual,
    resolveActiveSessionSlug: jest.fn(() => ''),
  };
});

jest.mock('../logging.js', () => ({
  createLogger: () => ({ log: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

const jsonResp = (status: number, payload: unknown = {}): ResponseFixture => {
  const bodyText = JSON.stringify(payload);
  const buildResponse = (): ResponseFixture => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => bodyText,
    clone: () => buildResponse(),
  });
  return buildResponse();
};

const flushPromises = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

beforeEach(() => {
  clearAllWorkerSessionTokens();
});

describe('workerAuth normalizeWorkerUrl', () => {
  it('strips known endpoint suffixes to recover worker base URL', () => {
    expect(normalizeWorkerUrl('https://worker.example/arweave/upload')).toBe('https://worker.example');
    expect(normalizeWorkerUrl('https://worker.example/auth/nonce')).toBe('https://worker.example');
    expect(normalizeWorkerUrl('https://worker.example/admin/secret-presence')).toBe('https://worker.example');
    expect(normalizeWorkerUrl('https://worker.example/admin/lit-chipotle-provision')).toBe('https://worker.example');
    expect(normalizeWorkerUrl('https://worker.example/lit/chipotle-action')).toBe('https://worker.example');
  });

  it('preserves non-endpoint path prefixes', () => {
    expect(normalizeWorkerUrl('https://worker.example/custom-prefix/auth/nonce')).toBe(
      'https://worker.example/custom-prefix',
    );
    expect(normalizeWorkerUrl('https://worker.example/custom-prefix')).toBe('https://worker.example/custom-prefix');
  });

  it('auto-prefixes protocol-less worker hosts before auth paths', () => {
    const { ensureHttpUrl } = jest.requireMock<{
      ensureHttpUrl: jest.MockedFunction<typeof import('../urlUtils').ensureHttpUrl>;
    }>('../urlUtils.js');
    ensureHttpUrl.mockImplementationOnce((value: unknown) => `https://${value}`);

    expect(normalizeWorkerUrl('worker.example/auth/login')).toBe('https://worker.example');
  });

  it('rejects relative worker URLs instead of treating them as auth bases', () => {
    expect(normalizeWorkerUrl('/relative/auth/nonce')).toBe('');
  });
});

describe('workerAuth token cache envelopes', () => {
  it('purges legacy persisted bearer entries when the cache module initializes', () => {
    const cacheKey = `ce:workerToken:v1:https://worker.example:edge:${TEST_ADDRESS}`;
    localStorage.setItem(
      cacheKey,
      JSON.stringify({
        token: 'persisted-worker-token',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    );

    jest.isolateModules(() => {
      require('./workerAuthTokenCache.js');
    });

    expect(localStorage.getItem(cacheKey)).toBeNull();
  });

  it('normalizes scoped v1 token envelopes', () => {
    const envelope = __test__workerAuthTokenCache.buildTokenCacheEnvelope({
      token: 'token-1',
      exp: 4600,
      workerUrl: 'https://worker.example/auth/login',
      sessionSlug: 'edge',
      address: TEST_ADDRESS,
      issuedAt: 1000,
    });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://worker.example',
        sessionSlug: 'edge',
        address: TEST_ADDRESS,
        nowSeconds: 1200,
        skewSeconds: 30,
      }),
    ).toEqual(
      expect.objectContaining({
        ok: true,
        token: 'token-1',
        expiresAt: 4600,
        issuedAt: 1000,
      }),
    );
  });

  it('rejects scoped token envelopes that target a different worker/session/address', () => {
    const envelope = __test__workerAuthTokenCache.buildTokenCacheEnvelope({
      token: 'token-1',
      exp: 4600,
      workerUrl: 'https://worker.example',
      sessionId: CANONICAL_SESSION_ID,
      sessionSlug: 'edge',
      address: TEST_ADDRESS,
      issuedAt: 1000,
    });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://other-worker.example',
        sessionId: CANONICAL_SESSION_ID,
        sessionSlug: 'edge',
        address: TEST_ADDRESS,
        nowSeconds: 1200,
      }),
    ).toEqual({ ok: false, status: 'scope-mismatch' });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://worker.example',
        sessionId: CANONICAL_SESSION_ID,
        sessionSlug: 'other-session',
        address: TEST_ADDRESS,
        nowSeconds: 1200,
      }),
    ).toEqual({ ok: false, status: 'scope-mismatch' });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://worker.example',
        sessionId: CANONICAL_SESSION_ID,
        sessionSlug: 'edge',
        address: NEXT_TEST_ADDRESS,
        nowSeconds: 1200,
      }),
    ).toEqual({ ok: false, status: 'scope-mismatch' });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://worker.example',
        sessionId: NEXT_CANONICAL_SESSION_ID,
        sessionSlug: 'edge',
        address: TEST_ADDRESS,
        nowSeconds: 1200,
      }),
    ).toEqual({ ok: false, status: 'scope-mismatch' });
  });

  it('rejects unscoped token records, even unexpired ones with no expected scope', () => {
    const unscoped = { token: 'unscoped-token', exp: 4600, expiresAt: 4600 };

    expect(__test__workerAuthTokenCache.normalizeTokenCacheEntry(unscoped, { nowSeconds: 1200 })).toEqual({
      ok: false,
      status: 'unsupported-version',
    });
    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(
        { ...unscoped, v: '1', sessionSlug: 'edge' },
        { sessionSlug: 'edge', nowSeconds: 1200 },
      ),
    ).toEqual({ ok: false, status: 'unsupported-version' });
  });

  it('rejects scoped v1 token envelopes with excessive cache lifetimes', () => {
    const envelope = __test__workerAuthTokenCache.buildTokenCacheEnvelope({
      token: 'token-1',
      exp: 1000 + 25 * 60 * 60,
      workerUrl: 'https://worker.example',
      sessionSlug: 'edge',
      address: TEST_ADDRESS,
      issuedAt: 1000,
    });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://worker.example',
        sessionSlug: 'edge',
        address: TEST_ADDRESS,
        nowSeconds: 1200,
      }),
    ).toEqual({ ok: false, status: 'ttl-too-long' });

    expect(
      __test__workerAuthTokenCache.normalizeTokenCacheEntry(envelope, {
        workerUrl: 'https://worker.example',
        sessionSlug: 'edge',
        address: TEST_ADDRESS,
        nowSeconds: 1200,
        maxTtlSeconds: 26 * 60 * 60,
      }),
    ).toEqual(
      expect.objectContaining({
        ok: true,
        token: 'token-1',
      }),
    );
  });
});

describe('workerAuth canonical session resolution', () => {
  const originalFetch = fetchRuntime.fetch;
  const authContext = {
    account: TEST_ADDRESS,
    providerLike: 'wagmi',
    chainId: 84532,
  };

  beforeEach(() => {
    const mockStore = loadStore();
    mockStore.getState.mockReturnValue({
      profile: {
        account: TEST_ADDRESS,
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    });
    mockProviderRequest.mockClear();
    mockProviderRequest.mockImplementation(defaultProviderRequest);
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    jest.clearAllMocks();
  });

  afterEach(() => {
    fetchRuntime.fetch = originalFetch;
  });

  it('passes canonical general-session context into cors proxy lookup when sessionConfig supplies the alias', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

    const token = await getWorkerSessionToken({
      sessionConfig: { slug: 'general', corsWorkerUrl: 'https://worker.example' },
      context: authContext,
    });

    expect(token).toBe('token-1');
    const signedLogin = mockFetch().mock.calls.find(([url]) => String(url).endsWith('/auth/login'));
    expect(JSON.parse(String(presentFixture(presentFixture(signedLogin)[1]).body)).message).toContain(
      '\nResources:\n- https://worker.example\n- urn:context-engine:session:',
    );
    expect(getCorsProxyUrlOrThrow).toHaveBeenCalledWith({
      sessionSlug: '',
      sessionConfig: { slug: 'general', corsWorkerUrl: 'https://worker.example' },
      context: authContext,
      allowDemoFallback: false,
    });

    const nonceBody = JSON.parse(String(fetchInit(0).body));
    expect(nonceBody.sessionSlug).toBe('');
  });

  it('logs into an unregistered worker-canonical session using the freshly verified route config', async () => {
    const workerOrigin = 'https://unregistered-worker.example.com';
    const sessionId = CANONICAL_SESSION_ID;
    const workerConfig = {
      slug: 'unregistered-worker',
      sessionId,
      corsWorkerUrl: workerOrigin,
      sessionModeProfile: { authority: { mode: 'worker_canonical' } },
    };
    upsertWorkerCanonicalSessionBootstrap({
      slug: workerConfig.slug,
      sessionIdHex: sessionId,
      workerOrigin,
      config: workerConfig,
    });
    expect(
      markWorkerCanonicalSessionBootstrapVerified({
        slug: workerConfig.slug,
        sessionIdHex: sessionId,
        workerOrigin,
      }),
    ).toBe(true);
    window.history.replaceState({}, '', `/session/unregistered-worker?worker=${encodeURIComponent(workerOrigin)}`);
    jest.mocked(getCorsProxyUrlOrThrow).mockResolvedValueOnce(workerOrigin);
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(200, {
          nonce: 'worker-nonce',
          sessionSlug: workerConfig.slug,
          sessionId,
        }),
      )
      .mockResolvedValueOnce(
        jsonResp(200, {
          token: 'worker-token',
          exp: Math.floor(Date.now() / 1000) + 3600,
          sessionSlug: workerConfig.slug,
          sessionId,
        }),
      );

    await expect(getWorkerSessionToken({ sessionSlug: 'unregistered-worker', context: authContext })).resolves.toBe(
      'worker-token',
    );

    expect(getCorsProxyUrlOrThrow).toHaveBeenCalledWith({
      sessionSlug: 'unregistered-worker',
      sessionConfig: workerConfig,
      context: authContext,
      allowDemoFallback: false,
    });
    expect(mockFetch().mock.calls.map(([url]) => url)).toEqual([
      `${workerOrigin}/auth/nonce`,
      `${workerOrigin}/auth/login`,
    ]);
    expect(JSON.parse(String(fetchInit(0).body))).toEqual(
      expect.objectContaining({
        sessionSlug: 'unregistered-worker',
        sessionId,
      }),
    );
    expect(JSON.parse(String(fetchInit(1).body))).toEqual(
      expect.objectContaining({
        sessionSlug: 'unregistered-worker',
        sessionId,
      }),
    );
  });

  it.each(['nonce', 'login'])(
    'marks a lost /auth/%s request, so nothing sends the whole call again',
    async (lostStep) => {
      const workerOrigin = `https://lost-${lostStep}-worker.example.com`;
      const sessionId = CANONICAL_SESSION_ID;
      const slug = `lost-${lostStep}`;
      const workerConfig = {
        slug,
        sessionId,
        corsWorkerUrl: workerOrigin,
        sessionModeProfile: { authority: { mode: 'worker_canonical' } },
      };
      upsertWorkerCanonicalSessionBootstrap({ slug, sessionIdHex: sessionId, workerOrigin, config: workerConfig });
      markWorkerCanonicalSessionBootstrapVerified({ slug, sessionIdHex: sessionId, workerOrigin });
      window.history.replaceState({}, '', `/session/${slug}?worker=${encodeURIComponent(workerOrigin)}`);
      jest.mocked(getCorsProxyUrlOrThrow).mockResolvedValueOnce(workerOrigin);
      const lost = new TypeError('Load failed');
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>();
      if (lostStep === 'login') {
        mockFetch().mockResolvedValueOnce(jsonResp(200, { nonce: 'worker-nonce', sessionSlug: slug, sessionId }));
      }
      mockFetch().mockRejectedValueOnce(lost);

      await expect(getWorkerSessionToken({ sessionSlug: slug, context: authContext })).rejects.toBe(lost);

      expect(isSignInRequestFailure(lost)).toBe(true);
      expect(String(presentFixture(mockFetch().mock.calls.at(-1))[0])).toBe(`${workerOrigin}/auth/${lostStep}`);
    },
  );

  it('rejects a worker-canonical nonce response for a different exact session identity', async () => {
    const sessionConfig = {
      slug: 'edge',
      sessionId: CANONICAL_SESSION_ID,
      corsWorkerUrl: 'https://worker.example',
      sessionModeProfile: { authority: { mode: 'worker_canonical' } },
    };
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>().mockResolvedValueOnce(
      jsonResp(200, {
        nonce: 'worker-nonce',
        sessionSlug: 'edge',
        sessionId: NEXT_CANONICAL_SESSION_ID,
      }),
    );

    await expect(
      getWorkerSessionToken({
        sessionConfig,
        workerUrl: sessionConfig.corsWorkerUrl,
        context: authContext,
      }),
    ).rejects.toThrow('Worker nonce returned a different canonical session identity.');

    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('fails before auth requests when a worker-canonical session lacks an exact session ID', async () => {
    const sessionConfig = {
      slug: 'edge',
      corsWorkerUrl: 'https://worker.example',
      sessionModeProfile: { authority: { mode: 'worker_canonical' } },
    };
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>();

    await expect(
      getWorkerSessionToken({
        sessionConfig,
        workerUrl: sessionConfig.corsWorkerUrl,
        context: authContext,
      }),
    ).rejects.toThrow('Worker-canonical authentication requires an exact session identity.');

    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
  });

  it('rejects a worker-canonical login response for a different exact session slug', async () => {
    const sessionConfig = {
      slug: 'edge',
      sessionId: CANONICAL_SESSION_ID,
      corsWorkerUrl: 'https://worker.example',
      sessionModeProfile: { authority: { mode: 'worker_canonical' } },
    };
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(200, {
          nonce: 'worker-nonce',
          sessionSlug: 'edge',
          sessionId: CANONICAL_SESSION_ID,
        }),
      )
      .mockResolvedValueOnce(
        jsonResp(200, {
          token: 'worker-token',
          exp: Math.floor(Date.now() / 1000) + 3600,
          sessionSlug: 'other-session',
          sessionId: CANONICAL_SESSION_ID,
        }),
      );

    await expect(
      getWorkerSessionToken({
        sessionConfig,
        workerUrl: sessionConfig.corsWorkerUrl,
        context: authContext,
      }),
    ).rejects.toThrow('Worker login returned a different canonical session slug.');

    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);
  });

  it('preserves registry-session auth without imposing the Worker-canonical response envelope', async () => {
    const sessionConfig = {
      slug: 'registry-session',
      sessionIdHex: CANONICAL_SESSION_ID,
      corsWorkerUrl: 'https://worker.example',
      sessionModeProfile: { authority: { mode: 'evm_registry_canonical' } },
    };
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'registry-nonce' }))
      .mockResolvedValueOnce(
        jsonResp(200, {
          token: 'registry-token',
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      );

    await expect(
      getWorkerSessionToken({
        sessionConfig,
        workerUrl: sessionConfig.corsWorkerUrl,
        context: authContext,
      }),
    ).resolves.toBe('registry-token');

    expect(JSON.parse(String(fetchInit(0).body))).not.toHaveProperty('sessionId');
    expect(JSON.parse(String(fetchInit(1).body))).not.toHaveProperty('sessionId');
  });

  it.each([
    // The nonce check itself was busy, so the nonce may be spent.
    ['a Worker that marks it unsafe to resend', { error: AUTH_STATE_BUSY, retryable: false }],
    ['an older Worker', { error: AUTH_STATE_BUSY }],
    ['an older Worker busy before the nonce check', {}],
    ['a Worker that marks it, under any sentence', { error: 'Sign-in is busy.', retryable: false }],
  ])(
    'signs in through a busy session coordinator on %s, starting a busy sign-in over with a new nonce',
    async (_label, mark) => {
      const busy = (extra = {}) =>
        jsonResp(503, { error: 'Session config coordination is unavailable; retry.', ...extra });
      mockSignMessage.mockClear();
      fetchRuntime.fetch = jest
        .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
        // A busy nonce request as the Worker sends it: safe to send again, under its own sentence.
        .mockResolvedValueOnce(busy({ error: AUTH_STATE_BUSY, retryable: true }))
        .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
        .mockResolvedValueOnce(busy(mark))
        .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-2' }))
        .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

      await expect(
        getWorkerSessionToken({
          sessionConfig: { slug: 'busy-session', corsWorkerUrl: 'https://worker.example' },
          context: authContext,
        }),
      ).resolves.toBe('token-1');
      expect(mockFetch().mock.calls.map(([url]) => String(url).split('/').pop())).toEqual([
        'nonce',
        'nonce',
        'login',
        'nonce',
        'login',
      ]);
      // The busy login's nonce may be spent: the second login signs the new one.
      expect(JSON.parse(String(fetchInit(4).body)).message).toContain('nonce-2');
      expect(mockSignMessage).toHaveBeenCalledTimes(2);
    },
  );

  it('starts a busy sign-in over only once, then says the session is busy', async () => {
    const busyLogin = () => jsonResp(503, { error: AUTH_STATE_BUSY, retryable: false });
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(busyLogin())
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-2' }))
      .mockResolvedValueOnce(busyLogin());

    await expect(
      getWorkerSessionToken({
        sessionConfig: { slug: 'busy-session', corsWorkerUrl: 'https://worker.example' },
        context: authContext,
      }),
    ).rejects.toThrow('The session is busy. Try signing in again in a moment.');
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
  });

  it('notifies pending invitations when an agent-linked account renews through its passkey', async () => {
    const workerUrl = 'https://worker.example';
    const sessionSlug = 'salon';
    const options = {
      sessionConfig: { slug: sessionSlug, sessionIdHex: CANONICAL_SESSION_ID },
      workerUrl,
      context: { account: TEST_ADDRESS, providerLike: AGENT_LINK_PROVIDER },
    };
    holdAgentLinkAccount({
      address: TEST_ADDRESS,
      passkey: NEXT_TEST_ADDRESS,
      sessionId: CANONICAL_SESSION_ID,
      sessionSlug,
      workerUrl,
      via: 'passkey_link',
    });
    setAgentLinkRenewer(async () => ({ token: 'renewed', exp: Math.floor(Date.now() / 1000) + 3600 }));
    const heard = jest.fn(() => getCachedWorkerSessionToken(options));
    const stop = subscribeWorkerSessionToken(heard);
    try {
      await expect(getWorkerSessionToken(options)).resolves.toBe('renewed');
      await expect(getWorkerSessionToken(options)).resolves.toBe('renewed');
      expect(heard).toHaveBeenCalledTimes(1);
      await expect(heard.mock.results[0].value).resolves.toBe('renewed');
    } finally {
      stop();
      setAgentLinkRenewer(null);
      forgetAgentLinkAccount();
    }
  });

  it('says whether a Worker token is already held, without asking anyone to sign', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));
    const options = { sessionConfig: { slug: 'debate' }, context: authContext, workerUrl: 'https://worker.example' };

    const heard = jest.fn();
    const stopHearing = subscribeWorkerSessionToken(heard);
    expect(await hasCachedWorkerSessionToken(options)).toBe(false);
    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
    await getWorkerSessionToken(options);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(await hasCachedWorkerSessionToken(options)).toBe(true);
    // A token already held is no news.
    await getWorkerSessionToken(options);
    stopHearing();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(await hasCachedWorkerSessionToken({ ...options, context: {} })).toBe(false);
  });

  describe('across reloads', () => {
    const options = { sessionConfig: { slug: 'debate' }, context: authContext, workerUrl: 'https://worker.example' };
    const profileFor = (account: string) => ({ account, provider: 'wagmi', network: { id: 84532 } });
    // A reload starts with empty page memory. The account arrives once the saved login is restored,
    // unless the store already holds it when this module loads.
    const reload = ({ accountAtLoad = '' } = {}) => {
      let page: typeof import('./workerAuth') | undefined;
      let store: StoreFixture | undefined;
      jest.isolateModules(() => {
        store = loadStore();
        presentFixture(store).getState.mockReturnValue({
          profile: accountAtLoad ? profileFor(accountAtLoad) : {},
          sessionState: {},
        });
        page = require('./workerAuth.js');
      });
      const setAccount = (account: string) => {
        presentFixture(store).getState.mockReturnValue({ profile: profileFor(account), sessionState: {} });
        presentFixture(store).subscribe.mock.calls.forEach(([listener]) => listener());
      };
      if (!accountAtLoad) setAccount(TEST_ADDRESS);
      return { page: presentFixture(page), setAccount };
    };

    beforeEach(() => {
      fetchRuntime.fetch = jest
        .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
        .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
        .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));
    });

    it('keeps a Worker sign-in across a reload in the same tab, and none after a sign-out', async () => {
      await getWorkerSessionToken(options);
      const { page } = reload();
      expect(await page.getCachedWorkerSessionToken(options)).toBe('token-1');
      expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);
      page.clearAllWorkerSessionTokens();
      expect(await reload().page.getCachedWorkerSessionToken(options)).toBe('');
    });

    it('keeps a Worker sign-in made when the account was known as the page loaded', async () => {
      await reload({ accountAtLoad: TEST_ADDRESS }).page.getWorkerSessionToken(options);
      expect(await reload().page.getCachedWorkerSessionToken(options)).toBe('token-1');
      expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);
    });

    it('never saves a Worker sign-in that outlasts a sign-out in another tab', async () => {
      const here = reload();
      // Another tab signs out after this page learned who is signed in, and this page hasn't noticed.
      localStorage.setItem('ce:workerSignIns:v1', 'after-another-tab-signed-out');
      expect(await here.page.getWorkerSessionToken(options)).toBe('token-1');
      expect(await reload().page.getCachedWorkerSessionToken(options)).toBe('');
    });

    it('ends the Worker sign-ins other tabs saved, once they reload, after an account switch here', async () => {
      const here = reload();
      await here.page.getWorkerSessionToken(options);
      // Another tab signed in as the same person keeps this copy in its own sessionStorage.
      const otherTab = Object.keys(sessionStorage).map((key): [string, string | null] => [
        key,
        sessionStorage.getItem(key),
      ]);
      expect(otherTab).toHaveLength(1);
      here.setAccount(NEXT_TEST_ADDRESS);
      otherTab.forEach(([key, value]) => sessionStorage.setItem(key, String(value)));
      expect(await reload().page.getCachedWorkerSessionToken(options)).toBe('');
    });
  });

  it('reads a held Worker token without asking anyone to sign, and none once it lapses', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));
    const options = { sessionConfig: { slug: 'debate' }, context: authContext, workerUrl: 'https://worker.example' };

    expect(await getCachedWorkerSessionToken(options)).toBe('');
    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
    await getWorkerSessionToken(options);
    expect(await getCachedWorkerSessionToken(options)).toBe('token-1');

    const later = Date.now() + 2 * 60 * 60 * 1000;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => later);
    try {
      expect(await getCachedWorkerSessionToken(options)).toBe('');
    } finally {
      clock.mockRestore();
    }
    // Only the one sign-in reached the Worker: its nonce, then its token.
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not inject demo general config into worker lookup for implicit default session in on-chain mode', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

    const token = await getWorkerSessionToken({
      context: authContext,
    });

    expect(token).toBe('token-1');
    expect(getCorsProxyUrlOrThrow).toHaveBeenCalledWith({
      sessionSlug: '',
      sessionConfig: null,
      context: authContext,
      allowDemoFallback: false,
    });

    const nonceBody = JSON.parse(String(fetchInit(0).body));
    expect(nonceBody.sessionSlug).toBe('');
  });

  it('preserves explicit session slugs from sessionConfig and strips auth suffixes from explicit worker urls', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

    const headers = await getWorkerAuthHeaders({
      sessionConfig: { slug: 'debate' },
      context: authContext,
      workerUrl: 'https://worker.example/custom-prefix/auth/login',
    });

    expect(headers).toEqual({
      Authorization: 'Bearer token-1',
      'X-Group-Slug': 'debate',
    });
    expect(String(mockFetch().mock.calls[0][0])).toBe('https://worker.example/custom-prefix/auth/nonce');
    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/custom-prefix/auth/login');

    const nonceBody = JSON.parse(String(fetchInit(0).body));
    expect(nonceBody.sessionSlug).toBe('debate');
  });

  it('does not silently inject demo session config for non-general auth slugs in on-chain mode', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

    const token = await getWorkerSessionToken({
      sessionSlug: 'edge',
      context: authContext,
    });

    expect(token).toBe('token-1');
    expect(getCorsProxyUrlOrThrow).toHaveBeenCalledWith({
      sessionSlug: 'edge',
      sessionConfig: null,
      context: authContext,
      allowDemoFallback: false,
    });
  });

  it('reuses scoped token envelopes from page memory, never writing the bearer to localStorage', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp }));

    await expect(
      getWorkerSessionToken({
        sessionSlug: 'edge',
        workerUrl: 'https://worker.example/auth/login',
        context: authContext,
      }),
    ).resolves.toBe('token-1');

    await expect(
      getWorkerSessionToken({
        sessionSlug: 'edge',
        workerUrl: 'https://worker.example/auth/login',
        context: authContext,
      }),
    ).resolves.toBe('token-1');

    expect(new Headers(fetchInit(0).headers).get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);
    expect(new Headers(fetchInit(1).headers).get('X-Anonymous-Client-Id')).toBeNull();
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);

    const cacheKey = __test__workerAuthTokenCache.buildTokenCacheKey({
      workerUrl: 'https://worker.example',
      slug: 'edge',
      address: TEST_ADDRESS,
    });
    expect(localStorage.getItem(cacheKey)).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain('token-1');
  });

  it('keeps explicit demo fallback opt-in fail-closed when no shipped demo session exists', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

    const token = await getWorkerSessionToken({
      sessionSlug: 'edge',
      context: authContext,
      allowDemoFallback: true,
    });

    expect(token).toBe('token-1');
    expect(getCorsProxyUrlOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionSlug: 'edge',
        context: authContext,
        allowDemoFallback: true,
      }),
    );
    expect(jest.mocked(getCorsProxyUrlOrThrow).mock.calls[0][0].sessionConfig).toBeNull();
  });

  it('aborts in-flight auth and rejects late login completion after logout clears tokens', async () => {
    const login: { signal?: AbortSignal | null; resolve?: (response: ResponseFixture) => void } = {};
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>((url, options = {}) => {
      if (String(url).endsWith('/auth/nonce')) {
        return Promise.resolve(jsonResp(200, { nonce: 'nonce-1' }));
      }
      if (String(url).endsWith('/auth/login')) {
        login.signal = options.signal;
        return new Promise<ResponseFixture>((resolve) => {
          login.resolve = resolve;
        });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    const tokenPromise = getWorkerSessionToken({
      workerUrl: 'https://worker.example',
      context: authContext,
    });

    await flushPromises();
    await flushPromises();

    expect(login.signal).toBeTruthy();
    clearAllWorkerSessionTokens();
    expect(presentFixture(login.signal).aborted).toBe(true);

    presentFixture(login.resolve)(
      jsonResp(200, {
        token: 'late-token',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    );

    await expect(tokenPromise).rejects.toMatchObject({ name: 'AbortError' });
    expect(Object.keys(localStorage).filter((key) => key.startsWith('ce:workerToken:v1:'))).toHaveLength(0);
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('ce:workerToken:v1:'))).toHaveLength(0);
    expect(localStorage.getItem('ce:anonClientId:v1')).toMatch(/^[a-z0-9_-]{8,128}$/);
  });

  it('a quiet request never waits on a sign-in the page started and the person has not finished', async () => {
    // The sign-in started on load (a passkey or wallet asked to sign) is never completed.
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>((url) => {
      if (String(url).endsWith('/auth/nonce')) return Promise.resolve(jsonResp(200, { nonce: 'nonce-1' }));
      if (String(url).endsWith('/auth/login')) return new Promise(() => {});
      throw new Error(`Unexpected fetch url: ${url}`);
    });
    const pending = getWorkerSessionToken({ workerUrl: 'https://worker.example', context: authContext });
    pending.catch(() => {});
    await flushPromises();
    await flushPromises();
    // Results' reads ask without a prompt: they must give up at once, so they can read signed out.
    const quiet = await Promise.race([
      getWorkerSessionToken({ workerUrl: 'https://worker.example', context: authContext, prompt: false }).catch(
        (error) => error,
      ),
      new Promise((resolve) => setTimeout(() => resolve('still waiting'), 50)),
    ]);
    expect(quiet).toBeInstanceOf(Error);
    expect(isWorkerSignInNeededError(quiet)).toBe(true);
    clearAllWorkerSessionTokens();
  });

  it('new request after logout/account-switch with stale context cannot reach /auth/login', async () => {
    const mockStore = loadStore();
    const staleAuthContext = {
      ...authContext,
    };
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>();

    mockStore.getState.mockReturnValue({
      profile: {
        account: NEXT_TEST_ADDRESS,
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    });
    clearAllWorkerSessionTokens();

    await expect(
      getWorkerSessionToken({
        workerUrl: 'https://worker.example',
        context: staleAuthContext,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
  });
});

describe('workerAuth bootstrap admin signing', () => {
  const originalFetch = fetchRuntime.fetch;

  beforeEach(() => {
    const mockStore = loadStore();
    mockStore.getState.mockReturnValue({
      profile: {
        account: TEST_ADDRESS,
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    });
    mockProviderRequest.mockClear();
    mockProviderRequest.mockImplementation(defaultProviderRequest);
    localStorage.clear();
    jest.clearAllMocks();
  });

  afterEach(() => {
    fetchRuntime.fetch = originalFetch;
  });

  it('marks admin action nonce requests for trusted-origin recovery', async () => {
    const { ethers } = jest.requireMock<{
      ethers: { utils: Pick<jest.Mocked<typeof import('ethers').ethers.utils>, 'verifyTypedData'> };
    }>('ethers');
    const { cryptoUtils } = jest.requireMock<{
      cryptoUtils: Pick<jest.Mocked<typeof import('../crypto/cryptography').cryptoUtils>, '_getProvider'>;
    }>('../crypto/cryptography.js');
    cryptoUtils._getProvider.mockReturnValue({ request: mockProviderRequest });
    ethers.utils.verifyTypedData.mockReturnValueOnce(NEXT_TEST_ADDRESS);
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, { nonce: 'nonce-admin-1' }),
    );

    await expect(
      buildSignedAdminActionAuth({
        action: 'set-config',
        slug: 'edge',
        body: {
          sessionSlug: 'edge',
          config: { adminAddress: TEST_ADDRESS },
        },
        workerUrl: 'https://worker.example/auth/login',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      }),
    ).rejects.toThrow('Typed data signature does not match signer address');

    expect(String(mockFetch().mock.calls[0][0])).toBe('https://worker.example/auth/nonce');
    expect(JSON.parse(String(fetchInit(0).body))).toEqual({
      address: TEST_ADDRESS,
      sessionSlug: 'edge',
      adminAction: true,
    });
    expect(new Headers(fetchInit(0).headers).get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);
    expect(mockProviderRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_signTypedData_v4',
        params: [TEST_ADDRESS, expect.any(String)],
      }),
    );
  });

  it('does not require Worker-canonical nonce identity for a registry config write', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, { nonce: 'nonce-registry-1' }),
    );

    await expect(
      buildSignedAdminActionAuth({
        action: 'set-config',
        slug: 'edge',
        body: {
          sessionSlug: 'edge',
          sessionId: CANONICAL_SESSION_ID,
          config: {
            sessionId: CANONICAL_SESSION_ID,
            sessionModeProfile: { authority: { mode: 'evm_registry_canonical' } },
          },
        },
        workerUrl: 'https://worker.example',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      }),
    ).resolves.toEqual(expect.objectContaining({ nonce: 'nonce-registry-1', signature: '0xtyped-signed' }));

    expect(JSON.parse(String(fetchInit(0).body))).toEqual({
      address: TEST_ADDRESS,
      sessionSlug: 'edge',
      adminAction: true,
    });
  });

  it('uses explicit registry authority for a group action with a top-level session ID', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, { nonce: 'nonce-registry-groups-1' }),
    );

    await expect(
      buildSignedAdminActionAuth({
        action: 'groups/list',
        slug: 'edge',
        sessionId: CANONICAL_SESSION_ID,
        sessionAuthorityMode: 'evm_registry_canonical',
        body: { sessionId: CANONICAL_SESSION_ID },
        workerUrl: 'https://worker.example',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      }),
    ).resolves.toEqual(expect.objectContaining({ nonce: 'nonce-registry-groups-1', signature: '0xtyped-signed' }));

    expect(JSON.parse(String(fetchInit(0).body))).toEqual({
      address: TEST_ADDRESS,
      sessionSlug: 'edge',
      adminAction: true,
    });
  });

  it.each(['set-config', 'import-session-backup'])('requests exact identity bootstrap for %s', async (action) => {
    const sessionId = '0x12121212121212121212121212121212';
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, {
        nonce: 'nonce-worker-bootstrap-1',
        sessionSlug: 'edge',
        sessionId,
        bootstrapWorkerCanonicalIdentity: true,
      }),
    );

    await expect(
      buildSignedAdminActionAuth({
        action,
        slug: 'edge',
        body: {
          sessionSlug: 'edge',
          sessionId,
          ...(action === 'import-session-backup' ? { adoptSessionId: true, page: { manifest: { sessionId } } } : {}),
          config: {
            sessionId,
            sessionModeProfile: { authority: { mode: 'worker_canonical' } },
          },
        },
        workerUrl: 'https://worker.example',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      }),
    ).resolves.toEqual(expect.objectContaining({ nonce: 'nonce-worker-bootstrap-1', signature: '0xtyped-signed' }));

    expect(JSON.parse(String(fetchInit(0).body))).toEqual({
      address: TEST_ADDRESS,
      sessionSlug: 'edge',
      sessionId,
      adminAction: true,
      bootstrapWorkerCanonicalIdentity: true,
    });
  });

  it('binds Worker-canonical admin nonces to the exact session identity', async () => {
    const { ethers } = jest.requireMock<{
      ethers: { utils: Pick<jest.Mocked<typeof import('ethers').ethers.utils>, 'verifyTypedData'> };
    }>('ethers');
    const { cryptoUtils } = jest.requireMock<{
      cryptoUtils: Pick<jest.Mocked<typeof import('../crypto/cryptography').cryptoUtils>, '_getProvider'>;
    }>('../crypto/cryptography.js');
    const sessionId = '0x12121212121212121212121212121212';
    cryptoUtils._getProvider.mockReturnValue({ request: mockProviderRequest });
    ethers.utils.verifyTypedData.mockReturnValueOnce(NEXT_TEST_ADDRESS);
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, {
        nonce: 'nonce-worker-session-1',
        sessionSlug: 'edge',
        sessionId,
      }),
    );

    await expect(
      buildSignedAdminActionAuth({
        action: 'groups/list',
        slug: 'edge',
        sessionId,
        sessionAuthorityMode: 'worker_canonical',
        nonce: 'slug-only-stale-nonce',
        body: { sessionId },
        workerUrl: 'https://worker.example',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 1,
        },
      }),
    ).rejects.toThrow('Typed data signature does not match signer address');

    expect(JSON.parse(String(fetchInit(0).body))).toEqual({
      address: TEST_ADDRESS,
      sessionSlug: 'edge',
      sessionId,
      adminAction: true,
    });
    expect(mockProviderRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_signTypedData_v4',
      }),
    );
  });

  it('rejects a Worker-canonical admin nonce response for another session identity before signing', async () => {
    const sessionId = '0x12121212121212121212121212121212';
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, {
        nonce: 'nonce-worker-session-wrong',
        sessionSlug: 'edge',
        sessionId: '0x34343434343434343434343434343434',
      }),
    );

    await expect(
      buildSignedAdminActionAuth({
        action: 'groups/list',
        slug: 'edge',
        body: {
          config: {
            sessionId,
            sessionModeProfile: { authority: { mode: 'worker_canonical' } },
          },
        },
        workerUrl: 'https://worker.example',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 1,
        },
      }),
    ).rejects.toThrow('Worker nonce response does not match the exact session identity');

    expect(mockProviderRequest).not.toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_signTypedData_v4',
      }),
    );
  });

  it('signs legacy bootstrap auth against the worker nonce route', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, { nonce: 'nonce-bootstrap-1' }),
    );

    const auth = await buildSignedBootstrapAdminAuth({
      slug: 'edge',
      workerUrl: 'https://worker.example/auth/login',
      context: {
        account: TEST_ADDRESS,
        providerLike: 'wagmi',
        chainId: 84532,
      },
      statement: 'Admin request: bootstrap arweave upload',
    });

    expect(auth.message).toContain('Resources:\n- https://worker.example\n- urn:context-engine:session:slug:edge');
    expect(String(mockFetch().mock.calls[0][0])).toBe('https://worker.example/auth/nonce');
    expect(JSON.parse(String(fetchInit(0).body))).toEqual({
      address: TEST_ADDRESS,
      sessionSlug: 'edge',
      adminAction: true,
    });
    expect(new Headers(fetchInit(0).headers).get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);
    expect(auth).toEqual({
      address: TEST_ADDRESS,
      message: expect.stringContaining('Admin request: bootstrap arweave upload'),
      signature: '0xsigned',
      sessionSlug: 'edge',
    });
  });

  it('normalizes bootstrap auth fetch reachability errors with an allowOrigins hint', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      buildSignedBootstrapAdminAuth({
        slug: 'edge',
        workerUrl: 'https://worker.example/auth/login',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
        statement: 'Admin request: bootstrap arweave upload',
      }),
    ).rejects.toThrow(
      'Failed to reach worker auth endpoint (https://worker.example/auth/nonce). Check worker URL and allowOrigins includes http://localhost:3000.',
    );
  });

  it('fails cleanly without prompting wallet connect when no authorized account is available', async () => {
    const mockStore = loadStore();
    mockStore.getState.mockReturnValue({
      profile: {
        account: '',
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    });
    mockProviderRequest.mockImplementation(async ({ method }: WalletRequest) => {
      if (method === 'eth_accounts') return [];
      if (method === 'eth_requestAccounts') return [TEST_ADDRESS];
      return [];
    });

    await expect(
      buildSignedBootstrapAdminAuth({
        slug: 'edge',
        workerUrl: 'https://worker.example/auth/login',
        context: {
          account: '',
          providerLike: 'wagmi',
          chainId: 84532,
        },
        statement: 'Admin request: bootstrap arweave upload',
      }),
    ).rejects.toThrow('Connect a wallet to sign admin requests.');

    expect(mockProviderRequest.mock.calls.map(([payload]) => payload?.method)).not.toContain('eth_requestAccounts');
    expect(fetchRuntime.fetch).toBe(originalFetch);
  });
});

describe('workerAuth fetchWorkerWithAuth', () => {
  const originalFetch = fetchRuntime.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    const mockStore = loadStore();
    const { cryptoUtils } = jest.requireMock<{
      cryptoUtils: Pick<jest.Mocked<typeof import('../crypto/cryptography').cryptoUtils>, '_getProvider'>;
    }>('../crypto/cryptography.js');
    mockStore.getState.mockReturnValue({
      profile: {
        account: TEST_ADDRESS,
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    });
    mockProviderRequest.mockClear();
    mockProviderRequest.mockImplementation(defaultProviderRequest);
    cryptoUtils._getProvider.mockImplementation(() => ({
      request: mockProviderRequest,
    }));
    localStorage.clear();
  });

  afterEach(() => {
    fetchRuntime.fetch = originalFetch;
  });

  it('sends with requireAccount only as that account, never asking another to sign', async () => {
    const OTHER = '0x00000000000000000000000000000000000000bb';
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, { ok: true }),
    );
    // Another account is signed in on the page.
    await expect(
      fetchWorkerWithAuth(
        'https://worker.example/storage/draft-text/delete',
        { method: 'POST', body: '{"questionIds":["q1"]}' },
        { sessionSlug: 'edge', workerUrl: 'https://worker.example', requireAccount: OTHER },
      ),
    ).rejects.toThrow('A different account is signed in now.');
    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
    expect(mockProviderRequest.mock.calls.map(([payload]) => payload?.method)).not.toContain('personal_sign');
  });

  it('refuses a requireAccount request when the page and wallet switch account during sign-in', async () => {
    const OTHER = '0x00000000000000000000000000000000000000bb';
    const mockStore = loadStore();
    mockProviderRequest.mockImplementation(async (payload) => {
      if (payload?.method !== 'eth_accounts') return defaultProviderRequest(payload);
      mockStore.getState.mockReturnValue({
        profile: { account: OTHER, provider: 'wagmi', network: { id: 84532 } },
        sessionState: {},
      });
      return [OTHER];
    });
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-b', exp: Math.floor(Date.now() / 1000) + 3600 }))
      .mockResolvedValue(jsonResp(200, { ok: true }));
    await expect(
      fetchWorkerWithAuth(
        'https://worker.example/storage/draft-text/delete',
        { method: 'POST', body: '{"questionIds":["q1"]}' },
        { sessionSlug: 'edge', workerUrl: 'https://worker.example', requireAccount: TEST_ADDRESS },
      ),
    ).rejects.toThrow('A different account is signed in now.');
    expect(mockFetch().mock.calls.map(([url]) => String(url))).not.toContain(
      'https://worker.example/storage/draft-text/delete',
    );
  });

  it('sends a private session’s invite proof signed out, and beside the bearer once signed in', async () => {
    const proofHeader = `rxc:0x${'ab'.repeat(65)}`;
    saveGroupReadHeader({
      workerUrl: 'https://worker.example',
      sessionSlug: 'edge',
      sessionId: '0xabc',
      header: proofHeader,
    });
    try {
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
        jsonResp(200, { ok: true }),
      );
      await fetchWorkerWithAuth(
        'https://worker.example/storage/list?resource=questions',
        {},
        { sessionSlug: 'edge', workerUrl: 'https://worker.example', anonymousOnly: true },
      );
      const signedOut = new Headers(fetchInit(0).headers);
      expect(signedOut.get('X-CE-Group-Invite')).toBe(proofHeader);
      expect(signedOut.get('Authorization')).toBeNull();

      fetchRuntime.fetch = jest
        .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
        .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
        .mockResolvedValueOnce(jsonResp(200, { token: 'token-a', exp: Math.floor(Date.now() / 1000) + 3600 }))
        .mockResolvedValue(jsonResp(200, { ok: true }));
      await fetchWorkerWithAuth(
        'https://worker.example/storage/draft-text/delete',
        { method: 'POST', body: '{"questionIds":["q1"]}' },
        { sessionSlug: 'edge', workerUrl: 'https://worker.example' },
      );
      const [, init] = presentFixture(
        mockFetch().mock.calls.find(([url]) => String(url).endsWith('/storage/draft-text/delete')),
      );
      const signedIn = new Headers(presentFixture(init).headers);
      expect(signedIn.get('Authorization')).toMatch(/^Bearer /);
      expect(signedIn.get('X-CE-Group-Invite')).toBe(proofHeader);
    } finally {
      forgetGroupReadHeader('https://worker.example', 'edge');
    }
  });

  it('sends anonymous-first request with X-Group-Slug general for default session', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResp(200, { ok: true }),
    );

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
    const [, fetchOpts] = mockFetch().mock.calls[0];
    const headers = new Headers(presentFixture(fetchOpts).headers);
    expect(headers.get('X-Group-Slug')).toBe('general');
    expect(headers.get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);
    expect(headers.get('Authorization')).toBeNull();
  });

  it('returns an anonymous denial without opening an interactive authentication flow when anonymous-only is required', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(403, {
          error: 'Anonymous access denied: AI/transcribe require open default+ai gates or a request apiKey.',
        }),
      )
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-should-not-be-requested' }))
      .mockResolvedValueOnce(
        jsonResp(200, { token: 'token-should-not-be-requested', exp: Math.floor(Date.now() / 1000) + 3600 }),
      )
      .mockResolvedValueOnce(jsonResp(200, { ok: true }));

    const response = await fetchWorkerWithAuth(
      'https://worker.example/transcribe',
      { method: 'POST', body: new FormData() },
      {
        sessionSlug: 'demo-sh',
        preferAnonymous: true,
        anonymousOnly: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(403);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
    expect(mockProviderRequest).not.toHaveBeenCalled();
  });

  it('retries anonymous request without X-Anonymous-Client-Id only after compatibility probe', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // anonymous request with rate id header
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // /health probe with rate id header
      .mockResolvedValueOnce(jsonResp(200, { ok: true })) // /health probe without rate id header
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // anonymous retry without rate id header

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);

    const firstHeaders = new Headers(fetchInit(0).headers);
    expect(firstHeaders.get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);

    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/health');
    const probeHeadersWithRateId = new Headers(fetchInit(1).headers);
    expect(probeHeadersWithRateId.get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);

    expect(String(mockFetch().mock.calls[2][0])).toBe('https://worker.example/health');
    const probeHeadersWithoutRateId = new Headers(fetchInit(2).headers);
    expect(probeHeadersWithoutRateId.get('X-Anonymous-Client-Id')).toBeNull();

    const retryHeaders = new Headers(fetchInit(3).headers);
    expect(retryHeaders.get('X-Anonymous-Client-Id')).toBeNull();
    expect(retryHeaders.get('X-Group-Slug')).toBe('general');
  });

  it('does not replay anonymous request when with-rate probe returns non-2xx', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // anonymous request with rate id header
      .mockResolvedValueOnce(jsonResp(401, { error: 'unauthorized' })); // /health probe with rate id header (transport ok)

    await expect(
      fetchWorkerWithAuth(
        'https://worker.example/ai',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ai' }),
        },
        {
          sessionSlug: '',
          preferAnonymous: true,
          context: {
            account: TEST_ADDRESS,
            providerLike: 'wagmi',
            chainId: 84532,
          },
        },
      ),
    ).rejects.toThrow('Failed to fetch');

    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/health');
  });

  it('retries anonymous request when compatibility probe without rate id returns 401', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // anonymous request with rate id header
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // /health probe with rate id header
      .mockResolvedValueOnce(jsonResp(401, { error: 'unauthorized' })) // /health probe without rate id header (transport ok)
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // anonymous retry without rate id header

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/health');
    expect(String(mockFetch().mock.calls[2][0])).toBe('https://worker.example/health');

    const retryHeaders = new Headers(fetchInit(3).headers);
    expect(retryHeaders.get('X-Anonymous-Client-Id')).toBeNull();
    expect(retryHeaders.get('X-Group-Slug')).toBe('general');
  });

  it('derives auth endpoints from path-prefixed worker routes when workerUrl is omitted', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(403, { error: 'Anonymous access denied: route scope disabled in session config.' }),
      ) // anonymous
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/custom-prefix/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/custom-prefix/auth/nonce');
    expect(String(mockFetch().mock.calls[2][0])).toBe('https://worker.example/custom-prefix/auth/login');
    expect(String(mockFetch().mock.calls[3][0])).toBe('https://worker.example/custom-prefix/ai');
  });

  it('preserves an object-valued passkey provider through worker authentication', async () => {
    const { cryptoUtils } = jest.requireMock<{
      cryptoUtils: Pick<jest.Mocked<typeof import('../crypto/cryptography').cryptoUtils>, '_getProvider'>;
    }>('../crypto/cryptography.js');
    const passkeyProvider = {
      isPasskeyEoa: true,
      request: mockProviderRequest,
    };
    const ethersProvider = { provider: passkeyProvider };
    cryptoUtils._getProvider.mockImplementation((providerLike) => {
      if (providerLike === ethersProvider) return passkeyProvider;
      if (providerLike === passkeyProvider) return passkeyProvider;
      return {
        request: async () => {
          throw new Error('No EIP-1193 provider available.');
        },
      };
    });
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }))
      .mockResolvedValueOnce(jsonResp(200, { ok: true }));

    const response = await fetchWorkerWithAuth(
      'https://worker.example/arweave/upload',
      { method: 'POST', body: JSON.stringify({ data: '{}' }) },
      {
        sessionSlug: 'demo-1',
        context: {
          account: TEST_ADDRESS,
          providerLike: ethersProvider,
          chainId: 11155420,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(cryptoUtils._getProvider).toHaveBeenCalledWith(ethersProvider);
    expect(mockProviderRequest.mock.calls.map(([payload]) => payload?.method)).toEqual(
      expect.arrayContaining(['eth_accounts']),
    );
  });

  it('does not replay anonymous POST when compatibility probe is not confirmed', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // anonymous request with rate id header
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // /health probe with rate id header succeeds

    await expect(
      fetchWorkerWithAuth(
        'https://worker.example/ai',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ai' }),
        },
        {
          sessionSlug: '',
          preferAnonymous: true,
          context: {
            account: TEST_ADDRESS,
            providerLike: 'wagmi',
            chainId: 84532,
          },
        },
      ),
    ).rejects.toThrow('Failed to fetch');

    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/health');
  });

  it('falls back to authenticated flow after anonymous preflight compatibility retry', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // anonymous with rate id header
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) // /health probe with rate id header
      .mockResolvedValueOnce(jsonResp(200, { ok: true })) // /health probe without rate id header
      .mockResolvedValueOnce(
        jsonResp(403, { error: 'Anonymous access denied: route scope disabled in session config.' }),
      ) // anonymous retry without rate id header
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(7);
    expect(String(mockFetch().mock.calls[4][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[5][0])).toMatch(/\/auth\/login$/);

    const firstHeaders = new Headers(fetchInit(0).headers);
    expect(firstHeaders.get('X-Anonymous-Client-Id')).toMatch(/^[a-z0-9_-]{8,128}$/);

    expect(String(mockFetch().mock.calls[1][0])).toBe('https://worker.example/health');
    const retryHeaders = new Headers(fetchInit(3).headers);
    expect(retryHeaders.get('X-Anonymous-Client-Id')).toBeNull();

    const authedHeaders = new Headers(fetchInit(6).headers);
    expect(authedHeaders.get('Authorization')).toBe('Bearer token-1');
  });

  it('falls back to authenticated flow after anonymous 403 and preserves auth retry', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(403, {
          error: 'Anonymous access denied: AI/transcribe require open default+ai gates or a request apiKey.',
        }),
      ) // anonymous
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(401, { error: 'stale token' })) // first authed fetch
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-2' })) // retry auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-2', exp: Math.floor(Date.now() / 1000) + 3600 })) // retry auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // final authed fetch retry

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(7);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/login$/);
    expect(String(mockFetch().mock.calls[4][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[5][0])).toMatch(/\/auth\/login$/);

    const anonHeaders = new Headers(fetchInit(0).headers);
    expect(anonHeaders.get('X-Group-Slug')).toBe('general');
    expect(anonHeaders.get('Authorization')).toBeNull();

    const firstAuthedHeaders = new Headers(fetchInit(3).headers);
    expect(firstAuthedHeaders.get('Authorization')).toBe('Bearer token-1');

    const retryAuthedHeaders = new Headers(fetchInit(6).headers);
    expect(retryAuthedHeaders.get('Authorization')).toBe('Bearer token-2');
    expect(mockProviderRequest.mock.calls.filter(([payload]) => payload?.method === 'eth_accounts')).toHaveLength(1);
  });

  it('sends a route refused signed out signed in from then on, until sign-in state changes', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, init = {}) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/nonce') return jsonResp(200, { nonce: 'nonce-1' });
      if (path === '/auth/login') return jsonResp(200, { token: 'token-1', exp });
      if (path === '/auth/logout') return jsonResp(200, { ok: true });
      return new Headers(presentFixture(init).headers).get('Authorization')
        ? jsonResp(200, { refs: [] })
        : jsonResp(401, { error: 'Missing Authorization header.' });
    });
    const context = { account: TEST_ADDRESS, providerLike: 'wagmi', chainId: 84532 };
    const list = (
      url: Parameters<typeof fetchWorkerWithAuth>[0],
      extra: Parameters<typeof fetchWorkerWithAuth>[2] = {},
    ) =>
      fetchWorkerWithAuth(
        url,
        { method: 'GET' },
        {
          sessionSlug: 'members',
          workerUrl: 'https://worker.example',
          preferAnonymous: true,
          context,
          ...extra,
        },
      );
    const sent = () =>
      mockFetch()
        .mock.calls.filter(([url]) => /\/storage\//.test(String(url)))
        .map(([url, init]) => {
          const { pathname, search } = new URL(String(url));
          return `${pathname}${search} ${new Headers(presentFixture(init).headers).has('Authorization')}`;
        });

    await list('https://worker.example/storage/list?resource=responses');
    await list('https://worker.example/storage/list?resource=responses&cursor=next');
    // Another resource on the same route may be public, so it is tried signed out first.
    await list('https://worker.example/storage/list?resource=questions');
    expect(sent()).toEqual([
      '/storage/list?resource=responses false',
      '/storage/list?resource=responses true',
      '/storage/list?resource=responses&cursor=next true',
      '/storage/list?resource=questions false',
      '/storage/list?resource=questions true',
    ]);

    // Once the sign-in has expired and the request may not ask for another, it goes signed out as before.
    const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600 * 1000);
    try {
      mockFetch().mockClear();
      const expired = await list('https://worker.example/storage/list?resource=responses', { prompt: false });
      expect(expired.status).toBe(401);
      expect(sent()).toEqual(['/storage/list?resource=responses false']);
    } finally {
      later.mockRestore();
    }

    // Signing out ends what this tab learned.
    clearAllWorkerSessionTokens();
    mockFetch().mockClear();
    await list('https://worker.example/storage/list?resource=responses');
    expect(sent()).toEqual(['/storage/list?resource=responses false', '/storage/list?resource=responses true']);
  });

  describe('a remembered route', () => {
    const context = { account: TEST_ADDRESS, providerLike: 'wagmi', chainId: 84532 };
    const read = (url: Parameters<typeof fetchWorkerWithAuth>[0]) =>
      fetchWorkerWithAuth(
        url,
        { method: 'GET' },
        { sessionSlug: 'mixed', workerUrl: 'https://worker.example', preferAnonymous: true, context },
      );
    const sent = () =>
      mockFetch().mock.calls.map(([url, init]) => {
        const { pathname, search } = new URL(String(url));
        return `${pathname}${search} ${new Headers(presentFixture(init).headers).has('Authorization')}`;
      });
    const serve = (anonymous: (path: string) => ResponseFixture) =>
      jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, init = {}) => {
        const { pathname, search } = new URL(String(url));
        if (pathname === '/auth/nonce') return jsonResp(200, { nonce: 'nonce-1' });
        if (pathname === '/auth/login')
          return jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 });
        if (new Headers(presentFixture(init).headers).get('Authorization')) return jsonResp(200, { ok: true });
        return anonymous(`${pathname}${search}`);
      });

    // Blob reads share one key whatever their id, so a public blob is not held to a private one's sign-in.
    it('is tried signed out again once its token has lapsed', async () => {
      fetchRuntime.fetch = serve((path) =>
        path === '/storage/read?id=public'
          ? jsonResp(200, { ok: true })
          : jsonResp(401, { error: 'Missing Authorization header.' }),
      );
      await read('https://worker.example/storage/read?id=private');
      const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600 * 1000);
      try {
        mockFetch().mockClear();
        expect((await read('https://worker.example/storage/read?id=public')).ok).toBe(true);
        expect(sent()).toEqual(['/storage/read?id=public false']);
      } finally {
        later.mockRestore();
      }
    });

    it('is tried signed out again once the Worker refuses its token', async () => {
      let revoked = false;
      const served = serve((path) =>
        path === '/storage/read?id=public'
          ? jsonResp(200, { ok: true })
          : jsonResp(401, { error: 'Missing Authorization header.' }),
      );
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, init = {}) =>
        revoked && new Headers(presentFixture(init).headers).get('Authorization')
          ? jsonResp(401, { error: 'Invalid or expired token.' })
          : served(url, init),
      );
      await read('https://worker.example/storage/read?id=private');
      revoked = true;
      mockFetch().mockClear();
      const response = await fetchWorkerWithAuth(
        'https://worker.example/storage/read?id=public',
        { method: 'GET' },
        { sessionSlug: 'mixed', workerUrl: 'https://worker.example', preferAnonymous: true, context, prompt: false },
      );
      expect(response.ok).toBe(true);
      expect(sent()).toEqual(['/storage/read?id=public true', '/storage/read?id=public false']);
    });

    it('is not learned from a rate limit', async () => {
      fetchRuntime.fetch = serve(() => jsonResp(429, { error: 'Rate limit exceeded.' }));
      await read('https://worker.example/storage/list?resource=responses');
      mockFetch().mockClear();
      await read('https://worker.example/storage/list?resource=responses');
      expect(sent()[0]).toBe('/storage/list?resource=responses false');
    });

    it('is not learned when sign-in state changed during the request', async () => {
      const served = serve(() => jsonResp(401, { error: 'Missing Authorization header.' }));
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, init = {}) => {
        if (/\/storage\//.test(String(url)) && new Headers(presentFixture(init).headers).get('Authorization')) {
          invalidateClientAuthGeneration();
        }
        return served(url, init);
      });
      await read('https://worker.example/storage/list?resource=responses');
      mockFetch().mockClear();
      await read('https://worker.example/storage/list?resource=responses');
      expect(sent()[0]).toBe('/storage/list?resource=responses false');
    });
  });

  it('does not retry worker login when authenticated storage read is denied by SBT gate', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(403, { error: 'Access denied: Cloudflare worker SBT gate failed.' })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/storage/read?id=cf_ref',
      { method: 'GET' },
      {
        sessionSlug: 'alpha',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(403);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(3);
    const authedHeaders = new Headers(fetchInit(2).headers);
    expect(authedHeaders.get('Authorization')).toBe('Bearer token-1');
  });

  it('returns the anonymous denial for a signed-out app even when the injected wallet is unlocked', async () => {
    loadStore().getState.mockReturnValue({
      profile: { account: '', provider: 'wagmi' },
      sessionState: {},
    });
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(403, { error: 'Anonymous access denied: gated route requires authenticated worker token.' }),
      );
    const response = await fetchWorkerWithAuth(
      'https://worker.example/transcribe',
      { method: 'POST' },
      { preferAnonymous: true, sessionSlug: 'alpha' },
    );
    expect(response.status).toBe(403);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
    expect(mockProviderRequest).not.toHaveBeenCalled();
  });

  it('keeps a valid token after a terminal scope denial without asking for another signature', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }))
      .mockResolvedValueOnce(jsonResp(403, { error: 'Token missing transcribe scope.' }));
    const context = { account: TEST_ADDRESS, providerLike: 'wagmi', chainId: 84532 };
    const response = await fetchWorkerWithAuth(
      'https://worker.example/transcribe',
      { method: 'POST' },
      { sessionSlug: 'alpha', context },
    );
    expect(response.status).toBe(403);
    expect(await getWorkerSessionToken({ workerUrl: 'https://worker.example', sessionSlug: 'alpha', context })).toBe(
      'token-1',
    );
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(3);
  });

  describe('scope denials after access changes', () => {
    const context = { account: TEST_ADDRESS, providerLike: 'wagmi', chainId: 84532 };
    const transcribe = () =>
      fetchWorkerWithAuth(
        'https://worker.example/transcribe',
        { method: 'POST' },
        { preferAnonymous: true, sessionSlug: 'alpha', context },
      );
    // The Worker evaluates gates at sign-in, so each token carries the scopes held then.
    const gatedTranscriptionWorker = ({
      holdsGate,
      afterSignIn = () => {},
    }: {
      holdsGate: () => boolean;
      afterSignIn?: (count: number) => void;
    }) => {
      const logins: string[] = [];
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, options = {}) => {
        if (fixtureString(url).endsWith('/auth/nonce')) return jsonResp(200, { nonce: `nonce-${logins.length + 1}` });
        if (fixtureString(url).endsWith('/auth/login')) {
          const token = `token-${logins.length + 1}-${holdsGate() ? 'scoped' : 'unscoped'}`;
          logins.push(token);
          afterSignIn(logins.length);
          return jsonResp(200, { token, exp: Math.floor(Date.now() / 1000) + 3600 });
        }
        const authorization = new Headers(options.headers).get('Authorization') || '';
        if (!authorization) {
          return jsonResp(403, { error: 'Anonymous access denied: gated route requires authenticated worker token.' });
        }
        return authorization.endsWith('-scoped')
          ? jsonResp(200, { text: 'ok' })
          : jsonResp(403, { error: 'Token missing transcribe scope.' });
      });
      return logins;
    };

    it('signs in once more after an in-app access change grants the scope', async () => {
      let holds = false;
      const logins = gatedTranscriptionWorker({ holdsGate: () => holds });
      expect((await transcribe()).status).toBe(403);
      expect((await transcribe()).status).toBe(403);
      expect(logins).toEqual(['token-1-unscoped']);

      holds = true; // e.g. the participant claims the session's gate SBT
      noteWorkerAccessChanged();
      expect((await transcribe()).status).toBe(200);
      expect((await transcribe()).status).toBe(200);
      expect(logins).toEqual(['token-1-unscoped', 'token-2-scoped']);
    });

    it('asks a still-ineligible participant for one signature once a change settles, not one per attempt', async () => {
      const logins = gatedTranscriptionWorker({ holdsGate: () => false });
      expect((await transcribe()).status).toBe(403);
      noteWorkerAccessChanged(); // e.g. a group join that this gate does not use
      const settled = Date.now() + 31 * 1000;
      const clock = jest.spyOn(Date, 'now').mockImplementation(() => settled);
      try {
        expect((await transcribe()).status).toBe(403);
        expect((await transcribe()).status).toBe(403);
      } finally {
        clock.mockRestore();
      }
      expect(logins).toEqual(['token-1-unscoped', 'token-2-unscoped']);
    });

    it('signs in again while the Worker may still trail a just-confirmed mint', async () => {
      let workerSeesGate = false;
      const logins = gatedTranscriptionWorker({ holdsGate: () => workerSeesGate });
      expect((await transcribe()).status).toBe(403);
      noteWorkerAccessChanged(); // the wallet's RPC confirmed the mint; the Worker's has not caught up
      expect((await transcribe()).status).toBe(403);
      workerSeesGate = true;
      expect((await transcribe()).status).toBe(200);
      expect(logins).toEqual(['token-1-unscoped', 'token-2-unscoped', 'token-3-scoped']);
    });

    it('lets concurrent requests share one fresh sign-in after an access change', async () => {
      let holds = false;
      const logins = gatedTranscriptionWorker({ holdsGate: () => holds });
      expect((await transcribe()).status).toBe(403);
      holds = true;
      noteWorkerAccessChanged();
      // Deliver the second stale-token denial only after the first request has signed in again.
      const workerFetch = fetchRuntime.fetch;
      let releaseHeldDenial: () => void = () => {
        throw new Error('Expected a pending denial');
      };
      const firstRetrySent = new Promise<void>((resolve) => {
        releaseHeldDenial = resolve;
      });
      let staleDenials = 0;
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, options = {}) => {
        const response = await workerFetch(url, options);
        const authorization = new Headers(options.headers).get('Authorization') || '';
        if (fixtureString(url).endsWith('/transcribe') && authorization.endsWith('-scoped')) releaseHeldDenial();
        if (fixtureString(url).endsWith('/transcribe') && authorization.endsWith('token-1-unscoped')) {
          staleDenials += 1;
          if (staleDenials === 2) await firstRetrySent;
        }
        return response;
      });
      const statuses = (await Promise.all([transcribe(), transcribe()])).map((response) => response.status);
      expect(statuses).toEqual([200, 200]);
      expect(logins).toEqual(['token-1-unscoped', 'token-2-scoped']);
    });

    it('trusts new tokens at once after a sign-out clears earlier access changes', async () => {
      const logins = gatedTranscriptionWorker({ holdsGate: () => false });
      noteWorkerAccessChanged(); // a change noted for the previous sign-in
      clearAllWorkerSessionTokens(); // sign-out or account switch
      expect((await transcribe()).status).toBe(403);
      expect((await transcribe()).status).toBe(403);
      expect(logins).toEqual(['token-1-unscoped']);
    });

    it('treats an access change noted in another tab as a change here', async () => {
      const channels: FakeBroadcastChannel[] = [];
      class FakeBroadcastChannel {
        name: string;
        onmessage?: (event: { data: unknown }) => void;
        constructor(name: string) {
          this.name = name;
          channels.push(this);
        }

        postMessage(data: unknown) {
          channels
            .filter((other) => other !== this && other.name === this.name)
            .forEach((other) => other.onmessage?.({ data }));
        }
      }
      let thisTab: typeof import('./workerAuth') | undefined;
      let otherTab: typeof import('./workerAuth') | undefined;
      broadcastRuntime.BroadcastChannel = FakeBroadcastChannel;
      try {
        jest.isolateModules(() => {
          thisTab = require('./workerAuth.js');
        });
        jest.isolateModules(() => {
          otherTab = require('./workerAuth.js');
        });
      } finally {
        delete broadcastRuntime.BroadcastChannel;
      }
      let holds = false;
      const logins = gatedTranscriptionWorker({ holdsGate: () => holds });
      const transcribeHere = () =>
        presentFixture(thisTab).fetchWorkerWithAuth(
          'https://worker.example/transcribe',
          { method: 'POST' },
          { preferAnonymous: true, sessionSlug: 'alpha', context },
        );
      expect((await transcribeHere()).status).toBe(403);
      holds = true;
      presentFixture(otherTab).noteWorkerAccessChanged(); // e.g. the participant claims the gate SBT in another tab
      expect((await transcribeHere()).status).toBe(200);
      expect(logins).toEqual(['token-1-unscoped', 'token-2-scoped']);
    });

    it('does not treat a token whose sign-in overlapped an access change as current', async () => {
      let holds = false;
      const logins = gatedTranscriptionWorker({
        holdsGate: () => holds,
        afterSignIn: (count) => {
          if (count !== 1) return;
          // The claim confirms after the Worker issued this token's scopes.
          holds = true;
          noteWorkerAccessChanged();
        },
      });
      expect((await transcribe()).status).toBe(200);
      expect(logins).toEqual(['token-1-unscoped', 'token-2-scoped']);
    });
  });

  it('clears the active token cache entry and aborts auth retry when the store account switches', async () => {
    const mockStore = loadStore();
    const cacheKey = `ce:workerToken:v1:${normalizeWorkerUrl('https://worker.example')}::${TEST_ADDRESS}`;
    mockStore.getState.mockReturnValue({
      profile: {
        account: TEST_ADDRESS,
        provider: 'wagmi',
        network: { id: 84532 },
      },
      sessionState: {},
    });

    let fetchCallCount = 0;
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(() => {
      fetchCallCount += 1;
      if (fetchCallCount === 1) {
        return Promise.resolve(jsonResp(200, { nonce: 'nonce-1' })); // auth/nonce
      }
      if (fetchCallCount === 2) {
        return Promise.resolve(
          jsonResp(200, {
            token: 'token-1',
            exp: Math.floor(Date.now() / 1000) + 3600,
          }),
        ); // auth/login
      }
      if (fetchCallCount === 3) {
        mockStore.getState.mockReturnValue({
          profile: {
            account: NEXT_TEST_ADDRESS,
            provider: 'wagmi',
            network: { id: 84532 },
          },
          sessionState: {},
        });
        return Promise.resolve(jsonResp(401, { error: 'stale token' })); // first authed fetch
      }
      throw new Error('Unexpected retry auth fetch after store account switch.');
    });

    await expect(
      fetchWorkerWithAuth(
        'https://worker.example/ai',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ai' }),
        },
        {
          sessionSlug: '',
          context: {
            account: TEST_ADDRESS,
            providerLike: 'wagmi',
            chainId: 84532,
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(3);
    expect(String(mockFetch().mock.calls[0][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/login$/);

    const firstAuthedHeaders = new Headers(fetchInit(2).headers);
    expect(firstAuthedHeaders.get('Authorization')).toBe('Bearer token-1');
    expect(localStorage.getItem(cacheKey)).toBeNull();
  });

  it('falls back to authenticated flow when anonymous deny wording changes', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(403, { error: 'Anonymous access denied: gated route requires authenticated worker token.' }),
      ) // anonymous
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/login$/);
  });

  it.each([
    [401, { error: 'Missing requester address for worker SBT gate.' }],
    [403, { error: 'Access denied: Cloudflare storage conditions failed.', reason: 'missing_principal' }],
    [
      403,
      {
        error: 'Access denied: individual response access requires its author.',
        reason: 'private_response_owner_required',
      },
    ],
    // A member without the current invite, as after a password change, is admitted by their sign-in.
    [403, { error: 'This session is private.', reason: 'private_session_invite_required' }],
    [403, { error: 'This invite link no longer opens this session.', reason: 'private_session_invite_invalid' }],
  ])('signs in for a denial that requires a principal (%s, %j)', async (status, denial) => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(status, denial)) // anonymous storage read
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/storage/read?id=cf_ref',
      { method: 'GET' },
      {
        sessionSlug: 'alpha',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(new Headers(fetchInit(0).headers).get('Authorization')).toBeNull();
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/login$/);
    expect(new Headers(fetchInit(3).headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('asks again signed in when the caller says a signed-out reply was refused for want of a sign-in', async () => {
    const refused = { items: [{ id: 'cf_a', status: 403, reason: 'private_response_owner_required' }] };
    const served = { items: [{ id: 'cf_a', status: 200, text: '{}' }] };
    const anonymousRefused = jest.fn(async (reply: Pick<Response, 'json'>) =>
      (await reply.json()).items.some((item: { status?: number }) => item.status === 403),
    );
    const read = () =>
      fetchWorkerWithAuth(
        'https://worker.example/storage/read-batch',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ['cf_a'] }) },
        {
          sessionSlug: 'alpha',
          preferAnonymous: true,
          anonymousRefused,
          context: { account: TEST_ADDRESS, providerLike: 'wagmi', chainId: 84532 },
        },
      );
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, refused)) // signed-out batch, each item refused
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, served)); // signed-in batch

    expect(await (await read()).json()).toEqual(served);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(new Headers(fetchInit(0).headers).get('Authorization')).toBeNull();
    expect(new Headers(fetchInit(3).headers).get('Authorization')).toBe('Bearer token-1');

    // A signed-out reply the caller accepts is returned as it is.
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, served));
    expect(await (await read()).json()).toEqual(served);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not initiate sign-in for a storage condition failure with an existing principal', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>().mockResolvedValueOnce(
      jsonResp(403, {
        error: 'Access denied: Cloudflare storage conditions failed.',
        reason: 'condition_failed',
      }),
    );
    const response = await fetchWorkerWithAuth(
      'https://worker.example/storage/list?resource=questions',
      { method: 'GET' },
      { sessionSlug: 'alpha', preferAnonymous: true },
    );
    expect(response.status).toBe(403);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to authenticated flow after anonymous 429 worker rate-limit denial', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(429, { error: 'Rate limit exceeded.' })) // anonymous
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/login$/);

    const firstAuthedHeaders = new Headers(fetchInit(3).headers);
    expect(firstAuthedHeaders.get('Authorization')).toBe('Bearer token-1');
  });

  it('does not fall back to wallet auth when anonymous 429 happens with request apiKey', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(429, { error: 'Rate limit exceeded.' }));

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai', apiKey: 'sk-bad' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(429);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not fall back to wallet auth when anonymous path returns provider 401', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(401, { error: 'Incorrect API key provided: sk-bad' }));

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai', apiKey: 'sk-bad' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(401);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not fall back to wallet auth when provider 401 contains "invalid token"', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(401, { error: 'Invalid token provided: sk-bad' }));

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai', apiKey: 'sk-bad' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(401);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to wallet auth when anonymous path is scope-disabled', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(
        jsonResp(403, { error: 'Anonymous access denied: route scope disabled in session config.' }),
      ) // anonymous
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/login$/);

    const anonHeaders = new Headers(fetchInit(0).headers);
    expect(anonHeaders.get('Authorization')).toBeNull();

    const authedHeaders = new Headers(fetchInit(3).headers);
    expect(authedHeaders.get('Authorization')).toBe('Bearer token-1');
  });

  it('does not fall back to wallet auth when anonymous path reports gate authority unavailable', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(403, { error: 'Access denied: on-chain gate data unavailable.' }));

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(403);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to wallet auth when gate authority fallback is explicitly enabled', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(403, { error: 'Access denied: on-chain gate data unavailable.' })) // anonymous
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed fetch

    const response = await fetchWorkerWithAuth(
      'https://worker.example/ai',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai' }),
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        fallbackOnGateUnavailable: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(4);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/login$/);

    const firstAuthedHeaders = new Headers(fetchInit(3).headers);
    expect(firstAuthedHeaders.get('Authorization')).toBe('Bearer token-1');
  });

  it('attempts anonymous-first for multipart transcribe requests', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { text: 'ok' })); // anonymous transcribe

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), 'sample.wav');

    const response = await fetchWorkerWithAuth(
      'https://worker.example/transcribe',
      {
        method: 'POST',
        body: form,
      },
      {
        sessionSlug: '',
        preferAnonymous: true,
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch().mock.calls[0][0])).toBe('https://worker.example/transcribe');

    const anonHeaders = new Headers(fetchInit(0).headers);
    expect(anonHeaders.get('X-Group-Slug')).toBe('general');
    expect(anonHeaders.get('Authorization')).toBeNull();
  });

  it('retries auth login when on-chain gate reads are temporarily unavailable', async () => {
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' })) // auth/nonce attempt 1
      .mockResolvedValueOnce(jsonResp(403, { error: 'Access denied: on-chain gate data unavailable.' })) // auth/login attempt 1
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-2' })) // auth/nonce attempt 2
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-2', exp: Math.floor(Date.now() / 1000) + 3600 })) // auth/login attempt 2
      .mockResolvedValueOnce(jsonResp(200, { ok: true })); // authed request

    const response = await fetchWorkerWithAuth(
      'https://worker.example/arweave/upload',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: '{"ok":true}', contentType: 'application/json' }),
      },
      {
        sessionSlug: 'test-8',
        context: {
          account: TEST_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        },
      },
    );

    expect(response.status).toBe(200);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(5);
    expect(String(mockFetch().mock.calls[0][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[1][0])).toMatch(/\/auth\/login$/);
    expect(String(mockFetch().mock.calls[2][0])).toMatch(/\/auth\/nonce$/);
    expect(String(mockFetch().mock.calls[3][0])).toMatch(/\/auth\/login$/);

    const authedHeaders = new Headers(fetchInit(4).headers);
    expect(authedHeaders.get('Authorization')).toBe('Bearer token-2');
  });
});

describe('workerAuth sign-ins the page starts by itself', () => {
  const originalFetch = fetchRuntime.fetch;
  const context = { account: TEST_ADDRESS, providerLike: 'passkey_eoa', chainId: 84532 };
  const options = { sessionConfig: { slug: 'debate' }, context, workerUrl: 'https://worker.example' };
  const nonceCalls = () => mockFetch().mock.calls.filter(([url]) => /\/auth\/nonce$/.test(String(url))).length;
  let unlocked = false;
  let unlockLeftMs = Infinity;
  // A passkey wallet signs without a prompt only while unlocked; any other wallet always asks.
  const pickWallet = (wallet: string) => {
    const { cryptoUtils } = jest.requireMock<{
      cryptoUtils: Pick<jest.Mocked<typeof import('../crypto/cryptography').cryptoUtils>, '_getProvider'>;
    }>('../crypto/cryptography.js');
    cryptoUtils._getProvider.mockImplementation(() =>
      wallet === 'passkey'
        ? {
            isPasskeyEoa: true,
            isUnlocked: (forMs = 0) => unlocked && forMs < unlockLeftMs,
            request: mockProviderRequest,
          }
        : { request: mockProviderRequest },
    );
  };
  const signIns = () =>
    jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(200, { nonce: 'nonce-1' }))
      .mockResolvedValueOnce(jsonResp(200, { token: 'token-1', exp: Math.floor(Date.now() / 1000) + 3600 }));

  beforeEach(() => {
    jest.clearAllMocks();
    mockProviderRequest.mockImplementation(defaultProviderRequest);
    unlocked = false;
    unlockLeftMs = Infinity;
    pickWallet('passkey');
  });

  afterEach(() => {
    fetchRuntime.fetch = originalFetch;
  });

  it('never signs in when that would ask, for a locked passkey wallet or any other wallet', async () => {
    fetchRuntime.fetch = signIns();
    for (const wallet of ['passkey', 'extension']) {
      pickWallet(wallet);
      const failure = await getWorkerSessionToken({ ...options, prompt: false }).catch((error) => error);
      expect(isWorkerSignInNeededError(failure)).toBe(true);
    }
    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
    // Something the person does may still ask.
    await expect(getWorkerSessionToken(options)).resolves.toBe('token-1');
    expect(nonceCalls()).toBe(1);
  });

  it('signs in silently while the passkey wallet is unlocked, and uses a held token once it locks', async () => {
    fetchRuntime.fetch = signIns();
    unlocked = true;
    await expect(getWorkerSessionToken({ ...options, prompt: false })).resolves.toBe('token-1');
    unlocked = false;
    await expect(getWorkerSessionToken({ ...options, prompt: false })).resolves.toBe('token-1');
    expect(nonceCalls()).toBe(1);
  });

  it('returns the refusal, never a prompt, for a read whose sign-in would have to ask', async () => {
    const denial = {
      error: 'Anonymous access denied: AI/transcribe require open default+ai gates or a request apiKey.',
    };
    fetchRuntime.fetch = jest
      .fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>()
      .mockResolvedValueOnce(jsonResp(403, denial));
    const anonymous = await fetchWorkerWithAuth(
      'https://worker.example/storage/list',
      { method: 'GET' },
      { ...options, preferAnonymous: true, prompt: false },
    );
    expect(anonymous.status).toBe(403);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);

    const failure = await fetchWorkerWithAuth('https://worker.example/groups/list', {}, { ...options, prompt: false })
      .then(() => null)
      .catch((error) => error);
    expect(isWorkerSignInNeededError(failure)).toBe(true);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports a lapsed sign-in as refused instead of asking the person to sign in again', async () => {
    fetchRuntime.fetch = signIns().mockResolvedValueOnce(jsonResp(401, { error: 'Invalid token.' }));
    unlocked = true;
    await getWorkerSessionToken(options);
    unlocked = false;
    const response = await fetchWorkerWithAuth('https://worker.example/groups/list', {}, { ...options, prompt: false });
    expect(response.status).toBe(401);
    expect(nonceCalls()).toBe(1);
    expect(await getCachedWorkerSessionToken(options)).toBe('');
  });

  it('leaves a sign-in the unlock may not outlast to something the person does', async () => {
    fetchRuntime.fetch = signIns();
    unlocked = true;
    unlockLeftMs = 5 * 1000; // locks before a nonce round trip and its retries surely finish
    const failure = await getWorkerSessionToken({ ...options, prompt: false }).catch((error) => error);
    expect(isWorkerSignInNeededError(failure)).toBe(true);
    expect(fetchRuntime.fetch).not.toHaveBeenCalled();
  });

  it('keeps a token refused only a newer scope, unless a new one signs in without asking', async () => {
    let logins = 0;
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url) => {
      if (String(url).endsWith('/auth/nonce')) return jsonResp(200, { nonce: `nonce-${logins + 1}` });
      if (String(url).endsWith('/auth/login')) {
        logins += 1;
        return jsonResp(200, { token: `token-${logins}`, exp: Math.floor(Date.now() / 1000) + 3600 });
      }
      return jsonResp(403, { error: 'Token missing groups scope.' });
    });
    await getWorkerSessionToken(options);
    noteWorkerAccessChanged(); // e.g. the person joins a group
    const read = () => fetchWorkerWithAuth('https://worker.example/groups/list', {}, { ...options, prompt: false });
    expect((await read()).status).toBe(403);
    // Their next action still uses the token rather than asking again.
    expect(await getCachedWorkerSessionToken(options)).toBe('token-1');
    expect(logins).toBe(1);
    unlocked = true;
    expect((await read()).status).toBe(403);
    expect(logins).toBe(2);
  });
});

describe('SIWE signed Worker resources', () => {
  it.each([
    [{ sessionId: CANONICAL_SESSION_ID, sessionSlug: 'edge' }, `urn:context-engine:session:id:${CANONICAL_SESSION_ID}`],
    [{ sessionSlug: 'edge' }, 'urn:context-engine:session:slug:edge'],
    [{ sessionSlug: 'general' }, 'urn:context-engine:session:slug:'],
  ])('binds the Worker origin and resolved session %j', (identity, resource) => {
    const message = buildSiweMessage({
      address: TEST_ADDRESS,
      nonce: 'fixture-nonce',
      domain: 'app.example',
      uri: 'https://app.example',
      workerUrl: 'https://worker.example/custom-prefix/',
      ...identity,
    });
    expect(message).toContain(`\nResources:\n- https://worker.example\n- ${resource}`);
    expect(message).toContain('URI: https://app.example');
  });
});
