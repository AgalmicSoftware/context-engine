/** @file SetupSessionAgent.tsx: who may ask the Session Agent, and how each audience is answered. */
import React from 'react';
import { Input } from 'reactstrap';

import {
  SESSION_AGENT_DEFAULT_INSTRUCTIONS,
  SESSION_AGENT_LIMITS,
  SESSION_AGENT_STYLES,
  validateSessionAgent,
} from '@ce-shared/sessionAgent.mjs';
import { SetupCheck, SetupField, setupHelpId } from './SetupPrimitives';
import { asList, asRecord, text } from './setupSectionTypes';
import styles from './SessionSetup.module.scss';
import { displayLocale, tr, trPlural } from '../../../utilities/i18n/translate';

type Rule = Record<string, unknown>;
type Audience = { who: { match: string; conditions: Rule[] }; answers: string };

const L = SESSION_AGENT_LIMITS;
const everyone = (): Rule => ({ kind: 'agent_grant_scope', scope: 'ai' });
const STYLE_LABELS: Record<string, string> = { general: tr('General'), detailed: tr('Detailed') };
// Admins always get Detailed answers, so a rule naming them is only shown when a setting has one.
const RULE_KINDS = [
  { kind: 'agent_grant_scope', label: tr('Everyone signed in') },
  { kind: 'worker_group', label: tr('Members of groups') },
  { kind: 'sbt_onchain', label: tr('SBT holders') },
  { kind: 'worker_role', label: tr('Admins') },
];

const AGENT_HELP = tr(
  'An AI on the session page that answers questions about the session, as a preview. The first audience a person is in sets how they’re answered. Admins always get Detailed answers.',
);
const ANSWERS_HELP = tr(
  'General answers read the context, files open to everyone and results the asker may see. Detailed answers also read the files they may open and members’ answers, from people who allow it. No answer names anyone.',
);
const minAnswersHelp = (min: number) =>
  trPlural(
    min,
    'On: a Detailed answer to someone who isn’t an admin leaves out any question fewer than {count} member answered. Off: a question only one member answered is used too, so that one person’s answer can come back as “the members’” view. Admins always get every question.',
    'On: a Detailed answer to someone who isn’t an admin leaves out any question fewer than {count} members answered. Off: a question only one member answered is used too, so that one person’s answer can come back as “the members’” view. Admins always get every question.',
    { count: min },
  );
const RECORD_HELP = tr(
  'Adds a Store this chat box to the Session Agent. A chat is kept when the person asking leaves it ticked, from now on, for this session’s organisers and in exports. Turning this off stops new ones; chats already stored stay until an admin clears them in Admin.',
);
const ANYONE_HELP = tr(
  'Lets people who haven’t signed in ask the Session Agent, where this session lets anyone sign in and an audience takes everyone signed in. They get General answers only. At most 10 questions a day from one network address and 300 a day in all, each using this session’s AI. Off, only signed-in people an audience admits can ask.',
);
const ANSWERED_ONLY_HELP = tr(
  'Only people who have submitted at least one answer in this session can ask the Session Agent. Admins can always ask. People who aren’t signed in can’t ask.',
);
const MATCH_HELP = tr('Any: people who meet at least one rule. All: only people who meet every rule.');
const instructionsHelp = (style: string) =>
  tr(
    'How {style} answers are written. Leave it blank for the default. Always added: answer only from the session’s material, never name anyone, and use at most {count} words. Like the rest of the session’s settings, these instructions can be read by anyone.',
    { style: STYLE_LABELS[style], count: L.answerWords.toLocaleString(displayLocale('en-US')) },
  );

/** The first reason the setting can't be saved, or '' when it can. */
export const describeSessionAgentProblem = (value: unknown): string => {
  const checked = validateSessionAgent(value ?? null);
  return checked.ok ? '' : checked.errors[0].message;
};

const readAudiences = (setting: unknown): Audience[] =>
  asList(asRecord(setting).audiences).map((entry) => {
    const audience = asRecord(entry);
    const who = asRecord(audience.who);
    return {
      who: { match: text(who.match) || 'any', conditions: asList(who.conditions).map(asRecord) },
      answers: text(audience.answers) || 'general',
    };
  });

