import { useLayoutEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClipboard } from '@fortawesome/free-solid-svg-icons';
import { Input } from 'reactstrap';
import { adminArweavePort } from '../../domains/storage/adminArweavePorts.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import styles from '../Admin/AdminPage.module.scss';
import { tr } from '../../utilities/i18n/translate';
import { trRich } from '../../utilities/i18n/translateRich';

type SponsorHandoffResultProps = {
  shareKey: string;
  shareTxId: string;
  shareUrl: string;
  /** Resolves false when nothing was copied. */
  onCopy: (value: unknown, successLabel: string) => Promise<boolean>;
};

const resolveShareTxUrl = (shareTxId: string): string => {
  if (!shareTxId) return '';
  const normalized = adminArweavePort.normalizeArweaveUrl(shareTxId);
  return normalized === shareTxId ? `https://ar-io.dev/${shareTxId}` : normalized;
};

const CopyButton = ({ ariaLabel, onClick, title }: { ariaLabel: string; onClick: () => unknown; title: string }) => (
  <button
    type="button"
    className={`${styles.heroCardInputActionButton} ${styles.heroCardInputIconButton}`}
    onClick={onClick}
    title={title}
    aria-label={ariaLabel}
  >
    <FontAwesomeIcon icon={faClipboard} />
  </button>
);

export const SponsorHandoffResult = ({ shareKey, shareTxId, shareUrl, onCopy }: SponsorHandoffResultProps) => {
  // A masked key can't be copied by hand, so a refused copy shows it, selected; a new key starts masked.
  const [shownKey, setShownKey] = useState('');
  const keyShown = Boolean(shareKey) && shownKey === shareKey;
  const keyRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!keyShown) return;
    keyRef.current?.focus();
    keyRef.current?.select();
  }, [keyShown]);
  if (!shareUrl) return null;
  const shareTxUrl = resolveShareTxUrl(shareTxId);
  return (
    <>
      <div className={styles.heroCardInputShell}>
        <Input
          value={shareUrl}
          readOnly
          className={styles.heroCardInput}
          aria-label={tr('Sponsored share URL')}
          data-testid={E2E_TESTIDS.SPONSOR_SHARE_URL}
        />
        <div className={styles.heroCardInputActions}>
          <CopyButton
            onClick={() => onCopy(shareUrl, tr('Copied sponsored URL'))}
            title={tr('Copy sponsored URL')}
            ariaLabel={tr('Copy sponsored URL')}
          />
        </div>
      </div>
      <div className={styles.heroCardInputShell}>
        <Input
          innerRef={keyRef}
          value={shareKey}
          type={keyShown ? 'text' : 'password'}
          readOnly
          autoComplete="off"
          className={styles.heroCardInput}
          aria-label={tr('Sponsored decryption key')}
          data-testid={E2E_TESTIDS.SPONSOR_SHARE_KEY}
        />
        <div className={styles.heroCardInputActions}>
          <CopyButton
            onClick={async () => {
              if (!(await onCopy(shareKey, tr('Copied sponsored decryption key')))) setShownKey(shareKey);
            }}
            title={tr('Copy sponsored decryption key')}
            ariaLabel={tr('Copy sponsored decryption key')}
          />
        </div>
      </div>
      <div className={styles.panelHint}>
        {tr('Send this key through a separate channel. The recipient enters it after opening the sponsored URL.')}
      </div>
      {shareTxId ? (
        <div className={styles.statusNote} data-testid={E2E_TESTIDS.SPONSOR_TX_ID}>
          {trRich('Arweave tx: {txLink}', {
            txLink: (
              <a href={shareTxUrl} target="_blank" rel="noreferrer">
                {shareTxId}
              </a>
            ),
          })}
        </div>
      ) : null}
    </>
  );
};
