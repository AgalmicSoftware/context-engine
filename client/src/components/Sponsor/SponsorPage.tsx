import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, FormGroup, Input, Label } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClipboard, faLock, faLockOpen, faPen } from '@fortawesome/free-solid-svg-icons';
import styles from '../Admin/AdminPage.module.scss';
import CEDateTimeInput from '../Shared/CEDateTimeInput';
import { USE_ONCHAIN_SESSION_REGISTRY } from '../../variables/appConfig.js';
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts.js';
import { sponsoredBundlePort } from '../../domains/storage/sponsoredBundlePorts.js';
import { adminWorkerPorts } from '../../domains/worker/adminWorkerPorts.js';
import {
  getUsableSessionWorkerUrl,
  hasUsableSessionWorkerConfig,
} from '../../utilities/session/sessionWorkerAvailability.js';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { normalizeSessionSlugToken as normalizeSlug } from '../../utilities/session/sessionSlug';
import { toStr } from '../../utilities/shared/primitives.js';
import { notify } from '../../utilities/ui/notify.js';
import { copyText } from '../../utilities/ui/copyText';
import { buildPublicRepoBlobUrl } from '../../variables/publicRepoMetadata.js';
import { SponsorHandoffResult } from './SponsorHandoffResult';
import { tr } from '../../utilities/i18n/translate';
import { trRich } from '../../utilities/i18n/translateRich';

const SPONSORED_DEPLOY_RELEASE_GUIDE_URL = buildPublicRepoBlobUrl(
  'docs/session-cors-worker.md#sponsored-deploy-release',
);
// The Worker refuses a deploy grant it could not honor: redeeming one deploys
// the release recorded on it, and it has none.
const SPONSORED_RELEASE_MISSING_REASON = 'sponsored_release_missing';
const SPONSORED_RELEASE_MISSING_MESSAGE = tr(
  'No grant was issued: your session Worker has no recorded release for deploy grants to install. Set WORKER_BUNDLE_URL and WORKER_BUNDLE_MANIFEST_URL on it, then create the URL again.',
);
const releaseGuideLink = (text: ReactNode) => (
  <a href={SPONSORED_DEPLOY_RELEASE_GUIDE_URL} target="_blank" rel="noreferrer">
    {text}
  </a>
);
// A refused copy selects the field; the notice names it, by the label its caller passes.
const COPY_REFUSED_MESSAGES: Record<string, string> = {
  [tr('Copied worker URL')]: tr("Copying isn't allowed here, so the worker URL is selected. Copy it yourself."),
  [tr('Copied sponsored URL')]: tr("Copying isn't allowed here, so the sponsored URL is selected. Copy it yourself."),
  [tr('Copied sponsored decryption key')]: tr(
    "Copying isn't allowed here, so the sponsored decryption key is selected. Copy it yourself.",
  ),
};

type UnknownRecord = Record<string, unknown>;

type SponsorBundleForm = {
  label: string;
  openaiKey: string;
  anthropicKey: string;
  openrouterKey: string;
  arweaveJwk: string;
  faucetPrivateKey: string;
  customRpcUrl: string;
  litApiBase: string;
  litGroupId: string;
  litPkpId: string;
  litActionCid: string;
  litAccountApiKey: string;
  litUsageApiKey: string;
  cloudflareApiToken: string;
};

type SponsorBundleFieldKey = keyof SponsorBundleForm;

type SponsorPageCache = {
  persistBundleDraft: boolean;
  bundleForm: SponsorBundleForm;
  expiresAt: Date | null;
};

type SponsorSessionRegistryMeta = {
  registryChainId?: unknown;
  chainId?: unknown;
  sessionIdHex?: unknown;
  sessionId?: unknown;
  adminAddress?: unknown;
};

type SponsorSessionConfig = UnknownRecord & {
  slug?: unknown;
  sessionName?: unknown;
  networkChainId?: unknown;
  adminAddress?: unknown;
  embeddedDeployHelperEnabled?: unknown;
  __registry?: SponsorSessionRegistryMeta | null;
};

type SponsorSessionEntry = [string, SponsorSessionConfig];

type SponsorPageProps = {
  account?: string | null;
  provider?: unknown;
  network?: { id?: unknown } | null;
  toggleLoginModal?: (show: boolean) => void;
  initialSessionId?: unknown;
  initialRegistryChainId?: unknown;
};

type CancelOptions = {
  isCancelled?: () => boolean;
};

type LoadSessionsOptions = CancelOptions & {
  forceOnChain?: boolean;
  loadOlder?: boolean;
};

type WorkerUrlOverride = {
  workerUrl?: unknown;
};

type GrantIssueAuthArgs = WorkerUrlOverride & {
  body?: UnknownRecord;
};

type SponsorGrantRequest = {
  bootstrapWorkerUrl: string;
  expiresAt?: string;
  deploy?: {
    cloudflareApiToken: string;
  };
  faucet?: {
    faucetPrivateKey: string;
  };
};

type SponsoredField = {
  key: SponsorBundleFieldKey;
  label: string;
  type: 'password' | 'textarea' | 'text';
  rows?: number;
  placeholder?: string;
  readOnly?: boolean;
};

type SponsoredFieldGroup = {
  key: string;
  label: string;
  notice?: string;
  fields: readonly SponsoredField[];
};

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const getErrorMessage = (error: unknown, fallback = tr('Unknown error')) => {
  if (error instanceof Error && error.message) return error.message;
  if (isRecord(error) && error.message) return String(error.message);
  return String(error || fallback);
};

