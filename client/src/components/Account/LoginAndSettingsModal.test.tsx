import { act, fireEvent, render, screen, within } from '@testing-library/react';
jest.mock('wagmi/actions', () => ({ disconnect: jest.fn(async () => {}) }));
import {
  clearAgentClientLoginEnvelope,
  readAgentClientLoginEnvelope,
  writeAgentClientLoginEnvelope,
} from '../../utilities/session/agentClientLogin';
import { cacheAgentClientLoginEnvelope } from '../OnePageSession/onePageSessionAgentController';
import { ethers } from 'ethers';
import { useEffect } from 'react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import { LoginAndSettingsModal } from './LoginAndSettingsModal';
import LoginButton from './LoginButton';
import { PASSKEY_STOPPED_MESSAGE } from './loginAndSettingsPasskeyActions';
import sessionStateReducer from '../../reducers/sessionStateReducer';
import { toggleLoginModal, updateLoginInfo } from '../../actions/sessionStateActions';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as passkeyWallet from '../../wallet/passkeyWallet.js';
import { checkSponsoredAccess } from '../../utilities/web3/sponsoredAccess.js';
import { refreshSessionRegistryFieldsCache } from '../../utilities/web3/sessionRegistry.js';
import { readWorkerResourcePresence } from '../../utilities/worker/workerResourcePresence';
import contractScripts from '../../utilities/web3/chainGateway.js';
import {
  getDemoSessionConfigBySlug,
  getAllSessionSlugs,
  getSessionConfigBySlugOrDefault,
  getSessionNetwork,
  getProviderLocation,
} from '../../utilities/web3/chainGateway.js';
import { getWorkerSessionToken, clearAllWorkerSessionTokens } from '../../utilities/worker/workerAuth.js';
import { notify } from '../../utilities/ui/notify.js';
import * as sessionScanScope from '../../utilities/session/sessionScanScope.js';
import { baseSepolia, getDefaultHttpRpc } from '../../variables/chains.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';

jest.mock('@rainbow-me/rainbowkit', () => ({
  ConnectButton: () => null,
}));

jest.mock('../HooksHOC/withWagmiBridge', () => ({
  WagmiHooksHOC: (Comp: any) => Comp,
}));

jest.mock('../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  default: {
    getProviderLocation: jest.fn(() => ({})),
    sendTestnetFunds: jest.fn(),
  },
  getProviderLocation: jest.fn(() => ({})),
  getDemoSessionConfigBySlug: jest.fn(() => null),
  getSessionNetwork: jest.fn(() => ({ id: 84532, chainId: 84532, name: 'Base Sepolia' })),
  getSessionConfigBySlugOrDefault: jest.fn(() => ({})),
  getAllSessionSlugs: jest.fn(() => []),
}));

jest.mock('../../wallet/passkeyWallet.js', () => ({
  getPasskeyWalletChain: jest.fn(() => null),
  setPasskeyWalletChain: jest.fn(),
  restorePasskeyWalletSession: jest.fn(async () => null),
  createPasskeyWallet: jest.fn(async () => '0x1111111111111111111111111111111111111111'),
  unlockPasskeyWallet: jest.fn(async () => '0x1111111111111111111111111111111111111111'),
  signInWithLoginFile: jest.fn(async () => '0x2222222222222222222222222222222222222222'),
  createLoginFile: jest.fn(() => ({ name: 'ContextEngine-Login-November23-2026-1003PM.json', text: '{}' })),
  createProtectedLoginFile: jest.fn(async (_password: string) => ({
    name: 'ContextEngine-Login-November23-2026-1004PM.json',
    text: '{"protected":true}',
  })),
  isLoginFileProtected: jest.fn((text: string) => /"protected":true/.test(text)),
  logoutPasskeyWallet: jest.fn(),
  cancelPasskeyWalletOperation: jest.fn(),
}));

jest.mock('../../utilities/ai/aiSettings.js', () => {
  const actual = jest.requireActual('../../utilities/ai/aiSettings.js') as Record<string, unknown>;
  return {
    __esModule: true,
    ...actual,
    getSessionAiSettings: jest.fn(() => null),
    getLocalAiSettings: jest.fn(() => ({
      useLocal: false,
      providers: {
        anthropic: { apiKey: '' },
        openai: { apiKey: '' },
        custom: { rpcUrl: '' },
      },
    })),
    saveLocalAiSettings: jest.fn(),
    clearLocalAiSettings: jest.fn(),
    deriveAiPreset: jest.fn(() => 'gpt-6-astra'),
  };
});

jest.mock('../../utilities/session/resourceKeys.js', () => ({
  getLocalSessionResourceKeys: jest.fn(() => ({})),
  saveLocalResourceKeys: jest.fn(),
  clearLocalResourceKeys: jest.fn(),
}));

jest.mock('../../utilities/web3/sponsoredAccess.js', () => ({
  checkSponsoredAccess: jest.fn(async () => ({ status: 'unknown' })),
}));

jest.mock('../../utilities/web3/sessionRegistry.js', () => ({
  refreshSessionRegistryFieldsCache: jest.fn(async () => null),
  sessionRegistryUtils: {
    normalizeSlug: (slug: unknown) =>
      String(slug ?? '')
        .trim()
        .toLowerCase(),
  },
}));

jest.mock('../../utilities/worker/workerResourcePresence', () => ({
  readWorkerResourcePresence: jest.fn(async () => null),
}));

jest.mock('../../utilities/worker/workerAuth.js', () => ({
  getWorkerSessionToken: jest.fn(async () => null),
  clearAllWorkerSessionTokens: jest.fn(),
}));

jest.mock('../../utilities/ui/notify.js', () => ({
  notify: {
    info: jest.fn(),
  },
}));

jest.mock('../../utilities/session/sessionScanScope.js', () => ({
  normalizeSessionScanScope: jest.fn((value) => value || 'all'),
  normalizeSessionScanSlugs: jest.fn((value) => value || []),
  readSessionScanScope: jest.fn(() => 'all'),
  readSessionScanSlugs: jest.fn(() => []),
}));

jest.mock('../../utilities/cache/cacheScripts.js', () => ({
  initCacheManager: jest.fn(async () => undefined),
  listNamespaceEntriesSync: jest.fn(() => []),
  removeCache: jest.fn(async () => true),
  clearCacheNamespace: jest.fn(async () => true),
}));

const LoginAndSettingsModalSubject = LoginAndSettingsModal as any;
const mockedCacheScripts = cacheScripts as any;
const mockedPasskeyWallet = passkeyWallet as any;
const mockedCheckSponsoredAccess = checkSponsoredAccess as any;
const mockedRefreshSessionRegistryFieldsCache = refreshSessionRegistryFieldsCache as any;
const mockedReadWorkerResourcePresence = readWorkerResourcePresence as any;
const mockedContractScripts = contractScripts as any;
const mockedGetDemoSessionConfigBySlug = getDemoSessionConfigBySlug as any;
const mockedGetAllSessionSlugs = getAllSessionSlugs as any;
const mockedGetSessionConfigBySlugOrDefault = getSessionConfigBySlugOrDefault as any;
const mockedGetSessionNetwork = getSessionNetwork as any;
const mockedSessionScanScope = sessionScanScope as any;
const mockedNotify = notify as any;

const buildProps = (overrides: Record<string, any> = {}) => ({
  changeAccount: jest.fn(),
  toggleLoginModal: jest.fn(),
  updateLoginInfo: jest.fn(),
  changeFocusedTab: jest.fn(),
  changeActiveSessionSlug: jest.fn(),
  updateGlobalSessionSelection: jest.fn(),
  primarySessionExplicit: false,
  selectedSessionScope: 'active',
  selectedSessionSlugs: [],
  provider: 'wagmi',
  loginModalFocus: '',
  loginComplete: false,
  network: { id: 84532, chainId: 84532, name: 'Base Sepolia' },
  ...overrides,
});

const treeHasPropValue = (node: any, propName: string, expected: any): boolean => {
  if (node == null) return false;
  if (Array.isArray(node)) return node.some((child) => treeHasPropValue(child, propName, expected));
  if (typeof node !== 'object') return false;
  if (node?.props?.[propName] === expected) return true;
  // Walk every element-valued prop, not only children (e.g. a strip's sessionControl).
  return Object.values(node?.props || {}).some((value) => treeHasPropValue(value, propName, expected));
};

const PASSKEY_ADDRESS = '0x1111111111111111111111111111111111111111';
const WAGMI_ADDRESS = '0x2222222222222222222222222222222222222222';
const ALT_PASSKEY_ADDRESS = '0x3333333333333333333333333333333333333333';
const buildRegistryFundingConfig = (slug = '', chainId = 84532) => {
  const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
  if (sessionModeProfile.evm.registryChainId !== chainId) {
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  }
  sessionModeProfile.evm.registryChainId = chainId;
  return {
    slug,
    networkChainId: chainId,
    sessionModeProfile,
    __registry: {
      registryChainId: chainId,
      adminAddress: '0x00000000000000000000000000000000000000aa',
    },
  };
};
const buildPureWorkerConfig = (slug = 'demo-sh') => ({
  slug,
  networkChainId: 11155420,
  corsWorkerUrl: `https://${slug}.example.test`,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
});
const enableRegistryFundingForAllSessions = () => {
  mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: string) =>
    buildRegistryFundingConfig(String(slug || '')),
  );
};

const mountClassSubject = (subject: any) => {
  subject._isMounted = true;
  subject.setState = (nextState: any, cb?: () => void) => {
    const update = typeof nextState === 'function' ? nextState(subject.state, subject.props) : nextState;
    subject.state = { ...subject.state, ...(update || {}) };
    if (typeof cb === 'function') cb();
  };
  return subject;
};

// A passkey is tried from the Passkey card's view, where what failed then shows beside the passkey buttons. These
// tests call the handlers themselves, so they choose the card's view the same way.
const inPasskeyView = <T extends { setState: (state: object) => void }>(subject: T): T => {
  subject.setState({ signInMethod: 'passkey' });
  return subject;
};

