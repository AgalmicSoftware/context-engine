import { createLoginPasskeyActions, type LoginPasskeyActionsDeps } from './loginAndSettingsPasskeyActions';

const ADDRESS = '0x00000000000000000000000000000000000000aa';
const mockSignInWithGoogle = jest.fn();
const mockOpenGoogleWindow = jest.fn();
const mockStartInTab = jest.fn();
const mockPreferTab = jest.fn();
const mockEditor = jest.fn();
jest.mock('../../utilities/session/googleTab', () => ({
  googleTabMayLoseEdits: () => mockEditor(),
  preferGoogleTab: () => mockPreferTab(),
  startGoogleTabSignIn: (...args: unknown[]) => mockStartInTab(...args),
}));
const mockCloseGoogleWindow = jest.fn();
const mockRemember = jest.fn();
const mockForget = jest.fn();
let mockKept: { address: string; email: string } | null = null;

jest.mock('../../utilities/session/googleSignIn', () => ({
  googleClientId: () => 'client-1',
  openGoogleWindow: () => mockOpenGoogleWindow(),
  closeGoogleWindow: (...args: unknown[]) => mockCloseGoogleWindow(...args),
  readGoogleKeptAccount: (account?: string) => (!account || mockKept?.address === account ? mockKept : null),
  forgetGoogleKeptAccount: () => mockForget(),
  rememberGoogleKeptAccount: (...args: unknown[]) => mockRemember(...args),
}));
jest.mock('../../utilities/session/googleLoginFile', () => ({
  signInWithGoogle: (...args: unknown[]) => mockSignInWithGoogle(...args),
}));

const makeActions = () => {
  let actionId = 0;
  const deps = {
    accountLogError: jest.fn(),
    changeAccount: jest.fn(),
    clearAllWorkerSessionTokens: jest.fn(),
    getAccount: () => '',
    getErrorMessage: (error: unknown) => String((error as Error)?.message || ''),
    getProvider: () => null,
    getTargetNetwork: () => ({ id: 11155420, name: 'OP Sepolia' }),
    isCurrentAction: (id: number) => id === actionId,
    normalizeAccountForComparison: (account: unknown) => String(account || '').toLowerCase(),
    notifyInfo: jest.fn(),
    passkeyWallet: {
      cancelPasskeyWalletOperation: jest.fn(),
      createPasskeyWallet: jest.fn(),
      setPasskeyWalletChain: jest.fn(),
      signInWithLoginFile: jest.fn(),
      unlockPasskeyWallet: jest.fn(),
    },
    setActionMode: jest.fn(),
    setStatus: jest.fn(),
    startAction: () => (actionId += 1),
    updateLoginInfo: jest.fn(),
  } satisfies LoginPasskeyActionsDeps;
  return { actions: createLoginPasskeyActions(deps), deps };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockKept = null;
  mockPreferTab.mockReturnValue(false);
  mockEditor.mockReturnValue(false);
});

