import { resolveSessionAiModel } from './aiRequestPolicy.js';
import { toStr } from './stringCoercion.js';
import { normalizeResultsAnalysisSettings } from '../../shared/resultsAnalysisSettings.mjs';
import { RESULTS_ANALYSIS_INPUT_LIMITS as AI_LIMITS, RESULTS_ANALYSIS_INPUT_VERSION, sampleResultsAnalysis } from '../../shared/resultsAnalysisSample.mjs';
import { RESULTS_ANALYSIS_MAX_DRAFT_CHARS, draftTooLargeError } from './resultsAnalysisDraftLimits.js';
import { buildResultsAnalysisPrompt } from '../../shared/resultsAnalysisPrompt.mjs';
import { applyResultsAnalysisExposurePolicy, normalizeResultsAnalysisArtifact } from './resultsAnalysisArtifactValidation.js';
import {
  sha256Hex,
  stableCanonicalSerialize,
} from '../shared/deployHelperCore.mjs';
import {
  resolveCanonicalWorkerSessionIdHex,
} from './sessionConfigMutation.js';
import { normalizeWorkerConfigRecord } from './sessionConfigNormalization.js';
import { getSessionSecrets as getStoredSessionSecrets } from './sessionConfigSecretsStore.js';
import {
  normalizeWorkerSessionSlug,
} from './sessionSlugResolution.js';
import {
  getStorageIndexBinding,
  listCloudflareMetadataRows,
  listLatestResponseRows,
  readStoredCloudflarePayloadBytes,
  readStoredCloudflarePayloadsBulk,
} from './storageRouteExecution.js';
import { listHiddenStorageResourceIds, selectCanonicalStorageVersions } from './storageResourceOwnership.js';
import { buildSessionIdOf, compareIdentity, normalizeQuestionId, normalizeSessionIdHex } from './answerVersionStamp.js';
import { blockedQuestionIds } from './blockedQuestionIds.js';
import {
  isModelAllowed,
  normalizeAiRequestPayload,
} from './aiRequestNormalization.js';
import {
  proxyAnthropic as proxyAnthropicBoundary,
  proxyCustomRPC as proxyCustomRPCBoundary,
  proxyOpenAI as proxyOpenAIBoundary,
  proxyOpenRouter as proxyOpenRouterBoundary,
} from './aiProviderExecution.js';
import { json as jsonResponse } from './responseKvHelpers.js';
import { createOutboundUrlSafetyHelpersWithWorkerDeps } from './outboundUrlSafetyBinding.js';
import { metadataAccessMatchesPublishedAudience } from './storageAudience.js';
import { buildParticipantContextPrompt } from './contextSourceLoader.js';
import { formatValidAnalysisAnswer, readStoredRating } from './resultsAnalysisAnswerValidation.js';
import { agentQuestionFields, normalizeQuestionType } from '../../shared/questions/questionFields.mjs';
import { hasRatingScaleMetadata } from '../../shared/questions/ratingScale.mjs';
import { RESULTS_ANALYSIS_SCAN_LIMITS, RESULTS_BUILD_PAYLOAD_BYTES, createResultsAnalysisScanBudget, isStorageReadLimitError, jsonByteLength } from './storageScanBudget.js';
import { listAgentProposedQuestionsForSession } from './agent/agentQuestionProposals.mjs';
import { createAgentStorage } from './agent/storage.mjs';


const readCoordinatedResultsAnalysisStatusDefault = async (args = {}) => (
  (await import('./sessionWriteCoordinator.js')).readCoordinatedResultsAnalysisStatus(args)
);
const reserveCoordinatedResultsAnalysisDefault = async (args = {}) => (
  (await import('./sessionWriteCoordinator.js')).reserveCoordinatedResultsAnalysis(args)
);
const finalizeCoordinatedResultsAnalysisDefault = async (args = {}) => (
  (await import('./sessionWriteCoordinator.js')).finalizeCoordinatedResultsAnalysis(args)
);

const decoder = new TextDecoder();
const ANALYSIS_ARTIFACT_VERSION = 1;
const SOURCE_VERSION = String(RESULTS_ANALYSIS_INPUT_VERSION);
const RESULT_SECTION_ORDER = ['argumentMap', 'atlas', 'breakdown', 'riskMatrix'];
const DEFAULT_RESULTS_ANALYSIS_PROVIDER_TIMEOUT_MS = 8 * 60 * 1000;
const RESULTS_CONTEXT_CHARS = 12_000;

const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
const trim = (value) => toStr(value).trim();
const lower = (value) => trim(value).toLowerCase();
const getResultsAnalysisSettings = (config = {}) => normalizeResultsAnalysisSettings(
  config?.resultsAnalysis,
);
const getCanonicalSessionId = (config = {}) => normalizeSessionIdHex(resolveCanonicalWorkerSessionIdHex(config));
const publicDraft = (draft, config) => {
  if (!isObj(draft)) return null;
  const {
    participantWatermark,
    participantDigests,
    sourceSignature,
    viewSignature,
    reservationKey,
    attemptId,
    ...rest
  } = draft;
  return config ? { ...rest, artifact: applyCurrentArtifactPolicy(rest.artifact, config) } : rest;
};

const applyCurrentArtifactPolicy = (artifact, config) => applyResultsAnalysisExposurePolicy({
  artifact,
  exposure: normalizedResultsProfile(config)?.exposure,
  sections: normalizeRequestedSections([], getResultsAnalysisSettings(config)),
});

// An absent or unreadable payload cannot tell us whether it withdrew an
// earlier answer. Only rows selected for reading reach this point: encrypted
// rows and superseded versions can still be withheld without loading bytes.
const parseRequiredPayload = (bytes) => {
  if (!bytes?.length) throw new Error('Missing results analysis payload.');
  const payload = JSON.parse(decoder.decode(bytes));
  if (!isObj(payload)) throw new Error('Invalid results analysis payload.');
  return payload;
};

const ENCRYPTED_ENVELOPE_KEYS = new Set([
  'ciphertext',
  'cipherText',
  'encryptedContent',
  'encryptedKey',
  'encryptedPortion',
  'keyCipher',
  'payloadCiphertext',
  'wrappedKey',
]);

const encryptedEnvelopeValueHasContent = (value) => {
  if (value == null || value === false) return false;
  if (typeof value === 'string') return trim(value) !== '';
  if (Array.isArray(value)) return value.length > 0;
  if (isObj(value)) return Object.keys(value).length > 0;
  return true;
};

const isBlankFieldValue = (value) => value == null ||
  (typeof value === 'string' && !trim(value)) ||
  (Array.isArray(value) && value.length === 0) ||
  (isObj(value) && Object.keys(value).length === 0);

// Clients up to 0.6.7 uploaded a cleared locked answer or comment as
// { value: '', encrypted: true, encryptedPortion: '' }. A locked field always
// keeps its envelope beside a '*' mask, so a blank one without any is cleared.
const isClearedFieldWithLockFlag = (value) => hasOwn(value, 'value') &&
  isBlankFieldValue(value.value) &&
  !['envelope', ...ENCRYPTED_ENVELOPE_KEYS].some((key) => encryptedEnvelopeValueHasContent(value[key]));

// Also decides which committed responses the session coordinator marks locked.
export const valueLooksEncrypted = (value, depth = 0) => {
  if (depth > 5) return false;
  if (!isObj(value)) return false;
  if (value.locked === true || value.payloadEncrypted === true) return true;
  if (value.encrypted === true && !isClearedFieldWithLockFlag(value)) return true;
  if (Object.entries(value).some(([key, entry]) => ENCRYPTED_ENVELOPE_KEYS.has(key) && encryptedEnvelopeValueHasContent(entry))) return true;
  return Object.values(value).some((entry) => valueLooksEncrypted(entry, depth + 1));
};

const valueFromAnswerLike = (value) => {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return trim(value);
  if (Array.isArray(value)) return value.map(valueFromAnswerLike).filter((entry) => entry !== '').join('; ');
  if (isObj(value) && hasOwn(value, 'value')) return valueFromAnswerLike(value.value);
  return '';
};

// Only encryption flags and envelopes lock a field. The client's masks ('*',
// '[encrypted]') always carry encrypted:true, so public text that looks like a
// marker ("Locked", "***") is an answer. A mask without the flag is still a
// placeholder rather than an answer: it reads as blank, as in the client report.
const FIELD_MASKS = new Set(['*', '[encrypted]']);
const withoutFieldMask = (value) => {
  const raw = isObj(value) && hasOwn(value, 'value') ? value.value : value;
  return typeof raw === 'string' && FIELD_MASKS.has(raw.trim()) ? '' : value;
};

