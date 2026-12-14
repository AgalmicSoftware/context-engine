import { contractViewerFixture } from './wizardRenderFixtures.testUtils';
import type {
  MockSelectorProps,
  MockCreateGroupProps,
  MockWizardProps,
  MockDraftOverrides,
  MockTooltipAction,
} from './wizardRenderFixtures.testUtils';
import {
  fetchRuntime,
  presentFixture,
  fixtureString,
  fixtureRecord,
  partialEthers,
  type FetchFixture,
  type WalletRequest,
} from '../../utilities/web3/web3.testUtils';
// SessionWizard deploy render coverage owns worker deploy, post-deploy sync, and Lit provisioning.
import fs from 'fs';
import React from 'react';
import { ethers } from 'ethers';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import {
  getContractViewerCardTestId,
  getContractViewerSourceTestId,
  getSessionWizardContractModalTriggerTestId,
  getSessionWizardContractTooltipTestId,
  WIZARD_CONTRACT_MODAL_TESTID,
} from '../DocsPage/contractMetadata.js';
import { buildContractViewerContracts } from '../DocsPage/contractViewerUtils.js';
import { buildSbtDetailPath } from '../../utilities/sbt/sbtDetailPath.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';

const mockRegisterSessionOnChain: jest.MockedFunction<
  typeof import('../../utilities/web3/sessionRegistry').registerSessionOnChain
> = jest.fn();
const mockFetchSessionFromRegistry: jest.MockedFunction<
  typeof import('../../utilities/web3/sessionRegistry').fetchSessionFromRegistry
> = jest.fn();
const mockUpsertSessionRegistryCache: jest.MockedFunction<
  typeof import('../../utilities/web3/sessionRegistry').upsertSessionRegistryCache
> = jest.fn();
const mockSessionExists: jest.MockedFunction<(sessionId: string) => Promise<boolean>> = jest.fn(async () => false);
const mockCreateSBT: jest.MockedFunction<(typeof import('../../utilities/web3/chainGateway'))['default']['createSBT']> =
  jest.fn();
const mockFinalizeDeferredCreateSbtDraftUpload: jest.MockedFunction<
  typeof import('../SBTs/CreateSBTGroup').finalizeDeferredCreateSbtDraftUpload
> = jest.fn();
const mockDownloadDataFromArweave: jest.MockedFunction<
  (typeof import('../../utilities/arweave/arweaveClient'))['arweaveClient']['downloadDataFromArweave']
> = jest.fn();
const mockDecryptWithPassword: jest.MockedFunction<
  (typeof import('../../utilities/crypto/cryptography'))['cryptoUtils']['decryptWithPassword']
> = jest.fn();
const mockPendingSbtAddress = ethers.utils.getAddress('0x5fbdb2315678afecb367f032d93f642f64180aa3');
const mockSecondPendingSbtAddress = ethers.utils.getAddress('0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512');
const mockReplacementSbtAddress = ethers.utils.getAddress('0x8ba1f109551bd432803012645ac136ddd64dba72');
const mockTestAdminAddress = '0x00000000000000000000000000000000000000aa';
const TEST_ADMIN_ADDRESS = mockTestAdminAddress;
const ORIGINAL_PUBLIC_URL = process.env.PUBLIC_URL;
const mockSelectorSourceFactory = '0x538A48BC439A36D2A86e63114DCD9c429d2ddEcA';
const mockSelectorSourceStartBlock = 30297069;
let mockPersistedPublicWorkerConfig: Record<string, unknown> | null = null;
const maybeHandlePublicWorkerVerificationRequest = (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
  const normalizedUrl = String(url);
  if (normalizedUrl.endsWith('/admin/set-config')) {
    mockPersistedPublicWorkerConfig = JSON.parse(String(init.body || '{}')).config;
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  }
  if (normalizedUrl.includes('/session-config')) {
    const { litCredentials: _privateLitDescriptor, ...publicConfig } = mockPersistedPublicWorkerConfig || {};
    if (publicConfig.ai) publicConfig.ai = { models: fixtureRecord(publicConfig.ai).models };
    return { ok: true, status: 200, json: async () => ({ config: publicConfig }) };
  }
  return null;
};
const buildMockSponsoredBundleEnvelope = () =>
  JSON.stringify({
    type: 'contextengine-sponsored-bundle',
    version: 1,
    cipher: 'password-aes-gcm',
    encryptedData: 'encrypted-base64',
  });
