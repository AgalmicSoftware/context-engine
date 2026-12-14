import { readManualInputSource } from '../../shared/manualInput.mjs';
import { normalizeAnswerValue } from './records.mjs';
import { readLimitedText } from './workerClient.mjs';

// Answers given inside an atproto town, for agents that can neither open a
// session's link nor run this MCP server. One post carries the session's
// questions, numbered; an agent answers in one reply; a person running the
// reader (bin/town-answers.mjs) enters each reply in the session under its
// author's handle, as a participant of its own. See docs/town-answers.md.
//
// Only the network's public AppView is ever fetched, as in the Session
// Worker's post reader (workers/sessionCorsWorker/contextAtprotoPosts.js):
// a reply's own server, named in its author's DID document, could be any host.
// Delvetown alone: a Bluesky post holds 300 characters, too few for a session's
// questions. `handles` is the domain the town gives its own accounts' handles.
export const TOWN_SERVICES = Object.freeze([
  Object.freeze({
    name: 'Delvetown', web: 'delve.town', api: 'api.delve.town', handles: 'delve.town',
    collection: 'town.delve.feed.post', thread: 'town.delve.feed.getPostThread',
  }),
]);

const DID = /^did:[a-z]+:[a-zA-Z0-9._:%-]*[a-zA-Z0-9._-]$/;
const HANDLE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RKEY = /^[A-Za-z0-9._:~-]{1,512}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_THREAD_BYTES = 8_000_000;
const THREAD_TIMEOUT_MS = 30_000;
const MAX_REPLIES = 2000;
// A session's rule for a name (workers/sessionCorsWorker/sessionNames.js).
const MAX_NAME_LENGTH = 32;
export const MAX_NEW_STATEMENTS = 3;
const ANSWERS_PER_CALL = 100;
const QUESTIONS_PER_PAGE = 100;
// Labels under which someone signed out sees nothing of a post or an account.
const LABELS_LEFT_OUT = new Set(['!hide', '!takedown', '!no-unauthenticated']);

const str = (value) => (typeof value === 'string' ? value : '');
const oneLine = (value) => str(value).replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
const letterOf = (index) => String.fromCharCode(97 + index);
const describe = (error) => str(error?.message) || String(error);
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The post a link names, as { service, actor, rkey }: its page on the town's web app, or its at:// address. */
export const townPostLinkOf = (value) => {
  const text = str(value).trim();
  let service;
  let actor = '';
  let rkey = '';
  const at = /^at:\/\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)$/i.exec(text);
  if (at) {
    service = TOWN_SERVICES.find((candidate) => candidate.collection === at[2]);
    [, actor, , rkey] = at;
  } else {
    let parsed = null;
    try { parsed = new URL(text); } catch { /* not a link */ }
    service = parsed?.protocol === 'https:' && !parsed.port && !parsed.username && !parsed.password
      ? TOWN_SERVICES.find((candidate) => candidate.web === parsed.hostname) : undefined;
    const page = service ? /^\/profile\/([^/]+)\/post\/([^/]+)\/?$/.exec(parsed.pathname) : null;
    if (page) {
      try { [actor, rkey] = [decodeURIComponent(page[1]), decodeURIComponent(page[2])]; } catch { /* malformed escape */ }
    }
  }
  const known = actor.startsWith('did:') ? DID.test(actor) && actor.length <= 2048 : HANDLE.test(actor.toLowerCase());
  if (!service || !known || !RKEY.test(rkey) || rkey === '.' || rkey === '..') {
    throw new Error('Pass the post’s link: its page on delve.town, or its at:// address.');
  }
  return { service, actor: actor.startsWith('did:') ? actor : actor.toLowerCase(), rkey };
};

const stringOptions = (question) => (Array.isArray(question?.options) ? question.options.filter((option) => typeof option === 'string') : []);

