import { safeJsonParse, safeString, sanitizeSessionSlug } from './runtimePrimitives.mjs';
import { selectCanonicalStorageVersions } from '../../../shared/storage/canonicalStorageVersions.mjs';
import { listCachedSessionQuestions, payloadConcurrency } from './sessionQuestions.mjs';
import { loadSessionPolicy } from './sessionPolicyLoader.mjs';
import { MAX_WORKER_QUESTION_LIST_PAGES } from './runtimeCore.mjs';
import { blockedQuestionIds } from '../blockedQuestionIds.js';
import { normalizePreloadedQuestionRecord, selectWorkerCloudflareQuestionItems, questionIsPayloadUnavailable, cloudflareQuestionItemHasInlinePayload, questionRecordMalformedReason, orderQuestionsForPresentationWithSummary, withSkippedMalformed, orderQuestionsForPresentation, withAgentProposedQuestions } from './hostedQuestionNormalization.mjs';

export function sessionUsesWorkerBackedQuestions(session) {
  return session.sessionModeProfile?.authority?.mode === 'worker_canonical';
}

export async function buildWorkerStorageAuth({ env }) {
  if (env.AGENT_SERVICES.questionReader) return { ok: true, read: await env.AGENT_SERVICES.questionReader() };
  await env.AGENT_SERVICES.current();
  return { ok: true, internal: true, workerUrl: env.AGENT_CONTEXT.origin };
}

export async function fetchWorkerCloudflareJson({ env, path, auth, body: requestBody }) {
  let response;
  try {
    response = await (auth?.read ? auth.read(path, requestBody) : env.AGENT_SERVICES.storage(path));
  } catch (error) {
    if (error?.status && error.status < 500) throw error;
    return { ok: false, reason: 'agent_storage_unavailable', status: 503 };
  }
  const body = await response.json().catch(() => null);
  if (response.status === 400 && body?.reason === 'agent_question_source_unconfigured') {
    return { ok: false, status: response.status, reason: body.reason };
  }
  return response.ok ? { ok: true, body } : { ok: false, status: response.status, reason: 'agent_storage_read_denied' };
}