const parseChainIdInput = (raw: unknown) => {
  const matches = toStr(raw).match(/\d+/g);
  if (!matches || !matches.length) return 0;
  return Number(matches[matches.length - 1]) || 0;
};
const normalizeSessionEntries = (entries: unknown): SponsorSessionEntry[] => {
  if (!Array.isArray(entries)) return [];
  return entries.reduce<SponsorSessionEntry[]>((acc, entry) => {
    if (!Array.isArray(entry) || entry.length < 2 || !isRecord(entry[1])) return acc;
    acc.push([toStr(entry[0]).trim(), entry[1] as SponsorSessionConfig]);
    return acc;
  }, []);
};
const countSessionsForChain = (entries: unknown = [], chainId: number | null = null) => {
  const list = normalizeSessionEntries(entries);
  if (!chainId) return list.length;
  return list.filter(([, cfg]) => {
    const cfgChainId = Number(cfg?.__registry?.registryChainId || cfg?.__registry?.chainId || 0) || 0;
    return cfgChainId === chainId;
  }).length;
};
const stableCreateContextValue = (value: unknown, seen = new WeakSet<object>()): unknown => {
  if (value == null) return value;
  const valueType = typeof value;
  if (valueType === 'bigint') return value.toString();
  if (valueType !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    const result = value.map((entry) => stableCreateContextValue(entry, seen));
    seen.delete(value);
    return result;
  }
  const record = value as UnknownRecord;
  const result = Object.keys(record)
    .sort()
    .reduce<UnknownRecord>((acc, key) => {
      const nextValue = record[key];
      if (typeof nextValue !== 'function' && typeof nextValue !== 'undefined') {
        acc[key] = stableCreateContextValue(nextValue, seen);
      }
      return acc;
    }, {});
  seen.delete(value);
  return result;
};
const buildCreateConfigSignature = (sessionConfig: unknown = null) => {
  try {
    return JSON.stringify(stableCreateContextValue(sessionConfig || null));
  } catch (_) {
    return '';
  }
};
const shortAddress = (addr: unknown) => {
  const value = toStr(addr).trim();
  if (!value) return '';
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
};
const normalizeExpiryToIso = (raw: unknown) => {
  const now = Date.now();
  if (raw instanceof Date) {
    const ts = raw.getTime();
    if (!Number.isFinite(ts)) throw new Error(tr('Expiry must be a valid date/time.'));
    if (ts < now) throw new Error(tr('Expiry must be in the future.'));
    return new Date(ts).toISOString();
  }
  const trimmed = toStr(raw).trim();
  if (!trimmed) return '';
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) throw new Error(tr('Expiry must be a valid date/time.'));
  if (ts < now) throw new Error(tr('Expiry must be in the future.'));
  return new Date(ts).toISOString();
};
const normalizeRestoredExpiryDate = (raw: unknown) => {
  const rawDate = raw instanceof Date ? raw : new Date(toStr(raw || '').trim());
  const ts = rawDate.getTime();
  if (!Number.isFinite(ts)) return null;
  return ts >= Date.now() ? new Date(ts) : null;
};
const SPONSOR_PAGE_CACHE_KEY = 'ce:sponsorPageDraft:v1';
const SPONSOR_PAGE_CACHE_VERSION = 1;
const DEFAULT_REMEMBER_SPONSOR_DRAFT = process.env.NODE_ENV !== 'production';
const buildEmptyBundleForm = (): SponsorBundleForm => ({
  label: '',
  openaiKey: '',
  anthropicKey: '',
  openrouterKey: '',
  arweaveJwk: '',
  faucetPrivateKey: '',
  customRpcUrl: '',
  litApiBase: '',
  litGroupId: '',
  litPkpId: '',
  litActionCid: '',
  litAccountApiKey: '',
  litUsageApiKey: '',
  cloudflareApiToken: '',
});
const normalizeSponsorBundleDraftForm = (raw: unknown = {}): SponsorBundleForm => {
  const source = isRecord(raw) ? raw : {};
  return {
    ...buildEmptyBundleForm(),
    label: toStr(source.label || '').trim(),
  };
};
const readSponsorPageCache = (): SponsorPageCache => {
  const fallback: SponsorPageCache = {
    persistBundleDraft: DEFAULT_REMEMBER_SPONSOR_DRAFT,
    bundleForm: buildEmptyBundleForm(),
    expiresAt: null,
  };
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SPONSOR_PAGE_CACHE_KEY) || 'null');
    if (!isRecord(parsed) || Number(parsed.v || 0) !== SPONSOR_PAGE_CACHE_VERSION) return fallback;
    const persistBundleDraft =
      typeof parsed.persistBundleDraft === 'boolean'
        ? parsed.persistBundleDraft
        : typeof parsed.persistBundleSecrets === 'boolean'
          ? parsed.persistBundleSecrets
          : fallback.persistBundleDraft;
    const expiresAt = normalizeRestoredExpiryDate(parsed.expiresAt);
    return {
      persistBundleDraft,
      bundleForm: persistBundleDraft ? normalizeSponsorBundleDraftForm(parsed.bundleForm) : buildEmptyBundleForm(),
      expiresAt,
    };
  } catch (_) {
    return fallback;
  }
};
const writeSponsorPageCache = (cache: Partial<SponsorPageCache> = {}) => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const persistBundleDraft = cache.persistBundleDraft ?? DEFAULT_REMEMBER_SPONSOR_DRAFT;
  const bundleForm = cache.bundleForm ?? buildEmptyBundleForm();
  const expiresAt = cache.expiresAt ?? null;
  try {
    window.localStorage.setItem(
      SPONSOR_PAGE_CACHE_KEY,
      JSON.stringify({
        v: SPONSOR_PAGE_CACHE_VERSION,
        persistBundleDraft: !!persistBundleDraft,
        persistBundleSecrets: false,
        bundleForm: persistBundleDraft ? normalizeSponsorBundleDraftForm(bundleForm) : {},
        expiresAt:
          persistBundleDraft && expiresAt instanceof Date && Number.isFinite(expiresAt.getTime())
            ? expiresAt.toISOString()
            : '',
      }),
    );
  } catch (_) {}
};
const getCurrentOrigin = () =>
  typeof window !== 'undefined' && window.location ? toStr(window.location.origin).trim() : '';
const buildSponsorGrantCorsMessage = (workerBase: unknown, detail: unknown = '') => {
  const origin = getCurrentOrigin() || '<current-origin>';
  const worker = toStr(workerBase).trim() || tr('sponsoring worker');
  return detail
    ? tr(
        "Sponsored grant request could not reach {worker} ({detail}). This is usually CORS or worker availability; ensure {origin} is in that worker session's allowOrigins and retry.",
        { worker, detail: String(detail), origin },
      )
    : tr(
        "Sponsored grant request could not reach {worker}. This is usually CORS or worker availability; ensure {origin} is in that worker session's allowOrigins and retry.",
        { worker, origin },
      );
};
const normalizeSponsorGrantErrorMessage = ({
  error,
  workerBase,
  responseStatus = 0,
  responseError = '',
}: {
  error?: unknown;
  workerBase?: unknown;
  responseStatus?: number;
  responseError?: unknown;
} = {}) => {
  const raw = toStr(isRecord(error) && error.message ? error.message : error).trim();
  const lowered = raw.toLowerCase();
  const detail = toStr(responseError).trim();
  const detailLower = detail.toLowerCase();
  if (
    (Number(responseStatus || 0) === 403 && detailLower.includes('origin')) ||
    detailLower.includes('origin not allowed')
  ) {
    return buildSponsorGrantCorsMessage(workerBase, detail || tr('Origin not allowed'));
  }
  if (lowered.includes('origin not allowed')) {
    return buildSponsorGrantCorsMessage(workerBase, raw);
  }
  if (lowered.includes('failed to fetch') || lowered.includes('networkerror')) {
    return buildSponsorGrantCorsMessage(workerBase);
  }
  if (raw) return raw;
  if (Number(responseStatus || 0) > 0) {
    return tr('Failed to issue sponsored bootstrap grants ({status}).', { status: responseStatus });
  }
  return tr('Failed to issue sponsored bootstrap grants.');
};

