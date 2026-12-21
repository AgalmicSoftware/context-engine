import type React from 'react';
import type { InterviewQuestionControls } from './SessionInterviewDraftCard';
import type SessionInterviewSuggestions from './SessionInterviewSuggestions';
import type { InterviewSubmitResult } from './sessionInterviewDraftSubmit';
import type { InterviewConsentOverrides } from './sessionInterviewConsent';
import type { InterviewSavedAnswerLoader } from './useInterviewSavedAnswers';
import type { InterviewDraftResponse, InterviewPrefillPacket, SessionVoiceMode } from './sessionInterview';
import type { InterviewQuestionLoad, SessionInterviewModalRecord } from './sessionInterviewModalState';
import type { ClaimFrame, TranscriptClaim } from './sessionTranscriptClaim';

type InterviewDraftApplicationProps = InterviewQuestionControls & {
  questionCreatorProps?: React.ComponentProps<typeof SessionInterviewSuggestions>['creatorProps'];
  onSubmitResponses?: (
    questionIds?: string[],
    invitation?: string,
  ) => InterviewSubmitResult | Promise<InterviewSubmitResult>;
  onViewResults?: () => void;
  onClose: () => void;
  onApplyAnswer: (questionId: string, answer: unknown) => void | Promise<void>;
  onApplyAdditional: (questionId: string, comments: string) => void | Promise<void>;
  onApplyImportance: (questionId: string, importance: number) => void | Promise<void>;
  onApplyConviction: (questionId: string, conviction: number) => void | Promise<void>;
  onCaptureResponses?: (questionIds: string[]) => () => void | Promise<void>;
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
};

export type SessionInterviewPanelBaseProps = InterviewDraftApplicationProps & {
  sessionSlug?: string;
  sessionConfig?: SessionInterviewModalRecord | null;
  context?: unknown;
  workerUrl?: string;
  existingResponseSlice?: SessionInterviewModalRecord | null;
  pendingInterviewProvenance?: SessionInterviewModalRecord;
  onLoadSavedResponses?: InterviewSavedAnswerLoader;
  prefillPacket?: InterviewPrefillPacket | null;
  /** Someone's part of a group recording, read from a code, to draft their answers from. */
  claim?: TranscriptClaim | null;
  initialError?: string;
  /** Drafts the prefill left out before review, said when its review opens. */
  prefillNotice?: string;
  /** The paste fallback for a broken prefill link: '' once imported, otherwise why not. */
  onImportPrefillJson?: (json: string) => string;
  account?: unknown;
  provider?: unknown;
  network?: unknown;
  loginComplete?: boolean;
  loginModalToggled?: boolean;
  toggleLoginModal?: (open?: boolean) => void;
  isResponsesCacheReady?: boolean;
  // Why the pool is still empty: absent once the session's questions have loaded.
  questionLoad?: InterviewQuestionLoad;
  responseReadinessContextToken?: string;
  submitContextToken?: string;
};

export type SessionVoiceModeModalProps = SessionInterviewPanelBaseProps & {
  isOpen: boolean;
  onInterviewProgressChange?: (inProgress: boolean) => void;
  mode: SessionVoiceMode | null;
  /** Counts the page's fresh opens, so one that lands straight on the interview starts a new one, as choosing it does. */
  openCount?: number;
  /** null goes back to the two choices. */
  onSelectMode: (mode: SessionVoiceMode | null) => void;
  questionPool?: unknown[];
  /** The code a camera opened this page with, so scanning carries on from it. */
  claimFrame?: ClaimFrame | null;
  onClaimFrameDone?: () => void;
  onClaim?: (claim: TranscriptClaim) => void;
};