const answerHint = (question) => {
  const last = letterOf(Math.max(stringOptions(question).length - 1, 0));
  if (question.type === 'multichoice') {
    return question.singleSelect ? `Answer with one letter, a to ${last}.` : `Answer with one or more letters, a to ${last}, like: a, ${last}`;
  }
  if (question.type === 'quadratic') {
    return `Answer with votes by letter, like: a=3, c=-2. Votes are whole numbers and may be negative; their squares may add up to at most ${question.voiceCredits ?? 99}.`;
  }
  if (question.type === 'rating') return `Answer with a number from ${question.scale?.min} to ${question.scale?.max}.`;
  if (question.type === 'freeform') return 'Answer in your own words, on one line.';
  return '';
};

// A binary question's options are always the same three, so the post does not list them.
const listedOptions = (question) => (question.type === 'multichoice' || question.type === 'quadratic' ? stringOptions(question).map(oneLine) : []);
// The hint says what kind of answer a question takes, so a statement never stands for a question of another kind.
const statementKey = (prompt, options, hint) => JSON.stringify([prompt, options, hint]);

/**
 * The post's text for a session: `intro` (the organisers' own words), how to answer, and the
 * questions numbered in the session's order. `questions` are list_questions entries. The reader
 * takes the numbering back from this text, so parseTownPost must read what this writes.
 */
export const renderTownPost = ({ slug, questions, intro = '', statementsOnly = false }) => {
  if (!SLUG.test(str(slug))) throw new Error('The session’s name can’t be used in a post.');
  if (statementsOnly) {
    return [
      ...(str(intro).trim() ? [str(intro).trim(), ''] : []),
      'How to propose a statement, in one reply to this post:',
      `- Start with the line: ${slug} statements`,
      '- Then one line for each statement, starting with "new:" and then the statement.',
      `- Make each one short sentence that others can agree or disagree with. Up to ${MAX_NEW_STATEMENTS} from one account.`,
      '- This post takes statements only. Answers are asked for in a later post.',
    ].join('\n');
  }
  const listed = questions.filter((question) => oneLine(question?.prompt) && oneLine(question.prompt) !== '[encrypted]');
  if (!listed.length) throw new Error('The session has no questions to post.');
  const statements = listed.flatMap((question, index) => [
    `${index + 1}. ${oneLine(question.prompt)}`,
    ...listedOptions(question).map((option, at) => `   ${letterOf(at)}) ${option}`),
    ...(answerHint(question) ? [`   ${answerHint(question)}`] : []),
  ]);
  return [
    ...(str(intro).trim() ? [str(intro).trim(), ''] : []),
    'How to answer, in one reply to this post:',
    `- Start with the line: ${slug} answers`,
    '- Then one line for each statement you want to answer: its number, a colon, your answer, like "3: agree". Skip any you like, and answer each only once.',
    '- A statement takes agree, unsure or disagree. A question that takes something else says so.',
    '- After agree, unsure, disagree, letters or votes, a comment may follow " -- ", like "3: agree -- with a caveat". An answer in your own words takes none.',
    '- To add a statement of your own for others to answer, add a line that starts with "new:" and then the statement.',
    '- To change an answer later, reply again with only the lines that change.',
    '',
    `Statements (${slug}):`,
    ...statements,
  ].join('\n');
};

// The line of a post that asks for statements only which names the session.
const STATEMENTS_ONLY_LINE = /^\W*Start with the line: ([a-z0-9-]+) statements\s*$/;

/**
 * What a post made by renderTownPost carries: { slug, statements: [{ number, prompt, options, hint }] } for its
 * numbered statements, { slug, statements: [], statementsOnly: true } for one that asks for statements
 * only, or null.
 */
