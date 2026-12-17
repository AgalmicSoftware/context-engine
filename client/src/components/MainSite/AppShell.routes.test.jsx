import { buildQuestionBookmarkHref } from '../Bookmarks/BookmarksPage';
import { KNOWN_SESSIONS } from '../../utilities/session/knownSessionsFile';
import React from 'react';
import fs from 'fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { STALE_CHUNK_RELOAD_STORAGE_KEY } from '../../bootRecovery.js';
import { AppShell, appShellDispatchActions } from './AppShell';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import contractScripts from '../../utilities/web3/chainGateway.js';
import {
  initCacheManager,
  listNamespaceSlugsSync,
  lockChainTextHiddenFromReader,
  peekCacheSync,
  updateCacheAtomic,
} from '../../utilities/cache/cacheScripts.js';
import {
  getDemoSessionConfigBySlug,
  getSessionConfigBySlug,
  normalizeSessionSlug,
} from '../../utilities/web3/chainGateway.js';
import {
  SESSION_REGISTRY_CACHE_UPDATED_EVENT,
  loadGroupRegistryCache,
  sessionRegistryStore,
} from '../../utilities/web3/sessionRegistry.js';
import { FIRST_VISIT_STORAGE_KEY } from '../Onboarding/onboardingConfig.js';
import { FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY } from './sessionFallbackRedirect.js';
import { getPolisDemoQuestionPool } from '../SurveyTool/surveyPolisDemoQuestionPool';
import { createLitHooks, setGlobalLitHooks } from '../../utilities/crypto/litProtocol.js';
import { getDecryptCacheGeneration } from '../../utilities/crypto/cryptography.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile.js';
import { getWorkerCanonicalRouteController } from './workerCanonicalRouteController';
import { SESSION_LINK_HANDLED_STATE } from './sessionEntryRedirect';
import {
  markWorkerCanonicalSessionBootstrapVerified,
  upsertWorkerCanonicalSessionBootstrap,
} from '../../utilities/session/sessionWorkerConfigCache.js';
import {
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';
import { readerViewOfChainText } from '../../utilities/survey/decryptedQuestionReader';
import {
  getWorkerCanonicalCacheReader,
  setWorkerCanonicalCacheReader,
} from '../../utilities/survey/workerCanonicalCacheReader';

const mockAdminPage = jest.fn(() => null);
const mockNavbar = jest.fn(() => null);
const mockMainAreaTabs = jest.fn(() => null);
const mockSponsorPage = jest.fn(() => null);
const mockSessionWizard = jest.fn(() => null);
const mockSurveyPage = jest.fn(() => null);
const mockSurveyTool = jest.fn(() => null);
const mockSessionDocumentsPage = jest.fn(() => null);
const mockOnePageSession = jest.fn(() => null);
const mockSBTPage = jest.fn(() => null);
const mockSBTCreatePage = jest.fn(() => null);
const mockSBTsPage = jest.fn(() => null);
const mockCompareAddresses = jest.fn(() => null);
const mockUserPage = jest.fn(() => null);
const mockTagPage = jest.fn(() => null);
const mockDebateMap = jest.fn(() => null);
const mockPostsPage = jest.fn(() => null);
const ORIGINAL_SESSION_SCAN_SCOPE = globalThis.CE_SESSION_SCAN_SCOPE;
const ORIGINAL_SESSION_SCAN_SLUGS = globalThis.CE_SESSION_SCAN_SLUGS;

const restoreSessionScanGlobals = () => {
  if (typeof ORIGINAL_SESSION_SCAN_SCOPE === 'undefined') {
    try {
      delete globalThis.CE_SESSION_SCAN_SCOPE;
    } catch (_) {}
  } else {
    globalThis.CE_SESSION_SCAN_SCOPE = ORIGINAL_SESSION_SCAN_SCOPE;
  }

  if (typeof ORIGINAL_SESSION_SCAN_SLUGS === 'undefined') {
    try {
      delete globalThis.CE_SESSION_SCAN_SLUGS;
    } catch (_) {}
  } else {
    globalThis.CE_SESSION_SCAN_SLUGS = ORIGINAL_SESSION_SCAN_SLUGS;
  }
};

jest.mock('react-redux', () => ({
  connect: jest.fn((_mapStateToProps, _mapDispatchToProps) => (Comp) => Comp),
}));

jest.mock('../HooksHOC/withWagmiBridge', () => ({
  WagmiHooksHOC: (Comp) => Comp,
}));

jest.mock('../Navbar/Navbar', () => ({
  __esModule: true,
  default: (props) => {
    mockNavbar(props);
    return null;
  },
}));
jest.mock('../MainContent/MainAreaTabs', () => (props) => {
  mockMainAreaTabs(props);
  return null;
});
jest.mock('../Onboarding/OnboardingOverlay', () => () => null);
jest.mock('../Footer/Footer', () => () => null);
jest.mock('../UserPage/SimUserPage', () => () => null);
jest.mock('../UserPage/UserPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockUserPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-user-page',
        'data-network-id': String(props.network?.id || ''),
        'data-on-chain-profile-enabled': String(props.onChainProfileEnabled !== false),
      });
    },
  };
});
jest.mock('../Shared/LazyFallback', () => ({ label }) => <>{label}</>);
jest.mock('../E2E/DevE2eNav', () => () => null);
jest.mock('../ErrorBoundary/RouteErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }) => children,
}));

jest.mock('../Admin/AdminPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockAdminPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-admin-page',
        'data-initial-registry-chain-id': String(props.initialRegistryChainId ?? ''),
        'data-initial-session-id': String(props.initialSessionId || ''),
        'data-network-id': String(props.network?.id || ''),
      });
    },
  };
});

jest.mock('../Sponsor/SponsorPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSponsorPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-sponsor-page',
        'data-initial-registry-chain-id': String(props.initialRegistryChainId ?? ''),
        'data-initial-session-id': String(props.initialSessionId || ''),
        'data-network-id': String(props.network?.id || ''),
      });
    },
  };
});

jest.mock('../Sessions/SessionWizard', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSessionWizard(props);
      return React.createElement('div', {
        'data-testid': 'mock-session-wizard',
        'data-active-session-slug': String(props.activeSessionSlug || ''),
        'data-initial-registry-chain-id': String(props.initialRegistryChainId ?? ''),
        'data-initial-session-id': String(props.initialSessionId || ''),
        'data-initial-sponsored-bundle-id': String(props.initialSponsoredBundleId || ''),
        'data-initial-sponsored-bundle-key': String(props.initialSponsoredBundleKey || ''),
        'data-network-id': String(props.network?.id || ''),
      });
    },
  };
});

jest.mock('../SurveyTool/SurveyPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSurveyPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-survey-page',
        'data-active-session-slug': String(props.activeSessionSlug || ''),
        'data-network-id': String(props.network?.id || ''),
        'data-survey-id': String(props.surveyID || ''),
      });
    },
  };
});

jest.mock('../SurveyTool/SurveyTool', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSurveyTool(props);
      return React.createElement('div', {
        'data-testid': 'mock-survey-tool',
        'data-network-id': String(props.network?.id || ''),
        'data-network-chain-id': String(props.networkChainId || ''),
        'data-session-slug': String(props.sessionSlug || ''),
      });
    },
  };
});

// Holds an edit in its own state, like the real page's draft.
jest.mock('../Sessions/settings/SessionSettingsPage', () => {
  const React = require('react');
  const MockSessionSettingsPage = (props) => {
    const [draft, setDraft] = React.useState(String(props.sessionConfig?.sessionName || ''));
    return React.createElement('input', {
      'aria-label': 'Session name',
      'data-testid': 'mock-session-settings-draft',
      'data-page': props.about ? 'about' : 'settings',
      value: draft,
      onChange: (event) => setDraft(event.target.value),
    });
  };
  return { __esModule: true, default: MockSessionSettingsPage };
});

jest.mock('../DocumentLibrary/SessionDocumentsPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSessionDocumentsPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-session-docs-page',
        'data-session-id-hex': String(props.sessionIdHex || ''),
        'data-session-slug': String(props.sessionSlug || ''),
        'data-session-token': String(props.sessionToken || ''),
        'data-worker-origin': String(props.workerOrigin || ''),
      });
    },
  };
});

jest.mock('../OnePageSession/PrivateSessionGate', () => ({
  __esModule: true,
  default: ({ sessionSlug, workerUrl }) => (
    <div data-testid="ce-private-session-gate" data-worker={workerUrl} data-slug={sessionSlug} />
  ),
}));

jest.mock('../OnePageSession/OnePageSession', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockOnePageSession(props);
      return React.createElement('div', {
        'data-testid': 'mock-one-page-demo',
        'data-session-name': String(props.sessionName || ''),
        'data-session-info': String(props.sessionInfo || ''),
        'data-session-slug': String(props.slug || ''),
        'data-question-session-slug': String(props.questionSessionSlug || ''),
        'data-network-id': String(props.network?.id || ''),
      });
    },
  };
});

jest.mock('../SBTs/SBTPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSBTPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-sbt-page',
        'data-session-slug': String(props.sessionSlug || ''),
        'data-network-id': String(props.network?.id || ''),
        'data-sbt-address': String(props.SBTAddress || ''),
      });
    },
  };
});

jest.mock('../SBTs/SBTsList', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSBTsPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-sbts-page',
        'data-network-id': String(props.network?.id || ''),
        'data-session-slug': String(props.sessionSlug || ''),
        'data-session-config-slug': String(props.sessionConfig?.slug || ''),
        'data-all-sessions-mode': String(props.allSessionsMode === true),
      });
    },
  };
});

jest.mock('../SBTs/SBTsPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockSBTCreatePage(props);
      return React.createElement('div', {
        'data-testid': 'mock-sbt-create-page',
        'data-network-id': String(props.network?.id || ''),
        'data-session-slug': String(props.sessionSlug || ''),
      });
    },
  };
});

jest.mock('../UserPage/CompareAddresses', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockCompareAddresses(props);
      return React.createElement('div', {
        'data-testid': 'mock-compare-addresses',
        'data-first-address': String(props.firstAddress || ''),
        'data-active-session-slug': String(props.activeSessionSlug || ''),
        'data-session-config-slug': String(props.sessionConfig?.slug || ''),
        'data-cache-ready': String(props.sessionCachesReady),
        'data-profile-scan-enabled': String(typeof props.scanSpecificUserProfile === 'function'),
      });
    },
  };
});

jest.mock('../TagPage/TagPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockTagPage(props);
      return React.createElement('div', {
        'data-testid': 'mock-tag-page',
        'data-active-session-slug': String(props.activeSessionSlug || ''),
        'data-network-id': String(props.network?.id || ''),
        'data-path': String(props.path || ''),
      });
    },
  };
});

jest.mock('../DebateMap/DebateMap', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: (props) => {
      mockDebateMap(props);
      return React.createElement('div', {
        'data-testid': 'mock-debate-map',
        'data-demo-mode': typeof props.demoMode === 'undefined' ? '' : String(props.demoMode),
      });
    },
  };
});

jest.mock('../Posts/PostsPage', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: () => {
      mockPostsPage();
      return React.createElement('div', {
        'data-testid': 'mock-posts-page',
      });
    },
  };
});

jest.mock('../../utilities/web3/chainGateway.js', () => {
  const contractScripts = {
    decryptQuestionPayloadInPlace: jest.fn(),
    decryptSurveyPayloadInPlace: jest.fn(),
    getAllSbtAddressesCached: jest.fn(),
    getLatestBlockNumber: jest.fn(),
    getQuestionData: jest.fn(),
    getReadProviderForSession: jest.fn(),
    getResponse: jest.fn(),
    getQuestionResponsesChunkedWithCallback: jest.fn(),
    getRelevantBlockWindowForFilter: jest.fn(),
    getSbtCreationBlockByAddress: jest.fn(),
    getSbtHistorySummary: jest.fn(),
    getSbtMintBurnCountsByAddress: jest.fn(),
    getSbtMetadata: jest.fn(),
    getSBTsForUser: jest.fn(),
    getSurveyDataById: jest.fn(),
    getSurveyHash: jest.fn(),
    getSurveyResponse: jest.fn(),
    getUserActivity: jest.fn(),
    listenForSBTEvents: jest.fn(),
    listenForSBTInstanceEvents: jest.fn(),
    listenForSurveyEvents: jest.fn(),
    removeSBTEventListener: jest.fn(),
    removeSBTInstanceEventsListener: jest.fn(),
    removeSurveyEventsListener: jest.fn(),
    sendTestnetFunds: jest.fn(),
  };
  return {
    __esModule: true,
    default: contractScripts,
    getAllSessionSlugs: jest.fn(() => []),
    getDemoSessionConfigBySlug: jest.fn(() => null),
    getSessionConfigBySlug: jest.fn(() => null),
    getSessionConfigBySlugOrDefault: jest.fn(() => ({})),
    getSessionSlugByName: jest.fn(() => ''),
    getSessionChainId: jest.fn(() => null),
    getSessionNetwork: jest.fn(() => null),
    getReadProviderForSession: jest.fn(() => null),
    normalizeSessionSlug: jest.fn((value = '') =>
      String(value || '')
        .trim()
        .toLowerCase(),
    ),
  };
});

jest.mock('../../utilities/ui/uiRuntimeStats.js', () => ({
  __esModule: true,
  recordCeRuntimeCacheEvent: jest.fn(),
  shouldAutoStartCeRuntimeStats: jest.fn(() => false),
  startCeRuntimeStats: jest.fn(),
  stopCeRuntimeStats: jest.fn(),
}));

jest.mock('../../utilities/crypto/litProtocol.js', () => ({
  __esModule: true,
  buildSbtAccessControlConditions: jest.fn(() => []),
  createLitHooks: jest.fn(() => ({})),
  attachLitDevTools: jest.fn(),
  getGlobalLitHooks: jest.fn(() => null),
  resolveLitChain: jest.fn(() => 'optimismSepolia'),
  setGlobalLitHooks: jest.fn(),
}));

jest.mock('../../utilities/arweave/arweaveUrls.js', () => ({
  __esModule: true,
  normalizeArweaveUrl: jest.fn((value = '') => String(value || '').trim()),
}));

jest.mock('../../utilities/cache/cacheScripts.js', () => ({
  __esModule: true,
  initCacheManager: jest.fn(() => Promise.resolve()),
  listNamespaceSlugsSync: jest.fn(() => []),
  lockChainTextHiddenFromReader: jest.fn(() => Promise.resolve()),
  peekCacheSync: jest.fn(() => null),
  subscribeCacheUpdates: jest.fn(() => jest.fn()),
  updateCacheAtomic: jest.fn(),
}));

jest.mock('../../utilities/web3/sessionRegistry.js', () => {
  const readCache = () => {
    try {
      return JSON.parse(globalThis.localStorage?.getItem('dg:sessionRegistryCache:v1') || '{}');
    } catch (_) {
      return {};
    }
  };
  return {
    __esModule: true,
    SESSION_REGISTRY_CACHE_UPDATED_EVENT: 'ce:session-registry-cache-updated',
    fetchSessionFromRegistry: jest.fn(),
    loadGroupRegistryCache: jest.fn(),
    sessionRegistryStore: {
      getSessionConfig: jest.fn((slug) => {
        const cache = readCache();
        return cache?.sessions?.[slug] || null;
      }),
      getSessionConfigById: jest.fn((sessionId) => {
        const cache = readCache();
        return cache?.sessionsById?.[sessionId] || null;
      }),
      getAllSessionEntries: jest.fn(() => {
        const cache = readCache();
        return Object.entries(cache?.sessions || {});
      }),
    },
    sessionRegistryUtils: {
      formatSessionId: jest.fn((value = '') => String(value || '').trim()),
      normalizeSessionIdHex: jest.fn((value = '') => String(value || '').trim()),
    },
    upsertSessionRegistryCache: jest.fn(),
  };
});

const DEFAULT_NETWORK = {
  id: 84532,
  chainId: 84532,
  name: 'Base Sepolia',
};

const SESSION_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

const buildProps = (overrides = {}) => ({
  fetchSessionState: jest.fn(),
  fetchAccount: jest.fn(),
  changeAccount: jest.fn(),
  changeFocusedTab: jest.fn(),
  toggleLoginModal: jest.fn(),
  updateLoginInfo: jest.fn(),
  changeActiveSessionSlug: jest.fn(),
  network: DEFAULT_NETWORK,
  ...overrides,
});

const buildSessionConfig = (overrides = {}) => ({
  slug: 'edge',
  sessionName: 'Edge Session',
  sessionInfo: 'Edge session info',
  sessionHeader: 'https://example.com/edge-session.png',
  contracts: {},
  blockLimits: { start: null, end: null },
  defaultFeaturedSBTs: [],
  networkChainId: 84532,
  __registry: {
    sessionIdHex: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  },
  ...overrides,
});

const verifyWorkerRouteFixture = (subject, config) => {
  config.corsWorkerUrl ||= 'https://worker.example.com';
  config.sessionId ||= '0x00112233445566778899aabbccddeeff';
  config.configRevision ||= 'revision-1';
  const identity = { slug: config.slug, sessionIdHex: config.sessionId, workerOrigin: config.corsWorkerUrl };
  upsertWorkerCanonicalSessionBootstrap({ ...identity, configRevision: config.configRevision, config });
  markWorkerCanonicalSessionBootstrapVerified(identity);
  getWorkerCanonicalRouteController(subject).handleBootstrapResolved({
    config,
    configRevision: config.configRevision,
    sessionId: config.sessionId,
    sessionSlug: config.slug,
    workerOrigin: config.corsWorkerUrl,
  });
};

const setRoute = (path, search = '') => {
  window.history.pushState({}, '', `${path}${search}`);
};

const seedSessionRegistryCache = (sessionConfig) => {
  localStorage.setItem(
    'dg:sessionRegistryCache:v1',
    JSON.stringify({
      ts: Date.now(),
      chains: {},
      sessions: {
        [sessionConfig.slug]: sessionConfig,
      },
      groups: {
        [sessionConfig.slug]: sessionConfig,
      },
      sessionsById: {
        [sessionConfig.__registry.sessionIdHex]: sessionConfig,
        [SESSION_ID]: sessionConfig,
      },
    }),
  );
};

const syncSessionRegistryStoreMocks = () => {
  sessionRegistryStore.getSessionConfig.mockImplementation((slug) => {
    try {
      const cache = JSON.parse(localStorage.getItem('dg:sessionRegistryCache:v1') || '{}');
      return cache?.sessions?.[slug] || null;
    } catch (_) {
      return null;
    }
  });
  sessionRegistryStore.getSessionConfigById.mockImplementation((sessionId) => {
    try {
      const cache = JSON.parse(localStorage.getItem('dg:sessionRegistryCache:v1') || '{}');
      return cache?.sessionsById?.[sessionId] || null;
    } catch (_) {
      return null;
    }
  });
  sessionRegistryStore.getAllSessionEntries.mockImplementation(() => {
    try {
      const cache = JSON.parse(localStorage.getItem('dg:sessionRegistryCache:v1') || '{}');
      return Object.entries(cache?.sessions || {});
    } catch (_) {
      return [];
    }
  });
};

const createDeferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
};

const createSubject = ({
  path = '/',
  search = '',
  activeSessionSlug = 'edge',
  firstVisit = false,
  sessionConfig = null,
} = {}) => {
  setRoute(path, search);
  getSessionConfigBySlug.mockImplementation((slug) => {
    if (!sessionConfig) return null;
    return slug === sessionConfig.slug ? sessionConfig : null;
  });

  const subject = new AppShell(
    buildProps({
      path,
      firstVisit,
      sessionState: {
        primarySessionSlug: activeSessionSlug,
        primarySessionExplicit: true,
      },
    }),
  );
  subject.state = {
    ...subject.state,
    isCacheManagerReady: true,
    cacheHasLoaded: true,
    isAllCachesReady: true,
    isSurveyCacheReady: true,
    isQuestionCacheReady: true,
    isResponsesCacheReady: true,
    isSBTCacheReady: true,
  };
  subject.setState = jest.fn((next) => {
    const patch = typeof next === 'function' ? next(subject.state, subject.props) : next;
    subject.state = { ...subject.state, ...(patch || {}) };
    return patch;
  });
  sessionRegistryStore.getSessionConfigById.mockImplementation((sessionId) => {
    if (!sessionConfig) return null;
    if (sessionId === SESSION_ID || sessionId === sessionConfig.__registry?.sessionIdHex) {
      return sessionConfig;
    }
    try {
      const cache = JSON.parse(localStorage.getItem('dg:sessionRegistryCache:v1') || '{}');
      return cache?.sessionsById?.[sessionId] || null;
    } catch (_) {
      return null;
    }
  });
  subject.getActiveSessionSlug = jest.fn(() => activeSessionSlug);
  subject.getSessionNetwork = jest.fn(() => DEFAULT_NETWORK);
  subject.getSessionChainId = jest.fn(() => DEFAULT_NETWORK.id);
  subject.getSessionCfg = jest.fn((slug) => {
    if (sessionConfig && slug === sessionConfig.slug) return sessionConfig;
    return sessionConfig || {};
  });
  subject.resolveSessionSlugFromPathToken = jest.fn((sessionToken) => {
    if (!sessionConfig) return String(sessionToken || '').trim();
    if (sessionToken === SESSION_ID || sessionToken === sessionConfig.__registry?.sessionIdHex) {
      return sessionConfig.slug;
    }
    return String(sessionToken || '').trim();
  });
  subject.getSessionInfoForGroup = jest.fn((cfg) => cfg?.sessionInfo || 'Edge session info');
  subject.getSessionNameForGroup = jest.fn((cfg) => cfg?.sessionName || 'Edge Session');
  subject.getSessionHeaderForGroup = jest.fn((cfg) => cfg?.sessionHeader || 'https://example.com/edge-session.png');
  subject.refreshSbtData = jest.fn();
  subject.refreshSurveyResponsesByID = jest.fn();
  subject.refreshSurveyResponsesByIDForGroup = jest.fn();
  subject.refreshQuestionMetadata = jest.fn();
  subject.refreshQuestionMetadataForGroup = jest.fn();
  subject.refreshQuestionResponses = jest.fn();
  subject.scanForSurveyGroup = jest.fn();
  subject.readFlag = jest.fn(() => false);
  subject.DG = {
    read: jest.fn(() => null),
    write: jest.fn(),
    remove: jest.fn(),
  };
  return subject;
};

const stubMainSiteMountSideEffects = (subject) => {
  subject.applySessionFallbackRedirect = jest.fn(() => null);
  subject.syncSessionFallbackRedirectConsumption = jest.fn();
  subject.manageAutoHashPersistence = jest.fn();
  subject.getDisplaySessionChainId = jest.fn(() => DEFAULT_NETWORK.id);
  subject.getDisplaySessionNetwork = jest.fn(() => DEFAULT_NETWORK);
  subject.resolveSessionPathSlug = jest.fn();
  subject.syncLitHooks = jest.fn();
  subject.refreshSessionInfo = jest.fn();
  subject.refreshSessionMetaFields = jest.fn();
  subject.hasPersistedManagedCacheData = jest.fn(async () => false);
  subject.syncCacheHasLoadedFlagFromPersistent = jest.fn(async () => undefined);
  subject.syncCacheHasLoadedFlagOnTransition = jest.fn(async () => undefined);
  subject.getSessionNetwork = jest.fn(() => null);
  subject.getInitializableSessionNetwork = jest.fn(() => null);
  subject.setReadinessStateIfChanged = jest.fn((patch) => {
    subject.state = { ...subject.state, ...(patch || {}) };
  });
  subject.checkAllCachesReady = jest.fn();
  subject.handleDeepLinkScan = jest.fn();
  return subject;
};

const attachDgStore = (subject, initial = {}) => {
  const store = new Map(Object.entries(initial));
  const key = (name, slug) => `${name}:${slug || ''}`;
  subject.DG = {
    read: jest.fn((name, slug) => store.get(key(name, slug)) || null),
    write: jest.fn((name, slug, value) => {
      store.set(key(name, slug), value);
      return value;
    }),
    remove: jest.fn((name, slug) => {
      store.delete(key(name, slug));
    }),
    key: jest.fn(key),
  };
  return {
    store,
    read: (name, slug) => store.get(key(name, slug)) || null,
    write: (name, slug, value) => {
      store.set(key(name, slug), value);
      return value;
    },
  };
};