export async function loadWorkerCloudflareQuestions({
  env = {},
  session = {},
  questionLimit = 0,
  preferredQuestionIds = [],
  requestedQuestionIds,
  deferPlainQuestions = false,
  fetchImpl = env.QUESTION_FETCH || env.REGISTRY_FETCH || globalThis.fetch,
} = {}) {
  const sessionSlug = sanitizeSessionSlug(session.sessionSlug || session.slug);
  let auth = null;
  try {
    auth = await buildWorkerStorageAuth({ env, session, fetchImpl });
  } catch (error) {
    return {
      ok: false,
      reason: 'hosted_cloudflare_questions_list_failed',
      authReason: 'session_worker_auth_failed',
      error: safeString(error?.message || error),
      questions: [],
    };
  }
  if (!auth?.ok) {
    return {
      ok: false,
      reason: 'hosted_cloudflare_questions_list_failed',
      authReason: safeString(auth?.reason),
      questions: [],
    };
  }
  const items = [];
  const seenCursors = new Set();
  let cursor = '';
  let listComplete = false;
  for (let page = 0; page < MAX_WORKER_QUESTION_LIST_PAGES && !listComplete; page += 1) {
    const query = new URLSearchParams({ resource: 'questions', limit: '100', ...(cursor ? { cursor } : {}) });
    const listed = await fetchWorkerCloudflareJson({
      auth,
      path: `/storage/list?${query}`,
      env,
      fetchImpl,
    });
    if (!listed.ok || !Array.isArray(listed.body?.items)) {
      return {
        ok: false,
        reason: listed.reason === 'agent_question_source_unconfigured' && !cursor ? listed.reason : 'hosted_cloudflare_questions_list_failed',
        error: listed.error,
        status: listed.status || 0,
        questions: [],
      };
    }
    items.push(...listed.body.items);
    cursor = safeString(listed.body?.cursor);
    // A filtered page can be empty and still continue.
    listComplete = listed.body?.listComplete === true;
    if (!listComplete && (!cursor || seenCursors.has(cursor))) {
      return {
        ok: false,
        reason: 'hosted_cloudflare_questions_list_failed',
        error: 'Worker question list cursor is missing or repeated.',
        questions: [],
      };
    }
    seenCursors.add(cursor);
  }
  if (!listComplete) return { ok: false, reason: 'agent_questions_list_incomplete', questions: [] };
  // Every upload of a question shares its id; present only the version each
  // reader chooses. Rows stored before resourceId was recorded pass through.
  const versionOf = (item) => ({
    resourceId: safeString(item?.metadata?.resourceId),
    createdAtMs: Date.parse(safeString(item?.metadata?.createdAt)) || 0,
    storageRefId: safeString(item?.storageRef?.id || item?.id),
    uploadAuthority: item?.metadata?.uploadAuthority,
  });
  const listedVersions = items.filter((item) => item?.hidden !== true).map(versionOf);
  const currentRefs = new Set(selectCanonicalStorageVersions(listedVersions).map((version) => version.storageRefId));
  // Hidden questions are skipped before reading, so one whose object is lost cannot
  // make the list read as incomplete. Rows with no resourceId are filtered after.
  const blocked = new Set(blockedQuestionIds(env.AGENT_CONTEXT?.config));
  const requested = Array.isArray(requestedQuestionIds) ? new Set(requestedQuestionIds.map(id => safeString(id).toLowerCase())) : null;
  const currentItems = items.filter((item) => {
    const version = versionOf(item);
    return item?.hidden !== true && !blocked.has(version.resourceId.toLowerCase()) &&
      (!version.resourceId || currentRefs.has(version.storageRefId) && (!requested || requested.has(version.resourceId.toLowerCase())));
  });
  const selectedItems = selectWorkerCloudflareQuestionItems(currentItems, {
    questionLimit,
    preferredQuestionIds,
  });
  const read = selected => readCloudflareQuestions({ env, sessionSlug, auth, fetchImpl, versionOf, selectedItems: selected });
  if (deferPlainQuestions && currentItems.length && currentItems.every(item => item.metadata?.plainQuestion === true)) {
    // Immutable references bind the cursor to this exact ordered catalog.
    // Read answers' definitions for progress and hydrate the emitted page.
    const byId = new Map(currentItems.map(item => [versionOf(item).resourceId, item]));
    return {
      ok: true, complete: true, source: 'hosted_cloudflare_storage', reason: 'hosted_cloudflare_questions_loaded',
      questions: [], pageIndex: {
        rows: [...byId].map(([questionId, item]) => ({ questionId, sessionSlug, ref: versionOf(item).storageRefId })),
        read: ids => read(ids.map(id => byId.get(id))),
      },
    };
  }
  const result = await read(selectedItems);
  const truncated = selectedItems.length < currentItems.length;
  return {
    ...result,
    ...(truncated ? { truncated: true } : {}),
    complete: result.complete && !truncated,
    discoveredCount: currentItems.length,
  };
}

