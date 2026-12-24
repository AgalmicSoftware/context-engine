import { holdsAgentLinkAccountForPath, isAgentLinkProvider } from 'utilities/session/agentLinkAccount';
import { logoutClientAuth, CLIENT_AUTH_LOGOUT_EVENT } from '../../utilities/session/clientAuthLogout';
import { getClientAuthGeneration } from '../../utilities/session/clientAuthGeneration';
import { DEFAULT_AI_MODEL } from '../../../../shared/aiDefaults.mjs';
import { takesReasoningEffort } from '../../../../shared/aiModelFamily.mjs';
/** @file LoginAndSettingsModal.tsx */
import React, { Component, Suspense } from 'react';
import { connect } from 'react-redux';
import { ethers } from 'ethers';
import { changeAccount } from '../../actions/accountActions.js';
import type { RootState } from '../../reducers/index.js';
import {
  toggleLoginModal,
  updateLoginInfo,
  changeFocusedTab,
  toggleTooltips,
  changeActiveSessionSlug,
  updateGlobalSessionSelection,
} from '../../actions/sessionStateActions.js';

// Hooks HOC
import { WagmiHooksHOC } from '../HooksHOC/withWagmiBridge';
import type { WagmiInjectedProps } from '../HooksHOC/withWagmiBridge';

// CSS, icons, logos
import '../../assets/css/contextEngine.scss';
import styles from './Account.module.scss';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faWindowClose } from '@fortawesome/free-solid-svg-icons';

// Reactstrap components
import { Button, Card, CardBody, CardHeader, CardFooter, Modal } from 'reactstrap';

import SessionChipSelector from '../Shared/SessionChipSelector';
import GlobalSessionSelector from '../Shared/GlobalSessionSelector';
import { LoginSettingsSupportedResourceCard } from './LoginSettingsResourceSummary';
import { LoginSettingsInlineNetworkSummary, LoginSettingsPanelNetworkSummary } from './LoginSettingsNetworkSummary';
import { LoginSettingsConfigToggleControl, LoginSettingsControlRow } from './LoginSettingsControlRow';
import { getLoginSettingsSponsoredConfigKey } from './loginSettingsConfigIdentity';
import LoginSettingsSectionCard from './LoginSettingsSectionCard';
import LoginModalDisplayBody, { isGoogleStatus, type SignInMethod } from './LoginModalDisplayBody';
import LoginTooltipsToggleControl from './LoginTooltipsToggleControl';
import LoginPreLoginConfigPanel from './LoginPreLoginConfigPanel';
import LoginPreLoginSettingsDisplay from './LoginPreLoginSettingsDisplay';
import { DEFAULT_AUTO_REQUEST_TESTNET_FUNDS, DEFAULT_CHAIN_ID } from '../../variables/appConfig.js';
import contractScripts, {
  getAllSessionSlugs,
  getDemoSessionConfigBySlug,
  getSessionConfigBySlugOrDefault,
  getProviderLocation,
  getSessionNetwork,
} from '../../utilities/web3/chainGateway.js';
import { cryptoUtils } from '../../utilities/crypto/cryptography.js';
import * as passkeyWallet from '../../wallet/passkeyWallet.js';
import { saveLoginFile, type ChosenLoginFile } from './LoginFileAccess';
import {
  GOOGLE_SIGN_IN_SWITCH_FEATURE,
  closeGoogleWindow,
  googleClientId,
  googleSignInOffered,
  openGoogleWindow,
  readGoogleKeptAccount,
  rememberGoogleKeptAccount,
} from '../../utilities/session/googleSignIn';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import {
  getSessionAiSettings,
  getLocalAiSettings,
  saveLocalAiSettings,
  clearLocalAiSettings,
  AI_PRESET_CONFIGS,
  DEFAULT_REASONING_EFFORT,
  applyPreLoginAiProviderKeyChange,
  deriveAiPreset,
} from '../../utilities/ai/aiSettings.js';
import {
  getLocalSessionResourceKeys,
  saveLocalResourceKeys,
  clearLocalResourceKeys,
} from '../../utilities/session/resourceKeys.js';
import { getWorkerSessionToken, clearAllWorkerSessionTokens } from '../../utilities/worker/workerAuth.js';
import type { WorkerResourcePresence } from '../../utilities/worker/workerResourcePresence';
import { stripPublicUrlBasePath } from '../../utilities/ui/publicUrl';
import { resolveActiveSessionSlug, resolveSessionSlugFromPathname } from '../../utilities/session/sessionNaming.js';
import { wasUserExplicitlyDisconnected } from '../../utilities/web3/wagmiDisconnectState.js';
import { notify } from '../../utilities/ui/notify.js';
import {
  normalizeSessionScanScope,
  normalizeSessionScanSlugs,
  readSessionScanScope,
  readSessionScanSlugs,
} from '../../utilities/session/sessionScanScope.js';
import { clearCacheNamespace, initCacheManager } from '../../utilities/cache/cacheScripts.js';
import { toStr } from '../../utilities/shared/primitives.js';
import { shortSessionAddress } from '../../utilities/session/sessionNames';
import {
  derivePrimarySessionSlugFromList,
  normalizeGlobalSessionSelection,
  readStoredGlobalSessionSelection,
  type GlobalSessionSelection,
} from '../../utilities/session/globalSessionState.js';
import { isHostedAgentSessionConfig } from '../../utilities/session/sessionBackendKind';
import { isSessionModeProfileAgentHttpEnabled } from '../../utilities/session/sessionModeProfile';
import { agentHandoffPanelKey, requestAgentDelegateKey } from '../../utilities/session/agentHandoff';
import { takeAiPromptRequest } from '../../utilities/session/aiPromptLink';
import SignAgentsOutControl from './SignAgentsOutControl';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import {
  exchangeAgentClientLogin,
  extractAgentClientToken,
  readAgentClientLoginEnvelope,
} from '../../utilities/session/agentClientLogin';

// Chain helpers
import { chainHexId, chainHttpRpc, chainHttpRpcNoPath, chainCurrency, getChainById } from '../../variables/chains.js';
import { createLogger } from 'utilities/logging.js';
import {
  buildBookmarksRoutePath,
  formatSettingsSessionSlug,
  normalizeSettingsSessionSlug,
} from './loginSettingsRouteHelpers';
import {
  formatResourceSponsorHint as formatLoginSettingsResourceSponsorHint,
  getSponsoredKeyAliases,
  mergeWorkerResourcePresenceIntoSponsoredKeys,
} from './loginSettingsSponsoredStatusHelpers';
import {
  getLoginSettingsOverviewContext,
  type LoginSettingsOverviewContext,
  type SponsoredSessionSources,
} from './loginSettingsOverviewContext';
import {
  LOGIN_SETTINGS_AI_REASONING_LEVELS as AI_REASONING_LEVELS,
  LOGIN_SETTINGS_AI_TASK_REASONING_ROWS as AI_TASK_REASONING_ROWS,
  formatLoginSettingsAiProviderLabel,
} from './loginSettingsAiDisplayHelpers';
import LoginAgentTokenPanel from './LoginAgentTokenPanel';
import LoginAgentHandoffPanel from './LoginAgentHandoffPanel';
import { buildSessionWizardSessionUrl } from '../Sessions/sessionWizardUrlSupport';
import {
  createLoginAgentActions,
  resolveValidatedWorkerCanonicalLoginConfig,
  type LoginDisplaySessionConfig,
} from './loginAndSettingsAgentTokenActions';
import {
  LOGIN_FILE_NOT_MADE_TEXT,
  createLoginPasskeyActions,
  restorePasskeyLoginPassively,
  takePasskeyStatusForNextOpening,
} from './loginAndSettingsPasskeyActions';
import type { LoginPasskeyNetwork, PasskeyWalletActionMode } from './loginAndSettingsPasskeyActions';
import { tr, trPlural } from '../../utilities/i18n/translate';

const LoginSettingsAiConfigContent = React.lazy(() => import('./LoginSettingsAiConfigContent'));
const LoginSettingsResourceKeysContent = React.lazy(() => import('./LoginSettingsResourceKeysContent'));

const accountLog = createLogger('account');
const normalizeAccountForComparison = (value: unknown): string =>
  String(value || '')
    .trim()
    .toLowerCase();
type LoginTargetNetwork = LoginPasskeyNetwork & {
  blockExplorers?: { default?: { name?: unknown; url?: unknown } };
};
interface LoginAndSettingsModalProps extends Partial<Omit<WagmiInjectedProps, 'network'>> {
  provider: string;
  network: WagmiInjectedProps['network'] | null;
  account: string;
  loginModalToggled: boolean;
  loginModalFocus: string;
  loginInProgress: boolean;
  loginComplete: boolean;
  focusedTab: number;
  activeSessionSlug: string;
  primarySessionSlug?: string;
  primarySessionExplicit: boolean | undefined;
  selectedSessionScope: string;
  selectedSessionSlugs: string[];
  tooltipsEnabled: boolean;
  changeAccount: (payload?: unknown) => void;
  toggleLoginModal: (payload?: unknown) => void;
  updateLoginInfo: (payload?: unknown) => void;
  toggleTooltips: (payload?: unknown) => void;
  changeFocusedTab: (payload?: unknown) => void;
  changeActiveSessionSlug: (payload?: unknown) => void;
  updateGlobalSessionSelection: (payload?: unknown) => void;
  sessionSlug?: string;
  sessionConfig?: unknown;
  [key: string]: unknown;
}

interface LoginAndSettingsModalState {
  wagmiLoginUpdateNeeded: boolean;
  firstModalAfterLogin: boolean;
  sendingTestFunds: boolean;
  sentTxHash: string;
  testFundsStatusMessage: string;
  testFundsStatusTone: string;
  passkeyWalletStatusMessage: string;
  passkeyWalletStatusTone: string;
  // Explanation behind the status's "?" button; any new status clears it.
  passkeyWalletStatusHelp: string;
  // The name of the login file this window last saved to the person's downloads.
  loginFileSavedName: string;
  /** The way in chosen from the log-in window's cards; '' shows the cards. */
  signInMethod: SignInMethod | '';
  /** The way in whose view Back just left, for the focus. */
  signInMethodLeft: SignInMethod | '';
  // A chosen login file that has a password, kept while its password is asked for. Never stored anywhere else.
  loginFileProtected: ChosenLoginFile | null;
  passkeyMode: PasskeyWalletActionMode;
  autoRequestTestnetFundsEnabled: boolean;
  autoSendTriggered: boolean;
  aiSettings: any;
  aiGroupSettings: any;
  aiSettingsDirty: boolean;
  aiSettingsStatus: string;
  aiSettingsOpen: boolean;
  aiSettingsSectionsOpen: Record<string, boolean>;
  expandedSponsorResources: Record<string, boolean>;
  resourceKeys: any;
  resourceKeysDirty: boolean;
  resourceKeysStatus: string;
  sponsoredAccess: any;
  sponsoredAccessLoading: boolean;
  workerResourcePresence: WorkerResourcePresence | null;
  /** The Worker session (its Worker and slug) whose Worker is known to keep the Google sign-in choice, or ''. */
  googleSwitchSession: string;
  sponsoredSessionConfig: LoginDisplaySessionConfig | null;
  sessionScanScope: string;
  sessionScanSlugs: string[];
  sessionScanSlugsInput: string;
  preLoginSettingsOpen: boolean;
  preLoginConfigOpen: boolean;
  agentTokenLoginOpen: boolean;
  agentTokenInput: string;
  agentTokenStatus: string;
  // Counts each Sign Agents Out, so the "Your AI agent" box starts afresh without its now dead key.
  agentsSignedOut: number;
  // The dialog was opened by a link for the person's AI prompt.
  agentPromptRequested: boolean;
  agentTokenError: string;
  walletBalanceWei: ethers.BigNumber | null;
}

type AiSettingsLike = Record<string, unknown> & {
  mode?: unknown;
  models?: Record<string, unknown>;
  modelProviders?: Record<string, unknown>;
  providers?: Record<string, unknown>;
  preset?: unknown;
  taskReasoningEffort?: Record<string, unknown>;
  transcription?: Record<string, unknown>;
};

type AiPresetOption = {
  key: string;
  label: string;
  badgeLabel: string;
  provider?: unknown;
  models?: Readonly<Record<string, unknown>>;
};

type AiPresetConfig = {
  provider?: unknown;
  models?: Readonly<Record<string, unknown>>;
};

type ChainIdLike =
  | {
      id?: unknown;
      chainId?: unknown;
    }
  | null
  | undefined;

type WagmiBalanceLike =
  | {
      data?: { value?: unknown };
      value?: unknown;
    }
  | null
  | undefined;

type TestFundsRequestOptions = {
  source?: 'manual' | 'auto';
};

export { buildBookmarksRoutePath };
const getErrorCode = (error: unknown) =>
  error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
const getErrorMessage = (error: unknown): string =>
  error instanceof Error
    ? error.message
    : error && typeof error === 'object'
      ? toStr((error as { message?: unknown }).message)
      : toStr(error);
const uniqueList = <T = unknown,>(values: T[] = []) =>
  Array.from(
    new Set((Array.isArray(values) ? values : []).filter((value): value is T => value !== undefined && value !== null)),
  );
const readChainIdLike = (value: ChainIdLike): unknown =>
  value && typeof value === 'object' ? (value.id ?? value.chainId ?? 0) : 0;
const readWagmiBalanceValue = (value: WagmiBalanceLike): unknown =>
  value && typeof value === 'object' ? (value.data?.value ?? value.value ?? null) : null;
const DEFAULT_AI_MODEL_NAME = 'GPT-6.1 Terra and Sol'; // i18n-ignore: AI model name
const AI_PRESET_LABELS: Record<string, { label: string; badgeLabel: string }> = Object.freeze({
  [DEFAULT_AI_MODEL]: {
    label: tr('{name} (default)', { name: DEFAULT_AI_MODEL_NAME }),
    badgeLabel: DEFAULT_AI_MODEL_NAME,
  },
  'gpt-6-astra': { label: 'GPT-6 Astra', badgeLabel: 'GPT-6 Astra' }, // i18n-ignore: AI model name
  'claude-sonnet': { label: 'Claude Sonnet 5.5', badgeLabel: 'Claude Sonnet 5.5' }, // i18n-ignore: AI model name
  'claude-opus': { label: 'Claude Opus 5.5', badgeLabel: 'Claude Opus 5.5' }, // i18n-ignore: AI model name
});

const AI_PRESET_OPTIONS: readonly AiPresetOption[] = Object.freeze([
  ...Object.entries(AI_PRESET_CONFIGS as Record<string, AiPresetConfig>).map(([key, config]) =>
    Object.freeze({
      key,
      label: AI_PRESET_LABELS[key]?.label || key,
      badgeLabel: AI_PRESET_LABELS[key]?.badgeLabel || key,
      provider: config.provider,
      models: config.models,
    }),
  ),
  Object.freeze({
    key: 'custom',
    label: tr('Custom...'),
    badgeLabel: tr('Custom'),
  }),
]);

const deriveAiPresetKey = (settings: AiSettingsLike = {}) =>
  deriveAiPreset({
    mode: settings?.mode,
    models: settings?.models,
    modelProviders: settings?.modelProviders,
  });

const getAiPresetMeta = (presetKey: unknown = ''): AiPresetOption =>
  AI_PRESET_OPTIONS.find((entry) => entry.key === presetKey) || AI_PRESET_OPTIONS[AI_PRESET_OPTIONS.length - 1];

