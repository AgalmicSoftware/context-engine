import { Fragment, useContext } from 'react';
import { Input } from 'reactstrap';

import { CONTEXT_CARDS_HELP } from '../setup/ContextSourcesPanel';
import { ManualInputChoice } from '../setup/SetupContentSections';
import { SetupCheck, SetupField, SetupReadOnly, setupHelpId } from '../setup/SetupPrimitives';
import { asRecord, text, type SetupDraft } from '../setup/setupSectionTypes';
import styles from '../setup/SessionSetup.module.scss';
import { tr } from '../../../utilities/i18n/translate';

type FieldsProps = {
  draft: SetupDraft;
  onChange: (path: string[], value: unknown) => void;
};

const ListField = ({
  draft,
  onChange,
  listKey,
  label,
  help,
  readOnly = false,
}: FieldsProps & { listKey: string; label: string; help: string; readOnly?: boolean }) => {
  const id = `ce-settings-list-${listKey}`;
  return (
    <SetupField id={id} label={label} help={help}>
      <Input
        id={id}
        type="textarea"
        rows={3}
        value={text(asRecord(draft.lists)[listKey])}
        readOnly={readOnly}
        aria-describedby={setupHelpId(id)}
        data-testid={id}
        onChange={(event) => onChange(['lists', listKey], event.target.value)}
      />
    </SetupField>
  );
};

// How the question list opens and which questions and surveys it highlights
// or hides. Lists take one ID per line.
export const SettingsQuestionListFields = ({
  draft,
  onChange,
  listsLockedReason = '',
}: FieldsProps & {
  /** Why the ID lists are read-only here, or '' when they can be edited. */
  listsLockedReason?: string;
}) => (
  <>
    <h3 className={styles.subheading}>{tr('Question list')}</h3>
    <SetupCheck
      id="ce-settings-pile-auto-advance"
      label={tr('Next question after an answer')}
      help={tr('After an agree, unsure or disagree answer, the question pile moves on by itself.')}
      checked={draft.pileAutoAdvanceEnabled === true}
      testId="ce-settings-pile-auto-advance"
      onChange={(checked) => onChange(['pileAutoAdvanceEnabled'], checked)}
    />
    <SetupField
      id="ce-settings-default-filters"
      label={tr('Default filters')}
      help={tr(
        'What the question list starts filtered by: a JSON object such as {sample}, or a query such as tag=housing&sort=importance.',
        { sample: '{"selectedTags":["housing"]}' },
      )}
    >
      <Input
        id="ce-settings-default-filters"
        type="textarea"
        rows={3}
        value={text(draft.defaultFilterState)}
        aria-describedby={setupHelpId('ce-settings-default-filters')}
        data-testid="ce-settings-default-filters"
        onChange={(event) => onChange(['defaultFilterState'], event.target.value)}
      />
    </SetupField>
    {listsLockedReason ? (
      <p className={styles.hint} data-testid="ce-settings-lists-locked">
        {listsLockedReason}
      </p>
    ) : null}
    <ListField
      draft={draft}
      onChange={onChange}
      listKey="HIGHLIGHTED_QUESTION_IDS"
      label={tr('Highlighted questions')}
      help={tr('Question IDs shown first, one per line.')}
      readOnly={!!listsLockedReason}
    />
    <ListField
      draft={draft}
      onChange={onChange}
      listKey="BLOCKED_QUESTION_IDS"
      label={tr('Hidden questions')}
      help={tr('Question IDs left out of the question list, Results and exports, one per line.')}
      readOnly={!!listsLockedReason}
    />
    <ListField
      draft={draft}
      onChange={onChange}
      listKey="HIGHLIGHTED_SURVEY_IDS"
      label={tr('Highlighted surveys')}
      help={tr('Survey IDs shown first, one per line.')}
      readOnly={!!listsLockedReason}
    />
    <ListField
      draft={draft}
      onChange={onChange}
      listKey="BLOCKED_SURVEY_IDS"
      label={tr('Hidden surveys')}
      help={tr('Survey IDs participants don’t see, one per line.')}
      readOnly={!!listsLockedReason}
    />
  </>
);

// Defaults for sessions where SBTs grant access. The SBT lists exist only in
// on-chain sessions' metadata.
export const SettingsSbtFields = ({ draft, onChange, onChain }: FieldsProps & { onChain: boolean }) => (
  <>
    <h3 className={styles.subheading}>{tr('SBTs')}</h3>
    <SetupField
      id="ce-settings-sbt-tags"
      label={tr('SBT tags')}
      help={tr('Suggested tags for new SBTs. Separate with commas.')}
    >
      <Input
        id="ce-settings-sbt-tags"
        value={text(draft.defaultSbtTags)}
        aria-describedby={setupHelpId('ce-settings-sbt-tags')}
        data-testid="ce-settings-sbt-tags"
        onChange={(event) => onChange(['defaultSbtTags'], event.target.value)}
      />
    </SetupField>
    <ListField
      draft={draft}
      onChange={onChange}
      listKey="defaultFeaturedSBTs"
      label={tr('Featured SBTs')}
      help={tr('SBT contract addresses featured in this session, one per line.')}
    />
    <SetupCheck
      id="ce-settings-sbt-auto-feature"
      label={tr('Feature this session’s SBTs')}
      help={tr('SBTs made for this session are featured without being listed above.')}
      checked={draft.autoFeatureSBTsBySessionSlug !== false}
      testId="ce-settings-sbt-auto-feature"
      onChange={(checked) => onChange(['autoFeatureSBTsBySessionSlug'], checked)}
    />
    {onChain ? (
      <>
        <ListField
          draft={draft}
          onChange={onChange}
          listKey="featured_SBTs_LIST"
          label={tr('SBT list: featured')}
          help={tr('SBT addresses shown first in the session’s SBT lists, one per line.')}
        />
        <ListField
          draft={draft}
          onChange={onChange}
          listKey="ignored_SBTs_LIST"
          label={tr('SBT list: ignored')}
          help={tr('SBT addresses left out of the session’s SBT lists, one per line.')}
        />
      </>
    ) : null}
  </>
);

