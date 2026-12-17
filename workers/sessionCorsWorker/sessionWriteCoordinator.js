import { computeAddress } from 'ethers';
import { dispatchAgentSubmissionJournal, nextAgentSubmitProjectionAt, repairAgentSubmitProjections } from './agent/submissionJournal.mjs';
import { dispatchAgentInviteJournal } from './agent/inviteJournal.mjs';
import { executeAgentQuestionQueueAdvance } from './agent/agentQuestionQueue.mjs';
import { dispatchWrappedResearch } from './agent/wrappedJournal.mjs';
import { controlCoordinatorBackupImport, assertNoActiveBackupImport } from './sessionBackupLifecycle.js';
import { registerUploadReceiptStore, readUploadReceiptRegistrationRetryAt, dispatchUploadReceiptIndex, sweepUploadReceiptIndex } from './sessionDiagnostics.js';
import { backupExportActive, bumpStorageBackupRevision, WORKER_GROUP_BACKUP_PENDING_PREFIX } from './storageBackupRevision.js';
import { exportCoordinatorRecoveryKey } from './recoveryKeyExport.js';
import { createOperationQueue } from './operationQueue.js';
import {
  WORKER_GROUP_INVITE_LIST_MAX,
  constantTimeEqual,
  normalizeWorkerGroupInviteHashes,
  normalizeWorkerGroupSigner,
  resolveWorkerGroupJoinCredential,
  workerGroupInviteCounts,
  createWorkerGroupReadCodeMisses,
  matchesUnusedWorkerGroupInvite,
  normalizeWorkerGroupReadCode,
  workerGroupInviteKey,
  workerGroupInvitePrefix,
} from './workerGroupInvites.js';
import { WORKER_GROUP_JOIN_REFUSED } from '../../shared/workerGroupJoin.mjs';
import { withFreshRecoveryKey } from '../shared/recoveryKey.mjs';
import {
  SESSION_CONFIG_COORDINATION_ERROR, assertExpectedSessionAuthority, forgetResultsAnalysisStatus, forgetSessionConfig,
  logCoordinatorFailure, shareResultsAnalysisStatusRead,
} from './sessionConfigAuthority.js';
import { exportCoordinatorBackup, exportWorkerGroupBackup, importWorkerGroupBackup, controlWorkerGroupBackupImport, BACKUP_GROUP_IMPORT_ACTIVE_KEY } from './sessionBackupCoordinator.js';
import { importCoordinatorBackupPage } from './sessionBackupImport.js';
import { normalizeStorageRef, isSafeCloudflareStorageRefId } from './storageRefNormalization.js';
import {
  executeDeployHelperRequest,
  lookupCloudflareAccount,
  sha256Hex,
  stableCanonicalSerialize,
} from '../shared/deployHelperCore.mjs';
import { buildSafeSponsoredReceiptBody } from './sponsoredBootstrapGrantStore.js';
import { runQueuedAutomaticResultsAnalysisJob, valueLooksEncrypted } from './resultsAnalysisGeneration.js';
import {
  buildIndexPrefix, getStorageIndexBinding, publishCloudflareOwnedStorageMetadata, scanLegacyStorageOwnerIds, setCloudflareStorageResourceHidden,
} from './storageRouteExecution.js';
import { storeContextCard } from './contextCard.js';
import { finishContextPdfReading, removeContextSource } from './contextSourceRoute.js';
import { SESSION_LINK_READING_SETTINGS as LINK_READING, claimSessionLinkReads, settleSessionLinkRead } from '../../shared/sessionLinkReading.mjs';
import {
  RESULTS_ANALYSIS_MAX_DRAFT_CHARS,
  RESULTS_ANALYSIS_MAX_DRAFT_CHUNKS,
  RESULTS_ANALYSIS_VALUE_CHUNK_CHARS,
  draftTooLargeError,
} from './resultsAnalysisDraftLimits.js';
import { dispatchResultsBuildStore } from './resultsBuildStore.js';
import { nextResultsJobAt, readResultsJob, runResultsJobs, startResultsJob } from './resultsJobs.js';
import { RESULTS_JOB_RUNNERS } from './resultsJobRunners.js';
import { dispatchSessionAgentOptOutStore } from './sessionAgentOptOuts.js';
import { dispatchSessionNamesStore } from './sessionNames.js';
import { callAnswerStore, dispatchAnswerStore } from './answerStore.js';
import { TALLY_ALARM_SOON_MS } from './answerTally.js';
import { routeSessionAnswers, usesCoordinatorAnswers } from './answerStoreBinding.js';
import { dispatchAgentSignInStore } from './agentSignInStore.js';
import { dispatchSessionAgentHistoryStore } from './sessionAgentHistory.js';
import { dispatchSessionFeedbackStore } from './sessionFeedback.js';
import {
  applySessionConfigMutation,
  resolveCanonicalWorkerSessionIdHex,
} from './sessionConfigMutation.js';
import { repairPendingSessionSecretsProjection } from './sessionSecretsAuthority.js';
import { normalizeWorkerConfigRecord } from './sessionConfigNormalization.js';
import {
  getLegacySessionConfigForAuthority, putSessionConfig,
  SESSION_CONFIG_MIGRATION_REQUIRED_REASON, legacySessionConfigMigrationError,
} from './sessionConfigSecretsStore.js';
import {
  executeLitAuthorizationSignerEnsure,
  executeLitProvisioning,
  executeLitAuthorizationFinalize,
  executeSessionSecretsAfterLitRepair,
  hasPendingLitAuthorizationSetup,
  repairPendingLitAuthorizationSetup,
} from './sessionLitAuthorizationCoordinator.js';
import {
  normalizeWorkerSessionSlug,
  resolveCoordinatorSessionSlugStorageKey,
} from './sessionSlugResolution.js';
import {
  findForbiddenCloudflareDeploymentTokenPath,
  findForbiddenWorkerConfigSecretPath,
} from '../shared/workerSessionConfig.mjs';
import {
  createWorkerGroupId,
  executeWorkerGroupMutation,
  forwardWorkerGroupMutation,
  isAddressShapedWorkerGroupId,
  normalizeWorkerGroupId,
  normalizeWorkerGroupPrincipal,
  readWorkerGroupRecordAdmins,
  resolveWorkerGroupBootstrap,
  resolveWorkerGroupCaps,
  effectiveWorkerGroupMemberLimit,
  resolveWorkerGroupMemberCeiling,
  resolveWorkerGroupListed,
  workerGroupRemovalRefusal,
} from './workerGroups.js';
import { WORKER_GROUP_ADMINS_MAX, readWorkerGroupAdminAddresses } from '../../shared/workerGroupAdmins.mjs';
import { QUESTION_IDS_FIELD } from '../../shared/questions/questionId.mjs';
import { QUESTION_CONTENT_CHANGED, QUESTION_CONTENT_EXISTS, recentQuestionContentClaims } from './questionContent.js';

const SPONSORED_DEPLOY_RECORD_KEY = 'sponsored-deploy';
const STORAGE_LEGACY_SCAN_KEY_PREFIX = 'storage-legacy-scan:';
const STORAGE_LEGACY_OWNER_KEY_PREFIX = 'storage-legacy-owner:';
// About two KV reads per row, so one step stays far below per-invocation limits.
const LEGACY_SCAN_ROWS_PER_STEP = 200;
const LEGACY_SCAN_STEPS_PER_UPLOAD = 4;
const LEGACY_SCAN_PENDING_ERROR = 'Existing questions and surveys are still being indexed; retry shortly.';
const LEGACY_SCAN_FAILED_ERROR = 'Recording the owners of existing questions and surveys failed; retry.';
const DIRECT_DEPLOY_RECORD_KEY = 'direct-deploy';
const SPONSORED_FAUCET_RECORD_KEY = 'sponsored-faucet';
const SESSION_CONFIG_AUTHORITY_KEY = 'session-config-authority';
// Present while the config is the one a deployment seeded and no save has replaced it.
const SESSION_CONFIG_SEEDED_KEY = 'session-config-seeded';
const AUTH_NONCE_ACTIVE_KEY = 'auth-nonce-active';
const AUTH_NONCE_USED_KEY = 'auth-nonce-used';
const AUTH_RATE_RECORD_KEY = 'auth-rate-record';
// A keyed count stays open this long for a retry of the same request, but
// while a request holds it (up to the lease) a copy of it is turned away.
const AUTH_RATE_KEY_HOLD_MS = 60 * 60_000;
const AUTH_RATE_KEY_LEASE_MS = 30_000;
const AUTH_RATE_KEY_RE = /^[0-9a-f]{64}$/;
const HOSTED_FAUCET_QUOTA_KEY = 'hosted-faucet-quota-v1';
const FAUCET_WALLET_TURN_KEY = 'faucet-wallet-turn-v1';
// A crashed request's turn expires after this; a live one renews it while it sends.
const FAUCET_WALLET_TURN_MS = 60_000;
const FAUCET_WALLET_RENEW_MS = 20_000;
const FAUCET_WALLET_WAIT_MS = 30_000;
const FAUCET_WALLET_POLL_MS = 100;
const CONTEXT_PDF_READING_PREFIX = 'context-pdf-reading:';
// Longer than a PDF reading's AI deadline, so an abandoned reading frees its PDF.
const CONTEXT_PDF_READING_LEASE_MS = 5 * 60 * 1000;
// Kept once a reading of a file is stored, until the file is removed: its adder's one
// reading is refused here even while the file's KV row doesn't show that reading yet.
const CONTEXT_PDF_HAS_READING_PREFIX = 'context-pdf-has-reading:';
// Which of the session's saved links the Worker has tried to read (sessionLinkReading.js).
const SESSION_LINK_READS_KEY = 'session-link-reads';
const WORKER_GROUP_CAPACITY_META_KEY = 'worker-group-capacity-meta-v3';
const WORKER_GROUP_CAPACITY_GROUP_PREFIX = 'worker-group-capacity-group-v3:';
const WORKER_GROUP_CAPACITY_MEMBER_PREFIX = 'worker-group-capacity-member-v3:';
const RESULTS_ANALYSIS_RECORD_KEY = 'results-analysis-v1';
const RESULTS_ANALYSIS_DRAFT_KEY = 'results-analysis-draft-v1';
const RESULTS_ANALYSIS_DRAFT_CHUNK_PREFIX = 'results-analysis-draft-v1:chunk:';
const RESULTS_ANALYSIS_AUTO_JOB_KEY = 'results-analysis-auto-job-v1';
const RESULTS_ANALYSIS_UPLOAD_PREFIX = 'results-analysis-upload-v1:';
const RESULTS_ANALYSIS_UPLOAD_CURSOR_KEY = 'results-analysis-upload-prune-cursor-v1';
const RESULTS_ANALYSIS_UPLOAD_PRUNE_PAGE = 500;
const UPLOAD_RECEIPT_PREFIX = 'upload-receipt-v1:';
const UPLOAD_RECEIPT_LEASE_MS = 120_000;
const UPLOAD_RECEIPT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const uploadReceiptExpiresAt = record => record.state === 'settled'
  ? record.settledAt + UPLOAD_RECEIPT_RETENTION_MS
  : record.state === 'pending'
    ? record.reservedAt + UPLOAD_RECEIPT_RETENTION_MS
    : 0;
const MAX_UPLOAD_RECEIPTS = 2000;
// Stored-answer counts for one person in one session, kept apart from the receipts,
// which expire: every row stored, and every version of each question's answer.
// One person's stored answers: in all, per question, and survey bundles apart.
const uploadCountKey = (person, questionKey = '', bundle = false) =>
  `upload-count-v1:${person}:${questionKey ? `question:${questionKey}` : bundle ? 'bundles' : 'total'}`;
export const MAX_ANSWER_VERSIONS = 20;
const MAX_UPLOAD_QUESTION_IDS = 1000;
const MAX_PRIOR_UPLOAD_TARGETS = 8;
export { RESULTS_ANALYSIS_MAX_DRAFT_CHARS };
const MAX_RESULTS_ANALYSIS_REQUESTS = 24;
const RESULTS_ANALYSIS_AUTO_JOB_MAX_BYTES = 48_000;
const RESULTS_ANALYSIS_RUNNING_LEASE_MS = 14 * 60 * 1000;
const RESULTS_ANALYSIS_MAX_THRESHOLD_RECHECKS = 2;
// A temporary provider or dependency failure retries the queued automatic job
// after each delay in turn; any other failure, or one past these retries, pauses
// automatic runs until a manual run succeeds.
const RESULTS_ANALYSIS_AUTO_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000];
const RESULTS_ANALYSIS_RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const RUNNING_LEASE_MS = 65_000;
const MAX_AUTH_NONCE_LIFETIME_MS = 60 * 60 * 1000;
const AUTH_NONCE_MAC_KEY = 'auth-nonce-mac-key';
// Daily limits use a day; a session's count of context adds outlasts the session.
const MAX_AUTH_RATE_WINDOW_MS = 400 * 24 * 60 * 60 * 1000;
const WRAPPED_SESSION_KEY_FIELDS = [
  'alg',
  'createdAt',
  'iv',
  'keyId',
  'keyProvider',
  'version',
  'wrapAlg',
  'wrappedKey',
];

const toTrimmedString = (value) => (
  typeof value === 'string'
    ? value.trim()
    : value == null
      ? ''
      : String(value).trim()
);

const isObjectRecord = (value) => (
  !!value && typeof value === 'object' && !Array.isArray(value)
);

const byteLength = (value) => new TextEncoder().encode(toTrimmedString(value)).length;

// A group's count of changes to who is in it: it rises with every seat taken, given back or freed, so a
// reader holding the member list for one value knows the list is the same while the value is.
// Every change to who is in a group moves its count of changes and notes when.
const membersChanged = (groupState) => ({ membersRevision: Number(groupState?.membersRevision || 0) + 1, membersChangedAt: Date.now() });

const normalizePositiveSafeInteger = (value) => {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : 0;
};

const normalizeBoundedFutureTimestamp = (value, nowMs, maxAheadMs) => {
  const numeric = normalizePositiveSafeInteger(value);
  if (!numeric || numeric <= nowMs || numeric > nowMs + maxAheadMs) return 0;
  return numeric;
};

// Nonces issued before signed nonces were stored per address: version 1 kept
// one, version 2 several, with the newest in the version-1 fields.
const readActiveAuthNonces = (record, nowMs) => {
  const entries = Array.isArray(record?.entries)
    ? record.entries
    : record?.nonce ? [{ nonce: record.nonce, expiresAtMs: record.expiresAtMs }] : [];
  return entries
    .map((entry) => ({ nonce: toTrimmedString(entry?.nonce), expiresAtMs: Number(entry?.expiresAtMs || 0) }))
    .filter((entry) => entry.nonce && entry.expiresAtMs > nowMs);
};

const putActiveAuthNonces = async (transaction, entries) => {
  if (!entries.length) {
    await transaction.delete(AUTH_NONCE_ACTIVE_KEY);
    return;
  }
  const newest = entries[entries.length - 1];
  await transaction.put(AUTH_NONCE_ACTIVE_KEY, {
    version: 2,
    nonce: newest.nonce,
    expiresAtMs: newest.expiresAtMs,
    entries,
  });
};

// Signed nonces: "n1", 32 random hex characters from the Worker, the expiry as
// 13 digits of epoch milliseconds, and a 128-bit HMAC of these for this
// session and wallet under a key kept in this object. Issuing one stores
// nothing, so others cannot use up a wallet's nonces; using one records it
// until it expires, so each works once. Letters and digits only (EIP-4361).
const SIGNED_AUTH_NONCE_RE = /^n1([0-9a-f]{32})(\d{13})([0-9a-f]{32})$/;

const bytesToHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const hexToBytes = (hex) => Uint8Array.from(hex.match(/../g) || [], (pair) => parseInt(pair, 16));
const equalText = (left, right) => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
};

