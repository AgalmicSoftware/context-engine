import { normalizeSessionIdHex } from '@ce-shared/auth/siweMessage.mjs';
type UnknownRecord = Record<string, unknown>;

import { tr } from '../i18n/translate';
import { classifySessionModeProfileSupport, type SessionModeProfile } from './sessionModeProfile';
import { groupReadHeaders, notePrivateSession } from '../worker/workerGroupReadProof';

export type DiscoveryEnvironment = 'development' | 'production' | 'test' | string;

type WorkerOriginOptions = {
  environment?: DiscoveryEnvironment;
};

type ValidateBootstrapOptions = WorkerOriginOptions & {
  expectedSlug: string;
  workerOrigin: string;
  // Set when a session list names the session's ID: a Worker reporting any other refuses to open.
  expectedSessionId?: string;
};

type FetchBootstrapOptions = WorkerOriginOptions & {
  fetchImpl?: typeof fetch;
  sessionSlug: string;
  expectedSessionId?: string;
  signal?: AbortSignal;
  workerQueryValue: unknown;
  /** This tab's sign-in for the session, sent only when the Worker answers with a private session's shell. */
  memberToken?: (workerOrigin: string, sessionSlug: string) => string;
  /** A change of access can sign people out before their local expiry. */
  onRejectedToken?: (token: string) => void;
};

/** Why a private session's Worker sent only its shell: no invite proof came, or the one sent doesn't admit. */
export type PrivateSessionShell = 'invite_required' | 'invite_invalid';

export type WorkerCanonicalSessionBootstrap = {
  config: UnknownRecord;
  configRevision: string;
  sessionId: string;
  sessionSlug: string;
  workerOrigin: string;
};

// Unknown values fail closed: the page shows the private session's way in, never a half-empty session.
const readPrivateSessionShell = (value: unknown): PrivateSessionShell | null => {
  if (value === undefined || value === null || value === false) return null;
  return value === 'invite_invalid' ? 'invite_invalid' : 'invite_required';
};

// Retry activation/edge-transient client statuses and every server failure.
// Auth, redirect, and validated identity/config failures remain permanent.
const RETRYABLE_BOOTSTRAP_HTTP_STATUSES = new Set([404, 408, 425, 429]);
const isRetryableBootstrapHttpStatus = (status: number): boolean =>
  RETRYABLE_BOOTSTRAP_HTTP_STATUSES.has(status) || (status >= 500 && status <= 599);

export class WorkerSessionBootstrapRequestError extends Error {
  readonly retryable: boolean;
  readonly status: number | null;
  readonly code: WorkerSessionBootstrapErrorCode;

  constructor(
    message: string,
    {
      retryable = false,
      status = null,
      code = 'response',
    }: { retryable?: boolean; status?: number | null; code?: WorkerSessionBootstrapErrorCode } = {},
  ) {
    super(message);
    this.name = 'WorkerSessionBootstrapRequestError';
    this.retryable = retryable;
    this.status = status;
    this.code = code;
  }
}

export type WorkerSessionBootstrapErrorCode =
  'cors' | 'identity_mismatch' | 'missing_config' | 'response' | 'unreachable';

export type WorkerSessionBootstrapErrorDescriptor = {
  kind: WorkerSessionBootstrapErrorCode | 'invalid_discovery';
  title: string;
  message: string;
  canRetry: boolean;
};

