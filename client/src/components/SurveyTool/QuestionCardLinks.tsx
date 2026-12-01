import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBookmark, faExpand, faExternalLinkAlt, faSpinner } from '@fortawesome/free-solid-svg-icons';
import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';

type QuestionCardLinksProps = {
  showResponseLookupSpinner?: boolean;
  isQuestionBookmarked?: boolean;
  onBookmarkToggle: () => void;
  arweaveHref?: string;
  questionHref?: string;
};

export const buildQuestionCardBookmarkClassName = ({
  activeClassName = '',
  baseClassName = '',
  bookmarkClassName = '',
  isQuestionBookmarked = false,
}: {
  activeClassName?: unknown;
  baseClassName?: unknown;
  bookmarkClassName?: unknown;
  isQuestionBookmarked?: unknown;
} = {}): string =>
  [
    String(baseClassName || ''),
    String(bookmarkClassName || ''),
    isQuestionBookmarked ? String(activeClassName || '') : '',
  ]
    .filter(Boolean)
    .join(' ');

export const resolveQuestionCardBookmarkIconStyle = (isQuestionBookmarked: unknown = false): React.CSSProperties => ({
  color: isQuestionBookmarked ? 'var(--ce-status-warning)' : 'var(--ce-panel-text)',
});

const QuestionCardLinks = ({
  showResponseLookupSpinner = false,
  isQuestionBookmarked = false,
  onBookmarkToggle,
  arweaveHref = '',
  questionHref = '',
}: QuestionCardLinksProps) => (
  <div className={styles.cardLinksContainer}>
    {showResponseLookupSpinner && (
      <span
        className={styles.cardLinkSpinner}
        title={tr('Checking for existing response...')}
        aria-label={tr('Checking for existing response')}
      >
        <FontAwesomeIcon icon={faSpinner} spin />
      </span>
    )}
    <button
      type="button"
      onClick={onBookmarkToggle}
      className={buildQuestionCardBookmarkClassName({
        activeClassName: styles.fullQuestionBookmarkButtonActive,
        baseClassName: styles.cardLinkButton,
        bookmarkClassName: styles.fullQuestionBookmarkButton,
        isQuestionBookmarked,
      })}
      aria-label={isQuestionBookmarked ? tr('Remove bookmark') : tr('Bookmark question')}
      aria-pressed={isQuestionBookmarked}
      title={isQuestionBookmarked ? tr('Remove Bookmark') : tr('Bookmark Question')}
      data-ce-control-appearance="frameless"
    >
      <FontAwesomeIcon icon={faBookmark} style={resolveQuestionCardBookmarkIconStyle(isQuestionBookmarked)} />
    </button>
    {arweaveHref ? (
      <a
        href={arweaveHref}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.cardLinkButton}
        title={tr('View on Arweave')}
        data-ce-control-appearance="frameless"
      >
        <FontAwesomeIcon icon={faExternalLinkAlt} />
      </a>
    ) : null}
    {questionHref ? (
      <a
        href={questionHref}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.cardLinkButton}
        title={tr('View question page')}
        data-ce-control-appearance="frameless"
      >
        <FontAwesomeIcon icon={faExpand} />
      </a>
    ) : null}
  </div>
);

export default QuestionCardLinks;
