import { tr } from '../../utilities/i18n/translate';
import type { ResponseSlice, UnknownRecord } from './surveyToolTypes';
import {
  buildInterviewChangedFields,
  buildSelectedInterviewResearch,
  buildUnselectedInterviewResearch,
  INTERVIEW_DRAFT_ORIGINS,
  isTextInterviewQuestion,
  type InterviewResearchTier,
} from './sessionInterviewResearch';
import { capInterviewTranscript, isWithheldConsent, resolveConsentFlags } from './sessionInterviewConsent';
import { normalizeRecruitmentSource } from './sessionRecruitmentSource';
import { normalizeQuestionIdKey } from './surveyToolSignatures.js';

const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};

/**
 * Every question a responder can have edited. The pile filter narrows only what is
 * shown, so payloads and lookups must also see questions hidden by the filter.
 */
export const resolveEditableQuestionList = (state: {
  pileQuestions?: unknown;
  allQuestionsForFilter?: unknown;
}): UnknownRecord[] => {
  const seen = new Set<string>();
  return [state?.pileQuestions, state?.allQuestionsForFilter].flatMap((list) =>
    (Array.isArray(list) ? list : []).filter((question) => {
      const id = normalizeQuestionIdKey(asRecord(question).id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    }),
  );
};

const hasOwn = (value: UnknownRecord, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

const buildStableComparableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(buildStableComparableValue);
  if (value && typeof value === 'object') {
    return Object.keys(value as UnknownRecord)
      .sort()
      .reduce<UnknownRecord>((result, key) => {
        result[key] = buildStableComparableValue((value as UnknownRecord)[key]);
        return result;
      }, {});
  }
  return value === undefined ? null : value;
};

const responseValuesMatch = (left: unknown, right: unknown): boolean =>
  JSON.stringify(buildStableComparableValue(left)) === JSON.stringify(buildStableComparableValue(right));

const normalizeResearchCoverageCount = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.min(1_000_000, Math.floor(number));
};

const buildSubmittedResearchCoverage = (value: unknown): UnknownRecord | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const coverage = asRecord(value);
  const searchScopeNote = String(coverage.searchScopeNote || '')
    .trim()
    .slice(0, 500);
  return {
    historyChatsSearched: normalizeResearchCoverageCount(coverage.historyChatsSearched),
    historyChatsUsed: normalizeResearchCoverageCount(coverage.historyChatsUsed),
    memoryItemsSearched: normalizeResearchCoverageCount(coverage.memoryItemsSearched),
    memoryItemsUsed: normalizeResearchCoverageCount(coverage.memoryItemsUsed),
    connectedSourcesSearched: normalizeResearchCoverageCount(coverage.connectedSourcesSearched),
    connectedSourcesUsed: normalizeResearchCoverageCount(coverage.connectedSourcesUsed),
    userStatementsUsed: normalizeResearchCoverageCount(coverage.userStatementsUsed),
    ...(searchScopeNote ? { searchScopeNote } : {}),
  };
};

type ResponseFieldState = UnknownRecord & {
  value?: unknown;
  encrypted?: unknown;
  hash?: unknown;
  encryptedPortion?: unknown;
  audienceMode?: unknown;
};

type SurveyResponsePayloadState = Omit<ResponseSlice, 'answers' | 'additionalComments'> & {
  answers?: Record<string, ResponseFieldState> | null;
  additionalComments?: Record<string, ResponseFieldState> | null;
  interviewProvenance?: Record<string, UnknownRecord> | null;
};