async function readCloudflareQuestions({ env, sessionSlug, auth, fetchImpl, versionOf, selectedItems }) {
  const questions = [];
  const readErrors = [];
  const readItem = async (item, index, batch) => {
    const storageRef = item?.storageRef && typeof item.storageRef === 'object' && !Array.isArray(item.storageRef)
      ? item.storageRef
      : {};
    const id = safeString(storageRef.id || item?.id);
    if (!id) return null;
    if (cloudflareQuestionItemHasInlinePayload(item)) {
      const normalized = normalizePreloadedQuestionRecord(
        {
          ...(item && typeof item === 'object' && !Array.isArray(item) ? item : {}),
          storageRef,
        },
        {
          index,
          fallbackSessionSlug: sessionSlug,
          source: 'hosted_cloudflare_questions',
          },
      );
      if (normalized && !questionIsPayloadUnavailable(normalized) && !questionRecordMalformedReason(normalized)) {
        return { question: normalized, version: versionOf(item) };
      }
    }
    const read = batch.get(id) || await fetchWorkerCloudflareJson({
      auth,
      path: `/storage/read?id=${encodeURIComponent(id)}`,
      env,
      fetchImpl,
    });
    if (!read.ok) {
      const resourceId = versionOf(item).resourceId;
      return {
        error: {
          id,
          ...(resourceId ? { resourceId } : {}),
          reason: read.reason,
          status: read.status || 0,
          error: read.error || '',
        },
      };
    }
    const normalized = normalizePreloadedQuestionRecord(
      {
        ...(read.body && typeof read.body === 'object' && !Array.isArray(read.body) ? read.body : {}),
        storageRef,
      },
      {
        index,
        fallbackSessionSlug: sessionSlug,
        source: 'hosted_cloudflare_questions',
        },
    );
    return normalized ? { question: normalized, version: versionOf(item) } : null;
  };
  // Reads share the Worker's few outbound connections; an unbounded batch starts
  // every read's timeout while it still waits for one.
  const readResults = new Array(selectedItems.length);
  for (let offset = 0; offset < selectedItems.length; offset += 100) {
    const chunk = selectedItems.slice(offset, offset + 100);
    const batch = new Map();
    const ids = chunk.filter(item => !cloudflareQuestionItemHasInlinePayload(item))
      .map(item => versionOf(item).storageRefId).filter(Boolean);
    if (auth.read && ids.length > 1) {
      // The batch route enforces the same per-object policy as a single read.
      // Oversize and non-text payloads still go through the single read below.
      const result = await fetchWorkerCloudflareJson({ env, auth, path: '/storage/read-batch', body: { ids } });
      if (result.status >= 500) return { ok: false, reason: 'hosted_cloudflare_questions_read_failed', questions: [] };
      for (const item of result.body?.items || []) {
        if (item.status === 413 || item.status === 415) continue;
        batch.set(item.id, item.status === 200
          ? { ok: true, body: safeJsonParse(item.text) }
          : { ok: false, reason: 'agent_storage_read_denied', status: item.status });
      }
    }
    let nextRead = 0;
    await Promise.all(Array.from({ length: Math.min(chunk.length, payloadConcurrency(env)) }, async () => {
      while (nextRead < chunk.length) {
        const index = nextRead++;
        readResults[offset + index] = await readItem(chunk[index], offset + index, batch);
      }
    }));
  }
  // Legacy rows name their question only in the payload; fold them into the
  // same version choice now that their ids are known.
  const loaded = readResults
    .filter((result) => result?.question)
    .map(({ question, version }) => ({
      question,
      version: { ...version, resourceId: version.resourceId || safeString(question.questionId) },
    }));
  const chosenRefs = new Set(
    selectCanonicalStorageVersions(loaded.map(({ version }) => version)).map((version) => version.storageRefId),
  );
  loaded.forEach(({ question, version }) => {
    if (!version.resourceId || chosenRefs.has(version.storageRefId)) questions.push(question);
  });
  readResults.forEach((result) => {
    if (result?.error) readErrors.push(result.error);
  });
  return {
    ok: readErrors.length === 0 || questions.length > 0,
    reason: readErrors.length && questions.length === 0
      ? 'hosted_cloudflare_questions_read_failed'
      : (questions.length ? 'hosted_cloudflare_questions_loaded' : 'hosted_cloudflare_questions_empty'),
    source: 'hosted_cloudflare_storage',
    questions,
    questionCount: questions.length,
    complete: readErrors.length === 0,
    loadedCount: questions.length,
    payloadFailureCount: readErrors.length,
    readErrors,
  };
}

export async function loadWorkerQuestionsForSession(env, sessionSlug, options = {}) {
  const policy = await loadSessionPolicy(env);
  const session = policy.linkedSessions.find(value => value.sessionSlug === sessionSlug);
  if (!session || !sessionUsesWorkerBackedQuestions(session)) return null;
  const result = await loadWorkerCloudflareQuestions({ env, session, ...options });
  return { ...result, questions: orderQuestionsForPresentation(result.questions || []) };
}

function hasNonPayloadIncompleteness(loaded = {}) {
  if (loaded.ok === false || loaded.truncated === true || loaded.scanTruncated === true || loaded.proposalsIncomplete === true) {
    return true;
  }
  if (loaded.reason === 'agent_proposals_capped') return true;
  if (loaded.nextScanToBlock != null) return true;
  if (Array.isArray(loaded.unresolvedRanges) && loaded.unresolvedRanges.length > 0) return true;
  const fromTarget = loaded.scanWindow?.fromBlock ?? loaded.targetFromBlock;
  const toTarget = loaded.scanWindow?.toBlock ?? loaded.targetToBlock;
  if (fromTarget != null && (loaded.indexedFromBlock == null || loaded.indexedFromBlock > fromTarget)) return true;
  if (toTarget != null && (loaded.indexedToBlock == null || loaded.indexedToBlock < toTarget)) return true;
  return false;
}

