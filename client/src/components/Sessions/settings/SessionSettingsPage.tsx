import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Input } from 'reactstrap';

import wizardStyles from '../SessionWizard.module.scss';
import styles from '../setup/SessionSetup.module.scss';
import ContextSourcesPanel from '../setup/ContextSourcesPanel';
import SetupSessionAgent from '../setup/SetupSessionAgent';
import { useContextGroups } from '../../../utilities/docLibrary/useContextGroups';
import { useSessionContextSources } from '../../../utilities/docLibrary/useSessionContextSources';
import { templateContextFiles } from '../../../utilities/docLibrary/contextSources';
import {
  isQuestionsOnlyTemplate,
  SessionTemplateActions,
  SetupQuestionsPublisher,
} from '../setup/SessionTemplateTools';
import { sessionTemplateFromDraft, type SessionTemplateGiven } from '@ce-shared/sessionTemplate.mjs';
import {
  SetupBasicsSection,
  SetupContextSection,
  SetupGroupsSection,
  SetupParticipationSection,
  SetupQuestionsSection,
  readSetupQuestions,
  withoutPublishedQuestions,
} from '../setup/SetupContentSections';
import { SetupAccessSection, SetupHostingSection, SetupResultsSection } from '../setup/SetupPolicySections';
import { SetupBoard, SetupField, type SetupSectionKey } from '../setup/SetupPrimitives';
import type { PostSignedWorkerGroupRequest } from '../../../domains/worker/workerGroupPorts';
import { SettingsGroupAccess } from './SettingsGroupAccess';
import { PublishedQuestions } from './PublishedQuestions';
import board from './SettingsBoard.module.scss';
import { editSessionSetupProfile } from '../setup/sessionSetupProfile';
import { asRecord, type SetupDraft } from '../setup/setupSectionTypes';
import { buildSessionWizardSessionUrl } from '../sessionWizardUrlSupport';
import { canonicalizeSessionWizardJson } from '../sessionWizardCanonicalJson';
import { setValueAtPath } from '../sessionWizardGateUtils';
import { buildTxExplorerUrl } from '../../Admin/adminPageHelpers';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { notify } from '../../../utilities/ui/notify.js';
import { toStr } from '../../../utilities/shared/primitives.js';
import {
  isSessionAdmin,
  resolveSessionCapabilityProjection,
} from '../../../utilities/session/sessionCapabilityProjection';
import { resolveWorkerCanonicalSessionIdHex } from '../../../utilities/session/sessionWorkerDiscovery';
import { upsertWorkerCanonicalSessionBootstrap } from '../../../utilities/session/sessionWorkerConfigCache';
import { describeWorkerModeError, listSessionModeConflicts } from '../../../utilities/session/sessionModeRuleMessages';
import {
  applyTemplateToSessionSettingsDraft,
  keepSettingsWorkerRefuses,
  buildSessionSettingsDraft,
  buildSessionSettingsSave,
  describeSessionSettingsPath,
  rebaseSessionSettingsDraft,
  usesSbtDefaults,
  workerMergesAi,
  workerTakesResultsAdmins,
  type SessionSettingsSave,
} from './sessionSettingsEdits';
import { contractsNeedChecking, describeChain, readRegistryFacts } from './sessionSettingsChain';
import {
  ON_CHAIN_SAVE_STEPS,
  fetchSessionSettingsBootstrap,
  saveOnChainSessionSettings,
  saveSessionSettings,
  syncOnChainSessionWorker,
  type OnChainSaveStep,
  type OnChainSaveStepState,
  type OnChainWorkerSync,
} from './sessionSettingsSave';
import SessionAboutView from './SessionAboutView';
import { settingsSectionSupport, useSessionSettingsWorker } from './sessionSettingsWorker';
import { SettingsAiSection } from './SettingsAiSection';
import { SettingsChainFacts, SettingsChainFields } from './SettingsChainFields';
import SettingsFeedbackPanel from './SettingsFeedbackPanel';
import {
  SettingsContextCardsField,
  SettingsFeedbackField,
  SettingsNamesPublicField,
  SettingsAgentsSection,
  SettingsQuestionListFields,
  SettingsSbtFields,
} from './SettingsListFields';
import { AnalysisCardChoice } from '../setup/SetupAiSection';
import SettingsResultsAdminsField from './SettingsResultsAdminsField';
import SessionColorSchemeScope from '../../MainSite/SessionColorSchemeScope';
import { tr } from '../../../utilities/i18n/translate';
import { useGoogleSettingsReturn } from './useGoogleSettingsReturn';
import { trRich } from '../../../utilities/i18n/translateRich';

// The card by a session's title loads through this page, whose code it shares, so it adds no file of its own to
// what every page lists to load.
import { buildSessionConsoleUrl } from './SessionFacts';
export { SessionFactsCard } from './SessionFacts';

