import { presentFixture as mockPresentFixture } from '../../utilities/web3/web3.testUtils';
import {
  onePageFixture,
  sessionConfigFixture,
  type OnePageFixture,
  type MockChildProps,
  type MockResultsBuild,
} from './onePageFixtures.testUtils';
import { presentFixture, fixtureRecord, fixtureString } from '../../utilities/web3/web3.testUtils';
import { readCacheFixture, cacheFixtureArray } from '../../utilities/survey/survey.testUtils';
/** @file OnePageSession.component.test.tsx */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ethers } from 'ethers';
import { TestMemoryRouter as MemoryRouter } from 'testUtils/TestMemoryRouter';
import OnePageSession from './OnePageSession';
import styles from './OnePageSession.module.scss';
import { CONTEXT_HTML_PAGE_CSS } from './sessionContextHtmlCss';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import contractScripts from '../../utilities/web3/chainGateway.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as sessionScanScope from '../../utilities/session/sessionScanScope.js';
import { buildSbtDetailPath } from '../../utilities/sbt/sbtDetailPath.js';
import { t } from '../../utilities/ui/terminology.js';
import { getPolisDemoQuestionPool } from '../SurveyTool/surveyPolisDemoQuestionPool';
import * as demoSessionFixtureLoader from '../SurveyTool/demoSessionFixtureLoader';
import RouteErrorBoundary from '../ErrorBoundary/RouteErrorBoundary';
import * as bootRecovery from '../../bootRecovery.js';
import { captureSessionRecruitmentSource, readSessionRecruitmentSource } from '../SurveyTool/sessionRecruitmentSource';
import { writeAgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';

const mockSurveyPage: jest.MockedFunction<(props: MockChildProps['mockSurveyPage']) => void> = jest.fn();
const mockPolisReport: jest.MockedFunction<(props: MockChildProps['mockPolisReport']) => void> = jest.fn();
const mockSBTsPage: jest.MockedFunction<(props: MockChildProps['mockSBTsPage']) => void> = jest.fn();
const mockDebateMap: jest.MockedFunction<(props: MockChildProps['mockDebateMap']) => void> = jest.fn();
const mockRiskMatrix: jest.MockedFunction<(props: MockChildProps['mockRiskMatrix']) => void> = jest.fn();
const mockDemoAnalysisWorkspace: jest.MockedFunction<(props: MockChildProps['mockDemoAnalysisWorkspace']) => void> =
  jest.fn();
const mockWorkerSessionGroupsPanel: jest.MockedFunction<
  (props: MockChildProps['mockWorkerSessionGroupsPanel']) => void
> = jest.fn();
const originalFetch = global.fetch;
const fullCrossCorpusPayload = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../../ai-discourse-corpus/corpuses/cross-corpus-debates.json'), 'utf8'),
);

