import React from 'react';
import { Input } from 'reactstrap';

import { InterviewVoiceModelSelect, VOICE_MODEL_HELP } from '../InterviewSettingsFields';
import { DEFAULT_WORKERS_AI_MODEL, WORKERS_AI_PROVIDER } from '../../../../../shared/workersAiModels.mjs';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { tr } from '../../../utilities/i18n/translate';
import {
  AI_PROVIDER_OPTIONS,
  getAiModelOptions,
  normalizeAiModelForProvider,
  normalizeAiProvider,
  getSessionAgentModelOptions,
  readSessionAgentModel,
  withSessionAgentModel,
} from '../sessionWizardAiConfig';
import { SetupHelp, setupHelpId } from './SetupPrimitives';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

type TextRole = 'fast' | 'thinking';

const ROLES: Record<TextRole, { label: string; hint: string; help: string }> = {
  fast: {
    label: tr('Everyday'),
    hint: tr('tagging and drafts'),
    help: tr('Changing this provider also changes Thinking if both use the same provider.'),
  },
  thinking: {
    label: tr('Thinking'),
    hint: tr('analysis and harder tasks'),
    help: tr('Use this model for analysis and question suggestions.'),
  },
};

const CLOUDFLARE = 'cloudflare';
const OPENAI_NAME = 'OpenAI'; // i18n-ignore: brand name
const CLOUDFLARE_NAME = 'Cloudflare'; // i18n-ignore: brand name

/** The provider and model of each text role, as the draft holds them. */
export const readAiTextModels = (draft: SetupSectionProps['draft']) => {
  const models = asRecord(asRecord(draft.ai).models);
  const entry = (role: TextRole) => {
    const model = asRecord(models[role]);
    return { provider: normalizeAiProvider(model.provider || 'openai'), model: text(model.model) };
  };
  return { fast: entry('fast'), thinking: entry('thinking') };
};

const providerName = (value: string) => AI_PROVIDER_OPTIONS.find((option) => option.value === value)?.label || value;

// "OpenAI a and b", or each model with its own provider when the two differ.
export const describeAiModels = (draft: SetupSectionProps['draft']): string => {
  const { fast, thinking } = readAiTextModels(draft);
  const named = (entry: { provider: string; model: string }) => `${providerName(entry.provider)} ${entry.model}`.trim();
  if (fast.provider !== thinking.provider && fast.model && thinking.model) {
    return tr('{fast} and {thinking}', { fast: named(fast), thinking: named(thinking) });
  }
  const models =
    fast.model && thinking.model && fast.model !== thinking.model
      ? tr('{fast} and {thinking}', { fast: fast.model, thinking: thinking.model })
      : fast.model || thinking.model;
  return `${providerName(fast.provider)} ${models}`.trim();
};

type Props = Pick<SetupSectionProps, 'draft' | 'onChange'> & {
  /** The Session Agent is on, so its row shows. */
  sessionAgent?: boolean;
  /** Cloudflare's open model can be chosen for the Session Agent; one already chosen stays listed. */
  cloudflare?: boolean;
  /** OpenRouter can be chosen; where it can't, a use already on it stays as it is. */
  openRouter?: boolean;
  offerOpenRouter?: boolean;
  gptLive11Supported?: boolean | null;
};