const signAuthNonce = async ({ cryptoImpl, keyHex, slug, address, random, expiry }) => {
  const key = await cryptoImpl.subtle.importKey('raw', hexToBytes(keyHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const message = new TextEncoder().encode(`ce-auth-nonce-v1\n${slug}\n${address}\n${random}\n${expiry}`);
  return bytesToHex(new Uint8Array(await cryptoImpl.subtle.sign('HMAC', key, message))).slice(0, 32);
};

const isBase64url = (value, length) => (
  typeof value === 'string' &&
  value.length === length &&
  /^[A-Za-z0-9_-]+$/.test(value)
);

const normalizeWrappedSessionKeyRecord = (value, slug) => {
  if (!isObjectRecord(value)) return null;
  const fields = Object.keys(value).sort();
  if (fields.join(',') !== [...WRAPPED_SESSION_KEY_FIELDS].sort().join(',')) return null;
  const createdAt = toTrimmedString(value.createdAt);
  const createdAtMs = Date.parse(createdAt);
  if (
    value.version !== 1 ||
    value.keyProvider !== 'worker_secret' ||
    value.alg !== 'AES-256-GCM' ||
    value.wrapAlg !== 'AES-GCM-KW-v1' ||
    toTrimmedString(value.keyId) !== `session:${slug}:${createdAt}` ||
    !Number.isFinite(createdAtMs) ||
    new Date(createdAtMs).toISOString() !== createdAt ||
    !isBase64url(value.iv, 16) ||
    !isBase64url(value.wrappedKey, 64)
  ) return null;
  return Object.fromEntries(WRAPPED_SESSION_KEY_FIELDS.map((field) => [field, value[field]]));
};

const normalizePublicSessionConfig = (value, slug) => {
  if (!isObjectRecord(value)) return null;
  const normalized = normalizeWorkerConfigRecord(value, { slug });
  if (!normalized) return null;
  if (
    findForbiddenCloudflareDeploymentTokenPath(normalized) ||
    findForbiddenWorkerConfigSecretPath(normalized)
  ) return null;
  return normalized;
};

const withAuthoritativeSessionKey = (config, sessionKey) => {
  if (!sessionKey) return config;
  return {
    ...config,
    storageEnvelope: {
      ...(isObjectRecord(config?.storageEnvelope) ? config.storageEnvelope : {}),
      version: 1,
      keyProvider: 'worker_secret',
      sessionKey,
    },
  };
};

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

const normalizeDeployResult = (result = {}, sensitiveValues = []) => ({
  ok: result?.ok === true,
  status: Number(result?.status || 0) || (result?.ok === true ? 200 : 502),
  body: buildSafeSponsoredReceiptBody(
    result?.body && typeof result.body === 'object' ? result.body : {},
    sensitiveValues,
  ),
  fallbackEligible: result?.fallbackEligible === true,
});

const isTerminalDeployResult = (result = {}) => (
  result?.ok === true || result?.body?.deploymentRequestTerminal === true
);

const buildDirectDeployTerminalReplay = ({ result, requestDigestMatches } = {}) => {
  if (result?.ok !== true) return result;
  if (result.body?.recoveryKeyFingerprint || result.body?.envelopeKekSecretSet || result.body?.envelopeKekSecretPreserved) {
    result = { ...result, body: { ...result.body, keyPreserved: true } };
  }
  if (requestDigestMatches) return result;
  return {
    ...result,
    body: {
      ...((result?.body && typeof result.body === 'object') ? result.body : {}),
      // Infrastructure identity is already terminal, but this response did not
      // apply the retry's mutable config or session-secret payload. Force the
      // signed post-deploy recovery path instead of replaying historical write
      // claims as if they described the current request.
      partial: true,
      configVerified: false,
      writesSessionConfig: false,
      writesSessionSecrets: false,
    },
  };
};

const createAttemptId = (cryptoImpl = globalThis.crypto) => {
  if (typeof cryptoImpl?.randomUUID === 'function') return cryptoImpl.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoImpl?.getRandomValues?.(bytes);
  return Array.from(bytes).map((value) => value.toString(16).padStart(2, '0')).join('');
};

const workerGroupCapacityGroupKey = (groupId) => (
  `${WORKER_GROUP_CAPACITY_GROUP_PREFIX}${encodeURIComponent(normalizeWorkerGroupId(groupId))}`
);

const workerGroupCapacityMemberKey = ({ groupId, generation, principalDigest }) => (
  `${WORKER_GROUP_CAPACITY_MEMBER_PREFIX}${encodeURIComponent(normalizeWorkerGroupId(groupId))}:` +
  `${generation}:${principalDigest}`
);

const WORKER_GROUP_MUTATIONS = new Set([
  'create',
  'update',
  'delete',
  'add-member',
  'remove-member',
  'join',
  'admins-add',
  'admins-remove',
]);
// Adding or removing one admin, each saved as an update of the group's whole list.
const WORKER_GROUP_ADMIN_LIST_OPERATIONS = new Set(['admins-add', 'admins-remove']);
const workerGroupBackupPendingKey = (mutation, reservation) =>
  `${WORKER_GROUP_BACKUP_PENDING_PREFIX}${encodeURIComponent(reservation?.memberKey || mutation.groupId)}`;

// Phases a thrown KV mutation can leave behind, and the mutation each replays.
const PENDING_WORKER_GROUP_OPERATIONS = Object.freeze({ creating: 'create', updating: 'update', deleting: 'delete' });
const PENDING_WORKER_GROUP_MEMBER_OPERATIONS = Object.freeze({ reserved: 'add-member', removing: 'remove-member' });
const WORKER_GROUP_MEMBER_MUTATIONS = new Set(['join', 'add-member', 'remove-member']);
// An admin's changes to a group's one-use codes and password. They touch only
// the coordinator's own storage, never KV.
const WORKER_GROUP_SECRET_OPERATIONS = new Set(['invites-add', 'invites-list', 'invites-revoke', 'password-set']);
const WORKER_GROUP_REVOKE_BATCH = 500;
const NEEDS_EXCLUSIVE_WORKER_GROUP_OPERATION = Symbol('needsExclusiveWorkerGroupOperation');

const DEFINITELY_PREWRITE_WORKER_GROUP_CREATE_FAILURES = new Set([
  'invalid_join_mode',
  'invalid_member_visibility',
  'invalid_group_listed',
  'invalid_removal_auth',
  'invalid_group_label',
  'invalid_group_description',
  'invalid_group_image_url',
  'invalid_group_tags',
  'invalid_group_document_urls',
  'invalid_group_member_limit',
  'invalid_group_join_end',
  'invalid_group_admin_address',
  'too_many_group_admins',
  'invalid_group_agent',
  'group_treasury_unavailable',
  'invalid_worker_group_id',
]);

// The fields the KV group mutations read. Anything else in a request is ignored
// there and must not inflate the durable intent past its storage limit.
const WORKER_GROUP_INPUT_FIELDS = Object.freeze([
  'groupId', 'label', 'description', 'imageUrl', 'tags', 'documentURLs',
  'memberLimit', 'joinEndsAt', 'joinMode', 'memberVisibility', 'listed', 'removalAuth', 'adminAddresses', 'adminAddress', 'agent',
]);
const WORKER_GROUP_INTENT_MAX_BYTES = 32 * 1024;

// The session's most members in a group, as session config passes it; any
// other value reads as the default.
const pickWorkerGroupInput = (input) => Object.fromEntries(WORKER_GROUP_INPUT_FIELDS
  .filter((key) => isObjectRecord(input) && Object.prototype.hasOwnProperty.call(input, key))
  .map((key) => [key, input[key]]));

// Compared whole: a group's `agent` is an object, and its fields count too.
const sameWorkerGroupInput = (left, right) => stableCanonicalSerialize(left) === stableCanonicalSerialize(right);

const withoutPendingMutation = (state) => {
  const next = { ...state };
  delete next.pending;
  return next;
};

const workerGroupJoinRefused = () => ({ ok: false, status: 403, reason: WORKER_GROUP_JOIN_REFUSED });

// A group's admins as this object holds them beside its other access settings: lower case, each once.
const workerGroupStateAdmins = (group) => readWorkerGroupAdminAddresses(group).map((address) => address.toLowerCase());
const sameWorkerGroupAdmin = (left, right) => !!toTrimmedString(left) &&
  toTrimmedString(left).toLowerCase() === toTrimmedString(right).toLowerCase();
// Refused alike whether the group is missing or isn't theirs, so no one learns which groups exist.
const workerGroupAdminRequired = () => jsonResponse({ ok: false, status: 403, reason: 'worker_group_admin_required' }, 403);

// Whether a join may take a seat, checked inside the seat's transaction: an
// open group admits anyone; otherwise only an unused, unexpired code or the
// password's signer does. Every other case gets the same refusal.
const admitWorkerGroupJoin = async (transaction, { groupId, groupState, credential, nowMs }) => {
  if (groupState.joinMode === 'open') return { ok: true };
  if (groupState.joinMode === 'group_password' && credential?.kind === 'password' && groupState.signer) {
    return constantTimeEqual(credential.signer, groupState.signer) ? { ok: true } : workerGroupJoinRefused();
  }
  if (groupState.joinMode === 'one_use' && credential?.kind === 'one_use') {
    const key = workerGroupInviteKey(groupId, credential.hash);
    const invite = await transaction.get(key);
    const expiresAt = Date.parse(invite?.expiresAt ?? '');
    if (invite?.state === 'unused' && !(expiresAt <= nowMs)) return { ok: true, spent: { key, invite } };
  }
  return workerGroupJoinRefused();
};


const normalizeWorkerGroupMutation = (payload) => {
  const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
  const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
  const operation = toTrimmedString(payload?.operation).toLowerCase();
  const actor = normalizeWorkerGroupPrincipal(payload?.actorPrincipal);
  if (!slug || !sessionId || !WORKER_GROUP_MUTATIONS.has(operation) || !actor.ok) return null;
  if (operation === 'create') {
    if (!isObjectRecord(payload?.input)) return null;
    const requestedGroupId = toTrimmedString(payload.input.groupId);
    const groupId = requestedGroupId
      ? normalizeWorkerGroupId(requestedGroupId)
      : createWorkerGroupId();
    if (!groupId) return null;
    return {
      slug,
      sessionId,
      operation,
      input: {
        ...payload.input,
        groupId,
      },
      groupId,
      actorPrincipal: actor.principal,
    };
  }
  const rawGroupId = toTrimmedString(payload?.groupId);
  if (!rawGroupId) return null;
  const normalized = {
    slug,
    sessionId,
    operation,
    groupId: normalizeWorkerGroupId(rawGroupId),
    input: isObjectRecord(payload?.input) ? payload.input : {},
    actorPrincipal: actor.principal,
  };
  if (!normalized.groupId) return null;
  if (operation === 'add-member' || operation === 'remove-member' || operation === 'join') {
    const principal = normalizeWorkerGroupPrincipal(payload?.principal);
    if (!principal.ok) return null;
    normalized.principal = principal.principal;
    normalized.principalKey = principal.key;
  }
  if (operation === 'remove-member') {
    // A member leaving and an admin removing them are checked against different halves of the group's setting.
    const remover = toTrimmedString(payload?.remover).toLowerCase();
    if (remover !== 'admin' && remover !== 'member') return null;
    normalized.remover = remover;
  }
  if (WORKER_GROUP_ADMIN_LIST_OPERATIONS.has(operation)) {
    const admin = normalizeWorkerGroupPrincipal({ kind: 'evm_address', address: normalized.input.address });
    if (!admin.ok) return null;
    normalized.admin = admin.principal.address.toLowerCase();
  }
  return normalized;
};

const resolveInitializedWorkerGroupCapacity = (existing, slug, sessionId) => {
  if (!existing) return null;
  if (existing.version !== 3 || existing.slug !== slug || existing.sessionId !== sessionId) {
    return {
      ok: false,
      status: 409,
      reason: 'worker_group_capacity_identity_conflict',
    };
  }
  if (
    existing.phase === 'ready' &&
    Number.isSafeInteger(existing.groupCount) &&
    existing.groupCount >= 0
  ) {
    return { ok: true, meta: existing };
  }
  return {
    ok: false,
    status: 503,
    reason: 'worker_group_capacity_reconciliation_required',
  };
};

export class SessionWriteCoordinator {
  constructor(state, env, deps = {}) {
    this.state = state;
    this.env = env;
    this.executeDeployHelperRequest = deps.executeDeployHelperRequest || executeDeployHelperRequest;
    this.lookupCloudflareAccount = deps.lookupCloudflareAccount || lookupCloudflareAccount;
    this.now = deps.now || Date.now;
    this.crypto = deps.crypto || globalThis.crypto;
    this.applySessionConfigMutation = deps.applySessionConfigMutation || applySessionConfigMutation;
    this.putSessionConfig = deps.putSessionConfig || putSessionConfig;
    this.runResultsAnalysisAutoJob = deps.runResultsAnalysisAutoJob || runQueuedAutomaticResultsAnalysisJob;
    this.resultsJobRunners = deps.resultsJobRunners || RESULTS_JOB_RUNNERS;
    this.activeAttemptId = '';
    this.activeDirectAttemptId = '';
    this.sessionConfigQueue = createOperationQueue();
    this.storageVisibilityTail = Promise.resolve();
    this.contextSourceTail = Promise.resolve();
    this.workerGroupQueue = createOperationQueue();
    this.resultsAnalysisTail = Promise.resolve();
    this.storageOwnerTail = Promise.resolve();
    this.scanLegacyStorageOwnerIds = deps.scanLegacyStorageOwnerIds || scanLegacyStorageOwnerIds;
    this.legacyScanRowsPerStep = deps.legacyScanRowsPerStep || LEGACY_SCAN_ROWS_PER_STEP;
  }

  async pruneUploadReceipts(transaction, nowMs) {
    const withdrawn = await transaction.list({ prefix: 'upload-withdrawn:' });
    for (const [wKey, wRecord] of withdrawn) {
      if (!(Number(wRecord?.expiresAt) > nowMs)) await transaction.delete(wKey);
    }
    const records = await transaction.list({ prefix: UPLOAD_RECEIPT_PREFIX });
    const retained = [];
    for (const [key, record] of records) {
      const live = record.state === 'pending' && record.leaseUntil > nowMs;
      const expiresAt = uploadReceiptExpiresAt(record);
      if (!live && !(expiresAt > nowMs)) await transaction.delete(key);
      else retained.push({ key, live, expiresAt: Math.max(expiresAt, live ? record.leaseUntil : 0) });
    }
    // Pending targets count toward the cap, but an in-flight writer must never
    // lose its lease to cleanup. Evict only the oldest inactive receipts.
    const removable = retained.filter(record => !record.live).sort((a, b) => a.expiresAt - b.expiresAt);
    const evicted = new Set(removable.slice(0, Math.max(0, retained.length - MAX_UPLOAD_RECEIPTS)).map(record => record.key));
    for (const key of evicted) await transaction.delete(key);
    return retained.reduce((next, record) => evicted.has(record.key) ? next : Math.min(next, record.expiresAt), Infinity);
  }

  async scheduleUploadReceiptCleanup() {
    const nextExpiry = await this.state.storage.transaction((transaction) => this.pruneUploadReceipts(transaction, Number(this.now()) || Date.now()));
    const nextAlarm = Math.min(nextExpiry, await readUploadReceiptRegistrationRetryAt(this), await nextAgentSubmitProjectionAt(this), await nextResultsJobAt(this));
    if (!Number.isFinite(nextAlarm) || typeof this.state.storage.setAlarm !== 'function') return;
    // Keep an earlier alarm another queue set, such as the next page of AI Views receipts.
    const scheduled = await this.state.storage.getAlarm?.();
    if (scheduled > (Number(this.now()) || Date.now()) && scheduled <= nextAlarm) return;
    await this.state.storage.setAlarm(nextAlarm);
  }

  async executeUploadReceipt(payload, operation = 'reserve') {
    const reserve = operation === 'reserve';
    const settle = operation === 'settle';
    const withdraw = operation === 'withdraw';
    const release = operation === 'release';
    const checkWithdrawn = operation === 'withdrawn';
    const storageId = toTrimmedString(payload?.storageId);
    if (checkWithdrawn) {
      if (!isSafeCloudflareStorageRefId(storageId)) {
        return jsonResponse({ error: 'Invalid upload receipt target.' }, 400);
      }
      const nowMs = Number(this.now()) || Date.now();
      const marker = await this.state.storage.get(`upload-withdrawn:${storageId}`);
      return jsonResponse({ ok: true, withdrawn: Number(marker?.expiresAt) > nowMs });
    }
    const requestId = toTrimmedString(payload?.requestId);
    let payloadDigest = toTrimmedString(payload?.payloadDigest);
    if (!requestId || requestId.length > 200 || (reserve && !/^[a-f0-9]{64}$/.test(payloadDigest))) {
      return jsonResponse({ error: 'Invalid upload receipt request.' }, 400);
    }
    const questionIds = reserve ? payload?.questionIds ?? [] : [];
    const maxRows = reserve ? payload?.maxRows ?? 0 : 0;
    const bundle = reserve && payload?.bundle === true;
    if (!Array.isArray(questionIds) || questionIds.length > MAX_UPLOAD_QUESTION_IDS ||
        questionIds.some((id) => typeof id !== 'string' || !id || id.length > 256) ||
        !Number.isSafeInteger(maxRows) || maxRows < 0) {
      return jsonResponse({ error: 'Invalid upload receipt limits.' }, 400);
    }
    const createdAt = toTrimmedString(payload?.createdAt);
    if ((reserve && (!isSafeCloudflareStorageRefId(storageId) || !Number.isFinite(Date.parse(createdAt)))) ||
        (withdraw && (!isSafeCloudflareStorageRefId(storageId) || !toTrimmedString(payload?.attemptId))) ||
        (release && !toTrimmedString(payload?.attemptId))) {
      return jsonResponse({ error: 'Invalid upload receipt target.' }, 400);
    }
    let storageRef;
    if (settle) {
      try { storageRef = normalizeStorageRef(payload?.storageRef); } catch { storageRef = null; }
      if (!storageRef || storageRef.backend !== 'cloudflare' || storageRef.resource !== 'responses' || !toTrimmedString(payload?.attemptId)) {
        return jsonResponse({ error: 'Invalid upload receipt settlement.' }, 400);
      }
    }
    const mac = await this.uploadReceiptMac();
    if (!mac) return jsonResponse({ error: 'Upload receipt coordination is unavailable.', reason: 'upload_receipt_unavailable' }, 503);
    // Diagnostics must not block receipt durability. In particular, a daily
    // renewal during settle must never turn an already-stored answer into a retry.
    if (reserve) {
      try { await registerUploadReceiptStore(this, payload?.diagnostics); } catch { /* best-effort diagnostics only */ }
    }
    const key = `${UPLOAD_RECEIPT_PREFIX}${await mac('request', requestId)}`;
    if (reserve) payloadDigest = await mac('payload', payloadDigest);
    const questionKeys = await Promise.all([...new Set(questionIds)].map((id) => mac('question', id)));
    const person = await mac('responder', toTrimmedString(payload?.responder).toLowerCase());
    const nowMs = Number(this.now()) || Date.now();
    const result = await this.state.storage.transaction(async (transaction) => {
      if (reserve) await this.pruneUploadReceipts(transaction, nowMs);
      const record = await transaction.get(key);
      if (withdraw) {
        // A superseded attempt may remove the row it published late only while
        // no retry adopted that target; afterwards no retry can adopt it.
        const adopted = record?.state === 'settled' ? record.storageRef?.id === storageId : record?.storageId === storageId;
        if (!record || adopted || record.attemptId === payload.attemptId) {
          return { status: 409, error: 'This upload target is still in use.', reason: 'upload_target_in_use' };
        }
        if (record.priorStorageIds?.includes(storageId)) {
          await transaction.put(key, { ...record, priorStorageIds: record.priorStorageIds.filter(id => id !== storageId) });
        }
        await transaction.put(`upload-withdrawn:${storageId}`, { expiresAt: nowMs + 300_000 });
        return { status: 200, ok: true };
      }
      if (release) {
        // The attempt that holds the lease says its write was refused, so its
        // request id need not wait the lease out. `remove` says nothing was
        // written: the id is then free again, unless an earlier attempt's
        // write may still land. Otherwise the next attempt writes this same
        // target, which the answer store keeps as one row even if the refused
        // write did land.
        if (record?.state !== 'pending' || record.attemptId !== payload.attemptId) {
          return { status: 409, error: 'Upload attempt no longer owns this receipt.', reason: 'upload_attempt_superseded' };
        }
        if (payload.remove === true && !record.priorStorageIds?.length && !record.retried) await transaction.delete(key);
        else await transaction.put(key, { ...record, leaseUntil: nowMs, released: true });
        return { status: 200, ok: true };
      }
      if (settle) {
        if (record?.state !== 'pending' || record.attemptId !== payload.attemptId) {
          return { status: 409, error: 'Upload attempt no longer owns this receipt.', reason: 'upload_attempt_superseded' };
        }
        if (record.storageId !== storageRef.id && !record.priorStorageIds?.includes(storageRef.id)) {
          return { status: 409, error: 'Upload target does not match this receipt.', reason: 'upload_receipt_target_mismatch' };
        }
        await transaction.put(key, { state: 'settled', payloadDigest: record.payloadDigest, storageRef, settledAt: nowMs });
        const countKeys = record.person ? [uploadCountKey(record.person, '', record.bundle === true),
          ...(record.questionKeys || []).map((questionKey) => uploadCountKey(record.person, questionKey))] : [];
        for (const countKey of countKeys) await transaction.put(countKey, (await transaction.get(countKey) || 0) + 1);
        await this.pruneUploadReceipts(transaction, nowMs);
        return { status: 200, ok: true };
      }
      if (record?.state === 'settled' && nowMs - record.settledAt < UPLOAD_RECEIPT_RETENTION_MS) {
        return equalText(record.payloadDigest, payloadDigest)
          ? { status: 200, kind: 'replay', storageRef: record.storageRef }
          : { status: 409, error: 'This upload request id already stored different content.', reason: 'upload_request_conflict' };
      }
      if (record?.state === 'pending' && record.leaseUntil > nowMs) {
        return { status: 503, error: 'This upload is still in progress; retry shortly.', reason: 'upload_in_progress' };
      }
      const resumed = record?.state === 'pending' && uploadReceiptExpiresAt(record) > nowMs;
      if (resumed && !equalText(record.payloadDigest, payloadDigest)) {
        return { status: 409, error: 'This upload request id already reserved different content.', reason: 'upload_request_conflict' };
      }
      const records = await transaction.list({ prefix: UPLOAD_RECEIPT_PREFIX });
      const inFlight = [...records].filter(([name, other]) => name !== key && other.state === 'pending' && other.leaseUntil > nowMs)
        .map(([, other]) => other);
      if (inFlight.length >= MAX_UPLOAD_RECEIPTS) {
        return { status: 503, error: 'Upload receipt capacity is busy; retry shortly.', reason: 'upload_in_progress' };
      }
      // Uploads still in flight count, so parallel requests cannot pass a limit together.
      const ownInFlight = inFlight.filter((other) => other.person === person);
      const sameKindInFlight = ownInFlight.filter((other) => (other.bundle === true) === bundle).length;
      if (maxRows && (await transaction.get(uploadCountKey(person, '', bundle)) || 0) + sameKindInFlight >= maxRows) {
        return { status: 422, error: bundle
          ? `You have submitted surveys in this session ${maxRows} times, the most one person can.`
          : `You have saved ${maxRows} answers in this session, the most one person can.`, reason: 'response_limit_rows' };
      }
      for (const questionKey of questionKeys) {
        const stored = await transaction.get(uploadCountKey(person, questionKey)) || 0;
        if (stored + ownInFlight.filter((other) => other.questionKeys?.includes(questionKey)).length >= MAX_ANSWER_VERSIONS) {
          return { status: 422, error: `You have changed this answer ${MAX_ANSWER_VERSIONS} times, the most one person can. Your last saved answer still counts.`, reason: 'response_limit_versions' };
        }
      }
      // A superseded attempt may still be writing its target, so a retry never
      // writes that target again. It keeps the first timestamp and may adopt an
      // earlier target only after that target's row was published.
      // A released attempt is over and its one write was a single call to the
      // answer store, so its retry keeps the target; `retried` records that a
      // write to it may have landed.
      const sameTarget = resumed && record.released === true;
      const target = sameTarget ? { storageId: record.storageId, createdAt: record.createdAt, reservedAt: record.reservedAt,
        priorStorageIds: record.priorStorageIds || [], retried: true }
        : resumed ? { storageId, createdAt: record.createdAt, reservedAt: record.reservedAt,
          priorStorageIds: [...(record.priorStorageIds || []), record.storageId].slice(-MAX_PRIOR_UPLOAD_TARGETS) }
          : { storageId, createdAt, reservedAt: nowMs };
      const attemptId = createAttemptId(this.crypto);
      // A bundle is refused when one of its answers is at its limit, but adds
      // to no answer's count: each answer is stored, and counted, on its own.
      await transaction.put(key, { state: 'pending', attemptId, payloadDigest, leaseUntil: nowMs + UPLOAD_RECEIPT_LEASE_MS, person,
        ...(bundle ? { bundle, questionKeys: [] } : { questionKeys }), ...target });
      await this.pruneUploadReceipts(transaction, nowMs);
      // The route adopts a listed target whose row is already published, the kept one included.
      return { status: 200, kind: 'execute', attemptId, storageId: target.storageId, createdAt: target.createdAt,
        priorStorageIds: [...(target.priorStorageIds || []), ...(sameTarget ? [target.storageId] : [])], resumed };
    });
    await this.scheduleUploadReceiptCleanup();
    const { status, ...body } = result;
    return jsonResponse(body, status);
  }

  // Low-entropy answers must not be guessable from a copy of coordinator
  // storage. Neither the request ID nor an unsalted content digest is retained.
  // Null when the Worker has no secret to key them with.
  async uploadReceiptMac() {
    const secret = toTrimmedString(this.env?.TOKEN_HMAC_SECRET);
    if (!secret) return null;
    const encoder = new TextEncoder();
    const algorithm = { name: 'HMAC', hash: 'SHA-256' };
    const master = await this.crypto.subtle.importKey('raw', encoder.encode(secret), algorithm, false, ['sign']);
    const derived = await this.crypto.subtle.sign('HMAC', master, encoder.encode('ce-upload-receipt-v1'));
    const macKey = await this.crypto.subtle.importKey('raw', derived, algorithm, false, ['sign']);
    return async (domain, value) => bytesToHex(new Uint8Array(await this.crypto.subtle.sign('HMAC', macKey, encoder.encode(`${domain}:${value}`))));
  }

  // Whether this person has stored an answer in the session: read from the
  // counts each settled answer adds to, which never expire or go down.
  async readUploadAnswered(payload) {
    const responder = toTrimmedString(payload?.responder).toLowerCase();
    if (!responder) return jsonResponse({ error: 'Invalid upload receipt request.' }, 400);
    const mac = await this.uploadReceiptMac();
    if (!mac) return jsonResponse({ error: 'Upload receipt coordination is unavailable.', reason: 'upload_receipt_unavailable' }, 503);
    const person = await mac('responder', responder);
    const counts = await Promise.all([uploadCountKey(person), uploadCountKey(person, '', true)].map((key) => this.state.storage.get(key)));
    return jsonResponse({ ok: true, answered: counts.some((count) => Number(count) > 0) });
  }

  async readUploadReceiptDiagnostics() {
    const nowMs = Number(this.now()) || Date.now();
    let pendingLeases = 0;
    let oldestPendingAgeMs = null;
    let settledCount = 0;
    let cursor = '';
    for (;;) {
      const records = await this.state.storage.list({ prefix: UPLOAD_RECEIPT_PREFIX, ...(cursor ? { startAfter: cursor } : {}), limit: 500 });
      for (const record of records.values()) {
        if (record.state === 'pending' && record.leaseUntil > nowMs) {
          pendingLeases += 1;
          oldestPendingAgeMs = Math.max(oldestPendingAgeMs ?? 0, nowMs - (record.leaseUntil - UPLOAD_RECEIPT_LEASE_MS));
        }
        if (record.state === 'settled' && nowMs - record.settledAt < UPLOAD_RECEIPT_RETENTION_MS) settledCount += 1;
      }
      if (records.size < 500) break;
      cursor = [...records.keys()].at(-1);
    }
    return jsonResponse({ pendingLeases, oldestPendingAgeMs, settledCount: Math.min(settledCount, MAX_UPLOAD_RECEIPTS) });
  }

  serializeSessionConfigOperation(operation) {
    return this.sessionConfigQueue.exclusive(operation);
  }

  serializeWorkerGroupOperation(operation) {
    return this.workerGroupQueue.exclusive(operation);
  }

  // Joins, leaves and membership reads run side by side, one at a time per
  // person; a room joining one group at once must not wait in single file.
  // Group changes, backups and the recovery of a stranded group change run
  // alone: an operation that meets one restarts on its own (`shared` false).
  runWorkerGroupMemberOperation(principalKey, operation) {
    return this.workerGroupQueue.shared(principalKey, () => operation(true)).catch((error) => {
      if (error !== NEEDS_EXCLUSIVE_WORKER_GROUP_OPERATION) throw error;
      return this.serializeWorkerGroupOperation(() => operation(false));
    });
  }

  serializeStorageOwnerOperation(operation) {
    const run = this.storageOwnerTail.then(operation);
    this.storageOwnerTail = run.catch(() => undefined);
    return run;
  }

  // Answers whether a question or survey id was stored before first-writer
  // records existed. The scan runs in bounded steps and keeps its progress and
  // the ids found, so it finishes however large the session is; racing
  // uploads wait their turn and read the same answers.
  async executeStorageLegacyOwner(payload) {
    const resource = toTrimmedString(payload?.resource);
    const resourceId = toTrimmedString(payload?.resourceId).toLowerCase();
    if (!['questions', 'surveys'].includes(resource) || !resourceId) {
      return jsonResponse({ ok: false, error: 'Invalid legacy owner request.' }, 400);
    }
    return this.serializeStorageOwnerOperation(async () => {
      const ownerKey = (id) => `${STORAGE_LEGACY_OWNER_KEY_PREFIX}${resource}:${id}`;
      if (await this.state.storage.get(ownerKey(resourceId))) return jsonResponse({ ok: true, adminOnly: true }, 200);
      const scanKey = `${STORAGE_LEGACY_SCAN_KEY_PREFIX}${resource}`;
      const scan = await this.state.storage.get(scanKey);
      if (scan?.done === true) return jsonResponse({ ok: true, adminOnly: false }, 200);
      let step;
      try {
        step = await this.scanLegacyStorageOwnerIds({
          env: this.env,
          config: payload?.config,
          slug: payload?.slug,
          resource,
          cursor: toTrimmedString(scan?.cursor),
          lastKey: toTrimmedString(scan?.lastKey),
          maxRows: this.legacyScanRowsPerStep,
        });
      } catch {
        return jsonResponse({ ok: false, error: LEGACY_SCAN_FAILED_ERROR }, 503);
      }
      await this.state.storage.transaction(async (transaction) => {
        for (const id of step.ids) await transaction.put(ownerKey(id), true);
        // Rows skipped because their payload is gone or unreadable by design.
        await transaction.put(scanKey, {
          version: 1,
          cursor: step.cursor,
          lastKey: step.lastKey,
          done: step.done === true,
          skippedRows: (Number(scan?.skippedRows) || 0) + (Number(step.skippedRows) || 0),
          updatedAtMs: Number(this.now()) || Date.now(),
        });
      });
      if (step.ids.includes(resourceId)) return jsonResponse({ ok: true, adminOnly: true }, 200);
      if (step.done === true) return jsonResponse({ ok: true, adminOnly: false }, 200);
      return jsonResponse({ ok: false, pending: true, error: LEGACY_SCAN_PENDING_ERROR }, 503);
    });
  }

  serializeResultsAnalysisOperation(operation) {
    const run = this.resultsAnalysisTail.then(operation);
    this.resultsAnalysisTail = run.catch(() => undefined);
    return run;
  }


  normalizeResultsAnalysisRecord(record) {
    const source = isObjectRecord(record) && record.version === 1 ? record : {};
    const requests = isObjectRecord(source.requests) ? source.requests : {};
    return {
      version: 1,
      active: isObjectRecord(source.active) ? source.active : null,
      lastGood: isObjectRecord(source.lastGood) ? source.lastGood : null,
      lastFailure: isObjectRecord(source.lastFailure) ? source.lastFailure : null,
      lastAutomaticSuccessAtMs: Number(source.lastAutomaticSuccessAtMs) ||
        (source.lastGood?.trigger === 'automatic' ? Number(source.lastGood.completedAtMs) || null : null),
      requests,
    };
  }

  pruneResultsAnalysisRequests(requests) {
    const entries = Object.entries(isObjectRecord(requests) ? requests : {})
      .filter(([key, value]) => toTrimmedString(key) && isObjectRecord(value))
      .sort((left, right) => Number(right[1]?.updatedAtMs || 0) - Number(left[1]?.updatedAtMs || 0))
      .slice(0, MAX_RESULTS_ANALYSIS_REQUESTS);
    return Object.fromEntries(entries);
  }

  isResultsAnalysisActiveFresh(active, nowMs) {
    return isObjectRecord(active) && nowMs - Number(active.startedAtMs || 0) < RESULTS_ANALYSIS_RUNNING_LEASE_MS;
  }

  async deleteResultsAnalysisDraftChunks(storage, meta) {
    const chunkCount = Number(meta?.chunkCount || 0) || 0;
    for (let index = 0; index < chunkCount; index += 1) {
      await storage.delete(`${RESULTS_ANALYSIS_DRAFT_CHUNK_PREFIX}${index}`);
    }
  }

  async readResultsAnalysisDraft(storage = this.state.storage) {
    const record = await storage.get(RESULTS_ANALYSIS_DRAFT_KEY);
    if (!isObjectRecord(record) || record.chunked !== true) return record;
    const chunkCount = Number(record.chunkCount || 0) || 0;
    if (!chunkCount || chunkCount > RESULTS_ANALYSIS_MAX_DRAFT_CHUNKS) return null;
    let serialized = '';
    for (let index = 0; index < chunkCount; index += 1) {
      const chunk = await storage.get(`${RESULTS_ANALYSIS_DRAFT_CHUNK_PREFIX}${index}`);
      if (typeof chunk !== 'string') return null;
      serialized += chunk;
    }
    try { return JSON.parse(serialized); } catch { return null; }
  }

  async putResultsAnalysisDraft(storage, draft) {
    const serialized = JSON.stringify(draft || {});
    if (serialized.length > RESULTS_ANALYSIS_MAX_DRAFT_CHARS) throw draftTooLargeError(serialized.length);
    if (serialized.length <= RESULTS_ANALYSIS_VALUE_CHUNK_CHARS && byteLength(serialized) < 120_000) {
      const existing = await storage.get(RESULTS_ANALYSIS_DRAFT_KEY);
      await this.deleteResultsAnalysisDraftChunks(storage, existing);
      await storage.put(RESULTS_ANALYSIS_DRAFT_KEY, draft);
      return;
    }
    const chunks = [];
    for (let index = 0; index < serialized.length; index += RESULTS_ANALYSIS_VALUE_CHUNK_CHARS) {
      chunks.push(serialized.slice(index, index + RESULTS_ANALYSIS_VALUE_CHUNK_CHARS));
    }
    if (chunks.some((chunk) => byteLength(chunk) >= 120_000)) {
      const error = new Error('Results analysis draft chunk exceeds durable storage limits.');
      error.status = 413;
      throw error;
    }
    const existing = await storage.get(RESULTS_ANALYSIS_DRAFT_KEY);
    await this.deleteResultsAnalysisDraftChunks(storage, existing);
    for (let index = 0; index < chunks.length; index += 1) {
      await storage.put(`${RESULTS_ANALYSIS_DRAFT_CHUNK_PREFIX}${index}`, chunks[index]);
    }
    await storage.put(RESULTS_ANALYSIS_DRAFT_KEY, {
      version: 1,
      chunked: true,
      draftId: toTrimmedString(draft?.draftId),
      chunkCount: chunks.length,
      updatedAtMs: Number(this.now()) || Date.now(),
    });
  }

  sanitizeResultsAnalysisAutoJob(payload = {}) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload.slug);
    const requestId = toTrimmedString(payload.requestId);
    const committedResponses = Array.isArray(payload.committedResponses)
      ? payload.committedResponses.slice(0, 1).map((entry) => {
          const metadata = isObjectRecord(entry?.metadata) ? entry.metadata : {};
          const payloadRecord = isObjectRecord(entry?.payload) ? entry.payload : {};
          // Checked before sanitizing, which may drop a deeply nested envelope.
          const payloadLooksLocked = valueLooksEncrypted(payloadRecord);
          const sanitizedPayload = this.sanitizeResultsAnalysisResponsePayload(payloadRecord);
          if (payloadLooksLocked) sanitizedPayload.locked = true;
          return {
            metadata: {
              id: toTrimmedString(metadata.id).slice(0, 160),
              responder: toTrimmedString(metadata.responder).toLowerCase().slice(0, 128),
              createdAt: toTrimmedString(metadata.createdAt).slice(0, 64),
              encrypted: metadata.encrypted === true,
              payloadEncrypted: metadata.payloadEncrypted === true,
              payloadAccessMode: toTrimmedString(metadata.payloadAccessMode).slice(0, 80),
              payloadAccessControl: isObjectRecord(metadata.payloadAccessControl)
                ? metadata.payloadAccessControl
                : toTrimmedString(metadata.payloadAccessControl).slice(0, 1000),
              groupIds: Array.isArray(metadata.groupIds)
                ? metadata.groupIds.map((entry) => toTrimmedString(entry).slice(0, 160)).filter(Boolean).slice(0, 24)
                : [],
              // Whole or not at all: a cut-down rule could read as a wider audience.
              accessConditions: metadata.accessConditions ?? null,
            },
            payload: sanitizedPayload,
          };
        }).filter((entry) => entry.metadata.responder && isObjectRecord(entry.payload))
      : [];
    const job = {
      version: 1,
      slug,
      requestId,
      committedResponses,
      queuedAtMs: Number(this.now()) || Date.now(),
      thresholdRecheckAttempts: 0,
    };
    const serialized = JSON.stringify(job);
    if (!slug || byteLength(serialized) > RESULTS_ANALYSIS_AUTO_JOB_MAX_BYTES) return null;
    return job;
  }

  sanitizeResultsAnalysisResponsePayload(payload = {}) {
    const allowedKeys = new Set([
      'additional',
      'additionalComments',
      'answer',
      'comment',
      'comments',
      'conviction',
      'createdAt',
      'encrypted',
      'encryptedPortion',
      'id',
      'importance',
      'locked',
      'payloadEncrypted',
      'questionID',
      'questionId',
      'questionType',
      'type',
      'response',
      'sessionId',
      'sessionIdHex',
      'sessionSlug',
      'submittedAt',
      'timestamp',
      'value',
    ]);
    const sanitizeValue = (value, depth = 0, textLimit = 2000) => {
      if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
      if (typeof value === 'string') return value.slice(0, textLimit);
      // An allocation is positional. Keep every selection within the existing
      // serialized job budget instead of accepting a different ballot.
      if (Array.isArray(value)) return depth > 2 ? [] : value.map((entry) => sanitizeValue(entry, depth + 1));
      if (!isObjectRecord(value) || depth > 3) return null;
      return Object.fromEntries(Object.entries(value).slice(0, 32).map(([key, entry]) => [
        toTrimmedString(key).slice(0, 80),
        sanitizeValue(entry, depth + 1, key === 'value' ? textLimit : 2000),
      ]));
    };
    return Object.fromEntries(Object.entries(payload)
      .filter(([key]) => allowedKeys.has(key))
      // Match the published snapshot's answer limit, including answer.value.
      .map(([key, value]) => [key, sanitizeValue(value, 0, ['answer', 'response', 'value'].includes(key) ? 4000 : 2000)]));
  }

  async scheduleResultsAnalysisAlarm(delayMs = 1_000) {
    if (typeof this.state.storage?.setAlarm !== 'function') return false;
    const nowMs = Number(this.now()) || Date.now();
    const at = Math.min(nowMs + Math.max(0, Number(delayMs) || 0), await nextAgentSubmitProjectionAt(this), await nextResultsJobAt(this));
    // Keep an earlier alarm another queue set, such as upload-receipt cleanup, while it is still ahead,
    // as scheduleUploadReceiptCleanup does; one already due is the alarm running now.
    const scheduled = await this.state.storage.getAlarm?.();
    if (!(scheduled > nowMs && scheduled <= at)) await this.state.storage.setAlarm(at);
    return true;
  }

  async enqueueResultsAnalysisAutoJob(payload = {}) {
    const job = this.sanitizeResultsAnalysisAutoJob(payload);
    if (!job) return { ok: false, status: 400, error: 'Invalid results analysis auto job.' };
    const nowMs = Number(this.now()) || Date.now();
    const uploadKey = job.requestId.startsWith('auto-upload:') ? `${RESULTS_ANALYSIS_UPLOAD_PREFIX}${job.requestId}` : '';
    const result = await this.state.storage.transaction(async (transaction) => {
      // Persist enqueue and its receipt together, so a lost reply or completed
      // job cannot turn an upload replay into a second analysis request.
      if (uploadKey && (await transaction.get(uploadKey))?.expiresAt > nowMs) {
        return { ok: true, status: 200, replayed: true, queued: !!(await transaction.get(RESULTS_ANALYSIS_AUTO_JOB_KEY)) };
      }
      const existing = await transaction.get(RESULTS_ANALYSIS_AUTO_JOB_KEY);
      if (isObjectRecord(existing) && existing.slug === job.slug) {
        // New answers join a job waiting to retry; they do not reset its retry count.
        if (existing.retryAttempt) job.retryAttempt = existing.retryAttempt;
        const byId = new Map();
        for (const entry of [...(Array.isArray(existing.committedResponses) ? existing.committedResponses : []), ...job.committedResponses]) {
          const key = toTrimmedString(entry?.metadata?.id) || `${toTrimmedString(entry?.metadata?.responder)}:${toTrimmedString(entry?.metadata?.createdAt)}`;
          if (key) byId.set(key, entry);
        }
        job.committedResponses = [...byId.values()];
        job.queuedAtMs = Number(existing.queuedAtMs || 0) || job.queuedAtMs;
      }
      // Keep every answer that fits. An older one replaced by its id still
      // has to appear in storage before this job can publish a report.
      let jobBytes = byteLength(JSON.stringify(job));
      for (const [at, entry] of job.committedResponses.entries()) {
        if (jobBytes <= RESULTS_ANALYSIS_AUTO_JOB_MAX_BYTES) break;
        const id = entry.metadata?.id;
        if (!id || entry.awaitingIndex) continue;
        const marker = { metadata: { id }, awaitingIndex: true };
        jobBytes += byteLength(JSON.stringify(marker)) - byteLength(JSON.stringify(entry));
        job.committedResponses[at] = marker;
      }
      while (jobBytes > RESULTS_ANALYSIS_AUTO_JOB_MAX_BYTES && job.committedResponses.length > 1) {
        const dropped = job.committedResponses.shift();
        jobBytes -= byteLength(JSON.stringify(dropped)) + 1;
      }
      if (byteLength(JSON.stringify(job)) > RESULTS_ANALYSIS_AUTO_JOB_MAX_BYTES) {
        return { ok: false, status: 413, error: 'Results analysis auto job is too large.' };
      }
      await transaction.put(RESULTS_ANALYSIS_AUTO_JOB_KEY, job);
      if (uploadKey) await transaction.put(uploadKey, { expiresAt: nowMs + UPLOAD_RECEIPT_RETENTION_MS });
      return { ok: true, status: 202, queued: true };
    });
    const scheduled = result.ok && result.queued ? await this.scheduleResultsAnalysisAlarm(1_000) : false;
    return { ...result, scheduled };
  }

  // Each alarm checks one page of receipts and resumes after it next time, so
  // a session holding thousands of answers never lists them all at once.
  async pruneResultsAnalysisUploadReceipts() {
    const nowMs = Number(this.now()) || Date.now();
    const { nextExpiry, more } = await this.state.storage.transaction(async (transaction) => {
      const cursor = await transaction.get(RESULTS_ANALYSIS_UPLOAD_CURSOR_KEY);
      const page = await transaction.list({ prefix: RESULTS_ANALYSIS_UPLOAD_PREFIX,
        ...(cursor?.after ? { startAfter: cursor.after } : {}), limit: RESULTS_ANALYSIS_UPLOAD_PRUNE_PAGE });
      let next = Number(cursor?.next) || Infinity;
      for (const [key, record] of page) {
        if (record.expiresAt <= nowMs) await transaction.delete(key);
        else next = Math.min(next, record.expiresAt);
      }
      if (page.size >= RESULTS_ANALYSIS_UPLOAD_PRUNE_PAGE) {
        await transaction.put(RESULTS_ANALYSIS_UPLOAD_CURSOR_KEY, { after: [...page.keys()].at(-1), next });
        return { nextExpiry: next, more: true };
      }
      if (cursor) await transaction.delete(RESULTS_ANALYSIS_UPLOAD_CURSOR_KEY);
      return { nextExpiry: next, more: false };
    });
    if (await this.state.storage.get(RESULTS_ANALYSIS_AUTO_JOB_KEY)) return;
    if (more) await this.scheduleResultsAnalysisAlarm(1_000);
    else if (Number.isFinite(nextExpiry)) await this.scheduleResultsAnalysisAlarm(nextExpiry - nowMs);
  }

  async recordResultsAnalysisQueueFailure(error, job) {
    const nowMs = Number(this.now()) || Date.now();
    const retryDelayMs = await this.state.storage.transaction(async (transaction) => {
      const queued = await transaction.get(RESULTS_ANALYSIS_AUTO_JOB_KEY);
      const record = this.normalizeResultsAnalysisRecord(await transaction.get(RESULTS_ANALYSIS_RECORD_KEY));
      // Uploads replace requestId while preserving the queue entry's creation time.
      const sameJob = !job || queued?.queuedAtMs === job.queuedAtMs;
      const retryable = error?.retryable !== false && RESULTS_ANALYSIS_RETRYABLE_STATUSES.has(Number(error?.status));
      const retryAttempt = (Number(queued?.retryAttempt) || 0) + 1;
      const scheduledDelay = retryable && sameJob && isObjectRecord(queued) ? RESULTS_ANALYSIS_AUTO_RETRY_DELAYS_MS[retryAttempt - 1] : undefined;
      const delayMs = scheduledDelay ? Math.min(Math.max(scheduledDelay, Number(error?.retryAfterMs) || 0), 30 * 60_000) : undefined;
      record.lastFailure = {
        ok: false,
        error: error?.message || error?.error || toTrimmedString(error) || 'Automatic results analysis job failed.',
        status: Number(error?.status) >= 400 && Number(error?.status) <= 599 ? Number(error.status) : 502,
        requestId: toTrimmedString(job?.requestId ?? queued?.requestId),
        trigger: 'automatic',
        failedAtMs: nowMs,
        retryAttempt: delayMs ? retryAttempt : Number(queued?.retryAttempt) || 0,
        ...(delayMs ? { nextAttemptAtMs: nowMs + delayMs } : {}),
        ...(retryable && !delayMs ? { retriesExhausted: true } : {}),
      };
      if (delayMs) {
        // Each retry is a new request: the failed one stays a terminal failure.
        const baseRequestId = toTrimmedString(queued.requestId).replace(/:retry-\d+$/, '');
        await transaction.put(RESULTS_ANALYSIS_AUTO_JOB_KEY, { ...queued, retryAttempt, requestId: `${baseRequestId}:retry-${retryAttempt}` });
      } else if (sameJob) {
        await transaction.delete(RESULTS_ANALYSIS_AUTO_JOB_KEY);
      }
      await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, record);
      return delayMs;
    });
    if (retryDelayMs) await this.scheduleResultsAnalysisAlarm(retryDelayMs);
  }

  async runQueuedResultsAnalysisAutoJob() {
    const job = await this.state.storage.get(RESULTS_ANALYSIS_AUTO_JOB_KEY);
    if (!isObjectRecord(job)) return { ok: true, skipped: true, reason: 'no_job' };
    // An upload can wake the queue early; a scheduled retry still waits its turn.
    const retryAtMs = job.retryAttempt
      ? Number(this.normalizeResultsAnalysisRecord(await this.state.storage.get(RESULTS_ANALYSIS_RECORD_KEY)).lastFailure?.nextAttemptAtMs) || 0
      : 0;
    const nowMs = Number(this.now()) || Date.now();
    if (retryAtMs > nowMs) {
      await this.scheduleResultsAnalysisAlarm(retryAtMs - nowMs);
      return { ok: true, skipped: true, reason: 'automatic_retry_scheduled', nextAttemptAtMs: retryAtMs };
    }
    const result = await this.runResultsAnalysisAutoJob({
      env: this.env,
      slug: job.slug,
      job,
      deps: {
        now: this.now,
        getSessionConfig: async () => (await this.readCurrentSessionConfig(job.slug)).config,
        readCoordinatedResultsAnalysisStatus: async () => ({ ok: true, state: await this.readResultsAnalysisStatus() }),
        reserveCoordinatedResultsAnalysis: async ({ reservation } = {}) => this.reserveResultsAnalysis(reservation || {}),
        finalizeCoordinatedResultsAnalysis: async ({ finalization } = {}) => this.finalizeResultsAnalysis(finalization || {}),
      },
    });
    if (result?.jobState === 'running') {
      await this.scheduleResultsAnalysisAlarm(RESULTS_ANALYSIS_RUNNING_LEASE_MS + 1_000);
      return result;
    }
    // Capacity/read failures return before reserving a provider attempt. They
    // still need durable failure status so later uploads do not rescan forever.
    // Ineligible input is not a failure: later responses can make it eligible.
    if (result?.ok === false && result.status !== 422) {
      await this.recordResultsAnalysisQueueFailure(result, job);
      return result;
    }
    let alarmDelayMs = null;
    let recheckAttempts = null;
    await this.state.storage.transaction(async (transaction) => {
      const current = await transaction.get(RESULTS_ANALYSIS_AUTO_JOB_KEY);
      const sameQueuedJob = current?.queuedAtMs === job.queuedAtMs;
      if (
        sameQueuedJob &&
        result?.reason === 'threshold_not_met' &&
        Array.isArray(current.committedResponses) &&
        current.committedResponses.length > 0
      ) {
        const attempts = Math.max(0, Number(current.thresholdRecheckAttempts || 0) || 0);
        if (attempts < RESULTS_ANALYSIS_MAX_THRESHOLD_RECHECKS) {
          current.thresholdRecheckAttempts = attempts + 1;
          await transaction.put(RESULTS_ANALYSIS_AUTO_JOB_KEY, current);
          alarmDelayMs = current.thresholdRecheckAttempts * 30_000;
          recheckAttempts = current.thresholdRecheckAttempts;
          return;
        }
      }
      if (sameQueuedJob && current.requestId === job.requestId) {
        await transaction.delete(RESULTS_ANALYSIS_AUTO_JOB_KEY);
      } else if (sameQueuedJob && result?.ok === true && !result.skipped) {
        // New uploads still need analysis, but the successful run ended this outage.
        const settledIds = new Set(
          (Array.isArray(job.committedResponses) ? job.committedResponses : [])
            .map((entry) => toTrimmedString(entry?.metadata?.id))
            .filter(Boolean),
        );
        delete current.retryAttempt;
        if (settledIds.size && Array.isArray(current.committedResponses)) {
          current.committedResponses = current.committedResponses.filter(
            (entry) => !settledIds.has(toTrimmedString(entry?.metadata?.id)),
          );
        }
        await transaction.put(RESULTS_ANALYSIS_AUTO_JOB_KEY, current);
        alarmDelayMs = 0;
      }
    });
    if (alarmDelayMs !== null) {
      await this.scheduleResultsAnalysisAlarm(alarmDelayMs || undefined);
    }
    if (recheckAttempts !== null) {
      return {
        ...result,
        queued: true,
        recheckScheduled: true,
        thresholdRecheckAttempts: recheckAttempts,
      };
    }
    return result;
  }

  async alarm() {
    // A results job whose heartbeat stopped runs again here, beside the alarm's
    // other work, and the alarm ends when it does: the alarm's 15 minutes are
    // the surest place for it, though the next alarm waits behind it.
    const resultsJobs = runResultsJobs(this, this.resultsJobRunners).catch(() => {});
    try {
      await repairAgentSubmitProjections(this);
      if (await sweepUploadReceiptIndex(this)) return;
      try { await registerUploadReceiptStore(this); } catch { /* The persisted backoff schedules another attempt. */ }
      try {
        await this.runQueuedResultsAnalysisAutoJob();
      } catch (error) {
        await this.recordResultsAnalysisQueueFailure(error);
      }
      await this.pruneResultsAnalysisUploadReceipts();
      await this.scheduleUploadReceiptCleanup();
    } finally {
      await resultsJobs;
      await this.foldAnswerTally().catch(() => {});
    }
  }

  // Carries on a tally (answerTally.js) that a results view or a list by
  // question found behind its answer log, and wakes again while it still is.
  async foldAnswerTally() {
    const TALLY_FAILURES_KEY = 'tally-fold-failures';
    const status = await callAnswerStore(this.state.storage, 'tally-status');
    const meta = status?.meta;
    if (!meta?.slug || !(meta.clearing || !meta.sig || meta.at < status.end || status.journal.length)) return;
    // The tally keeps the slug's storage key, as this object's config is kept;
    // the default session's own slug is the empty one.
    const { config } = await this.readCurrentSessionConfig(meta.slug);
    if (!usesCoordinatorAnswers(config)) return;
    const { foldSessionTally } = await import('./resultsTally.js');
    const { more, failed } = await foldSessionTally({ env: this.env, slug: normalizeWorkerSessionSlug(meta.slug), config });
    // A fold that failed waits longer each time, up to five minutes, rather than wake the alarm every second.
    const failures = failed ? (Number(await this.state.storage.get(TALLY_FAILURES_KEY)) || 0) + 1 : 0;
    if (failed) await this.state.storage.put(TALLY_FAILURES_KEY, failures);
    else await this.state.storage.delete(TALLY_FAILURES_KEY);
    if (!more || typeof this.state.storage.setAlarm !== 'function') return;
    const nowMs = Number(this.now()) || Date.now();
    const at = nowMs + (failed ? Math.min(5 * 60_000, 5000 * 2 ** Math.min(failures - 1, 6)) : 1000);
    // An alarm another duty set for the next two minutes, or before this one,
    // is kept, and the fold goes on when it runs: a fold never brings a
    // waiting recheck forward, nor pushes other work back.
    const scheduled = await this.state.storage.getAlarm?.();
    if (!(scheduled > nowMs && scheduled <= Math.max(at, nowMs + TALLY_ALARM_SOON_MS))) await this.state.storage.setAlarm(at);
  }

  // An admin's results build, started or joined (`start`), or read (`status`),
  // as resultsJobs.js runs it. An atlas or risk matrix takes its store's lease first.
  async executeResultsJob(operation, payload = {}) {
    const kind = toTrimmedString(payload.kind);
    if (operation === 'status') return jsonResponse({ ok: true, job: await readResultsJob(this, kind, this.resultsJobRunners) }, 200);
    if (operation !== 'start') return jsonResponse({ error: 'Not found.' }, 404);
    const input = isObjectRecord(payload.input) ? payload.input : {};
    const builds = kind === 'debate-atlas' || kind === 'risk-matrix';
    const started = await startResultsJob(this, {
      kind,
      slug: toTrimmedString(payload.slug),
      input,
      runners: this.resultsJobRunners,
      reserve: builds
        ? async () => {
          const response = await dispatchResultsBuildStore(this, kind, 'reserve', { builder: input.builder });
          const body = await response.json();
          return response.ok ? { ok: true, attemptId: body.attemptId } : { ok: false, status: response.status, body };
        }
        : null,
    });
    return started.ok
      ? jsonResponse({ ok: true, joined: started.joined, job: started.job }, 200)
      : jsonResponse(started.body || { error: 'The build could not start; retry.' }, started.status || 503);
  }

  // Gives back the AI Views reservation a manual request holds. With `failure`,
  // the request ends with it, as a failed run would; without, it may run again.
  async releaseResultsAnalysisRequest(requestId, failure = null) {
    const id = toTrimmedString(requestId);
    if (!id) return;
    const record = this.normalizeResultsAnalysisRecord(await this.state.storage.get(RESULTS_ANALYSIS_RECORD_KEY));
    const active = record.active;
    if (active?.requestId === id && failure) {
      await this.finalizeResultsAnalysis({
        requestId: id,
        reservationKey: active.reservationKey,
        attemptId: active.attemptId,
        success: false,
        receipt: { ok: false, status: failure.status, error: failure.error },
      });
      return;
    }
    await this.state.storage.transaction(async (transaction) => {
      const current = this.normalizeResultsAnalysisRecord(await transaction.get(RESULTS_ANALYSIS_RECORD_KEY));
      if (current.active?.requestId !== id) return;
      current.active = null;
      delete current.requests[id];
      await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, current);
    });
  }

  // A stored draft is up to 192 chunks. A session that keeps its answers here
  // is built for many readers, so a reply that only serializes the draft
  // reuses the one put together for the draft now stored; a new draft's
  // record differs and is read afresh.
  async readResultsAnalysisDraftKept() {
    const record = await this.state.storage.get(RESULTS_ANALYSIS_DRAFT_KEY);
    if (!isObjectRecord(record) || record.chunked !== true) return record;
    const mark = `${record.draftId}:${record.chunkCount}:${record.updatedAtMs}`;
    if (this.resultsDraftKept?.mark !== mark) this.resultsDraftKept = { mark, draft: await this.readResultsAnalysisDraft() };
    return this.resultsDraftKept.draft;
  }

  async readResultsAnalysisStatus({ serializedOnly = false } = {}) {
    const existing = await this.state.storage.get(RESULTS_ANALYSIS_RECORD_KEY);
    const record = this.normalizeResultsAnalysisRecord(existing);
    const latestDraft = serializedOnly && this.keepsAnswers ? await this.readResultsAnalysisDraftKept() : await this.readResultsAnalysisDraft();
    const queued = await this.state.storage.get(RESULTS_ANALYSIS_AUTO_JOB_KEY);
    const lastGood = record.lastGood && latestDraft?.draftId === record.lastGood.draftId
      ? { ...record.lastGood, ...latestDraft }
      : record.lastGood;
    const nowMs = Number(this.now()) || Date.now();
    return {
      version: 1,
      jobState: this.isResultsAnalysisActiveFresh(record.active, nowMs) ? 'running' : (isObjectRecord(queued) ? 'queued' : (record.lastFailure ? 'failed' : (lastGood ? 'succeeded' : 'idle'))),
      queued: isObjectRecord(queued) ? { requestId: toTrimmedString(queued.requestId), queuedAtMs: Number(queued.queuedAtMs || 0) || 0 } : null,
      active: this.isResultsAnalysisActiveFresh(record.active, nowMs) ? record.active : null,
      lastGood,
      lastFailure: record.lastFailure,
    };
  }

  async reserveResultsAnalysis(payload = {}) {
    const requestId = toTrimmedString(payload.requestId);
    const sourceSignature = toTrimmedString(payload.sourceSignature);
    const sourceVersion = toTrimmedString(payload.sourceVersion) || '1';
    const viewSignature = toTrimmedString(payload.viewSignature);
    const reservationKey = toTrimmedString(payload.reservationKey);
    const trigger = toTrimmedString(payload.trigger) || 'manual';
    const refresh = payload.refresh === true;
    if (!sourceSignature || !viewSignature || !reservationKey) {
      return { kind: 'failed', status: 400, error: 'Invalid results analysis reservation.' };
    }
    const nowMs = Number(this.now()) || Date.now();
    return this.state.storage.transaction(async (transaction) => {
      const record = this.normalizeResultsAnalysisRecord(await transaction.get(RESULTS_ANALYSIS_RECORD_KEY));
      const latestDraft = await this.readResultsAnalysisDraft(transaction);
      const prior = requestId ? record.requests[requestId] : null;
      if (prior?.state === 'succeeded' && prior.draftId) {
        if (latestDraft?.draftId === prior.draftId) {
          return { kind: 'terminal', draft: latestDraft, draftId: prior.draftId };
        }
        return { kind: 'failed', status: 409, error: 'Results analysis request already completed for a previous draft.' };
      }
      if (prior?.state === 'failed') {
        return { kind: 'failed', status: prior.status || 502, error: prior.error || 'Results analysis generation failed.' };
      }
      if (prior?.state === 'running' && record.active?.requestId === requestId && this.isResultsAnalysisActiveFresh(record.active, nowMs)) {
        return { kind: 'pending' };
      }
      if (!refresh && record.lastGood?.sourceSignature === sourceSignature && record.lastGood?.viewSignature === viewSignature && latestDraft?.draftId === record.lastGood.draftId) {
        if (requestId) {
          record.requests[requestId] = { state: 'succeeded', draftId: latestDraft.draftId, updatedAtMs: nowMs };
          record.requests = this.pruneResultsAnalysisRequests(record.requests);
          await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, record);
        }
        return { kind: 'terminal', draft: latestDraft, draftId: latestDraft.draftId };
      }
      if (
        trigger === 'automatic' &&
        record.lastFailure?.sourceSignature === sourceSignature &&
        record.lastFailure?.viewSignature === viewSignature
      ) {
        return { kind: 'failed', status: record.lastFailure.status || 502, error: record.lastFailure.error || 'Results analysis generation failed.' };
      }
      if (this.isResultsAnalysisActiveFresh(record.active, nowMs)) {
        if (requestId && !record.requests[requestId]) {
          record.requests[requestId] = { state: 'running', updatedAtMs: nowMs };
          record.requests = this.pruneResultsAnalysisRequests(record.requests);
          await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, record);
        }
        return { kind: 'pending' };
      }
      const attemptId = createAttemptId(this.crypto);
      record.active = {
        reservationKey,
        requestId,
        attemptId,
        sourceSignature,
        sourceVersion,
        viewSignature,
        trigger,
        startedAtMs: nowMs,
      };
      if (requestId) record.requests[requestId] = { state: 'running', updatedAtMs: nowMs };
      record.requests = this.pruneResultsAnalysisRequests(record.requests);
      await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, record);
      return { kind: 'execute', attemptId };
    });
  }

  async finalizeResultsAnalysis(payload = {}) {
    const requestId = toTrimmedString(payload.requestId);
    const reservationKey = toTrimmedString(payload.reservationKey);
    const attemptId = toTrimmedString(payload.attemptId);
    const receipt = isObjectRecord(payload.receipt) ? payload.receipt : null;
    const success = payload.success === true;
    if (!reservationKey || !attemptId || !receipt) return { ok: false, status: 400 };
    const nowMs = Number(this.now()) || Date.now();
    return this.state.storage.transaction(async (transaction) => {
      const record = this.normalizeResultsAnalysisRecord(await transaction.get(RESULTS_ANALYSIS_RECORD_KEY));
      if (
        record.active?.reservationKey !== reservationKey ||
        record.active?.attemptId !== attemptId
      ) {
        return { ok: false, status: 409 };
      }
      const active = record.active;
      record.active = null;
      if (success) {
        const draft = (receipt.draft && isObjectRecord(receipt.draft)) ? receipt.draft : receipt;
        const draftId = toTrimmedString(draft.draftId);
        if (!draftId) return { ok: false, status: 400 };
        try {
          await this.putResultsAnalysisDraft(transaction, draft);
        } catch (error) {
          record.lastFailure = {
            ok: false,
            error: error?.message || 'Results analysis draft exceeds durable storage limits.',
            status: Number(error?.status || 0) || 413,
            sourceSignature: active.sourceSignature,
            sourceVersion: active.sourceVersion,
            viewSignature: active.viewSignature,
            requestId,
            trigger: active.trigger,
            failedAtMs: nowMs,
          };
          if (requestId) record.requests[requestId] = {
            state: 'failed',
            error: record.lastFailure.error,
            status: record.lastFailure.status,
            updatedAtMs: nowMs,
          };
          record.requests = this.pruneResultsAnalysisRequests(record.requests);
          await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, record);
          return { ok: false, status: record.lastFailure.status, error: record.lastFailure.error };
        }
        record.lastGood = {
          draftId,
          generatedAt: draft.generatedAt,
          requestId,
          trigger: active.trigger,
          source: isObjectRecord(draft.source) ? draft.source : null,
          sourceSignature: active.sourceSignature,
          sourceVersion: active.sourceVersion,
          viewSignature: active.viewSignature,
          sections: Array.isArray(draft.sections) ? draft.sections : [],
          completedAtMs: nowMs,
        };
        if (active.trigger === 'automatic') record.lastAutomaticSuccessAtMs = nowMs;
        record.lastFailure = null;
        if (requestId) record.requests[requestId] = { state: 'succeeded', draftId, updatedAtMs: nowMs };
      } else {
        record.lastFailure = {
          ok: false,
          error: toTrimmedString(receipt.error) || 'Results analysis generation failed.',
          status: Number(receipt.status || 0) || 502,
          sourceSignature: active.sourceSignature,
          sourceVersion: active.sourceVersion,
          viewSignature: active.viewSignature,
          requestId,
          trigger: active.trigger,
          failedAtMs: nowMs,
        };
        if (requestId) record.requests[requestId] = {
          state: 'failed',
          error: record.lastFailure.error,
          status: record.lastFailure.status,
          updatedAtMs: nowMs,
        };
      }
      record.requests = this.pruneResultsAnalysisRequests(record.requests);
      await transaction.put(RESULTS_ANALYSIS_RECORD_KEY, record);
      return { ok: true, status: 200 };
    });
  }

  async executeResultsAnalysisStatus() {
    await readResultsJob(this, 'ai-views', this.resultsJobRunners);
    return jsonResponse({ ok: true, state: await this.readResultsAnalysisStatus({ serializedOnly: true }) }, 200);
  }

  async executeResultsAnalysisReserve(payload) {
    const reservation = await this.reserveResultsAnalysis(payload || {});
    return jsonResponse(reservation, reservation.status || (reservation.kind === 'pending' ? 503 : 200));
  }

  async executeResultsAnalysisFinalize(payload) {
    const result = await this.finalizeResultsAnalysis(payload || {});
    return jsonResponse(result, result.status || 200);
  }

  async executeResultsAnalysisAutoEnqueue(payload) {
    const result = await this.enqueueResultsAnalysisAutoJob(payload || {});
    return jsonResponse(result, result.status || 202);
  }

  async initializeWorkerGroupCapacity(slug, sessionId) {
    if (await this.state.storage.get(BACKUP_GROUP_IMPORT_ACTIVE_KEY)) return {
      ok: false, status: 409, reason: 'backup_restore_in_progress',
    };
    const existing = await this.state.storage.get(WORKER_GROUP_CAPACITY_META_KEY);
    const initialized = resolveInitializedWorkerGroupCapacity(existing, slug, sessionId);
    if (initialized) return initialized;

    // Bootstrap proof may require an external KV read, which cannot run inside
    // a Durable Object storage transaction. Recheck the durable state after
    // that await so a slow readiness request cannot overwrite a concurrent
    // capacity reservation.
    const bootstrap = await resolveWorkerGroupBootstrap({ env: this.env, slug, sessionId });
    return this.state.storage.transaction(async (transaction) => {
      const concurrent = await transaction.get(WORKER_GROUP_CAPACITY_META_KEY);
      const concurrentlyInitialized = resolveInitializedWorkerGroupCapacity(concurrent, slug, sessionId);
      if (concurrentlyInitialized) return concurrentlyInitialized;

      if (!bootstrap.ok) {
        if (bootstrap.reason === 'worker_group_capacity_reconciliation_required') {
          await transaction.put(WORKER_GROUP_CAPACITY_META_KEY, {
            version: 3,
            slug,
            sessionId,
            phase: 'legacy_locked',
            bootstrapId: '',
            groupCount: resolveWorkerGroupCaps(this.env).maxGroupsPerSession,
          });
        }
        return bootstrap;
      }
      const meta = {
        version: 3,
        slug,
        sessionId,
        phase: 'ready',
        bootstrapId: bootstrap.bootstrapId,
        groupCount: 0,
      };
      await transaction.put(WORKER_GROUP_CAPACITY_META_KEY, meta);
      return { ok: true, meta };
    });
  }

  async reconcileEmptyWorkerGroupCapacity(slug, sessionId) {
    const existing = await this.state.storage.get(WORKER_GROUP_CAPACITY_META_KEY);
    const initialized = resolveInitializedWorkerGroupCapacity(existing, slug, sessionId);
    if (initialized?.ok) {
      return { ...initialized, repaired: false };
    }
    if (initialized?.reason === 'worker_group_capacity_identity_conflict') return initialized;
    if (
      existing?.version !== 3 ||
      existing.slug !== slug ||
      existing.sessionId !== sessionId ||
      existing.phase !== 'legacy_locked'
    ) {
      return {
        ok: false,
        status: 409,
        reason: 'worker_group_capacity_repair_not_applicable',
      };
    }

    // This proof scans both canonical and legacy KV rows, including deleted
    // groups. It only succeeds for a server-declared fresh deployment.
    const bootstrap = await resolveWorkerGroupBootstrap({
      env: this.env,
      slug,
      sessionId,
      requireExhaustiveEmptyScan: true,
    });
    if (!bootstrap.ok) return bootstrap;

    return this.state.storage.transaction(async (transaction) => {
      const concurrent = await transaction.get(WORKER_GROUP_CAPACITY_META_KEY);
      const concurrentlyInitialized = resolveInitializedWorkerGroupCapacity(concurrent, slug, sessionId);
      if (concurrentlyInitialized?.ok) {
        return { ...concurrentlyInitialized, repaired: false };
      }
      if (concurrentlyInitialized?.reason === 'worker_group_capacity_identity_conflict') {
        return concurrentlyInitialized;
      }
      if (
        concurrent?.version !== 3 ||
        concurrent.slug !== slug ||
        concurrent.sessionId !== sessionId ||
        concurrent.phase !== 'legacy_locked'
      ) {
        return {
          ok: false,
          status: 409,
          reason: 'worker_group_capacity_repair_not_applicable',
        };
      }
      const meta = {
        version: 3,
        slug,
        sessionId,
        phase: 'ready',
        bootstrapId: bootstrap.bootstrapId,
        groupCount: 0,
      };
      await transaction.put(WORKER_GROUP_CAPACITY_META_KEY, meta);
      return { ok: true, repaired: true, meta };
    });
  }

  async reserveWorkerGroupSlot({ slug, sessionId, groupId, maxGroupsPerSession, intent }) {
    return this.state.storage.transaction(async (transaction) => {
      const meta = await transaction.get(WORKER_GROUP_CAPACITY_META_KEY);
      if (
        meta?.version !== 3 ||
        meta.slug !== slug ||
        meta.sessionId !== sessionId ||
        meta.phase !== 'ready'
      ) {
        return { ok: false, status: 503, reason: 'worker_group_capacity_state_unavailable' };
      }
      const groupKey = workerGroupCapacityGroupKey(groupId);
      const prior = await transaction.get(groupKey);
      if (prior) {
        return {
          ok: false,
          status: 409,
          reason: prior.active === true ? 'worker_group_exists' : 'worker_group_id_retired',
        };
      }
      if (Number(meta.groupCount || 0) >= maxGroupsPerSession) {
        return { ok: false, status: 409, reason: 'worker_group_session_cap_exceeded' };
      }
      await transaction.put(WORKER_GROUP_CAPACITY_META_KEY, {
        ...meta,
        groupCount: Number(meta.groupCount || 0) + 1,
      });
      await transaction.put(groupKey, {
        version: 2,
        phase: 'creating',
        active: false,
        generation: 1,
        memberCount: 0,
        joinMode: 'admin_add',
        pending: intent,
      });
      return { ok: true, reserved: true, generation: 1 };
    });
  }

  async rollbackWorkerGroupSlot({ slug, sessionId, groupId }) {
    await this.state.storage.transaction(async (transaction) => {
      const meta = await transaction.get(WORKER_GROUP_CAPACITY_META_KEY);
      const key = workerGroupCapacityGroupKey(groupId);
      const groupState = await transaction.get(key);
      if (
        meta?.version !== 3 ||
        meta.slug !== slug ||
        meta.sessionId !== sessionId ||
        meta.phase !== 'ready' ||
        groupState?.phase !== 'creating'
      ) return;
      await transaction.put(WORKER_GROUP_CAPACITY_META_KEY, {
        ...meta,
        groupCount: Math.max(0, Number(meta.groupCount || 0) - 1),
      });
      await transaction.delete(key);
    });
  }

  async activateWorkerGroupCapacity(group) {
    await this.state.storage.transaction(async (transaction) => {
      const groupId = normalizeWorkerGroupId(group?.groupId);
      const key = workerGroupCapacityGroupKey(groupId);
      const prior = await transaction.get(key);
      if (prior?.phase !== 'creating') {
        throw new Error('Worker group creation reservation is unavailable.');
      }
      await transaction.put(key, {
        ...withoutPendingMutation(prior),
        version: 2,
        phase: 'active',
        active: true,
        joinMode: toTrimmedString(group?.joinMode).toLowerCase() || 'admin_add',
        memberVisibility: toTrimmedString(group?.memberVisibility).toLowerCase() || 'admin_only',
        // As stored, so a group from before the setting keeps reading the old rule.
        listed: typeof group?.listed === 'boolean' ? group.listed : undefined,
        removalAuth: toTrimmedString(group?.removalAuth).toLowerCase() || 'both',
        memberLimit: normalizePositiveSafeInteger(group?.memberLimit),
        joinEndsAt: toTrimmedString(group?.joinEndsAt),
        adminAddresses: workerGroupStateAdmins(group),
      });
    });
  }

  async getActiveWorkerGroupCapacity(groupId) {
    const state = await this.state.storage.get(workerGroupCapacityGroupKey(groupId));
    if (state?.version !== 2 || state.phase !== 'active' || state.active !== true) {
      return { ok: false, status: 404, reason: 'worker_group_not_found' };
    }
    return { ok: true, state };
  }

  async beginWorkerGroupUpdate(groupId, intent) {
    return this.state.storage.transaction(async (transaction) => {
      const key = workerGroupCapacityGroupKey(groupId);
      const state = await transaction.get(key);
      if (state?.phase !== 'active' || state.active !== true) {
        return { ok: false, status: 404, reason: 'worker_group_not_found' };
      }
      await transaction.put(key, {
        ...state,
        phase: 'updating',
        // Closed is the conservative join posture while the KV projection is
        // ambiguous or a restrictive update is propagating.
        joinMode: 'admin_add',
        pending: { ...intent, prior: state },
      });
      return { ok: true, prior: state };
    });
  }

  async finalizeWorkerGroupUpdate({ groupId, group }) {
    const key = workerGroupCapacityGroupKey(groupId);
    const joinMode = toTrimmedString(group?.joinMode).toLowerCase() || 'admin_add';
    // Leaving a mode voids its secrets, so switching back never revives a
    // leaked password or forgotten codes: the admin sets or makes new ones.
    // Codes go first, while joins are still closed; a replay repeats this.
    if (joinMode !== 'one_use') {
      const state = await this.state.storage.get(key);
      if (state?.phase === 'updating' && workerGroupInviteCounts(state).unused > 0) {
        await this.revokeAllUnusedWorkerGroupInvites(groupId, new Date(Number(this.now())).toISOString());
      }
    }
    await this.state.storage.transaction(async (transaction) => {
      const state = await transaction.get(key);
      if (state?.phase !== 'updating') return;
      const { signer, signerSetAt, passwordCopyId, ...kept } = withoutPendingMutation(state);
      await transaction.put(key, {
        ...kept,
        ...(joinMode === 'group_password' && signer ? { signer, signerSetAt, passwordCopyId } : {}),
        phase: 'active',
        active: true,
        joinMode,
        memberVisibility: toTrimmedString(group?.memberVisibility).toLowerCase() || 'admin_only',
        // As stored, so a group from before the setting keeps reading the old rule.
        listed: typeof group?.listed === 'boolean' ? group.listed : undefined,
        removalAuth: toTrimmedString(group?.removalAuth).toLowerCase() || 'both',
        memberLimit: normalizePositiveSafeInteger(group?.memberLimit),
        joinEndsAt: toTrimmedString(group?.joinEndsAt),
        adminAddresses: workerGroupStateAdmins(group),
      });
    });
  }

  async rollbackWorkerGroupUpdate({ groupId, prior }) {
    await this.state.storage.transaction(async (transaction) => {
      const key = workerGroupCapacityGroupKey(groupId);
      const state = await transaction.get(key);
      if (state?.phase === 'updating') await transaction.put(key, prior);
    });
  }

  async beginWorkerGroupDelete(groupId, intent) {
    return this.state.storage.transaction(async (transaction) => {
      const key = workerGroupCapacityGroupKey(groupId);
      const state = await transaction.get(key);
      if (state?.phase !== 'active' || state.active !== true) {
        return { ok: false, status: 404, reason: 'worker_group_not_found' };
      }
      await transaction.put(key, {
        ...state,
        phase: 'deleting',
        active: false,
        joinMode: 'admin_add',
        pending: { ...intent, prior: state },
      });
      return { ok: true, prior: state };
    });
  }

  async rollbackWorkerGroupDelete({ groupId, prior }) {
    await this.state.storage.transaction(async (transaction) => {
      const key = workerGroupCapacityGroupKey(groupId);
      const state = await transaction.get(key);
      if (state?.phase === 'deleting') await transaction.put(key, prior);
    });
  }

  async reserveWorkerGroupMemberSlot({
    groupId,
    principalDigest,
    memberCeiling,
    intent,
    join = null,
  }) {
    const nowMs = Number(this.now());
    return this.state.storage.transaction(async (transaction) => {
      const groupKey = workerGroupCapacityGroupKey(groupId);
      const groupState = await transaction.get(groupKey);
      if (groupState?.phase !== 'active' || groupState.active !== true) {
        return join ? workerGroupJoinRefused() : { ok: false, status: 404, reason: 'worker_group_not_found' };
      }
      const generation = Math.max(1, Number(groupState.generation || 0));
      const memberKey = workerGroupCapacityMemberKey({
        groupId,
        generation,
        principalDigest,
      });
      const memberState = await transaction.get(memberKey);
      if (memberState?.state === 'active') {
        return { ok: true, reserved: false, generation, memberKey };
      }
      if (memberState?.state === 'reserved' || memberState?.state === 'removing') {
        return {
          ok: false,
          status: 503,
          reason: 'worker_group_membership_state_pending',
        };
      }
      // A join's code or password is checked, and a code spent, with the seat:
      // two people holding one code can never both get in. Wrong tries are not
      // counted: a right code or password always gets in, so a password's
      // strength is what stops guessing.
      const admitted = join ? await admitWorkerGroupJoin(transaction, { groupId, groupState, credential: join.credential, nowMs }) : { ok: true };
      if (!admitted.ok) return admitted;
      const joinEndsAt = Date.parse(toTrimmedString(groupState.joinEndsAt));
      if (join && joinEndsAt <= nowMs) return { ok: false, status: 403, reason: 'worker_group_join_ended' };
      // No limit of its own and no session ceiling: nothing caps the group.
      const effectiveMemberLimit = effectiveWorkerGroupMemberLimit(normalizePositiveSafeInteger(groupState.memberLimit), memberCeiling);
      if (effectiveMemberLimit && Number(groupState.memberCount || 0) >= effectiveMemberLimit) {
        return { ok: false, status: 409, reason: 'worker_group_member_cap_exceeded' };
      }
      const nextGroupState = { ...groupState, memberCount: Number(groupState.memberCount || 0) + 1, ...membersChanged(groupState) };
      if (admitted.spent) {
        const { key, invite } = admitted.spent;
        await transaction.put(key, { ...invite, state: 'used', usedAt: new Date(nowMs).toISOString() });
        const counts = workerGroupInviteCounts(groupState);
        nextGroupState.invites = { ...counts, unused: Math.max(0, counts.unused - 1), used: counts.used + 1 };
      }
      await transaction.put(groupKey, nextGroupState);
      await transaction.put(memberKey, {
        version: 2,
        state: 'reserved',
        pending: intent,
        // Which code this seat spent, so a failed join can give it back.
        ...(admitted.spent ? { spentInvite: admitted.spent.key } : {}),
      });
      return { ok: true, reserved: true, generation, memberKey };
    });
  }

  async finalizeWorkerGroupMemberSlot(memberKey) {
    await this.state.storage.transaction(async (transaction) => {
      const memberState = await transaction.get(memberKey);
      if (memberState?.state !== 'reserved') return;
      await transaction.put(memberKey, {
        version: 2,
        state: 'active',
      });
    });
  }

  async rollbackWorkerGroupMemberSlot({ groupId, memberKey }) {
    await this.state.storage.transaction(async (transaction) => {
      const groupKey = workerGroupCapacityGroupKey(groupId);
      const groupState = await transaction.get(groupKey);
      const memberState = await transaction.get(memberKey);
      if (groupState?.active && memberState?.state === 'reserved') {
        const nextGroupState = { ...groupState, memberCount: Math.max(0, Number(groupState.memberCount || 0) - 1), ...membersChanged(groupState) };
        const invite = memberState.spentInvite ? await transaction.get(memberState.spentInvite) : null;
        if (invite?.state === 'used') {
          const { usedAt, revokeOnRestore, ...rest } = invite;
          // Revoked while this join was settling: it comes back revoked.
          const state = revokeOnRestore || groupState.invitesRevokedAt >= usedAt ? 'revoked' : 'unused';
          await transaction.put(memberState.spentInvite, { ...rest, state, ...(state === 'revoked' ? { revokedAt: new Date(Number(this.now())).toISOString() } : {}) });
          const counts = workerGroupInviteCounts(groupState);
          nextGroupState.invites = { ...counts, [state]: counts[state] + 1, used: Math.max(0, counts.used - 1) };
        }
        await transaction.put(groupKey, nextGroupState);
        await transaction.put(memberKey, {
          version: 2,
          state: 'removed',
        });
      }
    });
  }

  async beginWorkerGroupMemberRemoval({ groupId, principalDigest, remover, intent }) {
    return this.state.storage.transaction(async (transaction) => {
      const groupKey = workerGroupCapacityGroupKey(groupId);
      const groupState = await transaction.get(groupKey);
      if (groupState?.phase !== 'active' || groupState.active !== true) {
        return { ok: false, status: 404, reason: 'worker_group_not_found' };
      }
      const generation = Math.max(1, Number(groupState.generation || 0));
      const memberKey = workerGroupCapacityMemberKey({
        groupId,
        generation,
        principalDigest,
      });
      const memberState = await transaction.get(memberKey);
      if (memberState?.state !== 'active') {
        return {
          ok: false,
          status: memberState?.state === 'reserved' || memberState?.state === 'removing'
            ? 503
            : 404,
          reason: memberState?.state === 'reserved' || memberState?.state === 'removing'
            ? 'worker_group_membership_state_pending'
            : 'worker_group_member_not_found',
        };
      }
      // Checked once the membership is found, so only members learn the setting, and
      // before the reservation, so a replay never meets a setting changed since.
      const refusal = workerGroupRemovalRefusal(groupState.removalAuth, remover);
      if (refusal) return { ok: false, status: 403, reason: refusal };
      await transaction.put(memberKey, {
        version: 2,
        state: 'removing',
        pending: intent,
      });
      return { ok: true, memberKey };
    });
  }

  async rollbackWorkerGroupMemberRemoval({ memberKey }) {
    await this.state.storage.transaction(async (transaction) => {
      const memberState = await transaction.get(memberKey);
      if (memberState?.state !== 'removing') return;
      await transaction.put(memberKey, {
        version: 2,
        state: 'active',
      });
    });
  }

  async releaseWorkerGroupMemberSlot({ groupId, memberKey }) {
    await this.state.storage.transaction(async (transaction) => {
      const groupKey = workerGroupCapacityGroupKey(groupId);
      const groupState = await transaction.get(groupKey);
      const memberState = await transaction.get(memberKey);
      if (!groupState || memberState?.state !== 'removing') return;
      await transaction.put(groupKey, {
        ...groupState,
        memberCount: Math.max(0, Number(groupState.memberCount || 0) - 1),
        ...membersChanged(groupState),
      });
      await transaction.put(memberKey, {
        version: 2,
        state: 'removed',
      });
    });
  }

  async releaseWorkerGroupCapacity({ slug, sessionId, groupId }) {
    await this.state.storage.transaction(async (transaction) => {
      const meta = await transaction.get(WORKER_GROUP_CAPACITY_META_KEY);
      const key = workerGroupCapacityGroupKey(groupId);
      const groupState = await transaction.get(key);
      if (
        meta?.version !== 3 ||
        meta.slug !== slug ||
        meta.sessionId !== sessionId ||
        meta.phase !== 'ready' ||
        groupState?.phase !== 'deleting'
      ) return;
      await transaction.put(WORKER_GROUP_CAPACITY_META_KEY, {
        ...meta,
        groupCount: Math.max(0, Number(meta.groupCount || 0) - 1),
      });
      await transaction.put(key, {
        ...withoutPendingMutation(groupState),
        phase: 'deleted',
        active: false,
        memberCount: 0,
      });
    });
  }

  // Settles the reservation a KV mutation returned on: finalize on success,
  // release on a definite failure. A thrown mutation leaves it pending.
  async completeWorkerGroupReservation(mutation, result, reservation, { replay = false } = {}) {
    const { slug, sessionId, groupId, operation } = mutation;
    if (!result.ok) {
      if (operation === 'create' && !replay && !DEFINITELY_PREWRITE_WORKER_GROUP_CREATE_FAILURES.has(result.reason)) return;
      await this.state.storage.delete(workerGroupBackupPendingKey(mutation, reservation));
      if (operation === 'create') {
        // A live create keeps its slot unless the failure preceded any write;
        // a replay already counts an earlier attempt's write as done.
        await this.rollbackWorkerGroupSlot({ slug, sessionId, groupId });
      } else if (operation === 'update') {
        await this.rollbackWorkerGroupUpdate({ groupId, prior: reservation.prior });
      } else if (operation === 'delete') {
        await this.rollbackWorkerGroupDelete({ groupId, prior: reservation.prior });
      } else if (operation === 'remove-member') {
        await this.rollbackWorkerGroupMemberRemoval({ memberKey: reservation.memberKey });
      } else if (reservation?.reserved) {
        await this.rollbackWorkerGroupMemberSlot({ groupId, memberKey: reservation.memberKey });
      }
      return;
    }
    // Count a confirmed effect, including a replay that finishes an interrupted
    // write. Pending markers block snapshots until revision and capacity agree.
    if (replay || result.created !== false) await bumpStorageBackupRevision(this.state.storage);
    // Clear the marker before finalization: a crash after it leaves a replayable
    // reservation, never an orphan marker beside already-finalized capacity.
    await this.state.storage.delete(workerGroupBackupPendingKey(mutation, reservation));
    if (operation === 'create') {
      await this.activateWorkerGroupCapacity(result.group);
    } else if (operation === 'update') {
      await this.finalizeWorkerGroupUpdate({ groupId, group: result.group });
    } else if (operation === 'delete') {
      await this.releaseWorkerGroupCapacity({ slug, sessionId, groupId });
    } else if (operation === 'remove-member') {
      await this.releaseWorkerGroupMemberSlot({ groupId, memberKey: reservation.memberKey });
    } else if (reservation?.reserved) {
      await this.finalizeWorkerGroupMemberSlot(reservation.memberKey);
    }
  }

  async replayWorkerGroupMutation({ slug, sessionId, groupId, operation, intent }, reservation) {
    const mutation = {
      slug,
      sessionId,
      groupId,
      operation,
      input: operation === 'create'
        ? { ...(isObjectRecord(intent.input) ? intent.input : {}), groupId }
        : (isObjectRecord(intent.input) ? intent.input : {}),
      principal: intent.principal,
      actorPrincipal: intent.actorPrincipal ?? null,
    };
    let result;
    await this.state.storage.put(workerGroupBackupPendingKey(mutation, reservation), true);
    try {
      result = await executeWorkerGroupMutation({ env: this.env, ...mutation, capacityAuthorized: true, resume: true });
    } catch {
      return { ok: false, status: 503, reason: 'worker_group_mutation_ambiguous' };
    }
    await this.completeWorkerGroupReservation(mutation, result, reservation, { replay: true });
    return { ok: true, replayed: { operation, input: mutation.input, actor: mutation.actorPrincipal?.address, result } };
  }

  // A thrown KV mutation may or may not have been applied, so its reservation
  // stays pending with its intent. Before anything else reads or changes that
  // group or member, replay the intent: re-applying is convergent, and an effect
  // an earlier attempt already made counts as done. Reservations recorded before
  // intents existed replay with an empty input.
  async settleWorkerGroupReservations({ slug, sessionId, groupIds, principal = null, shared = false }) {
    const principalDigest = principal ? await sha256Hex(`worker-group-member:${principal.key}`) : '';
    const replayed = [];
    for (const groupId of groupIds) {
      const groupKey = workerGroupCapacityGroupKey(groupId);
      let state = await this.state.storage.get(groupKey);
      const operation = PENDING_WORKER_GROUP_OPERATIONS[state?.phase];
      if (operation && shared) throw NEEDS_EXCLUSIVE_WORKER_GROUP_OPERATION;
      if (operation) {
        const intent = isObjectRecord(state.pending) ? state.pending : {};
        // An unrecorded prior state restores the group with joins still closed.
        const prior = intent.prior || { ...withoutPendingMutation(state), phase: 'active', active: true };
        const settled = await this.replayWorkerGroupMutation(
          { slug, sessionId, groupId, operation, intent },
          operation === 'create' ? { reserved: true } : { ok: true, prior },
        );
        if (!settled.ok) return settled;
        replayed.push(settled.replayed);
        state = await this.state.storage.get(groupKey);
      }
      if (!principalDigest || state?.phase !== 'active') continue;
      const memberKey = workerGroupCapacityMemberKey({
        groupId,
        generation: Math.max(1, Number(state.generation || 0)),
        principalDigest,
      });
      const member = await this.state.storage.get(memberKey);
      const memberOperation = PENDING_WORKER_GROUP_MEMBER_OPERATIONS[member?.state];
      if (!memberOperation) continue;
      const settled = await this.replayWorkerGroupMutation(
        {
          slug,
          sessionId,
          groupId,
          operation: memberOperation,
          intent: isObjectRecord(member.pending) ? member.pending : { principal: principal.principal },
        },
        memberOperation === 'add-member' ? { reserved: true, memberKey } : { ok: true, memberKey },
      );
      if (!settled.ok) return settled;
      replayed.push({ ...settled.replayed, principalKey: principal.key });
    }
    return { ok: true, replayed };
  }

  // A deleted group's id is never used again, so a join or removal left pending in it can never replay, and its
  // marker would refuse every backup. Each such seat ends as not joined. The member rows KV may hold for it stay,
  // as every deleted group's do: the group's deleted state here is what refuses them. Runs alone, with backups.
  async settleDeletedWorkerGroupMembers() {
    const { storage } = this.state;
    const prefix = `${WORKER_GROUP_BACKUP_PENDING_PREFIX}${encodeURIComponent(WORKER_GROUP_CAPACITY_MEMBER_PREFIX)}`;
    let after = '';
    for (;;) {
      const page = [...await storage.list({ prefix, startAfter: after, limit: 100 })];
      for (const [markerKey] of page) {
        const memberKey = decodeURIComponent(markerKey.slice(WORKER_GROUP_BACKUP_PENDING_PREFIX.length));
        const groupId = decodeURIComponent(memberKey.slice(WORKER_GROUP_CAPACITY_MEMBER_PREFIX.length).split(':')[0]);
        if ((await storage.get(workerGroupCapacityGroupKey(groupId)))?.phase !== 'deleted') continue;
        // Counted first, as a settled reservation is: a snapshot begun before the change can no longer finish.
        await bumpStorageBackupRevision(storage);
        await storage.transaction(async (transaction) => {
          const member = await transaction.get(memberKey);
          if (PENDING_WORKER_GROUP_MEMBER_OPERATIONS[member?.state]) {
            await transaction.put(memberKey, { version: 2, state: 'removed' });
          }
          await transaction.delete(markerKey);
        });
      }
      if (page.length < 100) break;
      after = page.at(-1)[0];
    }
  }

  async executeWorkerGroupReady(payload) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
    if (!slug || !sessionId) {
      return jsonResponse({
        ok: false,
        status: 400,
        reason: 'worker_group_session_identity_invalid',
      }, 400);
    }
    const initialized = await this.initializeWorkerGroupCapacity(slug, sessionId);
    return jsonResponse(initialized, initialized.ok ? 200 : (initialized.status || 503));
  }

  executeWorkerGroupReconcileEmpty(payload) {
    return this.serializeWorkerGroupOperation(async () => {
      const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
      const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
      if (!slug || !sessionId) {
        return jsonResponse({
          ok: false,
          status: 400,
          reason: 'worker_group_session_identity_invalid',
        }, 400);
      }
      const reconciled = await this.reconcileEmptyWorkerGroupCapacity(slug, sessionId);
      return jsonResponse(reconciled, reconciled.ok ? 200 : (reconciled.status || 503));
    });
  }

  // Whether a read invite's signer is the group password's: a read spends
  // nothing, and a group being updated, deleted or no longer on a password
  // refuses, the same way for each.
  async executeWorkerGroupReadInvite(payload) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
    const groupId = normalizeWorkerGroupId(payload?.groupId);
    const signer = normalizeWorkerGroupSigner(payload?.signer);
    // A one-use code's read proof in place of a signer: the group's unused codes are looked at, and none is spent.
    const code = signer ? null : normalizeWorkerGroupReadCode(payload?.code);
    if (!slug || !sessionId || !groupId || (!signer && !code)) {
      return jsonResponse({ ok: false, status: 400, reason: 'worker_group_read_invite_invalid' }, 400);
    }
    const initialized = await this.initializeWorkerGroupCapacity(slug, sessionId);
    if (!initialized.ok) return jsonResponse(initialized, initialized.status || 503);
    const group = await this.getActiveWorkerGroupCapacity(groupId);
    let admitted = false;
    if (signer) {
      admitted = group.ok && group.state.joinMode === 'group_password' && constantTimeEqual(signer, group.state.signer);
    } else {
      // A sender past its count of wrong proofs is refused unlooked-at, in the same words as any other miss.
      const from = typeof payload?.from === 'string' ? payload.from : '';
      const nowMs = Date.now();
      this.workerGroupReadCodeMisses ||= createWorkerGroupReadCodeMisses();
      // A code reads while it could still join: once the group's joining has closed, it reads nothing either.
      const takesCodes = group.ok && group.state.joinMode === 'one_use' &&
        !(Date.parse(toTrimmedString(group.state.joinEndsAt)) <= nowMs);
      if (takesCodes && !this.workerGroupReadCodeMisses.blocked(from, nowMs)) {
        const prefix = workerGroupInvitePrefix(groupId);
        const found = await this.state.storage.list({ prefix: `${prefix}${code.hashPrefix}`, limit: 4 });
        admitted = await matchesUnusedWorkerGroupInvite({
          code, nowMs, candidates: [...found].map(([key, invite]) => [key.slice(prefix.length), invite]),
        });
        // Only a wrong proof for a group that takes codes is a guess; a group being changed, or closed, is not.
        if (!admitted) this.workerGroupReadCodeMisses.miss(from, nowMs);
      }
    }
    return admitted
      ? jsonResponse({ ok: true, status: 200, groupId }, 200)
      : jsonResponse({ ok: false, status: 403, reason: 'worker_group_read_invite_invalid' }, 403);
  }

  executeWorkerGroupAuthorization(payload) {
    const principalKey = normalizeWorkerGroupPrincipal(payload?.principal).key || '';
    return this.runWorkerGroupMemberOperation(principalKey, async (shared) => {
      const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
      const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
      const groupId = normalizeWorkerGroupId(payload?.groupId);
      const principal = normalizeWorkerGroupPrincipal(payload?.principal);
      if (!slug || !sessionId || !groupId || !principal.ok) {
        return jsonResponse({
          ok: false,
          status: 400,
          reason: 'worker_group_authorization_invalid',
        }, 400);
      }
      const initialized = await this.initializeWorkerGroupCapacity(slug, sessionId);
      if (!initialized.ok) {
        return jsonResponse(initialized, initialized.status || 503);
      }
      const settled = await this.settleWorkerGroupReservations({ slug, sessionId, groupIds: [groupId], principal, shared });
      if (!settled.ok) return jsonResponse(settled, settled.status || 503);
      const group = await this.getActiveWorkerGroupCapacity(groupId);
      if (!group.ok) return jsonResponse(group, group.status || 404);
      const principalDigest = await sha256Hex(`worker-group-member:${principal.key}`);
      const memberKey = workerGroupCapacityMemberKey({
        groupId,
        generation: Math.max(1, Number(group.state.generation || 0)),
        principalDigest,
      });
      const member = await this.state.storage.get(memberKey);
      if (member?.state !== 'active') {
        return jsonResponse({
          ok: false,
          status: 403,
          reason: 'worker_group_membership_denied',
          principal: principal.principal,
        }, 403);
      }
      return jsonResponse({
        ok: true,
        status: 200,
        store: 'durable_object',
        principal: principal.principal,
        groupId,
        group: {
          groupId,
          joinMode: group.state.joinMode,
          memberVisibility: group.state.memberVisibility,
          listed: resolveWorkerGroupListed(group.state),
          memberCount: Number(group.state.memberCount || 0),
        },
      }, 200);
    });
  }

  executeWorkerGroupCatalog(payload) {
    const principalKey = normalizeWorkerGroupPrincipal(payload?.principal).key || '';
    return this.runWorkerGroupMemberOperation(principalKey, async (shared) => {
      const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
      const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
      const requestedGroupIds = Array.isArray(payload?.groupIds)
        ? payload.groupIds.map((groupId) => normalizeWorkerGroupId(groupId))
        : [];
      const maxGroups = resolveWorkerGroupCaps(this.env).maxGroupsPerSession;
      const uniqueGroupIds = [...new Set(requestedGroupIds)];
      const principal = payload?.principal == null
        ? null
        : normalizeWorkerGroupPrincipal(payload.principal);
      if (
        !slug ||
        !sessionId ||
        !requestedGroupIds.length ||
        requestedGroupIds.some((groupId) => !groupId) ||
        uniqueGroupIds.length !== requestedGroupIds.length ||
        uniqueGroupIds.length > maxGroups ||
        (principal && !principal.ok)
      ) {
        return jsonResponse({
          ok: false,
          status: 400,
          reason: 'worker_group_catalog_invalid',
        }, 400);
      }
      const initialized = await this.initializeWorkerGroupCapacity(slug, sessionId);
      if (!initialized.ok) {
        return jsonResponse(initialized, initialized.status || 503);
      }
      const settled = await this.settleWorkerGroupReservations({ slug, sessionId, groupIds: uniqueGroupIds, principal, shared });
      if (!settled.ok) return jsonResponse(settled, settled.status || 503);
      const principalDigest = principal
        ? await sha256Hex(`worker-group-member:${principal.key}`)
        : '';
      const groups = [];
      for (const groupId of uniqueGroupIds) {
        const group = await this.getActiveWorkerGroupCapacity(groupId);
        if (!group.ok) continue;
        let isMember = false;
        if (principalDigest) {
          const memberKey = workerGroupCapacityMemberKey({
            groupId,
            generation: Math.max(1, Number(group.state.generation || 0)),
            principalDigest,
          });
          const member = await this.state.storage.get(memberKey);
          isMember = member?.state === 'active';
        }
        groups.push({
          groupId,
          joinMode: group.state.joinMode,
          memberVisibility: group.state.memberVisibility,
          listed: resolveWorkerGroupListed(group.state),
          memberCount: Number(group.state.memberCount || 0),
          membersRevision: Number(group.state.membersRevision || 0),
          membersChangedAt: Number(group.state.membersChangedAt || 0),
          isMember,
          ...(payload?.groupAdmin == null ? {} : {
            isAdmin: (await this.readWorkerGroupAdmins({ slug, sessionId, groupId }, group.state))
              .some((admin) => sameWorkerGroupAdmin(admin, payload.groupAdmin)),
          }),
          // For admins only: whether a password is set and how many codes
          // there are, never the password's signer or a code.
          ...(payload?.admin === true ? {
            admin: {
              passwordSet: Boolean(group.state.signer),
              ...(group.state.joinMode === 'group_password' ? { passwordCopyId: group.state.passwordCopyId || '' } : {}),
              ...(group.state.joinMode === 'one_use' ? { invites: workerGroupInviteCounts(group.state) } : {}),
            },
          } : {}),
        });
      }
      return jsonResponse({
        ok: true,
        status: 200,
        store: 'durable_object',
        groups,
      }, 200);
    });
  }

  executeWorkerGroupMemberships(payload) {
    const principalKey = normalizeWorkerGroupPrincipal(payload?.principal).key || '';
    return this.runWorkerGroupMemberOperation(principalKey, async (shared) => {
      const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
      const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
      const principal = normalizeWorkerGroupPrincipal(payload?.principal);
      if (!slug || !sessionId || !principal.ok) {
        return jsonResponse({ ok: false, status: 400, reason: 'worker_group_memberships_invalid' }, 400);
      }
      const initialized = await this.initializeWorkerGroupCapacity(slug, sessionId);
      if (!initialized.ok) return jsonResponse(initialized, initialized.status || 503);
      const listGroupStates = () => this.state.storage.list({ prefix: WORKER_GROUP_CAPACITY_GROUP_PREFIX });
      const pending = await listGroupStates();
      if (pending instanceof Map) {
        const groupIds = [...pending.keys()].map((key) => {
          try {
            return normalizeWorkerGroupId(decodeURIComponent(String(key).slice(WORKER_GROUP_CAPACITY_GROUP_PREFIX.length)));
          } catch {
            return '';
          }
        }).filter(Boolean);
        const settled = await this.settleWorkerGroupReservations({ slug, sessionId, groupIds, principal, shared });
        if (!settled.ok) return jsonResponse(settled, settled.status || 503);
      }
      // Re-read settled state; capacity totals below must agree with it.
      const entries = await listGroupStates();
      if (!(entries instanceof Map)) {
        return jsonResponse({ ok: false, status: 503, reason: 'worker_group_capacity_state_unavailable' }, 503);
      }
      const activeGroups = [];
      for (const [key, state] of entries) {
        const encodedGroupId = String(key).slice(WORKER_GROUP_CAPACITY_GROUP_PREFIX.length);
        let groupId = '';
        try {
          groupId = normalizeWorkerGroupId(decodeURIComponent(encodedGroupId));
        } catch {
          groupId = '';
        }
        if (!groupId || workerGroupCapacityGroupKey(groupId) !== key) {
          return jsonResponse({ ok: false, status: 503, reason: 'worker_group_capacity_state_unavailable' }, 503);
        }
        if (state?.version === 2 && state.phase === 'active' && state.active === true) {
          activeGroups.push({ groupId, state });
        }
      }
      const meta = await this.state.storage.get(WORKER_GROUP_CAPACITY_META_KEY);
      if (activeGroups.length !== Number(meta?.groupCount)) {
        return jsonResponse({ ok: false, status: 503, reason: 'worker_group_capacity_state_unavailable' }, 503);
      }
      const principalDigest = await sha256Hex(`worker-group-member:${principal.key}`);
      const groups = [];
      for (const { groupId, state } of activeGroups.sort((left, right) => left.groupId.localeCompare(right.groupId))) {
        const memberKey = workerGroupCapacityMemberKey({
          groupId,
          generation: Math.max(1, Number(state.generation || 0)),
          principalDigest,
        });
        const member = await this.state.storage.get(memberKey);
        if (member?.state !== 'active') continue;
        const memberCount = Number(state.memberCount);
        if (!Number.isSafeInteger(memberCount) || memberCount < 0) {
          return jsonResponse({ ok: false, status: 503, reason: 'worker_group_capacity_state_unavailable' }, 503);
        }
        groups.push({
          groupId,
          joinMode: state.joinMode,
          memberVisibility: state.memberVisibility,
          listed: resolveWorkerGroupListed(state),
          memberCount,
        });
      }
      return jsonResponse(
        { ok: true, status: 200, store: 'durable_object', principal: principal.principal, groups },
        200,
      );
    });
  }

  async executeAuthorizedWorkerGroupMutation(payload) {
    // Hold the authority queue across the separate group object's commit, so
    // no config change lands mid-commit. Group commits share it with one
    // another; the group object orders them. Group mutation/recovery uses only
    // its own durable state and KV; it must not call back into session config
    // while this queue is held.
    return this.sessionConfigQueue.shared('', async () => {
      try {
        // A join or a member's own leave needs only the current authorization
        // epoch, which every access change moves, so a content-only setting
        // save made meanwhile does not refuse it. Other changes keep the revision.
        const ownMembership = payload?.operation === 'join' ||
          (payload?.operation === 'remove-member' && payload?.remover === 'member');
        const authority = await this.assertSessionAuthority(payload, { requireRevision: !ownMembership });
        const { expectedAuthority: _expectedAuthority, ...mutation } = payload;
        // The ceiling comes from the config this object holds, never the request.
        const result = await forwardWorkerGroupMutation({
          ...mutation,
          memberCeiling: authority?.config?.groupMemberCeiling,
          env: this.env,
        });
        return jsonResponse(result, result.status || (result.ok ? 200 : 503));
      } catch (error) {
        return jsonResponse({ ok: false, error: error.message || 'Worker group request failed.',
          reason: error.status === 409 ? 'session_authority_changed' : 'worker_group_coordination_unavailable' }, error.status || 503);
      }
    });
  }

  async executeWorkerGroupMutation(payload) {
    if (WORKER_GROUP_SECRET_OPERATIONS.has(toTrimmedString(payload?.operation).toLowerCase())) {
      return this.serializeWorkerGroupOperation(() => this.applyWorkerGroupSecretOperation(payload));
    }
    if (WORKER_GROUP_ADMIN_LIST_OPERATIONS.has(toTrimmedString(payload?.operation).toLowerCase())) {
      return this.serializeWorkerGroupOperation(() => this.applyWorkerGroupAdminChange(payload));
    }
    if (WORKER_GROUP_MEMBER_MUTATIONS.has(toTrimmedString(payload?.operation).toLowerCase())) {
      const principalKey = normalizeWorkerGroupPrincipal(payload?.principal).key || '';
      return this.runWorkerGroupMemberOperation(principalKey, (shared) => this.applyWorkerGroupMutation(payload, shared));
    }
    return this.serializeWorkerGroupOperation(() => this.applyWorkerGroupMutation(payload, false));
  }

  // A group's admins: as this object holds them, or, for a group saved before
  // it held them, as the group's record names them.
  async readWorkerGroupAdmins({ slug, sessionId, groupId }, state) {
    return Array.isArray(state?.adminAddresses)
      ? state.adminAddresses
      : readWorkerGroupRecordAdmins({ env: this.env, slug, sessionId, groupId });
  }

  // Whether a change only the group's own admins may make comes from one of
  // them. Checked as the change is made, so a removed admin can't make it.
  async workerGroupAdminRefusal(payload, mutation, state) {
    if (payload?.groupAdmin == null) return null;
    const admins = await this.readWorkerGroupAdmins(mutation, state);
    return admins.some((admin) => sameWorkerGroupAdmin(admin, payload.groupAdmin)) ? null : workerGroupAdminRequired();
  }

  // One admin added or removed, saved as an update of the group's whole list,
  // worked out here while no other change to the group can run. The last admin
  // stays; adding one already there, or removing one who isn't, changes nothing.
  async applyWorkerGroupAdminChange(payload) {
    const mutation = normalizeWorkerGroupMutation(payload);
    if (!mutation) return jsonResponse({ ok: false, status: 400, reason: 'worker_group_mutation_invalid' }, 400);
    const initialized = await this.initializeWorkerGroupCapacity(mutation.slug, mutation.sessionId);
    if (!initialized.ok) return jsonResponse(initialized, initialized.status || 503);
    const settled = await this.settleWorkerGroupReservations({
      slug: mutation.slug,
      sessionId: mutation.sessionId,
      groupIds: [mutation.groupId],
    });
    if (!settled.ok) return jsonResponse(settled, settled.status || 503);
    const active = await this.getActiveWorkerGroupCapacity(mutation.groupId);
    if (!active.ok) return payload?.groupAdmin != null ? workerGroupAdminRequired() : jsonResponse(active, active.status || 404);
    const refusal = await this.workerGroupAdminRefusal(payload, mutation, active.state);
    if (refusal) return refusal;
    const admins = await this.readWorkerGroupAdmins(mutation, active.state);
    const listed = admins.includes(mutation.admin);
    let adminAddresses = admins;
    if (mutation.operation === 'admins-add' && !listed) {
      if (admins.length >= WORKER_GROUP_ADMINS_MAX) {
        return jsonResponse({ ok: false, status: 409, reason: 'too_many_group_admins' }, 409);
      }
      adminAddresses = [...admins, mutation.admin];
    } else if (mutation.operation === 'admins-remove' && listed) {
      if (admins.length === 1) return jsonResponse({ ok: false, status: 409, reason: 'worker_group_last_admin' }, 409);
      adminAddresses = admins.filter((admin) => admin !== mutation.admin);
    }
    return this.applyWorkerGroupMutation({ ...payload, operation: 'update', input: { adminAddresses } }, false);
  }

  async applyWorkerGroupMutation(payload, shared) {
    if (
      toTrimmedString(payload?.operation).toLowerCase() === 'create' &&
      isAddressShapedWorkerGroupId(payload?.input?.groupId)
    ) {
      return jsonResponse({ ok: false, status: 400, reason: 'invalid_worker_group_id' }, 400);
    }
    // A group's admins run that group; making a group is the session's to allow.
    if (toTrimmedString(payload?.operation).toLowerCase() === 'create' && payload?.groupAdmin != null) {
      return jsonResponse({ ok: false, status: 403, reason: 'worker_group_admin_required' }, 403);
    }
    const mutation = normalizeWorkerGroupMutation(payload);
    if (!mutation) {
      return jsonResponse({
        ok: false,
        status: 400,
        reason: 'worker_group_mutation_invalid',
      }, 400);
    }
    const initialized = await this.initializeWorkerGroupCapacity(mutation.slug, mutation.sessionId);
    if (!initialized.ok) {
      return jsonResponse(initialized, initialized.status || 503);
    }
    const caps = resolveWorkerGroupCaps(this.env);
    const memberCeiling = resolveWorkerGroupMemberCeiling(payload?.memberCeiling);
    if (
      (mutation.operation === 'create' || mutation.operation === 'update') &&
      memberCeiling && Number(mutation.input?.memberLimit) > memberCeiling
    ) {
      return jsonResponse({ ok: false, status: 400, reason: 'worker_group_member_limit_above_ceiling' }, 400);
    }
    let groupReservation = null;
    let memberReservation = null;
    let updateReservation = null;
    let deleteReservation = null;
    let removalReservation = null;
    let principalDigest = '';
    let activeGroup = null;
    const intent = {
      ...(mutation.operation === 'delete' ? {} : { input: pickWorkerGroupInput(mutation.input) }),
      ...(mutation.principal ? { principal: mutation.principal } : {}),
      actorPrincipal: mutation.actorPrincipal,
    };
    if (byteLength(JSON.stringify(intent)) > WORKER_GROUP_INTENT_MAX_BYTES) {
      return jsonResponse({ ok: false, status: 400, reason: 'worker_group_input_too_large' }, 400);
    }
    {
      // A retried create meets its own pending reservation here too.
      const settled = await this.settleWorkerGroupReservations({
        slug: mutation.slug,
        sessionId: mutation.sessionId,
        groupIds: [mutation.groupId],
        principal: mutation.principal ? { principal: mutation.principal, key: mutation.principalKey } : null,
        shared,
      });
      if (!settled.ok) return jsonResponse(settled, settled.status || 503);
      // A retry of the request the settle just finished gets that outcome, not
      // already-exists or not-found for its own effect. Updates still apply.
      // A pending member slot always replays as add-member, so it also finishes
      // a resent join, even if joining has closed since the first attempt.
      const finished = settled.replayed.find((entry) => entry.result.ok &&
        // A group's own admin gets the outcome of their own request only.
        (payload?.groupAdmin == null || sameWorkerGroupAdmin(entry.actor, payload.groupAdmin)) &&
        (entry.operation === mutation.operation &&
        (mutation.operation === 'delete' ||
          (mutation.operation === 'remove-member' && entry.principalKey === mutation.principalKey) ||
          (mutation.operation === 'create' && sameWorkerGroupInput(entry.input, intent.input))) ||
        (entry.operation === 'add-member' && (mutation.operation === 'join' || mutation.operation === 'add-member') &&
          entry.principalKey === mutation.principalKey)));
      if (finished) return this.respondToWorkerGroupMutation(mutation, finished.result);
    }
    // A join's code or signature is reduced to a hash or signer here and goes
    // no further: never into the intent, KV or an answer. It is reduced before
    // the group is looked up, so an unknown group takes as long to refuse.
    const joinCredential = mutation.operation === 'join'
      ? await resolveWorkerGroupJoinCredential({
        credential: payload?.credential,
        sessionId: mutation.sessionId,
        groupId: mutation.groupId,
        address: mutation.principal?.address,
      })
      : null;
    if (mutation.operation === 'create') {
      groupReservation = await this.reserveWorkerGroupSlot({
        slug: mutation.slug,
        sessionId: mutation.sessionId,
        groupId: mutation.groupId,
        maxGroupsPerSession: caps.maxGroupsPerSession,
        intent,
      });
      if (!groupReservation.ok) {
        return jsonResponse(groupReservation, groupReservation.status || 409);
      }
    } else {
      activeGroup = await this.getActiveWorkerGroupCapacity(mutation.groupId);
      if (!activeGroup.ok) {
        // A join can't tell an unknown group from a wrong code.
        if (mutation.operation === 'join' && activeGroup.status === 404) {
          return jsonResponse(workerGroupJoinRefused(), 403);
        }
        if (payload?.groupAdmin != null) return workerGroupAdminRequired();
        return jsonResponse(activeGroup, activeGroup.status || 404);
      }
      const refusal = await this.workerGroupAdminRefusal(payload, mutation, activeGroup.state);
      if (refusal) return refusal;
      if (mutation.operation === 'update') {
        if (Object.prototype.hasOwnProperty.call(mutation.input, 'memberLimit')) {
          const requestedMemberLimit = Number(mutation.input.memberLimit);
          if (
            Number.isSafeInteger(requestedMemberLimit) &&
            requestedMemberLimit > 0 &&
            requestedMemberLimit < Number(activeGroup.state.memberCount || 0)
          ) {
            return jsonResponse({
              ok: false,
              status: 409,
              reason: 'worker_group_member_limit_below_current',
            }, 409);
          }
        }
        // The admins this object holds are the group's; the KV record the update
        // starts from may lag behind them. An update that names no list keeps them:
        // a saved group never reads the one adminAddress an older site sends.
        const heldAdmins = activeGroup.state.adminAddresses;
        if (Array.isArray(heldAdmins) && !Object.hasOwn(mutation.input, 'adminAddresses')) {
          mutation.input = { ...mutation.input, adminAddresses: heldAdmins };
          intent.input = pickWorkerGroupInput(mutation.input);
        }
        updateReservation = await this.beginWorkerGroupUpdate(mutation.groupId, intent);
        if (!updateReservation.ok) {
          return jsonResponse(updateReservation, updateReservation.status || 404);
        }
      } else if (mutation.operation === 'delete') {
        deleteReservation = await this.beginWorkerGroupDelete(mutation.groupId, intent);
        if (!deleteReservation.ok) return jsonResponse(deleteReservation, deleteReservation.status || 404);
      }
    }
    if (mutation.operation === 'add-member' || mutation.operation === 'join') {
      principalDigest = await sha256Hex(`worker-group-member:${mutation.principalKey}`);
      memberReservation = await this.reserveWorkerGroupMemberSlot({
        groupId: mutation.groupId,
        principalDigest,
        memberCeiling,
        intent,
        join: mutation.operation === 'join' ? { credential: joinCredential } : null,
      });
      if (!memberReservation.ok) {
        return jsonResponse(memberReservation, memberReservation.status || 409);
      }
    } else if (mutation.operation === 'remove-member') {
      principalDigest = await sha256Hex(`worker-group-member:${mutation.principalKey}`);
      removalReservation = await this.beginWorkerGroupMemberRemoval({
        groupId: mutation.groupId,
        principalDigest,
        remover: mutation.remover,
        intent,
      });
      if (!removalReservation.ok) {
        return jsonResponse(removalReservation, removalReservation.status || 404);
      }
    }

    const reservation = groupReservation || updateReservation || deleteReservation || memberReservation || removalReservation;
    await this.state.storage.put(workerGroupBackupPendingKey(mutation, reservation), true);
    let result;
    try {
      result = await executeWorkerGroupMutation({
        env: this.env,
        ...mutation,
        capacityAuthorized: true,
      });
    } catch {
      // KV may have accepted a write before surfacing an error. Retain the
      // reservation, with its intent, until a later operation replays it.
      return jsonResponse({
        ok: false,
        status: 503,
        reason: 'worker_group_mutation_ambiguous',
      }, 503);
    }

    await this.completeWorkerGroupReservation(
      mutation,
      result,
      reservation,
    );
    if (!result.ok) return jsonResponse(result, result.status || 400);
    return this.respondToWorkerGroupMutation(mutation, result);
  }

  // Revokes the unused codes among `keys` in one transaction. Revoking by hash
  // marks a code spent by a join still settling too: if that join fails, its
  // code comes back revoked, not usable. Revoking all of them stamps the time,
  // which does the same for every such code.
  async revokeWorkerGroupInvites(groupId, keys, { nowIso, all = false }) {
    const groupKey = workerGroupCapacityGroupKey(groupId);
    return this.state.storage.transaction(async (transaction) => {
      const state = await transaction.get(groupKey);
      const counts = workerGroupInviteCounts(state);
      let revoked = 0;
      for (const key of keys) {
        const record = await transaction.get(key);
        if (record?.state === 'used' && !all) await transaction.put(key, { ...record, revokeOnRestore: true });
        if (record?.state !== 'unused') continue;
        await transaction.put(key, { ...record, state: 'revoked', revokedAt: nowIso });
        counts.unused = Math.max(0, counts.unused - 1);
        counts.revoked += 1;
        revoked += 1;
      }
      await transaction.put(groupKey, { ...state, invites: counts, ...(all ? { invitesRevokedAt: nowIso } : {}) });
      return { revoked, counts };
    });
  }

  // A page at a time, so a group with many codes never loads them all.
  async revokeAllUnusedWorkerGroupInvites(groupId, nowIso) {
    const prefix = workerGroupInvitePrefix(groupId);
    let revoked = 0;
    let counts;
    let after = '';
    do {
      const page = [...await this.state.storage.list({ prefix, startAfter: after, limit: WORKER_GROUP_REVOKE_BATCH })];
      after = page.length === WORKER_GROUP_REVOKE_BATCH ? page.at(-1)[0] : '';
      const keys = page.filter(([, record]) => record?.state === 'unused').map(([key]) => key);
      const batch = await this.revokeWorkerGroupInvites(groupId, keys, { nowIso, all: true });
      revoked += batch.revoked;
      counts = batch.counts;
    } while (after);
    return { revoked, counts };
  }

  async applyWorkerGroupSecretOperation(payload) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const sessionId = resolveCanonicalWorkerSessionIdHex({ sessionId: payload?.sessionId });
    const groupId = normalizeWorkerGroupId(payload?.groupId);
    const operation = toTrimmedString(payload?.operation).toLowerCase();
    const input = isObjectRecord(payload?.input) ? payload.input : {};
    const refuse = (status, reason) => jsonResponse({ ok: false, status, reason }, status);
    if (!slug || !sessionId || !groupId) return refuse(400, 'worker_group_mutation_invalid');
    const initialized = await this.initializeWorkerGroupCapacity(slug, sessionId);
    if (!initialized.ok) return jsonResponse(initialized, initialized.status || 503);
    const settled = await this.settleWorkerGroupReservations({ slug, sessionId, groupIds: [groupId] });
    if (!settled.ok) return jsonResponse(settled, settled.status || 503);
    const active = await this.getActiveWorkerGroupCapacity(groupId);
    if (!active.ok) return payload?.groupAdmin != null ? workerGroupAdminRequired() : jsonResponse(active, active.status || 404);
    const refusal = await this.workerGroupAdminRefusal(payload, { slug, sessionId, groupId }, active.state);
    if (refusal) return refusal;
    const groupKey = workerGroupCapacityGroupKey(groupId);
    const nowIso = new Date(Number(this.now())).toISOString();
    const needsMode = (joinMode) => active.state.joinMode === joinMode ? null : refuse(409, 'worker_group_join_mode_mismatch');

    if (operation === 'password-set') {
      const mismatch = needsMode('group_password');
      if (mismatch) return mismatch;
      const signer = normalizeWorkerGroupSigner(input.signer);
      if (!signer) return refuse(400, 'invalid_group_password_signer');
      // A random identifier lets an admin recognise the current browser copy. Only
      // the manual replacement flow may change an existing password.
      const copy = Object.hasOwn(input, 'passwordCopyId');
      if (copy && (typeof input.passwordCopyId !== 'string' || !/^[a-f0-9]{32}$/.test(input.passwordCopyId))) {
        return refuse(400, 'invalid_group_password_copy');
      }
      const saved = await this.state.storage.transaction(async (transaction) => {
        const state = await transaction.get(groupKey);
        if (copy && state.signer) return false;
        await transaction.put(groupKey, {
          ...state, signer, signerSetAt: nowIso, passwordCopyId: copy ? input.passwordCopyId : '',
        });
        return true;
      });
      if (!saved) return refuse(409, 'worker_group_password_already_set');
      await bumpStorageBackupRevision(this.state.storage);
      return jsonResponse({ ok: true, status: 200, groupId, passwordSet: true, signerSetAt: nowIso }, 200);
    }

    const mismatch = needsMode('one_use');
    if (mismatch) return mismatch;
    if (operation === 'invites-add') {
      const hashes = normalizeWorkerGroupInviteHashes(input.hashes);
      if (!hashes) return refuse(400, 'invalid_group_invites');
      const expiresAtMs = input.expiresAt == null || input.expiresAt === '' ? null : Date.parse(input.expiresAt);
      if (expiresAtMs !== null && !(Number.isFinite(expiresAtMs) && expiresAtMs > Number(this.now()))) {
        return refuse(400, 'invalid_group_invite_expiry');
      }
      const result = await this.state.storage.transaction(async (transaction) => {
        for (const hash of hashes) {
          if (await transaction.get(workerGroupInviteKey(groupId, hash))) {
            return { ok: false, status: 409, reason: 'worker_group_invite_exists' };
          }
        }
        for (const hash of hashes) {
          await transaction.put(workerGroupInviteKey(groupId, hash), {
            state: 'unused',
            createdAt: nowIso,
            ...(expiresAtMs !== null ? { expiresAt: new Date(expiresAtMs).toISOString() } : {}),
          });
        }
        const state = await transaction.get(groupKey);
        const counts = workerGroupInviteCounts(state);
        counts.unused += hashes.length;
        await transaction.put(groupKey, { ...state, invites: counts });
        return { ok: true, status: 200, groupId, added: hashes.length, counts };
      });
      if (result.ok) await bumpStorageBackupRevision(this.state.storage);
      return jsonResponse(result, result.status);
    }
    if (operation === 'invites-list') {
      const limit = input.limit == null ? 100 : Number(input.limit);
      const cursor = input.cursor == null || input.cursor === '' ? '' : toTrimmedString(input.cursor).toLowerCase();
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > WORKER_GROUP_INVITE_LIST_MAX ||
        (cursor && !/^[0-9a-f]{64}$/.test(cursor))) {
        return refuse(400, 'worker_group_invite_page_invalid');
      }
      const prefix = workerGroupInvitePrefix(groupId);
      const page = await this.state.storage.list({
        prefix,
        ...(cursor ? { startAfter: `${prefix}${cursor}` } : {}),
        limit: limit + 1,
      });
      const entries = [...page].slice(0, limit);
      const invites = entries.map(([key, record]) => ({
        hash: key.slice(prefix.length),
        state: record?.state,
        createdAt: record?.createdAt,
        ...(record?.expiresAt ? { expiresAt: record.expiresAt } : {}),
        ...(record?.usedAt ? { usedAt: record.usedAt } : {}),
      }));
      return jsonResponse({
        ok: true,
        status: 200,
        groupId,
        invites,
        ...(page.size > limit ? { cursor: invites[invites.length - 1].hash } : {}),
        counts: workerGroupInviteCounts(active.state),
      }, 200);
    }
    if (operation === 'invites-revoke') {
      const all = input.allUnused === true;
      const hashes = all ? null : normalizeWorkerGroupInviteHashes(input.hashes, { max: WORKER_GROUP_REVOKE_BATCH });
      if (all === (input.hashes != null) || (!all && !hashes)) return refuse(400, 'invalid_group_invites');
      const { revoked, counts } = all
        ? await this.revokeAllUnusedWorkerGroupInvites(groupId, nowIso)
        : await this.revokeWorkerGroupInvites(groupId, hashes.map((hash) => workerGroupInviteKey(groupId, hash)), { nowIso });
      await bumpStorageBackupRevision(this.state.storage);
      return jsonResponse({ ok: true, status: 200, groupId, revoked, counts }, 200);
    }
    return refuse(400, 'worker_group_mutation_invalid');
  }

  async respondToWorkerGroupMutation(mutation, result) {
    if (mutation.operation === 'add-member' || mutation.operation === 'join' || mutation.operation === 'remove-member') {
      const postMutationGroup = await this.getActiveWorkerGroupCapacity(mutation.groupId);
      const memberCount = Number(postMutationGroup?.state?.memberCount);
      if (!postMutationGroup.ok || !Number.isSafeInteger(memberCount) || memberCount < 0) {
        return jsonResponse({ ok: false, status: 503, reason: 'worker_group_capacity_state_unavailable' }, 503);
      }
      result = {
        ...result,
        group: {
          ...(result.group || {}),
          groupId: mutation.groupId,
          joinMode: postMutationGroup.state.joinMode,
          memberVisibility: postMutationGroup.state.memberVisibility,
          listed: resolveWorkerGroupListed(postMutationGroup.state),
        },
        memberCount,
      };
    }
    return jsonResponse(result, 200);
  }

  async readSessionConfigAuthority(slug) {
    const existing = await this.state.storage.get(SESSION_CONFIG_AUTHORITY_KEY);
    if (existing != null) {
      if (existing.slug !== slug || !Number.isSafeInteger(existing.revision) || existing.revision < 1 ||
        !normalizePublicSessionConfig(existing.config, slug)) {
        throw Object.assign(new Error('Invalid authoritative session config.'), { status: 409 });
      }
      return existing;
    }
    // KV can initialize a legacy tenant once. After this durable record exists,
    // neither a stale replica nor a caller's baseConfig may replace its policy.
    const config = await getLegacySessionConfigForAuthority(this.env, normalizeWorkerSessionSlug(slug));
    if (!config) return null;
    const normalized = normalizePublicSessionConfig(config, slug);
    if (!normalized) throw legacySessionConfigMigrationError();
    const authority = { schemaVersion: 1, slug, revision: 1, config: normalized, projectionPending: false };
    return this.state.storage.transaction(async (transaction) => {
      const current = await transaction.get(SESSION_CONFIG_AUTHORITY_KEY);
      if (current != null) return current;
      await transaction.put(SESSION_CONFIG_AUTHORITY_KEY, authority);
      await transaction.put(SESSION_CONFIG_SEEDED_KEY, true);
      return authority;
    });
  }

  async assertSessionAuthority(payload, { allowRestore = false, requireRevision = true } = {}) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const authority = slug ? await this.readSessionConfigAuthority(slug) : null;
    assertExpectedSessionAuthority(authority, payload?.expectedAuthority, slug, { requireRevision });
    if (!allowRestore) await assertNoActiveBackupImport(this);
    return authority;
  }

  // The config HTTP routes enforce, also read in-process by work that already
  // runs here: refetching this Durable Object from itself would queue behind it.
  async readCurrentSessionConfig(slug) {
    // Reads may pass a long visibility scan, but never pending config/Lit
    // projection repair. The transaction observes both journals together.
    const current = await this.state.storage.transaction(async (transaction) => {
      const authority = await transaction.get(SESSION_CONFIG_AUTHORITY_KEY);
      if (!authority || authority.projectionPending === true || await hasPendingLitAuthorizationSetup(transaction)) return null;
      if (authority.slug !== slug || !Number.isSafeInteger(authority.revision) || authority.revision < 1 ||
        !normalizePublicSessionConfig(authority.config, slug)) throw new Error('Invalid authoritative session config.');
      return authority;
    });
    const read = current ? { config: current.config, revision: current.revision } : await this.serializeSessionConfigOperation(async () => {
      await this.repairPendingSessionConfigProjection();
      const authority = await this.readSessionConfigAuthority(slug);
      return { config: authority?.config ?? null, revision: authority?.revision ?? 0 };
    });
    this.routeAnswers(slug, read.config);
    return read;
  }

  // Work that runs here reads a coordinator-format session's answers from this
  // object's own storage (answerStore.js), never by calling itself.
  routeAnswers(slug, config) {
    this.keepsAnswers = usesCoordinatorAnswers(config);
    routeSessionAnswers(this.env, slug, config, (operation, payload) => callAnswerStore(this.state.storage, operation, payload), { local: true });
  }

  async executeSessionConfigCurrent(payload) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    if (!slug) return jsonResponse({ error: 'Invalid session slug.' }, 400);
    try {
      // Writes skip their backup marks only while no export holds its lease.
      const backupExport = await backupExportActive(this.state.storage);
      return jsonResponse({ ok: true, ...(await this.readCurrentSessionConfig(slug)), backupExportActive: backupExport });
    } catch (error) {
      if (error?.reason === SESSION_CONFIG_MIGRATION_REQUIRED_REASON) {
        const safeError = legacySessionConfigMigrationError();
        return jsonResponse({ error: safeError.message, reason: safeError.reason }, 503);
      }
      logCoordinatorFailure('coordinator/session-config/current', error);
      return jsonResponse({ error: SESSION_CONFIG_COORDINATION_ERROR }, 503);
    }
  }

  async executeSessionDiagnostics(payload) {
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    if (!slug) return jsonResponse({ error: 'Invalid session slug.' }, 400);
    // Diagnostics must inspect a failed projection without repairing it first.
    // The HTTP boundary still checks identity, auth epoch and the current admin
    // against this durable authority, never a potentially stale KV projection.
    const authority = await this.readSessionConfigAuthority(slug);
    const record = this.normalizeResultsAnalysisRecord(await this.state.storage.get(RESULTS_ANALYSIS_RECORD_KEY));
    const queued = await this.state.storage.get(RESULTS_ANALYSIS_AUTO_JOB_KEY);
    const failure = record.lastFailure?.trigger === 'automatic' ? record.lastFailure : null;
    return jsonResponse({
      ok: true, config: authority?.config ?? null, revision: authority?.revision ?? 0,
      analysis: {
        lastSuccessAtMs: record.lastAutomaticSuccessAtMs,
        retryAttempt: Number(queued?.retryAttempt ?? failure?.retryAttempt) || 0,
        nextAttemptAtMs: queued ? Number(failure?.nextAttemptAtMs) || null : null,
        retriesExhausted: failure?.retriesExhausted === true,
      },
      configProjection: {
        pending: authority?.projectionPending === true,
        sinceMs: authority?.projectionPending === true ? Number(authority.projectionPendingSinceMs) || null : null,
      },
    });
  }

  async executeStoragePublication(payload) {
    return this.serializeSessionConfigOperation(async () => {
      try {
        // A context row may follow a long PDF read; a content edit meanwhile
        // keeps the authorization epoch, and publishing rechecks the admin.
        const authority = await this.assertSessionAuthority(payload, { requireRevision: payload?.metadata?.contextSource !== true });
        await this.repairPendingSessionConfigProjection();
        await publishCloudflareOwnedStorageMetadata({ env: this.env, slug: normalizeWorkerSessionSlug(payload.slug),
          config: authority?.config, actor: payload.expectedAuthority.actor,
          metadata: payload.metadata, createOwner: payload.createOwner === true,
          questionContent: payload.questionContent, recentClaims: recentQuestionContentClaims(this.state.storage, this.now) });
        return jsonResponse({ ok: true });
      } catch (error) {
        return jsonResponse({
          error: error.message || 'Storage publication failed.',
          ...(error.reason === QUESTION_CONTENT_EXISTS ? { reason: error.reason, questionId: error.questionId, hidden: error.hidden === true } : {}),
          ...(error.reason === QUESTION_CONTENT_CHANGED ? { reason: error.reason } : {}),
        }, error.status || 503);
      }
    });
  }

  async executeStorageVisibilityMutation(payload) {
    // Keep hide/unhide operations ordered, while yielding the config queue
    // between bounded pages. A later authority change cancels remaining writes.
    const run = this.storageVisibilityTail.then(async () => {
      try {
        const runVisibilityMutation = (operation) => this.serializeSessionConfigOperation(async () => {
          const authority = await this.assertSessionAuthority(payload);
          await this.repairPendingSessionConfigProjection();
          await bumpStorageBackupRevision(this.state.storage);
          const result = await operation(authority);
          await bumpStorageBackupRevision(this.state.storage);
          return result;
        });
        const authority = await runVisibilityMutation((current) => current);
        const result = await setCloudflareStorageResourceHidden({
          env: this.env, slug: normalizeWorkerSessionSlug(payload.slug), config: authority?.config,
          body: payload.body, actor: payload.expectedAuthority.actor, deps: { now: this.now, runVisibilityMutation },
        });
        return jsonResponse(result.ok ? result.body : { error: result.error }, result.status || 500);
      } catch (error) {
        return jsonResponse({ error: error.message || 'Storage visibility update failed.' }, error.status || 503);
      }
    });
    this.storageVisibilityTail = run.catch(() => undefined);
    return run;
  }

  // Context changes to a PDF's readings run one at a time per session, so a
  // reading, a removal and the PDF's pointer to its reading never interleave.
  // A card is written to its source's row here too, and a refreshed link's old
  // record is removed here, so a card write never undoes one of them.
  async executeContextSourceOperation(operation, payload) {
    const run = this.contextSourceTail.then(async () => {
      try {
        const slug = normalizeWorkerSessionSlug(payload?.slug);
        const id = toTrimmedString(payload?.id);
        const leaseKey = `${CONTEXT_PDF_READING_PREFIX}${id}`;
        const readKey = `${CONTEXT_PDF_HAS_READING_PREFIX}${id}`;
        const markWrite = () => bumpStorageBackupRevision(this.state.storage);
        if (operation === 'begin-read') {
          const nowMs = Number(this.now()) || Date.now();
          if ((await this.state.storage.get(leaseKey))?.expiresAtMs > nowMs) {
            return jsonResponse({ error: 'This file is already being read.', reason: 'context_pdf_reading' }, 409);
          }
          // An adder's one reading (`once`) is refused once any reading of the file is stored.
          if (payload.once === true && await this.state.storage.get(readKey)) {
            return jsonResponse({
              error: 'The session’s AI has read this file. Only session admins can have it read again.', reason: 'context_admin_required',
            }, 403);
          }
          const token = createAttemptId(this.crypto);
          await this.state.storage.put(leaseKey, { token, expiresAtMs: nowMs + CONTEXT_PDF_READING_LEASE_MS });
          return jsonResponse({ ok: true, token });
        }
        if (operation === 'end-read') {
          if ((await this.state.storage.get(leaseKey))?.token === payload.token) await this.state.storage.delete(leaseKey);
          if (!payload.readingId) return jsonResponse({ ok: true });
          await assertNoActiveBackupImport(this);
          const result = await finishContextPdfReading({ env: this.env, slug, pdfId: id, readingId: toTrimmedString(payload.readingId),
            readAt: toTrimmedString(payload.readAt), markWrite });
          if (result.status === 200) await this.state.storage.put(readKey, true);
          return jsonResponse(result.body, result.status);
        }
        if (operation === 'remove') {
          await assertNoActiveBackupImport(this);
          const result = await removeContextSource({ env: this.env, slug, id, readingIds: payload.readingIds, markWrite });
          if (result.status === 200) await this.state.storage.delete(readKey);
          return jsonResponse(result.body, result.status);
        }
        // One claim at a time, so two questions at once never read the same link twice.
        if (operation === 'claim-links' || operation === 'settle-link') {
          const nowMs = Number(this.now()) || Date.now();
          const state = await this.state.storage.get(SESSION_LINK_READS_KEY);
          const sessionId = toTrimmedString(payload?.sessionId);
          if (operation === 'settle-link') {
            await this.state.storage.put(SESSION_LINK_READS_KEY, settleSessionLinkRead({
              state, sessionId, url: toTrimmedString(payload?.url), ok: payload?.ok === true, error: payload?.error, nowMs,
            }) || {});
            return jsonResponse({ ok: true });
          }
          const listOf = (value) => (Array.isArray(value) ? [...new Set(value.map(toTrimmedString).filter(Boolean))].slice(0, LINK_READING.links.max) : []);
          const urls = listOf(payload?.urls);
          const retryMs = Number.isSafeInteger(payload?.retryMs) && payload.retryMs > 0 ? payload.retryMs : LINK_READING.retryMinutes.default * 60_000;
          const claimed = claimSessionLinkReads({
            state, sessionId, urls, saved: payload?.saved === undefined ? urls : listOf(payload.saved), forget: payload?.forget === true, retryMs, nowMs,
          });
          // Most questions find nothing due, and write nothing.
          if (claimed.changed) await this.state.storage.put(SESSION_LINK_READS_KEY, claimed.state);
          return jsonResponse({ ok: true, due: claimed.due });
        }
        if (operation === 'set-card') {
          await assertNoActiveBackupImport(this);
          const result = await storeContextCard({ env: this.env, slug, id, card: payload.card, markWrite });
          return jsonResponse(result.body, result.status);
        }
        return jsonResponse({ error: 'Not found.' }, 404);
      } catch (error) {
        return jsonResponse({ error: error.message || 'Context update failed.' }, error.status || 503);
      }
    });
    this.contextSourceTail = run.catch(() => undefined);
    return run;
  }

  async finalizeSessionConfigProjection(revision) {
    await this.state.storage.transaction(async (transaction) => {
      const current = await transaction.get(SESSION_CONFIG_AUTHORITY_KEY);
      if (current?.revision !== revision || current?.projectionPending !== true) return;
      const completed = { ...current, projectionPending: false };
      delete completed.projectionPendingSinceMs;
      await transaction.put(SESSION_CONFIG_AUTHORITY_KEY, completed);
    });
  }

  async projectSessionConfigAuthority(authority) {
    // The coordinator names the reserved tenant "general", while production
    // readers address its KV projection with the canonical empty slug.
    await this.putSessionConfig(
      this.env,
      normalizeWorkerSessionSlug(authority.slug),
      authority.config,
    );
    await this.finalizeSessionConfigProjection(authority.revision);
  }

  async repairPendingSessionConfigProjection() {
    await repairPendingLitAuthorizationSetup(this);
    await repairPendingSessionSecretsProjection(this);
    const authority = await this.state.storage.get(SESSION_CONFIG_AUTHORITY_KEY);
    if (authority?.projectionPending !== true) return;
    await this.projectSessionConfigAuthority(authority);
  }

  async executeStorageEnvelopeKeyGetOrCreate(payload) {
    return this.serializeSessionConfigOperation(async () => {
      try { await assertNoActiveBackupImport(this); }
      catch (error) { return jsonResponse({ error: error.message, reason: error.reason }, error.status || 503); }
      const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
      const baseConfig = slug ? normalizePublicSessionConfig(payload?.baseConfig, slug) : null;
      const candidate = normalizeWrappedSessionKeyRecord(payload?.candidateRecord, slug);
      if (!slug || !baseConfig || !candidate) {
        return jsonResponse({ error: 'Invalid wrapped session-key candidate.' }, 400);
      }

      try {
        await this.repairPendingSessionConfigProjection();
      } catch {
        return jsonResponse({ error: 'Session config projection is pending; retry.' }, 503);
      }

      const reserved = await this.state.storage.transaction(async (transaction) => {
        const existing = await transaction.get(SESSION_CONFIG_AUTHORITY_KEY);
        if (existing && resolveCoordinatorSessionSlugStorageKey(existing.slug) !== slug) {
          return { error: 'Session config authority identity conflict.', status: 409 };
        }
        const authorityConfig = existing?.config
          ? normalizePublicSessionConfig(existing.config, slug)
          : baseConfig;
        if (!authorityConfig) {
          return { error: 'Invalid authoritative session config.', status: 409 };
        }
        const configuredKey = normalizeWrappedSessionKeyRecord(
          authorityConfig?.storageEnvelope?.sessionKey,
          slug,
        );
        const activeKey = normalizeWrappedSessionKeyRecord(existing?.activeSessionKey, slug) || configuredKey;
        const chosen = activeKey || candidate;
        const nextConfig = withAuthoritativeSessionKey(authorityConfig, chosen);
        if (existing && activeKey) {
          return {
            authority: existing,
            config: nextConfig,
            created: false,
            sessionKey: chosen,
            project: false,
          };
        }
        const authority = {
          schemaVersion: 1,
          slug,
          // Installing the first wrapped key does not change authorization.
          // Advancing this revision would invalidate the upload that requested
          // the key; admin policy mutations still advance it independently.
          revision: existing?.revision ?? 1,
          config: nextConfig,
          activeSessionKey: chosen,
          projectionPending: true,
          projectionPendingSinceMs: Number(this.now()) || Date.now(),
        };
        await transaction.put(SESSION_CONFIG_AUTHORITY_KEY, authority);
        await transaction.delete(SESSION_CONFIG_SEEDED_KEY);
        return {
          authority,
          config: nextConfig,
          created: !configuredKey,
          sessionKey: chosen,
          project: true,
        };
      });
      if (reserved?.error) return jsonResponse({ error: reserved.error }, reserved.status || 409);
      if (reserved.project) {
        try {
          await this.projectSessionConfigAuthority(reserved.authority);
        } catch {
          return jsonResponse({ error: 'Session config projection is pending; retry.' }, 503);
        }
      }
      return jsonResponse({
        ok: true,
        config: reserved.config,
        created: reserved.created,
        sessionKey: reserved.sessionKey,
      });
    });
  }

  async executeSessionConfigMutation(payload) {
    return this.serializeSessionConfigOperation(async () => {
      const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
      if (!slug || !isObjectRecord(payload?.mutation)) {
        return jsonResponse({ error: 'Invalid session config mutation.' }, 400);
      }

      try {
        await this.assertSessionAuthority(payload);
        await this.repairPendingSessionConfigProjection();
      } catch (error) {
        return jsonResponse({ error: error.message || 'Session config projection is pending; retry.' }, error.status || 503);
      }

      // Where answers are kept is chosen by the save that creates the session:
      // the first one, over nothing or over the config its deployment seeded.
      // Later, uploads already under way and other isolates' cached config
      // would still write to KV, where a session that keeps its answers here
      // never reads.
      if (payload.mutation.incomingConfig?.answerStore !== undefined) {
        const held = await this.state.storage.get(SESSION_CONFIG_AUTHORITY_KEY);
        const refused = () => jsonResponse({ error: 'answerStore can only be set when the session is created.', reason: 'answer_store_fixed' }, 409);
        if (held?.config && held.config.answerStore === undefined) {
          if (await this.state.storage.get(SESSION_CONFIG_SEEDED_KEY) !== true) return refused();
          let stored = null;
          try {
            stored = await getStorageIndexBinding(this.env)?.list({ prefix: buildIndexPrefix({ slug, resource: 'responses' }), limit: 1 });
          } catch { /* refused below */ }
          if (!stored) return jsonResponse({ error: 'Stored answers could not be checked; retry.' }, 503);
          if (stored.keys?.length || stored.list_complete === false) return refused();
        }
      }

      // The kind of ID a session's questions have is chosen by that same save,
      // and only while the session has no question: one session never holds
      // both kinds. A settings page asks on every save, so a request that comes
      // too late is left out, never refused.
      if (payload.mutation.incomingConfig?.[QUESTION_IDS_FIELD] !== undefined) {
        const held = await this.state.storage.get(SESSION_CONFIG_AUTHORITY_KEY);
        if (held?.config && held.config[QUESTION_IDS_FIELD] === undefined) {
          let stored = null;
          if (await this.state.storage.get(SESSION_CONFIG_SEEDED_KEY) === true) {
            try {
              stored = await getStorageIndexBinding(this.env)?.list({ prefix: buildIndexPrefix({ slug, resource: 'questions' }), limit: 1 });
            } catch { /* refused below */ }
            if (!stored) return jsonResponse({ error: 'Stored questions could not be checked; retry.' }, 503);
          }
          if (!stored || stored.keys?.length || stored.list_complete === false) {
            const { [QUESTION_IDS_FIELD]: _late, ...incomingConfig } = payload.mutation.incomingConfig;
            payload = { ...payload, mutation: { ...payload.mutation, incomingConfig } };
          }
        }
      }

      const reserved = await this.state.storage.transaction(async (transaction) => {
        const existing = await transaction.get(SESSION_CONFIG_AUTHORITY_KEY);
        if (existing && resolveCoordinatorSessionSlugStorageKey(existing.slug) !== slug) {
          return { error: 'Session config authority identity conflict.', status: 409 };
        }
        const authorityConfig = existing?.config
          ? normalizePublicSessionConfig(existing.config, slug)
          : {};
        if (!authorityConfig) {
          return { error: 'Invalid authoritative session config.', status: 409 };
        }
        const activeSessionKey = normalizeWrappedSessionKeyRecord(existing?.activeSessionKey, slug) ||
          normalizeWrappedSessionKeyRecord(authorityConfig?.storageEnvelope?.sessionKey, slug);
        const result = this.applySessionConfigMutation({
          existingConfig: authorityConfig,
          mutation: payload.mutation,
          slug,
        });
        if (!result?.ok) {
          return {
            error: result?.error || 'Session config mutation failed.',
            status: result?.status || 400,
          };
        }
        const priorSessionKey = authorityConfig?.storageEnvelope?.sessionKey ?? null;
        const mutatedSessionKey = result.config?.storageEnvelope?.sessionKey ?? null;
        if (
          !activeSessionKey &&
          stableCanonicalSerialize(mutatedSessionKey) !==
            stableCanonicalSerialize(priorSessionKey)
        ) {
          return {
            error: 'Storage envelope session keys must be created through the key coordinator.',
            status: 409,
          };
        }
        const nextConfig = withAuthoritativeSessionKey(result.config, activeSessionKey);
        if (
          result.skipPersistence ||
          stableCanonicalSerialize(nextConfig) === stableCanonicalSerialize(authorityConfig)
        ) {
          return { config: authorityConfig, project: false, skipPersistence: true };
        }
        const authority = {
          schemaVersion: 1,
          slug,
          revision: Number(existing?.revision || 0) + 1,
          config: nextConfig,
          activeSessionKey,
          projectionPending: true,
          projectionPendingSinceMs: Number(this.now()) || Date.now(),
        };
        await transaction.put(SESSION_CONFIG_AUTHORITY_KEY, authority);
        await transaction.delete(SESSION_CONFIG_SEEDED_KEY);
        return { authority, config: nextConfig, project: true, skipPersistence: false };
      });
      if (reserved?.error) return jsonResponse({ error: reserved.error }, reserved.status || 400);
      if (reserved.project) {
        try {
          await this.projectSessionConfigAuthority(reserved.authority);
        } catch {
          return jsonResponse({ error: 'Session config projection is pending; retry.' }, 503);
        }
      }
      return jsonResponse({ ok: true, skipPersistence: reserved.skipPersistence === true });
    });
  }

  async readAuthNonceKey({ create = false } = {}) {
    const existing = await this.state.storage.get(AUTH_NONCE_MAC_KEY);
    if (/^[0-9a-f]{64}$/.test(toTrimmedString(existing?.key)) || !create) return toTrimmedString(existing?.key);
    const candidate = { version: 1, key: bytesToHex(this.crypto.getRandomValues(new Uint8Array(32))) };
    const record = await this.state.storage.transaction(async (transaction) => {
      const current = await transaction.get(AUTH_NONCE_MAC_KEY);
      if (/^[0-9a-f]{64}$/.test(toTrimmedString(current?.key))) return current;
      await transaction.put(AUTH_NONCE_MAC_KEY, candidate);
      return candidate;
    });
    return record.key;
  }

  async executeAuthNonceIssue(payload) {
    const nowMs = Number(this.now()) || Date.now();
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const address = toTrimmedString(payload?.address).toLowerCase();
    const random = toTrimmedString(payload?.nonce);
    const expiresAtMs = normalizeBoundedFutureTimestamp(
      payload?.expiresAtMs,
      nowMs,
      MAX_AUTH_NONCE_LIFETIME_MS,
    );
    if (!slug || !address || !/^[0-9a-f]{32}$/.test(random) || !expiresAtMs) {
      return jsonResponse({ error: 'Invalid auth nonce issuance request.' }, 400);
    }
    const keyHex = await this.readAuthNonceKey({ create: true });
    const expiry = String(expiresAtMs).padStart(13, '0');
    const mac = await signAuthNonce({ cryptoImpl: this.crypto, keyHex, slug, address, random, expiry });
    return jsonResponse({ ok: true, nonce: `n1${random}${expiry}${mac}` });
  }

  async executeAuthNonceConsume(payload) {
    const nowMs = Number(this.now()) || Date.now();
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const address = toTrimmedString(payload?.address).toLowerCase();
    const nonce = toTrimmedString(payload?.nonce);
    const usedExpiresAtMs = normalizeBoundedFutureTimestamp(
      payload?.usedExpiresAtMs,
      nowMs,
      MAX_AUTH_NONCE_LIFETIME_MS,
    );
    if (!slug || !address || !nonce || nonce.length > 256 || !usedExpiresAtMs) {
      return jsonResponse({ error: 'Invalid auth nonce consumption request.' }, 400);
    }
    // Check a signed nonce before the transaction; its key never changes.
    const signed = nonce.match(SIGNED_AUTH_NONCE_RE);
    let signedExpiresAtMs = 0;
    if (signed) {
      const keyHex = await this.readAuthNonceKey();
      const expiresAtMs = Number(signed[2]);
      const mac = keyHex
        ? await signAuthNonce({ cryptoImpl: this.crypto, keyHex, slug, address, random: signed[1], expiry: signed[2] })
        : '';
      if (mac && equalText(mac, signed[3]) && expiresAtMs > nowMs && expiresAtMs <= nowMs + MAX_AUTH_NONCE_LIFETIME_MS) {
        signedExpiresAtMs = expiresAtMs;
      }
    }

    const result = await this.state.storage.transaction(async (transaction) => {
      const used = await transaction.get(AUTH_NONCE_USED_KEY);
      const entries = Array.isArray(used?.entries)
        ? used.entries.filter((entry) => Number(entry?.expiresAtMs || 0) > nowMs)
        : [];
      if (entries.some((entry) => toTrimmedString(entry?.nonce) === nonce)) {
        await transaction.put(AUTH_NONCE_USED_KEY, { version: 1, entries });
        return { ok: false, error: 'Nonce already used.' };
      }
      if (signed) {
        // Kept past the nonce's own expiry too, for margin, as before.
        if (signedExpiresAtMs) entries.push({ nonce, expiresAtMs: Math.max(signedExpiresAtMs, usedExpiresAtMs) });
        await transaction.put(AUTH_NONCE_USED_KEY, { version: 1, entries });
        return signedExpiresAtMs ? { ok: true } : { ok: false, error: 'Nonce mismatch or expired.' };
      }

      // A nonce the previous release issued is consumed from its stored list.
      const active = readActiveAuthNonces(await transaction.get(AUTH_NONCE_ACTIVE_KEY), nowMs);
      const remaining = active.filter((entry) => entry.nonce !== nonce);
      await putActiveAuthNonces(transaction, remaining);
      if (remaining.length === active.length) {
        await transaction.put(AUTH_NONCE_USED_KEY, { version: 1, entries });
        return { ok: false, error: 'Nonce mismatch or expired.' };
      }

      entries.push({ nonce, expiresAtMs: usedExpiresAtMs });
      await transaction.put(AUTH_NONCE_USED_KEY, { version: 1, entries });
      return { ok: true };
    });
    return jsonResponse(result, result.ok ? 200 : 409);
  }

  async executeAuthRateCheck(payload) {
    const nowMs = Number(this.now()) || Date.now();
    const slug = resolveCoordinatorSessionSlugStorageKey(payload?.slug);
    const route = toTrimmedString(payload?.route).toLowerCase();
    const identity = toTrimmedString(payload?.identity).toLowerCase();
    const limit = normalizePositiveSafeInteger(payload?.limit);
    const resetAtMs = normalizeBoundedFutureTimestamp(
      payload?.resetAtMs,
      nowMs,
      MAX_AUTH_RATE_WINDOW_MS,
    );
    const key = payload?.key === undefined ? '' : toTrimmedString(payload.key);
    if (!slug || !route || !identity || !limit || !resetAtMs || (payload?.key !== undefined && !AUTH_RATE_KEY_RE.test(key))) {
      return jsonResponse({ error: 'Invalid auth rate-limit request.' }, 400);
    }
    const result = await this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(AUTH_RATE_RECORD_KEY);
      const active = Number(existing?.resetAtMs || 0) > nowMs;
      const current = active ? normalizePositiveSafeInteger(existing?.count) : 0;
      const effectiveResetAtMs = active ? existing.resetAtMs : resetAtMs;
      const open = (active && Array.isArray(existing?.open) ? existing.open : [])
        .filter((entry) => Number(entry?.atMs) > nowMs - AUTH_RATE_KEY_HOLD_MS);
      // A retry of a counted request that never said it finished (a lost
      // reply, or a failure after counting) is not counted again; a copy sent
      // while the first still runs is told to wait.
      const held = key ? open.find((entry) => entry.key === key) : null;
      if (held && Number(held.untilMs) > nowMs) {
        return { ok: true, allowed: false, busy: true, count: current, resetAtMs: effectiveResetAtMs };
      }
      if (held) {
        held.untilMs = nowMs + AUTH_RATE_KEY_LEASE_MS;
        await transaction.put(AUTH_RATE_RECORD_KEY, { ...existing, open });
        return { ok: true, allowed: true, count: current, resetAtMs: effectiveResetAtMs, repeated: true };
      }
      // Optional AI work cannot spend the last call, even when two starts race.
      if (route === 'ai' && payload.reserveLast === true && current + 1 >= limit) {
        return { ok: true, allowed: false, reserved: true, count: current, resetAtMs: effectiveResetAtMs };
      }
      const count = current + 1;
      const allowed = count <= limit;
      if (key && allowed) open.push({ key, atMs: nowMs, untilMs: nowMs + AUTH_RATE_KEY_LEASE_MS });
      await transaction.put(AUTH_RATE_RECORD_KEY, {
        version: 1,
        count,
        resetAtMs: effectiveResetAtMs,
        ...(open.length ? { open } : {}),
      });
      return { ok: true, allowed, count, resetAtMs: effectiveResetAtMs };
    });
    return jsonResponse(result);
  }

  // The keyed request finished: stored, so the same key counts anew next
  // time, or (`release`) failed, so a retry may go ahead at once.
  async executeAuthRateSettle(payload) {
    const key = toTrimmedString(payload?.key);
    if (!AUTH_RATE_KEY_RE.test(key)) return jsonResponse({ error: 'Invalid auth rate-limit request.' }, 400);
    await this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(AUTH_RATE_RECORD_KEY);
      if (!existing?.open?.some((entry) => entry?.key === key)) return;
      const { open, ...rest } = existing;
      const kept = payload?.release === true
        ? open.map((entry) => (entry?.key === key ? { ...entry, untilMs: 0 } : entry))
        : open.filter((entry) => entry?.key !== key);
      await transaction.put(AUTH_RATE_RECORD_KEY, kept.length ? { ...rest, open: kept } : rest);
    });
    return jsonResponse({ ok: true });
  }

  async executeHostedFaucetQuota(payload, finalize = false) {
    const requestId = toTrimmedString(payload?.requestId);
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(requestId) || (finalize && typeof payload?.sent !== 'boolean')) {
      return jsonResponse({ error: 'Invalid hosted faucet quota request.' }, 400);
    }
    const nowMs = Number(this.now()) || Date.now();
    const cutoff = nowMs - 24 * 60 * 60 * 1000;
    const result = await this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(HOSTED_FAUCET_QUOTA_KEY);
      const sent = (Array.isArray(existing?.sent) ? existing.sent : []).filter((at) => at > cutoff);
      const pending = Object.fromEntries(Object.entries(existing?.pending || {}).filter(([, at]) => at > cutoff));
      if (finalize) {
        if (!Object.hasOwn(pending, requestId)) return { ok: true, alreadyFinalized: true };
        delete pending[requestId];
        if (payload.sent) sent.push(nowMs);
      } else {
        if (Object.hasOwn(pending, requestId) || sent.length + Object.keys(pending).length >= 3) {
          return { ok: true, allowed: false };
        }
        pending[requestId] = nowMs;
      }
      await transaction.put(HOSTED_FAUCET_QUOTA_KEY, { version: 1, sent, pending });
      return { ok: true, ...(finalize ? {} : { allowed: true, requestId }) };
    });
    return jsonResponse(result);
  }

  async executeFaucetWalletTurn(payload, action) {
    const nowMs = Number(this.now()) || Date.now();
    const result = await this.state.storage.transaction(async (transaction) => {
      const turn = await transaction.get(FAUCET_WALLET_TURN_KEY);
      const held = Boolean(turn) && turn.token === toTrimmedString(payload?.token);
      if (action === 'release') {
        if (held) await transaction.delete(FAUCET_WALLET_TURN_KEY);
        return { ok: true };
      }
      if (action === 'renew') {
        if (held) await transaction.put(FAUCET_WALLET_TURN_KEY, { token: turn.token, expiresAtMs: nowMs + FAUCET_WALLET_TURN_MS });
        return { ok: true, held };
      }
      if (turn?.expiresAtMs > nowMs) return { ok: true, acquired: false };
      const token = createAttemptId(this.crypto);
      await transaction.put(FAUCET_WALLET_TURN_KEY, { token, expiresAtMs: nowMs + FAUCET_WALLET_TURN_MS });
      return { ok: true, acquired: true, token };
    });
    return jsonResponse(result);
  }

  async reserveSponsoredDeploy(requestDigest) {
    const nowMs = Number(this.now()) || Date.now();
    return this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(SPONSORED_DEPLOY_RECORD_KEY);
      if (existing && toTrimmedString(existing.requestDigest) !== requestDigest) {
        return { kind: 'conflict' };
      }
      if (existing?.state === 'terminal' && existing.result) {
        return { kind: 'terminal', result: existing.result };
      }
      if (
        existing?.state === 'running' &&
        (
          this.activeAttemptId === toTrimmedString(existing.attemptId) ||
          nowMs - Number(existing.startedAtMs || 0) < RUNNING_LEASE_MS
        )
      ) {
        return { kind: 'pending' };
      }

      const attemptId = createAttemptId(this.crypto);
      await transaction.put(SPONSORED_DEPLOY_RECORD_KEY, {
        version: 1,
        state: 'running',
        requestDigest,
        attemptId,
        startedAtMs: nowMs,
      });
      return { kind: 'execute', attemptId };
    });
  }

  async finalizeSponsoredDeploy({ requestDigest, attemptId, result, terminal }) {
    await this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(SPONSORED_DEPLOY_RECORD_KEY);
      if (
        toTrimmedString(existing?.requestDigest) !== requestDigest ||
        toTrimmedString(existing?.attemptId) !== attemptId ||
        existing?.state !== 'running'
      ) {
        return;
      }
      await transaction.put(SPONSORED_DEPLOY_RECORD_KEY, terminal
        ? {
            version: 1,
            state: 'terminal',
            requestDigest,
            result,
            completedAtMs: Number(this.now()) || Date.now(),
          }
        : {
            version: 1,
            state: 'retryable',
            requestDigest,
            updatedAtMs: Number(this.now()) || Date.now(),
          });
    });
  }

  async reserveDirectDeploy({ requestDigest, immutableIdentityDigest, accountId }) {
    const nowMs = Number(this.now()) || Date.now();
    return this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(DIRECT_DEPLOY_RECORD_KEY);
      if (
        existing &&
        toTrimmedString(existing.immutableIdentityDigest) !== immutableIdentityDigest
      ) {
        return { kind: 'identity-conflict' };
      }
      if (existing && toTrimmedString(existing.accountId) !== accountId) {
        return { kind: 'account-conflict' };
      }
      if (existing?.state === 'terminal' && existing.result) {
        // A stable deployment identity is consumed after terminal success. A
        // later token or mutable-config edit replays that deployment instead
        // of silently creating or overwriting infrastructure.
        return {
          kind: 'terminal',
          result: existing.result,
          requestDigestMatches: toTrimmedString(existing.requestDigest) === requestDigest,
        };
      }
      if (
        existing?.state === 'running' &&
        (
          this.activeDirectAttemptId === toTrimmedString(existing.attemptId) ||
          nowMs - Number(existing.startedAtMs || 0) < RUNNING_LEASE_MS
        )
      ) {
        return { kind: 'pending' };
      }

      const attemptId = createAttemptId(this.crypto);
      await transaction.put(DIRECT_DEPLOY_RECORD_KEY, {
        version: 1,
        state: 'running',
        requestDigest,
        immutableIdentityDigest,
        accountId,
        attemptId,
        startedAtMs: nowMs,
      });
      return { kind: 'execute', attemptId };
    });
  }

  async finalizeDirectDeploy({
    requestDigest,
    immutableIdentityDigest,
    accountId,
    attemptId,
    result,
    terminal,
  }) {
    await this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(DIRECT_DEPLOY_RECORD_KEY);
      if (
        existing?.state !== 'running' ||
        toTrimmedString(existing.requestDigest) !== requestDigest ||
        toTrimmedString(existing.immutableIdentityDigest) !== immutableIdentityDigest ||
        toTrimmedString(existing.accountId) !== accountId ||
        toTrimmedString(existing.attemptId) !== attemptId
      ) return;
      await transaction.put(DIRECT_DEPLOY_RECORD_KEY, terminal
        ? {
            version: 1,
            state: 'terminal',
            requestDigest,
            immutableIdentityDigest,
            accountId,
            result,
            completedAtMs: Number(this.now()) || Date.now(),
          }
        : {
            version: 1,
            state: 'retryable',
            requestDigest,
            immutableIdentityDigest,
            accountId,
            updatedAtMs: Number(this.now()) || Date.now(),
          });
    });
  }

  async executeDirectDeploy(payload) {
    const requestDigest = toTrimmedString(payload?.requestDigest);
    const immutableIdentityDigest = toTrimmedString(payload?.immutableIdentityDigest);
    const deployBody = payload?.deployBody && typeof payload.deployBody === 'object'
      ? payload.deployBody
      : null;
    if (!requestDigest || !immutableIdentityDigest || !deployBody) {
      return jsonResponse({ error: 'Invalid direct deploy coordination request.' }, 400);
    }
    const account = await this.lookupCloudflareAccount({
      apiToken: toTrimmedString(deployBody.apiToken || deployBody.token),
      env: this.env,
    });
    if (!account?.ok || !toTrimmedString(account.accountId)) {
      const lookupStatus = Number(account?.status || 0);
      const responseStatus = lookupStatus === 404 || lookupStatus === 409 ? lookupStatus : 502;
      const safeError = buildSafeSponsoredReceiptBody({
        error: account?.error || 'Failed to derive the Cloudflare account for deployment.',
        deploymentRequestPending: account?.status >= 500 || account?.status === 429,
      }, Array.isArray(payload?.sensitiveValues) ? payload.sensitiveValues : []);
      return jsonResponse({
        ok: false,
        status: responseStatus,
        body: safeError,
      }, responseStatus);
    }
    const accountId = toTrimmedString(account.accountId);
    const reservation = await this.reserveDirectDeploy({ requestDigest, immutableIdentityDigest, accountId });
    if (reservation.kind === 'terminal') {
      const replayResult = buildDirectDeployTerminalReplay(reservation);
      return jsonResponse(replayResult, Number(replayResult?.status || 0) || 200);
    }
    if (reservation.kind === 'account-conflict') {
      return jsonResponse({
        ok: false,
        status: 409,
        body: {
          error: 'This deployment request is already bound to a different Cloudflare account.',
          deploymentRequestConflict: true,
          deploymentRequestTerminal: true,
        },
      }, 409);
    }
    if (reservation.kind === 'identity-conflict') {
      return jsonResponse({
        ok: false,
        status: 409,
        body: {
          error: 'deploymentRequestId was already used for a different immutable deployment identity.',
          deploymentRequestConflict: true,
          deploymentRequestTerminal: true,
        },
      }, 409);
    }
    if (reservation.kind === 'pending') {
      return jsonResponse({
        ok: false,
        status: 503,
        body: {
          error: 'Deployment request is already running; retry the same request later.',
          deploymentRequestPending: true,
        },
      }, 503);
    }

    let rawResult;
    this.activeDirectAttemptId = reservation.attemptId;
    try {
      const coordinatedRequestDigest = await sha256Hex(stableCanonicalSerialize({
        version: 1,
        immutableIdentityDigest,
        accountId,
      }));
      rawResult = await this.executeDeployHelperRequest({
        body: deployBody,
        env: this.env,
        requestOrigin: toTrimmedString(payload?.requestOrigin),
        consoleImpl: console,
        coordinationBypass: true,
        coordinatedRequestDigest,
        resolvedAccountId: accountId,
      });
    } catch {
      rawResult = {
        ok: false,
        status: 503,
        body: {
          error: 'Deployment execution was interrupted; retry the same request.',
          deploymentRequestPending: true,
        },
      };
    }
    try {
      const result = normalizeDeployResult(
        rawResult,
        Array.isArray(payload?.sensitiveValues) ? payload.sensitiveValues : [],
      );
      const terminal = isTerminalDeployResult(result);
      await this.finalizeDirectDeploy({
        requestDigest,
        immutableIdentityDigest,
        accountId,
        attemptId: reservation.attemptId,
        result,
        terminal,
      });
      return jsonResponse(withFreshRecoveryKey(result, rawResult), result.status);
    } finally {
      if (this.activeDirectAttemptId === reservation.attemptId) this.activeDirectAttemptId = '';
    }
  }

  async reserveSponsoredFaucet(requestDigest) {
    return this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(SPONSORED_FAUCET_RECORD_KEY);
      if (existing && toTrimmedString(existing.requestDigest) !== requestDigest) {
        return { kind: 'conflict' };
      }
      if (existing?.state === 'terminal' && existing.receipt) {
        return { kind: 'terminal', receipt: existing.receipt };
      }
      if (existing?.state === 'running') return { kind: 'pending' };
      await transaction.put(SPONSORED_FAUCET_RECORD_KEY, {
        version: 1,
        state: 'running',
        requestDigest,
        startedAtMs: Number(this.now()) || Date.now(),
      });
      return { kind: 'execute' };
    });
  }

  async finalizeSponsoredFaucet({ requestDigest, receipt }) {
    const safeReceipt = {
      status: Number(receipt?.status || 0) || 502,
      body: buildSafeSponsoredReceiptBody(
        receipt?.body && typeof receipt.body === 'object' ? receipt.body : {},
      ),
    };
    return this.state.storage.transaction(async (transaction) => {
      const existing = await transaction.get(SPONSORED_FAUCET_RECORD_KEY);
      if (toTrimmedString(existing?.requestDigest) !== requestDigest) return null;
      if (existing?.state === 'terminal' && existing.receipt) return existing.receipt;
      if (existing?.state !== 'running') return null;
      await transaction.put(SPONSORED_FAUCET_RECORD_KEY, {
        version: 1,
        state: 'terminal',
        requestDigest,
        receipt: safeReceipt,
        completedAtMs: Number(this.now()) || Date.now(),
      });
      return safeReceipt;
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Not found.' }, 404);
    }

    const payload = await request.json().catch(() => null);
    if (url.pathname.startsWith('/upload-receipts/')) {
      if (url.hostname !== 'session-coordinator.internal') return jsonResponse({ error: 'Not found.' }, 404);
      if (url.pathname.startsWith('/upload-receipts/index/')) return dispatchUploadReceiptIndex(this, url.pathname, payload);
      if (url.pathname === '/upload-receipts/diagnostics') return this.readUploadReceiptDiagnostics();
      if (url.pathname === '/upload-receipts/answered') return this.readUploadAnswered(payload);
      if (url.pathname === '/upload-receipts/reserve') return this.executeUploadReceipt(payload);
      if (url.pathname === '/upload-receipts/settle') return this.executeUploadReceipt(payload, 'settle');
      if (url.pathname === '/upload-receipts/withdraw') return this.executeUploadReceipt(payload, 'withdraw');
      if (url.pathname === '/upload-receipts/release') return this.executeUploadReceipt(payload, 'release');
      if (url.pathname === '/upload-receipts/withdrawn') return this.executeUploadReceipt(payload, 'withdrawn');
    }
    if (url.pathname.startsWith('/session-config/') && url.hostname !== 'session-coordinator.internal') {
      return jsonResponse({ error: 'Not found.' }, 404);
    }
    if (url.pathname.startsWith('/session-config/agent-submit/')) {
      try { return await dispatchAgentSubmissionJournal(this, url.pathname.split('/').pop(), payload); }
      catch (error) { return jsonResponse({ ok: false, reason: 'submit_coordinator_unavailable' }, error.status || 503); }
    }
    if (url.pathname.startsWith('/session-config/agent-invite/')) {
      try { return await dispatchAgentInviteJournal(this, url.pathname.split('/').pop(), payload); }
      catch { return jsonResponse({ ok: false, reason: 'invite_coordinator_unavailable' }, 503); }
    }
    if (url.pathname === '/session-config/agent-question-queue/advance') {
      try { return await executeAgentQuestionQueueAdvance(this, payload); }
      catch { return jsonResponse({ ok: false, reason: 'question_queue_unavailable' }, 503); }
    }
    if (url.pathname === '/session-config/agent-wrapped/commit') {
      try { return await dispatchWrappedResearch(this, payload); }
      catch (error) { return jsonResponse({ ok: false, reason: 'wrapped_coordinator_unavailable', retryable: true }, error.status || 503); }
    }
    if (url.pathname === '/session-config/worker-groups/mutate') return this.executeAuthorizedWorkerGroupMutation(payload);
    // A group admin's change, on a path only code that checks group admins knows.
    if (url.pathname === '/session-config/worker-groups/mutate-as-group-admin') {
      return payload?.groupAdmin ? this.executeAuthorizedWorkerGroupMutation(payload) : workerGroupAdminRequired();
    }
    if (url.pathname === '/session-config/current') return this.executeSessionConfigCurrent(payload);
    if (url.pathname.startsWith('/session-config/answers/')) {
      try { return await dispatchAnswerStore(this, url.pathname.split('/').pop(), payload); }
      catch (error) {
        logCoordinatorFailure('coordinator/session-config/answers', error);
        return jsonResponse({ error: SESSION_CONFIG_COORDINATION_ERROR }, 503);
      }
    }
    if (url.pathname === '/session-config/diagnostics') return this.executeSessionDiagnostics(payload);
    if (url.pathname === '/session-config/recovery-key/export') {
      return this.serializeSessionConfigOperation(() => exportCoordinatorRecoveryKey(this, payload));
    }
    if (url.pathname === '/session-config/backup/write-revision') {
      await bumpStorageBackupRevision(this.state.storage);
      return jsonResponse({ ok: true });
    }
    if (url.pathname === '/session-config/backup/status' || url.pathname === '/session-config/backup/abandon') {
      return this.serializeSessionConfigOperation(async () => {
        try { return await controlCoordinatorBackupImport(this, payload, url.pathname.endsWith('/abandon')); }
        catch (error) { return jsonResponse({ error: error.message }, error.status || 503); }
      });
    }
    if (url.pathname === '/session-config/backup/export') {
      return this.serializeSessionConfigOperation(async () => {
        try { return await exportCoordinatorBackup(this, payload); }
        catch (error) { return jsonResponse({ error: error.message }, error.status || 503); }
      });
    }
    if (url.pathname === '/session-config/backup/import') {
      return this.serializeSessionConfigOperation(async () => {
        try { return await importCoordinatorBackupPage(this, payload, { normalizeConfig: normalizePublicSessionConfig, normalizeSessionKey: normalizeWrappedSessionKeyRecord }); }
        catch (error) { return jsonResponse({ error: error.message, ...(error.reason ? { reason: error.reason } : {}) }, error.status || 503); }
      });
    }
    if (['export', 'import', 'begin', 'abandon', 'finish'].some((operation) => url.pathname === `/worker-groups/backup/${operation}`)) {
      if (url.hostname !== 'session-coordinator.internal') return jsonResponse({ error: 'Not found.' }, 404);
      return this.serializeWorkerGroupOperation(async () => {
        try {
          const operation = url.pathname.split('/').at(-1);
          if (operation === 'export') return await exportWorkerGroupBackup(this, payload);
          if (operation === 'import') return await importWorkerGroupBackup(this, payload);
          return await controlWorkerGroupBackupImport(this, payload, operation);
        } catch (error) { return jsonResponse({ error: error.message, ...(error.reason ? { reason: error.reason } : {}) }, error.status || 503); }
      });
    }
    if (url.pathname === '/session-config/storage/set-hidden') return this.executeStorageVisibilityMutation(payload);
    if (url.pathname === '/session-config/storage/publish') return this.executeStoragePublication(payload);
    if (url.pathname.startsWith('/session-config/context-source/')) {
      return this.executeContextSourceOperation(url.pathname.split('/').pop(), payload);
    }
    const resultsBuild = url.pathname.match(/^\/session-config\/(debate-atlas|risk-matrix)\/([a-z]+)$/);
    if (resultsBuild) {
      // A page reading builds wakes a job no one is running, and is told how the latest one went.
      const job = resultsBuild[2] === 'read' ? await readResultsJob(this, resultsBuild[1], this.resultsJobRunners) : null;
      return dispatchResultsBuildStore(this, resultsBuild[1], resultsBuild[2], payload || {}, { job });
    }
    const resultsJob = url.pathname.match(/^\/session-config\/results-job\/([a-z]+)$/);
    if (resultsJob) return this.executeResultsJob(resultsJob[1], payload || {});
    if (url.pathname.startsWith('/session-config/session-agent/')) {
      return dispatchSessionAgentOptOutStore(this, url.pathname.split('/').pop(), payload || {});
    }
    if (url.pathname.startsWith('/session-config/session-names/')) {
      return dispatchSessionNamesStore(this, url.pathname.split('/').pop(), payload || {});
    }
    if (url.pathname.startsWith('/session-config/agent-sign-in/')) {
      return dispatchAgentSignInStore(this, url.pathname.split('/').pop(), payload || {});
    }
    if (url.pathname.startsWith('/session-config/session-agent-history/')) {
      return dispatchSessionAgentHistoryStore(this, url.pathname.split('/').pop(), payload || {});
    }
    if (url.pathname.startsWith('/session-config/session-feedback/')) {
      return dispatchSessionFeedbackStore(this, url.pathname.split('/').pop(), payload || {});
    }
    if (['preflight', 'begin', 'check', 'checkpoint', 'release', 'discard'].some(operation => url.pathname === `/session-config/lit-authorization/provisioning/${operation}`)) {
      return this.serializeSessionConfigOperation(() => executeLitProvisioning(this, payload, url.pathname.split('/').at(-1)));
    }
    if (url.pathname === '/session-config/lit-authorization/ensure') {
      return this.serializeSessionConfigOperation(() => executeLitAuthorizationSignerEnsure(this, payload));
    }
    if (url.pathname === '/session-config/lit-authorization/finalize') {
      return this.serializeSessionConfigOperation(() => executeLitAuthorizationFinalize(this, payload));
    }
    if (url.pathname === '/session-config/lit-authorization/update-secrets') {
      return this.serializeSessionConfigOperation(() => executeSessionSecretsAfterLitRepair(this, payload));
    }
    if (url.pathname === '/session-config/storage-envelope-key/get-or-create') {
      return this.executeStorageEnvelopeKeyGetOrCreate(payload);
    }
    if (url.pathname === '/session-config/mutate') {
      return this.executeSessionConfigMutation(payload);
    }
    if (url.pathname === '/results-analysis/status') {
      return this.executeResultsAnalysisStatus();
    }
    if (url.pathname === '/storage/legacy-owner') {
      return this.executeStorageLegacyOwner(payload);
    }
    if (url.pathname === '/results-analysis/reserve') {
      return this.executeResultsAnalysisReserve(payload);
    }
    if (url.pathname === '/results-analysis/finalize') {
      return this.executeResultsAnalysisFinalize(payload);
    }
    if (url.pathname === '/results-analysis/auto/enqueue') {
      return this.executeResultsAnalysisAutoEnqueue(payload);
    }
    if (url.pathname === '/auth-state/nonce/issue') {
      return this.executeAuthNonceIssue(payload);
    }
    if (url.pathname === '/auth-state/nonce/consume') {
      return this.executeAuthNonceConsume(payload);
    }
    if (url.pathname === '/hosted-faucet/reserve' || url.pathname === '/hosted-faucet/finalize') {
      return this.executeHostedFaucetQuota(payload, url.pathname.endsWith('/finalize'));
    }
    if (['/faucet-wallet/acquire', '/faucet-wallet/renew', '/faucet-wallet/release'].includes(url.pathname)) {
      return this.executeFaucetWalletTurn(payload, url.pathname.slice('/faucet-wallet/'.length));
    }
    if (url.pathname === '/auth-state/rate/check') {
      return this.executeAuthRateCheck(payload);
    }
    if (url.pathname === '/auth-state/rate/settle') {
      return this.executeAuthRateSettle(payload);
    }
    if (url.pathname === '/worker-groups/ready') {
      return this.executeWorkerGroupReady(payload);
    }
    if (url.pathname === '/worker-groups/reconcile-empty') {
      return this.executeWorkerGroupReconcileEmpty(payload);
    }
    if (url.pathname === '/worker-groups/authorize') {
      return this.executeWorkerGroupAuthorization(payload);
    }
    if (url.pathname === '/worker-groups/read-invite') {
      return this.executeWorkerGroupReadInvite(payload);
    }
    if (url.pathname === '/worker-groups/catalog') {
      return this.executeWorkerGroupCatalog(payload);
    }
    if (url.pathname === '/worker-groups/memberships') {
      return this.executeWorkerGroupMemberships(payload);
    }
    if (url.pathname === '/worker-groups/mutate') {
      return this.executeWorkerGroupMutation(payload);
    }
    if (url.pathname === '/worker-groups/mutate-as-group-admin') {
      return payload?.groupAdmin ? this.executeWorkerGroupMutation(payload) : workerGroupAdminRequired();
    }
    if (url.pathname === '/deploy-helper') return this.executeDirectDeploy(payload);
    if (url.pathname === '/sponsored-faucet/reserve') {
      const requestDigest = toTrimmedString(payload?.requestDigest);
      if (!requestDigest) return jsonResponse({ error: 'Invalid sponsored faucet reservation.' }, 400);
      const reservation = await this.reserveSponsoredFaucet(requestDigest);
      return jsonResponse(reservation, reservation.kind === 'conflict' ? 409 : (reservation.kind === 'pending' ? 503 : 200));
    }
    if (url.pathname === '/sponsored-faucet/finalize') {
      const requestDigest = toTrimmedString(payload?.requestDigest);
      const receipt = payload?.receipt && typeof payload.receipt === 'object' ? payload.receipt : null;
      if (!requestDigest || !receipt) return jsonResponse({ error: 'Invalid sponsored faucet receipt.' }, 400);
      const storedReceipt = await this.finalizeSponsoredFaucet({ requestDigest, receipt });
      return storedReceipt
        ? jsonResponse({ kind: 'terminal', receipt: storedReceipt }, 200)
        : jsonResponse({ error: 'Sponsored faucet reservation does not match.' }, 409);
    }
    if (url.pathname !== '/sponsored-deploy') return jsonResponse({ error: 'Not found.' }, 404);
    const requestDigest = toTrimmedString(payload?.requestDigest);
    const deployBody = payload?.deployBody && typeof payload.deployBody === 'object'
      ? payload.deployBody
      : null;
    const sensitiveValues = Array.isArray(payload?.sensitiveValues)
      ? payload.sensitiveValues
      : [];
    if (!requestDigest || !deployBody) {
      return jsonResponse({ error: 'Invalid sponsored deploy coordination request.' }, 400);
    }

    const reservation = await this.reserveSponsoredDeploy(requestDigest);
    if (reservation.kind === 'conflict') {
      return jsonResponse({
        ok: false,
        status: 409,
        body: {
          error: 'Sponsored grant was already reserved or redeemed with a different request payload.',
          sponsoredGrantPayloadConflict: true,
        },
      }, 409);
    }
    if (reservation.kind === 'terminal') {
      const replayResult = buildDirectDeployTerminalReplay({ result: reservation.result, requestDigestMatches: true });
      return jsonResponse(replayResult, Number(replayResult?.status || 0) || 200);
    }
    if (reservation.kind === 'pending') {
      return jsonResponse({
        ok: false,
        status: 503,
        body: {
          error: 'Sponsored grant redemption is pending; the action will not be repeated.',
          deploymentRequestPending: true,
        },
      }, 503);
    }

    let rawResult;
    this.activeAttemptId = reservation.attemptId;
    try {
      rawResult = await this.executeDeployHelperRequest({
        body: deployBody,
        env: this.env,
        requestOrigin: toTrimmedString(payload?.requestOrigin),
        consoleImpl: console,
        coordinationBypass: true,
      });
    } catch (error) {
      rawResult = {
        ok: false,
        status: 502,
        body: {
          error: toTrimmedString(error?.message || error) || 'Failed to run embedded sponsored deploy.',
          deploymentRequestPending: true,
        },
      };
    }
    const result = normalizeDeployResult(rawResult, sensitiveValues);
    const terminal = isTerminalDeployResult(result);
    try {
      await this.finalizeSponsoredDeploy({
        requestDigest,
        attemptId: reservation.attemptId,
        result,
        terminal,
      });
      return jsonResponse(withFreshRecoveryKey(result, rawResult), result.status);
    } finally {
      if (this.activeAttemptId === reservation.attemptId) this.activeAttemptId = '';
    }
  }
}

