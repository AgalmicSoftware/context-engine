import { fixtureRecord } from '../../utilities/web3/web3.testUtils';
import { presentFixture } from './sbtFixtures.testUtils';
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

describe('SBTsList refresh render timing', () => {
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
  it('keeps loaded cards visible while section-header spinner runs and applies hide hysteresis', async () => {
    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');
    const alphaAddress = '0x00000000000000000000000000000000000000a1';
    const liveCache = {
      84532: {
        sbtList: {
          [alphaAddress.toLowerCase()]: {
            sbtAddress: alphaAddress,
            slug: 'alpha',
            sbtInfo: {
              name: 'Alpha Live Badge',
              description: 'visible while refresh runs',
              sessionSlug: 'alpha',
              mintingEndTime: 0,
            },
            mintedAddresses: [],
            burnedAddresses: [],
            countsLoaded: true,
            blockNumber: 1100,
          },
        },
        lastBlock: 1100,
      },
    };

    let alphaReadCount = 0;
    let resolveSecondRead: ((value: unknown) => void) | undefined;
    const secondRead = new Promise((resolve) => {
      resolveSecondRead = resolve;
    });

    mockReadCache.mockImplementation(async (_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized !== 'alpha') return { 84532: { sbtList: {}, lastBlock: 0 } };
      alphaReadCount += 1;
      if (alphaReadCount === 1) return liveCache;
      return secondRead;
    });

    const { rerender } = render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug="alpha"
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Alpha Live Badge')).toBeInTheDocument();
    });

    rerender(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug="alpha"
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={1}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Alpha Live Badge')).toBeInTheDocument();
    });
    expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
    expect(screen.getByText('Alpha Live Badge')).toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
    expect(screen.getByText('Alpha Live Badge')).toBeInTheDocument();

    await act(async () => {
      presentFixture<(value: unknown) => void>(resolveSecondRead)(liveCache);
      await Promise.resolve();
    });

    expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.queryByTestId('section-spinner-live')).not.toBeInTheDocument();
        expect(screen.getByText('Alpha Live Badge')).toBeInTheDocument();
      },
      { timeout: 2500 },
    );
  });

  it('does not disable admin refresh controls during revision-only cache refresh ticks', async () => {
    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');
    const alphaAddress = '0x00000000000000000000000000000000000000a1';
    const liveCache = {
      84532: {
        sbtList: {
          [alphaAddress.toLowerCase()]: {
            sbtAddress: alphaAddress,
            slug: 'alpha',
            sbtInfo: {
              name: 'Alpha Stable Badge',
              description: 'keeps controls enabled',
              sessionSlug: 'alpha',
              mintingEndTime: 0,
            },
            mintedAddresses: [],
            burnedAddresses: [],
            countsLoaded: true,
            blockNumber: 1100,
          },
        },
        lastBlock: 1100,
      },
    };

    let alphaReadCount = 0;
    let resolveSecondRead: ((value: unknown) => void) | undefined;
    const secondRead = new Promise((resolve) => {
      resolveSecondRead = resolve;
    });

    mockReadCache.mockImplementation(async (_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized !== 'alpha') return { 84532: { sbtList: {}, lastBlock: 0 } };
      alphaReadCount += 1;
      if (alphaReadCount === 1) return liveCache;
      return secondRead;
    });

    const { rerender } = render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug="alpha"
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Alpha Stable Badge')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Group list settings/i }));
    const refreshButton = screen.getByRole('button', { name: /Refresh/i });
    const clearCacheButton = screen.getByRole('button', { name: /Clear Cache/i });
    expect(refreshButton).not.toBeDisabled();
    expect(clearCacheButton).not.toBeDisabled();

    rerender(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug="alpha"
        loginComplete
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={1}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Alpha Stable Badge')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Refresh/i })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /Clear Cache/i })).not.toBeDisabled();

    await act(async () => {
      presentFixture<(value: unknown) => void>(resolveSecondRead)(liveCache);
      await Promise.resolve();
    });
  });

  it('keeps empty-state copy stable during background refresh after first load settles', async () => {
    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');
    const emptyCache = {
      84532: {
        sbtList: {},
        lastBlock: 1100,
      },
    };
    let alphaReadCount = 0;
    let resolveSecondRead: ((value: unknown) => void) | undefined;
    const secondRead = new Promise((resolve) => {
      resolveSecondRead = resolve;
    });

    mockReadCache.mockImplementation(async (_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized !== 'alpha') return emptyCache;
      alphaReadCount += 1;
      if (alphaReadCount === 1) return emptyCache;
      return secondRead;
    });

    const { rerender } = render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug="alpha"
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    });
    await waitFor(
      () => {
        expect(screen.getByText('No live groups.')).toBeInTheDocument();
      },
      { timeout: 2500 },
    );

    rerender(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug="alpha"
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={1}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
      expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('No live groups.')).not.toBeInTheDocument();

    await act(async () => {
      presentFixture<(value: unknown) => void>(resolveSecondRead)(emptyCache);
      await Promise.resolve();
    });
  });

  it('in list-mode all-groups keeps loading hint active when readiness is false and cache has watermark progress', async () => {
    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');
    mockReadSessionScanScope.mockReturnValue('list');
    mockReadSessionScanSlugs.mockReturnValue(['alpha']);

    const watermarkEmptyCache = {
      84532: {
        sbtList: {},
        lastBlock: 1100,
      },
    };

    mockReadCache.mockImplementation(async (_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized !== 'alpha') return { 84532: { sbtList: {}, lastBlock: 0 } };
      return watermarkEmptyCache;
    });

    render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady={false}
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await openSessionSelector();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
      expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1400));
    });

    expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
    expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    expect(screen.queryByText('No live groups.')).not.toBeInTheDocument();
  });

  it('in list-mode all-groups suppresses empty-state copy during revision-only refresh from empty baseline', async () => {
    localStorage.removeItem('dg:sbt:fullScanInProgress:alpha');
    localStorage.removeItem('dg:sbt:deferredFullScanNeeded:alpha');
    mockReadSessionScanScope.mockReturnValue('list');
    mockReadSessionScanSlugs.mockReturnValue(['alpha']);

    const emptyCache = {
      84532: {
        sbtList: {},
        lastBlock: 1100,
      },
    };
    let alphaReadCount = 0;
    let resolveSecondRead: ((value: unknown) => void) | undefined;
    const secondRead = new Promise((resolve) => {
      resolveSecondRead = resolve;
    });

    mockReadCache.mockImplementation(async (_namespace, slug) => {
      const normalized = String(slug || '')
        .trim()
        .toLowerCase();
      if (normalized !== 'alpha') return emptyCache;
      alphaReadCount += 1;
      if (alphaReadCount === 1) return emptyCache;
      return secondRead;
    });

    const { rerender } = render(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={0}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(
      () => {
        expect(screen.getByText('No live groups.')).toBeInTheDocument();
      },
      { timeout: 2500 },
    );

    rerender(
      <SBTsList
        provider="mock"
        network={{ id: 84532, name: 'Base Sepolia' }}
        account=""
        sessionSlug=""
        loginComplete
        embeddedMode
        toggleLoginModal={jest.fn()}
        sbtCacheRevision={1}
        onRequestSbtCacheRefresh={jest.fn()}
        isSBTCacheReady
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
      expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('No live groups.')).not.toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1300));
    });

    expect(screen.getByTestId('section-spinner-live')).toBeInTheDocument();
    expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    expect(screen.queryByText('No live groups.')).not.toBeInTheDocument();

    await act(async () => {
      presentFixture<(value: unknown) => void>(resolveSecondRead)(emptyCache);
      await Promise.resolve();
    });
  });
});
