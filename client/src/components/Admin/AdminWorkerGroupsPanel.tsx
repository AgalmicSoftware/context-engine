import { keepNewGroupPassword } from '../../domains/worker/groupLinkCopies';
import { groupInvitePolicy } from '../../utilities/session/sessionGroupAccess';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, FormGroup, Input, Label } from 'reactstrap';
import {
  addWorkerGroupAdmin,
  addWorkerGroupMember,
  createWorkerGroup,
  deleteWorkerGroup,
  isWorkerGroupListed,
  listWorkerGroupMembers,
  listWorkerGroupsAdmin,
  normalizeWorkerGroupMembersAdminPayload,
  normalizeWorkerGroupDefaultTags,
  normalizeWorkerGroupsAdminPayload,
  removeWorkerGroupAdmin,
  removeWorkerGroupMember,
  sanitizeWorkerGroupRequestError,
  updateWorkerGroup,
  workerGroupAdminsMayRemove,
  workerGroupNeedsSecret,
  type PostSignedWorkerGroupRequest,
  type WorkerGroup,
  type WorkerGroupJoinMode,
  type WorkerGroupMember,
  type WorkerGroupMemberVisibility,
  type WorkerGroupRemovalAuth,
} from '../../domains/worker/workerGroupPorts';
import { uploadWorkerGroupImage } from '../../domains/worker/workerGroupImageUpload';
import { saveWorkerGroupPassword } from '../../domains/worker/workerGroupSecrets';
import {
  groupMemberLimitMax,
  readWorkerGroupMemberCeiling,
  workerOffersGroupJoinChoices,
} from '../../../../shared/workerGroupJoin.mjs';
import { WORKER_GROUP_ADMINS_MAX, workerOffersGroupAdmins } from '../../../../shared/workerGroupAdmins.mjs';
import { getShortenedAddress } from '../../utilities/ui/displayHelpers.js';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext.js';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery.js';
import { getWorkerAuthRemoteErrorMessage } from '../../utilities/worker/workerAuthRemoteError';
import { normalizeWorkerUrl } from '../../utilities/worker/workerUrl.js';
import WorkerGroupCreateForm from '../Shared/WorkerGroupCreateForm';
import WorkerGroupImage from '../Shared/WorkerGroupImage';
import {
  ALL_WORKER_GROUP_JOIN_MODES,
  BASIC_WORKER_GROUP_JOIN_MODES,
  WORKER_GROUP_JOIN_LABELS,
  WorkerGroupAdminsHelp,
  WorkerGroupJoinModeHelp,
  WorkerGroupJoinModeOptions,
  WorkerGroupListedHelp,
} from '../Shared/WorkerGroupJoinChoiceHelp';
import WorkerGroupRemovalAuthHelp, {
  WORKER_GROUP_REMOVAL_AUTH_LABELS,
  WorkerGroupRemovalAuthOptions,
  withRemovalAuthNotice,
} from '../Shared/WorkerGroupRemovalAuthHelp';
import WorkerGroupAdminsEditor from './WorkerGroupAdminsEditor';
import WorkerGroupInvitesPanel from './WorkerGroupInvitesPanel';
import WorkerGroupPasswordReveal from './WorkerGroupPasswordReveal';
import AdminGroupInviteLink from './AdminGroupInviteLink';
import SavedGroupLinks from './SavedGroupLinks';
import { useInviteWorkerHint } from './useInviteWorkerHint';
import { useWaitSeconds } from '../SurveyTool/useWaitSeconds';
import { SIGN_IN_LIMIT_WINDOW_MS, waitOutSignInLimit } from '../../utilities/worker/signInLimitWait';
import styles from './AdminPage.module.scss';
import { displayLocale, tr } from '../../utilities/i18n/translate';

const GroupVoiceSetup = lazy(() => import('../Sessions/setup/GroupVoiceSetup'));

type WorkerGroupDraft = {
  label: string;
  description: string;
  imageUrl: string;
  tags: string[];
  documentURLs: string[];
  memberLimit: string;
  joinEndsAt: string;
  /** While creating. Afterwards admins change one at a time, or, on a Worker that keeps one, it is edited here. */
  adminAddresses: string[];
  joinMode: WorkerGroupJoinMode;
  listed: boolean;
  /** Only while creating a Group Password group; never sent with the group. */
  groupPassword: string;
  memberVisibility: WorkerGroupMemberVisibility;
  removalAuth: WorkerGroupRemovalAuth;
};

export type AdminWorkerGroupsPanelProps = {
  canAdminWorker: boolean;
  sessionId: string;
  sessionConfig?: unknown;
  sessionSlug: string;
  workerUrl: string;
  workerToken?: string;
  workerAuthContext?: unknown;
  postSignedRequest: PostSignedWorkerGroupRequest;
  autoLoad?: boolean;
  voiceEnabled?: boolean;
  createOnly?: boolean;
  /** Keeps the form for a new group behind a "New group" button, under the groups there are. */
  createFolded?: boolean;
  onGroupsChanged?: () => void;
  title?: string;
  description?: string;
  sessionName?: string;
  /** Manage only this group, as one of its own admins may, with no Create. */
  groupId?: string;
};

const emptyDraft = (adminAddress = '', tags: string[] = []): WorkerGroupDraft => ({
  label: '',
  description: '',
  imageUrl: '',
  tags: [...tags],
  documentURLs: [],
  memberLimit: '',
  joinEndsAt: '',
  adminAddresses: adminAddress ? [adminAddress] : [],
  // Open to anyone who can see the session: everyone on a public session, participants on a private one.
  joinMode: 'open',
  listed: true,
  groupPassword: '',
  memberVisibility: 'session',
  removalAuth: 'both',
});

const toLocalDateTimeInput = (value: unknown): string => {
  const date = new Date(String(value || ''));
  if (!Number.isFinite(date.getTime())) return '';
  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return offsetDate.toISOString().slice(0, 19);
};

