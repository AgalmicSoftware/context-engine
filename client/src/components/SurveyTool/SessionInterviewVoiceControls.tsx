import React from 'react';
import type { RecorderState } from './useSessionInterviewRecorder';
import { Button, Input, UncontrolledTooltip } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircle, faMicrophone, faPause, faPlay, faSpinner, faStop, faTrash } from '@fortawesome/free-solid-svg-icons';
import styles from './SurveyTool.module.scss';
import SessionInterviewTranscriptDisclosure from './SessionInterviewTranscriptDisclosure';
import { formatSessionRecordingElapsed, SessionListeningWaveform } from './SessionListeningPanel';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { tr } from '../../utilities/i18n/translate';

// What Discard does, for its tooltip and for screen readers, which don't get the tooltip.
const DISCARD_EXPLANATION = tr(
  'Clears the transcript, imported AI drafts and unsaved edits, then closes. Responses you’ve submitted are kept.',
);

type ImportedResponderContextProps = {
  expanded: boolean;
  value: string;
  disabled: boolean;
  onExpandedChange: (value: boolean) => void;
  onChange: (value: string) => void;
};

export function ImportedResponderContextEditor({
  expanded,
  value,
  disabled,
  onExpandedChange,
  onChange,
}: ImportedResponderContextProps) {
  return (
    <details
      className={styles.sessionInterviewContext}
      open={expanded}
      onToggle={(event) => onExpandedChange(event.currentTarget.open)}
    >
      <summary>{tr('Imported responder context')}</summary>
      <Input
        id="ce-interview-context"
        aria-label={tr('Imported responder context details')}
        type="textarea"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={styles.sessionInterviewContextInput}
        data-testid={E2E_TESTIDS.SESSION_INTERVIEW_CONTEXT}
      />
    </details>
  );
}

type SessionInterviewVoiceControlsProps = {
  recordingState: RecorderState;
  wakeLockHeld?: boolean;
  startLabel: string;
  startDisabled: boolean;
  hasTranscript: boolean;
  showTranscript: boolean;
  transcript: string;
  mediaStreamRef: React.MutableRefObject<MediaStream | null>;
  recordingElapsedSeconds: number;
  stopControlRef: React.RefObject<HTMLButtonElement>;
  canGenerateDrafts: boolean;
  onStartInterview: () => void;
  onEndInterview: () => void;
  onPause: () => void;
  onResume: () => void;
  onToggleTranscript: () => void;
  onGenerateDrafts: () => void;
  // Shown under the microphone while there's an interview to discard.
  onDiscard?: () => void;
  discardDisabled?: boolean;
};

