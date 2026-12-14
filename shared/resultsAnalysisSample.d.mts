export const RESULTS_ANALYSIS_INPUT_VERSION: number;
export const RESULTS_ANALYSIS_INPUT_LIMITS: Readonly<{
  maxOptionsPerQuestion: number;
  maxQuestionPromptChars: number;
  maxQuestions: number;
  maxResponseAdditionalChars: number;
  maxResponseAnswerChars: number;
  maxResponses: number;
  maxSegmentDimensions: number;
  maxSegmentValuesPerDimension: number;
  maxTagsPerQuestion: number;
}>;
export function sampleResultsAnalysis<Row extends { questionId: string; participantKey: string; answer: string }>(
  questionIds: string[],
  rows: Row[],
): {
  questionIds: string[];
  responses: Row[];
  counts: {
    participants: number;
    questions: number;
    responses: number;
    questionsWithEvidence: number;
    totalParticipants: number;
    totalQuestions: number;
    totalResponses: number;
  };
};
