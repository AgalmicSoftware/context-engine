import { useEffect, useState } from 'react';
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts';
import { directorySessionConfig, KNOWN_SESSIONS } from '../../utilities/session/knownSessionsFile';
import { directoryMatches, sessionDirectoryEnabled } from '../../utilities/session/sessionDirectory';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import { readPublicUrlBasePath } from '../../utilities/ui/publicUrl';

type Target = { sessionSlug: string; sessionId: string; workerUrl: string };

// Check once for the panel, before a tap. Only the link can omit the Worker.
// Password verification, storage and admin actions still use the exact target.
export function useInviteWorkerHint(target: Target, sessionConfig: unknown): string {
  const { sessionSlug: slug, workerUrl } = target;
  const sessionId = normalizeWorkerCanonicalSessionIdHex(target.sessionId);
  const worker = workerUrl.replace(/\/+$/, '');
  const mode = (sessionConfig as { sessionDirectory?: unknown } | null)?.sessionDirectory;
  const bundled = Object.hasOwn(KNOWN_SESSIONS, slug) ? KNOWN_SESSIONS[slug] : null;
  const cached = directorySessionConfig(slug);
  const optedIn = mode === 'link' || mode === 'listed' || (mode === undefined && !!cached);
  // Match the participant route. A registry entry or an ID takes precedence over a name.
  const byName =
    (bundled || optedIn) &&
    mode !== 'off' &&
    slug &&
    sessionId &&
    worker &&
    !readPublicUrlBasePath() &&
    !sessionRegistryReadsPort.formatSessionId(slug) &&
    !sessionRegistryReadsPort.getSessionConfig(slug) &&
    (!cached || (cached.corsWorkerUrl === worker && cached.sessionId === sessionId));
  const key = byName && !bundled && sessionDirectoryEnabled() ? JSON.stringify([slug, sessionId, worker]) : '';
  const [verified, setVerified] = useState('');
  useEffect(() => {
    setVerified('');
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    void directoryMatches({ slug, sessionId, workerUrl: worker }, signal)
      .then((matches) => {
        if (matches && !signal.aborted) setVerified(key);
      })
      .catch(() => {}); // The full link also works when the directory is unavailable.
    return () => controller.abort();
  }, [key, sessionId, slug, worker]);

  if (byName && bundled && bundled.worker === worker && bundled.sessionId === sessionId) return '';
  return key && verified === key ? '' : workerUrl;
}
