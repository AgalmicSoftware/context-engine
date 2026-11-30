/** @file PileEndOfSetCard.tsx: what Next opens after the last question, so the end of the set is plain. */
import React from 'react';
import ElapsedLoadingLabel from '../Shared/ElapsedLoadingLabel';
import { SubmitCountLabel } from './SubmitCountLabel';
import styles from './SurveyTool.module.scss';
import { submittingLabel } from './surveyToolDraftState';
import { tr, trPlural } from '../../utilities/i18n/translate';

type Props = {
  answered: number;
  total: number;
  unsent: number;
  isSubmitting: boolean;
  /** "12 of 40" while a Submit saves several answers. */
  submitCountText?: string;
  onSubmit: () => void;
  onSeeResults?: (() => void) | null;
  onTalkItThrough?: (() => void) | null;
  onJoinGroup?: (() => void) | null;
  answersHref?: string;
};

const PileEndOfSetCard = ({
  answered,
  total,
  unsent,
  isSubmitting,
  submitCountText,
  onSubmit,
  onSeeResults,
  onTalkItThrough,
  onJoinGroup,
  answersHref,
}: Props): React.ReactElement => (
  <div
    className={`${styles.pileCardInner} ${styles.pileEndCard}`}
    data-testid="ce-pile-end-of-set"
    role="group"
    aria-labelledby="ce-pile-end-of-set-title"
    tabIndex={-1}
  >
    <h3 id="ce-pile-end-of-set-title" className={styles.pileEndTitle}>
      {tr('That was the last question.')}
    </h3>
    <p className={styles.pileEndSummary}>
      {tr('You answered {answered} of {total}.', { answered, total })}
      {unsent > 0 &&
        ` ${trPlural(unsent, "{count} isn't submitted yet.", "{count} aren't submitted yet.", { count: unsent })}`}
    </p>
    <div className={styles.pileEndActions}>
      {unsent > 0 && (
        <button
          type="button"
          className={styles.pileEndPrimary}
          onClick={onSubmit}
          disabled={isSubmitting}
          // The count shows in the corner without its brackets; the name keeps them.
          aria-label={isSubmitting ? undefined : `${tr('Submit')} (${unsent})`}
        >
          {isSubmitting ? (
            <ElapsedLoadingLabel label={submittingLabel(submitCountText)} />
          ) : (
            <SubmitCountLabel text={`${tr('Submit')} (${unsent})`} />
          )}
        </button>
      )}
      {onSeeResults && (
        <button type="button" className={styles.pileEndAction} onClick={onSeeResults}>
          {tr('See results')}
        </button>
      )}
      {onTalkItThrough && (
        <button type="button" className={styles.pileEndAction} onClick={onTalkItThrough}>
          {tr('Talk it through in the interview')}
        </button>
      )}
      {onJoinGroup && (
        <button type="button" className={styles.pileEndAction} onClick={onJoinGroup}>
          {tr('Join a group')}
        </button>
      )}
      {answersHref && (
        <a className={styles.pileEndAction} href={answersHref} data-ce-control-appearance="raised">
          {tr('See your answers')}
        </a>
      )}
    </div>
  </div>
);

export default PileEndOfSetCard;
