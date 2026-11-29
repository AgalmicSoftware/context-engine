import { fixtureRecord } from '../../utilities/web3/web3.testUtils';
import type { SbtListMockTypes } from './SBTsList.loadingStatus.testUtils';
import { readCacheFixture } from './sbtFixtures.testUtils';
const testGlobal: typeof globalThis & { CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP?: number } = globalThis;
import React, { act } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SBTsList from './SBTsList';
import { writeGlobalSessionSelection } from '../../utilities/session/globalSessionState.js';
import { upsertCachedSessionWorkerConfig } from '../../utilities/session/sessionWorkerConfigCache.js';
import { buildSbtDetailPath } from '../../utilities/sbt/sbtDetailPath.js';
import { sbtsListPath } from '../../utilities/ui/terminology.js';

var mockGetRelevantBlockWindowForFilter: SbtListMockTypes['mockGetRelevantBlockWindowForFilter'] = jest.fn();
var mockGetGroupPasswordHash: SbtListMockTypes['mockGetGroupPasswordHash'] = jest.fn();
var mockGetAllSessionEntries: SbtListMockTypes['mockGetAllSessionEntries'] = jest.fn();
var mockGetDemoSessionConfigBySlug: SbtListMockTypes['mockGetDemoSessionConfigBySlug'] = jest.fn();
var mockGetSessionChainId: SbtListMockTypes['mockGetSessionChainId'] = jest.fn();
var mockGetSessionConfigBySlug: SbtListMockTypes['mockGetSessionConfigBySlug'] = jest.fn();
var mockGetSessionLists: SbtListMockTypes['mockGetSessionLists'] = jest.fn();
var mockGetSessionSlugByName: SbtListMockTypes['mockGetSessionSlugByName'] = jest.fn();
var mockNormalizeSessionSlug: SbtListMockTypes['mockNormalizeSessionSlug'] = jest.fn();
var mockSessionRegistryGetAllSessionEntries: SbtListMockTypes['mockSessionRegistryGetAllSessionEntries'] = jest.fn();
var mockSessionRegistryReadCache: SbtListMockTypes['mockSessionRegistryReadCache'] = jest.fn();
var mockReadSessionScanScope: SbtListMockTypes['mockReadSessionScanScope'] = jest.fn();
var mockReadSessionScanSlugs: SbtListMockTypes['mockReadSessionScanSlugs'] = jest.fn();
var mockCreateGroup: jest.MockedFunction<
  (props: React.ComponentProps<typeof import('./CreateSBTGroup').default>) => void
> = jest.fn();
const mockSBTPage: jest.MockedFunction<(props: React.ComponentProps<typeof import('./SBTPage').default>) => void> =
  jest.fn();
const mockTagModal: jest.MockedFunction<
  (props: React.ComponentProps<typeof import('../TagPage/TagModal').default>) => void
> = jest.fn();

var mockPeekCacheSync: SbtListMockTypes['mockPeekCacheSync'] = jest.fn();
var mockReadCache: SbtListMockTypes['mockReadCache'] = jest.fn();
var mockRemoveCache: SbtListMockTypes['mockRemoveCache'] = jest.fn();
var mockWriteCache: SbtListMockTypes['mockWriteCache'] = jest.fn();
var mockListNamespaceEntriesSync: SbtListMockTypes['mockListNamespaceEntriesSync'] = jest.fn();
const ORIGINAL_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP = testGlobal.CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP;

jest.mock('./SBTPage', () => (props: React.ComponentProps<typeof import('./SBTPage').default>) => {
  mockSBTPage(props);
  return (
    <div data-testid="mock-sbt-page">
      <button type="button" data-testid="mock-sbt-nested-button">
        Nested Action
      </button>
      <div role="button" tabIndex={0} data-testid="mock-sbt-ignore-nav" data-featured-card-ignore-nav="true">
        Nested Custom Action
      </div>
    </div>
  );
});
jest.mock('./CreateSBTGroup', () => {
  const React: typeof import('react') = require('react');
  return function MockCreateGroup(props: React.ComponentProps<typeof import('./CreateSBTGroup').default>) {
    mockCreateGroup(props);
    return React.createElement('div', { 'data-testid': 'create-group-panel' }, 'Create Group Panel');
  };
});
jest.mock('../TagPage/TagModal', () => (props: React.ComponentProps<typeof import('../TagPage/TagModal').default>) => {
  mockTagModal(props);
  if (!props.isOpen) return null;
  return <div data-testid="mock-tag-modal">{props.activeTag}</div>;
});

