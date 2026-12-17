// Sign in with Google: the few parts the sign-in window always needs. The rest (Google's own window, the
// person's folder at Google) is in googleLoginFile.ts and is loaded on the press. docs/google-sign-in.md says
// how it works and how a site of its own is set up.
import { SITE_ORIGINS } from '@ce-shared/workerTrustedOrigins.mjs';
import { readPublicEnv } from '../../variables/publicEnv.js';

// Context Engine's own Google client. Google ties a client to the site addresses its owner registered, so
// this one works on Context Engine's site and nowhere else. It is public: there is no secret beside it.
const CONTEXT_ENGINE_GOOGLE_CLIENT_ID = '646185274696-v2er3ectinbfmt5221929ssl7tkgo6im.apps.googleusercontent.com';

/**
 * The Google client of the site at `origin`, or '' where it has none and so shows no Google button. A site of
 * its own sets REACT_APP_CE_GOOGLE_CLIENT_ID in its build; Context Engine's own site needs no setting. A build
 * that sets it to `off` has no Google sign-in at all, on any address.
 */
export const googleClientIdFor = (origin: string): string => {
  const set = readPublicEnv('REACT_APP_CE_GOOGLE_CLIENT_ID').trim();
  if (set.toLowerCase() === 'off') return '';
  return set || (SITE_ORIGINS.includes(origin) ? CONTEXT_ENGINE_GOOGLE_CLIENT_ID : '');
};

const pageOrigin = (): string => (typeof window === 'undefined' ? '' : window.location.origin);

/** This page's Google client, or ''. */
export const googleClientId = (): string => googleClientIdFor(pageOrigin());

/** The Worker feature that keeps a session's choice to leave out "Continue with Google". */
export const GOOGLE_SIGN_IN_SWITCH_FEATURE = 'google_sign_in_switch_v1';

/**
 * Whether a session's page offers "Continue with Google": the site has a Google client, and the session has
 * not turned the offer off (`googleSignInEnabled: false` in its settings; absent means offered). With no
 * session in view the site alone decides. The switch hides an offer and guards nothing: an account made with
 * Google is an account like any other, and its login file signs in wherever "Login with file" does.
 *
 * `worker` is given for a session a Worker hosts: there the offer stands only once that Worker is known to
 * keep the choice, so a session on an older Worker, whose admin has no box to untick, gets no card it cannot
 * remove. An on-chain session passes none and follows the site.
 */
export const googleSignInOffered = (sessionConfig?: unknown, worker?: { keepsChoice: boolean } | null): boolean =>
  !!googleClientId() &&
  (!worker || worker.keepsChoice) &&
  (sessionConfig as { googleSignInEnabled?: unknown } | null)?.googleSignInEnabled !== false;

/** The name of Google's window: a second press reuses it instead of opening another. */
const GOOGLE_WINDOW_NAME = 'ce-google-signin';

/**
 * Opens the window Google will show in, empty for now. Called in the press itself, before anything is loaded
 * or awaited: a browser lets a page open a window only in answer to a press. Null where the browser refused.
 */
export const openGoogleWindow = (): Window | null => {
  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    return window.open('', GOOGLE_WINDOW_NAME, 'popup=yes,width=500,height=650');
  } catch {
    return null;
  }
};

/** Closes Google's window where the page still can; once Google's own pages are in it, it is the person's. */
export const closeGoogleWindow = (googleWindow: Window | null): void => {
  try {
    googleWindow?.close();
  } catch {
    // Left to the person.
  }
};

// Which account in this browser has its login file kept with Google, and under which email: an address and an
// email, for this browser alone, so the page can show the email and offer Google when the file is needed again.
// No key, phrase or token is kept here. Signing out forgets it.
const STORAGE_KEY = 'ce:googleLoginFile:v1';
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

export type GoogleKeptAccount = { address: string; email: string };

const store = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

const lower = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase();

/** The account whose login file is kept with Google, if `account` is that one (or any, where none is named). */
export const readGoogleKeptAccount = (account?: string | null): GoogleKeptAccount | null => {
  try {
    const kept = JSON.parse(store()?.getItem(STORAGE_KEY) || 'null') as Partial<GoogleKeptAccount> | null;
    const address = lower(kept?.address);
    if (!ADDRESS_RE.test(address)) return null;
    if (account && lower(account) !== address) return null;
    return { address, email: typeof kept?.email === 'string' ? kept.email.slice(0, 320) : '' };
  } catch {
    return null;
  }
};

export const rememberGoogleKeptAccount = ({ address, email }: GoogleKeptAccount): void => {
  try {
    if (ADDRESS_RE.test(lower(address))) {
      store()?.setItem(STORAGE_KEY, JSON.stringify({ address: lower(address), email: String(email || '') }));
    }
  } catch {
    // Without it the page shows the address in place of the email, and asks for the file as for any login file.
  }
};

export const forgetGoogleKeptAccount = (): void => {
  try {
    store()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was kept that can be removed.
  }
};
