import AdminInterviewOpening, { interviewOpeningRefreshable } from './AdminInterviewOpening';
/** @file AdminPage.tsx */
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Label, FormGroup } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCaretDown,
  faCaretUp,
  faClipboard,
  faExternalLinkAlt,
  faPen,
  faQuestionCircle,
  faSync,
} from '@fortawesome/free-solid-svg-icons';
import { ethers } from 'ethers';
import styles from './AdminPage.module.scss';
import { USE_ONCHAIN_SESSION_REGISTRY } from '../../variables/appConfig.js';
import { cryptoUtils } from '../../utilities/crypto/cryptography.js';
import { encryptedFieldsUtils } from '../../utilities/crypto/encryptedFields.js';
import { normalizeOriginList } from '../../utilities/urlUtils.js';
import { rpcProvidersChainReadsPort } from '../../domains/chain/rpcProvidersChainReadsPort';
import { adminWorkerPorts } from '../../domains/worker/adminWorkerPorts.js';
import { adminArweavePort } from '../../domains/storage/adminArweavePorts.js';
import {
  adminSessionRegistryPorts,
  type AdminSessionRegistryEntry,
} from '../../domains/sessions/registry/sessionRegistryAdminPorts.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import {
  buildSbtAccessControlConditions,
  getGlobalLitHooks,
  resolveLitChain,
} from '../../utilities/crypto/litProtocol.js';
import {
  getCachedSessionWorkerConfig,
  upsertCachedSessionWorkerConfig,
} from '../../utilities/session/sessionWorkerConfigCache.js';
import { getUsableSessionWorkerUrl } from '../../utilities/session/sessionWorkerAvailability.js';
import { buildSponsoredFlagFields as buildSponsoredSessionFlagFields } from '../../utilities/session/sponsoredFlags.js';
import { toStr } from '../../utilities/shared/primitives.js';
import SBTSelector from '../SBTs/SBTSelector';
import { JsonPanel } from '../Shared/Json/JsonControls';
import CETooltip from '../Shared/CETooltip';
import SessionJoinPanel from '../Sessions/SessionJoinPanel';
import { workerTakesResultsAdmins } from '../Sessions/settings/sessionSettingsEdits';
import AdminPageSessionMetadataSummary from './AdminPageSessionMetadataSummary';
import AdminConsoleTabs, { readConsoleOpen, readConsolePart, type ConsolePart } from './AdminConsoleTabs';
import AdminAdminsPanel, { adminRolePatch, type AdminRoleChoice } from './AdminAdminsPanel';
import AdminFoldRow from './AdminFoldRow';
import AdminOverview from './AdminOverview';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import { fetchSessionSettingsBootstrap } from '../Sessions/settings/sessionSettingsSave';
import { useWorkerRelease } from './useWorkerRelease';
import layout from './AdminConsole.module.scss';
import AdminPageTestsPanel from './AdminPageTestsPanel';
import AdminPageWorkerSecretsPanel from './AdminPageWorkerSecretsPanel';
import AdminLitAuthorityControls from './AdminLitAuthorityControls';
import AdminAgentSessionWrappedPanel from './AdminAgentSessionWrappedPanel';
import { resolveAdminAgentSessionWrappedWorkerOrigin } from './adminAgentSessionWrapped';
import AdminWorkerGroupsPanel from './AdminWorkerGroupsPanel';
import AdminStorageVisibilityPanel from './AdminStorageVisibilityPanel';
import AdminWorkerCapabilities from './AdminWorkerCapabilities';
import AdminSessionDiagnostics from './AdminSessionDiagnostics';
import AdminSessionBackupPanel from './AdminSessionBackupPanel';
import AdminSessionAgentExportPanel from './AdminSessionAgentExportPanel';
import AdminSessionAgentChatsPanel from './AdminSessionAgentChatsPanel';
import AdminDraftTextPanel from './AdminDraftTextPanel';
import { resolveAdminCapabilityRoute, resolveAdminSessionRecoveryMessage } from './adminPageCapabilityRoutingHelpers';
import { createLogger } from '../../utilities/logging';
import { notify } from '../../utilities/ui/notify.js';
import { copyText, selectText } from '../../utilities/ui/copyText';
import {
  buildTxExplorerUrl,
  countSessionsForChain,
  getChainName,
  getErrorMessage,
  normalizeSlug,
  normalizeWorkerUrl,
  parseChainIdInput,
  resolveAdminAiTestModel,
  resolveAdminCapabilities,
} from './adminPageHelpers';
import {
  addSessionConfigHint,
  buildHealthAuthMismatchState,
  shouldSeedWorkerConfigFromError,
} from './adminPageWorkerErrorHelpers';
import {
  normalizeAdminWorkerFetchError,
  postSignedAdminWorkerRequest,
  type AdminSignedWorkerRequestArgs,
} from './adminPageSignedWorkerRequest';
import {
  buildUserPageUrl,
  formatAllowOriginsDraft,
  formatPreviewValue,
  parseAllowOriginsDraft,
} from './adminPageDraftFormattingHelpers';
import {
  areAdminEncryptedEntriesEquivalent,
  buildAdminPageSessionIdentityKey,
  buildSessionUrl,
  collectEncryptedEntries,
  getAdminSessionDisplayUrl,
  shortAddress,
} from './adminPageSessionDisplayHelpers';
import {
  buildAdminSecretPresenceTargetKey,
  normalizeAdminSecretPresence,
  normalizeAdminSecretPresencePatch,
} from './adminPageSecretCardHelpers';
import { useAdminAgentSessionWrappedConfigUpdate } from './useAdminAgentSessionWrappedConfigUpdate';
import type { AdminTestResults } from './adminPageTestResultHelpers';
import { renderAdminTestResult } from './adminPageTestResultHelpers';
import {
  dedupeSbtSelections,
  normalizeGateMode,
  resolveDefaultGateFromConfig,
} from './adminPageSbtGateSelectionHelpers';
import {
  buildWorkerUrlResolutionDisplay,
  buildWorkerSessionConfigPayload,
  getSessionReadRpcConfig,
} from './adminPageWorkerSessionConfigHelpers';
import {
  buildAdminArweaveBalanceResource,
  buildAdminArweaveEmptyResource,
  buildAdminArweaveErrorResource,
  buildAdminArweaveInvalidResource,
  buildAdminArweaveLoadingResource,
  buildAdminFaucetBalanceResource,
  buildAdminFaucetEmptyResource,
  buildAdminFaucetErrorResource,
  buildAdminFaucetInvalidResource,
  buildAdminFaucetLoadingResource,
  buildAdminFaucetRpcUnavailableResource,
  buildAdminLitErrorResource,
  buildAdminLitLoadingResource,
  buildAdminLitNotConfiguredResource,
  buildAdminLitStatusNotLoadedResource,
  buildAdminLitStatusResource,
  buildAdminLitUnavailableResource,
  getAdminLitResourceLabel,
} from './adminPageResourceDisplayHelpers';
import {
  asAdminSessionConfig,
  type AdminDecryptedFieldMap,
  type AdminOpenSecretCards,
  type AdminPageProps,
  type AdminSecretKeySet,
  type AdminSecrets,
  type AdminSessionConfigLike,
} from './adminPageRuntimeTypes';
import { tr, trPlural } from '../../utilities/i18n/translate';

const log = createLogger('general');

// The Settings part loads the settings page's code only when it opens.
const SessionSettingsPage = React.lazy(() => import('../Sessions/settings/SessionSettingsPage'));

export const __adminPageTestUtils = {
  buildWorkerSessionConfigPayload,
  buildHealthAuthMismatchState,
  getAdminSessionDisplayUrl,
  getSessionReadRpcConfig,
};