const buildMockSponsoredBundle = () => ({
  openaiKey: 'sponsored-openai',
  arweaveJwk: '{"kty":"RSA","n":"sponsored"}',
  litAccountApiKey: 'sponsored-lit-account-key',
  faucetGrantToken: 'sponsored-faucet-grant',
  deployGrantToken: 'sponsored-deploy-grant',
  meta: {
    label: 'Launch Week',
    createdAt: '2099-03-20T12:00:00.000Z',
    createdBy: '0xadmin',
    expiresAt: '2099-03-21T12:00:00.000Z',
    sourceSessionSlug: 'source-session',
    sourceWorkerUrl: 'https://source-worker.example.test',
  },
});
const buildMockPendingSbtDraft = ({
  predictedAddress = mockPendingSbtAddress,
  displayName = 'Pending SBT',
  contractName = displayName,
  symbol = 'CE-SBT-PEND',
  create2Salt = 'test/pending',
  tokenURI = 'ar://pending',
  metadataPreview = {},
  authoringPayload = { sbtName: displayName, _sessionSlug: 'general' },
  passwordList = ['claim-code-1'],
  groupPassword = 'shared-secret',
  usesInviteCodes = false,
  deployed = false,
}: MockDraftOverrides = {}) => ({
  id: `pending-${predictedAddress.toLowerCase()}`,
  predictedAddress,
  displayName,
  contractName,
  symbol,
  create2Salt,
  limitedNumber: 0,
  adminAddress: '0xCreator',
  mintingEndTimeUnix: 0,
  hasPasswordMintOnChain: false,
  burnAuthEnum: 0,
  hashedPasswords: [],
  tokenURI,
  metadataUploadStatus: 'ready',
  finalGroupPasswordHash: '0x0000000000000000000000000000000000000000000000000000000000000000',
  createOptions: { useConfiguredDeterministic: true, initializeGroupPasswordHash: false },
  metadataPreview,
  authoringPayload,
  passwordList,
  groupPassword,
  usesInviteCodes,
  deployed,
});
let mockCreateSbtDraftQueue: ReturnType<typeof buildMockPendingSbtDraft>[] = [];

jest.mock('../SBTs/SBTSelector', () => (props: MockSelectorProps) => {
  const selectedEntries = Array.isArray(props.selectedSBTs) ? props.selectedSBTs : [];
  return (
    <div
      data-testid="mock-wizard-sbt-selector"
      data-selector-id={props.id || ''}
      data-session-slug={props.sessionSlug || ''}
      data-session-config-slug={props.sessionConfig?.slug || ''}
      data-session-config-start={props.sessionConfig?.blockLimits?.start ?? ''}
      data-session-config-factory={props.sessionConfig?.contracts?.sbtFactory?.address || ''}
      data-chain-id={props.chainId ?? ''}
      data-selected-addresses={selectedEntries
        .map((entry) => (typeof entry === 'string' ? entry : entry?.address || entry?.sbtAddress || ''))
        .filter(Boolean)
        .join(',')}
    >
      <button
        type="button"
        onClick={() =>
          props.onAddSBT?.({
            address: mockReplacementSbtAddress,
            name: 'Replacement SBT',
          })
        }
      >
        {`Mock add ${props.id || 'selector'} SBT`}
      </button>
      {selectedEntries.map((entry) => {
        const address = typeof entry === 'string' ? entry : entry?.address || entry?.sbtAddress || '';
        if (!address) return null;
        return (
          <button key={address} type="button" onClick={() => props.onRemoveSBT?.(address)}>
            {`Mock remove ${address} from ${props.id || 'selector'}`}
          </button>
        );
      })}
    </div>
  );
});
jest.mock('../SBTs/CreateSBTGroup', () => ({
  __esModule: true,
  default: (props: MockCreateGroupProps) => (
    <div
      data-testid="mock-create-sbt-group"
      data-session-slug={props.sessionSlug || ''}
      data-session-config-slug={props.sessionConfigOverride?.slug || ''}
      data-arweave-jwk={props.arweaveJwkOverride || ''}
    >
      <button
        type="button"
        onClick={() => {
          const nextDraft = mockCreateSbtDraftQueue.length
            ? mockCreateSbtDraftQueue.shift()
            : buildMockPendingSbtDraft();
          props.onSaveDraft?.(JSON.parse(JSON.stringify(nextDraft)));
        }}
      >
        Save pending SBT
      </button>
    </div>
  ),
  finalizeDeferredCreateSbtDraftUpload: (...args: Parameters<typeof mockFinalizeDeferredCreateSbtDraftUpload>) =>
    mockFinalizeDeferredCreateSbtDraftUpload(...args),
}));
jest.mock('../Gates/GateMultiSelectLock', () => () => <div data-testid="mock-wizard-gate-lock" />);
jest.mock('../Shared/Json/JsonControls', () => ({
  JsonToggleButton: () => null,
  JsonPanel: () => null,
  JsonButtonRow: () => null,
}));
jest.mock('../DocsPage/contractViewerUtils.js', () => ({
  buildContractViewerContracts: jest.fn(),
}));

