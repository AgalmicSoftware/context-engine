import { takeGoogleAnswer, sendGooglePopupReply } from './googleOAuth';
import fs from 'node:fs';
import path from 'node:path';
import { rememberGoogleKeptAccount, readGoogleKeptAccount, forgetGoogleKeptAccount } from './googleSignIn';
import { startGoogleTabSignIn } from './googleTab';
import { createLoginFile, openLoginFile, LoginFileOtherAccountError } from '../../wallet/keystore/loginFile';
import {
  GOOGLE_CALLBACK_PATH,
  GOOGLE_CHANNEL,
  GOOGLE_LOGIN_FILE_NAME,
  GoogleSignInError,
  buildGoogleAuthorizeUrl,
  fetchOrCreateGoogleLoginFile,
  readGoogleLoginFile,
  requestGoogleAccess,
  signInWithGoogle,
  readGoogleEmail,
} from './googleLoginFile';

const FOLDER_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const ORIGIN = 'https://example.test';

// One channel shared by every page of a site, as a browser's is: a message reaches every other open end.
class FakeChannel {
  static ends = new Map<string, Set<FakeChannel>>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    if (!FakeChannel.ends.has(name)) FakeChannel.ends.set(name, new Set());
    FakeChannel.ends.get(name)?.add(this);
  }
  postMessage(data: unknown) {
    for (const end of FakeChannel.ends.get(this.name) || []) if (end !== this) end.onmessage?.({ data });
  }
  close() {
    FakeChannel.ends.get(this.name)?.delete(this);
  }
}

const answerFromGoogle = (data: Record<string, unknown>) => {
  const callback = new FakeChannel(GOOGLE_CHANNEL);
  callback.postMessage(data);
  callback.close();
};

/** A window as openGoogleWindow gives one: it records where it was sent, and whether it was closed. */
const makeWindow = () => {
  const googleWindow = { location: { href: '' }, closed: false, close: jest.fn() };
  googleWindow.close.mockImplementation(() => {
    googleWindow.closed = true;
  });
  return googleWindow;
};
const asWindow = (googleWindow: ReturnType<typeof makeWindow>) => googleWindow as unknown as Window;
const stateOf = (googleWindow: ReturnType<typeof makeWindow>) =>
  new URL(googleWindow.location.href).searchParams.get('state') || '';

/**
 * Google's folder for one site in one Google account: what the Drive calls this code makes would meet. Files
 * are kept in the order they were made.
 */
const makeDrive = (
  files: { id: string; createdTime: string; text: string }[] = [],
  // How many times Google's list leaves out the files made in this run: its list can be behind a new file.
  { listsBehind = 0 }: { listsBehind?: number } = {},
) => {
  const there = files.length;
  let behind = listsBehind;
  const calls: { method: string; url: string; authorization: string }[] = [];
  const fetchImpl = jest.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method || 'GET';
    calls.push({ method, url: url.href, authorization: (init.headers as Record<string, string>).Authorization });
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
    if (url.pathname === '/drive/v3/about') {
      expect(url.searchParams.get('fields')).toBe('user(emailAddress)');
      return json({ user: { emailAddress: '[redacted-email]' } });
    }
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      expect(url.searchParams.get('spaces')).toBe('appDataFolder');
      const listed = behind > 0 ? files.slice(0, there) : files;
      if (files.length > there) behind -= 1;
      return json({ files: listed.map(({ id, createdTime }) => ({ id, createdTime })) });
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const body = String(init.body);
      expect(body).toContain(`"name":"${GOOGLE_LOGIN_FILE_NAME}"`);
      expect(body).toContain('"parents":["appDataFolder"]');
      const boundary = /boundary=(\S+)/.exec((init.headers as Record<string, string>)['Content-Type'])?.[1] || '';
      const text = body.split(`--${boundary}`)[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      files.push({ id: `made-${files.length + 1}`, createdTime: `2026-12-14T10:00:0${files.length}Z`, text });
      return json({ id: files[files.length - 1].id });
    }
    const file = files.find(({ id }) => url.pathname === `/drive/v3/files/${id}`);
    if (file && url.searchParams.get('alt') === 'media') {
      return { ok: true, status: 200, json: async () => JSON.parse(file.text), text: async () => file.text };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  }) as unknown as typeof fetch;
  return { files, calls, fetchImpl };
};

