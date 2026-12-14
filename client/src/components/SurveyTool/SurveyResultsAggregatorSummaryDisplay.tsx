import React from 'react';

import styles from './SurveyResults.module.scss';
import type {
  FreeformAggregatorSummaryModel,
  MultichoiceAggregatorSummaryModel,
} from './SurveyResultsAggregatorSummaries';
import { tr, trPlural } from '../../utilities/i18n/translate';

const aggregatorPanelClassName = `${styles.surveyResultsAggregatorPanel} ${styles.surveyResultsAggregatorText}`;
const multichoiceOptionClassName = `${styles.surveyResultsFreeformAnswer} ${styles.surveyResultsMultichoiceOption}`;

type SurveyResultsAggregatorEmptyStateProps = {
  children: React.ReactNode;
};

export const SurveyResultsAggregatorEmptyState = ({
  children,
}: SurveyResultsAggregatorEmptyStateProps): React.ReactElement => (
  <div className={aggregatorPanelClassName}>
    <p className={styles.surveyResultsAggregatorParagraph}>{children}</p>
  </div>
);

export const buildSurveyResultsFreeformSummaryLabel = ({
  blankCount = 0,
  encryptedCount = 0,
  totalResponses = 0,
}: Pick<FreeformAggregatorSummaryModel, 'blankCount' | 'encryptedCount' | 'totalResponses'>): string => {
  const total = Number(totalResponses || 0);
  const encrypted = Number(encryptedCount || 0);
  const blank = Number(blankCount || 0);
  const parts = [trPlural(total, '{count} total responses.', '{count} total responses.', { count: total })];
  if (encrypted > 0) {
    parts.push(
      trPlural(encrypted, '{count} encrypted responses not shown.', '{count} encrypted responses not shown.', {
        count: encrypted,
      }),
    );
  }
  if (blank > 0) {
    parts.push(trPlural(blank, '{count} blank not shown.', '{count} blank not shown.', { count: blank }));
  }
  return parts.join(' ');
};

type SurveyResultsFreeformSummaryDisplayProps = {
  summary: FreeformAggregatorSummaryModel;
};

export const SurveyResultsFreeformSummaryDisplay = ({
  summary,
}: SurveyResultsFreeformSummaryDisplayProps): React.ReactElement => {
  const displayedResponses = Array.isArray(summary.displayedResponses) ? summary.displayedResponses : [];

  return (
    <div className={aggregatorPanelClassName}>
      <p className={styles.surveyResultsAggregatorParagraph}>{buildSurveyResultsFreeformSummaryLabel(summary)}</p>
      {displayedResponses.map((item, index) => (
        <div key={`freeform-${item.responder || ''}-${index}`} className={styles.surveyResultsFreeformAnswer}>
          {typeof item.value === 'string' ? item.value : JSON.stringify(item.value)}
          {item.conviction !== undefined && <div>{tr('Conviction: {value}', { value: item.conviction })}</div>}
          {item.additional && (
            <div className={styles.surveyResultsFreeformAdditionalComment}>
              <em>{tr('Comment:')}</em> {item.additional}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

type SurveyResultsMultichoiceDistributionDisplayProps = {
  summary: MultichoiceAggregatorSummaryModel;
};

export const SurveyResultsMultichoiceDistributionDisplay = ({
  summary,
}: SurveyResultsMultichoiceDistributionDisplayProps): React.ReactElement => {
  const options = Array.isArray(summary.options) ? summary.options : [];
  const totalResponders = Number(summary.totalResponders || 0);

  return (
    <div className={aggregatorPanelClassName}>
      <p className={styles.surveyResultsAggregatorParagraph}>
        {trPlural(
          totalResponders,
          '{count} total responders to this multichoice question.',
          '{count} total responders to this multichoice question.',
          { count: totalResponders },
        )}
      </p>
      {options.map((option) => {
        return (
          <div key={option.key} className={multichoiceOptionClassName}>
            <span className={styles.surveyResultsMultichoiceOptionLabel}>{option.label}</span>
            {/* Each option's own bar: the share of responders who chose it, with the count under it. */}
            <span className={styles.surveyResultsMultichoiceOptionBar} aria-hidden="true">
              <i
                style={{ width: `${totalResponders > 0 ? Math.min(100, (option.count / totalResponders) * 100) : 0}%` }}
              />
            </span>
            <span
              className={styles.surveyResultsMultichoiceOptionStats}
              role="img"
              aria-label={tr('{count} of {total}', { count: option.count, total: totalResponders })}
            >
              {option.count}/{totalResponders}
            </span>
          </div>
        );
      })}
    </div>
  );
};