const formatAiPresetBadgeLabel = (settings: AiSettingsLike = {}) => {
  const hasModelShape = !!(settings?.models?.fast || settings?.models?.thinking || settings?.mode);
  if (!hasModelShape) {
    return getAiPresetMeta(DEFAULT_AI_MODEL).badgeLabel;
  }
  const presetKey = deriveAiPresetKey(settings);
  if (presetKey !== 'custom') {
    return getAiPresetMeta(presetKey).badgeLabel;
  }
  return (
    toStr(settings?.models?.thinking || settings?.models?.fast || settings?.mode || tr('Custom model')) ||
    tr('Custom model')
  );
};

const settingsSupportReasoning = (settings: AiSettingsLike = {}) =>
  [settings?.models?.fast, settings?.models?.thinking].some((model) => takesReasoningEffort(model));

export class LoginAndSettingsModal extends Component<LoginAndSettingsModalProps, LoginAndSettingsModalState> {
  static displayName = 'LoginAndSettingsModal';

  settingsPanelRef = React.createRef<HTMLDivElement>();

  state: LoginAndSettingsModalState = (() => {
    const initialSessionScanSlugs = normalizeSessionScanSlugs(
      this.props.selectedSessionSlugs || readSessionScanSlugs(),
    );
    return {
      wagmiLoginUpdateNeeded: true,
      firstModalAfterLogin: false,
      sendingTestFunds: false,
      sentTxHash: '',
      testFundsStatusMessage: '',
      testFundsStatusTone: '',
      passkeyWalletStatusMessage: '',
      passkeyWalletStatusTone: '',
      passkeyWalletStatusHelp: '',
      loginFileSavedName: '',
      loginFileProtected: null,
      signInMethod: '',
      signInMethodLeft: '',
      passkeyMode: '',
      autoRequestTestnetFundsEnabled: DEFAULT_AUTO_REQUEST_TESTNET_FUNDS,
      autoSendTriggered: false,
      aiSettings: null,
      aiGroupSettings: null,
      aiSettingsDirty: false,
      aiSettingsStatus: '',
      aiSettingsOpen: false,
      aiSettingsSectionsOpen: {
        aiConfig: true,
        aiPerTask: false,
        aiAdvanced: false,
        sponsorship: false,
        resourceKeys: false,
      },
      expandedSponsorResources: {},
      resourceKeys: null,
      resourceKeysDirty: false,
      resourceKeysStatus: '',
      sponsoredAccess: null,
      sponsoredAccessLoading: false,
      workerResourcePresence: null,
      googleSwitchSession: '',
      sponsoredSessionConfig: null,
      sessionScanScope: normalizeSessionScanScope(this.props.selectedSessionScope || readSessionScanScope()),
      sessionScanSlugs: Array.isArray(initialSessionScanSlugs) ? initialSessionScanSlugs : [],
      sessionScanSlugsInput: (Array.isArray(initialSessionScanSlugs) ? initialSessionScanSlugs : [])
        .map((slug: string) => (slug ? slug : 'general'))
        .join(', '),
      preLoginSettingsOpen: false,
      preLoginConfigOpen: false,
      agentTokenLoginOpen: false,
      agentTokenInput: '',
      agentTokenStatus: '',
      agentsSignedOut: 0,
      // A link an AI gave its person for their AI prompt (the navbar opens this dialog for it): "Your AI agent"
      // opens on the prompt.
      agentPromptRequested: takeAiPromptRequest(),
      agentTokenError: '',
      walletBalanceWei: null,
    };
  })();
  _isMounted: boolean = false;
  _autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
  _sponsoredReqId: number = 0;
  _cacheClearInFlight: boolean = false;
  _testFundsRequestId: number = 0;
  _passkeyWalletRestoreReqId: number = 0;
  _passkeyWalletActionId: number = 0;
  _purposefulPasskeyActionId: number | null = null;
  _sponsoredSessionSourcesMemo: { key: string; value: SponsoredSessionSources } | null = null;
  _settingsOverviewMemo: { key: string; value: LoginSettingsOverviewContext } | null = null;
  _sessionCapabilityProjectionResolver: typeof resolveSessionCapabilityProjection = resolveSessionCapabilityProjection;
  _passkeyActions = createLoginPasskeyActions({
    accountLogError: (message, error) => accountLog.error(message, error),
    changeAccount: (payload) => this.props.changeAccount(payload),
    clearAllWorkerSessionTokens,
    getAccount: () => this.props.account,
    getErrorMessage,
    getProvider: () => this.props.provider,
    getTargetNetwork: () => this.getTargetNetwork(),
    isCurrentAction: (actionId) => this.isCurrentPasskeyWalletAction(actionId),
    normalizeAccountForComparison,
    notifyInfo: (message) => notify.info(message),
    passkeyWallet,
    setActionMode: (passkeyMode) => this.setStateIfMounted({ passkeyMode }),
    setStatus: (patch) => {
      if (patch.passkeyWalletStatusTone === 'error') this._purposefulPasskeyActionId = null;
      this.setStateIfMounted({ ...patch, passkeyWalletStatusHelp: '' });
    },
    startAction: () => this.startPurposefulPasskeyWalletAction(),
    updateLoginInfo: (payload) => {
      // Signed in, by a file or a passkey: a file that was waiting for its password, the notice of a saved one,
      // and the way in that was chosen are let go, so whoever signs out here later starts from the cards.
      if (payload.loginComplete) {
        this.setStateIfMounted({
          loginFileProtected: null,
          loginFileSavedName: '',
          signInMethod: '',
          signInMethodLeft: '',
        });
      }
      this.props.updateLoginInfo(payload);
    },
  });
  syncPasskeyWalletChain = this._passkeyActions.syncPasskeyWalletChain;
  getPasskeyWalletNetwork = this._passkeyActions.getPasskeyWalletNetwork;
  handlePasskeyWalletCreate = this._passkeyActions.handlePasskeyWalletCreate;
  handlePasskeyWalletSignIn = this._passkeyActions.handlePasskeyWalletSignIn;
  handleLoginFileSignIn = this._passkeyActions.handleLoginFileSignIn;
  handleGoogleSignIn = () => void this._passkeyActions.handleGoogleSignIn();
  // A copy of the account's login file, read from the person's Google account and saved to their downloads:
  // with it the account signs in by "Login with file", with no Google account. Google's window opens in the press.
  _googleDownload: AbortController | null = null;
  handleGoogleFileDownload = async () => {
    const googleWindow = openGoogleWindow();
    const account = String(this.props.account || '');
    // A second press takes over Google's window: the first stops waiting, and says nothing.
    this._googleDownload?.abort();
    const request = new AbortController();
    this._googleDownload = request;
    try {
      const { readGoogleLoginFile } = await import('../../utilities/session/googleLoginFile');
      const file = await readGoogleLoginFile({
        clientId: googleClientId(),
        googleWindow,
        loginHint: readGoogleKeptAccount(account)?.email,
        expectedAddress: account,
        signal: request.signal,
      });
      saveLoginFile(file);
      notify.info(tr('Check your downloads for {fileName}.', { fileName: file.name }));
    } catch (error) {
      if (request.signal.aborted) return;
      closeGoogleWindow(googleWindow);
      accountLog.error('Login file download error:', error);
      // The Google account named did not hold this account's file: its email goes, so the next press lets the
      // person choose another.
      if ((error as { reason?: unknown } | null)?.reason === 'no_file')
        rememberGoogleKeptAccount({ address: account, email: '' });
      notify.error(getErrorMessage(error) || tr('The login file could not be downloaded.'));
    } finally {
      if (this._googleDownload === request) this._googleDownload = null;
    }
  };
  handlePasskeyWalletCancel = () => {
    this._passkeyActions.cancelPasskeyWalletAction();
    this._purposefulPasskeyActionId = null;
  };
  // Makes a login file and saves it to the person's downloads. It signs no one in: choosing the file does.
  // Without a password nothing is awaited before the save, so the download stays inside the tap.
  handleLoginFileCreate = async (password?: string) => {
    try {
      // A password that was asked for is always used: an empty one is refused, never dropped.
      const file =
        password === undefined
          ? passkeyWallet.createLoginFile()
          : await passkeyWallet.createProtectedLoginFile(password);
      saveLoginFile(file);
      this.setStateIfMounted({ loginFileSavedName: file.name });
    } catch (error) {
      accountLog.error('Login file create error:', error);
      this.setStateIfMounted({
        // i18n-ignore: the sign-in status's "Create failed:" prefix is matched by its exact words
        passkeyWalletStatusMessage: `Create failed: ${LOGIN_FILE_NOT_MADE_TEXT}`,
        passkeyWalletStatusTone: 'error',
        passkeyWalletStatusHelp: '',
      });
    }
  };
  // A chosen file signs in at once, unless it has a password: then the window asks for it first.
  handleLoginFileChosen = (file: ChosenLoginFile) => {
    if (passkeyWallet.isLoginFileProtected(file.text)) this.setStateIfMounted({ loginFileProtected: file });
    else void this.handleLoginFileSignIn(file.text);
  };
  // The file stays chosen through a wrong password, so that it can be tried again.
  handleLoginFilePassword = async (password: string) => {
    const file = this.state.loginFileProtected;
    if (!file) return;
    await this.handleLoginFileSignIn(file.text, password);
  };
  handleLoginFileBack = () =>
    this.setStateIfMounted(this.state.loginFileProtected ? { loginFileProtected: null } : { loginFileSavedName: '' });
  _finalizePasskeyWalletLogin = this._passkeyActions._finalizePasskeyWalletLogin;
  _agentTokenActions = createLoginAgentActions({
    changeAccount: (payload) => this.props.changeAccount(payload),
    exchangeAgentClientLogin,
    extractAgentClientToken,
    getActiveSessionSlug: () => this.getActiveSessionSlug(),
    getAgentTokenInput: () => this.state.agentTokenInput,
    getDemoSessionConfigBySlug,
    getPropSessionConfig: () => this.props.sessionConfig,
    getSessionConfigBySlugOrDefault,
    getTargetNetwork: () => this.getTargetNetwork(),
    isHostedAgentSessionConfig,
    normalizeSettingsSessionSlug,
    setState: (patch) => {
      if (typeof patch === 'function') {
        this.setState(
          (prev) =>
            patch(prev) as Pick<
              LoginAndSettingsModalState,
              'agentTokenError' | 'agentTokenInput' | 'agentTokenStatus' | 'agentTokenLoginOpen'
            >,
        );
        return;
      }
      this.setState(
        patch as Pick<LoginAndSettingsModalState, 'agentTokenError' | 'agentTokenInput' | 'agentTokenStatus'>,
      );
    },
    setStateIfMounted: (patch) => this.setStateIfMounted(patch),
    updateLoginInfo: (payload) => this.props.updateLoginInfo(payload),
    windowTarget: typeof window !== 'undefined' ? window : null,
  });
  getDisplaySessionConfig = (slugIn: unknown = '', cfgIn: unknown = null) => {
    const slug = normalizeSettingsSessionSlug(slugIn);
    const resolved = this.state.sponsoredSessionConfig;
    const propKey = getLoginSettingsSponsoredConfigKey(this.props.sessionConfig);
    const matchesCurrentProp = !propKey || propKey === getLoginSettingsSponsoredConfigKey(resolved);
    // Only hydrated Worker configs replace the canonical display lookup; an
    // empty result for another session must never masquerade as General.
    if (
      !cfgIn &&
      resolved &&
      matchesCurrentProp &&
      normalizeSettingsSessionSlug(resolved.slug) === slug &&
      resolveSessionCapabilityProjection(resolved).isWorkerCanonical
    )
      return resolved;
    return this._agentTokenActions.getDisplaySessionConfig(slugIn, cfgIn);
  };
  getAgentTokenLoginSessionContext = this._agentTokenActions.getAgentTokenLoginSessionContext;
  shouldShowAgentTokenLogin = this._agentTokenActions.shouldShowAgentTokenLogin;
  toggleAgentTokenLogin = this._agentTokenActions.toggleAgentTokenLogin;
  handleAgentTokenLoginSubmit = this._agentTokenActions.handleAgentTokenLoginSubmit;

  getListModePrimarySessionSlug = (state: Partial<LoginAndSettingsModalState> = this.state) => {
    const scope = this.getSessionScanScopeValue(state);
    if (scope !== 'list') return '';
    const listSlugs = this.getConfiguredSessionScanSlugs(state);
    return derivePrimarySessionSlugFromList(listSlugs);
  };

  getActiveSessionSlug = (
    props: LoginAndSettingsModalProps = this.props,
    state: Partial<LoginAndSettingsModalState> = this.state,
  ) => {
    const verifiedWorkerConfig = resolveValidatedWorkerCanonicalLoginConfig({
      sessionConfig: props.sessionConfig,
      normalizeSessionSlug: normalizeSettingsSessionSlug,
    });
    const verifiedWorkerSlug = normalizeSettingsSessionSlug(verifiedWorkerConfig?.slug);
    if (verifiedWorkerSlug) return verifiedWorkerSlug;
    const resolvedSlug = normalizeSettingsSessionSlug(
      resolveActiveSessionSlug({
        activeSessionSlug: props.activeSessionSlug,
        sessionSlug: props.sessionSlug,
      }),
    );
    if (resolvedSlug) return resolvedSlug;
    const scope = normalizeSessionScanScope(state?.sessionScanScope ?? props.selectedSessionScope ?? '');
    const configuredScopeSlugs = this.getConfiguredSessionScanSlugs(state);
    const listModePrimary = this.getListModePrimarySessionSlug(state);
    const normalizedPropList = normalizeSessionScanSlugs(props.selectedSessionSlugs || []);
    const propListPrimary = Array.isArray(normalizedPropList)
      ? normalizedPropList[0]
      : String(normalizedPropList || '')
          .split(',')
          .map((slug) => slug.trim())
          .filter(Boolean)[0];
    const effectiveListPrimary = listModePrimary || normalizeSettingsSessionSlug(propListPrimary);
    const listIncludesGeneral =
      configuredScopeSlugs.includes('') || (Array.isArray(normalizedPropList) && normalizedPropList.includes(''));
    if (props.primarySessionExplicit === true) {
      if (scope === 'list' && !listIncludesGeneral && effectiveListPrimary) return effectiveListPrimary;
      return '';
    }
    if (scope === 'list' && effectiveListPrimary) return effectiveListPrimary;
    return scope === 'list' && propListPrimary ? normalizeSettingsSessionSlug(propListPrimary) : effectiveListPrimary;
  };

