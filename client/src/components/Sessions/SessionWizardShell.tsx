/** @file SessionWizardShell.tsx: the one-page setup layout. */
import React, { useState } from 'react';

import SessionColorSchemeScope from '../MainSite/SessionColorSchemeScope';
import styles from './SessionWizard.module.scss';
import setupStyles from './setup/SessionSetup.module.scss';
import EncryptionPanel, { type EncryptionPanelProps } from './EncryptionPanel';
import SessionWizardModals from './SessionWizardModals';
import SessionWizardSponsoredStatus from './SessionWizardSponsoredStatus';
import WorkerPanel, { type WorkerPanelProps } from './WorkerPanel';
import SetupCreatePanel from './setup/SetupCreatePanel';
import { SetupAiSection } from './setup/SetupAiSection';
import { SETUP_CONTEXT_FILE_INPUT_ID } from './setup/SetupContextSources';
import {
  SetupBasicsSection,
  SetupContextSection,
  SetupGroupsSection,
  SetupParticipationSection,
  SetupQuestionsSection,
} from './setup/SetupContentSections';
import { SetupAccessSection, SetupHostingSection, SetupResultsSection, SetupRunsOn } from './setup/SetupPolicySections';
import { SetupJustChanged, type SetupSectionKey } from './setup/SetupPrimitives';
import type { SetupProfileEditor } from './setup/setupSectionTypes';
import type { SessionWizardRenderField } from './sessionWizardFieldDescriptors';
import type { SessionSetupConflict } from '../../utilities/session/sessionModeRuleMessages';
import { tr } from '../../utilities/i18n/translate';

type CreatePanelProps = React.ComponentProps<typeof SetupCreatePanel>;
type ModalsProps = React.ComponentProps<typeof SessionWizardModals>;
type SponsoredStatusProps = React.ComponentProps<typeof SessionWizardSponsoredStatus>;

export type SessionWizardShellProps = {
  recoveryKeyDialog?: React.ReactNode;
  /** Export, Import and share-link actions. */
  templateActions?: React.ReactNode;
  /** "This draft came from a link", with its differences. */
  templateNotice?: React.ReactNode;
  /** "Set up with AI": a dialog with the prompt for your own AI, whose answer fills in this page, and the OpenAI key. */
  aiSetup?: React.ReactNode;
  /** Talk it through, in place under the page's title while it runs. */
  voiceSetup?: React.ReactNode;
  /** The sections the voice call's latest change touched. */
  justChanged?: ReadonlySet<SetupSectionKey>;
  draft: Record<string, unknown>;
  updateDraftValue: (path: string[], value: unknown) => void;
  editProfile: SetupProfileEditor;
  conflicts: SessionSetupConflict[];
  registryChainId: number | null;
  onRegistryChainIdChange: (chainId: number) => void;
  isWorkerCanonical: boolean;
  /** True when the Worker this session will run on takes manual input. */
  manualInputSupported?: boolean;
  /** True where this site offers Google sign-in and the Worker keeps the choice to leave it out. */
  googleSignInSupported?: boolean;
  googleSignInSiteConfigured?: boolean;
  renderField: SessionWizardRenderField;
  slugPreview: React.ReactNode;
  questionsPublisher?: React.ReactNode;
  /** "Suggest questions", under the Questions section's list. */
  onUnaddedQuestion?: (dirty: boolean) => void;
  questionsSuggest?: React.ReactNode;
  /** The Context section's files (before Create) and what adds them after it. */
  contextSources?: React.ReactNode;
  contextPublisher?: React.ReactNode;
  /** A Session Worker's groups for Create to make, and how many there are. */
  groupsToCreate?: React.ReactNode;
  groupsToCreateCount?: number;
  encryptionPanelProps: EncryptionPanelProps;
  /** On-chain SBT defaults (tags, featured SBTs) shown under the gates. */
  sbtFieldKeys: string[];
  hostingQuick: React.ReactNode;
  hostingStatus: string;
  workerPanelProps: WorkerPanelProps;
  aiKeys: React.ReactNode;
  /** Who may ask the Session Agent; only a session on a Session Worker has one. */
  sessionAgent?: React.ReactNode;
  sponsoredStatusProps: SponsoredStatusProps;
  createPanelProps: CreatePanelProps;
  modalsProps: ModalsProps;
};

const CLOSED_SECTIONS: Record<SetupSectionKey, boolean> = {
  basics: true,
  context: false,
  questions: false,
  groups: false,
  participation: false,
  results: false,
  access: false,
  hosting: false,
  ai: false,
};

const NO_SECTIONS: ReadonlySet<SetupSectionKey> = new Set();

