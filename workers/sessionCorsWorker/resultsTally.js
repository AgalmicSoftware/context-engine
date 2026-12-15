// Results views for a session too large to read whole. Where the whole read
// (resultsAnalysisGeneration.js) refuses for size and the session's
// coordinator keeps its answers, a view reads a running tally instead: exact
// counts, and a fixed-order sample of each question's answers.
//
// A session the whole read can read never comes here. Every row is kept or
// left out by the whole read's own steps, so both agree on each answer; the
// coordinator (answerTally.js) only adds up what those steps decided.
//
// The tally is folded from the answer log by whoever needs it: a view folds a
// few steps in its own request, and the coordinator's alarm carries a long
// backlog. Uploads take no part.

import { sha256Hex, stableCanonicalSerialize } from '../shared/deployHelperCore.mjs';
import {
  analysisContext, analysisSnapshot, answerSlices, answersHiddenQuestion, includedResponse, readQuestionsAndHiddenIds,
  readsAnswerPayload, responseCandidate, storedPayloadReader, storedResponseRow,
} from './resultsAnalysisGeneration.js';
import { TALLY_STEP_ROWS, answerQuestionKey } from './answerTally.js';
import { buildSessionIdOf } from './answerVersionStamp.js';
import { blockedQuestionIds } from './blockedQuestionIds.js';
import { normalizeWorkerSessionSlug, sessionSlugStorageKey } from './sessionSlugResolution.js';
import { resolveConfiguredPayloadAccessValue } from './storageAudience.js';
import { getStorageIndexBinding } from './storageKvBindings.js';
import { RESULTS_ANALYSIS_SCAN_LIMITS, RESULTS_BUILD_PAYLOAD_BYTES, createResultsAnalysisScanBudget, isStorageReadLimitError } from './storageScanBudget.js';

// Answers of each question a build samples: what an atlas question call reads.
export const TALLY_SAMPLE_PER_QUESTION = 200;
// Sampled answers a build reads in all; a session of many questions takes fewer of each.
const TALLY_SAMPLE_ROWS = 8000;
// Written answers of each question the Session Agent samples, and in all.
const TALLY_WRITTEN_PER_QUESTION = 50;
const TALLY_WRITTEN_ROWS = 2000;
const SAMPLE_FLOOR = 10;
// Fold steps a view runs itself before it says the count is still being made.
const INLINE_STEPS = 4;
const READ_IDS = 500;
// People whose answers a reader may leave out of the counts one by one.
export const TALLY_LEFT_OUT_PEOPLE = 2000;

const ADDRESS = /^0x[0-9a-f]{40}$/;
const trim = (value) => (typeof value === 'string' ? value.trim() : '');

export const TALLY_PREPARING = Object.freeze({
  ok: false, status: 503, reason: 'results_tally_preparing',
  error: 'This session stores more answers than a results view reads at once, so they are being counted first. Try again in a few minutes.',
});
const UNAVAILABLE = Object.freeze({
  ok: false, status: 503, reason: 'results_analysis_snapshot_unavailable',
  error: 'The complete results snapshot could not be read. No report was generated; the last successful report is unchanged. Retry after storage is available.',
});
class TallyUnsupported extends Error {}

// Types whose answers are options chosen, which a reader counts.
export const COUNTED_TYPES = new Set(['binary', 'rating', 'multichoice']);
// One kept answer as the Session Agent reads it: the options chosen, and what was written.
export const memberAnswer = (response, counted) => {
  const given = (Array.isArray(response.answer) ? response.answer : [response.answer]).map(trim).filter(Boolean);
  const comment = trim(response.additional);
  return counted
    ? { choices: given, text: comment }
    : { choices: [], text: [given.join('; '), comment].filter(Boolean).join(' — ') };
};

// Names everything the choice to keep or leave out an answer depends on. A
// tally made under another signature is folded again from the start.
const tallySignature = async ({ slug, config, questions, hiddenQuestionIds }) => `sha256:${await sha256Hex(stableCanonicalSerialize({
  version: 2, // Distinguish comment-only submissions from answers in exact counts.
  slug: normalizeWorkerSessionSlug(slug || config?.slug),
  sessionId: buildSessionIdOf(config),
  blocked: blockedQuestionIds(config),
  hidden: [...hiddenQuestionIds].sort(),
  audience: resolveConfiguredPayloadAccessValue(config) ?? null,
  questions: questions.map(({ prompt: _prompt, tags: _tags, ...kept }) => kept),
}))}`;

