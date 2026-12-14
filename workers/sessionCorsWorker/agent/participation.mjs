import { normalizeAgentRatingAnswer } from './ratingScale.mjs';
import { buildAgentQuestionAnswerSchema } from './agentAnswerSchema.mjs';
import { formatQuadraticAllocation, validateQuadraticAllocation } from '../../../shared/questions/quadraticAllocation.mjs';
import { safeString, lower } from './runtimePrimitives.mjs';
import { LEGACY_TRANSPORT_LANES } from './constants.mjs';
import { loadQuestionsForSession, persistAnswerDraft, persistAgentSubmitRequest, readAnswerDraft } from './agentSessionRuntime.mjs';
import { assertNoSecretShape } from './redaction.mjs';
import { loadAgentSettings } from './agentSettings.mjs';
import { answerFromAgentInitial, answerFromStoredDraft, prepareDraftEditMetric, persistDraftEditMetric } from './agentDraftEditMetrics.mjs';
import { firstValue, json, normalizeBoolean, titleAnswer } from './httpInput.mjs';
import { questionIsLocked, questionIsUnavailable } from './questions.mjs';
import { normalizeAgentMetadata } from './questionVotes.mjs';

export function normalizePreferenceEntries(input = {}) {
  const preferences =
    input.preferences && typeof input.preferences === 'object' && !Array.isArray(input.preferences)
      ? input.preferences
      : input;
  const preferenceArray = Array.isArray(input.preferences) ? input.preferences : [];
  if (preferenceArray.length) {
    return preferenceArray.map((entry) => {
      const source = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : { answer: entry };
      const nestedAnswer =
        source.answer && typeof source.answer === 'object' && !Array.isArray(source.answer) ? source.answer : null;
      return {
        questionId: safeString(source.questionId || source.id),
        answer: nestedAnswer ? { ...source, ...nestedAnswer } : source,
      };
    });
  }
  const byId = preferences.answersByQuestionId || preferences.draftsByQuestionId || input.answersByQuestionId;
  if (byId && typeof byId === 'object' && !Array.isArray(byId)) {
    const initialById =
      preferences.initialAnswersByQuestionId ||
      preferences.initialDraftsByQuestionId ||
      input.initialAnswersByQuestionId ||
      input.initialDraftsByQuestionId ||
      {};
    return Object.entries(byId).map(([questionId, answer]) => {
      const initialAnswer =
        initialById && typeof initialById === 'object' && !Array.isArray(initialById) ? initialById[questionId] : null;
      if (initialAnswer == null) return { questionId, answer };
      const source = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : { value: answer };
      return { questionId, answer: { ...source, initialAnswer } };
    });
  }
  const drafts = preferences.answers || preferences.drafts || input.answers || input.drafts;
  if (Array.isArray(drafts)) {
    return drafts.map((entry) => {
      const source = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : { answer: entry };
      const nestedAnswer =
        source.answer && typeof source.answer === 'object' && !Array.isArray(source.answer) ? source.answer : null;
      return {
        questionId: safeString(source.questionId || source.id),
        answer: nestedAnswer ? { ...source, ...nestedAnswer } : source,
      };
    });
  }
  return [];
}

export function normalizeDraftForQuestion(answer = {}, question = {}) {
  const source = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : { value: answer };
  const questionType = safeString(question.questionType || source.questionType || 'freeform');
  const comments = safeString(source.comments || source.additionalComments || source.reason || source.rationale);
  if (questionType === 'quadratic') {
    const value = source.value ?? source.answer;
    if (validateQuadraticAllocation(value, question)) return null;
    return { label: formatQuadraticAllocation(value, question.options), value: { questionType, value, comments }, controlType: 'quadratic_allocation' };
  }
  if (questionType === 'binary') {
    const raw = lower(firstValue(source.value, source.answer, source.choice, source.stance, source.label));
    const value =
      raw === 'yes' || raw === 'true'
        ? 'agree'
        : raw === 'no' || raw === 'false'
          ? 'disagree'
          : raw === 'maybe' || raw === 'unknown'
            ? 'unsure'
            : raw;
    if (!['agree', 'disagree', 'unsure'].includes(value)) return null;
    return {
      label: titleAnswer(value),
      value: { questionType: 'binary', value, comments },
      controlType: 'agree_unsure_disagree',
    };
  }
  if (questionType === 'rating') {
    const value = normalizeAgentRatingAnswer(firstValue(source.value, source.rating, source.answer, source.label), question);
    if (value === null) return null;
    return {
      label: String(value),
      value: { questionType: 'rating', value, comments },
      controlType: 'rating_button',
    };
  }
  if (questionType === 'multichoice') {
    // Every option chosen, together: as `values`, or as a list in `value` (or `answer`), which is how an agent
    // that was not told the field's name sends several. One option may still come by itself as text.
    const list = [source.values, source.value, source.answer].find(Array.isArray);
    const values = list
      ? list.map(safeString).filter(Boolean)
      : [firstValue(source.value, source.answer, source.choice, source.label)].map(safeString).filter(Boolean);
    const schema = buildAgentQuestionAnswerSchema(question).answerSchema;
    if (!values.length || new Set(values).size !== values.length || values.length > schema.maxSelections ||
        values.some(value => !schema.options.includes(value))) return null;
    return {
      label: values.join(', '),
      value: { questionType: 'multichoice', values, comments },
      controlType: 'multi_select_toggle',
    };
  }
  const text = safeString(firstValue(source.text, source.value, source.answer, source.label));
  if (!text) return null;
  return {
    label: text.slice(0, 80),
    value: { questionType: 'freeform', text, comments },
    controlType: 'freeform_text',
  };
}