const rowLooksLocked = (row) => {
  if (!isObj(row)) return true;
  if (row.encrypted === true || row.payloadEncrypted === true || row.locked === true) return true;
  return valueLooksEncrypted(hasOwn(row, 'answer') ? row.answer : hasOwn(row, 'value') ? row.value : row.response);
};

const VALIDATED_QUESTION_TYPES = new Set(['binary', 'rating', 'multichoice', 'quadratic', 'freeform']);
const normalizeQuestionPrompt = (value) => trim(value).replace(/\s+/g, ' ').slice(0, 1200);
const clipRatingLabel = (label) => normalizeQuestionPrompt(label).slice(0, 120);

const normalizeSubmittedAt = (value) => {
  const text = trim(value);
  if (!text) return '';
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
};

const enabledSectionsFromSettings = (settings) => new Set([
  ...(settings?.views?.circles ? ['argumentMap', 'atlas'] : []),
  ...(settings?.views?.breakdown ? ['breakdown'] : []),
  ...(settings?.views?.riskMatrix ? ['riskMatrix'] : []),
]);

const normalizeRequestedSections = (sections, settings) => {
  const requested = Array.isArray(sections) && sections.length
    ? sections.map((entry) => trim(entry)).filter(Boolean)
    : [
        ...(settings?.views?.circles ? ['circles'] : []),
        ...(settings?.views?.breakdown ? ['breakdown'] : []),
        ...(settings?.views?.riskMatrix ? ['riskMatrix'] : []),
      ];
  const enabled = enabledSectionsFromSettings(settings);
  const out = new Set();
  requested.forEach((section) => {
    if (section === 'circles') {
      out.add('argumentMap');
      out.add('atlas');
    } else if (section === 'argumentMap' || section === 'atlas' || section === 'breakdown' || section === 'riskMatrix') {
      out.add(section);
    }
  });
  return RESULT_SECTION_ORDER.filter((section) => out.has(section) && enabled.has(section));
};

export const resolveResultsAnalysisCapability = ({ config } = {}) => {
  const normalizedConfig = normalizeWorkerConfigRecord(config || {}, { slug: normalizeWorkerSessionSlug(config?.slug) });
  const authorityMode = lower(normalizedConfig?.sessionModeProfile?.authority?.mode);
  const storageBackend = lower(normalizedConfig?.sessionModeProfile?.storage?.backend || normalizedConfig?.storageProfile?.backend);
  const workerCanonicalCloudflare = authorityMode === 'worker_canonical' && storageBackend === 'cloudflare';
  if (config?.scopes?.ai === false) {
    return {
      manual: { supported: false, sourceKinds: [], reason: 'ai_scope_disabled' },
      automatic: { supported: false, sourceKinds: [], reason: 'ai_scope_disabled' },
      reason: 'ai_scope_disabled',
    };
  }
  return {
    manual: {
      supported: true,
      sourceKinds: workerCanonicalCloudflare ? ['worker-canonical', 'admin-snapshot'] : ['admin-snapshot'],
    },
    automatic: workerCanonicalCloudflare
      ? { supported: true, sourceKinds: ['worker-canonical'] }
      : {
          supported: false,
          sourceKinds: [],
          reason: 'background_requires_worker_canonical_cloudflare',
        },
    reason: workerCanonicalCloudflare ? '' : 'background_requires_worker_canonical_cloudflare',
  };
};

const participantDigest = async (sourceKey) => sha256Hex(`participant:${trim(sourceKey).toLowerCase()}`);

const normalizeQuestionRecord = (question) => {
  if (!isObj(question)) return null;
  const questionId = normalizeQuestionId(question.questionId || question.questionID || question.id);
  if (!questionId) return null;
  // Preserve the legacy text and unknown types accepted by admin snapshots.
  const declared = trim(question.questionType || question.type).slice(0, 64);
  const fields = agentQuestionFields(question, declared || 'text');
  // Legacy snapshots also used an unscaled "number" for arbitrary text.
  const legacyNumber = declared === 'number' && !question.rating_scale && !hasRatingScaleMetadata(question)
    && (question.scale ?? question.ratingScale ?? question).step == null;
  const type = declared === 'text' || legacyNumber ? declared : fields.type;
  const { scale, options, singleSelect, maxSelections } = fields;
  return {
    questionId,
    id: questionId,
    prompt: normalizeQuestionPrompt(question.prompt || question.questionPrompt || question.questionText || question.text || question.title),
    type,
    options,
    tags: Array.isArray(question.tags)
      ? question.tags.slice(0, AI_LIMITS.maxTagsPerQuestion).map((tag) => normalizeQuestionPrompt(tag).slice(0, 120)).filter(Boolean)
      : [],
    ...(type === 'rating' ? { scale: { ...scale, minLabel: clipRatingLabel(scale.minLabel), maxLabel: clipRatingLabel(scale.maxLabel) } } : {}),
    ...(type === 'multichoice' ? { singleSelect, ...(maxSelections ? { maxSelections } : {}) } : {}),
    ...(type === 'quadratic' ? { voiceCredits: fields.voiceCredits } : {}),
  };
};

// Worker time orders a participant's answers. Equal times have no order, so
// the immutable storage id breaks the tie, as the client does
// (client/src/utilities/survey/workerResponseRecency.ts).
const isNewerResponseRow = (candidate, current) => (
  candidate.rowTime > current.rowTime ||
  (candidate.rowTime === current.rowTime && candidate.storageRefId > current.storageRefId)
);

// What reading a response row depends on: the session it must name and the
// questions it may answer. The whole read and the tally (resultsTally.js)
// share it and the three steps below, so both keep and leave out the same rows.
export const analysisContext = ({ questions, slug, config }) => {
  const blocked = new Set(blockedQuestionIds(config));
  const questionMap = new Map();
  (Array.isArray(questions) ? questions : []).forEach((question) => {
    const normalized = normalizeQuestionRecord(question);
    if (normalized && !blocked.has(lower(normalized.questionId))) questionMap.set(normalized.questionId, normalized);
  });
  return {
    config,
    expectedSlug: normalizeWorkerSessionSlug(slug || config?.slug),
    expectedSessionId: normalizeSessionIdHex(resolveCanonicalWorkerSessionIdHex(config)),
    blocked,
    questionMap,
  };
};

const LOCKED_ROW = Symbol('locked row');
// A row's place in the choice of each person's latest answer to a question,
// or null for a row that takes no part in it.
export const responseCandidate = async (row, context, { strictLocked = false, requireKnownQuestion = false, listedVersions = null } = {}) => {
  const { config, expectedSlug, expectedSessionId, blocked, questionMap } = context;
  if (!isObj(row)) return null;
  // A listed older version passed this check when it was stored (answerVersionStamp).
  if (!listedVersions?.has(row) && !compareIdentity({ slug: expectedSlug, config: { ...config, sessionIdHex: expectedSessionId }, suppliedSlug: row.sessionSlug, suppliedSessionId: row.sessionId || row.sessionIdHex, allowInherited: strictLocked === true })) return null;
  if (strictLocked && rowLooksLocked(row)) return LOCKED_ROW;
  const questionId = normalizeQuestionId(row.questionId || row.questionID || row.id);
  if (!questionId || blocked.has(lower(questionId)) || (requireKnownQuestion && !questionMap.has(questionId))) return null;
  const participantSource = trim(row.__trustedParticipantId || row.participantId || row.responder || row.address || row.account || '');
  if (!participantSource) return null;
  return {
    row,
    questionId,
    participantSource,
    participantKey: await participantDigest(participantSource),
    rowTime: Date.parse(row.submittedAt || row.createdAt || row.timestamp || '') || 0,
    storageRefId: trim(row.__storageRefId),
  };
};

