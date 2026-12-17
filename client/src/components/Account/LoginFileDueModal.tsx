import React, { useEffect, useRef, useState } from 'react';
import { Button, Card, CardBody, CardHeader, Modal } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faWindowClose } from '@fortawesome/free-solid-svg-icons';
import * as passkeyWallet from '../../wallet/passkeyWallet.js';
import { createLogger } from '../../utilities/logging.js';
import styles from './Account.module.scss';
import { Help, LoginWithFileButton, OrLine, PasswordField, type ChosenLoginFile } from './LoginFileAccess';
import GoogleMark from './GoogleMark';
import {
  closeGoogleWindow,
  googleClientId,
  openGoogleWindow,
  readGoogleKeptAccount,
  rememberGoogleKeptAccount,
} from '../../utilities/session/googleSignIn';
import { startGoogleTabSignIn } from '../../utilities/session/googleTab';
import { tr } from '../../utilities/i18n/translate';
import { trRich } from '../../utilities/i18n/translateRich';

const accountLog = createLogger('account');

const DUE_HELP = tr(
  'This browser asks for your login file again after a while. Choose the same file and your Submit goes ahead. A file for another account is not taken.',
);

const KNOWN = [
  passkeyWallet.LOGIN_FILE_OTHER_ACCOUNT_TEXT,
  passkeyWallet.LOGIN_FILE_UNREADABLE_TEXT,
  passkeyWallet.LOGIN_FILE_PASSWORD_WRONG_TEXT,
  passkeyWallet.LOGIN_FILE_PASSWORD_NEEDED_TEXT,
];

type LoginFileDueModalProps = {
  /** The account the page shows: only its own file is taken. */
  account: string;
  /** The file signed that account back in. */
  onSignedIn: () => void;
  onClose: () => void;
};

