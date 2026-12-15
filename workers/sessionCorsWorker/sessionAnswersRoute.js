// POST /storage/answers: one page of a session's answers with their stored
// records, for a signed-in reader whose own software works over them. No model
// is asked and no key is used.
//
// It shows nothing a reader could not already fetch. A page is the answer
// list (/storage/list) joined to a batch read (/storage/read-batch), each
// called as the storage route calls it, so results visibility, the session's
// gate, groups and each answer's own rule decide every row exactly as they do
// there, in either answer format. On top of that a session can turn it off
// (`answersPull: false`; a config that says nothing has it on), and it leaves
// out the answers of anyone
// who turned the Session Agent's use of their answers off.
//
// `questionIds` narrows a page to those questions' answers. Each answer's
// list entry names its question (a single answer stored in the clear), so
// other questions' records are never read; an entry that names none is read
// and matched on its record.

import { answerQuestionKey } from './answerTally.js';

export const SESSION_ANSWERS_PATH = '/storage/answers';
// An older Worker has no such route and refuses the setting on save.
export const SESSION_ANSWERS_FEATURE = 'session_answers_pull';
export const SESSION_ANSWERS_PAGE = Object.freeze({ default: 200, max: 500 });
// The most ids one batch read takes.
const READ_BATCH = 100;
const CURSOR_CHARS = 2048;
// The most questions one page may be limited to, and the longest id taken.
export const SESSION_ANSWERS_QUESTIONS = 100;
const QUESTION_ID_CHARS = 200;
const questionKey = answerQuestionKey;
// With `questionIds`, the answer list is still read in its own order and the
// other questions' rows passed over. A session whose coordinator keeps its
// answers lists them by question from its tally's index once that is built
// (answerTally.js); until then, and in every other session, one call lists on
// until it has `limit` rows or has made this many list calls, so it passes
// over at most this many times `limit` rows, and then hands back the list's
// cursor for the next call.
export const SESSION_ANSWERS_SCAN_LISTS = 5;
// The most record text one page carries, as one batch read's own bound: past
// it the rest answer 413, to be read on their own, so a page of the largest
// records cannot exhaust the Worker's memory.
export const SESSION_ANSWERS_PAGE_BYTES = 8 * 1024 * 1024;

// On unless the session says no, so a config stored before the setting existed has it on.
export const answersPullOn = (config) => config?.answersPull !== false;

const lower = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const PRIVATE = { 'Cache-Control': 'private, no-store' };

/**
 * `list(query)` and `readBatch(ids)` answer as /storage/list and
 * /storage/read-batch do for this reader. `readOptOuts()` resolves to
 * `{ ok, body: { addresses } }`. `json(body, status, headers)` builds the reply.
 */
