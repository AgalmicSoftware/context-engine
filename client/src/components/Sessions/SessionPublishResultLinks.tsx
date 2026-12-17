import React, { useEffect, useState } from 'react';
import { registerSessionLink, type DirectoryIdentity } from '../../utilities/session/sessionDirectory';
import { Button } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy } from '@fortawesome/free-solid-svg-icons';

import { copyText } from '../../utilities/ui/copyText';
import styles from './SessionWizard.module.scss';
import SessionJoinPanel from './SessionJoinPanel';
import type { SessionWizardPublishMetadataDisplayState } from './sessionWizardPublishReadiness';
import type { PublishedPendingSbtLink } from './sessionWizardPublishLinks';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { tr } from '../../utilities/i18n/translate';

type RegisterTxEntry = {
  hash: string;
  action: string;
};

type SessionPublishResultLinksProps = {
  questionsPending?: boolean;
  directory?: DirectoryIdentity | null;
  adminUrl: string;
  adminUrlStatus: string;
  onCreateAnotherSession?: () => unknown;
  onCopyAdminUrl: (url: string) => void;
  publishMetadataDisplayState: SessionWizardPublishMetadataDisplayState;
  publishedPendingSbtLinks: PublishedPendingSbtLink[];
  registerExplorerBaseUrl: string;
  registerTxs: RegisterTxEntry[];
  sessionUrl: string;
  status: string;
};