jest.mock('../../utilities/crypto/litProtocol.js', () => ({
  buildSbtAccessControlConditions: jest.fn(() => []),
  createLitHooks: jest.fn(() => ({ saveKey: jest.fn(), getKey: jest.fn(), litNetwork: 'chipotle' })),
  resolveLitChain: jest.fn(() => 'baseSepolia'),
  getGlobalLitHooks: jest.fn(() => null),
  setGlobalLitHooks: jest.fn(),
}));

jest.mock('../../utilities/crypto/cryptography.js', () => ({
  cryptoUtils: {
    _getProvider: jest.fn(() => ({})),
    decryptWithPassword: (...args: Parameters<typeof mockDecryptWithPassword>) => mockDecryptWithPassword(...args),
  },
}));

jest.mock('../../utilities/arweave/arweaveClient.js', () => ({
  arweaveClient: {
    uploadDataToArweave: jest.fn(),
    downloadDataFromArweave: (...args: Parameters<typeof mockDownloadDataFromArweave>) =>
      mockDownloadDataFromArweave(...args),
    buildArweaveGatewayUrl: jest.fn((txId) => `https://arweave.example.test/${txId}`),
  },
}));

jest.mock('../../utilities/session/resourceKeys.js', () => ({
  getEffectiveArweaveKey: jest.fn(() => ''),
}));

jest.mock('../../utilities/web3/sessionRegistry.js', () => ({
  registerSessionOnChain: (...args: Parameters<typeof mockRegisterSessionOnChain>) =>
    mockRegisterSessionOnChain(...args),
  sessionRegistryUtils: {
    normalizeSlug: jest.fn((value = '') =>
      String(value || '')
        .trim()
        .toLowerCase(),
    ),
    formatSessionId: jest.fn((value = '') => String(value || '').trim()),
    normalizeSessionIdHex: jest.fn((value = '') => String(value || '').trim()),
    toRegistrySlug: jest.fn((value = '') => String(value || '').trim()),
    getRegistryContract: jest.fn(() => ({
      sessionExists: (...args: Parameters<typeof mockSessionExists>) => mockSessionExists(...args),
    })),
    fetchSessionFromRegistry: (...args: Parameters<typeof mockFetchSessionFromRegistry>) =>
      mockFetchSessionFromRegistry(...args),
    upsertSessionRegistryCache: (...args: Parameters<typeof mockUpsertSessionRegistryCache>) =>
      mockUpsertSessionRegistryCache(...args),
  },
}));

jest.mock('../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  default: {
    createSBT: (...args: Parameters<typeof mockCreateSBT>) => mockCreateSBT(...args),
    getSbtMetadata: jest.fn(async () => ({})),
  },
  getSessionConfigBySlugOrDefault: jest.fn((slug = '') => {
    const normalized = String(slug || '')
      .trim()
      .toLowerCase();
    if (normalized && normalized !== 'general') return null;
    return {
      slug: '',
      sessionName: 'Context Engine',
      networkChainId: 84532,
      contracts: {
        sbtFactory: {
          address: mockSelectorSourceFactory,
          chainId: 84532,
        },
      },
      blockLimits: {
        start: mockSelectorSourceStartBlock,
        end: null,
      },
    };
  }),
  getDemoSessionConfigBySlug: jest.fn((slug = '') => {
    const normalized = String(slug || '')
      .trim()
      .toLowerCase();
    if (normalized && normalized !== 'general') return null;
    return {
      slug: '',
      sessionName: 'Context Engine',
      networkChainId: 84532,
      contracts: {
        sbtFactory: {
          address: mockSelectorSourceFactory,
          chainId: 84532,
        },
      },
      blockLimits: {
        start: mockSelectorSourceStartBlock,
        end: null,
      },
    };
  }),
}));

jest.mock('../../utilities/worker/workerAuth.js', () => ({
  buildSiweMessage: jest.fn(() => 'siwe-message'),
  buildSignedBootstrapAdminAuth: jest.fn(async ({ slug }) => ({
    address: mockTestAdminAddress,
    message: 'bootstrap-siwe-message',
    signature: '0xbootstrap-admin-auth',
    sessionSlug: slug,
  })),
  buildSignedAdminActionAuth: jest.fn(async ({ action, slug, body }) => ({
    address: mockTestAdminAddress,
    signature: '0xadmin-action-signature',
    action,
    slug,
    bodyHash: '0xadmin-body-hash',
    nonce: 'wizard-admin-nonce',
    audience: 'http://localhost',
    expiration: 4102444800,
    __body: body,
  })),
  normalizeWorkerUrl: jest.fn((value = '') => String(value || '').trim()),
}));

jest.mock('../../utilities/web3/rpcReadCache.js', () => ({
  wrapEthersJsonRpcSend: jest.fn((provider) => provider),
}));

jest.mock('../../variables/appConfig.js', () => {
  const actual = jest.requireActual<typeof import('../../variables/appConfig')>('../../variables/appConfig.js');
  return { ...actual };
});