describe('AppShell connected export wiring', () => {
  it('wires changeAccount into the connected AppShell export for wagmi hydration', () => {
    expect(appShellDispatchActions).toEqual(
      expect.objectContaining({
        changeAccount: expect.any(Function),
        updateLoginInfo: expect.any(Function),
      }),
    );
  });
});

describe('AppShell route render smoke', () => {
  const originalPublicUrl = process.env.PUBLIC_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    initCacheManager.mockResolvedValue(undefined);
    updateCacheAtomic.mockReset();
    getSessionConfigBySlug.mockImplementation(() => null);
    normalizeSessionSlug.mockImplementation((value = '') =>
      String(value || '')
        .trim()
        .toLowerCase(),
    );
    localStorage.clear();
    syncSessionRegistryStoreMocks();
    if (originalPublicUrl === undefined) {
      delete process.env.PUBLIC_URL;
    } else {
      process.env.PUBLIC_URL = originalPublicUrl;
    }
    restoreSessionScanGlobals();
    window.history.replaceState({}, '', '/');
    window.sessionStorage.clear();
    document.documentElement.removeAttribute('data-ce-theme-source');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    initCacheManager.mockResolvedValue(undefined);
    getSessionConfigBySlug.mockImplementation(() => null);
    normalizeSessionSlug.mockImplementation((value = '') =>
      String(value || '')
        .trim()
        .toLowerCase(),
    );
    localStorage.clear();
    syncSessionRegistryStoreMocks();
    if (originalPublicUrl === undefined) {
      delete process.env.PUBLIC_URL;
    } else {
      process.env.PUBLIC_URL = originalPublicUrl;
    }
    restoreSessionScanGlobals();
    window.history.replaceState({}, '', '/');
    window.sessionStorage.clear();
  });

  it('clears stale-chunk recovery state after a synchronous primary route commits', async () => {
    const subject = createSubject({ path: '/', search: '?ceChunkReload=123&keep=1' });
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_HOME_ROOT)).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBeNull());
    expect(window.location.search).toBe('?keep=1');
  });

  it('preserves stale-chunk recovery state on the cache initialization placeholder', () => {
    const subject = createSubject({ path: '/questions', search: '?ceChunkReload=123&keep=1' });
    subject.state = {
      ...subject.state,
      isCacheManagerReady: false,
    };
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBe('true');
    expect(window.location.search).toBe('?ceChunkReload=123&keep=1');
  });

  it('preserves stale-chunk recovery state while an explicit session ID is resolving', async () => {
    const subject = createSubject({
      path: `/session/${SESSION_ID}`,
      search: '?ceChunkReload=123&keep=1',
      sessionConfig: null,
    });
    subject.resolveSessionSlugFromPathToken = jest.fn(() => '');
    subject.resolveSessionPathId = jest.fn();
    subject._sessionPathResolver.getIdStatus = jest.fn(() => ({
      hasAttempted: true,
      isPending: true,
      retryCount: 0,
      lastErrorTs: null,
    }));
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.SESSION_LOADING_SKELETON)).toBeInTheDocument();
    expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBe('true');
    expect(window.location.search).toBe('?ceChunkReload=123&keep=1');
  });

  it('clears stale-chunk recovery state after explicit session ID resolution is exhausted', async () => {
    const subject = createSubject({
      path: `/session/${SESSION_ID}`,
      search: '?ceChunkReload=123&keep=1',
      sessionConfig: null,
    });
    subject.resolveSessionSlugFromPathToken = jest.fn(() => '');
    subject.resolveSessionPathId = jest.fn();
    subject._sessionPathResolver.getIdStatus = jest.fn(() => ({
      hasAttempted: true,
      isPending: false,
      retryCount: 0,
      lastErrorTs: null,
    }));
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByRole('heading', { name: 'Session Not Found' })).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBeNull());
    expect(window.location.search).toBe('?keep=1');
  });

  it('preserves stale-chunk recovery state while a session slug is resolving', async () => {
    const subject = createSubject({
      path: '/session/missing-session',
      search: '?ceChunkReload=123&keep=1',
      sessionConfig: null,
    });
    subject.resolveSessionPathSlug = jest.fn();
    subject._sessionPathResolver.getSlugStatus = jest.fn(() => ({
      hasAttempted: false,
      isPending: false,
      retryCount: 0,
      lastErrorTs: null,
    }));
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.SESSION_LOADING_SKELETON)).toBeInTheDocument();
    expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBe('true');
    expect(window.location.search).toBe('?ceChunkReload=123&keep=1');
  });

  it('clears stale-chunk recovery state after session slug resolution is exhausted', async () => {
    const subject = createSubject({
      path: '/session/missing-session',
      search: '?ceChunkReload=123&keep=1',
      sessionConfig: null,
    });
    subject.resolveSessionPathSlug = jest.fn();
    subject._sessionPathResolver.getSlugStatus = jest.fn(() => ({
      hasAttempted: true,
      isPending: false,
      retryCount: 0,
      lastErrorTs: null,
    }));
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByRole('heading', { name: 'Session Not Found' })).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBeNull());
    expect(window.location.search).toBe('?keep=1');
  });

  it('loads the built-in demo question pool only when the demo route seeds it', () => {
    const source = fs.readFileSync(`${__dirname}/AppShell.tsx`, 'utf8');
    expect(source).not.toMatch(/^import\s[^;]*surveyPolisDemoQuestionPool['"]/m);
    expect(source).toContain("await import('../SurveyTool/surveyPolisDemoQuestionPool')");
  });

  it('seeds built-in demo questions into canonical live-result buckets without scanning blocks', async () => {
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: {
        slug: 'demo',
        sessionName: 'Context Engine',
        networkChainId: 11155420,
      },
    });
    const cacheStore = {};
    subject.DG = {
      read: jest.fn((name, slug) => cacheStore[`${name}:${slug}`] || null),
      write: jest.fn((name, slug, value) => {
        cacheStore[`${name}:${slug}`] = value;
      }),
      remove: jest.fn(),
    };
    subject.getDisplaySessionChainId = jest.fn(() => 11155420);
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn();

    const demoQuestions = getPolisDemoQuestionPool();
    const firstQuestion = demoQuestions[0];
    expect(firstQuestion?.id).toBeTruthy();

    subject._mounted = true;
    await expect(subject.seedBuiltInDemoQuestionCache()).resolves.toBe(true);

    const generalQuestions = cacheStore['questionsCache:']?.['11155420']?.questions || {};
    const scopedQuestions = cacheStore['questionsCache:demo']?.['11155420']?.questions || {};
    expect(Object.keys(generalQuestions)).toHaveLength(demoQuestions.length);
    expect(Object.keys(scopedQuestions)).toHaveLength(demoQuestions.length);
    expect(generalQuestions[firstQuestion.id]).toEqual(
      expect.objectContaining({
        id: firstQuestion.id,
        prompt: firstQuestion.prompt,
        sessionSlug: '',
      }),
    );
    expect(scopedQuestions[firstQuestion.id]).toEqual(
      expect.objectContaining({
        id: firstQuestion.id,
        prompt: firstQuestion.prompt,
        sessionSlug: 'demo',
      }),
    );
    expect(subject.setReadinessStateIfChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        isQuestionCacheReady: true,
        questionScanProgress: null,
      }),
      expect.any(Function),
    );
  });

  it('does not mark the next session ready when the visitor leaves the demo while its questions load', async () => {
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: { slug: 'demo', sessionName: 'Context Engine', networkChainId: 11155420 },
    });
    subject._mounted = true;
    subject.getDisplaySessionChainId = jest.fn(() => 11155420);
    subject.writeQuestionMetadataToCache = jest.fn(() => true);
    subject.setReadinessStateIfChanged = jest.fn();

    const leftDemo = subject.seedBuiltInDemoQuestionCache();
    setRoute('/session/edge');
    await expect(leftDemo).resolves.toBe(false);

    setRoute('/session/demo');
    const unmounted = subject.seedBuiltInDemoQuestionCache();
    subject._mounted = false;
    await expect(unmounted).resolves.toBe(false);

    expect(subject.writeQuestionMetadataToCache).not.toHaveBeenCalled();
    expect(subject.setReadinessStateIfChanged).not.toHaveBeenCalled();
  });

  it("keeps every account's unsent answers when the account changes or empties", () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/' }));
    subject.handleNetworkChange = jest.fn();
    const ACCOUNT_A = '0x00000000000000000000000000000000000000aa';
    const ACCOUNT_B = '0x00000000000000000000000000000000000000bb';
    const drafts = {
      a: `dg:surveyDraft:edge:11155420:${ACCOUNT_A}:questions`,
      aOtherSession: `dg:surveyDraft:other:84532:${ACCOUNT_A}:questions:q:0x01`,
      b: `dg:surveyDraft:edge:11155420:${ACCOUNT_B}:questions`,
      anon: 'dg:surveyDraft:edge:11155420:anon:questions',
    };
    Object.values(drafts).forEach((key) => sessionStorage.setItem(key, '{}'));
    const update = (prevAccount, nextAccount) => {
      const prevProps = { ...subject.props, account: prevAccount };
      subject.props = { ...subject.props, account: nextAccount };
      subject.componentDidUpdate(prevProps, subject.state);
    };

    try {
      // A wallet that switches, locks or disconnects changes the store account; only a
      // deliberate log-out clears drafts (see clientAuthLogout).
      update(ACCOUNT_A, ACCOUNT_B);
      update(ACCOUNT_B, undefined);
      Object.values(drafts).forEach((key) => expect(sessionStorage.getItem(key)).toBe('{}'));
    } finally {
      sessionStorage.clear();
    }
  });

  it('loads a session again when its settings page opens it in the app, and not the other way', () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/session/edge/settings' }));
    subject.handleNetworkChange = jest.fn();
    subject.startCacheReinitRun = jest.fn(() => 1);
    subject.isCacheReinitRunActive = jest.fn(() => false);
    const go = (path) => {
      const prevProps = { ...subject.props };
      setRoute(path);
      subject.props = { ...subject.props, path };
      subject.componentDidUpdate(prevProps, subject.state);
    };

    subject._lastDidUpdatePathRaw = '/session/edge/settings';
    go('/session/edge');
    expect(subject.startCacheReinitRun).toHaveBeenCalledTimes(1);
    expect(subject.props.changeActiveSessionSlug).toHaveBeenLastCalledWith('edge');

    // The settings page reads its own copy, and staying on a page loads nothing again.
    go('/session/edge/settings');
    go('/session/edge/settings');
    expect(subject.startCacheReinitRun).toHaveBeenCalledTimes(1);
  });

  it('drops cached decrypts only when the signed-in account really changes', () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/' }));
    subject.handleNetworkChange = jest.fn();
    const ACCOUNT_A = '0x00000000000000000000000000000000000000aa';
    const ACCOUNT_B = '0x00000000000000000000000000000000000000bb';
    const update = (prevAccount, nextAccount) => {
      const prevProps = { ...subject.props, account: prevAccount };
      subject.props = { ...subject.props, account: nextAccount };
      subject.componentDidUpdate(prevProps, subject.state);
    };
    const start = getDecryptCacheGeneration();
    // Worker caches belong to their reader, so a real account change reloads them.
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => true);

    update(ACCOUNT_A, ACCOUNT_A.toUpperCase().replace('0X', '0x'));
    expect(getDecryptCacheGeneration()).toBe(start);
    expect(subject.initializeWorkerCanonicalCachesForGroup).not.toHaveBeenCalled();

    update(ACCOUNT_A, ACCOUNT_B);
    expect(getDecryptCacheGeneration()).toBe(start + 1);
    expect(subject.initializeWorkerCanonicalCachesForGroup).toHaveBeenCalledWith(expect.anything(), {
      resetReadiness: true,
    });

    // Logout clears the store account.
    update(ACCOUNT_B, undefined);
    expect(getDecryptCacheGeneration()).toBe(start + 2);

    update(undefined, undefined);
    expect(getDecryptCacheGeneration()).toBe(start + 2);
  });

  it('decrypts cached survey titles once the signed-in reader can decrypt', () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/' }));
    subject.handleNetworkChange = jest.fn();
    subject.refreshEncryptedSurveyPayloadsForGroup = jest.fn(async () => undefined);
    subject.props = { ...subject.props, account: '0x00000000000000000000000000000000000000aa', loginComplete: true };
    const prevState = subject.state;
    subject.state = { ...subject.state, litHooks: { getKey: jest.fn() } };

    subject.componentDidUpdate({ ...subject.props }, prevState);

    expect(subject.refreshEncryptedSurveyPayloadsForGroup).toHaveBeenCalledWith('edge');
  });

  it('decrypts relocked survey titles again for an account that may read them', async () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/' }));
    subject.handleNetworkChange = jest.fn();
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => true);
    const ACCOUNT_X = '0x00000000000000000000000000000000000000aa';
    const ACCOUNT_Y = '0x00000000000000000000000000000000000000bb';
    const locked = { title: '[encrypted]', titleEncrypted: 'title-envelope' };
    const caches = new Map([
      [
        'surveysCache|edge',
        {
          84532: {
            surveys: { s: { ...locked, title: 'Private title', titleDecrypted: true, decryptedFor: ACCOUNT_Y } },
          },
        },
      ],
    ]);
    const survey = () => caches.get('surveysCache|edge')[84532].surveys.s;
    subject.DG.read = jest.fn((name, slug) => caches.get(`${name}|${slug}`) || null);
    listNamespaceSlugsSync.mockImplementation((namespace) =>
      [...caches.keys()].filter((key) => key.startsWith(`${namespace}|`)).map((key) => key.split('|')[1]),
    );
    peekCacheSync.mockImplementation((namespace, slug) => caches.get(`${namespace}|${slug}`) || null);
    updateCacheAtomic.mockImplementation(async (namespace, slug, update) => {
      const next = await update(caches.get(`${namespace}|${slug}`));
      caches.set(`${namespace}|${slug}`, next);
      return next;
    });
    // The cache locks stored chain text as the new reader sees it.
    lockChainTextHiddenFromReader.mockImplementation(async () => {
      caches.forEach((value, key) => {
        caches.set(key, readerViewOfChainText(key.split('|')[0], value, getWorkerCanonicalCacheReader()));
      });
    });
    contractScripts.decryptSurveyPayloadInPlace.mockImplementation(async (payload) => {
      Object.assign(payload, { title: 'Private title', titleDecrypted: true });
    });
    const changeAccount = async (prevAccount, nextAccount) => {
      // The store switches the cache reader when it dispatches the account.
      setWorkerCanonicalCacheReader(nextAccount);
      const prevProps = { ...subject.props, account: prevAccount };
      subject.props = { ...subject.props, account: nextAccount, provider: 'wallet-provider', loginComplete: true };
      subject.componentDidUpdate(prevProps, subject.state);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    };

    await changeAccount(ACCOUNT_Y, ACCOUNT_X);
    expect(survey()).toMatchObject({ title: 'Private title', decryptedFor: ACCOUNT_X });

    await changeAccount(ACCOUNT_X, '');
    expect(survey()).toEqual(locked);
  });

  it('locks decrypted question text on sign-in and sign-out, but not at startup', async () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/' }));
    subject.handleNetworkChange = jest.fn();
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => true);
    const ACCOUNT_X = '0x00000000000000000000000000000000000000aa';
    const ACCOUNT_Y = '0x00000000000000000000000000000000000000bb';
    const decrypted = (decryptedFor) => ({
      id: 'q',
      prompt: 'Private prompt',
      promptEncrypted: 'envelope',
      promptDecrypted: true,
      ...(decryptedFor ? { decryptedFor } : {}),
    });
    const caches = new Map();
    const seed = (questions) => caches.set('questionsCache|edge', { 84532: { questions } });
    const prompts = () =>
      Object.fromEntries(
        Object.entries(caches.get('questionsCache|edge')[84532].questions).map(([id, question]) => [
          id,
          question.prompt,
        ]),
      );
    listNamespaceSlugsSync.mockImplementation((namespace) =>
      [...caches.keys()].filter((key) => key.startsWith(`${namespace}|`)).map((key) => key.split('|')[1]),
    );
    peekCacheSync.mockImplementation((namespace, slug) => caches.get(`${namespace}|${slug}`) || null);
    updateCacheAtomic.mockImplementation(async (namespace, slug, update) => {
      const next = await update(caches.get(`${namespace}|${slug}`));
      caches.set(`${namespace}|${slug}`, next);
      return next;
    });
    // The cache locks stored chain text as the new reader sees it.
    lockChainTextHiddenFromReader.mockImplementation(async () => {
      caches.forEach((value, key) => {
        caches.set(key, readerViewOfChainText(key.split('|')[0], value, getWorkerCanonicalCacheReader()));
      });
    });
    const settle = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    const changeAccount = async (prevAccount, nextAccount) => {
      // The store switches the cache reader when it dispatches the account.
      setWorkerCanonicalCacheReader(nextAccount);
      const prevProps = { ...subject.props, account: prevAccount };
      subject.props = { ...subject.props, account: nextAccount };
      subject.componentDidUpdate(prevProps, subject.state);
      await settle();
    };

    // A reload or another tab starts signed out while this account's other tabs stay open.
    setWorkerCanonicalCacheReader('');
    seed({ own: decrypted(ACCOUNT_X), unstamped: decrypted() });
    await act(async () => {
      await subject.componentDidMount();
    });
    await settle();
    expect(prompts()).toEqual({ own: 'Private prompt', unstamped: 'Private prompt' });

    await changeAccount('', ACCOUNT_X);
    expect(prompts()).toEqual({ own: 'Private prompt', unstamped: '[encrypted]' });

    await changeAccount(ACCOUNT_X, '');
    expect(prompts()).toEqual({ own: '[encrypted]', unstamped: '[encrypted]' });

    seed({ own: decrypted(ACCOUNT_X) });
    await changeAccount('', ACCOUNT_Y);
    expect(prompts()).toEqual({ own: '[encrypted]' });
    subject.componentWillUnmount();
  });

  it.each([
    ['/session/edge', 'https://example.org/logo.png'],
    ['/session/edge/settings', 'https://example.org/logo.png'],
    [`/session/${SESSION_ID}`, 'https://example.org/logo.png'],
    ['/session/new', ''],
    ['/', ''],
  ])("gives the Navbar the session's Logo on %s only on the session's own pages", (path, expected) => {
    const sessionConfig = {
      slug: 'edge',
      sessionName: 'Edge Session',
      sessionHeader: 'https://example.org/logo.png',
    };
    const subject = createSubject({ path, activeSessionSlug: 'edge', sessionConfig });

    render(subject.render());

    expect(mockNavbar.mock.calls.at(-1)?.[0]?.sessionLogo).toBe(expected);
  });

  it('gives the Navbar no Logo while a session id in the path is still unknown', () => {
    const sessionConfig = { slug: 'edge', sessionName: 'Edge Session', sessionHeader: 'https://example.org/logo.png' };
    const subject = createSubject({
      path: '/session/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      activeSessionSlug: 'edge',
      sessionConfig,
    });
    subject.resolveSessionSlugFromPathToken = jest.fn(() => '');

    render(subject.render());

    // The config is still the last session's, so its Logo would name the wrong session.
    expect(mockNavbar.mock.calls.at(-1)?.[0]?.sessionConfig).toEqual(sessionConfig);
    expect(mockNavbar.mock.calls.at(-1)?.[0]?.sessionLogo).toBe('');
  });

  it('forwards the active session cache context to the home tools explorer', () => {
    const sessionConfig = {
      slug: 'edge',
      sessionName: 'Edge Session',
      networkChainId: 84532,
    };
    const subject = createSubject({ path: '/', activeSessionSlug: 'edge', sessionConfig });
    subject.state = {
      ...subject.state,
      questionResponsesNonce: 7,
      questionScanProgress: { slug: 'edge', phase: 'hydrate', discoveredQuestions: 3 },
    };

    render(subject.render());

    expect(mockMainAreaTabs).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeSessionSlug: 'edge',
        sessionConfig,
        networkChainId: 84532,
        isResponsesCacheReady: true,
        questionResponsesNonce: 7,
        questionScanProgress: subject.state.questionScanProgress,
      }),
    );
  });

  it('short-circuits built-in demo question initialization to the canonical seed', async () => {
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: {
        slug: 'demo',
        sessionName: 'Context Engine',
        networkChainId: 11155420,
      },
    });
    subject.isBuiltInDemoSessionRoutePath = jest.fn(() => true);
    subject.seedBuiltInDemoQuestionCache = jest.fn(() => true);
    subject._questionCacheController.initializeQuestionCacheForGroup = jest.fn();

    await subject.initializeQuestionCacheForGroup('demo');

    expect(subject.seedBuiltInDemoQuestionCache).toHaveBeenCalledTimes(1);
    expect(subject._questionCacheController.initializeQuestionCacheForGroup).not.toHaveBeenCalled();
  });

  it('renders the wizard root for /new, canonicalizes the alias, and forwards query params', async () => {
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');
    const subject = createSubject({
      path: '/new',
      search: '?sessionId=edge-session-id&chainId=chain-84532&sponsored=sponsor-tx-id',
    });
    window.history.replaceState(
      {},
      '',
      '/new?sessionId=edge-session-id&chainId=chain-84532&sponsored=sponsor-tx-id#k=sponsor-secret',
    );

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_WIZARD_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-session-wizard')).toHaveAttribute('data-active-session-slug', 'edge');
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute('data-initial-session-id', 'edge-session-id');
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute('data-initial-registry-chain-id', '84532');
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute(
      'data-initial-sponsored-bundle-id',
      'sponsor-tx-id',
    );
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute('data-initial-sponsored-bundle-key', '');
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute('data-network-id', '84532');
    expect(mockSessionWizard.mock.calls[mockSessionWizard.mock.calls.length - 1][0]?.ensureLightSbtUniverse).toBe(
      subject.ensureLightSbtUniverse,
    );
    expect(replaceStateSpy).toHaveBeenCalledWith(
      {},
      '',
      '/session/new?sessionId=edge-session-id&chainId=chain-84532&sponsored=sponsor-tx-id',
    );
    expect(window.location.hash).toBe('');
  });

  it('scrubs a legacy sponsored key fragment even when the bundle ID is missing', async () => {
    const subject = createSubject({ path: '/new' });
    window.history.replaceState({}, '', '/new#k=sponsor-secret&preview=1');

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_WIZARD_ROOT)).toBeInTheDocument();
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute('data-initial-sponsored-bundle-id', '');
    expect(screen.getByTestId('mock-session-wizard')).toHaveAttribute('data-initial-sponsored-bundle-key', '');
    expect(window.location.hash).toBe('#preview=1');
    expect(window.location.href).not.toContain('sponsor-secret');
  });

  it('renders the admin root and forwards session query params to AdminPage', async () => {
    const subject = createSubject({
      path: '/admin',
      search: '?sessionID=edge-session-id&chainId=registry-84532',
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ADMIN_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-admin-page')).toHaveAttribute('data-initial-session-id', 'edge-session-id');
    expect(screen.getByTestId('mock-admin-page')).toHaveAttribute('data-initial-registry-chain-id', '84532');
    expect(screen.getByTestId('mock-admin-page')).toHaveAttribute('data-network-id', '84532');
    expect(mockAdminPage.mock.calls[mockAdminPage.mock.calls.length - 1][0]?.ensureLightSbtUniverse).toBe(
      subject.ensureLightSbtUniverse,
    );
  });

  it('asks for sign-in on a private admin link before mounting the console', async () => {
    const workerOrigin = 'https://admin-worker.example.com';
    const sessionId = '0xabcdefabcdefabcdefabcdefabcdefab';
    const workerConfig = {
      slug: 'admin-worker',
      sessionId,
      configRevision: 'admin-revision-1',
      corsWorkerUrl: workerOrigin,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          privateSession: 'invite_required',
          signedIn: false,
          sessionSlug: workerConfig.slug,
          config: workerConfig,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const subject = createSubject({
      path: '/admin',
      search:
        `?sessionId=${sessionId}&sessionSlug=${workerConfig.slug}` + `&worker=${encodeURIComponent(workerOrigin)}`,
      sessionConfig: null,
    });

    const view = render(subject.render());

    expect(await screen.findByTestId('ce-worker-canonical-bootstrap-status')).toBeInTheDocument();
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ADMIN_ROOT)).toBeInTheDocument();
    const entry = await screen.findByTestId('ce-private-session-gate');
    expect(entry).toHaveAttribute('data-worker', workerOrigin);
    expect(entry).toHaveAttribute('data-slug', workerConfig.slug);
    expect(screen.queryByTestId('mock-admin-page')).not.toBeInTheDocument();
  });

  it('fresh-loads a worker-canonical admin link without registry lookup', async () => {
    const workerOrigin = 'https://admin-worker.example.com';
    const sessionId = '0xabcdefabcdefabcdefabcdefabcdefab';
    const workerConfig = {
      slug: 'admin-worker',
      sessionId,
      configRevision: 'admin-revision-1',
      corsWorkerUrl: workerOrigin,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          sessionSlug: workerConfig.slug,
          config: workerConfig,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const subject = createSubject({
      path: '/admin',
      search:
        `?sessionId=${sessionId}&sessionSlug=${workerConfig.slug}` + `&worker=${encodeURIComponent(workerOrigin)}`,
      sessionConfig: null,
    });

    const view = render(subject.render());

    expect(await screen.findByTestId('ce-worker-canonical-bootstrap-status')).toBeInTheDocument();
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ADMIN_ROOT)).toBeInTheDocument();
    expect(mockAdminPage.mock.calls.at(-1)?.[0]?.initialSessionConfig).toEqual(workerConfig);
    expect(mockAdminPage.mock.calls.at(-1)?.[0]?.initialRegistryChainId).toBeNull();
  });

  it('renders the posts root without waiting for cache hydration', async () => {
    const subject = createSubject({ path: '/posts' });
    subject.state = {
      ...subject.state,
      isCacheManagerReady: false,
    };

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_POSTS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-posts-page')).toBeInTheDocument();
    expect(mockPostsPage).toHaveBeenCalled();
  });

  it('renders post detail URLs without waiting for cache hydration', async () => {
    const subject = createSubject({ path: '/posts/first-post' });
    subject.state = {
      ...subject.state,
      isCacheManagerReady: false,
    };

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_POSTS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-posts-page')).toBeInTheDocument();
    expect(mockPostsPage).toHaveBeenCalled();
  });

  it('prefers the live browser pathname when the path prop is stale after a direct history rewrite', async () => {
    const sessionConfig = buildSessionConfig({
      slug: 'demo',
      sessionName: 'Demo Session',
    });
    const subject = createSubject({
      path: '/',
      activeSessionSlug: 'demo',
      sessionConfig,
    });
    window.history.replaceState({}, '', '/session/demo');

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'demo');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-question-session-slug', 'demo');
  });

  it('scopes the active session color scheme declaratively and removes it on a non-session route', async () => {
    document.documentElement.dataset.ceThemeSource = 'deployment';
    const sessionConfig = buildSessionConfig({
      slug: 'ocean-session',
      sessionName: 'Ocean Session',
      appearance: { colorSchemeId: 'ocean' },
    });
    const subject = createSubject({
      path: '/session/ocean-session',
      activeSessionSlug: 'ocean-session',
      sessionConfig,
    });
    const view = render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(view.container.querySelector('[data-ce-session-color-scope="active"]')).toHaveAttribute(
      'data-ce-session-color-scheme',
      'ocean',
    );

    const homeSubject = createSubject({ path: '/about', activeSessionSlug: 'ocean-session', sessionConfig });
    view.rerender(homeSubject.render());
    expect(view.container.querySelector('[data-ce-session-color-scope="active"]')).toBeNull();
  });

  it('fresh-loads an explicit worker-canonical session without registry fallback', async () => {
    const workerOrigin = 'https://worker-session.example.com';
    const workerConfig = {
      slug: 'worker-session',
      sessionId: '0x00112233445566778899aabbccddeeff',
      configRevision: 'revision-1',
      corsWorkerUrl: workerOrigin,
      sessionName: 'Worker Session',
      networkChainId: 11155420,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      workerAuthority: { participantScopes: ['ai', 'storage'] },
    };
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          sessionSlug: 'worker-session',
          config: workerConfig,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const subject = createSubject({
      path: '/session/worker-session',
      search: `?worker=${encodeURIComponent(workerOrigin)}`,
      activeSessionSlug: 'edge',
      sessionConfig: null,
    });
    subject.resolveSessionPathSlug = jest.fn();
    subject._mounted = true;
    subject.getSessionSlugFromState = jest.fn(() => 'worker-session');
    subject.handleNetworkChange = jest.fn();
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    subject.initializeQuestionCacheForGroup = jest.fn(async () => {
      subject.state = { ...subject.state, isQuestionCacheReady: true };
    });
    subject.initializeSurveyCacheForGroup = jest.fn(async () => {
      subject.state = { ...subject.state, isSurveyCacheReady: true };
    });
    subject.fetchQuestionResponsesChunkedForGroup = jest.fn(async () => {
      subject.state = { ...subject.state, isResponsesCacheReady: true };
    });
    subject.initializeSbtCacheForGroup = jest.fn(async () => undefined);
    subject.startSbtEventListenerForGroup = jest.fn();
    subject.startSurveyAndQuestionEventListenerForGroup = jest.fn();
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn(() => {
      subject.state = {
        ...subject.state,
        isAllCachesReady:
          subject.state.isSBTCacheReady && subject.state.isSurveyCacheReady && subject.state.isQuestionCacheReady,
      };
    });

    const view = render(subject.render());

    expect(screen.getByTestId('ce-worker-canonical-bootstrap-status')).toHaveTextContent(/^Loading Session · 0s$/);
    expect(mockNavbar.mock.calls.at(-1)?.[0]?.sessionConfig).toBeNull();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));

    const previousState = {
      ...subject.state,
      sessionPathResolutionNonce: 0,
    };
    subject.getSessionCfg.mockClear();
    subject.componentDidUpdate(subject.props, previousState);
    await waitFor(() => expect(subject.initializeSurveyCacheForGroup).toHaveBeenCalledWith('worker-session'));

    expect(subject.getCacheSessionCfg('worker-session')).toEqual(workerConfig);
    expect(subject.getSessionCfg).not.toHaveBeenCalled();
    expect(subject.initializeQuestionCacheForGroup).toHaveBeenCalledWith('worker-session');
    expect(subject.fetchQuestionResponsesChunkedForGroup).toHaveBeenCalledWith('worker-session');
    expect(subject.initializeSbtCacheForGroup).not.toHaveBeenCalled();
    expect(subject.startSbtEventListenerForGroup).not.toHaveBeenCalled();
    expect(subject.startSurveyAndQuestionEventListenerForGroup).not.toHaveBeenCalled();
    expect(subject.state).toMatchObject({
      isSBTCacheReady: true,
      isSurveyCacheReady: true,
      isQuestionCacheReady: true,
      isResponsesCacheReady: true,
      isAllCachesReady: true,
    });

    view.rerender(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(mockNavbar.mock.calls.at(-1)?.[0]?.sessionConfig).toEqual(workerConfig);
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'worker-session');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-network-id', '');
    expect(mockOnePageSession.mock.calls.at(-1)?.[0]?.sessionConfig).toEqual({
      ...workerConfig,
      networkChainId: null,
    });
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
    expect(fetchSpy.mock.calls[0][0]).toBe('https://worker-session.example.com/session-config?slug=worker-session');
    subject._mounted = false;
  });

  it('installs verified explicit-Lit worker hooks through the boundary and route controller', async () => {
    const workerOrigin = 'https://worker-lit.example.com';
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.encryption = { mode: 'lit' };
    sessionModeProfile.evm.registryChainId = 11155420;
    sessionModeProfile.storage.payloadAccessControl.encryption = 'lit';
    const workerConfig = {
      slug: 'worker-lit',
      sessionId: '0x11223344556677889900aabbccddeeff',
      configRevision: 'revision-lit-1',
      corsWorkerUrl: workerOrigin,
      sessionName: 'Worker Lit Session',
      // The validated Lit profile is authoritative when stale top-level data
      // disagrees with the chain used for encryption and decryption.
      networkChainId: 84532,
      sessionModeProfile,
    };
    const bootstrapResponse = createDeferred();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockReturnValueOnce(bootstrapResponse.promise);
    const litHooks = { saveKey: jest.fn(), getKey: jest.fn() };
    createLitHooks.mockReturnValueOnce(litHooks);
    const subject = createSubject({
      path: '/session/worker-lit',
      search: `?worker=${encodeURIComponent(workerOrigin)}`,
      activeSessionSlug: 'edge',
      sessionConfig: null,
    });
    subject.handleNetworkChange = jest.fn();
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    // Regression guard: this test manually drives componentDidUpdate to verify
    // route/Lit wiring. Keep its fire-and-forget cache hydration from leaking
    // Worker requests into the following fail-closed discovery test under CI load.
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => false);

    const view = render(subject.render());

    // A routing query alone must not install hooks before the boundary has
    // fetched, validated, cached, and marked the worker bootstrap verified.
    subject.syncLitHooks();
    expect(createLitHooks).not.toHaveBeenCalled();
    expect(setGlobalLitHooks).toHaveBeenLastCalledWith(null);

    await act(async () => {
      bootstrapResponse.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            sessionSlug: workerConfig.slug,
            config: workerConfig,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await bootstrapResponse.promise;
    });
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));

    const prevState = {
      ...subject.state,
      litHooks: null,
      sessionPathResolutionNonce: 0,
    };
    subject.componentDidUpdate(subject.props, prevState);

    expect(createLitHooks).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: 11155420,
        litNetwork: 'chipotle',
        chipotle: expect.objectContaining({
          sessionSlug: 'worker-lit',
          sessionConfig: workerConfig,
          workerUrl: workerOrigin,
        }),
      }),
    );
    expect(setGlobalLitHooks).toHaveBeenLastCalledWith(litHooks);
    expect(subject.state.litHooks).toBe(litHooks);

    view.rerender(subject.render());
    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    const onePageSessionProps = mockOnePageSession.mock.calls.at(-1)?.[0];
    expect(onePageSessionProps?.litHooks).toBe(litHooks);
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-network-id', '11155420');
    expect(onePageSessionProps?.networkChainId).toBe(11155420);
    expect(onePageSessionProps?.sessionConfig).toEqual({
      ...workerConfig,
      networkChainId: 11155420,
    });

    const envelopeOrigin = 'https://worker-envelope.example.com';
    const envelopeConfig = {
      slug: 'worker-envelope',
      sessionId: '0xffeeddccbbaa00998877665544332211',
      configRevision: 'revision-envelope-1',
      corsWorkerUrl: envelopeOrigin,
      sessionName: 'Worker Envelope Session',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const envelopeResponse = createDeferred();
    fetchSpy.mockReturnValueOnce(envelopeResponse.promise);
    const litRouteState = { ...subject.state };
    setRoute('/session/worker-envelope', `?worker=${encodeURIComponent(envelopeOrigin)}`);

    view.rerender(subject.render());
    subject.componentDidUpdate(subject.props, litRouteState);

    expect(subject.state.litHooks).toBeNull();
    expect(setGlobalLitHooks).toHaveBeenLastCalledWith(null);
    expect(createLitHooks).toHaveBeenCalledTimes(1);

    await act(async () => {
      envelopeResponse.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            sessionSlug: envelopeConfig.slug,
            config: envelopeConfig,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await envelopeResponse.promise;
    });
    await waitFor(() =>
      expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(litRouteState.sessionPathResolutionNonce),
    );

    subject.componentDidUpdate(subject.props, {
      ...subject.state,
      sessionPathResolutionNonce: litRouteState.sessionPathResolutionNonce,
    });
    expect(subject.state.litHooks).toBeNull();
    expect(setGlobalLitHooks).toHaveBeenLastCalledWith(null);
    expect(createLitHooks).toHaveBeenCalledTimes(1);

    view.rerender(subject.render());
    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(mockOnePageSession.mock.calls.at(-1)?.[0]?.litHooks).toBeNull();
  });

  it('fails closed on duplicate worker discovery parameters without registry fallback', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const subject = createSubject({
      path: '/session/worker-session',
      search: '?worker=https%3A%2F%2Ffirst.example.com&worker=https%3A%2F%2Fsecond.example.com',
      sessionConfig: null,
    });
    subject.resolveSessionPathSlug = jest.fn();
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByRole('alert')).toHaveTextContent('must appear exactly once');
    await waitFor(() => expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBeNull());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
  });

  it('redirects a first-visit root load to the about page', async () => {
    const subject = createSubject({
      path: '/',
      search: '?from=launch#overview',
      firstVisit: true,
    });
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');
    subject.applySessionFallbackRedirect = jest.fn(() => null);
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    subject.manageAutoHashPersistence = jest.fn();
    subject.getDisplaySessionChainId = jest.fn(() => DEFAULT_NETWORK.id);
    subject.getDisplaySessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.resolveSessionPathSlug = jest.fn();
    subject.syncLitHooks = jest.fn();
    subject.refreshSessionInfo = jest.fn();
    subject.refreshSessionMetaFields = jest.fn();
    subject.hasPersistedManagedCacheData = jest.fn(async () => false);
    subject.syncCacheHasLoadedFlagFromPersistent = jest.fn(async () => undefined);
    subject.syncCacheHasLoadedFlagOnTransition = jest.fn(async () => undefined);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn();
    subject.handleDeepLinkScan = jest.fn();

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/about?from=launch#overview');
    expect(window.location.pathname).toBe('/about');
    expect(window.location.search).toBe('?from=launch');
    expect(window.location.hash).toBe('#overview');
    expect(localStorage.getItem(FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY)).toBe('true');

    render(<MemoryRouter initialEntries={['/about']}>{subject.render()}</MemoryRouter>);

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ABOUT_ROOT)).toBeInTheDocument();
    subject.componentWillUnmount();
  });

  it('keeps the root hash when saved auto intent is restored after the about redirect', async () => {
    const subject = createSubject({ path: '/', firstVisit: true });
    const manageAutoHashPersistence = subject.manageAutoHashPersistence.bind(subject);
    stubMainSiteMountSideEffects(subject);
    subject.manageAutoHashPersistence = manageAutoHashPersistence;
    window.sessionStorage.setItem('dg:autoHash:edge', 'auto=1');
    window.history.replaceState({}, '', '/#overview');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(window.location.pathname).toBe('/about');
    expect(window.location.search).toBe('?auto=1');
    expect(window.location.hash).toBe('#overview');
    subject.componentWillUnmount();
  });

  it('redirects a cached root load to the about page', async () => {
    localStorage.setItem(FIRST_VISIT_STORAGE_KEY, 'false');
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/',
        firstVisit: false,
      }),
    );
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/about');
    expect(localStorage.getItem(FIRST_VISIT_STORAGE_KEY)).toBe('false');
    expect(localStorage.getItem(FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY)).toBe('true');
    subject.componentWillUnmount();
  });

  it('keeps the root route after the one-time about redirect is consumed', async () => {
    localStorage.setItem(FIRST_VISIT_STORAGE_KEY, 'false');
    localStorage.setItem(FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY, 'true');
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/',
        firstVisit: false,
      }),
    );
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/');
    subject.componentWillUnmount();
  });

  it('persists and reads the primary marker before replacing the root URL', async () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/', firstVisit: true }));
    const order = [];
    const values = new Map();
    const storage = {
      getItem: jest.fn((key) => values.get(key) || null),
      setItem: jest.fn((key, value) => {
        order.push(`set:${key}`);
        values.set(key, value);
      }),
    };
    subject.getFirstVisitRootRedirectStorage = jest.fn(() => storage);
    const originalReplaceState = window.history.replaceState.bind(window.history);
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState').mockImplementation((...args) => {
      order.push('replace');
      return originalReplaceState(...args);
    });

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/about');
    expect(order.indexOf(`set:${FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY}`)).toBeLessThan(
      order.indexOf('replace'),
    );
    expect(storage.getItem).toHaveBeenCalledWith(FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY);
    subject.componentWillUnmount();

    const refreshedSubject = stubMainSiteMountSideEffects(createSubject({ path: '/', firstVisit: true }));
    refreshedSubject.getFirstVisitRootRedirectStorage = jest.fn(() => storage);
    replaceStateSpy.mockClear();

    await act(async () => {
      await refreshedSubject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/');
    refreshedSubject.componentWillUnmount();
  });

  it('skips the root redirect when durable storage is readable but unwritable', async () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/', firstVisit: true }));
    subject.getFirstVisitRootRedirectStorage = jest.fn(() => ({
      getItem: jest.fn(() => null),
      setItem: jest.fn(() => {
        throw new Error('storage blocked');
      }),
    }));
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/');
    subject.componentWillUnmount();
  });

  it('skips the root redirect when durable storage is unavailable', async () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/', firstVisit: true }));
    subject.getFirstVisitRootRedirectStorage = jest.fn(() => null);
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/');
    subject.componentWillUnmount();
  });

  it('does not fall back to session storage when local storage is unavailable', async () => {
    const subject = stubMainSiteMountSideEffects(createSubject({ path: '/', firstVisit: true }));
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');
    const localStorageGetterSpy = jest.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('localStorage unavailable');
    });

    try {
      await act(async () => {
        await subject.componentDidMount();
      });

      expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
      expect(window.location.pathname).toBe('/');
      expect(window.sessionStorage.getItem(FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY)).toBeNull();
    } finally {
      localStorageGetterSpy.mockRestore();
      subject.componentWillUnmount();
    }
  });

  it('preserves cached direct session loads and later refreshes', async () => {
    localStorage.setItem('appCacheVersion', '2026-06-19-demo-session-and-sbt-cache-sync-v1');
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/session/demo-1',
        firstVisit: false,
      }),
    );
    subject.hasPersistedManagedCacheData = jest.fn(async (slug) => slug === 'demo-1');
    subject.reloadWindowLocation = jest.fn();
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/session/demo-1');
    expect(localStorage.getItem(FIRST_VISIT_ROOT_REDIRECT_CONSUMED_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem('appCacheVersion')).toBe('2026-10-13-civic-client-refresh-v1');
    expect(subject.reloadWindowLocation).toHaveBeenCalledTimes(1);
    subject.componentWillUnmount();

    window.history.replaceState({}, '', '/session/demo-1');
    replaceStateSpy.mockClear();
    const refreshedSubject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/session/demo-1',
        firstVisit: false,
      }),
    );
    refreshedSubject.hasPersistedManagedCacheData = jest.fn(async () => true);
    refreshedSubject.reloadWindowLocation = jest.fn();

    await act(async () => {
      await refreshedSubject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/session/demo-1');
    expect(refreshedSubject.reloadWindowLocation).not.toHaveBeenCalled();
    refreshedSubject.componentWillUnmount();
  });

  it('does not redirect first-time direct session loads without persisted session cache', async () => {
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/session/demo-1',
        firstVisit: true,
      }),
    );
    subject.hasPersistedManagedCacheData = jest.fn(async () => false);
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).not.toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/session/demo-1');
    subject.componentWillUnmount();
  });

  it('redirects a first-visit root load to the about page', async () => {
    const subject = createSubject({
      path: '/',
      firstVisit: true,
    });
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');
    subject.applySessionFallbackRedirect = jest.fn(() => null);
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    subject.manageAutoHashPersistence = jest.fn();
    subject.getDisplaySessionChainId = jest.fn(() => DEFAULT_NETWORK.id);
    subject.getDisplaySessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.resolveSessionPathSlug = jest.fn();
    subject.syncLitHooks = jest.fn();
    subject.refreshSessionInfo = jest.fn();
    subject.refreshSessionMetaFields = jest.fn();
    subject.hasPersistedManagedCacheData = jest.fn(async () => false);
    subject.syncCacheHasLoadedFlagFromPersistent = jest.fn(async () => undefined);
    subject.syncCacheHasLoadedFlagOnTransition = jest.fn(async () => undefined);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn();
    subject.handleDeepLinkScan = jest.fn();

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/about');
    expect(window.location.pathname).toBe('/about');

    render(<MemoryRouter initialEntries={['/about']}>{subject.render()}</MemoryRouter>);

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ABOUT_ROOT)).toBeInTheDocument();
    subject.componentWillUnmount();
  });

  it('does not restore the mount session after navigating during cache initialization', async () => {
    const deferredCacheInit = createDeferred();
    initCacheManager.mockReturnValueOnce(deferredCacheInit.promise);
    const props = buildProps({
      path: '/session/edge',
      sessionState: {
        primarySessionSlug: 'edge',
        primarySessionExplicit: true,
      },
    });
    setRoute('/session/edge');
    const subject = new AppShell(props);
    subject.setState = jest.fn((next) => {
      const patch = typeof next === 'function' ? next(subject.state, subject.props) : next;
      subject.state = { ...subject.state, ...(patch || {}) };
      return patch;
    });
    subject.applySessionFallbackRedirect = jest.fn(() => null);
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    subject.manageAutoHashPersistence = jest.fn();
    subject.getDisplaySessionChainId = jest.fn(() => DEFAULT_NETWORK.id);
    subject.getDisplaySessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.resolveSessionPathSlug = jest.fn();
    subject.syncLitHooks = jest.fn();
    subject.refreshSessionInfo = jest.fn();
    subject.refreshSessionMetaFields = jest.fn();
    subject.hasPersistedManagedCacheData = jest.fn(async () => false);
    subject.syncCacheHasLoadedFlagOnTransition = jest.fn(async () => undefined);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn();
    subject.handleDeepLinkScan = jest.fn();

    const mountPromise = subject.componentDidMount();
    await Promise.resolve();

    setRoute('/session/alpha');
    await act(async () => {
      deferredCacheInit.resolve();
      await mountPromise;
    });

    expect(props.changeActiveSessionSlug).not.toHaveBeenCalledWith('edge');
    expect(props.changeActiveSessionSlug).not.toHaveBeenCalled();
  });

  it('routes survey listener events through the AppShell survey controller host', () => {
    const subject = createSubject({
      path: '/surveys',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    subject.onNewSurveyEventDetectedForGroup = jest.fn();

    expect(subject.startSurveyAndQuestionEventListenerForGroup('edge')).toBe(true);

    expect(contractScripts.removeSurveyEventsListener).toHaveBeenCalledWith('none', 'edge');
    expect(contractScripts.listenForSurveyEvents).toHaveBeenCalledWith('none', expect.any(Function), 'edge');

    const handler = contractScripts.listenForSurveyEvents.mock.calls[0][1];
    const event = { type: 'SurveyCreated', surveyId: '0xsurvey' };
    handler(event);

    expect(subject.onNewSurveyEventDetectedForGroup).toHaveBeenCalledWith('edge', event);
  });

  it('redirects a general route to the first list-scoped session once and consumes the redirect', async () => {
    globalThis.CE_SESSION_SCAN_SCOPE = 'list';
    globalThis.CE_SESSION_SCAN_SLUGS = [' Edge ', 'alpha'];

    const sessionConfig = buildSessionConfig({
      slug: 'edge',
      sessionName: 'Edge Session',
    });
    const subject = createSubject({
      path: '/session/general',
      activeSessionSlug: 'edge',
      sessionConfig,
    });
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');

    expect(subject.getSessionFallbackPreferredTarget()).toEqual({
      slug: 'edge',
      path: '/session/edge',
    });

    const firstRender = render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'edge');
    expect(replaceStateSpy).toHaveBeenCalledTimes(1);
    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/session/edge');
    expect(window.location.pathname).toBe('/session/edge');

    const storageKey = subject.getSessionFallbackRedirectStorageKey('edge');
    expect(window.sessionStorage.getItem(storageKey)).toBe('true');

    firstRender.unmount();
    replaceStateSpy.mockClear();

    const secondSubject = createSubject({
      path: '/session/general',
      activeSessionSlug: 'edge',
      sessionConfig,
    });

    render(secondSubject.render());

    expect(window.location.pathname).toBe('/session/general');
    expect(window.sessionStorage.getItem(storageKey)).toBe('true');
    expect(replaceStateSpy).not.toHaveBeenCalled();
  });

  it('keeps PUBLIC_URL when canonicalizing /new to /session/new', async () => {
    // Synthetic subpath fixture: current deploys use '/', but we intentionally
    // keep this coverage so optional subpath hosting keeps working.
    process.env.PUBLIC_URL = '/ce/';
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState');
    const subject = createSubject({
      path: '/new',
      search: '?sessionId=edge-session-id',
    });
    window.history.replaceState({}, '', '/ce/new?sessionId=edge-session-id#preview=1');

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_WIZARD_ROOT)).toBeInTheDocument();
    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', '/ce/session/new?sessionId=edge-session-id#preview=1');
  });

  it('replaces the bare EDDY entry with the Worker-backed group and interview link', async () => {
    const subject = createSubject({ path: '/session/eddy26' });
    const LocationProbe = () => {
      const location = useLocation();
      const navigationType = useNavigationType();
      return <output data-testid="entry-location">{`${navigationType} ${location.pathname}${location.search}`}</output>;
    };
    render(
      <MemoryRouter initialEntries={['/session/eddy26']}>
        {subject.render()}
        <LocationProbe />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('entry-location')).toHaveTextContent(
        'REPLACE /session/eddy26?worker=https%3A%2F%2Fce-eddy26-d9702b0d3c41.agalmic.workers.dev&joinGroup=eddy-2026&mode=interview',
      ),
    );
    expect(mockOnePageSession).not.toHaveBeenCalled();
  });

  it('leaves a bare EDDY address alone once its page has taken a link’s request out of it', async () => {
    const subject = createSubject({ path: '/session/eddy26' });
    window.history.replaceState({ [SESSION_LINK_HANDLED_STATE]: true }, '', '/session/eddy26');
    const LocationProbe = () => {
      const location = useLocation();
      return <output data-testid="entry-location">{`${location.pathname}${location.search}`}</output>;
    };
    render(
      <MemoryRouter initialEntries={['/session/eddy26']}>
        {subject.render()}
        <LocationProbe />
      </MemoryRouter>,
    );
    // It goes on to load the session, at the address as it is.
    expect(await screen.findByText(/Resolving eddy26 Session/)).toBeInTheDocument();
    expect(screen.getByTestId('entry-location')).toHaveTextContent(/^\/session\/eddy26$/);
  });

  it('renders the sponsor root and forwards session query params to SponsorPage', async () => {
    const subject = createSubject({
      path: '/sponsor',
      search: '?sessionID=edge-session-id&chainId=registry-84532',
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SPONSOR_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sponsor-page')).toHaveAttribute(
      'data-initial-session-id',
      'edge-session-id',
    );
    expect(screen.getByTestId('mock-sponsor-page')).toHaveAttribute('data-initial-registry-chain-id', '84532');
    expect(screen.getByTestId('mock-sponsor-page')).toHaveAttribute('data-network-id', '84532');
  });

  it('does not expose the private Telegram demo setup route', async () => {
    const subject = createSubject({
      path: '/telegram-demo-setup',
      activeSessionSlug: 'edge',
    });
    subject.state = {
      ...subject.state,
      isCacheManagerReady: false,
      cacheHasLoaded: false,
      isAllCachesReady: false,
    };

    render(subject.render());

    expect(await screen.findByText('Page not found')).toBeInTheDocument();
    expect(screen.getByText('This address doesn’t match any page here.')).toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.textContent === 'Path: /telegram-demo-setup')).toBeInTheDocument();
  });

  it.each(['/debate', '/beta', '/contributors', '/matrix', '/demos'])(
    'renders the normal not-found view for removed page %s without waiting for cache bootstrap',
    async (path) => {
      const subject = createSubject({ path });
      subject.state = {
        ...subject.state,
        isCacheManagerReady: false,
        cacheHasLoaded: false,
        isAllCachesReady: false,
        isSurveyCacheReady: false,
        isQuestionCacheReady: false,
        isResponsesCacheReady: false,
        isSBTCacheReady: false,
      };

      render(subject.render());

      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
      expect(screen.getByText(`Path: ${path}`)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /back to home/i })).toHaveAttribute('href', '/');
    },
  );

  it('renders the tag page route without waiting for cache bootstrap', async () => {
    const subject = createSubject({ path: '/tag/governance+ai' });
    subject.state = {
      ...subject.state,
      isCacheManagerReady: false,
      cacheHasLoaded: false,
      isAllCachesReady: false,
      isSurveyCacheReady: false,
      isQuestionCacheReady: false,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
    };

    render(subject.render());

    expect(await screen.findByTestId('mock-tag-page')).toHaveAttribute('data-path', '/tag/governance+ai');
    expect(screen.getByTestId('mock-tag-page')).toHaveAttribute('data-active-session-slug', 'edge');
    expect(screen.getByTestId('mock-tag-page')).toHaveAttribute('data-network-id', '84532');
  });

  it('renders a clean 404 for unsupported routes without waiting for cache bootstrap', async () => {
    const path = '/not-a-supported-route';
    const subject = createSubject({ path });
    subject.state = {
      ...subject.state,
      isCacheManagerReady: false,
      cacheHasLoaded: false,
      isAllCachesReady: false,
      isSurveyCacheReady: false,
      isQuestionCacheReady: false,
      isResponsesCacheReady: false,
      isSBTCacheReady: false,
    };

    render(subject.render());

    expect(await screen.findByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(screen.getByText('This address doesn’t match any page here.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to home/i })).toHaveAttribute('href', '/');
  });

  it.each(['/sessionevil', '/sessions'])('renders a clean 404 for invalid session prefix %s', async (path) => {
    const subject = createSubject({ path });

    render(subject.render());

    expect(await screen.findByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).not.toBeInTheDocument();
    expect(mockOnePageSession).not.toHaveBeenCalled();
  });

  it.each(['/atlas-old', '/surveys-old', '/questions-old', '/foo/question/abc'])(
    'renders a clean 404 for invalid lookalike route %s',
    async (path) => {
      const subject = createSubject({ path });

      render(subject.render());

      expect(await screen.findByRole('heading', { name: /page not found/i })).toBeInTheDocument();
      expect(screen.queryByTestId(E2E_TESTIDS.PAGE_ATLAS_ROOT)).not.toBeInTheDocument();
      expect(screen.queryByTestId(E2E_TESTIDS.PAGE_SURVEYS_ROOT)).not.toBeInTheDocument();
      expect(screen.queryByTestId(E2E_TESTIDS.PAGE_QUESTIONS_ROOT)).not.toBeInTheDocument();
      expect(mockSurveyPage).not.toHaveBeenCalled();
    },
  );

  it.each(['/compare', '/compare/'])('renders the compare route root for %s', async (path) => {
    const subject = createSubject({ path });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_COMPARE_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-compare-addresses')).toHaveAttribute('data-first-address', '');
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-active-session-slug', 'edge');
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-cache-ready', 'true');
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-profile-scan-enabled', 'true');
  });

  it.each(['/compare', '/u/0x1111111111111111111111111111111111111111'])(
    'verifies a discovery-only Worker config before loading %s',
    async (path) => {
      const workerOrigin = 'https://comparison-worker.example.com';
      const config = {
        slug: 'comparison-session',
        sessionId: '0x00112233445566778899aabbccddeeff',
        configRevision: 'revision-1',
        corsWorkerUrl: workerOrigin,
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      };
      const hint = { ...config, sessionModeProfile: { profileVersion: 1, authority: { mode: 'worker_canonical' } } };
      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ ok: true, sessionSlug: config.slug, config }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      const subject = createSubject({
        path,
        search: '?session=comparison-session',
        activeSessionSlug: config.slug,
        sessionConfig: hint,
      });
      const view = render(subject.render());
      expect(screen.getByTestId('ce-worker-canonical-bootstrap-status')).toHaveTextContent('Loading Session');
      expect(mockCompareAddresses).not.toHaveBeenCalled();
      expect(mockUserPage).not.toHaveBeenCalled();
      await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
      view.rerender(subject.render());
      await waitFor(() => expect(path === '/compare' ? mockCompareAddresses : mockUserPage).toHaveBeenCalled());
      expect(fetchSpy).toHaveBeenCalledWith(
        `${workerOrigin}/session-config?slug=comparison-session`,
        expect.objectContaining({ method: 'GET' }),
      );
      // Hydration must use the verified full config, not the incomplete discovery hint.
      expect(subject.getCacheSessionCfg(config.slug)).toEqual(config);
      expect(subject.getCacheSessionCfg('another-session')).not.toEqual(config);
    },
  );

  it("opens a listed Worker session's question link without worker=", async () => {
    const listed = KNOWN_SESSIONS['rxc-ra-2'];
    const config = {
      slug: 'rxc-ra-2',
      sessionId: listed.sessionId,
      configRevision: 'revision-1',
      corsWorkerUrl: listed.worker,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, sessionSlug: config.slug, config }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const subject = createSubject({ path: '/question/0xabc', search: '?session=rxc-ra-2', sessionConfig: null });

    const view = render(subject.render());

    expect(await screen.findByTestId('ce-worker-canonical-bootstrap-status')).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        `${listed.worker}/session-config?slug=rxc-ra-2`,
        expect.objectContaining({ method: 'GET' }),
      ),
    );
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());
    expect(await screen.findByTestId('mock-survey-tool')).toHaveAttribute('data-session-slug', 'rxc-ra-2');
    // The listed session's address stays clean once its Worker is verified.
    expect(window.location.search).toBe('?session=rxc-ra-2');
  });

  it('does not open a clean question link through a Worker this browser only remembers', async () => {
    const workerOrigin = 'https://remembered-worker.example';
    localStorage.setItem(
      'ce:sessionWorkerConfigCache:v1',
      JSON.stringify({
        v: 3,
        bySession: {
          remembered: {
            slug: 'unlisted-room',
            sessionIdHex: '0x11111111111111111111111111111111',
            registryChainId: 0,
            authorityMode: 'worker_canonical',
            workerOrigin,
            config: { corsWorkerUrl: workerOrigin },
            canonicalConfig: { slug: 'unlisted-room' },
          },
        },
      }),
    );
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const subject = createSubject({ path: '/question/0xabc', search: '?session=unlisted-room', sessionConfig: null });

    render(subject.render());

    expect(screen.queryByTestId('ce-worker-canonical-bootstrap-status')).toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetchSpy.mock.calls.some(([url]) => String(url).startsWith(workerOrigin))).toBe(false);
    expect(window.location.search).not.toContain('worker=');
  });

  it('keeps pure Worker comparison session-scoped without invoking the on-chain profile scanner', async () => {
    const workerConfig = buildSessionConfig({
      slug: 'worker-session',
      networkChainId: null,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: '/compare',
      search: '?session=worker-session',
      activeSessionSlug: 'worker-session',
      sessionConfig: workerConfig,
    });

    subject.state = {
      ...subject.state,
      isAllCachesReady: false,
      isSBTCacheReady: false,
      isQuestionCacheReady: true,
      isSurveyCacheReady: true,
      isResponsesCacheReady: true,
    };

    verifyWorkerRouteFixture(subject, workerConfig);
    render(subject.render());

    expect(await screen.findByTestId('mock-compare-addresses')).toHaveAttribute(
      'data-active-session-slug',
      'worker-session',
    );
    // Its AI requests need the verified session settings, not only the session's name.
    expect(mockCompareAddresses).toHaveBeenLastCalledWith(expect.objectContaining({ sessionConfig: workerConfig }));
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-session-config-slug', 'worker-session');
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-profile-scan-enabled', 'false');
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-cache-ready', 'true');
  });

  it('retains on-chain profile enrichment for Worker sessions with an explicit SBT gate', async () => {
    const hybridProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    hybridProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    hybridProfile.evm.registryChainId = 11155420;
    hybridProfile.encryption.accessConditions = {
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
    const hybridConfig = buildSessionConfig({
      slug: 'worker-sbt-session',
      networkChainId: 11155420,
      sessionModeProfile: hybridProfile,
    });
    const subject = createSubject({
      path: '/compare',
      search: '?session=worker-sbt-session',
      activeSessionSlug: 'worker-sbt-session',
      sessionConfig: hybridConfig,
    });

    verifyWorkerRouteFixture(subject, hybridConfig);
    render(subject.render());

    expect(await screen.findByTestId('mock-compare-addresses')).toHaveAttribute(
      'data-active-session-slug',
      'worker-sbt-session',
    );
    expect(screen.getByTestId('mock-compare-addresses')).toHaveAttribute('data-profile-scan-enabled', 'true');
  });

  it('switches page roots cleanly when navigating between surveys and questions routes', async () => {
    const { rerender } = render(createSubject({ path: '/surveys' }).render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SURVEYS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-survey-page')).toHaveAttribute('data-active-session-slug', 'edge');
    expect(screen.getByTestId('mock-survey-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-survey-page')).toHaveAttribute('data-survey-id', '');

    rerender(createSubject({ path: '/questions' }).render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_QUESTIONS_ROOT)).toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.PAGE_SURVEYS_ROOT)).not.toBeInTheDocument();
  });

  it('keeps an explicit demo-only query session slug for survey route display context after cache bootstrap', async () => {
    const demoConfig = buildSessionConfig({
      slug: 'rxc',
      sessionName: 'Weyl v. Yarvin Debate',
      __registry: {},
    });
    const subject = createSubject({
      path: '/surveys',
      search: '?session=DEBATE',
      activeSessionSlug: 'edge',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'rxc' ? demoConfig : null));

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SURVEYS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-survey-page')).toHaveAttribute('data-active-session-slug', 'edge');
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('DEBATE', { allowDemoFallback: true });
  });

  it('pins generic question results to the explicit query session slug and scopes refresh callbacks', async () => {
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path: '/questions/results',
      search: '?session=edge',
      activeSessionSlug: 'stale',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_QUESTIONS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-survey-page')).toHaveAttribute('data-active-session-slug', 'edge');
    const latestProps = mockSurveyPage.mock.calls[mockSurveyPage.mock.calls.length - 1][0] || {};
    expect(latestProps.autoOpenResults).toBe(true);
    expect(latestProps.sessionSlug).toBe('edge');
    expect(latestProps.sessionSlugPinned).toBe(true);

    latestProps.refreshQuestionResponses(['q1']);
    expect(subject.refreshQuestionResponses).toHaveBeenCalledWith(['q1'], { slug: 'edge' });
  });

  it('refreshes both built-in demo question sources for direct demo results routes', async () => {
    const sessionConfig = buildSessionConfig({
      slug: 'demo',
      sessionName: 'Context Engine',
      __registry: {},
    });
    const subject = createSubject({
      path: '/questions/results',
      search: '?session=demo',
      activeSessionSlug: 'stale',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_QUESTIONS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-survey-page')).toHaveAttribute('data-active-session-slug', 'demo');
    const latestProps = mockSurveyPage.mock.calls[mockSurveyPage.mock.calls.length - 1][0] || {};
    expect(latestProps.autoOpenResults).toBe(true);
    expect(latestProps.sessionSlug).toBe('demo');
    expect(latestProps.sessionSlugPinned).toBe(true);

    await latestProps.refreshQuestionMetadata({ reason: 'test' });
    await latestProps.refreshQuestionResponses(['q1']);
    await latestProps.refreshSurveyResponsesByID('survey-1');

    expect(subject.refreshQuestionMetadataForGroup).toHaveBeenCalledWith('demo', { reason: 'test' });
    expect(subject.refreshQuestionMetadataForGroup).toHaveBeenCalledWith('', { reason: 'test' });
    expect(subject.refreshQuestionResponses).toHaveBeenCalledWith(['q1'], { slug: 'demo' });
    expect(subject.refreshQuestionResponses).toHaveBeenCalledWith(['q1'], { slug: '' });
    expect(subject.refreshSurveyResponsesByIDForGroup).toHaveBeenCalledWith('demo', 'survey-1');
    expect(subject.refreshSurveyResponsesByIDForGroup).toHaveBeenCalledWith('', 'survey-1');
  });

  it('does not block direct demo question results on a stale inherited active session', async () => {
    const demoConfig = buildSessionConfig({
      slug: '',
      sessionName: 'Context Engine',
      networkChainId: 11155420,
      __registry: {},
    });
    const subject = createSubject({
      path: '/questions/results',
      search: '?session=demo',
      activeSessionSlug: 'stale',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug, opts = {}) =>
      slug === '' && opts?.allowDemoFallback === true ? demoConfig : null,
    );
    subject.getSessionCfg = jest.fn(() => null);
    subject.getSessionChainId = jest.fn(() => null);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.resolveSessionPathSlug = jest.fn();
    subject._sessionPathResolver.getSlugStatus = jest.fn(() => ({
      hasAttempted: true,
      isPending: false,
      retryCount: 0,
      lastErrorTs: null,
    }));

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_QUESTIONS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-survey-page')).toHaveAttribute('data-active-session-slug', 'demo');
    const latestProps = mockSurveyPage.mock.calls[mockSurveyPage.mock.calls.length - 1][0] || {};
    expect(latestProps.autoOpenResults).toBe(true);
    expect(latestProps.sessionSlug).toBe('demo');
    expect(latestProps.sessionSlugPinned).toBe(true);
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalledWith('stale');
    expect(subject.resolveSessionPathSlug).toHaveBeenCalledWith('demo');
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('demo', { allowDemoFallback: true });
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('', { allowDemoFallback: true });
  });

  it('resolves direct demo question results before mounting display-only fallback contracts', async () => {
    const demoConfig = buildSessionConfig({
      slug: '',
      sessionName: 'Context Engine',
      networkChainId: 11155420,
      __registry: {},
    });
    const subject = createSubject({
      path: '/questions/results',
      search: '?session=demo',
      activeSessionSlug: 'stale',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug, opts = {}) =>
      slug === '' && opts?.allowDemoFallback === true ? demoConfig : null,
    );
    subject.getSessionCfg = jest.fn(() => null);
    subject.getSessionChainId = jest.fn(() => null);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.resolveSessionPathSlug = jest.fn();

    render(subject.render());

    expect(mockSurveyPage).not.toHaveBeenCalled();
    expect(subject.resolveSessionPathSlug).toHaveBeenCalledWith('demo');
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalledWith('stale');
  });

  it('renders the session docs route with the resolved session config', async () => {
    const sessionConfig = buildSessionConfig();
    seedSessionRegistryCache(sessionConfig);
    const subject = createSubject({
      path: `/session/${SESSION_ID}/docs`,
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_DOCS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-session-docs-page')).toHaveAttribute('data-session-token', SESSION_ID);
    expect(screen.getByTestId('mock-session-docs-page')).toHaveAttribute('data-session-slug', 'edge');
    expect(screen.getByTestId('mock-session-docs-page')).toHaveAttribute(
      'data-session-id-hex',
      '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    );
  });

  it('gives another session’s settings a fresh page instead of the last one’s edits', async () => {
    const edge = buildSessionConfig();
    seedSessionRegistryCache(edge);
    const view = render(createSubject({ path: '/session/edge/settings', sessionConfig: edge }).render());
    const draft = await screen.findByTestId('mock-session-settings-draft');
    expect(draft).toHaveValue('Edge Session');
    fireEvent.change(draft, { target: { value: 'Edited for edge' } });

    const harbor = buildSessionConfig({
      slug: 'harbor',
      sessionName: 'Harbor Session',
      __registry: { sessionIdHex: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    });
    seedSessionRegistryCache(harbor);
    view.rerender(createSubject({ path: '/session/harbor/settings', sessionConfig: harbor }).render());

    await waitFor(() => expect(screen.getByTestId('mock-session-settings-draft')).toHaveValue('Harbor Session'));
  });

  it('opens a session’s About page as its settings page, read-only', async () => {
    const edge = buildSessionConfig();
    seedSessionRegistryCache(edge);
    const view = render(createSubject({ path: '/session/edge/about', sessionConfig: edge }).render());
    expect(await screen.findByTestId('mock-session-settings-draft')).toHaveAttribute('data-page', 'about');
    view.rerender(createSubject({ path: '/session/edge/settings', sessionConfig: edge }).render());
    await waitFor(() =>
      expect(screen.getByTestId('mock-session-settings-draft')).toHaveAttribute('data-page', 'settings'),
    );
  });

  it('forwards validated worker discovery to an unregistered worker-canonical docs route', async () => {
    const workerOrigin = 'https://worker-docs.example.workers.dev';
    const workerConfig = {
      slug: 'worker-docs',
      sessionId: '0x00112233445566778899aabbccddeeff',
      configRevision: 'worker-docs-revision-1',
      corsWorkerUrl: workerOrigin,
      sessionName: 'Worker Docs',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          sessionSlug: workerConfig.slug,
          config: workerConfig,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const subject = createSubject({
      path: '/session/worker-docs/docs',
      search: `?worker=${encodeURIComponent(workerOrigin)}`,
      sessionConfig: null,
    });
    subject.resolveSessionPathSlug = jest.fn();

    const view = render(subject.render());

    expect(await screen.findByTestId('ce-worker-canonical-bootstrap-status')).toBeInTheDocument();
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_DOCS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-session-docs-page')).toHaveAttribute('data-worker-origin', workerOrigin);
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
  });

  it('renders the session route with resolved session metadata', async () => {
    const sessionConfig = buildSessionConfig({
      sessionName: 'Signals Session',
      sessionInfo: 'Session detail copy',
      sessionHeader: 'https://example.com/signals-session.png',
    });
    seedSessionRegistryCache(sessionConfig);
    const subject = createSubject({
      path: `/session/${SESSION_ID}`,
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-name', 'Signals Session');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'edge');
    expect(mockOnePageSession.mock.calls[mockOnePageSession.mock.calls.length - 1][0]?.ensureLightSbtDiscovery).toBe(
      subject.ensureLightSbtDiscovery,
    );
    expect(mockOnePageSession.mock.calls[mockOnePageSession.mock.calls.length - 1][0]?.ensureLightSbtUniverse).toBe(
      subject.ensureLightSbtUniverse,
    );
  });

  it('prefers registry-backed slug session configs and forwards scoped Lit hooks', async () => {
    const litHooks = { saveKey: jest.fn(), getKey: jest.fn() };
    const sessionConfig = buildSessionConfig({
      slug: 'live-session',
      sessionName: 'Live Registry Session',
      networkChainId: 11155420,
      corsWorkerUrl: 'https://worker.example.test',
      __registry: {
        sessionIdHex: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        gateAuthority: 'onchain',
        gatesByResource: {
          default: {
            lookupStatus: 'ok',
            sbtAddresses: ['0x0000000000000000000000000000000000000101'],
            chainId: 11155420,
            mode: 'any',
          },
        },
      },
    });
    seedSessionRegistryCache(sessionConfig);
    sessionRegistryStore.getSessionConfig.mockImplementation((slug) =>
      slug === 'live-session' ? sessionConfig : null,
    );
    const subject = createSubject({
      path: '/session/live-session',
      activeSessionSlug: 'live-session',
      sessionConfig: null,
    });
    subject.state = {
      ...subject.state,
      litHooks,
    };

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute(
      'data-session-name',
      'Live Registry Session',
    );
    const latestProps = mockOnePageSession.mock.calls[mockOnePageSession.mock.calls.length - 1][0] || {};
    expect(sessionRegistryStore.getSessionConfig).toHaveBeenCalledWith('live-session');
    expect(latestProps.sessionConfig).toEqual(
      expect.objectContaining({
        slug: 'live-session',
        corsWorkerUrl: 'https://worker.example.test',
      }),
    );
    expect(latestProps.litHooks).toBe(litHooks);
  });

  it('matches PUBLIC_URL-prefixed session routes when the app is served from a subpath', async () => {
    // '/ce/' is a representative subpath fixture, not a special production-only
    // route. It guards the optional PUBLIC_URL deployment mode.
    process.env.PUBLIC_URL = '/ce/';
    const sessionConfig = buildSessionConfig({
      sessionName: 'Signals Session',
      sessionInfo: 'Session detail copy',
      sessionHeader: 'https://example.com/signals-session.png',
    });
    seedSessionRegistryCache(sessionConfig);
    const subject = createSubject({
      path: '/ce/session/edge',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-name', 'Signals Session');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'edge');
  });

  it('resolves PUBLIC_URL-prefixed SBT detail paths during route reinitialization', () => {
    process.env.PUBLIC_URL = '/ce/';
    const sbtAddress = '0x1234567890abcdef1234567890abcdef12345678';
    const subject = createSubject({ path: `/ce/group/${sbtAddress}` });

    expect(subject.getSbtAddressFromPath(`/ce/group/${sbtAddress}`)).toBe(sbtAddress);
  });

  it('renders the session route with explicit demo-session metadata when strict shared config misses', async () => {
    const demoConfig = buildSessionConfig({
      slug: 'rxc',
      sessionName: 'Weyl v. Yarvin Debate',
      sessionInfo: 'Debate session info',
      sessionHeader: 'https://example.com/rxc-session.png',
      __registry: {},
    });
    const subject = createSubject({
      path: '/session/rxc',
      activeSessionSlug: 'edge',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'rxc' ? demoConfig : null));

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute(
      'data-session-name',
      'Weyl v. Yarvin Debate',
    );
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'rxc');
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('rxc', { allowDemoFallback: true });
  });

  it('keeps /session/demo as a demo UI route while sourcing questions from the default bucket', async () => {
    const demoConfig = buildSessionConfig({
      slug: '',
      sessionName: 'Context Engine',
      sessionInfo: 'Default demo session info',
      __registry: undefined,
    });
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'demo' || slug === '' ? demoConfig : null));
    subject.resolveSessionPathSlug = jest.fn();

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'demo');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-question-session-slug', '');
    const latestProps = mockOnePageSession.mock.calls[mockOnePageSession.mock.calls.length - 1][0] || {};
    await latestProps.refreshQuestionMetadata({ reason: 'test' });
    await latestProps.refreshQuestionResponses(['q1']);
    await latestProps.refreshSurveyResponsesByID('survey-1');
    expect(subject.refreshQuestionMetadataForGroup).toHaveBeenCalledWith('', { reason: 'test' });
    expect(subject.refreshQuestionMetadataForGroup).toHaveBeenCalledWith('demo', { reason: 'test' });
    expect(subject.refreshQuestionResponses).toHaveBeenCalledWith(['q1'], { slug: '' });
    expect(subject.refreshQuestionResponses).toHaveBeenCalledWith(['q1'], { slug: 'demo' });
    expect(subject.refreshSurveyResponsesByIDForGroup).toHaveBeenCalledWith('', 'survey-1');
    expect(subject.refreshSurveyResponsesByIDForGroup).toHaveBeenCalledWith('demo', 'survey-1');
    expect(subject.resolveSessionPathSlug).toHaveBeenCalledWith('demo');
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('demo', { allowDemoFallback: true });
  });

  it('surfaces the canonical primary demo name through the /session/demo alias', async () => {
    const demoConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2',
      sessionName: 'Demo Session',
      sessionInfo: 'Canonical Worker demo session info',
      networkChainId: 11155420,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo-sh',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'demo' ? demoConfig : null));
    subject.resolveSessionPathSlug = jest.fn();

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-name', 'Demo Session');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'demo-sh');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-question-session-slug', 'demo-sh');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-network-id', '');
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
  });

  it('initializes canonical Worker caches under the config slug behind /session/demo', async () => {
    const demoConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2',
      sessionName: 'Demo Session',
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo-sh',
      sessionConfig: null,
    });
    subject.getCacheSessionCfg = jest.fn(() => demoConfig);
    subject.startCacheReinitRun = jest.fn(() => 1);
    subject.isCacheReinitRunActive = jest.fn(() => true);
    subject.initializeQuestionCacheForGroup = jest.fn(async () => undefined);
    subject.fetchQuestionResponsesChunkedForGroup = jest.fn(async () => undefined);
    subject.initializeSurveyCacheForGroup = jest.fn(async () => undefined);
    subject.initializeSbtCacheForGroup = jest.fn(async () => undefined);
    subject.startSbtEventListenerForGroup = jest.fn();
    subject.setReadinessStateIfChanged = jest.fn();
    subject.checkAllCachesReady = jest.fn();

    await expect(subject.initializeWorkerCanonicalCachesForGroup('demo')).resolves.toBe(true);

    expect(subject.getCacheSessionCfg).toHaveBeenCalledWith('demo');
    expect(subject.initializeQuestionCacheForGroup).toHaveBeenCalledWith('demo-sh');
    expect(subject.fetchQuestionResponsesChunkedForGroup).toHaveBeenCalledWith('demo-sh');
    expect(subject.initializeSurveyCacheForGroup).toHaveBeenCalledWith('demo-sh');
  });

  it('uses registry-backed /session/demo metadata instead of the placeholder display fallback', async () => {
    const registryConfig = buildSessionConfig({
      slug: 'demo',
      sessionName: 'demo',
      sessionInfo: 'Registry demo session info',
      sessionHeader: 'https://example.com/registry-demo-session.png',
      networkChainId: 11155420,
      __registry: {
        registryChainId: 11155420,
        sessionIdHex: '0xe2910e4d8ca642b0b952a20f1bcdf8be',
        metadataURI: 'ar://U95-Z7iN8UmWXWuqz_Zk_OwFiqqgjHmubhFuQ1XHG1U',
      },
    });
    const placeholderConfig = buildSessionConfig({
      slug: '',
      sessionName: 'Context Engine',
      sessionInfo: 'Default demo session info',
      __registry: undefined,
    });
    seedSessionRegistryCache(registryConfig);
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'demo' ? placeholderConfig : null));
    subject.resolveSessionPathSlug = jest.fn();

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-name', 'demo');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-session-info', 'Registry demo session info');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-session-slug', 'demo');
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-question-session-slug', 'demo');
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
  });

  it('uses the default bucket for /session/demo cache bootstrap when only display fallback exists', () => {
    const demoConfig = buildSessionConfig({
      slug: '',
      sessionName: 'Context Engine',
      __registry: undefined,
    });
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'demo' || slug === '' ? demoConfig : null));

    expect(subject.getActiveSessionSourceSlug()).toBe('');
  });

  it('renders /session/demo from default fallback metadata when no registry session exists', async () => {
    const demoConfig = buildSessionConfig({
      slug: '',
      sessionName: 'Context Engine',
      __registry: undefined,
    });
    const subject = createSubject({
      path: '/session/demo',
      activeSessionSlug: 'demo',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === '' ? demoConfig : null));

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(screen.getByTestId('mock-one-page-demo')).toHaveAttribute('data-question-session-slug', '');
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('demo', { allowDemoFallback: true });
    expect(getDemoSessionConfigBySlug).toHaveBeenCalledWith('', { allowDemoFallback: true });
  });

  it('initializes session-route caches when only display fallback metadata provides the network', async () => {
    const demoConfig = buildSessionConfig({
      slug: 'demo-1',
      sessionName: 'Demo Session',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
    });
    const subject = createSubject({
      path: '/session/demo-1',
      activeSessionSlug: 'demo-1',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'demo-1' ? demoConfig : null));
    subject.applySessionFallbackRedirect = jest.fn(() => null);
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    subject.manageAutoHashPersistence = jest.fn();
    subject.isFirstVisitRootRedirectEnabled = jest.fn(() => false);
    subject.resolveSessionPathSlug = jest.fn();
    subject.syncLitHooks = jest.fn();
    subject.refreshSessionInfo = jest.fn();
    subject.refreshSessionMetaFields = jest.fn();
    subject.hasPersistedManagedCacheData = jest.fn(async () => false);
    subject.syncCacheHasLoadedFlagFromPersistent = jest.fn(async () => undefined);
    subject.syncCacheHasLoadedFlagOnTransition = jest.fn(async () => undefined);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.getDisplaySessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.initializeQuestionCache = jest.fn(async () => undefined);
    subject.initializeSbtCache = jest.fn(async () => undefined);
    subject.fetchQuestionResponsesChunked = jest.fn(async () => undefined);
    subject.initializeSurveyCache = jest.fn(async () => undefined);
    subject.startSbtEventListener = jest.fn();
    subject.startSurveyAndQuestionEventListener = jest.fn();
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn();
    subject.handleDeepLinkScan = jest.fn();

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(subject.getDisplaySessionNetwork).toHaveBeenCalledWith('demo-1');
    expect(subject.initializeQuestionCache).toHaveBeenCalledTimes(1);
    expect(subject.initializeSbtCache).toHaveBeenCalledWith({ mode: 'partial' });
    expect(subject.fetchQuestionResponsesChunked).toHaveBeenCalledTimes(1);
    expect(subject.initializeSurveyCache).toHaveBeenCalledTimes(1);

    subject.componentWillUnmount();
  });

  it('warms no session caches in the background on About', async () => {
    // About's Demo button opens its own listed session, so About warms no
    // session's caches, though demo-sh here would be a reachable Worker session.
    const demoConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionName: 'Demo Session',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: '/about',
      activeSessionSlug: '',
      sessionConfig: null,
    });
    getDemoSessionConfigBySlug.mockImplementation((slug) => (slug === 'demo-sh' ? demoConfig : null));
    subject.applySessionFallbackRedirect = jest.fn(() => null);
    subject.syncSessionFallbackRedirectConsumption = jest.fn();
    subject.manageAutoHashPersistence = jest.fn();
    subject.resolveSessionPathSlug = jest.fn();
    subject.syncLitHooks = jest.fn();
    subject.refreshSessionInfo = jest.fn();
    subject.refreshSessionMetaFields = jest.fn();
    subject.hasPersistedManagedCacheData = jest.fn(async () => false);
    subject.syncCacheHasLoadedFlagFromPersistent = jest.fn(async () => undefined);
    subject.syncCacheHasLoadedFlagOnTransition = jest.fn(async () => undefined);
    subject.getSessionNetwork = jest.fn(() => null);
    subject.getDisplaySessionNetwork = jest.fn((slug) => (slug === 'demo-sh' ? DEFAULT_NETWORK : null));
    subject.initializeQuestionCacheForGroup = jest.fn(async () => undefined);
    subject.fetchQuestionResponsesChunkedForGroup = jest.fn(async () => undefined);
    subject.initializeSurveyCacheForGroup = jest.fn(async () => undefined);
    subject.initializeSbtCacheForGroup = jest.fn(async () => undefined);
    subject.initializeQuestionCache = jest.fn(async () => undefined);
    subject.initializeSbtCache = jest.fn(async () => undefined);
    subject.fetchQuestionResponsesChunked = jest.fn(async () => undefined);
    subject.initializeSurveyCache = jest.fn(async () => undefined);
    subject.startSbtEventListener = jest.fn();
    subject.startSurveyAndQuestionEventListener = jest.fn();
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => false);
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.checkAllCachesReady = jest.fn();
    subject.handleDeepLinkScan = jest.fn();

    await act(async () => {
      await subject.componentDidMount();
    });
    subject.componentDidUpdate({ ...subject.props, path: '/' }, subject.state);

    for (const load of [
      'initializeQuestionCacheForGroup',
      'fetchQuestionResponsesChunkedForGroup',
      'initializeSurveyCacheForGroup',
      'initializeSbtCacheForGroup',
      'initializeWorkerCanonicalCachesForGroup',
      'initializeQuestionCache',
      'initializeSbtCache',
      'fetchQuestionResponsesChunked',
      'initializeSurveyCache',
    ]) {
      expect(subject[load]).not.toHaveBeenCalled();
    }

    subject.componentWillUnmount();
  });

  it('does not initialize the active Worker session cache on static non-cache routes', async () => {
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/contracts',
        activeSessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
      }),
    );
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => true);

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(subject.initializeWorkerCanonicalCachesForGroup).not.toHaveBeenCalled();
    expect(subject.getInitializableSessionNetwork).not.toHaveBeenCalled();
    subject.componentWillUnmount();
  });

  // The path resolver's nonce makes the page reload every question, answer page and survey from the Worker.
  it('reloads session data only when the registry lookup finds the session', async () => {
    const { fetchSessionFromRegistry } = jest.requireMock('../../utilities/web3/sessionRegistry.js');
    const subject = createSubject({ path: '/session/worker-only' });
    subject._mounted = true;
    subject.forceUpdate = jest.fn();

    fetchSessionFromRegistry.mockRejectedValue(new Error('offline'));
    subject._sessionPathResolver.resolveSlug('worker-only');
    await waitFor(() => expect(subject.forceUpdate).toHaveBeenCalledTimes(1));
    expect(subject.state.sessionPathResolutionNonce).toBe(0);

    fetchSessionFromRegistry.mockResolvedValue(null);
    subject._sessionPathResolver.resolveSlug('not-registered');
    await waitFor(() => expect(subject.forceUpdate).toHaveBeenCalledTimes(2));
    expect(subject.state.sessionPathResolutionNonce).toBe(0);

    fetchSessionFromRegistry.mockResolvedValue(buildSessionConfig({ slug: 'on-chain' }));
    subject._sessionPathResolver.resolveSlug('on-chain');
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBe(1));
    expect(subject.forceUpdate).toHaveBeenCalledTimes(2);
    subject.componentWillUnmount();
  });

  it('does not initialize a resolved Worker session while a static route remains active', () => {
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/contracts',
        activeSessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
      }),
    );
    subject._mounted = true;
    subject.getCurrentPathname = jest.fn(() => '/contracts');
    subject.handleNetworkChange = jest.fn();
    subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => true);
    subject.state = {
      ...subject.state,
      sessionPathResolutionNonce: 1,
    };
    const previousState = {
      ...subject.state,
      sessionPathResolutionNonce: 0,
    };

    subject.componentDidUpdate(subject.props, previousState);

    expect(subject.initializeWorkerCanonicalCachesForGroup).not.toHaveBeenCalled();
    subject.componentWillUnmount();
  });

  it.each(['edge', SESSION_ID])('preserves question results and navigation state for /session/%s', async (token) => {
    const sessionConfig = buildSessionConfig({
      sessionName: 'Signals Session',
    });
    seedSessionRegistryCache(sessionConfig);
    const subject = createSubject({
      path: `/session/${token}/questions/results`,
      search: '?session=edge',
      sessionConfig,
    });
    window.history.replaceState({ idx: 2, key: 'results' }, '', window.location.href);

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SESSION_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-one-page-demo')).toHaveAttribute('data-session-name', 'Signals Session');
    expect(window.location.pathname).toBe('/session/edge/questions/results');
    expect(window.history.state).toEqual({ idx: 2, key: 'results' });
    const latestProps = mockOnePageSession.mock.calls[mockOnePageSession.mock.calls.length - 1][0] || {};
    expect(latestProps.routeQuestionsOpen).toBe(true);
    expect(latestProps.routeAutoOpenResults).toBe(true);
  });

  it('renders the SBT route with the query session slug hint', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000f1';
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path: `/sbt/${sbtAddress}`,
      search: '?session=edge',
      activeSessionSlug: 'stale',
      sessionConfig,
    });
    subject.state = {
      ...subject.state,
      sbtScanProgressBySlug: {
        edge: {
          currentBlock: 1600,
          latestBlock: 2000,
        },
      },
    };

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBT_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbt-page')).toHaveAttribute('data-session-slug', 'edge');
    expect(screen.getByTestId('mock-sbt-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-sbt-page')).toHaveAttribute('data-sbt-address', sbtAddress);
    const latestProps = mockSBTPage.mock.calls[mockSBTPage.mock.calls.length - 1][0] || {};
    expect(latestProps.sbtScanProgress).toEqual({
      currentBlock: 1600,
      latestBlock: 2000,
    });
  });

  it('renders the group alias route with the same SBT detail props', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000f4';
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path: `/group/${sbtAddress}`,
      search: '?session=edge',
      activeSessionSlug: 'stale',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBT_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbt-page')).toHaveAttribute('data-session-slug', 'edge');
    expect(screen.getByTestId('mock-sbt-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-sbt-page')).toHaveAttribute('data-sbt-address', sbtAddress);
  });

  it('renders the SBT route with a slug resolved from sessionId query params', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000f2';
    const sessionConfig = buildSessionConfig();
    seedSessionRegistryCache(sessionConfig);
    const subject = createSubject({
      path: `/sbt/${sbtAddress}`,
      search: `?sessionId=${SESSION_ID}`,
      activeSessionSlug: 'stale',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBT_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbt-page')).toHaveAttribute('data-session-slug', 'edge');
    expect(screen.getByTestId('mock-sbt-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-sbt-page')).toHaveAttribute('data-sbt-address', sbtAddress);
  });

  it('ignores unknown query session hints on the SBT route until bootstrap discovery resolves the owner session', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000f3';
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path: `/sbt/${sbtAddress}`,
      search: '?session=stale-slug',
      activeSessionSlug: 'edge',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBT_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbt-page')).toHaveAttribute('data-session-slug', 'edge');
  });

  it.each(['/groups', '/groups/'])('renders the group list alias route for %s', async (path) => {
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path,
      activeSessionSlug: 'edge',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBTS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbts-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-sbts-page')).toHaveAttribute('data-all-sessions-mode', 'true');
    expect(screen.getByTestId('mock-sbts-page')).toHaveAttribute('data-session-slug', '');
  });

  it.each(['/sbts/edge', '/groups/edge'])('passes the route session slug through for %s', async (path) => {
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path,
      activeSessionSlug: 'stale',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBTS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbts-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-sbts-page')).toHaveAttribute('data-all-sessions-mode', 'false');
    expect(screen.getByTestId('mock-sbts-page')).toHaveAttribute('data-session-slug', 'edge');
    expect(screen.getByTestId('mock-sbts-page')).toHaveAttribute('data-session-config-slug', 'edge');
  });

  it.each([
    ['/group/participants', false, 'sessionName'],
    ['/groups', false, 'sessionName'],
    ['/group/participants', true, 'sessionName'],
    ['/groups', true, 'sessionName'],
    ['/sbts/group-worker', true, 'sessionName'],
    ['/group/participants', false, 'sessionSlug'],
    ['/group/participants', true, 'sessionSlug'],
    ['/groups', false, 'sessionSlug'],
  ])('discovers the exact Worker session on %s (cached hint: %s, query: %s)', async (path, cachedHint, queryKey) => {
    const workerOrigin = 'https://group-worker.example.com';
    const workerConfig = {
      slug: 'group-worker',
      sessionId: '0xabcdefabcdefabcdefabcdefabcdefab',
      configRevision: 'group-revision-1',
      corsWorkerUrl: workerOrigin,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    if (cachedHint) {
      expect(
        upsertWorkerCanonicalSessionBootstrap({
          slug: workerConfig.slug,
          sessionIdHex: workerConfig.sessionId,
          workerOrigin,
          config: workerConfig,
        }).status,
      ).toBe('cached');
    }
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, sessionSlug: workerConfig.slug, config: workerConfig }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const subject = createSubject({
      path,
      search: `?${queryKey}=${workerConfig.slug}${cachedHint ? '' : `&worker=${encodeURIComponent(workerOrigin)}`}`,
      activeSessionSlug: 'other-session',
      sessionConfig: null,
    });
    const view = render(subject.render());
    expect(await screen.findByTestId('ce-worker-canonical-bootstrap-status')).toBeInTheDocument();
    expect(mockSBTsPage).not.toHaveBeenCalled();
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());
    expect(await screen.findByTestId('mock-sbts-page')).toBeInTheDocument();
    expect(mockSBTsPage.mock.calls.at(-1)?.[0]?.sessionConfig).toEqual(workerConfig);
    expect(mockSBTsPage.mock.calls.at(-1)?.[0]?.workerGroupId).toBe(
      path.startsWith('/group/') ? 'participants' : undefined,
    );
  });

  it('shows a helpful unavailable state for an undiscoverable named Group instead of the SBT list', async () => {
    const subject = createSubject({
      path: '/group/participants',
      search: '?sessionName=unknown-worker',
      sessionConfig: null,
    });
    render(subject.render());
    expect(await screen.findByRole('heading', { name: 'Group unavailable' })).toBeInTheDocument();
    expect(screen.getByText(/use the full shared link/i)).toBeInTheDocument();
    expect(mockSBTsPage).not.toHaveBeenCalled();
    expect(screen.queryByText(/blocks left/i)).not.toBeInTheDocument();
  });

  it('fails closed for an invalid Worker hint on a group detail link', async () => {
    const subject = createSubject({
      path: '/group/participants',
      search: '?sessionName=group-worker&worker=https%3A%2F%2Fsecret%40worker.example.com',
      sessionConfig: null,
    });
    render(subject.render());
    const alert = await screen.findByTestId('ce-worker-canonical-discovery-error');
    expect(alert).toHaveClass('banner', 'pageBanner');
    expect(within(alert).getByRole('heading')).toHaveClass('bannerTitle');
    const back = within(alert).getByRole('link', { name: 'Return to session selection' });
    expect(back).toHaveClass('button');
    expect(back).toHaveAttribute('data-ce-control-appearance', 'raised');
    expect(mockSBTsPage).not.toHaveBeenCalled();
  });

  it.each(['/sbts/new', '/groups/new/'])('renders the standalone SBT create route for %s', async (path) => {
    const sessionConfig = buildSessionConfig();
    const subject = createSubject({
      path,
      activeSessionSlug: 'edge',
      sessionConfig,
    });

    render(subject.render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_SBTS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-sbt-create-page')).toHaveAttribute('data-network-id', '84532');
    expect(screen.getByTestId('mock-sbt-create-page')).toHaveAttribute('data-session-slug', 'edge');
  });

  it('does not access window directly while rendering atlas, tag, and unknown routes', () => {
    const unknownSubject = createSubject({ path: '/missing-page' });
    const atlasSubject = createSubject({ path: '/atlas' });
    const tagSubject = createSubject({ path: '/tag/governance' });
    const originalWindow = global.window;

    try {
      delete global.window;
      expect(() => unknownSubject.render()).not.toThrow();
      expect(() => atlasSubject.render()).not.toThrow();
      expect(() => tagSubject.render()).not.toThrow();
    } finally {
      global.window = originalWindow;
    }
  });

  it('opens the atlas without sample data, and with it only for a ?demo=1 link', async () => {
    const plain = render(createSubject({ path: '/atlas' }).render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ATLAS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-debate-map')).toHaveAttribute('data-demo-mode', 'false');

    plain.unmount();
    render(createSubject({ path: '/atlas', search: '?demo=1' }).render());

    expect(await screen.findByTestId(E2E_TESTIDS.PAGE_ATLAS_ROOT)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-debate-map')).toHaveAttribute('data-demo-mode', 'true');
  });

  it('registers listener pairs once across mount, stable updates, and unmount', async () => {
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/session/edge',
        activeSessionSlug: 'edge',
        sessionConfig: buildSessionConfig({
          blockLimits: { start: 100, end: null },
        }),
      }),
    );
    const addEventListenerSpy = jest.spyOn(window, 'addEventListener');
    const removeEventListenerSpy = jest.spyOn(window, 'removeEventListener');
    subject.getCurrentPathname = jest.fn(() => '/session/edge');
    subject.getInitializableSessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.getDisplaySessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.getDisplaySessionChainId = jest.fn(() => DEFAULT_NETWORK.id);
    subject.isBuiltInDemoSessionRoutePath = jest.fn(() => false);
    subject.initializeQuestionCache = jest.fn(async () => undefined);
    subject.initializeSbtCache = jest.fn(async () => undefined);
    subject.initializeSurveyCache = jest.fn(async () => undefined);
    subject.fetchQuestionResponsesChunked = jest.fn(async () => undefined);
    subject.shouldAutoRunFullSbtScan = jest.fn(() => false);
    subject.checkAllCachesReady = jest.fn();
    loadGroupRegistryCache.mockResolvedValue({});

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(addEventListenerSpy).toHaveBeenCalledWith(
      SESSION_REGISTRY_CACHE_UPDATED_EVENT,
      subject.handleSessionRegistryCacheUpdated,
    );
    expect(contractScripts.removeSBTEventListener).toHaveBeenCalledWith('none', 'edge');
    expect(contractScripts.removeSurveyEventsListener).toHaveBeenCalledWith('none', 'edge');
    expect(contractScripts.listenForSBTEvents).toHaveBeenCalledWith('none', expect.any(Function), 'edge');
    expect(contractScripts.listenForSurveyEvents).toHaveBeenCalledWith('none', expect.any(Function), 'edge');
    const sbtHandler = contractScripts.listenForSBTEvents.mock.calls[0][1];
    const surveyHandler = contractScripts.listenForSurveyEvents.mock.calls[0][1];

    subject.componentDidUpdate(subject.props, subject.state);

    expect(contractScripts.listenForSBTEvents).toHaveBeenCalledTimes(1);
    expect(contractScripts.listenForSurveyEvents).toHaveBeenCalledTimes(1);
    expect(contractScripts.listenForSBTEvents.mock.calls[0][1]).toBe(sbtHandler);
    expect(contractScripts.listenForSurveyEvents.mock.calls[0][1]).toBe(surveyHandler);

    subject.componentWillUnmount();

    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      SESSION_REGISTRY_CACHE_UPDATED_EVENT,
      subject.handleSessionRegistryCacheUpdated,
    );
    expect(contractScripts.removeSBTEventListener).toHaveBeenLastCalledWith('none', 'edge');
    expect(contractScripts.removeSurveyEventsListener).toHaveBeenLastCalledWith('none', 'edge');
    expect(contractScripts.removeSBTInstanceEventsListener).toHaveBeenLastCalledWith('none', [], 'edge');
  });

  it('wires registry bootstrap promise state through AppShell and clears failures', async () => {
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/session/edge',
        activeSessionSlug: 'edge',
        sessionConfig: buildSessionConfig(),
      }),
    );
    const mountBootstrap = createDeferred();
    loadGroupRegistryCache.mockReturnValueOnce(mountBootstrap.promise);

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(loadGroupRegistryCache).toHaveBeenCalledWith(
      expect.objectContaining({
        chainIds: undefined,
        force: true,
        bootstrapRpc: true,
      }),
    );
    expect(subject._registryBootstrapPromise).toBe(mountBootstrap.promise);
    expect(subject._registryBootstrapScopeKey).toBe('all');

    mountBootstrap.reject(new Error('bootstrap failed'));
    await mountBootstrap.promise.catch(() => null);
    await Promise.resolve();

    expect(subject._registryBootstrapPromise).toBeNull();
    expect(subject._registryBootstrapScopeKey).toBe('');
  });

  it('does not bootstrap an on-chain registry RPC for a pure Worker session route', async () => {
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/session/demo-sh',
        activeSessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
      }),
    );

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(loadGroupRegistryCache).not.toHaveBeenCalled();
    expect(subject._registryBootstrapPromise).toBeNull();
    expect(subject._registryBootstrapScopeKey).toBe('');
  });

  it.each([
    ['/session/library-workshop/admin', ''],
    ['/admin', '?sessionSlug=library-workshop&worker=https%3A%2F%2Fworkshop.example.org'],
    ['/group/volunteers/admin', '?sessionSlug=library-workshop'],
  ])(
    'keeps the Worker admin URL %s off the on-chain registry while its session is unresolved',
    async (path, search) => {
      const subject = stubMainSiteMountSideEffects(
        createSubject({ path, search, activeSessionSlug: 'library-workshop', sessionConfig: null }),
      );
      subject.getDisplaySessionChainId = jest.fn(() => null);
      subject.getDisplaySessionCfg = jest.fn(() => null);
      await act(async () => {
        await subject.componentDidMount();
      });
      expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
      expect(loadGroupRegistryCache).not.toHaveBeenCalled();
    },
  );

  it('does not bootstrap an on-chain registry RPC for a canonical pure Worker Group detail route', async () => {
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: '/group/public-reviewers',
        search: '?sessionName=demo-sh',
        activeSessionSlug: 'stale-session',
        sessionConfig: workerConfig,
      }),
    );
    subject.getDisplaySessionChainId = jest.fn(() => null);

    await act(async () => {
      await subject.componentDidMount();
    });

    expect(subject.getBootstrapActiveSessionSlug('/group/public-reviewers', '?sessionName=demo-sh')).toBe('demo-sh');
    expect(subject.resolveSessionPathSlug).not.toHaveBeenCalled();
    expect(loadGroupRegistryCache).not.toHaveBeenCalled();
    expect(subject._registryBootstrapPromise).toBeNull();
    expect(subject._registryBootstrapScopeKey).toBe('');
  });

  it('opens a question of an unlisted session from its Worker, and keeps the Worker in the address', async () => {
    const questionId = `0x${'ab'.repeat(32)}`;
    const workerOrigin = 'https://atlas-worker.example.com';
    const workerConfig = {
      slug: 'atlas-worker',
      sessionId: '0xabcdefabcdefabcdefabcdefabcdefab',
      configRevision: 'atlas-revision-1',
      corsWorkerUrl: workerOrigin,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, sessionSlug: workerConfig.slug, config: workerConfig }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const search = `?session=${workerConfig.slug}&worker=${encodeURIComponent(workerOrigin)}`;
    // Ready caches unpin a session the site doesn't list; the link's Worker still finds it.
    const subject = createSubject({ path: `/question/${questionId}`, search, sessionConfig: null });
    subject.state.isCacheManagerReady = true;
    const view = render(subject.render());
    expect(await screen.findByTestId('ce-worker-canonical-bootstrap-status')).toBeInTheDocument();
    expect(mockSurveyTool).not.toHaveBeenCalled();
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());
    await screen.findByTestId('mock-survey-tool');
    expect(mockSurveyTool.mock.calls.at(-1)?.[0]).toMatchObject({
      questionID: questionId,
      sessionSlug: workerConfig.slug,
      sessionSlugPinned: true,
      sessionConfig: workerConfig,
    });
    expect(window.location.search).toBe(search);
  });

  it('marks a listed session’s question opened from another Worker, as the session page does', async () => {
    const questionId = `0x${'cd'.repeat(32)}`;
    const otherOrigin = 'https://other-worker.example.com';
    // Every request is answered here; nothing reaches a real Worker.
    const otherConfig = {
      slug: 'rxc-ra-2',
      sessionId: '0x11111111111111111111111111111111',
      configRevision: 'other-revision-1',
      corsWorkerUrl: otherOrigin,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, sessionSlug: otherConfig.slug, config: otherConfig }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const subject = createSubject({
      path: `/question/${questionId}`,
      search: `?session=rxc-ra-2&worker=${encodeURIComponent(otherOrigin)}`,
      sessionConfig: null,
    });
    const view = render(subject.render());
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());
    await screen.findByTestId('mock-survey-tool');
    expect(screen.getByTestId('ce-unlisted-worker-notice')).toHaveTextContent(
      'This link opens “rxc-ra-2” from other-worker.example.com, not the Worker this site lists for it.',
    );
  });

  it.each([false, true])('pins a bare General question only after a cache hit (cached=%s)', async (cached) => {
    const questionId = `0x${'ab'.repeat(32)}`;
    const config = buildSessionConfig({ slug: '', sessionName: 'General' });
    const subject = createSubject({
      path: `/question/${questionId}`,
      search: '',
      activeSessionSlug: '',
      sessionConfig: config,
    });
    subject.getSessionSlugFromState = jest.fn(() => '');
    subject.getQuestionRouteSessionSlugHint = jest.fn(() => null);
    subject.getSessionCfg = jest.fn(() => config);
    subject.getDisplaySessionCfg = jest.fn(() => config);
    subject.readDgRecord = jest.fn((collection, slug) =>
      collection === 'questionsCache' && slug === '' && cached
        ? { [DEFAULT_NETWORK.id]: { questions: { [questionId]: { id: questionId, sessionSlug: '' } } } }
        : null,
    );
    render(subject.render());
    await screen.findByTestId('mock-survey-tool');
    expect(window.location.search).toBe(cached ? '?session=general' : '');
  });

  it.each([
    ['General bookmark', '', 'general'],
    ['named bookmark', 'edge', 'edge'],
    ['explicit General link', '', 'general'],
    ['discovery link', 'beta', 'beta'],
  ])(
    'opens a %s with Beta selected and preserves its resolved session when copied',
    async (source, expectedSlug, expectedQuery) => {
      const questionId = `0x${'aa'.repeat(32)}`;
      const href =
        source === 'explicit General link'
          ? `/question/${questionId}?session=general`
          : source === 'discovery link'
            ? `/question/${questionId}`
            : buildQuestionBookmarkHref({ id: questionId, sessionSlug: expectedSlug });
      const config = buildSessionConfig({ slug: expectedSlug, sessionName: expectedQuery });
      const open = (link) => {
        const url = new URL(link, window.location.origin);
        const subject = createSubject({
          path: url.pathname,
          search: url.search,
          activeSessionSlug: 'beta',
          sessionConfig: config,
        });
        subject.findGroupSlugForQuestion = jest.fn(() => 'beta');
        subject.getDisplaySessionCfg = jest.fn((slug) =>
          slug === expectedSlug ? config : buildSessionConfig({ slug }),
        );
        return subject;
      };
      const subject = open(href);
      const view = render(subject.render());
      await screen.findByTestId('mock-survey-tool');
      expect(mockSurveyTool.mock.calls.at(-1)[0]).toEqual(
        expect.objectContaining({ sessionSlug: expectedSlug, sessionConfig: config }),
      );
      expect(window.location.search).toBe(`?session=${expectedQuery}`);
      if (source === 'discovery link')
        expect(subject.findGroupSlugForQuestion).toHaveBeenCalledWith(questionId, { requireCacheHit: true });
      else expect(subject.findGroupSlugForQuestion).not.toHaveBeenCalled();
      const copied = window.location.href;
      view.unmount();
      const reopened = open(copied);
      render(reopened.render());
      await screen.findByTestId('mock-survey-tool');
      expect(mockSurveyTool.mock.calls.at(-1)[0]).toEqual(
        expect.objectContaining({ sessionSlug: expectedSlug, sessionConfig: config, sessionSlugPinned: true }),
      );
      expect(reopened.findGroupSlugForQuestion).not.toHaveBeenCalled();
      expect(window.location.search).toBe(`?session=${expectedQuery}`);
    },
  );

  it('keeps an exact pure Worker question route free of registry and wallet-chain context', async () => {
    const questionId = `0x${'12'.repeat(32)}`;
    // demo-sh is listed, so its question route verifies the config with the listed Worker first.
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: KNOWN_SESSIONS['demo-sh'].sessionId,
      corsWorkerUrl: KNOWN_SESSIONS['demo-sh'].worker,
      configRevision: 'revision-1',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = stubMainSiteMountSideEffects(
      createSubject({
        path: `/question/${questionId}`,
        search: '?session=demo-sh',
        activeSessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
      }),
    );

    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, sessionSlug: 'demo-sh', config: workerConfig }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await act(async () => {
      await subject.componentDidMount();
    });
    const view = render(subject.render());
    await waitFor(() => expect(subject.state.sessionPathResolutionNonce).toBeGreaterThan(0));
    view.rerender(subject.render());

    expect(loadGroupRegistryCache).not.toHaveBeenCalled();
    expect(await screen.findByTestId('mock-survey-tool')).toHaveAttribute('data-session-slug', 'demo-sh');
    const questionProps = mockSurveyTool.mock.calls[mockSurveyTool.mock.calls.length - 1][0] || {};
    expect(questionProps.network).toBeNull();
    expect(questionProps.networkChainId).toBeNull();
    expect(questionProps.ensureLightSbtUniverse).toBeUndefined();
    expect(questionProps.refreshSbtData).toBeUndefined();
    expect(questionProps.scanForSurveyGroup).toBeUndefined();
    expect(questionProps.litHooks).toBeNull();
  });

  it('uses a cache-discovered pure Worker question profile before the canonical session query rerender', async () => {
    const questionId = `0x${'34'.repeat(32)}`;
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      corsWorkerUrl: 'https://demo-sh.example.workers.dev',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: `/question/${questionId}`,
      activeSessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
    });
    subject.findGroupSlugForQuestion = jest.fn(() => 'demo-sh');
    subject.state = {
      ...subject.state,
      litHooks: { getKey: jest.fn() },
    };

    render(subject.render());

    expect(await screen.findByTestId('mock-survey-tool')).toHaveAttribute('data-session-slug', 'demo-sh');
    const questionProps = mockSurveyTool.mock.calls.at(-1)?.[0] || {};
    expect(questionProps.sessionSlugPinned).toBe(false);
    expect(questionProps.sessionConfig).toEqual(
      expect.objectContaining({
        slug: 'demo-sh',
        sessionModeProfile: workerConfig.sessionModeProfile,
      }),
    );
    expect(questionProps.network).toBeNull();
    expect(questionProps.networkChainId).toBeNull();
    expect(questionProps.ensureLightSbtUniverse).toBeUndefined();
    expect(questionProps.refreshSbtData).toBeUndefined();
    expect(questionProps.scanForSurveyGroup).toBeUndefined();
    expect(questionProps.litHooks).toBeNull();
    expect(window.location.search).toContain('session=demo-sh');
  });

  it('retains unscoped question chain fallback only when discovery has no concrete session profile', async () => {
    const questionId = `0x${'56'.repeat(32)}`;
    const subject = createSubject({
      path: `/question/${questionId}`,
      activeSessionSlug: '',
      sessionConfig: null,
    });
    subject.findGroupSlugForQuestion = jest.fn(() => '');
    subject.state = {
      ...subject.state,
      litHooks: { getKey: jest.fn() },
    };

    render(subject.render());

    const questionProps = mockSurveyTool.mock.calls.at(-1)?.[0] || {};
    expect(questionProps.sessionConfig).toEqual({});
    expect(questionProps.network).toEqual(DEFAULT_NETWORK);
    expect(questionProps.networkChainId).toBe(DEFAULT_NETWORK.id);
    expect(questionProps.ensureLightSbtUniverse).toBe(subject.ensureLightSbtUniverse);
    expect(questionProps.refreshSbtData).toEqual(expect.any(Function));
    expect(questionProps.scanForSurveyGroup).toBe(subject.scanForSurveyGroup);
    expect(questionProps.litHooks).toEqual(expect.objectContaining({ getKey: expect.any(Function) }));
  });

  it('opens a fresh-load pure Worker survey from the Worker cache scope without chain fallbacks', async () => {
    const surveyId = `0x${'78'.repeat(32)}`;
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: `0x${'7'.repeat(32)}`,
      corsWorkerUrl: 'https://demo-sh.example.workers.dev',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: { questions: 'active', surveys: 'active' },
      },
    });
    const workerCacheIdentity = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: workerConfig,
      sessionSlug: 'demo-sh',
    });
    const subject = createSubject({
      path: `/survey/${surveyId}`,
      activeSessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
    });
    subject.findGroupSlugForSurvey = jest.fn(() => 'demo-sh');
    subject.queueSurveyGroupScan = jest.fn();
    subject.state = {
      ...subject.state,
      litHooks: { getKey: jest.fn() },
    };
    attachDgStore(subject, {
      'surveysCache:demo-sh': {
        worker: withWorkerCanonicalCacheIdentity(
          {
            surveys: {
              [surveyId]: {
                surveyID: surveyId,
                title: 'Worker survey',
              },
            },
          },
          workerCacheIdentity,
        ),
      },
    });

    render(subject.render());

    expect(await screen.findByTestId('mock-survey-page')).toHaveAttribute('data-survey-id', surveyId);
    const surveyProps = mockSurveyPage.mock.calls.at(-1)?.[0] || {};
    expect(surveyProps.activeSessionSlug).toBe('demo-sh');
    expect(surveyProps.sessionSlug).toBe('demo-sh');
    expect(surveyProps.sessionSlugPinned).toBe(true);
    expect(surveyProps.sessionConfig).toEqual(
      expect.objectContaining({
        slug: 'demo-sh',
        sessionModeProfile: workerConfig.sessionModeProfile,
      }),
    );
    expect(surveyProps.network).toBeNull();
    expect(surveyProps.networkChainId).toBeNull();
    expect(surveyProps.refreshSbtData).toBeUndefined();
    expect(surveyProps.scanForSurveyGroup).toBeUndefined();
    expect(surveyProps.litHooks).toBeNull();
    expect(subject.queueSurveyGroupScan).not.toHaveBeenCalled();

    surveyProps.refreshSurveyResponsesByID(surveyId);
    surveyProps.refreshQuestionMetadata({ reason: 'worker-survey-route' });
    surveyProps.refreshQuestionResponses(['question-1'], { reason: 'worker-survey-route' });

    expect(subject.refreshSurveyResponsesByIDForGroup).toHaveBeenCalledWith('demo-sh', surveyId);
    expect(subject.refreshQuestionMetadataForGroup).toHaveBeenCalledWith('demo-sh', {
      reason: 'worker-survey-route',
    });
    expect(subject.refreshQuestionResponses).toHaveBeenCalledWith(['question-1'], {
      reason: 'worker-survey-route',
      slug: 'demo-sh',
    });
  });

  it('rejects same-slug survey metadata cached for another Worker identity', async () => {
    const surveyId = `0x${'7b'.repeat(32)}`;
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: `0x${'b'.repeat(32)}`,
      corsWorkerUrl: 'https://worker-b-survey.example.test',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: { questions: 'active', surveys: 'active' },
      },
    });
    const workerAIdentity = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: {
        ...workerConfig,
        sessionId: `0x${'a'.repeat(32)}`,
        corsWorkerUrl: 'https://worker-a-survey.example.test',
      },
      sessionSlug: 'demo-sh',
    });
    const subject = createSubject({
      path: `/survey/${surveyId}`,
      activeSessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
    });
    subject.findGroupSlugForSurvey = jest.fn(() => 'demo-sh');
    subject.queueSurveyGroupScan = jest.fn();
    subject.state = {
      ...subject.state,
      cacheHasLoaded: true,
      isAllCachesReady: true,
      isSurveyCacheReady: true,
    };
    attachDgStore(subject, {
      'surveysCache:demo-sh': {
        worker: withWorkerCanonicalCacheIdentity(
          {
            surveys: {
              [surveyId]: {
                surveyID: surveyId,
                title: 'Worker A survey',
              },
            },
          },
          workerAIdentity,
        ),
      },
    });
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByRole('heading', { name: 'Survey Not Found' })).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBeNull());
    expect(screen.queryByTestId('mock-survey-page')).not.toBeInTheDocument();
    expect(subject.queueSurveyGroupScan).not.toHaveBeenCalled();
  });

  it('keeps a fresh-load Worker survey in session-scoped metadata loading before final not found', async () => {
    const surveyId = `0x${'79'.repeat(32)}`;
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: `0x${'8'.repeat(32)}`,
      corsWorkerUrl: 'https://demo-sh.example.workers.dev',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: { questions: 'active', surveys: 'active' },
      },
    });
    const subject = createSubject({
      path: `/survey/${surveyId}`,
      activeSessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
    });
    subject.findGroupSlugForSurvey = jest.fn(() => 'demo-sh');
    subject.queueSurveyGroupScan = jest.fn();
    subject.state = {
      ...subject.state,
      cacheHasLoaded: true,
      isAllCachesReady: true,
      isSurveyCacheReady: false,
      surveyCacheInitializationError: false,
    };
    attachDgStore(subject, {
      'surveysCache:demo-sh': {
        worker: {
          surveys: {},
        },
      },
    });
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByRole('heading', { name: 'Loading Survey Metadata...' })).toBeInTheDocument();
    expect(screen.getByText('Loading surveys for session "demo-sh"...')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Survey Not Found' })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBe('true');
    expect(subject.queueSurveyGroupScan).not.toHaveBeenCalled();
  });

  it('retries failed Worker survey metadata hydration for the resolved session without a registry scan', async () => {
    const surveyId = `0x${'7a'.repeat(32)}`;
    const workerConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: `0x${'9'.repeat(32)}`,
      corsWorkerUrl: 'https://demo-sh.example.workers.dev',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: { questions: 'active', surveys: 'active' },
      },
    });
    const subject = createSubject({
      path: `/survey/${surveyId}`,
      activeSessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
    });
    subject.findGroupSlugForSurvey = jest.fn(() => 'demo-sh');
    subject.queueSurveyGroupScan = jest.fn();
    subject.initializeSurveyCacheForGroup = jest.fn(async () => undefined);
    subject.state = {
      ...subject.state,
      cacheHasLoaded: true,
      isAllCachesReady: false,
      isSurveyCacheReady: false,
      surveyCacheInitializationError: true,
    };
    attachDgStore(subject, {
      'surveysCache:demo-sh': {
        worker: {
          surveys: {},
        },
      },
    });
    window.sessionStorage.setItem(STALE_CHUNK_RELOAD_STORAGE_KEY, 'true');

    render(subject.render());

    expect(await screen.findByRole('heading', { name: 'Survey Metadata Load Error' })).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(STALE_CHUNK_RELOAD_STORAGE_KEY)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() =>
      expect(subject.initializeSurveyCacheForGroup).toHaveBeenCalledWith('demo-sh', {
        background: false,
      }),
    );
    expect(subject.state).toEqual(
      expect.objectContaining({
        isSurveyCacheReady: false,
        surveyCacheInitializationError: false,
      }),
    );
    expect(subject.queueSurveyGroupScan).not.toHaveBeenCalled();
  });

  it('passes only the validated address to a profile reached with a trailing slash and query', async () => {
    const target = '0x00000000000000000000000000000000000000ab';
    const subject = createSubject({ path: `/u/${target}/?tab=responses` });
    render(subject.render());
    await screen.findByTestId('mock-user-page');
    expect(mockUserPage.mock.calls.at(-1)?.[0].viewAddress).toBe(target);
  });

  it('keeps a verified profile session when registry caches only know the global session', async () => {
    const target = '0x00000000000000000000000000000000000000ab';
    const sessionConfig = buildSessionConfig({
      slug: 'profile-session',
      sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2',
      corsWorkerUrl: 'https://profile-session.example.workers.dev',
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: `/u/${target}`,
      search: '?session=profile-session',
      activeSessionSlug: 'other-session',
      sessionConfig,
    });
    subject.props = { ...subject.props, account: target, provider: 'passkey_eoa' };
    verifyWorkerRouteFixture(subject, sessionConfig);
    getSessionConfigBySlug.mockReturnValue(null);
    render(subject.render());
    await screen.findByTestId('mock-user-page');
    expect(mockUserPage.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        activeSessionSlug: 'profile-session',
        sessionConfig,
        account: target,
        onChainProfileEnabled: false,
      }),
    );
  });

  it("waits for a profile's chain scan at startup only where the session is not stored on its Worker", async () => {
    const target = '0x00000000000000000000000000000000000000ab';
    const mount = async (options) => {
      const subject = stubMainSiteMountSideEffects(createSubject({ path: `/u/${target}`, ...options }));
      subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => true);
      subject.scanSpecificUserProfilePriority = jest.fn(async () => null);
      await act(async () => {
        await subject.componentDidMount();
      });
      subject.componentWillUnmount();
      return subject.scanSpecificUserProfilePriority;
    };
    // An on-chain session's profile, and a profile opened outside any session.
    expect(await mount({ search: '?session=edge', sessionConfig: buildSessionConfig() })).toHaveBeenCalledWith(target);
    expect(await mount({})).toHaveBeenCalledWith(target);
    // A link that names the session's Worker, before the Worker has answered.
    expect(
      await mount({ search: '?session=profile-session&worker=https%3A%2F%2Fprofile-session.example.workers.dev' }),
    ).not.toHaveBeenCalled();
    // A session the registry already lists as stored on its Worker.
    const hosted = buildSessionConfig({
      slug: 'profile-session',
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    expect(await mount({ search: '?session=profile-session', sessionConfig: hosted })).not.toHaveBeenCalled();
  });

  it('loads a verified Worker session again on Back from a profile to its page', async () => {
    const target = '0x00000000000000000000000000000000000000ab';
    const arrive = async (sessionConfig, loaded) => {
      const subject = createSubject({ path: `/session/${sessionConfig.slug}`, sessionConfig });
      if (loaded) verifyWorkerRouteFixture(subject, sessionConfig);
      subject._mounted = true;
      subject.getDisplaySessionNetwork = jest.fn(() => null);
      subject.initializeWorkerCanonicalCachesForGroup = jest.fn(async () => loaded);
      // The page before was the profile, in the same session: no session in its path.
      subject._lastDidUpdatePathRaw = `/u/${target}`;
      await act(async () => {
        subject.componentDidUpdate(subject.props, subject.state);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return subject;
    };
    const hosted = buildSessionConfig({
      slug: 'profile-session',
      corsWorkerUrl: 'https://profile-session.example.workers.dev',
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const back = await arrive(hosted, true);
    expect(back.initializeWorkerCanonicalCachesForGroup).toHaveBeenCalledWith('profile-session');
    // Its readiness is the loader's to restore: nothing is marked ready behind its back.
    expect(back.state.isQuestionCacheReady).toBe(false);

    // A session with no chain that the loader does not take keeps its two marks, as before.
    const other = await arrive(buildSessionConfig({ slug: 'plain-session', __registry: undefined }), false);
    expect(other.initializeWorkerCanonicalCachesForGroup).not.toHaveBeenCalled();
    expect(other.state).toEqual(expect.objectContaining({ isQuestionCacheReady: true, isSurveyCacheReady: true }));
  });

  it('keeps an active pure Worker user profile free of SBT scans and wallet-chain context', async () => {
    const target = '0x00000000000000000000000000000000000000ab';
    const sessionConfig = buildSessionConfig({
      slug: 'demo-sh',
      sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2',
      corsWorkerUrl: 'https://demo-sh.example.workers.dev',
      networkChainId: DEFAULT_NETWORK.id,
      __registry: undefined,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const subject = createSubject({
      path: `/u/${target}`,
      activeSessionSlug: 'demo-sh',
      sessionConfig,
    });

    verifyWorkerRouteFixture(subject, sessionConfig);
    render(subject.render());

    expect(await screen.findByTestId('mock-user-page')).toHaveAttribute('data-network-id', '');
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-on-chain-profile-enabled', 'false');
    expect(mockUserPage.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        activeSessionSlug: 'demo-sh',
        network: null,
        onChainProfileEnabled: false,
        sessionConfig: expect.objectContaining({
          slug: 'demo-sh',
          sessionId: '0xb822b3eca85bdc35cf83cb947bceb6b2',
          sessionModeProfile: sessionConfig.sessionModeProfile,
        }),
        scanSpecificUserProfile: undefined,
      }),
    );
  });

  it('keeps a Worker/Lit-only user profile free of SBT universe and profile scans', async () => {
    const target = '0x00000000000000000000000000000000000000ac';
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.evm.registryChainId = DEFAULT_NETWORK.id;
    profile.encryption = { mode: 'lit' };
    profile.storage.payloadAccessControl.encryption = 'lit';
    const sessionConfig = buildSessionConfig({
      slug: 'worker-lit',
      __registry: undefined,
      sessionModeProfile: profile,
    });
    const subject = createSubject({
      path: `/u/${target}`,
      activeSessionSlug: 'worker-lit',
      sessionConfig,
    });

    verifyWorkerRouteFixture(subject, sessionConfig);
    render(subject.render());

    expect(await screen.findByTestId('mock-user-page')).toHaveAttribute('data-network-id', '');
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-on-chain-profile-enabled', 'false');
    expect(mockUserPage.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        network: null,
        onChainProfileEnabled: false,
        scanSpecificUserProfile: undefined,
      }),
    );
  });

  it('retains SBT profile scans only for a Worker hybrid with explicit on-chain SBT authorization', async () => {
    const target = '0x00000000000000000000000000000000000000ad';
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.evm.registryChainId = DEFAULT_NETWORK.id;
    profile.encryption.accessConditions = {
      match: 'any',
      conditions: [
        {
          kind: 'sbt_onchain',
          chainId: DEFAULT_NETWORK.id,
          contract: '0x1111111111111111111111111111111111111111',
          anyOrAll: 'any',
        },
      ],
    };
    const sessionConfig = buildSessionConfig({
      slug: 'worker-sbt',
      __registry: undefined,
      sessionModeProfile: profile,
    });
    const subject = createSubject({
      path: `/u/${target}`,
      activeSessionSlug: 'worker-sbt',
      sessionConfig,
    });

    verifyWorkerRouteFixture(subject, sessionConfig);
    render(subject.render());

    expect(await screen.findByTestId('mock-user-page')).toHaveAttribute('data-network-id', String(DEFAULT_NETWORK.id));
    expect(screen.getByTestId('mock-user-page')).toHaveAttribute('data-on-chain-profile-enabled', 'true');
    expect(mockUserPage.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        network: expect.objectContaining({ id: DEFAULT_NETWORK.id }),
        onChainProfileEnabled: true,
        scanSpecificUserProfile: expect.any(Function),
      }),
    );
  });

  it('reuses registry hydration in flight for a scope and restarts on scope changes', async () => {
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const sameScope = createDeferred();
    subject._registryBootstrapPromise = sameScope.promise;
    subject._registryBootstrapScopeKey = subject.getRegistryBootstrapScopeKey();
    sessionRegistryStore.getAllSessionEntries.mockReturnValue([['edge', buildSessionConfig()]]);

    const first = subject.ensureRegistryHydratedForProfileScan();
    const second = subject.ensureRegistryHydratedForProfileScan();
    sameScope.resolve({ __loadMeta: { hadLoadErrors: false } });

    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ hasEntries: true }),
      expect.objectContaining({ hasEntries: true }),
    ]);
    expect(loadGroupRegistryCache).not.toHaveBeenCalled();

    const mismatched = createDeferred();
    subject._registryBootstrapPromise = sameScope.promise;
    subject._registryBootstrapScopeKey = '11155420';
    loadGroupRegistryCache.mockReturnValueOnce(mismatched.promise);

    const restarted = subject.ensureRegistryHydratedForProfileScan();

    expect(loadGroupRegistryCache).toHaveBeenCalledTimes(1);
    expect(subject._registryBootstrapPromise).toBe(mismatched.promise);
    expect(subject._registryBootstrapScopeKey).toBe('all');

    mismatched.resolve({ __loadMeta: { hadLoadErrors: false } });
    await expect(restarted).resolves.toEqual(expect.objectContaining({ hasEntries: true }));
  });

  it('exits invalid profile scans before touching contract or registry seams', async () => {
    const subject = createSubject({ path: '/u/not-an-address' });

    await expect(subject.scanSpecificUserProfile('not-an-address')).resolves.toBeNull();

    expect(loadGroupRegistryCache).not.toHaveBeenCalled();
    expect(contractScripts.getLatestBlockNumber).not.toHaveBeenCalled();
    expect(contractScripts.getSBTsForUser).not.toHaveBeenCalled();
    expect(contractScripts.getUserActivity).not.toHaveBeenCalled();
  });

  it('dedupes user-profile fan-out and writes discovered boundary-backed caches', async () => {
    const target = '0x00000000000000000000000000000000000000ab';
    const sbtAddress = '0x00000000000000000000000000000000000000c1';
    const surveyId = `0x${'1'.repeat(64)}`;
    const questionId = `0x${'2'.repeat(64)}`;
    const sessionConfig = buildSessionConfig({
      blockLimits: { start: 100, end: null },
    });
    const subject = createSubject({
      path: `/u/${target}`,
      activeSessionSlug: 'edge',
      sessionConfig,
    });
    subject._mounted = true;
    const dg = attachDgStore(subject);
    updateCacheAtomic.mockImplementation(async (namespace, slug, updater) => {
      let current = dg.read(namespace, slug);
      if (namespace === 'userCache' && slug === 'edge') {
        current = {
          ...(current || {}),
          [target.toLowerCase()]: {
            ...(current?.[target.toLowerCase()] || {}),
            84532: {
              ...(current?.[target.toLowerCase()]?.['84532'] || {}),
              data: {
                sbts: [],
                createdSurveys: [],
                createdQuestions: [],
                surveyResponses: [],
                questionResponses: [{ id: 'concurrent-response', responder: target, blockNumber: 126 }],
              },
            },
          },
        };
      }
      const next = await updater(current);
      dg.write(namespace, slug, next);
      return next;
    });
    subject.getUserProfileAllSessionsScanMode = jest.fn(() => ({
      legacyAllSessions: false,
      useAllSessionsSbtScan: false,
      useAllSessionsSurveyActivityScan: false,
      useAllSessionsQuestionActivityScan: false,
      useAllSessionsActivityScan: false,
      useAllSessionsScan: false,
    }));
    subject.getProfileScanScopeContext = jest.fn(() => ({
      scope: 'active',
      list: [],
      activeSlug: 'edge',
      activeSlugFromRoute: true,
    }));
    subject.ensureRegistryHydratedForProfileScan = jest.fn(async () => null);
    subject.resolveProfileDeepScanPlan = jest.fn(() => ({
      slugs: ['edge'],
      usedAllSessions: false,
      coverageComplete: true,
      coverageReason: '',
      registryEntryCount: 1,
      rawAllSlugCount: 1,
      activeChainSlugCount: 1,
      scopedFallbackSlugCount: 0,
      relevantSlugs: ['edge'],
      prioritizedGeneralFirst: false,
      scanOrdering: 'active',
    }));
    subject.readProfileScanStepTimeoutMs = jest.fn(() => 5000);
    subject.readProfileScanSbtBurstSize = jest.fn(() => 1);
    subject.readProfileScanActivityLookbackBlocks = jest.fn(() => 0);
    subject.emitProfileScanColdDiag = jest.fn();
    subject.emitProfileScanTelemetry = jest.fn();
    subject.scheduleProfileScanRetryAfterRegistryHydration = jest.fn();
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getLatestBlockNumber.mockResolvedValue(125);
    contractScripts.getSBTsForUser.mockResolvedValue({
      data: [{ sbtAddress, sbtInfo: { name: 'Badge' } }],
      hadError: false,
    });
    contractScripts.getUserActivity.mockResolvedValue({
      data: {
        createdSurveys: [{ id: surveyId, data: { title: 'Survey' } }],
        createdQuestions: [{ id: questionId, data: { prompt: 'Question' } }],
        surveyResponses: [],
        questionResponses: [],
      },
      hadError: false,
    });

    const first = subject.scanSpecificUserProfile(target);
    const second = subject.scanSpecificUserProfile(target);
    const [firstReport, secondReport] = await Promise.all([first, second]);

    expect(firstReport).toBe(secondReport);
    expect(contractScripts.getLatestBlockNumber).toHaveBeenCalledTimes(1);
    expect(contractScripts.getSBTsForUser).toHaveBeenCalledWith(
      target,
      'edge',
      100,
      expect.objectContaining({
        returnMeta: true,
        ignoreScope: false,
      }),
    );
    expect(contractScripts.getUserActivity).toHaveBeenCalledWith(
      target,
      'edge',
      100,
      expect.objectContaining({
        returnMeta: true,
        includeSurveyActivity: true,
        includeQuestionActivity: true,
        forceArweaveFetch: true,
      }),
    );
    expect(dg.read('userCache', 'edge')?.[target.toLowerCase()]?.['84532']?.data?.sbts).toEqual([
      expect.objectContaining({ sbtAddress }),
    ]);
    expect(dg.read('userCache', 'edge')?.[target.toLowerCase()]?.['84532']?.data?.questionResponses).toEqual([
      expect.objectContaining({ id: 'concurrent-response', blockNumber: 126 }),
    ]);
    expect(dg.read('sbtCache', 'edge')?.['84532']?.sbtList?.[sbtAddress.toLowerCase()]).toEqual(
      expect.objectContaining({
        sbtAddress,
        mintedAddresses: [target.toLowerCase()],
      }),
    );
    expect(dg.read('surveysCache', 'edge')?.['84532']?.surveys?.[surveyId]).toEqual(
      expect.objectContaining({ surveyID: surveyId }),
    );
    expect(dg.read('questionsCache', 'edge')?.['84532']?.questions?.[questionId]).toEqual(
      expect.objectContaining({ id: questionId }),
    );
  });

  it('keeps a profile scan retryable when atomic cache persistence fails', async () => {
    const target = '0x00000000000000000000000000000000000000af';
    const sbtAddress = '0x00000000000000000000000000000000000000cf';
    const sessionConfig = buildSessionConfig({ blockLimits: { start: 100, end: null } });
    const subject = createSubject({
      path: `/u/${target}`,
      activeSessionSlug: 'edge',
      sessionConfig,
    });
    subject._mounted = true;
    subject.state = {
      ...subject.state,
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
      isQuestionCacheReady: false,
      isResponsesCacheReady: false,
      sbtCacheRevision: 0,
      questionResponsesNonce: 0,
    };
    attachDgStore(subject);
    updateCacheAtomic.mockImplementation(async (namespace, _slug, updater) => {
      if (namespace === 'userCache') return updater(null);
      throw new Error('IndexedDB unavailable');
    });
    subject.getUserProfileAllSessionsScanMode = jest.fn(() => ({
      legacyAllSessions: false,
      useAllSessionsSbtScan: false,
      useAllSessionsSurveyActivityScan: false,
      useAllSessionsQuestionActivityScan: false,
      useAllSessionsActivityScan: false,
      useAllSessionsScan: false,
    }));
    subject.getProfileScanScopeContext = jest.fn(() => ({
      scope: 'active',
      list: [],
      activeSlug: 'edge',
      activeSlugFromRoute: true,
    }));
    subject.ensureRegistryHydratedForProfileScan = jest.fn(async () => null);
    subject.resolveProfileDeepScanPlan = jest.fn(() => ({
      slugs: ['edge'],
      usedAllSessions: false,
      coverageComplete: true,
      coverageReason: '',
      registryEntryCount: 1,
      rawAllSlugCount: 1,
      activeChainSlugCount: 1,
      scopedFallbackSlugCount: 0,
      relevantSlugs: ['edge'],
      prioritizedGeneralFirst: false,
      scanOrdering: 'active',
    }));
    subject.readProfileScanStepTimeoutMs = jest.fn(() => 5000);
    subject.readProfileScanSbtBurstSize = jest.fn(() => 1);
    subject.readProfileScanActivityLookbackBlocks = jest.fn(() => 0);
    subject.emitProfileScanColdDiag = jest.fn();
    subject.emitProfileScanTelemetry = jest.fn();
    subject.scheduleProfileScanRetryAfterRegistryHydration = jest.fn();
    subject.queueLocalRevisionUpdate = jest.fn();
    subject.setState.mockClear();
    contractScripts.getLatestBlockNumber.mockResolvedValue(125);
    contractScripts.getSBTsForUser.mockResolvedValue({
      data: [{ sbtAddress, sbtInfo: { name: 'Unpersisted badge' } }],
      hadError: false,
    });
    contractScripts.getUserActivity.mockResolvedValue({
      data: {
        createdSurveys: [],
        createdQuestions: [],
        surveyResponses: [],
        questionResponses: [],
      },
      hadError: false,
    });

    const report = await subject.scanSpecificUserProfile(target);

    expect(report).toMatchObject({
      anyNewData: false,
      coverageComplete: false,
      coverageReason: 'cache-persistence-failed',
      hadRpcErrors: false,
      scannedSlugs: [],
      failedSlugs: ['edge'],
      failedActivitySlugs: ['edge'],
    });
    expect(subject.scheduleProfileScanRetryAfterRegistryHydration).toHaveBeenCalledWith(
      target,
      'cache-persistence-failed',
    );
    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
    expect(subject.setState).not.toHaveBeenCalled();
    expect(subject.state).toMatchObject({
      isSBTCacheReady: false,
      isSurveyCacheReady: false,
      isQuestionCacheReady: false,
      isResponsesCacheReady: false,
      sbtCacheRevision: 0,
      questionResponsesNonce: 0,
    });
  });

  it('reconciles survey events into survey and question caches without dropping arweave branches', async () => {
    const surveyId = `0x${'3'.repeat(64)}`;
    const questionId = `0x${'4'.repeat(64)}`;
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const dg = attachDgStore(subject, {
      'questionsCache:edge': {
        84532: {
          questionsLatestBlock: 12,
          questions: {},
          questionResponses: {},
          questionResponsesMeta: {},
          arweaveTxCache: { keep: 'cached-tx' },
          arweaveTxFailureCache: { keep: 'cached-failure' },
          questionHydrationMeta: { keep: 'hydration' },
        },
      },
    });
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const next = await updater(dg.read(name, slug));
      dg.write(name, slug, next);
      return next;
    });
    subject.buildMetadataSessionCacheEnvelope = jest.fn((metadata, slug) => ({
      targetSlug: slug,
      metadata: {
        ...metadata,
        sessionSlug: slug,
        slug,
      },
    }));
    subject.buildQuestionDecryptContext = jest.fn(() => ({ sessionSlug: 'edge' }));
    subject.setReadinessStateIfChanged = jest.fn((patch, cb) => {
      subject.state = { ...subject.state, ...(patch || {}) };
      if (typeof cb === 'function') cb();
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    subject.checkAllCachesReady = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({
      fromBlock: 10,
      toBlock: 20,
    });
    contractScripts.getSurveyDataById.mockResolvedValue({
      questionIDs: [questionId.toUpperCase()],
      creator: '',
      title: 'Survey',
    });
    contractScripts.getQuestionData.mockResolvedValue({
      prompt: 'Question',
    });

    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'SurveyAdded',
      surveyId: surveyId.toUpperCase(),
      blockNumber: 30,
    });

    expect(contractScripts.getSurveyDataById).toHaveBeenCalledWith('none', surveyId, 'edge');
    expect(contractScripts.getQuestionData).toHaveBeenCalledWith(
      'none',
      questionId,
      'edge',
      expect.objectContaining({
        decryptContext: { sessionSlug: 'edge' },
        skipDecrypt: true,
      }),
    );
    expect(dg.read('surveysCache', 'edge')?.['84532']?.surveys?.[surveyId]).toEqual(
      expect.objectContaining({
        surveyID: surveyId,
        creationBlock: 30,
        sessionSlug: 'edge',
      }),
    );
    const questionNet = dg.read('questionsCache', 'edge')?.['84532'];
    expect(questionNet?.questions?.[questionId]).toEqual(
      expect.objectContaining({
        id: questionId,
        sessionSlug: 'edge',
      }),
    );
    expect(questionNet?.questionsLatestBlock).toBe(30);
    expect(questionNet?.arweaveTxCache).toEqual({ keep: 'cached-tx' });
    expect(questionNet?.arweaveTxFailureCache).toEqual({ keep: 'cached-failure' });
    expect(questionNet?.questionHydrationMeta).toEqual({ keep: 'hydration' });
    expect(subject.setReadinessStateIfChanged).toHaveBeenNthCalledWith(1, {
      isSurveyCacheReady: false,
      isQuestionCacheReady: false,
    });
    expect(subject.queueLocalRevisionUpdate).toHaveBeenCalledWith({
      needsQuestionResponsesNonce: true,
      checkAllCachesReady: true,
    });
  });

  it('merges event metadata into the latest cache and publishes readiness only after persistence', async () => {
    const questionId = `0x${'5'.repeat(64)}`;
    const concurrentId = `0x${'6'.repeat(64)}`;
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const dg = attachDgStore(subject, {
      'questionsCache:edge': {
        84532: {
          questionsLatestBlock: 12,
          questionsDiscoveryCheckpointBlock: 12,
          questions: {},
          questionResponses: {},
          questionResponsesMeta: {},
          questionResponsesLatestBlock: 12,
          pendingQuestionMetadata: {},
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        },
      },
    });
    const persist = createDeferred();
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const current = dg.read(name, slug) || {};
      if (name === 'questionsCache') {
        current['84532'].questions[concurrentId] = { id: concurrentId, prompt: 'Concurrent' };
        current['84532'].questionsLatestBlock = 40;
      }
      const next = await updater(current);
      await persist.promise;
      dg.write(name, slug, next);
      return next;
    });
    subject.buildMetadataSessionCacheEnvelope = jest.fn((metadata, slug) => ({
      targetSlug: slug,
      metadata: { ...metadata, sessionSlug: slug, slug },
    }));
    subject.buildQuestionDecryptContext = jest.fn(() => ({ sessionSlug: 'edge' }));
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 20 });
    contractScripts.getQuestionData.mockResolvedValue({ prompt: 'Event question' });

    const eventPromise = subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'QuestionsAdded',
      questionIds: [questionId],
      blockNumber: 30,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
    persist.resolve();
    await eventPromise;

    const stored = dg.read('questionsCache', 'edge')['84532'];
    expect(stored.questions[concurrentId]).toEqual(expect.objectContaining({ prompt: 'Concurrent' }));
    expect(stored.questions[questionId]).toEqual(expect.objectContaining({ prompt: 'Event question' }));
    expect(stored.questionsLatestBlock).toBe(40);
    expect(subject.queueLocalRevisionUpdate).toHaveBeenCalledWith({
      needsQuestionResponsesNonce: true,
      checkAllCachesReady: true,
    });
  });

  it('keeps event readiness closed and rejects when managed-cache persistence rejects', async () => {
    const questionId = `0x${'7'.repeat(64)}`;
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    attachDgStore(subject, {
      'questionsCache:edge': {
        84532: {
          questionsLatestBlock: 12,
          questions: {},
          questionResponses: {},
          questionResponsesMeta: {},
          pendingQuestionMetadata: {},
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        },
      },
    });
    updateCacheAtomic.mockRejectedValue(new Error('indexeddb unavailable'));
    subject.buildMetadataSessionCacheEnvelope = jest.fn((metadata, slug) => ({
      targetSlug: slug,
      metadata: { ...metadata, sessionSlug: slug, slug },
    }));
    subject.buildQuestionDecryptContext = jest.fn(() => ({ sessionSlug: 'edge' }));
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      subject.state = { ...subject.state, ...(patch || {}) };
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 20 });
    contractScripts.getQuestionData.mockResolvedValue({ prompt: 'Event question' });

    await expect(
      subject.onNewSurveyEventDetectedForGroup('edge', {
        type: 'QuestionsAdded',
        questionIds: [questionId],
        blockNumber: 30,
      }),
    ).rejects.toThrow('Failed to persist questions cache');

    expect(subject.state.isQuestionCacheReady).toBe(false);
    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['above the configured end', { fromBlock: 10, toBlock: 20 }, { start: 10, end: 20 }, 30],
    ['below the configured start', { fromBlock: 10, toBlock: 25 }, { start: 10, end: null }, 9],
    ['outside the session scope', { fromBlock: 1, toBlock: 0 }, { start: null, end: null }, 30],
  ])('drops live responses %s before fetching or writing', async (_label, window, blockLimits, blockNumber) => {
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig({ blockLimits }),
    });
    const dg = attachDgStore(subject);
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue(window);
    contractScripts.getSurveyResponse.mockResolvedValue({ answer: 'outside' });
    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'ResponsesSubmitted',
      surveyId: `0x${'1'.repeat(64)}`,
      questionIds: [],
      responder: '0x0000000000000000000000000000000000000001',
      blockNumber,
    });
    expect(contractScripts.getSurveyResponse).not.toHaveBeenCalled();
    expect(contractScripts.getResponse).not.toHaveBeenCalled();
    expect(updateCacheAtomic).not.toHaveBeenCalled();
    expect(dg.store.size).toBe(0);
  });

  it('accepts a live response ahead of a lagging RPC head when no end is configured', async () => {
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig({ blockLimits: { start: 10, end: null } }),
    });
    attachDgStore(subject);
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 25 });
    contractScripts.getSurveyResponse.mockResolvedValue({ answer: 'in scope' });
    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'ResponsesSubmitted',
      surveyId: `0x${'1'.repeat(64)}`,
      questionIds: [],
      responder: '0x0000000000000000000000000000000000000001',
      blockNumber: 26,
    });
    expect(contractScripts.getSurveyResponse).toHaveBeenCalledTimes(1);
    expect(updateCacheAtomic).toHaveBeenCalled();
  });

  it('keeps a retryable scan gap after a later live event and resumes an ordinary refresh at that gap', async () => {
    const surveyId = `0x${'1'.repeat(64)}`;
    const questionId = `0x${'2'.repeat(64)}`;
    const responder = '0x0000000000000000000000000000000000000001';
    const config = buildSessionConfig({ blockLimits: { start: 1, end: null } });
    const subject = createSubject({ path: '/session/edge', activeSessionSlug: 'edge', sessionConfig: config });
    subject._mounted = true;
    subject.getCacheSessionCfg = jest.fn(() => config);
    subject.getCacheSessionChainId = jest.fn(() => 84532);
    subject.scanScopeNoop = jest.fn(() => false);
    subject.queueLocalRevisionUpdate = jest.fn();
    const dg = attachDgStore(subject);
    dg.write('questionsCache', 'edge', {
      84532: {
        questions: {},
        questionResponses: {},
        questionResponsesMeta: {},
        questionResponsesLatestBlock: 6,
      },
    });
    dg.write('surveysCache', 'edge', {
      84532: {
        surveys: {},
        surveyResponses: {},
        surveyResponsesMeta: {},
        surveyResponsesLatestBlock: { [surveyId]: 6 },
      },
    });
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const next = await updater(dg.read(name, slug) || {});
      dg.write(name, slug, next);
      return next;
    });
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 35 });
    contractScripts.getSurveyResponse.mockResolvedValue({ answer: 'live survey' });
    contractScripts.getResponse.mockResolvedValue({ answer: 'live question' });
    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'ResponsesSubmitted',
      surveyId,
      questionIds: [questionId],
      responder,
      blockNumber: 30,
    });
    const questions = dg.read('questionsCache', 'edge')['84532'];
    const surveys = dg.read('surveysCache', 'edge')['84532'];
    expect(questions.questionResponsesMeta[questionId][responder].bn).toBe(30);
    expect(surveys.surveyResponsesMeta[surveyId][responder].bn).toBe(30);
    expect(questions.questionResponsesLatestBlock).toBe(6);
    expect(surveys.surveyResponsesLatestBlock[surveyId]).toBe(6);
    contractScripts.getQuestionResponsesChunkedWithCallback.mockImplementation(
      async (_provider, _from, to, _progress, partial) => partial({}, to),
    );
    await subject._responseHydrationController.refreshQuestionResponses(null, { slug: 'edge' });
    expect(contractScripts.getQuestionResponsesChunkedWithCallback).toHaveBeenCalledWith(
      'none',
      7,
      35,
      expect.any(Function),
      expect.any(Function),
      'edge',
      expect.any(Object),
    );
    expect(dg.read('questionsCache', 'edge')['84532'].questionResponsesLatestBlock).toBe(35);
    subject._responseHydrationController.destroy();
  });

  it('caches every survey responder in a block and keeps same-block edits ordered and idempotent', async () => {
    const surveyId = `0x${'1'.repeat(64)}`;
    const questionId = `0x${'2'.repeat(64)}`;
    const first = '0x0000000000000000000000000000000000000001';
    const second = '0x0000000000000000000000000000000000000002';
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const dg = attachDgStore(subject);
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const next = await updater(dg.read(name, slug) || {});
      dg.write(name, slug, next);
      return next;
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 30 });
    contractScripts.getSurveyResponse
      .mockResolvedValueOnce({ answer: 'first' })
      .mockResolvedValueOnce({ answer: 'second' })
      .mockResolvedValueOnce({ answer: 'edited' });
    contractScripts.getResponse
      .mockResolvedValueOnce({ answer: 'first' })
      .mockResolvedValueOnce({ answer: 'second' })
      .mockResolvedValueOnce({ answer: 'edited' });
    const event = { type: 'ResponsesSubmitted', surveyId, questionIds: [questionId], blockNumber: 30, timestamp: 1 };
    await subject.onNewSurveyEventDetectedForGroup('edge', {
      ...event,
      responder: first,
      transactionIndex: 1,
      logIndex: 2,
    });
    await subject.onNewSurveyEventDetectedForGroup('edge', {
      ...event,
      responder: second,
      transactionIndex: 1,
      logIndex: 3,
    });
    const edit = { ...event, responder: first, transactionIndex: 2, logIndex: 0 };
    await subject.onNewSurveyEventDetectedForGroup('edge', edit);
    const survey = dg.read('surveysCache', 'edge')['84532'];
    const questions = dg.read('questionsCache', 'edge')['84532'];
    expect(survey.surveyResponses[surveyId]).toEqual({ [first]: { answer: 'edited' }, [second]: { answer: 'second' } });
    expect(questions.questionResponses[questionId]).toEqual(survey.surveyResponses[surveyId]);
    expect(survey.surveyResponsesLatestBlock[surveyId]).toBeUndefined();
    const before = JSON.stringify([...dg.store]);
    const revisions = subject.queueLocalRevisionUpdate.mock.calls.length;
    await subject.onNewSurveyEventDetectedForGroup('edge', edit);
    await subject.onNewSurveyEventDetectedForGroup('edge', { ...edit, transactionIndex: 1, logIndex: 99 });
    expect(JSON.stringify([...dg.store])).toBe(before);
    expect(contractScripts.getSurveyResponse).toHaveBeenCalledTimes(3);
    expect(contractScripts.getResponse).toHaveBeenCalledTimes(3);
    expect(subject.queueLocalRevisionUpdate).toHaveBeenCalledTimes(revisions);
  });

  it('rechecks survey responder recency in the atomic write after a concurrent newer response', async () => {
    const surveyId = `0x${'1'.repeat(64)}`;
    const responder = '0x0000000000000000000000000000000000000001';
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const dg = attachDgStore(subject);
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const current = {
        84532: {
          surveys: {},
          surveyResponses: { [surveyId]: { [responder]: { answer: 'newer' } } },
          surveyResponsesMeta: { [surveyId]: { [responder]: { bn: 40, txi: 1, li: 1, ts: 1 } } },
          surveyResponsesLatestBlock: { [surveyId]: 40 },
        },
      };
      const next = await updater(current);
      dg.write(name, slug, next);
      return next;
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 40 });
    contractScripts.getSurveyResponse.mockResolvedValue({ answer: 'older' });
    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'ResponsesSubmitted',
      surveyId,
      questionIds: [],
      responder,
      blockNumber: 30,
      transactionIndex: 1,
      logIndex: 1,
    });
    expect(dg.read('surveysCache', 'edge')['84532'].surveyResponses[surveyId][responder]).toEqual({ answer: 'newer' });
    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
  });

  it('rechecks response-event recency inside the atomic updater before publishing a revision', async () => {
    const questionId = `0x${'8'.repeat(64)}`;
    const responder = '0x00000000000000000000000000000000000000a8';
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const dg = attachDgStore(subject, {
      'questionsCache:edge': {
        84532: {
          questionsLatestBlock: 12,
          questions: {},
          questionResponses: { [questionId]: {} },
          questionResponsesMeta: { [questionId]: {} },
          questionResponsesLatestBlock: 12,
          pendingQuestionMetadata: {},
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        },
      },
    });
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const current = dg.read(name, slug) || {};
      if (name === 'questionsCache') {
        current['84532'].questionResponses[questionId][responder] = { answer: 'concurrent-newer' };
        current['84532'].questionResponsesMeta[questionId][responder] = { bn: 40, txi: 1, li: 1, ts: 1 };
        current['84532'].questionResponsesLatestBlock = 40;
      }
      const next = await updater(current);
      dg.write(name, slug, next);
      return next;
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 20 });
    contractScripts.getResponse.mockResolvedValue({ answer: 'event-older' });

    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'ResponsesSubmitted',
      surveyId: `0x${'0'.repeat(64)}`,
      questionIds: [questionId],
      responder,
      blockNumber: 30,
      transactionIndex: 1,
      logIndex: 1,
      timestamp: 1,
    });

    const stored = dg.read('questionsCache', 'edge')['84532'];
    expect(stored.questionResponses[questionId][responder]).toEqual({ answer: 'concurrent-newer' });
    expect(stored.questionResponsesLatestBlock).toBe(40);
    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
  });

  it('fails closed on malformed cached response recency metadata', async () => {
    const questionId = `0x${'a'.repeat(64)}`;
    const responder = '0x00000000000000000000000000000000000000aa';
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const dg = attachDgStore(subject, {
      'questionsCache:edge': {
        84532: {
          questionsLatestBlock: 12,
          questions: {},
          questionResponses: { [questionId]: { [responder]: { answer: 'keep-existing' } } },
          questionResponsesMeta: { [questionId]: { [responder]: { bn: 'invalid', txi: 0, li: 0, ts: 0 } } },
          questionResponsesLatestBlock: 12,
          pendingQuestionMetadata: {},
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        },
      },
    });
    updateCacheAtomic.mockImplementation(async (name, slug, updater) => {
      const next = await updater(dg.read(name, slug) || {});
      dg.write(name, slug, next);
      return next;
    });
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 20 });
    contractScripts.getResponse.mockResolvedValue({ answer: 'do-not-apply' });

    await subject.onNewSurveyEventDetectedForGroup('edge', {
      type: 'ResponsesSubmitted',
      surveyId: `0x${'0'.repeat(64)}`,
      questionIds: [questionId],
      responder,
      blockNumber: 30,
      transactionIndex: 1,
      logIndex: 1,
      timestamp: 1,
    });

    const stored = dg.read('questionsCache', 'edge')['84532'];
    expect(stored.questionResponses[questionId][responder]).toEqual({ answer: 'keep-existing' });
    expect(contractScripts.getResponse).not.toHaveBeenCalled();
    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
  });

  it('does not publish response-event success when atomic persistence rejects', async () => {
    const questionId = `0x${'9'.repeat(64)}`;
    const responder = '0x00000000000000000000000000000000000000a9';
    const subject = createSubject({
      path: '/session/edge',
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    attachDgStore(subject, {
      'questionsCache:edge': {
        84532: {
          questionsLatestBlock: 12,
          questions: {},
          questionResponses: { [questionId]: {} },
          questionResponsesMeta: { [questionId]: {} },
          questionResponsesLatestBlock: 12,
          pendingQuestionMetadata: {},
          arweaveTxCache: {},
          arweaveTxFailureCache: {},
          questionHydrationMeta: {},
        },
      },
    });
    updateCacheAtomic.mockRejectedValue(new Error('indexeddb unavailable'));
    subject.queueLocalRevisionUpdate = jest.fn();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 10, toBlock: 20 });
    contractScripts.getResponse.mockResolvedValue({ answer: 'event-response' });

    await expect(
      subject.onNewSurveyEventDetectedForGroup('edge', {
        type: 'ResponsesSubmitted',
        surveyId: `0x${'0'.repeat(64)}`,
        questionIds: [questionId],
        responder,
        blockNumber: 30,
        transactionIndex: 1,
        logIndex: 1,
        timestamp: 1,
      }),
    ).rejects.toThrow('Failed to persist questions cache');

    expect(subject.queueLocalRevisionUpdate).not.toHaveBeenCalled();
  });

  it('tears down SBT detail listeners before rebuilding network caches', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000d1';
    const subject = createSubject({
      path: `/sbt/${sbtAddress}`,
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    const order = [];
    subject.startCacheReinitRun = jest.fn(() => 'run-1');
    subject.isCacheReinitRunActive = jest.fn(() => true);
    subject.getCurrentPathname = jest.fn(() => `/sbt/${sbtAddress}`);
    subject.getInitializableSessionNetwork = jest.fn(() => DEFAULT_NETWORK);
    subject.getSbtAddressFromPath = jest.fn(() => sbtAddress);
    subject.resolvePinnedSbtDetailRouteSlug = jest.fn(async () => {
      order.push('resolve-detail');
      return 'detail';
    });
    subject.removeSbtRealtimeListenersForGroup = jest.fn((slug) => {
      order.push(`remove:${slug}`);
    });
    subject.refreshSbtData = jest.fn(async () => {
      order.push('refresh-sbt');
    });
    subject.shouldAttachSbtDetailInstanceListener = jest.fn(() => true);
    subject.shouldAutoRunFullSbtScan = jest.fn(() => false);
    subject.startSbtDetailInstanceListenerForGroup = jest.fn((slug, addresses) => {
      order.push(`start-detail:${slug}:${addresses[0]}`);
    });
    subject.initializeSurveyCache = jest.fn(async () => {
      order.push('init-surveys');
    });
    subject.initializeQuestionCache = jest.fn(async () => {
      order.push('init-questions');
    });
    subject.startSurveyAndQuestionEventListener = jest.fn(() => {
      order.push('start-survey-listener');
      return true;
    });
    subject.fetchQuestionResponsesChunked = jest.fn(async () => {
      order.push('fetch-responses');
    });
    subject.setReadinessStateIfChanged = jest.fn((patch) => {
      if (patch?.isAllCachesReady === false) order.push('reset-readiness');
      if (patch?.isSBTCacheReady === true) order.push('sbt-ready');
      if (patch?.isSurveyCacheReady === true) order.push('survey-ready');
    });
    subject.checkAllCachesReady = jest.fn(() => {
      order.push('check-ready');
    });

    await subject.handleNetworkChange();

    expect(order).toEqual([
      'reset-readiness',
      'resolve-detail',
      'remove:edge',
      'remove:detail',
      'refresh-sbt',
      'sbt-ready',
      `start-detail:detail:${sbtAddress}`,
      'init-surveys',
      'survey-ready',
      'init-questions',
      'start-survey-listener',
      'fetch-responses',
      'check-ready',
    ]);
  });
});

