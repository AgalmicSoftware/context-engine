import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinner } from '@fortawesome/free-solid-svg-icons';

import styles from './SurveyTool.module.scss';
import { tr } from '../../utilities/i18n/translate';
import type {
  SurveyQuestionsRouteAnswerRenderer,
  SurveyQuestionsRouteSurveyAnswersRenderer,
} from './surveyQuestionsRouteSurfaceTypes';

const hasAnswerFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && value !== undefined;
const readAnswerField = (value: unknown, key: string): unknown => (hasAnswerFields(value) ? value[key] : undefined);

type SurveyQuestionsSubmittedResponseViewProps = {
  isOwnResponse?: unknown;
  isVisible?: boolean;
  questionPool?: unknown;
  questionPoolReady?: unknown;
  renderQuestionAnswer: SurveyQuestionsRouteAnswerRenderer;
  renderSurveyAnswers: SurveyQuestionsRouteSurveyAnswersRenderer;
  singleQuestionMode?: unknown;
  userAnswers?: unknown;
};

const SurveyQuestionsSubmittedResponseView = ({
  isOwnResponse,
  isVisible = false,
  questionPool = [],
  questionPoolReady,
  renderQuestionAnswer,
  renderSurveyAnswers,
  singleQuestionMode = false,
  userAnswers = null,
}: SurveyQuestionsSubmittedResponseViewProps): React.ReactElement | null => {
  if (!isVisible) return null;

  const firstQuestion = Array.isArray(questionPool) ? questionPool[0] : undefined;

  return (
    <div>
      {questionPoolReady && userAnswers ? (
        singleQuestionMode ? (
          firstQuestion ? (
            renderQuestionAnswer(firstQuestion, userAnswers, 0, isOwnResponse)
          ) : (
            <div>{tr('Loading question...')}</div>
          )
        ) : readAnswerField(userAnswers, 'responses') ? (
          renderSurveyAnswers(readAnswerField(userAnswers, 'responses'), isOwnResponse)
        ) : (
          <div>{tr('Loading answers...')}</div>
        )
      ) : (
        <div className={styles.loadingContainer}>
          <FontAwesomeIcon icon={faSpinner} spin /> {tr('Loading submitted response...')}
        </div>
      )}
    </div>
  );
};

export default SurveyQuestionsSubmittedResponseView;
