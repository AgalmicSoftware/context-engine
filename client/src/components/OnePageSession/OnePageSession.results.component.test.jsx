import { resolveGeneratedResultsControllerState } from '../../domains/sessionResults/sessionResultsAnalysisController';
/** @file OnePageSession.component.test.jsx */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ethers } from 'ethers';
import { TestMemoryRouter as MemoryRouter } from 'testUtils/TestMemoryRouter';
import OnePageSession from './OnePageSession';
import { readContextHtmlPage } from './SessionContextHtml';
import { loadDemoSessionFixtures } from '../SurveyTool/demoSessionFixtureLoader';
import OnePageSessionStandardShell, { DEFAULT_CORPUS_VIEWER_LOAD_STATE } from './OnePageSessionStandardShell';
import styles from './OnePageSession.module.scss';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { SESSION_LINK_HANDLED_STATE } from '../MainSite/sessionEntryRedirect';
import contractScripts from '../../utilities/web3/chainGateway.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as sessionScanScope from '../../utilities/session/sessionScanScope.js';
import { buildSbtDetailPath } from '../../utilities/sbt/sbtDetailPath.js';
import { t } from '../../utilities/ui/terminology.js';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import { upsertWorkerCanonicalSessionBootstrap } from '../../utilities/session/sessionWorkerConfigCache';
import {
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';

const mockSurveyPage = jest.fn();
const mockPolisReport = jest.fn();
let mockRenderRealPolisReport = false;
const mockSBTsPage = jest.fn();
const mockDebateMap = jest.fn();
const mockTopicCircles = jest.fn();
// The atlas hook has its own tests; here it stands in for a Worker's answer.
let mockDebateAtlasState = null;
let mockRiskMatrixState = null;
const mockRiskMatrix = jest.fn();
const mockDemoAnalysisWorkspace = jest.fn();
const mockCorpusViewer = jest.fn();
const originalFetch = global.fetch;
const originalResizeObserver = global.ResizeObserver;
beforeAll(async () => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Results UI tests start from ready demo data; loader transitions have their own suite.
  await loadDemoSessionFixtures();
});
afterAll(() => {
  global.ResizeObserver = originalResizeObserver;
});
const fullCrossCorpusPayload = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../../ai-discourse-corpus/corpuses/cross-corpus-debates.json'), 'utf8'),
);

const extractMediaBlock = (scss, query, requiredSnippet = '') => {
  let searchFrom = 0;

  while (searchFrom < scss.length) {
    const queryIndex = scss.indexOf(query, searchFrom);
    if (queryIndex === -1) {
      return null;
    }

    const blockStart = scss.indexOf('{', queryIndex);
    if (blockStart === -1) {
      return null;
    }

    let depth = 0;
    for (let index = blockStart; index < scss.length; index += 1) {
      const char = scss[index];
      if (char === '{') depth += 1;
      if (char === '}') depth -= 1;
      if (depth === 0) {
        const block = scss.slice(queryIndex, index + 1);
        if (!requiredSnippet || block.includes(requiredSnippet)) {
          return block;
        }
        searchFrom = queryIndex + query.length;
        break;
      }
    }
  }

  return null;
};

// The page's context sources, as the Worker would list them for this reader.
const mockContextSources = { current: null };
const emptyContextSources = () => ({
  sources: [],
  loading: false,
  error: '',
  supported: false,
  isAdmin: false,
  reload: () => {},
});
jest.mock('../../utilities/docLibrary/useSessionContextSources', () => ({
  ...jest.requireActual('../../utilities/docLibrary/useSessionContextSources'),
  useSessionContextSources: () => mockContextSources.current || emptyContextSources(),
}));
jest.mock('../Sessions/setup/ContextSourcesPanel', () => () => <div data-testid="mock-context-sources-panel" />);
// The Session Agent's dialog asks the Worker how it would answer; tests answer for it.
const mockSessionAgentStatus = jest.fn();
jest.mock('./sessionAgentRequests', () => ({
  readSessionAgentStatus: (...args) => mockSessionAgentStatus(...args),
  askSessionAgent: jest.fn(),
  setSessionAgentOptOut: jest.fn(),
}));

jest.mock('../SurveyTool/SurveyPage', () => (props) => {
  mockSurveyPage(props);
  if (props.minifiedMode === 'pile') {
    return (
      <div data-testid="survey-page-pile">
        <button type="button" data-testid="pile-view-all" onClick={props.onViewAllClick}>
          View All Questions
        </button>
      </div>
    );
  }
  return <div data-testid="survey-page-full">Full Questions</div>;
});

jest.mock('../SBTs/SBTsPage', () => (props) => {
  mockSBTsPage(props);
  return <div data-testid="sbts-page">{props.showCreateGroupExternal ? 'Create Open' : 'Create Closed'}</div>;
});
jest.mock('../PolisReport/PolisReport', () => (props) => {
  mockPolisReport(props);
  if (mockRenderRealPolisReport) {
    const Report = jest.requireActual('../PolisReport/PolisReport').default;
    return <Report {...props} />;
  }
  return <div data-testid="polis-report">Polis</div>;
});
jest.mock('../DebateMap/DebateMap', () => ({
  __esModule: true,
  AtlasView: (props) => {
    mockTopicCircles(props);
    return <div data-testid="topic-circles" />;
  },
  default: (props) => {
    mockDebateMap(props);
    return (
      <div data-testid="ai-policy-atlas">
        AI Policy Atlas
        {props.onModalClose ? (
          <button type="button" onClick={props.onModalClose}>
            Close Atlas Modal
          </button>
        ) : null}
      </div>
    );
  },
}));
jest.mock('../MainContent/RiskMatrix', () => ({
  __esModule: true,
  default: (props) => {
    mockRiskMatrix(props);
    return (
      <div data-testid="risk-matrix-view">
        Risk Matrix
        {typeof props.onOpenAtlasNode === 'function' ? (
          <button
            type="button"
            data-testid="risk-matrix-open-atlas-node"
            onClick={() =>
              props.onOpenAtlasNode('0x4110000000000000000000000000000000000000000000000000000000000000', {
                modal: true,
                selectedCellId: 'Capabilities_vs_Labor',
                activeCategoryX: 'Capabilities',
                activeCategoryY: 'Labor',
                comment: 'Return here after checking the atlas node.',
                valence: 'risk',
                intensity: 6,
                comments: [
                  {
                    cell: 'Capabilities.Reasoning.Labor.Productivity',
                    comment: 'Capability gains can compress reporting, research, and drafting cycles.',
                    valence: 'opportunity',
                    intensity: 5,
                  },
                ],
              })
            }
          >
            Open linked atlas node
          </button>
        ) : null}
      </div>
    );
  },
}));
jest.mock('../DemoViews/DemoAnalysis/DemoAnalysisWorkspace', () => ({
  __esModule: true,
  default: (props) => {
    mockDemoAnalysisWorkspace(props);
    return <div data-testid="demo-analysis-workspace-view">Demo Analysis</div>;
  },
}));
jest.mock('../ResultsBuilds/useSessionResultsBuild', () => ({
  useSessionResultsBuild: ({ kind }) =>
    (kind === 'debate-atlas' && mockDebateAtlasState) ||
    (kind === 'risk-matrix' && mockRiskMatrixState) || {
      supported: false,
      builds: [],
      build: null,
      canBuild: false,
      building: false,
      loading: false,
      activeSinceMs: null,
      error: '',
      startBuild: async () => false,
      selectBuild: () => {},
    },
}));
jest.mock('../DemoViews/CorpusViewer', () => {
  const React = require('react');
  const fullCorpusUrl =
    'https://raw.githubusercontent.com/AgalmicSoftware/context-engine/main/ai-discourse-corpus/corpuses/cross-corpus-debates.json';

  function MockCorpusViewer({ externalLoadRequestNonce, onAtlasIssueOpen, onExternalLoadStateChange }) {
    mockCorpusViewer({ externalLoadRequestNonce, onAtlasIssueOpen, onExternalLoadStateChange });
    React.useEffect(() => {
      let cancelled = false;
      if (Number(externalLoadRequestNonce || 0) <= 0) return undefined;

      const loadCorpus = async () => {
        onExternalLoadStateChange?.({
          activeCorpusKey: 'cross_corpus',
          activeCorpusLabel: 'Cross-Corpus',
          loadStatus: 'loading',
          loadButtonLabel: 'Loading full corpus...',
          disableLoadButton: true,
          error: '',
        });
        const response = await global.fetch(fullCorpusUrl, { cache: 'no-store' });
        if (response?.json) await response.json();
        if (!cancelled) {
          onExternalLoadStateChange?.({
            activeCorpusKey: 'cross_corpus',
            activeCorpusLabel: 'Cross-Corpus',
            loadStatus: 'loaded',
            loadButtonLabel: 'Full corpus loaded',
            disableLoadButton: true,
            error: '',
          });
        }
      };

      loadCorpus();
      return () => {
        cancelled = true;
      };
    }, [externalLoadRequestNonce, onExternalLoadStateChange]);

    return React.createElement(
      'div',
      { 'data-testid': 'corpus-viewer' },
      React.createElement('button', { type: 'button' }, 'Tweets'),
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => onAtlasIssueOpen?.('0x2110000000000000000000000000000000000000000000000000000000000000'),
        },
        'Exponential Progress Debate',
      ),
    );
  }

  return {
    __esModule: true,
    default: MockCorpusViewer,
  };
});
// The build of the results as a whole feeds the Session Agent alone, so its button shows only with the agent on.
const AI_VIEWS_AGENT_ON = {
  audiences: [{ who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] }, answers: 'general' }],
};

