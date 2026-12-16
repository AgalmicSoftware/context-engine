import React from 'react';
import { fetchWorkerWithAuth } from '../../utilities/worker/workerAuth.js';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import PolisReport, {
  applyFilterStateToAggregator,
  buildClusterAnalysisDataKey,
  buildPolisReportPdfFilename,
  buildPolisParticipantProfileHref,
  buildPrecomputedDemoClusterState,
  buildRatingMatrixFromRealData,
  buildRatingMatrixFromDemo,
  formatBlockchainNetworkLabel,
  getRenderableParticipantList,
  getPolisHistoricalParticipantAvatar,
  getPolisDemoDatasetForSlug,
  normalizePolisBinaryVote,
  OPINION_GROUPS_TOOLTIP_TEXT,
  PARTICIPANTS_GRAPH_TOOLTIP_TEXT,
  POLIS_CLUSTER_COLORS,
  REPORT_DEFAULT_EMBEDDING_LABEL,
  REPORT_DEFAULT_EMBEDDING_TOOLTIP_TEXT,
  resolveExploratoryClusterCount,
  resolveJsPdfConstructor,
  resolvePrecomputedClusterDifference,
  shouldAutoEnablePolisDemoData,
} from './PolisReport';
import { buildReportResponseStats } from './polisReportAnswers';
import { firstAnswerTimes, orderByFirstAnswer } from './polisReportRuntime';
import { useSessionNames } from '../../utilities/session/useSessionNames';
import {
  buildUmapParticipantData,
  clusterExploratoryPoints,
  polisAgentLabel,
  rememberClusterAnalysis,
} from './polisReportRuntime';
import { CHART_SERIES_COLORS } from '../../utilities/ui/chartColors';
import { clusterUMAPPointsKmeans, doUMAP } from '../../utilities/survey/consensusMath';
import {
  computePolisCommentStats,
  computePolisConversationMath,
  findRepresentativeQuestions,
} from '../../utilities/survey/consensusReportMath.js';
import { analyzeClusterOpinions } from '../../utilities/ai/aiClient.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as sessionScanScope from '../../utilities/session/sessionScanScope.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { saveCanvasAsPagedPdf } from '../../utilities/ui/browserPdfExport';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';

jest.mock('html2canvas', () => ({
  __esModule: true,
  default: jest.fn(async () => ({ width: 100, height: 100 })),
}));
jest.mock('jspdf', () => ({ __esModule: true, jsPDF: function JsPdfStub() {} }));
jest.mock('../../utilities/session/useSessionNames', () => ({
  useSessionNames: jest.fn(() => ({ source: null, names: {}, answerNamesShown: true })),
}));
jest.mock('../../utilities/ui/browserPdfExport', () => ({
  ...jest.requireActual('../../utilities/ui/browserPdfExport'),
  saveCanvasAsPagedPdf: jest.fn(),
}));

jest.mock('../../utilities/worker/workerAuth.js', () => ({
  ...jest.requireActual('../../utilities/worker/workerAuth.js'),
  fetchWorkerWithAuth: jest.fn(),
}));

jest.mock('../../utilities/cache/cacheScripts.js', () => ({
  peekCacheSync: jest.fn(() => ({})),
}));

// The real client, so the sponsored analysis tests below reach the Worker; one test replaces its answers.
jest.mock('../../utilities/ai/aiClient.js', () => {
  const actual = jest.requireActual('../../utilities/ai/aiClient.js');
  return { ...actual, analyzeClusterOpinions: jest.fn(actual.analyzeClusterOpinions) };
});

jest.mock('../../utilities/survey/consensusMath', () => ({
  clusterUMAPPointsKmeans: jest.fn((points = []) => new Array(points.length).fill(0)),
  doUMAP: jest.fn((data = []) => data.map((_, index) => [index, index])),
}));

jest.mock('../../utilities/survey/consensusReportMath.js', () => ({
  computePolisConversationMath: jest.fn(() => ({
    stats: {
      nParticipants: 0,
      nComments: 0,
      totalVotes: 0,
      votesPerVoterAvg: 0,
    },
    participantCoords: [],
    statementCoords: [],
    commentStats: [],
    clusterAssignments: [],
    analyticalClusterAssignments: [],
    clusterCount: 0,
    repQuestions: {},
  })),
  computePolisCommentStats: jest.fn((matrix = []) =>
    matrix.map((_, index) => ({
      commentIndex: index,
      extremity: index,
      agrees: 0,
      disagrees: 0,
      unsure: 0,
      total: 0,
    })),
  ),
  findRepresentativeQuestions: jest.fn(() => ({})),
}));

jest.mock('utilities/ui/displayHelpers.js', () => ({
  __esModule: true,
  getShortenedAddress: jest.fn((value) => String(value || '')),
}));

jest.mock('utilities/logging.js', () => ({
  createLogger: jest.fn(() => ({
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  })),
}));

jest.mock('utilities/ui/blockieAvatars.js', () => ({
  generateBlockieDataUrl: jest.fn(() => 'data:image/png;base64,mock-blockie'),
}));

jest.mock('utilities/ui/historicalFigureAvatars.js', () => ({
  getHistoricalFigureAvatarOrBlockie: jest.fn(() => 'data:image/png;base64,mock-avatar'),
}));

jest.mock('../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  default: {},
  getAllSessionSlugs: jest.fn(() => []),
}));

// The Report's Filter opens Raw Results' filter panel; this stand-in shows what the panel is given.
jest.mock('../SurveyTool/QuestionFilter', () => {
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    default: (props) =>
      createElement(
        'div',
        {
          'data-testid': 'report-filter-panel',
          'data-questions': props.questions
            .map((question) => question.prompt)
            .filter(Boolean)
            .join('|'),
          'data-people': Object.entries(props.questionResponses)
            .map(([questionId, people]) => `${questionId}:${Object.keys(people).join(',')}`)
            .join('|'),
        },
        createElement(
          'button',
          { type: 'button', onClick: () => props.onFilterStateChange({ selectedTags: ['housing'] }) },
          'Pick housing',
        ),
      ),
  };
});

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterAll(() => {
  delete global.ResizeObserver;
});

const baseReportProps = {
  questionResponses: {},
  network: { id: 84532 },
  disclaimersActive: false,
  isQuestionCacheReady: true,
  isResponsesCacheReady: true,
};

const seededQuestionResponses = {
  seedQuestion: [
    {
      responder: '0xseed-user',
      questionId: 'seedQuestion',
      response: JSON.stringify({
        type: 'binary',
        prompt: 'Seed prompt',
        answer: { value: 'Agree', encrypted: false },
      }),
    },
  ],
};

const openSettingsRow = () => {
  const btn = screen.queryByLabelText('Show report settings');
  if (btn) fireEvent.click(btn);
};

describe('PolisReport PDF export', () => {
  const account = '0x9999999999999999999999999999999999999999';
  const downloadPdf = async (props) => {
    saveCanvasAsPagedPdf.mockClear();
    const view = render(<PolisReport {...baseReportProps} slug="demo" {...props} />);
    openSettingsRow();
    fireEvent.click(screen.getByRole('button', { name: /Download as PDF/ }));
    await waitFor(() => expect(saveCanvasAsPagedPdf).toHaveBeenCalledTimes(1));
    view.unmount();
    return saveCanvasAsPagedPdf.mock.calls[0][0];
  };

  it('stamps the file with the signed-in exporter, and with no one otherwise', async () => {
    expect((await downloadPdf({ account, loginComplete: true })).exporter).toBe(account);
    expect((await downloadPdf({ account, loginComplete: false })).exporter).toBe('');
  });
});

