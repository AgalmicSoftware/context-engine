// Shared harness for SBTsList loading-status coverage.
import { fixtureRecord } from '../../utilities/web3/web3.testUtils';
import React, { act } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SBTsList from './SBTsList';
import { writeGlobalSessionSelection } from '../../utilities/session/globalSessionState.js';
import { upsertCachedSessionWorkerConfig } from '../../utilities/session/sessionWorkerConfigCache.js';
import { sbtsListPath } from '../../utilities/ui/terminology.js';

type ChainGateway = typeof import('../../utilities/web3/chainGateway');
type CacheScripts = typeof import('../../utilities/cache/cacheScripts');
type SessionRegistryStore = (typeof import('../../utilities/web3/sessionRegistry'))['sessionRegistryStore'];
type ConcreteFunction<T extends (...args: never[]) => unknown> = (...args: Parameters<T>) => ReturnType<T>;
type PartialResult<T extends (...args: never[]) => unknown> = (...args: Parameters<T>) => Partial<ReturnType<T>>;
type ScanScope = typeof import('../../utilities/session/sessionScanScope');
const testGlobal: typeof globalThis & { CE_SBT_SYNC_BAR_RESEARCH_BLOCK_STEP?: number } = globalThis;

var mockGetRelevantBlockWindowForFilter: jest.MockedFunction<
  ChainGateway['default']['getRelevantBlockWindowForFilter']
> = jest.fn();
var mockGetGroupPasswordHash: jest.MockedFunction<ChainGateway['default']['getGroupPasswordHash']> = jest.fn();
var mockGetAllSessionEntries: jest.MockedFunction<ChainGateway['getAllSessionEntries']> = jest.fn();
var mockGetDemoSessionConfigBySlug: jest.MockedFunction<ChainGateway['getDemoSessionConfigBySlug']> = jest.fn();
var mockGetSessionChainId: jest.MockedFunction<ChainGateway['getSessionChainId']> = jest.fn();
var mockGetSessionConfigBySlug: jest.MockedFunction<ChainGateway['getSessionConfigBySlug']> = jest.fn();
var mockGetSessionLists: jest.MockedFunction<PartialResult<ChainGateway['getSessionLists']>> = jest.fn();
var mockGetSessionSlugByName: jest.MockedFunction<ChainGateway['getSessionSlugByName']> = jest.fn();
var mockNormalizeSessionSlug: jest.MockedFunction<ChainGateway['normalizeSessionSlug']> = jest.fn();
var mockSessionRegistryGetAllSessionEntries: jest.MockedFunction<SessionRegistryStore['getAllSessionEntries']> =
  jest.fn();
var mockSessionRegistryReadCache: jest.MockedFunction<SessionRegistryStore['readCache']> = jest.fn();
var mockReadSessionScanScope: jest.MockedFunction<ScanScope['readSessionScanScope']> = jest.fn();
var mockReadSessionScanSlugs: jest.MockedFunction<ScanScope['readSessionScanSlugs']> = jest.fn();
var mockCreateGroup: jest.MockedFunction<
  (props: React.ComponentProps<typeof import('./CreateSBTGroup').default>) => void
> = jest.fn();
const mockSBTPage: jest.MockedFunction<(props: React.ComponentProps<typeof import('./SBTPage').default>) => void> =
  jest.fn();
const mockTagModal: jest.MockedFunction<
  (props: React.ComponentProps<typeof import('../TagPage/TagModal').default>) => void
> = jest.fn();

