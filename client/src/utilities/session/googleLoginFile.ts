// i18n-ignore-file: sign-in code (owner's rule): its errors become "Login failed: ..." statuses in the log-in
// window, as the wallet's own do
//
// Sign in with Google: the person's login file, kept in their own Google account.
//
// A login file holds the 12 words an account's key comes from (wallet/keystore/loginFile.ts). Here the file is
// not chosen from the device: it is read from the folder Google Drive keeps for this site alone in the person's
// Google account (the "application data folder"), and made and saved there the first time. From then on it is a
// login file like any other: the same account, key and signatures, and no Worker or contract can tell.
//
// The words are made at random in this browser. They are not worked out from anything Google says about the
// person: that is known to Google and to every app the person signs in to with Google, so a key made from it
// would be no secret.
//
// What passes through this page is a Google access token, good for about an hour, that opens that one folder.
// It is used here and dropped: never stored, never sent to a Session Worker or anywhere but Google.

import { createLoginFile, loginFileName, openLoginFile } from '../../wallet/keystore/loginFile';
import { closeGoogleWindow } from './googleSignIn';

export const GOOGLE_CALLBACK_PATH = '/oauth/google-callback.html';
/** The same-origin channel Google's window answers on (client/public/oauth/google-callback.js). */
export const GOOGLE_CHANNEL = 'ce-google-signin';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const DRIVE_ABOUT_URL = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
/** The folder Google keeps for this site alone: hidden in Drive, and closed to every other app. */
const FOLDER_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
// The folder is the one permission asked for. Asked together with "who you are" (openid, email), Google shows
// it as a box that starts unticked, and a first sign-in that leaves it so has nowhere to keep the file. Asked
// alone it is a plain yes or no, and Drive itself says whose folder it is.
const SCOPES = [FOLDER_SCOPE];
/** The one name the login file has in that folder. */
export const GOOGLE_LOGIN_FILE_NAME = 'context-engine-login.json';
// A login file is a few hundred bytes; something far larger is not one.
const MAX_FILE_BYTES = 64 * 1024;
const WAIT_MS = 5 * 60 * 1000;

export type GoogleSignInReason =
  | 'window_blocked'
  | 'cancelled'
  | 'timed_out'
  | 'refused'
  | 'folder_not_allowed'
  | 'google_unreachable'
  | 'file_not_saved'
  | 'no_file';

const TEXT: Record<GoogleSignInReason, string> = {
  window_blocked: 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.',
  cancelled: 'Google sign-in was stopped.',
  timed_out: 'Google did not answer. Try again.',
  refused: 'Google did not sign you in.',
  folder_not_allowed:
    'Google refused access to the folder that keeps your login file. Try another Google account or another sign-in method.',
  google_unreachable: 'Google could not be reached. Check your connection, then try again.',
  file_not_saved: 'Your login file could not be saved to your Google account. Try again.',
  no_file: "That Google account does not keep this account's login file. Choose the one you signed in with.",
};

export class GoogleSignInError extends Error {
  reason: GoogleSignInReason;

  constructor(reason: GoogleSignInReason) {
    super(TEXT[reason]);
    this.name = 'GoogleSignInError';
    this.reason = reason;
  }
}

