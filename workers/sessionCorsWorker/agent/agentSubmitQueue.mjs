import { persistDraftEditMetric } from './agentDraftEditMetrics.mjs';
import { loadSessionPolicy } from './sessionPolicyLoader.mjs';
import { safeString, safeJsonParse, nowIso, sanitizeSessionSlug } from './runtimePrimitives.mjs';
import { AGENT_EVENT_TYPES, AGENT_ACTIONS } from './constants.mjs';
import { deriveManagedDemoAccount } from './managedAccounts.mjs';
import { submitAgentResponseOnChain } from './onChainResponses.mjs';
import { withPreviousUpload } from './queuedSubmissionJournal.mjs';
import { answerRevisionIdentity } from './opaqueActions.mjs';
import { assertNoSecretShape } from './redaction.mjs';

import { normalizeAgentRatingScale } from './ratingScale.mjs';

export const SUBMIT_REQUEST_KV_PREFIX = 'telegram:submit-request:';
export const SUBMIT_REQUEST_SESSION_KV_PREFIX = 'telegram:submit-request-by-session:v1:';
export const SUBMIT_REQUEST_USER_KV_PREFIX = 'telegram:submit-request-by-user:v1:';
export const CANONICAL_ANSWER_KV_PREFIX = 'telegram:canonical-answer:v1:';
export const CANONICAL_ANSWER_SESSION_KV_PREFIX = 'telegram:canonical-answer-by-session:v1:';
export const CANONICAL_ANSWER_USER_KV_PREFIX = 'telegram:canonical-answer-by-user:v1:';
export const SUBMIT_REQUEST_TTL_SECONDS = 30 * 24 * 60 * 60;
export const AGENT_SUBMIT_QUEUE_MESSAGE_TYPE = 'telegram_submit_direct_v1';
export const SUBMIT_QUEUE_MAX_ATTEMPTS = 4;
export const SUBMIT_QUEUE_RETRY_DELAY_SECONDS = 60;
export const SUBMITTED_RESULT_STATUSES = Object.freeze([
  'direct_submitted',
  'submit_queued',
]);

export function submitRequestKvKey(requestId = '') {
  const id = safeString(requestId);
  return id ? `${SUBMIT_REQUEST_KV_PREFIX}${id}` : '';
}

export function submitRequestSessionKvPrefix(sessionSlug = '') {
  const slug = sanitizeSessionSlug(sessionSlug);
  return slug ? `${SUBMIT_REQUEST_SESSION_KV_PREFIX}${slug}:` : '';
}

export function submitRequestSessionKvKey(record = {}) {
  const prefix = submitRequestSessionKvPrefix(record.sessionSlug);
  const requestId = safeString(record.requestId);
  return prefix && requestId ? `${prefix}${requestId}` : '';
}

export function submitRequestUserKvPrefix({
  sessionSlug = '',
  telegramUserId = '',
} = {}) {
  const slug = sanitizeSessionSlug(sessionSlug);
  const userId = safeString(telegramUserId).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 128);
  return slug && userId ? `${SUBMIT_REQUEST_USER_KV_PREFIX}${slug}:${userId}:` : '';
}

export function submitRequestUserKvKey(record = {}) {
  const prefix = submitRequestUserKvPrefix({
    sessionSlug: record.sessionSlug,
    telegramUserId: record.telegramUserId,
  });
  const questionId = safeString(record.questionId).replace(/[^0-9A-Za-z._:-]/g, '').slice(0, 160);
  const requestId = safeString(record.requestId);
  return prefix && requestId ? `${prefix}${questionId || 'question'}:${requestId}` : '';
}

export function canonicalAnswerKvKey(record = {}) {
  const requestId = safeString(record.requestId || record.idempotencyKey).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 160);
  return requestId ? `${CANONICAL_ANSWER_KV_PREFIX}${requestId}` : '';
}

export function canonicalAnswerSessionKvPrefix(sessionSlug = '') {
  const slug = sanitizeSessionSlug(sessionSlug);
  return slug ? `${CANONICAL_ANSWER_SESSION_KV_PREFIX}${slug}:` : '';
}

// One person's permanent answers in a session, which outlast the 30-day
// submission index, so their answered questions stay answered.
export function canonicalAnswerUserKvPrefix({ sessionSlug = '', telegramUserId = '' } = {}) {
  const prefix = submitRequestUserKvPrefix({ sessionSlug, telegramUserId });
  return prefix ? `${CANONICAL_ANSWER_USER_KV_PREFIX}${prefix.slice(SUBMIT_REQUEST_USER_KV_PREFIX.length)}` : '';
}

export function canonicalAnswerSessionKvKey(record = {}) {
  const prefix = canonicalAnswerSessionKvPrefix(record.sessionSlug);
  const requestId = safeString(record.requestId || record.idempotencyKey).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 160);
  return prefix && requestId ? `${prefix}${requestId}` : '';
}