// Optional independently migrated namespace for Worker Groups. Deployments that
// do not bind CE_WORKER_GROUP_COORDINATOR continue to use
// SessionWriteCoordinator through the existing CE_SESSION_COORDINATOR binding.
export class WorkerGroupWriteCoordinator extends SessionWriteCoordinator {}

export const executeCoordinatedSponsoredDeploy = async ({
  env,
  grantToken,
  requestDigest,
  deployBody,
  requestOrigin = '',
  sensitiveValues = [],
} = {}) => {
  const coordinator = env?.CE_SESSION_COORDINATOR;
  if (!coordinator?.idFromName || !coordinator?.get) {
    return {
      ok: false,
      status: 503,
      body: {
        error: 'Sponsored deploy coordination is unavailable; no Cloudflare action was attempted.',
        deploymentRequestPending: true,
      },
    };
  }
  const normalizedGrantToken = toTrimmedString(grantToken);
  if (!normalizedGrantToken) {
    return { ok: false, status: 400, body: { error: 'Missing sponsored deploy grant identity.' } };
  }
  const coordinatorName = await sha256Hex(`sponsored-grant:${normalizedGrantToken}`);
  const stub = coordinator.get(coordinator.idFromName(coordinatorName));
  const response = await stub.fetch('https://session-coordinator.internal/sponsored-deploy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestDigest, deployBody, requestOrigin, sensitiveValues }),
  });
  const result = await response.json().catch(() => ({}));
  if (result && typeof result === 'object' && result.body && Number(result.status || 0)) {
    return {
      ok: result.ok === true,
      status: Number(result.status),
      body: result.body,
    };
  }
  return { ok: false, status: response.status || 502, body: result };
};

