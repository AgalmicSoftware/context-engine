import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { workerGroupNavigationPort } from '../../domains/worker/workerGroupNavigationPort';
import AdminWorkerGroupsPanel from '../Admin/AdminWorkerGroupsPanel';
import { resolveAdminCapabilities } from '../Admin/adminPageHelpers';
import { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
import { getUsableSessionWorkerUrl } from '../../utilities/session/sessionWorkerAvailability';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection.js';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext.js';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery.js';
import {
  buildSignedAdminActionAuth,
  getWorkerSessionToken,
  isWorkerSignInNeededError,
  subscribeWorkerSessionToken,
} from '../../utilities/worker/workerAuth';
import {
  dispatchWorkerGroupsChanged,
  subscribeWorkerGroupsChanged,
} from '../../utilities/worker/workerGroupChangeEvents';
import { GROUP_CREATION_POLICIES, resolveGroupCreationPolicy } from '../../utilities/session/groupCreationPolicy';
import { sessionModeAllowsAnonymousWorkerGroupDiscovery } from '../../utilities/session/sessionModeProfile';
import type { PostSignedWorkerGroupRequest, WorkerGroup } from '../../domains/worker/workerGroupPorts';
import { isWorkerGroupAdmin, workerOffersGroupAdmins } from '@ce-shared/workerGroupAdmins.mjs';
import { workerSignInProblem } from '../../utilities/worker/workerSignInProblem';
import { readRememberedGroups } from '../../utilities/worker/rememberedGroups';
import { WorkerGroupCreateMessage } from '../Shared/WorkerGroupCreateForm';
import WorkerGroupMembershipPanel from './WorkerGroupMembershipPanel';
import WorkerParticipantGroupCreatePanel from './WorkerParticipantGroupCreatePanel';
import styles from './OnePageSession.module.scss';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;

export type WorkerSessionGroupsPanelProps = {
  account: unknown;
  provider: unknown;
  networkChainId: unknown;
  sessionConfig: unknown;
  sessionSlug: string;
  sessionName?: string;
  showCreate: boolean;
  createOnly?: boolean;
  scrollToCreate?: boolean;
  refreshNonce?: number;
  refreshControlTarget?: HTMLElement | null;
  selectedGroupId?: string;
  groupIdFilter?: string;
  inlineDetails?: boolean;
  requestedGroupId?: string;
  onRequestedGroupHandled?: () => void;
  showGroupDescriptions?: boolean;
  showMembershipListHeader?: boolean;
  showEmptyState?: boolean;
  showLoadingState?: boolean;
  membershipsOnly?: boolean;
  authenticateOnRender?: boolean;
  toggleLoginModal?: (open: boolean) => void;
};

const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};

const toText = (value: unknown): string => String(value ?? '').trim();
type WorkerGroupsAuthState = {
  targetKey: string;
  token: string;
  // signIn: a quiet sign-in found none to use, so the remembered groups show with a Sign in button.
  status: 'idle' | 'loading' | 'ready' | 'error' | 'signIn';
  error: string;
};

const emptyAuthState = (targetKey: string): WorkerGroupsAuthState => ({
  targetKey,
  token: '',
  status: 'idle',
  error: '',
});

