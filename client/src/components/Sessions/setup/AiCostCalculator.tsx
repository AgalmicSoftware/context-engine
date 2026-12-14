import React, { useEffect, useState } from 'react';
import { Input, Modal, ModalBody } from 'reactstrap';

import { DEFAULT_REALTIME_INTERVIEW_MODEL } from '../../../../../shared/realtimeInterviewConfig.mjs';
import { DEFAULT_WORKERS_AI_MODEL, WORKERS_AI_PROVIDER } from '../../../../../shared/workersAiModels.mjs';
import { estimateAiCost, formatAiCost, PRICES_READ_ON, type AiCostLine } from '../../../utilities/ai/aiCostEstimate';
import { copyText } from '../../../utilities/ui/copyText';
import { tr } from '../../../utilities/i18n/translate';
import { normalizeAiProvider, sessionAgentOnCloudflare } from '../sessionWizardAiConfig';
import { SetupCheck, SetupHelp } from './SetupPrimitives';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

/** The page address that opens the calculator: /session/new#ai-cost. */
export const AI_COST_HASH = '#ai-cost';

const ABOUT = tr(
  'A rough figure for the session’s AI, from the providers’ list prices and typical use: context cards and fitting voice interviews to answers on the everyday model, question generation, each person’s analysis and three results builds on the thinking model, three Session Agent questions a person, and voice interviews by the minute. Transcription of recordings, pictures and Cloudflare’s hosting are not counted. Your provider bills the real amount.',
);

const USE_NAMES: Record<AiCostLine['use'], string> = {
  fast: tr('Everyday'),
  thinking: tr('Thinking'),
  sessionAgent: tr('Session Agent'),
  voice: tr('Voice interview'),
};

