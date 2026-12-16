/** @file SessionAboutView.tsx: /session/<slug>/about, a session's settings to read for everyone it admits. */
import React, { useMemo, useState } from 'react';

import wizardStyles from '../SessionWizard.module.scss';
import styles from '../setup/SessionSetup.module.scss';
import SetupSessionAgent from '../setup/SetupSessionAgent';
import { SetupContextSection, SetupGroupsSection, SetupParticipationSection } from '../setup/SetupContentSections';
import { SetupAccessSection, SetupHostingSection, SetupResultsSection } from '../setup/SetupPolicySections';
import { SetupReadOnly, type SetupSectionKey } from '../setup/SetupPrimitives';
import { AnalysisCardChoice } from '../setup/SetupAiSection';
import type { ContextGroup } from '../../../utilities/docLibrary/useContextGroups';
import { describeAdminRole } from '../../Admin/adminPageHelpers';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { toStr } from '../../../utilities/shared/primitives.js';
import {
  isSessionAdmin,
  listSessionAdmins,
  resolveSessionCapabilityProjection,
} from '../../../utilities/session/sessionCapabilityProjection';
import { buildSessionSettingsDraft } from './sessionSettingsEdits';
import { readRegistryFacts } from './sessionSettingsChain';
import {
  buildSessionConsoleUrl,
  buildSessionFacts,
  describeSessionRole,
  publicSessionSettings,
  SessionFactsList,
} from './SessionFacts';
import { settingsSectionSupport, type SessionSettingsWorker } from './sessionSettingsWorker';
import { SettingsAiSection } from './SettingsAiSection';
import { SettingsAgentsSection, SettingsNamesPublicField } from './SettingsListFields';
import { tr } from '../../../utilities/i18n/translate';
import { trRich } from '../../../utilities/i18n/translateRich';

type SessionAboutViewProps = {
  /** The session's config, as the Settings page last read it. */
  saved: Record<string, unknown> | null;
  sessionSlug: string;
  sessionUrl: string;
  workerOrigin: string;
  account: string;
  loginComplete: boolean;
  toggleLoginModal?: (open?: boolean) => void;
  /** The session's groups, for naming a Session Agent's audience. */
  groups: ContextGroup[];
  worker: SessionSettingsWorker;
};

const ignoreEdit = () => undefined;

/**
 * The About page, and Settings for anyone who isn't an admin: the session's settings to read, with no inputs, no Save
 * and no admin reads, from what the Worker sends anyone. The parts of Settings that are for admins (its files,
 * question lists, Results admins and feedback) are not here.
 */
