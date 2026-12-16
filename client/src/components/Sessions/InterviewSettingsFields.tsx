import React, { useContext, useId, useState } from 'react';
import { ReactReduxContext } from 'react-redux';
import { getSessionWizardInterviewValidationError } from './sessionWizardInterviewValidation';
import useSessionWizardTooltipPreference from './hooks/useSessionWizardTooltipPreference';
import SessionWizardInfoTooltip from './SessionWizardInfoTooltip';
import { Input, Label } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCaretDown, faCaretUp } from '@fortawesome/free-solid-svg-icons';
import {
  DEFAULT_INTERVIEW_SETTINGS,
  MAX_DATA_NOTE_CHARS,
  MAX_RECORDING_QUESTION_COUNT,
  normalizeInterviewSettings,
  type GroupSuggestionDataKind,
} from '../../../../shared/interviewSettings.mjs';
import {
  DEFAULT_REALTIME_INTERVIEW_MODEL,
  GPT_LIVE_1_1_MODEL,
  PREVIOUS_DEFAULT_REALTIME_INTERVIEW_MODEL,
  REALTIME_INTERVIEW_MODELS,
  isRealtimeInterviewModel,
} from '../../utilities/audio/realtimeInterviewConfig';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { SetupHelp, setupHelpId } from './setup/SetupPrimitives';
import setupStyles from './setup/SessionSetup.module.scss';
import { tr, trPlural } from '../../utilities/i18n/translate';

const HIDDEN_DRAFT_SHARES = [0, 1 / 10, 1 / 5, 1 / 4, 1 / 3, 1 / 2];
const hiddenDraftShareLabel = (share: number) => {
  if (!share) return tr('Off');
  const oneIn = Math.round(1 / share);
  return Math.abs(1 / oneIn - share) < 1e-9 ? tr('1 in {count}', { count: oneIn }) : `${Math.round(share * 100)}%`;
};

const JOIN_GROUPS_ABOUT = tr(
  'Suggest open groups after an interview or AI prefill. Participants choose which ones to join.',
);
// What an AI may base those suggestions on, in the setting's order.
const GROUP_DATA_LABELS: Record<GroupSuggestionDataKind, string> = {
  country: tr('Country'),
  town: tr('Town or city'),
  work: tr('Work'),
  interests: tr('Interests and causes'),
};
const GROUP_DATA_KINDS = Object.keys(GROUP_DATA_LABELS) as GroupSuggestionDataKind[];
const GROUP_DATA_ABOUT = tr(
  'What the session’s AI and each participant’s own AI may go on when suggesting groups; with none ticked, neither suggests any. Town or city means anywhere smaller than a country. Every AI is instructed never to go on health, disability, religion, ethnicity, sexuality, gender identity, age, family life, or party or union membership. Groups named like an answer someone chose are suggested either way.',
);

// The smallest group "How well AIs predicted people" reports on; 1 shows every figure.
const FIDELITY_MINIMUMS = [1, 3, 5, 10];
const fidelityMinimumLabel = (people: number) =>
  people === 1 ? tr('Off: show every result') : trPlural(people, '{count} person', '{count} people', { count: people });
const FIDELITY_MINIMUM_ABOUT = tr(
  'That Results section hides any figure based on fewer people than this, so no one’s AI score can be singled out. Turn it off only where everyone knows small groups’ figures are visible.',
);