const extractMediaBlock = (scss: string, query: string, requiredSnippet = '') => {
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

jest.mock('../SurveyTool/SurveyPage', () => (props: MockChildProps['mockSurveyPage']) => {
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

jest.mock('../SBTs/SBTsPage', () => (props: MockChildProps['mockSBTsPage']) => {
  mockSBTsPage(props);
  return <div data-testid="sbts-page">{props.showCreateGroupExternal ? 'Create Open' : 'Create Closed'}</div>;
});
jest.mock('./WorkerSessionGroupsPanel', () => (props: MockChildProps['mockWorkerSessionGroupsPanel']) => {
  mockWorkerSessionGroupsPanel(props);
  return <div data-testid="worker-session-groups-panel">Worker-native groups</div>;
});
jest.mock('../PolisReport/PolisReport', () => (props: MockChildProps['mockPolisReport']) => {
  mockPolisReport(props);
  return <div data-testid="polis-report">Polis</div>;
});
jest.mock('../DebateMap/DebateMap', () => ({
  __esModule: true,
  default: (props: MockChildProps['mockDebateMap']) => {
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
  default: (props: MockChildProps['mockRiskMatrix']) => {
    mockRiskMatrix(props);
    return (
      <div data-testid="risk-matrix-view">
        Risk Matrix
        {typeof props.onOpenAtlasNode === 'function' ? (
          <button
            type="button"
            data-testid="risk-matrix-open-atlas-node"
            onClick={() =>
              mockPresentFixture(props.onOpenAtlasNode)(
                '0x4110000000000000000000000000000000000000000000000000000000000000',
                {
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
                },
              )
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
  default: (props: MockChildProps['mockDemoAnalysisWorkspace']) => {
    mockDemoAnalysisWorkspace(props);
    return <div data-testid="demo-analysis-workspace-view">Demo Analysis</div>;
  },
}));
describe('OnePageSession view gating', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    jest.restoreAllMocks();
    window.sessionStorage.clear();
    Object.defineProperty(global, 'fetch', {
      writable: true,
      value: originalFetch,
    });
  });

  const buildTrustlessProfile = (chainId = 84532) => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.evm.registryChainId = chainId;
    return profile;
  };

  const buildProps = () => ({
    network: { id: 84532, name: 'Base Sepolia' },
    provider: 'wagmi',
    account: '',
    loginComplete: false,
    toggleLoginModal: jest.fn<void, Parameters<OnePageSession['props']['toggleLoginModal']>>(),
    isQuestionCacheReady: false,
    isResponsesCacheReady: false,
    isSBTCacheReady: false,
    isSurveyCacheReady: false,
    sbtCacheRevision: 0,
    sbtScanProgressBySlug: {},
    questionResponsesNonce: 0,
    questionScanProgress: null,
    refreshSurveyResponsesByID: jest.fn<void, Parameters<OnePageSession['props']['refreshSurveyResponsesByID']>>(),
    refreshQuestionMetadata: jest.fn<void, Parameters<OnePageSession['props']['refreshQuestionMetadata']>>(),
    refreshQuestionResponses: jest.fn<void, Parameters<OnePageSession['props']['refreshQuestionResponses']>>(),
    refreshSbtData: jest.fn<void, Parameters<OnePageSession['props']['refreshSbtData']>>(),
    defaultFilterState: { includedSBTs: [], excludedSBTs: [], onlyVerifiedHumans: false },
    sessionConfig: sessionConfigFixture({
      slug: 'edge',
      sessionName: 'Edge Session',
      sessionInfo: 'Edge info',
      defaultTags: [],
      defaultSbtTags: [],
      defaultFeaturedSBTs: [],
      contracts: {},
      blockLimits: {},
      networkChainId: 84532,
      sessionModeProfile: buildTrustlessProfile(),
    }),
  });

  const createSubject = (props: Partial<import('react').ComponentProps<typeof OnePageSession>> = {}) => {
    const mergedProps = { ...buildProps(), ...props };
    const subject = onePageFixture(new OnePageSession(mergedProps));
    subject._isMounted = true;
    subject.setState = jest.fn((next, cb) => {
      const patch = typeof next === 'function' ? next(subject.state, subject.props) : next;
      subject.state = { ...subject.state, ...(patch || {}) };
      if (typeof cb === 'function') cb();
      return patch;
    });
    return subject;
  };

  const getAutoMintStorageKey = (account: unknown, sbtAddress: unknown, chainId = 84532) =>
    `autoMint:${String(account || '').toLowerCase()}:${chainId}:${String(sbtAddress || '').toLowerCase()}`;

  it.each(['registry', 'worker_canonical'])(
    'shows the normal %s session without an interview sharing panel',
    async (authorityMode) => {
      const priorUrl = window.location.href;
      window.history.replaceState({}, '', '/session/edge');
      try {
        const props = buildProps();
        const profile =
          authorityMode === 'worker_canonical'
            ? cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE)
            : props.sessionConfig.sessionModeProfile;
        render(
          <OnePageSession
            {...props}
            sessionConfig={{ ...props.sessionConfig, sessionModeProfile: profile, interviewModeEnabled: true }}
          />,
        );

        expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
        expect(screen.queryByTestId('ce-session-join')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Interview & share|^Join$/ })).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('pile-view-all'));
        expect(await screen.findByTestId('survey-page-full')).toBeInTheDocument();
        expect(screen.queryByTestId('ce-session-join')).not.toBeInTheDocument();
      } finally {
        window.history.replaceState({}, '', priorUrl);
      }
    },
  );

  it('renders only one SurveyPage instance when switching from pile to full view', async () => {
    render(<OnePageSession {...buildProps()} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.queryByTestId('survey-page-full')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pile-view-all'));

    await waitFor(() => {
      expect(screen.getByTestId(E2E_TESTIDS.SESSION_PILE_BACK)).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('survey-page-pile')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('survey-page-full')).toHaveLength(1);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_PILE_BACK));

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('survey-page-full')).not.toBeInTheDocument();
  });

  it('does not crash when the route hydrates before a network object is available', async () => {
    const { rerender } = render(<OnePageSession {...buildProps()} network={null} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();

    rerender(<OnePageSession {...buildProps()} network={null} questionResponsesNonce={1} />);

    expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
  });

  it.each([
    ['signed out', false, ''],
    ['wallet', true, 'wagmi'],
    ['passkey', true, 'passkey'],
  ])('keeps the normal web page for %s visitors when Agent HTTP is enabled', async (_, loginComplete, provider) => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.surfaces.agentHttp = true;
    render(
      <OnePageSession
        {...buildProps()}
        loginComplete={loginComplete}
        provider={provider}
        sessionConfig={{ ...buildProps().sessionConfig, sessionModeProfile: profile }}
      />,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.AGENT_HTTP_SIGN_IN_NOTICE)).not.toBeInTheDocument();
  });

  it('renders agent surfaces after token login and restores the web page after logout', async () => {
    const sessionId = '0x1234567890abcdef1234567890abcdef';
    const agentProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    agentProfile.surfaces.agentHttp = true;
    writeAgentClientLoginEnvelope({
      v: 3,
      sessionId,
      sessionSlug: 'edge',
      expiresAt: '2027-07-05T00:00:00.000Z',
      address: '0x3333333333333333333333333333333333333333',
      capabilities: { readQuestions: true, readResults: true, readGroups: true, submitAnswers: false },
      agentCredential: {
        kind: 'session_agent_browser_token',
        token: 'agent-browser-token',
        expiresAt: '2027-07-05T00:00:00.000Z',
      },
      workerCredential: {
        kind: 'session_worker_jwt',
        token: 'jwt-session-token',
        expiresAt: '2027-07-05T00:00:00.000Z',
      },
      workerUrl: 'https://worker.example',
      agentWorkerUrl: 'https://worker.example',
    });
    Object.defineProperty(global, 'fetch', {
      writable: true,
      value: jest.fn(async (url, options) => {
        const parsed = new URL(String(url));
        if (parsed.pathname.endsWith('/groups/list')) {
          expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer jwt-session-token');
          return new Response(
            JSON.stringify({
              ok: true,
              sessionId,
              sessionSlug: 'edge',
              groups: [
                {
                  groupId: 'open-reviewers',
                  sessionSlug: 'edge',
                  label: 'Open reviewers',
                  joinMode: 'open',
                  memberVisibility: 'session',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (parsed.pathname.endsWith('/groups/my-memberships')) {
          expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer jwt-session-token');
          return new Response(
            JSON.stringify({
              ok: true,
              sessionId,
              sessionSlug: 'edge',
              memberships: [
                {
                  group: {
                    groupId: 'members',
                    sessionSlug: 'edge',
                    label: 'Worker members',
                    joinMode: 'admin_add',
                    memberVisibility: 'members',
                  },
                  member: {
                    sessionSlug: 'edge',
                    principalKey: 'evm:0x3333333333333333333333333333333333333333',
                  },
                  memberCount: 4,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (parsed.pathname.endsWith('/api/agent/session-meta')) {
          return new Response(
            JSON.stringify({
              ok: true,
              sessionSlug: 'edge',
              authorityMode: 'worker_canonical',
              agentHttpEnabled: true,
              clientSubmitReady: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (parsed.pathname.endsWith('/api/agent/questions')) {
          return new Response(
            JSON.stringify({
              ok: true,
              total: 1,
              hasMore: false,
              nextCursor: null,
              questions: [
                {
                  questionId: 'q1',
                  questionType: 'binary',
                  prompt: 'Should the client render Agent questions?',
                  options: [],
                  tags: ['client'],
                  answeredByUser: false,
                  answerable: true,
                },
              ],
              answerState: { answeredCount: 0, unansweredCount: 1, sort: 'unanswered_first' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (parsed.pathname.endsWith('/api/agent/results')) {
          const view = parsed.searchParams.get('view');
          if (view === 'consensus' || view === 'difference') {
            return new Response(
              JSON.stringify({
                ok: true,
                questions: [
                  {
                    questionId: 'q1',
                    prompt: 'Should the client render Agent questions?',
                    participants: 3,
                    counts: [
                      { label: 'Agree', count: 2 },
                      { label: 'Disagree', count: 1 },
                    ],
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify({ ok: true, counts: { questions: 1 } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: false }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }),
    });

    render(
      <OnePageSession
        {...buildProps()}
        loginComplete={true}
        provider="agent_token"
        sessionConfig={{
          ...buildProps().sessionConfig,
          sessionId,
          corsWorkerUrl: 'https://worker.example',
          agentWorkerUrl: 'https://worker.example',
          sessionModeProfile: agentProfile,
        }}
      />,
    );

    expect(await screen.findByTestId('ce-agent-http-questions')).toHaveTextContent(
      /Should the client render Agent questions/i,
    );
    expect(await screen.findByTestId('ce-agent-http-report-approx')).toHaveTextContent(/Approximate report/i);
    expect(await screen.findByTestId('ce-session-worker-groups')).toHaveTextContent(/Worker members/i);
    expect(await screen.findByTestId('polis-report')).toBeInTheDocument();
    expect(screen.queryByTestId('survey-page-pile')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ce-agent-http-logout'));
    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-agent-http-questions')).not.toBeInTheDocument();
  });

  it('keeps /session/demo in the normal shell when stale session-meta belongs to another slug', () => {
    const subject = createSubject({
      slug: 'demo',
      sessionConfig: {
        ...buildProps().sessionConfig,
        slug: 'demo',
      },
    });
    subject.state.agentSessionMeta = {
      ok: true,
      sessionSlug: 'edge',
      authorityMode: 'worker_canonical',
      agentHttpEnabled: true,
      clientSubmitReady: true,
    };

    expect(subject.isAgentBackendMode(subject.resolveCurrentSessionConfig(), 'demo')).toBe(false);
  });

  it('clears prior Agent state before a route-state early return on slug change', () => {
    const agentProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    agentProfile.surfaces.agentHttp = true;
    const alphaConfig = {
      ...buildProps().sessionConfig,
      slug: 'alpha',
      sessionModeProfile: agentProfile,
    };
    const subject = createSubject({
      slug: 'alpha',
      sessionConfig: alphaConfig,
      routeQuestionsOpen: false,
    });
    subject.state = {
      ...subject.state,
      agentQuestionsStatus: 'ready',
      agentQuestions: [{ questionId: 'alpha-question', prompt: 'Old session question' }],
    };
    const prevProps = subject.props;
    const prevState = { ...subject.state };
    subject.props = {
      ...prevProps,
      slug: 'beta',
      sessionConfig: {
        ...alphaConfig,
        slug: 'beta',
        sessionModeProfile: { ...agentProfile, surfaces: { ...agentProfile.surfaces, agentHttp: false } },
      },
      routeQuestionsOpen: true,
    };

    subject.componentDidUpdate(prevProps, prevState);

    expect(subject.state.agentQuestionsStatus).toBe('idle');
    expect(subject.state.agentQuestions).toEqual([]);
    expect(subject.state.showQuestions).toBe(true);
  });

  it('captures a new session recruitment source when the mounted session switches slugs', () => {
    sessionStorage.clear();
    const priorUrl = window.location.href;

    try {
      const subject = createSubject({
        slug: 'alpha',
        sessionConfig: { ...buildProps().sessionConfig, slug: 'alpha' },
      });
      captureSessionRecruitmentSource('alpha', '?src=alpha-source');
      expect(readSessionRecruitmentSource('alpha')).toBe('alpha-source');

      const prevProps = subject.props;
      const prevState = { ...subject.state };
      subject.props = {
        ...prevProps,
        slug: 'beta',
        sessionConfig: { ...prevProps.sessionConfig, slug: 'beta' },
      };
      window.history.replaceState({}, '', '/session/beta?src=beta-source');

      subject.componentDidUpdate(prevProps, prevState);

      expect(readSessionRecruitmentSource('alpha')).toBe('alpha-source');
      expect(readSessionRecruitmentSource('beta')).toBe('beta-source');
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('derives scoped Chipotle Lit hooks for embedded survey pages from session config', async () => {
    const litProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    litProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    litProfile.evm.registryChainId = 11155420;
    litProfile.encryption = { mode: 'lit' };
    presentFixture(litProfile.storage.payloadAccessControl).encryption = 'lit';

    render(
      <OnePageSession
        {...buildProps()}
        account="0x1E9a72A127dAB666fd47dFAFAe15CCd9e08505eE"
        loginComplete={true}
        sessionConfig={{
          ...buildProps().sessionConfig,
          slug: 'chipotle-session',
          corsWorkerUrl: 'https://worker.example.test',
          sessionModeProfile: litProfile,
          __registry: {
            gateAuthority: 'onchain',
            gatesByResource: {
              default: {
                lookupStatus: 'ok',
                sbtAddresses: ['0x0000000000000000000000000000000000000001'],
                chainId: 11155420,
                mode: 'any',
              },
            },
          },
        }}
      />,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    const pileProps = mockSurveyPage.mock.calls.find(([props]) => props?.minifiedMode === 'pile')?.[0];

    expect(pileProps?.litHooks).toEqual(
      expect.objectContaining({
        saveKey: expect.any(Function),
        getKey: expect.any(Function),
        litNetwork: 'chipotle',
      }),
    );
  });

  it('does not reuse injected Lit hooks after switching to a pure Worker profile', () => {
    const workerConfig = {
      ...buildProps().sessionConfig,
      slug: 'demo-sh',
      networkChainId: 11155420,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const subject = createSubject({
      slug: 'demo-sh',
      sessionConfig: workerConfig,
      litHooks: {
        saveKey: jest.fn(),
        getKey: jest.fn(),
      },
    });

    expect(subject.resolveScopedLitHooks(subject.resolveCurrentSessionConfig())).toBeNull();
  });

  it('clears auto-mint state without parsing, prefetching, or minting after a registry-to-Worker switch', () => {
    jest.useFakeTimers();
    const priorUrl = window.location.href;
    const sbtAddress = '0x00000000000000000000000000000000000000bb';
    const registryProps = buildProps();
    const subject = createSubject(registryProps);
    const prefetchTargetNames = jest.spyOn(subject, 'prefetchTargetNames');
    const runAutoMintQueue = jest.spyOn(subject, 'runAutoMintQueue');
    subject.state = {
      ...subject.state,
      autoMintTargets: [{ sbt: sbtAddress, gp: 'group-password', inv: '' }],
      autoMintStatuses: { [sbtAddress.toLowerCase()]: { status: 'pending' } },
      autoMintCountdown: 4,
      autoMintingMode: true,
      needsLoginForAutoMint: true,
    };
    subject._autoMintCountdownTimer = setInterval(() => {}, 1000);
    const prevState = { ...subject.state };
    const prevProps = subject.props;
    const workerConfig = {
      ...registryProps.sessionConfig,
      slug: 'demo-sh',
      networkChainId: 11155420,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    subject.props = {
      ...prevProps,
      slug: 'demo-sh',
      sessionConfig: workerConfig,
    };
    window.history.replaceState({}, '', `/session/demo-sh?sbt=${sbtAddress}&gp=group-password&auto=1`);
    window.sessionStorage.setItem('dg:autoHash:demo-sh', `sbt=${sbtAddress}&gp=group-password&auto=1`);

    subject.componentDidUpdate(prevProps, prevState);

    expect(subject.state.autoMintTargets).toEqual([]);
    expect(subject.state.autoMintStatuses).toEqual({});
    expect(subject.state.autoMintCountdown).toBeNull();
    expect(subject.state.autoMintingMode).toBe(false);
    expect(subject.state.needsLoginForAutoMint).toBe(false);
    expect(window.sessionStorage.getItem('dg:autoHash:demo-sh')).toBeNull();
    expect(window.location.href).not.toContain('group-password');
    expect(subject.parseAutoMintFragment()).toEqual([]);
    expect(subject.hasAutoMintIntent()).toBe(false);
    expect(prefetchTargetNames).not.toHaveBeenCalled();
    expect(runAutoMintQueue).not.toHaveBeenCalled();
    window.history.replaceState({}, '', priorUrl || '/');
  });

  it('uses the title container slot to keep the pile submit rail off the header title', async () => {
    render(<OnePageSession {...buildProps()} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    const titleHeading = document.querySelector(`.${styles.brandingSectionTitle}`);
    const titleContainer = titleHeading?.closest(`.${styles.titleContainer}`);
    const latestSurveyPageProps = mockSurveyPage.mock.calls[mockSurveyPage.mock.calls.length - 1]?.[0];

    expect(titleHeading).not.toBeNull();
    expect(titleContainer).not.toBeNull();
    expect(titleContainer).not.toHaveClass(styles.titleContainerWithPileSubmitRail);

    act(() => {
      presentFixture(latestSurveyPageProps.onPileSubmitRailVisibilityChange)(true);
    });

    expect(titleContainer).toHaveClass(styles.titleContainerWithPileSubmitRail);

    act(() => {
      presentFixture(latestSurveyPageProps.onPileSubmitRailVisibilityChange)(false);
    });

    expect(titleContainer).not.toHaveClass(styles.titleContainerWithPileSubmitRail);
  });

  it('keeps the session title in view on every theme, so its icon is always there', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const titleBlock = extractMediaBlock(scss, '.titleContainer {');

    expect(titleBlock).not.toContain('animation');
    expect(titleBlock).not.toContain('max-height');
    // Nothing in the row is clipped: a long title wraps, and the facts card opens outside it.
    expect(titleBlock).not.toContain('overflow');
    expect(scss).not.toContain('fadeOutTitle');
    expect(scss).not.toMatch(/\.titleContainer\s*{\s*display:\s*none;/);
  });

  it("colours context links with the chrome's text colour, which every theme keeps readable on the chrome", () => {
    // Classic 95 makes the session accent the chrome itself, and the app's accent falls to about 3:1 there.
    const typed = extractMediaBlock(
      fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8'),
      '.sessionContextLinks {',
    );
    const host = extractMediaBlock(
      fs.readFileSync(path.join(__dirname, 'SessionContextHtml.module.scss'), 'utf8'),
      '.host {',
    );
    expect(typed).toContain('color: var(--ce-session-chrome-contrast);');
    expect(host).toContain('--ce-context-link: var(--ce-session-chrome-contrast);');
    expect(CONTEXT_HTML_PAGE_CSS).toMatch(/\na\[href\] \{[^}]*color: var\(--ce-context-link\);/);
    for (const block of [typed, host, CONTEXT_HTML_PAGE_CSS]) {
      expect(block).not.toContain('var(--ce-action-accent)');
      expect(block).not.toContain('var(--ce-session-accent)');
    }
  });

  it('puts each context link on a line of its own, and lets a long title wrap beside its icon', () => {
    const links = extractMediaBlock(
      fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8'),
      '.sessionContextLinks {',
    );
    expect(links).toContain('flex-direction: column;');
    expect(links).toContain('align-items: flex-start;');
    expect(links).not.toContain('flex-wrap: wrap;');
    expect(links).toMatch(/a\s*{[\s\S]*?max-width:\s*100%;[\s\S]*?overflow-wrap:\s*anywhere;/);
    expect(links).toMatch(/svg\s*{[\s\S]*?flex:\s*none;/);
  });

  it('renders only the session title text at half opacity', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const titleTextBlock = extractMediaBlock(scss, '.brandingSectionTitle {');
    const titleContainerBlock = extractMediaBlock(scss, '.titleContainer {');

    expect(titleTextBlock).toContain('opacity: 0.5;');
    expect(titleContainerBlock).not.toContain('opacity: 0.5;');
  });

  it('keeps phone pile titles unshifted while preserving top-rail title offsets elsewhere', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const phoneRailBlock = extractMediaBlock(
      scss,
      '@media only screen and (max-width: 480px)',
      '.titleContainerWithPileSubmitRail',
    );
    const desktopRailBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 769px) and (max-width: 1366px)',
      '.titleContainerWithPileSubmitRail',
    );
    const widescreenRailBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 1367px)',
      '.titleContainerWithPileSubmitRail',
    );
    const tabletRailBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 481px) and (max-width: 768px)',
      '.titleContainerWithPileSubmitRail',
    );

    expect(scss).toContain('.brandingSectionWithPileSubmitRail');
    expect(scss).toContain('.titleContainerWithPileSubmitRail');
    expect(phoneRailBlock).toContain('.titleContainerWithPileSubmitRail');
    expect(phoneRailBlock).toContain('transform: none;');
    expect(phoneRailBlock).not.toContain('transform: translateY(-40px);');
    expect(desktopRailBlock).toContain('.titleContainerWithPileSubmitRail');
    expect(desktopRailBlock).toContain('transform: translateY(-40px);');
    expect(widescreenRailBlock).toContain('.titleContainerWithPileSubmitRail');
    expect(widescreenRailBlock).toContain('transform: translateY(-52px);');
    expect(tabletRailBlock).toBeNull();
  });

  it('keeps the outer session branding section visually transparent', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const brandingSectionBlock = extractMediaBlock(scss, '.brandingSection {');

    expect(brandingSectionBlock).toContain('background: transparent;');
    expect(brandingSectionBlock).not.toContain('linear-gradient');
  });

  it('opens the session facts from the icon by the title, outside the title row', async () => {
    render(<OnePageSession {...buildProps()} />);
    const button = await screen.findByRole('button', { name: 'About this session' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    const card = await screen.findByRole('dialog', { name: 'About this session' });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button.closest(`.${styles.titleContainer}`)).not.toContainElement(card);
    expect(await within(card).findByTestId('ce-session-facts')).toBeInTheDocument();
  });

  it.each([
    { sessionSlug: 'rxc-ra-test', boldInstructions: false },
    { sessionSlug: 'rxc-ra-test', boldInstructions: true },
    { sessionSlug: 'another-session', boldInstructions: false },
  ])('starts the session facts with the Results description (%j)', async ({ sessionSlug, boldInstructions }) => {
    const description =
      'Short questions testing the Reverse Alignment argument that institutions must be redesigned to absorb AI, with a focus on democracy.';
    const retiredInstructions =
      'Answer any you like, skip the rest, or take the short voice interview. Critique is welcome; answering implies no endorsement of the coalition or RadicalxChange.';
    const sessionInfo = `${description} ${boldInstructions ? `**${retiredInstructions}**` : retiredInstructions}`;
    const props = buildProps();
    render(
      <OnePageSession
        {...props}
        slug={sessionSlug}
        sessionInfo={sessionInfo}
        sessionConfig={{ ...props.sessionConfig, slug: sessionSlug, sessionInfo }}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'About this session' }));
    const card = await screen.findByRole('dialog', { name: 'About this session' });
    await within(card).findByTestId('ce-session-facts');
    expect(presentFixture(card.textContent)).toContain(sessionSlug === 'rxc-ra-test' ? description : sessionInfo);
    if (sessionSlug === 'rxc-ra-test') expect(card.textContent).not.toContain('Critique is welcome');
  });

  it('keeps the mobile title tooltip inside the viewport', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');

    expect(scss).toContain('width: min(250px, calc(100vw - 32px));');
    expect(scss).toContain('max-width: calc(100vw - 32px);');
    expect(scss).toContain('right: 0;');
  });

  it('passes hideEmbeddedDebugUi only to embedded full SurveyPage mode', async () => {
    render(<OnePageSession {...buildProps()} />);

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });

    const pileCalls = mockSurveyPage.mock.calls
      .map((args) => args[0])
      .filter((childProps) => childProps?.minifiedMode === 'pile');
    expect(pileCalls.length).toBeGreaterThan(0);
    expect(pileCalls[pileCalls.length - 1]?.hideEmbeddedDebugUi).not.toBe(true);

    fireEvent.click(screen.getByTestId('pile-view-all'));
    await waitFor(() => {
      expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
    });

    const fullCalls = mockSurveyPage.mock.calls
      .map((args) => args[0])
      .filter((childProps) => childProps?.miniMode === true && childProps?.minifiedMode !== 'pile');
    expect(fullCalls.length).toBeGreaterThan(0);
    expect(fullCalls[fullCalls.length - 1]?.hideEmbeddedDebugUi).toBe(true);
    expect(fullCalls[fullCalls.length - 1]?.sessionSlugPinned).toBe(true);
  });

  it('passes a failed saved-answer load to both embedded SurveyPage modes', async () => {
    render(<OnePageSession {...buildProps()} cacheInitializationError />);

    await waitFor(() => {
      expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('pile-view-all'));
    await waitFor(() => {
      expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
    });

    const calls = mockSurveyPage.mock.calls.map((args) => args[0]);
    expect(calls.filter((childProps) => childProps?.minifiedMode === 'pile').at(-1)?.cacheInitializationError).toBe(
      true,
    );
    expect(calls.filter((childProps) => childProps?.miniMode === true).at(-1)?.cacheInitializationError).toBe(true);
  });

  it('passes slug-scoped Polis demo data through to the embedded report', async () => {
    const customEdgeData = {
      edge: {
        comments: [{ commentId: 'edge-c1', commentBody: 'Edge custom prompt' }],
        participantsVotes: [{ participant: 'edge-user-1', votes: { 0: 1 } }],
      },
    };
    const progress = {
      slug: 'edge',
      phase: 'scan',
      totalBlocks: 120,
      requestedTotalBlocks: 120,
      scannedBlocks: 30,
      remainingBlocks: 90,
    };

    render(<OnePageSession {...buildProps()} polisDemoDataBySlug={customEdgeData} questionScanProgress={progress} />);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });

    const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
    expect(polisCalls.length).toBeGreaterThan(0);
    expect(polisCalls[polisCalls.length - 1]?.demoDataBySlug).toBe(customEdgeData);
    expect(polisCalls[polisCalls.length - 1]?.questionScanProgress).toBe(progress);
  });

  it('lets the embedded report retry a failed saved-response load', async () => {
    const refreshQuestionResponses: jest.MockedFunction<
      (...args: Parameters<OnePageSession['props']['refreshQuestionResponses']>) => Promise<void>
    > = jest.fn(async () => {});
    render(
      <OnePageSession {...buildProps()} cacheInitializationError refreshQuestionResponses={refreshQuestionResponses} />,
    );

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });

    const reportProps = mockPolisReport.mock.calls.map((args) => args[0]).at(-1);
    expect(presentFixture(reportProps).cacheInitializationError).toBe(true);
    await act(async () => presentFixture(presentFixture(reportProps).onRetryLoad)());
    expect(refreshQuestionResponses).toHaveBeenCalledWith(null, { slug: 'edge' });
  });

  // The questions and the Report read the same failed load: while the Report offers its Retry, they do not.
  it('tells both embedded SurveyPage modes while the report shows its own Retry', async () => {
    render(<OnePageSession {...buildProps()} cacheInitializationError />);
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });
    const latest = (match: (props: MockChildProps['mockSurveyPage']) => boolean) =>
      mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter(match)
        .at(-1);
    const reportSays = (shown: boolean) =>
      act(() => presentFixture(presentFixture(mockPolisReport.mock.calls.at(-1))[0].onAnswersRetryShown)(shown));
    expect(presentFixture(latest((childProps) => childProps?.minifiedMode === 'pile')).answersRetryInResults).toBe(
      false,
    );

    reportSays(true);
    expect(presentFixture(latest((childProps) => childProps?.minifiedMode === 'pile')).answersRetryInResults).toBe(
      true,
    );
    fireEvent.click(screen.getByTestId('pile-view-all'));
    await waitFor(() => {
      expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
    });
    expect(presentFixture(latest((childProps) => childProps?.miniMode === true)).answersRetryInResults).toBe(true);

    reportSays(false);
    expect(presentFixture(latest((childProps) => childProps?.miniMode === true)).answersRetryInResults).toBe(false);
  });

  it('lets the embedded report open the login dialog', async () => {
    const toggleLoginModal = jest.fn();
    render(<OnePageSession {...buildProps()} toggleLoginModal={toggleLoginModal} />);

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });
    toggleLoginModal.mockClear();

    const reportProps = mockPolisReport.mock.calls.map((args) => args[0]).at(-1);
    presentFixture(presentFixture(reportProps).onRequestLogin)();
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
  });

  it('passes the built-in demo display slug to the embedded report', async () => {
    render(
      <OnePageSession
        {...buildProps()}
        slug="demo"
        questionSessionSlug="demo"
        sessionConfig={{
          ...buildProps().sessionConfig,
          slug: 'demo',
          sessionName: 'Context Engine',
          networkChainId: 11155420,
        }}
      />,
    );

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });

    const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
    expect(polisCalls[polisCalls.length - 1]).toEqual(
      expect.objectContaining({
        sessionSlug: 'demo',
        demoDataFirstLoad: true,
      }),
    );
  });

  it('does not pass generated demo Polis responses as live embedded report rows', async () => {
    render(
      <OnePageSession
        {...buildProps()}
        slug="demo"
        questionSessionSlug="demo"
        sessionConfig={{
          ...buildProps().sessionConfig,
          slug: 'demo',
          sessionName: 'Context Engine',
          networkChainId: 11155420,
        }}
      />,
    );

    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));

    await waitFor(() => {
      expect(screen.getByTestId('polis-report')).toBeInTheDocument();
    });

    const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
    const latestReportProps = polisCalls[polisCalls.length - 1] || {};
    const questionResponses = latestReportProps.questionResponses || {};

    expect(latestReportProps).toEqual(
      expect.objectContaining({
        sessionSlug: 'demo',
        demoDataFirstLoad: true,
      }),
    );
    expect(questionResponses).toEqual({});
  });

  it('loads the demo fixtures for demo sessions and never for other sessions', async () => {
    const loadSpy = jest.spyOn(demoSessionFixtureLoader, 'loadDemoSessionFixtures');
    try {
      const view = render(<OnePageSession {...buildProps()} slug="edge" />);
      expect(loadSpy).not.toHaveBeenCalled();
      view.unmount();

      render(
        <OnePageSession
          {...buildProps()}
          slug="demo-2"
          questionSessionSlug="demo-2"
          sessionConfig={{ ...buildProps().sessionConfig, slug: 'demo-2' }}
        />,
      );
      await waitFor(() => expect(demoSessionFixtureLoader.getLoadedDemoSessionFixtures()).not.toBeNull());
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('shows the new-version panel when the demo fixtures fail to load', async () => {
    // A tab left open across a release asks for a chunk the new deploy no longer has.
    const staleChunk = new TypeError(
      'Failed to fetch dynamically imported module: https://app.example/assets/demoSessionFixtures-old.js',
    );
    jest.spyOn(demoSessionFixtureLoader, 'getLoadedDemoSessionFixtures').mockReturnValue(null);
    jest.spyOn(demoSessionFixtureLoader, 'loadDemoSessionFixtures').mockRejectedValue(staleChunk);
    const recover = jest.spyOn(bootRecovery, 'recoverFromStaleChunkLoadError').mockReturnValue(false);
    jest.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <RouteErrorBoundary>
        <OnePageSession
          {...buildProps()}
          slug="demo-2"
          questionSessionSlug="demo-2"
          sessionConfig={{ ...buildProps().sessionConfig, slug: 'demo-2' }}
        />
      </RouteErrorBoundary>,
    );

    expect(await screen.findByText('A new version of Context Engine is available')).toBeInTheDocument();
    // The boundary's one-reload rule sees the failed chunk.
    expect(recover).toHaveBeenCalledWith(staleChunk);
  });

  it('builds built-in demo live report responses only from the demo source bucket', async () => {
    jest.useFakeTimers();
    const priorUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/session/demo');
    const demoQuestion = getPolisDemoQuestionPool()[0];
    expect(demoQuestion?.id).toBeTruthy();
    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('list');
    jest.spyOn(sessionScanScope, 'readSessionScanSlugs').mockReturnValue(['demo']);
    jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((namespace, slug) => {
      if (namespace !== 'questionsCache') return {};
      if (slug === '') {
        return {
          84532: {
            questions: {
              qforeign: {
                id: 'qforeign',
                prompt: 'Foreign default-bucket prompt',
                type: 'binary',
              },
            },
            questionResponses: {
              qforeign: {
                '0xforeign': {
                  type: 'binary',
                  answer: { value: 'yes', encrypted: false },
                },
              },
            },
          },
        };
      }
      if (slug === 'demo') {
        return {
          84532: {
            questions: {
              [demoQuestion.id]: {
                id: demoQuestion.id,
                prompt: 'Live canonical demo prompt',
                type: 'binary',
              },
              qpolluted: {
                id: 'qpolluted',
                prompt: 'Polluted cache prompt without a demo binding',
                type: 'binary',
              },
            },
            questionResponses: {
              [demoQuestion.id]: {
                '0xabc': {
                  type: 'binary',
                  answer: { value: 'yes', encrypted: false },
                },
              },
              qpolluted: {
                '0xpolluted': {
                  type: 'binary',
                  answer: { value: 'no', encrypted: false },
                },
              },
            },
          },
        };
      }
      return {};
    });

    try {
      render(
        <OnePageSession
          {...buildProps()}
          slug="demo"
          questionSessionSlug=""
          isQuestionCacheReady={true}
          network={{ id: 84532, name: 'Base Sepolia' }}
          sessionConfig={{
            ...buildProps().sessionConfig,
            slug: '',
            sessionName: 'Context Engine',
            networkChainId: 84532,
          }}
        />,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      await act(async () => {
        jest.advanceTimersByTime(150);
      });

      await waitFor(() => {
        const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
        const latestReportProps = polisCalls[polisCalls.length - 1] || {};
        expect(latestReportProps).toEqual(
          expect.objectContaining({
            sessionSlug: 'demo',
            demoDataFirstLoad: true,
          }),
        );
        expect(latestReportProps.questionResponses).toEqual({
          [demoQuestion.id]: [
            expect.objectContaining({
              responder: '0xabc',
              questionId: demoQuestion.id,
            }),
          ],
        });
        expect(JSON.stringify(latestReportProps.questionResponses)).not.toContain('qforeign');
        expect(JSON.stringify(latestReportProps.questionResponses)).not.toContain('0xforeign');
        expect(JSON.stringify(latestReportProps.questionResponses)).not.toContain('qpolluted');
        expect(JSON.stringify(latestReportProps.questionResponses)).not.toContain('0xpolluted');
      });
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });

  it('keeps /session/demo report responses wired to the canonical source when the route source is demo', async () => {
    jest.useFakeTimers();
    const priorUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/session/demo');
    const demoQuestion = getPolisDemoQuestionPool()[0];
    expect(demoQuestion?.id).toBeTruthy();

    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('list');
    jest.spyOn(sessionScanScope, 'readSessionScanSlugs').mockReturnValue(['demo']);
    jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((namespace, slug) => {
      if (namespace !== 'questionsCache') return {};
      if (slug === '') {
        return {
          84532: {
            questions: {},
            questionResponses: {},
          },
        };
      }
      if (slug === 'demo') {
        return {
          84532: {
            questions: {},
            questionResponses: {
              [demoQuestion.id]: {
                '0xabc': {
                  type: 'binary',
                  answer: { value: 'yes', encrypted: false },
                },
              },
            },
          },
        };
      }
      return {};
    });

    try {
      render(
        <OnePageSession
          {...buildProps()}
          slug="demo"
          questionSessionSlug="demo"
          isQuestionCacheReady={true}
          network={{ id: 84532, name: 'Base Sepolia' }}
          sessionConfig={{
            ...buildProps().sessionConfig,
            slug: 'demo',
            sessionName: 'Context Engine',
            networkChainId: 84532,
          }}
        />,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      await act(async () => {
        jest.advanceTimersByTime(150);
      });

      await waitFor(() => {
        const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
        const latestReportProps = polisCalls[polisCalls.length - 1] || {};
        expect(latestReportProps.questionResponses).toEqual({
          [demoQuestion.id]: [
            expect.objectContaining({
              responder: '0xabc',
              questionId: demoQuestion.id,
            }),
          ],
        });
      });
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });

  it('uses built-in demo question metadata when live demo responses arrive before cached question metadata', async () => {
    jest.useFakeTimers();
    const priorUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/session/demo');
    const demoQuestion = getPolisDemoQuestionPool()[0];
    expect(demoQuestion?.id).toBeTruthy();

    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('list');
    jest.spyOn(sessionScanScope, 'readSessionScanSlugs').mockReturnValue(['demo']);
    jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((namespace, slug) => {
      if (namespace !== 'questionsCache') return {};
      if (slug === '') {
        return {
          84532: {
            questions: {},
            questionResponses: {},
          },
        };
      }
      if (slug === 'demo') {
        return {
          84532: {
            questions: {},
            questionResponses: {
              [demoQuestion.id]: {
                '0xdef': {
                  type: 'binary',
                  answer: { value: 'no', encrypted: false },
                },
              },
            },
          },
        };
      }
      return {};
    });

    try {
      render(
        <OnePageSession
          {...buildProps()}
          slug="demo"
          questionSessionSlug=""
          isQuestionCacheReady={true}
          network={{ id: 84532, name: 'Base Sepolia' }}
          sessionConfig={{
            ...buildProps().sessionConfig,
            slug: '',
            sessionName: 'Context Engine',
            networkChainId: 84532,
          }}
        />,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      await act(async () => {
        jest.advanceTimersByTime(150);
      });

      await waitFor(() => {
        const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
        const latestReportProps = polisCalls[polisCalls.length - 1] || {};
        expect(latestReportProps.questionResponses).toEqual({
          [demoQuestion.id]: [
            expect.objectContaining({
              responder: '0xdef',
              questionId: demoQuestion.id,
            }),
          ],
        });
      });
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });

  it('builds live demo report responses before question metadata hydration completes', async () => {
    jest.useFakeTimers();
    const priorUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/session/demo');
    const demoQuestion = getPolisDemoQuestionPool()[0];
    expect(demoQuestion?.id).toBeTruthy();

    jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('list');
    jest.spyOn(sessionScanScope, 'readSessionScanSlugs').mockReturnValue(['demo']);
    jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((namespace, slug) => {
      if (namespace !== 'questionsCache') return {};
      if (slug === '') {
        return {
          84532: {
            questions: {},
            questionResponses: {},
          },
        };
      }
      if (slug === 'demo') {
        return {
          84532: {
            questions: {},
            questionResponses: {
              [demoQuestion.id]: {
                '0xprehydrate': {
                  type: 'binary',
                  answer: { value: 'yes', encrypted: false },
                },
              },
            },
          },
        };
      }
      return {};
    });

    try {
      render(
        <OnePageSession
          {...buildProps()}
          slug="demo"
          questionSessionSlug="demo"
          isQuestionCacheReady={false}
          isResponsesCacheReady={false}
          questionScanProgress={{
            phase: 'hydrate',
            discoveredQuestions: 42,
            hydratedQuestions: 0,
          }}
          network={{ id: 84532, name: 'Base Sepolia' }}
          sessionConfig={{
            ...buildProps().sessionConfig,
            slug: 'demo',
            sessionName: 'Context Engine',
            networkChainId: 84532,
          }}
        />,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      await act(async () => {
        jest.advanceTimersByTime(150);
      });

      await waitFor(() => {
        const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
        const latestReportProps = polisCalls[polisCalls.length - 1] || {};
        expect(latestReportProps.questionResponses).toEqual({
          [demoQuestion.id]: [
            expect.objectContaining({
              responder: '0xprehydrate',
              questionId: demoQuestion.id,
            }),
          ],
        });
      });
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });

  it('uses shared session-universe discovery when bootstrapping embedded groups', () => {
    const ensureLightSbtUniverse: jest.MockedFunction<
      (...args: Parameters<OnePageSession['props']['ensureLightSbtUniverse']>) => Promise<void>
    > = jest.fn(() => Promise.resolve());
    const subject = createSubject({
      ensureLightSbtUniverse,
      sessionConfig: {
        ...buildProps().sessionConfig,
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      },
    });
    const priorUrl = window.location.href;

    try {
      window.history.replaceState({}, '', '/session/edge');
      subject.kickoffLightSbtUniverseScan({
        ...subject.props,
        slug: 'edge',
        ensureLightSbtUniverse,
      });

      expect(ensureLightSbtUniverse).toHaveBeenCalledWith(['edge'], {
        forceScopeSlug: 'edge',
      });
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('skips embedded group bootstrapping when shared universe discovery is unavailable', () => {
    const ensureLightSbtUniverse: jest.MockedFunction<
      (...args: Parameters<OnePageSession['props']['ensureLightSbtUniverse']>) => Promise<void>
    > = jest.fn(() => Promise.resolve());
    const subject = createSubject();
    const priorUrl = window.location.href;

    try {
      window.history.replaceState({}, '', '/session/edge');
      subject.kickoffLightSbtUniverseScan({
        ...subject.props,
        slug: 'edge',
      });

      expect(ensureLightSbtUniverse).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('keeps embedded PolisReport question responses scoped to visible route questions', async () => {
    jest.useFakeTimers();
    const priorUrl = window.location.href;
    window.history.replaceState({}, '', '/session/edge');
    try {
      jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('list');
      jest.spyOn(sessionScanScope, 'readSessionScanSlugs').mockReturnValue(['edge', 'alpha']);
      jest.spyOn(cacheScripts, 'peekCacheSync').mockImplementation((namespace, slug) => {
        if (namespace !== 'questionsCache') return {};
        if (slug === 'edge') {
          return {
            84532: {
              questions: {
                q1: { id: 'q1', prompt: 'Edge prompt', type: 'binary' },
                qPending: {
                  id: 'qPending',
                  prompt: '[encrypted]',
                  type: 'binary',
                  __ceQuestionMetadataPending: true,
                },
                qForeignExplicit: {
                  id: 'qForeignExplicit',
                  prompt: 'Foreign prompt',
                  type: 'binary',
                  sessionSlug: 'demo',
                  sessionSlugExplicit: true,
                },
              },
              questionResponses: {
                q1: {
                  '0xedge': {
                    type: 'binary',
                    answer: { value: 'yes', encrypted: false },
                  },
                },
                qPending: {
                  '0x02a2a289d5cde3c7d7b957c7f32299ca35d53526': {
                    type: 'binary',
                    answer: { value: 'no', encrypted: false },
                  },
                },
                qForeignExplicit: {
                  '0x02a2a289d5cde3c7d7b957c7f32299ca35d53526': {
                    type: 'binary',
                    answer: { value: 'no', encrypted: false },
                  },
                },
              },
            },
          };
        }
        if (slug === 'alpha') {
          return {
            84532: {
              questionResponses: {
                q2: {
                  '0xalpha': {
                    type: 'binary',
                    answer: { value: 'no', encrypted: false },
                  },
                },
              },
            },
          };
        }
        return {};
      });

      render(
        <OnePageSession {...buildProps()} isQuestionCacheReady={true} network={{ id: 84532, name: 'Base Sepolia' }} />,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      await act(async () => {
        jest.advanceTimersByTime(150);
      });

      await waitFor(() => {
        expect(screen.getByTestId('polis-report')).toBeInTheDocument();
      });

      const polisCalls = mockPolisReport.mock.calls.map((args) => args[0]).filter(Boolean);
      const latestQuestionResponses = polisCalls[polisCalls.length - 1]?.questionResponses || {};
      expect(Object.keys(latestQuestionResponses).sort()).toEqual(['q1']);
      expect(JSON.stringify(latestQuestionResponses)).not.toContain('0x02a2a289d5cde3c7d7b957c7f32299ca35d53526');
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('moves the full questions title into the top back-button header', async () => {
    const questionsHeaderName = /^Questions$/;

    render(<OnePageSession {...buildProps()} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pile-view-all'));

    const fullHeader = await screen.findByTestId(E2E_TESTIDS.SESSION_QUESTIONS_FULL_HEADER);

    expect(within(fullHeader).getByTestId(E2E_TESTIDS.SESSION_PILE_BACK)).toBeInTheDocument();
    expect(within(fullHeader).getByRole('heading', { name: questionsHeaderName })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: questionsHeaderName })).toHaveLength(1);
    const fullProps = mockSurveyPage.mock.calls
      .map(([props]) => props)
      .filter((props) => !props.minifiedMode)
      .at(-1);
    expect(presentFixture(fullProps).questionCountTarget).toBeInstanceOf(HTMLElement);
    if (fullProps?.questionCountTarget == null) throw new Error('Expected the full questions title target');
    expect(within(fullHeader).getByRole('heading', { name: questionsHeaderName })).toContainElement(
      fullProps.questionCountTarget,
    );
    fireEvent.click(within(fullHeader).getByTestId(E2E_TESTIDS.SESSION_PILE_BACK));
    await screen.findByTestId('survey-page-pile');
    expect(presentFixture(presentFixture(fullProps).questionCountTarget).isConnected).toBe(false);
  });

  it('keeps the full-question back arrow fully opaque while the label remains muted', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const backButtonBlock = extractMediaBlock(scss, '.pileBackButton {');

    expect(backButtonBlock).toContain('opacity: 1;');
    expect(backButtonBlock).toMatch(/svg\s*{[^}]*opacity:\s*1;/);
    expect(backButtonBlock).toMatch(/span\s*{[^}]*opacity:\s*0\.6;/);
  });

  it('uses a two-up sections grid when only groups and results are visible', async () => {
    const { container } = render(<OnePageSession {...buildProps()} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();

    const sectionsGrid = container.querySelector(`.${styles.sectionsGrid}`);
    expect(sectionsGrid).not.toBeNull();
    expect(sectionsGrid).toHaveClass(styles.sectionsGridTwoUp);
    expect(screen.queryByText('Documents')).not.toBeInTheDocument();
  });

  it('renders title and subtitle text for section headers', async () => {
    render(<OnePageSession {...buildProps()} />);

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    expect(screen.getByText(t('sbts'))).toHaveClass(styles.sectionHeaderTitle);
    expect(screen.getByText('Join or Create')).toHaveClass(styles.sectionHeaderSubtitle);

    fireEvent.click(screen.getByTestId('pile-view-all'));

    const fullHeader = await screen.findByTestId(E2E_TESTIDS.SESSION_QUESTIONS_FULL_HEADER);
    expect(within(fullHeader).getByText('Questions')).toHaveClass(styles.sectionHeaderTitle);
    expect(within(fullHeader).queryByText('Answer or Add')).not.toBeInTheDocument();
    expect(fullHeader.querySelector(`.${styles.sectionHeaderSubtitle}`)).toBeNull();
  });

  it('renders the Context header title and View subtitle with the shared section header classes', async () => {
    render(
      <OnePageSession
        {...buildProps()}
        slug="demo"
        sessionConfig={{
          ...buildProps().sessionConfig,
          slug: 'demo',
          sessionName: 'Context Engine',
          networkChainId: 11155420,
        }}
      />,
    );

    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    const contextHeader = screen.getByTestId('ce-demo-documents-toggle');
    const contextTitle = within(contextHeader).getByText('Context');
    const contextSubtitle = within(contextHeader).getByText('View');
    const contextTextWrap = contextTitle.closest(`.${styles.sectionHeaderText}`);

    expect(contextTitle).toHaveClass(styles.sectionHeaderTitle);
    expect(contextSubtitle).toHaveClass(styles.sectionHeaderSubtitle);
    expect(contextTextWrap).toBeTruthy();
    expect(presentFixture(contextTextWrap).parentElement).toBe(contextHeader);
  });

  it('hides section subtitles while expanded and restores them when collapsed', async () => {
    render(
      <OnePageSession
        {...buildProps()}
        slug="demo"
        sessionConfig={{ ...buildProps().sessionConfig, slug: 'demo', sessionName: 'Context Engine' }}
      />,
    );
    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    for (const [testId, subtitle] of [
      [E2E_TESTIDS.SESSION_GROUPS_TOGGLE, 'Join or Create'],
      ['ce-demo-documents-toggle', 'View'],
      [E2E_TESTIDS.SESSION_RESULTS_TOGGLE, 'View'],
    ]) {
      const header = screen.getByTestId(testId);
      expect(within(header).getByText(subtitle)).toBeInTheDocument();
      fireEvent.click(header);
      expect(within(header).queryByText(subtitle)).not.toBeInTheDocument();
      fireEvent.click(header);
      expect(within(header).getByText(subtitle)).toBeInTheDocument();
    }
  });

  it('opens and closes each section with a button a keyboard can reach', async () => {
    render(
      <OnePageSession
        {...buildProps()}
        slug="demo"
        sessionConfig={{ ...buildProps().sessionConfig, slug: 'demo', sessionName: 'Context Engine' }}
      />,
    );
    expect(await screen.findByTestId('survey-page-pile')).toBeInTheDocument();
    for (const [testId, title] of [
      [E2E_TESTIDS.SESSION_GROUPS_TOGGLE, /^Groups/],
      ['ce-demo-documents-toggle', /^Context/],
      [E2E_TESTIDS.SESSION_RESULTS_TOGGLE, /^Results/],
    ] as const) {
      const toggle = () => within(screen.getByTestId(testId)).getByRole('button', { name: title });
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle());
      expect(toggle()).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(toggle());
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    }
  });

  it('keeps both words in compact expandable-section headings at the same size', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const compactSectionHeaderBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 601px) and (max-width: 767px)',
      '.sectionHeader .sectionHeaderSubtitle',
    );

    expect(compactSectionHeaderBlock).toMatch(/\.sectionHeader \.sectionHeaderSubtitle\s*{[^}]*font-size:\s*1em;/);
  });

  it('preserves the original default-theme section header typography hierarchy', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const sectionHeaderBlock = extractMediaBlock(scss, '.sectionHeader {');
    const sectionHeaderTitleBlock = extractMediaBlock(scss, '.sectionHeaderTitle {');
    const sectionHeaderSubtitleBlock = extractMediaBlock(scss, '.sectionHeaderSubtitle {');
    const classicThemeBlock = extractMediaBlock(
      scss,
      '@container ce-theme style(--ce-layout-profile: desktop-window)',
      '.sectionsGrid .sectionContainer',
    );

    expect(sectionHeaderBlock).toContain('font-family: var(--ce-font-body);');
    expect(sectionHeaderBlock).toContain('font-size: 2rem;');
    expect(sectionHeaderBlock).toContain('font-weight: bold;');
    expect(sectionHeaderBlock).toContain('color: color-mix(in srgb, var(--ce-text-inverse) 75%, transparent);');
    expect(sectionHeaderTitleBlock).toContain('color: var(--ce-panel-text);');
    expect(sectionHeaderSubtitleBlock).toContain('font-size: 0.63em;');
    expect(sectionHeaderSubtitleBlock).toContain('font-weight: 600;');
    expect(sectionHeaderSubtitleBlock).toContain('color: var(--ce-panel-text-muted);');
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\)\s*{[\s\S]*?\.sectionsGrid \.sectionHeader\s*{[\s\S]*?font-family:\s*var\(--ce-font-ui\);[\s\S]*?font-size:\s*1rem;/,
    );
    expect(classicThemeBlock).toMatch(/\.sectionsGrid \.sectionHeaderTitle\s*{\s*font-size:\s*1\.35rem;\s*}/);
    expect(classicThemeBlock).toMatch(
      /\.sectionsGrid \.sectionHeaderSubtitle\s*{\s*font-size:\s*1rem;\s*font-weight:\s*400;\s*}/,
    );
    expect(classicThemeBlock).toMatch(/\.sectionsGrid \.sectionToggleIcon\s*{[^}]*opacity:\s*0\.5;/);
  });

  it('flattens only the Classic 95 Questions explorer outer shell', async () => {
    render(<OnePageSession {...buildProps()} />);

    fireEvent.click(await screen.findByTestId('pile-view-all'));
    const questionsExplorer = await screen.findByTestId('survey-page-full');
    const questionsSection = questionsExplorer.closest(`.${styles.sectionContainer}`);
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const classicShell = extractMediaBlock(
      scss,
      '@container ce-theme style(--ce-layout-profile: desktop-window)',
      '.questionsSectionContainer {',
    );

    expect(questionsSection).toHaveClass(styles.questionsSectionContainer);
    expect(classicShell).toContain('background: transparent;');
    expect(classicShell).toContain('border: 0;');
    expect(classicShell).toContain('border-radius: 0;');
    expect(classicShell).toContain('box-shadow: none;');
    expect(classicShell).toContain('padding: 0;');
  });

  it('keeps expanded Questions overflow visible so its toolbar can stick to the page scroll', async () => {
    render(<OnePageSession {...buildProps()} />);

    fireEvent.click(await screen.findByTestId('pile-view-all'));
    const questionsExplorer = await screen.findByTestId('survey-page-full');
    const questionsContent = questionsExplorer.closest(`.${styles.miniSectionContent}`);
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const questionsContentBlock = extractMediaBlock(scss, '.questionsSectionContent {');

    expect(questionsContent).toHaveClass(styles.questionsSectionContent);
    expect(questionsContentBlock).toContain('overflow: visible;');
  });

  it('removes the top inset from the expanded Questions section', async () => {
    render(<OnePageSession {...buildProps()} />);

    fireEvent.click(await screen.findByTestId('pile-view-all'));
    const questionsExplorer = await screen.findByTestId('survey-page-full');
    const questionsSection = questionsExplorer.closest(`.${styles.sectionContainer}`);
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');

    expect(questionsSection).toHaveClass(styles.questionsSectionContainer);
    expect(scss).toMatch(/\.questionsSectionContainer\s*{[^}]*padding-top:\s*0;/);
  });

  it('keeps Classic 95 group-card link controls frameless without changing the default control recipe', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const defaultLinkControl = extractMediaBlock(scss, '.workerGroupCardLinkButton {');
    const classicTheme = extractMediaBlock(
      scss,
      '@container ce-theme style(--ce-layout-profile: desktop-window)',
      '.workerGroupCardLinkButton,',
    );

    expect(defaultLinkControl).toContain('border: 1px solid transparent;');
    expect(defaultLinkControl).toMatch(
      /&:focus-visible\s*{[\s\S]*?outline:\s*2px dotted var\(--ce-focus-ring\);[\s\S]*?outline-offset:\s*2px;/,
    );
    expect(classicTheme).toMatch(
      /\.workerGroupCardLinkButton,\s*\.workerGroupCardLinkButton:active\s*{[\s\S]*?border:\s*0 !important;[\s\S]*?background:\s*transparent;[\s\S]*?box-shadow:\s*none !important;/,
    );
    expect(classicTheme).toMatch(
      /\.workerGroupCardLinkButton:focus-visible\s*{[\s\S]*?outline:\s*2px dotted var\(--ce-focus-ring\);/,
    );
  });

  it('removes only the Classic 95 nested group-card image frame', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const sharedSbtScss = fs.readFileSync(path.join(__dirname, '../SBTs/SBTPage.module.scss'), 'utf8');
    const defaultImageFrame = extractMediaBlock(sharedSbtScss, '.miniImageContainer {');
    const classicTheme = extractMediaBlock(
      scss,
      '@container ce-theme style(--ce-layout-profile: desktop-window)',
      '.workerGroupCardImageContainer {',
    );

    expect(defaultImageFrame).toContain('border: 1px solid');
    expect(classicTheme).toMatch(
      /\.workerGroupCardImageContainer\s*{[\s\S]*?border:\s*0 !important;[\s\S]*?border-radius:\s*0;[\s\S]*?box-shadow:\s*none !important;/,
    );
  });

  it('removes the session group-card outer border without changing shared SBT cards', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const sharedSbtScss = fs.readFileSync(path.join(__dirname, '../SBTs/SBTPage.module.scss'), 'utf8');
    const workerGroupCard = extractMediaBlock(scss, '.workerGroupCard {');
    const sharedSbtCard = extractMediaBlock(sharedSbtScss, '.sbtItem {');

    expect(workerGroupCard).toContain('border: 0;');
    expect(sharedSbtCard).toContain('border: 1px solid $card-border;');
  });

  it('keeps section-card headers inline through 767px without pulling full phone layout onto tablets', () => {
    const scss = fs.readFileSync(path.join(__dirname, 'OnePageSession.module.scss'), 'utf8');
    const phoneBlock = extractMediaBlock(scss, '@media only screen and (max-width: 600px)', '.onePageDemoContainer');
    const smallTabletBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 601px) and (max-width: 767px)',
      '.sectionHeader {',
    );
    const classicSmallTabletBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 601px) and (max-width: 767px)',
      '@container ce-theme style(--ce-layout-profile: desktop-window)',
    );
    const tabletBlock = extractMediaBlock(
      scss,
      '@media only screen and (min-width: 768px) and (max-width: 1024px)',
      '.onePageDemoContainer',
    );
    const resultsTabletBlock = extractMediaBlock(
      scss,
      '@media only screen and (max-width: 1024px)',
      '.resultsModeActionsScroller',
    );
    const sectionContainerBlock = extractMediaBlock(scss, '.sectionContainer {');
    const sectionHeaderRowBlock = extractMediaBlock(scss, '.sectionHeaderRow {');
    const sectionActionsScrollerBlock = extractMediaBlock(scss, '.sectionHeaderActionsScroller {');
    const miniContentBlock = extractMediaBlock(scss, '.miniSectionContent {');
    const documentsHeaderBlock = extractMediaBlock(scss, '.documentsSectionHeader {');
    const documentsContentBlock = extractMediaBlock(scss, '\n.documentsSectionContent {');
    const sectionsGridBlock = extractMediaBlock(scss, '.sectionsGrid {');

    expect(sectionContainerBlock).toContain('box-sizing: border-box;');
    expect(sectionContainerBlock).toContain('max-width: 100%;');
    expect(sectionContainerBlock).toContain('min-width: 0;');
    expect(sectionContainerBlock).toContain('background-color: var(--ce-card-bg);');
    expect(sectionContainerBlock).toContain('border: 1px solid var(--ce-card-border);');
    expect(sectionHeaderRowBlock).toContain('max-width: 100%;');
    expect(sectionHeaderRowBlock).toContain('min-width: 0;');
    expect(sectionActionsScrollerBlock).toContain('box-sizing: border-box;');
    expect(sectionActionsScrollerBlock).toContain('max-width: 100%;');
    expect(documentsHeaderBlock).toContain('flex: 0 1 auto;');
    expect(documentsHeaderBlock).toContain('width: auto;');
    expect(documentsHeaderBlock).not.toContain('width: 100%;');
    expect(documentsContentBlock).toContain('margin-top: 10px;');
    expect(documentsContentBlock).toContain('padding-top: 0;');
    expect(miniContentBlock).toContain('box-sizing: border-box;');
    expect(miniContentBlock).toContain('max-width: 100%;');
    expect(miniContentBlock).toContain('min-width: 0;');
    expect(miniContentBlock).toContain('overflow-x: auto;');
    expect(sectionsGridBlock).toContain('max-width: 100%;');
    expect(sectionsGridBlock).toContain('min-width: 0;');
    expect(resultsTabletBlock).toContain('.resultsModeActionsScroller {');
    expect(resultsTabletBlock).toContain('max-width: 100%;');
    expect(resultsTabletBlock).toContain('overflow-x: auto;');
    expect(resultsTabletBlock).toContain('overflow-y: hidden;');
    expect(phoneBlock).toContain('.sectionContainer');
    expect(phoneBlock).toContain('border: none;');
    expect(phoneBlock).toContain('.sectionHeader .sectionHeaderSubtitle {');
    expect(phoneBlock).toContain('font-size: 1em;');
    expect(phoneBlock).toContain('font-weight: inherit;');
    expect(phoneBlock).toContain('color: var(--ce-panel-text-muted);');
    expect(phoneBlock).toContain('.sectionHeader {');
    expect(phoneBlock).toContain('align-items: center;');
    expect(phoneBlock).toContain('.documentsSectionHeader {');
    expect(phoneBlock).toContain('width: 100%;');
    expect(phoneBlock).not.toContain('.documentsSectionHeaderText');
    expect(phoneBlock).not.toContain('.documentsSectionHeaderTitleRow');
    expect(phoneBlock).not.toContain('.documentsSectionHeaderMain');
    expect(phoneBlock).not.toContain('.documentsSectionHeaderMeta');
    expect(phoneBlock).toContain('.pileHeaderRow {');
    expect(phoneBlock).toContain('flex-wrap: nowrap;');
    expect(phoneBlock).toContain('.pileHeaderTitleWrap {');
    expect(phoneBlock).toContain('width: auto;');
    expect(phoneBlock).toContain('font-size: clamp(1.25rem, 4.7vw, 1.55rem);');
    expect(smallTabletBlock).toContain('.sectionHeader {');
    expect(smallTabletBlock).toContain('align-items: center;');
    expect(smallTabletBlock).toContain('.documentsSectionHeader {');
    expect(smallTabletBlock).toContain('width: 100%;');
    expect(smallTabletBlock).toContain('font-size: 1.6em;');
    expect(smallTabletBlock).toContain('.sectionHeader .sectionHeaderText {');
    expect(smallTabletBlock).toContain('flex-direction: row;');
    expect(smallTabletBlock).toContain('align-items: center;');
    expect(smallTabletBlock).toContain('gap: 6px 12px;');
    expect(smallTabletBlock).toContain('.sectionHeader .sectionHeaderSubtitle {');
    expect(smallTabletBlock).toContain('font-size: 1em;');
    expect(smallTabletBlock).toContain('font-weight: inherit;');
    expect(smallTabletBlock).toContain('color: var(--ce-panel-text-muted);');
    expect(smallTabletBlock).not.toContain('.documentsSectionHeaderText');
    expect(smallTabletBlock).not.toContain('.documentsSectionHeaderTitleRow');
    expect(smallTabletBlock).not.toContain('.documentsSectionHeaderMain');
    expect(smallTabletBlock).not.toContain('.documentsSectionHeaderMeta');
    expect(smallTabletBlock).toContain('.pileHeaderRow {');
    expect(smallTabletBlock).toContain('flex-wrap: nowrap;');
    expect(smallTabletBlock).toContain('.pileHeaderTitleWrap {');
    expect(smallTabletBlock).toContain('width: auto;');
    expect(smallTabletBlock).toContain('font-size: clamp(1.35rem, 4.2vw, 1.75rem);');
    expect(smallTabletBlock).not.toContain('.sectionContainer');
    expect(classicSmallTabletBlock).toContain('.sectionsGrid .sectionHeader {');
    expect(classicSmallTabletBlock).toContain('align-items: flex-start;');
    expect(classicSmallTabletBlock).toContain('.sectionsGrid .sectionHeaderText {');
    expect(classicSmallTabletBlock).toContain('flex-direction: column;');
    expect(classicSmallTabletBlock).toContain('align-items: flex-start;');
    expect(classicSmallTabletBlock).toContain('flex-wrap: nowrap;');
    expect(classicSmallTabletBlock).toContain('gap: 3px;');
    expect(classicSmallTabletBlock).toContain('.sectionsGrid .sectionHeaderSubtitle {');
    expect(classicSmallTabletBlock).toContain('font-size: 1rem;');
    expect(classicSmallTabletBlock).not.toContain('opacity');
    expect(tabletBlock).toContain('.pileHeaderRow {');
    expect(tabletBlock).toContain('flex-wrap: nowrap;');
    expect(tabletBlock).toContain('.pileHeaderTitleWrap {');
    expect(tabletBlock).toContain('width: auto;');
    expect(tabletBlock).toContain('font-size: clamp(1.4rem, 3.2vw, 1.9rem);');
    expect(scss).toMatch(
      /@media only screen and \(min-width:\s*768px\) and \(max-width:\s*1024px\)\s*{[\s\S]*?\.sectionHeader \.sectionHeaderText\s*{[\s\S]*?flex-direction:\s*column;[\s\S]*?align-items:\s*flex-start;/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\)\s*{[\s\S]*?\.sectionsGrid \.sectionExpanded \.sectionHeaderRow\s*{[\s\S]*?align-items:\s*center;[\s\S]*?gap:\s*8px 12px;/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\)\s*{[\s\S]*?\.sectionsGrid \.sectionExpanded \.sectionHeader\s*{[\s\S]*?flex:\s*1 1 180px;[\s\S]*?width:\s*auto;/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\)\s*{[\s\S]*?\.sectionsGrid \.sectionExpanded \.sectionHeaderActionsScroller\s*{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?width:\s*auto;[\s\S]*?max-width:\s*100%;[\s\S]*?padding-left:\s*0;/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\)\s*{[\s\S]*?\.sectionsGrid \.sectionExpanded \.resultsModeActionsScroller\s*{[\s\S]*?flex:\s*0 0 100%;[\s\S]*?justify-content:\s*flex-start;[\s\S]*?width:\s*100%;[\s\S]*?max-width:\s*100%;[\s\S]*?min-width:\s*0;/,
    );
    expect(scss).toMatch(
      /@container ce-theme style\(--ce-layout-profile: desktop-window\)\s*{[\s\S]*?\.sectionsGrid \.sectionExpanded \.resultsModeActions\s*{[\s\S]*?display:\s*flex;[\s\S]*?min-width:\s*max-content;/,
    );
  });

  it('shows groups header actions only while expanded and drives embedded create state from the header', async () => {
    render(<OnePageSession {...buildProps()} />);

    expect(screen.queryByRole('button', { name: /^View All$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Create$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(t('sbts')));

    await waitFor(() => {
      expect(screen.getByTestId('sbts-page')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /^View All$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create$/i })).toBeInTheDocument();

    const sbtPropsBeforeToggle = mockSBTsPage.mock.calls.map((args) => args[0]).filter(Boolean);
    expect(sbtPropsBeforeToggle[sbtPropsBeforeToggle.length - 1]?.hideMiniActionRow).toBe(true);
    expect(sbtPropsBeforeToggle[sbtPropsBeforeToggle.length - 1]?.showCreateGroupAboveFeatured).toBe(true);
    expect(sbtPropsBeforeToggle[sbtPropsBeforeToggle.length - 1]?.showCreateGroupExternal).toBe(false);
    expect(sbtPropsBeforeToggle[sbtPropsBeforeToggle.length - 1]?.preferCacheBackedFeaturedCards).toBe(true);
    expect(sbtPropsBeforeToggle[sbtPropsBeforeToggle.length - 1]?.sbtScanProgressBySlug).toEqual({});

    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Exit$/i })).toBeInTheDocument();
    });

    const sbtPropsAfterToggle = mockSBTsPage.mock.calls.map((args) => args[0]).filter(Boolean);
    expect(sbtPropsAfterToggle[sbtPropsAfterToggle.length - 1]?.showCreateGroupAboveFeatured).toBe(true);
    expect(sbtPropsAfterToggle[sbtPropsAfterToggle.length - 1]?.showCreateGroupExternal).toBe(true);
  });

  it('uses worker-native groups without contract controls for Cloudflare-canonical sessions', async () => {
    const workerSessionConfig = {
      ...buildProps().sessionConfig,
      slug: 'demo-sh',
      corsWorkerUrl: 'https://demo-sh-worker.example',
      adminAddress: '0x00000000000000000000000000000000000000aa',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    render(
      <OnePageSession
        {...buildProps()}
        slug="demo-sh"
        account="0x00000000000000000000000000000000000000aa"
        sessionConfig={workerSessionConfig}
      />,
    );

    fireEvent.click(screen.getByText(t('sbts')));
    expect(await screen.findByTestId('worker-session-groups-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('sbts-page')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^View All$/i })).not.toBeInTheDocument();
    expect(
      screen.getByText('Use groups to organize people and manage access to shared content and tools.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));
    await waitFor(() =>
      expect(mockWorkerSessionGroupsPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({ sessionSlug: 'demo-sh', showCreate: true }),
      ),
    );
    expect(mockSBTsPage).not.toHaveBeenCalled();
  });

  it('projects a normal /session/demo-sh route without legacy blockchain context', async () => {
    const priorUrl = window.location.href;
    const workerSessionConfig = {
      ...buildProps().sessionConfig,
      slug: 'demo-sh',
      networkChainId: 11155420,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    try {
      window.history.replaceState({}, '', '/session/demo-sh');
      render(
        <OnePageSession
          {...buildProps()}
          slug="demo-sh"
          network={{ id: 11155420, name: 'OP Sepolia' }}
          sessionConfig={workerSessionConfig}
        />,
      );

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_RESULTS_TOGGLE));
      await waitFor(() => expect(mockPolisReport).toHaveBeenCalled());
      const latestReportProps = mockPolisReport.mock.calls[mockPolisReport.mock.calls.length - 1]?.[0];
      expect(latestReportProps.networkChainId).toBeNull();
      expect(latestReportProps.network).toEqual(expect.objectContaining({ id: null, chainId: null }));
      expect(window.location.pathname).toBe('/session/demo-sh');
      expect(window.location.search).not.toContain('worker=');
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });

  it.each(['registry', 'worker_canonical'])(
    'passes demo questions with the correct %s draft identity to both surfaces',
    async (authorityMode) => {
      const questionSlug = authorityMode === 'worker_canonical' ? 'demo-sh' : 'demo';
      const demoSessionConfig = {
        ...buildProps().sessionConfig,
        slug: authorityMode === 'worker_canonical' ? 'demo-sh' : '',
        ...(authorityMode === 'worker_canonical'
          ? { sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE) }
          : {}),
        sessionName: 'Context Engine',
        networkChainId: 11155420,
        autoFeatureSBTsBySessionSlug: false,
      };

      const { rerender } = render(
        <OnePageSession {...buildProps()} slug="demo" questionSessionSlug="" sessionConfig={demoSessionConfig} />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });

      const pileProps = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((props) => props?.minifiedMode === 'pile')
        .pop();
      expect(pileProps?.sessionSlug).toBe(questionSlug);
      expect(pileProps?.questionPool).toHaveLength(42);
      expect(pileProps?.questionPool?.[0]).toEqual(
        expect.objectContaining({
          source: 'demo-polis-data',
          sessionSlug: questionSlug,
          sessionSlugExplicit: true,
        }),
      );

      rerender(
        <OnePageSession
          {...buildProps()}
          slug="demo"
          questionSessionSlug=""
          routeQuestionsOpen={true}
          sessionConfig={demoSessionConfig}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
      });

      const fullProps = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((props) => props?.miniMode === true)
        .pop();
      expect(fullProps?.sessionSlug).toBe(questionSlug);
      expect(fullProps?.questionPool).toHaveLength(42);
    },
  );

  it('uses the display slug for embedded groups on the built-in demo route', async () => {
    const demoSessionConfig = {
      ...buildProps().sessionConfig,
      slug: '',
      sessionName: 'Context Engine',
      networkChainId: 11155420,
    };
    render(<OnePageSession {...buildProps()} slug="demo" questionSessionSlug="" sessionConfig={demoSessionConfig} />);

    fireEvent.click(screen.getByText(t('sbts')));

    await waitFor(() => {
      expect(screen.getByTestId('sbts-page')).toBeInTheDocument();
    });

    const latestSbtProps = mockSBTsPage.mock.calls
      .map((args) => args[0])
      .filter(Boolean)
      .pop();
    expect(latestSbtProps?.sessionSlug).toBe('demo');
    expect(latestSbtProps?.requireExplicitAutoFeatureSessionSlug).toBe(true);
    expect(latestSbtProps?.sessionConfig).toEqual(
      expect.objectContaining({
        slug: 'demo',
      }),
    );
    expect(
      readCacheFixture(latestSbtProps, [
        ['sessionConfig', true],
        ['autoFeatureSBTsBySessionSlug', true],
      ]),
    ).not.toBe(true);
  });

  it('preserves demo-1 embedded groups featured list and auto-feature policy', async () => {
    const featuredSbt = '0x29563ff3aCC8AFb220D810F8022218095e25C1f6';
    const demoSessionConfig = {
      ...buildProps().sessionConfig,
      slug: 'demo-1',
      sessionName: 'Demo Session',
      networkChainId: 11155420,
      defaultFeaturedSBTs: [featuredSbt],
      autoFeatureSBTsBySessionSlug: false,
    };

    render(
      <OnePageSession
        {...buildProps()}
        slug="demo-1"
        questionSessionSlug="demo-1"
        defaultFeaturedSBTs={[featuredSbt]}
        sessionConfig={demoSessionConfig}
      />,
    );

    fireEvent.click(screen.getByText(t('sbts')));

    await waitFor(() => {
      expect(screen.getByTestId('sbts-page')).toBeInTheDocument();
    });

    const latestSbtProps = mockSBTsPage.mock.calls
      .map((args) => args[0])
      .filter(Boolean)
      .pop();
    expect(latestSbtProps?.sessionSlug).toBe('demo-1');
    expect(latestSbtProps?.defaultFeaturedSBTs).toEqual([featuredSbt]);
    expect(latestSbtProps?.requireExplicitAutoFeatureSessionSlug).toBe(true);
    expect(latestSbtProps?.sessionConfig).toEqual(
      expect.objectContaining({
        slug: 'demo-1',
        autoFeatureSBTsBySessionSlug: false,
      }),
    );
  });

  it('keeps /session/demo on the canonical fixture when routed source slug is demo', async () => {
    const priorUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/session/demo');
    const demoSessionConfig = {
      ...buildProps().sessionConfig,
      slug: 'demo',
      sessionName: 'Context Engine',
      networkChainId: 11155420,
      autoFeatureSBTsBySessionSlug: false,
    };

    try {
      render(
        <OnePageSession {...buildProps()} slug="demo" questionSessionSlug="demo" sessionConfig={demoSessionConfig} />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-pile')).toBeInTheDocument();
      });

      const pileProps = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((props) => props?.minifiedMode === 'pile')
        .pop();
      expect(pileProps?.sessionSlug).toBe('demo');
      expect(pileProps?.questionPool).toHaveLength(42);

      fireEvent.click(screen.getByText(t('sbts')));

      await waitFor(() => {
        expect(screen.getByTestId('sbts-page')).toBeInTheDocument();
      });

      const latestSbtProps = mockSBTsPage.mock.calls
        .map((args) => args[0])
        .filter(Boolean)
        .pop();
      expect(latestSbtProps?.sessionSlug).toBe('demo');
      expect(latestSbtProps?.requireExplicitAutoFeatureSessionSlug).toBe(true);
      expect(latestSbtProps?.sessionConfig).toEqual(
        expect.objectContaining({
          slug: 'demo',
          autoFeatureSBTsBySessionSlug: false,
        }),
      );
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });

  it('passes canonical Polis demo questions to direct /session/demo/questions route renders', async () => {
    const priorUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.history.replaceState({}, '', '/session/demo/questions');
    const demoSessionConfig = {
      ...buildProps().sessionConfig,
      slug: 'demo',
      sessionName: 'Context Engine',
      networkChainId: 11155420,
    };

    try {
      render(
        <OnePageSession
          {...buildProps()}
          slug="demo"
          questionSessionSlug="demo"
          routeQuestionsOpen={true}
          sessionConfig={demoSessionConfig}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('survey-page-full')).toBeInTheDocument();
      });

      const fullProps = mockSurveyPage.mock.calls
        .map((args) => args[0])
        .filter((props) => props?.miniMode === true)
        .pop();
      expect(fullProps?.sessionSlug).toBe('demo');
      expect(fullProps?.questionPool).toHaveLength(42);
      expect(fullProps?.questionPool?.[0]).toEqual(
        expect.objectContaining({
          source: 'demo-polis-data',
          sessionSlug: 'demo',
          sessionSlugExplicit: true,
        }),
      );
    } finally {
      window.history.replaceState({}, '', priorUrl || '/');
    }
  });
});