jest.mock('../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  default: {
    getRelevantBlockWindowForFilter: (...args: Parameters<typeof mockGetRelevantBlockWindowForFilter>) =>
      mockGetRelevantBlockWindowForFilter(...args),
    getGroupPasswordHash: (...args: Parameters<typeof mockGetGroupPasswordHash>) => mockGetGroupPasswordHash(...args),
  },
  getAllSessionEntries: (...args: Parameters<typeof mockGetAllSessionEntries>) => mockGetAllSessionEntries(...args),
  getDemoSessionConfigBySlug: (...args: Parameters<typeof mockGetDemoSessionConfigBySlug>) =>
    mockGetDemoSessionConfigBySlug(...args),
  getSessionChainId: (...args: Parameters<typeof mockGetSessionChainId>) => mockGetSessionChainId(...args),
  getSessionConfigBySlug: (...args: Parameters<typeof mockGetSessionConfigBySlug>) =>
    mockGetSessionConfigBySlug(...args),
  getSessionLists: (...args: Parameters<typeof mockGetSessionLists>) => mockGetSessionLists(...args),
  getSessionSlugByName: (...args: Parameters<typeof mockGetSessionSlugByName>) => mockGetSessionSlugByName(...args),
  normalizeSessionSlug: (...args: Parameters<typeof mockNormalizeSessionSlug>) => mockNormalizeSessionSlug(...args),
}));

jest.mock('../../utilities/session/sessionNaming.js', () => {
  const actual = jest.requireActual<typeof import('../../utilities/session/sessionNaming.js')>(
    '../../utilities/session/sessionNaming.js',
  );
  return {
    ...actual,
    normalizeSessionSlug: (...args: Parameters<typeof mockNormalizeSessionSlug>) =>
      typeof mockNormalizeSessionSlug === 'function'
        ? mockNormalizeSessionSlug(...args)
        : actual.normalizeSessionSlug(...args),
  };
});

jest.mock('../../utilities/cache/cacheScripts.js', () => ({
  listNamespaceEntriesSync: (...args: Parameters<typeof mockListNamespaceEntriesSync>) =>
    mockListNamespaceEntriesSync(...args),
  peekCacheSync: (...args: Parameters<typeof mockPeekCacheSync>) => mockPeekCacheSync(...args),
  readCache: (...args: Parameters<typeof mockReadCache>) => mockReadCache(...args),
  removeCache: (...args: Parameters<typeof mockRemoveCache>) => mockRemoveCache(...args),
  writeCache: (...args: Parameters<typeof mockWriteCache>) => mockWriteCache(...args),
}));

jest.mock('../../utilities/arweave/arweaveUrls.js', () => ({
  buildArweaveGatewayUrlCandidates: jest.fn((value = '') => [String(value || '').trim()]),
  normalizeArweaveUrl: jest.fn((value = '') => String(value || '').trim()),
}));

jest.mock('../../utilities/web3/sessionRegistry.js', () => ({
  SESSION_REGISTRY_CACHE_UPDATED_EVENT: 'ce:session-registry-cache-updated',
  sessionRegistryStore: {
    getAllSessionEntries: (...args: Parameters<typeof mockSessionRegistryGetAllSessionEntries>) =>
      mockSessionRegistryGetAllSessionEntries(...args),
    getSessionConfig: (...args: Parameters<typeof mockGetSessionConfigBySlug>) => mockGetSessionConfigBySlug(...args),
    readCache: (...args: Parameters<typeof mockSessionRegistryReadCache>) => mockSessionRegistryReadCache(...args),
  },
}));

jest.mock('../../utilities/session/sessionScanScope.js', () => ({
  readSessionScanScope: (...args: Parameters<typeof mockReadSessionScanScope>) => mockReadSessionScanScope(...args),
  readSessionScanSlugs: (...args: Parameters<typeof mockReadSessionScanSlugs>) => mockReadSessionScanSlugs(...args),
}));

jest.mock('../../variables/demo/demo_sessions.json', () => ({
  general: { slug: '', sessionName: 'Context Engine' },
  legacyReading: { slug: 'reading-group', sessionName: 'Reading Group' },
  rxc: { slug: 'rxc', sessionName: 'Weyl v. Yarvin Debate' },
  legacyEdge: { slug: 'legacy-edge', sessionName: 'Legacy Edge' },
  test: { slug: 'test', sessionName: 'test' },
  customUniverseSession: { slug: 'custom-universe-session', sessionName: 'custom universe session' },
}));