const SPONSORED_FIELD_GROUPS: readonly SponsoredFieldGroup[] = Object.freeze([
  {
    key: 'ai',
    label: tr('AI'),
    fields: [
      { key: 'openaiKey', label: tr('OpenAI key'), type: 'password', placeholder: 'sk-...' },
      { key: 'anthropicKey', label: tr('Anthropic key'), type: 'password', placeholder: 'sk-ant-...' },
      { key: 'openrouterKey', label: tr('OpenRouter key'), type: 'password', placeholder: 'sk-or-...' },
    ],
  },
  {
    key: 'arweave',
    // i18n-ignore: brand name
    label: 'Arweave',
    fields: [
      // i18n-ignore: JSON sample placeholder
      { key: 'arweaveJwk', label: tr('Arweave JWK'), type: 'textarea', rows: 5, placeholder: '{ "kty": "RSA", ... }' },
    ],
  },
  {
    key: 'faucet',
    label: tr('Faucet'),
    fields: [{ key: 'faucetPrivateKey', label: tr('Faucet private key'), type: 'password', placeholder: '0x...' }],
  },
  {
    key: 'rpc',
    label: tr('RPC'),
    fields: [
      // Intentionally omit customRpcKey until sponsored bundles support PATH auth.
      { key: 'customRpcUrl', label: tr('Custom RPC URL'), type: 'text', placeholder: 'https://...' },
    ],
  },
  {
    key: 'lit',
    // i18n-ignore: brand name
    label: 'Lit',
    notice: tr(
      'Account API keys are authority for bundle-owned Lit accounts. Usage API keys are scoped runtime secrets. Group, PKP, and Lit Action identifiers are operational config.',
    ),
    fields: [
      {
        key: 'litApiBase',
        label: tr('Lit API base'),
        type: 'text',
        placeholder: 'https://api2.chipotle.litprotocol.com',
      },
      { key: 'litGroupId', label: tr('Lit group ID'), type: 'text', placeholder: 'group_...' },
      { key: 'litPkpId', label: tr('Lit PKP ID'), type: 'text', placeholder: 'pkp_...' },
      { key: 'litActionCid', label: tr('Lit Action CID'), type: 'text', placeholder: 'bafy...' },
      { key: 'litAccountApiKey', label: tr('Lit account API key'), type: 'password', placeholder: 'lit-account-...' },
      { key: 'litUsageApiKey', label: tr('Lit usage API key'), type: 'password', placeholder: 'lit-usage-...' },
    ],
  },
  {
    key: 'deploy',
    label: tr('Deploy (sponsoring session)'),
    notice: tr(
      'Issue one-time deploy grants through the selected sponsoring session worker instead of writing raw deploy credentials into the bundle.',
    ),
    fields: [{ key: 'cloudflareApiToken', label: tr('Cloudflare API token'), type: 'password', placeholder: 'cf-...' }],
  },
]);

