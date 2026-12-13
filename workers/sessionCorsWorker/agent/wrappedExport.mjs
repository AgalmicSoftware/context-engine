import { quoteCsvCell } from '../../../shared/csv/quoteCell.mjs';
import { readKvRecords } from './kvReadHelpers.mjs';
import { sha256Hex, safeString, lower, safeJsonParse, nowIsoOrCurrent as nowIso, sanitizeSessionSlug } from './runtimePrimitives.mjs';
import { loadSubmittedResultRecords, selectCurrentSubmittedAnswers } from './submittedResults.mjs';
import { AGENT_ONLY_ANSWER_EVENT_KV_PREFIX, AGENT_ONLY_ANSWER_STATE_KV_PREFIX, AGENT_ONLY_VOTE_EVENT_KV_PREFIX, AGENT_ONLY_HUMAN_VOTE_EVENT_KV_PREFIX, AGENT_ONLY_WRAPPED_IMAGE_KV_PREFIX, AGENT_ONLY_ATTEMPT_EVENT_KV_PREFIX, AGENT_ONLY_PRINCIPAL_ID_SALT, hmacSha256Hex, normalizeAgentOnlyRunId } from './wrappedCore.mjs';
import { loadWrappedStatements } from './wrappedStatements.mjs';
import { agentOnlyRunResponseCoverage } from './wrappedEvidence.mjs';
import { WRAPPED_QUESTION_SOURCE_MODES } from './wrappedQuestionSource.mjs';
import { normalizeTokenCount, normalizeDailyTokenUsage, normalizeTokenUsageDates } from './wrappedMetadata.mjs';
import { reviewStatusForCurrentAgentAnswer } from './wrappedReview.mjs';
import { listKvEntriesByPrefix, listKvEntriesPageByPrefix } from './wrappedMetrics.mjs';

export async function agentOnlyPrincipalId(env = {}, telegramUserId = '') {
  const salt = `${AGENT_ONLY_PRINCIPAL_ID_SALT}:${env.AGENT_CONTEXT.sessionId}`;
  return `cep_${(await hmacSha256Hex(safeString(telegramUserId), salt)).slice(0, 24)}`;
}

// Keep export order and bound each KV call to one batch. Missing or
// unreadable rows must not silently disappear from the requested history.
function readExportRecords(env, entries, { summary = false, answerEvent = false } = {}) {
  return readKvRecords(env.AGENT_ACTION_KV, entries.map(entry => entry.key), raw => {
    const record = safeJsonParse(raw, null);
    if (safeString(record?.telegramUserId) && (!answerEvent || safeString(record.questionId))) return record;
    if (summary) return {};
    throw Object.assign(new Error('agent_only_export_incomplete'), { reason: 'agent_only_export_incomplete', status: 503 });
  });
}

export function csvEscape(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return quoteCsvCell(text);
}

export function rowsToCsv(rows = []) {
  if (!rows.length) return '';
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return [
    columns.map(quoteCsvCell).join(','),
    ...rows.map((row) => columns.map((column) => csvEscape(row[column])).join(',')),
  ].join('\n');
}

export function rowsToJsonl(rows = []) {
  return rows.map((row) => JSON.stringify(row)).join('\n');
}