const PRICES_DATE = new Date(PRICES_READ_ON).toLocaleDateString(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const wholeNumber = (value: string) => Math.max(0, Math.floor(Number(value)) || 0);

/** The models the draft would run, in the shape the estimate takes. */
const readDraft = (draft: SetupSectionProps['draft'], sessionAgent: boolean) => {
  const ai = asRecord(draft.ai);
  const models = asRecord(ai.models);
  const entry = (role: 'fast' | 'thinking') => {
    const model = asRecord(models[role]);
    return { provider: normalizeAiProvider(model.provider || 'openai'), model: text(model.model) };
  };
  const fast = entry('fast');
  return {
    fast,
    thinking: entry('thinking'),
    effort: text(ai.reasoningEffort) || 'low',
    sessionAgent: !sessionAgent
      ? null
      : sessionAgentOnCloudflare(ai)
        ? { provider: WORKERS_AI_PROVIDER, model: DEFAULT_WORKERS_AI_MODEL }
        : fast,
    interviews: draft.interviewModeEnabled !== false,
    voiceModel: text(asRecord(draft.interviewMode).realtimeModel) || DEFAULT_REALTIME_INTERVIEW_MODEL,
  };
};

type Props = Pick<SetupSectionProps, 'draft'> & {
  /** The Session Agent is on, so it is priced. */
  sessionAgent?: boolean;
};

// "Estimate cost" in the AI section: a dialog that prices the models chosen on
// the page for a number of people and answers. Its own address opens it.
export const AiCostCalculator = ({ draft, sessionAgent = false }: Props) => {
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && window.location.hash === AI_COST_HASH);
  const [participants, setParticipants] = useState(50);
  const [answersEach, setAnswersEach] = useState(40);
  const [voice, setVoice] = useState(false);
  const [minutesEach, setMinutesEach] = useState(10);
  const [copied, setCopied] = useState(false);
  const chosen = readDraft(draft, sessionAgent);
  // Priced only where the session offers voice interviews.
  const withVoice = voice && chosen.interviews;

  useEffect(() => {
    const onHash = () => window.location.hash === AI_COST_HASH && setOpen(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const estimate = estimateAiCost({
    participants,
    answersEach,
    fast: chosen.fast,
    thinking: chosen.thinking,
    effort: chosen.effort,
    sessionAgent: chosen.sessionAgent,
    voice: withVoice ? { model: chosen.voiceModel, minutesEach } : null,
  });
  const close = () => {
    setOpen(false);
    setCopied(false);
    if (window.location.hash === AI_COST_HASH) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  };
  const copyLink = async () => {
    setCopied(await copyText(`${window.location.origin}${window.location.pathname}${AI_COST_HASH}`));
  };
  // `step` adds a minus and a plus button around the number.
  const numberField = (id: string, label: string, value: number, set: (next: number) => void, step = 0) => {
    const stepButton = (by: number, name: string, sign: string) => (
      <button
        type="button"
        className={`${styles.button} ${styles.iconButton}`}
        aria-label={name}
        data-testid={`${id}-${by < 0 ? 'less' : 'more'}`}
        onClick={() => set(Math.max(0, value + by))}
      >
        <span aria-hidden="true">{sign}</span>
      </button>
    );
    return (
      <div className={`${styles.field} ${styles.fieldInline}`}>
        <label htmlFor={id} className={styles.fieldLabel}>
          {label}
        </label>
        {step ? stepButton(-step, tr('Fewer minutes'), '−') : null}
        <Input
          id={id}
          type="number"
          min={0}
          inputMode="numeric"
          className={styles.costNumber}
          value={value}
          data-testid={id}
          onChange={(event) => set(wholeNumber(event.target.value))}
        />
        {step ? stepButton(step, tr('More minutes'), '+') : null}
      </div>
    );
  };

  return (
    <div className={styles.buttonRow}>
      <button
        type="button"
        className={styles.button}
        aria-haspopup="dialog"
        data-testid="ce-ai-cost-open"
        onClick={() => setOpen(true)}
      >
        {tr('Estimate cost')}
      </button>
      <Modal isOpen={open} toggle={close} labelledBy="ce-ai-cost-title" contentClassName={styles.aiDialog}>
        <ModalBody data-testid="ce-ai-cost-dialog">
          <div className={styles.aiDialogHeader}>
            <div className={styles.fieldLabelRow}>
              <h2 id="ce-ai-cost-title" className={styles.aiDialogTitle}>
                {tr('Estimate AI cost')}
              </h2>
              <SetupHelp id="ce-ai-cost" label={tr('Estimate AI cost')} help={ABOUT} />
            </div>
            <button
              type="button"
              className={styles.aiDialogClose}
              data-ce-control-appearance="frameless"
              aria-label={tr('Close')}
              onClick={close}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className={styles.costInputs}>
            {numberField('ce-ai-cost-participants', tr('Participants'), participants, setParticipants)}
            {numberField('ce-ai-cost-answers', tr('Answers each'), answersEach, setAnswersEach)}
          </div>
          {chosen.interviews ? (
            <div className={styles.costInputs}>
              <SetupCheck
                id="ce-ai-cost-voice"
                label={tr('Voice interviews')}
                testId="ce-ai-cost-voice"
                checked={voice}
                onChange={setVoice}
              />
              {voice ? numberField('ce-ai-cost-minutes', tr('Minutes each'), minutesEach, setMinutesEach, 5) : null}
            </div>
          ) : null}
          <table className={styles.costTable}>
            <thead>
              <tr>
                <th scope="col">{tr('Use')}</th>
                <th scope="col">{tr('Model')}</th>
                <th scope="col">{tr('Cost')}</th>
              </tr>
            </thead>
            <tbody>
              {estimate.lines.map((line) => (
                <tr key={line.use} data-testid={`ce-ai-cost-line-${line.use}`}>
                  <th scope="row">{USE_NAMES[line.use]}</th>
                  <td>{line.model}</td>
                  <td>{line.cost === null ? tr('no list price') : formatAiCost(line.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.costTotal} data-testid="ce-ai-cost-total">
            {tr('About {cost} for this session', { cost: formatAiCost(estimate.total) })}
            <span className={styles.hint}>
              {tr('≈ {cost} per participant', { cost: formatAiCost(estimate.perParticipant) })}
            </span>
          </p>
          <p className={styles.hint}>
            {estimate.unpriced ? tr('A model with no list price here is left out of the total.') + ' ' : ''}
            {tr('An estimate from list prices on {date}. Your provider bills the real amount.', {
              date: PRICES_DATE,
            })}
          </p>
          <div className={`${styles.buttonRow} ${styles.costActions}`}>
            <button type="button" className={styles.button} data-testid="ce-ai-cost-copy-link" onClick={copyLink}>
              {copied ? tr('Link copied') : tr('Copy link')}
            </button>
          </div>
        </ModalBody>
      </Modal>
    </div>
  );
};

export default AiCostCalculator;
