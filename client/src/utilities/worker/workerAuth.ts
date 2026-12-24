import { getClientAuthGeneration, invalidateClientAuthGeneration } from '../session/clientAuthGeneration';
import { asSignInRequestFailure, withCoordinatorRetry } from './coordinatorRetry';
import { forgetSignInRoutes, rememberSignInRoute, signInRouteKey, signInRouteRemembered } from './workerSignInRoutes';
import { buildSiweMessage as buildSharedSiweMessage } from '@ce-shared/auth/siweMessage.mjs';
/**
 * @file workerAuth.ts
 * @module workerAuth
 * @description SIWE authentication flows and worker token management.
 *              Builds SIWE login messages, signs admin EIP-712 actions, obtains scoped JWT tokens from the CORS worker,
 *              and provides authenticated fetch.
 *
 * Key exports: buildSiweMessage, buildSignedBootstrapAdminAuth, buildSignedAdminActionAuth,
 *              getWorkerSessionToken, fetchWorkerWithAuth, clearAllWorkerSessionTokens,
 *              getWorkerAuthHeaders
 */
import { ethers } from 'ethers';
import store from '../../store.js';
import { getCorsProxyUrlOrThrow } from './corsProxy.js';
import { cryptoUtils } from '../crypto/cryptography.js';
import { normalizeSessionSlug } from '../session/sessionNaming.js';
import { toStr } from '../shared/primitives.js';
import { createLogger } from '../logging.js';
import { normalizeAddress } from '../web3/addressNormalization.js';
import { normalizeWorkerUrl } from './workerUrl.js';
import {
  defaultWorkerAuthAllowDemoFallback,
  resolveWorkerAllowDemoFallback,
  resolveWorkerSessionContext,
} from './workerSessionResolution.js';
import {
  buildTokenCacheEnvelope,
  buildTokenCacheKey,
  adoptTokenCaches,
  clearTokenCache,
  listHeldTokens,
  listReplacedTokens,
  normalizeTokenCacheEntry,
  readScopedTokenCache,
  resetTokenCaches,
  writeTokenCache,
} from './workerAuthTokenCache.js';
import {
  isAgentLinkProvider,
  noteAttachedPasskey,
  noteLinkedAgentAccount,
  renewAgentLinkSignIn,
} from '../session/agentLinkAccount';
import {
  buildAnonymousHeaders,
  buildWorkerAuthNonceHeaders,
  isStreamBody,
  mergeHeaders,
  shouldRetryAnonymousWithoutRateId,
  stripAnonymousRateIdHeader,
} from './workerAuthAnonymousHeaders.js';
import { withGroupReadHeader } from './workerGroupReadProof';
import {
  isTokenScopeDenialResponse,
  readRequestApiKey,
  readResponseErrorMessage,
  shouldFallbackToAuthenticatedFlow,
  shouldRetryAuthenticatedResponse,
} from './workerAuthFallbackPolicy.js';
import { fetchWorkerAuthEndpoint, resolveAdminActionAudience } from './workerAuthReachability.js';
import { ADMIN_ACTION_TYPES, buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';
import {
  assertWorkerAuthResponseIdentity,
  bindWorkerAuthRequestIdentity,
  resolveAdminActionSessionId,
  resolveWorkerAuthSessionId,
  shouldBootstrapWorkerCanonicalIdentity,
  type WorkerLoginResponse,
} from './workerAuthSessionIdentity.js';
import {
  createWorkerAuthRemoteError,
  isWorkerAuthBusySignIn,
  NONCE_MISMATCH_ERROR,
  ONCHAIN_GATE_UNAVAILABLE_ERROR,
} from './workerAuthRemoteError.js';
import type { ResolveWorkerTokenRequestContextOptions, WorkerFetchAuthOptions } from './workerAuthRequestTypes.js';
import { tr } from '../i18n/translate';

const accountLog = createLogger('account');

const LOGIN_GATE_UNAVAILABLE_RETRIES = 2;
const LOGIN_GATE_UNAVAILABLE_RETRY_BASE_MS = 700;
// Sign-in waits out a busy session coordinator, as joining does.
const sendAuthRequest = withCoordinatorRetry((input, init) => fetch(input, init).catch(asSignInRequestFailure));
const ADMIN_ACTION_EXPIRATION_WINDOW_SECONDS = 5 * 60;
export { normalizeWorkerUrl };

type UnknownRecord = Record<string, unknown>;
type CryptoProviderLike = Parameters<typeof cryptoUtils._getProvider>[0];
type WorkerAuthContext = {
  account?: unknown;
  chainId?: unknown;
  provider?: unknown;
  providerLike?: unknown;
};
type WorkerProvider = ethers.providers.ExternalProvider & {
  address?: unknown;
  request?: (request: { method: string; params?: unknown[] }) => Promise<unknown>;
  selectedAddress?: unknown;
};
type WorkerAuthStoreState = {
  profile?: {
    account?: unknown;
    network?: {
      chainId?: unknown;
      id?: unknown;
    };
    provider?: unknown;
  };
};
type SleepOptions = {
  requestAddress?: unknown;
  requestAuthEpoch?: number;
  signal?: AbortSignal | null;
};
type BuildSiweMessageOptions = {
  address?: unknown;
  chainId?: unknown;
  domain?: unknown;
  expirationTime?: string;
  issuedAt?: string;
  nonce?: unknown;
  statement?: unknown;
  uri?: unknown;
  workerUrl?: unknown;
  sessionId?: unknown;
  sessionSlug?: unknown;
};
type AdminActionAuthOptions = {
  action?: unknown;
  body?: unknown;
  context?: unknown;
  nonce?: unknown;
  sessionId?: unknown;
  sessionAuthorityMode?: unknown;
  slug?: unknown;
  workerUrl?: unknown;
};
type BootstrapAdminAuthOptions = {
  sessionId?: unknown;
  context?: unknown;
  nonce?: unknown;
  slug?: unknown;
  statement?: string;
  workerUrl?: unknown;
};
type WorkerSessionTokenOptions = ResolveWorkerTokenRequestContextOptions & {
  // false: sign in only if that asks the person for nothing, else throw WorkerSignInNeededError.
  prompt?: boolean;
  requestContext?: WorkerTokenRequestContext;
};
type InFlightTokenRequest = {
  abortController: {
    abort: () => void;
    signal: AbortSignal | null;
  };
  promise: Promise<string> | null;
  // Started by the page itself, never asking the person, so another quiet request may wait on it.
  quiet: boolean;
};
const asStoreState = (value: unknown): WorkerAuthStoreState =>
  value && typeof value === 'object' ? (value as WorkerAuthStoreState) : {};
const asWorkerAuthContext = (value: unknown): WorkerAuthContext =>
  value && typeof value === 'object' ? (value as WorkerAuthContext) : {};
const getWorkerProvider = (providerLike: unknown): WorkerProvider =>
  cryptoUtils._getProvider((providerLike || resolveDefaultProviderLike()) as CryptoProviderLike) as WorkerProvider;
/** A Worker sign-in left undone because it would have asked the person to unlock their wallet. */
export class WorkerSignInNeededError extends Error {
  constructor() {
    super(tr('Sign in to see this.'));
    this.name = 'WorkerSignInNeededError';
  }
}
export const isWorkerSignInNeededError = (error: unknown): error is WorkerSignInNeededError =>
  error instanceof WorkerSignInNeededError;
// A quiet sign-in signs after a nonce round trip and any retries, so the unlock must outlast them.
const QUIET_SIGN_IN_UNLOCK_MARGIN_MS = 30 * 1000;
// Only an unlocked passkey wallet signs without asking; any other wallet opens a window of its own.
const signsWithoutPrompt = ({ resolvedSigner, wallet }: WorkerTokenRequestContext): boolean => {
  try {
    const provider = getWorkerProvider(resolvedSigner?.provider || wallet.providerLike) as {
      isPasskeyEoa?: unknown;
      isUnlocked?: (forMs?: number) => unknown;
    };
    return provider.isPasskeyEoa === true && provider.isUnlocked?.(QUIET_SIGN_IN_UNLOCK_MARGIN_MS) === true;
  } catch {
    return false;
  }
};
const getErrorMessage = (error: unknown): string =>
  toStr(error && typeof error === 'object' ? (error as { message?: unknown }).message : '');

const shouldAllowDemoSessionFallback = (allowDemoFallback?: boolean): boolean =>
  resolveWorkerAllowDemoFallback({
    allowDemoFallback,
    getDefaultAllowDemoFallback: defaultWorkerAuthAllowDemoFallback,
  });
const resolveDefaultProviderLike = () => {
  try {
    const state = asStoreState(store?.getState?.());
    const fromStore = toStr(state?.profile?.provider || '').trim();
    if (fromStore) return fromStore;
  } catch (_) {}
  if (typeof window !== 'undefined') {
    if (window.__passkeyEoaProvider && window.__passkeyEoaProvider.isPasskeyEoa) return 'passkey_eoa';
    if (window.ethereum) return 'wagmi';
    if (window.web3authProvider) return 'web3auth';
  }
  // Default to the embedded passkey EOA because passkey auth is the primary wallet path.
  return 'passkey_eoa';
};
const getWalletContext = (overrideIn: unknown = {}) => {
  const override = asWorkerAuthContext(overrideIn);
  const overrideProviderLikeRaw = override.providerLike || override.provider || '';
  // Regression guard: ethers Web3Provider objects carry the passkey EIP-1193
  // provider. Stringifying them loses that provider in passkey-only builds.
  const overrideProviderLike =
    typeof overrideProviderLikeRaw === 'string' ? overrideProviderLikeRaw.trim() : overrideProviderLikeRaw;
  try {
    const state = asStoreState(store?.getState?.());
    const profile = state?.profile || {};
    const network = profile?.network || {};
    const storeProviderLike = toStr(profile.provider || '').trim();
    return {
      account: override.account || profile.account || '',
      providerLike: overrideProviderLike || storeProviderLike || resolveDefaultProviderLike(),
      chainId: override.chainId || network.id || network.chainId || null,
    };
  } catch {
    return {
      account: override.account || '',
      providerLike: overrideProviderLike || resolveDefaultProviderLike(),
      chainId: override.chainId || null,
    };
  }
};

const inFlightTokenRequests = new Map<string, InFlightTokenRequest>();
// A token carries the scopes its sign-in granted. Tokens issued since access
// last changed reflect current access, so their scope denials are final; a
// token issued before the change gets one fresh sign-in on a scope denial.
// The Worker reads gates through its own RPC, which can trail the chain view
// that confirmed a mint, so tokens issued soon after a change are not trusted.
const ACCESS_CHANGE_SETTLE_MS = 30 * 1000;
let workerAccessEpoch = 0;
let workerAccessChangedAtMs = 0;
const tokensIssuedForCurrentAccess = new Set<string>();

const markWorkerAccessChanged = () => {
  workerAccessEpoch += 1;
  workerAccessChangedAtMs = Date.now();
  tokensIssuedForCurrentAccess.clear();
};

// A claim or join in another tab of this browser changes access here too.
const accessChangeChannel = (() => {
  try {
    if (typeof BroadcastChannel !== 'function') return null;
    const channel = new BroadcastChannel('ce:worker-access-changed:v1');
    channel.onmessage = markWorkerAccessChanged;
    // Node's channel would otherwise keep a non-browser process alive.
    const unref = Reflect.get(channel, 'unref');
    if (typeof unref === 'function') unref.call(channel);
    return channel;
  } catch (_) {
    return null;
  }
})();

// Call after an in-app action that can grant access, such as an SBT claim or a
// Worker Group join, so a token issued before it does not hide the new scopes.
export const noteWorkerAccessChanged = () => {
  markWorkerAccessChanged();
  try {
    accessChangeChannel?.postMessage('changed');
  } catch (_) {}
};

const getCurrentWorkerAuthStoreAddress = () => {
  try {
    return normalizeAddress(store?.getState?.()?.profile?.account);
  } catch (_) {
    return '';
  }
};

const doesWorkerAuthAddressMatchStore = (address: unknown): boolean => {
  const normalizedAddress = normalizeAddress(address);
  if (!normalizedAddress) return false;
  return normalizedAddress === getCurrentWorkerAuthStoreAddress();
};

let trackedWorkerAuthAddress = getCurrentWorkerAuthStoreAddress();
if (trackedWorkerAuthAddress) adoptTokenCaches(trackedWorkerAuthAddress);

const isNonceMismatchError = (message: unknown): boolean => toStr(message).toLowerCase().includes(NONCE_MISMATCH_ERROR);

const isOnChainGateUnavailableError = (message: unknown): boolean =>
  toStr(message).toLowerCase().includes(ONCHAIN_GATE_UNAVAILABLE_ERROR);

// i18n-ignore: internal abort reason, not shown
const createAbortError = (message = 'Worker auth request aborted.') => {
  if (typeof DOMException === 'function') {
    return new DOMException(message, 'AbortError');
  }
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
};

const isAbortError = (error: unknown): boolean =>
  toStr(error && typeof error === 'object' ? (error as { name?: unknown }).name : '') === 'AbortError';

const abortInFlightTokenRequests = () => {
  inFlightTokenRequests.forEach((request) => {
    try {
      request?.abortController?.abort();
    } catch (_) {}
  });
  inFlightTokenRequests.clear();
};

const invalidateWorkerAuthState = ({ nextAddress = '' } = {}) => {
  invalidateClientAuthGeneration();
  abortInFlightTokenRequests();
  // Learning who is signed in, as after a reload, keeps the sign-ins this tab saved for them.
  // A sign-out or account switch ends them all.
  if (!trackedWorkerAuthAddress && normalizeAddress(nextAddress)) adoptTokenCaches(nextAddress);
  else resetTokenCaches(nextAddress);
  // Access noted for the previous sign-in says nothing about the next one's tokens.
  workerAccessChangedAtMs = 0;
  tokensIssuedForCurrentAccess.clear();
  forgetSignInRoutes();
  trackedWorkerAuthAddress = normalizeAddress(nextAddress);
  return getClientAuthGeneration();
};

const syncWorkerAuthAddress = (address: unknown): number => {
  const normalizedAddress = normalizeAddress(address);
  if (!normalizedAddress) return getClientAuthGeneration();
  // The Redux store is the active-account source of truth. Stale request
  // context must not be able to re-adopt a logged-out or switched account.
  if (!doesWorkerAuthAddressMatchStore(normalizedAddress)) {
    return getClientAuthGeneration();
  }
  if (trackedWorkerAuthAddress && trackedWorkerAuthAddress !== normalizedAddress) {
    return invalidateWorkerAuthState({ nextAddress: normalizedAddress });
  }
  if (!trackedWorkerAuthAddress) adoptTokenCaches(normalizedAddress);
  trackedWorkerAuthAddress = normalizedAddress;
  return getClientAuthGeneration();
};

const assertWorkerAuthRequestCurrent = (
  signal: AbortSignal | null,
  requestAuthEpoch: number | undefined,
  requestAddress: unknown = '',
): void => {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (requestAuthEpoch !== getClientAuthGeneration()) {
    // i18n-ignore: internal abort reason, not shown
    throw createAbortError('Worker auth request invalidated.');
  }
  const normalizedRequestAddress = normalizeAddress(requestAddress);
  if (normalizedRequestAddress && !doesWorkerAuthAddressMatchStore(normalizedRequestAddress)) {
    // i18n-ignore: internal abort reason, not shown
    throw createAbortError('Worker auth request no longer matches the active account.');
  }
};

const sleep = (ms: number, { signal, requestAuthEpoch, requestAddress }: SleepOptions = {}) =>
  new Promise<void>((resolve, reject) => {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timerId !== null) clearTimeout(timerId);
    };
    const onAbort = () => {
      clearTimer();
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      reject(createAbortError());
    };
    const finish = (cb: () => void) => {
      clearTimer();
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      cb();
    };
    try {
      assertWorkerAuthRequestCurrent(signal ?? null, requestAuthEpoch, requestAddress);
    } catch (error) {
      reject(error);
      return;
    }
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    timerId = setTimeout(() => {
      finish(() => {
        try {
          assertWorkerAuthRequestCurrent(signal ?? null, requestAuthEpoch, requestAddress);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    }, ms);
  });

const resolveSignerAddress = async (providerLike: unknown, fallbackAddress: unknown = '') => {
  const provider = getWorkerProvider(providerLike);
  let address = normalizeAddress(fallbackAddress) || normalizeAddress(provider?.selectedAddress || provider?.address);
  if (provider && typeof provider.request === 'function') {
    try {
      const accounts = await provider.request({ method: 'eth_accounts' });
      if (Array.isArray(accounts) && accounts[0]) {
        address = normalizeAddress(accounts[0]);
      }
    } catch (_) {}
  }
  return { provider, address };
};

const resolveWorkerTokenRequestContext = async ({
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
  allowDemoFallback,
  resolveWorkerUrl = false,
  resolvedAddress,
}: ResolveWorkerTokenRequestContextOptions = {}) => {
  const allowDemoFallbackResolved = shouldAllowDemoSessionFallback(allowDemoFallback);
  const resolvedSession = resolveWorkerSessionContext({
    sessionSlug,
    sessionConfig,
    allowDemoFallback: allowDemoFallbackResolved,
    getDefaultAllowDemoFallback: defaultWorkerAuthAllowDemoFallback,
  });
  const slug = resolvedSession.sessionSlug;
  const sessionId = resolveWorkerAuthSessionId(resolvedSession.sessionConfig);
  const wallet = getWalletContext(context || {});
  const resolvedSigner = normalizeAddress(resolvedAddress)
    ? null
    : await resolveSignerAddress(wallet.providerLike, wallet.account);
  const address = normalizeAddress(resolvedAddress || resolvedSigner?.address);
  const authEpoch = syncWorkerAuthAddress(address);
  assertWorkerAuthRequestCurrent(null, authEpoch, address);
  const resolvedWorkerUrl = normalizeWorkerUrl(
    workerUrl ||
      (resolveWorkerUrl
        ? await getCorsProxyUrlOrThrow({
            sessionSlug: slug,
            sessionConfig: resolvedSession.sessionConfig,
            context,
            allowDemoFallback: allowDemoFallbackResolved,
          })
        : ''),
  );
  return {
    allowDemoFallbackResolved,
    resolvedSession,
    slug,
    wallet,
    resolvedSigner,
    address,
    resolvedWorkerUrl,
    sessionId,
    storageKey: resolvedWorkerUrl ? buildTokenCacheKey({ workerUrl: resolvedWorkerUrl, slug, sessionId, address }) : '',
    authEpoch,
  };
};

type WorkerTokenRequestContext = Awaited<ReturnType<typeof resolveWorkerTokenRequestContext>>;

try {
  if (typeof store?.subscribe === 'function') {
    store.subscribe(() => {
      let nextAddress = '';
      try {
        nextAddress = normalizeAddress(store?.getState?.()?.profile?.account);
      } catch (_) {
        nextAddress = '';
      }
      if (nextAddress === trackedWorkerAuthAddress) return;
      invalidateWorkerAuthState({ nextAddress });
    });
  }
} catch (_) {}

export const buildSiweMessage = ({
  address,
  nonce,
  chainId,
  domain,
  uri,
  statement,
  issuedAt,
  expirationTime,
  workerUrl,
  sessionId,
  sessionSlug,
}: BuildSiweMessageOptions = {}) => {
  const addr = toStr(address).trim();
  const host = toStr(domain || (typeof window !== 'undefined' ? window.location.host : '')).trim();
  const origin = toStr(uri || (typeof window !== 'undefined' ? window.location.origin : '')).trim();
  const chain = Number(chainId || 1);
  const issued = issuedAt || new Date().toISOString();
  const exp = expirationTime || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  // i18n-ignore: SIWE statement the wallet signs and the Worker checks
  const note = statement || 'Sign in to Context Engine.';
  return buildSharedSiweMessage({
    address: addr,
    nonce,
    chainId: chain,
    domain: host,
    uri: origin,
    statement: note,
    issuedAt: issued,
    expirationTime: exp,
    workerUrl,
    sessionId: toStr(sessionId),
    sessionSlug: normalizeSessionSlug(sessionSlug),
  });
};

const signMessage = async ({
  message,
  providerLike,
  address,
}: {
  address?: string;
  message: string;
  providerLike?: unknown;
}) => {
  const provider = getWorkerProvider(providerLike);
  const ethersProvider = new ethers.providers.Web3Provider(provider, 'any');
  const signer = address ? ethersProvider.getSigner(address) : ethersProvider.getSigner();
  return signer.signMessage(message);
};

const signTypedDataV4 = async ({
  typedData,
  provider,
  address,
}: {
  address: string;
  provider: WorkerProvider | null | undefined;
  typedData: unknown;
}) => {
  if (!provider || typeof provider.request !== 'function') {
    // i18n-ignore: sign-in code: technical error left English (owner rule)
    throw new Error('Wallet provider does not support typed-data signing.');
  }
  return provider.request({
    method: 'eth_signTypedData_v4',
    params: [address, JSON.stringify(typedData)],
  });
};

export const buildSignedAdminActionAuth = async ({
  action,
  slug,
  body,
  workerUrl,
  context,
  nonce: providedNonce,
  sessionId: providedSessionId,
  sessionAuthorityMode,
}: AdminActionAuthOptions = {}) => {
  const actionName = toStr(action).trim().toLowerCase();
  // i18n-ignore: internal guard for callers
  if (!actionName) throw new Error('Admin action is required.');

  const resolvedWorkerUrl = normalizeWorkerUrl(workerUrl);
  // i18n-ignore: sign-in status matched by arweave/publishUploadAuth.ts
  if (!resolvedWorkerUrl) throw new Error('Worker URL is missing.');

  const wallet = getWalletContext(context || {});
  const resolvedSigner = await resolveSignerAddress(wallet.providerLike, wallet.account);
  const address = normalizeAddress(resolvedSigner.address);
  if (!address) {
    // i18n-ignore: sign-in status matched by SBTs/createSbtGroupHelpers.ts
    throw new Error('Connect a wallet to sign admin requests.');
  }

  const targetSlug = normalizeSessionSlug(slug);
  const actionBody = body && typeof body === 'object' ? (body as UnknownRecord) : {};
  const exactSessionId = resolveAdminActionSessionId({
    body: actionBody,
    providedSessionId,
    sessionAuthorityMode,
  });
  const bootstrapWorkerCanonicalIdentity =
    !!exactSessionId && shouldBootstrapWorkerCanonicalIdentity({ action: actionName, body: actionBody });
  const audience = resolveAdminActionAudience(resolvedWorkerUrl);
  if (!audience) {
    // i18n-ignore: sign-in code: technical error left English (owner rule)
    throw new Error('Unable to resolve admin audience.');
  }

  // An externally supplied slug-scoped nonce cannot prove which same-slug
  // Worker identity issued it. Exact Worker actions always obtain a fresh
  // nonce bound to the canonical session ID.
  let nonce = exactSessionId ? '' : toStr(providedNonce).trim();
  if (!nonce) {
    const nonceEndpoint = `${resolvedWorkerUrl}/auth/nonce`;
    const nonceResp = await fetchWorkerAuthEndpoint(nonceEndpoint, {
      method: 'POST',
      headers: buildWorkerAuthNonceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        address,
        sessionSlug: targetSlug,
        ...(exactSessionId ? { sessionId: exactSessionId } : {}),
        adminAction: true,
        ...(bootstrapWorkerCanonicalIdentity ? { bootstrapWorkerCanonicalIdentity: true } : {}),
      }),
    });
    const nonceData = await nonceResp.json().catch(() => ({}));
    if (!nonceResp.ok) {
      if (Number(nonceResp.status || 0) === 404) {
        // i18n-ignore: sign-in status matched by publishUploadAuth.ts and createSbtGroupHelpers.ts
        throw new Error('Worker auth nonce route not supported (404).');
      }
      throw createWorkerAuthRemoteError({ kind: 'admin_nonce', payload: nonceData, status: nonceResp.status });
    }
    if (!nonceData?.nonce) {
      // i18n-ignore: sign-in code: technical error left English (owner rule)
      throw new Error('Worker nonce response missing nonce.');
    }
    assertWorkerAuthResponseIdentity(nonceData, {
      expectedSessionId: exactSessionId,
      expectedSessionSlug: targetSlug,
      kind: 'admin_nonce',
    });
    nonce = toStr(nonceData.nonce).trim();
  }

  const expiration = Math.floor(Date.now() / 1000) + ADMIN_ACTION_EXPIRATION_WINDOW_SECONDS;
  const bodyHash = buildAdminActionBodyHash(actionBody);
  const typedData = buildAdminActionTypedData({
    action: actionName,
    slug: targetSlug,
    bodyHash,
    nonce,
    audience,
    expiration,
  });
  const signature = await signTypedDataV4({
    typedData,
    provider: resolvedSigner.provider,
    address,
  });

  let recovered = '';
  try {
    recovered = ethers.utils.verifyTypedData(typedData.domain, ADMIN_ACTION_TYPES, typedData.message, signature);
  } catch (_) {
    recovered = '';
  }
  if (!recovered || normalizeAddress(recovered) !== address) {
    throw new Error(
      // i18n-ignore: sign-in code: template left unchanged (owner rule)
      `Typed data signature does not match signer address${recovered ? ` (recovered ${recovered})` : ''}. Reconnect wallet and try again.`,
    );
  }

  return {
    address,
    signature,
    action: actionName,
    slug: targetSlug,
    bodyHash,
    nonce,
    audience,
    expiration,
  };
};

