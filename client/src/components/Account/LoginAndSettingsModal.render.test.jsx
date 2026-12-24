// The dialog's agent token control is hidden for now; these tests keep the code behind it working.
let mockAgentTokenLoginOffered = true;
jest.mock('./agentTokenLoginOffered', () => ({
  __esModule: true,
  get AGENT_TOKEN_LOGIN_OFFERED() {
    return mockAgentTokenLoginOffered;
  },
}));
jest.mock('wagmi/actions', () => ({ disconnect: jest.fn(async () => {}) }));
jest.mock('../../utilities/worker/workerCapabilities', () => ({ readWorkerCapabilities: jest.fn() }));
import React, { act } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Modal } from 'reactstrap';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import { clearAgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import { MetaMaskLoginButton } from '../../app/runtime/walletUiRuntime.js';
import styles from './Account.module.scss';

jest.mock('@rainbow-me/rainbowkit', () => ({
  ConnectButton: () => null,
}));

jest.mock('../HooksHOC/withWagmiBridge', () => ({
  WagmiHooksHOC: (Comp) => Comp,
}));

jest.mock('./LoginSettingsAiConfigContent', () => ({
  __esModule: true,
  default: () => require('react').createElement('input', { placeholder: 'Sponsored key configured' }),
}));

jest.mock('./LoginSettingsResourceKeysContent', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('components/UserPage/UserPage', () => (props) => (
  <div
    data-testid="mock-user-page"
    data-view-address={props.viewAddress || ''}
    data-active-session-slug={props.activeSessionSlug || ''}
    data-network-chain-id={props.networkChainId || ''}
    data-session-config-chain-id={props.sessionConfig?.networkChainId || ''}
  >
    <ul>{props.accountMenuRows}</ul>
  </div>
));

jest.mock('../Shared/CETooltip', () => ({
  __esModule: true,
  default: (props) => (
    <div data-testid={`mock-tooltip-${props.target || 'unknown'}`} data-placement={props.placement || ''} />
  ),
}));

jest.mock('../../utilities/web3/chainGateway.js', () => {
  const getSlugs = jest.fn(() => []);
  const getConfig = jest.fn(() => ({}));
  const getExactConfig = jest.fn((slug) => {
    const config = getConfig(slug);
    return config?.slug === slug ? config : null;
  });
  return {
    __esModule: true,
    default: {
      sendTestnetFunds: jest.fn(),
    },
    getDemoSessionConfigBySlug: jest.fn(() => null),
    getSessionNetwork: jest.fn(() => ({ id: 84532, chainId: 84532, name: 'Base Sepolia' })),
    getSessionConfigBySlugOrDefault: getConfig,
    getSessionConfigBySlug: getExactConfig,
    getAllSessionSlugs: getSlugs,
    getAllSessionEntries: jest.fn(() => getSlugs().map((slug) => [slug, getExactConfig(slug) || { slug }])),
  };
});

jest.mock('../../wallet/passkeyWallet.js', () => ({
  createPasskeyWallet: jest.fn(),
  getPasskeyWalletChain: jest.fn(() => null),
  isMissingPasskeyWalletRecordError: jest.fn((error) => error?.code === 'CE_PASSKEY_WALLET_RECORD_MISSING'),
  unlockPasskeyWallet: jest.fn(),
  logoutPasskeyWallet: jest.fn(),
  restorePasskeyWalletSession: jest.fn(async () => null),
  setPasskeyWalletChain: jest.fn(),
}));

jest.mock('../../utilities/ai/aiSettings.js', () => {
  const actual = jest.requireActual('../../utilities/ai/aiSettings.js');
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
    saveLocalAiSettings: jest.fn((next) => next),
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

jest.mock('../../utilities/worker/workerAuth.js', () => ({
  getWorkerSessionToken: jest.fn(async () => null),
  clearAllWorkerSessionTokens: jest.fn(),
}));

jest.mock('../../utilities/session/sessionNaming.js', () => ({
  ...jest.requireActual('../../utilities/session/sessionNaming.js'),
  normalizeSessionSlug: jest.fn((value = '') => {
    const normalized = String(value || '')
      .trim()
      .toLowerCase();
    return normalized === 'general' ? '' : normalized;
  }),
  resolveActiveSessionSlug: jest.fn(
    ({ activeSessionSlug = '', sessionSlug = '' } = {}) => activeSessionSlug || sessionSlug || '',
  ),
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

import { LoginAndSettingsModal, buildBookmarksRoutePath } from './LoginAndSettingsModal';
import contractScripts from '../../utilities/web3/chainGateway.js';
import * as passkeyWallet from '../../wallet/passkeyWallet.js';
import { saveLocalAiSettings } from '../../utilities/ai/aiSettings.js';
import { checkSponsoredAccess } from '../../utilities/web3/sponsoredAccess.js';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import { clearAllWorkerSessionTokens } from '../../utilities/worker/workerAuth.js';
import {
  getAllSessionSlugs,
  getSessionConfigBySlugOrDefault,
  getSessionNetwork,
} from '../../utilities/web3/chainGateway.js';

const DEFAULT_NETWORK = {
  id: 84532,
  chainId: 84532,
  name: 'Base Sepolia',
  testnet: true,
};

const PASSKEY_ADDRESS = '0x1111111111111111111111111111111111111111';
const WAGMI_ADDRESS = '0x2222222222222222222222222222222222222222';
const RAW_AGENT_TOKEN = 'ceagt_abcdefghijklmnopqrstuvwxyz123456';
const ORIGINAL_TERMINOLOGY_MODE = process.env.REACT_APP_TERMINOLOGY_MODE;
const ORIGINAL_PUBLIC_URL = process.env.PUBLIC_URL;

const buildRegistrySessionConfig = (overrides = {}) => {
  const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
  const chainId = Number(overrides.networkChainId || 84532);
  if (sessionModeProfile.evm.registryChainId !== chainId) {
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  }
  sessionModeProfile.evm.registryChainId = chainId;
  return {
    networkChainId: chainId,
    sessionModeProfile,
    ...overrides,
  };
};

const buildPureWorkerSessionConfig = (overrides = {}) => ({
  slug: 'demo-sh',
  sessionName: 'Demo Session',
  corsWorkerUrl: 'https://demo-sh.example.test',
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  ...overrides,
});

const buildHybridWorkerSessionConfig = (overrides = {}) => {
  const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
  sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  sessionModeProfile.evm.registryChainId = 11155420;
  sessionModeProfile.encryption = { mode: 'lit' };
  sessionModeProfile.storage.payloadAccessControl = {
    ...sessionModeProfile.storage.payloadAccessControl,
    encryption: 'lit',
  };
  return {
    slug: 'hybrid',
    sessionName: 'Hybrid Session',
    corsWorkerUrl: 'https://hybrid.example.test',
    sessionModeProfile,
    ...overrides,
  };
};

const treeHasElementType = (node, expectedType) => {
  if (node == null) return false;
  if (Array.isArray(node)) return node.some((child) => treeHasElementType(child, expectedType));
  if (typeof node !== 'object') return false;
  if (node.type === expectedType) return true;
  return treeHasElementType(node.props?.children, expectedType);
};

const buildProps = (overrides = {}) => ({
  account: '',
  activeSessionSlug: '',
  changeAccount: jest.fn(),
  changeActiveSessionSlug: jest.fn(),
  changeFocusedTab: jest.fn(),
  loginComplete: false,
  loginInProgress: false,
  loginModalToggled: true,
  network: DEFAULT_NETWORK,
  openAccountModal: jest.fn(),
  openConnectModal: jest.fn(),
  provider: null,
  primarySessionExplicit: false,
  selectedSessionScope: 'active',
  selectedSessionSlugs: [],
  toggleLoginModal: jest.fn(),
  toggleTooltips: jest.fn(),
  tooltipsEnabled: true,
  updateLoginInfo: jest.fn(),
  updateGlobalSessionSelection: jest.fn(),
  wagmiDisconnect: jest.fn(),
  ...overrides,
});

const restoreTerminologyMode = () => {
  if (typeof ORIGINAL_TERMINOLOGY_MODE === 'undefined') {
    delete process.env.REACT_APP_TERMINOLOGY_MODE;
    return;
  }
  process.env.REACT_APP_TERMINOLOGY_MODE = ORIGINAL_TERMINOLOGY_MODE;
};

const restorePublicUrl = () => {
  if (typeof ORIGINAL_PUBLIC_URL === 'undefined') {
    delete process.env.PUBLIC_URL;
    return;
  }
  process.env.PUBLIC_URL = ORIGINAL_PUBLIC_URL;
};

const loadIsolatedSettingsModal = () => {
  jest.resetModules();
  jest.doMock('react', () => React);
  let loaded;

  jest.isolateModules(() => {
    loaded = {
      LoginAndSettingsModal: require('./LoginAndSettingsModal').LoginAndSettingsModal,
      getAllSessionSlugs: require('../../utilities/web3/chainGateway.js').getAllSessionSlugs,
      getSessionConfigBySlugOrDefault: require('../../utilities/web3/chainGateway.js').getSessionConfigBySlugOrDefault,
      checkSponsoredAccess: require('../../utilities/web3/sponsoredAccess.js').checkSponsoredAccess,
    };
  });

  jest.dontMock('react');

  return loaded;
};

const buildWrongNetworkSubject = ({
  mode = undefined,
  aiSettingsOpen = false,
  activeSessionSlug = 'edge',
  sessionConfig = null,
} = {}) => {
  if (typeof mode === 'undefined') {
    delete process.env.REACT_APP_TERMINOLOGY_MODE;
  } else {
    process.env.REACT_APP_TERMINOLOGY_MODE = mode;
  }

  const {
    LoginAndSettingsModal: IsolatedLoginAndSettingsModal,
    getAllSessionSlugs: isolatedGetAllSessionSlugs,
    getSessionConfigBySlugOrDefault: isolatedGetSessionConfigBySlugOrDefault,
    checkSponsoredAccess: isolatedCheckSponsoredAccess,
  } = loadIsolatedSettingsModal();

  isolatedGetAllSessionSlugs.mockReturnValue([]);
  isolatedGetSessionConfigBySlugOrDefault.mockImplementation((slug) =>
    String(slug || '')
      .trim()
      .toLowerCase() === 'edge'
      ? sessionConfig ||
        buildRegistrySessionConfig({
          slug: 'edge',
          sessionName: 'Edge Session',
          sponsoredKeys: { rpc: 'edge-rpc' },
        })
      : {},
  );
  isolatedCheckSponsoredAccess.mockImplementation(async () => ({ status: 'unknown' }));

  const subject = new IsolatedLoginAndSettingsModal(
    buildProps({
      account: WAGMI_ADDRESS,
      activeSessionSlug,
      loginComplete: true,
      provider: 'wagmi',
      wagmiAddress: WAGMI_ADDRESS,
      wagmiNetwork: {
        id: 8453,
        chainId: 8453,
        name: 'Base',
      },
    }),
  );
  subject._sessionCapabilityProjectionResolver = resolveSessionCapabilityProjection;

  if (aiSettingsOpen) {
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
    };
  }

  return subject;
};

// The passkey buttons are behind the Passkey card, which this presses where the cards are in view.
const getPasskeyLoginButton = () => {
  const card = screen.queryByTestId('ce-signin-method-passkey');
  if (card) fireEvent.click(card);
  return screen.getAllByRole('button').find((button) => button.textContent.trim() === 'Login');
};

const clickAndSettle = async (element) => {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
    await Promise.resolve();
  });
};

const openPreLoginSettingsDrawer = async () => {
  await clickAndSettle(screen.getByRole('button', { name: 'Toggle pre-login settings' }));
};

const openPreLoginConfigPanel = async () => {
  await clickAndSettle(screen.getByTestId('ce-prelogin-config-toggle'));
};

afterEach(() => {
  restoreTerminologyMode();
  restorePublicUrl();
  jest.resetModules();
});

describe('LoginAndSettingsModal rendered auth flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    passkeyWallet.createPasskeyWallet.mockReset();
    passkeyWallet.getPasskeyWalletChain.mockReset();
    passkeyWallet.getPasskeyWalletChain.mockReturnValue(null);
    passkeyWallet.isMissingPasskeyWalletRecordError.mockReset();
    passkeyWallet.isMissingPasskeyWalletRecordError.mockImplementation(
      (error) => error?.code === 'CE_PASSKEY_WALLET_RECORD_MISSING',
    );
    passkeyWallet.unlockPasskeyWallet.mockReset();
    passkeyWallet.logoutPasskeyWallet.mockReset();
    passkeyWallet.restorePasskeyWalletSession.mockReset();
    passkeyWallet.restorePasskeyWalletSession.mockResolvedValue(null);
    passkeyWallet.setPasskeyWalletChain.mockReset();
    getAllSessionSlugs.mockReturnValue([]);
    getSessionConfigBySlugOrDefault.mockImplementation(() => ({}));
    checkSponsoredAccess.mockImplementation(async () => ({ status: 'unknown' }));
  });

  it.each([
    ['below the screen', 900, 768, true],
    ['already visible', 120, 768, false],
    ['clipped by the dialog', 400, 300, true],
    ['above the dialog', -100, 768, true],
  ])('reveals Config only when its opening is %s', async (_label, panelTop, clipBottom, shouldScroll) => {
    const modalRef = React.createRef();
    const scrollIntoView = jest.fn();
    const previousScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const bounds = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const top = this.classList.contains(styles.aiSettingsPanel) ? panelTop : 0;
      return { top, bottom: top + (this.getAttribute('role') === 'dialog' ? clipBottom : 600), height: 600 };
    });
    try {
      render(
        <div data-testid="settings-scroll-area" style={{ overflowY: 'auto' }}>
          <LoginAndSettingsModal
            {...buildProps({ account: WAGMI_ADDRESS, loginComplete: true, provider: 'wagmi' })}
            ref={modalRef}
          />
        </div>,
      );
      screen.getByRole('dialog').style.overflowY = 'auto';
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^Config/i }));
      });
      expect(modalRef.current.state.aiSettingsOpen).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledTimes(shouldScroll ? 1 : 0);
      if (shouldScroll) expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^Config/i }));
      });
      expect(modalRef.current.state.aiSettingsOpen).toBe(false);
      expect(scrollIntoView).toHaveBeenCalledTimes(shouldScroll ? 1 : 0);
    } finally {
      bounds.mockRestore();
      if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
      else delete HTMLElement.prototype.scrollIntoView;
    }
  });

  it('resolves a signed-out pure Worker session and presents passkey as its only identity path', () => {
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      slug === 'demo-sh' ? buildPureWorkerSessionConfig() : {},
    );
    const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'demo-sh' }));

    const tree = subject.getModalDisplay();
    render(tree);

    expect(getSessionConfigBySlugOrDefault).toHaveBeenCalledWith('demo-sh');
    expect(screen.getByRole('group', { name: 'Choose a sign-in method' })).toBeInTheDocument();
    expect(screen.queryByText('Account uses a passkey:')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ethereum wallet' })).not.toBeInTheDocument();
    expect(screen.queryByText('test network only')).not.toBeInTheDocument();
    expect(treeHasElementType(tree, MetaMaskLoginButton)).toBe(false);
  });

  it('offers Continue with Google where the site has it and the session can turn it off, unless it did', () => {
    const original = process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    // workerKeepsChoice: what the session's Worker answered when asked whether it keeps the choice.
    const shown = (activeSessionSlug, sessionConfig, workerKeepsChoice = true) => {
      const props = buildProps({ activeSessionSlug, ...(sessionConfig ? { sessionConfig } : {}) });
      const subject = new LoginAndSettingsModal(props);
      if (workerKeepsChoice) subject.state.googleSwitchSession = subject.googleSwitchKey();
      const { unmount } = render(subject.getModalDisplay());
      const there = !!screen.queryByTestId('ce-google-signin-button');
      unmount();
      return there;
    };
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      slug === 'google-off'
        ? { ...buildPureWorkerSessionConfig(), slug, googleSignInEnabled: false }
        : slug === 'google-on'
          ? { ...buildPureWorkerSessionConfig(), slug, googleSignInEnabled: true }
          : slug === 'demo-sh'
            ? buildPureWorkerSessionConfig()
            : {},
    );
    try {
      // A site with no Google client offers it nowhere.
      delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
      expect(shown('demo-sh')).toBe(false);
      process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = 'site.apps.googleusercontent.com';
      // A session that never saved the choice offers it, once its Worker is known to keep the choice.
      expect(shown('demo-sh')).toBe(true);
      // On a Worker too old to keep it, or not yet heard from, there is no card: its admin could not remove it.
      expect(new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'demo-sh' })).googleSwitchKey()).not.toBe('');
      expect(shown('demo-sh', null, false)).toBe(false);
      expect(shown('google-on', null, false)).toBe(false);
      expect(shown('google-on')).toBe(true);
      expect(shown('google-off')).toBe(false);
      // A session page hands the window the settings it read from the session's Worker: those decide.
      const fromWorker = (googleSignInEnabled) => ({
        ...buildPureWorkerSessionConfig(),
        slug: 'demo-sh',
        googleSignInEnabled,
      });
      expect(shown('demo-sh', fromWorker(false))).toBe(false);
      expect(shown('demo-sh', fromWorker(true))).toBe(true);
      // With no session selected the site alone decides.
      expect(shown('', null, false)).toBe(true);
    } finally {
      if (original === undefined) delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
      else process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = original;
    }
  });

  it('uses the site Google choice for ALL on the homepage, even when a background session opts out', () => {
    const original = process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    const href = window.location.href;
    const config = buildPureWorkerSessionConfig({ googleSignInEnabled: false });
    readWorkerCapabilities.mockResolvedValue({ legacy: false, features: [] });
    getSessionConfigBySlugOrDefault.mockReturnValue(config);
    const display = (path, selectedSessionScope = 'all') => {
      window.history.replaceState({}, '', path);
      const subject = new LoginAndSettingsModal(
        buildProps({ activeSessionSlug: config.slug, selectedSessionScope, sessionConfig: config }),
      );
      subject.loadGoogleSwitch();
      const { unmount } = render(subject.getModalDisplay());
      const offered = !!screen.queryByRole('button', { name: 'Continue with Google' });
      unmount();
      return offered;
    };
    try {
      process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = 'site.apps.googleusercontent.com';
      expect(display('/')).toBe(true);
      expect(display('/about')).toBe(true);
      expect(readWorkerCapabilities).not.toHaveBeenCalled();
      expect(display('/', 'active')).toBe(false);
      expect(display('/session/demo-sh')).toBe(false);
      expect(display('/session/demo-sh/about')).toBe(false);
      expect(display('/admin')).toBe(false);
      process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = 'off';
      expect(display('/')).toBe(false);
    } finally {
      window.history.replaceState({}, '', href);
      if (original === undefined) delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
      else process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = original;
    }
  });

  it('keeps the homepage usable when the background session did not load', () => {
    const subject = new LoginAndSettingsModal(
      buildProps({ activeSessionSlug: 'missing', selectedSessionScope: 'all' }),
    );
    render(subject.getModalDisplay());
    expect(screen.queryByTestId('ce-session-identity-unavailable')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-signin-method-passkey')).toBeInTheDocument();
    expect(screen.getByTestId('ce-login-file-open')).toBeInTheDocument();
  });

  it("asks a Worker session's Worker whether it keeps the Google choice, and only notes a yes", async () => {
    const original = process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
    process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = 'site.apps.googleusercontent.com';
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      slug === 'demo-sh' ? buildPureWorkerSessionConfig() : {},
    );
    const asked = async (activeSessionSlug, features) => {
      readWorkerCapabilities.mockReset();
      readWorkerCapabilities.mockImplementation(async () => ({ legacy: false, features }));
      const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug }));
      const noted = [];
      subject.setStateIfMounted = (patch) => noted.push(patch);
      subject.loadGoogleSwitch();
      subject.loadGoogleSwitch();
      await Promise.resolve();
      await Promise.resolve();
      return { calls: readWorkerCapabilities.mock.calls.length, noted, key: subject.googleSwitchKey() };
    };
    try {
      const older = await asked('demo-sh', ['worker_groups']);
      expect(older).toMatchObject({ calls: 1, noted: [] });
      const newer = await asked('demo-sh', ['google_sign_in_switch_v1']);
      expect(newer.noted).toEqual([{ googleSwitchSession: newer.key }]);
      // No session in view: no Worker to ask.
      expect(await asked('', ['google_sign_in_switch_v1'])).toMatchObject({ calls: 0, noted: [], key: '' });
    } finally {
      if (original === undefined) delete process.env.REACT_APP_CE_GOOGLE_CLIENT_ID;
      else process.env.REACT_APP_CE_GOOGLE_CLIENT_ID = original;
    }
  });

  it('retains the signed-out wallet identity path for registry sessions', () => {
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      slug === 'registry' ? buildRegistrySessionConfig({ slug: 'registry' }) : {},
    );
    const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'registry' }));

    const tree = subject.getModalDisplay();
    render(tree);

    expect(getSessionConfigBySlugOrDefault).toHaveBeenCalledWith('registry');
    expect(screen.getByRole('link', { name: 'Ethereum wallet' })).toBeInTheDocument();
    expect(screen.getByText('test network only')).toBeInTheDocument();
    expect(treeHasElementType(tree, MetaMaskLoginButton)).toBe(true);
  });

  it.each([
    [
      'missing',
      {
        slug: 'unavailable',
        networkChainId: 11155420,
      },
    ],
    [
      'invalid',
      {
        slug: 'unavailable',
        networkChainId: 11155420,
        sessionModeProfile: {
          profileVersion: 1,
          authority: { mode: 'worker_canonical' },
        },
      },
    ],
  ])('fails closed for a concrete %s capability profile instead of inferring wallet auth', (_label, config) => {
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => (slug === 'unavailable' ? config : {}));
    const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'unavailable' }));

    const tree = subject.getModalDisplay();
    render(tree);

    expect(screen.getByTestId('ce-session-identity-unavailable')).toHaveTextContent(
      "This session's settings didn't load. Reload the page, then sign in.",
    );
    expect(screen.queryByRole('link', { name: 'Ethereum wallet' })).not.toBeInTheDocument();
    expect(screen.queryByText('test network only')).not.toBeInTheDocument();
    expect(treeHasElementType(tree, MetaMaskLoginButton)).toBe(false);
  });

  it('retains the signed-out wallet access path for validated Worker hybrids', () => {
    const hybridConfig = buildHybridWorkerSessionConfig();
    expect(resolveSessionCapabilityProjection(hybridConfig)).toMatchObject({
      profileValid: true,
      isWorkerCanonical: true,
      isPureWorkerCanonical: false,
      usesRpc: true,
    });
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => (slug === 'hybrid' ? hybridConfig : {}));
    const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'hybrid' }));

    const tree = subject.getModalDisplay();
    render(tree);

    expect(screen.getByRole('group', { name: 'Choose a sign-in method' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ethereum wallet' })).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-advanced-wallet-access')).toHaveTextContent('Advanced on-chain access');
    expect(screen.getByTestId('ce-advanced-wallet-access')).toHaveTextContent(
      "Use an Ethereum wallet only for this session's optional on-chain gates.",
    );
    expect(screen.getByText('test network only')).toBeInTheDocument();
    expect(treeHasElementType(tree, MetaMaskLoginButton)).toBe(true);
  });

  it('renders passkey auth without a MetaMask login control by default', () => {
    const props = buildProps();
    const subject = new LoginAndSettingsModal(props);
    subject.state = { ...subject.state, signInMethod: 'passkey' };

    render(subject.getModalDisplay());

    expect(screen.getByText('Create')).toBeInTheDocument();
    expect(getPasskeyLoginButton()).toBeTruthy();
    expect(screen.getByText('test network only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Crypto Login (RainbowKit)' })).not.toBeInTheDocument();
    expect(screen.queryByAltText('MetaMask')).not.toBeInTheDocument();
    expect(props.openConnectModal).not.toHaveBeenCalled();
  });

  it('shows an inline recovery hint when login has no stored passkey wallet record', async () => {
    const missingWalletError = Object.assign(new Error('No encrypted passkey wallet is saved in this browser.'), {
      code: 'CE_PASSKEY_WALLET_RECORD_MISSING',
    });
    passkeyWallet.unlockPasskeyWallet.mockRejectedValueOnce(missingWalletError);

    render(<LoginAndSettingsModal {...buildProps()} />);

    const loginButton = getPasskeyLoginButton();
    expect(loginButton).toBeTruthy();
    fireEvent.click(loginButton);

    await waitFor(() => {
      expect(screen.getByTestId('ce-passkey-wallet-status')).toHaveTextContent(
        /No passkey wallet is saved in this browser/i,
      );
    });
  });

  it('renders the full auth modal with a centered dialog wrapper', async () => {
    render(<LoginAndSettingsModal {...buildProps()} />);

    await waitFor(() => {
      const dialog = document.body.querySelector(`.modal-dialog.${styles.web3ModalDialog}`);
      const content = document.body.querySelector(`.modal-content.${styles.web3ModalContent}`);

      expect(dialog).toBeTruthy();
      expect(dialog).toHaveClass('modal-dialog-centered');
      expect(content).toBeTruthy();
    });
  });

  it('keeps a single accessible close button in the full auth modal shell', async () => {
    render(<LoginAndSettingsModal {...buildProps()} />);

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    });
  });

  it('leaves a dialog still open beneath it able to scroll when it closes', async () => {
    const toggleLoginModal = jest.fn();
    const props = buildProps({ toggleLoginModal });
    const view = render(
      <>
        <Modal isOpen>Raw Results underneath</Modal>
        <LoginAndSettingsModal {...props} />
      </>,
    );
    await screen.findByText('Raw Results underneath');
    expect(document.body).toHaveClass('modal-open');

    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(toggleLoginModal).toHaveBeenCalledWith(false);
    expect(document.body).toHaveClass('modal-open');

    view.rerender(
      <>
        <Modal isOpen>Raw Results underneath</Modal>
        <LoginAndSettingsModal {...props} loginModalToggled={false} />
      </>,
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument());
    expect(document.body).toHaveClass('modal-open');

    view.unmount();
    expect(document.body).not.toHaveClass('modal-open');
  });

  it('releases the page when it was the only dialog open', async () => {
    const props = buildProps();
    const view = render(<LoginAndSettingsModal {...props} />);
    await screen.findByRole('button', { name: 'Close' });
    expect(document.body).toHaveClass('modal-open');

    view.rerender(<LoginAndSettingsModal {...props} loginModalToggled={false} />);
    await waitFor(() => expect(document.body).not.toHaveClass('modal-open'));
  });

  it('shows the shared session dropdown above Config and keeps network details out of the collapsed row in plain mode', () => {
    const subject = buildWrongNetworkSubject();

    render(subject.getSettingsDisplay());

    expect(screen.getByRole('combobox', { name: 'Session' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Edge Session (edge)' })).toHaveProperty('selected', true);
    const sessionLink = screen.getByRole('link', { name: 'Open session Edge Session' });
    expect(sessionLink).toHaveAttribute('href', '/session/edge');
    expect(sessionLink).toHaveAttribute('target', '_blank');
    expect(screen.queryByText('session:')).not.toBeInTheDocument();
    expect(screen.queryByText('network:')).not.toBeInTheDocument();
    expect(screen.queryByText('wallet:')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to Base Sepolia' })).not.toBeInTheDocument();
  });

  it('builds the active-session link from the slug instead of the visible session name', () => {
    const subject = buildWrongNetworkSubject();

    render(subject.getSettingsDisplay());

    const sessionLink = screen.getByRole('link', { name: 'Open session Edge Session' });
    expect(sessionLink).toHaveAttribute('href', '/session/edge');
    expect(sessionLink).not.toHaveAttribute('href', '/session/Edge%20Session');
  });

  it('shows the Session section without the old status line or chain resource controls', () => {
    const subject = buildWrongNetworkSubject({
      mode: 'crypto',
      aiSettingsOpen: true,
      sessionConfig: {
        slug: 'edge',
        sessionName: 'Edge Session',
        corsWorkerUrl: 'https://edge-worker.example.test',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      },
    });
    subject.state = {
      ...subject.state,
      aiSettingsSectionsOpen: {
        ...subject.state.aiSettingsSectionsOpen,
        session: true,
      },
    };

    render(subject.getSettingsDisplay());

    // The line that repeated sign-in, Worker and AI state under the session control is gone.
    expect(screen.queryByTestId('ce-settings-worker-session-access')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset to general' })).not.toBeInTheDocument();
    expect(screen.queryByText('Network')).not.toBeInTheDocument();
    expect(screen.queryByText('RPC')).not.toBeInTheDocument();
    expect(screen.queryByText('Arweave')).not.toBeInTheDocument();
    expect(screen.queryByText('Tx gas')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resource keys/i })).not.toBeInTheDocument();
  });

  it('keeps theme and color-blind mode behind the signed-in Appearance button', () => {
    const subject = buildWrongNetworkSubject({ aiSettingsOpen: false });

    render(subject.getSettingsDisplay());

    expect(screen.getByTestId('ce-settings-quick-controls').children).toHaveLength(5);
    expect(screen.queryByTestId('ce-settings-theme')).not.toBeInTheDocument();
    const appearance = screen.getByRole('button', { name: /^Appearance/ });
    expect(appearance).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(appearance);
    expect(appearance).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('ce-settings-theme')).toHaveAccessibleName('App theme');
    expect(screen.getByTestId('ce-settings-color-blind')).toHaveAccessibleName('Color-blind mode');
    expect(screen.queryByRole('button', { name: /Appearance & colors/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Bundled app themes')).not.toBeInTheDocument();
    expect(screen.queryByText(/Changes the complete app appearance/i)).not.toBeInTheDocument();
  });

  it('preserves PUBLIC_URL when building the active-session link', () => {
    process.env.PUBLIC_URL = '/ce/';
    const subject = buildWrongNetworkSubject();

    render(subject.getSettingsDisplay());

    expect(screen.getByRole('link', { name: 'Open session Edge Session' })).toHaveAttribute('href', '/ce/session/edge');
  });

  it('preserves PUBLIC_URL when building the Bookmarks route', () => {
    process.env.PUBLIC_URL = '/ce/';

    expect(buildBookmarksRoutePath()).toBe('/ce/bookmarks');
  });

  it('falls back to the general session route when no active session slug exists', () => {
    const subject = buildWrongNetworkSubject({ activeSessionSlug: '' });

    render(subject.getSettingsDisplay());

    expect(screen.getByRole('link', { name: 'Open session General' })).toHaveAttribute('href', '/session');
  });

  it('renders the list-derived primary session in the summary when list scope excludes general', () => {
    const subject = buildWrongNetworkSubject({ activeSessionSlug: 'edge' });
    subject.props = {
      ...subject.props,
      selectedSessionScope: 'list',
      selectedSessionSlugs: ['edge'],
    };
    subject.state = {
      ...subject.state,
      sessionScanScope: 'list',
      sessionScanSlugs: ['edge'],
    };

    render(subject.getSettingsDisplay());

    expect(screen.getByRole('link', { name: 'Open session Edge Session' })).toHaveAttribute('href', '/session/edge');
  });

  it('shows network details inside the expanded panel in plain mode when wagmi is on the wrong chain', () => {
    const subject = buildWrongNetworkSubject({ aiSettingsOpen: true });

    render(subject.getSettingsDisplay());

    expect(screen.getAllByText('Edge Session').length).toBeGreaterThan(0);
    expect(screen.queryByText('session:')).not.toBeInTheDocument();
    expect(screen.getByText('Network')).toBeInTheDocument();
    expect(screen.getByText('Base Sepolia')).toBeInTheDocument();
    expect(screen.getByText('Wallet')).toBeInTheDocument();
    expect(screen.getByText('Base')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Base Sepolia' })).toBeInTheDocument();
  });

  it('keeps the network summary in the top row in crypto mode with corrected wording', () => {
    const subject = buildWrongNetworkSubject({ mode: 'crypto' });

    render(subject.getSettingsDisplay());

    expect(screen.getByRole('option', { name: 'Edge Session (edge)' })).toHaveProperty('selected', true);
    expect(screen.queryByText('session:')).not.toBeInTheDocument();
    expect(screen.getByText('network:')).toBeInTheDocument();
    expect(screen.getByText('Base Sepolia')).toBeInTheDocument();
    expect(screen.getByText('wallet:')).toBeInTheDocument();
    expect(screen.getByText('Base')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to Base Sepolia' })).toBeInTheDocument();
  });

  it('re-renders the tooltip toggle when the preference changes', async () => {
    const toggleTooltips = jest.fn();

    function TooltipToggleHarness() {
      const [tooltipsEnabled, setTooltipsEnabled] = React.useState(true);
      const stableProps = React.useRef(
        buildProps({
          account: WAGMI_ADDRESS,
          loginComplete: true,
          provider: 'wagmi',
        }),
      );
      const handleToggle = React.useRef((...args) => {
        toggleTooltips(...args);
        setTooltipsEnabled((prev) => !prev);
      });

      return (
        <LoginAndSettingsModal
          {...stableProps.current}
          toggleTooltips={handleToggle.current}
          tooltipsEnabled={tooltipsEnabled}
        />
      );
    }

    render(<TooltipToggleHarness />);

    const button = screen.getByRole('button', { name: 'Explainers On' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(document.getElementById('postLoginTooltipsToggleTooltip')).toBeTruthy();

    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Explainers Off' })).toHaveAttribute('aria-pressed', 'false');
    });
    expect(document.getElementById('postLoginTooltipsToggleTooltip')).toBeNull();
    expect(toggleTooltips).toHaveBeenCalledTimes(1);
    expect(toggleTooltips.mock.calls[0]).toEqual([]);
  });

  it.each([false, true])('keeps session auto-advance out of user settings (signed in: %s)', async (signedIn) => {
    const props = buildProps(signedIn ? { account: WAGMI_ADDRESS, loginComplete: true, provider: 'wagmi' } : {});
    render(<LoginAndSettingsModal {...props} />);
    if (!signedIn) await openPreLoginSettingsDrawer();
    expect(screen.queryByTestId('ce-settings-auto-advance')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Auto-advance/i })).not.toBeInTheDocument();
  });

  it('exposes pre-login settings so tooltip preference and custom AI endpoint can be updated before sign-in', async () => {
    const props = buildProps({
      toggleTooltips: jest.fn(),
      tooltipsEnabled: true,
    });

    render(<LoginAndSettingsModal {...props} />);

    await openPreLoginSettingsDrawer();

    expect(screen.getByTestId('ce-prelogin-settings-panel')).toBeInTheDocument();
    expect(screen.getByText('Appearance')).toBeInTheDocument();
    expect(screen.getByTestId('ce-settings-theme')).toHaveAccessibleName('App theme');
    expect(screen.getByTestId('ce-settings-color-blind')).toHaveAccessibleName('Color-blind mode');
    expect(screen.queryByText('Bundled app themes')).not.toBeInTheDocument();
    expect(screen.queryByText(/Changes the complete app appearance/i)).not.toBeInTheDocument();
    expect(document.getElementById('preLoginTooltipsToggleTooltip')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Explainers On' }));
    expect(props.toggleTooltips).toHaveBeenCalledTimes(1);

    await openPreLoginConfigPanel();

    fireEvent.change(screen.getByLabelText('AI endpoint'), {
      target: { value: 'https://self-hosted.example/v1' },
    });

    await waitFor(() => {
      expect(saveLocalAiSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          providers: expect.objectContaining({
            custom: expect.objectContaining({
              rpcUrl: 'https://self-hosted.example/v1',
            }),
          }),
        }),
      );
    });
  });

  it('shows the signed-in-style session summary inside the logged-out settings drawer', () => {
    getAllSessionSlugs.mockReturnValue(['edge']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      String(slug || '') === 'edge' ? { slug: 'edge', sessionName: 'Edge Session' } : {},
    );
    const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'edge' }));
    subject.state = {
      ...subject.state,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: false,
    };
    subject.getActiveSessionSlug = jest.fn(() => 'edge');

    render(subject.getPreLoginSettingsDisplay());

    expect(screen.getByRole('combobox', { name: 'Session' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open session Edge Session' })).toHaveAttribute('href', '/session/edge');
    expect(screen.getByTestId('ce-prelogin-session-select')).toBeInTheDocument();
  });

  it('shows the shared network summary and sponsored-resource cards in the logged-out drawer before login', async () => {
    getAllSessionSlugs.mockReturnValue(['demo', 'edge']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'demo') {
        return buildRegistrySessionConfig({
          slug: 'demo',
          sessionName: 'Demo Session',
          sponsoredKeys: {
            ai: 'demo-ai',
            arweave: 'demo-ar',
            rpc: 'demo-rpc',
            txGas: 'demo-gas',
          },
        });
      }
      if (normalized === 'edge') {
        return buildRegistrySessionConfig({
          slug: 'edge',
          sessionName: 'Edge Session',
          sponsoredKeys: {
            ai: 'edge-ai',
          },
        });
      }
      return {};
    });
    checkSponsoredAccess.mockImplementation(async ({ resourceKey }) => {
      if (resourceKey === 'ai') return { status: 'needs-wallet' };
      return { status: 'no-gate' };
    });

    const subject = new LoginAndSettingsModal(buildProps({ activeSessionSlug: 'demo' }));
    subject._sessionCapabilityProjectionResolver = resolveSessionCapabilityProjection;
    subject.state = {
      ...subject.state,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: false,
      sponsoredAccess: {
        ai: { status: 'needs-wallet' },
        arweave: { status: 'no-gate' },
        rpc: { status: 'no-gate' },
        txGas: { status: 'no-gate' },
      },
    };
    subject.getActiveSessionSlug = jest.fn(() => 'demo');

    render(subject.getPreLoginSettingsDisplay());

    expect(screen.getByTestId('ce-prelogin-session-select')).toBeInTheDocument();
    expect(screen.queryByLabelText('AI endpoint')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Network')).toBeInTheDocument();
      expect(screen.getByText(/The active session targets/i)).toBeInTheDocument();
      expect(screen.getByText('AI')).toBeInTheDocument();
      expect(screen.getByText('Arweave')).toBeInTheDocument();
      expect(screen.getByText('RPC')).toBeInTheDocument();
      expect(screen.getByText('Tx gas')).toBeInTheDocument();
      expect(screen.getByText('Connect wallet')).toBeInTheDocument();
      expect(screen.getAllByText('Sponsored').length).toBeGreaterThan(0);
      expect(screen.getByRole('link', { name: 'Open session Demo Session' })).toBeInTheDocument();
      const sponsoredSessionDetail = screen.getAllByText(/The session pays for this/i)[0];
      expect(sponsoredSessionDetail.parentElement).toHaveTextContent(/Demo Session/i);
      expect(screen.queryByText('configured here')).not.toBeInTheDocument();
    });
  });

  it.each([false, true])('loads Worker sponsorship from a directory selection (signed in: %s)', async (signedIn) => {
    const slug = 'sponsored-session';
    const origin = `https://sponsored-${signedIn}.example.test`;
    const sessionId = '0x00112233445566778899aabbccddeeff';
    const hint = {
      slug,
      sessionId,
      sessionName: 'Sponsored session',
      corsWorkerUrl: origin,
      workerCanonicalCleanRoute: true,
    };
    const config = buildPureWorkerSessionConfig({ ...hint, workerCanonicalCleanRoute: false, configRevision: 'v1' });
    getSessionConfigBySlugOrDefault.mockImplementation((selected) => (selected === slug ? hint : {}));
    const previousFetch = global.fetch;
    global.fetch = jest.fn(
      async (url) =>
        new Response(
          JSON.stringify(
            String(url).includes('/session-config')
              ? { ok: true, sessionSlug: slug, config }
              : { ok: true, sessionSlug: slug, resources: { ai: true, arweave: false, rpc: false, txGas: false } },
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    try {
      const ref = React.createRef();
      render(
        <LoginAndSettingsModal
          ref={ref}
          {...buildProps({
            activeSessionSlug: slug,
            ...(signedIn ? { account: WAGMI_ADDRESS, loginComplete: true, provider: 'passkey_eoa' } : {}),
          })}
        />,
      );
      if (!signedIn) await openPreLoginSettingsDrawer();
      else await clickAndSettle(screen.getByRole('button', { name: /^Config/ }));
      await waitFor(
        () =>
          expect(ref.current.state).toMatchObject({ sponsoredAccessLoading: false, sponsoredSessionConfig: config }),
        { timeout: 1000 },
      );
      expect(await screen.findByText('Sponsored')).toBeInTheDocument();
      expect(screen.queryByText('Not sponsored')).not.toBeInTheDocument();
      expect(screen.getByText(/Who may use it follows the session’s own rules/)).toBeInTheDocument();
      expect(ref.current.getDisplaySessionConfig(slug).sessionModeProfile).toEqual(config.sessionModeProfile);
      expect(global.fetch).toHaveBeenCalledWith(
        `${origin}/resource-presence`,
        expect.objectContaining({
          headers: { 'X-Session-Slug': slug },
        }),
      );
    } finally {
      global.fetch = previousFetch;
    }
  });

  it('keeps advanced scope and local AI controls behind Config with a visible shared session selector', async () => {
    getAllSessionSlugs.mockReturnValue(['demo']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      String(slug || '')
        .trim()
        .toLowerCase() === 'demo'
        ? {
            slug: 'demo',
            sessionName: 'Demo Session',
            sponsoredKeys: {
              ai: 'demo-ai',
            },
          }
        : {},
    );
    checkSponsoredAccess.mockImplementation(async () => ({ status: 'needs-wallet' }));

    render(<LoginAndSettingsModal {...buildProps({ activeSessionSlug: 'demo' })} />);

    await openPreLoginSettingsDrawer();

    expect(await screen.findByText('AI')).toBeInTheDocument();
    expect(screen.queryByText('Network')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-prelogin-session-select')).toBeInTheDocument();
    expect(screen.queryByLabelText('OpenAI API key')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('AI endpoint')).not.toBeInTheDocument();

    await openPreLoginConfigPanel();

    expect(screen.queryByText('Network')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-prelogin-session-select')).toBeInTheDocument();
    expect(screen.getAllByRole('combobox', { name: 'Session', exact: true })).toHaveLength(1);
    expect(screen.getByLabelText('OpenAI API key')).toBeInTheDocument();
    expect(screen.getByLabelText('AI endpoint')).toBeInTheDocument();
  });

  it('keeps Session outside the logged-out settings drawer and the preferences inside it', async () => {
    const props = buildProps({ toggleTooltips: jest.fn(), tooltipsEnabled: true });

    render(<LoginAndSettingsModal {...props} />);

    const sessionSummary = screen.getByTestId('ce-prelogin-session-select');
    expect(screen.queryByRole('button', { name: 'Explainers On' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-prelogin-settings-panel')).not.toBeInTheDocument();
    expect(sessionSummary).toBeInTheDocument();

    await openPreLoginSettingsDrawer();

    const panel = screen.getByTestId('ce-prelogin-settings-panel');
    const explainersToggle = within(panel).getByRole('button', { name: 'Explainers On' });

    expect(screen.getAllByRole('button', { name: 'Explainers On' })).toHaveLength(1);
    expect(panel).not.toContainElement(sessionSummary);
    expect(within(panel).queryByText('SESSION')).not.toBeInTheDocument();
    // Demo Mode is gone: the drawer's switches are Config and Explainers.
    expect(screen.queryByRole('button', { name: /Demo Mode/ })).not.toBeInTheDocument();

    fireEvent.click(explainersToggle);

    expect(props.toggleTooltips).toHaveBeenCalledTimes(1);
  });

  it('shows Config, Session, Explainers, Appearance and Language, and no Demo Mode, in the signed-in strip', () => {
    const subject = buildWrongNetworkSubject({ aiSettingsOpen: true });

    render(subject.getSettingsDisplay());

    const cells = Array.from(screen.getByTestId('ce-settings-quick-controls').children);
    expect(cells.map((cell) => cell.getAttribute('data-cell'))).toEqual([
      'config',
      'session',
      'explainers',
      'appearance',
      'language',
    ]);
    expect(within(cells[0]).getByRole('button', { name: 'Config' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(cells[2]).getByRole('button', { name: /Explainers/ })).toBeInTheDocument();
    expect(within(cells[3]).getByRole('button', { name: /^Appearance/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Demo Mode/ })).not.toBeInTheDocument();
  });

  it('renders the pre-login AI settings subsection with both provider key inputs and the Anthropic hint', async () => {
    render(<LoginAndSettingsModal {...buildProps()} />);

    await openPreLoginSettingsDrawer();
    await openPreLoginConfigPanel();

    expect(screen.getByText('AI settings')).toBeInTheDocument();
    expect(screen.getByLabelText('OpenAI API key')).toBeInTheDocument();
    expect(screen.getByLabelText('Anthropic API key')).toBeInTheDocument();
    expect(screen.getByText(/Anthropic powers local text tasks here/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Audio and transcription still use local OpenAI, session defaults, or a custom endpoint/i),
    ).toBeInTheDocument();
  });

  it('saves an OpenAI pre-login key and activates the local Terra preset', async () => {
    render(<LoginAndSettingsModal {...buildProps()} />);

    await openPreLoginSettingsDrawer();
    await openPreLoginConfigPanel();
    fireEvent.change(screen.getByLabelText('OpenAI API key'), {
      target: { value: 'sk-open-test' },
    });

    await waitFor(() => {
      expect(saveLocalAiSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          useLocal: true,
          preset: 'gpt-6.1-terra',
          mode: 'openai',
          models: expect.objectContaining({
            fast: 'gpt-6.1-terra',
            thinking: 'gpt-6.1-sol',
          }),
          providers: expect.objectContaining({
            openai: expect.objectContaining({
              apiKey: 'sk-open-test',
            }),
          }),
        }),
      );
    });
  });

  it('saves an Anthropic pre-login key and activates the local Claude Sonnet preset', async () => {
    render(<LoginAndSettingsModal {...buildProps()} />);

    await openPreLoginSettingsDrawer();
    await openPreLoginConfigPanel();
    fireEvent.change(screen.getByLabelText('Anthropic API key'), {
      target: { value: 'sk-ant-test' },
    });

    await waitFor(() => {
      expect(saveLocalAiSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          useLocal: true,
          preset: 'claude-sonnet',
          mode: 'anthropic',
          models: expect.objectContaining({
            fast: 'claude-sonnet-5-5',
            thinking: 'claude-sonnet-5-5',
          }),
          providers: expect.objectContaining({
            anthropic: expect.objectContaining({
              apiKey: 'sk-ant-test',
            }),
          }),
        }),
      );
    });
  });

  it('lets pre-login settings switch the active session before connect', async () => {
    getAllSessionSlugs.mockReturnValue(['edge']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      String(slug || '') === 'edge' ? { slug: 'edge', sessionName: 'Edge Session' } : {},
    );
    const props = buildProps({
      updateGlobalSessionSelection: jest.fn(),
      activeSessionSlug: '',
    });

    render(<LoginAndSettingsModal {...props} />);

    await openPreLoginSettingsDrawer();
    await openPreLoginConfigPanel();

    expect(screen.getByTestId('ce-prelogin-session-select')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Session'), {
      target: { value: 'edge' },
    });

    expect(props.updateGlobalSessionSelection).toHaveBeenCalledTimes(1);
    expect(props.updateGlobalSessionSelection).toHaveBeenCalledWith({
      primarySessionSlug: 'edge',
      selectedSessionScope: 'active',
    });
  });

  it('shows multi-session chips in pre-login settings and saves list mode without collapsing the selection', () => {
    getAllSessionSlugs.mockReturnValue(['edge', 'rxc']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '');
      if (normalized === 'edge') return { slug: 'edge', sessionName: 'Edge Session' };
      if (normalized === 'rxc') return { slug: 'rxc', sessionName: 'Debate Session' };
      return {};
    });
    const props = buildProps({
      selectedSessionScope: 'list',
      selectedSessionSlugs: ['edge', 'rxc'],
      updateGlobalSessionSelection: jest.fn(),
    });
    const subject = new LoginAndSettingsModal(props);
    subject.state = {
      ...subject.state,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: true,
      sessionScanScope: 'list',
      sessionScanSlugs: ['edge', 'rxc'],
      sessionScanSlugsInput: 'edge, rxc',
    };
    subject.getSessionScanScopeValue = jest.fn(() => 'list');
    subject.getConfiguredSessionScanSlugs = jest.fn(() => ['edge', 'rxc']);
    subject.getActiveSessionSlug = jest.fn(() => 'edge');

    render(subject.getPreLoginSettingsDisplay());

    expect(screen.getByTestId('ce-prelogin-session-select').selectedOptions[0]).toHaveTextContent(
      'Selected sessions (2)',
    );
    expect(screen.getByTestId('ce-prelogin-session-scope-chip-edge')).toBeInTheDocument();
    expect(screen.getByTestId('ce-prelogin-session-scope-chip-rxc')).toBeInTheDocument();
    const mode = screen.getByTestId('ce-prelogin-session-scope-mode');
    expect(Array.from(mode.options).map((option) => option.textContent)).toEqual([
      'Selected session',
      'List of sessions',
    ]);
    expect(mode).toHaveValue('list');
    expect(screen.queryByTestId('ce-prelogin-session-scope-selected-hint')).not.toBeInTheDocument();
  });

  it.each([
    ['active', 'edge', /is the selected session\./],
    ['all', 'edge', /Home is set to ALL/],
    ['general', 'edge', /No session is selected, so General shows\./],
    ['active', '', /No session is selected, so General shows\./],
  ])('says what Selected session means for a stored %s scope (session "%s")', (scope, slug, words) => {
    const subject = new LoginAndSettingsModal(buildProps({ updateGlobalSessionSelection: jest.fn() }));
    subject.state = { ...subject.state, preLoginSettingsOpen: true, preLoginConfigOpen: true };
    subject.getSessionScanScopeValue = jest.fn(() => scope);
    subject.getConfiguredSessionScanSlugs = jest.fn(() => ['rxc']);
    subject.getActiveSessionSlug = jest.fn(() => slug);

    render(subject.getPreLoginSettingsDisplay());

    const mode = screen.getByTestId('ce-prelogin-session-scope-mode');
    expect(mode).toHaveValue('active');
    expect(mode).toHaveAccessibleDescription(words);
    // No tick boxes that look live while "Selected session" is in force.
    expect(screen.queryByTestId(/ce-prelogin-session-scope-chip-/)).not.toBeInTheDocument();
  });

  it('collapses long pre-login session lists to three rows until see more is clicked', () => {
    getAllSessionSlugs.mockReturnValue(['edge', 'alpha', 'beta', 'rxc']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '');
      if (normalized === 'edge') return { slug: 'edge', sessionName: 'Edge Session' };
      if (normalized === 'alpha') return { slug: 'alpha', sessionName: 'Alpha Session' };
      if (normalized === 'beta') return { slug: 'beta', sessionName: 'Beta Session' };
      if (normalized === 'rxc') return { slug: 'rxc', sessionName: 'Debate Session' };
      return {};
    });
    const subject = new LoginAndSettingsModal(
      buildProps({
        selectedSessionScope: 'list',
        selectedSessionSlugs: ['edge', 'rxc'],
      }),
    );
    subject._sessionCapabilityProjectionResolver = resolveSessionCapabilityProjection;
    subject.state = {
      ...subject.state,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: true,
      sessionScanScope: 'list',
      sessionScanSlugs: ['edge', 'rxc'],
    };
    subject.getSessionScanScopeValue = jest.fn(() => 'list');
    subject.getConfiguredSessionScanSlugs = jest.fn(() => ['edge', 'rxc']);
    subject.getActiveSessionSlug = jest.fn(() => 'edge');

    render(subject.getPreLoginSettingsDisplay());

    expect(screen.getAllByTestId(/ce-prelogin-session-scope-chip-/)).toHaveLength(3);
    expect(screen.getByTestId('ce-prelogin-session-scope-expand-toggle')).toHaveTextContent('See more (2 more)');
    expect(screen.queryByTestId('ce-prelogin-session-scope-chip-beta')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-prelogin-session-scope-expand-toggle'));

    expect(screen.getAllByTestId(/ce-prelogin-session-scope-chip-/)).toHaveLength(5);
    expect(screen.getByTestId('ce-prelogin-session-scope-chip-beta')).toBeInTheDocument();
    expect(screen.getByTestId('ce-prelogin-session-scope-expand-toggle')).toHaveTextContent('Show less');
  });

  it('removes passive selected-session helper copy from the pre-login drawer', () => {
    getAllSessionSlugs.mockReturnValue(['edge', 'rxc']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '');
      if (normalized === 'edge') return { slug: 'edge', sessionName: 'Edge Session' };
      if (normalized === 'rxc') return { slug: 'rxc', sessionName: 'Debate Session' };
      return {};
    });
    const subject = new LoginAndSettingsModal(
      buildProps({
        selectedSessionScope: 'list',
        selectedSessionSlugs: ['edge', 'rxc'],
      }),
    );
    subject.state = {
      ...subject.state,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: true,
      sessionScanScope: 'list',
      sessionScanSlugs: ['edge', 'rxc'],
    };
    subject.getSessionScanScopeValue = jest.fn(() => 'list');
    subject.getConfiguredSessionScanSlugs = jest.fn(() => ['edge', 'rxc']);
    subject.getActiveSessionSlug = jest.fn(() => 'edge');

    render(subject.getPreLoginSettingsDisplay());

    expect(screen.queryByText(/List mode will scan/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Selected 2 sessions?/i)).not.toBeInTheDocument();
  });

  it('completes passkey wallet sign-in from the rendered login view', async () => {
    passkeyWallet.unlockPasskeyWallet.mockResolvedValue(PASSKEY_ADDRESS);
    const props = buildProps();
    const subject = new LoginAndSettingsModal(props);
    subject._isMounted = true;

    // Not mounted, so pressing the card would not open its view: it is chosen here.
    subject.state = { ...subject.state, signInMethod: 'passkey' };
    render(subject.getModalDisplay());
    fireEvent.click(getPasskeyLoginButton());

    expect(props.updateLoginInfo).toHaveBeenNthCalledWith(1, {
      loginInProgress: true,
      loginComplete: false,
      provider: 'passkey_eoa',
    });

    await waitFor(() => {
      expect(props.changeAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          account: PASSKEY_ADDRESS,
          provider: 'passkey_eoa',
        }),
      );
    });

    const payload = props.changeAccount.mock.calls[0][0];
    expect(payload).not.toHaveProperty('availableETH');
    expect(payload).not.toHaveProperty('ETHBalance');

    expect(props.updateLoginInfo).toHaveBeenLastCalledWith({
      loginInProgress: false,
      loginComplete: true,
      provider: 'passkey_eoa',
    });
  });

  it('labels passkey registration as creation while it is in progress', () => {
    const subject = new LoginAndSettingsModal(
      buildProps({
        loginComplete: false,
        loginInProgress: true,
        provider: 'passkey_eoa',
      }),
    );
    subject.state = {
      ...subject.state,
      passkeyMode: 'create',
    };

    render(subject.getModalDisplay());

    expect(screen.getByText('creating passkey...')).toBeInTheDocument();
    expect(screen.queryByText('logging in...')).not.toBeInTheDocument();
  });

  it('resets back to a logged-out state when passkey wallet sign-in fails', async () => {
    passkeyWallet.unlockPasskeyWallet.mockRejectedValue(new Error('passkey rejected'));
    const props = buildProps();
    const subject = new LoginAndSettingsModal(props);
    subject._isMounted = true;

    // Not mounted, so pressing the card would not open its view: it is chosen here.
    subject.state = { ...subject.state, signInMethod: 'passkey' };
    render(subject.getModalDisplay());
    fireEvent.click(getPasskeyLoginButton());

    await waitFor(() => {
      expect(props.updateLoginInfo).toHaveBeenLastCalledWith({
        loginInProgress: false,
        loginComplete: false,
        provider: null,
      });
    });

    expect(props.changeAccount).not.toHaveBeenCalled();
  });

  it('renders logged-in controls and disconnects wagmi users from the modal', async () => {
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      slug === 'demo-1'
        ? buildRegistrySessionConfig({
            slug: 'demo-1',
            sessionName: 'Demo Session',
            networkChainId: 11155420,
          })
        : {},
    );
    const props = buildProps({
      account: WAGMI_ADDRESS,
      activeSessionSlug: 'demo-1',
      loginComplete: true,
      provider: 'wagmi',
      wagmiDisconnect: jest.fn().mockResolvedValue(undefined),
    });
    const subject = new LoginAndSettingsModal(props);
    subject.getSettingsDisplay = jest.fn(() => null);

    render(subject.getModalDisplay());

    // The profile loads lazily; the dialog's rows then sit in its list.
    const profileShell = (await screen.findByTestId('mock-user-page')).closest(`.${styles.accountModalProfileShell}`);

    expect(profileShell).toBeTruthy();
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-view-address', WAGMI_ADDRESS);
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-active-session-slug', 'demo-1');
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-network-chain-id', '11155420');
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-session-config-chain-id', '11155420');
    expect(screen.getByRole('button', { name: /bookmarks/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /disconnect/i }));

    await waitFor(() => {
      expect(props.wagmiDisconnect).toHaveBeenCalledTimes(1);
      expect(props.updateLoginInfo).toHaveBeenCalledWith({
        loginInProgress: false,
        loginComplete: false,
        provider: null,
      });
      expect(props.changeAccount).toHaveBeenCalledWith({});
      expect(clearAllWorkerSessionTokens).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem('ce:userDisconnected')).toBe('true');
    });
  });

  it('does not pass legacy chain metadata into the account profile for a pure Worker session', () => {
    getSessionConfigBySlugOrDefault.mockImplementation((slug) =>
      slug === 'demo-sh'
        ? {
            slug: 'demo-sh',
            sessionName: 'Worker Session',
            networkChainId: 11155420,
            corsWorkerUrl: 'https://demo-sh.example.test',
            sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          }
        : {},
    );
    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        activeSessionSlug: 'demo-sh',
        loginComplete: true,
        provider: 'wagmi',
      }),
    );

    render(subject.getModalDisplay());

    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-active-session-slug', 'demo-sh');
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-network-chain-id', '');
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-session-config-chain-id', '11155420');
  });

  it('replaces the legacy settings summary strip with compact supported-resource cards', async () => {
    getAllSessionSlugs.mockReturnValue(['demo', 'edge']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'demo') {
        return buildRegistrySessionConfig({
          slug: 'demo',
          sessionName: 'Demo Session',
          sponsoredKeys: {
            ai: 'demo-ai',
            arweave: 'demo-ar',
            rpc: 'demo-rpc',
          },
        });
      }
      if (normalized === 'edge') {
        return buildRegistrySessionConfig({
          slug: 'edge',
          sessionName: 'Edge Session',
          sponsoredKeys: {
            ai: 'edge-ai',
          },
        });
      }
      return {};
    });
    checkSponsoredAccess.mockImplementation(async ({ resourceKey }) => {
      if (resourceKey === 'ai') {
        return { status: 'granted' };
      }
      if (resourceKey === 'rpc') {
        return { status: 'granted' };
      }
      if (resourceKey === 'arweave') {
        return { status: 'granted' };
      }
      return { status: 'no-gate' };
    });

    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        activeSessionSlug: 'demo',
        loginComplete: true,
        provider: 'wagmi',
      }),
    );
    subject._sessionCapabilityProjectionResolver = resolveSessionCapabilityProjection;
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      sponsoredAccess: {
        ai: { status: 'granted' },
        arweave: { status: 'granted' },
        rpc: { status: 'granted' },
        txGas: { status: 'no-gate' },
      },
    };
    subject.getActiveSessionSlug = jest.fn(() => 'demo');

    const { rerender } = render(subject.getSettingsDisplay());

    expect(await screen.findByText('AI')).toBeInTheDocument();
    expect(screen.getByText('Arweave')).toBeInTheDocument();
    expect(screen.getByText('RPC')).toBeInTheDocument();
    expect(screen.queryByText('Source')).not.toBeInTheDocument();
    expect(screen.queryByText('Provider')).not.toBeInTheDocument();
    expect(screen.queryByText('AI gate')).not.toBeInTheDocument();
    expect(screen.queryByText('RPC scan scope')).not.toBeInTheDocument();
    expect(screen.queryByText(/Gate status is evaluated against the active session/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open session Demo Session' })).toBeInTheDocument();
    const sponsoredSessionDetail = screen.getAllByText(
      /Sponsored key is available for the active session|The session pays for this/i,
    )[0];
    expect(sponsoredSessionDetail.parentElement).toHaveTextContent(/Demo Session/i);
    expect(screen.queryByText('configured here')).not.toBeInTheDocument();
    expect(screen.queryAllByText('Edge Session')).toHaveLength(0);

    expect(screen.getByRole('button', { name: 'Show other AI sponsor sessions' })).toBeInTheDocument();
    subject.state = {
      ...subject.state,
      expandedSponsorResources: {
        ...subject.state.expandedSponsorResources,
        ai: true,
      },
    };
    rerender(subject.getSettingsDisplay());

    expect((await screen.findAllByText('Edge Session')).length).toBeGreaterThan(0);
  });

  it('does not expose another session’s RPC capability in the active session settings', async () => {
    getAllSessionSlugs.mockReturnValue(['op-session-test']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (!normalized) {
        return {
          slug: '',
          sessionName: 'General',
          sponsoredKeys: {},
        };
      }
      if (normalized === 'op-session-test') {
        return {
          slug: 'op-session-test',
          sessionName: 'OP Session Test',
          sponsoredKeys: {
            rpc: 'sponsored-rpc',
          },
        };
      }
      return {};
    });
    checkSponsoredAccess.mockImplementation(async () => ({ status: 'unknown' }));

    const modalRef = React.createRef();

    render(
      <LoginAndSettingsModal
        {...buildProps({
          account: WAGMI_ADDRESS,
          activeSessionSlug: '',
          loginComplete: true,
          provider: 'wagmi',
        })}
        ref={modalRef}
      />,
    );

    await act(async () => {
      modalRef.current.setState({
        aiSettingsOpen: true,
        sponsoredAccess: {
          ai: { status: 'unknown' },
          arweave: { status: 'unknown' },
          rpc: { status: 'denied' },
          txGas: { status: 'unknown' },
        },
      });
    });

    expect(await screen.findByText('AI')).toBeInTheDocument();
    expect(screen.queryByText('RPC')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resource keys/i })).not.toBeInTheDocument();
  });

  it('does not render the legacy send-testnet-funds control in settings', () => {
    const props = buildProps({
      account: WAGMI_ADDRESS,
      loginComplete: true,
      provider: 'wagmi',
      activeSessionSlug: 'edge',
    });
    const subject = new LoginAndSettingsModal(props);

    render(subject.getSettingsDisplay());

    expect(screen.queryByTestId('mock-send-testnet-funds')).not.toBeInTheDocument();
  });

  it('removes passive selected-session helper copy from the logged-in session panel', () => {
    getAllSessionSlugs.mockReturnValue(['edge', 'rxc']);
    getSessionConfigBySlugOrDefault.mockImplementation((slug) => {
      const normalized = String(slug || '');
      if (normalized === 'edge') return { slug: 'edge', sessionName: 'Edge Session' };
      if (normalized === 'rxc') return { slug: 'rxc', sessionName: 'Debate Session' };
      return {};
    });
    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        loginComplete: true,
        provider: 'wagmi',
        activeSessionSlug: 'edge',
        selectedSessionScope: 'list',
        selectedSessionSlugs: ['edge', 'rxc'],
      }),
    );
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      sessionScanScope: 'list',
      sessionScanSlugs: ['edge', 'rxc'],
      aiSettingsSectionsOpen: {
        ...subject.state.aiSettingsSectionsOpen,
        session: true,
      },
    };
    subject.getSessionScanScopeValue = jest.fn(() => 'list');
    subject.getConfiguredSessionScanSlugs = jest.fn(() => ['edge', 'rxc']);
    subject.getActiveSessionSlug = jest.fn(() => 'edge');

    render(subject.getSettingsDisplay());

    expect(screen.queryByText(/List mode will scan/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Selected 2 sessions?/i)).not.toBeInTheDocument();
  });

  it('renders sponsored access errors in the compact supported-resource cards', () => {
    const props = buildProps({
      account: WAGMI_ADDRESS,
      loginComplete: true,
      provider: 'wagmi',
      activeSessionSlug: 'edge',
    });
    const subject = new LoginAndSettingsModal(props);
    subject._sessionCapabilityProjectionResolver = resolveSessionCapabilityProjection;
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      sponsoredAccessLoading: false,
      sponsoredAccess: {
        ai: null,
        arweave: null,
        rpc: {
          status: 'error',
          gate: {
            label: 'RPC Gate',
            mode: 'any',
          },
        },
        txGas: null,
      },
    };
    subject.getSessionDescriptor = jest.fn(() => ({ label: 'Edge Session' }));
    subject.getDisplaySessionConfig = jest.fn(() =>
      buildRegistrySessionConfig({
        slug: 'edge',
        sessionName: 'Edge Session',
        sponsoredKeys: { rpc: 'edge-rpc' },
      }),
    );
    subject.getSettingsSessionOptions = jest.fn(() => [{ slug: 'edge', label: 'Edge Session' }]);
    subject.getSponsoredSessionSources = jest.fn(() => ({
      byResource: {
        ai: [],
        arweave: [],
        rpc: [{ slug: 'edge', label: 'Edge Session', slugLabel: 'edge', isActive: true }],
        txGas: [],
      },
      rpcScope: [],
    }));

    render(subject.getSettingsDisplay());

    expect(screen.getByText('Check unavailable')).toBeInTheDocument();
    expect(screen.getAllByText('Edge Session').length).toBeGreaterThan(0);
    expect(screen.getByText('We could not confirm gate access for the active-session sponsor.')).toBeInTheDocument();
    expect(screen.queryByText('RPC Gate · ANY')).not.toBeInTheDocument();
  });

  it('keeps unresolved sponsored AI access in a non-terminal state', () => {
    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        activeSessionSlug: 'edge',
        loginComplete: true,
        provider: 'wagmi',
      }),
    );
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      sponsoredAccessLoading: false,
      sponsoredAccess: {
        ai: { status: 'unresolved' },
        arweave: null,
        rpc: null,
        txGas: null,
      },
    };
    subject.getDisplaySessionConfig = jest.fn(() => ({
      slug: 'edge',
      sessionName: 'Edge Session',
      sponsoredKeys: {
        ai: 'edge-ai',
      },
    }));
    subject.getSessionDescriptor = jest.fn(() => ({
      label: 'Edge Session',
      _sessionName: 'Edge Session',
    }));
    subject.getSettingsSessionOptions = jest.fn(() => [{ slug: 'edge', label: 'Edge Session' }]);
    subject.getSponsoredSessionSources = jest.fn(() => ({
      byResource: {
        ai: [{ slug: 'edge', label: 'Edge Session', slugLabel: 'edge', isActive: true }],
        arweave: [],
        rpc: [],
        txGas: [],
      },
      rpcScope: [],
    }));

    render(subject.getSettingsDisplay());

    expect(screen.getByText('Check unavailable')).toBeInTheDocument();
    expect(screen.getByText('We could not confirm gate access for the active-session sponsor.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Sponsored key configured')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Sponsored key configured (SBT required)')).not.toBeInTheDocument();
  });

  it('keeps gas transaction UI hidden even when faucet success state exists', () => {
    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        activeSessionSlug: 'edge',
        loginComplete: true,
        provider: 'wagmi',
        wagmiAddress: WAGMI_ADDRESS,
      }),
    );
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      sentTxHash: '0xfeed1234',
      testFundsStatusMessage: 'Test gas sent.',
      testFundsStatusTone: 'success',
    };
    subject.getSessionDescriptor = jest.fn(() => ({ label: 'Edge Session' }));
    subject.getSponsoredSessionSources = jest.fn(() => ({
      byResource: {
        ai: [],
        arweave: [],
        rpc: [],
        txGas: [{ slug: 'edge', label: 'Edge Session', slugLabel: 'edge', isActive: true }],
      },
      rpcScope: [],
    }));

    render(subject.getSettingsDisplay());

    expect(screen.queryByTestId('ce-settings-get-test-gas')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-settings-get-test-gas-status')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /view tx/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Test gas sent/i)).not.toBeInTheDocument();
  });

  it('does not render manual Get test gas when only another session has faucet sponsorship', () => {
    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        activeSessionSlug: 'edge',
        loginComplete: true,
        provider: 'wagmi',
        wagmiAddress: WAGMI_ADDRESS,
        wagmiBalance: { data: { value: 1n } },
      }),
    );
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      walletBalanceWei: { isZero: () => false },
      sponsoredAccessLoading: false,
      sponsoredAccess: {
        ai: null,
        arweave: null,
        rpc: null,
        txGas: null,
      },
    };
    subject.getSessionDescriptor = jest.fn(() => ({ label: 'Edge Session' }));
    subject.getSponsoredSessionSources = jest.fn(() => ({
      byResource: {
        ai: [],
        arweave: [],
        rpc: [],
        txGas: [{ slug: 'demo', label: 'Demo Session', slugLabel: 'demo', isActive: false }],
      },
      rpcScope: [],
    }));

    render(subject.getSettingsDisplay());

    expect(screen.queryByTestId('ce-settings-get-test-gas')).not.toBeInTheDocument();
  });

  it('keeps gas transaction UI hidden even when auto-funding errors are present', () => {
    const subject = new LoginAndSettingsModal(
      buildProps({
        account: WAGMI_ADDRESS,
        activeSessionSlug: 'edge',
        loginComplete: true,
        provider: 'wagmi',
        wagmiAddress: WAGMI_ADDRESS,
      }),
    );
    subject.state = {
      ...subject.state,
      aiSettingsOpen: true,
      testFundsStatusMessage: 'Auto-funding failed: Token missing faucet scope.',
      testFundsStatusTone: 'error',
    };
    subject.getSessionDescriptor = jest.fn(() => ({ label: 'Edge Session' }));
    subject.getSponsoredSessionSources = jest.fn(() => ({
      byResource: {
        ai: [],
        arweave: [],
        rpc: [],
        txGas: [{ slug: 'edge', label: 'Edge Session', slugLabel: 'edge', isActive: true }],
      },
      rpcScope: [],
    }));

    render(subject.getSettingsDisplay());

    expect(screen.queryByTestId('ce-settings-get-test-gas')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-settings-get-test-gas-status')).not.toBeInTheDocument();
    expect(screen.queryByText(/Auto-funding failed/i)).not.toBeInTheDocument();
  });
});