describe('Continue with Google, in the log-in window', () => {
  it.each([true, false])('starts in the same tab on a phone or a blocked popup (mobile = %s)', async (mobile) => {
    mockPreferTab.mockReturnValue(mobile);
    mockOpenGoogleWindow.mockReturnValue(null);
    const { actions, deps } = makeActions();
    await actions.handleGoogleSignIn();
    expect(mockOpenGoogleWindow).toHaveBeenCalledTimes(mobile ? 0 : 1);
    expect(mockStartInTab).toHaveBeenCalledWith('client-1');
    expect(mockSignInWithGoogle).not.toHaveBeenCalled();
    expect(deps.changeAccount).not.toHaveBeenCalled();
    expect(deps.updateLoginInfo).not.toHaveBeenCalled();
  });

  it.each([false, true])('only leaves a blocked editor when confirmed (%s)', async (approved) => {
    mockEditor.mockReturnValue(true);
    mockOpenGoogleWindow.mockReturnValue(null);
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(approved);
    try {
      const { actions, deps } = makeActions();
      await expect(actions.handleGoogleSignIn()).resolves.toBe(false);
      expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/keys.*files.*unsaved/));
      expect(mockStartInTab).toHaveBeenCalledTimes(approved ? 1 : 0);
      expect(deps.changeAccount).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });

  it("opens Google's window in the press, signs in as a login file does, and remembers the email", async () => {
    const googleWindow = { name: 'google' };
    mockOpenGoogleWindow.mockReturnValue(googleWindow);
    mockSignInWithGoogle.mockResolvedValue({ address: ADDRESS, email: '[redacted-email]' });
    const { actions, deps } = makeActions();
    const signedIn = actions.handleGoogleSignIn();
    // Before anything is loaded or awaited: a browser opens a window only in answer to a press.
    expect(mockOpenGoogleWindow).toHaveBeenCalledTimes(1);
    expect(mockSignInWithGoogle).not.toHaveBeenCalled();
    await expect(signedIn).resolves.toBe(true);

    expect(mockSignInWithGoogle).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        googleWindow,
        signInWithLoginFile: deps.passkeyWallet.signInWithLoginFile,
      }),
    );
    expect(mockRemember).toHaveBeenCalledWith({ address: ADDRESS, email: '[redacted-email]' });
    // Its own spinner: Cancel, and where to look.
    expect(deps.setActionMode).toHaveBeenNthCalledWith(1, 'google');
    // The same kind of account as a passkey's or a chosen file's.
    expect(deps.changeAccount).toHaveBeenCalledWith(
      expect.objectContaining({ account: ADDRESS, provider: 'passkey_eoa' }),
    );
    expect(deps.updateLoginInfo).toHaveBeenLastCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'passkey_eoa',
    });
  });

  it('names no Google account, even one this browser signed in with before, so Google asks which', async () => {
    mockKept = { address: ADDRESS, email: '[redacted-email]' };
    mockSignInWithGoogle.mockResolvedValue({ address: ADDRESS, email: '[redacted-email]' });
    const { actions } = makeActions();
    await actions.handleGoogleSignIn();
    expect(mockSignInWithGoogle.mock.calls[0][0].loginHint).toBeUndefined();
    expect(mockForget).not.toHaveBeenCalled();
  });

  it('forgets the noted Google account when someone signs in another way to another account', async () => {
    mockKept = { address: ADDRESS, email: '[redacted-email]' };
    const { actions, deps } = makeActions();
    // The same account, by its file: the note still holds.
    deps.passkeyWallet.signInWithLoginFile.mockResolvedValue(ADDRESS);
    await actions.handleLoginFileSignIn('file text');
    expect(mockForget).not.toHaveBeenCalled();
    deps.passkeyWallet.unlockPasskeyWallet.mockResolvedValue('0x00000000000000000000000000000000000000bb');
    await actions.handlePasskeyWalletSignIn();
    expect(mockForget).toHaveBeenCalledTimes(1);
  });

  it('says why it failed, signs no one in, and leaves no window behind', async () => {
    const googleWindow = { name: 'google' };
    mockOpenGoogleWindow.mockReturnValue(googleWindow);
    mockSignInWithGoogle.mockRejectedValue(
      new Error('Google could not be reached. Check your connection, then try again.'),
    );
    const { actions, deps } = makeActions();
    await expect(actions.handleGoogleSignIn()).resolves.toBe(false);
    expect(mockCloseGoogleWindow).toHaveBeenCalledWith(googleWindow);
    expect(mockRemember).not.toHaveBeenCalled();
    expect(deps.changeAccount).not.toHaveBeenCalled();
    expect(deps.setStatus).toHaveBeenLastCalledWith({
      passkeyWalletStatusMessage: 'Login failed: Google could not be reached. Check your connection, then try again.',
      passkeyWalletStatusTone: 'error',
    });
  });

  it('stops waiting for Google on Cancel, and a late answer signs no one in', async () => {
    let finish: (value: { address: string; email: string }) => void = () => undefined;
    mockSignInWithGoogle.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { actions, deps } = makeActions();
    const signedIn = actions.handleGoogleSignIn();
    await Promise.resolve();
    await Promise.resolve();
    const { signal } = mockSignInWithGoogle.mock.calls[0][0] as { signal: AbortSignal };
    expect(signal.aborted).toBe(false);
    actions.cancelPasskeyWalletAction();
    expect(signal.aborted).toBe(true);
    finish({ address: ADDRESS, email: '[redacted-email]' });
    await expect(signedIn).resolves.toBe(false);
    expect(deps.changeAccount).not.toHaveBeenCalled();
  });
});
