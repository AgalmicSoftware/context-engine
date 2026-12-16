import { clearWorkerGroupAutoJoinCancellation } from '../../domains/worker/workerGroupAutoJoinPreference';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { createPortal } from 'react-dom';
import { faInfinity, faLink, faQuestionCircle, faSyncAlt, faUser } from '@fortawesome/free-solid-svg-icons';
import { readWorkerGroupMemberCeiling } from '@ce-shared/workerGroupJoin.mjs';
import type { AgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import { toSafeLinkHref } from '../../utilities/arweave/arweaveUrls.js';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext.js';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery.js';
import { copyText } from '../../utilities/ui/copyText';
import { getShortenedAddress } from '../../utilities/ui/displayHelpers.js';
import { buildPublicRoute } from '../../utilities/ui/publicUrl.js';
import { withCurrentWorkerHint } from '../../utilities/ui/currentWorkerHint';
import { buildWorkerGroupsPath, buildWorkerSessionPath } from '../../utilities/worker/workerGroupRoutes.js';
import { normalizeWorkerUrl } from '../../utilities/worker/workerUrl.js';
import { rememberGroups } from '../../utilities/worker/rememberedGroups';
import {
  joinWorkerGroup,
  leaveWorkerGroup,
  loadPublicWorkerGroups,
  loadWorkerGroupMembers,
  loadWorkerGroupOverview,
  isWorkerGroupJoinable,
  workerGroupJoinHasEnded,
  workerGroupMembersMayLeave,
  workerGroupNeedsSecret,
  type WorkerGroup,
  type WorkerGroupMember,
  type WorkerGroupOverview,
} from '../../domains/worker/workerGroupPorts';
import WorkerGroupImage from '../Shared/WorkerGroupImage';
import CETooltip from '../Shared/CETooltip';
import WorkerGroupRemovalAuthHelp, { WORKER_GROUP_REMOVAL_AUTH_LABELS } from '../Shared/WorkerGroupRemovalAuthHelp';
import sbtPageStyles from '../SBTs/SBTPage.module.scss';
import SbtPageRelevantInfo from '../SBTs/SbtPageRelevantInfo';
import sbtsPageStyles from '../SBTs/SBTsPage.module.scss';
import WorkerGroupAutoJoinLink from './WorkerGroupAutoJoinLink';
import WorkerGroupCard from './WorkerGroupCard';
import WorkerGroupCategories from './WorkerGroupCategories';
import { groupWorkerGroupsByCategory } from './workerGroupCategoryOrder';
import WorkerGroupsLoading from './WorkerGroupsLoading';
import WorkerGroupMembersModal, { workerGroupPrincipalIdentity } from './WorkerGroupMembersModal';
import { resolveWorkerGroupJoinWindowDisplay } from './workerGroupDisplayHelpers';
import { reconcileConfirmedWorkerGroupMembership } from './workerGroupMembershipProjection';
import { useWorkerGroupMembershipMutations } from './useWorkerGroupMembershipMutations';
import { workerGroupJoinErrorMessage } from '../../domains/worker/workerGroupBusy';
import { WORKER_GROUP_JOIN_LABELS } from '../Shared/WorkerGroupJoinChoiceHelp';
import WorkerGroupCodeField, { WORKER_GROUP_INVITE_NEEDED } from './WorkerGroupCodeField';
import {
  buildWorkerGroupMembershipIdentity,
  projectWorkerGroupMembership,
  projectWorkerGroupMemberships,
} from '../../domains/membership/membershipProjection';
import styles from './OnePageSession.module.scss';
import { useSessionNames } from '../../utilities/session/useSessionNames';
import { sessionNameLabels } from '../../utilities/session/sessionNames';
import { tr } from '../../utilities/i18n/translate';

export type WorkerGroupMembershipPanelProps = {
  envelope?: AgentClientLoginEnvelope;
  workerUrl?: string;
  workerToken?: string;
  canReadGroups?: boolean;
  refreshNonce?: number;
  refreshControlTarget?: HTMLElement | null;
  fetchImpl?: typeof fetch;
  participantAddress?: string;
  sessionConfig?: unknown;
  sessionId?: string;
  sessionSlug?: string;
  sessionName?: string;
  allowAnonymousGroupDiscovery?: boolean;
  /** Sign in for a Join, with the invite link or password typed for it. */
  onSignIn?: (groupId?: string, token?: string) => void;
  joinAfterSignInGroupId?: string;
  joinAfterSignInToken?: string;
  onJoinAfterSignInHandled?: () => void;
  onGroupsChanged?: () => void;
  selectedGroupId?: string;
  groupIdFilter?: string;
  inlineDetails?: boolean;
  /** With inlineDetails, a group a link asked to open: its page opens once the list shows it. */
  requestedGroupId?: string;
  /** The person went elsewhere in the list, so the request no longer applies. */
  onRequestedGroupHandled?: () => void;
  showDescriptions?: boolean;
  showListHeader?: boolean;
  showEmptyState?: boolean;
  showLoadingState?: boolean;
  membershipsOnly?: boolean;
  /** Shown under a group's page: tools for those who run that group, or nothing. */
  renderGroupAdminTools?: (group: WorkerGroup) => React.ReactNode;
};

const emptyOverview: WorkerGroupOverview = { groups: [], memberships: [] };
type WorkerGroupViewState = {
  targetKey: string;
  overview: WorkerGroupOverview;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
};

type WorkerGroupMemberListState = {
  targetKey: string;
  groupId: string;
  isOpen: boolean;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
  members: WorkerGroupMember[];
  memberCount?: number;
  nextCursor: string;
};

const emptyViewState = (targetKey: string): WorkerGroupViewState => ({
  targetKey,
  overview: emptyOverview,
  status: 'idle',
  error: '',
});

const emptyMemberListState = (targetKey: string, groupId = ''): WorkerGroupMemberListState => ({
  targetKey,
  groupId,
  isOpen: false,
  status: 'idle',
  error: '',
  members: [],
  nextCursor: '',
});

// Pages of only departed members read in one go before "Load more" takes over.
const MEMBER_PAGES_SKIPPED_MAX = 20;

const WorkerGroupMemberCountHelp = () => {
  const id = `worker-group-member-count-${React.useId().replace(/:/g, '')}`;
  return (
    <>
      <button
        type="button"
        id={id}
        className={styles.workerGroupDetailInfoButton}
        data-ce-control-appearance="frameless"
        aria-label={tr('About the member count')}
        onClick={(event) => event.currentTarget.focus()}
      >
        <FontAwesomeIcon icon={faQuestionCircle} />
      </button>
      <CETooltip target={id} placement="top" trigger="hover focus" autohide={false}>
        {tr('Sign in to see how many have joined.')}
      </CETooltip>
    </>
  );
};

const WorkerGroupBackControl = ({
  onBack,
  sessionSlug,
  workerUrl,
}: {
  onBack?: () => void;
  sessionSlug: string;
  workerUrl: string;
}) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (onBack) buttonRef.current?.focus();
  }, [onBack]);
  return onBack ? (
    <button ref={buttonRef} type="button" className={sbtPageStyles.backButton} onClick={onBack}>
      {tr('← Back to Groups')}
    </button>
  ) : (
    <a data-app-link className={sbtPageStyles.backButton} href={buildWorkerGroupsPath({ sessionSlug, workerUrl })}>
      {tr('← Back to Groups')}
    </a>
  );
};