export const sessionAnswersPage = async ({ request, config, address, baseHeaders, json, list, readBatch, readOptOuts }) => {
  const reply = (body, status = 200) => json(body, status, { ...Object.fromEntries(new Headers(baseHeaders || {})), ...PRIVATE });
  if (!answersPullOn(config)) {
    return reply({ error: 'This session has turned off reading answers as data.', reason: 'answers_pull_off' }, 403);
  }
  const reader = lower(address);
  if (!reader) return reply({ error: 'Sign in to read answers as data.', reason: 'answers_pull_sign_in_required' }, 401);
  let body = null;
  try {
    const raw = await request.text();
    body = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'Invalid JSON.' }, 400);
  const { cursor = '', limit = SESSION_ANSWERS_PAGE.default, questionIds } = body;
  if (questionIds !== undefined && (!Array.isArray(questionIds) || !questionIds.length || questionIds.length > SESSION_ANSWERS_QUESTIONS ||
      !questionIds.every((id) => typeof id === 'string' && id.trim() && id.length <= QUESTION_ID_CHARS))) {
    return reply({ error: `questionIds must list 1 to ${SESSION_ANSWERS_QUESTIONS} question ids.` }, 400);
  }
  const wanted = questionIds ? new Set(questionIds.map(questionKey)) : null;
  if (typeof cursor !== 'string' || cursor.length > CURSOR_CHARS) return reply({ error: 'cursor must be the text an earlier page gave.' }, 400);
  if (!Number.isInteger(limit) || limit < 1 || limit > SESSION_ANSWERS_PAGE.max) {
    return reply({ error: `limit must be a whole number from 1 to ${SESSION_ANSWERS_PAGE.max}.` }, 400);
  }

  const optOuts = await readOptOuts();
  if (!optOuts?.ok || !Array.isArray(optOuts.body?.addresses)) {
    return reply({ error: 'Who keeps their answers out of agents’ reading couldn’t be read just now. Try again shortly.' }, 503);
  }
  const optedOut = new Set(optOuts.body.addresses.map(lower));

  const leftOut = { optedOut: 0, withoutAuthor: 0 };
  const rows = [];
  const removedIds = [];
  let at = cursor;
  let page = null;
  for (let lists = 0; lists < (wanted ? SESSION_ANSWERS_SCAN_LISTS : 1) && rows.length < limit; lists += 1) {
    // Never more rows than the page still has room for, so the list's cursor is exactly where this page stopped.
    const query = new URLSearchParams({ resource: 'responses', limit: String(limit - rows.length) });
    if (at) query.set('cursor', at);
    const listed = await list(query.toString(), wanted ? [...wanted] : null);
    // The list's own refusal, as it gives it: who may list answers is its decision.
    if (!listed.ok) {
      // A later list that fails ends the page at the rows already gathered; the cursor still points at that list.
      if (lists) break;
      return reply(await listed.json().catch(() => ({ error: 'Answers could not be listed.' })), listed.status);
    }
    page = await listed.json();
    if (Array.isArray(page.removedIds)) removedIds.push(...page.removedIds);
    for (const item of Array.isArray(page.items) ? page.items : []) {
      const id = typeof item?.storageRef?.id === 'string' ? item.storageRef.id : '';
      if (!id || item.hidden === true) continue;
      const question = questionKey(item.metadata?.questionId);
      if (wanted && question && !wanted.has(question)) continue;
      const participant = lower(item.metadata?.responder);
      // An answer that names no author can't be checked against the opt-outs.
      if (!participant) leftOut.withoutAuthor += 1;
      else if (optedOut.has(participant) && participant !== reader) leftOut.optedOut += 1;
      else rows.push({ id, participant, createdAt: typeof item.metadata?.createdAt === 'string' ? item.metadata.createdAt : '', unmatched: !!wanted && !question });
    }
    at = typeof page.cursor === 'string' ? page.cursor : '';
    if (page.listComplete === true || !at) break;
  }

  const read = new Map();
  let textChars = 0;
  for (let start = 0; start < rows.length; start += READ_BATCH) {
    const ids = rows.slice(start, start + READ_BATCH).map((row) => row.id);
    if (textChars >= SESSION_ANSWERS_PAGE_BYTES) {
      for (const id of ids) read.set(id, { id, status: 413, error: 'This page is full; read this answer on its own.' });
      continue;
    }
    const batch = await readBatch(ids);
    if (!batch.ok) return reply(await batch.json().catch(() => ({ error: 'Answers could not be read.' })), batch.status);
    for (const item of (await batch.json())?.items || []) {
      // Past the bound mid-batch, the rest of that batch is dropped too.
      const full = textChars >= SESSION_ANSWERS_PAGE_BYTES;
      read.set(item?.id, full ? { id: item?.id, status: 413, error: 'This page is full; read this answer on its own.' } : item);
      if (!full) textChars += typeof item?.text === 'string' ? item.text.length : 0;
    }
  }
  // An entry that named no question is kept if its record names a wanted one.
  const asksWanted = (text) => {
    try {
      const record = JSON.parse(text);
      return wanted.has(questionKey(record?.questionId || record?.questionID));
    } catch {
      return false;
    }
  };
  return reply({
    // `text` is the stored record as /storage/read gives it; a row that could
    // not be read carries the status and error a read of it would.
    items: rows.flatMap(({ unmatched, ...row }) => {
      const item = read.get(row.id);
      const readable = item?.status === 200 && typeof item.text === 'string';
      // One that could not be read stays, with its status, so the reader can read it alone rather than lose it.
      if (unmatched && readable && !asksWanted(item.text)) return [];
      return [readable
        ? { ...row, status: 200, text: item.text }
        : { ...row, status: Number(item?.status) || 503, error: typeof item?.error === 'string' ? item.error : 'This answer could not be read.' }];
    }),
    cursor: page.listComplete === true ? null : at || null,
    listComplete: page.listComplete === true,
    ...(typeof page.resumeCursor === 'string' ? { resumeCursor: page.resumeCursor } : {}),
    ...(removedIds.length ? { removedIds } : {}),
    leftOut,
  });
};