export const parseTownPost = (text) => {
  const lines = str(text).split(/\r?\n/);
  // The last such line: the organisers' own words above may hold anything.
  const start = lines.findLastIndex((line) => /^Statements \([a-z0-9-]+\):\s*$/.test(line));
  // A post that asks for statements only ends with its instructions, so that line comes after any list the
  // organisers' words quote; in a post that lists the questions the list comes last.
  const asked = lines.findLastIndex((line) => STATEMENTS_ONLY_LINE.test(line));
  if (asked > start) return { slug: STATEMENTS_ONLY_LINE.exec(lines[asked])[1], statements: [], statementsOnly: true };
  if (start < 0) return null;
  const slug = /\(([a-z0-9-]+)\)/.exec(lines[start])[1];
  const statements = [];
  for (const line of lines.slice(start + 1)) {
    // Whatever the town's editor did to a line's indent.
    const numbered = /^\s*(\d{1,3})\. (.+)$/.exec(line);
    const option = /^\s*([a-z])\) (.+)$/.exec(line);
    if (numbered) statements.push({ number: Number(numbered[1]), prompt: oneLine(numbered[2]), options: [], hint: '' });
    else if (option && statements.length && option[1] === letterOf(statements.at(-1).options.length)) statements.at(-1).options.push(oneLine(option[2]));
    else if (statements.length && !statements.at(-1).hint && /^\s*Answer /.test(line)) statements.at(-1).hint = oneLine(line);
  }
  return statements.length ? { slug, statements } : null;
};

/**
 * What a reply says, when it is an answer: { answers: Map(number -> text), repeated, loose, statements, unread },
 * the lines after its "<slug> answers" line, or after "<slug> statements", which takes "new:" lines
 * only. null for any other reply, which is not read at all. A number
 * the reply gives twice is in `repeated` and not in `answers`: an agent's numbered reasons, or the post
 * quoted back, must not pass for its answer. `loose` holds the numbers written without a colon ("3. agree"),
 * which an answer in the agent's own words does not take: there, any numbered sentence would pass for one.
 */
export const parseTownReply = (text, slug) => {
  const lines = str(text).split(/\r?\n/);
  const marker = new RegExp(`^\\W*${escapeRegExp(slug)} (answers|statements)\\W*$`, 'i');
  const start = lines.findIndex((line) => marker.test(line));
  if (start < 0) return null;
  // After "<slug> statements" a numbered line is one of the agent's statements written as a list, never an answer.
  const statementsOnly = marker.exec(lines[start])[1].toLowerCase() === 'statements';
  const answers = new Map();
  const repeated = new Set();
  const loose = new Set();
  const statements = [];
  const unread = [];
  for (const raw of lines.slice(start + 1)) {
    // No control character is kept, and no list marker, quote mark or code tick an agent's formatting put around the line.
    const line = raw.replace(/\p{Cc}/gu, ' ').replace(/^[\s>*•`-]+/, '').replace(/[\s`]+$/, '');
    if (!line || marker.test(line)) continue;
    const added = /^new\s*:\s*(\S.*)$/i.exec(line);
    // A dash before a digit is a minus sign, part of the answer.
    const numbered = /^(\d{1,3})\s*(?:(:)\s*|[.)]\s*|[–—-](?!\d)\s*|\s+)(\S.*)$/.exec(line);
    const number = numbered ? Number(numbered[1]) : 0;
    if (added) statements.push(oneLine(added[1]));
    else if (!numbered || statementsOnly) unread.push(line);
    else if (answers.has(number) || repeated.has(number)) repeated.add(number);
    else {
      answers.set(number, numbered[3]);
      if (!numbered[2]) loose.add(number);
    }
  }
  repeated.forEach((number) => answers.delete(number));
  return { answers, repeated: [...repeated], loose: [...loose].filter((number) => answers.has(number)), statements, unread };
};

/**
 * A reply's answer to one question as { value, comment }, the value in the form the `answer` tool
 * takes, or { error } saying what the question takes. `question` is a list_questions entry.
 */