// A person's latest answer to a question as a build keeps it (`included`), or
// left out, with `locked` 1 when it is counted as locked.
export const includedResponse = ({ row, questionId, participantKey }, { questionMap }, requireKnownQuestion = false) => {
  if (row.__withheld === true) return { locked: 0 };
  if (rowLooksLocked(row)) return { locked: 1 };
  if (!questionMap.has(questionId)) {
    const inferred = normalizeQuestionRecord({
      ...row,
      questionId,
      prompt: row.prompt || row.questionPrompt || row.questionText || row.question || row.text,
    });
    if (inferred) questionMap.set(questionId, inferred);
  }
  const answerValue = withoutFieldMask(hasOwn(row, 'answer') ? row.answer : (hasOwn(row, 'value') ? row.value : row.response));
  const additionalValue = hasOwn(row, 'additional') ? row.additional : (hasOwn(row, 'additionalComments') ? row.additionalComments : (hasOwn(row, 'comments') ? row.comments : row.comment));
  const knownQuestion = questionMap.get(questionId) || {};
  // A host correction must not turn prose such as "yes" into a vote.
  // Check after selecting the latest revision, so older votes stay superseded.
  const originalType = normalizeQuestionType({ type: row.type, questionType: row.questionType }, '');
  const currentType = normalizeQuestionType(knownQuestion, '');
  if (originalType && currentType && originalType !== currentType) return { locked: 0 };
  // Answers to the current question types are validated against the question
  // in both sources: invalid answers are not evidence, and quadratic
  // allocations reach the AI with option labels. Admin snapshots keep the
  // legacy shapes of other types (such as "poll") as text, as before.
  const validatedAnswer = requireKnownQuestion || VALIDATED_QUESTION_TYPES.has(knownQuestion.type)
    ? formatValidAnalysisAnswer(answerValue, knownQuestion)
    : valueFromAnswerLike(answerValue);
  if (validatedAnswer === null) return { locked: 0 };
  const answer = Array.isArray(validatedAnswer) ? validatedAnswer : validatedAnswer.slice(0, 4000);
  const additionalLocked = valueLooksEncrypted(additionalValue);
  const additionalComments = additionalLocked ? '' : valueFromAnswerLike(withoutFieldMask(additionalValue)).slice(0, 2000);
  if (!answer.length && !additionalComments) return { locked: additionalLocked ? 1 : 0 };
  return {
    included: {
      questionId,
      participantKey,
      answer,
      additionalComments,
      importance: encryptedEnvelopeValueHasContent(row.importanceEncrypted) ? null : readStoredRating(row.importance),
      conviction: encryptedEnvelopeValueHasContent(row.convictionEncrypted) ? null : readStoredRating(row.conviction),
      submittedAt: normalizeSubmittedAt(row.submittedAt || row.createdAt || row.timestamp),
      questionType: knownQuestion.type || 'text',
    },
  };
};

const normalizeSanitizedRows = async ({ rows, questions, slug, config, strictLocked, requireKnownQuestion = false, listedVersions = null }) => {
  const context = analysisContext({ questions, slug, config });

  // Each participant's latest row per question wins before any filter, so a
  // newer locked, cleared or invalid answer withdraws an older public one.
  // Superseded rows are not counted as excluded or locked.
  const latestByQuestionParticipant = new Map();
  const participantSources = new Map();
  let excludedCount = 0;
  let lockedCount = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const candidate = await responseCandidate(row, context, { strictLocked, requireKnownQuestion, listedVersions });
    if (candidate === LOCKED_ROW) {
      return { ok: false, status: 400, error: 'Encrypted or locked response rows cannot be used for admin snapshot generation.' };
    }
    if (!candidate) {
      excludedCount += 1;
      continue;
    }
    participantSources.set(candidate.participantKey, candidate.participantSource);
    const dedupeKey = `${candidate.questionId}:${candidate.participantKey}`;
    const existing = latestByQuestionParticipant.get(dedupeKey);
    if (!existing || isNewerResponseRow(candidate, existing)) latestByQuestionParticipant.set(dedupeKey, candidate);
  }
  // An unread older version can win only if its newer one failed to read as
  // stamped; the caller then reads every version.
  if (listedVersions && [...latestByQuestionParticipant.values()].some(({ row }) => listedVersions.has(row))) {
    return { ok: false, listedVersionWon: true };
  }

  const includedRows = [];
  const participantDigests = new Set();
  for (const candidate of latestByQuestionParticipant.values()) {
    const kept = includedResponse(candidate, context, requireKnownQuestion);
    if (!kept.included) {
      excludedCount += 1;
      lockedCount += kept.locked;
      continue;
    }
    participantDigests.add(candidate.participantKey);
    includedRows.push(kept.included);
  }
  return {
    ok: true,
    ...analysisSnapshot({ includedRows, participantDigests: [...participantDigests].sort(), participantSources, context, excludedCount, lockedCount }),
  };
};

// The snapshot a build reads, from the rows kept: every participant named
// participant_001… in digest order, and the AI's sample drawn a round at a
// time across the questions. `answeredQuestionIds` says which questions have
// answers when `includedRows` is itself a sample of them.
export const analysisSnapshot = ({ includedRows, participantDigests: sortedParticipantDigests, participantSources, context, excludedCount, lockedCount, answeredQuestionIds: knownAnswered = null }) => {
  const { config, expectedSlug, expectedSessionId, questionMap } = context;
  const participantLabels = new Map(sortedParticipantDigests.map((digest, index) => [digest, `participant_${String(index + 1).padStart(3, '0')}`]));
  const participants = sortedParticipantDigests.map((digest) => ({ syntheticId: participantLabels.get(digest) }));
  // Never in a prompt or a draft (a Map serializes as {}): only a debate atlas
  // build reads it, to show each participant it places by address.
  const participantAddresses = new Map(sortedParticipantDigests
    .map((digest) => [participantLabels.get(digest), lower(participantSources.get(digest))])
    .filter(([, source]) => /^0x[0-9a-f]{40}$/.test(source)));
  const responseRows = includedRows
    .sort((a, b) => a.questionId.localeCompare(b.questionId) || (participantLabels.get(a.participantKey) || '').localeCompare(participantLabels.get(b.participantKey) || ''));
  const sanitizedResponses = responseRows.map((row, index) => ({
    responseId: `r${index + 1}`,
    questionId: row.questionId,
    participantId: participantLabels.get(row.participantKey) || 'participant_000',
    answer: row.answer,
    ...(row.additionalComments ? { additional: row.additionalComments } : {}),
    ...(row.importance !== null ? { importance: row.importance } : {}),
    ...(row.conviction !== null ? { conviction: row.conviction } : {}),
    ...(row.submittedAt ? { submittedAt: row.submittedAt } : {}),
  }));
  const answeredQuestionIds = knownAnswered || new Set(responseRows.map((row) => row.questionId));
  const sanitizedQuestions = [...questionMap.values()]
    .filter((question) => question.questionId)
    .sort((a, b) => {
      const aAnswered = answeredQuestionIds.has(a.questionId) ? 0 : 1;
      const bAnswered = answeredQuestionIds.has(b.questionId) ? 0 : 1;
      return aAnswered - bAnswered || a.questionId.localeCompare(b.questionId);
    });
  const sample = sampleResultsAnalysis(sanitizedQuestions.map((question) => question.questionId), responseRows);
  const aiResponses = sample.responses
    .map((row) => ({
      ...(row.additionalComments ? { additional: row.additionalComments.slice(0, AI_LIMITS.maxResponseAdditionalChars) } : {}),
      answer: (Array.isArray(row.answer) ? row.answer.join('; ') : row.answer).slice(0, AI_LIMITS.maxResponseAnswerChars),
      participantId: participantLabels.get(row.participantKey) || 'participant_000',
      questionId: row.questionId,
      questionType: row.questionType,
    }));
  const aiQuestions = sample.questionIds.map((id) => questionMap.get(id)).map((question) => ({
    id: question.questionId,
    prompt: question.prompt.slice(0, AI_LIMITS.maxQuestionPromptChars),
    type: question.type,
    options: question.options.slice(0, AI_LIMITS.maxOptionsPerQuestion).map((option) => option.slice(0, 140)),
    tags: question.tags,
    ...(question.scale ? { scale: question.scale } : {}),
    ...(question.type === 'multichoice' ? { singleSelect: question.singleSelect, ...(question.maxSelections ? { maxSelections: question.maxSelections } : {}) } : {}),
    ...(question.type === 'quadratic' ? { voiceCredits: question.voiceCredits ?? 99 } : {}),
  }));
  const aiSnapshot = {
    counts: sample.counts,
    inputLimits: AI_LIMITS,
    questions: aiQuestions,
    responses: aiResponses,
    segmentDimensions: [],
    session: { name: trim(config?.sessionName), slug: expectedSlug },
  };
  return {
    snapshot: {
      sessionSlug: expectedSlug,
      sessionId: expectedSessionId,
      questions: sanitizedQuestions.map(({ questionId, ...question }) => ({ ...question, id: question.id || questionId })),
      responses: sanitizedResponses,
    },
    aiSnapshot,
    counts: {
      responseCount: sanitizedResponses.length,
      participantCount: participants.length,
      aiInputParticipantCount: sample.counts.participants,
      aiInputQuestionsWithEvidence: sample.counts.questionsWithEvidence,
      excludedCount,
      lockedCount,
      aiInputResponseCount: aiResponses.length,
      aiInputQuestionCount: aiQuestions.length,
      totalQuestionCount: sanitizedQuestions.length,
    },
    participants,
    participantDigests: sortedParticipantDigests,
    participantAddresses,
  };
};

