import { QuestionFilter } from './QuestionFilter';
import {
  countQuestionModeResponses,
  hasAnyCountableSurveyAnswer,
  normalizeSurveyResponsePayloadByQuestionId,
} from './surveyResultsHelpers';
import { buildSurveyResultsQuestionTableEntries } from './surveyResultsSummaryModels';
import { countSurveyResultsViewableResponses } from './SurveyResultsQuestionSummary';
import {
  buildSurveyResultsHtmlReportAnswersForExport,
  buildSurveyResultsHtmlReportParticipantCount,
  buildSurveyResultsHtmlReportResponseCountsByQuestion,
} from './surveyResultsHtmlReportDataModel';

jest.mock('../Shared/AudioInput/AudioInput', () => () => null);
jest.mock('./SingleQuestionResponse', () => () => null);

const networkQuestions = {
  q1: { id: 'q1', type: 'quadratic', options: ['A', 'B'] },
  q2: { id: 'q2', type: 'rating' },
};
const old = { questionID: 'q1', answer: { value: [1, -1] }, timestamp: 1 };
const clear = { questionID: 'q1', answer: { value: [0, 0] }, timestamp: 2 };
const zero = { questionID: 'q2', answer: { value: 0 } };
const q1 = [
  { responder: 'First', response: clear },
  { responder: 'first', response: old },
  { responder: 'second', response: clear },
];
const q2 = [{ responder: 'third', response: zero }];
const aggregatorQuestionResponses = { q1, q2 };
const filteredResponses = [
  { responder: 'first', response: { responses: [clear, old] } },
  { responder: 'second', response: { responses: [clear] } },
  { responder: 'third', response: { responses: [zero] } },
];

describe('Results after a quadratic ballot is cleared', () => {
  it('counts the latest answer and keeps the original revisions intact', () => {
    expect(countQuestionModeResponses(aggregatorQuestionResponses, networkQuestions)).toBe(1);
    expect(
      hasAnyCountableSurveyAnswer(
        normalizeSurveyResponsePayloadByQuestionId(filteredResponses[0].response),
        networkQuestions,
      ),
    ).toBe(false);
    expect(hasAnyCountableSurveyAnswer({ responses: [clear, zero] }, networkQuestions)).toBe(true);
    expect(countSurveyResultsViewableResponses(q1, 'quadratic')).toBe(0);
    expect(countSurveyResultsViewableResponses(q2, 'rating')).toBe(1);
    expect(
      buildSurveyResultsQuestionTableEntries({ networkQuestions, questionMap: aggregatorQuestionResponses }).map(
        (row) => row.responsesCount,
      ),
    ).toEqual([0, 1]);
    expect(q1[1].response.answer.value).toEqual([1, -1]);
  });

  it('ranks the actual zero rating ahead of both clears', () => {
    const filter = new QuestionFilter({
      questions: Object.values(networkQuestions),
      questionResponses: {
        q1: { first: JSON.stringify(clear), second: clear },
        q2: { third: zero },
      },
      resultsMode: true,
      filterState: { topQuestions: { count: 1, by: 'responses' } },
    });
    expect(filter.buildFilterPipelineResult().finalQuestions.map((q) => q.id)).toEqual(['q2']);
  });

  it.each([
    ['survey', 'individuals'],
    ['survey', 'aggregate'],
    ['questions', 'aggregate'],
  ])('agrees with the %s %s HTML report rows', (viewMode, surveyViewMode) => {
    const model = { viewMode, surveyViewMode, networkQuestions, aggregatorQuestionResponses, filteredResponses };
    const counts = buildSurveyResultsHtmlReportResponseCountsByQuestion(model);
    expect(counts.get('q1')).toBe(0);
    expect(counts.get('q2')).toBe(1);
    expect(buildSurveyResultsHtmlReportParticipantCount(model)).toBe(1);
    expect(buildSurveyResultsHtmlReportAnswersForExport(model)).toEqual([
      expect.objectContaining({ questionId: 'q2', answer: '0', responder: 'third' }),
    ]);
  });
});