export const describeWorkerSessionBootstrapError = (error: unknown): WorkerSessionBootstrapErrorDescriptor => {
  if (error instanceof WorkerSessionBootstrapRequestError) {
    if (error.code === 'cors') {
      return {
        kind: 'cors',
        title: tr('Browser origin not allowed'),
        message: tr('The Session Worker is reachable, but its CORS policy rejected this browser origin.'),
        canRetry: true,
      };
    }
    if (error.code === 'missing_config') {
      return {
        kind: 'missing_config',
        title: tr('Canonical Worker config missing'),
        message: tr('The Worker responded, but it has no canonical config for this session slug yet.'),
        canRetry: true,
      };
    }
    if (error.code === 'identity_mismatch') {
      return {
        kind: 'identity_mismatch',
        title: tr('Worker identity mismatch'),
        message: tr(
          'The returned canonical config does not match the requested session slug or pinned Worker identity.',
        ),
        canRetry: false,
      };
    }
    if (error.code === 'unreachable') {
      return {
        kind: 'unreachable',
        title: tr('Session Worker unreachable'),
        message: tr('The browser could not reach the configured Session Worker.'),
        canRetry: true,
      };
    }
    return {
      kind: 'response',
      title: tr('Session Worker error'),
      message: error.message || tr('The Session Worker returned an invalid response.'),
      canRetry: error.retryable,
    };
  }
  const message = error instanceof Error ? error.message : '';
  if (
    /slug does not match|session ID does not match|worker origin|different canonical worker identity|identity change/i.test(
      message,
    )
  ) {
    return {
      kind: 'identity_mismatch',
      title: tr('Worker identity mismatch'),
      message: tr('The returned canonical config does not match the requested session slug or pinned Worker identity.'),
      canRetry: false,
    };
  }
  if (/discovery url|expected slug/i.test(message)) {
    return {
      kind: 'invalid_discovery',
      title: tr('Worker discovery record missing or invalid'),
      message: tr('Restore a valid HTTPS Session Worker origin for this session.'),
      canRetry: false,
    };
  }
  return {
    kind: 'response',
    title: tr('Session Worker error'),
    message: message || tr('Worker session bootstrap failed.'),
    canRetry: false,
  };
};

export const isRetryableWorkerSessionBootstrapError = (error: unknown): boolean =>
  error instanceof TypeError || (error instanceof WorkerSessionBootstrapRequestError && error.retryable);

const WORKER_URL_KEYS = Object.freeze([
  'corsWorkerUrl',
  'corsWorkerURL',
  'CorsWorkerURL',
  'workerUrl',
  'sessionCorsWorkerUrl',
  'sessionWorkerUrl',
  'sessionWorkerURL',
  'workerURL',
]);

const METADATA_HOSTS = new Set([
  'instance-data.ec2.internal',
  'metadata',
  'metadata.aws.internal',
  'metadata.azure.internal',
  'metadata.google',
  'metadata.google.internal',
  'metadata.internal',
]);

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const runtimeEnvironment = (): DiscoveryEnvironment =>
  typeof process !== 'undefined' && process.env?.NODE_ENV ? process.env.NODE_ENV : 'production';

const normalizeHostname = (value: string): string =>
  value.trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '').split('%')[0].replace(/\.+$/, '');

const parseIpv4Octets = (hostname: string): number[] | null => {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  return octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255) ? octets : null;
};

const isBlockedIpv4 = (octets: number[]): boolean => {
  const [a, b, c] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 168 && b === 63 && c === 129 && octets[3] === 16) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 31 && c === 196) ||
    (a === 192 && b === 52 && c === 193) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 175 && c === 48) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
};

const parseIpv6Hextets = (hostname: string): number[] | null => {
  const bare = normalizeHostname(hostname);
  if (!bare.includes(':')) return null;
  const halves = bare.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const parsed: number[] = [];
    for (const token of tokens) {
      const ipv4 = parseIpv4Octets(token);
      if (ipv4) {
        parsed.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
      parsed.push(Number.parseInt(token, 16));
    }
    return parsed;
  };

  const left = parseSide(halves[0]);
  const right = parseSide(halves[1] || '');
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const omittedCount = 8 - left.length - right.length;
  if (omittedCount < 1) return null;
  return [...left, ...Array<number>(omittedCount).fill(0), ...right];
};

const isAllZero = (values: number[]): boolean => values.every((value) => value === 0);

