// The model projection has its own version. It can change without rewriting
// saved artifacts, source rows or the IDs used to cite them.
export const RESULTS_ANALYSIS_INPUT_VERSION = 2;
export const RESULTS_ANALYSIS_INPUT_LIMITS = Object.freeze({
  maxOptionsPerQuestion: 12,
  maxQuestionPromptChars: 1200,
  maxQuestions: 80,
  maxResponseAdditionalChars: 900,
  maxResponseAnswerChars: 1400,
  maxResponses: 420,
  maxSegmentDimensions: 12,
  maxSegmentValuesPerDimension: 60,
  maxTagsPerQuestion: 16,
});

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compareRows = (a, b) => compare(a.participantKey, b.participantKey)
  || compare(a.answer, b.answer)
  || compare(a.additional || '', b.additional || '')
  || compare(a.questionType || '', b.questionType || '');

// Once the question cap binds, first keep the question reaching the most
// people not yet covered. Break ties by usable evidence, then by id. Counting
// distinct people (not rows) matters for imported and anonymous answers too.
const selectQuestions = (buckets, limit) => {
  const questions = [...buckets];
  if (questions.length <= limit) return questions;
  const candidates = questions
    .sort(([a, left], [b, right]) => right.length - left.length || compare(a, b))
    .map(([id, rows]) => ({ id, rows, people: new Set(rows.map((row) => row.participantKey || row)) }));
  const covered = new Set();
  const selected = [];
  while (selected.length < limit) {
    let best = 0;
    let gain = 0;
    for (let i = 0; i < candidates.length; i++) {
      const { people, rows } = candidates[i];
      if (rows.length <= gain) break;
      let additional = 0;
      for (const person of people) if (!covered.has(person)) additional++;
      if (additional > gain) {
        gain = additional;
        best = i;
      }
    }
    // Once everyone is covered, the remaining order already favors evidence.
    if (!gain) {
      for (const { id, rows } of candidates.slice(0, limit - selected.length)) selected.push([id, rows]);
      break;
    }
    const [{ id, rows, people }] = candidates.splice(best, 1);
    for (const person of people) covered.add(person);
    selected.push([id, rows]);
  }
  return selected;
};

// Eligibility and winning revisions belong to the source. Here each question
// gets up to two answers before the remaining slots prioritize new voices.
// Once everyone reachable has a turn, fill the remaining slots evenly.
// An anonymous browser row represents one distinct respondent, as before.
export const sampleResultsAnalysis = (questionIds, rows) => {
  const { maxQuestions, maxResponses } = RESULTS_ANALYSIS_INPUT_LIMITS;
  const buckets = new Map(questionIds.map((id) => [id, []]));
  const participants = new Set();
  let totalResponses = 0;
  for (const row of rows) {
    const bucket = buckets.get(row.questionId);
    if (!bucket) continue;
    bucket.push(row);
    participants.add(row.participantKey || row);
    totalResponses++;
  }
  const selected = selectQuestions(buckets, maxQuestions)
    .sort(([a, left], [b, right]) => (left.length || Infinity) - (right.length || Infinity) || compare(a, b));
  for (const [, bucket] of selected) bucket.sort(compareRows);

  // Count only people reachable through the selected questions. When a
  // question is omitted, some people may be absent from every bucket.
  const reachable = selected.length === buckets.size
    ? participants.size
    : new Set(selected.flatMap(([, bucket]) => bucket.map((row) => row.participantKey || row))).size;
  const sample = [];
  const usage = new Map();
  const questionsWithEvidence = new Set();
  let added = true;
  for (let round = 0; added && sample.length < maxResponses; round++) {
    added = false;
    for (const [id, bucket] of selected) {
      if (!bucket.length) continue;
      let best = 0;
      let fewest = Infinity;
      for (let i = 0; i < bucket.length && fewest > 0; i++) {
        const count = usage.get(bucket[i].participantKey || bucket[i]) || 0;
        if (count < fewest) {
          best = i;
          fewest = count;
        }
      }
      if (round >= 2 && usage.size < reachable && fewest > 0) continue;
      const [row] = bucket.splice(best, 1);
      sample.push(row);
      usage.set(row.participantKey || row, fewest + 1);
      questionsWithEvidence.add(id);
      added = true;
      if (sample.length === maxResponses) break;
    }
  }
  return {
    questionIds: selected.map(([id]) => id),
    responses: sample,
    counts: {
      participants: usage.size,
      questions: selected.length,
      responses: sample.length,
      questionsWithEvidence: questionsWithEvidence.size,
      totalParticipants: participants.size,
      totalQuestions: buckets.size,
      totalResponses,
    },
  };
};