export function agentSubmitQueueEnabled(env = {}) {
  const config = env.AGENT_CONTEXT?.config;
  if (config?.sessionModeProfile?.authority?.mode === 'worker_canonical' || config?.agentHttp?.asyncSubmitEnabled !== true) return false;
  return env?.AGENT_RESPONSE_QUEUE && typeof env.AGENT_RESPONSE_QUEUE.send === 'function';
}

export function safeSessionSnapshotForSubmitQueue(session = {}) {
  return {
    sessionSlug: sanitizeSessionSlug(session.sessionSlug),
    sessionName: safeString(session.sessionName || session.name),
    sessionId: safeString(session.sessionId),
    sessionIdHex: safeString(session.sessionIdHex),
    ...(session.sessionModeProfile && typeof session.sessionModeProfile === 'object' && !Array.isArray(session.sessionModeProfile) ? {
      sessionModeProfile: {
        authority: { mode: safeString(session.sessionModeProfile.authority?.mode) },
        surfaces: { agentHttp: session.sessionModeProfile.surfaces?.agentHttp === true },
      },
    } : {}),
    managedAccountSubmitAllowed: session.managedAccountSubmitAllowed === true,
    sponsoredFaucetAllowed: session.sponsoredFaucetAllowed === true,
    sessionWorkerUrl: safeString(session.sessionWorkerUrl || session.workerUrl || session.corsWorkerUrl),
    surveysAddress: safeString(session.surveysAddress || session.surveyAddress),
    chainId: Number(session.chainId || 0) || undefined,
    rpcUrl: safeString(session.rpcUrl || session.defaultRpcUrl),
    additionalRpcUrl: safeString(session.additionalRpcUrl || session.fallbackRpcUrl),
  };
}