const isBlockedIpv6 = (hextets: number[]): boolean => {
  if (hextets.length !== 8) return true;
  if (isAllZero(hextets)) return true;
  if (hextets.slice(0, 7).every((value) => value === 0) && hextets[7] === 1) return true;

  const [first, second, third] = hextets;
  // Regression guard: transition ranges can encode an otherwise blocked IPv4
  // target, so discovery rejects the range instead of inspecting only the text.
  if (hextets.slice(0, 6).every((value) => value === 0)) return true;
  if (hextets.slice(0, 5).every((value) => value === 0) && hextets[5] === 0xffff) return true;
  if (first === 0x0064 && second === 0xff9b) return true;
  if (first === 0x0100 && second === 0 && third === 0 && hextets[3] === 0) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (first === 0x2001 && (second <= 0x01ff || second === 0x0db8)) return true;
  if (first === 0x2002) return true;
  if ((first & 0xfff0) === 0x3ff0) return true;
  return false;
};

const isLocalDevelopmentHost = (hostname: string): boolean => {
  if (hostname === 'localhost') return true;
  const ipv4 = parseIpv4Octets(hostname);
  if (ipv4?.[0] === 127) return true;
  const ipv6 = parseIpv6Hextets(hostname);
  return !!ipv6 && ipv6.slice(0, 7).every((value) => value === 0) && ipv6[7] === 1;
};

const isBlockedHostname = (hostname: string): boolean => {
  if (!hostname || METADATA_HOSTS.has(hostname)) return true;
  if (
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  ) {
    return true;
  }
  const ipv4 = parseIpv4Octets(hostname);
  if (ipv4) return isBlockedIpv4(ipv4);
  const ipv6 = parseIpv6Hextets(hostname);
  if (ipv6) return isBlockedIpv6(ipv6);
  // Single-label names can resolve through local search domains and are not a
  // stable, shareable worker origin.
  return !hostname.includes('.');
};

const assertOriginOnlySyntax = (raw: string): void => {
  const hasControlOrSpace = Array.from(raw).some((character) => character.charCodeAt(0) <= 0x20);
  if (!raw || raw !== raw.trim() || hasControlOrSpace || raw.includes('\\')) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL must be a valid origin.');
  }
  const schemeSeparator = raw.indexOf('://');
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  if (schemeSeparator <= 0) throw new Error('Worker discovery URL must be a valid origin.');
  const authorityAndSuffix = raw.slice(schemeSeparator + 3);
  if (authorityAndSuffix.includes('?') || authorityAndSuffix.includes('#')) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL cannot include a query or fragment.');
  }
  const slashIndex = authorityAndSuffix.indexOf('/');
  if (slashIndex >= 0 && authorityAndSuffix.slice(slashIndex) !== '/') {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL cannot include a path.');
  }
};

export const parseSessionWorkerDiscoveryOrigin = (
  value: unknown,
  { environment = runtimeEnvironment() }: WorkerOriginOptions = {},
): string => {
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  if (typeof value !== 'string') throw new Error('Worker discovery URL must be a valid origin.');
  assertOriginOnlySyntax(value);

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL must be a valid origin.');
  }
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  if (parsed.username || parsed.password) throw new Error('Worker discovery URL cannot include credentials.');

  const hostname = normalizeHostname(parsed.hostname);
  const isProduction = String(environment).trim().toLowerCase() === 'production';
  const isLocalDevelopment = !isProduction && isLocalDevelopmentHost(hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDevelopment)) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL must use HTTPS.');
  }
  if (!isLocalDevelopment && isBlockedHostname(hostname)) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL cannot target a local, private, or reserved host.');
  }

  const host = hostname.includes(':') ? `[${hostname}]` : hostname;
  const port = parsed.port ? `:${parsed.port}` : '';
  return `${parsed.protocol}//${host}${port}`;
};

export const parseSessionWorkerDiscoveryQuery = (search: unknown, options: WorkerOriginOptions = {}): string => {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const values = params.getAll('worker');
  if (values.length === 0) return '';
  if (values.length !== 1 || !values[0]) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker discovery URL must appear exactly once.');
  }
  return parseSessionWorkerDiscoveryOrigin(values[0], options);
};