const resolveCoordinatorStub = async (env, identity) => {
  const coordinator = env?.CE_SESSION_COORDINATOR;
  if (!coordinator?.idFromName || !coordinator?.get) return null;
  const name = await sha256Hex(identity);
  return coordinator.get(coordinator.idFromName(name));
};

// Old deployments without this binding retain their upload behavior. A broken
// binding cannot safely admit a second write while an earlier attempt is unknown.
export const coordinateResponseUploadReceipt = async ({ env, slug, responder, operation, payload } = {}) => {
  if (!env?.CE_SESSION_COORDINATOR) return null;
  const unavailable = { status: 503, error: 'Upload receipt coordination is unavailable; retry.', reason: 'upload_receipt_unavailable' };
  try {
    const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
    const owner = await sha256Hex(`upload-receipts:${normalizedSlug}:${toTrimmedString(responder).toLowerCase()}`);
    const stub = env.CE_SESSION_COORDINATOR.get(env.CE_SESSION_COORDINATOR.idFromName(owner));
    if (!stub?.fetch || !['reserve', 'settle', 'withdraw', 'withdrawn', 'release'].includes(operation)) return unavailable;
    const response = await stub.fetch(`https://session-coordinator.internal/upload-receipts/${operation}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, responder: toTrimmedString(responder).toLowerCase(), diagnostics: { slug: normalizedSlug, owner } }),
    });
    const body = await response.json();
    if (!isObjectRecord(body) || (!response.ok && ![409, 422, 503].includes(response.status))) {
      logCoordinatorFailure(`upload-receipts/${operation}`, new Error('Unexpected reply.'), { status: response.status });
      return unavailable;
    }
    if (response.ok && (operation !== 'reserve' ? body.ok !== true
      : !(body.kind === 'execute' && toTrimmedString(body.attemptId)) && !(body.kind === 'replay' && body.storageRef?.id))) return unavailable;
    const priorStorageIds = body.priorStorageIds ?? [];
    if (response.ok && body.kind === 'execute' &&
        (!isSafeCloudflareStorageRefId(body.storageId) || !Number.isFinite(Date.parse(body.createdAt)) ||
          !Array.isArray(priorStorageIds) || !priorStorageIds.every(isSafeCloudflareStorageRefId))) return unavailable;
    return { ...body, status: response.status };
  } catch (error) {
    logCoordinatorFailure(`upload-receipts/${operation}`, error);
    return unavailable;
  }
};

/**
 * Whether this person has stored an answer in the session, from their own
 * receipt store: one read, however many answers the session holds. Null when
 * it can't be read, which callers treat as not known.
 */
export const readResponderHasAnswered = async ({ env, slug, responder } = {}) => {
  const address = toTrimmedString(responder).toLowerCase();
  if (!address || !env?.CE_SESSION_COORDINATOR) return null;
  try {
    const store = await sha256Hex(`upload-receipts:${resolveCoordinatorSessionSlugStorageKey(slug)}:${address}`);
    const stub = env.CE_SESSION_COORDINATOR.get(env.CE_SESSION_COORDINATOR.idFromName(store));
    const response = await stub.fetch('https://session-coordinator.internal/upload-receipts/answered', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responder: address }),
    });
    const body = await response.json();
    if (response.ok && body?.ok === true && typeof body.answered === 'boolean') return body.answered;
    logCoordinatorFailure('upload-receipts/answered', new Error('Unexpected reply.'), { status: response.status });
    return null;
  } catch (error) {
    logCoordinatorFailure('upload-receipts/answered', error);
    return null;
  }
};

const AUTH_STATE_UNAVAILABLE = Object.freeze({
  ok: false,
  status: 503,
  error: 'Authorization state coordination is unavailable.',
});

const callAuthStateCoordinator = async ({
  env,
  identity,
  path,
  payload,
} = {}) => {
  // The rate-limit and sign-in objects: say in the log why one did not answer.
  const unavailable = (error, extra) => {
    logCoordinatorFailure(path, error, extra);
    return { ...AUTH_STATE_UNAVAILABLE };
  };
  let stub;
  try {
    stub = await resolveCoordinatorStub(env, identity);
  } catch (error) {
    return unavailable(error);
  }
  if (!stub?.fetch) return unavailable(new Error('No coordinator binding.'));
  try {
    const response = await stub.fetch(`https://session-coordinator.internal${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => null);
    if (!body || typeof body !== 'object') return unavailable(new Error('No JSON reply.'), { status: response.status });
    return {
      ...body,
      status: response.status,
    };
  } catch (error) {
    return unavailable(error);
  }
};

export const issueCoordinatedAuthNonce = async ({
  env,
  slug,
  address,
  nonce,
  ttlSeconds,
  usedNonceTtlSeconds = 600,
  now = Date.now,
} = {}) => {
  const nowMs = Number(typeof now === 'function' ? now() : now) || Date.now();
  return callAuthStateCoordinator({
    env,
    identity: `auth-nonce:${toTrimmedString(slug)}:${toTrimmedString(address).toLowerCase()}`,
    path: '/auth-state/nonce/issue',
    payload: {
      slug,
      address,
      nonce,
      expiresAtMs: nowMs + normalizePositiveSafeInteger(ttlSeconds) * 1000,
      usedExpiresAtMs: nowMs + normalizePositiveSafeInteger(usedNonceTtlSeconds) * 1000,
    },
  });
};

export const consumeCoordinatedAuthNonce = async ({
  env,
  slug,
  address,
  nonce,
  usedNonceTtlSeconds,
  now = Date.now,
} = {}) => {
  const nowMs = Number(typeof now === 'function' ? now() : now) || Date.now();
  return callAuthStateCoordinator({
    env,
    identity: `auth-nonce:${toTrimmedString(slug)}:${toTrimmedString(address).toLowerCase()}`,
    path: '/auth-state/nonce/consume',
    payload: {
      slug,
      address,
      nonce,
      usedExpiresAtMs: nowMs + normalizePositiveSafeInteger(usedNonceTtlSeconds) * 1000,
    },
  });
};

const callHostedFaucetQuota = ({ env, slug, address, requestId, sent }, finalize) => callAuthStateCoordinator({
  env,
  identity: `hosted-faucet:${resolveCoordinatorSessionSlugStorageKey(slug)}:${toTrimmedString(address).toLowerCase()}`,
  path: finalize ? '/hosted-faucet/finalize' : '/hosted-faucet/reserve',
  payload: { requestId, ...(finalize ? { sent } : {}) },
});

export const reserveCoordinatedHostedFaucet = (args = {}) => callHostedFaucetQuota({
  ...args, requestId: crypto.randomUUID(),
}, false);
export const finalizeCoordinatedHostedFaucet = (args = {}) => callHostedFaucetQuota(args, true);

// One send at a time per faucet wallet on this Worker, whichever sessions or grants share its key: each
// request reads the pending nonce, signs and sends before the next reads it. The turn is renewed while
// the send runs, so a stalled RPC call can't let another request in. Returns null without a turn. A
// missing or malformed key fails in the faucet before any nonce read, so it sends without a turn.
export const withCoordinatedFaucetWalletTurn = async ({ secrets, ...options }, send) => {
  let wallet = '';
  try {
    wallet = computeAddress(toTrimmedString(secrets?.faucetPrivateKey)).toLowerCase();
  } catch {
    return send();
  }
  return withCoordinatedWalletTurn({ ...options, wallet }, send);
};

// Keep the deployed coordinator identity. A managed account can answer
// different questions concurrently, but its pending nonce is shared.
export const withCoordinatedWalletTurn = async ({ env, wallet, now = Date.now, waitMs = FAUCET_WALLET_WAIT_MS,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), renewEveryMs = FAUCET_WALLET_RENEW_MS }, send) => {
  const identity = `faucet-wallet:${wallet.toLowerCase()}`;
  const call = (action, payload = {}) => callAuthStateCoordinator({ env, identity, path: `/faucet-wallet/${action}`, payload });
  const deadline = now() + waitMs;
  let turn = await call('acquire');
  while (turn.ok === true && !turn.acquired && now() < deadline) {
    await sleep(FAUCET_WALLET_POLL_MS);
    turn = await call('acquire');
  }
  if (!turn.acquired) return null;
  const renewal = setInterval(() => { void call('renew', { token: turn.token }); }, renewEveryMs);
  try {
    return await send();
  } finally {
    clearInterval(renewal);
    await call('release', { token: turn.token });
  }
};