const parseMetadata = (value) => {
  try { return JSON.parse(value); } catch { return null; }
};

// What the tally keeps of one stored answer, decided by the whole read's steps.
const tallyEntry = async ({ row, metadata, readPayload, context, budget }) => {
  const base = { seq: row.seq, id: row.id, r: row.r, lq: answerQuestionKey(row.lm?.questionId) };
  if (answersHiddenQuestion(metadata, context.hiddenQuestionIds)) return { ...base, k: 0 };
  const stored = await storedResponseRow({ metadata, readPayload, config: context.config, budget });
  if (!stored.row) return { ...base, k: stored.locked };
  const candidate = await responseCandidate(stored.row, context, { requireKnownQuestion: true });
  if (!candidate) return { ...base, k: 0 };
  // The log files an answer under its author and id; a build must count it under the same.
  if (candidate.participantSource.toLowerCase() !== row.r || candidate.storageRefId !== row.id) throw new TallyUnsupported();
  const latest = { ...base, q: candidate.questionId, t: candidate.rowTime, d: candidate.participantKey };
  const kept = includedResponse(candidate, context, true);
  if (!kept.included) return { ...latest, in: 0, k: kept.locked };
  const counted = COUNTED_TYPES.has(context.questionMap.get(candidate.questionId)?.type);
  const answer = memberAnswer({ answer: kept.included.answer, additional: kept.included.additionalComments }, counted);
  return {
    ...latest, in: 1, ...(!kept.included.answer.length ? { commentOnly: true } : {}),
    w: answer.text ? 1 : 0, ...(counted ? { c: answer.choices } : {}),
    h: (await sha256Hex(`${candidate.questionId}\n${candidate.participantKey}`)).slice(0, 16),
  };
};

// The answers of a slice whose stored bytes a build reads.
const payloadsToRead = (slice, context) => slice.map(({ metadata }) => metadata)
  .filter((metadata) => readsAnswerPayload(metadata) && !answersHiddenQuestion(metadata, context.hiddenQuestionIds));

const sliceBudget = () => createResultsAnalysisScanBudget({ payloadBytes: RESULTS_BUILD_PAYLOAD_BYTES });
// Log rows as tally entries, read a slice at a time as a build reads answers.
const tallyEntries = async ({ env, index, slug, context, rows }) => {
  const entries = [];
  const parsed = rows.map((row) => ({ row, metadata: row.x ? null : parseMetadata(row.m) }));
  for (const slice of answerSlices(parsed)) {
    const budget = sliceBudget();
    const readPayload = await storedPayloadReader({ env, index, slug, budget })(payloadsToRead(slice, context));
    for (const { row, metadata } of slice) {
      entries.push(row.x ? { seq: row.seq, id: row.id, x: 1 } : await tallyEntry({ row, metadata, readPayload, context, budget }));
    }
  }
  return entries;
};

