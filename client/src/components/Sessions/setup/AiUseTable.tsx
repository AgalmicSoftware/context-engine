import React from 'react';
import { Input } from 'reactstrap';

import { DEFAULT_REALTIME_INTERVIEW_MODEL } from '../../../../../shared/realtimeInterviewConfig.mjs';
import { DEFAULT_WORKERS_AI_MODEL } from '../../../../../shared/workersAiModels.mjs';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { tr } from '../../../utilities/i18n/translate';
import {
  AI_PROVIDER_OPTIONS,
  getAiModelOptions,
  normalizeAiModelForProvider,
  normalizeAiProvider,
  sessionAgentOnCloudflare,
  withSessionAgentOnCloudflare,
} from '../sessionWizardAiConfig';
import { SetupHelp, setupHelpId } from './SetupPrimitives';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

type TextRole = 'fast' | 'thinking';

const ROLES: Record<TextRole, { label: string; hint: string; help: string }> = {
  fast: {
    label: tr('Everyday'),
    hint: tr('tagging and drafts'),
    help: tr(
      'Used for quick tasks such as tagging and drafts. Changing its provider moves the thinking model too while both are on the same one.',
    ),
  },
  thinking: {
    label: tr('Thinking'),
    hint: tr('analysis and harder tasks'),
    help: tr('Used for harder tasks such as analysis.'),
  },
};

const CLOUDFLARE = 'cloudflare';
const OPENAI_NAME = 'OpenAI'; // i18n-ignore: brand name
const CLOUDFLARE_NAME = 'Cloudflare'; // i18n-ignore: brand name
const providerName = (value: string) => AI_PROVIDER_OPTIONS.find((option) => option.value === value)?.label || value;

/** The provider and model of each text role, as the draft holds them. */
export const readAiTextModels = (draft: SetupSectionProps['draft']) => {
  const models = asRecord(asRecord(draft.ai).models);
  const entry = (role: TextRole) => {
    const model = asRecord(models[role]);
    return { provider: normalizeAiProvider(model.provider || 'openai'), model: text(model.model) };
  };
  return { fast: entry('fast'), thinking: entry('thinking') };
};

type Props = Pick<SetupSectionProps, 'draft' | 'onChange'> & {
  /** The Session Agent is on, so its row shows. */
  sessionAgent?: boolean;
};

// What each kind of AI work runs on: one row per use, with its provider and model.
export const AiUseTable = ({ draft, onChange, sessionAgent = false }: Props) => {
  const ai = asRecord(draft.ai);
  const models = asRecord(ai.models);
  const chosen = readAiTextModels(draft);
  const onCloudflare = sessionAgentOnCloudflare(ai);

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
          <option key={option.value} value={option.value} disabled={option.disabled}>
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
              'Where the Session Agent answers: on the everyday model with the session’s key, or on an open model on the Cloudflare account that hosts the session’s Worker, billed to that account, with no key to add.',
            ),
            <Input
              id="ce-setup-ai-agent-provider"
              type="select"
              value={onCloudflare ? CLOUDFLARE : chosen.fast.provider}
              aria-label={tr('{use} provider', { use: agentLabel })}
              aria-describedby={setupHelpId('ce-setup-ai-agent')}
              data-testid="ce-ai-session-agent-provider"
              onChange={(event) =>
                onChange(['ai', 'models'], withSessionAgentOnCloudflare(models, event.target.value === CLOUDFLARE))
              }
            >
              <option value={chosen.fast.provider}>{providerName(chosen.fast.provider)}</option>
              <option value={CLOUDFLARE}>{CLOUDFLARE_NAME}</option>
            </Input>,
            onCloudflare
              ? fixed(DEFAULT_WORKERS_AI_MODEL.split('/').pop() || '', tr('no key needed'))
              : fixed(chosen.fast.model, tr('the everyday model')),
          )
        : null}
      {rowFor(
        'ce-setup-ai-transcription',
        transcriptionLabel,
        tr('recorded answers'),
        tr('Turns voice answers and recordings into text. Transcription uses OpenAI.'),
        fixed(OPENAI_NAME, tr('OpenAI only')),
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
            tr(
              'The model that speaks in voice interviews. Only OpenAI offers one here. Choose it under Participation, with the other interview settings.',
            ),
            fixed(OPENAI_NAME, tr('OpenAI only')),
            fixed(
              text(asRecord(draft.interviewMode).realtimeModel) || DEFAULT_REALTIME_INTERVIEW_MODEL,
              tr('set under Participation'),
            ),
          )
        : null}
    </div>
  );
};

export default AiUseTable;
