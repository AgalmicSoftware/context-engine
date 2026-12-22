import { imageRuntime } from './adminFixtures.testUtils';
import type {
  AdminMockTypes,
  AdminRenderOptions,
  AdminConfigFixture,
  AdminConfigOverrides,
  Web3ProviderSpy,
  ReadProviderMock,
} from './adminFixtures.testUtils';
import {
  fetchRuntime,
  partialEthers,
  presentFixture,
  fixtureRecord,
  fixtureString,
  type FetchFixture,
  type ResponseFixture,
} from '../../utilities/web3/web3.testUtils';
import { readCacheFixture, cacheFixtureArray, cacheFixtureObject } from '../../utilities/survey/survey.testUtils';
/** @file AdminPage.render.test.tsx */
import React, { act } from 'react';
import { ethers } from 'ethers';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';
import styles from './AdminPage.module.scss';
import type { RegistryCache } from '../../utilities/web3/contractScripts.types';

const ADMIN_ADDRESS = '0x00000000000000000000000000000000000000aa';
const SESSION_REGISTRY_CACHE_UPDATED_EVENT = 'ce:session-registry-cache-updated';
const AGENT_SESSION_WRAPPED_CAPABILITY = {
  version: 1,
  enabled: true,
  origin: 'https://wrapped-edge.example.test',
  protocolVersion: 'agent-session-wrapped-v1',
  revision: 'wrapped-edge-revision',
  verifiedAt: '2026-07-20T18:00:00.000Z',
};

type RegistryCacheFixture = Omit<Partial<RegistryCache>, '__loadMeta'> & {
  __loadMeta?: Partial<NonNullable<RegistryCache['__loadMeta']>>;
};
type LoadSessionRegistryCache = (typeof import('../../utilities/web3/sessionRegistry'))['loadSessionRegistryCache'];

const buildSessionConfig = (overrides: AdminConfigOverrides = {}): AdminConfigFixture => ({
  slug: 'edge',
  sessionId: '0x55555555555555555555555555555555',
  sessionName: 'Edge Session',
  corsWorkerUrl: 'https://worker.example.test',
  networkChainId: 84532,
  __registry: {
    registryChainId: 84532,
    chainId: 84532,
    adminAddress: ADMIN_ADDRESS,
    ...(overrides.__registry || {}),
  },
  ...overrides,
});

const mockResolveCorsProxyUrl: jest.MockedFunction<AdminMockTypes['mockResolveCorsProxyUrl']> = jest.fn();
const mockLoadSessionRegistryCache: jest.MockedFunction<
  (...args: Parameters<LoadSessionRegistryCache>) => Promise<RegistryCacheFixture | null | undefined>
> = jest.fn();
const mockGetAllSessionEntries: jest.MockedFunction<AdminMockTypes['mockGetAllSessionEntries']> = jest.fn();
const mockBuildSignedAdminActionAuth: jest.MockedFunction<AdminMockTypes['mockBuildSignedAdminActionAuth']> = jest.fn();
const mockFetchWorkerWithAuth: jest.MockedFunction<AdminMockTypes['mockFetchWorkerWithAuth']> = jest.fn();
const mockBuildSiweMessage: jest.MockedFunction<AdminMockTypes['mockBuildSiweMessage']> = jest.fn(() => 'siwe-message');
const mockSetSessionFieldsOnChain: jest.MockedFunction<AdminMockTypes['mockSetSessionFieldsOnChain']> = jest.fn();
const mockUploadSessionMetadata: jest.MockedFunction<AdminMockTypes['mockUploadSessionMetadata']> = jest.fn();
const mockUpdateSessionMetadataOnChain: jest.MockedFunction<AdminMockTypes['mockUpdateSessionMetadataOnChain']> =
  jest.fn();
const mockUpsertSessionRegistryCache: jest.MockedFunction<AdminMockTypes['mockUpsertSessionRegistryCache']> = jest.fn();
const mockFetchSessionFromRegistry: jest.MockedFunction<AdminMockTypes['mockFetchSessionFromRegistry']> = jest.fn();
const mockUploadDataToArweave: jest.MockedFunction<AdminMockTypes['mockUploadDataToArweave']> = jest.fn();
const mockBuildArweaveGatewayUrl: jest.MockedFunction<AdminMockTypes['mockBuildArweaveGatewayUrl']> = jest.fn();

// These UI tests do not exercise chain transport. Mock background metadata reads
// so teardown cannot leave live RPC requests running in the test process.
jest.mock('../../domains/chain/rpcProvidersChainReadsPort', () => ({
  rpcProvidersChainReadsPort: {
    getLatestBlockNumberForChain: jest.fn(async () => 100),
    getNativeBalanceWeiForChain: jest.fn(async () => '0'),
  },
}));

jest.mock('../../utilities/worker/corsProxy.js', () => ({
  corsProxyUtils: {
    resolveCorsProxyUrl: (...args: Parameters<typeof mockResolveCorsProxyUrl>) => mockResolveCorsProxyUrl(...args),
  },
}));

jest.mock('../../utilities/worker/workerAuth.js', () => ({
  getCachedWorkerSessionToken: jest.fn(async () => ''),
  buildSiweMessage: (...args: Parameters<typeof mockBuildSiweMessage>) => mockBuildSiweMessage(...args),
  buildSignedAdminActionAuth: (...args: Parameters<typeof mockBuildSignedAdminActionAuth>) =>
    mockBuildSignedAdminActionAuth(...args),
  fetchWorkerWithAuth: (...args: Parameters<typeof mockFetchWorkerWithAuth>) => mockFetchWorkerWithAuth(...args),
}));

jest.mock('../../utilities/crypto/cryptography.js', () => ({
  cryptoUtils: {
    _getProvider: jest.fn(() => ({})),
  },
}));

jest.mock('../../utilities/arweave/arweaveClient.js', () => {
  const arweaveClient = {
    uploadDataToArweave: (...args: Parameters<typeof mockUploadDataToArweave>) => mockUploadDataToArweave(...args),
    buildArweaveGatewayUrl: (...args: Parameters<typeof mockBuildArweaveGatewayUrl>) =>
      mockBuildArweaveGatewayUrl(...args),
    downloadDataFromArweave: jest.fn(),
    readArweaveWalletBalance: jest.fn(),
    formatWinstonToAr: jest.fn(),
  };
  return { arweaveClient };
});

jest.mock('../../utilities/crypto/encryptedFields.js', () => ({
  encryptedFieldsUtils: {
    resolveEncryptedValue: jest.fn(),
  },
}));