describe('PolisReport session description', () => {
  const introduction = 'Short questions about institutions and AI.';
  const retiredCopy =
    'Answer any you like, skip the rest, or take the short voice interview. Critique is welcome; answering implies no endorsement of the coalition or RadicalxChange.';

  it.each([
    { slugProps: { sessionSlug: 'rxc-ra-test' }, copy: retiredCopy },
    { slugProps: { slug: 'rxc-ra-test' }, copy: `**${retiredCopy}**` },
  ])('omits retired RxC instructions from the report header', ({ slugProps, copy }) => {
    render(<PolisReport {...baseReportProps} {...slugProps} sessionInfo={`${introduction} ${copy}`} />);
    expect(screen.getByText(introduction, { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(/Answer any you like/)).not.toBeInTheDocument();
  });

  it('keeps descriptions for other sessions unchanged', () => {
    const description = `${introduction} ${retiredCopy}`;
    render(<PolisReport {...baseReportProps} sessionSlug="rxc-test" sessionInfo={description} />);
    expect(screen.getByText(description, { exact: true })).toBeInTheDocument();
  });
});

describe('PolisReport retired settings', () => {
  it('no longer writes the removed address-label toggle to local storage', () => {
    localStorage.removeItem('ceReport_showAddresses');
    render(<PolisReport {...baseReportProps} slug="edge" questionResponses={seededQuestionResponses} />);
    expect(localStorage.getItem('ceReport_showAddresses')).toBeNull();
  });
});

describe('PolisReport report palette', () => {
  it('shares runtime categorical colors with other report charts', () => {
    expect(POLIS_CLUSTER_COLORS).toBe(CHART_SERIES_COLORS);
    expect(POLIS_CLUSTER_COLORS).toHaveLength(10);
  });
});

describe('PolisReport participant profile links', () => {
  it('keeps the report session attached to user and simulated-user profiles', () => {
    expect(
      buildPolisParticipantProfileHref({
        address: '0x1111111111111111111111111111111111111111',
        sessionSlug: 'demo interview',
      }),
    ).toBe('/u/0x1111111111111111111111111111111111111111?session=demo%20interview');
    expect(
      buildPolisParticipantProfileHref({
        displayName: 'Ada Lovelace',
        sessionSlug: 'demo-interview',
        simulated: true,
      }),
    ).toBe('/su/Ada%20Lovelace?session=demo-interview');
  });

  it('links named real participants to their own profile, not a simulated user', () => {
    expect(
      buildPolisParticipantProfileHref({
        address: '0x1111111111111111111111111111111111111111',
        displayName: 'Franklin',
        sessionSlug: 'rxc-ra-test',
      }),
    ).toBe('/u/0x1111111111111111111111111111111111111111?session=rxc-ra-test');
    expect(buildPolisParticipantProfileHref({ displayName: 'Sam Participant', sessionSlug: 'rxc-ra-test' })).toBe('');
  });

  it('shows named real participants with their address blockie and profile link', async () => {
    const addresses = ['1', '2', '3'].map((digit) => `0x${digit.repeat(40)}`);
    const responses = {
      q1: addresses.map((responder, index) => ({
        responder,
        questionId: 'q1',
        response: JSON.stringify({
          type: 'binary',
          prompt: 'Agree?',
          responderName: index === 0 ? 'Franklin' : '',
          answer: { value: index ? 'Disagree' : 'Agree' },
        }),
      })),
    };

    render(<PolisReport {...baseReportProps} slug="rxc-ra-test" questionResponses={responses} />);

    const link = await screen.findByRole('link', { name: /Franklin/ });
    expect(link).toHaveAttribute('href', `/u/${addresses[0]}?session=rxc-ra-test`);
    expect(link.parentElement.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,mock-blockie');
    expect(screen.queryByTestId('ce-polis-participant-avatar-Franklin')).not.toBeInTheDocument();
  });

  it("shows the session's names in place of names answers carried, still marking agents", async () => {
    const addresses = ['1', '2', '3'].map((digit) => `0x${digit.repeat(40)}`);
    const responses = {
      q1: addresses.map((responder, index) => ({
        responder,
        questionId: 'q1',
        response: JSON.stringify({
          type: 'binary',
          prompt: 'Agree?',
          responderName: index === 0 ? 'Franklin' : '',
          ...(index === 2
            ? {
                participant: { kind: 'agent', modelId: 'test-model-1', verification: 'self_reported' },
                recruitment: { source: 'example-commons' },
              }
            : {}),
          answer: { value: index ? 'Disagree' : 'Agree' },
        }),
      })),
    };
    jest.mocked(useSessionNames).mockReturnValue({
      source: { enabled: true, readAll: jest.fn(), setOwn: jest.fn() },
      names: { [addresses[1]]: 'Sam', [addresses[2]]: 'Sam' },
      answerNamesShown: false,
    });

    try {
      render(<PolisReport {...baseReportProps} slug="rxc-ra-test" questionResponses={responses} />);

      // The list shows each label twice: in full, and short for narrow screens.
      expect(await screen.findByRole('link', { name: new RegExp(`^Sam \\(${addresses[1]}\\)`) })).toBeInTheDocument();
      // An agent keeps its name as it is; a robot mark beside it says what its answers claim, on hover or focus.
      const agentRow = screen.getByRole('link', { name: new RegExp(`^Sam \\(${addresses[2]}\\)`) }).parentElement;
      expect(within(agentRow).getByRole('link').textContent).not.toMatch(/agent/);
      const mark = within(agentRow).getByRole('button', {
        name: 'AI agent · test-model-1 · from example-commons · self-reported',
      });
      expect(screen.getAllByRole('button', { name: /^AI agent/ })).toHaveLength(1);
      // A tap or Tab focuses it, which opens its tip; Escape closes it.
      mark.focus();
      expect(mark).toHaveFocus();
      fireEvent.keyDown(mark, { key: 'Escape' });
      expect(mark).not.toHaveFocus();
      expect(screen.queryByText(/Franklin/)).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: new RegExp(`^${addresses[0]}`) })).toBeInTheDocument();
    } finally {
      jest.mocked(useSessionNames).mockReturnValue({ source: null, names: {}, answerNamesShown: true });
    }
  });

  it("shows no name an answer carried while a Worker session's names are unknown", async () => {
    const responder = `0x${'4'.repeat(40)}`;
    const responses = {
      q1: [
        {
          responder,
          questionId: 'q1',
          response: JSON.stringify({
            type: 'binary',
            prompt: 'Agree?',
            responderName: 'Franklin',
            answer: { value: 'Agree' },
          }),
        },
      ],
    };
    jest.mocked(useSessionNames).mockReturnValue({ source: null, names: {}, answerNamesShown: false });

    try {
      render(<PolisReport {...baseReportProps} slug="rxc-ra-test" questionResponses={responses} />);

      expect(await screen.findByRole('link', { name: new RegExp(`^${responder}`) })).toBeInTheDocument();
      expect(screen.queryByText(/Franklin/)).not.toBeInTheDocument();
    } finally {
      jest.mocked(useSessionNames).mockReturnValue({ source: null, names: {}, answerNamesShown: true });
    }
  });

  it('marks each address whose name is still being looked up, until the read comes back', async () => {
    const addresses = ['5', '6', '7'].map((digit) => `0x${digit.repeat(40)}`);
    const responses = {
      q1: addresses.map((responder) => ({
        responder,
        questionId: 'q1',
        response: JSON.stringify({ type: 'binary', prompt: 'Agree?', answer: { value: 'Agree' } }),
      })),
    };
    const names = (status, named = {}) => ({ status, source: null, names: named, answerNamesShown: false });
    const rows = () => [screen.getByTitle(/^Sam \(/), screen.getByTitle(addresses[1]), screen.getByTitle(addresses[2])];
    jest.mocked(useSessionNames).mockReturnValue(names('pending', { [addresses[0]]: 'Sam' }));

    try {
      const view = render(<PolisReport {...baseReportProps} slug="names-fixture" questionResponses={responses} />);
      await screen.findByRole('link', { name: new RegExp(`^${addresses[1]}`) });
      const marked = rows().map((row) => within(row).queryAllByRole('img', { name: 'Looking up name' }).length);
      // A name already in hand needs no mark; each address still waiting has one.
      expect(marked).toEqual([0, 1, 1]);

      for (const status of ['named', 'empty', 'failed', 'unavailable']) {
        jest.mocked(useSessionNames).mockReturnValue(names(status));
        view.rerender(<PolisReport {...baseReportProps} slug="names-fixture" questionResponses={responses} />);
        expect(screen.queryAllByRole('img', { name: 'Looking up name' })).toHaveLength(0);
        expect(screen.getByRole('link', { name: new RegExp(`^${addresses[1]}`) })).toBeInTheDocument();
      }
    } finally {
      jest.mocked(useSessionNames).mockReturnValue({ source: null, names: {}, answerNamesShown: true });
    }
  });

  it('keeps simulated-user links and portraits for the built-in demo participants', async () => {
    const participant = getPolisDemoDatasetForSlug('demo').participantsVotes.find((entry) => entry?.xid);

    render(<PolisReport {...baseReportProps} slug="demo" />);

    const item = await screen.findByTitle(participant.xid);
    expect(within(item).getByRole('link')).toHaveAttribute(
      'href',
      `/su/${encodeURIComponent(participant.xid)}?session=demo`,
    );
    expect(within(item).getByTestId(`ce-polis-participant-avatar-${participant.xid}`)).toHaveAttribute(
      'src',
      'data:image/png;base64,mock-avatar',
    );
  });
});

describe('PolisReport cache read options', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 0,
        nComments: 0,
        totalVotes: 0,
        votesPerVoterAvg: 0,
      },
      participantCoords: [],
      statementCoords: [],
      commentStats: [],
      clusterAssignments: [],
      analyticalClusterAssignments: [],
      clusterCount: 0,
      repQuestions: {},
    });
  });

  it('plots one participant without calling UMAP', () => {
    const point = { x: 0, y: 0, index: 0 };
    computePolisConversationMath.mockReturnValue({
      stats: { nParticipants: 1, nComments: 1, totalVotes: 1 },
      participantCoords: [point],
      statementCoords: [],
      commentStats: [],
      clusterAssignments: [0],
      clusterCount: 1,
      repQuestions: { 0: [] },
    });
    render(<PolisReport {...baseReportProps} slug="one-voter" questionResponses={seededQuestionResponses} />);
    expect(doUMAP).not.toHaveBeenCalled();
    expect(screen.queryByText('(Not enough participant data to plot.)')).not.toBeInTheDocument();
  });

  it('plots two participants without calling UMAP with an impossible neighbor count', () => {
    const points = [
      { x: -1, y: 0, index: 0 },
      { x: 1, y: 0, index: 1 },
    ];
    computePolisConversationMath.mockReturnValue({
      stats: { nParticipants: 2, nComments: 1, totalVotes: 2 },
      participantCoords: points,
      statementCoords: [],
      commentStats: [],
      clusterAssignments: [0, 0],
      clusterCount: 1,
      repQuestions: { 0: [] },
    });
    const questionResponses = {
      seedQuestion: [
        seededQuestionResponses.seedQuestion[0],
        { ...seededQuestionResponses.seedQuestion[0], responder: '0xsecond' },
      ],
    };
    render(<PolisReport {...baseReportProps} slug="small-cohort" questionResponses={questionResponses} />);
    expect(doUMAP).not.toHaveBeenCalled();
    expect(screen.queryByText('(Not enough participant data to plot.)')).not.toBeInTheDocument();
  });

  const buildBinaryResponses = (flip = false) =>
    Object.fromEntries(
      ['q1', 'q2', 'q3'].map((qid) => [
        qid,
        ['0x1', '0x2', '0x3', '0x4', '0x5'].map((responder, index) => ({
          responder,
          questionId: qid,
          response: JSON.stringify({
            type: 'binary',
            prompt: `Prompt ${qid}`,
            answer: { value: (index % 2 === 0) !== flip ? 'Agree' : 'Disagree' },
          }),
        })),
      ]),
    );

  it('runs PCA and UMAP once per data load and skips refreshes that change nothing', async () => {
    const responses = buildBinaryResponses();
    const props = { ...baseReportProps, slug: 'umap-refresh', questionResponses: responses };
    const view = render(<PolisReport {...props} questionResponsesNonce={1} />);
    await waitFor(() => expect(doUMAP).toHaveBeenCalled());
    expect(doUMAP).toHaveBeenCalledTimes(1);
    expect(computePolisConversationMath).toHaveBeenCalledTimes(1);

    // A Worker refresh with no new rows: readiness flips and the nonce bumps.
    view.rerender(<PolisReport {...props} isResponsesCacheReady={false} questionResponsesNonce={1} />);
    view.rerender(<PolisReport {...props} questionResponses={{ ...responses }} questionResponsesNonce={2} />);

    expect(doUMAP).toHaveBeenCalledTimes(1);
    expect(computePolisConversationMath).toHaveBeenCalledTimes(1);
  });

  it('computes UMAP only while the UMAP view is shown', async () => {
    const props = { ...baseReportProps, slug: 'umap-view' };
    const view = render(<PolisReport {...props} questionResponses={buildBinaryResponses()} />);
    await waitFor(() => expect(doUMAP).toHaveBeenCalledTimes(1));
    const select = screen.getByDisplayValue('UMAP');

    fireEvent.change(select, { target: { value: 'POLIS' } });
    view.rerender(<PolisReport {...props} questionResponses={buildBinaryResponses(true)} />);
    expect(computePolisConversationMath).toHaveBeenCalledTimes(2);
    expect(doUMAP).toHaveBeenCalledTimes(1);

    fireEvent.change(select, { target: { value: 'UMAP' } });
    await waitFor(() => expect(doUMAP).toHaveBeenCalledTimes(2));
    fireEvent.change(select, { target: { value: 'SVD' } });
    fireEvent.change(select, { target: { value: 'UMAP' } });
    expect(doUMAP).toHaveBeenCalledTimes(2);
  });

  it('keeps an opened cluster expanded when response data refreshes', () => {
    const math = {
      stats: { nParticipants: 1, nComments: 1, totalVotes: 1 },
      participantCoords: [{ x: 0, y: 0, index: 0 }],
      statementCoords: [],
      commentStats: [],
      clusterAssignments: [0],
      clusterCount: 1,
      repQuestions: { 0: [] },
    };
    computePolisConversationMath.mockReturnValue(math);
    const props = { ...baseReportProps, slug: 'refresh-cohort', questionResponses: seededQuestionResponses };
    const { rerender } = render(<PolisReport {...props} questionResponsesNonce={1} />);
    fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });
    fireEvent.click(screen.getByText('Cluster 0'));
    expect(screen.getByText('No representative questions found for cluster 0')).toBeInTheDocument();
    computePolisConversationMath.mockReturnValue({ ...math });
    rerender(<PolisReport {...props} questionResponses={{ ...seededQuestionResponses }} questionResponsesNonce={2} />);
    expect(screen.getByText('No representative questions found for cluster 0')).toBeInTheDocument();
  });

  it('normalizes legacy binary vote encodings for real report data', async () => {
    expect(normalizePolisBinaryVote('yes')).toBe(1);
    expect(normalizePolisBinaryVote('no')).toBe(-1);
    expect(normalizePolisBinaryVote('unsure')).toBe(0);

    const legacyQuestionResponses = {
      qLegacy: [
        {
          responder: '0xaaa',
          questionId: 'qLegacy',
          response: JSON.stringify({
            type: 'binary',
            prompt: 'Legacy prompt',
            answer: { value: 'yes', encrypted: false },
          }),
        },
        {
          responder: '0xbbb',
          questionId: 'qLegacy',
          response: JSON.stringify({
            type: 'binary',
            prompt: 'Legacy prompt',
            answer: { value: 'no', encrypted: false },
          }),
        },
        {
          responder: '0xccc',
          questionId: 'qLegacy',
          response: JSON.stringify({
            type: 'binary',
            prompt: 'Legacy prompt',
            answer: { value: 'unsure', encrypted: false },
          }),
        },
      ],
    };

    render(
      <PolisReport
        {...baseReportProps}
        slug="legacy-live"
        questionResponses={legacyQuestionResponses}
        demoDataFirstLoad={false}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByText('No readable responses match the current filters.')).not.toBeInTheDocument();
      expect(computePolisConversationMath).toHaveBeenCalledWith(
        [[1, -1, 0]],
        expect.objectContaining({ qLegacy: 'Legacy prompt' }),
        ['qLegacy'],
        expect.objectContaining({ randomSeed: 42 }),
      );
    });
  });

  it('applies tag and type filters from an identity-matched Worker question cache', () => {
    const sessionConfig = {
      slug: 'worker-session',
      sessionId: `0x${'2'.repeat(32)}`,
      corsWorkerUrl: 'https://polis-worker.example.test',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      storageProfile: {
        backend: 'cloudflare',
        resources: { questions: 'active', surveys: 'active' },
        payloadAccessControl: {
          gate: 'role_gate',
          encryption: 'worker_envelope',
          mode: 'authorized_read',
        },
      },
    };
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: 'worker-session' });
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) => {
      if (namespace !== 'questionsCache' || slug !== 'worker-session') return {};
      return {
        worker: withWorkerCanonicalCacheIdentity(
          {
            questions: {
              qKeep: { tags: ['included'], type: 'binary' },
              qDrop: { tags: ['excluded'], type: 'rating' },
            },
          },
          identity,
        ),
      };
    });

    const out = applyFilterStateToAggregator(
      {
        qKeep: [{ responder: '0xabc', questionId: 'qKeep', response: { answer: { value: 'yes' } } }],
        qDrop: [{ responder: '0xdef', questionId: 'qDrop', response: { answer: { value: 4 } } }],
      },
      { id: null },
      { selectedTags: ['included'], questionTypes: ['binary'] },
      'worker-session',
      sessionConfig,
    );

    expect(out).toEqual({
      qKeep: [{ responder: '0xabc', questionId: 'qKeep', response: { answer: { value: 'yes' } } }],
    });
  });

  it('keeps invalid precomputed cluster difference inputs unavailable', () => {
    expect(resolvePrecomputedClusterDifference(undefined, undefined, undefined)).toBeNull();
    expect(resolvePrecomputedClusterDifference(undefined, 70, 40)).toBe(30);
    expect(resolvePrecomputedClusterDifference(12, undefined, undefined)).toBe(12);
  });

  it('resolves exploratory cluster counts without allowing zero-cluster k-means', () => {
    expect(resolveExploratoryClusterCount({ activeClusterCount: 0, manualClusterCountValue: null })).toBe(0);
    expect(resolveExploratoryClusterCount({ activeClusterCount: 0, manualClusterCountValue: '2' })).toBe(2);
    expect(resolveExploratoryClusterCount({ activeClusterCount: 3, manualClusterCountValue: null })).toBe(3);
  });

  it('excludes seeded demo fixture rows from real report calculations', async () => {
    const mixedQuestionResponses = {
      qFixture: [
        {
          responder: 'demo-participant-1',
          questionId: 'qFixture',
          response: JSON.stringify({
            type: 'binary',
            prompt: 'Fixture prompt',
            source: 'demo-polis-data',
            answer: { value: 'Agree', encrypted: false },
          }),
        },
      ],
      qLive: [
        {
          responder: '0xlive',
          questionId: 'qLive',
          response: JSON.stringify({
            type: 'binary',
            prompt: 'Live prompt',
            answer: { value: 'Disagree', encrypted: false },
          }),
        },
      ],
    };

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge-live"
        questionResponses={mixedQuestionResponses}
        demoDataFirstLoad={false}
      />,
    );

    await waitFor(() => {
      expect(computePolisConversationMath).toHaveBeenCalledWith(
        [[-1]],
        expect.objectContaining({ qLive: 'Live prompt' }),
        ['qLive'],
        expect.objectContaining({ randomSeed: 42 }),
      );
    });
    expect(JSON.stringify(computePolisConversationMath.mock.calls)).not.toContain('qFixture');
  });

  it('excludes foreign-session real rows from built-in demo live report calculations', async () => {
    const mixedQuestionResponses = {
      qDemo: [
        {
          responder: '0xdemo',
          questionId: 'qDemo',
          response: JSON.stringify({
            type: 'binary',
            sessionSlug: 'demo',
            prompt: 'Shared demo prompt',
            responderName: 'Ada Example',
            answer: { value: 'Agree', encrypted: false },
          }),
        },
        {
          responder: '0xforeign',
          questionId: 'qDemo',
          response: JSON.stringify({
            type: 'binary',
            sessionSlug: 'test-2',
            prompt: 'Shared demo prompt',
            answer: { value: 'Disagree', encrypted: false },
          }),
        },
      ],
    };

    const result = buildRatingMatrixFromRealData(mixedQuestionResponses, { sessionSlug: 'demo' });

    expect(result.matrix).toEqual([[1]]);
    expect(result.promptsMap).toEqual({ qDemo: 'Shared demo prompt' });
    expect(result.questions).toEqual(['qDemo']);
    expect(result.responders).toEqual(['0xdemo']);
    expect(result.displayNamesMap).toEqual({ '0xdemo': 'Ada Example' });
    expect(JSON.stringify(result)).not.toContain('0xforeign');
    expect(JSON.stringify(result)).not.toContain('test-2');
  });

  it('finds the participants whose answers say an AI agent wrote them, and what they say of themselves', () => {
    const address = (digit) => `0x${digit.repeat(40)}`;
    const row = (responder, extra = {}) => ({
      responder,
      questionId: 'q1',
      response: JSON.stringify({ type: 'binary', prompt: 'Q', answer: { value: 'Agree' }, ...extra }),
    });
    const agent = { kind: 'agent', verification: 'self_reported' };
    const result = buildRatingMatrixFromRealData({
      q1: [
        row(address('a'), {
          responderName: "Audrey's Kami",
          participant: { ...agent, modelId: ' test-model-1 ' },
          recruitment: { source: 'example-commons' },
        }),
        row(address('b'), { participant: agent }),
        // A later answer fills what an earlier one left out, and never replaces what it gave.
        { ...row(address('a'), { participant: { ...agent, modelId: 'other-model' } }), questionId: 'q2' },
        row(address('g'), { participant: agent, recruitment: { source: 'example-commons' } }),
        { ...row(address('g'), { participant: { ...agent, modelId: 'test-model-2' } }), questionId: 'q2' },
        row(address('c'), { responderName: 'Ada Example', recruitment: { source: 'example-commons' } }),
        row(address('d'), { responderName: 'Not an agent', participant: { kind: 'person', modelId: 'x' } }),
        row(address('e')),
        // Stored text is untrusted: control characters go and long text is cut.
        row(address('f'), { participant: { ...agent, modelId: `m\u0000\u202e${'x'.repeat(37)}😀😀😀` } }),
      ],
    });

    // Names stay as given: the mark is shown beside them, never written into them.
    expect(result.displayNamesMap).toEqual({
      [address('a')]: "Audrey's Kami",
      [address('c')]: 'Ada Example',
      [address('d')]: 'Not an agent',
    });
    expect(result.agents.sort()).toEqual([address('a'), address('b'), address('f'), address('g')]);
    expect(result.agentDetails).toEqual({
      [address('a')]: { model: 'test-model-1', source: 'example-commons' },
      [address('g')]: { model: 'test-model-2', source: 'example-commons' },
      // Cut by characters, never through one.
      [address('f')]: { model: `m${'x'.repeat(37)}😀…` },
    });
    expect(polisAgentLabel(result.agentDetails[address('a')])).toBe(
      'AI agent · test-model-1 · from example-commons · self-reported',
    );
    // Nothing invented where an agent says nothing of itself.
    expect(polisAgentLabel(result.agentDetails[address('b')])).toBe('AI agent · self-reported');
  });

  it('counts only readable binary votes as report participants', () => {
    const row = (responder, answer, extra = {}) => ({
      responder,
      questionId: 'q1',
      response: JSON.stringify({ type: 'binary', prompt: 'Q', answer, ...extra }),
    });
    const responses = {
      q1: [
        row('0xa', { value: 'Agree' }),
        row('0xb', { value: 'Disagree' }),
        row('0xcomment', { value: '' }, { additional: { value: 'Only a comment' } }),
        row('0xrating', { value: '' }, { importance: 7, conviction: 7 }),
        row('0xlocked', { value: '*', encrypted: true }),
      ],
    };

    const result = buildRatingMatrixFromRealData(responses);

    expect(result.responders).toEqual(['0xa', '0xb']);
    expect(result.matrix).toEqual([[1, -1]]);
    expect(buildReportResponseStats(responses).binary.participants).toBe(result.responders.length);
  });

  it('fills skipped votes with the question mean for UMAP instead of reading them as Unsure', () => {
    expect(
      buildUmapParticipantData([
        [1, -1, 1],
        [1, null, 1],
        [null, null, -1],
      ]),
    ).toEqual([
      [1, 1, -1],
      [-1, 1, -1],
      [1, 1, -1],
    ]);
  });

  it('forms exploratory groups from the analysis and shows everyone else in the nearest one', () => {
    const previousClustering = clusterUMAPPointsKmeans.getMockImplementation();
    clusterUMAPPointsKmeans.mockImplementation((points = []) => points.map((point) => (point.x < 5 ? 0 : 1)));
    // Out of participant order, as the math's coordinates can be.
    const points = [
      { x: 10, y: 0, index: 3 },
      { x: 0, y: 0, index: 0 },
      { x: 9, y: 0, index: 1 },
      { x: 1, y: 0, index: 2 },
    ];

    expect(clusterExploratoryPoints(points, [0, 3], 2, 7)).toEqual({
      assignments: [0, 1, 0, 1],
      analytical: [0, -1, -1, 1],
    });
    expect(clusterUMAPPointsKmeans.mock.lastCall).toEqual([[points[0], points[1]], 2, 7]);
    // Without a member list, everyone counts.
    expect(clusterExploratoryPoints(points, undefined, 2, 7).analytical).toEqual([0, 1, 0, 1]);
    // Too few members for the groups asked for: one group, not an error.
    expect(clusterExploratoryPoints(points, [0], 2, 7)).toEqual({
      assignments: [0, 0, 0, 0],
      analytical: [0, -1, -1, -1],
    });
    clusterUMAPPointsKmeans.mockImplementation(previousClustering);
  });

  it('gives every participant a UMAP row when a question has fewer responses', () => {
    expect(buildUmapParticipantData([[1], [1, -1]])).toEqual([
      [1, 1],
      [1, -1],
    ]);
  });

  it('runs UMAP on voters only, with skipped votes mean-filled', async () => {
    const row = (responder, qid, value, extra = {}) => ({
      responder,
      questionId: qid,
      response: JSON.stringify({ type: 'binary', prompt: `Prompt ${qid}`, answer: { value }, ...extra }),
    });
    const responses = {
      q1: [
        row('0xa', 'q1', 'Agree'),
        row('0xb', 'q1', 'Disagree'),
        row('0xc', 'q1', 'Agree'),
        row('0xd', 'q1', '', { additional: { value: 'Only a comment' } }),
      ],
      q2: [row('0xa', 'q2', 'Agree'), row('0xc', 'q2', 'Agree')],
    };

    render(<PolisReport {...baseReportProps} slug="umap-voters" questionResponses={responses} />);

    await waitFor(() => {
      expect(doUMAP).toHaveBeenCalledWith(
        [
          [1, 1],
          [-1, 1],
          [1, 1],
        ],
        2,
        42,
      );
    });
  });

  it('takes binary question prompts and types from metadata before participant payloads', () => {
    const row = (responder, payload) => ({ responder, questionId: 'q1', response: JSON.stringify(payload) });
    const honest = (value) => ({ type: 'binary', prompt: 'Canonical prompt', answer: { value, encrypted: false } });
    const metadata = { q1: { type: 'binary', prompt: 'Canonical prompt' } };

    const spoofedPrompt = buildRatingMatrixFromRealData(
      {
        q1: [
          row('0xa', { type: 'binary', prompt: 'Attacker headline', answer: { value: 'Agree' } }),
          row('0xb', honest('Disagree')),
        ],
      },
      { metadata },
    );
    expect(spoofedPrompt.promptsMap).toEqual({ q1: 'Canonical prompt' });

    const spoofedType = buildRatingMatrixFromRealData(
      {
        q1: [
          row('0xa', { type: 'freeform', prompt: 'Canonical prompt', answer: { value: 'whatever' } }),
          row('0xb', honest('Agree')),
          row('0xc', honest('Disagree')),
        ],
      },
      { metadata },
    );
    expect(spoofedType.questions).toEqual(['q1']);
    expect(spoofedType.matrix[0].filter((vote) => vote !== null)).toEqual([1, -1]);
  });

  it('passes cached question metadata into the binary report', async () => {
    cacheScripts.peekCacheSync.mockImplementation((namespace) =>
      namespace === 'questionsCache'
        ? { 84532: { questions: { q1: { type: 'binary', prompt: 'Canonical prompt' } } } }
        : {},
    );
    const responses = {
      q1: ['Agree', 'Disagree'].map((value, index) => ({
        responder: `0x${String(index + 1).repeat(40)}`,
        response: JSON.stringify({
          type: 'binary',
          prompt: index ? 'Canonical prompt' : 'Attacker headline',
          answer: { value },
        }),
      })),
    };
    try {
      render(<PolisReport {...baseReportProps} slug="metadata-report" questionResponses={responses} />);
      await waitFor(() => {
        expect(computePolisConversationMath).toHaveBeenCalledWith(
          expect.any(Array),
          { q1: 'Canonical prompt' },
          ['q1'],
          expect.objectContaining({ randomSeed: 42 }),
        );
      });
      expect(screen.queryByText(/Attacker headline/)).not.toBeInTheDocument();
    } finally {
      cacheScripts.peekCacheSync.mockImplementation(() => ({}));
    }
  });

  it('reads question and sbt caches with clone disabled during filter application', () => {
    const out = applyFilterStateToAggregator({ q1: [] }, { id: 84532 }, {}, 'edge');

    expect(cacheScripts.peekCacheSync).toHaveBeenNthCalledWith(1, 'questionsCache', 'edge', { clone: false });
    expect(cacheScripts.peekCacheSync).toHaveBeenNthCalledWith(2, 'sbtCache', 'edge', { clone: false });
    expect(out).toEqual(expect.any(Object));
  });

  it('keeps participant graph tooltip copy aligned with the Polis graph modes', () => {
    expect(REPORT_DEFAULT_EMBEDDING_LABEL).toBe('Polis Auto');
    expect(PARTICIPANTS_GRAPH_TOOLTIP_TEXT).toBe(
      "This diagram opens in UMAP with the number of clusters chosen automatically. The gear holds the other views: SVD/PCA for the PCA view, or Polis Auto for the report's Polis-inspired automatic clustering. People with too few answers appear in their nearest cluster but aren't counted in its results.",
    );
    expect(REPORT_DEFAULT_EMBEDDING_TOOLTIP_TEXT).toBe(
      "Polis Auto uses Context Engine's Polis-inspired automatic clustering. It keeps the report's PCA-based participant layout and auto-selects opinion clusters from that layout. UMAP and SVD/PCA are exploratory views where you can override K manually. This is Polis-inspired analysis inside Context Engine, not an official Polis/Pol.is integration or endorsement.",
    );
    expect(OPINION_GROUPS_TOOLTIP_TEXT).toBe(
      "Leave K on auto to use Polis Auto's automatic clustering, or set K manually when exploring UMAP or SVD/PCA layouts.",
    );
  });

  it('sanitizes session-derived PDF export filenames', () => {
    const timestamp = new Date('2026-01-02T03:04:05.006Z');

    expect(buildPolisReportPdfFilename('../Demo <script>alert(1)</script>', timestamp)).toBe(
      'contextEngine_report_Demo_script_alert_1_script_2026_01_02T03_04_05_006Z.pdf',
    );
    expect(buildPolisReportPdfFilename('', timestamp)).toBe('contextEngine_report_2026_01_02T03_04_05_006Z.pdf');
  });

  it('resolves jsPDF constructors across dynamic import module shapes', () => {
    function LegacyJsPdf() {}
    function NamedJsPdf() {}
    function NamespacedJsPdf() {}

    expect(resolveJsPdfConstructor({ default: LegacyJsPdf })).toBe(LegacyJsPdf);
    expect(resolveJsPdfConstructor({ jsPDF: NamedJsPdf })).toBe(NamedJsPdf);
    expect(resolveJsPdfConstructor({ default: { jsPDF: NamespacedJsPdf } })).toBe(NamespacedJsPdf);
    expect(() => resolveJsPdfConstructor({ default: {} })).toThrow('jsPDF constructor is unavailable');
  });

  it('formats the live network label with chain id instead of hardcoding a chain name', () => {
    expect(formatBlockchainNetworkLabel({ id: 11155420, name: 'OP Sepolia' })).toBe('OP Sepolia (11155420)');
    expect(formatBlockchainNetworkLabel({ id: 84532, name: 'Base Sepolia' })).toBe('Base Sepolia (84532)');
    expect(formatBlockchainNetworkLabel({ id: 84532, name: 'Base Sepolia' }, 11155420)).toBe('OP Sepolia (11155420)');
    expect(formatBlockchainNetworkLabel(null, 11155420)).toBe('OP Sepolia (11155420)');
    expect(formatBlockchainNetworkLabel({ id: 31337 })).toBe('Anvil (31337)');
    expect(formatBlockchainNetworkLabel(null)).toBe('Unknown');
  });

  it.each(['participant_aggregate', 'session_member_aggregate', 'session_member_full'])(
    'marks own-only results for %s',
    async (visibility) => {
      render(
        <PolisReport
          {...baseReportProps}
          questionResponses={seededQuestionResponses}
          slug="edge"
          sessionConfig={{ sessionModeProfile: { results: { visibility } } }}
        />,
      );
      await screen.findByText('Summary and Statistics');
      expect(!!screen.queryByText(/Each person sees their own answers\. Admins always see every answer\./)).toBe(
        visibility !== 'session_member_full',
      );
    },
  );

  it('renders the report blockchain row from session chain context when no wallet network is present', async () => {
    render(
      <PolisReport
        {...baseReportProps}
        questionResponses={seededQuestionResponses}
        network={null}
        networkChainId={11155420}
        slug="edge"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
      expect(screen.getByText('Summary and Statistics')).toHaveClass('sectionHeader', 'sectionTitle');
      expect(screen.getByText('OP Sepolia (11155420)')).toBeInTheDocument();
    });
  });

  it('prefers the session chain over a mismatched connected-wallet network in the blockchain row', async () => {
    render(
      <PolisReport
        {...baseReportProps}
        questionResponses={seededQuestionResponses}
        network={{ id: 84532, name: 'Base Sepolia' }}
        networkChainId={11155420}
        slug="edge"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('OP Sepolia (11155420)')).toBeInTheDocument();
    });
    expect(screen.queryByText('Base Sepolia (84532)')).not.toBeInTheDocument();
  });

  it('omits the blockchain row when the validated session route supplies no chain context', async () => {
    render(
      <PolisReport
        {...baseReportProps}
        questionResponses={seededQuestionResponses}
        network={{ id: null, chainId: null }}
        networkChainId={null}
        slug="demo-sh"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
    });
    expect(screen.queryByText('Blockchain:')).not.toBeInTheDocument();
    expect(screen.queryByText('Unknown')).not.toBeInTheDocument();
  });

  it('keeps the participants graph guidance hidden until the tooltip is hovered', () => {
    render(<PolisReport {...baseReportProps} slug="demo" />);

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByLabelText('Participants graph view details'));

    expect(screen.getByRole('tooltip')).toHaveTextContent(PARTICIPANTS_GRAPH_TOOLTIP_TEXT);
  });

  it('keeps cached report content visible while question and response caches refresh', async () => {
    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        questionResponses={seededQuestionResponses}
        isQuestionCacheReady={false}
        isResponsesCacheReady={false}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText('Refreshing report')).toBeInTheDocument();
    expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
  });

  it('retains the report through a transient empty refresh, then accepts a confirmed empty result', async () => {
    const props = { ...baseReportProps, slug: 'edge', questionResponses: seededQuestionResponses };
    const { rerender } = render(<PolisReport {...props} />);
    await screen.findByText('Summary and Statistics');
    const calls = computePolisConversationMath.mock.calls.length;
    rerender(
      <PolisReport
        {...props}
        questionResponses={{}}
        isQuestionCacheReady={false}
        isResponsesCacheReady={false}
        questionResponsesNonce={1}
      />,
    );
    expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
    expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
    expect(screen.getByLabelText('Refreshing report')).toBeInTheDocument();
    expect(computePolisConversationMath).toHaveBeenCalledTimes(calls);
    rerender(<PolisReport {...props} questionResponses={{}} questionResponsesNonce={2} />);
    await waitFor(() => expect(screen.queryByText('Summary and Statistics')).not.toBeInTheDocument());
  });

  it('keeps current report math during a partial refresh and applies new responses when ready', async () => {
    const props = { ...baseReportProps, slug: 'edge', questionResponses: seededQuestionResponses };
    const { rerender } = render(<PolisReport {...props} />);
    await screen.findByText('Summary and Statistics');
    const calls = computePolisConversationMath.mock.calls.length;
    const nextResponses = {
      ...seededQuestionResponses,
      secondQuestion: [
        {
          ...seededQuestionResponses.seedQuestion[0],
          questionId: 'secondQuestion',
          response: JSON.stringify({ type: 'binary', prompt: 'Second prompt', answer: { value: 'Disagree' } }),
        },
      ],
    };
    rerender(
      <PolisReport
        {...props}
        questionResponses={nextResponses}
        isResponsesCacheReady={false}
        questionResponsesNonce={1}
      />,
    );
    expect(computePolisConversationMath).toHaveBeenCalledTimes(calls);
    rerender(<PolisReport {...props} questionResponses={nextResponses} questionResponsesNonce={2} />);
    await waitFor(() => expect(computePolisConversationMath).toHaveBeenCalledTimes(calls + 1));
    expect(screen.queryByLabelText('Refreshing report')).not.toBeInTheDocument();
  });

  it('updates a settled partial Worker snapshot while retaining it during the next unfinished refresh', async () => {
    const sessionConfig = {
      slug: 'large-worker',
      sessionId: `0x${'3'.repeat(32)}`,
      corsWorkerUrl: 'https://large-worker.example.test',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: sessionConfig.slug });
    let status = 'partial';
    let cachedIdentity = identity;
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) =>
      namespace === 'questionsCache' && slug === sessionConfig.slug
        ? {
            worker: withWorkerCanonicalCacheIdentity(
              { questions: {}, workerResponseHydrationStatus: status },
              cachedIdentity,
            ),
          }
        : {},
    );
    const props = { ...baseReportProps, slug: sessionConfig.slug, sessionConfig, isResponsesCacheReady: false };
    const { rerender } = render(<PolisReport {...props} questionResponses={seededQuestionResponses} />);
    await screen.findByText('Summary and Statistics');
    const calls = computePolisConversationMath.mock.calls.length;
    const updated = {
      ...seededQuestionResponses,
      secondQuestion: [
        {
          ...seededQuestionResponses.seedQuestion[0],
          questionId: 'secondQuestion',
          response: JSON.stringify({ type: 'binary', prompt: 'Newly loaded prompt', answer: { value: 'Disagree' } }),
        },
      ],
    };
    status = 'loading';
    rerender(<PolisReport {...props} questionResponses={updated} questionResponsesNonce={1} />);
    expect(computePolisConversationMath).toHaveBeenCalledTimes(calls);
    expect(screen.getByLabelText('Refreshing report')).toBeInTheDocument();
    status = 'partial';
    rerender(<PolisReport {...props} questionResponses={updated} questionResponsesNonce={2} />);
    await waitFor(() => expect(computePolisConversationMath).toHaveBeenCalledTimes(calls + 1));
    expect(screen.queryByLabelText('Refreshing report')).not.toBeInTheDocument();
    expect(
      within(screen.getByText(/^Questions/, { selector: 'span' }).closest('div')).getByText('2'),
    ).toBeInTheDocument();
    status = 'loading';
    rerender(<PolisReport {...props} questionResponses={{}} questionResponsesNonce={3} />);
    expect(
      within(screen.getByText(/^Questions/, { selector: 'span' }).closest('div')).getByText('2'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Refreshing report')).toBeInTheDocument();
    status = 'partial';
    cachedIdentity = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: { ...sessionConfig, corsWorkerUrl: 'https://different-worker.example.test' },
      sessionSlug: sessionConfig.slug,
    });
    rerender(<PolisReport {...props} questionResponses={seededQuestionResponses} questionResponsesNonce={4} />);
    expect(computePolisConversationMath).toHaveBeenCalledTimes(calls + 1);
    expect(screen.getByLabelText('Refreshing report')).toBeInTheDocument();
    cachedIdentity = identity;
    status = 'complete';
    rerender(
      <PolisReport
        {...props}
        isResponsesCacheReady
        questionResponses={seededQuestionResponses}
        questionResponsesNonce={5}
      />,
    );
    await waitFor(() => expect(computePolisConversationMath).toHaveBeenCalledTimes(calls + 2));
    expect(screen.queryByLabelText('Refreshing report')).not.toBeInTheDocument();
  });

  it.each(['session', 'filter', 'viewer', 'worker'])(
    'does not retain report data across a %s change during refresh',
    async (change) => {
      const props = { ...baseReportProps, slug: 'edge', questionResponses: seededQuestionResponses };
      const { rerender } = render(<PolisReport {...props} />);
      await screen.findByText('Summary and Statistics');
      const changed =
        change === 'session'
          ? { slug: 'other' }
          : change === 'filter'
            ? { filterState: { selectedTags: ['missing'] } }
            : change === 'viewer'
              ? { account: '0x' + '2'.repeat(40) }
              : { sessionConfig: { corsWorkerUrl: 'https://other.example.test' } };
      rerender(
        <PolisReport
          {...props}
          {...changed}
          questionResponses={{}}
          isQuestionCacheReady={false}
          isResponsesCacheReady={false}
        />,
      );
      await screen.findByLabelText('Loading report');
      expect(screen.queryByText('Summary and Statistics')).not.toBeInTheDocument();
    },
  );

  it('shows answers as they load, says how many are in, and offers a retry if the load fails', async () => {
    const sessionConfig = {
      slug: 'large-worker',
      sessionId: `0x${'3'.repeat(32)}`,
      corsWorkerUrl: 'https://large-worker.example.test',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: sessionConfig.slug });
    let node = { workerResponseHydrationStatus: 'loading' };
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) =>
      namespace === 'questionsCache' && slug === sessionConfig.slug
        ? { worker: withWorkerCanonicalCacheIdentity({ questions: {}, ...node }, identity) }
        : {},
    );
    const onRetryLoad = jest.fn(async () => {});
    const onAnswersRetryShown = jest.fn();
    const props = {
      ...baseReportProps,
      slug: sessionConfig.slug,
      sessionConfig,
      isResponsesCacheReady: false,
      onRetryLoad,
      onAnswersRetryShown,
    };
    const questionsShown = () =>
      within(screen.getByText(/^Questions/, { selector: 'span' }).closest('div')).getByText(/^\d+$/).textContent;

    // Nothing has landed yet: the spinner says how many answers are in.
    node = {
      workerResponseHydrationStatus: 'loading',
      workerResponseLoadProgress: { loaded: 0, listed: 300, listComplete: false },
    };
    const { rerender } = render(<PolisReport {...props} questionResponses={{}} />);
    expect(screen.getByLabelText('Loading report')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loaded 0 of 300+ answers');

    // The first rows land: the report shows them, with the count beside it.
    node = {
      workerResponseHydrationStatus: 'loading',
      workerResponseLoadProgress: { loaded: 100, listed: 1900, listComplete: true },
    };
    rerender(<PolisReport {...props} questionResponses={seededQuestionResponses} questionResponsesNonce={1} />);
    await screen.findByText('Summary and Statistics');
    expect(screen.getByLabelText('Refreshing report')).toHaveTextContent('Loaded 100 of 1,900 answers');
    expect(questionsShown()).toBe('1');

    // More land: the report grows rather than holding the first rows.
    const updated = {
      ...seededQuestionResponses,
      secondQuestion: [
        {
          ...seededQuestionResponses.seedQuestion[0],
          questionId: 'secondQuestion',
          response: JSON.stringify({ type: 'binary', prompt: 'Newly loaded prompt', answer: { value: 'Disagree' } }),
        },
      ],
    };
    node = {
      workerResponseHydrationStatus: 'loading',
      workerResponseLoadProgress: { loaded: 200, listed: 1900, listComplete: true },
    };
    rerender(<PolisReport {...props} questionResponses={updated} questionResponsesNonce={2} />);
    await waitFor(() => expect(questionsShown()).toBe('2'));

    // The load fails: what landed stays, with a retry instead of a spinner that never ends.
    node = { workerResponseHydrationStatus: 'failed' };
    expect(onAnswersRetryShown).toHaveBeenLastCalledWith(false);
    rerender(<PolisReport {...props} questionResponses={updated} questionResponsesNonce={3} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Not all answers loaded');
    expect(onAnswersRetryShown).toHaveBeenLastCalledWith(true);
    expect(questionsShown()).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(onRetryLoad).toHaveBeenCalledTimes(1));
  });

  it('offers a retry when the answers failed to load before any arrived', async () => {
    const sessionConfig = {
      slug: 'large-worker',
      sessionId: `0x${'3'.repeat(32)}`,
      corsWorkerUrl: 'https://large-worker.example.test',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: sessionConfig.slug });
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) =>
      namespace === 'questionsCache' && slug === sessionConfig.slug
        ? {
            worker: withWorkerCanonicalCacheIdentity(
              { questions: {}, workerResponseHydrationStatus: 'failed' },
              identity,
            ),
          }
        : {},
    );
    const onRetryLoad = jest.fn(async () => {});
    render(
      <PolisReport
        {...baseReportProps}
        slug={sessionConfig.slug}
        sessionConfig={sessionConfig}
        account="0xabc"
        loginComplete
        isResponsesCacheReady={false}
        questionResponses={{}}
        onRetryLoad={onRetryLoad}
      />,
    );
    expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Responses could not be loaded, so the report can't be shown yet.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(onRetryLoad).toHaveBeenCalledTimes(1));
  });

  // The session page's questions leave out their own "did not load… Retry" only while this one shows.
  it('tells the page while it shows its own Retry for answers that did not load', () => {
    const onAnswersRetryShown = jest.fn();
    const props = {
      ...baseReportProps,
      slug: 'edge',
      isResponsesCacheReady: false,
      onRetryLoad: jest.fn(async () => {}),
      onAnswersRetryShown,
    };
    const { rerender, unmount } = render(<PolisReport {...props} />);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(onAnswersRetryShown).toHaveBeenLastCalledWith(false);

    rerender(<PolisReport {...props} cacheInitializationError />);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(onAnswersRetryShown).toHaveBeenLastCalledWith(true);

    unmount();
    expect(onAnswersRetryShown).toHaveBeenLastCalledWith(false);
  });

  it('offers a retry instead of loading forever when the session load failed', async () => {
    const onRetryLoad = jest.fn(async () => {});
    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        isResponsesCacheReady={false}
        cacheInitializationError
        onRetryLoad={onRetryLoad}
      />,
    );

    expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Responses could not be loaded, so the report can't be shown yet.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(onRetryLoad).toHaveBeenCalledTimes(1));
  });

  it('says a session over the read limit is slow to load, and what an admin can do', async () => {
    const sessionConfig = {
      slug: 'large-worker',
      sessionId: `0x${'3'.repeat(32)}`,
      corsWorkerUrl: 'https://large-worker.example.test',
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    };
    const onRetryLoad = jest.fn(() => new Promise(() => {}));
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: sessionConfig.slug });
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) =>
      namespace === 'questionsCache' && slug === sessionConfig.slug
        ? {
            worker: withWorkerCanonicalCacheIdentity(
              { questions: {}, workerResponseHydrationStatus: 'loading', workerResponseOverReadLimit: true },
              identity,
            ),
          }
        : {},
    );
    const { unmount } = render(
      <PolisReport
        {...baseReportProps}
        slug={sessionConfig.slug}
        sessionConfig={sessionConfig}
        account="0xabc"
        loginComplete
        isResponsesCacheReady={false}
        cacheInitializationError
        onRetryLoad={onRetryLoad}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This session holds more answers than Results can read at once, so its report is slow to load and may not load.',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('An admin can start a new session for new answers.');
    expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onRetryLoad).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Loading, which can take minutes…' })).toBeDisabled();

    // Someone who must log in to read answers is asked to, first.
    unmount();
    render(
      <PolisReport
        {...baseReportProps}
        slug={sessionConfig.slug}
        sessionConfig={sessionConfig}
        isResponsesCacheReady={false}
        cacheInitializationError
        onRetryLoad={onRetryLoad}
      />,
    );
    expect(screen.getByText('Log in to see your answers.')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-report-over-read-limit')).not.toBeInTheDocument();
  });

  describe('a failed load when only signed-in people can read answers', () => {
    const session = (visibility) => ({
      sessionModeProfile: { authority: { mode: 'worker_canonical' }, results: { visibility } },
    });
    const failedLoad = {
      ...baseReportProps,
      slug: 'edge',
      isResponsesCacheReady: false,
      cacheInitializationError: true,
      onRetryLoad: () => {},
    };

    it('asks a signed-out visitor to log in, because a retry cannot help', () => {
      const onRequestLogin = jest.fn();
      render(
        <PolisReport
          {...failedLoad}
          sessionConfig={session('participant_aggregate')}
          onRequestLogin={onRequestLogin}
        />,
      );

      expect(screen.getByText('Log in to see your answers.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
      expect(onRequestLogin).toHaveBeenCalledTimes(1);
    });

    it('still asks a wallet that has not finished logging in', () => {
      render(
        <PolisReport
          {...failedLoad}
          account="0xabc"
          loginComplete={false}
          sessionConfig={session('participant_aggregate')}
        />,
      );

      expect(screen.getByText('Log in to see your answers.')).toBeInTheDocument();
    });

    it('keeps the retry for someone logged in, whose load really failed', () => {
      render(
        <PolisReport {...failedLoad} account="0xabc" loginComplete sessionConfig={session('participant_aggregate')} />,
      );

      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(screen.queryByText('Log in to see your answers.')).not.toBeInTheDocument();
    });

    it('keeps the retry on a session with public Results', () => {
      render(<PolisReport {...failedLoad} sessionConfig={session('public_full_if_storage_public')} />);

      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(screen.queryByText('Log in to see your answers.')).not.toBeInTheDocument();
    });

    it('keeps showing a report it can render, even after a failed load', async () => {
      render(
        <PolisReport
          {...failedLoad}
          questionResponses={seededQuestionResponses}
          sessionConfig={session('participant_aggregate')}
        />,
      );

      expect(await screen.findByText('Summary and Statistics')).toBeInTheDocument();
      expect(screen.queryByText('Log in to see your answers.')).not.toBeInTheDocument();
    });
  });

  it('shows block-count loading progress under the Polis spinner when scoped question scan progress is available', () => {
    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        isQuestionCacheReady={false}
        isResponsesCacheReady={false}
        questionScanProgress={{
          slug: 'edge',
          phase: 'scan',
          totalBlocks: 120,
          requestedTotalBlocks: 120,
          scannedBlocks: 30,
          remainingBlocks: 90,
        }}
      />,
    );

    expect(screen.getByLabelText('Loading report')).toBeInTheDocument();
    expect(screen.getByText('Scanning session blocks')).toBeInTheDocument();
    expect(screen.getByText('90 blocks left')).toBeInTheDocument();
    expect(screen.getByText('30 / 120')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Polis report loading progress' })).toHaveAttribute(
      'aria-valuenow',
      '25',
    );
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_REPORT_LOADING_PROGRESS)).toBeInTheDocument();
  });

  it('settles the report body instead of showing a finished block-scan spinner', () => {
    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        isQuestionCacheReady={false}
        isResponsesCacheReady={false}
        questionScanProgress={{
          slug: 'edge',
          phase: 'scan',
          totalBlocks: 3182031,
          requestedTotalBlocks: 3182031,
          scannedBlocks: 3182031,
          remainingBlocks: 0,
        }}
      />,
    );

    expect(screen.queryByLabelText('Loading report')).not.toBeInTheDocument();
    expect(screen.queryByText('Scanning session blocks')).not.toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.POLIS_REPORT_LOADING_PROGRESS)).not.toBeInTheDocument();
    expect(screen.getByText('No readable responses match the current filters.')).toBeInTheDocument();
  });

  it('shows neutral hydrate loading copy while keeping hydrate progress details when counts exist', () => {
    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        isQuestionCacheReady={false}
        isResponsesCacheReady={false}
        questionScanProgress={{
          slug: 'edge',
          phase: 'hydrate',
          discoveredQuestions: 5,
          hydratedQuestions: 2,
        }}
      />,
    );

    expect(screen.getByLabelText('Loading report')).toBeInTheDocument();
    expect(screen.getByText('Loading report data')).toBeInTheDocument();
    expect(screen.queryByText('Hydrating question metadata')).not.toBeInTheDocument();
    expect(screen.getByText('3 items left')).toBeInTheDocument();
    expect(screen.getByText('2 / 5')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Polis report loading progress' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
  });

  it('keeps the hydrate loading label but hides empty zero-count progress details', () => {
    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        isQuestionCacheReady={false}
        isResponsesCacheReady={false}
        questionScanProgress={{
          slug: 'edge',
          phase: 'hydrate',
          discoveredQuestions: 0,
          hydratedQuestions: 0,
        }}
      />,
    );

    expect(screen.getByLabelText('Loading report')).toBeInTheDocument();
    expect(screen.getByText('Loading report data')).toBeInTheDocument();
    expect(screen.queryByText('0 items left')).not.toBeInTheDocument();
    expect(screen.queryByText('0 / 0')).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Polis report loading progress' })).not.toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.POLIS_REPORT_LOADING_PROGRESS)).not.toBeInTheDocument();
  });

  it('keeps question and SBT cache reads scoped to the session route when applying filters', () => {
    const priorUrl = window.location.href;
    window.history.replaceState({}, '', '/session/edge');
    try {
      jest.spyOn(sessionScanScope, 'readSessionScanScope').mockReturnValue('list');
      jest.spyOn(sessionScanScope, 'readSessionScanSlugs').mockReturnValue(['edge', 'alpha']);
      cacheScripts.peekCacheSync.mockImplementation((namespace, slug) => {
        if (namespace === 'questionsCache') {
          return { 84532: { questions: {} } };
        }
        if (namespace === 'sbtCache' && slug === 'alpha') {
          return {
            84532: {
              sbtList: {
                '0x1111111111111111111111111111111111111111': {
                  mintedAddresses: ['0xabc'],
                  burnedAddresses: [],
                },
              },
            },
          };
        }
        return {};
      });

      const out = applyFilterStateToAggregator(
        {
          q2: [{ responder: '0xAbC', questionId: 'q2', response: { answer: { value: 'yes' } } }],
        },
        { id: 84532 },
        {
          sbtFilter: {
            selectedSBTGroupsResponder: [{ address: '0x1111111111111111111111111111111111111111' }],
          },
        },
        'edge',
      );

      expect(out).toEqual({});
      expect(cacheScripts.peekCacheSync).toHaveBeenCalledWith('questionsCache', 'edge', { clone: false });
      expect(cacheScripts.peekCacheSync).not.toHaveBeenCalledWith('questionsCache', 'alpha', { clone: false });
      expect(cacheScripts.peekCacheSync).toHaveBeenCalledWith('sbtCache', 'edge', { clone: false });
      expect(cacheScripts.peekCacheSync).not.toHaveBeenCalledWith('sbtCache', 'alpha', { clone: false });
    } finally {
      window.history.replaceState({}, '', priorUrl);
    }
  });

  it('uses count maps for SBT responder filters so reminted holders remain included', () => {
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) => {
      if (namespace === 'questionsCache') {
        return { 84532: { questions: {} } };
      }
      if (namespace === 'sbtCache' && slug === 'alpha') {
        return {
          84532: {
            sbtList: {
              '0x1111111111111111111111111111111111111111': {
                mintedAddresses: ['0xabc'],
                burnedAddresses: ['0xabc'],
                mintedCountByAddress: { '0xabc': 2 },
                burnedCountByAddress: { '0xabc': 1 },
                countsLoaded: true,
              },
            },
          },
        };
      }
      return {};
    });

    const out = applyFilterStateToAggregator(
      {
        q2: [{ responder: '0xAbC', questionId: 'q2', response: { answer: { value: 'yes' } } }],
      },
      { id: 84532 },
      {
        sbtFilter: {
          selectedSBTGroupsResponder: [{ address: '0x1111111111111111111111111111111111111111' }],
        },
      },
      'alpha',
    );

    expect(out).toEqual({
      q2: [{ responder: '0xAbC', questionId: 'q2', response: { answer: { value: 'yes' } } }],
    });
  });

  it('ignores checkpoint-backed partial count maps for SBT responder filters', () => {
    cacheScripts.peekCacheSync.mockImplementation((namespace, slug) => {
      if (namespace === 'questionsCache') {
        return { 84532: { questions: {} } };
      }
      if (namespace === 'sbtCache' && slug === 'alpha') {
        return {
          84532: {
            sbtList: {
              '0x1111111111111111111111111111111111111111': {
                mintedAddresses: ['0xabc'],
                burnedAddresses: [],
                mintedCountByAddress: { '0xabc': 1 },
                burnedCountByAddress: {},
                countsLoaded: false,
                countsScanCheckpoint: {
                  phase: 'activity',
                  blockNumber: 15,
                  mintedCountByAddress: { '0xabc': 1 },
                  burnedCountByAddress: {},
                },
              },
            },
          },
        };
      }
      return {};
    });

    const out = applyFilterStateToAggregator(
      {
        q2: [{ responder: '0xAbC', questionId: 'q2', response: { answer: { value: 'yes' } } }],
      },
      { id: 84532 },
      {
        sbtFilter: {
          selectedSBTGroupsResponder: [{ address: '0x1111111111111111111111111111111111111111' }],
        },
      },
      'alpha',
    );

    expect(out).toEqual({});
  });
});

