import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext';
import {
  fetchWorkerCanonicalSessionBootstrap,
  parseSessionWorkerDiscoveryOrigin,
} from '../../utilities/session/sessionWorkerDiscovery';
import { buildPublicRoute } from '../../utilities/ui/publicUrl';
import { readWorkerGroupAutoJoinId } from './workerGroupAutoJoin';
import type { resolveWorkerGroupAutoJoinContext } from './workerGroupAutoJoinContext';
import { tr } from '../../utilities/i18n/translate';

export const AUTO_JOIN_STORAGE_KEY = 'ce:worker-group-auto-join:v1';
export const AUTO_JOIN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export type WorkerGroupAutoJoinIntent = {
  version: 1;
  sessionSlug: string;
  groupId: string;
  workerOrigin: string;
  sessionId?: string;
  createdAt: number;
  /** The group password or one-use claim code the link carried in its fragment; it stays in this tab. */
  token?: string;
};

// A link's secret rides in `#groupInvite=`, which browsers never send to a server.
const INVITE_FRAGMENT = 'groupInvite=';
const MAX_TOKEN_LENGTH = 2000;
const fragmentSegments = (hash: string) => hash.replace(/^#/, '').split('&');

/** The fragment's group invite token, '' without one. */
export const readGroupInviteFragment = (hash: string): string => {
  const segment = fragmentSegments(hash).find((part) => part.startsWith(INVITE_FRAGMENT));
  if (!segment) return '';
  try {
    const token = decodeURIComponent(segment.slice(INVITE_FRAGMENT.length)).trim();
    return token.length <= MAX_TOKEN_LENGTH ? token : '';
  } catch {
    return '';
  }
};

// The invite last taken out of the address, for its link's group, until an invitation holds it. The address
// loses it before the session's Worker is known, so the invitation that forms for that group takes it from here.
// The tab's storage keeps a copy, so a reload before the Worker is known does not lose it.
const HELD_INVITE_STORAGE_KEY = 'ce:worker-group-held-invite:v1';
type HeldInvite = { sessionSlug: string; groupId: string; token: string; createdAt: number };
let heldInvite: HeldInvite | null = null;

const readHeldInvite = (): HeldInvite | null => {
  if (heldInvite) return heldInvite;
  try {
    const value = JSON.parse(sessionStorage.getItem(HELD_INVITE_STORAGE_KEY) || 'null');
    if (
      typeof value?.sessionSlug === 'string' &&
      typeof value.groupId === 'string' &&
      typeof value.token === 'string' &&
      value.token &&
      value.token.length <= MAX_TOKEN_LENGTH &&
      Number.isFinite(value.createdAt) &&
      value.createdAt <= Date.now() &&
      Date.now() - value.createdAt < AUTO_JOIN_MAX_AGE_MS
    )
      return (heldInvite = {
        sessionSlug: value.sessionSlug,
        groupId: value.groupId,
        token: value.token,
        createdAt: value.createdAt,
      });
    sessionStorage.removeItem(HELD_INVITE_STORAGE_KEY);
  } catch {
    /* Storage can be disabled. */
  }
  return null;
};

const releaseHeldInvite = () => {
  heldInvite = null;
  try {
    sessionStorage.removeItem(HELD_INVITE_STORAGE_KEY);
  } catch {
    /* Storage can be disabled. */
  }
};

/** Keeps an invite handed over in the page (a recording's claim) for the link's group, never in the address. */
export const holdGroupInviteForLink = (path: string, token: string) => {
  const target = readLinkTarget(path);
  if (!target || !token) return;
  heldInvite = { sessionSlug: target.sessionSlug, groupId: target.groupId, token, createdAt: Date.now() };
  try {
    sessionStorage.setItem(HELD_INVITE_STORAGE_KEY, JSON.stringify(heldInvite));
  } catch {
    /* The page still holds it until a reload. */
  }
};

/**
 * Takes the invite out of the address at once, leaving the rest of the fragment as it was. The app calls it
 * before the router starts, so the router's own copy of the address never has it.
 */
export const removeGroupInviteFromAddress = () => {
  const { pathname, search, hash } = window.location;
  if (!fragmentSegments(hash).some((part) => part.startsWith(INVITE_FRAGMENT))) return;
  const token = readGroupInviteFragment(hash);
  const target = readLinkTarget(`${pathname}${search}`);
  arrivalInvite = target && token ? { sessionSlug: target.sessionSlug, groupId: target.groupId, token } : null;
  holdGroupInviteForLink(`${pathname}${search}`, token);
  const rest = fragmentSegments(hash).filter((part) => part && !part.startsWith(INVITE_FRAGMENT));
  window.history.replaceState(
    window.history.state,
    '',
    `${pathname}${search}${rest.length ? `#${rest.join('&')}` : ''}`,
  );
};
type Context = Pick<
  NonNullable<ReturnType<typeof resolveWorkerGroupAutoJoinContext>>,
  'sessionSlug' | 'sessionId' | 'workerUrl'
> | null;

export const autoJoinIntentKey = (intent: WorkerGroupAutoJoinIntent) =>
  `${intent.workerOrigin}:${intent.sessionSlug}:${intent.groupId}:${intent.createdAt}`;

export const readPendingAutoJoin = (): WorkerGroupAutoJoinIntent | null => {
  try {
    const value = JSON.parse(sessionStorage.getItem(AUTO_JOIN_STORAGE_KEY) || 'null');
    if (
      !value ||
      value.version !== 1 ||
      typeof value.sessionSlug !== 'string' ||
      !value.sessionSlug ||
      canonicalizeSessionSlug(value.sessionSlug) !== value.sessionSlug ||
      typeof value.groupId !== 'string' ||
      !value.groupId ||
      readWorkerGroupAutoJoinId(`?joinGroup=${encodeURIComponent(value.groupId)}`) !== value.groupId ||
      parseSessionWorkerDiscoveryOrigin(value.workerOrigin) !== value.workerOrigin ||
      (value.sessionId !== undefined && !/^0x[0-9a-f]{32}$/i.test(value.sessionId)) ||
      (value.token !== undefined && (typeof value.token !== 'string' || value.token.length > MAX_TOKEN_LENGTH)) ||
      !Number.isFinite(value.createdAt) ||
      value.createdAt > Date.now() ||
      Date.now() - value.createdAt >= AUTO_JOIN_MAX_AGE_MS
    ) {
      sessionStorage.removeItem(AUTO_JOIN_STORAGE_KEY);
      return null;
    }
    // Persist only the destination and the link's own invite, never credentials or a cached config.
    return {
      version: 1,
      sessionSlug: value.sessionSlug,
      groupId: value.groupId,
      workerOrigin: value.workerOrigin,
      sessionId: value.sessionId,
      createdAt: value.createdAt,
      ...(value.token ? { token: value.token } : {}),
    };
  } catch {
    return null;
  }
};

const heldInviteFor = ({ sessionSlug, groupId }: { sessionSlug: string; groupId: string }) => {
  const held = readHeldInvite();
  return held?.sessionSlug === sessionSlug && held.groupId === groupId ? held : null;
};

export const savePendingAutoJoin = (intent: WorkerGroupAutoJoinIntent) => {
  // The tab lets go of its held invite once an invitation takes it, or drops that very invite as refused, so a
  // reload never sends a refused invite again. A save that never had the invite leaves it held.
  const held = heldInviteFor(intent);
  if (held && (intent.token === held.token || (!intent.token && readPendingAutoJoin()?.token === held.token)))
    releaseHeldInvite();
  try {
    sessionStorage.setItem(AUTO_JOIN_STORAGE_KEY, JSON.stringify(intent));
  } catch {
    /* In-memory joining still works. */
  }
};

export const clearPendingAutoJoin = (intent: WorkerGroupAutoJoinIntent) => {
  // The group's invitation is over (joined or cancelled), and its invite with it.
  if (heldInviteFor(intent)) releaseHeldInvite();
  const stored = readPendingAutoJoin();
  if (stored && autoJoinIntentKey(stored) === autoJoinIntentKey(intent)) {
    try {
      sessionStorage.removeItem(AUTO_JOIN_STORAGE_KEY);
    } catch {
      /* Storage can be disabled. */
    }
  }
};

// Share the route check between the startup fragment capture and the private session's paste field.
const readSessionInviteSlug = (pathname: string): string | null => {
  const prefix = buildPublicRoute('/session/');
  if (!pathname.startsWith(prefix)) return null;
  const route = /^([^/]+)(?:\/(?:questions(?:\/results)?|about|settings|docs(?:\/.*)?))?\/?$/i.exec(
    pathname.slice(prefix.length),
  );
  if (!route) return null;
  try {
    const slug = decodeURIComponent(route[1]);
    return slug && slug !== 'new' && !slug.includes('/') && canonicalizeSessionSlug(slug) === slug ? slug : null;
  } catch {
    return null;
  }
};

// The session and group a session link names, or null.
const readLinkTarget = (path: string) => {
  try {
    const url = new URL(path, 'https://session.invalid');
    const sessionSlug = readSessionInviteSlug(url.pathname);
    const groupId = readWorkerGroupAutoJoinId(url.search);
    if (!sessionSlug || !groupId) return null;
    return { url, sessionSlug, groupId };
  } catch {
    return null;
  }
};

// The invite the address itself carried when this page took it out, in memory only. It is not the tab's held
// invite: that may also be a code the person typed, a pasted invite or a recording's claim, none of which was in
// their link.
let arrivalInvite: { sessionSlug: string; groupId: string; token: string } | null = null;

/**
 * The invite the address carried for the group a session link names, for putting that link back together. ''
 * for another session or group, after a reload, or where the link carried none.
 */
export const readInviteForLink = (path: string): string => {
  const target = readLinkTarget(path);
  return target && arrivalInvite?.sessionSlug === target.sessionSlug && arrivalInvite.groupId === target.groupId
    ? arrivalInvite.token
    : '';
};

export const readAutoJoinLink = (path: string, context: Context): WorkerGroupAutoJoinIntent | null => {
  const target = readLinkTarget(path);
  if (!target) return null;
  const { url, sessionSlug, groupId } = target;
  try {
    const workers = url.searchParams.getAll('worker');
    if (workers.length > 1) return null;
    const matchingContext = context?.sessionSlug === sessionSlug ? context : null;
    const workerOrigin = parseSessionWorkerDiscoveryOrigin(workers.length ? workers[0] : matchingContext?.workerUrl);
    const sessionId =
      matchingContext && parseSessionWorkerDiscoveryOrigin(matchingContext.workerUrl) === workerOrigin
        ? matchingContext.sessionId
        : undefined;
    const stored = readHeldInvite();
    const held = stored?.sessionSlug === sessionSlug && stored.groupId === groupId ? stored.token : '';
    const token = readGroupInviteFragment(url.hash) || held;
    return {
      version: 1,
      sessionSlug,
      groupId,
      workerOrigin,
      sessionId,
      createdAt: Date.now(),
      ...(token ? { token } : {}),
    };
  } catch {
    return null;
  }
};

export const isAutoJoinRoutePending = (path: string, context: Context, intent: WorkerGroupAutoJoinIntent) => {
  const target = readLinkTarget(path);
  if (!target || target.sessionSlug !== intent.sessionSlug || target.groupId !== intent.groupId) return false;
  // A short link has no Worker until the directory resolves it. A password
  // remembered by the tab must not start a competing lookup at the old Worker.
  if (!target.url.searchParams.has('worker')) return context?.sessionSlug !== target.sessionSlug;
  const link = readAutoJoinLink(path, context);
  return link?.workerOrigin === intent.workerOrigin && !link.sessionId;
};

export const loadAutoJoinSessionConfig = async (intent: WorkerGroupAutoJoinIntent, signal: AbortSignal) => {
  const bootstrap = await fetchWorkerCanonicalSessionBootstrap({
    sessionSlug: intent.sessionSlug,
    workerQueryValue: intent.workerOrigin,
    signal,
  });
  if (intent.sessionId && bootstrap.sessionId.toLowerCase() !== intent.sessionId.toLowerCase())
    throw new Error(tr('The session identity has changed. Ask the host for a new invitation.'));
  return bootstrap.config;
};