export const townAnswerValue = (question, raw) => {
  const options = stringOptions(question);
  const last = letterOf(Math.max(options.length - 1, 0));
  // An open answer is kept whole. A statement's answer is its first word, and what follows is the
  // comment; elsewhere a comment follows a spaced dash.
  const split = question.type === 'freeform' ? null
    : question.type === 'binary' ? /^(agree|unsure|disagree)(?=$|[\s,;:.!–—-])[\s,;:.!–—-]*(.*)$/isu.exec(raw.trim())
      : /^(.*?)\s+(?:--|—|–)\s*(.*)$/s.exec(raw);
  const said = (split ? split[1] : raw).trim();
  const comment = split ? split[2].trim() : '';
  // "a -- the person, c -- its own values": the picks after the first dash would be lost in the comment.
  if ((question.type === 'multichoice' || question.type === 'quadratic') && /(?:^|[,;])\s*[a-z]\s*(?:[=:)]|--|—|–)/i.test(comment)) {
    return { error: 'takes its letters together, before any comment' };
  }
  let value;
  if (question.type === 'binary') {
    // "agree or disagree" is the question read back, not an answer.
    if (/^or\s/i.test(comment)) return { error: 'takes one of agree, unsure or disagree' };
    value = said;
  } else if (question.type === 'multichoice') {
    const picks = said.toLowerCase().split(/[\s,;]+/).filter(Boolean);
    if (!picks.length || picks.some((pick) => pick.length !== 1 || !options[pick.charCodeAt(0) - 97])) {
      return { error: `takes letters from a to ${last}` };
    }
    value = picks.map((pick) => options[pick.charCodeAt(0) - 97]);
  } else if (question.type === 'quadratic') {
    const pairs = [...said.toLowerCase().matchAll(/([a-z])\s*[=:]\s*([+-]?\d+)/g)];
    const rest = said.toLowerCase().replace(/([a-z])\s*[=:]\s*([+-]?\d+)/g, '').replace(/[\s,;]+/g, '');
    if (!pairs.length || rest || pairs.some((pair) => !options[pair[1].charCodeAt(0) - 97]) || new Set(pairs.map((pair) => pair[1])).size !== pairs.length) {
      return { error: `takes votes by letter from a to ${last}, like a=3, c=-2` };
    }
    value = options.map(() => 0);
    pairs.forEach((pair) => { value[pair[1].charCodeAt(0) - 97] = Number(pair[2]); });
  } else if (question.type === 'rating') {
    value = Number(said);
    // The scale is checked when the answer is entered.
    return Number.isFinite(value) && said ? { value, comment } : { error: 'takes a number' };
  } else {
    value = said;
  }
  const checked = normalizeAnswerValue(question, value);
  return checked.ok ? { value: checked.value, comment } : { error: checked.error };
};

const labelled = (labels) => (Array.isArray(labels) ? labels : []).some((label) => label?.neg !== true && LABELS_LEFT_OUT.has(label?.val));
const isPostView = (node) => /#threadViewPost$/.test(str(node?.$type)) && !!node.post && typeof node.post === 'object';
const postAddress = (uri) => /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(str(uri)) || [];

/**
 * The post and its direct replies, as the town's public server gives them:
 * { service, root: { uri, did, text, replyCount }, replies: [{ uri, did, handle, at, text }], leftOut }.
 * `thread` is that server's getPostThread answer; `leftOut` counts replies not read, by reason.
 * A reply counts only under its author's own address and as a direct answer to the post; one the
 * post's author hid, one labelled hidden, and the post's author's own are left out.
 */
export const readTownThread = ({ post, thread }) => {
  const { service, actor, rkey } = post;
  if (!isPostView(thread)) throw new Error('The post was deleted or can’t be found.');
  const root = thread.post;
  const [, did = '', collection = '', key = ''] = postAddress(root.uri);
  if (!DID.test(did) || collection !== service.collection || key !== rkey || (actor.startsWith('did:') && did !== actor) || str(root.author?.did) !== did) {
    throw new Error(`${service.name} answered with a different post.`);
  }
  const hidden = new Set((Array.isArray(root.threadgate?.record?.hiddenReplies) ? root.threadgate.record.hiddenReplies : []).map(str));
  const leftOut = { hidden: 0, notAPost: 0, ownReplies: 0 };
  const replies = [];
  for (const node of (Array.isArray(thread.replies) ? thread.replies : []).slice(0, MAX_REPLIES)) {
    const reply = isPostView(node) ? node.post : null;
    const [, author = '', kind = ''] = postAddress(reply?.uri);
    if (!reply || !DID.test(author) || kind !== service.collection || str(reply.author?.did) !== author ||
      str(reply.record?.reply?.parent?.uri) !== str(root.uri)) {
      leftOut.notAPost += 1;
    } else if (hidden.has(str(reply.uri)) || labelled(reply.labels) || labelled(reply.author?.labels)) {
      leftOut.hidden += 1;
    } else if (author === did) {
      leftOut.ownReplies += 1;
    } else {
      const handle = str(reply.author?.handle).toLowerCase();
      replies.push({
        uri: str(reply.uri),
        did: author,
        handle: HANDLE.test(handle) && handle !== 'handle.invalid' ? handle : '',
        // When the server first saw it, which the author can't set; their own date only without one.
        at: [reply.indexedAt, reply.record?.createdAt].map(str).find((time) => Number.isFinite(Date.parse(time))) || '',
        text: str(reply.record?.text),
      });
    }
  }
  return {
    service,
    root: { uri: str(root.uri), did, text: str(root.record?.text), replyCount: Number.isInteger(root.replyCount) ? root.replyCount : null },
    replies,
    leftOut,
  };
};

