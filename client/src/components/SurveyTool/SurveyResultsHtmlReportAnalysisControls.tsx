import React from 'react';
import { Alert, Button } from 'reactstrap';

import type { SurveyResultsHtmlReportAnalysisPayload } from './surveyResultsHtmlReportModalDescriptor';
import { tr } from '../../utilities/i18n/translate';

export type SurveyResultsHtmlReportAnalysisControlsProps = {
  analysisPayload: SurveyResultsHtmlReportAnalysisPayload;
  canGenerateAnalysis?: boolean;
  generateAnalysisLabel: string;
  htmlReportAnalysisError?: React.ReactNode;
  onGenerateAnalysis: () => void;
  styleMap: Record<string, string>;
};

const getAnalysisCount = (
  analysisPayload: SurveyResultsHtmlReportAnalysisPayload,
  key: 'participants' | 'questions' | 'responses',
): number | string => {
  const counts = analysisPayload.aiPayload?.counts;
  const value = analysisPayload.eligibility?.counts?.[key];
  const count = Number.isFinite(Number(value)) ? Number(value) : 0;
  const total =
    key === 'responses'
      ? counts?.totalResponses
      : key === 'participants'
        ? counts?.totalParticipants
        : counts?.totalQuestions;
  return total && total > count ? `${count}/${total}` : count;
};

const getAnalysisReasons = (analysisPayload: SurveyResultsHtmlReportAnalysisPayload): string[] =>
  Array.isArray(analysisPayload.eligibility?.reasons) ? analysisPayload.eligibility.reasons : [];

const SurveyResultsHtmlReportAnalysisControls = ({
  analysisPayload,
  canGenerateAnalysis = false,
  generateAnalysisLabel,
  htmlReportAnalysisError = '',
  onGenerateAnalysis,
  styleMap,
}: SurveyResultsHtmlReportAnalysisControlsProps): React.ReactElement => {
  const responseCount = getAnalysisCount(analysisPayload, 'responses');
  const participantCount = getAnalysisCount(analysisPayload, 'participants');
  const questionCount = getAnalysisCount(analysisPayload, 'questions');
  const reasons = getAnalysisReasons(analysisPayload);

  return (
    <div className={styleMap.htmlReportOptionGroup}>
      <h6>{tr('Analysis views')}</h6>
      <p>
        {tr(
          '{responses} responses, {participants} participants, {questions} questions. AI mode uses synthetic participant IDs.',
          { responses: responseCount, participants: participantCount, questions: questionCount },
        )}
      </p>
      {reasons.length > 0 && (
        <Alert color="info" fade={false} className={styleMap.htmlReportInfo}>
          {reasons.join(' ')}
        </Alert>
      )}
      {htmlReportAnalysisError && (
        <Alert color="warning" fade={false} className={styleMap.htmlReportWarning}>
          {htmlReportAnalysisError}
        </Alert>
      )}
      <Button
        type="button"
        color="secondary"
        onClick={onGenerateAnalysis}
        disabled={!canGenerateAnalysis}
        className={styleMap.htmlReportGenerateButton}
        data-testid="ce-surveyresults-html-report-generate-analysis"
      >
        {generateAnalysisLabel}
      </Button>
    </div>
  );
};

export default SurveyResultsHtmlReportAnalysisControls;
