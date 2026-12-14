import { tr } from '../../utilities/i18n/translate';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { normalizeRatingScale, type RatingScale } from '../../utilities/survey/ratingValue.js';
import { getNormalizedUiRatingValue, isSingleSelectMultichoice, normalizeMultichoiceValue } from './surveyToolUtils';
import { choiceKindLabel } from './surveyToolResponseState';
import { selectionLimit } from '../../../../shared/questions/answerValue.mjs';

export type SurveyQuestionRecord = {
  id: string;
  type: string;
  options?: unknown[];
  scale?: unknown;
  min?: unknown;
  max?: unknown;
  minLabel?: unknown;
  maxLabel?: unknown;
  voiceCredits?: unknown;
  singleSelect?: unknown;
  singleChoice?: unknown;
  oneSelectionOnly?: unknown;
  maxSelections?: unknown;
};

type SurveyAnswerRecord = {
  value?: unknown;
  encrypted?: boolean;
};

export type SurveyQuestionsFullQuestionResponseInputDescriptor =
  | { kind: 'quadratic'; questionId: string; disabled: boolean }
  | {
      kind: 'multichoice';
      questionId: string;
      options: unknown[];
      selectedValues: unknown[];
      isSingleSelect: boolean;
      maxSelections: number | null;
      disabled: boolean;
    }
  | {
      kind: 'rating';
      questionId: string;
      ratingValue: number;
      ratingScale: RatingScale;
      answered: boolean;
      disabled: boolean;
    }
  | {
      kind: 'binary';
      questionId: string;
      value: string;
      disabled: boolean;
    }
  | {
      kind: 'audio';
      questionId: string;
      value: string | number;
      encrypted: boolean;
      dataTestId: string;
      dataCeQuestionId: string;
      disabled: boolean;
      forceGlow: boolean;
      placeholder: string;
    };

export type SurveyQuestionsFullQuestionResponseInputActionDescriptor =
  | {
      kind: 'answer-change';
      questionId: string;
      responseKey: 'answer';
      disabled: boolean;
      nextValue: unknown;
      event?: unknown;
    }
  | {
      kind: 'rating-commit';
      questionId: string;
      responseKey: 'answer';
      disabled: boolean;
      nextValue: number;
      persistDraft: false;
      flushAfterUpdate: true;
    }
  | {
      kind: 'answer-encryption-toggle';
      questionId: string;
      responseKey: 'answer';
      disabled: boolean;
      nextEncryptedState: boolean;
    };

type BuildResponseInputActionDescriptorArgs = {
  inputDescriptor: SurveyQuestionsFullQuestionResponseInputDescriptor;
  kind: SurveyQuestionsFullQuestionResponseInputActionDescriptor['kind'];
  nextValue?: unknown;
  event?: unknown;
  nextEncryptedState?: boolean;
};

export const fullQuestionChoiceKind = (question: Partial<SurveyQuestionRecord> | null | undefined): string =>
  question?.type === 'multichoice' ? choiceKindLabel(selectionLimit(question)) : '';

export const buildSurveyQuestionsFullQuestionResponseInputDescriptor = ({
  question,
  answer,
  glowAnswer = false,
  isSubmitting = false,
}: {
  question: SurveyQuestionRecord;
  answer: SurveyAnswerRecord;
  glowAnswer?: boolean;
  isSubmitting?: boolean;
  singleQuestionMode?: boolean;
}): SurveyQuestionsFullQuestionResponseInputDescriptor => {
  const disabled = !!isSubmitting;

  switch (question.type) {
    case 'quadratic':
      return { kind: 'quadratic', questionId: question.id, disabled };
    case 'multichoice':
      return {
        kind: 'multichoice',
        questionId: question.id,
        options: Array.isArray(question.options) ? question.options : [],
        selectedValues: normalizeMultichoiceValue(answer.value),
        isSingleSelect: isSingleSelectMultichoice(question),
        maxSelections: selectionLimit(question),
        disabled,
      };
    case 'rating': {
      const ratingScale = normalizeRatingScale(question);
      return {
        kind: 'rating',
        questionId: question.id,
        ratingValue: getNormalizedUiRatingValue(answer.value, ratingScale.min, ratingScale.max),
        ratingScale,
        answered: !(answer.value == null || answer.value === ''),
        disabled,
      };
    }
    case 'binary':
      return {
        kind: 'binary',
        questionId: question.id,
        value: String(answer.value || ''),
        disabled,
      };
    default: {
      const answerValue = answer.value;
      const audioInputValue =
        typeof answerValue === 'string' || typeof answerValue === 'number' || answerValue == null
          ? answerValue || ''
          : '';

      return {
        kind: 'audio',
        questionId: question.id,
        value: audioInputValue,
        encrypted: answer.encrypted || false,
        dataTestId: E2E_TESTIDS.SURVEY_ANSWER_INPUT,
        dataCeQuestionId: String(question.id || '')
          .trim()
          .toLowerCase(),
        disabled,
        forceGlow: !!glowAnswer,
        placeholder: tr('response (optional)'),
      };
    }
  }
};

export const buildSurveyQuestionsFullQuestionResponseInputActionDescriptor = ({
  inputDescriptor,
  kind,
  nextValue,
  event,
  nextEncryptedState = false,
}: BuildResponseInputActionDescriptorArgs): SurveyQuestionsFullQuestionResponseInputActionDescriptor => {
  const base = {
    questionId: inputDescriptor.questionId,
    responseKey: 'answer' as const,
    disabled: inputDescriptor.disabled,
  };

  switch (kind) {
    case 'rating-commit':
      return {
        ...base,
        kind,
        nextValue: Number(nextValue),
        persistDraft: false,
        flushAfterUpdate: true,
      };
    case 'answer-encryption-toggle':
      return {
        ...base,
        kind,
        nextEncryptedState: !!nextEncryptedState,
      };
    default:
      return {
        ...base,
        kind: 'answer-change',
        nextValue,
        event,
      };
  }
};

export const shouldDispatchSurveyQuestionsFullQuestionResponseInputAction = (
  action: SurveyQuestionsFullQuestionResponseInputActionDescriptor,
): boolean => !action.disabled && String(action.questionId || '').trim().length > 0;
