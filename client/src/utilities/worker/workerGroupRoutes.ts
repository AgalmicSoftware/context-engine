import { canonicalizeSessionSlug } from '../session/canonicalSessionContext.js';
import { parseSessionWorkerDiscoveryOrigin } from '../session/sessionWorkerDiscovery.js';
import { buildPublicRoute, stripPublicUrlBasePath } from '../ui/publicUrl.js';

const WORKER_GROUP_HASH_PREFIX = '#group-';
const ADDRESS_SHAPED_WORKER_GROUP_ID_RE = /^0x[0-9a-f]{40}$/i;

const normalizeListRoot = (rootPath: unknown): string => {
  const normalized = String(rootPath || '/groups')
    .trim()
    .replace(/\/+$/, '');
  return normalized === '/sbts' ? '/sbts' : '/groups';
};

export const buildWorkerGroupsPath = ({
  groupId = '',
  admin = false,
  rootPath = '/groups',
  sessionSlug,
  workerUrl,
}: {
  groupId?: unknown;
  admin?: boolean;
  rootPath?: unknown;
  sessionSlug: unknown;
  workerUrl?: string;
}): string => {
  const slug = canonicalizeSessionSlug(sessionSlug);
  const normalizedGroupId = String(groupId || '').trim();
  const usesLegacyHashRoute = ADDRESS_SHAPED_WORKER_GROUP_ID_RE.test(normalizedGroupId);
  const path =
    normalizedGroupId && !usesLegacyHashRoute
      ? buildPublicRoute(`/group/${encodeURIComponent(normalizedGroupId)}${admin ? '/admin' : ''}`)
      : buildPublicRoute(normalizeListRoot(rootPath));
  const hash = usesLegacyHashRoute ? `${WORKER_GROUP_HASH_PREFIX}${encodeURIComponent(normalizedGroupId)}` : '';
  if (!slug) return `${path}${hash}`;

  const params = new URLSearchParams();
  params.set('sessionSlug', slug);
  if (workerUrl) params.set('worker', parseSessionWorkerDiscoveryOrigin(workerUrl));
  return `${path}?${params.toString()}${hash}`;
};

/**
 * The session's own page, from one of its group pages. The link always carries the session's Worker: an unlisted
 * session needs it to open at all, and a listed session's plain link can mean something else (an event's own
 * entry link joins a group). Nothing else from the group's link (an invite, a group id) goes along.
 */
export const buildWorkerSessionPath = ({
  sessionSlug,
  workerUrl,
}: {
  sessionSlug: unknown;
  workerUrl?: string;
}): string => {
  const slug = canonicalizeSessionSlug(sessionSlug);
  if (!slug) return '';
  const path = buildPublicRoute(`/session/${encodeURIComponent(slug)}`);
  let worker = '';
  try {
    worker = workerUrl ? parseSessionWorkerDiscoveryOrigin(workerUrl) : '';
  } catch {
    worker = '';
  }
  return worker ? `${path}?${new URLSearchParams({ worker }).toString()}` : path;
};

// Older shared links called the slug "sessionName". An explicit slug wins
// when both are present, so stale display names cannot change a group's owner.
export const readWorkerGroupSessionSlugFromSearch = (search: unknown): string => {
  const params = new URLSearchParams(String(search || ''));
  return canonicalizeSessionSlug(params.get('sessionSlug') ?? params.get('sessionName') ?? '');
};

export const readWorkerGroupIdFromHash = (hash: unknown): string => {
  const normalizedHash = String(hash || '').trim();
  if (!normalizedHash.startsWith(WORKER_GROUP_HASH_PREFIX)) return '';
  try {
    return decodeURIComponent(normalizedHash.slice(WORKER_GROUP_HASH_PREFIX.length)).trim();
  } catch {
    return '';
  }
};

export const readWorkerGroupIdFromPath = (path: unknown): string => {
  const parts = stripPublicUrlBasePath(String(path || ''))
    .split('?')[0]
    .split('#')[0]
    .split('/')
    .filter(Boolean);
  if (
    String(parts[0] || '').toLowerCase() !== 'group' ||
    !parts[1] ||
    !(parts.length === 2 || (parts.length === 3 && parts[2] === 'admin'))
  )
    return '';
  try {
    return decodeURIComponent(parts[1]).trim();
  } catch {
    return '';
  }
};
