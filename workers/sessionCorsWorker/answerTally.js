// A running tally over the answers a session's coordinator keeps
// (answerStore.js), so a results view can count and sample a session too large
// to read whole. It holds only what resultsTally.js decided about each answer,
// by the same rules the whole read applies; nothing here reads a payload, a
// question or the session's config.
//
// The tally is folded from the answer log in steps, never by an upload: a
// session that no view found too large has no row here. Rows:
//   tally-v1:meta                    where the fold stands, and the totals
//   tally-v1:x:{seq}:{person}        an answer removed or rewritten in place since it was folded
//   tally-v1:i:{question}\t{seq}     the log by question, for a list of some questions' answers
//   tally-v1:d:l:{person}\t{question} that person's latest answer to the question
//   tally-v1:d:e:{person}\t{id}      an answer that takes no part in choosing the latest
//   tally-v1:d:q:{question}          the question's counts
//   tally-v1:d:p:{person}            how many of the person's answers count
//   tally-v1:d:h:{question}\t{text}\t{hash}\t{person}  counted answers in a fixed
//                                    random order, so the first K are a sample
// Everything under `d:` depends on the session's questions and audience, named
// by `sig`; when that changes it is cleared and folded again from the start.

const META = 'tally-v1:meta';
const JOURNAL = 'tally-v1:x:';
const BY_QUESTION = 'tally-v1:i:';
const DATA = 'tally-v1:d:';
const LATEST = `${DATA}l:`;
const LEFT_OUT = `${DATA}e:`;
const QUESTION = `${DATA}q:`;
const PERSON = `${DATA}p:`;
const ORDER = `${DATA}h:`;
const LOG = 'answers-v1:s:';
const PERSON_LOG = 'answers-v1:p:';

const seqKey = (seq) => String(seq).padStart(12, '0');
const part = (value) => encodeURIComponent(typeof value === 'string' ? value : '');
const pairKey = (person, question) => `${part(person)}\t${part(question)}`;
const orderKey = (question, row, person) => `${ORDER}${part(question)}\t${row.w ? 1 : 0}\t${row.h}\t${part(person)}`;
// An answer's list entry holds its question id cut to this length, so ids are compared that far.
export const answerQuestionKey = (value) => (typeof value === 'string' ? value.trim().slice(0, 128).toLowerCase() : '');

export const TALLY_STEP_ROWS = 500;
export const TALLY_ALARM_SOON_MS = 2 * 60_000;
const CLEAR_ROWS = 2000;
const JOURNAL_PAGE = 50;
// One person's stored answers a recount reads; the upload limits keep a person far below it.
const PERSON_VERSIONS = 5000;
export const TALLY_PEOPLE_MAX = 20_000;
const PEOPLE_READ = 2000;
const SAMPLE_MAX = 500;

const emptyMeta = (sig = '', indexed = 0) => ({ sig, at: 0, indexed, pairs: 0, responses: 0, excluded: 0, locked: 0, people: 0, clearing: true });
const lastSeq = async (storage) => {
  const [key] = [...(await storage.list({ prefix: LOG, reverse: true, limit: 1 })).keys()];
  return key ? Number(key.slice(LOG.length)) : 0;
};

// Called by the answer store, inside its own transaction, when an answer
// already in the log is removed or rewritten. A first upload never calls it.
export const keepsTally = async (transaction) => (await transaction.get(META)) != null;
export const noteAnswerChanged = async (transaction, { seq, id, responder = '', questionId = '', removed = false }) => {
  if (!seq || !(await keepsTally(transaction))) return;
  const key = `${JOURNAL}${seqKey(seq)}:${part(responder)}`;
  // Every question the answer was indexed under since the last fold, so none of those rows is left behind.
  const before = (await transaction.get(key))?.q || [];
  await transaction.put(key, { id, r: responder || '', q: [...new Set([...before, answerQuestionKey(questionId)])], x: removed ? 1 : 0, n: `${Date.now()}:${Math.random()}` });
};

