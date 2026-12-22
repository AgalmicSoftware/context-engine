// i18n-ignore-file: standalone OAuth return page, before the app's language runtime loads.
import { GoogleSignInError, takeGoogleAnswer, sendGooglePopupReply } from './googleOAuth';
import { googleClientId, rememberGoogleKeptAccount } from './googleSignIn';
import { GOOGLE_SIGN_IN_TEXT } from './googleSignInTexts';
import { isGoogleTabReply, takeGoogleTabReturn, rememberGoogleTabReturn } from './googleTab';

const status = document.getElementById('status')!;
const back = document.getElementById('back') as HTMLAnchorElement;

const finish = async () => {
  // Strip Google's fragment before any wallet code or requests to Drive. Never forward it to the app.
  const answer = takeGoogleAnswer(window);
  if (!isGoogleTabReply(answer.state)) {
    if (!/^[0-9a-f]{64}$/.test(answer.state)) throw new GoogleSignInError('refused');
    sendGooglePopupReply(answer);
    status.textContent = 'You can close this window.';
    window.close();
    return;
  }
  const request = takeGoogleTabReturn(answer.state, googleClientId(), (destination) => {
    back.href = destination;
  });
  if (!request) throw new GoogleSignInError('timed_out');
  const { destination, expectedAddress } = request;
  back.href = destination;
  if (answer.error || !answer.accessToken) {
    throw new GoogleSignInError(answer.error === 'access_denied' ? 'cancelled' : 'refused');
  }
  const [{ signInWithGoogle }, { signInWithLoginFile }] = await Promise.all([
    import('./googleLoginFile'),
    import('../../wallet/passkeyWallet'),
  ]);
  const account = await signInWithGoogle({ tabAnswer: answer, expectedAddress, signInWithLoginFile });
  rememberGoogleKeptAccount(account);
  rememberGoogleTabReturn(request, account.address);
  // The app restores its existing login-file session on load, just as on a normal reload.
  window.location.replace(destination);
};

void finish().catch((error) => {
  status.textContent = error instanceof GoogleSignInError ? error.message : GOOGLE_SIGN_IN_TEXT.refused;
  back.hidden = false;
});
