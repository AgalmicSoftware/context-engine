import { readStoredRating } from '../../../../shared/questions/storedRating.mjs';
import { isBlankQuadraticAllocation } from '../../utilities/survey/quadraticAnswer';

type Question = { type?: unknown; questionType?: unknown };
type ResultField = {
  type?: unknown;
  value?: unknown;
  text?: unknown;
  answer?: unknown;
  encrypted?: unknown;
  encryptedPortion?: unknown;
};

const hasContent = (field: unknown, includeLocked: boolean, quadratic = false): boolean => {
  const record = field && typeof field === 'object' && !Array.isArray(field) ? (field as ResultField) : null;
  const value = record ? (record.value ?? record.text ?? record.answer) : field;
  if (includeLocked && (record?.encrypted === true || String(record?.encryptedPortion ?? '').trim())) return true;
  if (value === '*') return includeLocked;
  if (Array.isArray(value)) return value.length > 0 && !(quadratic && isBlankQuadraticAllocation(value));
  return value != null && (typeof value !== 'string' || value.trim() !== '');
};

// Resolve the latest revision first. A comment or rating can remain after the answer itself is cleared.
// As in the HTML report, these are contributions in their own right, even when the rating is zero.
export const isCountableResultAnswer = (
  question: Question | undefined,
  response: unknown,
  includeLocked = true,
): boolean => {
  const row = response as {
    type?: unknown;
    questionType?: unknown;
    encrypted?: unknown;
    answer?: ResultField;
    additional?: unknown;
    conviction?: unknown;
    importance?: unknown;
  } | null;
  // Legacy indexes may contain only responder IDs, without the actual answer payload.
  if (!row || typeof row !== 'object') return includeLocked;
  if (!('answer' in row || 'additional' in row || 'conviction' in row || 'importance' in row)) return includeLocked;
  if (includeLocked && row.encrypted === true) return true;
  const type = String(
    question?.type || question?.questionType || row.type || row.questionType || row.answer?.type || '',
  )
    .trim()
    .toLowerCase();
  return (
    hasContent(row.answer, includeLocked, type === 'quadratic') ||
    hasContent(row.additional, includeLocked) ||
    readStoredRating(row.conviction ?? row.importance) !== null
  );
};