// Readable or not, every version of an answer reaches the choice of latest, so a
// newer restricted answer withdraws an older public one and then stays out itself.
const toResponseRow = (metadata, payload, config) => ({
  ...payload,
  __trustedParticipantId: metadata.responder,
  __storageRefId: metadata.id,
  __withheld: !metadataAccessMatchesPublishedAudience(metadata, config),
  responder: metadata.responder,
  createdAt: metadata.createdAt,
  submittedAt: metadata.createdAt,
  timestamp: metadata.createdAt,
  encrypted: metadata.encrypted === true || metadata.payloadEncrypted === true || payload.encrypted === true || payload.payloadEncrypted === true,
});

// An answer as a build keeps it, counted against the build's answer budget:
// research material is stored with some answers but no build reads it.
const ANSWER_READ_SLICE = 500;
const ANSWER_READ_SLICE_BYTES = 4 * 1024 * 1024;
// Rows in slices of at most 500, or of about 4 MiB as their metadata gives
// their stored sizes, so a slice's stored bytes are dropped before the next.
export const answerSlices = (rows) => {
  const slices = [];
  let slice = [];
  let bytes = 0;
  for (const row of rows) {
    const size = Number(row?.metadata?.size) || 0;
    if (slice.length && (slice.length === ANSWER_READ_SLICE || bytes + size > ANSWER_READ_SLICE_BYTES)) {
      slices.push(slice);
      slice = [];
      bytes = 0;
    }
    slice.push(row);
    bytes += size;
  }
  if (slice.length) slices.push(slice);
  return slices;
};
const keptAnswer = (payload, budget) => {
  const { interviewProvenance: _research, ...kept } = payload;
  budget.answer(kept);
  return kept;
};

const isEncrypted = (metadata) => metadata.encrypted === true || metadata.payloadEncrypted === true;
// KV payloads come in bulk reads; any the bulk read did not cover (R2's) are
// read one by one, strictly, so a KV fallback that fails stops the snapshot too.
export const storedPayloadReader = ({ env, index, slug, budget }) => async (metadataList) => {
  const payloads = await readStoredCloudflarePayloadsBulk({ env, index, slug, metadataList, budget });
  return (metadata) => (payloads.has(trim(metadata.id))
    ? payloads.get(trim(metadata.id))
    : readStoredCloudflarePayloadBytes({ env, index, slug, metadata, strict: true, budget }));
};
// Whether a stored answer's payload is read at all.
export const readsAnswerPayload = (metadata) => isObj(metadata) && !!trim(metadata.responder) && !isEncrypted(metadata);

// A stored answer as the choice of latest reads it (`row`), or left out
// before that, with `locked` 1 when it is counted as locked.
export const storedResponseRow = async ({ metadata, readPayload, config, budget }) => {
  if (!isObj(metadata) || !trim(metadata.responder)) return { locked: 0 };
  // Encrypted bytes do not say which question they answer, so these rows
  // cannot be matched to an older answer.
  if (isEncrypted(metadata)) return { locked: metadataAccessMatchesPublishedAudience(metadata, config) ? 1 : 0 };
  const payload = parseRequiredPayload(await readPayload(metadata));
  return { row: toResponseRow(metadata, keptAnswer(payload, budget), config) };
};

// A stored answer that names a hidden or blocked question. A build leaves it
// out unread, so it never counts as locked and a lost payload cannot stop the
// build. An upload names a readable answer's question as `answerQuestionId`
// (answerVersionStamp); an encrypted answer's record names none.
export const answersHiddenQuestion = (metadata, hiddenQuestionIds) =>
  [metadata?.answerQuestionId, metadata?.questionId].some((id) => !!trim(id) && hiddenQuestionIds.has(lower(id)));

// The questions agents proposed and the session still shows. They are kept
// under the session's agent prefix, apart from its own questions, while the
// answers to them are stored like any other (responseAnswerValidation.js). A
// list that cannot be read to its end throws, so a build stops.
const readProposedQuestions = async ({ env, slug, config, budget }) => {
  let kv = null;
  try {
    kv = createAgentStorage({ kv: env.GROUP_KV, sessionId: trim(config?.sessionId), cursorSecret: env.TOKEN_HMAC_SECRET });
  } catch { /* no agent storage for this session: nothing was proposed in it */ }
  if (!kv) return [];
  const counted = (read) => (...args) => { budget.operation(); return read(...args); };
  return listAgentProposedQuestionsForSession({
    AGENT_ACTION_KV: { list: counted(kv.list), get: counted(kv.get) },
    // With a reader the listing fetches a page's records in one call, not one each.
    AGENT_SERVICES: { questionReader: () => null },
  }, slug);
};

// The session's questions as a build reads them: each one's current version
// and the questions agents proposed, hidden and withheld ones left out. With
// the ids of hidden and blocked questions.
export const readQuestionsAndHiddenIds = async ({ env, index, slug, config, budget }) => {
  const readPayloads = storedPayloadReader({ env, index, slug, budget });
  const questionRows = await listCloudflareMetadataRows({ index, slug, resource: 'questions', budget, strict: true });
  const hiddenQuestionIds = await listHiddenStorageResourceIds({ index, slug, resource: 'questions', budget });
  for (const id of blockedQuestionIds(config)) hiddenQuestionIds.add(lower(id));
  const isHiddenQuestionMetadata = (metadata) => metadata.hidden === true ||
    (trim(metadata.resourceId) && hiddenQuestionIds.has(lower(metadata.resourceId)));
  const readableQuestion = (metadata) => isObj(metadata) && !isHiddenQuestionMetadata(metadata) && !isEncrypted(metadata) &&
    metadataAccessMatchesPublishedAudience(metadata, config);
  const readQuestionPayload = await readPayloads(questionRows.map((row) => row?.metadata).filter(readableQuestion));
  const candidates = [];
  for (const row of questionRows) {
    const metadata = row?.metadata;
    if (!isObj(metadata) || isHiddenQuestionMetadata(metadata)) continue;
    const version = {
      createdAtMs: Date.parse(trim(metadata.createdAt)) || 0,
      storageRefId: trim(metadata.id),
      uploader: trim(metadata.uploader),
      uploadAuthority: metadata.uploadAuthority,
    };
    const trustedId = lower(metadata.resourceId);
    // A version this audience cannot read can still be the current one, so it
    // competes too, and an older public version is not promoted in its place.
    if (!readableQuestion(metadata)) {
      if (trustedId) candidates.push({ ...version, resourceId: trustedId, withheld: true });
      continue;
    }
    const payload = parseRequiredPayload(await readQuestionPayload(metadata));
    if (!compareIdentity({ slug, config, suppliedSlug: payload.sessionSlug, suppliedSessionId: payload.sessionId || payload.sessionIdHex })) continue;
    // Key on the id the upload route checked for ownership (stored lower case).
    // Legacy rows without it read the payload id in the same order, id first,
    // so a second id field in the payload cannot claim another question.
    const payloadId = trim(payload.id || payload.questionId || payload.questionID);
    const normalized = normalizeQuestionRecord({
      ...payload,
      questionId: trustedId && lower(payloadId) !== trustedId ? trustedId : payloadId,
    });
    if (!normalized || hiddenQuestionIds.has(lower(normalized.questionId))) continue;
    candidates.push({ ...version, resourceId: normalized.questionId, question: normalized });
  }
  // Only an upload-time admin stamp can replace the earliest ordinary version.
  const questions = selectCanonicalStorageVersions(candidates)
    .filter((candidate) => !candidate.withheld)
    .map((candidate) => candidate.question);
  // A stored question keeps its id, withheld or not, over a proposal of the same id.
  const stored = new Set(candidates.map((candidate) => lower(candidate.resourceId)));
  for (const proposed of await readProposedQuestions({ env, slug, config, budget })) {
    const question = normalizeQuestionRecord(proposed);
    const id = lower(question?.questionId);
    if (!id || stored.has(id) || hiddenQuestionIds.has(id)) continue;
    stored.add(id);
    questions.push(question);
  }
  return { questions, hiddenQuestionIds };
};