export const checkCoordinatedAuthRateLimit = async ({
  env,
  slug,
  route,
  identity,
  limit,
  windowMs,
  now = Date.now,
  key,
  reserveLast,
} = {}) => {
  const nowMs = Number(typeof now === 'function' ? now() : now) || Date.now();
  const normalizedRoute = toTrimmedString(route).toLowerCase();
  const normalizedIdentity = toTrimmedString(identity).toLowerCase();
  return callAuthStateCoordinator({
    env,
    identity: `auth-rate:${toTrimmedString(slug)}:${normalizedRoute}:${normalizedIdentity}`,
    path: '/auth-state/rate/check',
    payload: {
      slug,
      route: normalizedRoute,
      identity: normalizedIdentity,
      limit,
      ...(reserveLast ? { reserveLast: true } : {}),
      resetAtMs: nowMs + normalizePositiveSafeInteger(windowMs),
      ...(key === undefined ? {} : { key }),
    },
  });
};

/** Closes a keyed count once its request finished, or releases it for a retry (see executeAuthRateCheck). */
export const settleCoordinatedAuthRateKey = ({ env, slug, route, identity, key, release = false } = {}) => callAuthStateCoordinator({
  env,
  identity: `auth-rate:${toTrimmedString(slug)}:${toTrimmedString(route).toLowerCase()}:${toTrimmedString(identity).toLowerCase()}`,
  path: '/auth-state/rate/settle',
  payload: { key, release },
});

