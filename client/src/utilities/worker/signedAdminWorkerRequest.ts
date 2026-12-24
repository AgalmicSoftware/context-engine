import { toStr } from '../shared/primitives.js';
import { normalizeWorkerUrl } from './workerUrl';
import { tr } from '../i18n/translate';

export const ADMIN_ACTION_NONCE_RETRY_ATTEMPTS = 3;

export type AdminSignedWorkerRequestArgs = {
  action?: string;
  body?: Record<string, unknown>;
  path?: string;
  chainId?: unknown;
  workerUrl?: unknown;
  retryAttempts?: number;
};

type AdminActionSigner = (args: {
  action: string;
  body: Record<string, unknown>;
  chainId: unknown;
  workerUrl: string;
}) => Promise<Record<string, unknown>>;

type AdminSignedWorkerRequestRuntime = AdminSignedWorkerRequestArgs & {
  signAdminAction: AdminActionSigner;
  fetchImpl?: typeof fetch;
  sleepImpl?: typeof sleep;
};

const getCurrentOrigin = (): string => {
  try {
    return typeof window !== 'undefined' ? toStr(window.location?.origin).trim() : '';
  } catch (_) {
    return '';
  }
};

export const buildAdminWorkerCorsMessage = (workerBase: unknown, detail: unknown = ''): string => {
  const origin = getCurrentOrigin() || '<current-origin>';
  const worker = toStr(workerBase).trim() || tr('session worker');
  return detail
    ? tr(
        "Worker request could not reach {worker} ({detail}). This is usually CORS or worker availability; ensure {origin} is in that worker session's allowOrigins. If this session still resolves an older worker URL, finish deploy/config sync or edit the worker URL override first.",
        { worker, detail: toStr(detail), origin },
      )
    : tr(
        "Worker request could not reach {worker}. This is usually CORS or worker availability; ensure {origin} is in that worker session's allowOrigins. If this session still resolves an older worker URL, finish deploy/config sync or edit the worker URL override first.",
        { worker, origin },
      );
};

export const normalizeAdminWorkerFetchError = ({
  error,
  workerBase,
  responseStatus = 0,
  responseError = '',
}: {
  error?: unknown;
  workerBase?: unknown;
  responseStatus?: unknown;
  responseError?: unknown;
} = {}): string => {
  const message =
    error && typeof error === 'object' && 'message' in error ? (error as { message?: unknown }).message : undefined;
  const raw = toStr(message || error).trim();
  const lowered = raw.toLowerCase();
  const detail = toStr(responseError).trim();
  const detailLower = detail.toLowerCase();
  if (
    // The word itself: a refused backup asks for the "original" archive.
    (Number(responseStatus || 0) === 403 && /\borigin\b/.test(detailLower)) ||
    detailLower.includes('origin not allowed')
  ) {
    // i18n-ignore: mirrors the Worker's refusal text, which this file matches
    return buildAdminWorkerCorsMessage(workerBase, detail || 'Origin not allowed');
  }
  if (lowered.includes('origin not allowed')) {
    return buildAdminWorkerCorsMessage(workerBase, raw);
  }
  // A request that got no response: Chrome says "Failed to fetch", Firefox "NetworkError…" and Safari "Load failed".
  if (lowered.includes('failed to fetch') || lowered.includes('networkerror') || lowered.includes('load failed')) {
    return buildAdminWorkerCorsMessage(workerBase);
  }
  return raw || tr('Failed to update worker allowOrigins.');
};

export const isRetryableAdminNonceFailure = ({
  responseStatus = 0,
  responseError = '',
}: {
  responseStatus?: unknown;
  responseError?: unknown;
} = {}): boolean => {
  const status = Number(responseStatus || 0);
  const detail = toStr(responseError).trim().toLowerCase();
  if (status !== 400 || !detail) return false;
  return detail.includes('nonce mismatch or expired') || detail.includes('nonce already used');
};

export const sleep = (ms: unknown): Promise<void> => new Promise((resolve) => setTimeout(resolve, Number(ms || 0)));

export const postSignedAdminWorkerRequest = async ({
  action = 'set-config',
  body = {},
  path = '',
  chainId = null,
  workerUrl,
  retryAttempts = ADMIN_ACTION_NONCE_RETRY_ATTEMPTS,
  signAdminAction,
  fetchImpl = fetch,
  sleepImpl = sleep,
}: AdminSignedWorkerRequestRuntime) => {
  const baseUrl = normalizeWorkerUrl(workerUrl);
  // i18n-ignore: matched by text in arweave/publishUploadAuth.ts
  if (!baseUrl) throw new Error('Worker URL is missing.');

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= retryAttempts; attempt += 1) {
    const auth = await signAdminAction({ action, body, chainId, workerUrl: baseUrl });
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ...auth }),
      });
    } catch (error) {
      // No response came back. A caller can tell this from a refusal: a long request a phone cut may still
      // have reached the Worker.
      throw Object.assign(new Error(normalizeAdminWorkerFetchError({ error, workerBase: baseUrl })), {
        noResponse: true,
      });
    }

    const data = await response.json().catch(() => ({}));
    if (response.ok) return { baseUrl, response, data };

    const responseError = data?.error || '';
    if (attempt < retryAttempts && isRetryableAdminNonceFailure({ responseStatus: response.status, responseError })) {
      await sleepImpl(250 * attempt);
      continue;
    }

    lastError = new Error(
      normalizeAdminWorkerFetchError({
        error: responseError || tr('Request failed ({status}).', { status: response.status }),
        workerBase: baseUrl,
        responseStatus: response.status,
        responseError,
      }),
    );
    const activeStartedAtMs = Number(data?.active?.startedAtMs);
    Object.assign(lastError, {
      status: response.status,
      reason: typeof data?.reason === 'string' ? data.reason : '',
      // A refusal because the same work is already running says when it started.
      ...(activeStartedAtMs > 0 ? { active: { startedAtMs: activeStartedAtMs } } : {}),
    });
    throw lastError;
  }

  throw lastError || new Error(tr('Failed admin action: {action}', { action }));
};