function objectOrNull(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function normalizeSubmitRecordTimestamps(record = {}) {
  const createdAt = safeString(record.createdAt || record.processedAt || record.updatedAt) || nowIso();
  return {
    ...record,
    createdAt,
  };
}

export function buildCanonicalAnswerRecord(record = {}, {
  sourceKey = '',
} = {}) {
  const requestId = safeString(record.requestId || record.idempotencyKey);
  const sessionSlug = sanitizeSessionSlug(record.sessionSlug);
  const questionId = safeString(record.questionId);
  if (!requestId || !sessionSlug || !questionId) return null;
  const createdAt = safeString(record.createdAt || record.processedAt || record.updatedAt);
  const updatedAt = safeString(record.processedAt || record.updatedAt || createdAt);
  const canonical = {
    version: 1,
    type: 'telegram_canonical_answer',
    requestId,
    idempotencyKey: safeString(record.idempotencyKey),
    status: safeString(record.status),
    lane: safeString(record.lane),
    telegramUserId: safeString(record.telegramUserId),
    username: safeString(record.username),
    languageCode: safeString(record.languageCode),
    chatId: safeString(record.chatId),
    sessionSlug,
    questionId,
    questionIdShort: safeString(record.questionIdShort),
    answerFingerprint: safeString(record.answerFingerprint),
    ...(Number.isSafeInteger(record.answerRevision) ? { answerRevision: record.answerRevision } : {}),
    answer: objectOrNull(record.answer),
    onChainAnswer: objectOrNull(record.onChainAnswer),
    answerRef: objectOrNull(record.answerRef),
    canonicalApiRequest: objectOrNull(record.canonicalApiRequest),
    onChain: objectOrNull(record.onChain),
    directSubmitAttempt: objectOrNull(record.directSubmitAttempt),
    sourceKey: safeString(sourceKey),
    createdAt,
    updatedAt,
  };
  assertNoSecretShape(canonical, "Canonical Agent answer records must not serialize secrets.");
  return canonical;
}

export function buildQueuedSubmitRecord({
  baseRecord = {},
  session = {},
  canonicalBody = {},
} = {}) {
  const record = normalizeSubmitRecordTimestamps({
    ...baseRecord,
    action: AGENT_ACTIONS.DIRECT_SUBMIT_RESPONSE,
    status: 'submit_queued',
    canonicalApiRequest: {
      method: 'POST',
      path: '/api/agent/responses/submit-request',
      status: 'queued_direct_onchain',
      body: canonicalBody,
    },
    sessionSnapshot: safeSessionSnapshotForSubmitQueue(session),
  });
  assertNoSecretShape(record, "Queued Agent submit records must not serialize secrets.");
  return record;
}

async function persistCanonicalAnswerRecord({
  kv,
  record = {},
  sourceKey = '',
} = {}) {
  if (!kv || typeof kv.put !== 'function') return { ok: false, reason: 'action_kv_unavailable' };
  const canonical = buildCanonicalAnswerRecord(record, { sourceKey });
  if (!canonical) return { ok: false, reason: 'canonical_answer_incomplete' };
  const userPrefix = canonicalAnswerUserKvPrefix(canonical);
  const keys = [
    canonicalAnswerKvKey(canonical),
    canonicalAnswerSessionKvKey(canonical),
    userPrefix ? `${userPrefix}${canonical.requestId}` : '',
  ].filter(Boolean);
  if (!keys.length) return { ok: false, reason: 'canonical_answer_key_missing' };

  // KV is eventually consistent and last-write-wins. Submit-request records are
  // rolling operational indexes with TTLs; canonical answer records intentionally
  // have no expirationTtl. Keep any KV metadata compact (<=1024 bytes) and keep
  // values bounded because Cloudflare enforces per-value size limits.
  const serialized = JSON.stringify(canonical);
  await Promise.all(keys.map((key) => kv.put(key, serialized)));
  return { ok: true, keys, record: canonical };
}

export async function persistAgentSubmitRecord({
  env = {},
  kvKey = '',
  record = {},
  repairQueuedIndexes = false,
} = {}) {
  const kv = env?.AGENT_ACTION_KV;
  if (!kv || typeof kv.put !== 'function') {
    return { ok: false, reason: 'action_kv_unavailable' };
  }
  const requestId = safeString(record.requestId);
  const canonicalKey = kvKey || submitRequestKvKey(requestId);
  if (!canonicalKey) return { ok: false, reason: 'submit_request_key_missing' };
  const storedRecord = normalizeSubmitRecordTimestamps(record);
  assertNoSecretShape(storedRecord, "Agent submit records must not serialize secrets.");
  const serialized = JSON.stringify(storedRecord);
  // Queued is a temporary receipt, never a permanent answer. Save its
  // acknowledgement first so a failed secondary write can't trigger a resend.
  if (storedRecord.status !== 'submit_queued') {
    const canonical = await persistCanonicalAnswerRecord({ kv, record: storedRecord, sourceKey: canonicalKey });
    if (!canonical.ok) return canonical;
  }
  const submitMetadata = {
    v: 1,
    t: 'submit_request',
    st: safeString(storedRecord.status).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 64),
    sg: sanitizeSessionSlug(storedRecord.sessionSlug),
    u: safeString(storedRecord.telegramUserId).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 128),
    c: safeString(storedRecord.createdAt).slice(0, 32),
  };
  assertNoSecretShape(submitMetadata, "Agent submit record metadata must not serialize secrets.");
  const putOptions = { expirationTtl: SUBMIT_REQUEST_TTL_SECONDS, metadata: submitMetadata };
  const put = async key => {
    if (repairQueuedIndexes) {
      const raw = await kv.get(key);
      if (raw != null) {
        const old = safeJsonParse(raw, null);
        // Repair only a proven predecessor. A terminal result from the same
        // generation (or an unrelated row) must never become pending again.
        if (old?.requestId !== requestId || old.status !== 'direct_submit_failed' ||
            !old.onChain?.safeToRetry || !storedRecord.previousQueueGeneration ||
            old.queueGeneration !== storedRecord.previousQueueGeneration) return;
      }
    }
    await kv.put(key, serialized, putOptions);
  };
  await put(canonicalKey);
  const indexKeys = [
    submitRequestSessionKvKey(storedRecord),
    submitRequestUserKvKey(storedRecord),
  ].filter((key) => key && key !== canonicalKey);
  await Promise.all(indexKeys.map(put));
  if (repairQueuedIndexes) return { ok: true, key: canonicalKey, indexKeys };
  if (storedRecord.draftEditMetric && storedRecord.onChain?.reason !== 'submission_in_progress') {
    const finality = {
      submit_queued: 'queued',
      direct_submitted: 'submitted',
      direct_submit_failed: 'failed',
      direct_submit_reconciliation_required: 'reconciliation_required',
    }[storedRecord.status];
    if (finality) {
      await persistDraftEditMetric({ env, record: storedRecord, finality, revision: requestId }).catch(() => null);
    }
  }
  return { ok: true, key: canonicalKey, indexKeys };
}

export async function enqueueAgentSubmitRecord({
  env = {},
  record = {},
} = {}) {
  if (!agentSubmitQueueEnabled(env)) {
    return { ok: false, skipped: true, reason: 'agent_submit_queue_disabled' };
  }
  const body = {
    type: AGENT_SUBMIT_QUEUE_MESSAGE_TYPE,
    version: 1,
    requestId: safeString(record.requestId),
    record,
  };
  assertNoSecretShape(body, "Queued Agent submit messages must not serialize secrets.");
  await env.AGENT_RESPONSE_QUEUE.send(body, { contentType: 'json' });
  return { ok: true, requestId: body.requestId };
}

export async function queueAgentSubmitRecord({
  env = {},
  record = {},
  previousGeneration = '',
} = {}) {
  const queue = env.AGENT_SERVICES?.queuedSubmit;
  if (!queue) return { ok: false, retryable: true, reason: 'submit_coordinator_unavailable' };
  const reserved = await queue('reserve', { ...normalizeSubmitRecordTimestamps(record),
    queueJournal: true, previousQueueGeneration: previousGeneration, queueGeneration: crypto.randomUUID() });
  if (!reserved.ok) return reserved;
  if (reserved.record.status !== 'submit_enqueue_pending') return { ok: true, existing: reserved.record };
  const queued = { ...reserved.record, status: 'submit_queued' };
  const sent = await enqueueAgentSubmitRecord({ env, record: queued });
  if (!sent.ok) return sent;
  const ack = await queue('ack', queued);
  if (!ack.ok) return ack;
  if (ack.record.status !== 'submit_queued') return { ok: true, existing: ack.record };
  return { ok: true, queued: true, requestId: record.requestId, replayed: reserved.replayed === true };
}

