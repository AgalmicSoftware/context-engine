import React, { useState } from 'react';
import { Input } from 'reactstrap';

import { sessionAgentOnCloudflare } from '../sessionWizardAiConfig';
import { AI_DAILY_LIMIT_HELP, AI_DAILY_LIMIT_LABEL, AI_DAILY_LIMIT_MAX } from '../aiDailyLimit';
import { SetupField, SetupSection, setupHelpId } from '../setup/SetupPrimitives';
import SetupAiPrompts from '../setup/SetupAiPrompts';
import AiUseTable, { describeAiModels } from '../setup/AiUseTable';
import { asRecord, text, type SetupSectionProps } from '../setup/setupSectionTypes';
import styles from '../setup/SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

// The tasks the Session Worker lets a session give their own effort.
const AI_TASKS = Object.freeze([
  { key: 'generate', label: tr('Writing questions') },
  { key: 'rewrite', label: tr('Rewriting') },
  { key: 'summarize', label: tr('Summaries') },
  { key: 'rank', label: tr('Ranking') },
  { key: 'compare', label: tr('Comparing') },
  { key: 'categorize', label: tr('Tagging') },
  { key: 'analysis', label: tr('Results analysis') },
  { key: 'interview-map', label: tr('Interview mapping') },
  { key: 'interview-opening', label: tr('Interview opening') },
  { key: 'context-read', label: tr('Reading context files') },
  { key: 'context-card', label: tr('Context cards') },
  { key: 'session-agent', label: tr('Session Agent') },
]);
const EFFORTS = ['low', 'medium', 'high'];
// The efforts' names, as on the setup page; the saved value stays the English word.
const EFFORT_NAMES: Record<string, string> = { low: tr('low'), medium: tr('medium'), high: tr('high') };
const EFFORT_SUMMARIES: Record<string, string> = {
  low: tr('low effort'),
  medium: tr('medium effort'),
  high: tr('high effort'),
};
const effortName = (value: string) => EFFORT_NAMES[value] || value;
const taskLabel = (key: string) => AI_TASKS.find((task) => task.key === key)?.label || key;
// A saved value missing from a list stays shown and selected.
const withSaved = (list: readonly string[], value: string) =>
  value && !list.includes(value) ? [value, ...list] : list;

type Props = Omit<SetupSectionProps, 'mode' | 'conflicts'> & {
  /** Why AI is read-only here, or '' when it can be edited. */
  lockedReason: string;
  /** Where the provider keys are changed. */
  keys?: React.ReactNode;
  /** Who may ask the Session Agent, for a session on a Session Worker. */
  sessionAgent?: React.ReactNode;
  /** The personal analysis card's switch, where the Session Worker has the card. */
  analysisCard?: React.ReactNode;
  /** True for a session on a Session Worker, which bounds each person's AI requests a day. */
  dailyLimit?: boolean;
  /** A session on a Session Worker, which keeps the instructions for AI agents. */
  workerHosted?: boolean;
  /** True when the Session Worker can answer the Session Agent on Cloudflare's models. */
  workersAi?: boolean;
  /** The session's groups may have agents of their own, which answer with the Session Agent's model. */
  groupAgents?: boolean;
  /** False when the Session Worker is too old to keep OpenRouter to zero-data-retention providers; null while unknown. */
  openRouter?: boolean | null;
  gptLive11Supported?: boolean | null;
};

