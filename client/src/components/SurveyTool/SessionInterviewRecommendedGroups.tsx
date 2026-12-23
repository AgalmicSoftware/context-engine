import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'reactstrap';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext.js';
import {
  normalizeWorkerCanonicalSessionIdHex,
  resolveWorkerCanonicalSessionIdHex,
} from '../../utilities/session/sessionWorkerDiscovery.js';
import { normalizeWorkerUrl } from '../../utilities/worker/workerUrl.js';
import {
  dispatchWorkerGroupsChanged,
  subscribeWorkerGroupsChanged,
} from '../../utilities/worker/workerGroupChangeEvents';
import { clearWorkerGroupAutoJoinCancellation } from '../../domains/worker/workerGroupAutoJoinPreference';
import WorkerGroupImage from '../Shared/WorkerGroupImage';
import { InterviewBusyLabel } from './SessionInterviewModalHeader';
import {
  getWorkerSessionToken,
  isSafeHttpsUrl,
  joinWorkerGroup,
  loadPublicWorkerGroups,
  loadWorkerGroupOverview,
  type WorkerGroupOverview,
} from '../../domains/worker/workerGroupPorts';
import {
  normalizeInterviewGroupCandidates,
  readCachedInterviewWorkerToken,
} from './sessionInterviewGroupRecommendations';
import type { SessionInterviewGroupRecommendationState } from './useSessionInterviewGroupRecommendations';
import { readInterviewInviteGroupId } from './sessionInterviewGroupInvite';
import { isBusyWorkerGroupError } from '../../domains/worker/workerGroupBusy';
import SessionInterviewReviewSection from './SessionInterviewReviewSection';
import { VoiceModeUnjoinedGroupsContext } from './SessionVoiceModeBack';
import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;

export type SessionInterviewGroupRecommendation = {
  groupId: string;
  reason?: string;
  confidence?: number;
};

export type SessionInterviewRecommendedGroupsProps = {
  recommendations?: SessionInterviewGroupRecommendation[];
  /** Where the suggestions stand; 'idle' after an edit clears them, which keeps what was listed. */
  availability?: SessionInterviewGroupRecommendationState['availability'];
  /** Out of sight during another interview round, keeping its ticks. */
  hidden?: boolean;
  /** Changes after each submit, which joins the ticked groups. */
  joinRequest?: number;
  onTickedChange?: (ticked: boolean) => void;
  onRefresh?: () => void;
  account?: unknown;
  provider?: unknown;
  network?: unknown;
  loginComplete?: boolean;
  sessionConfig?: unknown;
  sessionSlug?: string;
  workerUrl?: string;
  fetchImpl?: typeof fetch;
  onGroupsChanged?: () => void;
};

type CatalogState = {
  targetKey: string;
  overview: WorkerGroupOverview;
  status: 'idle' | 'loading' | 'ready' | 'error';
};

type GroupChoice = {
  groupId: string;
  label: string;
  description?: string;
  imageUrl?: string;
  reason: string;
  /** How surely the AI thinks the group fits, in a word. */
  fit?: string;
};

type JoinOutcome = { status: 'idle' | 'joining' | 'done'; joined: string[]; failed: string[] };

const emptyOverview: WorkerGroupOverview = { groups: [], memberships: [] };
const idleOutcome: JoinOutcome = { status: 'idle', joined: [], failed: [] };

const toRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};

const toText = (value: unknown, maxLength = 280): string =>
  String(value ?? '')
    .trim()
    .slice(0, maxLength);

const normalizeAddress = (value: unknown): string => {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(text) ? text : '';
};

const resolveChainId = (network: unknown, sessionConfig: unknown): unknown => {
  const networkRecord = toRecord(network);
  const config = toRecord(sessionConfig);
  return networkRecord.id || networkRecord.chainId || config.networkChainId || 1;
};