type Props = {
  /** The draft's setting; null or absent is off. */
  value: unknown;
  onChange: (next: Record<string, unknown> | null) => void;
  /** The session's groups, for rules that name groups. */
  groups: Array<{ groupId: string; label: string }>;
  /** The chain the session checks SBTs on, or 0 when it checks none. */
  sbtChainId?: number;
  /** Whether the session's Worker accepts each option; an older one refuses the whole save. */
  recordChatsSupported?: boolean;
  anyoneCanAskSupported?: boolean;
  answeredOnlySupported?: boolean;
};

// Off is no setting. Turning it on lets everyone signed in ask, with General
// answers; an admin adds audiences, in order, and may rewrite each style's
// instructions. The Worker checks who may ask and gathers what each style reads.
const SetupSessionAgent = ({
  value,
  onChange,
  groups,
  sbtChainId = 0,
  recordChatsSupported = true,
  anyoneCanAskSupported = true,
  answeredOnlySupported = true,
}: Props): React.ReactElement => {
  const on = !!value && typeof value === 'object';
  const audiences = readAudiences(value);
  const instructions = asRecord(asRecord(value).instructions);
  const { minAnswers } = asRecord(value);
  const recordsChats = asRecord(value).history === true;
  const signedOutMayAsk = asRecord(value).anyoneCanAsk !== false;
  const answeredOnly = asRecord(value).askersMustHaveAnswered === true;
  // The number the rule holds while on: a stored one below the default, or the default.
  const skipUnder = typeof minAnswers === 'number' && minAnswers > 1 ? minAnswers : L.minAnswers;
  const problem = on ? describeSessionAgentProblem(value) : '';
  const save = (
    next: Audience[],
    nextInstructions: Record<string, unknown> = instructions,
    nextMinAnswers: unknown = minAnswers,
    nextRecordsChats: boolean = recordsChats,
    nextSignedOutMayAsk: boolean = signedOutMayAsk,
    nextAnsweredOnly: boolean = answeredOnly,
  ) =>
    onChange({
      audiences: next,
      ...(Object.keys(nextInstructions).length ? { instructions: nextInstructions } : {}),
      // The default is stored as nothing.
      ...(nextMinAnswers === undefined || nextMinAnswers === L.minAnswers ? {} : { minAnswers: nextMinAnswers }),
      // Off is stored as nothing too.
      ...(nextRecordsChats ? { history: true } : {}),
      // On is the default here, so only off is stored.
      ...(nextSignedOutMayAsk ? {} : { anyoneCanAsk: false }),
      // Off is the default, stored as nothing.
      ...(nextAnsweredOnly ? { askersMustHaveAnswered: true } : {}),
    });
  const update = (index: number, change: (audience: Audience) => Audience) =>
    save(audiences.map((audience, at) => (at === index ? change(audience) : audience)));
  const setRules = (index: number, conditions: Rule[]) =>
    update(index, (audience) => ({ ...audience, who: { ...audience.who, conditions } }));
  const move = (index: number, by: number) => {
    const next = [...audiences];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    save(next);
  };
  const ruleOf = (kind: string): Rule => {
    if (kind === 'worker_group') return { kind, groupIds: [] };
    if (kind === 'sbt_onchain') return { kind, chainId: sbtChainId, contract: '', anyOrAll: 'any' };
    if (kind === 'worker_role') return { kind, role: 'admin' };
    return everyone();
  };

  const groupChoices = (rule: Rule, name: string, pick: (groupIds: string[]) => void) => {
    const chosen = asList(rule.groupIds).map(text);
    // A group the list doesn't name, such as one since deleted, still shows, so it can be taken off.
    const shown = [
      ...groups,
      ...chosen
        .filter((groupId) => !groups.some((group) => group.groupId === groupId))
        .map((groupId) => ({ groupId, label: tr('Unlisted group') })),
    ];
    if (!shown.length) return <p className={styles.hint}>{tr('This session has no groups yet.')}</p>;
    return (
      <div className={styles.checkRow} role="group" aria-label={tr('{name}: groups', { name })}>
        {shown.map((group) => (
          <label key={group.groupId}>
            <input
              type="checkbox"
              checked={chosen.includes(group.groupId)}
              onChange={(event) =>
                pick(event.target.checked ? [...chosen, group.groupId] : chosen.filter((id) => id !== group.groupId))
              }
            />
            {group.label}
          </label>
        ))}
      </div>
    );
  };

  const renderRule = (audience: Audience, index: number, rule: Rule, at: number) => {
    const name = tr('Audience {audience}, rule {rule}', { audience: index + 1, rule: at + 1 });
    const kind = text(rule.kind);
    const change = (next: Rule) =>
      setRules(
        index,
        audience.who.conditions.map((entry, i) => (i === at ? next : entry)),
      );
    const kinds = RULE_KINDS.filter(
      (option) =>
        option.kind === kind ||
        option.kind === 'agent_grant_scope' ||
        option.kind === 'worker_group' ||
        (option.kind === 'sbt_onchain' && sbtChainId > 0),
    );
    return (
      <div key={at} className={styles.inlineRow}>
        <Input
          type="select"
          aria-label={name}
          value={kind}
          data-testid={`ce-setup-session-agent-rule-${index}-${at}`}
          onChange={(event) => change(ruleOf(event.target.value))}
        >
          {kinds.map((option) => (
            <option key={option.kind} value={option.kind}>
              {option.label}
            </option>
          ))}
        </Input>
        {kind === 'worker_group' ? groupChoices(rule, name, (groupIds) => change({ ...rule, groupIds })) : null}
        {kind === 'sbt_onchain' ? (
          <Input
            aria-label={tr('{name}: SBT contract', { name })}
            placeholder="0x…"
            value={text(rule.contract)}
            onChange={(event) => change({ ...rule, contract: event.target.value })}
          />
        ) : null}
        {audience.who.conditions.length > 1 ? (
          <button
            type="button"
            className={styles.button}
            aria-label={tr('Remove {name}', { name })}
            onClick={() =>
              setRules(
                index,
                audience.who.conditions.filter((_, i) => i !== at),
              )
            }
          >
            {tr('Remove rule')}
          </button>
        ) : null}
      </div>
    );
  };

  const renderAudience = (audience: Audience, index: number) => {
    const id = `ce-setup-session-agent-${index}`;
    const { conditions } = audience.who;
    return (
      <div key={index} className={styles.listRow} data-testid={`ce-setup-session-agent-audience-${index}`}>
        <div className={styles.listRowBody}>
          <span className={styles.questionType}>{tr('Audience {number}', { number: index + 1 })}</span>
          {conditions.length > 1 ? (
            <SetupField id={`${id}-match`} inline label={tr('Who')} help={MATCH_HELP}>
              <Input
                id={`${id}-match`}
                type="select"
                value={audience.who.match}
                aria-describedby={setupHelpId(`${id}-match`)}
                onChange={(event) =>
                  update(index, (current) => ({ ...current, who: { ...current.who, match: event.target.value } }))
                }
              >
                <option value="any">{tr('Meets any rule')}</option>
                <option value="all">{tr('Meets every rule')}</option>
              </Input>
            </SetupField>
          ) : null}
          {conditions.map((rule, at) => renderRule(audience, index, rule, at))}
          <SetupField id={`${id}-answers`} inline label={tr('Answers')} help={ANSWERS_HELP}>
            <Input
              id={`${id}-answers`}
              type="select"
              value={audience.answers}
              aria-describedby={setupHelpId(`${id}-answers`)}
              data-testid={`${id}-answers`}
              onChange={(event) => update(index, (current) => ({ ...current, answers: event.target.value }))}
            >
              {SESSION_AGENT_STYLES.map((style) => (
                <option key={style} value={style}>
                  {STYLE_LABELS[style]}
                </option>
              ))}
            </Input>
          </SetupField>
          <div className={styles.buttonRow}>
            {conditions.length < L.conditions ? (
              <button
                type="button"
                className={styles.button}
                aria-label={tr('Add a rule to audience {number}', { number: index + 1 })}
                onClick={() => setRules(index, [...conditions, ruleOf('worker_group')])}
              >
                {tr('Add rule')}
              </button>
            ) : null}
            {index > 0 ? (
              <button
                type="button"
                className={styles.button}
                aria-label={tr('Move audience {number} up', { number: index + 1 })}
                onClick={() => move(index, -1)}
              >
                {tr('Up')}
              </button>
            ) : null}
            {index < audiences.length - 1 ? (
              <button
                type="button"
                className={styles.button}
                aria-label={tr('Move audience {number} down', { number: index + 1 })}
                onClick={() => move(index, 1)}
              >
                {tr('Down')}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.button}
              aria-label={tr('Remove audience {number}', { number: index + 1 })}
              onClick={() => save(audiences.filter((_, at) => at !== index))}
            >
              {tr('Remove')}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <SetupCheck
        id="ce-setup-session-agent"
        label={tr('Session Agent')}
        checked={on}
        help={AGENT_HELP}
        testId="ce-setup-session-agent"
        onChange={(checked) =>
          onChange(
            checked ? { audiences: [{ who: { match: 'any', conditions: [everyone()] }, answers: 'general' }] } : null,
          )
        }
      />
      {on ? (
        <>
          {audiences.map(renderAudience)}
          {audiences.length ? null : <p className={styles.hint}>{tr('Only admins may ask.')}</p>}
          {audiences.length < L.audiences ? (
            <div className={styles.buttonRow}>
              <button
                type="button"
                className={styles.button}
                data-testid="ce-setup-session-agent-add"
                // A new audience goes first: a narrower one, such as a group, comes before everyone else.
                onClick={() =>
                  save([
                    { who: { match: 'any', conditions: [ruleOf('worker_group')] }, answers: 'detailed' },
                    ...audiences,
                  ])
                }
              >
                {tr('Add audience')}
              </button>
            </div>
          ) : null}
          <SetupCheck
            id="ce-setup-session-agent-min-answers"
            label={trPlural(
              skipUnder,
              'Skip questions with under {count} answer',
              'Skip questions with under {count} answers',
              {
                count: skipUnder,
              },
            )}
            // Turning it back on returns to the default.
            checked={minAnswers !== 1}
            help={minAnswersHelp(skipUnder)}
            testId="ce-setup-session-agent-min-answers"
            onChange={(checked) => save(audiences, instructions, checked ? L.minAnswers : 1)}
          />
          {/* Shown while on, wherever the Worker is, so it can always be turned off. */}
          {answeredOnlySupported || answeredOnly ? (
            <SetupCheck
              id="ce-setup-session-agent-answered-only"
              label={tr('Only people who have answered can ask')}
              checked={answeredOnly}
              help={ANSWERED_ONLY_HELP}
              testId="ce-setup-session-agent-answered-only"
              onChange={(checked) => save(audiences, instructions, minAnswers, recordsChats, signedOutMayAsk, checked)}
            />
          ) : null}
          {/* No one signed out has answered, so while that is on the choice has no effect. */}
          {anyoneCanAskSupported && !answeredOnly ? (
            <SetupCheck
              id="ce-setup-session-agent-anyone"
              label={tr('Anyone can ask')}
              checked={signedOutMayAsk}
              help={ANYONE_HELP}
              testId="ce-setup-session-agent-anyone"
              onChange={(checked) => save(audiences, instructions, minAnswers, recordsChats, checked)}
            />
          ) : null}
          {recordChatsSupported ? (
            <SetupCheck
              id="ce-setup-session-agent-record-chats"
              label={tr('Record chats')}
              checked={recordsChats}
              help={RECORD_HELP}
              testId="ce-setup-session-agent-record-chats"
              onChange={(checked) => save(audiences, instructions, minAnswers, checked)}
            />
          ) : null}
          {SESSION_AGENT_STYLES.map((style) => {
            const fieldId = `ce-setup-session-agent-${style}`;
            const written = instructions[style];
            return (
              <SetupField
                key={style}
                id={fieldId}
                label={tr('{style} instructions', { style: STYLE_LABELS[style] })}
                help={instructionsHelp(style)}
              >
                <Input
                  id={fieldId}
                  type="textarea"
                  className={styles.textarea}
                  maxLength={L.instructionsChars}
                  value={typeof written === 'string' ? written : SESSION_AGENT_DEFAULT_INSTRUCTIONS[style]}
                  aria-describedby={setupHelpId(fieldId)}
                  data-testid={fieldId}
                  onChange={(event) => save(audiences, { ...instructions, [style]: event.target.value })}
                />
              </SetupField>
            );
          })}
          {problem ? (
            <p className={styles.errorText} data-testid="ce-setup-session-agent-error">
              {problem}
            </p>
          ) : null}
        </>
      ) : null}
    </>
  );
};

export default SetupSessionAgent;