describe('LoginAndSettingsModal agent token login', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearAgentClientLoginEnvelope('alpha');
    window.history.replaceState({}, '', '/session/alpha');
    global.fetch = jest.fn(async (url) =>
      new URL(url).pathname === '/capabilities'
        ? new Response(
            JSON.stringify({
              ok: true,
              features: ['agent_http_v1'],
              agentHttp: { ready: true },
              agentSessionWrapped: { origin: 'https://session-worker.example' },
            }),
          )
        : new Response(
            JSON.stringify({
              ok: true,
              sessionSlug: 'alpha',
              sessionId: '0x00112233445566778899aabbccddeeff',
              accountAddress: '0x3333333333333333333333333333333333333333',
              workerUrl: 'https://session-worker.example',
              agentCredential: {
                kind: 'session_agent_browser_token',
                token: 'agent-browser-token',
                expiresAt: '2027-07-05T00:00:00.000Z',
              },
              workerCredential: {
                kind: 'session_worker_jwt',
                token: 'jwt-session-token',
                expiresAt: '2027-07-05T00:00:00.000Z',
              },
              expiresAt: '2027-07-05T00:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    clearAgentClientLoginEnvelope('alpha');
    window.localStorage.clear();
    window.sessionStorage.clear();
    delete global.__CE_AGENT_CLIENT_LOGIN_ENVELOPES__;
  });

  it('supports hosted HTTP agent-token login and clears raw tokens after exchange', async () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.surfaces.agentHttp = true;
    const props = buildProps({
      activeSessionSlug: 'alpha',
      sessionConfig: {
        slug: 'alpha',
        sessionId: '0x00112233445566778899aabbccddeeff',
        corsWorkerUrl: 'https://session-worker.example',
        sessionModeProfile: profile,
      },
    });
    render(<LoginAndSettingsModal {...props} />);

    fireEvent.click(screen.getByTestId('ce-agent-token-login-toggle'));
    const input = screen.getByTestId('ce-agent-token-login-input');
    fireEvent.change(input, { target: { value: RAW_AGENT_TOKEN } });

    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-agent-token-login-submit'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(props.updateLoginInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          loginComplete: true,
          provider: 'agent_token',
        }),
      );
    });

    expect(input).toHaveValue('');
    expect(window.location.href).not.toContain(RAW_AGENT_TOKEN);
    expect(JSON.stringify(window.localStorage)).not.toContain(RAW_AGENT_TOKEN);
    expect(Object.values(window.sessionStorage).join('\n')).not.toContain(RAW_AGENT_TOKEN);
    expect(Object.values(window.sessionStorage).join('\n')).not.toContain('agent-browser-token');
    expect(Object.values(window.sessionStorage).join('\n')).not.toContain('jwt-session-token');
    expect(JSON.stringify(props.changeAccount.mock.calls)).not.toContain(RAW_AGENT_TOKEN);
    expect(JSON.stringify(props.updateLoginInfo.mock.calls)).not.toContain(RAW_AGENT_TOKEN);
  });

  it('keeps token login hidden when the hosted profile explicitly disables HTTP despite legacy flags', () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    render(
      <LoginAndSettingsModal
        {...buildProps({
          activeSessionSlug: 'alpha',
          sessionConfig: { slug: 'alpha', sessionModeProfile: profile },
        })}
      />,
    );
    expect(screen.queryByTestId('ce-agent-token-login-toggle')).not.toBeInTheDocument();
  });

  it('hides agent-token login for normal sessions', () => {
    render(
      <LoginAndSettingsModal
        {...buildProps({
          activeSessionSlug: 'alpha',
          sessionConfig: { slug: 'alpha', sessionName: 'Normal Session' },
        })}
      />,
    );

    expect(screen.queryByTestId('ce-agent-token-login-toggle')).not.toBeInTheDocument();
  });
});