describe('LoginAndSettingsModal cache clearing performance guards', () => {
  it('leaves the active passkey account in place with a browser wallet connected', async () => {
    const props = buildProps({
      provider: 'passkey_eoa',
      account: PASSKEY_ADDRESS,
      loginComplete: true,
      wagmiAddress: WAGMI_ADDRESS,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
    await subject.updateStateUponWagmiLogin();
    expect(props.changeAccount).not.toHaveBeenCalled();
    expect(props.updateLoginInfo).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockedRefreshSessionRegistryFieldsCache.mockResolvedValue(null);
    mockedReadWorkerResourcePresence.mockResolvedValue(null);
    mockedGetSessionConfigBySlugOrDefault.mockReturnValue({});
    mockedGetDemoSessionConfigBySlug.mockReturnValue(null);
    localStorage.clear();
    mockedGetSessionNetwork.mockReturnValue({ id: 84532, chainId: 84532, name: 'Base Sepolia' });
    window.history.replaceState({}, '', '/');
  });

  it('keeps the class identity without the legacy statics helper', () => {
    expect(LoginAndSettingsModalSubject.displayName).toBe('LoginAndSettingsModal');
    expect(LoginAndSettingsModalSubject.propTypes).toBeUndefined();
    expect(LoginAndSettingsModalSubject.defaultProps).toBeUndefined();
  });

  it('does not update local state after unmount while session restore is pending', async () => {
    let resolveRestore!: (value: string | null) => void;
    mockedPasskeyWallet.restorePasskeyWalletSession.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRestore = resolve;
        }),
    );

    const subject = new LoginAndSettingsModalSubject(buildProps());
    const setStateSpy = jest.fn();
    subject.setState = setStateSpy;

    const mountPromise = subject.componentDidMount();
    subject.componentWillUnmount();

    resolveRestore(null);
    await mountPromise;

    expect(mockedPasskeyWallet.restorePasskeyWalletSession).toHaveBeenCalledTimes(1);
    expect(mockedPasskeyWallet.restorePasskeyWalletSession).toHaveBeenCalledWith({ requireSigner: false });
    expect(setStateSpy).not.toHaveBeenCalled();
  });

  // Closed with its X on "creating passkey..." or "logging in..." by someone not yet signed in, so the store names
  // no provider: the step stops, the navbar's LOG IN works again, a late answer signs no one in, and the dialog opens
  // next with how to finish. The store and LOG IN are the app's own.
  it.each([
    ['create', 'handlePasskeyWalletCreate', 'createPasskeyWallet'],
    ['sign-in', 'handlePasskeyWalletSignIn', 'unlockPasskeyWallet'],
  ])(
    'stops a passkey %s left on its spinner when the dialog closes, and gives LOG IN back',
    async (mode, handler, call) => {
      let answer!: (address: string) => void;
      mockedPasskeyWallet[call].mockImplementationOnce(() => new Promise<string>((resolve) => (answer = resolve)));
      const store = createStore(combineReducers({ sessionState: sessionStateReducer }), applyMiddleware(thunk));
      render(
        <Provider store={store}>
          <LoginButton launchAccountModal={jest.fn()} />
        </Provider>,
      );
      const logIn = screen.getByTestId('ce-account-login-button');
      const props = buildProps({
        provider: null,
        updateLoginInfo: (payload: unknown) => store.dispatch(updateLoginInfo(payload) as any),
      });
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
      let step!: Promise<boolean>;
      act(() => {
        step = subject[handler]();
      });
      expect(subject.state.passkeyMode).toBe(mode);
      expect(logIn).toBeDisabled();
      // As react-redux passes it after the dispatch.
      subject.props = { ...props, loginInProgress: store.getState().sessionState.loginInProgress };
      act(() => subject.componentWillUnmount());
      expect(mockedPasskeyWallet.cancelPasskeyWalletOperation).toHaveBeenCalledTimes(1);
      expect(logIn).toBeEnabled();
      expect(logIn).toHaveTextContent('LOG IN');
      answer(PASSKEY_ADDRESS);
      await expect(step).resolves.toBe(false);
      expect(props.changeAccount).not.toHaveBeenCalled();
      expect(store.getState().sessionState).toMatchObject({ loginInProgress: false, loginComplete: false });
      const reopened = new LoginAndSettingsModalSubject(buildProps());
      const setState = jest.fn();
      reopened.setState = setState;
      await reopened.componentDidMount();
      reopened.componentWillUnmount();
      expect(setState).toHaveBeenCalledWith({
        passkeyWalletStatusMessage: PASSKEY_STOPPED_MESSAGE,
        passkeyWalletStatusTone: '',
      });
    },
  );

  // The interview panel closes the dialog from an effect once the person is signed in (SessionInterviewPanel.tsx),
  // and the navbar renders it only while the store says it is open, with the store's sign-in flags. So the dialog has
  // the finished step before it goes: closing it then must neither stop the wallet nor undo the sign-in.
  it('keeps a passkey sign-in whose dialog is closed as soon as it ends', async () => {
    let answer!: (address: string) => void;
    mockedPasskeyWallet.unlockPasskeyWallet.mockImplementationOnce(
      () => new Promise<string>((resolve) => (answer = resolve)),
    );
    const store = createStore(combineReducers({ sessionState: sessionStateReducer }), applyMiddleware(thunk));
    store.dispatch(toggleLoginModal(true) as any);
    const props = buildProps({
      provider: null,
      updateLoginInfo: (payload: unknown) => store.dispatch(updateLoginInfo(payload) as any),
    });
    // The dialog's own mounting, props, state and unmounting, without its markup, whose other parts need the app's
    // session data.
    const DialogWithoutMarkup: any = class extends LoginAndSettingsModalSubject {
      render() {
        return null;
      }
    };
    let dialog: any = null;
    const DialogWhileOpen = () => {
      const { loginModalToggled, loginInProgress, loginComplete } = useSelector((state: any) => state.sessionState);
      const dispatch = useDispatch();
      useEffect(() => {
        if (loginComplete && loginModalToggled) dispatch(toggleLoginModal(false) as any);
      }, [dispatch, loginComplete, loginModalToggled]);
      return loginModalToggled ? (
        <DialogWithoutMarkup
          {...props}
          loginModalToggled
          loginInProgress={loginInProgress}
          loginComplete={loginComplete}
          ref={(instance: unknown) => {
            if (instance) dialog = instance;
          }}
        />
      ) : null;
    };
    render(
      <Provider store={store}>
        <DialogWhileOpen />
      </Provider>,
    );
    let step!: Promise<boolean>;
    act(() => {
      step = dialog.handlePasskeyWalletSignIn();
    });
    expect(store.getState().sessionState.loginInProgress).toBe(true);
    await act(async () => {
      answer(PASSKEY_ADDRESS);
      await step;
    });
    await expect(step).resolves.toBe(true);
    expect(dialog._isMounted).toBe(false);
    expect(mockedPasskeyWallet.cancelPasskeyWalletOperation).not.toHaveBeenCalled();
    expect(store.getState().sessionState).toMatchObject({
      loginModalToggled: false,
      loginInProgress: false,
      loginComplete: true,
    });
    expect(props.changeAccount).toHaveBeenCalledWith(expect.objectContaining({ account: PASSKEY_ADDRESS }));
  });

  // Signed out while a passkey step waits, then another kind of sign-in in the same open dialog: that one is not
  // a passkey step, so closing the dialog on its spinner leaves it running.
  it('forgets a passkey step at sign-out, so a later wallet sign-in is not stopped by closing the dialog', () => {
    mockedPasskeyWallet.unlockPasskeyWallet.mockImplementationOnce(() => new Promise(() => {}));
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps({ provider: null })));
    void subject.handlePasskeyWalletSignIn();
    expect(subject.state.passkeyMode).toBe('sign-in');
    subject._lastAuthResetGeneration = -1;
    subject.resetClientAuthState();
    expect(subject.state.passkeyMode).toBe('');
    subject.props = { ...subject.props, provider: 'wagmi', loginInProgress: true };
    subject.componentWillUnmount();
    expect(mockedPasskeyWallet.cancelPasskeyWalletOperation).not.toHaveBeenCalled();
  });

  it('leaves another wallet’s sign-in running when the dialog closes', () => {
    const props = buildProps({ provider: 'wagmi', loginInProgress: true });
    mountClassSubject(new LoginAndSettingsModalSubject(props)).componentWillUnmount();
    expect(mockedPasskeyWallet.cancelPasskeyWalletOperation).not.toHaveBeenCalled();
    expect(props.updateLoginInfo).not.toHaveBeenCalled();
  });

  it('hydrates passkey wallet login state from stored session metadata on mount without forcing signer restore', async () => {
    mockedPasskeyWallet.restorePasskeyWalletSession.mockResolvedValueOnce(PASSKEY_ADDRESS);
    const props = buildProps({
      provider: 'none',
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));

    await subject.componentDidMount();

    expect(mockedPasskeyWallet.restorePasskeyWalletSession).toHaveBeenCalledWith({ requireSigner: false });
    expect(props.changeAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        account: PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
      }),
    );
    expect(props.updateLoginInfo).toHaveBeenCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'passkey_eoa',
    });
  });

  it('does not let pending passkey wallet restore overwrite explicit sign-in', async () => {
    let resolveRestore!: (value: string | null) => void;
    mockedPasskeyWallet.restorePasskeyWalletSession.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRestore = resolve;
        }),
    );
    mockedPasskeyWallet.unlockPasskeyWallet.mockResolvedValueOnce(ALT_PASSKEY_ADDRESS);
    const props = buildProps({
      provider: 'none',
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));

    const mountPromise = subject.componentDidMount();
    await subject.handlePasskeyWalletSignIn();
    resolveRestore(PASSKEY_ADDRESS);
    await mountPromise;

    expect(mockedPasskeyWallet.unlockPasskeyWallet).toHaveBeenCalledTimes(1);
    expect(mockedPasskeyWallet.unlockPasskeyWallet).toHaveBeenCalledWith({ selectCredential: true });
    expect(props.changeAccount).toHaveBeenCalledTimes(1);
    expect(props.changeAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        account: ALT_PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
      }),
    );
    expect(props.changeAccount).not.toHaveBeenCalledWith(
      expect.objectContaining({
        account: PASSKEY_ADDRESS,
      }),
    );
  });

  it('does not let stale passkey wallet sign-in completion overwrite logout', async () => {
    let resolveLogin!: (value: string) => void;
    mockedPasskeyWallet.unlockPasskeyWallet.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    const props = buildProps({
      provider: 'none',
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));

    const signInPromise = subject.handlePasskeyWalletSignIn();
    await subject.handleLogout();
    resolveLogin(ALT_PASSKEY_ADDRESS);
    await signInPromise;

    expect(mockedPasskeyWallet.unlockPasskeyWallet).toHaveBeenCalledTimes(1);
    expect(props.changeAccount).toHaveBeenCalledTimes(1);
    expect(props.changeAccount).toHaveBeenCalledWith({});
    expect(props.changeAccount).not.toHaveBeenCalledWith(
      expect.objectContaining({
        account: ALT_PASSKEY_ADDRESS,
      }),
    );
    expect(props.updateLoginInfo).not.toHaveBeenLastCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'passkey_eoa',
    });
  });

  it('does not let stale passkey wallet sign-in completion overwrite a Wagmi login', async () => {
    let resolveLogin!: (value: string) => void;
    mockedPasskeyWallet.unlockPasskeyWallet.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveLogin = resolve;
        }),
    );
    const props = buildProps({
      account: '',
      provider: 'none',
      wagmiAddress: '',
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));

    const signInPromise = subject.handlePasskeyWalletSignIn();
    subject.props = {
      ...subject.props,
      wagmiAddress: WAGMI_ADDRESS,
      wagmiNetwork: { id: 84532, chainId: 84532, name: 'Base Sepolia' },
    };
    await subject.updateStateUponWagmiLogin();
    resolveLogin(ALT_PASSKEY_ADDRESS);
    await signInPromise;

    expect(mockedPasskeyWallet.unlockPasskeyWallet).toHaveBeenCalledTimes(1);
    expect(props.changeAccount).toHaveBeenCalledTimes(1);
    expect(props.changeAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        account: WAGMI_ADDRESS,
        provider: 'wagmi',
      }),
    );
    expect(props.changeAccount).not.toHaveBeenCalledWith(
      expect.objectContaining({
        account: ALT_PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
      }),
    );
    expect(props.updateLoginInfo).toHaveBeenLastCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'wagmi',
    });
  });

  it('releases the token login form when another account signs in during exchange', () => {
    const previous = buildProps({ account: '', provider: 'none', loginComplete: false });
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          provider: 'passkey_eoa',
          loginComplete: true,
        }),
      ),
    );
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.state = { ...subject.state, agentTokenStatus: 'loading' };
    subject.componentDidUpdate(previous, subject.state);
    expect(subject.state.agentTokenStatus).toBe('');
  });

  it('does not prefetch worker auth when loginComplete flips true after restore', () => {
    const prevProps = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
      loginComplete: false,
    });
    const nextProps = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
      loginComplete: true,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();

    subject.componentDidUpdate(prevProps, subject.state);

    expect(getWorkerSessionToken).not.toHaveBeenCalled();
  });

  it('keeps Settings open when passive passkey restoration completes', () => {
    jest.useFakeTimers();
    try {
      const prevProps = buildProps({
        account: PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
        loginComplete: false,
        loginModalToggled: true,
      });
      const nextProps = buildProps({
        account: PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
        loginComplete: true,
        loginModalToggled: true,
      });
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
      subject.checkAndSendTestFundsIfNeeded = jest.fn();

      subject.componentDidUpdate(prevProps, subject.state);
      jest.advanceTimersByTime(1000);

      expect(nextProps.toggleLoginModal).not.toHaveBeenCalled();
      expect(subject.state.firstModalAfterLogin).toBe(false);
      expect(treeHasPropValue(subject.render(), 'viewAddress', PASSKEY_ADDRESS)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('auto-closes after an explicit passkey Create or Login action completes', () => {
    jest.useFakeTimers();
    try {
      const prevProps = buildProps({
        account: PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
        loginComplete: false,
        loginModalToggled: true,
      });
      const nextProps = buildProps({
        account: PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
        loginComplete: true,
        loginModalToggled: true,
      });
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
      subject.checkAndSendTestFundsIfNeeded = jest.fn();
      subject.startPurposefulPasskeyWalletAction();

      // The first render precedes componentDidUpdate. A private session may reload
      // immediately, so even that render must avoid mounting the account panels.
      const account = jest.spyOn(subject, 'getModalDisplay');
      const settings = jest.spyOn(subject, 'getSettingsDisplay');
      expect(treeHasPropValue(subject.render(), 'role', 'status')).toBe(true);
      subject.componentDidUpdate(prevProps, subject.state);

      expect(subject.state.firstModalAfterLogin).toBe(true);
      expect(treeHasPropValue(subject.render(), 'role', 'status')).toBe(true);
      expect(account).not.toHaveBeenCalled();
      expect(settings).not.toHaveBeenCalled();
      expect(nextProps.toggleLoginModal).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1000);

      expect(nextProps.toggleLoginModal).toHaveBeenCalledWith(false);
      expect(subject.state.firstModalAfterLogin).toBe(false);
      expect(treeHasPropValue(subject.render(), 'viewAddress', PASSKEY_ADDRESS)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(['AI prompt', 'automatic test funds'])('keeps the account controls for %s', async (reason) => {
    jest.useFakeTimers();
    try {
      const props = buildProps({
        account: PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
        loginComplete: true,
        loginModalToggled: true,
      });
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
      subject.checkAndSendTestFundsIfNeeded = jest.fn();
      subject.startPurposefulPasskeyWalletAction();
      const prompt = reason === 'AI prompt';
      subject.setState({ agentPromptRequested: prompt });
      expect(treeHasPropValue(subject.render(), 'viewAddress', PASSKEY_ADDRESS)).toBe(prompt);
      subject.componentDidUpdate({ ...props, loginComplete: false }, subject.state);
      if (!prompt) {
        mockedContractScripts.sendTestnetFunds.mockResolvedValueOnce({ txHash: '0xfeed1234' });
        await subject.requestTestFunds({ source: 'auto' });
        expect(subject.state.sentTxHash).toBe('0xfeed1234');
      }
      jest.advanceTimersByTime(1000);
      expect(props.toggleLoginModal).not.toHaveBeenCalled();
      expect(treeHasPropValue(subject.render(), 'viewAddress', PASSKEY_ADDRESS)).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses the explicit worker route slug when requesting a passkey session token', async () => {
    const sessionConfig = {
      slug: 'worker-login',
      sessionId: '0x33333333333333333333333333333333',
    };
    mockedGetSessionConfigBySlugOrDefault.mockReturnValue(sessionConfig);
    window.history.replaceState({}, '', '/session/worker-login?worker=https%3A%2F%2Fworker-login.example.com');
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          provider: 'passkey_eoa',
          loginComplete: true,
          activeSessionSlug: 'stale-registry-session',
        }),
      ),
    );

    await subject.ensureWorkerSessionToken();

    expect(getWorkerSessionToken).toHaveBeenCalledWith({
      sessionConfig,
      sessionSlug: 'worker-login',
      context: {
        account: PASSKEY_ADDRESS,
        providerLike: 'passkey_eoa',
        chainId: 84532,
      },
    });
  });

  it('adds the target network with a non-PATH RPC URL', async () => {
    const originalEthereum = window.ethereum;
    const request = jest.fn().mockResolvedValue(undefined);
    (window as any).ethereum = { request };
    try {
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
      subject.getTargetNetwork = jest.fn(() => baseSepolia);

      await subject.addCorrectNetwork();

      expect(request).toHaveBeenCalledWith({
        method: 'wallet_addEthereumChain',
        params: [
          expect.objectContaining({
            rpcUrls: [getDefaultHttpRpc(84532, { allowPath: false })],
          }),
        ],
      });
    } finally {
      (window as any).ethereum = originalEthereum;
    }
  });

  it('retries switching after adding an unknown target network', async () => {
    const originalEthereum = window.ethereum;
    const request = jest
      .fn()
      .mockRejectedValueOnce({ code: 4902 })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    (window as any).ethereum = { request };
    try {
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
      subject.getTargetNetwork = jest.fn(() => baseSepolia);

      await subject.switchToCorrectNetwork();

      expect(request).toHaveBeenNthCalledWith(1, {
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x14a34' }],
      });
      expect(request).toHaveBeenNthCalledWith(2, {
        method: 'wallet_addEthereumChain',
        params: [
          expect.objectContaining({
            chainId: '0x14a34',
            rpcUrls: [getDefaultHttpRpc(84532, { allowPath: false })],
          }),
        ],
      });
      expect(request).toHaveBeenNthCalledWith(3, {
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x14a34' }],
      });
    } finally {
      (window as any).ethereum = originalEthereum;
    }
  });

  it('does not let a pure Worker session legacy chain drive target resolution or passkey resync', () => {
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: string) =>
      slug === 'demo-sh' ? buildPureWorkerConfig() : buildRegistryFundingConfig(slug),
    );
    mockedGetSessionNetwork.mockReturnValue({ id: 11155420, chainId: 11155420, name: 'OP Sepolia' });
    const prevProps = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
      loginComplete: true,
      activeSessionSlug: 'edge',
    });
    const nextProps = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
      loginComplete: true,
      activeSessionSlug: 'demo-sh',
      network: { id: 84532, chainId: 84532, name: 'Base Sepolia' },
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadAiSettings = jest.fn();
    subject.loadResourceKeys = jest.fn();
    subject.loadSponsoredAccess = jest.fn();
    subject.syncPasskeyWalletChain = jest.fn();

    expect(subject.getTargetNetwork()).toEqual(expect.objectContaining({ id: 84532 }));
    expect(mockedGetSessionNetwork).not.toHaveBeenCalled();

    subject.componentDidUpdate(prevProps, subject.state);

    expect(subject.checkAndSendTestFundsIfNeeded).toHaveBeenCalledTimes(1);
    expect(subject.loadAiSettings).toHaveBeenCalledTimes(1);
    expect(subject.loadResourceKeys).toHaveBeenCalledTimes(1);
    expect(subject.loadSponsoredAccess).toHaveBeenCalledTimes(1);
    expect(subject.syncPasskeyWalletChain).not.toHaveBeenCalled();
    expect(getWorkerSessionToken).not.toHaveBeenCalled();
  });

  it('preserves passkey resync when navigating to a validated on-chain session', () => {
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: string) => buildRegistryFundingConfig(slug, 84532));
    const prevProps = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
      loginComplete: true,
      activeSessionSlug: 'edge',
    });
    const nextProps = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
      loginComplete: true,
      activeSessionSlug: 'registry',
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadAiSettings = jest.fn();
    subject.loadResourceKeys = jest.fn();
    subject.loadSponsoredAccess = jest.fn();
    subject.syncPasskeyWalletChain = jest.fn();

    subject.componentDidUpdate(prevProps, subject.state);

    expect(subject.syncPasskeyWalletChain).toHaveBeenCalledWith(expect.objectContaining({ id: 84532 }));
  });

  it('opens the AI config settings section from a focused login modal payload', () => {
    const prevProps = buildProps({
      loginModalToggled: false,
      loginModalFocus: '',
      loginComplete: true,
    });
    const nextProps = buildProps({
      loginModalToggled: true,
      loginModalFocus: 'ai-config',
      loginComplete: true,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadSponsoredAccess = jest.fn();
    subject.state.aiSettingsOpen = false;
    subject.state.preLoginSettingsOpen = false;
    subject.state.preLoginConfigOpen = false;
    subject.state.aiSettingsSectionsOpen = { aiConfig: false };

    subject.componentDidUpdate(prevProps, subject.state);

    expect(subject.state.aiSettingsOpen).toBe(true);
    expect(subject.state.preLoginSettingsOpen).toBe(true);
    expect(subject.state.preLoginConfigOpen).toBe(true);
    expect(subject.state.aiSettingsSectionsOpen.aiConfig).toBe(true);
    expect(nextProps.toggleLoginModal).toHaveBeenCalledWith({ isOpen: true, focus: '' });
  });

  it('does not force AI config when the settings modal opens without a focus hint after recovery focus was consumed', () => {
    const prevProps = buildProps({
      loginModalToggled: false,
      loginModalFocus: '',
      loginComplete: true,
    });
    const nextProps = buildProps({
      loginModalToggled: true,
      loginModalFocus: '',
      loginComplete: true,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadSponsoredAccess = jest.fn();
    subject.state.aiSettingsOpen = false;
    subject.state.preLoginSettingsOpen = false;
    subject.state.preLoginConfigOpen = false;
    subject.state.aiSettingsSectionsOpen = { aiConfig: false };

    subject.componentDidUpdate(prevProps, subject.state);

    expect(subject.state.aiSettingsOpen).toBe(false);
    expect(subject.state.aiSettingsSectionsOpen.aiConfig).toBe(false);
    expect(nextProps.toggleLoginModal).not.toHaveBeenCalled();
  });

  it('refreshes worker resource presence when account settings are opened', () => {
    const prevProps = buildProps({
      activeSessionSlug: 'demo-1',
      loginModalToggled: false,
    });
    const nextProps = buildProps({
      activeSessionSlug: 'demo-1',
      loginModalToggled: true,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadSponsoredAccess = jest.fn();

    subject.componentDidUpdate(prevProps, subject.state);

    expect(subject.loadSponsoredAccess).toHaveBeenCalledTimes(1);
  });

  it('coalesces simultaneous settings, account, and session sponsorship refreshes', () => {
    const prevProps = buildProps({
      account: '',
      activeSessionSlug: 'demo-1',
      loginModalToggled: false,
    });
    const nextProps = buildProps({
      account: PASSKEY_ADDRESS,
      activeSessionSlug: 'demo-2',
      loginModalToggled: true,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadSponsoredAccess = jest.fn();

    subject.componentDidUpdate(prevProps, subject.state);

    expect(subject.loadSponsoredAccess).toHaveBeenCalledTimes(1);
  });

  it('clears every namespace including entries absent from the mirror', async () => {
    mockedCacheScripts.listNamespaceEntriesSync.mockImplementation((namespace: string) => {
      if (namespace === 'questionsCache') {
        return [
          { slug: 'edge', value: { heavy: true } },
          { slug: 'edge', value: { heavy: true } },
          { slug: '', value: { heavy: true } },
        ];
      }
      return [];
    });

    const subject = new LoginAndSettingsModalSubject(buildProps());
    subject.reloadPage = jest.fn();

    await subject.handleClearAllCaches();

    expect(mockedCacheScripts.clearCacheNamespace.mock.calls.map(([namespace]: [string]) => namespace)).toEqual([
      'questionsCache',
      'surveysCache',
      'bookmarksCache',
      'filters',
      'sbtCache',
      'userCache',
    ]);
    expect(subject.reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reports an incomplete clear and does not reload', async () => {
    mockedCacheScripts.clearCacheNamespace.mockResolvedValueOnce(false);
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    subject.reloadPage = jest.fn();
    const alert = jest.spyOn(window, 'alert').mockImplementation(() => {});
    try {
      await subject.handleClearAllCaches();
      expect(subject.reloadPage).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledWith(expect.stringMatching(/could not.*clear/i));
    } finally {
      alert.mockRestore();
    }
  });

  it('deduplicates in-flight cache clear requests', async () => {
    let resolveInit!: () => void;
    mockedCacheScripts.initCacheManager.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveInit = resolve;
        }),
    );

    const subject = new LoginAndSettingsModalSubject(buildProps());
    subject.reloadPage = jest.fn();

    const first = subject.handleClearAllCaches();
    const second = subject.handleClearAllCaches();
    expect(mockedCacheScripts.initCacheManager).toHaveBeenCalledTimes(1);

    resolveInit();
    await Promise.all([first, second]);

    expect(mockedCacheScripts.initCacheManager).toHaveBeenCalledTimes(1);
    expect(subject.reloadPage).toHaveBeenCalledTimes(1);
  });

  it('renders only the current pre-login layout and does not render legacy Torus button ids', () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        loginComplete: false,
        loginInProgress: false,
      }),
    );

    const tree = subject.getModalDisplay();

    expect(treeHasPropValue(tree, 'className', 'accountWarningContainer')).toBe(true);
    // The ways in, as cards; the passkey buttons wait behind the Passkey card.
    expect(treeHasPropValue(tree, 'className', 'signInMethods')).toBe(true);
    expect(treeHasPropValue(tree, 'className', 'passkeyButtonContainer')).toBe(false);
    subject.state = { ...subject.state, signInMethod: 'passkey' };
    expect(treeHasPropValue(subject.getModalDisplay(), 'className', 'passkeyButtonContainer')).toBe(true);
    expect(treeHasPropValue(tree, 'aria-label', 'Open Crypto Login (RainbowKit)')).toBe(false);
    expect(treeHasPropValue(tree, 'id', 'inModalTorusButton')).toBe(false);
    expect(treeHasPropValue(tree, 'id', 'torusButtonContainer')).toBe(false);
  });

  it('renders the shared overview panel in the pre-login drawer while config stays collapsed by default', () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        loginComplete: false,
        loginInProgress: false,
      }),
    );
    subject.state = {
      ...subject.state,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: false,
    };

    const tree = subject.getPreLoginSettingsDisplay();

    expect(treeHasPropValue(tree, 'className', 'aiSettingsPanel')).toBe(true);
    expect(treeHasPropValue(tree, 'data-testid', 'ce-prelogin-config-panel')).toBe(false);
  });

  it('disconnects before teardown resets provider props and cannot log the wallet back in', async () => {
    const props = buildProps({ provider: 'wagmi', wagmiAddress: WAGMI_ADDRESS, loginComplete: true });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
    const wagmiDisconnect = jest.fn(() => {
      subject.props = { ...subject.props, wagmiAddress: undefined };
    });
    subject.props = { ...subject.props, wagmiDisconnect };
    props.changeAccount.mockImplementation(() => {
      subject.props = { ...subject.props, provider: 'none', loginComplete: false, wagmiDisconnect: undefined };
    });

    await subject.handleLogout();
    await subject.updateStateUponWagmiLogin();

    expect(wagmiDisconnect).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('ce:userDisconnected')).toBe('true');
    expect(props.changeAccount.mock.calls).toEqual([[{}]]);
    expect(wagmiDisconnect.mock.invocationCallOrder[0]).toBeLessThan(props.changeAccount.mock.invocationCallOrder[0]);
    expect(props.updateLoginInfo).not.toHaveBeenCalledWith(expect.objectContaining({ loginComplete: true }));
  });

  it('never rehydrates a lingering wallet address after logout', async () => {
    const props = buildProps({
      provider: 'wagmi',
      wagmiAddress: WAGMI_ADDRESS,
      loginComplete: true,
      wagmiDisconnect: jest.fn(),
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
    props.changeAccount.mockImplementation(() => {
      subject.props = { ...subject.props, provider: 'none', loginComplete: false };
    });
    await subject.handleLogout();
    subject.state.wagmiLoginUpdateNeeded = true;
    await subject.updateStateUponWagmiLogin();
    expect(props.changeAccount.mock.calls).toEqual([[{}]]);
    expect(props.updateLoginInfo).not.toHaveBeenCalledWith(expect.objectContaining({ loginComplete: true }));
  });

  it('surfaces a passkey disconnect failure after teardown resets provider props', async () => {
    const failure = new Error('passkey storage unavailable');
    mockedPasskeyWallet.logoutPasskeyWallet.mockRejectedValueOnce(failure);
    const props = buildProps({ provider: 'passkey_eoa' });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
    props.changeAccount.mockImplementation(() => {
      subject.props = { ...subject.props, provider: 'none', loginComplete: false };
    });

    await expect(subject.handleLogout()).resolves.toBeUndefined();
    const view = render(subject.getModalDisplay());
    // One short visible sentence; the explanation sits behind the "?" button.
    const status = screen.getByTestId('ce-passkey-wallet-status');
    expect(status.firstChild?.textContent).toBe('Passkey sign-out could not be completed.');
    expect(within(status).getByRole('button', { name: 'What does this mean?' })).toHaveAccessibleDescription(
      'Your app session has been cleared, but disconnecting the saved wallet failed.',
    );
    expect(subject.state.passkeyWalletStatusTone).toBe('error');
    expect(props.changeAccount).toHaveBeenCalledWith({});
    expect(clearAllWorkerSessionTokens).toHaveBeenCalledTimes(1);

    // A later notice brings no stale explanation.
    mockedPasskeyWallet.unlockPasskeyWallet.mockRejectedValueOnce(new Error('No credential chosen'));
    await subject.handlePasskeyWalletSignIn();
    view.rerender(subject.getModalDisplay());
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent('Login failed: No credential chosen');
    expect(screen.queryByRole('button', { name: 'What does this mean?' })).not.toBeInTheDocument();
  });

  it.each([
    [
      'Login',
      'handlePasskeyWalletSignIn',
      'unlockPasskeyWallet',
      'WebAuthn PRF is required for the embedded wallet on this browser/authenticator.',
    ],
    [
      'Create',
      'handlePasskeyWalletCreate',
      'createPasskeyWallet',
      'This passkey does not advertise WebAuthn PRF support.',
    ],
  ] as const)(
    'a %s without PRF says plainly the passkey cannot be used, and offers the answers',
    async (word, handler, call, thrown) => {
      sessionStorage.setItem(
        'dg:surveyDraft:meadow-forum:84532:anon:all',
        JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
      );
      mockedPasskeyWallet[call].mockRejectedValueOnce(new Error(thrown));
      const subject = inPasskeyView(
        mountClassSubject(new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'meadow-forum' }))),
      );
      await subject[handler]();
      render(subject.getModalDisplay());
      const status = screen.getByTestId('ce-passkey-wallet-status');
      expect(status).toHaveTextContent(`${word} failed: This passkey can't be used here.`);
      expect(status).not.toHaveTextContent('WebAuthn');
      expect(await screen.findByRole('button', { name: 'Copy this link' })).toBeInTheDocument();
      // No phone offer: a login file is the other way in.
      expect(screen.queryByRole('button', { name: 'Scan QR with phone' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create login file' })).toBeInTheDocument();
      sessionStorage.clear();
    },
  );

  it('offers a login file, and no phone, after a Create without PRF', async () => {
    mockedPasskeyWallet.createPasskeyWallet.mockRejectedValueOnce(
      new Error('This passkey does not advertise WebAuthn PRF support.'),
    );
    const subject = inPasskeyView(mountClassSubject(new LoginAndSettingsModalSubject(buildProps())));
    await subject.handlePasskeyWalletCreate();
    expect(mockedPasskeyWallet.createPasskeyWallet).toHaveBeenLastCalledWith();
    render(subject.getModalDisplay());
    const status = screen.getByTestId('ce-passkey-wallet-status');
    expect(status).toHaveTextContent(
      /^Create failed: This passkey can't be used here\.Create login file or Login with file ?to login without a passkey\./,
    );
    expect(status).not.toHaveTextContent(/QR|phone/);
    expect(subject).not.toHaveProperty('handlePasskeyWalletCreateOnAnotherDevice');
  });

  it('keeps the way in that a card chose, and lets it go once someone signs in', async () => {
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    const view = render(subject.getModalDisplay());
    fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));
    expect(subject.state.signInMethod).toBe('passkey');
    view.rerender(subject.getModalDisplay());
    expect(screen.getByTestId('ce-passkey-wallet-create')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(subject.state.signInMethod).toBe('');
    // The card of the view that Back left takes the focus.
    expect(subject.state.signInMethodLeft).toBe('passkey');

    // What Google's window said stays with the Google card; a passkey's own error is not cleared by a card.
    const google = {
      passkeyWalletStatusMessage: 'Login failed: Google sign-in was stopped.',
      passkeyWalletStatusTone: 'error',
    };
    subject.setState(google);
    view.rerender(subject.getModalDisplay());
    fireEvent.click(screen.getByRole('button', { name: 'Passkey' }));
    expect(subject.state).toMatchObject({ passkeyWalletStatusMessage: '', passkeyWalletStatusTone: '' });
    const passkey = {
      passkeyWalletStatusMessage: "Login failed: This passkey can't be used here.",
      passkeyWalletStatusTone: 'error',
    };
    subject.setState(passkey);
    view.rerender(subject.getModalDisplay());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(subject.state).toMatchObject(passkey);
    subject.setState({ passkeyWalletStatusMessage: '', passkeyWalletStatusTone: '' });

    // Whoever signs out here later starts from the cards.
    subject.setState({ signInMethod: 'file' });
    await subject.handleLoginFileSignIn('the file text');
    expect(subject.state.signInMethod).toBe('');
    expect(subject.state.signInMethodLeft).toBe('');

    // Signing out lets it go too.
    subject.setState({ signInMethod: 'passkey' });
    subject._lastAuthResetGeneration = -1;
    subject.resetClientAuthState();
    expect(subject.state.signInMethod).toBe('');
  });

  it('stops a login-file download that is waiting on Google when the account signs out', () => {
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    const waiting = new AbortController();
    subject._googleDownload = waiting;
    subject._lastAuthResetGeneration = -1;
    subject.resetClientAuthState();
    expect(waiting.signal.aborted).toBe(true);
  });

  it('signs in from a login file as a passkey account does, and says so when the file is not one', async () => {
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    const view = render(subject.getModalDisplay());
    // One of the cards until it is asked for.
    expect(screen.getByRole('button', { name: 'Login file' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Login with file' })).not.toBeInTheDocument();

    const signingIn = subject.handleLoginFileSignIn('the file text');
    // Its own step: the spinner then speaks of no passkey window.
    expect(subject.state.passkeyMode).toBe('file');
    await signingIn;
    expect(subject.state.passkeyMode).toBe('');
    expect(mockedPasskeyWallet.signInWithLoginFile).toHaveBeenLastCalledWith('the file text', undefined);
    expect(subject.props.changeAccount).toHaveBeenCalledWith(
      expect.objectContaining({ account: '0x2222222222222222222222222222222222222222', provider: 'passkey_eoa' }),
    );
    expect(subject.props.updateLoginInfo).toHaveBeenLastCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'passkey_eoa',
    });

    mockedPasskeyWallet.signInWithLoginFile.mockRejectedValueOnce(
      new Error('That is not a Context Engine login file.'),
    );
    await subject.handleLoginFileSignIn('something else');
    view.rerender(subject.getModalDisplay());
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
      'Login failed: That is not a Context Engine login file.',
    );
  });

  it('signs in with a file chosen under a failed sign-in, and Back from a new file returns to that failure', async () => {
    const urls = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
    urls.createObjectURL = jest.fn(() => 'blob:login-file');
    urls.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      mockedPasskeyWallet.unlockPasskeyWallet.mockRejectedValueOnce(
        new Error('Passkey prompt closed or timed out. Try again.'),
      );
      const subject = inPasskeyView(mountClassSubject(new LoginAndSettingsModalSubject(buildProps())));
      await subject.handlePasskeyWalletSignIn();
      const view = render(subject.getModalDisplay());
      const closed = 'Login failed: Passkey prompt closed or timed out. Try again.';
      expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(closed);
      expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();

      // A new file: the notice stands in place of the failure; Back returns to it.
      fireEvent.click(screen.getByRole('button', { name: 'Create login file' }));
      view.rerender(subject.getModalDisplay());
      expect(screen.queryByTestId('ce-passkey-wallet-status')).not.toBeInTheDocument();
      expect(screen.getByTestId('ce-login-file-saved')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      view.rerender(subject.getModalDisplay());
      expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(closed);

      // A file the person already has, chosen right there.
      const chosen = new File(['the file text'], 'ContextEngine-Login-November23-2026-1003PM.json');
      Object.defineProperty(chosen, 'text', { value: async () => 'the file text' });
      await act(async () => {
        fireEvent.change(screen.getByTestId('ce-passkey-login-file-input'), { target: { files: [chosen] } });
      });
      expect(mockedPasskeyWallet.signInWithLoginFile).toHaveBeenLastCalledWith('the file text', undefined);
      expect(subject.props.changeAccount).toHaveBeenCalledWith(
        expect.objectContaining({ account: '0x2222222222222222222222222222222222222222', provider: 'passkey_eoa' }),
      );
    } finally {
      click.mockRestore();
      delete urls.createObjectURL;
      delete urls.revokeObjectURL;
    }
  });

  it('makes a file with a password when one is given, and one without as before', async () => {
    const urls = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
    urls.createObjectURL = jest.fn(() => 'blob:login-file');
    urls.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
      await subject.handleLoginFileCreate();
      expect(mockedPasskeyWallet.createLoginFile).toHaveBeenCalledTimes(1);
      expect(mockedPasskeyWallet.createProtectedLoginFile).not.toHaveBeenCalled();
      expect(subject.state.loginFileSavedName).toBe('ContextEngine-Login-November23-2026-1003PM.json');

      await subject.handleLoginFileCreate('salon 2026');
      expect(mockedPasskeyWallet.createProtectedLoginFile).toHaveBeenCalledWith('salon 2026');
      expect(mockedPasskeyWallet.createLoginFile).toHaveBeenCalledTimes(1);
      expect(subject.state.loginFileSavedName).toBe('ContextEngine-Login-November23-2026-1004PM.json');
      expect(click).toHaveBeenCalledTimes(2);
      // Neither signs anyone in, and the password is kept nowhere in the window's state.
      expect(mockedPasskeyWallet.signInWithLoginFile).not.toHaveBeenCalled();
      expect(JSON.stringify(subject.state)).not.toContain('salon 2026');
    } finally {
      click.mockRestore();
      delete urls.createObjectURL;
      delete urls.revokeObjectURL;
    }
  });

  it('says so when a file with a password could not be made, and never makes one without in its place', async () => {
    mockedPasskeyWallet.createProtectedLoginFile.mockRejectedValueOnce(new Error('no crypto here'));
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    await subject.handleLoginFileCreate('salon 2026');
    expect(mockedPasskeyWallet.createLoginFile).not.toHaveBeenCalled();
    expect(subject.state.loginFileSavedName).toBe('');
    render(subject.getModalDisplay());
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
      /^Create failed: The login file could not be made\./,
    );
    // An empty password that was asked for is the wallet's to refuse: it is not quietly dropped.
    await subject.handleLoginFileCreate('');
    expect(mockedPasskeyWallet.createProtectedLoginFile).toHaveBeenLastCalledWith('');
    expect(mockedPasskeyWallet.createLoginFile).not.toHaveBeenCalled();
  });

  it('lets a waiting password box and a saved-file notice go once someone signs in, or signs out', async () => {
    const waiting = {
      loginFileProtected: { name: 'locked.json', text: '{"protected":true}' },
      loginFileSavedName: 'a.json',
    };
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    subject.setState(waiting);
    // Signed in with a passkey instead: neither is left for whoever signs out here later.
    await subject.handlePasskeyWalletSignIn();
    expect(subject.state.loginFileProtected).toBeNull();
    expect(subject.state.loginFileSavedName).toBe('');

    subject.setState(waiting);
    subject._lastAuthResetGeneration = -1;
    subject.resetClientAuthState();
    expect(subject.state.loginFileProtected).toBeNull();
    expect(subject.state.loginFileSavedName).toBe('');
  });

  it('asks for the password of a chosen file that has one, keeps asking after a wrong one, then signs in', async () => {
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    try {
      const subject = mountClassSubject(
        new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'meadow-forum' })),
      );
      const protectedFile = { name: 'ContextEngine-Login-November23-2026-1004PM.json', text: '{"protected":true}' };
      subject.handleLoginFileChosen(protectedFile);
      // Nothing is tried until the password is given.
      expect(mockedPasskeyWallet.signInWithLoginFile).not.toHaveBeenCalled();
      const view = render(subject.getModalDisplay());
      expect(screen.getByTestId('ce-login-file-protected')).toHaveTextContent(
        'ContextEngine-Login-November23-2026-1004PM.json has a password.',
      );
      expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();

      mockedPasskeyWallet.signInWithLoginFile.mockRejectedValueOnce(
        new Error('Wrong password, or the file is damaged.'),
      );
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not it' } });
      await act(async () => {
        fireEvent.click(screen.getByTestId('ce-login-file-password-submit'));
      });
      expect(mockedPasskeyWallet.signInWithLoginFile).toHaveBeenLastCalledWith('{"protected":true}', 'not it');
      view.rerender(subject.getModalDisplay());
      // The message, and the same box to try again: no other choices, and no answers to copy for a mistyped password.
      expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
        /^Login failed: Wrong password, or the file is damaged\.$/,
      );
      expect(screen.getByTestId('ce-login-file-protected')).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toHaveAttribute('aria-describedby', 'ce-passkey-wallet-status');
      expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveAttribute('id', 'ce-passkey-wallet-status');
      expect(screen.queryByRole('button', { name: 'Create login file' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Copy this link' })).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'salon 2026' } });
      await act(async () => {
        fireEvent.click(screen.getByTestId('ce-login-file-password-submit'));
      });
      expect(mockedPasskeyWallet.signInWithLoginFile).toHaveBeenLastCalledWith('{"protected":true}', 'salon 2026');
      expect(subject.props.changeAccount).toHaveBeenCalledWith(
        expect.objectContaining({ account: '0x2222222222222222222222222222222222222222', provider: 'passkey_eoa' }),
      );
      // Signed in: the file and its password are let go.
      expect(subject.state.loginFileProtected).toBeNull();
      expect(JSON.stringify(subject.state)).not.toContain('salon 2026');
    } finally {
      sessionStorage.clear();
    }
  });

  it('signs in at once with a chosen file that has no password, and Back leaves the password box', async () => {
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    subject.handleLoginFileChosen({ name: 'plain.json', text: 'the file text' });
    await act(async () => {});
    expect(mockedPasskeyWallet.signInWithLoginFile).toHaveBeenLastCalledWith('the file text', undefined);
    expect(subject.state.loginFileProtected).toBeNull();

    subject.setState({ loginFileSavedName: 'ContextEngine-Login-November23-2026-1003PM.json' });
    subject.handleLoginFileChosen({ name: 'locked.json', text: '{"protected":true}' });
    const view = render(subject.getModalDisplay());
    // The password box comes before the notice of a saved file; Back leaves it for that notice.
    expect(screen.getByTestId('ce-login-file-protected')).toHaveTextContent('locked.json has a password.');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    view.rerender(subject.getModalDisplay());
    expect(screen.queryByTestId('ce-login-file-protected')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-login-file-saved')).toBeInTheDocument();
  });

  it('keeps a wrong file\u2019s message in view beside the notice of a saved login file', async () => {
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    subject.setState({ loginFileSavedName: 'ContextEngine-Login-November23-2026-1003PM.json' });
    mockedPasskeyWallet.signInWithLoginFile.mockRejectedValueOnce(
      new Error('That is not a Context Engine login file.'),
    );
    await subject.handleLoginFileSignIn('something else');
    render(subject.getModalDisplay());
    expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
      'Login failed: That is not a Context Engine login file.',
    );
    expect(screen.getByTestId('ce-login-file-saved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Login with file' })).toBeInTheDocument();
  });

  it('offers a login file under a failed passkey, before the copy link', async () => {
    sessionStorage.setItem(
      'dg:surveyDraft:meadow-forum:84532:anon:all',
      JSON.stringify({ answers: { q1: { value: 'Agree' } } }),
    );
    const urls = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
    urls.createObjectURL = jest.fn(() => 'blob:login-file');
    urls.revokeObjectURL = jest.fn();
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      mockedPasskeyWallet.createPasskeyWallet.mockRejectedValueOnce(
        new Error('This passkey does not advertise WebAuthn PRF support.'),
      );
      const subject = inPasskeyView(
        mountClassSubject(new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'meadow-forum' }))),
      );
      await subject.handlePasskeyWalletCreate();
      const view = render(subject.getModalDisplay());
      await screen.findByRole('button', { name: 'Copy this link' });
      // Two ways out, in this order, an "or" between them.
      const status = screen.getByTestId('ce-passkey-wallet-status');
      expect(
        within(status)
          .getAllByRole('button')
          .map((button) => button.textContent?.trim() || button.getAttribute('aria-label')),
      ).toEqual([
        'Create login file',
        'Login file options',
        'Login with file',
        'Copy this link',
        'About copying your answers',
      ]);
      // "Add a password" waits behind Create's caret.
      expect(screen.getByTestId('ce-passkey-login-file')).toHaveTextContent(
        /^Create login file or Login with file ?to login without a passkey$/,
      );
      expect(screen.getByTestId('ce-passkey-copy-answers')).toHaveTextContent(
        /^orCopy this link and open it on another device to recover and submit responses\./,
      );
      // This box is the other ways in: the cards are not beside it.
      expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();

      // Creating saves a file and signs no one in. The notice about it stands in place of the failed passkey's
      // box: one box, and nothing else to choose from.
      fireEvent.click(within(status).getByRole('button', { name: 'Create login file' }));
      expect(mockedPasskeyWallet.createLoginFile).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledTimes(1);
      expect(mockedPasskeyWallet.signInWithLoginFile).not.toHaveBeenCalled();
      view.rerender(subject.getModalDisplay());
      expect(screen.getByTestId('ce-login-file-saved')).toHaveTextContent(
        'Check your downloads for ContextEngine-Login-November23-2026-1003PM.json.',
      );
      expect(screen.getByRole('button', { name: 'Login with file' })).toBeInTheDocument();
      expect(screen.queryByTestId('ce-passkey-wallet-status')).not.toBeInTheDocument();
      for (const gone of ['Create login file', 'Copy this link']) {
        expect(screen.queryByRole('button', { name: gone })).not.toBeInTheDocument();
      }

      // Back returns to the failed passkey's two ways out.
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      view.rerender(subject.getModalDisplay());
      expect(screen.queryByTestId('ce-login-file-saved')).not.toBeInTheDocument();
      expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
        "Create failed: This passkey can't be used here.",
      );
      expect(screen.getByRole('button', { name: 'Create login file' })).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Copy this link' })).toBeInTheDocument();
      expect(screen.queryByTestId('ce-signin-methods')).not.toBeInTheDocument();
    } finally {
      click.mockRestore();
      delete urls.createObjectURL;
      delete urls.revokeObjectURL;
      sessionStorage.clear();
    }
  });

  it('ends the login file line with a full stop where no answers wait to be copied', async () => {
    mockedPasskeyWallet.createPasskeyWallet.mockRejectedValueOnce(
      new Error('This passkey does not advertise WebAuthn PRF support.'),
    );
    const subject = inPasskeyView(mountClassSubject(new LoginAndSettingsModalSubject(buildProps())));
    await subject.handlePasskeyWalletCreate();
    render(subject.getModalDisplay());
    expect(screen.getByTestId('ce-passkey-login-file')).toHaveTextContent(
      /^Create login file or Login with file ?to login without a passkey\.$/,
    );
    expect(screen.queryByRole('button', { name: 'Copy this link' })).not.toBeInTheDocument();
  });

  it('sends someone in a browser without passkeys to Safari or Chrome, with the link to copy', async () => {
    const { PasskeysUnavailableError } = jest.requireActual<typeof import('../../wallet/passkey/unavailable')>(
      '../../wallet/passkey/unavailable',
    );
    mockedPasskeyWallet.createPasskeyWallet.mockRejectedValueOnce(new PasskeysUnavailableError());
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps()));
    await subject.handlePasskeyWalletCreate();
    render(subject.getModalDisplay());
    const status = screen.getByTestId('ce-passkey-wallet-status');
    expect(status).toHaveTextContent('Open this link in Safari or Chrome to sign in.');
    expect(status).not.toHaveTextContent('Create failed');
    const writeText = jest.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      fireEvent.click(within(status).getByRole('button', { name: 'Copy link' }));
      expect(await within(status).findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
      expect(writeText).toHaveBeenCalledWith(window.location.href);
      writeText.mockRejectedValueOnce(new Error('denied'));
      const prompt = jest.spyOn(window, 'prompt').mockReturnValue(null);
      fireEvent.click(within(status).getByRole('button', { name: 'Link copied' }));
      expect(
        await within(status).findByText(/Copying isn't allowed here, so the link could not be copied\./),
      ).toBeInTheDocument();
      expect(within(status).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
      expect(prompt).toHaveBeenCalledWith('Copy this link', window.location.href);
      prompt.mockRestore();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('sets persistent wagmi disconnect flag on wagmi logout', async () => {
    const wagmiDisconnect = jest.fn();
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        provider: 'wagmi',
        wagmiDisconnect,
      }),
    );

    await subject.handleLogout();

    expect(wagmiDisconnect).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('ce:userDisconnected')).toBe('true');
  });

  it('persists wagmi disconnect intent even when wagmi disconnect throws', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const disconnectError = new Error('disconnect failed');
    const wagmiDisconnect = jest.fn(() => {
      throw disconnectError;
    });
    const props = buildProps({
      provider: 'wagmi',
      wagmiDisconnect,
    });
    const subject = new LoginAndSettingsModalSubject(props);

    try {
      await expect(subject.handleLogout()).resolves.toBeUndefined();
      expect(wagmiDisconnect).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('ce:userDisconnected')).toBe('true');
      expect(props.updateLoginInfo).toHaveBeenCalledWith({
        loginInProgress: false,
        loginComplete: false,
        provider: null,
      });
      expect(props.changeAccount).toHaveBeenCalledWith({});
      expect(clearAllWorkerSessionTokens).toHaveBeenCalledTimes(1);
      expect(consoleErrorSpy).toHaveBeenCalledWith('[account]', 'wagmiDisconnect failed:', disconnectError);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('disconnects a saved passkey wallet when a wagmi account logs out', async () => {
    // Otherwise the start-up restore signs the visitor back in as that passkey account.
    const wagmiDisconnect = jest.fn();
    const subject = new LoginAndSettingsModalSubject(buildProps({ provider: 'wagmi', wagmiDisconnect }));

    await subject.handleLogout();

    expect(mockedPasskeyWallet.logoutPasskeyWallet).toHaveBeenCalledTimes(1);
    expect(wagmiDisconnect).toHaveBeenCalledTimes(1);
  });

  it('still logs a wagmi account out when the saved passkey wallet cannot be disconnected', async () => {
    const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockedPasskeyWallet.logoutPasskeyWallet.mockRejectedValueOnce(new Error('storage unavailable'));
    const props = buildProps({ provider: 'wagmi', wagmiDisconnect: jest.fn() });
    const subject = new LoginAndSettingsModalSubject(props);

    try {
      await expect(subject.handleLogout()).resolves.toBeUndefined();
      expect(props.changeAccount).toHaveBeenCalledWith({});
      expect(clearAllWorkerSessionTokens).toHaveBeenCalledTimes(1);
    } finally {
      consoleWarnSpy.mockRestore();
      mockedPasskeyWallet.logoutPasskeyWallet.mockReset();
    }
  });

  it('also records wallet disconnect intent when logging out a passkey wallet', async () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        provider: 'passkey_eoa',
        wagmiDisconnect: jest.fn(),
      }),
    );

    await subject.handleLogout();

    expect(mockedPasskeyWallet.logoutPasskeyWallet).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('ce:userDisconnected')).toBe('true');
  });

  it('clears worker tokens and notifies when passkey wallet sign-in switches passkey accounts', () => {
    const props = buildProps({
      account: PASSKEY_ADDRESS,
      provider: 'passkey_eoa',
    });
    const subject = new LoginAndSettingsModalSubject(props);

    subject._finalizePasskeyWalletLogin(ALT_PASSKEY_ADDRESS, { id: 84532, chainId: 84532, name: 'Base Sepolia' });

    expect(clearAllWorkerSessionTokens).toHaveBeenCalledTimes(1);
    expect(mockedNotify.info).toHaveBeenCalledWith('Passkey account switched.');
    expect(props.changeAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        account: ALT_PASSKEY_ADDRESS,
        provider: 'passkey_eoa',
      }),
    );
    expect(props.updateLoginInfo).toHaveBeenCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'passkey_eoa',
    });
  });

  it('clears stale funding state before leaving the signed-out login screen', async () => {
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(buildProps({ loginComplete: false })));
    subject.state.autoSendTriggered = true;
    subject.state.walletBalanceWei = ethers.BigNumber.from(42);
    subject.syncWalletBalance = jest.fn();

    const pendingCheck = subject.checkAndSendTestFundsIfNeeded();

    expect(subject.state.autoSendTriggered).toBe(false);
    expect(subject.state.walletBalanceWei).toBeNull();
    await pendingCheck;
    expect(subject.syncWalletBalance).not.toHaveBeenCalled();
  });

  it('skips balance reads if the dialog unmounts while the funding module loads', async () => {
    enableRegistryFundingForAllSessions();
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({ loginComplete: true, account: PASSKEY_ADDRESS, provider: 'passkey_eoa' }),
      ),
    );
    subject.syncWalletBalance = jest.fn(async () => ({ balance: null, stale: true }));

    const pendingCheck = subject.checkAndSendTestFundsIfNeeded();
    subject._isMounted = false;
    await pendingCheck;

    expect(subject.syncWalletBalance).not.toHaveBeenCalled();
  });

  it('uses wagmi balance props for faucet checks without Redux balance state', async () => {
    enableRegistryFundingForAllSessions();
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );
    subject.autoSendTestFunds = jest.fn();

    await subject.checkAndSendTestFundsIfNeeded();

    expect(subject.autoSendTestFunds).toHaveBeenCalledTimes(1);
    expect(getProviderLocation).not.toHaveBeenCalled();
    expect(subject.state.autoSendTriggered).toBe(true);
    expect(subject.state.walletBalanceWei.eq(ethers.BigNumber.from(0))).toBe(true);
  });

  it('does not repeat automatic faucet sends for the same low-balance context', async () => {
    enableRegistryFundingForAllSessions();
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          activeSessionSlug: 'edge',
          loginComplete: true,
          provider: 'wagmi',
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );
    subject.autoSendTestFunds = jest.fn();
    subject.loadAiSettings = jest.fn();
    subject.loadResourceKeys = jest.fn();
    subject.loadSponsoredAccess = jest.fn();
    subject.syncPasskeyWalletChain = jest.fn();

    await subject.checkAndSendTestFundsIfNeeded();
    await subject.checkAndSendTestFundsIfNeeded();

    expect(subject.autoSendTestFunds).toHaveBeenCalledTimes(1);
    expect(subject.state.autoSendTriggered).toBe(true);

    const checkAndSendTestFundsIfNeeded = subject.checkAndSendTestFundsIfNeeded;
    const prevProps = subject.props;
    const prevState = { ...subject.state };
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.props = {
      ...subject.props,
      activeSessionSlug: 'demo',
    };

    subject.componentDidUpdate(prevProps, prevState);

    expect(subject.state.autoSendTriggered).toBe(false);

    subject.checkAndSendTestFundsIfNeeded = checkAndSendTestFundsIfNeeded;
    await subject.checkAndSendTestFundsIfNeeded();

    expect(subject.autoSendTestFunds).toHaveBeenCalledTimes(2);
    expect(subject.state.autoSendTriggered).toBe(true);
  });

  it('treats equivalent wagmi BigNumber balance snapshots as unchanged', () => {
    const prevProps = buildProps({
      account: WAGMI_ADDRESS,
      loginComplete: true,
      provider: 'wagmi',
      wagmiBalance: { data: { value: ethers.BigNumber.from(0) } },
    });
    const nextProps = {
      ...prevProps,
      wagmiBalance: { data: { value: ethers.BigNumber.from(0) } },
    };
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(nextProps));
    subject.checkAndSendTestFundsIfNeeded = jest.fn();

    subject.componentDidUpdate(prevProps);

    expect(subject.checkAndSendTestFundsIfNeeded).not.toHaveBeenCalled();
    expect(
      subject.shouldComponentUpdate(
        {
          ...nextProps,
          wagmiBalance: { data: { value: ethers.BigNumber.from(0) } },
        },
        subject.state,
      ),
    ).toBe(false);
  });

  it('uses the live wagmi address for faucet checks before Redux account catches up', async () => {
    enableRegistryFundingForAllSessions();
    const nextWagmiAddress = '0x4444444444444444444444444444444444444444';
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          wagmiAddress: nextWagmiAddress,
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );

    await subject.checkAndSendTestFundsIfNeeded();

    expect(mockedContractScripts.sendTestnetFunds).toHaveBeenCalledWith(
      nextWagmiAddress,
      '',
      expect.objectContaining({
        context: expect.objectContaining({
          account: nextWagmiAddress,
          providerLike: 'wagmi',
          chainId: 84532,
        }),
      }),
    );
    expect(subject.state.walletBalanceWei.eq(ethers.BigNumber.from(0))).toBe(true);
  });

  it('uses the active session chain for faucet requests even when the wallet is on another chain', async () => {
    enableRegistryFundingForAllSessions();
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: string) =>
      buildRegistryFundingConfig(String(slug || ''), slug === 'demo-1' ? 11155420 : 84532),
    );
    mockedGetSessionNetwork.mockImplementation((slug: string) =>
      slug === 'demo-1'
        ? { id: 11155420, chainId: 11155420, name: 'OP Sepolia' }
        : { id: 84532, chainId: 84532, name: 'Base Sepolia' },
    );
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          activeSessionSlug: 'demo-1',
          network: { id: 84532, chainId: 84532, name: 'Base Sepolia' },
          wagmiNetwork: { id: 84532, chainId: 84532, name: 'Base Sepolia' },
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );

    await subject.checkAndSendTestFundsIfNeeded();

    expect(mockedContractScripts.sendTestnetFunds).toHaveBeenCalledWith(
      WAGMI_ADDRESS,
      'demo-1',
      expect.objectContaining({
        context: expect.objectContaining({
          account: WAGMI_ADDRESS,
          providerLike: 'wagmi',
          chainId: 11155420,
          walletChainId: 84532,
        }),
      }),
    );
  });

  it('preserves the zero-balance state when auto-funding is disabled', async () => {
    enableRegistryFundingForAllSessions();
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );
    subject.state.autoRequestTestnetFundsEnabled = false;

    await subject.checkAndSendTestFundsIfNeeded();

    expect(mockedContractScripts.sendTestnetFunds).not.toHaveBeenCalled();
    expect(subject.state.autoSendTriggered).toBe(false);
    expect(subject.state.walletBalanceWei.eq(ethers.BigNumber.from(0))).toBe(true);
  });

  it('keeps the wallet balance unknown state when the balance has not been loaded yet', () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        account: WAGMI_ADDRESS,
        loginComplete: true,
        provider: 'wagmi',
        wagmiBalance: { data: { value: null } },
      }),
    );

    expect(subject.state.walletBalanceWei).toBeNull();
  });

  it('keeps the balance unset when passkey balance reads fail', async () => {
    enableRegistryFundingForAllSessions();
    const getBalance = jest.fn(async () => {
      throw new Error('rpc timeout');
    });
    const providerCtorSpy = jest.spyOn(ethers.providers, 'Web3Provider').mockImplementation(function MockWeb3Provider(
      this: any,
    ) {
      this.getBalance = getBalance;
    } as any);

    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          loginComplete: true,
          provider: 'passkey_eoa',
        }),
      ),
    );
    subject.autoSendTestFunds = jest.fn();

    await subject.checkAndSendTestFundsIfNeeded();

    expect(subject.state.walletBalanceWei).toBeNull();
    expect(subject.autoSendTestFunds).not.toHaveBeenCalled();

    providerCtorSpy.mockRestore();
  });

  it('triggers passkey faucet checks after a successful balance sync', async () => {
    enableRegistryFundingForAllSessions();
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          loginComplete: true,
          provider: 'passkey_eoa',
        }),
      ),
    );
    subject.autoSendTestFunds = jest.fn();
    subject.syncWalletBalance = jest.fn(async () => ({
      balance: ethers.BigNumber.from(0),
      stale: false,
    }));

    await subject.checkAndSendTestFundsIfNeeded();

    expect(subject.syncWalletBalance).toHaveBeenCalledTimes(1);
    expect(subject.autoSendTestFunds).toHaveBeenCalledTimes(1);
  });

  it('does not request testnet funds for a chainless worker-canonical session', async () => {
    mockedGetSessionConfigBySlugOrDefault.mockReturnValue(null);
    mockedGetDemoSessionConfigBySlug.mockReturnValue({
      slug: 'demo-sh',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          activeSessionSlug: 'demo-sh',
          loginComplete: true,
          provider: 'passkey_eoa',
        }),
      ),
    );
    subject.syncWalletBalance = jest.fn(async () => ({
      balance: ethers.BigNumber.from(0),
      stale: false,
    }));
    subject.autoSendTestFunds = jest.fn();

    await subject.checkAndSendTestFundsIfNeeded();

    expect(subject.syncWalletBalance).not.toHaveBeenCalled();
    expect(subject.autoSendTestFunds).not.toHaveBeenCalled();
    expect(subject.state.autoSendTriggered).toBe(false);
  });

  it('loads an offered hosted faucet while closed, then funds and displays Tx gas', async () => {
    const config = {
      ...buildPureWorkerConfig('hosted-sbt'),
      sessionId: '0x00112233445566778899aabbccddeeff',
      configRevision: 'faucet-on',
      workerAuthority: { participantScopes: ['faucet'] },
    };
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          activeSessionSlug: 'hosted-sbt',
          sessionConfig: config,
          loginComplete: true,
          loginModalToggled: false,
          provider: 'passkey_eoa',
        }),
      ),
    );
    subject.syncWalletBalance = jest.fn(async () => ({ balance: ethers.BigNumber.from(0), stale: false }));
    subject.autoSendTestFunds = jest.fn();
    await subject.checkAndSendTestFundsIfNeeded();
    expect(subject.autoSendTestFunds).not.toHaveBeenCalled();
    mockedReadWorkerResourcePresence.mockResolvedValueOnce({ txGas: true });
    await subject.loadSponsoredAccess();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockedReadWorkerResourcePresence).toHaveBeenCalledTimes(1);
    expect(subject.autoSendTestFunds).toHaveBeenCalledTimes(1);
    expect(subject.getSettingsOverviewContext().capabilities.settingsResourceKeys).toContain('txGas');
    expect(subject.getTargetNetwork().id).toBe(11155420);
    mockedContractScripts.sendTestnetFunds.mockResolvedValueOnce({ txHash: '0xfeed1234' });
    await subject.requestTestFunds();
    expect(mockedContractScripts.sendTestnetFunds).toHaveBeenCalledWith(
      PASSKEY_ADDRESS,
      config,
      expect.objectContaining({ context: expect.objectContaining({ chainId: 11155420 }) }),
    );
    const disabledConfig = { ...config, configRevision: 'faucet-off', workerAuthority: {} };
    subject.props = { ...subject.props, sessionConfig: disabledConfig };
    expect(subject.getActiveSessionCapabilities().usesFunding).toBe(false);
  });

  it('does not probe a chainless hosted faucet while Settings is closed', async () => {
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          sessionConfig: buildPureWorkerConfig('chainless'),
          loginComplete: true,
          loginModalToggled: false,
        }),
      ),
    );
    await subject.loadSponsoredAccess();
    expect(mockedReadWorkerResourcePresence).not.toHaveBeenCalled();
  });

  it('stores visible faucet success state for manual settings requests', async () => {
    mockedContractScripts.sendTestnetFunds.mockResolvedValueOnce({
      txHash: '0xfeed1234',
      amountEth: '0.0002',
    });

    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          activeSessionSlug: 'edge',
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );

    await subject.handleManualTestFundsRequest();

    expect(mockedContractScripts.sendTestnetFunds).toHaveBeenCalledWith(
      WAGMI_ADDRESS,
      'edge',
      expect.objectContaining({
        context: expect.objectContaining({
          account: WAGMI_ADDRESS,
          providerLike: 'wagmi',
          chainId: 84532,
        }),
      }),
    );
    expect(subject.state.sentTxHash).toBe('0xfeed1234');
    expect(subject.state.testFundsStatusTone).toBe('success');
    expect(subject.state.testFundsStatusMessage).toMatch(/Test gas sent/i);
  });

  it('stores visible faucet error state for manual settings requests', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('Failed to request test ETH: Token missing faucet scope.');
    (error as any).status = 403;
    mockedContractScripts.sendTestnetFunds.mockRejectedValueOnce(error);

    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          activeSessionSlug: 'edge',
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );

    try {
      await subject.handleManualTestFundsRequest();

      expect(subject.state.sentTxHash).toBe('');
      expect(subject.state.testFundsStatusTone).toBe('error');
      expect(subject.state.testFundsStatusMessage).toContain('Get test gas failed');
      expect(subject.state.testFundsStatusMessage).toContain('Token missing faucet scope.');
      expect(consoleErrorSpy).toHaveBeenCalledWith('[account]', 'Manual testnet funds request failed:', error);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('ignores stale manual faucet responses after the active session changes', async () => {
    let resolveFunds!: (value: any) => void;
    mockedContractScripts.sendTestnetFunds.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFunds = resolve;
        }),
    );

    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
          activeSessionSlug: 'edge',
          wagmiBalance: { data: { value: 0n } },
        }),
      ),
    );
    subject.checkAndSendTestFundsIfNeeded = jest.fn();
    subject.loadAiSettings = jest.fn();
    subject.loadResourceKeys = jest.fn();
    subject.loadSponsoredAccess = jest.fn();
    subject.syncPasskeyWalletChain = jest.fn();

    const requestPromise = subject.handleManualTestFundsRequest();
    expect(subject.state.sendingTestFunds).toBe(true);

    const prevProps = subject.props;
    const prevState = { ...subject.state };
    subject.props = {
      ...subject.props,
      activeSessionSlug: 'demo',
    };

    subject.componentDidUpdate(prevProps, prevState);

    expect(subject.state.sendingTestFunds).toBe(false);
    expect(subject.state.sentTxHash).toBe('');
    expect(subject.state.testFundsStatusMessage).toBe('');

    resolveFunds({
      txHash: '0xfeed1234',
      amountEth: '0.0002',
    });
    await requestPromise;

    expect(subject.state.sendingTestFunds).toBe(false);
    expect(subject.state.sentTxHash).toBe('');
    expect(subject.state.testFundsStatusMessage).toBe('');
    expect(subject.state.testFundsStatusTone).toBe('');
  });

  it('ignores stale balance reads after the active wallet changes', async () => {
    enableRegistryFundingForAllSessions();
    let resolveBalance!: (value: any) => void;
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          account: PASSKEY_ADDRESS,
          loginComplete: true,
          provider: 'passkey_eoa',
        }),
      ),
    );
    subject.autoSendTestFunds = jest.fn();
    subject.readWalletBalance = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveBalance = resolve;
        }),
    );

    const pendingCheck = subject.checkAndSendTestFundsIfNeeded();
    for (let attempt = 0; attempt < 10 && subject.readWalletBalance.mock.calls.length === 0; attempt += 1) {
      await Promise.resolve();
    }
    expect(subject.readWalletBalance).toHaveBeenCalledTimes(1);
    subject.props = buildProps({
      account: ALT_PASSKEY_ADDRESS,
      loginComplete: true,
      provider: 'passkey_eoa',
    });
    resolveBalance(ethers.BigNumber.from(0));
    await pendingCheck;

    expect(subject.autoSendTestFunds).not.toHaveBeenCalled();
    expect(subject.state.walletBalanceWei).toBeNull();
  });

  it('uses explicit demo-session metadata for non-authoritative session descriptors', () => {
    mockedGetSessionConfigBySlugOrDefault.mockReturnValueOnce(null);
    mockedGetDemoSessionConfigBySlug.mockReturnValueOnce({
      slug: 'rxc',
      sessionName: 'Weyl v. Yarvin Debate',
    });

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'rxc',
      }),
    );

    expect(subject.getSessionDescriptor('rxc')).toEqual(
      expect.objectContaining({
        slug: 'rxc',
        slugLabel: 'rxc',
        sessionName: 'Weyl v. Yarvin Debate',
        label: 'Weyl v. Yarvin Debate',
        description: 'Weyl v. Yarvin Debate (rxc)',
      }),
    );
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('rxc', { allowDemoFallback: true });
  });

  it('includes the logged-in session selector when the settings panel is open', () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        account: WAGMI_ADDRESS,
        loginComplete: true,
        provider: 'wagmi',
        activeSessionSlug: 'edge',
      }),
    );
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      aiSettingsSectionsOpen: {
        ...subject.state.aiSettingsSectionsOpen,
        session: true,
      },
    };

    expect(treeHasPropValue(subject.getSettingsDisplay(), 'testId', 'ce-web3modal-session-select')).toBe(true);
  });

  const scanSubject = (overrides: Record<string, unknown>, slugs: string[], activeSlug = 'edge') => {
    const props = buildProps({
      account: WAGMI_ADDRESS,
      loginComplete: true,
      provider: 'wagmi',
      activeSessionSlug: activeSlug,
      primarySessionSlug: activeSlug,
      updateGlobalSessionSelection: jest.fn(),
      ...overrides,
    });
    const subject = mountClassSubject(new LoginAndSettingsModalSubject(props));
    subject.getConfiguredSessionScanSlugs = jest.fn(() => slugs);
    subject.getActiveSessionSlug = jest.fn(() => activeSlug);
    return { props, subject };
  };

  it('applies a ticked session at once, without touching the primary session', () => {
    const { props, subject } = scanSubject({ selectedSessionScope: 'list', selectedSessionSlugs: ['edge'] }, ['edge']);

    subject.handleSessionScanSlugToggle('rxc');

    const saved = props.updateGlobalSessionSelection.mock.calls[0]?.[0] || {};
    expect(saved).toEqual({ selectedSessionScope: 'list', selectedSessionSlugs: ['edge', 'rxc'] });
    expect(saved).not.toHaveProperty('primarySessionSlug');
  });

  it('preserves an explicit general primary session while list scope is active', () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: '',
        primarySessionExplicit: true,
        selectedSessionScope: 'list',
        selectedSessionSlugs: ['', 'edge'],
      }),
    );
    subject.state = {
      ...subject.state,
      sessionScanScope: 'list',
      sessionScanSlugs: ['', 'edge'],
    };

    expect(subject.getActiveSessionSlug()).toBe('');
  });

  it('falls back to the selected session when the last listed session is unticked', () => {
    const { props, subject } = scanSubject({ selectedSessionScope: 'list', selectedSessionSlugs: ['edge'] }, ['edge']);

    subject.handleSessionScanSlugToggle('edge');

    // The primary goes back as it stood, so the store does not work a new one out and land on General.
    expect(props.updateGlobalSessionSelection).toHaveBeenCalledWith({
      primarySessionSlug: 'edge',
      primarySessionExplicit: false,
      selectedSessionScope: 'active',
      selectedSessionSlugs: [],
    });
  });

  it('waits for a ticked session before applying an empty list, and applies a saved list at once', () => {
    const empty = scanSubject({ selectedSessionScope: 'active', selectedSessionSlugs: [] }, []);
    empty.subject.handleSessionScanScopeChange({ target: { value: 'list' } });
    expect(empty.props.updateGlobalSessionSelection).not.toHaveBeenCalled();
    expect(empty.subject.state.sessionScanScope).toBe('list');

    const kept = scanSubject({ selectedSessionScope: 'active', selectedSessionSlugs: ['rxc'] }, ['rxc']);
    kept.subject.handleSessionScanScopeChange({ target: { value: 'list' } });
    expect(kept.props.updateGlobalSessionSelection).toHaveBeenCalledWith({
      selectedSessionScope: 'list',
      selectedSessionSlugs: ['rxc'],
    });
  });

  it('writes what Home writes when Selected session is chosen: general when no session is picked', () => {
    const picked = scanSubject({ selectedSessionScope: 'list', selectedSessionSlugs: ['rxc'] }, ['rxc']);
    picked.subject.handleSessionScanScopeChange({ target: { value: 'active' } });
    expect(picked.props.updateGlobalSessionSelection).toHaveBeenCalledWith({
      primarySessionSlug: 'edge',
      primarySessionExplicit: false,
      selectedSessionScope: 'active',
      selectedSessionSlugs: ['rxc'],
    });

    const none = scanSubject({ selectedSessionScope: 'list', selectedSessionSlugs: ['rxc'] }, ['rxc'], '');
    none.subject.handleSessionScanScopeChange({ target: { value: 'all' } });
    expect(none.props.updateGlobalSessionSelection).toHaveBeenCalledWith({
      primarySessionSlug: '',
      primarySessionExplicit: false,
      selectedSessionScope: 'general',
      selectedSessionSlugs: ['rxc'],
    });
  });

  it('derives the list-mode primary session from the first selected session slug', () => {
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: '',
      }),
    );
    subject.getSessionScanScopeValue = jest.fn(() => 'list');
    subject.getConfiguredSessionScanSlugs = jest.fn(() => ['edge', 'rxc']);

    expect(
      subject.getListModePrimarySessionSlug({
        sessionScanScope: 'list',
        sessionScanSlugs: ['edge', 'rxc'],
      }),
    ).toBe('edge');
  });

  it('uses demo-session sponsored keys for display-only sponsor session sources', () => {
    mockedGetAllSessionSlugs.mockReturnValue(['edge']);
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) => (String(slug || '') === '' ? {} : null));
    mockedGetDemoSessionConfigBySlug.mockImplementation((slug: any) =>
      String(slug || '') === 'edge'
        ? {
            slug: 'edge',
            sessionName: 'Edge 2025',
            sponsoredKeys: {
              ai: { encrypted: true },
              rpc: { encrypted: true },
            },
          }
        : null,
    );

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'edge',
      }),
    );

    const sources = subject.getSponsoredSessionSources({ activeSlug: 'edge' });

    expect(sources.byResource.ai).toEqual([
      expect.objectContaining({
        slug: 'edge',
        sessionName: 'Edge 2025',
        isActive: true,
        sponsoredKeys: expect.objectContaining({
          ai: expect.objectContaining({ encrypted: true }),
        }),
      }),
    ]);
    expect(sources.byResource.rpc).toEqual([
      expect.objectContaining({
        slug: 'edge',
        sessionName: 'Edge 2025',
        sponsoredKeys: expect.objectContaining({
          rpc: expect.objectContaining({ encrypted: true }),
        }),
      }),
    ]);
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('edge', { allowDemoFallback: true });
  });

  it('refreshes sponsored session source memo entries when sponsored keys change without slug churn', () => {
    mockedGetAllSessionSlugs.mockReturnValue(['edge']);
    let sponsoredKeys: any = {
      ai: { encrypted: true },
    };
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) =>
      String(slug || '') === 'edge'
        ? {
            slug: 'edge',
            sessionName: 'Edge 2025',
            sponsoredKeys,
          }
        : {},
    );

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'edge',
      }),
    );

    expect(subject.getSponsoredSessionSources({ activeSlug: 'edge' }).byResource.rpc).toEqual([]);

    sponsoredKeys = {
      ...sponsoredKeys,
      rpc: { encrypted: true },
    };

    expect(subject.getSponsoredSessionSources({ activeSlug: 'edge' }).byResource.rpc).toEqual([
      expect.objectContaining({
        slug: 'edge',
        sponsoredKeys: expect.objectContaining({
          rpc: expect.objectContaining({ encrypted: true }),
        }),
      }),
    ]);
  });

  it('uses active worker presence when registry sponsorship flags are stale', () => {
    mockedGetAllSessionSlugs.mockReturnValue(['demo-1']);
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) =>
      String(slug || '') === 'demo-1'
        ? {
            slug: 'demo-1',
            sessionName: 'demo 1',
            sponsoredKeys: { faucet: true },
          }
        : {},
    );

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'demo-1',
      }),
    );
    subject.state.workerResourcePresence = {
      ai: true,
      arweave: true,
      rpc: true,
      txGas: true,
    };

    const sources = subject.getSponsoredSessionSources({ activeSlug: 'demo-1' });
    expect(sources.byResource.ai[0]).toEqual(expect.objectContaining({ slug: 'demo-1', isActive: true }));
    expect(sources.byResource.arweave[0]).toEqual(expect.objectContaining({ slug: 'demo-1', isActive: true }));
    expect(sources.byResource.rpc[0]).toEqual(expect.objectContaining({ slug: 'demo-1', isActive: true }));
    expect(sources.byResource.txGas[0]).toEqual(expect.objectContaining({ slug: 'demo-1', isActive: true }));
  });

  it('refreshes settings overview sponsorship cards when sponsored keys change without slug churn', () => {
    mockedGetAllSessionSlugs.mockReturnValue(['edge']);
    let sponsoredKeys: any = {
      ai: { encrypted: true },
    };
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) =>
      String(slug || '') === 'edge'
        ? {
            slug: 'edge',
            sessionName: 'Edge 2025',
            sponsoredKeys,
          }
        : {},
    );

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'edge',
        loginComplete: true,
      }),
    );

    expect(subject.getSettingsOverviewContext().sponsorSessions.byResource.rpc).toEqual([]);

    sponsoredKeys = {
      ...sponsoredKeys,
      rpc: { encrypted: true },
    };

    expect(subject.getSettingsOverviewContext().sponsorSessions.byResource.rpc).toEqual([
      expect.objectContaining({
        slug: 'edge',
        sponsoredKeys: expect.objectContaining({
          rpc: expect.objectContaining({ encrypted: true }),
        }),
      }),
    ]);
  });

  it('uses demo-session sponsored keys for display-only active-session config when strict config is missing', () => {
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) => (String(slug || '') === '' ? {} : null));
    mockedGetDemoSessionConfigBySlug.mockImplementation((slug: any) =>
      String(slug || '') === 'edge'
        ? {
            slug: 'edge',
            sessionName: 'Edge 2025',
            sponsoredKeys: {
              ai: { encrypted: true },
            },
          }
        : null,
    );

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'edge',
      }),
    );

    expect(subject.getDisplaySessionConfig('edge')).toEqual(
      expect.objectContaining({
        slug: 'edge',
        sessionName: 'Edge 2025',
        sponsoredKeys: expect.objectContaining({
          ai: expect.objectContaining({ encrypted: true }),
        }),
      }),
    );
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('edge', { allowDemoFallback: true });
  });

  it('keeps registry operational fields authoritative over a matching route overlay', () => {
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) =>
      String(slug || '') === 'demo-1'
        ? {
            slug: 'demo-1',
            sessionName: 'demo 1',
            corsWorkerUrl: 'https://live-worker.example',
            sponsoredKeys: { arweave: true, rpc: true },
          }
        : {},
    );
    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'demo-1',
        sessionConfig: {
          slug: 'demo-1',
          sessionName: 'Demo display overlay',
          corsWorkerUrl: 'https://stale-worker.example',
          sponsoredKeys: { faucet: true },
        },
      }),
    );

    expect(subject.getDisplaySessionConfig('demo-1')).toEqual(
      expect.objectContaining({
        sessionName: 'demo 1',
        corsWorkerUrl: 'https://live-worker.example',
        sponsoredKeys: { faucet: true, arweave: true, rpc: true },
      }),
    );
  });

  it('keeps a validated direct Worker prop authoritative over same-slug registry settings', async () => {
    const workerConfig = {
      ...buildPureWorkerConfig('worker-session'),
      sessionId: '0x00112233445566778899aabbccddeeff',
      configRevision: 'route-revision-1',
      sponsoredKeys: { ai: true },
    };
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) =>
      String(slug || '') === 'worker-session'
        ? {
            slug: 'worker-session',
            corsWorkerUrl: 'https://registry-worker.example',
            sponsoredKeys: { rpc: true },
          }
        : {},
    );
    mockedReadWorkerResourcePresence.mockResolvedValueOnce({ ai: true });
    const subject = mountClassSubject(
      new LoginAndSettingsModalSubject(
        buildProps({
          activeSessionSlug: 'stale-selection',
          account: '0x00000000000000000000000000000000000000aa',
          loginModalToggled: true,
          sessionConfig: workerConfig,
        }),
      ),
    );

    expect(subject.getActiveSessionSlug()).toBe('worker-session');
    expect(subject.getDisplaySessionConfig('worker-session')).toBe(workerConfig);

    await subject.loadSponsoredAccess();

    expect(mockedCheckSponsoredAccess).not.toHaveBeenCalled();
    expect(mockedRefreshSessionRegistryFieldsCache).not.toHaveBeenCalled();
    expect(mockedReadWorkerResourcePresence).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionConfig: workerConfig,
        sessionSlug: 'worker-session',
      }),
    );
    expect(subject.state.sponsoredSessionConfig).toBe(workerConfig);
    expect(subject.state.sponsoredAccess).toEqual({
      ai: { resourceKey: 'ai', status: 'worker-managed' },
      arweave: null,
      rpc: null,
      txGas: null,
    });
    expect(subject.state.workerResourcePresence).toEqual({ ai: true });
    expect(subject.state.sponsoredAccessLoading).toBe(false);
  });

  it('keeps loadSponsoredAccess strict when only a demo-session config exists', async () => {
    mockedGetSessionConfigBySlugOrDefault.mockImplementation((slug: any) => (String(slug || '') === 'rxc' ? null : {}));
    mockedGetDemoSessionConfigBySlug.mockImplementation((slug: any) =>
      String(slug || '') === 'rxc'
        ? {
            slug: 'rxc',
            sessionName: 'Weyl v. Yarvin Debate',
            sponsoredKeys: {
              ai: { encrypted: true },
            },
          }
        : null,
    );
    mockedCheckSponsoredAccess.mockResolvedValue({ status: 'unknown' });

    const subject = new LoginAndSettingsModalSubject(
      buildProps({
        activeSessionSlug: 'rxc',
        account: '0x00000000000000000000000000000000000000aa',
      }),
    );
    subject.setState = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });

    await subject.loadSponsoredAccess();

    expect(checkSponsoredAccess).toHaveBeenCalledTimes(1);
    mockedCheckSponsoredAccess.mock.calls.forEach(([arg]: any[]) => {
      expect(arg).toEqual(
        expect.objectContaining({
          sessionSlug: 'rxc',
          account: '0x00000000000000000000000000000000000000aa',
        }),
      );
      expect(arg.sessionConfig).toEqual({});
    });
    expect(mockedCheckSponsoredAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceKey: 'ai',
      }),
    );
    expect(getDemoSessionConfigBySlug).not.toHaveBeenCalled();
    expect(readWorkerResourcePresence).not.toHaveBeenCalled();
  });

  it('reads worker resource presence only while account settings are visible', async () => {
    mockedGetSessionConfigBySlugOrDefault.mockReturnValue({
      slug: 'demo-1',
      corsWorkerUrl: 'https://worker.example',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });

    const hiddenSubject = mountClassSubject(
      new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'demo-1', loginModalToggled: false })),
    );
    await hiddenSubject.loadSponsoredAccess();
    expect(readWorkerResourcePresence).not.toHaveBeenCalled();

    const visibleSubject = mountClassSubject(
      new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'demo-1', loginModalToggled: true })),
    );
    await visibleSubject.loadSponsoredAccess();

    expect(readWorkerResourcePresence).toHaveBeenCalledTimes(1);
    expect(readWorkerResourcePresence).toHaveBeenCalledWith(expect.objectContaining({ sessionSlug: 'demo-1' }));
  });
});

