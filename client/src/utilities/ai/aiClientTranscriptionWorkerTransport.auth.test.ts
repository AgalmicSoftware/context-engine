import {
  SIGN_IN_TO_SEND,
  uploadAudioForDiarizedTranscription,
  uploadAudioForTranscription,
  type TranscriptionUploadOptions,
} from './aiClientTranscriptionWorkerTransport';
import { clearAllWorkerSessionTokens } from '../worker/workerAuth.js';
import store from '../../store.js';

const TEST_ADDRESS = '0x00000000000000000000000000000000000000aa';
const WORKER_URL = 'https://worker.example';
const ANONYMOUS_DENIAL = 'Anonymous access denied: AI/transcribe require open default+ai gates or a request apiKey.';
const mockSignMessage = jest.fn(async (_message: string) => '0xfixture-signature');
const mockProviderRequest = jest.fn(async (_request: { method: string }) => [TEST_ADDRESS]);

jest.mock('ethers', () => ({
  ethers: {
    providers: {
      Web3Provider: class {
        getSigner() {
          return { signMessage: mockSignMessage };
        }
      },
    },
  },
}));
jest.mock('../../store.js', () => ({
  __esModule: true,
  default: { getState: jest.fn() },
}));
jest.mock('../crypto/cryptography.js', () => ({
  cryptoUtils: { _getProvider: () => ({ request: mockProviderRequest }) },
}));
jest.mock('../worker/corsProxy.js', () => ({
  getCorsProxyUrlOrThrow: jest.fn(async () => WORKER_URL),
}));
jest.mock('../../variables/appConfig.js', () => ({ USE_ONCHAIN_SESSION_REGISTRY: true }));
jest.mock('../session/sessionRegistryReader.js', () => ({ getRegistrySessionConfig: () => null }));
jest.mock('../logging.js', () => ({
  createLogger: () => ({ log: jest.fn(), warn: jest.fn(), error: jest.fn() }),
}));

type ResponseFixture = Partial<Omit<Response, 'clone'>> & { clone?: () => ResponseFixture };
type FetchFixture = (...args: Parameters<typeof fetch>) => Promise<ResponseFixture>;
const requestInit = (options?: RequestInit): RequestInit => {
  if (!options) throw new Error('Expected fetch request options');
  return options;
};
const uploadBody = (options?: RequestInit): FormData => {
  const body = requestInit(options).body;
  if (!(body instanceof FormData)) throw new Error('Expected an audio upload form');
  return body;
};
const uploadedFile = (options?: RequestInit): File => {
  const file = uploadBody(options).get('file');
  if (!(file instanceof File)) throw new Error('Expected the uploaded audio file');
  return file;
};
const fetchRuntime: { fetch: FetchFixture } = global;
const storeGetState = jest.mocked<
  () => {
    profile: Partial<ReturnType<typeof store.getState>['profile']>;
    sessionState: Partial<ReturnType<typeof store.getState>['sessionState']>;
  }
>(store.getState);

const jsonResponse = (
  status: number,
  body: unknown,
): Pick<Response, 'status' | 'ok' | 'json' | 'text'> & { clone: () => ResponseFixture } => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
  clone: () => jsonResponse(status, body),
});

const transport = {
  endpoint: `${WORKER_URL}/transcribe`,
  baseUrl: WORKER_URL,
  sessionSlug: 'audio-session',
  transcriptionCfg: { provider: 'openai', model: 'whisper-1' },
};
const audio = () => new Blob(['fixture audio'], { type: 'audio/wav' });
const upload = (options?: TranscriptionUploadOptions) => uploadAudioForTranscription(audio(), transport, options);

