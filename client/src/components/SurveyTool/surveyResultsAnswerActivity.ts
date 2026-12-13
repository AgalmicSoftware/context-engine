import { isClearedQuadraticAnswer } from '../../../../shared/questions/answerValue.mjs';
import { isFreeformBlankAnswer } from '../../utilities/survey/freeformAnswerUtils';
import { isBlankQuadraticAllocation } from '../../utilities/survey/quadraticAnswer';

type Question = { type?: unknown; questionType?: unknown; options?: unknown };

// Apply this to the latest revision. Removing a clear before resolving revisions revives an old ballot.
// Locked responses still count as submissions. Only the viewable count requires decrypted content.
export const isCountableResultAnswer = (question: Question | undefined, response: unknown): boolean => {
  const row = response as {
    type?: unknown;
    questionType?: unknown;
    answer?: { value?: unknown; type?: unknown };
  } | null;
  const type = String(
    question?.type || question?.questionType || row?.type || row?.questionType || row?.answer?.type || '',
  )
    .trim()
    .toLowerCase();
  if (type !== 'quadratic') return !isFreeformBlankAnswer(type, response);
  const value = row?.answer?.value;
  // While metadata is unavailable, use the answer type and the same fallback as the response card.
  return Array.isArray(question?.options)
    ? !isClearedQuadraticAnswer({ ...question, type }, value)
    : !isBlankQuadraticAllocation(value);
};
