import { useEffect, useRef, useState } from 'react';
import { tr, trPlural } from '../../../utilities/i18n/translate';
import { copyText } from '../../../utilities/ui/copyText';
import { questionFormattingPrompt, readQuestionJson } from './setupQuestionJson';
import type { SetupQuestion } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

type Props = {
  onUnaddedChange?: (dirty: boolean) => void;
  open: boolean;
  questions: SetupQuestion[];
  onAdd: (questions: SetupQuestion[]) => void;
};

export default function SetupQuestionJsonImport({ open, questions, onAdd, onUnaddedChange }: Props) {
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<{ error?: boolean; message: string } | null>(null);
  const [manualPrompt, setManualPrompt] = useState('');
  const copyRequest = useRef(0);
  const promptField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (manualPrompt) {
      promptField.current?.focus();
      promptField.current?.select();
    }
  }, [manualPrompt]);
  const copy = async () => {
    const request = ++copyRequest.current;
    const prompt = questionFormattingPrompt();
    const copied = await copyText(prompt);
    if (request !== copyRequest.current) return;
    if (!copied && promptField.current) {
      promptField.current.focus();
      promptField.current.select();
    }
    setManualPrompt(copied ? '' : prompt);
    setFeedback({
      message: copied
        ? tr('Copied to clipboard')
        : tr("Copying isn't allowed here, so the prompt is selected. Copy it yourself."),
    });
  };
  const add = () => {
    copyRequest.current++;
    const result = readQuestionJson(text, questions);
    if (!result.ok) {
      setFeedback({ error: true, message: result.error });
      return;
    }
    onAdd(result.questions);
    setText('');
    onUnaddedChange?.(false);
    const count = result.questions.length;
    setFeedback({
      message: trPlural(count, 'Added {count} question to the draft.', 'Added {count} questions to the draft.', {
        count,
      }),
    });
  };
  return (
    <section id="ce-setup-question-json-panel" aria-labelledby="ce-setup-question-json-toggle" hidden={!open}>
      <div className={styles.suggestionBox}>
        <div className={styles.suggestionRow}>
          <strong>{tr('Question JSON')}</strong>
          <button
            type="button"
            className={styles.button}
            data-testid="ce-setup-question-json-copy"
            onClick={() => void copy()}
          >
            {tr('Copy prompt')}
          </button>
        </div>
        <p className={styles.hint}>
          {tr(
            'Paste your questions and the copied prompt into any AI. Paste its JSON here to review the questions in your draft.',
          )}
        </p>
        {manualPrompt && <textarea readOnly ref={promptField} value={manualPrompt} aria-label={tr('Copy prompt')} />}
        <div className={styles.field}>
          <textarea
            aria-label={tr('Question JSON')}
            id="ce-setup-question-json-input"
            data-testid="ce-setup-question-json-input"
            rows={4}
            value={text}
            onChange={(event) => {
              copyRequest.current++;
              setText(event.target.value);
              onUnaddedChange?.(!!event.target.value.trim());
              setFeedback(null);
            }}
          />
        </div>
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.button}
            data-testid="ce-setup-question-json-add"
            disabled={!text.trim()}
            onClick={add}
          >
            {tr('Add to draft')}
          </button>
          {feedback && (
            <p
              className={feedback.error ? styles.errorText : styles.statusText}
              role={feedback.error ? 'alert' : 'status'}
              data-testid="ce-setup-question-json-status"
            >
              {feedback.message}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
