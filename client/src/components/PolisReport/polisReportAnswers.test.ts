import { ratingConformance } from '../../../../shared/questions/ratingConformance.mjs';
import { buildReportAnswerQuestions, buildReportResponseStats } from './polisReportAnswers';

const row = (type: string, value: unknown, responder = 'person-a', extra = {}) => ({
  responder,
  response: JSON.stringify({ type, prompt: 'Question', answer: { value }, ...extra }),
});

describe('Polis answer summaries', () => {
  it('counts zero ratings but excludes cleared allocations and empty, encrypted, invalid and out-of-session answers', () => {
    const result = buildReportAnswerQuestions(
      {
        rating: [
          row('rating', 0),
          row('rating', ''),
          row('rating', 11),
          row('rating', 4, 'person-b', { answer: { encrypted: true, value: '*' } }),
          row('rating', 5, 'person-c', { sessionSlug: 'other', sessionSlugExplicit: true }),
        ],
        // Every vote at 0 is what clearing an allocation leaves; [10, 0] costs 100 of 99 credits.
        quadratic: [
          row('quadratic', [0, 0]),
          row('quadratic', [10, 0], 'person-b'),
          row('quadratic', [3, -2], 'person-c'),
        ],
        text: [row('freeform', '   ')],
        invalid: [row('quadratic', [3])],
      },
      { quadratic: { type: 'quadratic', options: ['Garden', 'Bus'] } },
      { sessionSlug: 'current' },
    );
    expect(result.map((q) => [q.id, q.count])).toEqual([
      ['quadratic', 1],
      ['rating', 1],
    ]);
    expect(result[1].average).toBe(0);
    expect(result[0].options.map((option) => option.net)).toEqual([3, -2]);
  });

  it('uses canonical labels and custom budgets, sums signed votes, and counts multi-select respondents once', () => {
    const result = buildReportAnswerQuestions(
      {
        quadratic: [row('quadratic', [12, -5]), row('quadratic', [-2, 3], 'person-b')],
        multi: [row('multichoice', ['bus', 'Bus', 'Garden']), row('multichoice', 'Garden', 'person-b')],
        rating: [row('rating', 2), row('rating', 8, 'person-b'), row('rating', 8, 'PERSON-B')],
      },
      {
        quadratic: { type: 'quadratic', prompt: 'Canonical prompt', voiceCredits: 200, options: ['Garden', 'Bus'] },
        multi: { type: 'multichoice', options: ['Bus', 'Garden', 'Lighting'] },
      },
    );
    expect(result.find((q) => q.id === 'quadratic')).toMatchObject({
      count: 2,
      prompt: 'Canonical prompt',
      options: [
        { label: 'Garden', positive: 12, negative: -2, net: 10 },
        { label: 'Bus', positive: 3, negative: -5, net: -2 },
      ],
    });
    expect(result.find((q) => q.id === 'multi')).toMatchObject({
      count: 2,
      options: [{ count: 1 }, { count: 2 }, { count: 0 }],
    });
    expect(result.find((q) => q.id === 'rating')).toMatchObject({ count: 2, average: 5 });
  });

  it('sorts by valid response count and keeps simulated responses out of real reports', () => {
    const data = {
      a: [row('rating', 3)],
      b: [row('rating', 2), row('rating', 4, 'b')],
      c: [row('freeform', 'Demo text', 'c', { source: 'demo-polis-data' })],
    };
    expect(buildReportAnswerQuestions(data).map((q) => q.id)).toEqual(['b', 'a']);
    expect(buildReportAnswerQuestions(data, {}, { allowDemo: true }).map((q) => q.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('Worker analysis-validation parity', () => {
  const summarize = (rows: unknown[], meta: Record<string, unknown>) =>
    buildReportAnswerQuestions({ q: rows }, { q: meta }).find((question) => question.id === 'q');

  it('excludes a whole multiple-choice answer when any pick is unknown or malformed', () => {
    const result = summarize(
      [
        row('multichoice', ['Bus', 'Tram'], 'unknown-pick'),
        row('multichoice', ['Bus', 3], 'number-pick'),
        row('multichoice', ['Bus', '  '], 'blank-pick'),
        row('multichoice', [{ label: 'Bus' }], 'object-pick'),
        row('multichoice', ['garden'], 'valid'),
      ],
      { type: 'multichoice', options: ['Bus', 'Garden'] },
    );
    expect(result).toMatchObject({
      count: 1,
      options: [
        { label: 'Bus', count: 0 },
        { label: 'Garden', count: 1 },
      ],
    });
  });

  it.each(['singleSelect', 'oneSelectionOnly', 'singleChoice'])('allows one pick for %s questions', (alias) => {
    const result = summarize([row('multichoice', ['Bus', 'Garden'], 'two'), row('multichoice', ['Bus'], 'one')], {
      type: 'multichoice',
      options: ['Bus', 'Garden'],
      [alias]: true,
    });
    expect(result).toMatchObject({ count: 1, options: [{ count: 1 }, { count: 0 }] });
  });

  it('keeps number and boolean freeform answers as text', () => {
    const result = summarize(
      [
        row('freeform', 42, 'number'),
        row('freeform', 0, 'zero'),
        row('freeform', false, 'boolean'),
        row('freeform', '  ', 'blank'),
      ],
      { type: 'freeform' },
    );
    expect(result).toMatchObject({ count: 3, texts: ['42', '0', 'false'] });
  });

  it.each([2, '2'])('enforces and labels maxSelections %j', (maxSelections) => {
    const result = summarize(
      [row('multichoice', ['Bus', 'Garden', 'Lighting'], 'three'), row('multichoice', ['Bus', 'Garden'], 'two')],
      { type: 'multichoice', options: ['Bus', 'Garden', 'Lighting'], maxSelections },
    );
    expect(result).toMatchObject({
      choiceKind: 'up to 2',
      count: 1,
      options: [{ count: 1 }, { count: 1 }, { count: 0 }],
    });
  });

  it.each([{ ratingScale: { min: 1, max: 5 } }, { scale: { minimum: 1, maximum: 5 } }, { min: 1, max: 5 }])(
    'bounds ratings by the %j scale representation',
    (scale) => {
      const result = summarize(
        [row('rating', 7, 'above'), row('rating', 0, 'below'), row('rating', 5, 'top'), row('rating', 1, 'bottom')],
        { type: 'rating', ...scale },
      );
      expect(result).toMatchObject({ count: 2, average: 3, min: 1, max: 5 });
    },
  );
});

describe('shared rating rule', () => {
  it.each(ratingConformance)('counts only ratings on the scale grid: $name', ({ scale, input, expected }) => {
    const result = buildReportAnswerQuestions({ q: [row('rating', input)] }, { q: { type: 'rating', scale } });
    if (expected === null) expect(result).toEqual([]);
    else expect(result).toMatchObject([{ id: 'q', count: 1, average: expected }]);
  });
});

describe('Polis response statistics', () => {
  it('counts every answer type once per participant/question and reports the binary subset including Unsure', () => {
    const responses = {
      binary: [row('binary', 'Agree'), row('binary', 'Unsure', 'PERSON-A'), row('binary', false, 'person-b')],
      text: [row('freeform', 'A response', 'person-c')],
      rating: [row('rating', 0, 'person-c')],
      choice: [row('multichoice', ['Bus', 'Garden'], 'person-d')],
      quadratic: [row('quadratic', [0, -3], 'person-d')],
    };
    expect(
      buildReportResponseStats(responses, { quadratic: { type: 'quadratic', options: ['Bus', 'Garden'] } }),
    ).toEqual({
      all: { participants: 4, questions: 5, responses: 6, responsesPerParticipant: 1.5 },
      binary: { participants: 2, questions: 1, responses: 2, responsesPerParticipant: 1 },
    });
  });

  it('leaves out a participant whose answers were all cleared, a quadratic one included', () => {
    // Clearing leaves "" for binary, [] for multiple choice and every vote at 0 for a quadratic allocation.
    const responses = {
      binary: [row('binary', 'Agree'), row('binary', '', 'cleared')],
      choice: [row('multichoice', [], 'cleared')],
      quadratic: [row('quadratic', [0, 0], 'cleared'), row('quadratic', [0, -3], 'person-b')],
    };
    expect(
      buildReportResponseStats(responses, { quadratic: { type: 'quadratic', options: ['Bus', 'Garden'] } }),
    ).toEqual({
      all: { participants: 2, questions: 2, responses: 2, responsesPerParticipant: 1 },
      binary: { participants: 1, questions: 1, responses: 1, responsesPerParticipant: 1 },
    });
  });

  // The Results page counts a comment or an importance rating left without an answer, so the Report does.
  it('counts a comment or a rating given without an answer, and keeps the binary totals to votes', () => {
    const comment = { additional: { value: 'Only a comment' } };
    const responses = {
      text: [row('freeform', '', 'person-a', comment), row('freeform', 'Both', 'person-b', comment)],
      rating: [row('rating', '', 'person-a', { importance: 0 }), row('rating', 2, 'person-b')],
      choice: [row('multichoice', [], 'person-c', comment)],
      // A comment is a response and not a vote.
      binary: [row('binary', '', 'person-d', comment), row('binary', 'Agree', 'person-b')],
      unvoted: [row('binary', '', 'person-d', comment)],
      // A locked comment is not readable, and a cleared answer is no answer.
      locked: [row('freeform', '', 'person-e', { additional: { value: '*', encrypted: true } })],
      cleared: [row('freeform', '', 'person-e')],
    };
    expect(buildReportResponseStats(responses)).toEqual({
      all: { participants: 4, questions: 5, responses: 8, responsesPerParticipant: 2 },
      binary: { participants: 1, questions: 1, responses: 1, responsesPerParticipant: 1 },
    });
    // A written answer shows its comment, and a comment alone is shown too; a chart needs answers to draw.
    expect(buildReportAnswerQuestions(responses).map((q) => [q.id, q.count, q.texts])).toEqual([
      ['text', 2, ['Both\nComment: Only a comment', 'Comment: Only a comment']],
      ['rating', 1, []],
    ]);
  });

  it('excludes unreadable, invalid, simulated and other-session rows from both totals', () => {
    const responses = {
      binary: [
        row('binary', 'invalid'),
        row('binary', '*'),
        row('binary', 'Agree', 'hidden', { answer: { encrypted: true, value: 'Agree' } }),
      ],
      text: [
        row('freeform', ''),
        row('freeform', 'Other', 'other', { sessionSlug: 'other', sessionSlugExplicit: true }),
      ],
      demo: [row('rating', 0, 'demo', { source: 'demo-polis-data' })],
      rating: [row('rating', 11), row('rating', 0, 'reader')],
    };
    expect(buildReportResponseStats(responses, {}, { sessionSlug: 'current' })).toEqual({
      all: { participants: 1, questions: 1, responses: 1, responsesPerParticipant: 1 },
      binary: { participants: 0, questions: 0, responses: 0, responsesPerParticipant: 0 },
    });
    expect(buildReportResponseStats(responses, {}, { sessionSlug: 'current', allowDemo: true }).all.responses).toBe(2);
  });
});
