import React, { useEffect, useState } from 'react';
import { tr } from '../../utilities/i18n/translate';
import { directorySlug, lookupDirectory, sessionDirectoryEnabled } from '../../utilities/session/sessionDirectory';
import { knownSessionConfig } from '../../utilities/session/knownSessionsFile';
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts';

const Lookup = ({ slug, children }: { slug: string; children: React.ReactNode }) => {
  const [status, setStatus] = useState<'pending' | 'ready' | 'error'>(() =>
    knownSessionConfig(slug) ||
    sessionRegistryReadsPort.getSessionConfig(slug) ||
    sessionRegistryReadsPort.formatSessionId(slug)
      ? 'ready'
      : 'pending',
  );
  useEffect(() => {
    if (status !== 'pending') return;
    const controller = new AbortController();
    const { signal } = controller;
    void lookupDirectory(slug, fetch, signal)
      .then(() => {
        if (!signal.aborted) setStatus('ready');
      })
      .catch(() => {
        if (!signal.aborted) setStatus('error');
      });
    return () => controller.abort();
  }, [slug, status]);
  if (status === 'pending') return <p role="status">{tr('Loading…')}</p>;
  if (status === 'error')
    return (
      <main>
        <p role="alert">{tr('Could not check the session. Try again.')}</p>
        <button type="button" onClick={() => setStatus('pending')}>
          {tr('Retry')}
        </button>
      </main>
    );
  return <>{children}</>;
};

export default function SessionDirectoryRoute({
  path,
  search,
  children,
}: {
  path: string;
  search?: string;
  children: React.ReactNode;
}) {
  const slug = sessionDirectoryEnabled() ? directorySlug(path, search || '') : '';
  if (!slug) return <>{children}</>;
  return (
    <Lookup key={slug} slug={slug}>
      {children}
    </Lookup>
  );
}