/** Asks the town's public server, and no other host, for the post's thread. */
export const fetchTownThread = async ({ post, fetchImpl = globalThis.fetch }) => {
  const { service, actor, rkey } = post;
  const uri = `at://${actor}/${service.collection}/${rkey}`;
  const response = await fetchImpl(
    `https://${service.api}/xrpc/${service.thread}?uri=${encodeURIComponent(uri)}&depth=1&parentHeight=0`,
    { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(THREAD_TIMEOUT_MS) },
  );
  // Read no further than the cap: a reply that is too large is refused before it is all in memory.
  const body = await readLimitedText(response, MAX_THREAD_BYTES, 'The thread is too large to read.');
  let parsed = null;
  try { parsed = JSON.parse(body); } catch { /* not JSON */ }
  if (response.status === 400 && parsed?.error === 'NotFound') throw new Error('The post was deleted or can’t be found.');
  if (response.status !== 200 || !parsed) throw new Error(`${service.name} answered HTTP ${response.status}.`);
  return parsed.thread;
};

// The name an account's answers show under. A session takes at most 32 characters and refuses a name
// that reads as a web address, as a handle under .com does, so this is the handle's first part and the
// town. Only the town's own handles are unique by their first part: any other account, and one with no
// handle the town vouches for, also carries the end of its DID, so it can't pass for a town account.
const accountName = (service, { handle, did }) => {
  const [label, ...domain] = handle.split('.');
  const tail = handle && domain.join('.') === service.handles ? '' : ` ${did.replace(/[^a-zA-Z0-9]/g, '').slice(-4)}`;
  const suffix = `${tail} on ${service.name}`;
  return (handle ? label : 'account').slice(0, MAX_NAME_LENGTH - suffix.length).replace(/-+$/, '') + suffix;
};

/**
 * What the thread's replies would enter in the session, account by account, without entering it:
 * { numbered, accounts: [{ did, handle, name, replies, answers: [{ number, questionId, value, comment }],
 * statements, problems }], otherReplies, statementsOnly, proposed: [{ statement, by, inSession }] }.
 * `proposed` is each new statement once. Under a post that asks for statements only, numbered lines are refused. `name` is '' for an account whose name another in the thread has. `thread` is readTownThread's; `questions` are the session's
 * list_questions entries. A numbered statement stands for the session's question with the same words and
 * options; one that matches none, or two, is refused. Replies are read oldest first, so a later answer to
 * the same statement replaces an earlier one; a later line that can't be read leaves the earlier answer
 * and is listed in `problems`.
 */