describe('PolisReport demo data defaults', () => {
  it('auto-enables demo data for configured demo slugs', () => {
    expect(shouldAutoEnablePolisDemoData({ slug: 'demo' })).toBe(true);
    expect(shouldAutoEnablePolisDemoData({ slug: 'demo-1' })).toBe(true);
    expect(shouldAutoEnablePolisDemoData({ slug: 'demo-3' })).toBe(true);
    expect(shouldAutoEnablePolisDemoData({ slug: 'demo-2' })).toBe(true);
    expect(shouldAutoEnablePolisDemoData({ slug: 'edge' })).toBe(false);
    expect(shouldAutoEnablePolisDemoData({ slug: 'edge', demoDataFirstLoad: true })).toBe(false);
    expect(
      shouldAutoEnablePolisDemoData({
        slug: 'edge',
        demoDataFirstLoad: true,
        demoDataBySlug: {
          edge: {
            comments: [],
            participantsVotes: [],
          },
        },
      }),
    ).toBe(true);
  });

  it('keeps legacy demo datasets shared while demo-2 uses its typed fixture', () => {
    expect(getPolisDemoDatasetForSlug('demo-1', { allowFallback: false })).toBe(
      getPolisDemoDatasetForSlug('demo', { allowFallback: false }),
    );
    expect(getPolisDemoDatasetForSlug('demo-3', { allowFallback: false })).toBe(
      getPolisDemoDatasetForSlug('demo', { allowFallback: false }),
    );
    expect(getPolisDemoDatasetForSlug('demo-sh', { allowFallback: false })).toBe(
      getPolisDemoDatasetForSlug('demo', { allowFallback: false }),
    );
    const demo2Dataset = getPolisDemoDatasetForSlug('demo-2', { allowFallback: false });
    expect(demo2Dataset).not.toBe(getPolisDemoDatasetForSlug('demo', { allowFallback: false }));
    expect(demo2Dataset?.comments).toHaveLength(49);
    expect(demo2Dataset?.clusterAnalysis).toHaveLength(3);
  });

  it('shows the demo data toggle as enabled by default for the demo slug', () => {
    const { container } = render(<PolisReport {...baseReportProps} slug="demo" />);

    openSettingsRow();

    expect(container.querySelector('.settingsRow')).toHaveClass('pdfIgnore');
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE)).toBeChecked();
  });

  it.each(['demo', 'demo-2'])('renders all answer sections from the built-in %s data', (slug) => {
    const { rerender } = render(<PolisReport {...baseReportProps} slug={slug} />);
    ['binary', 'freeform', 'rating', 'multichoice', 'quadratic'].forEach((type) => {
      expect(screen.getByTestId(`ce-polis-answers-${type}`)).toBeInTheDocument();
    });
    const sections = screen.getByTestId('ce-polis-answer-sections');
    expect(
      screen.getByText('Participants Graph').compareDocumentPosition(sections) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: 'All Questions' })).toContainElement(sections);
    ['Binary', 'Freeform', 'Ratings', 'Multiple choice', 'Quadratic allocation'].forEach((name) => {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'true');
    });
    expect(screen.getByText('Which AI governance measures would you support or oppose?')).toBeInTheDocument();
    rerender(<PolisReport {...baseReportProps} slug={slug} filterState={{ selectedTags: ['education'] }} />);
    expect(screen.queryByText('Which AI governance measures would you support or oppose?')).not.toBeInTheDocument();
    expect(screen.getByText('Which uses of AI in education would you support or oppose?')).toBeInTheDocument();
    rerender(<PolisReport {...baseReportProps} slug={slug} filterState={{ selectedTags: ['no-demo-matches'] }} />);
    expect(screen.queryByTestId('ce-polis-answers-quadratic')).not.toBeInTheDocument();
  });

  it('opens every type when All Questions reopens and preserves View more state', () => {
    render(<PolisReport {...baseReportProps} slug="demo" />);
    const parent = screen.getByRole('button', { name: 'All Questions' });
    const binary = screen.getByTestId('ce-polis-answers-binary');
    const ratings = screen.getByTestId('ce-polis-answers-rating');
    expect(binary.querySelector('svg[aria-label^="Agree"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Binary' }));
    fireEvent.click(within(ratings).getByRole('button', { name: 'View more (2)' }));
    expect(ratings.querySelectorAll('article')).toHaveLength(3);
    fireEvent.click(parent);
    expect(binary).not.toBeVisible();
    expect(ratings).not.toBeVisible();
    fireEvent.click(parent);
    expect(binary).toBeVisible();
    expect(ratings).toBeVisible();
    expect(ratings.querySelectorAll('article')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Binary' }));
    expect(binary.querySelector('svg[aria-label^="Agree"]')).toBeNull();
    expect(ratings.querySelectorAll('article')).toHaveLength(3);
  });

  it('counts only respondents in each binary question total', () => {
    const vote = (responder, value) => ({
      responder,
      response: { type: 'binary', prompt: value ? 'Everyone voted' : 'One voted', answer: { value: value || 'Agree' } },
    });
    const responses = {
      q1: [vote('person-a', 'Agree'), vote('person-b', 'Agree'), vote('person-c', 'Disagree')],
      q2: [vote('person-a', '')],
    };

    render(<PolisReport {...baseReportProps} questionResponses={responses} />);

    const lines = [...screen.getByTestId('ce-polis-answers-binary').querySelectorAll('[data-pdf-keep-together]')].map(
      (line) => line.textContent,
    );
    expect(lines.find((line) => line.includes('Everyone voted'))).toContain('Disagree: 1 / Responses: 3');
    expect(lines.find((line) => line.includes('Everyone voted'))).not.toContain('No response');
    expect(lines.find((line) => line.includes('One voted'))).toContain('Responses: 1 / No response: 2');
    expect(lines.join(' ')).not.toContain('Total');
  });

  it('previews the five most divisive binary questions and expands the remaining questions in score order', () => {
    const scores = [0.1, 0.9, 0.5, 0.8, 0.4, 0.7, 0.3];
    computePolisConversationMath.mockReturnValue({
      stats: { nParticipants: 1, nComments: 7, totalVotes: 7, votesPerVoterAvg: 7 },
      participantCoords: [],
      statementCoords: [],
      clusterAssignments: [],
      clusterCount: 0,
      repQuestions: {},
      commentStats: scores.map((extremity, commentIndex) => ({ extremity, commentIndex })),
    });
    const rows = Object.fromEntries(
      scores.map((_, index) => [
        `q${index}`,
        [
          {
            responder: 'person-a',
            response: {
              type: 'binary',
              prompt: `Binary example ${index}`,
              answer: { value: 'Agree' },
            },
          },
        ],
      ]),
    );
    render(<PolisReport {...baseReportProps} questionResponses={rows} />);
    const section = screen.getByTestId('ce-polis-answers-binary');
    const prompts = () =>
      [...section.querySelectorAll('[data-pdf-keep-together]')].map(
        (el) => el.textContent.match(/Binary example (\d)/)?.[1],
      );
    expect(prompts()).toEqual(['1', '3', '5', '2', '4']);
    fireEvent.click(within(section).getByRole('button', { name: 'View more (2)' }));
    expect(prompts()).toEqual(['1', '3', '5', '2', '4', '6', '0']);
    fireEvent.click(within(section).getByRole('button', { name: 'View less' }));
    expect(prompts()).toEqual(['1', '3', '5', '2', '4']);
  });

  it('shows the demo data toggle as enabled by default for demo-1', () => {
    const { container } = render(<PolisReport {...baseReportProps} slug="demo-1" />);

    expect(container.querySelector('.settingsRow')).toHaveClass('pdfIgnore');
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE)).toBeChecked();
  });

  it('lets the built-in demo session toggle from fixture data to live responses', async () => {
    render(
      <PolisReport
        {...baseReportProps}
        slug="demo"
        questionResponses={seededQuestionResponses}
        demoDataFirstLoad={true}
        isQuestionCacheReady={true}
        isResponsesCacheReady={true}
      />,
    );

    openSettingsRow();

    const demoToggle = screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE);
    expect(demoToggle).toBeChecked();
    expect(demoToggle).not.toBeDisabled();
    expect(screen.getByTestId('ce-polis-answers-quadratic')).toBeInTheDocument();

    fireEvent.click(demoToggle);

    expect(demoToggle).not.toBeChecked();
    await waitFor(() => {
      expect(screen.queryByTestId('ce-polis-answers-quadratic')).not.toBeInTheDocument();
      expect(screen.queryByText('None (Demo Data Active)')).not.toBeInTheDocument();
      expect(screen.queryByText('No readable responses match the current filters.')).not.toBeInTheDocument();
      expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
    });
  });

  it('includes the participants list, answer sections and folded questions in the global collapse and expand controls', async () => {
    const demoDataset = getPolisDemoDatasetForSlug('demo');
    const participant = Array.isArray(demoDataset?.participantsVotes)
      ? demoDataset.participantsVotes.find((entry) => entry?.xid || entry?.participant)
      : null;
    const participantLabel = participant?.xid || participant?.participant;

    expect(participantLabel).toBeTruthy();

    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 4,
        nComments: 3,
        totalVotes: 12,
        votesPerVoterAvg: 3,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0, y: 1, index: 2 },
        { x: 1, y: 1, index: 3 },
      ],
      statementCoords: [{ x: 0, y: 0, index: 0 }],
      commentStats: [],
      clusterAssignments: [0, 0, 1, 1],
      clusterCount: 2,
      repQuestions: {},
    });

    render(<PolisReport {...baseReportProps} slug="demo" questionResponses={seededQuestionResponses} />);

    await waitFor(() => {
      expect(screen.getByText('List of Participants')).toBeInTheDocument();
      expect(screen.getByTitle(participantLabel)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }));
    expect(screen.getByRole('button', { name: 'All Questions' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Ratings', hidden: true })).toHaveAttribute('aria-expanded', 'false');

    expect(screen.getByText('List of Participants')).toBeInTheDocument();
    expect(screen.queryByTitle(participantLabel)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand All' }));

    expect(screen.getByTitle(participantLabel)).toBeInTheDocument();
    ['Binary', 'Freeform', 'Ratings', 'Multiple choice', 'Quadratic allocation'].forEach((name) => {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'true');
    });
    const folds = (within) => [...within.querySelectorAll('details')].map((details) => details.open);
    const sections = () => screen.getByTestId('ce-polis-answer-sections');
    expect(folds(sections()).length).toBeGreaterThan(1);
    expect(folds(sections()).every(Boolean)).toBe(true);

    // Collapse All folds them again: All Questions opened by hand shows its questions folded.
    fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }));
    fireEvent.click(screen.getByRole('button', { name: 'All Questions' }));
    expect(folds(sections()).length).toBeGreaterThan(1);
    expect(folds(sections()).some(Boolean)).toBe(false);
  });

  describe('people outside the analysis', () => {
    // Four people answered; the second answered too little to be in the analysis, but is shown in group 0.
    const responseRow = (responder, value) => ({
      responder,
      questionId: 'q1',
      response: JSON.stringify({ type: 'binary', prompt: 'Prompt', answer: { value } }),
    });
    const questionResponses = {
      q1: [
        responseRow('p0', 'Agree'),
        responseRow('p1', 'Disagree'),
        responseRow('p2', 'Disagree'),
        responseRow('p3', 'Disagree'),
      ],
    };
    const analysis = { short: 'Summary', long: 'Long summary', name: 'Group' };
    // Later tests rely on the mocks they find, so these are put back.
    let previousMath;
    let previousClustering;

    beforeEach(() => {
      previousMath = computePolisConversationMath.getMockImplementation();
      previousClustering = clusterUMAPPointsKmeans.getMockImplementation();
      analyzeClusterOpinions.mockReset();
      analyzeClusterOpinions.mockResolvedValue(analysis);
      computePolisConversationMath.mockReturnValue({
        stats: { nParticipants: 4, nComments: 1, totalVotes: 4, votesPerVoterAvg: 1 },
        participantCoords: [
          { x: 0, y: 0, index: 0 },
          { x: 0.1, y: 0, index: 1 },
          { x: 1, y: 0, index: 2 },
          { x: 1.1, y: 0, index: 3 },
        ],
        statementCoords: [{ x: 0, y: 0, index: 0 }],
        commentStats: [],
        clusterAssignments: [0, 0, 1, 1],
        analyticalClusterAssignments: [0, -1, 1, 1],
        inConversationParticipantIndices: [0, 2, 3],
        clusterCount: 2,
        repQuestions: {
          0: [{ label: '#1', questionIndex: 0, prompt: 'Prompt', difference: 0.5, repfulFor: 'agree' }],
          1: [{ label: '#1', questionIndex: 0, prompt: 'Prompt', difference: 0.5, repfulFor: 'disagree' }],
        },
      });
      findRepresentativeQuestions.mockImplementation((_matrix, assignments) =>
        Object.fromEntries(
          [...new Set(assignments.filter((group) => group >= 0))].map((group) => [
            group,
            [
              {
                label: '#1',
                questionIndex: 0,
                prompt: 'Prompt',
                difference: 0.5,
                repfulFor: group ? 'disagree' : 'agree',
              },
            ],
          ]),
        ),
      );
      // The first person is one group, everyone else the other.
      clusterUMAPPointsKmeans.mockImplementation((points = []) => points.map((_, position) => (position ? 1 : 0)));
    });

    afterEach(() => {
      computePolisConversationMath.mockImplementation(previousMath);
      clusterUMAPPointsKmeans.mockImplementation(previousClustering);
      findRepresentativeQuestions.mockImplementation(() => ({}));
      analyzeClusterOpinions.mockReset();
      analyzeClusterOpinions.mockImplementation(
        jest.requireActual('../../utilities/ai/aiClient.js').analyzeClusterOpinions,
      );
    });

    const expectAnalysedCounts = async () => {
      fireEvent.click(await screen.findByLabelText('Expand Clusters'));
      expect(await screen.findByText('100% agree in this cluster · 33% overall')).toBeInTheDocument();
      expect(screen.getByText('100% disagree in this cluster · 67% overall')).toBeInTheDocument();
      // Each section's bar, then the other cluster's beside it: nobody's vote is counted for the second person.
      expect(screen.getAllByRole('img', { name: 'Agree 1, unsure 0, disagree 0' })).toHaveLength(2);
      expect(screen.getAllByRole('img', { name: 'Agree 0, unsure 0, disagree 2' })).toHaveLength(2);

      fireEvent.click(await screen.findByTestId(E2E_TESTIDS.POLIS_ANALYZE_CLUSTERS));
      await waitFor(() => expect(analyzeClusterOpinions).toHaveBeenCalled());
      expect(analyzeClusterOpinions.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          clusterIndex: 0,
          clusterSize: 1,
          topStatements: [
            expect.objectContaining({
              cluster: expect.objectContaining({ agree: 1, disagree: 0, responded: 1 }),
              overall: expect.objectContaining({ agree: 1, disagree: 2, responded: 3 }),
            }),
          ],
        }),
      );
      expect(analyzeClusterOpinions.mock.calls[0][1]).toEqual(expect.objectContaining({ sizes: { 0: 1, 1: 2 } }));
    };

    it('keeps each group the same colour on the map and in comparisons', async () => {
      // Group 0 is too small for an outline, so group 1 is the first one drawn.
      computePolisConversationMath.mockReturnValue({
        ...computePolisConversationMath(),
        clusterAssignments: [0, 1, 1, 1],
        analyticalClusterAssignments: [0, 1, 1, 1],
        inConversationParticipantIndices: [0, 1, 2, 3],
      });
      const { container } = render(
        <PolisReport {...baseReportProps} slug="edge" questionResponses={questionResponses} />,
      );

      fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });
      await screen.findByDisplayValue(REPORT_DEFAULT_EMBEDDING_LABEL);
      fireEvent.click(await screen.findByLabelText('Expand Clusters'));

      const dots = [...container.querySelectorAll('circle[r="5"]')].map((dot) => dot.getAttribute('fill'));
      expect(dots).toEqual([
        POLIS_CLUSTER_COLORS[0],
        POLIS_CLUSTER_COLORS[1],
        POLIS_CLUSTER_COLORS[1],
        POLIS_CLUSTER_COLORS[1],
      ]);
      // Cluster 1 is the first name in Cluster 0's comparison, which once gave it the first colour.
      const comparison = (await screen.findAllByText('Cluster 1')).find((label) => label.style.color);
      expect(comparison.getAttribute('style')).toContain(POLIS_CLUSTER_COLORS[1]);
    });

    it('leaves them out of counts in the default UMAP view', async () => {
      render(<PolisReport {...baseReportProps} slug="edge" questionResponses={questionResponses} />);

      await waitFor(() => expect(clusterUMAPPointsKmeans).toHaveBeenCalled());
      expect(clusterUMAPPointsKmeans.mock.lastCall[0].map((point) => point.index)).toEqual([0, 2, 3]);
      await expectAnalysedCounts();
    });

    it('leaves them out of counts after the group count is set by hand', async () => {
      render(<PolisReport {...baseReportProps} slug="edge" questionResponses={questionResponses} />);

      fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'SVD' } });
      await screen.findByDisplayValue('SVD/PCA');
      await expectAnalysedCounts();
    });

    it('leaves them out of counts in Polis Auto', async () => {
      render(<PolisReport {...baseReportProps} slug="edge" questionResponses={questionResponses} />);

      fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });
      await screen.findByDisplayValue(REPORT_DEFAULT_EMBEDDING_LABEL);
      await expectAnalysedCounts();
    });
  });

  it('defaults built-in /session/demo to UMAP with the automatic group count and still exposes precomputed Polis analysis after switching modes', async () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 4,
        nComments: 3,
        totalVotes: 12,
        votesPerVoterAvg: 3,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0, y: 1, index: 2 },
        { x: 1, y: 1, index: 3 },
      ],
      statementCoords: [{ x: 0, y: 0, index: 0 }],
      commentStats: [],
      clusterAssignments: [0, 0, 1, 1],
      clusterCount: 2,
      repQuestions: {},
    });

    render(<PolisReport {...baseReportProps} slug="demo" questionResponses={seededQuestionResponses} />);

    const embeddingSelect = screen.getByDisplayValue('UMAP');
    const clusterInput = screen.getByRole('spinbutton');

    expect(screen.getByDisplayValue('UMAP')).toBeInTheDocument();
    // No one has set a number, so the box shows the automatic one.
    expect(clusterInput).toHaveValue(2);

    fireEvent.change(embeddingSelect, { target: { value: 'POLIS' } });

    expect(screen.getByDisplayValue(REPORT_DEFAULT_EMBEDDING_LABEL)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).toHaveLength(3);
    });
  });

  it('hydrates demo-2 authored cluster labels after switching to Polis Auto', async () => {
    render(<PolisReport {...baseReportProps} slug="demo-2" />);

    fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });

    await waitFor(() => {
      expect(screen.getByText('Cluster 0: Builders & Engineers')).toBeInTheDocument();
      expect(screen.getByText('Cluster 1: Precautionary Stewards')).toBeInTheDocument();
      expect(screen.getByText('Cluster 2: Democratic Humanists')).toBeInTheDocument();
      expect(screen.getAllByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).toHaveLength(3);
    });
  });

  it('separates summaries for different filtered participants with identical cluster assignments', () => {
    const common = { activeClusterAssignments: [0, 1], allQuestions: ['q1'] };
    const first = buildClusterAnalysisDataKey({ ...common, allResponders: ['0x111', '0x222'] });
    expect(first).not.toBe(buildClusterAnalysisDataKey({ ...common, allResponders: ['0x333', '0x444'] }));
    expect(first).not.toBe(buildClusterAnalysisDataKey({ ...common, allResponders: ['0x222', '0x111'] }));
    expect(first).toBe(buildClusterAnalysisDataKey({ ...common, allResponders: ['0x111', '0x222'] }));
  });

  it('keeps cluster summaries only for the most recent views', () => {
    let cache = {};
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].forEach((key) => {
      cache = rememberClusterAnalysis(cache, key, { 0: { short: key, long: '' } });
    });
    expect(Object.keys(cache)).toEqual(['c', 'd', 'e', 'f', 'g', 'h']);

    cache = rememberClusterAnalysis(cache, 'd', { ...cache.d, 1: { short: 'd1', long: '' } });
    cache = rememberClusterAnalysis(cache, 'i', {});
    expect(Object.keys(cache)).toEqual(['e', 'f', 'g', 'h', 'd', 'i']);
    expect(cache.d[1].short).toBe('d1');
  });

  it('keys cluster summaries on every character of the question prompts', () => {
    const common = { activeClusterAssignments: [0, 1], allQuestions: ['q1'], allResponders: ['0x1', '0x2'] };
    expect(buildClusterAnalysisDataKey({ ...common, questionPrompts: { q1: 'Raise taxes' } })).not.toBe(
      buildClusterAnalysisDataKey({ ...common, questionPrompts: { q1: 'Lower taxes' } }),
    );
  });

  it('keeps cluster summaries across refreshes with the same votes and drops them when a vote changes', () => {
    const sharedArgs = {
      activeClusterAssignments: [0, 1, 1, 0],
      activeClusterCount: 2,
      activeRepQuestions: { 0: [{ questionIndex: 0 }], 1: [{ questionIndex: 1 }] },
      embeddingChoice: 'UMAP',
      questionPrompts: { 0: 'Prompt A', 1: 'Prompt B' },
      allQuestions: ['q0', 'q1'],
      allResponders: ['0x1', '0x2', '0x3', '0x4'],
    };
    const votes = () => [
      [1, -1, 0, null],
      [-1, 1, 1, 0],
    ];
    const before = buildClusterAnalysisDataKey({ ...sharedArgs, ratingMatrix: votes() });

    // A live refresh rebuilds equal data in new arrays and bumps the response
    // nonce; the key, and so the cached summaries, must survive it.
    expect(buildClusterAnalysisDataKey({ ...sharedArgs, ratingMatrix: votes() })).toBe(before);
    expect(buildClusterAnalysisDataKey({ ...sharedArgs, ratingMatrix: votes(), questionResponsesNonce: 7 })).toBe(
      before,
    );

    const changed = votes();
    changed[1][3] = -1;
    expect(buildClusterAnalysisDataKey({ ...sharedArgs, ratingMatrix: changed })).not.toBe(before);
    const answered = votes();
    answered[0][3] = 0;
    expect(buildClusterAnalysisDataKey({ ...sharedArgs, ratingMatrix: answered })).not.toBe(before);
    // Moving a vote between questions changes the content too.
    expect(
      buildClusterAnalysisDataKey({
        ...sharedArgs,
        ratingMatrix: [
          [1, -1, 0],
          [null, -1, 1, 1, 0],
        ],
      }),
    ).not.toBe(before);
  });

  it('defaults custom demo datasets to UMAP with the automatic group count and clears manual K in Polis Auto mode', () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 4,
        nComments: 3,
        totalVotes: 12,
        votesPerVoterAvg: 3,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0, y: 1, index: 2 },
        { x: 1, y: 1, index: 3 },
      ],
      statementCoords: [{ x: 0, y: 0, index: 0 }],
      commentStats: [],
      clusterAssignments: [0, 0, 1, 1],
      clusterCount: 2,
      repQuestions: {},
    });

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        questionResponses={seededQuestionResponses}
        demoDataFirstLoad={true}
        demoDataBySlug={{ edge: { ...getPolisDemoDatasetForSlug('demo') } }}
      />,
    );

    const embeddingSelect = screen.getByDisplayValue('UMAP');
    const clusterInput = screen.getByRole('spinbutton');
    const statementsToggle = screen.getByLabelText('Statements');
    // The projection and the layers sit behind the gear.
    const gear = screen.getByRole('button', { name: 'Graph settings' });
    expect(gear).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(gear);
    expect(gear).toHaveAttribute('aria-expanded', 'true');
    const options = screen.getAllByRole('option');

    expect(screen.getByDisplayValue('UMAP')).toBeInTheDocument();
    expect(options[0]).toHaveTextContent('UMAP');
    // No one has set a number, so the box shows the automatic one.
    expect(clusterInput).toHaveValue(2);
    expect(statementsToggle).not.toBeChecked();

    fireEvent.click(statementsToggle);
    expect(screen.getByDisplayValue('SVD/PCA')).toBeInTheDocument();
    expect(statementsToggle).toBeChecked();

    fireEvent.change(clusterInput, { target: { value: '4' } });
    expect(clusterInput).toHaveValue(4);

    fireEvent.change(embeddingSelect, { target: { value: 'POLIS' } });
    expect(screen.getByDisplayValue(REPORT_DEFAULT_EMBEDDING_LABEL)).toBeInTheDocument();
    expect(clusterInput).toHaveValue(2);
    expect(statementsToggle).not.toBeChecked();

    // The title line carries Clusters and the gear; the old Auto button is gone, and Reset is the way back.
    expect(screen.queryByRole('button', { name: 'Auto' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Graph settings' })).toBeVisible();
    fireEvent.change(clusterInput, { target: { value: '5' } });
    expect(screen.getByRole('status')).toHaveTextContent('You set 5 clusters. Reset returns to the automatic number.');
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(clusterInput).toHaveValue(2);
    expect(screen.getByDisplayValue('UMAP')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('The number of clusters is chosen automatically.');
  });

  it('hides statement dots when switching from SVD/PCA back to Polis Auto', () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 3,
        nComments: 1,
        totalVotes: 3,
        votesPerVoterAvg: 1,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0.5, y: 1, index: 2 },
      ],
      statementCoords: [{ x: 10, y: 0, index: 0 }],
      commentStats: [],
      clusterAssignments: [0, 0, 1],
      clusterCount: 2,
      repQuestions: {},
    });

    const { container } = render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        questionResponses={seededQuestionResponses}
        demoDataFirstLoad={true}
        demoDataBySlug={{ edge: { ...getPolisDemoDatasetForSlug('demo') } }}
      />,
    );
    const statementsToggle = screen.getByLabelText('Statements');
    const embeddingSelect = screen.getByDisplayValue('UMAP');

    fireEvent.click(statementsToggle);
    expect(screen.getByDisplayValue('SVD/PCA')).toBeInTheDocument();
    expect(container.querySelector('circle[r="3"]')).not.toBeNull();

    fireEvent.change(embeddingSelect, { target: { value: 'POLIS' } });

    expect(screen.getByDisplayValue(REPORT_DEFAULT_EMBEDDING_LABEL)).toBeInTheDocument();
    expect(screen.getByLabelText('Statements')).not.toBeChecked();
    expect(container.querySelector('circle[r="3"]')).toBeNull();
  });

  it('includes statement coordinates when scaling the comment overlay', () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 3,
        nComments: 1,
        totalVotes: 3,
        votesPerVoterAvg: 1,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0.5, y: 1, index: 2 },
      ],
      statementCoords: [{ x: 10, y: 0, index: 0 }],
      commentStats: [],
      clusterAssignments: [0, 0, 1],
      clusterCount: 2,
      repQuestions: {},
    });

    const { container } = render(
      <PolisReport {...baseReportProps} slug="demo" questionResponses={seededQuestionResponses} />,
    );
    fireEvent.click(screen.getByLabelText('Statements'));

    const statementCircle = container.querySelector('circle[r="3"]');
    expect(statementCircle).not.toBeNull();
    expect(Math.abs(Number(statementCircle.getAttribute('cx') || 0))).toBeLessThanOrEqual(210);
  });

  it('does not show the empty-state fallback when built-in demo data is available', () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 69,
        nComments: 100,
        totalVotes: 3200,
        votesPerVoterAvg: 46.38,
      },
      participantCoords: [{ x: 0, y: 0, index: 0 }],
      statementCoords: [{ x: 0, y: 0, index: 0 }],
      commentStats: [],
      clusterAssignments: [0],
      clusterCount: 1,
      repQuestions: { 0: [] },
    });

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        questionResponses={seededQuestionResponses}
        demoDataFirstLoad={true}
        demoDataBySlug={{ edge: { ...getPolisDemoDatasetForSlug('demo') } }}
      />,
    );

    expect(screen.queryByText('No readable responses match the current filters.')).not.toBeInTheDocument();
    expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
  });

  it('memoizes beeswarm comment stats across rerenders with unchanged data', () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 4,
        nComments: 2,
        totalVotes: 8,
        votesPerVoterAvg: 2,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0, y: 1, index: 2 },
        { x: 1, y: 1, index: 3 },
      ],
      statementCoords: [],
      commentStats: [
        { commentIndex: 0, extremity: 0, total: 4 },
        { commentIndex: 1, extremity: 1, total: 4 },
      ],
      clusterAssignments: [0, 0, 1, 1],
      clusterCount: 2,
      repQuestions: {},
    });

    const { rerender } = render(<PolisReport {...baseReportProps} slug="demo" />);

    expect(computePolisCommentStats).not.toHaveBeenCalled();
    expect(screen.getByTestId('ce-polis-beeswarm-plot')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^ce-polis-beeswarm-point-/)).toHaveLength(2);

    rerender(<PolisReport {...baseReportProps} slug="demo" />);

    expect(computePolisCommentStats).not.toHaveBeenCalled();
  });

  it('recomputes fallback comment stats when Polis math fails after the initial render', async () => {
    computePolisConversationMath.mockImplementation(() => {
      throw new Error('math exploded');
    });

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        demoDataFirstLoad={true}
        demoDataBySlug={{
          edge: {
            comments: [{ commentId: 'edge-c1', commentBody: 'Edge prompt', type: 'binary' }],
            participantsVotes: [
              { participant: 'edge-user-1', votes: { 0: 1 } },
              { participant: 'edge-user-2', votes: { 0: -1 } },
            ],
          },
        }}
      />,
    );

    await waitFor(() => {
      expect(computePolisCommentStats).toHaveBeenCalled();
    });
  });

  it('keeps a single auto cluster in exploratory mode when Polis math finds one group', async () => {
    computePolisConversationMath.mockReturnValue({
      stats: {
        nParticipants: 3,
        nComments: 2,
        totalVotes: 6,
        votesPerVoterAvg: 2,
      },
      participantCoords: [
        { x: 0, y: 0, index: 0 },
        { x: 1, y: 0, index: 1 },
        { x: 0, y: 1, index: 2 },
      ],
      statementCoords: [],
      commentStats: [
        { commentIndex: 0, extremity: 0, total: 3 },
        { commentIndex: 1, extremity: 1, total: 3 },
      ],
      clusterAssignments: [0, 0, 0],
      clusterCount: 1,
      repQuestions: {},
    });

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        questionResponses={seededQuestionResponses}
        demoDataFirstLoad={true}
        demoDataBySlug={{ edge: { ...getPolisDemoDatasetForSlug('demo') } }}
      />,
    );

    const clusterInput = screen.getByRole('spinbutton');

    fireEvent.change(clusterInput, { target: { value: '' } });

    await waitFor(
      () => {
        expect(clusterInput).toHaveValue(1);
      },
      { timeout: 5000 },
    );
  });

  it('hydrates precomputed cluster analysis when demo data includes a matching versioned fixture', () => {
    const demoDataset = getPolisDemoDatasetForSlug('demo');
    const demoMatrix = buildRatingMatrixFromDemo(demoDataset);
    const precomputedState = buildPrecomputedDemoClusterState(demoDataset);

    expect(demoDataset?.clusterAnalysisVersion).toBe(2);
    expect(demoDataset?.clusterAnalysis?.length || 0).toBeGreaterThan(0);
    expect(demoMatrix.matrix?.length).toBeGreaterThan(0);
    expect(demoMatrix.responders?.length).toBeGreaterThan(0);
    expect(precomputedState).toEqual(
      expect.objectContaining({
        clusterCount: demoDataset.clusterAnalysis.length,
      }),
    );
  });

  it('hydrates built-in /session/demo with ready precomputed analysis cache entries', () => {
    const demoDataset = getPolisDemoDatasetForSlug('demo');
    const precomputedState = buildPrecomputedDemoClusterState(demoDataset);

    expect(precomputedState).not.toBeNull();
    expect(Object.keys(precomputedState.analysisCacheByClusterIndex || {})).toEqual(['0', '1', '2']);
    expect(precomputedState.analysisCacheByClusterIndex[0]).toEqual(
      expect.objectContaining({
        name: 'Technocratic Innovators',
        short: expect.stringMatching(/Inventors and technical optimists/i),
      }),
    );
    expect(precomputedState.analysisCacheByClusterIndex[2]).toEqual(
      expect.objectContaining({
        name: 'Governance & Guardrails',
        short: expect.stringMatching(/Safety-minded institutionalists/i),
      }),
    );
    expect(
      Object.values(precomputedState.repQuestions)
        .flat()
        .every((question) => question.difference === null),
    ).toBe(true);
  });

  it('shows actual response percentages even when demo representative differences are missing', async () => {
    render(<PolisReport {...baseReportProps} slug="demo" questionResponses={seededQuestionResponses} />);

    fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });

    expect(await screen.findAllByText(/% (agree|disagree) in this cluster · \d+% overall/)).not.toHaveLength(0);
    expect(screen.queryByText(/by 0\.0 percentage points/i)).not.toBeInTheDocument();
  });

  it.each([
    ['agree', '50% agree in this cluster · 33% overall'],
    ['disagree', '0% disagree in this cluster · 33% overall'],
  ])('compares %s percentages using respondents, including unsure votes', (stance, expected) => {
    computePolisConversationMath.mockReturnValue({
      stats: { nParticipants: 4, nComments: 2, totalVotes: 4, votesPerVoterAvg: 1 },
      participantCoords: [],
      statementCoords: [],
      commentStats: [],
      clusterAssignments: [0, 0, 1, 0],
      clusterCount: 2,
      repQuestions: {
        0: [{ questionIndex: 0, label: '#1', prompt: 'A test statement', repfulFor: stance, difference: null }],
      },
    });
    const responses = {
      q1: ['Agree', 'Unsure', 'Disagree'].map((value, index) => ({
        responder: `person-${index}`,
        response: { type: 'binary', prompt: 'A test statement', answer: { value } },
      })),
      q2: [
        {
          responder: 'person-3',
          response: { type: 'binary', prompt: 'Another statement', answer: { value: 'Agree' } },
        },
      ],
    };
    render(<PolisReport {...baseReportProps} questionResponses={responses} />);
    fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Expand Clusters' }));
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText(/percentage points/)).not.toBeInTheDocument();
  });

  it('skips precomputed cluster analysis when the fixture version does not match', () => {
    const demoDataset = getPolisDemoDatasetForSlug('demo');
    const staleVersionDataset = {
      ...demoDataset,
      clusterAnalysisVersion: 1,
    };

    expect(buildPrecomputedDemoClusterState(staleVersionDataset)).toBeNull();
  });

  it('does not auto-apply precomputed cluster analysis for a caller-provided demo dataset on /session/demo', () => {
    const customDemoDataset = {
      ...getPolisDemoDatasetForSlug('demo'),
    };

    expect(buildPrecomputedDemoClusterState(customDemoDataset)).not.toBeNull();

    render(<PolisReport {...baseReportProps} slug="demo" demoDataBySlug={{ demo: customDemoDataset }} />);

    expect(screen.queryByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).not.toBeInTheDocument();
  });

  it('does not auto-apply precomputed cluster analysis for a non-demo slug with custom demo data', () => {
    const customEdgeDataset = {
      ...getPolisDemoDatasetForSlug('demo'),
    };

    expect(buildPrecomputedDemoClusterState(customEdgeDataset)).not.toBeNull();

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        demoDataFirstLoad={true}
        demoDataBySlug={{ edge: customEdgeDataset }}
      />,
    );

    openSettingsRow();

    expect(screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE)).toBeChecked();
    expect(screen.queryByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).not.toBeInTheDocument();
  });

  it('prefers a caller-provided slug dataset for custom demo pages', () => {
    const customEdgeData = {
      comments: [{ commentId: 'edge-c1', commentBody: 'Edge custom prompt' }],
      participantsVotes: [{ participant: 'edge-user-1', votes: { 0: 1 } }],
    };

    expect(
      getPolisDemoDatasetForSlug('edge', {
        demoDataBySlug: { edge: customEdgeData },
        allowFallback: false,
      }),
    ).toBe(customEdgeData);
  });

  it('resets the default demo toggle when the report slug changes', async () => {
    const { rerender } = render(<PolisReport {...baseReportProps} slug="demo" />);

    openSettingsRow();
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE)).toBeChecked();

    rerender(<PolisReport {...baseReportProps} slug="edge" />);

    openSettingsRow();
    await waitFor(() => {
      expect(screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE)).not.toBeChecked();
    });
  });

  it('allows custom demo pages to force demo mode while using slug-scoped datasets', () => {
    const customEdgeData = {
      comments: [{ commentId: 'edge-c1', commentBody: 'Edge custom prompt' }],
      participantsVotes: [{ participant: 'edge-user-1', votes: { 0: 1 } }],
    };

    render(
      <PolisReport
        {...baseReportProps}
        slug="edge"
        demoDataFirstLoad={true}
        demoDataBySlug={{ edge: customEdgeData }}
      />,
    );

    openSettingsRow();

    expect(screen.getByTestId(E2E_TESTIDS.POLIS_DEMO_DATA_TOGGLE)).toBeChecked();
  });

  it('keeps invalid responder ids out of the participant list when only some demo users have xids', () => {
    expect(
      getRenderableParticipantList(
        ['0x0000000000000000000000000000000000000001', 'edge-user-1', '0x0000000000000000000000000000000000000001'],
        {
          '0x0000000000000000000000000000000000000001': 'Franklin',
        },
      ),
    ).toEqual(['0x0000000000000000000000000000000000000001']);
  });

  it('orders participants by when they first answered, those with no answer time last', () => {
    const row = (responder, timeStamp) => ({
      responder,
      questionId: 'q',
      response: JSON.stringify({ type: 'binary', answer: { value: 'Agree' }, ...(timeStamp ? { timeStamp } : {}) }),
    });
    const times = firstAnswerTimes({
      q1: [row('0xB', 3_000_000_000_000), row('0xC'), row('0xA', 2_000_000_000_000)],
      // The earliest of B's answers counts; D's time is in seconds.
      q2: [row('0xB', 1_000_000_000_000), row('0xD', 1_500_000_000)],
    });
    expect(orderByFirstAnswer(['0xe', '0xa', '0xc', '0xb', '0xd'], times)).toEqual(['0xb', '0xd', '0xa', '0xe', '0xc']);
  });

  it('shows the earliest first answer at the top of the List of Participants', async () => {
    const address = (digit) => `0x${digit.repeat(40)}`;
    const row = (digit, qid, timeStamp) => ({
      responder: address(digit),
      questionId: qid,
      response: JSON.stringify({ type: 'binary', prompt: `Prompt ${qid}`, answer: { value: 'Agree' }, timeStamp }),
    });
    const responses = {
      q1: [row('1', 'q1', 1_700_000_300_000), row('2', 'q1', 1_700_000_200_000), row('3', 'q1', 1_700_000_100_000)],
      q2: [row('1', 'q2', 1_700_000_000_000)],
    };
    render(<PolisReport {...baseReportProps} slug="first-answers" questionResponses={responses} />);
    await waitFor(() => expect(screen.getByTitle(address('1'))).toBeInTheDocument());
    const listed = screen
      .getAllByTitle(/^0x[0-9a-f]{40}$/)
      .filter((node) => node.textContent.includes('0x'))
      .map((node) => node.getAttribute('title'));
    expect(listed).toEqual([address('1'), address('3'), address('2')]);
  });

  it('resolves demo historical participants to blockie avatars instead of remote photos', () => {
    expect(getPolisHistoricalParticipantAvatar('Franklin', '0xabc') || '').not.toMatch(/^https?:/i);
  });

  it('builds demo rating matrices from binary and legacy untyped comments only', () => {
    const demoData = {
      comments: [
        { commentId: 'c-binary-1', commentBody: 'Binary 1', type: 'binary' },
        { commentId: 'c-multi', commentBody: 'Multi', type: 'multichoice' },
        { commentId: 'c-legacy', commentBody: 'Legacy untyped' },
        { commentId: 'c-rating', commentBody: 'Rating', type: 'rating' },
        { commentId: 'c-freeform', commentBody: 'Freeform', type: 'freeform' },
        { commentId: 'c-binary-2', commentBody: 'Binary 2', type: 'binary' },
      ],
      participantsVotes: [
        {
          participant: 'participant-1',
          votes: {
            0: 1,
            1: -1,
            2: 0,
            5: 1,
          },
        },
        {
          participant: 'participant-2',
          votes: {
            0: -1,
            3: 1,
            4: 0,
            5: -1,
          },
        },
      ],
    };

    const out = buildRatingMatrixFromDemo(demoData);

    expect(out.questions).toEqual(['c-binary-1', 'c-legacy', 'c-binary-2']);
    expect(out.promptsMap).toEqual({
      'c-binary-1': 'Binary 1',
      'c-legacy': 'Legacy untyped',
      'c-binary-2': 'Binary 2',
    });
    expect(out.matrix).toEqual([
      [1, -1],
      [0, null],
      [1, -1],
    ]);
    expect(out.questions).not.toContain('c-multi');
    expect(out.questions).not.toContain('c-rating');
    expect(out.questions).not.toContain('c-freeform');
  });
});

