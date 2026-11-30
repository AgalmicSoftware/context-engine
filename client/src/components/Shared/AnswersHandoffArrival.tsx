import React, { useState } from 'react';
import CEConfirmDialog from './CEConfirmDialog';
import { loadPastedAnswers, takeAnswersHandoffNote, type AnswersHandoffNote } from '../../utilities/ui/answersHandoff';
import { tr, trPlural } from '../../utilities/i18n/translate';

/** What a "Copy my answers" link brought to this browser, in plain words. */
export const describeLoadedAnswers = ({ typed, interview, kept }: { typed: number; interview: number; kept: number }) =>
  [
    typed ? trPlural(typed, 'Loaded {count} answer.', 'Loaded {count} answers.', { count: typed }) : '',
    interview
      ? trPlural(
          interview,
          'Loaded {count} interview answer: open Interview to review them.',
          'Loaded {count} interview answers: open Interview to review them.',
          { count: interview },
        )
      : '',
    kept
      ? trPlural(
          kept,
          '{count} copied answer was not loaded, because this browser already holds answers of its own.',
          '{count} copied answers were not loaded, because this browser already holds answers of its own.',
          { count: kept },
        )
      : '',
    typed || interview ? tr('Check them, then sign in and submit.') : '',
  ]
    .filter(Boolean)
    .join(' ');

/**
 * Shown once after a "Copy my answers" link or message is opened here: what was loaded, or a box to paste the
 * copied message into when the link could not carry it whole.
 */
const AnswersHandoffArrival = () => {
  const [note, setNote] = useState<AnswersHandoffNote | null>(takeAnswersHandoffNote);
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');
  if (!note) return null;
  const close = () => setNote(null);
  if (note.kind === 'loaded') {
    return (
      <CEConfirmDialog
        isOpen
        testId="ce-answers-handoff-loaded"
        title={tr('Your answers are here')}
        body={describeLoadedAnswers(note)}
        confirmLabel={tr('OK')}
        cancelLabel={tr('Close')}
        onConfirm={close}
        onCancel={close}
      />
    );
  }
  return (
    <CEConfirmDialog
      isOpen
      testId="ce-answers-handoff-paste"
      title={tr('Paste your copied answers')}
      body={
        <>
          <textarea
            className="form-control"
            rows={5}
            aria-label={tr('Copied answers')}
            aria-describedby="ce-answers-handoff-paste-status"
            placeholder={tr('Paste the whole message you copied')}
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
            data-testid="ce-answers-handoff-paste-box"
          />
          <p id="ce-answers-handoff-paste-status" role="status">
            {error || note.error}
          </p>
        </>
      }
      confirmLabel={tr('Load answers')}
      cancelLabel={tr('Cancel')}
      onConfirm={() => {
        void loadPastedAnswers(pasted).then(setError);
      }}
      onCancel={close}
    />
  );
};

export default AnswersHandoffArrival;