// A Worker without join choices knows nothing of listing; a Public URL group is always listed.
const buildGroupInput = (draft: WorkerGroupDraft, label: string, offersChoices: boolean) => ({
  label,
  description: draft.description.trim(),
  imageUrl: draft.imageUrl.trim(),
  tags: draft.tags,
  documentURLs: draft.documentURLs,
  memberLimit: draft.memberLimit.trim() ? Number(draft.memberLimit) : 0,
  joinEndsAt: draft.joinEndsAt ? new Date(draft.joinEndsAt).toISOString() : '',
  joinMode: draft.joinMode,
  ...(offersChoices ? { listed: draft.joinMode === 'open' || draft.listed } : {}),
  memberVisibility: draft.memberVisibility,
  removalAuth: draft.removalAuth,
});

// A group admins fill by hand keeps its roster with them, so choosing it never leaves the list open to the session.
const withJoinMode = (draft: WorkerGroupDraft, joinMode: WorkerGroupJoinMode): WorkerGroupDraft => {
  const { memberVisibility } = draft;
  if (joinMode === 'open' && memberVisibility === 'admin_only') {
    return { ...draft, joinMode, memberVisibility: 'session' };
  }
  if (joinMode === 'admin_add' && memberVisibility === 'session') {
    return { ...draft, joinMode, memberVisibility: 'admin_only' };
  }
  return { ...draft, joinMode };
};

const VISIBLE_TO: Record<WorkerGroupMemberVisibility, string> = {
  admin_only: tr('Visible to admin only'),
  members: tr('Visible to members'),
  session: tr('Visible to session'),
};
// What the Worker's refusals of a group's admins mean, said plainly.
const WORKER_GROUP_ADMIN_PROBLEMS: Record<string, string> = {
  worker_group_admin_required: tr('Only this group’s admins can do that.'),
  worker_group_last_admin: tr('A group keeps at least one admin.'),
  too_many_group_admins: tr('A group can have up to {max} admins.', { max: WORKER_GROUP_ADMINS_MAX }),
  invalid_group_admin_address: tr('Enter a valid EVM address.'),
};
const groupRequestProblem = (error: unknown, fallback: string): string =>
  error instanceof Error ? WORKER_GROUP_ADMIN_PROBLEMS[error.message] || error.message : fallback;