const randomState = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** Google's sign-in address for this site: its own page, asked for an access token and nothing else. */
export const buildGoogleAuthorizeUrl = ({
  clientId,
  origin,
  state,
  loginHint = '',
}: {
  clientId: string;
  origin: string;
  state: string;
  /** The email this browser last signed in with here: Google then goes straight to that account. */
  loginHint?: string;
}): string => {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${origin}${GOOGLE_CALLBACK_PATH}`,
    response_type: 'token',
    scope: SCOPES.join(' '),
    state,
  });
  // With no account known, Google always asks which one: on a shared computer the last person's is not taken.
  if (loginHint) params.set('login_hint', loginHint);
  else params.set('prompt', 'select_account');
  return `${AUTHORIZE_URL}?${params.toString()}`;
};

type GoogleAnswer = { state?: unknown; accessToken?: unknown; scope?: unknown; error?: unknown };

/**
 * Sends `googleWindow` (opened in the press, by openGoogleWindow) to Google and waits for its answer: an access
 * token for the person's folder. An answer that does not carry this request's own `state` is not ours (another
 * tab's sign-in, or a page that opened the callback address by itself) and is passed over.
 */
export const requestGoogleAccess = ({
  clientId,
  googleWindow,
  loginHint = '',
  signal,
  origin = window.location.origin,
  waitMs = WAIT_MS,
}: {
  clientId: string;
  googleWindow: Window | null;
  loginHint?: string;
  signal?: AbortSignal;
  origin?: string;
  waitMs?: number;
}): Promise<string> => {
  if (!googleWindow || typeof BroadcastChannel === 'undefined') {
    closeGoogleWindow(googleWindow);
    return Promise.reject(new GoogleSignInError('window_blocked'));
  }
  const state = randomState();
  const channel = new BroadcastChannel(GOOGLE_CHANNEL);
  return new Promise<string>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (outcome: () => void) => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      channel.close();
      outcome();
    };
    const fail = (reason: GoogleSignInReason) => finish(() => reject(new GoogleSignInError(reason)));
    const onAbort = () => {
      closeGoogleWindow(googleWindow);
      fail('cancelled');
    };
    channel.onmessage = (event: MessageEvent<GoogleAnswer>) => {
      const answer = event.data && typeof event.data === 'object' ? event.data : {};
      if (answer.state !== state) return;
      if (typeof answer.accessToken !== 'string' || !answer.accessToken) {
        fail(answer.error === 'access_denied' ? 'cancelled' : 'refused');
        return;
      }
      // Google lets the person untick the folder and still sign in; without it there is nowhere to keep the file.
      // Where the answer names what was granted, that is checked here; where it names nothing, Google's refusal
      // of the folder says the same a moment later.
      const granted = typeof answer.scope === 'string' ? answer.scope.split(/\s+/).filter(Boolean) : [];
      if (granted.length && !granted.includes(FOLDER_SCOPE)) {
        fail('folder_not_allowed');
        return;
      }
      const token = answer.accessToken;
      finish(() => resolve(token));
    };
    timer = setTimeout(() => fail('timed_out'), waitMs);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort);
    try {
      googleWindow.location.href = buildGoogleAuthorizeUrl({ clientId, origin, state, loginHint });
    } catch {
      fail('window_blocked');
    }
  });
};

type Fetch = typeof fetch;

const askGoogle = async (fetchImpl: Fetch, url: string, token: string, init: RequestInit = {}): Promise<Response> => {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
      // Nothing of this site's goes with it, and no copy is kept.
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new GoogleSignInError('google_unreachable');
  }
  if (response.status === 401 || response.status === 403) throw new GoogleSignInError('folder_not_allowed');
  if (!response.ok) throw new GoogleSignInError('google_unreachable');
  return response;
};

/** The email of the Google account that signed in, to show to the person; '' where Google gives none. */
export const readGoogleEmail = async (token: string, fetchImpl: Fetch = fetch): Promise<string> => {
  try {
    const reply = (await (await askGoogle(fetchImpl, DRIVE_ABOUT_URL, token)).json()) as {
      user?: { emailAddress?: unknown };
    };
    const email = reply?.user?.emailAddress;
    return typeof email === 'string' ? email : '';
  } catch {
    // The email is only shown; signing in does not wait on it.
    return '';
  }
};

type DriveFile = { id: string; createdTime: string };

// The files under the login file's name, oldest first. There is one, unless two devices each made theirs at the
// same moment the first time: then the older is the account on both, by this order, and the other is left alone.
const listLoginFiles = async (token: string, fetchImpl: Fetch): Promise<DriveFile[]> => {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name = '${GOOGLE_LOGIN_FILE_NAME}'`,
    orderBy: 'createdTime',
    fields: 'files(id,createdTime)',
    pageSize: '10',
  });
  const reply = (await (await askGoogle(fetchImpl, `${DRIVE_FILES_URL}?${params.toString()}`, token)).json()) as {
    files?: unknown;
  };
  const files = Array.isArray(reply?.files) ? (reply.files as Partial<DriveFile>[]) : [];
  return files
    .filter((file): file is DriveFile => typeof file?.id === 'string' && !!file.id)
    .map((file) => ({ id: file.id, createdTime: String(file.createdTime || '') }))
    .sort((a, b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id));
};

const readLoginFile = async (token: string, id: string, fetchImpl: Fetch): Promise<string> => {
  const response = await askGoogle(fetchImpl, `${DRIVE_FILES_URL}/${encodeURIComponent(id)}?alt=media`, token);
  const text = await response.text();
  if (text.length > MAX_FILE_BYTES) throw new GoogleSignInError('file_not_saved');
  return text;
};

