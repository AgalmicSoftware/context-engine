import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck } from '@fortawesome/free-solid-svg-icons';

import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

type SetupSlugPreviewProps = {
  slug: string;
  /** useSessionSlugState's check: idle, checking, taken, available or error. */
  availability?: string;
  error?: string;
};

const origin = () => (typeof window === 'undefined' ? '' : window.location.origin);

// The link the name makes. It is fixed once the session is published.
const SetupSlugPreview = ({
  slug,
  availability = '',
  error = '',
}: SetupSlugPreviewProps): React.ReactElement | null => {
  if (!slug) return null;
  return (
    <div>
      <p className={styles.hint}>
        {tr('Link:')}{' '}
        <span className={styles.readOnlyValue} data-testid={E2E_TESTIDS.WIZARD_SLUG}>
          {/* i18n-ignore: the session's address */}
          {`${origin()}/session/${slug}`}
        </span>
        <span role="status">
          {!error && availability === 'available' ? (
            <FontAwesomeIcon
              icon={faCheck}
              className={styles.linkAvailable}
              role="img"
              aria-hidden={false}
              aria-label={tr('Available')}
              data-testid={E2E_TESTIDS.WIZARD_SLUG_AVAILABLE}
            />
          ) : null}
        </span>
      </p>
      {error ? <p className={styles.errorText}>{error}</p> : null}
      {!error && availability === 'taken' ? (
        <p className={styles.errorText} data-testid={E2E_TESTIDS.WIZARD_SLUG_TAKEN}>
          {tr('That link is taken. Change the name.')}
        </p>
      ) : null}
    </div>
  );
};

export default SetupSlugPreview;
