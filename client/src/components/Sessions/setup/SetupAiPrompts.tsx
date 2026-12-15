import React from 'react';

import { STEERING_HELP, withSteeringPrompt } from '../InterviewSettingsFields';
import SetupAgentInstructionsField from './SetupAgentInstructionsField';
import SetupPromptField from './SetupPromptField';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import { tr } from '../../../utilities/i18n/translate';

type Props = Pick<SetupSectionProps, 'draft' | 'onChange'> & {
  /** A session on a Session Worker, which keeps the instructions for AI agents. */
  workerHosted: boolean;
};

// The prompts an admin can write, together under AI on /new and in Settings.
const SetupAiPrompts = ({ draft, onChange, workerHosted }: Props): React.ReactElement => {
  // Keep spaces and line breaks while typing. Normalization trims the saved value.
  const interview = asRecord(draft.interviewMode);
  return (
    <>
      <SetupPromptField
        kind="questions"
        id="ce-setup-questions-prompt"
        label={tr('Question-generation prompt')}
        help={tr('Extra instructions for the AI when it writes questions for this session.')}
        value={text(draft.questionsGenPrompt)}
        onChange={(value) => onChange(['questionsGenPrompt'], value)}
      />
      {draft.interviewModeEnabled !== false ? (
        <SetupPromptField
          kind="interview"
          id="ce-setup-steering-prompt"
          label={tr('Interview steering prompt')}
          help={STEERING_HELP}
          maxLength={3000}
          suggestQuestions={interview.suggestQuestions === true}
          value={text(interview.steeringPrompt)}
          onChange={(value) => onChange(['interviewMode'], withSteeringPrompt(draft.interviewMode, value))}
        />
      ) : null}
      {workerHosted ? (
        <SetupAgentInstructionsField
          value={text(draft.agentInstructions)}
          onChange={(value) => onChange(['agentInstructions'], value)}
        />
      ) : null}
    </>
  );
};

export default SetupAiPrompts;