/** Saves a new login file to the folder. Resolves to its id there. */
const saveLoginFile = async (token: string, text: string, fetchImpl: Fetch): Promise<string> => {
  const boundary = `ce-${randomState()}`;
  const metadata = JSON.stringify({ name: GOOGLE_LOGIN_FILE_NAME, parents: ['appDataFolder'] });
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    text,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  const response = await askGoogle(fetchImpl, `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`, token, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  const reply = (await response.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof reply?.id !== 'string' || !reply.id) throw new GoogleSignInError('file_not_saved');
  return reply.id;
};

/**
 * The person's login file from their folder at Google: read where there is one, and made, saved and read back
 * where there is none. What is returned is always what Google holds, never a file that only this browser has:
 * an account whose file did not reach Google could not be signed in to again.
 */
export const fetchOrCreateGoogleLoginFile = async ({
  token,
  createFileText,
  fetchImpl = fetch,
}: {
  token: string;
  /** Makes a new login file's text. Absent, an account that keeps no file is not given one. */
  createFileText?: () => string;
  fetchImpl?: Fetch;
}): Promise<{ text: string; created: boolean }> => {
  const files = await listLoginFiles(token, fetchImpl);
  if (files.length) return { text: await readLoginFile(token, files[0].id, fetchImpl), created: false };
  if (!createFileText) throw new GoogleSignInError('no_file');
  const madeId = await saveLoginFile(token, createFileText(), fetchImpl);
  // Listed again, in case another device saved its file in the same moment: the older one is then the account
  // on both. Google's list can be a moment behind a new file; the file is then read by the id Google gave it.
  const now = await listLoginFiles(token, fetchImpl).catch(() => []);
  return { text: await readLoginFile(token, now[0]?.id || madeId, fetchImpl), created: true };
};

type GoogleFileRequest = {
  clientId: string;
  googleWindow: Window | null;
  /** The email this browser last signed in with here. */
  loginHint?: string;
  signal?: AbortSignal;
  fetchImpl?: Fetch;
};

// Without `createFileText`, a Google account that keeps no login file is not given one.
const fetchGoogleLoginFile = async (
  { clientId, googleWindow, loginHint, signal, fetchImpl = fetch }: GoogleFileRequest,
  createFileText?: () => string,
): Promise<{ email: string; text: string }> => {
  const token = await requestGoogleAccess({ clientId, googleWindow, loginHint, signal });
  const [email, file] = await Promise.all([
    readGoogleEmail(token, fetchImpl),
    fetchOrCreateGoogleLoginFile({ token, createFileText, fetchImpl }),
  ]);
  // Cancelled while Google was answering: the file is not used, so no one is signed in behind a closed window.
  if (signal?.aborted) throw new GoogleSignInError('cancelled');
  return { email, text: file.text };
};

/**
 * Signs in with the login file kept in the person's Google account, making the file the first time. Resolves to
 * the account's address and the Google account's email.
 *
 * `expectedAddress` is the account the page already shows, where the file is only needed again: then no file is
 * made, and the wallet takes no file but that account's.
 */
export const signInWithGoogle = async ({
  signInWithLoginFile,
  expectedAddress = '',
  ...request
}: GoogleFileRequest & {
  /** The wallet's own sign-in with a login file. */
  signInWithLoginFile: (
    text: string,
    password?: string,
    options?: { expectedAddress?: string | null },
  ) => Promise<unknown>;
  expectedAddress?: string;
}): Promise<{ address: string; email: string }> => {
  const { email, text } = await fetchGoogleLoginFile(
    request,
    expectedAddress ? undefined : () => createLoginFile().text,
  );
  const address = await signInWithLoginFile(text, undefined, expectedAddress ? { expectedAddress } : undefined);
  return { address: String(address), email };
};

/**
 * The login file of the account `expectedAddress`, read from the person's Google account, to save to the device
 * as a copy: with it the account signs in by "Login with file", with no Google account.
 */
export const readGoogleLoginFile = async ({
  expectedAddress,
  ...request
}: GoogleFileRequest & { expectedAddress: string }): Promise<{ name: string; text: string }> => {
  const { text } = await fetchGoogleLoginFile(request);
  const { address } = await openLoginFile(text);
  if (address.toLowerCase() !== expectedAddress.toLowerCase()) throw new GoogleSignInError('no_file');
  return { name: loginFileName(), text };
};
