import React from 'react';
import { compareAnswers } from '../../../../ai-discourse-bench/src/answer-comparison.mjs';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { downloadSessionResultsHtmlReport } from '../../utilities/sessionResultsExport';
import { resolveSurveyResultsToggleKnobStyle } from './SurveyResults';
import {
  OP_NETWORK,
  RESPONDER_ONE,
  RESPONDER_TWO,
  SURVEY_ID,
  WALLET_ACCOUNT,
  getDownloadReportButton,
  openHtmlReportModal,
  cacheStore,
  cacheStoreKey,
  clickExportDownload,
  installBrowserDownloadCapture,
  mountSurveyResults,
  openExportArea,
  readBlobText,
  resetSurveyResultsExportControlsHarness,
  seedQuestionsCache,
  seedSingleBinaryQuestion,
  seedWorkerSession,
  selectExportType,
  waitForHydratedResponseCount,
} from './SurveyResults.exportControlsHarness';

// Jest transforms ESM to CommonJS. The model runner's unused provenance module reads import.meta.
jest.mock('../../../../ai-discourse-bench/src/provenance.mjs', () => ({}));

const mockSbtFilter = jest.fn((..._args: any[]) => null);
jest.mock('../SBTs/SBTFilter', () => (props: any) => {
  mockSbtFilter(props);
  return null;
});
const mockQuestionFilter = jest.fn((..._args: any[]) => null);
jest.mock('./QuestionFilter', () => (props: any) => mockQuestionFilter(props));
jest.mock('../../utilities/sessionResultsExport', () => {
  const actual = jest.requireActual<typeof import('../../utilities/sessionResultsExport')>(
    '../../utilities/sessionResultsExport',
  );
  return {
    ...actual,
    downloadSessionResultsHtmlReport: jest.fn(),
    downloadSessionResultsPdfReport: jest.fn(),
  };
});
jest.mock('../../utilities/ai/aiClient.js', () => ({
  callAI: jest.fn(),
}));
const mockPolisReport = jest.fn((..._args: any[]) => null);
jest.mock('../PolisReport/PolisReport', () => (props: any) => {
  mockPolisReport(props);
  return null;
});
const mockSingleQuestionResponse = jest.fn((..._args: any[]) => null);
jest.mock('./SingleQuestionResponse', () => (props: any) => {
  mockSingleQuestionResponse(props);
  return null;
});
const mockDemoAnalysisWorkspace = jest.fn((..._args: any[]) => null);
jest.mock('../DemoViews/DemoAnalysis/DemoAnalysisWorkspace', () => ({
  __esModule: true,
  default: (props: any) => {
    mockDemoAnalysisWorkspace(props);
    return <div data-testid="surveyresults-demo-breakdown-view">Demo Breakdown View</div>;
  },
}));
const mockDebateMap = jest.fn((..._args: any[]) => null);
jest.mock('../DebateMap/DebateMap', () => ({
  __esModule: true,
  default: (props: any) => {
    mockDebateMap(props);
    return (
      <div data-testid="surveyresults-demo-atlas-view">
        Demo Atlas View
        {props?.requestedModalNodeId ? `:${props.requestedModalNodeId}` : ''}
      </div>
    );
  },
}));
const mockRiskMatrix = jest.fn((..._args: any[]) => null);
jest.mock('../MainContent/RiskMatrix', () => ({
  __esModule: true,
  default: (props: any) => {
    mockRiskMatrix(props);
    return (
      <button
        type="button"
        data-testid="surveyresults-demo-risk-matrix-view"
        onClick={() => props?.onOpenAtlasNode?.('atlas-node-1')}
      >
        Demo Risk Matrix View
      </button>
    );
  },
}));

beforeEach(() => {
  resetSurveyResultsExportControlsHarness();
  mockSbtFilter.mockClear();
  mockQuestionFilter.mockClear();
  mockPolisReport.mockClear();
  mockSingleQuestionResponse.mockClear();
  mockDemoAnalysisWorkspace.mockClear();
  mockDebateMap.mockClear();
  mockRiskMatrix.mockClear();
});

