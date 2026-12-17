import SessionInterviewUserName from './SessionInterviewUserName';
import { useSessionNames } from '../../utilities/session/useSessionNames';
import { summarizeInterviewConsent, type InterviewConsentOverrides } from './sessionInterviewConsent';
import { useInterviewSavedAnswers } from './useInterviewSavedAnswers';
import { getSessionAiSettings } from '../../utilities/ai/aiSettings';
import { resolveAiSessionOptions } from '../../utilities/ai/aiClientRequestOptions';
import { normalizeInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import {
  appendInterviewTranscript,
  changesEarlierAnswer,
  mergeInterviewReview,
  overrulesSavedAnswer,
  sameInterviewAnswer,
} from './sessionInterviewReviewState';
import { useInterviewReadiness } from './useInterviewReadiness';
import { useInterviewQuestionUpdates } from './useInterviewQuestionUpdates';
import SessionInterviewSuggestions from './SessionInterviewSuggestions';
import SessionInterviewRecommendedGroups from './SessionInterviewRecommendedGroups';
import SessionInterviewReviewSection from './SessionInterviewReviewSection';
import SessionInterviewModalHeader from './SessionInterviewModalHeader';
import { formatSessionRecordingElapsed } from './sessionElapsedTime';
import { useWaitSeconds } from './useWaitSeconds';
import SessionInterviewSubmitButton from './SessionInterviewSubmitButton';
import SessionInterviewResearchConsent, { SessionInterviewResearchShare } from './SessionInterviewResearchConsent';
import {
  useSessionInterviewGroupRecommendations,
  type SessionInterviewGroupRecommendationRequest,
} from './useSessionInterviewGroupRecommendations';
import { buildGroupRecommendationRequest, loadDraftingGroupChoices } from './sessionInterviewGroupRecommendations';
import type { GeneratedSurveyStatement } from './SurveyGenerator/surveyGeneratorHelpers';
import { useInterviewOpening } from './useInterviewOpening';
import { useSessionContextPrompt } from '../../utilities/docLibrary/useSessionContextSources';
import { SESSION_CONTEXT_LIMIT } from './sessionInterviewRealtimeInstructions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Label, ModalBody } from 'reactstrap';
import styles from './SurveyTool.module.scss';
import SessionInterviewDraftCard from './SessionInterviewDraftCard';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { ImportedResponderContextEditor, SessionInterviewVoiceControls } from './SessionInterviewVoiceControls';
import SessionInterviewPrefillPaste from './SessionInterviewPrefillPaste';
import { getCorsProxyUrlOrThrow } from '../../utilities/worker/corsProxy.js';
import { getAnonymousRateId } from '../../utilities/worker/workerAuthAnonymousHeaders.js';
import {
  buildRealtimeInterviewInstructions,
  mapInterviewEvidenceToResponses,
  normalizeQuestionWording,
  readImportedInterviewDraftResponses,
  type InterviewDraftResponse,
  type InterviewPrefillGroupPick,
  type InterviewPrefillPacket,
  type InterviewQuestion,
  INTERVIEW_PREFILL_PASTE_NOTE,
} from './sessionInterview';
import { checkInterviewPrefillPacket, scopeInterviewPrefillToQuestions } from './sessionInterviewCatalogValidation';
import { useInterviewFetch, useSessionInterviewRecorder } from './useSessionInterviewRecorder';
import { silentCatalogTicketSource } from './interviewCatalogTicket';
import {
  resolveSuggestedQuestionAuthoringState,
  shouldHideSuggestedQuestionSection,
} from './sessionInterviewQuestionAuthoringPolicy';
import { runInterviewDraftSubmit } from './sessionInterviewDraftSubmit';
import {
  hideableInterviewDraftIds,
  pickHiddenInterviewDrafts,
  useInterviewHiddenDrafts,
} from './sessionInterviewHiddenDrafts';
import SessionInterviewFidelityScore, {
  summarizeOwnInterviewFidelity,
  visibleBodyHeight,
} from './SessionInterviewFidelityScore';
import SessionInterviewPrefillStatus from './SessionInterviewPrefillStatus';
import type { ParticipantFidelitySummary } from '../../../../shared/agentFidelity.mjs';
import {
  buildResearchPacket,
  describeInterviewStatus,
  describeResearchCoverage,
  omitConcealedInterviewFacts,
  hasDraftValue,
  responseFieldValue,
  type SessionInterviewModalRecord,
} from './sessionInterviewModalState';
import type { SessionInterviewPanelBaseProps } from './sessionVoiceModeTypes';
import {
  addsToSavedAnswer,
  describeLeftOutDrafts,
  loadOwnContextForMapping,
  readAnswersThatStillFit,
  readAnswersToReconsider,
} from './sessionInterviewReconsideration';
import { draftsWithUnseenComments, useStartingInterviewComments } from './sessionInterviewComments';
import { lockEncryptedFields, transcriptOfferable } from './sessionInterviewResearch';
import type { TranscriptClaim } from './sessionTranscriptClaim';
import { useKeptInterviewReview } from './sessionInterviewKeptReview';
import { tr, trPlural } from '../../utilities/i18n/translate';

type UnknownRecord = SessionInterviewModalRecord;

type SessionInterviewPanelProps = SessionInterviewPanelBaseProps & {
  questions: InterviewQuestion[];
  isOpen: boolean;
  onReviewStateChange: (dirty: boolean) => void;
  // Asks the modal to confirm discarding this interview.
  onRequestDiscard: () => void;
};

export default function SessionInterviewPanel({
  questions: initialQuestions,
  isOpen,
  sessionSlug = '',
  sessionConfig = null,
  context,
  workerUrl = '',
  existingResponseSlice: formResponseSlice = null,
  pendingInterviewProvenance,
  onLoadSavedResponses,
  prefillPacket = null,
  claim = null,
  initialError = '',
  prefillNotice = '',
  onImportPrefillJson,
  account = '',
  provider,
  network,
  loginComplete = false,
  loginModalToggled = false,
  toggleLoginModal,
  isResponsesCacheReady,
  questionLoad,
  responseReadinessContextToken,
  submitContextToken = '',
  questionCreatorProps,
  onApplyAnswer,
  onApplyAdditional,
  onApplyImportance,
  onApplyConviction,
  onCaptureResponses,
  onRecordProvenance,
  onSubmitResponses,
  onViewResults,
  renderAnswerInput,
  renderAdditionalInput,
  renderFieldLock,
  onClose,
  onReviewStateChange,
  onRequestDiscard,
}: SessionInterviewPanelProps) {
  const kept = useKeptInterviewReview(prefillPacket, Boolean(claim));
  const disposedRef = useRef(false);
  const importedRef = useRef(kept.drafts.length > 0);
  const validatedPrefillRef = useRef<InterviewPrefillPacket | null>(kept.drafts.length ? prefillPacket : null);
  // Questions the AI drafted that this page did not have when the drafts were read.
  const missedPrefillIdsRef = useRef<string[]>([]);
  const viewResultsRevealRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [resolvedWorkerUrl, setResolvedWorkerUrl] = useState(workerUrl);
  // The claimed part of a group conversation this review has taken in.
  const usedClaimRef = useRef<TranscriptClaim | null>(null);
  // The groups the session's AI picked as it last drafted, which Refresh lists again.
  const draftingPicksRef = useRef<InterviewPrefillGroupPick[]>([]);
  const user = { account, sessionConfig, context, loginComplete };
  const interviewFetch = useInterviewFetch(resolvedWorkerUrl, sessionSlug, user);
  const readiness = useInterviewReadiness(resolvedWorkerUrl, sessionSlug, interviewFetch);
  const settings = normalizeInterviewSettings(sessionConfig?.interviewMode);
  // What the interviewer may know: the context this participant may read, only where the session turns it on.
  const sessionContextPrompt = useSessionContextPrompt({
    sessionSlug,
    sessionConfig,
    account,
    totalChars: settings.voiceSessionContext ? SESSION_CONTEXT_LIMIT : 0,
  });
  const [responderContext, setResponderContext] = useState(kept.responderContext);
  const hasKeptDrafts = kept.drafts.length || kept.suggestedQuestions.length;
  const [status, setStatus] = useState(initialError ? tr('Error') : hasKeptDrafts ? tr('Review drafts') : tr('Ready'));
  const [transcript, setTranscript] = useState(kept.transcript);
  const transcriptRef = useRef(kept.transcript);
  const roundBaseTranscriptRef = useRef(kept.transcript);
  // The transcript the current drafts came from; a later round that was not mapped can still be.
  const [mappedTranscript, setMappedTranscript] = useState(kept.mappedTranscript);
  const receiveTranscript = (current: string) => {
    const combined = appendInterviewTranscript(roundBaseTranscriptRef.current, current);
    transcriptRef.current = combined;
    setTranscript(combined);
  };
  const [mapping, setMapping] = useState(false);
  const [mappingResult, setMappingNotice] = useState<string | { noMatchDetails: string }>('');
  // Drafts left out of review because the person already answered their questions, and of those,
  // the answers a claim's AI reconsidered and repeated.
  const [leftOutIds, setLeftOutIds] = useState<string[]>([]);
  const [stillFitIds, setStillFitIds] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);
  const [pendingSubmitAfterLogin, setPendingSubmitAfterLogin] = useState(false);
  const pendingSubmitBaseContextRef = useRef('');
  const pendingSubmitActiveContextRef = useRef('');
  const submitContextTokenRef = useRef('');
  const previousLoginModalToggledRef = useRef(Boolean(loginModalToggled));
  const [error, setError] = useState(initialError);
  // A broken prefill link can arrive while this review is open.
  useEffect(() => {
    if (!initialError) return;
    setError(initialError);
    setStatus(tr('Error'));
  }, [initialError]);
  const [suggestedQuestions, setSuggestedQuestions] = useState<GeneratedSurveyStatement[]>(kept.suggestedQuestions);
  const { dismissedSuggestionPrompts } = kept;
  const [groupRecommendationRequest, setGroupRecommendationRequest] =
    useState<SessionInterviewGroupRecommendationRequest | null>(null);
  const [drafts, setDrafts] = useState<InterviewDraftResponse[]>(kept.drafts);
  const [selected, setSelected] = useState<Record<string, boolean>>(kept.selected);
  // Explicitly removed cards stay hidden; saved-answer conflicts still need review.
  const [removedDraftIds, setRemovedDraftIds] = useState<Record<string, boolean>>(kept.removedDraftIds);
  const [editedDrafts, setEditedDrafts] = useState<Record<string, InterviewDraftResponse>>(kept.editedDrafts);
  // The latest review, for work that resumes after an await.
  const latestReviewRef = useRef({ drafts, selected, editedDrafts, removedDraftIds });
  latestReviewRef.current = { drafts, selected, editedDrafts, removedDraftIds };
  const isDirectUserContextPrefill = prefillPacket?.source?.modelId === 'direct-user-context';
  const hasAiPrefill = Boolean(prefillPacket?.source && !isDirectUserContextPrefill);
  const hasPredictionRevisions = drafts.some((draft) => (draft.revisions?.length || 0) > 1);
  const hasAiGeneratedReview = drafts.length > 0 && !isDirectUserContextPrefill;
  const researchAvailable =
    settings.researchEnabled && (hasAiPrefill || hasPredictionRevisions || hasAiGeneratedReview);
  // The drafting call's own settings, read as callAI reads them: a config without its own slug takes the session's.
  const mappingAi = useMemo(() => {
    const resolved = resolveAiSessionOptions({ sessionSlug, sessionConfig });
    return getSessionAiSettings(resolved.sessionSlug, resolved.sessionConfig);
  }, [sessionSlug, sessionConfig]);
  const mappingModelId = mappingAi.models.thinking;
  // The provider the drafting call goes to, as getEffectiveAiConfig picks it with the session's settings.
  const mappingProvider = mappingAi.modelProviders?.thinking || mappingAi.mode;
  const researchPacket = buildResearchPacket(prefillPacket, sessionSlug, mappingModelId);
  const [includeProvenance, setIncludeProvenance] = useState(kept.includeProvenance);
  const [researchSharingChoice, setResearchSharingChoice] = useState<{
    contextToken: string;
    included: boolean;
  } | null>(kept.researchSharingChoice);
  // A name belongs to the account, set in the box under the drafts; no answer carries one. Withdrawing is sent on
  // every submit, so an answer that carried a name from before loses it when it is submitted again.
  const sessionNames = useSessionNames({ sessionSlug, sessionConfig, account: String(account || '') });
  const includeResponderName = false;
  // Like research sharing, kept across signing in to submit, which resets consentOverrides.
  const [draftTextKept, setDraftTextKept] = useState(kept.draftText);
  const [consentOverrides, setConsentOverrides] = useState<InterviewConsentOverrides>({});
  const [submissionInfoOpen, setSubmissionInfoOpen] = useState(false);
  const sessionResearchDetail = normalizeInterviewSettings(sessionConfig?.interviewMode).researchDetail;
  // What the consent text described: the research detail, and below whether draft text is kept. Each only
  // narrows, so settings that load late can't widen what someone already agreed to share.
  const [shownResearchDetail, setShownResearchDetail] = useState(sessionResearchDetail);
  if (sessionResearchDetail === 'minimal' && shownResearchDetail !== 'minimal') setShownResearchDetail('minimal');
  const [showTranscript, setShowTranscript] = useState(false);
  // The questions an imported AI prefill drafted; its status line counts those still in review.
  const [prefillDraftIds, setPrefillDraftIds] = useState<string[]>(kept.prefillDraftIds);
  const prefillDraftCount = drafts.filter((draft) => prefillDraftIds.includes(draft.questionId)).length;
  // An AI prefill's drafts, hidden ones included, stay its own: a voice round never asks or redrafts them.
  const heldIds = useMemo(() => new Set(hasAiPrefill ? prefillDraftIds : []), [hasAiPrefill, prefillDraftIds]);
  const [contextExpanded, setContextExpanded] = useState(false);
  const [submitSucceeded, setSubmitSucceeded] = useState(false);
  // After a submit, how well the person's AI predicted them, and the panel height it keeps
  // so the shorter score doesn't move the footer button.
  const [fidelityScore, setFidelityScore] = useState<{ summary: ParticipantFidelitySummary; height: number } | null>(
    null,
  );
  const panelRef = useRef<HTMLDivElement | null>(null);
  // joinMatchingGroups is off by default. On, the AI suggests groups; the ones the person ticks join on submit.
  const { showFidelityScore, joinMatchingGroups, keepDraftTextForAdmins, suggestQuestions, dataNote } = settings;
  const [draftTextShown, setDraftTextShown] = useState(keepDraftTextForAdmins);
  // Sharing the voice interview's transcript for research: off until the person ticks it.
  const [transcriptShared, setTranscriptShared] = useState(false);
  if (draftTextShown && !keepDraftTextForAdmins) setDraftTextShown(false);
  const [showViewResults, setShowViewResults] = useState(false);
  const [hasRefreshableGroups, setHasRefreshableGroups] = useState(false);
  const [groupJoinRequest, setGroupJoinRequest] = useState(0);
  const [groupsTicked, setGroupsTicked] = useState(false);
  useEffect(() => {
    if (workerUrl) setResolvedWorkerUrl(workerUrl);
  }, [workerUrl]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (viewResultsRevealRef.current) clearTimeout(viewResultsRevealRef.current);
    };
  }, []);

  const resolveWorkerUrl = useCallback(async () => {
    if (resolvedWorkerUrl) return resolvedWorkerUrl;
    const value = await getCorsProxyUrlOrThrow({
      sessionSlug,
      sessionConfig,
      context,
      allowDemoFallback: false,
    });
    if (!disposedRef.current) setResolvedWorkerUrl(value);
    return value;
  }, [context, resolvedWorkerUrl, sessionConfig, sessionSlug]);

  useEffect(() => {
    if (resolvedWorkerUrl) return;
    void resolveWorkerUrl().catch(() => {
      if (!disposedRef.current)
        setError(tr('The session Worker is unavailable. Check the session connection and try again.'));
    });
  }, [resolveWorkerUrl, resolvedWorkerUrl]);

  const recorder = useSessionInterviewRecorder({
    sessionSlug,
    fetchImpl: interviewFetch,
    resolveWorkerUrl,
    onStatus: setStatus,
    onError: setError,
    onTranscript: receiveTranscript,
  });
  const { audioRef, mediaStreamRef, recordingState, recordingElapsedSeconds } = recorder;
  const suspendRecorder = recorder.suspend;
  const closeGenerationRef = useRef(0);
  useEffect(() => {
    if (isOpen) return;
    closeGenerationRef.current += 1;
    const captured = suspendRecorder();
    if (captured.trim()) {
      const combined = appendInterviewTranscript(roundBaseTranscriptRef.current, captured);
      transcriptRef.current = combined;
      setTranscript(combined);
    }
    setStatus(tr('Ready'));
  }, [isOpen, suspendRecorder]);
  const reviewRef = useRef<HTMLElement | null>(null);
  const statusRef = useRef<HTMLButtonElement | null>(null);
  const stopControlRef = useRef<HTMLButtonElement | null>(null);
  const previousRecordingState = useRef(recordingState);
  const mappingRef = useRef(false);
  const applyingRef = useRef(false);
  const isStarting = recordingState === 'starting';
  const isRecording = recordingState === 'recording';
  const isPaused = recordingState === 'paused';
  const isStopping = recordingState === 'stopping';
  const isRecorderSessionActive = isRecording || isPaused || isStopping;
  const isInterviewBusy = isStarting || isRecorderSessionActive;
  const updates = useInterviewQuestionUpdates({
    initialQuestions,
    config: sessionConfig,
    workerUrl: resolvedWorkerUrl,
    sessionSlug,
    active: isRecording,
    append: recorder.appendInstructions,
    ticket: silentCatalogTicketSource({ account, context, sessionSlug, sessionConfig, resolveWorkerUrl }),
  });
  const questions = updates.questions;
  const authenticatedForSubmit = Boolean(loginComplete && String(account || '').trim());
  const baseSubmitContextToken = submitContextToken || sessionSlug;
  // Resolve late-loaded session defaults until the participant chooses. Keep that
  // choice through login without carrying it into a different session's review.
  const includePredictionComparison =
    settings.researchEnabled &&
    (researchSharingChoice?.contextToken === baseSubmitContextToken
      ? researchSharingChoice.included
      : settings.shareDraftChangesByDefault);
  const activeSubmitContextToken = [
    baseSubmitContextToken,
    String(account || '')
      .trim()
      .toLowerCase(),
    String(Boolean(loginComplete)),
  ].join('|');
  const hasReadinessContextToken =
    responseReadinessContextToken !== undefined && responseReadinessContextToken !== null;
  // Drafts the person changed, or submitted from this review, are theirs to decide on.
  const submittedDraftIdsRef = useRef(new Set<string>());
  // Questions whose drafts last came from the person's own words in this interview.
  const ownEvidenceIdsRef = useRef(kept.ownEvidenceIds);
  const participantOwned = useCallback(
    (questionId: string) =>
      Boolean(editedDrafts[questionId]?.userEditedFields?.length) || submittedDraftIdsRef.current.has(questionId),
    [editedDrafts],
  );
  // Removes drafts from review as if they were never proposed.
  const dropDrafts = useCallback((questionIds: string[]) => {
    if (!questionIds.length) return;
    const dropped = new Set(questionIds);
    const keep = <T,>(record: Record<string, T>) =>
      Object.fromEntries(Object.entries(record).filter(([id]) => !dropped.has(id)));
    setDrafts((current) => current.filter((draft) => !dropped.has(draft.questionId)));
    setSelected(keep);
    setEditedDrafts(keep);
    setRemovedDraftIds(keep);
    // A draft the person already dismissed isn't news.
    const counted = questionIds.filter((id) => !latestReviewRef.current.removedDraftIds[id]);
    setLeftOutIds((current) => [...new Set([...current, ...counted])]);
  }, []);
  // Saved answers can load after drafts entered review. An answered question gets no suggestion,
  // so untouched drafts go. The person's own drafts, and their own words in this interview giving
  // a different answer, stay as they are; their cards say which answer they change. A queued
  // submit waits for the person to check them, and any card a loaded comment doesn't match.
  const reviewSavedConflicts = useCallback(
    (slice: SessionInterviewModalRecord | null | undefined) => {
      const loaded = lockEncryptedFields(slice);
      const saved = (draft: InterviewDraftResponse) => responseFieldValue(loaded, 'answers', draft.questionId);
      const conflicts = drafts.filter((draft) => hasDraftValue(saved(draft)));
      const unseen = draftsWithUnseenComments(drafts, selected, editedDrafts, loaded).length;
      if (!conflicts.length && !unseen) return false;
      const kept = conflicts.filter(
        (draft) =>
          participantOwned(draft.questionId) ||
          (ownEvidenceIdsRef.current.has(draft.questionId) &&
            overrulesSavedAnswer(
              draft.answer,
              saved(draft),
              questions.find((question) => question.id === draft.questionId)?.type,
            )),
      );
      const dropped = conflicts.filter((draft) => !kept.includes(draft));
      dropDrafts(dropped.map((draft) => draft.questionId));
      pendingSubmitBaseContextRef.current = '';
      pendingSubmitActiveContextRef.current = '';
      setPendingSubmitAfterLogin(false);
      setStatus(
        unseen ||
          kept.some((draft) =>
            changesEarlierAnswer(
              editedDrafts[draft.questionId]?.answer ?? draft.answer,
              saved(draft),
              questions.find((question) => question.id === draft.questionId)?.type,
            ),
          )
          ? tr('Saved answers loaded. Check drafts that change an earlier answer or comment, then submit.')
          : drafts.length > dropped.length || suggestedQuestions.length
            ? tr('Review drafts')
            : tr('Ready'),
      );
      return true;
    },
    [drafts, dropDrafts, editedDrafts, participantOwned, questions, selected, suggestedQuestions.length],
  );
  const ownAnswers = useInterviewSavedAnswers({
    load: onLoadSavedResponses,
    contextKey: activeSubmitContextToken,
    questionIds: [...questions.map((question) => question.id), ...drafts.map((draft) => draft.questionId)],
    active: authenticatedForSubmit,
    onLoaded: reviewSavedConflicts,
  });
  // Review starts from the form, unsaved edits included; the own-answer read merges saved answers into it.
  // An encrypted answer or comment counts as locked there, even once unlocked on the page.
  const existingResponseSlice = lockEncryptedFields(formResponseSlice || ownAnswers.slice);
  useStartingInterviewComments(drafts, existingResponseSlice, setEditedDrafts);
  const hiddenDrafts = useInterviewHiddenDrafts({
    questions,
    editedDrafts,
    savedResponses: existingResponseSlice,
    researchOn: includePredictionComparison,
    onAnswered: (questionIds) => dropDrafts(questionIds.filter((id) => !participantOwned(id))),
  });
  const {
    assign: assignHiddenDrafts,
    isConcealed: isDraftConcealed,
    reviewedValues: reviewedDraftValues,
    prepareSubmit: prepareHiddenDraftSubmit,
  } = hiddenDrafts;
  const submittableSelection = hiddenDrafts.submittable(selected);
  // The answers a Submit sends: the number in its corner and in the submission info.
  const submittableCount = drafts.filter((draft) => submittableSelection[draft.questionId]).length;
  useEffect(() => {
    setConsentOverrides({});
  }, [activeSubmitContextToken]);
  const savedConsent = {
    ...((existingResponseSlice?.interviewProvenance || {}) as Record<string, UnknownRecord>),
    ...pendingInterviewProvenance,
  } as Record<string, UnknownRecord>;
  const selectedDrafts = drafts.filter((draft) => selected[draft.questionId]);
  const visibleDrafts = drafts.filter((draft) => !removedDraftIds[draft.questionId]);
  const consentDrafts = selectedDrafts.length ? selectedDrafts : drafts;
  const draftTextOverride = draftTextKept?.contextToken === baseSubmitContextToken ? draftTextKept.included : undefined;
  const draftTextForwarded = keepDraftTextForAdmins ? (draftTextShown ? draftTextOverride : false) : undefined;
  // Only a person's own voice interview: a group recording's transcript holds other people's words.
  const transcriptOffered = researchAvailable && !claim && transcriptOfferable(sessionConfig, mappedTranscript);
  const { aiChoice, comparisonChoice, draftTextChoice, hasSavedAi } = summarizeInterviewConsent({
    drafts: consentDrafts,
    saved: savedConsent,
    overrides: { ...consentOverrides, includeDraftText: draftTextOverride },
    defaults: {
      ai: hasAiPrefill && includeProvenance,
      comparison: includePredictionComparison,
      name: includeResponderName,
      draftText: true,
    },
  });

  const existingResponsesRef = useRef(existingResponseSlice);
  existingResponsesRef.current = existingResponseSlice;
  const responseStateReadyForSubmit =
    onLoadSavedResponses && !ownAnswers.legacy
      ? ownAnswers.ready
      : isResponsesCacheReady !== false &&
        (!hasReadinessContextToken || responseReadinessContextToken === activeSubmitContextToken);
  const answered = (questionId: string) =>
    hasDraftValue(responseFieldValue(existingResponsesRef.current, 'answers', questionId));
  const startingFresh = isOpen && !isInterviewBusy && !transcript.trim() && questions.length > 0;
  const interviewOpening = useInterviewOpening({
    fetchImpl: interviewFetch,
    config: sessionConfig,
    workerUrl: resolvedWorkerUrl,
    sessionSlug,
    hasQuestions:
      startingFresh &&
      (!authenticatedForSubmit || responseStateReadyForSubmit) &&
      !questions.some((q) => answered(q.id)),
  });
  const suggestedQuestionAuthoringState = resolveSuggestedQuestionAuthoringState({ ...user, sessionSlug });
  const generatedGroupRecommendationState = useSessionInterviewGroupRecommendations({
    active: joinMatchingGroups && !isInterviewBusy && !mapping,
    request: groupRecommendationRequest,
    questions,
    sessionConfig,
    sessionSlug,
    workerUrl: resolvedWorkerUrl,
    account: authenticatedForSubmit ? String(account) : '',
  });

  useEffect(() => {
    if (generatedGroupRecommendationState.availability === 'available') {
      setHasRefreshableGroups(true);
    } else if (
      groupRecommendationRequest &&
      ['empty', 'unsupported', 'error'].includes(generatedGroupRecommendationState.availability)
    ) {
      setHasRefreshableGroups(false);
    }
  }, [generatedGroupRecommendationState.availability, groupRecommendationRequest]);

  useEffect(() => {
    if (isStarting || mapping) statusRef.current?.focus();
    else if (isRecording && previousRecordingState.current === 'starting') stopControlRef.current?.focus();
    previousRecordingState.current = recordingState;
  }, [isStarting, isRecording, recordingState, mapping]);
  useEffect(() => {
    submitContextTokenRef.current = activeSubmitContextToken;
  }, [activeSubmitContextToken]);
  const isSubmitContextCurrent = useCallback(
    (token: string) => !disposedRef.current && submitContextTokenRef.current === token,
    [],
  );
  useEffect(() => {
    if (
      !pendingSubmitAfterLogin ||
      (pendingSubmitBaseContextRef.current === baseSubmitContextToken &&
        (!pendingSubmitActiveContextRef.current || pendingSubmitActiveContextRef.current === activeSubmitContextToken))
    ) {
      return;
    }
    pendingSubmitBaseContextRef.current = '';
    pendingSubmitActiveContextRef.current = '';
    setPendingSubmitAfterLogin(false);
    setStatus(tr('Review drafts'));
  }, [activeSubmitContextToken, baseSubmitContextToken, pendingSubmitAfterLogin]);
  useEffect(() => {
    if (pendingSubmitAfterLogin && authenticatedForSubmit && loginModalToggled) {
      toggleLoginModal?.(false);
    }
  }, [authenticatedForSubmit, loginModalToggled, pendingSubmitAfterLogin, toggleLoginModal]);
  useEffect(() => {
    const wasOpen = previousLoginModalToggledRef.current;
    const isOpen = Boolean(loginModalToggled);
    previousLoginModalToggledRef.current = isOpen;
    if (!pendingSubmitAfterLogin || !wasOpen || isOpen || authenticatedForSubmit) return;
    pendingSubmitBaseContextRef.current = '';
    pendingSubmitActiveContextRef.current = '';
    setPendingSubmitAfterLogin(false);
    setStatus(tr('Login required'));
  }, [authenticatedForSubmit, loginModalToggled, pendingSubmitAfterLogin]);
  useEffect(() => {
    if (!pendingSubmitAfterLogin || !authenticatedForSubmit || responseStateReadyForSubmit || applying) return;
    setStatus(tr('Waiting for session data…'));
  }, [applying, authenticatedForSubmit, pendingSubmitAfterLogin, responseStateReadyForSubmit]);

  const runMapping = useCallback(
    async ({ nextTranscript = transcript }: { nextTranscript?: string } = {}) => {
      if (disposedRef.current || mappingRef.current) return;
      if (!nextTranscript.trim() && !prefillPacket && !responderContext.trim()) {
        setError('');
        setMappingNotice(tr('Not enough information to generate response drafts.'));
        setStatus(tr('Not enough information'));
        return;
      }
      mappingRef.current = true;
      setMapping(true);
      setError('');
      setMappingNotice('');
      setLeftOutIds([]);
      setSubmitSucceeded(false);
      setShowViewResults(false);
      if (viewResultsRevealRef.current) {
        clearTimeout(viewResultsRevealRef.current);
        viewResultsRevealRef.current = null;
      }
      setStatus(tr('Preparing responses…'));
      try {
        if (prefillPacket?.questionSetHash && validatedPrefillRef.current !== prefillPacket) {
          // Another session's drafts are refused. An older question list's are not: each draft is fitted
          // below to its question as it is now.
          checkInterviewPrefillPacket({ packet: prefillPacket, sessionSlug });
          validatedPrefillRef.current = prefillPacket;
        }
        const importedDrafts = nextTranscript.trim()
          ? null
          : readImportedInterviewDraftResponses(prefillPacket, questions);
        // An AI's drafts are never dropped silently: those the link couldn't carry, and those that fit
        // no question here or none of its options, are counted in the notice.
        const unmatched = importedDrafts ? (prefillPacket?.responses?.length || 0) - importedDrafts.length : 0;
        // A draft for a question this page doesn't have yet is read again if the question arrives.
        missedPrefillIdsRef.current = importedDrafts
          ? (prefillPacket?.responses || [])
              .map(({ questionId }) => questionId)
              .filter((id) => !questions.some((question) => question.id === id))
          : [];
        const importNotices = importedDrafts
          ? [
              prefillNotice,
              unmatched > 0
                ? trPlural(
                    unmatched,
                    'Left out {count} draft from your AI that doesn’t fit this session’s questions or their options.',
                    'Left out {count} drafts from your AI that don’t fit this session’s questions or their options.',
                    { count: unmatched },
                  )
                : '',
            ]
          : [];
        const contextPacket: InterviewPrefillPacket | null =
          (prefillPacket ? scopeInterviewPrefillToQuestions(prefillPacket, questions, responderContext) : null) ||
          (responderContext.trim()
            ? {
                version: 1,
                sessionSlug,
                source: { platform: 'other', modelId: 'direct-user-context', verification: 'self_reported' },
                responderContext: { summary: responderContext.trim() },
              }
            : null);
        let mapped = importedDrafts;
        let proposedQuestions: GeneratedSurveyStatement[] = [];
        let draftingPicks: InterviewPrefillGroupPick[] = [];
        let reconsidered: ReturnType<typeof readAnswersToReconsider> = [];
        if (mapped === null) {
          const url = await resolveWorkerUrl();
          if (disposedRef.current) return;
          // The session's AI picks, as it drafts, from the groups this person could join.
          const groups = await loadDraftingGroupChoices({
            sessionConfig,
            sessionSlug,
            workerUrl: url,
            account: authenticatedForSubmit ? String(account) : '',
          });
          if (disposedRef.current) return;
          // The mapper hears no AI prediction for an answered or AI-drafted question, so it can't hand one back.
          if (usedClaimRef.current) reconsidered = readAnswersToReconsider(questions, existingResponsesRef.current);
          const asked = !nextTranscript.trim() && prefillPacket ? questions : questions;
          // With every question held it still suggests questions and groups; its drafts are dropped below.
          const open = asked.filter((question) => !heldIds.has(question.id));
          mapped = await mapInterviewEvidenceToResponses({
            questions: open.length ? open : asked,
            transcript: nextTranscript,
            prefillPacket: contextPacket?.responses
              ? {
                  ...contextPacket,
                  responses: contextPacket.responses.filter(
                    ({ questionId }) =>
                      !heldIds.has(questionId) &&
                      !hasDraftValue(responseFieldValue(existingResponsesRef.current, 'answers', questionId)),
                  ),
                }
              : contextPacket,
            sessionSlug,
            sessionConfig,
            workerUrl: url,
            // A hidden draft isn't part of the review until its guess is shown.
            previousResponses: drafts
              .filter((draft) => !isDraftConcealed(draft.questionId) && !heldIds.has(draft.questionId))
              .map(({ revisions: _revisions, ...prediction }) => ({
                // The mapping prompt rates importance/conviction 0-100.
                prediction: {
                  ...prediction,
                  ...(prediction.importance !== undefined ? { importance: prediction.importance * 10 } : {}),
                  ...(prediction.conviction !== undefined ? { conviction: prediction.conviction * 10 } : {}),
                },
                reviewed: {
                  answer: reviewedDraftValues(prediction.questionId)?.answer,
                  additionalComments: reviewedDraftValues(prediction.questionId)?.additionalComments,
                },
                selected: selected[prediction.questionId],
              })),
            onSuggestedQuestions: (next) => {
              proposedQuestions = next;
            },
            groups,
            onGroupPicks: (picks) => {
              draftingPicks = picks;
            },
            // Suggestions already waiting in review count as asked, so a later round brings only new ones.
            sessionQuestions: [
              ...questions,
              ...suggestedQuestions.map(({ id, type, prompt, options = [] }) => ({ id, type, prompt, options })),
            ],
            reconsideration: usedClaimRef.current
              ? {
                  earlierAnswers: reconsidered,
                  ownContext: await loadOwnContextForMapping(sessionContextPrompt.sources, {
                    sessionSlug,
                    sessionConfig,
                    context: { account },
                    asAdmin: sessionContextPrompt.isAdmin,
                  }),
                }
              : null,
          });
          mapped = mapped.filter((draft) => !heldIds.has(draft.questionId));
        }
        if (disposedRef.current) return;
        const combinedQuestions = [...suggestedQuestions];
        const knownPrompts = new Set(
          [...combinedQuestions, ...questions].map((q) => normalizeQuestionWording(q.prompt)),
        );
        for (const question of proposedQuestions) {
          const key = normalizeQuestionWording(question.prompt);
          if (!knownPrompts.has(key) && !dismissedSuggestionPrompts.has(key)) {
            combinedQuestions.push(question);
            knownPrompts.add(key);
          }
        }
        setSuggestedQuestions(combinedQuestions);
        // Saved answers can load while the mapper works, so merge into the review as it is now.
        const latest = latestReviewRef.current;
        // Only the person's own words can overrule an answer they gave; an AI prefill's prediction
        // can't, even when the mapper hands it back.
        const predicted = new Map(
          (importedDrafts || !hasAiPrefill
            ? []
            : readImportedInterviewDraftResponses(prefillPacket, questions) || []
          ).map((draft) => [draft.questionId, draft.answer]),
        );
        const ownEvidence = (draft: InterviewDraftResponse) =>
          importedDrafts
            ? !hasAiPrefill
            : !predicted.has(draft.questionId) ||
              !sameInterviewAnswer(
                draft.answer,
                predicted.get(draft.questionId),
                questions.find((question) => question.id === draft.questionId)?.type,
              );
        const review = mergeInterviewReview(
          latest.drafts,
          latest.editedDrafts,
          latest.selected,
          mapped,
          // A conversation can add to an answer without changing it, and that's worth a card too.
          (id) =>
            usedClaimRef.current &&
            addsToSavedAnswer(
              mapped?.find((draft) => draft.questionId === id),
              existingResponsesRef.current,
            )
              ? undefined
              : responseFieldValue(existingResponsesRef.current, 'answers', id),
          importedDrafts ? prefillPacket?.source.modelId : mappingModelId,
          (id) => responseFieldValue(existingResponsesRef.current, 'additionalComments', id),
          ownEvidence,
          (id) => questions.find((question) => question.id === id)?.type,
        );
        for (const draft of mapped) {
          if (review.leftOut.includes(draft.questionId)) continue;
          if (ownEvidence(draft)) ownEvidenceIdsRef.current.add(draft.questionId);
          else ownEvidenceIdsRef.current.delete(draft.questionId);
        }
        setDrafts(review.drafts);
        setEditedDrafts(review.edited);
        setSelected(review.selected);
        setLeftOutIds((current) => [...new Set([...current, ...review.leftOut])]);
        setStillFitIds(readAnswersThatStillFit(review.leftOut, mapped, reconsidered, questions));
        if (importedDrafts)
          setPrefillDraftIds(
            importedDrafts.map(({ questionId }) => questionId).filter((id) => !review.leftOut.includes(id)),
          );
        let newlyHidden: string[] = [];
        if (review.drafts.length) {
          // Chosen once per review, and only while research sharing is on.
          const share = normalizeInterviewSettings(sessionConfig?.interviewMode).hiddenDraftShare;
          const participant = authenticatedForSubmit ? String(account).trim().toLowerCase() : getAnonymousRateId();
          newlyHidden = assignHiddenDrafts(
            includePredictionComparison && share > 0
              ? pickHiddenInterviewDrafts(
                  hideableInterviewDraftIds(review.drafts, questions, prefillPacket, (id) =>
                    hasDraftValue(responseFieldValue(existingResponsesRef.current, 'answers', id)),
                  ),
                  share,
                  `${sessionSlug}|${participant}`,
                )
              : [],
          );
        }
        setMappedTranscript(nextTranscript);
        draftingPicksRef.current = draftingPicks;
        setGroupRecommendationRequest(
          review.drafts.length
            ? buildGroupRecommendationRequest({
                prefillPacket: contextPacket,
                draftingPicks,
                drafts: review.drafts,
                selected: review.selected,
                edited: review.edited,
                hidden: (questionId) => newlyHidden.includes(questionId) || isDraftConcealed(questionId),
              })
            : null,
        );
        const details = importNotices.filter(Boolean).join(' ');
        setMappingNotice(review.drafts.length || review.leftOut.length ? details : { noMatchDetails: details });
        setStatus(review.drafts.length || combinedQuestions.length ? tr('Review drafts') : tr('Ready'));
      } catch (mappingError) {
        if (disposedRef.current) return;
        setMappingNotice('');
        setError(mappingError instanceof Error ? mappingError.message : tr('Could not generate response drafts.'));
        setStatus(tr('Error'));
      } finally {
        mappingRef.current = false;
        if (!disposedRef.current) setMapping(false);
      }
    },
    [
      account,
      assignHiddenDrafts,
      authenticatedForSubmit,
      drafts,
      hasAiPrefill,
      heldIds,
      includePredictionComparison,
      isDraftConcealed,
      reviewedDraftValues,
      selected,
      suggestedQuestions,
      dismissedSuggestionPrompts,
      mappingModelId,
      prefillNotice,
      prefillPacket,
      questions,
      resolveWorkerUrl,
      responderContext,
      sessionConfig,
      sessionContextPrompt.isAdmin,
      sessionContextPrompt.sources,
      sessionSlug,
      transcript,
    ],
  );

  const refreshGroupRecommendations = useCallback(() => {
    if (!drafts.length || isInterviewBusy || mapping) return;
    setGroupRecommendationRequest(
      buildGroupRecommendationRequest({
        prefillPacket: prefillPacket
          ? scopeInterviewPrefillToQuestions(prefillPacket, questions, responderContext)
          : null,
        draftingPicks: draftingPicksRef.current,
        drafts,
        selected,
        edited: editedDrafts,
        hidden: isDraftConcealed,
      }),
    );
  }, [
    drafts,
    editedDrafts,
    isDraftConcealed,
    isInterviewBusy,
    mapping,
    prefillPacket,
    questions,
    responderContext,
    selected,
  ]);

  useEffect(() => {
    if (!prefillPacket || !questions.length || mapping) return;
    // Drafts read against an older cached question set are read again once the set brings a question one of
    // them is for, while the review is still only those drafts and nothing else is under way.
    const recheck =
      !submitSucceeded &&
      !isInterviewBusy &&
      !applying &&
      !transcriptRef.current.trim() &&
      missedPrefillIdsRef.current.some((id) => questions.some((question) => question.id === id));
    if (importedRef.current && !recheck) return;
    importedRef.current = true;
    void runMapping({ nextTranscript: '' });
  }, [applying, isInterviewBusy, mapping, prefillPacket, questions, runMapping, submitSucceeded]);

  // Someone's part of a group conversation joins whatever they've said here, and what they already had is
  // reconsidered against it, so a signed-in person's saved answers load first. A failed load holds drafting
  // until its retry succeeds: drafts must not replace answers nobody compared.
  useEffect(() => {
    if (!claim || usedClaimRef.current === claim || !questions.length || mapping || sessionContextPrompt.loading)
      return;
    if (authenticatedForSubmit && !responseStateReadyForSubmit) return;
    usedClaimRef.current = claim;
    const combined = appendInterviewTranscript(transcriptRef.current, claim.transcript);
    transcriptRef.current = combined;
    setTranscript(combined);
    void runMapping({ nextTranscript: combined });
  }, [
    authenticatedForSubmit,
    claim,
    mapping,
    questions.length,
    responseStateReadyForSubmit,
    runMapping,
    sessionContextPrompt.loading,
  ]);

  useEffect(() => {
    if (drafts.length && !mapping && !importedRef.current) {
      reviewRef.current?.focus();
      reviewRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [drafts, mapping]);

  const startInterview = () => {
    if (isInterviewBusy || mappingRef.current || applying) return;
    if (prefillPacket?.questionSetHash && validatedPrefillRef.current !== prefillPacket) {
      // Not read yet, or refused: another session's drafts never reach the interviewer.
      try {
        checkInterviewPrefillPacket({ packet: prefillPacket, sessionSlug });
        validatedPrefillRef.current = prefillPacket;
      } catch (refusal) {
        setError(refusal instanceof Error ? refusal.message : tr('These draft answers can’t be used here.'));
        setStatus(tr('Error'));
        return;
      }
    }
    if (error === INTERVIEW_PREFILL_PASTE_NOTE) setError('');
    setMappingNotice('');
    setLeftOutIds([]);
    setSubmitSucceeded(false);
    setTranscriptShared(false);
    roundBaseTranscriptRef.current = transcriptRef.current;
    setShowTranscript(false);
    const voiceContext = omitConcealedInterviewFacts(responderContext, prefillPacket, isDraftConcealed, questions);
    const validatedPrefillPacket =
      prefillPacket && (!prefillPacket.questionSetHash || validatedPrefillRef.current === prefillPacket)
        ? scopeInterviewPrefillToQuestions(prefillPacket, questions, voiceContext)
        : null;
    // The interviewer never hears a hidden draft's guess, nor a draft for an answered question.
    const shown = (draft: InterviewDraftResponse) => !isDraftConcealed(draft.questionId) && !answered(draft.questionId);
    const importedDrafts = validatedPrefillPacket
      ? readImportedInterviewDraftResponses(validatedPrefillPacket, questions)?.filter(shown) || null
      : null;
    // It spends the conversation on unanswered questions while any remain, and leaves an AI's drafts to review.
    const openQuestions = questions.filter((question) => !answered(question.id) && !heldIds.has(question.id));
    try {
      const instructions = buildRealtimeInterviewInstructions({
        questions: openQuestions.length ? openQuestions : questions,
        answeredQuestions: questions.filter((question) => answered(question.id)),
        draftedQuestions: questions.filter((question) => !answered(question.id) && heldIds.has(question.id)),
        suggestQuestions,
        responderContext: voiceContext,
        openingPrompt: questions.some((question) => answered(question.id)) ? undefined : interviewOpening.opening,
        steeringPrompt: interviewOpening.steeringPrompt,
        sessionContext: sessionContextPrompt.text,
        previousTranscript: transcriptRef.current,
        prefillPacket: validatedPrefillPacket,
        importedDrafts,
        onContextLimited: setMappingNotice,
        reviewedResponses: drafts.filter(shown).map((draft) => ({
          prediction: draft,
          reviewed: reviewedDraftValues(draft.questionId),
        })),
      });
      void recorder.start(instructions);
    } catch (instructionError) {
      setError(instructionError instanceof Error ? instructionError.message : tr('Could not prepare voice context.'));
      setStatus(tr('Error'));
    }
  };

  const endInterview = async () => {
    const closeGeneration = closeGenerationRef.current;
    try {
      const result = await recorder.stop();
      if (!result || disposedRef.current || closeGeneration !== closeGenerationRef.current) return;
      const combined = appendInterviewTranscript(roundBaseTranscriptRef.current, result.transcript);
      transcriptRef.current = combined;
      setTranscript(combined);
      setShowTranscript(false);
      if (!result.transcript.trim() && roundBaseTranscriptRef.current.trim()) {
        setStatus(drafts.length || suggestedQuestions.length ? tr('Review drafts') : tr('Ready'));
        return;
      }
      await runMapping({ nextTranscript: combined });
    } catch (stopError) {
      if (disposedRef.current) return;
      setError(
        stopError instanceof Error
          ? stopError.message
          : tr('Could not finish the interview. Retry draft generation from the captured transcript.'),
      );
      setStatus(tr('Error'));
    }
  };

  const applyDrafts = useCallback(async () => {
    // Hidden drafts submit only the person's own answer, with the one given before the reveal.
    const review = prepareHiddenDraftSubmit(selected);
    const score = showFidelityScore
      ? summarizeOwnInterviewFidelity({
          drafts,
          editedDrafts: review.editedDrafts,
          selected: review.selected,
          questions,
          packet: prefillPacket,
        })
      : null;
    await runInterviewDraftSubmit({
      activeSubmitContextToken,
      authenticatedForSubmit,
      baseSubmitContextToken,
      drafts,
      editedDrafts: review.editedDrafts,
      earlierResponses: () => existingResponsesRef.current,
      hasAiPrefill,
      includePredictionComparison,
      includeProvenance,
      includeResponderName: false,
      // Forward the shown detail only when it is narrower than the session's current one.
      consentOverrides: {
        ...consentOverrides,
        ...(draftTextForwarded === undefined ? {} : { includeDraftText: draftTextForwarded }),
        ...(shownResearchDetail === sessionResearchDetail ? {} : { researchDetail: shownResearchDetail }),
        ...(!settings.researchEnabled ? { includePredictionComparison: false, includeDraftText: false } : {}),
        // Said outright, so a name an earlier answer carried is withdrawn however its saved record is read.
        includeResponderName: false,
        ...(transcriptOffered && transcriptShared && comparisonChoice.checked
          ? { transcript: mappedTranscript.trim() }
          : {}),
      },
      isInterviewBusy,
      researchAvailable,
      responderContext,
      responseStateReadyForSubmit,
      selected: review.selected,
      transcript,
      applyingRef,
      disposedRef,
      mappingRef,
      pendingSubmitActiveContextRef,
      pendingSubmitBaseContextRef,
      prefillPacket,
      isSubmitContextCurrent,
      onApplyAdditional,
      onApplyAnswer,
      onApplyConviction,
      onApplyImportance,
      onCaptureResponses,
      onRecordProvenance,
      onSubmitResponses,
      onSubmitted: () => {
        // A later load of saved answers finds these; they stay in review rather than being dropped.
        for (const draft of drafts)
          if (review.selected[draft.questionId]) submittedDraftIdsRef.current.add(draft.questionId);
        setFidelityScore(score ? { summary: score, height: visibleBodyHeight(panelRef.current) } : null);
        setSubmitSucceeded(true);
        setGroupJoinRequest(Date.now());
        setShowViewResults(false);
        if (viewResultsRevealRef.current) clearTimeout(viewResultsRevealRef.current);
        viewResultsRevealRef.current = setTimeout(() => {
          if (!disposedRef.current) setShowViewResults(true);
        }, 5000);
      },
      onRequestLogin: () => toggleLoginModal?.(true),
      setApplying,
      setError,
      setPendingSubmitAfterLogin,
      setStatus,
    });
  }, [
    activeSubmitContextToken,
    authenticatedForSubmit,
    baseSubmitContextToken,
    draftTextForwarded,
    drafts,
    hasAiPrefill,
    includePredictionComparison,
    includeProvenance,
    consentOverrides,
    transcriptOffered,
    transcriptShared,
    comparisonChoice.checked,
    mappedTranscript,
    shownResearchDetail,
    settings.researchEnabled,
    sessionResearchDetail,
    isInterviewBusy,
    isSubmitContextCurrent,
    onApplyAdditional,
    onApplyAnswer,
    onApplyConviction,
    onApplyImportance,
    onCaptureResponses,
    onRecordProvenance,
    onSubmitResponses,
    prefillPacket,
    prepareHiddenDraftSubmit,
    questions,
    researchAvailable,
    responderContext,
    responseStateReadyForSubmit,
    selected,
    showFidelityScore,
    toggleLoginModal,
    transcript,
  ]);

  useEffect(() => {
    if (
      !pendingSubmitAfterLogin ||
      !authenticatedForSubmit ||
      !responseStateReadyForSubmit ||
      applying ||
      isInterviewBusy ||
      mappingRef.current
    ) {
      return;
    }
    if (pendingSubmitBaseContextRef.current !== baseSubmitContextToken) return;
    if (pendingSubmitActiveContextRef.current && pendingSubmitActiveContextRef.current !== activeSubmitContextToken)
      return;
    // Legacy Workers have no own-answer load, so check the hydrated form state here.
    if (ownAnswers.legacy && reviewSavedConflicts(existingResponsesRef.current)) return;
    void applyDrafts();
  }, [
    activeSubmitContextToken,
    applyDrafts,
    applying,
    authenticatedForSubmit,
    baseSubmitContextToken,
    isInterviewBusy,
    ownAnswers.legacy,
    pendingSubmitAfterLogin,
    responseStateReadyForSubmit,
    reviewSavedConflicts,
  ]);

  const importedContext = prefillPacket?.responderContext;
  const importedResponderName = String(importedContext?.name || '').trim();
  // Shown only in the AI submission info's metadata.
  const researchCoverageDetails = describeResearchCoverage(prefillPacket?.source?.researchCoverage);
  const hasImportedResponderContext = Boolean(importedContext?.summary?.trim() || importedContext?.facts?.length);
  const canManuallyRefreshGroupRecommendations =
    hasRefreshableGroups && drafts.length > 0 && !groupRecommendationRequest;

  const { guidance, idle, statusLabel, statusTone } = describeInterviewStatus({
    recordingState,
    mapping,
    applying,
    error,
    status,
    hasQuestions: questions.length > 0,
    questionLoad,
    hasDrafts: drafts.length > 0,
    readiness: readiness.state,
    openingLoading: interviewOpening.loading,
  });
  // A full set can make either wait long, so each shows how long it has run: drafting in the header, and a Submit
  // on its button, counting seconds as every Submit's running label does.
  const waitSeconds = useWaitSeconds(mapping ? 'drafting' : '');
  const waitTime = mapping ? formatSessionRecordingElapsed(waitSeconds) : '';
  const hasUnsavedReview =
    isInterviewBusy ||
    mapping ||
    applying ||
    (!submitSucceeded &&
      Boolean(
        transcript.trim() || drafts.length || prefillPacket || responderContext.trim() || suggestedQuestions.length,
      ));
  useEffect(() => {
    onReviewStateChange(hasUnsavedReview);
  }, [hasUnsavedReview, onReviewStateChange]);
  const keptText = { transcript, mappedTranscript, responderContext, suggestedQuestions, prefillDraftIds };
  const keptChoices = { includeProvenance, researchSharingChoice, includeResponderName, draftText: draftTextKept };
  kept.keep(hasUnsavedReview && { ...latestReviewRef.current, ...keptText, ...keptChoices }, hiddenDrafts.hidden);
  const scoreScreenShown = Boolean(submitSucceeded && fidelityScore);
  useEffect(() => {
    // The submission choices are settled; fold them away so the score has the room.
    if (scoreScreenShown) setSubmissionInfoOpen(false);
  }, [scoreScreenShown]);
  const hasTranscript = !isInterviewBusy && Boolean(transcript.trim());
  // A prefill link goes straight to its drafts; the interview then asks about the rest.
  const showPrefillStatus = hasAiPrefill && prefillDraftCount > 0;
  const startLabel = interviewOpening.loading
    ? tr('Preparing opening…')
    : isStarting
      ? tr('Connecting…')
      : transcript.trim()
        ? tr('Continue interview')
        : showPrefillStatus
          ? tr('Add more by voice')
          : tr('Start voice interview');
  const leftOutCount = leftOutIds.length;
  const leftOutNotice = describeLeftOutDrafts(leftOutIds, stillFitIds, drafts.length > 0);
  // A suggestion can be dismissed after mapping, so only point to the section while it's still there.
  const noMatchNotice = suggestedQuestions.length
    ? tr('No matching answers yet. Review the suggested questions below.')
    : tr('Not enough information to generate response drafts.');
  const mappingNotice =
    typeof mappingResult === 'string'
      ? mappingResult
      : [mappingResult.noMatchDetails, noMatchNotice].filter(Boolean).join(' ');
  // Drafts that were left out came from the evidence already mapped, so mapping it again won't help.
  const canGenerateDrafts = Boolean(
    !isInterviewBusy &&
    !mapping &&
    !mappingNotice &&
    (drafts.length || leftOutCount
      ? transcript.trim() && transcript !== mappedTranscript
      : (transcript.trim() || !Array.isArray(prefillPacket?.responses)) &&
        (transcript.trim() || prefillPacket || responderContext.trim())),
  );

  return (
    <>
      <SessionInterviewModalHeader
        aiProvider={mappingProvider}
        guidance={guidance}
        idle={idle}
        onClose={onClose}
        readinessDetail={readiness.detail}
        readinessRetry={readiness.retry}
        statusLabel={statusLabel}
        statusTone={statusTone}
        statusRef={statusRef}
        // While responses upload the time is on the Submit button, so a phone's header keeps "Submitting" whole.
        waitTime={waitTime}
      />
      <ModalBody>
        <div
          ref={panelRef}
          className={styles.sessionInterviewPanel}
          data-testid={E2E_TESTIDS.SESSION_INTERVIEW_PANEL}
          style={submitSucceeded && fidelityScore?.height ? { minHeight: fidelityScore.height } : undefined}
        >
          {hasImportedResponderContext ? (
            <ImportedResponderContextEditor
              expanded={contextExpanded}
              value={responderContext}
              disabled={isInterviewBusy || mapping}
              onExpandedChange={setContextExpanded}
              onChange={(value) => {
                setResponderContext(value);
                setMappingNotice('');
                setLeftOutIds([]);
              }}
            />
          ) : null}

          {claim ? (
            <p role="status" data-testid="ce-session-interview-claim">
              {usedClaimRef.current !== claim && authenticatedForSubmit && !responseStateReadyForSubmit
                ? tr(
                    'Waiting for your saved answers before drafting from {person}’s part of the conversation. Open the transcript to check it’s yours.',
                    { person: claim.person },
                  )
                : tr('Drafting from {person}’s part of the conversation. Open the transcript to check it’s yours.', {
                    person: claim.person,
                  })}
            </p>
          ) : null}
          {updates.notice ? <p role="status">{updates.notice}</p> : null}
          {!questions.length && !questionLoad ? (
            <p>{tr('No accessible questions are available for this interview.')}</p>
          ) : null}
          <audio
            ref={audioRef}
            className={styles.sessionListeningSrOnly}
            aria-label={tr('Realtime interviewer audio')}
          />
          {idle && readiness.state === 'unavailable' && (!error || error === INTERVIEW_PREFILL_PASTE_NOTE) ? (
            <p role="alert">
              {readiness.detail}{' '}
              <button type="button" onClick={readiness.retry}>
                {tr('Check again')}
              </button>
            </p>
          ) : null}
          {error && error !== INTERVIEW_PREFILL_PASTE_NOTE ? (
            <div className={styles.sessionListeningError} role="alert">
              {error}
            </div>
          ) : null}
          {initialError && !prefillPacket && onImportPrefillJson ? (
            <SessionInterviewPrefillPaste onImport={onImportPrefillJson} />
          ) : null}
          <SessionInterviewVoiceControls
            wakeLockHeld={recorder.wakeLockHeld}
            isRecorderSessionActive={isRecorderSessionActive}
            isPaused={isPaused}
            isStopping={isStopping}
            isStarting={isStarting}
            startLabel={startLabel}
            startDisabled={mapping || applying || !questions.length || isStarting || interviewOpening.loading}
            hasTranscript={hasTranscript}
            showTranscript={showTranscript}
            transcript={transcript}
            mediaStreamRef={mediaStreamRef}
            recordingElapsedSeconds={recordingElapsedSeconds}
            stopControlRef={stopControlRef}
            canGenerateDrafts={canGenerateDrafts}
            onStartInterview={() => {
              void startInterview();
            }}
            onEndInterview={() => {
              void endInterview();
            }}
            onPause={recorder.pause}
            onResume={recorder.resume}
            onToggleTranscript={() => setShowTranscript((current) => !current)}
            onGenerateDrafts={() => {
              void runMapping();
            }}
            onDiscard={hasUnsavedReview || scoreScreenShown ? onRequestDiscard : undefined}
            discardDisabled={mapping || applying || isStarting}
          />

          {hasTranscript && showTranscript ? (
            <div className={styles.sessionInterviewTranscriptArea}>
              <pre
                id="ce-session-interview-transcript-content"
                className={styles.sessionInterviewTranscript}
                aria-label={tr('Transcript')}
                data-testid={E2E_TESTIDS.SESSION_INTERVIEW_TRANSCRIPT}
              >
                {transcript}
              </pre>
            </div>
          ) : null}

          {mappingNotice || leftOutNotice ? (
            <div
              className={styles.sessionInterviewMappingNotice}
              role="status"
              aria-live="polite"
              data-testid={E2E_TESTIDS.SESSION_INTERVIEW_MAPPING_NOTICE}
            >
              {[leftOutNotice, mappingNotice].filter(Boolean).join(' ')}
            </div>
          ) : null}

          {showPrefillStatus ? (
            <SessionInterviewPrefillStatus
              draftCount={prefillDraftCount}
              hiddenCount={hiddenDrafts.count}
              dataNote={dataNote}
            />
          ) : null}

          {ownAnswers.error ? (
            <div className={`${styles.sessionListeningError} ${styles.sessionListeningErrorWithAction}`} role="alert">
              {tr('Could not load your saved answers: {error}', { error: ownAnswers.error })}
              <Button onClick={ownAnswers.retry}>{tr('Retry saved answers')}</Button>
            </div>
          ) : null}
          {ownAnswers.leftOutNotice ? (
            <p role="status" data-testid="ce-session-interview-left-out">
              {ownAnswers.leftOutNotice}
            </p>
          ) : null}
          {submitSucceeded && fidelityScore ? (
            <SessionInterviewFidelityScore summary={fidelityScore.summary} questions={questions} />
          ) : visibleDrafts.length && !isInterviewBusy && !mapping ? (
            <SessionInterviewReviewSection
              title={tr('Review proposed responses')}
              summaryRef={reviewRef}
              testId={E2E_TESTIDS.SESSION_INTERVIEW_REVIEW}
            >
              {visibleDrafts.map((draft) => {
                const hiddenView = hiddenDrafts.view(draft);
                return (
                  <SessionInterviewDraftCard
                    key={draft.questionId}
                    draft={hiddenView?.draft || draft}
                    edited={hiddenView?.edited || editedDrafts[draft.questionId] || draft}
                    blindNote={hiddenView?.note}
                    concealed={hiddenView?.concealed}
                    question={questions.find((question) => question.id === draft.questionId)}
                    selected={Boolean(selected[draft.questionId])}
                    existing={hasDraftValue(responseFieldValue(existingResponseSlice, 'answers', draft.questionId))}
                    earlierAnswer={responseFieldValue(existingResponseSlice, 'answers', draft.questionId)}
                    earlierComment={responseFieldValue(existingResponseSlice, 'additionalComments', draft.questionId)}
                    disabled={applying}
                    onSelect={(value) => {
                      // Dismissing a draft that isn't chosen changes nothing to submit.
                      if (!value && !selected[draft.questionId]) {
                        setRemovedDraftIds((current) => ({ ...current, [draft.questionId]: true }));
                        return;
                      }
                      setSubmitSucceeded(false);
                      setShowViewResults(false);
                      if (viewResultsRevealRef.current) {
                        clearTimeout(viewResultsRevealRef.current);
                        viewResultsRevealRef.current = null;
                      }
                      setSelected((current) => ({ ...current, [draft.questionId]: value }));
                      setRemovedDraftIds((current) => ({ ...current, [draft.questionId]: !value }));
                      setGroupRecommendationRequest(null);
                    }}
                    onEdit={(patch) => {
                      hiddenDrafts.noteEdit(draft.questionId, patch);
                      setGroupRecommendationRequest(null);
                      setEditedDrafts((current) => ({
                        ...current,
                        [draft.questionId]: { ...current[draft.questionId], ...patch },
                      }));
                      setSubmitSucceeded(false);
                      setShowViewResults(false);
                      if (viewResultsRevealRef.current) {
                        clearTimeout(viewResultsRevealRef.current);
                        viewResultsRevealRef.current = null;
                      }
                    }}
                    renderAnswerInput={renderAnswerInput}
                    renderAdditionalInput={renderAdditionalInput}
                    renderFieldLock={renderFieldLock}
                  />
                );
              })}
            </SessionInterviewReviewSection>
          ) : null}
          {drafts.length && !mapping ? (
            <SessionInterviewUserName
              key={authenticatedForSubmit ? String(account).toLowerCase() : ''}
              source={sessionNames.source}
              names={sessionNames.names}
              account={authenticatedForSubmit ? String(account) : ''}
              suggestion={importedResponderName}
              disabled={applying}
            />
          ) : null}
          {suggestedQuestions.length > 0 ? (
            <SessionInterviewSuggestions
              questions={suggestedQuestions}
              onChange={(remaining, removed) => {
                for (const { prompt } of removed) dismissedSuggestionPrompts.add(normalizeQuestionWording(prompt));
                setSuggestedQuestions(remaining);
                if (!remaining.length && !drafts.length) setStatus(tr('Ready'));
              }}
              creatorProps={questionCreatorProps || {}}
              hidden={isInterviewBusy || mapping || shouldHideSuggestedQuestionSection(suggestedQuestionAuthoringState)}
            />
          ) : null}
          {joinMatchingGroups && drafts.length ? (
            <SessionInterviewRecommendedGroups
              hidden={isInterviewBusy || mapping}
              recommendations={generatedGroupRecommendationState.recommendations}
              availability={generatedGroupRecommendationState.availability}
              joinRequest={groupJoinRequest}
              onTickedChange={setGroupsTicked}
              onRefresh={canManuallyRefreshGroupRecommendations ? refreshGroupRecommendations : undefined}
              account={account}
              provider={provider}
              network={network}
              loginComplete={loginComplete}
              sessionConfig={sessionConfig}
              sessionSlug={sessionSlug}
              workerUrl={resolvedWorkerUrl}
            />
          ) : null}
          {drafts.length && !isInterviewBusy && !mapping ? (
            <div className={styles.sessionInterviewReviewActions} role="group" aria-label={tr('Response submission')}>
              {researchAvailable || hasAiPrefill || hasSavedAi ? (
                <div
                  className={`${styles.sessionInterviewConsentGroup} ${submissionInfoOpen ? styles.sessionInterviewConsentGroupOpen : ''}`}
                >
                  <details
                    className={styles.sessionInterviewConsentOptions}
                    open={submissionInfoOpen}
                    onToggle={(event) => setSubmissionInfoOpen(event.currentTarget.open)}
                  >
                    <summary>{tr('AI submission info')}</summary>
                    <div className={styles.sessionInterviewChoicesPanel}>
                      {researchAvailable || hasAiPrefill || hasSavedAi ? (
                        <SessionInterviewResearchConsent
                          packet={researchPacket}
                          showProvenance={hasAiPrefill || hasSavedAi}
                          revisionCount={drafts.reduce((count, draft) => count + (draft.revisions?.length || 0), 0)}
                          includeProvenance={aiChoice.checked}
                          includeComparison={settings.researchEnabled && comparisonChoice.checked}
                          provenanceMixed={aiChoice.mixed}
                          preserveSavedProvenance={hasSavedAi && consentOverrides.includeAiProvenance === undefined}
                          onProvenanceChange={(included) => {
                            setIncludeProvenance(included);
                            setConsentOverrides((prev) => ({ ...prev, includeAiProvenance: included }));
                          }}
                          coverageDetails={researchCoverageDetails}
                          selectedCount={submittableCount}
                          unselectedCount={drafts.length - submittableCount}
                          disabled={applying}
                          researchDetail={shownResearchDetail}
                          draftText={draftTextShown ? draftTextChoice : null}
                          onDraftTextChange={(included) =>
                            setDraftTextKept({ contextToken: baseSubmitContextToken, included })
                          }
                          transcript={transcriptOffered ? transcriptShared : null}
                          transcriptText={mappedTranscript}
                          onTranscriptChange={setTranscriptShared}
                        />
                      ) : null}
                    </div>
                  </details>
                  {settings.researchEnabled && (researchAvailable || hasSavedAi) ? (
                    <SessionInterviewResearchShare
                      className={styles.sessionInterviewResearchShare}
                      included={comparisonChoice.checked}
                      mixed={comparisonChoice.mixed}
                      disabled={applying}
                      researchDetail={shownResearchDetail}
                      draftTextOffered={draftTextShown}
                      dataNote={dataNote}
                      onChange={(included) => {
                        setResearchSharingChoice({ contextToken: baseSubmitContextToken, included });
                        setConsentOverrides((prev) => ({ ...prev, includePredictionComparison: included }));
                      }}
                    />
                  ) : null}
                </div>
              ) : null}
              <SessionInterviewSubmitButton
                count={submittableCount}
                awaitingLogin={pendingSubmitAfterLogin && !authenticatedForSubmit}
                joiningGroups={groupsTicked}
                applying={applying}
                busy={mapping || isInterviewBusy}
                submitted={submitSucceeded}
                onViewResults={showViewResults ? onViewResults : undefined}
                onSubmit={() => void applyDrafts()}
              />
            </div>
          ) : null}
        </div>
      </ModalBody>
    </>
  );
}
