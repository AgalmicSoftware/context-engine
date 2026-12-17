import { optionsOf } from '../../../../shared/questions/answerValue.mjs';
import {
  DEFAULT_RATING_SCALE,
  normalizeRatingScale,
  ratingStepFor,
} from '../../../../shared/questions/ratingScale.mjs';
import { peekCacheSync } from '../../utilities/cache/cacheScripts';
import { questionKeepsItsContent } from '../../utilities/shared/questionUtils.mjs';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import {
  STORAGE_READ_BATCH_MAX_IDS,
  listSessionStorageRefsPage,
  readSessionStorageBatch,
  readSessionStorageBlob,
} from '../../utilities/storage/storageClient';
import { isKnownPrivateSession } from '../../utilities/worker/workerGroupReadProof';
import { type WorkerCapabilities, readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import {
  STORAGE_BACKENDS,
  STORAGE_RESOURCE_KEYS,
  attachStorageRefCompatibilityFields,
  normalizeStorageRef,
  type StorageRef,
} from '../../utilities/storage/storageRefs';
import { resolveWorkerCanonicalStorageTarget, QUESTION_AUDIENCE_TAG } from './workerCanonicalStorageTarget';
import {
  WORKER_CANONICAL_CACHE_SCOPE_KEY,
  type WorkerCanonicalCacheIdentity,
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
  workerCanonicalCacheIdentityMatches,
} from '../../utilities/survey/workerCanonicalCacheIdentity';

type UnknownRecord = Record<string, unknown>;

type WorkerStoragePage = {
  items: unknown[];
  cursor: string | null;
  listComplete: boolean;
};

export type WorkerCanonicalMetadataHydrationDeps = {
  listSessionStorageRefsPage?: (options: UnknownRecord) => Promise<WorkerStoragePage>;
  readSessionStorageBlob?: (options: UnknownRecord) => Promise<Response>;
  readSessionStorageBatch?: (options: UnknownRecord & { ids: string[] }) => Promise<unknown[]>;
  readWorkerCapabilities?: (workerUrl: string, slug: string) => Promise<WorkerCapabilities>;
};

export type WorkerCanonicalMetadataHydrationInput = {
  account?: unknown;
  providerLike?: unknown;
  sessionConfig?: unknown;
  sessionSlug?: unknown;
};

type WorkerCanonicalMetadataResource = typeof STORAGE_RESOURCE_KEYS.QUESTIONS | typeof STORAGE_RESOURCE_KEYS.SURVEYS;

export type WorkerCanonicalMetadataRow = {
  createdAtMs: number;
  id: string;
  payload: UnknownRecord;
  storageRef: StorageRef;
  storageRefId: string;
  /** Only set when an admin reads published wording for a correction. */
  correctable?: boolean;
  audienceKey?: string;
  // Server-recorded upload authority; absent stamps have ordinary precedence.
  uploadAuthority?: string | null;
};

// An admin hid this id on the Worker; merges retain a tombstone.
export type WorkerCanonicalHiddenMetadataRow = {
  hidden: true;
  id: string;
};

export type WorkerCanonicalMetadataEntry = WorkerCanonicalMetadataRow | WorkerCanonicalHiddenMetadataRow;

export type WorkerCanonicalMetadataListing = {
  rows: WorkerCanonicalMetadataEntry[];
  listedStorageRefIds: ReadonlySet<string>;
};

type WorkerCanonicalMetadataMergeInput = WorkerCanonicalMetadataEntry[] | WorkerCanonicalMetadataListing;

export type WorkerCanonicalMetadataHydrationPort = {
  loadQuestions: (
    input?: WorkerCanonicalMetadataHydrationInput,
    deps?: WorkerCanonicalMetadataHydrationDeps,
  ) => Promise<WorkerCanonicalMetadataListing>;
  loadSurveys: (
    input?: WorkerCanonicalMetadataHydrationInput,
    deps?: WorkerCanonicalMetadataHydrationDeps,
  ) => Promise<WorkerCanonicalMetadataListing>;
};

type CachedVersion = {
  admin: boolean;
  uploadAuthority: string | null;
  createdAtMs: number;
  storageRefId: string;
  // Whether a plaintext question hashes to its id; null when it cannot be checked.
  verified: boolean | null;
};

const MAX_METADATA_LIST_PAGES = 50;
const METADATA_LIST_PAGE_SIZE = 100;
const MAX_METADATA_ITEMS = MAX_METADATA_LIST_PAGES * METADATA_LIST_PAGE_SIZE;
const METADATA_READ_CONCURRENCY = 8;
const METADATA_LISTING_GRACE_MS = 10 * 60 * 1000;

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// Stored payloads are any uploader's JSON, and converting an object with a
// broken toString throws, so only strings count as text here.
const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const isTextOrAbsent = (value: unknown): boolean => value == null || typeof value === 'string';

const isHiddenEntry = (entry: WorkerCanonicalMetadataEntry): entry is WorkerCanonicalHiddenMetadataRow =>
  (entry as WorkerCanonicalHiddenMetadataRow).hidden === true;

const METADATA_CACHE_NAMESPACES = {
  [STORAGE_RESOURCE_KEYS.QUESTIONS]: 'questionsCache',
  [STORAGE_RESOURCE_KEYS.SURVEYS]: 'surveysCache',
} as const;

const METADATA_REFS_FIELDS = {
  [STORAGE_RESOURCE_KEYS.QUESTIONS]: 'workerQuestionMetadataRefs',
  [STORAGE_RESOURCE_KEYS.SURVEYS]: 'workerSurveyMetadataRefs',
} as const;

// Plaintext question ids are hashes of their authoring inputs, so a version
// whose content does not hash to its id (under any id encoding) is a rewrite.
// In a session with random IDs the version's content hash, which its Worker
// holds to the question's first wording, stands in for the id. Locked
// questions keep their plaintext private, so their check is unknown (null),
// never a pass.
const questionPayloadMatchesId =
  (sessionConfig: unknown) =>
  (id: string, payload: UnknownRecord): boolean | null => {
    try {
      return questionKeepsItsContent(sessionConfig, id, payload);
    } catch {
      return false;
    }
  };

const compareStorageIds = (left: string, right: string): number => (left === right ? 0 : left < right ? -1 : 1);

// Match Worker readers: newest immutable admin stamp, otherwise earliest upload.
// Hash compatibility is diagnostic only: comparing it only for plaintext pairs
// makes mixed plaintext/locked precedence nontransitive and order-dependent.
const isPreferredVersion = (candidate: CachedVersion, current: CachedVersion | null): boolean => {
  if (!current || candidate.storageRefId === current.storageRefId) return true;
  if (candidate.admin !== current.admin) return candidate.admin;
  const age =
    candidate.createdAtMs - current.createdAtMs || compareStorageIds(candidate.storageRefId, current.storageRefId);
  return candidate.admin ? age > 0 : age < 0;
};

// Storage refs are immutable. Cached refs that already retain the server's
// authority stamp need no reread; older derived flags must be refreshed.
const readCachedStorageRefIds = (
  resource: WorkerCanonicalMetadataResource,
  sessionSlug: unknown,
  identity: WorkerCanonicalCacheIdentity,
): Set<string> => {
  const cache = peekCacheSync<UnknownRecord>(METADATA_CACHE_NAMESPACES[resource], readString(sessionSlug), {
    clone: false,
  });
  const node = isRecord(cache) ? cache[WORKER_CANONICAL_CACHE_SCOPE_KEY] : null;
  if (!isRecord(node) || !workerCanonicalCacheIdentityMatches(node, identity)) return new Set();
  const items = node[resource === STORAGE_RESOURCE_KEYS.QUESTIONS ? 'questions' : 'surveys'];
  const refs = node[METADATA_REFS_FIELDS[resource]];
  if (!isRecord(items) || !isRecord(refs)) return new Set();
  return new Set(
    Object.entries(refs)
      .filter(
        ([id, ref]) =>
          isRecord(items[id]) && isRecord(ref) && Object.prototype.hasOwnProperty.call(ref, 'uploadAuthority'),
      )
      .map(([, ref]) => readString((ref as UnknownRecord).storageRefId))
      .filter(Boolean),
  );
};

const mapWithConcurrency = async <T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
};

