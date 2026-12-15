import React, { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp, faShareAlt } from '@fortawesome/free-solid-svg-icons';
import { Input, Modal, ModalBody } from 'reactstrap';

import {
  DEFAULT_REALTIME_INTERVIEW_MODEL,
  isRealtimeInterviewModel,
} from '../../../../../shared/realtimeInterviewConfig.mjs';
import { DEFAULT_WORKERS_AI_MODEL, WORKERS_AI_PROVIDER } from '../../../../../shared/workersAiModels.mjs';
import { estimateAiCost, formatAiCost, PRICES_READ_ON, type AiCostLine } from '../../../utilities/ai/aiCostEstimate';
import { copyText } from '../../../utilities/ui/copyText';
import { tr } from '../../../utilities/i18n/translate';
import {
  AI_PROVIDER_OPTIONS,
  getAiModelOptions,
  normalizeAiProvider,
  readSessionAgentModel,
  withSessionAgentModel,
} from '../sessionWizardAiConfig';
import { SetupCheck, SetupHelp, setupHelpId } from './SetupPrimitives';
import { asRecord, text, type SetupSectionProps } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';

/** The page address that opens the calculator: /session/new#ai-cost. */
export const AI_COST_HASH = '#ai-cost';

const PRICES_DATE = new Date(PRICES_READ_ON).toLocaleDateString(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const ABOUT = tr(
  'A rough estimate from list prices on {date} and typical use. Transcription and pictures are not counted.',
  { date: PRICES_DATE },
);

const USES: Record<AiCostLine['use'], { name: string; help: string }> = {
  fast: {
    name: tr('Everyday'),
    help: tr('Writes the context cards and interview openings, and tags and rewrites.'),
  },
  thinking: {
    name: tr('Thinking'),
    help: tr(
      'Suggests questions, turns each person’s interview or prefill into answers, writes their analysis and builds the results.',
    ),
  },
  sessionAgent: { name: tr('Session Agent'), help: tr('Answers people’s questions about the session.') },
  voice: { name: tr('Voice interview'), help: tr('Speaks with people in voice interviews, billed by the minute.') },
};

/** Cloudflare's Workers Paid plan, US dollars a month: what a real session's Worker needs. */
const HOSTING_PER_MONTH = 5;
const HOSTING_HELP = tr(
  'One plan covers every session on the Cloudflare account. The free plan is enough to try the app with a few people; a real session runs out of its daily storage writes.',
);
const CLOUDFLARE = 'cloudflare';
const CLOUDFLARE_NAME = 'Cloudflare'; // i18n-ignore: brand name
const OPENAI_NAME = 'OpenAI'; // i18n-ignore: brand name
const providerName = (value: string) =>
  value === WORKERS_AI_PROVIDER
    ? CLOUDFLARE_NAME
    : AI_PROVIDER_OPTIONS.find((option) => option.value === value)?.label || value;

const wholeNumber = (value: string) => Math.max(0, Math.floor(Number(value)) || 0);
const anyNumber = (value: string) => Math.max(0, Number(value) || 0);

type Shared = {
  p?: number;
  a?: number;
  v?: number;
  q?: number;
  m?: number;
  fast?: string;
  thinking?: string;
  agent?: string;
  effort?: string;
  voice?: string;
};

// The page rewrites its fragment as name=value pairs, so the calculator's address is read as them:
// #ai-cost opens it, and a shared estimate adds its inputs, #ai-cost&p=50&a=40&v=10&q=3&fast=provider:model&effort=low.
const hashPairs = (hash: string) => new URLSearchParams(hash.replace(/^#/, ''));
const opensCalculator = (hash: string) => hashPairs(hash).has(AI_COST_HASH.slice(1));

const readShared = (hash: string): Shared | null => {
  const given = hashPairs(hash);
  if (!opensCalculator(hash) || !given.has('p')) return null;
  const number = (key: string) => (given.has(key) ? wholeNumber(given.get(key) || '') : undefined);
  return {
    p: number('p'),
    a: number('a'),
    v: number('v'),
    q: given.has('q') ? anyNumber(given.get('q') || '') : undefined,
    m: number('m'),
    fast: given.get('fast') || undefined,
    thinking: given.get('thinking') || undefined,
    agent: given.get('agent') || undefined,
    effort: given.get('effort') || undefined,
    voice: given.get('voice') || undefined,
  };
};

// "provider:model" from a shared estimate, kept only when that provider lists the model.
const listedModel = (role: 'fast' | 'thinking' | 'agent', value = '') => {
  const at = value.indexOf(':');
  const provider = value.slice(0, at);
  const model = value.slice(at + 1);
  if (role === 'agent') return readSessionAgentModel({ 'session-agent': { provider, model } });
  const known = at > 0 && AI_PROVIDER_OPTIONS.some((option) => option.value === provider && !option.disabled);
  return known && getAiModelOptions(role, provider).includes(model) ? { provider, model } : null;
};

// What a shared estimate was priced with. It prices this estimate too, and the page's own choices stay as they
// are: a link someone sends changes no one's set-up. Picking a model here goes back to the page's.
const sharedChoices = (shared: Shared | null) => {
  const fast = listedModel('fast', shared?.fast);
  const thinking = listedModel('thinking', shared?.thinking);
  const sessionAgent = listedModel('agent', shared?.agent);
  return {
    ...(fast ? { fast } : {}),
    ...(thinking ? { thinking } : {}),
    ...(sessionAgent ? { sessionAgent } : {}),
    ...(shared?.effort && EFFORTS.includes(shared.effort) ? { effort: shared.effort } : {}),
    ...(shared?.voice && isRealtimeInterviewModel(shared.voice) ? { voiceModel: shared.voice } : {}),
  };
};
const EFFORTS = ['low', 'medium', 'high'];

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
    sessionAgent: sessionAgent ? readSessionAgentModel(ai.models) || fast : null,
    interviews: draft.interviewModeEnabled !== false,
    voiceModel: text(asRecord(draft.interviewMode).realtimeModel) || DEFAULT_REALTIME_INTERVIEW_MODEL,
  };
};

type Props = Pick<SetupSectionProps, 'draft' | 'onChange'> & {
  /** The Session Agent is on, so it is priced. */
  sessionAgent?: boolean;
};

// "Estimate cost" in the AI section: a dialog that prices the models chosen on
// the page for a number of people and answers. Its own address opens it.
export const AiCostCalculator = ({ draft, onChange, sessionAgent = false }: Props) => {
  const [shared] = useState(() => (typeof window === 'undefined' ? null : readShared(window.location.hash)));
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && opensCalculator(window.location.hash));
  const [participants, setParticipants] = useState(shared?.p ?? 50);
  const [answersEach, setAnswersEach] = useState(shared?.a ?? 40);
  // Ticked wherever the session offers interviews, as the page has them; a shared estimate says for itself.
  const [voice, setVoice] = useState(shared ? shared.v !== undefined : true);
  const [sent, setSent] = useState(() => sharedChoices(shared));
  const [minutesEach, setMinutesEach] = useState(shared?.v ?? 5);
  const [agent, setAgent] = useState(shared ? shared.q !== undefined : true);
  const [questionsEach, setQuestionsEach] = useState(shared?.q ?? 0.5);
  const [months, setMonths] = useState(shared?.m ?? 1);
  const [copied, setCopied] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const fromPage = readDraft(draft, sessionAgent);
  const chosen = {
    ...fromPage,
    ...sent,
    sessionAgent: fromPage.sessionAgent ? sent.sessionAgent || fromPage.sessionAgent : null,
  };
  // A choice made here is the page's from then on.
  const pick = (path: string[], value: unknown) => {
    setSent({});
    onChange(path, value);
  };
  // Priced only where the session offers them.
  const withVoice = voice && chosen.interviews;
  const withAgent = agent && !!chosen.sessionAgent;

  useEffect(() => {
    const onHash = () => opensCalculator(window.location.hash) && setOpen(true);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const estimate = estimateAiCost({
    participants,
    answersEach,
    fast: chosen.fast,
    thinking: chosen.thinking,
    effort: chosen.effort,
    sessionAgent: withAgent ? chosen.sessionAgent : null,
    agentQuestionsEach: questionsEach,
    interviews: chosen.interviews,
    voice: withVoice ? { model: chosen.voiceModel, minutesEach } : null,
  });
  const hosting = months * HOSTING_PER_MONTH;
  const total = estimate.total + hosting;
  // A use with no list price is named in every sum it is missing from, so no figure passes for the whole.
  const unpriced = estimate.lines.filter((line) => line.cost === null).map((line) => USES[line.use].name);
  const costOf = (dollars: number) =>
    unpriced.length
      ? tr('{cost} + {uses} (no list price)', { cost: formatAiCost(dollars), uses: unpriced.join(', ') })
      : formatAiCost(dollars);
  const close = () => {
    setOpen(false);
    setCopied(false);
    if (opensCalculator(window.location.hash)) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  };
  const shareEstimate = async () => {
    const inputs = new URLSearchParams({ p: String(participants), a: String(answersEach) });
    if (withVoice) inputs.set('v', String(minutesEach));
    if (withAgent) inputs.set('q', String(questionsEach));
    inputs.set('m', String(months));
    inputs.set('fast', `${chosen.fast.provider}:${chosen.fast.model}`);
    inputs.set('thinking', `${chosen.thinking.provider}:${chosen.thinking.model}`);
    if (withAgent && chosen.sessionAgent) {
      inputs.set('agent', `${chosen.sessionAgent.provider}:${chosen.sessionAgent.model}`);
    }
    inputs.set('effort', chosen.effort);
    if (withVoice) inputs.set('voice', chosen.voiceModel);
    setCopied(await copyText(`${window.location.origin}${window.location.pathname}${AI_COST_HASH}&${inputs}`));
  };
  // `step` adds a minus and a plus button around the number, named by `stepNames`.
  const numberField = (
    id: string,
    label: string,
    value: number,
    set: (next: number) => void,
    step = 0,
    stepNames = ['', ''],
  ) => {
    const whole = Number.isInteger(step);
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
        {step ? stepButton(-step, stepNames[0], '−') : null}
        <Input
          id={id}
          type="number"
          min={0}
          step={step || 1}
          inputMode={whole ? 'numeric' : 'decimal'}
          className={styles.costNumber}
          value={value}
          data-testid={id}
          onChange={(event) => set((whole ? wholeNumber : anyNumber)(event.target.value))}
        />
        {step ? stepButton(step, stepNames[1], '+') : null}
      </div>
    );
  };

  // The page's own model choice, changed here as it is in the AI section.
  const modelSelect = (role: 'fast' | 'thinking') => {
    const { provider, model } = chosen[role];
    const listed = getAiModelOptions(role, provider);
    return (
      <Input
        type="select"
        value={model}
        aria-label={tr('{use} model', { use: USES[role].name })}
        aria-describedby={setupHelpId(`ce-ai-cost-${role}`)}
        data-testid={`ce-ai-cost-model-${role}`}
        onChange={(event) => pick(['ai', 'models', role, 'model'], event.target.value)}
      >
        {(listed.includes(model) || !model ? listed : [model, ...listed]).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Input>
    );
  };

  // A part of the estimate. Open, it shows its inputs with a caret to fold it; folded, one line names it and what it holds.
  const part = (key: string, title: string, holds: string[], body: React.ReactNode, sum = '') => {
    const open = !folded.has(key);
    const toggle = () =>
      setFolded((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      });
    return (
      <div className={styles.costPart} data-ce-cost-part={key} data-testid={`ce-ai-cost-part-${key}`}>
        <button
          type="button"
          className={styles.costPartToggle}
          data-ce-control-appearance="frameless"
          aria-expanded={open}
          aria-label={open ? tr('Hide {setting}', { setting: title }) : tr('Show {setting}', { setting: title })}
          onClick={toggle}
        >
          {open ? null : (
            <span className={styles.costPartLine}>
              <strong>{title}</strong>
              {holds.filter(Boolean).join(' · ')}
            </span>
          )}
          {sum && !open ? <span className={styles.costPartSum}>{sum}</span> : null}
          <FontAwesomeIcon icon={open ? faCaretUp : faCaretDown} aria-hidden="true" />
        </button>
        {open ? body : null}
      </div>
    );
  };
  const pill = (provider: string) => <span className={styles.costPill}>{provider}</span>;
  const providerOf: Record<AiCostLine['use'], string> = {
    fast: providerName(chosen.fast.provider),
    thinking: providerName(chosen.thinking.provider),
    sessionAgent: providerName(chosen.sessionAgent?.provider || ''),
    voice: OPENAI_NAME,
  };
  // What the Session Agent answers with: one of the page's two models, Cloudflare's open model, or its own choice.
  const agentChoices = [
    chosen.fast,
    chosen.thinking,
    { provider: WORKERS_AI_PROVIDER, model: DEFAULT_WORKERS_AI_MODEL },
    ...(chosen.sessionAgent ? [chosen.sessionAgent] : []),
  ].filter(
    (entry, index, all) =>
      all.findIndex((other) => other.provider === entry.provider && other.model === entry.model) === index,
  );
  const agentSelect = (
    <Input
      type="select"
      value={agentChoices.findIndex(
        (entry) => entry.provider === chosen.sessionAgent?.provider && entry.model === chosen.sessionAgent?.model,
      )}
      aria-label={tr('{use} model', { use: USES.sessionAgent.name })}
      aria-describedby={setupHelpId('ce-ai-cost-sessionAgent')}
      data-testid="ce-ai-cost-model-sessionAgent"
      onChange={(event) => {
        const picked = agentChoices[Number(event.target.value)];
        // The everyday model is the Session Agent's default, so it is stored as no choice at all.
        pick(
          ['ai', 'models'],
          withSessionAgentModel(
            asRecord(asRecord(draft.ai).models),
            picked.provider === fromPage.fast.provider && picked.model === fromPage.fast.model ? null : picked,
          ),
        );
      }}
    >
      {agentChoices.map((entry, index) => (
        <option key={`${entry.provider}:${entry.model}`} value={index}>
          {entry.provider === WORKERS_AI_PROVIDER ? entry.model.split('/').pop() : entry.model}
        </option>
      ))}
    </Input>
  );
  const modelCell = (line: AiCostLine) =>
    line.use === 'fast' || line.use === 'thinking'
      ? modelSelect(line.use)
      : line.use === 'sessionAgent'
        ? agentSelect
        : line.model;

  return (
    <>
      <button
        type="button"
        className={styles.moreButton}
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
                {tr('Estimate cost')}
              </h2>
              <SetupHelp id="ce-ai-cost" label={tr('Estimate cost')} help={ABOUT} />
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
          {part(
            'participation',
            tr('Participation'),
            [
              `${tr('Participants')} ${participants}`,
              `${tr('Answers each')} ${answersEach}`,
              withVoice ? tr('Voice interviews') : '',
              withAgent ? tr('Session Agent') : '',
            ],
            <>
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
                  {voice
                    ? numberField('ce-ai-cost-minutes', tr('Minutes each'), minutesEach, setMinutesEach, 5, [
                        tr('Fewer minutes'),
                        tr('More minutes'),
                      ])
                    : null}
                </div>
              ) : null}
              {chosen.sessionAgent ? (
                <div className={styles.costInputs}>
                  <SetupCheck
                    id="ce-ai-cost-agent"
                    label={tr('Session Agent')}
                    testId="ce-ai-cost-agent"
                    checked={agent}
                    onChange={setAgent}
                  />
                  {agent
                    ? numberField('ce-ai-cost-questions', tr('Questions each'), questionsEach, setQuestionsEach, 0.5, [
                        tr('Fewer questions'),
                        tr('More questions'),
                      ])
                    : null}
                </div>
              ) : null}
            </>,
          )}
          {part(
            'ai',
            tr('AI details'),
            [...new Set(estimate.lines.map((line) => line.model.split('/').pop() || ''))],
            <>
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
                      <th scope="row">
                        <span className={styles.fieldLabelRow}>
                          {USES[line.use].name}
                          <SetupHelp
                            id={`ce-ai-cost-${line.use}`}
                            label={USES[line.use].name}
                            help={USES[line.use].help}
                          />
                        </span>
                      </th>
                      <td>
                        <span className={styles.costModel}>
                          {pill(providerOf[line.use])}
                          {modelCell(line)}
                        </span>
                      </td>
                      <td>{line.cost === null ? tr('no list price') : formatAiCost(line.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>,
            costOf(estimate.total),
          )}
          {part(
            'hosting',
            tr('Hosting'),
            [`${tr('Months')} ${months}`],
            <>
              <div className={styles.costInputs}>
                {numberField('ce-ai-cost-months', tr('Months'), months, setMonths, 1, [
                  tr('Fewer months'),
                  tr('More months'),
                ])}
                <span className={styles.fieldLabelRow}>
                  <span className={styles.hint}>
                    {tr('Cloudflare Workers Paid plan, {cost} a month', { cost: formatAiCost(HOSTING_PER_MONTH) })}
                  </span>
                  <SetupHelp id="ce-ai-cost-hosting" label={tr('Hosting')} help={HOSTING_HELP} />
                </span>
              </div>
            </>,
            formatAiCost(hosting),
          )}
          <p className={styles.costTotal} data-testid="ce-ai-cost-total">
            {tr('About {cost} for this session', { cost: costOf(total) })}
            <span className={styles.hint}>
              {tr('≈ {cost} per participant', { cost: formatAiCost(participants ? total / participants : 0) })}
            </span>
          </p>
          <div className={`${styles.buttonRow} ${styles.costActions}`}>
            <button type="button" className={styles.button} data-testid="ce-ai-cost-share" onClick={shareEstimate}>
              <FontAwesomeIcon icon={faShareAlt} aria-hidden="true" />{' '}
              {copied ? tr('Link copied') : tr('Share estimate')}
            </button>
          </div>
        </ModalBody>
      </Modal>
    </>
  );
};

export default AiCostCalculator;
