import React from 'react';
import CreateQuestionsAndSurveys from './CreateQuestionsAndSurveys';
import SessionInterviewReviewSection from './SessionInterviewReviewSection';
import styles from './SurveyTool.module.scss';
import type { GeneratedSurveyStatement } from './SurveyGenerator/surveyGeneratorHelpers';
import { tr } from '../../utilities/i18n/translate';

type CreatorProps = React.ComponentProps<typeof CreateQuestionsAndSurveys>;
export default function SessionInterviewSuggestions({
  questions,
  onChange,
  creatorProps,
  hidden,
}: {
  questions: GeneratedSurveyStatement[];
  onChange: (remaining: GeneratedSurveyStatement[], removed: GeneratedSurveyStatement[]) => void;
  hidden?: boolean;
  creatorProps: Partial<CreatorProps>;
}) {
  // Editing the prompt can change the content ID. Keep the original suggestion's ID as the stable row key
  // so dismissals also remove the right question from the interview's saved review.
  const drafts = React.useMemo(() => questions.map((question) => ({ ...question, uiKey: question.id })), [questions]);
  return (
    <SessionInterviewReviewSection
      hidden={hidden}
      title={tr('Suggested new questions ({count})', { count: questions.length })}
      className={styles.sessionInterviewSuggestions}
      helpId="ce-interview-suggestions-help"
      help={tr(
        'Review and edit these question drafts and tags before uploading them. They have not been added to the session.',
      )}
    >
      <CreateQuestionsAndSurveys
        {...creatorProps}
        preformedQuestions={drafts}
        onDraftQuestionsChange={(remaining) => {
          creatorProps.onDraftQuestionsChange?.(remaining);
          if (remaining.length >= questions.length) return;
          const ids = new Set(remaining.map((row) => row.uiKey));
          onChange(
            questions.filter((question) => ids.has(question.id)),
            questions.filter((question) => !ids.has(question.id)),
          );
        }}
        preformedMode="questions"
        interviewQuestionReview
        questionSubmitLabel={tr('Upload Questions')}
        submitClassName={styles.sessionInterviewSubmitButton}
        documentURLs={[]}
      />
    </SessionInterviewReviewSection>
  );
}
