import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import LoginModalDisplayBody, { SlowFallback, isLoginIssue, isPasskeyProblem } from './LoginModalDisplayBody';

// The profile, as the dialog's lazy chunk: it puts the dialog's rows in its own list.
jest.mock('components/UserPage/UserPage', () => ({
  __esModule: true,
  default: ({ accountMenuRows, accountNote }: { accountMenuRows?: React.ReactNode; accountNote?: React.ReactNode }) => (
    <>
      <div data-testid="profile-address">{accountNote}</div>
      <ul data-testid="profile-menu">{accountMenuRows}</ul>
    </>
  ),
}));

type Props = React.ComponentProps<typeof LoginModalDisplayBody>;

// The log-in window keeps which way in was chosen, and the body shows it: here a small holder stands in for the
// window, so that pressing a card opens its view.
const Body = (props: Props) => {
  const [[signInMethod, signInMethodLeft], setMethod] = useState<Array<Props['signInMethod']>>(['', '']);
  return (
    <LoginModalDisplayBody
      {...props}
      signInMethod={signInMethod}
      signInMethodLeft={signInMethodLeft}
      onSignInMethod={(method) => setMethod([method, method ? '' : signInMethod])}
    />
  );
};

const body = (props: Partial<Props>, renderAgentHandoffPanel = jest.fn(() => <div data-testid="agent-box" />)) => (
  <Body
    {...({
      account: '',
      handleLogout: jest.fn(),
      handlePasskeyWalletCreate: jest.fn(),
      handleLoginFileChosen: jest.fn(),
      handleLoginFilePassword: jest.fn(),
      loginFileProtectedName: '',
      handleLoginFileCreate: jest.fn(),
      handleLoginFileBack: jest.fn(),
      loginFileSavedName: '',
      handlePasskeyWalletSignIn: jest.fn(),
      loginComplete: false,
      loginInProgress: false,
      openBookmarks: jest.fn(),
      openCryptoModal: jest.fn(),
      passkeyWalletStatusMessage: '',
      passkeyWalletStatusTone: '',
      passkeyWalletStatusHelp: '',
      provider: '',
      renderAgentTokenLoginPanel: () => null,
      renderAgentHandoffPanel,
    } as unknown as Props)}
    {...props}
    renderAgentHandoffPanel={renderAgentHandoffPanel}
  />
);

const renderBody = (props: Partial<Props>) => {
  const renderAgentHandoffPanel = jest.fn(() => <div data-testid="agent-box" />);
  render(body(props, renderAgentHandoffPanel));
  return renderAgentHandoffPanel;
};

// The first view is the ways in; the passkey buttons, and what a failed passkey offers, are behind the Passkey card.
const openPasskey = () => fireEvent.click(screen.getByTestId('ce-signin-method-passkey'));

// Before anyone is signed in the store names no provider: the dialog's own passkey step decides.
it.each([
  ['create', 'creating passkey...'],
  ['sign-in', 'logging in...'],
])('gives a passkey %s spinner a way out and says where to look, before anyone is signed in', (passkeyMode, label) => {
  const handlePasskeyWalletCancel = jest.fn();
  renderBody({ loginInProgress: true, provider: '', passkeyMode, handlePasskeyWalletCancel } as Partial<Props>);
  // Its colour is `#loadingIconContainer h3`'s, which themeContrast.test.ts checks: an id or class could outrank it.
  expect(screen.getByRole('heading', { name: label }).attributes).toHaveLength(0);
  const hint = screen.getByText('If no passkey window opens, look behind this window, or press Cancel to try again.');
  // The block that centres the hint and Cancel, with the text colour themeContrast.test.ts checks.
  expect(hint.parentElement).toHaveClass('passkeyProgressHint');
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  // The Login button's colours, checked in every theme by themeContrast.test.ts.
  expect(cancel).toHaveClass('passkeyButtonOutline');
  expect(hint.parentElement).toContainElement(cancel);
  fireEvent.click(cancel);
  expect(handlePasskeyWalletCancel).toHaveBeenCalledTimes(1);
});

