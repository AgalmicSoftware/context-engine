import { GOOGLE_SIGN_IN_TEXT, type GoogleSignInReason } from './googleSignInTexts';

export const GOOGLE_CALLBACK_PATH = '/oauth/google-callback.html';
/** The same-origin channel Google's window answers on (googleCallback.ts). */
export const GOOGLE_CHANNEL = 'ce-google-signin';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
/** The folder Google keeps for this site alone: hidden in Drive, and closed to every other app. */
const FOLDER_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
// The folder is the one permission asked for. Asked together with "who you are" (openid, email), Google shows
// it as a box that starts unticked, and a first sign-in that leaves it so has nowhere to keep the file. Asked
// alone it is a plain yes or no, and Drive itself says whose folder it is.
const SCOPES = [FOLDER_SCOPE];
export const WAIT_MS = 5 * 60 * 1000;

export class GoogleSignInError extends Error {
  reason: GoogleSignInReason;

  constructor(reason: GoogleSignInReason) {
    super(GOOGLE_SIGN_IN_TEXT[reason]);
    this.name = 'GoogleSignInError';
    this.reason = reason;
  }
}

export const randomState = (): string => {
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
  // Google asks which account unless one is named. Only a signed-in page names one, its own (the 7-day renewal
  // and the file's download); the log-in window never does, so a shared computer's last person is not taken.
  if (loginHint) params.set('login_hint', loginHint);
  else params.set('prompt', 'select_account');
  return `${AUTHORIZE_URL}?${params.toString()}`;
};

export type GoogleAnswer = { state?: unknown; accessToken?: unknown; scope?: unknown; error?: unknown };

// Both the waiting window and the returning tab have checked their own state before taking this answer.
export const googleAccessToken = (answer: GoogleAnswer): string => {
  if (answer.error || typeof answer.accessToken !== 'string' || !answer.accessToken.trim()) {
    throw new GoogleSignInError(answer.error === 'access_denied' ? 'cancelled' : 'refused');
  }
  const granted = typeof answer.scope === 'string' ? answer.scope.split(/\s+/).filter(Boolean) : [];
  if (granted.length && !granted.includes(FOLDER_SCOPE)) throw new GoogleSignInError('folder_not_allowed');
  return answer.accessToken;
};

export const takeGoogleAnswer = (page: Pick<Window, 'location' | 'history'>) => {
  const fragment = new URLSearchParams(page.location.hash.slice(1));
  const query = new URLSearchParams(page.location.search);
  // A cancellation may use the query string. Accept a grant only in the fragment.
  const params = query.has('error') ? query : fragment;
  page.history.replaceState(null, '', page.location.pathname);
  return {
    state: params.get('state') || '',
    accessToken: params === fragment ? fragment.get('access_token') || '' : '',
    scope: params.get('scope') || '',
    error: params.get('error') || '',
  };
};

export const sendGooglePopupReply = (answer: GoogleAnswer): void => {
  const channel = new BroadcastChannel(GOOGLE_CHANNEL);
  try {
    channel.postMessage(answer);
  } finally {
    channel.close();
  }
};
