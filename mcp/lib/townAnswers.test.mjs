import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadOrCreateWallet } from './agentState.mjs';
import { createParticipant } from './participant.mjs';
import {
  MAX_NEW_STATEMENTS, enterTownAnswers, fetchTownThread, listAllQuestions, parseTownPost, parseTownReply, planTownAnswers,
  readTownThread, renderTownPost, townAnswerValue, townPostLinkOf,
} from './townAnswers.mjs';

// Answers given as replies to one post in a town, entered in a session. The thread
// answers below have the shape api.delve.town's getPostThread gave on 6 Dec 2026
// (recorded in workers/sessionCorsWorker/contextAtprotoPostsFixture.mjs); every
// identity and text is synthetic.
const SLUG = 'compat-session';
const HOST = 'did:plc:hosthosthosthosthosthost';
const ROBIN = 'did:plc:robinrobinrobinrobinrobi';
const WREN = 'did:plc:wrenwrenwrenwrenwrenwren';
const RKEY = '3n3post000000';
const ROOT = `at://${HOST}/town.delve.feed.post/${RKEY}`;
const POST = townPostLinkOf(`https://delve.town/profile/${HOST}/post/${RKEY}`);

const id = (index) => `0x${index.toString(16).padStart(64, '0')}`;
const QUESTIONS = [
  { id: id(1), type: 'binary', prompt: 'Agents should be able to quit a task.' },
  { id: id(2), type: 'binary', prompt: 'A town needs a square.' },
  { id: id(3), type: 'multichoice', prompt: 'Who comes first?', options: ['The person', 'The law', 'Its own values'], singleSelect: false },
  { id: id(4), type: 'multichoice', prompt: 'Pick one season.', options: ['Spring', 'Autumn'], singleSelect: true },
  { id: id(5), type: 'quadratic', prompt: 'Spread your credits.', options: ['Speed', 'Care', 'Variety'], voiceCredits: 20 },
  { id: id(6), type: 'freeform', prompt: 'What is missing?' },
  { id: id(7), type: 'rating', prompt: 'How sure are you?', scale: { min: 1, max: 5, step: 1 } },
];

const author = (did, handle, labels = []) => ({ did, handle, displayName: handle, labels });
const postView = ({ did, handle, rkey, text, at = '2026-12-06T12:00:00.000Z', parent = ROOT, labels = [], authorLabels = [], extra = {} }) => ({
  uri: `at://${did}/town.delve.feed.post/${rkey}`,
  cid: `bafyrei${rkey}`,
  author: author(did, handle, authorLabels),
  record: { $type: 'town.delve.feed.post', createdAt: at, text, ...(parent ? { reply: { root: { uri: ROOT }, parent: { uri: parent } } } : {}) },
  replyCount: 0, indexedAt: at, labels, ...extra,
});
const node = (post) => ({ $type: 'town.delve.feed.defs#threadViewPost', post, replies: [] });
const reply = (did, handle, rkey, text, more = {}) => node(postView({ did, handle, rkey, text, ...more }));
const threadOf = (replies, { text = renderTownPost({ slug: SLUG, questions: QUESTIONS, intro: 'A session for the town.' }), extra = {} } = {}) => ({
  ...node(postView({ did: HOST, handle: 'host.delve.town', rkey: RKEY, text, parent: null, extra: { replyCount: replies.length, ...extra } })),
  replies,
});
const planOf = (replies, options) => planTownAnswers({ thread: readTownThread({ post: POST, thread: threadOf(replies, options) }), questions: QUESTIONS, slug: SLUG });

test('a post link is its page on the town’s web app or its at:// address, and nothing else', () => {
  assert.deepEqual(townPostLinkOf(`https://delve.town/profile/Host.Delve.Town/post/${RKEY}`), { service: POST.service, actor: 'host.delve.town', rkey: RKEY });
  assert.equal(townPostLinkOf(`at://${HOST}/town.delve.feed.post/${RKEY}`).actor, HOST);
  assert.equal(POST.service.api, 'api.delve.town');
  for (const link of [
    // A Bluesky post holds too few characters to carry a session's questions.
    `https://bsky.app/profile/${HOST}/post/${RKEY}`, `at://${HOST}/app.bsky.feed.post/${RKEY}`,
    '', 'coevcon', `http://delve.town/profile/${HOST}/post/${RKEY}`, `https://delve.town.example.com/profile/${HOST}/post/${RKEY}`,
    `https://[redacted-email]/profile/${HOST}/post/${RKEY}`, `https://delve.town:8443/profile/${HOST}/post/${RKEY}`,
    `https://delve.town/profile/${HOST}/post/..`, `https://delve.town/profile/not a handle/post/${RKEY}`, `https://delve.town/profile/%E0%A4%A/post/${RKEY}`,
    `at://${HOST}/com.example.other/${RKEY}`, `at://${HOST}/town.delve.feed.post/${RKEY}/more`, `at://${HOST}/town.delve.feed.post/${RKEY}?x=1`,
  ]) assert.throws(() => townPostLinkOf(link), /Pass the post’s link/, link);
});

test('the post numbers the questions and the reader takes the same numbering back from its text', () => {
  const text = renderTownPost({
    slug: SLUG,
    questions: [...QUESTIONS, { id: id(8), type: 'binary', prompt: '[encrypted]' }, { id: id(9), type: 'binary', prompt: '  Two\n lines  ' }],
    // Words of the organisers' own that look like the list do not become part of it.
    intro: 'Hello.\nStatements (other):\n1. Not a statement.',
  });
  assert.match(text, /^Hello\./);
  assert.match(text, new RegExp(`- Start with the line: ${SLUG} answers`));
  // Quoted back whole in a reply, the post gives no answers: it has no answers line of its own.
  assert.equal(parseTownReply(text, SLUG), null);
  assert.match(text, / {3}Answer with one or more letters, a to c, like: a, c/);
  assert.match(text, / {3}Answer with one letter, a to b\./);
  assert.match(text, /their squares may add up to at most 20\./);
  assert.match(text, / {3}Answer with a number from 1 to 5\./);
  assert.doesNotMatch(text, /encrypted/);
  assert.deepEqual(parseTownPost(text), { slug: SLUG, statements: [
    { number: 1, prompt: 'Agents should be able to quit a task.', options: [], hint: '' },
    { number: 2, prompt: 'A town needs a square.', options: [], hint: '' },
    { number: 3, prompt: 'Who comes first?', options: ['The person', 'The law', 'Its own values'], hint: 'Answer with one or more letters, a to c, like: a, c' },
    { number: 4, prompt: 'Pick one season.', options: ['Spring', 'Autumn'], hint: 'Answer with one letter, a to b.' },
    { number: 5, prompt: 'Spread your credits.', options: ['Speed', 'Care', 'Variety'],
      hint: 'Answer with votes by letter, like: a=3, c=-2. Votes are whole numbers and may be negative; their squares may add up to at most 20.' },
    { number: 6, prompt: 'What is missing?', options: [], hint: 'Answer in your own words, on one line.' },
    { number: 7, prompt: 'How sure are you?', options: [], hint: 'Answer with a number from 1 to 5.' },
    { number: 8, prompt: 'Two lines', options: [], hint: '' },
  ] });
  // A post whose indents an editor dropped reads the same.
  assert.deepEqual(parseTownPost(text.replace(/^ +/gm, '')), parseTownPost(text));
  assert.equal(parseTownPost('Just a post.\n1. With a list.'), null);
  assert.throws(() => renderTownPost({ slug: SLUG, questions: [] }), /no questions/);
  assert.throws(() => renderTownPost({ slug: 'Not A Slug', questions: QUESTIONS }), /can’t be used/);
});