jest.mock('../../utilities/web3/sessionRegistry.js', () => ({
  loadSessionRegistryCache: (...args: Parameters<typeof mockLoadSessionRegistryCache>) =>
    mockLoadSessionRegistryCache(...args),
  SESSION_REGISTRY_CACHE_UPDATED_EVENT,
  sessionRegistryStore: {
    getAllSessionEntries: (...args: Parameters<typeof mockGetAllSessionEntries>) => mockGetAllSessionEntries(...args),
  },
  setSessionFieldsOnChain: (...args: Parameters<typeof mockSetSessionFieldsOnChain>) =>
    mockSetSessionFieldsOnChain(...args),
  setResourceGatesOnChain: jest.fn(),
  fetchSessionFromRegistry: (...args: Parameters<typeof mockFetchSessionFromRegistry>) =>
    mockFetchSessionFromRegistry(...args),
  upsertSessionRegistryCache: (...args: Parameters<typeof mockUpsertSessionRegistryCache>) =>
    mockUpsertSessionRegistryCache(...args),
  uploadSessionMetadata: (...args: Parameters<typeof mockUploadSessionMetadata>) => mockUploadSessionMetadata(...args),
  updateSessionMetadataOnChain: (...args: Parameters<typeof mockUpdateSessionMetadataOnChain>) =>
    mockUpdateSessionMetadataOnChain(...args),
  sessionRegistryUtils: {
    normalizeSlug: jest.fn((value) =>
      String(value || '')
        .trim()
        .toLowerCase(),
    ),
    SESSION_REGISTRY_CACHE_UPDATED_EVENT,
    fetchSessionFromRegistry: (...args: Parameters<typeof mockFetchSessionFromRegistry>) =>
      mockFetchSessionFromRegistry(...args),
    upsertSessionRegistryCache: (...args: Parameters<typeof mockUpsertSessionRegistryCache>) =>
      mockUpsertSessionRegistryCache(...args),
    normalizeSessionIdHex: jest.fn(() => ''),
    toRegistrySlug: jest.fn((value) =>
      String(value || '')
        .trim()
        .toLowerCase(),
    ),
  },
}));

jest.mock('../../utilities/crypto/litProtocol.js', () => ({
  buildSbtAccessControlConditions: jest.fn(() => []),
  getGlobalLitHooks: jest.fn(() => null),
  resolveLitChain: jest.fn(() => 'baseSepolia'),
  resolveLitNetwork: jest.fn(() => 'datil-dev'),
}));

jest.mock('../Shared/AudioInput/AudioInput', () => () => <div data-testid="mock-admin-audio-input" />);
// Settings and Content's questions are the settings page's own, with tests of their own.
const mockFetchSessionSettingsBootstrap = jest.fn();
jest.mock('../Sessions/settings/sessionSettingsSave', () => ({
  ...jest.requireActual<Record<string, unknown>>('../Sessions/settings/sessionSettingsSave'),
  fetchSessionSettingsBootstrap: (...args: unknown[]): unknown => mockFetchSessionSettingsBootstrap(...args),
}));
jest.mock('../Sessions/settings/SessionSettingsPage', () => ({
  __esModule: true,
  default: (props: { show?: string; onResultsAdminsSaved?: (list: string[]) => void }) => (
    <div data-testid="mock-session-settings" data-show={props.show}>
      <button onClick={() => props.onResultsAdminsSaved?.(['0x00000000000000000000000000000000000000d4'])}>
        Save results admins
      </button>
    </div>
  ),
}));
jest.mock('../SBTs/SBTSelector', () => () => <div data-testid="mock-admin-sbt-selector" />);

const AdminPage = (require('./AdminPage') as typeof import('./AdminPage')).default;

