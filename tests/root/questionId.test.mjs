import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import {
  createQuestionIdDerivation,
  isLockedQuestion,
  isQuestionHash,
  newQuestionId,
  usesRandomQuestionIds,
} from '../../shared/questions/questionId.mjs';
import { questionIdFixtures } from '../helpers/questionIdFixtures.mjs';

const {
  generateQuestionId,
  questionIdMatchesContent,
  questionContentHash,
  questionIdFor,
  withQuestionContentHash,
  questionKeepsItsContent,
} = createQuestionIdDerivation(ethers);
const RANDOM = { questionIds: 'random' };
const contentOf = ([type, prompt, options, singleSelect, voiceCredits]) => ({ type, prompt, options, singleSelect, voiceCredits });

const multichoice = (prompt, options = [], singleSelect = false) => ({ type: 'multichoice', prompt, options, singleSelect });
const idOf = ({ type, prompt, options, singleSelect, voiceCredits }) =>
  generateQuestionId(type, prompt, options, singleSelect, voiceCredits);

test('ids already published for unambiguous questions stay byte-identical', () => {
  assert.equal(
    generateQuestionId('multichoice', 'Prompt', ['Yes', 'No'], true),
    '0x0f92b29cb2e34be67fb3a3fae835fefff1cf7d48ab2bf5af4d5dda977132a8f2',
  );
  assert.equal(generateQuestionId('binary', 'Ban cars downtown'), '0x6484b09fd2200e3712dbdb5f8cc6a16d12fa8c1c2637002df0c9648fc1e7848e');
  assert.equal(
    generateQuestionId('quadratic', 'Fund', ['A', 'B'], false, 50),
    '0x93a98cf5d1a2a25cf07fd4c65ad8189654ec8fbd83cb86cd96f328aaf5c1802e',
  );
});

test('every parity fixture hashes its pinned preimage', () => {
  for (const { args, preimage } of questionIdFixtures) {
    assert.equal(generateQuestionId(...args), ethers.utils.id(preimage), preimage);
  }
});

test('multichoice questions the legacy text conflated get distinct ids', () => {
  const conflated = [
    // A delimiter inside an option.
    [multichoice('Pick', ['A,B', 'C']), multichoice('Pick', ['A', 'B,C']), 'multichoice:pick:a,b,c'],
    // A lone "single" option read as the single-select suffix.
    [multichoice('Pick', ['single']), multichoice('Pick', [], true), 'multichoice:pick:single'],
    [multichoice('Pick:b', ['single']), multichoice('Pick', ['b'], true), 'multichoice:pick:b:single'],
    // No options under a prompt holding ":", or an option under a shorter prompt.
    [multichoice('Pick:a'), multichoice('Pick', ['a']), 'multichoice:pick:a'],
  ];
  for (const [left, right, legacyText] of conflated) {
    const legacyId = ethers.utils.id(legacyText);
    assert.ok(questionIdMatchesContent(legacyId, left) && questionIdMatchesContent(legacyId, right), legacyText);
    assert.notEqual(idOf(left), idOf(right), legacyText);
  }
});

test('delimiters, blanks and order inside options stay significant', () => {
  // Each pair shared one legacy text; the delimiter-free side keeps it.
  const budget = idOf(multichoice('Which budget?', ['$1,000', '$2,000']));
  const resplit = idOf(multichoice('Which budget?', ['$1', '000', '$2', '000']));
  assert.notEqual(budget, resplit);
  assert.equal(resplit, ethers.utils.id('multichoice:which budget?:$1,000,$2,000'));
  assert.notEqual(idOf(multichoice('Pick', [',', ','])), idOf(multichoice('Pick', [',,,'])));
  assert.notEqual(idOf(multichoice('Pick', ['a:b'])), idOf(multichoice('Pick:a', ['b'])));
  assert.equal(idOf(multichoice('Pick:a', ['b'])), ethers.utils.id('multichoice:pick:a:b'));
  assert.notEqual(idOf(multichoice('Pick', ['b:single'])), idOf(multichoice('Pick', ['b'], true)));

  // Blank options never counted.
  assert.equal(idOf(multichoice('Pick', ['A', ' ', '', 'B'])), idOf(multichoice('Pick', ['A', 'B'])));
  assert.equal(idOf(multichoice('Pick', ['', '  '])), idOf(multichoice('Pick')));
  assert.equal(idOf(multichoice('Pick', [' A,B ', ''])), idOf(multichoice('pick', ['a,b'])));

  assert.notEqual(idOf(multichoice('Pick', ['A,B', 'C'])), idOf(multichoice('Pick', ['C', 'A,B'])));
  assert.notEqual(idOf(multichoice('Pick', ['A', 'B'])), idOf(multichoice('Pick', ['B', 'A'])));
});