export const buildSignedBootstrapAdminAuth = async ({
  slug,
  sessionId: providedSessionId,
  workerUrl,
  context,
  // i18n-ignore: statement the admin wallet signs
  statement = 'Admin request: bootstrap arweave upload',
  nonce: providedNonce,
}: BootstrapAdminAuthOptions = {}) => {
  const resolvedWorkerUrl = normalizeWorkerUrl(workerUrl);
  // i18n-ignore: sign-in status matched by arweave/publishUploadAuth.ts
  if (!resolvedWorkerUrl) throw new Error('Worker URL is missing.');

  const wallet = getWalletContext(context || {});
  const resolvedSigner = await resolveSignerAddress(wallet.providerLike, wallet.account);
  const address = normalizeAddress(resolvedSigner.address);
  if (!address) {
    // i18n-ignore: sign-in status matched by SBTs/createSbtGroupHelpers.ts
    throw new Error('Connect a wallet to sign admin requests.');
  }

  const targetSlug = normalizeSessionSlug(slug);
  let sessionId = toStr(providedSessionId).trim().toLowerCase();
  let nonce = toStr(providedNonce).trim();
  if (!nonce) {
    const nonceEndpoint = `${resolvedWorkerUrl}/auth/nonce`;
    const nonceResp = await fetchWorkerAuthEndpoint(nonceEndpoint, {
      method: 'POST',
      headers: buildWorkerAuthNonceHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        address,
        sessionSlug: targetSlug,
        ...(sessionId ? { sessionId } : {}),
        adminAction: true,
      }),
    });
    const nonceData = await nonceResp.json().catch(() => ({}));
    if (!nonceResp.ok) {
      if (Number(nonceResp.status || 0) === 404) {
        // i18n-ignore: sign-in status matched by publishUploadAuth.ts and createSbtGroupHelpers.ts
        throw new Error('Worker auth nonce route not supported (404).');
      }
      throw createWorkerAuthRemoteError({ kind: 'admin_nonce', payload: nonceData, status: nonceResp.status });
    }
    if (!nonceData?.nonce) {
      // i18n-ignore: sign-in code: technical error left English (owner rule)
      throw new Error('Worker nonce response missing nonce.');
    }
    nonce = toStr(nonceData.nonce).trim();
    sessionId = sessionId || toStr(nonceData.sessionId).trim().toLowerCase();
  }

  const message = buildSiweMessage({
    address,
    nonce,
    workerUrl: resolvedWorkerUrl,
    sessionSlug: targetSlug,
    sessionId,
    chainId: wallet.chainId || 1,
    // i18n-ignore: statement the admin wallet signs
    statement: toStr(statement).trim() || 'Admin request: bootstrap arweave upload',
  });
  const signature = await signMessage({
    message,
    providerLike: wallet.providerLike,
    address,
  });

  return {
    address,
    message,
    signature,
    sessionSlug: targetSlug,
    ...(sessionId ? { sessionId } : {}),
  };
};

