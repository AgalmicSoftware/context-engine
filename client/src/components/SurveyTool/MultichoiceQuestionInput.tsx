import { useId } from 'react';
import { choiceKindLabel } from './surveyToolResponseState';
import { optionsOf, selectionLimit } from '../../../../shared/questions/answerValue.mjs';
import { FormGroup, Input, Label } from 'reactstrap';
import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';

type MultichoiceQuestionInputProps = {
  questionId: string | number;
  options?: unknown[];
  selectedValues?: unknown[];
  isSingleSelect?: boolean;
  maxSelections?: number | null;
  disabled?: boolean;
  onChange?: ((nextValues: unknown[]) => void) | null;
  /** The prompt shows the kind (PromptWithChoiceKind); the options' group still names it for screen readers. */
  kindInPrompt?: boolean;
};

export const buildMultichoiceOptionClassName = ({
  baseClassName = '',
  isSelected = false,
  selectedClassName = '',
}: {
  baseClassName?: unknown;
  isSelected?: unknown;
  selectedClassName?: unknown;
} = {}): string =>
  [String(baseClassName || ''), isSelected ? String(selectedClassName || '') : ''].filter(Boolean).join(' ');

// A last word longer than this (a link, a long compound) may need to break, so the pill does not hold it on a line.
const PROMPT_END_WORD_MAX = 20;

/**
 * The prompt's text with the choice limit at its end, the pill kept on one line with the last word so it
 * never sits on a line alone. Screen readers hear it with the options instead (see kindInPrompt).
 */
export const PromptWithChoiceKind = ({ text, kind }: { text: string; kind: string }) => {
  const match = /^([\s\S]*?)(\S+)\s*$/.exec(text);
  const pill = (
    <span className={styles.choiceKindPill} aria-hidden="true">
      {kind}
    </span>
  );
  if (!match) return pill;
  if (match[2].length > PROMPT_END_WORD_MAX) {
    return (
      <>
        {match[1]}
        {match[2]} {pill}
      </>
    );
  }
  return (
    <>
      {match[1]}
      <span className={styles.choiceKindPromptEnd}>
        {match[2]} {pill}
      </span>
    </>
  );
};

export const findDuplicateMultichoiceOptionLabels = (options: unknown[] = []): string[] => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  optionsOf({ options }).forEach((option) => {
    const label = option.trim();
    const key = label.toLowerCase();
    if (!key) return;
    if (seen.has(key)) duplicates.add(label);
    seen.add(key);
  });
  return Array.from(duplicates);
};

const MultichoiceQuestionInput = ({
  questionId,
  options = [],
  selectedValues = [],
  isSingleSelect = false,
  maxSelections,
  disabled = false,
  onChange = null,
  kindInPrompt = false,
}: MultichoiceQuestionInputProps) => {
  const normalizedOptions = optionsOf({ options });
  const normalizedSelectedValues = Array.isArray(selectedValues) ? selectedValues : [];
  const limit = selectionLimit({ singleSelect: isSingleSelect, maxSelections });
  const label = choiceKindLabel(limit);
  const atLimit = limit !== null && limit > 1 && new Set(normalizedSelectedValues).size >= limit;
  const duplicateLabels = findDuplicateMultichoiceOptionLabels(normalizedOptions);
  // The same question can show in two places at once, so the id is per instance.
  const kindId = useId();

  if (duplicateLabels.length > 0) {
    return (
      <FormGroup id={styles.multiChoice}>
        <div role="alert">{tr('Multichoice options must have unique labels.')}</div>
      </FormGroup>
    );
  }

  return (
    <>
      {!kindInPrompt && (
        <span className={styles.choiceKindPill} id={kindId}>
          {label}
        </span>
      )}
      <FormGroup
        id={styles.multiChoice}
        role="group"
        {...(kindInPrompt ? { 'aria-label': label } : { 'aria-labelledby': kindId })}
      >
        {normalizedOptions.map((option, optionIndex) => {
          const optionLabel = option;
          const isSelected = normalizedSelectedValues.includes(option);
          const blocked = disabled || (atLimit && !isSelected);

          return (
            <Label
              check
              key={`${optionLabel}-${optionIndex}`}
              className={buildMultichoiceOptionClassName({
                baseClassName: styles.checkboxOptionText,
                isSelected,
                selectedClassName: styles.selected,
              })}
            >
              <Input
                type="checkbox"
                name={`question-${questionId}`}
                value={optionLabel}
                onChange={(event) => {
                  if (blocked) return;
                  const checked = !!event.target.checked;
                  let nextValues: unknown[] = [];

                  if (limit === 1) {
                    nextValues = checked ? [option] : [];
                  } else {
                    nextValues = [...normalizedSelectedValues];
                    if (checked) {
                      if (!nextValues.includes(option)) nextValues.push(option);
                    } else {
                      nextValues = nextValues.filter((value) => value !== option);
                    }
                  }

                  if (typeof onChange === 'function') onChange(nextValues);
                }}
                checked={isSelected}
                disabled={blocked}
              />
              {optionLabel}
            </Label>
          );
        })}
      </FormGroup>
    </>
  );
};

export default MultichoiceQuestionInput;