const readPayloadResourceId = (payload: UnknownRecord, resource: WorkerCanonicalMetadataResource): string => {
  const rawId =
    resource === STORAGE_RESOURCE_KEYS.QUESTIONS
      ? payload.id || payload.questionId || payload.questionID
      : payload.surveyID || payload.id;
  return readString(rawId).toLowerCase();
};

type ListedStorageRef = {
  metadata: UnknownRecord;
  createdAtMs: number;
  storageRef: StorageRef;
  uploadAuthority: string | null;
};

const normalizeListedStorageRef = (
  item: UnknownRecord,
  resource: WorkerCanonicalMetadataResource,
): ListedStorageRef | null => {
  const metadata = isRecord(item.metadata) ? item.metadata : {};
  const listedResource = readString(metadata.resource);
  if (listedResource && listedResource !== resource) return null;
  const rawStorageRef = isRecord(item.storageRef) ? item.storageRef : {};
  const storageRef = normalizeStorageRef(
    {
      ...rawStorageRef,
      createdAt: rawStorageRef.createdAt || metadata.createdAt,
    },
    {
      fallbackBackend: STORAGE_BACKENDS.CLOUDFLARE,
      resource,
    },
  );
  if (
    !storageRef ||
    storageRef.backend !== STORAGE_BACKENDS.CLOUDFLARE ||
    (storageRef.resource && storageRef.resource !== resource)
  ) {
    return null;
  }
  const createdAtMs = Date.parse(readString(metadata.createdAt || storageRef.createdAt));
  return {
    metadata,
    createdAtMs: Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : 0,
    storageRef,
    uploadAuthority: typeof metadata.uploadAuthority === 'string' ? metadata.uploadAuthority : null,
  };
};