// A dedicated group page can open directly at /admin. Inline group cards never change the session URL.
const WorkerGroupManage = ({ groupId, label, children }: { groupId: string; label: string; children: ReactNode }) => {
  const onGroupPage = () =>
    typeof window !== 'undefined' &&
    workerGroupNavigationPort.readGroupIdFromPath(window.location.pathname) === groupId;
  const [open, setOpen] = useState(() => onGroupPage() && /\/group\/[^/]+\/admin\/*$/i.test(window.location.pathname));
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) button.current?.scrollIntoView?.({ block: 'start' });
  }, [open]);
  const toggle = () => {
    if (onGroupPage()) {
      const url = new URL(window.location.href);
      url.pathname = open ? url.pathname.replace(/\/admin\/*$/, '') : url.pathname.replace(/\/*$/, '/admin');
      // A management link never needs the original invite.
      url.hash = '';
      for (const name of Array.from(url.searchParams.keys())) {
        if (!['sessionSlug', 'sessionName', 'worker'].includes(name)) url.searchParams.delete(name);
      }
      window.history.replaceState(window.history.state, '', url);
    }
    setOpen(!open);
  };
  return (
    <div className={styles.workerGroupManage} data-testid="ce-worker-group-manage">
      <button
        type="button"
        className={styles.agentSecondaryButton}
        ref={button}
        aria-expanded={open}
        aria-label={open ? tr('Close managing {label}', { label }) : tr('Manage {label}', { label })}
        onClick={toggle}
      >
        {open ? tr('Close') : tr('Manage group')}
      </button>
      {open ? children : null}
    </div>
  );
};

const WorkerSessionGroupsPanel = ({
  account,
  provider,
  sessionConfig,
  sessionSlug,
  sessionName,
  showCreate,
  createOnly = false,
  scrollToCreate = false,
  authenticateOnRender = true,
  refreshNonce = 0,
  refreshControlTarget,
  selectedGroupId = '',
  groupIdFilter = '',
  inlineDetails = false,
  requestedGroupId = '',
  onRequestedGroupHandled,
  showGroupDescriptions = true,
  showMembershipListHeader = true,
  showEmptyState = true,
  showLoadingState = true,
  membershipsOnly = false,
  toggleLoginModal,
}: WorkerSessionGroupsPanelProps) => {
  const createPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showCreate || !scrollToCreate) return;
    const frame = requestAnimationFrame(() => {
      const panel = createPanelRef.current;
      if (!panel) return;
      const bounds = panel.getBoundingClientRect();
      // Long forms need their heading and first controls visible, not their entire height.
      if (bounds.top >= 0 && bounds.top + Math.min(bounds.height, 160) <= window.innerHeight) return;
      panel.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [showCreate, scrollToCreate]);
  const config = asRecord(sessionConfig);
  const canonicalSessionSlug = canonicalizeSessionSlug(sessionSlug);
  const configuredSessionSlug = canonicalizeSessionSlug(config.slug);
  const canonicalSessionId = resolveWorkerCanonicalSessionIdHex(config);
  const projection = resolveSessionCapabilityProjection(config);
  const hasExactWorkerProfile =
    projection.source === 'profile' &&
    projection.profileValid &&
    projection.isWorkerCanonical &&
    canonicalSessionId.length > 0 &&
    canonicalSessionSlug.length > 0 &&
    configuredSessionSlug === canonicalSessionSlug;
  const normalizedAccount = toText(account);
  const activeSessionName = toText(sessionName) || toText(config.sessionName) || canonicalSessionSlug;
  const workerUrl = useMemo(
    () =>
      getUsableSessionWorkerUrl({
        slug: canonicalSessionSlug,
        sessionConfig,
        requireExactWorkerSession: true,
      }),
    [canonicalSessionSlug, sessionConfig],
  );
  const targetKey = `${canonicalSessionId}\n${canonicalSessionSlug}\n${workerUrl}\n${normalizedAccount.toLowerCase()}`;
  const [authState, setAuthState] = useState<WorkerGroupsAuthState>(() => emptyAuthState(targetKey));
  const [groupsRevision, setGroupsRevision] = useState(0);
  // A Join clicked before sign-in, with the invite typed for it; kept in this page only.
  const [pendingJoin, setPendingJoin] = useState<{ targetKey: string; groupId: string; token?: string }>();
  const [preserveSignedOutParticipantDraft, setPreserveSignedOutParticipantDraft] = useState(false);
  const authRequestIdRef = useRef(0);
  const suppressOwnGroupsChangedEventRef = useRef(false);
  const activeAuthState = authState.targetKey === targetKey ? authState : emptyAuthState(targetKey);
  const workerToken = activeAuthState.token;
  const authStatus = activeAuthState.status;
  const authError = activeAuthState.error;
  const adminCapabilities = resolveAdminCapabilities({ account, sessionConfig: config });
  const canAttemptWorkerAdmin =
    adminCapabilities.canAdminWorker || (!adminCapabilities.workerAdminAddress && !!normalizedAccount);
  const participantGroupCreationEnabled = resolveGroupCreationPolicy(config) === GROUP_CREATION_POLICIES.PARTICIPANTS;
  const allowAnonymousGroupDiscovery = sessionModeAllowsAnonymousWorkerGroupDiscovery(config.sessionModeProfile);
  const chainId = projection.hasOnChainComponent && projection.chainId ? projection.chainId : 1;
  // Public discovery is anonymous only for signed-out visitors. Once an
  // account is available, authenticate so every route projects that account's
  // durable Worker memberships instead of reverting joined cards to "Join".
  const shouldAuthenticateOnRender = authenticateOnRender && (!allowAnonymousGroupDiscovery || !!normalizedAccount);
  // The person's groups as last loaded in this browser: shown until a sign-in loads them, and loading the page
  // with them then signs in only quietly. A link to one group still asks, so that group opens.
  const rememberedGroups = useMemo(
    () =>
      shouldAuthenticateOnRender && !createOnly && !groupIdFilter && !requestedGroupId
        ? readRememberedGroups(normalizedAccount, { sessionId: canonicalSessionId, sessionSlug: canonicalSessionSlug })
        : [],
    [
      canonicalSessionId,
      canonicalSessionSlug,
      createOnly,
      groupIdFilter,
      normalizedAccount,
      requestedGroupId,
      shouldAuthenticateOnRender,
    ],
  );
  const rememberedRef = useRef(rememberedGroups);
  rememberedRef.current = rememberedGroups;
  const canRenderMemberships =
    !!workerToken ||
    (!authenticateOnRender && !membershipsOnly && allowAnonymousGroupDiscovery) ||
    (!normalizedAccount && !membershipsOnly && allowAnonymousGroupDiscovery) ||
    (!!normalizedAccount && authStatus === 'error' && !membershipsOnly && allowAnonymousGroupDiscovery);

  const authenticate = useCallback(
    async ({ prompt = true }: { prompt?: boolean } = {}) => {
      const requestTargetKey = targetKey;
      if (!hasExactWorkerProfile || !normalizedAccount || !workerUrl) {
        setAuthState(emptyAuthState(requestTargetKey));
        return;
      }
      const requestId = authRequestIdRef.current + 1;
      authRequestIdRef.current = requestId;
      // A quiet retry keeps the failed sign-in on screen until the person's groups load.
      setAuthState((shown) =>
        !prompt && shown.targetKey === requestTargetKey && shown.status === 'error'
          ? shown
          : { targetKey: requestTargetKey, token: '', status: 'loading', error: '' },
      );
      try {
        const token = await getWorkerSessionToken({
          sessionSlug: canonicalSessionSlug,
          sessionConfig,
          workerUrl,
          context: { account, providerLike: provider, chainId },
          prompt,
        });
        if (authRequestIdRef.current !== requestId) return;
        setAuthState({
          targetKey: requestTargetKey,
          token,
          status: 'ready',
          error: '',
        });
      } catch (error) {
        if (isWorkerSignInNeededError(error)) {
          if (authRequestIdRef.current === requestId)
            setAuthState((shown) => (shown.status === 'loading' ? { ...shown, status: 'signIn' } : shown));
          return;
        }
        setPendingJoin((pending) => (pending?.targetKey === requestTargetKey ? undefined : pending));
        if (authRequestIdRef.current !== requestId) return;
        setAuthState({
          targetKey: requestTargetKey,
          token: '',
          status: 'error',
          error: workerSignInProblem(error),
        });
      }
    },
    [
      account,
      canonicalSessionSlug,
      chainId,
      hasExactWorkerProfile,
      normalizedAccount,
      provider,
      sessionConfig,
      targetKey,
      workerUrl,
    ],
  );

  useEffect(() => {
    // Config objects can refresh during the same wallet prompt; only a new
    // session, Worker, or account invalidates the user's explicit Join. A Join
    // clicked while signed out survives the sign-in it starts on this target.
    const signedOutTargetKey = targetKey.slice(0, targetKey.lastIndexOf('\n') + 1);
    setPendingJoin((pending) =>
      pending?.targetKey === signedOutTargetKey && targetKey !== signedOutTargetKey
        ? { ...pending, targetKey }
        : undefined,
    );
  }, [targetKey]);

  const authenticateRef = useRef(authenticate);
  authenticateRef.current = authenticate;
  useEffect(() => {
    setGroupsRevision(0);
    authRequestIdRef.current += 1;
    // Someone signed in is asked to sign in to the session rather than shown what a signed-out visitor sees.
    // Once per session, Worker and account: an equal config passed afresh must not ask again after a decline.
    if (shouldAuthenticateOnRender && hasExactWorkerProfile) {
      void authenticateRef.current({ prompt: !rememberedRef.current.length });
    } else {
      setAuthState(emptyAuthState(targetKey));
    }
    return () => {
      authRequestIdRef.current += 1;
    };
  }, [hasExactWorkerProfile, shouldAuthenticateOnRender, targetKey]);

  useEffect(() => {
    if (authStatus !== 'error' && authStatus !== 'signIn') return undefined;
    // After a declined, failed or quiet sign-in, one for something done elsewhere on the page shows the person's groups.
    return subscribeWorkerSessionToken(() => void authenticate({ prompt: false }));
  }, [authStatus, authenticate]);

  useEffect(() => {
    if (!showCreate || !participantGroupCreationEnabled) {
      setPreserveSignedOutParticipantDraft(false);
    } else if (!normalizedAccount) {
      setPreserveSignedOutParticipantDraft(true);
    }
  }, [normalizedAccount, participantGroupCreationEnabled, showCreate]);

  useEffect(() => {
    if (!hasExactWorkerProfile) return undefined;
    return subscribeWorkerGroupsChanged((detail) => {
      if (detail.sessionId !== canonicalSessionId || detail.sessionSlug !== canonicalSessionSlug) return;
      if (suppressOwnGroupsChangedEventRef.current) return;
      setGroupsRevision((revision) => revision + 1);
    });
  }, [canonicalSessionId, canonicalSessionSlug, hasExactWorkerProfile]);

  const requestActionAuthentication = useCallback(() => {
    if (!normalizedAccount) {
      toggleLoginModal?.(true);
      return;
    }
    if (authStatus !== 'loading') void authenticate();
  }, [authStatus, authenticate, normalizedAccount, toggleLoginModal]);

  const requestJoinAuthentication = useCallback(
    (groupId = '', token = '') => {
      if (groupId) setPendingJoin({ targetKey, groupId, ...(token ? { token } : {}) });
      requestActionAuthentication();
    },
    [targetKey, requestActionAuthentication],
  );
  const clearPendingJoin = useCallback(() => setPendingJoin(undefined), []);

  const postSignedRequest = useCallback<PostSignedWorkerGroupRequest>(
    (args = {}) => {
      const action = toText(args.action) || 'groups/list';
      const body = asRecord(args.body);
      return postSignedAdminWorkerRequest({
        ...args,
        action,
        body,
        workerUrl,
        signAdminAction: ({ action: signedAction, body: signedBody, workerUrl: signedWorkerUrl }) =>
          buildSignedAdminActionAuth({
            action: signedAction,
            slug: canonicalSessionSlug,
            sessionId: canonicalSessionId,
            body: signedBody,
            workerUrl: signedWorkerUrl,
            context: { account, providerLike: provider, chainId },
          }),
      });
    },
    [account, canonicalSessionId, canonicalSessionSlug, chainId, provider, workerUrl],
  );
  const broadcastGroupsChanged = useCallback(() => {
    suppressOwnGroupsChangedEventRef.current = true;
    try {
      dispatchWorkerGroupsChanged({
        sessionSlug: canonicalSessionSlug,
        sessionId: canonicalSessionId,
      });
    } finally {
      suppressOwnGroupsChangedEventRef.current = false;
    }
  }, [canonicalSessionId, canonicalSessionSlug]);
  const handleGroupsChanged = useCallback(() => {
    setGroupsRevision((revision) => revision + 1);
    broadcastGroupsChanged();
  }, [broadcastGroupsChanged]);
  // A group's own admins run it from its page, as the session's admins may; a Worker before them has none.
  const renderGroupAdminTools = (group: WorkerGroup) =>
    workerOffersGroupAdmins(config) &&
    normalizedAccount &&
    (adminCapabilities.canAdminWorker || isWorkerGroupAdmin(group, normalizedAccount)) ? (
      <WorkerGroupManage key={`${targetKey}\n${group.groupId}`} groupId={group.groupId} label={group.label}>
        <AdminWorkerGroupsPanel
          canAdminWorker={true}
          groupId={group.groupId}
          sessionId={canonicalSessionId}
          sessionConfig={sessionConfig}
          sessionName={activeSessionName}
          sessionSlug={canonicalSessionSlug}
          workerUrl={workerUrl}
          workerAuthContext={{ account, providerLike: provider, chainId }}
          workerToken={workerToken}
          postSignedRequest={postSignedRequest}
          autoLoad={true}
          title={tr('Manage {label}', { label: group.label })}
          description={tr('Edit the group, its members and its admins.')}
          onGroupsChanged={handleGroupsChanged}
        />
      </WorkerGroupManage>
    ) : null;

  if (!hasExactWorkerProfile) {
    if (createOnly) {
      return (
        <WorkerGroupCreateMessage sessionName={activeSessionName} sessionSlug={canonicalSessionSlug}>
          {tr('Groups can’t be created here because this session’s settings could not be read.')}
        </WorkerGroupCreateMessage>
      );
    }
    return (
      <div className={styles.workerGroupNotice}>
        {tr('Groups can’t be shown because this session’s settings could not be read.')}
      </div>
    );
  }

  if (!workerUrl) {
    if (createOnly) {
      return (
        <WorkerGroupCreateMessage sessionName={activeSessionName} sessionSlug={canonicalSessionSlug}>
          {tr('Group creation is unavailable because this session does not have a configured worker.')}
        </WorkerGroupCreateMessage>
      );
    }
    return (
      <div className={styles.workerGroupNotice}>{tr('This session does not have a configured Cloudflare worker.')}</div>
    );
  }

  const shouldUseParticipantCreate =
    participantGroupCreationEnabled &&
    (preserveSignedOutParticipantDraft || !normalizedAccount || !adminCapabilities.canAdminWorker);
  const renderCreatePanel = () => {
    if (shouldUseParticipantCreate) {
      return (
        <WorkerParticipantGroupCreatePanel
          key={`worker-participant-create:${canonicalSessionId}:${canonicalSessionSlug}:${workerUrl}`}
          sessionId={canonicalSessionId}
          sessionConfig={sessionConfig}
          sessionName={activeSessionName}
          participantAddress={normalizedAccount}
          sessionSlug={canonicalSessionSlug}
          workerToken={workerToken}
          workerUrl={workerUrl}
          authenticationRequired={!normalizedAccount || !workerToken}
          authenticationBusy={!!normalizedAccount && authStatus === 'loading'}
          onRequestAuthentication={requestActionAuthentication}
          onGroupsChanged={handleGroupsChanged}
        />
      );
    }
    if (adminCapabilities.canAdminWorker) {
      return (
        <AdminWorkerGroupsPanel
          key={`worker-admin-groups:${targetKey}`}
          canAdminWorker={true}
          sessionId={canonicalSessionId}
          sessionConfig={sessionConfig}
          sessionName={activeSessionName}
          sessionSlug={canonicalSessionSlug}
          workerUrl={workerUrl}
          workerAuthContext={{ account, providerLike: provider, chainId }}
          workerToken={workerToken}
          postSignedRequest={postSignedRequest}
          autoLoad={!createOnly}
          createOnly={createOnly}
          onGroupsChanged={handleGroupsChanged}
        />
      );
    }
    if (!normalizedAccount) {
      return (
        <WorkerGroupCreateMessage
          actionLabel={tr('Sign in')}
          onAction={requestActionAuthentication}
          sessionName={activeSessionName}
          sessionSlug={canonicalSessionSlug}
          testId="ce-session-worker-groups-login"
        >
          {tr('Sign in to verify permission to create a group in this session.')}
        </WorkerGroupCreateMessage>
      );
    }
    if (canAttemptWorkerAdmin) {
      return (
        <AdminWorkerGroupsPanel
          key={`worker-admin-groups:${targetKey}`}
          canAdminWorker={true}
          sessionId={canonicalSessionId}
          sessionConfig={sessionConfig}
          sessionName={activeSessionName}
          sessionSlug={canonicalSessionSlug}
          workerUrl={workerUrl}
          workerAuthContext={{ account, providerLike: provider, chainId }}
          workerToken={workerToken}
          postSignedRequest={postSignedRequest}
          autoLoad={!createOnly}
          createOnly={createOnly}
          onGroupsChanged={handleGroupsChanged}
        />
      );
    }
    return (
      <WorkerGroupCreateMessage sessionName={activeSessionName} sessionSlug={canonicalSessionSlug}>
        {tr('Only the configured session admin can create groups.')}
      </WorkerGroupCreateMessage>
    );
  };

  if (!authenticateOnRender && !workerToken && !allowAnonymousGroupDiscovery) {
    return (
      <div className={styles.workerGroupNotice}>
        <span>{authError || tr('Join to sign in and view this linked group.')}</span>
        <button
          type="button"
          className={styles.agentPrimaryButton}
          disabled={authStatus === 'loading'}
          onClick={() => requestJoinAuthentication(groupIdFilter)}
        >
          {authStatus === 'loading' ? tr('Signing in…') : tr('Join')}
        </button>
      </div>
    );
  }

  if (!normalizedAccount && !allowAnonymousGroupDiscovery) {
    if (createOnly) return <div data-testid="ce-session-worker-groups-native">{renderCreatePanel()}</div>;
    return (
      <div className={styles.workerGroupNotice} data-testid="ce-session-worker-groups-login">
        <span>{tr('Sign in to view or join this session’s groups.')}</span>
        <button type="button" className={styles.agentPrimaryButton} onClick={requestActionAuthentication}>
          {tr('Sign in')}
        </button>
      </div>
    );
  }

  if (createOnly) {
    return (
      <div className={styles.workerGroupsPanel} data-testid="ce-session-worker-groups-native">
        {authStatus === 'loading' ? (
          <div className={styles.workerGroupNotice}>{tr('Authenticating with the session…')}</div>
        ) : null}
        {authError ? (
          <div className={styles.workerGroupNotice}>
            <span>{authError}</span>
            <button type="button" className={styles.agentSecondaryButton} onClick={() => void authenticate()}>
              {tr('Retry')}
            </button>
          </div>
        ) : null}
        {renderCreatePanel()}
      </div>
    );
  }

  return (
    <div className={styles.workerGroupsPanel} data-testid="ce-session-worker-groups-native">
      {authStatus === 'loading' ? (
        <div className={styles.workerGroupNotice}>{tr('Authenticating with the session…')}</div>
      ) : null}
      {authError ? (
        <div className={styles.workerGroupNotice}>
          <span>{authError}</span>
          <button type="button" className={styles.agentSecondaryButton} onClick={() => void authenticate()}>
            {tr('Retry')}
          </button>
        </div>
      ) : null}
      {(rememberedGroups.length && !canRenderMemberships) || authStatus === 'signIn' ? (
        <div className={styles.workerGroupNotice} data-testid="ce-session-worker-groups-sign-in">
          {rememberedGroups.length && !canRenderMemberships ? (
            <div data-testid="ce-session-worker-groups-remembered">
              {tr('Your groups, remembered in this browser.')}
              <ul>
                {rememberedGroups.map(({ groupId, label }) => (
                  <li key={groupId}>{label}</li>
                ))}
              </ul>
            </div>
          ) : (
            <span>{tr('Sign in to view or join this session’s groups.')}</span>
          )}
          {authStatus === 'signIn' ? (
            <button type="button" className={styles.agentPrimaryButton} onClick={() => void authenticate()}>
              {tr('Sign in')}
            </button>
          ) : null}
        </div>
      ) : null}
      {canRenderMemberships ? (
        <WorkerGroupMembershipPanel
          key={`worker-memberships:${targetKey}`}
          canReadGroups={true}
          allowAnonymousGroupDiscovery={allowAnonymousGroupDiscovery}
          workerUrl={workerUrl}
          workerToken={workerToken}
          sessionConfig={sessionConfig}
          sessionId={canonicalSessionId}
          sessionSlug={canonicalSessionSlug}
          sessionName={activeSessionName}
          refreshNonce={groupsRevision + refreshNonce}
          refreshControlTarget={refreshControlTarget}
          selectedGroupId={selectedGroupId}
          groupIdFilter={groupIdFilter}
          inlineDetails={inlineDetails}
          requestedGroupId={requestedGroupId}
          onRequestedGroupHandled={onRequestedGroupHandled}
          showDescriptions={showGroupDescriptions}
          showListHeader={showMembershipListHeader}
          showEmptyState={showEmptyState}
          showLoadingState={showLoadingState}
          membershipsOnly={membershipsOnly}
          participantAddress={normalizedAccount}
          onSignIn={requestJoinAuthentication}
          joinAfterSignInGroupId={pendingJoin?.targetKey === targetKey ? pendingJoin.groupId : ''}
          joinAfterSignInToken={pendingJoin?.targetKey === targetKey ? pendingJoin.token : ''}
          onJoinAfterSignInHandled={clearPendingJoin}
          onGroupsChanged={broadcastGroupsChanged}
          renderGroupAdminTools={renderGroupAdminTools}
        />
      ) : null}
      {showCreate ? <div ref={createPanelRef}>{renderCreatePanel()}</div> : null}
    </div>
  );
};

export default WorkerSessionGroupsPanel;