export const captureInterviewPredictionComparisonSubmissions = (
  slice: ResponseSlice,
  questionIds: Iterable<string>,
): ResponseSlice => {
  const provenance = asRecord(slice.interviewProvenance);
  const submittedIds = new Set(questionIds);
  let nextProvenance: UnknownRecord | null = null;

  for (const rawQuestionId of submittedIds) {
    const questionId = String(rawQuestionId || '');
    const record = asRecord(provenance[questionId]);
    if (record.includePredictionComparison !== true) continue;

    if (!nextProvenance) nextProvenance = { ...provenance };
    nextProvenance[questionId] = {
      ...record,
      submissionValueSnapshot: {
        answer: asRecord(slice.answers?.[questionId]).value ?? '',
        additionalComments: asRecord(slice.additionalComments?.[questionId]).value ?? '',
      },
      ...(Array.isArray(record.unselectedDrafts)
        ? {
            unselectedDrafts: record.unselectedDrafts.map((raw) => {
              const draft = asRecord(raw);
              const id = String(draft.questionId || '');
              const answer = asRecord(slice.answers?.[id]);
              const additional = asRecord(slice.additionalComments?.[id]);
              return {
                ...draft,
                answerEncrypted: Boolean(answer.encrypted),
                commentsEncrypted: Boolean(
                  additional.encrypted || (additional.audienceMode !== 'explicit' && answer.encrypted),
                ),
                submissionValueSnapshot: submittedIds.has(id)
                  ? {
                      answer: answer.value ?? '',
                      additionalComments: additional.value ?? '',
                      importance: slice.importance?.[id] ?? null,
                      conviction: slice.conviction?.[id] ?? null,
                    }
                  : null,
              };
            }),
          }
        : {}),
    };
  }

  return nextProvenance ? { ...slice, interviewProvenance: nextProvenance } : slice;
};

type ResponseQuestionSource = UnknownRecord & {
  id: string;
  type?: unknown;
  prompt?: unknown;
  sessionName?: unknown;
};

type SurveyMetadataForJson = {
  surveyTitle: string | null;
  sessionName: string;
};

type ResponsePayloadField = UnknownRecord & {
  value: unknown;
  encrypted: boolean;
  encryptionAudience?: unknown;
  encryptionGateId?: unknown;
  audienceMode?: unknown;
  hash: unknown;
  encryptedPortion: unknown;
};

type ResponsePayloadEntry = UnknownRecord & {
  questionID: string;
  responder?: string;
  type?: unknown;
  prompt: string;
  conviction: number | null;
  importance: number | null;
  answer: ResponsePayloadField;
  additional: ResponsePayloadField;
  interviewProvenance?: UnknownRecord;
  recruitment?: { source: string };
  responderName?: string;
};

type ResponsePayload = UnknownRecord & {
  responses?: ResponsePayloadEntry[];
  answer?: ResponsePayloadField;
  additional?: ResponsePayloadField;
};

export interface BuildResponsePayloadOptions {
  // Mode flags
  isStandalone: boolean;
  singleQuestionMode: boolean;

  // Survey identity
  surveyId: string | undefined;
  account: string;
  surveyIndex: number;

  // State slices
  surveyResponseState: ResponseSlice | null;
  savedInterviewProvenance?: Record<string, unknown> | null;
  researchEnabled?: boolean;
  // An upload refuses an answer whose saved research choices came from a copy without them; a preview shows it without.
  refuseWithheldConsent?: boolean;
  questionPool: unknown[];
  pileQuestions: unknown[];

  // DI callbacks (from the class instance)
  resolveFieldEncryptionAudience: (field: ResponseFieldState, qid: string, fieldKey: string) => unknown;
  getQuestionEncryptionGates: (q: ResponseQuestionSource) => unknown[];
  resolveFieldEncryptionGateId: (field: ResponseFieldState, qid: string | null, fieldKey: string) => unknown;
  normalizeFieldAudienceMode: (mode: unknown, fieldKey: string, field: ResponseFieldState) => unknown;
  getSurveyMetadataForJson: (surveyHash: string) => SurveyMetadataForJson | null;
  resolveSessionContext: () => { sessionName: string };

  // Imported helpers (already pure, just pass them through)
  getConvictionFromSlice: (state: ResponseSlice, qid: string) => number | null;
  getImportanceFromSlice: (state: ResponseSlice, qid: string) => number | null;
  sanitizeQuestionPromptForResponsePayload: (q: ResponseQuestionSource, opts: { isLocked: boolean }) => string;
  recruitmentSource?: unknown;
  // Edited questions to include even when blank: a cleared answer is an explicit upload.
  includeQuestionIds?: Iterable<string> | null;
}