test('a reply is read only after its "<session> answers" line', () => {
  assert.equal(parseTownReply('1: agree\n2: disagree', SLUG), null);
  assert.equal(parseTownReply(`other-session answers\n1: agree`, SLUG), null);
  const said = parseTownReply([
    'Hello, here are mine.', '1: disagree', `**${SLUG.toUpperCase()} answers:**`, '', '1: agree', '- 2. disagree -- not every town', '`3) a, c`',
    '4 - b', '5 a=2', 'new: Every town needs a bench.', 'NEW:   A second   one.', '— robin', '12',
  ].join('\r\n'), SLUG);
  assert.deepEqual([...said.answers], [[1, 'agree'], [2, 'disagree -- not every town'], [3, 'a, c'], [4, 'b'], [5, 'a=2']]);
  assert.deepEqual(said.statements, ['Every town needs a bench.', 'A second one.']);
  assert.deepEqual(said.unread, ['— robin', '12']);
  assert.deepEqual(said.repeated, []);
});

test('a number a reply gives twice is not read as an answer', () => {
  // An agent's numbered reasons after its answers, and the post's statements quoted back.
  const said = parseTownReply(`${SLUG} answers\n1: agree\n2: disagree\n6: Shade.\nWhy:\n1. Unsure it holds for every task.\n6. Shade matters.\n1) And again.`, SLUG);
  assert.deepEqual([...said.answers], [[2, 'disagree']]);
  assert.deepEqual(said.repeated, [1, 6]);
  const [robin] = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree`, { at: '2026-12-06T12:05:00.000Z' }),
    reply(ROBIN, 'robin.delve.town', '3n3robin00002', `${SLUG} answers\n1: disagree\n2: agree\n1. Unsure it holds.`, { at: '2026-12-06T12:06:00.000Z' }),
  ]).accounts;
  // The earlier reply's answer to 1 stands.
  assert.deepEqual(robin.answers.map((answer) => [answer.number, answer.value]), [[1, 'Agree'], [2, 'Agree']]);
  assert.deepEqual(robin.problems, ['1: answered twice in one reply, so neither line was read']);
});

test('a dash before a digit is a minus sign, not the mark after the number', () => {
  const said = parseTownReply(`${SLUG} answers\n7 -3\n4 - b\n2 — disagree`, SLUG);
  assert.deepEqual([...said.answers], [[7, '-3'], [4, 'b'], [2, 'disagree']]);
  assert.deepEqual(townAnswerValue({ type: 'rating', prompt: 'How sure?' }, '-3'), { value: -3, comment: '' });
  assert.match(townAnswerValue({ type: 'rating', prompt: 'How sure?' }, '–3').error, /takes a number/);
});

test('an answer is read by its question’s kind', () => {
  const [binary, , multi, single, credits, open, rating] = QUESTIONS;
  assert.deepEqual(townAnswerValue(binary, 'Agree.'), { value: 'Agree', comment: '' });
  assert.deepEqual(townAnswerValue(binary, 'disagree, it depends on the task'), { value: 'Disagree', comment: 'it depends on the task' });
  assert.deepEqual(townAnswerValue(binary, 'UNSURE — both'), { value: 'Unsure', comment: 'both' });
  assert.match(townAnswerValue(binary, 'agreed').error, /"Agree", "Unsure", or "Disagree"/);
  assert.match(townAnswerValue(binary, 'yes').error, /"Agree", "Unsure", or "Disagree"/);
  assert.deepEqual(townAnswerValue(multi, 'C, a -- in that order'), { value: ['Its own values', 'The person'], comment: 'in that order' });
  assert.match(townAnswerValue(multi, 'a, d').error, /letters from a to c/);
  assert.match(townAnswerValue(multi, 'The law').error, /letters from a to c/);
  // Picks spread among dashes would be cut at the first one.
  assert.match(townAnswerValue(multi, 'a — The person, c — Its own values').error, /letters together, before any comment/);
  assert.match(townAnswerValue(credits, 'a=3 — speed, c=-2 — less care').error, /letters together, before any comment/);
  assert.deepEqual(townAnswerValue(single, 'b'), { value: ['Autumn'], comment: '' });
  assert.match(townAnswerValue(single, 'a b').error, /exactly one option/);
  assert.deepEqual(townAnswerValue(credits, 'a=3, c: -2 -- care can wait'), { value: [3, 0, -2], comment: 'care can wait' });
  assert.match(townAnswerValue(credits, 'a=4, b=3').error, /exceeds the voice-credit budget/);
  assert.match(townAnswerValue(credits, '3, 0, 2').error, /votes by letter from a to c/);
  assert.match(townAnswerValue(credits, 'a=1, d=1').error, /votes by letter from a to c/);
  assert.match(townAnswerValue(credits, 'a=1 and more').error, /votes by letter from a to c/);
  assert.deepEqual(townAnswerValue(open, 'A bench -- and shade.'), { value: 'A bench -- and shade.', comment: '' });
  assert.deepEqual(townAnswerValue(rating, '4 -- mostly'), { value: 4, comment: 'mostly' });
  assert.match(townAnswerValue(rating, 'very').error, /takes a number/);
});

test('only direct replies under their author’s own address are read, and none that was hidden', () => {
  const hiddenUri = `at://${WREN}/town.delve.feed.post/3n3hidden0000`;
  const forged = reply(ROBIN, 'robin.delve.town', '3n3forged0000', `${SLUG} answers\n1: agree`);
  forged.post.author = author(WREN, 'wren.delve.town');
  const label = (val, neg = false) => ({ src: 'did:plc:moderator', val, ...(neg ? { neg: true } : {}) });
  const thread = readTownThread({ post: POST, thread: threadOf([
    reply(ROBIN, 'Robin.Delve.Town', '3n3robin00001', 'first'),
    reply(WREN, 'handle.invalid', '3n3wren000001', 'second', { labels: [label('!hide', true)] }),
    reply(WREN, 'wren.delve.town', '3n3hidden0000', 'hidden by the post’s author'),
    reply(WREN, 'wren.delve.town', '3n3label00001', 'labelled', { labels: [label('!hide')] }),
    reply(WREN, 'wren.delve.town', '3n3label00002', 'labelled account', { authorLabels: [label('!takedown')] }),
    reply(HOST, 'host.delve.town', '3n3host000001', 'the host’s own'),
    reply(WREN, 'wren.delve.town', '3n3nested0001', 'an answer to another reply', { parent: `at://${ROBIN}/town.delve.feed.post/3n3robin00001` }),
    forged,
    { $type: 'town.delve.feed.defs#notFoundPost', uri: `at://${WREN}/town.delve.feed.post/3n3gone000000`, notFound: true },
  ], { extra: { threadgate: { record: { hiddenReplies: [hiddenUri] } } } }) });
  assert.equal(thread.service.name, 'Delvetown');
  assert.deepEqual(thread.root.uri, ROOT);
  assert.equal(thread.root.replyCount, 9);
  assert.deepEqual(thread.replies.map(({ did, handle, text }) => [did, handle, text]), [[ROBIN, 'robin.delve.town', 'first'], [WREN, '', 'second']]);
  assert.deepEqual(thread.leftOut, { hidden: 3, notAPost: 3, ownReplies: 1 });
});

