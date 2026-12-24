import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Modal, ModalBody, ModalHeader, UncontrolledTooltip } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQrcode, faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import CEConfirmDialog from '../Shared/CEConfirmDialog';
import SessionInterviewPanel from './SessionInterviewPanel';
import SessionListeningPanel from './SessionListeningPanel';
import SessionRecordingHelp from './SessionRecordingHelp';
import SessionTranscriptClaimScanner from './SessionTranscriptClaimScanner';
import SessionVoiceModeBackButton, {
  VoiceModeBackContext,
  VoiceModeUnjoinedGroupsContext,
} from './SessionVoiceModeBack';
import SessionVoiceModeChooser, { SessionVoiceModeHelp } from './SessionVoiceModeChooser';
import SessionVoicePrefillCard from './SessionVoicePrefillCard';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { VOICE_DIALOG_NOTICE_SLOT_ID } from '../../utilities/ui/voiceDialogNoticeSlot';
import { GOOGLE_INTERVIEW_RETURN, type InterviewPointer } from '../../utilities/session/googleTab';
import { WAIT_MS } from '../../utilities/session/googleOAuth';
import { useKeptRecording } from '../../utilities/audio/useRecordingChunkQueue';
import { orderInterviewQuestionPool } from './sessionInterviewQuestionOrder';
import { normalizeInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { normalizeInterviewQuestions, type InterviewPrefillPacket, type SessionVoiceMode } from './sessionInterview';
import type { TranscriptClaim } from './sessionTranscriptClaim';
import {
  clearKeptReview,
  keptReviewOwner,
  readKeptReview,
  reviewSubmitSignature,
  KeptInterviewReviewContext,
  type RestoredReview,
} from './sessionInterviewKeptReview';
import type { SessionVoiceModeModalProps } from './sessionVoiceModeTypes';
import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';

// The listening panel's anchor stops being fixed on narrow screens, where this notice must still show. Its
// card is light in every theme, so its small buttons use the transcript pill's dark text.
const KEPT_AUDIO_NOTICE_POSITION: React.CSSProperties = {
  position: 'fixed',
  right: 16,
  bottom: 16,
  left: 16,
  zIndex: 60,
  display: 'flex',
  justifyContent: 'flex-end',
  pointerEvents: 'none',
};

const KEPT_AUDIO_HELP = tr(
  'Close and keep the audio left it unsent. It stays on this device until it uploads; reopen the recording to finish.',
);
const UNSAVED_NOTICE = tr("This recording can't be recovered after a reload.");
const UNSAVED_HELP = tr(
  'Device storage failed, so only this page holds it. Reopen the recording before leaving to finish it or copy its transcript.',
);

export default function SessionVoiceModeModal(props: SessionVoiceModeModalProps) {
  const { mode, onSelectMode, onClose, questionPool = [], context } = props;
  // A direct interview link can finish loading while sign-in is already open.
  // Wait behind it, but keep an existing interview mounted when it asks for sign-in.
  const [hasOpened, setHasOpened] = useState(false);
  const isOpen = props.isOpen && (hasOpened || !props.loginModalToggled);
  const keptHelpId = `ce-kept-audio-help-${useId().replace(/:/g, '')}`;
  // Dismissed until the dialog next closes, so it never covers the page for good.
  const [keptDismissed, setKeptDismissed] = useState(false);
  // The choice Back left, which takes focus when the two choices return, so focus doesn't drop to the page.
  const [backFrom, setBackFrom] = useState<SessionVoiceMode | null>(null);
  useEffect(() => {
    setHasOpened(isOpen);
    if (isOpen) setKeptDismissed(false);
    else setBackFrom(null);
  }, [isOpen]);
  // While closed, audio a Group Conversation kept on this device still has to be uploaded, and what only this
  // page holds (device storage failed) is lost by a reload.
  const kept = useKeptRecording(
    {
      sessionSlug: props.sessionSlug || '',
      sessionConfig: props.sessionConfig || null,
      workerUrl: props.workerUrl,
      context: {
        account: context && typeof context === 'object' && 'account' in context ? context.account : props.account,
      },
    },
    !isOpen,
  );
  const [hasUnsavedReview, setHasUnsavedReview] = useState(false);
  // Groups joining, or ticked and unjoined since a submit: Back asks first, and reopening comes back to them.
  const [groupsUnjoined, setGroupsUnjoined] = useState(false);
  const interviewUnfinished = hasUnsavedReview || groupsUnjoined;
  // What confirming the discard does next: close the dialog, or go back to its two choices.
  const [confirmDiscard, setConfirmDiscard] = useState<'close' | 'back' | null>(null);
  const [interviewVersion, setInterviewVersion] = useState(0);
  // The interview on screen, as the panel's key counts it: each opening and each fresh start is a new one.
  const interviewKey = `${props.openCount || 0}:${interviewVersion}`;
  // Once it has begun, "Have AI draft your answers" stays off the Interview screen, after Submit too; the
  // choices one level back still offer it, and the next interview starts on it again.
  const [begunFor, setBegunFor] = useState('');
  useEffect(() => {
    if (hasUnsavedReview) setBegunFor(interviewKey);
  }, [hasUnsavedReview, interviewKey]);
  const [discardedPrefill, setDiscardedPrefill] = useState<InterviewPrefillPacket | null>(null);
  const prefillPacket = props.prefillPacket === discardedPrefill ? null : props.prefillPacket;
  const [discardedClaim, setDiscardedClaim] = useState<TranscriptClaim | null>(null);
  const claim = props.claim === discardedClaim ? null : props.claim;
  const [scanRequested, setScanRequested] = useState(false);
  // A review this browser kept through a reload, for whoever is signed in now. It is read only while nothing is
  // under review here, and a link carrying different evidence starts afresh.
  const sessionSlug = props.sessionSlug || '';
  const owner = keptReviewOwner(props.account, Boolean(props.loginComplete));
  const scope = JSON.stringify([sessionSlug, props.sessionConfig?.sessionId, props.workerUrl]);
  // Only the tab and account that just completed Google sign-in may offer its active signed-out review.
  const [returning, setReturning] = useState(() => {
    try {
      const entry = JSON.parse(sessionStorage.getItem(GOOGLE_INTERVIEW_RETURN) || 'null');
      const age = Date.now() - entry?.started;
      if (typeof entry?.scope === 'string' && age >= 0 && age < WAIT_MS)
        return entry as InterviewPointer & { account: string; started: number };
    } catch {
      /* Tab storage may be disabled. */
    }
    return null;
  });
  useEffect(() => {
    if (returning?.scope !== scope || owner === 'browser') return;
    if (owner !== 'account:' + returning.account) setReturning(null);
    try {
      sessionStorage.removeItem(GOOGLE_INTERVIEW_RETURN);
    } catch {
      /* No persistent fallback. */
    }
  }, [returning, scope, owner]);
  // Whether a kept review belongs with what is open now: a code, or a link with other evidence, is a new interview.
  const fitsLink = (kept: RestoredReview) =>
    !claim && (!prefillPacket || JSON.stringify(kept.review.packet) === JSON.stringify(prefillPacket));
  // A copied review normally gives way to an account's own one. After signing in from an open
  // interview, offer that exact tab's changes first. If both drafts exist, let the person choose.
  const afterGoogle = returning?.scope === scope && owner === 'account:' + returning.account;
  const readKept = (changedAccount = false) => {
    if (!sessionSlug) return null;
    const now = Date.now();
    const current = !changedAccount && afterGoogle && now - returning.started < WAIT_MS;
    const activeClaim = !changedAccount && claim;
    const local = activeClaim || owner === 'browser' ? null : readKeptReview(sessionSlug, 'browser', now, current);
    if (current && local && local.since === returning.since && fitsLink(local)) {
      return { ...local, copied: true };
    }
    const kept = activeClaim
      ? null
      : readKeptReview(sessionSlug, owner, now, current) || (local?.copied ? local : null);
    if (kept && (changedAccount || fitsLink(kept))) return kept;
    // A phone may be shared: a new interview from a link or a code ends the one kept signed out on it.
    if (!changedAccount && owner === 'browser' && (claim || prefillPacket)) clearKeptReview(sessionSlug, 'browser');
    return null;
  };
  const [keptReview, setKeptReview] = useState<RestoredReview | null>(readKept);
  // A link's drafts can arrive after the kept review was read (a #prefillz= link unpacks after the page opens):
  // a different link then replaces the kept review whole, from this render on, never merged into it.
  const restored = keptReview && fitsLink(keptReview) ? keptReview : null;
  // One kept signed out may be someone else's, so nothing of it shows until they choose to continue it.
  const [continued, setContinued] = useState<RestoredReview | null>(null);
  const unconfirmed = restored?.owner === 'browser' && continued !== restored;
  const alternative = useMemo(
    () => (unconfirmed && afterGoogle ? readKeptReview(sessionSlug, owner) : null),
    [unconfirmed, afterGoogle, owner, sessionSlug],
  );
  // Only the exact review that opened Google for Submit can skip the choice
  // of draft. Consume that request on the first opening, including on failure.
  const contextToken = props.submitContextToken || sessionSlug;
  const resumeSubmit =
    unconfirmed &&
    afterGoogle &&
    !alternative &&
    restored.version &&
    restored.since === returning.since &&
    Date.now() - returning.started < WAIT_MS &&
    returning.submit === reviewSubmitSignature(contextToken, restored.version)
      ? contextToken
      : '';
  const askFirst = unconfirmed && !resumeSubmit;
  useEffect(() => {
    if (!resumeSubmit || !isOpen || mode !== 'interview') return;
    setContinued(restored);
    setReturning(null);
  }, [resumeSubmit, isOpen, mode, restored]);
  const continueReview = () => {
    // The offer may have sat open past the guest limit or been replaced in another tab.
    const current = readKept();
    setKeptReview(current);
    if (current?.owner === 'browser' && current.since === restored?.since) setContinued(current);
  };
  const chooseAccountDraft = () => {
    clearKeptReview(sessionSlug, 'browser');
    setKeptReview(alternative);
  };
  // Whose key holds the review on screen, which the panel updates as it keeps it.
  const keptForRef = useRef('');
  const previousOwner = useRef(owner);
  // App navigation unmounts the dialog without pagehide. Flush here, since
  // replacing just the inner panel can mean an intentional discard or new link.
  const flushOnExit = useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => () => flushOnExit.current?.(), []);
  React.useLayoutEffect(() => {
    // One kept for another account is never left on screen; it stays kept for them. Signing in keeps your own.
    const holder = keptForRef.current || keptReview?.owner || previousOwner.current;
    const changedAccount = previousOwner.current !== owner && previousOwner.current !== 'browser';
    previousOwner.current = owner;
    // Signing in before choosing leaves the signed-out one unshown, and looks for the account's own.
    if (!changedAccount && (afterGoogle || (askFirst && owner !== 'browser'))) setKeptReview(readKept());
    else if (changedAccount || (holder && holder !== owner && holder !== 'browser')) {
      flushOnExit.current = null;
      keptForRef.current = '';
      setHasUnsavedReview(false);
      setConfirmDiscard(null);
      setGroupsUnjoined(false);
      setContinued(null);
      // The page may still hold the previous person's link or code.
      setDiscardedPrefill(props.prefillPacket || null);
      setDiscardedClaim(props.claim || null);
      setReturning(null);
      setKeptReview(readKept(true));
      setInterviewVersion((version) => version + 1);
    } else if (!interviewUnfinished) {
      // A submission clears storage. A fresh opening must not revive the old in-memory copy.
      setKeptReview(readKept());
    }
    // Re-read on a fresh opening or a change of identity, never during live edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, sessionSlug, afterGoogle, props.openCount]);
  // A code scanned, or a link with other evidence opened, starts a new interview, which ends the kept one.
  useEffect(() => {
    if (keptReview && !restored) {
      // Dropped whole, from this browser too, so a visit without the link doesn't bring it back.
      clearKeptReview(sessionSlug, keptReview.owner);
      setKeptReview(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claim, prefillPacket]);
  const reviewPacket = prefillPacket || restored?.review.packet || null;
  // Closing retains this review, but importing different evidence starts a new
  // review. Equivalent packet objects must not erase the participant's edits.
  const prefillIdentity = useMemo(() => JSON.stringify(reviewPacket), [reviewPacket]);
  const onInterviewProgressChange = props.onInterviewProgressChange;
  useEffect(() => {
    onInterviewProgressChange?.(interviewUnfinished);
  }, [interviewUnfinished, onInterviewProgressChange]);
  const groupCloseRef = useRef<(() => Promise<void>) | null>(null);
  // Capturing, or finishing a close: a tap outside or Escape must not end a recording (the header close button
  // still stops and saves it), and Back waits.
  const [groupBusy, setGroupBusy] = useState(false);
  // The header spot Group Conversation puts its + in, once the header has rendered.
  const [headerActions, setHeaderActions] = useState<HTMLSpanElement | null>(null);
  // A code opened in a tab that's recording waits until the recording has stopped and finished.
  const scanning = (scanRequested || !!props.claimFrame) && !groupBusy;
  const stopScanning = () => {
    setScanRequested(false);
    props.onClaimFrameDone?.();
  };
  const requestClose = () => {
    if (mode === 'recordGroup' && groupCloseRef.current) void groupCloseRef.current();
    else onClose();
  };
  // Leaving the interview drops what fed it, so choosing Interview again starts afresh.
  const leaveInterview = () => {
    flushOnExit.current = null;
    clearKeptReview(sessionSlug, owner);
    if (keptForRef.current) clearKeptReview(sessionSlug, keptForRef.current);
    // A copied review discarded while signed in, before it was continued, is held for this browser.
    if (keptReview?.copied) clearKeptReview(sessionSlug, keptReview.owner);
    keptForRef.current = '';
    setKeptReview(null);
    setHasUnsavedReview(false);
    setGroupsUnjoined(false);
    setDiscardedPrefill(props.prefillPacket || null);
    setDiscardedClaim(props.claim || null);
    setInterviewVersion((version) => version + 1);
  };
  // Back to the two choices. Group Conversation first finishes its recording and uploads, as closing does,
  // and an interview with unsaved work asks first, as Discard does.
  const backAfterGroupClose = useRef(false);
  const backToChoices = () => {
    setBackFrom(mode);
    onSelectMode(null);
  };
  const goBack = () => {
    if (mode === 'recordGroup' && groupCloseRef.current) {
      // A second Back while the first finishes would otherwise turn it into a close.
      if (backAfterGroupClose.current) return;
      backAfterGroupClose.current = true;
      void groupCloseRef.current().finally(() => {
        backAfterGroupClose.current = false;
      });
    } else if (mode === 'interview' && interviewUnfinished) setConfirmDiscard('back');
    else {
      if (mode === 'interview') leaveInterview();
      backToChoices();
    }
  };
  // The prompt to have your own AI draft your answers, on the choices and on Interview.
  const prefillCard = (
    <SessionVoicePrefillCard
      questionPool={questionPool}
      existingResponseSlice={props.existingResponseSlice}
      sessionSlug={props.sessionSlug}
      sessionConfig={props.sessionConfig}
      context={props.context}
      workerUrl={props.workerUrl}
    />
  );
  const { questionOrder } = normalizeInterviewSettings(props.sessionConfig?.interviewMode);
  const questions = useMemo(
    () => normalizeInterviewQuestions(orderInterviewQuestionPool(questionPool, questionOrder)),
    [questionPool, questionOrder],
  );
  const title =
    mode === 'interview' ? tr('Interview') : mode === 'recordGroup' ? tr('Group Conversation') : tr('Voice mode');
  return (
    <>
      <Modal
        isOpen={isOpen}
        unmountOnClose={mode !== 'interview'}
        toggle={requestClose}
        backdrop={groupBusy ? 'static' : true}
        keyboard={!groupBusy}
        size="lg"
        centered
        labelledBy="ce-session-voice-mode-title"
        returnFocusAfterClose
        contentClassName={styles.sessionVoiceModeModal}
        data-testid={E2E_TESTIDS.SESSION_VOICE_MODE_MODAL}
      >
        {isOpen ? <div id={VOICE_DIALOG_NOTICE_SLOT_ID} /> : null}
        {mode === 'interview' ? (
          <VoiceModeBackContext.Provider value={goBack}>
            {askFirst ? (
              <>
                <ModalHeader toggle={requestClose}>
                  <span className={styles.sessionInterviewHeader}>
                    <SessionVoiceModeBackButton id="ce-interview-back" onBack={backToChoices} />
                    <span id="ce-session-voice-mode-title">{tr('Interview')}</span>
                  </span>
                </ModalHeader>
                <ModalBody>
                  <p>
                    {alternative
                      ? tr('You have two interview drafts. Choose one to keep. The other will be discarded.')
                      : tr('This device has an unsubmitted interview review.')}
                  </p>
                  <div className={styles.sessionInterviewActions}>
                    <Button color="primary" onClick={continueReview}>
                      {alternative ? tr('Keep this tab’s draft') : tr('Continue it')}
                    </Button>
                    <Button
                      color="secondary"
                      outline
                      className={styles.sessionInterviewKeptDiscard}
                      onClick={alternative ? chooseAccountDraft : leaveInterview}
                    >
                      {alternative ? tr('Keep account draft') : tr('Discard and start fresh')}
                    </Button>
                  </div>
                </ModalBody>
              </>
            ) : (
              <>
                <VoiceModeUnjoinedGroupsContext.Provider value={setGroupsUnjoined}>
                  <KeptInterviewReviewContext.Provider
                    value={{
                      sessionSlug,
                      scope,
                      owner,
                      restored,
                      resumeSubmit,
                      invitation: returning?.invitation,
                      keptFor: keptForRef,
                      flushOnExit,
                    }}
                  >
                    <SessionInterviewPanel
                      key={`${interviewKey}:${prefillIdentity}:${restored ? 'kept' : ''}`}
                      {...props}
                      prefillPacket={reviewPacket}
                      claim={claim}
                      onClose={requestClose}
                      questions={questions}
                      onSubmitResponses={props.onSubmitResponses}
                      onReviewStateChange={setHasUnsavedReview}
                      onRequestDiscard={() => setConfirmDiscard('close')}
                    />
                  </KeptInterviewReviewContext.Provider>
                </VoiceModeUnjoinedGroupsContext.Provider>
                {/* Until the interview has begun. */}
                {begunFor !== interviewKey && !hasUnsavedReview && !reviewPacket && !claim ? (
                  <ModalBody className={styles.sessionInterviewPrefill}>{prefillCard}</ModalBody>
                ) : null}
              </>
            )}
          </VoiceModeBackContext.Provider>
        ) : (
          <>
            <ModalHeader toggle={requestClose}>
              <span className={styles.sessionVoiceModeTitle}>
                <span className={styles.sessionRecordingHeading}>
                  {mode === 'recordGroup' ? (
                    <SessionVoiceModeBackButton id="ce-group-back" onBack={goBack} disabled={groupBusy} />
                  ) : null}
                  {/* The dialog takes its name from the title alone, not the icons beside it. */}
                  <span id="ce-session-voice-mode-title">{title}</span>
                  {mode === 'recordGroup' ? <SessionRecordingHelp /> : null}
                  {!mode ? <SessionVoiceModeHelp /> : null}
                </span>
                <span className={styles.sessionVoiceModeActions}>
                  {/* Group Conversation's + for audio and transcripts goes here. */}
                  {mode === 'recordGroup' ? (
                    <span ref={setHeaderActions} className={styles.sessionVoiceModeSlot} />
                  ) : null}
                  {props.onClaim ? (
                    <>
                      <button
                        type="button"
                        id="ce-session-claim-scan"
                        className={styles.sessionInterviewHeaderButton}
                        data-ce-control-appearance="frameless"
                        aria-label={tr('Scan code')}
                        disabled={groupBusy}
                        data-testid={E2E_TESTIDS.SESSION_CLAIM_SCAN}
                        onClick={() => setScanRequested(true)}
                      >
                        <FontAwesomeIcon icon={faQrcode} />
                      </button>
                      <UncontrolledTooltip target="ce-session-claim-scan" trigger="hover focus">
                        {tr('Scan code')}
                      </UncontrolledTooltip>
                    </>
                  ) : null}
                </span>
              </span>
            </ModalHeader>
            <ModalBody>
              {!mode ? (
                <SessionVoiceModeChooser onSelectMode={onSelectMode} focusMode={backFrom}>
                  {prefillCard}
                </SessionVoiceModeChooser>
              ) : (
                <SessionListeningPanel
                  {...props}
                  panelMode="recordGroup"
                  embeddedInModal
                  onClose={() => (backAfterGroupClose.current ? backToChoices() : onClose())}
                  closeActionRef={groupCloseRef}
                  onBusyChange={setGroupBusy}
                  headerActionsSlot={headerActions}
                />
              )}
            </ModalBody>
          </>
        )}
      </Modal>
      {isOpen && scanning ? (
        <Modal isOpen toggle={stopScanning} centered contentClassName={styles.sessionVoiceModeModal}>
          <ModalHeader toggle={stopScanning}>{tr('Scan your code')}</ModalHeader>
          <ModalBody>
            <SessionTranscriptClaimScanner
              sessionSlug={props.sessionSlug || ''}
              firstFrame={props.claimFrame}
              onCancel={stopScanning}
              onClaim={(scanned) => {
                stopScanning();
                // A recording left in this dialog finishes as closing it would, before the interview takes over.
                void Promise.resolve(groupCloseRef.current?.()).finally(() => props.onClaim?.(scanned));
              }}
            />
          </ModalBody>
        </Modal>
      ) : null}
      {(kept.waiting > 0 || kept.unsaved) && !keptDismissed ? (
        <div style={KEPT_AUDIO_NOTICE_POSITION}>
          <aside className={styles.sessionListeningPanel} aria-label={tr('Kept recording audio')}>
            <span className={styles.sessionRecordingOption}>
              <span role="status">{kept.unsaved ? UNSAVED_NOTICE : tr('Saved audio is waiting to upload.')}</span>
              <button
                type="button"
                id={keptHelpId}
                className={styles.sessionListeningTranscriptButton}
                aria-label={tr('About kept recording audio')}
                aria-describedby={`${keptHelpId}-about`}
              >
                <FontAwesomeIcon icon={faQuestionCircle} />
              </button>
              <span id={`${keptHelpId}-about`} hidden>
                {kept.unsaved ? UNSAVED_HELP : KEPT_AUDIO_HELP}
              </span>
              <UncontrolledTooltip target={keptHelpId} trigger="hover focus" autohide={false}>
                {kept.unsaved ? UNSAVED_HELP : KEPT_AUDIO_HELP}
              </UncontrolledTooltip>
            </span>
            <span className={styles.sessionRecordingOption}>
              <Button
                type="button"
                className={styles.sessionListeningGenerate}
                onClick={() => onSelectMode('recordGroup')}
              >
                {tr('Reopen recording')}
              </Button>
              <button
                type="button"
                className={styles.sessionListeningTranscriptButton}
                onClick={() => setKeptDismissed(true)}
              >
                {tr('Dismiss')}
              </button>
            </span>
          </aside>
        </div>
      ) : null}
      <CEConfirmDialog
        isOpen={isOpen && confirmDiscard !== null}
        title={tr('Discard this interview?')}
        body={
          groupsUnjoined
            ? tr(
                'Your transcript, imported prefill, and unsaved review edits will be lost. Responses you’ve already submitted are kept. Ticked groups that haven’t joined won’t be, though a join under way still finishes.',
              )
            : tr(
                'Your transcript, imported prefill, and unsaved review edits will be lost. Responses you’ve already submitted are kept.',
              )
        }
        confirmLabel={tr('Discard interview')}
        cancelLabel={tr('Keep reviewing')}
        danger
        onCancel={() => setConfirmDiscard(null)}
        onConfirm={() => {
          const next = confirmDiscard;
          setConfirmDiscard(null);
          leaveInterview();
          if (next === 'back') backToChoices();
          else onClose();
        }}
        testId="ce-interview-discard"
      />
    </>
  );
}
