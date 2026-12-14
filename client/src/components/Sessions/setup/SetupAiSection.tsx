import React from 'react';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { Input } from 'reactstrap';

import { DEFAULT_TRANSCRIPTION_MODEL } from '../../../../../shared/aiDefaults.mjs';
import {
  AI_PROVIDER_OPTIONS,
  getAiModelOptions,
  normalizeAiModelForProvider,
  normalizeAiProvider,
  sessionAgentOnCloudflare,
  withSessionAgentOnCloudflare,
} from '../sessionWizardAiConfig';
import { DEFAULT_WORKERS_AI_MODEL } from '../../../../../shared/workersAiModels.mjs';
import { SetupCheck, SetupField, SetupSection, setupHelpId } from './SetupPrimitives';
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

const readModels = (draft: SetupSectionProps['draft']) => {
  const models = asRecord(asRecord(draft.ai).models);
  const fast = asRecord(models.fast);
  const thinking = asRecord(models.thinking);
  return {
    provider: normalizeAiProvider(fast.provider || thinking.provider || 'openai'),
    fast: text(fast.model),
    thinking: text(thinking.model),
  };
};

const describeModels = (draft: SetupSectionProps['draft']): string => {
  const { provider, fast, thinking } = readModels(draft);
  const models =
    fast && thinking && fast !== thinking ? tr('{fast} and {thinking}', { fast, thinking }) : fast || thinking;
  return `${providerLabel(provider)} ${models}`.trim();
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
  const { provider, fast, thinking } = readModels(draft);
  const ai = asRecord(draft.ai);
  const setProvider = (next: string) => {
    const models = asRecord(ai.models);
    // Each model moves onto the new provider's list.
    const moved = (role: 'fast' | 'thinking') => {
      const entry = asRecord(models[role]);
      return { ...entry, provider: next, model: normalizeAiModelForProvider(role, next, entry.model) };
    };
    onChange(['ai', 'models'], { ...models, fast: moved('fast'), thinking: moved('thinking') });
  };
  const modelSelect = (role: 'fast' | 'thinking', label: string, value: string, help: string) => {
    const id = `ce-setup-ai-${role}`;
    const options = getAiModelOptions(role, provider);
    return (
      <SetupField id={id} inline label={label} help={help}>
        <Input
          id={id}
          type="select"
          value={value}
          aria-describedby={setupHelpId(id)}
          data-testid={id}
          onChange={(event) => onChange(['ai', 'models', role, 'model'], event.target.value)}
        >
          {(options.includes(value) || !value ? options : [value, ...options]).map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </Input>
      </SetupField>
    );
  };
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
      quick={keys}
    >
      <SetupField
        id="ce-setup-ai-provider"
        inline
        label={tr('Provider')}
        help={tr(
          'The AI company whose models the session uses, with its key above. Transcription always uses OpenAI {model}, so voice interviews and group recordings need an OpenAI key too.',
          { model: DEFAULT_TRANSCRIPTION_MODEL },
        )}
      >
        <Input
          id="ce-setup-ai-provider"
          type="select"
          value={provider}
          aria-describedby={setupHelpId('ce-setup-ai-provider')}
          data-testid={E2E_TESTIDS.SETUP_AI_PROVIDER}
          onChange={(event) => setProvider(event.target.value)}
        >
          {AI_PROVIDER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </Input>
      </SetupField>
      {modelSelect('fast', tr('Everyday model'), fast, tr('Used for quick tasks such as tagging and drafts.'))}
      {modelSelect('thinking', tr('Thinking model'), thinking, tr('Used for harder tasks such as analysis.'))}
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
      {/* A Worker deployed from this release has the AI binding the choice needs. */}
      {sessionAgent && draft.sessionAgent ? <SessionAgentModelChoice draft={draft} onChange={onChange} /> : null}
    </SetupSection>
  );
};

// Voice interviews and group recordings transcribe with OpenAI.
export const SetupVoiceKeyNote = () => (
  <p className={styles.hint} data-testid="ce-setup-voice-openai-note">
    {tr('Voice interviews and group recordings transcribe with OpenAI, so they need an OpenAI key too.')}
  </p>
);