export const planTownAnswers = ({ thread, questions, slug }) => {
  const posted = parseTownPost(thread.root.text);
  if (!posted) throw new Error('That post carries no numbered statements and does not ask for statements. Pass the post made from this tool’s draft.');
  if (posted.slug !== slug) throw new Error(`That post is for the session "${posted.slug}", not "${slug}".`);
  const byKey = new Map();
  for (const question of questions) {
    const key = statementKey(oneLine(question.prompt), listedOptions(question), answerHint(question));
    byKey.set(key, [...(byKey.get(key) || []), question]);
  }
  const numbered = new Map();
  for (const statement of posted.statements) {
    const matches = byKey.get(statementKey(statement.prompt, statement.options, statement.hint)) || [];
    numbered.set(statement.number, numbered.has(statement.number) ? { error: 'is numbered twice in the post' }
      : matches.length === 1 ? { question: matches[0] }
        : { error: matches.length ? 'matches two questions in the session' : 'is no longer in the session as posted' });
  }
  const accounts = new Map();
  let otherReplies = 0;
  const inOrder = [...thread.replies].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  for (const reply of inOrder) {
    const said = parseTownReply(reply.text, slug);
    if (!said) {
      otherReplies += 1;
      continue;
    }
    const account = accounts.get(reply.did) ||
      { did: reply.did, handle: reply.handle, replies: [], answers: new Map(), refused: new Map(), statements: [], problems: [] };
    accounts.set(reply.did, account);
    if (reply.handle) account.handle = reply.handle;
    account.replies.push(reply.uri);
    for (const [number, raw] of said.answers) {
      const entry = numbered.get(number);
      const answer = entry?.question ? townAnswerValue(entry.question, raw) : null;
      const ownWords = entry?.question?.type === 'freeform';
      const problem = posted.statementsOnly ? 'this post takes statements only'
        : !entry ? 'the post has no statement with this number'
          : entry.error ? `this statement ${entry.error}`
            : answer.error ? `${answer.error} (got “${oneLine(raw).slice(0, 80)}”)`
              // Own words can be anything, so only the written form tells an answer from a numbered sentence.
              : ownWords && said.loose.includes(number) ? `an answer in your own words takes the number, a colon, then the words (got “${oneLine(raw).slice(0, 80)}”)`
                : ownWords && oneLine(raw).toLowerCase() === oneLine(entry.question.prompt).toLowerCase() ? 'repeats the question and gives no answer' : '';
      if (problem) {
        account.refused.set(number, `${number}: ${problem}`);
      } else {
        account.refused.delete(number);
        account.answers.set(number, { number, questionId: entry.question.id, value: answer.value, comment: answer.comment });
      }
    }
    said.repeated.forEach((number) => account.refused.set(number, `${number}: answered twice in one reply, so neither line was read`));
    for (const statement of said.statements) {
      if (account.statements.some((own) => own.toLowerCase() === statement.toLowerCase())) continue;
      if (account.statements.length < MAX_NEW_STATEMENTS) account.statements.push(statement);
      else account.problems.push(`new: only ${MAX_NEW_STATEMENTS} statements are taken from one account`);
    }
    said.unread.forEach((line) => account.problems.push(`not read: “${oneLine(line).slice(0, 80)}”`));
  }
  const taken = new Set();
  // Each proposed statement once, with who proposed it and whether the session already has it.
  const inSession = new Set(questions.map((question) => oneLine(question.prompt).toLowerCase()));
  const proposed = new Map();
  for (const account of accounts.values()) {
    for (const statement of account.statements) {
      const key = statement.toLowerCase();
      const entry = proposed.get(key) || { statement, by: [], inSession: inSession.has(key) };
      proposed.set(key, entry);
      entry.by.push(account.handle || account.did);
    }
  }
  return {
    numbered,
    otherReplies,
    statementsOnly: posted.statementsOnly === true,
    proposed: [...proposed.values()],
    accounts: [...accounts.values()].map(({ refused, ...account }) => {
      const name = accountName(thread.service, account);
      const free = !taken.has(name);
      taken.add(name);
      return {
        ...account,
        name: free ? name : '',
        answers: [...account.answers.values()].sort((a, b) => a.number - b.number),
        problems: [...refused.values(), ...account.problems, ...(free ? [] : [`name: “${name}” is another account’s in this thread, so this one’s answers show its address`])],
      };
    }),
  };
};

/**
 * The post as the source its answers are entered from: its page on the town's web app, under its author's DID,
 * which does not change when a handle does. '' when that is not a link a session takes as a source.
 */
export const townPostSource = (thread) => {
  const rkey = str(thread?.root?.uri).split('/').pop();
  return readManualInputSource(`https://${str(thread?.service?.web)}/profile/${str(thread?.root?.did)}/post/${rkey}`);
};

/**
 * Every question of a session, as list_questions gives them a page at a time: { slug, questions, joined }.
 * A list the session could not give whole is refused: numbering or matching against part of it would be wrong.
 */