describe('transcription through worker authentication', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    clearAllWorkerSessionTokens();
    localStorage.clear();
    storeGetState.mockReturnValue({
      profile: { account: TEST_ADDRESS, provider: 'wagmi', network: { id: 11155420 } },
      sessionState: {},
    });
    mockProviderRequest.mockResolvedValue([TEST_ADDRESS]);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    clearAllWorkerSessionTokens();
  });

  it.each([false, true])('keeps open-session transcription anonymous (signed in: %s)', async (signedIn) => {
    if (!signedIn) {
      storeGetState.mockReturnValue({ profile: {}, sessionState: {} });
      mockProviderRequest.mockResolvedValue([]);
    }
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResponse(200, { text: 'public transcript' }),
    );

    await expect(upload()).resolves.toBe('public transcript');
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
    expect(
      new Headers(requestInit(jest.mocked(fetchRuntime.fetch).mock.calls[0][1]).headers).get('Authorization'),
    ).toBeNull();
    expect(mockProviderRequest).not.toHaveBeenCalled();
    expect(mockSignMessage).not.toHaveBeenCalled();
  });

  // A different credentials mode or request mode would put them on separate connections.
  it('sends the keep-alive request the same way as the upload it protects', async () => {
    jest.useFakeTimers();
    try {
      const pending: { answer?: (response: ResponseFixture) => void } = {};
      fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>((url) =>
        String(url).endsWith('/capabilities')
          ? Promise.resolve(jsonResponse(200, {}))
          : new Promise((resolve) => {
              pending.answer = resolve;
            }),
      );
      const result = upload();
      await jest.advanceTimersByTimeAsync(20_000);
      const [[postUrl, post], [pingUrl, ping]] = jest.mocked(fetchRuntime.fetch).mock.calls;
      expect([postUrl, pingUrl]).toEqual([`${WORKER_URL}/transcribe`, `${WORKER_URL}/capabilities`]);
      expect(requestInit(ping).credentials).toBe(requestInit(post).credentials);
      expect(requestInit(ping).mode).toBe(requestInit(post).mode);
      if (!pending.answer) throw new Error('Expected the pending upload');
      pending.answer(jsonResponse(200, { text: 'public transcript' }));
      await expect(result).resolves.toBe('public transcript');
    } finally {
      jest.useRealTimers();
    }
  });

  it('authenticates a signed-in holder after anonymous denial and reuses the session token', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, options) => {
      if (String(url).endsWith('/auth/nonce')) return jsonResponse(200, { nonce: 'fixture-nonce' });
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, { token: 'fixture-holder-token', exp: Math.floor(Date.now() / 1000) + 3600 });
      }
      return new Headers(requestInit(options).headers).get('Authorization') === 'Bearer fixture-holder-token'
        ? jsonResponse(200, { text: 'session key transcript' })
        : jsonResponse(403, { error: ANONYMOUS_DENIAL });
    });

    await expect(upload()).resolves.toBe('session key transcript');
    await expect(upload()).resolves.toBe('session key transcript');

    const uploads = jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/transcribe'));
    // The tab remembers the refusal, so the second upload is sent signed in at once.
    expect(uploads).toHaveLength(3);
    expect(uploads.map(([, options]) => new Headers(requestInit(options).headers).get('Authorization'))).toEqual([
      null,
      'Bearer fixture-holder-token',
      'Bearer fixture-holder-token',
    ]);
    for (const [, options] of uploads) {
      expect(new Headers(requestInit(options).headers).get('X-Group-Slug')).toBe('audio-session');
      expect(uploadBody(options).get('apiKey')).toBeNull();
      expect(uploadedFile(options).size).toBeGreaterThan(0);
    }
    expect(uploadBody(uploads[0][1])).toBe(uploadBody(uploads[1][1]));
    expect(
      jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/auth/login')),
    ).toHaveLength(1);
    expect(mockSignMessage).toHaveBeenCalledTimes(1);
    expect(mockSignMessage).toHaveBeenCalledWith(
      expect.stringContaining('urn:context-engine:session:slug:audio-session'),
    );
  });

  it('keeps a signed-out gated-session denial without requesting wallet connection or a signature', async () => {
    storeGetState.mockReturnValue({ profile: {}, sessionState: {} });
    mockProviderRequest.mockResolvedValue([]);
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async () =>
      jsonResponse(403, { error: ANONYMOUS_DENIAL }),
    );

    await expect(upload()).rejects.toThrow(ANONYMOUS_DENIAL);
    expect(fetchRuntime.fetch).toHaveBeenCalledTimes(1);
    expect(mockSignMessage).not.toHaveBeenCalled();
    expect(mockProviderRequest.mock.calls.map(([request]) => request.method)).not.toContain('eth_requestAccounts');
  });

  it('preserves terminal scope denial without requesting another signature', async () => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url, options) => {
      if (String(url).endsWith('/auth/nonce')) return jsonResponse(200, { nonce: 'fixture-nonce' });
      if (String(url).endsWith('/auth/login')) {
        return jsonResponse(200, { token: 'fixture-no-scope-token', exp: Math.floor(Date.now() / 1000) + 3600 });
      }
      return jsonResponse(403, {
        error: new Headers(requestInit(options).headers).has('Authorization')
          ? 'Token missing transcribe scope'
          : ANONYMOUS_DENIAL,
      });
    });

    await expect(upload()).rejects.toThrow('Token missing transcribe scope');
    const uploads = jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/transcribe'));
    expect(uploads.map(([, options]) => new Headers(requestInit(options).headers).get('Authorization'))).toEqual([
      null,
      'Bearer fixture-no-scope-token',
    ]);
    expect(
      jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/auth/login')),
    ).toHaveLength(1);
    expect(mockSignMessage).toHaveBeenCalledTimes(1);

    await expect(upload()).rejects.toThrow('Token missing transcribe scope');
    expect(
      jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/auth/login')),
    ).toHaveLength(1);
    expect(mockSignMessage).toHaveBeenCalledTimes(1);
  });

  // Recording uploads run while the person talks: a passkey or wallet prompt then would interrupt the room.
  it.each<[string, () => Promise<unknown>]>([
    ['plain', () => upload({ prompt: false })],
    ['labelled', () => uploadAudioForDiarizedTranscription(audio(), transport, { prompt: false })],
  ])('fails a background %s upload that needs a signature, without asking for one', async (_kind, send) => {
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url) => {
      if (String(url).endsWith('/auth/nonce')) return jsonResponse(200, { nonce: 'fixture-nonce' });
      return jsonResponse(403, { error: ANONYMOUS_DENIAL });
    });

    const failure: unknown = await send().catch((error: unknown) => error);
    expect(failure).toHaveProperty('message', SIGN_IN_TO_SEND);
    expect(failure).toHaveProperty('status', 403);
    expect(mockSignMessage).not.toHaveBeenCalled();
    expect(
      jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/transcribe')),
    ).toHaveLength(1);
  });

  it.each([true, false])('says what lifts a refused invite in the background (signed in: %s)', async (signedIn) => {
    const refusal = 'This invite link no longer opens this session.';
    if (!signedIn) storeGetState.mockReturnValue({ profile: {}, sessionState: {} });
    fetchRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>(async (url) =>
      String(url).endsWith('/auth/nonce')
        ? jsonResponse(200, { nonce: 'fixture-nonce' })
        : jsonResponse(403, { error: refusal, reason: 'private_session_invite_invalid' }),
    );
    await expect(upload({ prompt: false })).rejects.toThrow(signedIn ? SIGN_IN_TO_SEND : refusal);
    expect(mockSignMessage).not.toHaveBeenCalled();
  });
});