const normalizeSecretKey = (key: string): string => key.replace(/[^a-z0-9]/gi, '').toLowerCase();

const isSecretLikeKey = (key: string, value: unknown): boolean => {
  const normalized = normalizeSecretKey(key);
  if (normalized === 'keyprovider') return false;
  if (normalized === 'credentialsource' && typeof value === 'string') return false;
  if (normalized.startsWith('exposes') && typeof value === 'boolean') return false;
  return (
    normalized === 'rpc' ||
    normalized === 'secrets' ||
    normalized.startsWith('faucet') ||
    normalized.includes('credential') ||
    normalized.includes('apikey') ||
    normalized.includes('apitoken') ||
    normalized.includes('privatekey') ||
    normalized.includes('rpcendpoint') ||
    normalized.includes('rpcurl') ||
    normalized.includes('accesstoken') ||
    normalized.endsWith('key') ||
    normalized.includes('jwk') ||
    normalized.endsWith('nonce') ||
    normalized.endsWith('password') ||
    normalized.startsWith('password') ||
    normalized.startsWith('secret') ||
    normalized.endsWith('secret') ||
    normalized.startsWith('token') ||
    normalized.endsWith('token')
  );
};

export const findSecretLikeSessionWorkerBootstrapPath = (value: unknown, path = 'config'): string => {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const nested = findSecretLikeSessionWorkerBootstrapPath(value[index], `${path}.${index}`);
      if (nested) return nested;
    }
    return '';
  }
  if (!isRecord(value)) return '';
  for (const [key, nestedValue] of Object.entries(value)) {
    if (isSecretLikeKey(key, nestedValue)) return `${path}.${key}`;
    const nested = findSecretLikeSessionWorkerBootstrapPath(nestedValue, `${path}.${key}`);
    if (nested) return nested;
  }
  return '';
};

const validateExactSlug = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value !== value.trim() || !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(value)) {
    throw new Error(`${label} must be a canonical session slug.`);
  }
  return value;
};

export const normalizeWorkerCanonicalSessionIdHex = (value: unknown): string => normalizeSessionIdHex(value);

export const resolveWorkerCanonicalSessionIdHex = (value: unknown): string => {
  if (!isRecord(value)) return '';
  const rawSessionId = Object.prototype.hasOwnProperty.call(value, 'sessionId') ? value.sessionId : undefined;
  const rawSessionIdHex = Object.prototype.hasOwnProperty.call(value, 'sessionIdHex') ? value.sessionIdHex : undefined;
  const hasSessionId = rawSessionId !== undefined && rawSessionId !== null && rawSessionId !== '';
  const hasSessionIdHex = rawSessionIdHex !== undefined && rawSessionIdHex !== null && rawSessionIdHex !== '';
  const sessionId = normalizeWorkerCanonicalSessionIdHex(rawSessionId);
  const sessionIdHex = normalizeWorkerCanonicalSessionIdHex(rawSessionIdHex);
  if (
    (!sessionId && !sessionIdHex) ||
    (hasSessionId && !sessionId) ||
    (hasSessionIdHex && !sessionIdHex) ||
    (sessionId && sessionIdHex && sessionId !== sessionIdHex)
  ) {
    return '';
  }
  return sessionId || sessionIdHex;
};

const comparableSessionId = (value: string): string => value.replace(/^0x/, '').replace(/-/g, '');

const validateConfigSessionId = (config: UnknownRecord): string => {
  const sessionId = normalizeWorkerCanonicalSessionIdHex(config.sessionId);
  const sessionIdHex = normalizeWorkerCanonicalSessionIdHex(config.sessionIdHex);
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  if (!sessionId && !sessionIdHex) throw new Error('Worker bootstrap config has an invalid sessionId.');
  if (sessionId && sessionIdHex && comparableSessionId(sessionId) !== comparableSessionId(sessionIdHex)) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker bootstrap config contains conflicting session IDs.');
  }
  return sessionId || sessionIdHex;
};

