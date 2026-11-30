import { useEffect, useState } from 'react';
import { fetchWorkerCanonicalSessionBootstrap } from '../../utilities/session/sessionWorkerDiscovery';
import WorkerSessionGroupsPanel, { type WorkerSessionGroupsPanelProps } from './WorkerSessionGroupsPanel';
import WorkerGroupsLoading from './WorkerGroupsLoading';
import { tr } from '../../utilities/i18n/translate';

export type LinkedWorkerGroupReference = {
  sessionSlug: string;
  sessionId: string;
  workerUrl: string;
  groupId: string;
};

type Props = Pick<
  WorkerSessionGroupsPanelProps,
  'account' | 'provider' | 'networkChainId' | 'toggleLoginModal' | 'refreshNonce'
> & {
  reference: LinkedWorkerGroupReference;
};

export default function LinkedWorkerGroup({ reference, ...props }: Props) {
  const { sessionSlug, sessionId, workerUrl, groupId } = reference;
  const target = `${sessionSlug}:${sessionId}:${workerUrl}:${groupId}`;
  const [state, setState] = useState<{ target: string; config?: Record<string, unknown>; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    // Bootstrap the owning Worker and pin its identity before passing any auth
    // context. Memberships are read/joined there, never copied into this session.
    void fetchWorkerCanonicalSessionBootstrap({ sessionSlug, workerQueryValue: workerUrl, signal: abort.signal })
      .then((result) => {
        if (result.sessionId.toLowerCase() !== sessionId.toLowerCase())
          // i18n-ignore: caught just below and never shown
          throw new Error('Linked group session identity mismatch.');
        if (!abort.signal.aborted) setState({ target, config: result.config });
      })
      .catch(() => {
        if (!abort.signal.aborted) setState({ target, error: tr('Unable to verify the linked group’s session.') });
      });
    return () => abort.abort();
  }, [sessionSlug, sessionId, workerUrl, target, props.refreshNonce]);
  if (state?.target !== target) {
    return <WorkerGroupsLoading />;
  }
  if (!state.config) return <p role="alert">{state.error}</p>;
  return (
    <WorkerSessionGroupsPanel
      {...props}
      sessionConfig={state.config}
      sessionSlug={sessionSlug}
      groupIdFilter={groupId}
      authenticateOnRender={false}
      inlineDetails
      showCreate={false}
      showGroupDescriptions={false}
      showMembershipListHeader={false}
    />
  );
}