var mockPeekCacheSync: jest.MockedFunction<ConcreteFunction<CacheScripts['peekCacheSync']>> = jest.fn();
var mockReadCache: jest.MockedFunction<ConcreteFunction<CacheScripts['readCache']>> = jest.fn();
var mockRemoveCache: jest.MockedFunction<CacheScripts['removeCache']> = jest.fn();
var mockWriteCache: jest.MockedFunction<CacheScripts['writeCache']> = jest.fn();
var mockListNamespaceEntriesSync: jest.MockedFunction<ConcreteFunction<CacheScripts['listNamespaceEntriesSync']>> =
  jest.fn();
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
  const React = require('react');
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
    normalizeSessionSlug: (value: unknown) =>
      typeof mockNormalizeSessionSlug === 'function'
        ? mockNormalizeSessionSlug(value)
        : actual.normalizeSessionSlug(value),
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
    getSessionConfig: (slug: string) => mockGetSessionConfigBySlug(slug),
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
  const actual = jest.requireActual<typeof import('../../utilities/session/sessionDemoCompat')>(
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

export const setupGroupMocks = () => {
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
  mockGetRelevantBlockWindowForFilter.mockImplementation(async (slugInput: unknown) => {
    const normalized = String(
      slugInput && typeof slugInput === 'object' ? (slugInput as { slug?: unknown }).slug || '' : slugInput || '',
    )
      .trim()
      .toLowerCase();
    if (normalized === 'alpha') return { fromBlock: 1000, toBlock: 1100 };
    if (normalized === 'beta') return { fromBlock: 2000, toBlock: 2200 };
    return { fromBlock: 1, toBlock: 1 };
  });
};

const SESSION_SELECTOR_PANEL_TEST_ID = 'session-selector-panel';
const SESSION_SELECTOR_TOGGLE_TEST_ID = 'session-selector-toggle';

export const openSessionSelector = async () => {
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

export const buildSBTsListProps = (overrides = {}) => ({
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
  ensureLightSbtDiscovery: jest.fn(),
  ...overrides,
});

export const renderSBTsList = (overrides = {}) => render(<SBTsList {...buildSBTsListProps(overrides)} />);

export const setupSBTsListLoadingStatusTestLifecycle = () => {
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
};

export {
  React,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  SBTsList,
  writeGlobalSessionSelection,
  upsertCachedSessionWorkerConfig,
  sbtsListPath,
  mockGetRelevantBlockWindowForFilter,
  mockGetAllSessionEntries,
  mockGetDemoSessionConfigBySlug,
  mockGetSessionChainId,
  mockGetSessionConfigBySlug,
  mockSessionRegistryGetAllSessionEntries,
  mockReadSessionScanScope,
  mockReadSessionScanSlugs,
  mockCreateGroup,
  mockPeekCacheSync,
  mockReadCache,
  mockListNamespaceEntriesSync,
};

export type SbtListMockTypes = {
  mockGetRelevantBlockWindowForFilter: typeof mockGetRelevantBlockWindowForFilter;
  mockGetGroupPasswordHash: typeof mockGetGroupPasswordHash;
  mockGetAllSessionEntries: typeof mockGetAllSessionEntries;
  mockGetDemoSessionConfigBySlug: typeof mockGetDemoSessionConfigBySlug;
  mockGetSessionChainId: typeof mockGetSessionChainId;
  mockGetSessionConfigBySlug: typeof mockGetSessionConfigBySlug;
  mockGetSessionLists: typeof mockGetSessionLists;
  mockGetSessionSlugByName: typeof mockGetSessionSlugByName;
  mockNormalizeSessionSlug: typeof mockNormalizeSessionSlug;
  mockSessionRegistryGetAllSessionEntries: typeof mockSessionRegistryGetAllSessionEntries;
  mockSessionRegistryReadCache: typeof mockSessionRegistryReadCache;
  mockReadSessionScanScope: typeof mockReadSessionScanScope;
  mockReadSessionScanSlugs: typeof mockReadSessionScanSlugs;
  mockPeekCacheSync: typeof mockPeekCacheSync;
  mockReadCache: typeof mockReadCache;
  mockRemoveCache: typeof mockRemoveCache;
  mockWriteCache: typeof mockWriteCache;
  mockListNamespaceEntriesSync: typeof mockListNamespaceEntriesSync;
};
