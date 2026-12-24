import type { InterviewConsentOverrides } from './sessionInterviewConsent';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { InterviewDraftResponse, InterviewPrefillPacket } from './sessionInterview';
import { startingInterviewComment } from './sessionInterviewComments';
import {
  isResponseFieldUnsubmitted,
  responseFieldValue,
  withoutWholePhrase,
  type SessionInterviewModalRecord,
} from './sessionInterviewModalState';
import { tr } from '../../utilities/i18n/translate';

export type InterviewSubmitResult =
  | { status: 'submitted' | 'already-saved' }
  | { status: 'login-required' }
  | { status: 'failed' | 'pending' | 'stale'; message?: string };

type SubmitStatusSetter = (status: string) => void;

type RestoreInterviewResponses = () => void | Promise<void>;
export type CaptureInterviewResponses = (
  ids: string[],
) => RestoreInterviewResponses | Promise<RestoreInterviewResponses>;

type RunInterviewDraftSubmitInput = {
  activeSubmitContextToken: string;
  authenticatedForSubmit: boolean;
  baseSubmitContextToken: string;
  drafts: InterviewDraftResponse[];
  editedDrafts: Record<string, InterviewDraftResponse>;
  // The person's answers and comments as review reads them now, a locked comment as "*".
  earlierResponses: () => SessionInterviewModalRecord | null | undefined;
  hasAiPrefill: boolean;
  includePredictionComparison: boolean;
  includeProvenance: boolean;
  includeResponderName: boolean;
  consentOverrides?: InterviewConsentOverrides;
  isInterviewBusy: boolean;
  researchAvailable: boolean;
  responderContext: string;
  responseStateReadyForSubmit: boolean;
  selected: Record<string, boolean>;
  transcript: string;
  applyingRef: MutableRefObject<boolean>;
  disposedRef: MutableRefObject<boolean>;
  mappingRef: MutableRefObject<boolean>;
  pendingSubmitActiveContextRef: MutableRefObject<string>;
  pendingSubmitBaseContextRef: MutableRefObject<string>;
  prefillPacket: InterviewPrefillPacket | null;
  isSubmitContextCurrent: (token: string) => boolean;
  onApplyAdditional: (questionId: string, comments: string) => void | Promise<void>;
  onApplyAnswer: (questionId: string, answer: unknown) => void | Promise<void>;
  onApplyConviction: (questionId: string, conviction: number) => void | Promise<void>;
  onApplyImportance: (questionId: string, importance: number) => void | Promise<void>;
  onCaptureResponses?: CaptureInterviewResponses;
  onRecordProvenance?: (
    drafts: InterviewDraftResponse[],
    source: InterviewPrefillPacket['source'] | null,
    packet: InterviewPrefillPacket | null,
    included: boolean,
    includePredictionComparison: boolean,
    responderName: string,
    review?: Array<InterviewDraftResponse & { selected: boolean; original: InterviewDraftResponse }>,
    consentOverrides?: InterviewConsentOverrides,
  ) => void | Promise<void>;
  invitation?: string;
  onSubmitResponses?: (
    questionIds?: string[],
    invitation?: string,
  ) => InterviewSubmitResult | Promise<InterviewSubmitResult>;
  onSubmitted?: () => void;
  onRequestLogin?: () => void;
  setApplying: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string>>;
  setPendingSubmitAfterLogin: Dispatch<SetStateAction<boolean>>;
  setStatus: SubmitStatusSetter;
};

// What research records of a comment on a card left out, where nothing is submitted: what the person did with the
// AI's. An untouched one is the AI's own (none for a hidden draft); one they touched is as they left it, less their
// own comment from the page if they haven't submitted it.
const leftOutComment = (
  original: InterviewDraftResponse,
  draft: InterviewDraftResponse,
  responses: SessionInterviewModalRecord | null | undefined,
): string => {
  if (!draft.userEditedFields?.includes('additionalComments')) {
    return draft.predictionCondition === 'blind' ? '' : String(original.additionalComments || '');
  }
  const comment = String(draft.additionalComments || '');
  if (!isResponseFieldUnsubmitted(responses, 'additionalComments', draft.questionId)) return comment;
  return withoutWholePhrase(
    comment,
    String(responseFieldValue(responses, 'additionalComments', draft.questionId) ?? ''),
  );
};