type SessionSettingsPageProps = {
  account?: string;
  provider?: unknown;
  network?: { id?: number | string } | null;
  loginComplete?: boolean;
  toggleLoginModal?: (open?: boolean) => void;
  sessionSlug: string;
  sessionConfig: Record<string, unknown> | null;
  workerOrigin?: string;
  /** Overrides the network read, for tests. */
  fetchImpl?: typeof fetch;
  /** /session/<slug>/about: the settings to read, for everyone the session admits, admins included. */
  about?: boolean;
  /** Inside the Admin page's Settings part: no page title, and an admin stays here rather than being sent there. */
  embedded?: boolean;
  /** Embedded, which sections show: all but Questions, or Questions alone. Save shows with either. */
  show?: 'settings' | 'questions';
  /** Raised by the console when it changes the session's settings itself, so they are read again. */
  postSignedRequest?: PostSignedWorkerGroupRequest;
  revision?: number;
  onAccessSaved?: (patch: Record<string, unknown>) => void;
  onResultsAdminsSaved?: (addresses: string[]) => void;
};

const CLOSED: Record<SetupSectionKey, boolean> = {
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

const AI_LOCKED_REASON = tr(
  'They are read-only here: this Session Worker is older and would drop the AI settings this page can’t see. Update the Worker to edit them.',
);
const SESSION_AGENT_LOCKED_REASON = tr(
  'The Session Agent can’t be turned on here yet: this Session Worker is older and refuses it. Update the Worker to use it.',
);
const LISTS_LOCKED_REASON = tr(
  'The ID lists are read-only here: this Session Worker is older and refuses them. Update the Worker to edit them.',
);

// Settings a template changes only when it names them (see importTemplate).
const CARD_SWITCHES = ['contextCardsEnabled', 'analysisCardEnabled'] as const;
const sameJson = (left: unknown, right: unknown) =>
  JSON.stringify(canonicalizeSessionWizardJson(left ?? null)) ===
  JSON.stringify(canonicalizeSessionWizardJson(right ?? null));

const ChangeList = ({ title, paths, testId }: { title: string; paths: string[]; testId: string }) =>
  paths.length ? (
    <div data-testid={testId}>
      <p className={styles.fieldLabel}>{title}</p>
      <ul className={styles.hint}>
        {[...new Set(paths.map(describeSessionSettingsPath))].map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
    </div>
  ) : null;

type StepView = { step: OnChainSaveStep; state: OnChainSaveStepState | 'waiting'; detail?: string };
const STATE_LABELS: Record<StepView['state'], string> = {
  waiting: tr('Waiting'),
  running: tr('Running…'),
  done: tr('Done'),
  failed: tr('Failed'),
  skipped: tr('Skipped'),
};

// /session/<slug>/settings: a published session's settings in the setup
// page's sections. A Worker-hosted session saves the changed fields its
// Worker's set-config accepts; an on-chain session saves new metadata to the
// SessionRegistry. Either way the page says beforehand which edits sign
// participants out.
const SessionSettingsPage = ({
  account = '',
  provider,
  network,
  loginComplete = false,
  toggleLoginModal,
  sessionSlug,
  sessionConfig,
  workerOrigin: workerOriginProp = '',
  fetchImpl,
  about = false,
  embedded = false,
  postSignedRequest,
  show = 'settings',
  revision = 0,
  onAccessSaved,
  onResultsAdminsSaved,
}: SessionSettingsPageProps): React.ReactElement => {
  const capabilities = resolveSessionCapabilityProjection(sessionConfig);
  const onChain = capabilities.isRegistryCanonical;
  const editable = capabilities.isWorkerCanonical || onChain;
  const workerOrigin = toStr(workerOriginProp || sessionConfig?.corsWorkerUrl).trim();
  const [saved, setSaved] = useState<Record<string, unknown> | null>(sessionConfig);
  const savedRef = useRef(saved);
  // A cached config can still name a former admin. Wait for this Worker's reply before restoring any edits.
  const confirmedSettings = useRef<Record<string, unknown> | null>(null);
  const [draft, setDraft] = useState<SetupDraft>(() => buildSessionSettingsDraft(sessionConfig));
  const [openSections, setOpenSections] = useState(CLOSED);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [steps, setSteps] = useState<StepView[]>([]);
  const [txUrl, setTxUrl] = useState('');
  // A failed Worker sync after an on-chain save, kept for a retry.
  const [retrySync, setRetrySync] = useState<{ sync: OnChainWorkerSync; fields: string[] } | null>(null);
  // Templates and the collapsible Context panel share one quiet metadata read.
  const contextSources = useSessionContextSources({
    sessionSlug,
    sessionConfig: saved,
    account,
    quiet: true,
    offersAdding: openSections.context,
    enabled: isSessionAdmin(saved, account) && (capabilities.isWorkerCanonical || onChain),
  });
  // Only the editor shows the About page's reader the settings: everyone else, and the About page, read them.
  const editing = !about && loginComplete && isSessionAdmin(saved, account);
  // The groups a Session Agent audience can name.
  const groups = useContextGroups({ sessionSlug, sessionConfig: saved, account, enabled: !onChain });

  const adopt = useCallback((fresh: Record<string, unknown> | null, submitted?: SetupDraft, limitsFailed = false) => {
    const base = savedRef.current;
    savedRef.current = fresh;
    setSaved(fresh);
    setDraft((prev) => rebaseSessionSettingsDraft(prev, base, fresh, submitted, limitsFailed));
  }, []);

  // The Worker's own copy is the "before" for a Worker-hosted session. A copy
  // that arrives after the page moved to another session is dropped.
  const latestRead = useRef(0);
  const mounted = useRef(false);
  const refresh = useCallback(
    async (submitted?: SetupDraft, limitsFailed = false, applied?: Record<string, unknown>) => {
      if (!capabilities.isWorkerCanonical || !workerOrigin || !mounted.current) return;
      const read = ++latestRead.current;
      const bootstrap = await fetchSessionSettingsBootstrap({ sessionSlug, workerOrigin, fetchImpl });
      if (!mounted.current || read !== latestRead.current) return;
      // Changing access can end this sign-in. Keep the acknowledged edits, never the empty shell.
      if (bootstrap.config.privateSession && savedRef.current && !savedRef.current.privateSession) {
        if (applied)
          adopt(limitsFailed ? { ...applied, limits: savedRef.current.limits } : applied, submitted, limitsFailed);
        return;
      }
      upsertWorkerCanonicalSessionBootstrap({
        slug: bootstrap.sessionSlug,
        sessionIdHex: bootstrap.sessionId,
        workerOrigin: bootstrap.workerOrigin,
        configRevision: bootstrap.configRevision,
        config: bootstrap.config,
      });
      confirmedSettings.current = bootstrap.config;
      adopt(bootstrap.config, submitted, limitsFailed);
    },
    [adopt, capabilities.isWorkerCanonical, fetchImpl, sessionSlug, workerOrigin],
  );

  useEffect(() => {
    mounted.current = true;
    const load = refresh();
    const read = latestRead.current;
    load.catch(() => {
      if (mounted.current && read === latestRead.current)
        setStatus(tr('Couldn’t load the latest settings from the Session Worker.'));
    });
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  // Unsaved edits stay: the fresh copy goes under them, as after a save.
  useEffect(() => {
    if (revision) refresh().catch(() => undefined);
  }, [refresh, revision]);

  const worker = useSessionSettingsWorker(workerOrigin, sessionSlug, fetchImpl);

  // An on-chain session's config arrives through the registry cache.
  useEffect(() => {
    if (onChain && sessionConfig && !sameJson(sessionConfig, savedRef.current)) adopt(sessionConfig);
  }, [adopt, onChain, sessionConfig]);

  const conflicts = useMemo(() => listSessionModeConflicts(draft.sessionModeProfile), [draft.sessionModeProfile]);
  const pending = useMemo(() => {
    try {
      return { save: buildSessionSettingsSave(saved, draft, { onChain }), error: '' };
    } catch (error) {
      return { save: null, error: error instanceof Error ? error.message : tr('Check the settings.') };
    }
  }, [draft, saved, onChain]);
  const facts = readRegistryFacts(saved);
  useGoogleSettingsReturn({
    account,
    enabled: !about && editable,
    ready: onChain || confirmedSettings.current === saved,
    editing,
    loginComplete,
    saving,
    scope: JSON.stringify([sessionSlug, facts.sessionId, workerOrigin, facts.registryChainId]),
    saved,
    draft,
    setDraft,
    setStatus,
  });
  const support = settingsSectionSupport({ saved, worker, onChain, workerOrigin });
  const needsContractCheck = onChain && contractsNeedChecking(saved, draft);
  const chainBlocker = !onChain
    ? ''
    : !facts.registryChainId
      ? tr('This session’s registry network is unknown, so it can’t be saved here.')
      : needsContractCheck
        ? tr('Correct the contract addresses or confirm them before saving.')
        : '';

  const canEditModels = onChain || workerMergesAi(saved);
  const updateDraft = (path: string[], value: unknown) =>
    setDraft((prev) => {
      const next = JSON.parse(JSON.stringify(prev));
      setValueAtPath(next, path, value);
      return next;
    });
  const editProfile = (mutate: Parameters<typeof editSessionSetupProfile>[1]) =>
    setDraft((prev) => ({
      ...prev,
      sessionModeProfile: editSessionSetupProfile(prev.sessionModeProfile, mutate).profile,
    }));
  // Questions a template brought in wait in the Questions section, so in the console Settings shows that section
  // from then on: after they are added it still holds the line that says so.
  const [questionsWaited, setQuestionsWaited] = useState(false);
  const questionsWaiting = readSetupQuestions(draft).length > 0;
  useEffect(() => {
    if (questionsWaiting) setQuestionsWaited(true);
  }, [questionsWaiting]);
  const section = (key: SetupSectionKey) => ({
    draft,
    onChange: updateDraft,
    mode: 'edit' as const,
    open: openSections[key],
    onToggle: () => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] })),
    conflicts,
  });

  // An on-chain session's link needs no Worker pin; the registry names its Worker.
  const linkWorker = onChain ? '' : workerOrigin;
  const sessionUrl = buildSessionWizardSessionUrl({ slug: sessionSlug, workerOrigin: linkWorker });
  // An admin edits settings in the console's Settings part: /settings sends them there once the sign-in is known.
  const consoleUrl = (part: string, worker = linkWorker, open = '') => {
    const url = new URL(buildSessionConsoleUrl(sessionSlug, saved, worker));
    url.searchParams.set('part', part);
    if (open) url.searchParams.set('open', open);
    return url.toString();
  };
  const toConsole = editing && editable && !embedded ? consoleUrl('settings') : '';
  useEffect(() => {
    if (!toConsole) return;
    window.history.replaceState({}, '', toConsole);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [toConsole]);

  // The page's limits (the AI one) merge through set-limits, so a limit
  // changed since this page loaded stays.
  const saveToWorker = async ({ patch: { limits, ...patch }, after }: SessionSettingsSave) => {
    const startedAt = latestRead.current;
    setStatus(tr('Saving…'));
    const limitsError = await saveSessionSettings({
      workerOrigin,
      sessionSlug,
      sessionIdHex: resolveWorkerCanonicalSessionIdHex(saved),
      patch,
      ...(limits ? { limits: limits as Record<string, unknown> } : {}),
      account,
      provider,
      chainId: Number(network?.id || 1) || 1,
    });
    if (!mounted.current || latestRead.current !== startedAt) return;
    if (patch.sessionModeProfile || patch.storageProfile) {
      onAccessSaved?.({ sessionModeProfile: after.sessionModeProfile, storageProfile: after.storageProfile });
    }
    if (Array.isArray(patch.resultsAdminAddresses)) onResultsAdminsSaved?.(patch.resultsAdminAddresses);
    const outcome = limitsError
      ? tr('Other settings saved. The AI limit wasn’t: {error}', { error: limitsError })
      : tr('Settings saved.');
    // On a partial save the unsaved AI limit stays as typed, ready to save again.
    const reload = refresh(draft, !!limitsError, after);
    const read = latestRead.current;
    try {
      await reload;
      if (mounted.current && read === latestRead.current) setStatus(outcome);
    } catch (error) {
      if (!mounted.current || read !== latestRead.current) return;
      // The write was acknowledged. Rebase edits made during it against the fields that actually saved.
      adopt(limitsError ? { ...after, limits: saved?.limits } : after, draft, !!limitsError);
      const reason = error instanceof Error && error.message ? error.message : tr('reload the page');
      setStatus(`${outcome} ${tr('Reloading them failed: {reason}', { reason })}`);
    }
  };

  const showStep = (step: OnChainSaveStep, state: OnChainSaveStepState, detail?: string) =>
    setSteps((prev) => prev.map((entry) => (entry.step === step ? { step, state, detail } : entry)));

  const saveOnChain = async ({ patch, after }: SessionSettingsSave) => {
    // Keep the last retry until another registry write succeeds. Use today's values for
    // unsynced fields in case one of them was edited again.
    const fields = [...new Set([...(retrySync?.fields || []), ...Object.keys(patch)])];
    setTxUrl('');
    setSteps(ON_CHAIN_SAVE_STEPS.map((step) => ({ step, state: 'waiting' })));
    setStatus(tr('Saving on chain…'));
    const result = await saveOnChainSessionSettings({
      before: saved || {},
      after,
      patch: Object.fromEntries(fields.map((key) => [key, after[key]])),
      sessionSlug,
      account,
      provider,
      workerOrigin,
      authorityMode: capabilities.authorityMode,
      onStep: showStep,
    });
    adopt(result.nextConfig, draft);
    setTxUrl(buildTxExplorerUrl(result.txHash, facts.registryChainId));
    setRetrySync(result.workerError && result.workerSync ? { sync: result.workerSync, fields } : null);
    setStatus(
      result.workerError
        ? tr('Saved on chain. The Session Worker didn’t sync: {error}', { error: result.workerError })
        : tr('Saved on chain.'),
    );
  };

  // The on-chain update stands; only the Worker's copy is sent again.
  const retryWorkerSync = async () => {
    if (!retrySync || saving) return;
    setSaving(true);
    showStep('worker', 'running');
    try {
      await syncOnChainSessionWorker(retrySync.sync);
      showStep('worker', 'done');
      setRetrySync(null);
      setStatus(tr('Saved on chain. The Session Worker is synced now.'));
    } catch (error) {
      const message = error instanceof Error ? error.message : tr('The Session Worker sync failed.');
      showStep('worker', 'failed', message);
      setStatus(tr('Saved on chain. The Session Worker still didn’t sync: {error}', { error: message }));
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    const result = pending.save;
    if (saving || !result || !Object.keys(result.patch).length || conflicts.length || chainBlocker) return;
    setSaving(true);
    try {
      await (onChain ? saveOnChain(result) : saveToWorker(result));
    } catch (error) {
      const message = error instanceof Error ? error.message : tr('Saving failed.');
      setStatus(describeWorkerModeError(message, draft.sessionModeProfile) || message);
    } finally {
      setSaving(false);
    }
  };

  const buildImportedSettingsDraft = (
    template: Record<string, unknown>,
    named: string[],
    given: SessionTemplateGiven,
  ) => {
    // A question file has no opinion on the session's name, access or other settings.
    if (isQuestionsOnlyTemplate(named)) {
      return { next: onChain ? draft : { ...draft, questions: template.questions }, keptHosting: false };
    }
    const applied = applyTemplateToSessionSettingsDraft(draft, template);
    const { keptHosting } = applied;
    const next = keepSettingsWorkerRefuses(applied.draft, draft, { ...support.participation, ...support.results });
    // An on-chain session's questions are published from its session page.
    if (onChain) next.questions = draft.questions;
    // Partial templates do not change the session's research choices.
    if (given.interviewMode?.researchEnabled === undefined) {
      next.interviewMode = {
        ...asRecord(next.interviewMode),
        researchEnabled: asRecord(draft.interviewMode).researchEnabled,
      };
    }
    if (given.interviewMode?.shareDraftChangesByDefault === undefined) {
      next.interviewMode = {
        ...asRecord(next.interviewMode),
        shareDraftChangesByDefault: asRecord(draft.interviewMode).shareDraftChangesByDefault,
      };
    }
    // Context cards and the analysis card follow a template only where this page offers the setting, and only
    // when the template names it: one made before the switch existed says nothing, so what is saved stays.
    if (worker.keepsCards && !onChain && named.includes('contextCardsEnabled')) {
      next.contextCardsEnabled = template.contextCardsEnabled === true;
    }
    if (worker.hasAnalysisCard && !onChain && named.includes('analysisCardEnabled')) {
      next.analysisCardEnabled = template.analysisCardEnabled === true;
    }
    return { next, keptHosting };
  };

  const importTemplate = (template: Record<string, unknown>, named: string[], given: SessionTemplateGiven) => {
    const { next, keptHosting } = buildImportedSettingsDraft(template, named, given);
    setDraft(next);
    if (isQuestionsOnlyTemplate(named)) {
      setStatus('');
      return;
    }
    setStatus(
      keptHosting
        ? tr('Template applied. This session keeps its own hosting and access settings.')
        : tr('Template applied. Review the changes, then save.'),
    );
  };
  const header = (
    <header className={styles.pageHeader}>
      {embedded ? null : <h1 className={styles.pageTitle}>{tr('Session settings')}</h1>}
      {editable && editing ? (
        <SessionTemplateActions
          exportBlocker={
            contextSources.loading ? (
              tr('Loading files and links…')
            ) : contextSources.error && !contextSources.signInNeeded ? (
              <>
                {contextSources.error}{' '}
                <button type="button" className={styles.button} onClick={contextSources.reload}>
                  {tr('Retry')}
                </button>
              </>
            ) : null
          }
          exportNote={contextSources.signInNeeded ? contextSources.error : ''}
          previewDraft={draft}
          previewNextDraft={(template, named, given) => buildImportedSettingsDraft(template, named, given).next}
          buildTemplate={() =>
            sessionTemplateFromDraft({
              ...draft,
              contextFiles: templateContextFiles(contextSources.sources),
            })
          }
          onImport={importTemplate}
          keptUnlessNamed={CARD_SWITCHES}
          fromLink={false}
          fileName={sessionSlug}
          linkBase={`${typeof window === 'undefined' ? '' : window.location.origin}/new`}
        />
      ) : null}
    </header>
  );

  if (toConsole) return <p className={styles.hint}>{tr('Loading…')}</p>;

  if (!editable && editing) {
    return (
      <div className={wizardStyles.groupWizard} data-testid={E2E_TESTIDS.SESSION_SETTINGS_PAGE}>
        <div className={styles.page}>
          {header}
          <p className={styles.hint} data-testid="ce-settings-unsupported">
            {tr('This session’s mode profile is missing or not supported, so its settings can’t be edited here.')}
          </p>
        </div>
      </div>
    );
  }

  // /session/<slug>/about, and Settings for anyone who isn't an admin: the settings to read.
  if (!editing) {
    return (
      <SessionAboutView
        saved={saved}
        sessionSlug={sessionSlug}
        sessionUrl={sessionUrl}
        workerOrigin={workerOrigin}
        account={account}
        loginComplete={loginComplete}
        toggleLoginModal={toggleLoginModal}
        groups={groups}
        worker={worker}
      />
    );
  }

  const changes = pending.save?.classification;
  const hasChanges = !!pending.save && Object.keys(pending.save.patch).length > 0;
  const registryChain = describeChain(facts.registryChainId);
  const stepLabel = (step: OnChainSaveStep) =>
    ({
      wallet: tr('Check the wallet: the registry admin, on {chain}', { chain: registryChain }),
      upload: tr('Upload the new metadata to Arweave'),
      registry: tr('Update the SessionRegistry on {chain}', { chain: registryChain }),
      cache: tr('Update this browser’s copy'),
      worker: tr('Sync the Session Worker'),
    })[step];

  return (
    // The page takes the colours being edited at once, over the saved ones its route shows.
    <SessionColorSchemeScope active sessionConfig={draft}>
      <SetupBoard.Provider value={embedded}>
        <div
          className={`${wizardStyles.groupWizard} ${embedded ? board.wide : ''}`}
          data-testid={E2E_TESTIDS.SESSION_SETTINGS_PAGE}
        >
          <div
            className={`${styles.page} ${styles.sessionColored} ${embedded ? board.board : ''}`}
            data-show={embedded ? show : undefined}
            data-waiting={questionsWaited ? '' : undefined}
          >
            {header}
            <div className={styles.buttonRow}>
              <a data-app-link className={styles.button} data-ce-control-appearance="raised" href={sessionUrl}>
                {tr('Open the session')}
              </a>
            </div>
            <SetupBasicsSection
              draft={draft}
              onChange={updateDraft}
              link={
                <p className={styles.hint}>
                  {trRich('Link: {url}', { url: <span className={styles.readOnlyValue}>{sessionUrl}</span> })}
                  {worker.release ? (
                    <>
                      <br />
                      {trRich('Session Worker release: {release}', {
                        release: (
                          <span className={styles.readOnlyValue} data-testid="ce-settings-worker-release">
                            {worker.release}
                          </span>
                        ),
                      })}
                    </>
                  ) : null}
                </p>
              }
            />
            <SetupContextSection
              {...section('context')}
              {...support.context}
              sources={
                <>
                  <SetupField
                    id="ce-setting-context-addition"
                    inline
                    label={tr('Who can add files')}
                    help={tr('Each file shows who added it, and admins can remove any of them. Only admins add links.')}
                  >
                    <Input
                      id="ce-setting-context-addition"
                      type="select"
                      value={draft.contextAdditionPolicy === 'admin_only' ? 'admin_only' : 'participants'}
                      data-testid="ce-setting-context-addition"
                      onChange={(event) => updateDraft(['contextAdditionPolicy'], event.target.value)}
                    >
                      <option value="participants">{tr('Anyone in the session')}</option>
                      <option value="admin_only">{tr('Admins only')}</option>
                    </Input>
                  </SetupField>
                  {worker.keepsCards && !onChain ? (
                    <SettingsContextCardsField draft={draft} onChange={updateDraft} />
                  ) : null}
                  <ContextSourcesPanel
                    sessionSlug={sessionSlug}
                    sessionConfig={saved}
                    account={account}
                    list={contextSources}
                    groups={groups}
                    showSignIn
                  />
                </>
              }
            />
            <SetupQuestionsSection
              {...section('questions')}
              // Shown alone, under the console's Content, it is open: there is nothing else to look at.
              {...(embedded && show === 'questions' ? { open: true, onToggle: undefined } : {})}
              publisher={
                <>
                  {onChain ? (
                    <p className={styles.hint}>
                      {trRich(
                        'An on-chain session’s questions are added and edited on its <link>session page</link>.',
                        {
                          link: (words) => (
                            <a data-app-link href={sessionUrl}>
                              {words}
                            </a>
                          ),
                        },
                      )}
                    </p>
                  ) : (
                    <>
                      <SetupQuestionsPublisher
                        questions={readSetupQuestions(draft)}
                        sessionConfig={saved}
                        sessionSlug={sessionSlug}
                        account={account}
                        provider={provider}
                        onPublished={(published) =>
                          setDraft((prev) => ({
                            ...prev,
                            questions: withoutPublishedQuestions(prev.questions, published),
                          }))
                        }
                      />
                      {editing && saved && embedded && capabilities.isWorkerCanonical && (
                        <PublishedQuestions
                          groups={groups}
                          key={JSON.stringify([
                            workerOrigin,
                            sessionSlug,
                            facts.sessionId,
                            account,
                            saved.sessionModeProfile,
                            saved.configRevision,
                          ])}
                          account={account}
                          providerLike={provider}
                          sessionSlug={sessionSlug}
                          sessionConfig={saved}
                        />
                      )}
                    </>
                  )}
                  {openSections.questions || (embedded && show === 'questions') ? (
                    <SettingsQuestionListFields
                      draft={draft}
                      onChange={updateDraft}
                      listsLockedReason={canEditModels ? '' : LISTS_LOCKED_REASON}
                    />
                  ) : null}
                </>
              }
            />
            <SetupGroupsSection {...section('groups')} {...support.groups} />
            <SetupParticipationSection
              {...section('participation')}
              {...support.participation}
              modelInAi={canEditModels}
            />
            <SetupResultsSection
              {...section('results')}
              {...support.results}
              editProfile={editProfile}
              names={support.namesPublic ? <SettingsNamesPublicField draft={draft} onChange={updateDraft} /> : null}
              admins={
                !onChain && workerTakesResultsAdmins(saved) ? (
                  <SettingsResultsAdminsField
                    value={Array.isArray(draft.resultsAdminAddresses) ? (draft.resultsAdminAddresses as string[]) : []}
                    onChange={(next) => updateDraft(['resultsAdminAddresses'], next)}
                  />
                ) : null
              }
            />
            <SetupAccessSection
              {...section('access')}
              {...support.policy}
              {...support.access}
              editProfile={editProfile}
              groupAccess={
                editing &&
                embedded &&
                !onChain &&
                saved &&
                postSignedRequest &&
                worker.takesGroupAccess &&
                support.groups.groupCeilingSupported ? (
                  <SettingsGroupAccess
                    key={JSON.stringify([sessionSlug, workerOrigin, facts.sessionId, account])}
                    profile={draft.sessionModeProfile}
                    editProfile={editProfile}
                    sessionSlug={sessionSlug}
                    sessionId={resolveWorkerCanonicalSessionIdHex(saved)}
                    postSignedRequest={postSignedRequest}
                  />
                ) : null
              }
              gates={
                onChain || usesSbtDefaults(draft) ? (
                  <SettingsSbtFields draft={draft} onChange={updateDraft} onChain={onChain} />
                ) : null
              }
            />
            <SetupHostingSection
              {...section('hosting')}
              {...support.policy}
              editProfile={editProfile}
              locked={
                onChain ? (
                  <SettingsChainFacts config={saved} sessionSlug={sessionSlug} workerOrigin={workerOrigin} />
                ) : (
                  <dl className={styles.hint} data-testid="ce-settings-locked">
                    <dt>{tr('Link name')}</dt>
                    <dd className={styles.readOnlyValue}>{sessionSlug}</dd>
                    <dt>{tr('Session ID')}</dt>
                    <dd className={styles.readOnlyValue}>{resolveWorkerCanonicalSessionIdHex(saved)}</dd>
                    <dt>{tr('Session Worker')}</dt>
                    <dd className={styles.readOnlyValue}>{workerOrigin}</dd>
                    <dt>{tr('Runs on')}</dt>
                    <dd className={styles.readOnlyValue}>{tr('Session Worker (fixed once published)')}</dd>
                  </dl>
                )
              }
              deployment={
                onChain ? (
                  <SettingsChainFields
                    config={saved}
                    draft={draft}
                    onChange={updateDraft}
                    needsContractCheck={needsContractCheck}
                  />
                ) : null
              }
            />
            <SettingsAiSection
              draft={draft}
              onChange={updateDraft}
              open={openSections.ai}
              onToggle={() => setOpenSections((prev) => ({ ...prev, ai: !prev.ai }))}
              lockedReason={canEditModels ? '' : AI_LOCKED_REASON}
              {...support.ai}
              gptLive11Supported={support.participation.gptLive11Supported}
              workerHosted={!onChain}
              groupAgents={!onChain && !!saved?.groupAgents}
              analysisCard={
                support.analysisCard ? (
                  <AnalysisCardChoice id="ce-settings-analysis-card" draft={draft} onChange={updateDraft} />
                ) : null
              }
              sessionAgent={
                onChain ? null : support.sessionAgent ? (
                  <SetupSessionAgent
                    value={draft.sessionAgent}
                    onChange={(next) => updateDraft(['sessionAgent'], next)}
                    groups={groups}
                    sbtChainId={usesSbtDefaults(draft) ? Number(saved?.networkChainId) || 0 : 0}
                    recordChatsSupported={worker.agentOptions.recordChats}
                    anyoneCanAskSupported={worker.agentOptions.anyoneCanAsk}
                    answeredOnlySupported={worker.agentOptions.answeredOnly}
                  />
                ) : (
                  <p className={styles.hint} data-testid="ce-settings-session-agent-locked">
                    {SESSION_AGENT_LOCKED_REASON}
                  </p>
                )
              }
              keys={
                <p className={styles.hint}>
                  {trRich('API keys live on the Session Worker. Change them in <link>Admin</link>.', {
                    link: (words) => (
                      <a data-app-link href={consoleUrl('hosting', workerOrigin, 'workerSecrets')}>
                        {words}
                      </a>
                    ),
                  })}
                </p>
              }
            />
            <SettingsAgentsSection draft={draft} onChange={updateDraft} {...support.agents} />
            {capabilities.isWorkerCanonical && worker.takesFeedback ? (
              <SettingsFeedbackPanel
                admin={{
                  workerOrigin,
                  sessionSlug,
                  sessionConfig: saved,
                  sessionIdHex: resolveWorkerCanonicalSessionIdHex(saved),
                  account,
                  provider,
                  chainId: Number(network?.id || 1) || 1,
                  ...(fetchImpl ? { fetchImpl } : {}),
                }}
              >
                <SettingsFeedbackField draft={draft} onChange={updateDraft} />
              </SettingsFeedbackPanel>
            ) : null}
            <section
              className={styles.section}
              aria-labelledby="ce-settings-save-title"
              data-testid="ce-settings-save"
              data-idle={
                !hasChanges && !pending.error && !saving && !status && !conflicts.length && !retrySync ? '' : undefined
              }
            >
              <h2 id="ce-settings-save-title" className={styles.sectionTitle}>
                {tr('Save')}
              </h2>
              {pending.error ? <p className={styles.errorText}>{pending.error}</p> : null}
              {conflicts.length ? (
                <p className={styles.conflict}>{tr('Resolve the conflicts above before saving.')}</p>
              ) : null}
              {chainBlocker ? <p className={styles.conflict}>{chainBlocker}</p> : null}
              {hasChanges && changes ? (
                <>
                  <ChangeList
                    title={tr('Keeps everyone signed in')}
                    paths={changes.content}
                    testId={E2E_TESTIDS.SESSION_SETTINGS_CONTENT_CHANGES}
                  />
                  <ChangeList
                    title={tr('Signs participants out: they sign in again')}
                    paths={changes.authority}
                    testId={E2E_TESTIDS.SESSION_SETTINGS_AUTHORITY_CHANGES}
                  />
                </>
              ) : (
                <p className={styles.hint}>{tr('No changes yet.')}</p>
              )}
              {onChain ? (
                <p className={styles.hint} data-testid="ce-settings-chain-needs">
                  {tr(
                    'Saving uploads new metadata to Arweave, then asks the registry admin’s wallet to sign a transaction on {chain}.',
                    { chain: registryChain },
                  )}
                </p>
              ) : null}
              <div className={styles.buttonRow}>
                <button
                  type="button"
                  className={`${styles.button} ${styles.primaryButton}`}
                  disabled={!hasChanges || conflicts.length > 0 || !!chainBlocker || saving}
                  data-testid={E2E_TESTIDS.SESSION_SETTINGS_SAVE}
                  onClick={() => void save()}
                >
                  {saving
                    ? tr('Saving…')
                    : changes?.signsParticipantsOut
                      ? tr('Save and sign participants out')
                      : tr('Save')}
                </button>
                {retrySync ? (
                  <button
                    type="button"
                    className={styles.button}
                    disabled={saving}
                    data-testid="ce-settings-retry-sync"
                    onClick={() => void retryWorkerSync()}
                  >
                    {tr('Retry the Worker sync')}
                  </button>
                ) : null}
              </div>
              {steps.length ? (
                <ol className={styles.hint} data-testid="ce-settings-chain-steps">
                  {steps.map(({ step, state, detail }) => (
                    <li key={step} data-state={state}>
                      {tr('{step}: {state}', { step: stepLabel(step), state: STATE_LABELS[state] })}
                      {step === 'registry' && state === 'running' ? ` ${tr('Confirm in your wallet.')}` : ''}
                      {detail ? ` ${detail}` : ''}
                    </li>
                  ))}
                </ol>
              ) : null}
              {status ? (
                <p className={styles.statusText} role="status" data-testid={E2E_TESTIDS.SESSION_SETTINGS_STATUS}>
                  {status}
                  {txUrl ? (
                    <>
                      {' '}
                      <a href={txUrl} target="_blank" rel="noreferrer" data-testid="ce-settings-chain-tx">
                        {tr('View the transaction')}
                      </a>
                    </>
                  ) : null}
                </p>
              ) : null}
            </section>
          </div>
        </div>
      </SetupBoard.Provider>
    </SessionColorSchemeScope>
  );
};

export default SessionSettingsPage;
