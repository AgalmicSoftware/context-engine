import { fixtureRecord } from '../../utilities/web3/web3.testUtils';
import { readCacheFixture } from './sbtFixtures.testUtils';
import type { SbtListMockTypes } from './SBTsList.loadingStatus.testUtils';
const testGlobal: typeof globalThis & { CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP?: number } = globalThis;
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SBTsList from './SBTsList';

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

describe('SBTsList settings panel', () => {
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

  it('renders expanded settings panel above the session universe section', async () => {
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
        isSBTCacheReady={false}
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    const settingsButton = await screen.findByRole('button', { name: /Group list settings/i });
    expect(screen.queryByTestId('session-selector-panel')).not.toBeInTheDocument();
    fireEvent.click(settingsButton);

    const settingsLabel = await screen.findByText(/Exclude Password-Locked Groups/i);
    const universePanel = await screen.findByTestId('session-selector-panel');
    const universeLabel = screen.getByText(/^Sessions$/i);
    const position = settingsLabel.compareDocumentPosition(universeLabel);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(universePanel).toBeInTheDocument();
  });

  it('uses a local Sessions cog in embedded all-groups view to reveal the selector inline', async () => {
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
        isSBTCacheReady={false}
        refreshSbtData={jest.fn()}
        latestBlockNumber={0}
        allSessionsMode
        embeddedMode
        ensureLightSbtDiscovery={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /Group list settings/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('session-selector-toggle')).toHaveAttribute('aria-label', 'Show session selector');
    expect(screen.queryByTestId('session-selector-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('session-selector-toggle'));

    expect(await screen.findByTestId('session-selector-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
  });
});