describe('OnePageSession results routing', () => {
  afterEach(() => {
    mockRenderRealPolisReport = false;
    mockDebateAtlasState = null;
    mockRiskMatrixState = null;
    jest.useRealTimers();
    jest.clearAllMocks();
    jest.restoreAllMocks();
    window.sessionStorage.clear();
    Object.defineProperty(global, 'fetch', {
      writable: true,
      value: originalFetch,
    });
  });

  const buildProps = () => ({
    network: { id: 84532, name: 'Base Sepolia' },
    provider: 'wagmi',
    account: '',
    loginComplete: false,
    toggleLoginModal: jest.fn(),
    isQuestionCacheReady: false,
    isResponsesCacheReady: false,
    isSBTCacheReady: false,
    isSurveyCacheReady: false,
    sbtCacheRevision: 0,
    sbtScanProgressBySlug: {},
    questionResponsesNonce: 0,
    questionScanProgress: null,
    refreshSurveyResponsesByID: jest.fn(),
    refreshQuestionMetadata: jest.fn(),
    refreshQuestionResponses: jest.fn(),
    refreshSbtData: jest.fn(),
    defaultFilterState: { includedSBTs: [], excludedSBTs: [], onlyVerifiedHumans: false },
    sessionConfig: {
      slug: 'edge',
      sessionName: 'Edge Session',
      sessionInfo: 'Edge info',
      defaultTags: [],
      defaultSbtTags: [],
      defaultFeaturedSBTs: [],
      contracts: {},
      blockLimits: {},
      networkChainId: 84532,
    },
  });

  const createSubject = (props = {}) => {
    const mergedProps = { ...buildProps(), ...props };
    const subject = new OnePageSession(mergedProps);
    subject._isMounted = true;
    subject.setState = jest.fn((next, cb) => {
      const patch = typeof next === 'function' ? next(subject.state, subject.props) : next;
      subject.state = { ...subject.state, ...(patch || {}) };
      if (typeof cb === 'function') cb();
      return patch;
    });
    return subject;
  };

  it('offers one Update Session Agent button where the agent is on, and no AI Views wording', () => {
    const update = jest.fn();
    const shellProps = {
      account: '0xabc',
      aggregatorData: {},
      autoMintCountdown: null,
      autoMintingMode: false,
      autoMintStatuses: [],
      autoMintTargets: [],
      autoOpenResults: false,
      blockLimits: {},
      cacheHasLoaded: true,
      contracts: {},
      corpusViewerLoadRequestNonce: 0,
      corpusViewerLoadState: DEFAULT_CORPUS_VIEWER_LOAD_STATE,
      defaultFeaturedSBTs: [],
      defaultFilterState: {},
      defaultSbtTags: [],
      defaultTags: [],
      disclaimersActive: false,
      displaySessionSlug: 'edge',
      dismissedLoginBanner: false,
      dismissedStatusItems: {},
      effectiveSlug: 'edge',
      embeddedAtlasNodeId: null,
      embeddedAtlasReturnState: null,
      embeddedGroupsSessionConfig: {},
      embeddedGroupsSessionSlug: 'edge',
      embeddedQuestionSessionSlug: 'edge',
      expandedImages: {},
      filterState: {},
      generatedResultsAuthAvailable: true,
      isDemoSlug: false,
      isQuestionCacheReady: true,
      isResponsesCacheReady: true,
      isSBTCacheReady: true,
      isSurveyCacheReady: true,
      litHooks: {},
      loginComplete: true,
      needsLoginForAutoMint: false,
      network: {},
      networkChainId: 11155420,
      pileSubmitRailVisible: false,
      provider: {},
      questionPool: [],
      questionResponsesNonce: 1,
      questionScanProgress: null,
      questionsSectionRef: React.createRef(),
      refreshQuestionMetadata: jest.fn(),
      refreshQuestionResponses: jest.fn(),
      refreshSbtData: jest.fn(),
      refreshSurveyResponsesByID: jest.fn(),
      resolvedPolisDemoDataBySlug: {},
      resolvedSessionConfig: { sessionAgent: AI_VIEWS_AGENT_ON },
      resultsViewMode: 'polis',
      riskMatrixRestoreState: null,
      sbtCacheRevision: 1,
      sbtImages: {},
      sbtNames: {},
      sbtRealtimeCoverageBySlug: {},
      sbtScanProgressBySlug: {},
      sessionHeader: '',
      sessionInfo: '',
      sessionName: 'Edge',
      sharedQuestionPool: [],
      showDocuments: false,
      showEmbeddedCreateGroup: false,
      showGroups: false,
      showQuestions: false,
      showResults: true,
      slug: 'edge',
      titleText: 'edge',
      toggleLoginModal: jest.fn(),
      onCancelAutoMintCountdown: jest.fn(),
      onCorpusAtlasIssueOpen: jest.fn(),
      onCorpusViewerLoadStateChange: jest.fn(),
      onDismissLoginBanner: jest.fn(),
      onDismissStatusItem: jest.fn(),
      onEmbeddedAtlasModalClose: jest.fn(),
      onFilterChange: jest.fn(),
      onGroupsViewAll: jest.fn(),
      onSessionAgentUpdate: update,
      onKickoffAutoMintIfNeeded: jest.fn(),
      onLoadFullCorpusClick: jest.fn(),
      onOpenResults: jest.fn(),
      onPileSubmitRailVisibilityChange: jest.fn(),
      onResultsModalClose: jest.fn(),
      onResultsModeChange: jest.fn(),
      onRiskMatrixRestoreApplied: jest.fn(),
      onToggleDocuments: jest.fn(),
      onToggleEmbeddedCreateGroup: jest.fn(),
      onToggleGroups: jest.fn(),
      onToggleQuestions: jest.fn(),
      onToggleResults: jest.fn(),
      onToggleStatusImagePreview: jest.fn(),
      onViewAllQuestionsClick: jest.fn(),
    };

    const ready = {
      adminAuthorized: true,
      viewerAuthorized: true,
      artifact: null,
      viewOptions: [{ key: 'circles', label: 'Circles' }],
      status: 'ready',
      canGenerate: true,
      canCheckStatus: false,
      generationMode: 'manual',
      lastFailure: '',
    };
    const button = () => screen.queryByTestId('ce-session-agent-update');
    const notice = () => screen.queryByTestId('ce-session-agent-update-failed');
    const shell = (props) => <OnePageSessionStandardShell {...shellProps} {...props} />;

    // An admin not yet proven: one press does the whole thing, through the host.
    const { rerender } = render(shell({ generatedResultsAuthAvailable: true }));
    expect(button()).toHaveTextContent('Update Session Agent');
    fireEvent.click(button());
    expect(update).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/AI Views/)).not.toBeInTheDocument();

    rerender(shell({ generatedResultsAnalysis: ready }));
    expect(button()).toHaveTextContent('Update Session Agent');
    expect(button()).toBeEnabled();
    expect(notice()).not.toBeInTheDocument();

    // A press that found no changed answers says so: nothing was built or charged.
    const unchanged = () => screen.queryByTestId('ce-session-agent-update-unchanged');
    expect(unchanged()).not.toBeInTheDocument();
    rerender(shell({ generatedResultsAnalysis: ready, sessionAgentUpdateUnchanged: true }));
    expect(unchanged()).toHaveTextContent('No answers have changed since the last update');
    rerender(shell({ generatedResultsAnalysis: { ...ready, isRunning: true }, sessionAgentUpdateUnchanged: true }));
    expect(unchanged()).not.toBeInTheDocument();
    rerender(shell({ generatedResultsAnalysis: ready }));

    rerender(shell({ generatedResultsAnalysis: { ...ready, isRunning: true, canGenerate: false } }));
    expect(button()).toHaveTextContent('Updating Session Agent…');
    expect(button()).toBeDisabled();

    rerender(shell({ generatedResultsAnalysis: { ...ready, lastFailure: 'AI provider timeout' } }));
    expect(button()).toHaveTextContent('Retry Session Agent update');
    expect(notice()).toHaveTextContent('Session Agent update failed: AI provider timeout');

    rerender(shell({ generatedResultsAnalysis: { ...ready, canCheckStatus: true, canGenerate: false } }));
    expect(button()).toHaveTextContent('Check Session Agent update');
    expect(button()).toBeEnabled();

    // An admin who cannot start one (a session that only builds automatically) sees the button greyed, and why.
    rerender(shell({ generatedResultsAnalysis: { ...ready, canGenerate: false, generationMode: 'automatic' } }));
    expect(button()).toBeDisabled();
    expect(screen.getByTestId('ce-session-agent-update-problem')).toHaveTextContent(
      'updates its Session Agent automatically',
    );

    // A press that could not be proven or sent says so.
    rerender(
      shell({
        generatedResultsAuthAvailable: true,
        generatedResultsAnalysis: { ...ready, adminAuthorized: false, canGenerate: false, error: 'Sign-in declined.' },
      }),
    );
    expect(button()).toBeEnabled();
    expect(screen.getByTestId('ce-session-agent-update-problem')).toHaveTextContent(
      'Session Agent update could not start: Sign-in declined.',
    );

    // Someone who is no admin sees nothing of it.
    rerender(
      shell({
        generatedResultsAuthAvailable: false,
        generatedResultsAnalysis: { ...ready, adminAuthorized: false, canGenerate: false, error: 'Not allowed.' },
      }),
    );
    expect(button()).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-session-agent-update-problem')).not.toBeInTheDocument();

    // Agent off: no button. A session still building automatically keeps the notice of a failed build.
    const failedAutomatic = { ...ready, generationMode: 'automatic', lastFailure: 'Automatic retries have stopped.' };
    rerender(shell({ generatedResultsAnalysis: failedAutomatic, resolvedSessionConfig: {} }));
    expect(button()).not.toBeInTheDocument();
    expect(notice()).toHaveTextContent('Automatic retries have stopped.');
    rerender(shell({ generatedResultsAnalysis: { ...ready, lastFailure: 'x' }, resolvedSessionConfig: {} }));
    expect(notice()).not.toBeInTheDocument();
    expect(screen.queryByText(/AI Views/)).not.toBeInTheDocument();
  });

  it('updates the Session Agent in one press: checks a quiet build, else proves the admin and builds', async () => {
    const subject = createSubject({ slug: 'edge' });
    subject.loadGeneratedResultsArtifact = jest.fn();
    subject.handleGeneratedResultsGenerate = jest.fn();
    const authorizeTo = (next) =>
      (subject.handleGeneratedResultsAuthorize = jest.fn(async () => {
        subject.state = { ...subject.state, generatedResultsAnalysis: next };
      }));

    subject.state = { ...subject.state, generatedResultsAnalysis: { canCheckStatus: true, adminAuthorized: true } };
    await subject.handleSessionAgentUpdate();
    expect(subject.loadGeneratedResultsArtifact).toHaveBeenCalledTimes(1);
    expect(subject.handleGeneratedResultsGenerate).not.toHaveBeenCalled();

    subject.state = { ...subject.state, generatedResultsAnalysis: { adminAuthorized: false } };
    authorizeTo({ adminAuthorized: false, canGenerate: false });
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsAuthorize).toHaveBeenCalledTimes(1);
    expect(subject.handleGeneratedResultsGenerate).not.toHaveBeenCalled();

    subject.state = { ...subject.state, generatedResultsAnalysis: { adminAuthorized: false } };
    authorizeTo({ adminAuthorized: true, canGenerate: true });
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsGenerate).toHaveBeenCalledWith(false);

    // The same build read twice: the public read before the proof has no draft id, the status read after it has.
    // That is not a new build, so the press builds.
    subject.state = {
      ...subject.state,
      generatedResultsAnalysis: { adminAuthorized: false, lastGoodDraftId: '', lastGoodGeneratedAt: 't1' },
    };
    authorizeTo({ adminAuthorized: true, canGenerate: true, lastGoodDraftId: 'abc', lastGoodGeneratedAt: 't1' });
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsGenerate).toHaveBeenCalledTimes(2);

    // Proving the admin waited out a build already under way: the fresh one is not built again.
    subject.state = {
      ...subject.state,
      generatedResultsAnalysis: { adminAuthorized: false, lastGoodDraftId: '', lastGoodGeneratedAt: 't1' },
    };
    authorizeTo({ adminAuthorized: true, canGenerate: true, lastGoodDraftId: 'b', lastGoodGeneratedAt: 't2' });
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsGenerate).toHaveBeenCalledTimes(2);

    // Already proven: no second signature.
    authorizeTo({});
    subject.state = { ...subject.state, generatedResultsAnalysis: { adminAuthorized: true, canGenerate: true } };
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsAuthorize).not.toHaveBeenCalled();
    expect(subject.handleGeneratedResultsGenerate).toHaveBeenCalledTimes(3);
    expect(subject.state.sessionAgentUpdateUnchanged).toBe(false);

    // The Worker handed back the same build: the press says nothing changed.
    subject.state = {
      ...subject.state,
      generatedResultsAnalysis: { adminAuthorized: true, canGenerate: true, lastGoodGeneratedAt: 't1' },
    };
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsGenerate).toHaveBeenLastCalledWith(false);
    expect(subject.state.sessionAgentUpdateUnchanged).toBe(true);

    // A new build: no such note.
    subject.handleGeneratedResultsGenerate = jest.fn(async () => {
      subject.state = {
        ...subject.state,
        generatedResultsAnalysis: { ...subject.state.generatedResultsAnalysis, lastGoodGeneratedAt: 't2' },
      };
    });
    await subject.handleSessionAgentUpdate();
    expect(subject.state.sessionAgentUpdateUnchanged).toBe(false);

    // Retry after a failed build forces one, and never says nothing changed.
    subject.handleGeneratedResultsGenerate = jest.fn();
    subject.state = {
      ...subject.state,
      generatedResultsAnalysis: {
        adminAuthorized: true,
        canGenerate: true,
        lastFailure: 'provider timed out',
        lastGoodGeneratedAt: 't2',
      },
    };
    await subject.handleSessionAgentUpdate();
    expect(subject.handleGeneratedResultsGenerate).toHaveBeenCalledWith(true);
    expect(subject.state.sessionAgentUpdateUnchanged).toBe(false);
  });

  it('rebuilds a reopened report when the session hidden list changed', () => {
    const storeSession = (hidden) =>
      upsertWorkerCanonicalSessionBootstrap({
        slug: 'edge',
        sessionIdHex: `0x${'1'.repeat(32)}`,
        workerOrigin: 'https://report-worker.example.test',
        configRevision: 'r1',
        config: {
          slug: 'edge',
          sessionId: `0x${'1'.repeat(32)}`,
          corsWorkerUrl: 'https://report-worker.example.test',
          BLOCKED_QUESTION_IDS: hidden,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
      });
    jest.useFakeTimers();
    window.localStorage.clear();
    const subject = createSubject({ slug: 'edge' });
    subject.state = { ...subject.state, showResults: true };
    subject.buildAggregator = jest.fn();
    const scheduleBuild = () => {
      subject.scheduleBuildAggregator(0);
      jest.runOnlyPendingTimers();
    };

    storeSession([]);
    scheduleBuild();
    expect(subject.buildAggregator).toHaveBeenCalledTimes(1);
    scheduleBuild();
    expect(subject.buildAggregator).toHaveBeenCalledTimes(1);

    storeSession(['q2']);
    scheduleBuild();
    expect(subject.buildAggregator).toHaveBeenCalledTimes(2);

    window.localStorage.clear();
    jest.useRealTimers();
  });

  it('reads no session config for the report check while Results is closed', () => {
    const subject = createSubject({ slug: 'edge' });
    const getItem = jest.spyOn(Storage.prototype, 'getItem');

    subject.buildAggregatorInputSignature(subject.props, subject.state);

    expect(getItem).not.toHaveBeenCalledWith('ce:sessionWorkerConfigCache:v1');
    getItem.mockRestore();
  });

  it('opens and scrolls to the inline report after an interview without opening raw results', () => {
    const subject = createSubject();
    const scrollIntoView = jest.fn();
    subject.resultsSectionRef.current = { scrollIntoView };
    subject.state.showResults = false;
    subject.viewSessionResults();
    expect(subject.state.showResults).toBe(true);
    expect(subject.state.autoOpenResults).toBe(false);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    subject.viewSessionResults();
    expect(subject.state.showResults).toBe(true);
  });

  it('opens and scrolls to Groups from the end of the question set', () => {
    const subject = createSubject();
    const section = document.createElement('div');
    section.id = 'session-groups';
    section.scrollIntoView = jest.fn();
    document.body.appendChild(section);
    subject.state.showGroups = false;
    subject.viewSessionGroups();
    expect(subject.state.showGroups).toBe(true);
    expect(section.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    section.remove();
  });

  it.each(['edge', ''])('opens and scrolls to Report on initial %p session deep link', async (slug) => {
    const priorUrl = window.location.href;
    const originalScroll = window.HTMLElement.prototype.scrollIntoView;
    const scroll = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    window.history.replaceState({}, '', `/session${slug ? `/${slug}` : ''}#report`);
    const props = buildProps();
    const ref = React.createRef();
    const view = render(
      <OnePageSession {...props} ref={ref} slug={slug} sessionConfig={{ ...props.sessionConfig, slug }} />,
    );
    try {
      expect(await screen.findByTestId('polis-report')).toBeVisible();
      expect(ref.current.state).toMatchObject({ showResults: true, autoOpenResults: false, resultsViewMode: 'polis' });
      expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      expect(scroll.mock.instances).toContain(ref.current.resultsSectionRef.current);
    } finally {
      view.unmount();
      window.HTMLElement.prototype.scrollIntoView = originalScroll;
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('handles same-page report hashes and routed session changes without reopening on ordinary renders', async () => {
    const priorUrl = window.location.href;
    const originalScroll = window.HTMLElement.prototype.scrollIntoView;
    const scroll = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scroll;
    window.history.replaceState({}, '', '/session/edge');
    const props = buildProps();
    const ref = React.createRef();
    const view = render(<OnePageSession {...props} ref={ref} slug="edge" />);
    try {
      act(() => ref.current.setState({ resultsViewMode: 'debateAtlas' }));
      act(() => {
        window.history.replaceState({}, '', '/session/edge#report');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(await screen.findByTestId('polis-report')).toBeVisible();
      expect(ref.current.state.resultsViewMode).toBe('polis');
      const firstScrollCount = scroll.mock.calls.length;
      act(() => ref.current.setState({ showResults: false }));
      expect(ref.current.state.showResults).toBe(false);
      expect(scroll).toHaveBeenCalledTimes(firstScrollCount);
      window.history.replaceState({}, '', '/session/second#report');
      view.rerender(
        <OnePageSession
          {...props}
          ref={ref}
          slug="second"
          sessionConfig={{ ...props.sessionConfig, slug: 'second' }}
        />,
      );
      expect(await screen.findByTestId('polis-report')).toBeVisible();
      expect(scroll.mock.calls.length).toBeGreaterThan(firstScrollCount);
      const nextScrollCount = scroll.mock.calls.length;
      view.unmount();
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(scroll).toHaveBeenCalledTimes(nextScrollCount);
    } finally {
      view.unmount();
      window.HTMLElement.prototype.scrollIntoView = originalScroll;
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it.each(['/session/edge#questions', '/session/second#report'])(
    'cancels a queued Report action when batched navigation ends at %s',
    (destination) => {
      const priorUrl = window.location.href;
      const originalScroll = window.HTMLElement.prototype.scrollIntoView;
      const scroll = jest.fn();
      window.HTMLElement.prototype.scrollIntoView = scroll;
      window.history.replaceState({}, '', '/session/edge');
      const props = buildProps();
      const ref = React.createRef();
      const view = render(<OnePageSession {...props} ref={ref} slug="edge" />);
      try {
        act(() => ref.current.setState({ showResults: false }));
        scroll.mockClear();
        act(() => {
          window.history.replaceState({}, '', '/session/edge#report');
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          window.history.replaceState({}, '', destination);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        });
        expect(ref.current.state.showResults).toBe(false);
        expect(scroll).not.toHaveBeenCalled();
        if (destination === '/session/second#report') {
          view.rerender(
            <OnePageSession
              {...props}
              ref={ref}
              slug="second"
              sessionConfig={{ ...props.sessionConfig, slug: 'second' }}
            />,
          );
          expect(ref.current.state.showResults).toBe(true);
          expect(scroll).toHaveBeenCalledTimes(1);
        }
      } finally {
        view.unmount();
        window.HTMLElement.prototype.scrollIntoView = originalScroll;
        window.history.replaceState({}, '', priorUrl);
      }
    },
  );

  it('checks the live route before scrolling a delayed Report ref', () => {
    const priorUrl = window.location.href;
    const subject = createSubject({ slug: 'edge' });
    const scrollIntoView = jest.fn();
    try {
      window.history.replaceState({}, '', '/session/edge#report');
      subject.handleReportNavigation();
      window.history.replaceState({}, '', '/session/second#report');
      // React attaches refs before componentDidUpdate can handle the new route.
      subject.setResultsSectionRef({ scrollIntoView });
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('waits for the Report ref and cancels delayed scroll when its route is left', () => {
    const priorUrl = window.location.href;
    const subject = createSubject({ slug: 'edge' });
    const scrollIntoView = jest.fn();
    try {
      window.history.replaceState({}, '', '/session/edge#report');
      subject.handleReportNavigation();
      expect(subject.state).toMatchObject({ showResults: true, resultsViewMode: 'polis', autoOpenResults: false });
      expect(scrollIntoView).not.toHaveBeenCalled();
      subject.setResultsSectionRef({ scrollIntoView });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      subject.setResultsSectionRef(null);
      window.history.replaceState({}, '', '/session/edge');
      subject.handleReportNavigation();
      window.history.replaceState({}, '', '/session/edge#report');
      subject.handleReportNavigation();
      window.history.replaceState({}, '', '/session/edge#questions');
      subject.handleReportNavigation();
      subject.setResultsSectionRef({ scrollIntoView });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  const getAutoMintStorageKey = (account, sbtAddress, chainId = 84532) =>
    `autoMint:${String(account || '').toLowerCase()}:${chainId}:${String(sbtAddress || '').toLowerCase()}`;

  it('shows the demo Documents tooltip copy only when the section is expanded', async () => {
    const props = buildProps();
    const documentsTooltipText =
      'Allows the conversation to be enriched by data, and the formats can change per-session';

    render(<OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.getByText('Context')).toBeInTheDocument();
    expect(screen.queryByText(documentsTooltipText)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));

    expect(screen.getByText(documentsTooltipText)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/AgalmicSoftware/context-engine/tree/main/ai-discourse-corpus',
    );
    expect(screen.getByTestId('ce-demo-documents-load-full-corpus')).toHaveTextContent('Load full corpus');
  });

  it('renders the full corpus loader beside the GitHub link and drives the embedded corpus viewer from the header', async () => {
    const props = buildProps();
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => fullCrossCorpusPayload,
    });
    Object.defineProperty(global, 'fetch', {
      writable: true,
      value: fetchMock,
    });

    render(
      <MemoryRouter initialEntries={['/session/demo']}>
        <OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));

    const githubLink = screen.getByRole('link', { name: 'GitHub' });
    const loadButton = screen.getByTestId('ce-demo-documents-load-full-corpus');

    expect(loadButton).toHaveTextContent('Load full corpus');
    expect(loadButton.parentElement).toBe(githubLink.parentElement);

    await act(async () => {
      fireEvent.click(loadButton);
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/AgalmicSoftware/context-engine/main/ai-discourse-corpus/corpuses/cross-corpus-debates.json',
        { cache: 'no-store' },
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('ce-demo-documents-load-full-corpus')).toHaveTextContent('Full corpus loaded');
    });

    expect(screen.getByTestId('ce-demo-documents-load-full-corpus')).toBeDisabled();
  });

  it('re-triggers auto-open on repeated Raw Results clicks, stays closed after one close, and resets URL on close', async () => {
    jest.useFakeTimers();
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    const scrollSpy = jest.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollSpy;
    const priorUrl = window.location.href;
    window.history.pushState({}, '', '/session/edge');

    const getFullCalls = () =>
      mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((childProps) => childProps?.miniMode === true && childProps?.minifiedMode !== 'pile');

    try {
      render(<OnePageSession {...buildProps()} />);
      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      fireEvent.click(screen.getByRole('button', { name: /Raw Results/i }));
      act(() => {
        jest.advanceTimersByTime(0);
      });

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
      });

      expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      expect(window.location.pathname).toBe('/session/edge/questions/results');
      expect(window.location.search).toBe('?session=edge');
      expect(
        getFullCalls()
          .slice(-2)
          .map((props) => props.autoOpenResults),
      ).toEqual([false, true]);

      act(() => {
        const latestProps = getFullCalls()[getFullCalls().length - 1];
        latestProps.onResultsModalClose();
      });
      await waitFor(() => {
        expect(getFullCalls()[getFullCalls().length - 1]?.autoOpenResults).toBe(false);
      });
      const callCountAfterClose = getFullCalls().length;
      act(() => {
        jest.advanceTimersByTime(0);
      });
      expect(getFullCalls()).toHaveLength(callCountAfterClose);
      expect(getFullCalls()[callCountAfterClose - 1]?.autoOpenResults).toBe(false);
      expect(window.location.pathname).toBe('/session/edge');

      fireEvent.click(screen.getByRole('button', { name: /Raw Results/i }));
      act(() => {
        jest.advanceTimersByTime(0);
      });

      expect(
        getFullCalls()
          .slice(-2)
          .map((props) => props.autoOpenResults),
      ).toEqual([false, true]);
      expect(window.location.pathname).toBe('/session/edge/questions/results');
      expect(window.location.search).toBe('?session=edge');
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('preserves worker session context through results open and close under PUBLIC_URL subpaths', async () => {
    jest.useFakeTimers();
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
    const priorUrl = window.location.href;
    const priorPublicUrl = process.env.PUBLIC_URL;
    const workerSessionSearch = '?worker=https%3A%2F%2Fworker.example.test&session=edge';
    // '/ce/' is our synthetic subpath fixture for the dormant-but-supported
    // PUBLIC_URL mode; root deployment remains the default today.
    process.env.PUBLIC_URL = '/ce/';

    const getFullCalls = () =>
      mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((childProps) => childProps?.miniMode === true && childProps?.minifiedMode !== 'pile');

    try {
      window.history.replaceState({}, '', `/ce/session/edge${workerSessionSearch}#responses`);
      render(<OnePageSession {...buildProps()} />);

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      fireEvent.click(screen.getByRole('button', { name: /Raw Results/i }));
      act(() => {
        jest.advanceTimersByTime(0);
      });

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
      });
      expect(window.location.pathname).toBe('/ce/session/edge/questions/results');
      expect(window.location.search).toBe(workerSessionSearch);
      expect(window.location.hash).toBe('#responses');

      act(() => {
        const latestProps = getFullCalls()[getFullCalls().length - 1];
        latestProps.onResultsModalClose();
      });

      await waitFor(() => {
        expect(getFullCalls()[getFullCalls().length - 1]?.autoOpenResults).toBe(false);
      });
      expect(window.location.pathname).toBe('/ce/session/edge');
      expect(window.location.search).toBe(workerSessionSearch);
      expect(window.location.hash).toBe('#responses');
    } finally {
      process.env.PUBLIC_URL = priorPublicUrl;
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('canonicalizes reserved session aliases when opening full results', async () => {
    jest.useFakeTimers();
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
    const priorUrl = window.location.href;

    const openFullResults = async (extraProps = {}) => {
      const mergedProps = buildProps();
      const sessionSlug = extraProps.sessionSlug;
      const sessionConfig = extraProps.sessionConfig || {
        ...mergedProps.sessionConfig,
        ...(sessionSlug != null ? { slug: sessionSlug } : {}),
      };
      const view = render(<OnePageSession {...mergedProps} {...extraProps} sessionConfig={sessionConfig} />);

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      fireEvent.click(screen.getByRole('button', { name: /Raw Results/i }));
      act(() => {
        jest.advanceTimersByTime(0);
      });

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
      });

      return view;
    };

    try {
      window.history.replaceState({}, '', '/');
      const debateView = await openFullResults({ sessionSlug: 'DEBATE' });
      expect(window.location.pathname).toBe('/session/DEBATE/questions/results');
      expect(window.location.search).toBe('?session=DEBATE');
      debateView.unmount();

      mockSurveyPage.mockClear();
      window.history.replaceState({}, '', '/');
      const generalView = await openFullResults({ sessionSlug: 'general' });
      expect(window.location.pathname).toBe('/questions/results');
      expect(window.location.search).toBe('');
      generalView.unmount();
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('canonicalizes reserved session aliases when resetting the results fallback URL', () => {
    const priorUrl = window.location.href;

    const buildSubject = (sessionSlug) => {
      const baseProps = buildProps();
      const subject = new OnePageSession({
        ...baseProps,
        sessionSlug,
        activeSessionSlug: sessionSlug,
        sessionConfig: {
          ...baseProps.sessionConfig,
          slug: sessionSlug,
        },
      });
      subject.hasAutoMintIntent = jest.fn(() => false);
      subject.recordOriginalURL = jest.fn();
      subject.originalURL = '';
      subject.state = {
        ...subject.state,
        mintSuccess: false,
      };
      return subject;
    };

    try {
      window.history.replaceState({}, '', '/questions/results?session=stale');

      const debateSubject = buildSubject('DEBATE');
      debateSubject.resetDemoURL();
      expect(window.location.pathname).toBe('/session/DEBATE');
      expect(window.location.search).toBe('?session=DEBATE');

      window.history.replaceState({}, '', '/questions/results?session=stale');

      const generalSubject = buildSubject('general');
      generalSubject.resetDemoURL();
      expect(window.location.pathname).toBe('/session');
      expect(window.location.search).toBe('');
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('preserves pending Worker auto-join links and never restores completed intent on section toggles', () => {
    const priorUrl = window.location.href;
    try {
      window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026&view=questions#questions');
      const subject = new OnePageSession(buildProps());
      subject.hasAutoMintIntent = jest.fn(() => false);
      subject.recordOriginalURL();
      subject.resetDemoURL();
      expect(window.location.search).toContain('joinGroup=participants-2026');
      window.history.replaceState({}, '', '/session/alpha?view=questions#questions');
      subject.resetDemoURL();
      expect(window.location.search).toBe('?view=questions');
      expect(window.location.hash).toBe('#questions');
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('does not restore consumed interview or prefill intent when sections reopen', () => {
    const priorUrl = window.location.href;
    try {
      // A ?mode=voice visit is consumed the same way.
      window.history.replaceState({}, '', '/session/alpha?mode=voice&src=event');
      const chooserVisit = new OnePageSession(buildProps());
      chooserVisit.hasAutoMintIntent = jest.fn(() => false);
      chooserVisit.recordOriginalURL();
      window.history.replaceState({}, '', '/session/alpha?src=event');
      chooserVisit.resetDemoURL();
      expect(new URLSearchParams(window.location.search).get('mode')).toBeNull();
      expect(new URLSearchParams(window.location.search).get('src')).toBe('event');

      window.history.replaceState(
        {},
        '',
        '/session/alpha?mode=interview&worker=https%3A%2F%2Fworker.example&src=event#prefill=packet',
      );
      const subject = new OnePageSession(buildProps());
      subject.hasAutoMintIntent = jest.fn(() => false);
      subject.recordOriginalURL();
      expect(window.location.search).toContain('mode=interview');
      expect(window.location.hash).toBe('#prefill=packet');
      window.history.replaceState({}, '', '/session/alpha?worker=https%3A%2F%2Fworker.example&src=event');
      subject.resetDemoURL();
      expect(new URLSearchParams(window.location.search).get('mode')).toBeNull();
      expect(new URLSearchParams(window.location.search).get('worker')).toBe('https://worker.example');
      expect(new URLSearchParams(window.location.search).get('src')).toBe('event');
      expect(window.location.hash).toBe('');
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('opens the questions view and auto-opens results when the session route is /questions/results', async () => {
    const priorUrl = window.location.href;

    try {
      window.history.replaceState({}, '', '/session/edge/questions/results?session=edge');
      render(<OnePageSession {...buildProps()} routeQuestionsOpen={true} routeAutoOpenResults={true} />);

      expect(await screen.findByTestId('survey-page-full')).toBeInTheDocument();
      const fullCalls = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((childProps) => childProps?.miniMode === true && childProps?.minifiedMode !== 'pile');
      expect(fullCalls.length).toBeGreaterThan(0);
      expect(fullCalls[fullCalls.length - 1]?.autoOpenResults).toBe(true);
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('closes the route-opened questions/results view when navigation returns to the base session route', async () => {
    const priorUrl = window.location.href;

    try {
      window.history.replaceState({}, '', '/session/edge/questions/results?session=edge');
      const view = render(<OnePageSession {...buildProps()} routeQuestionsOpen={true} routeAutoOpenResults={true} />);

      expect(await screen.findByTestId('survey-page-full')).toBeInTheDocument();

      window.history.replaceState({}, '', '/session/edge?session=edge');
      view.rerender(<OnePageSession {...buildProps()} routeQuestionsOpen={false} routeAutoOpenResults={false} />);

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('survey-page-full')).not.toBeInTheDocument();
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('does not show generated AI controls until an explicit plausible-admin check', async () => {
    render(
      <OnePageSession
        {...buildProps()}
        account="0xnotadmin"
        loginComplete={true}
        sessionConfig={{
          ...buildProps().sessionConfig,
          adminAddress: '0xadmin',
          corsWorkerUrl: 'https://worker.example',
          resultsAnalysis: {
            version: 1,
            generationMode: 'manual',
            views: { circles: true, breakdown: true, riskMatrix: true },
            autoAfter: { threshold: 10, unit: 'distinctParticipants' },
            inputScope: 'submitted',
            publication: 'latest_success_visible',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    expect(screen.queryByTestId('ce-session-agent-update')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Report$/i })).toBeInTheDocument();
  });

  it('shows no AI Views tab for an AI Views build, nor any seeded demo view', async () => {
    const props = buildProps();
    const demoSessionId = `0x${'2'.repeat(32)}`;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        sessionSlug: 'demo-interview-3',
        sessionId: demoSessionId,
        settings: {
          version: 1,
          generationMode: 'manual',
          views: { circles: true, breakdown: true, riskMatrix: true },
          autoAfter: { threshold: 10, unit: 'distinctParticipants' },
          inputScope: 'submitted',
          publication: 'latest_success_visible',
        },
        artifact: {
          kind: 'ce_session_results_analysis_artifact',
          source: 'ai-generated',
          version: 1,
          generatedAt: '2026-09-19T10:00:00.000Z',
          inputSignature: 'synthetic-demo-real-artifact',
          participants: [],
          sections: {
            argumentMap: { available: true, debates: [] },
            atlas: { available: true, nodes: [], edges: [] },
            breakdown: {
              available: true,
              summary: { overview: 'Generated demo artifact' },
              dimensions: [],
              groups: [],
            },
            riskMatrix: { available: true, categories: [], comments: [], heatmap: {}, scenarioLinks: [] },
          },
        },
        snapshot: { questions: [], responses: [] },
        source: { responseCount: 2, participantCount: 2 },
      }),
    });
    Object.defineProperty(global, 'fetch', {
      writable: true,
      value: fetchMock,
    });

    render(
      <MemoryRouter initialEntries={['/session/demo-interview-3']}>
        <OnePageSession
          {...props}
          slug="demo-interview-3"
          sessionConfig={{
            ...props.sessionConfig,
            slug: 'demo-interview-3',
            sessionId: demoSessionId,
            corsWorkerUrl: 'https://worker.example',
            sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
            storageProfile: {
              backend: 'cloudflare',
              resources: { questions: 'active', surveys: 'active', responses: 'active' },
            },
          }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('https://worker.example/results-analysis/artifact?'),
        expect.objectContaining({ method: 'GET' }),
      );
    });
    const nav = screen.getByTestId('ce-session-results-view-nav');
    await waitFor(() =>
      expect(
        within(nav)
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(['🧾Report', 'Raw Results']),
    );
    expect(screen.queryByRole('button', { name: /^(Circles|Breakdown|Risk Matrix|Atlas)$/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-policy-atlas')).not.toBeInTheDocument();
  });

  it('renders structured session context as escaped text and official links', async () => {
    const props = buildProps();

    render(
      <MemoryRouter initialEntries={['/session/edge']}>
        <OnePageSession
          {...props}
          slug="edge"
          sessionConfig={{
            ...props.sessionConfig,
            sessionContext: {
              title: 'Context',
              paragraphs: [
                'EDDY 2026 brings together academics and practitioners working on digital democracy.',
                '<script>alert("nope")</script> This text must render literally.',
              ],
              links: [
                {
                  label: 'Official EDDY 2026 event page',
                  url: 'https://www.eddy-network.eu/in-person-events/eddy-2026-vienna',
                },
                {
                  label: 'Ignored unsafe link',
                  url: 'javascript:alert(1)',
                },
              ],
            },
          }}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-session-context')).not.toBeInTheDocument();
    const sectionsGrid = screen.getByTestId('ce-demo-documents-section').parentElement;
    expect(sectionsGrid).toHaveClass(styles.sectionsGrid);
    expect(sectionsGrid).not.toHaveClass(styles.sectionsGridTwoUp);
    fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
    const context = screen.getByTestId('ce-session-context');
    expect(within(context).queryByRole('heading', { name: 'Context' })).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-demo-documents-section')).toContainElement(context);
    expect(context).toHaveTextContent('EDDY 2026 brings together academics and practitioners');
    expect(context).toHaveTextContent('<script>alert("nope")</script> This text must render literally.');
    expect(context.querySelector('script')).toBeNull();
    expect(within(context).getByRole('link', { name: /Official EDDY 2026 event page/i })).toHaveAttribute(
      'href',
      'https://www.eddy-network.eu/in-person-events/eddy-2026-vienna',
    );
    expect(within(context).queryByRole('link', { name: /Ignored unsafe link/i })).not.toBeInTheDocument();
  });

  it('renders an uploaded HTML context cleaned, in place of paragraphs and links', async () => {
    const props = buildProps();
    render(
      <MemoryRouter initialEntries={['/session/edge']}>
        <OnePageSession
          {...props}
          slug="edge"
          sessionConfig={{
            ...props.sessionConfig,
            sessionContext: {
              title: 'Context',
              html:
                '<h2>Areas</h2><details><summary>Trust</summary><p onclick="steal()">Who decides?</p></details>' +
                '<script>steal()</script><a href="https://example.org/essay">Essay</a>',
            },
          }}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
    const host = await screen.findByTestId('ce-session-context-html');
    expect(screen.getByTestId('ce-session-context')).toContainElement(host);
    // The sanitizer loads on first use, then the page renders.
    await waitFor(() => expect(readContextHtmlPage(host)?.querySelector('h2')).toBeTruthy());
    const page = readContextHtmlPage(host);
    expect(page.querySelector('h2').textContent).toBe('Areas');
    expect(page.textContent).toContain('Who decides?');
    expect(page.querySelector('script, [onclick]')).toBeNull();
    expect(page.querySelector('a[href="https://example.org/essay"]').getAttribute('rel')).toBe('noopener noreferrer');
  });

  it.each(['rxc-test', 'rxc-ra-test'])(
    'shows %s its own context, with no built-in atlas or pre-filled Atlas',
    async (slug) => {
      const props = buildProps();
      const sessionRef = React.createRef();
      render(
        <MemoryRouter initialEntries={[`/session/${slug}`]}>
          <OnePageSession
            {...props}
            ref={sessionRef}
            slug={slug}
            sessionConfig={{
              ...props.sessionConfig,
              slug,
              sessionContext: {
                title: 'Context',
                paragraphs: ['A session introduction.', 'More background.'],
                links: [{ label: 'Official source', url: 'https://example.org/' }],
              },
            }}
          />
        </MemoryRouter>,
      );
      expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      const context = await screen.findByTestId('ce-session-context');
      expect(context).toBeVisible();
      expect(
        within(screen.getByTestId('ce-demo-documents-section')).getByRole('heading', {
          name: /^Context(?! View)/,
          level: 2,
        }),
      ).toBeVisible();
      expect(screen.getAllByTestId('ce-session-context')).toHaveLength(1);
      expect(context).toHaveTextContent('A session introduction.');
      expect(context).toHaveTextContent('More background.');
      expect(within(context).getByRole('link', { name: /Official source/ })).toHaveAttribute(
        'href',
        'https://example.org/',
      );
      // The atlas is a session's own HTML context now, not something the client adds by slug.
      expect(screen.queryByTestId('ce-rxc-context-atlas')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      act(() => sessionRef.current.setState({ resultsViewMode: 'debateAtlas' }));
      const nav = screen.getByTestId('ce-session-results-view-nav');
      expect(
        within(nav)
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(['🧾Report', 'Raw Results']);
      expect(within(nav).getByRole('button', { name: 'Report' })).toHaveAttribute('aria-pressed', 'true');
      expect(await screen.findByTestId('polis-report')).toBeVisible();
      expect(screen.queryByTestId('topic-circles')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ce-session-debate-atlas')).not.toBeInTheDocument();
      fireEvent.click(within(nav).getByRole('button', { name: 'Raw Results' }));
      expect(await screen.findByTestId('survey-page-full')).toBeVisible();
      await waitFor(() => {
        expect(mockSurveyPage).toHaveBeenLastCalledWith(expect.objectContaining({ autoOpenResults: true }));
      });
    },
  );

  describe('links that open a section', () => {
    const originalScroll = window.HTMLElement.prototype.scrollIntoView;
    const scroll = jest.fn();
    const link = {
      id: 'link-1',
      kind: 'link',
      title: 'Essay',
      url: 'https://example.org/essay',
      mime: '',
      size: 1,
      createdAt: '2026-10-31T10:00:00.000Z',
      adminsOnly: false,
      lockedGroupIds: [],
      fetchedAt: '',
      reading: null,
    };
    const sessionAgent = {
      audiences: [
        { who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] }, answers: 'general' },
      ],
    };
    beforeEach(() => {
      window.HTMLElement.prototype.scrollIntoView = scroll;
      mockContextSources.current = { ...emptyContextSources(), supported: true, sources: [link] };
      mockSessionAgentStatus.mockResolvedValue({ on: true, answers: 'general', audience: 0, optedOut: false });
    });
    afterEach(() => {
      window.HTMLElement.prototype.scrollIntoView = originalScroll;
      mockContextSources.current = null;
      window.history.replaceState({}, '', '/');
    });
    const page = (props, ref) => (
      <MemoryRouter initialEntries={['/session/edge']}>
        <OnePageSession slug="edge" {...props} ref={ref} />
      </MemoryRouter>
    );
    const openLink = async (address, overrides = {}) => {
      window.history.replaceState({}, '', address);
      const ref = React.createRef();
      const props = { ...buildProps(), ...overrides };
      const view = render(page(props, ref));
      expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
      const show = (next) => view.rerender(page({ ...props, ...next }, ref));
      return { ref, show };
    };
    const scrolledTo = () => scroll.mock.instances;

    it('opens Context and scrolls to it, and leaves the rest of the address', async () => {
      const { ref } = await openLink('/session/edge?src=event&open=context');
      expect(window.location.search).toBe('?src=event');
      expect(await screen.findByTestId('ce-session-context-sources')).toBeInTheDocument();
      expect(scrolledTo()).toContain(screen.getByTestId('ce-demo-documents-section'));
      expect(ref.current.state).toMatchObject({ showDocuments: true, requestedSessionAgent: false });
      // The entry is marked, so an address left bare is not read as the event link that redirects.
      expect(window.history.state).toMatchObject({ [SESSION_LINK_HANDLED_STATE]: true });
      // A section toggle restores the recorded address, which never held the link's open, and keeps the mark.
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_GROUPS_TOGGLE));
      expect(window.location.search).toBe('?src=event');
      expect(window.history.state).toEqual({ [SESSION_LINK_HANDLED_STATE]: true });
    });

    it('opens Context and the Session Agent for someone who may ask it', async () => {
      await openLink('/session/edge?open=agent', {
        account: '0xabc',
        loginComplete: true,
        sessionConfig: { ...buildProps().sessionConfig, sessionAgent },
      });
      expect(window.location.search).toBe('');
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByText('Access: General responses')).toBeInTheDocument();
      expect(screen.getByTestId('ce-session-context-sources')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('opens only Context where the Session Agent is off', async () => {
      const { ref } = await openLink('/session/edge?open=agent', { account: '0xabc', loginComplete: true });
      expect(await screen.findByTestId('ce-session-context-sources')).toBeInTheDocument();
      expect(screen.queryByTestId('ce-session-agent-open')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(window.location.search).toBe('');
      expect(ref.current.state.showDocuments).toBe(true);
    });

    it('opens the Session Agent for a visitor who must sign in, then anew at the sign-in, once', async () => {
      const signedIn = {
        account: '0xabc',
        loginComplete: true,
        sessionConfig: { ...buildProps().sessionConfig, sessionAgent: { ...sessionAgent, anyoneCanAsk: false } },
      };
      const signedOutStatus = { on: true, answers: null, audience: null, optedOut: false, signedOut: true };
      mockSessionAgentStatus.mockResolvedValueOnce(signedOutStatus);
      const toggleLoginModal = jest.fn();
      const { ref, show } = await openLink('/session/edge?open=agent', {
        sessionConfig: signedIn.sessionConfig,
        toggleLoginModal,
      });
      expect(await screen.findByTestId('ce-session-context-sources')).toBeInTheDocument();
      // The dialog opens and asks them to sign in; nothing can be asked yet.
      const asking = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(asking).findByText('Sign in to ask the Session Agent.')).toBeInTheDocument();
      expect(within(asking).queryByLabelText('Your question')).not.toBeInTheDocument();
      expect(ref.current.state.requestedSessionAgent).toBe(true);
      fireEvent.click(within(asking).getByRole('button', { name: 'Log in' }));
      expect(toggleLoginModal).toHaveBeenCalledWith(true);
      // The sign-in lands.
      show({ ...signedIn, toggleLoginModal });
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByLabelText('Your question')).toBeInTheDocument();
      expect(ref.current.state.requestedSessionAgent).toBe(false);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      // Signing out and in again does not open it again.
      show({ ...signedIn, loginComplete: false });
      show(signedIn);
      expect(await screen.findByTestId('ce-session-agent-open')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('opens a new Session Agent dialog when a sign-in lands while the link keeps it open', async () => {
      const { askSessionAgent } = jest.requireMock('./sessionAgentRequests');
      let answer;
      askSessionAgent.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      const sessionConfig = { ...buildProps().sessionConfig, sessionAgent };
      const { ref, show } = await openLink('/session/edge?open=agent', { sessionConfig });
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      fireEvent.change(await within(dialog).findByLabelText('Your question'), { target: { value: 'Who came?' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Ask' }));
      expect(askSessionAgent).toHaveBeenCalledTimes(1);
      expect(ref.current.state.requestedSessionAgent).toBe(true);
      show({ account: '0xabc', loginComplete: true, sessionConfig });
      const next = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(ref.current.state.requestedSessionAgent).toBe(false);
      // The answer to the question asked before the sign-in never shows as this account's.
      await act(async () =>
        answer({
          answer: 'Ten people came.',
          answers: 'general',
          read: { context: 0, results: false, answers: 0 },
          sources: null,
          questions: [],
          questionsFrom: 'answers',
          note: '',
          stored: null,
        }),
      );
      expect(within(next).queryByText('Ten people came.')).not.toBeInTheDocument();
      expect(within(next).getByLabelText('Your question')).toHaveValue('');
    });

    it('drops what a link asked for when the page moves to another session', async () => {
      const sessionConfig = { ...buildProps().sessionConfig, sessionAgent: { ...sessionAgent, anyoneCanAsk: false } };
      const { ref, show } = await openLink('/session/edge?open=agent', { sessionConfig });
      expect(ref.current.state.requestedSessionAgent).toBe(true);
      show({ slug: 'second', sessionConfig: { ...sessionConfig, slug: 'second' } });
      expect(ref.current.state.requestedSessionAgent).toBe(false);
      show({
        slug: 'second',
        sessionConfig: { ...sessionConfig, slug: 'second' },
        account: '0xabc',
        loginComplete: true,
      });
      expect(await screen.findByTestId('ce-session-agent-open')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('does not open the dialog again at a sign-in after a signed-out visitor closed it', async () => {
      const sessionConfig = { ...buildProps().sessionConfig, sessionAgent: { ...sessionAgent, anyoneCanAsk: false } };
      mockSessionAgentStatus.mockResolvedValueOnce({ on: true, answers: null, audience: null, signedOut: true });
      const { ref, show } = await openLink('/session/edge?open=agent', { sessionConfig });
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByText('Sign in to ask the Session Agent.')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(ref.current.state.requestedSessionAgent).toBe(false);
      show({ account: '0xabc', loginComplete: true, sessionConfig });
      expect(await screen.findByTestId('ce-session-agent-open')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('drops the Session Agent request when the person closes Context first', async () => {
      const { ref } = await openLink('/session/edge?open=agent', {
        sessionConfig: { ...buildProps().sessionConfig, sessionAgent: { ...sessionAgent, anyoneCanAsk: false } },
      });
      expect(ref.current.state.requestedSessionAgent).toBe(true);
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      expect(ref.current.state).toMatchObject({ showDocuments: false, requestedSessionAgent: false });
    });

    it('opens Groups and scrolls to it, with the group asked for, until Groups is closed', async () => {
      const { ref } = await openLink('/session/edge?open=groups&group=Table-3&src=event');
      expect(window.location.search).toBe('?src=event');
      expect(ref.current.state).toMatchObject({ showGroups: true, requestedGroupId: 'table-3' });
      await waitFor(() => expect(scrolledTo()).toContain(document.getElementById('session-groups')));
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_GROUPS_TOGGLE));
      expect(ref.current.state).toMatchObject({ showGroups: false, requestedGroupId: '' });
    });

    it('opens the Report as #report does', async () => {
      const { ref } = await openLink('/session/edge?open=report');
      expect(await screen.findByTestId('polis-report')).toBeVisible();
      expect(ref.current.state).toMatchObject({ showResults: true, resultsViewMode: 'polis' });
      expect(scrolledTo()).toContain(ref.current.resultsSectionRef.current);
      expect(window.location.search).toBe('');
    });

    it('opens the atlas as ?atlas=1 does', async () => {
      const { ref } = await openLink('/session/edge?open=atlas');
      expect(ref.current.state).toMatchObject({
        showResults: true,
        resultsViewMode: 'debateAtlas',
        requestedAtlasNodeId: null,
      });
      expect(window.location.search).toBe('');
    });

    it('drops an unknown value from the address and opens nothing', async () => {
      const { ref } = await openLink('/session/edge?open=results&group=a&src=event');
      expect(window.location.search).toBe('?src=event');
      expect(ref.current.state).toMatchObject({
        showDocuments: false,
        showGroups: false,
        showResults: false,
        requestedGroupId: '',
      });
    });

    it.each([
      ['/session/edge?open=groups&group=a&joinGroup=b', 'joinGroup', 'b'],
      ['/session/edge?mode=interview&open=agent', 'mode', 'interview'],
    ])('lets a join or interview link win over open: %s', async (address, key, value) => {
      const { ref } = await openLink(address);
      const query = new URLSearchParams(window.location.search);
      expect(query.get(key)).toBe(value);
      expect(query.has('open')).toBe(false);
      expect(query.has('group')).toBe(false);
      expect(ref.current.state).toMatchObject({
        showDocuments: false,
        showGroups: false,
        requestedGroupId: '',
        requestedSessionAgent: false,
      });
    });

    it('keeps open and group out of the stored auto-mint query', async () => {
      const sbt = '0x00000000000000000000000000000000000000be';
      await openLink(`/session/edge?open=groups&group=table-3&auto=1&sbt=${sbt}`, {
        sessionConfig: {
          ...buildProps().sessionConfig,
          __registry: { registryChainId: 84532, sessionIdHex: '0x00112233445566778899aabbccddeeff' },
        },
      });
      const stored = window.sessionStorage.getItem('dg:autoHash:edge');
      expect(stored).toContain(`sbt=${sbt}`);
      expect(stored).not.toMatch(/(^|[?&])(open|group)=/);
      expect(window.location.search).not.toMatch(/(^|[?&])(open|group)=/);
    });
  });

  describe('built debate atlases', () => {
    const atlasBuild = {
      id: 'atlas_k1_00000001',
      builtAt: '2026-11-08T14:05:00.000Z',
      title: 'Salon atlas',
      counts: { responses: 12, participants: 4, aiResponses: 12 },
      missingTopics: [],
      branches: [
        {
          id: 'b1',
          label: 'Trust',
          summary: 'About trust.',
          topics: [
            {
              id: 'b1t1',
              label: 'Identity',
              summary: 'They split.',
              compass: {
                x: { label: 'Pace', left: 'Slow', right: 'Fast' },
                y: { label: 'Scope', top: 'Local', bottom: 'Global' },
              },
              positions: [{ label: 'Go slow', participantCount: 2, x: 0.2, y: 0.8 }],
              participants: [],
            },
          ],
        },
      ],
    };
    const atlasState = (overrides = {}) => ({
      supported: true,
      builds: [atlasBuild],
      build: atlasBuild,
      canBuild: false,
      building: false,
      loading: false,
      loaded: true,
      activeSinceMs: null,
      error: '',
      startBuild: jest.fn(async () => true),
      selectBuild: jest.fn(),
      ...overrides,
    });
    const renderSession = (slug, sessionRef) => {
      const props = buildProps();
      render(
        <MemoryRouter initialEntries={[`/session/${slug}`]}>
          <OnePageSession {...props} ref={sessionRef} slug={slug} sessionConfig={{ ...props.sessionConfig, slug }} />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    };

    it.each(['rxc-test', 'rxc-ra-test', 'edge'])('shows the built atlas as Atlas on %s', async (slug) => {
      mockDebateAtlasState = atlasState();
      renderSession(slug);
      const nav = screen.getByTestId('ce-session-results-view-nav');
      expect(
        within(nav)
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(['🧾Report', '🗺️Atlas', 'Raw Results']);
      fireEvent.click(within(nav).getByRole('button', { name: 'Atlas' }));
      const view = await screen.findByTestId('ce-session-debate-atlas');
      expect(within(view).getByRole('combobox', { name: 'Version' })).toBeVisible();
      expect(view).toHaveTextContent('12 responses · 4 participants');
      expect(mockDebateMap).toHaveBeenLastCalledWith(
        expect.objectContaining({
          readOnly: true,
          hideDemoModeToggle: true,
          treeData: [expect.objectContaining({ name: 'Trust' })],
        }),
      );
      expect(screen.queryByTestId('polis-report')).not.toBeInTheDocument();
    });

    it('shows a built atlas in place of the demo atlas on a demo session', async () => {
      mockDebateAtlasState = atlasState();
      renderSession('demo');
      fireEvent.click(await screen.findByRole('button', { name: /^Atlas$/i }));
      await screen.findByTestId('ce-session-debate-atlas');
      expect(mockDebateMap).toHaveBeenCalled();
      expect(
        mockDebateMap.mock.calls.every(([props]) => Array.isArray(props.treeData) && props.demoMode !== true),
      ).toBe(true);
    });

    it('shows no Atlas before a build to those who may not build one', () => {
      mockDebateAtlasState = atlasState({ builds: [], build: null });
      renderSession('edge');
      const nav = screen.getByTestId('ce-session-results-view-nav');
      expect(
        within(nav)
          .getAllByRole('button')
          .map((button) => button.textContent.trim()),
      ).toEqual(['🧾Report', 'Raw Results']);
    });

    it('tells those who may build that the atlas is not built yet, in place of any view', async () => {
      mockDebateAtlasState = atlasState({ builds: [], build: null, canBuild: true });
      renderSession('edge');
      fireEvent.click(screen.getByRole('button', { name: 'Atlas' }));
      expect(await screen.findByTestId('ce-session-debate-atlas-empty')).toHaveTextContent(
        'Not built yet. Press Build atlas above to build it from the responses so far.',
      );
      expect(screen.queryByTestId('ce-session-debate-atlas')).not.toBeInTheDocument();
      expect(mockDebateMap).not.toHaveBeenCalled();
    });

    it('says nothing of a build before the first read comes back, nor when it fails', async () => {
      mockDebateAtlasState = atlasState({ builds: [], build: null, canBuild: true, loaded: false });
      renderSession('edge');
      fireEvent.click(screen.getByRole('button', { name: 'Atlas' }));
      expect(screen.getByRole('button', { name: 'Atlas' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByTestId('ce-session-debate-atlas-empty')).not.toBeInTheDocument();
      cleanup();
      mockDebateAtlasState = atlasState({ builds: [], build: null, canBuild: true, error: 'Atlases are unavailable.' });
      renderSession('edge');
      fireEvent.click(screen.getByRole('button', { name: 'Atlas' }));
      expect(screen.getByRole('button', { name: 'Atlas' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByTestId('ce-session-debate-atlas-empty')).not.toBeInTheDocument();
    });

    it('shows no build note beside the fixture atlas of a demo session', async () => {
      mockDebateAtlasState = atlasState({ builds: [], build: null, canBuild: true });
      renderSession('demo');
      fireEvent.click(await screen.findByRole('button', { name: /^Atlas$/i }));
      expect(screen.getByRole('button', { name: /^Atlas$/i })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByTestId('ce-session-debate-atlas-empty')).not.toBeInTheDocument();
    });

    it('says the first atlas is building while it builds, even while it checks back', async () => {
      mockDebateAtlasState = atlasState({ builds: [], build: null, canBuild: true, building: true, loading: true });
      renderSession('edge');
      fireEvent.click(screen.getByRole('button', { name: 'Atlas' }));
      expect(await screen.findByTestId('ce-session-debate-atlas-empty')).toHaveTextContent(/^Building atlas…$/);
    });

    it('offers Build atlas to those who may build and opens Atlas when it finishes', async () => {
      const startBuild = jest.fn(async () => true);
      mockDebateAtlasState = atlasState({ builds: [], build: null, canBuild: true, startBuild });
      const sessionRef = React.createRef();
      renderSession('edge', sessionRef);
      const button = screen.getByRole('button', { name: 'Build atlas' });
      expect(button).toBe(screen.getByTestId('ce-session-debate-atlas-build'));
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      fireEvent.click(button);
      await waitFor(() => expect(sessionRef.current.state.resultsViewMode).toBe('debateAtlas'));
      expect(startBuild).toHaveBeenCalledTimes(1);
    });

    it.each([
      [{ canBuild: false }, null, null],
      [{ canBuild: true, building: true }, 'Building atlas…', /^\s*Building the atlas · \d+s$/],
      [{ canBuild: true, activeSinceMs: 1 }, 'Building atlas…', /^\s*Building the atlas · \d+s$/],
      [{ canBuild: true, error: 'Needs at least 2 participants.' }, 'Build atlas', 'Needs at least 2 participants.'],
    ])('with %j shows button %s and status %s', (state, buttonText, statusText) => {
      mockDebateAtlasState = atlasState(state);
      renderSession('edge');
      const button = screen.queryByTestId('ce-session-debate-atlas-build');
      const status = screen.queryByTestId('ce-session-debate-atlas-status');
      if (!buttonText) {
        expect(button).not.toBeInTheDocument();
        expect(status).not.toBeInTheDocument();
        return;
      }
      expect(button).toHaveTextContent(buttonText);
      if (buttonText === 'Build atlas') expect(button).toBeEnabled();
      else expect(button).toBeDisabled();
      expect(status).toHaveTextContent(statusText);
    });

    it('times a running build from its start and offers the model and prompts the Worker gave', () => {
      mockDebateAtlasState = atlasState({
        canBuild: true,
        building: true,
        buildStartedAtMs: Date.now() - 65_000,
        nextBuild: { model: 'deep-model', prompts: { plan: 'Plan <Questions>', map: 'Map <Responses>' } },
      });
      renderSession('edge');
      const status = screen.getByTestId('ce-session-debate-atlas-status');
      expect(within(status).getByRole('status')).toHaveTextContent(/Building the atlas · 1:0[5-7]/);
      expect(status).toHaveTextContent('AI model: deep-model');
      fireEvent.click(within(status).getByRole('button', { name: /Show AI prompt/ }));
      expect(within(status).getByRole('region', { name: 'Planning prompt' })).toHaveTextContent('Plan <Questions>');
    });

    it('opens the atlas at the node an /atlas link asked for, and keeps the session URL', async () => {
      window.history.replaceState({}, '', '/session/edge?worker=https%3A%2F%2Fw.example&atlas=atlas_k1_00000001%3Ab1');
      mockDebateAtlasState = atlasState();
      const sessionRef = React.createRef();
      const props = buildProps();
      render(
        <MemoryRouter initialEntries={['/session/edge']}>
          <OnePageSession
            {...props}
            ref={sessionRef}
            slug="edge"
            sessionConfig={{ ...props.sessionConfig, slug: 'edge' }}
          />
        </MemoryRouter>,
      );
      expect(window.location.search).toBe('?worker=https%3A%2F%2Fw.example');
      await screen.findByTestId('ce-session-debate-atlas');
      expect(sessionRef.current.state).toMatchObject({
        showResults: true,
        resultsViewMode: 'debateAtlas',
        requestedAtlasNodeId: 'atlas_k1_00000001:b1',
      });
      const { requestedModalNodeId, onModalClose } = mockDebateMap.mock.calls.at(-1)[0];
      expect(requestedModalNodeId).toBe('atlas_k1_00000001:b1');
      act(() => onModalClose());
      expect(sessionRef.current.state.requestedAtlasNodeId).toBeNull();
      window.history.replaceState({}, '', '/');
    });
  });

  describe('built risk matrices', () => {
    const riskBuild = {
      id: 'risk_k1_00000001',
      builtAt: '2026-11-08T14:05:00.000Z',
      title: 'Salon risks',
      counts: { responses: 12, participants: 4, aiResponses: 12 },
      areas: [
        { name: 'Trust', subareas: ['Identity'] },
        { name: 'Labor', subareas: ['Jobs'] },
      ],
      notes: [
        {
          cell: 'Trust.Identity.Labor.Jobs',
          valence: 'risk',
          intensity: 6,
          comment: 'Weak identity checks invite hiring fraud.',
          participantCount: 2,
          questionIds: ['q1'],
        },
      ],
    };
    const riskState = (overrides = {}) => ({
      supported: true,
      builds: [riskBuild],
      build: riskBuild,
      canBuild: false,
      building: false,
      loading: false,
      loaded: true,
      activeSinceMs: null,
      error: '',
      startBuild: jest.fn(async () => true),
      selectBuild: jest.fn(),
      ...overrides,
    });
    const renderSession = (slug, sessionRef) => {
      const props = buildProps();
      render(
        <MemoryRouter initialEntries={[`/session/${slug}`]}>
          <OnePageSession {...props} ref={sessionRef} slug={slug} sessionConfig={{ ...props.sessionConfig, slug }} />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    };
    const viewButtons = () =>
      within(screen.getByTestId('ce-session-results-view-nav'))
        .getAllByRole('button')
        .filter((button) => button.hasAttribute('aria-pressed'))
        .map((button) => button.textContent.trim());
    const expectBuiltMatrix = async () => {
      const view = await screen.findByTestId('ce-session-risk-matrix');
      expect(within(view).getByRole('combobox', { name: 'Version' })).toBeVisible();
      expect(view).toHaveTextContent('12 responses · 4 participants');
      expect(mockRiskMatrix).toHaveBeenLastCalledWith(
        expect.objectContaining({ initialComments: riskBuild.notes, readOnly: true, commentEyebrow: 'AI note' }),
      );
    };

    it('shows the built risk matrix as Risk Matrix', async () => {
      mockRiskMatrixState = riskState();
      renderSession('edge');
      expect(viewButtons()).toEqual(['🧾Report', '⚠️Risk Matrix']);
      fireEvent.click(screen.getByRole('button', { name: 'Risk Matrix' }));
      await expectBuiltMatrix();
      expect(screen.queryByTestId('polis-report')).not.toBeInTheDocument();
    });

    it("shows a built risk matrix in place of the demo's", async () => {
      mockRiskMatrixState = riskState();
      renderSession('demo');
      fireEvent.click(await screen.findByRole('button', { name: /^Risk Matrix$/i }));
      await expectBuiltMatrix();
      expect(mockRiskMatrix.mock.calls.every(([props]) => typeof props.onOpenAtlasNode !== 'function')).toBe(true);
    });

    it('opens the atlas topic a note leads to, as an atlas link does', async () => {
      const atlasBuild = {
        id: 'atlas_k2_00000002',
        builtAt: '2026-11-08T15:00:00.000Z',
        branches: [{ id: 'b1', label: 'Work', topics: [{ id: 't1', label: 'Hiring', questions: [{ id: 'q1' }] }] }],
      };
      mockDebateAtlasState = riskState({ builds: [atlasBuild], build: atlasBuild });
      mockRiskMatrixState = riskState();
      const sessionRef = React.createRef();
      renderSession('edge', sessionRef);
      fireEvent.click(screen.getByRole('button', { name: 'Risk Matrix' }));
      await expectBuiltMatrix();
      expect(mockRiskMatrix.mock.calls.at(-1)[0].atlasTopics).toEqual([
        { nodeId: 'atlas_k2_00000002:t1', label: 'Hiring', questionIds: ['q1'] },
      ]);

      fireEvent.click(screen.getByTestId('risk-matrix-open-atlas-node'));
      await screen.findByTestId('ce-session-debate-atlas');
      expect(sessionRef.current.state).toMatchObject({
        resultsViewMode: 'debateAtlas',
        requestedAtlasNodeId: '0x4110000000000000000000000000000000000000000000000000000000000000',
      });
    });

    it('shows only the built risk matrix beside an AI Views build', async () => {
      jest.spyOn(OnePageSession.prototype, 'loadGeneratedResultsArtifact').mockImplementation(() => Promise.resolve());
      mockRiskMatrixState = riskState();
      const sessionRef = React.createRef();
      render(<OnePageSession {...buildProps()} ref={sessionRef} />);
      act(() => {
        sessionRef.current.setState({
          showResults: true,
          resultsViewMode: 'riskMatrix',
          generatedResultsAnalysis: {
            adminAuthorized: false,
            viewerAuthorized: true,
            artifact: { ok: true },
            status: 'ready',
            statusLabel: '',
            viewOptions: [
              { key: 'circles', label: 'Circles' },
              { key: 'riskMatrix', label: 'Risk Matrix' },
            ],
          },
        });
      });
      expect(viewButtons()).toEqual(['🧾Report', '⚠️Risk Matrix']);
      await expectBuiltMatrix();
    });

    it('tells those who may build that the risk matrix is not built yet', async () => {
      mockRiskMatrixState = riskState({ builds: [], build: null, canBuild: true });
      renderSession('edge');
      fireEvent.click(screen.getByRole('button', { name: 'Risk Matrix', exact: true }));
      expect(await screen.findByTestId('ce-session-risk-matrix-empty')).toHaveTextContent(
        'Not built yet. Press Build risk matrix above to build it from the responses so far.',
      );
      expect(mockRiskMatrix).not.toHaveBeenCalled();
    });

    it('offers Build risk matrix beside Build atlas and opens Risk Matrix when it finishes', async () => {
      const startBuild = jest.fn(async () => true);
      mockRiskMatrixState = riskState({ builds: [], build: null, canBuild: true, startBuild });
      mockDebateAtlasState = { ...riskState({ builds: [], build: null, canBuild: true }) };
      const sessionRef = React.createRef();
      renderSession('edge', sessionRef);
      const button = screen.getByRole('button', { name: 'Build risk matrix' });
      expect(button).toBe(screen.getByTestId('ce-session-risk-matrix-build'));
      expect(screen.getByTestId('ce-session-debate-atlas-build')).toBeEnabled();
      fireEvent.click(button);
      await waitFor(() => expect(sessionRef.current.state.resultsViewMode).toBe('riskMatrix'));
      expect(startBuild).toHaveBeenCalledTimes(1);
      expect(mockDebateAtlasState.startBuild).not.toHaveBeenCalled();
    });

    it("times its own running build and offers that build's prompt", () => {
      mockRiskMatrixState = riskState({
        canBuild: true,
        building: true,
        buildStartedAtMs: Date.now() - 65_000,
        nextBuild: { model: 'deep-model', prompts: { build: 'Build <Responses>' } },
      });
      renderSession('edge');
      expect(screen.getByTestId('ce-session-risk-matrix-build')).toHaveTextContent('Building risk matrix…');
      expect(screen.getByTestId('ce-session-risk-matrix-build')).toBeDisabled();
      expect(screen.queryByTestId('ce-session-debate-atlas-status')).not.toBeInTheDocument();
      const status = screen.getByTestId('ce-session-risk-matrix-status');
      expect(within(status).getByRole('status')).toHaveTextContent(/Building the risk matrix · 1:0[5-7]/);
      fireEvent.click(within(status).getByRole('button', { name: /Show AI prompt/ }));
      expect(within(status).getByRole('region', { name: 'Building prompt' })).toHaveTextContent('Build <Responses>');
    });
  });

  describe('context files and links', () => {
    afterEach(() => {
      mockContextSources.current = null;
    });
    const file = {
      id: 'file-1',
      kind: 'file',
      title: 'deck.pdf',
      url: '',
      mime: 'application/pdf',
      size: 1,
      createdAt: '2026-10-31T10:00:00.000Z',
      adminsOnly: true,
      lockedGroupIds: [],
      fetchedAt: '',
      reading: null,
    };
    const link = {
      ...file,
      id: 'link-1',
      kind: 'link',
      title: 'Essay',
      url: 'https://example.org/essay',
      adminsOnly: false,
    };
    const renderSession = async (sources, isAdmin, overrides = {}) => {
      mockContextSources.current = { ...emptyContextSources(), supported: true, isAdmin, sources };
      const props = { ...buildProps(), ...overrides };
      const view = render(
        <MemoryRouter initialEntries={['/session/edge']}>
          <OnePageSession {...props} slug="edge" />
        </MemoryRouter>,
      );
      expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
      return view;
    };

    it('keeps the Context section from participants while there is no context', async () => {
      await renderSession([], false);
      expect(screen.queryByTestId('ce-demo-documents-section')).not.toBeInTheDocument();
    });

    it('shows participants the files and links they may read, without admin controls', async () => {
      await renderSession([file, link], false);
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      const list = screen.getByTestId('ce-session-context-sources');
      expect(within(list).getByRole('link', { name: /Essay/ })).toHaveAttribute('href', 'https://example.org/essay');
      // A file's name opens it in the viewer, which links to its own page.
      expect(within(list).getByRole('button', { name: 'deck' })).toBeInTheDocument();
      expect(within(list).getByRole('button', { name: 'Preview deck' })).toHaveAttribute('aria-expanded', 'false');
      expect(within(list).queryByText('Admins only')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ce-session-context-manage')).not.toBeInTheDocument();
    });

    it('gives admins the Context section with its controls, even before the first item', async () => {
      await renderSession([], true);
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      // Add sits in the section's header, beside its title, as in the Tool Explorer.
      const header = screen.getByTestId('ce-demo-documents-toggle').parentElement;
      expect(header).toContainElement(await screen.findByRole('button', { name: 'Add' }));
      expect(screen.getByTestId('ce-session-context-manage')).toContainElement(
        screen.getByTestId('mock-context-sources-panel'),
      );
      expect(screen.queryByTestId('ce-session-context-sources')).not.toBeInTheDocument();
    });

    const sessionAgent = {
      audiences: [
        { who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] }, answers: 'general' },
      ],
    };
    const withSessionAgent = (overrides = {}) => ({
      sessionConfig: { ...buildProps().sessionConfig, sessionAgent },
      ...overrides,
    });

    it('lets anyone signed in ask the Session Agent once an admin turns it on', async () => {
      mockSessionAgentStatus.mockResolvedValue({ on: true, answers: 'general', audience: 0, optedOut: false });
      // A participant with nothing to read still gets the Context section, for the Session Agent.
      await renderSession([], false, withSessionAgent({ account: '0xabc', loginComplete: true }));
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      fireEvent.click(screen.getByTestId('ce-session-agent-open'));
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByText('Access: General responses')).toBeInTheDocument();
      expect(mockSessionAgentStatus).toHaveBeenCalledWith({
        sessionSlug: 'edge',
        sessionConfig: expect.objectContaining({ sessionAgent }),
        account: '0xabc',
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('closes the Session Agent when its person switches account or signs out', async () => {
      mockSessionAgentStatus.mockResolvedValue({ on: true, answers: 'general', audience: 0, optedOut: false });
      const signedIn = withSessionAgent({ account: '0xabc', loginComplete: true });
      const view = await renderSession([], false, signedIn);
      const show = (overrides) =>
        view.rerender(
          <MemoryRouter initialEntries={['/session/edge']}>
            <OnePageSession {...buildProps()} {...overrides} slug="edge" />
          </MemoryRouter>,
        );
      const open = async () => {
        fireEvent.click(screen.getByTestId('ce-session-agent-open'));
        await screen.findByRole('dialog', { name: 'Session Agent' });
      };
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      await open();
      // Another account never sees the last one's answer.
      show({ ...signedIn, account: '0xdef' });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await open();
      // Signing out closes it, and signing back in doesn't open it again.
      show({ ...signedIn, loginComplete: false });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const checks = mockSessionAgentStatus.mock.calls.length;
      show(signedIn);
      expect(await screen.findByTestId('ce-session-agent-open')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      // Only the Context section's own "Session Agent may use my answers and files" reads their choice again.
      expect(await screen.findByTestId('ce-session-agent-use-option')).toBeInTheDocument();
      expect(mockSessionAgentStatus).toHaveBeenCalledTimes(checks + 1);
    });

    it('opens the Session Agent from the robot by the title, with the Context section closed', async () => {
      mockSessionAgentStatus.mockResolvedValue({ on: true, answers: 'general', audience: 0, optedOut: false });
      await renderSession([], false, withSessionAgent({ account: '0xabc', loginComplete: true }));
      const robot = screen.getByRole('button', { name: 'Open the Session Agent' });
      expect(robot).toBe(screen.getByTestId('ce-session-agent-notice-page'));
      fireEvent.click(robot);
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByText('Access: General responses')).toBeInTheDocument();
      // How it works is still a link away, behind the "?" by the dialog's title.
      fireEvent.click(within(dialog).getByRole('button', { name: 'About the Session Agent' }));
      expect(await within(dialog).findByRole('link', { name: 'How the Session Agent works' })).toHaveAttribute(
        'href',
        expect.stringMatching(/README\.md#session-agent$/),
      );
      // The Context section's own button stays.
      expect(screen.queryByTestId('ce-session-agent-open')).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      expect(screen.getByTestId('ce-session-agent-open')).toBeInTheDocument();
    });

    it('says by the title that the Session Agent is on, even to someone signed out', async () => {
      await renderSession([file, link], false, withSessionAgent());
      // Signed out, this session still lets them ask, so the robot opens it.
      expect(screen.getByRole('button', { name: 'Open the Session Agent' })).toBeInTheDocument();
      // Behind the icon, not on the page: who is shown what a person gives.
      const notice = screen.getByTestId('ce-session-agent-notice-page');
      // What it says follows the session's own results setting. This session names none, so only
      // its organisers are claimed.
      expect(notice).toHaveAccessibleDescription(
        'The Session Agent may draw on your answers and the files you add when it responds to others, never naming you. ' +
          'They are available with your account address to this session’s organisers, and may be exported; ' +
          'a summary without names or addresses may be published.',
      );
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      expect(screen.getByTestId('ce-session-context-sources')).toBeInTheDocument();
      // Nothing is asked of the Worker until the dialog is opened.
      expect(mockSessionAgentStatus).not.toHaveBeenCalled();
    });

    it('says by the title who is shown a person’s answers, by the session’s results setting', async () => {
      const base = buildProps().sessionConfig;
      const withVisibility = (visibility) => ({
        sessionConfig: {
          ...base,
          sessionAgent,
          sessionModeProfile: {
            ...base.sessionModeProfile,
            results: { ...base.sessionModeProfile?.results, visibility },
          },
        },
      });
      // A members-only session: its signed-in members read every answer.
      await renderSession([file, link], false, withVisibility('session_member_full'));
      expect(screen.getByTestId('ce-session-agent-notice-page')).toHaveAccessibleDescription(
        expect.stringContaining(
          'They are available with your account address to this session’s organisers and its signed-in members, and may be exported;',
        ),
      );
    });

    it('says by the title that anyone with the link is shown answers, where the session shows them to everyone', async () => {
      const base = buildProps().sessionConfig;
      await renderSession([file, link], false, {
        sessionConfig: {
          ...base,
          sessionAgent,
          sessionModeProfile: {
            ...base.sessionModeProfile,
            results: { ...base.sessionModeProfile?.results, visibility: 'public_full_if_storage_public' },
          },
        },
      });
      expect(screen.getByTestId('ce-session-agent-notice-page')).toHaveAccessibleDescription(
        expect.stringContaining(
          'They are available with your account address to anyone with this session’s link, and may be exported;',
        ),
      );
    });

    it('offers the Session Agent to someone signed out unless the admins turned that off', async () => {
      mockSessionAgentStatus.mockResolvedValue({
        on: true,
        answers: 'general',
        audience: 0,
        optedOut: false,
        signedOut: true,
      });
      await renderSession([], false, withSessionAgent());
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      fireEvent.click(screen.getByTestId('ce-session-agent-open'));
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByText('Access: General responses')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'About the Session Agent' })).toHaveAccessibleDescription(
        /Not signed in, you get General responses\./,
      );
      // Asked with no account: the request goes without a sign-in.
      expect(mockSessionAgentStatus).toHaveBeenCalledWith(
        expect.objectContaining({ sessionSlug: 'edge', account: '' }),
      );
    });

    it('shows the Session Agent to someone signed out who must sign in to ask, and asks them to', async () => {
      mockSessionAgentStatus.mockResolvedValue({ on: true, answers: null, audience: null, signedOut: true });
      await renderSession([file, link], false, {
        sessionConfig: { ...buildProps().sessionConfig, sessionAgent: { ...sessionAgent, anyoneCanAsk: false } },
      });
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      expect(screen.getByRole('button', { name: 'Open the Session Agent' })).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('ce-session-agent-open'));
      const dialog = await screen.findByRole('dialog', { name: 'Session Agent' });
      expect(await within(dialog).findByText('Sign in to ask the Session Agent.')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Log in' })).toBeInTheDocument();
      expect(within(dialog).queryByLabelText('Your question')).not.toBeInTheDocument();
    });

    it('reads the session’s own note on where its data goes after the notice, as plain text', async () => {
      const dataNote = 'Part of a study funded by two institutes. https://example.org/study';
      await renderSession([file, link], false, {
        sessionConfig: { ...buildProps().sessionConfig, sessionAgent, interviewMode: { dataNote } },
      });
      const notice = screen.getByTestId('ce-session-agent-notice-page');
      expect(notice).toHaveAccessibleDescription(
        'The Session Agent may draw on your answers and the files you add when it responds to others, never naming you. ' +
          'They are available with your account address to this session’s organisers, and may be exported; ' +
          `a summary without names or addresses may be published. ${dataNote}`,
      );
      // Its link is offered where it can be selected, not inside a description no one can reach.
      expect(document.querySelector('a[href="https://example.org/study"]')).toBeNull();
    });

    it('shows no Session Agent while it is off, even to admins', async () => {
      await renderSession([], true, { account: '0xabc', loginComplete: true });
      fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
      expect(screen.getByTestId('ce-session-context-manage')).toBeInTheDocument();
      expect(screen.queryByTestId('ce-session-agent-open')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ce-session-agent-notice-page')).not.toBeInTheDocument();
    });
  });

  it('does not render an empty session context section', async () => {
    const props = buildProps();

    render(
      <MemoryRouter initialEntries={['/session/edge']}>
        <OnePageSession
          {...props}
          slug="edge"
          sessionConfig={{
            ...props.sessionConfig,
            sessionContext: {
              title: 'Context',
              paragraphs: ['   '],
              links: [{ label: 'Unsupported', url: 'http://example.org/source' }],
            },
          }}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-session-context')).not.toBeInTheDocument();
  });

  it('renders the Raw Results action only while results are expanded and styles it like the other demo mode buttons', async () => {
    render(<OnePageSession {...buildProps()} />);

    expect(screen.queryByRole('button', { name: /Raw Results/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Raw Results/i })).toBeInTheDocument();
    });

    const rawResultsButton = screen.getByRole('button', { name: /Raw Results/i });
    const resultsActionStrip = rawResultsButton.parentElement;
    expect(rawResultsButton).toHaveClass(styles.sectionHeaderViewModeButton);
    expect(rawResultsButton).not.toHaveClass(styles.sectionHeaderActionButton);
    expect(resultsActionStrip).toHaveClass(styles.resultsModeActions);
    expect(resultsActionStrip.parentElement).toHaveClass(styles.resultsModeActionsScroller);
    expect(screen.getByTestId('polis-report')).toBeInTheDocument();
  });

  it('keeps selected results mode button glow inside a contained scroller gutter', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const tabletResultsBlock = extractMediaBlock(
      scss,
      '@media only screen and (max-width: 1024px)',
      '.resultsModeActionsScroller',
    );

    expect(scss).toMatch(/\.resultsModeActionsScroller\s*{[\s\S]*?padding-block:\s*6px;[\s\S]*?margin-block:\s*-6px;/);
    expect(tabletResultsBlock).toContain('.resultsModeActionsScroller');
    expect(tabletResultsBlock).toContain('max-width: 100%;');
    expect(tabletResultsBlock).toContain('overflow-x: auto;');
    expect(tabletResultsBlock).toContain('overflow-y: hidden;');
    expect(tabletResultsBlock).toContain('padding: 6px 10px;');
  });

  it('renders the shared risk matrix view in embedded mode for demo results', async () => {
    const props = buildProps();

    render(
      <MemoryRouter initialEntries={['/session/demo']}>
        <OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Risk Matrix/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Risk Matrix/i }));

    await waitFor(() => {
      expect(screen.getByTestId('risk-matrix-view')).toBeInTheDocument();
    });

    const riskMatrixCalls = mockRiskMatrix.mock.calls.map((args) => args[0]).filter(Boolean);
    expect(riskMatrixCalls.length).toBeGreaterThan(0);
    expect(riskMatrixCalls[riskMatrixCalls.length - 1]).toMatchObject({
      embedded: true,
      onOpenAtlasNode: expect.any(Function),
      onRestoreApplied: expect.any(Function),
    });
  });

  it.each([false, true])(
    'opens linked atlas nodes from the embedded risk matrix and returns to risk matrix when the atlas modal closes (built atlas: %s)',
    async (withBuiltAtlas) => {
      if (withBuiltAtlas) {
        // The links name demo atlas nodes, so the demo atlas opens for them even beside a built one.
        const builtAtlas = { id: 'atlas_k1_00000001', builtAt: '2026-11-08T14:05:00.000Z', branches: [] };
        mockDebateAtlasState = {
          supported: true,
          builds: [builtAtlas],
          build: builtAtlas,
          canBuild: false,
          building: false,
          loading: false,
          activeSinceMs: null,
          error: '',
          startBuild: async () => false,
          selectBuild: () => {},
        };
      }
      const props = buildProps();

      render(
        <MemoryRouter initialEntries={['/session/demo']}>
          <OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />
        </MemoryRouter>,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Risk Matrix/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Risk Matrix/i }));

      await waitFor(() => {
        expect(screen.getByTestId('risk-matrix-view')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('risk-matrix-open-atlas-node'));

      await waitFor(() => {
        expect(screen.getByTestId('ai-policy-atlas')).toBeInTheDocument();
      });

      const atlasCalls = mockDebateMap.mock.calls.map((args) => args[0]).filter(Boolean);
      expect(atlasCalls[atlasCalls.length - 1]).toMatchObject({
        embedded: true,
        requestedModalNodeId: '0x4110000000000000000000000000000000000000000000000000000000000000',
      });
      expect(screen.queryByTestId('ce-session-debate-atlas')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Close Atlas Modal' }));

      await waitFor(() => {
        expect(screen.getByTestId('risk-matrix-view')).toBeInTheDocument();
      });

      const riskMatrixCalls = mockRiskMatrix.mock.calls.map((args) => args[0]).filter(Boolean);
      expect(
        riskMatrixCalls.some(
          (props) =>
            props?.restoreState?.modal === true &&
            props?.restoreState?.selectedCellId === 'Capabilities_vs_Labor' &&
            props?.restoreState?.comment === 'Return here after checking the atlas node.',
        ),
      ).toBe(true);
      expect(screen.queryByTestId('ai-policy-atlas')).not.toBeInTheDocument();
    },
  );

  it('restores the one-page session view after closing an atlas node opened from Context', async () => {
    const props = buildProps();

    render(
      <MemoryRouter initialEntries={['/session/demo']}>
        <OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-demo-documents-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Tweets' }));

    const atlasIssueButtons = await screen.findAllByRole('button', { name: 'Exponential Progress Debate' });
    fireEvent.click(atlasIssueButtons[0]);

    await waitFor(() => {
      expect(screen.getByTestId('ai-policy-atlas')).toBeInTheDocument();
    });

    const atlasCalls = mockDebateMap.mock.calls.map((args) => args[0]).filter(Boolean);
    expect(atlasCalls[atlasCalls.length - 1]).toMatchObject({
      embedded: true,
      requestedModalNodeId: '0x2110000000000000000000000000000000000000000000000000000000000000',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close Atlas Modal' }));

    await waitFor(() => {
      expect(screen.queryByTestId('ai-policy-atlas')).not.toBeInTheDocument();
    });

    expect(screen.getAllByRole('button', { name: 'Exponential Progress Debate' }).length).toBeGreaterThan(0);
  });

  it('shows the Breakdown results mode for configured demo sessions', async () => {
    const baseProps = buildProps();

    const nonDemoView = render(<OnePageSession {...baseProps} />);
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /^Breakdown$/i })).not.toBeInTheDocument();

    nonDemoView.unmount();
    jest.clearAllMocks();

    render(
      <OnePageSession {...baseProps} slug="demo-1" sessionConfig={{ ...baseProps.sessionConfig, slug: 'demo-1' }} />,
    );
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Breakdown$/i })).toBeInTheDocument();
    });
  });

  it('hides Breakdown for demo-2 and falls back to Report when a stale analysis mode carries over', async () => {
    const props = buildProps();
    const view = render(
      <OnePageSession {...props} slug="demo-sh" sessionConfig={{ ...props.sessionConfig, slug: 'demo-sh' }} />,
    );
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    fireEvent.click(await screen.findByRole('button', { name: /^Breakdown$/i }));
    expect(await screen.findByTestId('demo-analysis-workspace-view')).toBeInTheDocument();

    view.rerender(
      <OnePageSession {...props} slug="demo-2" sessionConfig={{ ...props.sessionConfig, slug: 'demo-2' }} />,
    );

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Breakdown$/i })).not.toBeInTheDocument();
      expect(screen.queryByTestId('demo-analysis-workspace-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /^Report$/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('uses a report-style icon for the polis results mode switcher', async () => {
    const baseProps = buildProps();

    render(<OnePageSession {...baseProps} slug="demo" sessionConfig={{ ...baseProps.sessionConfig, slug: 'demo' }} />);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    const reportButton = await screen.findByRole('button', { name: /Report/i });
    expect(reportButton).toHaveTextContent('🧾');
    expect(reportButton).not.toHaveTextContent('🐝');
  });

  it('orders Atlas ahead of Breakdown in the demo results mode switcher', async () => {
    const props = buildProps();

    render(<OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    const reportButton = await screen.findByRole('button', { name: /^Report$/i });
    const debateMapButton = screen.getByRole('button', { name: /^Atlas$/i });
    const breakdownButton = screen.getByRole('button', { name: /^Breakdown$/i });
    const riskMatrixButton = screen.getByRole('button', { name: /^Risk Matrix$/i });

    expect(reportButton).toHaveAttribute('aria-pressed', 'true');
    expect(reportButton.compareDocumentPosition(debateMapButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(debateMapButton.compareDocumentPosition(breakdownButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(breakdownButton.compareDocumentPosition(riskMatrixButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders the demo analysis workspace when the Breakdown mode is selected', async () => {
    const props = buildProps();

    render(<OnePageSession {...props} slug="demo" sessionConfig={{ ...props.sessionConfig, slug: 'demo' }} />);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Breakdown$/i })).toBeInTheDocument();
    });

    const resultsNav = screen.getByTestId('ce-session-results-view-nav');
    expect(
      within(resultsNav)
        .getAllByRole('button')
        .slice(0, 4)
        .map((button) => button.getAttribute('title') || button.textContent?.trim()),
    ).toEqual(['Report', 'Atlas', 'Breakdown', 'Risk Matrix']);

    const polisButton = screen.getByRole('button', { name: /^Report$/i });
    const analysisButton = screen.getByRole('button', { name: /^Breakdown$/i });

    expect(polisButton).toHaveAttribute('aria-pressed', 'true');
    expect(analysisButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(analysisButton);

    await waitFor(() => {
      expect(screen.getByTestId('demo-analysis-workspace-view')).toBeInTheDocument();
    });

    expect(analysisButton).toHaveAttribute('aria-pressed', 'true');
    expect(analysisButton).toHaveClass(styles.sectionHeaderViewModeButtonActive);
    expect(polisButton).toHaveAttribute('aria-pressed', 'false');
    expect(mockDemoAnalysisWorkspace).toHaveBeenLastCalledWith(expect.objectContaining({ sessionSlug: 'demo' }));
  });

  it('kicks off a slug-scoped light SBT universe scan on mount and session switches', async () => {
    const ensureLightSbtUniverse = jest.fn().mockResolvedValue(undefined);
    const props = buildProps();
    const registryProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    const priorUrl = window.location.href;

    try {
      window.history.replaceState({}, '', '/session/demo');
      const { rerender } = render(
        <OnePageSession
          {...props}
          slug="demo"
          sessionConfig={{ ...props.sessionConfig, slug: 'demo', sessionModeProfile: registryProfile }}
          ensureLightSbtUniverse={ensureLightSbtUniverse}
        />,
      );

      await waitFor(() => {
        expect(ensureLightSbtUniverse).toHaveBeenNthCalledWith(1, ['demo'], {
          forceScopeSlug: 'demo',
        });
      });

      window.history.replaceState({}, '', '/session/edge');
      rerender(
        <OnePageSession
          {...props}
          slug="edge"
          sessionConfig={{ ...props.sessionConfig, slug: 'edge', sessionModeProfile: registryProfile }}
          ensureLightSbtUniverse={ensureLightSbtUniverse}
        />,
      );

      await waitFor(() => {
        expect(ensureLightSbtUniverse).toHaveBeenNthCalledWith(2, ['edge'], {
          forceScopeSlug: 'edge',
        });
      });
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('never starts SBT discovery for a pure Worker session with a legacy chain id', async () => {
    const ensureLightSbtUniverse = jest.fn().mockResolvedValue(undefined);
    const props = buildProps();
    const workerProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);

    render(
      <OnePageSession
        {...props}
        slug="demo-sh"
        sessionConfig={{
          ...props.sessionConfig,
          slug: 'demo-sh',
          networkChainId: 11155420,
          sessionModeProfile: workerProfile,
        }}
        ensureLightSbtUniverse={ensureLightSbtUniverse}
      />,
    );

    await act(async () => Promise.resolve());
    expect(ensureLightSbtUniverse).not.toHaveBeenCalled();
  });

  it('clears pending auto-open results timer on unmount before it fires', async () => {
    jest.useFakeTimers();
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const priorUrl = window.location.href;

    try {
      const { unmount } = render(<OnePageSession {...buildProps()} />);

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      fireEvent.click(screen.getByRole('button', { name: /Raw Results/i }));

      unmount();

      expect(() => {
        act(() => {
          jest.runOnlyPendingTimers();
        });
      }).not.toThrow();
      expect(consoleErrorSpy).not.toHaveBeenCalled();
      expect(consoleWarnSpy).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('does not build aggregator while results are collapsed', () => {
    jest.useFakeTimers();
    const peekSpy = jest
      .spyOn(cacheScripts, 'peekCacheSync')
      .mockImplementation((namespace) => (namespace === 'questionsCache' ? { 84532: { questionResponses: {} } } : {}));
    const props = buildProps();
    const { rerender } = render(<OnePageSession {...props} isQuestionCacheReady={true} />);
    const getQuestionsPeekCalls = () => peekSpy.mock.calls.filter((args) => args[0] === 'questionsCache').length;

    expect(getQuestionsPeekCalls()).toBe(0);

    rerender(
      <OnePageSession
        {...props}
        isQuestionCacheReady={true}
        questionResponsesNonce={props.questionResponsesNonce + 1}
      />,
    );
    jest.advanceTimersByTime(150);

    expect(getQuestionsPeekCalls()).toBe(0);
  });

  it('builds aggregator when results open and when nonce changes while open', () => {
    jest.useFakeTimers();
    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('active');
    const peekSpy = jest
      .spyOn(cacheScripts, 'peekCacheSync')
      .mockImplementation((namespace) => (namespace === 'questionsCache' ? { 84532: { questionResponses: {} } } : {}));
    const props = buildProps();
    props.sessionConfig.sessionModeProfile = cloneSessionModePreset(
      SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED,
    );
    const { rerender } = render(<OnePageSession {...props} isQuestionCacheReady={true} />);
    const getQuestionsPeekCalls = () => peekSpy.mock.calls.filter((args) => args[0] === 'questionsCache').length;

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(1);

    rerender(
      <OnePageSession
        {...props}
        isQuestionCacheReady={true}
        questionResponsesNonce={props.questionResponsesNonce + 1}
      />,
    );
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(2);
  });

  it.each([true, false])(
    'renders actual Worker cache answers in the report (include binary: %s)',
    async (includeBinary) => {
      mockRenderRealPolisReport = true;
      const config = {
        ...buildProps().sessionConfig,
        sessionId: `0x${'4'.repeat(32)}`,
        corsWorkerUrl: 'https://synthetic-results.example.test',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        storageProfile: {
          backend: 'cloudflare',
          resources: { questions: 'active', responses: 'active', surveys: 'active' },
        },
      };
      const questionList = [
        ...(includeBinary ? [{ id: 'binary', type: 'binary', prompt: 'Binary prompt', value: 'Agree' }] : []),
        { id: 'written', type: 'freeform', prompt: 'Written prompt', value: 'Synthetic written response' },
        { id: 'rating', type: 'rating', prompt: 'Rating prompt', scale: { min: 0, max: 100 }, value: 75 },
        {
          id: 'single',
          type: 'multichoice',
          prompt: 'Single prompt',
          options: ['First', 'Second'],
          singleSelect: true,
          value: ['First'],
        },
        {
          id: 'multi',
          type: 'multichoice',
          prompt: 'Multiple prompt',
          options: ['First', 'Second'],
          value: ['First', 'Second'],
        },
        {
          id: 'quadratic',
          type: 'quadratic',
          prompt: 'Allocation prompt',
          options: ['Garden', 'Bus'],
          voiceCredits: 25,
          value: [3, -4],
        },
      ];
      // A full mixed bank matches the released 42-question / 27-binary shape,
      // using synthetic prompts and answers rather than production submissions.
      if (includeBinary) {
        const extraCounts = { binary: 26, written: 4, rating: 3, single: 1, multi: 1, quadratic: 1 };
        questionList.push(
          ...questionList.flatMap((question) =>
            Array.from({ length: extraCounts[question.id] }, (_, index) => ({
              ...question,
              id: `${question.id}-extra-${index}`,
              prompt: `${question.prompt} ${index + 2}`,
            })),
          ),
        );
      }
      const binaryCount = includeBinary ? 27 : 0;
      const questions = Object.fromEntries(
        questionList.map(({ value, ...question }) => [question.id, { ...question, sessionSlug: 'edge' }]),
      );
      const questionResponses = Object.fromEntries(
        questionList.map((question) => [
          question.id,
          {
            participant: {
              type: question.type,
              sessionSlug: 'edge',
              answer: { value: question.value, encrypted: false },
            },
          },
        ]),
      );
      const cache = {
        worker: withWorkerCanonicalCacheIdentity(
          { questions, questionResponses },
          resolveWorkerCanonicalCacheIdentity({ sessionConfig: config, sessionSlug: 'edge' }),
        ),
      };
      jest
        .spyOn(cacheScripts, 'peekCacheSync')
        .mockImplementation((namespace) => (namespace === 'questionsCache' ? cache : {}));
      jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('active');
      render(
        <OnePageSession
          {...buildProps()}
          sessionConfig={config}
          slug="edge"
          isQuestionCacheReady={true}
          isResponsesCacheReady={true}
        />,
      );
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      expect(await screen.findByText('Synthetic written response')).toBeInTheDocument();
      expect(screen.getByText('Rating prompt')).toBeInTheDocument();
      expect(screen.getByText('Allocation prompt')).toBeInTheDocument();
      expect(screen.getAllByText('−4').length).toBeGreaterThan(0);
      expect(screen.getByRole('region', { name: 'Ratings' })).toHaveTextContent('75');
      expect(screen.getByRole('region', { name: 'Multiple choice' })).toHaveTextContent('First');
      expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
      expect(screen.getAllByText(`${questionList.length} (${binaryCount} Binary)`)).toHaveLength(2);
      const expectedStats = {
        Participants: includeBinary ? '1' : '1 (0 Binary)',
        Questions: `${questionList.length} (${binaryCount} Binary)`,
        Responses: `${questionList.length} (${binaryCount} Binary)`,
        'Responses/Participant Avg': `${questionList.length.toFixed(2)} (${binaryCount.toFixed(2)} Binary)`,
      };
      Object.entries(expectedStats).forEach(([label, expected]) => {
        const stat = screen.getByText(
          (_, node) => node?.classList.contains('statLabel') && node.firstChild?.textContent.trim() === label,
        ).parentElement;
        expect(stat.querySelector('.statValue').textContent).toBe(expected);
      });
    },
  );

  it('rejects results cached for a different Worker identity under the same slug', () => {
    const buildWorkerConfig = (sessionId, corsWorkerUrl) => ({
      ...buildProps().sessionConfig,
      slug: 'edge',
      sessionId,
      corsWorkerUrl,
      networkChainId: null,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: {
          questions: 'active',
          surveys: 'active',
        },
      },
    });
    const workerAConfig = buildWorkerConfig(`0x${'1'.repeat(32)}`, 'https://worker-a-results.example.test');
    const workerBConfig = buildWorkerConfig(`0x${'2'.repeat(32)}`, 'https://worker-b-results.example.test');
    const workerAIdentity = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: workerAConfig,
      sessionSlug: 'edge',
    });
    const workerBIdentity = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: workerBConfig,
      sessionSlug: 'edge',
    });
    const peekSpy = jest.spyOn(cacheScripts, 'peekCacheSync').mockReturnValue({
      worker: withWorkerCanonicalCacheIdentity(
        {
          questions: {
            'question-a': {
              id: 'question-a',
              prompt: 'Worker A only',
              sessionSlug: 'edge',
            },
          },
          questionResponses: {
            'question-a': {
              '0xresponder': {
                type: 'binary',
                answer: { value: 'yes' },
                sessionSlug: 'edge',
              },
            },
          },
        },
        workerAIdentity,
      ),
    });
    const subject = createSubject({
      slug: 'edge',
      sessionConfig: workerBConfig,
      isQuestionCacheReady: true,
    });
    subject.state = {
      ...subject.state,
      showResults: true,
      aggregatorData: {
        'question-a': [{ questionId: 'question-a', responder: '0xresponder', response: 'Worker A only' }],
      },
    };
    subject._aggregatorDataSig = '1:1:worker-a';

    const workerASignature = subject.buildAggregatorInputSignature(
      { ...subject.props, sessionConfig: workerAConfig },
      subject.state,
    );
    const workerBSignature = subject.buildAggregatorInputSignature(subject.props, subject.state);
    subject.buildAggregator();

    expect(workerBSignature).not.toBe(workerASignature);
    expect(subject.state.aggregatorData).toEqual({});
    expect(subject._aggregatorSourceSigKey).toContain('worker-identity-mismatch');

    peekSpy.mockReturnValue({
      worker: withWorkerCanonicalCacheIdentity(
        {
          questions: {
            'question-b': {
              id: 'question-b',
              prompt: 'Worker B only',
              sessionSlug: 'edge',
            },
          },
          questionResponses: {
            'question-b': {
              '0xresponder': {
                type: 'binary',
                answer: { value: 'yes' },
                sessionSlug: 'edge',
              },
            },
          },
        },
        workerBIdentity,
      ),
    });
    subject.buildAggregator();

    expect(subject.state.aggregatorData).toEqual({
      'question-b': [
        expect.objectContaining({
          questionId: 'question-b',
          responder: '0xresponder',
        }),
      ],
    });
  });

  it('does not amplify results cache reads across repeated results toggles', () => {
    jest.useFakeTimers();
    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('active');
    const peekSpy = jest
      .spyOn(cacheScripts, 'peekCacheSync')
      .mockImplementation((namespace) => (namespace === 'questionsCache' ? { 84532: { questionResponses: {} } } : {}));
    const props = buildProps();
    props.sessionConfig.sessionModeProfile = cloneSessionModePreset(
      SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED,
    );
    render(<OnePageSession {...props} isQuestionCacheReady={true} />);
    const getQuestionsPeekCalls = () => peekSpy.mock.calls.filter((args) => args[0] === 'questionsCache').length;

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(1);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(1);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(1);
  });

  it('passes an explicit canonical empty filter state to pile mode when defaults are empty', async () => {
    const props = buildProps();
    render(
      <OnePageSession
        {...props}
        defaultFilterState={null}
        sessionConfig={{ ...props.sessionConfig, defaultFilterState: null }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });

    const pileCalls = mockSurveyPage.mock.calls
      .map((args) => args[0])
      .filter((childProps) => childProps?.minifiedMode === 'pile');
    const latestPileFilterState = pileCalls[pileCalls.length - 1]?.filterState || {};

    expect(latestPileFilterState).toEqual({
      topQuestions: null,
      questionTypes: [],
      sbtFilter: null,
      aiFilter: null,
      aiTopN: null,
      aiCombine: false,
      selectedTags: [],
    });
  });

  it('invalidates pending generated viewer loads and reloads when the visible results session changes', async () => {
    const prevProps = buildProps();
    const nextProps = {
      ...buildProps(),
      slug: 'next-session',
      sessionConfig: { ...buildProps().sessionConfig, slug: 'next-session' },
    };
    const subject = createSubject(nextProps);
    subject.state = {
      ...subject.state,
      showResults: true,
      generatedResultsAnalysis: { status: 'idle' },
    };
    const previousSeq = subject._generatedResultsRequestSeq;
    const loadSpy = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockResolvedValue(undefined);
    subject.kickoffLightSbtUniverseScan = jest.fn();
    subject.clearUnsupportedAutoMintState = jest.fn();
    subject.scheduleBuildAggregator = jest.fn();

    subject.componentDidUpdate(
      { ...prevProps, slug: 'prev-session', sessionConfig: { ...prevProps.sessionConfig, slug: 'prev-session' } },
      { ...subject.state, showResults: true },
    );

    expect(subject._generatedResultsRequestSeq).toBeGreaterThan(previousSeq);
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it('invalidates pending generated viewer loads on hidden session changes without starting a replacement load', async () => {
    const prevProps = buildProps();
    const nextProps = {
      ...buildProps(),
      slug: 'next-session',
      sessionConfig: { ...buildProps().sessionConfig, slug: 'next-session' },
    };
    const subject = createSubject(nextProps);
    subject.state = { ...subject.state, showResults: false };
    const previousSeq = subject._generatedResultsRequestSeq;
    const loadSpy = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockResolvedValue(undefined);
    subject.kickoffLightSbtUniverseScan = jest.fn();
    subject.clearUnsupportedAutoMintState = jest.fn();
    subject.scheduleBuildAggregator = jest.fn();

    subject.componentDidUpdate(
      { ...prevProps, slug: 'prev-session', sessionConfig: { ...prevProps.sessionConfig, slug: 'prev-session' } },
      { ...subject.state, showResults: false },
    );

    expect(subject._generatedResultsRequestSeq).toBeGreaterThan(previousSeq);
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('periodically rechecks generated artifacts while ready signed-out results remain visible', async () => {
    jest.useFakeTimers();
    const subject = createSubject();
    subject.state = {
      ...subject.state,
      showResults: true,
      generatedResultsAnalysis: { status: 'ready' },
      generatedResultsStatusBody: {
        ok: true,
        viewerAuthorized: true,
        sessionSlug: 'edge',
        state: { lastGood: { draftId: 'old', artifact: { kind: 'ce_session_results_analysis_artifact' } } },
      },
    };
    const loadSpy = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockImplementation(async () => {
      subject.state = {
        ...subject.state,
        generatedResultsStatusBody: {
          ok: true,
          viewerAuthorized: true,
          sessionSlug: 'edge',
          state: { lastGood: { draftId: 'new', artifact: { kind: 'ce_session_results_analysis_artifact' } } },
        },
      };
    });

    subject.scheduleGeneratedResultsViewerRefresh();
    jest.advanceTimersByTime(15_000);
    await Promise.resolve();
    await Promise.resolve();

    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(subject.state.generatedResultsStatusBody.state.lastGood.draftId).toBe('new');
    subject.clearGeneratedResultsViewerRefresh();
  });

  it('backs off unchanged checks, refreshes immediately on return, and stops listening on close', async () => {
    jest.useFakeTimers();
    const subject = createSubject();
    subject.state = { ...subject.state, showResults: true };
    const load = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockResolvedValue('unchanged');
    subject.scheduleGeneratedResultsViewerRefresh();
    await jest.advanceTimersByTimeAsync(15_000);
    expect(load).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(load).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(4_000);
    expect(load).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(50_000);
    expect(load).toHaveBeenCalledTimes(2);
    load.mockResolvedValueOnce(undefined);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    await jest.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(15_000);
    expect(load).toHaveBeenCalledTimes(4);
    subject.clearGeneratedResultsViewerRefresh();
    window.dispatchEvent(new Event('focus'));
    await jest.advanceTimersByTimeAsync(120_000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('does not overlap generated artifact refreshes when a recheck is still in flight', async () => {
    jest.useFakeTimers();
    const subject = createSubject();
    subject.state = { ...subject.state, showResults: true };
    let resolveLoad;
    const loadSpy = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );

    subject.scheduleGeneratedResultsViewerRefresh();
    jest.advanceTimersByTime(30_000);
    expect(loadSpy).toHaveBeenCalledTimes(1);

    resolveLoad();
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(15_000);
    expect(loadSpy).toHaveBeenCalledTimes(2);
    subject.clearGeneratedResultsViewerRefresh();
  });

  it('does not invalidate manual generated-results runs with viewer refresh polling', async () => {
    jest.useFakeTimers();
    const subject = createSubject();
    subject.state = {
      ...subject.state,
      showResults: true,
      generatedResultsAnalysis: { isRunning: true },
    };
    const previousSeq = subject._generatedResultsRequestSeq;
    const loadSpy = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockResolvedValue(undefined);

    subject.scheduleGeneratedResultsViewerRefresh();
    jest.advanceTimersByTime(30_000);

    expect(loadSpy).not.toHaveBeenCalled();
    expect(subject._generatedResultsRequestSeq).toBe(previousSeq);
    subject.clearGeneratedResultsViewerRefresh();
  });

  it('pauses generated artifact refreshes while hidden and cleans up when results unmount or sessions change', async () => {
    jest.useFakeTimers();
    const subject = createSubject();
    subject.state = { ...subject.state, showResults: true };
    const loadSpy = jest.spyOn(subject, 'loadGeneratedResultsArtifact').mockResolvedValue(undefined);
    const originalHidden = document.hidden;

    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    subject.scheduleGeneratedResultsViewerRefresh();
    jest.advanceTimersByTime(15_000);
    expect(loadSpy).not.toHaveBeenCalled();

    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    const previousTimer = subject._generatedResultsViewerRefreshTimer;
    subject.props = {
      ...subject.props,
      slug: 'other',
      sessionConfig: { ...subject.props.sessionConfig, slug: 'other' },
    };
    subject.kickoffLightSbtUniverseScan = jest.fn();
    subject.clearUnsupportedAutoMintState = jest.fn();
    subject.scheduleBuildAggregator = jest.fn();
    subject.componentDidUpdate(
      { ...buildProps(), slug: 'edge', sessionConfig: { ...buildProps().sessionConfig, slug: 'edge' } },
      { ...subject.state, showResults: true },
    );
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(subject._generatedResultsViewerRefreshTimer).not.toBe(previousTimer);

    subject.componentWillUnmount();
    jest.advanceTimersByTime(15_000);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { configurable: true, value: originalHidden });
  });

  it('resyncs local filter state when defaultFilterState changes across session switch', async () => {
    const initialDefault = { selectedTags: ['alpha'] };
    const nextDefault = { selectedTags: ['beta'] };
    const props = buildProps();
    const { rerender } = render(
      <OnePageSession
        {...props}
        slug="edge"
        defaultFilterState={initialDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'edge', defaultFilterState: initialDefault }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });

    const readLatestPileFilterState = () => {
      const pileCalls = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((childProps) => childProps?.minifiedMode === 'pile');
      return pileCalls[pileCalls.length - 1]?.filterState || {};
    };

    expect(readLatestPileFilterState().selectedTags || []).toEqual(['alpha']);

    rerender(
      <OnePageSession
        {...props}
        slug="next-session"
        defaultFilterState={nextDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'next-session', defaultFilterState: nextDefault }}
      />,
    );

    await waitFor(() => {
      expect(readLatestPileFilterState().selectedTags || []).toEqual(['beta']);
    });
  });

  it('resyncs local filter state when defaultFilterState mutates in place with a stable prop reference', async () => {
    const sharedDefault = { selectedTags: ['alpha'] };
    const props = buildProps();
    const { rerender } = render(
      <OnePageSession
        {...props}
        slug="edge"
        defaultFilterState={sharedDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'edge', defaultFilterState: sharedDefault }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });

    const readLatestPileFilterState = () => {
      const pileCalls = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((childProps) => childProps?.minifiedMode === 'pile');
      return pileCalls[pileCalls.length - 1]?.filterState || {};
    };

    expect(readLatestPileFilterState().selectedTags || []).toEqual(['alpha']);

    sharedDefault.selectedTags = ['beta'];
    rerender(
      <OnePageSession
        {...props}
        slug="edge"
        defaultFilterState={sharedDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'edge', defaultFilterState: sharedDefault }}
      />,
    );

    await waitFor(() => {
      expect(readLatestPileFilterState().selectedTags || []).toEqual(['beta']);
    });
  });

  it('runs login-transition auto mint even when filter state resyncs on the same update', async () => {
    const initialDefault = { selectedTags: ['alpha'] };
    const nextDefault = { selectedTags: ['beta'] };
    const props = buildProps();
    const kickoffSpy = jest.spyOn(OnePageSession.prototype, 'kickoffAutoMintIfNeeded').mockImplementation(() => {});

    const { rerender } = render(
      <OnePageSession
        {...props}
        loginComplete={false}
        slug="edge"
        defaultFilterState={initialDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'edge', defaultFilterState: initialDefault }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });
    expect(kickoffSpy).not.toHaveBeenCalled();

    rerender(
      <OnePageSession
        {...props}
        loginComplete={true}
        slug="next-session"
        defaultFilterState={nextDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'next-session', defaultFilterState: nextDefault }}
      />,
    );

    await waitFor(() => {
      expect(kickoffSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('rebuilds results aggregator on session switch when default filter resyncs while results are open', () => {
    jest.useFakeTimers();
    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('active');
    const peekSpy = jest
      .spyOn(cacheScripts, 'peekCacheSync')
      .mockImplementation((namespace) => (namespace === 'questionsCache' ? { 84532: { questionResponses: {} } } : {}));
    const initialDefault = { selectedTags: ['alpha'] };
    const nextDefault = { selectedTags: ['beta'] };
    const props = buildProps();
    props.sessionConfig.sessionModeProfile = cloneSessionModePreset(
      SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED,
    );
    const { rerender } = render(
      <OnePageSession
        {...props}
        slug="edge"
        isQuestionCacheReady={true}
        defaultFilterState={initialDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'edge', defaultFilterState: initialDefault }}
      />,
    );
    const getQuestionsPeekCalls = () => peekSpy.mock.calls.filter((args) => args[0] === 'questionsCache').length;

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(1);

    rerender(
      <OnePageSession
        {...props}
        slug="next-session"
        isQuestionCacheReady={true}
        questionResponsesNonce={props.questionResponsesNonce + 1}
        defaultFilterState={nextDefault}
        sessionConfig={{ ...props.sessionConfig, slug: 'next-session', defaultFilterState: nextDefault }}
      />,
    );
    jest.advanceTimersByTime(150);
    expect(getQuestionsPeekCalls()).toBe(2);
  });
});