jest.mock('../../utilities/session/sessionDemoCompat.js', () => {
  const actual = jest.requireActual<typeof import('../../utilities/session/sessionDemoCompat.js')>(
    '../../utilities/session/sessionDemoCompat.js',
  );
  const demoSessionMap = {
    general: { slug: '', sessionName: 'Context Engine' },
    legacyReading: { slug: 'reading-group', sessionName: 'Reading Group' },
    rxc: { slug: 'rxc', sessionName: 'Weyl v. Yarvin Debate' },
    legacyEdge: { slug: 'legacy-edge', sessionName: 'Legacy Edge' },
    test: { slug: 'test', sessionName: 'test' },
    customUniverseSession: { slug: 'custom-universe-session', sessionName: 'custom universe session' },
  };
  return {
    ...actual,
    getDemoSessionMap: () => demoSessionMap,
    getBaselineDemoSessionSlugs: () => ['', 'reading-group', 'rxc', 'legacy-edge', 'test'],
    getBaselineDemoPlaceholderSlugs: () => ['reading-group', 'rxc', 'legacy-edge', 'test'],
  };
});

const setupGroupMocks = () => {
  mockNormalizeSessionSlug.mockImplementation((value = '') =>
    String(value || '')
      .trim()
      .toLowerCase(),
  );
  mockGetAllSessionEntries.mockReturnValue([
    ['alpha', { slug: 'alpha' }],
    ['beta', { slug: 'beta' }],
  ]);
  mockSessionRegistryGetAllSessionEntries.mockReturnValue([
    ['alpha', { slug: 'alpha' }],
    ['beta', { slug: 'beta' }],
  ]);
  mockSessionRegistryReadCache.mockImplementation(() => {
    const entries = mockSessionRegistryGetAllSessionEntries();
    if (!Array.isArray(entries) || entries.length <= 0) return null;
    const sessions = Object.fromEntries(entries.map(([slug, config]) => [slug, fixtureRecord(config)]));
    return {
      sessions,
      groups: sessions,
      sessionsById: {},
    };
  });
  mockGetSessionChainId.mockReturnValue(84532);
  mockGetSessionLists.mockReturnValue({ featured_SBTs_LIST: [], ignored_SBTs_LIST: [] });
  mockReadSessionScanScope.mockReturnValue('all');
  mockReadSessionScanSlugs.mockReturnValue([]);
  mockGetSessionSlugByName.mockImplementation((sessionName) => {
    const normalized = String(sessionName || '')
      .trim()
      .toLowerCase();
    if (normalized === 'alpha') return 'alpha';
    if (normalized === 'beta') return 'beta';
    if (normalized === 'general' || normalized === 'context engine') return '';
    return '';
  });
  mockGetDemoSessionConfigBySlug.mockImplementation((slug) => {
    const normalized = String(slug || '')
      .trim()
      .toLowerCase();
    if (normalized === 'edge') {
      return {
        slug: 'edge',
        sessionName: 'Edge 2025',
      };
    }
    return null;
  });
  mockGetSessionConfigBySlug.mockImplementation((slug) => {
    const normalized = String(slug || '')
      .trim()
      .toLowerCase();
    if (normalized === 'alpha') {
      return {
        sessionName: 'Alpha',
        blockLimits: { start: 1000 },
        corsWorkerUrl: 'https://worker.example',
      };
    }
    if (normalized === 'beta') {
      return {
        sessionName: 'Beta',
        blockLimits: { start: 2000 },
        corsWorkerUrl: 'https://worker.example',
      };
    }
    if (normalized === 'custom-universe-session') {
      return {
        sessionName: 'custom universe session',
        blockLimits: { start: 3000 },
        corsWorkerUrl: 'https://worker.example',
      };
    }
    return {
      sessionName: normalized || 'General',
      blockLimits: { start: 1 },
      corsWorkerUrl: 'https://worker.example',
    };
  });
  mockPeekCacheSync.mockImplementation((_namespace, slug) => {
    const normalized = String(slug || '')
      .trim()
      .toLowerCase();
    if (normalized === 'alpha') {
      return {
        84532: { lastBlock: 1050, sbtList: {} },
      };
    }
    if (normalized === 'beta') {
      return {
        84532: { lastBlock: 2060, sbtList: {} },
      };
    }
    return {
      84532: { lastBlock: 0, sbtList: {} },
    };
  });
  mockReadCache.mockResolvedValue({
    84532: {
      sbtList: {},
      lastBlock: 0,
    },
  });
  mockListNamespaceEntriesSync.mockReturnValue([]);
  mockGetRelevantBlockWindowForFilter.mockImplementation(
    async (slugInput: Parameters<typeof mockGetRelevantBlockWindowForFilter>[0]) => {
      const normalized = String(
        slugInput && typeof slugInput === 'object' ? readCacheFixture(slugInput, ['slug']) || '' : slugInput || '',
      )
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') return { fromBlock: 1000, toBlock: 1100 };
      if (normalized === 'beta') return { fromBlock: 2000, toBlock: 2200 };
      return { fromBlock: 1, toBlock: 1 };
    },
  );
};

