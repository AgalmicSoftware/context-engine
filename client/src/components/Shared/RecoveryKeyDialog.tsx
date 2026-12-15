import { useState } from 'react';
import { Modal, ModalBody } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faDownload } from '@fortawesome/free-solid-svg-icons';
import styles from './RecoveryKeyDialog.module.scss';
import { tr } from '../../utilities/i18n/translate';

export type RecoveryKeyDisplay = {
  recoveryKey?: string;
  fingerprint: string;
  slug: string;
  workerUrl: string;
  createdAt: string;
  supplied?: boolean;
  keyPreserved?: boolean;
};

const RecoveryKeyDialog = ({ value, onContinue }: { value: RecoveryKeyDisplay; onContinue: () => void }) => {
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const download = () => {
    try {
      // The saved file stays English: a lasting record for whoever restores the Worker, beside its setting names.
      const text =
        [
          `Session: ${value.slug || 'general'}`,
          // i18n-ignore: the saved recovery file stays English (see above)
          `Worker URL: ${value.workerUrl}`,
          `Saved: ${value.createdAt}`,
          // i18n-ignore: the saved recovery file stays English (see above)
          `Recovery key: ${value.recoveryKey}`,
          `Fingerprint: ${value.fingerprint}`,
          '',
          '1. Keep this key private and save a complete session backup from admin settings.',
          '2. On a replacement Worker, bind this value as CE_STORAGE_ENVELOPE_KEK (or CE_STORAGE_ENVELOPE_PREVIOUS_KEK for break-glass recovery).',
          '3. Use the same session slug, connect the bootstrap admin wallet, and import the backup from Backup & restore.',
        ].join('\n') + '\n';
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(value.slug || 'general').replace(/[^a-z0-9_-]/gi, '-')}-recovery-key.txt`;
      link.click();
      setError('');
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError(tr('Could not download the key. Reveal it and save a private copy before continuing.'));
    }
  };
  return (
    <Modal
      isOpen
      backdrop="static"
      keyboard={false}
      labelledBy="ce-recovery-key-title"
      contentClassName={styles.dialog}
    >
      <ModalBody>
        <h2 id="ce-recovery-key-title">{value.recoveryKey ? tr('Recovery key') : tr('Save your recovery key')}</h2>
        <p>
          {tr(
            'If you lose your Worker, you need this key and a separate session backup to restore encrypted answers and saved API keys. Keep the key private.',
          )}
        </p>
        {value.keyPreserved && (
          <p role="status">
            {tr('The Worker kept its existing recovery key. This retry did not install a new key.')}{' '}
            {value.fingerprint
              ? tr('Keep the private copy matching the fingerprint below.')
              : tr(
                  'Its fingerprint was not recorded by the older deploy helper. Use Show recovery key in Backup & restore to check your private copy.',
                )}
          </p>
        )}
        {!value.keyPreserved && value.recoveryKey && value.supplied !== undefined && (
          <p role="status">
            {value.supplied
              ? tr('The Worker uses your supplied recovery key.')
              : tr('The Worker uses a generated recovery key.')}
          </p>
        )}
        {value.recoveryKey ? (
          <>
            <button type="button" className={styles.primary} onClick={download} data-testid="ce-recovery-key-download">
              <FontAwesomeIcon icon={faDownload} /> {tr('Download recovery key')}
            </button>
            <button
              type="button"
              aria-expanded={revealed}
              aria-controls="ce-recovery-key-value"
              onClick={() => setRevealed(!revealed)}
            >
              {revealed ? tr('Hide key') : tr('Reveal key')}
            </button>
            <div hidden={!revealed}>
              <label htmlFor="ce-recovery-key-value">{tr('Recovery key')}</label>
              <input
                id="ce-recovery-key-value"
                type={revealed ? 'text' : 'password'}
                value={value.recoveryKey}
                readOnly
                autoComplete="off"
              />
              <p>
                {tr('This display is kept only in this tab. A replayed deployment reply cannot show the key again.')}
              </p>
            </div>
          </>
        ) : (
          <p role={value.keyPreserved ? undefined : 'status'}>
            {value.supplied
              ? tr('Your supplied recovery key is installed. Keep the original private copy.')
              : tr(
                  'This reply did not include the key. A replay or recovered deployment cannot show it again. The session admin can use Show recovery key in Backup & restore.',
                )}
          </p>
        )}
        {value.fingerprint && (revealed || !value.recoveryKey || value.keyPreserved) && (
          <p className={styles.fingerprint}>{tr('Fingerprint: {fingerprint}', { fingerprint: value.fingerprint })}</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.confirm}>
          <button
            type="button"
            className={value.recoveryKey ? undefined : styles.primary}
            onClick={onContinue}
            data-testid="ce-recovery-key-saved"
          >
            {tr("I've saved it")}
          </button>
        </div>
        <p>{tr('Skipping without a private copy risks losing encrypted data if the deployment is lost.')}</p>
        <button type="button" onClick={onContinue} data-testid="ce-recovery-key-skip">
          {tr('Skip, I understand the risk')}
        </button>
      </ModalBody>
    </Modal>
  );
};
export default RecoveryKeyDialog;