const RESEARCH_SHARING_HELP = tr(
  'Participants choose whether to share changes to AI drafts. This only sets the starting choice for new answers.',
);
const RESEARCH_DETAIL_HELP = tr(
  'Minimal saves predictions, confidence and edits. Full also saves draft text, AI notes and skipped drafts.',
);
const DRAFT_TEXT_HELP = tr(
  'Participants can let admins read their draft text. Turning this off stops new collection. Saved text stays until the participant withdraws it. Backups exclude it.',
);
const HIDDEN_DRAFTS_HELP = tr(
  'Hide some drafts until people answer to see how suggestions affect them. Only applies to people who share for research.',
);
const DATA_NOTE_HELP = tr('Tell participants who will use the data and why. This note is public.');
export const VOICE_MODEL_HELP = tr('Choose a voice model your OpenAI account can use for participant interviews.');
const VOICE_CONTEXT_HELP = tr(
  'Whether the voice interviewer is given the session’s notes, links and readable sources. Off by default. Drafting answers after the interview is unaffected.',
);
export const VOICE_CONTEXT_NEEDS_NEWER_WORKER = tr(
  'This session’s Worker doesn’t take this setting and refuses every save while it is on. Turn it off, then save.',
);
const QUESTION_ORDER_HELP = tr(
  'When no question fits the conversation, use the newest question or follow the session’s order.',
);
export const QUESTION_ORDER_NEEDS_NEWER_WORKER = tr(
  'This session’s Worker doesn’t take this setting and refuses every save while it is set. Choose Newest first, then save.',
);
export const GPT_LIVE_1_1_NEEDS_NEWER_WORKER = tr(
  'This session’s Worker doesn’t take {model} and refuses every save while it is set. Choose {previousModel}, then save.',
  { model: GPT_LIVE_1_1_MODEL, previousModel: PREVIOUS_DEFAULT_REALTIME_INTERVIEW_MODEL },
);
const OPENING_HELP = tr(
  'Write the opening yourself or let AI use the description, questions and shared context, including eligible uploads.',
);
const OWNER_OPENING_HELP = tr('The question every voice interview opens with, up to 1,200 characters.');
export const STEERING_HELP = tr(
  'Extra instructions for the AI interviewer, such as what to explore or how to speak, up to 3,000 characters. They are saved in the session’s public settings, so anyone can read them.',
);
const RECORDING_QUESTIONS_HELP = tr(
  'Choose how many questions to suggest every three minutes or when the recording ends.',
);
const GROWTH_HELP = tr(
  'Enter a percentage of new questions needed to trigger an update. At 20%, a list of 10 needs two more.',
);

// The plain switches, in their order on the page.
const SWITCHES = {
  autoRegenerate: {
    label: tr('Regenerate opening when the question bank grows'),
    help: tr('Write a new opening when enough questions have been added.'),
  },
  allowManualRefresh: {
    label: tr('Allow admins to regenerate the opening'),
    help: tr('Let admins refresh the opening question.'),
  },
  followNewQuestions: {
    label: tr('Check for new session questions during interviews'),
    help: tr('The interviewer checks for new public questions every 30 seconds.'),
  },
  suggestQuestions: {
    label: tr('Suggest new question drafts from interview evidence'),
    help: tr(
      'The AI suggests up to three questions for the participant to review. Only people with permission can add them.',
    ),
  },
  showFidelityScore: {
    label: tr('Show participants how well their AI predicted them'),
    help: tr(
      'After someone submits AI prefill drafts, they see privately how closely their AI predicted their answers.',
    ),
  },
} as const;
const FIDELITY_RESULTS_LABEL = tr('Show “How well AIs predicted people” in Results');
const FIDELITY_RESULTS_HELP = tr(
  'You can show admins how closely AI predictions matched the answers for groups large enough to report.',
);

const ROW = { display: 'flex', alignItems: 'center', gap: 8 } as const;
// Controls that only matter while their parent is on sit under it, indented.
const CHILD = { marginLeft: 24 } as const;

type HelpFieldProps = { htmlFor: string; label: string; help: string; stacked?: boolean; children: React.ReactNode };

// A label, its "?" and a short control on one row, which wraps where it is narrow; a text box goes under its
// label (stacked). The control names setupHelpId(htmlFor) in aria-describedby.
const HelpField = ({ htmlFor, label, help, stacked = false, children }: HelpFieldProps) => (
  <div className={stacked ? setupStyles.field : `${setupStyles.field} ${setupStyles.fieldInline}`}>
    <div style={ROW}>
      <Label for={htmlFor} style={{ marginBottom: 0 }}>
        {label}
      </Label>
      <SetupHelp id={htmlFor} label={label} help={help} />
    </div>
    {children}
  </div>
);

type HelpCheckProps = {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  // The id of an alert under it, which it then names in aria-describedby and marks it invalid.
  alertId?: string;
  children?: React.ReactNode;
};

// A checkbox, its label and its "?" on one line; notes and alerts under it.
const HelpCheck = ({ id, label, help, checked, onChange, disabled, alertId, children }: HelpCheckProps) => (
  <div>
    <div style={ROW}>
      <Label style={{ marginBottom: 0 }}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-invalid={alertId ? true : undefined}
          aria-describedby={[setupHelpId(id), alertId || ''].filter(Boolean).join(' ')}
          onChange={(e) => onChange(e.target.checked)}
        />{' '}
        {label}
      </Label>
      <SetupHelp id={id} label={label} help={help} />
    </div>
    {children}
  </div>
);