import SessionWizard, {
  buildPublishedPendingSbtLinks,
  getSessionWizardPublishProgressPercent,
  REQUIRED_SESSION_SLUG_ERROR,
  RESERVED_SESSION_SLUG_ERROR,
  deploySessionWizardPendingSbtDraft,
  finalizeSessionWizardPendingSbtDraft,
  persistSessionWizardSbtRecoveryCodes,
  promotePendingSbtSelectionsAfterDeploy,
  resolveSessionWizardSelectorSourceConfig,
  resolveSessionWizardWorkerBaseUrl,
} from './SessionWizard';
import { resolveSessionWizardChipotleHookConfig } from './sessionWizardWorkerSecretSupport';

const renderSessionWizard = (props: MockWizardProps = {}) =>
  render(<SessionWizard network={{ id: 84532 }} {...props} />);
const createTooltipStore = (tooltipsEnabled = true) =>
  createStore((state = { sessionState: { tooltipsEnabled } }, action: MockTooltipAction) => {
    if (action.type === 'SET_TOOLTIPS') {
      return {
        sessionState: {
          tooltipsEnabled: action.payload,
        },
      };
    }
    return state;
  });
const renderSessionWizardWithTooltipStore = ({
  tooltipsEnabled = true,
  props = {},
}: { tooltipsEnabled?: boolean; props?: MockWizardProps } = {}) => {
  const store = createTooltipStore(tooltipsEnabled);
  const view = render(
    <Provider store={store}>
      <SessionWizard network={{ id: 84532 }} {...props} />
    </Provider>,
  );
  return { store, ...view };
};
const renderLoggedInSessionWizard = (props: MockWizardProps = {}) =>
  renderSessionWizard({
    account: TEST_ADMIN_ADDRESS,
    loginComplete: true,
    toggleLoginModal: jest.fn(),
    ...props,
  });
const getWizardResourceCard = (resourceKey: string) =>
  screen
    .getAllByTestId(E2E_TESTIDS.WIZARD_RESOURCE_CARD)
    .find((card) => card.getAttribute('data-ce-resource-key') === resourceKey);
const seedDecentralizedProfile = ({ usesLit = false } = {}) => {
  const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
  if (usesLit) {
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.encryption = { mode: 'lit' };
    profile.results.visibility = 'participant_aggregate';
  }
  const cached = JSON.parse(sessionStorage.getItem('ce:sessionWizardDraft:v1') || '{}');
  sessionStorage.setItem(
    'ce:sessionWizardDraft:v1',
    JSON.stringify({
      ...cached,
      draft: {
        ...(cached.draft || {}),
        sessionModeProfile: profile,
        storageProfile: { backend: 'arweave' },
      },
    }),
  );
};
// Every setup section but Basics starts closed behind its More button.
const openSetupSection = (key: string) => {
  const toggle = screen.queryByTestId(`ce-setup-more-${key}`);
  if (!toggle || toggle.getAttribute('aria-expanded') === 'true') return;
  fireEvent.click(toggle);
};
// The registry network moved from the header into Hosting's More (on-chain profiles).
const selectRegistryNetwork = (chainId: string | number) => {
  openSetupSection('hosting');
  fireEvent.change(presentFixture(document.getElementById('ce-setup-chain')), { target: { value: String(chainId) } });
};
const setCloudflareApiToken = (value: string) => {
  fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_CLOUDFLARE_API_TOKEN), { target: { value } });
};

