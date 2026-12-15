import {
  createSurveyResultsDataExportRuntime,
  type SurveyResultsDataExportRuntimeArgs,
  type SurveyResultsDataExportState,
} from './surveyResultsDataExportRuntime';
import type { SurveyResultsResponseRecord } from './surveyResultsLockedFieldHelpers';

const fixedNowIso = (): string => '2026-05-28T10:00:00.000Z';

const createRuntime = ({
  state = {},
  hasEffectiveNetworkId = true,
  networkQuestions = {},
  downloadFile = jest.fn(),
}: {
  state?: SurveyResultsDataExportState;
  hasEffectiveNetworkId?: boolean;
  networkQuestions?: unknown;
  downloadFile?: SurveyResultsDataExportRuntimeArgs['downloadFile'];
} = {}) => {
  const patches: Record<string, unknown>[] = [];
  const mutableState: SurveyResultsDataExportState = {
    alertMessage: '',
    exportType: 'json-questions',
    filterState: {},
    filteredQuestionsCount: 1,
    filteredResponsesCount: 1,
    sbtFilteredAggregatorQuestionResponses: {
      q1: [{ answer: { value: 'Yes' } }],
    },
    sbtFilteredResponses: [],
    surveyId: 'survey-1234567890',
    surveyTitle: 'Export survey',
    surveyViewMode: 'aggregate',
    totalQuestionsCount: 2,
    totalResponsesCount: 3,
    viewMode: 'questions',
    ...state,
  };
  const runtime = createSurveyResultsDataExportRuntime({
    applyStatePatch: (patch) => {
      patches.push(patch);
      Object.assign(mutableState, patch);
    },
    downloadFile,
    getEffectiveSlug: () => 'export-session',
    getNetworkQuestionsForCurrentContext: () => networkQuestions,
    getState: () => mutableState,
    hasEffectiveNetworkId: () => hasEffectiveNetworkId,
    nowIso: fixedNowIso,
    parseResponse: (response) =>
      response && typeof response === 'object' ? (response as SurveyResultsResponseRecord) : null,
  });
  return {
    downloadFile,
    mutableState,
    patches,
    runtime,
  };
};

