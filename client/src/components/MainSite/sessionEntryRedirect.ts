import { KNOWN_SESSIONS } from '../../utilities/session/knownSessionsFile';
import { buildPublicUrl } from './urlUtils';

// Set on a history entry whose page took its link's request out of the address, so the address it
// leaves bare is not read as the bare event link.
export const SESSION_LINK_HANDLED_STATE = 'ceSessionLinkHandled';

export const getSessionEntryRedirect = (
  pathname: string,
  search = '',
  hash = '',
  historyState: unknown = null,
): string | null => {
  // Only the bare event link implies interview/join intent. Preserve explicit
  // links and the Worker parameter left behind after those intents are consumed.
  if (!/^\/session\/eddy26\/?$/.test(pathname) || search || hash || !KNOWN_SESSIONS.eddy26) return null;
  if ((historyState as Record<string, unknown> | null)?.[SESSION_LINK_HANDLED_STATE] === true) return null;

  const params = new URLSearchParams({
    worker: KNOWN_SESSIONS.eddy26.worker,
    joinGroup: 'eddy-2026',
    mode: 'interview',
  });
  return buildPublicUrl('/session/eddy26', params.toString());
};

// A session's atlas lives on its page: /atlas[/<node>]?session=<slug> opens its
// Results there, on that node when one is named.
export const getSessionAtlasRedirect = (pathname: string, search = ''): string | null => {
  const params = new URLSearchParams(search);
  const slug = (params.get('session') || '').trim();
  const match = pathname.match(/^\/atlas(?:\/([^/]+))?\/?$/);
  if (!slug || !match) return null;
  let nodeId = match[1] || '';
  try {
    nodeId = decodeURIComponent(nodeId);
  } catch {
    // Kept as written; the session page opens no node it does not find.
  }
  const next = new URLSearchParams();
  const worker = (params.get('worker') || '').trim();
  if (worker) next.set('worker', worker);
  next.set('atlas', nodeId || '1');
  return buildPublicUrl(`/session/${encodeURIComponent(slug)}`, next.toString());
};