export async function exportAgentOnlyData({
  env = {},
  sessionSlug = '',
  view = 'answers',
  format = 'jsonl',
  now = null,
  compact = false,
  includeImageBase64 = false,
  cursor = '',
  limit = 0,
} = {}) {
  const slug = sanitizeSessionSlug(sessionSlug);
  const rows = [];
  const compactExport = compact === true;
  const exportCursor = safeString(cursor);
  const rawLimit = Math.floor(Number(limit)) || 0;
  const exportLimit = Math.max(1, Math.min(1000, rawLimit || 250));
  const pagedExport = Boolean(exportCursor || rawLimit > 0);
  let nextCursor = '';
  const listExportEntries = async (prefix) => {
    if (!pagedExport) return { entries: await listKvEntriesByPrefix(env, prefix), nextCursor: '' };
    return listKvEntriesPageByPrefix(env, prefix, { limit: exportLimit, cursor: exportCursor });
  };
  let readable = null;
  if (['answers', 'wide', 'calibration', 'gold', 'votes'].includes(view)) {
    // History covers every question of this session the reader can still read,
    // whichever source is selected now; switching sources never hides answers.
    // Either source failing makes this export incomplete, even when that source
    // is not selected for new answers. Never report a partial history as complete.
    const loaded = await loadWrappedStatements({ env, sessionSlug: slug, readabilityOnly: true });
    if (!loaded.ok) return loaded;
    readable = new Set(loaded.space.statements.map(statement => statement.statement_id));
    for (const questionSourceMode of Object.values(WRAPPED_QUESTION_SOURCE_MODES)) {
      if (questionSourceMode === loaded.space.questionSourceMode) continue;
      const other = await loadWrappedStatements({ env, sessionSlug: slug, readabilityOnly: true, questionSourceMode });
      if (!other.ok) return other;
      for (const statement of other.space.statements) readable.add(statement.statement_id);
    }
  }
  const submittedHistory = new Map();
  const currentSubmitted = new Map();
  const answerKey = (user, question) => JSON.stringify([safeString(user), safeString(question)]);
  if (view === 'gold' || view === 'wide' && !compactExport) {
    const records = await loadSubmittedResultRecords(env, slug, { includeRawAnswer: true });
    for (const record of records) {
      const key = answerKey(record.telegramUserId, record.questionId);
      if (!submittedHistory.has(key)) submittedHistory.set(key, []);
      submittedHistory.get(key).push(record);
    }
    for (const record of selectCurrentSubmittedAnswers(records)) {
      currentSubmitted.set(answerKey(record.telegramUserId, record.questionId), record);
    }
  }
  if (['answers', 'wide', 'calibration', 'gold'].includes(view)) {
    if (view === 'calibration') {
      const calibrationBuckets = new Map();
      const listed = await listExportEntries(`${AGENT_ONLY_ANSWER_STATE_KV_PREFIX}${slug}:`);
      const stateEntries = listed.entries;
      nextCursor = listed.nextCursor;
      for await (const state of readExportRecords(env, stateEntries)) {
        const byStatement = state.byStatement && typeof state.byStatement === 'object' && !Array.isArray(state.byStatement)
          ? state.byStatement
          : {};
        for (const [statementId, value] of Object.entries(byStatement)) {
          if (!readable.has(statementId)) continue;
          if (!Number.isFinite(Number(value?.agent?.confidence))) continue;
          const bandStart = Math.floor(Number(value.agent.confidence) / 10) * 10;
          const band = `${bandStart}-${bandStart + 9}`;
          if (!calibrationBuckets.has(band)) {
            calibrationBuckets.set(band, {
              confidence_band: band,
              prediction_count: 0,
              confirm_count: 0,
              edit_count: 0,
              edit_rate: 0,
            });
          }
          const bucket = calibrationBuckets.get(band);
          bucket.prediction_count += 1;
          const reviewStatus = await reviewStatusForCurrentAgentAnswer({
            entry: value,
            env,
            sessionSlug: slug,
            questionId: statementId,
          });
          if (reviewStatus === 'confirm') bucket.confirm_count += 1;
          if (reviewStatus === 'edit' || reviewStatus === 'stale_confirm') bucket.edit_count += 1;
        }
      }
      rows.push(...[...calibrationBuckets.values()].map((row) => ({
        ...row,
        edit_rate: row.prediction_count ? row.edit_count / row.prediction_count : 0,
      })).sort((left, right) => left.confidence_band.localeCompare(right.confidence_band)));
      const outputFormat = lower(format) === 'csv' ? 'csv' : 'jsonl';
      return {
        ok: true,
        rows,
        nextCursor,
        body: outputFormat === 'csv' ? rowsToCsv(rows) : rowsToJsonl(rows),
        contentType: outputFormat === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
      };
    }
    if (view === 'answers' || view === 'gold') {
      const listed = await listExportEntries(`${AGENT_ONLY_ANSWER_EVENT_KV_PREFIX}${slug}:`);
      const eventEntries = listed.entries;
      nextCursor = listed.nextCursor;
      for await (const record of readExportRecords(env, eventEntries, { answerEvent: true })) {
        if (!readable.has(record.questionId)) continue;
        const principalId = await agentOnlyPrincipalId(env, record.telegramUserId);
        if (view === 'answers') {
          rows.push({
            principal_id: principalId,
            statement_id: safeString(record.questionId),
            statement: record.statement || null,
            run_id: safeString(record.runId),
            source: safeString(record.source),
            event_kind: safeString(record.eventKind),
            answer: record.answer || null,
            confidence: record.confidence ?? null,
            rationale: safeString(record.eventKind) === 'privacy_protective_skip' ? null : safeString(record.rationale),
            agent_initialized_at: safeString(record.agentMetadata?.agentInitializedAt),
            model: safeString(record.agentMetadata?.model),
            scaffold_version: safeString(record.agentMetadata?.scaffoldVersion),
            token_current_run_total: normalizeTokenCount(record.agentMetadata?.tokenUsage?.currentRunTotalTokens),
            token_recent_sessions_total: normalizeTokenCount(record.agentMetadata?.tokenUsage?.recentSessionsTotalTokens),
            token_input: normalizeTokenCount(record.agentMetadata?.tokenUsage?.inputTokens),
            token_output: normalizeTokenCount(record.agentMetadata?.tokenUsage?.outputTokens),
            token_daily_usage_30d: normalizeDailyTokenUsage(record.agentMetadata?.tokenUsage?.dailyUsage30d),
            token_edge_in_person_dates: normalizeTokenUsageDates(record.agentMetadata?.tokenUsage?.edgeInPersonDates),
            token_usage_source: safeString(record.agentMetadata?.tokenUsage?.source),
            instructions_version: safeString(record.instructionsVersion),
            request_id: safeString(record.requestId),
            created_at: safeString(record.createdAt),
          });
        } else if (safeString(record.source) === 'agent_autofill' && record.eventKind === 'answer') {
          const beforeMs = Date.parse(record.createdAt);
          const history = submittedHistory.get(answerKey(record.telegramUserId, record.questionId)) || [];
          const [prior] = selectCurrentSubmittedAnswers(history.filter(answer => Date.parse(answer.createdAt) < beforeMs));
          if (!prior) continue;
          rows.push({
            principal_id: principalId,
            statement_id: safeString(record.questionId),
            statement: record.statement || null,
            run_id: safeString(record.runId),
            prior_human_answer: prior.answer || null,
            prior_human_created_at: safeString(prior.createdAt),
            agent_prediction: record.answer || null,
            agent_confidence: record.confidence ?? null,
            model: safeString(record.agentMetadata?.model),
            scaffold_version: safeString(record.agentMetadata?.scaffoldVersion),
            instructions_version: safeString(record.instructionsVersion),
            eval_type: compactExport ? '' : safeString(record.evalType),
            created_at: safeString(record.createdAt),
          });
        }
      }
    }
    if (view === 'wide') {
      const listedWide = await listExportEntries(`${AGENT_ONLY_ANSWER_STATE_KV_PREFIX}${slug}:`);
      const stateEntries = listedWide.entries;
      nextCursor = listedWide.nextCursor;
      for await (const state of readExportRecords(env, stateEntries)) {
        const principalId = await agentOnlyPrincipalId(env, state.telegramUserId);
        const byStatement = state.byStatement && typeof state.byStatement === 'object' && !Array.isArray(state.byStatement)
          ? state.byStatement
          : {};
        for (const [statementId, value] of Object.entries(byStatement)) {
          if (!readable.has(statementId)) continue;
          const reviewStatus = compactExport ? '' : await reviewStatusForCurrentAgentAnswer({
            entry: value,
            env,
            sessionSlug: slug,
            questionId: statementId,
          });
          const normal = compactExport ? null : currentSubmitted.get(answerKey(state.telegramUserId, statementId));
          rows.push({
            principal_id: principalId,
            statement_id: safeString(statementId),
            statement: value?.agent?.statement || value?.agentSkip?.statement || null,
            agent_run_id: safeString(value?.agent?.runId),
            agent_prediction: value?.agent?.answer || null,
            agent_confidence: value?.agent?.confidence ?? null,
            human_current_answer: normal?.answer || null,
            review_status: reviewStatus ? `human_${reviewStatus}` : '',
            eval_type: compactExport ? '' : safeString(value?.agent?.evalType),
          });
        }
      }
    }
  } else if (view === 'votes') {
    const prefixes = [
      `${AGENT_ONLY_VOTE_EVENT_KV_PREFIX}${slug}:`,
      `${AGENT_ONLY_HUMAN_VOTE_EVENT_KV_PREFIX}${slug}:`,
    ];
    // One provider cursor cannot span both namespaces. Bind a signed
    // cursor to the ordered event ids, then load just that page of bodies.
    let entries = (await Promise.all(prefixes.map(prefix => listKvEntriesByPrefix(env, prefix)))).flat();
    if (pagedExport) {
      const page = await env.AGENT_SERVICES.paginate(entries, {
        cursor: exportCursor, limit: exportLimit, fingerprint: await sha256Hex(JSON.stringify(entries.map(entry => entry.key))),
      });
      entries = page.items;
      nextCursor = page.nextCursor;
    }
    for await (const record of readExportRecords(env, entries)) {
      const principalId = await agentOnlyPrincipalId(env, record.telegramUserId);
      const votes = record.votes || record.nets || {};
      Object.entries(votes).forEach(([statementId, votesValue]) => {
        if (!readable.has(statementId)) return;
        rows.push({
          principal_id: principalId,
          statement_id: statementId,
          statement: record.statements?.[statementId] || null,
          run_id: safeString(record.runId),
          source: safeString(record.source),
          mode: safeString(record.mode),
          votes: Number(votesValue) || 0,
          budget_used: Number(record.budgetUsed) || 0,
          request_id: safeString(record.requestId),
          created_at: safeString(record.createdAt),
          updated_at: safeString(record.updatedAt || record.createdAt),
        });
      });
    }
  } else if (view === 'attempts') {
    const listed = await listExportEntries(`${AGENT_ONLY_ATTEMPT_EVENT_KV_PREFIX}${slug}:`);
    const entries = listed.entries;
    nextCursor = listed.nextCursor;
    for await (const record of readExportRecords(env, entries)) {
      rows.push({
        principal_id: await agentOnlyPrincipalId(env, record.telegramUserId),
        run_id: safeString(record.runId),
        stage: safeString(record.stage),
        mode: safeString(record.mode),
        ok: record.ok === true,
        status: Number(record.status) || 0,
        reason: safeString(record.reason),
        request_id: safeString(record.requestId),
        replay: record.replay === true,
        accepted: record.counts?.accepted ?? null,
        skips_recorded: record.counts?.skipsRecorded ?? null,
        budget_used: record.counts?.budgetUsed ?? null,
        statement_count: record.counts?.statementCount ?? null,
        agent_prediction_count: record.counts?.agentPredictionCount ?? null,
        agent_response_count: record.counts?.agentResponseCount ?? null,
        privacy_skip_count: record.counts?.privacySkipCount ?? null,
        created_at: safeString(record.createdAt),
      });
    }
  } else if (view === 'summary') {
    const catalog = await loadWrappedStatements({ env, sessionSlug: slug, readabilityOnly: true });
    if (!catalog.ok) return catalog;
    const entries = await listKvEntriesByPrefix(env, `${AGENT_ONLY_ATTEMPT_EVENT_KV_PREFIX}${slug}:`);
    const principalRows = new Map();
    const runRows = new Map();
    let firstAttemptAt = '';
    let latestAttemptAt = '';
    let includedAttemptEventCount = 0;
    // Records written by an earlier Worker lack the principal and run that
    // this summary counts by. Count them as unreadable and report the summary
    // as incomplete; never attribute them to a guessed principal or run.
    let unreadableAttemptEventCount = 0;
    let unreadableAnswerStateCount = 0;
    for (const entry of entries) {
      const metadata = entry.metadata;
      if (!metadata || typeof metadata.u !== 'string' || !metadata.u || typeof metadata.run !== 'string') {
        unreadableAttemptEventCount += 1;
        continue;
      }
      const record = { telegramUserId: metadata.u, runId: metadata.run, createdAt: metadata.at,
        stage: metadata.st, ok: metadata.ok === 1 };
      includedAttemptEventCount += 1;
      const createdAt = safeString(record.createdAt);
      if (createdAt && (!firstAttemptAt || createdAt < firstAttemptAt)) firstAttemptAt = createdAt;
      if (createdAt && (!latestAttemptAt || createdAt > latestAttemptAt)) latestAttemptAt = createdAt;
      const principalId = await agentOnlyPrincipalId(env, record.telegramUserId);
      if (!principalRows.has(principalId)) {
        principalRows.set(principalId, {
          principal_id: principalId,
          attempt_event_count: 0,
          run_count: 0,
          answer_complete_run_count: 0,
          wrapped_image_run_count: 0,
          successful_run_count: 0,
          first_attempt_at: createdAt,
          latest_attempt_at: createdAt,
        });
      }
      const principal = principalRows.get(principalId);
      principal.attempt_event_count += 1;
      if (createdAt && (!principal.first_attempt_at || createdAt < principal.first_attempt_at)) principal.first_attempt_at = createdAt;
      if (createdAt && (!principal.latest_attempt_at || createdAt > principal.latest_attempt_at)) principal.latest_attempt_at = createdAt;

      const runId = normalizeAgentOnlyRunId(record.runId) || 'unknown';
      const runKey = `${principalId}\t${runId}`;
      if (!runRows.has(runKey)) {
        runRows.set(runKey, {
          principal_id: principalId,
          run_id: runId,
          attempt_event_count: 0,
          accepted_answer_count: 0,
          statement_count: 0,
          agent_response_count: 0,
          privacy_skip_count: 0,
          wrapped_image_ok: false,
          first_attempt_at: createdAt,
          latest_attempt_at: createdAt,
        });
      }
      const run = runRows.get(runKey);
      run.attempt_event_count += 1;
      if (createdAt && (!run.first_attempt_at || createdAt < run.first_attempt_at)) run.first_attempt_at = createdAt;
      if (createdAt && (!run.latest_attempt_at || createdAt > run.latest_attempt_at)) run.latest_attempt_at = createdAt;
      const stage = safeString(record.stage);

      if (stage === 'wrapped_image' && record.ok === true) run.wrapped_image_ok = true;
    }
    const coverageByRun = new Map();
    const stateEntries = await listKvEntriesByPrefix(env, `${AGENT_ONLY_ANSWER_STATE_KV_PREFIX}${slug}:`);
    for await (const state of readExportRecords(env, stateEntries, { summary: true })) {
      if (!safeString(state.telegramUserId)) {
        unreadableAnswerStateCount += 1;
        continue;
      }
      if (!Array.isArray(state.runScopes)) {
        if (Object.values(state.byStatement || {}).some(value => value?.agent || value?.agentSkip)) unreadableAnswerStateCount += 1;
        continue;
      }
      const principalId = await agentOnlyPrincipalId(env, state.telegramUserId);
      for (const scope of state.runScopes) {
        coverageByRun.set(`${principalId}\t${scope.runId}`, agentOnlyRunResponseCoverage(scope));
      }
    }
    const runs = [...runRows.values()].map((run) => {
      const coverage = coverageByRun.get(`${run.principal_id}\t${run.run_id}`) || agentOnlyRunResponseCoverage();
      const answerComplete = coverage.allStatementsCovered;
      return {
        ...run,
        accepted_answer_count: coverage.agentResponseCount,
        statement_count: coverage.statementCount,
        agent_response_count: coverage.agentResponseCount,
        privacy_skip_count: coverage.privacySkipCount,
        answer_complete: answerComplete,
        successful: answerComplete || run.wrapped_image_ok,
      };
    }).sort((left, right) => safeString(left.first_attempt_at).localeCompare(safeString(right.first_attempt_at)));
    for (const run of runs) {
      const principal = principalRows.get(run.principal_id);
      if (!principal) continue;
      principal.run_count += 1;
      if (run.answer_complete) principal.answer_complete_run_count += 1;
      if (run.wrapped_image_ok) principal.wrapped_image_run_count += 1;
      if (run.successful) principal.successful_run_count += 1;
    }
    const principals = [...principalRows.values()]
      .sort((left, right) => safeString(left.first_attempt_at).localeCompare(safeString(right.first_attempt_at)));
    const complete = unreadableAttemptEventCount === 0 && unreadableAnswerStateCount === 0;
    const summary = {
      ok: true,
      session_slug: slug,
      generated_at: nowIso(now),
      complete,
      unreadable_attempt_event_count: unreadableAttemptEventCount,
      unreadable_answer_state_count: unreadableAnswerStateCount,
      attempt_event_count: includedAttemptEventCount,
      distinct_principal_count: principals.length,
      answer_complete_principal_count: principals.filter((principal) => principal.answer_complete_run_count > 0).length,
      wrapped_image_principal_count: principals.filter((principal) => principal.wrapped_image_run_count > 0).length,
      successful_principal_count: principals.filter((principal) => principal.successful_run_count > 0).length,
      run_count: runs.length,
      answer_complete_run_count: runs.filter((run) => run.answer_complete).length,
      wrapped_image_run_count: runs.filter((run) => run.wrapped_image_ok).length,
      successful_run_count: runs.filter((run) => run.successful).length,
      first_attempt_at: firstAttemptAt,
      latest_attempt_at: latestAttemptAt,
      principals,
      runs,
    };
    const outputFormat = lower(format) === 'csv' ? 'csv' : lower(format) === 'jsonl' ? 'jsonl' : 'json';
    if (outputFormat === 'csv') {
      // Principal rows cannot carry the summary's completeness.
      if (!complete) return { ok: false, status: 409, reason: 'agent_only_summary_incomplete' };
      return {
        ok: true,
        rows: principals,
        body: rowsToCsv(principals),
        contentType: 'text/csv; charset=utf-8',
      };
    }
    return {
      ok: true,
      rows: [summary],
      body: outputFormat === 'jsonl' ? rowsToJsonl([summary]) : JSON.stringify(summary, null, 2),
      contentType: outputFormat === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'application/json; charset=utf-8',
    };
  } else if (view === 'images') {
    const listed = await listExportEntries(`${AGENT_ONLY_WRAPPED_IMAGE_KV_PREFIX}${slug}:`);
    const entries = listed.entries;
    nextCursor = listed.nextCursor;
    for await (const record of readExportRecords(env, entries)) {
      rows.push({
        principal_id: await agentOnlyPrincipalId(env, record.telegramUserId),
        image_id: safeString(record.imageId) || safeString(record.key).split(':').pop() || '',
        image_view_id: safeString(record.imageViewId),
        run_id: safeString(record.runId),
        mode: safeString(record.mode),
        model: safeString(record.model),
        size: safeString(record.size),
        quality: safeString(record.quality),
        reference_image: safeString(record.referenceImage),
        media_kind: safeString(record.mediaKind),
        frame_count: Number(record.frameCount || 0) || 0,
        story_duration_seconds: Number(record.storyDurationSeconds || 0) || 0,
        frame_keys: Array.isArray(record.frameKeys) ? record.frameKeys.join(',') : '',
        image_content_type: safeString(record.imageContentType),
        image_byte_length_approx: Number(record.imageByteLengthApprox || 0) || 0,
        prompt_hash: safeString(record.promptHash),
        created_at: safeString(record.createdAt),
        ...(includeImageBase64 ? { image_base64: safeString(record.imageBase64) } : {}),
      });
    }
  } else {
    return { ok: false, status: 400, reason: 'agent_only_export_view_invalid' };
  }
  const outputFormat = lower(format) === 'csv' ? 'csv' : 'jsonl';
  return {
    ok: true,
    rows,
    nextCursor,
    body: outputFormat === 'csv' ? rowsToCsv(rows) : rowsToJsonl(rows),
    contentType: outputFormat === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
  };
}