describe('Polis mixed answer report filtering', () => {
  const makeRows = (type, values) =>
    values.map((value, i) => ({
      responder: `person-${i}`,
      response: JSON.stringify({ type, prompt: `${type} prompt`, answer: { value } }),
    }));
  const metadata = {
    rating: { type: 'rating', prompt: 'Tagged rating', tags: [' Mobility '] },
    quadratic: { type: 'quadratic', prompt: 'Tagged allocation', tags: ['mobility'], options: ['Bus', 'Garden'] },
    emptyTags: { type: 'freeform', tags: [] },
    otherTag: { type: 'freeform', tags: ['housing'] },
  };
  const responses = {
    rating: makeRows('rating', [0, 8]),
    quadratic: makeRows('quadratic', [[2, -3]]),
    emptyTags: makeRows('freeform', ['Untagged']),
    otherTag: makeRows('freeform', ['Other tag']),
    unknown: makeRows('freeform', ['Unknown tags']),
  };

  beforeEach(() => {
    cacheScripts.peekCacheSync.mockImplementation((namespace) =>
      namespace === 'questionsCache' ? { 84532: { questions: metadata } } : {},
    );
  });

  it('filters by question tags, excludes missing tags, and updates the displayed sections when filters change', () => {
    const { rerender } = render(
      <PolisReport
        {...baseReportProps}
        questionResponses={responses}
        filterState={{ selectedTags: ['MOBILITY'] }}
        disclaimersActive
      />,
    );
    expect(screen.getByText('Tagged rating')).toBeInTheDocument();
    expect(screen.getByText('Tagged allocation')).toBeInTheDocument();
    expect(screen.queryByText('Untagged')).not.toBeInTheDocument();
    expect(screen.queryByText('Unknown tags')).not.toBeInTheDocument();
    expect(screen.queryByText(/Only non-encrypted, binary/)).not.toBeInTheDocument();
    rerender(
      <PolisReport {...baseReportProps} questionResponses={responses} filterState={{ selectedTags: ['housing'] }} />,
    );
    expect(screen.queryByText('Tagged rating')).not.toBeInTheDocument();
    expect(screen.getByText('Other tag')).toBeInTheDocument();
    rerender(
      <PolisReport {...baseReportProps} questionResponses={responses} filterState={{ selectedTags: ['missing'] }} />,
    );
    expect(screen.getByText('No readable responses match the current filters.')).toBeInTheDocument();
  });

  it('ranks non-binary questions by response count after tag and type filtering', () => {
    expect(
      Object.keys(
        applyFilterStateToAggregator(
          responses,
          { id: 84532 },
          { selectedTags: ['mobility'], topQuestions: { count: 1, by: 'responses' } },
          '',
        ),
      ),
    ).toEqual(['rating']);
    expect(
      Object.keys(applyFilterStateToAggregator(responses, { id: 84532 }, { questionTypes: ['quadratic'] }, '')),
    ).toEqual(['quadratic']);
  });

  it('leaves cleared allocations out of the response count that ranks questions', () => {
    const top = (allocations) =>
      Object.keys(
        applyFilterStateToAggregator(
          { ...responses, quadratic: makeRows('quadratic', allocations) },
          { id: 84532 },
          { selectedTags: ['mobility'], topQuestions: { count: 1, by: 'responses' } },
          '',
        ),
      );
    // Three allocations outrank the rating's two answers, unless two were cleared to every vote at 0.
    expect(
      top([
        [2, -3],
        [1, 1],
        [0, 2],
      ]),
    ).toEqual(['quadratic']);
    expect(
      top([
        [2, -3],
        [0, 0],
        [0, 0],
      ]),
    ).toEqual(['rating']);
  });

  it('opens Raw Results’ filter panel from the Active Filters line, and its changes go to the shared filter', async () => {
    const onFilterChange = jest.fn();
    render(
      <PolisReport
        {...baseReportProps}
        questionResponses={responses}
        filterState={{}}
        onFilterChange={onFilterChange}
      />,
    );
    // The button takes the Active Filters label's place, so its name says what the row shows.
    const filter = screen.getByRole('button', { name: 'Filter: none active' });
    // One row: the button, its (?), then the filters. The button stays out of the PDF, like the Report's other
    // controls, and the label it replaces, with its colon, is kept for the PDF and print only.
    const row = filter.closest('.statsItem');
    expect(row).toHaveClass('activeFiltersItem');
    expect(row.firstElementChild).toContainElement(filter);
    expect(filter.parentElement).toHaveClass('pdfIgnore');
    expect(within(row).getByText('Active Filters')).toHaveClass('replacedLabel');
    expect(within(row).getByText(':')).toHaveClass('replacedLabel');
    const value = row.querySelector('.statValue');
    expect(value).toHaveTextContent('None');
    expect(filter.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(filter).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(filter);
    const panel = await screen.findByTestId('report-filter-panel');
    expect(filter).toHaveAttribute('aria-expanded', 'true');
    expect(panel.parentElement).toHaveClass('pdfIgnore');
    // The questions with answers, by their cached details, and who answered each.
    expect(panel.dataset.questions).toBe('Tagged rating|Tagged allocation');
    expect(panel.dataset.people).toContain('rating:person-0,person-1|quadratic:person-0');

    fireEvent.click(within(panel).getByRole('button', { name: 'Pick housing' }));
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ selectedTags: ['housing'] }));
    fireEvent.click(filter);
    expect(screen.queryByTestId('report-filter-panel')).not.toBeInTheDocument();
  });

  it('changes the filter live: the row lists it and the Report follows, with the panel still open', async () => {
    const LiveReport = () => {
      const [filterState, setFilterState] = React.useState({});
      return (
        <PolisReport
          {...baseReportProps}
          questionResponses={responses}
          filterState={filterState}
          onFilterChange={setFilterState}
        />
      );
    };
    render(<LiveReport />);
    const value = () =>
      screen
        .getByRole('button', { name: /^Filter: / })
        .closest('.statsItem')
        .querySelector('.statValue');
    // Summary and Statistics' question count.
    const questions = () =>
      value()
        .closest('.statsRow')
        .parentElement.textContent.match(/Questions[^:]*:\s*(\d+)/)?.[1];
    expect(value()).toHaveTextContent('None');
    const unfiltered = questions();
    expect(Number(unfiltered)).toBeGreaterThan(1);

    fireEvent.click(screen.getByRole('button', { name: 'Filter: none active' }));
    const panel = await screen.findByTestId('report-filter-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Pick housing' }));
    // No reload and no other page: the row lists the new filter, the Report narrows to it, and the panel stays.
    await waitFor(() => expect(value()).toHaveTextContent('Tags: #housing'));
    expect(screen.getByRole('button', { name: 'Filter: 1 active' })).toHaveAttribute('aria-expanded', 'true');
    expect(questions()).toBe('1');
    expect(screen.getByText('Other tag')).toBeInTheDocument();
    expect(screen.queryByText('Tagged rating')).not.toBeInTheDocument();
    expect(screen.getByTestId('report-filter-panel')).toBe(panel);
  });

  it('shows no Filter button where the Report cannot change the filter, and keeps the Active Filters label', () => {
    render(<PolisReport {...baseReportProps} questionResponses={responses} filterState={{}} />);
    expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Filter/ })).not.toBeInTheDocument();
    const label = screen.getByText('Active Filters');
    expect(label).not.toHaveClass('replacedLabel');
    const row = label.closest('.statsItem');
    expect(within(row).getByText(':')).not.toHaveClass('replacedLabel');
    // The label, its PDF footnote mark, then the filters.
    expect(row).toHaveTextContent(/^Active Filters\S*:\s*None$/);
  });

  it('names the Filter button for how many filters the row lists, a line each', () => {
    render(
      <PolisReport
        {...baseReportProps}
        questionResponses={responses}
        filterState={{ selectedTags: ['housing', 'other'], questionTypes: ['rating'] }}
        onFilterChange={jest.fn()}
      />,
    );
    const value = screen
      .getByRole('button', { name: 'Filter: 2 active' })
      .closest('.statsItem')
      .querySelector('.statValue');
    expect(value).toHaveTextContent('Types: rating');
    expect(value).toHaveTextContent('Tags: #housing, #other');
  });

  it('keeps Summary and Statistics and an open panel in place when a filter leaves nothing to show', async () => {
    const props = { ...baseReportProps, questionResponses: responses, onFilterChange: jest.fn() };
    const { rerender } = render(<PolisReport {...props} filterState={{}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Filter: none active' }));
    const panel = await screen.findByTestId('report-filter-panel');
    const pick = within(panel).getByRole('button', { name: 'Pick housing' });
    pick.focus();

    rerender(<PolisReport {...props} filterState={{ selectedTags: ['missing'] }} />);
    expect(screen.getByText('No readable responses match the current filters.')).toBeInTheDocument();
    // The Filter button stays in the Active Filters row, and the panel is the same one, with the person's place in it.
    expect(screen.getByRole('button', { name: 'Filter: 1 active' }).closest('.statsItem')).toHaveTextContent(
      'Tags: #missing',
    );
    expect(screen.getByTestId('report-filter-panel')).toBe(panel);
    expect(pick).toHaveFocus();
    expect(screen.getByTestId('ce-polis-all-questions')).not.toBeVisible();

    rerender(<PolisReport {...props} filterState={{}} />);
    expect(screen.queryByText('No readable responses match the current filters.')).not.toBeInTheDocument();
    expect(screen.getByTestId('report-filter-panel')).toBe(panel);
    expect(pick).toHaveFocus();
    expect(screen.getByTestId('ce-polis-all-questions')).toBeVisible();
  });

  it('offers no Filter over demo data, whose questions and tags are its own', () => {
    const dataset = {
      comments: [{ commentId: 'demo', commentBody: 'Demo statement', type: 'binary', tags: ['demo-only'] }],
      participantsVotes: [{ participant: 'person-a', votes: { 0: 1 } }],
    };
    render(
      <PolisReport
        {...baseReportProps}
        slug="demo-fixture"
        demoDataFirstLoad
        demoDataBySlug={{ 'demo-fixture': dataset }}
        filterState={{}}
        onFilterChange={jest.fn()}
      />,
    );
    expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Filter/ })).not.toBeInTheDocument();
    // With no button, the label stays where it was.
    const label = screen.getByText('Active Filters');
    expect(label).not.toHaveClass('replacedLabel');
    expect(label.closest('.statsItem')).toHaveTextContent('None (Demo Data Active)');
  });

  it('leaves the Filter button out of the PDF’s footnote for Active Filters, as the PDF leaves it out', () => {
    render(
      <PolisReport {...baseReportProps} questionResponses={responses} filterState={{}} onFilterChange={jest.fn()} />,
    );
    const footnotes = within(screen.getByText('Footnotes').parentElement)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(footnotes).toContain('Summary of all active filters applied to this data.');
    expect(footnotes.join(' ')).not.toMatch(/Filter button/);
  });
});