// Folds the answer log into the tally, at most `steps` steps of 500 answers.
// `ready` says the tally has reached the end of the log.
const advanceTally = async ({ env, index, slug, context, sig, steps }) => {
  const ask = (operation, payload) => index.askAnswerStore(slug, operation, payload);
  for (let step = 0; ; step += 1) {
    const { meta, end, journal } = await ask('tally-status', { sig, slug: sessionSlugStorageKey(slug) });
    if (!meta.clearing && meta.at >= end && !journal.length) return { ready: true, meta };
    if (step >= steps) return { ready: false, meta };
    if (meta.clearing) continue;
    // Whoever had an answer removed or rewritten is counted again from all their answers.
    const recounts = [];
    for (const responder of new Set(journal.map((noted) => noted.r).filter(Boolean))) {
      const versions = await ask('tally-versions', { responder });
      if (versions.tooMany) throw new TallyUnsupported();
      recounts.push({ r: responder, versions: await tallyEntries({ env, index, slug, context, rows: versions.rows }) });
    }
    // A rewritten answer with no author is filed again as it stands now.
    const orphans = [];
    for (const noted of journal.filter((entry) => !entry.r && !entry.x)) {
      const seq = Number(noted.key.split(':')[0]);
      const [row] = (await ask('tally-rows', { after: seq - 1, limit: 1 })).rows;
      if (row?.seq === seq && !row.x && !row.r) orphans.push(row);
    }
    const listed = meta.at < end ? (await ask('tally-rows', { after: meta.at, limit: TALLY_STEP_ROWS })).rows : [];
    // One slice a step: what a build reads of answers at once.
    const [first = []] = answerSlices(listed.map((row) => ({ row, metadata: row.x ? null : parseMetadata(row.m) })));
    const entries = await tallyEntries({ env, index, slug, context, rows: [...orphans, ...first.map(({ row }) => row)] });
    await ask('tally-apply', {
      sig, rev: meta.rev || 0, from: meta.at, to: first.length ? first.at(-1).row.seq : meta.at, entries, recounts,
      journal: journal.map(({ key, n }) => ({ key, n })),
    });
  }
};

const tallyContext = async ({ env, index, slug, config }) => {
  const { questions, hiddenQuestionIds } = await readQuestionsAndHiddenIds({ env, index, slug, config, budget: sliceBudget() });
  return {
    context: { ...analysisContext({ questions, slug, config }), hiddenQuestionIds },
    sig: await tallySignature({ slug, config, questions, hiddenQuestionIds }),
  };
};

/**
 * Folds a session's tally on from the coordinator's alarm, for as long as
 * `steps` allows. `more` says the log holds answers it has not reached.
 */
export const foldSessionTally = async ({ env, slug, config, steps = 20 }) => {
  const index = getStorageIndexBinding(env);
  if (!index?.keepsAnswers?.(slug)) return { more: false };
  try {
    const advanced = await advanceTally({ env, index, slug, steps, ...await tallyContext({ env, index, slug, config }) });
    return { more: !advanced.ready };
  } catch (error) {
    // An answer the tally cannot file, or one too large to read, stays so: folding again would not help.
    const final = error instanceof TallyUnsupported || isStorageReadLimitError(error);
    return { more: !final, failed: !final };
  }
};

const sampleSize = (questionCount, { written }) => {
  const [each, all] = written ? [TALLY_WRITTEN_PER_QUESTION, TALLY_WRITTEN_ROWS] : [TALLY_SAMPLE_PER_QUESTION, TALLY_SAMPLE_ROWS];
  return Math.max(SAMPLE_FLOOR, Math.min(each, Math.floor(all / Math.max(1, questionCount))));
};

/**
 * A results source from the tally, shaped as the whole read's: every count
 * covers every answer, and `snapshot.responses` and the AI's input hold a
 * sample (`counts.sampledResponseCount` of `counts.responseCount`). `sample`
 * is 'written' for a sample of answers with written text only or 'counts'
 * for readers that need only exact totals, with no sample. Null where the
 * tally cannot serve the session, and the whole read's refusal stands.
 */
