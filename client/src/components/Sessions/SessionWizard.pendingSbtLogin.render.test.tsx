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
const mockReplacementSbtAddress = ethers.utils.getAddress('0x8ba1f109551bd432803012645ac136ddd64dba72');
const mockTestAdminAddress = '0x00000000000000000000000000000000000000aa';
const TEST_ADMIN_ADDRESS = mockTestAdminAddress;
const ORIGINAL_PUBLIC_URL = process.env.PUBLIC_URL;
const mockSelectorSourceFactory = '0x538A48BC439A36D2A86e63114DCD9c429d2ddEcA';
const mockSelectorSourceStartBlock = 30297069;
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

import SessionWizard from './SessionWizard';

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
const openSetupSection = (key: string) => {
  const toggle = screen.queryByTestId(`ce-setup-more-${key}`);
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
};
// New drafts start Worker-hosted; SBT gates need the on-chain registry path.
const selectRegistryHosting = () => {
  openSetupSection('hosting');
  fireEvent.click(screen.getByRole('radio', { name: 'Decentralized' }));
};
const getGateCreateSbtButton = () =>
  within(presentFixture(document.getElementById('session-wizard-section-encryption'))).getByTestId(
    E2E_TESTIDS.WIZARD_CREATE_SBT,
  );
describe('SessionWizard pending SBT login rendering', () => {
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

  it('prompts for login before opening create-SBT and auto-resumes once the wallet account is available', async () => {
    const toggleLoginModal = jest.fn();
    const view = renderSessionWizard({
      account: '',
      loginComplete: false,
      toggleLoginModal,
    });

    await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
    selectRegistryHosting();
    openSetupSection('access');

    fireEvent.click(getGateCreateSbtButton());

    expect(toggleLoginModal).toHaveBeenNthCalledWith(1, true);
    expect(screen.queryByTestId('mock-create-sbt-group')).not.toBeInTheDocument();

    view.rerender(
      <SessionWizard
        network={{ id: 84532 }}
        account={TEST_ADMIN_ADDRESS}
        loginComplete={true}
        toggleLoginModal={toggleLoginModal}
      />,
    );

    await waitFor(() => {
      expect(toggleLoginModal).toHaveBeenNthCalledWith(2, false);
    });
    expect(await screen.findByTestId('mock-create-sbt-group')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save pending SBT' }));

    expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_PENDING_SBT)).toHaveAttribute(
      'data-ce-sbt-address',
      mockPendingSbtAddress.toLowerCase(),
    );
  });
});