export function directSubmitRequested(input = {}) {
  const preferences =
    input.preferences && typeof input.preferences === 'object' && !Array.isArray(input.preferences)
      ? input.preferences
      : {};
  const submit = normalizeBoolean(
    firstValue(input.submit, input.submitAnswers, preferences.submit, preferences.submitAnswers),
    false,
  );
  const approved = normalizeBoolean(
    firstValue(
      input.humanApproved,
      input.approved,
      input.userApproved,
      preferences.humanApproved,
      preferences.approved,
      preferences.userApproved,
    ),
    false,
  );
  return submit === true && approved === true;
}

export async function handlePreferencesRequest({ env = {}, context = {}, input = {}, waitUntil = null } = {}) {
  const entries = normalizePreferenceEntries(input);
  const loaded = await loadQuestionsForSession(env, context.session.sessionSlug, {
    waitUntil, requestedQuestionIds: entries.map(entry => entry.questionId),
  });
  if (loaded.ok === false || loaded.payloadFailureCount) {
    return json({ ok: false, reason: 'agent_questions_incomplete', retryable: true }, { status: 503 });
  }
  const questions = (Array.isArray(loaded.questions) ? loaded.questions : []).filter(
    (question) => !questionIsLocked(question) && !questionIsUnavailable(question),
  );
  const byId = new Map(questions.map((question) => [safeString(question.questionId || question.id), question]));
  const agentMetadata = normalizeAgentMetadata(input);
  const hasAgentMetadata =
    agentMetadata &&
    typeof agentMetadata === 'object' &&
    Object.values(agentMetadata).some((value) => value !== null && value !== undefined && value !== '');
  const clientSource = safeString(firstValue(input.source, input.client, input.integration)).slice(0, 120);
  // A person's key answers as them only where the Worker stores the answers.
  // On chain a managed account would sign instead, so its submit stays a draft.
  const draftsOnly = !!context.delegation?.sourceParticipant &&
    context.session.sessionModeProfile?.authority?.mode !== 'worker_canonical';
  const rootSubmitRequested = !draftsOnly && directSubmitRequested(input);
  const drafts = [];
  const submitted = [];
  const skipped = [];
  const draftEditMetrics = [];
  let submitRequestedCount = 0;
  const settings = await loadAgentSettings({
    env,
    sessionSlug: context.session.sessionSlug,
    telegramUserId: context.storageContext?.user?.telegramUserId,
  });
  const draftEditOptIn = settings.draftDivergenceOptIn === true;
  let reviewRequired = false;
  if (rootSubmitRequested && entries.length === 0) {
    submitRequestedCount = 1;
    skipped.push({ questionId: '', reason: 'preference_entries_missing' });
  }
  let interrupted = false;
  const saveEntry = async entry => {
    const questionId = safeString(entry.questionId);
    const shouldSubmit = !draftsOnly && (rootSubmitRequested || directSubmitRequested(entry.answer));
    if (shouldSubmit) submitRequestedCount += 1;
    const question = byId.get(questionId);
    if (!question) {
      skipped.push({ questionId, reason: 'question_not_active_or_answerable' });
      return;
    }
    const draft = normalizeDraftForQuestion(entry.answer, question);
    if (!draft) {
      skipped.push({ questionId, reason: 'answer_not_understood' });
      return;
    }
    const previousDraft = draftEditOptIn
      ? await readAnswerDraft({
          env,
          normalized: context.storageContext,
          sessionSlug: context.session.sessionSlug,
          selectedQuestionId: questionId,
        })
      : null;
    const saved = await persistAnswerDraft({
      env,
      normalized: context.storageContext,
      sessionSlug: context.session.sessionSlug,
      selectedQuestionId: questionId,
      answerLabel: draft.label,
      answerValue: JSON.stringify(draft.value),
      controlType: draft.controlType,
      submitLane: LEGACY_TRANSPORT_LANES.MINI_APP,
      metadata: {
        source: 'agent_handoff',
        authMode: safeString(context.authMode),
        endpoint: '/api/agent/preferences',
        reviewRequired: !shouldSubmit,
        submitRequested: shouldSubmit,
        ...(clientSource ? { clientSource } : {}),
      },
      agentMetadata: hasAgentMetadata ? agentMetadata : null,
      // Server-stamped: origin.savedAt anchors the draftToSubmitMs research
      // metric, so an agent-supplied createdAt must not be able to skew it.
      createdAt: null,
    });
    if (!saved.ok) {
      skipped.push({
        questionId,
        reason: saved.reason || 'draft_save_failed',
        // Sending the same answer again retries a save storage refused.
        ...(saved.retryable === true ? { retryable: true } : {}),
      });
      return;
    }
    const draftRecord = { ...saved.draft, key: saved.key };
    drafts.push({
      questionId,
      answerLabel: draft.label,
      controlType: draft.controlType,
    });
    if (!shouldSubmit) reviewRequired = true;
    if (draftEditOptIn) {
      const draftAnswer = answerFromAgentInitial(entry.answer) || answerFromStoredDraft(previousDraft);
      if (draftAnswer) {
        draftRecord.draftEditMetric = await prepareDraftEditMetric({
          env, telegramUserId: draftRecord.telegramUserId, sessionSlug: draftRecord.sessionSlug,
          questionType: question.questionType, draftAnswer, sentAnswer: draft.value,
        });
      }
    }
    const submit = shouldSubmit ? await persistAgentSubmitRequest({
      env, normalized: context.storageContext, draft: draftRecord,
      sessionSlug: context.session.sessionSlug, selectedQuestionId: questionId, question,
    }) : null;
    if (draftEditOptIn) {
      const metrics = draftRecord.draftEditMetric?.metrics;
      if (!metrics) {
        draftEditMetrics.push({ questionId, stored: false, reason: 'initial_draft_missing' });
      } else if (submit?.replayed) {
        draftEditMetrics.push({ questionId, stored: false, reason: 'submit_replayed' });
      } else {
        // Claimed submissions carry their summary through durable outcome
        // persistence. Draft-only saves and unclaimed attempts end here.
        let stored = Boolean(submit?.requestId && submit.status);
        if (!submit?.requestId) {
          stored = await persistDraftEditMetric({
            env, record: { ...draftRecord, createdAt: draftRecord.selectedAt },
            finality: submit ? 'failed' : 'draft_saved',
            revision: [draftRecord.origin.savedAt, draftRecord.editCount, draftRecord.fingerprint, Boolean(submit)],
          }).catch(() => false);
        }
        draftEditMetrics.push({
          questionId, stored, reason: stored ? '' : 'metric_not_persisted',
          changed: metrics.changed, answerChanged: metrics.answerChanged, commentChanged: metrics.commentChanged,
        });
      }
    }
    if (submit) {
      if (!submit.ok) {
        skipped.push({
          questionId,
          reason: submit.reason || 'submit_request_failed',
          // Submitting the same answer again resumes a retryable request.
          ...(submit.retryable === true ? { retryable: true } : {}),
        });
        return;
      }
      submitted.push({
        questionId,
        requestId: submit.requestId,
        status: submit.status,
        queued: submit.queued === true,
        replayed: submit.replayed === true,
      });
    }
  };
  for (const entry of entries) {
    if (!interrupted) {
      try {
        await saveEntry(entry);
        continue;
      } catch (error) {
        if (error?.status !== 503) throw error;
        interrupted = true;
      }
    } else if (!draftsOnly && (rootSubmitRequested || directSubmitRequested(entry.answer))) {
      submitRequestedCount++;
    }
    skipped.push({ questionId: entry.questionId, reason: 'agent_storage_unavailable', retryable: true });
  }
  const finalReviewRequired = drafts.length > 0 ? reviewRequired : true;
  const directSubmitIncomplete = submitRequestedCount > 0 && submitted.length < submitRequestedCount;
  const queued = submitted.filter(item => item.queued).length;
  const notes = [];
  if (submitRequestedCount) {
    notes.push(`${submitted.length} of ${submitRequestedCount} requested submissions accepted.`);
    if (queued) notes.push(`${queued} queued. Check their status before reporting completion.`);
    if (directSubmitIncomplete) notes.push('Check skipped entries. Retry only those marked retryable.');
  }
  if (reviewRequired) notes.push('Remaining drafts need explicit user authorization before submission.');
  if (!notes.length) notes.push('No drafts were saved. Check skipped entries.');
  const payload = {
    ok: !directSubmitIncomplete && !interrupted,
    ...(interrupted ? { reason: 'agent_storage_unavailable' } : directSubmitIncomplete ? { reason: 'direct_submit_incomplete' } : {}),
    sessionSlug: context.session.sessionSlug,
    draftCount: drafts.length,
    submitRequestedCount,
    submittedCount: submitted.length,
    skipped,
    drafts,
    ...(submitted.length ? { submitted } : {}),
    ...(draftEditMetrics.length ? { draftEditMetrics } : {}),
    reviewRequired: finalReviewRequired,
    review: { route: '/api/agent/preferences', note: notes.join(' ') },
  };
  assertNoSecretShape(payload, "Agent preference response must not serialize secrets.");
  return json(payload, { status: interrupted ? 503 : directSubmitIncomplete ? 422 : 200 });
}