describe('surveyResultsDataExportRuntime', () => {
  it('generates question response CSV without mutating UI state', () => {
    const { patches, runtime, downloadFile } = createRuntime({
      networkQuestions: {
        q1: {
          id: 'q1',
          prompt: 'Question one?',
          type: 'single_choice',
        },
      },
      state: {
        sbtFilteredAggregatorQuestionResponses: {
          q1: [
            {
              responder: '0x1111111111111111111111111111111111111111',
              response: {
                answer: { value: 'Yes' },
                questionID: 'q1',
              },
            },
          ],
        },
      },
    });

    const csv = runtime.generateResponsesCSV();

    expect(patches).toEqual([]);
    expect(downloadFile).not.toHaveBeenCalled();
    expect(csv).toContain('Question one?');
  });

  it('blocks question CSV generation when network identity is unavailable', () => {
    const { patches, runtime } = createRuntime({
      hasEffectiveNetworkId: false,
    });

    expect(runtime.generateQuestionsCSV()).toBe('');
    expect(patches).toContainEqual({
      alertMessage: 'Network not available for fetching question data.',
    });
  });

  it.each(['generateQuestionsJSON', 'generateResultsJSON'] as const)(
    'retains public question contracts in %s',
    (method) => {
      const scale = { min: 0, max: 100, minLabel: 'Impossible', maxLabel: 'Certain', step: 0.5 };
      const networkQuestions = {
        rating: {
          id: 'rating',
          type: 'rating',
          ratingScale: scale,
          order: 0,
          benchmarkQuestionId: 'benchmark-1',
          sourceCommentId: 'comment-1',
          sourceType: 'benchmark',
          aiFuturesCommentId: 'future-1',
          privateNotes: 'Do not publish',
        },
        choice: { id: 'choice', type: 'multichoice', options: ['A', 'B'], singleSelect: false, maxSelections: '2' },
        quadratic: { id: 'quadratic', type: 'quadratic', options: ['A', 'B'], voiceCredits: 25 },
      };
      const { runtime } = createRuntime({
        networkQuestions,
        state: { sbtFilteredAggregatorQuestionResponses: { rating: [], choice: [], quadratic: [] } },
      });
      const output = JSON.parse(runtime[method]());
      expect(output.filteredQuestions).toEqual([
        {
          id: 'rating',
          prompt: '',
          type: 'rating',
          options: [],
          tags: [],
          scale,
          order: 0,
          benchmarkQuestionId: 'benchmark-1',
          sourceCommentId: 'comment-1',
          sourceType: 'benchmark',
          aiFuturesCommentId: 'future-1',
        },
        {
          id: 'choice',
          prompt: '',
          type: 'multichoice',
          options: ['A', 'B'],
          tags: [],
          singleSelect: false,
          maxSelections: 2,
        },
        { id: 'quadratic', prompt: '', type: 'quadratic', options: ['A', 'B'], tags: [], voiceCredits: 25 },
      ]);
      expect(JSON.stringify(output)).not.toContain('privateNotes');
    },
  );

  it('leaves an answer its author cleared out of the responses JSON and CSV, as the page does', () => {
    const row = (responder: string, value: string, timestamp: number) => ({
      responder,
      response: { questionID: 'q1', answer: { value }, timestamp },
    });
    const rows = [row('0xa', 'Old text', 100), row('0xa', '', 200), row('0xb', 'Kept text', 100)];
    const { runtime } = createRuntime({
      networkQuestions: { q1: { id: 'q1', type: 'freeform', prompt: 'Comment?' } },
      state: { sbtFilteredAggregatorQuestionResponses: { q1: rows } },
    });
    expect(JSON.parse(runtime.generateResultsJSON()).filteredQuestionResponses).toEqual({ q1: [rows[2]] });
    const csv = runtime.generateResponsesCSV();
    expect(csv.split('\n')).toHaveLength(2);
    expect(csv).toContain('Kept text');
    expect(csv).not.toContain('Old text');
  });

  it('includes non-unit steps and normalized single-choice limits in question CSV', () => {
    const { runtime } = createRuntime({
      networkQuestions: {
        rating: { type: 'rating', scale: { min: 1, max: 7, step: 2 } },
        choice: { type: 'multichoice', options: ['A', 'B'], singleChoice: true, maxSelections: '2' },
      },
      state: { sbtFilteredAggregatorQuestionResponses: { rating: [], choice: [] } },
    });
    const [, rating, choice] = runtime.generateQuestionsCSV().split('\n');
    expect(rating).toContain('""step"":2');
    expect(choice).toMatch(/"true","1"$/);
  });

  it('keeps unrelated survey rows out of the standalone question export', () => {
    const { runtime } = createRuntime({
      networkQuestions: {
        q1: {
          id: 'q1',
          prompt: 'Aggregate question?',
          tags: ['aggregate'],
          type: 'binary',
        },
        q2: {
          id: 'q2',
          options: ['A', 'B'],
          prompt: 'Row question?',
          type: 'choice',
        },
      },
      state: {
        sbtFilteredAggregatorQuestionResponses: {
          q1: [],
        },
        sbtFilteredResponses: [
          {
            response: {
              responses: [{ questionID: 'q2' }],
            },
          },
        ],
      },
    });

    const exported = JSON.parse(runtime.generateQuestionsJSON()) as {
      filteredQuestions?: Array<{ id: string; prompt: string }>;
      sessionSlug?: string;
    };

    expect(exported.sessionSlug).toBe('export-session');
    expect(exported.filteredQuestions).toEqual([
      expect.objectContaining({
        id: 'q1',
        prompt: 'Aggregate question?',
      }),
    ]);
  });
});

describe.each(['individuals', 'aggregate'])('%s survey CSV downloads', (surveyViewMode) => {
  const download = (questions: number, people: number) => {
    const answers = Array.from({ length: questions }, (_, index) => ({
      questionID: 'q' + index,
      answer: { value: 'Agree' },
    }));
    const respondents = Array.from({ length: people }, (_, index) => 'person-' + index);
    const { runtime, downloadFile, patches } = createRuntime({
      state: {
        exportType: 'csv-questions-and-responses',
        viewMode: 'survey',
        surveyViewMode,
        sbtFilteredResponses: respondents.map((responder) => ({ responder, response: { responses: answers } })),
        sbtFilteredAggregatorQuestionResponses: Object.fromEntries(
          answers.map((response) => [response.questionID, respondents.map((responder) => ({ responder, response }))]),
        ),
      },
    });
    runtime.downloadCSV();
    return { downloadFile, patches };
  };
  it('skips a header-only download', () => {
    const { downloadFile, patches } = download(0, 0);
    expect(downloadFile).not.toHaveBeenCalled();
    expect(patches).toEqual([{ alertMessage: 'No data available to download for this export type.' }]);
  });
  it.each([
    [1, 1],
    [150, 1000],
  ])('downloads %i questions by %i people', (questions, people) => {
    const { downloadFile, patches } = download(questions, people);
    expect(downloadFile).toHaveBeenCalledTimes(1);
    const { filename, fileContent } = jest.mocked(downloadFile).mock.calls[0][0];
    expect(filename).toMatch(/^contextEngine_surveyResults_.*_2026_05_28T10_00_00_000Z\.csv$/);
    expect(fileContent.match(/\n/g)).toHaveLength(questions * people);
    expect(fileContent).toContain('"person-' + (people - 1) + '"');
    expect(fileContent).toContain('"q' + (questions - 1) + '"');
    expect(patches).toEqual([]);
  });
});
