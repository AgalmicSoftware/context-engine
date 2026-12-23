import { WAIT_MS } from './googleOAuth';
import { startGoogleTabSignIn } from './googleTab';

const client = 'unit.apps.googleusercontent.com';
jest.mock('./googleSignIn', () => ({
  ...jest.requireActual<typeof import('./googleSignIn')>('./googleSignIn'),
  googleClientId: () => 'unit.apps.googleusercontent.com',
}));

afterEach(() => {
  jest.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

it('leads back to the session when Google answers after the time limit', async () => {
  window.history.replaceState(null, '', '/session/sample?joinGroup=north');
  let google = '';
  startGoogleTabSignIn(client, (url) => {
    google = url;
  });
  const state = new URL(google).searchParams.get('state');
  document.body.innerHTML = '<p id="status"></p><a id="back" href="/" hidden>Back</a>';
  window.history.replaceState(null, '', `/oauth/google-callback.html#access_token=unit&state=${state}`);
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + WAIT_MS);

  await jest.isolateModulesAsync(async () => void (await import('./googleCallback')));
  await new Promise((resolve) => setTimeout(resolve, 0));

  const back = document.getElementById('back') as HTMLAnchorElement;
  expect(back.hidden).toBe(false);
  expect(back.getAttribute('href')).toBe(`${window.location.origin}/session/sample?joinGroup=north`);
  expect(document.getElementById('status')?.textContent).toBe('Google did not answer. Try again.');
  // The late answer is spent: nothing can sign in with it.
  expect(window.sessionStorage.length).toBe(0);
});