type WorkerGroupDetailViewProps = {
  canViewMembers: boolean;
  children: React.ReactNode;
  copyGroupLink: (groupId: string) => Promise<void>;
  fetchImpl: typeof fetch;
  group: WorkerGroup;
  isActive: boolean;
  memberListState: WorkerGroupMemberListState;
  memberCount?: number;
  onCloseMembers: () => void;
  onLoadMoreMembers: () => void;
  onOpenMembers: () => void;
  onBack?: () => void;
  /** Shown inside the session's own page, whose session links then load it afresh. */
  inline?: boolean;
  /** Names people set in this session, by lowercased address. */
  nameLabels: Record<string, string>;
  sessionConfig: unknown;
  sessionName: string;
  sessionSlug: string;
  workerToken: string;
  workerUrl: string;
  adminTools?: React.ReactNode;
};

const WorkerGroupDetailView = ({
  canViewMembers,
  children,
  copyGroupLink,
  fetchImpl,
  group,
  isActive,
  memberListState,
  memberCount,
  onCloseMembers,
  onLoadMoreMembers,
  onOpenMembers,
  onBack,
  inline = false,
  nameLabels,
  sessionName,
  sessionConfig,
  sessionSlug,
  workerToken,
  workerUrl,
  adminTools,
}: WorkerGroupDetailViewProps) => {
  const sessionLabel = sessionName && sessionName !== sessionSlug ? `${sessionName} (${sessionSlug})` : sessionSlug;
  const moreInfoId = `worker-group-more-info-${React.useId().replace(/:/g, '')}`;
  const safeGroupId = group.groupId.replace(/[^a-zA-Z0-9_-]/g, '-');
  const titleId = `worker-group-detail-${safeGroupId}-title`;
  const descriptionId = group.description ? `worker-group-detail-${safeGroupId}-description` : undefined;
  const documentURLs = (group.documentURLs || [])
    .map((url) => toSafeLinkHref(url, { contextLabel: 'worker_group_document' }))
    .filter(Boolean);
  const [joinWindowNowMs, setJoinWindowNowMs] = useState(() => Date.now());
  const joinWindow = resolveWorkerGroupJoinWindowDisplay({
    joinEndsAt: group.joinEndsAt,
    nowMs: joinWindowNowMs,
  });
  const hasVisibleMemberCount = Number.isSafeInteger(memberCount) && Number(memberCount) >= 0;
  const hasRelevantInfo = documentURLs.length > 0 || Boolean(group.tags?.length);
  // Joins stop at the session's most members in a group, where it sets one, whatever the group's own limit says.
  const memberCeiling = readWorkerGroupMemberCeiling(sessionConfig);
  const ownLimit = group.memberLimit || 0;
  // 0 where neither sets one: nothing caps the group.
  const memberLimitDisplay = ownLimit && memberCeiling ? Math.min(ownLimit, memberCeiling) : ownLimit || memberCeiling;

  useEffect(() => {
    setJoinWindowNowMs(Date.now());
    const endMs = Date.parse(String(group.joinEndsAt || ''));
    if (!Number.isFinite(endMs) || endMs <= Date.now()) return undefined;
    const timer = window.setInterval(() => {
      const nextNowMs = Date.now();
      setJoinWindowNowMs(nextNowMs);
      if (nextNowMs >= endMs) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [group.joinEndsAt]);

  return (
    <div className={`${sbtPageStyles.sbtPage} ${styles.workerGroupDetailPage}`} data-testid="ce-worker-group-detail">
      <WorkerGroupBackControl onBack={onBack} sessionSlug={sessionSlug} workerUrl={workerUrl} />
      <article
        className={`${sbtPageStyles.sbtInfo} ${styles.workerGroupDetailCard}`}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className={`${sbtPageStyles.leftColumn} ${styles.workerGroupDetailIdentity}`}>
          <div className={`${sbtPageStyles.bookmarkIcon} ${styles.workerGroupDetailToolbar}`}>
            <span className={styles.workerGroupDetailStatus}>
              <span
                className={`${styles.workerGroupDetailStatusDot} ${
                  isActive ? styles.workerGroupDetailStatusDotOpen : styles.workerGroupDetailStatusDotClosed
                }`}
                aria-hidden="true"
              />
              {isActive ? tr('Joining open') : tr('Joining closed')}
            </span>
            <button
              type="button"
              className={sbtPageStyles.copyButton}
              onClick={() => void copyGroupLink(group.groupId)}
              aria-label={tr('Copy {groupLabel} group link', { groupLabel: group.label })}
              title={tr('Copy group link')}
            >
              <FontAwesomeIcon icon={faLink} />
            </button>
          </div>
          <div className={`${sbtPageStyles.image} ${styles.workerGroupDetailImage}`}>
            <div className={sbtPageStyles.imageWrapper}>
              {group.imageUrl ? (
                <WorkerGroupImage
                  src={group.imageUrl}
                  alt={group.label}
                  fetchImpl={fetchImpl}
                  sessionConfig={sessionConfig}
                  sessionSlug={sessionSlug}
                  testId="ce-worker-group-detail-image"
                  workerToken={workerToken}
                  workerUrl={workerUrl}
                />
              ) : (
                <div className={styles.workerGroupDetailImagePlaceholder} aria-hidden="true" />
              )}
            </div>
          </div>
          <div className={`${sbtPageStyles.description} ${styles.workerGroupDetailDescription}`}>
            <h1 id={titleId}>{group.label}</h1>
            {group.description ? <p id={descriptionId}>{group.description}</p> : null}
          </div>
        </div>
        <div className={`${sbtPageStyles.rightColumn} ${styles.workerGroupDetailContent}`}>
          <section className={sbtPageStyles.statsSection}>
            <h2 className={`${sbtPageStyles.sectionHeader} ${styles.workerGroupDetailStaticHeader}`}>{tr('STATS')}</h2>
            <div className={sbtPageStyles.stats}>
              {hasVisibleMemberCount || !workerToken ? (
                <p data-testid="ce-worker-group-member-count">
                  <span className={sbtPageStyles.label}>{tr('Members:')}</span>
                  <span>
                    {hasVisibleMemberCount ? memberCount : '–'}
                    {memberLimitDisplay ? ` / ${memberLimitDisplay}` : ''}
                  </span>
                  {/* The Worker counts members only for those signed in to the session. */}
                  {hasVisibleMemberCount ? null : <WorkerGroupMemberCountHelp />}
                  {canViewMembers ? (
                    <button
                      type="button"
                      onClick={onOpenMembers}
                      className={sbtPageStyles.expandButton}
                      aria-label={tr('View {groupLabel} members', { groupLabel: group.label })}
                    >
                      <FontAwesomeIcon icon={faUser} />
                    </button>
                  ) : null}
                </p>
              ) : (
                <p>
                  {/* A limit is shown only where the Worker reports one. */}
                  {memberLimitDisplay ? (
                    <>
                      <span className={sbtPageStyles.label}>{tr('Member limit:')}</span>
                      <span>{memberLimitDisplay}</span>
                    </>
                  ) : null}
                  {canViewMembers ? (
                    <button
                      type="button"
                      onClick={onOpenMembers}
                      className={sbtPageStyles.expandButton}
                      aria-label={tr('View {groupLabel} members', { groupLabel: group.label })}
                    >
                      <FontAwesomeIcon icon={faUser} />
                    </button>
                  ) : null}
                </p>
              )}
              <p>
                <span className={sbtPageStyles.label}>
                  {joinWindow.status === 'expired' ? tr('Joining expired:') : tr('Joining ends:')}
                </span>
                {joinWindow.status === 'never' ? (
                  <span>
                    <FontAwesomeIcon icon={faInfinity} /> {tr('Never')}
                  </span>
                ) : joinWindow.status === 'active' ? (
                  <time dateTime={group.joinEndsAt} title={joinWindow.fullDateText}>
                    {joinWindow.countdownText}
                  </time>
                ) : (
                  <time dateTime={group.joinEndsAt}>{joinWindow.fullDateText}</time>
                )}
              </p>
              <p>
                <span className={sbtPageStyles.label}>{tr('Join policy:')}</span>
                <span>{WORKER_GROUP_JOIN_LABELS[group.joinMode]}</span>
              </p>
              {group.memberVisibility !== 'session' && (
                // The visibility line below names the session only for session-wide groups; every group's page
                // links to its session.
                <p data-testid="ce-worker-group-session">
                  <span className={sbtPageStyles.label}>{tr('Session:')}</span>
                  <a
                    data-app-link={inline ? undefined : true}
                    className={styles.workerGroupSessionLink}
                    href={buildWorkerSessionPath({ sessionSlug, workerUrl })}
                    data-testid="ce-worker-group-session-link"
                  >
                    {sessionLabel}
                  </a>
                </p>
              )}
              <p className={styles.workerGroupVisibility} data-testid="ce-worker-group-member-visibility">
                <span className={sbtPageStyles.label}>{tr('Member visibility:')}</span>
                <span>
                  {group.memberVisibility === 'session' ? (
                    <>
                      {tr('Session:')}{' '}
                      <a
                        data-app-link={inline ? undefined : true}
                        className={styles.workerGroupSessionLink}
                        href={buildWorkerSessionPath({ sessionSlug, workerUrl })}
                        data-testid="ce-worker-group-session-link"
                      >
                        {sessionLabel}
                      </a>
                    </>
                  ) : group.memberVisibility === 'admin_only' ? (
                    tr('admin only')
                  ) : (
                    tr('members')
                  )}
                </span>
              </p>
              <p data-testid="ce-worker-group-removal-auth">
                <span className={sbtPageStyles.label}>{tr('Who can remove members:')}</span>
                <span>{WORKER_GROUP_REMOVAL_AUTH_LABELS[group.removalAuth || 'both']}</span>
                <WorkerGroupRemovalAuthHelp removalAuth={group.removalAuth || 'both'} />
              </p>
              {group.adminAddresses?.length ? (
                <p data-testid="ce-worker-group-admins">
                  <span className={sbtPageStyles.label}>
                    {group.adminAddresses.length > 1 ? tr('Admins:') : tr('Admin:')}
                  </span>
                  <span>
                    {group.adminAddresses.map((adminAddress, index) => (
                      <React.Fragment key={adminAddress}>
                        {index ? ', ' : null}
                        <a
                          href={withCurrentWorkerHint(
                            buildPublicRoute(`/u/${adminAddress}?session=${encodeURIComponent(sessionSlug)}`),
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.workerGroupDetailAddress}
                          title={adminAddress}
                          aria-label={tr('View admin profile {address}', { address: adminAddress })}
                        >
                          {nameLabels[adminAddress.toLowerCase()] || getShortenedAddress(adminAddress, false)}
                        </a>
                      </React.Fragment>
                    ))}
                  </span>
                </p>
              ) : null}
            </div>
          </section>
          <section
            className={`${sbtPageStyles.actionsSection} ${styles.workerGroupDetailActionsSection}`}
            aria-label={tr('Group actions')}
          >
            <h2
              className={`${sbtPageStyles.sectionHeader} ${styles.workerGroupDetailStaticHeader} ${styles.workerGroupDetailActionsHeading}`}
            >
              {tr('ACTIONS')}
            </h2>
            <div className={styles.workerGroupDetailActions}>{children}</div>
          </section>
          {hasRelevantInfo ? (
            <section className={`${sbtPageStyles.moreDetailsSection} ${styles.workerGroupDetailMoreSection}`}>
              <div className={styles.workerGroupDetailMoreHeader}>
                <h2 className={`${sbtPageStyles.sectionHeader} ${styles.workerGroupDetailStaticHeader}`}>
                  {tr('MORE')}
                </h2>
                <button
                  type="button"
                  id={moreInfoId}
                  className={styles.workerGroupDetailInfoButton}
                  data-ce-control-appearance="frameless"
                  aria-label={tr('About group documents and tags')}
                  onClick={(event) => event.currentTarget.focus()}
                >
                  <FontAwesomeIcon icon={faQuestionCircle} />
                </button>
                <CETooltip target={moreInfoId} placement="top" trigger="hover focus" autohide={false}>
                  {tr('Relevant documents and tags for this group.')}
                </CETooltip>
              </div>
              <SbtPageRelevantInfo
                sessionSlug={sessionSlug}
                compact
                documentIDHashes={[]}
                documentURLs={documentURLs}
                documentUrlsArePublic={true}
                introText={null}
                onOpenEncryptedDoc={() => undefined}
                shouldRenderDocumentIdHashes={false}
                shouldRenderDocumentUrls={documentURLs.length > 0}
                shouldRenderTags={Boolean(group.tags?.length)}
                tags={group.tags || []}
              />
            </section>
          ) : null}
        </div>
      </article>
      {adminTools}
      <WorkerGroupMembersModal
        error={memberListState.error}
        group={group}
        isOpen={memberListState.isOpen}
        memberCount={memberListState.memberCount ?? memberCount}
        members={memberListState.members}
        nextCursor={memberListState.nextCursor}
        onClose={onCloseMembers}
        onLoadMore={onLoadMoreMembers}
        nameLabels={nameLabels}
        sessionSlug={sessionSlug}
        status={memberListState.status}
      />
    </div>
  );
};

const WorkerGroupMembershipPanel = ({
  envelope,
  workerUrl: workerUrlProp,
  workerToken: workerTokenProp,
  canReadGroups: canReadGroupsProp,
  refreshNonce = 0,
  refreshControlTarget,
  fetchImpl = fetch,
  participantAddress = '',
  sessionConfig = null,
  sessionId: sessionIdProp = '',
  sessionSlug: sessionSlugProp = '',
  sessionName = '',
  allowAnonymousGroupDiscovery = false,
  onSignIn,
  joinAfterSignInGroupId = '',
  joinAfterSignInToken = '',
  onJoinAfterSignInHandled,
  onGroupsChanged,
  selectedGroupId: selectedGroupIdProp = '',
  groupIdFilter: groupIdFilterProp = '',
  inlineDetails = false,
  requestedGroupId = '',
  onRequestedGroupHandled,
  showDescriptions = true,
  showListHeader = true,
  showEmptyState = true,
  showLoadingState = true,
  membershipsOnly = false,
  renderGroupAdminTools,
}: WorkerGroupMembershipPanelProps) => {
  const canReadGroups = canReadGroupsProp ?? envelope?.capabilities?.readGroups === true;
  const workerUrl = normalizeWorkerUrl(workerUrlProp || envelope?.workerUrl || '');
  const workerToken = workerTokenProp || envelope?.workerCredential?.token || '';
  const sessionId = normalizeWorkerCanonicalSessionIdHex(sessionIdProp || envelope?.sessionId || '');
  const sessionSlug = canonicalizeSessionSlug(sessionSlugProp || envelope?.sessionSlug || '');
  const address = String(participantAddress || envelope?.address || '').trim();
  const sessionNames = useSessionNames({ sessionSlug, sessionConfig, account: address });
  const nameLabels = useMemo(() => sessionNameLabels(sessionNames.names), [sessionNames.names]);
  const groupIdFilter = String(groupIdFilterProp || '').trim();
  const navigationKey = `${sessionId}\n${sessionSlug}\n${workerUrl}\n${groupIdFilter}`;
  const [inlineSelection, setInlineSelection] = useState({ navigationKey, groupId: '' });
  // Kept here, not in the list, so coming back from a group's page finds its category still open.
  const [openCategoryKeys, setOpenCategoryKeys] = useState<string[]>([]);
  const inlineGroupCategoryKeyRef = useRef<string | null>(null);
  const toggleCategory = useCallback(
    (key: string) =>
      setOpenCategoryKeys((keys) => (keys.includes(key) ? keys.filter((open) => open !== key) : [...keys, key])),
    [],
  );
  const inlineGroupId = inlineDetails && inlineSelection.navigationKey === navigationKey ? inlineSelection.groupId : '';
  const selectedGroupId = String(selectedGroupIdProp || '').trim() || inlineGroupId;
  const panelRef = useRef<HTMLElement>(null);
  const handledSignInJoinRef = useRef('');
  const returnFocusRef = useRef<{ navigationKey: string; groupId: string } | null>(null);
  useEffect(() => {
    setInlineSelection({ navigationKey, groupId: '' });
    returnFocusRef.current = null;
  }, [navigationKey]);
  const closeInlineDetails = useCallback(() => {
    onRequestedGroupHandled?.();
    returnFocusRef.current = { navigationKey, groupId: inlineGroupId };
    setInlineSelection({ navigationKey, groupId: '' });
    // Back on a phone after the page was opened wide, the group's category opens so the focus can land on it.
    const tag = inlineGroupCategoryKeyRef.current;
    if (tag !== null) setOpenCategoryKeys((keys) => (keys.includes(tag) ? keys : [...keys, tag]));
  }, [inlineGroupId, navigationKey, onRequestedGroupHandled]);
  const anonymousDiscoveryActive = allowAnonymousGroupDiscovery && !workerToken;
  const targetKey = `${sessionId}\n${sessionSlug}\n${workerUrl}\n${workerToken}\n${anonymousDiscoveryActive ? 'public' : 'private'}`;
  const targetKeyRef = useRef(targetKey);
  targetKeyRef.current = targetKey;
  const requestIdRef = useRef(0);
  const memberListRequestIdRef = useRef(0);
  const [viewState, setViewState] = useState<WorkerGroupViewState>(() => emptyViewState(targetKey));
  const [memberListState, setMemberListState] = useState<WorkerGroupMemberListState>(() =>
    emptyMemberListState(targetKey),
  );
  const { membershipActions, beginMembershipMutation, finishMembershipMutation, isMembershipMutationCurrent } =
    useWorkerGroupMembershipMutations(targetKey);
  const [membershipStatusState, setMembershipStatusState] = useState({ targetKey, status: '' });
  const [shareState, setShareState] = useState({ targetKey, status: '' });
  // A failed join shows beside that group's Join, where the person is looking, not at the top of the list.
  const [joinProblemState, setJoinProblemState] = useState({ targetKey, groupId: '', message: '' });
  const activeViewState = viewState.targetKey === targetKey ? viewState : emptyViewState(targetKey);
  const overview = activeViewState.overview;
  const status = activeViewState.status;
  useEffect(() => {
    const restore = returnFocusRef.current;
    if (selectedGroupId || restore?.navigationKey !== navigationKey) return;
    const card = Array.from(panelRef.current?.querySelectorAll('article') || []).find(
      (element) => element.id === `group-${encodeURIComponent(restore.groupId)}`,
    );
    const button = card?.querySelector<HTMLButtonElement>('button[data-group-details]');
    if (button) {
      button.focus();
      returnFocusRef.current = null;
    }
  }, [navigationKey, selectedGroupId, status]);
  const error = activeViewState.error;
  const membershipStatus = membershipStatusState.targetKey === targetKey ? membershipStatusState.status : '';
  const shareStatus = shareState.targetKey === targetKey ? shareState.status : '';
  const joinProblemFor = (groupId: string) =>
    joinProblemState.targetKey === targetKey && joinProblemState.groupId === groupId ? joinProblemState.message : '';
  const activeMemberListState =
    memberListState.targetKey === targetKey ? memberListState : emptyMemberListState(targetKey, selectedGroupId);

  const reload = useCallback(async () => {
    const requestTargetKey = targetKey;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    if (!canReadGroups || !workerUrl || (!workerToken && !anonymousDiscoveryActive) || !sessionId || !sessionSlug) {
      setViewState(emptyViewState(requestTargetKey));
      return;
    }
    setViewState((current) => {
      const base = current.targetKey === requestTargetKey ? current : emptyViewState(requestTargetKey);
      return {
        ...base,
        status: 'loading',
        error: '',
      };
    });
    try {
      const next = anonymousDiscoveryActive
        ? {
            groups: await loadPublicWorkerGroups({
              workerUrl,
              sessionId,
              sessionSlug,
              fetchImpl,
            }),
            memberships: [],
          }
        : await loadWorkerGroupOverview({
            workerUrl,
            credentialToken: workerToken,
            sessionId,
            sessionSlug,
            fetchImpl,
          });
      if (targetKeyRef.current !== requestTargetKey || requestIdRef.current !== requestId) return;
      setViewState({
        targetKey: requestTargetKey,
        overview: next,
        status: 'ready',
        error: '',
      });
    } catch (loadError) {
      if (targetKeyRef.current !== requestTargetKey || requestIdRef.current !== requestId) return;
      setViewState((current) => {
        const base = current.targetKey === requestTargetKey ? current : emptyViewState(requestTargetKey);
        return {
          ...base,
          status: 'error',
          error: loadError instanceof Error ? loadError.message : 'worker_group_load_failed',
        };
      });
    }
  }, [anonymousDiscoveryActive, canReadGroups, fetchImpl, sessionId, sessionSlug, targetKey, workerToken, workerUrl]);

  useEffect(() => {
    setMembershipStatusState({ targetKey, status: '' });
    setShareState({ targetKey, status: '' });
    setMemberListState(emptyMemberListState(targetKey, selectedGroupId));
    void reload();
    return () => {
      requestIdRef.current += 1;
      memberListRequestIdRef.current += 1;
    };
  }, [refreshNonce, reload, selectedGroupId, targetKey]);

  // What a sign-in loads, joins and leaves included, is what the page shows after the next page load.
  useEffect(() => {
    if (status === 'ready' && workerToken)
      rememberGroups(
        address,
        { sessionId, sessionSlug },
        overview.memberships.map(({ group }) => group),
      );
  }, [address, overview, sessionId, sessionSlug, status, workerToken]);

  const membershipIdentityKeys = useMemo(
    () => new Set(projectWorkerGroupMemberships(overview.memberships, sessionSlug).map(({ identity }) => identity.key)),
    [overview.memberships, sessionSlug],
  );
  const availableGroups = overview.groups.filter(
    (group) =>
      !membershipIdentityKeys.has(
        buildWorkerGroupMembershipIdentity({ groupId: group.groupId, sessionSlug: group.sessionSlug || sessionSlug })
          .key,
      ),
  );
  // A linked group limits the card list; selectedGroupId is reserved for the full-detail route.
  const displayedMemberships = overview.memberships.filter(
    (membership) => !groupIdFilter || membership.group.groupId === groupIdFilter,
  );
  const displayedAvailableGroups = membershipsOnly
    ? []
    : availableGroups.filter((group) => !groupIdFilter || group.groupId === groupIdFilter);
  // The whole list goes by the groups' tags; a single linked group or someone's own groups stay as cards.
  const categories =
    membershipsOnly || groupIdFilter
      ? []
      : groupWorkerGroupsByCategory([
          ...displayedMemberships.map((membership) => ({ group: membership.group, isMember: true })),
          ...displayedAvailableGroups.map((group) => ({ group, isMember: false })),
        ]);
  const selectedMembershipIdentity = buildWorkerGroupMembershipIdentity({ groupId: selectedGroupId, sessionSlug });
  const selectedMembership = selectedGroupId
    ? overview.memberships.find(
        (membership) =>
          projectWorkerGroupMembership({ membership, sessionSlug })?.identity.key === selectedMembershipIdentity.key,
      )
    : undefined;
  const selectedGroup = selectedMembership?.group || availableGroups.find((group) => group.groupId === selectedGroupId);
  // Checked at each read while the link's request stands, so a group listed only after sign-in opens then.
  const requestedGroupListed =
    inlineDetails &&
    !!requestedGroupId &&
    status === 'ready' &&
    [...displayedMemberships.map(({ group }) => group), ...displayedAvailableGroups].some(
      ({ groupId }) => groupId === requestedGroupId,
    );
  useEffect(() => {
    if (requestedGroupListed) setInlineSelection({ navigationKey, groupId: requestedGroupId });
  }, [navigationKey, requestedGroupId, requestedGroupListed]);
  const canViewSelectedGroupMembers = Boolean(
    workerToken &&
    selectedGroup &&
    (selectedGroup.memberVisibility === 'session' ||
      (selectedGroup.memberVisibility === 'members' && selectedMembership)),
  );

  const loadSelectedGroupMembers = useCallback(
    async ({ cursor = '', append = false }: { cursor?: string; append?: boolean } = {}) => {
      if (!selectedGroup || !canViewSelectedGroupMembers) return;
      const requestTargetKey = targetKey;
      const requestGroupId = selectedGroup.groupId;
      const requestId = memberListRequestIdRef.current + 1;
      memberListRequestIdRef.current = requestId;
      setMemberListState((current) => {
        const base =
          current.targetKey === requestTargetKey && current.groupId === requestGroupId
            ? current
            : emptyMemberListState(requestTargetKey, requestGroupId);
        return {
          ...base,
          isOpen: true,
          status: 'loading',
          error: '',
          ...(append ? {} : { members: [], memberCount: undefined, nextCursor: '' }),
        };
      });
      try {
        const isStale = () => targetKeyRef.current !== requestTargetKey || memberListRequestIdRef.current !== requestId;
        const readPage = (pageCursor?: string) =>
          loadWorkerGroupMembers({
            workerUrl,
            credentialToken: workerToken,
            sessionId,
            sessionSlug,
            groupId: requestGroupId,
            cursor: pageCursor,
            limit: 100,
            fetchImpl,
          });
        let page = await readPage(cursor);
        // A page can hold only people who have left; read on, so "No members found" waits for the list's end.
        for (let skipped = 0; !page.members.length && page.nextCursor && skipped < MEMBER_PAGES_SKIPPED_MAX;) {
          if (isStale()) return;
          skipped += 1;
          page = await readPage(page.nextCursor);
        }
        if (isStale()) return;
        setMemberListState((current) => {
          if (current.targetKey !== requestTargetKey || current.groupId !== requestGroupId) return current;
          const combined = append ? [...current.members, ...page.members] : page.members;
          const uniqueMembers = new Map<string, WorkerGroupMember>();
          combined.forEach((member) => {
            const identity = workerGroupPrincipalIdentity(member);
            if (identity) uniqueMembers.set(`${member.principal?.kind || 'member'}:${identity}`, member);
          });
          return {
            ...current,
            isOpen: true,
            status: 'ready',
            error: '',
            members: [...uniqueMembers.values()],
            memberCount: page.memberCount,
            nextCursor: page.nextCursor,
          };
        });
      } catch (memberListError) {
        if (targetKeyRef.current !== requestTargetKey || memberListRequestIdRef.current !== requestId) {
          return;
        }
        setMemberListState((current) => ({
          ...(current.targetKey === requestTargetKey && current.groupId === requestGroupId
            ? current
            : emptyMemberListState(requestTargetKey, requestGroupId)),
          isOpen: true,
          status: 'error',
          error: memberListError instanceof Error ? memberListError.message : 'worker_group_member_list_failed',
        }));
      }
    },
    [canViewSelectedGroupMembers, fetchImpl, selectedGroup, sessionId, sessionSlug, targetKey, workerToken, workerUrl],
  );

  const handleOpenMembers = () => {
    if (!selectedGroup || !canViewSelectedGroupMembers) return;
    const current =
      activeMemberListState.groupId === selectedGroup.groupId
        ? activeMemberListState
        : emptyMemberListState(targetKey, selectedGroup.groupId);
    setMemberListState({ ...current, isOpen: true });
    if (current.status === 'idle' || current.status === 'error') {
      void loadSelectedGroupMembers();
    }
  };

  const handleCloseMembers = () => {
    setMemberListState((current) => (current.targetKey === targetKey ? { ...current, isOpen: false } : current));
  };

  const handleLoadMoreMembers = () => {
    if (!activeMemberListState.nextCursor || activeMemberListState.status === 'loading') return;
    void loadSelectedGroupMembers({ cursor: activeMemberListState.nextCursor, append: true });
  };
  const applyConfirmedMembership = useCallback(
    ({
      mutationTargetKey,
      group,
      memberCount,
      isMember,
      retainGroup,
    }: {
      mutationTargetKey: string;
      group: WorkerGroup;
      memberCount?: number;
      isMember: boolean;
      retainGroup: boolean;
    }) => {
      setViewState((current) => {
        if (current.targetKey !== mutationTargetKey) return current;
        return {
          ...current,
          overview: reconcileConfirmedWorkerGroupMembership({
            overview: current.overview,
            group,
            memberCount,
            isMember,
            retainGroup,
            sessionSlug,
          }),
          status: 'ready',
          error: '',
        };
      });
    },
    [sessionSlug],
  );
  const handleJoin = useCallback(
    async (group: WorkerGroup, token = '') => {
      const mutationTargetKey = targetKey;
      const mutation = beginMembershipMutation(group.groupId, 'join');
      setMembershipStatusState({ targetKey: mutationTargetKey, status: '' });
      setJoinProblemState({ targetKey: mutationTargetKey, groupId: '', message: '' });
      setViewState((current) => ({
        ...(current.targetKey === mutationTargetKey ? current : emptyViewState(mutationTargetKey)),
        error: '',
      }));
      try {
        // A typed password or claim code becomes a claim code or a signed proof; neither is kept.
        const credentials = token
          ? await import('../../domains/worker/workerGroupSecrets').then(({ buildWorkerGroupJoinCredentials }) =>
              buildWorkerGroupJoinCredentials({ token, sessionId, groupId: group.groupId, address }),
            )
          : null;
        const result = await joinWorkerGroup({
          workerUrl,
          credentialToken: workerToken,
          sessionId,
          sessionSlug,
          groupId: group.groupId,
          fetchImpl,
          ...credentials,
        });
        clearWorkerGroupAutoJoinCancellation({
          workerUrl,
          sessionSlug,
          sessionId,
          groupId: group.groupId,
        });
        if (!isMembershipMutationCurrent(mutation)) return;
        requestIdRef.current += 1;
        setMembershipStatusState({
          targetKey: mutationTargetKey,
          status: tr('Joined {groupLabel}.', { groupLabel: group.label }),
        });
        memberListRequestIdRef.current += 1;
        setMemberListState(emptyMemberListState(mutationTargetKey, group.groupId));
        const resultMemberCount = Number.isSafeInteger(result.memberCount) ? Number(result.memberCount) : undefined;
        applyConfirmedMembership({
          mutationTargetKey,
          group: result.group as WorkerGroup,
          memberCount: resultMemberCount,
          isMember: true,
          retainGroup: true,
        });
        onGroupsChanged?.();
      } catch (joinError) {
        if (!isMembershipMutationCurrent(mutation)) return;
        setJoinProblemState({
          targetKey: mutationTargetKey,
          groupId: group.groupId,
          message: workerGroupJoinErrorMessage(joinError),
        });
      } finally {
        finishMembershipMutation(mutation);
      }
    },
    [
      address,
      applyConfirmedMembership,
      beginMembershipMutation,
      fetchImpl,
      finishMembershipMutation,
      isMembershipMutationCurrent,
      onGroupsChanged,
      sessionId,
      sessionSlug,
      targetKey,
      workerToken,
      workerUrl,
    ],
  );

  useEffect(() => {
    if (!joinAfterSignInGroupId || !workerToken || status !== 'ready') return;
    const joinKey = `${targetKey}\n${joinAfterSignInGroupId}`;
    if (handledSignInJoinRef.current === joinKey) return;
    handledSignInJoinRef.current = joinKey;
    onJoinAfterSignInHandled?.();
    // Wait for the authenticated membership read, so existing members are never
    // joined again and the intent cannot migrate to another account or Worker.
    const group = availableGroups.find((entry) => entry.groupId === joinAfterSignInGroupId);
    if (!group || workerGroupJoinHasEnded(group)) return;
    if (group.joinMode === 'open') void handleJoin(group);
    else if (joinAfterSignInToken && workerGroupNeedsSecret(group)) void handleJoin(group, joinAfterSignInToken);
  }, [
    availableGroups,
    handleJoin,
    joinAfterSignInGroupId,
    joinAfterSignInToken,
    onJoinAfterSignInHandled,
    status,
    targetKey,
    workerToken,
  ]);

  const handleLeave = async (group: WorkerGroup) => {
    const mutationTargetKey = targetKey;
    const mutation = beginMembershipMutation(group.groupId, 'leave');
    setMembershipStatusState({ targetKey: mutationTargetKey, status: '' });
    setViewState((current) => ({
      ...(current.targetKey === mutationTargetKey ? current : emptyViewState(mutationTargetKey)),
      error: '',
    }));
    try {
      const result = await leaveWorkerGroup({
        workerUrl,
        credentialToken: workerToken,
        sessionId,
        sessionSlug,
        groupId: group.groupId,
        fetchImpl,
      });
      if (!isMembershipMutationCurrent(mutation)) return;
      requestIdRef.current += 1;
      setMembershipStatusState({
        targetKey: mutationTargetKey,
        status: tr('Left {groupLabel}.', { groupLabel: group.label }),
      });
      memberListRequestIdRef.current += 1;
      setMemberListState(emptyMemberListState(mutationTargetKey, group.groupId));
      const retainedGroup = result.group as WorkerGroup | undefined;
      applyConfirmedMembership({
        mutationTargetKey,
        group: retainedGroup || group,
        ...(retainedGroup ? { memberCount: Number(result.memberCount) } : {}),
        isMember: false,
        retainGroup: Boolean(retainedGroup),
      });
      onGroupsChanged?.();
    } catch (leaveError) {
      if (!isMembershipMutationCurrent(mutation)) return;
      setViewState((current) => ({
        ...(current.targetKey === mutationTargetKey ? current : emptyViewState(mutationTargetKey)),
        status: 'error',
        error: leaveError instanceof Error ? leaveError.message : 'worker_group_leave_failed',
      }));
    } finally {
      finishMembershipMutation(mutation);
    }
  };
  const copyGroupLink = async (groupId: string) => {
    const shareTargetKey = targetKey;
    let status = tr("Copying isn't allowed here, so the group link could not be copied.");
    try {
      // i18n-ignore: caught below and never shown
      if (typeof window === 'undefined') throw new Error('Window unavailable');
      // i18n-ignore: caught below and never shown
      if (!sessionSlug) throw new Error('Session slug unavailable');
      const currentUrl = new URL(window.location.href);
      const link = new URL(buildWorkerGroupsPath({ sessionSlug, groupId, workerUrl }), currentUrl.origin);
      if (await copyText(link.toString())) {
        status = tr('Group link copied. It contains no invitation token or credential.');
      }
    } catch {
      status = tr('Could not make the group link. Copy the current session URL manually.');
    }
    if (targetKeyRef.current !== shareTargetKey) return;
    setShareState({ targetKey: shareTargetKey, status });
  };
  const openGroupDetails = (groupId: string) => {
    if (inlineDetails) {
      if (groupId !== requestedGroupId) onRequestedGroupHandled?.();
      returnFocusRef.current = null;
      setInlineSelection({ navigationKey, groupId });
      return;
    }
    if (typeof window === 'undefined' || !sessionSlug) return;
    const link = new URL(buildWorkerGroupsPath({ sessionSlug, groupId, workerUrl }), window.location.origin);
    window.open(link.toString(), '_blank', 'noopener,noreferrer');
  };
  const renderMembershipAction = (group: WorkerGroup, isMember: boolean, inlineProblem = true) => {
    const membershipAction = membershipActions.get(group.groupId) || '';
    if (isMember && !workerGroupMembersMayLeave(group)) {
      return <span className={styles.workerGroupCardInactiveStatus}>{tr('Joined')}</span>;
    }
    if (isMember) {
      const isLeaving = membershipAction === 'leave';
      // Its own key: reusing the Join button would fade its dark fill under Leave's dark text.
      return (
        <button
          key="leave"
          type="button"
          className={styles.workerGroupCardLeaveButton}
          disabled={isLeaving}
          aria-label={tr('Leave {groupLabel}', { groupLabel: group.label })}
          onClick={() => void handleLeave(group)}
        >
          {isLeaving ? tr('Leaving…') : tr('Leave')}
        </button>
      );
    }
    const joinEnded = group.joinMode !== 'admin_add' && workerGroupJoinHasEnded(group);
    if (joinEnded) {
      return <span className={styles.workerGroupCardInactiveStatus}>{tr('Join period ended')}</span>;
    }
    // Signed out, the typed invite waits in the page through sign-in, then joins.
    if (workerGroupNeedsSecret(group)) {
      return (
        <WorkerGroupCodeField
          groupId={group.groupId}
          sessionSlug={sessionSlug}
          groupLabel={group.label}
          disabled={membershipAction === 'join'}
          hint={
            group.joinMode === 'one_use'
              ? tr('Ask the host for your own one-use invite link.')
              : group.joinMode === 'group_password'
                ? tr('Ask the host for the shared group password.')
                : WORKER_GROUP_INVITE_NEEDED
          }
          problem={joinProblemFor(group.groupId)}
          formClassName={styles.workerGroupCardCodeForm}
          hintClassName={styles.workerGroupCardCodeHint}
          inputClassName={styles.workerGroupCardCodeInput}
          buttonClassName={styles.workerGroupCardPrimaryButton}
          onSubmit={(token) => (workerToken ? void handleJoin(group, token) : onSignIn?.(group.groupId, token))}
        />
      );
    }
    if (group.joinMode === 'open' && workerToken) {
      const isJoining = membershipAction === 'join';
      const problem = joinProblemFor(group.groupId);
      return (
        <>
          <button
            key="join"
            type="button"
            className={styles.workerGroupCardPrimaryButton}
            disabled={isJoining}
            aria-label={tr('Join {groupLabel}', { groupLabel: group.label })}
            onClick={() => void handleJoin(group)}
          >
            {isJoining ? tr('Joining…') : tr('Join')}
          </button>
          {problem && inlineProblem ? (
            <span className={styles.workerGroupCardCodeHint} role="alert">
              {problem}
            </span>
          ) : null}
        </>
      );
    }
    if (group.joinMode !== 'admin_add') {
      return (
        <button
          type="button"
          className={styles.workerGroupCardPrimaryButton}
          aria-label={tr('Sign in to join {groupLabel}', { groupLabel: group.label })}
          onClick={() => onSignIn?.(group.groupId)}
        >
          {tr('Join')}
        </button>
      );
    }
    return <span className={styles.workerGroupCardInactiveStatus}>{tr('Admin add required')}</span>;
  };

  if (!canReadGroups) {
    return (
      <section className={styles.agentListPanel} data-testid="ce-session-worker-groups">
        <div className={styles.agentListEmpty}>{tr('Groups are not included in this credential.')}</div>
      </section>
    );
  }

  if (selectedGroupId) {
    return (
      <section ref={panelRef} className={styles.workerGroupsListPanel} data-testid="ce-session-worker-groups">
        {status === 'loading' ? <WorkerGroupsLoading label={tr('Loading group')} /> : null}
        {error ? <div className={styles.agentListEmpty}>{error}</div> : null}
        {membershipStatus ? (
          <div className={styles.agentReportApprox} role="status">
            {membershipStatus}
          </div>
        ) : null}
        {shareStatus ? <div className={styles.agentReportApprox}>{shareStatus}</div> : null}
        {selectedGroup ? (
          <WorkerGroupDetailView
            nameLabels={nameLabels}
            canViewMembers={canViewSelectedGroupMembers}
            copyGroupLink={copyGroupLink}
            fetchImpl={fetchImpl}
            group={selectedGroup}
            isActive={isWorkerGroupJoinable(selectedGroup)}
            memberListState={activeMemberListState}
            sessionConfig={sessionConfig}
            sessionName={sessionName.trim()}
            sessionSlug={sessionSlug}
            workerToken={workerToken}
            workerUrl={workerUrl}
            memberCount={
              activeMemberListState.memberCount ?? selectedMembership?.memberCount ?? selectedGroup.memberCount
            }
            onCloseMembers={handleCloseMembers}
            onLoadMoreMembers={handleLoadMoreMembers}
            onOpenMembers={handleOpenMembers}
            onBack={inlineGroupId && !selectedGroupIdProp ? closeInlineDetails : undefined}
            inline={!!inlineGroupId}
            adminTools={renderGroupAdminTools?.(selectedGroup)}
          >
            {renderMembershipAction(selectedGroup, Boolean(selectedMembership))}
            <WorkerGroupAutoJoinLink group={selectedGroup} sessionSlug={sessionSlug} workerUrl={workerUrl} />
          </WorkerGroupDetailView>
        ) : null}
        {status === 'ready' && !selectedGroup ? (
          <div className={styles.workerGroupDetailNotFound}>
            <WorkerGroupBackControl
              onBack={inlineGroupId && !selectedGroupIdProp ? closeInlineDetails : undefined}
              sessionSlug={sessionSlug}
              workerUrl={workerUrl}
            />
            <p>{tr('This group is not visible or no longer exists.')}</p>
          </div>
        ) : null}
      </section>
    );
  }

  const refreshControl = (
    <button
      type="button"
      className={styles.agentIconButton}
      aria-label={tr('Refresh groups')}
      title={tr('Refresh groups')}
      onClick={() => void reload()}
    >
      <FontAwesomeIcon icon={faSyncAlt} />
    </button>
  );

  return (
    <section ref={panelRef} className={styles.workerGroupsListPanel} data-testid="ce-session-worker-groups">
      {showListHeader ? (
        refreshControlTarget ? (
          createPortal(refreshControl, refreshControlTarget)
        ) : (
          <div className={`${styles.agentListHeader} ${styles.workerGroupsListActions}`}>{refreshControl}</div>
        )
      ) : null}
      {showLoadingState && status === 'loading' ? <WorkerGroupsLoading /> : null}
      {error ? <div className={styles.agentListEmpty}>{error}</div> : null}
      {membershipStatus ? (
        <div className={styles.agentReportApprox} role="status">
          {membershipStatus}
        </div>
      ) : null}
      {shareStatus ? <div className={styles.agentReportApprox}>{shareStatus}</div> : null}
      {categories.length ? (
        <WorkerGroupCategories
          categories={categories}
          openKeys={openCategoryKeys}
          onToggle={toggleCategory}
          groupJoinHasEnded={workerGroupJoinHasEnded}
          imageProps={{ fetchImpl, sessionConfig, sessionSlug, workerToken, workerUrl }}
          onOpenDetails={(groupId) => {
            inlineGroupCategoryKeyRef.current =
              categories.find((category) => category.entries.some((entry) => entry.group.groupId === groupId))?.key ??
              null;
            openGroupDetails(groupId);
          }}
          problemFor={joinProblemFor}
          renderAction={renderMembershipAction}
          showDescriptions={showDescriptions}
        />
      ) : displayedMemberships.length || displayedAvailableGroups.length ? (
        <div className={`${sbtsPageStyles.sbtGrid} ${styles.workerGroupCardGrid}`}>
          {displayedMemberships.map((membership) => (
            <WorkerGroupCard
              key={membership.group.groupId}
              copyGroupLink={copyGroupLink}
              fetchImpl={fetchImpl}
              group={membership.group}
              isActive={isWorkerGroupJoinable(membership.group)}
              onOpenDetails={openGroupDetails}
              showDescription={showDescriptions}
              sessionConfig={sessionConfig}
              sessionSlug={sessionSlug}
              workerToken={workerToken}
              workerUrl={workerUrl}
            >
              {renderMembershipAction(membership.group, true)}
            </WorkerGroupCard>
          ))}
          {displayedAvailableGroups.map((group) => (
            <WorkerGroupCard
              key={group.groupId}
              copyGroupLink={copyGroupLink}
              fetchImpl={fetchImpl}
              group={group}
              isActive={isWorkerGroupJoinable(group)}
              onOpenDetails={openGroupDetails}
              showDescription={showDescriptions}
              sessionConfig={sessionConfig}
              sessionSlug={sessionSlug}
              workerToken={workerToken}
              workerUrl={workerUrl}
            >
              {renderMembershipAction(group, false)}
            </WorkerGroupCard>
          ))}
        </div>
      ) : null}
      {showEmptyState && status === 'ready' && !displayedMemberships.length && !displayedAvailableGroups.length ? (
        <div className={styles.agentListEmpty}>
          {groupIdFilter
            ? tr('This group is not visible or no longer exists.')
            : membershipsOnly
              ? tr('No Groups joined yet.')
              : tr('No visible Groups are configured.')}
        </div>
      ) : null}
    </section>
  );
};

export default WorkerGroupMembershipPanel;