// Where the fold stands. With `sig`, a tally made under another is cleared
// first, a page a call, and `clearing` says more is left.
const tallyStatus = async (storage, { sig, slug } = {}) => {
  let meta = await storage.get(META);
  if (typeof sig === 'string' && (!meta || meta.sig !== sig)) {
    meta = { ...emptyMeta(sig, meta?.indexed || 0), ...(slug || meta?.slug ? { slug: slug || meta.slug } : {}) };
    await storage.put(META, meta);
  }
  if (meta?.clearing && typeof sig === 'string') {
    const stale = [...(await storage.list({ prefix: DATA, limit: CLEAR_ROWS })).keys()];
    if (stale.length) await storage.delete(stale);
    if (stale.length < CLEAR_ROWS) {
      meta = { ...meta, clearing: false };
      await storage.put(META, meta);
    }
  }
  const journal = meta && !meta.clearing
    ? [...(await storage.list({ prefix: JOURNAL, limit: JOURNAL_PAGE }))].map(([key, entry]) => ({ key: key.slice(JOURNAL.length), ...entry }))
    : [];
  return { meta: meta || null, end: await lastSeq(storage), journal };
};

// Asks for a fold: marks the session as one that keeps a tally and wakes the alarm.
const tallyKick = async (storage, { slug = '' } = {}) => {
  const meta = await storage.get(META);
  if (!meta || (slug && !meta.slug)) await storage.put(META, { ...(meta || emptyMeta('', 0)), ...(slug ? { slug } : {}) });
  // An alarm already due within two minutes does the work; it is not brought forward.
  const now = Date.now();
  const scheduled = await storage.getAlarm?.();
  if (!(scheduled > now && scheduled <= now + TALLY_ALARM_SOON_MS)) await storage.setAlarm?.(now);
  return { kicked: true };
};

// The next log rows after `after`, removed ones included, for one fold step.
const tallyRows = async (storage, { after = 0, limit = TALLY_STEP_ROWS }) => {
  const listed = await storage.list({ prefix: LOG, startAfter: `${LOG}${seqKey(after)}`, limit });
  return {
    rows: [...listed].map(([key, entry]) => (entry?.x
      ? { seq: Number(key.slice(LOG.length)), id: entry.id, x: 1 }
      : { seq: Number(key.slice(LOG.length)), id: entry.id, r: entry.r || '', m: entry.m, lm: entry.lm ?? null })),
  };
};

// Every answer one person has in the log now, for a recount.
const tallyVersions = async (storage, { responder = '' }) => {
  const prefix = `${PERSON_LOG}${responder}:`;
  const listed = await storage.list({ prefix, limit: PERSON_VERSIONS + 1 });
  if (listed.size > PERSON_VERSIONS) return { tooMany: true };
  const seqs = [...listed.keys()].map((key) => Number(key.slice(prefix.length)));
  const entries = await Promise.all(seqs.map((seq) => storage.get(`${LOG}${seqKey(seq)}`)));
  return { rows: seqs.flatMap((seq, at) => (entries[at] && !entries[at].x ? [{ seq, id: entries[at].id, r: entries[at].r || '', m: entries[at].m, lm: entries[at].lm ?? null }] : [])) };
};

const newer = (candidate, current) => candidate.t > current.t || (candidate.t === current.t && candidate.id > current.id);

