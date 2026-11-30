import { useId } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons';
import { Button, UncontrolledTooltip } from 'reactstrap';
import styles from './SurveyTool.module.scss';
import type { useRollingTranscriptionRecorder } from '../../utilities/audio/useRollingTranscriptionRecorder';
import { displayLocale, tr } from '../../utilities/i18n/translate';

const RENUMBERED_HELP = tr(
  'Some voices could not be matched to earlier speech, so they have new numbers. One person may have two: drag one onto the other under Give each person their part.',
);

type SessionRecordingNoticesProps = {
  recorder: Pick<
    ReturnType<typeof useRollingTranscriptionRecorder>,
    | 'segments'
    | 'labelsUnavailableReason'
    | 'restoreSpeakerLabels'
    | 'hiddenPeriods'
    | 'dismissHiddenPeriods'
    | 'captureNotice'
    | 'microphonePaused'
    | 'backBlocked'
    | 'pageHidden'
    | 'wakeLockHeld'
  >;
  // Recording, paused or stopping; the microphone notices apply only then.
  capturing: boolean;
  labelCheckTimedOut: boolean;
};

// What a recording says about its capture: how speakers are labelled, and what may have paused the microphone.
export function SessionRecordingNotices({ recorder, capturing, labelCheckTimedOut }: SessionRecordingNoticesProps) {
  const renumberedHelpId = `ce-renumbered-help-${useId().replace(/:/g, '')}`;
  const renumberedChunks = recorder.segments
    .filter((segment) => segment.speakersRenumbered)
    .map((segment) => segment.index + 1);
  return (
    <>
      {labelCheckTimedOut ? (
        <div role="status">{tr('Speaker label check timed out. Recording is available with plain transcription.')}</div>
      ) : null}
      {recorder.labelsUnavailableReason ? (
        <div role="status">
          {tr('{reason} Continuing with plain transcription.', { reason: recorder.labelsUnavailableReason })}{' '}
          {recorder.restoreSpeakerLabels ? (
            <Button size="sm" className={styles.sessionRecordingButton} onClick={recorder.restoreSpeakerLabels}>
              {tr('Turn labels back on')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {renumberedChunks.length ? (
        <span className={styles.sessionRecordingOption}>
          <span role="status">{tr('Some people may have two numbers.')}</span>
          <button
            type="button"
            id={renumberedHelpId}
            className={styles.sessionInterviewHeaderButton}
            aria-label={tr('About restarted Person numbers')}
            aria-describedby={`${renumberedHelpId}-about`}
          >
            <FontAwesomeIcon icon={faQuestionCircle} />
          </button>
          <span id={`${renumberedHelpId}-about`} hidden>
            {RENUMBERED_HELP}
          </span>
          <UncontrolledTooltip target={renumberedHelpId} trigger="hover focus" autohide={false}>
            {RENUMBERED_HELP}
          </UncontrolledTooltip>
        </span>
      ) : null}
      {recorder.hiddenPeriods?.length ? (
        <div className={styles.sessionRecordingWakeNotice} role="status">
          {recorder.hiddenPeriods.map((period, index) => (
            <p key={`${period.startedAt}-${index}`}>
              {tr('The page was hidden {start}–{end}; recording may have paused.', {
                start: new Date(period.startedAt).toLocaleTimeString(displayLocale(), {
                  hour: '2-digit',
                  minute: '2-digit',
                  hourCycle: 'h23',
                }),
                end: new Date(period.endedAt).toLocaleTimeString(displayLocale(), {
                  hour: '2-digit',
                  minute: '2-digit',
                  hourCycle: 'h23',
                }),
              })}
            </p>
          ))}
          <Button
            size="sm"
            className={styles.sessionRecordingButton}
            onClick={recorder.dismissHiddenPeriods}
            aria-label={tr('Dismiss hidden-page notice')}
          >
            {tr('Dismiss')}
          </Button>
        </div>
      ) : null}
      {capturing && recorder.captureNotice ? (
        <div className={styles.sessionRecordingWakeNotice} role="status">
          {recorder.captureNotice}
        </div>
      ) : null}
      {capturing && recorder.microphonePaused ? (
        <div className={styles.sessionRecordingWakeNotice} role="status">
          {tr('Microphone paused by the device. Recording resumes when it returns.')}
        </div>
      ) : null}
      {capturing && recorder.backBlocked ? (
        <div className={styles.sessionRecordingWakeNotice} role="status">
          {tr('Still recording. Press Stop before leaving.')}
        </div>
      ) : null}
      {capturing && (recorder.pageHidden || !recorder.wakeLockHeld) ? (
        <div className={styles.sessionRecordingWakeNotice} role="status">
          {recorder.pageHidden
            ? tr(
                'Recording page is hidden. Return to this page; your phone may pause the microphone in the background.',
              )
            : tr('Screen lock is unavailable. Keep this page visible and the screen unlocked.')}
        </div>
      ) : null}
    </>
  );
}