describe('AppShell live pathname updates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    window.history.replaceState({}, '', '/entry');
    // Keep React's actual componentDidUpdate and setState feedback. Isolate route
    // rendering and mount-time services; this regression needs no wallet or RPC.
    jest.spyOn(AppShell.prototype, 'render').mockReturnValue(null);
    jest.spyOn(AppShell.prototype, 'componentDidMount').mockImplementation(function () {
      this._mounted = true;
      for (const method of [
        'handleNetworkChange',
        'syncSessionFallbackRedirectConsumption',
        'manageAutoHashPersistence',
        'syncLitHooks',
        'refreshSessionInfo',
        'refreshSessionMetaFields',
        'handleDeepLinkScan',
        'checkAllCachesReady',
        'removeSbtRealtimeListenersForGroup',
      ])
        this[method] = jest.fn();
      this.getInitializableSessionNetwork = jest.fn(() => null);
      this.getSessionChainId = jest.fn(() => null);
      this.resolveSessionSlugFromPathToken = jest.fn((token) => token);
      this.hasMaskedQuestionPayloadInCache = jest.fn(() => false);
    });
    jest.spyOn(AppShell.prototype, 'componentWillUnmount').mockImplementation(function () {
      this._mounted = false;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    localStorage.clear();
  });

  const mountShell = (propOverrides = {}) => {
    const shell = React.createRef();
    const store = React.createRef();
    const dispatch = jest.fn();
    const props = buildProps(propOverrides);
    class SessionStore extends React.Component {
      state = { primarySessionSlug: '', primarySessionExplicit: true };
      changeActiveSessionSlug = (slug) => {
        dispatch(slug);
        // Like the session reducer, even an identical slug creates a new state.
        this.setState({ primarySessionSlug: slug });
      };
      render() {
        return (
          <AppShell
            {...props}
            ref={shell}
            path={this.props.path}
            wagmiBalance={this.props.revision}
            activeSessionSlug={this.state.primarySessionSlug}
            sessionState={this.state}
            changeActiveSessionSlug={this.changeActiveSessionSlug}
          />
        );
      }
    }
    const view = render(<SessionStore ref={store} path="/entry" revision={0} />);
    const commit = (path, revision = 1) => view.rerender(<SessionStore ref={store} path={path} revision={revision} />);
    const commitStore = () => act(() => store.current.setState((state) => ({ ...state })));
    return { shell, dispatch, commit, commitStore, unmount: view.unmount };
  };

  it('settles a redirect before the router path prop catches up', () => {
    const h = mountShell();
    window.history.replaceState({}, '', '/session/route-alpha');
    expect(() => h.commit('/entry')).not.toThrow();
    expect(h.dispatch.mock.calls).toEqual([['route-alpha']]);
    expect(h.shell.current.state.isQuestionCacheReady).toBe(true);
    expect(h.shell.current.state.isSurveyCacheReady).toBe(true);
    expect(h.shell.current.handleDeepLinkScan).toHaveBeenCalledTimes(1);

    h.commit('/entry', 2);
    h.commit('/session/route-alpha', 3);
    window.history.replaceState({}, '', '/session/route-alpha?mode=interview');
    h.commit('/session/route-alpha', 4);
    expect(h.dispatch).toHaveBeenCalledTimes(1);
    expect(h.shell.current.handleDeepLinkScan).toHaveBeenCalledTimes(1);
    h.unmount();
  });

  it('checks masked questions once when a redirect runs ahead of the router path prop', () => {
    const h = mountShell({ account: '0x00000000000000000000000000000000000000aa', loginComplete: true });
    window.history.replaceState({}, '', '/session/route-alpha');
    h.commit('/entry');
    const maskedChecks = h.shell.current.hasMaskedQuestionPayloadInCache;
    expect(maskedChecks).toHaveBeenCalledWith('route-alpha');

    maskedChecks.mockClear();
    h.commit('/entry', 2);
    h.commit('/session/route-alpha', 3);
    expect(maskedChecks).not.toHaveBeenCalled();
    h.unmount();
  });

  it('still initializes a route when the router prop arrives immediately', () => {
    const h = mountShell();
    window.history.replaceState({}, '', '/session/route-alpha');
    h.commit('/session/route-alpha');
    expect(h.dispatch.mock.calls).toEqual([['route-alpha']]);
    expect(h.shell.current.state.isQuestionCacheReady).toBe(true);
    expect(h.shell.current.handleDeepLinkScan).toHaveBeenCalledTimes(1);
    h.unmount();
  });

  it('initializes each transition when leaving and returning to a session', () => {
    const h = mountShell();
    for (const slug of ['route-alpha', 'route-beta', 'route-alpha']) {
      window.history.replaceState({}, '', `/session/${slug}`);
      h.commit(`/session/${slug}`);
      expect(h.shell.current.props.sessionState.primarySessionSlug).toBe(slug);
    }
    expect(h.dispatch.mock.calls).toEqual([['route-alpha'], ['route-beta'], ['route-alpha']]);
    expect(h.shell.current.handleDeepLinkScan).toHaveBeenCalledTimes(3);
    h.unmount();
  });

  it.each([0, 1, 2])(
    'settles back and forward navigation with %i store commits before the router catches up',
    async (lag) => {
      const h = mountShell();
      const settleRoute = (slug) => {
        for (let i = 0; i < lag; i += 1) h.commitStore();
        h.commit(`/session/${slug}`);
        expect(h.shell.current.props.activeSessionSlug).toBe(slug);
        expect(h.shell.current.state.isQuestionCacheReady).toBe(true);
        expect(h.shell.current.state.isSurveyCacheReady).toBe(true);
      };
      const traverseHistory = async (direction) => {
        await act(
          async () =>
            new Promise((resolve) => {
              window.addEventListener('popstate', resolve, { once: true });
              window.history[direction]();
            }),
        );
      };
      window.history.pushState({}, '', '/session/route-alpha');
      h.commit('/session/route-alpha');
      window.history.pushState({}, '', '/session/route-beta');
      expect(() => settleRoute('route-beta')).not.toThrow();
      await traverseHistory('back');
      expect(window.location.pathname).toBe('/session/route-alpha');
      expect(() => settleRoute('route-alpha')).not.toThrow();
      await traverseHistory('forward');
      expect(window.location.pathname).toBe('/session/route-beta');
      expect(() => settleRoute('route-beta')).not.toThrow();
      expect(h.dispatch.mock.calls).toEqual([['route-alpha'], ['route-beta'], ['route-alpha'], ['route-beta']]);
      expect(h.shell.current.handleDeepLinkScan).toHaveBeenCalledTimes(4);
      h.unmount();
    },
  );

  it('settles a bare-link redirect while the router still names the previous session', () => {
    const h = mountShell();
    window.history.replaceState({}, '', '/session/route-alpha');
    h.commit('/session/route-alpha');
    window.history.pushState({}, '', '/route-beta?group=group-a');
    h.commitStore();
    window.history.replaceState({}, '', '/session/route-beta?group=group-a&mode=interview');
    expect(() => h.commitStore()).not.toThrow();
    h.commitStore();
    h.commit('/session/route-beta');
    expect(h.dispatch.mock.calls).toEqual([['route-alpha'], ['route-beta']]);
    expect(h.shell.current.props.activeSessionSlug).toBe('route-beta');
    h.unmount();
  });

  it('keeps query and interview-mode changes from reinitializing the same session', () => {
    const h = mountShell();
    window.history.replaceState({}, '', '/session/route-alpha');
    h.commit('/session/route-alpha');
    for (const query of ['?group=group-a', '?group=group-a&mode=interview', '?group=group-b', '']) {
      window.history.replaceState({}, '', `/session/route-alpha${query}`);
      h.commitStore();
      h.commit(`/session/route-alpha${query}`);
    }
    expect(h.dispatch.mock.calls).toEqual([['route-alpha']]);
    expect(h.shell.current.handleDeepLinkScan).toHaveBeenCalledTimes(1);
    h.unmount();
  });
});

