import { useState } from 'react';
import { Input } from 'reactstrap';
import { tr } from '../../../utilities/i18n/translate';
import { RATING_MAX, RATING_MIN } from '../../../utilities/survey/ratingValue';
import { SETUP_QUESTION_TYPES, setupQuestionUsesOptions, type SetupQuestion } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

type Props = {
  question: SetupQuestion;
  number: number;
  onChange: (question: SetupQuestion) => void;
};

// Keep an empty field local while replacing a number. Never save NaN or turn a cleared field into zero.
function NumberField({
  label,
  value,
  onChange,
  credits = false,
  invalid,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  credits?: boolean;
  invalid?: boolean;
}) {
  const [empty, setEmpty] = useState(false);
  return (
    <label className={styles.field}>
      {label}
      <Input
        type="number"
        invalid={invalid || (credits && (!Number.isInteger(value) || value < 1))}
        min={credits ? 1 : undefined}
        step={credits ? 1 : 'any'}
        value={empty ? '' : value}
        onChange={({ target }) => {
          setEmpty(!target.value);
          if (target.value) onChange(Number(target.value));
        }}
        onBlur={() => setEmpty(false)}
      />
    </label>
  );
}

export default function SetupQuestionEditor({ question, number, onChange }: Props) {
  const { type, prompt, tags = [], options = [] } = question;
  const [tagInput, setTagInput] = useState<string | null>(null);
  const scale = question.scale ?? { min: RATING_MIN, max: RATING_MAX, minLabel: '', maxLabel: '' };
  const update = (patch: Partial<SetupQuestion>) => onChange({ ...question, ...patch });
  const changeType = (next: string) => {
    // Carry over compatible fields only. A stale scale, option mode or budget invalidates the template.
    onChange({ type: next, prompt, tags, ...(setupQuestionUsesOptions(next) ? { options } : {}) });
  };
  return (
    <>
      <div className={styles.draftQuestionFields}>
        <label className={styles.field}>
          {tr('Type')}
          <Input type="select" value={type} onChange={(event) => changeType(event.target.value)}>
            {SETUP_QUESTION_TYPES.map(({ value, label }) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </Input>
        </label>
        {type === 'multichoice' && (
          <label className={styles.field}>
            {tr('Answer')}
            <Input
              type="select"
              value={question.singleSelect ? 'one' : 'any'}
              onChange={(event) => update({ singleSelect: event.target.value === 'one' })}
            >
              <option value="one">{tr('Pick one')}</option>
              <option value="any">{tr('Pick any')}</option>
            </Input>
          </label>
        )}
        {type === 'quadratic' && (
          <NumberField
            label={tr('Voice credits')}
            value={question.voiceCredits ?? 99}
            onChange={(voiceCredits) => update({ voiceCredits })}
            credits
          />
        )}
        <label className={styles.field}>
          {tr('Tags')}
          <Input
            value={tagInput ?? tags.join(', ')}
            placeholder={tr('Separate with commas.')}
            onChange={({ target }) => {
              setTagInput(target.value);
              update({
                tags: target.value
                  .split(',')
                  .map((tag) => tag.trim())
                  .filter(Boolean),
              });
            }}
            onBlur={() => setTagInput(null)}
          />
        </label>
      </div>
      {setupQuestionUsesOptions(type) && (
        <label className={styles.field}>
          {tr('Options, one per line')}
          <Input
            type="textarea"
            rows={Math.max(2, Math.min(8, options.length))}
            aria-label={tr('Question {number} options, one per line', { number })}
            value={options.join('\n')}
            onChange={(event) => update({ options: event.target.value.split('\n') })}
            onBlur={() => update({ options: options.map((option) => option.trim()).filter(Boolean) })}
          />
        </label>
      )}
      {type === 'rating' && (
        <div className={styles.draftQuestionFields}>
          {(['min', 'max'] as const).map((key) => (
            <div className={styles.draftScaleEnd} key={key}>
              <NumberField
                label={key === 'min' ? tr('Minimum') : tr('Maximum')}
                value={scale[key]}
                invalid={scale.min >= scale.max}
                onChange={(value) => update({ scale: { ...scale, [key]: value } })}
              />
              <label className={styles.field}>
                {key === 'min' ? tr('Minimum label') : tr('Maximum label')}
                <Input
                  value={scale[`${key}Label`] ?? ''}
                  onChange={(event) => update({ scale: { ...scale, [`${key}Label`]: event.target.value } })}
                />
              </label>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
