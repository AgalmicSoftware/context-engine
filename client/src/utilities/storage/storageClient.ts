/** @file storageClient.ts */

import { arweaveClient } from '../arweave/arweaveClient.js';
import { getCorsProxyUrlOrThrow } from '../worker/corsProxy.js';
import { fetchWorkerWithAuth } from '../worker/workerAuth.js';
import { shouldFallbackToAuthenticatedFlow } from '../worker/workerAuthFallbackPolicy.js';
import { defaultStrictAllowDemoFallback } from '../worker/workerSessionResolution.js';
import { describeWorkerUnavailable, readWorkerCapabilities } from '../worker/workerCapabilities';
import { UPLOAD_IN_PROGRESS } from '../worker/coordinatorRetry';
import { toStr } from '../shared/primitives.js';
import { STORAGE_BACKENDS, isSafeCloudflareStorageRefId, normalizeStorageRef } from './storageRefs.js';
import {
  SESSION_STORAGE_PAYLOAD_ACCESS_MODES,
  normalizeSessionStorageConfig,
  resolveSessionStorageBackend,
} from './sessionStorageConfig.js';
import { withoutResearchMaterial } from './withoutResearchMaterial';
import { tr } from '../i18n/translate';

type UnknownRecord = Record<string, unknown>;

interface StorageWorkerOptions {
  sessionSlug?: unknown;
  sessionConfig?: unknown;
  context?: unknown;
  workerUrl?: unknown;
  credentialToken?: unknown;
  fetchImpl?: typeof fetch;
}

interface UploadDataToSessionStorageOptions extends StorageWorkerOptions {
  requestId?: string;
  /** A per-item rule the Worker enforces on read and list, such as admins only. */
  accessConditions?: unknown;
  tags?: unknown;
  contentType?: unknown;
  resource?: unknown;
  encrypted?: unknown;
  payloadEncrypted?: unknown;
  arweaveJwk?: unknown;
}

interface ReadSessionStorageBlobOptions extends StorageWorkerOptions {
  signal?: AbortSignal;
  storageRef?: unknown;
  /** false reads as the signed-in person first, so their admins-only items are included. */
  preferAnonymous?: boolean;
  /** false never asks the person to sign in, for reads the page makes by itself. */
  prompt?: boolean;
  /** true reads signed out and keeps a refusal, even if someone signs in meanwhile. */
  anonymousOnly?: boolean;
}

interface ListSessionStorageRefsPageOptions extends StorageWorkerOptions {
  ownResponses?: { account: string; sessionId: string };
  signal?: AbortSignal;
  resource?: unknown;
  /** 'context' lists only context sources. */
  role?: 'context';
  cursor?: unknown;
  limit?: unknown;
  /** false lists as the signed-in person first, so their admins-only items are included. */
  preferAnonymous?: boolean;
  /** false never asks the person to sign in, for lists the page loads by itself. */
  prompt?: boolean;
  /** true lists signed out and keeps a refusal, even if someone signs in meanwhile. */
  anonymousOnly?: boolean;
}

interface SessionStorageRefsPage {
  items: unknown[];
  cursor: string | null;
  listComplete: boolean;
}

export class LegacyOwnResponseListingError extends Error {
  constructor() {
    super(tr('This Worker uses the public response listing. Wait for complete session data.'));
    this.name = 'LegacyOwnResponseListingError';
  }
}

const normalizeWorkerBaseUrl = (rawUrl: unknown): string => toStr(rawUrl).trim().replace(/\/+$/, '');
const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};
const listAddresses = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(listAddresses);
  if (value && typeof value === 'object') return listAddresses(asRecord(value).addresses || asRecord(value).members);
  return typeof value === 'string' ? [value.trim().toLowerCase()] : [];
};
/** True when the context's account is one of the session config's admins. */
export const isConfiguredAdmin = (sessionConfig: unknown, context: unknown): boolean => {
  const config = asRecord(sessionConfig);
  const account = toStr(asRecord(context).account).trim().toLowerCase();
  const roles = [config.workerRoles, config.roles, asRecord(config.authorization).roles];
  return (
    !!account &&
    [
      config.adminAddress,
      config.adminAddresses,
      asRecord(config.admin).addresses,
      ...roles.map((role) => asRecord(role).admin),
    ]
      .flatMap(listAddresses)
      .includes(account)
  );
};