// Shown when a Submit meets a login file whose time has run out. The page still shows the account, so this is
// not a sign-in to another one: the same file, chosen here, puts the key back, and the Submit goes ahead. Closing
// it changes nothing; the unsent answers stay.
const LoginFileDueModal = ({ account, onSignedIn, onClose }: LoginFileDueModalProps) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [protectedFile, setProtectedFile] = useState<ChosenLoginFile | null>(null);
  const password = useRef<HTMLInputElement>(null);
  const signIn = async (text: string, filePassword?: string) => {
    setBusy(true);
    setError('');
    try {
      await passkeyWallet.signInWithLoginFile(text, filePassword, { expectedAddress: account });
      onSignedIn();
    } catch (failure) {
      accountLog.error('Login file sign-in error:', failure);
      const message = String((failure as { message?: unknown } | null)?.message || '');
      setError(KNOWN.includes(message) ? message : tr('That file did not sign you in. Try again.'));
      // Only a wrong password keeps the same file: for anything else the file itself is the trouble, and the
      // button to choose another comes back.
      if (message !== passkeyWallet.LOGIN_FILE_PASSWORD_WRONG_TEXT) setProtectedFile(null);
      setBusy(false);
    }
  };
  // An account whose login file is kept in the person's Google account: Google hands the same file back. Its
  // window opens in the press. A copy of the file saved to the device works here too, by the button beside it.
  const googleAccount = googleClientId() ? readGoogleKeptAccount(account) : null;
  // Google's window, while this waits on it. The page cannot see that window close, so Cancel stops the wait,
  // and so does closing this one.
  const googleRequest = useRef<AbortController | null>(null);
  const [waitingOnGoogle, setWaitingOnGoogle] = useState(false);
  useEffect(() => () => googleRequest.current?.abort(), []);
  const signInWithGoogle = async () => {
    const googleWindow = openGoogleWindow();
    if (!googleWindow && googleAccount) {
      // Leave an in-progress Submit alone. The tab can restore answers but must never submit on return.
      if (!window.confirm(tr('Open Google in this tab? Review your answers and press Submit again when you return.')))
        return;
      try {
        startGoogleTabSignIn(googleClientId(), undefined, googleAccount);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : tr('Google did not sign you in. Try again.'));
      }
      return;
    }
    const request = new AbortController();
    googleRequest.current = request;
    setBusy(true);
    setWaitingOnGoogle(true);
    setError('');
    try {
      const google = await import('../../utilities/session/googleLoginFile');
      const { address, email } = await google.signInWithGoogle({
        clientId: googleClientId(),
        googleWindow,
        loginHint: googleAccount?.email,
        expectedAddress: account,
        signInWithLoginFile: passkeyWallet.signInWithLoginFile,
        signal: request.signal,
      });
      rememberGoogleKeptAccount({ address, email });
      onSignedIn();
    } catch (failure) {
      closeGoogleWindow(googleWindow);
      // Stopped by Cancel or by closing this window: nothing more to say, and after closing nothing to show.
      if (request.signal.aborted) {
        if (googleRequest.current === request) {
          setWaitingOnGoogle(false);
          setBusy(false);
        }
        return;
      }
      accountLog.error('Google sign-in error:', failure);
      // The Google account named did not hold this account's file: its email goes, so the next press lets the
      // person choose another.
      if ((failure as { reason?: unknown } | null)?.reason === 'no_file')
        rememberGoogleKeptAccount({ address: account, email: '' });
      const message = String((failure as { message?: unknown } | null)?.message || '');
      setError(
        KNOWN.includes(message) || (failure as { name?: unknown } | null)?.name === 'GoogleSignInError'
          ? message
          : tr('Google did not sign you in. Try again.'),
      );
      setWaitingOnGoogle(false);
      setBusy(false);
    }
  };
  const cancelGoogle = () => {
    googleRequest.current?.abort();
    setWaitingOnGoogle(false);
    setBusy(false);
  };
  const choose = (file: ChosenLoginFile) => {
    setError('');
    if (passkeyWallet.isLoginFileProtected(file.text)) setProtectedFile(file);
    else void signIn(file.text);
  };
  return (
    <Modal
      isOpen
      modalClassName="modal-login"
      className={styles.web3ModalDialog}
      contentClassName={styles.web3ModalContent}
      centered
      toggle={onClose}
      backdrop="static"
    >
      <Card id={styles.loginModalCard} data-testid="ce-login-file-due">
        <CardHeader>
          <div className={styles.Web3SettingsModalTitle}>{tr('LOGIN FILE')}</div>
          <button
            aria-label={tr('Close')}
            className="close"
            type="button"
            onClick={onClose}
            data-testid="ce-login-file-due-close"
          >
            <FontAwesomeIcon id={styles.closeModalIcon} icon={faWindowClose} />
          </button>
        </CardHeader>
        <CardBody>
          <form
            className={styles.passkeyWalletStatus}
            onSubmit={(event) => {
              event.preventDefault();
              const typed = password.current?.value || '';
              if (protectedFile && typed) void signIn(protectedFile.text, typed);
              else password.current?.focus();
            }}
          >
            <div>
              {trRich('Your unsent answers are <withHelp>kept.</withHelp>', {
                withHelp: (words) => (
                  <span className={styles.passkeyCopyAnswersUnbroken}>
                    {words}{' '}
                    <Help
                      id="ce-login-file-due-help"
                      label={tr('About choosing your login file again')}
                      text={DUE_HELP}
                    />
                  </span>
                ),
              })}
            </div>
            {protectedFile ? (
              <>
                <div className={styles.passkeyCopyAnswers} data-testid="ce-login-file-due-protected">
                  {trRich('{fileName} has a password.', {
                    fileName: <span className={styles.loginFileName}>{protectedFile.name}</span>,
                  })}
                </div>
                <PasswordField
                  inputRef={password}
                  autoComplete="current-password"
                  testId="ce-login-file-due-password"
                  invalidBy={error === passkeyWallet.LOGIN_FILE_PASSWORD_WRONG_TEXT ? 'ce-login-file-due-error' : ''}
                />
                <div className={styles.passkeyCopyAnswers}>
                  <Button
                    type="submit"
                    size="sm"
                    color="primary"
                    className={styles.passkeyCopyAnswersButton}
                    data-testid="ce-login-file-due-submit"
                    disabled={busy}
                  >
                    {tr('Login')}
                  </Button>
                </div>
              </>
            ) : (
              <div className={styles.passkeyCopyAnswers}>
                {googleAccount ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      color="primary"
                      className={`${styles.passkeyCopyAnswersButton} ${styles.googleSignInButton}`}
                      data-testid="ce-login-file-due-google"
                      disabled={busy}
                      onClick={() => void signInWithGoogle()}
                    >
                      <GoogleMark />
                      {tr('Continue with Google')}
                    </Button>
                    {waitingOnGoogle ? (
                      <>
                        <p>{tr('Finish in the Google window, or press Cancel to try again.')}</p>
                        <Button
                          type="button"
                          size="sm"
                          color="secondary"
                          outline
                          className={styles.passkeyButtonOutline}
                          data-testid="ce-login-file-due-google-cancel"
                          onClick={cancelGoogle}
                        >
                          {tr('Cancel')}
                        </Button>
                      </>
                    ) : null}
                    <OrLine />
                  </>
                ) : null}
                <LoginWithFileButton
                  onChoose={choose}
                  testId="ce-login-file-due-choose"
                  inputTestId="ce-login-file-due-input"
                  disabled={busy}
                />
              </div>
            )}
            <div role="alert" id="ce-login-file-due-error" data-testid="ce-login-file-due-error">
              {error}
            </div>
          </form>
        </CardBody>
      </Card>
    </Modal>
  );
};

export default LoginFileDueModal;