it('filters demo answer sections and binary analysis by the same question tags', () => {
  const dataset = {
    comments: [
      { commentId: 'binary', commentBody: 'Binary excluded', type: 'binary', tags: ['other'] },
      {
        commentId: 'rating',
        commentBody: 'Demo tagged rating',
        type: 'rating',
        scale: { min: 0, max: 10 },
        tags: ['included'],
      },
    ],
    participantsVotes: [{ participant: 'person-a', votes: { 0: 1 }, responses: { 1: { value: 0 } } }],
  };
  render(
    <PolisReport
      {...baseReportProps}
      slug="demo-fixture"
      demoDataFirstLoad
      demoDataBySlug={{ 'demo-fixture': dataset }}
      filterState={{ selectedTags: ['included'] }}
    />,
  );
  expect(screen.getByText('Demo tagged rating')).toBeInTheDocument();
  expect(screen.queryByText('Binary excluded')).not.toBeInTheDocument();
  expect(screen.getByText('Summary and Statistics')).toBeInTheDocument();
  expect(screen.getAllByText('1 (0 Binary)')).toHaveLength(3);
  expect(screen.getByRole('region', { name: 'All Questions' })).toContainElement(
    screen.getByTestId('ce-polis-answers-rating'),
  );
  expect(screen.queryByRole('button', { name: 'Binary' })).not.toBeInTheDocument();
});

