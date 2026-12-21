import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext';
import { parseSessionWorkerDiscoveryOrigin } from '../../utilities/session/sessionWorkerDiscovery';
import { buildPublicRoute } from '../../utilities/ui/publicUrl';
import { dispatchWorkerGroupsChanged } from '../../utilities/worker/workerGroupChangeEvents';
import type { WorkerGroup } from './workerGroupPorts';
import { tr } from '../../utilities/i18n/translate';

export const normalizeWorkerGroupId = (value: string): string => {
  const normalized = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{0,79}$/.test(normalized) ? normalized : '';
};

export const readWorkerGroupAutoJoinId = (search: string): string => {
  const values = new URLSearchParams(search).getAll('joinGroup');
  return values.length === 1 ? normalizeWorkerGroupId(values[0]) : '';
};

const copyableAutoJoinParams = new Set(['src', 'mode']);

const readValidatedWorkerHint = (searchParams: URLSearchParams): string => {
  const values = searchParams.getAll('worker');
  if (values.length !== 1) return '';
  try {
    return parseSessionWorkerDiscoveryOrigin(values[0]);
  } catch {
    return '';
  }
};

const buildAutoJoinBaseUrl = (slug: string, basePath?: string): { url: URL; workerHint: string } => {
  const fallbackPath = buildPublicRoute(`/session/${encodeURIComponent(slug)}`);
  if (!basePath) return { url: new URL(fallbackPath, 'https://session.invalid'), workerHint: '' };
  try {
    const candidate = new URL(basePath, 'https://session.invalid');
    if (candidate.pathname.replace(/\/$/, '') !== fallbackPath) {
      return { url: new URL(fallbackPath, 'https://session.invalid'), workerHint: '' };
    }
    const url = new URL(fallbackPath, 'https://session.invalid');
    candidate.searchParams.forEach((value, key) => {
      if (copyableAutoJoinParams.has(key)) url.searchParams.append(key, value);
    });
    return { url, workerHint: readValidatedWorkerHint(candidate.searchParams) };
  } catch {
    return { url: new URL(fallbackPath, 'https://session.invalid'), workerHint: '' };
  }
};

export const buildWorkerGroupAutoJoinPath = (
  sessionSlug: string,
  groupId: string,
  workerUrl?: string,
  basePath?: string,
): string => {
  const slug = canonicalizeSessionSlug(sessionSlug);
  const id = normalizeWorkerGroupId(groupId);
  if (!slug || !id) throw new Error(tr('A session and group are required.'));
  const { url, workerHint } = buildAutoJoinBaseUrl(slug, basePath);
  url.searchParams.set('joinGroup', id);
  // Fresh browsers need the same public discovery hint as session publish links.
  const resolvedWorkerHint = workerUrl ? parseSessionWorkerDiscoveryOrigin(workerUrl) : workerHint;
  if (resolvedWorkerHint) url.searchParams.set('worker', resolvedWorkerHint);
  return `${url.pathname}${url.search}${url.hash}`;
};

export const removeWorkerGroupAutoJoinQuery = (path: string): string => {
  if (!path) return '';
  const url = new URL(path, 'https://session.invalid');
  url.searchParams.delete('joinGroup');
  return `${url.pathname}${url.search}${url.hash}`;
};

export const canAutoJoinWorkerGroup = (group: WorkerGroup): boolean =>
  group.joinMode === 'open' &&
  group.memberVisibility === 'session' &&
  (!group.joinEndsAt || Date.parse(group.joinEndsAt) > Date.now());

// The group this page's link joined, which leaves the address once joined. The page's history entry keeps it, so a
// recorder who reloads still hands out codes that join the table's group, while opening a plain link starts afresh.
// Memory keeps it across the app's own navigation, as before.
const LINKED_GROUP_STATE = 'ceLinkedWorkerGroup';
type LinkedGroup = { sessionSlug: string; groupId: string };
let joinedThroughLink: LinkedGroup | null = null;
// The invite the link carried, kept only in this page's memory: a recording's claims hand a group password on.
let joinedWithToken = '';

const linkedGroupFor = (held: unknown, sessionSlug: string): string => {
  const value = held as Partial<LinkedGroup> | null | undefined;
  return value?.sessionSlug === sessionSlug && typeof value.groupId === 'string'
    ? normalizeWorkerGroupId(value.groupId)
    : '';
};

/** The group this page's link is for, still in the address or already joined. '' without one. */
export const readLinkedWorkerGroupId = (sessionSlug: string): string =>
  readWorkerGroupAutoJoinId(window.location.search) ||
  linkedGroupFor(joinedThroughLink, sessionSlug) ||
  linkedGroupFor(window.history.state?.[LINKED_GROUP_STATE], sessionSlug);

/** The invite this page joined its linked group with; '' for another group or none. */
export const readLinkedWorkerGroupToken = (sessionSlug: string, groupId: string): string =>
  joinedThroughLink?.sessionSlug === sessionSlug && joinedThroughLink.groupId === groupId ? joinedWithToken : '';

export const finishWorkerGroupAutoJoin = (sessionSlug: string, groupId: string, sessionId?: string, token = '') => {
  joinedThroughLink = { sessionSlug, groupId };
  joinedWithToken = token;
  // Only consume the intent we handled; preserve other query parameters and
  // a newer link if navigation happened while a request was in flight.
  const url = new URL(window.location.href);
  const path = url.pathname.replace(/\/$/, '');
  const session = buildPublicRoute(`/session/${encodeURIComponent(sessionSlug)}`);
  // Google can return an invited participant directly to All questions.
  if ((path === session || path === `${session}/questions`) && readWorkerGroupAutoJoinId(url.search) === groupId) {
    url.searchParams.delete('joinGroup');
    window.history.replaceState(
      { ...window.history.state, [LINKED_GROUP_STATE]: joinedThroughLink },
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
    window.dispatchEvent(new PopStateEvent('popstate'));
  }
  if (sessionId) dispatchWorkerGroupsChanged({ sessionSlug, sessionId });
};