export const getOrCreateCoordinatedStorageEnvelopeSessionKey = async ({
  env,
  slug,
  baseConfig,
  candidateRecord,
} = {}) => {
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
  const stub = normalizedSlug
    ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`)
    : null;
  if (!stub) throw new Error('Session config coordination is unavailable.');
  let response;
  try {
    response = await stub.fetch(
      'https://session-coordinator.internal/session-config/storage-envelope-key/get-or-create',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: normalizedSlug,
          baseConfig,
          candidateRecord,
        }),
      },
    );
  } catch {
    throw new Error('Session config coordination failed; retry.');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.ok !== true) {
    throw new Error(response.status === 503
      ? 'Session config projection is pending; retry.'
      : 'Session config coordination failed.');
  }
  // A new key is written into the config; later reads here must see it.
  if (result.created) forgetSessionConfig(env, slug);
  return result;
};

export const executeCoordinatedSessionConfigMutation = async ({
  env,
  slug,
  existingConfig,
  mutation,
  expectedAuthority,
} = {}) => {
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
  const stub = normalizedSlug
    ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`)
    : null;
  if (!stub) {
    return {
      ok: false,
      status: 503,
      body: { error: 'Session config coordination is unavailable; config was not changed.' },
    };
  }
  let response;
  try {
    response = await stub.fetch('https://session-coordinator.internal/session-config/mutate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: normalizedSlug,
        baseConfig: existingConfig || {},
        mutation,
        expectedAuthority,
      }),
    });
  } catch {
    return {
      ok: false,
      status: 503,
      body: { error: 'Session config coordination failed; retry.' },
    };
  } finally {
    // The admin who made a change must see it at once, not a cached copy.
    forgetSessionConfig(env, slug);
  }
  const result = await response.json().catch(() => ({}));
  return response.ok && result?.ok === true
    ? { ok: true, status: 200, body: { ok: true } }
    : {
        ok: false,
        status: response.status || 503,
        body: { error: result?.error || 'Session config mutation failed.' },
      };
};