const readCachedWorkerSessionToken = ({
  storageKey,
  resolvedWorkerUrl,
  sessionId,
  slug,
  address,
}: WorkerTokenRequestContext): string => {
  const cached = readScopedTokenCache(storageKey, {
    workerUrl: resolvedWorkerUrl,
    sessionId,
    sessionSlug: slug,
    address,
  });
  return cached?.ok && cached.token ? cached.token : '';
};

const WORKER_SESSION_TOKEN_EVENT = 'ce:worker-session-token';

const notifyWorkerSessionToken = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(WORKER_SESSION_TOKEN_EVENT));
};

/** Hears each new Worker token, as what someone may read can widen once the Worker knows who they are. */
export const subscribeWorkerSessionToken = (listener: () => void): (() => void) => {
  window.addEventListener(WORKER_SESSION_TOKEN_EVENT, listener);
  return () => window.removeEventListener(WORKER_SESSION_TOKEN_EVENT, listener);
};

export const hasWorkerAccount = () => !!getCurrentWorkerAuthStoreAddress();

/** The Worker token this browser already holds for the signed-in person, or '': unlike getWorkerSessionToken,
 *  a missing or expired one never starts a sign-in. */
export const getCachedWorkerSessionToken = async (options: WorkerSessionTokenOptions = {}): Promise<string> => {
  const account = normalizeAddress((options.context as { account?: unknown } | undefined)?.account);
  if (!account) return '';
  try {
    return readCachedWorkerSessionToken(
      await resolveWorkerTokenRequestContext({ ...options, resolvedAddress: account, resolveWorkerUrl: true }),
    );
  } catch {
    return '';
  }
};

