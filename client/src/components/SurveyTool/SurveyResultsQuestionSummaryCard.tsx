import React from 'react';
import { Card, CardBody, CardHeader, Collapse } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBookmark, faCaretDown, faCaretUp, faComments, faSpinner } from '@fortawesome/free-solid-svg-icons';
import { tr } from '../../utilities/i18n/translate';

type SurveyResultsQuestionSummaryCardProps = {
  bookmarkIconStyle?: React.CSSProperties;
  bookmarked?: boolean;
  domId: string;
  isActive?: boolean;
  metadataMissing?: boolean;
  metadataMissingStyle?: React.CSSProperties;
  onToggleBookmark: () => void;
  onToggleSummary: () => void;
  questionPrompt: React.ReactNode;
  renderDefaultSummary: () => React.ReactNode;
  renderFreeformSummary: () => React.ReactNode;
  renderMultichoiceSummary: () => React.ReactNode;
  resolvedQuestionType?: string;
  /** The responses have not arrived yet, so the count is not known. */
  responsesLoading?: boolean;
  styleMap: Record<string, string>;
  viewableResponsesCount?: number;
};

const SurveyResultsQuestionSummaryCard = ({
  bookmarkIconStyle,
  bookmarked = false,
  domId,
  isActive = false,
  metadataMissing = false,
  metadataMissingStyle,
  onToggleBookmark,
  onToggleSummary,
  questionPrompt,
  renderDefaultSummary,
  renderFreeformSummary,
  renderMultichoiceSummary,
  resolvedQuestionType = '',
  responsesLoading = false,
  styleMap,
  viewableResponsesCount = 0,
}: SurveyResultsQuestionSummaryCardProps): React.ReactElement => {
  const isFreeform = resolvedQuestionType === 'freeform' || resolvedQuestionType === 'text';

  return (
    <Card id={domId} className={styleMap.aggregatorSummaryCard}>
      <CardHeader onClick={onToggleSummary} className={styleMap.questionSummaryHeader}>
        <div className={styleMap.headerLeft}>
          <div className={styleMap.responseCountContainer}>
            <FontAwesomeIcon icon={faComments} className={styleMap.responseCountIcon} />
            <span className={styleMap.responseCountNumber}>
              {responsesLoading ? (
                <FontAwesomeIcon icon={faSpinner} spin title={tr('Loading')} />
              ) : (
                viewableResponsesCount
              )}
            </span>
          </div>
          <span className={styleMap.questionTitle}>{questionPrompt}</span>
        </div>
        <div className={styleMap.questionSummaryHeaderIcons}>
          <button
            type="button"
            className={styleMap.questionBookmarkButton}
            data-ce-control-appearance="frameless"
            onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
              e.stopPropagation();
              onToggleBookmark();
            }}
            aria-label={bookmarked ? tr('Remove bookmark') : tr('Bookmark question')}
            aria-pressed={bookmarked}
            title={bookmarked ? tr('Remove bookmark') : tr('Bookmark question')}
          >
            <FontAwesomeIcon
              icon={faBookmark}
              className={styleMap.questionBookmarkIcon}
              color="currentColor"
              style={bookmarkIconStyle}
            />
          </button>
          <FontAwesomeIcon icon={isActive ? faCaretUp : faCaretDown} className={styleMap.questionExpandIcon} />
        </div>
      </CardHeader>
      <Collapse isOpen={isActive} id={styleMap.surveyResultsCollapse}>
        <CardBody className={styleMap.aggregatorDarkCardBody}>
          {metadataMissing && (
            <p style={metadataMissingStyle}>{tr('No metadata found for this question in local cache.')}</p>
          )}
          <div className={styleMap.surveyResultsOverride}>
            {isFreeform
              ? renderFreeformSummary()
              : resolvedQuestionType === 'multichoice'
                ? renderMultichoiceSummary()
                : renderDefaultSummary()}
          </div>
        </CardBody>
      </Collapse>
    </Card>
  );
};

export default SurveyResultsQuestionSummaryCard;
