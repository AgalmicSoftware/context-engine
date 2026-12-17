// i18n-ignore-file: sign-in code (owner's rule): its errors become "Login failed: ..." statuses in the log-in
// window, which matches them by their English words.
//
// What a Google sign-in that failed says. Apart from googleLoginFile.ts, which is loaded on the press, so the
// log-in window can tell these from a passkey's own errors without loading it.
export type GoogleSignInReason =
  | 'window_blocked'
  | 'storage_unavailable'
  | 'cancelled'
  | 'timed_out'
  | 'refused'
  | 'folder_not_allowed'
  | 'google_unreachable'
  | 'file_not_saved'
  | 'no_file';

export const GOOGLE_SIGN_IN_TEXT: Record<GoogleSignInReason, string> = {
  storage_unavailable: 'Google sign-in needs storage for this tab. Allow site data or choose another way to sign in.',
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
