import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Input } from 'reactstrap';

import wizardStyles from '../SessionWizard.module.scss';
import styles from '../setup/SessionSetup.module.scss';
import ContextSourcesPanel from '../setup/ContextSourcesPanel';
import SetupSessionAgent from '../setup/SetupSessionAgent';
import { useContextGroups } from '../../../utilities/docLibrary/useContextGroups';
import { useSessionContextSources } from '../../../utilities/docLibrary/useSessionContextSources';
import { templateContextFiles } from '../../../utilities/docLibrary/contextSources';
import { SessionTemplateActions, SetupQuestionsPublisher } from '../setup/SessionTemplateTools';
import { sessionTemplateFromDraft } from '@ce-shared/sessionTemplate.mjs';
import {
  SetupBasicsSection,
  SetupContextSection,
  sessionLinksReadChars,
  SetupGroupsSection,
  SetupParticipationSection,
  SetupQuestionsSection,
  readSetupQuestions,
  withoutPublishedQuestions,
} from '../setup/SetupContentSections';
import { SetupAccessSection, SetupHostingSection, SetupResultsSection } from '../setup/SetupPolicySections';
import { SetupField, type SetupSectionKey } from '../setup/SetupPrimitives';
import { editSessionSetupProfile } from '../setup/sessionSetupProfile';
import type { SetupDraft } from '../setup/setupSectionTypes';
import {
  buildGroupRecorderLink,
  buildSessionWizardAdminUrl,
  buildSessionWizardSessionUrl,
} from '../sessionWizardUrlSupport';
import { canonicalizeSessionWizardJson } from '../sessionWizardCanonicalJson';
import { setValueAtPath } from '../sessionWizardGateUtils';
import { buildTxExplorerUrl } from '../../Admin/adminPageHelpers';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { notify } from '../../../utilities/ui/notify.js';
import { copyText } from '../../../utilities/ui/copyText';
import { toStr } from '../../../utilities/shared/primitives.js';
import { resolveSessionCapabilityProjection } from '../../../utilities/session/sessionCapabilityProjection';
import {
  fetchWorkerCanonicalSessionBootstrap,
  resolveWorkerCanonicalSessionIdHex,
} from '../../../utilities/session/sessionWorkerDiscovery';
import { upsertWorkerCanonicalSessionBootstrap } from '../../../utilities/session/sessionWorkerConfigCache';
import { describeWorkerModeError, listSessionModeConflicts } from '../../../utilities/session/sessionModeRuleMessages';
import {
  readWorkerCountsAiLimit,
  readWorkerRunsWorkersAi,
  readWorkerHasAnalysisCard,
  readWorkerSessionAgentOptions,
  readWorkerKeepsDraftText,
  readWorkerTakesDataNote,
  readWorkerTakesVoiceContext,
  readWorkerTakesQuestionOrder,
  readWorkerTakesGptLive11,
  readWorkerReleaseLabel,
  readWorkerKeepsContextCards,
  readWorkerShowsPublicNames,
  readWorkerReadsSessionLinks,
  readWorkerHasAgentSignIn,
  readWorkerTakesManualInput,
  readWorkerTakesFeedback,
} from '../../../domains/worker/workerRelease';
import { workerOffersGroupJoinChoices } from '@ce-shared/workerGroupJoin.mjs';
import {
  applyTemplateToSessionSettingsDraft,
  buildSessionSettingsDraft,
  buildSessionSettingsSave,
  describeSessionSettingsPath,
  rebaseSessionSettingsDraft,
  usesSbtDefaults,
  workerMergesAi,
  workerAnswersSessionAgent,
  workerShowsMemberResults,
  workerTakesResultsAdmins,
  type SessionSettingsSave,
} from './sessionSettingsEdits';
import { contractsNeedChecking, describeChain, readRegistryFacts } from './sessionSettingsChain';
import {
  ON_CHAIN_SAVE_STEPS,
  saveOnChainSessionSettings,
  saveSessionSettings,
  syncOnChainSessionWorker,
  type OnChainSaveStep,
  type OnChainSaveStepState,
  type OnChainWorkerSync,
} from './sessionSettingsSave';
import { SettingsAiSection } from './SettingsAiSection';
import { SettingsChainFacts, SettingsChainFields } from './SettingsChainFields';
import SettingsFeedbackPanel from './SettingsFeedbackPanel';
import {
  SettingsContextCardsField,
  SettingsFeedbackField,
  SettingsNamesPublicField,
  SettingsAgentParticipationField,
  SettingsAgentSignInLinksField,
  SettingsManualInputField,
  SettingsQuestionListFields,
  SettingsSbtFields,
} from './SettingsListFields';
import { AnalysisCardChoice } from '../setup/SetupAiSection';
import SettingsResultsAdminsField from './SettingsResultsAdminsField';
import SessionColorSchemeScope from '../../MainSite/SessionColorSchemeScope';
import { tr } from '../../../utilities/i18n/translate';
import { trRich } from '../../../utilities/i18n/translateRich';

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
const lower = (value: unknown) => toStr(value).trim().toLowerCase();
const sameJson = (left: unknown, right: unknown) =>
  JSON.stringify(canonicalizeSessionWizardJson(left ?? null)) ===
  JSON.stringify(canonicalizeSessionWizardJson(right ?? null));

