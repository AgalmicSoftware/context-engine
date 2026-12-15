import { useId, useState, type ReactNode } from 'react';
import { Input } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPenNib } from '@fortawesome/free-solid-svg-icons';
import { normalizeRatingScale, type RatingScale } from '../../utilities/survey/ratingValue';
import { QUESTION_TYPE_CHOICES } from '../../utilities/survey/questionTypeChoices';
import CESlider from '../Shared/CESlider';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import SurveyQuestionsFullQuestionResponseInput from './SurveyQuestionsFullQuestionResponseInput';
import { PromptWithChoiceKind } from './MultichoiceQuestionInput';
import { fullQuestionChoiceKind } from './surveyQuestionsFullQuestionResponseInputState';
import styles from './CreateQuestionsAndSurveys.module.scss';
import { tr } from '../../utilities/i18n/translate';

const endpoint = (value: number, label: string) => (label === String(value) ? label : `${value} ${label}`);

function RatingPreview({ scale }: { scale?: RatingScale }) {
  const { min, max, minLabel, maxLabel, step } = normalizeRatingScale({ scale });
  return (
    <div className={styles.interviewRatingPreview}>
      <CESlider min={min} max={max} step={step} value={min} disabled />
      <div>
        <span>{endpoint(min, minLabel)}</span>
        <span>{endpoint(max, maxLabel)}</span>
      </div>
    </div>
  );
}

const readOptionText = (option: unknown): string => {
  if (typeof option === 'string' || typeof option === 'number') return String(option).trim();
  if (!option || typeof option !== 'object' || Array.isArray(option)) return '';
  const record = option as { label?: unknown; value?: unknown };
  const candidate =
    typeof record.label === 'string' ? record.label : typeof record.value === 'string' ? record.value : '';
  return candidate.trim();
};

const normalizeOptions = (options: unknown): string[] =>
  (Array.isArray(options) ? options : []).map(readOptionText).filter(Boolean);

export default function InterviewSuggestedQuestionPrompt({
  prompt,
  type = 'freeform',
  options = [],
  singleSelect = false,
  scale,
  voiceCredits,
  onChange,
  actions = null,
  editor = null,
}: {
  prompt: string;
  type?: string;
  options?: string[];
  // With the options, they shape the answer preview.
  singleSelect?: boolean;
  scale?: RatingScale;
  voiceCredits?: number;
  onChange: (value: string) => void;
  actions?: ReactNode;
  // Edits the rest of the question, such as its options; shown in place of the preview while editing.
  editor?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const previewId = `preview-${useId().replace(/:/g, '')}`;
  const choice = QUESTION_TYPE_CHOICES.find(({ value }) => value === String(type).trim().toLowerCase());
  const questionType = choice?.value ?? 'freeform';
  const choiceKind = fullQuestionChoiceKind({ type: questionType, singleSelect });
  return (
    <div className={styles.interviewQuestionPrompt}>
      <div className={styles.interviewQuestionSummary}>
        <span className={styles.interviewQuestionTypeBadge}>{choice?.label ?? tr('Open answer')}</span>
      </div>
      {editing ? (
        <>
          <Input
            autoFocus
            type="textarea"
            rows={3}
            aria-label={tr('Edit suggested question')}
            data-testid={E2E_TESTIDS.CREATE_QUESTION_PROMPT}
            value={prompt}
            onChange={(event) => onChange(event.target.value)}
          />
          {editor}
          <button type="button" className={styles.interviewQuestionPromptDoneButton} onClick={() => setEditing(false)}>
            {tr('Done editing')}
          </button>
        </>
      ) : (
        <>
          <h3>
            {choiceKind ? (
              <PromptWithChoiceKind text={prompt || tr('Question prompt')} kind={choiceKind} />
            ) : (
              prompt || tr('Question prompt')
            )}
          </h3>
          <fieldset disabled aria-label={tr('Answer preview')} className={styles.interviewQuestionPreview}>
            {questionType === 'freeform' ? (
              <Input type="textarea" rows={2} placeholder={tr('Write an answer...')} disabled />
            ) : questionType === 'rating' ? (
              <RatingPreview scale={scale} />
            ) : (
              <SurveyQuestionsFullQuestionResponseInput
                question={{
                  id: previewId,
                  type: questionType,
                  options: normalizeOptions(options),
                  singleSelect,
                  voiceCredits,
                }}
                answer={{}}
                isSubmitting
              />
            )}
          </fieldset>
        </>
      )}
      <div className={styles.interviewQuestionPromptActions}>
        {!editing ? (
          <button
            type="button"
            aria-label={tr('Edit suggested question')}
            title={tr('Edit question')}
            className={styles.interviewQuestionPromptEditButton}
            onClick={() => setEditing(true)}
          >
            <FontAwesomeIcon icon={faPenNib} />
          </button>
        ) : null}
        {actions}
      </div>
    </div>
  );
}
