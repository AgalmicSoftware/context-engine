import { SESSION_COORDINATOR_UNAVAILABLE } from '@ce-shared/sessionCoordinatorBusy.mjs';
import { toStr } from '../shared/primitives.js';
import { tr } from '../i18n/translate';

type UnknownRecord = Record<string, unknown>;

type WorkerAuthRemoteFailureKind = 'admin_nonce' | 'worker_nonce' | 'worker_login';

export const NONCE_MISMATCH_ERROR = 'nonce mismatch or expired';
export const ONCHAIN_GATE_UNAVAILABLE_ERROR = 'on-chain gate data unavailable';
const SIGN_IN_RATE_LIMITED_MESSAGE = tr('Too many sign-in attempts. Wait a minute and try again.');

// A fresh nonce fixes these: the Worker evicted or expired the nonce ("Nonce
// mismatch or expired."), or its strict sign-in parser refused an older
// Worker's nonce format ("Malformed SIWE message: invalid nonce.").
const STALE_NONCE_ERRORS = [NONCE_MISMATCH_ERROR, 'invalid nonce', 'invalid or expired nonce'];

class WorkerAuthRemoteError extends Error {
  reason: string;
  status: number;

  constructor(reason: string, message: string, status: number) {
    super(message);
    this.name = 'WorkerAuthRemoteError';
    this.reason = reason;
    this.status = status;
  }
}

export const getWorkerAuthRemoteErrorMessage = (error: unknown): string =>
  error instanceof WorkerAuthRemoteError ? error.message : '';

const BUSY_SIGN_IN = 'worker_auth_busy_sign_in';
// i18n-ignore: the Worker's own error text, compared
const BUSY_SIGN_IN_ERRORS = [SESSION_COORDINATOR_UNAVAILABLE, 'Authorization state coordination is unavailable.'];
/** A sign-in the Worker was too busy to finish; its nonce may be spent, so only a fresh one can follow. */
export const isWorkerAuthBusySignIn = (error: unknown): boolean =>
  error instanceof WorkerAuthRemoteError && error.reason === BUSY_SIGN_IN;

const RATE_LIMITED = 'worker_auth_rate_limited';
/** A sign-in the Worker refused because this caller asked too often; its limit clears within a minute. */
export const isWorkerAuthRateLimited = (error: unknown): boolean =>
  error instanceof WorkerAuthRemoteError && error.reason === RATE_LIMITED;

const normalizeWorkerAuthResponseStatus = (value: unknown): number => {
  const status = Number(value);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0;
};

export const createWorkerAuthRemoteError = ({
  kind,
  payload,
  status,
}: {
  kind: WorkerAuthRemoteFailureKind;
  payload: unknown;
  status: unknown;
}): WorkerAuthRemoteError => {
  const source = payload && typeof payload === 'object' ? (payload as UnknownRecord) : {};
  const remoteText = toStr(source.reason || source.error)
    .trim()
    .toLowerCase();
  const normalizedStatus = normalizeWorkerAuthResponseStatus(status);
  if (STALE_NONCE_ERRORS.some((text) => remoteText.includes(text))) {
    return new WorkerAuthRemoteError(
      'worker_auth_nonce_mismatch',
      // i18n-ignore: sign-in code: technical error left English (owner rule)
      'Worker authentication failed: nonce mismatch or expired.',
      normalizedStatus,
    );
  }
  if (remoteText.includes(ONCHAIN_GATE_UNAVAILABLE_ERROR)) {
    return new WorkerAuthRemoteError(
      'worker_auth_gate_unavailable',
      // i18n-ignore: sign-in status matched by aiClient.ts, userPageAnalysisActions.ts and arweaveUploadFallbackPolicy.ts
      'Worker authentication failed: on-chain gate data unavailable.',
      normalizedStatus,
    );
  }
  // A busy sign-in: marked either way by the Worker, or (older Workers) one of its two busy sentences.
  if (
    kind === 'worker_login' &&
    normalizedStatus === 503 &&
    (typeof source.retryable === 'boolean' || BUSY_SIGN_IN_ERRORS.includes(toStr(source.error)))
  ) {
    return new WorkerAuthRemoteError(BUSY_SIGN_IN, tr('The session is busy. Try signing in again in a moment.'), 503);
  }
  // The Worker rate-limits nonce requests per caller, and per caller and wallet.
  if (normalizedStatus === 429) {
    return new WorkerAuthRemoteError(RATE_LIMITED, SIGN_IN_RATE_LIMITED_MESSAGE, normalizedStatus);
  }
  const label =
    kind === 'admin_nonce'
      ? // i18n-ignore: sign-in status matched by adminPageWorkerErrorHelpers.ts and createSbtGroupHelpers.ts ("worker login failed")
        'Admin Worker nonce request'
      : kind === 'worker_nonce'
        ? // i18n-ignore: sign-in status matched by adminPageWorkerErrorHelpers.ts and createSbtGroupHelpers.ts
          'Worker nonce request'
        : // i18n-ignore: sign-in status matched by adminPageWorkerErrorHelpers.ts and createSbtGroupHelpers.ts
          'Worker login';
  return new WorkerAuthRemoteError(
    `worker_auth_${kind}_failed`,
    `${label} failed${normalizedStatus ? ` (${normalizedStatus})` : ''}.`,
    normalizedStatus,
  );
};