const renderAdminPage = async ({
  account = ADMIN_ADDRESS,
  initialSessionId,
  initialRegistryChainId,
  initialSessionConfig,
  pinWorkerSession,
}: AdminRenderOptions = {}) => {
  let utils: ReturnType<typeof render> | undefined;
  await act(async () => {
    utils = render(
      <AdminPage
        account={account}
        network={{ id: 84532 }}
        loginComplete={true}
        toggleLoginModal={jest.fn()}
        initialSessionId={initialSessionId}
        initialRegistryChainId={initialRegistryChainId}
        initialSessionConfig={initialSessionConfig}
        pinWorkerSession={pinWorkerSession}
      />,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  return presentFixture<ReturnType<typeof render>>(utils);
};

const getGatePanel = () => screen.getByText('On-chain default gate').closest<HTMLElement>('section');

const clickAndSettle = async (element: Parameters<typeof fireEvent.click>[0]) => {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
};
const waitForResolvedWorkerUrl = () => screen.findByDisplayValue('https://worker.example.test');
const openGatePanel = async () => {
  const panel = getGatePanel();
  await clickAndSettle(
    within(presentFixture(panel)).getByRole('button', { name: 'Toggle On-chain default gate section' }),
  );
  return panel;
};

describe('AdminPage rendered interactions', () => {
  const originalFetch = global.fetch;
  let web3ProviderSpy: Web3ProviderSpy;
  let sessionEntries: [string, AdminConfigFixture][];

  beforeEach(() => {
    // These panels sit in the console's Hosting part; the Worker URL row is the one these tests work in.
    window.history.replaceState({}, '', '/admin?part=hosting&open=workerUrl');
    jest.clearAllMocks();
    mockFetchSessionSettingsBootstrap.mockReset().mockRejectedValue(new Error('offline'));
    fetchRuntime.fetch = jest.fn((url: Parameters<FetchFixture>[0]) =>
      Promise.resolve(
        String(url).endsWith('/auth/nonce')
          ? { ok: true, json: async () => ({ nonce: 'test-admin-nonce' }) }
          : { ok: true, json: async () => ({ ok: true }) },
      ),
    );
    sessionEntries = [['edge', buildSessionConfig()]];
    mockLoadSessionRegistryCache.mockResolvedValue(undefined);
    mockGetAllSessionEntries.mockImplementation(() => sessionEntries);
    mockResolveCorsProxyUrl.mockResolvedValue({
      url: 'https://worker.example.test',
      source: 'session-config',
      status: 'ok',
    });
    mockFetchWorkerWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    mockBuildSiweMessage.mockReturnValue('siwe-message');
    mockFetchSessionFromRegistry.mockResolvedValue(null);
    mockUploadDataToArweave.mockResolvedValue('arweave_test_tx_1234567890');
    mockBuildArweaveGatewayUrl.mockImplementation((txId) => `https://arweave.example.test/${txId}`);
    mockUploadSessionMetadata.mockResolvedValue({
      txId: 'metadata_tx_id',
      metadataUri: 'ar://metadata_tx_id',
    });
    mockUpdateSessionMetadataOnChain.mockResolvedValue({
      ok: true,
      txHash: '0xmetadatahash',
    });
    mockBuildSignedAdminActionAuth.mockImplementation(async (adminFixtureOptions) => {
      const { action, slug } = presentFixture(adminFixtureOptions);
      return {
        address: ADMIN_ADDRESS,
        signature: '0xtyped-admin-request',
        action,
        slug,
        bodyHash: '0xbodyhash',
        nonce: 'typed-admin-nonce',
        audience: 'http://localhost:3000',
        expiration: 1700000000,
      };
    });
    web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
    global.fetch = originalFetch;
    web3ProviderSpy?.mockRestore();
  });

  it('loads older registry sessions without dropping the current page', async () => {
    mockLoadSessionRegistryCache.mockImplementation(async ({ loadOlder } = {}) => {
      if (loadOlder)
        sessionEntries = [
          ...sessionEntries,
          ['older', buildSessionConfig({ slug: 'older', sessionName: 'Older session' })],
        ];
      return { __loadMeta: { hasOlder: !loadOlder } };
    });
    await renderAdminPage();
    const older = await screen.findByRole('button', { name: 'Load older' });
    await act(async () => {
      fireEvent.click(older);
    });
    await waitFor(() =>
      expect(mockLoadSessionRegistryCache).toHaveBeenCalledWith(expect.objectContaining({ loadOlder: true })),
    );
    expect(screen.getByRole('option', { name: /Older session/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Edge Session/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load older' })).not.toBeInTheDocument();
  });

  it('renders the selected session controls inline and lets the admin unlock the worker URL for editing', async () => {
    await renderAdminPage();

    const sessionSelect = await screen.findByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT);
    expect(sessionSelect).toHaveValue('edge');
    expect(screen.queryByText(/^Sessions$/)).not.toBeInTheDocument();
    expect(screen.queryByText('Connect a wallet to continue.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Toggle Sessions section' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh sessions' })).toBeInTheDocument();

    const sessionLink = screen.getByRole('link', { name: 'Open session' });
    expect(sessionLink).toHaveAttribute('href', expect.stringContaining('/session/edge'));
    expect(sessionLink).toHaveAttribute('target', '_blank');

    const workerInput = await screen.findByDisplayValue('https://worker.example.test');
    expect(workerInput).toHaveProperty('readOnly', true);
    expect(screen.queryByText('Resolved (ok)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy worker URL' })).toHaveClass(styles.heroCardInputIconButton);
    expect(screen.getByRole('button', { name: 'Test' })).toHaveClass(styles.subtleActionButton);

    fireEvent.click(screen.getByRole('button', { name: 'Edit worker URL' }));

    expect(workerInput).toHaveProperty('readOnly', false);
    expect(screen.getByRole('button', { name: 'Lock worker URL' })).toBeInTheDocument();

    fireEvent.change(workerInput, {
      target: { value: 'https://edited.example.test' },
    });

    expect(screen.getByDisplayValue('https://edited.example.test')).toBeInTheDocument();
    expect(mockResolveCorsProxyUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionSlug: 'edge',
        sessionConfig: expect.objectContaining({ slug: 'edge' }),
      }),
    );

    // What the session holds is the Content part's.
    fireEvent.click(screen.getByRole('tab', { name: 'Content' }));
    expect(screen.queryByTestId('ce-admin-worker-groups')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-admin-agent-session-wrapped')).toHaveTextContent(/Agent Session Wrapped/i);
  });

  describe('as one console', () => {
    const CO_ADMIN = '0x00000000000000000000000000000000000000cd';
    const consoleSession = () => {
      sessionEntries = [];
      const initialSessionConfig = {
        slug: 'town-hall',
        sessionId: '0x1234567890abcdef1234567890abcdef',
        sessionName: 'Town Hall',
        corsWorkerUrl: 'https://town-hall.example.test',
        adminAddress: ADMIN_ADDRESS,
        adminAddresses: [CO_ADMIN],
        configRevision: 'town-hall-revision',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      };
      mockResolveCorsProxyUrl.mockResolvedValue({
        url: initialSessionConfig.corsWorkerUrl,
        source: 'session-config',
        status: 'ok',
      });
      return initialSessionConfig;
    };

    it('keeps a short Admin URL on the verified Worker despite unrelated and same-name cached sessions', async () => {
      const room = consoleSession();
      sessionEntries = [
        ['another', { ...room, slug: 'another' }],
        [room.slug, { ...room, sessionName: 'Cached' }],
      ];
      await renderAdminPage({ initialSessionConfig: room, pinWorkerSession: true });
      expect(screen.queryByRole('option', { name: /Cached|another/ })).not.toBeInTheDocument();
      expect(screen.getByText('Town Hall', { exact: false })).toBeInTheDocument();
    });

    it('opens on Overview, keeps the part in the address, and moves along the tabs by keyboard', async () => {
      window.history.replaceState({}, '', '/admin?sessionSlug=town-hall');
      await renderAdminPage({ initialSessionConfig: consoleSession() });
      const tabs = screen.getAllByRole('tab');
      expect(tabs.map((tab) => tab.textContent)).toEqual([
        'Overview',
        'Share',
        'Admins',
        'Settings',
        'Content',
        'Hosting',
      ]);
      const overview = screen.getByRole('tab', { name: 'Overview' });
      expect(overview).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', overview.id);
      expect(screen.getByTestId('ce-admin-overview')).toBeInTheDocument();
      // The Worker URL is Hosting's.
      expect(screen.queryByDisplayValue('https://town-hall.example.test')).not.toBeInTheDocument();

      fireEvent.keyDown(overview, { key: 'ArrowRight' });
      const share = screen.getByRole('tab', { name: 'Share' });
      expect(share).toHaveAttribute('aria-selected', 'true');
      expect(share).toHaveFocus();
      expect(screen.getByTestId('ce-admin-share')).toBeInTheDocument();
      const params = new URLSearchParams(window.location.search);
      expect(params.get('part')).toBe('share');
      expect(params.get('sessionSlug')).toBe('town-hall');
      fireEvent.keyDown(share, { key: 'End' });
      expect(screen.getByRole('tab', { name: 'Hosting' })).toHaveFocus();
      expect(await screen.findByDisplayValue('https://town-hall.example.test')).toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole('tab', { name: 'Hosting' }), { key: 'ArrowRight' });
      expect(screen.getByRole('tab', { name: 'Overview' })).toHaveFocus();
      fireEvent.keyDown(screen.getByRole('tab', { name: 'Overview' }), { key: 'ArrowLeft' });
      expect(new URLSearchParams(window.location.search).get('part')).toBe('hosting');
    });

    it('opens the Hosting row a link names, and Content on the item one names', async () => {
      window.history.replaceState({}, '', '/admin?part=hosting&open=backup');
      await renderAdminPage({ initialSessionConfig: consoleSession() });
      // The Worker's version is open until a row is opened or closed by hand; so is the row the link names.
      expect(screen.getByRole('button', { name: 'Toggle Worker version section' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      const backup = screen.getByRole('button', { name: 'Toggle Backup & restore section' });
      expect(backup).toHaveAttribute('aria-expanded', 'true');
      const workerUrl = screen.getByRole('button', { name: 'Toggle Worker URL section' });
      expect(workerUrl).toHaveAttribute('aria-expanded', 'false');
      // A closed row keeps what it holds, out of sight.
      expect(screen.getByTestId('ce-admin-worker')).not.toBeVisible();
      fireEvent.click(workerUrl);
      expect(workerUrl).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('ce-admin-worker')).toBeVisible();
      fireEvent.click(backup);
      expect(backup).toHaveAttribute('aria-expanded', 'false');
      expect(workerUrl).toHaveAttribute('aria-expanded', 'true');

      // Another part drops the row from the address.
      fireEvent.click(screen.getByRole('tab', { name: 'Content' }));
      expect(new URLSearchParams(window.location.search).get('open')).toBeNull();
      const items = within(screen.getByRole('navigation', { name: 'Content' })).getAllByRole('button');
      expect(items.map((item) => item.textContent)).toEqual(
        expect.arrayContaining(['Questions', 'Hide questions or surveys', 'Agent Session Wrapped']),
      );
      expect(items[0]).toHaveAttribute('aria-current', 'true');
      // Questions are the settings page showing its questions; Settings shows the rest of the same page.
      expect(screen.getByTestId('mock-session-settings')).toHaveAttribute('data-show', 'questions');
      fireEvent.click(screen.getByTestId('ce-admin-content-wrapped'));
      expect(screen.getByTestId('ce-admin-content-wrapped')).toHaveAttribute('aria-current', 'true');
      expect(screen.getByTestId('ce-admin-agent-session-wrapped')).toBeVisible();
      expect(screen.getByTestId('ce-admin-storage-visibility')).not.toBeVisible();
    });

    it('lists every admin with their role, and copies the group recorder link from Share', async () => {
      window.history.replaceState({}, '', '/admin?part=admins');
      await renderAdminPage({ initialSessionConfig: consoleSession() });
      const rows = await screen.findAllByTestId('ce-admin-admin-row');
      expect(rows).toHaveLength(2);
      expect(within(rows[0]).getByRole('button', { name: `${ADMIN_ADDRESS}: Original admin` })).toBeInTheDocument();
      expect(within(rows[1]).getByRole('button', { name: `${CO_ADMIN}: Full admin` })).toBeInTheDocument();
      expect(rows[0]).toHaveTextContent('You');
      expect(rows[1]).toHaveTextContent('Everything');

      const writeText = jest.fn(async () => undefined);
      Object.assign(navigator, { clipboard: { writeText } });
      fireEvent.click(screen.getByRole('tab', { name: 'Share' }));
      fireEvent.click(await screen.findByTestId(E2E_TESTIDS.SESSION_JOIN_GROUP_RECORDER_LINK));
      await waitFor(() => expect(writeText).toHaveBeenCalled());
      const link = new URL(String((writeText.mock.calls[0] as unknown[])[0]));
      expect(link.pathname).toBe('/session/town-hall');
      expect(link.searchParams.get('mode')).toBe('groupRecording');
      // A breakout phone on a fresh device finds the session's Worker from the link.
      expect(link.searchParams.get('worker')).toBe('https://town-hall.example.test');
    });

    it('shows newly saved results admins in Admins and Overview without reloading the console', async () => {
      window.history.replaceState({}, '', '/admin?part=settings');
      await renderAdminPage({ initialSessionConfig: consoleSession() });
      fireEvent.click(await screen.findByRole('button', { name: 'Save results admins' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Admins' }));
      expect(await screen.findAllByTestId('ce-admin-admin-row')).toHaveLength(3);
      fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
      expect(await screen.findByTestId('ce-admin-overview-admins')).toHaveTextContent('3');
    });

    it('never removes a co-admin from a stale page after sign-out', async () => {
      window.history.replaceState({}, '', '/admin?part=admins');
      await renderAdminPage({ initialSessionConfig: consoleSession() });
      fireEvent.click((await screen.findAllByTestId('ce-admin-admin-row'))[1]);
      const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
      fireEvent.click(dialog.getByRole('radio', { name: /^Not an admin/ }));
      await clickAndSettle(dialog.getByTestId('ce-admin-role-save'));
      expect(await dialog.findByRole('alert')).toHaveTextContent(/refresh the admin list/i);
      expect(mockBuildSignedAdminActionAuth).not.toHaveBeenCalledWith(
        expect.objectContaining({ action: 'set-config' }),
      );
    });

    it('saves a changed admin role as a signed settings change of only the list that changed', async () => {
      mockFetchSessionSettingsBootstrap.mockResolvedValue({ config: consoleSession() });
      window.history.replaceState({}, '', '/admin?part=admins');
      await renderAdminPage({ initialSessionConfig: consoleSession() });
      fireEvent.click((await screen.findAllByTestId('ce-admin-admin-row'))[1]);
      const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
      fireEvent.click(dialog.getByRole('radio', { name: /^Not an admin/ }));
      await clickAndSettle(dialog.getByTestId('ce-admin-role-save'));
      await waitFor(() =>
        expect(mockBuildSignedAdminActionAuth).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'set-config',
            slug: 'town-hall',
            workerUrl: 'https://town-hall.example.test',
            body: { sessionSlug: 'town-hall', config: { adminAddresses: [] } },
          }),
        ),
      );
      // The console shows the change at once: the co-admin is gone from the list.
      await waitFor(() => expect(screen.getAllByTestId('ce-admin-admin-row')).toHaveLength(1));
      expect(screen.queryByTestId('ce-admin-role-dialog')).not.toBeInTheDocument();
    });

    it('works a role change out from the Worker’s own lists, so a change made elsewhere is kept', async () => {
      const LATER = '0x00000000000000000000000000000000000000d4';
      window.history.replaceState({}, '', '/admin?part=admins');
      const held = consoleSession();
      // Since this page read the session, another full admin was added elsewhere.
      mockFetchSessionSettingsBootstrap.mockResolvedValue({
        config: { ...held, adminAddresses: [CO_ADMIN, LATER] },
      });
      await renderAdminPage({ initialSessionConfig: held });
      fireEvent.click((await screen.findAllByTestId('ce-admin-admin-row'))[1]);
      const dialog = within(await screen.findByTestId('ce-admin-role-dialog'));
      fireEvent.click(dialog.getByRole('radio', { name: /^Not an admin/ }));
      await clickAndSettle(dialog.getByTestId('ce-admin-role-save'));
      await waitFor(() =>
        expect(mockBuildSignedAdminActionAuth).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'set-config',
            body: { sessionSlug: 'town-hall', config: { adminAddresses: [LATER] } },
          }),
        ),
      );
      // The list then shows the admin this page had not known of, in place of the one removed.
      await waitFor(() => expect(screen.getAllByTestId('ce-admin-admin-row')[1]).toHaveTextContent('00d4'));
    });

    it('checks the current session before adding another admin and preserves admins added since loading', async () => {
      window.history.replaceState({}, '', '/admin?part=admins');
      const room = consoleSession();
      const held = { ...room, sessionId: undefined, sessionIdHex: room.sessionId };
      const next = '0x' + 'ef'.repeat(20);
      const later = '0x' + 'cd'.repeat(20);
      await renderAdminPage({ initialSessionConfig: held });
      fireEvent.click(await screen.findByText('Add an admin'));
      fireEvent.change(screen.getByLabelText('Context Engine address'), { target: { value: next } });
      const save = screen.getByRole('button', { name: 'Add full admin' });
      for (const config of [
        { ...held, privateSession: {} },
        { ...held, sessionIdHex: '0x' + '07'.repeat(16) },
        { ...held, sessionIdHex: undefined },
      ]) {
        mockFetchSessionSettingsBootstrap.mockResolvedValue({ config });
        await clickAndSettle(save);
        expect(await screen.findByText(/refresh the admin list/i)).toBeVisible();
        expect(mockBuildSignedAdminActionAuth).not.toHaveBeenCalledWith(
          expect.objectContaining({ action: 'set-config' }),
        );
      }
      mockFetchSessionSettingsBootstrap.mockResolvedValue({ config: { ...held, adminAddresses: [CO_ADMIN, later] } });
      await clickAndSettle(save);
      await waitFor(() =>
        expect(mockBuildSignedAdminActionAuth).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'set-config',
            body: { sessionSlug: held.slug, config: { adminAddresses: [CO_ADMIN, later, next] } },
          }),
        ),
      );
      await waitFor(() => expect(screen.getAllByTestId('ce-admin-admin-row')).toHaveLength(4));
    });

    it('admits a co-admin the Worker lists, as it admits the session’s creator', async () => {
      await renderAdminPage({ account: CO_ADMIN, initialSessionConfig: consoleSession() });
      expect(await screen.findByDisplayValue('https://town-hall.example.test')).toBeInTheDocument();
      expect(screen.queryByTestId(E2E_TESTIDS.ADMIN_NOT_ADMIN_WARNING)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit worker URL' })).toBeInTheDocument();
    });
  });

  it('uses an explicit worker-canonical config without loading the registry', async () => {
    sessionEntries = [];
    const initialSessionConfig = {
      slug: 'worker-admin',
      sessionId: '0x1234567890abcdef1234567890abcdef',
      sessionName: 'Worker Admin Session',
      corsWorkerUrl: 'https://worker-admin.example.test',
      adminAddress: ADMIN_ADDRESS,
      configRevision: 'worker-admin-revision',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    mockResolveCorsProxyUrl.mockResolvedValue({
      url: initialSessionConfig.corsWorkerUrl,
      source: 'session-config',
      status: 'ok',
    });

    await renderAdminPage({ initialSessionConfig });

    expect(await screen.findByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT)).toHaveValue('worker-admin');
    expect(await screen.findByDisplayValue(initialSessionConfig.corsWorkerUrl)).toBeInTheDocument();
    expect(mockLoadSessionRegistryCache).not.toHaveBeenCalled();
    expect(mockFetchSessionFromRegistry).not.toHaveBeenCalled();
    const metadataPanel = screen.getByText('Session metadata').closest<HTMLElement>('section');
    fireEvent.click(
      within(presentFixture(metadataPanel)).getByRole('button', { name: 'Toggle Session metadata section' }),
    );
    expect(screen.getByText('Cloudflare Session Worker')).toBeInTheDocument();
    expect(screen.getByText('worker-admin-revision')).toBeInTheDocument();
    expect(screen.getByText('Not reported')).toBeInTheDocument();
    expect(screen.queryByText('Chain / Registry')).not.toBeInTheDocument();
    expect(screen.queryByText('Metadata URI')).not.toBeInTheDocument();
    expect(screen.queryByText('On-chain default gate')).not.toBeInTheDocument();
    // Its settings are edited in the Settings part, not on a page this one links to.
    expect(
      within(presentFixture(metadataPanel)).queryByRole('link', { name: 'Edit settings' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Content' }));
    // Groups load with a signed request, so they wait until they are asked for.
    expect(screen.queryByTestId('ce-admin-worker-groups')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-admin-content-groups'));
    expect(within(screen.getByTestId('ce-admin-worker-groups')).getByText('Groups')).toBeVisible();
    expect(screen.getByTestId('ce-admin-worker-groups')).not.toHaveTextContent(/Worker-owned participant groups/i);
  });

  it('keeps Worker SBT conditions separate from the registry transaction editor', async () => {
    sessionEntries = [];
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.evm.registryChainId = 11155420;
    sessionModeProfile.authorization.mechanisms.push('sbt_onchain');
    sessionModeProfile.encryption.accessConditions = {
      match: 'any',
      conditions: [
        {
          kind: 'sbt_onchain',
          chainId: 11155420,
          contract: '0x1111111111111111111111111111111111111111',
          anyOrAll: 'any',
        },
      ],
    };
    const initialSessionConfig = {
      slug: 'worker-sbt-admin',
      sessionId: '0x1234567890abcdef1234567890abcdef',
      sessionName: 'Worker SBT Admin Session',
      corsWorkerUrl: 'https://worker-sbt-admin.example.test',
      adminAddress: ADMIN_ADDRESS,
      sessionModeProfile,
    };
    mockResolveCorsProxyUrl.mockResolvedValue({
      url: initialSessionConfig.corsWorkerUrl,
      source: 'session-config',
      status: 'ok',
    });

    await renderAdminPage({ initialSessionConfig });

    expect(await screen.findByTestId('ce-admin-worker-sbt-gates')).toHaveTextContent(/Advanced on-chain access gates/i);
    expect(screen.getByTestId('ce-admin-worker-sbt-gates')).toHaveTextContent(/read-only/i);
    expect(screen.getByTestId('ce-admin-worker-sbt-gates')).toHaveTextContent(/No registry transaction/i);
    expect(screen.queryByText('On-chain default gate')).not.toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.ADMIN_GATE_UPDATE_BUTTON)).not.toBeInTheDocument();
  });

  it('labels Worker groups as a separate agent authorization domain for an enabled Wrapped registry session', async () => {
    const sessionId = '0x1234567890abcdef1234567890abcdef';
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.surfaces.agentHttp = true;
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0]) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).endsWith('/admin/groups/list') ? { sessionId, sessionSlug: 'edge', groups: [] } : { ok: true },
    }));
    sessionEntries = [
      [
        'edge',
        buildSessionConfig({
          sessionId,
          sessionModeProfile,
          agentSessionWrapped: AGENT_SESSION_WRAPPED_CAPABILITY,
        }),
      ],
    ];

    await renderAdminPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Content' }));
    fireEvent.click(screen.getByTestId('ce-admin-content-groups'));

    const workerGroupsPanel = await screen.findByTestId('ce-admin-worker-groups');
    expect(workerGroupsPanel).toHaveTextContent(/Worker\/agent access groups/i);
    expect(workerGroupsPanel).toHaveTextContent(/separate from registry SBT Groups/i);

    await clickAndSettle(within(workerGroupsPanel).getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(mockBuildSignedAdminActionAuth).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/list',
          body: { sessionId },
          sessionAuthorityMode: 'evm_registry_canonical',
        }),
      );
    });
  });

  it('rebinds worker actions across route-only worker session navigation A to B to A', async () => {
    sessionEntries = [];
    fetchRuntime.fetch = jest.fn((url: Parameters<FetchFixture>[0]) =>
      Promise.resolve(
        String(url).endsWith('/health')
          ? { ok: false, status: 401, json: async () => ({ error: 'auth required' }) }
          : { ok: true, status: 200, json: async () => ({ ok: true }) },
      ),
    );
    const buildWorkerConfig = (slug: string) => ({
      slug,
      sessionId: slug === 'worker-a' ? '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' : '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      sessionName: `Session ${slug}`,
      corsWorkerUrl: `https://${slug}.example.test`,
      adminAddress: ADMIN_ADDRESS,
      configRevision: `revision-${slug}`,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const props = {
      account: ADMIN_ADDRESS,
      network: { id: 84532 },
      loginComplete: true,
      toggleLoginModal: jest.fn(),
    };
    mockResolveCorsProxyUrl.mockImplementation(async ({ sessionConfig }) => ({
      url: sessionConfig.corsWorkerUrl,
      source: 'session-config',
      status: 'ok',
    }));
    mockFetchWorkerWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ts: '2026-07-14T00:00:00.000Z' }),
    });

    const view = render(<AdminPage {...props} initialSessionConfig={buildWorkerConfig('worker-a')} />);

    const probeCurrentSession = async (slug: string) => {
      expect(await screen.findByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT)).toHaveValue(slug);
      expect(await screen.findByDisplayValue(`https://${slug}.example.test`)).toBeInTheDocument();
      await clickAndSettle(screen.getByRole('button', { name: 'Test' }));
      const testsPanel = screen.getByText('Tests').closest<HTMLElement>('section');
      await clickAndSettle(within(presentFixture(testsPanel)).getByTitle('Click to test /health'));
      await waitFor(() =>
        expect(mockFetchWorkerWithAuth).toHaveBeenLastCalledWith(
          `https://${slug}.example.test/health`,
          { method: 'GET' },
          expect.objectContaining({
            sessionSlug: slug,
            workerUrl: `https://${slug}.example.test`,
          }),
        ),
      );
    };

    await probeCurrentSession('worker-a');
    view.rerender(<AdminPage {...props} initialSessionConfig={buildWorkerConfig('worker-b')} />);
    await probeCurrentSession('worker-b');
    view.rerender(<AdminPage {...props} initialSessionConfig={buildWorkerConfig('worker-a')} />);
    await probeCurrentSession('worker-a');
  });

  it('does not admit an invalid raw Worker profile as a route-owned admin session', async () => {
    sessionEntries = [];

    await renderAdminPage({
      initialSessionConfig: {
        slug: 'invalid-worker',
        corsWorkerUrl: 'https://invalid-worker.example.test',
        adminAddress: ADMIN_ADDRESS,
        sessionModeProfile: {
          profileVersion: 999,
          authority: { mode: 'worker_canonical' },
        },
      },
    });

    await waitFor(() => expect(mockLoadSessionRegistryCache).toHaveBeenCalled());
    expect(screen.queryByDisplayValue('https://invalid-worker.example.test')).not.toBeInTheDocument();
  });

  it('shows profile repair guidance for an invalid selected session instead of on-chain registration advice', async () => {
    sessionEntries = [
      [
        'invalid-profile',
        buildSessionConfig({
          slug: 'invalid-profile',
          sessionModeProfile: {
            profileVersion: 999,
            authority: { mode: 'worker_canonical' },
          },
        }),
      ],
    ];

    await renderAdminPage();

    expect(await screen.findByText(/session capability profile is invalid or unsupported/i)).toBeInTheDocument();
    expect(screen.queryByText(/Register in \/new before using worker actions/i)).not.toBeInTheDocument();
  });

  it('shows canonical-config repair guidance when the selected session profile is missing', async () => {
    sessionEntries = [
      [
        'missing-profile',
        {
          slug: 'missing-profile',
          sessionName: 'Missing Profile',
          corsWorkerUrl: 'https://missing-profile.example.test',
          networkChainId: 11155420,
        },
      ],
    ];

    await renderAdminPage();

    expect(await screen.findByText(/missing a canonical capability profile/i)).toBeInTheDocument();
    expect(screen.queryByText(/Register in \/new before using worker actions/i)).not.toBeInTheDocument();
  });

  it('reveals the tests section only after the worker Test button is clicked', async () => {
    await renderAdminPage();
    await waitForResolvedWorkerUrl();

    expect(screen.queryByText(/^Tests$/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Toggle Tests section' })).not.toBeInTheDocument();

    await clickAndSettle(screen.getByRole('button', { name: 'Test' }));

    const testsPanel = await screen.findByText('Tests');
    expect(testsPanel).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Tests section' }));
    expect(screen.queryByText(/^Tests$/)).not.toBeInTheDocument();
  });

  it('runs worker health, AI, and faucet probes through authenticated worker fetches', async () => {
    fetchRuntime.fetch = jest.fn((url: Parameters<FetchFixture>[0]) =>
      Promise.resolve(
        String(url).endsWith('/health')
          ? { ok: false, status: 401, json: async () => ({ error: 'auth required' }) }
          : { ok: true, status: 200, json: async () => ({ ok: true }) },
      ),
    );
    mockFetchWorkerWithAuth.mockImplementation(async (url) => ({
      ok: true,
      status: 200,
      json: async () => {
        if (String(url).endsWith('/health')) return { ts: '2026-01-02T03:04:05.000Z' };
        if (String(url).endsWith('/ai')) return { completion: 'pong from worker' };
        return { txHash: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef' };
      },
    }));

    await renderAdminPage();
    await waitForResolvedWorkerUrl();
    await clickAndSettle(screen.getByRole('button', { name: 'Test' }));
    const testsPanel = screen.getByText('Tests').closest<HTMLElement>('section');

    await clickAndSettle(within(presentFixture(testsPanel)).getByTitle('Click to test /health'));
    await waitFor(() => {
      expect(screen.getByText('OK (2026-01-02T03:04:05.000Z)')).toBeInTheDocument();
    });

    await clickAndSettle(within(presentFixture(testsPanel)).getByTitle('Click to test AI'));
    await waitFor(() => {
      expect(screen.getByText('OK (pong from worker)')).toBeInTheDocument();
    });

    await clickAndSettle(within(presentFixture(testsPanel)).getByTitle('Click to test faucet (0.0000001)'));
    await waitFor(() => {
      expect(screen.getByText('OK (tx 0x1234567890…)')).toBeInTheDocument();
    });

    expect(mockFetchWorkerWithAuth).toHaveBeenCalledWith(
      'https://worker.example.test/health',
      { method: 'GET' },
      expect.objectContaining({
        sessionSlug: 'edge',
        workerUrl: 'https://worker.example.test',
      }),
    );
    expect(mockFetchWorkerWithAuth).toHaveBeenCalledWith(
      'https://worker.example.test/ai',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: expect.stringContaining('"action":"ai"'),
      }),
      expect.objectContaining({
        sessionSlug: 'edge',
        workerUrl: 'https://worker.example.test',
      }),
    );
    expect(mockFetchWorkerWithAuth).toHaveBeenCalledWith(
      'https://worker.example.test/',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: expect.stringContaining('"action":"request_test_eth"'),
      }),
      expect.objectContaining({
        sessionSlug: 'edge',
        workerUrl: 'https://worker.example.test',
      }),
    );
  });

  it('keeps worker probe requests exclusive while a probe is in flight', async () => {
    fetchRuntime.fetch = jest.fn((url: Parameters<FetchFixture>[0]) =>
      Promise.resolve(
        String(url).endsWith('/health')
          ? { ok: false, status: 401, json: async () => ({ error: 'auth required' }) }
          : { ok: true, status: 200, json: async () => ({ ok: true }) },
      ),
    );
    let resolveHealth: (() => void) | undefined;
    mockFetchWorkerWithAuth.mockImplementation((url) => {
      if (String(url).endsWith('/health')) {
        return new Promise((resolve) => {
          resolveHealth = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({ ts: '2026-01-02T03:04:05.000Z' }),
            });
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ completion: 'should not run while health is busy' }),
      });
    });

    await renderAdminPage();
    await waitForResolvedWorkerUrl();
    await clickAndSettle(screen.getByRole('button', { name: 'Test' }));
    const testsPanel = screen.getByText('Tests').closest<HTMLElement>('section');

    fireEvent.click(within(presentFixture(testsPanel)).getByTitle('Click to test /health'));
    await screen.findAllByText('Testing…');

    fireEvent.click(within(presentFixture(testsPanel)).getByTitle('Click to test AI'));

    expect(mockFetchWorkerWithAuth).toHaveBeenCalledTimes(1);

    await act(async () => {
      presentFixture<() => void>(resolveHealth)();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByText('OK (2026-01-02T03:04:05.000Z)')).toBeInTheDocument();
    });
    expect(screen.queryByText('OK (should not run while health is busy)')).not.toBeInTheDocument();
  });

  it('uploads the admin Arweave probe payload and displays the gateway link', async () => {
    mockUploadDataToArweave.mockResolvedValue('arweave_probe_tx_1234567890');

    await renderAdminPage();
    await waitForResolvedWorkerUrl();
    await clickAndSettle(screen.getByRole('button', { name: 'Test' }));
    const testsPanel = screen.getByText('Tests').closest<HTMLElement>('section');

    await clickAndSettle(within(presentFixture(testsPanel)).getByTitle('Click to test Arweave upload'));

    await waitFor(() => {
      expect(mockUploadDataToArweave).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('link', { name: 'OK (tx arweave_prob…)' })).toHaveAttribute(
        'href',
        'https://arweave.example.test/arweave_probe_tx_1234567890',
      );
    });
    expect(mockUploadDataToArweave).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'admin-test',
        slug: 'edge',
      }),
      'json',
      expect.objectContaining({
        sessionSlug: 'edge',
        workerUrl: 'https://worker.example.test',
      }),
    );
    expect(mockBuildArweaveGatewayUrl).toHaveBeenCalledWith('arweave_probe_tx_1234567890');
  });

  it('signs the prepared SIWE message and posts the denied-login body unchanged', async () => {
    const signMessage = jest.fn().mockResolvedValue('0xrendered-siwe-signature');
    web3ProviderSpy.mockImplementation(() => ({
      getSigner: () => ({ signMessage }),
    }));
    mockBuildSiweMessage.mockReturnValue('rendered-byte-exact-siwe-message');
    fetchRuntime.fetch = jest.fn((url: Parameters<FetchFixture>[0], init: RequestInit | undefined) => {
      if (String(url).endsWith('/auth/nonce')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ nonce: 'rendered-nonce' }),
        });
      }
      if (String(url).endsWith('/auth/login')) {
        const submittedLogin = JSON.parse(fixtureString(init?.body || '{}'));
        return Promise.resolve({
          ok: false,
          status: 403,
          json: async () => ({
            error: `Denied ${submittedLogin.signature}; ${submittedLogin.message}`,
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      });
    });

    await renderAdminPage();
    await waitForResolvedWorkerUrl();
    await clickAndSettle(screen.getByRole('button', { name: 'Test' }));
    fireEvent.click(screen.getByTestId('ce-admin-denied-chip-login'));

    await waitFor(() => {
      expect(signMessage).toHaveBeenCalledWith('rendered-byte-exact-siwe-message');
    });
    const loginCall = jest.mocked(fetchRuntime.fetch).mock.calls.find(([url]) => String(url).endsWith('/auth/login'));
    expect(loginCall?.[1]).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    expect(JSON.parse(fixtureString(presentFixture(presentFixture(loginCall)[1]).body))).toEqual({
      address: ADMIN_ADDRESS,
      message: 'rendered-byte-exact-siwe-message',
      signature: '0xrendered-siwe-signature',
      sessionSlug: 'edge',
    });
    expect(mockBuildSiweMessage).toHaveBeenCalledWith({
      address: ADMIN_ADDRESS,
      nonce: 'rendered-nonce',
      chainId: 84532,
      statement: 'Sign in to Context Engine.',
      workerUrl: 'https://worker.example.test',
      sessionSlug: 'edge',
      sessionId: '',
    });
    await waitFor(() => {
      expect(screen.getByText('OK (403 worker_auth_worker_login_failed)')).toBeInTheDocument();
    });
    expect(screen.queryByText(/0xrendered-siwe-signature|rendered-byte-exact-siwe-message/)).not.toBeInTheDocument();
  });

  it('does not render arbitrary wallet errors from the denied-login signing boundary', async () => {
    const providerCanary = 'passkey-provider-canary-never-render';
    const signMessage = jest
      .fn()
      .mockRejectedValue(new Error(`Provider echoed rendered-byte-exact-siwe-message and ${providerCanary}`));
    web3ProviderSpy.mockImplementation(() => ({
      getSigner: () => ({ signMessage }),
    }));
    mockBuildSiweMessage.mockReturnValue('rendered-byte-exact-siwe-message');

    await renderAdminPage();
    await waitForResolvedWorkerUrl();
    await clickAndSettle(screen.getByRole('button', { name: 'Test' }));
    fireEvent.click(screen.getByTestId('ce-admin-denied-chip-login'));

    expect(await screen.findByText('FAILED (Denied access test failed.)')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(providerCanary, 'i'))).not.toBeInTheDocument();
    expect(screen.queryByText(/rendered-byte-exact-siwe-message/)).not.toBeInTheDocument();
  });

  it('warns non-admin wallets and disables admin-only actions', async () => {
    await renderAdminPage({
      account: '0x00000000000000000000000000000000000000bb',
    });

    expect(await screen.findByTestId(E2E_TESTIDS.ADMIN_NOT_ADMIN_WARNING)).toHaveTextContent(
      'You are not the admin for this session; actions are disabled.',
    );
    expect(screen.queryByRole('button', { name: 'Save allowlist' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add recommended origins' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit worker URL' })).not.toBeInTheDocument();
    await openGatePanel();
    expect(screen.getByTestId(E2E_TESTIDS.ADMIN_GATE_UPDATE_BUTTON)).toBeDisabled();
  });

  it('retries registry loading with the default RPC path when the requested chain is still empty after bootstrap load', async () => {
    sessionEntries = [
      [
        'other-chain-session',
        buildSessionConfig({
          slug: 'other-chain-session',
          __registry: {
            registryChainId: 8453,
            chainId: 8453,
            adminAddress: ADMIN_ADDRESS,
          },
        }),
      ],
    ];

    await renderAdminPage({
      initialRegistryChainId: '84532',
    });

    await waitFor(() => {
      expect(mockLoadSessionRegistryCache).toHaveBeenCalledTimes(2);
    });

    expect(mockLoadSessionRegistryCache).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        chainIds: [84532],
        bootstrapRpc: true,
      }),
    );
    expect(mockLoadSessionRegistryCache).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        chainIds: [84532],
        bootstrapRpc: false,
      }),
    );
  });

  it('retries the registry load with the default RPC path when bootstrap hydration stays empty', async () => {
    sessionEntries = [];
    mockLoadSessionRegistryCache.mockImplementation(async ({ bootstrapRpc } = {}) => {
      if (bootstrapRpc === false) {
        sessionEntries = [['edge', buildSessionConfig()]];
      }
      return {
        __loadMeta: {
          hadLoadErrors: bootstrapRpc !== false,
        },
      };
    });

    await renderAdminPage();

    const sessionSelect = await screen.findByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT);
    expect(sessionSelect).toHaveValue('edge');
    expect(mockLoadSessionRegistryCache).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        bootstrapRpc: true,
      }),
    );
    expect(mockLoadSessionRegistryCache).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        bootstrapRpc: false,
      }),
    );
  });

  it('retries the registry load with the default RPC path when bootstrap hydration leaves stale cached sessions', async () => {
    sessionEntries = [['edge', buildSessionConfig({ sessionName: 'Stale Session' })]];
    mockLoadSessionRegistryCache.mockImplementation(async ({ bootstrapRpc } = {}) => {
      if (bootstrapRpc === false) {
        sessionEntries = [['edge', buildSessionConfig({ sessionName: 'Fresh Session' })]];
      }
      return {
        __loadMeta: {
          hadLoadErrors: bootstrapRpc !== false,
        },
      };
    });

    await renderAdminPage();

    const sessionSelect = await screen.findByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT);
    await waitFor(() => {
      expect(sessionSelect).toHaveValue('edge');
      expect(within(sessionSelect).getByRole('option', { name: 'edge — Fresh Session' })).toBeInTheDocument();
      expect(mockLoadSessionRegistryCache).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          bootstrapRpc: true,
        }),
      );
      expect(mockLoadSessionRegistryCache).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          bootstrapRpc: false,
        }),
      );
    });
  });

  it('syncs the session picker when another route updates the registry cache', async () => {
    sessionEntries = [];

    await renderAdminPage();

    expect(await screen.findByText('No sessions found in the registry.')).toBeInTheDocument();

    sessionEntries = [['edge', buildSessionConfig()]];
    act(() => {
      window.dispatchEvent(new Event(SESSION_REGISTRY_CACHE_UPDATED_EVENT));
    });

    const sessionSelect = await screen.findByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT);
    expect(sessionSelect).toHaveValue('edge');
  });

  it('round-trips requested registry refreshes through fetch, upsert, and store reads', async () => {
    sessionEntries = [];
    const requestedConfig = buildSessionConfig({
      slug: 'requested-edge',
      sessionName: 'Requested Edge Session',
    });
    mockFetchSessionFromRegistry.mockResolvedValue(requestedConfig);
    mockUpsertSessionRegistryCache.mockImplementation((adminFixtureOptions) => {
      const config = presentFixture(presentFixture(adminFixtureOptions).config);
      sessionEntries = [[fixtureString(config.slug), config]];
    });

    await renderAdminPage({
      initialSessionId: 'requested-edge',
      initialRegistryChainId: '84532',
    });

    await clickAndSettle(screen.getByRole('button', { name: 'Refresh sessions' }));

    await waitFor(() => {
      expect(mockFetchSessionFromRegistry).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: 84532,
          slug: 'requested-edge',
          providerLike: null,
          account: '',
          lit: null,
          bootstrapRpc: true,
        }),
      );
      expect(mockUpsertSessionRegistryCache).toHaveBeenCalledWith({
        config: requestedConfig,
      });
      expect(screen.getByTestId(E2E_TESTIDS.ADMIN_SESSION_SELECT)).toHaveValue('requested-edge');
    });
    expect(mockGetAllSessionEntries).toHaveBeenCalled();
  });

  it('subscribes and unsubscribes the registry cache update listener with the same callback', async () => {
    const addEventListenerSpy = jest.spyOn(window, 'addEventListener');
    const removeEventListenerSpy = jest.spyOn(window, 'removeEventListener');
    try {
      const { unmount } = await renderAdminPage();

      const addCall = addEventListenerSpy.mock.calls.find(
        ([eventName]) => eventName === SESSION_REGISTRY_CACHE_UPDATED_EVENT,
      );
      expect(addCall).toBeTruthy();

      unmount();

      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        SESSION_REGISTRY_CACHE_UPDATED_EVENT,
        presentFixture(addCall)[1],
      );
    } finally {
      addEventListenerSpy.mockRestore();
      removeEventListenerSpy.mockRestore();
    }
  });

  it('preserves decrypted encrypted fields across equivalent registry cache refreshes', async () => {
    const { encryptedFieldsUtils } = jest.mocked(
      require('../../utilities/crypto/encryptedFields.js') as typeof import('../../utilities/crypto/encryptedFields'),
    );
    const firstEnvelope = {
      ciphertext: 'cipher-openai',
      metadata: {
        chainId: 84532,
        resource: 'admin',
      },
      recipients: [
        {
          type: 'lit',
          lit: {
            ciphertext: 'wrapped-key',
            chain: 'baseSepolia',
          },
        },
      ],
    };
    const clonedEnvelope = {
      recipients: [
        {
          lit: {
            chain: 'baseSepolia',
            ciphertext: 'wrapped-key',
          },
          type: 'lit',
        },
      ],
      metadata: {
        resource: 'admin',
        chainId: 84532,
      },
      ciphertext: 'cipher-openai',
    };
    encryptedFieldsUtils.resolveEncryptedValue.mockResolvedValue({
      value: 'admin-openai-secret',
      status: 'encrypted',
      encryptedAvailable: true,
    });
    sessionEntries = [
      [
        'edge',
        buildSessionConfig({
          encryptedFields: {
            'ai.providers.openai.apiKey': firstEnvelope,
          },
        }),
      ],
    ];

    await renderAdminPage();

    const decryptButton = (await screen.findAllByRole('button', { name: 'Decrypt' })).find(
      (button) => button.getAttribute('title') === 'Decrypt fields (wallet signature prompts)',
    );
    expect(decryptButton).toBeTruthy();
    fireEvent.click(presentFixture(decryptButton));

    expect(await screen.findByText('admin-openai-secret')).toBeInTheDocument();
    expect(encryptedFieldsUtils.resolveEncryptedValue).toHaveBeenCalledTimes(1);

    sessionEntries = [
      [
        'edge',
        buildSessionConfig({
          encryptedFields: {
            'ai.providers.openai.apiKey': clonedEnvelope,
          },
        }),
      ],
    ];
    act(() => {
      window.dispatchEvent(new Event(SESSION_REGISTRY_CACHE_UPDATED_EVENT));
    });

    await waitFor(() => {
      expect(screen.getByText('admin-openai-secret')).toBeInTheDocument();
    });
    expect(encryptedFieldsUtils.resolveEncryptedValue).toHaveBeenCalledTimes(1);
  });
});