export function SessionInterviewVoiceControls({
  recordingState,
  wakeLockHeld,
  startLabel,
  startDisabled,
  hasTranscript,
  showTranscript,
  transcript,
  mediaStreamRef,
  recordingElapsedSeconds,
  stopControlRef,
  canGenerateDrafts,
  onStartInterview,
  onEndInterview,
  onPause,
  onResume,
  onToggleTranscript,
  onGenerateDrafts,
  onDiscard,
  discardDisabled,
}: SessionInterviewVoiceControlsProps) {
  const isStarting = recordingState === 'starting';
  const isRecorderSessionActive = recordingState !== 'idle' && !isStarting;
  const isPaused = recordingState === 'paused';
  const isReconnecting = recordingState === 'reconnecting';
  const isStopping = recordingState === 'stopping';
  return (
    <div className={styles.sessionInterviewActions}>
      {isRecorderSessionActive && !wakeLockHeld ? (
        <div className={styles.sessionRecordingWakeNotice}>{tr('Keep this screen on.')}</div>
      ) : null}
      {!isRecorderSessionActive ? (
        <div className={styles.sessionInterviewPrimaryAction}>
          <Button
            color="link"
            className={styles.sessionInterviewMicrophone}
            aria-label={startLabel}
            onClick={onStartInterview}
            disabled={startDisabled}
            data-testid={E2E_TESTIDS.SESSION_INTERVIEW_START}
          >
            <span className={styles.sessionInterviewActionCircle} aria-hidden="true">
              <FontAwesomeIcon icon={isStarting ? faSpinner : faMicrophone} spin={isStarting} />
            </span>
            <span>{startLabel}</span>
          </Button>
          {onDiscard || hasTranscript ? (
            // One row under the microphone: Discard on the left, away from a right thumb; the transcript right.
            <div className={styles.sessionInterviewMicRow}>
              {onDiscard ? (
                <>
                  <button
                    type="button"
                    id="ce-interview-discard-button"
                    className={styles.sessionInterviewDiscard}
                    data-ce-control-appearance="frameless"
                    onClick={onDiscard}
                    disabled={discardDisabled}
                    aria-label={tr('Discard interview')}
                    aria-describedby="ce-interview-discard-explanation"
                  >
                    <FontAwesomeIcon icon={faTrash} aria-hidden="true" />
                    <span aria-hidden="true">{tr('Discard')}</span>
                    <span id="ce-interview-discard-explanation" className={styles.sessionListeningSrOnly}>
                      {DISCARD_EXPLANATION}
                    </span>
                  </button>
                  {/* Hover only: focus returns here after the confirmation, which would reopen it. */}
                  <UncontrolledTooltip
                    target="ce-interview-discard-button"
                    placement="top"
                    trigger="hover"
                    autohide={false}
                  >
                    {tr('Discard interview: {explanation}', { explanation: DISCARD_EXPLANATION })}
                  </UncontrolledTooltip>
                </>
              ) : null}
              {hasTranscript ? (
                <SessionInterviewTranscriptDisclosure
                  variant="compact"
                  showTranscript={showTranscript}
                  transcript={transcript}
                  onToggleTranscript={onToggleTranscript}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className={styles.sessionListeningActiveRecorder}>
          <div className={styles.sessionListeningWaveformShell}>
            <SessionListeningWaveform
              streamRef={mediaStreamRef}
              isActive={isRecorderSessionActive}
              isPaused={isPaused || isReconnecting || isStopping}
            />
            <div className={styles.sessionListeningWaveformTimer}>
              <FontAwesomeIcon
                icon={isStopping ? faSpinner : faCircle}
                spin={isStopping}
                className={
                  isPaused || isReconnecting ? styles.sessionListeningTimerDotPaused : styles.sessionListeningTimerDot
                }
              />
              <span>
                {isStopping
                  ? tr('Ending')
                  : isReconnecting
                    ? tr('Connecting…')
                    : isPaused
                      ? tr('Paused')
                      : tr('Listening')}
              </span>
              <span>{formatSessionRecordingElapsed(recordingElapsedSeconds)}</span>
            </div>
          </div>
          <div
            className={styles.sessionListeningButtonColumn}
            role="group"
            aria-label={tr('Interview recording controls')}
          >
            <button
              type="button"
              ref={stopControlRef}
              className={[styles.sessionListeningAudioButton, styles.sessionListeningStopButton].join(' ')}
              onClick={onEndInterview}
              disabled={isStopping}
              aria-label={isStopping ? tr('Stopping interview') : tr('Stop interview')}
              title={isStopping ? tr('Stopping interview') : tr('Stop interview and generate drafts')}
              data-testid={E2E_TESTIDS.SESSION_INTERVIEW_STOP}
            >
              <FontAwesomeIcon icon={isStopping ? faSpinner : faStop} spin={isStopping} />
              <span className={styles.sessionListeningSrOnly}>{isStopping ? tr('Stopping') : tr('Stop')}</span>
            </button>
            <button
              type="button"
              className={styles.sessionListeningAudioButton}
              onClick={isPaused ? onResume : onPause}
              disabled={isStopping}
              aria-label={isPaused ? tr('Resume interview') : tr('Pause interview')}
              title={isPaused ? tr('Resume interview') : tr('Pause interview')}
            >
              <FontAwesomeIcon icon={isPaused ? faPlay : faPause} />
              <span className={styles.sessionListeningSrOnly}>{isPaused ? tr('Resume') : tr('Pause')}</span>
            </button>
          </div>
        </div>
      )}
      {canGenerateDrafts ? (
        <Button outline onClick={onGenerateDrafts} data-testid={E2E_TESTIDS.SESSION_INTERVIEW_GENERATE}>
          {tr('Generate response drafts')}
        </Button>
      ) : null}
    </div>
  );
}