test('v2 ids are NFC-normalized; legacy ids stay as published', () => {
  const composed = ['Café', ['été, hiver', 'Printemps']];
  const decomposed = ['Café', ['été, hiver', 'Printemps']];
  assert.equal(idOf(multichoice(...composed)), idOf(multichoice(...decomposed)));
  assert.notEqual(
    generateQuestionId('binary', composed[0]),
    generateQuestionId('binary', decomposed[0]),
    'legacy text was never normalized, so its ids cannot change',
  );
});

test('every question-defining field changes the id', () => {
  const base = multichoice('Pick', ['A,B', 'C']);
  const multichoiceIds = [
    base,
    { ...base, prompt: 'Pick again' },
    { ...base, options: ['A,B', 'D'] },
    { ...base, singleSelect: true },
    { ...base, type: 'quadratic' },
  ].map(idOf);
  assert.equal(new Set(multichoiceIds).size, multichoiceIds.length);
  // Voice credits only define quadratic questions.
  assert.equal(idOf({ ...base, voiceCredits: 5 }), idOf(base));
  assert.notEqual(generateQuestionId('quadratic', 'Fund', ['A', 'B'], false, 5), generateQuestionId('quadratic', 'Fund', ['A', 'B']));
});

test('an ambiguous question matches its published legacy id and its v2 id, nothing else', () => {
  const budget = multichoice('Which budget?', ['$1,000', '$2,000']);
  const publishedLegacyId = '0xe5e81c3ffebf1f12d1e006ec43d94740c2f0d5ac726767a05b58ef168e02f344';
  const currentId = idOf(budget);
  assert.notEqual(currentId, publishedLegacyId);
  assert.equal(questionIdMatchesContent(publishedLegacyId, budget), true);
  assert.equal(questionIdMatchesContent(currentId, budget), true);
  assert.equal(questionIdMatchesContent(`0x${currentId.slice(2).toUpperCase()}`, budget), true);

  assert.equal(questionIdMatchesContent(currentId, { ...budget, options: ['$1,000'] }), false);
  assert.equal(questionIdMatchesContent(currentId, { ...budget, singleSelect: true }), false);
  assert.equal(questionIdMatchesContent(undefined, budget), false);
  // The v2 encoding is multichoice-only: it carries no voice credits.
  const quadratic = { type: 'quadratic', prompt: 'Fund', options: ['A', 'B'], voiceCredits: 50 };
  assert.equal(questionIdMatchesContent(idOf(quadratic), quadratic), true);
  const v2Shaped = ethers.utils.id(JSON.stringify(['ce-question-id', 2, 'quadratic', 'fund', ['a', 'b'], false]));
  assert.equal(questionIdMatchesContent(v2Shaped, quadratic), false);
});

test('a new random id is 32 bytes from the cryptographic source it is given', () => {
  let asked = 0;
  const source = {
    getRandomValues(bytes) {
      asked += bytes.length;
      return bytes.fill(0xab);
    },
  };
  assert.equal(newQuestionId(source), `0x${'ab'.repeat(32)}`);
  assert.equal(asked, 32);
  const made = newQuestionId();
  assert.ok(isQuestionHash(made), made);
  assert.notEqual(made, newQuestionId());
  assert.throws(() => newQuestionId({}), /Secure randomness/);
  assert.throws(() => newQuestionId(null), /Secure randomness/);
});

test('only the exact setting gives a session random ids', () => {
  assert.equal(usesRandomQuestionIds(RANDOM), true);
  for (const config of [undefined, null, {}, { questionIds: 'Random' }, { questionIds: true }, { questionIds: 'derived' }]) {
    assert.equal(usesRandomQuestionIds(config), false);
  }
});

test('the content hash is the derived id, for every parity fixture', () => {
  for (const { args, preimage } of questionIdFixtures) {
    assert.equal(questionContentHash(contentOf(args)), generateQuestionId(...args), preimage);
    assert.equal(questionContentHash(contentOf(args)), ethers.utils.id(preimage), preimage);
  }
  // Stored spellings: a single-select flag under its older name, credits as text.
  assert.equal(
    questionContentHash({ type: 'multichoice', prompt: 'Pick', options: ['a', 'b'], oneSelectionOnly: true }),
    generateQuestionId('multichoice', 'Pick', ['a', 'b'], true),
  );
  assert.equal(
    questionContentHash({ type: 'quadratic', prompt: 'Fund', options: ['A', 'B'], voiceCredits: '50' }),
    generateQuestionId('quadratic', 'Fund', ['A', 'B'], false, 50),
  );
});

