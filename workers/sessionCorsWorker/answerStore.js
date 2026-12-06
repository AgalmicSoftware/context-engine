// Answers kept in the session coordinator's own storage, for a session whose
// config says `answerStore: 'coordinator-v1'` (answerStoreBinding.js routes
// them here; every other session keeps its answers in KV, untouched).
//
// Three keys per answer, so one list is one ordered range read:
//   answers-v1:s:{seq}             the log: id, index metadata, list metadata
//   answers-v1:b:{id}              the answer's seq and its stored payload
//   answers-v1:p:{responder}:{seq} one person's answers, in order
// `seq` only rises. A removed answer leaves `{ id, x: 1 }` in the log, so its
// number is never given out again and a reader asking for "everything after
// seq N" also learns what was removed.

import { callAnswerTally, keepsTally, listAnswersByQuestion, noteAnswerChanged } from './answerTally.js';

const LOG = 'answers-v1:s:';
const BODY = 'answers-v1:b:';
const PERSON = 'answers-v1:p:';
const SEQ_DIGITS = 12;
export const ANSWER_LIST_MAX = 1000;
// A payload listing returns whole payloads, so it stays small.
const PAYLOAD_LIST_MAX = 100;
const READ_MAX = 500;
// Log rows one list call may pass over.
const SCAN_MAX = 5000;
// Storage ids run to 161 characters (isSafeCloudflareStorageRefId).
const ID_MAX = 200;
// A SQLite-backed object stores a key and its value of at most 8 MB together.
// A row is measured at two bytes a character, the most its text can take, so
// one that passes always fits: a 2 MiB bundle, stored as about 2.8 MB, counts
// as 5.6 MB.
const ROW_MAX_BYTES = 8_000_000;
const rowFits = (...parts) => 2 * parts.reduce((sum, part) => sum + (typeof part === 'string' ? part.length : JSON.stringify(part ?? null).length), 0) + 1024 <= ROW_MAX_BYTES;

const seqKey = (seq) => String(seq).padStart(SEQ_DIGITS, '0');
const text = (value) => (typeof value === 'string' ? value : '');
const person = (value) => text(value).trim().toLowerCase();
const wholeNumber = (value, fallback, max) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? Math.min(parsed, max) : fallback;
};

const responderOf = (metadata, listMetadata) => {
  if (person(listMetadata?.responder)) return person(listMetadata.responder);
  try { return person(JSON.parse(metadata)?.responder); } catch { return ''; }
};

const lastSeq = async (storage) => {
  const [key] = [...(await storage.list({ prefix: LOG, reverse: true, limit: 1 })).keys()];
  return key ? Number(key.slice(LOG.length)) : 0;
};

// Stores an answer's index metadata, its payload, or both in one step. An id
// stored before keeps its place in the log.
export const putAnswer = (storage, { id, metadata, listMetadata = null, payload }) => storage.transaction(async (transaction) => {
  const body = await transaction.get(`${BODY}${id}`) || { seq: 0, p: null };
  const next = { seq: body.seq, p: payload != null ? payload : body.p };
  if (metadata != null) {
    const responder = responderOf(metadata, listMetadata);
    if (next.seq) {
      const prior = await transaction.get(`${LOG}${seqKey(next.seq)}`);
      if (prior?.r && prior.r !== responder) await transaction.delete(`${PERSON}${prior.r}:${seqKey(next.seq)}`);
      for (const changed of new Set([prior?.r || '', responder])) {
        await noteAnswerChanged(transaction, { seq: next.seq, id, responder: changed, questionId: prior?.lm?.questionId });
      }
    } else {
      next.seq = await lastSeq(transaction) + 1;
    }
    await transaction.put(`${LOG}${seqKey(next.seq)}`, { id, m: metadata, lm: listMetadata, r: responder });
    if (responder) await transaction.put(`${PERSON}${responder}:${seqKey(next.seq)}`, id);
  } else if (body.seq && await keepsTally(transaction)) {
    // A payload stored after its index row changes what a tally read of it.
    const entry = await transaction.get(`${LOG}${seqKey(body.seq)}`);
    await noteAnswerChanged(transaction, { seq: body.seq, id, responder: entry?.r, questionId: entry?.lm?.questionId });
  }
  await transaction.put(`${BODY}${id}`, next);
  return { seq: next.seq };
});