function queueAttemptPolicy(env, attempts = 1) {
  const configured = Number(env.AGENT_CONTEXT?.config?.agentHttp?.submitMaxAttempts);
  const maxAttempts = Number.isInteger(configured) && configured >= 1 && configured <= SUBMIT_QUEUE_MAX_ATTEMPTS ? configured : SUBMIT_QUEUE_MAX_ATTEMPTS;
  const attempt = Number.isInteger(Number(attempts)) && Number(attempts) >= 1 ? Number(attempts) : 1;
  const configuredDelay = Number(env.AGENT_CONTEXT?.config?.agentHttp?.submitRetryDelaySeconds);
  const baseDelay = Number.isInteger(configuredDelay) && configuredDelay >= 60 && configuredDelay <= 3600 ? configuredDelay : SUBMIT_QUEUE_RETRY_DELAY_SECONDS;
  return { attempt, maxAttempts, delaySeconds: Math.min(3600, baseDelay * 2 ** Math.min(attempt - 1, 10)) };
}

function withRetryExhaustion(outcome, policy) {
  if (outcome.retryable !== true) return outcome;
  return {
    ...outcome, safeToRetry: true, attempts: policy.attempt, maxAttempts: policy.maxAttempts,
    retryable: policy.attempt < policy.maxAttempts,
    retryExhausted: policy.attempt >= policy.maxAttempts,
  };
}

function outcomeStatus(outcome) {
  return outcome.ok === true ? 'direct_submitted'
    : outcome.retryable === true ? 'submit_queued'
      : outcome.reconciliationRequired === true ? 'direct_submit_reconciliation_required' : 'direct_submit_failed';
}

function replayResult(record) {
  return {
    ok: record.status === 'direct_submitted', requestId: record.requestId, replayed: true,
    status: record.status, retryable: false,
    reconciliationRequired: record.status === 'direct_submit_reconciliation_required' || record.onChain?.reconciliationRequired === true,
    reason: record.onChain?.reason || null, onChain: record.onChain || null,
  };
}

function sameQueuedRequest(left, right) {
  return ['requestId', 'idempotencyKey', 'sessionSlug', 'sessionId', 'questionId', 'telegramUserId', 'sourceCredentialHash', 'principalId', 'accountAddress']
    .every(key => safeString(left[key]) === safeString(right[key]));
}

function staleQueueGeneration(existing, incoming) {
  return existing?.queueGeneration && incoming?.queueGeneration && existing.queueGeneration !== incoming.queueGeneration;
}

// Whether this person has stored a newer revision of this answer, newest first.
// A head claimed for an edit that was never stored does not count, so a first
// answer that was merely retried still lands.
const NEWER_REVISIONS_CHECKED = 20;
async function newerRevisionStored({ env, kv, source }) {
  const revision = Number(source.answerRevision);
  if (!Number.isSafeInteger(revision) || revision < 1 || typeof env.AGENT_SERVICES?.readAnswerHead !== 'function') return false;
  const read = await env.AGENT_SERVICES.readAnswerHead({ sessionId: source.sessionId, sessionSlug: source.sessionSlug,
    workerOrigin: source.workerOrigin, principalId: source.principalId, questionId: source.questionId });
  if (read?.ok !== true) throw new Error(safeString(read?.reason) || 'answer_head_unreadable');
  if (read.head?.highestSettledRevision > revision) return true;
  const head = Number(read.head?.revision);
  if (!Number.isSafeInteger(head)) return false;
  for (let next = head; next > revision && next > head - NEWER_REVISIONS_CHECKED; next -= 1) {
    const { requestId } = await answerRevisionIdentity({ transport: 'telegram_bot_submit', principalId: source.principalId,
      sessionId: source.sessionId, questionId: source.questionId, revision: next });
    const stored = objectOrNull(safeJsonParse(await kv.get(canonicalAnswerKvKey({ requestId })), null));
    if (stored?.status === 'direct_submitted') return true;
  }
  return false;
}

function recoveryDiagnostics(record, reason) {
  return {
    event: 'agent_submit_recovery_required', reason, requestId: safeString(record.requestId),
    status: safeString(record.status), sessionSlug: safeString(record.sessionSlug),
    txHash: safeString(record.onChain?.txHash), storageId: safeString(record.onChain?.storageId),
    createdAt: safeString(record.createdAt), queueGeneration: safeString(record.queueGeneration),
  };
}