const isAddress = (value: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(value);

const memberAddress = (member: WorkerGroupMember): string => {
  const principal = member.principal;
  return principal?.kind === 'evm_address' || principal?.kind === 'passkey_account'
    ? String(principal.address || '').trim()
    : '';
};
const memberIdentity = (member: WorkerGroupMember): string =>
  String(member.principalKey || memberAddress(member) || `${member.groupId || ''}\n${member.addedAt || ''}`);
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

type LocalGroupUpdater = (groups: WorkerGroup[], result: unknown) => WorkerGroup[];
const savedGroup = (result: unknown): Partial<WorkerGroup> => asRecord(asRecord(result).group);

const AdminWorkerGroupsPanel = ({
  canAdminWorker,
  sessionId,
  sessionConfig,
  sessionSlug,
  workerUrl,
  workerToken = '',
  workerAuthContext = null,
  postSignedRequest,
  autoLoad = false,
  voiceEnabled = false,
  createOnly = false,
  createFolded = false,
  onGroupsChanged,
  title = tr('Worker access groups'),
  description = tr('Manage each group, who can join it and its members.'),
  sessionName,
  groupId: onlyGroupId = '',
}: AdminWorkerGroupsPanelProps) => {
  const invites = groupInvitePolicy(sessionConfig);
  const defaultGroupTags = useMemo(() => normalizeWorkerGroupDefaultTags(sessionConfig), [sessionConfig]);
  const offersChoices = workerOffersGroupJoinChoices(sessionConfig);
  const offersGroupAdmins = workerOffersGroupAdmins(sessionConfig);
  const joinModes = offersChoices ? ALL_WORKER_GROUP_JOIN_MODES : BASIC_WORKER_GROUP_JOIN_MODES;
  const memberLimitMax = groupMemberLimitMax(sessionConfig);
  const sessionCeiling = readWorkerGroupMemberCeiling(sessionConfig);
  const defaultGroupTagsKey = defaultGroupTags.join('\u0000');
  const [loadedGroups, setGroups] = useState<WorkerGroup[]>([]);
  const groups = onlyGroupId ? loadedGroups.filter((group) => group.groupId === onlyGroupId) : loadedGroups;
  const [createDraft, setCreateDraft] = useState<WorkerGroupDraft>(() => emptyDraft('', defaultGroupTags));
  const [editingGroupId, setEditingGroupId] = useState('');
  const [editDraft, setEditDraft] = useState<WorkerGroupDraft>(emptyDraft);
  const latestEditDraft = useRef(editDraft);
  latestEditDraft.current = editDraft;
  const memberRequest = useRef(0);
  const [memberWait, setMemberWait] = useState<{ controller: AbortController; label: string } | null>(null);
  const elapsed = useWaitSeconds(memberWait ? 'members' : '');
  useEffect(() => () => memberWait?.controller.abort(), [memberWait]);
  const [memberGroupId, setMemberGroupId] = useState('');
  const [members, setMembers] = useState<WorkerGroupMember[]>([]);
  const [memberNextCursor, setMemberNextCursor] = useState('');
  const [memberAddressDraft, setMemberAddressDraft] = useState('');
  const [invitesGroupId, setInvitesGroupId] = useState('');
  const [adminsGroupId, setAdminsGroupId] = useState('');
  const [passwordVersions, setPasswordVersions] = useState<Record<string, number>>({});
  const [revealed, setRevealed] = useState<{ group: WorkerGroup; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState('');
  const signedAccount = String(asRecord(workerAuthContext).account || '').trim();

  const normalizedSessionSlug = canonicalizeSessionSlug(sessionSlug);
  const normalizedSessionId = normalizeWorkerCanonicalSessionIdHex(sessionId);
  const normalizedWorkerUrl = normalizeWorkerUrl(workerUrl);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const postExactSignedRequest = useCallback<PostSignedWorkerGroupRequest>(
    async (args) => {
      try {
        const send = () => postSignedRequest({ ...args, workerUrl: normalizedWorkerUrl });
        const member = args.action === 'groups/list-members' || args.action === 'groups/add-member';
        if (!member && args.action !== 'groups/list' && args.action !== 'groups/invites/list') return await send();
        const generation = targetGenerationRef.current;
        const request = memberRequest.current;
        const controller = member ? new AbortController() : null;
        const current = () =>
          mounted.current &&
          targetGenerationRef.current === generation &&
          (!member || request === memberRequest.current);
        return await waitOutSignInLimit(
          () => {
            if (!current()) throw new Error('target_changed');
            return send();
          },
          {
            signal: controller?.signal,
            onWaiting: (waiting) => {
              if (!current()) return;
              if (controller) {
                const label = args.action === 'groups/add-member' ? tr('Add member') : tr('Refresh');
                return setMemberWait(waiting ? { controller, label } : null);
              }
              setStatus(
                waiting
                  ? tr('The Session Worker takes five sign-ins a minute. Waiting a minute, then carrying on…')
                  : '',
              );
            },
          },
        );
      } catch (error) {
        // Signing can fail before the Worker's group route runs, as when sign-ins are rate limited.
        const signingFailure = getWorkerAuthRemoteErrorMessage(error);
        if (signingFailure) throw new Error(signingFailure);
        throw sanitizeWorkerGroupRequestError(error, 'worker_group_admin_request_failed');
      }
    },
    [normalizedWorkerUrl, postSignedRequest],
  );
  const targetKey = JSON.stringify([
    normalizedSessionId,
    normalizedSessionSlug,
    normalizedWorkerUrl,
    defaultGroupTagsKey,
    signedAccount,
    onlyGroupId,
    canAdminWorker,
  ]);
  const targetGenerationRef = useRef({ key: targetKey, generation: 0 });
  if (targetGenerationRef.current.key !== targetKey) {
    targetGenerationRef.current = {
      key: targetKey,
      generation: targetGenerationRef.current.generation + 1,
    };
  }
  const targetGeneration = targetGenerationRef.current.generation;
  const isCurrentTarget = useCallback(
    (key: string, generation: number) =>
      targetGenerationRef.current.key === key && targetGenerationRef.current.generation === generation,
    [],
  );
  const ready = canAdminWorker && !!normalizedSessionId && !!normalizedSessionSlug && !!normalizedWorkerUrl;

  const target = {
    sessionId: normalizedSessionId,
    sessionSlug: normalizedSessionSlug,
    workerUrl: normalizedWorkerUrl,
    account: signedAccount,
    postSignedRequest: postExactSignedRequest,
  };
  const inviteWorker = useInviteWorkerHint(target, sessionConfig);
  const loadGroups = useCallback(async () => {
    if (!ready) return false;
    const requestTargetKey = targetKey;
    const requestGeneration = targetGeneration;
    setBusy(true);
    setStatus('');
    try {
      const payload = await listWorkerGroupsAdmin({
        sessionId: normalizedSessionId,
        sessionSlug: normalizedSessionSlug,
        postSignedRequest: postExactSignedRequest,
      });
      if (!isCurrentTarget(requestTargetKey, requestGeneration)) return false;
      setGroups(normalizeWorkerGroupsAdminPayload(payload, normalizedSessionSlug));
      return true;
    } catch (error) {
      if (!isCurrentTarget(requestTargetKey, requestGeneration)) return false;
      const message = error instanceof Error ? error.message : tr('Could not load worker groups.');
      setStatus(message);
      return false;
    } finally {
      if (isCurrentTarget(requestTargetKey, requestGeneration)) setBusy(false);
    }
  }, [
    isCurrentTarget,
    normalizedSessionId,
    normalizedSessionSlug,
    postExactSignedRequest,
    ready,
    targetGeneration,
    targetKey,
  ]);

  // New request callbacks and equivalent config objects don't change the group being edited.
  const latestTarget = useRef({ loadGroups, defaultGroupTags });
  latestTarget.current = { loadGroups, defaultGroupTags };
  useEffect(() => {
    const { loadGroups, defaultGroupTags } = latestTarget.current;
    setGroups([]);
    setCreateDraft(emptyDraft(signedAccount, defaultGroupTags));
    setEditingGroupId('');
    setEditDraft(emptyDraft());
    memberRequest.current++;
    setMemberWait(null);
    setMemberGroupId('');
    setMembers([]);
    setMemberNextCursor('');
    setMemberAddressDraft('');
    setInvitesGroupId('');
    setAdminsGroupId('');
    setRevealed(null);
    setBusy(false);
    setStatus('');
    if (autoLoad && !createOnly) void loadGroups();
  }, [autoLoad, createOnly, signedAccount, targetKey]);

  const runMutation = async (
    operation: () => Promise<unknown>,
    success: string | ((result: unknown) => string),
    updateLocalGroups?: LocalGroupUpdater,
  ): Promise<boolean> => {
    const requestTargetKey = targetKey;
    const requestGeneration = targetGeneration;
    setBusy(true);
    setStatus('');
    try {
      const result = await operation();
      if (!isCurrentTarget(requestTargetKey, requestGeneration)) return false;
      if (updateLocalGroups) setGroups((current) => updateLocalGroups(current, result));
      else await loadGroups();
      if (!isCurrentTarget(requestTargetKey, requestGeneration)) return false;
      setStatus(typeof success === 'function' ? success(result) : success);
      onGroupsChanged?.();
      return true;
    } catch (error) {
      if (!isCurrentTarget(requestTargetKey, requestGeneration)) return false;
      setStatus(groupRequestProblem(error, tr('Worker group request failed.')));
      return false;
    } finally {
      if (isCurrentTarget(requestTargetKey, requestGeneration)) setBusy(false);
    }
  };

  const handleCreate = () => {
    const label = createDraft.label.trim();
    if (!label) {
      setStatus(tr('Group label is required.'));
      return;
    }
    const { removalAuth } = createDraft;
    const password = offersChoices && createDraft.joinMode === 'group_password' ? createDraft.groupPassword : '';
    let passwordSaved: WorkerGroup | null = null;
    void runMutation(
      async () => {
        const result = await createWorkerGroup({
          group: {
            ...buildGroupInput(createDraft, label, offersChoices),
            // A Worker before several admins takes one.
            ...(offersGroupAdmins
              ? { adminAddresses: createDraft.adminAddresses }
              : { adminAddress: createDraft.adminAddresses[0] || '' }),
          },
          sessionId: normalizedSessionId,
          sessionSlug: normalizedSessionSlug,
          postSignedRequest: postExactSignedRequest,
        });
        if (!password) return result;
        // The group exists before its password does; until the password is set, it admits no one.
        try {
          const created = savedGroup(result);
          const passwordCopyId = await keepNewGroupPassword(
            target,
            { groupId: String(created.groupId), joinMode: 'group_password' },
            password,
          );
          const saved = await saveWorkerGroupPassword({
            password,
            passwordCopyId,
            groupId: String(created.groupId),
            sessionId: normalizedSessionId,
            sessionSlug: normalizedSessionSlug,
            postSignedRequest: postExactSignedRequest,
          });
          passwordSaved = { ...created, ...saved } as WorkerGroup;
          return { ...result, group: passwordSaved };
        } catch {
          return result;
        }
      },
      (result) =>
        password && !passwordSaved
          ? tr('Group created, but its password wasn’t set. Use Password on the group to set it.')
          : withRemovalAuthNotice(tr('Group created.'), removalAuth, savedGroup(result).removalAuth),
      (current, result) => {
        const created = normalizeWorkerGroupsAdminPayload(
          { groups: [asRecord(result).group] },
          normalizedSessionSlug,
        )[0];
        return created ? [...current.filter((group) => group.groupId !== created.groupId), created] : current;
      },
    ).then((created) => {
      if (!created) return;
      setCreateDraft((current) => (current === createDraft ? emptyDraft(signedAccount, defaultGroupTags) : current));
      if (passwordSaved) setRevealed({ group: passwordSaved, password });
    });
  };

  const startEdit = (group: WorkerGroup) => {
    setEditingGroupId(group.groupId);
    setEditDraft({
      label: group.label,
      description: group.description || '',
      imageUrl: group.imageUrl || '',
      tags: group.tags || [],
      documentURLs: group.documentURLs || [],
      memberLimit: group.memberLimit ? String(group.memberLimit) : '',
      joinEndsAt: toLocalDateTimeInput(group.joinEndsAt),
      adminAddresses: offersGroupAdmins ? [] : (group.adminAddresses || []).slice(0, 1),
      joinMode: group.joinMode,
      listed: isWorkerGroupListed(group),
      groupPassword: '',
      memberVisibility: group.memberVisibility,
      removalAuth: group.removalAuth || 'both',
    });
  };

  const patchGroup = (patch: Partial<WorkerGroup> & { groupId: string }) =>
    setGroups((current) => current.map((group) => (group.groupId === patch.groupId ? { ...group, ...patch } : group)));

  const handleSave = () => {
    const label = editDraft.label.trim();
    if (!editingGroupId || !label) {
      setStatus(tr('Group label is required.'));
      return;
    }
    const { removalAuth } = editDraft;
    // The update reply has no admin-only fields (password set, link counts). Keep them; a new join mode can
    // change what they hold, so then the list is read again.
    const modeChanged = groups.find((group) => group.groupId === editingGroupId)?.joinMode !== editDraft.joinMode;
    void runMutation(
      () =>
        updateWorkerGroup({
          groupId: editingGroupId,
          group: {
            ...buildGroupInput(editDraft, label, offersChoices),
            // A Worker that keeps one admin records whoever saves a group sent none, so its admin always goes along.
            ...(offersGroupAdmins ? {} : { adminAddress: (editDraft.adminAddresses[0] || '').trim() }),
          },
          sessionId: normalizedSessionId,
          sessionSlug: normalizedSessionSlug,
          postSignedRequest: postExactSignedRequest,
        }),
      (result) => withRemovalAuthNotice(tr('Group updated.'), removalAuth, savedGroup(result).removalAuth),
      modeChanged
        ? undefined
        : (current, result) => {
            const updated = normalizeWorkerGroupsAdminPayload(
              { groups: [asRecord(result).group] },
              normalizedSessionSlug,
            )[0];
            return updated
              ? current.map((group) => (group.groupId === updated.groupId ? { ...group, ...updated } : group))
              : current;
          },
    ).then((updated) => {
      if (updated && latestEditDraft.current === editDraft) setEditingGroupId('');
    });
  };

  // Only the most recent selection can update the member list, even for A → B → A.
  const beginMemberRequest = () => {
    setMemberWait(null);
    const request = ++memberRequest.current;
    return () => mounted.current && request === memberRequest.current && isCurrentTarget(targetKey, targetGeneration);
  };

  const loadMembers = async (groupId: string, cursor = '', currentRequest = beginMemberRequest(), savedStatus = '') => {
    if (groupId !== memberGroupId) {
      setMemberGroupId(groupId);
      setMembers([]);
      setMemberNextCursor('');
      setMemberAddressDraft('');
    }
    setBusy(true);
    // The change is already saved, even if the admin cancels the wait for the refreshed list.
    setStatus(savedStatus);
    try {
      const payload = await listWorkerGroupMembers({
        groupId,
        cursor,
        sessionId: normalizedSessionId,
        sessionSlug: normalizedSessionSlug,
        postSignedRequest: postExactSignedRequest,
      });
      if (!currentRequest()) return;
      const nextMembers = normalizeWorkerGroupMembersAdminPayload(payload, normalizedSessionSlug);
      setMembers((current) => {
        if (!cursor) return nextMembers;
        const seen = new Set(current.map(memberIdentity));
        return [
          ...current,
          ...nextMembers.filter((candidate) => {
            const identity = memberIdentity(candidate);
            if (seen.has(identity)) return false;
            seen.add(identity);
            return true;
          }),
        ];
      });
      setMemberNextCursor(String(asRecord(payload).nextCursor || ''));
    } catch (error) {
      if (!currentRequest()) return;
      const failure = error instanceof Error ? error.message : tr('Could not load group members.');
      setStatus([savedStatus, failure].filter(Boolean).join(' '));
    } finally {
      if (currentRequest()) setBusy(false);
    }
  };

  const mutateMember = async (mode: 'add' | 'remove', address: string) => {
    const normalizedAddress = address.trim();
    if (!memberGroupId || !/^0x[0-9a-fA-F]{40}$/.test(normalizedAddress)) {
      setStatus(tr('Enter a valid EVM address.'));
      return;
    }
    const currentRequest = beginMemberRequest();
    setBusy(true);
    setStatus('');
    try {
      const args = {
        groupId: memberGroupId,
        principal: { kind: 'evm_address' as const, address: normalizedAddress },
        sessionId: normalizedSessionId,
        sessionSlug: normalizedSessionSlug,
        postSignedRequest: postExactSignedRequest,
      };
      if (mode === 'add') await addWorkerGroupMember(args);
      else await removeWorkerGroupMember(args);
      if (!currentRequest()) return;
      if (mode === 'add') setMemberAddressDraft((current) => (current === address ? '' : current));
      await loadMembers(
        memberGroupId,
        '',
        currentRequest,
        mode === 'add' ? tr('Member added.') : tr('Member removed.'),
      );
    } catch (error) {
      if (!currentRequest()) return;
      setStatus(error instanceof Error ? error.message : tr('Worker group member request failed.'));
    } finally {
      if (currentRequest()) setBusy(false);
    }
  };

  // One admin added or removed. The reply holds the group's new admins, so nothing is read again, not even
  // when someone removes themselves.
  const changeAdmin = (groupId: string, mode: 'add' | 'remove', address: string): Promise<boolean> => {
    const admin = address.trim();
    if (!isAddress(admin)) {
      setStatus(tr('Enter a valid EVM address.'));
      return Promise.resolve(false);
    }
    const request = {
      groupId,
      admin,
      sessionId: normalizedSessionId,
      sessionSlug: normalizedSessionSlug,
      postSignedRequest: postExactSignedRequest,
    };
    return runMutation(
      () => (mode === 'add' ? addWorkerGroupAdmin(request) : removeWorkerGroupAdmin(request)),
      mode === 'add' ? tr('Admin added.') : tr('Admin removed.'),
      (current, result) => {
        const changed = asRecord(result).group as WorkerGroup | undefined;
        return current.map((group) =>
          group.groupId === changed?.groupId ? { ...group, adminAddresses: changed.adminAddresses } : group,
        );
      },
    );
  };

  if (!ready) {
    return (
      <section className={styles.panel} data-testid="ce-admin-worker-groups">
        <div className={styles.panelTitle}>{title}</div>
        <div className={styles.panelSubtitle}>{description}</div>
        <div className={styles.statusNote}>
          {tr('Connect the configured worker admin wallet to manage access groups.')}
        </div>
      </section>
    );
  }

  const memberGroup = groups.find((group) => group.groupId === memberGroupId);
  const memberGroupRemovalAuth = memberGroup?.removalAuth || 'both';
  const adminsMayRemoveMembers = workerGroupAdminsMayRemove({ removalAuth: memberGroupRemovalAuth });
  const memberCounts = (group: WorkerGroup) => ({
    count: Number.isSafeInteger(group.memberCount) ? String(group.memberCount) : '–',
    limit: Math.min(group.memberLimit || sessionCeiling, memberLimitMax),
  });

  const createForm = (
    <WorkerGroupCreateForm
      busy={busy}
      description={createDraft.description}
      descriptionTestId="ce-admin-worker-group-create-description"
      imageTestId="ce-admin-worker-group-create-image"
      imageUrl={createDraft.imageUrl}
      tags={createDraft.tags}
      documentURLs={createDraft.documentURLs}
      memberLimit={createDraft.memberLimit}
      joinEndsAt={createDraft.joinEndsAt}
      adminAddresses={createDraft.adminAddresses}
      offersGroupAdmins={offersGroupAdmins}
      joinMode={createDraft.joinMode}
      joinModeTestId="ce-admin-worker-group-create-mode"
      joinModes={joinModes}
      listed={createDraft.listed}
      onListedChange={offersChoices ? (value) => setCreateDraft((draft) => ({ ...draft, listed: value })) : undefined}
      groupPassword={createDraft.groupPassword}
      onGroupPasswordChange={
        offersChoices ? (value) => setCreateDraft((draft) => ({ ...draft, groupPassword: value })) : undefined
      }
      memberLimitMax={memberLimitMax}
      label={createDraft.label}
      labelTestId="ce-admin-worker-group-create-label"
      memberVisibility={createDraft.memberVisibility}
      memberVisibilityTestId="ce-admin-worker-group-create-visibility"
      removalAuth={createDraft.removalAuth}
      removalAuthTestId="ce-admin-worker-group-create-removal-auth"
      sessionName={sessionName}
      sessionSlug={normalizedSessionSlug}
      status={createOnly ? status : ''}
      submitTestId="ce-admin-worker-group-create-submit"
      onDescriptionChange={(value) => setCreateDraft((draft) => ({ ...draft, description: value }))}
      onDocumentURLsChange={(value) => setCreateDraft((draft) => ({ ...draft, documentURLs: value }))}
      onImageFileUpload={(file) =>
        uploadWorkerGroupImage({
          file,
          sessionSlug: normalizedSessionSlug,
          sessionConfig,
          workerUrl: normalizedWorkerUrl,
          credentialToken: workerToken,
          context: workerAuthContext,
        })
      }
      onImageUrlChange={(value) => setCreateDraft((draft) => ({ ...draft, imageUrl: value }))}
      onJoinEndsAtChange={(value) => setCreateDraft((draft) => ({ ...draft, joinEndsAt: value }))}
      onJoinModeChange={(value) => setCreateDraft((draft) => withJoinMode(draft, value))}
      onLabelChange={(value) => setCreateDraft((draft) => ({ ...draft, label: value }))}
      onMemberLimitChange={(value) => setCreateDraft((draft) => ({ ...draft, memberLimit: value }))}
      onMemberVisibilityChange={(value) =>
        setCreateDraft((draft) => ({
          ...draft,
          memberVisibility: value,
        }))
      }
      onRemovalAuthChange={(value) => setCreateDraft((draft) => ({ ...draft, removalAuth: value }))}
      onAdminAddressesChange={(value) => setCreateDraft((draft) => ({ ...draft, adminAddresses: value }))}
      onTagsChange={(value) => setCreateDraft((draft) => ({ ...draft, tags: value }))}
      onReset={() => {
        setCreateDraft(emptyDraft(signedAccount));
        setStatus('');
      }}
      onSubmit={handleCreate}
    />
  );

  const reveal = revealed ? (
    <WorkerGroupPasswordReveal
      group={revealed.group}
      password={revealed.password}
      sessionSlug={normalizedSessionSlug}
      workerUrl={inviteWorker}
      onDone={() => setRevealed(null)}
    />
  ) : null;

  if (createOnly)
    return (
      <>
        {createForm}
        {reveal}
      </>
    );

  return (
    <section className={styles.panel} data-testid="ce-admin-worker-groups">
      <div className={styles.panelHeader}>
        <div className={styles.panelTitleGroup}>
          <div className={styles.panelTitle}>{title}</div>
          <div className={styles.panelSubtitle}>{description}</div>
        </div>
        <Button
          className={styles.subtleActionButton}
          size="sm"
          color="secondary"
          outline
          disabled={busy}
          onClick={() => void loadGroups()}
        >
          {tr('Refresh')}
        </Button>
      </div>

      {voiceEnabled && ready && signedAccount && groups.some((group) => group.joinMode !== 'open') ? (
        <Suspense fallback={null}>
          <GroupVoiceSetup
            key={targetKey}
            groups={groups}
            onLoaded={setGroups}
            target={target}
            onChange={(patch) => {
              patchGroup(patch);
              if (patch.groupId === memberGroupId) void loadMembers(memberGroupId);
              onGroupsChanged?.();
            }}
          />
        </Suspense>
      ) : null}
      {onlyGroupId || createFolded ? null : createForm}
      {reveal}

      <div className={styles.grid}>
        {groups.map((group) => (
          <div key={group.groupId} className={styles.statusItem}>
            {group.imageUrl ? (
              <WorkerGroupImage
                src={group.imageUrl}
                alt=""
                className={styles.workerGroupImage}
                context={workerAuthContext}
                sessionConfig={sessionConfig}
                sessionSlug={normalizedSessionSlug}
                testId="ce-admin-worker-group-image"
                workerToken={workerToken}
                workerUrl={normalizedWorkerUrl}
              />
            ) : null}
            <strong title={group.groupId}>{group.label}</strong>
            {group.description ? <span>{group.description}</span> : null}
            <span>{WORKER_GROUP_JOIN_LABELS[group.joinMode]}</span>
            {isWorkerGroupListed(group) ? null : <span>{tr('Not in the group list')}</span>}
            {group.joinMode === 'group_password' && group.passwordSet === false ? (
              <span>{tr('No password yet: no one can join.')}</span>
            ) : null}
            {group.joinMode === 'one_use' && group.invites ? (
              <span>
                {tr('Links: {unused} unused, {used} used', { unused: group.invites.unused, used: group.invites.used })}
              </span>
            ) : null}
            <span>{VISIBLE_TO[group.memberVisibility]}</span>
            <span>
              {tr('Who can remove members: {who}', {
                who: WORKER_GROUP_REMOVAL_AUTH_LABELS[group.removalAuth || 'both'],
              })}
            </span>
            {group.tags?.length ? <span>{tr('Tags: {tags}', { tags: group.tags.join(', ') })}</span> : null}
            {group.documentURLs?.map((url) => (
              <a key={url} href={url} target="_blank" rel="noreferrer">
                {url}
              </a>
            ))}
            <span>
              {group.memberLimit
                ? tr('Members: {count} / {limit}', memberCounts(group))
                : sessionCeiling
                  ? tr('Members: {count} / {limit} (the session’s limit)', memberCounts(group))
                  : `${tr('Members:')} ${memberCounts(group).count}`}
            </span>
            {group.joinEndsAt ? (
              <span>
                {tr('Join deadline: {deadline}', {
                  deadline: new Date(group.joinEndsAt).toLocaleString(displayLocale()),
                })}
              </span>
            ) : null}
            {group.adminAddresses?.length ? (
              <span title={group.adminAddresses.join('\n')}>
                {tr('Admins: {admins}', {
                  admins: group.adminAddresses.map((address) => getShortenedAddress(address, false)).join(', '),
                })}
              </span>
            ) : null}
            {ready &&
              invites.sharesAnswers &&
              invites.admits(group.groupId) &&
              (group.joinMode === 'group_password' || group.joinMode === 'one_use') && (
                <span>{tr('Anyone with the invite link can read everyone’s answers before signing in.')}</span>
              )}
            <div className={styles.groupActions}>
              <Button
                className={styles.subtleActionButton}
                size="sm"
                color="secondary"
                outline
                onClick={() => startEdit(group)}
                aria-label={tr('Edit {group}', { group: group.label })}
              >
                {tr('Edit')}
              </Button>{' '}
              <Button
                className={styles.subtleActionButton}
                size="sm"
                color="secondary"
                outline
                onClick={() => void loadMembers(group.groupId)}
                aria-label={tr('Manage {group} members', { group: group.label })}
              >
                {tr('Members')}
              </Button>{' '}
              {offersGroupAdmins ? (
                <>
                  <Button
                    className={styles.subtleActionButton}
                    size="sm"
                    color="secondary"
                    outline
                    aria-expanded={adminsGroupId === group.groupId}
                    aria-label={tr('Admins of {group}', { group: group.label })}
                    onClick={() => setAdminsGroupId((current) => (current === group.groupId ? '' : group.groupId))}
                  >
                    {tr('Admins')}
                  </Button>{' '}
                </>
              ) : null}
              {invites.admits(group.groupId) &&
              voiceEnabled &&
              ready &&
              signedAccount &&
              (group.joinMode === 'one_use' || (group.joinMode === 'group_password' && group.passwordCopyId)) ? (
                <SavedGroupLinks
                  key={JSON.stringify([
                    targetKey,
                    group.groupId,
                    group.joinMode,
                    group.joinEndsAt,
                    group.passwordCopyId,
                    group.invites,
                  ])}
                  group={group}
                  target={target}
                  inviteWorker={inviteWorker}
                />
              ) : null}
              {offersChoices && workerGroupNeedsSecret(group) ? (
                <>
                  <Button
                    className={styles.subtleActionButton}
                    size="sm"
                    color="secondary"
                    outline
                    aria-expanded={invitesGroupId === group.groupId}
                    aria-label={
                      group.joinMode === 'one_use'
                        ? tr('Invites for {group}', { group: group.label })
                        : tr('Password for {group}', { group: group.label })
                    }
                    onClick={() => setInvitesGroupId((current) => (current === group.groupId ? '' : group.groupId))}
                  >
                    {group.joinMode === 'one_use'
                      ? tr('Invites')
                      : group.passwordSet
                        ? tr('Change password')
                        : tr('Password')}
                  </Button>{' '}
                </>
              ) : null}
              {ready && invites.admits(group.groupId) && (
                <AdminGroupInviteLink
                  key={JSON.stringify([
                    targetKey,
                    invites.audience,
                    invites.sharesAnswers,
                    group.groupId,
                    group.joinMode,
                    group.passwordCopyId,
                    group.passwordSet,
                    passwordVersions[group.groupId],
                    group.joinEndsAt,
                  ])}
                  group={group}
                  target={target}
                  inviteWorker={inviteWorker}
                  requiresProof={!!invites.audience?.length}
                />
              )}
              <Button
                className={styles.dangerActionButton}
                size="sm"
                color="danger"
                outline
                aria-label={tr('Delete {group}', { group: group.label })}
                onClick={() => {
                  if (window.confirm(tr('Delete {group}?', { group: group.label }))) {
                    void runMutation(
                      () =>
                        deleteWorkerGroup({
                          groupId: group.groupId,
                          sessionId: normalizedSessionId,
                          sessionSlug: normalizedSessionSlug,
                          postSignedRequest: postExactSignedRequest,
                        }),
                      tr('Group deleted.'),
                      (current) => current.filter((candidate) => candidate.groupId !== group.groupId),
                    );
                  }
                }}
              >
                {tr('Delete')}
              </Button>
            </div>
          </div>
        ))}
      </div>
      {createFolded && !onlyGroupId && createForm ? (
        <>
          <div>
            <Button
              className={styles.actionButton}
              aria-expanded={creating}
              data-testid="ce-admin-worker-group-new"
              onClick={() => setCreating((open) => !open)}
            >
              {tr('New group')}
            </Button>
          </div>
          {creating ? createForm : null}
        </>
      ) : null}

      {(() => {
        const group = groups.find((candidate) => candidate.groupId === invitesGroupId);
        return group && workerGroupNeedsSecret(group) ? (
          <WorkerGroupInvitesPanel
            account={signedAccount}
            key={JSON.stringify([targetKey, group.groupId, group.joinMode])}
            group={group}
            sessionId={normalizedSessionId}
            sessionSlug={normalizedSessionSlug}
            workerUrl={normalizedWorkerUrl}
            inviteWorker={inviteWorker}
            postSignedRequest={postExactSignedRequest}
            requiresProof={invites.audience?.includes(group.groupId)}
            passwordVersion={passwordVersions[group.groupId]}
            onGroupChanged={(patch) => {
              if (patch.passwordSet) {
                // Replacing a password invalidates previously displayed links even
                // if neither response has a copy id. Never use a password as a key.
                const id = patch.groupId;
                setRevealed((old) => (old?.group.groupId === id ? null : old));
                setPasswordVersions((v) => ({ ...v, [id]: (v[id] || 0) + 1 }));
              }
              patchGroup(patch);
            }}
          />
        ) : null;
      })()}

      {(() => {
        const group = offersGroupAdmins ? groups.find((candidate) => candidate.groupId === adminsGroupId) : undefined;
        return group ? (
          <WorkerGroupAdminsEditor
            key={group.groupId}
            group={group}
            busy={busy}
            onChange={(mode, address) => changeAdmin(group.groupId, mode, address)}
          />
        ) : null;
      })()}

      {editingGroupId ? (
        <div className={styles.formRow}>
          <FormGroup>
            <Label for="worker-group-edit-label">{tr('Edit label')}</Label>
            <Input
              id="worker-group-edit-label"
              data-testid="ce-admin-worker-group-edit-label"
              value={editDraft.label}
              onChange={(event) => setEditDraft((draft) => ({ ...draft, label: event.target.value }))}
            />
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-description">{tr('Edit description')}</Label>
            <Input
              id="worker-group-edit-description"
              type="textarea"
              data-testid="ce-admin-worker-group-edit-description"
              value={editDraft.description}
              onChange={(event) => setEditDraft((draft) => ({ ...draft, description: event.target.value }))}
            />
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-image">{tr('Edit image URL')}</Label>
            <Input
              id="worker-group-edit-image"
              type="url"
              data-testid="ce-admin-worker-group-edit-image"
              value={editDraft.imageUrl}
              onChange={(event) => setEditDraft((draft) => ({ ...draft, imageUrl: event.target.value }))}
            />
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-tags">{tr('Tags')}</Label>
            <Input
              id="worker-group-edit-tags"
              value={editDraft.tags.join(', ')}
              placeholder={tr('research, reviewers')}
              onChange={(event) =>
                setEditDraft((draft) => ({
                  ...draft,
                  tags: event.target.value
                    .split(',')
                    .map((tag) => tag.trim())
                    .filter(Boolean)
                    .slice(0, 20),
                }))
              }
            />
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-document-urls">{tr('Reference URLs')}</Label>
            <Input
              id="worker-group-edit-document-urls"
              type="textarea"
              value={editDraft.documentURLs.join('\n')}
              placeholder={tr('One HTTPS URL per line')}
              onChange={(event) =>
                setEditDraft((draft) => ({
                  ...draft,
                  documentURLs: event.target.value
                    .split(/\r?\n/)
                    .map((url) => url.trim())
                    .filter(Boolean)
                    .slice(0, 10),
                }))
              }
            />
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-mode">{tr('Who can join')}</Label>
            <WorkerGroupJoinModeHelp modes={joinModes} />
            <Input
              id="worker-group-edit-mode"
              type="select"
              value={editDraft.joinMode}
              onChange={(event) =>
                setEditDraft((draft) => withJoinMode(draft, event.target.value as WorkerGroupJoinMode))
              }
            >
              <WorkerGroupJoinModeOptions modes={joinModes} />
            </Input>
          </FormGroup>
          {offersChoices && editDraft.joinMode !== 'open' ? (
            <FormGroup check>
              <Input
                id="worker-group-edit-listed"
                type="checkbox"
                checked={editDraft.listed}
                onChange={(event) => setEditDraft((draft) => ({ ...draft, listed: event.target.checked }))}
              />{' '}
              <Label check for="worker-group-edit-listed">
                {tr('Show in the group list')}
              </Label>
              <WorkerGroupListedHelp />
            </FormGroup>
          ) : null}
          <FormGroup>
            <Label for="worker-group-edit-member-limit">{tr('Member limit')}</Label>
            <Input
              id="worker-group-edit-member-limit"
              type="number"
              min="1"
              max={memberLimitMax}
              value={editDraft.memberLimit}
              onChange={(event) => setEditDraft((draft) => ({ ...draft, memberLimit: event.target.value }))}
            />
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-join-end">{tr('Join deadline')}</Label>
            <Input
              id="worker-group-edit-join-end"
              type="datetime-local"
              value={editDraft.joinEndsAt}
              onChange={(event) => setEditDraft((draft) => ({ ...draft, joinEndsAt: event.target.value }))}
            />
          </FormGroup>
          {offersGroupAdmins ? null : (
            <FormGroup>
              <Label for="worker-group-edit-admin-address">{tr('Group admin address')}</Label>
              <WorkerGroupAdminsHelp runGroup={false} />
              <Input
                id="worker-group-edit-admin-address"
                data-testid="ce-admin-worker-group-edit-admin-address"
                value={editDraft.adminAddresses[0] || ''}
                onChange={(event) => setEditDraft((draft) => ({ ...draft, adminAddresses: [event.target.value] }))}
              />
            </FormGroup>
          )}
          <FormGroup>
            <Label for="worker-group-edit-visibility">{tr('Group visibility')}</Label>
            <Input
              id="worker-group-edit-visibility"
              type="select"
              value={editDraft.memberVisibility}
              onChange={(event) =>
                setEditDraft((draft) => ({
                  ...draft,
                  memberVisibility: event.target.value as WorkerGroupMemberVisibility,
                }))
              }
            >
              <option value="admin_only">{tr('Admins only')}</option>
              <option value="members">{tr('Group members')}</option>
              <option value="session">{tr('All session members')}</option>
            </Input>
          </FormGroup>
          <FormGroup>
            <Label for="worker-group-edit-removal-auth">{tr('Who can remove members')}</Label>
            <WorkerGroupRemovalAuthHelp />
            <Input
              id="worker-group-edit-removal-auth"
              type="select"
              data-testid="ce-admin-worker-group-edit-removal-auth"
              value={editDraft.removalAuth}
              onChange={(event) =>
                setEditDraft((draft) => ({ ...draft, removalAuth: event.target.value as WorkerGroupRemovalAuth }))
              }
            >
              <WorkerGroupRemovalAuthOptions />
            </Input>
          </FormGroup>
          <Button color="primary" disabled={busy} onClick={handleSave}>
            {tr('Save group')}
          </Button>
        </div>
      ) : null}

      {status ? (
        <div className={styles.statusNote} role="status">
          {status}
        </div>
      ) : null}
      {memberGroupId ? (
        <div>
          <div className={styles.panelSubtitle}>
            {tr('Members of {group}', { group: memberGroup?.label || memberGroupId })}
          </div>
          {adminsMayRemoveMembers ? null : (
            <div className={styles.panelSubtitle} data-testid="ce-admin-worker-group-members-removal-auth">
              {tr('Who can remove members: {who}', { who: WORKER_GROUP_REMOVAL_AUTH_LABELS[memberGroupRemovalAuth] })}
            </div>
          )}
          <div className={styles.formRow}>
            <Input
              data-testid="ce-admin-worker-group-member-address"
              value={memberAddressDraft}
              disabled={!!memberWait}
              placeholder="0x…"
              onChange={(event) => setMemberAddressDraft(event.target.value)}
            />
            <Button color="primary" disabled={busy} onClick={() => void mutateMember('add', memberAddressDraft)}>
              {tr('Add member')}
            </Button>
          </div>
          {memberWait && (
            <div className={styles.memberRetry}>
              <span role="timer">
                {memberWait.label} ·{' '}
                {tr('Retrying in {seconds}s', { seconds: Math.max(0, SIGN_IN_LIMIT_WINDOW_MS / 1000 - elapsed) })}
              </span>
              <Button
                className={styles.subtleActionButton}
                size="sm"
                color="secondary"
                outline
                onClick={() => {
                  memberRequest.current++;
                  memberWait.controller.abort();
                  setMemberWait(null);
                  setBusy(false);
                }}
              >
                {tr('Cancel')}
              </Button>
            </div>
          )}
          {members.map((member) => {
            const address = memberAddress(member);
            return (
              <div key={member.principalKey || address} className={styles.statusItem}>
                <span>{address || member.principalKey}</span>
                {address && adminsMayRemoveMembers ? (
                  <Button
                    className={styles.dangerActionButton}
                    size="sm"
                    color="danger"
                    outline
                    disabled={busy}
                    aria-label={tr('Remove {address}', { address })}
                    onClick={() => void mutateMember('remove', address)}
                  >
                    {tr('Remove')}
                  </Button>
                ) : null}
              </div>
            );
          })}
          {memberNextCursor ? (
            <Button
              className={styles.subtleActionButton}
              size="sm"
              color="secondary"
              outline
              disabled={busy}
              data-testid="ce-admin-worker-group-members-load-more"
              onClick={() => void loadMembers(memberGroupId, memberNextCursor)}
            >
              {tr('Load more members')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

export default AdminWorkerGroupsPanel;
