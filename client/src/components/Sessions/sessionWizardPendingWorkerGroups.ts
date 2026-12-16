import {
  isSafeHttpsUrl,
  WORKER_GROUP_REMOVAL_AUTHS,
  type WorkerGroupCreateInput,
  type WorkerGroupJoinMode,
  type WorkerGroupMemberVisibility,
  type WorkerGroupRemovalAuth,
} from '../../domains/worker/workerGroupPorts';
import { validateWorkerGroupImageFile } from '../../domains/worker/workerGroupImageUpload';
import { groupMemberLimitMax, WORKER_GROUP_MEMBER_CEILING_FIELD } from '@ce-shared/workerGroupJoin.mjs';
import { hasDefaultGroupTags } from '../../utilities/session/workerGroupTags';
import { generateSessionId } from './sessionWizardCoreUtils';
import { displayLocale, tr } from '../../utilities/i18n/translate';

export const MAX_PENDING_WORKER_GROUP_DRAFTS = 100;

export type PendingWorkerGroupDraft = {
  groupId: string;
  label: string;
  description: string;
  imageUrl: string;
  imageFile?: Blob | null;
  /** A category is published as the first tag, matching the session’s group list. */
  category?: string;
  tags: string[];
  documentURLs: string[];
  memberLimit: string;
  joinEndsAt: string;
  adminAddress: string;
  joinMode: WorkerGroupJoinMode;
  memberVisibility: WorkerGroupMemberVisibility;
  removalAuth: WorkerGroupRemovalAuth;
};

const toText = (value: unknown): string => String(value ?? '').trim();

/** The most a group's own member limit may be, from "Most members in a group" as typed on /new; blank or invalid is no ceiling. */
export const resolveDraftGroupMemberCeiling = (value: unknown): number =>
  groupMemberLimitMax({ [WORKER_GROUP_MEMBER_CEILING_FIELD]: Number(toText(value) || NaN) });

const isBlob = (value: unknown): value is Blob => typeof Blob !== 'undefined' && value instanceof Blob;