type Props = {
  value: unknown;
  onChange: (value: Record<string, unknown>) => void;
  disabled?: boolean;
  // Why AI draft text can't be kept for admins here (an older Worker, or no Session Worker); empty when it can.
  draftTextUnavailable?: string;
  // False where the session's Worker predates the data note: it would refuse the whole save, so the field is hidden.
  dataNoteSupported?: boolean;
  // False where the session's Worker predates gpt-live-1.1: it refuses the model, so it isn't listed.
  // Null while that is unknown: not listed, and no warning yet.
  gptLive11Supported?: boolean | null;
  // True where the session's Worker takes the voice context setting, false where it is known not to: it would
  // refuse the whole save. Null while that is unknown. Where it isn't true the field shows only while it is on.
  researchSupported?: boolean | null;
  voiceContextSupported?: boolean | null;
  // The same for the question order setting: shown where it is true, or while it isn't the default.
  questionOrderSupported?: boolean | null;
  // True where the page shows the steering prompt elsewhere, as /new and Settings do under AI.
  steeringElsewhere?: boolean;
  // AI owns the single model picker where its model table is editable.
  modelInAi?: boolean;
};

// Interview settings with a new steering prompt and nothing else changed.
export const withSteeringPrompt = (value: unknown, steeringPrompt: string): Record<string, unknown> => ({
  ...(value && typeof value === 'object' ? value : {}),
  ...normalizeInterviewSettings(value),
  steeringPrompt,
});

const InterviewSteeringField = ({ value, onChange }: Pick<Props, 'value' | 'onChange'>) => {
  const id = useId();
  return (
    <HelpField stacked htmlFor={`${id}-steering`} label={tr('Interview steering prompt')} help={STEERING_HELP}>
      <Input
        id={`${id}-steering`}
        type="textarea"
        maxLength={3000}
        value={normalizeInterviewSettings(value).steeringPrompt}
        aria-describedby={setupHelpId(`${id}-steering`)}
        onChange={(e) => onChange(withSteeringPrompt(value, e.target.value))}
      />
    </HelpField>
  );
};
export const DRAFT_TEXT_NEEDS_WORKER = tr('Needs a session hosted on a Session Worker.');
export const DRAFT_TEXT_NEEDS_NEWER_WORKER = tr('Needs a newer Session Worker (0.9.6 or later).');
export function InterviewVoiceModelSelect({
  id,
  value,
  gptLive11Supported = true,
  onChange,
}: {
  id: string;
  value: unknown;
  gptLive11Supported?: boolean | null;
  onChange: (model: string) => void;
}) {
  // With no model set, or one no Worker takes, interviews run the Worker's default:
  // gpt-live-1 on a Worker too old for gpt-live-1.1 (or not yet known to take it).
  const workerDefault =
    gptLive11Supported === true ? DEFAULT_REALTIME_INTERVIEW_MODEL : PREVIOUS_DEFAULT_REALTIME_INTERVIEW_MODEL;
  const storedModel = String(value || '');
  const model = isRealtimeInterviewModel(storedModel) ? storedModel : workerDefault;
  const modelRefused = storedModel === GPT_LIVE_1_1_MODEL && gptLive11Supported === false;
  // A model already set stays listed, so the field shows the truth.
  const models = REALTIME_INTERVIEW_MODELS.filter(
    (option) => option !== GPT_LIVE_1_1_MODEL || gptLive11Supported === true || option === model,
  );
  const modelLabel = (option: string) =>
    option === workerDefault ? tr('{model} (default)', { model: option }) : option;
  return (
    <>
      <Input
        id={id}
        type="select"
        aria-label={tr('Interview voice model')}
        data-testid={E2E_TESTIDS.WIZARD_INTERVIEW_REALTIME_MODEL}
        value={model}
        invalid={modelRefused}
        aria-describedby={[setupHelpId(id), modelRefused ? `${id}-refused` : ''].filter(Boolean).join(' ')}
        onChange={(e) => onChange(e.target.value)}
      >
        {models.map((option) => (
          <option key={option} value={option}>
            {modelLabel(option)}
          </option>
        ))}
      </Input>
      {modelRefused ? (
        <p id={`${id}-refused`} role="alert">
          {GPT_LIVE_1_1_NEEDS_NEWER_WORKER}
        </p>
      ) : null}
    </>
  );
}

