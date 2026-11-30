import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinner } from '@fortawesome/free-solid-svg-icons';

import styles from './SurveyTool.module.scss';
import type {
  SurveyQuestionsRouteAnswerRenderer,
  SurveyQuestionsRouteSurveyAnswersRenderer,
} from './surveyQuestionsRouteSurfaceTypes';
import type {
  SurveyQuestionsLayoutDisplayState,
  SurveyQuestionsRouteViewDisplayState,
} from './surveyQuestionsTypes.js';
import { withCurrentWorkerHint } from '../../utilities/ui/currentWorkerHint';
import { tr } from '../../utilities/i18n/translate';

const hasAnswerFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && value !== undefined;
const readAnswerField = (value: unknown, key: string): unknown => (hasAnswerFields(value) ? value[key] : undefined);

type SurveyQuestionsResponseViewProps = {
  isLoadingResponse?: boolean;
  layoutDisplayState?: Pick<SurveyQuestionsLayoutDisplayState, 'responseViewClassName'>;
  noResponse?: boolean;
  parsedViewAddressAnswers?: unknown;
  questionPool?: unknown;
  questionPoolReady?: unknown;
  renderQuestionAnswer: SurveyQuestionsRouteAnswerRenderer;
  renderSurveyAnswers: SurveyQuestionsRouteSurveyAnswersRenderer;
  responderAddress?: string;
  responseLookupWarning?: React.ReactNode;
  routeViewDisplayState?: Pick<
    SurveyQuestionsRouteViewDisplayState,
    'isOwnResponse' | 'shortenedViewAddress' | 'viewedAddressLower' | 'viewedAddressRaw'
  >;
  singleQuestionMode?: unknown;
  userAnswers?: unknown;
  viewAddress?: string;
};

const SurveyQuestionsResponseView = ({
  isLoadingResponse = false,
  layoutDisplayState,
  noResponse = false,
  parsedViewAddressAnswers = null,
  questionPool = [],
  questionPoolReady,
  renderQuestionAnswer,
  renderSurveyAnswers,
  responderAddress,
  responseLookupWarning = '',
  routeViewDisplayState,
  singleQuestionMode = false,
  userAnswers = null,
  viewAddress,
}: SurveyQuestionsResponseViewProps): React.ReactElement => {
  if (isLoadingResponse) {
    return (
      <div className={styles.loadingContainer}>
        <FontAwesomeIcon icon={faSpinner} spin /> {tr('Loading...')}
      </div>
    );
  }

  if (noResponse) {
    return (
      <div>
        {responseLookupWarning || (
          <>
            {singleQuestionMode
              ? tr('No response for this question from address: {address}', {
                  address: viewAddress || responderAddress || '',
                })
              : tr('No response for this survey from address: {address}', {
                  address: viewAddress || responderAddress || '',
                })}
          </>
        )}
      </div>
    );
  }

  const isOwnResponse = routeViewDisplayState?.isOwnResponse;
  const shortenedViewAddress = routeViewDisplayState?.shortenedViewAddress || '';
  const viewedAddressLower = routeViewDisplayState?.viewedAddressLower || '';
  const viewedAddressRaw = routeViewDisplayState?.viewedAddressRaw || '';
  const firstQuestion = Array.isArray(questionPool) ? questionPool[0] : undefined;
  const hasAnswerData =
    (singleQuestionMode && questionPoolReady && firstQuestion && (isOwnResponse || parsedViewAddressAnswers)) ||
    (!singleQuestionMode && questionPoolReady) ||
    (!singleQuestionMode && parsedViewAddressAnswers);

  // The profile opens in the session this page was opened in.
  const session = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('session') : null;
  const profileHref = withCurrentWorkerHint(
    `/u/${viewedAddressLower}${session ? `?session=${encodeURIComponent(session)}` : ''}`,
  );

  return (
    <div className={layoutDisplayState?.responseViewClassName}>
      {viewedAddressRaw && (
        <h2 className={styles.viewAddressHeading}>
          <a href={profileHref} className={styles.viewAddressLink}>
            {shortenedViewAddress}
          </a>
          <span className={styles.viewAddressHeadingSuffix}>{tr('Response:')}</span>
        </h2>
      )}
      {hasAnswerData
        ? singleQuestionMode
          ? renderQuestionAnswer(
              firstQuestion,
              isOwnResponse ? userAnswers || {} : parsedViewAddressAnswers || {},
              0,
              isOwnResponse,
            )
          : renderSurveyAnswers(
              isOwnResponse
                ? readAnswerField(userAnswers, 'responses') || []
                : readAnswerField(parsedViewAddressAnswers, 'responses') || [],
              isOwnResponse,
            )
        : !noResponse && (
            <div className={styles.loadingContainer}>
              <FontAwesomeIcon icon={faSpinner} spin /> {tr('Loading answer data...')}
            </div>
          )}
    </div>
  );
};

export default SurveyQuestionsResponseView;