beforeEach(() => {
  FakeChannel.ends.clear();
  (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = FakeChannel;
});

afterEach(() => {
  delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  jest.useRealTimers();
});

describe("Google's sign-in address", () => {
  it('asks for an access token for the one folder alone, on this site only, and for which account', () => {
    const url = new URL(buildGoogleAuthorizeUrl({ clientId: 'client-1', origin: ORIGIN, state: 'abc' }));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-1',
      redirect_uri: `${ORIGIN}${GOOGLE_CALLBACK_PATH}`,
      response_type: 'token',
      // Alone: beside "openid email" Google shows the folder as a box that starts unticked.
      scope: FOLDER_SCOPE,
      state: 'abc',
      prompt: 'select_account',
    });
  });

  it('goes to the account this browser last used here, where one is known', () => {
    const url = new URL(
      buildGoogleAuthorizeUrl({ clientId: 'client-1', origin: ORIGIN, state: 'abc', loginHint: '[redacted-email]' }),
    );
    expect(url.searchParams.get('login_hint')).toBe('[redacted-email]');
    expect(url.searchParams.has('prompt')).toBe(false);
  });
});

describe("waiting for Google's answer", () => {
  it('takes the token from the answer that carries its own state, and from no other', async () => {
    const googleWindow = makeWindow();
    const access = requestGoogleAccess({ clientId: 'client-1', googleWindow: asWindow(googleWindow), origin: ORIGIN });
    expect(new URL(googleWindow.location.href).searchParams.get('redirect_uri')).toBe(
      `${ORIGIN}${GOOGLE_CALLBACK_PATH}`,
    );
    // Another tab's sign-in, or a page that opened the callback address with a token of its own choosing.
    answerFromGoogle({ state: 'someone-else', accessToken: 'planted', scope: FOLDER_SCOPE });
    answerFromGoogle({ state: stateOf(googleWindow), accessToken: 'token-1', scope: FOLDER_SCOPE });
    await expect(access).resolves.toBe('token-1');
    expect(FakeChannel.ends.get(GOOGLE_CHANNEL)?.size).toBe(0);
  });

  it('takes an answer that does not say what was granted: Google refuses the folder itself if it was not', async () => {
    const googleWindow = makeWindow();
    const access = requestGoogleAccess({ clientId: 'client-1', googleWindow: asWindow(googleWindow), origin: ORIGIN });
    answerFromGoogle({ state: stateOf(googleWindow), accessToken: 'token-1', scope: '' });
    await expect(access).resolves.toBe('token-1');
  });

  it('makes a state that cannot be guessed, new for each request', () => {
    const first = makeWindow();
    const second = makeWindow();
    void requestGoogleAccess({ clientId: 'c', googleWindow: asWindow(first), origin: ORIGIN }).catch(() => undefined);
    void requestGoogleAccess({ clientId: 'c', googleWindow: asWindow(second), origin: ORIGIN }).catch(() => undefined);
    expect(stateOf(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(stateOf(second)).not.toBe(stateOf(first));
  });

  it.each([
    [{ error: 'access_denied' }, 'cancelled'],
    [{ error: 'server_error' }, 'refused'],
    // Signed in without the folder: there is nowhere to keep the file.
    [{ accessToken: 'token-1', scope: 'openid email' }, 'folder_not_allowed'],
  ])('fails plainly on %j', async (answer, reason) => {
    const googleWindow = makeWindow();
    const access = requestGoogleAccess({ clientId: 'c', googleWindow: asWindow(googleWindow), origin: ORIGIN });
    answerFromGoogle({ state: stateOf(googleWindow), ...answer });
    await expect(access).rejects.toMatchObject({ name: 'GoogleSignInError', reason });
  });

  it('fails where the browser opened no window', async () => {
    await expect(requestGoogleAccess({ clientId: 'c', googleWindow: null, origin: ORIGIN })).rejects.toMatchObject({
      reason: 'window_blocked',
    });
  });

  it('stops on Cancel, closes the window, and takes no answer after that', async () => {
    const googleWindow = makeWindow();
    const cancel = new AbortController();
    const access = requestGoogleAccess({
      clientId: 'c',
      googleWindow: asWindow(googleWindow),
      origin: ORIGIN,
      signal: cancel.signal,
    });
    cancel.abort();
    await expect(access).rejects.toMatchObject({ reason: 'cancelled' });
    expect(googleWindow.close).toHaveBeenCalled();
    expect(FakeChannel.ends.get(GOOGLE_CHANNEL)?.size).toBe(0);
  });

  it('stops waiting after a while', async () => {
    jest.useFakeTimers();
    const access = requestGoogleAccess({
      clientId: 'c',
      googleWindow: asWindow(makeWindow()),
      origin: ORIGIN,
      waitMs: 1000,
    });
    const outcome = expect(access).rejects.toMatchObject({ reason: 'timed_out' });
    jest.advanceTimersByTime(1001);
    await outcome;
  });
});

describe("the login file in the person's Google account", () => {
  it('is made, saved and read back the first time, and only read after that', async () => {
    const drive = makeDrive();
    const createFileText = jest.fn(() => createLoginFile().text);
    const first = await fetchOrCreateGoogleLoginFile({ token: 't', createFileText, fetchImpl: drive.fetchImpl });
    expect(first.created).toBe(true);
    expect(drive.files).toHaveLength(1);
    // What is used is what Google holds.
    expect(first.text).toBe(drive.files[0].text);

    const second = await fetchOrCreateGoogleLoginFile({ token: 't', createFileText, fetchImpl: drive.fetchImpl });
    expect(second).toEqual({ text: first.text, created: false });
    expect(createFileText).toHaveBeenCalledTimes(1);
    expect(drive.files).toHaveLength(1);
    expect(drive.calls.every(({ authorization }) => authorization === 'Bearer t')).toBe(true);
  });

  it('reads the new file by the id Google gave it where the list is a moment behind', async () => {
    const drive = makeDrive([], { listsBehind: 1 });
    const file = await fetchOrCreateGoogleLoginFile({
      token: 't',
      createFileText: () => createLoginFile().text,
      fetchImpl: drive.fetchImpl,
    });
    expect(file).toEqual({ text: drive.files[0].text, created: true });
    expect(drive.files).toHaveLength(1);
    // The next sign-in, with the list caught up, is the same account.
    await expect(fetchOrCreateGoogleLoginFile({ token: 't', fetchImpl: drive.fetchImpl })).resolves.toEqual({
      text: file.text,
      created: false,
    });
  });

  it('takes another device\u2019s older file over the one just made', async () => {
    const drive = makeDrive();
    const older = createLoginFile().text;
    const file = await fetchOrCreateGoogleLoginFile({
      token: 't',
      createFileText: () => {
        // Saved by another device between this one's look and its own save.
        drive.files.push({ id: 'other-device', createdTime: '2026-12-14T09:59:59Z', text: older });
        return createLoginFile().text;
      },
      fetchImpl: drive.fetchImpl,
    });
    expect(drive.files).toHaveLength(2);
    expect(file).toEqual({ text: older, created: true });
  });

  it('takes the older file where two devices each made one', async () => {
    const older = createLoginFile().text;
    const drive = makeDrive([
      { id: 'b', createdTime: '2026-12-14T10:00:05Z', text: createLoginFile().text },
      { id: 'a', createdTime: '2026-12-14T10:00:01Z', text: older },
    ]);
    const file = await fetchOrCreateGoogleLoginFile({
      token: 't',
      createFileText: () => createLoginFile().text,
      fetchImpl: drive.fetchImpl,
    });
    expect(file).toEqual({ text: older, created: false });
  });

  it('gives a Google account no file where none was asked for', async () => {
    const drive = makeDrive();
    await expect(fetchOrCreateGoogleLoginFile({ token: 't', fetchImpl: drive.fetchImpl })).rejects.toMatchObject({
      reason: 'no_file',
    });
    expect(drive.files).toHaveLength(0);
  });

  it('says so where Google refuses the folder, or cannot be reached', async () => {
    const refused = jest.fn(async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
    await expect(
      fetchOrCreateGoogleLoginFile({ token: 't', createFileText: () => '', fetchImpl: refused }),
    ).rejects.toMatchObject({
      reason: 'folder_not_allowed',
      // One permission is asked, so there is no box to tick: the message names what else will work.
      message:
        'Google refused access to the folder that keeps your login file. Try another Google account or another sign-in method.',
    });
    const offline = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(
      fetchOrCreateGoogleLoginFile({ token: 't', createFileText: () => '', fetchImpl: offline }),
    ).rejects.toBeInstanceOf(GoogleSignInError);
  });
});

describe('signing in with Google', () => {
  const answerSoon = (googleWindow: ReturnType<typeof makeWindow>) =>
    setTimeout(() => answerFromGoogle({ state: stateOf(googleWindow), accessToken: 'token-1', scope: FOLDER_SCOPE }));

  it('signs in with the file Google holds: a new account the first time, the same one from then on', async () => {
    const drive = makeDrive();
    const signInWithLoginFile = jest.fn(
      async (text: string, _password?: string, _options?: { expectedAddress?: string | null }) =>
        (await openLoginFile(text)).address,
    );
    const signIn = async () => {
      const googleWindow = makeWindow();
      answerSoon(googleWindow);
      return signInWithGoogle({
        clientId: 'client-1',
        googleWindow: asWindow(googleWindow),
        fetchImpl: drive.fetchImpl,
        signInWithLoginFile,
      });
    };
    const first = await signIn();
    expect(first.email).toBe('[redacted-email]');
    expect(first.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(await signIn()).toEqual(first);
    expect(drive.files).toHaveLength(1);
    // No password, and no account expected: any account's file is taken at a fresh sign-in.
    expect(signInWithLoginFile).toHaveBeenLastCalledWith(drive.files[0].text, undefined, undefined);
    // The token went to Google and nowhere else.
    expect(drive.calls.every(({ url }) => new URL(url).hostname === 'www.googleapis.com')).toBe(true);
  });

  it.each(['missing', 'different'])(
    'offers a new account choice after a %s Google file on renewal',
    async (failure) => {
      const previous = global.fetch;
      const expectedAddress = '0x' + '1'.repeat(40);
      try {
        rememberGoogleKeptAccount({ address: expectedAddress, email: '[redacted-email]' });
        const drive = makeDrive(
          failure === 'missing' ? [] : [{ id: 'a', createdTime: '2026-12-14T10:00:01Z', text: createLoginFile().text }],
        );
        global.fetch = drive.fetchImpl as typeof fetch;
        const signInWithLoginFile = jest.fn(async () => {
          throw new LoginFileOtherAccountError();
        });
        await expect(
          signInWithGoogle({
            expectedAddress,
            tabAnswer: { accessToken: 'synthetic', scope: FOLDER_SCOPE },
            signInWithLoginFile,
          }),
        ).rejects.toMatchObject({ reason: 'no_file' });
        expect(drive.calls.every((call) => call.method === 'GET')).toBe(true);
        expect(signInWithLoginFile).toHaveBeenCalledTimes(failure === 'missing' ? 0 : 1);
        let target = '';
        startGoogleTabSignIn(
          'test',
          (link) => {
            target = link;
          },
          readGoogleKeptAccount(expectedAddress)!,
        );
        expect(new URL(target).searchParams.get('prompt')).toBe('select_account');
        expect(new URL(target).searchParams.has('login_hint')).toBe(false);
      } finally {
        global.fetch = previous;
        sessionStorage.clear();
        forgetGoogleKeptAccount();
      }
    },
  );
  it('makes no file where the page already shows an account, and passes that account to the wallet', async () => {
    const drive = makeDrive();
    const signInWithLoginFile = jest.fn();
    const googleWindow = makeWindow();
    answerSoon(googleWindow);
    await expect(
      signInWithGoogle({
        clientId: 'client-1',
        googleWindow: asWindow(googleWindow),
        fetchImpl: drive.fetchImpl,
        signInWithLoginFile,
        expectedAddress: '0x00000000000000000000000000000000000000aa',
      }),
    ).rejects.toMatchObject({ reason: 'no_file' });
    expect(drive.files).toHaveLength(0);
    expect(signInWithLoginFile).not.toHaveBeenCalled();

    const kept = createLoginFile();
    const withFile = makeDrive([{ id: 'a', createdTime: '2026-12-14T10:00:01Z', text: kept.text }]);
    const second = makeWindow();
    answerSoon(second);
    signInWithLoginFile.mockResolvedValue(kept.address);
    await signInWithGoogle({
      clientId: 'client-1',
      googleWindow: asWindow(second),
      fetchImpl: withFile.fetchImpl,
      signInWithLoginFile,
      expectedAddress: kept.address,
    });
    expect(signInWithLoginFile).toHaveBeenCalledWith(kept.text, undefined, { expectedAddress: kept.address });
  });

  it('signs no one in where Cancel came while Google was answering', async () => {
    const drive = makeDrive();
    const signInWithLoginFile = jest.fn();
    const cancel = new AbortController();
    const googleWindow = makeWindow();
    setTimeout(() => {
      answerFromGoogle({ state: stateOf(googleWindow), accessToken: 'token-1', scope: FOLDER_SCOPE });
      // The token is in hand and the folder is being read.
      cancel.abort();
    });
    await expect(
      signInWithGoogle({
        clientId: 'client-1',
        googleWindow: asWindow(googleWindow),
        fetchImpl: drive.fetchImpl,
        signInWithLoginFile,
        signal: cancel.signal,
      }),
    ).rejects.toMatchObject({ reason: 'cancelled' });
    expect(signInWithLoginFile).not.toHaveBeenCalled();
  });

  it("hands back the account's own file to download, and no other account's", async () => {
    const kept = createLoginFile();
    const drive = makeDrive([{ id: 'a', createdTime: '2026-12-14T10:00:01Z', text: kept.text }]);
    const read = (expectedAddress: string) => {
      const googleWindow = makeWindow();
      answerSoon(googleWindow);
      return readGoogleLoginFile({
        clientId: 'client-1',
        googleWindow: asWindow(googleWindow),
        fetchImpl: drive.fetchImpl,
        expectedAddress,
      });
    };
    const file = await read(kept.address.toLowerCase());
    expect(file.text).toBe(kept.text);
    expect(file.name).toMatch(/^ContextEngine-Login-.*\.json$/);
    await expect(read(createLoginFile().address)).rejects.toMatchObject({ reason: 'no_file' });
  });
});

describe("the page Google's window comes back to", () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../../../oauth/google-callback.html'), 'utf8');

  it('takes the answer out of the address before replying to the window that asked', () => {
    const listener = new FakeChannel(GOOGLE_CHANNEL);
    const heard: unknown[] = [];
    listener.onmessage = ({ data }) => heard.push(data);
    const page = {
      location: { hash: `#state=abc&access_token=token-1&scope=${FOLDER_SCOPE}`, pathname: '/x' },
      history: { replaceState: jest.fn() },
    };
    const answer = takeGoogleAnswer(page as unknown as Window);
    expect(page.history.replaceState).toHaveBeenCalledWith(null, '', '/x');
    sendGooglePopupReply(answer);
    expect(heard).toEqual([{ state: 'abc', accessToken: 'token-1', scope: FOLDER_SCOPE, error: '' }]);
  });

  it('runs only the dedicated callback entry, without inline or third-party scripts', () => {
    expect(html.match(/<script\b[^>]*>/g)).toEqual([
      '<script type="module" src="/src/utilities/session/googleCallback.ts">',
    ]);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).toContain('name="referrer" content="no-referrer"');
    expect(GOOGLE_CALLBACK_PATH).toBe('/oauth/google-callback.html');
  });
});

describe('the Google account’s email', () => {
  const reply = (body: unknown) =>
    jest.fn(async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;

  it('comes from Drive, and is empty where Drive names none', async () => {
    await expect(readGoogleEmail('token-1', reply({ user: { emailAddress: '[redacted-email]' } }))).resolves.toBe(
      '[redacted-email]',
    );
    await expect(readGoogleEmail('token-1', reply({}))).resolves.toBe('');
    await expect(readGoogleEmail('token-1', reply({ user: {} }))).resolves.toBe('');
  });
});
