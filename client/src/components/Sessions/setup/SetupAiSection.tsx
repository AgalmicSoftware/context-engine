import React from 'react';
import { Input } from 'reactstrap';

import { readSessionAgentModel } from '../sessionWizardAiConfig';
import { SetupCheck, SetupField, SetupSection, setupHelpId } from './SetupPrimitives';
import AiCostCalculator from './AiCostCalculator';
import AiUseTable, { describeAiModels, readAiTextModels } from './AiUseTable';
import SetupAiPrompts from './SetupAiPrompts';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

// Whether OpenRouter may send the session's requests only to providers that keep nothing. A draft that says nothing
// means on, as the Session Worker reads a config that says nothing.
const OpenRouterZdrChoice = ({ draft, onChange }: Pick<SetupSectionProps, 'draft' | 'onChange'>) => (
  <SetupCheck
    id="ce-setup-ai-openrouter-zdr"
    label={tr('Only zero-data-retention providers')}
    testId="ce-setup-ai-openrouter-zdr"
    help={tr(
      'Use only providers that don’t keep prompts or replies. If none can run the model, the request fails. This also applies to participants’ own keys.',
    )}
    checked={asRecord(draft.ai).openrouterZdr !== 'off'}
    onChange={(on) => onChange(['ai', 'openrouterZdr'], on ? 'only' : 'off')}
  />
);

// Whether each person's AI analysis comes with the two-page picture card, in
// setup and in settings. In setup the box starts ticked (a draft that says
// nothing means on). In settings the draft always holds true or false, false
// for a session that never saved the switch.
export const AnalysisCardChoice = ({
  id,
  draft,
  onChange,
}: Pick<SetupSectionProps, 'draft' | 'onChange'> & { id: string }) => (
  <SetupCheck
    id={id}
    label={tr('Analysis card')}
    testId={id}
    help={tr(
      'Participants can download or share a two-page picture card of their analysis. Portraits use your OpenAI key. Existing cards are hidden when this is off.',
    )}
    checked={draft.analysisCardEnabled !== false}
    onChange={(on) => onChange(['analysisCardEnabled'], on)}
  />
);

// The efforts' names in the list and in the section's summary; the saved value stays the English word.
const EFFORT_NAMES: Record<string, string> = { low: tr('low'), medium: tr('medium'), high: tr('high') };
const EFFORT_SUMMARIES: Record<string, string> = {
  low: tr('low effort'),
  medium: tr('medium effort'),
  high: tr('high effort'),
};

const summarizeAi = (draft: SetupSectionProps['draft']): string => {
  const effort = text(asRecord(draft.ai).reasoningEffort) || 'low';
  return [describeAiModels(draft), EFFORT_SUMMARIES[effort] || tr('{effort} effort', { effort })].join(' · ');
};

type AiProps = SetupSectionProps & {
  /** /new: the provider key inputs, which stay visible (keys are never saved). */
  keys?: React.ReactNode;
  /** Who may ask the Session Agent, for a session on a Session Worker. */
  sessionAgent?: React.ReactNode;
  /** A session on a Session Worker, which keeps the analysis card's setting. */
  workerHosted?: boolean;
};

const REASONING_EFFORTS = ['low', 'medium', 'high'];

export const SetupAiSection = ({
  draft,
  onChange,
  mode,
  open,
  onToggle,
  keys = null,
  sessionAgent = null,
  workerHosted = false,
}: AiProps) => {
  const ai = asRecord(draft.ai);
  const textModels = readAiTextModels(draft);
  const onOpenRouter = [textModels.fast, textModels.thinking, readSessionAgentModel(ai.models)].some(
    (entry) => entry?.provider === 'openrouter',
  );
  return (
    <SetupSection
      sectionKey="ai"
      title={tr('AI')}
      summary={[
        summarizeAi(draft),
        sessionAgent && draft.sessionAgent ? tr('Session Agent on') : '',
        workerHosted && draft.analysisCardEnabled === false ? tr('Analysis card off') : '',
      ]
        .filter(Boolean)
        .join(' · ')}
      open={open}
      onToggle={onToggle}
      action={
        <AiCostCalculator draft={draft} onChange={onChange} sessionAgent={!!sessionAgent && !!draft.sessionAgent} />
      }
      quick={
        <>
          <AiUseTable
            draft={draft}
            onChange={onChange}
            sessionAgent={!!sessionAgent && !!draft.sessionAgent}
            offerOpenRouter={mode === 'create' && workerHosted && !!keys}
          />
          {keys}
        </>
      }
    >
      <SetupField
        id="ce-setup-ai-effort"
        inline
        label={tr('Reasoning effort')}
        help={tr('Low works for most sessions. Higher settings give the model more time for complex questions.')}
      >
        <Input
          id="ce-setup-ai-effort"
          type="select"
          value={text(ai.reasoningEffort) || 'low'}
          aria-describedby={setupHelpId('ce-setup-ai-effort')}
          onChange={(event) => onChange(['ai', 'reasoningEffort'], event.target.value)}
        >
          {REASONING_EFFORTS.map((effort) => (
            <option key={effort} value={effort}>
              {EFFORT_NAMES[effort] || effort}
            </option>
          ))}
        </Input>
      </SetupField>
      {workerHosted && onOpenRouter ? <OpenRouterZdrChoice draft={draft} onChange={onChange} /> : null}
      <SetupAiPrompts draft={draft} onChange={onChange} workerHosted={workerHosted} />
      <SetupField
        inline
        id="ce-setup-default-tags"
        label={tr('Tag suggestions')}
        help={tr('Suggested tags for AI question tagging. Separate with commas.')}
      >
        <Input
          id="ce-setup-default-tags"
          value={text(draft.defaultTags)}
          aria-describedby={setupHelpId('ce-setup-default-tags')}
          onChange={(event) => onChange(['defaultTags'], event.target.value)}
        />
      </SetupField>
      {workerHosted ? <AnalysisCardChoice id="ce-setup-analysis-card" draft={draft} onChange={onChange} /> : null}
      {sessionAgent}
    </SetupSection>
  );
};

// Voice interviews and group recordings transcribe with OpenAI.
export const SetupVoiceKeyNote = () => (
  <p className={styles.hint} data-testid="ce-setup-voice-openai-note">
    {tr('Voice interviews and transcription need an OpenAI key.')}
  </p>
);