const normalizeTags = (value: unknown): string[] => {
  const seen = new Set<string>();
  return (Array.isArray(value) ? value : [])
    .map(toText)
    .filter((tag) => {
      const key = tag.toLowerCase();
      if (!tag || tag.length > 64 || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
};

const normalizeDocumentURLs = (value: unknown): string[] => {
  const seen = new Set<string>();
  return (Array.isArray(value) ? value : [])
    .map(toText)
    .filter((url) => {
      if (!isSafeHttpsUrl(url) || seen.has(url)) return false;
      seen.add(url);
      return true;
    })
    .slice(0, 10);
};

const normalizeJoinMode = (value: unknown): WorkerGroupJoinMode =>
  value === 'admin_add' || value === 'one_use' || value === 'group_password' ? value : 'open';

const normalizeMemberVisibility = (value: unknown, joinMode: WorkerGroupJoinMode): WorkerGroupMemberVisibility => {
  if (joinMode === 'open' && value === 'admin_only') return 'session';
  if (value === 'admin_only' || value === 'members') return value;
  return 'session';
};

// Drafts saved before the setting existed keep the rule every group had then.
const normalizeRemovalAuth = (value: unknown): WorkerGroupRemovalAuth =>
  (WORKER_GROUP_REMOVAL_AUTHS as readonly unknown[]).includes(value) ? (value as WorkerGroupRemovalAuth) : 'both';

export const createPendingWorkerGroupDraft = (
  label: unknown,
  overrides: Partial<PendingWorkerGroupDraft> = {},
): PendingWorkerGroupDraft => {
  const joinMode = normalizeJoinMode(overrides.joinMode);
  return {
    groupId: toText(overrides.groupId) || generateSessionId(),
    label: toText(label).slice(0, 120),
    description: toText(overrides.description).slice(0, 500),
    imageUrl: toText(overrides.imageUrl).slice(0, 2048),
    ...(isBlob(overrides.imageFile) ? { imageFile: overrides.imageFile } : {}),
    ...(toText(overrides.category) ? { category: toText(overrides.category) } : {}),
    tags: normalizeTags(overrides.tags),
    documentURLs: normalizeDocumentURLs(overrides.documentURLs),
    memberLimit: toText(overrides.memberLimit),
    joinEndsAt: toText(overrides.joinEndsAt),
    adminAddress: toText(overrides.adminAddress),
    joinMode,
    memberVisibility: normalizeMemberVisibility(overrides.memberVisibility, joinMode),
    removalAuth: normalizeRemovalAuth(overrides.removalAuth),
  };
};

export const normalizePendingWorkerGroupDrafts = (value: unknown): PendingWorkerGroupDraft[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const drafts: PendingWorkerGroupDraft[] = [];
  value.slice(0, MAX_PENDING_WORKER_GROUP_DRAFTS).forEach((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const source = entry as Partial<PendingWorkerGroupDraft>;
    const groupId = toText(source.groupId).toLowerCase();
    if (!groupId || groupId.length > 80 || !/^[a-z0-9][a-z0-9._-]*$/.test(groupId) || seen.has(groupId)) return;
    seen.add(groupId);
    drafts.push(createPendingWorkerGroupDraft(source.label, { ...source, groupId }));
  });
  return drafts;
};

export const validatePendingWorkerGroupDrafts = (value: unknown, memberCeiling: number): string[] => {
  const source = Array.isArray(value) ? value : [];
  const normalized = normalizePendingWorkerGroupDrafts(source);
  const issues: string[] = [];
  if (source.length > MAX_PENDING_WORKER_GROUP_DRAFTS) {
    issues.push(tr('A session can queue at most {max} Groups.', { max: MAX_PENDING_WORKER_GROUP_DRAFTS }));
  }
  if (normalized.length !== Math.min(source.length, MAX_PENDING_WORKER_GROUP_DRAFTS)) {
    issues.push(tr('One or more queued Groups have an invalid or duplicate draft ID.'));
  }
  source.slice(0, MAX_PENDING_WORKER_GROUP_DRAFTS).forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const raw = entry as Partial<PendingWorkerGroupDraft>;
    const number = index + 1;
    if (toText(raw.label).length > 120)
      issues.push(tr('Group {number} name must be 120 characters or fewer.', { number }));
    if (toText(raw.description).length > 500) {
      issues.push(tr('Group {number} description must be 500 characters or fewer.', { number }));
    }
    const imageUrl = toText(raw.imageUrl);
    if (imageUrl && !isSafeHttpsUrl(imageUrl)) {
      issues.push(tr('Group {number} image must use a public HTTPS URL.', { number }));
    }
    if (raw.imageFile != null) {
      const imageIssue = validateWorkerGroupImageFile(raw.imageFile);
      if (imageIssue) issues.push(tr('Group {number} image: {issue}', { number, issue: imageIssue }));
    }
    const category = toText(raw.category);
    if (
      category.length > 64 ||
      (raw.category != null && typeof raw.category !== 'string') ||
      (raw.tags != null &&
        (!Array.isArray(raw.tags) ||
          normalizeTags(raw.tags).length !== raw.tags.length ||
          (category &&
            raw.tags.length === 20 &&
            !raw.tags.some((t) => toText(t).toLowerCase() === category.toLowerCase()))))
    ) {
      issues.push(tr('Group {number} tags must be unique, non-empty, and 64 characters or fewer.', { number }));
    }
    if (
      raw.documentURLs != null &&
      (!Array.isArray(raw.documentURLs) ||
        raw.documentURLs.length > 10 ||
        normalizeDocumentURLs(raw.documentURLs).length !== raw.documentURLs.length)
    ) {
      issues.push(tr('Group {number} references must be unique public HTTPS URLs.', { number }));
    }
    const memberLimit = toText(raw.memberLimit);
    const memberLimitNumber = Number(memberLimit);
    if (
      memberLimit &&
      (!Number.isSafeInteger(memberLimitNumber) || memberLimitNumber < 1 || memberLimitNumber > memberCeiling)
    ) {
      issues.push(
        tr('Group {number} member limit must be a whole number from 1 to {max}, the most members in a group.', {
          number,
          max: memberCeiling.toLocaleString(displayLocale('en-US')),
        }),
      );
    }
    const joinEndsAt = toText(raw.joinEndsAt);
    const joinEndsAtTime = joinEndsAt ? new Date(joinEndsAt).getTime() : 0;
    if (joinEndsAt && (!Number.isFinite(joinEndsAtTime) || joinEndsAtTime <= Date.now())) {
      issues.push(tr('Group {number} join deadline must be in the future.', { number }));
    }
    const adminAddress = toText(raw.adminAddress);
    if (adminAddress && !/^0x[0-9a-fA-F]{40}$/.test(adminAddress)) {
      issues.push(tr('Group {number} admin address must be a valid Ethereum address.', { number }));
    }
  });
  normalized.forEach((draft, index) => {
    if (!draft.label) issues.push(tr('Group {number} needs a name.', { number: index + 1 }));
  });
  return issues;
};

export const buildPendingWorkerGroupInput = ({
  defaultAdminAddress = '',
  defaultTags = [],
  draft,
  preparedImageUrl = '',
}: {
  defaultAdminAddress?: string;
  defaultTags?: string[];
  draft: PendingWorkerGroupDraft;
  preparedImageUrl?: string;
}): WorkerGroupCreateInput & { groupId: string } => {
  // Preserve the order of older queued groups for idempotent retries.
  // A category such as Location must stay distinguishable from the untouched defaults.
  const tags = normalizeTags(
    draft.category
      ? [draft.category, ...draft.tags, ...(hasDefaultGroupTags(defaultTags) ? [] : defaultTags)]
      : [...defaultTags, ...draft.tags],
  );
  const memberLimit = Number(draft.memberLimit);
  const imageUrl = toText(preparedImageUrl || draft.imageUrl);
  const adminAddress = toText(draft.adminAddress || defaultAdminAddress);
  return {
    groupId: draft.groupId,
    label: draft.label,
    ...(draft.description ? { description: draft.description } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(tags.length ? { tags } : {}),
    ...(draft.documentURLs.length ? { documentURLs: draft.documentURLs } : {}),
    ...(Number.isSafeInteger(memberLimit) && memberLimit > 0 ? { memberLimit } : {}),
    ...(draft.joinEndsAt ? { joinEndsAt: new Date(draft.joinEndsAt).toISOString() } : {}),
    ...(adminAddress ? { adminAddress } : {}),
    joinMode: draft.joinMode,
    memberVisibility:
      draft.joinMode === 'open' && draft.memberVisibility === 'admin_only' ? 'session' : draft.memberVisibility,
    removalAuth: draft.removalAuth,
  };
};

export const serializePendingWorkerGroupDrafts = (value: unknown): Array<Omit<PendingWorkerGroupDraft, 'imageFile'>> =>
  normalizePendingWorkerGroupDrafts(value).map((draft) => {
    const durableDraft: Partial<PendingWorkerGroupDraft> = { ...draft };
    delete durableDraft.imageFile;
    return durableDraft as Omit<PendingWorkerGroupDraft, 'imageFile'>;
  });