describe('AppShell single-SBT counts checkpoints', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({
      fromBlock: 100,
      toBlock: 200,
    });
    contractScripts.getSbtCreationBlockByAddress.mockResolvedValue(100);
    contractScripts.getSbtMetadata.mockResolvedValue({
      name: 'Badge',
      tokenURI: 'ar://badge-metadata',
      image: 'https://example.com/badge.png',
      mintingEndTime: 0,
      burnAuth: 0,
      hasPasswordMint: false,
      maxTokens: '0',
      admin: '0x00000000000000000000000000000000000000a2',
    });
  });

  it('persists and resumes partial holder scan checkpoints for a single SBT refresh', async () => {
    const sbtAddress = '0x00000000000000000000000000000000000000f3';
    const holderAddress = '0x00000000000000000000000000000000000000b1';
    const sbtLower = sbtAddress.toLowerCase();
    const subject = createSubject({
      path: `/sbt/${sbtAddress}`,
      activeSessionSlug: 'edge',
      sessionConfig: buildSessionConfig(),
    });
    subject.isSbtHistoryScanEnabled = jest.fn(() => true);

    let cacheState = {
      84532: {
        sbtList: {
          [sbtLower]: {
            sbtAddress,
            sbtInfo: {
              name: 'Badge',
              tokenURI: 'ar://badge-metadata',
              image: 'https://example.com/badge.png',
              mintingEndTime: 0,
              burnAuth: 0,
              hasPasswordMint: false,
              maxTokens: '0',
              admin: '0x00000000000000000000000000000000000000a2',
            },
            creationBlock: 100,
          },
        },
        lastBlock: 99,
      },
    };

    subject.DG.read.mockImplementation((namespace, slug) => {
      if (namespace === 'sbtCache' && slug === 'edge') {
        return JSON.parse(JSON.stringify(cacheState));
      }
      return null;
    });
    subject.DG.write.mockImplementation((namespace, slug, value) => {
      if (namespace === 'sbtCache' && slug === 'edge') {
        cacheState = JSON.parse(JSON.stringify(value));
      }
      return value;
    });
    updateCacheAtomic.mockImplementation(async (namespace, slug, updater) => {
      const current = namespace === 'sbtCache' && slug === 'edge' ? cacheState : null;
      const next = await updater(JSON.parse(JSON.stringify(current)));
      if (namespace === 'sbtCache' && slug === 'edge') {
        cacheState = JSON.parse(JSON.stringify(next));
      }
      return next;
    });

    contractScripts.getSbtMintBurnCountsByAddress
      .mockImplementationOnce(async (...args) => {
        const opts = args[5] || {};
        expect(opts.resumeState).toBeUndefined();
        expect(typeof opts.onCheckpoint).toBe('function');
        opts.onCheckpoint({
          phase: 'activity',
          blockNumber: 149,
          mintedCountByAddress: {
            [holderAddress]: 1,
          },
          burnedCountByAddress: {},
          mintedEventCount: 1,
          burnedEventCount: 0,
        });
        return {
          mintedCountByAddress: {},
          burnedCountByAddress: {},
          mintedEventCount: 0,
          burnedEventCount: 0,
          ok: false,
        };
      })
      .mockImplementationOnce(async (...args) => {
        const opts = args[5] || {};
        expect(opts.resumeState).toMatchObject({
          phase: 'activity',
          blockNumber: 149,
          mintedCountByAddress: {
            [holderAddress]: 1,
          },
        });
        return {
          mintedCountByAddress: {
            [holderAddress]: 1,
          },
          burnedCountByAddress: {},
          mintedEventCount: 1,
          burnedEventCount: 0,
          ok: true,
        };
      });

    await subject.refreshSbtDataForGroup('edge', sbtAddress, { forceCounts: true });

    const checkpointEntry = cacheState['84532'].sbtList[sbtLower];
    expect(checkpointEntry.countsLoaded).toBe(false);
    expect(checkpointEntry.blockNumber).toBe(0);
    expect(checkpointEntry.mintedCountByAddress).toEqual({});
    expect(checkpointEntry.countsScanCheckpoint).toMatchObject({
      phase: 'activity',
      blockNumber: 149,
    });

    await subject.refreshSbtDataForGroup('edge', sbtAddress, { forceCounts: true });

    const finalEntry = cacheState['84532'].sbtList[sbtLower];
    expect(contractScripts.getSbtMintBurnCountsByAddress).toHaveBeenNthCalledWith(
      2,
      'none',
      sbtAddress,
      100,
      200,
      'edge',
      expect.objectContaining({
        resumeState: expect.objectContaining({
          phase: 'activity',
          blockNumber: 149,
        }),
      }),
    );
    expect(finalEntry.countsLoaded).toBe(true);
    expect(finalEntry.blockNumber).toBe(200);
    expect(finalEntry.mintedCountByAddress).toEqual({
      [holderAddress.toLowerCase()]: 1,
    });
    expect(finalEntry.countsScanCheckpoint).toBeNull();
  });
});
