import { buildUsersFromCaches } from './compareUsers';
import { mergeSurveyResponseSnapshot } from './surveyResponseSnapshot';

const row = (questionID: string, value: unknown, stamps: object = {}) => ({
  questionID,
  type: 'binary',
  answer: { value },
  ...stamps,
});

const direct = (answer: unknown, blockNumber: number) => ({
  11155420: {
    questions: { q1: { type: 'binary' } },
    questionResponses: { q1: { user: row('q1', answer) } },
    questionResponsesMeta: { q1: { user: { blockNumber } } },
  },
});

const snapshot = (q1: object, blockNumber: number) => {
  const merged = mergeSurveyResponseSnapshot({ responses: [q1, row('q2', 'Agree')] }, {}, [row('q2', 'Disagree')]);
  return { 11155420: { surveyResponses: { survey: { user: { ...merged, blockNumber } } } } };
};

const read = (answers: Record<string, unknown>[], surveys: Record<string, unknown>[]) =>
  buildUsersFromCaches(['user'], [], answers, surveys)[0].questions.find(({ id }) => id === 'q1')?.answer;

describe.each([false, true])('Compare per-question revisions (reverse caches = %s)', (reverse) => {
  const order = <T>(...values: T[]) => (reverse ? values.reverse() : values);
  const original = snapshot(row('q1', 'Agree'), 10);
  const carried = snapshot(row('q1', 'Agree'), 30);

  it.each(['Disagree', ''])('keeps a direct "%s" when a later survey edit carried Q1 forward', (value) => {
    const answers = order(direct('Agree', 10), direct(value, 20));
    expect(read(answers, [original])).toBe(value || undefined);
    expect(read(answers, order(original, carried))).toBe(value || undefined);
    expect(read(answers, order(original, snapshot(row('q1', 'Agree', { blockNumber: 10 }), 30)))).toBe(
      value || undefined,
    );
  });

  it('uses a carried answer when there is no direct history', () => {
    expect(read([], order(carried, original))).toBe('Agree');
  });

  it('orders explicit row revisions even if a newer envelope holds an older answer', () => {
    const newer = snapshot(row('q1', 'Unsure', { blockNumber: 25 }), 26);
    const older = snapshot(row('q1', 'Agree', { blockNumber: 10 }), 30);
    expect(read([direct('', 20)], order(newer, older))).toBe('Unsure');
    expect(read([direct('Agree', 20)], order(newer, older))).toBe('Unsure');
  });
});

it('keeps zero ratings while a cleared quadratic ballot stays absent after another survey edit', () => {
  const questions = { q1: { type: 'quadratic', options: ['A', 'B'] }, q2: { type: 'rating' } };
  const directAnswers = {
    11155420: {
      questions,
      questionResponses: {
        q1: { user: row('q1', [0, 0], { blockNumber: 20 }) },
        q2: { user: row('q2', 0, { blockNumber: 20 }) },
      },
    },
  };
  const [user] = buildUsersFromCaches(['user'], [], [directAnswers], [snapshot(row('q1', [2, -1]), 30)]);
  expect(user.questions).toEqual([expect.objectContaining({ id: 'q2', answer: 0 })]);
});

it('does not replace a Worker receipt with a survey dated by a skewed browser clock', () => {
  const worker = {
    worker: {
      questionResponses: { q1: { user: row('q1', '') } },
      questionResponsesMeta: { q1: { user: { ts: 10, storageRefId: 'receipt' } } },
    },
  };
  const survey = {
    worker: {
      surveyResponses: {
        survey: {
          user: {
            timestamp: 99,
            responses: [row('q1', 'Agree')],
          },
        },
      },
    },
  };
  expect(read([worker], [survey])).toBeUndefined();
});

it('uses the last duplicate question entry inside a single legacy survey container', () => {
  const survey = {
    11155420: {
      questions: { q1: { type: 'binary' }, q2: { type: 'binary' } },
      surveyResponses: {
        survey: {
          user: {
            blockNumber: 15,
            responses: [row('q1', 'Agree'), row('q2', 'Agree'), row('q1', 'Disagree')],
          },
        },
      },
    },
  };
  expect(read([survey], [survey])).toBe('Disagree');
});
