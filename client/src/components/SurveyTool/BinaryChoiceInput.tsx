import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faTimes } from '@fortawesome/free-solid-svg-icons';
import { FormGroup, Input, Label } from 'reactstrap';
import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';

const BINARY_OPTIONS = ['Agree', 'Unsure', 'Disagree'] as const;

/** The words a binary answer shows; the stored value stays English. Any other value shows as it is. */
export const binaryChoiceLabel = (value: string): string =>
  value === 'Agree' ? tr('Agree') : value === 'Unsure' ? tr('Unsure') : value === 'Disagree' ? tr('Disagree') : value;

type BinaryChoiceInputProps = {
  questionId: string | number;
  value?: unknown;
  disabled?: boolean;
  showIcons?: boolean;
  inputNamePrefix?: string;
  onChange?: ((nextValue: string) => void) | null;
};

export const buildBinaryChoiceOptionClassName = (
  styleMap: Record<string, string>,
  option: string,
  isSelected: unknown,
  isDimmed: unknown = false,
) =>
  [
    styleMap.radioOptionText,
    styleMap[option.toLowerCase()],
    isSelected ? styleMap.selected : '',
    isDimmed ? styleMap.dimmed : '',
  ]
    .filter(Boolean)
    .join(' ');

const BinaryChoiceInput = ({
  questionId,
  value = '',
  disabled = false,
  showIcons = false,
  inputNamePrefix = 'question',
  onChange = null,
}: BinaryChoiceInputProps) => (
  <FormGroup id={styles.binaryChoice}>
    {BINARY_OPTIONS.map((option) => {
      const isSelected = value === option;
      // Once one is chosen, the others dim so the choice stands out; with none chosen, all stay bright.
      const isDimmed = !isSelected && BINARY_OPTIONS.some((choice) => choice === value);

      return (
        <Label key={option} check className={buildBinaryChoiceOptionClassName(styles, option, isSelected, isDimmed)}>
          <Input
            type="radio"
            name={`${inputNamePrefix}-${questionId}`}
            value={option}
            checked={isSelected}
            onChange={() => {
              if (disabled) return;
              if (typeof onChange === 'function') onChange(option);
            }}
            onClick={() => {
              if (disabled) return;
              if (isSelected && typeof onChange === 'function') onChange(option);
            }}
            disabled={disabled}
          />
          {showIcons && option === 'Agree' && <FontAwesomeIcon icon={faCheck} className={styles.optionIcon} />}
          {showIcons && option === 'Disagree' && <FontAwesomeIcon icon={faTimes} className={styles.optionIcon} />}
          {binaryChoiceLabel(option)}
        </Label>
      );
    })}
  </FormGroup>
);

export default BinaryChoiceInput;