export const buildResponsePayload = (opts: BuildResponsePayloadOptions): ResponsePayload => {
  const surveyHash = opts.isStandalone || opts.singleQuestionMode ? undefined : opts.surveyId;

  const surveyResponseState = opts.surveyResponseState as SurveyResponsePayloadState | null;
  const poolFromState = Array.isArray(opts.questionPool) ? (opts.questionPool as ResponseQuestionSource[]) : [];
  const pilePool = Array.isArray(opts.pileQuestions) ? (opts.pileQuestions as ResponseQuestionSource[]) : [];

  if (!surveyResponseState) return {};

  const recruitmentSource = normalizeRecruitmentSource(opts.recruitmentSource);
  const recruitment = recruitmentSource ? { source: recruitmentSource } : null;

  let candidateQuestions: ResponseQuestionSource[] = [];
  if (poolFromState.length > 0) {
    candidateQuestions = poolFromState;
  } else if (pilePool.length > 0) {
    candidateQuestions = pilePool;
  } else {
    const ids = new Set([
      ...Object.keys(surveyResponseState.answers || {}),
      ...Object.keys(surveyResponseState.additionalComments || {}),
      ...Object.keys(surveyResponseState.importance || {}),
      ...Object.keys(surveyResponseState.conviction || {}),
    ]);
    candidateQuestions = Array.from(ids).map((id) => ({ id, type: 'freeform', prompt: '' }));
  }

  const hasMainAnswer = (ans: unknown) =>
    ans !== undefined && ans !== null && ans !== '' && (!Array.isArray(ans) || ans.length > 0);

  const hasAdditional = (val: unknown) => {
    if (val === undefined || val === null) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === 'object') return Object.keys(val).length > 0;
    return true;
  };
  const hasConviction = (qid: string) => opts.getConvictionFromSlice(surveyResponseState, qid) !== null;

  const shouldFilterByAnswered = opts.isStandalone || opts.singleQuestionMode || poolFromState.length === 0;
  const includedQuestionIds = new Set(Array.from(opts.includeQuestionIds || [], (id) => normalizeQuestionIdKey(id)));

  const answeredQuestions = shouldFilterByAnswered
    ? candidateQuestions.filter((q) => {
        const a = surveyResponseState.answers?.[q.id]?.value;
        const add = surveyResponseState.additionalComments?.[q.id]?.value;
        return (
          hasMainAnswer(a) ||
          hasAdditional(add) ||
          hasConviction(q.id) ||
          includedQuestionIds.has(normalizeQuestionIdKey(q.id))
        );
      })
    : candidateQuestions;

  // Each shared interview transcript goes up once, with the first of its answers. None does while any
  // answer or comment is encrypted: the conversation may repeat what was encrypted.
  const interviewTranscripts = asRecord(asRecord(surveyResponseState).interviewTranscripts);
  const transcriptsPlaced = new Set<string>();
  const anyFieldEncrypted = answeredQuestions.some((q) => {
    const answer = surveyResponseState.answers?.[q.id] || {};
    const additional = surveyResponseState.additionalComments?.[q.id] || {};
    return Boolean(answer.encrypted) || (hasAdditional(additional.value) && Boolean(additional.encrypted));
  });
  const responses = answeredQuestions.map((q) => {
    const answer = surveyResponseState.answers?.[q.id] || {};
    const additional = surveyResponseState.additionalComments?.[q.id] || {};
    const answerAudience = opts.resolveFieldEncryptionAudience(answer, q.id, 'answer');
    const additionalAudience = opts.resolveFieldEncryptionAudience(additional, q.id, 'additional');
    const additionalHasContent = hasAdditional(additional.value);
    const additionalEncrypted = additionalHasContent && !!additional.encrypted;
    // A blank answer has nothing encrypted, so it is sent as cleared, never with an envelope it once had.
    const answerEncrypted = !!answer.encrypted && hasMainAnswer(answer.value);
    const conviction = opts.getConvictionFromSlice(surveyResponseState, q.id);
    const importance = opts.getImportanceFromSlice(surveyResponseState, q.id);
    const importanceForPayload = importance !== null ? importance : conviction;
    // Only explicit edits override the latest saved consent. Hydration never creates an edit.
    const key = normalizeQuestionIdKey(q.id);
    const pending = asRecord(surveyResponseState.interviewProvenance);
    const pendingKey = hasOwn(pending, key) ? key : q.id;
    const rawInterviewProvenance = hasOwn(pending, pendingKey)
      ? pending[pendingKey]
      : (opts.savedInterviewProvenance?.[key] ?? opts.savedInterviewProvenance?.[q.id]);
    const interviewProvenanceRecord = asRecord(rawInterviewProvenance);
    // Built from a copy the Worker stripped of research material, this answer would leave the evaluation without
    // the person choosing to, so it isn't sent. Submit first tries to read it again signed in.
    if (opts.refuseWithheldConsent && isWithheldConsent(interviewProvenanceRecord))
      throw new Error(tr('Your research choices need a sign-in to load: submit again and approve it.'));
    const interviewSource = asRecord(interviewProvenanceRecord.source);
    // A draft can outlive the organiser's decision to stop research. Keep AI attribution independent.
    const researchEnabled = opts.researchEnabled !== false;
    const researchCoverage = researchEnabled && buildSubmittedResearchCoverage(interviewSource.researchCoverage);
    // A saved name or timestamp alone is not consent to AI attribution.
    const {
      includeAiProvenance,
      includePredictionComparison: consent,
      includeDraftText,
    } = resolveConsentFlags(interviewProvenanceRecord);
    const includePredictionComparison = researchEnabled && consent;
    const originalPrediction = asRecord(interviewProvenanceRecord.originalPrediction);
    const submissionValueSnapshot = asRecord(interviewProvenanceRecord.submissionValueSnapshot);
    const responderName = String(interviewProvenanceRecord.responderName || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 160);
    const originalComparisonValues = {
      answer: hasOwn(originalPrediction, 'answer') ? originalPrediction.answer : null,
      additionalComments: hasOwn(originalPrediction, 'additionalComments') ? originalPrediction.additionalComments : '',
      importance: hasOwn(originalPrediction, 'importance') ? originalPrediction.importance : null,
      conviction: hasOwn(originalPrediction, 'conviction') ? originalPrediction.conviction : null,
    };
    const submittedComparisonValues = {
      answer: hasOwn(submissionValueSnapshot, 'answer') ? submissionValueSnapshot.answer : (answer.value ?? ''),
      additionalComments: hasOwn(submissionValueSnapshot, 'additionalComments')
        ? submissionValueSnapshot.additionalComments
        : (additional.value ?? ''),
      // Research describes the bytes submitted, including the legacy conviction fallback.
      importance: importanceForPayload !== null ? importanceForPayload : null,
      conviction: conviction !== null ? conviction : null,
    };
    const comparisonFields = ['answer', 'additionalComments', 'importance', 'conviction'] as const;
    const changedFields = comparisonFields.filter(
      (field) => !responseValuesMatch(originalComparisonValues[field], submittedComparisonValues[field]),
    );
    // Historical comments can contain text even when the final comment was cleared.
    const researchAdditionalEncrypted =
      additional.encrypted === true || (additional.audienceMode !== 'explicit' && answer.encrypted === true);
    const redactedFields = [
      ...(answer.encrypted ? ['answer'] : []),
      ...(researchAdditionalEncrypted ? ['additionalComments'] : []),
    ];
    // Records without a tier are v1 and keep their original shape.
    const researchTier: InterviewResearchTier | null =
      interviewProvenanceRecord.researchTier === 'minimal' || interviewProvenanceRecord.researchTier === 'full'
        ? interviewProvenanceRecord.researchTier
        : null;
    const draftOrigin = (INTERVIEW_DRAFT_ORIGINS as string[]).includes(String(interviewProvenanceRecord.draftOrigin))
      ? String(interviewProvenanceRecord.draftOrigin)
      : null;
    const confidenceMeaning = ['keep', 'support'].includes(String(interviewProvenanceRecord.confidenceMeaning))
      ? String(interviewProvenanceRecord.confidenceMeaning)
      : null;
    const interviewId =
      includePredictionComparison && researchTier
        ? String(interviewProvenanceRecord.interviewId || '').slice(0, 64)
        : '';
    // The page's copy, or after a reload the one this answer already carries, so a re-save keeps it.
    const sharedTranscript = interviewTranscripts[interviewId] ?? interviewProvenanceRecord.transcript;
    // An upload sends only changed answers, so the transcript rides on one of those, never on one left as saved.
    const uploading =
      !opts.refuseWithheldConsent || !includedQuestionIds.size || includedQuestionIds.has(normalizeQuestionIdKey(q.id));
    const transcript =
      interviewId &&
      typeof sharedTranscript === 'string' &&
      uploading &&
      !transcriptsPlaced.has(interviewId) &&
      !anyFieldEncrypted
        ? capInterviewTranscript(sharedTranscript)
        : '';
    if (transcript) transcriptsPlaced.add(interviewId);
    // Whether the AI's draft was shown in review or hidden until the person answered.
    const predictionCondition = interviewProvenanceRecord.predictionCondition === 'blind' ? 'blind' : 'shown';
    const blindFields =
      predictionCondition === 'blind' && hasOwn(interviewProvenanceRecord, 'blindAnswer')
        ? {
            blindAnswer: interviewProvenanceRecord.blindAnswer,
            revealedAt: Number(interviewProvenanceRecord.revealedAt) || null,
          }
        : null;
    const researchOriginal = {
      ...originalComparisonValues,
      confidence: hasOwn(originalPrediction, 'confidence') ? originalPrediction.confidence : null,
      evidence: originalPrediction.evidence || '',
      revisions: interviewProvenanceRecord.predictionRevisions,
    };
    // A saved minimal record keeps no drafted text, so a resubmission can't compare text
    // fields with the AI's original; it keeps the decision made when the draft was reviewed.
    const textQuestion = isTextInterviewQuestion(q);
    const savedChangedFields = Array.isArray(interviewProvenanceRecord.changedFields)
      ? interviewProvenanceRecord.changedFields.map(String)
      : null;
    const textUnknown = (field: (typeof comparisonFields)[number]) =>
      field === 'additionalComments'
        ? !hasOwn(originalPrediction, 'additionalComments')
        : field === 'answer' && textQuestion && originalPrediction.answer === null;
    const carriedFields = researchTier === 'minimal' && savedChangedFields ? comparisonFields.filter(textUnknown) : [];
    const computedChangedFields = buildInterviewChangedFields(researchOriginal, submittedComparisonValues);
    const researchChangedFields = carriedFields.length
      ? comparisonFields.filter((field) =>
          carriedFields.includes(field) ? savedChangedFields?.includes(field) : computedChangedFields.includes(field),
        )
      : undefined;
    const selectedInterviewResearch = includePredictionComparison
      ? buildSelectedInterviewResearch(
          {
            questionId: q.id,
            ...submittedComparisonValues,
            userEditedFields: interviewProvenanceRecord.userEditedFields,
            original: researchOriginal,
            ...(blindFields ? { blindAnswer: blindFields.blindAnswer } : {}),
          },
          surveyResponseState,
          { tier: researchTier, textAnswer: textQuestion, changedFields: researchChangedFields },
        )
      : null;
    const safeOriginalPrediction = selectedInterviewResearch
      ? asRecord(selectedInterviewResearch.originalPrediction)
      : null;
    const safeFinalSubmitted = selectedInterviewResearch ? asRecord(selectedInterviewResearch.finalSubmitted) : null;
    const safePredictionRevisions = Array.isArray(selectedInterviewResearch?.predictionRevisions)
      ? selectedInterviewResearch.predictionRevisions
      : [];
    const safeChangedFields = Array.isArray(selectedInterviewResearch?.changedFields)
      ? selectedInterviewResearch.changedFields
      : changedFields;
    const safeUserEditedFields = Array.isArray(selectedInterviewResearch?.userEditedFields)
      ? selectedInterviewResearch.userEditedFields
      : [];
    const safeRedactedFields = Array.isArray(selectedInterviewResearch?.redactedFields)
      ? selectedInterviewResearch.redactedFields
      : redactedFields;
    const predictionComparison = includePredictionComparison
      ? {
          version: researchTier === 'minimal' ? 2 : 1,
          ...(researchTier === 'minimal' ? { researchTier } : {}),
          original: safeOriginalPrediction,
          ...(safePredictionRevisions.length ? { revisions: safePredictionRevisions } : {}),
          submitted: safeFinalSubmitted,
          changedFields: safeChangedFields,
          userEditedFields: safeUserEditedFields,
          redactedFields: safeRedactedFields,
        }
      : null;
    const interviewProvenance =
      (includeAiProvenance || includePredictionComparison) &&
      rawInterviewProvenance &&
      typeof rawInterviewProvenance === 'object'
        ? {
            version: includePredictionComparison && researchTier ? 2 : 1,
            ...(includePredictionComparison && researchTier ? { researchTier } : {}),
            ...(includePredictionComparison && researchTier && draftOrigin ? { draftOrigin } : {}),
            ...(includePredictionComparison && researchTier && interviewProvenanceRecord.mappingPromptVersion
              ? { mappingPromptVersion: String(interviewProvenanceRecord.mappingPromptVersion).slice(0, 128) }
              : {}),
            ...(includePredictionComparison && researchTier && interviewProvenanceRecord.voiceModel
              ? { voiceModel: String(interviewProvenanceRecord.voiceModel).slice(0, 128) }
              : {}),
            ...(includePredictionComparison && researchTier && interviewProvenanceRecord.voiceBriefRevision
              ? { voiceBriefRevision: String(interviewProvenanceRecord.voiceBriefRevision).slice(0, 64) }
              : {}),
            ...(interviewId ? { interviewId } : {}),
            // Only the person and the session's admins read it: the Worker withholds the whole record from others.
            ...(transcript ? { transcript } : {}),
            ...(includePredictionComparison && researchTier ? { predictionCondition } : {}),
            ...(includePredictionComparison && researchTier && confidenceMeaning ? { confidenceMeaning } : {}),
            ...(includePredictionComparison && researchTier && interviewProvenanceRecord.promptRevision
              ? { promptRevision: String(interviewProvenanceRecord.promptRevision).slice(0, 64) }
              : {}),
            // Only the consent is public; the text itself is kept apart, for config admins only.
            ...(includePredictionComparison && researchTier === 'minimal' && includeDraftText
              ? { draftTextConsent: true }
              : {}),
            ...(includePredictionComparison && researchTier && blindFields && selectedInterviewResearch
              ? { blindAnswer: selectedInterviewResearch.blindAnswer, revealedAt: blindFields.revealedAt }
              : {}),
            ...(includeAiProvenance
              ? {
                  source: {
                    platform: String(interviewSource.platform || 'other').slice(0, 64),
                    modelId: String(interviewSource.modelId || '').slice(0, 256),
                    verification: 'self_reported',
                    ...(researchCoverage ? { researchCoverage } : {}),
                  },
                  promptVersion: String(interviewProvenanceRecord.promptVersion || '').slice(0, 128),
                  questionSetHash: String(interviewProvenanceRecord.questionSetHash || '').slice(0, 256),
                }
              : {}),
            ...(safeOriginalPrediction ? { originalPrediction: safeOriginalPrediction } : {}),
            ...(safePredictionRevisions.length ? { predictionRevisions: safePredictionRevisions } : {}),
            ...(safeFinalSubmitted ? { finalSubmitted: safeFinalSubmitted } : {}),
            ...(includePredictionComparison ? { changedFields: safeChangedFields } : {}),
            ...(includePredictionComparison ? { userEditedFields: safeUserEditedFields } : {}),
            ...(includePredictionComparison ? { redactedFields: safeRedactedFields } : {}),
            ...(predictionComparison ? { predictionComparison } : {}),
            ...(includePredictionComparison &&
            researchTier !== 'minimal' &&
            Array.isArray(interviewProvenanceRecord.unselectedDrafts)
              ? {
                  unselectedPredictions: buildUnselectedInterviewResearch(
                    interviewProvenanceRecord.unselectedDrafts,
                    surveyResponseState,
                  ),
                }
              : {}),
            appliedAt: Number(interviewProvenanceRecord.appliedAt || 0) || null,
          }
        : null;

    return {
      questionID: q.id,
      responder: opts.account,
      type: q.type,
      prompt: opts.sanitizeQuestionPromptForResponsePayload(q, {
        isLocked: opts.getQuestionEncryptionGates(q).length > 0,
      }),
      conviction: conviction !== null ? conviction : null,
      importance: importanceForPayload !== null ? importanceForPayload : null,
      answer: {
        value: answer.value !== undefined ? answer.value : '',
        encrypted: answerEncrypted,
        encryptionAudience: answerAudience,
        encryptionGateId: answerEncrypted ? opts.resolveFieldEncryptionGateId(answer, q.id, 'answer') : null,
        audienceMode: 'explicit',
        hash: answer.hash || '',
        encryptedPortion: answerEncrypted ? answer.encryptedPortion || '' : '',
      },
      additional: {
        value: additional.value !== undefined ? additional.value : '',
        encrypted: additionalEncrypted,
        encryptionAudience: additionalAudience,
        encryptionGateId: additionalEncrypted
          ? opts.resolveFieldEncryptionGateId(additional, q.id, 'additional')
          : null,
        audienceMode: opts.normalizeFieldAudienceMode(additional?.audienceMode, 'additional', additional),
        hash: additional.hash || '',
        encryptedPortion: additionalEncrypted ? additional.encryptedPortion || '' : '',
      },
      ...(recruitment ? { recruitment } : {}),
      ...(responderName ? { responderName } : {}),
      ...(interviewProvenance ? { interviewProvenance } : {}),
    };
  });

  if (opts.singleQuestionMode) {
    let sessionName = '';
    const qInPool = poolFromState[0];
    if (qInPool?.sessionName) {
      sessionName = qInPool.sessionName as string;
    } else {
      const context = opts.resolveSessionContext();
      sessionName = context?.sessionName || '';
    }

    if (responses.length > 0) {
      return {
        timeStamp: Date.now(),
        sessionName,
        ...responses[0],
      };
    }

    const q = candidateQuestions[0];
    if (q) {
      return {
        timeStamp: Date.now(),
        sessionName,
        questionID: q.id,
        type: q.type,
        prompt: opts.sanitizeQuestionPromptForResponsePayload(q, {
          isLocked: opts.getQuestionEncryptionGates(q).length > 0,
        }),
        conviction: null,
        importance: null,
        answer: { value: '', encrypted: false, hash: '', encryptedPortion: '' },
        additional: { value: '', encrypted: false, hash: '', encryptedPortion: '' },
        ...(recruitment ? { recruitment } : {}),
      };
    }

    return {};
  }

  let surveyTitle = null;
  let sessionName = '';

  if (surveyHash) {
    const meta = opts.getSurveyMetadataForJson(surveyHash);
    surveyTitle = meta?.surveyTitle || null;
    sessionName = meta?.sessionName || '';
  } else {
    const context = opts.resolveSessionContext();
    if (context?.sessionName) sessionName = context.sessionName;
  }

  return {
    ...(surveyTitle ? { surveyTitle } : {}),
    ...(surveyHash !== undefined && { surveyID: surveyHash }),
    responder: opts.account,
    timeStamp: Date.now(),
    sessionName,
    responses,
  };
};