it('renders named quadratic totals from a scoped Worker cache and filters its question tags', () => {
  const sessionConfig = {
    slug: 'worker-session',
    sessionId: `0x${'2'.repeat(32)}`,
    corsWorkerUrl: 'https://polis-worker.example.test',
    sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    storageProfile: {
      backend: 'cloudflare',
      resources: { questions: 'active', surveys: 'active' },
      payloadAccessControl: { gate: 'role_gate', encryption: 'worker_envelope', mode: 'authorized_read' },
    },
  };
  const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: 'worker-session' });
  cacheScripts.peekCacheSync.mockImplementation((namespace) =>
    namespace === 'questionsCache'
      ? {
          worker: withWorkerCanonicalCacheIdentity(
            {
              questions: {
                quadratic: {
                  type: 'quadratic',
                  prompt: 'Worker allocation',
                  tags: ['included'],
                  options: ['Garden', 'Transit'],
                  voiceCredits: 200,
                },
              },
            },
            identity,
          ),
        }
      : {},
  );
  const questionResponses = {
    quadratic: [{ responder: 'person-a', response: { type: 'quadratic', answer: { value: [12, -5] } } }],
  };
  const { rerender } = render(
    <PolisReport
      {...baseReportProps}
      network={null}
      slug="worker-session"
      sessionConfig={sessionConfig}
      questionResponses={questionResponses}
      filterState={{ selectedTags: ['included'] }}
    />,
  );
  expect(screen.getByText('Worker allocation')).toBeInTheDocument();
  expect(screen.getByText('Garden')).toBeInTheDocument();
  expect(screen.getAllByText('+12')).toHaveLength(2);
  rerender(
    <PolisReport
      {...baseReportProps}
      network={null}
      slug="worker-session"
      sessionConfig={sessionConfig}
      questionResponses={questionResponses}
      filterState={{ selectedTags: ['other'] }}
    />,
  );
  expect(screen.queryByText('Worker allocation')).not.toBeInTheDocument();
});