it('gives a login file’s sign-in a way out, and no word of a passkey window', () => {
  const handlePasskeyWalletCancel = jest.fn();
  renderBody({ loginInProgress: true, provider: '', passkeyMode: 'file', handlePasskeyWalletCancel } as Partial<Props>);
  expect(screen.getByRole('heading', { name: 'logging in...' })).toBeInTheDocument();
  expect(screen.queryByText(/no passkey window/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(handlePasskeyWalletCancel).toHaveBeenCalledTimes(1);
});

it('shows no Cancel on a wallet extension’s spinner', () => {
  renderBody({ loginInProgress: true, provider: 'wagmi' });
  expect(screen.getByText('logging in...')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(screen.queryByText(/no passkey window/)).toBeNull();
});

it('offers Your AI agent only once someone is signed in', () => {
  expect(renderBody({ loginComplete: false })).not.toHaveBeenCalled();
  expect(screen.queryByTestId('agent-box')).not.toBeInTheDocument();
});

it('shows Your AI agent to a signed-in person', () => {
  expect(renderBody({ loginComplete: true })).toHaveBeenCalled();
  expect(screen.getByTestId('agent-box')).toBeInTheDocument();
});

it('lists Bookmarks, Your AI agent and a red Disconnect, in that order, with no account to show', () => {
  const handleLogout = jest.fn();
  const openBookmarks = jest.fn();
  renderBody({ loginComplete: true, handleLogout, openBookmarks });
  const menu = screen.getByTestId('ce-account-menu');
  expect(Array.from(menu.children).map((row) => row.textContent)).toEqual(['Bookmarks', '', 'Disconnect']);
  expect(menu.children[1]).toContainElement(screen.getByTestId('agent-box'));
  fireEvent.click(screen.getByRole('button', { name: 'Bookmarks' }));
  expect(openBookmarks).toHaveBeenCalledTimes(1);
  const disconnect = screen.getByTestId('ce-account-disconnect');
  expect(disconnect.className).toMatch(/accountMenuRowDanger/);
  fireEvent.click(disconnect);
  expect(handleLogout).toHaveBeenCalledTimes(1);
});

it('shows one Disconnect, in the profile list, when the profile loads quickly, and mounts Your AI agent once', async () => {
  renderBody({ loginComplete: true, account: '0x00000000000000000000000000000000000000aa' });
  // Not swapped from under a click: the rows on their own wait for a slow load.
  expect(screen.queryByTestId('ce-account-disconnect')).not.toBeInTheDocument();
  expect(screen.queryByTestId('agent-box')).not.toBeInTheDocument();
  const profile = await screen.findByTestId('profile-menu');
  expect(profile).toContainElement(screen.getByTestId('agent-box'));
  expect(profile).toContainElement(screen.getByTestId('ce-account-disconnect'));
  expect(screen.getAllByTestId('agent-box')).toHaveLength(1);
});

it('shows the rows on their own only once the profile is slow', () => {
  jest.useFakeTimers();
  try {
    render(
      <SlowFallback>
        <span>Disconnect</span>
      </SlowFallback>,
    );
    expect(screen.queryByText('Disconnect')).not.toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByText('Disconnect')).toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

describe('Copy my answers after a failed sign-in', () => {
  const failed = {
    passkeyWalletStatusMessage: "Login failed: This passkey can't be used here.",
    passkeyWalletStatusTone: 'error',
  } as Partial<Props>;
  afterEach(() => sessionStorage.clear());

  it('offers the answers in one sentence that starts with its button, and copies a link that holds them', async () => {
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    const prompt = jest.spyOn(window, 'prompt').mockReturnValue(null);
    renderBody(failed);
    openPasskey();
    const button = await screen.findByRole('button', { name: 'Copy this link' });
    const line = screen.getByTestId('ce-passkey-copy-answers');
    // After the login file's line and an "or", its button leads its sentence.
    expect(line.querySelector('button')).toBe(button);
    expect(screen.getByTestId('ce-passkey-login-file')).toHaveTextContent(
      /^Create login file or Login with file ?to login without a passkey$/,
    );
    expect(line).toHaveTextContent(
      /^orCopy this link and open it on another device to recover and submit responses\.(?: |$)/,
    );
    expect(screen.getByRole('button', { name: 'About copying your answers' })).toHaveAccessibleDescription(
      /not sent to us/,
    );
    // The test browser has no clipboard, so the text is offered to copy by hand: the link itself.
    await act(async () => {
      fireEvent.click(button);
    });
    expect(prompt).toHaveBeenCalledWith('Copy this', expect.stringMatching(/#answers=[A-Za-z0-9_-]+$/));
    expect(line).toHaveTextContent("Copying isn't allowed here, so the answers could not be copied.");
    expect(button.querySelector('[data-icon="check"]')).toBeNull();
    prompt.mockRestore();
    // The sign-in buttons and the error text are as they were.
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent('Login failed: This passkey');
    expect(screen.getByTestId('ce-passkey-wallet-sign-in')).toBeInTheDocument();
  });

  it('marks a copy that worked with a check and tells screen readers, the sentence unchanged', async () => {
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    const writeText = jest.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      renderBody(failed);
      openPasskey();
      const button = await screen.findByRole('button', { name: 'Copy this link' });
      expect(button.querySelector('[data-icon="check"]')).toBeNull();
      await act(async () => {
        fireEvent.click(button);
      });
      expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/#answers=[A-Za-z0-9_-]+$/));
      // The button keeps its words, so the line still reads as one sentence.
      expect(screen.getByRole('button', { name: 'Copy this link' })).toBe(button);
      expect(button.querySelector('[data-icon="check"]')).not.toBeNull();
      expect(screen.getByTestId('ce-passkey-copy-answers')).toHaveTextContent(
        /^orCopy this link and open it on another device to recover and submit responses\.(?: |$)/,
      );
      expect(within(screen.getByRole('status')).getByText('Link copied.')).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('offers a long set on one line by hand, the short link and the code apart', async () => {
    // Text that does not pack down into one link.
    const answers = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [
        `q${index}`,
        { value: Array.from({ length: 6 }, (_unused, part) => Math.sin(index * 7 + part)).join(' ') },
      ]),
    );
    sessionStorage.setItem('dg:surveyDraft:meadow-forum:84532:anon:all', JSON.stringify({ answers }));
    const prompt = jest.spyOn(window, 'prompt').mockReturnValue(null);
    renderBody(failed);
    const button = await screen.findByRole('button', { name: 'Copy this link' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(prompt).toHaveBeenCalledWith('Copy this', expect.stringMatching(/#answers=paste [A-Za-z0-9_-]+$/));
    prompt.mockRestore();
  });

  it('leaves the sign-in screen as it was with no unsaved answers, or before any failure', async () => {
    renderBody(failed);
    await act(async () => {});
    expect(screen.queryByTestId('ce-passkey-copy-answers')).not.toBeInTheDocument();
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    renderBody({ passkeyWalletStatusMessage: '', passkeyWalletStatusTone: '' });
    await act(async () => {});
    expect(screen.queryByTestId('ce-passkey-copy-answers')).not.toBeInTheDocument();
  });

  it('offers a login file beside the passkey buttons after any sign-in that failed', async () => {
    expect(
      [
        'Open this link in Safari or Chrome to sign in.',
        "Create failed: This passkey can't be used here.",
        'Login failed: Passkey prompt closed or timed out. Try again.',
        'Create failed: Click the page, then try the passkey again.',
        'Login failed: That is not a Context Engine login file.',
        'No passkey wallet is saved in this browser for this app. Use Create to make one under this RP ID.',
      ].map(isLoginIssue),
    ).toEqual(Array(6).fill(true));
    expect(['', 'Signed out here, but the saved wallet could not be disconnected.'].map(isLoginIssue)).toEqual([
      false,
      false,
    ]);

    // A closed prompt: nothing to copy, no phone offer, and the login file as the one other way in.
    const closed = 'Login failed: Passkey prompt closed or timed out. Try again.';
    renderBody({ passkeyWalletStatusMessage: closed, passkeyWalletStatusTone: 'error' });
    // Among the cards, the Login file card is that offer: the status says only what failed.
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
      /^Login failed: Passkey prompt closed or timed out\. Try again\.$/,
    );
    openPasskey();
    const status = screen.getByTestId('ce-passkey-wallet-status');
    expect(status).toHaveTextContent(
      /^Login failed: Passkey prompt closed or timed out\. Try again\.Create login file or Login with file ?to login without a passkey\.$/,
    );
    expect(screen.queryByRole('button', { name: 'Scan QR with phone' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();
  });

  it('keeps the link to another browser first where this one has no passkeys, then the login file', () => {
    renderBody({
      passkeyWalletStatusMessage: 'Open this link in Safari or Chrome to sign in.',
      passkeyWalletStatusTone: 'error',
    });
    openPasskey();
    expect(
      within(screen.getByTestId('ce-passkey-wallet-status'))
        .getAllByRole('button')
        .map((button) => button.textContent?.trim() || button.getAttribute('aria-label')),
    ).toEqual(['Copy link', 'Create login file', 'Login file options', 'Login with file']);
  });

  it('counts only errors of the passkey itself, not ones fixed in this browser', async () => {
    expect(
      [
        'Open this link in Safari or Chrome to sign in.',
        "Login failed: This passkey can't be used here.",
        "Create failed: This passkey can't be used here.",
        'Create failed: This passkey does not advertise WebAuthn PRF support.',
        'Login failed: WebAuthn PRF is required for the embedded wallet on this browser/authenticator.',
        'Create failed: No passkey credential was created.',
        'Login failed: No passkey assertion was returned.',
        'Login failed: Passkey assertion does not match the stored wallet credential.',
        'Create failed: The operation is insecure.',
      ].map(isPasskeyProblem),
    ).toEqual(Array(9).fill(true));
    expect(
      [
        'Login failed: Passkey prompt closed or timed out. Try again.',
        'Create failed: Click the page, then try the passkey again.',
        'Create failed: This device already holds the passkey for the wallet saved in this browser. Use Login.',
        'Create failed: A passkey wallet already exists in this browser. Sign in, or delete it first.',
        'No passkey wallet is saved in this browser for this app. Use Create to make one under this RP ID.',
        'Signed out here, but the saved wallet could not be disconnected.',
        'Login failed: That is not a Context Engine login file.',
        'Login failed: Wrong password, or the file is damaged.',
        'Login failed: This login file has a password. Enter it to log in.',
        'Create failed: The login file could not be made.',
        // Google's window or folder, not the passkey: no "finish in another browser" for these.
        'Login failed: Google sign-in was stopped.',
        'Login failed: Your browser blocked the Google window. Allow pop-ups for this site, then try again.',
        "Login failed: That Google account does not keep this account's login file. Choose the one you signed in with.",
        '',
      ].map(isPasskeyProblem),
    ).toEqual(Array(14).fill(false));
    // Only those exact words: a passkey's own error that happens to speak of a password still counts.
    expect(isPasskeyProblem('Login failed: The device asked for a password and was refused.')).toBe(true);

    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    renderBody({
      passkeyWalletStatusMessage: 'Login failed: Passkey prompt closed or timed out. Try again.',
      passkeyWalletStatusTone: 'error',
    });
    await act(async () => {});
    expect(screen.queryByTestId('ce-passkey-copy-answers')).not.toBeInTheDocument();
  });

  it('names Safari or Chrome, not a phone, in a browser without passkeys that holds answers', async () => {
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    renderBody({
      passkeyWalletStatusMessage: 'Open this link in Safari or Chrome to sign in.',
      passkeyWalletStatusTone: 'error',
    });
    expect(await screen.findByTestId('ce-passkey-copy-answers')).toHaveTextContent(
      /^Copy this link and open it in Safari or Chrome to recover and submit responses\.(?: |$)/,
    );
    expect(screen.queryByTestId('ce-passkey-copy-link')).not.toBeInTheDocument();
  });

  it('keeps the plain Copy link for a browser without passkeys that holds no answers', async () => {
    renderBody({
      passkeyWalletStatusMessage: 'Open this link in Safari or Chrome to sign in.',
      passkeyWalletStatusTone: 'error',
    });
    await act(async () => {});
    expect(screen.getByTestId('ce-passkey-copy-link')).toHaveTextContent('Copy link');
    expect(screen.queryByTestId('ce-passkey-copy-answers')).not.toBeInTheDocument();
  });
});

describe('Disconnect with unsent answers', () => {
  const me = '0x00000000000000000000000000000000000000aa';
  const draftKey = `dg:surveyDraft:meadow-forum:84532:${me}:all`;
  let confirm: jest.SpyInstance<boolean, [message?: string]>;
  beforeEach(() => {
    confirm = jest.spyOn(window, 'confirm');
  });
  afterEach(() => {
    confirm.mockRestore();
    sessionStorage.clear();
  });
  const pressDisconnect = async () => {
    const handleLogout = jest.fn();
    renderBody({ loginComplete: true, account: me, handleLogout });
    await screen.findByTestId('profile-menu');
    fireEvent.click(screen.getByTestId('ce-account-disconnect'));
    return handleLogout;
  };

  it('asks once, and stays signed in when the person declines', async () => {
    sessionStorage.setItem(draftKey, JSON.stringify({ answers: { q1: { value: 'Yes' }, q2: { value: 'No' } } }));
    confirm.mockReturnValue(false);
    const handleLogout = await pressDisconnect();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith('You have 2 unsent answers. Disconnect and discard them?');
    expect(handleLogout).not.toHaveBeenCalled();
  });

  it('disconnects once the person agrees', async () => {
    sessionStorage.setItem(draftKey, JSON.stringify({ answers: { q1: { value: 'Yes' } } }));
    confirm.mockReturnValue(true);
    const handleLogout = await pressDisconnect();
    expect(confirm).toHaveBeenCalledWith('You have 1 unsent answer. Disconnect and discard it?');
    expect(handleLogout).toHaveBeenCalledTimes(1);
  });

  it('still disconnects where the browser denies storage', async () => {
    const held = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      const handleLogout = await pressDisconnect();
      expect(confirm).not.toHaveBeenCalled();
      expect(handleLogout).toHaveBeenCalledTimes(1);
    } finally {
      if (held) Object.defineProperty(window, 'sessionStorage', held);
      else Reflect.deleteProperty(window, 'sessionStorage');
    }
  });

  it('disconnects at once with none unsent, or only another account’s', async () => {
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:0x00000000000000000000000000000000000000bb:all',
      JSON.stringify({ answers: { q1: { value: 'Yes' } } }),
    );
    const handleLogout = await pressDisconnect();
    expect(confirm).not.toHaveBeenCalled();
    expect(handleLogout).toHaveBeenCalledTimes(1);
  });
});

describe('Continue with Google', () => {
  it('is the first of the ways in, with what it means behind the (?) in its card\u2019s corner', () => {
    const handleGoogleSignIn = jest.fn();
    renderBody({ handleGoogleSignIn });
    const google = screen.getByRole('button', { name: 'Continue with Google' });
    // The card's words in view are Google's name alone.
    expect(google).toHaveTextContent(/^Google$/);
    expect(
      within(screen.getByTestId('ce-signin-methods'))
        .getAllByRole('button')
        .map((button) => button.textContent?.trim() || button.getAttribute('aria-label')),
    ).toEqual(['Google', 'About Google sign-in', 'Passkey', 'About passkeys', 'Login file', 'About login files']);
    const help = screen.getByRole('button', { name: 'About Google sign-in' });
    expect(help).toHaveAccessibleDescription(
      'Your login file is kept in your Google account. Anyone with access to that Google account can sign in.',
    );
    // Beside the card's button, not inside it, so that pressing it does not open Google's window.
    expect(google).not.toContainElement(help);
    expect(screen.getByText(/Your login file is kept in your Google account/)).not.toBeVisible();
    fireEvent.click(help);
    expect(handleGoogleSignIn).not.toHaveBeenCalled();
    fireEvent.click(google);
    expect(handleGoogleSignIn).toHaveBeenCalledTimes(1);
  });

  it('says where to look while Google\u2019s window is open, with a way out', () => {
    const handlePasskeyWalletCancel = jest.fn();
    renderBody({ loginInProgress: true, passkeyMode: 'google', handlePasskeyWalletCancel } as Partial<Props>);
    expect(screen.getByText('Finish in the Google window, or press Cancel to try again.')).toBeInTheDocument();
    expect(screen.queryByText(/no passkey window/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(handlePasskeyWalletCancel).toHaveBeenCalledTimes(1);
  });

  it('is not offered on a site with no Google client', () => {
    renderBody({});
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(screen.queryByTestId('ce-google-signin-button')).toBeNull();
  });

  it('stays in view beside a sign-in that failed', () => {
    renderBody({
      handleGoogleSignIn: jest.fn(),
      passkeyWalletStatusMessage: 'Login failed: Passkey prompt closed or timed out.',
      passkeyWalletStatusTone: 'error',
    });
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
  });

  it('comes back to the cards, with what failed, when Google\u2019s window did not sign in', () => {
    const { rerender } = render(body({ handleGoogleSignIn: jest.fn() }));
    rerender(body({ handleGoogleSignIn: jest.fn(), loginInProgress: true, passkeyMode: 'google' } as Partial<Props>));
    rerender(
      body({
        handleGoogleSignIn: jest.fn(),
        passkeyWalletStatusMessage: 'Login failed: The Google window was closed.',
        passkeyWalletStatusTone: 'error',
      }),
    );
    expect(screen.getByTestId('ce-signin-methods')).toBeInTheDocument();
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
      /^Login failed: The Google window was closed\.$/,
    );
  });

  it('offers a copy of the login file to an account kept with Google', () => {
    const handleGoogleFileDownload = jest.fn();
    renderBody({ loginComplete: true, handleGoogleFileDownload });
    // Before Disconnect, the last row.
    const menu = screen.getByTestId('ce-account-menu');
    expect(Array.from(menu.children).map((row) => row.textContent)).toEqual([
      'Bookmarks',
      '',
      'Download login file',
      'Disconnect',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Download login file' }));
    expect(handleGoogleFileDownload).toHaveBeenCalledTimes(1);
  });

  it('names the Google account in the account window, and only for an account kept with Google', async () => {
    renderBody({ loginComplete: true, googleEmail: '[redacted-email]' });
    expect(screen.getByTestId('ce-account-window-google-email')).toHaveTextContent('[redacted-email]');
    cleanup();
    // With the profile, the email goes to it, to stand beneath the address.
    renderBody({
      loginComplete: true,
      account: '0x00000000000000000000000000000000000000aa',
      googleEmail: '[redacted-email]',
    });
    expect(await screen.findByTestId('profile-address')).toHaveTextContent('[redacted-email]');
    cleanup();
    renderBody({ loginComplete: true });
    expect(screen.queryByTestId('ce-account-window-google-email')).not.toBeInTheDocument();
  });

  it('offers no copy to an account that was not signed in with Google', () => {
    renderBody({ loginComplete: true });
    expect(screen.getByTestId('ce-account-disconnect')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download login file' })).toBeNull();
  });
});

describe('The ways in, as cards', () => {
  it('groups the sign-in cards accessibly without a visible heading', () => {
    renderBody({});
    expect(screen.getByRole('group', { name: 'Choose a sign-in method' })).toBe(
      screen.getByTestId('ce-signin-methods'),
    );
    expect(screen.queryByText('Choose a sign-in method')).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('ce-signin-methods'))
        .getAllByRole('button')
        .map((button) => button.textContent?.trim() || button.getAttribute('aria-label')),
    ).toEqual(['Passkey', 'About passkeys', 'Login file', 'About login files']);
    expect(screen.getByRole('button', { name: 'About passkeys' })).toHaveAccessibleDescription(/fingerprint/);
    expect(screen.getByRole('button', { name: 'About login files' })).toHaveAccessibleDescription(
      /Anyone who has the file can sign in as you/,
    );
    // Each way's buttons wait behind its card.
    expect(screen.queryByTestId('ce-passkey-wallet-create')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-login-file')).not.toBeInTheDocument();
    expect(screen.queryByText('Account uses a passkey:')).not.toBeInTheDocument();
    expect(screen.queryByText('no password')).not.toBeInTheDocument();
  });

  it('opens Create and Login from the Passkey card, and Back returns to the cards', () => {
    const handlePasskeyWalletCreate = jest.fn();
    const handlePasskeyWalletSignIn = jest.fn();
    renderBody({ handlePasskeyWalletCreate, handlePasskeyWalletSignIn });
    openPasskey();
    expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
    fireEvent.click(screen.getByTestId('ce-passkey-wallet-create'));
    fireEvent.click(screen.getByTestId('ce-passkey-wallet-sign-in'));
    expect(handlePasskeyWalletCreate).toHaveBeenCalledTimes(1);
    expect(handlePasskeyWalletSignIn).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('ce-signin-methods')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-passkey-wallet-create')).not.toBeInTheDocument();
    // The focus went with Back: the card it came from takes it.
    expect(screen.getByTestId('ce-signin-method-passkey')).toHaveFocus();
  });

  it('opens the two login file choices from the Login file card, and Back returns to the cards', () => {
    renderBody({});
    fireEvent.click(screen.getByTestId('ce-login-file-open'));
    expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-login-file')).toHaveTextContent(
      /Create login file.*Login with file if you have one\./,
    );
    expect(screen.queryByTestId('ce-passkey-wallet-create')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('ce-signin-methods')).toBeInTheDocument();
  });

  it('keeps the Passkey view through a sign-in\u2019s spinner, so a failure shows beside its buttons', () => {
    const { rerender } = render(body({}));
    openPasskey();
    rerender(body({ loginInProgress: true, passkeyMode: 'sign-in' } as Partial<Props>));
    expect(screen.getByRole('heading', { name: 'logging in...' })).toBeInTheDocument();
    rerender(
      body({
        passkeyWalletStatusMessage: 'Login failed: Passkey prompt closed or timed out. Try again.',
        passkeyWalletStatusTone: 'error',
      }),
    );
    expect(screen.getByTestId('ce-passkey-wallet-sign-in')).toBeInTheDocument();
    expect(screen.getByTestId('ce-passkey-login-file')).toBeInTheDocument();
  });

  it('shows a login file\u2019s box in place of the cards and the passkey buttons, and Back returns to where it was', () => {
    const { rerender } = render(body({}));
    openPasskey();
    rerender(body({ loginFileProtectedName: 'mine.json' }));
    expect(screen.getByTestId('ce-login-file-protected')).toHaveTextContent('mine.json has a password.');
    expect(screen.queryByTestId('ce-passkey-wallet-create')).not.toBeInTheDocument();
    rerender(body({}));
    expect(screen.getByTestId('ce-passkey-wallet-create')).toBeInTheDocument();
  });

  it('keeps the wallet notice where the account is an Ethereum wallet, and the test network\u2019s line', () => {
    renderBody({ showWalletIdentity: true, showTestnetOnly: true });
    expect(screen.getByText(/^Account is an/)).toBeInTheDocument();
    expect(screen.getByText('controlled by you')).toBeInTheDocument();
    expect(screen.getByText('test network only')).toBeInTheDocument();
    expect(screen.getByTestId('ce-signin-methods')).toBeInTheDocument();
  });
});
