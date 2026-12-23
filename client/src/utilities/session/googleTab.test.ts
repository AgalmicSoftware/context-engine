import { GOOGLE_CALLBACK_PATH, WAIT_MS, takeGoogleAnswer, googleAccessToken } from './googleOAuth';
import {
  GOOGLE_TAB_LEAVE,
  type GoogleLeaveDetail,
  rememberGoogleTabReturn,
  takeGoogleQuestionSubmit,
  returningGoogleSurvey,
} from './googleTab';
import { googleTabMayLoseEdits, preferGoogleTab, startGoogleTabSignIn, takeGoogleTabReturn } from './googleTab';

const client = 'unit.apps.googleusercontent.com';
const session = '/session/sample?worker=https%3A%2F%2Fexample.test&joinGroup=north';
const originalMedia = window.matchMedia;
const start = () => {
  let target = '';
  startGoogleTabSignIn(client, (url) => {
    target = url;
  });
  return new URL(target);
};

beforeEach(() => {
  window.history.replaceState(null, '', session);
  window.sessionStorage.clear();
  window.matchMedia = jest.fn().mockReturnValue({ matches: true });
});
afterEach(() => {
  window.matchMedia = originalMedia;
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  jest.restoreAllMocks();
});

it('takes a phone to Google in the same tab and restores the original session and group once', () => {
  expect(preferGoogleTab()).toBe(true);
  const url = start();
  const state = url.searchParams.get('state')!;
  expect(url.origin).toBe('https://accounts.google.com');
  expect(state).toMatch(/^tab\.[0-9a-f]{64}$/);
  expect(url.searchParams.get('redirect_uri')).toBe(location.origin + GOOGLE_CALLBACK_PATH);
  expect(url.searchParams.get('login_hint')).toBeNull();
  expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.appdata');
  expect(url.href).not.toContain('north');
  expect(takeGoogleTabReturn('tab.' + '0'.repeat(64), client)).toBeNull();
  const destination = new URL(takeGoogleTabReturn(state, client)!.destination);
  expect(destination.origin + destination.pathname).toBe(location.origin + '/session/sample');
  expect(destination.searchParams.get('joinGroup')).toBe('north');
  expect(destination.searchParams.get('worker')).toBe('https://example.test');
  expect(takeGoogleTabReturn(state, client)).toBeNull();
  expect(sessionStorage.length).toBe(0);
});

it('prioritizes an explicit typed Submit over an inactive interview kept in the same tab', () => {
  window.addEventListener(
    GOOGLE_TAB_LEAVE,
    (event) => {
      const { detail } = event as CustomEvent<GoogleLeaveDetail>;
      detail.interview = { scope: 'sample', since: Date.now() };
      detail.questions = { context: 'sample', answers: 'edited' };
    },
    { once: true },
  );
  const request = takeGoogleTabReturn(start().searchParams.get('state')!, client)!;
  expect(request.questions?.answers).toBe('edited');
  expect(request.interview).toBeUndefined();
  expect(new URL(request.destination).searchParams.has('mode')).toBe(false);
});

it.each([
  ['/context/session/sample/', '/context/session/sample/questions'],
  ['/session/sample/questions', '/session/sample/questions'],
  ['/session/sample/questions/results', '/session/sample/questions'],
  ['/session/sample/admin', '/session/sample/admin'],
  ['/questions', '/questions'],
  ['/survey/sample', '/survey/sample'],
])('keeps the full question list on a session return without rewriting unrelated routes at %s', (path, expected) => {
  window.history.replaceState(null, '', path + '?joinGroup=north#groupInvite=keep-here');
  window.addEventListener(
    GOOGLE_TAB_LEAVE,
    (event) => {
      const { detail } = event as CustomEvent<GoogleLeaveDetail>;
      detail.questions = { context: 'sample', answers: 'edited' };
      detail.questionView = 'list';
    },
    { once: true },
  );
  const url = start();
  const request = takeGoogleTabReturn(url.searchParams.get('state')!, client)!;
  expect(request.destination).toBe(location.origin + expected + '?joinGroup=north');
  expect(url.href).not.toMatch(/edited|sample|north|keep-here/);
});

it('returns from Google to a named survey within its original session, once', () => {
  const survey = { id: '0x' + 'ab'.repeat(32), slug: 'sample' };
  window.addEventListener(
    GOOGLE_TAB_LEAVE,
    (event) => {
      const { detail } = event as CustomEvent<GoogleLeaveDetail>;
      detail.questions = { context: 'sample', answers: 'edited', survey };
      detail.questionView = 'list';
    },
    { once: true },
  );
  const url = start();
  const request = takeGoogleTabReturn(url.searchParams.get('state')!, client)!;
  const destination = new URL(request.destination);
  expect(destination.pathname).toBe('/session/sample/questions');
  expect(destination.searchParams.get('joinGroup')).toBe('north');
  expect(destination.searchParams.get('worker')).toBe('https://example.test');
  expect(destination.href + url.href).not.toContain(survey.id);
  expect(url.href).not.toMatch(/edited|sample|north/);
  expect(returningGoogleSurvey('sample')).toBe('');
  rememberGoogleTabReturn(request, '0xabc');
  expect(returningGoogleSurvey('other')).toBe('');
  expect(returningGoogleSurvey('sample')).toBe(survey.id);
  expect(takeGoogleQuestionSubmit()?.context).toBe('sample');
  expect(returningGoogleSurvey('sample')).toBe('');
});