const validateConfigRevision = (value: unknown): string => {
  if (typeof value !== 'string' || value !== value.trim() || value.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(value)) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker bootstrap config has an invalid configRevision.');
  }
  return value;
};

const validateRepresentedWorkerOrigins = (
  config: UnknownRecord,
  expectedOrigin: string,
  environment: DiscoveryEnvironment,
): void => {
  for (const key of WORKER_URL_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(config, key) || config[key] === '') continue;
    const representedOrigin = parseSessionWorkerDiscoveryOrigin(config[key], { environment });
    if (representedOrigin !== expectedOrigin) {
      // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
      throw new Error('Worker bootstrap config does not match the discovery worker origin.');
    }
  }
};

export const validateWorkerCanonicalSessionBootstrap = (
  payload: unknown,
  { expectedSlug, workerOrigin, expectedSessionId, environment = runtimeEnvironment() }: ValidateBootstrapOptions,
): WorkerCanonicalSessionBootstrap => {
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  const canonicalExpectedSlug = validateExactSlug(expectedSlug, 'Expected slug');
  const canonicalWorkerOrigin = parseSessionWorkerDiscoveryOrigin(workerOrigin, { environment });
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.config)) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker bootstrap response has an invalid envelope.');
  }
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  const responseSlug = validateExactSlug(payload.sessionSlug, 'Worker bootstrap slug');
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  const configSlug = validateExactSlug(payload.config.slug, 'Worker bootstrap config slug');
  if (responseSlug !== canonicalExpectedSlug || configSlug !== canonicalExpectedSlug) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker bootstrap response slug does not match the requested session.');
  }

  const profileSupport = classifySessionModeProfileSupport(payload.config.sessionModeProfile);
  if (
    profileSupport.status !== 'reachable' ||
    (payload.config.sessionModeProfile as SessionModeProfile | undefined)?.authority?.mode !== 'worker_canonical'
  ) {
    const firstIssue = profileSupport.validation.issues[0];
    throw new Error(
      // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
      `Worker bootstrap config has an unsupported worker-canonical profile${
        firstIssue ? ` at ${firstIssue.path || 'profile'} (${firstIssue.code})` : ''
      }.`,
    );
  }

  const forbiddenPath = findSecretLikeSessionWorkerBootstrapPath(payload, 'response');
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  if (forbiddenPath) throw new Error(`Worker bootstrap config contains a secret-like field at ${forbiddenPath}.`);
  const sessionId = validateConfigSessionId(payload.config);
  if (expectedSessionId !== undefined && normalizeWorkerCanonicalSessionIdHex(expectedSessionId) !== sessionId) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker bootstrap session ID does not match the requested session.');
  }
  const configRevision = validateConfigRevision(payload.config.configRevision);
  validateRepresentedWorkerOrigins(payload.config, canonicalWorkerOrigin, environment);

  const privateSession = readPrivateSessionShell(payload.privateSession);
  return {
    config: privateSession ? { ...payload.config, privateSession } : payload.config,
    configRevision,
    sessionId,
    sessionSlug: canonicalExpectedSlug,
    workerOrigin: canonicalWorkerOrigin,
  };
};

export const buildSessionWorkerBootstrapUrl = (
  workerOrigin: string,
  sessionSlug: string,
  options: WorkerOriginOptions = {},
): string => {
  const canonicalWorkerOrigin = parseSessionWorkerDiscoveryOrigin(workerOrigin, options);
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  const canonicalSlug = validateExactSlug(sessionSlug, 'Expected slug');
  const url = new URL('/session-config', canonicalWorkerOrigin);
  url.searchParams.set('slug', canonicalSlug);
  return url.toString();
};

