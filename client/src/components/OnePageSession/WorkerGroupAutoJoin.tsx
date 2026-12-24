import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { finishWorkerGroupAutoJoin, canAutoJoinWorkerGroup } from '../../domains/worker/workerGroupAutoJoin';
import { workerSignInProblem } from '../../utilities/worker/workerSignInProblem';
import {
  getCachedWorkerSessionToken,
  isWorkerSignInNeededError,
  subscribeWorkerSessionToken,
} from '../../utilities/worker/workerAuth.js';
import {
  resolveWorkerGroupAutoJoinContext,
  trackGroupJoinForSubmit,
} from '../../domains/worker/workerGroupAutoJoinContext';
import {
  autoJoinIntentKey,
  clearPendingAutoJoin,
  isAutoJoinRoutePending,
  loadAutoJoinSessionConfig,
  readAutoJoinLink,
  readPendingAutoJoin,
  removeGroupInviteFromAddress,
  savePendingAutoJoin,
  type WorkerGroupAutoJoinIntent,
} from '../../domains/worker/workerGroupAutoJoinIntent';
import {
  clearWorkerGroupAutoJoinCancellation,
  isWorkerGroupAutoJoinCancelled,
  rememberWorkerGroupAutoJoinCancellation,
} from '../../domains/worker/workerGroupAutoJoinPreference';
import {
  isBusyWorkerGroupError,
  isRefusedWorkerGroupError,
  REFUSED_WORKER_GROUP_JOIN_MESSAGE,
  workerGroupJoinErrorMessage,
} from '../../domains/worker/workerGroupBusy';
import { parseGroupInviteToken, workerOffersGroupJoinChoices } from '@ce-shared/workerGroupJoin.mjs';
import { isKnownPrivateSession } from '../../utilities/worker/workerGroupReadProof';
import WorkerGroupAutoJoinNotice from './WorkerGroupAutoJoinNotice';
import WorkerGroupCodeField, { WORKER_GROUP_INVITE_NEEDED } from './WorkerGroupCodeField';
import styles from './WorkerGroupAutoJoinNotice.module.scss';
import { tr } from '../../utilities/i18n/translate';

export type WorkerGroupAutoJoinProps = {
  sessionConfig: unknown;
  sessionSlug: string;
  account: unknown;
  provider: unknown;
  loginComplete: unknown;
  toggleLoginModal: unknown;
};
type Props = WorkerGroupAutoJoinProps;
type Context = NonNullable<ReturnType<typeof resolveWorkerGroupAutoJoinContext>>;
// 'code': signed in, and the group needs a password or claim code this tab doesn't hold.
// 'signIn': signed in, but the session's sign-in would ask for the passkey, which waits for a press.
type Progress = {
  phase: 'loading' | 'joining' | 'done' | 'cancelled' | 'error' | 'code' | 'signIn';
  message: string;
};
// What public discovery said of the group before sign-in: an unlisted group isn't there.
type PublicGroup = 'unknown' | 'open' | 'secret' | 'absent';

const NEEDS_CODE_MESSAGE = WORKER_GROUP_INVITE_NEEDED;

const subscribeLocation = (notify: () => void) => {
  window.addEventListener('popstate', notify);
  return () => window.removeEventListener('popstate', notify);
};
const readLocation = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