const AdminPageRuntime = ({
  account,
  provider,
  network,
  toggleLoginModal,
  loginComplete,
  ensureLightSbtUniverse,
  initialSessionId,
  initialRegistryChainId,
  pinWorkerSession = false,
  initialSessionConfig,
}: AdminPageProps) => {
  const initialWorkerCanonicalConfigRef = useRef<AdminSessionConfigLike | null>(null);
  if (!initialWorkerCanonicalConfigRef.current) {
    const candidate = asAdminSessionConfig(initialSessionConfig);
    const candidateCapabilities = resolveAdminCapabilityRoute(candidate).sessionCapabilities;
    if (
      candidateCapabilities.profileValid &&
      candidateCapabilities.isWorkerCanonical &&
      normalizeSlug(candidate.slug)
    ) {
      initialWorkerCanonicalConfigRef.current = candidate;
    }
  }
  const mergeInitialWorkerCanonicalSession = useCallback(
    (entries: AdminSessionRegistryEntry[] = []) => {
      const initialConfig = initialWorkerCanonicalConfigRef.current;
      const initialSlug = normalizeSlug(initialConfig?.slug);
      if (!initialConfig || !initialSlug) return pinWorkerSession ? [] : entries;
      const verified: AdminSessionRegistryEntry = [initialSlug, initialConfig];
      return pinWorkerSession ? [verified] : [verified, ...entries.filter(([slug]) => slug !== initialSlug)];
    },
    [pinWorkerSession],
  );
  const [sessions, setSessions] = useState<AdminSessionRegistryEntry[]>(() => mergeInitialWorkerCanonicalSession([]));
  const [selectedSlug, setSelectedSlug] = useState('');
  const [ignoreRequestedSession, setIgnoreRequestedSession] = useState(false);
  const [workerUrl, setWorkerUrl] = useState('');
  const [workerUrlEditable, setWorkerUrlEditable] = useState(false);
  const [workerStatus, setWorkerStatus] = useState('');
  const [workerDebug, setWorkerDebug] = useState('');
  const [corsPatchStatus, setCorsPatchStatus] = useState('');
  const [corsPatchBusy, setCorsPatchBusy] = useState(false);
  const [allowOriginsDraft, setAllowOriginsDraft] = useState('');
  const [allowOriginsDraftDirty, setAllowOriginsDraftDirty] = useState(false);
  const [showAllowlistEditor, setShowAllowlistEditor] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [chainStatus, setChainStatus] = useState('');
  const [testStatus, setTestStatus] = useState('');
  const [testResults, setTestResults] = useState<AdminTestResults>({
    health: '',
    ai: '',
    arweave: '',
    faucet: '',
    transcribe: '',
  });
  const [testBusy, setTestBusy] = useState(false);
  const [litTestValue, setLitTestValue] = useState('lit-test');
  const [litTestEnvelope, setLitTestEnvelope] = useState('');
  const [litTestDecrypted, setLitTestDecrypted] = useState('');
  const [litTestStatus, setLitTestStatus] = useState('');
  const [litTestBusy, setLitTestBusy] = useState(false);
  const [deniedStatus, setDeniedStatus] = useState('');
  const [deniedResults, setDeniedResults] = useState<AdminTestResults>({
    login: '',
    ai: '',
    arweave: '',
    transcribe: '',
    faucet: '',
  });
  const [deniedBusy, setDeniedBusy] = useState(false);
  const [transcribeText, setTranscribeText] = useState('');
  // Hosting's rows open each on its own. Until one is opened or closed by hand, the Worker's version is open, and
  // so is the row a link names.
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  // Read from the address on every render, so a link to another part of this page shows it.
  const [, setPartShown] = useState('');
  // The Settings part stays mounted once opened, so its edits and a save under way outlast a look at another part.
  const [settingsOpened, setSettingsOpened] = useState(false);
  const [groupsOpened, setGroupsOpened] = useState(false);
  const [contentChoice, setContentChoice] = useState('');
  // Raised when the admin lists change here, so the settings page reads them again and keeps its unsaved edits.
  const [settingsRevision, setSettingsRevision] = useState(0);
  const [showTestsPanel, setShowTestsPanel] = useState(false);
  const [encryptedFields, setEncryptedFields] = useState<Record<string, unknown>>({});
  const [decryptedFields, setDecryptedFields] = useState<AdminDecryptedFieldMap>({});
  const [sessionLookupStatus, setSessionLookupStatus] = useState('');
  const [sessionsRefreshStatus, setSessionsRefreshStatus] = useState('');
  const [sessionsRefreshBusy, setSessionsRefreshBusy] = useState(false);
  const [hasOlderSessions, setHasOlderSessions] = useState(false);
  const [defaultGateTouched, setDefaultGateTouched] = useState(false);
  const [gateConfigDirty, setGateConfigDirty] = useState(false);
  const [copiedRawMetadataJson, setCopiedRawMetadataJson] = useState(false);
  const [defaultGateDraft, setDefaultGateDraft] = useState<any>({
    sbts: [],
    mode: 'any',
    chainId: '',
  });
  const [gateSyncStatus, setGateSyncStatus] = useState('');
  const [gateSyncResult, setGateSyncResult] = useState<any>(null);
  const [gateSyncBusy, setGateSyncBusy] = useState(false);
  const [secrets, setSecrets] = useState<AdminSecrets>({
    openaiKey: '',
    anthropicKey: '',
    openrouterKey: '',
    customRpcUrl: '',
    customRpcKey: '',
    arweaveJwk: '',
    faucetPrivateKey: '',
    litAccountApiKey: '',
    litUsageApiKey: '',
  });
  const [workerSecretsDirty, setWorkerSecretsDirty] = useState(false);
  const [clearedSecretKeys, setClearedSecretKeys] = useState<AdminSecretKeySet>(() => new Set());
  const [storedSecretPresence, setStoredSecretPresence] = useState<Record<string, boolean>>({});
  const [secretPresenceStatus, setSecretPresenceStatus] = useState<'idle' | 'loading' | 'partial' | 'loaded' | 'error'>(
    'idle',
  );
  const [secretPresenceMessage, setSecretPresenceMessage] = useState('');
  const [openSecretCards, setOpenSecretCards] = useState<AdminOpenSecretCards>({
    ai: false,
    rpc: false,
    arweave: false,
    faucet: false,
    lit: false,
  });
  const [arweaveResource, setArweaveResource] = useState<any>(() => buildAdminArweaveEmptyResource());
  const [faucetResource, setFaucetResource] = useState<any>(() => buildAdminFaucetEmptyResource());
  const [litResource, setLitResource] = useState<any>(() => buildAdminLitNotConfiguredResource());
  const arweaveResourceRequestRef = useRef(0);
  const faucetResourceRequestRef = useRef(0);
  const litResourceRequestRef = useRef(0);
  const secretPresenceRequestRef = useRef(0);
  const secretPresenceTargetKeyRef = useRef('');
  const rawMetadataCopyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevSelectedSlugForAllowOriginsDraftRef = useRef(selectedSlug);
  const encryptedFieldsSessionKeyRef = useRef('');

  const handleSecretChange = useCallback((key: string, value: string) => {
    setSecrets((prev) => ({ ...prev, [key]: value }));
    setWorkerSecretsDirty(true);
    setClearedSecretKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);

  const handleClearSecret = useCallback((key: string) => {
    setSecrets((prev) => ({ ...prev, [key]: '' }));
    setWorkerSecretsDirty(true);
    setClearedSecretKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const requestedSessionRaw = toStr(initialSessionId).trim();
  const requestedSessionIdHex = adminSessionRegistryPorts.reads.normalizeSessionIdHex(requestedSessionRaw);
  const requestedSessionSlug = requestedSessionIdHex ? '' : normalizeSlug(requestedSessionRaw);
  const requestedChainId = parseChainIdInput(initialRegistryChainId) || null;
  const requestedFetchKeyRef = useRef('');
  const requestedAutoRefreshKeyRef = useRef('');
  // Avoid any automatic wallet RPC calls in /admin (some wallets show connect popups even for
  // "read-only" methods). Treat wallet as "ready" only if the app believes login is complete.
  const walletReady = !!account && loginComplete !== false;

  useEffect(() => {
    setIgnoreRequestedSession(false);
  }, [requestedSessionRaw, requestedChainId]);

  const syncSessionsFromRegistryCache = useCallback(() => {
    const cached = adminSessionRegistryPorts.reads.getAllSessionEntries();
    const nextSessions = mergeInitialWorkerCanonicalSession(Array.isArray(cached) ? cached : []);
    setSessions(nextSessions);
    return nextSessions;
  }, [mergeInitialWorkerCanonicalSession]);

  const loadSessions = useCallback(
    async ({ forceOnChain, loadOlder = false }: any = {}) => {
      const cached = syncSessionsFromRegistryCache();
      if (initialWorkerCanonicalConfigRef.current) return cached;

      const chainIds = requestedChainId ? [requestedChainId] : undefined;
      const shouldForceRegistryRead = !USE_ONCHAIN_SESSION_REGISTRY || !!forceOnChain;
      const runRegistryLoad = async (bootstrapRpc: any) => {
        try {
          return await adminSessionRegistryPorts.reads.loadSessionRegistryCache({
            ...(chainIds ? { chainIds } : {}),
            force: shouldForceRegistryRead,
            loadOlder,
            // In /admin, never auto-decrypt registry metadata; keep wallet prompts behind user actions.
            providerLike: null,
            account: '',
            lit: null,
            bootstrapRpc,
          });
        } catch (error) {
          return { __error: error };
        }
      };

      const primaryResult: any = await runRegistryLoad(true);
      let refreshed = syncSessionsFromRegistryCache();
      const primaryCount = countSessionsForChain(refreshed, requestedChainId);
      const primaryLoadHadErrors = !!primaryResult?.__error || primaryResult?.__loadMeta?.hadLoadErrors === true;
      const shouldRetryWithDefaultRpc = primaryCount <= 0 || primaryLoadHadErrors;

      let finalResult = primaryResult;
      if (shouldRetryWithDefaultRpc) {
        finalResult = await runRegistryLoad(false);
        refreshed = syncSessionsFromRegistryCache();
      }

      if (typeof finalResult?.__loadMeta?.hasOlder === 'boolean') setHasOlderSessions(finalResult.__loadMeta.hasOlder);
      if (loadOlder && (finalResult?.__error || finalResult?.__loadMeta?.hadLoadErrors)) {
        throw new Error(tr('Unable to load older sessions. Try again.'));
      }
      return refreshed;
    },
    [requestedChainId, syncSessionsFromRegistryCache],
  );

  const handleLoadOlderSessions = useCallback(async () => {
    setSessionsRefreshBusy(true);
    try {
      await loadSessions({ forceOnChain: true, loadOlder: true });
      setSessionsRefreshStatus(tr('Session list updated.'));
    } catch (error) {
      setSessionsRefreshStatus(getErrorMessage(error, tr('Failed to load older sessions.')));
    } finally {
      setSessionsRefreshBusy(false);
    }
  }, [loadSessions]);

  const handleRefreshSessions = useCallback(async () => {
    setSessionsRefreshBusy(true);
    setSessionsRefreshStatus(tr('Refreshing sessions…'));
    try {
      requestedFetchKeyRef.current = '';
      await loadSessions({ forceOnChain: true });
      if (!ignoreRequestedSession && requestedSessionRaw && requestedChainId) {
        const config: any = await adminSessionRegistryPorts.reads.fetchSessionFromRegistry({
          chainId: requestedChainId,
          sessionId: requestedSessionIdHex || '',
          slug: requestedSessionSlug || '',
          // Avoid auto-decrypt in background refreshes.
          providerLike: null,
          account: '',
          lit: null,
          bootstrapRpc: true,
        });
        if (config) {
          adminSessionRegistryPorts.reads.upsertSessionRegistryCache({ config });
          const refreshed = adminSessionRegistryPorts.reads.getAllSessionEntries();
          setSessions(refreshed || []);
          setSelectedSlug(normalizeSlug(config.slug));
        }
      }
      setSessionsRefreshStatus(tr('Session list updated.'));
    } catch (err: any) {
      setSessionsRefreshStatus(getErrorMessage(err, tr('Failed to refresh sessions.')));
    } finally {
      setSessionsRefreshBusy(false);
    }
  }, [
    loadSessions,
    ignoreRequestedSession,
    requestedSessionRaw,
    requestedChainId,
    requestedSessionIdHex,
    requestedSessionSlug,
  ]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const handleRegistryCacheUpdated = () => {
      syncSessionsFromRegistryCache();
    };
    return adminSessionRegistryPorts.reads.subscribeToCacheUpdates(window, handleRegistryCacheUpdated);
  }, [syncSessionsFromRegistryCache]);

  const sessionsForChain = useMemo(() => {
    if (!requestedChainId) return sessions || [];
    return (sessions || []).filter(([, rawCfg]) => {
      const cfg = asAdminSessionConfig(rawCfg);
      const registry = asAdminSessionConfig(cfg.__registry);
      const chainId = Number(registry.registryChainId || registry.chainId || 0) || 0;
      return chainId === requestedChainId;
    });
  }, [sessions, requestedChainId]);

  const availableSessions = sessionsForChain;
  const requestedSessionMatch = useMemo(() => {
    if (!requestedSessionRaw) return null;
    if (requestedSessionIdHex) {
      return (
        availableSessions.find(([, rawCfg]) => {
          const cfg = asAdminSessionConfig(rawCfg);
          const registry = asAdminSessionConfig(cfg.__registry);
          const cfgId = adminSessionRegistryPorts.reads.normalizeSessionIdHex(registry.sessionIdHex || cfg.sessionId);
          return cfgId && cfgId === requestedSessionIdHex;
        }) || null
      );
    }
    return availableSessions.find(([slug]) => slug === requestedSessionSlug) || null;
  }, [availableSessions, requestedSessionRaw, requestedSessionIdHex, requestedSessionSlug]);

  useEffect(() => {
    if (!requestedSessionRaw || ignoreRequestedSession) return;
    const autoRefreshKey = `${requestedChainId || 'default'}:${requestedSessionRaw}`;
    if (requestedAutoRefreshKeyRef.current === autoRefreshKey) return;
    requestedAutoRefreshKeyRef.current = autoRefreshKey;
    const timeoutId = setTimeout(() => {
      handleRefreshSessions();
    }, 1000);
    return () => clearTimeout(timeoutId);
  }, [requestedSessionRaw, requestedChainId, ignoreRequestedSession, handleRefreshSessions]);

  useEffect(() => {
    if (!availableSessions.length) {
      setSelectedSlug('');
      setSessionLookupStatus('');
      return;
    }
    if (requestedSessionRaw && !ignoreRequestedSession) {
      if (requestedSessionMatch) {
        setSelectedSlug(requestedSessionMatch[0]);
        setSessionLookupStatus('');
        return;
      }
      if (!requestedChainId) {
        const label = requestedSessionIdHex ? 'sessionId' : 'slug';
        const chainLabel = requestedChainId || 'default';
        setSessionLookupStatus(
          tr('Session not found for {label} on chain {chain}: {session}', {
            label,
            chain: chainLabel,
            session: requestedSessionRaw,
          }),
        );
        return;
      }
      return;
    }
    if (!selectedSlug) {
      setSelectedSlug(availableSessions[0][0] || '');
      return;
    }
    const hasSelected = availableSessions.some(([slug]) => slug === selectedSlug);
    if (!hasSelected) setSelectedSlug(availableSessions[0][0] || '');
  }, [
    availableSessions,
    selectedSlug,
    requestedSessionRaw,
    requestedSessionMatch,
    requestedSessionIdHex,
    requestedChainId,
    ignoreRequestedSession,
  ]);

  useEffect(() => {
    if (!requestedSessionRaw || !requestedChainId) return;
    if (ignoreRequestedSession) return;
    if (requestedSessionMatch) return;
    const lookupKey = `${requestedChainId}:${requestedSessionRaw}`;
    if (requestedFetchKeyRef.current === lookupKey) return;
    requestedFetchKeyRef.current = lookupKey;
    let cancelled = false;
    const run = async () => {
      setSessionLookupStatus(tr('Fetching session from chain {chain}…', { chain: requestedChainId }));
      try {
        const config: any = await adminSessionRegistryPorts.reads.fetchSessionFromRegistry({
          chainId: requestedChainId,
          sessionId: requestedSessionIdHex || '',
          slug: requestedSessionSlug || '',
          // Avoid auto-decrypt in background lookups.
          providerLike: null,
          account: '',
          lit: null,
          bootstrapRpc: true,
        });
        if (!config) {
          throw new Error(
            tr('Session not found on chain {chain}: {session}', {
              chain: requestedChainId,
              session: requestedSessionRaw,
            }),
          );
        }
        adminSessionRegistryPorts.reads.upsertSessionRegistryCache({ config });
        const refreshed = adminSessionRegistryPorts.reads.getAllSessionEntries();
        if (cancelled) return;
        setSessions(refreshed || []);
        setSelectedSlug(normalizeSlug(config.slug));
        setSessionLookupStatus('');
      } catch (err: any) {
        if (!cancelled) {
          const message = getErrorMessage(
            err,
            tr('Session not found on chain {chain}: {session}', {
              chain: requestedChainId,
              session: requestedSessionRaw,
            }),
          );
          setSessionLookupStatus(message);
          notify.error(message);
        }
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [
    requestedSessionRaw,
    requestedChainId,
    requestedSessionIdHex,
    requestedSessionSlug,
    requestedSessionMatch,
    ignoreRequestedSession,
  ]);

  const selectedConfig: any = useMemo(() => {
    const match = availableSessions.find(([slug]) => slug === selectedSlug);
    return match ? asAdminSessionConfig(match[1]) : null;
  }, [availableSessions, selectedSlug]);
  const adminCapabilityRoute = useMemo(() => resolveAdminCapabilityRoute(selectedConfig), [selectedConfig]);
  const { sessionCapabilities, selectedWorkerSessionId, signedWorkerSessionId } = adminCapabilityRoute;
  const effectiveWorkerCorsState = useMemo(() => {
    if (!selectedConfig) return { origins: [], reported: false };
    const cachedWorkerConfig: any =
      getCachedSessionWorkerConfig({
        slug: selectedSlug,
        sessionConfig: selectedConfig,
      }) || {};
    if (Object.prototype.hasOwnProperty.call(cachedWorkerConfig, 'allowOrigins')) {
      return { origins: parseAllowOriginsDraft(cachedWorkerConfig.allowOrigins), reported: true };
    }
    const reported = Object.prototype.hasOwnProperty.call(selectedConfig, 'allowOrigins');
    return { origins: parseAllowOriginsDraft(selectedConfig?.allowOrigins), reported };
  }, [selectedConfig, selectedSlug]);
  const effectiveWorkerAllowOrigins = effectiveWorkerCorsState.origins;
  const effectiveAllowOriginsDraft = useMemo(
    () => formatAllowOriginsDraft(effectiveWorkerAllowOrigins),
    [effectiveWorkerAllowOrigins],
  );
  const normalizedAllowOriginsDraft = useMemo(() => parseAllowOriginsDraft(allowOriginsDraft), [allowOriginsDraft]);
  const normalizedAllowOriginsDraftText = useMemo(
    () => formatAllowOriginsDraft(normalizedAllowOriginsDraft),
    [normalizedAllowOriginsDraft],
  );
  const allowOriginsHasChanges = normalizedAllowOriginsDraftText !== effectiveAllowOriginsDraft;

  const groupMetadata = useMemo(() => selectedConfig, [selectedConfig]);
  const relevantSessionChainId = useMemo(
    () => Number(selectedConfig?.networkChainId || selectedConfig?.__registry?.chainId || network?.id || 0) || 0,
    [selectedConfig, network?.id],
  );
  const relevantRegistryChainId = useMemo(
    () =>
      Number(
        selectedConfig?.__registry?.registryChainId ||
          selectedConfig?.__registry?.chainId ||
          selectedConfig?.networkChainId ||
          network?.id ||
          0,
      ) || 0,
    [selectedConfig, network?.id],
  );
  const encryptedFieldsSessionKey = useMemo(
    () =>
      [
        normalizeSlug(groupMetadata?.slug || selectedSlug),
        toStr(groupMetadata?.sessionId || groupMetadata?.__registry?.sessionIdHex).trim(),
        toStr(
          groupMetadata?.__registry?.registryChainId || groupMetadata?.__registry?.chainId || relevantRegistryChainId,
        ).trim(),
      ].join('|'),
    [groupMetadata, selectedSlug, relevantRegistryChainId],
  );
  const relevantSessionChainLabel = useMemo(() => {
    if (!relevantSessionChainId) return '';
    const name = getChainName(relevantSessionChainId);
    return name ? `${name} (${relevantSessionChainId})` : String(relevantSessionChainId);
  }, [relevantSessionChainId]);

  const defaultGate = useMemo(() => resolveDefaultGateFromConfig(groupMetadata || {}), [groupMetadata]);

  // If the default gate is empty, treat /health as public. Otherwise, require an authenticated wallet.
  const defaultGateIsEmpty = !defaultGate?.sbtAddresses?.length;

  useEffect(() => {
    setDefaultGateTouched(false);
    setGateConfigDirty(false);
    setGateSyncStatus('');
    setGateSyncResult(null);
    setLitTestEnvelope('');
    setLitTestDecrypted('');
    setLitTestStatus('');
    setWorkerUrlEditable(false);
    setCorsPatchStatus('');
    setCorsPatchBusy(false);
    setAllowOriginsDraft('');
    setAllowOriginsDraftDirty(false);
    setShowAllowlistEditor(false);
    setSecrets({
      openaiKey: '',
      anthropicKey: '',
      openrouterKey: '',
      customRpcUrl: '',
      customRpcKey: '',
      arweaveJwk: '',
      faucetPrivateKey: '',
      litAccountApiKey: '',
      litUsageApiKey: '',
    });
    setWorkerSecretsDirty(false);
    setClearedSecretKeys(new Set());
    setStoredSecretPresence({});
    setSecretPresenceStatus('idle');
    setSecretPresenceMessage('');
    setLitResource(buildAdminLitNotConfiguredResource());
    setShowTestsPanel(false);
  }, [selectedSlug]);

  useEffect(() => {
    setCopiedRawMetadataJson(false);
  }, [groupMetadata, selectedSlug]);

  useEffect(() => {
    const slugChanged = prevSelectedSlugForAllowOriginsDraftRef.current !== selectedSlug;
    prevSelectedSlugForAllowOriginsDraftRef.current = selectedSlug;
    if (!slugChanged && allowOriginsDraftDirty) return;
    setAllowOriginsDraft(effectiveAllowOriginsDraft);
    setAllowOriginsDraftDirty(false);
  }, [selectedSlug, effectiveAllowOriginsDraft, allowOriginsDraftDirty]);

  useEffect(
    () => () => {
      if (rawMetadataCopyResetRef.current) clearTimeout(rawMetadataCopyResetRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!groupMetadata || defaultGateTouched) return;
    const resolved = resolveDefaultGateFromConfig(groupMetadata);
    setDefaultGateDraft({
      sbts: resolved.sbtAddresses.map((address: any) => ({ address, name: address })),
      mode: resolved.mode || 'any',
      chainId: resolved.chainId ? String(resolved.chainId) : '',
    });
  }, [groupMetadata, defaultGateTouched]);

  useEffect(() => {
    const entries = collectEncryptedEntries(groupMetadata);
    const previousSessionKey = encryptedFieldsSessionKeyRef.current;
    encryptedFieldsSessionKeyRef.current = encryptedFieldsSessionKey;
    setEncryptedFields(entries);
    if (!Object.keys(entries).length) {
      setDecryptedFields({});
      return;
    }
    // Do not auto-decrypt in /admin; decrypting triggers wallet popups. Users can decrypt on demand.
    const canPreserveUnlockedFields = walletReady && previousSessionKey === encryptedFieldsSessionKey;
    setDecryptedFields((previous: AdminDecryptedFieldMap = {}) => {
      const next: AdminDecryptedFieldMap = {};
      Object.entries(entries).forEach(([key, envelope]) => {
        const previousEntry = previous?.[key];
        if (
          canPreserveUnlockedFields &&
          previousEntry &&
          areAdminEncryptedEntriesEquivalent(previousEntry.envelope, envelope)
        ) {
          next[key] = {
            ...previousEntry,
            status: previousEntry.status === 'wallet-required' ? 'locked' : previousEntry.status || 'locked',
            encryptedAvailable: true,
            envelope,
          };
          return;
        }
        next[key] = {
          value: '',
          status: walletReady ? 'locked' : 'wallet-required',
          encryptedAvailable: true,
          envelope,
        };
      });
      return next;
    });
  }, [encryptedFieldsSessionKey, groupMetadata, walletReady]);

  const [decryptFieldsBusy, setDecryptFieldsBusy] = useState(false);
  const handleDecryptEncryptedFields = useCallback(async () => {
    if (!groupMetadata) return;
    if (!walletReady) {
      if (toggleLoginModal) toggleLoginModal(true);
      return;
    }
    const entries = collectEncryptedEntries(groupMetadata);
    if (!Object.keys(entries).length) return;
    const chainId =
      Number(groupMetadata?.networkChainId || groupMetadata?.__registry?.chainId || network?.id || 0) || 0;
    setDecryptFieldsBusy(true);
    try {
      const next: Record<string, any> = {};
      for (const [key, envelope] of Object.entries(entries)) {
        // Wallet popups (signature prompts) are expected here: user explicitly clicked Decrypt.
        const resolved = await encryptedFieldsUtils.resolveEncryptedValue(envelope, {
          account,
          providerLike: provider,
          chainId,
        });
        next[key] = { ...resolved, envelope };
      }
      setDecryptedFields(next);
    } finally {
      setDecryptFieldsBusy(false);
    }
  }, [groupMetadata, walletReady, toggleLoginModal, account, provider, network?.id]);

  const currentSponsored = selectedConfig?.sponsoredKeys || {};
  const currentSponsoredLit = currentSponsored?.lit === true || toStr(currentSponsored?.lit).trim() === '1';
  const resourceSessionConfig = groupMetadata || selectedConfig;
  const selectedConfigWorkerUrl = useMemo(
    () =>
      normalizeWorkerUrl(
        getUsableSessionWorkerUrl({
          slug: selectedSlug,
          sessionConfig: selectedConfig,
          allowSharedFallback: true,
        }),
      ),
    [selectedConfig, selectedSlug],
  );
  const exactSelectedConfigWorkerUrl = useMemo(
    () =>
      normalizeWorkerUrl(
        getUsableSessionWorkerUrl({
          slug: selectedSlug,
          sessionConfig: selectedConfig,
          requireExactWorkerSession: true,
        }),
      ),
    [selectedConfig, selectedSlug],
  );
  const agentSessionWrappedWorkerUrl = useMemo(
    () =>
      resolveAdminAgentSessionWrappedWorkerOrigin({
        editedWorkerUrl: workerUrl,
        sessionConfig: selectedConfig,
        sessionSlug: selectedSlug,
        workerUrlEditable,
      }),
    [selectedConfig, selectedSlug, workerUrl, workerUrlEditable],
  );
  const secretPresenceTargetKey = useMemo(
    () =>
      buildAdminSecretPresenceTargetKey({
        slug: selectedSlug,
        workerUrl: workerUrl || selectedConfigWorkerUrl,
      }),
    [selectedConfigWorkerUrl, selectedSlug, workerUrl],
  );
  const sessionReadRpc = useMemo(
    () =>
      getSessionReadRpcConfig({
        sessionConfig: resourceSessionConfig,
        fallbackChainId: relevantSessionChainId || network?.id || 0,
      }),
    [resourceSessionConfig, relevantSessionChainId, network?.id],
  );

  useEffect(() => {
    secretPresenceTargetKeyRef.current = secretPresenceTargetKey;
    secretPresenceRequestRef.current += 1;
    setStoredSecretPresence({});
    setSecretPresenceStatus('idle');
    setSecretPresenceMessage('');
  }, [secretPresenceTargetKey]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!selectedConfig) {
        setWorkerUrl('');
        setWorkerStatus('');
        return;
      }
      setWorkerUrl(selectedConfigWorkerUrl);
      setWorkerStatus(tr('Resolving worker URL…'));
      let resolved;
      try {
        resolved = await adminWorkerPorts.workerUrl.resolveCorsProxyUrl({
          sessionSlug: selectedSlug,
          sessionConfig: selectedConfig,
          // Never auto-decrypt worker URLs here; keep wallet prompts behind user actions.
          context: { account: '', providerLike: null },
        });
      } catch (e: any) {
        if (!cancelled) {
          setWorkerUrl('');
          setWorkerDebug(`error=${getErrorMessage(e, String(e || 'unknown error'))}`);
          setWorkerStatus(tr('Failed to resolve worker URL'));
        }
        return;
      }

      if (cancelled) return;
      const workerUrlDisplay = buildWorkerUrlResolutionDisplay({
        resolved,
        normalizeWorkerUrl,
      });
      setWorkerUrl(workerUrlDisplay.url);
      setWorkerDebug(workerUrlDisplay.debug);
      setWorkerStatus(workerUrlDisplay.status);
      if (typeof window !== 'undefined') {
        // Debug help when worker URL resolution is unexpected.
        log.log('[AdminPage] Worker URL resolved', {
          slug: selectedSlug,
          resolved,
          finalUrl: workerUrlDisplay.url,
        });
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [selectedConfig, selectedConfigWorkerUrl, selectedSlug]);

  const refreshArweaveResource = useCallback(async () => {
    const requestId = arweaveResourceRequestRef.current + 1;
    arweaveResourceRequestRef.current = requestId;
    const jwk = toStr(secrets.arweaveJwk).trim();
    if (!jwk) {
      setArweaveResource(buildAdminArweaveEmptyResource());
      return;
    }

    let parsedJwk;
    try {
      parsedJwk = JSON.parse(jwk);
    } catch (_) {
      if (requestId !== arweaveResourceRequestRef.current) return;
      setArweaveResource(buildAdminArweaveInvalidResource());
      return;
    }

    setArweaveResource(buildAdminArweaveLoadingResource());

    let address = '';
    try {
      const arweaveBalance = await adminArweavePort.readArweaveWalletBalance(parsedJwk);
      address = arweaveBalance.address;
      if (requestId !== arweaveResourceRequestRef.current) return;
      setArweaveResource(
        buildAdminArweaveBalanceResource({
          address,
          winston: arweaveBalance.winston,
          formatWinstonToAr: adminArweavePort.formatWinstonToAr,
          shortAddress,
        }),
      );
    } catch (err) {
      if (requestId !== arweaveResourceRequestRef.current) return;
      setArweaveResource(
        buildAdminArweaveErrorResource({
          address,
          shortAddress,
        }),
      );
    }
  }, [secrets.arweaveJwk]);

  const refreshFaucetResource = useCallback(async () => {
    const requestId = faucetResourceRequestRef.current + 1;
    faucetResourceRequestRef.current = requestId;
    const faucetPrivateKey = toStr(secrets.faucetPrivateKey).trim();
    if (!faucetPrivateKey) {
      setFaucetResource(buildAdminFaucetEmptyResource());
      return;
    }

    let address = '';
    try {
      address = new ethers.Wallet(faucetPrivateKey).address;
    } catch (_) {
      if (requestId !== faucetResourceRequestRef.current) return;
      setFaucetResource(buildAdminFaucetInvalidResource());
      return;
    }

    const sessionChainLabel =
      relevantSessionChainLabel || (sessionReadRpc.chainId ? String(sessionReadRpc.chainId) : '');
    if (!sessionReadRpc.chainId) {
      if (requestId !== faucetResourceRequestRef.current) return;
      setFaucetResource(
        buildAdminFaucetRpcUnavailableResource({
          address,
          shortAddress,
        }),
      );
      return;
    }

    setFaucetResource(
      buildAdminFaucetLoadingResource({
        address,
        sessionChainLabel,
        shortAddress,
      }),
    );

    try {
      const balanceWei = await rpcProvidersChainReadsPort.getNativeBalanceWeiForChain(sessionReadRpc.chainId, address);
      if (requestId !== faucetResourceRequestRef.current) return;
      setFaucetResource(
        buildAdminFaucetBalanceResource({
          address,
          balanceWei,
          sessionChainLabel,
          formatEther: ethers.utils.formatEther,
          shortAddress,
        }),
      );
    } catch (_) {
      if (requestId !== faucetResourceRequestRef.current) return;
      setFaucetResource(
        buildAdminFaucetErrorResource({
          address,
          shortAddress,
        }),
      );
    }
  }, [relevantSessionChainLabel, secrets.faucetPrivateKey, sessionReadRpc.chainId]);

  useEffect(() => {
    refreshArweaveResource();
    return () => {
      arweaveResourceRequestRef.current += 1;
    };
  }, [refreshArweaveResource]);

  useEffect(() => {
    refreshFaucetResource();
    return () => {
      faucetResourceRequestRef.current += 1;
    };
  }, [refreshFaucetResource]);

  const signAdminAction = useCallback(
    async ({
      action = 'set-config',
      body = {},
      chainId: chainIdOverride = null,
      workerUrl: overrideWorkerUrl,
    }: any = {}) => {
      if (!account) {
        if (toggleLoginModal) toggleLoginModal(true);
        throw new Error(tr('Connect a wallet to sign admin requests.'));
      }
      const slug = normalizeSlug(selectedSlug);
      const baseUrl = normalizeWorkerUrl(overrideWorkerUrl || workerUrl || selectedConfigWorkerUrl);
      if (!baseUrl) throw new Error(tr('Worker URL is missing.'));

      const chainId =
        Number(
          chainIdOverride || selectedConfig?.__registry?.chainId || selectedConfig?.networkChainId || network?.id || 1,
        ) || 1;

      return adminWorkerPorts.adminAuth.buildSignedAdminActionAuth({
        action,
        slug,
        sessionId: signedWorkerSessionId || undefined,
        sessionAuthorityMode: sessionCapabilities.authorityMode || undefined,
        body,
        workerUrl: baseUrl,
        context: {
          account,
          chainId,
          providerLike: typeof provider === 'string' ? provider : undefined,
        },
      });
    },
    [
      account,
      network?.id,
      provider,
      selectedConfig,
      selectedConfigWorkerUrl,
      selectedSlug,
      sessionCapabilities.authorityMode,
      signedWorkerSessionId,
      toggleLoginModal,
      workerUrl,
    ],
  );

  const postSignedAdminRequest = useCallback(
    (args: AdminSignedWorkerRequestArgs = {}) =>
      postSignedAdminWorkerRequest({
        ...args,
        workerUrl: args.workerUrl || workerUrl || selectedConfigWorkerUrl,
        signAdminAction,
      }),
    [selectedConfigWorkerUrl, signAdminAction, workerUrl],
  );

  const mergeStoredSecretPresenceFromPayload = useCallback(
    (payload: Record<string, unknown> = {}) => {
      const patch = normalizeAdminSecretPresencePatch(payload);
      setStoredSecretPresence((prev) => {
        const next = { ...prev, ...patch };
        return secretPresenceStatus === 'loaded' ? normalizeAdminSecretPresence(next) : next;
      });
      if (secretPresenceStatus !== 'loaded') {
        setSecretPresenceStatus('partial');
      }
    },
    [secretPresenceStatus],
  );

  const refreshSecretPresence = useCallback(async () => {
    let baseUrl = '';
    let requestId = 0;
    let targetKey = '';
    try {
      if (!selectedConfig) throw new Error(tr('Select a session.'));
      const slug = normalizeSlug(selectedSlug);
      baseUrl = normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl);
      if (!baseUrl) throw new Error(tr('Worker URL is missing.'));
      targetKey = buildAdminSecretPresenceTargetKey({ slug, workerUrl: baseUrl });
      requestId = secretPresenceRequestRef.current + 1;
      secretPresenceRequestRef.current = requestId;
      setSecretPresenceStatus('loading');
      setSecretPresenceMessage(tr('Checking stored secret status…'));
      const { data } = await postSignedAdminRequest({
        action: 'secret-presence',
        body: { sessionSlug: slug },
        path: '/admin/secret-presence',
        workerUrl: baseUrl,
      });
      if (requestId !== secretPresenceRequestRef.current || targetKey !== secretPresenceTargetKeyRef.current) {
        return;
      }
      setStoredSecretPresence(normalizeAdminSecretPresence(data?.secrets));
      setSecretPresenceStatus('loaded');
      setSecretPresenceMessage(tr('Stored secret status refreshed.'));
    } catch (err) {
      if (
        requestId &&
        (requestId !== secretPresenceRequestRef.current || targetKey !== secretPresenceTargetKeyRef.current)
      ) {
        return;
      }
      setSecretPresenceStatus('error');
      setSecretPresenceMessage(
        normalizeAdminWorkerFetchError({
          error: err,
          workerBase: baseUrl || normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl),
        }),
      );
    }
  }, [postSignedAdminRequest, selectedConfig, selectedConfigWorkerUrl, selectedSlug, workerUrl]);

  const refreshLitResource = useCallback(
    async ({ includeSignedStatus = true }: any = {}) => {
      const requestId = litResourceRequestRef.current + 1;
      litResourceRequestRef.current = requestId;
      const baseUrl = normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl);
      const litCredentials =
        selectedConfig?.litCredentials &&
        typeof selectedConfig.litCredentials === 'object' &&
        !Array.isArray(selectedConfig.litCredentials)
          ? selectedConfig.litCredentials
          : {};
      const accountApiKey = toStr(secrets.litAccountApiKey).trim();
      const usageApiKey = toStr(secrets.litUsageApiKey).trim();
      const configuredLitApiBase = toStr(litCredentials?.litApiBase).trim();
      const configuredLitGroupId = toStr(litCredentials?.litGroupId).trim();
      const configuredLitPkpId = toStr(litCredentials?.litPkpId).trim();
      const configuredLitActionCid = toStr(litCredentials?.litActionCid).trim();
      const hasChipotleConfig = !!(
        configuredLitApiBase ||
        configuredLitGroupId ||
        configuredLitPkpId ||
        configuredLitActionCid
      );
      const useChipotlePath = !!(accountApiKey || usageApiKey || hasChipotleConfig);

      if (!useChipotlePath && !baseUrl) {
        setLitResource(buildAdminLitNotConfiguredResource());
        return;
      }

      if (!baseUrl || !selectedConfig) {
        if (requestId !== litResourceRequestRef.current) return;
        setLitResource(buildAdminLitUnavailableResource({ useChipotlePath }));
        return;
      }

      if (!includeSignedStatus) {
        if (requestId !== litResourceRequestRef.current) return;
        setLitResource(
          buildAdminLitStatusNotLoadedResource({
            hasAccountApiKey: !!accountApiKey,
            hasUsageApiKey: !!usageApiKey,
            configuredLitApiBase,
            configuredLitGroupId,
            configuredLitPkpId,
            configuredLitActionCid,
            formatPreviewValue,
          }),
        );
        return;
      }

      setLitResource(
        buildAdminLitLoadingResource({
          configuredLitGroupId,
          formatPreviewValue,
        }),
      );

      try {
        const slug = normalizeSlug(selectedSlug);
        const requestBody = {
          sessionSlug: slug,
          ...(usageApiKey ? { litUsageApiKey: usageApiKey } : {}),
          ...(accountApiKey ? { apiKey: accountApiKey } : {}),
        };
        const { data } = await postSignedAdminRequest({
          action: 'lit-chipotle-status',
          body: requestBody,
          path: '/admin/lit-chipotle-status',
          workerUrl: baseUrl,
        });
        if (requestId !== litResourceRequestRef.current) return;

        const warnings = Array.isArray(data?.warnings) ? data.warnings : [];
        const groupSummary = data?.groupSummary && typeof data.groupSummary === 'object' ? data.groupSummary : {};
        const balanceDisplay = toStr(data?.balance?.balance_display || '').trim();
        setLitResource(
          buildAdminLitStatusResource({
            ready: data?.ready === true,
            needsFreshAuthority: data?.needsFreshAuthority === true,
            supportsFreshAuthority: typeof data?.needsFreshAuthority === 'boolean',
            warnings,
            groupSummary,
            balanceDisplay,
            configuredLitApiBase: data?.apiBase || configuredLitApiBase,
            configuredLitGroupId: data?.litGroupId || configuredLitGroupId,
            configuredLitPkpId: data?.litPkpId || configuredLitPkpId,
            configuredLitActionCid: data?.litActionCid || configuredLitActionCid,
            formatPreviewValue,
          }),
        );
      } catch (error: any) {
        if (requestId !== litResourceRequestRef.current) return;
        setLitResource(buildAdminLitErrorResource(getErrorMessage(error, tr('Failed to load Lit Chipotle status.'))));
      }
    },
    [
      secrets.litAccountApiKey,
      secrets.litUsageApiKey,
      selectedConfig,
      selectedConfigWorkerUrl,
      selectedSlug,
      postSignedAdminRequest,
      workerUrl,
    ],
  );

  useEffect(() => {
    refreshLitResource({ includeSignedStatus: false });
    return () => {
      litResourceRequestRef.current += 1;
    };
  }, [refreshLitResource]);

  const litResourceLabel = useMemo(() => {
    const litCredentials =
      selectedConfig?.litCredentials &&
      typeof selectedConfig.litCredentials === 'object' &&
      !Array.isArray(selectedConfig.litCredentials)
        ? selectedConfig.litCredentials
        : {};
    return getAdminLitResourceLabel({
      hasAccountApiKey: !!toStr(secrets.litAccountApiKey).trim(),
      hasUsageApiKey: !!toStr(secrets.litUsageApiKey).trim(),
      configuredLitApiBase: litCredentials?.litApiBase,
      configuredLitGroupId: litCredentials?.litGroupId,
      configuredLitPkpId: litCredentials?.litPkpId,
      configuredLitActionCid: litCredentials?.litActionCid,
    });
  }, [selectedConfig, secrets.litAccountApiKey, secrets.litUsageApiKey]);

  const resolveSuggestedAllowOrigins = (extraOrigins: any = normalizedAllowOriginsDraft) => {
    let currentOrigin = '';
    try {
      if (typeof window !== 'undefined' && window.location?.origin) {
        currentOrigin = toStr(window.location.origin).trim();
      }
    } catch (_) {}
    return adminWorkerPorts.workerUrl.buildWorkerAllowOrigins({
      currentOrigin,
      extraOrigins,
    });
  };

  const handleAllowOriginsDraftChange = (event: any) => {
    setAllowOriginsDraft(event.target.value);
    setAllowOriginsDraftDirty(true);
  };

  const handleAddRecommendedAllowOrigins = () => {
    const nextAllowOrigins = normalizeOriginList([
      ...normalizedAllowOriginsDraft,
      ...resolveSuggestedAllowOrigins(normalizedAllowOriginsDraft),
    ]);
    const nextDraft = formatAllowOriginsDraft(nextAllowOrigins);
    const addedCount = Math.max(0, nextAllowOrigins.length - normalizedAllowOriginsDraft.length);
    setAllowOriginsDraft(nextDraft);
    if (nextDraft !== normalizedAllowOriginsDraftText) {
      setAllowOriginsDraftDirty(true);
    }
    setCorsPatchStatus(
      addedCount > 0
        ? trPlural(
            addedCount,
            'Added {count} recommended origin to the draft. Save allowlist to apply.',
            'Added {count} recommended origins to the draft. Save allowlist to apply.',
            { count: addedCount },
          )
        : tr('Recommended origins are already in the draft.'),
    );
  };

  const handleSaveAllowOrigins = async () => {
    setCorsPatchBusy(true);
    let baseUrl = '';
    try {
      if (!selectedConfig) throw new Error(tr('Select a session.'));
      if (!canAdminWorker) throw new Error(tr('Connect the admin wallet to update worker config.'));
      const slug = normalizeSlug(selectedSlug);
      baseUrl = normalizeWorkerUrl(workerUrl);
      if (!baseUrl) throw new Error(tr('Worker URL is missing.'));
      const allowOrigins = normalizedAllowOriginsDraft;
      setCorsPatchStatus(tr('Saving worker allowOrigins…'));
      const requestBody = {
        sessionSlug: slug,
        adminAddress: account,
        config: {
          allowOrigins,
        },
      };
      const { baseUrl: savedBaseUrl } = await postSignedAdminRequest({
        action: 'set-config',
        body: requestBody,
        path: '/admin/set-config',
        workerUrl: baseUrl,
      });
      const existingCachedConfig = getCachedSessionWorkerConfig({ slug, sessionConfig: selectedConfig }) || {};
      upsertCachedSessionWorkerConfig({
        slug,
        sessionConfig: selectedConfig,
        config: {
          ...existingCachedConfig,
          corsWorkerUrl: savedBaseUrl,
          allowOrigins,
        },
      });
      setAllowOriginsDraft(formatAllowOriginsDraft(allowOrigins));
      setAllowOriginsDraftDirty(false);
      setCorsPatchStatus(
        allowOrigins.length
          ? tr('allowOrigins saved ({count} origins). Re-run the Worker Tests.', { count: allowOrigins.length })
          : tr('allowOrigins saved with open CORS (no allowlist). Re-run the Worker Tests.'),
      );
    } catch (err) {
      setCorsPatchStatus(
        normalizeAdminWorkerFetchError({
          error: err,
          workerBase: baseUrl || normalizeWorkerUrl(workerUrl),
        }),
      );
    } finally {
      setCorsPatchBusy(false);
    }
  };

  const handleSaveWorkerSecrets = async () => {
    try {
      const sessionLabel = selectedConfig?.sessionName
        ? `${selectedSlug || 'general'} — ${selectedConfig.sessionName}`
        : selectedSlug || 'general';
      setSaveStatus(tr('Saving worker secrets for {session}…', { session: sessionLabel }));
      setChainStatus('');
      const slug = normalizeSlug(selectedSlug);
      if (!selectedConfig) throw new Error(tr('Select a session.'));
      if (!canAdminWorker) throw new Error(tr('Connect the admin wallet to update worker secrets.'));
      const baseUrl = normalizeWorkerUrl(workerUrl);
      if (!baseUrl) throw new Error(tr('Worker URL is missing.'));
      const savedPresenceTargetKey = buildAdminSecretPresenceTargetKey({ slug, workerUrl: baseUrl });
      // Only send non-empty fields — blank fields are skipped to avoid overwriting existing secrets.
      const secretsPayload = Object.entries(secrets).reduce((acc: any, [key, value]: any) => {
        const trimmed = toStr(value).trim();
        if (trimmed) {
          acc[key] = trimmed;
          return acc;
        }
        if (clearedSecretKeys.has(key)) acc[key] = '';
        return acc;
      }, {});
      const requestBody = {
        sessionSlug: slug,
        secrets: secretsPayload,
      };
      await postSignedAdminRequest({
        action: 'set-secrets',
        body: requestBody,
        path: '/admin/set-secrets',
        workerUrl: baseUrl,
      });
      setSaveStatus(tr('Worker secrets saved for {session}.', { session: sessionLabel }));

      if (canAdminRegistry) {
        const registryChainId =
          Number(selectedConfig?.__registry?.registryChainId || selectedConfig?.__registry?.chainId || 0) || 0;
        const shouldPreserveSponsoredLit =
          currentSponsoredLit &&
          !clearedSecretKeys.has('litAccountApiKey') &&
          !clearedSecretKeys.has('litUsageApiKey') &&
          !Object.prototype.hasOwnProperty.call(secretsPayload, 'litAccountApiKey') &&
          !Object.prototype.hasOwnProperty.call(secretsPayload, 'litUsageApiKey');
        const sponsoredFields = adminSessionRegistryPorts.writes.buildRegistrySessionFields({
          sponsoredFields: buildSponsoredSessionFlagFields({
            secrets: secretsPayload,
            fallbackFields: shouldPreserveSponsoredLit ? { sponsored_lit: '1' } : {},
            includeCustomRpcInAi: true,
          }),
        });
        setChainStatus(tr('Updating sponsored flags on-chain…'));
        await adminSessionRegistryPorts.writes.setSessionFieldsOnChain({
          providerLike: provider,
          chainId: registryChainId,
          slug,
          fields: sponsoredFields,
        });
        setChainStatus(tr('Sponsored flags updated.'));
        await loadSessions();
      }
      if (savedPresenceTargetKey === secretPresenceTargetKeyRef.current) {
        secretPresenceRequestRef.current += 1;
        mergeStoredSecretPresenceFromPayload(secretsPayload);
        setSecretPresenceMessage(tr('Stored secret status updated from saved changes.'));
      }
      setClearedSecretKeys(new Set());
      setWorkerSecretsDirty(false);
    } catch (err: any) {
      const msg = getErrorMessage(err, tr('Failed to update secrets.'));
      if (msg.toLowerCase().includes('flag')) {
        setChainStatus(msg);
      } else {
        setSaveStatus(msg);
      }
    }
  };

  const attemptWorkerLogin = async () => {
    if (!account) {
      if (toggleLoginModal) toggleLoginModal(true);
      throw new Error(tr('Connect a wallet to run the gated access test.'));
    }
    const slug = normalizeSlug(selectedSlug);
    const baseUrl = normalizeWorkerUrl(workerUrl);
    if (!baseUrl) throw new Error(tr('Worker URL is missing.'));

    const chainId =
      Number(selectedConfig?.__registry?.chainId || selectedConfig?.networkChainId || network?.id || 1) || 1;
    const { message, sessionId } = await adminWorkerPorts.siweLogin.prepareSiweLogin({
      workerUrl: baseUrl,
      address: account,
      sessionSlug: slug,
      sessionConfig: selectedConfig,
      chainId,
      // i18n-ignore: SIWE statement the wallet signs and the Worker verifies
      statement: 'Sign in to Context Engine.',
    });
    const providerObj = cryptoUtils._getProvider(provider || 'wagmi');
    const signer = new ethers.providers.Web3Provider(providerObj, 'any').getSigner();
    const signature = await signer.signMessage(message);

    const loginResp = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address: account,
        message,
        signature,
        sessionSlug: slug,
        ...(sessionId ? { sessionId } : {}),
      }),
    });
    const loginData = await loginResp.json().catch(() => ({}));
    return { loginResp, loginData };
  };

  const runDeniedAccessTest = async (key: any) => {
    setDeniedBusy(true);
    setDeniedStatus(tr('Testing {test} (expect 403)…', { test: key }));
    try {
      const { loginResp, loginData } = await attemptWorkerLogin();
      const loginError = adminWorkerPorts.siweLogin.createRemoteError({
        kind: 'worker_login',
        payload: loginData,
        status: loginResp.status,
      });
      if (loginResp.status === 403) {
        const detail = loginError?.reason || 'worker_auth_worker_login_failed';
        setDeniedResults((prev) => ({ ...prev, [key]: tr('OK (403 {detail})', { detail }) }));
        setDeniedStatus(tr('Expected 403 for {test}.', { test: key }));
        return;
      }
      if (loginResp.ok) {
        setDeniedResults((prev) => ({ ...prev, [key]: tr('FAILED (login succeeded)') }));
        setDeniedStatus(tr('Unexpectedly allowed login; gating may be misconfigured.'));
        return;
      }
      const detail = loginError?.message || tr('Worker login failed ({status}).', { status: loginResp.status });
      setDeniedResults((prev) => ({ ...prev, [key]: tr('FAILED ({detail})', { detail }) }));
      setDeniedStatus(detail);
    } catch (err: any) {
      const msg = adminWorkerPorts.siweLogin.getRemoteErrorMessage(err) || tr('Denied access test failed.');
      setDeniedResults((prev) => ({ ...prev, [key]: tr('FAILED ({detail})', { detail: msg }) }));
      setDeniedStatus(msg);
    } finally {
      setDeniedBusy(false);
    }
  };

  const handleSyncDefaultGate = async () => {
    setGateSyncBusy(true);
    setGateSyncStatus(tr('Updating default gate on-chain…'));
    setGateSyncResult(null);
    try {
      if (!selectedConfig) throw new Error(tr('Select a session first.'));
      if (!canAdminRegistry) throw new Error(tr('Connect the registry admin wallet to update gates.'));
      const registryChainId =
        Number(
          selectedConfig?.__registry?.registryChainId ||
            selectedConfig?.__registry?.chainId ||
            selectedConfig?.networkChainId ||
            0,
        ) || 0;
      if (!registryChainId) throw new Error(tr('Registry chain id is missing.'));
      const registrySlug = adminSessionRegistryPorts.reads.toRegistrySlug(selectedSlug);
      const sbtAddresses = dedupeSbtSelections(defaultGateDraft.sbts || []).map((entry: any) => entry.address);
      if (!sbtAddresses.length) throw new Error(tr('Provide at least one SBT address.'));
      const gateChainId =
        parseChainIdInput(defaultGateDraft.chainId) ||
        Number(selectedConfig?.networkChainId || selectedConfig?.__registry?.chainId || 0) ||
        0;
      const mode = normalizeGateMode(defaultGateDraft.mode) === 'all' ? 1 : 0;
      const result = await adminSessionRegistryPorts.writes.setResourceGatesOnChain({
        providerLike: provider,
        chainId: registryChainId,
        slug: registrySlug,
        gates: [
          {
            resourceKey: 'default',
            sbtAddresses,
            chainId: gateChainId,
            mode,
            perMemberLimit: 0,
          },
        ],
      });
      const txHash = toStr(result?.txs?.[0]?.hash).trim();
      if (txHash) {
        const txUrl = buildTxExplorerUrl(txHash, registryChainId);
        setGateSyncResult({
          label: tr('View tx {tx}…', { tx: txHash.slice(0, 12) }),
          href: txUrl,
        });
      }
      setGateConfigDirty(false);
      setGateSyncStatus(tr('Default gate updated on-chain.'));
    } catch (err: any) {
      setGateSyncResult(null);
      setGateSyncStatus(getErrorMessage(err, tr('Failed to update default gate.')));
    } finally {
      setGateSyncBusy(false);
    }
  };

  const { isWorkerCanonicalSession, hasRegistryEntry, canAdminWorker, canAdminRegistry } = resolveAdminCapabilities({
    account,
    sessionConfig: selectedConfig,
  });
  const { showAdminWorkerGroups, workerGroupsPanelTitle, workerGroupsPanelDescription } = adminCapabilityRoute;
  const sessionRecoveryMessage = resolveAdminSessionRecoveryMessage({ sessionCapabilities, hasRegistryEntry });
  const baseWorkerUrl = normalizeWorkerUrl(workerUrl);
  const canRunTests = !!baseWorkerUrl && !!account;
  const canRunHealthTest = !!baseWorkerUrl && (defaultGateIsEmpty || walletReady);
  // NOTE: For now we assume registry chain === session chain; split these if they diverge later.
  const testChainId =
    Number(selectedConfig?.__registry?.chainId || selectedConfig?.networkChainId || network?.id || 0) || 0;
  const testContext = { account, providerLike: provider, chainId: testChainId };
  const testSessionConfig = selectedConfig
    ? { ...selectedConfig, corsWorkerUrl: baseWorkerUrl || selectedConfigWorkerUrl || '' }
    : null;
  const {
    ensureSessionWorkerAttached: ensureAgentSessionWrappedWorkerAttached,
    handleConfigUpdated: handleAgentSessionWrappedConfigUpdated,
  } = useAdminAgentSessionWrappedConfigUpdate({
    selectedConfig,
    selectedSlug: normalizeSlug(selectedSlug),
    setSessions,
    providerLike: provider,
  });
  const ensureWorkerSessionConfig = useCallback(async () => {
    if (!selectedConfig) throw new Error(tr('Select a session first.'));
    if (!account) {
      if (toggleLoginModal) toggleLoginModal(true);
      throw new Error(tr('Connect the admin wallet to seed worker config.'));
    }
    const slug = normalizeSlug(selectedSlug);
    const baseUrl = normalizeWorkerUrl(baseWorkerUrl || selectedConfigWorkerUrl);
    if (!baseUrl) throw new Error(tr('Worker URL is missing.'));

    const configPayload = buildWorkerSessionConfigPayload({
      sessionConfig: selectedConfig,
      account,
      fallbackChainId: testChainId,
    });
    const requestBody = {
      sessionSlug: slug,
      adminAddress: configPayload.adminAddress || account,
      config: configPayload,
    };
    const { data } = await postSignedAdminRequest({
      action: 'set-config',
      body: requestBody,
      path: '/admin/set-config',
      chainId: testChainId,
      workerUrl: baseUrl,
    });
    const existingCachedConfig = getCachedSessionWorkerConfig({ slug, sessionConfig: selectedConfig }) || {};
    upsertCachedSessionWorkerConfig({
      slug,
      sessionConfig: selectedConfig,
      config: { ...existingCachedConfig, ...configPayload, corsWorkerUrl: baseUrl },
    });
    return { data, configPayload };
  }, [
    account,
    baseWorkerUrl,
    postSignedAdminRequest,
    selectedConfigWorkerUrl,
    selectedConfig,
    selectedSlug,
    testChainId,
    toggleLoginModal,
  ]);
  const withSessionConfigRetry = useCallback(
    async (run: any) => {
      try {
        return await run();
      } catch (err: any) {
        const message = toStr(getErrorMessage(err, '')).toLowerCase();
        if (!shouldSeedWorkerConfigFromError(message)) throw err;
        setTestStatus(tr('Worker config missing; seeding from selected session…'));
        await ensureWorkerSessionConfig();
        return run();
      }
    },
    [ensureWorkerSessionConfig],
  );

  const runWorkerHealthTest = async () => {
    const healthBase = normalizeWorkerUrl(baseWorkerUrl);
    if (!healthBase) {
      setTestStatus(tr('Worker URL is missing.'));
      return;
    }
    let unauthStatus = 0;
    let unauthError = '';
    setTestBusy(true);
    setTestStatus(tr('Testing /health…'));
    try {
      const unauthResp = await fetch(`${healthBase}/health`, { method: 'GET' });
      const unauthData = await unauthResp.json().catch(() => ({}));
      unauthStatus = Number(unauthResp.status || 0) || 0;
      unauthError = toStr(unauthData?.error).trim();
      if (unauthResp.ok) {
        setTestResults((prev) => ({
          ...prev,
          health: unauthData?.ts
            ? tr('OK ({detail})', { detail: new Date(unauthData.ts).toISOString() })
            : tr('OK (healthy)'),
        }));
        setTestStatus(tr('Health check succeeded.'));
        return;
      }
      if (unauthResp.status === 401 || unauthResp.status === 403) {
        const detail = unauthError;
        const authRequired = detail ? tr('Auth required: {detail}', { detail }) : tr('Auth required');
        if (defaultGateIsEmpty) {
          if (!walletReady) {
            setTestResults((prev) => ({ ...prev, health: authRequired }));
            setTestStatus(tr('Health requires authentication; connect a wallet to verify.'));
            return;
          }
          // Fall through to authenticated /health (some deployments always gate /health).
        }
        if (!walletReady) {
          setTestResults((prev) => ({ ...prev, health: authRequired }));
          setTestStatus(tr('Connect a wallet to test /health for gated sessions.'));
          return;
        }
      }

      if (canAdminWorker) {
        try {
          await ensureWorkerSessionConfig();
        } catch (_) {
          // Fall through to withSessionConfigRetry for user-visible errors.
        }
      }
      const data = await withSessionConfigRetry(async () => {
        const resp = await adminWorkerPorts.adminAuth.fetchWorkerWithAuth(
          `${healthBase}/health`,
          {
            method: 'GET',
          },
          {
            sessionSlug: selectedSlug,
            context: testContext,
            workerUrl: baseWorkerUrl,
          },
        );
        const payload: Record<string, unknown> = await resp.json().catch(() => ({}));
        if (!resp.ok)
          throw new Error(
            String(payload?.error || tr('Health check failed ({status})', { status: String(resp.status) })),
          );
        return payload;
      });
      const health = data?.ts ? tr('OK ({detail})', { detail: new Date(data.ts).toISOString() }) : tr('OK (healthy)');
      setTestResults((prev) => ({ ...prev, health }));
      setTestStatus(tr('Health check succeeded.'));
    } catch (err: any) {
      const authMismatch = buildHealthAuthMismatchState({
        unauthStatus,
        unauthError,
        authError: getErrorMessage(err, ''),
      });
      if (authMismatch) {
        setTestResults((prev) => ({ ...prev, health: authMismatch.healthLabel }));
        setTestStatus(authMismatch.statusMessage);
        return;
      }
      const message = addSessionConfigHint(getErrorMessage(err, tr('Health check failed.')));
      setTestResults((prev) => ({ ...prev, health: message }));
      setTestStatus(message);
    } finally {
      setTestBusy(false);
    }
  };

  const runWorkerAiTest = async () => {
    if (!baseWorkerUrl) {
      setTestStatus(tr('Worker URL is missing.'));
      return;
    }
    if (!account) {
      setTestStatus(tr('Connect a wallet to run the AI test.'));
      return;
    }
    setTestBusy(true);
    setTestStatus(tr('Testing AI proxy…'));
    try {
      if (canAdminWorker) {
        try {
          await ensureWorkerSessionConfig();
        } catch (_) {
          // Fall through to withSessionConfigRetry for user-visible errors.
        }
      }
      const { provider: providerMode, model } = resolveAdminAiTestModel(selectedConfig?.ai);

      const payload = {
        action: 'ai',
        provider: providerMode,
        ...(model ? { model } : {}),
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 8,
        temperature: 0,
      };

      const data = await withSessionConfigRetry(async () => {
        const resp = await adminWorkerPorts.adminAuth.fetchWorkerWithAuth(
          `${baseWorkerUrl}/ai`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          {
            sessionSlug: selectedSlug,
            context: testContext,
            workerUrl: baseWorkerUrl,
          },
        );
        const parsed: Record<string, unknown> = await resp.json().catch(() => ({}));
        if (!resp.ok)
          throw new Error(String(parsed?.error || tr('AI test failed ({status})', { status: String(resp.status) })));
        return parsed;
      });
      const preview = data?.completion || data?.content?.[0]?.text || 'ok';
      setTestResults((prev) => ({ ...prev, ai: tr('OK ({detail})', { detail: preview.slice(0, 80) }) }));
      setTestStatus(tr('AI test succeeded.'));
    } catch (err: any) {
      const msg = addSessionConfigHint(getErrorMessage(err, tr('AI test failed.')));
      setTestResults((prev) => ({ ...prev, ai: msg }));
      setTestStatus(msg);
    } finally {
      setTestBusy(false);
    }
  };

  const runWorkerArweaveTest = async () => {
    if (!baseWorkerUrl) {
      setTestStatus(tr('Worker URL is missing.'));
      return;
    }
    if (!account) {
      setTestStatus(tr('Connect a wallet to run the Arweave test.'));
      return;
    }
    setTestBusy(true);
    setTestStatus(tr('Testing Arweave upload…'));
    try {
      const payload = {
        type: 'admin-test',
        ts: new Date().toISOString(),
        slug: selectedSlug || 'general',
      };
      const txId = await withSessionConfigRetry(() =>
        adminArweavePort.uploadDataToArweave(payload, 'json', {
          sessionConfig: testSessionConfig,
          sessionSlug: selectedSlug,
          context: testContext,
          workerUrl: baseWorkerUrl,
          arweaveJwk: toStr(secrets.arweaveJwk).trim() || undefined,
        }),
      );
      const tx = String(txId || '').trim();
      const txLabel = tx ? tr('OK (tx {tx}…)', { tx: tx.slice(0, 12) }) : tr('OK');
      const txUrl = tx ? adminArweavePort.buildArweaveGatewayUrl(tx) : '';
      setTestResults((prev) => ({ ...prev, arweave: { label: txLabel, href: txUrl } }));
      setTestStatus(tr('Arweave upload succeeded.'));
    } catch (err: any) {
      const msg = addSessionConfigHint(getErrorMessage(err, tr('Arweave test failed.')));
      setTestResults((prev) => ({ ...prev, arweave: msg }));
      setTestStatus(msg);
    } finally {
      setTestBusy(false);
    }
  };

  const runWorkerFaucetTest = async () => {
    if (!baseWorkerUrl) {
      setTestStatus(tr('Worker URL is missing.'));
      return;
    }
    if (!account) {
      setTestStatus(tr('Connect a wallet to test the faucet.'));
      return;
    }
    const burnAddress = ethers.Wallet.createRandom().address;
    setTestBusy(true);
    setTestStatus(tr('Testing faucet transfer ({address})…', { address: shortAddress(burnAddress) }));
    try {
      const data = await withSessionConfigRetry(async () => {
        const resp = await adminWorkerPorts.adminAuth.fetchWorkerWithAuth(
          `${baseWorkerUrl}/`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'request_test_eth',
              address: burnAddress,
              amountEth: '0.0000001',
            }),
          },
          {
            sessionSlug: selectedSlug,
            context: testContext,
            workerUrl: baseWorkerUrl,
          },
        );
        const parsed: Record<string, unknown> = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const details = [
            parsed?.error,
            parsed?.rpcUrl ? `rpc=${parsed.rpcUrl}` : '',
            parsed?.chainId ? `rpcChainId=${parsed.chainId}` : '',
            parsed?.registryChainId ? `registryChainId=${parsed.registryChainId}` : '',
            parsed?.networkChainId ? `networkChainId=${parsed.networkChainId}` : '',
            parsed?.faucetChainId ? `faucetChainId=${parsed.faucetChainId}` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          throw new Error(details || tr('Faucet test failed ({status})', { status: String(resp.status) }));
        }
        return parsed;
      });
      const hash = toStr(data?.txHash).trim();
      const label = hash
        ? tr('OK (tx {tx}…)', { tx: hash.slice(0, 12) })
        : tr('OK (sent to {address})', { address: shortAddress(burnAddress) });
      const txUrl = hash ? buildTxExplorerUrl(hash, testChainId) : '';
      setTestResults((prev) => ({ ...prev, faucet: { label, href: txUrl } }));
      setTestStatus(tr('Faucet test succeeded.'));
    } catch (err: any) {
      const msg = addSessionConfigHint(getErrorMessage(err, tr('Faucet test failed.')));
      setTestResults((prev) => ({ ...prev, faucet: msg }));
      setTestStatus(msg);
    } finally {
      setTestBusy(false);
    }
  };

  const runLitEncryptTest = async () => {
    try {
      setLitTestStatus(tr('Encrypting with Lit…'));
      setLitTestBusy(true);
      setLitTestDecrypted('');
      if (!groupMetadata) throw new Error(tr('Select a session first.'));
      if (!account) {
        if (toggleLoginModal) toggleLoginModal(true);
        throw new Error(tr('Connect a wallet to run the Lit test.'));
      }
      const hooks = getGlobalLitHooks();
      if (!hooks || typeof hooks.saveKey !== 'function') {
        throw new Error(tr('Lit hooks not initialized.'));
      }
      const litNetwork = toStr(hooks?.litNetwork).trim() || 'chipotle';
      const gate = resolveDefaultGateFromConfig(groupMetadata);
      if (!gate.sbtAddresses.length) {
        throw new Error(tr('Default gate has no SBT addresses.'));
      }
      const chainId =
        gate.chainId ||
        Number(groupMetadata?.networkChainId || groupMetadata?.__registry?.chainId || network?.id || 0) ||
        null;
      const litChain = resolveLitChain({ chainId });
      const accessConditions = buildSbtAccessControlConditions({
        sbtAddresses: gate.sbtAddresses,
        chainId,
        litChain,
        mode: gate.mode,
      });
      const value = toStr(litTestValue).trim() || `lit-test-${Date.now()}`;
      const envelope = await cryptoUtils.encryptEnvelopeValue(value, {
        providerLike: provider,
        account,
        chainId,
        contextLabel: `lit-test:${normalizeSlug(selectedSlug) || 'general'}`,
        lit: {
          saveKey: hooks.saveKey,
          accessControlConditions: accessConditions,
          chain: litChain,
          litNetwork,
          providerLike: provider,
        },
      });
      setLitTestEnvelope(envelope);
      setLitTestStatus(tr('Encrypted. Click decrypt to verify.'));
    } catch (err: any) {
      setLitTestStatus(getErrorMessage(err, tr('Lit encryption failed.')));
    } finally {
      setLitTestBusy(false);
    }
  };

  const runLitDecryptTest = async () => {
    try {
      setLitTestStatus(tr('Decrypting…'));
      setLitTestBusy(true);
      if (!litTestEnvelope) throw new Error(tr('Run encrypt first to generate an envelope.'));
      if (!account) {
        if (toggleLoginModal) toggleLoginModal(true);
        throw new Error(tr('Connect a wallet to decrypt.'));
      }
      const hooks = getGlobalLitHooks();
      if (!hooks || typeof hooks.getKey !== 'function') {
        throw new Error(tr('Lit hooks not initialized.'));
      }
      const litNetwork = toStr(hooks?.litNetwork).trim() || 'chipotle';
      const chainId =
        Number(groupMetadata?.networkChainId || groupMetadata?.__registry?.chainId || network?.id || 0) || null;
      const decrypted = await cryptoUtils.decryptEnvelopeValue(litTestEnvelope, {
        account,
        chainId,
        providerLike: provider,
        litOpts: { getKey: hooks.getKey, litNetwork, providerLike: provider },
      });
      const text = decrypted == null ? '' : String(decrypted);
      setLitTestDecrypted(text);
      setLitTestStatus(text ? tr('Decrypted.') : tr('Decrypted (empty).'));
    } catch (err: any) {
      setLitTestStatus(getErrorMessage(err, tr('Lit decrypt failed.')));
    } finally {
      setLitTestBusy(false);
    }
  };

  const selectedSlugLabel = normalizeSlug(selectedSlug) || 'general';
  const selectedSessionName =
    toStr(groupMetadata?.sessionName || selectedConfig?.sessionName).trim() ||
    (selectedConfig ? selectedSlugLabel : tr('No session selected'));
  const sessionUrl = getAdminSessionDisplayUrl({
    workerOrigin: isWorkerCanonicalSession ? exactSelectedConfigWorkerUrl : '',
    selectedSlug: selectedSlugLabel,
    selectedConfig,
    groupMetadata,
  });
  const metadataSlugValue = normalizeSlug(groupMetadata?.slug) || '';
  const metadataSlugDisplay = metadataSlugValue || 'general';
  const metadataSessionUrl = groupMetadata ? buildSessionUrl(metadataSlugValue, { allowGeneral: true }) : '';
  const metadataAdminAddress = toStr(
    groupMetadata?.__registry?.adminAddress || groupMetadata?.adminAddress || '',
  ).trim();
  const metadataAdminUrl = buildUserPageUrl(metadataAdminAddress);
  const metadataUriValue = toStr(groupMetadata?.__registry?.metadataURI || '').trim();
  const metadataUriUrl = metadataUriValue
    ? adminArweavePort.normalizeArweaveUrl(metadataUriValue, { contextLabel: 'admin_metadata_uri' }) || metadataUriValue
    : '';
  const metadataLoadState =
    toStr(groupMetadata?.__registry?.metadataLoadState).trim() || (metadataUriValue ? 'loaded' : 'none');
  const metadataDefaultedContractKeys = Array.isArray(groupMetadata?.__registry?.metadataDefaultedContractKeys)
    ? groupMetadata.__registry.metadataDefaultedContractKeys.map((key: any) => toStr(key).trim()).filter(Boolean)
    : [];
  const metadataContractsNeedVerification =
    metadataLoadState === 'unavailable' && metadataDefaultedContractKeys.length > 0;
  const metadataLoadStateLabel = (() => {
    if (metadataLoadState === 'loaded') return tr('Loaded from session metadata');
    if (metadataLoadState === 'unavailable') return tr('Metadata unavailable; contracts below may be chain defaults');
    return tr('No registry metadata URI configured');
  })();
  // The Settings part edits a Worker-hosted session on the same Session Worker, and an on-chain one through the
  // registry, so it names no Worker for it.
  const settingsEditable = sessionCapabilities.isWorkerCanonical || sessionCapabilities.usesChainMetadata;
  const settingsWorker = sessionCapabilities.isWorkerCanonical ? exactSelectedConfigWorkerUrl : '';
  const part = readConsolePart();
  // What Content shows; Questions is the settings page's own section, so it opens that page too.
  const contentItems = (
    [
      ['questions', tr('Questions'), settingsEditable],
      ['groups', tr('Groups'), showAdminWorkerGroups],
      ['hidden', tr('Hide questions or surveys'), !!selectedConfig && isWorkerCanonicalSession],
      [
        'opening',
        tr('Interview opening'),
        canAdminWorker && !!groupMetadata && interviewOpeningRefreshable(groupMetadata.interviewMode),
      ],
      ['chats', tr('Session Agent chats'), !!selectedConfig && isWorkerCanonicalSession],
      ['drafts', tr('AI draft text'), !!selectedConfig && isWorkerCanonicalSession],
      ['wrapped', tr('Agent Session Wrapped'), true],
    ] as const
  ).filter(([, , shown]) => shown);
  const contentWanted = contentChoice || readConsoleOpen();
  const contentItem = contentItems.some(([key]) => key === contentWanted) ? contentWanted : contentItems[0]?.[0] || '';
  const showsQuestions = part === 'content' && contentItem === 'questions';
  const showPart = (next: ConsolePart, item = '') => {
    const url = new URL(window.location.href);
    url.searchParams.set('part', next);
    if (item) url.searchParams.set('open', item);
    else url.searchParams.delete('open');
    window.history.replaceState(window.history.state, '', url.toString());
    if (next === 'content') setContentChoice(item);
    if (next === 'hosting' && item) setOpenRows((rows) => ({ ...rows, [item]: true }));
    setPartShown(next);
  };
  const showsGroups = part === 'content' && contentItem === 'groups';
  useEffect(() => {
    if (part === 'settings' || showsQuestions) setSettingsOpened(true);
    if (showsGroups) setGroupsOpened(true);
  }, [part, showsQuestions, showsGroups]);
  const workerRelease = useWorkerRelease(baseWorkerUrl || selectedConfigWorkerUrl, normalizeSlug(selectedSlug));
  const workerUpdate = workerRelease.plan?.update?.release || '';
  const workerVersionStatus = !(baseWorkerUrl || selectedConfigWorkerUrl)
    ? tr('Worker URL is missing.')
    : !workerRelease.capabilities
      ? tr('Checking…')
      : workerRelease.capabilities.unavailable
        ? tr('Not reached')
        : [
            tr('Release {release}', { release: workerRelease.capabilities.release || tr('Not reported') }),
            workerUpdate ? tr('{release} available', { release: workerUpdate }) : '',
          ]
            .filter(Boolean)
            .join(' · ');
  const partNotices = workerUpdate
    ? { hosting: tr('Worker update available: {release}', { release: workerUpdate }) }
    : {};
  const applyWorkerSettings = (patch: Record<string, unknown>, savedTo: string) => {
    const initial = initialWorkerCanonicalConfigRef.current;
    if (!savedTo || savedTo !== exactSelectedConfigWorkerUrl) return;
    if (
      initial &&
      normalizeSlug(initial.slug) === normalizeSlug(selectedSlug) &&
      normalizeWorkerUrl(initial.corsWorkerUrl) === savedTo &&
      initial.sessionId === selectedConfig?.sessionId
    )
      initialWorkerCanonicalConfigRef.current = { ...initial, ...patch };
    handleAgentSessionWrappedConfigUpdated({ configPatch: patch, workerUrl: savedTo });
  };
  const saveAdminRoles = async (address: string, role: AdminRoleChoice) => {
    const savedTo = exactSelectedConfigWorkerUrl;
    if (!savedTo) throw new Error(tr('Worker URL is missing.'));
    // Admin lists are replaced whole. Always start from the same session’s current list.
    const held = await fetchSessionSettingsBootstrap({
      sessionSlug: normalizeSlug(selectedSlug),
      workerOrigin: savedTo,
    })
      .then(({ config }) => (config && !config.privateSession && config.adminAddress ? config : null))
      .catch(() => null);
    if (
      !held ||
      !selectedWorkerSessionId ||
      resolveWorkerCanonicalSessionIdHex(held) !== selectedWorkerSessionId ||
      toStr(held.adminAddress).toLowerCase() !== toStr(selectedConfig?.adminAddress).toLowerCase()
    ) {
      throw new Error(tr('Could not refresh the admin list. Reopen this session and try again.'));
    }
    const patch = adminRolePatch(held, address, role);
    if (Object.keys(patch).length)
      await postSignedAdminRequest({
        action: 'set-config',
        path: '/admin/set-config',
        workerUrl: savedTo,
        body: { sessionSlug: normalizeSlug(selectedSlug), config: patch },
      });
    // What the page shows afterwards is the Worker's lists with the change, whether or not they needed one.
    applyWorkerSettings(
      {
        adminAddresses: held.adminAddresses || [],
        resultsAdminAddresses: held.resultsAdminAddresses || [],
        ...patch,
      },
      savedTo,
    );
    setSettingsRevision((revision) => revision + 1);
    notify.success(tr('Admins saved.'));
  };
  const rowOpen = (key: string) => openRows[key] ?? (key === 'workerVersion' || key === readConsoleOpen());
  const toggleRow = (key: string) => setOpenRows((rows) => ({ ...rows, [key]: !rowOpen(key) }));
  const toggleSection = toggleRow;
  const metadataOpen = rowOpen('metadata');
  const defaultGateOpen = rowOpen('defaultGate');
  const workerSecretsOpen = rowOpen('workerSecrets');
  const testsOpen = rowOpen('tests');
  const renderInfoTooltip = (id: string, content: React.ReactNode) => {
    if (!content) return null;
    return (
      <>
        <FontAwesomeIcon icon={faQuestionCircle} className={styles.tooltip} id={id} />
        <CETooltip placement="right" trigger="hover focus click" target={id} className={styles.tooltipBubble}>
          {content}
        </CETooltip>
      </>
    );
  };
  const handleTranscribeTestTextChange = useCallback((next: string) => {
    setTranscribeText(next);
    const trimmed = toStr(next).trim();
    setTestResults((prev) => ({
      ...prev,
      transcribe: trimmed ? tr('OK ({detail})', { detail: trimmed.slice(0, 80) }) : '',
    }));
  }, []);
  const handleCopyRawMetadata = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!groupMetadata) return;
      // The JSON shown beside the button, selected to copy by hand where copying is refused.
      const shown = event.currentTarget.nextElementSibling;
      void copyText(JSON.stringify(groupMetadata, null, 2)).then((copied) => {
        if (!copied) {
          selectText(shown);
          notify.error(tr("Copying isn't allowed here, so the raw metadata is selected. Copy it yourself."));
          return;
        }
        setCopiedRawMetadataJson(true);
        if (rawMetadataCopyResetRef.current) clearTimeout(rawMetadataCopyResetRef.current);
        rawMetadataCopyResetRef.current = setTimeout(() => {
          setCopiedRawMetadataJson(false);
        }, 1500);
        notify.success(tr('Copied metadata JSON'));
      });
    },
    [groupMetadata],
  );

  return (
    <div className={styles.adminPage}>
      <header className={layout.header}>
        <div className={layout.headerTitle}>
          <h1>{tr('Session Admin')}</h1>
          {renderInfoTooltip(
            'admin-session-title-tip',
            tr('Pick the session, then share it, set it up, and look after its Worker, all in one place.'),
          )}
        </div>
        <div className={layout.headerSession}>
          {availableSessions.length > 0 && !pinWorkerSession ? (
            <Input
              type="select"
              value={selectedSlug}
              aria-label={tr('Session')}
              data-testid={E2E_TESTIDS.ADMIN_SESSION_SELECT}
              className={styles.heroCardSelect}
              onChange={(e: any) => {
                setIgnoreRequestedSession(true);
                setSelectedSlug(e.target.value);
              }}
            >
              {!selectedSlug && requestedSessionRaw && (
                <option value="" disabled>
                  {tr('Requested: {session}', { session: requestedSessionRaw })}
                </option>
              )}
              {availableSessions.map(([slug, rawCfg]) => {
                const cfg = asAdminSessionConfig(rawCfg);
                return (
                  <option key={slug} value={slug}>
                    {slug || 'general'}
                    {cfg.sessionName ? ` — ${cfg.sessionName}` : ''}
                  </option>
                );
              })}
            </Input>
          ) : (
            <strong className={styles.heroStatValue}>{selectedSessionName}</strong>
          )}
        </div>
        <div className={layout.headerActions}>
          {hasOlderSessions && (
            <Button
              size="sm"
              color="secondary"
              outline
              className={styles.actionButton}
              onClick={handleLoadOlderSessions}
              disabled={sessionsRefreshBusy}
              data-testid="ce-admin-load-older"
            >
              {tr('Load older')}
            </Button>
          )}
          <button
            type="button"
            className={styles.heroCardIconButton}
            onClick={handleRefreshSessions}
            disabled={sessionsRefreshBusy}
            aria-label={tr('Refresh sessions')}
            title={tr('Refresh sessions')}
          >
            <FontAwesomeIcon icon={faSync} spin={sessionsRefreshBusy} />
          </button>
          {sessionUrl ? (
            <a
              href={sessionUrl}
              target="_blank"
              rel="noreferrer"
              className={styles.heroStatExternalLink}
              aria-label={tr('Open session')}
              title={tr('Open {name}', { name: selectedSessionName })}
            >
              <FontAwesomeIcon icon={faExternalLinkAlt} />
            </a>
          ) : null}
        </div>
        {account && (
          <div className={`${styles.connectionBadge} ${styles.connectionBadgeActive}`}>
            {tr('Connected · {address}', { address: shortAddress(account) })}
          </div>
        )}
        <div className={layout.headerNotes}>
          {!availableSessions.length && !selectedConfig && (
            <div className={styles.warningNote}>
              {requestedChainId
                ? tr('No sessions found in the registry for chain {chain}.', { chain: requestedChainId })
                : tr('No sessions found in the registry.')}
            </div>
          )}
          {sessionsRefreshStatus && <div className={styles.statusNote}>{sessionsRefreshStatus}</div>}
          {sessionLookupStatus && <div className={styles.warningNote}>{sessionLookupStatus}</div>}
          {!!selectedConfig && account && !(canAdminWorker || canAdminRegistry) && (
            <div className={styles.warningNote} data-testid={E2E_TESTIDS.ADMIN_NOT_ADMIN_WARNING}>
              {tr('You are not the admin for this session; actions are disabled.')}
            </div>
          )}
          {corsPatchStatus && <div className={styles.statusNote}>{corsPatchStatus}</div>}
          {selectedConfig && sessionRecoveryMessage && (
            <div className={styles.warningNote}>{sessionRecoveryMessage}</div>
          )}
        </div>
      </header>

      <AdminConsoleTabs part={part} onShow={showPart} notices={partNotices} />
      <div
        className={styles.sectionStack}
        role="tabpanel"
        id="ce-admin-part"
        aria-labelledby={`ce-admin-part-${part}`}
        data-part={part}
      >
        {part === 'overview' && selectedConfig ? (
          <AdminOverview
            sessionConfig={selectedConfig}
            sessionSlug={normalizeSlug(selectedSlug)}
            sessionId={selectedWorkerSessionId}
            sessionUrl={sessionUrl}
            workerUrl={settingsWorker || baseWorkerUrl || selectedConfigWorkerUrl}
            canReadCounts={canAdminWorker && !!settingsWorker}
            provider={provider}
            account={account || ''}
            worker={workerRelease}
            onShow={showPart}
          />
        ) : null}
        {part === 'share' ? (
          <div className={styles.widePanel} data-testid="ce-admin-share">
            {sessionUrl ? (
              <SessionJoinPanel
                layout="page"
                sessionUrl={sessionUrl}
                workerUrl={workerUrl}
                sessionConfig={selectedConfig}
                isAdmin
              />
            ) : null}
          </div>
        ) : null}
        {part === 'admins' ? (
          <AdminAdminsPanel
            key={JSON.stringify([selectedSlug, exactSelectedConfigWorkerUrl, selectedWorkerSessionId])}
            sessionConfig={selectedConfig}
            account={account || ''}
            canChange={canAdminWorker && isWorkerCanonicalSession && !!exactSelectedConfigWorkerUrl}
            takesResultsAdmins={workerTakesResultsAdmins(selectedConfig)}
            onSave={saveAdminRoles}
          />
        ) : null}
        {part === 'content' ? (
          <nav className={layout.sideList} aria-label={tr('Content')}>
            {contentItems.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={layout.sideItem}
                aria-current={contentItem === key ? 'true' : undefined}
                data-testid={`ce-admin-content-${key}`}
                onClick={() => showPart('content', key)}
              >
                {label}
              </button>
            ))}
          </nav>
        ) : null}
        {/* One settings page serves Settings and Content's Questions, so an edit made in one is not lost in the
            other, and it stays mounted once opened, so its edits and a save under way outlast a look elsewhere. */}
        {part === 'settings' || showsQuestions || settingsOpened ? (
          <div
            className={part === 'content' ? layout.pane : styles.widePanel}
            data-testid="ce-admin-settings"
            hidden={part !== 'settings' && !showsQuestions}
          >
            {selectedConfig && settingsEditable ? (
              <Suspense fallback={<div className={styles.statusNote}>{tr('Loading settings...')}</div>}>
                <SessionSettingsPage
                  key={JSON.stringify([settingsWorker, normalizeSlug(selectedSlug), signedWorkerSessionId])}
                  embedded
                  show={showsQuestions ? 'questions' : 'settings'}
                  postSignedRequest={
                    canAdminWorker && settingsWorker
                      ? (args) => postSignedAdminRequest({ ...args, workerUrl: settingsWorker })
                      : undefined
                  }
                  onAccessSaved={(patch) => applyWorkerSettings(patch, settingsWorker)}
                  revision={settingsRevision}
                  onResultsAdminsSaved={(resultsAdminAddresses) =>
                    applyWorkerSettings({ resultsAdminAddresses }, settingsWorker)
                  }
                  account={toStr(account)}
                  provider={provider}
                  network={{ id: Number(network?.id) || undefined }}
                  toggleLoginModal={(open?: boolean) => toggleLoginModal?.(open)}
                  loginComplete={!!loginComplete}
                  sessionSlug={normalizeSlug(selectedSlug)}
                  sessionConfig={selectedConfig as Record<string, unknown>}
                  workerOrigin={settingsWorker}
                />
              </Suspense>
            ) : selectedConfig ? (
              <p className={styles.statusNote} data-testid="ce-admin-settings-unsupported">
                {tr('This session’s mode profile is missing or not supported, so its settings can’t be edited here.')}
              </p>
            ) : null}
          </div>
        ) : null}
        {/* Groups load with a signed request, so they wait until they are asked for; from then on they stay, as a
            password just shown for a group must not vanish at a look elsewhere. */}
        {showAdminWorkerGroups && (showsGroups || groupsOpened) ? (
          <div className={layout.pane} hidden={!showsGroups}>
            <AdminWorkerGroupsPanel
              voiceEnabled={showsGroups}
              canAdminWorker={canAdminWorker}
              sessionId={selectedWorkerSessionId}
              sessionConfig={selectedConfig}
              sessionSlug={normalizeSlug(selectedSlug)}
              workerUrl={sessionCapabilities.usesWorkerGroups ? exactSelectedConfigWorkerUrl : selectedConfigWorkerUrl}
              workerAuthContext={testContext}
              postSignedRequest={postSignedAdminRequest}
              title={workerGroupsPanelTitle}
              description={workerGroupsPanelDescription}
              autoLoad
              createFolded
            />
          </div>
        ) : null}
        {part === 'content' ? (
          <>
            {selectedConfig && isWorkerCanonicalSession ? (
              <div className={layout.pane} hidden={contentItem !== 'hidden'}>
                <AdminStorageVisibilityPanel
                  canAdminWorker={canAdminWorker}
                  sessionSlug={normalizeSlug(selectedSlug)}
                  postSignedRequest={postSignedAdminRequest}
                />
              </div>
            ) : null}

            {canAdminWorker && groupMetadata && interviewOpeningRefreshable(groupMetadata.interviewMode) ? (
              <section
                className={styles.panel}
                data-testid="ce-admin-interview-opening"
                hidden={contentItem !== 'opening'}
              >
                <div className={styles.panelTitle}>{tr('Interview opening')}</div>

                <AdminInterviewOpening
                  key={selectedSlug}
                  settings={groupMetadata?.interviewMode}
                  onRefresh={async () => {
                    const { data } = await postSignedAdminRequest({
                      action: 'refresh-interview-opening',
                      path: '/admin/refresh-interview-opening',
                      body: { sessionSlug: normalizeSlug(selectedSlug) },
                    });
                    return data;
                  }}
                />
              </section>
            ) : null}
            {selectedConfig && isWorkerCanonicalSession ? (
              <div className={layout.pane} hidden={contentItem !== 'chats'}>
                <AdminSessionAgentChatsPanel
                  key={JSON.stringify([baseWorkerUrl || selectedConfigWorkerUrl, selectedSlug, account])}
                  workerUrl={baseWorkerUrl || selectedConfigWorkerUrl}
                  sessionSlug={normalizeSlug(selectedSlug)}
                  sessionConfig={selectedConfig}
                  account={account || ''}
                  canAdminWorker={canAdminWorker}
                  postSignedRequest={postSignedAdminRequest}
                />
              </div>
            ) : null}
            {selectedConfig && isWorkerCanonicalSession ? (
              <div className={layout.pane} hidden={contentItem !== 'drafts'}>
                <AdminDraftTextPanel
                  workerUrl={baseWorkerUrl || selectedConfigWorkerUrl}
                  sessionSlug={normalizeSlug(selectedSlug)}
                  sessionConfig={selectedConfig}
                  canAdminWorker={canAdminWorker}
                />
              </div>
            ) : null}
            <div className={layout.pane} hidden={contentItem !== 'wrapped'}>
              <AdminAgentSessionWrappedPanel
                canAdminWorker={canAdminWorker}
                sessionConfig={selectedConfig}
                sessionSlug={normalizeSlug(selectedSlug)}
                sessionWorkerUrl={agentSessionWrappedWorkerUrl}
                postSignedRequest={postSignedAdminRequest}
                ensureSessionWorkerAttached={ensureAgentSessionWrappedWorkerAttached}
                onConfigUpdated={handleAgentSessionWrappedConfigUpdated}
              />
            </div>
          </>
        ) : null}
        {part === 'hosting' ? (
          <div className={styles.rowList}>
            <AdminFoldRow
              id="workerVersion"
              title={tr('Worker version')}
              status={workerVersionStatus}
              notice={partNotices.hosting || ''}
              open={rowOpen('workerVersion')}
              onToggle={() => toggleRow('workerVersion')}
            >
              <AdminWorkerCapabilities
                workerUrl={baseWorkerUrl || selectedConfigWorkerUrl}
                sessionSlug={normalizeSlug(selectedSlug)}
                canAdminWorker={canAdminWorker}
                postSignedRequest={postSignedAdminRequest}
                adminAccess={
                  isWorkerCanonicalSession &&
                  exactSelectedConfigWorkerUrl &&
                  exactSelectedConfigWorkerUrl === (baseWorkerUrl || selectedConfigWorkerUrl)
                    ? { sessionConfig: selectedConfig, account: account || '', onSave: saveAdminRoles }
                    : undefined
                }
                onUpdated={workerRelease.noteUpdated}
              />
            </AdminFoldRow>
            <AdminFoldRow
              id="backup"
              title={tr('Backup & restore')}
              status={tr('Download, recovery key, restore')}
              open={rowOpen('backup')}
              onToggle={() => toggleRow('backup')}
            >
              <AdminSessionBackupPanel
                key={JSON.stringify([
                  baseWorkerUrl || selectedConfigWorkerUrl,
                  selectedSlug,
                  signedWorkerSessionId,
                  account,
                ])}
                workerUrl={baseWorkerUrl || selectedConfigWorkerUrl}
                sessionSlug={normalizeSlug(selectedSlug)}
                account={account}
                canAdminWorker={canAdminWorker}
                postSignedRequest={postSignedAdminRequest}
              />
            </AdminFoldRow>
            <AdminFoldRow
              id="workerUrl"
              title={tr('Worker URL')}
              status={workerUrl || tr('No worker URL')}
              open={rowOpen('workerUrl')}
              onToggle={() => toggleRow('workerUrl')}
            >
              <section className={`${styles.panel} ${styles.widePanel}`} data-testid="ce-admin-worker">
                <div className={styles.heroSessionDetails}>
                  <div className={`${styles.heroSessionDetailRow} ${styles.heroSessionDetailRowAlignStart}`}>
                    <div className={styles.heroCardHeaderWithTooltip}>
                      <span className={styles.heroSessionDetailLabel}>{tr('Worker URL')}</span>
                      {(workerStatus || workerDebug) &&
                        renderInfoTooltip(
                          'admin-worker-url-tip',
                          <div className={styles.tooltipTextStack}>
                            {workerStatus && <div>{workerStatus}</div>}
                            {workerDebug && <div>{workerDebug}</div>}
                          </div>,
                        )}
                    </div>
                    {selectedConfig ? (
                      <div className={styles.heroSessionDetailBody}>
                        <div className={styles.heroWorkerRow}>
                          <div className={styles.heroCardInputShell}>
                            <Input
                              value={workerUrl}
                              placeholder="https://<worker-name>.<account-subdomain>.workers.dev/"
                              className={styles.heroCardInput}
                              readOnly={!workerUrlEditable}
                              onChange={workerUrlEditable ? (e: any) => setWorkerUrl(e.target.value) : undefined}
                            />
                            <div className={styles.heroCardInputActions}>
                              {workerUrl && (
                                <button
                                  type="button"
                                  className={`${styles.heroCardInputActionButton} ${styles.heroCardInputIconButton}`}
                                  onClick={(event) => {
                                    const field = event.currentTarget
                                      .closest(`.${styles.heroCardInputShell}`)
                                      ?.querySelector('input');
                                    void copyText(workerUrl).then((copied) => {
                                      if (copied) {
                                        notify.success(tr('Copied to clipboard'));
                                        return;
                                      }
                                      field?.focus();
                                      field?.select();
                                      notify.error(
                                        tr(
                                          "Copying isn't allowed here, so the worker URL is selected. Copy it yourself.",
                                        ),
                                      );
                                    });
                                  }}
                                  title={tr('Copy worker URL')}
                                  aria-label={tr('Copy worker URL')}
                                >
                                  <FontAwesomeIcon icon={faClipboard} />
                                </button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                color="secondary"
                                outline
                                className={`${styles.heroCardInputActionButton} ${styles.subtleActionButton}`}
                                onClick={() => {
                                  setShowTestsPanel(true);
                                  setOpenRows((rows) => ({ ...rows, tests: true }));
                                }}
                                disabled={!normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl)}
                                title={tr('Open the worker test panel')}
                              >
                                {tr('Test')}
                              </Button>
                              {canAdminWorker && (
                                <button
                                  type="button"
                                  className={`${styles.heroCardInputActionButton} ${styles.heroCardInputIconButton}`}
                                  onClick={() => setWorkerUrlEditable((prev: any) => !prev)}
                                  title={workerUrlEditable ? tr('Lock worker URL') : tr('Edit worker URL')}
                                  aria-label={workerUrlEditable ? tr('Lock worker URL') : tr('Edit worker URL')}
                                >
                                  <FontAwesomeIcon icon={faPen} />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className={styles.heroCardActionRow}>
                          <Button
                            size="sm"
                            color="secondary"
                            outline
                            className={`${styles.actionButton} ${styles.subtleActionButton}`}
                            onClick={() => setShowAllowlistEditor((prev: any) => !prev)}
                            title={
                              showAllowlistEditor
                                ? tr('Hide the CORS allowlist editor')
                                : tr('Show the CORS allowlist editor')
                            }
                          >
                            {tr('Allowlist')} <FontAwesomeIcon icon={showAllowlistEditor ? faCaretUp : faCaretDown} />
                          </Button>
                          {showAllowlistEditor && canAdminWorker && (
                            <>
                              <Button
                                size="sm"
                                color="secondary"
                                outline
                                className={styles.actionButton}
                                onClick={handleSaveAllowOrigins}
                                disabled={corsPatchBusy || !workerUrl || !allowOriginsHasChanges}
                                title={tr('Save the edited worker allowOrigins list')}
                              >
                                {corsPatchBusy ? tr('Saving allowlist…') : tr('Save allowlist')}
                              </Button>
                              <Button
                                size="sm"
                                color="secondary"
                                outline
                                className={`${styles.actionButton} ${styles.subtleActionButton}`}
                                onClick={handleAddRecommendedAllowOrigins}
                                disabled={corsPatchBusy}
                                title={tr(
                                  'Append the current browser origin and the stable default allowlist to the draft',
                                )}
                              >
                                {tr('Add recommended origins')}
                              </Button>
                            </>
                          )}
                        </div>
                        {showAllowlistEditor && (
                          <div className={styles.heroAllowlistEditor}>
                            <div className={styles.heroAllowlistHeader}>
                              <Label htmlFor="admin-worker-allow-origins" className={styles.heroAllowlistLabel}>
                                {tr('CORS allowlist')}
                              </Label>
                              <span className={styles.heroAllowlistMeta}>
                                {normalizedAllowOriginsDraft.length
                                  ? trPlural(normalizedAllowOriginsDraft.length, '{count} origin', '{count} origins', {
                                      count: normalizedAllowOriginsDraft.length,
                                    })
                                  : tr('Open CORS')}
                              </span>
                            </div>
                            <Input
                              id="admin-worker-allow-origins"
                              type="textarea"
                              value={allowOriginsDraft}
                              onChange={handleAllowOriginsDraftChange}
                              readOnly={!canAdminWorker}
                              // i18n-ignore: example origins
                              placeholder={'https://app.example\nhttp://localhost:3001'}
                              className={styles.heroAllowlistInput}
                            />
                            {!normalizedAllowOriginsDraft.length && (
                              <div className={styles.warningNote}>
                                {tr('Empty allowlist: saving this draft keeps CORS open for any browser origin.')}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className={styles.heroSessionDetailValueGroup}>
                        <strong className={styles.heroStatValue}>{tr('No worker URL')}</strong>
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </AdminFoldRow>
            <AdminPageWorkerSecretsPanel
              workerSecretsOpen={workerSecretsOpen}
              onToggle={() => toggleSection('workerSecrets')}
              canAdminWorker={canAdminWorker}
              selectedConfig={selectedConfig}
              workerUrl={workerUrl}
              selectedConfigWorkerUrl={selectedConfigWorkerUrl}
              secretPresenceMessage={secretPresenceMessage}
              secretPresenceStatus={secretPresenceStatus}
              refreshSecretPresence={refreshSecretPresence}
              openSecretCards={openSecretCards}
              setOpenSecretCards={setOpenSecretCards}
              secrets={secrets}
              clearedSecretKeys={clearedSecretKeys}
              storedSecretPresence={storedSecretPresence}
              workerSecretsDirty={workerSecretsDirty}
              handleSecretChange={handleSecretChange}
              handleClearSecret={handleClearSecret}
              arweaveResource={arweaveResource}
              faucetResource={faucetResource}
              litResource={litResource}
              litResourceLabel={litResourceLabel}
              litAuthorityControls={
                <AdminLitAuthorityControls
                  key={JSON.stringify([
                    normalizeSlug(selectedSlug),
                    normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl),
                    account,
                    signedWorkerSessionId,
                    sessionCapabilities.authorityMode,
                    Number(selectedConfig?.__registry?.chainId || selectedConfig?.networkChainId || network?.id || 1) ||
                      1,
                  ])}
                  canAdminWorker={canAdminWorker && !!selectedConfig}
                  hasUnsavedChanges={workerSecretsDirty}
                  workerSupportsFreshAuthority={litResource.supportsFreshAuthority}
                  sessionSlug={normalizeSlug(selectedSlug)}
                  workerUrl={normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl)}
                  postSignedRequest={postSignedAdminRequest}
                  onProvisioned={() => {
                    // Do not let an old key retained in the form override the newly provisioned Worker key.
                    setSecrets((previous) => ({
                      ...previous,
                      litAccountApiKey:
                        previous.litAccountApiKey === secrets.litAccountApiKey ? '' : previous.litAccountApiKey,
                      litUsageApiKey: previous.litUsageApiKey === secrets.litUsageApiKey ? '' : previous.litUsageApiKey,
                    }));
                    return refreshLitResource({ includeSignedStatus: false });
                  }}
                />
              }
              refreshArweaveResource={refreshArweaveResource}
              refreshFaucetResource={refreshFaucetResource}
              refreshLitResource={refreshLitResource}
              handleSaveWorkerSecrets={handleSaveWorkerSecrets}
              saveStatus={saveStatus}
              chainStatus={chainStatus}
              visibleCardKeys={sessionCapabilities.adminSecretCardKeys}
            />
            <AdminFoldRow
              id="diagnostics"
              title={tr('Session diagnostics')}
              open={rowOpen('diagnostics')}
              onToggle={() => toggleRow('diagnostics')}
            >
              <AdminSessionDiagnostics
                workerUrl={baseWorkerUrl || selectedConfigWorkerUrl}
                sessionSlug={normalizeSlug(selectedSlug)}
                sessionId={signedWorkerSessionId}
                account={account}
                canAdminWorker={canAdminWorker}
                workerAuthContext={testContext}
              />
            </AdminFoldRow>
            <section className={`${styles.panel} ${styles.metadataPanel}`}>
              <div className={styles.panelHeader}>
                <div className={styles.panelTitleGroup}>
                  <div className={styles.panelTitleRow}>
                    <div className={styles.panelTitle}>{tr('Session metadata')}</div>
                    {renderInfoTooltip('admin-metadata-tip', tr('Review the canonical session config.'))}
                  </div>
                </div>
                <Button
                  size="sm"
                  color="secondary"
                  outline
                  className={styles.collapseToggle}
                  onClick={() => toggleSection('metadata')}
                  aria-label={tr('Toggle Session metadata section')}
                >
                  <FontAwesomeIcon icon={metadataOpen ? faCaretUp : faCaretDown} />
                </Button>
              </div>
              {!groupMetadata && (
                <div className={styles.warningNote}>
                  {sessionCapabilities.isWorkerCanonical
                    ? tr('No canonical Session Worker config was loaded. Restore the Worker URL and retry.')
                    : tr(
                        'No metadata found for this session yet. Register the session on-chain or select a legacy demo session.',
                      )}
                </div>
              )}
              {metadataOpen && groupMetadata && (
                <>
                  <AdminPageSessionMetadataSummary
                    groupMetadata={groupMetadata}
                    isWorkerCanonical={sessionCapabilities.isWorkerCanonical}
                    workerUrl={baseWorkerUrl || selectedConfigWorkerUrl}
                    allowedOriginCount={effectiveWorkerAllowOrigins.length}
                    allowedOriginsReported={effectiveWorkerCorsState.reported}
                    metadataSlugDisplay={metadataSlugDisplay}
                    metadataSessionUrl={metadataSessionUrl}
                    metadataAdminAddress={metadataAdminAddress}
                    metadataAdminUrl={metadataAdminUrl}
                    metadataUriValue={metadataUriValue}
                    metadataUriUrl={metadataUriUrl}
                    metadataLoadStateLabel={metadataLoadStateLabel}
                  />
                  {sessionCapabilities.usesChainMetadata && metadataContractsNeedVerification && (
                    <div className={styles.warningNote}>
                      {tr(
                        'Session metadata could not be loaded, so the contract addresses below are currently synthesized from chain defaults. Verify them before publishing any metadata update.',
                      )}
                    </div>
                  )}
                  <div className={styles.metadataJsonSection}>
                    <div className={styles.resultBoxLabel}>{tr('Raw metadata')}</div>
                    <JsonPanel
                      onCopy={handleCopyRawMetadata}
                      copied={copiedRawMetadataJson}
                      copyTitle={tr('Copy raw metadata JSON')}
                      as="pre"
                      contentProps={{ className: styles.metadataJsonContent }}
                      className={styles.metadataJsonPanel}
                    >
                      {JSON.stringify(groupMetadata, null, 2)}
                    </JsonPanel>
                  </div>
                </>
              )}
              {!!Object.keys(encryptedFields || {}).length && (
                <>
                  <div className={styles.panelHeader}>
                    <div className={styles.panelSubtitle} style={{ margin: 0 }}>
                      {tr('Encrypted fields')}
                    </div>
                    <Button
                      size="sm"
                      color="secondary"
                      outline
                      onClick={handleDecryptEncryptedFields}
                      disabled={decryptFieldsBusy || !walletReady}
                      title={
                        !walletReady
                          ? tr('Connect a wallet to decrypt fields')
                          : tr('Decrypt fields (wallet signature prompts)')
                      }
                    >
                      {decryptFieldsBusy ? tr('Decrypting…') : tr('Decrypt')}
                    </Button>
                  </div>
                  {!walletReady && (
                    <div className={styles.statusNote}>{tr('Connect a wallet to decrypt these fields.')}</div>
                  )}
                  <div className={styles.grid}>
                    {Object.entries(encryptedFields).map(([key]: any) => {
                      const resolved = decryptedFields[key] || {};
                      const decrypted = toStr(resolved.value);
                      const decryptedPreview = decrypted ? formatPreviewValue(decrypted) : null;
                      return (
                        <div
                          key={key}
                          className={`${styles.statusItem} ${!decryptedPreview ? styles.statusItemClickable : ''}`}
                          onClick={() => {
                            if (!decryptedPreview && !decryptFieldsBusy) handleDecryptEncryptedFields();
                          }}
                          role={!decryptedPreview ? 'button' : undefined}
                          title={
                            !decryptedPreview
                              ? walletReady
                                ? tr('Click to decrypt')
                                : tr('Connect wallet to decrypt')
                              : undefined
                          }
                        >
                          <span>{key}</span>
                          <span>{decryptedPreview || tr('[encrypted]')}</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </section>
            {selectedConfig && isWorkerCanonicalSession ? (
              <AdminFoldRow
                id="agentExport"
                title={tr('Session Agent export')}
                open={rowOpen('agentExport')}
                onToggle={() => toggleRow('agentExport')}
              >
                <AdminSessionAgentExportPanel
                  sessionSlug={normalizeSlug(selectedSlug)}
                  sessionConfig={selectedConfig}
                  canAdminWorker={canAdminWorker}
                  postSignedRequest={postSignedAdminRequest}
                />
              </AdminFoldRow>
            ) : null}
            {sessionCapabilities.isRegistryCanonical ? (
              <section className={`${styles.panel} ${styles.gatePanel}`}>
                <div className={styles.panelHeader}>
                  <div className={styles.panelTitleGroup}>
                    <div className={styles.panelTitleRow}>
                      <div className={styles.panelTitle}>{tr('On-chain default gate')}</div>
                      {renderInfoTooltip(
                        'admin-default-gate-tip',
                        tr('Match the default worker-auth gate to the session’s intended access model.'),
                      )}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    color="secondary"
                    outline
                    className={styles.collapseToggle}
                    onClick={() => toggleSection('defaultGate')}
                    aria-label={tr('Toggle On-chain default gate section')}
                  >
                    <FontAwesomeIcon icon={defaultGateOpen ? faCaretUp : faCaretDown} />
                  </Button>
                </div>
                {defaultGateOpen && (
                  <>
                    <div className={styles.formRow}>
                      <FormGroup>
                        <Label className={styles.gateLabelRow}>
                          <span>{tr('Default gate SBTs')}</span>
                          <Input
                            type="select"
                            value={defaultGateDraft.mode}
                            data-testid={E2E_TESTIDS.ADMIN_GATE_MODE_SELECT}
                            onChange={(e: any) => {
                              setDefaultGateTouched(true);
                              setGateConfigDirty(true);
                              setDefaultGateDraft((prev: any) => ({ ...prev, mode: e.target.value }));
                            }}
                            className={styles.gateModeSelect}
                          >
                            <option value="any">{tr('ANY')}</option>
                            <option value="all">{tr('ALL')}</option>
                          </Input>
                        </Label>
                        <SBTSelector
                          id="admin-default-gate-sbts"
                          label=""
                          selectedSBTs={dedupeSbtSelections(defaultGateDraft.sbts || [])}
                          onAddSBT={(sbt: any) => {
                            setDefaultGateTouched(true);
                            setGateConfigDirty(true);
                            setDefaultGateDraft((prev: any) => ({
                              ...prev,
                              sbts: dedupeSbtSelections([...(prev.sbts || []), sbt]),
                            }));
                          }}
                          onRemoveSBT={(address: any) => {
                            setDefaultGateTouched(true);
                            setGateConfigDirty(true);
                            setDefaultGateDraft((prev: any) => ({
                              ...prev,
                              sbts: dedupeSbtSelections(prev.sbts || []).filter(
                                (entry: any) => toStr(entry.address).toLowerCase() !== toStr(address).toLowerCase(),
                              ),
                            }));
                          }}
                          network={network}
                          chainId={
                            Number(
                              selectedConfig?.networkChainId || selectedConfig?.__registry?.chainId || network?.id || 0,
                            ) || null
                          }
                          sessionSlug={normalizeSlug(selectedSlug)}
                          variant="admin"
                          ensureLightSbtUniverse={ensureLightSbtUniverse}
                        />
                      </FormGroup>
                    </div>
                    <Button
                      color="primary"
                      className={styles.actionButton}
                      onClick={handleSyncDefaultGate}
                      data-testid={E2E_TESTIDS.ADMIN_GATE_UPDATE_BUTTON}
                      disabled={!canAdminRegistry || gateSyncBusy}
                      style={{ opacity: gateConfigDirty ? 1 : 0.5 }}
                    >
                      {tr('Update default gate on-chain')}
                    </Button>
                    {gateSyncStatus && (
                      <div className={styles.statusNote} data-testid={E2E_TESTIDS.ADMIN_GATE_STATUS}>
                        {gateSyncStatus}
                      </div>
                    )}
                    {gateSyncResult && <div className={styles.statusNote}>{renderAdminTestResult(gateSyncResult)}</div>}
                  </>
                )}
              </section>
            ) : null}
            {sessionCapabilities.usesOnChainSbt && !sessionCapabilities.isRegistryCanonical ? (
              <AdminFoldRow
                id="sbtGates"
                title={tr('Advanced on-chain access gates')}
                open={rowOpen('sbtGates')}
                onToggle={() => toggleRow('sbtGates')}
              >
                <section className={`${styles.panel} ${styles.gatePanel}`} data-testid="ce-admin-worker-sbt-gates">
                  <div className={styles.panelTitle}>{tr('Advanced on-chain access gates')}</div>
                  <div className={styles.statusNote}>
                    {tr(
                      'This Worker-owned session checks the SBT conditions in its validated profile. Gate editing is read-only here; update and republish the profile through the session wizard. No registry transaction is available.',
                    )}
                  </div>
                </section>
              </AdminFoldRow>
            ) : null}
            {showTestsPanel && (
              <AdminPageTestsPanel
                testsOpen={testsOpen}
                onCollapse={() => {
                  setShowTestsPanel(false);
                  setOpenRows((rows) => ({ ...rows, tests: false }));
                }}
                litTestValue={litTestValue}
                setLitTestValue={setLitTestValue}
                litTestBusy={litTestBusy}
                litTestEnvelope={litTestEnvelope}
                litTestStatus={litTestStatus}
                litTestDecrypted={litTestDecrypted}
                runLitEncryptTest={runLitEncryptTest}
                runLitDecryptTest={runLitDecryptTest}
                canRunTests={canRunTests}
                canRunHealthTest={canRunHealthTest}
                defaultGateIsEmpty={defaultGateIsEmpty}
                walletReady={walletReady}
                account={account}
                testBusy={testBusy}
                testResults={testResults}
                testStatus={testStatus}
                runWorkerHealthTest={runWorkerHealthTest}
                runWorkerAiTest={runWorkerAiTest}
                runWorkerArweaveTest={runWorkerArweaveTest}
                runWorkerFaucetTest={runWorkerFaucetTest}
                transcribeText={transcribeText}
                handleTranscribeTestTextChange={handleTranscribeTestTextChange}
                selectedSlug={selectedSlug}
                testSessionConfig={testSessionConfig}
                testContext={testContext}
                baseWorkerUrl={baseWorkerUrl}
                deniedBusy={deniedBusy}
                deniedStatus={deniedStatus}
                deniedResults={deniedResults}
                runDeniedAccessTest={runDeniedAccessTest}
                visibleTestKeys={sessionCapabilities.adminTestKeys}
                gateKind={sessionCapabilities.gateKind}
              />
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};

// Regression guard: route-only navigation reuses this element; remount the runtime so
// no action can retain the previous canonical worker identity.
const AdminPage = (props: AdminPageProps) => (
  <AdminPageRuntime key={buildAdminPageSessionIdentityKey(props)} {...props} />
);

export default AdminPage;
