import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinner } from '@fortawesome/free-solid-svg-icons';

import styles from './SurveyResults.module.scss';
import { tr } from '../../utilities/i18n/translate';
import { trRich } from '../../utilities/i18n/translateRich';

export type SurveyResultsFilterSummaryProps = {
  displayedTotalQuestionsCount: number;
  displayedTotalResponsesCount: number;
  normalizedFilteredQuestionsCount: React.ReactNode;
  normalizedFilteredResponsesCount: React.ReactNode;
  showFilteredCountSpinner: boolean;
  questionTotalsLoading?: boolean;
  responseTotalsLoading?: boolean;
};

const Loading = () => <FontAwesomeIcon icon={faSpinner} spin title={tr('Loading')} />;

const SurveyResultsFilterSummary = ({
  displayedTotalQuestionsCount,
  displayedTotalResponsesCount,
  normalizedFilteredQuestionsCount,
  normalizedFilteredResponsesCount,
  showFilteredCountSpinner,
  questionTotalsLoading = false,
  responseTotalsLoading = false,
}: SurveyResultsFilterSummaryProps): React.ReactElement => (
  <div className={styles.filterSummaryBox}>
    <p className={styles.filterSummaryText}>
      {trRich('Questions: {count}', {
        count: <strong>{questionTotalsLoading ? <Loading /> : displayedTotalQuestionsCount}</strong>,
      })}
      {' ‎  '}
      {trRich('Filtered: {count}', {
        count: (
          <strong>
            {showFilteredCountSpinner || questionTotalsLoading ? <Loading /> : normalizedFilteredQuestionsCount}
          </strong>
        ),
      })}
      <br />
      {trRich('Responses: {count}', {
        count: <strong>{responseTotalsLoading ? <Loading /> : displayedTotalResponsesCount}</strong>,
      })}
      {' ‎  '}
      {trRich('Filtered: {count}', {
        count: (
          <strong>
            {showFilteredCountSpinner || responseTotalsLoading ? <Loading /> : normalizedFilteredResponsesCount}
          </strong>
        ),
      })}
    </p>
  </div>
);

export default SurveyResultsFilterSummary;