const clearPendingSubmit = ({
  pendingSubmitActiveContextRef,
  pendingSubmitBaseContextRef,
  setPendingSubmitAfterLogin,
}: Pick<
  RunInterviewDraftSubmitInput,
  'pendingSubmitActiveContextRef' | 'pendingSubmitBaseContextRef' | 'setPendingSubmitAfterLogin'
>) => {
  pendingSubmitBaseContextRef.current = '';
  pendingSubmitActiveContextRef.current = '';
  setPendingSubmitAfterLogin(false);
};

export const runInterviewDraftSubmit = async ({
  activeSubmitContextToken,
  authenticatedForSubmit,
  baseSubmitContextToken,
  drafts,
  editedDrafts,
  earlierResponses,
  hasAiPrefill,
  includePredictionComparison,
  includeProvenance,
  includeResponderName,
  consentOverrides,
  isInterviewBusy,
  researchAvailable,
  responderContext,
  responseStateReadyForSubmit,
  selected,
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
  invitation,
  onSubmitResponses,
  onSubmitted,
  onRequestLogin,
  setApplying,
  setError,
  setPendingSubmitAfterLogin,
  setStatus,
}: RunInterviewDraftSubmitInput) => {
  if (applyingRef.current || isInterviewBusy || mappingRef.current) return;
  const applied = drafts.filter((draft) => selected[draft.questionId]);
  if (!applied.length) return;
  applyingRef.current = true;
  const attemptToken = activeSubmitContextToken;
  setApplying(true);
  setError('');

  if (!authenticatedForSubmit) {
    pendingSubmitBaseContextRef.current = baseSubmitContextToken;
    pendingSubmitActiveContextRef.current = '';
    setStatus(tr('Log in to submit…'));
    setPendingSubmitAfterLogin(true);
    onRequestLogin?.();
    try {
      await onSubmitResponses?.();
      if (!isSubmitContextCurrent(attemptToken)) return;
    } catch (loginError) {
      if (isSubmitContextCurrent(attemptToken)) {
        clearPendingSubmit({
          pendingSubmitActiveContextRef,
          pendingSubmitBaseContextRef,
          setPendingSubmitAfterLogin,
        });
        setError(loginError instanceof Error ? loginError.message : tr('Could not open login. Try again.'));
        setStatus(tr('Login required'));
      }
    } finally {
      applyingRef.current = false;
      if (!disposedRef.current) setApplying(false);
    }
    return;
  }

  if (!responseStateReadyForSubmit) {
    pendingSubmitBaseContextRef.current = baseSubmitContextToken;
    pendingSubmitActiveContextRef.current = attemptToken;
    setPendingSubmitAfterLogin(true);
    setStatus(tr('Waiting for session data…'));
    applyingRef.current = false;
    if (!disposedRef.current) setApplying(false);
    return;
  }

  setStatus(tr('Submitting'));
  // Applied drafts stay in the form only once saved; any other outcome restores what it held.
  let restoreResponses: RestoreInterviewResponses | undefined;
  let saved = false;
  try {
    if (onCaptureResponses) restoreResponses = await onCaptureResponses(applied.map((draft) => draft.questionId));
    for (const original of applied) {
      if (!isSubmitContextCurrent(attemptToken)) return;
      // Earlier kept reviews can contain just an edit patch. The selected card owns the id.
      const draft = { ...original, ...editedDrafts[original.questionId], questionId: original.questionId };
      await onApplyAnswer(draft.questionId, draft.answer);
      if (!isSubmitContextCurrent(attemptToken)) return;
      // The comment the card ends with goes in unless the form already holds it. One the person touched is as they
      // left it. An untouched one is worked out now, since a comment that loads late reaches the card only after
      // a render: theirs joined with the AI's, a hidden draft's theirs alone, and a locked one kept as it is.
      const earlier = responseFieldValue(earlierResponses(), 'additionalComments', draft.questionId);
      const comment = draft.userEditedFields?.includes('additionalComments')
        ? String(draft.additionalComments || '')
        : startingInterviewComment(draft.predictionCondition === 'blind' ? '' : original.additionalComments, earlier);
      if (comment !== startingInterviewComment('', earlier)) {
        await onApplyAdditional(draft.questionId, comment);
        if (!isSubmitContextCurrent(attemptToken)) return;
      }
      if (draft.importance !== undefined) await onApplyImportance(draft.questionId, draft.importance);
      if (!isSubmitContextCurrent(attemptToken)) return;
      if (draft.conviction !== undefined) await onApplyConviction(draft.questionId, draft.conviction);
      if (!isSubmitContextCurrent(attemptToken)) return;
    }

    if (!isSubmitContextCurrent(attemptToken)) return;
    const directContextSource =
      !prefillPacket && !transcript.trim() && responderContext.trim()
        ? { platform: 'other' as const, modelId: 'direct-user-context', verification: 'self_reported' as const }
        : null;
    await onRecordProvenance?.(
      applied,
      prefillPacket?.source || directContextSource,
      prefillPacket,
      hasAiPrefill && includeProvenance,
      researchAvailable && includePredictionComparison,
      includeResponderName ? String(prefillPacket?.responderContext?.name || '').trim() : '',
      drafts.map((draft) => {
        const reviewed = editedDrafts[draft.questionId] || draft;
        const chosen = Boolean(selected[draft.questionId]);
        return {
          ...reviewed,
          answer: reviewed.answer,
          additionalComments: chosen
            ? String(reviewed.additionalComments || '')
            : leftOutComment(draft, reviewed, earlierResponses()),
          original: draft,
          selected: chosen,
        };
      }),
      consentOverrides,
    );

    if (!isSubmitContextCurrent(attemptToken)) return;
    const ids = applied.map((draft) => draft.questionId);
    const submitResult = await (invitation ? onSubmitResponses?.(ids, invitation) : onSubmitResponses?.(ids));
    saved =
      !!submitResult &&
      typeof submitResult === 'object' &&
      ['submitted', 'already-saved'].includes(submitResult.status);
    if (!isSubmitContextCurrent(attemptToken)) return;
    if (submitResult && typeof submitResult === 'object' && submitResult.status === 'login-required') {
      pendingSubmitBaseContextRef.current = baseSubmitContextToken;
      pendingSubmitActiveContextRef.current = '';
      setPendingSubmitAfterLogin(true);
      setStatus(tr('Log in to submit…'));
      return;
    }
    if (!saved) {
      const message =
        submitResult && typeof submitResult === 'object' && 'message' in submitResult
          ? String(submitResult.message || '')
          : '';
      throw new Error(message || tr('Could not submit the selected drafts.'));
    }
    clearPendingSubmit({
      pendingSubmitActiveContextRef,
      pendingSubmitBaseContextRef,
      setPendingSubmitAfterLogin,
    });
    setStatus(submitResult?.status === 'already-saved' ? tr('Responses already saved') : tr('Responses submitted'));
    onSubmitted?.();
  } catch (applyError) {
    if (disposedRef.current) return;
    clearPendingSubmit({
      pendingSubmitActiveContextRef,
      pendingSubmitBaseContextRef,
      setPendingSubmitAfterLogin,
    });
    setError(applyError instanceof Error ? applyError.message : tr('Could not apply the selected drafts.'));
    setStatus(tr('Draft submission failed'));
  } finally {
    if (!saved) await restoreResponses?.();
    applyingRef.current = false;
    if (!disposedRef.current) setApplying(false);
  }
};