test('settings logout clears every Agent HTTP credential before a later visit', async () => {
  const expiry = '2035-01-01T00:00:00.000Z';
  const envelopes = ['alpha', 'beta'].map((sessionSlug) => ({
    v: 3 as const,
    sessionSlug,
    address: '0x1111111111111111111111111111111111111111',
    expiresAt: expiry,
    capabilities: { readQuestions: true },
    workerUrl: 'https://worker.example',
    agentWorkerUrl: 'https://worker.example',
    agentCredential: { kind: 'session_agent_browser_token', token: `agent-${sessionSlug}`, expiresAt: expiry },
    workerCredential: { kind: 'session_worker_jwt', token: `worker-${sessionSlug}`, expiresAt: expiry },
  }));
  for (const envelope of envelopes) {
    writeAgentClientLoginEnvelope(envelope);
    cacheAgentClientLoginEnvelope(envelope);
  }
  const subject = new LoginAndSettingsModalSubject(buildProps({ provider: 'agent_token' }));
  await subject.handleLogout();
  for (const envelope of envelopes) expect(readAgentClientLoginEnvelope(envelope)).toBeNull();
  expect((globalThis as { __CE_AGENT_CLIENT_LOGIN_ENVELOPES__?: unknown }).__CE_AGENT_CLIENT_LOGIN_ENVELOPES__).toEqual(
    {},
  );
});