export const reserveCoordinatedSponsoredFaucet = async ({ env, grantToken, requestDigest } = {}) => {
  const token = toTrimmedString(grantToken);
  const digest = toTrimmedString(requestDigest);
  const stub = token ? await resolveCoordinatorStub(env, `sponsored-faucet:${token}`) : null;
  if (!stub) return { kind: 'unavailable' };
  try {
    const response = await stub.fetch('https://session-coordinator.internal/sponsored-faucet/reserve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestDigest: digest }),
    });
    return response.json().catch(() => ({ kind: 'unavailable' }));
  } catch {
    return { kind: 'unavailable' };
  }
};

export const finalizeCoordinatedSponsoredFaucet = async ({
  env,
  grantToken,
  requestDigest,
  receipt,
} = {}) => {
  const token = toTrimmedString(grantToken);
  const stub = token ? await resolveCoordinatorStub(env, `sponsored-faucet:${token}`) : null;
  if (!stub) return null;
  try {
    const response = await stub.fetch('https://session-coordinator.internal/sponsored-faucet/finalize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestDigest, receipt }),
    });
    const result = await response.json().catch(() => ({}));
    return response.ok ? result?.receipt : null;
  } catch {
    return null;
  }
};


// Returns null when there is no coordinator binding, so callers can fall back.
// Each coordinator call scans a bounded step; a few per upload finish most
// sessions, and later uploads continue an unfinished scan.
export const checkCoordinatedLegacyStorageOwner = async ({ env, config, slug, resource, resourceId } = {}) => {
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
  const stub = normalizedSlug ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`) : null;
  if (!stub) return null;
  const unavailable = { ok: false, status: 503, error: LEGACY_SCAN_FAILED_ERROR };
  try {
    for (let step = 0; step < LEGACY_SCAN_STEPS_PER_UPLOAD; step += 1) {
      const response = await stub.fetch('https://session-coordinator.internal/storage/legacy-owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, config, resource, resourceId }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result?.ok === true) return { ok: true, adminOnly: result.adminOnly === true };
      if (result?.pending !== true) return unavailable;
    }
    return { ok: false, status: 503, error: LEGACY_SCAN_PENDING_ERROR };
  } catch {
    return unavailable;
  }
};

// `shared`: an AI Views view, which joins this isolate's read in flight and may
// reuse one up to a second old; a finished draft never changes, and a new one
// built through this isolate shows at once. The result is frozen.
export const readCoordinatedResultsAnalysisStatus = async ({ env, slug, shared = false } = {}) => {
  if (shared) return shareResultsAnalysisStatusRead({ env, slug, cache: true, read: () => readCoordinatedResultsAnalysisStatus({ env, slug }) });
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
  const stub = normalizedSlug ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`) : null;
  if (!stub) return { ok: false, status: 503, error: 'Results analysis coordination is unavailable.' };
  try {
    const response = await stub.fetch('https://session-coordinator.internal/results-analysis/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const result = await response.json().catch(() => ({}));
    return response.ok ? result : { ok: false, status: response.status || 503, error: result?.error || 'Results analysis status unavailable.' };
  } catch {
    return { ok: false, status: 503, error: 'Results analysis coordination failed; retry.' };
  }
};