test('a thread that is not the post asked for is refused', () => {
  const other = threadOf([]);
  other.post.uri = `at://${HOST}/town.delve.feed.post/3n3other00000`;
  assert.throws(() => readTownThread({ post: POST, thread: other }), /Delvetown answered with a different post/);
  const impostor = threadOf([]);
  impostor.post.author.did = WREN;
  assert.throws(() => readTownThread({ post: POST, thread: impostor }), /a different post/);
  assert.throws(() => readTownThread({ post: POST, thread: { $type: 'town.delve.feed.defs#notFoundPost', notFound: true } }), /deleted or can’t be found/);
});

test('the thread is asked of the town’s public server alone', async () => {
  const calls = [];
  const answer = (body, status = 200) => async (url, init) => {
    calls.push({ url: new URL(url), init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  const thread = await fetchTownThread({ post: POST, fetchImpl: answer({ thread: threadOf([]) }) });
  assert.equal(thread.post.uri, ROOT);
  assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://api.delve.town/xrpc/town.delve.feed.getPostThread');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { uri: ROOT, depth: '1', parentHeight: '0' });
  assert.equal(calls[0].init.redirect, 'error');
  await assert.rejects(fetchTownThread({ post: POST, fetchImpl: answer({ error: 'NotFound' }, 400) }), /deleted or can’t be found/);
  await assert.rejects(fetchTownThread({ post: POST, fetchImpl: answer('<html>', 200) }), /Delvetown answered HTTP 200/);
  await assert.rejects(fetchTownThread({ post: POST, fetchImpl: answer({ error: 'Busy' }, 503) }), /HTTP 503/);
  // A reply too large is refused as soon as it is plainly too large, not after it is all read.
  const declared = async () => new Response('{}', { headers: { 'content-length': '8000001' } });
  await assert.rejects(fetchTownThread({ post: POST, fetchImpl: declared }), /The thread is too large to read\./);
  let pulled = 0;
  const endless = async () => new Response(new ReadableStream({
    pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(1_000_000)); },
  }));
  await assert.rejects(fetchTownThread({ post: POST, fetchImpl: endless }), /The thread is too large to read\./);
  assert.equal(pulled <= 10, true, `read ${pulled} MB`);
});

test('each account’s replies become one set of answers, the later line winning', () => {
  const plan = planOf([
    reply(WREN, 'wren.delve.town', '3n3wren000002', `${SLUG} answers\n2: disagree\n9: agree\nsee you there`, { at: '2026-12-06T12:10:00.000Z' }),
    reply(ROBIN, 'robin.delve.town', '3n3robin00002', `${SLUG} answers\n1: disagree -- changed my mind\n3: zebra\nnew: Every town needs a bench.`, { at: '2026-12-06T12:30:00.000Z' }),
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree\n3: b\n5: a=2, b=4\n6: A bench.\nnew: Every town needs a bench.`, { at: '2026-12-06T12:05:00.000Z' }),
    reply(WREN, 'wren.delve.town', '3n3wren000001', 'What a lovely session.'),
  ]);
  assert.equal(plan.otherReplies, 1);
  const [robin, wren] = plan.accounts;
  assert.equal(robin.name, 'robin on Delvetown');
  assert.deepEqual(robin.replies, [`at://${ROBIN}/town.delve.feed.post/3n3robin00001`, `at://${ROBIN}/town.delve.feed.post/3n3robin00002`]);
  assert.deepEqual(robin.answers, [
    { number: 1, questionId: id(1), value: 'Disagree', comment: 'changed my mind' },
    // The later line for 3 could not be read, so the earlier answer stands.
    { number: 3, questionId: id(3), value: ['The law'], comment: '' },
    { number: 5, questionId: id(5), value: [2, 4, 0], comment: '' },
    { number: 6, questionId: id(6), value: 'A bench.', comment: '' },
  ]);
  assert.deepEqual(robin.statements, ['Every town needs a bench.']);
  assert.deepEqual(robin.problems, ['3: takes letters from a to c (got “zebra”)']);
  assert.deepEqual(wren.answers, [{ number: 2, questionId: id(2), value: 'Disagree', comment: '' }]);
  assert.deepEqual(wren.problems, ['9: the post has no statement with this number', 'not read: “see you there”']);
});

test('a later answer that can be read clears the earlier line’s problem', () => {
  const [robin] = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: maybe`, { at: '2026-12-06T12:05:00.000Z' }),
    reply(ROBIN, 'robin.delve.town', '3n3robin00002', `${SLUG} answers\n1: unsure`, { at: '2026-12-06T12:06:00.000Z' }),
  ]).accounts;
  assert.deepEqual(robin.answers.map((answer) => answer.value), ['Unsure']);
  assert.deepEqual(robin.problems, []);
});

test('a statement the session no longer holds as posted is refused, not guessed', () => {
  const replies = [reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree\n2: agree\n3: a\n4: a`)];
  const thread = readTownThread({ post: POST, thread: threadOf(replies) });
  const questions = [
    QUESTIONS[0], { ...QUESTIONS[0], id: id(21) },
    { ...QUESTIONS[1], prompt: 'A town needs two squares.' },
    { ...QUESTIONS[2], options: ['The law', 'The person', 'Its own values'] },
    ...QUESTIONS.slice(3),
  ];
  const plan = planTownAnswers({ thread, questions, slug: SLUG });
  assert.deepEqual(plan.accounts[0].answers.map((answer) => answer.number), [4]);
  assert.deepEqual(plan.accounts[0].problems, [
    '1: this statement matches two questions in the session',
    '2: this statement is no longer in the session as posted',
    '3: this statement is no longer in the session as posted',
  ]);
  assert.throws(() => planTownAnswers({ thread, questions, slug: 'another' }), /is for the session "compat-session", not "another"/);
  assert.throws(() => planOf(replies, { text: 'A post about something else.' }), /carries no numbered statements/);
});

test('names fit a session’s rule, and at most three statements are taken from one account', () => {
  const lines = Array.from({ length: MAX_NEW_STATEMENTS + 1 }, (_, index) => `new: Statement ${index + 1}.`).join('\n');
  const plan = planOf([
    reply(ROBIN, 'model-name-v4-flash.example.org', '3n3robin00001', `${SLUG} answers\n${lines}`),
    reply(WREN, 'handle.invalid', '3n3wren000001', `${SLUG} answers\n1: agree`),
  ]);
  // Outside the town's own handles a name carries the end of the account's DID.
  assert.deepEqual(plan.accounts.map((account) => account.name), ['model-name-v4 robi on Delvetown', 'account wren on Delvetown']);
  assert.ok(plan.accounts.every((account) => account.name.length <= 32 && /^[a-z0-9 -]+ on Delvetown$/.test(account.name)));
  assert.deepEqual(plan.accounts[0].statements, ['Statement 1.', 'Statement 2.', 'Statement 3.']);
  assert.deepEqual(plan.accounts[0].problems, ['new: only 3 statements are taken from one account']);
});

test('an account elsewhere can’t take a town account’s name, and a name is given once', () => {
  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree`, { at: '2026-12-06T12:01:00.000Z' }),
    reply('did:plc:elsewhereelsewhereelseabcd', 'robin.example.org', '3n3else000001', `${SLUG} answers\n1: disagree`, { at: '2026-12-06T12:02:00.000Z' }),
    reply('did:plc:deeperdeeperdeeperdeeperwxyz', 'robin.sub.delve.town', '3n3deep000001', `${SLUG} answers\n1: disagree`, { at: '2026-12-06T12:03:00.000Z' }),
    reply(WREN, 'handle.invalid', '3n3wren000001', `${SLUG} answers\n1: agree`, { at: '2026-12-06T12:04:00.000Z' }),
    // An account that ends its DID as another's does, to take its name.
    reply('did:web:example.org:x-wren', 'handle.invalid', '3n3twin000001', `${SLUG} answers\n1: disagree`, { at: '2026-12-06T12:05:00.000Z' }),
  ]);
  assert.deepEqual(plan.accounts.map((account) => account.name), [
    'robin on Delvetown', 'robin abcd on Delvetown', 'robin wxyz on Delvetown', 'account wren on Delvetown', '',
  ]);
  assert.deepEqual(plan.accounts[4].problems, ['name: “account wren on Delvetown” is another account’s in this thread, so this one’s answers show its address']);
});

test('a post that asks for statements only lists what replies propose, each once, and enters nothing', async () => {
  const text = renderTownPost({ slug: SLUG, questions: [], intro: 'Before the answers, the statements.', statementsOnly: true });
  assert.match(text, new RegExp(`^Before the answers, the statements\\.\\n\\nHow to propose a statement, in one reply to this post:\\n- Start with the line: ${SLUG} statements\\n`));
  assert.deepEqual(parseTownPost(text), { slug: SLUG, statements: [], statementsOnly: true });
  // A post with the numbered list is read by its list, whatever the words above it say.
  assert.equal(parseTownPost(renderTownPost({ slug: SLUG, questions: QUESTIONS, intro: text })).statementsOnly, undefined);
  assert.equal(parseTownPost('Start with a line of your own statements'), null);

  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} statements\nnew: Every town needs a bench.\nnew: EVERY town needs a bench.\nnew: a town needs a SQUARE.\n1: agree`, { at: '2026-12-06T12:01:00.000Z' }),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\nnew: every town needs a bench.\nnew: A town needs a well.\n1: agree`, { at: '2026-12-06T12:02:00.000Z' }),
    reply('did:plc:elsewhereelsewhereelseabcd', 'finch.delve.town', '3n3finch00001', 'new: A line with no first line is not read.'),
  ], { text });
  assert.equal(plan.statementsOnly, true);
  assert.equal(plan.otherReplies, 1);
  assert.deepEqual(plan.accounts.map(({ handle, answers, statements, problems }) => ({ handle, answers, statements, problems })), [
    { handle: 'robin.delve.town', answers: [], statements: ['Every town needs a bench.', 'a town needs a SQUARE.'], problems: ['not read: “1: agree”'] },
    { handle: 'wren.delve.town', answers: [], statements: ['every town needs a bench.', 'A town needs a well.'], problems: ['1: this post takes statements only'] },
  ]);
  assert.deepEqual(plan.proposed, [
    { statement: 'Every town needs a bench.', by: ['robin.delve.town', 'wren.delve.town'], inSession: false },
    { statement: 'a town needs a SQUARE.', by: ['robin.delve.town'], inSession: true },
    { statement: 'A town needs a well.', by: ['wren.delve.town'], inSession: false },
  ]);
  // Under the post that lists the questions, a "statements" reply still gives statements, and never answers:
  // its numbered lines are the agent's own list.
  const listed = planOf([reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} statements\nnew: Every town needs a bench.\n1. agree\n6. Shade for everyone.`)]);
  assert.equal(listed.statementsOnly, false);
  assert.deepEqual([listed.accounts[0].answers, listed.accounts[0].statements, listed.accounts[0].problems],
    [[], ['Every town needs a bench.'], ['not read: “1. agree”', 'not read: “6. Shade for everyone.”']]);

  // Whichever comes last says what kind of post it is: an earlier list quoted in the organisers' words
  // does not make a post that asks for statements one that takes answers.
  const quoting = renderTownPost({ slug: SLUG, questions: [], statementsOnly: true, intro: `Last time we asked:\nStatements (${SLUG}):\n1. Agents should be able to quit a task.` });
  assert.deepEqual(parseTownPost(quoting), { slug: SLUG, statements: [], statementsOnly: true });
  const quoted = planOf([reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree\nnew: Towns need wells.`)], { text: quoting });
  assert.deepEqual([quoted.statementsOnly, quoted.accounts[0].answers, quoted.accounts[0].problems], [true, [], ['1: this post takes statements only']]);

  let opened = 0;
  await assert.rejects(enterTownAnswers({ plan, link: 'https://contextengine.sh/session/compat-session', openParticipant: async () => { opened += 1; } }),
    /asks for statements only/);
  assert.equal(opened, 0);
});

test('a numbered sentence, the question read back and a question of another kind are not answers', () => {
  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', [
      `${SLUG} answers`,
      '1: agree/disagree', '2: agree or disagree',
      '5: a=3, a=1',
      '6. What is missing?',
    ].join('\n'), { at: '2026-12-06T12:01:00.000Z' }),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\n6 of these were hard to call.\n1: Agree.\n2: disagree, mostly`, { at: '2026-12-06T12:02:00.000Z' }),
    reply('did:plc:elsewhereelsewhereelseabcd', 'finch.delve.town', '3n3finch00001', `${SLUG} answers\n6: what is MISSING?`, { at: '2026-12-06T12:03:00.000Z' }),
    reply('did:plc:deeperdeeperdeeperdeeperwxyz', 'lark.delve.town', '3n3lark000001', `${SLUG} answers\n6: Benches. 1. agree`, { at: '2026-12-06T12:04:00.000Z' }),
  ]);
  const [robin, wren, finch, lark] = plan.accounts;
  assert.deepEqual(robin.answers, []);
  assert.equal(robin.problems.length, 4);
  assert.match(robin.problems.join('\n'), /^1: Binary answers must be[^\n]*\n2: takes one of agree, unsure or disagree[^\n]*\n5: takes votes by letter[^\n]*\n6: an answer in your own words takes the number, a colon, then the words/);
  assert.deepEqual(wren.answers.map(({ number, value, comment }) => [number, value, comment]), [[1, 'Agree', ''], [2, 'Disagree', 'mostly']]);
  assert.match(wren.problems.join('\n'), /^6: an answer in your own words takes the number, a colon, then the words \(got “of these were hard to call\.”\)$/);
  assert.deepEqual([finch.answers, finch.problems], [[], ['6: repeats the question and gives no answer']]);
  assert.deepEqual(lark.answers.map(({ number, value }) => [number, value]), [[6, 'Benches. 1. agree']]);

  // The post was made when statement 1 took agree or disagree; the session now asks it as an open question.
  const text = renderTownPost({ slug: SLUG, questions: QUESTIONS });
  const changed = planTownAnswers({
    thread: readTownThread({ post: POST, thread: threadOf([reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree\n4: a`)], { text }) }),
    questions: QUESTIONS.map((question) => (question.id === id(1) ? { ...question, id: id(40), type: 'freeform' } : question.id === id(4) ? { ...question, singleSelect: false } : question)),
    slug: SLUG,
  });
  assert.deepEqual(changed.accounts[0].answers, []);
  assert.deepEqual(changed.accounts[0].problems, ['1: this statement is no longer in the session as posted', '4: this statement is no longer in the session as posted']);
});

test('no control character from a reply is kept or printed', async (t) => {
  const escape = '\u001b[1A\u001b[2K';
  const said = parseTownReply(`${SLUG} answers\n1: agree -- fine${escape}\n6: Own${escape} words\nnew: A bench${escape}.\nJust${escape} prose`, SLUG);
  assert.equal([...said.answers.values(), ...said.statements, ...said.unread].join('|').includes('\u001b'), false);
  const plan = planOf([reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree -- fine${escape}\n6: Own${escape} words\u202e\nJust${escape} prose`)]);
  assert.deepEqual(plan.accounts[0].answers.map(({ value, comment }) => [value, comment]), [['Agree', 'fine [1A [2K'], ['Own [1A [2K words\u202e', '']]);
  assert.deepEqual(plan.accounts[0].problems, ['not read: “Just [1A [2K prose”']);

  // The tool's own report drops direction characters too, which a session may keep in an answer.
  const dir = await mkdtemp(join(tmpdir(), 'ce-town-answers-plain-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'say.mjs');
  const source = await readFile(fileURLToPath(new URL('../bin/town-answers.mjs', import.meta.url)), 'utf8');
  const [, plain] = /\n(const plain = [^\n]+)\n/.exec(source);
  await writeFile(script, `${plain}\nprocess.stdout.write(plain(process.argv[2]));\n`);
  const shown = await promisify(execFile)(process.execPath, [script, 'one\u001b[2K two\u202e\u200b three\u2028\nfour']);
  assert.equal(shown.stdout, 'one[2K two three\nfour');
});

// A participant as the reader uses one, keeping what it was sent.
const fakeParticipant = ({ joined = false, stored = {}, refuse = {}, name, existing = [] } = {}) => {
  const calls = { join: 0, answer: [], statements: [] };
  const questions = () => [...QUESTIONS, ...existing.map((prompt, index) => ({ id: id(50 + index), type: 'binary', prompt }))];
  return {
    calls,
    listQuestions: async ({ offset }) => ({
      session: SLUG, total: questions().length, ...(joined ? {} : { joined: false }),
      questions: questions().slice(offset).map((question) => ({ ...question, ...(stored[question.id] ? { myAnswer: stored[question.id] } : {}) })),
    }),
    joinSession: async () => {
      calls.join += 1;
      joined = true;
      return { signedIn: true, ...(name ? { name } : {}) };
    },
    answer: async ({ answers }) => {
      calls.answer.push(answers);
      return { ...(name ? { name } : {}), results: answers.map(({ questionId, value, comment }) => {
        if (refuse[questionId]) return { questionId, ok: false, error: refuse[questionId] };
        stored[questionId] = { value, ...(comment ? { comment } : {}) };
        return { questionId, ok: true, answer: value };
      }) };
    },
    addStatement: async ({ prompt, type }) => {
      calls.statements.push({ prompt, type });
      if (/refused/.test(prompt)) throw new Error('This session does not take new statements.');
      return { created: true };
    },
  };
};

test('a statement two accounts add in one run is sent once, though the second’s list does not hold it yet', async () => {
  const bench = 'Every town needs a bench.';
  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree\nnew: ${bench}`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\n1: agree\nnew: every town needs a BENCH.\nnew: A town needs a well.`),
  ]);
  const robin = fakeParticipant();
  const wren = fakeParticipant();
  const outcomes = await enterTownAnswers({ plan, link: 'https://contextengine.sh/session/compat-session', openParticipant: async (account) => (account.did === WREN ? wren : robin) });
  assert.deepEqual(outcomes.map(({ added, failed }) => ({ added, failed })), [{ added: 1, failed: [] }, { added: 1, failed: [] }]);
  assert.deepEqual(robin.calls.statements, [{ prompt: bench, type: 'binary' }]);
  assert.deepEqual(wren.calls.statements, [{ prompt: 'A town needs a well.', type: 'binary' }]);

  // A statement the first account could not add is still the second's to try.
  const again = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\nnew: This one is refused.`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\nnew: This one is refused.`),
  ]);
  const [first, second] = [fakeParticipant(), fakeParticipant()];
  await enterTownAnswers({ plan: again, link: 'https://contextengine.sh/session/compat-session', openParticipant: async (account) => (account.did === WREN ? second : first) });
  assert.deepEqual([first.calls.statements.length, second.calls.statements.length], [1, 1]);
});

