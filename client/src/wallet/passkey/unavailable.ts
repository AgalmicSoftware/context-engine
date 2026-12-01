// i18n-ignore-file: sign-in code (owner's rule): its errors become passkey and login-file statuses that the Account
// components match by their English words (isPasskeyProblem, LOGIN_FILE_STATUSES, LoginFileDueModal KNOWN)
/** This browser has no passkeys at all, as in many apps' built-in browsers: a different browser is the fix. */
export class PasskeysUnavailableError extends Error {
  name = 'PasskeysUnavailableError';
  constructor() {
    super('Passkeys are not available in this browser.');
  }
}
