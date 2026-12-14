// An AI Views draft (the views plus every answer they cover) is kept in at
// most 192 chunks of 24,000 characters, about 4.6 million characters. Each
// chunk is its own get or put, well inside the session object's limits of
// 128 keys per call and 8 MB per value.
export const RESULTS_ANALYSIS_VALUE_CHUNK_CHARS = 24_000;
export const RESULTS_ANALYSIS_MAX_DRAFT_CHUNKS = 192;
export const RESULTS_ANALYSIS_MAX_DRAFT_CHARS = RESULTS_ANALYSIS_VALUE_CHUNK_CHARS * RESULTS_ANALYSIS_MAX_DRAFT_CHUNKS;
// The size is rounded up and the limit down, so the one never looks within the other.
const millionChars = (chars, round = Math.ceil) => (round(chars / 100_000) / 10).toFixed(1);
export const draftTooLargeError = (chars, { beforeGeneration = false } = {}) => Object.assign(new Error(
  (beforeGeneration
    ? `The AI Views draft already needs ${chars.toLocaleString('en-US')} characters before generation, `
    : `AI Views could not be saved: its answers and views come to ${millionChars(chars)} million characters, `) +
  `over its limit of ${millionChars(RESULTS_ANALYSIS_MAX_DRAFT_CHARS, Math.floor)} million (about 120 people answering 53 questions ` +
  'with long written answers and comments). Hidden questions are left out of AI Views, so hiding long ' +
  'written-answer questions it does not need, then building again, brings it under the limit. ' +
  'The last AI Views is unchanged.',
), { status: 413 });
