import { AGENT_SIGN_IN_PATHS } from '../../shared/agentSignIn.mjs';
import { CATALOG_PAGE_PATH } from './interviewCatalogPages.js';

const AGENT_SIGN_IN_ROUTES = Object.values(AGENT_SIGN_IN_PATHS);

export const resolveTopLevelRouteSelection = ({
  path,
  method,
  request,
  deps,
} = {}) => {
  const authorizationHeader = request?.headers?.get?.('authorization') || '';
  const hasAuthorizationHeader = !!authorizationHeader;
  const hasTrimmedAuthorization = !!deps?.toStr?.(authorizationHeader).trim();

  if (method === 'OPTIONS') {
    return { kind: 'options' };
  }

  if (path === '/capabilities' && method === 'GET') return { kind: 'capabilities' };

  if (path === '/auth/nonce' && method === 'POST') {
    return { kind: 'auth-nonce' };
  }

  if (path === '/auth/login' && method === 'POST') {
    return { kind: 'auth-login' };
  }

  if (path === '/auth/logout' && method === 'POST') return { kind: 'auth-logout' };

  // Signing a person in to the account their agent set up; each route says who may ask.
  if (method === 'POST' && AGENT_SIGN_IN_ROUTES.includes(path)) return { kind: 'agent-sign-in-link', path };

  if (path === '/arweave/upload' && method === 'POST') {
    return {
      kind: 'arweave-upload',
      hasAuthorizationHeader,
    };
  }

  if (path === '/resource-presence' && method === 'GET') {
    return { kind: 'resource-presence' };
  }

  if (path === '/interview/starter' && method === 'POST') return { kind: 'interview-starter' };

  // Signed in, feedback is an ordinary signed-in route; signed out, it names its session with ?slug=.
  if (path === '/feedback' && method === 'POST' && !hasTrimmedAuthorization) return { kind: 'feedback' };

  // Signed in, the Session Agent is an ordinary signed-in route; signed out, its status and one question are open
  // where the session's setting allows, and name their session with ?slug=.
  if ((path === '/session-agent/status' || path === '/session-agent/ask') && method === 'POST' && !hasTrimmedAuthorization) {
    return { kind: 'session-agent-signed-out', path };
  }

  if (path === '/session-config' && method === 'GET') {
    return { kind: 'session-config' };
  }

  if (path === '/llms.txt' && method === 'GET') return { kind: 'agent-instructions' };

  // The catalog's Markdown pages are paths under it: /agent/interview-catalog/index, /link and /1, /2 ….
  if ((path === '/agent/interview-catalog' || path === '/agent/interview-brief' || CATALOG_PAGE_PATH.test(path)) && method === 'GET') {
    return { kind: 'interview-brief' };
  }

  if (path === '/agent/interview-catalog-ticket' && method === 'POST') return { kind: 'interview-catalog-ticket' };

  if (path === '/sponsored/redeem-deploy' && method === 'POST') {
    return {
      kind: 'sponsored-bootstrap-redeem',
      action: 'deploy',
    };
  }

  if (path === '/sponsored/redeem-faucet' && method === 'POST') {
    return {
      kind: 'sponsored-bootstrap-redeem',
      action: 'faucet',
    };
  }

  if (path === '/admin/abuse-summary' && method === 'GET') {
    return { kind: 'admin-abuse-summary' };
  }

  if (path === '/admin/results-analysis/status' && method === 'GET') {
    return { kind: 'admin-results-analysis-status' };
  }
  if (path === '/admin/diagnostics' && method === 'GET') return { kind: 'admin-session-diagnostics' };
  if (path === '/admin/feedback' && method === 'GET') return { kind: 'admin-feedback-list' };
  if (path === '/admin/session-agent/chats' && method === 'GET') return { kind: 'admin-session-agent-chats' };
  if (path === '/admin/group-agent/chats' && method === 'GET') return { kind: 'admin-group-agent-chats' };

  if (path === '/results-analysis/artifact' && method === 'GET') {
    return { kind: 'results-analysis-artifact' };
  }

  // Names are read signed in or out; signed out, the map is empty.
  if ((path === '/names' || path === '/names/me') && method === 'GET') return { kind: 'names', path };

  if ((path === '/debate-atlas' || path === '/risk-matrix') && method === 'GET') {
    return { kind: path.slice(1) };
  }

  if (path.startsWith('/admin/') && method === 'POST') {
    return {
      kind: 'admin',
      action: path.replace('/admin/', '').trim(),
    };
  }

  // A voice call has only this route, signed in or not.
  if (
    method === 'POST' &&
    (path === '/realtime/call' || (!hasTrimmedAuthorization && (path === '/ai' || path === '/transcribe')))
  ) {
    return {
      kind: 'anonymous',
      anonymousRoute: path === '/transcribe' ? 'transcribe' : path === '/realtime/call' ? 'realtime' : 'ai',
    };
  }

  if (
    !hasTrimmedAuthorization &&
    (
      (path === '/storage/read' && (method === 'GET' || method === 'POST')) ||
      (path === '/storage/list' && (method === 'GET' || method === 'POST')) ||
      (path === '/storage/read-batch' && method === 'POST')
    )
  ) {
    return {
      kind: 'anonymous',
      anonymousRoute: 'storage',
    };
  }

  if (!hasTrimmedAuthorization && path === '/groups/list' && method === 'GET') {
    return {
      kind: 'anonymous',
      anonymousRoute: 'groups',
    };
  }

  return { kind: 'authenticated' };
};