describe('SurveyResults data export controls', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(
    (['questions', 'survey'] as const).flatMap((viewMode) =>
      [
        { type: 'quadratic', previous: [1, -1], blank: [0, 0] },
        { type: 'multichoice', previous: ['A'], blank: [] },
        { type: 'binary', previous: 'Agree', blank: '' },
        { type: 'rating', previous: 4, blank: '' },
        { type: 'freeform', previous: 'Answer', blank: '' },
      ].map((entry) => ({ viewMode, ...entry })),
    ),
  )(
    'keeps cleared $type ballots out of the $viewMode UI and downloaded report',
    async ({ viewMode, type, previous, blank }) => {
      const old = { questionID: 'q1', type, timestamp: 1, answer: { value: previous } };
      const clear = { questionID: 'q1', type, timestamp: 2, answer: { value: blank } };
      const zero = { questionID: 'q2', answer: { value: 0 } };
      seedQuestionsCache({
        slug: 'vote',
        questions: {
          q1: {
            id: 'q1',
            type,
            ...(['quadratic', 'multichoice'].includes(type) ? { options: ['A', 'B'] } : {}),
            prompt: 'Preference?',
          },
          q2: { id: 'q2', type: 'rating', scale: { min: 0, max: 10 }, prompt: 'Rate it' },
        },
        questionResponses: { q1: { [RESPONDER_ONE]: clear, [RESPONDER_TWO]: clear }, q2: { [RESPONDER_TWO]: zero } },
      });
      cacheStore.set(cacheStoreKey('surveysCache', 'vote'), {
        [OP_NETWORK.id]: {
          surveys: { [SURVEY_ID]: { questionIDs: ['q1', 'q2'], title: 'Test survey' } },
          surveyResponses: {
            [SURVEY_ID]: {
              [RESPONDER_ONE]: { responses: [old, clear] },
              [RESPONDER_TWO]: { responses: [clear, zero] },
            },
          },
        },
      });
      mountSurveyResults({
        network: OP_NETWORK,
        account: WALLET_ACCOUNT,
        loginComplete: true,
        sessionSlug: 'vote',
        viewMode,
        surveyId: viewMode === 'survey' ? SURVEY_ID : '',
      });
      await waitForHydratedResponseCount(1);
      await openHtmlReportModal();
      fireEvent.click(getDownloadReportButton());
      await waitFor(() => expect(downloadSessionResultsHtmlReport).toHaveBeenCalledTimes(1));
      const html = jest.mocked(downloadSessionResultsHtmlReport).mock.calls[0][0];
      const report = new DOMParser().parseFromString(html, 'text/html');
      const count = (id: string) => report.getElementById('question-' + id)?.closest('tr')?.cells[2].textContent;
      expect(count('q1')).toBe('0');
      expect(count('q2')).toBe('1');
      expect(report.querySelector('.ce-report-stats')?.textContent).toMatch(/Responses1\s*Participants1/);
    },
  );

  it('exports survey-response CSV from current individual payloads with metadata fallbacks and latest-row dedupe', async () => {
    // port note: the responder-object direct-state branch is internal-only after survey
    // hydration; the cache-driven port keeps the latest-row dedupe and metadata fallback
    // coverage observable through the downloaded CSV.
    cacheStore.set(cacheStoreKey('surveysCache', 'demo'), {
      '11155420': {
        surveyResponses: {
          [SURVEY_ID]: {
            [RESPONDER_ONE]: {
              responses: [
                {
                  additional: { encrypted: false, hash: 'old-add-hash', value: 'Old note' },
                  answer: { encrypted: false, hash: 'old-hash', value: ['Beta'] },
                  conviction: 2,
                  questionID: 'q1',
                  timeStamp: '2024-12-31T00:00:00.000Z',
                },
                {
                  additional: { encrypted: false, hash: 'add-hash-1', value: 'Latest note' },
                  answer: { encrypted: false, hash: 'hash-1', value: ['Alpha', 'Gamma'] },
                  conviction: 7,
                  questionID: 'q1',
                  timeStamp: '2025-01-01T00:00:00.000Z',
                },
              ],
            },
            [RESPONDER_TWO]: {
              responses: [
                {
                  additional: { encrypted: false, value: '' },
                  answer: { encrypted: true, value: '*' },
                  importance: 4,
                  questionId: 'q2',
                  timeStamp: '2025-02-02T00:00:00.000Z',
                },
              ],
            },
          },
        },
        surveyResponsesLatestBlock: { [SURVEY_ID]: 1 },
        surveys: {
          [SURVEY_ID]: { documentURLs: [], questionIDs: ['q1', 'q2'], title: 'Demo Survey' },
        },
        surveysLatestBlock: 1,
      },
    });
    seedQuestionsCache({
      questions: {
        q1: { id: 'q1', options: ['Alpha', 'Beta', 'Gamma'], prompt: 'Question One', type: 'multichoice' },
        q2: { id: 'q2', prompt: 'Question Two', type: 'freeform' },
      },
      slug: 'demo',
    });
    mountSurveyResults({
      network: OP_NETWORK,
      sessionName: 'Demo Session',
      sessionSlug: 'demo',
      surveyId: SURVEY_ID,
      viewMode: 'survey',
    });
    await waitForHydratedResponseCount(2);

    openExportArea();
    const capture = installBrowserDownloadCapture();
    let csv = '';
    try {
      clickExportDownload();
      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      capture.restore();
      csv = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'responderAddress,questionID,questionPrompt,type,options,importance,answer,answerHash,additionalComments,answerEncrypted,additionalEncrypted,additionalHash,timestamp,voiceCredits,conviction',
    );
    expect(lines[1]).toBe(
      `"${RESPONDER_ONE}","q1","Question One","multichoice","[""Alpha"",""Beta"",""Gamma""]","7","[""Alpha"",""Gamma""]","hash-1","Latest note","false","false","add-hash-1","2025-01-01T00:00:00.000Z","","7"`,
    );
    expect(lines[2]).toBe(
      `"${RESPONDER_TWO}","q2","Question Two","freeform","","4","*","","","true","false","","2025-02-02T00:00:00.000Z","",""`,
    );
    expect(csv).not.toContain('Old note');
    expect(csv).not.toContain('old-hash');
    expect(lines).toHaveLength(3);
  });

  describe('hidden questions in a Worker session', () => {
    const answer = (questionID: string, value: string) => ({
      additional: { encrypted: false, value: '' },
      answer: { encrypted: false, value },
      questionID,
      timeStamp: '2025-01-01T00:00:00.000Z',
    });
    const questions = {
      q1: { id: 'q1', prompt: 'Question One', type: 'freeform' },
      q2: { id: 'q2', prompt: 'Question Two', type: 'freeform' },
    };
    const emptyQuestionBucket = { questionResponses: {}, questionsLatestBlock: 0, questionResponsesLatestBlock: 0 };
    const seedSurvey = (inWorkerCache: (node: Record<string, unknown>) => unknown) =>
      cacheStore.set(
        cacheStoreKey('surveysCache', 'pilot'),
        inWorkerCache({
          surveyResponses: {
            [SURVEY_ID]: {
              [RESPONDER_ONE]: { responses: [answer('q1', 'Visible text'), answer('q2', 'Hidden text one')] },
              [RESPONDER_TWO]: { responses: [answer('q2', 'Hidden text two')] },
            },
          },
          surveyResponsesLatestBlock: { [SURVEY_ID]: 1 },
          surveys: { [SURVEY_ID]: { questionIDs: ['q1', 'q2'], title: 'Survey' } },
          surveysLatestBlock: 1,
        }),
      );
    const downloadCsv = async () => {
      openExportArea();
      const capture = installBrowserDownloadCapture();
      try {
        clickExportDownload();
        expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
        capture.restore();
        return await readBlobText(capture.blobs[0]);
      } finally {
        capture.restore();
      }
    };

    it('leaves a question on the settings list out of the question CSV', async () => {
      const session = seedWorkerSession({ hidden: ['Q2'] });
      cacheStore.set(
        cacheStoreKey('questionsCache', 'pilot'),
        session.inWorkerCache({
          ...emptyQuestionBucket,
          questions,
          questionResponses: {
            q1: { [RESPONDER_ONE]: answer('q1', 'Visible text') },
            q2: { [RESPONDER_TWO]: answer('q2', 'Hidden text') },
          },
        }),
      );
      mountSurveyResults(session.mountProps);
      await waitForHydratedResponseCount(1);

      const csv = await downloadCsv();
      expect(csv).toContain('Visible text');
      expect(csv).not.toContain('Question Two');
      expect(csv).not.toContain('Hidden text');
    });

    it('leaves a question on the settings list out of the survey CSV', async () => {
      const session = seedWorkerSession({ hidden: ['q2'] });
      seedSurvey(session.inWorkerCache);
      cacheStore.set(
        cacheStoreKey('questionsCache', 'pilot'),
        session.inWorkerCache({ ...emptyQuestionBucket, questions }),
      );
      mountSurveyResults({ ...session.mountProps, surveyId: SURVEY_ID, viewMode: 'survey' });
      await waitForHydratedResponseCount(1);

      const csv = await downloadCsv();
      expect(csv).toContain('Visible text');
      expect(csv).not.toContain('Question Two');
      expect(csv).not.toContain('Hidden text');
      expect(csv).not.toContain(RESPONDER_TWO);
    });

    it('leaves a question hidden from the admin panel out of the survey CSV', async () => {
      const session = seedWorkerSession();
      seedSurvey(session.inWorkerCache);
      cacheStore.set(
        cacheStoreKey('questionsCache', 'pilot'),
        session.inWorkerCache({
          ...emptyQuestionBucket,
          questions: { q1: questions.q1 },
          workerQuestionMetadataTombstones: { q2: true },
        }),
      );
      mountSurveyResults({ ...session.mountProps, surveyId: SURVEY_ID, viewMode: 'survey' });
      await waitForHydratedResponseCount(1);

      const csv = await downloadCsv();
      expect(csv).toContain('Visible text');
      expect(csv).not.toContain('Hidden text');
      expect(csv).not.toContain(RESPONDER_TWO);
    });

    it('keeps every question when nothing is hidden', async () => {
      const session = seedWorkerSession();
      seedSurvey(session.inWorkerCache);
      cacheStore.set(
        cacheStoreKey('questionsCache', 'pilot'),
        session.inWorkerCache({ ...emptyQuestionBucket, questions }),
      );
      mountSurveyResults({ ...session.mountProps, surveyId: SURVEY_ID, viewMode: 'survey' });
      await waitForHydratedResponseCount(2);

      const csv = await downloadCsv();
      expect(csv).toContain('Hidden text one');
      expect(csv).toContain(RESPONDER_TWO);
    });
  });

  it('exports aggregate response CSV from mixed object/string payloads using current question metadata', async () => {
    // port note: the original direct-state duplicate-row branch is covered by the
    // survey-response CSV case above; this cache-driven port preserves mixed raw
    // string/object payload coverage before hydration normalizes state.
    seedQuestionsCache({
      questionResponses: {
        q1: {
          [RESPONDER_ONE]: JSON.stringify({
            additional: { encrypted: false, hash: 'add-hash', value: 'Current note' },
            answer: { encrypted: false, hash: 'ans-hash', value: ['Alpha', 'Gamma'] },
            conviction: 9,
            questionID: 'q1',
            timeStamp: '2025-03-01T00:00:00.000Z',
          }),
          [RESPONDER_TWO]: {
            additional: { encrypted: false, hash: 'second-add-hash', value: 'Second note' },
            answer: { encrypted: false, hash: 'second-ans-hash', value: ['Beta'] },
            conviction: 5,
            questionID: 'q1',
            timeStamp: '2025-03-02T00:00:00.000Z',
          },
        },
      },
      questions: {
        q1: { id: 'q1', options: ['Alpha', 'Beta', 'Gamma'], prompt: 'Aggregate Question', type: 'multichoice' },
      },
      slug: 'demo',
    });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(2);

    openExportArea();
    const capture = installBrowserDownloadCapture();
    let csv = '';
    try {
      clickExportDownload();
      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      capture.restore();
      csv = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'questionID,questionPrompt,type,options,responderAddress,importance,answer,answerHash,additionalComments,answerEncrypted,additionalEncrypted,additionalHash,timestamp,voiceCredits,conviction',
    );
    expect(lines[1]).toBe(
      `"q1","Aggregate Question","multichoice","[""Alpha"",""Beta"",""Gamma""]","${RESPONDER_ONE}","9","[""Alpha"",""Gamma""]","ans-hash","Current note","false","false","add-hash","2025-03-01T00:00:00.000Z","","9"`,
    );
    expect(lines[2]).toBe(
      `"q1","Aggregate Question","multichoice","[""Alpha"",""Beta"",""Gamma""]","${RESPONDER_TWO}","5","[""Beta""]","second-ans-hash","Second note","false","false","second-add-hash","2025-03-02T00:00:00.000Z","","5"`,
    );
    expect(lines).toHaveLength(3);
  });

  it('falls back to the aggregate bucket key when response payloads omit question IDs', async () => {
    seedQuestionsCache({
      questionResponses: {
        q2: {
          [RESPONDER_TWO]: {
            answer: { encrypted: false, value: 'Yes' },
            importance: 4,
            timeStamp: '2025-04-01T00:00:00.000Z',
          },
        },
      },
      questions: {
        q2: { id: 'q2', options: ['Yes', 'No'], prompt: 'Fallback Question', type: 'multichoice' },
      },
      slug: 'demo',
    });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    const capture = installBrowserDownloadCapture();
    let csv = '';
    try {
      clickExportDownload();
      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      capture.restore();
      csv = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    const lines = csv.split('\n');
    expect(lines[1]).toBe(
      `"q2","Fallback Question","multichoice","[""Yes"",""No""]","${RESPONDER_TWO}","4","Yes","","","false","","","2025-04-01T00:00:00.000Z","",""`,
    );
  });

  it('exports quadratic option order, signed votes, and the configured voice-credit budget', async () => {
    seedQuestionsCache({
      questionResponses: {
        q1: {
          [RESPONDER_ONE]: {
            answer: { encrypted: false, value: [3, -4] },
            questionID: 'q1',
            timeStamp: '2025-04-01T00:00:00.000Z',
          },
        },
      },
      questions: {
        q1: {
          id: 'q1',
          prompt: 'Allocate support',
          type: 'quadratic',
          options: ['Parks', 'Transit'],
          voiceCredits: 25,
        },
      },
      slug: 'demo',
    });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    const capture = installBrowserDownloadCapture();
    try {
      selectExportType('CSV: Questions');
      clickExportDownload();
      selectExportType('CSV: Questions + Responses');
      clickExportDownload();
      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(2);
      capture.restore();

      const [questionsCsv, responsesCsv] = await Promise.all(capture.blobs.map(readBlobText));
      expect(questionsCsv.split('\n')[1]).toBe(
        '"q1","Allocate support","quadratic","","[""Parks"",""Transit""]","25","","",""',
      );
      expect(responsesCsv.split('\n')[1]).toBe(
        `"q1","Allocate support","quadratic","[""Parks"",""Transit""]","${RESPONDER_ONE}","","[3,-4]","","","false","","","2025-04-01T00:00:00.000Z","25",""`,
      );
    } finally {
      capture.restore();
    }
  });

  it('exports results JSON for the current filtered question view', async () => {
    seedQuestionsCache({
      questionResponses: {
        q1: {
          '0xabc': {
            answer: { encrypted: false, value: 'Agree' },
            questionId: 'q1',
            timeStamp: '2025-05-01T00:00:00.000Z',
          },
        },
      },
      questions: {
        q1: {
          id: 'Q1',
          options: ['Alpha', 'Beta'],
          prompt: 'Prompt One',
          tags: ['governance', 'ai'],
          type: 'multichoice',
        },
      },
      slug: 'demo',
    });
    mountSurveyResults({
      filterState: {
        sbtFilter: {
          selectedTraits: ['builder'],
        },
      },
      network: OP_NETWORK,
      sessionSlug: 'demo',
    });
    await waitForHydratedResponseCount(1);

    openExportArea();
    selectExportType('JSON: Questions + Responses');
    const capture = installBrowserDownloadCapture();
    let exportedText = '';
    try {
      clickExportDownload();
      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      capture.restore();
      exportedText = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    const exported = JSON.parse(exportedText);
    expect(exported.sessionSlug).toBe('demo');
    expect(exported.viewMode).toBe('questions');
    expect(exported.surveyTitle).toBe('');
    expect(exported.counts).toEqual(
      expect.objectContaining({
        totalQuestions: 1,
        totalResponses: 1,
        filteredResponses: 1,
      }),
    );
    expect(exported.filterState).toEqual({
      sbtFilter: {
        selectedTraits: ['builder'],
      },
    });
    expect(exported.filteredQuestions).toEqual([
      {
        id: 'Q1',
        prompt: 'Prompt One',
        type: 'multichoice',
        singleSelect: false,
        tags: ['governance', 'ai'],
        options: ['Alpha', 'Beta'],
      },
    ]);
    expect(exported.filteredQuestionResponses.q1).toHaveLength(1);
    expect(exported.filteredResponses).toEqual([]);
    expect(typeof exported.exportedAt).toBe('string');
  });

  it('exports question-only JSON without response payloads', async () => {
    seedQuestionsCache({
      questionResponses: {
        q1: {
          '0xabc': {
            answer: { encrypted: false, value: 'Agree' },
            questionId: 'q1',
            timeStamp: '2025-05-01T00:00:00.000Z',
          },
        },
      },
      questions: {
        q1: { id: 'Q1', options: [], prompt: 'Prompt One', tags: ['governance'], type: 'binary' },
        q2: { id: 'Q2', options: [], prompt: 'Prompt Two', tags: ['safety'], type: 'freeform' },
      },
      slug: 'edge',
    });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'edge' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    selectExportType('JSON: Questions');
    const capture = installBrowserDownloadCapture();
    let exportedText = '';
    try {
      clickExportDownload();
      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      capture.restore();
      exportedText = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    const exported = JSON.parse(exportedText);
    expect(exported.filteredQuestions).toHaveLength(2);
    expect(exported.filteredQuestions).toEqual(
      expect.arrayContaining([
        {
          id: 'Q1',
          prompt: 'Prompt One',
          type: 'binary',
          tags: ['governance'],
          options: [],
        },
        {
          id: 'Q2',
          prompt: 'Prompt Two',
          type: 'freeform',
          tags: ['safety'],
          options: [],
        },
      ]),
    );
    expect(exported.filteredQuestionResponses).toBeUndefined();
    expect(exported.filteredResponses).toBeUndefined();
  });

  it('downloads current json exports through the active download path', async () => {
    seedSingleBinaryQuestion({ slug: 'demo' });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    selectExportType('JSON: Questions + Responses');
    // port note: the original stubbed generateResultsJSON/getExportBaseFileName and
    // asserted setState was not called; the ported path downloads real generated JSON,
    // with 'no setState' observed as the absence of any rendered alert.
    const capture = installBrowserDownloadCapture();
    let exportedText = '';
    try {
      clickExportDownload();

      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(capture.anchor.getAttribute('href')).toBe('blob:test-export');
      expect(capture.anchor.getAttribute('download')).toMatch(/^contextEngine_questionResults_.*\.json$/);
      expect(capture.anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(capture.appendChildSpy).toHaveBeenCalledWith(capture.anchor);
      expect(capture.removeChildSpy).toHaveBeenCalledWith(capture.anchor);
      capture.restore();
      exportedText = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    expect(() => JSON.parse(exportedText)).not.toThrow();
    expect(screen.queryByText('Invalid export type selected.')).toBeNull();
    expect(screen.queryByText('Network not available for fetching question data.')).toBeNull();
  });

  it('routes the rendered download button through the export controller path', async () => {
    seedSingleBinaryQuestion({ slug: 'demo' });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    selectExportType('JSON: Questions + Responses');
    const capture = installBrowserDownloadCapture();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Download' }));

      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(capture.anchor.getAttribute('href')).toBe('blob:test-export');
      expect(capture.anchor.getAttribute('download')).toMatch(/^contextEngine_questionResults_.*\.json$/);
      expect(capture.anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(capture.appendChildSpy).toHaveBeenCalledWith(capture.anchor);
      expect(capture.removeChildSpy).toHaveBeenCalledWith(capture.anchor);
    } finally {
      capture.restore();
    }

    expect(screen.queryByText('Invalid export type selected.')).toBeNull();
  });

  it('downloads question-only csv exports through the active download path', async () => {
    seedSingleBinaryQuestion({ slug: 'demo' });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    selectExportType('CSV: Questions');
    const capture = installBrowserDownloadCapture();
    let csv = '';
    try {
      clickExportDownload();

      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(capture.anchor.getAttribute('href')).toBe('blob:test-export');
      expect(capture.anchor.getAttribute('download')).toMatch(/^contextEngine_filteredQuestions_.*\.csv$/);
      expect(capture.anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(capture.appendChildSpy).toHaveBeenCalledWith(capture.anchor);
      expect(capture.removeChildSpy).toHaveBeenCalledWith(capture.anchor);
      capture.restore();
      csv = await readBlobText(capture.blobs[0]);
    } finally {
      capture.restore();
    }

    expect(csv.split('\n')[0]).toBe(
      '"questionID","prompt","type","tags","options","voiceCredits","scale","singleSelect","maxSelections"',
    );
    expect(screen.queryByText('No filtered questions to export.')).toBeNull();
    expect(screen.queryByText('Invalid export type selected.')).toBeNull();
  });

  it('rejects unknown export types through the invalid-export fallback', async () => {
    // port note: the export-type dropdown only offers valid types, so an unknown
    // exportType (legacy persisted state) cannot be reached through interaction; the
    // 'Invalid export type selected.' fallback is pinned in surveyResultsExportController.test.ts.
    // The ported guard proves every reachable export type downloads without the fallback.
    seedSingleBinaryQuestion({ slug: 'demo' });
    mountSurveyResults({ network: OP_NETWORK, sessionSlug: 'demo' });
    await waitForHydratedResponseCount(1);

    openExportArea();
    const capture = installBrowserDownloadCapture();
    try {
      const optionLabels = [
        'CSV: Questions',
        'CSV: Questions + Responses',
        'JSON: Questions',
        'JSON: Questions + Responses',
      ];
      optionLabels.forEach((label) => {
        selectExportType(label);
        clickExportDownload();
      });

      expect(capture.createObjectURLMock).toHaveBeenCalledTimes(4);
    } finally {
      capture.restore();
    }

    expect(screen.queryByText('Invalid export type selected.')).toBeNull();
  });
});

describe('filtered Results downloads', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const people = Array.from({ length: 6 }, (_, i) => '0x' + String(i + 1).repeat(40));
  const selected = people.slice(0, 5);
  const q1 = { id: 'q1', prompt: 'Should we proceed?', type: 'binary' };
  const q2 = {
    id: 'q2',
    prompt: 'Which projects?',
    type: 'quadratic',
    options: ['Parks', 'Transit'],
    voiceCredits: 25,
  };
  const mount = async () => {
    const survey = Object.fromEntries(
      people.map((responder, index) => [
        responder,
        {
          timeStamp: 1700000000 + index,
          responses: [
            { questionID: 'q1', answer: { value: index === 5 ? 'Disagree' : 'Agree' } },
            { questionId: 'q2', answer: { value: [2, -1] } },
            ...(index === 5 ? [{ questionID: 'q3', answer: { value: 'Excluded' } }] : []),
          ],
        },
      ]),
    );
    cacheStore.set(cacheStoreKey('surveysCache', 'demo'), {
      '11155420': {
        surveys: { [SURVEY_ID]: { questionIDs: ['q1', 'q2', 'q3'], title: 'Demo Survey' } },
        surveyResponses: { [SURVEY_ID]: survey },
        surveyResponsesLatestBlock: { [SURVEY_ID]: 1 },
        surveysLatestBlock: 1,
      },
    });
    seedQuestionsCache({
      questions: { q1, q2, q3: { id: 'q3', type: 'freeform', prompt: 'Other ideas?' } },
      questionResponses: { q1: { [RESPONDER_ONE]: { questionID: 'q1', answer: { value: 'Unsure' } } } },
      slug: 'demo',
    });
    const view = mountSurveyResults({
      network: OP_NETWORK,
      sessionSlug: 'demo',
      surveyId: SURVEY_ID,
      viewMode: 'survey',
    });
    await waitForHydratedResponseCount(6);
    return view;
  };
  const toggle = () =>
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle between individual and aggregate view' }));
  const filter = () => mockSbtFilter.mock.calls[mockSbtFilter.mock.calls.length - 1][0];
  const download = async (label: string) => {
    openExportArea();
    selectExportType(label);
    const capture = installBrowserDownloadCapture();
    try {
      clickExportDownload();
      expect(capture.blobs).toHaveLength(1);
    } finally {
      capture.restore();
    }
    return readBlobText(capture.blobs[0]);
  };
  const json = async () => JSON.parse(await download('JSON: Questions + Responses'));
  const visible = (address: string) => document.querySelector('a[href^="/u/' + address + '"]');

  it.each(['individuals', 'aggregate'])(
    'keeps the %s selection through toggling, comparing, and clearing',
    async (mode) => {
      await mount();
      if (mode === 'aggregate') toggle();
      const { items, onFilter } = filter();
      const kept = Array.isArray(items) ? items.slice(0, 5) : { q1: items.q1.slice(0, 5), q2: items.q2.slice(0, 5) };
      act(() => onFilter(kept, { selectedSBTGroupsResponder: ['selected'] }));
      for (let pass = 0; pass < 2; pass++) {
        if (pass) toggle();
        const exported = await json();
        const comparison = compareAnswers({
          answersFile: {
            kind: 'ai_discourse_bench_answers',
            questions: [q1],
            rows: [{ questionId: 'q1', modelId: 'm', answer: 'Agree', repeatIndex: 1 }],
          },
          resultsExport: exported,
          bootstrapSamples: 10,
        });
        expect(comparison.people).toBe(5);
        expect(exported.counts).toEqual({
          totalQuestions: 3,
          filteredQuestions: 2,
          totalResponses: 6,
          filteredResponses: 5,
        });
        expect(exported.filteredQuestions.map(({ id }: any) => id)).toEqual(['q1', 'q2']);
        expect(exported.filteredResponses.map(({ responder }: any) => responder)).toEqual(selected);
        expect(exported.filteredResponses[0]).toMatchObject({
          surveyId: SURVEY_ID,
          response: {
            timeStamp: 1700000000,
            responses: [{ answer: { value: 'Agree' } }, { answer: { value: [2, -1] } }],
          },
        });
        expect(Object.keys(exported.filteredQuestionResponses)).toEqual(['q1', 'q2']);
        for (const key of ['q1', 'q2']) {
          expect(exported.filteredQuestionResponses[key].map(({ responder }: any) => responder)).toEqual(selected);
        }
        expect(exported.filteredQuestionResponses.q2[0].response.answer.value).toEqual([2, -1]);
        expect(document.querySelector('.filterSummaryText')).toHaveTextContent(
          /Questions: 3.*Filtered: 2.*Responses: 6.*Filtered: 5/,
        );
        if (exported.surveyViewMode === 'individuals') expect(visible(people[5])).toBeNull();
        const csv = await download('CSV: Questions + Responses');
        expect(csv.split('\n')).toHaveLength(11);
        expect(csv).toContain('"[2,-1]"');
        expect(csv).not.toContain(people[5]);
        expect(csv).not.toContain('"q3"');
      }
      act(() => filter().onFilter(filter().items, {}));
      toggle();
      const cleared = await json();
      expect(cleared.counts).toMatchObject({ filteredResponses: 6, filteredQuestions: 3 });
      expect(cleared.filteredResponses).toHaveLength(6);
      expect(cleared.filteredQuestionResponses.q3).toHaveLength(1);
      if (mode === 'individuals') expect(visible(people[5])).not.toBeNull();
    },
  );

  it('keeps only selected question and respondent pairs and exports no stale rows for no matches', async () => {
    await mount();
    toggle();
    act(() => filter().onFilter({ q1: filter().items.q1.slice(0, 1), q2: filter().items.q2.slice(1, 2) }, {}));
    toggle();
    const selectedPairs = await json();
    expect(selectedPairs.filteredResponses).toMatchObject([
      { responder: people[0], response: { responses: [{ questionID: 'q1' }] } },
      { responder: people[1], response: { responses: [{ questionId: 'q2' }] } },
    ]);
    act(() => filter().onFilter([], {}));
    toggle();
    expect(await json()).toMatchObject({
      filteredResponses: [],
      filteredQuestionResponses: {},
      filteredQuestions: [],
      counts: { filteredQuestions: 0, filteredResponses: 0 },
    });
  });

  it('drops the previous survey on the standalone questions route with a question-only filter', async () => {
    const view = await mount();
    const before = window.location.href;
    try {
      view.rerenderSurveyResults({ viewMode: 'questions', surveyId: '' });
      window.history.replaceState({}, '', '/questions/results');
      fireEvent(window, new PopStateEvent('popstate'));
      await waitForHydratedResponseCount(1);
      const current = mockQuestionFilter.mock.calls[mockQuestionFilter.mock.calls.length - 1][0];
      act(() => current.onFilter([q1], { questionTypes: ['binary'] }));
      const exported = await json();
      expect(exported.viewMode).toBe('questions');
      expect(exported.filteredResponses).toEqual([]);
      expect(exported.surveyTitle).toBe('');
      expect(exported.filteredQuestions.map(({ id }: any) => id)).toEqual(['q1']);
      expect(exported.filteredQuestionResponses.q1[0].response.answer.value).toBe('Unsure');
    } finally {
      window.history.replaceState({}, '', before);
    }
  });
});