function AutoJoinIntent({
  context,
  groupId,
  intent,
  onConsumed,
  ...props
}: Props & { context: Context; groupId: string; intent: WorkerGroupAutoJoinIntent; onConsumed: () => void }) {
  const { sessionId, sessionSlug, workerUrl, chainId } = context;
  const account = String(props.account || '').trim();
  const ready = !!account && !!props.loginComplete;
  const configRef = useRef(props.sessionConfig);
  configRef.current = props.sessionConfig;
  const finishedRef = useRef(false);
  const completedAccountRef = useRef<string>();
  const cancelRef = useRef(() => {});
  const [groupLabel, setGroupLabel] = useState(groupId);
  const [retry, setRetry] = useState(0);
  // The account a press (Sign in, Retry, Join, a typed code) was made for: only its join may ask for the passkey.
  const pressedFor = useRef<string | null>(null);
  const [progress, setProgress] = useState<Progress>({ phase: 'loading', message: tr('Preparing to join group…') });
  // The link's invite, or one the person typed; it stays in this tab.
  const [token, setToken] = useState(intent.token || '');
  const [publicGroup, setPublicGroup] = useState<PublicGroup>('unknown');
  // A refused token isn't sent again, even for another account: it would only be refused again.
  const refusedTokenRef = useRef('');

  useEffect(() => {
    if (ready || finishedRef.current) return undefined;
    let active = true;
    void import('../../domains/worker/workerGroupPorts')
      .then(async ({ loadPublicWorkerGroups }) => {
        if (!active) return;
        const groups = await loadPublicWorkerGroups({ workerUrl, sessionId, sessionSlug, joinGroup: groupId });
        const group = groups.find((candidate) => candidate.groupId === groupId);
        if (!active) return;
        if (group) setGroupLabel(group.label);
        // An unlisted group keeps its name until its member signs in.
        else setGroupLabel(tr('Group invitation'));
        setPublicGroup(!group ? 'absent' : group.joinMode === 'open' ? 'open' : 'secret');
      })
      .catch(() => {
        // An unavailable public label must not block sign-in. Use the group ID
        // until authenticated discovery can provide its validated name.
      });
    return () => {
      active = false;
    };
  }, [ready, workerUrl, sessionId, sessionSlug, groupId]);

  // A cancellation holds for this browser: signing in, switching accounts or
  // following the invitation again must not turn it into a join.
  const consumeCancellation = useCallback(() => {
    if (!isWorkerGroupAutoJoinCancelled({ workerUrl, sessionSlug, sessionId, groupId })) return false;
    finishedRef.current = true;
    onConsumed();
    clearPendingAutoJoin(intent);
    finishWorkerGroupAutoJoin(sessionSlug, groupId);
    setProgress({ phase: 'cancelled', message: tr('Auto-join cancelled. Join whenever you choose.') });
    return true;
  }, [groupId, intent, onConsumed, sessionId, sessionSlug, workerUrl]);

  useEffect(() => {
    if (!finishedRef.current && consumeCancellation()) return undefined;
    if (!ready || finishedRef.current) return undefined;
    let active = true;
    const fail = (error: unknown) => {
      if (!active) return;
      if (isWorkerSignInNeededError(error)) {
        setProgress({ phase: 'signIn', message: tr('Will be joined upon sign-in') });
        return;
      }
      // A refused invite leaves the tab, so a reload doesn't send it again only to be refused.
      if (isRefusedWorkerGroupError(error)) {
        refusedTokenRef.current = token;
        const { token: _refused, ...withoutToken } = intent;
        savePendingAutoJoin({ ...withoutToken, sessionId });
      }
      setProgress({ phase: 'error', message: workerGroupJoinErrorMessage(error) });
    };
    const complete = (message: string) => {
      if (!active) return;
      finishedRef.current = true;
      completedAccountRef.current = account;
      setProgress({ phase: 'done', message });
      onConsumed();
      clearPendingAutoJoin(intent);
      finishWorkerGroupAutoJoin(sessionSlug, groupId, sessionId, token);
    };
    const asked = retry > 0 && pressedFor.current === account;
    const signIn = {
      sessionConfig: configRef.current,
      sessionSlug,
      workerUrl,
      context: { account, providerLike: props.provider, chainId },
    };
    const join = async (prompt: boolean, cachedToken?: string) => {
      setProgress({ phase: 'loading', message: tr('Preparing to join group…') });
      try {
        const { getWorkerSessionToken, isPrivateSessionRefusal, joinWorkerGroup, loadWorkerGroupOverview } =
          await import('../../domains/worker/workerGroupPorts');
        if (!active) return;
        // On opening the page it signs in only if that asks nothing; a press for this account may ask.
        const credentialToken =
          cachedToken ||
          (await getWorkerSessionToken({ ...signIn, prompt }).catch((error: unknown) => {
            // Only the quiet try waits for a press; one that asked reports what went wrong, as before.
            if (!prompt && isWorkerSignInNeededError(error)) throw error;
            throw new Error(workerSignInProblem(error));
          }));
        if (!active) return;
        const request = { workerUrl, credentialToken, sessionId, sessionSlug };
        // A private session lists its groups only to those its rule admits; anyone else joins by the link's id.
        const overview = await loadWorkerGroupOverview(request).catch((error: unknown) => {
          if (isPrivateSessionRefusal(error)) return null;
          throw error;
        });
        if (!active) return;
        const membership = overview?.memberships.find(({ group }) => group.groupId === groupId);
        if (membership) {
          setGroupLabel(membership.group.label);
          complete('');
          return;
        }
        // An unlisted group shows only to its members, so with an invite it is joined without being listed.
        const group = overview?.groups.find((candidate) => candidate.groupId === groupId);
        if (group) setGroupLabel(group.label);
        if (group?.joinMode === 'open') {
          if (!canAutoJoinWorkerGroup(group)) throw new Error(tr('This group is not open for joining.'));
          if (consumeCancellation()) return;
          setProgress({ phase: 'joining', message: tr('Joining {groupLabel}…', { groupLabel: group.label }) });
          await joinWorkerGroup({ ...request, groupId });
          complete(tr('Joined {groupLabel}.', { groupLabel: group.label }));
          return;
        }
        if (group?.joinMode === 'admin_add') throw new Error(tr('This group is not open for joining.'));
        // Without join choices every group is listed, so a missing one is gone, unless the link carries its
        // credential to a private session, which shows an unlisted group to no one before they join: that joins by id.
        const byId = !!token && isKnownPrivateSession(workerUrl, sessionSlug);
        if (!group && !byId && overview && !workerOffersGroupJoinChoices(configRef.current))
          throw new Error('worker_group_not_found');
        if (!token) {
          setProgress({ phase: 'code', message: NEEDS_CODE_MESSAGE });
          return;
        }
        if (token === refusedTokenRef.current) throw new Error('worker_group_join_refused');
        if (consumeCancellation()) return;
        setProgress({
          phase: 'joining',
          message: group ? tr('Joining {groupLabel}…', { groupLabel: group.label }) : tr('Joining the group…'),
        });
        const { buildWorkerGroupJoinCredentials } = await import('../../domains/worker/workerGroupSecrets');
        const credentials = await buildWorkerGroupJoinCredentials({ token, sessionId, groupId, address: account });
        if (!active) return;
        if (!credentials) throw new Error('worker_group_join_refused');
        const joined = await joinWorkerGroup({ ...request, groupId, ...credentials });
        const label = String((joined.group as { label?: unknown } | undefined)?.label || group?.label || '');
        if (label) setGroupLabel(label);
        complete(label ? tr('Joined {groupLabel}.', { groupLabel: label }) : tr('Joined the group.'));
      } catch (error) {
        fail(error);
        if (isWorkerSignInNeededError(error)) return 'signIn';
        const status = error instanceof Error && 'status' in error ? Number(error.status) : 0;
        if (
          !isRefusedWorkerGroupError(error) &&
          (error instanceof TypeError ||
            isBusyWorkerGroupError(error) ||
            status === 408 ||
            status === 429 ||
            (status >= 500 && status < 600))
        )
          return 'retry';
      }
    };
    let stopListening: (() => void) | undefined;
    let pending: Promise<boolean> | undefined;
    let retryOnSubmit = false;
    // The notification covers the whole tab. Only resume for this account and session.
    const resume = async () => {
      const cached = await getCachedWorkerSessionToken(signIn);
      if (active && cached) void ensureJoined(false, cached);
    };
    // Sign-in and Submit can arrive together. Both wait for the same join.
    const ensureJoined = (prompt: boolean, cachedToken?: string): Promise<boolean> => {
      if (pending) return pending;
      stopListening?.();
      pending = join(prompt, cachedToken).then((status) => {
        const joined = completedAccountRef.current === account;
        if (active && status === 'signIn') {
          pending = undefined;
          stopListening = subscribeWorkerSessionToken(resume);
          // The saved-answer read may have signed in just before we subscribed.
          void resume();
        } else if (active && status === 'retry') {
          retryOnSubmit = true;
        } else {
          untrack(joined);
        }
        return joined;
      });
      return pending;
    };
    const cancelled = new Promise<boolean>((resolve) => {
      cancelRef.current = () => {
        active = false;
        stopListening?.();
        untrack(completedAccountRef.current === account);
        resolve(completedAccountRef.current === account);
      };
    });
    const firstAttempt = ensureJoined(asked);
    const waitForJoin = async (freshPress: boolean) => {
      // Keep a failed attempt for callers already waiting on it. Only a new
      // press can start another membership check after a temporary failure.
      if (freshPress && retryOnSubmit) {
        retryOnSubmit = false;
        pending = undefined;
      }
      await firstAttempt;
      // A returning passkey may still need a prompt when reading public
      // answers required none. Submit is an explicit press for this account.
      return active ? ensureJoined(true) : completedAccountRef.current === account;
    };
    const untrack = trackGroupJoinForSubmit({
      key: autoJoinIntentKey(intent),
      context: { sessionSlug, sessionId, workerUrl, chainId },
      account,
      wait: (freshPress) => Promise.race([waitForJoin(freshPress), cancelled]),
    });
    return cancelRef.current;
  }, [
    account,
    ready,
    props.provider,
    sessionId,
    sessionSlug,
    workerUrl,
    chainId,
    groupId,
    retry,
    intent,
    onConsumed,
    consumeCancellation,
    token,
  ]);

  useEffect(() => {
    if (progress.phase !== 'done' || !progress.message) return;
    const timer = setTimeout(() => setProgress({ phase: 'done', message: '' }), 10_000);
    return () => clearTimeout(timer);
  }, [progress]);

  const cancel = () => {
    cancelRef.current();
    finishedRef.current = true;
    onConsumed();
    clearPendingAutoJoin(intent);
    finishWorkerGroupAutoJoin(sessionSlug, groupId);
    const saved = rememberWorkerGroupAutoJoinCancellation({ workerUrl, sessionSlug, sessionId, groupId });
    setProgress({
      phase: 'cancelled',
      message: saved
        ? tr('Auto-join cancelled.')
        : tr('Auto-join cancelled for this visit. Browser storage is unavailable.'),
    });
  };
  const cancelled = progress.phase === 'cancelled';
  const done = progress.phase === 'done' || cancelled;
  // A typed code is kept like a link's, so a sign-in that reloads the page still has it.
  const press = () => {
    pressedFor.current = account;
    setRetry((value) => value + 1);
  };
  const submitCode = (code: string) => {
    setToken(code);
    savePendingAutoJoin({ ...intent, sessionId, token: code });
    if (ready) {
      finishedRef.current = false;
      setProgress({ phase: 'loading', message: tr('Preparing to join group…') });
      press();
    }
  };
  const refused = progress.phase === 'error' && progress.message === REFUSED_WORKER_GROUP_JOIN_MESSAGE;
  const asksCode =
    (ready && (progress.phase === 'code' || refused)) ||
    (!ready &&
      !token &&
      (publicGroup === 'secret' || (publicGroup === 'absent' && workerOffersGroupJoinChoices(props.sessionConfig))));
  const joinExplicitly = () => {
    clearWorkerGroupAutoJoinCancellation({ workerUrl, sessionSlug, sessionId, groupId });
    finishedRef.current = false;
    savePendingAutoJoin({ ...intent, sessionId });
    setProgress({ phase: 'loading', message: tr('Preparing to join group…') });
    press();
  };
  if (done && !progress.message) return null;
  if (done && completedAccountRef.current && completedAccountRef.current !== account) return null;
  return (
    <WorkerGroupAutoJoinNotice
      groupLabel={!ready && !done ? groupLabel : undefined}
      message={!ready && !done ? (asksCode ? NEEDS_CODE_MESSAGE : tr('Will be joined upon sign-in')) : progress.message}
      isError={progress.phase === 'error'}
    >
      {asksCode && !done ? (
        <WorkerGroupCodeField
          groupId={groupId}
          sessionSlug={sessionSlug}
          groupLabel={groupLabel}
          formClassName={styles.codeForm}
          inputClassName={styles.codeInput}
          buttonClassName={styles.secondaryButton}
          onSubmit={submitCode}
        />
      ) : null}
      {cancelled ? (
        <button type="button" className={styles.secondaryButton} onClick={joinExplicitly}>
          {tr('Join {groupLabel}', { groupLabel })}
        </button>
      ) : null}
      {done ? (
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={() => setProgress({ phase: 'done', message: '' })}
          aria-label={tr('Dismiss group notice')}
        >
          {tr('Dismiss')}
        </button>
      ) : null}
      {progress.phase === 'signIn' ? (
        <button type="button" className={styles.secondaryButton} onClick={press}>
          {tr('Sign in to join {groupLabel}', { groupLabel })}
        </button>
      ) : null}
      {ready && progress.phase === 'error' && !refused ? (
        <button type="button" className={styles.secondaryButton} onClick={press}>
          {tr('Retry')}
        </button>
      ) : null}
      {!done && progress.phase !== 'joining' ? (
        <button type="button" className={styles.secondaryButton} onClick={cancel} aria-label={tr('Cancel auto-join')}>
          {tr('Cancel')}
        </button>
      ) : null}
    </WorkerGroupAutoJoinNotice>
  );
}