const readHiddenMarkerId = (item: UnknownRecord, resource: WorkerCanonicalMetadataResource): string => {
  const metadata = isRecord(item.metadata) ? item.metadata : {};
  if (item.hidden !== true && metadata.hidden !== true) return '';
  if (readString(metadata.resource) && readString(metadata.resource) !== resource) return '';
  return readString(metadata.resourceId).toLowerCase();
};

const payloadMatchesTarget = (
  payload: UnknownRecord,
  {
    sessionId,
    sessionSlug,
  }: {
    sessionId: string;
    sessionSlug: string;
  },
): boolean => {
  const payloadSlug = readString(payload.sessionSlug);
  const rawPayloadSessionId = readString(payload.sessionId);
  const payloadSessionId = normalizeWorkerCanonicalSessionIdHex(rawPayloadSessionId);
  return (
    payloadSlug === sessionSlug &&
    canonicalizeSessionSlug(payloadSlug) === sessionSlug &&
    (!rawPayloadSessionId || payloadSessionId === sessionId)
  );
};

export const loadWorkerCanonicalMetadata = async (
  resource: WorkerCanonicalMetadataResource,
  input: WorkerCanonicalMetadataHydrationInput = {},
  deps: WorkerCanonicalMetadataHydrationDeps = {},
  purpose: 'hydrate' | 'wording' = 'hydrate',
): Promise<WorkerCanonicalMetadataListing> => {
  const target = resolveWorkerCanonicalStorageTarget({
    sessionConfig: input.sessionConfig,
    sessionSlug: input.sessionSlug,
  });
  const listPage = deps.listSessionStorageRefsPage || listSessionStorageRefsPage;
  const readBlob = deps.readSessionStorageBlob || readSessionStorageBlob;
  const context = {
    account: input.account,
    providerLike: input.providerLike,
  };
  // A valid invitation can return a successful, shorter list. Older questions
  // can still require a sign-in, so use the member's authority from the start.
  const readTarget = {
    sessionSlug: target.sessionSlug,
    sessionConfig: target.sessionConfig,
    context,
    workerUrl: target.workerUrl,
    ...(input.account && (purpose === 'wording' || isKnownPrivateSession(target.workerUrl, target.sessionSlug))
      ? { preferAnonymous: false }
      : {}),
  };
  const listedItems: UnknownRecord[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;

  for (let pageIndex = 0; pageIndex < MAX_METADATA_LIST_PAGES; pageIndex += 1) {
    const page = await listPage({
      ...readTarget,
      resource,
      cursor,
      limit: METADATA_LIST_PAGE_SIZE,
    });
    const pageItems = Array.isArray(page.items) ? page.items.filter(isRecord) : [];
    listedItems.push(...pageItems);
    if (listedItems.length > MAX_METADATA_ITEMS) {
      throw new Error('worker_metadata_storage_item_limit_exceeded');
    }
    if (page.listComplete) break;
    const nextCursor = readString(page.cursor);
    if (!nextCursor || seenCursors.has(nextCursor)) {
      throw new Error('worker_metadata_storage_invalid_cursor');
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
    if (pageIndex === MAX_METADATA_LIST_PAGES - 1) {
      throw new Error('worker_metadata_storage_page_limit_exceeded');
    }
  }

  const cachedStorageRefIds =
    purpose === 'wording'
      ? new Set<string>()
      : readCachedStorageRefIds(
          resource,
          input.sessionSlug,
          resolveWorkerCanonicalCacheIdentity({
            sessionConfig: target.sessionConfig,
            sessionSlug: target.sessionSlug,
            reader: input.account,
          }),
        );
  const hiddenIds = new Set<string>();
  const uniqueItems: ListedStorageRef[] = [];
  const seenStorageRefs = new Set<string>();
  listedItems.forEach((item) => {
    const hiddenId = readHiddenMarkerId(item, resource);
    if (hiddenId) {
      hiddenIds.add(hiddenId);
      return;
    }
    const normalized = normalizeListedStorageRef(item, resource);
    const storageRefId = readString(normalized?.storageRef.id);
    if (!normalized || !storageRefId || seenStorageRefs.has(storageRefId)) return;
    seenStorageRefs.add(storageRefId);
    if (!cachedStorageRefIds.has(storageRefId)) uniqueItems.push(normalized);
  });

  const toRow = (
    { createdAtMs, storageRef, uploadAuthority, metadata }: ListedStorageRef,
    payload: unknown,
  ): WorkerCanonicalMetadataRow | null => {
    if (!isRecord(payload) || !payloadMatchesTarget(payload, target)) return null;
    // A non-text title crashes survey views; such a row cannot be a survey.
    if (resource === STORAGE_RESOURCE_KEYS.SURVEYS && typeof payload.title !== 'string') return null;
    // Likewise a non-text prompt or type crashes question cards.
    if (
      resource === STORAGE_RESOURCE_KEYS.QUESTIONS &&
      !(isTextOrAbsent(payload.prompt) && isTextOrAbsent(payload.type))
    ) {
      return null;
    }
    const id = readPayloadResourceId(payload, resource);
    if (!id || hiddenIds.has(id)) return null;
    if (purpose === 'wording') {
      // Keep the original JSON. A cache row has extra compatibility fields
      // that must never be written back to the session.
      const access = isRecord(metadata.payloadAccessControl) ? metadata.payloadAccessControl : {};
      const correctable =
        uploadAuthority === 'admin' &&
        metadata.resourceId === id &&
        payload.id === id &&
        metadata.encrypted === false &&
        access.encryption === 'none' &&
        ![payload, metadata, access].some((row) => row.groupIds || row.accessConditions || row.groupId) &&
        typeof payload.prompt === 'string' &&
        !!payload.prompt.trim() &&
        questionPayloadMatchesId(input.sessionConfig)(id, payload) !== null;
      const tags = Array.isArray(metadata.tags) ? metadata.tags.filter(isRecord) : [];
      const audienceKey = readString(tags.find((tag) => tag.name === QUESTION_AUDIENCE_TAG)?.value);
      return {
        createdAtMs,
        id,
        payload,
        storageRef,
        storageRefId: storageRef.id,
        uploadAuthority,
        correctable,
        audienceKey,
      };
    }
    const compatiblePayload = attachStorageRefCompatibilityFields(
      {
        ...payload,
        id,
        ...(resource === STORAGE_RESOURCE_KEYS.QUESTIONS ? {} : { surveyID: id }),
        sessionId: target.sessionId,
        sessionSlug: target.sessionSlug,
        sessionSlugExplicit: true,
        source: 'worker-session-storage',
        storageRef,
      },
      { resource },
    );
    return {
      createdAtMs,
      id,
      payload: compatiblePayload,
      storageRef,
      storageRefId: storageRef.id,
      uploadAuthority,
    };
  };
  // A Worker that reads up to a hundred items in one request gets them that way;
  // older Workers are read one item at a time, a few at once.
  const batched =
    uniqueItems.length > 0 &&
    (
      await (deps.readWorkerCapabilities || readWorkerCapabilities)(readString(target.workerUrl), target.sessionSlug)
    ).features.includes('storage_read_batch_v1');
  const readBatch = deps.readSessionStorageBatch || readSessionStorageBatch;
  const readRows: (WorkerCanonicalMetadataRow | null)[] = [];
  if (batched) {
    for (let offset = 0; offset < uniqueItems.length; offset += STORAGE_READ_BATCH_MAX_IDS) {
      const chunk = uniqueItems.slice(offset, offset + STORAGE_READ_BATCH_MAX_IDS);
      const payloads = await readBatch({ ...readTarget, ids: chunk.map((item) => readString(item.storageRef.id)) });
      chunk.forEach((item, index) => readRows.push(toRow(item, payloads[index])));
    }
  } else {
    readRows.push(
      ...(await mapWithConcurrency(uniqueItems, METADATA_READ_CONCURRENCY, async (item) =>
        toRow(item, await (await readBlob({ ...readTarget, storageRef: item.storageRef })).json().catch(() => null)),
      )),
    );
  }
  const rows = readRows
    .filter((row): row is WorkerCanonicalMetadataRow => !!row)
    .sort(
      (left, right) =>
        left.createdAtMs - right.createdAtMs ||
        compareStorageIds(left.storageRefId, right.storageRefId) ||
        compareStorageIds(left.id, right.id),
    );
  return {
    rows: [...[...hiddenIds].map((id): WorkerCanonicalHiddenMetadataRow => ({ hidden: true, id })), ...rows],
    listedStorageRefIds: seenStorageRefs,
  };
};

const createWorkerQuestionCacheNode = (): UnknownRecord => ({
  questionsLatestBlock: 0,
  questionsDiscoveryCheckpointBlock: 0,
  questions: {},
  questionResponses: {},
  questionResponsesMeta: {},
  pendingQuestionMetadata: {},
  questionResponsesLatestBlock: 0,
  arweaveTxCache: {},
  arweaveTxFailureCache: {},
  questionHydrationMeta: {},
  workerQuestionMetadataRefs: {},
  workerQuestionMetadataTombstones: {},
});

const createWorkerSurveyCacheNode = (): UnknownRecord => ({
  surveysLatestBlock: 0,
  surveys: {},
  surveyResponses: {},
  surveyResponsesLatestBlock: {},
  pendingSurveyMetadata: {},
  workerSurveyMetadataRefs: {},
  workerSurveyMetadataTombstones: {},
});

const readCachedVersion = (ref: unknown, verifyCachedItem: () => boolean | null): CachedVersion | null => {
  if (!isRecord(ref)) return null;
  return {
    admin: ref.uploadAuthority === 'admin',
    uploadAuthority: typeof ref.uploadAuthority === 'string' ? ref.uploadAuthority : null,
    createdAtMs: Number(ref.createdAtMs || 0),
    storageRefId: readString(ref.storageRefId),
    // Always re-check the cached copy: older refs have no flag, or a flag that
    // counted a locked rewrite as verified.
    verified: verifyCachedItem(),
  };
};

const mergeMetadataEntries = ({
  listing,
  tombstones,
  items,
  pending,
  refs,
  toItem,
  verify,
}: {
  listing: WorkerCanonicalMetadataMergeInput;
  tombstones: UnknownRecord;
  items: UnknownRecord;
  pending: UnknownRecord;
  refs: UnknownRecord;
  toItem: (row: WorkerCanonicalMetadataRow, base: UnknownRecord) => UnknownRecord;
  verify: (id: string, payload: UnknownRecord) => boolean | null;
}): void => {
  const entries = Array.isArray(listing) ? listing : listing.rows;
  const hiddenIds = new Set(entries.filter(isHiddenEntry).map((entry) => entry.id));
  // Only a complete catalog can undo a hide; empty local merges preserve it.
  if (!Array.isArray(listing)) {
    Object.keys(tombstones).forEach((id) => {
      if (!hiddenIds.has(id)) delete tombstones[id];
    });
    const oldestRecentWrite = Date.now() - METADATA_LISTING_GRACE_MS;
    // Remove inaccessible winners before comparing incoming versions, so an
    // older accessible upload can become current. KV may lag recent writes.
    new Set([...Object.keys(items), ...Object.keys(refs)]).forEach((id) => {
      const ref = isRecord(refs[id]) ? refs[id] : {};
      const item = isRecord(items[id]) ? items[id] : {};
      const storageRef = isRecord(item.storageRef) ? item.storageRef : {};
      const storageRefId = readString(ref.storageRefId || storageRef.id);
      const createdAtMs = Number(ref.createdAtMs || item.createdAtMs || Date.parse(readString(storageRef.createdAt)));
      if (
        !storageRefId ||
        listing.listedStorageRefIds.has(storageRefId) ||
        Object.prototype.hasOwnProperty.call(pending, id) ||
        createdAtMs >= oldestRecentWrite
      )
        return;
      delete items[id];
      delete refs[id];
    });
  }
  hiddenIds.forEach((id) => {
    tombstones[id] = true;
    delete items[id];
    delete refs[id];
    delete pending[id];
  });
  entries.forEach((entry) => {
    if (isHiddenEntry(entry) || tombstones[entry.id] === true) return;
    const existing = isRecord(items[entry.id]) ? (items[entry.id] as UnknownRecord) : null;
    const current = readCachedVersion(refs[entry.id], () => (existing ? verify(entry.id, existing) : null));
    const candidate: CachedVersion = {
      admin: entry.uploadAuthority === 'admin',
      uploadAuthority: entry.uploadAuthority ?? null,
      createdAtMs: entry.createdAtMs,
      storageRefId: entry.storageRefId,
      verified: verify(entry.id, entry.payload),
    };
    if (!isPreferredVersion(candidate, current)) return;
    // Refresh the same version in place; a different version replaces the
    // cached copy outright so none of the old version's fields linger.
    const base = existing && current?.storageRefId === entry.storageRefId ? existing : {};
    items[entry.id] = toItem(entry, base);
    refs[entry.id] = candidate;
    delete pending[entry.id];
  });
  // Worker readers list items oldest current version first. An object keeps
  // an id where its first version put it, so put the versioned ids back in
  // that order; ids without a stored version keep their places.
  const ids = Object.keys(items);
  const versionOf = (id: string): UnknownRecord => refs[id] as UnknownRecord;
  const versionedIds = ids.filter((id) => isRecord(refs[id]));
  const orderedIds = [...versionedIds].sort(
    (left, right) =>
      (Number(versionOf(left).createdAtMs) || 0) - (Number(versionOf(right).createdAtMs) || 0) ||
      compareStorageIds(readString(versionOf(left).storageRefId), readString(versionOf(right).storageRefId)),
  );
  if (orderedIds.every((id, index) => id === versionedIds[index])) return;
  const reordered = { ...items };
  let next = 0;
  ids.forEach((id) => delete items[id]);
  ids.forEach((id) => {
    const placed = isRecord(refs[id]) ? orderedIds[next++] : id;
    items[placed] = reordered[placed];
  });
};

// sessionConfig: the session's settings, which say whether its question IDs are random.
export const mergeWorkerCanonicalQuestionMetadata = (
  current: unknown,
  rows: WorkerCanonicalMetadataMergeInput,
  identity: WorkerCanonicalCacheIdentity,
  sessionConfig: unknown = null,
): UnknownRecord => {
  const next = isRecord(current) ? { ...current } : {};
  const cachedNetwork = isRecord(next[WORKER_CANONICAL_CACHE_SCOPE_KEY])
    ? (next[WORKER_CANONICAL_CACHE_SCOPE_KEY] as UnknownRecord)
    : createWorkerQuestionCacheNode();
  const existingNetwork = workerCanonicalCacheIdentityMatches(cachedNetwork, identity)
    ? cachedNetwork
    : createWorkerQuestionCacheNode();
  const network = { ...existingNetwork };
  const questions = isRecord(network.questions) ? { ...network.questions } : {};
  const pending = isRecord(network.pendingQuestionMetadata) ? { ...network.pendingQuestionMetadata } : {};
  const refs = isRecord(network.workerQuestionMetadataRefs) ? { ...network.workerQuestionMetadataRefs } : {};
  const tombstones = isRecord(network.workerQuestionMetadataTombstones)
    ? { ...network.workerQuestionMetadataTombstones }
    : {};

  mergeMetadataEntries({
    listing: rows,
    tombstones,
    items: questions,
    pending,
    refs,
    toItem: (row, base) => ({
      ...base,
      ...row.payload,
      id: row.id,
      ...(Object.hasOwn(row.payload, 'options') ? { options: optionsOf(row.payload) } : {}),
    }),
    verify: questionPayloadMatchesId(sessionConfig),
  });

  next[WORKER_CANONICAL_CACHE_SCOPE_KEY] = withWorkerCanonicalCacheIdentity(
    {
      ...createWorkerQuestionCacheNode(),
      ...network,
      questions,
      pendingQuestionMetadata: pending,
      workerQuestionMetadataRefs: refs,
      workerQuestionMetadataTombstones: tombstones,
    },
    identity,
  );
  return next;
};

export const mergeWorkerCanonicalSurveyMetadata = (
  current: unknown,
  rows: WorkerCanonicalMetadataMergeInput,
  identity: WorkerCanonicalCacheIdentity,
): UnknownRecord => {
  const next = isRecord(current) ? { ...current } : {};
  const cachedNetwork = isRecord(next[WORKER_CANONICAL_CACHE_SCOPE_KEY])
    ? (next[WORKER_CANONICAL_CACHE_SCOPE_KEY] as UnknownRecord)
    : createWorkerSurveyCacheNode();
  const existingNetwork = workerCanonicalCacheIdentityMatches(cachedNetwork, identity)
    ? cachedNetwork
    : createWorkerSurveyCacheNode();
  const network = { ...existingNetwork };
  const surveys = isRecord(network.surveys) ? { ...network.surveys } : {};
  const pending = isRecord(network.pendingSurveyMetadata) ? { ...network.pendingSurveyMetadata } : {};
  const refs = isRecord(network.workerSurveyMetadataRefs) ? { ...network.workerSurveyMetadataRefs } : {};
  const tombstones = isRecord(network.workerSurveyMetadataTombstones)
    ? { ...network.workerSurveyMetadataTombstones }
    : {};

  mergeMetadataEntries({
    listing: rows,
    tombstones,
    items: surveys,
    pending,
    refs,
    toItem: (row, base) => ({ ...base, ...row.payload, id: row.id, surveyID: row.id }),
    verify: () => true,
  });

  next[WORKER_CANONICAL_CACHE_SCOPE_KEY] = withWorkerCanonicalCacheIdentity(
    {
      ...createWorkerSurveyCacheNode(),
      ...network,
      surveys,
      pendingSurveyMetadata: pending,
      workerSurveyMetadataRefs: refs,
      workerSurveyMetadataTombstones: tombstones,
    },
    identity,
  );
  return next;
};

export const loadWorkerCanonicalQuestions = (
  input: WorkerCanonicalMetadataHydrationInput = {},
  deps: WorkerCanonicalMetadataHydrationDeps = {},
): Promise<WorkerCanonicalMetadataListing> => loadWorkerCanonicalMetadata(STORAGE_RESOURCE_KEYS.QUESTIONS, input, deps);

export const loadWorkerCanonicalSurveys = (
  input: WorkerCanonicalMetadataHydrationInput = {},
  deps: WorkerCanonicalMetadataHydrationDeps = {},
): Promise<WorkerCanonicalMetadataListing> => loadWorkerCanonicalMetadata(STORAGE_RESOURCE_KEYS.SURVEYS, input, deps);

// The authoring inputs a question id is hashed from, compared exactly: the
// hash trims and lowercases the prompt, skips options for most types and joins
// multichoice options with commas, so equal ids can hide different questions.
// Surrounding spaces in the prompt or options are ignored, as the hash ignores
// them, and voice credits may be stored as text ("120"); everything else,
// including case, must match. The id leaves out a rating's scale, so the scale
// is compared here: a different scale is a different question.
const trimText = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);
const readVoiceCredits = (value: unknown): number =>
  value == null ? 99 : typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
const readRatingMeaning = (payload: UnknownRecord): unknown[] | null => {
  if (payload.type !== 'rating') return null;
  const { min, max, minLabel, maxLabel } = normalizeRatingScale(payload) || DEFAULT_RATING_SCALE;
  return [min, max, ratingStepFor(payload), minLabel, maxLabel];
};
const readQuestionAuthoringInputs = (payload: UnknownRecord): string =>
  JSON.stringify([
    payload.type,
    trimText(payload.prompt),
    Array.isArray(payload.options) ? payload.options.map(trimText) : [],
    !!(payload.singleSelect || payload.oneSelectionOnly),
    readVoiceCredits(payload.voiceCredits),
    readRatingMeaning(payload),
  ]);

// Loads the session's questions once and returns a check for whether readers
// already see a given question under its id: a stored Worker version won that
// id and has exactly the same authoring inputs. Response hydration also writes
// placeholder questions from responders' payloads; those have no stored version
// and never match. Locked or unknown questions never match either.
export const loadWorkerCanonicalQuestionMatcher = async (
  input: WorkerCanonicalMetadataHydrationInput = {},
  deps: WorkerCanonicalMetadataHydrationDeps = {},
): Promise<(question: UnknownRecord) => boolean> => {
  const target = resolveWorkerCanonicalStorageTarget({
    sessionConfig: input.sessionConfig,
    sessionSlug: input.sessionSlug,
  });
  const rows = await loadWorkerCanonicalQuestions(input, deps);
  const cache = peekCacheSync<UnknownRecord>(
    METADATA_CACHE_NAMESPACES[STORAGE_RESOURCE_KEYS.QUESTIONS],
    readString(input.sessionSlug),
    { clone: false },
  );
  const identity = resolveWorkerCanonicalCacheIdentity({
    sessionConfig: target.sessionConfig,
    sessionSlug: target.sessionSlug,
    reader: input.account,
  });
  const node = mergeWorkerCanonicalQuestionMetadata(cache, rows, identity, target.sessionConfig)[
    WORKER_CANONICAL_CACHE_SCOPE_KEY
  ];
  const questions = isRecord(node) && isRecord(node.questions) ? node.questions : {};
  const refs =
    isRecord(node) && isRecord(node[METADATA_REFS_FIELDS[STORAGE_RESOURCE_KEYS.QUESTIONS]])
      ? (node[METADATA_REFS_FIELDS[STORAGE_RESOURCE_KEYS.QUESTIONS]] as UnknownRecord)
      : {};
  return (question) => {
    const id = readPayloadResourceId(question, STORAGE_RESOURCE_KEYS.QUESTIONS);
    const stored = id ? questions[id] : null;
    return (
      isRecord(refs[id]) &&
      isRecord(stored) &&
      questionPayloadMatchesId(target.sessionConfig)(id, question) === true &&
      readQuestionAuthoringInputs(stored) === readQuestionAuthoringInputs(question)
    );
  };
};

export const workerCanonicalMetadataHydrationPort: WorkerCanonicalMetadataHydrationPort = {
  loadQuestions: loadWorkerCanonicalQuestions,
  loadSurveys: loadWorkerCanonicalSurveys,
};
