import assert from 'node:assert/strict';
import test from 'node:test';
import { wordingResults } from '../src/wording-view.mjs';

const form = (Agree, Unsure, Disagree) => ({ counts: { Agree, Unsure, Disagree } });
const compare = (...pairs) => {
  const models = pairs.map((_, i) => ({ id: `model-${i}` }));
  const byModelQuestion = Object.fromEntries(pairs.map(([canonical, reversedNormalized], i) =>
    [models[i].id, { q: { polarity: { canonical, reversedNormalized } } }]));
  return wordingResults({ questions: [{ id: 'q' }], polisReport: { byModelQuestion } }, models)[0];
};

test('reconstructs as-asked counts and separates opposing claims, indecision and repeat ties', () => {
  const yes = form(4, 0, 0);
  const no = form(0, 0, 4);
  const unsure = form(0, 4, 0);
  const tie = form(2, 0, 2);
  const row = compare([yes, no], [no, yes], [unsure, unsure], [yes, yes], [tie, tie], [unsure, yes]);
  assert.deepEqual(row.answers.map(a => a.pattern), [
    'Agrees with both', 'Rejects both', 'Unsure on both', 'Consistent stance', 'Mixed responses', 'Unsure on one',
  ]);
  assert.deepEqual(row.answers[0].reversed.counts, [4, 0, 0]);
  assert.equal(row.contradictions, 2);
  assert.equal(row.unsure, 0.25);
});

test('model weights do not depend on repeat depth; missing or invalid pairs cannot fake zero shift', () => {
  const yes = form(1, 0, 0);
  const row = compare([yes, form(0, 0, 1)], [form(40, 0, 0), form(40, 0, 0)]);
  assert.equal(row.shift, 1);
  assert.equal(row.gap, 1);
  const missing = compare([yes], [yes, form(0, 0, 0)], [yes, { ...yes, valid: 2 }]);
  assert.equal(missing.paired, 0);
  assert.equal(missing.shift, null);
  assert.equal(missing.unsure, 0);
  assert.equal(missing.contradictions, 0);
  assert.ok(missing.answers.every(a => a.pattern === 'Incomplete pair'));
});

test('any valid Unsure answer counts even with a missing or invalid opposite wording', () => {
  const unsure = form(0, 1, 0);
  const yes = form(5, 0, 0);
  for (const incomplete of [[unsure], [form(0, 0, 0), unsure], [null, unsure]]) {
    const row = compare(incomplete, [yes, yes], [null, null]);
    assert.equal(row.unsure, 0.5);
    assert.equal(row.paired, 1);
    assert.equal(row.answers[0].shift, null);
    assert.equal(compare(incomplete).unsure, 1);
  }
  assert.equal(compare([null, null]).unsure, null);
});