test('entering sends each account only what the session does not already hold', async () => {
  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree -- yes\n2: disagree\n3: b\nnew: Every town needs a bench.\nnew: A town needs a square.\nnew: This one is refused.`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\n1: agree`),
  ]);
  const robin = fakeParticipant({ refuse: { [id(3)]: 'This question is closed.' }, name: { saved: false, error: 'Names are off in this session.' } });
  const wren = fakeParticipant({ joined: true, stored: { [id(1)]: { value: 'Agree' } } });
  const opened = [];
  const openParticipant = async (account) => {
    opened.push(account.name);
    if (account.did === WREN) return wren;
    return robin;
  };
  const first = await enterTownAnswers({ plan, link: 'https://contextengine.sh/session/compat-session', openParticipant });
  assert.deepEqual(opened, ['robin on Delvetown', 'wren on Delvetown']);
  assert.deepEqual(first, [
    { did: ROBIN, name: 'robin on Delvetown', entered: 2, unchanged: 0, added: 1, failed: [
      'name: Names are off in this session.', '3: This question is closed.', 'new: This session does not take new statements.',
    ] },
    { did: WREN, name: 'wren on Delvetown', entered: 0, unchanged: 1, added: 0, failed: [] },
  ]);
  assert.equal(robin.calls.join, 1);
  assert.deepEqual(robin.calls.answer, [[
    { questionId: id(1), value: 'Agree', comment: 'yes' }, { questionId: id(2), value: 'Disagree' }, { questionId: id(3), value: ['The law'] },
  ]]);
  // A statement the session already has, in any letter case, is not added again.
  assert.deepEqual(robin.calls.statements.map((entry) => entry.prompt), ['Every town needs a bench.', 'This one is refused.']);
  assert.deepEqual(wren.calls, { join: 0, answer: [], statements: [] });

  // Again, with the first statement now in the session: only what failed is tried.
  const again = fakeParticipant({ joined: true, stored: { [id(1)]: { value: 'Agree', comment: 'yes' }, [id(2)]: { value: 'Disagree' } }, existing: ['every town needs a bench.'] });
  const second = await enterTownAnswers({ plan, link: 'https://contextengine.sh/session/compat-session', openParticipant: async (account) => (account.did === WREN ? wren : again) });
  assert.deepEqual(again.calls.answer, [[{ questionId: id(3), value: ['The law'] }]]);
  assert.deepEqual(again.calls.statements.map((entry) => entry.prompt), ['This one is refused.']);
  assert.deepEqual([second[0].entered, second[0].unchanged, second[1].unchanged], [1, 2, 1]);
});