const SponsorPage = ({
  account,
  provider,
  network,
  toggleLoginModal,
  initialSessionId,
  initialRegistryChainId,
}: SponsorPageProps) => {
  const initialCacheRef = useRef<SponsorPageCache | null>(null);
  if (!initialCacheRef.current) {
    initialCacheRef.current = readSponsorPageCache();
  }
  const initialCache = initialCacheRef.current;
  const [sessions, setSessions] = useState<SponsorSessionEntry[]>([]);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [ignoreRequestedSession, setIgnoreRequestedSession] = useState(false);
  const [sessionLookupStatus, setSessionLookupStatus] = useState('');
  const [sessionsRefreshStatus, setSessionsRefreshStatus] = useState('');
  const [sessionsRefreshBusy, setSessionsRefreshBusy] = useState(false);
  const [hasOlderSessions, setHasOlderSessions] = useState(false);
  const [workerUrl, setWorkerUrl] = useState('');
  const [workerUrlEditable, setWorkerUrlEditable] = useState(false);
  const [persistBundleDraft, setPersistBundleDraft] = useState(initialCache.persistBundleDraft);
  const [bundleForm, setBundleForm] = useState<SponsorBundleForm>(initialCache.bundleForm);
  const [expiresAt, setExpiresAt] = useState<Date | null>(initialCache.expiresAt);
  const [createBusy, setCreateBusy] = useState(false);
  const [createStatus, setCreateStatus] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [shareKey, setShareKey] = useState('');
  const [shareTxId, setShareTxId] = useState('');
  const [workerUrlOverrideDirty, setWorkerUrlOverrideDirty] = useState(false);
  const requestedFetchKeyRef = useRef('');
  const requestedAutoRefreshKeyRef = useRef('');
  const prevSelectedSlugRef = useRef('');
  const workerUrlOverrideDirtyRef = useRef(false);
  const createRequestSeqRef = useRef(0);
  const requestedSessionRaw = toStr(initialSessionId).trim();
  const requestedSessionIdHex = sessionRegistryReadsPort.normalizeSessionIdHex(requestedSessionRaw);
  const requestedSessionSlug = requestedSessionIdHex ? '' : normalizeSlug(requestedSessionRaw);
  const requestedChainId = parseChainIdInput(initialRegistryChainId) || null;

  useEffect(() => {
    setIgnoreRequestedSession(false);
  }, [requestedSessionRaw, requestedChainId]);

  useEffect(() => {
    writeSponsorPageCache({
      persistBundleDraft,
      bundleForm,
      expiresAt,
    });
  }, [persistBundleDraft, bundleForm, expiresAt]);

  const syncSessionsFromRegistryCache = useCallback(({ isCancelled }: CancelOptions = {}) => {
    const cached = sessionRegistryReadsPort.getAllSessionEntries();
    const nextSessions = normalizeSessionEntries(cached);
    if (typeof isCancelled === 'function' && isCancelled()) return nextSessions;
    setSessions(nextSessions);
    return nextSessions;
  }, []);

  const loadSessions = useCallback(
    async ({ forceOnChain, isCancelled, loadOlder = false }: LoadSessionsOptions = {}) => {
      syncSessionsFromRegistryCache({ isCancelled });

      const chainIds = requestedChainId ? [requestedChainId] : undefined;
      const shouldForceRegistryRead = !USE_ONCHAIN_SESSION_REGISTRY || !!forceOnChain;
      const runRegistryLoad = async (bootstrapRpc: boolean): Promise<UnknownRecord> => {
        try {
          const result = await sessionRegistryReadsPort.loadSessionRegistryCache({
            ...(chainIds ? { chainIds } : {}),
            force: shouldForceRegistryRead,
            loadOlder,
            providerLike: null,
            account: '',
            lit: null,
            bootstrapRpc,
          });
          return isRecord(result) ? result : {};
        } catch (error) {
          return { __error: error };
        }
      };

      const primaryResult = await runRegistryLoad(true);
      let refreshed = syncSessionsFromRegistryCache({ isCancelled });
      if (typeof isCancelled === 'function' && isCancelled()) return refreshed;
      const primaryCount = countSessionsForChain(refreshed, requestedChainId);
      const loadMeta = isRecord(primaryResult.__loadMeta) ? primaryResult.__loadMeta : null;
      const primaryLoadHadErrors = !!primaryResult?.__error || loadMeta?.hadLoadErrors === true;
      const shouldRetryWithDefaultRpc = primaryCount <= 0 || primaryLoadHadErrors;
      let finalResult = primaryResult;
      if (shouldRetryWithDefaultRpc) {
        finalResult = await runRegistryLoad(false);
        refreshed = syncSessionsFromRegistryCache({ isCancelled });
      }
      if (typeof isCancelled === 'function' && isCancelled()) return refreshed;
      const finalMeta = isRecord(finalResult.__loadMeta) ? finalResult.__loadMeta : null;
      if (typeof finalMeta?.hasOlder === 'boolean') setHasOlderSessions(finalMeta.hasOlder);
      if (loadOlder && (finalResult.__error || finalMeta?.hadLoadErrors)) {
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
        const config = await sessionRegistryReadsPort.fetchSessionFromRegistry({
          chainId: requestedChainId,
          sessionId: requestedSessionIdHex || '',
          slug: requestedSessionSlug || '',
          providerLike: null,
          account: '',
          lit: null,
          bootstrapRpc: true,
        });
        if (config) {
          sessionRegistryReadsPort.upsertSessionRegistryCache({ config });
          const refreshed = normalizeSessionEntries(sessionRegistryReadsPort.getAllSessionEntries());
          setSessions(refreshed);
          setSelectedSlug(normalizeSlug(isRecord(config) ? config.slug : ''));
        }
      }
      setSessionsRefreshStatus(tr('Session list updated.'));
    } catch (error) {
      setSessionsRefreshStatus(getErrorMessage(error, tr('Failed to refresh sessions.')));
    } finally {
      setSessionsRefreshBusy(false);
    }
  }, [
    ignoreRequestedSession,
    loadSessions,
    requestedChainId,
    requestedSessionIdHex,
    requestedSessionRaw,
    requestedSessionSlug,
  ]);

  useEffect(() => {
    let cancelled = false;
    loadSessions({ isCancelled: () => cancelled });
    return () => {
      cancelled = true;
    };
  }, [loadSessions]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const handleRegistryCacheUpdated = () => {
      syncSessionsFromRegistryCache();
    };
    return sessionRegistryReadsPort.subscribeToCacheUpdates(window, handleRegistryCacheUpdated);
  }, [syncSessionsFromRegistryCache]);

  const sessionsForChain = useMemo(() => {
    if (!requestedChainId) return sessions || [];
    return (sessions || []).filter(([, cfg]) => {
      const chainId = Number(cfg?.__registry?.registryChainId || cfg?.__registry?.chainId || 0) || 0;
      return chainId === requestedChainId;
    });
  }, [sessions, requestedChainId]);

  const requestedSessionMatch = useMemo(() => {
    if (!requestedSessionRaw) return null;
    if (requestedSessionIdHex) {
      return (
        sessionsForChain.find(([, cfg]) => {
          const cfgId = sessionRegistryReadsPort.normalizeSessionIdHex(cfg?.__registry?.sessionIdHex || cfg?.sessionId);
          return cfgId && cfgId === requestedSessionIdHex;
        }) || null
      );
    }
    return sessionsForChain.find(([slug]) => slug === requestedSessionSlug) || null;
  }, [requestedSessionIdHex, requestedSessionRaw, requestedSessionSlug, sessionsForChain]);

  useEffect(() => {
    if (!requestedSessionRaw || ignoreRequestedSession) return;
    const autoRefreshKey = `${requestedChainId || 'default'}:${requestedSessionRaw}`;
    if (requestedAutoRefreshKeyRef.current === autoRefreshKey) return;
    requestedAutoRefreshKeyRef.current = autoRefreshKey;
    const timeoutId = setTimeout(() => {
      handleRefreshSessions();
    }, 1000);
    return () => clearTimeout(timeoutId);
  }, [handleRefreshSessions, ignoreRequestedSession, requestedChainId, requestedSessionRaw]);

  useEffect(() => {
    if (!sessionsForChain.length) {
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
      setSelectedSlug(sessionsForChain[0][0] || '');
      return;
    }
    const hasSelected = sessionsForChain.some(([slug]) => slug === selectedSlug);
    if (!hasSelected) setSelectedSlug(sessionsForChain[0][0] || '');
  }, [
    ignoreRequestedSession,
    requestedChainId,
    requestedSessionIdHex,
    requestedSessionMatch,
    requestedSessionRaw,
    selectedSlug,
    sessionsForChain,
  ]);

  useEffect(() => {
    if (!requestedSessionRaw || !requestedChainId || ignoreRequestedSession || requestedSessionMatch) return;
    const lookupKey = `${requestedChainId}:${requestedSessionRaw}`;
    if (requestedFetchKeyRef.current === lookupKey) return;
    requestedFetchKeyRef.current = lookupKey;
    let cancelled = false;
    const run = async () => {
      setSessionLookupStatus(tr('Fetching session from chain {chain}…', { chain: requestedChainId }));
      try {
        const config = await sessionRegistryReadsPort.fetchSessionFromRegistry({
          chainId: requestedChainId,
          sessionId: requestedSessionIdHex || '',
          slug: requestedSessionSlug || '',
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
        sessionRegistryReadsPort.upsertSessionRegistryCache({ config });
        const refreshed = normalizeSessionEntries(sessionRegistryReadsPort.getAllSessionEntries());
        if (cancelled) return;
        setSessions(refreshed);
        setSelectedSlug(normalizeSlug(isRecord(config) ? config.slug : ''));
        setSessionLookupStatus('');
      } catch (error) {
        if (!cancelled) {
          const message = getErrorMessage(
            error,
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
    ignoreRequestedSession,
    requestedChainId,
    requestedSessionIdHex,
    requestedSessionMatch,
    requestedSessionRaw,
    requestedSessionSlug,
  ]);

  const selectedConfig = useMemo(() => {
    const match = sessionsForChain.find(([slug]) => slug === selectedSlug);
    return match ? match[1] : null;
  }, [selectedSlug, sessionsForChain]);
  const relevantSessionChainId = useMemo(
    () => Number(selectedConfig?.networkChainId || selectedConfig?.__registry?.chainId || network?.id || 0) || 0,
    [network?.id, selectedConfig],
  );
  const selectedConfigWorkerUrl = useMemo(
    () =>
      adminWorkerPorts.workerUrl.normalizeWorkerUrl(
        getUsableSessionWorkerUrl({
          slug: selectedSlug,
          sessionConfig: selectedConfig,
          allowSharedFallback: true,
        }),
      ),
    [selectedConfig, selectedSlug],
  );
  const selectedSessionHasUsableWorker = useMemo(
    () =>
      hasUsableSessionWorkerConfig({
        slug: selectedSlug,
        sessionConfig: selectedConfig,
        allowSharedFallback: true,
      }),
    [selectedConfig, selectedSlug],
  );
  const normalizedEnteredWorkerUrl = useMemo(
    () => adminWorkerPorts.workerUrl.normalizeWorkerUrl(workerUrl),
    [workerUrl],
  );
  const hasManualWorkerUrlOverride = workerUrlOverrideDirty && !!normalizedEnteredWorkerUrl;
  const deploySponsoringWorkerUrl = normalizedEnteredWorkerUrl || selectedConfigWorkerUrl || '';
  const accountLower = toStr(account || '').toLowerCase();
  const selectedConfigCreateSignature = useMemo(() => buildCreateConfigSignature(selectedConfig), [selectedConfig]);
  const createContextKey = useMemo(
    () =>
      [
        normalizeSlug(selectedSlug),
        accountLower,
        String(relevantSessionChainId || ''),
        deploySponsoringWorkerUrl,
        selectedConfigCreateSignature,
      ].join('|'),
    [accountLower, deploySponsoringWorkerUrl, relevantSessionChainId, selectedConfigCreateSignature, selectedSlug],
  );
  const activeCreateContextKeyRef = useRef(createContextKey);
  activeCreateContextKeyRef.current = createContextKey;
  const selectedSessionSupportsEmbeddedDeploy = useMemo(
    () => selectedConfig?.embeddedDeployHelperEnabled !== false,
    [selectedConfig],
  );
  const canCreateSponsoredUrl = !!selectedConfig && (selectedSessionHasUsableWorker || hasManualWorkerUrlOverride);

  useEffect(() => {
    createRequestSeqRef.current += 1;
    setCreateBusy(false);
    setCreateStatus('');
    setShareUrl('');
    setShareKey('');
    setShareTxId('');
  }, [createContextKey]);

  useEffect(() => {
    if (prevSelectedSlugRef.current === selectedSlug) return;
    prevSelectedSlugRef.current = selectedSlug;
    workerUrlOverrideDirtyRef.current = false;
    setWorkerUrlOverrideDirty(false);
    setWorkerUrlEditable(false);
    setCreateStatus('');
    setShareUrl('');
    setShareKey('');
    setShareTxId('');
  }, [selectedSlug]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!selectedConfig) {
        setWorkerUrl('');
        return;
      }
      if (!workerUrlOverrideDirtyRef.current) {
        setWorkerUrl(selectedConfigWorkerUrl);
      }
      let resolved;
      try {
        resolved = await adminWorkerPorts.workerUrl.resolveCorsProxyUrl({
          sessionSlug: selectedSlug,
          sessionConfig: selectedConfig,
          context: { account: '', providerLike: null },
        });
      } catch (error) {
        if (!cancelled && !workerUrlOverrideDirtyRef.current) {
          setWorkerUrl('');
        }
        return;
      }
      if (cancelled || workerUrlOverrideDirtyRef.current) return;
      const resolvedUrl = adminWorkerPorts.workerUrl.normalizeWorkerUrl(resolved?.url || '');
      setWorkerUrl(resolvedUrl);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [selectedConfig, selectedConfigWorkerUrl, selectedSlug]);

  const adminAddress = toStr(selectedConfig?.__registry?.adminAddress || selectedConfig?.adminAddress).toLowerCase();
  const hasRegistryEntry = !!selectedConfig?.__registry?.registryChainId || !!selectedConfig?.__registry?.adminAddress;
  // Sponsor uploads intentionally only support direct `adminAddress` sessions today.
  // Future admin auth models can be added here once they are actually implemented
  // end-to-end in the product UI and setup flows.
  const missingSupportedAdminConfig = !adminAddress;
  const isAdminForSelected = !!accountLower && !!adminAddress && adminAddress === accountLower;
  const canAdmin =
    !!account && !!selectedConfig && !missingSupportedAdminConfig && isAdminForSelected && hasRegistryEntry;

  const updateBundleField = useCallback((key: SponsorBundleFieldKey, value: string) => {
    setBundleForm((prev) => ({ ...prev, [key]: value }));
  }, []);

  const buildBootstrapUploadAuth = useCallback(
    async ({ workerUrl: overrideWorkerUrl }: WorkerUrlOverride = {}) => {
      if (!account) {
        if (toggleLoginModal) toggleLoginModal(true);
        throw new Error(tr('Connect a wallet to sign admin requests.'));
      }
      const slug = normalizeSlug(selectedSlug);
      const baseUrl = adminWorkerPorts.workerUrl.normalizeWorkerUrl(
        overrideWorkerUrl || workerUrl || selectedConfigWorkerUrl,
      );
      if (!baseUrl) throw new Error(tr('Worker URL is missing.'));
      const chainId =
        Number(selectedConfig?.__registry?.chainId || selectedConfig?.networkChainId || network?.id || 1) || 1;
      return adminWorkerPorts.adminAuth.buildSignedBootstrapAdminAuth({
        slug,
        workerUrl: baseUrl,
        // i18n-ignore: signed admin statement sent to the Worker
        statement: 'Admin request: bootstrap arweave upload',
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
      toggleLoginModal,
      workerUrl,
    ],
  );

  const buildGrantIssueAuth = useCallback(
    async ({ workerUrl: overrideWorkerUrl, body }: GrantIssueAuthArgs = {}) => {
      if (!account) {
        if (toggleLoginModal) toggleLoginModal(true);
        throw new Error(tr('Connect a wallet to sign admin requests.'));
      }
      const slug = normalizeSlug(selectedSlug);
      const baseUrl = adminWorkerPorts.workerUrl.normalizeWorkerUrl(
        overrideWorkerUrl || workerUrl || selectedConfigWorkerUrl,
      );
      if (!baseUrl) throw new Error(tr('Worker URL is missing.'));
      const chainId =
        Number(selectedConfig?.__registry?.chainId || selectedConfig?.networkChainId || network?.id || 1) || 1;
      return adminWorkerPorts.adminAuth.buildSignedAdminActionAuth({
        action: 'issue-sponsored-grants',
        slug,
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
      toggleLoginModal,
      workerUrl,
    ],
  );

  const handleCreateSponsoredUrl = useCallback(async () => {
    const requestSeq = createRequestSeqRef.current + 1;
    createRequestSeqRef.current = requestSeq;
    const requestContextKey = activeCreateContextKeyRef.current;
    const isCurrentCreateRequest = () =>
      createRequestSeqRef.current === requestSeq && activeCreateContextKeyRef.current === requestContextKey;
    const setCreateStatusIfCurrent = (nextStatus: string) => {
      if (isCurrentCreateRequest()) setCreateStatus(nextStatus);
    };

    setCreateBusy(true);
    setCreateStatus('');
    setShareUrl('');
    setShareKey('');
    setShareTxId('');
    try {
      if (!selectedConfig) throw new Error(tr('Select a session.'));
      if (missingSupportedAdminConfig) {
        throw new Error(tr('Sponsored uploads currently require a session with a direct adminAddress.'));
      }
      if (!canAdmin) throw new Error(tr('Connect the admin wallet for the selected session.'));
      const label = toStr(bundleForm.label).trim();
      if (!label) throw new Error(tr('Label is required.'));
      const resolvedWorkerUrl = adminWorkerPorts.workerUrl.normalizeWorkerUrl(workerUrl || selectedConfigWorkerUrl);
      if (!resolvedWorkerUrl) throw new Error(tr('Worker URL is missing.'));
      const normalizedExpiry = normalizeExpiryToIso(expiresAt);
      const cloudflareApiToken = toStr(bundleForm.cloudflareApiToken).trim();

      const grantRequest: SponsorGrantRequest = {
        bootstrapWorkerUrl: resolvedWorkerUrl,
        ...(normalizedExpiry ? { expiresAt: normalizedExpiry } : {}),
        ...(cloudflareApiToken
          ? {
              deploy: {
                cloudflareApiToken,
              },
            }
          : {}),
        ...(toStr(bundleForm.faucetPrivateKey).trim()
          ? {
              faucet: {
                faucetPrivateKey: toStr(bundleForm.faucetPrivateKey).trim(),
              },
            }
          : {}),
      };
      let deployGrantToken = '';
      let faucetGrantToken = '';
      let resolvedGrantWorkerUrl = resolvedWorkerUrl;
      if (grantRequest.deploy || grantRequest.faucet) {
        setCreateStatusIfCurrent(tr('Issuing sponsored bootstrap grants…'));
        const grantRequestBody: UnknownRecord = {
          sessionSlug: selectedSlug,
          grantRequest,
        };
        const grantAuth = await buildGrantIssueAuth({
          workerUrl: resolvedWorkerUrl,
          body: grantRequestBody,
        });
        if (!isCurrentCreateRequest()) return;
        let grantResponse;
        try {
          grantResponse = await fetch(`${resolvedWorkerUrl}/admin/issue-sponsored-grants`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...grantRequestBody,
              ...grantAuth,
            }),
          });
        } catch (error) {
          throw new Error(
            normalizeSponsorGrantErrorMessage({
              error,
              workerBase: resolvedWorkerUrl,
            }),
          );
        }
        if (!isCurrentCreateRequest()) return;
        const grantData: UnknownRecord = await grantResponse.json().catch(() => ({}));
        if (!isCurrentCreateRequest()) return;
        if (!grantResponse.ok) {
          if (grantData?.reason === SPONSORED_RELEASE_MISSING_REASON) {
            throw new Error(SPONSORED_RELEASE_MISSING_MESSAGE);
          }
          throw new Error(
            normalizeSponsorGrantErrorMessage({
              error:
                grantData?.error ||
                tr('Failed to issue sponsored bootstrap grants ({status}).', { status: grantResponse.status }),
              workerBase: resolvedWorkerUrl,
              responseStatus: grantResponse.status,
              responseError: grantData?.error || '',
            }),
          );
        }
        deployGrantToken = toStr(grantData?.deployGrantToken).trim();
        faucetGrantToken = toStr(grantData?.faucetGrantToken).trim();
        resolvedGrantWorkerUrl = adminWorkerPorts.workerUrl.normalizeWorkerUrl(
          grantData?.bootstrapWorkerUrl || resolvedWorkerUrl,
        );
        if (grantRequest.deploy && !deployGrantToken) {
          throw new Error(tr('Sponsored deploy grant issuance did not return a deploy token.'));
        }
        if (grantRequest.faucet && !faucetGrantToken) {
          throw new Error(tr('Sponsored faucet grant issuance did not return a faucet token.'));
        }
      }

      const sponsoredBundlePayload = sponsoredBundlePort.buildSponsoredBundlePlaintext({
        openaiKey: bundleForm.openaiKey,
        anthropicKey: bundleForm.anthropicKey,
        openrouterKey: bundleForm.openrouterKey,
        arweaveJwk: bundleForm.arweaveJwk,
        faucetPrivateKey: bundleForm.faucetPrivateKey,
        customRpcUrl: bundleForm.customRpcUrl,
        litApiBase: bundleForm.litApiBase,
        litGroupId: bundleForm.litGroupId,
        litPkpId: bundleForm.litPkpId,
        litActionCid: bundleForm.litActionCid,
        litAccountApiKey: bundleForm.litAccountApiKey,
        litUsageApiKey: bundleForm.litUsageApiKey,
        bootstrapWorkerUrl: resolvedGrantWorkerUrl,
        deployGrantToken,
        faucetGrantToken,
        meta: {
          sourceSessionSlug: selectedSlug,
          sourceWorkerUrl: resolvedWorkerUrl,
        },
      });
      if (!sponsoredBundlePort.hasSponsoredBundleFields(sponsoredBundlePayload)) {
        throw new Error(tr('Add at least one sponsored credential before creating a URL.'));
      }

      const secret = sponsoredBundlePort.generateSponsoredBundleSecret();
      setCreateStatusIfCurrent(tr('Uploading sponsored bundle…'));

      const adminAuth = await buildBootstrapUploadAuth({ workerUrl: resolvedWorkerUrl });
      if (!isCurrentCreateRequest()) return;
      const result = await sponsoredBundlePort.uploadSponsoredBundle({
        secret,
        label,
        expiresAt: normalizedExpiry,
        createdBy: account,
        arweaveJwk: toStr(bundleForm.arweaveJwk).trim(),
        workerUrl: resolvedWorkerUrl,
        sessionSlug: selectedSlug,
        sessionConfig: selectedConfig,
        context: {
          account,
          providerLike: provider,
          chainId: relevantSessionChainId || network?.id || 0,
        },
        adminAuth,
        skipAuth: true,
        bundle: sponsoredBundlePayload,
      });
      if (!isCurrentCreateRequest()) return;
      setShareUrl(result.url);
      setShareKey(secret);
      setShareTxId(result.txId);
      setCreateStatus(tr('Sponsored URL ready.'));
    } catch (error) {
      if (isCurrentCreateRequest()) {
        setCreateStatus(getErrorMessage(error, tr('Failed to create sponsored URL.')));
      }
    } finally {
      if (isCurrentCreateRequest()) setCreateBusy(false);
    }
  }, [
    account,
    bundleForm,
    canAdmin,
    expiresAt,
    buildGrantIssueAuth,
    missingSupportedAdminConfig,
    network?.id,
    provider,
    relevantSessionChainId,
    selectedConfig,
    selectedConfigWorkerUrl,
    selectedSlug,
    buildBootstrapUploadAuth,
    workerUrl,
  ]);

  const handleCopy = useCallback(async (value: unknown, successLabel: string) => {
    const text = toStr(value).trim();
    if (!text) return false;
    if (await copyText(text)) {
      notify.success(successLabel);
      return true;
    }
    // A URL shown in its field is selected to copy by hand; the masked key is shown and selected by its field.
    const field = [E2E_TESTIDS.SPONSOR_WORKER_URL, E2E_TESTIDS.SPONSOR_SHARE_URL, E2E_TESTIDS.SPONSOR_SHARE_KEY]
      .map((testId) => document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`))
      .find((input) => toStr(input?.value).trim() === text);
    if (!field) {
      notify.error(tr("Copying isn't allowed here."));
      return false;
    }
    field.focus();
    field.select();
    notify.error(COPY_REFUSED_MESSAGES[successLabel] || tr("Copying isn't allowed here."));
    return false;
  }, []);

  return (
    <div className={styles.adminPage}>
      <header className={`${styles.hero} ${styles.heroNoMedia}`}>
        <div className={styles.heroContent}>
          <div className={styles.heroTopRow}>
            <div className={styles.heroTitleBlock}>
              <div className={styles.heroTitleRow}>
                <h1>{tr('Sponsor Session URL')}</h1>
              </div>
              <div className={styles.subtitle}>{tr('Create a one-click setup link for future session creation.')}</div>
            </div>
            {account ? (
              <div className={`${styles.connectionBadge} ${styles.connectionBadgeActive}`}>
                {tr('Connected · {address}', { address: shortAddress(account) })}
              </div>
            ) : (
              <div className={`${styles.connectionBadge} ${styles.connectionBadgeIdle}`}>
                {tr('Connect an admin wallet to sign uploads')}
              </div>
            )}
          </div>
          <div className={styles.heroStats}>
            <div className={`${styles.heroStat} ${styles.heroStatReady}`}>
              <div className={styles.heroSessionPrimaryRow}>
                <div className={styles.heroCardHeaderWithTooltip}>
                  <span className={styles.heroSessionDetailLabel}>{tr('Session')}</span>
                </div>
                <div className={styles.heroSessionPrimaryBody}>
                  {sessionsForChain.length ? (
                    <Input
                      type="select"
                      value={selectedSlug}
                      className={styles.heroCardSelect}
                      data-testid={E2E_TESTIDS.ADMIN_SESSION_SELECT}
                      onChange={(e) => {
                        setIgnoreRequestedSession(true);
                        setSelectedSlug(e.target.value);
                      }}
                    >
                      {!selectedSlug && requestedSessionRaw ? (
                        <option value="" disabled>
                          {tr('Requested: {session}', { session: requestedSessionRaw })}
                        </option>
                      ) : null}
                      {sessionsForChain.map(([slug, cfg]) => (
                        <option key={slug || 'general'} value={slug}>
                          {toStr(cfg?.sessionName || slug || tr('General session')).trim() || tr('Untitled session')}
                        </option>
                      ))}
                    </Input>
                  ) : (
                    <div className={styles.heroStatValue}>{tr('No sessions found.')}</div>
                  )}
                </div>
                {hasOlderSessions && (
                  <Button
                    size="sm"
                    color="secondary"
                    outline
                    className={styles.actionButton}
                    onClick={handleLoadOlderSessions}
                    disabled={sessionsRefreshBusy}
                    data-testid="ce-sponsor-load-older"
                  >
                    {tr('Load older')}
                  </Button>
                )}
                <Button
                  size="sm"
                  color="secondary"
                  outline
                  className={styles.actionButton}
                  onClick={handleRefreshSessions}
                  disabled={sessionsRefreshBusy}
                >
                  {sessionsRefreshBusy ? tr('Refreshing…') : tr('Refresh sessions')}
                </Button>
              </div>
            </div>
          </div>
          <div className={styles.heroStatusStack}>
            {sessionLookupStatus ? <div className={styles.warningNote}>{sessionLookupStatus}</div> : null}
            {sessionsRefreshStatus ? <div className={styles.statusNote}>{sessionsRefreshStatus}</div> : null}
            {!canCreateSponsoredUrl && selectedConfig ? (
              <div className={styles.warningNote}>
                {tr('Select a session with a usable worker-backed config before creating a sponsored link.')}
              </div>
            ) : null}
            {selectedConfig && missingSupportedAdminConfig ? (
              <div className={styles.warningNote}>
                {tr('Sponsor uploads currently require a session with a direct `adminAddress`.')}
              </div>
            ) : null}
            {selectedConfig && !missingSupportedAdminConfig && !canAdmin && account ? (
              <div className={styles.warningNote}>
                {tr('Connected wallet is not the admin for the selected session.')}
              </div>
            ) : null}
            {selectedConfig && deploySponsoringWorkerUrl && selectedSessionSupportsEmbeddedDeploy === false ? (
              <div className={styles.warningNote}>
                {tr(
                  'Deploy grants are unavailable until embedded deploy-helper is enabled on the sponsoring session worker.',
                )}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className={styles.sectionStack}>
        <section className={`${styles.panel} ${styles.secretsPanel}`}>
          <div className={styles.panelHeader}>
            <div className={styles.panelTitleGroup}>
              <div className={styles.panelTitle}>{tr('Sponsored bundle fields')}</div>
              <div className={styles.panelHint}>
                {tr('Paste credentials directly. This page never reads back worker KV secrets.')}
              </div>
              <Label className={styles.workerToggle}>
                <Input
                  type="checkbox"
                  checked={persistBundleDraft}
                  onChange={(e) => setPersistBundleDraft(!!e.target.checked)}
                />
                <span>{tr('Remember non-secret draft fields')}</span>
              </Label>
              <div className={styles.panelHint}>
                {tr(
                  'Stores only non-secret metadata such as label and expiry in localStorage. API keys, private keys, tokens, JWKs, and RPC URLs are never restored.',
                )}
              </div>
            </div>
          </div>
          <div className={styles.secretOptionsGrid}>
            {SPONSORED_FIELD_GROUPS.map((group) => {
              const hasValue = group.fields.some((field) => toStr(bundleForm[field.key]).trim());
              return (
                <div key={group.key} className={`${styles.secretOptionCard} ${styles.activeOption}`}>
                  <div className={styles.secretOptionHeader}>
                    <FontAwesomeIcon
                      icon={hasValue ? faLock : faLockOpen}
                      style={{ opacity: hasValue ? 0.9 : 0.4, marginRight: 8 }}
                    />
                    <span className={styles.secretOptionText}>
                      <span>{group.label}</span>
                      <span className={styles.secretOptionMeta}>{hasValue ? tr('Ready to bundle') : tr('Empty')}</span>
                    </span>
                  </div>
                  <div className={styles.secretOptionBody}>
                    {group.fields.map((field) => {
                      const isTextarea = field.type === 'textarea';
                      return (
                        <FormGroup key={field.key}>
                          <Label>{field.label}</Label>
                          <Input
                            type={isTextarea ? 'textarea' : field.type}
                            rows={isTextarea ? field.rows || 3 : undefined}
                            value={bundleForm[field.key]}
                            placeholder={field.placeholder || ''}
                            readOnly={field.readOnly === true}
                            onChange={(e) => updateBundleField(field.key, e.target.value)}
                          />
                        </FormGroup>
                      );
                    })}
                    {group.key === 'deploy' ? (
                      <>
                        <div className={styles.statusNote}>
                          {tr('Uses sponsoring worker: {worker}', {
                            worker: deploySponsoringWorkerUrl || tr('Select a session with a usable worker URL.'),
                          })}
                        </div>
                        <div className={styles.statusNote}>
                          {trRich(
                            'Grant deploys install the release recorded on your session Worker, but only Worker code from 0.6.8 or later enforces this: an older Worker still deploys whatever code the redeemer sends, so update it first. On 0.6.8 or later, every deploy grant needs WORKER_BUNDLE_URL and WORKER_BUNDLE_MANIFEST_URL on that Worker. Agents HTTP uses that same Session Worker release. See the <link>sponsored deploy release guide</link>.',
                            { link: releaseGuideLink },
                          )}
                        </div>
                      </>
                    ) : null}
                    {group.notice ? <div className={styles.warningNote}>{group.notice}</div> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className={`${styles.panel} ${styles.metadataPanel}`}>
          <div className={styles.panelHeader}>
            <div className={styles.panelTitleGroup}>
              <div className={styles.panelTitle}>{tr('Create sponsored handoff')}</div>
              <div className={styles.panelHint}>
                {tr(
                  'The URL contains only the opaque bundle ID. Share the decryption key separately; it stays in memory and is never added to the URL or browser storage.',
                )}
              </div>
            </div>
          </div>

          <FormGroup>
            <Label>{tr('Label')}</Label>
            <Input
              value={bundleForm.label}
              placeholder={tr('Launch week sponsor bundle')}
              onChange={(e) => updateBundleField('label', e.target.value)}
            />
          </FormGroup>
          <FormGroup>
            <Label>{tr('Expiry')}</Label>
            <CEDateTimeInput
              data-testid="ce-sponsor-expiry-input"
              selected={expiresAt}
              onChange={(date: Date | null) => setExpiresAt(date)}
              minDate={new Date()}
              isClearable
              showTimeSelect
              timeFormat="HH:mm"
              timeIntervals={15}
              timeCaption={tr('time')}
              // i18n-ignore: date-fns format pattern
              dateFormat="MMMM d, yyyy h:mm aa"
              placeholderText={tr('No expiry')}
              className={`form-control ${styles.sponsorDatePickerInput}`}
            />
            <div className={styles.panelHint}>
              {tr('Optional. If set, the wizard rejects the link after this date and time.')}
            </div>
          </FormGroup>

          {canAdmin ? (
            <div className={styles.heroCardActionRow}>
              <Button
                type="button"
                size="sm"
                color="secondary"
                outline
                className={styles.actionButton}
                onClick={() => setWorkerUrlEditable((prev) => !prev)}
                data-testid={E2E_TESTIDS.SPONSOR_WORKER_URL_TOGGLE}
              >
                {workerUrlEditable ? tr('Hide upload worker') : tr('Edit upload worker URL')}
              </Button>
            </div>
          ) : null}

          {workerUrlEditable ? (
            <div className={styles.heroCardInputShell}>
              <Input
                value={workerUrl}
                placeholder="https://<worker-name>.<account-subdomain>.workers.dev/"
                className={styles.heroCardInput}
                readOnly={!workerUrlEditable}
                data-testid={E2E_TESTIDS.SPONSOR_WORKER_URL}
                onChange={
                  workerUrlEditable
                    ? (e) => {
                        workerUrlOverrideDirtyRef.current = true;
                        setWorkerUrlOverrideDirty(true);
                        setWorkerUrl(e.target.value);
                      }
                    : undefined
                }
              />
              <div className={styles.heroCardInputActions}>
                <button
                  type="button"
                  className={`${styles.heroCardInputActionButton} ${styles.heroCardInputIconButton}`}
                  onClick={() => handleCopy(workerUrl, tr('Copied worker URL'))}
                  title={tr('Copy worker URL')}
                  aria-label={tr('Copy worker URL')}
                  disabled={!workerUrl}
                >
                  <FontAwesomeIcon icon={faClipboard} />
                </button>
                <button
                  type="button"
                  className={`${styles.heroCardInputActionButton} ${styles.heroCardInputIconButton}`}
                  onClick={() => setWorkerUrlEditable(false)}
                  title={tr('Lock worker URL')}
                  aria-label={tr('Lock worker URL')}
                >
                  <FontAwesomeIcon icon={faPen} />
                </button>
              </div>
            </div>
          ) : null}

          <Button
            color="primary"
            className={styles.actionButton}
            onClick={handleCreateSponsoredUrl}
            disabled={createBusy || !canCreateSponsoredUrl}
            data-testid={E2E_TESTIDS.SPONSOR_CREATE}
          >
            {createBusy ? tr('Creating…') : tr('Create sponsored URL')}
          </Button>

          {createStatus ? (
            <div className={styles.statusNote} data-testid={E2E_TESTIDS.SPONSOR_STATUS}>
              {createStatus}
              {createStatus === SPONSORED_RELEASE_MISSING_MESSAGE ? (
                <> {trRich('See the <link>sponsored deploy release guide</link>.', { link: releaseGuideLink })}</>
              ) : null}
            </div>
          ) : null}

          <SponsorHandoffResult shareKey={shareKey} shareTxId={shareTxId} shareUrl={shareUrl} onCopy={handleCopy} />
        </section>
      </div>
    </div>
  );
};

export default SponsorPage;