const requireSafeAdminMetadataUpload = async ({
  data,
  resource,
  baseUrl,
  sessionSlug,
  sessionConfig,
  context,
  credentialToken,
  fetchImpl,
}: StorageWorkerOptions & { data: unknown; resource: string; baseUrl: string }): Promise<void> => {
  const capabilities = await readWorkerCapabilities(baseUrl, toStr(sessionSlug), {
    fetchImpl,
    refreshUnavailable: true,
  });
  if (capabilities.features.includes('upload_authority_stamps')) return;
  const refusal = () =>
    new Error(
      tr(
        'This Worker cannot safely record admin corrections. Upgrade the session Worker before re-uploading an existing question or survey id.',
      ),
    );
  // A legacy Worker can still create a new id. A failed or incomplete listing
  // is not proof of absence; do not silently publish an unstamped correction.
  const record = typeof data === 'string' ? asRecord(JSON.parse(data)) : asRecord(data);
  const id = toStr(record.id || record.questionId || record.surveyID).toLowerCase();
  if (!id) throw refusal();
  const read = async (path: string): Promise<UnknownRecord> => {
    const response = credentialToken
      ? await (fetchImpl || fetch)(`${baseUrl}${path}`, {
          headers: {
            Authorization: `Bearer ${credentialToken}`,
            'X-Session-Slug': toStr(sessionSlug),
          },
        })
      : await fetchWorkerWithAuth(
          `${baseUrl}${path}`,
          { method: 'GET' },
          {
            sessionSlug,
            sessionConfig,
            context,
            workerUrl: baseUrl,
            preferAnonymous: false,
            allowDemoFallback: defaultStrictAllowDemoFallback(),
          },
        );
    if (!response.ok) throw refusal();
    return asRecord(await response.json());
  };
  try {
    let cursor = '';
    const visited = new Set<string>();
    do {
      if (visited.has(cursor)) throw refusal();
      visited.add(cursor);
      const page = await read(
        `/storage/list?resource=${resource}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      if (!Array.isArray(page.items) || typeof page.listComplete !== 'boolean') throw refusal();
      for (const item of page.items) {
        const metadataId = toStr(asRecord(asRecord(item).metadata).resourceId).toLowerCase();
        if (metadataId === id) throw refusal();
        if (!metadataId) {
          const ref = normalizeStorageRef(asRecord(item).storageRef || item);
          if (!ref) throw refusal();
          const payload = await read(`/storage/read?id=${encodeURIComponent(ref.id)}`);
          if (toStr(payload.id || payload.questionId || payload.surveyID).toLowerCase() === id) throw refusal();
        }
      }
      cursor = toStr(page.cursor);
      if (page.listComplete) {
        if (cursor) throw refusal();
        return;
      }
      if (!cursor) throw refusal();
    } while (cursor);
  } catch {
    throw refusal();
  }
};
const normalizeTags = (tags: unknown): Array<{ name: string; value: string }> =>
  (Array.isArray(tags) ? tags : [])
    .filter((tag) => tag && typeof tag === 'object')
    .map((tag) => ({
      name: toStr((tag as UnknownRecord).name).trim(),
      value: toStr((tag as UnknownRecord).value).trim(),
    }))
    .filter((tag) => tag.name && tag.value !== '');

const resolveStorageWorkerUrl = async ({
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
}: StorageWorkerOptions = {}): Promise<string> => {
  const explicit = normalizeWorkerBaseUrl(workerUrl);
  if (explicit) return explicit;
  const resolved = await getCorsProxyUrlOrThrow({
    sessionSlug,
    sessionConfig,
    context,
    allowDemoFallback: defaultStrictAllowDemoFallback(),
  });
  return normalizeWorkerBaseUrl(resolved);
};

// The Worker is still storing this answer from an earlier send, so it has not failed. Submit sends the same request
// id again, which the Worker replays rather than storing twice. Short enough for the Submit button to hold whole.
export const UPLOAD_IN_PROGRESS_MESSAGE = tr('Still saving. Press Submit again in a minute.');

const parseStorageUploadResponse = async (response: Response): Promise<UnknownRecord> => {
  const body = (await response.json().catch(() => ({}))) as UnknownRecord;
  if (!response.ok) {
    // Keep the HTTP status and the Worker's machine-readable reason (for example
    // storage_resource_id_owned) so callers can react without parsing the text.
    const reason = typeof body?.reason === 'string' ? body.reason : '';
    const message =
      reason === UPLOAD_IN_PROGRESS
        ? UPLOAD_IN_PROGRESS_MESSAGE
        : (body?.error as string) ||
          (body?.message as string) ||
          tr('Storage upload failed ({status}).', { status: response.status });
    // A session with random question IDs names the question that already has the same content.
    throw Object.assign(new Error(message), {
      status: response.status,
      reason,
      ...(typeof body?.questionId === 'string' ? { questionId: body.questionId } : {}),
      ...(body?.hidden === true ? { hidden: true } : {}),
    });
  }
  const storageRef = normalizeStorageRef(body?.storageRef || body, {
    legacyArweaveTxId: body?.arweaveTxId || body?.txId || body?.id,
  });
  // i18n-ignore: protocol error for developers
  if (!storageRef) throw new Error('Storage upload succeeded but no storageRef was returned.');
  return { ...body, storageRef, id: storageRef.id };
};

export const uploadDataToSessionStorage = async (
  data: unknown,
  format: unknown,
  {
    sessionSlug = '',
    sessionConfig = null,
    context = null,
    workerUrl = '',
    tags = [],
    contentType = '',
    resource = 'docsContext',
    encrypted = false,
    payloadEncrypted = false,
    arweaveJwk = '',
    credentialToken = '',
    requestId = '',
    accessConditions = null,
    fetchImpl = fetch,
  }: UploadDataToSessionStorageOptions = {},
): Promise<UnknownRecord> => {
  const payloadIsEncrypted = encrypted || payloadEncrypted;
  const backend = resolveSessionStorageBackend(sessionConfig, { resource, encrypted: payloadIsEncrypted });
  const normalizedTags = normalizeTags(tags);
  const storageConfig = normalizeSessionStorageConfig(sessionConfig);

  if (backend === STORAGE_BACKENDS.ARWEAVE || backend === STORAGE_BACKENDS.LIT_ARWEAVE) {
    // Arweave is public for good, so an answer goes there without its research material.
    const publicData = resource === 'responses' ? withoutResearchMaterial(data) : data;
    const txId = await arweaveClient.uploadDataToArweave(publicData, format, {
      sessionSlug,
      sessionConfig,
      context,
      tags: normalizedTags,
      contentType,
      ...(arweaveJwk ? { arweaveJwk } : {}),
    });
    const storageRef = normalizeStorageRef({
      backend,
      id: txId,
      contentType,
      resource,
      encrypted: backend === STORAGE_BACKENDS.LIT_ARWEAVE || payloadIsEncrypted,
    });
    return {
      id: txId,
      txId,
      arweaveTxId: txId,
      storageRef,
      storage: backend,
    };
  }

  if (
    storageConfig.payloadAccessControl.mode === SESSION_STORAGE_PAYLOAD_ACCESS_MODES.LIT_ENCRYPTED &&
    !payloadIsEncrypted
  ) {
    // i18n-ignore: developer error
    throw new Error('Cloudflare lit_encrypted storage requires a pre-encrypted payload before upload.');
  }

  const baseUrl = await resolveStorageWorkerUrl({ sessionSlug, sessionConfig, context, workerUrl });
  // i18n-ignore: publishUploadAuth.ts matches 'worker url is missing'
  if (!baseUrl) throw new Error('Worker URL is missing for storage upload.');
  if (resource === 'responses') {
    const capabilities = await readWorkerCapabilities(baseUrl, toStr(sessionSlug), {
      fetchImpl,
      refreshUnavailable: true,
    });
    const refusal = capabilities.session?.unavailable.find((item) => item.operation === 'submit');
    if (refusal) throw new Error(describeWorkerUnavailable(refusal.reason));
  }
  if ((resource === 'questions' || resource === 'surveys') && isConfiguredAdmin(sessionConfig, context)) {
    await requireSafeAdminMetadataUpload({
      data,
      resource,
      baseUrl,
      sessionSlug,
      sessionConfig,
      context,
      credentialToken,
      fetchImpl,
    });
  }
  const endpoint = `${baseUrl}/storage/upload`;
  const bodyContentType =
    toStr(contentType).trim() ||
    (typeof File !== 'undefined' && (data instanceof File || data instanceof Blob)
      ? data.type || 'application/octet-stream'
      : 'application/json');

  let requestInit: RequestInit;
  if (typeof File !== 'undefined' && (data instanceof File || data instanceof Blob)) {
    const form = new FormData();
    form.append('file', data, (data as File).name || 'payload.bin');
    form.append('backend', STORAGE_BACKENDS.CLOUDFLARE);
    form.append('resource', resource as string);
    form.append('contentType', bodyContentType);
    form.append('payloadEncrypted', payloadIsEncrypted ? 'true' : 'false');
    if (requestId) form.append('requestId', requestId);
    if (normalizedTags.length) form.append('tags', JSON.stringify(normalizedTags));
    if (accessConditions) form.append('accessConditions', JSON.stringify(accessConditions));
    requestInit = { method: 'POST', body: form };
  } else {
    requestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        backend: STORAGE_BACKENDS.CLOUDFLARE,
        resource,
        contentType: bodyContentType,
        payloadEncrypted: payloadIsEncrypted,
        tags: normalizedTags,
        ...(requestId ? { requestId } : {}),
        ...(accessConditions ? { accessConditions } : {}),
        data,
      }),
    };
  }

  const normalizedCredentialToken = toStr(credentialToken).trim();
  const credentialHeaders = new Headers(requestInit.headers);
  if (normalizedCredentialToken) {
    credentialHeaders.set('Authorization', `Bearer ${normalizedCredentialToken}`);
    if (toStr(sessionSlug).trim()) credentialHeaders.set('X-Group-Slug', toStr(sessionSlug).trim());
  }
  const response = normalizedCredentialToken
    ? await fetchImpl(endpoint, {
        ...requestInit,
        headers: credentialHeaders,
      })
    : await fetchWorkerWithAuth(endpoint, requestInit, {
        sessionSlug,
        sessionConfig,
        context,
        workerUrl: baseUrl,
        allowDemoFallback: defaultStrictAllowDemoFallback(),
      });
  const parsed = await parseStorageUploadResponse(response);
  return {
    ...parsed,
    storage: STORAGE_BACKENDS.CLOUDFLARE,
  };
};

export const readSessionStorageBlob = async ({
  storageRef,
  sessionSlug = '',
  sessionConfig = null,
  context = null,
  workerUrl = '',
  signal,
  preferAnonymous = true,
  prompt,
  anonymousOnly,
}: ReadSessionStorageBlobOptions = {}): Promise<Response> => {
  const ref = normalizeStorageRef(storageRef, { fallbackBackend: STORAGE_BACKENDS.CLOUDFLARE });
  // i18n-ignore: developer error
  if (!ref || ref.backend !== STORAGE_BACKENDS.CLOUDFLARE) throw new Error('Cloudflare storageRef is required.');
  const baseUrl = await resolveStorageWorkerUrl({ sessionSlug, sessionConfig, context, workerUrl });
  const endpoint = `${baseUrl}/storage/read?id=${encodeURIComponent(ref.id)}`;
  const response = await fetchWorkerWithAuth(
    endpoint,
    { method: 'GET', ...(signal ? { signal } : {}) },
    {
      sessionSlug,
      sessionConfig,
      context,
      workerUrl: baseUrl,
      allowDemoFallback: defaultStrictAllowDemoFallback(),
      preferAnonymous,
      prompt,
      ...(anonymousOnly ? { anonymousOnly } : {}),
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    // i18n-ignore: workerResponseHydration matches the (401|403) in this text to read signed out
    throw new Error(body?.error || `Storage read failed (${response.status}).`);
  }
  return response;
};

export const STORAGE_READ_BATCH_MAX_IDS = 100;

// A batch answers 200 and refuses each item on its own. When the signed-out
// try has an item refused for want of a sign-in, the batch is asked again
// signed in, under the rule a refused single read follows.
const batchNeedsSignIn = async (reply: Response): Promise<boolean> => {
  const body = (await reply.json().catch(() => null)) as UnknownRecord | null;
  for (const item of Array.isArray(body?.items) ? body.items : []) {
    const { status, error, reason } = (item || {}) as UnknownRecord;
    if (status !== 401 && status !== 403) continue;
    if (await shouldFallbackToAuthenticatedFlow(new Response(JSON.stringify({ error, reason }), { status })))
      return true;
  }
  return false;
};

/**
 * Reads up to 100 stored JSON payloads in one request (Workers that advertise
 * `storage_read_batch_v1`). Returns each payload in the order asked, or null
 * when it isn't JSON; an item the Worker refuses fails the call, as a single read would.
 * An item the batch won't return as text is read on its own.
 */
export const readSessionStorageBatch = async ({
  ids,
  sessionSlug = '',
  sessionConfig = null,
  context = null,
  workerUrl = '',
  signal,
  preferAnonymous = true,
  prompt,
  anonymousOnly,
}: Omit<ReadSessionStorageBlobOptions, 'storageRef'> & { ids: string[] }): Promise<unknown[]> => {
  // i18n-ignore: developer error
  if (!ids.length || ids.length > STORAGE_READ_BATCH_MAX_IDS) throw new Error('A batch read takes 1 to 100 ids.');
  const baseUrl = await resolveStorageWorkerUrl({ sessionSlug, sessionConfig, context, workerUrl });
  const response = await fetchWorkerWithAuth(
    `${baseUrl}/storage/read-batch`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
      ...(signal ? { signal } : {}),
    },
    {
      sessionSlug,
      sessionConfig,
      context,
      workerUrl: baseUrl,
      allowDemoFallback: defaultStrictAllowDemoFallback(),
      preferAnonymous,
      prompt,
      ...(anonymousOnly ? { anonymousOnly } : {}),
      anonymousRefused: batchNeedsSignIn,
    },
  );
  const body = (await response.json().catch(() => ({}))) as UnknownRecord;
  if (!response.ok)
    // i18n-ignore: workerResponseHydration matches the (401|403) in this text to read signed out
    throw new Error((body?.error as string) || `Storage read failed (${response.status}).`);
  const items = new Map(
    (Array.isArray(body.items) ? body.items : [])
      .filter((item): item is UnknownRecord => !!item && typeof item === 'object')
      .map((item) => [toStr(item.id), item]),
  );
  const parse = (text: string) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  return Promise.all(
    ids.map(async (id) => {
      const item = items.get(id);
      // An item stored without a text type, or left out of a full batch, is read on its own.
      if (item?.status === 415 || item?.status === 413) {
        const single = await readSessionStorageBlob({
          storageRef: { id, backend: STORAGE_BACKENDS.CLOUDFLARE },
          sessionSlug,
          sessionConfig,
          context,
          workerUrl: baseUrl,
          signal,
          preferAnonymous,
          prompt,
          anonymousOnly,
        });
        return parse(await single.text());
      }
      if (!item || item.status !== 200) {
        throw new Error(
          // i18n-ignore: workerResponseHydration matches the (401|403) in this text to read signed out
          toStr(item?.error) || `Storage read failed (${toStr(item?.status) || 'missing'}).`,
        );
      }
      return parse(toStr(item.text));
    }),
  );
};

const isListedResource = (item: unknown, resource: string): boolean => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  if (!['questions', 'surveys', 'responses'].includes(resource)) return true;
  const row = asRecord(item);
  const metadata = asRecord(row.metadata);
  if (metadata.resource && metadata.resource !== resource) return false;
  if (row.hidden === true || metadata.hidden === true)
    return resource !== 'responses' && typeof metadata.resourceId === 'string' && !!metadata.resourceId.trim();
  const ref = asRecord(row.storageRef);
  return (
    typeof ref.id === 'string' &&
    isSafeCloudflareStorageRefId(ref.id) &&
    (!ref.backend || ref.backend === STORAGE_BACKENDS.CLOUDFLARE) &&
    (!ref.resource || ref.resource === resource)
  );
};

export const listSessionStorageRefsPage = async ({
  sessionSlug = '',
  sessionConfig = null,
  context = null,
  workerUrl = '',
  resource = 'docsContext',
  role,
  cursor = null,
  limit = null,
  ownResponses,
  signal,
  preferAnonymous = !ownResponses,
  prompt,
  anonymousOnly,
}: ListSessionStorageRefsPageOptions = {}): Promise<SessionStorageRefsPage> => {
  const baseUrl = await resolveStorageWorkerUrl({ sessionSlug, sessionConfig, context, workerUrl });
  const listedResource = toStr(resource).trim() || 'docsContext';
  const params = new URLSearchParams({ resource: listedResource });
  const normalizedCursor = toStr(cursor).trim();
  const normalizedLimit = Math.trunc(Number(limit));
  if (normalizedCursor) params.set('cursor', normalizedCursor);
  if (Number.isFinite(normalizedLimit) && normalizedLimit > 0) params.set('limit', String(normalizedLimit));
  if (ownResponses) params.set('mine', 'true');
  if (role) params.set('role', role);
  const endpoint = `${baseUrl}/storage/list?${params.toString()}`;
  const response = await fetchWorkerWithAuth(
    endpoint,
    { method: 'GET', ...(signal ? { signal } : {}) },
    {
      sessionSlug,
      sessionConfig,
      context,
      workerUrl: baseUrl,
      allowDemoFallback: defaultStrictAllowDemoFallback(),
      preferAnonymous,
      prompt,
      ...(anonymousOnly ? { anonymousOnly } : {}),
    },
  );
  const body = asRecord(await response.json().catch(() => null));
  if (!response.ok)
    throw new Error((body.error as string) || tr('Storage list failed ({status}).', { status: response.status }));

  // A complete list authorizes cache eviction. Only older unscoped pages can omit listComplete.
  const { items, cursor: rawCursor, listComplete } = body;
  const nextCursor = typeof rawCursor === 'string' ? rawCursor.trim() : '';
  const valid =
    response.status === 200 &&
    body.ok !== false &&
    !body.error &&
    Array.isArray(items) &&
    (rawCursor == null || (nextCursor && nextCursor !== normalizedCursor)) &&
    (listComplete === !nextCursor || (!ownResponses && listComplete === undefined));

  const validItems = valid && items.every((item) => isListedResource(item, listedResource));

  // 0.6.2 ignores mine=true. Only its exact unscoped first page can use public-cache readiness.
  if (ownResponses) {
    if (
      valid &&
      !normalizedCursor &&
      rawCursor !== undefined &&
      !Object.hasOwn(body, 'responder') &&
      !Object.hasOwn(body, 'sessionId')
    )
      throw new LegacyOwnResponseListingError();
    if (
      !validItems ||
      toStr(body.responder).toLowerCase() !== ownResponses.account.toLowerCase() ||
      toStr(body.sessionId).toLowerCase() !== ownResponses.sessionId.toLowerCase()
    )
      throw new Error(
        tr('This Worker could not verify your complete saved answers. Check the client and Worker versions.'),
      );
  }
  if (!validItems) throw new Error(tr('Could not load session data. Please retry.'));
  return { items, cursor: nextCursor || null, listComplete: !nextCursor };
};
