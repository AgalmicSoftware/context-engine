import React from 'react';
import { Button } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faLock, faSpinner } from '@fortawesome/free-solid-svg-icons';

import styles from './SurveyResults.module.scss';
import { t } from '../../utilities/ui/terminology.js';
import { tr, trPlural } from '../../utilities/i18n/translate';

type LockedGateDetail = {
  address: string;
  href: string;
  label: React.ReactNode;
};

type LockedResponsesModel = {
  gateDetails?: LockedGateDetail[];
  hasGenericGateMessage?: boolean;
  lockedCount?: number;
};

export const SurveyResultsLockedResponsesToggle = ({
  isOpen = false,
  lockedModel = null,
  onToggleDetails,
}: {
  isOpen?: boolean;
  lockedModel?: LockedResponsesModel | null;
  onToggleDetails?: () => void;
}): React.ReactNode => {
  const lockedCount = Number(lockedModel?.lockedCount || 0);
  if (lockedCount <= 0) return null;

  const count = { count: lockedCount };
  const lockedLabel = trPlural(lockedCount, '{count} locked response', '{count} locked responses', count);

  return (
    <button
      type="button"
      className={[styles.lockedSummaryToggle, isOpen ? styles.lockedSummaryToggleOpen : ''].filter(Boolean).join(' ')}
      onClick={onToggleDetails}
      aria-expanded={isOpen}
      aria-controls="ce-results-locked-details"
      aria-label={
        isOpen
          ? trPlural(lockedCount, 'Hide {count} locked response', 'Hide {count} locked responses', count)
          : trPlural(lockedCount, 'Show {count} locked response', 'Show {count} locked responses', count)
      }
      title={lockedLabel}
      data-testid="ce-results-locked-toggle"
    >
      <span className={styles.lockedSummaryCount}>{lockedCount}</span>
      <FontAwesomeIcon icon={faLock} className={styles.lockedSummaryIcon} />
    </button>
  );
};

// Answers this visitor can't read until they log in: not a failure, and not a real count of zero.
export const SurveyResultsLoginPrompt = ({ onLogin }: { onLogin?: () => void }): React.ReactElement => (
  <div className={styles.lockedBanner} role="status">
    <div className={styles.lockedBannerTop}>
      <p className={styles.lockedBannerSubtext}>{tr('Log in to see your answers.')}</p>
      <Button type="button" className={styles.exportToggleButton} onClick={onLogin}>
        {tr('Log in')}
      </Button>
    </div>
  </div>
);

export const SurveyResultsLockedResponsesBanner = ({
  decrypting = false,
  isOpen = false,
  lockedModel = null,
  onDecrypt,
}: {
  decrypting?: boolean;
  isOpen?: boolean;
  lockedModel?: LockedResponsesModel | null;
  onDecrypt?: () => void;
}): React.ReactNode => {
  const lockedCount = Number(lockedModel?.lockedCount || 0);
  if (lockedCount <= 0) return null;

  const gateDetails = Array.isArray(lockedModel?.gateDetails) ? lockedModel.gateDetails : [];
  if (!isOpen) return null;

  return (
    <div id="ce-results-locked-details" className={styles.lockedBanner} data-testid="ce-results-locked-banner">
      <div className={styles.lockedBannerTop}>
        <div className={styles.lockedBannerCopy}>
          <div className={styles.lockedBannerTitleRow}>
            <FontAwesomeIcon icon={faLock} className={styles.lockedBannerIcon} />
            <h3 className={styles.lockedBannerHeadline}>
              {trPlural(lockedCount, '{count} Locked Responses', '{count} Locked Responses', { count: lockedCount })}
            </h3>
          </div>
          <p className={styles.lockedBannerSubtext}>{tr('Encrypted responses are present in this result set.')}</p>
        </div>
        <Button
          type="button"
          className={styles.lockedBannerDecryptButton}
          onClick={onDecrypt}
          data-testid="ce-results-decrypt-btn"
          disabled={decrypting}
        >
          {decrypting && <FontAwesomeIcon icon={faSpinner} spin className={styles.lockedBannerButtonSpinner} />}
          {tr('Decrypt')}
        </Button>
      </div>

      <div className={styles.lockedBannerDetails}>
        {gateDetails.length > 0 && (
          <>
            <p className={styles.lockedBannerGateIntro}>
              {trPlural(gateDetails.length, 'Required {sbt} for decryption', 'Required {sbts} for decryption', {
                sbt: t('sbt'),
                sbts: t('sbts'),
              })}
            </p>
            <div className={styles.lockedBannerGateList}>
              {gateDetails.map((detail) => (
                <a
                  key={detail.address}
                  href={detail.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.lockedBannerGateLink}
                >
                  {detail.label}
                </a>
              ))}
            </div>
          </>
        )}
        {lockedModel?.hasGenericGateMessage && gateDetails.length === 0 && (
          <p className={styles.lockedBannerGenericMessage}>
            {tr('Locked responses require an eligible {sbt}. Connect an eligible {wallet} to decrypt.', {
              sbt: t('sbtLower'),
              wallet: t('walletLower'),
            })}
          </p>
        )}
      </div>
    </div>
  );
};
