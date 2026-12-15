import React from 'react';
import { Input } from 'reactstrap';

import {
  AI_PROVIDER_OPTIONS,
  readSessionAgentModel,
  sessionAgentOnCloudflare,
  withSessionAgentOnCloudflare,
} from '../sessionWizardAiConfig';
import { DEFAULT_WORKERS_AI_MODEL } from '../../../../../shared/workersAiModels.mjs';
import { SetupCheck, SetupField, SetupSection, setupHelpId } from './SetupPrimitives';
import AiCostCalculator from './AiCostCalculator';
import AiUseTable, { readAiTextModels } from './AiUseTable';
import SetupAiPrompts from './SetupAiPrompts';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

const CLOUDFLARE_MODEL_NAME = DEFAULT_WORKERS_AI_MODEL.split('/').pop();

// Under the Session Agent's settings, in setup and in settings: whether it
// answers with Cloudflare's open model instead of the session's AI provider.
export const SessionAgentModelChoice = ({ draft, onChange }: Pick<SetupSectionProps, 'draft' | 'onChange'>) => (
  <SetupCheck
    id="ce-ai-session-agent-cloudflare"
    label={tr('Answer with an open model on Cloudflare')}
    testId="ce-ai-session-agent-cloudflare"
    help={tr(
      "The Session Agent answers with {model}, an open model, on the Cloudflare account that hosts the session's Worker, billed to that account, with no key to add. Cloudflare says it doesn't train on prompts or keep them after the reply. Everything else, including voice, transcription and drafting, keeps the session's AI provider. A Worker deployed before this release needs a redeploy first.",
      { model: CLOUDFLARE_MODEL_NAME || '' },
    )}
    checked={sessionAgentOnCloudflare(draft.ai)}
    onChange={(on) => onChange(['ai', 'models'], withSessionAgentOnCloudflare(asRecord(draft.ai).models, on))}
  />
);

// Whether OpenRouter may send the session's requests only to providers that keep nothing. A draft that says nothing
// means on, as the Session Worker reads a config that says nothing.
const OpenRouterZdrChoice = ({ draft, onChange }: Pick<SetupSectionProps, 'draft' | 'onChange'>) => (
  <SetupCheck
    id="ce-setup-ai-openrouter-zdr"
    label={tr('Only zero-data-retention providers')}
    testId="ce-setup-ai-openrouter-zdr"
    help={tr(
      'OpenRouter passes each request to a provider that runs the model. Ticked, it uses only providers that keep no prompts or replies, and a request fails when the model has none. Unticked, it may use any provider. People who use their own OpenRouter key in this session are held to the same choice. Create stops if the session’s Worker is too old to apply it.',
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
      'Adds a two-page picture card to each person’s AI analysis: a title, the historical figure they are matched with and a portrait of that figure, and three of their answers, to download as a picture, GIF or video. People can show their own card on their page to everyone signed in, and take it off. Each card is one more AI request for that person, and each new portrait is drawn with the session’s OpenAI key, at most 60 a day. Turned off, no card is made or shown, and saved cards are hidden until it is turned back on.',
    )}
    checked={draft.analysisCardEnabled !== false}
    onChange={(on) => onChange(['analysisCardEnabled'], on)}
  />
);

const providerLabel = (value: string) => AI_PROVIDER_OPTIONS.find((option) => option.value === value)?.label || value;

// "OpenAI a and b", or each model with its own provider when the two differ.
const describeModels = (draft: SetupSectionProps['draft']): string => {
  const { fast, thinking } = readAiTextModels(draft);
  const named = (entry: { provider: string; model: string }) =>
    `${providerLabel(entry.provider)} ${entry.model}`.trim();
  if (fast.provider !== thinking.provider && fast.model && thinking.model) {
    return tr('{fast} and {thinking}', { fast: named(fast), thinking: named(thinking) });
  }
  const models =
    fast.model && thinking.model && fast.model !== thinking.model
      ? tr('{fast} and {thinking}', { fast: fast.model, thinking: thinking.model })
      : fast.model || thinking.model;
  return `${providerLabel(fast.provider)} ${models}`.trim();
};

// The efforts' names in the list and in the section's summary; the saved value stays the English word.
const EFFORT_NAMES: Record<string, string> = { low: tr('low'), medium: tr('medium'), high: tr('high') };
const EFFORT_SUMMARIES: Record<string, string> = {
  low: tr('low effort'),
  medium: tr('medium effort'),
  high: tr('high effort'),
};

const summarizeAi = (draft: SetupSectionProps['draft']): string => {
  const effort = text(asRecord(draft.ai).reasoningEffort) || 'low';
  return [describeModels(draft), EFFORT_SUMMARIES[effort] || tr('{effort} effort', { effort })].join(' · ');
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
          <AiUseTable draft={draft} onChange={onChange} sessionAgent={!!sessionAgent && !!draft.sessionAgent} />
          {keys}
        </>
      }
    >
      <SetupField
        id="ce-setup-ai-effort"
        inline
        label={tr('Reasoning effort')}
        help={tr(
          'How long a model that reasons thinks before it answers. Higher can give better questions and analysis, but is slower and costs more; low suits most sessions.',
        )}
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
    {tr('Voice interviews and group recordings transcribe with OpenAI, so they need an OpenAI key too.')}
  </p>
);