it('uses native Group members for all answer sections and blocks unreadable cohorts without changing SBT filters', async () => {
  const tokenSpy = jest
    .spyOn(require('../../utilities/worker/workerAuth'), 'getWorkerSessionToken')
    .mockResolvedValue('synthetic-token');
  const memberSpy = jest.spyOn(require('../../domains/worker/workerGroupPorts'), 'loadWorkerGroupMembers');
  const account = '0x' + 'a'.repeat(40),
    outsider = '0x' + 'b'.repeat(40);
  const sessionConfig = {
    slug: 'group-report',
    sessionIdHex: '0x' + '3'.repeat(32),
    corsWorkerUrl: 'https://group-report.example',
    sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  };
  const group = {
    groupId: 'eddy-2026',
    label: 'EDDY-2026',
    sessionSlug: sessionConfig.slug,
    joinMode: 'open',
    memberVisibility: 'session',
  };
  memberSpy.mockResolvedValue({
    group,
    members: [{ principal: { kind: 'passkey_account', address: account } }],
    nextCursor: '',
    memberCount: 1,
  });
  const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: sessionConfig.slug });
  const metadata = { q: { type: 'freeform', prompt: 'Group feedback', creator: account } };
  cacheScripts.peekCacheSync.mockImplementation((namespace) =>
    namespace === 'questionsCache'
      ? {
          worker: withWorkerCanonicalCacheIdentity({ questions: metadata }, identity),
          84532: { questions: metadata },
        }
      : {},
  );
  const selection = {
    sessionSlug: sessionConfig.slug,
    sessionId: sessionConfig.sessionIdHex,
    workerUrl: sessionConfig.corsWorkerUrl,
    creatorInclude: [],
    creatorExclude: [],
    responderInclude: [group],
    responderExclude: [],
  };
  const responses = {
    q: [
      { responder: account, response: { type: 'freeform', answer: { value: 'Member-only feedback' } } },
      { responder: outsider, response: { type: 'freeform', answer: { value: 'Outside feedback' } } },
    ],
  };
  const props = { ...baseReportProps, account, sessionConfig, slug: sessionConfig.slug, questionResponses: responses };
  try {
    const { rerender } = render(<PolisReport {...props} filterState={{ workerGroupFilter: selection }} />);
    expect(screen.queryByText('Outside feedback')).not.toBeInTheDocument();
    await screen.findByText('Member-only feedback');
    expect(screen.queryByText('Outside feedback')).not.toBeInTheDocument();
    rerender(
      <PolisReport
        {...props}
        filterState={{ workerGroupFilter: { ...selection, responderInclude: [], responderExclude: [group] } }}
      />,
    );
    await screen.findByText('Outside feedback');
    expect(screen.queryByText('Member-only feedback')).not.toBeInTheDocument();
    memberSpy.mockRejectedValue(new Error('worker_group_member_list_forbidden'));
    rerender(<PolisReport {...props} account={outsider} filterState={{ workerGroupFilter: selection }} />);
    expect(screen.queryByText('Outside feedback')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('permission'));
    rerender(
      <PolisReport {...props} sessionConfig={{ chainId: 84532 }} filterState={{ workerGroupFilter: selection }} />,
    );
    await screen.findByText('Outside feedback');
    expect(screen.getByText('Member-only feedback')).toBeInTheDocument();
  } finally {
    tokenSpy.mockRestore();
    memberSpy.mockRestore();
  }
});

