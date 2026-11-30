import { fixtureRecord } from '../web3/web3.testUtils';
type ParityFixture = { function: string; cases: { args: unknown[]; expected: unknown }[] };
import fs from 'fs';
import path from 'path';

import { normalizeRatingSignedValue } from './compareUsers';
import { computeCommentStats, propTest, twoPropTest } from './consensusReportMath';

const ARTIFACT_DIR = path.resolve(__dirname, '../../../../artifacts/commonground/parity');
const EPSILON = 1e-12;

function buildPropTestFixture(): ParityFixture {
  const cases = [];
  for (let trials = 0; trials <= 6; trials += 1) {
    for (let successes = 0; successes <= trials; successes += 1) {
      cases.push({ args: [successes, trials], expected: propTest(successes, trials) });
    }
  }
  cases.push({ args: [2, 4], expected: propTest(2, 4) });
  return { function: 'prop_test', cases };
}

function buildTwoPropTestFixture(): ParityFixture {
  const argsGrid: [number, number, number, number][] = [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 4, 4],
    [2, 2, 4, 4],
    [4, 4, 4, 4],
    [4, 0, 4, 4],
    [0, 4, 4, 4],
    [1, 3, 5, 6],
    [3, 1, 6, 5],
    [2, 5, 6, 6],
    [6, 2, 6, 6],
    [0, 3, 0, 6],
    [3, 0, 6, 0],
  ];
  return {
    function: 'two_prop_test',
    cases: argsGrid.map((args) => ({ args, expected: twoPropTest(...args) })),
  };
}

function buildCommentStatsFixture(): ParityFixture {
  const argsGrid: Parameters<typeof computeCommentStats>[0][] = [
    [1, -1, 0, null, 1, -1, 0],
    [],
    [null, null],
    [1, 1, 1, 1],
    [-1, -1, -1],
    [0, 0, 0],
    [1, null, 1, 0, -1, null],
  ];
  return {
    function: 'comment_stats',
    cases: argsGrid.map((votes) => ({ args: [votes], expected: computeCommentStats(votes) })),
  };
}

function buildRatingToVoteFixture(): ParityFixture {
  const values = [-1, ...Array.from({ length: 11 }, (_, index) => index), 11, 0.5, NaN];
  return {
    function: 'rating_to_vote',
    cases: values.map((value) => ({ args: [value], expected: normalizeRatingSignedValue(value) })),
  };
}

function buildFixtures() {
  return [buildPropTestFixture(), buildTwoPropTestFixture(), buildCommentStatsFixture(), buildRatingToVoteFixture()];
}

function callFixtureFunction(name: string, args: unknown[]): unknown {
  if (name === 'prop_test') return Reflect.apply(propTest, undefined, args);
  if (name === 'two_prop_test') return Reflect.apply(twoPropTest, undefined, args);
  if (name === 'comment_stats') return Reflect.apply(computeCommentStats, undefined, args);
  if (name === 'rating_to_vote') return Reflect.apply(normalizeRatingSignedValue, undefined, args);
  throw new Error(`Unknown parity fixture function: ${name}`);
}

function encodeParityArg(value: unknown): unknown {
  if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
  if (Array.isArray(value)) return value.map(encodeParityArg);
  return value;
}

function decodeParityArg(value: unknown): unknown {
  if (value === 'NaN') return NaN;
  if (Array.isArray(value)) return value.map(decodeParityArg);
  return value;
}

function toStoredFixture(fixture: ParityFixture) {
  return {
    ...fixture,
    cases: fixture.cases.map((testCase) => ({
      ...testCase,
      args: testCase.args.map(encodeParityArg),
    })),
  };
}

function assertClose(actual: unknown, expected: unknown, label: string): void {
  if (typeof expected === 'number') {
    expect(typeof actual).toBe('number');
    if (typeof actual !== 'number') throw new Error(`Expected numeric parity result: ${label}`);
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(EPSILON);
    return;
  }
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual)).toBe(true);
    if (!Array.isArray(actual)) throw new Error(`Expected an array parity result: ${label}`);
    expect(actual).toHaveLength(expected.length);
    expected.forEach((expectedValue, index) => assertClose(actual[index], expectedValue, `${label}[${index}]`));
    return;
  }
  if (expected && typeof expected === 'object') {
    expect(actual && typeof actual === 'object' && !Array.isArray(actual)).toBe(true);
    expect(Object.keys(fixtureRecord(actual)).sort()).toEqual(Object.keys(expected).sort());
    Object.keys(expected).forEach((key) =>
      assertClose(fixtureRecord(actual)[key], fixtureRecord(expected)[key], `${label}.${key}`),
    );
    return;
  }
  expect(actual).toEqual(expected);
}

function assertFixtureReplays(fixture: ParityFixture) {
  fixture.cases.forEach((testCase, index) => {
    const actual = callFixtureFunction(fixture.function, testCase.args.map(decodeParityArg));
    assertClose(actual, testCase.expected, `${fixture.function}[${index}]`);
  });
}

function readParityFixture(value: unknown): ParityFixture {
  const fixture = fixtureRecord(value);
  if (typeof fixture.function !== 'string' || !Array.isArray(fixture.cases))
    throw new Error('Expected a parity fixture');
  const cases = fixture.cases.map((value: unknown) => {
    const row = fixtureRecord(value);
    if (!Array.isArray(row.args)) throw new Error('Expected parity arguments');
    return { args: row.args, expected: row.expected };
  });
  return { function: fixture.function, cases };
}

describe('commonground parity fixtures', () => {
  it('exports and replays canonical consensus math fixtures', () => {
    const fixtures = buildFixtures();

    fixtures.forEach(assertFixtureReplays);

    if (process.env.GENERATE_PARITY_FIXTURES === '1') {
      fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
      fixtures.forEach((fixture) => {
        fs.writeFileSync(
          path.join(ARTIFACT_DIR, `parity_${fixture.function}.json`),
          `${JSON.stringify(toStoredFixture(fixture), null, 2)}\n`,
          'utf8',
        );
      });
    }

    if (fs.existsSync(ARTIFACT_DIR)) {
      const storedFiles = fs
        .readdirSync(ARTIFACT_DIR)
        .filter((fileName) => /^parity_.*\.json$/.test(fileName))
        .sort();
      storedFiles.forEach((fileName) => {
        const storedFixture = readParityFixture(JSON.parse(fs.readFileSync(path.join(ARTIFACT_DIR, fileName), 'utf8')));
        assertFixtureReplays(storedFixture);
      });
    }
  });
});