export default function InterviewSettingsFields({
  value,
  onChange,
  disabled = false,
  draftTextUnavailable = '',
  dataNoteSupported = true,
  gptLive11Supported = true,
  researchSupported = true,
  voiceContextSupported = null,
  questionOrderSupported = null,
  steeringElsewhere = false,
  modelInAi = false,
}: Props) {
  const id = useId();
  const tooltipsEnabled = useSessionWizardTooltipPreference(useContext(ReactReduxContext)?.store ?? null);
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const settings = normalizeInterviewSettings(value);
  const validationError = getSessionWizardInterviewValidationError(value);
  const modelRefused = !modelInAi && raw.realtimeModel === GPT_LIVE_1_1_MODEL && gptLive11Supported === false;
  // Shown while it is on, even where the Worker doesn't take it, so it can be turned off and the session saved.
  const voiceContextRefused = settings.voiceSessionContext && voiceContextSupported === false;
  const questionOrderRefused = settings.questionOrder !== 'newest' && questionOrderSupported === false;
  const change = (key: string, next: unknown) => onChange({ ...raw, ...settings, [key]: next });
  const switchFor = (key: keyof typeof SWITCHES) => (
    <HelpCheck
      key={key}
      id={`${id}-${key}`}
      label={SWITCHES[key].label}
      help={SWITCHES[key].help}
      checked={settings[key]}
      onChange={(on) => change(key, on)}
    />
  );
  // The threshold counts for regenerating a generated opening and for bringing in new questions.
  const growthCounts = (settings.openingMode !== 'owner' && settings.autoRegenerate) || settings.followNewQuestions;
  // Tooltip targets are CSS selectors, which can't contain React's colons.
  const fidelityId = `${id.replace(/:/g, '')}-fidelity`;
  const minimumId = `${fidelityId}-minimum`;
  const joinGroupsId = `${fidelityId}-join-groups`;
  // Closed until asked for, except where a setting inside needs attention.
  const [open, setOpen] = useState(false);
  const shown = open || !!validationError || modelRefused || voiceContextRefused || questionOrderRefused;
  return (
    <div className={setupStyles.settingsBlock}>
      <button
        type="button"
        className={setupStyles.moreButton}
        aria-expanded={shown}
        aria-controls={`${fidelityId}-settings`}
        onClick={() => setOpen((was) => !was)}
      >
        <FontAwesomeIcon icon={shown ? faCaretUp : faCaretDown} aria-hidden="true" />
        {tr('Interview settings')}
      </button>
      <fieldset
        id={`${fidelityId}-settings`}
        className={setupStyles.disclosureBody}
        aria-label={tr('Interview settings')}
        hidden={!shown}
        disabled={disabled}
      >
        {!modelInAi ? (
          <HelpField htmlFor={`${id}-model`} label={tr('Interview voice model')} help={VOICE_MODEL_HELP}>
            <InterviewVoiceModelSelect
              id={`${id}-model`}
              value={raw.realtimeModel}
              gptLive11Supported={gptLive11Supported}
              onChange={(model) => change('realtimeModel', model)}
            />
          </HelpField>
        ) : null}
        {voiceContextSupported === true || settings.voiceSessionContext ? (
          <HelpCheck
            id={`${id}-voice-context`}
            label={tr('Interviewer reads the session context')}
            help={VOICE_CONTEXT_HELP}
            checked={settings.voiceSessionContext}
            alertId={voiceContextRefused ? `${id}-voice-context-refused` : ''}
            onChange={(on) => change('voiceSessionContext', on)}
          >
            {voiceContextRefused ? (
              <p id={`${id}-voice-context-refused`} role="alert">
                {VOICE_CONTEXT_NEEDS_NEWER_WORKER}
              </p>
            ) : null}
          </HelpCheck>
        ) : null}
        {questionOrderSupported === true || settings.questionOrder !== 'newest' ? (
          <HelpField htmlFor={`${id}-question-order`} label={tr('Question order')} help={QUESTION_ORDER_HELP}>
            <Input
              id={`${id}-question-order`}
              type="select"
              value={settings.questionOrder}
              invalid={questionOrderRefused}
              onChange={(e) => change('questionOrder', e.target.value)}
              aria-describedby={[
                setupHelpId(`${id}-question-order`),
                questionOrderRefused ? `${id}-question-order-refused` : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <option value="newest">{tr('Newest first')}</option>
              <option value="arranged">{tr('As the session lists them')}</option>
            </Input>
            {questionOrderRefused ? (
              <p id={`${id}-question-order-refused`} role="alert">
                {QUESTION_ORDER_NEEDS_NEWER_WORKER}
              </p>
            ) : null}
          </HelpField>
        ) : null}
        <HelpField htmlFor={`${id}-mode`} label={tr('Opening question')} help={OPENING_HELP}>
          <Input
            id={`${id}-mode`}
            type="select"
            value={settings.openingMode}
            aria-describedby={setupHelpId(`${id}-mode`)}
            onChange={(e) => change('openingMode', e.target.value)}
          >
            <option value="auto">{tr('Generate with AI')}</option>
            <option value="owner">{tr('Write your question')}</option>
          </Input>
        </HelpField>
        {settings.openingMode === 'owner' ? (
          <div style={CHILD}>
            <HelpField stacked htmlFor={`${id}-prompt`} label={tr('Owner opening question')} help={OWNER_OPENING_HELP}>
              <Input
                id={`${id}-prompt`}
                type="textarea"
                maxLength={1200}
                required
                invalid={!!validationError}
                aria-describedby={[setupHelpId(`${id}-prompt`), validationError ? `${id}-error` : '']
                  .filter(Boolean)
                  .join(' ')}
                value={settings.openingPrompt}
                onChange={(e) => change('openingPrompt', e.target.value)}
              />
            </HelpField>
          </div>
        ) : (
          <div style={CHILD}>{(['autoRegenerate', 'allowManualRefresh'] as const).map((key) => switchFor(key))}</div>
        )}
        {validationError ? (
          <p id={`${id}-error`} role="alert">
            {validationError}
          </p>
        ) : null}
        {switchFor('followNewQuestions')}
        {growthCounts ? (
          <HelpField htmlFor={`${id}-growth`} label={tr('Question growth threshold (%)')} help={GROWTH_HELP}>
            <Input
              id={`${id}-growth`}
              type="number"
              min={1}
              max={100}
              value={settings.questionGrowthPercent}
              aria-describedby={setupHelpId(`${id}-growth`)}
              onChange={(e) => change('questionGrowthPercent', Number(e.target.value))}
            />
          </HelpField>
        ) : null}
        {steeringElsewhere ? null : <InterviewSteeringField value={value} onChange={onChange} />}
        <HelpField
          htmlFor={`${id}-recording-count`}
          label={tr('Group recording questions')}
          help={RECORDING_QUESTIONS_HELP}
        >
          {/* How many and when are one setting, under one "?". */}
          <div role="group" aria-label={tr('Group recording questions')} className={setupStyles.inlineRow}>
            <Input
              id={`${id}-recording-count`}
              type="select"
              style={{ width: 'auto' }}
              value={String(settings.recordingQuestionCount)}
              aria-describedby={setupHelpId(`${id}-recording-count`)}
              onChange={(e) => change('recordingQuestionCount', Number(e.target.value))}
            >
              {Array.from({ length: MAX_RECORDING_QUESTION_COUNT }, (_, index) => (
                <option key={index} value={String(index + 1)}>
                  {tr('up to {count}', { count: index + 1 })}
                </option>
              ))}
            </Input>
            <Input
              type="select"
              style={{ width: 'auto' }}
              aria-label={tr('When group recording questions are written')}
              value={settings.recordingQuestionTiming}
              onChange={(e) => change('recordingQuestionTiming', e.target.value === 'end' ? 'end' : 'chunk')}
            >
              <option value="end">{tr('once, at the end')}</option>
              <option value="chunk">{tr('every 3 minutes')}</option>
            </Input>
          </div>
        </HelpField>
        {switchFor('suggestQuestions')}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Label style={{ marginBottom: 0 }}>
              <input
                type="checkbox"
                checked={settings.joinMatchingGroups}
                aria-describedby={`${joinGroupsId}-about`}
                onChange={(e) => change('joinMatchingGroups', e.target.checked)}
              />{' '}
              {tr('Suggest groups to join')}
            </Label>
            <SessionWizardInfoTooltip
              enabled={tooltipsEnabled}
              id={`${joinGroupsId}-help`}
              content={JOIN_GROUPS_ABOUT}
              placement="top"
              ariaLabel={tr('About suggesting groups to join')}
            />
            <span id={`${joinGroupsId}-about`} hidden>
              {JOIN_GROUPS_ABOUT}
            </span>
          </div>
          {settings.joinMatchingGroups ? (
            <div
              role="group"
              aria-labelledby={`${joinGroupsId}-data`}
              aria-describedby={`${joinGroupsId}-data-about`}
              style={{ ...CHILD, marginTop: 4 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span id={`${joinGroupsId}-data`}>{tr('The AI may use')}</span>
                <SessionWizardInfoTooltip
                  enabled={tooltipsEnabled}
                  id={`${joinGroupsId}-data-help`}
                  content={GROUP_DATA_ABOUT}
                  placement="top"
                  ariaLabel={tr('About what the AI may use')}
                />
                <span id={`${joinGroupsId}-data-about`} hidden>
                  {GROUP_DATA_ABOUT}
                </span>
              </div>
              {GROUP_DATA_KINDS.map((kind) => (
                <Label key={kind} style={{ display: 'block', marginBottom: 0 }}>
                  <input
                    type="checkbox"
                    checked={settings.groupSuggestionData.includes(kind)}
                    onChange={(e) =>
                      change(
                        'groupSuggestionData',
                        GROUP_DATA_KINDS.filter((each) =>
                          each === kind ? e.target.checked : settings.groupSuggestionData.includes(each),
                        ),
                      )
                    }
                  />{' '}
                  {GROUP_DATA_LABELS[kind]}
                </Label>
              ))}
            </div>
          ) : null}
        </div>
        <details className={setupStyles.researchSettings}>
          <summary data-testid={E2E_TESTIDS.WIZARD_INTERVIEW_FIDELITY}>
            {tr('AI drafts and research')}{' '}
            <span>
              {!settings.researchEnabled
                ? tr('Off')
                : settings.shareDraftChangesByDefault
                  ? tr('Sharing on by default')
                  : tr('Participants opt in')}
            </span>
          </summary>
          <div className={setupStyles.disclosureBody}>
            {researchSupported ? (
              <HelpCheck
                id={fidelityId + '-research'}
                label={tr('Enable AI draft research')}
                help={tr(
                  'Let participants share how they edited AI drafts. Turning this off stops new comparisons and keeps past submissions.',
                )}
                checked={settings.researchEnabled}
                onChange={(on) =>
                  onChange({
                    ...raw,
                    ...normalizeInterviewSettings({
                      ...settings,
                      researchEnabled: on,
                      shareDraftChangesByDefault: false,
                    }),
                  })
                }
              />
            ) : null}
            {settings.researchEnabled ? (
              <>
                <HelpCheck
                  id={`${id}-research-sharing`}
                  label={tr('Share AI draft changes for research by default')}
                  help={RESEARCH_SHARING_HELP}
                  checked={settings.shareDraftChangesByDefault}
                  onChange={(on) => change('shareDraftChangesByDefault', on)}
                />
                <HelpField
                  htmlFor={`${id}-research-detail`}
                  label={tr('AI draft research detail')}
                  help={RESEARCH_DETAIL_HELP}
                >
                  <Input
                    id={`${id}-research-detail`}
                    type="select"
                    value={settings.researchDetail}
                    onChange={(e) => change('researchDetail', e.target.value === 'full' ? 'full' : 'minimal')}
                    aria-describedby={setupHelpId(`${id}-research-detail`)}
                  >
                    <option value="minimal">{tr('Minimal')}</option>
                    <option value="full">{tr('Full with draft text')}</option>
                  </Input>
                </HelpField>
                {settings.researchDetail === 'minimal' ? (
                  <div style={CHILD}>
                    <HelpCheck
                      id={`${id}-draft-text`}
                      label={tr('Keep AI draft text for admins')}
                      help={DRAFT_TEXT_HELP}
                      checked={settings.keepDraftTextForAdmins}
                      // Where it can't be stored, turning it off stays possible.
                      disabled={!!draftTextUnavailable && !settings.keepDraftTextForAdmins}
                      onChange={(on) => change('keepDraftTextForAdmins', on)}
                    >
                      {draftTextUnavailable ? <div>{draftTextUnavailable}</div> : null}
                    </HelpCheck>
                  </div>
                ) : null}
                <HelpField htmlFor={`${id}-hidden-drafts`} label={tr('Hidden AI drafts')} help={HIDDEN_DRAFTS_HELP}>
                  <Input
                    id={`${id}-hidden-drafts`}
                    type="select"
                    value={String(settings.hiddenDraftShare)}
                    onChange={(e) => change('hiddenDraftShare', Number(e.target.value))}
                    aria-describedby={setupHelpId(`${id}-hidden-drafts`)}
                  >
                    {[...new Set([...HIDDEN_DRAFT_SHARES, settings.hiddenDraftShare])].map((share) => (
                      <option key={share} value={String(share)}>
                        {hiddenDraftShareLabel(share)}
                      </option>
                    ))}
                  </Input>
                </HelpField>
                {dataNoteSupported ? (
                  <HelpField
                    stacked
                    htmlFor={`${id}-data-note`}
                    label={tr('Where the data goes')}
                    help={DATA_NOTE_HELP}
                  >
                    <Input
                      id={`${id}-data-note`}
                      type="textarea"
                      rows={2}
                      maxLength={MAX_DATA_NOTE_CHARS}
                      value={String(raw.dataNote ?? '')}
                      aria-describedby={setupHelpId(`${id}-data-note`)}
                      onChange={(e) => change('dataNote', e.target.value)}
                    />
                  </HelpField>
                ) : null}
                {switchFor('showFidelityScore')}
                <div style={ROW}>
                  <Label style={{ marginBottom: 0 }}>
                    <input
                      type="checkbox"
                      checked={settings.showFidelityResults}
                      aria-describedby={setupHelpId(`${id}-fidelity-results`)}
                      data-testid={E2E_TESTIDS.WIZARD_INTERVIEW_FIDELITY_RESULTS}
                      // Turning it off also resets the minimum it hides, so no unseen setting is saved.
                      onChange={(e) =>
                        onChange({
                          ...raw,
                          ...settings,
                          showFidelityResults: e.target.checked,
                          ...(e.target.checked
                            ? {}
                            : { fidelityMinimumPeople: DEFAULT_INTERVIEW_SETTINGS.fidelityMinimumPeople }),
                        })
                      }
                    />{' '}
                    {FIDELITY_RESULTS_LABEL}
                  </Label>
                  <SetupHelp
                    id={`${id}-fidelity-results`}
                    label={FIDELITY_RESULTS_LABEL}
                    help={FIDELITY_RESULTS_HELP}
                  />
                </div>
                {settings.showFidelityResults ? (
                  <div className={`${setupStyles.field} ${setupStyles.fieldInline}`} style={CHILD}>
                    <div style={ROW}>
                      <Label for={minimumId} style={{ marginBottom: 0 }}>
                        {tr('Smallest group shown in “How well AIs predicted people”')}
                      </Label>
                      <SessionWizardInfoTooltip
                        enabled={tooltipsEnabled}
                        id={`${minimumId}-help`}
                        content={FIDELITY_MINIMUM_ABOUT}
                        placement="top"
                        ariaLabel={tr('About the smallest group shown')}
                      />
                    </div>
                    <Input
                      id={minimumId}
                      type="select"
                      data-testid={E2E_TESTIDS.WIZARD_INTERVIEW_FIDELITY_MINIMUM}
                      value={String(settings.fidelityMinimumPeople)}
                      onChange={(e) => change('fidelityMinimumPeople', Number(e.target.value))}
                      aria-describedby={`${minimumId}-about`}
                    >
                      {[...new Set([...FIDELITY_MINIMUMS, settings.fidelityMinimumPeople])]
                        .sort((a, b) => a - b)
                        .map((people) => (
                          <option key={people} value={String(people)}>
                            {fidelityMinimumLabel(people)}
                          </option>
                        ))}
                    </Input>
                    <span id={`${minimumId}-about`} hidden>
                      {FIDELITY_MINIMUM_ABOUT}
                    </span>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </details>
      </fieldset>
    </div>
  );
}