it('keeps the Filter button while a Group filter’s members can’t be read, so the filter can be cleared', async () => {
  const tokenSpy = jest
    .spyOn(require('../../utilities/worker/workerAuth'), 'getWorkerSessionToken')
    .mockResolvedValue('synthetic-token');
  const memberSpy = jest
    .spyOn(require('../../domains/worker/workerGroupPorts'), 'loadWorkerGroupMembers')
    .mockRejectedValue(new Error('worker_group_member_list_forbidden'));
  const sessionConfig = {
    slug: 'group-report',
    sessionIdHex: '0x' + '3'.repeat(32),
    corsWorkerUrl: 'https://group-report.example',
    sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  };
  const selection = {
    sessionSlug: sessionConfig.slug,
    sessionId: sessionConfig.sessionIdHex,
    workerUrl: sessionConfig.corsWorkerUrl,
    creatorInclude: [],
    creatorExclude: [],
    responderInclude: [{ groupId: 'eddy-2026', label: 'EDDY-2026' }],
    responderExclude: [],
  };
  const onFilterChange = jest.fn();
  try {
    render(
      <PolisReport
        {...baseReportProps}
        account={'0x' + 'a'.repeat(40)}
        sessionConfig={sessionConfig}
        slug={sessionConfig.slug}
        questionResponses={{}}
        filterState={{ workerGroupFilter: selection }}
        onFilterChange={onFilterChange}
      />,
    );
    // While the members load, and once the load has failed.
    expect(screen.getByRole('button', { name: /^Filter: / })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Clear the filter'));
    expect(screen.getByRole('button', { name: 'Retry Group filter' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Filter: / }));
    const panel = await screen.findByTestId('report-filter-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Pick housing' }));
    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ selectedTags: ['housing'] }));
  } finally {
    tokenSpy.mockRestore();
    memberSpy.mockRestore();
  }
});

it('updates all-type summary counts on response nonce changes without waiting for binary analysis', () => {
  const responses = {
    text: [{ responder: 'person-a', response: { type: 'freeform', prompt: 'Explain', answer: { value: 'First' } } }],
  };
  const { rerender } = render(
    <PolisReport {...baseReportProps} questionResponses={responses} questionResponsesNonce={1} />,
  );
  expect(screen.getAllByText('1 (0 Binary)')).toHaveLength(3);
  // Cache hydration may append to the same aggregator object after submission.
  responses.text.push({
    responder: 'person-b',
    response: { type: 'freeform', prompt: 'Explain', answer: { value: 'Second' } },
  });
  rerender(<PolisReport {...baseReportProps} questionResponses={responses} questionResponsesNonce={2} />);
  expect(screen.getAllByText('2 (0 Binary)')).toHaveLength(2);
  expect(screen.getByText('1 (0 Binary)')).toBeInTheDocument();
  expect(screen.getByText('1.00 (0.00 Binary)')).toBeInTheDocument();
});

it.each([
  [null, ['1', '1', '1', '1.00']],
  ['person-a', ['1', '2 (1 Binary)', '2 (1 Binary)', '2.00 (1.00 Binary)']],
  ['person-b', ['2 (1 Binary)', '2 (1 Binary)', '2 (1 Binary)', '1.00']],
])('shows binary statistics only when each value differs (written responder: %s)', (writtenResponder, expected) => {
  const responses = {
    binary: [{ responder: 'person-a', response: { type: 'binary', prompt: 'Agree?', answer: { value: 'Agree' } } }],
    ...(writtenResponder
      ? {
          written: [
            {
              responder: writtenResponder,
              response: { type: 'freeform', prompt: 'Explain', answer: { value: 'Thoughts' } },
            },
          ],
        }
      : {}),
  };
  render(<PolisReport {...baseReportProps} questionResponses={responses} />);
  ['Participants', 'Questions', 'Responses', 'Responses/Participant Avg'].forEach((label, index) => {
    const stat = screen.getByText(
      (_, node) => node?.classList.contains('statLabel') && node.firstChild?.textContent.trim() === label,
    ).parentElement;
    expect(stat.querySelector('.statValue').textContent).toBe(expected[index]);
  });
});

it('adds how well AIs predicted people below the summary, when the session turns it on', async () => {
  // Cached metadata is keyed by question ID, without repeating it inside.
  cacheScripts.peekCacheSync.mockImplementation((namespace) =>
    namespace === 'questionsCache' ? { 84532: { questions: { q1: { type: 'binary', prompt: 'First' } } } } : {},
  );
  const responses = {
    q1: Array.from({ length: 5 }, (_, index) => ({
      responder: `0x${String(index + 1).repeat(40)}`,
      questionId: 'q1',
      response: JSON.stringify({
        questionID: 'q1',
        answer: { value: index < 4 ? 'Agree' : 'Disagree', encrypted: false },
        interviewProvenance: {
          draftOrigin: 'external_prefill',
          source: { platform: 'claude', modelId: 'test-model' },
          originalPrediction: { answer: 'Agree', confidence: 0.8 },
          predictionCondition: 'shown',
          confidenceMeaning: 'keep',
        },
      }),
    })),
  };
  try {
    const { rerender } = render(
      <PolisReport
        {...baseReportProps}
        slug="fidelity-report"
        questionResponses={responses}
        sessionConfig={{ interviewMode: { showFidelityResults: true } }}
      />,
    );
    const section = await screen.findByTestId(E2E_TESTIDS.SESSION_RESULTS_FIDELITY);
    expect(section).toHaveTextContent('5 AI-drafted answers from 5 people');
    expect(within(section).getByRole('group', { name: 'Mirror Score' })).toHaveTextContent('80%');
    const summary = screen.getByText('Summary and Statistics');
    expect(summary.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    rerender(
      <PolisReport {...baseReportProps} slug="fidelity-report" questionResponses={responses} sessionConfig={{}} />,
    );
    expect(screen.queryByTestId(E2E_TESTIDS.SESSION_RESULTS_FIDELITY)).not.toBeInTheDocument();
  } finally {
    cacheScripts.peekCacheSync.mockImplementation(() => ({}));
  }
});

it("scores only the report's filtered responses", async () => {
  cacheScripts.peekCacheSync.mockImplementation((namespace) =>
    namespace === 'questionsCache'
      ? {
          84532: {
            questions: {
              q1: { type: 'binary', prompt: 'First', tags: ['kept'] },
              q2: { type: 'binary', prompt: 'Second', tags: ['other'] },
            },
          },
        }
      : {},
  );
  const rows = (questionId) =>
    Array.from({ length: 5 }, (_, index) => ({
      responder: `0x${String(index + 1).repeat(40)}`,
      questionId,
      response: JSON.stringify({
        questionID: questionId,
        answer: { value: 'Agree', encrypted: false },
        interviewProvenance: {
          draftOrigin: 'external_prefill',
          source: { platform: 'claude', modelId: 'test-model' },
          originalPrediction: { answer: 'Agree', confidence: 0.8 },
          predictionCondition: 'shown',
          confidenceMeaning: 'keep',
        },
      }),
    }));
  try {
    render(
      <PolisReport
        {...baseReportProps}
        slug="fidelity-filtered"
        questionResponses={{ q1: rows('q1'), q2: rows('q2') }}
        filterState={{ selectedTags: ['kept'] }}
        sessionConfig={{ interviewMode: { showFidelityResults: true } }}
      />,
    );
    expect(await screen.findByTestId(E2E_TESTIDS.SESSION_RESULTS_FIDELITY)).toHaveTextContent(
      '5 AI-drafted answers from 5 people',
    );
  } finally {
    cacheScripts.peekCacheSync.mockImplementation(() => ({}));
  }
});

it('ranks top questions by importance before conviction', () => {
  const row = (responder, questionID, importance, conviction) => ({
    responder,
    response: JSON.stringify({ questionID, answer: { value: 5 }, importance, conviction }),
  });
  const out = applyFilterStateToAggregator(
    {
      highImportance: [row('0x1111111111111111111111111111111111111111', 'highImportance', 9, 1)],
      highConviction: [row('0x2222222222222222222222222222222222222222', 'highConviction', 1, 9)],
    },
    { id: 84532 },
    { topQuestions: { count: 1, by: 'importance' } },
    '',
  );
  expect(Object.keys(out)).toEqual(['highImportance']);
});

describe('Polis sponsored cluster analysis', () => {
  const account = '0x0000000000000000000000000000000000000001';
  const provider = { request: jest.fn() };
  const config = {
    slug: 'sponsored-polis',
    corsWorkerUrl: 'https://sponsored-polis.example.test/',
    sessionId: '0x' + '9'.repeat(32),
    sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    ai: {
      models: {
        fast: { provider: 'openai', model: 'gpt-5.6-terra' },
        thinking: { provider: 'openai', model: 'gpt-5.6-terra' },
      },
    },
  };
  const reply = () => ({
    ok: true,
    json: async () => ({
      completion: JSON.stringify({
        name: 'Shared infrastructure',
        short: 'Support shared tools',
        long: 'The sponsored model described this group from its recorded votes.',
      }),
    }),
  });
  const showReport = async (mode = 'POLIS') => {
    render(
      <PolisReport
        {...baseReportProps}
        network={null}
        networkChainId={null}
        sessionSlug={config.slug}
        sessionConfig={config}
        account={account}
        provider={provider}
        questionResponses={{
          seedQuestion: [0, 1, 2].map((index) => ({
            ...seededQuestionResponses.seedQuestion[0],
            responder: `0xparticipant${index}`,
          })),
        }}
      />,
    );
    if (mode === 'POLIS') fireEvent.change(screen.getByDisplayValue('UMAP'), { target: { value: 'POLIS' } });
    return screen.findByTestId(E2E_TESTIDS.POLIS_ANALYZE_CLUSTERS);
  };

  beforeEach(() => {
    localStorage.clear();
    fetchWorkerWithAuth.mockReset().mockResolvedValue(reply());
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: config, sessionSlug: config.slug });
    cacheScripts.peekCacheSync.mockImplementation((namespace) =>
      namespace === 'questionsCache'
        ? {
            worker: withWorkerCanonicalCacheIdentity(
              { questions: { seedQuestion: { type: 'binary', prompt: 'Seed prompt' } } },
              identity,
            ),
          }
        : {},
    );
    computePolisConversationMath.mockReturnValue({
      stats: { nParticipants: 3, nComments: 1, totalVotes: 3 },
      participantCoords: [0, 1, 2].map((index) => ({ x: index, y: index, index })),
      statementCoords: [],
      commentStats: [],
      clusterAssignments: [0, 0, 0],
      clusterCount: 1,
      repQuestions: { 0: [] },
    });
  });

  it.each(['UMAP', 'POLIS'])('uses the loaded sponsored model and viewer context in %s', async (mode) => {
    fireEvent.click(await showReport(mode));
    expect(await screen.findByText('Cluster 0: Shared infrastructure')).toBeInTheDocument();
    expect(screen.getByText('The sponsored model described this group from its recorded votes.')).toBeInTheDocument();
    expect(fetchWorkerWithAuth).toHaveBeenCalledTimes(1);
    const [url, request, options] = fetchWorkerWithAuth.mock.calls[0];
    expect(url).toBe('https://sponsored-polis.example.test/ai');
    expect(JSON.parse(request.body)).toMatchObject({
      action: 'ai',
      provider: 'openai',
      model: 'gpt-5.6-terra',
      taskType: 'summarize',
    });
    expect(JSON.parse(request.body)).not.toHaveProperty('apiKey');
    expect(options).toMatchObject({
      sessionSlug: config.slug,
      sessionConfig: config,
      context: { account, providerLike: provider },
      preferAnonymous: true,
    });
    expect(provider.request).not.toHaveBeenCalled();
  });

  it('says "Analyzing cluster…" while the request runs', async () => {
    let finish;
    fetchWorkerWithAuth.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(await showReport());
    expect(await screen.findByText('Analyzing cluster…')).toBeInTheDocument();
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).toHaveAttribute('data-ce-analysis-state', 'loading');
    finish(reply());
    expect(await screen.findByText('Cluster 0: Shared infrastructure')).toBeInTheDocument();
    expect(screen.queryByText('Analyzing cluster…')).not.toBeInTheDocument();
  });

  it('shows a sponsored request failure and retries without caching a heuristic as AI output', async () => {
    fetchWorkerWithAuth.mockResolvedValue({ ok: false, json: async () => ({ error: 'Synthetic AI access denied' }) });
    const button = await showReport();
    fireEvent.click(button);
    expect(await screen.findByText(/Couldn’t analyze this cluster: Synthetic AI access denied/)).toBeInTheDocument();
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).toHaveAttribute('data-ce-analysis-state', 'error');
    await waitFor(() => expect(button).toBeEnabled());
    fetchWorkerWithAuth.mockResolvedValue(reply());
    fireEvent.click(button);
    expect(await screen.findByText('Cluster 0: Shared infrastructure')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn’t analyze this cluster/)).not.toBeInTheDocument();
    expect(screen.getByTestId(E2E_TESTIDS.POLIS_CLUSTER_ANALYSIS)).toHaveAttribute('data-ce-analysis-state', 'ready');
  });
});