export const loadTallyResultsSource = async ({ env, slug, config, sample, perQuestion, steps = INLINE_STEPS, onlyOverRows = false } = {}) => {
  const index = getStorageIndexBinding(env);
  if (!index?.keepsAnswers?.(slug) || typeof index.askAnswerStore !== 'function') return null;
  const ask = (operation, payload) => index.askAnswerStore(slug, operation, payload);
  try {
    const { context, sig } = await tallyContext({ env, index, slug, config });
    const advanced = await advanceTally({ env, index, slug, context, sig, steps });
    if (!advanced.ready) {
      await ask('tally-kick', { slug: sessionSlugStorageKey(slug) });
      return TALLY_PREPARING;
    }
    // Asked ahead of the whole read: only where that read must still refuse.
    if (onlyOverRows && !(advanced.meta.pairs > RESULTS_ANALYSIS_SCAN_LIMITS.rows)) return null;
    const read = await ask('tally-read');
    if (read.tooMany) return null;
    if (!read.meta || read.meta.clearing || read.meta.sig !== sig) return TALLY_PREPARING;
    const written = sample === 'written';
    const each = sample === 'counts' ? 0 : perQuestion || sampleSize(Object.keys(read.questions).length, { written });
    const sampled = each ? (await ask('tally-sample', { perQuestion: each, written })).sample : {};

    // Each sampled answer is read and checked again as a build reads it, so
    // one replaced or withdrawn since it was folded drops out.
    const wanted = Object.entries(sampled).flatMap(([questionId, rows]) => rows.map((row) => ({ ...row, questionId })));
    const stored = new Map();
    for (let start = 0; start < wanted.length; start += READ_IDS) {
      const { index: found } = await ask('read', { ids: wanted.slice(start, start + READ_IDS).map((row) => row.id) });
      for (const [id, metadata] of Object.entries(found)) if (metadata != null) stored.set(id, parseMetadata(metadata));
    }
    const budget = sliceBudget();
    const includedRows = [];
    const sources = new Map(read.people.map((person) => [person.d, person.r]));
    for (const slice of answerSlices(wanted.filter((row) => stored.get(row.id)).map((row) => ({ ...row, metadata: stored.get(row.id) })))) {
      budget.rows(slice.length);
      const readPayload = await storedPayloadReader({ env, index, slug, budget })(payloadsToRead(slice, context));
      for (const { metadata, questionId } of slice) {
        if (answersHiddenQuestion(metadata, context.hiddenQuestionIds)) continue;
        const answer = await storedResponseRow({ metadata, readPayload, config, budget });
        const candidate = answer.row ? await responseCandidate(answer.row, context, { requireKnownQuestion: true }) : null;
        const kept = candidate?.questionId === questionId && sources.has(candidate.participantKey) ? includedResponse(candidate, context, true) : null;
        if (kept?.included) includedRows.push(kept.included);
      }
    }
    const snapshot = analysisSnapshot({
      includedRows, context,
      participantDigests: read.people.map((person) => person.d).sort(),
      participantSources: sources,
      excludedCount: read.meta.excluded,
      lockedCount: read.meta.locked,
      answeredQuestionIds: new Set(Object.keys(read.questions)),
    });
    return {
      ok: true,
      ...snapshot,
      counts: { ...snapshot.counts, responseCount: read.meta.responses, sampledResponseCount: snapshot.counts.responseCount },
      tally: { questions: read.questions, people: new Set(read.people.map((person) => person.r)), perQuestion: each, written },
    };
  } catch (error) {
    if (isStorageReadLimitError(error) || error instanceof TallyUnsupported) return null;
    return UNAVAILABLE;
  }
};

// Sessions this isolate has seen refuse the whole read, per env, by slug key:
// their next view asks the tally first rather than list the whole log to be refused.
const large = new WeakMap();
const knownLarge = (env, slug) => !!large.get(env)?.has(sessionSlugStorageKey(slug));
const noteLarge = (env, slug) => {
  if (!env || typeof env !== 'object') return;
  if (!large.has(env)) large.set(env, new Set());
  large.get(env).add(sessionSlugStorageKey(slug));
};

/**
 * The tally's source ahead of the whole read, only for a session already seen
 * to refuse it and only while the tally itself shows the whole read must
 * refuse: more latest answers than it reads rows. Null otherwise.
 */
export const tallySourceBeforeWholeRead = async (args = {}) => {
  const { env, slug } = args;
  if (!knownLarge(env, slug)) return null;
  try {
    const { meta } = await getStorageIndexBinding(env).askAnswerStore(slug, 'tally-status');
    return meta?.pairs > RESULTS_ANALYSIS_SCAN_LIMITS.rows ? await loadTallyResultsSource({ ...args, onlyOverRows: true }) : null;
  } catch {
    return null;
  }
};

/** The tally's source once the whole read has refused for size; null to let that refusal stand. */
export const tallySourceAfterRefusal = async (args = {}) => {
  const source = await loadTallyResultsSource(args);
  if (source) noteLarge(args.env, args.slug);
  return source;
};