// One step of the fold, whole or not at all. `rev` must be the step the
// folder read its status at: a step another folder applied since makes this
// one stale, so a recount read before that step never overwrites it. An answer
// changed after the status was read leaves its own journal row for the next step.
const tallyApply = (storage, { sig, rev, from, to, entries = [], recounts = [], journal = [] }) => storage.transaction(async (transaction) => {
  const meta = await transaction.get(META);
  if (!meta || meta.clearing || meta.sig !== sig || meta.at !== from || (meta.rev || 0) !== rev) return { stale: true };
  const questions = new Map();
  const people = new Map();
  const question = async (id) => {
    if (!questions.has(id)) questions.set(id, await transaction.get(`${QUESTION}${part(id)}`) || { n: 0, w: 0, v: {} });
    return questions.get(id);
  };
  const person = async (id, digest) => {
    if (!people.has(id)) people.set(id, await transaction.get(`${PERSON}${part(id)}`) || { n: 0, d: digest });
    return people.get(id);
  };
  // Adds (`sign` 1) or takes back (-1) what a latest answer contributes.
  const count = async (responder, questionId, row, sign) => {
    meta.pairs += sign;
    if (!row.in) {
      meta.excluded += sign;
      meta.locked += sign * (row.k || 0);
      return;
    }
    meta.responses += sign;
    const counts = await question(questionId);
    counts.n += sign;
    if (row.commentOnly) counts.commentOnly = (counts.commentOnly || 0) + sign;
    counts.w += sign * (row.w ? 1 : 0);
    for (const choice of row.c || []) {
      counts.v[choice] = (counts.v[choice] || 0) + sign;
      if (!counts.v[choice]) delete counts.v[choice];
    }
    (await person(responder, row.d)).n += sign;
    if (sign > 0) await transaction.put(orderKey(questionId, row, responder), row.id);
    else await transaction.delete(orderKey(questionId, row, responder));
  };
  const leaveOut = async (responder, id, locked, sign) => {
    meta.excluded += sign;
    meta.locked += sign * (locked ? 1 : 0);
    if (sign > 0) await transaction.put(`${LEFT_OUT}${part(responder)}\t${part(id)}`, locked ? 1 : 0);
    else await transaction.delete(`${LEFT_OUT}${part(responder)}\t${part(id)}`);
  };
  const apply = async (entry) => {
    if (entry.x) {
      await transaction.put(`${BY_QUESTION}\t${seqKey(entry.seq)}`, { x: entry.id });
      return;
    }
    await transaction.put(`${BY_QUESTION}${part(entry.lq)}\t${seqKey(entry.seq)}`, entry.id);
    if (entry.q == null) {
      const key = `${LEFT_OUT}${part(entry.r)}\t${part(entry.id)}`;
      if (await transaction.get(key) == null) await leaveOut(entry.r, entry.id, entry.k, 1);
      return;
    }
    const key = `${LATEST}${pairKey(entry.r, entry.q)}`;
    const current = await transaction.get(key);
    if (current && current.id !== entry.id && !newer(entry, current)) return;
    if (current) await count(entry.r, entry.q, current, -1);
    const { seq: _seq, lq: _lq, r: _r, q: _q, ...row } = entry;
    await count(entry.r, entry.q, row, 1);
    await transaction.put(key, row);
  };

  for (const handled of journal) {
    const key = `${JOURNAL}${text(handled.key)}`;
    const noted = await transaction.get(key);
    if (!noted || noted.n !== handled.n) continue;
    const seq = text(handled.key).split(':')[0];
    await transaction.delete(key);
    for (const was of [].concat(noted.q ?? '')) await transaction.delete(`${BY_QUESTION}${part(was)}\t${seq}`);
    // The index follows the log as it stands now.
    const stored = await transaction.get(`${LOG}${seq}`);
    if (stored && !stored.x) await transaction.put(`${BY_QUESTION}${part(answerQuestionKey(stored.lm?.questionId))}\t${seq}`, stored.id);
    else await transaction.put(`${BY_QUESTION}\t${seq}`, { x: noted.id });
    // An answer with no author has no one to recount: it was only ever left
    // out, and the folder sends it again in `entries` if it is still there.
    const orphan = `${LEFT_OUT}\t${part(noted.id)}`;
    const locked = noted.r ? null : await transaction.get(orphan);
    if (locked != null) await leaveOut('', noted.id, locked, -1);
  }
  for (const { r: responder, versions = [] } of recounts) {
    const prefix = `${part(responder)}\t`;
    for (const [key, row] of await transaction.list({ prefix: `${LATEST}${prefix}` })) {
      await count(responder, decodeURIComponent(key.slice(LATEST.length + prefix.length)), row, -1);
      await transaction.delete(key);
    }
    for (const [key, locked] of await transaction.list({ prefix: `${LEFT_OUT}${prefix}` })) {
      await leaveOut(responder, decodeURIComponent(key.slice(LEFT_OUT.length + prefix.length)), locked, -1);
    }
    for (const version of versions) await apply(version);
  }
  for (const entry of entries) await apply(entry);

  for (const [id, counts] of questions) {
    if (counts.n > 0) await transaction.put(`${QUESTION}${part(id)}`, counts);
    else await transaction.delete(`${QUESTION}${part(id)}`);
  }
  for (const [id, kept] of people) {
    const had = (await transaction.get(`${PERSON}${part(id)}`)) != null;
    if (kept.n > 0) await transaction.put(`${PERSON}${part(id)}`, kept);
    else if (had) await transaction.delete(`${PERSON}${part(id)}`);
    meta.people += (kept.n > 0 ? 1 : 0) - (had ? 1 : 0);
  }
  meta.at = to;
  meta.rev = (meta.rev || 0) + 1;
  meta.indexed = Math.max(meta.indexed || 0, to);
  await transaction.put(META, meta);
  return { meta };
});

