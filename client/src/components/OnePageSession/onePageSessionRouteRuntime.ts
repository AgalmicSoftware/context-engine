import { canonicalizeSessionSlug } from '../../utilities/session/sessionSlug.js';
import { normalizeWorkerGroupId } from '../../domains/worker/workerGroupAutoJoin';
import { readPublicUrlBasePath } from '../../utilities/ui/publicUrl.js';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import { resolveEffectiveSlug } from '../SurveyTool/surveyToolUtils';
import { SESSION_VOICE_MODE_QUERY_VALUES } from '../SurveyTool/sessionVoiceModeQuery';

export const resolveOnePageSessionRouteUiState = (props: any = {}) => {
  const autoOpenResults = props.routeAutoOpenResults === true;
  return {
    showQuestions: autoOpenResults || props.routeQuestionsOpen === true,
    autoOpenResults,
  };
};

export const resolveOnePageSessionAggregatorCacheScope = (props: any = {}): string => {
  const sessionConfig =
    props.sessionConfig && typeof props.sessionConfig === 'object' && !Array.isArray(props.sessionConfig)
      ? props.sessionConfig
      : null;
  const capabilities = resolveSessionCapabilityProjection(sessionConfig);
  if (capabilities.source === 'invalid_profile') return '';
  if (capabilities.profileValid && capabilities.isWorkerCanonical) {
    return 'worker';
  }
  if (capabilities.showNetworkControls && capabilities.chainId) {
    return String(capabilities.chainId);
  }
  if (capabilities.source === 'missing' && (sessionConfig !== null || !!resolveEffectiveSlug(props))) {
    return '';
  }
  return String(props.network?.id ?? props.network?.chainId ?? props.networkChainId ?? '');
};

const buildOnePageSessionPublicRoute = (pathname: unknown = '') => {
  const normalizedPath = String(pathname || '').trim();
  const basePath = readPublicUrlBasePath();
  if (!normalizedPath) return basePath || '/';
  return `${basePath}${normalizedPath}` || normalizedPath;
};

export const removeOnePageSessionInterviewIntent = (path: string): string => {
  const url = new URL(path, window.location.origin);
  if (SESSION_VOICE_MODE_QUERY_VALUES.includes(url.searchParams.get('mode') || '')) {
    url.searchParams.delete('mode');
  }
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (fragment.has('prefill') || fragment.has('prefillz') || fragment.has('claim')) {
    fragment.delete('prefill');
    fragment.delete('prefillz');
    fragment.delete('claim');
    url.hash = fragment.toString();
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

export const buildOnePageSessionCanonicalBaseUrl = (props: any = {}) => {
  try {
    const slug = resolveEffectiveSlug(props);
    const nextUrl = new URL(window.location.href);
    nextUrl.pathname = buildOnePageSessionPublicRoute(`/session${slug ? `/${slug}` : ''}`);
    nextUrl.searchParams.delete('sessionSlug');
    nextUrl.searchParams.delete('s');
    if (slug) nextUrl.searchParams.set('session', slug);
    else nextUrl.searchParams.delete('session');
    return `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  } catch (_) {
    const slug = resolveEffectiveSlug(props);
    return `${buildOnePageSessionPublicRoute(`/session${slug ? `/${slug}` : ''}`)}${slug ? `?session=${encodeURIComponent(slug)}` : ''}`;
  }
};

export const buildOnePageSessionRawResultsRoute = (props: any = {}) => {
  const slug = resolveEffectiveSlug(props);
  return buildOnePageSessionPublicRoute(slug ? `/session/${slug}/questions/results` : '/questions/results');
};

/** A Report deep link only applies once the component owns the URL's session. */
export const readOnePageSessionReportIntent = (
  props: Record<string, unknown> = {},
  locationIn?: { pathname?: unknown; hash?: unknown },
): string => {
  const location = locationIn ?? (typeof window !== 'undefined' ? window.location : null);
  if (location?.hash !== '#report') return '';
  const config =
    props.sessionConfig && typeof props.sessionConfig === 'object'
      ? (props.sessionConfig as Record<string, unknown>)
      : {};
  const explicitSlug = [props.slug, config.slug, props.sessionSlug, props.activeSessionSlug].find(
    (value) => typeof value === 'string',
  );
  const slug = canonicalizeSessionSlug(
    String(explicitSlug ?? resolveEffectiveSlug(props))
      .trim()
      .toLowerCase(),
  );
  const expectedPath = buildOnePageSessionPublicRoute(`/session${slug ? `/${encodeURIComponent(slug)}` : ''}`);
  const pathname = String(location.pathname || '').replace(/\/+$/, '');
  return pathname === expectedPath ? `${pathname}#report` : '';
};

export const SESSION_OPEN_SECTIONS = ['context', 'agent', 'groups', 'report', 'atlas'] as const;
export type SessionOpenSection = (typeof SESSION_OPEN_SECTIONS)[number];
export type SessionOpenLink = { section: SessionOpenSection | ''; groupId: string; search: string };

/**
 * A link's `?open=<section>` (with `&group=<id>` for one group) opens that section once. Both leave the
 * address whatever their values: `search` is the query without them. A link with no `open` reads as null.
 * A link that also joins a group, opens a voice mode, the atlas or the Report does that instead.
 */
export const readOnePageSessionOpenLink = (location: { search?: unknown; hash?: unknown }): SessionOpenLink | null => {
  const params = new URLSearchParams(String(location.search || ''));
  const values = params.getAll('open');
  if (values.length === 0) return null;
  const groups = params.getAll('group');
  params.delete('open');
  params.delete('group');
  const value = values.length === 1 ? values[0].trim().toLowerCase() : '';
  const yields =
    params.has('joinGroup') ||
    params.has('atlas') ||
    SESSION_VOICE_MODE_QUERY_VALUES.includes(params.get('mode') || '') ||
    location.hash === '#report';
  const section = !yields ? SESSION_OPEN_SECTIONS.find((known) => known === value) || '' : '';
  const groupId = section === 'groups' && groups.length === 1 ? normalizeWorkerGroupId(groups[0]) : '';
  const rest = params.toString();
  return { section, groupId, search: rest ? `?${rest}` : '' };
};