// Removes an answer's index entry, its payload, or both. `found` says whether
// this store held any part of the id.
export const removeAnswer = (storage, { id, index = false, payload = false }) => storage.transaction(async (transaction) => {
  const body = await transaction.get(`${BODY}${id}`);
  if (!body) return { found: false };
  const next = { ...body };
  if (index && body.seq) {
    const key = `${LOG}${seqKey(body.seq)}`;
    const entry = await transaction.get(key);
    if (entry?.r) await transaction.delete(`${PERSON}${entry.r}:${seqKey(body.seq)}`);
    await transaction.put(key, { id, x: 1 });
    await noteAnswerChanged(transaction, { seq: body.seq, id, responder: entry?.r, questionId: entry?.lm?.questionId, removed: true });
    next.seq = 0;
  } else if (payload && body.seq && await keepsTally(transaction)) {
    const entry = await transaction.get(`${LOG}${seqKey(body.seq)}`);
    await noteAnswerChanged(transaction, { seq: body.seq, id, responder: entry?.r, questionId: entry?.lm?.questionId });
  }
  if (payload) next.p = null;
  if (!next.seq && next.p == null) await transaction.delete(`${BODY}${id}`);
  else await transaction.put(`${BODY}${id}`, next);
  return { found: true };
});

// A body exists while either half of an answer remains. Unlike the sequence
// log, this range never contains removed answers.
export const hasStoredAnswer = async (storage) => (await storage.list({ prefix: BODY, limit: 1 })).size > 0;

// Index metadata and payloads by id; null for one this store does not hold.
export const readAnswers = async (storage, { ids = [], payloadIds = [] }) => {
  const wanted = [...new Set([...ids, ...payloadIds])];
  const bodies = new Map(await Promise.all(wanted.map(async (id) => [id, await storage.get(`${BODY}${id}`)])));
  const index = {};
  await Promise.all(ids.map(async (id) => {
    const seq = bodies.get(id)?.seq;
    const entry = seq ? await storage.get(`${LOG}${seqKey(seq)}`) : null;
    index[id] = entry && !entry.x && entry.id === id ? entry.m : null;
  }));
  const payloads = {};
  for (const id of payloadIds) payloads[id] = bodies.get(id)?.p ?? null;
  return { index, payloads };
};

// Up to `limit` log entries after `after`, oldest first: every answer, or one
// person's. `last` is the position to ask from next time; `removed` lists ids
// taken out since `after`. With nothing new this reads no row at all.
export const listAnswers = async (storage, { after = 0, limit = ANSWER_LIST_MAX, responder = '', questions = null }) => {
  // Some questions' answers come from the tally's index as far as it reaches.
  const indexed = questions && !person(responder) ? await listAnswersByQuestion(storage, { after, limit, questions }) : null;
  if (indexed) return indexed;
  const from = seqKey(after);
  const rows = [];
  const removed = [];
  let last = after;
  let scanned = 0;
  const take = (seq, entry) => {
    last = seq;
    if (!entry) return;
    if (entry.x) removed.push(entry.id);
    else rows.push({ seq, id: entry.id, m: entry.m, lm: entry.lm ?? null });
  };
  const who = person(responder);
  if (who) {
    const prefix = `${PERSON}${who}:`;
    const listed = await storage.list({ prefix, startAfter: `${prefix}${from}`, limit: limit + 1 });
    scanned = listed.size;
    const seqs = [...listed.keys()].slice(0, limit).map((key) => Number(key.slice(prefix.length)));
    const entries = await Promise.all(seqs.map((seq) => storage.get(`${LOG}${seqKey(seq)}`)));
    seqs.forEach((seq, at) => take(seq, entries[at]));
  } else {
    // Removed answers occupy log positions but do not fill a page. A long
    // run of removals may return an empty page with a continuation.
    for (let looked = 0; looked < SCAN_MAX;) {
      const want = limit - rows.length;
      const listed = await storage.list({ prefix: LOG, startAfter: `${LOG}${seqKey(last)}`, limit: want + 1 });
      for (const [key, entry] of [...listed].slice(0, want)) take(Number(key.slice(LOG.length)), entry);
      looked += Math.min(listed.size, want);
      if (listed.size <= want) return { rows, removed, last, complete: true };
      if (rows.length >= limit) break;
    }
    // `scanned` tells a list by question that an index would have saved this walk.
    return { rows, removed, last, complete: false, ...(questions ? { scanned: true } : {}) };
  }
  // One row past the page says whether more follow, so a full last page ends the list.
  return { rows, removed, last, complete: scanned <= limit };
};