const SessionWizardShell = ({
  recoveryKeyDialog = null,
  templateActions = null,
  templateNotice = null,
  aiSetup = null,
  voiceSetup = null,
  justChanged = NO_SECTIONS,
  draft,
  updateDraftValue,
  editProfile,
  conflicts,
  registryChainId,
  onRegistryChainIdChange,
  isWorkerCanonical,
  manualInputSupported = false,
  googleSignInSupported = false,
  googleSignInSiteConfigured,
  renderField,
  slugPreview,
  questionsPublisher = null,
  onUnaddedQuestion,
  questionsSuggest = null,
  contextSources = null,
  contextPublisher = null,
  groupsToCreate = null,
  groupsToCreateCount = 0,
  encryptionPanelProps,
  sbtFieldKeys,
  hostingQuick,
  hostingStatus,
  workerPanelProps,
  aiKeys,
  sessionAgent = null,
  sponsoredStatusProps,
  createPanelProps,
  modalsProps,
}: SessionWizardShellProps) => {
  const [openSections, setOpenSections] = useState(CLOSED_SECTIONS);
  React.useEffect(() => {
    if (!justChanged.size) return;
    setOpenSections((previous) => ({ ...previous, ...Object.fromEntries([...justChanged].map((key) => [key, true])) }));
  }, [justChanged]);
  const section = (key: SetupSectionKey) => ({
    draft,
    onChange: updateDraftValue,
    mode: 'create' as const,
    open: openSections[key],
    onToggle: () => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] })),
    conflicts,
  });
  const policy = { editProfile, registryChainId };

  return (
    // The page takes the chosen colours at once, as the session's own pages will.
    <SessionColorSchemeScope active sessionConfig={draft}>
      <SetupJustChanged.Provider value={justChanged}>
        <div className={styles.groupWizard}>
          <div className={`${setupStyles.page} ${setupStyles.newPage}`}>
            {recoveryKeyDialog}
            <header className={setupStyles.pageHeader}>
              <h1 className={setupStyles.pageTitle}>{tr('New session')}</h1>
              {aiSetup}
              {templateActions ? <div className={setupStyles.pageActions}>{templateActions}</div> : null}
            </header>
            {voiceSetup}
            {templateNotice}
            <SessionWizardSponsoredStatus {...sponsoredStatusProps} />
            <SetupBasicsSection
              draft={draft}
              onChange={updateDraftValue}
              runsOn={<SetupRunsOn draft={draft} {...policy} />}
              link={slugPreview}
              showKeyShortcut={isWorkerCanonical && !!hostingQuick && !createPanelProps.completed}
              headerImage={renderField('sessionHeader', draft.sessionHeader, [])}
            />
            <SetupContextSection
              {...section('context')}
              sources={contextSources}
              publisher={contextPublisher}
              fileInputId={contextSources ? SETUP_CONTEXT_FILE_INPUT_ID : ''}
            />
            <SetupQuestionsSection
              {...section('questions')}
              publisher={questionsPublisher}
              onUnaddedQuestion={onUnaddedQuestion}
              suggest={questionsSuggest}
            />
            <SetupGroupsSection
              {...section('groups')}
              workerHosted={isWorkerCanonical}
              toCreate={groupsToCreate}
              toCreateCount={groupsToCreateCount}
            />
            <SetupParticipationSection
              {...section('participation')}
              workerHosted={isWorkerCanonical}
              manualInputSupported={manualInputSupported}
            />
            <SetupResultsSection {...section('results')} {...policy} />
            <SetupAccessSection
              {...section('access')}
              {...policy}
              googleSignInSupported={googleSignInSupported}
              googleSignInSiteConfigured={googleSignInSiteConfigured}
              gates={
                <>
                  <EncryptionPanel {...encryptionPanelProps} />
                  {sbtFieldKeys.map((key) => (
                    <React.Fragment key={key}>{renderField(key, draft[key], [])}</React.Fragment>
                  ))}
                </>
              }
            />
            <SetupHostingSection
              {...section('hosting')}
              {...policy}
              status={hostingStatus}
              quick={hostingQuick}
              onRegistryChainChange={onRegistryChainIdChange}
              deployment={<WorkerPanel {...workerPanelProps} />}
            />
            <SetupAiSection
              {...section('ai')}
              keys={aiKeys}
              sessionAgent={sessionAgent}
              workerHosted={isWorkerCanonical}
            />
            <SetupCreatePanel {...createPanelProps} />
            <SessionWizardModals {...modalsProps} />
          </div>
        </div>
      </SetupJustChanged.Provider>
    </SessionColorSchemeScope>
  );
};

export default SessionWizardShell;