export async function retainOutcomeForRecovery(env, record, error) {
  // The recovery message carries only an already-decided outcome. Its consumer
  // must never authenticate, upload, fund, or broadcast, even on redelivery.
  const recovery = record.onChain?.retryable === true ? {
    ...record, status: 'direct_submit_failed',
    canonicalApiRequest: { ...record.canonicalApiRequest, status: 'direct_submit_failed' },
    onChain: { ...record.onChain, retryable: false, safeToRetry: true, recoveryReason: 'submit_result_persistence_failed' },
  } : { ...record, canonicalApiRequest: { ...record.canonicalApiRequest, status: record.status === 'direct_submitted' ? 'executed_direct_onchain' : record.status } };
  const body = { type: AGENT_SUBMIT_QUEUE_MESSAGE_TYPE, version: 1, requestId: recovery.requestId, persistenceOnly: true, record: recovery };
  let retained = false;
  try {
    assertNoSecretShape(body, 'Submit recovery messages must not serialize secrets.');
    if (typeof env.AGENT_RESPONSE_QUEUE?.send !== 'function') throw new Error('submit_recovery_queue_unavailable');
    await env.AGENT_RESPONSE_QUEUE.send(body, { contentType: 'json', delaySeconds: SUBMIT_QUEUE_RETRY_DELAY_SECONDS });
    retained = true;
  } catch {
    console.error(recoveryDiagnostics(recovery, 'submit_recovery_persistence_unavailable'));
  }
  return {
    ok: false, requestId: recovery.requestId, status: recovery.status,
    reason: 'submit_result_persistence_failed', error: safeString(error?.message || error),
    retryable: false, reconciliationRequired: record.onChain?.ok === true || record.onChain?.reconciliationRequired === true,
    persistenceOnlyQueued: retained, diagnosticsRetained: retained, onChain: recovery.onChain,
  };
}

async function persistQueueOutcome({ env, source, outcome, now }) {
  const status = outcomeStatus(outcome);
  const updated = {
    ...source, action: AGENT_ACTIONS.DIRECT_SUBMIT_RESPONSE, status,
    canonicalApiRequest: { ...source.canonicalApiRequest, status: outcome.ok === true ? 'executed_direct_onchain' : status },
    onChain: outcome, processedAt: now.toISOString(),
  };
  try {
    if (source.queueJournal) {
      const settled = await env.AGENT_SERVICES.queuedSubmit('finish', updated);
      if (!settled.ok) throw new Error(settled.reason);
      if (settled.replayed) return replayResult(settled.record);
      outcome = settled.record?.onChain || outcome;
    } else {
      if (outcome.safeToRetry === true && !outcome.submissionAttemptId) {
        // A pre-effect failure describes this delivery only. Recheck ownership so
        // it cannot mark another delivery's visible intent or outcome safe to retry.
        const raw = await env.AGENT_ACTION_KV.get(submitRequestKvKey(source.requestId));
        const latest = raw == null ? null : objectOrNull(safeJsonParse(raw, null));
        if (raw != null && (!latest || !sameQueuedRequest(latest, source))) {
          return { ok: false, requestId: source.requestId, retryable: false, reason: 'submit_request_record_invalid' };
        }
        if (staleQueueGeneration(latest, source)) return { ok: true, requestId: source.requestId, replayed: true, reason: 'stale_submit_delivery' };
        if (latest && (['direct_submitted', 'direct_submit_failed', 'direct_submit_reconciliation_required'].includes(latest.status) || latest.onChain?.reconciliationRequired === true)) {
          return replayResult(latest);
        }
      }
      if (outcome.safeToRetry && source.onChain?.safeToRetry) {
        updated.onChain = outcome = withPreviousUpload(updated, source).onChain;
      }
      const persisted = await persistAgentSubmitRecord({ env, record: updated });
      if (!persisted.ok) throw new Error(persisted.reason || 'submit_request_write_failed');
    }
  } catch (error) {
    if (outcome.retryable === true && ['worker_auth_failed', 'rating_scale_unavailable'].includes(outcome.reason)) {
      // These failures precede the intent marker. A failed status write must not
      // turn known-safe transient authentication/metadata failure into a dead end.
      return { ...outcome, ok: false, requestId: source.requestId, status, reason: 'submit_result_persistence_failed', reconciliationRequired: false, onChain: outcome };
    }
    const recovery = await retainOutcomeForRecovery(env, updated, error);
    if (outcome.ok === true && recovery.persistenceOnlyQueued) {
      // A known broadcast remains successful when only its KV projection hit
      // the per-key write limit. The delayed message repairs persistence only;
      // it must not turn this result into uncertainty or repeat external effects.
      return { ok: true, requestId: source.requestId, status, retryable: false,
        reconciliationRequired: false, projectionPending: true, persistenceOnlyQueued: true, onChain: outcome };
    }
    return recovery;
  }
  return {
    ok: outcome.ok === true, requestId: source.requestId, status, reason: outcome.reason || null,
    error: outcome.error || null, retryable: outcome.retryable === true,
    retryAfterSeconds: Number(outcome.retryAfterSeconds) || 0,
    reconciliationRequired: outcome.reconciliationRequired === true, onChain: outcome,
  };
}