describe('SessionWizard deploy render validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateSbtDraftQueue = [];
    mockCreateSBT.mockReset();
    mockFinalizeDeferredCreateSbtDraftUpload.mockReset();
    mockDownloadDataFromArweave.mockReset();
    mockDecryptWithPassword.mockReset();
    mockDownloadDataFromArweave.mockResolvedValue(buildMockSponsoredBundleEnvelope());
    mockDecryptWithPassword.mockResolvedValue(buildMockSponsoredBundle());
    if (typeof ORIGINAL_PUBLIC_URL === 'undefined') {
      delete process.env.PUBLIC_URL;
    } else {
      process.env.PUBLIC_URL = ORIGINAL_PUBLIC_URL;
    }
    window.history.replaceState({}, '', '/');
    localStorage.clear();
    sessionStorage.clear();
    mockPersistedPublicWorkerConfig = null;
    jest
      .mocked(contractViewerFixture(buildContractViewerContracts))
      .mockImplementation(({ sessionContracts = {} } = {}) =>
        Object.keys(presentFixture(sessionContracts)).map((contractKey) => ({
          key: contractKey,
          name:
            contractKey === 'surveys'
              ? 'Questions and Surveys'
              : contractKey === 'sbtFactory'
                ? 'SBT Factory'
                : contractKey === 'sessionRegistry'
                  ? 'Session Registry'
                  : contractKey,
          explainer: `Explainer for ${contractKey}`,
          sourceFile:
            contractKey === 'surveys'
              ? 'Surveys.sol'
              : contractKey === 'sbtFactory'
                ? 'SBTFactory.sol'
                : contractKey === 'sessionRegistry'
                  ? 'SessionRegistry.sol'
                  : 'Contract.sol',
          source: `contract ${contractKey} {}`,
          addresses: presentFixture(sessionContracts)[contractKey]?.address
            ? [
                {
                  address: presentFixture(presentFixture(sessionContracts)[contractKey].address),
                  id: presentFixture(sessionContracts)[contractKey].chainId || 84532,
                  testnet: true,
                  explorerUrl: `https://example.example.test/${contractKey}`,
                },
              ]
            : [],
        })),
      );
  });

  it('excludes cached legacy Lit payer secrets from deploy payloads', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        getAddress: jest.fn().mockResolvedValue(TEST_ADMIN_ADDRESS),
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
    const verifyMessageSpy = jest.spyOn(ethers.utils, 'verifyMessage').mockReturnValue(TEST_ADMIN_ADDRESS);
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({
        workerSecretsEnabled: true,
        workerSecrets: {
          litPayerPrivateKey: '0x59c6995e998f97a5a0044976f84ce7de5d9d7f17b2f6a6a5f76f8864c8ad88f5',
          litPayerAddress: '0x3AC823CA9AcDA550244C6fF4927b5e1478E70Ff7',
        },
        provisionedSponsoredContext: {
          sessionSlug: 'hidden-lit-session',
          workerUrl: 'https://deployed.example.test',
          fields: {
            sponsored_lit: '1',
          },
        },
      }),
    );
    seedDecentralizedProfile();

    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      const publicVerificationResponse = maybeHandlePublicWorkerVerificationRequest(normalizedUrl, init);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/account')) {
        return { ok: true, json: async () => ({ accountId: 'cf-account-1', accountName: 'Test Account' }) };
      }
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      renderSessionWizard({
        account: TEST_ADMIN_ADDRESS,
        toggleLoginModal: jest.fn(),
      });

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Hidden Lit Deploy Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/hidden-lit-deploy-session',
      );

      openSetupSection('hosting');

      setCloudflareApiToken('cf-test-token');

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-latest' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"abc"}' },
      });

      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_SECRET_LIT_ACCOUNT_API_KEY)).not.toBeInTheDocument();
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_SECRET_LIT_API_BASE)).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      let deployCall: Parameters<FetchFixture> | undefined;
      await waitFor(
        () => {
          deployCall = jest.mocked(fetchRuntime.fetch).mock.calls.find(([url]) => String(url).endsWith('/deploy'));
          expect(deployCall).toBeTruthy();
        },
        { timeout: 8000 },
      );

      const deployPayload = JSON.parse(
        fixtureString(presentFixture(presentFixture<Parameters<FetchFixture>>(deployCall)[1]).body),
      );
      expect(deployPayload.secrets).toEqual(
        expect.objectContaining({
          openaiKey: 'sk-latest',
          arweaveJwk: '{"kty":"RSA","n":"abc"}',
        }),
      );
      expect(deployPayload.secrets.litPayerPrivateKey).toBeUndefined();
      expect(deployPayload.secrets.litPayerAddress).toBeUndefined();

      await waitFor(
        () => {
          const cached = JSON.parse(sessionStorage.getItem('ce:sessionWizardDraft:v1') || '{}');
          expect(cached.provisionedSponsoredContext?.fields?.sponsored_lit).toBe('0');
        },
        { timeout: 8000 },
      );
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      web3ProviderSpy.mockRestore();
      verifyMessageSpy.mockRestore();
    }
  });

  it('sends the latest worker secret snapshot in the deploy payload', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        getAddress: jest.fn().mockResolvedValue(TEST_ADMIN_ADDRESS),
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
    const verifyMessageSpy = jest.spyOn(ethers.utils, 'verifyMessage').mockReturnValue(TEST_ADMIN_ADDRESS);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      const publicVerificationResponse = maybeHandlePublicWorkerVerificationRequest(normalizedUrl, init);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/account')) {
        return { ok: true, json: async () => ({ accountId: 'cf-account-1', accountName: 'Test Account' }) };
      }
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      seedDecentralizedProfile({ usesLit: true });
      renderSessionWizard({
        account: TEST_ADMIN_ADDRESS,
        toggleLoginModal: jest.fn(),
      });
      selectRegistryNetwork(84532);

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Timing Regression Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/timing-regression-session',
      );

      openSetupSection('hosting');

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_WORKER_NAME)).toHaveTextContent('timing-regression-session');
        },
        { timeout: 8000 },
      );
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_WORKER_URL)).toHaveValue('https://deploy-helper.example.test');
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_EMBEDDED_DEPLOY_HELPER_ENABLED)).toBeChecked();

      setCloudflareApiToken('cf-test-token');
      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_CLOUDFLARE_API_TOKEN)).toHaveValue('cf-test-token');
        },
        { timeout: 8000 },
      );
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-older' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-latest' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '  {"kty":"RSA","n":"abc"}  ' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_LIT_ACCOUNT_API_KEY), {
        target: { value: ' account-secret ' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      let deployCall: Parameters<FetchFixture> | undefined;
      await waitFor(
        () => {
          deployCall = jest.mocked(fetchRuntime.fetch).mock.calls.find(([url]) => String(url).endsWith('/deploy'));
          if (!deployCall) {
            const deployStatus = screen.queryByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)?.textContent || '<none>';
            throw new Error(`Deploy call not found. Status: ${deployStatus}`);
          }
        },
        { timeout: 8000 },
      );

      const deployPayload = JSON.parse(
        fixtureString(presentFixture(presentFixture<Parameters<FetchFixture>>(deployCall)[1]).body),
      );
      expect(deployPayload.embeddedDeployHelperEnabled).toBe(true);
      expect(deployPayload.secrets).toEqual(
        expect.objectContaining({
          openaiKey: 'sk-latest',
          arweaveJwk: '{"kty":"RSA","n":"abc"}',
          litAccountApiKey: 'account-secret',
        }),
      );

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent('Worker deployed.');
        },
        { timeout: 8000 },
      );
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_WORKER_URL)).toHaveValue('https://deployed.example.test');

      expect(workerAuth.buildSignedAdminActionAuth).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'set-secrets',
          body: expect.objectContaining({
            secrets: expect.objectContaining({
              openaiKey: 'sk-latest',
              arweaveJwk: '{"kty":"RSA","n":"abc"}',
              litAccountApiKey: 'account-secret',
            }),
          }),
        }),
      );
      const secretsSyncCall = jest
        .mocked(fetchRuntime.fetch)
        .mock.calls.find(([url]) => String(url).endsWith('/admin/set-secrets'));
      const secretsSyncPayload = JSON.parse(fixtureString(presentFixture(presentFixture(secretsSyncCall)[1]).body));
      expect(secretsSyncPayload.secrets).toEqual(
        expect.objectContaining({
          openaiKey: 'sk-latest',
          arweaveJwk: '{"kty":"RSA","n":"abc"}',
          litAccountApiKey: 'account-secret',
        }),
      );

      await waitFor(
        () => {
          const cachedRaw = sessionStorage.getItem('ce:sessionWizardDraft:v1') || '{}';
          expect(JSON.parse(cachedRaw)).toEqual(
            expect.objectContaining({
              provisionedSponsoredContext: expect.objectContaining({
                workerUrl: 'https://deployed.example.test',
                fields: expect.objectContaining({
                  sponsored_lit: '1',
                }),
              }),
            }),
          );
        },
        { timeout: 8000 },
      );
      expect(jest.mocked(fetchRuntime.fetch).mock.calls.some(([url]) => String(url).endsWith('/account'))).toBe(false);
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      web3ProviderSpy.mockRestore();
      verifyMessageSpy.mockRestore();
    }
  });

  it('rejects stale partial Lit runtime instead of auto-provisioning with cached secrets', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        getAddress: jest.fn().mockResolvedValue(TEST_ADMIN_ADDRESS),
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
    const verifyMessageSpy = jest.spyOn(ethers.utils, 'verifyMessage').mockReturnValue(TEST_ADMIN_ADDRESS);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      const publicVerificationResponse = maybeHandlePublicWorkerVerificationRequest(normalizedUrl, init);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      if (normalizedUrl.endsWith('/admin/lit-chipotle-provision')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            litActionCid: 'QmZPKjGtD4qLZhr17juP8XgUKV1A34Y9GtUUpeJNJ7f2vL',
            litAuthorizationVersion: 'worker-signed-v1',
            litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
            litGroupId: '7',
          }),
        };
      }
      if (normalizedUrl.endsWith('/admin/set-config')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      sessionStorage.setItem(
        'ce:sessionWizardDraft:v1',
        JSON.stringify({
          workerSecretsEnabled: true,
          workerSecrets: {
            litApiBase: 'https://api2.chipotle.litprotocol.com',
            litGroupId: 'ce-session-content-prod',
            litPkpId: '0x1e5ed88b177bde881bb5e68b338c26c675e8f142',
            litUsageApiKey: 'lit-usage-key',
          },
        }),
      );
      seedDecentralizedProfile({ usesLit: true });
      renderSessionWizard({
        account: TEST_ADMIN_ADDRESS,
        toggleLoginModal: jest.fn(),
      });
      selectRegistryNetwork(84532);

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Chipotle Provision Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/chipotle-provision-session',
      );

      openSetupSection('hosting');

      setCloudflareApiToken('cf-test-token');

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-latest' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"abc"}' },
      });
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
            'Missing required secrets before deploy: Lit API key or complete Lit runtime credentials',
          );
        },
        { timeout: 8000 },
      );
      expect(jest.mocked(fetchRuntime.fetch).mock.calls.some(([url]) => String(url).endsWith('/deploy'))).toBe(false);
      expect(
        jest
          .mocked(fetchRuntime.fetch)
          .mock.calls.some(([url]) => String(url).endsWith('/admin/lit-chipotle-provision')),
      ).toBe(false);
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      web3ProviderSpy.mockRestore();
      verifyMessageSpy.mockRestore();
    }
  });

  it('auto-bootstraps Lit runtime from the Lit API key and ignores stale hidden runtime fields', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const litProtocol = require('../../utilities/crypto/litProtocol.js') as jest.Mocked<
      typeof import('../../utilities/crypto/litProtocol')
    >;
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    litProtocol.createLitHooks.mockClear();
    const web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        getAddress: jest.fn().mockResolvedValue(TEST_ADMIN_ADDRESS),
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
    const verifyMessageSpy = jest.spyOn(ethers.utils, 'verifyMessage').mockReturnValue(TEST_ADMIN_ADDRESS);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      const publicVerificationResponse = maybeHandlePublicWorkerVerificationRequest(normalizedUrl, init);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      if (normalizedUrl.endsWith('/admin/lit-chipotle-bootstrap-session')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            apiBase: 'https://api2.chipotle.litprotocol.com',
            litActionCid: 'QmBootstrapAction123',
            litAuthorizationVersion: 'worker-signed-v1',
            litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
            litGroupId: '7',
            litPkpId: '0x1e5ed88b177bde881bb5e68b338c26c675e8f142',
          }),
        };
      }
      if (normalizedUrl.endsWith('/admin/set-config')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      sessionStorage.setItem(
        'ce:sessionWizardDraft:v1',
        JSON.stringify({
          workerSecretsEnabled: true,
          workerSecrets: {
            litApiBase: 'https://stale-chipotle.example.test',
            litGroupId: 'stale-group',
            litPkpId: 'stale-pkp',
            litActionCid: 'stale-cid',
            litAuthorizationVersion: 'worker-signed-v1',
            litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
            litUsageApiKey: 'stale-usage-key',
          },
        }),
      );
      seedDecentralizedProfile({ usesLit: true });
      renderSessionWizard({
        account: TEST_ADMIN_ADDRESS,
        toggleLoginModal: jest.fn(),
      });
      selectRegistryNetwork(84532);

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Chipotle Bootstrap Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/chipotle-bootstrap-session',
      );

      openSetupSection('hosting');

      setCloudflareApiToken('cf-test-token');

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-latest' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"abc"}' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_LIT_ACCOUNT_API_KEY), {
        target: { value: 'lit-account-key' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
            'Lit bootstrap note: Lit session account auto-created.',
          );
        },
        { timeout: 8000 },
      );

      const deployCall = jest.mocked(fetchRuntime.fetch).mock.calls.find(([url]) => String(url).endsWith('/deploy'));
      const deployPayload = JSON.parse(
        fixtureString(presentFixture(presentFixture<Parameters<FetchFixture>>(deployCall)[1]).body),
      );
      expect(deployPayload.secrets).toEqual(
        expect.objectContaining({
          litAccountApiKey: 'lit-account-key',
        }),
      );
      expect(deployPayload.secrets.litUsageApiKey).toBeUndefined();
      expect(deployPayload.secrets.litApiBase).toBeUndefined();

      expect(workerAuth.buildSignedAdminActionAuth).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'lit-chipotle-bootstrap-session',
          body: expect.objectContaining({
            litAccountApiKey: 'lit-account-key',
            sessionName: 'Chipotle Bootstrap Session',
          }),
        }),
      );
      const bootstrapAuthCall = workerAuth.buildSignedAdminActionAuth.mock.calls.find(
        ([arg]) => arg?.action === 'lit-chipotle-bootstrap-session',
      );
      expect(fixtureRecord(presentFixture(presentFixture(bootstrapAuthCall)[0]).body).litApiBase).toBeUndefined();
      expect(fixtureRecord(presentFixture(presentFixture(bootstrapAuthCall)[0]).body).litUsageApiKey).toBeUndefined();
      const bootstrapCall = jest
        .mocked(fetchRuntime.fetch)
        .mock.calls.find(([url]) => String(url).endsWith('/admin/lit-chipotle-bootstrap-session'));
      const bootstrapPayload = JSON.parse(fixtureString(presentFixture(presentFixture(bootstrapCall)[1]).body));
      expect(bootstrapPayload.litAccountApiKey).toBe('lit-account-key');
      expect(bootstrapPayload.litUsageApiKey).toBeUndefined();
      expect(bootstrapPayload.litGroupId).toBeUndefined();
      await waitFor(
        () => {
          expect(litProtocol.createLitHooks).toHaveBeenCalledWith(
            expect.objectContaining({
              chipotle: expect.objectContaining({
                litCredentials: expect.objectContaining({
                  litApiBase: 'https://api2.chipotle.litprotocol.com',
                  litGroupId: '7',
                  litPkpId: '0x1e5ed88b177bde881bb5e68b338c26c675e8f142',
                  litActionCid: 'QmBootstrapAction123',
                  litAuthorizationVersion: 'worker-signed-v1',
                  litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
                }),
              }),
            }),
          );
        },
        { timeout: 8000 },
      );
      expect(
        jest
          .mocked(fetchRuntime.fetch)
          .mock.calls.some(([url]) => String(url).endsWith('/admin/lit-chipotle-provision')),
      ).toBe(false);
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      web3ProviderSpy.mockRestore();
      verifyMessageSpy.mockRestore();
    }
  });

  it('skips browser secret sync when the deploy helper confirms it already wrote worker secrets', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        getAddress: jest.fn().mockResolvedValue(TEST_ADMIN_ADDRESS),
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
    const verifyMessageSpy = jest.spyOn(ethers.utils, 'verifyMessage').mockReturnValue(TEST_ADMIN_ADDRESS);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      const publicVerificationResponse = maybeHandlePublicWorkerVerificationRequest(normalizedUrl, init);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/account')) {
        return { ok: true, json: async () => ({ accountId: 'cf-account-1', accountName: 'Test Account' }) };
      }
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: true,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        throw new Error('browser secret sync should be skipped when helper writes secrets');
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      seedDecentralizedProfile();
      renderSessionWizard({
        account: TEST_ADMIN_ADDRESS,
        toggleLoginModal: jest.fn(),
      });
      selectRegistryNetwork(84532);

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Helper Secret Sync Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/helper-secret-sync-session',
      );

      openSetupSection('hosting');

      setCloudflareApiToken('cf-test-token');
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-latest' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"abc"}' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
            'Secrets sync note: Deploy helper already wrote secrets; skipped browser post-deploy secret sync.',
          );
        },
        { timeout: 8000 },
      );
      expect(jest.mocked(fetchRuntime.fetch).mock.calls.some(([url]) => String(url).endsWith('/account'))).toBe(false);
      expect(
        jest.mocked(fetchRuntime.fetch).mock.calls.some(([url]) => String(url).endsWith('/admin/set-secrets')),
      ).toBe(false);
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      web3ProviderSpy.mockRestore();
      verifyMessageSpy.mockRestore();
    }
  });

  it('backfills the deploy admin address from the connected wallet provider when account props lag behind', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const { cryptoUtils } = require('../../utilities/crypto/cryptography.js') as jest.Mocked<
      typeof import('../../utilities/crypto/cryptography')
    >;
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const originalGetProvider = cryptoUtils._getProvider.getMockImplementation();
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    const providerRequest = jest.fn(async ({ method }: WalletRequest) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') {
        return [TEST_ADMIN_ADDRESS];
      }
      return [];
    });
    cryptoUtils._getProvider.mockImplementation(() => ({
      request: providerRequest,
    }));
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      const publicVerificationResponse = maybeHandlePublicWorkerVerificationRequest(normalizedUrl, init);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/account')) {
        return { ok: true, json: async () => ({ accountId: 'cf-account-1', accountName: 'Test Account' }) };
      }
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true, nonce: 'wizard-admin-nonce' }) };
    });

    try {
      seedDecentralizedProfile();
      renderSessionWizard({
        account: '',
        loginComplete: true,
        toggleLoginModal: jest.fn(),
      });
      selectRegistryNetwork(84532);

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Wallet Race Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent('/session/wallet-race-session');

      openSetupSection('hosting');

      setCloudflareApiToken('cf-test-token');
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-race' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"race"}' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      let deployCall: Parameters<FetchFixture> | undefined;
      await waitFor(
        () => {
          deployCall = jest.mocked(fetchRuntime.fetch).mock.calls.find(([url]) => String(url).endsWith('/deploy'));
          expect(deployCall).toBeTruthy();
        },
        { timeout: 8000 },
      );

      const deployPayload = JSON.parse(
        fixtureString(presentFixture(presentFixture<Parameters<FetchFixture>>(deployCall)[1]).body),
      );
      expect(deployPayload.adminAddress).toBe(TEST_ADMIN_ADDRESS);
      expect(providerRequest.mock.calls.map(([payload]) => payload?.method)).not.toContain('eth_requestAccounts');
      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent('Worker deployed.');
        },
        { timeout: 8000 },
      );
      expect(jest.mocked(fetchRuntime.fetch).mock.calls.some(([url]) => String(url).endsWith('/account'))).toBe(false);
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      cryptoUtils._getProvider.mockImplementation(presentFixture(originalGetProvider));
    }
  });
});
