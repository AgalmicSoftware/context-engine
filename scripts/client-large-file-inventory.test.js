'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const HARD_FILE_LINE_LIMIT = 5000;
const NEW_FILE_LINE_LIMIT = 1500;
const LARGE_FILE_LINE_LIMIT = 1000;
const MIN_GROWTH_ALLOWANCE = 100;
const GROWTH_ALLOWANCE_RATIO = 0.1;
// Cohesive files kept whole instead of split are pinned at their size then: they may shrink,
// never grow. A pin replaces the new-file limit and the growth allowance. A file split out of
// an older one counts as new until the base has it.
const PINNED_FILE_LINE_LIMITS = new Map([
  ['client/src/components/SurveyTool/SessionInterviewPanel.tsx', 1543],
  ['client/src/utilities/cache/cacheScripts.ts', 1218],
]);

const PRODUCTION_FILE_RE = /\.(?:js|jsx|ts|tsx)$/;
const TEST_OR_DECLARATION_FILE_RE = /(?:\.d|\.test|\.spec|\.testUtils|TestUtils)\.(?:js|jsx|ts|tsx)$/;
const GENERATED_OR_FIXTURE_PATH_RE = /(?:^|\/)(?:__fixtures__|__mocks__|__tests__|fixtures|generated)(?:\/|$)/;

const gitOutput = (args, rootDir = ROOT_DIR) =>
  execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

const git = (args, rootDir = ROOT_DIR) => gitOutput(args, rootDir).trim();

const resolveCommit = (ref, rootDir = ROOT_DIR) => {
  if (!ref) return '';
  try {
    return git(['rev-parse', '--verify', `${ref}^{commit}`], rootDir);
  } catch {
    return '';
  }
};

const resolveBaseCommit = (rootDir = ROOT_DIR, env = process.env) => {
  const head = resolveCommit('HEAD', rootDir);
  const candidates = [
    env.CLIENT_LARGE_FILE_BASE_REF,
    env.GITHUB_BASE_SHA,
    env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : '',
    'dev',
  ];

  for (const candidate of candidates) {
    const commit = resolveCommit(candidate, rootDir);
    if (!commit || commit === head) continue;
    try {
      return git(['merge-base', commit, head], rootDir);
    } catch {
      // Try the next explicit base before falling back to the previous commit.
    }
  }

  return resolveCommit('HEAD^', rootDir);
};

const listTrackedClientProductionFiles = (rootDir = ROOT_DIR) =>
  gitOutput(['ls-files', '-z', 'client/src/components', 'client/src/utilities'], rootDir)
    .split('\0')
    .filter(Boolean)
    .filter((relativePath) => PRODUCTION_FILE_RE.test(relativePath))
    .filter((relativePath) => !TEST_OR_DECLARATION_FILE_RE.test(relativePath))
    .filter((relativePath) => !GENERATED_OR_FIXTURE_PATH_RE.test(relativePath))
    .filter((relativePath) => fs.existsSync(path.join(rootDir, relativePath)))
    .sort();

const countLines = (text) => {
  if (text.length === 0) return 0;
  const lineCount = text.split(/\r?\n/).length;
  return /\r?\n$/.test(text) ? lineCount - 1 : lineCount;
};

// Only rows above the smaller threshold can fail a base-dependent rule.
// Git reports blob lengths in bytes, including multibyte text and CRLF.
const readBaseLineCounts = (baseCommit, records, run = execFileSync) => {
  const needed = records.filter(({ currentLineCount }) =>
    currentLineCount > Math.min(LARGE_FILE_LINE_LIMIT, NEW_FILE_LINE_LIMIT));
  if (!needed.length) return;
  const input = needed.map(({ relativePath }) => `${baseCommit}:${relativePath}\0`).join('');
  const data = run('git', ['cat-file', '--batch', '-z'], {
    cwd: ROOT_DIR, input, maxBuffer: 64 * 1024 * 1024,
  });
  let start = 0;
  for (const row of needed) {
    const end = data.indexOf(10, start);
    assert.ok(end >= start, 'Incomplete git cat-file header');
    const header = data.toString('utf8', start, end);
    start = end + 1;
    if (header === `${baseCommit}:${row.relativePath} missing`) continue;
    const match = /^[a-f0-9]+ blob (\d+)$/.exec(header);
    assert.ok(match, `Unexpected git cat-file response for ${row.relativePath}`);
    const next = start + Number(match[1]);
    assert.equal(data[next], 10, `Incomplete git blob for ${row.relativePath}`);
    row.baseLineCount = countLines(data.toString('utf8', start, next));
    start = next + 1;
  }
  assert.equal(start, data.length);
};

const evaluateLargeFilePolicy = (records, pins = PINNED_FILE_LINE_LIMITS) => {
  const failures = [];

  for (const { relativePath, currentLineCount, baseLineCount } of records) {
    if (currentLineCount > HARD_FILE_LINE_LIMIT) {
      failures.push(`${relativePath} has ${currentLineCount} lines; the hard limit is ${HARD_FILE_LINE_LIMIT}.`);
      continue;
    }

    const pin = pins.get(relativePath);
    if (pin != null) {
      if (currentLineCount > pin) {
        failures.push(`${relativePath} has ${currentLineCount} lines; it is pinned at ${pin}.`);
      }
      continue;
    }

    if (baseLineCount == null) {
      if (currentLineCount > NEW_FILE_LINE_LIMIT) {
        failures.push(
          `${relativePath} is a new ${currentLineCount}-line file; new files may not exceed ${NEW_FILE_LINE_LIMIT} lines.`,
        );
      }
      continue;
    }

    if (currentLineCount <= LARGE_FILE_LINE_LIMIT) continue;
    const allowance = Math.max(MIN_GROWTH_ALLOWANCE, Math.ceil(baseLineCount * GROWTH_ALLOWANCE_RATIO));
    if (currentLineCount > baseLineCount + allowance) {
      failures.push(
        `${relativePath} grew from ${baseLineCount} to ${currentLineCount} lines; ` +
          `the allowed change from this base is ${allowance} lines.`,
      );
    }
  }

  return failures;
};