const SessionPublishResultLinks = ({
  adminUrl: fullAdminUrl,
  adminUrlStatus,
  onCreateAnotherSession,
  onCopyAdminUrl,
  publishMetadataDisplayState,
  publishedPendingSbtLinks,
  registerExplorerBaseUrl,
  registerTxs,
  sessionUrl: fullUrl,
  questionsPending = false,
  directory,
  status,
}: SessionPublishResultLinksProps): React.ReactElement => {
  const [createAnotherError, setCreateAnotherError] = useState('');
  const [copied, setCopied] = useState({ link: '', message: '' });
  const [attempt, setAttempt] = useState(0);
  const [registered, setRegistered] = useState({ key: '', ok: false });
  const { workerUrl, slug, sessionId } = directory || {};
  const key = JSON.stringify([workerUrl, slug, sessionId, attempt]);
  useEffect(() => {
    if (!workerUrl || !slug || !sessionId) return;
    let active = true;
    void registerSessionLink({ workerUrl, slug, sessionId })
      .then(() => {
        if (active) setRegistered({ key, ok: true });
      })
      .catch(() => {
        if (active) setRegistered({ key, ok: false });
      });
    return () => {
      active = false;
    };
  }, [key, workerUrl, slug, sessionId]);
  const settled = directory && registered.key === key;
  const shortUrl = settled && registered.ok && fullUrl ? new URL('/session/' + slug, fullUrl).href : '';
  const sessionUrl = shortUrl || fullUrl;
  const adminUrl = shortUrl && fullAdminUrl ? shortUrl + '/admin' : fullAdminUrl;
  const handleCreateAnotherSession = () => {
    try {
      const result = onCreateAnotherSession?.();
      const failed = !!result && typeof result === 'object' && (result as { ok?: unknown }).ok === false;
      setCreateAnotherError(
        failed
          ? tr('Could not clear the completed session from this browser. Check browser storage access and try again.')
          : '',
      );
    } catch (_) {
      setCreateAnotherError(
        tr('Could not clear the completed session from this browser. Check browser storage access and try again.'),
      );
    }
  };

  return (
    <>
      {publishMetadataDisplayState.showMetadataUri ? (
        <div className={styles.linkRow}>
          <span className={styles.linkLabel}>{publishMetadataDisplayState.metadataUriLabel}:</span>
          <span data-testid={E2E_TESTIDS.WIZARD_METADATA_URI}>{publishMetadataDisplayState.metadataUri}</span>
        </div>
      ) : null}
      {publishMetadataDisplayState.showManualMetadataUri ? (
        <div className={styles.linkRow}>
          <span className={styles.linkLabel}>{tr('Manual metadata URI:')}</span>
          <span>{publishMetadataDisplayState.manualMetadataDisplayUri}</span>
        </div>
      ) : null}
      {publishMetadataDisplayState.showArweaveTx ? (
        <div className={styles.linkRow}>
          <span className={styles.linkLabel}>{tr('Arweave tx:')}</span>
          <a href={publishMetadataDisplayState.effectiveMetadataGatewayUrl} target="_blank" rel="noopener noreferrer">
            {publishMetadataDisplayState.effectiveMetadataGatewayUrl}
          </a>
        </div>
      ) : null}
      {registerTxs.length > 0 ? (
        <div>
          <div className={styles.linkRow}>
            <span className={styles.linkLabel}>{tr('Register txs:')}</span>
            <span>{registerTxs.length}</span>
          </div>
          {registerTxs.map((entry) => {
            const txUrl = registerExplorerBaseUrl ? `${registerExplorerBaseUrl}/tx/${entry.hash}` : '';
            return (
              <div
                key={entry.hash}
                className={styles.linkRow}
                data-testid={E2E_TESTIDS.WIZARD_REGISTER_TX}
                data-ce-tx-hash={entry.hash}
                data-ce-tx-action={entry.action}
              >
                <span className={styles.linkLabel}>{entry.action}:</span>
                {txUrl ? (
                  <a href={txUrl} target="_blank" rel="noopener noreferrer">
                    {txUrl}
                  </a>
                ) : (
                  <span>{entry.hash}</span>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
      {sessionUrl && !questionsPending ? (
        <div className={styles.linkRow}>
          <span className={styles.linkLabel}>{tr('Session URL:')}</span>
          <a href={sessionUrl} target="_blank" rel="noopener noreferrer">
            {sessionUrl}
          </a>
          <Button
            className={styles.actionButton}
            type="button"
            size="sm"
            onClick={async () =>
              setCopied({
                link: sessionUrl,
                message: (await copyText(sessionUrl))
                  ? tr('Copied')
                  : tr("Copying isn't allowed here, so nothing was copied."),
              })
            }
          >
            {tr('Copy join link')}
          </Button>
          {copied.link === sessionUrl && <span role="status">{copied.message}</span>}
        </div>
      ) : null}
      {settled && !registered.ok ? (
        <p role="status">
          {questionsPending
            ? tr('The short link is unavailable.')
            : tr('The public link is unavailable. Share the full link above.')}{' '}
          <Button className={styles.actionButton} size="sm" type="button" onClick={() => setAttempt(attempt + 1)}>
            {tr('Retry')}
          </Button>
        </p>
      ) : null}
      {sessionUrl && !questionsPending ? <SessionJoinPanel sessionUrl={sessionUrl} isAdmin /> : null}
      {onCreateAnotherSession ? (
        <div className={styles.linkRow}>
          <Button type="button" className={styles.secondaryButton} onClick={handleCreateAnotherSession}>
            {tr('Create another session')}
          </Button>
          {createAnotherError ? (
            <div role="alert" className={styles.copyStatus}>
              {createAnotherError}
            </div>
          ) : null}
        </div>
      ) : null}
      {adminUrl ? (
        <div className={styles.linkRow}>
          <span className={styles.linkLabel}>{tr('Admin URL:')}</span>
          <a href={adminUrl} target="_blank" rel="noopener noreferrer" data-testid={E2E_TESTIDS.WIZARD_ADMIN_URL}>
            {adminUrl}
          </a>
          <Button type="button" size="sm" className={styles.actionButton} onClick={() => onCopyAdminUrl(adminUrl)}>
            <FontAwesomeIcon icon={faCopy} /> {tr('Copy')}
          </Button>
        </div>
      ) : null}
      {publishedPendingSbtLinks.map((entry) => (
        <div
          key={entry.address}
          className={styles.linkRow}
          data-testid="ce-wizard-published-sbt-link"
          data-ce-sbt-address={entry.address}
        >
          <span className={styles.linkLabel}>{tr('SBT:')}</span>
          <a href={entry.href} target="_blank" rel="noopener noreferrer">
            {entry.label}
          </a>
        </div>
      ))}
      {adminUrlStatus ? <div className={styles.copyStatus}>{adminUrlStatus}</div> : null}
      {status ? <div className={styles.statusNote}>{status}</div> : null}
    </>
  );
};

export default SessionPublishResultLinks;