export const fetchWorkerCanonicalSessionBootstrap = async ({
  fetchImpl = globalThis.fetch,
  sessionSlug,
  expectedSessionId,
  signal,
  workerQueryValue,
  environment = runtimeEnvironment(),
  memberToken,
  onRejectedToken,
}: FetchBootstrapOptions): Promise<WorkerCanonicalSessionBootstrap> => {
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  if (typeof fetchImpl !== 'function') throw new Error('Worker bootstrap fetch is unavailable.');
  const workerOrigin = parseSessionWorkerDiscoveryOrigin(workerQueryValue, { environment });
  // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
  const canonicalSlug = validateExactSlug(sessionSlug, 'Expected slug');
  const request = { fetchImpl, workerOrigin, canonicalSlug, expectedSessionId, signal, environment };
  const bootstrap = await requestWorkerCanonicalSessionBootstrap(request);
  if (!bootstrap.config.privateSession) return bootstrap;
  notePrivateSession(workerOrigin, canonicalSlug);
  // A private session admits its members and admins by their sign-in; other sessions never see it here.
  const token = memberToken?.(workerOrigin, canonicalSlug) || '';
  return token
    ? requestWorkerCanonicalSessionBootstrap({
        ...request,
        expectedSessionId: bootstrap.sessionId,
        token,
        onRejectedToken,
      })
    : bootstrap;
};

const requestWorkerCanonicalSessionBootstrap = async ({
  fetchImpl,
  workerOrigin,
  canonicalSlug,
  expectedSessionId,
  signal,
  environment,
  token = '',
  onRejectedToken,
}: {
  fetchImpl: typeof fetch;
  workerOrigin: string;
  canonicalSlug: string;
  expectedSessionId?: string;
  signal?: AbortSignal;
  environment: DiscoveryEnvironment;
  token?: string;
  onRejectedToken?: (token: string) => void;
}): Promise<WorkerCanonicalSessionBootstrap> => {
  const bootstrapUrl = buildSessionWorkerBootstrapUrl(workerOrigin, canonicalSlug, { environment });
  let response: Response;
  try {
    response = await fetchImpl(bootstrapUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Session-Slug': canonicalSlug,
        ...groupReadHeaders(workerOrigin, canonicalSlug),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      mode: 'cors',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    let reachableWithoutCors = false;
    try {
      await fetchImpl(new URL('/health', workerOrigin).toString(), {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        mode: 'no-cors',
        referrerPolicy: 'no-referrer',
        signal,
      });
      reachableWithoutCors = true;
    } catch {
      reachableWithoutCors = false;
    }
    throw new WorkerSessionBootstrapRequestError(
      reachableWithoutCors
        ? // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
          'Worker is reachable, but browser origin access was rejected.'
        : // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
          'Worker could not be reached.',
      {
        retryable: true,
        code: reachableWithoutCors ? 'cors' : 'unreachable',
      },
    );
  }
  if (!response.ok || response.redirected) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new WorkerSessionBootstrapRequestError(`Worker bootstrap request failed with status ${response.status}.`, {
      retryable: !response.redirected && isRetryableBootstrapHttpStatus(response.status),
      status: response.status,
      code: response.status === 403 ? 'cors' : response.status === 404 ? 'missing_config' : 'response',
    });
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    throw new Error('Worker bootstrap response was not valid JSON.');
  }
  try {
    const bootstrap = validateWorkerCanonicalSessionBootstrap(payload, {
      expectedSlug: canonicalSlug,
      workerOrigin,
      expectedSessionId,
      environment,
    });
    if (token && bootstrap.config.privateSession && (payload as UnknownRecord).signedIn === false) {
      onRejectedToken?.(token);
    }
    return bootstrap;
  } catch (error) {
    // i18n-ignore: technical detail matched by describeWorkerSessionBootstrapError
    const message = error instanceof Error ? error.message : 'Worker bootstrap validation failed.';
    throw new WorkerSessionBootstrapRequestError(message, {
      code: /slug does not match|session ID does not match|worker origin/i.test(message)
        ? 'identity_mismatch'
        : 'response',
    });
  }
};