const SESSION_SELECTOR_PANEL_TEST_ID = 'session-selector-panel';
const SESSION_SELECTOR_TOGGLE_TEST_ID = 'session-selector-toggle';

const openSessionSelector = async () => {
  if (screen.queryByTestId(SESSION_SELECTOR_PANEL_TEST_ID)) {
    return screen.getByTestId(SESSION_SELECTOR_PANEL_TEST_ID);
  }

  const settingsButton = screen.queryByRole('button', { name: /Group list settings/i });
  if (settingsButton) {
    fireEvent.click(settingsButton);
  } else {
    fireEvent.click(await screen.findByTestId(SESSION_SELECTOR_TOGGLE_TEST_ID));
  }

  return screen.findByTestId(SESSION_SELECTOR_PANEL_TEST_ID);
};

describe('SBTsList session chip progress display', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateGroup.mockReset();
    setupGroupMocks();
    testGlobal.CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP = 50;
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('dg:lastActiveSbtGroup', 'alpha');
    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.setItem('dg:sbt:fullScanInProgress:beta', 'true');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    if (typeof ORIGINAL_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP === 'undefined') {
      try {
        delete testGlobal.CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP;
      } catch (_) {}
    } else {
      testGlobal.CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP = ORIGINAL_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP;
    }
  });
  it('renders General chip label with dedicated styling', async () => {
    mockGetAllSessionEntries.mockReturnValue([
      ['general', { slug: '' }],
      ['alpha', { slug: 'alpha' }],
    ]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([
      ['general', { slug: '' }],
      ['alpha', { slug: 'alpha' }],
    ]);

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    const generalChip = await screen.findByTestId('session-chip-general');
    expect(screen.getByRole('button', { name: 'General' })).toBeInTheDocument();
    expect(generalChip).toHaveClass('chipGeneral');
  });

  it('marks loaded vs unloaded session chips using cache presence', async () => {
    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:fullScanInProgress:beta');
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') return { 84532: { lastBlock: 1050, sbtList: {} } };
      if (normalized === 'beta') return null;
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    const alphaChip = await screen.findByTestId('session-chip-alpha');
    const betaChip = await screen.findByTestId('session-chip-beta');
    expect(alphaChip).toHaveAttribute('data-session-loaded', 'true');
    expect(alphaChip).toHaveClass('chipLoaded');
    expect(betaChip).toHaveAttribute('data-session-loaded', 'false');
    expect(betaChip).toHaveClass('chipUnloaded');
  });

  it('shows per-session chip progress bars while sessions are still loading', async () => {
    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-wrap-alpha')).toBeInTheDocument();
    });

    const chipButton = screen.getByTestId('session-chip-alpha');
    const progressTrack = screen.getByTestId('session-chip-progress-track-alpha');
    const progressFill = screen.getByTestId('session-chip-progress-fill-alpha');
    const progressText = screen.getByTestId('session-chip-progress-text-alpha');

    expect(progressTrack).toBeInTheDocument();
    expect(progressFill).toBeInTheDocument();
    expect(progressText.textContent || '').toMatch(/remaining|synced|syncing/i);
    expect(chipButton.style.getPropertyValue('--ce-chip-progress-width')).toMatch(/%/);
  });

  it('prefers live session scan progress over the cached watermark while loading', async () => {
    mockGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:fullScanInProgress:beta');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        sbtScanProgressBySlug={{
          alpha: {
            currentBlock: 1085,
            latestBlock: 1100,
          },
        }}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^15 remaining$/);
    });
    expect(mockGetRelevantBlockWindowForFilter).not.toHaveBeenCalled();
  });

  it('falls back to cached session progress after live scan progress clears', async () => {
    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    const baseProps = {
      provider: 'mock',
      network: { id: 84532, name: 'Base Sepolia' },
      account: '',
      sessionSlug: '',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sbtCacheRevision: 0,
      onRequestSbtCacheRefresh: jest.fn(),
      isSBTCacheReady: true,
      refreshSbtData: jest.fn(),
      latestBlockNumber: 0,
      allSessionsMode: true,
      embeddedMode: true,
      ensureLightSbtDiscovery: jest.fn(),
    };

    const { rerender } = render(
      <SBTsList
        {...baseProps}
        sbtScanProgressBySlug={{
          alpha: {
            currentBlock: 1085,
            latestBlock: 1100,
          },
        }}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^15 remaining$/);
    });

    rerender(<SBTsList {...baseProps} sbtScanProgressBySlug={{}} />);

    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^50 remaining$/);
    });
  });

  it('hides chip progress after scan completion even if bridged live progress is still available', async () => {
    let alphaLastBlock = 1050;
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: alphaLastBlock, sbtList: {} } };
      }
      if (normalized === 'beta') {
        return { 84532: { lastBlock: 2060, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });

    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    const baseProps = {
      provider: 'mock',
      network: { id: 84532, name: 'Base Sepolia' },
      account: '',
      sessionSlug: '',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sbtCacheRevision: 0,
      onRequestSbtCacheRefresh: jest.fn(),
      isSBTCacheReady: true,
      refreshSbtData: jest.fn(),
      latestBlockNumber: 0,
      allSessionsMode: true,
      embeddedMode: true,
      ensureLightSbtDiscovery: jest.fn(),
    };

    const { rerender } = render(
      <SBTsList
        {...baseProps}
        sbtScanProgressBySlug={{
          alpha: {
            currentBlock: 1099,
            latestBlock: 1100,
          },
        }}
      />,
    );

    await openSessionSelector();
    expect(screen.queryByTestId('session-chip-progress-text-alpha')).not.toBeInTheDocument();

    rerender(<SBTsList {...baseProps} sbtScanProgressBySlug={{}} />);

    expect(screen.queryByTestId('session-chip-progress-text-alpha')).not.toBeInTheDocument();

    alphaLastBlock = 1100;
    rerender(<SBTsList {...baseProps} sbtCacheRevision={1} sbtScanProgressBySlug={{}} />);

    expect(screen.queryByTestId('session-chip-progress-text-alpha')).not.toBeInTheDocument();
  });

  it('keeps chip progress visibility sticky for 5 seconds after loading settles', async () => {
    let alphaLastBlock = 1050;
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: alphaLastBlock, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });

    const baseProps = {
      provider: 'mock',
      network: { id: 84532, name: 'Base Sepolia' },
      account: '',
      sessionSlug: '',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sbtCacheRevision: 0,
      onRequestSbtCacheRefresh: jest.fn(),
      isSBTCacheReady: true,
      refreshSbtData: jest.fn(),
      latestBlockNumber: 0,
      allSessionsMode: true,
      embeddedMode: true,
      ensureLightSbtDiscovery: jest.fn(),
    };

    const { rerender } = render(<SBTsList {...baseProps} />);

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-wrap-alpha')).toBeInTheDocument();
    });

    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');
    alphaLastBlock = 1100;
    rerender(<SBTsList {...baseProps} sbtCacheRevision={1} />);

    expect(screen.getByTestId('session-chip-progress-wrap-alpha')).toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
    });
    expect(screen.getByTestId('session-chip-progress-wrap-alpha')).toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('session-chip-progress-wrap-alpha')).not.toBeInTheDocument();
    });
  }, 15000);

  it('uses session startBlock as current progress baseline when cache lastBlock is zero', async () => {
    mockGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: 0, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });
    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^100 remaining$/);
    });
  });

  it('refresh updates chip remaining count using a forced latest-block read', async () => {
    mockGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: 0, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });

    let forcedLatestCallCount = 0;
    mockGetRelevantBlockWindowForFilter.mockImplementation(
      async (groupRef: Parameters<typeof mockGetRelevantBlockWindowForFilter>[0]) => {
        const forceFlag = !!(
          groupRef &&
          typeof groupRef === 'object' &&
          readCacheFixture(groupRef, ['__forceLatestBlock']) === true
        );
        if (forceFlag) {
          forcedLatestCallCount += 1;
          return { fromBlock: 1000, toBlock: 1200 };
        }
        return { fromBlock: 1000, toBlock: 1100 };
      },
    );

    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode={false}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^100 remaining$/);
    });
    expect(forcedLatestCallCount).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));

    await waitFor(() => {
      expect(forcedLatestCallCount).toBeGreaterThanOrEqual(1);
      expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^200 remaining$/);
    });
  });

  it('skips passive latest-block research when MainSite reports realtime SBT listener coverage', async () => {
    mockGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: 1000, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });

    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        sbtRealtimeCoverageBySlug={{ alpha: true }}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-progress-wrap-alpha')).toBeInTheDocument();
    });
    expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^Syncing$/);
    expect(mockGetRelevantBlockWindowForFilter).not.toHaveBeenCalled();
  });

  it('rechecks passive latest-block research only after the configured 50-block step', async () => {
    mockGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);

    let alphaLastBlock = 1000;
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: alphaLastBlock, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });
    mockGetRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1000, toBlock: 1100 });

    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    const baseProps = {
      provider: 'mock',
      network: { id: 84532, name: 'Base Sepolia' },
      account: '',
      sessionSlug: '',
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sbtCacheRevision: 0,
      onRequestSbtCacheRefresh: jest.fn(),
      isSBTCacheReady: true,
      refreshSbtData: jest.fn(),
      latestBlockNumber: 0,
      allSessionsMode: true,
      embeddedMode: true,
      ensureLightSbtDiscovery: jest.fn(),
    };

    const { rerender } = render(<SBTsList {...baseProps} />);

    await openSessionSelector();
    await waitFor(() => {
      expect(mockGetRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);
    });

    alphaLastBlock = 1049;
    rerender(<SBTsList {...baseProps} sbtCacheRevision={1} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGetRelevantBlockWindowForFilter).toHaveBeenCalledTimes(1);

    alphaLastBlock = 1050;
    rerender(<SBTsList {...baseProps} sbtCacheRevision={2} />);

    await waitFor(() => {
      expect(mockGetRelevantBlockWindowForFilter).toHaveBeenCalledTimes(2);
    });
  });

  it('uses async cache-read metadata to clear stale chip remaining counts after cards load', async () => {
    mockGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);
    mockSessionRegistryGetAllSessionEntries.mockReturnValue([['alpha', { slug: 'alpha' }]]);

    const alphaAddress = '0x0000000000000000000000000000000000000a11';
    mockPeekCacheSync.mockImplementation((_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized === 'alpha') {
        return { 84532: { lastBlock: 0, sbtList: {} } };
      }
      return { 84532: { lastBlock: 0, sbtList: {} } };
    });
    mockReadCache.mockImplementation(async (_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized !== 'alpha') {
        return { 84532: { sbtList: {}, lastBlock: 0 } };
      }
      return {
        84532: {
          lastBlock: 1100,
          sbtList: {
            [alphaAddress.toLowerCase()]: {
              sbtAddress: alphaAddress,
              slug: 'alpha',
              sbtInfo: {
                name: 'Alpha Meta Synced Badge',
                description: 'async read metadata should clear stale remaining count',
                sessionSlug: 'alpha',
                sessionSlugExplicit: true,
                mintingEndTime: 0,
              },
              mintedAddresses: [],
              burnedAddresses: [],
              countsLoaded: true,
              blockNumber: 1100,
            },
          },
        },
      };
    });
    mockGetRelevantBlockWindowForFilter.mockImplementation(
      async (slugInput: Parameters<typeof mockGetRelevantBlockWindowForFilter>[0]) => {
        const normalized = String(
          slugInput && typeof slugInput === 'object' ? readCacheFixture(slugInput, ['slug']) || '' : slugInput || '',
        )
          .trim()
          .toLowerCase();
        if (normalized === 'alpha') return { fromBlock: 1000, toBlock: 1100 };
        return { fromBlock: 1, toBlock: 1 };
      },
    );

    localStorage.setItem('dg:sbt:fullScanInProgress:alpha', 'true');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Alpha Meta Synced Badge')).toBeInTheDocument();
    });

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByTestId('session-chip-alpha')).toHaveAttribute('data-session-loaded', 'true');
    });
    expect(screen.getByTestId('session-chip-progress-text-alpha')).toHaveTextContent(/^Synced$/);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5200));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('session-chip-progress-text-alpha')).not.toBeInTheDocument();
    });
  }, 15000);
});