const SessionAboutView = ({
  saved,
  sessionSlug,
  sessionUrl,
  workerOrigin,
  account,
  loginComplete,
  toggleLoginModal,
  groups,
  worker,
}: SessionAboutViewProps): React.ReactElement => {
  const capabilities = resolveSessionCapabilityProjection(saved);
  const onChain = capabilities.isRegistryCanonical;
  const [open, setOpen] = useState<Partial<Record<SetupSectionKey, boolean>>>({});
  // The settings the Worker sends anyone, read the way the editor reads them.
  const draft = useMemo(() => buildSessionSettingsDraft(publicSessionSettings(saved)), [saved]);
  const facts = useMemo(() => buildSessionFacts(saved, worker.release), [saved, worker.release]);
  const support = settingsSectionSupport({ saved, worker, onChain, workerOrigin });
  const toggle = (key: SetupSectionKey) => () => setOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  const section = (key: SetupSectionKey) => ({
    draft,
    onChange: ignoreEdit,
    mode: 'edit' as const,
    open: !!open[key],
    onToggle: toggle(key),
    conflicts: [],
  });

  const admins = listSessionAdmins(saved);
  const admin = isSessionAdmin(saved, account);
  const signedIn = loginComplete && !!account;
  const address = onChain ? readRegistryFacts(saved).adminAddress : '';
  const description = toStr(saved?.sessionInfo).trim();
  const role = describeSessionRole(saved, account);
  const signIn = (words: string) => (
    <button
      type="button"
      className={`${styles.button} ${styles.primaryButton} ${styles.inlineButton}`}
      onClick={() => toggleLoginModal?.(true)}
    >
      {words}
    </button>
  );

  return (
    <div className={wizardStyles.groupWizard} data-testid={E2E_TESTIDS.SESSION_SETTINGS_PAGE} data-page="about">
      <div className={styles.page}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>{tr('About this session')}</h1>
        </header>
        <section className={styles.section} aria-labelledby="ce-session-about-title" data-testid="ce-session-about">
          <h2 id="ce-session-about-title" className={styles.sectionTitle}>
            {toStr(saved?.sessionName).trim() || sessionSlug}
          </h2>
          {role ? <p className={styles.fieldLabel}>{role}</p> : null}
          {description ? <p>{description}</p> : null}
          <SessionFactsList facts={facts.filter((fact) => fact.key !== 'admins')} />
          {admins.length ? (
            <div>
              <p className={styles.fieldLabel}>{tr('Admins')}</p>
              <ul className={styles.hint} data-testid="ce-session-about-admins">
                {admins.map((entry) => (
                  <li key={entry.address}>
                    <span className={styles.readOnlyValue}>{entry.address}</span> · {describeAdminRole(entry.role)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {admin ? null : (
            <p className={styles.hint} data-testid="ce-settings-admin-only">
              {signedIn
                ? `${
                    address
                      ? tr('Only this session’s registry admin, {address}, can change its settings.', { address })
                      : onChain
                        ? tr('Only this session’s registry admin can change its settings.')
                        : tr('Only this session’s admins can change its settings.')
                  } ${tr('You’re signed in as {account}.', { account })}`
                : address
                  ? trRich(
                      '<signIn>Sign in</signIn> with the session’s registry admin wallet, {address}, to change its settings.',
                      { signIn, address },
                    )
                  : onChain
                    ? trRich(
                        '<signIn>Sign in</signIn> with the session’s registry admin wallet to change its settings.',
                        { signIn },
                      )
                    : trRich('<signIn>Sign in</signIn> as a session admin to change its settings.', { signIn })}
            </p>
          )}
          <div className={styles.buttonRow}>
            <a data-app-link className={styles.button} data-ce-control-appearance="raised" href={sessionUrl}>
              {tr('Open the session')}
            </a>
            {admin ? (
              <a
                data-app-link
                className={`${styles.button} ${styles.primaryButton}`}
                data-ce-control-appearance="raised"
                href={buildSessionConsoleUrl(sessionSlug, saved)}
                data-testid="ce-session-about-console"
              >
                {tr('Open console')}
              </a>
            ) : null}
          </div>
        </section>
        {capabilities.isWorkerCanonical || onChain ? (
          <SetupReadOnly.Provider value>
            <SetupContextSection {...section('context')} {...support.context} />
            <SetupGroupsSection {...section('groups')} {...support.groups} />
            <SetupParticipationSection {...section('participation')} {...support.participation} modelInAi />
            <SetupResultsSection
              {...section('results')}
              {...support.results}
              editProfile={ignoreEdit}
              names={support.namesPublic ? <SettingsNamesPublicField draft={draft} onChange={ignoreEdit} /> : null}
            />
            <SetupAccessSection
              {...section('access')}
              {...support.policy}
              {...support.access}
              editProfile={ignoreEdit}
            />
            <SetupHostingSection {...section('hosting')} {...support.policy} editProfile={ignoreEdit} />
            <SettingsAiSection
              draft={draft}
              onChange={ignoreEdit}
              open={!!open.ai}
              onToggle={toggle('ai')}
              lockedReason=""
              {...support.ai}
              gptLive11Supported={support.participation.gptLive11Supported}
              analysisCard={
                support.analysisCard ? (
                  <AnalysisCardChoice id="ce-about-analysis-card" draft={draft} onChange={ignoreEdit} />
                ) : null
              }
              sessionAgent={
                support.sessionAgent ? (
                  <SetupSessionAgent
                    value={draft.sessionAgent}
                    onChange={ignoreEdit}
                    groups={groups}
                    sbtChainId={0}
                    recordChatsSupported={worker.agentOptions.recordChats}
                    anyoneCanAskSupported={worker.agentOptions.anyoneCanAsk}
                    answeredOnlySupported={worker.agentOptions.answeredOnly}
                  />
                ) : null
              }
            />
            <SettingsAgentsSection draft={draft} onChange={ignoreEdit} {...support.agents} />
          </SetupReadOnly.Provider>
        ) : null}
      </div>
    </div>
  );
};

export default SessionAboutView;