export async function persistRecoveryMessage({ env, body, requireExisting = false }) {
  const record = objectOrNull(body.record);
  if (!record || safeString(body.requestId) !== safeString(record.requestId) || !record.requestId || !record.sessionSlug || !record.questionId ||
      !['direct_submitted', 'direct_submit_failed', 'direct_submit_reconciliation_required'].includes(record.status) || !objectOrNull(record.onChain)) {
    return { ok: false, retryable: false, reason: 'submit_recovery_record_invalid' };
  }
  if (record.queueJournal) {
    const result = await env.AGENT_SERVICES.queuedSubmit('finish', record);
    return result.record ? { ...replayResult(result.record), persistenceOnly: true } : result;
  }
  if (record.submissionJournal === true) {
    const result = await env.AGENT_SERVICES.recoverSubmitOutcome(record);
    return result.record ? { ...replayResult(result.record), persistenceOnly: true } : result;
  }
  try {
    const kv = env.AGENT_ACTION_KV;
    if (typeof kv?.get !== 'function' || typeof kv?.put !== 'function') throw new Error('action_kv_unavailable');
    const raw = await kv.get(submitRequestKvKey(record.requestId));
    const existing = raw == null ? null : objectOrNull(safeJsonParse(raw, null));
    if (requireExisting && !existing) return { ok: false, reason: 'submit_intent_missing' };
    if (raw != null && (!existing || !sameQueuedRequest(existing, record))) {
      return { ok: false, retryable: false, reason: 'submit_recovery_request_mismatch' };
    }
    if (staleQueueGeneration(existing, record)) return { ok: true, replayed: true, reason: 'stale_submit_recovery' };
    if (existing?.status === 'direct_submitted' && record.status !== 'direct_submitted') return replayResult(existing);
    if (existing?.status === 'direct_submit_failed' && existing.onChain?.safeToRetry !== true && record.onChain.safeToRetry === true) {
      // Legacy or unknown failures carry no proof that a submission had no effects.
      return replayResult(existing);
    }
    if ((existing?.status === 'direct_submit_reconciliation_required' || existing?.onChain?.reconciliationRequired === true) &&
        record.onChain.safeToRetry === true && (!record.onChain.submissionAttemptId || record.onChain.submissionAttemptId !== existing.onChain?.submissionAttemptId)) {
      // Failed replay reads/auth do not prove that another delivery had no side
      // effects. Only the same admitted attempt can resolve its intent as safe.
      return replayResult(existing);
    }
    if (existing?.onChain?.txHash && record.onChain?.txHash && existing.onChain.txHash !== record.onChain.txHash) {
      // Keep both known outcomes: do not overwrite the stored one, and let the
      // recovery message reach the DLQ for explicit transaction reconciliation.
      return { ok: false, requestId: record.requestId, retryable: true, persistenceOnly: true, reason: 'submit_recovery_outcome_conflict' };
    }
    const persisted = await persistAgentSubmitRecord({ env, record: { ...record, createdAt: existing?.createdAt || record.createdAt } });
    if (!persisted.ok) throw new Error(persisted.reason || 'submit_recovery_write_failed');
    return { ok: true, requestId: record.requestId, status: record.status, persistenceOnly: true };
  } catch (error) {
    return { ok: false, requestId: record.requestId, retryable: true, persistenceOnly: true, reason: 'submit_recovery_write_failed', error: safeString(error?.message || error) };
  }
}