const readWorkerCanonicalResultsAnalysisSource = async ({ env, slug, config, committedResponses = [], budget, latestOnly = true }) => {
  const index = getStorageIndexBinding(env);
  if (!index || typeof index.list !== 'function' || typeof index.get !== 'function') {
    return { ok: false, status: 501, error: 'Cloudflare storage index binding not configured.' };
  }
  const readPayloads = storedPayloadReader({ env, index, slug, budget });
  const { questions, hiddenQuestionIds } = await readQuestionsAndHiddenIds({ env, index, slug, config, budget });

  // Each person's older answers to a question stay unread when list entries
  // show a newer one; they still take part, unread, in choosing the latest.
  const listedVersions = latestOnly ? new WeakSet() : null;
  const rows = latestOnly
    ? await listLatestResponseRows({ env, index, slug, sessionId: buildSessionIdOf(config), budget })
    : await listCloudflareMetadataRows({ env, index, slug, resource: 'responses', budget, strict: true });
  const responseRows = [];
  const committed = Array.isArray(committedResponses) ? committedResponses : [];
  const awaitingIndex = new Set(committed.filter(entry => entry?.awaitingIndex).map(entry => entry.metadata.id));
  if (awaitingIndex.size) {
    for (const row of rows) awaitingIndex.delete(row.listed?.id || row.metadata?.id);
    if (awaitingIndex.size) return SNAPSHOT_CHANGED;
  }
  const queued = committed.filter(entry => !entry?.awaitingIndex);
  // Track only queued IDs. The stored payload supersedes its shortened queue
  // copy once successfully read, even when the answer is later withdrawn.
  const pendingIds = new Set(queued.map((entry) => trim(entry?.metadata?.id)).filter(Boolean));
  let excludedCount = 0;
  let lockedCount = 0;
  // A slice's stored bytes are dropped once its answers are kept.
  for (const slice of answerSlices(rows)) {
    const isBlockedResponseMetadata = (metadata) => answersHiddenQuestion(metadata, hiddenQuestionIds);
    const readResponsePayload = await readPayloads(slice.map((row) => row?.metadata)
      .filter((metadata) => isObj(metadata) && trim(metadata.responder) && !isEncrypted(metadata) && !isBlockedResponseMetadata(metadata)));
    for (const row of slice) {
      if (row?.listed) {
        const { questionId, responder, id, createdAt } = row.listed;
        // The listing already established that this exact revision is superseded.
        pendingIds.delete(id);
        const version = { questionId, __trustedParticipantId: responder, __storageRefId: id, responder,
          createdAt, submittedAt: createdAt, timestamp: createdAt };
        listedVersions.add(version);
        responseRows.push(version);
        continue;
      }
      const metadata = row?.metadata;
      if (!isObj(metadata) || !trim(metadata.responder) || isBlockedResponseMetadata(metadata)) {
        excludedCount += 1;
        if (pendingIds.size && isObj(metadata)) pendingIds.delete(trim(metadata.id));
        continue;
      }
      // Encrypted bytes do not say which question they answer, so these rows
      // cannot be matched to an older answer.
      if (isEncrypted(metadata)) {
        excludedCount += 1;
        if (metadataAccessMatchesPublishedAudience(metadata, config)) lockedCount += 1;
        continue;
      }
      const payload = parseRequiredPayload(await readResponsePayload(metadata));
      responseRows.push(toResponseRow(metadata, keptAnswer(payload, budget), config));
      if (pendingIds.size) pendingIds.delete(trim(metadata.id));
    }
  }
  // Suppress an exact storage revision before charging any of the budgets.
  // A newer answer to the same question still counts until the index catches up.
  for (const committed of queued) {
    const id = trim(committed?.metadata?.id);
    if (id && !pendingIds.has(id)) continue;
    budget.rows();
    budget.payload(jsonByteLength(committed));
    const metadata = committed?.metadata;
    const payload = committed?.payload;
    if (!isObj(metadata) || !isObj(payload) || !trim(metadata.responder)) {
      excludedCount += 1;
      continue;
    }
    responseRows.push(toResponseRow(metadata, keptAnswer(payload, budget), config));
    pendingIds.delete(id);
  }
  const normalized = await normalizeSanitizedRows({ rows: responseRows, questions, slug, config, strictLocked: false, requireKnownQuestion: true, listedVersions });
  if (!normalized.ok) return normalized;
  return {
    ...normalized,
    counts: {
      ...normalized.counts,
      excludedCount: normalized.counts.excludedCount + excludedCount,
      lockedCount: normalized.counts.lockedCount + lockedCount,
    },
  };
};

// Each person's latest answer to a question counts, with every version of
// answers stored before answers named their question.
const MIB = 1024 * 1024;
const snapshotLimitText = (kind) => {
  if (kind === 'rows' || kind === 'listed') {
    return `AI builds read at most ${RESULTS_ANALYSIS_SCAN_LIMITS.rows.toLocaleString('en-US')} stored question and answer versions at once, and this session stores more.`;
  }
  if (kind === 'answerBytes') {
    return `The answers an AI build reads for this session hold more than ${RESULTS_ANALYSIS_SCAN_LIMITS.answerBytes / MIB} MiB of text, the most it reads at once.`;
  }
  if (kind === 'payloadBytes') {
    return `This session’s stored questions and answers, research material included, are larger than the ${RESULTS_BUILD_PAYLOAD_BYTES / MIB} MiB an AI build reads at once.`;
  }
  return 'This session’s stored questions and answers are too large for an AI build to read at once.';
};

const SNAPSHOT_CHANGED = {
  ok: false, status: 503, reason: 'results_analysis_snapshot_unavailable',
  error: 'Answers changed while the results were read. No report was generated; the last successful report is unchanged. Try again.',
};

// A session whose coordinator keeps its answers, and which this read refuses
// for size, is read from its tally instead (resultsTally.js): exact counts and
// a sample of the answers. `sample: false` keeps the refusal, for a reader
// that must have every answer; `sample: 'written'` samples written answers only.
export const loadWorkerCanonicalResultsAnalysisSource = async (args = {}) => {
  const tally = args.sample === false ? null : await import('./resultsTally.js');
  const ahead = await tally?.tallySourceBeforeWholeRead(args);
  if (ahead) return ahead;
  try {
    const first = createResultsAnalysisScanBudget({ payloadBytes: RESULTS_BUILD_PAYLOAD_BYTES });
    const source = await readWorkerCanonicalResultsAnalysisSource({ ...args, budget: first });
    if (!source.listedVersionWon) return source;
    // A newer answer read as listed was gone or changed (withdrawn mid-build,
    // say), so every version is read. Both passes share one operation count,
    // which keeps them inside one invocation's KV limit; a session too large
    // for both fails this build only, and the next build starts afresh.
    try {
      return await readWorkerCanonicalResultsAnalysisSource({ ...args,
        budget: createResultsAnalysisScanBudget({ operationsUsed: first.operationsUsed, payloadBytes: RESULTS_BUILD_PAYLOAD_BYTES }), latestOnly: false });
    } catch (error) {
      if (isStorageReadLimitError(error) && error.kind === 'operations') return SNAPSHOT_CHANGED;
      throw error;
    }
  } catch (error) {
    if (!isStorageReadLimitError(error)) return {
      ok: false, status: 503, reason: 'results_analysis_snapshot_unavailable',
      error: 'The complete results snapshot could not be read. No report was generated; the last successful report is unchanged. Retry after storage is available.',
    };
    const sampled = await tally?.tallySourceAfterRefusal(args);
    if (sampled) return sampled;
    // Retrying cannot shrink the session, so automatic runs pause instead.
    return {
      ok: false, status: 503, reason: 'results_analysis_snapshot_limit', retryable: false, limit: error.kind,
      error: `${snapshotLimitText(error.kind)} No report was made; the last one is unchanged.`,
    };
  }
};

export const loadAdminSnapshotResultsAnalysisSource = async ({ body, slug, config } = {}) => {
  const snapshot = body?.source?.snapshot;
  if (!isObj(snapshot)) return { ok: false, status: 400, error: 'Missing admin results-analysis snapshot.' };
  if (!compareIdentity({ slug, config, suppliedSlug: snapshot.sessionSlug, suppliedSessionId: snapshot.sessionId || snapshot.sessionIdHex })) {
    return { ok: false, status: 400, error: 'Snapshot session identity does not match the target session.' };
  }
  return normalizeSanitizedRows({
    rows: snapshot.responses,
    questions: snapshot.questions,
    slug,
    config,
    strictLocked: true,
  });
};

