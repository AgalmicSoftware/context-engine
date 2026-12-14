import React from 'react';
import { Input } from 'reactstrap';

import { normalizeInterviewSettings } from '../../../../../shared/interviewSettings.mjs';
import { STEERING_HELP, withSteeringPrompt } from '../InterviewSettingsFields';
import SetupAgentInstructionsField from './SetupAgentInstructionsField';
import { SetupField, setupHelpId } from './SetupPrimitives';
import { text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

type Props = Pick<SetupSectionProps, 'draft' | 'onChange'> & {
  /** A session on a Session Worker, which keeps the instructions for AI agents. */
  workerHosted: boolean;
};

// The prompts an admin can write, together under AI on /new and in Settings.
const SetupAiPrompts = ({ draft, onChange, workerHosted }: Props): React.ReactElement => (
  <>
    <SetupField
      id="ce-setup-questions-prompt"
      label={tr('Question-generation prompt')}
      help={tr('Extra instructions for the AI when it writes questions for this session.')}
    >
      <Input
        id="ce-setup-questions-prompt"
        type="textarea"
        className={styles.textarea}
        value={text(draft.questionsGenPrompt)}
        aria-describedby={setupHelpId('ce-setup-questions-prompt')}
        onChange={(event) => onChange(['questionsGenPrompt'], event.target.value)}
      />
    </SetupField>
    {draft.interviewModeEnabled !== false ? (
      <SetupField id="ce-setup-steering-prompt" label={tr('Interview steering prompt')} help={STEERING_HELP}>
        <Input
          id="ce-setup-steering-prompt"
          type="textarea"
          className={styles.textarea}
          maxLength={3000}
          value={normalizeInterviewSettings(draft.interviewMode).steeringPrompt}
          aria-describedby={setupHelpId('ce-setup-steering-prompt')}
          onChange={(event) => onChange(['interviewMode'], withSteeringPrompt(draft.interviewMode, event.target.value))}
        />
      </SetupField>
    ) : null}
    {workerHosted ? (
      <SetupAgentInstructionsField
        value={text(draft.agentInstructions)}
        onChange={(value) => onChange(['agentInstructions'], value)}
      />
    ) : null}
  </>
);

export default SetupAiPrompts;