// Why a group couldn't be joined, as one sentence naming it.
const formatJoinError = (group: string, error: unknown): string => {
  if (isBusyWorkerGroupError(error)) {
    return tr('Couldn’t join {group}: many people are joining at once; try again in a moment.', { group });
  }
  const message = error instanceof Error ? error.message : '';
  if (message.includes('worker_group_member_cap_exceeded')) return tr('Couldn’t join {group}: it is full.', { group });
  if (message.includes('worker_group_join_ended')) return tr('Couldn’t join {group}: it is closed.', { group });
  if (message.includes('worker_group_join_denied')) {
    return tr('Couldn’t join {group}: it is not open for joining.', { group });
  }
  if (message.includes('worker_group_authorization_invalid') || message.includes('worker_group_credential_missing'))
    return tr('Couldn’t join {group}: log in again to join it.', { group });
  return tr('Couldn’t join {group}: please try again.', { group });
};

// The drafts' bands: 70% and up is direct or repeated evidence, under 40% is weak.
const describeFit = (confidence: unknown): string => {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return '';
  const percent = Math.round(confidence * 100);
  return percent >= 70 ? tr('Strong fit') : percent >= 40 ? tr('Moderate fit') : tr('Weak fit');
};

// "A", "A and B", "A, B and C".
const listNames = (names: string[]): string =>
  names.length < 2
    ? names.join('')
    : tr('{names} and {last}', { names: names.slice(0, -1).join(', '), last: names[names.length - 1] });

const normalizeRecommendations = (
  recommendations: SessionInterviewGroupRecommendation[] = [],
): SessionInterviewGroupRecommendation[] => {
  const seen = new Set<string>();
  return recommendations
    .map((recommendation) => ({
      groupId: toText(recommendation?.groupId, 80),
      reason: toText(recommendation?.reason, 240),
      confidence: recommendation?.confidence,
    }))
    .filter((recommendation) => {
      if (!recommendation.groupId || seen.has(recommendation.groupId)) return false;
      seen.add(recommendation.groupId);
      return true;
    });
};

const membershipGroupIds = (overview: WorkerGroupOverview, sessionSlug: string): Set<string> =>
  new Set(
    overview.memberships
      .filter(({ group }) => canonicalizeSessionSlug(group.sessionSlug || sessionSlug) === sessionSlug)
      .map(({ group }) => group.groupId),
  );

const joinableGroupIds = (overview: WorkerGroupOverview): Set<string> =>
  new Set(
    normalizeInterviewGroupCandidates({
      groups: overview.groups,
      memberships: overview.memberships,
      source: overview.memberships.length ? 'authenticated' : 'public',
    }).map((group) => group.groupId),
  );

/**
 * The Suggested groups part of interview review: the groups that fit the person's answers, each
 * unticked until they tick it. Submitting joins the ticked ones.
 */
