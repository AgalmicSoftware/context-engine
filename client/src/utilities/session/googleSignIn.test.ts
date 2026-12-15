import {
  forgetGoogleKeptAccount,
  googleClientIdFor,
  googleSignInOffered,
  readGoogleKeptAccount,
  rememberGoogleKeptAccount,
} from './googleSignIn';

const ADDRESS = '0x00000000000000000000000000000000000000Aa';

describe("a site's Google client", () => {
  const original = process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
  afterEach(() => {
    if (original === undefined) delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    else process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = original;
  });

  it("is the build's own setting on any site, so a site of its own shows the button", () => {
    process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = ' own-client.apps.googleusercontent.com ';
    expect(googleClientIdFor('https://sessions.example.test')).toBe('own-client.apps.googleusercontent.com');
    expect(googleClientIdFor('https://contextengine.sh')).toBe('own-client.apps.googleusercontent.com');
  });

  it('is switched off everywhere by a build that sets `off`', () => {
    process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = ' OFF ';
    expect(googleClientIdFor('https://contextengine.sh')).toBe('');
    expect(googleClientIdFor('https://sessions.example.test')).toBe('');
  });

  it('is absent on a site with no setting that is not Context Engine’s own, so no button shows there', () => {
    delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    expect(googleClientIdFor('https://contextengine.sh')).toMatch(/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/);
    expect(googleClientIdFor('https://sessions.example.test')).toBe('');
    expect(googleClientIdFor('http://localhost:3000')).toBe('');
    // A look-alike of the site's address is not the site.
    expect(googleClientIdFor('https://contextengine.sh.example.test')).toBe('');
  });
});

describe("a session's offer of Google sign-in", () => {
  const original = process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
  afterEach(() => {
    if (original === undefined) delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    else process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = original;
  });

  it('stands unless the session turned it off, and only where the site has a Google client', () => {
    process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = 'own-client.apps.googleusercontent.com';
    expect(googleSignInOffered()).toBe(true);
    expect(googleSignInOffered(null)).toBe(true);
    expect(googleSignInOffered({})).toBe(true);
    expect(googleSignInOffered({ googleSignInEnabled: true })).toBe(true);
    expect(googleSignInOffered({ googleSignInEnabled: false })).toBe(false);
    delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    expect(googleSignInOffered({ googleSignInEnabled: true })).toBe(false);
  });

  it('waits, in a session a Worker hosts, for that Worker to keep the choice', () => {
    process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = 'own-client.apps.googleusercontent.com';
    // An older Worker: its admin has no box to untick, so no card they could not remove.
    expect(googleSignInOffered({}, { keepsChoice: false })).toBe(false);
    expect(googleSignInOffered({ googleSignInEnabled: true }, { keepsChoice: false })).toBe(false);
    expect(googleSignInOffered({}, { keepsChoice: true })).toBe(true);
    expect(googleSignInOffered({ googleSignInEnabled: false }, { keepsChoice: true })).toBe(false);
    // No Worker session (the site's own window, an on-chain session): the site decides.
    expect(googleSignInOffered({}, null)).toBe(true);
  });
});

describe('the account kept with Google, as this browser remembers it', () => {
  beforeEach(() => window.localStorage.clear());

  it('is remembered by address and email, for that account only, until sign-out', () => {
    expect(readGoogleKeptAccount(ADDRESS)).toBeNull();
    rememberGoogleKeptAccount({ address: ADDRESS, email: '[redacted-email]' });
    const kept = { address: ADDRESS.toLowerCase(), email: '[redacted-email]' };
    expect(readGoogleKeptAccount(ADDRESS)).toEqual(kept);
    expect(readGoogleKeptAccount(ADDRESS.toLowerCase())).toEqual(kept);
    expect(readGoogleKeptAccount()).toEqual(kept);
    expect(readGoogleKeptAccount('0x00000000000000000000000000000000000000bb')).toBeNull();
    forgetGoogleKeptAccount();
    expect(readGoogleKeptAccount(ADDRESS)).toBeNull();
  });

  it('keeps nothing but those two', () => {
    rememberGoogleKeptAccount({
      address: ADDRESS,
      email: '[redacted-email]',
      ...({ accessToken: 'token-1', recoveryPhrase: 'twelve words' } as object),
    });
    expect(JSON.parse(window.localStorage.getItem('ce:googleLoginFile:v1') || '{}')).toEqual({
      address: ADDRESS.toLowerCase(),
      email: '[redacted-email]',
    });
  });

  it('passes over anything that is not an account', () => {
    rememberGoogleKeptAccount({ address: 'not-an-address', email: '[redacted-email]' });
    expect(readGoogleKeptAccount()).toBeNull();
    window.localStorage.setItem('ce:googleLoginFile:v1', '{broken');
    expect(readGoogleKeptAccount()).toBeNull();
  });
});
