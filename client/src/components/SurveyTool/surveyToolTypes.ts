export type UnknownRecord = Record<string, unknown>;

export type ResponseSlice = {
  answers?: Record<string, unknown> | null;
  importance?: Record<string, unknown> | null;
  conviction?: Record<string, unknown> | null;
  additionalComments?: Record<string, unknown> | null;
} & UnknownRecord;

export type DraftPayload = {
  answers?: Record<string, unknown> | null;
  baseline?: Record<string, unknown> | null;
} & UnknownRecord;

export const buildEmptyResponseSlice = (): ResponseSlice => ({
  answers: {},
  importance: {},
  conviction: {},
  additionalComments: {},
});

export const isSurveyToolRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// Sharing choices belong to answers. Several answers can refer to the same
// in-memory transcript, so drop it only once its last question leaves the pool.
export const copyInterviewDraft = (slice: ResponseSlice, allowedIds?: ReadonlySet<string>) => {
  const choices = slice.interviewProvenance;
  const transcripts = slice.interviewTranscripts;
  if (!isSurveyToolRecord(choices) && !isSurveyToolRecord(transcripts)) return {};
  const kept = Object.entries(isSurveyToolRecord(choices) ? choices : {}).filter(
    ([qid]) => !allowedIds || allowedIds.has(qid),
  );
  const ids = new Set(kept.map(([, record]) => (isSurveyToolRecord(record) ? record.interviewId : null)));
  return {
    ...(isSurveyToolRecord(choices) ? { interviewProvenance: Object.fromEntries(kept) } : {}),
    ...(isSurveyToolRecord(transcripts)
      ? {
          interviewTranscripts: Object.fromEntries(
            Object.entries(transcripts).filter(([id]) => !allowedIds || ids.has(id)),
          ),
        }
      : {}),
  };
};
