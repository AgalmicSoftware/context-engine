import type { SetupQuestionsAtCreate } from '../hooks/useSetupQuestionsAtCreate';
import styles from './SessionSetup.module.scss';
import { tr, trPlural } from '../../../utilities/i18n/translate';

type Props = {
  publication: SetupQuestionsAtCreate;
  /** How many drafted questions are not in the session yet. */
  pending: number;
  /** The page shows this in two places; each has its own test ID. */
  testId?: string;
};

// What became of the drafted questions once the session exists: being added,
// added, or still to add, with the reason and a button that tries again.
const SetupCreateQuestions = ({ publication, pending, testId = 'ce-setup-create-questions' }: Props) => {
  if (publication.phase === 'adding' || publication.phase === 'waiting') {
    return (
      <p className={styles.statusText} role="status" data-testid={testId}>
        {publication.phase === 'adding' ? tr('Adding questions…') : tr('Waiting a minute before adding the questions…')}
      </p>
    );
  }
  if (!pending) {
    return publication.phase === 'added' ? (
      <p className={styles.statusText} role="status" data-testid={testId}>
        {trPlural(publication.added, 'Added {count} question.', 'Added {count} questions.', {
          count: publication.added,
        })}
      </p>
    ) : null;
  }
  return (
    <div data-testid={testId}>
      <p className={styles.conflict} role="alert">
        {trPlural(
          pending,
          '{count} question is not in the session yet.',
          '{count} questions are not in the session yet.',
          { count: pending },
        )}
        {publication.phase === 'failed' && publication.error ? ` ${publication.error}` : ''}
      </p>
      <div className={styles.buttonRow}>
        <button
          type="button"
          className={`${styles.button} ${styles.primaryButton}`}
          data-testid={`${testId}-retry`}
          onClick={() => void publication.publish()}
        >
          {trPlural(pending, 'Add {count} question to the session', 'Add {count} questions to the session', {
            count: pending,
          })}
        </button>
      </div>
    </div>
  );
};

export default SetupCreateQuestions;