const sourceKindFromBody = (body) => {
  const kind = trim(body?.source?.kind || body?.sourceKind || 'worker-canonical');
  return kind === 'admin-snapshot' ? 'admin-snapshot' : 'worker-canonical';
};

export const resolveResultsAnalysisSource = async ({ env, slug, config, body, trigger } = {}) => {
  const kind = sourceKindFromBody(body);
  if (trigger === 'automatic' && kind !== 'worker-canonical') {
    return { ok: false, status: 400, error: 'Automatic results analysis requires worker-canonical source.' };
  }
  if (kind === 'admin-snapshot') return loadAdminSnapshotResultsAnalysisSource({ body, slug, config });
  return loadWorkerCanonicalResultsAnalysisSource({ env, slug, config, committedResponses: body?.committedResponses });
};

const normalizeProviderResponse = async (response, now = Date.now()) => {
  const data = await response?.json?.().catch?.(() => ({}));
  if (!response?.ok) {
    const retryAfter = trim(response?.headers?.get?.('retry-after'));
    const seconds = Number(retryAfter);
    const retryAfterMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - now;
    return { ok: false, status: response?.status || 502, error: data?.error || 'AI provider request failed.',
      ...(Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? { retryAfterMs } : {}),
    };
  }
  const raw = trim(data?.completion || data?.text || data?.content || '');
  // A model without a JSON mode may wrap the object in a Markdown fence or a line of prose.
  for (const candidate of [raw, raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)]) {
    try {
      const value = JSON.parse(candidate);
      if (isObj(value)) return { ok: true, value };
    } catch {
      // Try the outermost braces next.
    }
  }
  return { ok: false, status: 502, retryable: false, error: 'AI provider returned invalid JSON.' };
};

export const resolveAnalysisAiPayload = ({ config, prompt }) => {
  const ai = isObj(config?.ai) ? config.ai : {};
  const providers = isObj(ai.providers) ? ai.providers : {};
  const { provider, model } = resolveSessionAiModel(config, { taskType: 'analysis', modelType: 'thinking' });
  const reasoningEffort = trim(
    ai?.taskReasoningEffort?.analysis || ai?.taskReasoningEffort?.generate || ai.reasoningEffort || ai.reasoning_effort || 'low',
  );
  const providerEntry = isObj(providers[provider]) ? providers[provider] : {};
  return {
    provider,
    model,
    taskType: 'analysis',
    prompt,
    messages: [{ role: 'user', content: prompt }],
    response_format: { type: 'json_object' },
    max_tokens: 6000,
    max_output_tokens: 6000,
    reasoning_effort: reasoningEffort,
    thinking: true,
    ...(provider === 'custom' && trim(providerEntry.functions) ? { functions: providerEntry.functions } : {}),
    ...(provider === 'custom' && trim(providerEntry.rpcUrl) ? { rpcUrl: trim(providerEntry.rpcUrl) } : {}),
  };
};