export function SessionInterviewRecommendedGroups({
  recommendations = [],
  availability = 'available',
  hidden = false,
  joinRequest = 0,
  onTickedChange,
  onRefresh,
  account,
  provider,
  network,
  loginComplete = false,
  sessionConfig,
  sessionSlug: sessionSlugProp = '',
  workerUrl: workerUrlProp = '',
  fetchImpl = fetch,
  onGroupsChanged,
}: SessionInterviewRecommendedGroupsProps) {
  const helpId = `${useId().replace(/:/g, '')}-groups-help`;
  const summaryRef = useRef<HTMLElement | null>(null);
  const normalizedAccount = loginComplete ? normalizeAddress(account) : '';
  const config = toRecord(sessionConfig);
  const sessionSlug = canonicalizeSessionSlug(sessionSlugProp || config.slug);
  const sessionId = resolveWorkerCanonicalSessionIdHex(config);
  const workerUrl = normalizeWorkerUrl(workerUrlProp);
  const authenticated = Boolean(loginComplete && normalizedAccount);
  // A join link's group shows only in the link's own notice, which joins it or cancels that join; never here.
  const linkGroupId = useMemo(
    () => (workerUrl ? readInterviewInviteGroupId(sessionSlug, workerUrl) : ''),
    [sessionSlug, workerUrl],
  );
  const sessionKey = `${sessionId}\n${sessionSlug}\n${workerUrl}`;
  const accountRef = useRef(normalizedAccount);
  const sessionRef = useRef(sessionKey);
  const replacingParticipant =
    sessionRef.current !== sessionKey || Boolean(accountRef.current && accountRef.current !== normalizedAccount);
  // An edit clears the suggestions until they're refreshed; what was listed stays, ticks and all.
  const settled = availability !== 'idle' && availability !== 'loading';
  const keptRef = useRef(recommendations);
  if (replacingParticipant || settled || recommendations.length) keptRef.current = recommendations;
  const listed = keptRef.current;
  const normalizedRecommendations = useMemo(() => normalizeRecommendations(listed), [listed]);
  const recommendedKey = normalizedRecommendations.map(({ groupId }) => groupId).join('|');
  const joinTarget = `${sessionKey}\n${normalizedAccount}`;
  const targetKey = `${joinTarget}\n${recommendedKey}`;
  // A sign-out and return to the same account must still cancel the original operation.
  const joinGeneration = useRef(0);
  useLayoutEffect(
    () => () => {
      joinGeneration.current += 1;
    },
    [joinTarget],
  );
  const targetKeyRef = useRef(targetKey);
  targetKeyRef.current = targetKey;
  const [catalog, setCatalog] = useState<CatalogState>({ targetKey: '', overview: emptyOverview, status: 'idle' });
  // The catalog covers all groups, even when signing in narrows the suggestions.
  // Keep matching choices during a refresh. Only public data follows a guest into sign-in.
  const sameCatalog =
    catalog.targetKey.startsWith(`${joinTarget}\n`) || catalog.targetKey.startsWith(`${sessionKey}\n\n`);
  const overview = !replacingParticipant && sameCatalog ? catalog.overview : emptyOverview;
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [joinedIds, setJoinedIds] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<JoinOutcome>(idleOutcome);
  // The last submit before another account signed in, which leaves that account nothing to join for.
  const [staleJoinRequest, setStaleJoinRequest] = useState(0);
  // Another account hasn't joined what this one did, submitted, or ticked its groups, as on a shared phone.
  useEffect(() => {
    if (replacingParticipant) {
      setJoinedIds([]);
      setOutcome(idleOutcome);
      setStaleJoinRequest(joinRequest);
      setTicks({});
    }
    accountRef.current = normalizedAccount;
    sessionRef.current = sessionKey;
  }, [joinRequest, normalizedAccount, replacingParticipant, sessionKey]);
  const canLoadCatalog = Boolean(workerUrl && sessionId && sessionSlug && normalizedRecommendations.length);

  const loadCatalog = useCallback(async () => {
    const requestKey = targetKey;
    if (!canLoadCatalog) return;
    setCatalog((current) => ({ ...current, status: 'loading' }));
    try {
      const credentialToken = authenticated
        ? readCachedInterviewWorkerToken({ sessionConfig, sessionSlug, workerUrl, account: normalizedAccount })
        : '';
      const next = credentialToken
        ? await loadWorkerGroupOverview({ workerUrl, credentialToken, sessionId, sessionSlug, fetchImpl })
        : {
            groups: await loadPublicWorkerGroups({
              workerUrl,
              sessionId,
              sessionSlug,
              joinGroup: linkGroupId,
              fetchImpl,
            }),
            memberships: [],
          };
      if (targetKeyRef.current === requestKey) setCatalog({ targetKey: requestKey, overview: next, status: 'ready' });
    } catch {
      if (targetKeyRef.current === requestKey)
        setCatalog({ targetKey: requestKey, overview: emptyOverview, status: 'error' });
    }
  }, [
    authenticated,
    canLoadCatalog,
    fetchImpl,
    linkGroupId,
    normalizedAccount,
    sessionConfig,
    sessionId,
    sessionSlug,
    targetKey,
    workerUrl,
  ]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);
  // A join elsewhere, such as the link's at sign-in, takes its group off this list.
  useEffect(
    () =>
      subscribeWorkerGroupsChanged((detail) => {
        if (detail.sessionSlug === sessionSlug && detail.sessionId === normalizeWorkerCanonicalSessionIdHex(sessionId))
          void loadCatalog();
      }),
    [loadCatalog, sessionId, sessionSlug],
  );

  const choices = useMemo<GroupChoice[]>(() => {
    const members = membershipGroupIds(overview, sessionSlug);
    const joinable = joinableGroupIds(overview);
    const hidden = (groupId: string) => members.has(groupId) || joinedIds.includes(groupId);
    return [
      // Suggestion order, so groups named like a chosen answer stay first and a late AI match
      // joins the end instead of moving a row someone may be about to tick.
      ...normalizedRecommendations.flatMap((recommendation) => {
        const group = overview.groups.find((candidate) => candidate.groupId === recommendation.groupId);
        if (!group || !joinable.has(group.groupId) || hidden(group.groupId) || group.groupId === linkGroupId) return [];
        const fit = describeFit(recommendation.confidence);
        return [
          {
            groupId: group.groupId,
            label: group.label,
            ...(group.description ? { description: group.description } : {}),
            ...(group.imageUrl ? { imageUrl: group.imageUrl } : {}),
            reason: recommendation.reason || tr('Suggested from your answers.'),
            ...(fit ? { fit } : {}),
          },
        ];
      }),
    ];
  }, [joinedIds, linkGroupId, normalizedRecommendations, overview, sessionSlug]);

  const tickedIds = choices.filter((choice) => ticks[choice.groupId]).map((c) => c.groupId);
  const latestRef = useRef({ tickedIds, choices });
  latestRef.current = { tickedIds, choices };
  const anyTicked = tickedIds.length > 0;
  useEffect(() => {
    onTickedChange?.(anyTicked);
  }, [anyTicked, onTickedChange]);
  useEffect(() => () => onTickedChange?.(false), [onTickedChange]);
  // Joining, or ticked and unjoined since this account's submit, which going back would drop: the dialog asks first.
  const submitted = Boolean(joinRequest) && joinRequest !== staleJoinRequest;
  const reportUnjoined = useContext(VoiceModeUnjoinedGroupsContext);
  const unjoined = outcome.status === 'joining' || (submitted && anyTicked);
  useEffect(() => {
    reportUnjoined?.(unjoined);
  }, [reportUnjoined, unjoined]);
  useEffect(() => () => reportUnjoined?.(false), [reportUnjoined]);

  const toggle = (choice: GroupChoice, ticked: boolean) =>
    setTicks((current) => ({ ...current, [choice.groupId]: ticked }));

  const joinTicked = useCallback(async () => {
    const generation = joinGeneration.current;
    const { tickedIds: groupIds, choices: shown } = latestRef.current;
    if (!groupIds.length) return;
    const labelOf = (groupId: string, known: WorkerGroupOverview = emptyOverview) =>
      known.groups.find((group) => group.groupId === groupId)?.label ||
      known.memberships.find(({ group }) => group.groupId === groupId)?.group.label ||
      shown.find((choice) => choice.groupId === groupId)?.label ||
      groupId;
    if (!authenticated) {
      setOutcome({ status: 'done', joined: [], failed: [tr('Log in to join groups.')] });
      return;
    }
    setOutcome({ status: 'joining', joined: [], failed: [] });
    const joined: string[] = [];
    const failed: string[] = [];
    let current = emptyOverview;
    try {
      const credentialToken = await getWorkerSessionToken({
        sessionSlug,
        sessionConfig,
        workerUrl,
        context: { account, providerLike: provider, chainId: resolveChainId(network, sessionConfig) },
      });
      if (generation !== joinGeneration.current) return;
      current = await loadWorkerGroupOverview({ workerUrl, credentialToken, sessionId, sessionSlug, fetchImpl });
      const members = membershipGroupIds(current, sessionSlug);
      const joinable = joinableGroupIds(current);
      for (const groupId of groupIds) {
        if (generation !== joinGeneration.current) return;
        if (members.has(groupId)) {
          joined.push(groupId);
        } else if (!joinable.has(groupId)) {
          failed.push(tr('Couldn’t join {group}: it is no longer open to join.', { group: labelOf(groupId, current) }));
        } else {
          try {
            await joinWorkerGroup({ workerUrl, credentialToken, sessionId, sessionSlug, groupId, fetchImpl });
            joined.push(groupId);
          } catch (error) {
            failed.push(formatJoinError(labelOf(groupId, current), error));
          }
        }
      }
    } catch (error) {
      groupIds
        .filter((groupId) => !joined.includes(groupId))
        .forEach((groupId) => failed.push(formatJoinError(labelOf(groupId, current), error)));
    }
    if (generation !== joinGeneration.current) return;
    joined.forEach((groupId) => clearWorkerGroupAutoJoinCancellation({ workerUrl, sessionSlug, sessionId, groupId }));
    setJoinedIds((previous) => [...new Set([...previous, ...joined])]);
    setOutcome({ status: 'done', joined: joined.map((groupId) => labelOf(groupId, current)), failed });
    if (joined.length) {
      dispatchWorkerGroupsChanged({ sessionSlug, sessionId });
      onGroupsChanged?.();
    }
  }, [
    account,
    authenticated,
    fetchImpl,
    network,
    onGroupsChanged,
    provider,
    sessionConfig,
    sessionId,
    sessionSlug,
    workerUrl,
  ]);

  const handledJoinRequestRef = useRef(joinRequest);
  useEffect(() => {
    if (!joinRequest || joinRequest === handledJoinRequestRef.current) return;
    handledJoinRequestRef.current = joinRequest;
    void joinTicked();
  }, [joinRequest, joinTicked]);

  const loadFailed = catalog.targetKey === targetKey && catalog.status === 'error';
  const loading = availability === 'loading';
  // A private session's images need a Worker sign-in; use a saved one, and never ask for one here.
  const imageToken = authenticated
    ? readCachedInterviewWorkerToken({ sessionConfig, sessionSlug, workerUrl, account: normalizedAccount })
    : '';
  if (!choices.length && !loading && outcome.status === 'idle' && !onRefresh && !loadFailed) return null;
  return (
    <SessionInterviewReviewSection
      hidden={hidden}
      title={tr('Suggested groups ({count})', { count: choices.length })}
      help={tr(
        'Groups that may fit your answers. Each suggestion is marked a strong, moderate or weak fit. Tick the ones you want; ticked groups are joined when you submit.',
      )}
      helpId={helpId}
      summaryRef={summaryRef}
    >
      <div className={styles.sessionInterviewGroupChoices} data-testid="ce-session-interview-group-recommendations">
        {choices.map((choice) => (
          <label key={choice.groupId} className={styles.sessionInterviewGroupChoice}>
            <input
              type="checkbox"
              checked={Boolean(ticks[choice.groupId])}
              disabled={outcome.status === 'joining'}
              onChange={(event) => toggle(choice, event.target.checked)}
              data-testid={`ce-session-interview-group-choice-${choice.groupId}`}
            />
            {/* Its name is beside it, so the picture needs no text of its own. */}
            <span className={styles.sessionInterviewGroupChoiceImage} aria-hidden="true">
              {choice.imageUrl && isSafeHttpsUrl(choice.imageUrl) ? (
                <WorkerGroupImage
                  src={choice.imageUrl}
                  alt=""
                  fetchImpl={fetchImpl}
                  sessionConfig={sessionConfig}
                  sessionSlug={sessionSlug}
                  testId={`ce-session-interview-group-image-${choice.groupId}`}
                  workerToken={imageToken}
                  workerUrl={workerUrl}
                />
              ) : null}
            </span>
            <span>
              <strong>{choice.label}</strong>
              {choice.description ? <small>{choice.description}</small> : null}
              <small>
                {choice.fit ? `${choice.fit} · ` : ''}
                {choice.reason}
              </small>
            </span>
          </label>
        ))}
        {loading ? (
          <p role="status">
            <InterviewBusyLabel label={tr('Finding groups that fit your answers…')} />
          </p>
        ) : null}
        {loadFailed && !choices.length ? <p role="status">{tr('Groups are unavailable right now.')}</p> : null}
        {outcome.status === 'joining' ? (
          <p role="status">
            <InterviewBusyLabel label={tr('Joining groups…')} />
          </p>
        ) : null}
        {outcome.joined.length ? (
          <p role="status">{tr('Joined {groups}.', { groups: listNames(outcome.joined) })}</p>
        ) : null}
        {outcome.failed.map((message, index) => (
          <p key={`${index}:${message}`} role="alert">
            {message}
          </p>
        ))}
        {submitted && anyTicked && outcome.status !== 'joining' ? (
          <Button color="primary" onClick={() => void joinTicked()}>
            {tr('Join ticked groups')}
          </Button>
        ) : null}
        {onRefresh ? (
          <Button
            outline
            onClick={() => {
              onRefresh();
              // The button goes once clicked; keep keyboard focus on this section.
              summaryRef.current?.focus({ preventScroll: true });
            }}
          >
            {tr('Refresh group suggestions')}
          </Button>
        ) : null}
      </div>
    </SessionInterviewReviewSection>
  );
}

export default SessionInterviewRecommendedGroups;
