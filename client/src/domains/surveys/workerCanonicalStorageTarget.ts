import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import { getUsableSessionWorkerUrl } from '../../utilities/session/sessionWorkerAvailability';
import { usesCloudflareSessionStorage } from '../../utilities/storage/sessionStorageConfig';
import { STORAGE_RESOURCE_KEYS } from '../../utilities/storage/storageRefs';

type UnknownRecord = Record<string, unknown>;
type SessionInput = { sessionConfig?: unknown; sessionSlug?: unknown };

export type WorkerCanonicalAuthoringTarget = {
  sessionConfig: UnknownRecord;
  sessionId: string;
  sessionSlug: string;
  workerUrl: string;
};

type WorkerCanonicalStorageTargetOptions = {
  requirePureWorkerCanonical?: boolean;
};

export const resolveWorkerCanonicalStorageTarget = (
  { sessionConfig, sessionSlug }: SessionInput = {},
  { requirePureWorkerCanonical = false }: WorkerCanonicalStorageTargetOptions = {},
): WorkerCanonicalAuthoringTarget => {
  if (!sessionConfig || typeof sessionConfig !== 'object' || Array.isArray(sessionConfig))
    throw new Error('worker_authoring_session_config_missing');
  const config = sessionConfig as UnknownRecord;
  const requestedSlug = canonicalizeSessionSlug(sessionSlug);
  const configuredSlug = canonicalizeSessionSlug(config.slug);
  const projection = resolveSessionCapabilityProjection(config);
  if (!projection.profileValid || !projection.isWorkerCanonical) {
    throw new Error('worker_storage_requires_valid_worker_canonical_session');
  }
  if (requirePureWorkerCanonical && !projection.isPureWorkerCanonical) {
    throw new Error('worker_authoring_requires_pure_worker_canonical_session');
  }
  if (!requestedSlug || configuredSlug !== requestedSlug) {
    throw new Error('worker_authoring_exact_session_slug_required');
  }
  const sessionId = resolveWorkerCanonicalSessionIdHex(config);
  if (!sessionId) throw new Error('worker_authoring_exact_session_identity_required');
  if (
    !usesCloudflareSessionStorage(config, { resource: STORAGE_RESOURCE_KEYS.QUESTIONS }) ||
    !usesCloudflareSessionStorage(config, { resource: STORAGE_RESOURCE_KEYS.SURVEYS })
  ) {
    throw new Error('worker_authoring_cloudflare_question_and_survey_storage_required');
  }
  const workerUrl = getUsableSessionWorkerUrl({
    slug: requestedSlug,
    sessionConfig: config,
    allowSharedFallback: false,
    requireExactWorkerSession: true,
  });
  if (!workerUrl) throw new Error('worker_authoring_exact_worker_origin_required');
  return {
    sessionConfig: config,
    sessionId,
    sessionSlug: requestedSlug,
    workerUrl,
  };
};

export const resolveWorkerCanonicalAuthoringTarget = (input: SessionInput = {}): WorkerCanonicalAuthoringTarget =>
  resolveWorkerCanonicalStorageTarget(input);

export const QUESTION_AUDIENCE_TAG = 'CE-QuestionAudience';