export async function processQueuedAgentSubmitRecord({
  env = {},
  record = {},
  createdAt = null,
  now = new Date(),
  attempts = 1,
  contractFactory,
} = {}) {
  const requestId = safeString(record.requestId);
  const retryPolicy = queueAttemptPolicy(env, attempts);
  const kvKey = submitRequestKvKey(requestId);
  if (!kvKey) return { ok: false, retryable: false, reason: 'submit_request_key_missing' };
  const kv = env?.AGENT_ACTION_KV;
  if (!kv || typeof kv.get !== 'function' || typeof kv.put !== 'function') {
    return { ok: false, requestId, retryable: false, reason: 'action_kv_unavailable' };
  }
  let existing;
  try {
    // A legacy delivery may have been replaced by a journal-backed retry.
    if (record.queueJournal || (record.answerRevision && env.AGENT_SERVICES?.readSubmitRecord)) {
      const journal = await env.AGENT_SERVICES.readSubmitRecord(record);
      if (!journal.ok || (record.queueJournal && !journal.record)) {
        const outcome = withRetryExhaustion({
          ok: false,
          retryable: true,
          reason: journal.reason || 'submit_queue_reservation_missing',
        }, retryPolicy);
        if (outcome.retryable) return { ...outcome, requestId };
        return retainOutcomeForRecovery(env, { ...record, status: 'direct_submit_failed', onChain: outcome }, new Error(outcome.reason));
      }
      existing = journal.record;
    }
    if (!existing) {
      const raw = await kv.get(kvKey);
      if (raw != null) existing = objectOrNull(safeJsonParse(raw, null)) || {};
    }
  } catch (error) {
    // Do not mistake an unavailable replay check for an absent record and send again.
    const outcome = withRetryExhaustion({ ok: false, retryable: true, reason: 'submit_request_read_failed', error: safeString(error?.message || error) }, retryPolicy);
    if (outcome.retryable) return { ...outcome, requestId };
    // The failed read cannot authorize overwriting a possibly completed record.
    // Defer that comparison and terminal write to persistence-only recovery.
    return retainOutcomeForRecovery(env, { ...record, status: 'direct_submit_failed', onChain: outcome }, error);
  }
  if (existing && !sameQueuedRequest(existing, record)) {
    return { ok: false, requestId, retryable: false, reason: 'submit_request_record_invalid' };
  }
  if (existing?.queueJournal && !record.queueJournal || staleQueueGeneration(existing, record)) {
    return { ok: true, requestId, replayed: true, reason: 'stale_submit_delivery' };
  }
  if (existing?.status === 'direct_submit_failed') return replayResult(existing);
  if (existing?.status === 'direct_submitted') {
    return { ok: true, requestId, replayed: true, status: 'direct_submitted' };
  }
  if (existing?.status === 'direct_submit_reconciliation_required' || existing?.onChain?.reconciliationRequired === true) {
    return {
      ok: false, requestId, replayed: true, retryable: false, reconciliationRequired: true,
      status: existing.status, reason: existing.onChain?.reason || 'direct_submit_reconciliation_required',
      onChain: existing.onChain || null,
    };
  }
  const source = existing || record;
  const executionTime = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(executionTime.getTime())) {
    return { ok: false, requestId, retryable: false, reason: 'submit_execution_time_invalid' };
  }
  try { await env.AGENT_SERVICES.authorizeSubmit(source); }
  catch (error) {
    return persistQueueOutcome({ env, source, now: executionTime,
      outcome: withRetryExhaustion({ ok: false, safeToRetry: true, retryable: error.status === 503,
        reason: error.reason || 'queued_agent_authority_denied' }, retryPolicy) });
  }
  // A late delivery of an older revision never replaces a newer stored answer;
  // it ends here and stays in history. Nothing has been sent, so the outcome is
  // safe to retry, which rechecks the receipt: a duplicate delivery that already
  // stored this revision keeps its outcome.
  if (!source.queueJournal && await newerRevisionStored({ env, kv, source })) {
    return persistQueueOutcome({ env, source, now: executionTime,
      outcome: { ok: false, retryable: false, safeToRetry: true, reason: 'superseded_by_newer_answer' } });
  }
  const answerCreatedAt = source.createdAt || createdAt || null;
  const answer = source.onChainAnswer || source.answer;
  let canonicalQuestion;
  try {
    const { loadQuestionsForSession } = await import('./agentSessionRuntime.mjs');
    const loaded = await loadQuestionsForSession(env, source.sessionSlug, { preferredQuestionIds: [source.questionId] });
    canonicalQuestion = (loaded.questions || []).find(entry => safeString(entry.questionId || entry.id) === source.questionId);
    if (!canonicalQuestion || canonicalQuestion.locked || canonicalQuestion.encrypted || canonicalQuestion.answerable === false ||
        !['public', ''].includes(canonicalQuestion.visibility || '')) throw new Error('submission_question_unavailable');
  } catch {
    return persistQueueOutcome({ env, source, now: executionTime,
      outcome: withRetryExhaustion({ ok: false, retryable: true, reason: 'submission_question_unavailable' }, retryPolicy) });
  }
  const ratingScale = normalizeAgentRatingScale(canonicalQuestion);
  const policy = await loadSessionPolicy(env);
  const session = policy.linkedSessions.find(session => session.sessionSlug === source.sessionSlug);
  const principal = env.AGENT_CONTEXT.auth.delegation.principal;
  let account;
  try {
    account = await deriveManagedDemoAccount({
      principal,
      deploymentId: env.AGENT_CONTEXT.sessionId,
      rootSecret: env.AGENT_MANAGED_ROOT_SECRET || '',
      lifecycle: AGENT_EVENT_TYPES.ACCOUNT_CREATED,
      createdAt: answerCreatedAt,
    });
  } catch (error) {
    return persistQueueOutcome({ env, source, now: executionTime,
      outcome: { ok: false, retryable: false, safeToRetry: true, reason: 'managed_account_unavailable', error: safeString(error?.message || error) } });
  }
  let directSubmit;
  let submissionAttemptId = '';
  try {
    directSubmit = await submitAgentResponseOnChain({
      env,
      session,
      account,
      principal,
      questionRef: {
        ...canonicalQuestion,
        sessionSlug: source.sessionSlug,
        questionId: source.questionId,
        ratingScale,
      },
      answer,
      idempotencyKey: source.idempotencyKey,
      createdAt: answerCreatedAt,
      now: executionTime,
      previousOutcome: source.onChain,
      contractFactory,
      claimBroadcast: source.queueJournal ? () => env.AGENT_SERVICES.queuedSubmit('broadcast', {
        ...source, onChain: { submissionAttemptId },
      }) : null,
      beforeUpload: async () => {
        if (source.queueJournal) {
          submissionAttemptId = crypto.randomUUID();
          const admitted = await env.AGENT_SERVICES.queuedSubmit('admit', {
            ...source, status: 'direct_submit_reconciliation_required',
            onChain: { ok: false, retryable: false, reconciliationRequired: true, reason: 'submission_in_progress', stage: 'admitted', submissionAttemptId },
          });
          if (!admitted.ok) return { ...admitted, safeToRetry: true };
          if (admitted.replayed) return replayResult(admitted.record);
          // Another delivery may have completed a safe attempt since we read the journal.
          return { submissionCreatedAt: admitted.record.createdAt, previousOutcome: admitted.previousOutcome };
        }
        const raw = await kv.get(kvKey);
        const latest = raw == null ? null : objectOrNull(safeJsonParse(raw, null));
        if (raw != null && (!latest || !sameQueuedRequest(latest, source))) return { ok: false, replayed: true, retryable: false, reason: 'submit_request_record_changed' };
        if (staleQueueGeneration(latest, source)) return { ok: false, replayed: true, status: latest.status, reason: 'stale_submit_delivery' };
        if (latest && ['direct_submitted', 'direct_submit_failed', 'direct_submit_reconciliation_required'].includes(latest.status)) return replayResult(latest);
        submissionAttemptId = crypto.randomUUID();
        // Admission happens after successful auth. A visible intent blocks an
        // identical re-tap/re-delivery; KV still cannot serialize concurrent reads.
        const intent = {
          ...source, status: 'direct_submit_reconciliation_required',
          canonicalApiRequest: { ...source.canonicalApiRequest, status: 'direct_submit_reconciliation_required' },
          onChain: { ok: false, retryable: false, reconciliationRequired: true, reason: 'submission_in_progress', stage: 'admitted', submissionAttemptId },
          processedAt: executionTime.toISOString(),
        };
        const persisted = await persistAgentSubmitRecord({ env, kvKey, record: intent });
        if (!persisted.ok) throw new Error(persisted.reason || 'submit_intent_write_failed');
        return null;
      },
    });
  } catch (error) {
    directSubmit = {
      ok: false, retryable: false, reconciliationRequired: true,
      reason: 'direct_submit_outcome_unknown', error: safeString(error?.message || error),
    };
  }
  if (directSubmit.replayed) return { ...directSubmit, requestId };
  if (submissionAttemptId) directSubmit = { ...directSubmit, submissionAttemptId };
  return persistQueueOutcome({ env, source, now: executionTime, outcome: withRetryExhaustion(directSubmit, retryPolicy) });
}