it('keeps a Results link intact when signing in without a pending submission', () => {
  const path = '/session/sample/questions/results?joinGroup=north';
  window.history.replaceState(null, '', path);
  expect(takeGoogleTabReturn(start().searchParams.get('state')!, client)!.destination).toBe(location.origin + path);
});

it('never puts fragments, extra query parameters or an invite in the request or saved return', () => {
  window.history.replaceState(null, '', session + '&other=leave-behind#groupInvite=keep-here&prefill=private-draft');
  const url = start();
  const data = JSON.stringify(sessionStorage);
  expect(data + url.href).not.toMatch(/leave-behind|keep-here|private-draft/);
});

it.each(['/new', '/session/new', '/admin?part=content', '/session/sample/settings'])(
  'prefers a window for edits on %s',
  (path) => {
    window.history.replaceState(null, '', path);
    expect(googleTabMayLoseEdits()).toBe(true);
    expect(preferGoogleTab()).toBe(false);
  },
);

it('does not replace a desktop session by default', () => {
  window.matchMedia = jest.fn().mockReturnValue({ matches: false });
  expect(preferGoogleTab()).toBe(false);
});

it('requires the latest request, the same client and a fresh start time', () => {
  const state = () => start().searchParams.get('state')!;
  const first = state();
  const current = state();
  expect(takeGoogleTabReturn(first, client)).toBeNull();
  expect(takeGoogleTabReturn(current, 'a-different-client')).toBeNull();
  const expired = state();
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + WAIT_MS);
  expect(takeGoogleTabReturn(expired, client)).toBeNull();
});

it('does not offer a timed-out return link for a different sign-in or an invalid destination', () => {
  const state = start().searchParams.get('state')!;
  const onTimeout = jest.fn();
  const key = sessionStorage.key(0)!;
  const saved = JSON.parse(sessionStorage.getItem(key)!);
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + WAIT_MS);
  expect(takeGoogleTabReturn('tab.' + '0'.repeat(64), client, onTimeout)).toBeNull();
  expect(takeGoogleTabReturn(state, 'a-different-client', onTimeout)).toBeNull();
  sessionStorage.setItem(key, JSON.stringify({ ...saved, destination: 'https://outside.test/' }));
  expect(takeGoogleTabReturn(state, client, onTimeout)).toBeNull();
  expect(onTimeout).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

it.each(['https://outside.test/', '//outside.test', 'javascript:alert(1)', location.origin + GOOGLE_CALLBACK_PATH])(
  'fails closed with an invalid return URL %s',
  (url) => {
    const state = start().searchParams.get('state')!;
    const key = sessionStorage.key(0)!;
    const saved = JSON.parse(sessionStorage.getItem(key)!);
    sessionStorage.setItem(key, JSON.stringify({ ...saved, destination: url }));
    expect(takeGoogleTabReturn(state, client)).toBeNull();
    expect(sessionStorage.length).toBe(0);
  },
);

it.each(['sessionStorage', 'localStorage'])('stays put when %s has a temporary memory fallback', (storage) => {
  const navigate = jest.fn();
  const previous = Object.getOwnPropertyDescriptor(window, 'ceStorageBlocked');
  Object.defineProperty(window, 'ceStorageBlocked', { value: [storage], configurable: true });
  try {
    expect(() => startGoogleTabSignIn(client, navigate)).toThrow(/storage/);
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  } finally {
    if (previous) Object.defineProperty(window, 'ceStorageBlocked', previous);
    else Reflect.deleteProperty(window, 'ceStorageBlocked');
  }
});

it('stays on the form if storage fails and clears a failed navigation', () => {
  const navigate = jest.fn();
  const setter = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error();
  });
  expect(() => startGoogleTabSignIn(client, navigate)).toThrow(/storage/);
  expect(navigate).not.toHaveBeenCalled();
  setter.mockRestore();
  expect(() =>
    startGoogleTabSignIn(client, () => {
      throw new Error();
    }),
  ).toThrow(/could not be reached/);
  expect(sessionStorage.length).toBe(0);
});

it('rejects a refused or under-permissioned response before using the login file', () => {
  expect(() => googleAccessToken({ accessToken: 'synthetic', error: 'access_denied' })).toThrow(/stopped/);
  expect(() => googleAccessToken({ accessToken: 'synthetic', scope: 'openid' })).toThrow(/folder/);
});

it('accepts a cancellation in the query, never accepts a grant there and clears the address', () => {
  window.history.replaceState(null, '', GOOGLE_CALLBACK_PATH + '?state=opaque&error=access_denied&access_token=ignore');
  expect(takeGoogleAnswer(window)).toMatchObject({ state: 'opaque', error: 'access_denied', accessToken: '' });
  expect(window.location.search).toBe('');
});

it('refuses a double-slash return path and a credential-bearing worker', () => {
  window.history.replaceState(null, '', location.origin + '//unexpected.example.test/test');
  expect(start).toThrow();
  window.history.replaceState(null, '', '/session/test?worker=https://[redacted-email]');
  expect(start).toThrow();
  expect(sessionStorage.length).toBe(0);
});

it('keeps a renewal bound to its account and never passes the address to Google', () => {
  const address = '0x' + 'ab'.repeat(20);
  let href = '';
  startGoogleTabSignIn(
    client,
    (url) => {
      href = url;
    },
    { address, email: '[redacted-email]' },
  );
  const auth = new URL(href);
  expect(href).not.toContain(address);
  expect(auth.searchParams.get('login_hint')).toBe('[redacted-email]');
  expect(takeGoogleTabReturn(auth.searchParams.get('state')!, client)).toMatchObject({ expectedAddress: address });
});
