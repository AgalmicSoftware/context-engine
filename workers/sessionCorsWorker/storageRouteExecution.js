import { CONTEXT_ROLE, CONTEXT_SOURCE_LIMITS, CONTEXT_TEXT_ROLE, contextCardsOn, contextRoleOf, participantsMayAddContext } from '../../shared/sessionContextSources.mjs';
import { SESSION_COORDINATOR_UNAVAILABLE } from '../../shared/sessionCoordinatorBusy.mjs';
import { markStorageBackupWrite } from './storageBackupRevision.js';
import { readAuthorizationEpoch } from './authorizationScopeFreshness.js';
import { normalizeResultsAnalysisSettings } from '../../shared/resultsAnalysisSettings.mjs';
import {
  STORAGE_BACKENDS,
  attachStorageRefCompatibilityFields,
  assertNoCloudflarePrivateMaterial,
  isArweaveStorageBackend,
  isSafeCloudflareStorageRefId,
  normalizeStorageBackend,
  normalizeStorageRef,
} from './storageRefNormalization.js';
import {
  PAYLOAD_ACCESS_GATES,
  PAYLOAD_ENCRYPTION_MODES,
  deriveLegacyPayloadAccessMode,
  normalizeLegacyPayloadAccessMode,
  normalizePayloadAccessControl,
} from './payloadAccessControl.js';
import {
  base64urlToBytes,
  bytesToBase64url,
  decryptPayloadWithStorageEnvelope,
  encryptPayloadWithStorageEnvelope,
  toUint8Array,
  writeStorageEnvelopeKeyReleaseAudit,
  writeStorageVisibilityAudit,
} from './storageEnvelopeEncryption.js';
import { checkWorkerGroupReadInvite, isWorkerGroupMember } from './workerGroups.js';
import { readWorkerGroupReadInvite, workerGroupCodeReadsOn } from './workerGroupInvites.js';
import { AGENT_SIGN_IN_CODE_IN_TEXT, agentParticipationOn } from '../../shared/agentSignIn.mjs';
import { checkManualInputUpload } from './manualInput.js';
import {
  PRIVATE_SESSION_INVITE_INVALID,
  PRIVATE_SESSION_INVITE_REQUIRED,
  WORKER_GROUP_READ_INVITE_HEADER,
} from '../../shared/workerGroupJoin.mjs';
import {
  MAX_STORAGE_METADATA_BYTES,
  STORAGE_METADATA_TAG_LIMITS,
  rejectBytesOverLimit,
  rejectContentLengthOverLimit,
  rejectKvValueOverLimit,
  resolveMaxUploadBytes,
} from './uploadSizeLimits.js';
import {
  attachSessionSecretRpcForGateRuntime,
  canUseSessionSecretRpcForGateRuntime,
  isSessionSecretRpcUrlForGateRuntime,
} from './gateRpcResolution.js';
import {
  resolveChainIdWithLegacyFallback,
  resolveRegistryChainId,
  toChainId,
} from './chainIdNormalization.js';
import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import {
  isStorageResourceId,
  readStoragePayloadResourceId,
  responseFieldKeyOwners,
  validateStorageUploadPayload,
} from './storageUploadValidation.js';
import { checkUploadedAnswers, countSessionQuestions, forgetSessionQuestions, listUploadedAnswers } from './responseAnswerValidation.js';
import { isWorkerCanonicalSessionConfig } from './workerCanonicalAuthority.js';
import { resolveRoleAddressSet, resolveSessionAdminAddresses } from './sessionAdmins.js';
import {
  isAdminStorageVersion,
  isOwnedStorageResource,
  isStorageResourceHidden,
  LEGACY_STORAGE_OWNER,
  listHiddenStorageResourceIds,
  readQuestionContentClaim,
  readStorageResourceOwner,
  writeQuestionContentClaim,
  writeStorageResourceHidden,
  writeStorageResourceOwner,
} from './storageResourceOwnership.js';
import { checkQuestionContent, questionContentChanged, questionContentExists } from './questionContent.js';
import { isQuestionHash, usesRandomQuestionIds } from '../../shared/questions/questionId.mjs';
import { checkCoordinatedAuthRateLimit, checkCoordinatedLegacyStorageOwner, coordinateResponseUploadReceipt, settleCoordinatedAuthRateKey } from './sessionWriteCoordinator.js';
import { callSessionConfigCoordinator, executeCoordinatedStoragePublication, noteSessionAnswerStore, SUPERSEDED_AUTHORITY_ERROR } from './sessionConfigAuthority.js';
import { sessionSlugStorageKey } from './sessionSlugResolution.js';
import { getStorageIndexBinding } from './storageKvBindings.js';
import { responseFieldKeyRoute } from './responseFieldKeyRoute.js';
import { DRAFT_TEXT_PATHS, draftTextRoute } from './draftTextRoute.js';
import { cardAfterContextUpload } from './contextCard.js';
import { checkContextSourceUpload, contextSourceListFields } from './contextSourcePolicy.js';
import { contextSourceRoute } from './contextSourceRoute.js';
import { toStr } from './stringCoercion.js';
import { answerVersionStamp, compareIdentity } from './answerVersionStamp.js';
import { sessionAnswersRouted, usesCoordinatorAnswers } from './answerStoreBinding.js';
import { SESSION_ANSWERS_PATH, sessionAnswersPage } from './sessionAnswersRoute.js';
import { answerPayloadForReader, carriesDraftResearch, readsResearchFields } from './researchFieldAccess.js';
import {
  isStorageReadLimitError, jsonByteLength, parseStorageExportCursor, readStorageBytesBounded,
  STORAGE_EXPORT_PAGE_LIMITS, StorageReadLimitError, storageExportCursor,
} from './storageScanBudget.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const RESOLVE_STORAGE_GATE_RUNTIME_CONFIG = Symbol('resolve-storage-gate-runtime-config');
const STORAGE_GROUP_MEMBERSHIP_CACHE = Symbol('storage-group-membership-cache');
// The session gate's yes for this request's reader, by resource (sessionGateOnce).
const STORAGE_SESSION_GATE_YES = Symbol('storage-session-gate-yes');
// The request's `X-CE-Group-Invite` header, set on a route's deps: a way through a Worker group condition.
export const STORAGE_GROUP_READ_INVITE = 'groupReadInvite';
// Set on a route's deps when the reader is a key made from a person's sign-in. It acts as that account, never
// as an admin: every admin list here reads as empty for it (sessionAdmins.js).
export const STORAGE_AGENT_KEY = 'agentKey';
const agentKeyIn = (deps) => deps?.[STORAGE_AGENT_KEY] === true;
// This Worker's own origin as the request reached it: a read invite that names its Worker is checked against it.
export const STORAGE_GROUP_READ_INVITE_ORIGIN = 'groupReadInviteOrigin';
// Where the request came from, as Cloudflare says: wrong one-use code proofs are counted against it.
const STORAGE_GROUP_READ_INVITE_FROM = 'groupReadInviteFrom';
// One network, as far as an address says: an IPv6 sender is its first four groups, since one subscriber is
// handed the rest to use as it likes.
const senderForCounting = (value) => {
  const address = String(value || '').trim().toLowerCase().slice(0, 64);
  return address.includes(':') ? address.split(':').slice(0, 4).join(':') : address;
};
// Set only by routes that read. A one-use code's proof is for reading questions, context and results: on any
// other route it admits no one, so a code passed around opens no AI call, voice call or signed-in route.
const STORAGE_GROUP_READ_CODE_READS = 'groupReadInviteCodeReads';
/**
 * The deps a request's read invite travels in: its header, the origin the request was sent to, and its sender.
 * `codeReads` is passed by the routes that only read; without it a one-use code's proof is refused.
 */
export const groupReadInviteDeps = (request, { codeReads = false } = {}) => {
  let origin = '';
  try {
    origin = new URL(request?.url || '').origin;
  } catch {
    // An invite that names its Worker is then unreadable, and refused.
  }
  return {
    [STORAGE_GROUP_READ_INVITE]: request?.headers?.get?.(WORKER_GROUP_READ_INVITE_HEADER) || '',
    [STORAGE_GROUP_READ_INVITE_ORIGIN]: origin,
    [STORAGE_GROUP_READ_INVITE_FROM]: senderForCounting(request?.headers?.get?.('CF-Connecting-IP')),
    [STORAGE_GROUP_READ_CODE_READS]: codeReads === true,
  };
};
const STORAGE_RPC_CHAIN_ATTESTATION_CACHE = Symbol('storage-rpc-chain-attestation-cache');
const trim = (value) => toStr(value).trim();
const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isJsonContentType = (contentType) => {
  const mediaType = trim(contentType).split(';', 1)[0].trim().toLowerCase();
  return mediaType === 'application/json' || mediaType.endsWith('+json');
};
// A plain upload, such as a context note or a Markdown file, read for a sign-in code as a record
// is. A browser that cannot name a text file's type sends application/octet-stream, so every type
// is read but the ones that say picture, sound, video or PDF. Encrypted uploads are not read here.
const UNREAD_MEDIA_TYPE = /^(?:(?:image|audio|video)\/|application\/pdf$)/;
const textUploadCarriesSignInCode = (payload) => payload?.payloadEncrypted !== true &&
  !UNREAD_MEDIA_TYPE.test(trim(payload?.contentType).split(';', 1)[0].trim().toLowerCase()) &&
  AGENT_SIGN_IN_CODE_IN_TEXT.test(decoder.decode(payload?.bytes || new Uint8Array()));
const MEDIA_TYPE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const INLINE_MEDIA_TYPE_RE = /^(?:application\/(?:pdf|json|[a-z0-9.-]+\+json)|text\/plain|(?:image|audio|video)\/[a-z0-9.+-]+)$/;
// Keeps the declared type (fetch-based readers such as the document library
// rely on it) but serves only JSON, plain text, raster images, audio, video,
// and PDF inline. SVG, HTML, XML, scripts, and unknown types download.
const resolveStorageReadContentType = (storedContentType) => {
  const declared = trim(storedContentType);
  const mediaType = declared.split(';', 1)[0].trim().toLowerCase();
  if (!MEDIA_TYPE_RE.test(mediaType) || !/^[ -~]*$/.test(declared) || declared.includes(',')) {
    return { contentType: 'application/octet-stream', inline: false };
  }
  return {
    contentType: declared,
    inline: INLINE_MEDIA_TYPE_RE.test(mediaType) && !/svg|xml/.test(mediaType),
  };
};

export const getStorageR2Binding = (env = {}) => env.CE_STORAGE_R2 || env.STORAGE_R2 || env.R2_BUCKET || null;
export { getStorageIndexBinding };
const DEFAULT_STORAGE_LIST_PAGE_SIZE = 100;
const MAX_STORAGE_LIST_PAGE_SIZE = 100;
// Answers are many and their index rows small, so a page of them may be
// larger: Results for 2,000 answers lists in 4 requests, not 20. A larger
// `limit` is clamped, never refused, so a site asking an older Worker for
// 500 gets 100 and a cursor.
const MAX_ANSWER_LIST_PAGE_SIZE = 500;
// KV list calls one context listing may make to fill its page.
const MAX_CONTEXT_LIST_KV_PAGES = 10;
// An own-answer listing scans at most 10,000 keys a request, 1,000 a KV call.
const MINE_LIST_KV_KEYS = 1000;
const MINE_LIST_KV_PAGES = 10;
const DEFAULT_RESOURCE_GATES = Object.freeze({
  docsContext: 'docUploads',
  questions: 'questionResponses',
  surveys: 'surveyResponses',
  responses: 'questionResponses',
  generatedArtifacts: 'surveyResponses',
  media: 'docUploads',
  images: 'docUploads',
});

const isStorageResource = (resource) => Object.hasOwn(DEFAULT_RESOURCE_GATES, trim(resource) || 'docsContext');

const buildCloudflareStorageId = ({ randomBytes, getRandomValues: getRandomValuesDep } = {}) => {
  const bytes = new Uint8Array(32);
  const suppliedBytes = typeof randomBytes === 'function' ? randomBytes(32) : null;
  const getRandomValues = typeof getRandomValuesDep === 'function'
    ? getRandomValuesDep
    : getRandomValuesDep === null
      ? null
    : globalThis?.crypto?.getRandomValues?.bind(globalThis.crypto);
  if (suppliedBytes && suppliedBytes.length >= 32) {
    bytes.set(new Uint8Array(suppliedBytes).slice(0, 32));
  } else if (typeof getRandomValues === 'function') {
    getRandomValues(bytes);
  } else {
    throw new Error('Secure randomness is required for Cloudflare storage references.');
  }
  // Contract pointer fields are bytes32. Keeping Cloudflare refs to the same
  // 32-byte base64url shape lets existing bytes32 helpers round-trip the id
  // without exposing any bucket/key/account details.
  bytes[0] &= 0xf7;
  return bytesToBase64url(bytes);
};
export const buildObjectKey = ({ slug, id }) => `sessions/${sessionSlugStorageKey(slug)}/storage/${id}`;
export const buildIndexKey = ({ slug, resource, id }) => `ce-storage:${sessionSlugStorageKey(slug)}:${trim(resource) || 'docsContext'}:${id}`;
export const buildIndexPrefix = ({ slug, resource }) => `ce-storage:${sessionSlugStorageKey(slug)}:${trim(resource) || 'docsContext'}:`;
const buildSessionIndexPrefix = ({ slug }) => `ce-storage:${sessionSlugStorageKey(slug)}:`;
export const buildPayloadKey = ({ slug, id }) => `ce-storage-payload:${sessionSlugStorageKey(slug)}:${id}`;
// KV list metadata for an index row: on a docsContext row, whether it is a
// context source, so context scans skip other files unread. Set on every write.
// List metadata lets a listing pass over a row unread: a context listing skips
// other files, and a person's own-answer listing skips other people's answers.
// A context source also says whether an admin added it, whether it is a PDF's
// reading, and when, so the AI's reading list is chosen before any row is read.
export const storageIndexPutOptions = (metadata) => {
  const resource = trim(metadata?.resource) || 'docsContext';
  if (resource === 'docsContext') {
    if (metadata?.contextSource !== true) return { metadata: { contextSource: false } };
    return {
      metadata: {
        contextSource: true,
        ...(metadata.uploadAuthority === 'admin' ? { admin: true } : {}),
        ...(contextRoleOf(metadata.tags) === CONTEXT_TEXT_ROLE ? { reading: true } : {}),
        createdAt: trim(metadata.createdAt),
      },
    };
  }
  const responder = resource === 'responses' ? trim(metadata?.responder).toLowerCase() : '';
  if (!responder) return undefined;
  // A stamped readable answer also lists its question, session and time, so
  // AI builds read only each person's latest answer to each question.
  const readable = metadata.encrypted !== true && metadata.payloadEncrypted !== true;
  // Untrimmed: a question id cut at 128 characters may end in a space.
  const questionId = readable ? toStr(metadata.answerQuestionId) : '';
  const sessionId = trim(metadata.answerSessionId);
  return { metadata: { responder, ...(questionId && sessionId ? { questionId, sessionId, createdAt: trim(metadata.createdAt) } : {}) } };
};
// Long enough to outlast a session, so its count of adds doesn't reset.
const CONTEXT_ADD_WINDOW_MS = 366 * 24 * 60 * 60 * 1000;
const safeGroupId = (value) => trim(value).toLowerCase().replace(/[^a-z0-9._:-]+/g, '-').replace(/^-+|-+$/g, '');
const normalizeGroupIdList = (value) => {
  let raw = value;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try { raw = JSON.parse(raw); } catch { raw = value; }
  }
  const source = Array.isArray(raw) ? raw : [raw];
  return Array.from(new Set(source.map(safeGroupId).filter(Boolean)));
};
// A storage error reads as a missing payload unless strict, which lets it
// propagate so a caller can retry instead of treating the payload as gone.
const readKvPayloadEnvelope = async ({ index, slug, id, strict = false, maxBytes = Infinity, prefetched }) => {
  if (!index || typeof index.get !== 'function') return null;
  let raw;
  try {
    if (prefetched?.has(id)) {
      // Read once, then let it go, so a batch holds no more than its items being read.
      raw = prefetched.get(id);
      prefetched.delete(id);
    } else {
      raw = await index.get(buildPayloadKey({ slug, id }));
    }
  } catch (error) {
    if (strict) throw error;
    return null;
  }
  if (Number.isFinite(maxBytes) && jsonByteLength(raw || '') > Math.ceil(maxBytes * 4 / 3) + STORAGE_EXPORT_PAGE_LIMITS.metadataBytes) {
    throw new StorageReadLimitError('payloadBytes');
  }
  try {
    const envelope = JSON.parse(raw || 'null');
    return envelope && isObj(envelope?.metadata) ? envelope : null;
  } catch {
    return null;
  }
};
const normalizeTagsForMetadata = (tagsInput) => {
  let tags = tagsInput;
  if (typeof tagsInput === 'string' && tagsInput.trim()) {
    try { tags = JSON.parse(tagsInput); } catch { tags = []; }
  }
  return (Array.isArray(tags) ? tags : [])
    .filter((tag) => tag && typeof tag === 'object')
    .map((tag) => ({ name: trim(tag.name), value: trim(tag.value) }))
    .filter((tag) => tag.name && tag.value !== '');
};

const normalizeAccessConditionDocument = (conditionsInput) => {
  let raw = conditionsInput;
  if (typeof raw === 'string' && raw.trim()) {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  if (!isObj(raw)) return null;
  const match = trim(raw.match).toLowerCase() === 'all' ? 'all' : 'any';
  const conditions = (Array.isArray(raw.conditions) ? raw.conditions : [])
    .filter(isObj)
    .map((condition) => ({ ...condition, kind: trim(condition.kind).toLowerCase() }))
    .filter((condition) => condition.kind);
  return { match, conditions };
};

const invalidUploadPolicy = (field, detail) => {
  throw new Error(`Invalid ${field}: ${detail}.`);
};

const readUploadGroupIds = (source, fields = ['groupIds', 'groups', 'groupId', 'workerGroupId']) => {
  const lists = fields.map((field) => {
    const raw = source[field];
    if (raw == null) return [];
    const entries = Array.isArray(raw) ? raw : [raw];
    const ids = entries.flatMap((entry) => {
      if (typeof entry !== 'string') return invalidUploadPolicy(field, 'expected group ID text');
      const text = entry.trim();
      if (!text) return [];
      let values = [text];
      if (text.startsWith('[') || text.startsWith('{')) {
        try {
          values = JSON.parse(text);
        } catch {
          return invalidUploadPolicy(field, 'malformed group ID JSON');
        }
        if (!Array.isArray(values)) return invalidUploadPolicy(field, 'expected a group ID array');
      }
      return values.map((value) => {
        if (typeof value !== 'string' || !safeGroupId(value) || value.trim().startsWith('[') || value.trim().startsWith('{')) {
          return invalidUploadPolicy(field, 'expected nonempty group ID text');
        }
        return safeGroupId(value);
      });
    });
    return Array.from(new Set(ids));
  });
  // Validate every supplied alias before choosing one: malformed restrictions
  // must not disappear behind a valid alias or the session fallback policy.
  return lists.find((ids) => ids.length) || [];
};

const readUploadAccessConditions = (input) => {
  if (input == null || (typeof input === 'string' && !input.trim())) return null;
  let raw = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return invalidUploadPolicy('accessConditions', 'malformed JSON');
    }
  }
  if (raw === null) return null;
  if (!isObj(raw)) return invalidUploadPolicy('accessConditions', 'expected an object');
  if (raw.match !== undefined && (typeof raw.match !== 'string' || !['any', 'all'].includes(raw.match.trim().toLowerCase()))) {
    return invalidUploadPolicy('accessConditions.match', 'expected any or all');
  }
  if (!Array.isArray(raw.conditions) || !raw.conditions.length) {
    return invalidUploadPolicy('accessConditions.conditions', 'expected at least one rule');
  }
  const requireText = (condition, fields) => {
    fields.forEach((field) => {
      if (condition[field] !== undefined && (typeof condition[field] !== 'string' || !condition[field].trim())) {
        invalidUploadPolicy(`accessConditions.${field}`, 'expected nonempty text');
      }
    });
    return fields.some((field) => typeof condition[field] === 'string' && condition[field].trim());
  };
  const conditions = raw.conditions.map((condition) => {
    if (!isObj(condition) || typeof condition.kind !== 'string') {
      return invalidUploadPolicy('accessConditions.conditions', 'expected a rule with a kind');
    }
    const kind = condition.kind.trim().toLowerCase();
    if (kind === 'worker_role') {
      requireText(condition, ['role', 'name']); // Omitted roles retain the legacy admin default.
    } else if (kind === 'agent_grant_scope') {
      if (!requireText(condition, ['scope', 'value'])) return invalidUploadPolicy('accessConditions.scope', 'required');
    } else if (kind === 'worker_group') {
      const groupIds = readUploadGroupIds(condition, ['groupIds', 'groups', 'groupId']);
      if (!groupIds.length) return invalidUploadPolicy('accessConditions.groupIds', 'required');
      return { ...condition, kind, groupIds };
    } else if (kind === 'sbt_onchain') {
      if (condition.sbtAddresses !== undefined && !Array.isArray(condition.sbtAddresses)) {
        return invalidUploadPolicy('accessConditions.sbtAddresses', 'expected an array');
      }
      const contracts = [
        ...(condition.sbtAddresses || []),
        ...['contract', 'address'].filter((field) => condition[field] !== undefined).map((field) => condition[field]),
      ];
      if (
        !contracts.length ||
        contracts.some((value) => typeof value !== 'string' || !/^0x[0-9a-f]{40}$/i.test(value.trim()) || /^0x0{40}$/i.test(value.trim()))
      ) {
        return invalidUploadPolicy('accessConditions.contract', 'expected an SBT contract address');
      }
      for (const field of ['chainId', 'networkChainId']) {
        // Absent/zero chain IDs have historically selected the session chain.
        if (!resolveChainIdWithLegacyFallback(condition[field], 1))
          return invalidUploadPolicy(`accessConditions.${field}`, 'expected a positive chain ID');
      }
      for (const field of ['anyOrAll', 'mode', 'match']) {
        if (condition[field] !== undefined && !['any', 'all', '0', '1'].includes(trim(condition[field]).toLowerCase())) {
          return invalidUploadPolicy(`accessConditions.${field}`, 'expected any or all');
        }
      }
    } else {
      return invalidUploadPolicy('accessConditions.kind', 'unsupported rule');
    }
    return { ...condition, kind };
  });
  return { match: raw.match?.trim().toLowerCase() || 'any', conditions };
};