test('a session without the setting gets byte-identical ids, whatever id a draft holds', () => {
  for (const { args, preimage } of questionIdFixtures) {
    for (const config of [undefined, {}, { questionIds: 'derived' }]) {
      assert.equal(questionIdFor(config, contentOf(args)), ethers.utils.id(preimage), preimage);
      assert.equal(questionIdFor(config, { ...contentOf(args), id: `0x${'1'.repeat(64)}` }), ethers.utils.id(preimage), preimage);
    }
  }
});

test('a session with random ids makes a draft one id and keeps it through edits', () => {
  const draft = { type: 'binary', prompt: 'Ban cars downtown' };
  const id = questionIdFor(RANDOM, draft);
  assert.ok(isQuestionHash(id));
  assert.notEqual(id, generateQuestionId('binary', 'Ban cars downtown'));
  assert.notEqual(id, questionIdFor(RANDOM, draft));
  assert.equal(questionIdFor(RANDOM, { ...draft, id, prompt: 'Ban all cars downtown' }), id);
  assert.equal(questionIdFor(RANDOM, { ...draft, id: id.toUpperCase().replace('0X', '0x'), type: 'rating' }), id);
  // Anything that is not an id of the stored shape is replaced.
  for (const held of ['', 'q-1', `0x${'1'.repeat(63)}`, 7]) assert.notEqual(questionIdFor(RANDOM, { ...draft, id: held }), held);
});

test('a readable question of a random-id session stores its content hash; a locked one never does', () => {
  const plain = { id: `0x${'2'.repeat(64)}`, type: 'binary', prompt: 'Ban cars downtown' };
  assert.deepEqual(withQuestionContentHash(RANDOM, plain), { ...plain, contentHash: generateQuestionId('binary', 'Ban cars downtown') });
  // A stale hash is replaced, never trusted.
  assert.equal(withQuestionContentHash(RANDOM, { ...plain, contentHash: '0xold' }).contentHash, generateQuestionId('binary', 'Ban cars downtown'));
  for (const locked of [
    { ...plain, promptEncrypted: true },
    { ...plain, encryption: { mode: 'lit' } },
    { ...plain, prompt: ' [encrypted] ' },
  ]) {
    assert.equal(isLockedQuestion(locked), true);
    assert.equal('contentHash' in withQuestionContentHash(RANDOM, { ...locked, contentHash: `0x${'3'.repeat(64)}` }), false);
  }
  assert.equal(isLockedQuestion(plain), false);
  // A session with derived ids stores none, as before.
  assert.deepEqual(withQuestionContentHash({}, plain), plain);
  assert.deepEqual(withQuestionContentHash(undefined, { ...plain, contentHash: `0x${'3'.repeat(64)}` }), plain);
});

test('a rewrite is caught under both kinds of id', () => {
  const content = { type: 'binary', prompt: 'Ban cars downtown' };
  const derivedId = generateQuestionId('binary', 'Ban cars downtown');
  const randomId = `0x${'4'.repeat(64)}`;
  // Derived: the id is the check, in any session.
  assert.equal(questionKeepsItsContent({}, derivedId, content), true);
  assert.equal(questionKeepsItsContent({}, derivedId, { ...content, prompt: 'Ban bikes downtown' }), false);
  assert.equal(questionKeepsItsContent(RANDOM, derivedId, content), true);
  // Random: the stored hash of the first wording is.
  const stored = { ...content, contentHash: derivedId };
  assert.equal(questionKeepsItsContent(RANDOM, randomId, stored), true);
  assert.equal(questionKeepsItsContent(RANDOM, randomId, { ...stored, prompt: 'ban cars downtown ' }), true);
  assert.equal(questionKeepsItsContent(RANDOM, randomId, { ...stored, prompt: 'Ban bikes downtown' }), false);
  // A random id with no hash cannot be shown to match.
  assert.equal(questionKeepsItsContent(RANDOM, randomId, content), false);
  // A session with derived ids never trusts a hash a payload carries.
  assert.equal(questionKeepsItsContent({}, randomId, stored), false);
  // Locked wording is unknown under either kind.
  assert.equal(questionKeepsItsContent(RANDOM, randomId, { ...stored, promptEncrypted: true }), null);
  assert.equal(questionKeepsItsContent({}, derivedId, { ...content, prompt: '[encrypted]' }), null);
});