// What each kind of AI work runs on: one row per use, with its provider and model.
export const AiUseTable = ({
  draft,
  onChange,
  sessionAgent = false,
  cloudflare = true,
  openRouter = true,
  offerOpenRouter = false,
  gptLive11Supported = true,
}: Props) => {
  const closed = (value: string) => value === 'openrouter' && !openRouter;
  const ai = asRecord(draft.ai);
  const models = asRecord(ai.models);
  const chosen = readAiTextModels(draft);
  // The Session Agent's own model; without one it follows the everyday model.
  const own = readSessionAgentModel(ai.models);
  const agent = own || chosen.fast;
  const onCloudflare = agent.provider === WORKERS_AI_PROVIDER;
  const agentOptions = getSessionAgentModelOptions(agent.provider);
  const setAgent = (provider: string, model: string) =>
    onChange(
      ['ai', 'models'],
      withSessionAgentModel(
        models,
        provider === chosen.fast.provider && model === chosen.fast.model ? null : { provider, model },
      ),
    );
  // A new provider starts on the page's model for it, else on its first everyday model.
  const setAgentProvider = (value: string) => {
    if (value === CLOUDFLARE) return setAgent(WORKERS_AI_PROVIDER, DEFAULT_WORKERS_AI_MODEL);
    const pagesOwn = [chosen.fast, chosen.thinking].find((entry) => entry.provider === value);
    return setAgent(value, pagesOwn?.model || getSessionAgentModelOptions(value)[0] || '');
  };

  const moved = (role: TextRole, provider: string) => ({
    ...asRecord(models[role]),
    provider,
    model: normalizeAiModelForProvider(role, provider, asRecord(models[role]).model),
  });
  const setProvider = (role: TextRole, provider: string) => {
    const together = role === 'fast' && chosen.fast.provider === chosen.thinking.provider;
    onChange(['ai', 'models'], {
      ...models,
      [role]: moved(role, provider),
      ...(together ? { thinking: moved('thinking', provider) } : {}),
    });
  };

  // One use: its label with a "?", then its provider and its model. The group shares the one "?".
  const rowFor = (
    id: string,
    label: string,
    hint: string,
    help: string,
    provider: React.ReactNode,
    model: React.ReactNode,
  ) => (
    <div key={id} role="group" aria-labelledby={`${id}-use`} className={styles.aiUse}>
      <div className={styles.aiUseLabel}>
        <span className={styles.fieldLabelRow}>
          <span id={`${id}-use`} className={styles.fieldLabel}>
            {label}
          </span>
          <SetupHelp id={id} label={label} help={help} />
        </span>
        <span className={styles.hint}>{hint}</span>
      </div>
      <div>{provider}</div>
      <div>{model}</div>
    </div>
  );
  const fixed = (value: string, note = '') => (
    <>
      <span>{value}</span>
      {note ? <span className={styles.hint}>{note}</span> : null}
    </>
  );

  const textRow = (role: TextRole) => {
    const { provider, model } = chosen[role];
    const { label, hint, help } = ROLES[role];
    const id = `ce-setup-ai-${role}`;
    const options = getAiModelOptions(role, provider);
    return rowFor(
      id,
      label,
      hint,
      help,
      <Input
        id={`${id}-provider`}
        type="select"
        value={provider}
        aria-label={tr('{use} provider', { use: label })}
        aria-describedby={setupHelpId(id)}
        data-testid={role === 'fast' ? E2E_TESTIDS.SETUP_AI_PROVIDER : `${id}-provider`}
        onChange={(event) => setProvider(role, event.target.value)}
      >
        {AI_PROVIDER_OPTIONS.map((option) => (
          <option
            key={option.value}
            value={option.value}
            disabled={(option.disabled || closed(option.value)) && option.value !== provider}
          >
            {option.label}
          </option>
        ))}
      </Input>,
      <Input
        id={id}
        type="select"
        value={model}
        aria-label={tr('{use} model', { use: label })}
        data-testid={id}
        onChange={(event) => onChange(['ai', 'models', role, 'model'], event.target.value)}
      >
        {(options.includes(model) || !model ? options : [model, ...options]).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Input>,
    );
  };

  const listed = getAiModelOptions('transcription', 'openai');
  const transcription = text(asRecord(models.transcription).model) || listed[0];
  // A model already set stays listed, so the field shows the truth.
  const transcriptionOptions = listed.includes(transcription) ? listed : [transcription, ...listed];
  const agentLabel = tr('Session Agent');
  const transcriptionLabel = tr('Transcription');
  return (
    <div className={styles.aiUses} data-testid="ce-setup-ai-uses">
      {offerOpenRouter && openRouter && chosen.fast.provider === 'openai' && chosen.thinking.provider === 'openai' ? (
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.button}
            data-testid="ce-setup-openrouter-text"
            onClick={() => {
              setProvider('fast', 'openrouter');
              document.getElementById('ce-setup-ai-fast-provider')?.focus();
            }}
          >
            {tr('Use OpenRouter for text')}
          </button>
        </div>
      ) : null}
      {/* The column names are for the eye; each select carries its own name. */}
      <div className={`${styles.aiUse} ${styles.aiUsesHead}`} aria-hidden="true">
        <span>{tr('Use')}</span>
        <span>{tr('Provider')}</span>
        <span>{tr('Model')}</span>
      </div>
      {textRow('fast')}
      {textRow('thinking')}
      {sessionAgent
        ? rowFor(
            'ce-setup-ai-agent',
            agentLabel,
            tr('answers people’s questions'),
            tr(
              'The agent starts on Everyday. Cloudflare runs on the hosting account and is billed to that account, with no key to add.',
            ),
            <Input
              id="ce-setup-ai-agent-provider"
              type="select"
              value={onCloudflare ? CLOUDFLARE : agent.provider}
              aria-label={tr('{use} provider', { use: agentLabel })}
              aria-describedby={setupHelpId('ce-setup-ai-agent')}
              data-testid="ce-ai-session-agent-provider"
              onChange={(event) => setAgentProvider(event.target.value)}
            >
              {AI_PROVIDER_OPTIONS.filter((option) => !option.disabled).map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                  disabled={closed(option.value) && option.value !== agent.provider}
                >
                  {option.label}
                </option>
              ))}
              {cloudflare || onCloudflare ? <option value={CLOUDFLARE}>{CLOUDFLARE_NAME}</option> : null}
            </Input>,
            onCloudflare ? (
              fixed(agent.model.split('/').pop() || '', tr('no key needed'))
            ) : (
              <Input
                id="ce-setup-ai-agent"
                type="select"
                value={agent.model}
                aria-label={tr('{use} model', { use: agentLabel })}
                data-testid="ce-setup-ai-agent"
                onChange={(event) => setAgent(agent.provider, event.target.value)}
              >
                {(agentOptions.includes(agent.model) ? agentOptions : [agent.model, ...agentOptions]).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Input>
            ),
          )
        : null}
      {rowFor(
        'ce-setup-ai-transcription',
        transcriptionLabel,
        tr('recorded answers'),
        tr('Turns voice answers and recordings into text. Transcription uses OpenAI.'),
        OPENAI_NAME,
        <Input
          id="ce-setup-ai-transcription"
          type="select"
          value={transcription}
          aria-label={tr('{use} model', { use: transcriptionLabel })}
          aria-describedby={setupHelpId('ce-setup-ai-transcription')}
          data-testid="ce-setup-ai-transcription"
          onChange={(event) =>
            onChange(['ai', 'models', 'transcription'], {
              ...asRecord(models.transcription),
              provider: 'openai',
              model: event.target.value,
            })
          }
        >
          {transcriptionOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Input>,
      )}
      {draft.interviewModeEnabled !== false
        ? rowFor(
            'ce-setup-ai-voice',
            tr('Voice interview'),
            tr('live spoken interviews'),
            VOICE_MODEL_HELP,
            OPENAI_NAME,
            <InterviewVoiceModelSelect
              id="ce-setup-ai-voice"
              value={asRecord(draft.interviewMode).realtimeModel}
              gptLive11Supported={gptLive11Supported}
              onChange={(model) => onChange(['interviewMode', 'realtimeModel'], model)}
            />,
          )
        : null}
    </div>
  );
};

export default AiUseTable;