const normalizeUploadPolicy = (policyInput) => {
  let raw = policyInput;
  if (typeof raw === 'string' && raw.trim()) {
    try { raw = JSON.parse(raw); } catch { raw = { mode: raw }; }
  }
  if (!isObj(raw)) return null;
  const mode = trim(raw.mode || raw.kind || raw.type).toLowerCase();
  if (!mode) return null;
  return {
    mode,
    groupIds: normalizeGroupIdList(raw.groupIds || raw.groups || raw.groupId),
    sbtAddresses: [
      ...(Array.isArray(raw.sbtAddresses) ? raw.sbtAddresses : []),
      ...(Array.isArray(raw.contracts) ? raw.contracts : []),
      raw.sbtAddress,
      raw.contract,
      raw.address,
    ].map(trim).filter(Boolean),
    chainId: resolveChainIdWithLegacyFallback(
      raw.chainId,
      resolveChainIdWithLegacyFallback(raw.networkChainId, 0),
    ) || null,
    anyOrAll: normalizeGateMode(raw.anyOrAll || raw.match || raw.gateMode),
  };
};

const readUploadPolicyFields = (source) => {
  try {
    const conditions = [source.accessConditions, source.conditions].map(readUploadAccessConditions);
    const groupIds = readUploadGroupIds(source);
    const policies = [source.uploadPolicy, source.documentUploadPolicy, source.policy].map((input) => {
      if (input == null || (typeof input === 'string' && !input.trim())) return null;
      let raw = input;
      if (typeof raw === 'string') {
        if (['group_allowlist', 'sbt_allowlist'].includes(raw.trim().toLowerCase())) {
          raw = { mode: raw };
        } else {
          try {
            raw = JSON.parse(raw);
          } catch {
            return invalidUploadPolicy('uploadPolicy', 'expected a supported mode or JSON object');
          }
        }
      }
      if (raw === null) return null;
      if (!isObj(raw)) return invalidUploadPolicy('uploadPolicy', 'expected an object');
      for (const field of ['mode', 'kind', 'type']) {
        if (raw[field] !== undefined && (typeof raw[field] !== 'string' || !['group_allowlist', 'sbt_allowlist'].includes(raw[field].trim().toLowerCase()))) {
          return invalidUploadPolicy(`uploadPolicy.${field}`, 'expected group_allowlist or sbt_allowlist');
        }
      }
      const policy = normalizeUploadPolicy(raw);
      if (!policy) return invalidUploadPolicy('uploadPolicy.mode', 'required');
      policy.groupIds = readUploadGroupIds(raw, ['groupIds', 'groups', 'groupId']);
      return policy;
    });
    return {
      ok: true,
      fields: { accessConditions: conditions.find(Boolean) || null, groupIds, uploadPolicy: policies.find(Boolean) || null },
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const readJsonPayload = async (request, { maxUploadBytes } = {}) => {
  let raw = null;
  try {
    raw = await (typeof request?.clone === 'function' ? request.clone() : request).json();
  } catch {
    return { ok: false, error: 'Invalid JSON.' };
  }
  if (!isObj(raw)) return { ok: false, error: 'Invalid JSON.' };
  const data = Object.prototype.hasOwnProperty.call(raw, 'data') ? raw.data : '';
  const contentType = trim(raw.contentType) || (typeof data === 'string' ? 'text/plain' : 'application/json');
  const serialized = isJsonContentType(contentType) && typeof data !== 'string'
    ? JSON.stringify(data)
    : toStr(data);
  const bytes = encoder.encode(serialized);
  const tooLarge = rejectBytesOverLimit({ bytes, maxUploadBytes });
  if (tooLarge) return tooLarge;
  const policy = readUploadPolicyFields(raw);
  if (!policy.ok) return policy;
  return {
    ok: true,
    payload: {
      bytes,
      contentType,
      backend: raw.backend || raw.storageBackend || raw.storage,
      resource: trim(raw.resource) || 'docsContext',
      gate: raw.gate || raw.gateResource || raw.resourceGate,
      tags: normalizeTagsForMetadata(raw.tags),
      ...policy.fields,
      payloadEncrypted: raw.payloadEncrypted === true || raw.encrypted === true,
      requestId: trim(raw.requestId),
    },
  };
};

const readMultipartPayload = async (request, { maxUploadBytes } = {}) => {
  let form;
  try {
    form = await (typeof request?.clone === 'function' ? request.clone() : request).formData();
  } catch {
    return { ok: false, error: 'Expected multipart/form-data.' };
  }
  // Only list fields may repeat. get() alone would silently discard a second
  // restriction, including malformed values that must fail validation.
  for (const field of ['accessConditions', 'conditions', 'uploadPolicy', 'documentUploadPolicy', 'policy', 'groupId', 'workerGroupId']) {
    if (form.getAll(field).length > 1) return { ok: false, error: `Invalid ${field}: must occur at most once.` };
  }
  const fileOrBlob = form.get('file') || form.get('data');
  if (!fileOrBlob || typeof fileOrBlob.arrayBuffer !== 'function') {
    return { ok: false, error: 'Missing "file" or "data" field.' };
  }
  const buf = await fileOrBlob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const tooLarge = rejectBytesOverLimit({ bytes, maxUploadBytes });
  if (tooLarge) return tooLarge;
  const policy = readUploadPolicyFields({
    accessConditions: form.get('accessConditions'),
    conditions: form.get('conditions'),
    groupIds: form.getAll('groupIds'),
    groups: form.getAll('groups'),
    groupId: form.get('groupId'),
    workerGroupId: form.get('workerGroupId'),
    uploadPolicy: form.get('uploadPolicy'),
    documentUploadPolicy: form.get('documentUploadPolicy'),
    policy: form.get('policy'),
  });
  if (!policy.ok) return policy;
  return {
    ok: true,
    payload: {
      bytes,
      contentType: trim(form.get('contentType')) || fileOrBlob.type || 'application/octet-stream',
      backend: form.get('backend') || form.get('storageBackend') || form.get('storage'),
      resource: trim(form.get('resource')) || 'docsContext',
      gate: form.get('gate') || form.get('gateResource') || form.get('resourceGate'),
      tags: normalizeTagsForMetadata(form.get('tags')),
      ...policy.fields,
      payloadEncrypted: trim(form.get('payloadEncrypted') || form.get('encrypted')).toLowerCase() === 'true',
      requestId: trim(form.get('requestId')),
    },
  };
};

export const readStorageUploadRequestPayload = async (request, options = {}) => {
  const contentType = request?.headers?.get?.('content-type') || '';
  const maxUploadBytes = resolveMaxUploadBytes(options);
  const contentLengthRejection = rejectContentLengthOverLimit({ request, maxUploadBytes });
  if (contentLengthRejection) return contentLengthRejection;
  if (contentType.includes('multipart/form-data')) return readMultipartPayload(request, { maxUploadBytes });
  if (contentType.includes('application/json')) return readJsonPayload(request, { maxUploadBytes });
  return { ok: false, error: 'Unsupported Content-Type.' };
};

const readConfiguredStorageBackendCandidate = (config = {}) => {
  const storageProfile = isObj(config?.storageProfile) ? config.storageProfile : {};
  const docLibrary = isObj(config?.docLibrary) ? config.docLibrary : {};
  return (
    storageProfile.backend ||
    config?.storageBackend ||
    docLibrary.provider ||
    docLibrary.backend ||
    docLibrary.storageBackend
  );
};

const resolveConfiguredStorageBackend = ({ config, requestedBackend, payloadEncrypted } = {}) => {
  const configured = normalizeStorageBackend(readConfiguredStorageBackendCandidate(config));
  if (configured === STORAGE_BACKENDS.CLOUDFLARE || configured === STORAGE_BACKENDS.LIT_ARWEAVE) return configured;
  if (payloadEncrypted) return STORAGE_BACKENDS.LIT_ARWEAVE;
  return normalizeStorageBackend(requestedBackend, configured);
};

export const resolvePayloadAccessControl = (config = {}) => {
  const profile = isObj(config?.storageProfile) ? config.storageProfile : {};
  const cloudflare = isObj(profile.cloudflare) ? profile.cloudflare : {};
  const payloadAccessControl = isObj(profile.payloadAccessControl) ? profile.payloadAccessControl : {};
  const legacyMode = normalizeLegacyPayloadAccessMode(
    payloadAccessControl.mode || cloudflare.payloadAccessMode || profile.payloadAccessMode || profile.accessControlMode,
  );
  const accessControl = (
    Object.prototype.hasOwnProperty.call(payloadAccessControl, 'gate') ||
    Object.prototype.hasOwnProperty.call(payloadAccessControl, 'encryption')
  )
    ? normalizePayloadAccessControl(payloadAccessControl, legacyMode)
    : normalizePayloadAccessControl(legacyMode);
  const resourceGates = isObj(payloadAccessControl.resources) ? payloadAccessControl.resources : {};
  const conditions = normalizeAccessConditionDocument(
    payloadAccessControl.accessConditions || payloadAccessControl.conditions || cloudflare.accessConditions || profile.accessConditions,
  );
  return {
    ...accessControl,
    mode: deriveLegacyPayloadAccessMode(accessControl),
    conditions,
    groupIds: normalizeGroupIdList(payloadAccessControl.groupIds || payloadAccessControl.groups || payloadAccessControl.groupId),
    resources: { ...DEFAULT_RESOURCE_GATES, ...resourceGates },
  };
};

const resolveStorageResourceGateKey = ({ config, resource }) => {
  const access = resolvePayloadAccessControl(config);
  return trim(access.resources?.[trim(resource) || 'docsContext']) || 'default';
};

const normalizeGateMode = (mode) => (
  mode === 1 || trim(mode).toLowerCase() === '1' || trim(mode).toLowerCase() === 'all'
    ? 'all'
    : 'any'
);

const normalizeDirectGate = (gate) => {
  if (!isObj(gate)) return null;
  const sbtAddresses = Array.isArray(gate.sbtAddresses) ? gate.sbtAddresses.filter(Boolean) : [];
  return {
    sbtAddresses,
    chainId: toChainId(gate.chainId) || null,
    mode: normalizeGateMode(gate.mode),
  };
};

const readStorageGate = async ({ config, slug, resource, deps }) => {
  const resourceKey = resolveStorageResourceGateKey({ config, resource });
  const directGate = normalizeDirectGate(config?.__registry?.gatesByResource?.[resourceKey]);
  if (directGate) return { ok: true, gate: directGate, resourceKey, source: 'config' };

  if (typeof deps?.readResourceGateOnChain !== 'function') {
    return { ok: false, status: 403, error: 'Cloudflare worker SBT gate is unavailable.' };
  }

  const registryAddress = trim(config?.registryAddress || config?.contracts?.sessionRegistry?.address);
  const registryRpcUrls = typeof deps?.resolveRegistryRpcUrls === 'function'
    ? deps.resolveRegistryRpcUrls(config)
    : [];
  const registrySlug = typeof deps?.toRegistrySessionSlug === 'function'
    ? deps.toRegistrySessionSlug(slug)
    : slug;
  const result = await deps.readResourceGateOnChain({
    registryAddress,
    registryRpcUrls,
    registrySlug,
    resourceKey,
    expectedChainId: resolveRegistryChainId(config),
    chainAttestationCache: deps?.[STORAGE_RPC_CHAIN_ATTESTATION_CACHE],
  });
  if (!result?.ok) {
    return {
      ok: false,
      status: 403,
      error: result?.error || 'Cloudflare worker SBT gate lookup failed.',
      details: result?.errors || [],
    };
  }
  return { ok: true, gate: normalizeDirectGate(result.gate), resourceKey, source: 'onchain' };
};

const normalizeAddress = (value) => trim(value).toLowerCase();

const isEnvelopeExportAuthorized = ({ config, requesterAddress, authScopes, deps }) => {
  if (isObj(authScopes) && authScopes.admin === true) return true;
  const address = normalizeAddress(requesterAddress);
  if (!address) return false;
  return resolveSessionAdminAddresses(config, { agentKey: agentKeyIn(deps) }).has(address);
};

const evaluateWorkerRoleCondition = ({ condition, config, requesterAddress, deps }) => {
  const role = trim(condition.role || condition.name || 'admin').toLowerCase();
  const address = normalizeAddress(requesterAddress);
  if (!address) return { ok: false, reason: 'missing_principal' };
  const roleAddresses = resolveRoleAddressSet({ config, role, agentKey: agentKeyIn(deps) });
  if (roleAddresses.has(address)) {
    return { ok: true, matchedCondition: { kind: 'worker_role', role } };
  }
  return { ok: false, reason: 'worker_role_denied', condition: { kind: 'worker_role', role } };
};

const evaluateAgentGrantScopeCondition = ({ condition, authScopes }) => {
  const scope = trim(condition.scope || condition.value);
  if (!scope) return { ok: false, reason: 'missing_agent_grant_scope' };
  const scopes = isObj(authScopes) ? authScopes : {};
  return scopes[scope] === true
    ? { ok: true, matchedCondition: { kind: 'agent_grant_scope', scope } }
    : { ok: false, reason: 'agent_grant_scope_denied', condition: { kind: 'agent_grant_scope', scope } };
};

// An SBT rule the chain can't be asked about is an outage, not a no, so
// another rule or audience can't stand in for it.
const sbtUnavailable = (reason, condition) => ({ ok: false, outcome: 'unavailable', status: 503, reason, condition });

const evaluateSbtOnchainCondition = async ({ condition, config, requesterAddress, deps }) => {
  const address = normalizeAddress(requesterAddress);
  if (!address) return { ok: false, reason: 'missing_principal' };
  const sbtAddresses = [
    ...(Array.isArray(condition.sbtAddresses) ? condition.sbtAddresses : []),
    condition.contract,
    condition.address,
  ].map(trim).filter(Boolean);
  if (!sbtAddresses.length) return { ok: false, reason: 'missing_sbt_condition_contract' };
  const chainId = resolveChainIdWithLegacyFallback(
    condition.chainId,
    resolveChainIdWithLegacyFallback(condition.networkChainId, resolveRegistryChainId(config)),
  ) || null;
  if (!chainId) {
    return {
      ok: false,
      reason: 'invalid_sbt_chain',
      condition: { kind: 'sbt_onchain', chainId: null },
    };
  }
  let gateConfig = config;
  try {
    gateConfig = await resolveStorageGateRuntimeConfig({ config, deps });
  } catch {
    return sbtUnavailable('sbt_rpc_secret_unavailable', { kind: 'sbt_onchain', chainId });
  }
  const rpcUrls = typeof deps?.resolveRpcUrlListForGate === 'function'
    ? deps.resolveRpcUrlListForGate(gateConfig, chainId)
    : [];
  if (!rpcUrls.length || typeof deps?.checkSbtGate !== 'function') {
    return sbtUnavailable('missing_sbt_rpc', { kind: 'sbt_onchain', chainId });
  }
  const mode = normalizeGateMode(condition.anyOrAll || condition.mode || condition.match);
  let unanswered = 0;
  for (const rpcUrl of rpcUrls) {
    const ok = await deps.checkSbtGate({
      sbtAddresses,
      address,
      rpcUrl,
      mode,
      chainId,
      rpcUrlIsPrivate: isSessionSecretRpcUrlForGateRuntime({
        config: gateConfig,
        gateChainId: chainId,
        rpcUrl,
      }),
      chainAttestationCache: deps?.[STORAGE_RPC_CHAIN_ATTESTATION_CACHE],
    });
    if (ok) {
      return {
        ok: true,
        matchedCondition: {
          kind: 'sbt_onchain',
          chainId,
          anyOrAll: mode,
        },
      };
    }
    if (ok === null) unanswered += 1;
  }
  const checked = { kind: 'sbt_onchain', chainId, anyOrAll: mode };
  if (unanswered === rpcUrls.length) return sbtUnavailable('sbt_onchain_unavailable', checked);
  return { ok: false, reason: 'sbt_onchain_denied', condition: checked };
};

const checkWorkerGroupMembership = async ({
  env,
  slug,
  config,
  groupId,
  requesterAddress,
  deps,
}) => {
  const cache = deps?.[STORAGE_GROUP_MEMBERSHIP_CACHE];
  if (cache?.has(groupId)) return cache.get(groupId);
  const check = typeof deps?.isWorkerGroupMember === 'function' ? deps.isWorkerGroupMember : isWorkerGroupMember;
  const pending = Promise.resolve().then(() => check({
    env, slug, sessionId: resolveCanonicalWorkerSessionIdHex(config), groupId, requesterAddress, deps,
  })).then((result) => {
    const denied = result?.ok === false &&
      ([400, 401, 403, 404].includes(Number(result.status)) ||
        ['worker_group_membership_denied', 'worker_group_not_found', 'missing_principal', 'invalid_worker_group_id'].includes(result.reason)) &&
      !/unavailable|not_configured|ambiguous/.test(result.reason || '');
    return result?.ok ? { ...result, outcome: 'allowed' } : denied ? { ...result, outcome: 'denied' }
      : { ok: false, outcome: 'unavailable', status: 503, reason: 'worker_group_membership_unavailable' };
  }, () => ({ ok: false, outcome: 'unavailable', status: 503, reason: 'worker_group_membership_unavailable' }));
  cache?.set(groupId, pending);
  return pending;
};

// The request's read invite, checked once per request: whether it admits to
// `groupId`. A request without one gets null; one whose invite names another
// group, or doesn't hold the group's password, gets a refusal.
const checkGroupReadInvite = async ({ env, slug, config, groupId, deps }) => {
  const header = deps?.[STORAGE_GROUP_READ_INVITE];
  if (header == null || String(header).trim() === '') return null;
  const cache = deps?.[STORAGE_GROUP_MEMBERSHIP_CACHE];
  const key = `read-invite:${groupId}`;
  if (cache?.has(key)) return cache.get(key);
  const sessionId = resolveCanonicalWorkerSessionIdHex(config);
  const invite = readWorkerGroupReadInvite({ header, sessionId, workerOrigin: deps?.[STORAGE_GROUP_READ_INVITE_ORIGIN] });
  const refused = { ok: false, outcome: 'denied', status: 403, reason: 'worker_group_read_invite_invalid' };
  const check = typeof deps?.checkWorkerGroupReadInvite === 'function' ? deps.checkWorkerGroupReadInvite : checkWorkerGroupReadInvite;
  const codeRefused = !!invite?.code && (deps?.[STORAGE_GROUP_READ_CODE_READS] !== true || !workerGroupCodeReadsOn(env));
  const pending = invite?.groupId !== groupId || codeRefused
    ? Promise.resolve(refused)
    : Promise.resolve().then(() => check({
      env, slug, sessionId, groupId, signer: invite.signer, code: invite.code, from: deps?.[STORAGE_GROUP_READ_INVITE_FROM],
    })).then(
      (result) => (result?.ok === true ? { ok: true, outcome: 'allowed' }
        : [400, 403, 404].includes(Number(result?.status)) ? refused
          : { ok: false, outcome: 'unavailable', status: 503, reason: 'worker_group_membership_unavailable' }),
      () => ({ ok: false, outcome: 'unavailable', status: 503, reason: 'worker_group_membership_unavailable' }),
    );
  cache?.set(key, pending);
  return pending;
};

const evaluateWorkerGroupCondition = async ({
  condition,
  env,
  slug,
  config,
  requesterAddress,
  deps,
}) => {
  const groupIds = normalizeGroupIdList(condition.groupIds || condition.groups || condition.groupId);
  if (!groupIds.length) return { ok: false, reason: 'missing_worker_group', condition: { kind: 'worker_group' } };
  let firstFailure = null;
  let unavailable = null;
  for (const groupId of groupIds) {
    // An invite that doesn't hold is only remembered, so a member whose browser
    // still sends an old one is let in by the membership check below.
    const invite = await checkGroupReadInvite({ env, slug, config, groupId, deps });
    if (invite?.ok) {
      return { ok: true, matchedCondition: { kind: 'worker_group', groupId, readInvite: true } };
    }
    if (invite?.outcome === 'unavailable') unavailable ||= invite;
    else if (invite && !firstFailure) firstFailure = invite;
    const result = await checkWorkerGroupMembership({
      env,
      slug,
      config,
      groupId,
      requesterAddress,
      deps,
    });
    // Another group can still admit, so an outage decides only at the end.
    if (result.outcome === 'unavailable') {
      unavailable ||= result;
      continue;
    }
    if (result?.ok) {
      return {
        ok: true,
        matchedCondition: {
          kind: 'worker_group',
          groupId,
          principal: result.principal,
        },
      };
    }
    if (!firstFailure) firstFailure = result;
  }
  if (unavailable) return unavailable;
  return {
    ok: false,
    reason: firstFailure?.reason || 'worker_group_membership_denied',
    condition: { kind: 'worker_group', groupIds },
  };
};

const evaluateAccessCondition = async ({ condition, env, slug, config, requesterAddress, authScopes, deps }) => {
  const kind = trim(condition?.kind).toLowerCase();
  if (kind === 'worker_role') return evaluateWorkerRoleCondition({ condition, config, requesterAddress, deps });
  if (kind === 'agent_grant_scope') return evaluateAgentGrantScopeCondition({ condition, authScopes });
  if (kind === 'sbt_onchain') return evaluateSbtOnchainCondition({ condition, config, requesterAddress, deps });
  if (kind === 'worker_group') {
    return evaluateWorkerGroupCondition({
      condition,
      env,
      slug,
      config,
      requesterAddress,
      deps,
    });
  }
  return { ok: false, reason: 'unknown_condition_kind', condition: { kind: kind || 'unknown' } };
};

const resolvePayloadAccessConditions = ({ metadata, access }) => {
  const payloadConditions = normalizeAccessConditionDocument(
    metadata?.accessConditions ||
    metadata?.envelope?.accessConditions
  );
  if (payloadConditions?.conditions?.length) {
    return { document: payloadConditions, source: 'payload' };
  }
  if (access.conditions?.conditions?.length) {
    return { document: access.conditions, source: 'session' };
  }
  return { document: null, source: 'gate_fallback' };
};

const evaluateAccessConditionDocument = async ({
  document,
  source,
  env,
  slug,
  config,
  requesterAddress,
  authScopes,
  deps,
}) => {
  const conditions = Array.isArray(document?.conditions) ? document.conditions : [];
  if (!conditions.length) return { ok: false, reason: 'empty_conditions' };
  const match = document.match === 'all' ? 'all' : 'any';
  const matched = [];
  let firstFailure = null;
  let unavailable = null;
  for (const condition of conditions) {
    const result = await evaluateAccessCondition({
      condition,
      env,
      slug,
      config,
      requesterAddress,
      authScopes,
      deps,
    });
    // A later grant decides ANY and a later denial decides ALL, so an outage
    // is the answer only when neither comes, whatever the order.
    if (result.outcome === 'unavailable') {
      unavailable ||= result;
      continue;
    }
    if (result.ok) {
      matched.push(result.matchedCondition || { kind: trim(condition.kind).toLowerCase() });
      if (match === 'any') {
        return { ok: true, conditionMatched: { source, match, condition: matched[0] } };
      }
    } else if (!firstFailure) {
      firstFailure = result;
      if (match === 'all') break;
    }
  }
  if (unavailable && !(match === 'all' && firstFailure)) return unavailable;
  if (match === 'all' && matched.length === conditions.length) {
    return { ok: true, conditionMatched: { source, match, conditions: matched } };
  }
  return {
    ok: false,
    reason: firstFailure?.reason || 'conditions_denied',
    condition: firstFailure?.condition,
  };
};

const resolveGroupGateIds = ({ metadata, access }) => normalizeGroupIdList([
  ...normalizeGroupIdList(metadata?.groupIds),
  ...normalizeGroupIdList(metadata?.groupId),
  ...normalizeGroupIdList(metadata?.groupAllowlist),
  ...normalizeGroupIdList(metadata?.payloadAccessControl?.groupIds),
  ...normalizeGroupIdList(metadata?.payloadAccessControl?.groupId),
  ...normalizeGroupIdList(access.groupIds),
]);

const authorizeWorkerGroupAccess = async ({
  env,
  slug,
  config,
  groupIds,
  requesterAddress,
  baseHeaders,
  deps,
}) => {
  if (!groupIds.length) {
    return {
      ok: false,
      response: responseJson(deps, { error: 'Access denied: missing worker group.' }, 403, baseHeaders),
    };
  }
  let firstFailure = null;
  let unavailable = null;
  for (const groupId of groupIds) {
    const result = await checkWorkerGroupMembership({
      env,
      slug,
      config,
      groupId,
      requesterAddress,
      deps,
    });
    if (result.outcome === 'unavailable') {
      unavailable ||= result;
      continue;
    }
    if (result?.ok) {
      return {
        ok: true,
        conditionMatched: {
          source: 'gate_fallback',
          kind: 'worker_group',
          groupId,
          principal: result.principal,
        },
      };
    }
    if (!firstFailure) firstFailure = result;
  }
  if (unavailable) return {
    ok: false, response: responseJson(deps, { error: 'Worker group membership is unavailable; retry.',
      reason: unavailable.reason, retryable: true }, 503, baseHeaders),
  };
  return {
    ok: false,
    response: responseJson(deps, {
      error: 'Access denied: worker group gate failed.',
      reason: firstFailure?.reason || 'worker_group_membership_denied',
    }, 403, baseHeaders),
  };
};

const resolveBareRoleGateCondition = (config = {}) => {
  const profile = isObj(config?.storageProfile) ? config.storageProfile : {};
  const cloudflare = isObj(profile.cloudflare) ? profile.cloudflare : {};
  const payloadAccessControl = isObj(profile.payloadAccessControl) ? profile.payloadAccessControl : {};
  return {
    kind: 'worker_role',
    role: trim(
      payloadAccessControl.role ||
      payloadAccessControl.workerRole ||
      payloadAccessControl.roleName ||
      cloudflare.role ||
      cloudflare.workerRole ||
      config.storageRoleGate ||
      config.workerRoleGate ||
          'admin',
    ) || 'admin',
  };
};

const authorizeWorkerRoleAccess = ({ config, requesterAddress, baseHeaders, deps }) => {
  const roleAccess = evaluateWorkerRoleCondition({
    condition: resolveBareRoleGateCondition(config),
    config,
    requesterAddress,
    deps,
  });
  if (!roleAccess.ok) {
    return {
      ok: false,
      response: responseJson(deps, {
        error: 'Access denied: worker role gate failed.',
        reason: roleAccess.reason || 'worker_role_denied',
      }, roleAccess.reason === 'missing_principal' ? 401 : 403, baseHeaders),
    };
  }
  return {
    ok: true,
    conditionMatched: {
      source: 'gate_fallback',
      ...(roleAccess.matchedCondition || resolveBareRoleGateCondition(config)),
    },
  };
};

const hasPrivateResponsePolicy = ({ config, resource }) => {
  const profile = config?.sessionModeProfile;
  return trim(resource) === 'responses' && profile?.authority?.mode === 'worker_canonical' &&
    !!profile?.results?.visibility && profile.results.visibility !== 'public_full_if_storage_public';
};

const admittedByReadInvite = (matched) =>
  [matched?.condition, ...(Array.isArray(matched?.conditions) ? matched.conditions : [])].some((condition) => condition?.readInvite === true);

const membersSeeAllResponses = (config) => config?.sessionModeProfile?.results?.visibility === 'session_member_full';

const canReadPrivateResponse = ({ config, resource, metadata, requesterAddress, authScopes, operation, deps }) => {
  if (operation === 'upload' || !hasPrivateResponsePolicy({ config, resource })) return true;

  const scopes = isObj(authScopes) ? authScopes : {};
  const address = normalizeAddress(requesterAddress);
  if (address && resolveSessionAdminAddresses(config, { agentKey: agentKeyIn(deps) }).has(address)) return true;

  // A participant's route scope permits submission, not reading everyone else's
  // answers, unless the session shows every answer to its members. List
  // preflight permits scanning; each row still requires its owner or a member.
  // Either way the session gate is checked after this.
  if (!address || (scopes.storage !== true && scopes.arweave !== true)) return false;
  if (operation === 'list' || membersSeeAllResponses(config)) return true;
  return !!trim(metadata?.responder) && normalizeAddress(metadata.responder) === address;
};

const authorizeCloudflareStorageAccess = async ({
  env,
  config,
  slug,
  resource,
  requesterAddress,
  authScopes,
  metadata,
  operation = 'read',
  baseHeaders,
  deps,
}) => {
  if (!isStorageResource(resource)) {
    return { ok: false, response: responseJson(deps, { error: 'Invalid storage resource.' }, 400, baseHeaders) };
  }
  const privateResponseRefusal = () => ({
    ok: false,
    response: responseJson(deps, {
      error: membersSeeAllResponses(config)
        ? 'Access denied: answers are visible to signed-in session members.'
        : 'Access denied: individual response access requires its author or a session admin.',
      reason: 'private_response_owner_required',
    }, 403, baseHeaders),
  });
  // Someone signed out with a group read invite reads answers as a member
  // would where members see every answer, and only if the invite is what the
  // session gate admits them by.
  const asInvitee = !normalizeAddress(requesterAddress) && !!deps?.[STORAGE_GROUP_READ_INVITE] &&
    membersSeeAllResponses(config) && hasPrivateResponsePolicy({ config, resource });
  if (!asInvitee && !canReadPrivateResponse({ config, resource, metadata, requesterAddress, authScopes, operation, deps })) {
    return privateResponseRefusal();
  }
  // Payload restrictions are additional to the session gate, never a replacement.
  const args = { env, config, slug, resource, requesterAddress, authScopes, baseHeaders, deps };
  const sessionAccess = await sessionGateOnce(args);
  if (sessionAccess.ok && asInvitee && !admittedByReadInvite(sessionAccess.conditionMatched)) return privateResponseRefusal();
  if (!sessionAccess.ok || !metadata) return sessionAccess;
  const groups = resolveGroupGateIds({ metadata, access: {} });
  if (groups.length) {
    const groupAccess = await authorizeWorkerGroupAccess({ ...args, groupIds: groups });
    if (!groupAccess.ok) return groupAccess;
  }
  const payloadConditions = normalizeAccessConditionDocument(metadata.accessConditions || metadata.envelope?.accessConditions);
  if (!payloadConditions?.conditions?.length ||
      JSON.stringify(payloadConditions) === JSON.stringify(resolvePayloadAccessControl(config).conditions)) return sessionAccess;
  // The row's own rule, which its uploader wrote: a list tells it apart from the session's gate.
  const ownAccess = await authorizeCloudflareStorageGate({ ...args, metadata });
  return ownAccess.ok ? ownAccess : { ...ownAccess, ownRule: true };
};

// The session's own gate depends only on the reader, the config and the
// resource, all fixed for one request, so a list or batch asks it once, not
// per item (an SBT gate is a chain read). Only a yes is kept: each refusal
// builds its own response, whose body its item reads.
const sessionGateOnce = async (args) => {
  const memo = args.deps?.[STORAGE_SESSION_GATE_YES];
  if (!memo) return authorizeCloudflareStorageGate(args);
  const shared = memo.get(args.resource);
  if (shared) {
    const result = await shared;
    if (result.ok) return result;
  }
  const own = authorizeCloudflareStorageGate(args);
  if (!shared) memo.set(args.resource, own);
  const result = await own;
  if (!result.ok && memo.get(args.resource) === own) memo.delete(args.resource);
  return result;
};

const authorizeCloudflareStorageGate = async ({
  env,
  config,
  slug,
  resource,
  requesterAddress,
  authScopes,
  metadata,
  baseHeaders,
  deps,
}) => {
  const access = resolvePayloadAccessControl(config);
  const payloadConditions = resolvePayloadAccessConditions({ metadata, access });
  if (payloadConditions.document) {
    const conditionResult = await evaluateAccessConditionDocument({
      document: payloadConditions.document,
      source: payloadConditions.source,
      env,
      slug,
      config,
      requesterAddress,
      authScopes,
      deps,
    });
    if (conditionResult.ok) {
      return {
        ok: true,
        mode: access.mode,
        payloadAccessControl: access,
        conditionMatched: conditionResult.conditionMatched,
      };
    }
    // A rule naming Worker groups says whether an invite was missing or didn't hold.
    const namesGroup = payloadConditions.document.conditions.some((condition) => condition.kind === 'worker_group');
    const reason = !namesGroup || conditionResult.outcome === 'unavailable' ? conditionResult.reason
      : deps?.[STORAGE_GROUP_READ_INVITE] ? PRIVATE_SESSION_INVITE_INVALID : PRIVATE_SESSION_INVITE_REQUIRED;
    return {
      ok: false,
      // An SBT rule the chain can't answer, as opposed to a membership outage.
      ...(conditionResult.outcome === 'unavailable' && conditionResult.condition?.kind === 'sbt_onchain' ? { chainUnavailable: true } : {}),
      response: responseJson(deps, {
        error: 'Access denied: Cloudflare storage conditions failed.',
        reason,
        ...(conditionResult.outcome === 'unavailable' ? { retryable: true } : {}),
      }, conditionResult.status || 403, baseHeaders),
    };
  }
  if (access.encryption === PAYLOAD_ENCRYPTION_MODES.LIT) {
    return { ok: true, mode: access.mode, payloadAccessControl: access };
  }
  if (access.gate === PAYLOAD_ACCESS_GATES.NONE) {
    return { ok: true, mode: access.mode, payloadAccessControl: access };
  }
  if (access.gate === PAYLOAD_ACCESS_GATES.GROUP_GATE) {
    const groupAccess = await authorizeWorkerGroupAccess({
      env,
      slug,
      config,
      groupIds: resolveGroupGateIds({ metadata, access }),
      requesterAddress,
      baseHeaders,
      deps,
    });
    if (!groupAccess.ok) return groupAccess;
    return {
      ok: true,
      mode: access.mode,
      payloadAccessControl: access,
      conditionMatched: groupAccess.conditionMatched,
    };
  }
  if (access.gate === PAYLOAD_ACCESS_GATES.ROLE_GATE) {
    const roleAccess = authorizeWorkerRoleAccess({
      config,
      requesterAddress,
      baseHeaders,
      deps,
    });
    if (!roleAccess.ok) return roleAccess;
    return {
      ok: true,
      mode: access.mode,
      payloadAccessControl: access,
      conditionMatched: roleAccess.conditionMatched,
    };
  }
  if (access.gate !== PAYLOAD_ACCESS_GATES.SBT_GATE) {
    return {
      ok: false,
      response: responseJson(deps, { error: 'Access denied: unsupported Cloudflare storage gate.' }, 403, baseHeaders),
    };
  }
  const address = trim(requesterAddress);
  if (!address) {
    return {
      ok: false,
      response: responseJson(deps, { error: 'Missing requester address for worker SBT gate.' }, 401, baseHeaders),
    };
  }
  const gateRead = await readStorageGate({ config, slug, resource, deps });
  if (!gateRead.ok || !gateRead.gate) {
    return {
      ok: false,
      response: responseJson(deps, { error: gateRead.error || 'Cloudflare worker SBT gate unavailable.' }, gateRead.status || 403, baseHeaders),
    };
  }
  const gate = gateRead.gate;
  if (!gate.sbtAddresses.length) {
    return {
      ok: true,
      mode: access.mode,
      payloadAccessControl: access,
      gateKey: gateRead.resourceKey,
      conditionMatched: { source: 'gate_fallback', kind: 'sbt_onchain', resourceKey: gateRead.resourceKey, emptyGate: true },
    };
  }
  if (!gate.chainId) {
    return {
      ok: false,
      response: responseJson(deps, {
        error: 'Invalid chain ID for Cloudflare worker SBT gate.',
        reason: 'invalid_sbt_gate_chain',
      }, 403, baseHeaders),
    };
  }
  let gateConfig = config;
  try {
    gateConfig = await resolveStorageGateRuntimeConfig({ config, deps });
  } catch {
    return {
      ok: false,
      response: responseJson(deps, {
        error: 'Cloudflare worker SBT gate RPC credentials unavailable.',
        reason: 'sbt_rpc_secret_unavailable',
      }, 403, baseHeaders),
    };
  }
  const rpcUrls = typeof deps?.resolveRpcUrlListForGate === 'function'
    ? deps.resolveRpcUrlListForGate(gateConfig, gate.chainId)
    : [];
  if (!rpcUrls.length || typeof deps?.checkSbtGate !== 'function') {
    return {
      ok: false,
      response: responseJson(deps, { error: 'Missing RPC URL for Cloudflare worker SBT gate.' }, 403, baseHeaders),
    };
  }
  for (const rpcUrl of rpcUrls) {
    const ok = await deps.checkSbtGate({
      sbtAddresses: gate.sbtAddresses,
      address,
      rpcUrl,
      mode: gate.mode,
      chainId: gate.chainId,
      rpcUrlIsPrivate: isSessionSecretRpcUrlForGateRuntime({
        config: gateConfig,
        gateChainId: gate.chainId,
        rpcUrl,
      }),
      chainAttestationCache: deps?.[STORAGE_RPC_CHAIN_ATTESTATION_CACHE],
    });
    if (ok) {
      return {
        ok: true,
        mode: access.mode,
        payloadAccessControl: access,
        gateKey: gateRead.resourceKey,
        conditionMatched: { source: 'gate_fallback', kind: 'sbt_onchain', resourceKey: gateRead.resourceKey },
      };
    }
  }
  return {
    ok: false,
    response: responseJson(deps, { error: 'Access denied: Cloudflare worker SBT gate failed.' }, 403, baseHeaders),
  };
};


export const authorizeCloudflareStorageResourceRead = async ({
  env,
  config,
  slug,
  resource = 'generatedArtifacts',
  aggregateOnly = false,
  requesterAddress = '',
  authScopes,
  baseHeaders,
  deps,
} = {}) => authorizeCloudflareStorageAccess({
  env,
  config,
  slug,
  resource,
  requesterAddress,
  authScopes,
  // Group summaries use the same session and response gates as listing. Individual
  // payload reads still require ownership and never take this path.
  operation: aggregateOnly && resource === 'responses' &&
    config?.sessionModeProfile?.results?.visibility === 'session_member_aggregate' ? 'list' : 'read',
  metadata: { resource },
  baseHeaders,
  deps: createStorageRouteGateDeps({ config, env, slug, deps }),
});

// One person's checks within one request, sharing their group and chain
// lookups: whether an access-condition document admits them, whether they
// may read a stored row, as a list or read of it would decide, and whether
// the session's own gate admits them, as a read of its questions would.
export const createRequesterAccessChecks = ({ env, config, slug, requesterAddress = '', authScopes, deps } = {}) => {
  const gateDeps = createStorageRouteGateDeps({ config, env, slug, deps });
  return {
    sessionGate: async () => {
      const result = await authorizeCloudflareStorageAccess({
        env, config, slug, resource: 'questions', requesterAddress, authScopes, metadata: { resource: 'questions' }, deps: gateDeps,
      });
      // A gate that couldn't be checked just now is told apart from one that refused.
      return { ok: result.ok === true, unavailable: result.ok !== true && (result.chainUnavailable === true || result.response?.status >= 500) };
    },
    admits: (document) => evaluateAccessConditionDocument({
      document, source: 'request', env, slug, config, requesterAddress, authScopes, deps: gateDeps,
    }),
    canRead: async (metadata) => (await authorizeCloudflareStorageAccess({
      env, config, slug, resource: trim(metadata?.resource) || 'docsContext', requesterAddress, authScopes, metadata, deps: gateDeps,
    })).ok === true,
  };
};

const enforceCloudflareUploadPolicy = async ({ env, config, slug, payload, requesterAddress, baseHeaders, deps }) => {
  const policy = payload?.uploadPolicy;
  if (!policy?.mode) return { ok: true };
  if (policy.mode === 'group_allowlist') {
    const groupIds = normalizeGroupIdList([...policy.groupIds, ...normalizeGroupIdList(payload?.groupIds)]);
    const groupAccess = await authorizeWorkerGroupAccess({
      env,
      slug,
      config,
      groupIds,
      requesterAddress,
      baseHeaders,
      deps,
    });
    if (!groupAccess.ok) return groupAccess;
    return { ok: true, conditionMatched: groupAccess.conditionMatched, groupIds };
  }
  if (policy.mode === 'sbt_allowlist') {
    const address = normalizeAddress(requesterAddress);
    if (!address) {
      return {
        ok: false,
        response: responseJson(deps, { error: 'Missing requester address for SBT upload policy.' }, 401, baseHeaders),
      };
    }
    if (!policy.sbtAddresses.length) {
      return {
        ok: false,
        response: responseJson(deps, { error: 'Invalid SBT upload policy.', reason: 'missing_sbt_upload_policy_contract' }, 400, baseHeaders),
      };
    }
    const chainId = policy.chainId || null;
    if (!chainId) {
      return {
        ok: false,
        response: responseJson(deps, {
          error: 'Invalid SBT upload policy chain ID.',
          reason: 'invalid_sbt_upload_policy_chain',
        }, 400, baseHeaders),
      };
    }
    let gateConfig = config;
    try {
      gateConfig = await resolveStorageGateRuntimeConfig({ config, deps });
    } catch {
      return {
        ok: false,
        response: responseJson(deps, {
          error: 'SBT upload policy RPC credentials unavailable.',
          reason: 'sbt_rpc_secret_unavailable',
        }, 403, baseHeaders),
      };
    }
    const rpcUrls = typeof deps?.resolveRpcUrlListForGate === 'function'
      ? deps.resolveRpcUrlListForGate(gateConfig, chainId)
      : [];
    if (!rpcUrls.length || typeof deps?.checkSbtGate !== 'function') {
      return {
        ok: false,
        response: responseJson(deps, { error: 'Missing RPC URL for SBT upload policy.', reason: 'missing_sbt_rpc' }, 403, baseHeaders),
      };
    }
    for (const rpcUrl of rpcUrls) {
      const ok = await deps.checkSbtGate({
        sbtAddresses: policy.sbtAddresses,
        address,
        rpcUrl,
        mode: policy.anyOrAll,
        chainId,
        rpcUrlIsPrivate: isSessionSecretRpcUrlForGateRuntime({
          config: gateConfig,
          gateChainId: chainId,
          rpcUrl,
        }),
        chainAttestationCache: deps?.[STORAGE_RPC_CHAIN_ATTESTATION_CACHE],
      });
      if (ok) return { ok: true };
    }
    return {
      ok: false,
      response: responseJson(deps, { error: 'Access denied: SBT upload policy failed.', reason: 'sbt_upload_policy_denied' }, 403, baseHeaders),
    };
  }
  return {
    ok: false,
    response: responseJson(deps, { error: 'Unsupported upload policy.', reason: 'unsupported_upload_policy' }, 400, baseHeaders),
  };
};

const responseJson = (deps, body, status, headers) => deps?.json?.(body, status, headers) || new Response(JSON.stringify(body), { status, headers });

const attachStorageGateRuntimeRpc = async ({ config, env, slug, deps }) => {
  if (
    !canUseSessionSecretRpcForGateRuntime(config) ||
    typeof deps?.getSessionSecrets !== 'function'
  ) {
    return config;
  }
  const secrets = (await deps.getSessionSecrets(env, slug)) || {};
  return attachSessionSecretRpcForGateRuntime({ config, secrets });
};

const resolveStorageGateRuntimeConfig = async ({ config, deps }) => {
  const resolver = deps?.[RESOLVE_STORAGE_GATE_RUNTIME_CONFIG];
  return typeof resolver === 'function' ? resolver() : config;
};

const createStorageRouteGateDeps = ({ config, env, slug, deps }) => {
  let runtimeConfigPromise = null;
  const routeDeps = { ...(deps || {}), [STORAGE_GROUP_MEMBERSHIP_CACHE]: new Map(), [STORAGE_SESSION_GATE_YES]: new Map() };
  Object.defineProperty(routeDeps, RESOLVE_STORAGE_GATE_RUNTIME_CONFIG, {
    configurable: false,
    enumerable: false,
    writable: false,
    value: () => {
      if (!runtimeConfigPromise) {
        runtimeConfigPromise = attachStorageGateRuntimeRpc({ config, env, slug, deps: routeDeps });
      }
      return runtimeConfigPromise;
    },
  });
  Object.defineProperty(routeDeps, STORAGE_RPC_CHAIN_ATTESTATION_CACHE, {
    configurable: false,
    enumerable: false,
    writable: false,
    value: new Map(),
  });
  return routeDeps;
};

const parseArweaveUploadResponse = async (response) => {
  let body = {};
  try { body = await response.clone().json(); } catch { body = {}; }
  const id = trim(body.id || body.txId || body.arweaveTxId || body.url || body.arweaveUrl);
  return { body, id };
};

const handleArweaveStorageUpload = async ({ request, env, config, slug, uploaderAddress, backend, payload, baseHeaders, deps }) => {
  const secrets = (await deps?.getSessionSecrets?.(env, slug)) || {};
  const response = await deps?.arweaveUpload?.({
    request,
    env,
    secrets,
    baseHeaders,
    config,
    slug,
    uploaderAddress,
  });
  if (!response?.ok) return response;
  const parsed = await parseArweaveUploadResponse(response);
  if (!parsed.id) return responseJson(deps, { error: 'Storage upload succeeded but no id was returned.' }, 502, baseHeaders);
  const compatible = attachStorageRefCompatibilityFields({
    backend,
    arweaveTxId: parsed.id,
    contentType: payload?.contentType,
    resource: payload?.resource,
    gate: payload?.gate,
    encrypted: backend === STORAGE_BACKENDS.LIT_ARWEAVE,
  });
  return responseJson(deps, {
    id: parsed.id,
    ...compatible,
  }, 200, baseHeaders);
};

// Called only inside the session config serialization boundary. The external
// payload write stays outside it; permanent publication uses current authority.
// Context publishes only while its uploader may still add it.
const repeatedQuestion = async ({ index, slug, questionId }) =>
  questionContentExists(questionId, await isStorageResourceHidden({ index, slug, resource: 'questions', resourceId: questionId }));

export const publishCloudflareOwnedStorageMetadata = async ({ env, config, slug, actor, metadata, createOwner, questionContent = '', recentClaims = null }) => {
  const uploader = normalizeAddress(actor);
  const resource = metadata?.resource;
  const admins = resolveSessionAdminAddresses(config);
  const isAdmin = admins.has(uploader);
  const context = metadata?.contextSource === true && resource === 'docsContext';
  // An admin's refresh of a link keeps the adder the context route recorded.
  const adder = context && isAdmin && metadata.contextOrigin === 'worker' ? normalizeAddress(metadata.uploader) : uploader;
  if (!(context ? isAdmin || participantsMayAddContext(config) : isOwnedStorageResource(resource) && isStorageResourceId(metadata?.resourceId)) ||
    !isSafeCloudflareStorageRefId(metadata?.id) || !uploader || !adder || metadata.uploader !== adder ||
    metadata.uploadAuthority !== (admins.has(adder) ? 'admin' : 'author')) {
    throw Object.assign(new Error(SUPERSEDED_AUTHORITY_ERROR), { status: 409 });
  }
  const index = getStorageIndexBinding(env);
  if (typeof index?.get !== 'function' || typeof index?.put !== 'function') throw new Error('Cloudflare storage index binding not configured.');
  const owner = context ? null : await readStorageResourceOwner({ index, slug, resource, resourceId: metadata.resourceId });
  if (owner && normalizeAddress(owner.uploader) !== uploader && metadata.uploadAuthority !== 'admin') {
    throw Object.assign(new Error('This id already belongs to another author.'), { status: 409 });
  }
  // In a session with random question ids, a new question claims its content:
  // a second question that says the same is refused here, one publication at a time.
  const claimsContent = createOwner && !owner && resource === 'questions' && isQuestionHash(questionContent) && usesRandomQuestionIds(config);
  if (claimsContent) {
    // An id that claimed other content moments ago is a stored question being
    // reworded, though its owner record does not show yet.
    const justClaimed = await recentClaims?.claimOf(metadata.resourceId);
    if (justClaimed && justClaimed !== questionContent) throw Object.assign(new Error(questionContentChanged().error), questionContentChanged());
    const claimedBy = (await recentClaims?.read(questionContent)) || await readQuestionContentClaim({ index, slug, contentHash: questionContent });
    if (claimedBy && claimedBy !== metadata.resourceId) {
      const exists = await repeatedQuestion({ index, slug, questionId: claimedBy });
      throw Object.assign(new Error(exists.error), { status: 409, ...exists });
    }
  }
  // Reserve the id before publishing: a failure between the two writes then
  // leaves its author free to retry, never a row someone else can claim.
  if (createOwner && !owner) {
    await writeStorageResourceOwner({ index, slug, resource, resourceId: metadata.resourceId,
      uploader, storageRefId: metadata.id, createdAt: metadata.createdAt, contentHash: claimsContent ? questionContent : '' });
  }
  await index.put(buildIndexKey({ slug, resource, id: metadata.id }), JSON.stringify(metadata), storageIndexPutOptions(metadata));
  // Claimed last, so a claim always names a question that was published.
  if (claimsContent) {
    await recentClaims?.write(questionContent, metadata.resourceId);
    await writeQuestionContentClaim({ index, slug, contentHash: questionContent, questionId: metadata.resourceId, createdAt: metadata.createdAt });
  }
};

const RESPONSE_ROWS_PER_QUESTION = 5;
const AUTOMATIC_ANALYSIS_MODES = new Set(['automatic', 'both']);

// Agents pass one object per request as answersChecked, which keeps the count.
const countQuestionsOnce = async (memo, count) => {
  if (!isObj(memo)) return count();
  memo.questionCount ??= await count();
  return memo.questionCount;
};

// For metadata-only paging the Agent reader needs a known public rank,
// a valid prompt and an exact id/session match. Older or mixed catalogs
// still go through full reads, as do any unrecognized question shapes.
const plainQuestionForIndex = (question, resourceId, slug) => {
  const prompt = question?.questionText || question?.prompt;
  return !!resourceId && question?.id === resourceId && (!question.questionId || question.questionId === resourceId) &&
    (!question.sessionSlug || question.sessionSlug === slug) && !question.session &&
    typeof prompt === 'string' && !!trim(prompt) && !question.payloadUnavailable && !question.locked &&
    !question.accessMode && (!question.visibility || question.visibility === 'public') &&
    (question.tags === undefined || (Array.isArray(question.tags) && question.tags.every(tag => typeof tag === 'string')));
};

const handleCloudflareUpload = async ({ env, config, slug, uploaderAddress, authScopes, expectedAuthority, payload, parsedPayload = null, answersChecked = false, hostedAnswerAtMs, resourceId = '', baseHeaders, deps }) => {
  const r2 = getStorageR2Binding(env);
  const index = getStorageIndexBinding(env);
  const canWriteR2 = !!r2 && typeof r2.put === 'function';
  const canWriteKvPayload = !!index && typeof index.put === 'function';
  const canUseR2Index = canWriteKvPayload && typeof index.get === 'function';
  if (!canWriteR2 && !canWriteKvPayload) {
    return responseJson(deps, { error: 'Cloudflare storage binding not configured.' }, 501, baseHeaders);
  }
  if (canWriteR2 && !canUseR2Index) {
    return responseJson(deps, { error: 'Cloudflare R2 storage requires an index KV binding.' }, 501, baseHeaders);
  }
  const tags = payload.tags || [];
  if (tags.length > STORAGE_METADATA_TAG_LIMITS.count || tags.some((tag) =>
    tag.name.length > STORAGE_METADATA_TAG_LIMITS.nameChars || tag.value.length > STORAGE_METADATA_TAG_LIMITS.valueChars)) {
    return responseJson(deps, { error: `Upload tags exceed metadata limits: at most ${STORAGE_METADATA_TAG_LIMITS.count} tags, ${STORAGE_METADATA_TAG_LIMITS.nameChars}-character names and ${STORAGE_METADATA_TAG_LIMITS.valueChars}-character values.` }, 413, baseHeaders);
  }
  const access = await authorizeCloudflareStorageAccess({
    env,
    config,
    slug,
    resource: payload.resource,
    operation: 'upload',
    requesterAddress: uploaderAddress,
    authScopes,
    metadata: null,
    baseHeaders,
    deps,
  });
  if (!access.ok) return access.response;
  const uploadPolicy = await enforceCloudflareUploadPolicy({
    env,
    config,
    slug,
    payload,
    requesterAddress: uploaderAddress,
    baseHeaders,
    deps,
  });
  if (!uploadPolicy.ok) return uploadPolicy.response;
  const payloadAccess = resolvePayloadAccessControl(config);
  if (payloadAccess.encryption === PAYLOAD_ENCRYPTION_MODES.LIT && payload.payloadEncrypted !== true) {
    return responseJson(deps, { error: 'Cloudflare lit_encrypted storage requires payloadEncrypted=true.' }, 400, baseHeaders);
  }
  const resource = trim(payload.resource) || 'docsContext';
  const uploader = normalizeAddress(uploaderAddress);
  // Readable answers must name a question the session has, with a value it accepts.
  // Only a Worker-canonical session keeps its question list here; others read it from chain or Arweave.
  // Agents check each answer against the question they read before uploading it.
  // Only a Lit session's answers may be unreadable here; they still count toward the row limit.
  const canonicalAnswers = resource === 'responses' && isWorkerCanonicalSessionConfig(config);
  if (canonicalAnswers && !parsedPayload && payloadAccess.encryption !== PAYLOAD_ENCRYPTION_MODES.LIT) {
    return responseJson(deps, {
      error: 'This session needs answers its Worker can read. Reload the session and try again.',
      reason: 'response_unreadable',
    }, 422, baseHeaders);
  }
  const answerCheck = !canonicalAnswers ? null
    : parsedPayload && !answersChecked ? await checkUploadedAnswers({ env, config, index, slug, payload: parsedPayload, deps })
      : { ok: true, questionCount: await countQuestionsOnce(answersChecked, () => countSessionQuestions({ env, config, index, slug })) };
  if (answerCheck && !answerCheck.ok) {
    return responseJson(deps, { error: answerCheck.error, reason: answerCheck.reason }, answerCheck.status, baseHeaders);
  }
  const owned = isOwnedStorageResource(resource);
  const admins = resolveSessionAdminAddresses(config, { agentKey: agentKeyIn(deps) });
  const uploaderIsAdmin = owned && admins.has(uploader);
  const contextUploaderIsAdmin = admins.has(uploader);
  const contextCheck = resource === 'docsContext'
    ? checkContextSourceUpload({
      payload,
      config,
      uploader,
      isAdmin: contextUploaderIsAdmin,
      litEncrypted: payloadAccess.encryption === PAYLOAD_ENCRYPTION_MODES.LIT,
    })
    : { ok: true, role: '' };
  if (!contextCheck.ok) {
    return responseJson(deps, { error: contextCheck.error, reason: contextCheck.reason }, contextCheck.status, baseHeaders);
  }
  // Only the context route names an item's adder: a refreshed link stays its first adder's.
  const contextAdder = (payload.contextOrigin === 'worker' && normalizeAddress(payload.contextUploader)) || uploader;
  let owner = null;
  let hidden = false;
  if (owned) {
    if (!isStorageResourceId(resourceId)) {
      return responseJson(deps, { error: `Invalid ${resource} payload: missing id.` }, 400, baseHeaders);
    }
    if (typeof index?.get !== 'function') {
      return responseJson(deps, { error: 'Cloudflare storage index binding not configured.' }, 501, baseHeaders);
    }
    // Only the id's first author or a session admin may upload it again;
    // anyone else would be rewriting a question or survey people answered.
    owner = await readStorageResourceOwner({ index, slug, resource, resourceId });
    if (!owner && !uploaderIsAdmin) {
      const legacy = await resolveLegacyStorageOwner({ env, config, slug, resource, resourceId, deps });
      if (!legacy.ok) return responseJson(deps, { error: legacy.error }, legacy.status || 503, baseHeaders);
      owner = legacy.owner;
    }
    if (owner && normalizeAddress(owner.uploader) !== uploader && !uploaderIsAdmin) {
      const noun = resource === 'questions' ? 'question' : 'survey';
      return responseJson(deps, {
        error: owner.uploader === LEGACY_STORAGE_OWNER
          ? `This ${noun} id was stored before authors were recorded, so only a session admin can upload it again.`
          : `This ${noun} id already belongs to another author. Only its first author or a session admin can upload it again.`,
        reason: 'storage_resource_id_owned',
      }, 409, baseHeaders);
    }
    hidden = await isStorageResourceHidden({ index, slug, resource, resourceId });
    // A hidden id stays hidden: only an admin can upload it again, and that
    // upload starts hidden too.
    if (hidden && !uploaderIsAdmin) {
      return responseJson(deps, {
        error: `A session admin hid this ${resource === 'questions' ? 'question' : 'survey'} id, so it cannot be uploaded again.`,
        reason: 'storage_resource_id_hidden',
      }, 409, baseHeaders);
    }
  }
  // A session with random question ids tells a repeated question by its content
  // hash. Only a new question claims one, and only where the whole session may
  // read it: a refusal would otherwise confirm a guess at wording kept to a group.
  let questionContent = '';
  if (resource === 'questions' && usesRandomQuestionIds(config)) {
    const content = checkQuestionContent({ question: parsedPayload, resourceId, firstContentHash: owner?.contentHash });
    if (!content.ok) return responseJson(deps, { error: content.error, reason: content.reason }, content.status, baseHeaders);
    const keptToSome = normalizeGroupIdList(payload.groupIds).length || normalizeGroupIdList(uploadPolicy.groupIds).length ||
      payload.accessConditions?.conditions?.length;
    if (!owner && uploader && content.contentHash && !keptToSome) {
      questionContent = content.contentHash;
      const claimedBy = await readQuestionContentClaim({ index, slug, contentHash: questionContent });
      if (claimedBy && claimedBy !== resourceId) return responseJson(deps, await repeatedQuestion({ index, slug, questionId: claimedBy }), 409, baseHeaders);
    }
  }

  // Only sessions that run AI Views automatically queue a run per answer: the
  // queue lives in the session's one coordinator, on every request's path.
  const enqueueResponseAnalysis = async (id, metadata, bytesToStore) => {
    if (resource !== 'responses') return;
    if (!AUTOMATIC_ANALYSIS_MODES.has(normalizeResultsAnalysisSettings(config?.resultsAnalysis).generationMode)) return;
    const enqueueAutomatic = deps?.enqueueResultsAnalysisAutoJob;
    if (typeof enqueueAutomatic === 'function') {
      let committedPayload = null;
      try { committedPayload = JSON.parse(decoder.decode(bytesToStore || new Uint8Array())); } catch { committedPayload = null; }
      const committedResponses = committedPayload && typeof committedPayload === 'object'
        ? [{ metadata, payload: committedPayload }]
        : [];
      await enqueueAutomatic({
        env,
        slug,
        config,
        job: {
          slug,
          requestId: `auto-upload:${id}`,
          committedResponses,
        },
      }).catch((error) => {
        deps?.log?.warn?.('[results-analysis] auto enqueue failed', { slug, error: error?.message || String(error || '') });
      });
    }
  };

  let id = '';
  try {
    id = buildCloudflareStorageId({
      randomBytes: deps?.randomBytes,
      getRandomValues: deps?.getRandomValues,
    });
  } catch {
    return responseJson(deps, { error: 'Secure randomness is required for Cloudflare storage references.' }, 500, baseHeaders);
  }
  if (!isSafeCloudflareStorageRefId(id)) {
    return responseJson(deps, { error: 'Failed to create safe Cloudflare storage reference.' }, 500, baseHeaders);
  }
  // A hosted Agent submission was already ordered by the coordinator. This
  // internal argument never comes from the uploader's JSON or headers.
  const orderedAnswer = resource === 'responses' && answersChecked && Number.isSafeInteger(hostedAnswerAtMs);
  let createdAt = new Date(orderedAnswer ? hostedAnswerAtMs : deps?.now?.() || Date.now()).toISOString();
  const prepareStorageWrite = async (id, createdAt) => {
    const objectKey = buildObjectKey({ slug, id });
    const storageLayer = canWriteR2 ? 'r2' : 'kv';
    let bytesToStore = payload.bytes || new Uint8Array();
    let envelope = null;
    let accessConditions = payload.accessConditions || null;
    let conditionRef = accessConditions?.conditions?.length ? 'payload' : 'gate_fallback';
    if (!accessConditions?.conditions?.length && payloadAccess.conditions?.conditions?.length) {
      accessConditions = payloadAccess.conditions;
      conditionRef = 'session';
    }
    if (payloadAccess.encryption === PAYLOAD_ENCRYPTION_MODES.WORKER_ENVELOPE) {
      try {
        const encrypted = await encryptPayloadWithStorageEnvelope({
          env,
          config,
          slug,
          payloadId: id,
          plaintextBytes: bytesToStore,
          contentType: payload.contentType,
          accessConditions,
          conditionRef,
          deps,
        });
        bytesToStore = encrypted.ciphertextBytes;
        envelope = encrypted.envelope;
      } catch (error) {
        return { response: responseJson(deps, { error: error?.message || 'Cloudflare worker envelope encryption failed.' }, 500, baseHeaders) };
      }
    }
    // Readers must be in one of the stored groups, so adding the session's
    // groups to a payload's own would let every session member read it.
    const ownGroupIds = normalizeGroupIdList([
      ...normalizeGroupIdList(payload.groupIds),
      ...normalizeGroupIdList(uploadPolicy.groupIds),
    ]);
    const effectiveGroupIds = ownGroupIds.length ? ownGroupIds : normalizeGroupIdList(payloadAccess.groupIds);
    const metadata = {
      id,
      backend: STORAGE_BACKENDS.CLOUDFLARE,
      resource,
      contentType: trim(payload.contentType) || 'application/octet-stream',
      encrypted: payload.payloadEncrypted === true || payloadAccess.encryption === PAYLOAD_ENCRYPTION_MODES.WORKER_ENVELOPE,
      gate: trim(payload.gate),
      tags: payload.tags,
      groupIds: effectiveGroupIds,
      uploadPolicy: payload.uploadPolicy?.mode ? payload.uploadPolicy : undefined,
      size: bytesToStore?.length || 0,
      createdAt,
      ...(resource === 'responses' && trim(uploaderAddress)
        ? { responder: trim(uploaderAddress).toLowerCase() }
        : {}),
      // Authorship and precedence are server-authored; payload fields cannot grant
      // admin correction authority, and later role changes cannot withdraw it.
      ...(owned ? { resourceId, uploadAuthority: uploaderIsAdmin ? 'admin' : 'author', ...(uploader ? { uploader } : {}), ...(hidden ? { hidden: true } : {}) } : {}),
      // Server-authored: only an upload the policy passed with a context role is context.
      ...(contextCheck.role ? {
        contextSource: true,
        uploadAuthority: admins.has(contextAdder) ? 'admin' : 'author',
        uploader: contextAdder,
        ...(payload.contextOrigin === 'worker' ? { contextOrigin: 'worker' } : {}),
      } : {}),
      payloadAccessMode: payloadAccess.mode,
      payloadAccessControl: {
        gate: payloadAccess.gate,
        encryption: payloadAccess.encryption,
        ...(effectiveGroupIds.length ? { groupIds: effectiveGroupIds } : {}),
      },
      ...(accessConditions?.conditions?.length ? { accessConditions } : {}),
      ...(envelope ? { envelope } : {}),
      storageLayer,
      ...(resource === 'questions' && plainQuestionForIndex(parsedPayload, resourceId, slug) &&
        payloadAccess.gate === PAYLOAD_ACCESS_GATES.NONE && payloadAccess.encryption === PAYLOAD_ENCRYPTION_MODES.NONE && !payload.payloadEncrypted &&
        !accessConditions?.conditions?.length && !effectiveGroupIds.length ? { plainQuestion: true } : {}),
      // A readable answer says which question it answers, for its list entry.
      ...(resource === 'responses' && trim(uploaderAddress) && payload.payloadEncrypted !== true &&
        payloadAccess.encryption !== PAYLOAD_ENCRYPTION_MODES.WORKER_ENVELOPE
        ? answerVersionStamp({ payload: parsedPayload, slug, config }) : {}),
    };
    assertNoCloudflarePrivateMaterial({
      id,
      backend: metadata.backend,
      resource,
      contentType: metadata.contentType,
      gate: metadata.gate,
      createdAt,
      payloadAccessMode: payloadAccess.mode,
      payloadAccessControl: metadata.payloadAccessControl,
    });

    const serializedMetadata = JSON.stringify(metadata);
    if (jsonByteLength(serializedMetadata) > MAX_STORAGE_METADATA_BYTES) {
      return { response: responseJson(deps, { error: `Upload metadata exceeds ${MAX_STORAGE_METADATA_BYTES} bytes.` }, 413, baseHeaders) };
    }
    const serializedKvPayload = canWriteR2
      ? ''
      : JSON.stringify({
          metadata,
          payloadBase64url: bytesToBase64url(bytesToStore || new Uint8Array()),
        });
    const kvValueFailure = (
      (!canWriteR2 && rejectKvValueOverLimit({ serializedValue: serializedKvPayload, deps })) ||
      (index && rejectKvValueOverLimit({ serializedValue: serializedMetadata, deps }))
    );
    if (kvValueFailure) {
      return { response: responseJson(deps, { error: kvValueFailure.error }, kvValueFailure.status, baseHeaders) };
    }
    return { objectKey, bytesToStore, metadata, serializedMetadata, serializedKvPayload };
  };
  let prepared = await prepareStorageWrite(id, createdAt);
  if (prepared.response) return prepared.response;

  // Validation, encryption and serialized KV limits must pass before a retry lease starts.
  // So must the backup mark before the write: a coordinator too busy for it
  // gets the busy reply, which clients retry, with no lease left to wait out.
  // Replays and refused answers mark too, which can only restart an export.
  try {
    await markStorageBackupWrite(env, slug);
  } catch (error) {
    if (error?.status === 503) return responseJson(deps, { error: error.message }, 503, baseHeaders);
    throw error;
  }
  // Each person, an agent included, adds at most CONTEXT_SOURCE_LIMITS.perAdder
  // context sources to a session; admins are not limited. The session
  // coordinator counts each add once it is ready to store. The count is keyed
  // by the item's bytes (a link's, by its address) and stays open until the
  // store finishes, so sending the same item again after a busy reply or a
  // failed store is not counted twice; a copy sent while the first is still
  // being stored gets the busy reply. A removal gives none back. The count is kept per session id, so a session
  // reset under the same link starts afresh. Refreshing a link is an admin's,
  // so never counted.
  let contextCount = null;
  if (contextCheck.role === CONTEXT_ROLE && !contextUploaderIsAdmin) {
    const linkKey = payload.contextOrigin === 'worker' && typeof payload.countKey === 'string' ? payload.countKey : '';
    const digest = await (deps?.crypto || globalThis.crypto).subtle.digest('SHA-256',
      linkKey ? new TextEncoder().encode(linkKey) : payload.bytes || new Uint8Array());
    contextCount = {
      env, slug, route: 'context-add', identity: `${trim(config?.sessionId || config?.sessionIdHex)}:${uploader}`,
      key: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    };
    const counted = await (deps?.checkCoordinatedAuthRateLimit || checkCoordinatedAuthRateLimit)({
      ...contextCount, limit: CONTEXT_SOURCE_LIMITS.perAdder, windowMs: CONTEXT_ADD_WINDOW_MS, now: deps?.now,
    });
    if (counted?.ok !== true) return responseJson(deps, { error: SESSION_COORDINATOR_UNAVAILABLE, reason: 'context_count_unavailable' }, 503, baseHeaders);
    // The same item is being added by another request right now.
    if (counted.busy === true) return responseJson(deps, { error: SESSION_COORDINATOR_UNAVAILABLE, reason: 'context_add_in_progress' }, 503, baseHeaders);
    if (counted.allowed !== true) {
      return responseJson(deps, {
        error: `You’ve added ${CONTEXT_SOURCE_LIMITS.perAdder} context items to this session, the most one person may add. A session admin can add more.`,
        reason: 'context_adder_limit',
      }, 403, baseHeaders);
    }
  }
  // Every answer takes a receipt, which also counts it against the person's limits;
  // without a usable request id it gets one of its own and is never replayed.
  const callerRequestId = trim(payload.requestId);
  const requestId = callerRequestId && callerRequestId.length <= 200 ? callerRequestId : `server:${id}`;
  let uploadReceipt = null;
  if (resource === 'responses' && uploader) {
    const digest = await (deps?.crypto || globalThis.crypto).subtle.digest('SHA-256', payload.bytes || new Uint8Array());
    const payloadDigest = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    // A survey submit stores its bundle and then each answer on its own. The
    // bundle is checked against the limits but counted apart, so its answers
    // are not counted twice.
    const bundle = Array.isArray(parsedPayload?.responses) && !!trim(parsedPayload.surveyID || parsedPayload.surveyId);
    // Only answers checked against the session's questions count per question,
    // so made-up ids cannot grow the coordinator's counters.
    const questionIds = answerCheck?.ok && parsedPayload
      ? [...new Set(listUploadedAnswers(parsedPayload).map((answer) => answer.questionId).filter(Boolean))]
      : [];
    // A person may store at most five rows per question the session shows.
    const maxRows = answerCheck?.ok ? RESPONSE_ROWS_PER_QUESTION * Math.max(answerCheck.questionCount, 1) : 0;
    uploadReceipt = await coordinateResponseUploadReceipt({ env, slug, responder: uploader, operation: 'reserve',
      payload: { requestId, payloadDigest, storageId: id, createdAt, questionIds, maxRows, bundle } });
    if (uploadReceipt?.kind === 'replay') {
      await enqueueResponseAnalysis(uploadReceipt.storageRef.id);
      return responseJson(deps, { id: uploadReceipt.storageRef.id, storageRef: uploadReceipt.storageRef, replayed: true }, 200, baseHeaders);
    }
    if (uploadReceipt && uploadReceipt.kind !== 'execute') {
      return responseJson(deps, { error: uploadReceipt.error, reason: uploadReceipt.reason }, uploadReceipt.status || 503, baseHeaders);
    }
  }

  if (uploadReceipt && (uploadReceipt.storageId !== id || uploadReceipt.createdAt !== createdAt)) {
    id = uploadReceipt.storageId;
    createdAt = uploadReceipt.createdAt;
    // Envelope AAD, metadata and serialized sizes all belong to the reserved
    // target: this attempt's own id with the first reservation's timestamp.
    prepared = await prepareStorageWrite(id, createdAt);
    if (prepared.response) return prepared.response;
  }
  const { objectKey, bytesToStore, metadata, serializedMetadata, serializedKvPayload } = prepared;
  // A retry took over while this attempt was still writing. Remove the row it
  // published under its own id unless a later retry adopted that row.
  const withdrawSupersededUpload = async () => {
    try {
      const withdrawn = await coordinateResponseUploadReceipt({ env, slug, responder: uploader, operation: 'withdraw',
        payload: { requestId, attemptId: uploadReceipt.attemptId, storageId: id } });
      if (!withdrawn?.ok) return;
      await markStorageBackupWrite(env, slug);
      await index.delete(buildIndexKey({ slug, resource, id }));
      if (canWriteR2) {
        if (typeof r2.delete === 'function') await r2.delete(objectKey);
      } else await index.delete(buildPayloadKey({ slug, id }));
      await markStorageBackupWrite(env, slug);
    } catch { /* a row left behind is a readable duplicate, never a broken answer */ }
  };
  const finishUpload = async (storageRef, publishedMetadata, publishedBytes, replayed = false) => {
    if (uploadReceipt) {
      const settled = await coordinateResponseUploadReceipt({ env, slug, responder: uploader, operation: 'settle',
        payload: { requestId, attemptId: uploadReceipt.attemptId, storageRef },
      });
      if (!settled?.ok) {
        if (!replayed && settled?.reason === 'upload_attempt_superseded') await withdrawSupersededUpload();
        return responseJson(deps, { error: 'Upload settlement is unavailable; retry.', reason: 'upload_receipt_unavailable' }, 503, baseHeaders);
      }
    }
    await enqueueResponseAnalysis(storageRef.id, publishedMetadata, publishedBytes);
    return responseJson(deps, { id: storageRef.id, storageRef, ...(replayed ? { replayed: true } : {}) }, 200, baseHeaders);
  };
  // This session's answers, and no other session's, go to its coordinator.
  const answersInCoordinator = resource === 'responses' && !!index.keepsAnswers?.(slug);
  // This attempt is over, so its request id need not wait the lease out
  // (`remove`: nothing was stored, and the id is free again). After a busy
  // reply the write may still have landed; the retry keeps this attempt's id,
  // and the answer store holds one row for an id. With a bucket the payload is
  // written apart from its row, so there the lease stays.
  const releaseUploadReceipt = async (remove = false) => {
    if (!uploadReceipt || (canWriteR2 && !remove)) return;
    await coordinateResponseUploadReceipt({ env, slug, responder: uploader, operation: 'release',
      payload: { requestId, attemptId: uploadReceipt.attemptId, ...(remove ? { remove } : {}) } });
  };
  const answerStoreBusy = async (error) => {
    await releaseUploadReceipt();
    return responseJson(deps, { error: error.message, reason: 'answer_store_unavailable' }, 503, baseHeaders);
  };
  // An earlier attempt may still be writing its own target, so a retry only
  // adopts a target whose row was already published and otherwise writes its own.
  for (const priorId of uploadReceipt?.resumed ? uploadReceipt.priorStorageIds || [] : []) {
    let stored;
    try {
      stored = await index.get(buildIndexKey({ slug, resource, id: priorId }));
    } catch (error) {
      if (!answersInCoordinator || error?.status !== 503) throw error;
      return answerStoreBusy(error);
    }
    if (stored == null) continue;
    let published;
    try { published = typeof stored === 'string' ? JSON.parse(stored) : stored; } catch { /* fail closed below */ }
    const storageRef = published?.id === priorId && published?.resource === resource && published?.responder === uploader
      ? normalizeStorageRef(published) : null;
    if (!storageRef) return responseJson(deps, { error: 'Stored upload metadata is unavailable; retry.' }, 503, baseHeaders);
    return finishUpload(storageRef, undefined, undefined, true);
  }

  if (canWriteR2) {
    await r2.put(objectKey, bytesToStore, {
      httpMetadata: { contentType: metadata.contentType },
      customMetadata: {
        id,
        resource,
        encrypted: metadata.encrypted ? 'true' : 'false',
        payloadAccessMode: payloadAccess.mode,
        payloadAccessControl: JSON.stringify(metadata.payloadAccessControl),
        groupIds: metadata.groupIds?.length ? JSON.stringify(metadata.groupIds) : '',
      },
    });
  } else if (!answersInCoordinator) {
    await index.put(buildPayloadKey({ slug, id }), serializedKvPayload);
  }

  if (answersInCoordinator) {
    // The session keeps answers in its coordinator: payload and index row in one call.
    try {
      await index.putAnswer({ slug, id, metadata: serializedMetadata, listMetadata: storageIndexPutOptions(metadata)?.metadata,
        payload: canWriteR2 ? '' : serializedKvPayload });
    } catch (error) {
      if (error?.status === 413) {
        await releaseUploadReceipt(true);
        return responseJson(deps, { error: error.message }, 413, baseHeaders);
      }
      if (error?.status !== 503) throw error;
      return answerStoreBusy(error);
    }
  } else if (owned || metadata.contextSource) {
    const publish = deps?.executeCoordinatedStoragePublication || executeCoordinatedStoragePublication;
    const result = await publish({ env, slug, expectedAuthority, metadata, createOwner: owned && !owner && !!uploader,
      ...(questionContent ? { questionContent } : {}) });
    const settle = deps?.settleCoordinatedAuthRateKey || settleCoordinatedAuthRateKey;
    if (!result.ok) {
      // A retry may go ahead at once; without this it waits out the lease.
      if (contextCount) await settle({ ...contextCount, release: true }).catch(() => {});
      return responseJson(deps, {
        error: result.body?.error || 'Storage publication is unavailable; retry.',
        ...(result.body?.reason === questionContentExists('').reason ? questionContentExists(result.body.questionId, result.body.hidden === true) : {}),
        ...(result.body?.reason === questionContentChanged().reason ? { reason: result.body.reason } : {}),
      }, result.status || 503, baseHeaders);
    }
    // Unsettled, the same bytes stay free to add again for an hour.
    if (contextCount) await settle(contextCount).catch(() => {});
    // Answers checked in this isolate see a new or changed question at once.
    if (resource === 'questions') forgetSessionQuestions(index, slug);
  } else if (index && typeof index.put === 'function') {
    await index.put(buildIndexKey({ slug, resource, id }), serializedMetadata, storageIndexPutOptions(metadata));
  }

  // The write is done, so a failed mark cannot undo it, and refusing the answer
  // would only send its retry into this attempt's lease. Unlike other writes,
  // an export spanning this one may then miss it.
  await markStorageBackupWrite(env, slug).catch(() => {});
  return finishUpload(normalizeStorageRef(metadata), metadata, bytesToStore);
};

const readRequestId = async ({ request, url }) => {
  const fromQuery = trim(url.searchParams.get('id') || url.searchParams.get('storageId'));
  if (fromQuery) return fromQuery;
  if (request.method.toUpperCase() !== 'POST') return '';
  try {
    const body = await (typeof request?.clone === 'function' ? request.clone() : request).json();
    return trim(body?.id || body?.storageId || body?.storageRef?.id);
  } catch {
    return '';
  }
};

const normalizeStorageListLimit = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_STORAGE_LIST_PAGE_SIZE;
  return Math.min(MAX_ANSWER_LIST_PAGE_SIZE, Math.max(1, Math.trunc(parsed)));
};

const readStorageListOptions = async ({ request, url }) => {
  const queryResource = trim(url.searchParams.get('resource'));
  const queryCursor = trim(url.searchParams.get('cursor'));
  const queryLimit = trim(url.searchParams.get('limit'));
  if (request.method.toUpperCase() !== 'POST') {
    return {
      ok: true,
      resource: queryResource || 'docsContext',
      cursor: queryCursor,
      limit: normalizeStorageListLimit(queryLimit),
    };
  }

  let raw = '';
  try {
    raw = await (typeof request?.clone === 'function' ? request.clone() : request).text();
  } catch {
    return { ok: false, error: 'Invalid JSON.' };
  }
  if (!trim(raw)) {
    return {
      ok: true,
      resource: queryResource || 'docsContext',
      cursor: queryCursor,
      limit: normalizeStorageListLimit(queryLimit),
    };
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON.' };
  }
  if (!isObj(body)) return { ok: false, error: 'Invalid JSON.' };
  return {
    ok: true,
    resource: queryResource || trim(body.resource) || 'docsContext',
    cursor: queryCursor || trim(body.cursor),
    limit: normalizeStorageListLimit(queryLimit || body.limit),
  };
};

const handleCloudflareRead = async ({ request, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps, prefetched }) => {
  const url = new URL(request.url);
  const id = await readRequestId({ request, url });
  if (!isSafeCloudflareStorageRefId(id)) return responseJson(deps, { error: 'Invalid storage id.' }, 400, baseHeaders);
  const r2 = getStorageR2Binding(env);
  const index = getStorageIndexBinding(env);
  const canReadR2 = !!r2 && typeof r2.get === 'function';
  const canReadKvPayload = !!index && typeof index.get === 'function';
  if (!canReadR2 && !canReadKvPayload) {
    return responseJson(deps, { error: 'Cloudflare storage binding not configured.' }, 501, baseHeaders);
  }
  if (canReadR2 && !canReadKvPayload) {
    return responseJson(deps, { error: 'Cloudflare R2 storage requires an index KV binding.' }, 501, baseHeaders);
  }
  let object = null;
  let metadata = null;
  let body = null;
  if (canReadR2) {
    object = await r2.get(buildObjectKey({ slug, id }));
    if (object) {
      const indexedResource = trim(object?.customMetadata?.resource) || 'docsContext';
      let rawMetadata;
      try {
        rawMetadata = await index.get(buildIndexKey({ slug, resource: indexedResource, id }));
      } catch {
        return responseJson(
          deps,
          { error: 'Cloudflare storage index metadata is unavailable.' },
          503,
          baseHeaders,
        );
      }
      if (rawMetadata == null || (typeof rawMetadata === 'string' && !trim(rawMetadata))) {
        return responseJson(deps, { error: 'Storage object not found.' }, 404, baseHeaders);
      }
      try {
        metadata = typeof rawMetadata === 'string' ? JSON.parse(rawMetadata) : rawMetadata;
      } catch {
        return responseJson(
          deps,
          { error: 'Cloudflare storage index metadata is unavailable.' },
          503,
          baseHeaders,
        );
      }
      if (
        !isObj(metadata) ||
        trim(metadata.id) !== id ||
        (trim(metadata.resource) || 'docsContext') !== indexedResource
      ) {
        return responseJson(
          deps,
          { error: 'Cloudflare storage index metadata is unavailable.' },
          503,
          baseHeaders,
        );
      }
    }
  }
  if (!object && canReadKvPayload) {
    let envelope = null;
    try {
      envelope = await readKvPayloadEnvelope({ index, slug, id, prefetched, strict: !!index.keepsAnswers?.(slug) });
    } catch (error) {
      // A coordinator that cannot answer now is not a missing answer: the reader retries.
      if (error?.status === 503) return responseJson(deps, { error: error.message, reason: 'answer_store_unavailable' }, 503, baseHeaders);
    }
    if (!envelope || !isObj(envelope?.metadata)) {
      return responseJson(deps, { error: 'Storage object not found.' }, 404, baseHeaders);
    }
    metadata = envelope.metadata;
    body = base64urlToBytes(envelope.payloadBase64url);
  } else if (!object && !canReadKvPayload) {
    return responseJson(deps, { error: 'Storage object not found.' }, 404, baseHeaders);
  }
  const resource = trim(metadata?.resource) || 'docsContext';
  const access = await authorizeCloudflareStorageAccess({
    env,
    config,
    slug,
    resource,
    requesterAddress: uploaderAddress,
    authScopes,
    metadata,
    baseHeaders,
    deps,
  });
  if (!access.ok) return access.response;
  if (object) {
    body = object?.body || object;
    if (typeof object?.arrayBuffer === 'function') {
      body = await object.arrayBuffer();
    } else if (typeof object?.text === 'function') {
      body = await object.text();
    }
  }
  let responseBody = body;
  const resolvedAccess = normalizePayloadAccessControl(
    metadata?.payloadAccessControl || metadata?.payloadAccessMode || resolvePayloadAccessControl(config),
  );
  if (resolvedAccess.encryption === PAYLOAD_ENCRYPTION_MODES.WORKER_ENVELOPE) {
    try {
      await writeStorageEnvelopeKeyReleaseAudit({
        env,
        slug,
        payloadId: id,
        principal: uploaderAddress,
        conditionMatched: access.conditionMatched || 'gate_fallback',
        deps,
      });
      responseBody = await decryptPayloadWithStorageEnvelope({
        env,
        config,
        slug,
        payloadId: id,
        ciphertextBytes: await toUint8Array(body),
        envelope: metadata?.envelope,
        deps,
      });
    } catch (error) {
      return responseJson(deps, { error: error?.message || 'Cloudflare worker envelope decrypt failed.' }, 403, baseHeaders);
    }
  }
  // An answer's research material reaches only its author and the session's admins (researchFieldAccess.js).
  let researchPrivate = false;
  if (resource === 'responses') {
    const bytes = new Uint8Array(await new Response(responseBody).arrayBuffer());
    const forReader = answerPayloadForReader(decoder.decode(bytes), {
      reads: readsResearchFields({
        metadata, requesterAddress: uploaderAddress, authScopes, adminAddresses: resolveSessionAdminAddresses(config, { agentKey: agentKeyIn(deps) }),
      }),
    });
    responseBody = forReader?.withheld ? forReader.text : bytes;
    // The body now depends on who reads it, so no shared cache may keep it.
    researchPrivate = !!forReader?.carries;
  }
  const { contentType, inline } = resolveStorageReadContentType(metadata?.contentType);
  const responseHeaders = new Headers(baseHeaders || {});
  responseHeaders.set('Content-Type', contentType);
  // Uploaders choose the content type, so a read must never run as a page on
  // the Worker origin: no sniffing, an opaque script-free sandbox, and a
  // download instead of a render for anything outside the safe inline list.
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  responseHeaders.set('Content-Security-Policy', "sandbox; default-src 'none'");
  if (!inline) responseHeaders.set('Content-Disposition', 'attachment');
  responseHeaders.set('X-CE-Storage-Backend', STORAGE_BACKENDS.CLOUDFLARE);
  responseHeaders.set('X-CE-Storage-Ref', id);
  responseHeaders.set('X-CE-Payload-Access-Mode', deriveLegacyPayloadAccessMode(resolvedAccess));
  if (researchPrivate || resolvedAccess.encryption === PAYLOAD_ENCRYPTION_MODES.WORKER_ENVELOPE || hasPrivateResponsePolicy({ config, resource })) {
    responseHeaders.set('Cache-Control', 'private, no-store');
  }
  return new Response(responseBody, {
    status: 200,
    headers: responseHeaders,
  });
};

export const MAX_READ_BATCH_IDS = 100;
// A batch is read a few items at a time and stops once it holds this much
// text, so a page of the largest items cannot exhaust the Worker's memory.
// The rest answer 413, and the client reads each of those on its own.
export const MAX_READ_BATCH_BYTES = 8 * 1024 * 1024;
const READ_BATCH_CONCURRENCY = 5;

// Where payloads live in KV (no R2 bound, as deployed), one bulk get reads a
// whole batch's in one storage round trip instead of one per item. KV refuses
// a bulk reply over 25 MB, which also bounds its memory; then, or on any
// error, each item is read on its own as before. A caller hands the Map to
// each read, which takes its item from it and lets it go.
export const prefetchKvPayloads = async ({ env, slug, ids }) => {
  const index = getStorageIndexBinding(env);
  if (getStorageR2Binding(env) || typeof index?.get !== 'function' || ids.length > KV_BULK_GET_KEYS) return null;
  try {
    const got = await index.get(ids.map((id) => buildPayloadKey({ slug, id })));
    if (typeof got?.get !== 'function') return null;
    return new Map(ids.map((id) => [id, got.get(buildPayloadKey({ slug, id })) ?? null]));
  } catch {
    return null;
  }
};

// Up to one list page of payloads in one request. Each id is read exactly as
// /storage/read reads it, with its own access check, so a batch never shows
// more than single reads would; an item that fails carries its own status.
const handleCloudflareReadBatch = async ({ request, baseHeaders, deps, ...read }) => {
  let ids = null;
  try {
    ids = (await request.clone().json())?.ids;
  } catch { /* refused below */ }
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_READ_BATCH_IDS || new Set(ids).size !== ids.length ||
      !ids.every(isSafeCloudflareStorageRefId)) {
    return responseJson(deps, { error: `Send 1 to ${MAX_READ_BATCH_IDS} distinct storage ids.` }, 400, baseHeaders);
  }
  const origin = new URL(request.url).origin;
  const prefetched = await prefetchKvPayloads({ ...read, ids });
  let privateItem = false;
  const readItem = async (id) => {
    const response = await handleCloudflareRead({
      ...read, baseHeaders: {}, deps, prefetched, request: new Request(`${origin}/storage/read?id=${encodeURIComponent(id)}`),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      // The reason lets a signed-out reader tell a refusal that signing in lifts, as a single read's does.
      return { id, status: response.status, error: trim(body?.error) || 'Storage read failed.', ...(trim(body?.reason) ? { reason: trim(body.reason) } : {}) };
    }
    if ((response.headers.get('Cache-Control') || '').includes('private')) privateItem = true;
    const contentType = response.headers.get('Content-Type') || '';
    if (!/json|^text\//i.test(contentType)) {
      return { id, status: 415, error: 'This item is not text; read it on its own.' };
    }
    return { id, status: 200, contentType, text: await response.text() };
  };
  const items = [];
  let textBytes = 0;
  for (let offset = 0; offset < ids.length; offset += READ_BATCH_CONCURRENCY) {
    const chunk = ids.slice(offset, offset + READ_BATCH_CONCURRENCY);
    const read = textBytes < MAX_READ_BATCH_BYTES
      ? await Promise.all(chunk.map(readItem))
      : chunk.map((id) => ({ id, status: 413, error: 'This batch is full; read this item on its own.' }));
    for (const item of read) textBytes += item.text?.length || 0;
    items.push(...read);
  }
  const headers = new Headers(baseHeaders || {});
  headers.set('Content-Type', 'application/json');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (privateItem) headers.set('Cache-Control', 'private, no-store');
  return new Response(JSON.stringify({ items }), { status: 200, headers });
};

// `questionKeys`, from the answers-as-data route alone, narrows an answer list
// to those questions where the session's coordinator keeps its answers.
const handleCloudflareList = async ({ request, agentQuestionList, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps, questionKeys = null }) => {
  const url = new URL(request.url);
  const listOptions = await readStorageListOptions({ request, url });
  if (!listOptions.ok) return responseJson(deps, { error: listOptions.error }, 400, baseHeaders);
  const { cursor, resource } = listOptions;
  const limit = Math.min(listOptions.limit, resource === 'responses' ? MAX_ANSWER_LIST_PAGE_SIZE : MAX_STORAGE_LIST_PAGE_SIZE);
  const mine = url.searchParams.get('mine') === 'true';
  const responder = mine ? normalizeAddress(uploaderAddress) : '';
  // ?role=context lists only context sources (a narrower view, never a wider one).
  const contextOnly = resource === 'docsContext' && url.searchParams.get('role') === 'context';
  if (mine && (resource !== 'responses' || !responder)) {
    return responseJson(deps, { error: 'Own responses require authentication and the responses resource.' }, 403, baseHeaders);
  }
  if (!isStorageResource(resource)) return responseJson(deps, { error: 'Invalid storage resource.' }, 400, baseHeaders);
  const access = await authorizeCloudflareStorageAccess({
    env,
    config,
    slug,
    resource,
    operation: 'list',
    requesterAddress: uploaderAddress,
    authScopes,
    baseHeaders,
    deps,
  });
  if (!access.ok) return access.response;
  const index = getStorageIndexBinding(env);
  if (!index || typeof index.list !== 'function' || typeof index.get !== 'function') {
    return responseJson(deps, { error: 'Cloudflare storage index binding not configured.' }, 501, baseHeaders);
  }
  // A coordinator answer store's cursor is a position in its log. Anything
  // else would list from the start again, and a client following it never ends.
  if (cursor && resource === 'responses' && index.keepsAnswers?.(slug) && !/^\d{1,15}$/.test(cursor)) {
    return responseJson(deps, { error: 'Invalid cursor.' }, 400, baseHeaders);
  }
  // A context listing skips rows listed as other files unread and lists on
  // until its page is full, so sources past many library files still reach a
  // client that reads only a few pages. Each KV call asks for just the rows
  // still wanted, so the cursor marks exactly where the page stopped.
  // An own-answer listing reads up to 1,000 keys a call and skips other
  // people's answers by their list metadata, so it can return more than
  // `limit` rows. Rows stored before answers carried their author are read.
  const keys = [];
  let nextCursor = cursor;
  // Only a coordinator answer store says where its list ended and what was removed.
  let answerPosition = null;
  const removedIds = [];
  const ownOrUnknown = (entry) => {
    const author = entry?.metadata?.responder;
    return typeof author !== 'string' || author === responder;
  };
  const seenCursors = new Set(cursor ? [cursor] : []);
  const kvPages = contextOnly ? MAX_CONTEXT_LIST_KV_PAGES : (mine ? MINE_LIST_KV_PAGES : 1);
  for (let page = 0; page < kvPages; page += 1) {
    let listed;
    try {
      listed = await index.list({
        prefix: buildIndexPrefix({ slug, resource }),
        ...(nextCursor ? { cursor: nextCursor } : {}),
        limit: mine ? MINE_LIST_KV_KEYS : limit - keys.length,
        // A coordinator answer store reads one person's answers from its own index.
        ...(mine && index.keepsAnswers?.(slug) ? { responder } : {}),
        ...(questionKeys && !mine && resource === 'responses' && index.keepsAnswers?.(slug) ? { questions: questionKeys } : {}),
      });
    } catch {
      return responseJson(deps, { error: 'Cloudflare storage listing is unavailable.' }, 503, baseHeaders);
    }
    if (!Array.isArray(listed?.keys)) return responseJson(deps, { error: 'Cloudflare storage listing is unavailable.' }, 503, baseHeaders);
    // The store walked its whole log for these questions: ask it to index them, off this request.
    if (listed?.answersScanned) await index.askAnswerStore(slug, 'tally-kick', { slug: sessionSlugStorageKey(slug) }).catch(() => {});
    if (listed?.answerPosition != null) {
      answerPosition = listed.answerPosition;
      removedIds.push(...listed.answersRemoved);
    }
    nextCursor = listed?.list_complete === false ? trim(listed?.cursor) : '';
    if (listed.list_complete === false && (!nextCursor || seenCursors.has(nextCursor))) {
      return responseJson(
        deps,
        { error: 'Cloudflare storage list cursor is unavailable.' },
        503,
        baseHeaders,
      );
    }
    if (nextCursor) seenCursors.add(nextCursor);
    keys.push(...listed.keys
      .filter((entry) => !(contextOnly && entry?.metadata?.contextSource === false) && !(mine && !ownOrUnknown(entry))));
    if (!nextCursor || keys.length >= limit) break;
  }
  const rows = [];
  let hiddenIds = null;
  try {
    // Hidden markers also cover a version whose own flag a hide has not
    // written yet, such as one uploaded in another region during the hide.
    if (isOwnedStorageResource(resource)) hiddenIds = await listHiddenStorageResourceIds({ index, slug, resource });
    // Rows are read in bulk gets of 100, a few at once. An own-answer page may hold up to
    // 10,000 older rows with no author, so it keeps only rows that may be the
    // requester's; a row it can't parse is kept, to fail the page below.
    const othersRow = (raw) => {
      try {
        const author = trim(JSON.parse(raw)?.responder);
        return !!author && normalizeAddress(author) !== responder;
      } catch {
        return false;
      }
    };
    const listedResponderByName = new Map();
    for (const keyEntry of keys) {
      const name = trim(keyEntry?.name || keyEntry);
      if (name && keyEntry?.metadata?.responder) listedResponderByName.set(name, trim(keyEntry.metadata.responder));
    }
    const names = keys.map((keyEntry) => trim(keyEntry?.name || keyEntry)).filter(Boolean);
    const wave = KV_BULK_GET_KEYS * LIST_BULK_GETS_AT_ONCE;
    for (let start = 0; start < names.length; start += wave) {
      const batches = [];
      for (let offset = start; offset < Math.min(names.length, start + wave); offset += KV_BULK_GET_KEYS) {
        batches.push(names.slice(offset, offset + KV_BULK_GET_KEYS));
      }
      const gots = await Promise.all(batches.map((batch) => index.get(batch)));
      batches.forEach((batch, at) => rows.push(...batch.map((name) => ({
        name,
        raw: gots[at]?.get?.(name) ?? null,
        listedResponder: listedResponderByName.get(name) || '',
      })).filter(({ raw }) => !mine || typeof raw !== 'string' || !othersRow(raw))));
    }
  } catch {
    return responseJson(deps, { error: 'Cloudflare storage index metadata is unavailable.' }, 503, baseHeaders);
  }
  const items = [];
  const prefixForResource = buildIndexPrefix({ slug, resource });
  const missingRow = () => responseJson(deps, {
    error: mine ? 'Response metadata is unavailable.' : 'Cloudflare storage index metadata is unavailable.',
  }, 503, baseHeaders);
  for (const { name, raw, listedResponder } of rows) {
    if (raw == null) {
      if (resource === 'docsContext') continue;
      if (resource === 'responses' && listedResponder && name.startsWith(prefixForResource)) {
        const check = await coordinateResponseUploadReceipt({
          env, slug, responder: listedResponder, operation: 'withdrawn',
          payload: { storageId: name.slice(prefixForResource.length) },
        });
        if (check?.withdrawn === true) continue;
      }
    }
    // A missing index row may be the winning revision. Skipping it makes a
    // superseded question or answer look current on an otherwise complete page.
    let metadata;
    try {
      metadata = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return missingRow();
    }
    const storageRef = normalizeStorageRef(metadata || {});
    // A legacy nested namespace is not a row of the requested resource.
    if (storageRef?.resource?.startsWith(resource + ':') &&
        name === buildIndexKey({ slug, resource: storageRef.resource, id: storageRef.id })) continue;
    if (!storageRef || storageRef.resource !== resource ||
        name !== buildIndexKey({ slug, resource, id: storageRef.id })) return missingRow();
    if (mine && !trim(metadata?.responder)) {
      return responseJson(deps, { error: 'Response ownership is unavailable.' }, 503, baseHeaders);
    }
    if (contextOnly && metadata?.contextSource !== true) continue;
    if (mine && normalizeAddress(metadata.responder) !== responder) continue;
    const itemAccess = await authorizeCloudflareStorageAccess({
      env,
      config,
      slug,
      resource: storageRef.resource || trim(metadata?.resource) || resource,
      requesterAddress: uploaderAddress,
      authScopes,
      metadata,
      baseHeaders,
      deps,
    });
    // A denied own answer is not evidence of an empty answer history. An outage
    // of the session's gate or of group membership fails the page. A row whose
    // own SBT rule the chain can't answer hides only that row: its uploader
    // wrote the rule, and could otherwise fail the list for everyone by naming
    // a chain or contract that never answers.
    if (!itemAccess.ok) {
      const ownChainRule = itemAccess.ownRule === true && itemAccess.chainUnavailable === true;
      if (mine || (itemAccess.response.status >= 500 && !ownChainRule)) return itemAccess.response;
      continue;
    }
    const owned = isOwnedStorageResource(storageRef.resource);
    const resourceId = owned ? normalizeAddress(metadata?.resourceId) : '';
    if (owned && (metadata?.hidden === true || hiddenIds?.has(resourceId))) {
      // An admin hid this id. List no reference to the stored record, only a
      // marker so clients can drop a copy they cached before the hide.
      if (resourceId) items.push({ hidden: true, metadata: { resource: storageRef.resource, resourceId, hidden: true } });
      continue;
    }
    const metadataAccess = normalizePayloadAccessControl(
      metadata?.payloadAccessControl || metadata?.payloadAccessMode || resolvePayloadAccessControl(config),
    );
    items.push({
      storageRef,
      metadata: {
        resource: storageRef.resource || resource,
        ...(agentQuestionList && metadata?.plainQuestion === true ? { plainQuestion: true } : {}),
        contentType: trim(metadata?.contentType),
        encrypted: metadata?.encrypted === true,
        tags: normalizeTagsForMetadata(metadata?.tags),
        size: Number(metadata?.size || 0) || 0,
        createdAt: trim(metadata?.createdAt),
        ...(storageRef.resource === 'responses' && trim(metadata?.responder)
          ? { responder: trim(metadata.responder).toLowerCase() }
          : {}),
        // The question a single readable answer was stamped with at upload.
        ...(storageRef.resource === 'responses' && toStr(metadata?.answerQuestionId)
          ? { questionId: toStr(metadata.answerQuestionId) }
          : {}),
        ...(resourceId ? { resourceId } : {}),
        ...(owned && trim(metadata?.uploader) ? { uploader: normalizeAddress(metadata.uploader) } : {}),
        ...(owned ? {
          ...(metadata?.uploadAuthority != null ? { uploadAuthority: metadata.uploadAuthority } : {}),
          uploaderIsAdmin: isAdminStorageVersion(metadata),
        } : {}),
        payloadAccessControl: {
          gate: metadataAccess.gate,
          encryption: metadataAccess.encryption,
        },
        payloadAccessMode: deriveLegacyPayloadAccessMode(metadataAccess),
        ...contextSourceListFields(metadata, { cards: contextCardsOn(config) }),
      },
    });
  }
  return responseJson(deps, {
    items,
    cursor: nextCursor || null,
    listComplete: !nextCursor,
    // Sent back as `cursor` later, a finished list's position returns only what was stored since.
    ...(answerPosition != null && !nextCursor ? { resumeCursor: String(answerPosition) } : {}),
    // Ids only, and only where every reader may list every answer.
    ...(removedIds.length && !hasPrivateResponsePolicy({ config, resource }) ? { removedIds } : {}),
    ...(mine ? { responder, sessionId: resolveCanonicalWorkerSessionIdHex(config) } : {}),
  }, 200, mine || hasPrivateResponsePolicy({ config, resource })
    ? { ...Object.fromEntries(new Headers(baseHeaders || {})), 'Cache-Control': 'private, no-store' }
    : baseHeaders);
};

// Cloudflare reads up to 100 KV keys in one bulk get, counted as one
// operation, and refuses a bulk reply over 25 MB.
const KV_BULK_GET_KEYS = 100;
// Within a request's six open storage connections.
const LIST_BULK_GETS_AT_ONCE = 5;
const KV_BULK_REPLY_BYTES = 16 * 1024 * 1024;

// An answer key's stamped list entry (storageIndexPutOptions), or null, with
// `older: true` when the same person has a newer stamped answer to the same
// question in `entries`, by the build's order: time, then storage id.
export const listedAnswerVersions = (entries, { prefix, sessionId }) => {
  const versions = entries.map(({ name, metadata }) => {
    const key = trim(name);
    if (!sessionId || !toStr(metadata?.questionId) || !trim(metadata?.responder) || trim(metadata?.sessionId) !== sessionId) return null;
    return { key, id: key.slice(prefix.length), questionId: toStr(metadata.questionId), responder: trim(metadata.responder),
      createdAt: trim(metadata.createdAt), rowTime: Date.parse(trim(metadata.createdAt)) || 0, older: false };
  });
  const newest = new Map();
  const group = (version) => `${version.questionId}\n${version.responder}`;
  for (const version of versions) {
    if (!version) continue;
    const current = newest.get(group(version));
    if (!current || version.rowTime > current.rowTime || (version.rowTime === current.rowTime && version.id > current.id)) newest.set(group(version), version);
  }
  for (const version of versions) if (version && newest.get(group(version)) !== version) version.older = true;
  return versions;
};

// In a strict scan the listed key and the decoded row must describe the
// same object. A legacy nested resource may share the requested prefix.
const belongsToStorageIndex = (metadata, key, slug, resource) => {
  const storedResource = trim(metadata?.resource) || resource;
  const id = trim(metadata?.id);
  if (!id || buildIndexKey({ slug, resource: storedResource, id }) !== key) {
    throw new Error('Storage metadata is missing or invalid.');
  }
  return !resource || storedResource === resource;
};

// Every stored answer for an AI build, leaving unread a person's older answers
// to a question when list entries show a newer one (storageIndexPutOptions).
// Keys are listed 1,000 a call; the rest are read 100 a call, strictly, as
// listCloudflareMetadataRows reads them. An older answer comes back in its
// place in key order as `{ key, listed }`, so the build still weighs it.
// Rows without a stamp, such as those written before stamps, are all read.
export const listLatestResponseRows = async ({ env, index, slug, sessionId, budget }) => {
  const prefix = buildIndexPrefix({ slug, resource: 'responses' });
  const entries = [];
  let cursor = '';
  const seenCursors = new Set();
  do {
    budget.operation();
    const listed = await index.list({ prefix, ...(cursor ? { cursor } : {}), limit: MINE_LIST_KV_KEYS });
    if (!Array.isArray(listed?.keys)) throw new Error('Cloudflare storage listing is unavailable.');
    const keys = listed.keys.filter((keyEntry) => trim(keyEntry?.name));
    budget.listed(keys.length);
    entries.push(...keys);
    cursor = listed?.list_complete === false ? trim(listed?.cursor) : '';
    if (listed?.list_complete === false && (!cursor || seenCursors.has(cursor))) throw new Error('Cloudflare storage list cursor is unavailable or did not advance.');
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  const versions = listedAnswerVersions(entries, { prefix, sessionId });
  const older = (version) => version?.older === true;
  const listedResponderByName = new Map(entries.map((entry) => [trim(entry.name), trim(entry?.metadata?.responder)]));
  const toRead = entries.map((entry, i) => (older(versions[i]) ? null : trim(entry.name))).filter(Boolean);
  const read = new Map();
  for (let offset = 0; offset < toRead.length; offset += KV_BULK_GET_KEYS) {
    const batch = toRead.slice(offset, offset + KV_BULK_GET_KEYS);
    budget.rows(batch.length);
    budget.operation();
    const got = await index.get(batch);
    for (const key of batch) {
      const raw = got?.get?.(key) ?? null;
      if (raw == null && env && key.startsWith(prefix)) {
        const responder = listedResponderByName.get(key);
        if (responder) {
          const check = await coordinateResponseUploadReceipt({
            env, slug, responder, operation: 'withdrawn', payload: { storageId: key.slice(prefix.length) },
          });
          if (check?.withdrawn === true) continue;
        }
      }
      if (raw != null) budget.metadata(raw);
      const metadata = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (belongsToStorageIndex(metadata, key, slug, 'responses')) read.set(key, metadata);
    }
  }
  return entries.map((entry, i) => (older(versions[i])
    ? { key: versions[i].key, listed: versions[i] }
    : { key: trim(entry.name), metadata: read.get(trim(entry.name)) })).filter(row => row.listed || row.metadata);
};

// `skipKey` passes over a listed key, from its list metadata, without reading it.
// A budgeted scan reads each listed page in one bulk get.
export const listCloudflareMetadataRows = async ({ env, index, slug, resource = '', budget, strict = false, skipKey }) => {
  const rows = [];
  const prefix = trim(resource)
    ? buildIndexPrefix({ slug, resource })
    : buildSessionIndexPrefix({ slug });
  let cursor = '';
  const seenCursors = new Set();
  do {
    budget?.operation();
    const listed = await index.list({
      prefix,
      ...(cursor ? { cursor } : {}),
      ...(budget ? { limit: KV_BULK_GET_KEYS } : {}),
    });
    if (strict && !Array.isArray(listed?.keys)) throw new Error('Cloudflare storage listing is unavailable.');
    const entries = (Array.isArray(listed?.keys) ? listed.keys : [])
      .filter((keyEntry) => trim(keyEntry?.name || keyEntry) && typeof index.get === 'function' && !skipKey?.(keyEntry));
    const keys = entries.map((keyEntry) => trim(keyEntry?.name || keyEntry));
    const listedResponderByName = strict && trim(resource) === 'responses' && env
      ? new Map(entries.map((entry) => [trim(entry?.name || entry), trim(entry?.metadata?.responder)]))
      : null;
    let bulk = null;
    if (budget && keys.length) {
      budget.rows(keys.length);
      budget.operation();
      // Awaited once per key below, so a failed bulk get fails each key as a single get would.
      bulk = index.get(keys);
    }
    for (const key of keys) {
      try {
        const raw = bulk ? (await bulk).get(key) : await index.get(key);
        if (raw == null && listedResponderByName && key.startsWith(prefix)) {
          const responder = listedResponderByName.get(key);
          if (responder) {
            const check = await coordinateResponseUploadReceipt({
              env, slug, responder, operation: 'withdrawn', payload: { storageId: key.slice(prefix.length) },
            });
            if (check?.withdrawn === true) continue;
          }
        }
        if (raw != null) budget?.metadata(raw);
        const metadata = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (strict && !belongsToStorageIndex(metadata, key, slug, resource)) continue;
        if (isObj(metadata) && trim(metadata.id)) rows.push({ key, metadata });
      } catch (error) {
        if (strict || isStorageReadLimitError(error)) throw error;
        rows.push({ key, metadata: null, error: 'invalid_metadata' });
      }
    }
    cursor = listed?.list_complete === false ? trim(listed?.cursor) : '';
    if (listed?.list_complete === false && (!cursor || seenCursors.has(cursor))) throw new Error('Cloudflare storage list cursor is unavailable or did not advance.');
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return rows;
};

const decodeBulkPayloadEnvelope = (raw, budget) => {
  let envelope = null;
  try {
    envelope = JSON.parse(raw || 'null');
  } catch {
    return null;
  }
  if (!isObj(envelope?.metadata) || typeof envelope.payloadBase64url !== 'string') return null;
  const limit = budget?.remainingPayloadBytes ?? Infinity;
  if (Math.floor(envelope.payloadBase64url.length * 3 / 4) > limit) throw new StorageReadLimitError('payloadBytes');
  const bytes = base64urlToBytes(envelope.payloadBase64url);
  if (bytes.length > limit) throw new StorageReadLimitError('payloadBytes');
  budget?.payload(bytes.length);
  return bytes;
};

// The KV payloads of a budgeted scan, read in bulk gets of at most 100 keys
// whose stored sizes keep each reply well under the bulk limit. Returns id ->
// bytes, or null for a payload that is missing or unreadable. R2 has no bulk
// read, so with R2 bound this reads nothing and callers read each payload.
export const readStoredCloudflarePayloadsBulk = async ({ env, index, slug, metadataList = [], budget }) => {
  const payloads = new Map();
  if (getStorageR2Binding(env) || typeof index?.get !== 'function') return payloads;
  let chunk = [];
  let chunkBytes = 0;
  const flush = async () => {
    const ids = chunk;
    chunk = [];
    chunkBytes = 0;
    if (!ids.length) return;
    budget?.operation();
    const envelopes = await index.get(ids.map((id) => buildPayloadKey({ slug, id })));
    for (const id of ids) payloads.set(id, decodeBulkPayloadEnvelope(envelopes.get(buildPayloadKey({ slug, id })), budget));
  };
  for (const metadata of metadataList) {
    const id = trim(metadata?.id);
    if (!id || payloads.has(id) || chunk.includes(id)) continue;
    const size = Number(metadata.size) || 0;
    if (size > (budget?.remainingPayloadBytes ?? Infinity)) throw new StorageReadLimitError('payloadBytes');
    // An envelope holds the payload in base64url beside a copy of its metadata.
    const replyBytes = Math.ceil(size * 4 / 3) + jsonByteLength(metadata);
    if (chunk.length === KV_BULK_GET_KEYS || (chunk.length && chunkBytes + replyBytes > KV_BULK_REPLY_BYTES)) await flush();
    chunk.push(id);
    chunkBytes += replyBytes;
  }
  await flush();
  return payloads;
};

export const readStoredCloudflarePayloadBytes = async ({ env, index, slug, metadata, strict = false, budget, maxBytes = Infinity, prefetched }) => {
  const id = trim(metadata?.id);
  if (!id) return null;
  const limit = Math.min(maxBytes, budget?.remainingPayloadBytes ?? Infinity);
  if (Number(metadata?.size) > limit) throw new StorageReadLimitError('payloadBytes');
  const r2 = getStorageR2Binding(env);
  if (r2 && typeof r2.get === 'function') {
    budget?.operation();
    const object = await r2.get(buildObjectKey({ slug, id }));
    if (object) {
      const bytes = await readStorageBytesBounded(object, limit);
      budget?.payload(bytes.length);
      return bytes;
    }
  }
  budget?.operation();
  const envelope = await readKvPayloadEnvelope({ index, slug, id, strict, maxBytes: limit, prefetched });
  if (typeof envelope?.payloadBase64url !== 'string') return null;
  // Check encoded length before decoding a whole KV payload. R2 uses its size
  // and a bounded stream above; neither path relies only on index size hints.
  if (Math.floor(envelope.payloadBase64url.length * 3 / 4) > limit) throw new StorageReadLimitError('payloadBytes');
  try {
    const bytes = base64urlToBytes(envelope.payloadBase64url);
    if (bytes.length > limit) throw new StorageReadLimitError('payloadBytes');
    budget?.payload(bytes.length);
    return bytes;
  } catch (error) {
    if (isStorageReadLimitError(error) || !strict) throw error;
    return null;
  }
};

const readStoredPayloadJson = async ({ env, index, slug, config, metadata, deps }) => {
  try {
    let bytes = await readStoredCloudflarePayloadBytes({ env, index, slug, metadata });
    if (!bytes) return null;
    if (isObj(metadata?.envelope)) {
      bytes = await decryptPayloadWithStorageEnvelope({
        env, config, slug, payloadId: trim(metadata.id), ciphertextBytes: bytes, envelope: metadata.envelope, deps,
      });
    }
    const payload = JSON.parse(decoder.decode(await toUint8Array(bytes)));
    return isObj(payload) ? payload : null;
  } catch {
    return null;
  }
};

// The questions or surveys id of an index row: its recorded resourceId, else
// the id in the payload of a row stored before resourceId was recorded.
// Returns null when that payload cannot be read and '' when it has no valid id.
const readIndexRowResourceId = async ({ env, index, slug, config, resource, row, deps }) => {
  const recorded = normalizeAddress(row.metadata?.resourceId);
  if (recorded) return recorded;
  const payload = await readStoredPayloadJson({ env, index, slug, config, metadata: row.metadata, deps });
  if (!payload) return null;
  const resourceId = readStoragePayloadResourceId(resource, payload);
  return isStorageResourceId(resourceId) ? resourceId : '';
};

// The id of a row the legacy-owner scan reads. A storage error propagates, so
// the step fails and is retried from the same place rather than skipping an
// id for good. A payload that is gone, or that the Worker cannot read by
// design (client-encrypted, undecryptable, or not JSON), has no id to find.
const readLegacyRowResourceId = async ({ env, index, slug, config, resource, metadata, deps }) => {
  const recorded = normalizeAddress(metadata.resourceId);
  if (recorded) return recorded;
  if (metadata.encrypted === true && !isObj(metadata.envelope)) return '';
  let bytes = await readStoredCloudflarePayloadBytes({ env, index, slug, metadata, strict: true });
  if (!bytes) return '';
  try {
    if (isObj(metadata.envelope)) {
      bytes = await decryptPayloadWithStorageEnvelope({
        env, config, slug, payloadId: trim(metadata.id), ciphertextBytes: bytes, envelope: metadata.envelope, deps,
      });
    }
    const payload = JSON.parse(decoder.decode(await toUint8Array(bytes)));
    const resourceId = isObj(payload) ? readStoragePayloadResourceId(resource, payload) : '';
    return isStorageResourceId(resourceId) ? resourceId : '';
  } catch {
    return '';
  }
};

// Questions and surveys stored before first-writer records existed have no
// owner, so the first upload of such an id after an update would claim it.
// The ids of rows without a recorded uploader are admin-only instead. This is
// one bounded step of that scan: it reads up to maxRows index rows after
// (cursor, lastKey), and the payloads of those stored before resourceId was
// recorded, so callers can spread a large session over several invocations.
// It writes nothing.
export const scanLegacyStorageOwnerIds = async ({
  env, config, slug, resource, cursor = '', lastKey = '', maxRows = Infinity, deps,
} = {}) => {
  const index = getStorageIndexBinding(env);
  if (!index || typeof index.list !== 'function' || typeof index.get !== 'function') {
    throw new Error('Cloudflare storage index binding not configured.');
  }
  const prefix = buildIndexPrefix({ slug, resource });
  const ids = new Set();
  let rows = 0;
  let skippedRows = 0;
  let pageCursor = trim(cursor);
  let after = trim(lastKey);
  for (;;) {
    const listed = await index.list({ prefix, ...(pageCursor ? { cursor: pageCursor } : {}) });
    const nextCursor = listed?.list_complete === false ? trim(listed?.cursor) : '';
    if (listed?.list_complete === false && !nextCursor) throw new Error('Cloudflare storage list cursor is unavailable.');
    // KV lists keys in order, so (page cursor, last key read) resumes a page.
    const names = (Array.isArray(listed?.keys) ? listed.keys : [])
      .map((entry) => trim(entry?.name || entry))
      .filter((name) => name && (!after || name > after))
      .sort();
    for (const name of names) {
      if (rows >= maxRows) return { ids: [...ids], skippedRows, cursor: pageCursor, lastKey: after, done: false };
      rows += 1;
      after = name;
      const raw = await index.get(name);
      let metadata = null;
      try {
        metadata = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        continue;
      }
      if (!isObj(metadata) || !trim(metadata.id) || normalizeAddress(metadata.uploader)) continue;
      const resourceId = await readLegacyRowResourceId({ env, index, slug, config, resource, metadata, deps });
      if (resourceId) ids.add(resourceId);
      else skippedRows += 1;
    }
    if (!nextCursor) return { ids: [...ids], skippedRows, cursor: '', lastKey: '', done: true };
    pageCursor = nextCursor;
    after = '';
  }
};

// Whether an id without an owner record was stored before first-writer
// records existed. The session coordinator scans in bounded steps, keeps its
// progress and the ids found, and answers from its own storage, so racing
// uploads agree. Without a coordinator binding (local tools and tests) the
// whole scan runs inline for each such upload.
const LEGACY_OWNER = Object.freeze({ uploader: LEGACY_STORAGE_OWNER });

const resolveLegacyStorageOwner = async ({ env, config, slug, resource, resourceId, deps }) => {
  const coordinated = await checkCoordinatedLegacyStorageOwner({ env, config, slug, resource, resourceId });
  if (coordinated) return coordinated.ok ? { ok: true, owner: coordinated.adminOnly ? LEGACY_OWNER : null } : coordinated;
  try {
    const { ids } = await scanLegacyStorageOwnerIds({ env, config, slug, resource, deps });
    return { ok: true, owner: ids.includes(resourceId) ? LEGACY_OWNER : null };
  } catch {
    return { ok: false, status: 503, error: 'Recording the owners of existing questions and surveys failed; retry.' };
  }
};

const VISIBILITY_SCAN_PAGE_ROWS = 50;
const readVisibilityMetadataPages = async function* ({ index, slug, resource }) {
  const prefix = buildIndexPrefix({ slug, resource });
  let cursor = '';
  const seen = new Set();
  do {
    const listed = await index.list({ prefix, ...(cursor ? { cursor } : {}), limit: VISIBILITY_SCAN_PAGE_ROWS });
    const keys = Array.isArray(listed?.keys) ? listed.keys : [];
    // Keep each mutation batch bounded even for compatibility bindings which
    // return more than the requested page size.
    for (let offset = 0; offset < keys.length; offset += VISIBILITY_SCAN_PAGE_ROWS) {
      const rows = [];
      for (const entry of keys.slice(offset, offset + VISIBILITY_SCAN_PAGE_ROWS)) {
        const key = trim(entry?.name || entry);
        const raw = await index.get(key);
        let metadata;
        try { metadata = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { metadata = null; }
        rows.push({ key, metadata: isObj(metadata) && trim(metadata.id) ? metadata : null });
      }
      yield rows;
    }
    cursor = listed?.list_complete === false ? trim(listed?.cursor) : '';
    if (listed?.list_complete === false && (!cursor || seen.has(cursor))) throw new Error('Cloudflare storage list cursor is unavailable or did not advance.');
    if (cursor) seen.add(cursor);
  } while (cursor);
};

// Admin soft hide: every stored version stays readable by its storage id, but
// lists, the interview catalog, and results analysis skip the question or
// survey id, and later uploads of the id start hidden.
export const setCloudflareStorageResourceHidden = async ({ env, config, slug, body, actor = '', deps = {} } = {}) => {
  const resource = trim(body?.resource);
  const resourceId = normalizeAddress(body?.id);
  if (!isOwnedStorageResource(resource)) {
    return { ok: false, status: 400, error: 'Only questions and surveys can be hidden.' };
  }
  if (!isStorageResourceId(resourceId)) return { ok: false, status: 400, error: `Invalid ${resource} id.` };
  if (typeof body?.hidden !== 'boolean') return { ok: false, status: 400, error: 'hidden must be true or false.' };
  if (resolveConfiguredStorageBackend({ config }) !== STORAGE_BACKENDS.CLOUDFLARE) {
    return { ok: false, status: 400, error: 'Hiding is only available for Cloudflare storage.' };
  }
  const index = getStorageIndexBinding(env);
  if (!index || ['get', 'put', 'list', 'delete'].some((method) => typeof index[method] !== 'function')) {
    return { ok: false, status: 501, error: 'Cloudflare storage index binding not configured.' };
  }
  const { hidden } = body;
  const runMutation = deps.runVisibilityMutation || ((operation) => operation());
  try {
    await runMutation(async () => {
      await writeStorageVisibilityAudit({ env, slug, resource, resourceId, hidden, principal: actor, deps });
      await writeStorageResourceHidden({
        index, slug, resource, resourceId, hidden, actor, updatedAt: new Date(deps?.now?.() || Date.now()).toISOString(),
      });
    });
  } catch (error) {
    if (error?.status === 409) throw error;
    if (/\b429\b|too many requests/i.test(toStr(error?.message))) {
      return { ok: false, status: 429, error: 'This id changed less than a second ago. Try again in a moment.' };
    }
    return { ok: false, status: 503, error: error?.message || 'Storage audit store is unavailable.' };
  }
  // Mark every stored version so lists can skip them from index metadata.
  // Uploads from before this release lack resourceId; read those once here and
  // record it, so later scans read only the index. KV takes one write per key
  // per second, so each row gets a single put carrying both changes.
  let matchedRows = 0;
  let unreadableRows = 0;
  try {
    for await (const rows of readVisibilityMetadataPages({ index, slug, resource })) {
      const updates = [];
      for (const row of rows) {
        if (!row.metadata) {
          unreadableRows += 1;
          continue;
        }
        const rowResourceId = await readIndexRowResourceId({ env, index, slug, config, resource, row, deps });
        if (rowResourceId === null) {
          unreadableRows += 1;
          continue;
        }
        const matched = rowResourceId === resourceId;
        const recordsId = !!rowResourceId && !normalizeAddress(row.metadata.resourceId);
        if (!matched && !recordsId) continue;
        const next = { ...row.metadata, resourceId: rowResourceId };
        if (matched) {
          matchedRows += 1;
          if (hidden) next.hidden = true;
          else delete next.hidden;
        }
        updates.push([row.key, JSON.stringify(next)]);
      }
      await runMutation(async () => {
        for (const [key, value] of updates) await index.put(key, value);
      });
    }
  } catch (error) {
    // A change within a second of the last one hits KV's per-key write limit.
    // Its audit entry is already written; the retry completes the change.
    if (/\b429\b|too many requests/i.test(toStr(error?.message))) {
      return { ok: false, status: 429, error: 'This id changed less than a second ago. Try again in a moment.' };
    }
    throw error;
  }
  const hiddenIds = [...await listHiddenStorageResourceIds({ index, slug, resource })].sort();
  await runMutation(() => undefined);
  return {
    ok: true,
    status: 200,
    body: { ok: true, resource, id: resourceId, hidden, matchedRows, unreadableRows, hiddenIds },
  };
};

const resolveEnvelopeExportKeyProvider = ({ metadataAccess, metadata, config }) => {
  const explicit = trim(metadata?.envelope?.keyProvider);
  if (explicit) return explicit;
  if (metadataAccess?.encryption === PAYLOAD_ENCRYPTION_MODES.WORKER_ENVELOPE) {
    return trim(config?.storageEnvelope?.keyProvider || 'worker_secret');
  }
  if (metadataAccess?.encryption === PAYLOAD_ENCRYPTION_MODES.LIT) return 'lit';
  return '';
};

const resolveEnvelopeExportManifestKeyProvider = ({ sessionEnvelope, payloads }) => {
  const providers = new Set();
  const sessionProvider = trim(sessionEnvelope?.keyProvider);
  if (sessionProvider) providers.add(sessionProvider);
  for (const payload of payloads || []) {
    const provider = trim(payload?.keyProvider);
    if (provider) providers.add(provider);
  }
  if (providers.size > 1) return 'mixed';
  return [...providers][0] || 'worker_secret';
};

export const exportCloudflareEncryptedPayloadEnvelopes = async ({
  env, config, slug, resource = '', cursor = '', includeSessionEnvelope = true, deps = {},
} = {}) => {
  if (resolveConfiguredStorageBackend({ config }) !== STORAGE_BACKENDS.CLOUDFLARE) {
    return { ok: false, status: 400, error: 'Encrypted-envelope export is only available for Cloudflare storage.' };
  }
  const index = getStorageIndexBinding(env);
  if (!index || typeof index.list !== 'function' || typeof index.get !== 'function') {
    return { ok: false, status: 501, error: 'Cloudflare storage index binding not configured.' };
  }
  const prefix = trim(resource) ? buildIndexPrefix({ slug, resource }) : buildSessionIndexPrefix({ slug });
  const sessionId = trim(resolveCanonicalWorkerSessionIdHex(config));
  let position;
  try { position = parseStorageExportCursor({ cursor, prefix, sessionId }); }
  catch (error) { return { ok: false, status: 400, error: error.message }; }
  const payloads = [];
  const readErrors = [];
  let encryptedPayloadCount = 0;
  let scannedRowCount = 0;
  let metadataBytes = 0;
  let encodedBytes = 2; // JSON array brackets; entry separators are counted below.
  let nextCursor = null;
  let storageListError = null;
  const resume = (pageCursor, lastKey) => storageExportCursor({ prefix, sessionId, pageCursor, lastKey, hadErrors: position.hadErrors || readErrors.length > 0 });
  const tooLarge = (metadata, resumeCursor) => ({
    ok: false, status: 413, listComplete: false, cursor: resumeCursor,
    ...(metadata?.id ? { storageRef: normalizeStorageRef(metadata) } : {}),
    error: 'This record exceeds the bounded export page size. No record was skipped. Use a streaming export from the backing storage for this record and the remaining range; this cursor has not advanced.',
  });
  try {
    const listed = await index.list({ prefix, ...(position.pageCursor ? { cursor: position.pageCursor } : {}), limit: STORAGE_EXPORT_PAGE_LIMITS.rows });
    const nativeNextCursor = listed?.list_complete === false ? trim(listed?.cursor) : '';
    if (listed?.list_complete === false && (!nativeNextCursor || nativeNextCursor === position.pageCursor)) throw new Error('Cloudflare storage list cursor is unavailable or did not advance.');
    const names = (Array.isArray(listed?.keys) ? listed.keys : [])
      .map((entry) => trim(entry?.name || entry)).filter((name) => name && name > position.lastKey).sort();
    nextCursor = nativeNextCursor ? resume(nativeNextCursor, '') : null;
    let lastKey = position.lastKey;
    for (let i = 0; i < names.length; i += 1) {
      const key = names[i];
      const before = resume(position.pageCursor, lastKey);
      if (scannedRowCount >= STORAGE_EXPORT_PAGE_LIMITS.rows) { nextCursor = before; break; }
      nextCursor = before;
      const raw = await index.get(key);
      const size = raw == null ? 0 : jsonByteLength(raw);
      if (metadataBytes + size > STORAGE_EXPORT_PAGE_LIMITS.metadataBytes) {
        if (!scannedRowCount) return tooLarge(null, before);
        nextCursor = before;
        break;
      }
      metadataBytes += size;
      let metadata;
      try { metadata = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { metadata = null; }
      let deferred = false;
      if (!isObj(metadata) || !trim(metadata.id)) {
        readErrors.push({ key, error: 'invalid_metadata' });
      } else {
        const metadataAccess = normalizePayloadAccessControl(metadata.payloadAccessControl || metadata.payloadAccessMode || resolvePayloadAccessControl(config));
        if (metadataAccess.encryption !== PAYLOAD_ENCRYPTION_MODES.NONE) {
          try {
            // The byte cap applies before base64 expansion and again to the exact
            // serialized entry. A deferred row resumes in this same KV page.
            const ciphertextBytes = await readStoredCloudflarePayloadBytes({ env, index, slug, metadata, maxBytes: Math.floor(STORAGE_EXPORT_PAGE_LIMITS.encodedBytes * 3 / 4) });
            if (!ciphertextBytes) {
              encryptedPayloadCount += 1;
              readErrors.push({ id: trim(metadata.id), error: 'payload_bytes_missing' });
            } else {
              const keyProvider = resolveEnvelopeExportKeyProvider({ metadataAccess, metadata, config });
              const entry = {
                storageRef: normalizeStorageRef(metadata),
                metadata: {
                  id: trim(metadata.id),
                  resource: trim(metadata.resource),
                  contentType: trim(metadata.contentType) || 'application/octet-stream',
                  encrypted: metadata.encrypted === true,
                  createdAt: trim(metadata.createdAt),
                  size: Number(metadata.size || ciphertextBytes.length || 0) || 0,
                  ...(Object.hasOwn(metadata, 'responder') ? { responder: metadata.responder } : {}),
                  ...(Object.hasOwn(metadata, 'uploader') ? { uploader: metadata.uploader } : {}),
                  ...(Object.hasOwn(metadata, 'uploadAuthority') ? { uploadAuthority: metadata.uploadAuthority } : {}),
                  ...(Object.hasOwn(metadata, 'resourceId') ? { resourceId: metadata.resourceId } : {}),
                  ...(Object.hasOwn(metadata, 'hidden') ? { hidden: metadata.hidden } : {}),
                  ...(Object.hasOwn(metadata, 'groupIds') ? { groupIds: metadata.groupIds } : {}),
                  payloadAccessControl: {
                    gate: metadataAccess.gate,
                    encryption: metadataAccess.encryption,
                    ...(Object.hasOwn(metadata.payloadAccessControl || {}, 'groupIds')
                      ? { groupIds: metadata.payloadAccessControl.groupIds } : {}),
                  },
                  payloadAccessMode: deriveLegacyPayloadAccessMode(metadataAccess),
                  ...(metadata.accessConditions ? { accessConditions: metadata.accessConditions } : {}),
                },
                envelope: isObj(metadata.envelope) ? metadata.envelope : null,
                ciphertextBase64url: bytesToBase64url(ciphertextBytes),
                keyProvider,
                wrappedKeysIncluded: !!trim(metadata.envelope?.dek?.wrappedKey),
              };
              const entryBytes = jsonByteLength(entry) + (payloads.length ? 1 : 0);
              if (encodedBytes + entryBytes > STORAGE_EXPORT_PAGE_LIMITS.encodedBytes) {
                if (!scannedRowCount) return tooLarge(metadata, before);
                nextCursor = before;
                deferred = true;
              } else {
                payloads.push(entry);
                encodedBytes += entryBytes;
                encryptedPayloadCount += 1;
              }
            }
          } catch (error) {
            if (isStorageReadLimitError(error)) {
              if (!scannedRowCount) return tooLarge(metadata, before);
              nextCursor = before;
              deferred = true;
            } else {
              encryptedPayloadCount += 1;
              readErrors.push({ id: trim(metadata.id), error: trim(error?.message || 'payload_read_failed').slice(0, 500) });
            }
          }
        }
      }
      if (deferred) break;
      scannedRowCount += 1;
      lastKey = key;
      nextCursor = i + 1 < names.length ? resume(position.pageCursor, lastKey)
        : nativeNextCursor ? resume(nativeNextCursor, '') : null;
    }
  } catch (error) {
    storageListError = { reason: trim(error?.message || 'storage_list_failed').slice(0, 500) };
    nextCursor ||= resume(position.pageCursor, position.lastKey);
  }
  const sessionEnvelope = includeSessionEnvelope && isObj(config?.storageEnvelope)
    ? JSON.parse(JSON.stringify(config.storageEnvelope)) : null;
  const keyProvider = resolveEnvelopeExportManifestKeyProvider({ sessionEnvelope, payloads });
  const deploymentKekContinuityRequired = !!trim(sessionEnvelope?.sessionKey?.wrappedKey) ||
    payloads.some((entry) => entry.keyProvider === 'worker_secret' || entry.keyProvider === 'mixed');
  const manifest = {
    type: 'ce_storage_encrypted_envelopes_export', version: 1, exportScope: 'encrypted_envelopes_only',
    metadataFields: 'identity_v1',
    storageBackend: STORAGE_BACKENDS.CLOUDFLARE, sessionSlug: sessionSlugStorageKey(slug), resource: trim(resource) || 'all',
    exportedAt: new Date((deps?.now?.() || Date.now())).toISOString(),
    countScope: 'page', scannedRowCount, exportedPayloadCount: payloads.length, encryptedPayloadCount,
    partial: !!nextCursor || !!storageListError || readErrors.length > 0 || position.hadErrors,
    storageListError, readErrors, gatewayErrors: [], errors: [...(storageListError ? [storageListError] : []), ...readErrors],
    wrappedKeysIncluded: !!sessionEnvelope?.sessionKey?.wrappedKey || payloads.some((entry) => entry.wrappedKeysIncluded),
    keyProvider, deploymentKekContinuityRequired,
  };
  return {
    ok: !storageListError,
    ...(storageListError ? { status: 503, error: 'Export page is incomplete because storage could not be read. Retry this cursor with bounded backoff; stop and report the failure if it persists.' } : {}),
    cursor: nextCursor, listComplete: !nextCursor && !storageListError,
    manifest, ...(sessionEnvelope ? { sessionEnvelope } : {}), payloads,
  };
};

// Context sources: doc-library rows an upload with a context role created
// (contextSource is server-authored at upload). Rows listed as other files are
// skipped unread, so they do not count against a scan budget.
export const listContextSourceRows = async ({ env, slug, budget } = {}) => {
  const index = getStorageIndexBinding(env);
  if (!index || typeof index.list !== 'function' || typeof index.get !== 'function') return [];
  const rows = await listCloudflareMetadataRows({ index, slug, resource: 'docsContext', budget,
    skipKey: (entry) => entry?.metadata?.contextSource === false });
  return rows.map((row) => row.metadata).filter((metadata) => metadata?.contextSource === true);
};

// The Worker stores a page it read from the session's saved links
// (sessionLinkReading.js) as the add-link route stores one, as that admin.
// Publishing checks the admin against the session's current sign-in epoch, as for any context row.
export const storeSessionLinkSource = ({ env, config, slug, admin, payload, deps }) => handleCloudflareUpload({
  env, config, slug, uploaderAddress: admin, authScopes: { storage: true }, baseHeaders: new Headers(),
  expectedAuthority: { actor: admin, revision: 0, authzEpoch: readAuthorizationEpoch(config) },
  deps: createStorageRouteGateDeps({ config, env, slug, deps }),
  payload: { resource: 'docsContext', groupIds: [], uploadPolicy: null, payloadEncrypted: false, ...payload, contextOrigin: 'worker' },
});

// Sources the Worker can store as plain text: on Cloudflare storage, outside Lit encryption.
export const sessionStoresPlainContext = (config) =>
  resolveConfiguredStorageBackend({ config }) === STORAGE_BACKENDS.CLOUDFLARE &&
  resolvePayloadAccessControl(config).encryption !== PAYLOAD_ENCRYPTION_MODES.LIT;

// With `strict`, a storage error is thrown, so a caller can tell a row that
// can't be read just now from one that isn't there.
export const readContextSourceRow = async ({ env, slug, id, strict = false } = {}) => {
  const index = getStorageIndexBinding(env);
  if (!isSafeCloudflareStorageRefId(trim(id)) || typeof index?.get !== 'function') return null;
  let raw = null;
  try {
    raw = await index.get(buildIndexKey({ slug, resource: 'docsContext', id: trim(id) }));
  } catch (error) {
    if (strict) throw error;
    return null;
  }
  let metadata = null;
  try {
    metadata = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  return isObj(metadata) && metadata.contextSource === true && trim(metadata.id) === trim(id) ? metadata : null;
};

// A context source's stored bytes, decrypted. The Worker reads them for the
// session's AI, so each worker_envelope read is audited under that principal.
// With `strict`, a storage error is thrown rather than read as missing bytes.
// `prefetched` is a Map from prefetchKvPayloads that may already hold this item.
export const readContextSourceBytes = async ({ env, config, slug, metadata, maxBytes, principal = 'session-ai', strict = false, deps, prefetched } = {}) => {
  const index = getStorageIndexBinding(env);
  let bytes = await readStoredCloudflarePayloadBytes({ env, index, slug, metadata, maxBytes, strict, prefetched });
  if (!bytes) return null;
  if (isObj(metadata?.envelope)) {
    await writeStorageEnvelopeKeyReleaseAudit({
      env, slug, payloadId: trim(metadata.id), principal, conditionMatched: 'context_source', deps,
    });
    bytes = await decryptPayloadWithStorageEnvelope({
      env, config, slug, payloadId: trim(metadata.id), ciphertextBytes: bytes, envelope: metadata.envelope, deps,
    });
  }
  return toUint8Array(bytes);
};

// Removes stored records: payload first, index row last, so a failure part
// way leaves a row a retry removes rather than a payload nothing lists.
// `markWrite` lets the session coordinator count its own writes without calling itself.
export const removeCloudflareStorageRecords = async ({ env, slug, rows = [], markWrite = () => markStorageBackupWrite(env, slug) } = {}) => {
  const r2 = getStorageR2Binding(env);
  const index = getStorageIndexBinding(env);
  if (!index || typeof index.delete !== 'function') throw new Error('Cloudflare storage index binding not configured.');
  await markWrite();
  for (const metadata of rows) {
    const id = trim(metadata?.id);
    if (!isSafeCloudflareStorageRefId(id)) continue;
    if (r2 && typeof r2.delete === 'function') await r2.delete(buildObjectKey({ slug, id }));
    await index.delete(buildPayloadKey({ slug, id }));
    await index.delete(buildIndexKey({ slug, resource: trim(metadata.resource) || 'docsContext', id }));
  }
  await markWrite();
};

const namesAnotherSession = (record, slug, config) => isObj(record) && !compareIdentity({
  slug, config, suppliedSlug: record.sessionSlug, suppliedSessionId: record.sessionId || record.sessionIdHex, allowInherited: true,
});

export const storageRoute = async ({
  path, method, request, env, config, slug, uploaderAddress, authScopes, expectedAuthority, baseHeaders, checkFetchAccess, checkAiAccess, deps,
  answersChecked = false, agentKey = false, hostedAnswerAtMs, agentQuestionList = false,
} = {}) => {
  if (agentKey) deps = { ...(deps || {}), [STORAGE_AGENT_KEY]: true };
  const admins = resolveSessionAdminAddresses(config, { agentKey });
  // Never read or write a coordinator-format session's answers in KV.
  if (usesCoordinatorAnswers(config) && !sessionAnswersRouted(env, slug)) noteSessionAnswerStore(env, slug, config);
  // A read invite opens reads only: never an upload, a context addition or a field key.
  if (['/storage/read', '/storage/read-batch', '/storage/list'].includes(path)) {
    deps = { ...(deps || {}), ...groupReadInviteDeps(request, { codeReads: true }) };
  }
  if (method === 'POST' && ['/storage/response-field-key/wrap', '/storage/response-field-key/unwrap'].includes(path)) {
    // Field keys use the same lazy private-RPC setup and chain attestation as
    // payload reads; bypassing it denies members of secret-only SBT gates.
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    return responseFieldKeyRoute({
      path, request, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps: routeDeps,
      isAdmin: principal => admins.has(principal),
      authorizeSession: () => authorizeCloudflareStorageGate({
        env, config, slug, resource: 'responses', requesterAddress: uploaderAddress, authScopes, baseHeaders, deps: routeDeps,
      }),
    });
  }
  if (method === 'POST' && DRAFT_TEXT_PATHS.includes(path)) {
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    return draftTextRoute({
      path, request, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps: routeDeps,
      authorizeSession: () => authorizeCloudflareStorageGate({
        env, config, slug, resource: 'responses', requesterAddress: uploaderAddress, authScopes, baseHeaders, deps: routeDeps,
      }),
      // The check a config change passes: any session admin or the admin-hat wearer.
      isConfigAdmin: (principal) => !agentKey && deps?.validateAdmin?.({ env, slug, address: principal, config, body: {} }),
    });
  }
  if (path === '/storage/upload' && method === 'POST') {
    const maxUploadBytes = resolveMaxUploadBytes({ env, deps });
    const uploadPayload = await (deps?.readStorageUploadRequestPayload || readStorageUploadRequestPayload)(request, { maxUploadBytes });
    if (!uploadPayload?.ok) return responseJson(deps, { error: uploadPayload?.error || 'Invalid storage upload payload.' }, uploadPayload?.status || 400, baseHeaders);
    const payload = uploadPayload.payload || {};
    if (!isStorageResource(payload.resource)) return responseJson(deps, { error: 'Invalid storage resource.' }, 400, baseHeaders);
    const checked = validateStorageUploadPayload({
      resource: trim(payload.resource),
      bytes: payload.bytes,
      payloadEncrypted: payload.payloadEncrypted === true,
    });
    if (!checked.ok) return responseJson(deps, { error: checked.error }, checked.status, baseHeaders);
    // A record says which session it was made for. One made for another session would be stored here and
    // then left out by every reader, so it is refused as it arrives; one that names none is taken as before.
    const records = checked.payload
      ? [checked.payload, ...(Array.isArray(checked.payload.responses) ? checked.payload.responses : [])] : [];
    if (records.some((record) => namesAnotherSession(record, slug, config))) {
      const noun = { questions: 'question', surveys: 'survey' }[trim(payload.resource)] || 'answer';
      return responseJson(deps, {
        error: `This ${noun} was made for another session, so it was not saved here. Reload the page and try again.`,
        reason: 'record_names_another_session',
      }, 400, baseHeaders);
    }
    if (trim(payload.resource) === 'responses' && config?.interviewMode?.researchEnabled === false &&
        records.some(carriesDraftResearch)) {
      return responseJson(deps, {
        error: 'AI draft research is off for this session. Reload the page and submit without sharing drafts.',
        reason: 'interview_research_disabled',
      }, 422, baseHeaders);
    }
    // A link that signs someone in is for one person: nothing the session stores may carry one,
    // neither a record nor a text file such as a context note, nor the tags stored beside either.
    if ((checked.payload ? AGENT_SIGN_IN_CODE_IN_TEXT.test(JSON.stringify(checked.payload)) : textUploadCarriesSignInCode(payload)) ||
        AGENT_SIGN_IN_CODE_IN_TEXT.test(JSON.stringify(payload.tags || []))) {
      return responseJson(deps, {
        error: 'This holds a sign-in link, which is for one person only. Take it out and send again.', reason: 'sign_in_link_in_content',
      }, 400, baseHeaders);
    }
    // A session with its agent functions off stores nothing that says an agent made it, whoever sends it.
    if (!agentParticipationOn(config) && checked.payload?.participant?.kind === 'agent' &&
        !admins.has(normalizeAddress(uploaderAddress))) {
      return responseJson(deps, { error: 'This session has its agent functions switched off.', reason: 'agent_participation_off' }, 403, baseHeaders);
    }
    // A record that says an admin entered it by hand is stored only with an admin's grant for its source.
    const manualInput = await checkManualInputUpload({
      env, request, config, slug, payload: checked.payload, deps,
      isAdmin: (address) => admins.has(normalizeAddress(address)),
    });
    if (!manualInput.ok) return responseJson(deps, manualInput.body, manualInput.status, baseHeaders);
    // A field another account encrypted, stored here, would read as this account's answer.
    if (trim(payload.resource) === 'responses' &&
        [...responseFieldKeyOwners(checked.payload)].some((owner) => owner !== normalizeAddress(uploaderAddress))) {
      return responseJson(deps, {
        error: 'An answer can carry only fields its own account encrypted.', reason: 'response_field_owner_mismatch',
      }, 403, baseHeaders);
    }
    const backend = resolveConfiguredStorageBackend({
      config,
      requestedBackend: payload.backend,
      payloadEncrypted: payload.payloadEncrypted,
    });
    if (isArweaveStorageBackend(backend)) {
      return handleArweaveStorageUpload({ request, env, config, slug, uploaderAddress, backend, payload, baseHeaders, deps });
    }
    // A request can't move a session onto Cloudflare storage: reads below refuse it.
    if (resolveConfiguredStorageBackend({ config }) !== STORAGE_BACKENDS.CLOUDFLARE) {
      return responseJson(deps, { error: 'Storage route upload is only available for Cloudflare storage.' }, 400, baseHeaders);
    }
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    const uploaded = await handleCloudflareUpload({
      env, config, slug, uploaderAddress, authScopes, expectedAuthority, payload, parsedPayload: checked.payload || null, answersChecked, hostedAnswerAtMs,
      resourceId: checked.resourceId, baseHeaders, deps: routeDeps,
    });
    // A text file added as context gets its card once it is stored.
    if (payload.resource === 'docsContext') await cardAfterContextUpload({ response: uploaded, payload, env, config, slug, deps: routeDeps });
    return uploaded;
  }

  const configuredBackend = resolveConfiguredStorageBackend({ config });
  if (configuredBackend !== STORAGE_BACKENDS.CLOUDFLARE) {
    return responseJson(deps, {
      error: 'Storage route read/list is only available for Cloudflare storage.',
      ...(agentQuestionList && path === '/storage/list' ? { reason: 'agent_question_source_unconfigured' } : {}),
    }, 400, baseHeaders);
  }
  if (path === '/storage/context' && method === 'POST') {
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    return contextSourceRoute({
      request, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps: routeDeps, checkFetchAccess, checkAiAccess,
      // The upload's own access check, run before the Worker fetches a link's page.
      authorizeAdd: () => authorizeCloudflareStorageAccess({
        env, config, slug, resource: 'docsContext', operation: 'upload', requesterAddress: uploaderAddress, authScopes,
        metadata: null, baseHeaders, deps: routeDeps,
      }),
      store: (payload) => handleCloudflareUpload({
        env, config, slug, uploaderAddress, authScopes, expectedAuthority, baseHeaders, deps: routeDeps,
        payload: { resource: 'docsContext', groupIds: [], uploadPolicy: null, payloadEncrypted: false, ...payload, contextOrigin: 'worker' },
      }),
    });
  }
  if (path === '/storage/read' && (method === 'GET' || method === 'POST')) {
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    return handleCloudflareRead({ request, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps: routeDeps });
  }
  if (path === '/storage/read-batch' && method === 'POST') {
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    return handleCloudflareReadBatch({ request, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps: routeDeps });
  }
  if (path === '/storage/list' && (method === 'GET' || method === 'POST')) {
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    return handleCloudflareList({ request, agentQuestionList, env, config, slug, uploaderAddress, authScopes, baseHeaders, deps: routeDeps });
  }
  if (path === SESSION_ANSWERS_PATH && method === 'POST') {
    // The list and the batch read below are the storage route's own, for this
    // reader, so a page holds only what those two would give them.
    const routeDeps = createStorageRouteGateDeps({ config, env, slug, deps });
    const read = { env, config, slug, uploaderAddress, authScopes, baseHeaders: {}, deps: routeDeps };
    const origin = new URL(request.url).origin;
    return sessionAnswersPage({
      request, config, address: uploaderAddress, baseHeaders,
      json: (body, status, headers) => responseJson(deps, body, status, headers),
      list: (query, questionKeys) => handleCloudflareList({ ...read, request: new Request(`${origin}/storage/list?${query}`), questionKeys }),
      readBatch: (ids) => handleCloudflareReadBatch({
        ...read, request: new Request(`${origin}/storage/read-batch`, { method: 'POST', body: JSON.stringify({ ids }) }),
      }),
      // Who turned the Session Agent's use of their answers off, as it reads them.
      readOptOuts: () => callSessionConfigCoordinator({ env, slug, path: 'session-agent/list' }),
    });
  }
  if (path === '/storage/export-envelopes' && (method === 'GET' || method === 'POST')) {
    if (!isEnvelopeExportAuthorized({ config, requesterAddress: uploaderAddress, authScopes, deps })) {
      return responseJson(deps, { error: 'Encrypted-envelope export requires a session admin.' }, 403, baseHeaders);
    }
    const url = new URL(request.url);
    let resource = trim(url.searchParams.get('resource'));
    let cursor = url.searchParams.get('cursor') || '';
    if (method === 'POST') {
      try {
        const body = await request.clone().json();
        resource ||= trim(body?.resource);
        if (!cursor) cursor = body?.cursor ?? '';
      } catch {
        return responseJson(deps, { error: 'Invalid export request.' }, 400, baseHeaders);
      }
    }
    const result = await exportCloudflareEncryptedPayloadEnvelopes({
      env,
      config,
      slug,
      resource,
      cursor,
      includeSessionEnvelope: false,
      deps,
    });
    return responseJson(deps, result, result.ok ? 200 : (result.status || 500), baseHeaders);
  }

  return responseJson(deps, { error: 'Not found.' }, 404, baseHeaders);
};