// The counts, and everyone who has a counted answer.
const tallyRead = async (storage) => {
  const meta = await storage.get(META);
  if (!meta || meta.clearing) return { meta: meta || null };
  if (meta.people > TALLY_PEOPLE_MAX) return { meta, tooMany: true };
  const questions = {};
  for (const [key, counts] of await storage.list({ prefix: QUESTION })) questions[decodeURIComponent(key.slice(QUESTION.length))] = counts;
  const people = [...(await storage.list({ prefix: PERSON, limit: TALLY_PEOPLE_MAX + 1 }))]
    .map(([key, kept]) => ({ r: decodeURIComponent(key.slice(PERSON.length)), d: kept.d }));
  return { meta, questions, people };
};

// Each question's first `perQuestion` counted answers in sample order: among
// those with written text when `written`, else among all.
const tallySample = async (storage, { perQuestion, written }) => {
  const sample = {};
  for (const key of (await storage.list({ prefix: QUESTION })).keys()) {
    const id = decodeURIComponent(key.slice(QUESTION.length));
    const first = async (text) => {
      const prefix = `${ORDER}${part(id)}\t${text}\t`;
      return [...(await storage.list({ prefix, limit: perQuestion }))].map(([orderKeyOf, answerId]) => {
        const [hash, responder] = orderKeyOf.slice(prefix.length).split('\t');
        return { hash, r: decodeURIComponent(responder), id: answerId };
      });
    };
    const rows = written ? await first(1) : [...await first(0), ...await first(1)].sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0)).slice(0, perQuestion);
    sample[id] = rows.map(({ r, id: answerId }) => ({ r, id: answerId }));
  }
  return { sample };
};

// What some people's latest answers contribute, so a reader can leave them out.
const tallyPeople = async (storage, { responders = [] }) => {
  const rows = {};
  for (const responder of responders) {
    const prefix = `${LATEST}${part(responder)}\t`;
    rows[responder] = [...(await storage.list({ prefix }))]
      .filter(([, row]) => row.in)
      .map(([key, row]) => ({ q: decodeURIComponent(key.slice(prefix.length)), c: row.c || [], w: row.w ? 1 : 0, id: row.id,
        ...(row.commentOnly ? { commentOnly: true } : {}) }));
  }
  return { rows };
};