test("offers Your AI agent to a signed-in person, not to an agent's own sign-in", () => {
  const sessionConfig = buildPureWorkerConfig('agent-handoff');
  mockedGetSessionConfigBySlugOrDefault.mockReturnValue(sessionConfig);
  const subject = mountClassSubject(
    new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'agent-handoff' })),
  );
  const panelWithAgentHttp = (agentHttp: boolean) => {
    const profile = sessionConfig.sessionModeProfile as any;
    profile.surfaces = { ...profile.surfaces, agentHttp };
    // The box, with Sign Agents Out inside it, under both options.
    const box = subject.renderAgentHandoffPanel() as unknown as { key: unknown; props: any };
    expect(box.props.signAgentsOut.props.sessionSlug).toBe('agent-handoff');
    return box;
  };
  expect(panelWithAgentHttp(true).props.agentHttpEnabled).toBe(true);
  expect(panelWithAgentHttp(false).props.agentHttpEnabled).toBe(false);
  // After Sign Agents Out the box hears of it, and drops a key it showed with the sign-in it came from.
  const countBefore = panelWithAgentHttp(true).props.agentsSignedOut;
  subject.state = { ...subject.state, agentsSignedOut: subject.state.agentsSignedOut + 1 };
  expect(panelWithAgentHttp(true).props.agentsSignedOut).toBe(countBefore + 1);
  // Not offered in an account an AI agent set up: the Worker refuses both prompts there.
  const inAgentsAccount = mountClassSubject(
    new LoginAndSettingsModalSubject(buildProps({ activeSessionSlug: 'agent-handoff', provider: 'agent_link' })),
  );
  expect(inAgentsAccount.renderAgentHandoffPanel()).toBeNull();

  const target = subject.getAgentTokenLoginSessionContext();
  const expiresAt = '2035-01-01T00:00:00.000Z';
  writeAgentClientLoginEnvelope({
    v: 3,
    sessionSlug: target.sessionSlug,
    ...(target.sessionId ? { sessionId: target.sessionId } : {}),
    address: PASSKEY_ADDRESS,
    expiresAt,
    capabilities: { readQuestions: true },
    workerUrl: target.workerUrl,
    agentWorkerUrl: target.agentWorkerUrl,
    agentCredential: { kind: 'session_agent_browser_token', token: 'agent-handoff-agent', expiresAt },
    workerCredential: { kind: 'session_worker_jwt', token: 'agent-handoff-worker', expiresAt },
  });
  try {
    expect(subject.renderAgentHandoffPanel()).toBeNull();
  } finally {
    clearAgentClientLoginEnvelope(target);
  }
});
