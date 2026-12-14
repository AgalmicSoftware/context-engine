import { selectionLimit } from '../../../../shared/questions/answerValue.mjs';
import { normalizeRatingScale, type RatingScale } from '../../utilities/survey/ratingValue';

type SurveyResultsQuestionRecord = Record<string, unknown>;

const PUBLIC_SOURCE_FIELDS = [
  'order',
  'benchmarkQuestionId',
  'sourceCommentId',
  'sourceType',
  'aiFuturesCommentId',
] as const;

export type SurveyResultsQuestionExportRecord = Partial<
  Record<(typeof PUBLIC_SOURCE_FIELDS)[number], string | number>
> & {
  id: unknown;
  options: unknown[];
  prompt: unknown;
  tags: unknown[];
  type: unknown;
  voiceCredits?: unknown;
  scale?: RatingScale;
  singleSelect?: boolean;
  maxSelections?: number;
};

export type BuildSurveyResultsFilteredQuestionsForExportArgs = {
  networkQuestions?: Record<string, SurveyResultsQuestionRecord | undefined> | null;
  questionIds?: string[] | null;
};

// Both survey views share the same filtered question buckets, including
// selected questions without answers. Never add IDs from an earlier survey.
export const buildSurveyResultsFilteredQuestionIdsForExport = (
  aggregatorQuestionResponses: Record<string, unknown>,
): string[] =>
  Array.from(
    new Set(
      Object.keys(aggregatorQuestionResponses)
        .map((id) => id.trim().toLowerCase())
        .filter(Boolean),
    ),
  );

export const buildSurveyResultsFilteredQuestionsForExport = ({
  networkQuestions = null,
  questionIds = [],
}: BuildSurveyResultsFilteredQuestionsForExportArgs): SurveyResultsQuestionExportRecord[] => {
  const questions = networkQuestions || {};
  return (Array.isArray(questionIds) ? questionIds : []).map((qId) => {
    const normalizedQuestionId = String(qId || '').toLowerCase();
    const questionData = questions[normalizedQuestionId] || questions[String(qId || '')] || {};
    const limit = questionData.type === 'multichoice' ? selectionLimit(questionData) : null;

    return {
      id: questionData.id || qId,
      prompt: questionData.prompt || '',
      type: questionData.type || '',
      ...(questionData.type === 'quadratic' ? { voiceCredits: questionData.voiceCredits ?? 99 } : {}),
      ...(questionData.type === 'rating' ? { scale: normalizeRatingScale(questionData) } : {}),
      ...(questionData.type === 'multichoice'
        ? {
            singleSelect: limit === 1,
            ...(limit === null ? {} : { maxSelections: limit }),
          }
        : {}),
      ...Object.fromEntries(
        PUBLIC_SOURCE_FIELDS.filter((key) => ['string', 'number'].includes(typeof questionData[key])).map((key) => [
          key,
          questionData[key],
        ]),
      ),
      tags: Array.isArray(questionData.tags) ? [...questionData.tags] : [],
      options: Array.isArray(questionData.options) ? [...questionData.options] : [],
    };
  });
};
