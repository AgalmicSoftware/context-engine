import {
  buildSurveyResultsFilteredQuestionIdsForExport,
  buildSurveyResultsFilteredQuestionsForExport,
} from './surveyResultsExportRows';

describe('surveyResultsExportRows', () => {
  it('reads normalized question ids from the current buckets, including unanswered questions', () => {
    expect(
      buildSurveyResultsFilteredQuestionIdsForExport({
        ' Q1 ': [{ response: {} }],
        q1: [],
        q2: [],
        '': [],
      }),
    ).toEqual(['q1', 'q2']);
  });

  it('builds cloned filtered question export rows with stable fallbacks', () => {
    const tags = ['segment-a'];
    const options = ['Yes', 'No'];

    const rows = buildSurveyResultsFilteredQuestionsForExport({
      questionIds: ['q1', 'Q2', 'q3'],
      networkQuestions: {
        q1: {
          id: 'Question-1',
          options,
          prompt: 'First prompt',
          tags,
          type: 'binary',
        },
        Q2: {
          prompt: 'Second prompt',
        },
      },
    });

    expect(rows).toEqual([
      {
        id: 'Question-1',
        options: ['Yes', 'No'],
        prompt: 'First prompt',
        tags: ['segment-a'],
        type: 'binary',
      },
      {
        id: 'Q2',
        options: [],
        prompt: 'Second prompt',
        tags: [],
        type: '',
      },
      {
        id: 'q3',
        options: [],
        prompt: '',
        tags: [],
        type: '',
      },
    ]);
    expect(rows[0].tags).not.toBe(tags);
    expect(rows[0].options).not.toBe(options);
  });
});

it.each([
  [{ maxSelections: '2' }, 2],
  [{ maxSelections: '1' }, 1],
  [{ oneSelectionOnly: true, maxSelections: 3 }, 1],
  [{ singleChoice: true }, 1],
  [{ singleSelect: true }, 1],
  [{ singleSelect: false, maxSelections: -2 }, undefined],
  [{ maxSelections: '2.5' }, undefined],
  [{}, undefined],
] as const)('exports the shared choice limit for %j', (contract, limit) => {
  const [row] = buildSurveyResultsFilteredQuestionsForExport({
    networkQuestions: { q1: { type: 'multichoice', options: ['A', 'B', 'C'], ...contract } },
    questionIds: ['q1'],
  });
  expect(row.singleSelect).toBe(limit === 1);
  expect(row.maxSelections).toBe(limit);
  if (limit === undefined) expect(row).not.toHaveProperty('maxSelections');
});