// Ids that hold a payload, in id order, for a backup's payload listing.
export const listAnswerPayloadIds = async (storage, { after = '', limit = PAYLOAD_LIST_MAX }) => {
  const listed = await storage.list({ prefix: BODY, ...(after ? { startAfter: `${BODY}${after}` } : {}), limit: limit + 1 });
  const keys = [...listed.keys()].slice(0, limit);
  return {
    ids: keys.filter((key) => listed.get(key)?.p != null).map((key) => key.slice(BODY.length)),
    last: keys.length ? keys.at(-1).slice(BODY.length) : after,
    complete: listed.size <= limit,
  };
};

const idList = (value) => (Array.isArray(value) && value.length <= READ_MAX && value.every((id) => text(id) && id.length <= ID_MAX) ? value : null);

// One call on the store, from the Worker (through the coordinator's fetch) or
// from work already running inside the coordinator.
export const callAnswerStore = async (storage, operation, payload = {}) => {
  const id = text(payload.id);
  if (operation === 'put') {
    if (!id || id.length > ID_MAX || (payload.metadata == null && payload.payload == null) ||
        (payload.metadata != null && typeof payload.metadata !== 'string') ||
        (payload.payload != null && typeof payload.payload !== 'string')) return null;
    // Sending it again would never work, so the caller is told it is too large rather than to retry.
    if (!rowFits(payload.payload) || !rowFits(payload.metadata, payload.listMetadata)) return { tooLarge: true };
    return putAnswer(storage, { id, metadata: payload.metadata, listMetadata: payload.listMetadata ?? null, payload: payload.payload });
  }
  if (operation === 'remove') {
    if (!id || id.length > ID_MAX) return null;
    return removeAnswer(storage, { id, index: payload.index === true, payload: payload.payload === true });
  }
  if (operation === 'read') {
    const ids = idList(payload.ids ?? []);
    const payloadIds = idList(payload.payloadIds ?? []);
    return ids && payloadIds ? readAnswers(storage, { ids, payloadIds }) : null;
  }
  if (operation === 'list') {
    const questions = payload.questions === undefined ? null : idList(payload.questions);
    if (payload.questions !== undefined && !questions) return null;
    return listAnswers(storage, {
      after: wholeNumber(payload.after, 0, Number.MAX_SAFE_INTEGER),
      limit: Math.max(1, wholeNumber(payload.limit, ANSWER_LIST_MAX, ANSWER_LIST_MAX)),
      responder: payload.responder,
      questions,
    });
  }
  const tally = callAnswerTally(storage, operation, payload);
  if (tally !== undefined) return tally;
  if (operation === 'list-payloads') {
    return listAnswerPayloadIds(storage, {
      after: text(payload.after).slice(0, ID_MAX),
      limit: Math.max(1, wholeNumber(payload.limit, PAYLOAD_LIST_MAX, PAYLOAD_LIST_MAX)),
    });
  }
  return null;
};

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const dispatchAnswerStore = async (coordinator, operation, payload) => {
  const result = await callAnswerStore(coordinator.state.storage, operation, payload || {});
  return result ? json({ ok: true, ...result }) : json({ error: 'Invalid answer store request.' }, 400);
};