  getWorkerAuthSessionSlug = () => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search || '').has('worker')) {
      const routeSlug = resolveSessionSlugFromPathname(window.location.pathname || '');
      if (routeSlug !== null) return routeSlug;
    }
    return this.getActiveSessionSlug();
  };

  getActiveWorkerResourcePresence = () => {
    const config = this.getDisplaySessionConfig(this.getActiveSessionSlug());
    return config === this.state.sponsoredSessionConfig ? this.state.workerResourcePresence : null;
  };

  getActiveSessionCapabilities = () => {
    const slug = this.getActiveSessionSlug();
    return this._sessionCapabilityProjectionResolver(
      this.getDisplaySessionConfig(slug),
      this.getActiveWorkerResourcePresence(),
    );
  };

  buildTargetNetworkDescriptor = (chainId: number): LoginTargetNetwork => ({
    id: chainId,
    chainId,
    name: `Chain ${chainId}`,
    network: String(chainId),
    nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [] }, public: { http: [] } },
    blockExplorers: { default: { name: '', url: '' } },
    unsupported: false,
  });

  getGlobalTargetNetwork = (): LoginTargetNetwork => {
    const connectedNetwork =
      this.props.provider === 'wagmi'
        ? this.props.wagmiNetwork || this.props.network
        : this.props.network || this.props.wagmiNetwork;
    if (Number(readChainIdLike(connectedNetwork)) > 0) return connectedNetwork as LoginTargetNetwork;

    const fallback = getChainById(DEFAULT_CHAIN_ID);
    if (fallback) return fallback;

    return this.buildTargetNetworkDescriptor(DEFAULT_CHAIN_ID);
  };

  getTargetNetwork = (): LoginTargetNetwork => {
    const slug = this.getActiveSessionSlug();
    const capabilities = this.getActiveSessionCapabilities();
    const projectedChainId =
      capabilities.showNetworkControls && Number(capabilities.chainId) > 0 ? Number(capabilities.chainId) : null;
    if (!projectedChainId) return this.getGlobalTargetNetwork();

    const configuredNetwork = getSessionNetwork(slug);
    if (Number(readChainIdLike(configuredNetwork)) === projectedChainId) return configuredNetwork as LoginTargetNetwork;

    return getChainById(projectedChainId) || this.buildTargetNetworkDescriptor(projectedChainId);
  };

  async componentDidMount() {
    this._isMounted = true;
    const carriedStatus = takePasskeyStatusForNextOpening();
    if (carriedStatus) this.setState({ passkeyWalletStatusMessage: carriedStatus, passkeyWalletStatusTone: '' });
    window.addEventListener(CLIENT_AUTH_LOGOUT_EVENT, this.resetClientAuthState);
    this.applyLoginModalFocus(this.props.loginModalFocus);
    this.checkAndSendTestFundsIfNeeded();

    // Passkey wallet session rehydration; AccountSection also runs this at app start.
    const passkeyRestoreReqId = this._passkeyWalletRestoreReqId + 1;
    this._passkeyWalletRestoreReqId = passkeyRestoreReqId;
    const passkeyActionIdAtRestoreStart = this._passkeyWalletActionId;
    // Signed in to an agent's account from its link, the tab stays that account: a saved passkey is not put in
    // its place just because this dialog opened.
    const restoredAddress =
      isAgentLinkProvider(this.props.provider) || holdsAgentLinkAccountForPath(window.location.pathname)
        ? null
        : await restorePasskeyLoginPassively({
            changeAccount: (payload) => this.props.changeAccount(payload),
            getNetwork: () => this.getPasskeyWalletNetwork(),
            isCurrent: () =>
              this._isMounted &&
              passkeyRestoreReqId === this._passkeyWalletRestoreReqId &&
              passkeyActionIdAtRestoreStart === this._passkeyWalletActionId,
            restoreSession: (options) => passkeyWallet.restorePasskeyWalletSession(options),
            updateLoginInfo: (payload) => this.props.updateLoginInfo(payload),
          });
    if (!this._isMounted) return;
    if (restoredAddress) accountLog.log('Restored passkey wallet session:', restoredAddress);

    if (this.props.wagmiAddress && this.props.provider !== 'wagmi') {
      this.updateStateUponWagmiLogin();
    }

    this.loadAiSettings();
    this.loadResourceKeys();
    this.loadSponsoredAccess();
    this.loadGoogleSwitch();
    this.loadSessionScanSettings();
  }

  componentWillUnmount() {
    window.removeEventListener(CLIENT_AUTH_LOGOUT_EVENT, this.resetClientAuthState);
    this._isMounted = false;
    this._googleDownload?.abort();
    // Closed on its spinner: the passkey action stops as on Cancel, so neither the next opening nor the navbar's LOG IN
    // is left on the spinner. The dialog's own mode says a passkey step is under way: the store keeps no provider
    // until someone is signed in.
    if (this.props.loginInProgress && this.state.passkeyMode) {
      this._passkeyActions.cancelPasskeyWalletAction({ closing: true });
    }
    this._sponsoredReqId += 1;
    this._testFundsRequestId += 1;
    this._purposefulPasskeyActionId = null;
    if (this._autoCloseTimer) {
      clearTimeout(this._autoCloseTimer);
      this._autoCloseTimer = null;
    }
  }

  setStateIfMounted = (nextState: any, cb?: any) => {
    if (!this._isMounted) return;
    if (nextState && typeof nextState === 'object' && !Array.isArray(nextState)) {
      const keys = Object.keys(nextState);
      const changed = keys.some((key) => this.state[key as keyof LoginAndSettingsModalState] !== nextState[key]);
      if (!changed) {
        if (typeof cb === 'function') cb();
        return;
      }
    }
    this.setState(nextState, cb);
  };

  getWalletChainId = (props: LoginAndSettingsModalProps = this.props) =>
    Number(
      props.provider === 'wagmi'
        ? readChainIdLike(props.wagmiNetwork) || readChainIdLike(props.network)
        : readChainIdLike(props.network),
    ) || null;

  getWagmiBalanceInput = (props: LoginAndSettingsModalProps = this.props) => readWagmiBalanceValue(props.wagmiBalance);

  areWalletBalanceInputsEqual = (leftBalance: unknown, rightBalance: unknown) => {
    if (leftBalance === rightBalance) return true;
    if (leftBalance == null || rightBalance == null) return leftBalance == null && rightBalance == null;
    try {
      const leftNormalized = this.normalizeWalletBalance(leftBalance);
      const rightNormalized = this.normalizeWalletBalance(rightBalance);
      return (
        ethers.BigNumber.isBigNumber(leftNormalized) &&
        ethers.BigNumber.isBigNumber(rightNormalized) &&
        leftNormalized.eq(rightNormalized)
      );
    } catch (err) {
      void err;
      return false;
    }
  };

  getWalletAccount = (props: LoginAndSettingsModalProps = this.props) =>
    (() => {
      if (props.provider === 'wagmi') {
        const hasWagmiAddressProp = Object.prototype.hasOwnProperty.call(props, 'wagmiAddress');
        const wagmiAddress = toStr(props.wagmiAddress).trim();
        if (hasWagmiAddressProp) return wagmiAddress;
      }
      return toStr(props.account).trim();
    })();

  getWalletBalanceContextKey = (props: LoginAndSettingsModalProps = this.props) => {
    const provider = toStr(props.provider).trim();
    const account = this.getWalletAccount(props).toLowerCase();
    const chainId = this.getWalletChainId(props);
    return `${provider}|${account}|${chainId == null ? 'null' : chainId}`;
  };

  getWalletRequestContext = (props: LoginAndSettingsModalProps = this.props) => {
    const targetNetwork = this.getTargetNetwork();
    const targetChainId = Number(targetNetwork?.id ?? targetNetwork?.chainId ?? 0) || null;
    const walletChainId = this.getWalletChainId(props);
    return {
      account: this.getWalletAccount(props),
      providerLike: toStr(props.provider).trim() || 'wagmi',
      chainId: targetChainId || walletChainId,
      walletChainId,
    };
  };

  getTestFundsRequestContextKey = (
    props: LoginAndSettingsModalProps = this.props,
    state: Partial<LoginAndSettingsModalState> = this.state,
  ) =>
    `${this.getWalletBalanceContextKey(props)}|${this.getActiveSessionSlug(props, state)}|${getLoginSettingsSponsoredConfigKey(props.sessionConfig)}`;

  normalizeWalletBalance = (rawBalance: unknown) => {
    if (rawBalance == null) return null;
    if (ethers.BigNumber.isBigNumber(rawBalance)) return rawBalance;
    if (typeof rawBalance === 'bigint') return ethers.BigNumber.from(String(rawBalance));
    return ethers.BigNumber.from(String(rawBalance));
  };

  readWalletBalance = async (props: LoginAndSettingsModalProps = this.props) => {
    const walletAccount = this.getWalletAccount(props);
    if (!props.loginComplete || !walletAccount) return null;

    if (props.provider === 'wagmi') {
      return this.normalizeWalletBalance(this.getWagmiBalanceInput(props));
    }

    if (props.provider === 'passkey_eoa' || props.provider === 'web3auth') {
      const providerResolver =
        typeof getProviderLocation === 'function'
          ? getProviderLocation
          : contractScripts && typeof contractScripts.getProviderLocation === 'function'
            ? contractScripts.getProviderLocation.bind(contractScripts)
            : null;
      const providerLocation = providerResolver
        ? providerResolver(props.provider)
        : cryptoUtils._getProvider(props.provider);
      if (!providerLocation) {
        // i18n-ignore: caught and logged, never shown
        throw new Error(`Selected wallet provider is not available: ${props.provider || 'unknown'}.`);
      }
      const provider = new ethers.providers.Web3Provider(providerLocation, 'any');
      return await provider.getBalance(walletAccount);
    }

    return null;
  };

  syncWalletBalance = async (props: LoginAndSettingsModalProps = this.props) => {
    const balanceContextKey = this.getWalletBalanceContextKey(props);
    let nextBalance: ethers.BigNumber | null = null;

    try {
      nextBalance = await this.readWalletBalance(props);
    } catch (err) {
      accountLog.warn('LoginAndSettingsModal balance read failed:', err);
    }

    // Ignore async reads that resolved after the user switched wallets/providers.
    if (balanceContextKey !== this.getWalletBalanceContextKey()) {
      return { balance: null, stale: true };
    }

    const prevBalance = this.state.walletBalanceWei;
    const balanceChanged = !(
      prevBalance === nextBalance ||
      (ethers.BigNumber.isBigNumber(prevBalance) &&
        ethers.BigNumber.isBigNumber(nextBalance) &&
        prevBalance.eq(nextBalance))
    );

    if (balanceChanged) {
      this.setStateIfMounted({ walletBalanceWei: nextBalance });
    }

    return { balance: nextBalance, stale: false };
  };

  clearAutoCloseTimer = () => {
    if (this._autoCloseTimer) {
      clearTimeout(this._autoCloseTimer);
      this._autoCloseTimer = null;
    }
  };

  buildTestFundsSuccessMessage = (result: Record<string, unknown> = {}) => {
    const amount = toStr(result?.amountEth).trim();
    const network = toStr(this.getTargetNetwork()?.name || '');
    if (amount && network) return tr('Test gas sent: {amount} ETH on {network}.', { amount, network });
    if (amount) return tr('Test gas sent: {amount} ETH on the session network.', { amount });
    return network ? tr('Test gas sent on {network}.', { network }) : tr('Test gas sent on the session network.');
  };

  buildTestFundsErrorMessage = (error: unknown, { source = 'manual' }: TestFundsRequestOptions = {}) => {
    const auto = source === 'auto';
    const errorRecord = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
    const baseMessage = toStr(errorRecord.message).trim() || tr('Failed to request test gas.');
    const status = Number(errorRecord.status || 0) || 0;
    if (status && !baseMessage.includes(`(${status})`) && !baseMessage.includes(`HTTP ${status}`)) {
      const values = { error: baseMessage, status };
      return auto
        ? tr('Auto-funding failed: {error} (HTTP {status}).', values)
        : tr('Get test gas failed: {error} (HTTP {status}).', values);
    }
    return auto
      ? tr('Auto-funding failed: {error}', { error: baseMessage })
      : tr('Get test gas failed: {error}', { error: baseMessage });
  };

  requestTestFunds = async ({ source = 'manual' }: TestFundsRequestOptions = {}) => {
    if (this.state.sendingTestFunds) return null;
    const walletAccount = this.getWalletAccount();
    if (!walletAccount) return null;
    const requestId = this._testFundsRequestId + 1;
    const requestContextKey = this.getTestFundsRequestContextKey();
    this._testFundsRequestId = requestId;

    this.clearAutoCloseTimer();

    try {
      this.setStateIfMounted({
        firstModalAfterLogin: false,
        sendingTestFunds: true,
        sentTxHash: '',
        testFundsStatusMessage: '',
        testFundsStatusTone: '',
      });
      const sessionConfig = this.getDisplaySessionConfig(this.getActiveSessionSlug());
      const fundingSession = resolveSessionCapabilityProjection(sessionConfig).isWorkerCanonical
        ? sessionConfig
        : this.getActiveSessionSlug();
      const result = await contractScripts.sendTestnetFunds(walletAccount, fundingSession, {
        context: this.getWalletRequestContext(),
      });
      const txHash = toStr(result?.txHash || result?.hash).trim();
      if (requestId !== this._testFundsRequestId || requestContextKey !== this.getTestFundsRequestContextKey()) {
        return result;
      }
      this.setStateIfMounted({
        sendingTestFunds: false,
        sentTxHash: txHash,
        testFundsStatusMessage: this.buildTestFundsSuccessMessage(result),
        testFundsStatusTone: 'success',
      });
      return result;
    } catch (err) {
      accountLog.error(
        // i18n-ignore: log text
        source === 'auto' ? 'Auto-send testnet funds failed:' : 'Manual testnet funds request failed:',
        err,
      );
      if (requestId !== this._testFundsRequestId || requestContextKey !== this.getTestFundsRequestContextKey()) {
        return null;
      }
      this.setStateIfMounted({
        sendingTestFunds: false,
        sentTxHash: '',
        testFundsStatusMessage: this.buildTestFundsErrorMessage(err, { source }),
        testFundsStatusTone: 'error',
      });
      return null;
    }
  };

  handleManualTestFundsRequest = async () => {
    await this.requestTestFunds({ source: 'manual' });
  };

  // Passkey wallet handlers

  startPasskeyWalletAction = (): number => {
    this._passkeyWalletActionId += 1;
    return this._passkeyWalletActionId;
  };

  startPurposefulPasskeyWalletAction = (): number => {
    const actionId = this.startPasskeyWalletAction();
    this._purposefulPasskeyActionId = actionId;
    return actionId;
  };

  isCurrentPasskeyWalletAction = (actionId: number): boolean =>
    this._isMounted && actionId === this._passkeyWalletActionId;

  // An explicit sign-in closes the dialog. Restoring an account or opening an AI prompt keeps it open.
  shouldCloseAfterSignIn = () =>
    this.props.loginModalToggled &&
    !this.state.agentPromptRequested &&
    this._purposefulPasskeyActionId === this._passkeyWalletActionId;

  _lastAuthResetGeneration = -1;
  resetClientAuthState = () => {
    const generation = getClientAuthGeneration();
    if (this._lastAuthResetGeneration === generation) return;
    this._lastAuthResetGeneration = generation;
    this._passkeyWalletActionId += 1;
    this._passkeyWalletRestoreReqId += 1;
    this._purposefulPasskeyActionId = null;
    // A download of the login file still waiting on Google was the signed-out account's: it stops, unsaid.
    this._googleDownload?.abort();
    // The passkey step's mode goes too: a later sign-in of another kind would otherwise show its hint and Cancel,
    // and closing the dialog on that sign-in's spinner would stop it.
    this.setStateIfMounted({
      agentTokenInput: '',
      agentTokenStatus: '',
      agentTokenError: '',
      loginFileProtected: null,
      loginFileSavedName: '',
      passkeyMode: '',
      signInMethod: '',
      signInMethodLeft: '',
    });
    this.props.updateLoginInfo({ loginInProgress: false, loginComplete: false, provider: null });
    this.props.changeAccount({});
  };

  handleLogout = async () => {
    const { provider, wagmiDisconnect } = this.props;
    this.setStateIfMounted({
      passkeyWalletStatusMessage: '',
      passkeyWalletStatusTone: '',
      passkeyWalletStatusHelp: '',
    });
    // Disconnect a saved passkey wallet on every logout, not only a passkey one,
    // so the start-up restore cannot sign the visitor back in as that account.
    try {
      const disconnected = logoutClientAuth({ disconnectWallet: wagmiDisconnect });
      this.resetClientAuthState();
      await disconnected;
    } catch (error) {
      if (provider === 'passkey_eoa') {
        this.setStateIfMounted({
          passkeyWalletStatusMessage: tr('Passkey sign-out could not be completed.'),
          passkeyWalletStatusHelp: tr('Your app session has been cleared, but disconnecting the saved wallet failed.'),
          passkeyWalletStatusTone: 'error',
        });
      }
      accountLog.warn('Saved passkey wallet disconnect failed during logout:', error);
    }
  };

  componentDidUpdate(prevProps: Readonly<LoginAndSettingsModalProps>, prevState: Readonly<LoginAndSettingsModalState>) {
    let needsBalanceCheck = false;
    const activeSessionChanged =
      this.getActiveSessionSlug(this.props, this.state) !== this.getActiveSessionSlug(prevProps, prevState);
    const testFundsContextChanged =
      this.getTestFundsRequestContextKey(this.props, this.state) !==
      this.getTestFundsRequestContextKey(prevProps, prevState);
    const accountChanged = this.props.account !== prevProps.account;
    // The link's request for the AI prompt was for whoever signed in from it, not for the next account.
    if (accountChanged && prevProps.account && this.state.agentPromptRequested) {
      this.setStateIfMounted({ agentPromptRequested: false });
    }
    if ((accountChanged || activeSessionChanged) && this.state.agentTokenStatus === 'loading') {
      this.setStateIfMounted({ agentTokenInput: '', agentTokenStatus: '', agentTokenError: '' });
    }
    const settingsOpened = this.props.loginModalToggled && !prevProps.loginModalToggled;
    const focusChanged = this.props.loginModalFocus !== prevProps.loginModalFocus;
    if (this.props.loginModalToggled && (settingsOpened || focusChanged)) {
      this.applyLoginModalFocus(this.props.loginModalFocus);
    }
    const needsSponsoredAccessRefresh =
      (this.props.loginComplete && !prevProps.loginComplete) ||
      accountChanged ||
      activeSessionChanged ||
      settingsOpened ||
      getLoginSettingsSponsoredConfigKey(this.props.sessionConfig) !==
        getLoginSettingsSponsoredConfigKey(prevProps.sessionConfig);
    if (this.getWalletChainId() !== this.getWalletChainId(prevProps)) needsBalanceCheck = true;
    if (accountChanged) {
      needsBalanceCheck = true;
      this.setStateIfMounted({ wagmiLoginUpdateNeeded: true });
    }
    if (this.props.provider !== prevProps.provider) needsBalanceCheck = true;
    if (this.props.wagmiAddress !== prevProps.wagmiAddress) needsBalanceCheck = true;
    if (!this.areWalletBalanceInputsEqual(this.getWagmiBalanceInput(), this.getWagmiBalanceInput(prevProps))) {
      needsBalanceCheck = true;
    }
    if (this.props.loginComplete && !prevProps.loginComplete) {
      needsBalanceCheck = true;
      const closeAfterSignIn = this.shouldCloseAfterSignIn();
      this._purposefulPasskeyActionId = null;
      if (closeAfterSignIn) {
        this.setStateIfMounted({ firstModalAfterLogin: true });
        if (this._autoCloseTimer) clearTimeout(this._autoCloseTimer);
        this._autoCloseTimer = setTimeout(() => {
          this._autoCloseTimer = null;
          if (!this._isMounted) return;
          this.closeLoginModal();
        }, 1000);
      }
    } else if (!this.props.loginComplete && prevProps.loginComplete) {
      needsBalanceCheck = true;
    }

    if (activeSessionChanged) {
      needsBalanceCheck = true;
    }

    if ((!this.props.loginComplete && prevProps.loginComplete) || testFundsContextChanged) {
      this._testFundsRequestId += 1;
      const resetState: Partial<LoginAndSettingsModalState> = {};
      if (this.state.autoSendTriggered) resetState.autoSendTriggered = false;
      if (this.state.sendingTestFunds) resetState.sendingTestFunds = false;
      if (this.state.sentTxHash) resetState.sentTxHash = '';
      if (this.state.testFundsStatusMessage) resetState.testFundsStatusMessage = '';
      if (this.state.testFundsStatusTone) resetState.testFundsStatusTone = '';
      if (Object.keys(resetState).length) this.setStateIfMounted(resetState);
    }

    if (needsBalanceCheck) this.checkAndSendTestFundsIfNeeded();

    if (this.state.wagmiLoginUpdateNeeded && this.props.wagmiAddress && this.props.provider !== 'wagmi') {
      this.updateStateUponWagmiLogin();
    } else if (this.props.provider === 'wagmi' && !this.props.wagmiAddress && this.state.wagmiLoginUpdateNeeded) {
      this.updateStateUponWagmiLogin();
    }

    if (activeSessionChanged) {
      this.loadAiSettings();
      this.loadResourceKeys();
      const capabilities = this.getActiveSessionCapabilities();
      if (capabilities.showNetworkControls && capabilities.chainId) {
        this.syncPasskeyWalletChain(this.getTargetNetwork());
      }
    }
    if (needsSponsoredAccessRefresh) this.loadSponsoredAccess();
    this.loadGoogleSwitch();

    const prevScope = normalizeSessionScanScope(prevProps.selectedSessionScope || '');
    const nextScope = normalizeSessionScanScope(this.props.selectedSessionScope || '');
    const prevScopeSlugs = normalizeSessionScanSlugs(prevProps.selectedSessionSlugs || []);
    const nextScopeSlugs = normalizeSessionScanSlugs(this.props.selectedSessionSlugs || []);
    if (
      prevScope !== nextScope ||
      JSON.stringify(prevScopeSlugs) !== JSON.stringify(nextScopeSlugs) ||
      prevProps.primarySessionSlug !== this.props.primarySessionSlug
    ) {
      this.loadSessionScanSettings();
    }
  }

  checkAndSendTestFundsIfNeeded = async () => {
    if (!this.props.loginComplete || !this.getWalletAccount() || !this.getActiveSessionCapabilities().usesFunding) {
      this.setStateIfMounted({ autoSendTriggered: false, walletBalanceWei: null });
      return;
    }
    let controller;
    try {
      controller = await import('./loginTestFundsAutoSendController');
    } catch {
      if (this._isMounted) accountLog.warn('Test-network funding check unavailable.');
      return;
    }
    if (!this._isMounted) return;
    await controller.runLoginTestFundsAutoSend({
      autoSendTestFunds: this.autoSendTestFunds,
      getActiveSessionConfig: () => this.getDisplaySessionConfig(this.getActiveSessionSlug()),
      getWorkerResourcePresence: this.getActiveWorkerResourcePresence,
      loginComplete: this.props.loginComplete,
      setState: (patch) => this.setStateIfMounted(patch),
      state: this.state,
      syncWalletBalance: () => this.syncWalletBalance(),
      walletAccount: this.getWalletAccount(),
    });
  };

  autoSendTestFunds = async () => {
    await this.requestTestFunds({ source: 'auto' });
  };

  getWorkerTokenContext = () => ({
    account: this.props.account,
    providerLike: this.props.provider || 'wagmi',
    chainId: (this.props.network as any)?.id || (this.props.network as any)?.chainId || null,
  });

  ensureWorkerSessionToken = async () => {
    if (!this.props.loginComplete || !this.props.account) return;
    try {
      const sessionSlug = this.getWorkerAuthSessionSlug();
      await getWorkerSessionToken({
        sessionSlug,
        sessionConfig: this.getDisplaySessionConfig(sessionSlug),
        context: this.getWorkerTokenContext(),
      });
    } catch {
      accountLog.warn('[WorkerAuth] Session token request failed.');
    }
  };

  addCorrectNetwork = async () => {
    if (window.ethereum && this.props.provider === 'wagmi') {
      try {
        const tn = this.getTargetNetwork();
        const chainIdHex = chainHexId(tn);
        const rpcHttp = chainHttpRpcNoPath(tn) || chainHttpRpc(tn);
        const native = chainCurrency(tn);
        const ethereum = window.ethereum as {
          request: (request: { method: string; params?: unknown[] }) => Promise<unknown>;
        };

        await ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: chainIdHex,
              chainName: tn.name,
              nativeCurrency: native,
              rpcUrls: rpcHttp ? [rpcHttp] : [],
              blockExplorerUrls: [tn.blockExplorers?.default?.url].filter(Boolean),
            },
          ],
        });
        return true;
      } catch (error) {
        accountLog.error('Error adding network:', error);
        return false;
      }
    }
    return false;
  };

  switchToCorrectNetwork = async () => {
    const ethereum = window.ethereum;
    if (ethereum && this.props.provider === 'wagmi') {
      const tn = this.getTargetNetwork();
      const chainIdHex = chainHexId(tn);
      const switchToTargetNetwork = () =>
        ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: chainIdHex }],
        });
      try {
        await switchToTargetNetwork();
      } catch (error: any) {
        if (getErrorCode(error) === 4902) {
          const added = await this.addCorrectNetwork();
          if (!added) return;
          try {
            await switchToTargetNetwork();
          } catch (switchAfterAddError) {
            accountLog.error('Error switching network after adding network:', switchAfterAddError);
          }
        } else {
          accountLog.error('Error switching network:', error);
        }
      }
    }
  };

  reloadPage = () => {
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
  };

  handleClearAllCaches = async () => {
    if (this._cacheClearInFlight) return;
    this._cacheClearInFlight = true;
    accountLog.log('Clearing all application caches...');
    const managedNamespaces = ['questionsCache', 'surveysCache', 'bookmarksCache', 'filters', 'sbtCache', 'userCache'];
    try {
      await initCacheManager();
      const results = await Promise.all(managedNamespaces.map((namespace) => clearCacheNamespace(namespace)));
      // i18n-ignore: caught and logged, never shown
      if (results.some((cleared) => !cleared)) throw new Error('A cache store could not be cleared');
    } catch (error) {
      accountLog.warn('[LoginAndSettingsModal] Failed to clear managed caches:', error);
      this._cacheClearInFlight = false;
      window.alert(tr('Could not completely clear caches. Please try again when browser storage is available.'));
      return;
    }
    try {
      localStorage.removeItem('cacheHasLoaded');
      const tinyFlagPrefixes = [
        'dg:cacheHasLoaded:',
        'dg:sbt:partialReady:',
        'dg:sbt:deferredFullScanNeeded:',
        'dg:sbt:fullScanInProgress:',
      ];
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (tinyFlagPrefixes.some((prefix: any) => key.startsWith(prefix))) {
          localStorage.removeItem(key);
        }
      }
    } catch (e) {
      accountLog.warn('LoginAndSettingsModal: fallback', e);
      this._cacheClearInFlight = false;
      window.alert(tr('Could not completely clear caches. Please try again when browser storage is available.'));
      return;
    }
    this._cacheClearInFlight = false;
    this.reloadPage();
  };

  cloneAiSettings = (src: any) => {
    const baseCandidate = src || getLocalAiSettings() || {};
    const base = baseCandidate && typeof baseCandidate === 'object' ? baseCandidate : {};
    return {
      ...base,
      preset: toStr(base?.preset || ''),
      models: { ...(base.models || {}) },
      modelProviders: { ...(base.modelProviders || {}) },
      taskReasoningEffort: { ...(base.taskReasoningEffort || {}) },
      transcription: { ...(base.transcription || {}) },
      providers: {
        ...(base.providers || {}),
        anthropic: { ...(base.providers?.anthropic || {}) },
        openai: { ...(base.providers?.openai || {}) },
        openrouter: { ...(base.providers?.openrouter || {}) },
        custom: { ...(base.providers?.custom || {}) },
      },
    };
  };

  applyAiPreset = (settings: any, presetKey: any) => {
    const current = this.cloneAiSettings(settings);
    const nextPreset = toStr(presetKey || '').trim() || 'custom';
    if (nextPreset === 'custom') {
      return {
        ...current,
        preset: 'custom',
      };
    }

    const preset = getAiPresetMeta(nextPreset);
    if (!preset?.provider || !preset?.models) {
      return {
        ...current,
        preset: 'custom',
      };
    }

    return {
      ...current,
      preset: preset.key,
      mode: preset.provider,
      models: {
        ...(current.models || {}),
        ...preset.models,
      },
      modelProviders: {
        ...(current.modelProviders || {}),
        fast: preset.provider,
        thinking: preset.provider,
      },
    };
  };

  cloneResourceKeys = (src: any) => {
    const baseCandidate = src || getLocalSessionResourceKeys(this.getActiveSessionSlug()) || {};
    const base = baseCandidate && typeof baseCandidate === 'object' ? baseCandidate : {};
    return {
      rpc: { ...(base.rpc || {}) },
      arweave: { ...(base.arweave || {}) },
    };
  };

  loadAiSettings = () => {
    const sessionSlug = this.getActiveSessionSlug();
    const aiSettings = getLocalAiSettings();
    const aiGroupSettings = getSessionAiSettings(sessionSlug, this.getDisplaySessionConfig(sessionSlug));
    this.setStateIfMounted({
      aiSettings,
      aiGroupSettings,
      aiSettingsDirty: false,
      aiSettingsStatus: '',
    });
  };

  loadResourceKeys = () => {
    const resourceKeys = getLocalSessionResourceKeys(this.getActiveSessionSlug());
    this.setStateIfMounted({
      resourceKeys,
      resourceKeysDirty: false,
      resourceKeysStatus: '',
    });
  };

  formatSessionScanSlugsInput = (slugsIn: any = []) => {
    const list = Array.isArray(slugsIn) ? slugsIn : [];
    return list.map((slug: any) => (slug ? slug : 'general')).join(', ');
  };

  getSessionScanScopeValue = (state: Partial<LoginAndSettingsModalState> = this.state) =>
    normalizeSessionScanScope(state?.sessionScanScope ?? this.props.selectedSessionScope ?? readSessionScanScope());

  getConfiguredSessionScanSlugs = (state: Partial<LoginAndSettingsModalState> = this.state) =>
    uniqueList(
      (() => {
        const rawSource = Array.isArray(state?.sessionScanSlugs)
          ? state.sessionScanSlugs
          : Array.isArray(this.props.selectedSessionSlugs) && this.props.selectedSessionSlugs.length > 0
            ? this.props.selectedSessionSlugs
            : state?.sessionScanSlugsInput || '';
        const normalized = normalizeSessionScanSlugs(rawSource);
        const list = Array.isArray(normalized)
          ? normalized
          : String(normalized || '')
              .split(',')
              .map((slug: any) => slug.trim())
              .filter((slug: any) => slug.length > 0);
        return list.map((slug: any) => normalizeSettingsSessionSlug(slug));
      })(),
    );

  loadSessionScanSettings = () => {
    const rawScope = this.props.selectedSessionScope || readSessionScanScope();
    const rawSlugs = this.props.selectedSessionSlugs || readSessionScanSlugs();
    const scope = normalizeSessionScanScope(rawScope);
    const selectedSessionSlugs = this.getConfiguredSessionScanSlugs({
      sessionScanSlugs: rawSlugs,
    });
    this.setStateIfMounted({
      sessionScanScope: scope,
      sessionScanSlugs: selectedSessionSlugs,
      sessionScanSlugsInput: this.formatSessionScanSlugsInput(selectedSessionSlugs),
    });
  };

  // First visits land on /about. On either landing page, ALL's background session is not a login choice.
  isAllSessionsHome = () =>
    this.props.selectedSessionScope === 'all' &&
    typeof window !== 'undefined' &&
    ['/', '/about', '/about/'].includes(stripPublicUrlBasePath(window.location.pathname));

  /** The Worker session in view, as its Worker and slug; '' with none in view or for an on-chain session. */
  googleSwitchKey = () => {
    if (this.isAllSessionsHome()) return '';
    const { agentWorkerUrl, sessionSlug, workerCanonical } = this.getAgentTokenLoginSessionContext();
    return workerCanonical && agentWorkerUrl && sessionSlug ? `${agentWorkerUrl} ${sessionSlug}` : '';
  };

  // Asks the session's Worker, once per session, whether it keeps the Google sign-in choice. Until it says yes
  // the log-in window shows no Google card there (googleSignInOffered).
  _googleSwitchAsked = '';
  loadGoogleSwitch = () => {
    const key = googleClientId() ? this.googleSwitchKey() : '';
    if (key === this._googleSwitchAsked) return;
    this._googleSwitchAsked = key;
    if (!key) return;
    const { agentWorkerUrl, sessionSlug } = this.getAgentTokenLoginSessionContext();
    void readWorkerCapabilities(agentWorkerUrl, sessionSlug).then(
      (found) => {
        if (key === this._googleSwitchAsked && found.features.includes(GOOGLE_SIGN_IN_SWITCH_FEATURE))
          this.setStateIfMounted({ googleSwitchSession: key });
      },
      () => {},
    );
  };

  loadSponsoredAccess = async () => {
    const slug = this.getActiveSessionSlug();
    const verifiedWorkerConfig = resolveValidatedWorkerCanonicalLoginConfig({
      sessionConfig: this.props.sessionConfig,
      expectedSlug: slug,
      normalizeSessionSlug: normalizeSettingsSessionSlug,
    });
    const initialConfig = verifiedWorkerConfig || getSessionConfigBySlugOrDefault(slug) || {};
    const potentialFunding = resolveSessionCapabilityProjection(initialConfig, { txGas: true });
    const checkHostedFunding =
      this.props.loginComplete && potentialFunding.isWorkerCanonical && potentialFunding.usesFunding;
    const reqId = (this._sponsoredReqId = (this._sponsoredReqId || 0) + 1);
    this.setStateIfMounted({
      sponsoredAccessLoading: true,
      workerResourcePresence: null,
      sponsoredAccess: null,
      sponsoredSessionConfig: null,
    });
    try {
      const { loadLoginSettingsSponsoredAccess } = await import('./loginSettingsSponsoredAccessRuntime');
      const { accessMap, workerResourcePresence, sessionConfig } = await loadLoginSettingsSponsoredAccess({
        slug,
        sessionConfig: initialConfig,
        account: this.props.account || '',
        providerLike: this.props.provider || null,
        // Closed settings probe only a scoped hosted testnet faucet. Chainless
        // sessions and old Workers retain the existing on-open presence check.
        includeWorkerResourcePresence: !!this.props.loginModalToggled || checkHostedFunding,
      });
      if (reqId !== this._sponsoredReqId) return;
      this.setStateIfMounted(
        {
          sponsoredAccess: accessMap,
          sponsoredAccessLoading: false,
          workerResourcePresence,
          sponsoredSessionConfig: sessionConfig,
          aiGroupSettings: getSessionAiSettings(slug, sessionConfig),
        },
        () => {
          if (reqId === this._sponsoredReqId) void this.checkAndSendTestFundsIfNeeded();
        },
      );
    } catch (_) {
      if (reqId !== this._sponsoredReqId) return;
      this.setStateIfMounted({ sponsoredAccessLoading: false, workerResourcePresence: null });
    }
  };

  updateAiSettings = (updater: any) => {
    this.setState((prev: Readonly<LoginAndSettingsModal['state']>) => {
      const current = this.cloneAiSettings(prev.aiSettings);
      const next = updater ? updater(current) : current;
      return { aiSettings: next, aiSettingsDirty: true, aiSettingsStatus: '' };
    });
  };

  updateResourceKeys = (updater: any) => {
    this.setState((prev: Readonly<LoginAndSettingsModal['state']>) => {
      const current = this.cloneResourceKeys(prev.resourceKeys);
      const next = updater ? updater(current) : current;
      return { resourceKeys: next, resourceKeysDirty: true, resourceKeysStatus: '' };
    });
  };

  updateResourceKeyField = (resource: any, field: any, value: any) => {
    this.updateResourceKeys((s: any) => ({
      ...s,
      [resource]: {
        ...(s[resource] || {}),
        [field]: value,
      },
    }));
  };

  handleResourceToggleLocal = (resource: any, event: any) => {
    const useLocal = !!event?.target?.checked;
    this.updateResourceKeys((s: any) => ({
      ...s,
      [resource]: {
        ...(s[resource] || {}),
        useLocal,
      },
    }));
  };

  updateAiProviderField = (provider: any, field: any, value: any) => {
    this.updateAiSettings((s: any) => ({
      ...s,
      providers: {
        ...(s.providers || {}),
        [provider]: {
          ...(s.providers?.[provider] || {}),
          [field]: value,
        },
      },
    }));
  };

  updateAiModelField = (modelType: any, value: any) => {
    this.updateAiSettings((s: any) => {
      const next = {
        ...s,
        models: {
          ...(s.models || {}),
          [modelType]: value,
        },
      };
      return {
        ...next,
        preset: deriveAiPresetKey(next),
      };
    });
  };

  updateAiTaskReasoningField = (taskType: any, value: any) => {
    this.updateAiSettings((s: any) => ({
      ...s,
      taskReasoningEffort: {
        ...(s.taskReasoningEffort || {}),
        [taskType]: value || null,
      },
    }));
  };

  updateAiTranscriptionField = (field: any, value: any) => {
    this.updateAiSettings((s: any) => ({
      ...s,
      transcription: {
        ...(s.transcription || {}),
        [field]: value,
      },
    }));
  };

  handleAiModeChange = (event: any) => {
    const nextMode =
      toStr(event?.target?.value || '')
        .trim()
        .toLowerCase() || 'openai';
    this.updateAiSettings((s: any) => {
      const next = {
        ...s,
        mode: nextMode,
        modelProviders: {
          ...(s.modelProviders || {}),
          fast: nextMode,
          thinking: nextMode,
        },
      };
      return {
        ...next,
        preset: deriveAiPresetKey(next),
      };
    });
  };

  handleAiPresetChange = (event: any) => {
    const presetKey = toStr(event?.target?.value || '').trim() || 'custom';
    this.updateAiSettings((s: any) => this.applyAiPreset(s, presetKey));
    if (presetKey === 'custom') {
      this.setState((prevState: Readonly<LoginAndSettingsModal['state']>) => ({
        aiSettingsSectionsOpen: {
          ...(prevState.aiSettingsSectionsOpen || {}),
          aiAdvanced: true,
        },
      }));
    }
  };

  handleAiToggleLocal = (event: any) => {
    const useLocal = !!event?.target?.checked;
    this.updateAiSettings((s: any) => ({ ...s, useLocal }));
  };

  handleSaveAiSettings = () => {
    const saved = saveLocalAiSettings(this.state.aiSettings || {});
    this.setState({
      aiSettings: saved,
      aiSettingsDirty: false,
      aiSettingsStatus: tr('Saved.'),
    });
  };

  handleSaveResourceKeys = () => {
    const saved = saveLocalResourceKeys(this.getActiveSessionSlug(), this.state.resourceKeys || {});
    this.setState({
      resourceKeys: saved,
      resourceKeysDirty: false,
      resourceKeysStatus: tr('Available for this tab; cleared on reload.'),
    });
  };

  handleClearAiSettings = () => {
    clearLocalAiSettings();
    const aiSettings = getLocalAiSettings();
    this.setState({
      aiSettings,
      aiSettingsDirty: false,
      aiSettingsStatus: tr('Local override cleared.'),
    });
  };

  handleClearResourceKeys = () => {
    const sessionSlug = this.getActiveSessionSlug();
    clearLocalResourceKeys(sessionSlug);
    const resourceKeys = getLocalSessionResourceKeys(sessionSlug);
    this.setState({
      resourceKeys,
      resourceKeysDirty: false,
      resourceKeysStatus: tr('In-memory overrides cleared.'),
    });
  };

  togglePreLoginSettingsPanel = () => {
    this.setState((prevState: Readonly<LoginAndSettingsModal['state']>) => {
      const preLoginSettingsOpen = !prevState.preLoginSettingsOpen;
      return {
        preLoginSettingsOpen,
        preLoginConfigOpen: preLoginSettingsOpen ? prevState.preLoginConfigOpen : false,
      };
    });
  };

  togglePreLoginConfigPanel = () => {
    this.setState((prevState: Readonly<LoginAndSettingsModal['state']>) => ({
      preLoginConfigOpen: !prevState.preLoginConfigOpen,
    }));
  };

  handleAgentTokenInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    this.setState({
      agentTokenInput: event.target.value,
      agentTokenError: '',
      agentTokenStatus: '',
    });
  };

  renderAgentTokenLoginPanel = () => {
    if (!this.shouldShowAgentTokenLogin()) return null;
    const { agentWorkerUrl, sessionId, sessionSlug, workerUrl } = this.getAgentTokenLoginSessionContext();
    const cachedEnvelope = readAgentClientLoginEnvelope({
      sessionSlug,
      sessionId,
      workerUrl,
      agentWorkerUrl,
    });
    return (
      <LoginAgentTokenPanel
        agentTokenError={this.state.agentTokenError}
        agentTokenInput={this.state.agentTokenInput}
        agentTokenLoginOpen={this.state.agentTokenLoginOpen}
        agentTokenStatus={this.state.agentTokenStatus}
        cachedEnvelope={cachedEnvelope}
        onInputChange={this.handleAgentTokenInputChange}
        onSubmit={this.handleAgentTokenLoginSubmit}
        onToggle={this.toggleAgentTokenLogin}
      />
    );
  };

  requestAgentKey = async ({ prompt }: { prompt: boolean }) => {
    const { agentWorkerUrl, sessionConfig, sessionSlug } = this.getAgentTokenLoginSessionContext();
    const workerToken = await getWorkerSessionToken({
      sessionSlug,
      sessionConfig,
      context: this.getWorkerTokenContext(),
      prompt,
    });
    if (!workerToken) throw new Error('sign in to this session first');
    return requestAgentDelegateKey({ agentWorkerUrl, sessionSlug, workerToken });
  };

  // Hidden while an agent is the one signed in here: a key comes from a person's own sign-in. Hidden too in an
  // account an AI agent set up, entered by its link or an attached passkey: the Worker refuses both prompts there.
  renderAgentHandoffPanel = () => {
    const { agentWorkerUrl, sessionConfig, sessionId, sessionSlug, workerCanonical, workerUrl } =
      this.getAgentTokenLoginSessionContext();
    if (
      !sessionSlug ||
      isAgentLinkProvider(this.props.provider) ||
      readAgentClientLoginEnvelope({ sessionSlug, sessionId, workerUrl, agentWorkerUrl })
    )
      return null;
    return (
      <LoginAgentHandoffPanel
        key={agentHandoffPanelKey(sessionSlug, this.props.account)}
        agentHttpEnabled={!!agentWorkerUrl && isSessionModeProfileAgentHttpEnabled(sessionConfig)}
        sessionUrl={buildSessionWizardSessionUrl({
          slug: sessionSlug,
          workerOrigin: workerCanonical ? agentWorkerUrl : '',
        })}
        sessionName={toStr((sessionConfig as { sessionName?: unknown } | null)?.sessionName).trim() || sessionSlug}
        sessionSlug={sessionSlug}
        sessionConfig={sessionConfig as Record<string, unknown> | null}
        context={this.getWorkerTokenContext()}
        workerUrl={agentWorkerUrl}
        requestKey={this.requestAgentKey}
        // The box drops the key it may still show after this: that key is dead now.
        agentsSignedOut={this.state.agentsSignedOut}
        promptRequested={this.state.agentPromptRequested}
        signAgentsOut={
          <SignAgentsOutControl
            provider={this.props.provider}
            sessionSlug={sessionSlug}
            buttonClassName={styles.agentHandoffButton}
            onDone={() => this.setStateIfMounted({ agentsSignedOut: this.state.agentsSignedOut + 1 })}
          />
        }
      />
    );
  };

  handlePreLoginAiEndpointChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const rpcUrl = toStr(event?.target?.value || '');
    const current = this.cloneAiSettings(this.state.aiSettings || getLocalAiSettings());
    const saved = saveLocalAiSettings({
      ...current,
      providers: {
        ...(current.providers || {}),
        custom: {
          ...(current.providers?.custom || {}),
          rpcUrl,
        },
      },
    });
    this.setStateIfMounted({
      aiSettings: saved,
      aiSettingsDirty: false,
      aiSettingsStatus: '',
    });
  };

  handlePreLoginAiProviderKeyChange = (provider: string, event: React.ChangeEvent<HTMLInputElement>) => {
    const current = this.cloneAiSettings(this.state.aiSettings || getLocalAiSettings());
    const saved = saveLocalAiSettings(
      applyPreLoginAiProviderKeyChange(current, {
        provider,
        apiKey: toStr(event?.target?.value || ''),
      }),
    );
    this.setStateIfMounted({
      aiSettings: saved,
      aiSettingsDirty: false,
      aiSettingsStatus: '',
    });
  };

  applyLoginModalFocus = (focus: unknown) => {
    const focusKey = toStr(focus).trim();
    if (focusKey !== 'ai-config') return;
    this.setStateIfMounted((prevState: Readonly<LoginAndSettingsModalState>) => ({
      aiSettingsOpen: true,
      preLoginSettingsOpen: true,
      preLoginConfigOpen: true,
      aiSettingsSectionsOpen: {
        ...(prevState.aiSettingsSectionsOpen || {}),
        aiConfig: true,
      },
    }));
    this.props.toggleLoginModal?.({ isOpen: true, focus: '' });
  };

  toggleAiSettingsSection = (sectionKey: any) => {
    if (!sectionKey) return;
    this.setState((prevState: Readonly<LoginAndSettingsModal['state']>) => ({
      aiSettingsSectionsOpen: {
        ...(prevState.aiSettingsSectionsOpen || {}),
        [sectionKey]: !prevState.aiSettingsSectionsOpen?.[sectionKey],
      },
    }));
  };

  isAiSettingsSectionOpen = (sectionKey: any) => {
    const sections = this.state.aiSettingsSectionsOpen || {};
    if (Object.prototype.hasOwnProperty.call(sections, sectionKey)) {
      return !!sections[sectionKey];
    }
    return sectionKey === 'aiConfig';
  };

  toggleSupportedResourceSessions = (resourceKey: any) => {
    const key = toStr(resourceKey).trim();
    if (!key) return;
    this.setState((prevState: Readonly<LoginAndSettingsModal['state']>) => ({
      expandedSponsorResources: {
        ...(prevState.expandedSponsorResources || {}),
        [key]: !prevState.expandedSponsorResources?.[key],
      },
    }));
  };

  getSessionDescriptor = (slugIn: any = '', cfgIn: any = null, activeSlugIn: any = this.getActiveSessionSlug()) => {
    const slug = normalizeSettingsSessionSlug(slugIn || cfgIn?.slug || '');
    const cfg = this.getDisplaySessionConfig(slug, cfgIn);
    const slugKey = toStr(slug).trim();
    const sessionName = toStr(cfg?.sessionName || cfg?.slug || slugKey).trim();
    const slugLabel = formatSettingsSessionSlug(slug);
    const label = sessionName || slugLabel;
    return {
      slug,
      slugLabel,
      sessionName,
      label,
      description: sessionName && sessionName.toLowerCase() !== slugLabel ? `${sessionName} (${slugLabel})` : label,
      isActive: normalizeSettingsSessionSlug(activeSlugIn) === slug,
    };
  };

  getSettingsSessionOptions = (activeSlugIn: any = this.getActiveSessionSlug()) => {
    const activeSlug = normalizeSettingsSessionSlug(activeSlugIn);
    const options: any = new Map();
    const pushSession = (slugIn: any = '') => {
      const descriptor = this.getSessionDescriptor(slugIn, null, activeSlug);
      options.set(descriptor.slug, descriptor);
    };

    (getAllSessionSlugs({ includeEmpty: true }) || []).forEach(pushSession);
    pushSession(activeSlug);
    pushSession('');

    return Array.from(options.values()).sort((left: any, right: any) => {
      if (left.slug === activeSlug && right.slug !== activeSlug) return -1;
      if (left.slug !== activeSlug && right.slug === activeSlug) return 1;
      if (!left.slug && right.slug) return -1;
      if (left.slug && !right.slug) return 1;
      return left.label.localeCompare(right.label);
    });
  };

  formatSettingsSessionOptionLabel = (descriptor: any = {}) => {
    const slug = normalizeSettingsSessionSlug(descriptor.slug);
    if (!slug) return tr('General');
    if (descriptor.sessionName && descriptor.sessionName.toLowerCase() !== descriptor.slugLabel) {
      return `${descriptor.sessionName} (${descriptor.slugLabel})`;
    }
    return descriptor.label || descriptor.slugLabel || tr('General');
  };

  renderConfigToggleControl = ({ expanded = false, onToggle = null, testId = '' }: any = {}) =>
    LoginSettingsConfigToggleControl({
      expanded,
      onToggle,
      testId,
    });

  renderSettingsControlRow = ({
    configOpen = false,
    onToggleConfig = null,
    configTestId = '',
    beforeConfig = null,
    betweenSessionAndTooltips = null,
    afterToggles = null,
    tooltipsInfoId = '',
    tooltipPlacement = 'top',
    containerClassName = '',
    rowClassName = '',
    showSession = true,
    layout = 'row',
    showAppearance = false,
  }: any = {}) =>
    LoginSettingsControlRow({
      configOpen,
      onToggleConfig,
      configTestId,
      beforeConfig,
      betweenSessionAndTooltips,
      afterToggles,
      tooltipsControl: LoginTooltipsToggleControl({
        infoId: tooltipsInfoId,
        onToggle: () => this.props.toggleTooltips?.(),
        tooltipPlacement,
        tooltipsEnabled: this.props.tooltipsEnabled !== false,
      }),
      layout,
      containerClassName,
      rowClassName,
      showSession,
      sessionControl: this.renderGlobalSessionSelector(),
      showAppearance,
    });

  renderGlobalSessionSelector = ({ testId = 'ce-web3modal-session-select' }: { testId?: string } = {}) => {
    // Settings on a session route belong to that route, even when global scan
    // scope selects another session or ALL: there, picking a session opens it in
    // a new tab and the page beneath stays as it is. Keep its Worker discovery URL.
    const onSessionPage =
      typeof window !== 'undefined' && resolveSessionSlugFromPathname(window.location.pathname) !== null;
    return (
      <GlobalSessionSelector
        selection={
          onSessionPage
            ? { primarySessionSlug: this.getActiveSessionSlug(), selectedSessionScope: 'active' }
            : this.getGlobalSessionSelection()
        }
        sessionConfig={this.props.sessionConfig}
        onChange={this.handleGlobalSessionSelectionChange}
        opensInNewTab={onSessionPage}
        currentHref={onSessionPage ? `${window.location.pathname}${window.location.search}` : undefined}
        testId={testId}
      />
    );
  };

  handleActiveSessionChange = (event: any) => {
    const nextSlug = normalizeSettingsSessionSlug(event?.target?.value || '');
    if (nextSlug === this.getActiveSessionSlug()) return;
    this.props.updateGlobalSessionSelection?.({
      primarySessionSlug: nextSlug,
    });
  };

  getGlobalSessionSelection = (): GlobalSessionSelection => {
    const stored = readStoredGlobalSessionSelection();
    return normalizeGlobalSessionSelection({
      ...stored,
      primarySessionSlug: this.props.primarySessionSlug ?? this.props.activeSessionSlug ?? stored.primarySessionSlug,
      primarySessionExplicit: this.props.primarySessionExplicit ?? stored.primarySessionExplicit,
      selectedSessionScope: this.props.selectedSessionScope ?? stored.selectedSessionScope,
      selectedSessionSlugs: this.props.selectedSessionSlugs ?? stored.selectedSessionSlugs,
    });
  };

  handleGlobalSessionSelectionChange = (selection: Partial<GlobalSessionSelection>) => {
    this.props.updateGlobalSessionSelection?.(selection);
    // The immediate selector supersedes unsaved advanced-scope drafts, including same-scope choices.
    const next = { ...this.getGlobalSessionSelection(), ...selection };
    this.setState({
      sessionScanScope: next.selectedSessionScope,
      sessionScanSlugs: next.selectedSessionSlugs,
      sessionScanSlugsInput: this.formatSessionScanSlugsInput(next.selectedSessionSlugs),
    });
  };

  getScanScopeSessionSlugs = ({
    activeSlug = this.getActiveSessionSlug(),
    sessionScanScope = this.getSessionScanScopeValue(),
    sessionScanSlugs = this.state.sessionScanSlugs,
    sessionScanSlugsInput = this.state.sessionScanSlugsInput,
    knownSlugs = [],
  }: any = {}) => {
    const active = normalizeSettingsSessionSlug(activeSlug);
    const available = uniqueList([...knownSlugs.map((slug: any) => normalizeSettingsSessionSlug(slug)), active, '']);
    const scope = normalizeSessionScanScope(sessionScanScope || '');
    const listSlugs = this.getConfiguredSessionScanSlugs({
      sessionScanSlugs,
      sessionScanSlugsInput,
    });
    let selected: any[] = [];
    if (scope === 'all') {
      selected = available;
    } else if (scope === 'active') {
      selected = [active];
    } else if (scope === 'list') {
      selected = listSlugs.length ? listSlugs : [''];
    } else {
      selected = [''];
    }
    return uniqueList(selected.filter((slug: any) => available.includes(slug)));
  };

  getSponsoredSessionSources = ({
    activeSlug = this.getActiveSessionSlug(),
    sessionScanScope = this.getSessionScanScopeValue(),
    sessionScanSlugs = this.state.sessionScanSlugs,
    sessionScanSlugsInput = this.state.sessionScanSlugsInput,
  }: any = {}) => {
    const active = normalizeSettingsSessionSlug(activeSlug);
    const scope = normalizeSessionScanScope(sessionScanScope || '');
    const listSlugs = this.getConfiguredSessionScanSlugs({
      sessionScanSlugs,
      sessionScanSlugsInput,
    });
    const allSessionSlugs = getAllSessionSlugs({ includeEmpty: true }) || [];
    const sourceSlugs = uniqueList([
      ...allSessionSlugs.map((slug: unknown) => normalizeSettingsSessionSlug(slug)),
      active,
      '',
    ]);
    const readSponsoredKeys = (slug: string, cfg: Record<string, unknown> | undefined) =>
      mergeWorkerResourcePresenceIntoSponsoredKeys(
        cfg?.sponsoredKeys && typeof cfg.sponsoredKeys === 'object'
          ? (cfg.sponsoredKeys as Record<string, unknown>)
          : {},
        slug === active ? this.state.workerResourcePresence : null,
      );
    const configBySlug = new Map<string, Record<string, unknown>>();
    const sponsoredSourceSignature = sourceSlugs.map((slug: string) => {
      const cfg = this.getDisplaySessionConfig(slug);
      configBySlug.set(slug, cfg);
      return {
        slug,
        sessionName: cfg?.sessionName || cfg?.name || cfg?.title || '',
        networkChainId: cfg?.networkChainId || cfg?.chainId || '',
        sponsoredKeys: readSponsoredKeys(slug, cfg),
      };
    });
    const memoKey = JSON.stringify({
      active,
      scope,
      listSlugs,
      allSessionSlugs,
      sponsoredSourceSignature,
    });
    if (this._sponsoredSessionSourcesMemo?.key === memoKey) {
      return this._sponsoredSessionSourcesMemo.value;
    }
    const entries: any = new Map();
    const pushSession = (slugIn: any) => {
      const slug = normalizeSettingsSessionSlug(slugIn);
      if (entries.has(slug)) return;
      const cfg = configBySlug.has(slug) ? configBySlug.get(slug) : this.getDisplaySessionConfig(slug);
      const descriptor = this.getSessionDescriptor(slug, cfg, active);
      entries.set(slug, {
        ...descriptor,
        sponsoredKeys: readSponsoredKeys(slug, cfg),
      });
    };

    allSessionSlugs.forEach(pushSession);
    pushSession(active);
    pushSession('');

    const allSessions = Array.from(entries.values());
    const knownSlugs = allSessions.map((entry: any) => entry.slug);
    const rpcScopeSlugs = this.getScanScopeSessionSlugs({
      activeSlug: active,
      sessionScanScope: scope,
      sessionScanSlugs: listSlugs,
      sessionScanSlugsInput,
      knownSlugs,
    });

    const byResource = ['ai', 'arweave', 'rpc', 'txGas'].reduce((acc: any, resourceKey: any) => {
      const sponsoredKeyAliases = getSponsoredKeyAliases(resourceKey);
      acc[resourceKey] = allSessions
        .filter((entry: any) => sponsoredKeyAliases.some((alias: any) => !!entry.sponsoredKeys?.[alias]))
        .map((entry: any) => ({
          ...entry,
          inRpcScope: rpcScopeSlugs.includes(entry.slug),
        }))
        .sort((left: any, right: any) => {
          if (left.isActive && !right.isActive) return -1;
          if (!left.isActive && right.isActive) return 1;
          return left.label.localeCompare(right.label);
        });
      return acc;
    }, {});

    const value = {
      byResource,
      rpcScope: byResource.rpc.filter((entry: any) => rpcScopeSlugs.includes(entry.slug)),
    };
    this._sponsoredSessionSourcesMemo = { key: memoKey, value };
    return value;
  };

  toggleAiSettingsPanel = () => {
    this.setState(
      (prevState: Readonly<LoginAndSettingsModal['state']>) => ({
        aiSettingsOpen: !prevState.aiSettingsOpen,
      }),
      this.revealSettingsPanel,
    );
  };

  revealSettingsPanel = () => {
    const panel = this.settingsPanelRef.current;
    if (!this.state.aiSettingsOpen || !panel) return;

    let visibleTop = 0;
    let visibleBottom = window.innerHeight;
    // The account dialog scrolls independently from the page on small screens.
    for (let parent = panel.parentElement; parent; parent = parent.parentElement) {
      if (/(auto|scroll|hidden|clip)/.test(window.getComputedStyle(parent).overflowY)) {
        const bounds = parent.getBoundingClientRect();
        visibleTop = Math.max(visibleTop, bounds.top);
        visibleBottom = Math.min(visibleBottom, bounds.bottom);
      }
    }
    const bounds = panel.getBoundingClientRect();
    if (bounds.top < visibleTop || bounds.top + Math.min(80, bounds.height) > visibleBottom) {
      panel.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
  };

  // The two choices Settings offers: the session picked on Home, or a ticked list. Each change applies at once.
  // Home's own picker writes 'general' when no session is picked, so "Selected session" writes the same.
  applySessionScan = (choice: 'active' | 'list', slugs: string[]) => {
    const selected = this.getActiveSessionSlug() ? 'active' : 'general';
    // Regression guard: scan-scope changes should not silently rewrite the
    // primary/default session. Only the dedicated session selector owns that.
    // The store works a primary out afresh on a scope write unless the visitor picked it, which would drop a new
    // visitor to General on the way back from a list. So that way back hands the primary over as it stands.
    const keepPrimary =
      choice === 'list' && slugs.length
        ? {}
        : {
            primarySessionSlug: normalizeSettingsSessionSlug(this.props.primarySessionSlug),
            primarySessionExplicit: this.props.primarySessionExplicit === true,
          };
    this.props.updateGlobalSessionSelection?.({
      ...keepPrimary,
      selectedSessionScope: choice === 'list' && slugs.length ? 'list' : selected,
      selectedSessionSlugs: slugs,
    });
  };

  handleSessionScanScopeChange = (event: any) => {
    const choice = event?.target?.value === 'list' ? 'list' : 'active';
    const slugs = this.getConfiguredSessionScanSlugs();
    this.setState({ sessionScanScope: choice });
    // An empty list has nothing to apply yet: the selected session stays in force until a session is ticked.
    if (choice === 'active' || slugs.length) this.applySessionScan(choice, slugs);
  };

  handleSessionScanSlugToggle = (slugIn: any) => {
    const slug = normalizeSettingsSessionSlug(slugIn);
    const current = this.getConfiguredSessionScanSlugs();
    const next = current.includes(slug) ? current.filter((entry: any) => entry !== slug) : [...current, slug];
    this.setState({ sessionScanSlugs: next, sessionScanSlugsInput: this.formatSessionScanSlugsInput(next) });
    this.applySessionScan('list', next);
  };

  buildSessionScopeChipOptions = ({
    dataTestIdPrefix = 'ce-web3modal-session-scope',
    includePrimaryBadge = false,
  }: any = {}) => {
    const activeSessionSlug = this.getActiveSessionSlug();
    const selectedSet: any = new Set(this.getConfiguredSessionScanSlugs());
    return this.getSettingsSessionOptions(activeSessionSlug).map((descriptor: any) => ({
      key: `${dataTestIdPrefix}-${descriptor.slug || 'general'}`,
      slug: descriptor.slug,
      label: this.formatSettingsSessionOptionLabel(descriptor),
      metaText:
        descriptor.description !== this.formatSettingsSessionOptionLabel(descriptor) ? descriptor.description : '',
      selected: selectedSet.has(descriptor.slug),
      primary: includePrimaryBadge && normalizeSettingsSessionSlug(activeSessionSlug) === descriptor.slug,
      general: descriptor.slug === '',
      chipTestId: `${dataTestIdPrefix}-chip-${descriptor.slug || 'general'}`,
      rowTestId: `${dataTestIdPrefix}-row-${descriptor.slug || 'general'}`,
    }));
  };

  renderSessionScopeChips = ({
    dataTestIdPrefix = 'ce-web3modal-session-scope',
    includePrimaryBadge = false,
  }: any = {}) => (
    <SessionChipSelector
      options={this.buildSessionScopeChipOptions({
        dataTestIdPrefix,
        includePrimaryBadge,
      }).map((option: any) => ({
        ...option,
        onToggle: this.handleSessionScanSlugToggle,
      }))}
      emptyText={tr('No sessions available.')}
      collapsedLimit={3}
      expandLabel={tr('See more')}
      collapseLabel={tr('Show less')}
      expandToggleTestId={`${dataTestIdPrefix}-expand-toggle`}
    />
  );

  renderGlobalSessionSettings = ({ compact = false, scopePrefix = 'ce-web3modal-session-scope' }: any = {}) => {
    const sessionScanScope = this.getSessionScanScopeValue();
    const listChosen = sessionScanScope === 'list';
    const hintClass = compact ? styles.preLoginSettingsHint : styles.aiSettingsHint;
    const activeSessionSlug = this.getActiveSessionSlug();
    // What "Selected session" means right now. Home can still be set to every session, or to none.
    const selectedHint =
      sessionScanScope === 'all'
        ? tr('Home is set to ALL, so every session shows. Pick one session on Home to narrow it.')
        : activeSessionSlug && sessionScanScope !== 'general'
          ? tr('{session} is the selected session.', { session: this.getSessionDescriptor(activeSessionSlug).label })
          : tr('No session is selected, so General shows.');
    const hintId = `${scopePrefix}-hint`;

    return (
      <>
        <label className={compact ? styles.preLoginSettingsField : styles.aiSettingsRow}>
          <span className={compact ? styles.preLoginSettingsLabel : styles.aiSettingsLabel}>
            {tr('Show content from')}
          </span>
          <select
            aria-label={tr('Show content from')}
            aria-describedby={hintId}
            className={compact ? styles.preLoginSettingsInput : styles.aiSettingsSelect}
            value={listChosen ? 'list' : 'active'}
            onChange={this.handleSessionScanScopeChange}
            data-testid={`${scopePrefix}-mode`}
          >
            <option value="active">{tr('Selected session')}</option>
            <option value="list">{tr('List of sessions')}</option>
          </select>
        </label>

        {listChosen ? (
          <div
            className={compact ? styles.preLoginSettingsField : `${styles.aiSettingsRow} ${styles.aiSettingsRowFull}`}
          >
            <span className={compact ? styles.preLoginSettingsLabel : styles.aiSettingsLabel}>
              {tr('Sessions in the list')}
            </span>
            {this.renderSessionScopeChips({
              dataTestIdPrefix: scopePrefix,
              includePrimaryBadge: true,
            })}
            {this.getConfiguredSessionScanSlugs().length === 0 ? (
              <div className={hintClass} id={hintId}>
                {tr('Tick at least one session. Until then the selected session shows.')}
              </div>
            ) : null}
          </div>
        ) : (
          <div className={hintClass} id={hintId} data-testid={`${scopePrefix}-selected-hint`}>
            {selectedHint}
          </div>
        )}
      </>
    );
  };

  renderPreLoginConfigPanel = () => {
    const aiSettings = this.state.aiSettings || getLocalAiSettings() || {};
    const openAiApiKey = toStr(aiSettings?.providers?.openai?.apiKey || '');
    const anthropicApiKey = toStr(aiSettings?.providers?.anthropic?.apiKey || '');
    const customRpcUrl = toStr(aiSettings?.providers?.custom?.rpcUrl || '');

    return (
      <LoginPreLoginConfigPanel
        anthropicApiKey={anthropicApiKey}
        customRpcUrl={customRpcUrl}
        onAiEndpointChange={this.handlePreLoginAiEndpointChange}
        onAiProviderKeyChange={this.handlePreLoginAiProviderKeyChange}
        openAiApiKey={openAiApiKey}
        sessionSettings={this.renderGlobalSessionSettings({
          compact: true,
          scopePrefix: 'ce-prelogin-session-scope',
        })}
      />
    );
  };

  getSettingsOverviewContext = () => getLoginSettingsOverviewContext(this);

  renderInlineNetworkSummary = ({
    targetNetworkName = tr('not configured'),
    walletNetworkName = tr('not connected'),
    showWalletNetwork = false,
    tooltipId = 'networkInfoTooltipInline',
  }: any = {}) => {
    return LoginSettingsInlineNetworkSummary({
      targetNetworkName,
      walletNetworkName,
      showWalletNetwork,
      tooltipId,
    });
  };

  renderPanelNetworkSummary = ({
    targetNetwork = null,
    targetNetworkName = tr('not configured'),
    walletNetworkName = tr('not connected'),
    showWalletNetwork = false,
    needsNetworkSwitch = false,
    tooltipId = 'networkInfoTooltipPanel',
  }: any = {}) => {
    return LoginSettingsPanelNetworkSummary({
      targetNetwork,
      targetNetworkName,
      walletNetworkName,
      showWalletNetwork,
      needsNetworkSwitch,
      tooltipId,
      onSwitchNetwork: this.switchToCorrectNetwork,
    });
  };

  getPrimarySponsorSession = (sessions: any = []) => {
    const list = Array.isArray(sessions) ? sessions : [];
    return list.find((entry: any) => entry?.isActive) || list[0] || null;
  };

  formatResourceSponsorHint = ({
    resourceKey = '',
    resourceLabel = '',
    sponsoredKeys = {},
    sponsorSessions = {},
  }: any = {}) =>
    formatLoginSettingsResourceSponsorHint({
      resourceKey,
      resourceLabel,
      sponsoredKeys,
      sponsorSessions,
    });

  renderSupportedResourceCard = (card: any) => {
    const activeSession = card?.activeSession || this.getSessionDescriptor(this.getActiveSessionSlug());
    const extraSessions = Array.isArray(card?.otherSponsorSessions)
      ? card.otherSponsorSessions
      : Array.isArray(card?.sessions)
        ? card.sessions.filter((entry: any) => !entry?.isActive)
        : [];
    const extrasExpanded = !!this.state.expandedSponsorResources?.[card.key];

    return (
      <LoginSettingsSupportedResourceCard
        key={card.key}
        activeSession={activeSession}
        card={card}
        extraSessions={extraSessions}
        extrasExpanded={extrasExpanded}
        onToggleSessions={this.toggleSupportedResourceSessions}
      />
    );
  };

  renderStaticSettingsSection = ({ title = '', summary = '', children = null }: any = {}) => (
    <LoginSettingsSectionCard title={title} summary={summary}>
      {children}
    </LoginSettingsSectionCard>
  );

  renderSettingsOverviewPanel = ({
    overview = this.getSettingsOverviewContext(),
    extraContent = null,
    networkTooltipId = 'networkInfoTooltipPanel',
    showPanelNetwork = !overview.cryptoTerminology && overview.capabilities.showNetworkControls,
  }: any = {}) => (
    <div className={styles.aiSettingsPanel} ref={this.settingsPanelRef}>
      {showPanelNetwork
        ? this.renderPanelNetworkSummary({
            targetNetwork: overview.targetNetwork,
            targetNetworkName: overview.targetNetworkName,
            walletNetworkName: overview.walletNetworkName,
            showWalletNetwork: overview.showWalletNetwork,
            needsNetworkSwitch: overview.needsNetworkSwitch,
            tooltipId: networkTooltipId,
          })
        : null}
      <div className={styles.supportedResourcesGrid}>
        {overview.sponsorshipCards.map(this.renderSupportedResourceCard)}
      </div>
      {extraContent}
    </div>
  );

  getSettingsDisplay = () => {
    const overview = this.getSettingsOverviewContext();
    const { activeSession, cryptoTerminology, needsNetworkSwitch, sponsorSessions } = overview;

    const aiLocal = this.state.aiSettings || getLocalAiSettings() || {};
    const sessionSlug = this.getActiveSessionSlug();
    const aiGroup = this.state.aiGroupSettings || getSessionAiSettings(sessionSlug) || {};
    const sessionConfig = this.getDisplaySessionConfig(sessionSlug);
    const sponsoredKeys = mergeWorkerResourcePresenceIntoSponsoredKeys(
      sessionConfig?.sponsoredKeys || {},
      this.state.workerResourcePresence,
    );
    const useLocalAi = !!aiLocal.useLocal;
    const aiDisplay = useLocalAi ? aiLocal : aiGroup;
    const resourceKeys = this.state.resourceKeys || getLocalSessionResourceKeys(sessionSlug) || {};
    const useLocalRpc = !!resourceKeys?.rpc?.useLocal;
    const useLocalArweave = !!resourceKeys?.arweave?.useLocal;
    const aiProvider = String(aiDisplay.mode || 'openai').toLowerCase();
    const localProvider = String(aiLocal.mode || 'openai').toLowerCase();
    const aiProviderLabel = formatLoginSettingsAiProviderLabel(aiProvider);
    const aiPresetKey =
      aiDisplay?.preset ||
      (aiDisplay?.models?.fast || aiDisplay?.models?.thinking || aiDisplay?.mode
        ? deriveAiPresetKey(aiDisplay)
        : DEFAULT_AI_MODEL);
    const aiPresetLabel = formatAiPresetBadgeLabel(aiDisplay);
    const showReasoningControls = settingsSupportReasoning(aiDisplay);
    const reasoningEffort =
      toStr(aiDisplay.reasoningEffort || DEFAULT_REASONING_EFFORT)
        .trim()
        .toLowerCase() || DEFAULT_REASONING_EFFORT;
    const taskReasoningEffort = aiDisplay.taskReasoningEffort || {};
    const isPerTaskOpen = this.isAiSettingsSectionOpen('aiPerTask');
    const isAdvancedOpen = this.isAiSettingsSectionOpen('aiAdvanced');
    const providerDisplayEntry = aiDisplay.providers?.[aiProvider] || {};
    const providerLocalEntry = aiLocal.providers?.[localProvider] || {};
    const sponsoredAccess = this.state.sponsoredAccess || {};
    const aiAccess = sponsoredAccess.ai || null;
    const aiAccessStatus = aiAccess?.status || '';
    const aiAccessIsConfirmedLocked =
      aiAccessStatus === 'denied' || aiAccessStatus === 'needs-wallet' || aiAccessStatus === 'invalid-gate';
    const keyPlaceholder = useLocalAi
      ? tr('Enter API key')
      : sponsoredKeys.ai
        ? aiAccessStatus === 'granted'
          ? tr('Sponsored key configured (unlocked)')
          : aiAccessIsConfirmedLocked
            ? overview.capabilities.gateKind === 'sbt'
              ? tr('Sponsored key configured (SBT required)')
              : tr('Sponsored key configured (session access required)')
            : tr('Sponsored key configured')
        : tr('No sponsored key set');

    const transcriptionProvider = String(aiDisplay.transcription?.provider || 'openai').toLowerCase();
    const showCustomFields = aiProvider === 'custom';
    const showCustomTranscription = transcriptionProvider === 'custom';
    const sessionScanScope = this.getSessionScanScopeValue();
    const normalizedScanList = this.getConfiguredSessionScanSlugs();
    const usingSessionDefaultsLabel = !useLocalAi
      ? tr('Session defaults from {session}.', { session: aiGroup._sessionName || activeSession.label })
      : tr('Local override active in this browser.');
    const sessionDefaultBadgeText = !useLocalAi
      ? tr('Using session default: {model}', { model: formatAiPresetBadgeLabel(aiGroup) })
      : tr('Using local override');
    const providerKeyHint =
      !useLocalAi && providerDisplayEntry.encryptedApiKey
        ? aiAccessStatus === 'granted'
          ? tr('Encrypted session key is ready and the current wallet satisfies the sponsor gate.')
          : aiAccessStatus === 'denied'
            ? overview.capabilities.gateKind === 'sbt'
              ? tr('Encrypted session key exists, but this wallet still needs the sponsor SBT gate.')
              : tr('Encrypted session key exists, but this identity does not satisfy the configured session gate.')
            : tr('Encrypted session key is available for this session.')
        : '';

    const renderSection = ({ key, title, summary, children }: any) => {
      const isOpen = this.isAiSettingsSectionOpen(key);
      return (
        <LoginSettingsSectionCard
          title={title}
          summary={summary}
          isOpen={isOpen}
          onToggle={() => this.toggleAiSettingsSection(key)}
        >
          {children}
        </LoginSettingsSectionCard>
      );
    };

    return (
      <div>
        {this.renderSettingsControlRow({
          activeSession,
          configOpen: this.state.aiSettingsOpen,
          layout: 'strip',
          onToggleConfig: this.toggleAiSettingsPanel,
          betweenSessionAndTooltips:
            cryptoTerminology && overview.capabilities.showNetworkControls
              ? this.renderInlineNetworkSummary({
                  targetNetworkName: overview.targetNetworkName,
                  walletNetworkName: overview.walletNetworkName,
                  showWalletNetwork: overview.showWalletNetwork,
                  tooltipId: 'networkInfoTooltipInline',
                })
              : null,
          afterToggles:
            cryptoTerminology && overview.capabilities.showNetworkControls && needsNetworkSwitch ? (
              <Button onClick={this.switchToCorrectNetwork} className={`${styles.networkSwitchButton} ${styles.glow}`}>
                {tr('Switch to {network}', { network: overview.targetNetworkName })}
              </Button>
            ) : null,
          tooltipsInfoId: 'postLoginTooltipsToggleTooltip',
          tooltipPlacement: 'right',
          showAppearance: true,
        })}

        {this.state.aiSettingsOpen &&
          this.renderSettingsOverviewPanel({
            overview,
            networkTooltipId: 'networkInfoTooltipPanel',
            extraContent: (
              <>
                {renderSection({
                  key: 'session',
                  title: tr('Session'),
                  summary:
                    sessionScanScope === 'list'
                      ? normalizedScanList.length
                        ? trPlural(normalizedScanList.length, '{count} listed', '{count} listed', {
                            count: normalizedScanList.length,
                          })
                        : tr('List of sessions')
                      : sessionScanScope === 'all'
                        ? tr('All sessions')
                        : activeSession.label,
                  children: (
                    <div className={styles.aiSettingsGrid}>
                      {this.renderGlobalSessionSettings({
                        compact: false,
                        scopePrefix: 'ce-web3modal-session-scope',
                      })}
                    </div>
                  ),
                })}

                {renderSection({
                  key: 'aiConfig',
                  title: tr('AI config'),
                  summary: useLocalAi
                    ? tr('Local override on · {model}', { model: aiPresetLabel })
                    : tr('Using session defaults · {model}', { model: aiPresetLabel }),
                  children: (
                    <Suspense fallback={<div className={styles.aiSettingsHint}>{tr('Loading AI settings…')}</div>}>
                      <LoginSettingsAiConfigContent
                        aiDisplay={aiDisplay}
                        aiPresetKey={aiPresetKey}
                        aiPresetOptions={AI_PRESET_OPTIONS}
                        aiProviderLabel={aiProviderLabel}
                        aiSettingsDirty={this.state.aiSettingsDirty}
                        aiSettingsStatus={this.state.aiSettingsStatus}
                        handleAiModeChange={this.handleAiModeChange}
                        handleAiPresetChange={this.handleAiPresetChange}
                        handleAiToggleLocal={this.handleAiToggleLocal}
                        handleClearAiSettings={this.handleClearAiSettings}
                        handleSaveAiSettings={this.handleSaveAiSettings}
                        isAdvancedOpen={isAdvancedOpen}
                        isPerTaskOpen={isPerTaskOpen}
                        keyPlaceholder={keyPlaceholder}
                        localProvider={localProvider}
                        providerKeyHint={providerKeyHint}
                        providerLocalEntry={providerLocalEntry}
                        reasoningEffort={reasoningEffort}
                        sessionDefaultBadgeText={sessionDefaultBadgeText}
                        showCustomFields={showCustomFields}
                        showCustomTranscription={showCustomTranscription}
                        showReasoningControls={showReasoningControls}
                        taskReasoningEffort={taskReasoningEffort}
                        taskReasoningRows={AI_TASK_REASONING_ROWS}
                        reasoningLevels={AI_REASONING_LEVELS}
                        toggleAiSettingsSection={this.toggleAiSettingsSection}
                        updateAiModelField={this.updateAiModelField}
                        updateAiProviderField={this.updateAiProviderField}
                        updateAiSettings={this.updateAiSettings}
                        updateAiTaskReasoningField={this.updateAiTaskReasoningField}
                        updateAiTranscriptionField={this.updateAiTranscriptionField}
                        useLocalAi={useLocalAi}
                        usingSessionDefaultsLabel={usingSessionDefaultsLabel}
                      />
                    </Suspense>
                  ),
                })}

                {overview.capabilities.settingsResourceKeys.some((key) => key === 'rpc' || key === 'arweave')
                  ? renderSection({
                      key: 'resourceKeys',
                      title: tr('Resource keys'),
                      summary:
                        useLocalRpc || useLocalArweave
                          ? tr('In-memory key overrides enabled')
                          : tr('Using session-sponsored fallbacks'),
                      children: (
                        <Suspense
                          fallback={<div className={styles.aiSettingsHint}>{tr('Loading resource settings…')}</div>}
                        >
                          <LoginSettingsResourceKeysContent
                            formatResourceSponsorHint={this.formatResourceSponsorHint}
                            handleClearResourceKeys={this.handleClearResourceKeys}
                            handleResourceToggleLocal={this.handleResourceToggleLocal}
                            handleSaveResourceKeys={this.handleSaveResourceKeys}
                            resourceKeys={resourceKeys}
                            resourceKeysDirty={this.state.resourceKeysDirty}
                            resourceKeysStatus={this.state.resourceKeysStatus}
                            sponsorSessions={sponsorSessions}
                            sponsoredKeys={sponsoredKeys}
                            updateResourceKeyField={this.updateResourceKeyField}
                            useLocalArweave={useLocalArweave}
                            useLocalRpc={useLocalRpc}
                            visibleResources={overview.capabilities.settingsResourceKeys}
                          />
                        </Suspense>
                      ),
                    })
                  : null}
              </>
            ),
          })}
      </div>
    );
  };

  shouldComponentUpdate(nextProps: any, nextState: any) {
    const wagmiBalanceChanged = !this.areWalletBalanceInputsEqual(
      this.getWagmiBalanceInput(nextProps),
      this.getWagmiBalanceInput(this.props),
    );
    return (
      nextProps.loginInProgress !== this.props.loginInProgress ||
      nextProps.loginComplete !== this.props.loginComplete ||
      nextProps.loginModalToggled !== this.props.loginModalToggled ||
      nextProps.provider !== this.props.provider ||
      nextProps.account !== this.props.account ||
      nextProps.activeSessionSlug !== this.props.activeSessionSlug ||
      nextProps.primarySessionSlug !== this.props.primarySessionSlug ||
      nextProps.selectedSessionScope !== this.props.selectedSessionScope ||
      JSON.stringify(nextProps.selectedSessionSlugs || []) !== JSON.stringify(this.props.selectedSessionSlugs || []) ||
      nextProps.tooltipsEnabled !== this.props.tooltipsEnabled ||
      nextProps.sessionConfig !== this.props.sessionConfig ||
      nextProps.network?.id !== this.props.network?.id ||
      this.state !== nextState ||
      nextProps.wagmiNetwork?.id !== this.props.wagmiNetwork?.id ||
      nextProps.wagmiAddress !== this.props.wagmiAddress ||
      wagmiBalanceChanged
    );
  }

  closeLoginModal = () => {
    this.props.toggleLoginModal(false);
    if (this.state.firstModalAfterLogin === true) {
      this.setState({ firstModalAfterLogin: false });
    }
  };

  updateStateUponWagmiLogin = async () => {
    if (wasUserExplicitlyDisconnected()) return;
    if (this.props.loginComplete && (this.props.provider === 'passkey_eoa' || isAgentLinkProvider(this.props.provider)))
      return;
    const wagmiAddr = (this.props.wagmiAddress || '').toLowerCase();
    const reduxAddr = (this.props.account || '').toLowerCase();
    const reduxIsWagmi = this.props.provider === 'wagmi' && this.props.loginComplete === true;

    if (wagmiAddr && reduxIsWagmi && reduxAddr === wagmiAddr) {
      this.setState({ wagmiLoginUpdateNeeded: false });
      return;
    }

    if (this.state.wagmiLoginUpdateNeeded && wagmiAddr && !reduxIsWagmi) {
      this.startPasskeyWalletAction();
      this.setState({ wagmiLoginUpdateNeeded: false });
      this.props.updateLoginInfo({ loginInProgress: true, loginComplete: false, provider: 'wagmi' });
      try {
        const web3info = {
          account: this.props.wagmiAddress,
          provider: 'wagmi',
          network: this.props.wagmiNetwork,
        };
        this.props.changeAccount(web3info);
        this.props.updateLoginInfo({ loginInProgress: false, loginComplete: true, provider: 'wagmi' });
      } catch (err) {
        accountLog.error('updateStateUponWagmiLogin:', err);
        this.props.updateLoginInfo({ loginInProgress: false, loginComplete: false, provider: null });
        this.setState({ wagmiLoginUpdateNeeded: true });
      }
      return;
    }

    if (!wagmiAddr && this.props.provider === 'wagmi') {
      this.startPasskeyWalletAction();
      this.props.updateLoginInfo({ loginInProgress: false, loginComplete: false, provider: null });
      this.props.changeAccount({});
      this.setState({ wagmiLoginUpdateNeeded: false });
    }
  };

  openCryptoModal = () => {
    const { openConnectModal, openAccountModal, wagmiAddress, loginComplete } = this.props;
    try {
      if (wagmiAddress || loginComplete) {
        if (openAccountModal) openAccountModal();
        else if (openConnectModal) openConnectModal();
      } else if (openConnectModal) {
        openConnectModal();
      }
    } catch (e) {
      accountLog.error('Failed to open RainbowKit modal:', e);
    }
  };

  getPreLoginSettingsDisplay = () => {
    const overview = this.getSettingsOverviewContext();

    return LoginPreLoginSettingsDisplay({
      overview,
      preLoginConfigOpen: this.state.preLoginConfigOpen,
      preLoginSettingsOpen: this.state.preLoginSettingsOpen,
      sessionControl: this.renderGlobalSessionSelector({ testId: 'ce-prelogin-session-select' }),
      renderInlineNetworkSummary: this.renderInlineNetworkSummary,
      renderPreLoginConfigPanel: this.renderPreLoginConfigPanel,
      renderSettingsControlRow: this.renderSettingsControlRow,
      renderSettingsOverviewPanel: this.renderSettingsOverviewPanel,
      renderStaticSettingsSection: this.renderStaticSettingsSection,
      togglePreLoginConfigPanel: this.togglePreLoginConfigPanel,
      togglePreLoginSettingsPanel: this.togglePreLoginSettingsPanel,
    });
  };

  getModalDisplay = () => {
    const activeSessionSlug = this.getActiveSessionSlug();
    const allSessionsHome = this.isAllSessionsHome();
    const googleSwitchKey = this.googleSwitchKey();
    const activeSessionConfig = this.getDisplaySessionConfig(activeSessionSlug);
    const activeSessionCapabilities = this._sessionCapabilityProjectionResolver(activeSessionConfig);
    const hasConcreteActiveSession = !!normalizeSettingsSessionSlug(activeSessionSlug);
    const sessionIdentityUnavailable =
      !allSessionsHome &&
      hasConcreteActiveSession &&
      (activeSessionCapabilities.source === 'missing' || activeSessionCapabilities.source === 'invalid_profile');
    const isValidatedPasskeyOnlyWorkerSession =
      activeSessionCapabilities.profileValid &&
      activeSessionCapabilities.isWorkerCanonical &&
      activeSessionCapabilities.usesPasskeyIdentity &&
      !activeSessionCapabilities.usesWalletIdentity;
    const showAdvancedWalletAccess =
      isValidatedPasskeyOnlyWorkerSession && !activeSessionCapabilities.isPureWorkerCanonical;
    const showWalletIdentity =
      !sessionIdentityUnavailable &&
      (activeSessionCapabilities.isRegistryCanonical ||
        (activeSessionCapabilities.profileValid && activeSessionCapabilities.usesWalletIdentity) ||
        !hasConcreteActiveSession);
    const activeChain = this.props.wagmiNetwork || this.props.network || this.getTargetNetwork();
    const showTestnetOnly = (showWalletIdentity || showAdvancedWalletAccess) && !!activeChain?.testnet;
    const activeSessionNetworkChainId =
      activeSessionCapabilities.showNetworkControls && activeSessionCapabilities.chainId
        ? activeSessionCapabilities.chainId
        : null;

    return LoginModalDisplayBody({
      account: this.props.account,
      activeSessionConfig,
      activeSessionNetworkChainId,
      activeSessionSlug,
      handleLogout: this.handleLogout,
      handlePasskeyWalletCreate: this.handlePasskeyWalletCreate,
      handlePasskeyWalletSignIn: this.handlePasskeyWalletSignIn,
      handlePasskeyWalletCancel: this.handlePasskeyWalletCancel,
      handleLoginFileChosen: this.handleLoginFileChosen,
      handleLoginFilePassword: this.handleLoginFilePassword,
      handleLoginFileCreate: this.handleLoginFileCreate,
      handleLoginFileBack: this.handleLoginFileBack,
      // Left out where the selected session turned the offer off; with none selected the site alone decides.
      handleGoogleSignIn: googleSignInOffered(
        allSessionsHome ? undefined : activeSessionConfig,
        googleSwitchKey ? { keepsChoice: this.state.googleSwitchSession === googleSwitchKey } : null,
      )
        ? this.handleGoogleSignIn
        : undefined,
      handleGoogleFileDownload:
        googleClientId() && readGoogleKeptAccount(this.props.account) ? this.handleGoogleFileDownload : undefined,
      loginFileSavedName: this.state.loginFileSavedName,
      loginFileProtectedName: this.state.loginFileProtected?.name || '',
      loginComplete: this.props.loginComplete,
      loginInProgress: this.props.loginInProgress,
      network: this.props.network,
      closeAccountDialog: this.closeLoginModal,
      openBookmarks: () => {
        this.closeLoginModal();
        if (typeof window !== 'undefined') {
          window.location.href = buildBookmarksRoutePath();
        }
      },
      openCryptoModal: this.openCryptoModal,
      passkeyWalletStatusMessage: this.state.passkeyWalletStatusMessage,
      passkeyWalletStatusTone: this.state.passkeyWalletStatusTone,
      passkeyWalletStatusHelp: this.state.passkeyWalletStatusHelp,
      passkeyMode: this.state.passkeyMode,
      provider: this.props.provider,
      renderAgentHandoffPanel: this.renderAgentHandoffPanel,
      renderAgentTokenLoginPanel: this.renderAgentTokenLoginPanel,
      sessionIdentityUnavailable,
      showAdvancedWalletAccess,
      showTestnetOnly,
      showWalletIdentity,
      signInMethod: this.state.signInMethod,
      // Back to the cards remembers the view it left, whose card then takes the focus.
      onSignInMethod: (signInMethod) =>
        this.setStateIfMounted({
          signInMethod,
          signInMethodLeft: signInMethod ? '' : this.state.signInMethod,
          // What Google's window said belongs to the Google card: it does not follow into another way in.
          ...(isGoogleStatus(this.state.passkeyWalletStatusMessage)
            ? { passkeyWalletStatusMessage: '', passkeyWalletStatusTone: '', passkeyWalletStatusHelp: '' }
            : {}),
        }),
      signInMethodLeft: this.state.signInMethodLeft,
      googleEmail: readGoogleKeptAccount(this.props.account)?.email || '',
    });
  };

  render() {
    const modalTitle =
      !this.props.loginComplete && !this.props.loginInProgress
        ? tr('LOGIN')
        : this.props.loginInProgress || this.props.loginComplete
          ? tr('ACCOUNT')
          : tr('CONNECT');
    // A private session can reload as soon as sign-in finishes. Don't start loading
    // the profile and agent panels for a dialog already on its way out.
    const confirming = this.props.loginComplete && (this.shouldCloseAfterSignIn() || this.state.firstModalAfterLogin);
    const modalContent = confirming ? (
      <CardBody className="text-center" role="status">
        {tr('You’re signed in as {account}.', { account: shortSessionAddress(this.props.account) })}
      </CardBody>
    ) : (
      this.getModalDisplay()
    );
    const settingsFooterContent = this.props.loginComplete && !confirming ? this.getSettingsDisplay() : null;
    const preLoginFooterContent =
      !this.props.loginComplete && !this.props.loginInProgress ? this.getPreLoginSettingsDisplay() : null;

    return (
      <div>
        <Modal
          isOpen={this.props.loginModalToggled}
          modalClassName="modal-login"
          className={styles.web3ModalDialog}
          contentClassName={styles.web3ModalContent}
          centered
          toggle={this.closeLoginModal}
          backdrop="static"
        >
          <Card id={styles.loginModalCard}>
            <CardHeader>
              <div className={styles.Web3SettingsModalTitle}>{modalTitle}</div>
              <button aria-label={tr('Close')} className="close" type="button" onClick={this.closeLoginModal}>
                <FontAwesomeIcon id={styles.closeModalIcon} icon={faWindowClose} />
              </button>
            </CardHeader>
            {modalContent}
            {settingsFooterContent && (
              <>
                <div className={styles.Web3SettingsModalSubtitle}>{tr('SETTINGS')}</div>
                <CardFooter className="text-center" id={styles.settingsFooter}>
                  {settingsFooterContent}
                </CardFooter>
              </>
            )}
            {preLoginFooterContent && (
              <CardFooter className="text-center" id={styles.preLoginFooter}>
                {preLoginFooterContent}
              </CardFooter>
            )}
          </Card>
        </Modal>
      </div>
    );
  }
}