export async function processAgentSubmitQueueBatch(batch = {}, env = {}) {
  const messages = Array.isArray(batch.messages) ? batch.messages : [];
  const results = [];
  for (const message of messages) {
    const body = message.body || {};
    if (body.type !== AGENT_SUBMIT_QUEUE_MESSAGE_TYPE || !body.record) {
      message.ack?.();
      results.push({ ok: true, skipped: true, reason: 'unsupported_queue_message' });
      continue;
    }
    if (body.requestId && safeString(body.requestId) !== safeString(body.record.requestId)) {
      message.ack?.();
      results.push({ ok: false, retryable: false, reason: body.persistenceOnly ? 'submit_recovery_record_invalid' : 'submit_request_record_invalid' });
      continue;
    }
    try {
      const policy = queueAttemptPolicy(env, message.attempts);
      const result = body.persistenceOnly === true
        ? await persistRecoveryMessage({ env, body })
        : await processQueuedAgentSubmitRecord({ env, record: body.record, attempts: policy.attempt });
      if (result.retryable === true) {
        message.retry?.({ delaySeconds: Math.min(86400, Math.max(policy.delaySeconds, Number(result.retryAfterSeconds) || 0)) });
        if (body.persistenceOnly === true && policy.attempt >= policy.maxAttempts) console.error(recoveryDiagnostics(body.record, 'submit_recovery_dead_letter_required'));
      }
      else message.ack?.();
      results.push(result);
    } catch (error) {
      // An unexpected failure is not a durable terminal outcome. Redelivery
      // rechecks the stored intent before any effect; acknowledging here loses
      // requests that failed before admission. Exhaustion belongs to the DLQ.
      message.retry?.({ delaySeconds: SUBMIT_QUEUE_RETRY_DELAY_SECONDS });
      results.push({
        ok: false,
        reason: 'agent_submit_queue_processing_failed',
        error: safeString(error?.message || error),
        retryable: true,
        reconciliationRequired: true,
      });
    }
  }
  return { ok: results.every((result) => result.ok !== false), results };
}