/** An on-chain session's admin is the registry's; a Worker-hosted session lists its own. */
export const isSessionAdmin = (config: unknown, account: unknown): boolean => {
  const source = config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  const admins = resolveSessionCapabilityProjection(source).isRegistryCanonical
    ? [readRegistryFacts(source).adminAddress]
    : [source.adminAddress, ...(Array.isArray(source.adminAddresses) ? source.adminAddresses : [])];
  return !!lower(account) && admins.map(lower).filter(Boolean).includes(lower(account));
};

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
}: SessionSettingsPageProps): React.ReactElement => {
  const capabilities = resolveSessionCapabilityProjection(sessionConfig);
  const onChain = capabilities.isRegistryCanonical;
  const workerOrigin = toStr(workerOriginProp || sessionConfig?.corsWorkerUrl).trim();
  const [saved, setSaved] = useState<Record<string, unknown> | null>(sessionConfig);
  const savedRef = useRef(saved);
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
    async (submitted?: SetupDraft, limitsFailed = false) => {
      if (!capabilities.isWorkerCanonical || !workerOrigin || !mounted.current) return;
      const read = ++latestRead.current;
      const bootstrap = await fetchWorkerCanonicalSessionBootstrap({
        sessionSlug,
        workerQueryValue: workerOrigin,
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      if (!mounted.current || read !== latestRead.current) return;
      upsertWorkerCanonicalSessionBootstrap({
        slug: bootstrap.sessionSlug,
        sessionIdHex: bootstrap.sessionId,
        workerOrigin: bootstrap.workerOrigin,
        configRevision: bootstrap.configRevision,
        config: bootstrap.config,
      });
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

  // Which release the Session Worker runs; Workers before 0.9.3 don't say.
  const [workerRelease, setWorkerRelease] = useState('');
  // Whether it keeps AI draft text for admins; null while unknown, which leaves the setting as it is.
  const [workerKeepsDraftText, setWorkerKeepsDraftText] = useState<boolean | null>(null);
  // Whether it takes feedback about the app; an older one shows no Feedback section here or button on the session page.
  const [workerTakesFeedback, setWorkerTakesFeedback] = useState(false);
  const [workerHasAgentSwitch, setWorkerHasAgentSwitch] = useState(false);
  // Whether it takes answers admins enter from elsewhere; an older one would refuse the setting, so it isn't offered there.
  const [workerTakesManualInput, setWorkerTakesManualInput] = useState(false);
  // Whether it keeps context cards; an older one would refuse the setting, so it isn't offered there.
  const [workerKeepsCards, setWorkerKeepsCards] = useState(false);
  // Whether it can show names to people signed out; an older one would refuse the setting, so it isn't offered there.
  const [workerShowsPublicNames, setWorkerShowsPublicNames] = useState(false);
  // Whether it reads the session's context links for its AI by itself; an older one reads only what is added.
  const [workerReadsLinks, setWorkerReadsLinks] = useState(false);
  // Whether it counts a separate AI daily limit; an older one would store the field and ignore it.
  const [workerCountsAiLimit, setWorkerCountsAiLimit] = useState(false);
  const [workerRunsWorkersAi, setWorkerRunsWorkersAi] = useState(false);
  // Whether it has the analysis card; an older one would refuse the setting, so it isn't offered there.
  const [workerHasAnalysisCard, setWorkerHasAnalysisCard] = useState(false);
  // Whether it accepts the note on where research data goes; an older one would refuse the whole save.
  // On-chain sessions save to the registry, which takes it.
  const [workerTakesDataNote, setWorkerTakesDataNote] = useState(false);
  // Whether it takes the voice interview's context setting; an older one would refuse the whole save.
  // Null while unknown.
  const [workerTakesVoiceContext, setWorkerTakesVoiceContext] = useState<boolean | null>(null);
  // Whether it takes the interview's question order setting; an older one would refuse the whole save.
  // Null while unknown.
  const [workerTakesQuestionOrder, setWorkerTakesQuestionOrder] = useState<boolean | null>(null);
  // Whether it takes gpt-live-1.1 for interviews; an older one would refuse the whole save, so it isn't listed there.
  // Null while unknown.
  const [workerTakesGptLive11, setWorkerTakesGptLive11] = useState<boolean | null>(null);
  // Which Session Agent options it accepts; an older one would refuse the whole save, so they aren't offered there.
  const [workerAgentOptions, setWorkerAgentOptions] = useState({
    recordChats: false,
    anyoneCanAsk: false,
    answeredOnly: false,
  });
  useEffect(() => {
    let stale = false;
    setWorkerRelease('');
    setWorkerKeepsDraftText(null);
    setWorkerTakesFeedback(false);
    setWorkerHasAgentSwitch(false);
    setWorkerTakesManualInput(false);
    setWorkerKeepsCards(false);
    setWorkerShowsPublicNames(false);
    setWorkerReadsLinks(false);
    setWorkerCountsAiLimit(false);
    setWorkerRunsWorkersAi(false);
    setWorkerHasAnalysisCard(false);
    setWorkerTakesDataNote(false);
    setWorkerTakesVoiceContext(null);
    setWorkerTakesQuestionOrder(null);
    setWorkerTakesGptLive11(null);
    setWorkerAgentOptions({ recordChats: false, anyoneCanAsk: false, answeredOnly: false });
    void readWorkerReleaseLabel(workerOrigin, sessionSlug, fetchImpl).then((release) => {
      if (!stale) setWorkerRelease(release);
    });
    void readWorkerKeepsDraftText(workerOrigin, sessionSlug, fetchImpl).then((keeps) => {
      if (!stale) setWorkerKeepsDraftText(keeps);
    });
    void readWorkerTakesFeedback(workerOrigin, sessionSlug, fetchImpl).then((takes) => {
      if (!stale) setWorkerTakesFeedback(takes);
    });
    void readWorkerKeepsContextCards(workerOrigin, sessionSlug, fetchImpl).then((keeps) => {
      if (!stale) setWorkerKeepsCards(keeps);
    });
    void readWorkerShowsPublicNames(workerOrigin, sessionSlug, fetchImpl).then((shows) => {
      if (!stale) setWorkerShowsPublicNames(shows);
    });
    void readWorkerReadsSessionLinks(workerOrigin, sessionSlug, fetchImpl).then((reads) => {
      if (!stale) setWorkerReadsLinks(reads);
    });
    void readWorkerHasAgentSignIn(workerOrigin, sessionSlug, fetchImpl).then((has) => {
      if (!stale) setWorkerHasAgentSwitch(has);
    });
    void readWorkerTakesManualInput(workerOrigin, sessionSlug, fetchImpl).then((takes) => {
      if (!stale) setWorkerTakesManualInput(takes);
    });
    void readWorkerCountsAiLimit(workerOrigin, sessionSlug, fetchImpl).then((counts) => {
      if (!stale) setWorkerCountsAiLimit(counts);
    });
    void readWorkerRunsWorkersAi(workerOrigin, sessionSlug, fetchImpl).then((runs) => {
      if (!stale) setWorkerRunsWorkersAi(runs);
    });
    void readWorkerHasAnalysisCard(workerOrigin, sessionSlug, fetchImpl).then((has) => {
      if (!stale) setWorkerHasAnalysisCard(has);
    });
    void readWorkerTakesDataNote(workerOrigin, sessionSlug, fetchImpl).then((takes) => {
      if (!stale) setWorkerTakesDataNote(takes);
    });
    void readWorkerTakesVoiceContext(workerOrigin, sessionSlug, fetchImpl).then((takes) => {
      if (!stale) setWorkerTakesVoiceContext(takes);
    });
    void readWorkerTakesQuestionOrder(workerOrigin, sessionSlug, fetchImpl).then((takes) => {
      if (!stale) setWorkerTakesQuestionOrder(takes);
    });
    void readWorkerTakesGptLive11(workerOrigin, sessionSlug, fetchImpl).then((takes) => {
      if (!stale) setWorkerTakesGptLive11(takes);
    });
    void readWorkerSessionAgentOptions(workerOrigin, sessionSlug, fetchImpl).then((options) => {
      if (!stale) setWorkerAgentOptions(options);
    });
    return () => {
      stale = true;
    };
  }, [fetchImpl, sessionSlug, workerOrigin]);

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
  const needsContractCheck = onChain && contractsNeedChecking(saved, draft);
  const chainBlocker = !onChain
    ? ''
    : !facts.registryChainId
      ? tr('This session’s registry network is unknown, so it can’t be saved here.')
      : needsContractCheck
        ? tr('Correct the contract addresses or confirm them before saving.')
        : '';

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
  const groupRecorderLink = buildGroupRecorderLink(sessionUrl);
  const copyGroupRecorderLink = async () => {
    if (await copyText(groupRecorderLink)) {
      notify.success(tr('Copied to clipboard'));
      setStatus(tr('Group recorder link copied.'));
    } else setStatus(tr("Copying isn't allowed here. Copy the link yourself: {link}", { link: groupRecorderLink }));
  };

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
    const outcome = limitsError
      ? tr('Other settings saved. The AI limit wasn’t: {error}', { error: limitsError })
      : tr('Settings saved.');
    // On a partial save the unsaved AI limit stays as typed, ready to save again.
    const reload = refresh(draft, !!limitsError);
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

  const buildImportedSettingsDraft = (template: Record<string, unknown>, named: string[] = []) => {
    const { draft: next, keptHosting } = applyTemplateToSessionSettingsDraft(draft, template);
    // An on-chain session's questions are published from its session page.
    if (onChain) next.questions = draft.questions;
    // Context cards and the analysis card follow a template only where this page offers the setting, and only
    // when the template names it: one made before the switch existed says nothing, so what is saved stays.
    if (workerKeepsCards && !onChain && named.includes('contextCardsEnabled')) {
      next.contextCardsEnabled = template.contextCardsEnabled === true;
    }
    if (workerHasAnalysisCard && !onChain && named.includes('analysisCardEnabled')) {
      next.analysisCardEnabled = template.analysisCardEnabled === true;
    }
    return { next, keptHosting };
  };

  const importTemplate = (template: Record<string, unknown>, named: string[] = []) => {
    const { next, keptHosting } = buildImportedSettingsDraft(template, named);
    setDraft(next);
    setStatus(
      keptHosting
        ? tr('Template applied. Its hosting differs from this session’s, which is fixed, so the session keeps its own.')
        : tr('Template applied. Review the changes, then save.'),
    );
  };
  const editable = capabilities.isWorkerCanonical || onChain;
  const header = (
    <header className={styles.pageHeader}>
      <h1 className={styles.pageTitle}>{tr('Session settings')}</h1>
      {editable && isSessionAdmin(saved, account) ? (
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
          previewNextDraft={(template, named) => buildImportedSettingsDraft(template, named).next}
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

  if (!editable) {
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

  if (!isSessionAdmin(saved, account)) {
    const signedIn = loginComplete && !!account;
    const address = onChain ? facts.adminAddress : '';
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
      <div className={wizardStyles.groupWizard} data-testid={E2E_TESTIDS.SESSION_SETTINGS_PAGE}>
        <div className={styles.page}>
          {header}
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
        </div>
      </div>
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
      <div className={wizardStyles.groupWizard} data-testid={E2E_TESTIDS.SESSION_SETTINGS_PAGE}>
        <div className={`${styles.page} ${styles.sessionColored}`}>
          {header}
          <div className={styles.buttonRow}>
            <a data-app-link className={styles.button} data-ce-control-appearance="raised" href={sessionUrl}>
              {tr('Open the session')}
            </a>
            <button
              type="button"
              className={styles.button}
              data-testid={E2E_TESTIDS.SESSION_SETTINGS_GROUP_RECORDER_LINK}
              onClick={() => void copyGroupRecorderLink()}
            >
              {tr('Copy group recorder link')}
            </button>
          </div>
          <SetupBasicsSection
            draft={draft}
            onChange={updateDraft}
            link={
              <p className={styles.hint}>
                {trRich('Link: {url}', { url: <span className={styles.readOnlyValue}>{sessionUrl}</span> })}
                {workerRelease ? (
                  <>
                    <br />
                    {trRich('Session Worker release: {release}', {
                      release: (
                        <span className={styles.readOnlyValue} data-testid="ce-settings-worker-release">
                          {workerRelease}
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
            linksReadChars={workerReadsLinks && !onChain ? sessionLinksReadChars(saved) : 0}
            linkReadingSettingSeen={!!saved && Object.hasOwn(saved, 'sessionLinkReading')}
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
                {workerKeepsCards && !onChain ? (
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
            publisher={
              <>
                {onChain ? (
                  <p className={styles.hint}>
                    {trRich('An on-chain session’s questions are added and edited on its <link>session page</link>.', {
                      link: (words) => (
                        <a data-app-link href={sessionUrl}>
                          {words}
                        </a>
                      ),
                    })}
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
                    <p className={styles.hint}>
                      {trRich('Questions already in the session are edited on the <link>session page</link>.', {
                        link: (words) => (
                          <a data-app-link href={sessionUrl}>
                            {words}
                          </a>
                        ),
                      })}
                    </p>
                  </>
                )}
                {openSections.questions ? (
                  <SettingsQuestionListFields
                    draft={draft}
                    onChange={updateDraft}
                    listsLockedReason={onChain || workerMergesAi(saved) ? '' : LISTS_LOCKED_REASON}
                  />
                ) : null}
              </>
            }
          />
          <SetupGroupsSection
            {...section('groups')}
            workerHosted={!onChain}
            groupCeilingSupported={workerOffersGroupJoinChoices(saved)}
          />
          <SetupParticipationSection
            {...section('participation')}
            workerHosted={!onChain}
            draftTextSupported={workerKeepsDraftText !== false}
            dataNoteSupported={onChain || workerTakesDataNote}
            // An on-chain session also sends its settings to its Worker, if it has one, which must take the key.
            voiceContextSupported={onChain && !workerOrigin ? true : workerTakesVoiceContext}
            questionOrderSupported={onChain && !workerOrigin ? true : workerTakesQuestionOrder}
            gptLive11Supported={onChain ? null : workerTakesGptLive11}
          />
          <SetupResultsSection
            {...section('results')}
            editProfile={editProfile}
            registryChainId={facts.registryChainId || null}
            memberResultsSupported={workerShowsMemberResults(saved)}
            names={
              workerShowsPublicNames && !onChain ? (
                <SettingsNamesPublicField draft={draft} onChange={updateDraft} />
              ) : null
            }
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
            editProfile={editProfile}
            registryChainId={facts.registryChainId || null}
            gates={
              onChain || usesSbtDefaults(draft) ? (
                <SettingsSbtFields draft={draft} onChange={updateDraft} onChain={onChain} />
              ) : null
            }
          />
          <SetupHostingSection
            {...section('hosting')}
            editProfile={editProfile}
            registryChainId={facts.registryChainId || null}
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
            lockedReason={onChain || workerMergesAi(saved) ? '' : AI_LOCKED_REASON}
            dailyLimit={!onChain && workerCountsAiLimit}
            workerHosted={!onChain}
            workersAi={!onChain && workerRunsWorkersAi}
            analysisCard={
              !onChain && workerHasAnalysisCard ? (
                <AnalysisCardChoice id="ce-settings-analysis-card" draft={draft} onChange={updateDraft} />
              ) : null
            }
            sessionAgent={
              onChain ? null : workerAnswersSessionAgent(saved) ? (
                <SetupSessionAgent
                  value={draft.sessionAgent}
                  onChange={(next) => updateDraft(['sessionAgent'], next)}
                  groups={groups}
                  sbtChainId={usesSbtDefaults(draft) ? Number(saved?.networkChainId) || 0 : 0}
                  recordChatsSupported={workerAgentOptions.recordChats}
                  anyoneCanAskSupported={workerAgentOptions.anyoneCanAsk}
                  answeredOnlySupported={workerAgentOptions.answeredOnly}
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
                    <a data-app-link href={buildSessionWizardAdminUrl({ sessionSlug, workerOrigin })}>
                      {words}
                    </a>
                  ),
                })}
              </p>
            }
          />
          {capabilities.isWorkerCanonical && (workerHasAgentSwitch || workerTakesManualInput) ? (
            <section
              className={styles.section}
              aria-labelledby="ce-settings-agents-title"
              data-testid="ce-settings-agents"
            >
              <h2 id="ce-settings-agents-title" className={styles.sectionTitle}>
                {tr('AI agents')}
              </h2>
              {workerHasAgentSwitch ? <SettingsAgentParticipationField draft={draft} onChange={updateDraft} /> : null}
              {workerHasAgentSwitch && draft.agentParticipationEnabled !== false ? (
                <SettingsAgentSignInLinksField draft={draft} onChange={updateDraft} />
              ) : null}
              {workerTakesManualInput ? <SettingsManualInputField draft={draft} onChange={updateDraft} /> : null}
            </section>
          ) : null}
          {capabilities.isWorkerCanonical && workerTakesFeedback ? (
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
          <section className={styles.section} aria-labelledby="ce-settings-save-title" data-testid="ce-settings-save">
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
    </SessionColorSchemeScope>
  );
};

export default SessionSettingsPage;
