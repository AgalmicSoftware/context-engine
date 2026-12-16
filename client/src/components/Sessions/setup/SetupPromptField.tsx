import React, { useMemo, useState } from 'react';
import { Input } from 'reactstrap';
import {
  buildSessionAgentMessages,
  SESSION_AGENT_DEFAULT_INSTRUCTIONS,
  type SessionAgentStyle,
} from '@ce-shared/sessionAgent.mjs';
import { tr } from '../../../utilities/i18n/translate';
import { trRich } from '../../../utilities/i18n/translateRich';
import { buildRealtimeInterviewInstructions } from '../../SurveyTool/sessionInterviewRealtimeInstructions';
import { SetupField, SetupReadOnly, setupHelpId } from './SetupPrimitives';
import { buildSuggestionPrompt } from './setupQuestionSuggestions';
import styles from './SessionSetup.module.scss';

type Kind = 'questions' | 'interview' | 'agents' | SessionAgentStyle;
type Props = {
  kind: Kind;
  id: string;
  label: string;
  help: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  recordsChats?: boolean;
  suggestQuestions?: boolean;
};

// Use the real builders with sample material only. The editable text stays in
// its original input, so even a literal copy of the marker is safe to type.
const SLOT = '[[CE_EDITABLE_INSTRUCTIONS]]';
const example = (kind: Kind, recordsChats: boolean, suggestQuestions: boolean): string => {
  switch (kind) {
    case 'questions':
      return buildSuggestionPrompt({ questionsGenPrompt: SLOT }, `[${tr('Context')}]`);
    case 'interview':
      return buildRealtimeInterviewInstructions({
        steeringPrompt: SLOT,
        openingPrompt: `[${tr('Opening question')}]`,
        questions: [{ id: 'preview', type: 'freeform', prompt: `[${tr('Question')}]`, options: [] }],
        suggestQuestions,
      });
    case 'agents':
      // Participating agents read the note and the guide as separate documents.
      return SLOT;
    default:
      return buildSessionAgentMessages({
        setting: { audiences: [], instructions: { [kind]: SLOT }, ...(recordsChats ? { history: true } : {}) },
        style: kind,
        question: '',
      }).messages[0].content;
  }
};

const explanation = (kind: Kind): React.ReactNode => {
  switch (kind) {
    case 'questions':
      return tr(
        'This example uses 10 questions and sample context. Generation uses the number you choose under Questions. Your guidance keeps the format and privacy rules in place.',
      );
    case 'interview':
      return tr('Your text guides the interviewer. This example shows the start of a participant interview.');
    case 'agents':
      return trRich('This is the entire public note for your session. Agents also read the <link>agent guide</link>.', {
        link: (name) => (
          <a href="/agent-guide.md" target="_blank" rel="noopener noreferrer">
            {name}
          </a>
        ),
      });
    default:
      return tr('Your text replaces the default style. Clear the box to restore it. The rules below always apply.');
  }
};

const SetupPromptField = ({
  kind,
  id,
  label,
  help,
  value,
  onChange,
  maxLength,
  recordsChats = false,
  suggestQuestions = false,
}: Props): React.ReactElement => {
  const [open, setOpen] = useState(false);
  const readOnly = React.useContext(SetupReadOnly);
  const [before, after] = useMemo(
    () => (open ? example(kind, recordsChats, suggestQuestions).split(SLOT) : []),
    [open, kind, recordsChats, suggestQuestions],
  );
  const fallback =
    (kind === 'general' || kind === 'detailed') && !value.trim() && SESSION_AGENT_DEFAULT_INSTRUCTIONS[kind];
  const toggle = (
    <button
      type="button"
      className={styles.previewToggle}
      aria-label={open ? tr('Hide preview for {label}', { label }) : tr('Preview {label}', { label })}
      aria-controls={`${id}-preview`}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      {open ? tr('Hide') : tr('Preview')}
    </button>
  );
  return (
    <SetupField id={id} label={label} help={help} action={readOnly ? null : toggle}>
      <div id={`${id}-preview`} className={open ? styles.promptPreview : undefined}>
        {open && <div id={`${id}-explanation`}>{explanation(kind)}</div>}
        {before && <div className={styles.promptText}>{before.trim()}</div>}
        <Input
          id={id}
          type="textarea"
          className={styles.textarea}
          value={value}
          maxLength={maxLength}
          aria-describedby={open ? `${id}-explanation ${setupHelpId(id)}` : setupHelpId(id)}
          data-testid={id}
          onChange={(event) => onChange(event.target.value)}
        />
        {open && fallback && <div className={styles.promptText}>{fallback}</div>}
        {after && (
          <div
            className={styles.promptRules}
            tabIndex={0}
            role="region"
            aria-label={tr('Built-in rules for {label}', { label })}
          >
            {after.trim()}
          </div>
        )}
      </div>
    </SetupField>
  );
};

export default SetupPromptField;