const mapStateToProps = (state: RootState) => ({
  provider: state.profile.provider,
  network: state.profile.network,
  account: state.profile.account,
  loginModalToggled: state.sessionState.loginModalToggled,
  loginModalFocus: state.sessionState.loginModalFocus,
  loginInProgress: state.sessionState.loginInProgress,
  loginComplete: state.sessionState.loginComplete,
  focusedTab: state.sessionState.focusedTab,
  activeSessionSlug: state.sessionState.activeSessionSlug,
  primarySessionSlug: state.sessionState.primarySessionSlug,
  primarySessionExplicit: state.sessionState.primarySessionExplicit,
  selectedSessionScope: state.sessionState.selectedSessionScope,
  selectedSessionSlugs: state.sessionState.selectedSessionSlugs,
  tooltipsEnabled: state.sessionState.tooltipsEnabled,
});

const LoginAndSettingsModalWithWagmiHooks = Object.assign(WagmiHooksHOC(LoginAndSettingsModal), {
  displayName: 'LoginAndSettingsModal',
});

export default connect(mapStateToProps, {
  changeAccount,
  toggleLoginModal,
  updateLoginInfo,
  toggleTooltips,
  changeFocusedTab,
  changeActiveSessionSlug,
  updateGlobalSessionSelection,
})(LoginAndSettingsModalWithWagmiHooks);
