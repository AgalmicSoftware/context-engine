/**
 * @module routeConfig
 * @description Route matching constants and path matchers for MainSite.
 *              Lazy component references live in routeLazyComponents.js.
 *
 * Key exports: KNOWN_ROUTE_PREFIXES, isStaticNonCacheRoute, VALID_SURVEY_ID_RE, SURVEY_RESULTS_RE, QUESTION_RESULTS_RE
 */

/** Set of first-segment prefixes that getMainView recognizes (prevents cache wait for unknown paths) */
export const KNOWN_ROUTE_PREFIXES = new Set([
  'atlas',
  'tag',
  'bookmarks',
  'compare',
  'surveys',
  'survey',
  'questions',
  'question',
  'sbts',
  'sbt',
  'groups',
  'group',
  'su',
  'u',
  'new',
  'benchmarks',
  'about',
  'posts',
  'contracts', // Permanent legacy alias for /docs.
  'admin',
  'sponsor',
  'agent',
  'session',
  'docs',
]);

export const sessionAdminSlug = (path: string): string =>
  /^\/session\/([^/?#]+)\/admin\/?(?:[?#]|$)/.exec(path)?.[1] || '';

// Group and registered session shortcuts are resolved by the Session Worker.
// A bare /admin still supports the on-chain registry.
export const isWorkerAdminRoute = (path: string, search: string): boolean =>
  !!sessionAdminSlug(path) ||
  /^\/group\/[^/?#]+\/admin\/?(?:[?#]|$)/.test(path) ||
  (/^\/admin\/?$/.test(path) && new URLSearchParams(search).has('worker'));

/** Routes that render without waiting for cache hydration */
export function isStaticNonCacheRoute(path: string) {
  return (
    path.startsWith('/tag/') ||
    path === '/about' ||
    path === '/posts' ||
    path === '/posts/' ||
    path.startsWith('/posts/') ||
    path === '/benchmark' ||
    path === '/benchmark/' ||
    path === '/benchmarks' ||
    path === '/benchmarks/' ||
    path === '/contracts' ||
    path === '/contracts/' ||
    path.startsWith('/contracts/') ||
    isWorkerAdminRoute(path, '') ||
    path === '/admin' ||
    path === '/admin/' ||
    path === '/sponsor' ||
    path === '/sponsor/' ||
    path === '/agent' ||
    path === '/agent/' ||
    path.startsWith('/docs')
  );
}

/** Valid survey ID: 0x + 64 hex chars */
export const VALID_SURVEY_ID_RE = /^0x[0-9a-fA-F]{64}$/;

/** /survey/:id/results with optional filter segment */
export const SURVEY_RESULTS_RE = /^\/survey\/(0x[0-9a-fA-F]{64})\/results(?:\/([^/?]+))?\/?$/;

/** /questions/results with optional filter segment */
export const QUESTION_RESULTS_RE = /^\/questions\/results(?:\/([^/?]+))?\/?$/;