// A page of some questions' answers after `after`, from the index, as
// listAnswers gives it; null where the fold has not reached, and the caller
// scans the log as before. Rows that name no question, and removed ones, are
// in every such list, as they are in a scan.
export const listAnswersByQuestion = async (storage, { after, limit, questions }) => {
  const meta = await storage.get(META);
  const indexed = meta?.indexed || 0;
  if (after >= indexed) return null;
  // An answer changed since the last fold may be indexed under the wrong question until the next.
  if ((await storage.list({ prefix: JOURNAL, limit: 1 })).size) return null;
  const found = new Map();
  let horizon = indexed;
  for (const id of new Set(['', ...questions])) {
    const prefix = `${BY_QUESTION}${part(id)}\t`;
    const listed = [...(await storage.list({ prefix, startAfter: `${prefix}${seqKey(after)}`, end: `${prefix}${seqKey(indexed + 1)}`, limit: limit + 1 }))];
    for (const [key, value] of listed) found.set(Number(key.slice(prefix.length)), value?.x);
    // A full page may hide more of this question past its last row.
    if (listed.length > limit) horizon = Math.min(horizon, Number(listed.at(-1)[0].slice(prefix.length)));
  }
  const rows = [];
  const removed = [];
  let last = after;
  for (const entry of [...found].map(([seq, gone]) => ({ seq, removed: gone })).sort((a, b) => a.seq - b.seq)) {
    if (entry.seq > horizon || rows.length >= limit) break;
    last = entry.seq;
    if (entry.removed) { removed.push(entry.removed); continue; }
    const stored = await storage.get(`${LOG}${seqKey(entry.seq)}`);
    if (!stored || stored.x) continue;
    const named = answerQuestionKey(stored.lm?.questionId);
    if (named && !questions.includes(named)) continue;
    rows.push({ seq: entry.seq, id: stored.id, m: stored.m, lm: stored.lm ?? null });
  }
  // Nothing left in the index: the log past it is scanned on the next call.
  if (rows.length < limit && horizon === indexed) last = indexed;
  return { rows, removed, last, complete: false };
};

const text = (value) => (typeof value === 'string' ? value : '');
const wholeNumber = (value) => (Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null);

// The tally's calls on the answer store, or undefined for another operation.
export const callAnswerTally = (storage, operation, payload = {}) => {
  if (operation === 'tally-status') return tallyStatus(storage, { ...(typeof payload.sig === 'string' ? { sig: payload.sig.slice(0, 200) } : {}), slug: text(payload.slug).slice(0, 200) });
  if (operation === 'tally-kick') return tallyKick(storage, { slug: text(payload.slug).slice(0, 200) });
  if (operation === 'tally-rows') {
    const after = wholeNumber(payload.after);
    return after == null ? null : tallyRows(storage, { after, limit: Math.min(Math.max(1, wholeNumber(payload.limit) || TALLY_STEP_ROWS), TALLY_STEP_ROWS) });
  }
  if (operation === 'tally-versions') return text(payload.responder) ? tallyVersions(storage, { responder: payload.responder.slice(0, 200) }) : null;
  if (operation === 'tally-apply') {
    const from = wholeNumber(payload.from);
    const to = wholeNumber(payload.to);
    const rev = wholeNumber(payload.rev);
    if (!text(payload.sig) || from == null || to == null || rev == null || to < from ||
        ![payload.entries, payload.recounts, payload.journal].every((list) => list === undefined || Array.isArray(list))) return null;
    return tallyApply(storage, { ...payload, from, to, rev });
  }
  if (operation === 'tally-read') return tallyRead(storage);
  if (operation === 'tally-sample') {
    const perQuestion = wholeNumber(payload.perQuestion);
    return perQuestion && perQuestion <= SAMPLE_MAX ? tallySample(storage, { perQuestion, written: payload.written === true }) : null;
  }
  if (operation === 'tally-people') {
    const responders = Array.isArray(payload.responders) && payload.responders.length <= PEOPLE_READ && payload.responders.every((id) => typeof id === 'string' && id.length <= 200)
      ? payload.responders : null;
    return responders ? tallyPeople(storage, { responders }) : null;
  }
  return undefined;
};