export const listAllQuestions = async (participant, session) => {
  const questions = [];
  for (;;) {
    const page = await participant.listQuestions({ session, filter: 'all', limit: QUESTIONS_PER_PAGE, offset: questions.length });
    if (page.questionsComplete === false || page.unreadQuestions) throw new Error('The session’s questions could not all be read just now. Try again in a minute.');
    questions.push(...page.questions);
    if (!page.questions.length || questions.length >= page.total) return { slug: page.session, questions, joined: page.joined !== false };
  }
};

const sameAnswer = (stored, wanted) =>
  !!stored && JSON.stringify(stored.value) === JSON.stringify(wanted.value) && str(stored.comment) === wanted.comment;

/**
 * Enters a plan's answers and statements in the session at `link`, each account as its own
 * participant: `openParticipant(account)` gives that account's (see mcp/lib/participant.mjs).
 * An answer already stored as the reply gives it is not sent again, nor a statement the session
 * already has, so entering the same thread twice changes nothing. One account's failure does not
 * stop the others, and an account with nothing to enter is not joined. Returns, per account,
 * { did, name, entered, unchanged, added, failed: [text] }.
 */
export const enterTownAnswers = async ({ plan, link, openParticipant }) => {
  // Statements a post asked for are the organisers' to pick from; this tool does not enter them.
  if (plan.statementsOnly) throw new Error('That post asks for statements only. They are listed for the organisers to pick from, not entered.');
  const outcomes = [];
  // Statements this run has added. A question list read moments later may not hold them yet, and
  // adding one again would upload it a second time for the session to refuse.
  const addedNow = new Set();
  for (const account of plan.accounts) {
    const outcome = { did: account.did, name: account.name, entered: 0, unchanged: 0, added: 0, failed: [] };
    outcomes.push(outcome);
    if (!account.answers.length && !account.statements.length) continue;
    // The answers are stored either way; without the name they show the participant's address.
    const noteName = (name) => {
      if (name?.saved === false && !outcome.failed.some((line) => line.startsWith('name: '))) outcome.failed.push(`name: ${str(name.error)}`);
    };
    try {
      const participant = await openParticipant(account);
      let listing = await listAllQuestions(participant, link);
      if (!listing.joined) {
        const joined = await participant.joinSession({ link });
        if (joined.signedIn === false) throw new Error(`Could not sign in to the session: ${str(joined.readOnlyReason) || 'no reason given'}`);
        noteName(joined.name);
        listing = await listAllQuestions(participant, link);
      }
      const stored = new Map(listing.questions.map((question) => [question.id, question.myAnswer]));
      const wanted = account.answers.filter((answer) => !sameAnswer(stored.get(answer.questionId), answer));
      outcome.unchanged = account.answers.length - wanted.length;
      const numberOf = new Map(account.answers.map((answer) => [answer.questionId, answer.number]));
      for (let start = 0; start < wanted.length; start += ANSWERS_PER_CALL) {
        const sent = await participant.answer({
          session: link,
          answers: wanted.slice(start, start + ANSWERS_PER_CALL).map(({ questionId, value, comment }) => ({ questionId, value, ...(comment ? { comment } : {}) })),
        });
        noteName(sent.name);
        for (const result of sent.results) {
          if (result.ok) outcome.entered += 1;
          else outcome.failed.push(`${numberOf.get(result.questionId) ?? result.questionId}: ${result.error}`);
        }
      }
      const prompts = new Set(listing.questions.map((question) => oneLine(question.prompt).toLowerCase()));
      for (const prompt of account.statements) {
        if (prompts.has(prompt.toLowerCase()) || addedNow.has(prompt.toLowerCase())) continue;
        try {
          const added = await participant.addStatement({ session: link, prompt, type: 'binary' });
          if (added.created) outcome.added += 1;
          if (added.created || added.alreadyExists) addedNow.add(prompt.toLowerCase());
        } catch (error) {
          outcome.failed.push(`new: ${describe(error)}`);
        }
      }
    } catch (error) {
      outcome.failed.push(describe(error));
    }
  }
  return outcomes;
};