// Count only current answers with an address whose owner has not opted out.
// Both the Session Agent and Agent HTTP use these exact counts on large sessions.
export const eligibleTallyCounts = async ({ env, slug, source, optedOut, answersOnly = false }) => {
  const { people } = source.tally;
  const addressless = [...people].filter((person) => !ADDRESS.test(person));
  const out = [...optedOut].filter((person) => people.has(person));
  if (addressless.length + out.length > TALLY_LEFT_OUT_PEOPLE) return null;
  const leftOut = { optedOut: 0, withoutAddress: 0, belowMinAnswers: 0 };
  // The Session Agent also reads comments. Agent HTTP counts nonblank answers only,
  // just like the full read, including when applying the minimum group size.
  const counts = new Map(Object.entries(source.tally.questions).map(([id, kept]) => [
    id, { n: kept.n - (answersOnly ? kept.commentOnly || 0 : 0), v: { ...kept.v } },
  ]));
  if (addressless.length + out.length) {
    const { rows } = await getStorageIndexBinding(env).askAnswerStore(slug, 'tally-people', { responders: [...out, ...addressless] });
    for (const [person, answers] of Object.entries(rows)) {
      for (const answer of answers) {
        const kept = counts.get(answer.q);
        if (!kept || (answersOnly && answer.commentOnly)) continue;
        kept.n -= 1;
        for (const choice of answer.c) kept.v[choice] = (kept.v[choice] || 0) - 1;
        leftOut[ADDRESS.test(person) ? 'optedOut' : 'withoutAddress'] += 1;
      }
    }
  }
  return { counts, leftOut };
};

/**
 * Members' answers by question for the Session Agent, from a tally source:
 * exact counts with opted-out and address-less people taken out one by one,
 * and the sampled written answers of everyone else. Null when more people
 * must be left out than it reads, and the whole read's refusal stands.
 *
 * A group's `answers` stand for every answer counted: the sampled ones are
 * those people's own, with their text, and the rest carry only options chosen,
 * as shared rows, so the prompt counts them as it counts a whole read's.
 */
export const memberAnswersFromTally = async ({ env, slug, source, questions, optedOut, minAnswers, ids }) => {
  const filtered = await eligibleTallyCounts({ env, slug, source, optedOut });
  if (!filtered) return null;
  const { counts, leftOut } = filtered;
  const sampled = new Map();
  source.snapshot.responses.forEach((response) => {
    const from = source.participantAddresses?.get(response.participantId);
    if (!from || optedOut.has(from)) return;
    sampled.set(response.questionId, [...(sampled.get(response.questionId) || []), response]);
  });
  const answered = questions.filter((question) => counts.get(question.id)?.n > 0);
  const kept = answered.filter((question) => counts.get(question.id).n >= minAnswers);
  leftOut.belowMinAnswers = answered.length - kept.length;
  return {
    groups: kept.map((question) => {
      const { n, v } = counts.get(question.id);
      const counted = COUNTED_TYPES.has(question.type);
      const own = (sampled.get(question.id) || []).map((response) => memberAnswer(response, counted)).filter((answer) => answer.text).slice(0, n);
      // What the other people chose: each option's count less the sampled people's own.
      const left = new Map(Object.entries(v));
      own.forEach((answer) => answer.choices.forEach((choice) => left.set(choice, (left.get(choice) || 0) - 1)));
      const others = n - own.length;
      // Each option goes to as many rows as chose it, dealt round the rows in
      // turn, so no row holds an option twice and a question of one choice
      // each gets one option a row.
      const rows = Array.from({ length: others }, () => []);
      let at = 0;
      for (const [choice, count] of [...left].filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1])) {
        for (let dealt = 0; dealt < Math.min(count, others); dealt += 1, at += 1) rows[at % others].push(choice);
      }
      const shared = new Map();
      const share = (choices) => {
        const key = JSON.stringify(choices);
        if (!shared.has(key)) shared.set(key, Object.freeze({ choices, text: '' }));
        return shared.get(key);
      };
      const answers = [...own, ...rows.map(share)];
      return { ...(ids ? { id: question.id.toLowerCase() } : {}), question: trim(question.prompt), ...(question.scale ? { scale: question.scale } : {}), answers };
    }),
    questions,
    leftOut,
  };
};