// The settings page's AI section: the same fields setup writes, plus the
// per-task effort and transcription model. A saved model or effort that is
// not offered stays selected, and nothing changes until the admin picks.
export const SettingsAiSection = ({
  draft,
  onChange,
  open,
  onToggle,
  lockedReason,
  keys = null,
  sessionAgent = null,
  analysisCard = null,
  dailyLimit = false,
  workerHosted = false,
  workersAi = false,
  openRouter = true,
  gptLive11Supported = null,
  groupAgents = false,
}: Props) => {
  // Group agents run on the Session Agent's model even with the session's own agent off, so its row shows for either.
  const agentRow = (!!sessionAgent && !!draft.sessionAgent) || groupAgents;
  const ai = asRecord(draft.ai);
  const effort = text(ai.reasoningEffort);
  const taskEffort = asRecord(ai.taskReasoningEffort);
  const onCloudflare = sessionAgentOnCloudflare(draft.ai);
  const [newTask, setNewTask] = useState('');
  const unusedTasks = AI_TASKS.filter((task) => !(task.key in taskEffort));
  const select = (
    id: string,
    label: string,
    value: string,
    choices: readonly string[],
    onPick: (value: string) => void,
    help = '',
    name = (choice: string) => choice,
  ) => (
    <SetupField id={id} inline label={label} help={help}>
      <Input
        id={id}
        type="select"
        value={value}
        aria-describedby={help ? setupHelpId(id) : undefined}
        data-testid={id}
        onChange={(event) => onPick(event.target.value)}
      >
        {value ? null : <option value="">{tr('Not set')}</option>}
        {withSaved(choices, value).map((choice) => (
          <option key={choice} value={choice}>
            {name(choice)}
          </option>
        ))}
      </Input>
    </SetupField>
  );
  const removeTask = (key: string) => {
    const { [key]: _dropped, ...rest } = taskEffort;
    onChange(['ai', 'taskReasoningEffort'], rest);
  };
  const addTask = () => {
    const key = newTask || unusedTasks[0]?.key;
    if (!key) return;
    onChange(['ai', 'taskReasoningEffort'], { ...taskEffort, [key]: effort || 'low' });
    setNewTask('');
  };

  return (
    <SetupSection
      sectionKey="ai"
      title={tr('AI')}
      summary={[
        describeAiModels(draft),
        effort ? EFFORT_SUMMARIES[effort] || tr('{effort} effort', { effort }) : '',
        sessionAgent && draft.sessionAgent ? tr('Session Agent on') : '',
      ]
        .filter(Boolean)
        .join(' · ')}
      open={open}
      onToggle={onToggle}
      quick={keys}
    >
      {lockedReason ? (
        <p className={styles.hint} data-testid="ce-settings-ai-locked">
          {describeAiModels(draft)}. {lockedReason}
        </p>
      ) : (
        <>
          {/* The same table as on the set-up page: each use keeps its own provider and model. */}
          <AiUseTable
            draft={draft}
            onChange={onChange}
            sessionAgent={agentRow}
            cloudflare={workersAi}
            openRouter={openRouter === true}
            gptLive11Supported={gptLive11Supported}
          />
          {openRouter === false ? (
            <p className={styles.hint} data-testid="ce-settings-ai-openrouter-old-worker">
              {tr(
                'This Session Worker is too old to keep OpenRouter to zero-data-retention providers. Update the Worker to choose OpenRouter.',
              )}
            </p>
          ) : null}
          {agentRow && onCloudflare && !workersAi ? (
            <p className={styles.hint} data-testid="ce-ai-session-agent-cloudflare-redeploy">
              {tr(
                'This Session Worker can’t reach Cloudflare’s models, so the Session Agent can’t answer. Redeploy the Worker, or choose another provider for the Session Agent.',
              )}
            </p>
          ) : null}
          {select(
            'ce-setup-ai-effort',
            tr('Reasoning effort'),
            effort,
            EFFORTS,
            (value) => onChange(['ai', 'reasoningEffort'], value),
            tr('The most effort any AI task may use, unless a task below sets its own.'),
            effortName,
          )}
          <h3 className={styles.subheading}>{tr('Effort by task')}</h3>
          {Object.keys(taskEffort).map((key) => (
            <div key={key} className={styles.inlineRow}>
              <label htmlFor={`ce-settings-ai-task-${key}`} className={styles.fieldLabel}>
                {taskLabel(key)}
              </label>
              <Input
                id={`ce-settings-ai-task-${key}`}
                type="select"
                value={text(taskEffort[key])}
                data-testid={`ce-settings-ai-task-${key}`}
                onChange={(event) => onChange(['ai', 'taskReasoningEffort', key], event.target.value)}
              >
                {withSaved(EFFORTS, text(taskEffort[key])).map((choice) => (
                  <option key={choice} value={choice}>
                    {effortName(choice)}
                  </option>
                ))}
              </Input>
              <button
                type="button"
                className={styles.button}
                aria-label={tr('Remove the {task} effort', { task: taskLabel(key) })}
                onClick={() => removeTask(key)}
              >
                {tr('Remove')}
              </button>
            </div>
          ))}
          {unusedTasks.length ? (
            <div className={styles.inlineRow}>
              <Input
                type="select"
                aria-label={tr('Task')}
                value={newTask || unusedTasks[0].key}
                data-testid="ce-settings-ai-task-new"
                onChange={(event) => setNewTask(event.target.value)}
              >
                {unusedTasks.map((task) => (
                  <option key={task.key} value={task.key}>
                    {task.label}
                  </option>
                ))}
              </Input>
              <button type="button" className={styles.button} data-testid="ce-settings-ai-task-add" onClick={addTask}>
                {tr('Add task effort')}
              </button>
            </div>
          ) : null}
        </>
      )}
      {dailyLimit ? (
        <SetupField inline id="ce-settings-ai-daily-limit" label={AI_DAILY_LIMIT_LABEL} help={AI_DAILY_LIMIT_HELP}>
          <Input
            id="ce-settings-ai-daily-limit"
            type="number"
            min="0"
            max={AI_DAILY_LIMIT_MAX}
            step="1"
            placeholder={tr('Same as other requests')}
            value={text(draft.aiPerWalletPerDay)}
            aria-describedby={setupHelpId('ce-settings-ai-daily-limit')}
            data-testid="ce-settings-ai-daily-limit"
            onChange={(event) => onChange(['aiPerWalletPerDay'], event.target.value)}
          />
        </SetupField>
      ) : null}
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
      {analysisCard}
      {sessionAgent}
    </SetupSection>
  );
};