test('large-file policy rejects new monoliths and material growth', () => {
  assert.deepEqual(
    evaluateLargeFilePolicy([
      { relativePath: 'hard.ts', baseLineCount: 4999, currentLineCount: 5001 },
      { relativePath: 'new.ts', baseLineCount: null, currentLineCount: 1501 },
      { relativePath: 'fixed-growth.ts', baseLineCount: 1000, currentLineCount: 1101 },
      { relativePath: 'ratio-growth.ts', baseLineCount: 2000, currentLineCount: 2201 },
    ]),
    [
      'hard.ts has 5001 lines; the hard limit is 5000.',
      'new.ts is a new 1501-line file; new files may not exceed 1500 lines.',
      'fixed-growth.ts grew from 1000 to 1101 lines; the allowed change from this base is 100 lines.',
      'ratio-growth.ts grew from 2000 to 2201 lines; the allowed change from this base is 200 lines.',
    ],
  );
});

test('large-file policy accepts bounded growth and shrinking files', () => {
  assert.deepEqual(
    evaluateLargeFilePolicy([
      { relativePath: 'new.ts', baseLineCount: null, currentLineCount: 1500 },
      { relativePath: 'fixed-growth.ts', baseLineCount: 1000, currentLineCount: 1100 },
      { relativePath: 'ratio-growth.ts', baseLineCount: 2000, currentLineCount: 2200 },
      { relativePath: 'shrinking.ts', baseLineCount: 3000, currentLineCount: 1200 },
    ]),
    [],
  );
});

test('a pinned new file may reach its pin but not pass it', () => {
  const pins = new Map([['pinned.ts', 1600]]);
  assert.deepEqual(
    evaluateLargeFilePolicy(
      [
        { relativePath: 'pinned.ts', baseLineCount: null, currentLineCount: 1600 },
        { relativePath: 'new.ts', baseLineCount: null, currentLineCount: 1600 },
      ],
      pins,
    ),
    ['new.ts is a new 1600-line file; new files may not exceed 1500 lines.'],
  );
  assert.deepEqual(
    evaluateLargeFilePolicy([{ relativePath: 'pinned.ts', baseLineCount: null, currentLineCount: 1601 }], pins),
    ['pinned.ts has 1601 lines; it is pinned at 1600.'],
  );
});

test('a pinned existing file may grow past its allowance to its pin, not beyond', () => {
  const pins = new Map([['pinned.ts', 1229]]);
  assert.deepEqual(
    evaluateLargeFilePolicy(
      [
        { relativePath: 'pinned.ts', baseLineCount: 1064, currentLineCount: 1229 },
        { relativePath: 'unpinned.ts', baseLineCount: 1064, currentLineCount: 1229 },
      ],
      pins,
    ),
    ['unpinned.ts grew from 1064 to 1229 lines; the allowed change from this base is 107 lines.'],
  );
  assert.deepEqual(
    evaluateLargeFilePolicy([{ relativePath: 'pinned.ts', baseLineCount: 1229, currentLineCount: 1230 }], pins),
    ['pinned.ts has 1230 lines; it is pinned at 1229.'],
  );
});

test('line counts are independent of a trailing newline', () => {
  assert.equal(countLines('first\nsecond'), 2);
  assert.equal(countLines('first\nsecond\n'), 2);
  assert.equal(countLines('first\r\nsecond\r\n'), 2);
  assert.equal(countLines(''), 0);
});

test('one batch distinguishes missing files from existing blobs and reads exact byte lengths', () => {
  const records = ['short', 'mixed', 'missing', 'last'].map((relativePath, i) => ({
    relativePath, currentLineCount: i ? 1700 : 2, baseLineCount: null,
  }));
  let calls = 0;
  readBaseLineCounts('base', records, (bin, args, { input }) => {
    calls++;
    assert.equal(bin, 'git');
    assert.deepEqual(args, ['cat-file', '--batch', '-z']);
    assert.equal(input, 'base:mixed\0base:missing\0base:last\0');
    return Buffer.from('ab blob 6\n音\r\nx\nbase:missing missing\ncd blob 2\ny\n\n');
  });
  assert.equal(calls, 1);
  assert.deepEqual(records.map(row => row.baseLineCount), [null, 2, null, 1]);
  assert.throws(() => readBaseLineCounts('base', records, () => Buffer.from('ab blob 2\nx')), /Incomplete/);
});

test('tracked production client files satisfy the base-diff large-file policy', () => {
  const baseCommit = resolveBaseCommit();
  assert.ok(baseCommit, 'A git base commit is required for the large-file policy.');

  const records = listTrackedClientProductionFiles().map((relativePath) => ({
    relativePath,
    currentLineCount: countLines(fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8')),
    baseLineCount: null,
  }));

  readBaseLineCounts(baseCommit, records);
  assert.deepEqual(evaluateLargeFilePolicy(records), []);
});

module.exports = {
  countLines,
  evaluateLargeFilePolicy,
  resolveBaseCommit,
};
