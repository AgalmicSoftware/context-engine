import { loadWorkerGroupCohort, resolveWorkerGroupFilterScope } from './workerGroupResultsAccess';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getWorkerSessionToken,
  isWorkerSignInNeededError,
  loadWorkerGroupOverview,
  subscribeWorkerSessionToken,
  type WorkerGroup,
} from './workerGroupPorts';
import { subscribeWorkerGroupsChanged } from '../../utilities/worker/workerGroupChangeEvents';
import {
  hasWorkerGroupSelection,
  normalizeWorkerGroupSelection,
  usesWorkerGroupFilters,
  type WorkerGroupCohort,
} from './workerGroupResultsFilter';
import { tr } from '../../utilities/i18n/translate';

export type WorkerGroupFilterInput = {
  sessionConfig?: unknown;
  sessionSlug: string;
  account?: unknown;
  provider?: unknown;
  selection?: unknown;
  discover?: boolean;
};
const SIGN_IN_TO_FILTER = tr('Sign in to filter results by Group.');
const errorMessage = (error: unknown): string => {
  const message = error instanceof Error ? error.message : '';
  if (message === 'worker_group_member_directory_unavailable')
    return tr('This session’s Worker needs an update before Group filters can load members.');
  if (message.includes('forbidden') || message.includes('denied'))
    return tr(
      'You do not have permission to read this Group’s members. Clear the filter or sign in with an eligible account.',
    );
  return message && !message.startsWith('worker_')
    ? message
    : tr('Group members could not be loaded. Retry or clear the Group filter.');
};
export function useWorkerGroupResultsFilter({
  sessionConfig,
  sessionSlug,
  account,
  provider,
  selection: input,
  discover = false,
}: WorkerGroupFilterInput) {
  const enabled = usesWorkerGroupFilters(sessionConfig);
  const scope = resolveWorkerGroupFilterScope(sessionConfig, sessionSlug);
  const scopeKey = scope ? JSON.stringify([scope.sessionId, scope.sessionSlug, scope.workerUrl]) : '';
  const inputKey = JSON.stringify(input ?? null);
  const viewer = String(account || '')
    .trim()
    .toLowerCase();
  const active = enabled && hasWorkerGroupSelection(input);
  const key = JSON.stringify([enabled, scopeKey, viewer, inputKey, discover]);
  // Whether the filter is open only adds the Groups to choose from, so it is left out of what a load is for.
  const loadFor = JSON.stringify([enabled, scopeKey, viewer, inputKey]);
  const inputs = useRef({ sessionConfig, scope, input });
  inputs.current = { sessionConfig, scope, input };
  // Opening the filter asks someone signed in to sign in if it must, the first time for a viewer, session and filter,
  // as does Refresh. A Group filter saved or in a link loads as the page opens and doesn't ask: it says to sign in,
  // and Retry asks. Refreshes on focus, every minute, or after a group change or a sign-in elsewhere never ask, and
  // neither does closing or opening the filter again.
  const asked = useRef(false);
  const loadedFor = useRef('');
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    key: string;
    provider: unknown;
    revision: number;
    cohort: WorkerGroupCohort;
    groups: WorkerGroup[];
  } | null>(null);
  const refresh = useCallback(() => {
    asked.current = true;
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    if (!enabled || (!active && !discover)) return undefined;
    const refreshQuietly = () => setRevision((value) => value + 1);
    const unsubscribe = subscribeWorkerGroupsChanged((detail) => {
      const current = inputs.current.scope;
      if (current && current.sessionSlug === detail.sessionSlug && current.sessionId === detail.sessionId)
        refreshQuietly();
    });
    // A sign-in for something done elsewhere on the page loads what it may now read.
    const unsubscribeToken = subscribeWorkerSessionToken(refreshQuietly);
    window.addEventListener('focus', refreshQuietly);
    const timer = window.setInterval(refreshQuietly, 60000);
    return () => {
      unsubscribe();
      unsubscribeToken();
      window.removeEventListener('focus', refreshQuietly);
      window.clearInterval(timer);
    };
  }, [enabled, active, discover]);
  useEffect(() => {
    const prompt = asked.current || (discover && loadedFor.current !== loadFor);
    asked.current = false;
    if (!enabled || (!active && !discover)) return undefined;
    // Only an open filter's load counts as asked, so a saved filter's quiet load leaves opening the filter to ask.
    if (discover) loadedFor.current = loadFor;
    let current = true;
    const { scope: target, input: selectionInput, sessionConfig: config } = inputs.current;
    const publish = (cohort: WorkerGroupCohort, groups: WorkerGroup[] = []) => {
      if (current) setSnapshot({ key, provider, revision, cohort, groups });
    };
    void (async () => {
      try {
        if (!target) throw new Error(tr('The session’s Group service is unavailable.'));
        const selection = normalizeWorkerGroupSelection(selectionInput, target);
        if (!viewer) throw new Error(SIGN_IN_TO_FILTER);
        const token = await getWorkerSessionToken({
          sessionConfig: config,
          sessionSlug: target.sessionSlug,
          workerUrl: target.workerUrl,
          context: { account: viewer, providerLike: provider, chainId: target.chainId },
          prompt,
        });
        if (!current) return;
        const overview = discover ? await loadWorkerGroupOverview({ ...target, credentialToken: token }) : null;
        if (!current) return;
        const members = selection ? await loadWorkerGroupCohort(selection, token) : {};
        publish({ active, selection, members, status: 'ready', message: '' }, overview?.groups || []);
      } catch (error) {
        if (isWorkerSignInNeededError(error)) {
          // A refresh that would have to ask keeps what the filter shows, or offers Retry to sign in.
          if (current)
            setSnapshot((shown) =>
              shown?.key === key && shown.provider === provider
                ? { ...shown, revision }
                : {
                    key,
                    provider,
                    revision,
                    cohort: { active, selection: null, members: {}, status: 'error', message: SIGN_IN_TO_FILTER },
                    groups: [],
                  },
            );
          return;
        }
        publish({ active, selection: null, members: {}, status: 'error', message: errorMessage(error) });
      }
    })();
    return () => {
      current = false;
    };
  }, [key, loadFor, provider, revision, enabled, active, discover, viewer]);
  const value = useMemo(() => {
    if (!enabled || (!active && !discover))
      return {
        cohort: { active: false, status: 'ready', message: '', selection: null, members: {} } as WorkerGroupCohort,
        groups: [] as WorkerGroup[],
      };
    // Match during render as well as effects: a new account/filter must never see the old cohort.
    if (
      snapshot?.key === key &&
      snapshot.provider === provider &&
      (snapshot.revision === revision || snapshot.cohort.status === 'ready')
    )
      return snapshot;
    return {
      cohort: {
        active,
        status: 'loading',
        message: viewer ? tr('Loading Group members…') : SIGN_IN_TO_FILTER,
        selection: null,
        members: {},
      } as WorkerGroupCohort,
      groups: [] as WorkerGroup[],
    };
  }, [enabled, active, discover, key, provider, revision, snapshot, viewer]);
  return { ...value, scope, refresh, enabled };
}
