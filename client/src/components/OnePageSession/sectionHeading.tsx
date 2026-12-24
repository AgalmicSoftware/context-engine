import type { ReactNode } from 'react';

import styles from './OnePageSession.module.scss';

/** A section's title. One that opens and closes is a button; its click reaches the heading's own handler. */
export const renderSectionHeading = (title: ReactNode, subtitle?: ReactNode, expanded?: boolean) => {
  const text = (
    <>
      <span className={styles.sectionHeaderTitle}>{title}</span>
      {subtitle ? <span className={styles.sectionHeaderSubtitle}>{subtitle}</span> : null}
    </>
  );
  return expanded === undefined ? (
    <span className={styles.sectionHeaderText}>{text}</span>
  ) : (
    <button
      type="button"
      className={`${styles.sectionHeaderText} ${styles.sectionHeaderButton}`}
      aria-expanded={expanded}
      data-ce-control-appearance="frameless"
    >
      {text}
    </button>
  );
};