export const callResultsAnalysisProvider = async ({ env, slug, config, prompt, headers, deps } = {}) => {
  const payload = resolveAnalysisAiPayload({ config, prompt });
  const aiRequest = (deps?.normalizeAiRequestPayload || normalizeAiRequestPayload)({ payload });
  const provider = aiRequest.provider;
  const model = trim(payload.model);
  if (model && !isModelAllowed(model, provider)) {
    return { ok: false, status: 400, error: 'Model not allowed for provider' };
  }
  const secrets = await (deps?.getSessionSecrets ? deps.getSessionSecrets(env, slug) : getStoredSessionSecrets(env, slug)) || {};
  const controller = new AbortController();
  const proxyArgs = { payload, secrets, config, baseHeaders: headers, signal: controller.signal };
  const fetchImpl = deps?.fetch || globalThis.fetch?.bind(globalThis);
  const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({ deps: { fetch: fetchImpl } });
  const proxyDeps = { fetch: fetchImpl, safeFetch, json: deps?.json || jsonResponse };
  const runProvider = async () => {
    if (provider === 'anthropic') return (deps?.proxyAnthropic || ((args) => proxyAnthropicBoundary({ ...args, deps: proxyDeps })))(proxyArgs);
    if (provider === 'openrouter') return (deps?.proxyOpenRouter || ((args) => proxyOpenRouterBoundary({ ...args, deps: proxyDeps })))(proxyArgs);
    if (provider === 'custom') return (deps?.proxyCustomRPC || ((args) => proxyCustomRPCBoundary({ ...args, deps: proxyDeps })))({ ...proxyArgs, auth: { scopes: { ai: true, custom_rpc: true } } });
    return (deps?.proxyOpenAI || ((args) => proxyOpenAIBoundary({ ...args, deps: proxyDeps })))(proxyArgs);
  };
  // Keep the scheduler slot until fetch (including body consumption) has
  // settled. Some adapters translate aborted JSON reads into empty responses,
  // so the deadline takes precedence even if the adapter resolves.
  const timeout = Math.max(1_000, Number(deps?.resultsAnalysisProviderTimeoutMs) || DEFAULT_RESULTS_ANALYSIS_PROVIDER_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(), timeout);
  let result;
  try {
    const response = await runProvider();
    result = await normalizeProviderResponse(response, Number(deps?.now?.() ?? Date.now()));
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
  if (controller.signal.aborted) throw new Error('AI results analysis generation timed out.');
  return result;
};

export const normalizeGeneratedArtifact = ({ value, source, sections, generatedAt, model = '' }) => {
  const validationSource = {
    aiSnapshot: source?.aiSnapshot,
    participants: source?.participants,
    signature: source?.signature,
  };
  return normalizeResultsAnalysisArtifact({ value, source: validationSource, sections, generatedAt, model });
};

const buildSourceDescriptor = async ({ kind, source }) => {
  const canonical = {
    version: Number(SOURCE_VERSION),
    kind,
    snapshot: source.snapshot,
    counts: source.counts,
    aiSnapshot: source.aiSnapshot,
  };
  const signature = `sha256:${await sha256Hex(stableCanonicalSerialize(canonical))}`;
  return {
    ...canonical,
    signature,
    participants: source.participants || [],
    participantDigests: source.participantDigests,
    aiSnapshot: source.aiSnapshot,
  };
};

const buildReservationKey = async ({ sourceSignature, viewSignature }) => (
  `sha256:${await sha256Hex(stableCanonicalSerialize({ sourceSignature, viewSignature, version: ANALYSIS_ARTIFACT_VERSION }))}`
);

const filterDraftForStatus = (draft, includeDraft, config) => {
  const safe = publicDraft(draft, config);
  if (includeDraft) return safe;
  if (!isObj(safe)) return null;
  const { artifact, snapshot, ...rest } = safe;
  return rest;
};

const summarizeReservation = (reservation, requestId = '') => {
  if (!isObj(reservation)) return null;
  return {
    kind: trim(reservation.kind),
    ...(requestId ? { requestId } : {}),
  };
};

export const analysisEligibility = (source) => {
  const counts = source?.counts || {};
  const reasons = [];
  if (Number(counts.aiInputParticipantCount || 0) < 2) reasons.push('Needs at least 2 participants in the AI input window.');
  if (Number(counts.aiInputQuestionsWithEvidence ?? counts.aiInputQuestionCount ?? 0) < 1) reasons.push('Needs at least 1 answered question in the AI input window.');
  if (Number(counts.aiInputResponseCount || 0) < 3) reasons.push('Needs at least 3 submitted responses in the AI input window.');
  return { eligible: reasons.length === 0, reasons };
};

const summarizeActiveState = (active) => {
  if (!isObj(active)) return null;
  return {
    ...(trim(active.requestId) ? { requestId: trim(active.requestId) } : {}),
    ...(trim(active.trigger) ? { trigger: trim(active.trigger) } : {}),
    ...(Number.isFinite(Number(active.startedAtMs)) ? { startedAtMs: Number(active.startedAtMs) } : {}),
  };
};

const summarizeFailureState = (failure) => {
  if (!isObj(failure)) return null;
  return {
    ok: false,
    error: trim(failure.error) || 'Results analysis generation failed.',
    status: Number(failure.status || 0) || 502,
    ...(trim(failure.requestId) ? { requestId: trim(failure.requestId) } : {}),
    ...(trim(failure.trigger) ? { trigger: trim(failure.trigger) } : {}),
    ...(Number.isFinite(Number(failure.failedAtMs)) ? { failedAtMs: Number(failure.failedAtMs) } : {}),
    ...(Number(failure.retryAttempt) > 0 ? { retryAttempt: Number(failure.retryAttempt) } : {}),
    ...(Number(failure.nextAttemptAtMs) > 0 ? { nextAttemptAtMs: Number(failure.nextAttemptAtMs) } : {}),
    ...(failure.retriesExhausted === true ? { retriesExhausted: true } : {}),
  };
};

export const buildResultsAnalysisStatusBody = ({ slug, config, coordinatorState, includeDraft = true } = {}) => {
  const settings = getResultsAnalysisSettings(config);
  const capability = resolveResultsAnalysisCapability({ config });
  const state = coordinatorState?.state || {};
  return {
    ok: true,
    sessionSlug: normalizeWorkerSessionSlug(slug || config?.slug),
    sessionId: getCanonicalSessionId(config),
    settings,
    capability,
    state: {
      jobState: state.jobState || 'idle',
      active: summarizeActiveState(state.active),
      lastFailure: summarizeFailureState(state.lastFailure),
      lastGood: filterDraftForStatus(state.lastGood, includeDraft, config),
    },
  };
};

// A successful empty state is authoritative. An unavailable coordinator
// says nothing about whether a draft or a running job exists.
const readAnalysisStatus = async ({ env, slug, shared = false, deps }) => {
  const readStatus = deps?.readCoordinatedResultsAnalysisStatus || readCoordinatedResultsAnalysisStatusDefault;
  let result;
  try {
    result = await readStatus({ env, slug, ...(shared ? { shared } : {}) });
  } catch {
    // No response. Report the same retryable failure as an invalid reply.
  }
  if (result?.ok === true && isObj(result.state)) return result;
  return {
    ok: false,
    status: result?.status >= 400 && result.status <= 599 ? result.status : 503,
    error: trim(result?.error) || 'Results analysis status is unavailable; retry.',
    ...(Number.isFinite(result?.retryAfterMs) && result.retryAfterMs > 0 ? { retryAfterMs: result.retryAfterMs } : {}),
  };
};

export const readResultsAnalysisAdminStatus = async ({ env, slug, config, includeDraft = true, deps } = {}) => {
  const coordinatorState = await readAnalysisStatus({ env, slug, deps });
  if (!coordinatorState.ok) return coordinatorState;
  return buildResultsAnalysisStatusBody({ slug, config, coordinatorState, includeDraft });
};

/**
 * The AI Views a finished job kept, as a press that ran them would answer:
 * read from the coordinator's status, so the answers are not scanned again.
 * A newer automatic run's views stand in for the job's own.
 */
export const readKeptResultsAnalysisDraft = async ({ env, slug, config, requestId = '', deps } = {}) => {
  const capability = resolveResultsAnalysisCapability({ config });
  const readStatus = deps?.readCoordinatedResultsAnalysisStatus || readCoordinatedResultsAnalysisStatusDefault;
  const status = await readStatus({ env, slug });
  const draft = publicDraft(status?.state?.lastGood, config);
  if (!draft) return { ok: false, status: 503, jobState: 'failed', error: 'AI Views were built and kept; reload to see them.', capability };
  return { ok: true, status: 200, jobState: 'succeeded', reservation: summarizeReservation({ kind: 'terminal' }, requestId), capability, draft };
};

export const generateResultsAnalysisDraft = async ({ env, slug, config, body = {}, headers, trigger = 'manual', loadedSource, deps } = {}) => {
  const settings = getResultsAnalysisSettings(config);
  const capability = resolveResultsAnalysisCapability({ config });
  const sourceKind = sourceKindFromBody(body);
  if (trigger === 'automatic' && !['automatic', 'both'].includes(settings.generationMode)) {
    return { ok: false, status: 409, jobState: 'unsupported', error: 'Automatic results analysis is disabled for this session.', capability };
  }
  let coordinatorStateForRetry = null;
  if (trigger === 'manual' && !['manual', 'both'].includes(settings.generationMode)) {
    if (settings.generationMode === 'automatic') {
      coordinatorStateForRetry = await readAnalysisStatus({ env, slug, deps });
      if (!coordinatorStateForRetry.ok) return { ...coordinatorStateForRetry, jobState: 'failed', capability };
    }
    const hasPriorFailure = !!coordinatorStateForRetry?.state?.lastFailure;
    if (!hasPriorFailure) {
      return { ok: false, status: 409, jobState: 'unsupported', error: 'Manual results analysis is disabled for this session.', capability };
    }
  }
  if (config?.scopes?.ai === false) {
    return { ok: false, status: 403, jobState: 'unsupported', error: 'AI scope is disabled for this session.', capability };
  }
  if (sourceKind === 'worker-canonical' && trigger === 'automatic' && !capability.automatic.supported) {
    return { ok: false, status: 409, jobState: 'unsupported', error: capability.automatic.reason, capability };
  }
  // An automatic trigger already loaded the complete bounded snapshot to check
  // its participant watermark. Reuse it so generation cannot scan a second,
  // different snapshot under a fresh budget. This is never read from the body.
  const source = loadedSource || await resolveResultsAnalysisSource({ env, slug, config, body, trigger });
  if (!source.ok) return { ok: false, status: source.status || 400, jobState: 'failed', error: source.error, capability };
  const eligibility = analysisEligibility(source);
  if (!eligibility.eligible) return { ok: false, status: 422, jobState: 'failed', error: 'Results analysis input is not eligible.', reasons: eligibility.reasons, capability };
  const sections = normalizeRequestedSections(body.sections, settings);
  if (!sections.length) return { ok: false, status: 400, jobState: 'failed', error: 'No supported results-analysis sections requested.', capability };
  const sourceDescriptor = await buildSourceDescriptor({ kind: sourceKind, source });
  const exposure = normalizedResultsProfile(config)?.exposure;
  const viewSignature = `sha256:${await sha256Hex(stableCanonicalSerialize({ sections, exposure, version: ANALYSIS_ARTIFACT_VERSION }))}`;
  const reservationKey = await buildReservationKey({ sourceSignature: sourceDescriptor.signature, viewSignature });
  const requestId = trim(body.requestId || body.id || '');
  const reserve = deps?.reserveCoordinatedResultsAnalysis || reserveCoordinatedResultsAnalysisDefault;
  const finalize = deps?.finalizeCoordinatedResultsAnalysis || finalizeCoordinatedResultsAnalysisDefault;
  const reservation = await reserve({
    env,
    slug,
    reservation: {
      requestId,
      reservationKey,
      sourceSignature: sourceDescriptor.signature,
      sourceVersion: SOURCE_VERSION,
      viewSignature,
      refresh: body.refresh === true,
      trigger,
    },
  });
  if (reservation?.kind === 'terminal') {
    return { ok: true, status: 200, jobState: 'succeeded', reservation: summarizeReservation(reservation, requestId), capability, draft: publicDraft(reservation.draft || reservation.receipt?.draft, config) };
  }
  if (reservation?.kind === 'pending') {
    return { ok: true, status: 202, jobState: 'running', reservation: summarizeReservation(reservation, requestId), capability };
  }
  if (reservation?.kind !== 'execute') {
    return { ok: false, status: reservation?.status || 503, jobState: 'failed', reservation: summarizeReservation(reservation, requestId), capability, error: reservation?.error || 'Results analysis generation is already pending.' };
  }

  const generatedAt = new Date(Number(deps?.now?.() || Date.now())).toISOString();
  const fail = async (error) => {
    const failure = { ok: false, ...error, failedAt: generatedAt };
    await finalize({ env, slug, finalization: { requestId, reservationKey, attemptId: reservation.attemptId, success: false, receipt: failure } });
    return { ...failure, jobState: 'failed', reservation: summarizeReservation(reservation, requestId), capability };
  };
  const draftFields = {
    generatedAt,
    requestId,
    trigger,
    source: {
      kind: sourceKind,
      version: Number(SOURCE_VERSION),
      signature: sourceDescriptor.signature,
      ...source.counts,
    },
    sourceSignature: sourceDescriptor.signature,
    sourceVersion: SOURCE_VERSION,
    viewSignature,
    sections,
    snapshot: source.snapshot,
    participantWatermark: sourceDescriptor.participantDigests,
  };
  // A draft ID has the same SHA-256 format as the view signature. Include it
  // and an empty artifact here. The coordinator checks the real output.
  const minimumChars = JSON.stringify({ draftId: viewSignature, ...draftFields, artifact: {} }).length;
  if (minimumChars > RESULTS_ANALYSIS_MAX_DRAFT_CHARS) {
    const error = draftTooLargeError(minimumChars, { beforeGeneration: true });
    return fail({ error: error.message, status: error.status, retryable: false });
  }
  const aiProvenance = resolveAnalysisAiPayload({ config, prompt: '' });
  let providerResult;
  try {
    providerResult = deps?.generateAnalysisArtifact
      ? await deps.generateAnalysisArtifact({ source, sections, generatedAt })
      : await callResultsAnalysisProvider({
          env,
          slug,
          config,
          // Results are shown to participants, so only context they may read is used.
          // It is outside the source signature: context edits never mark a report stale.
          prompt: buildResultsAnalysisPrompt({
            sections,
            input: source.aiSnapshot,
            exposure,
            contextText: await buildParticipantContextPrompt({ env, slug, config, deps, totalChars: RESULTS_CONTEXT_CHARS }),
          }),
          headers,
          deps,
        });
  } catch (error) {
    providerResult = { ok: false, status: 502, error: error?.message || 'AI results analysis generation failed.' };
  }
  if (!providerResult?.ok) {
    return fail({
      error: providerResult?.error || 'AI results analysis generation failed.',
      status: providerResult?.status || 502,
      ...(providerResult?.retryable === false ? { retryable: false } : {}),
      ...(Number.isFinite(providerResult?.retryAfterMs) && providerResult.retryAfterMs > 0 ? { retryAfterMs: providerResult.retryAfterMs } : {}),
    });
  }
  let artifact;
  try {
    artifact = normalizeGeneratedArtifact({
      value: providerResult.value || providerResult.artifact || providerResult,
      source: sourceDescriptor,
      sections,
      generatedAt,
      model: aiProvenance.model,
    });
    artifact = applyCurrentArtifactPolicy(artifact, config);
  } catch (error) {
    return fail({ error: error?.message || 'AI results analysis output failed validation.', status: 502, retryable: false });
  }
  const draftId = `sha256:${await sha256Hex(stableCanonicalSerialize({ artifact, source: sourceDescriptor.snapshot, sections }))}`;
  const draft = { draftId, ...draftFields, artifact };
  const finalization = await finalize({
    env,
    slug,
    finalization: {
      requestId,
      reservationKey,
      attemptId: reservation.attemptId,
      success: true,
      receipt: { ok: true, draft },
    },
  });
  if (!finalization?.ok) {
    return { ok: false, status: finalization?.status || 503, jobState: 'failed', reservation: summarizeReservation(reservation, requestId), capability, error: finalization?.error || 'Results analysis finalization failed.' };
  }
  return { ok: true, status: 200, jobState: 'succeeded', reservation: summarizeReservation(reservation, requestId), capability, draft: publicDraft(draft, config) };
};

export const maybeTriggerAutomaticResultsAnalysis = async ({ env, slug, config, committedResponses = [], requestId = '', deps } = {}) => {
  const settings = getResultsAnalysisSettings(config);
  if (!['automatic', 'both'].includes(settings.generationMode)) return { ok: true, skipped: true, reason: 'automatic_disabled' };
  const capability = resolveResultsAnalysisCapability({ config });
  if (!capability.automatic.supported) return { ok: true, skipped: true, reason: capability.automatic.reason };
  const status = await readAnalysisStatus({ env, slug, deps });
  if (!status.ok) return { ...status, jobState: 'failed' };
  // A failed automatic run pauses these runs, except for the retry the queue scheduled.
  const failure = status?.state?.lastFailure;
  if (failure?.trigger === 'automatic' && !(Number(failure.nextAttemptAtMs) <= Number(deps?.now?.() ?? Date.now()))) {
    return { ok: true, skipped: true, reason: 'automatic_paused_after_failure' };
  }
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config, committedResponses });
  if (!source.ok) return source;
  const watermark = new Set(Array.isArray(status?.state?.lastGood?.participantWatermark) ? status.state.lastGood.participantWatermark : []);
  const newDistinctCount = source.participantDigests.filter((digest) => !watermark.has(digest)).length;
  if (newDistinctCount < settings.autoAfter.threshold) {
    return { ok: true, skipped: true, reason: 'threshold_not_met', newDistinctCount, threshold: settings.autoAfter.threshold };
  }
  return generateResultsAnalysisDraft({
    env,
    slug,
    config,
    body: {
      requestId: trim(requestId) || `auto:${source.participantDigests.length}:${Date.now()}`,
      refresh: true,
      sections: normalizeRequestedSections([], settings),
      source: { kind: 'worker-canonical' },
      committedResponses,
    },
    trigger: 'automatic',
    loadedSource: source,
    deps,
  });
};


