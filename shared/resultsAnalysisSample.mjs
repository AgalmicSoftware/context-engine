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

// Eligibility and winning revisions belong to the source. Here each question
// gets a turn, starting with scarce evidence. Prefer the least represented
// remaining person on each turn. This balances voices, not survey frequencies.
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
  const selected = [...buckets.entries()]
    .sort(([a, left], [b, right]) => (left.length || Infinity) - (right.length || Infinity) || compare(a, b))
    .slice(0, maxQuestions);
  for (const [, bucket] of selected) bucket.sort(compareRows);

  const sample = [];
  const usage = new Map();
  const questionsWithEvidence = new Set();
  let added = true;
  while (added && sample.length < maxResponses) {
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