// A reservation or a finished run changes the status, so this isolate's
// shared copy is dropped once the call returns.
const reserveResultsAnalysisCall = async ({ env, slug, reservation } = {}) => {
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
  const stub = normalizedSlug ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`) : null;
  if (!stub) return { kind: 'failed', status: 503, error: 'Results analysis coordination is unavailable.' };
  try {
    const response = await stub.fetch('https://session-coordinator.internal/results-analysis/reserve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reservation || {}),
    });
    return response.json().catch(() => ({ kind: 'failed', status: response.status || 503 }));
  } catch {
    return { kind: 'failed', status: 503, error: 'Results analysis coordination failed; retry.' };
  }
};

export const reserveCoordinatedResultsAnalysis = async (args = {}) => {
  try { return await reserveResultsAnalysisCall(args); } finally { forgetResultsAnalysisStatus(args.env, args.slug); }
};

export const finalizeCoordinatedResultsAnalysis = async (args = {}) => {
  try { return await finalizeResultsAnalysisCall(args); } finally { forgetResultsAnalysisStatus(args.env, args.slug); }
};

const finalizeResultsAnalysisCall = async ({ env, slug, finalization } = {}) => {
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug);
  const stub = normalizedSlug ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`) : null;
  if (!stub) return { ok: false, status: 503, error: 'Results analysis coordination is unavailable.' };
  try {
    const response = await stub.fetch('https://session-coordinator.internal/results-analysis/finalize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(finalization || {}),
    });
    const result = await response.json().catch(() => ({}));
    return response.ok ? result : { ok: false, status: response.status || 503, error: result?.error || 'Results analysis finalization failed.' };
  } catch {
    return { ok: false, status: 503, error: 'Results analysis coordination failed; retry.' };
  }
};


export const enqueueCoordinatedResultsAnalysisAutoJob = async ({ env, slug, job } = {}) => {
  const normalizedSlug = resolveCoordinatorSessionSlugStorageKey(slug || job?.slug);
  const stub = normalizedSlug ? await resolveCoordinatorStub(env, `session-config:${normalizedSlug}`) : null;
  if (!stub) return { ok: false, status: 503, error: 'Results analysis coordination is unavailable.' };
  try {
    const response = await stub.fetch('https://session-coordinator.internal/results-analysis/auto/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(job || {}), slug: normalizedSlug }),
    });
    const result = await response.json().catch(() => ({}));
    return response.ok ? result : { ok: false, status: response.status || 503, error: result?.error || 'Results analysis auto enqueue failed.' };
  } catch {
    return { ok: false, status: 503, error: 'Results analysis auto enqueue failed; retry.' };
  }
};