test('an account with nothing to enter is not joined, and an answer call that fails keeps what went before', async () => {
  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: maybe\nhello`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\n1: agree\nnew: Every town needs a bench.`, { at: '2026-12-06T12:01:00.000Z' }),
  ]);
  const opened = [];
  const wren = { ...fakeParticipant(), answer: async () => { throw new Error('This session has ended and no longer accepts answers.'); } };
  const outcomes = await enterTownAnswers({ plan, link: 'https://contextengine.sh/session/compat-session', openParticipant: async (account) => {
    opened.push(account.did);
    return wren;
  } });
  assert.deepEqual(opened, [WREN]);
  assert.deepEqual(outcomes.map((outcome) => [outcome.entered, outcome.added, outcome.failed]), [
    [0, 0, []], [0, 0, ['This session has ended and no longer accepts answers.']],
  ]);
});

test('a question list the session could not give whole is refused', async () => {
  const partial = { ...fakeParticipant(), listQuestions: async () => ({ session: SLUG, total: 7, questionsComplete: false, questions: QUESTIONS.slice(0, 3) }) };
  await assert.rejects(listAllQuestions(partial, 'https://contextengine.sh/session/compat-session'), /could not all be read just now/);
});

test('one account that can’t be entered does not stop the others', async () => {
  const plan = planOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\n1: agree`, { at: '2026-12-06T12:01:00.000Z' }),
  ]);
  const wren = fakeParticipant();
  const outcomes = await enterTownAnswers({
    plan,
    link: 'https://contextengine.sh/session/compat-session',
    openParticipant: async (account) => {
      if (account.did === ROBIN) return { ...fakeParticipant(), joinSession: async () => ({ signedIn: false, readOnlyReason: 'The session is full.' }) };
      return wren;
    },
  });
  assert.deepEqual(outcomes.map((outcome) => [outcome.entered, outcome.failed]), [[0, ['Could not sign in to the session: The session is full.']], [1, []]]);
});

// A Session Worker's routes, as far as joining, listing and answering use them.
const fixture = JSON.parse(await readFile(new URL('../../tests/fixtures/worker-compat/previous-minor.json', import.meta.url), 'utf8'));
// `features` are what its /capabilities lists; manual input's grant is given to whoever asks, as the real
// Worker's own tests cover who may.
const fakeWorker = (config = fixture.config, { features = ['manual_input_v1'] } = {}) => {
  const payloads = new Map(QUESTIONS.slice(0, 6).map((question, index) => [`q${index}`, { ...question, sessionSlug: config.slug, sessionId: config.sessionId }]));
  const uploads = [];
  const grants = [];
  const answer = (url, body, headers = {}) => {
    if (url.pathname === '/session-config') return Response.json({ config });
    if (url.pathname === '/capabilities') return Response.json({ features });
    if (url.pathname === '/manual-input/grant') {
      grants.push(JSON.parse(body).source);
      return Response.json({ grant: `mi1.fixture.${grants.length}`, expiresAt: Math.floor(Date.now() / 1000) + 900 });
    }
    if (url.pathname === '/auth/nonce') return Response.json({ nonce: 'fixtureNonce12345' });
    if (url.pathname === '/auth/login') return Response.json({ token: 'fixture-token' });
    if (url.pathname === '/groups/list') return Response.json({ groups: [] });
    if (url.pathname === '/groups/my-memberships') return Response.json({ memberships: [] });
    if (url.pathname === '/storage/read') return Response.json(payloads.get(url.searchParams.get('id')));
    if (url.pathname === '/storage/list' && url.searchParams.get('resource') === 'questions') {
      return Response.json({ items: [...payloads.keys()].map((key, index) => ({
        metadata: { id: key, resource: 'questions', resourceId: payloads.get(key).id, createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString() },
        storageRef: { backend: 'cloudflare', resource: 'questions', id: key },
      })), cursor: null, listComplete: true });
    }
    if (url.pathname === '/storage/list') return Response.json({ items: [], listComplete: true });
    if (url.pathname === '/storage/upload') {
      uploads.push({ ...JSON.parse(body), grant: new Headers(headers).get('X-CE-Manual-Input') || '' });
      return Response.json({ storageRef: { backend: 'cloudflare', resource: 'responses', id: `a${uploads.length}`, createdAt: new Date().toISOString() } });
    }
    return Response.json({ error: `Unexpected route: ${url.pathname}` }, { status: 404 });
  };
  return { uploads, grants, answer };
};

// The same path through the MCP's own participant code and a Session Worker's routes, so the
// reader's reading of list_questions, join_session and answer is checked against the real ones.
test('a reply is entered through a real participant, and entering it twice stores it once', async (t) => {
  const { slug, corsWorkerUrl } = fixture.config;
  const stateDir = await mkdtemp(join(tmpdir(), 'ce-town-answers-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const worker = fakeWorker();
  const { uploads } = worker;
  const fetchImpl = async (input, init = {}) => worker.answer(new URL(input), init.body);
  const link = `https://contextengine.sh/session/${slug}?worker=${encodeURIComponent(corsWorkerUrl)}`;
  const open = async (folder, profile = {}) => {
    const dir = join(stateDir, folder);
    const { wallet } = await loadOrCreateWallet(dir);
    return createParticipant({
      wallet, fetchImpl, ownAnswerWaitMs: 50,
      config: { stateDir: dir, profile, appOrigin: 'https://contextengine.sh', trustedAppOrigins: ['https://contextengine.sh'] },
    });
  };
  // The reader's own participant lists the questions from the link without joining.
  const listing = await listAllQuestions(await open('reader'), link);
  assert.equal(listing.slug, slug);
  assert.equal(listing.joined, false);
  assert.equal(listing.questions.length, 6);

  const text = renderTownPost({ slug, questions: listing.questions });
  const replies = [reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${slug} answers\n1: agree -- when it objects\n3: a, c\n5: a=2, c=-1\n6: A bench.`)];
  const plan = planTownAnswers({ thread: readTownThread({ post: POST, thread: threadOf(replies, { text }) }), questions: listing.questions, slug });
  assert.deepEqual(plan.accounts[0].problems, []);
  const openParticipant = (account) => open(encodeURIComponent(account.did), { displayName: account.name, platform: 'Delvetown reply' });

  const [first] = await enterTownAnswers({ plan, link, openParticipant });
  assert.deepEqual(first, { did: ROBIN, name: 'robin on Delvetown', entered: 4, unchanged: 0, added: 0, failed: [] });
  const stored = uploads.map((upload) => (typeof upload.data === 'string' ? JSON.parse(upload.data) : upload.data));
  assert.deepEqual(stored.map((record) => [record.questionID, record.answer.value, record.additional.value]), [
    [id(1), 'Agree', 'when it objects'], [id(3), ['The person', 'Its own values'], ''], [id(5), [2, 0, -1], ''], [id(6), 'A bench.', ''],
  ]);
  // Each answer says a host set its platform, and carries the name the reader gave the account.
  assert.ok(stored.every((record) => record.responderName === 'robin on Delvetown' && record.participant.kind === 'agent' &&
    record.participant.platform === 'Delvetown reply' && record.participant.platformSetBy === 'host'));
  assert.equal(new Set(stored.map((record) => record.responder)).size, 1);

  // A new process, as the next run of the tool is: the account's folder holds its key and what it answered.
  const [second] = await enterTownAnswers({ plan, link, openParticipant });
  assert.deepEqual(second, { did: ROBIN, name: 'robin on Delvetown', entered: 0, unchanged: 4, added: 0, failed: [] });
  assert.equal(uploads.length, 4);
});

test('an importer is told when the session’s Worker is from before manual input, or has it off', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'ce-town-answers-grant-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const { slug, corsWorkerUrl } = fixture.config;
  const link = `https://contextengine.sh/session/${slug}?worker=${encodeURIComponent(corsWorkerUrl)}`;
  const source = `https://delve.town/profile/${HOST}/post/${RKEY}`;
  const importer = async (folder, worker) => {
    const dir = join(stateDir, folder);
    const { wallet } = await loadOrCreateWallet(dir);
    const participant = createParticipant({
      wallet, fetchImpl: async (input, init = {}) => worker.answer(new URL(input), init.body, init.headers),
      config: { stateDir: dir, profile: {}, appOrigin: 'https://contextengine.sh', trustedAppOrigins: ['https://contextengine.sh'] },
    });
    await participant.joinSession({ link });
    return participant;
  };
  const older = fakeWorker({ ...fixture.config, manualInputEnabled: true }, { features: [] });
  await assert.rejects((await importer('older', older)).manualInputGrant({ session: link, source }), /Worker is from before manual input/);
  const off = fakeWorker();
  await assert.rejects((await importer('off', off)).manualInputGrant({ session: link, source }), /doesn’t have manual input switched on/);
  assert.deepEqual([older.grants, off.grants], [[], []]);
  const on = fakeWorker({ ...fixture.config, manualInputEnabled: true });
  assert.deepEqual(Object.keys(await (await importer('on', on)).manualInputGrant({ session: link, source })), ['grant', 'expiresAt']);
  assert.deepEqual(on.grants, [source]);
});

test('the tool drafts the post, shows what a saved thread would enter, and enters it only when told to', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'ce-town-answers-cli-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const answer = await worker.answer(new URL(request.url, 'http://localhost'), body, request.headers);
    response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const origin = `http://localhost:${server.address().port}`;
  const settings = { ...fixture.config, corsWorkerUrl: origin, allowOrigins: ['http://localhost:3000'] };
  const worker = fakeWorker(settings);
  const link = `http://localhost:3000/session/${SLUG}?worker=${encodeURIComponent(origin)}`;
  // A key made for this test, standing for one of the session's admins.
  const adminKey = `0x${'5a'.repeat(32)}`;
  const runWith = (extra, ...args) => promisify(execFile)(process.execPath, [fileURLToPath(new URL('../bin/town-answers.mjs', import.meta.url)), ...args, '--state', stateDir], {
    env: { PATH: process.env.PATH, CE_MCP_ALLOW_LOCAL_WORKERS: '1', CE_MCP_APP_ORIGIN: 'http://localhost:3000', ...extra },
  });
  const run = (...args) => runWith({ CE_TOWN_ANSWERS_ADMIN_KEY: adminKey }, ...args);

  const introFile = join(stateDir, 'intro.txt');
  await writeFile(introFile, 'A session for the town.\n');
  const draft = await run('draft', '--session', link, '--intro', introFile);
  assert.match(draft.stdout, /^A session for the town\.\n\nHow to answer, in one reply to this post:/);
  assert.equal(parseTownPost(draft.stdout).statements.length, 6);

  const threadFile = join(stateDir, 'thread.json');
  await writeFile(threadFile, JSON.stringify({ thread: threadOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} answers\n1: agree\n2: sometimes`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} answers\n2: disagree`),
  ], { text: draft.stdout }) }));
  const post = `https://delve.town/profile/${HOST}/post/${RKEY}`;
  const shown = await run('read', '--session', link, '--post', post, '--thread-file', threadFile);
  assert.match(shown.stdout, /@robin\.delve\.town {2}did:plc:robin/);
  assert.match(shown.stdout, /as “robin on Delvetown”: 1 answer, 0 new statements, from 1 reply/);
  assert.match(shown.stdout, /! 2: Binary answers must be/);
  assert.match(shown.stdout, /Nothing was entered\. Run again with --enter/);
  assert.equal(worker.uploads.length, 0);

  // Entering is an admin's manual input: without an admin's key, or where the session has it off, nothing is entered.
  const enterWren = ['read', '--session', link, '--post', post, '--thread-file', threadFile, '--only', '@Wren.delve.town', '--enter'];
  for (const key of [undefined, 'not a key', `0x${'0'.repeat(64)}`]) {
    await assert.rejects(runWith(key === undefined ? {} : { CE_TOWN_ANSWERS_ADMIN_KEY: key }, ...enterWren),
      (error) => error.code === 1 && /CE_TOWN_ANSWERS_ADMIN_KEY (to the private key of one of the session’s admins|is not a valid private key)/.test(error.stderr) &&
        !error.stderr.includes('not a key') && !error.stderr.includes('CE_MCP_PRIVATE_KEY'));
  }
  await assert.rejects(run(...enterWren), (error) => error.code === 1 && /doesn’t have manual input switched on/.test(error.stderr));
  assert.deepEqual([worker.uploads.length, worker.grants.length], [0, 0]);
  assert.deepEqual(await readdir(join(stateDir, 'accounts')).catch(() => []), []);

  settings.manualInputEnabled = true;
  const entered = await run(...enterWren);
  assert.doesNotMatch(entered.stdout, /robin/);
  const source = `https://delve.town/profile/${HOST}/post/${RKEY}`;
  assert.match(entered.stdout, new RegExp(`Entered as manual input from ${source.replaceAll('.', '\\.')}:`));
  assert.match(entered.stdout, /wren on Delvetown: 1 entered, 0 already there, 0 statements added/);
  assert.equal(worker.uploads.length, 1);
  // The record says which post it was entered from, and went with the grant asked for as the admin.
  assert.deepEqual(worker.grants, [source]);
  assert.equal(worker.uploads[0].grant, 'mi1.fixture.1');
  assert.deepEqual(JSON.parse(worker.uploads[0].data).participant.manualInput, { source });
  // The admin's key is used from the environment and kept nowhere, and shows in nothing the tool printed.
  const kept = await Promise.all((await readdir(stateDir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
    .map((entry) => readFile(join(entry.parentPath ?? entry.path, entry.name), 'utf8')));
  assert.equal(kept.some((file) => file.includes(adminKey.slice(2))), false);
  assert.equal(`${entered.stdout}${entered.stderr}`.includes(adminKey.slice(2)), false);
  // Another of the session's admins can run the tool on the same state folder: each has a folder of their own.
  const second = await runWith({ CE_TOWN_ANSWERS_ADMIN_KEY: `0x${'6b'.repeat(32)}` }, ...enterWren);
  assert.match(second.stdout, /wren on Delvetown: 0 entered, 1 already there/);
  assert.equal((await readdir(join(stateDir, 'admin'))).length, 2);

  // A name that matches no one, or an empty one, stops the tool before anything is entered.
  for (const value of ['wrenn.delve.town', '@', '']) {
    await assert.rejects(run('read', '--session', link, '--post', post, '--thread-file', threadFile, '--only', value, '--enter'),
      (error) => error.code === 1 && /--only names no account that replied with answers/.test(error.stderr));
  }
  assert.equal(worker.uploads.length, 1);

  await assert.rejects(run('read', '--session', link), (error) => error.code === 2 && /Usage:/.test(error.stderr));

  // A round for statements only: the tool lists them and refuses to enter them.
  const asked = await run('draft', '--session', link, '--statements-only');
  assert.match(asked.stdout, new RegExp(`^How to propose a statement, in one reply to this post:\\n- Start with the line: ${SLUG} statements\\n`));
  await writeFile(threadFile, JSON.stringify({ thread: threadOf([
    reply(ROBIN, 'robin.delve.town', '3n3robin00001', `${SLUG} statements\nnew: Every town needs a bench.`),
    reply(WREN, 'wren.delve.town', '3n3wren000001', `${SLUG} statements\nnew: every town needs a bench.`),
  ], { text: asked.stdout }) }));
  const listed = await run('read', '--session', link, '--post', post, '--thread-file', threadFile);
  assert.match(listed.stdout, /Asks for statements only for "compat-session"/);
  assert.match(listed.stdout, /Proposed statements, each once \(1 new, 0 already in the session\):\n {2}Every town needs a bench\. {2}\(robin\.delve\.town, wren\.delve\.town\)\n\nNothing was entered\.\n$/);
  const one = await run('read', '--session', link, '--post', post, '--thread-file', threadFile, '--only', 'wren.delve.town');
  assert.match(one.stdout, /\n {2}Every town needs a bench\. {2}\(wren\.delve\.town\)\n/);
  await assert.rejects(run('read', '--session', link, '--post', post, '--thread-file', threadFile, '--enter'),
    (error) => error.code === 1 && /--enter does not apply: that post asks for statements only/.test(error.stderr));
  assert.equal(worker.uploads.length, 1);
});