export default function WorkerGroupAutoJoin(props: Props) {
  const location = useSyncExternalStore(subscribeLocation, readLocation, () => '');
  const currentContext = resolveWorkerGroupAutoJoinContext(props.sessionConfig, props.sessionSlug);
  const contextKey = currentContext
    ? `${currentContext.sessionId}:${currentContext.sessionSlug}:${currentContext.workerUrl}`
    : '';
  const configRef = useRef(props.sessionConfig);
  configRef.current = props.sessionConfig;
  const [intent, setIntent] = useState<WorkerGroupAutoJoinIntent | null>(null);
  const intentKey = intent ? autoJoinIntentKey(intent) : '';
  const consumedKey = useRef('');
  const onConsumed = useCallback(() => {
    consumedKey.current = intentKey;
  }, [intentKey]);
  const [resolved, setResolved] = useState<{ key: string; config: unknown; context: Context } | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const incoming = readAutoJoinLink(
      location,
      resolveWorkerGroupAutoJoinContext(configRef.current, props.sessionSlug),
    );
    removeGroupInviteFromAddress();
    // The host captures a fresh link in its layout effect. Reading during render
    // can pin the previous password over the one just opened in this tab.
    const pending = readPendingAutoJoin();
    setIntent((current) => {
      const previous = pending ?? current;
      if (!incoming) return previous;
      if (
        previous &&
        consumedKey.current !== autoJoinIntentKey(previous) &&
        previous.groupId === incoming.groupId &&
        previous.sessionSlug === incoming.sessionSlug &&
        previous.workerOrigin === incoming.workerOrigin &&
        (!incoming.token || incoming.token === previous.token)
      )
        return previous;
      savePendingAutoJoin(incoming);
      return incoming;
    });
  }, [location, contextKey, props.sessionSlug]);

  // Let the page load this guest's session. Pin the identity as soon as its
  // shell arrives, but wait for the proof before asking for the group list.
  const shell = (props.sessionConfig as { privateSession?: unknown } | null)?.privateSession;
  const guest =
    !props.account && intent?.token && parseGroupInviteToken(intent.token)?.kind === 'password' ? intent : null;
  const waitingForSession = !!guest && isAutoJoinRoutePending(location, currentContext, guest);
  // The URL may change one render before the current session does.
  const waitingForProof = !!(
    guest &&
    shell &&
    currentContext &&
    currentContext.sessionSlug === guest.sessionSlug &&
    new URL(currentContext.workerUrl).origin === guest.workerOrigin
  );

  useEffect(() => {
    if (!intent || waitingForSession) return undefined;
    const controller = new AbortController();
    setError('');
    const accept = (config: unknown) => {
      const context = resolveWorkerGroupAutoJoinContext(config, intent.sessionSlug);
      if (
        !context ||
        new URL(context.workerUrl).origin !== intent.workerOrigin ||
        (intent.sessionId && context.sessionId.toLowerCase() !== intent.sessionId.toLowerCase())
      )
        throw new Error(tr('The session identity has changed. Ask the host for a new invitation.'));
      if (!controller.signal.aborted) {
        // Pin the canonical identity before login; browsing another session must
        // never redirect a remembered invitation to that session's Worker.
        // Pinning never brings back a secret the tab has since dropped, as for a refused invite.
        const stored = readPendingAutoJoin();
        const { token: _dropped, ...withoutToken } = intent;
        const dropped =
          !!intent.token &&
          stored?.sessionSlug === intent.sessionSlug &&
          stored.groupId === intent.groupId &&
          !stored.token;
        const pinned = { ...(dropped ? withoutToken : intent), sessionId: context.sessionId };
        savePendingAutoJoin(pinned);
        if (dropped || !intent.sessionId) setIntent(pinned);
        if (!waitingForProof) setResolved({ key: intentKey, config, context });
      }
    };
    const context = resolveWorkerGroupAutoJoinContext(configRef.current, intent.sessionSlug);
    if (context && new URL(context.workerUrl).origin === intent.workerOrigin) {
      try {
        accept(configRef.current);
      } catch (failure) {
        setError(workerGroupJoinErrorMessage(failure));
      }
    } else {
      void loadAutoJoinSessionConfig(intent, controller.signal)
        .then(accept)
        .catch((failure) => {
          if (!controller.signal.aborted) setError(workerGroupJoinErrorMessage(failure));
        });
    }
    return () => controller.abort();
    // An invitation owns its config independently of the currently viewed route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intentKey, retry, waitingForSession, waitingForProof]);

  if (!intent) return null;
  const waiting = waitingForSession || waitingForProof;
  if (!waiting && resolved?.key === intentKey)
    return (
      <AutoJoinIntent
        key={intentKey}
        {...props}
        sessionConfig={resolved.config}
        context={resolved.context}
        groupId={intent.groupId}
        intent={intent}
        onConsumed={onConsumed}
      />
    );
  return (
    <WorkerGroupAutoJoinNotice
      groupLabel={waiting ? undefined : intent.groupId}
      message={
        error ||
        (waitingForProof && shell === 'invite_invalid' ? tr('Invite link') : tr('Preparing your group invitation…'))
      }
      isError={!!error}
    >
      {error ? (
        <button type="button" className={styles.secondaryButton} onClick={() => setRetry((value) => value + 1)}>
          {tr('Retry')}
        </button>
      ) : null}
      <button
        type="button"
        className={styles.secondaryButton}
        onClick={() => {
          rememberWorkerGroupAutoJoinCancellation({
            workerUrl: intent.workerOrigin,
            sessionSlug: intent.sessionSlug,
            sessionId: intent.sessionId,
            groupId: intent.groupId,
          });
          clearPendingAutoJoin(intent);
          finishWorkerGroupAutoJoin(intent.sessionSlug, intent.groupId);
          setIntent(null);
        }}
        aria-label={tr('Cancel auto-join')}
      >
        {tr('Cancel')}
      </button>
    </WorkerGroupAutoJoinNotice>
  );
}