// A question on the session's hidden list is gone for every Agent reader, answers included.
export function withoutBlockedQuestions(env = {}, loaded = {}) {
  const blocked = new Set(blockedQuestionIds(env.AGENT_CONTEXT?.config));
  if (!blocked.size) return loaded;
  const isBlockedId = (value) => {
    const normalized = safeString(value).toLowerCase();
    return Boolean(normalized) && blocked.has(normalized);
  };
  const questionFailedPayload = (question) => questionIsPayloadUnavailable(question) || question?.payloadOk === false;
  let removedQuestionFailures = 0;
  const questions = (loaded.questions || []).filter((question) => {
    if (!isBlockedId(question?.questionId || question?.id)) return true;
    if (questionFailedPayload(question)) removedQuestionFailures += 1;
    return false;
  });
  let remainingReadErrors = null;
  let removedReadErrors = 0;
  if (Array.isArray(loaded.readErrors)) {
    remainingReadErrors = loaded.readErrors.filter((entry) => {
      if (!isBlockedId(entry?.resourceId)) return true;
      removedReadErrors += 1;
      return false;
    });
  }
  const removedFailures = removedQuestionFailures + removedReadErrors;
  const next = {
    ...loaded,
    questions,
    ...(loaded.questionCount === undefined ? {} : { questionCount: questions.length }),
    ...(remainingReadErrors ? { readErrors: remainingReadErrors } : {}),
  };
  if (loaded.payloadFailureCount !== undefined || loaded.complete !== undefined) {
    const remainingQuestionFailures = questions.filter(questionFailedPayload).length;
    const baseFailures = loaded.payloadFailureCount !== undefined
      ? Math.max(0, Number(loaded.payloadFailureCount) || 0)
      : remainingQuestionFailures + removedQuestionFailures + (Array.isArray(loaded.readErrors) ? loaded.readErrors.length : 0);
    const payloadFailureCount = Math.max(
      remainingQuestionFailures + (remainingReadErrors ? remainingReadErrors.length : 0),
      baseFailures - removedFailures,
    );
    if (loaded.payloadFailureCount !== undefined) next.payloadFailureCount = payloadFailureCount;
    if (loaded.complete !== undefined) {
      if (loaded.complete === true) {
        next.complete = true;
      } else {
        next.complete = removedFailures > 0 && payloadFailureCount === 0 && !hasNonPayloadIncompleteness(loaded);
        if (next.complete) {
          if (loaded.reason === 'live_questions_index_partial' || loaded.reason === 'question_payload_load_failed') {
            next.reason = questions.length ? 'live_questions_indexed' : 'live_questions_empty';
          } else if (loaded.reason === 'hosted_cloudflare_questions_read_failed') {
            next.ok = true;
            next.reason = questions.length ? 'hosted_cloudflare_questions_loaded' : 'hosted_cloudflare_questions_empty';
          }
        } else if (loaded.proposalsIncomplete && payloadFailureCount === 0 &&
            (loaded.reason === 'live_questions_index_partial' || loaded.reason === 'question_payload_load_failed')) {
          next.reason = loaded.proposalsIncompleteReason || 'agent_proposals_capped';
        }
      }
    }
  }
  return next;
}

export async function loadQuestionsForSession(env = {}, sessionSlug = '', options = {}) {
  const hosted = await loadWorkerQuestionsForSession(env, sessionSlug, options);
  // Proposals supplement the authoritative catalog. They cannot turn a
  // failed or partial read into a successful proposal-only snapshot.
  if (hosted && !hosted.ok && hosted.reason !== 'agent_question_source_unconfigured') return { ...hosted, complete: false };
  const result = hosted || await listCachedSessionQuestions({ env, sessionSlug, ...options });
  const summary = orderQuestionsForPresentationWithSummary(result.questions || []);
  return withAgentProposedQuestions(env, sessionSlug, { ...result, questions: summary.questions }, options.requestedQuestionIds)
    .then(value => withoutBlockedQuestions(env, withSkippedMalformed(value, summary.skippedMalformed)));
 }