/** Whether this browser already holds a Worker token for the signed-in person, so using it asks them for nothing. */
export const hasCachedWorkerSessionToken = async (options: WorkerSessionTokenOptions = {}): Promise<boolean> =>
  !!(await getCachedWorkerSessionToken(options));

export const getWorkerSessionToken = async ({
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
  allowDemoFallback,
  requestContext,
  prompt = true,
}: WorkerSessionTokenOptions = {}) => {
  const resolvedRequest =
    requestContext ||
    (await resolveWorkerTokenRequestContext({
      sessionSlug,
      sessionConfig,
      context,
      workerUrl,
      allowDemoFallback,
      resolveWorkerUrl: true,
    }));
  const {
    slug,
    wallet,
    resolvedSigner,
    address,
    resolvedWorkerUrl,
    sessionId,
    storageKey,
    authEpoch: requestAuthEpoch,
  } = resolvedRequest;
  if (!address) {
    // i18n-ignore: sign-in status matched by workerResponseHydration.ts and createSbtGroupHelpers.ts
    throw new Error('Connect a wallet to authenticate with the worker.');
  }

  assertWorkerAuthRequestCurrent(null, requestAuthEpoch, address);
  if (typeof window !== 'undefined') {
    accountLog.log('[workerAuth] resolved worker URL', { slug, resolvedWorkerUrl });
  }
  const cachedToken = readCachedWorkerSessionToken(resolvedRequest);
  if (cachedToken) {
    return cachedToken;
  }
  // Signed in to an agent's account without its key: nothing here can sign for a new sign-in. One is made through
  // the attached passkey where there is one; otherwise this is a sign-in the page can't make.
  if (isAgentLinkProvider(wallet.providerLike)) {
    const renewed = await renewAgentLinkSignIn({ address, workerUrl: resolvedWorkerUrl, sessionSlug: slug, prompt });
    assertWorkerAuthRequestCurrent(null, requestAuthEpoch, address);
    if (!renewed) throw new WorkerSignInNeededError();
    writeTokenCache(
      storageKey,
      buildTokenCacheEnvelope({ ...renewed, workerUrl: resolvedWorkerUrl, sessionId, sessionSlug: slug, address }),
    );
    notifyWorkerSessionToken();
    return renewed.token;
  }

  const existingRequest = inFlightTokenRequests.get(storageKey);
  // Prompts are for what the person does: what the page does by itself signs in only silently, and never waits on a
  // sign-in the person was asked for and may never finish.
  if (existingRequest?.promise && (prompt || existingRequest.quiet)) return existingRequest.promise;
  if (!prompt && (existingRequest?.promise || !signsWithoutPrompt(resolvedRequest))) {
    throw new WorkerSignInNeededError();
  }

  const abortController =
    typeof AbortController === 'function' ? new AbortController() : { abort: () => {}, signal: null };
  const requestToken = async () => {
    const signal = abortController.signal;
    const requestAccessEpoch = workerAccessEpoch;
    const chainId = wallet.chainId || 1;
    const providerLike = resolvedSigner?.provider || wallet.providerLike;

    const performLogin = async () => {
      assertWorkerAuthRequestCurrent(signal, requestAuthEpoch, address);
      const nonceResp = await sendAuthRequest(`${resolvedWorkerUrl}/auth/nonce`, {
        method: 'POST',
        headers: buildWorkerAuthNonceHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(bindWorkerAuthRequestIdentity({ address, sessionSlug: slug }, sessionId)),
        signal: signal || undefined,
      });
      const nonceData = await nonceResp.json().catch(() => ({}));
      if (!nonceResp.ok) {
        if (Number(nonceResp.status || 0) === 404) {
          // i18n-ignore: sign-in status matched by publishUploadAuth.ts and createSbtGroupHelpers.ts
          throw new Error('Worker auth nonce route not supported (404).');
        }
        throw createWorkerAuthRemoteError({ kind: 'worker_nonce', payload: nonceData, status: nonceResp.status });
      }
      if (!nonceData?.nonce) {
        // i18n-ignore: sign-in code: technical error left English (owner rule)
        throw new Error('Worker nonce response missing nonce.');
      }
      assertWorkerAuthResponseIdentity(nonceData, {
        expectedSessionId: sessionId,
        expectedSessionSlug: slug,
        kind: 'nonce',
      });

      assertWorkerAuthRequestCurrent(signal, requestAuthEpoch, address);
      const message = buildSiweMessage({
        address,
        nonce: nonceData.nonce,
        chainId,
        // i18n-ignore: SIWE statement the wallet signs and the Worker checks
        statement: 'Sign in to Context Engine.',
        workerUrl: resolvedWorkerUrl,
        sessionId,
        sessionSlug: slug,
      });
      const signature = await signMessage({
        message,
        providerLike,
        address,
      });

      assertWorkerAuthRequestCurrent(signal, requestAuthEpoch, address);
      const loginResp = await sendAuthRequest(`${resolvedWorkerUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          bindWorkerAuthRequestIdentity({ address, message, signature, sessionSlug: slug }, sessionId),
        ),
        signal: signal || undefined,
      });
      const loginData: WorkerLoginResponse = await loginResp.json().catch(() => ({}));
      if (!loginResp.ok) {
        if (Number(loginResp.status || 0) === 404) {
          // i18n-ignore: sign-in status matched by publishUploadAuth.ts and createSbtGroupHelpers.ts
          throw new Error('Worker auth login route not supported (404).');
        }
        throw createWorkerAuthRemoteError({ kind: 'worker_login', payload: loginData, status: loginResp.status });
      }
      if (!loginData?.token) {
        // i18n-ignore: sign-in code: technical error left English (owner rule)
        throw new Error('Worker login did not return a token.');
      }
      assertWorkerAuthResponseIdentity(loginData, {
        expectedSessionId: sessionId,
        expectedSessionSlug: slug,
        kind: 'login',
      });
      return loginData;
    };

    let loginData = null;
    let retriedWithFreshNonce = false;
    for (let attempt = 0; attempt <= LOGIN_GATE_UNAVAILABLE_RETRIES; attempt += 1) {
      try {
        loginData = await performLogin();
        break;
      } catch (err) {
        if (isAbortError(err)) throw err;
        if ((isNonceMismatchError(getErrorMessage(err)) || isWorkerAuthBusySignIn(err)) && !retriedWithFreshNonce) {
          // The Worker refused this nonce (it expired, or was issued for another wallet or request),
          // or was too busy to sign in and may have spent it. Retry once with a fresh nonce.
          retriedWithFreshNonce = true;
          continue;
        }
        const canRetryGateUnavailable =
          isOnChainGateUnavailableError(getErrorMessage(err)) && attempt < LOGIN_GATE_UNAVAILABLE_RETRIES;
        if (!canRetryGateUnavailable) throw err;
        const retryInMs = LOGIN_GATE_UNAVAILABLE_RETRY_BASE_MS * (attempt + 1);
        accountLog.warn('[workerAuth] transient gate-read failure during login; retrying', {
          slug,
          workerUrl: resolvedWorkerUrl,
          attempt: attempt + 1,
          retryInMs,
        });
        await sleep(retryInMs, { signal, requestAuthEpoch, requestAddress: address });
      }
    }
    if (!loginData?.token) {
      // i18n-ignore: sign-in code: technical error left English (owner rule)
      throw new Error('Worker login did not return a token.');
    }

    // Regression guard: keep the cache write gated by the same auth epoch that
    // started this request; otherwise logout/account-switch can resurrect auth.
    assertWorkerAuthRequestCurrent(signal, requestAuthEpoch, address);
    // Noted only for a sign-in that is still this tab's: both carry what this Worker said of this session.
    // A passkey is attached to this very account: its person is told, and can take it off.
    if (loginData.attachedPasskey) {
      noteAttachedPasskey({
        workerUrl: resolvedWorkerUrl,
        sessionSlug: slug,
        sessionId,
        account: address,
        attached: loginData.attachedPasskey,
      });
    }
    // This sign-in's key is a passkey attached to an account an AI agent set up: the session page offers that account.
    if (loginData.linkedAgentAccount) {
      noteLinkedAgentAccount({
        workerUrl: resolvedWorkerUrl,
        sessionSlug: slug,
        sessionId,
        passkey: address,
        linked: loginData.linkedAgentAccount,
        token: loginData.token,
      });
    }
    writeTokenCache(
      storageKey,
      buildTokenCacheEnvelope({
        token: loginData.token,
        exp: Number(loginData.exp || 0),
        workerUrl: resolvedWorkerUrl,
        sessionId,
        sessionSlug: slug,
        address,
      }),
    );
    notifyWorkerSessionToken();
    // An access change during sign-in may postdate the scopes this token holds.
    if (requestAccessEpoch === workerAccessEpoch && Date.now() - workerAccessChangedAtMs >= ACCESS_CHANGE_SETTLE_MS) {
      tokensIssuedForCurrentAccess.add(loginData.token);
    }

    return loginData.token;
  };

  const inFlightRequest: InFlightTokenRequest = { abortController, promise: null, quiet: !prompt };
  const inFlight = requestToken().finally(() => {
    if (inFlightTokenRequests.get(storageKey) === inFlightRequest) {
      inFlightTokenRequests.delete(storageKey);
    }
  });
  inFlightRequest.promise = inFlight;
  inFlightTokenRequests.set(storageKey, inFlightRequest);
  return inFlight;
};

export const clearWorkerSessionToken = ({
  requestContext,
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
  allowDemoFallback,
}: WorkerSessionTokenOptions = {}) => {
  const clearToken = async () => {
    const resolvedRequest =
      requestContext ||
      (await resolveWorkerTokenRequestContext({
        sessionSlug,
        sessionConfig,
        context,
        workerUrl,
        allowDemoFallback,
        resolveWorkerUrl: false,
      }));
    const storageKey = toStr(resolvedRequest?.storageKey).trim();
    if (!storageKey) return;
    clearTokenCache(storageKey);
  };
  return clearToken();
};

export const clearAllWorkerSessionTokens = () => {
  // Signing out ends each sign-in at its Worker too, so a copied token stops working.
  // A Worker that can't be reached keeps the sign-in until it expires. Sign-ins the page replaced are ended
  // here as well, because the reset below forgets them.
  [...listHeldTokens(), ...listReplacedTokens()].forEach(({ workerUrl, sessionSlug, token }) => {
    globalThis
      .fetch?.(`${workerUrl}/auth/logout`, {
        method: 'POST',
        headers: buildWorkerAuthHeadersForToken({ token, slug: sessionSlug }),
        keepalive: true,
      })
      ?.catch?.(() => undefined);
  });
  invalidateWorkerAuthState({ nextAddress: '' });
};

const buildWorkerAuthHeadersForToken = ({ token, slug }: { slug?: unknown; token?: unknown } = {}) => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (slug) {
    // NOTE: Some deployed workers (ex: older "test-*" builds) only allow `X-Group-Slug`
    // in CORS preflights. Sending `X-Session-Slug` can cause browsers to block requests
    // with a generic "Load failed" network error even when the worker is healthy.
    //
    // The worker-side auth handler accepts either header (it checks `x-session-slug ?? x-group-slug`),
    // so sending only `X-Group-Slug` keeps compatibility without sacrificing modern workers.
    headers['X-Group-Slug'] = toStr(slug);
  }
  return headers;
};

const getWorkerAuthHeadersWithMeta = async ({
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
  allowDemoFallback,
  prompt,
}: ResolveWorkerTokenRequestContextOptions & { prompt?: boolean } = {}) => {
  const resolvedRequest = await resolveWorkerTokenRequestContext({
    sessionSlug,
    sessionConfig,
    context,
    workerUrl,
    allowDemoFallback,
    resolveWorkerUrl: true,
  });
  const token = await getWorkerSessionToken({
    requestContext: resolvedRequest,
    prompt,
  });
  const headers = buildWorkerAuthHeadersForToken({ token, slug: resolvedRequest.slug });
  return { headers, requestContext: resolvedRequest, token };
};

export const getWorkerAuthHeaders = async ({
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
  allowDemoFallback,
}: ResolveWorkerTokenRequestContextOptions = {}) => {
  const { headers } = await getWorkerAuthHeadersWithMeta({
    sessionSlug,
    sessionConfig,
    context,
    workerUrl,
    allowDemoFallback,
  });
  return headers;
};

export const fetchWorkerWithAuth = async (
  url: RequestInfo | URL,
  options: RequestInit = {},
  opts: WorkerFetchAuthOptions = {},
): Promise<Response> => {
  const resolvedSession = resolveWorkerSessionContext({
    sessionSlug: opts.sessionSlug,
    sessionConfig: opts.sessionConfig,
    allowDemoFallback: shouldAllowDemoSessionFallback(opts.allowDemoFallback),
    getDefaultAllowDemoFallback: defaultWorkerAuthAllowDemoFallback,
  });
  const slug = resolvedSession.sessionSlug;
  const workerUrl = normalizeWorkerUrl(opts.workerUrl || url);
  const bodyIsStream = isStreamBody(options?.body);
  // A private session's read proof goes with every request to its Worker, signed in or out.
  const send = withCoordinatorRetry((input, init) =>
    fetch(input, { ...init, headers: withGroupReadHeader(new Headers(init?.headers), workerUrl, slug) }),
  );
  const anonymousOnly = opts.anonymousOnly === true;
  const startedSignedOut = !getCurrentWorkerAuthStoreAddress();
  const startingAuthEpoch = getClientAuthGeneration();
  const routeKey = signInRouteKey(url, slug);
  const anonymousAllowed = (opts.preferAnonymous || anonymousOnly) && (!bodyIsStream || anonymousOnly);
  // Only while a token is held: one route key can cover reads that differ (blob ids, batch bodies), so a
  // public one must not start a sign-in just because a private one needed it.
  const signInKnownNeeded =
    anonymousAllowed &&
    !anonymousOnly &&
    !startedSignedOut &&
    signInRouteRemembered(routeKey) &&
    (await hasCachedWorkerSessionToken({
      sessionSlug: slug,
      sessionConfig: resolvedSession.sessionConfig,
      context: { ...(opts.context as object), account: getCurrentWorkerAuthStoreAddress() },
      workerUrl,
      allowDemoFallback: opts.allowDemoFallback,
    }));
  const sendAnonymously = async (): Promise<Response> => {
    const anonymousHeaders = buildAnonymousHeaders({
      baseHeaders: options.headers,
      slug,
    });
    try {
      return await send(url, { ...options, headers: anonymousHeaders });
    } catch (anonymousError) {
      if (bodyIsStream) throw anonymousError;
      // Backward compatibility: older workers may reject preflight when this header is unknown.
      const hasAnonRateId = toStr(anonymousHeaders.get('X-Anonymous-Client-Id')).trim().length > 0;
      if (!hasAnonRateId) throw anonymousError;
      const canRetryWithoutRateId = await shouldRetryAnonymousWithoutRateId({
        workerUrl,
        anonymousHeaders,
        options,
      });
      if (!canRetryWithoutRateId) throw anonymousError;
      return send(url, { ...options, headers: stripAnonymousRateIdHeader(anonymousHeaders) });
    }
  };
  let anonymousResponse: Response | null = null;
  // Whether the signed-out refusal was a sign-in rule, not a rate limit or a gate outage.
  let refusedForSignIn = false;
  if (anonymousAllowed && !signInKnownNeeded) {
    const requestApiKey = readRequestApiKey(options?.body);
    anonymousResponse = await sendAnonymously();
    // Explicitly anonymous-only callers (such as background suggestions) must
    // never turn a denial into an interactive wallet or passkey signing prompt.
    if (anonymousOnly) return anonymousResponse;
    const shouldFallback =
      (await shouldFallbackToAuthenticatedFlow(anonymousResponse, {
        requestApiKey,
        signedIn: !startedSignedOut,
        fallbackOnGateUnavailable: opts.fallbackOnGateUnavailable === true,
      })) ||
      (anonymousResponse.ok && (await opts.anonymousRefused?.(anonymousResponse.clone())) === true);
    if (!shouldFallback) {
      return anonymousResponse;
    }
    refusedForSignIn =
      anonymousResponse.status !== 429 &&
      !/gate data unavailable/i.test(await readResponseErrorMessage(anonymousResponse));
  }
  // An unlocked extension is not an app login. Keep the useful route denial
  // when signed out; account changes during a request still use abort handling.
  if (
    anonymousResponse &&
    startedSignedOut &&
    !getCurrentWorkerAuthStoreAddress() &&
    startingAuthEpoch === getClientAuthGeneration()
  ) {
    return anonymousResponse;
  }
  let authHeaders: Record<string, string> | null = null;
  let authRequestContext: WorkerTokenRequestContext | null = null;
  let authToken = '';
  // requireAccount fails the request rather than send under whoever is signed in now: checked before
  // anyone is asked to sign, and again after sign-in, in case the page and wallet both switched meanwhile.
  const requiredAccount = normalizeAddress(opts.requireAccount || '');
  const assertRequiredAccount = (address: unknown) => {
    if (requiredAccount && normalizeAddress(address) !== requiredAccount) {
      throw new Error(tr('A different account is signed in now.'));
    }
  };
  assertRequiredAccount(getCurrentWorkerAuthStoreAddress());
  try {
    const authResult = await getWorkerAuthHeadersWithMeta({
      sessionSlug: slug,
      sessionConfig: resolvedSession.sessionConfig,
      context: opts.context,
      workerUrl,
      allowDemoFallback: opts.allowDemoFallback,
      prompt: opts.prompt,
    });
    assertRequiredAccount(authResult.requestContext?.address);
    authHeaders = authResult.headers;
    authRequestContext = authResult.requestContext;
    authToken = toStr(authResult.token);
  } catch (err) {
    const signInNeeded = isWorkerSignInNeededError(err) || /authenticate with the worker/i.test(getErrorMessage(err));
    // A remembered route whose token lapsed in between is asked signed out as before.
    if (signInKnownNeeded && signInNeeded) return sendAnonymously();
    // When anonymous-first is enabled and no wallet is connected, surface
    // the original anonymous worker denial instead of a wallet-auth error.
    if (anonymousResponse && signInNeeded) {
      return anonymousResponse;
    }
    throw err;
  }
  const headers = mergeHeaders(options.headers, authHeaders);
  const response = await send(url, { ...options, headers });
  if (refusedForSignIn && response.ok && startingAuthEpoch === getClientAuthGeneration()) rememberSignInRoute(routeKey);
  if ((response.status !== 401 && response.status !== 403) || opts.retry === false) return response;
  const tokenRefused = await shouldRetryAuthenticatedResponse(response);
  // A sign-in held without the account's key can't be made again by signing, so a scope it lacks stays refused.
  const scopeOutdated =
    !tokenRefused &&
    !isAgentLinkProvider(authRequestContext?.wallet?.providerLike) &&
    !tokensIssuedForCurrentAccess.has(authToken) &&
    (await isTokenScopeDenialResponse(response));
  // A token refused one scope still serves the rest: the page's own request keeps it unless a new one signs unasked.
  if (scopeOutdated && opts.prompt === false && !(authRequestContext && signsWithoutPrompt(authRequestContext))) {
    return response;
  }
  if (tokenRefused || scopeOutdated) {
    // A concurrent retry may already have replaced this token; reuse its replacement.
    if (!authRequestContext || readCachedWorkerSessionToken(authRequestContext) === authToken) {
      await clearWorkerSessionToken({
        requestContext: authRequestContext,
        sessionSlug: slug,
        sessionConfig: resolvedSession.sessionConfig,
        context: opts.context,
        workerUrl,
        allowDemoFallback: opts.allowDemoFallback,
      });
    }
    // The remembered route skipped the signed-out try, which may serve this request: start over from it, once.
    if (signInKnownNeeded) return fetchWorkerWithAuth(url, options, { ...opts, retry: false });
    let retryToken: string;
    try {
      retryToken = await getWorkerSessionToken({ requestContext: authRequestContext, prompt: opts.prompt });
    } catch (err) {
      // The page's own request reports the refusal rather than asking the person to sign in again.
      if (isWorkerSignInNeededError(err)) return response;
      throw err;
    }
    const retryAuth = buildWorkerAuthHeadersForToken({
      token: retryToken,
      slug: authRequestContext?.slug || slug,
    });
    const retryHeaders = mergeHeaders(options.headers, retryAuth);
    return send(url, { ...options, headers: retryHeaders });
  }
  return response;
};

export const __test__workerAuthTokenCache = {
  buildTokenCacheEnvelope,
  buildTokenCacheKey,
  normalizeTokenCacheEntry,
};