// Whether the session's AI writes a card for each context source, the session takes images, and the AI reads a PDF or image for whoever adds it.
export const SettingsContextCardsField = ({ draft, onChange }: FieldsProps) => (
  <SetupCheck
    id="ce-settings-context-cards"
    label={tr('Context cards')}
    help={CONTEXT_CARDS_HELP}
    checked={draft.contextCardsEnabled === true}
    testId="ce-settings-context-cards"
    onChange={(checked) => onChange(['contextCardsEnabled'], checked)}
  />
);

// Whether AI agents may take part with accounts of their own, as through the MCP.
const SettingsAgentParticipationField = ({ draft, onChange }: FieldsProps) => (
  <SetupCheck
    id="ce-settings-agent-participation"
    label={tr('Agent access (MCP and Agent HTTP)')}
    help={tr(
      'The session Worker’s functions for AI agents: its Agent HTTP API and the keys made for it, sign-ins and answers from the Context Engine MCP, and sign-in links from agents. Turned off, the Worker answers none of them; nobody is signed out. An agent that uses the website as a person does is a visitor like any other.',
    )}
    checked={draft.agentParticipationEnabled !== false}
    testId="ce-settings-agent-participation"
    onChange={(checked) => onChange(['agentParticipationEnabled'], checked)}
  />
);

// Whether a person can open the session signed in to their agent's account, from a link the agent makes.
const SettingsAgentSignInLinksField = ({ draft, onChange }: FieldsProps) => (
  <SetupCheck
    id="ce-settings-agent-sign-in-links"
    label={tr('Sign-in links from agents')}
    help={tr(
      'Lets a person open the session signed in to the account their AI agent used, from a one-time link the agent makes, and attach a passkey of their own to it. Off unless you turn it on. Turned off again, no new link works; a passkey already attached keeps working. Changing it signs nobody out.',
    )}
    checked={draft.agentSignInLinksEnabled === true}
    testId="ce-settings-agent-sign-in-links"
    onChange={(checked) => onChange(['agentSignInLinksEnabled'], checked)}
  />
);

// Whether the session's admins may enter answers that were given somewhere else, each marked with where it came from.
const SettingsManualInputField = ({ draft, onChange }: FieldsProps) => (
  <ManualInputChoice id="ce-settings-manual-input" draft={draft} onChange={onChange} />
);

// The AI agents settings, where the Worker has them: edited on Settings, and read on About, in a disabled fieldset.
export const SettingsAgentsSection = ({
  draft,
  onChange,
  agentSwitch,
  manualInput,
}: FieldsProps & { agentSwitch: boolean; manualInput: boolean }) => {
  const readOnly = useContext(SetupReadOnly);
  if (!agentSwitch && !manualInput) return null;
  const Fields = readOnly ? 'fieldset' : Fragment;
  return (
    <section className={styles.section} aria-labelledby="ce-settings-agents-title" data-testid="ce-settings-agents">
      <h2 id="ce-settings-agents-title" className={styles.sectionTitle}>
        {tr('AI agents')}
      </h2>
      <Fields {...(readOnly ? { disabled: true } : {})}>
        {agentSwitch ? <SettingsAgentParticipationField draft={draft} onChange={onChange} /> : null}
        {agentSwitch && draft.agentParticipationEnabled !== false ? (
          <SettingsAgentSignInLinksField draft={draft} onChange={onChange} />
        ) : null}
        {manualInput ? <SettingsManualInputField draft={draft} onChange={onChange} /> : null}
      </Fields>
    </section>
  );
};

// Whether people signed out see the names people set in the session, where the session lets them read it.
export const SettingsNamesPublicField = ({ draft, onChange }: FieldsProps) => (
  <SetupCheck
    id="ce-settings-names-public"
    label={tr('Show usernames to signed-out visitors')}
    help={tr(
      'Visitors who aren’t signed in see the usernames people set in this session, not only their addresses, where its access settings let them read it. Off, only people signed in see them. Changing it signs nobody out.',
    )}
    checked={draft.namesPublic === true}
    testId="ce-settings-names-public"
    onChange={(checked) => onChange(['namesPublic'], checked)}
  />
);

// Whether the session page offers its Feedback button, for feedback about the app itself.
export const SettingsFeedbackField = ({ draft, onChange }: FieldsProps) => (
  <SetupCheck
    id="ce-settings-feedback-enabled"
    label={tr('Feedback box')}
    help={tr(
      'Shows a Feedback button in the session page’s footer, where anyone can say what worked in the app and what didn’t. Messages come to this session’s admins, here, and aren’t part of anyone’s answers.',
    )}
    checked={draft.feedbackEnabled !== false}
    testId="ce-settings-feedback-enabled"
    onChange={(checked) => onChange(['feedbackEnabled'], checked)}
  />
);