// Queued work is admitted against the coordinator's authoritative config, the
// policy HTTP routes enforce; the KV projection can lag a disabled AI scope.
export const runQueuedAutomaticResultsAnalysisJob = async ({ env, slug, job = {}, deps } = {}) => {
  const targetSlug = normalizeWorkerSessionSlug(slug || job.slug);
  let config;
  try {
    if (typeof deps?.getSessionConfig !== 'function') throw new Error('missing authority');
    config = await deps.getSessionConfig(env, targetSlug);
  } catch {
    return { ok: false, status: 503, jobState: 'failed', error: 'Session config authority is unavailable; retry.' };
  }
  if (!config) return { ok: false, status: 404, jobState: 'failed', error: 'Session config not found.' };
  return maybeTriggerAutomaticResultsAnalysis({
    env,
    slug: targetSlug,
    config,
    committedResponses: Array.isArray(job.committedResponses) ? job.committedResponses : [],
    requestId: job.requestId,
    deps,
  });
};


const normalizedResultsProfile = (config = {}) => {
  const normalizedConfig = normalizeWorkerConfigRecord(config || {}, { slug: normalizeWorkerSessionSlug(config?.slug) });
  return isObj(normalizedConfig?.sessionModeProfile?.results) ? normalizedConfig.sessionModeProfile.results : {};
};

const resolveResultsVisibility = (config = {}) => lower(normalizedResultsProfile(config).visibility);

const aggregateResultsEnabled = (config = {}) => normalizedResultsProfile(config)?.exposure?.aggregateResultsEnabled === true;

export const evaluateResultsAnalysisViewerEligibility = ({ config } = {}) => {
  if (!aggregateResultsEnabled(config)) {
    return { ok: false, status: 403, reason: 'aggregate_results_disabled', error: 'Aggregate results are not enabled for this session.' };
  }
  const visibility = resolveResultsVisibility(config);
  // Members-only results stay readable here: the storage reads that follow
  // hold the viewer to a signed-in session member.
  if (visibility !== 'public_full_if_storage_public' && visibility !== 'session_member_full') {
    return {
      ok: false,
      status: 403,
      reason: visibility === 'private_admin' ? 'private_admin_requires_admin_status' : 'results_visibility_unsupported',
      error: 'Generated results analysis viewer access is only supported for full results backed by storage gates.',
    };
  }
  return { ok: true, visibility };
};

export const readPublishedResultsAnalysisArtifact = async ({ env, slug, config, includeSnapshot = true, deps } = {}) => {
  // Many people may open AI Views at once; they share one read of the draft.
  const coordinatorState = await readAnalysisStatus({ env, slug, shared: true, deps });
  if (!coordinatorState.ok) return coordinatorState;
  // Stored artifacts outlive their creation policy. Reapply current privacy and
  // visibility settings on every read, including artifacts created by older Workers.
  const lastGood = publicDraft(coordinatorState?.state?.lastGood, config);
  if (!lastGood?.artifact) {
    return {
      ok: false,
      status: 404,
      jobState: coordinatorState?.state?.jobState || 'idle',
      error: 'No generated results analysis artifact is available yet.',
    };
  }
  return {
    ok: true,
    status: 200,
    sessionSlug: normalizeWorkerSessionSlug(slug || config?.slug),
    sessionId: getCanonicalSessionId(config),
    jobState: coordinatorState?.state?.jobState || 'succeeded',
    generatedAt: lastGood.generatedAt,
    source: lastGood.source,
    artifact: lastGood.artifact,
    ...(includeSnapshot ? { snapshot: lastGood.snapshot } : {}),
  };
};
