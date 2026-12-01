import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown } from '@fortawesome/free-solid-svg-icons';
import styles from './SurveyTool.module.scss';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { tr, trPlural } from '../../utilities/i18n/translate';

type SessionInterviewTranscriptDisclosureProps = {
  showTranscript: boolean;
  transcript: string;
  onToggleTranscript: () => void;
  variant?: 'card' | 'compact';
};

export default function SessionInterviewTranscriptDisclosure({
  showTranscript,
  transcript,
  onToggleTranscript,
  variant = 'card',
}: SessionInterviewTranscriptDisclosureProps) {
  const wordCount = transcript.trim().split(/\s+/).length;
  const compact = variant === 'compact';
  return (
    <section
      className={[
        styles.sessionInterviewTranscriptDisclosure,
        compact ? styles.sessionInterviewTranscriptDisclosureCompact : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <button
        type="button"
        className={styles.sessionInterviewTranscriptToggle}
        onClick={onToggleTranscript}
        aria-expanded={showTranscript}
        aria-controls="ce-session-interview-transcript-content"
        aria-label={
          compact
            ? trPlural(wordCount, 'Transcript {count} words', 'Transcript {count} words', { count: wordCount })
            : undefined
        }
        data-testid={E2E_TESTIDS.SESSION_INTERVIEW_TRANSCRIPT_TOGGLE}
      >
        <FontAwesomeIcon
          icon={faCaretDown}
          className={`${styles.sessionInterviewTranscriptCaret} ${
            showTranscript ? '' : styles.sessionInterviewTranscriptCaretCollapsed
          }`}
        />
        <strong>{tr('Transcript')}</strong>
        {compact ? <span aria-hidden="true">·</span> : null}
        <span>{trPlural(wordCount, '{count} words', '{count} words', { count: wordCount })}</span>
      </button>
    </section>
  );
}
