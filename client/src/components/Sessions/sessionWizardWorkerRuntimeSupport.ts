import { getDefaultHttpRpc } from '../../variables/chains.js';
import { DEFAULT_WORKER_ALLOWED_ORIGINS } from '../../utilities/worker/workerCorsOrigins.js';
import { normalizeOriginList } from '../../utilities/urlUtils.js';
import { toStr } from '../../utilities/shared/primitives.js';
import { tr } from '../../utilities/i18n/translate';
import {
  buildSessionWizardWorkerRpcUrlMap,
  resolveFallbackRpcUrl,
  resolveSessionWizardWorkerRpcUrl,
} from './sessionWizardWorkerRpc';
import {
  getSessionWizardDefaultWorkerUrl,
  isSessionWizardDefaultWorkerPlaceholderUrl,
} from './sessionWizardWorkerDefaults';
import { resolveSessionWizardWorkerBaseUrl } from './sessionWizardWorkerState';
type UnknownRecord = Record<string, unknown>;
type RuntimeDraft = UnknownRecord & {
  rpc?: { providers?: { path?: UnknownRecord }; path?: UnknownRecord };
  faucet?: UnknownRecord;
};

type WorkerBaseUrlParams = {
  draft?: RuntimeDraft | null;
  deployComplete?: boolean;
  deployWorkerUrl?: string;
  workerMode?: string;
  registryChainId?: unknown;
  networkId?: unknown;
};
type ResolveSessionWizardWorkerUrlSourceStateArgs = {
  defaultWorkerUrl?: unknown;
  deployedWorkerUrl?: unknown;
  deployVerifiedInUi?: unknown;
  resolvedWorkerBaseUrl?: unknown;
  visibleConfiguredWorkerUrl?: unknown;
  workerMode?: unknown;
};
export type SessionWizardWorkerUrlSourceState = {
  deployWorkerMatchesConfiguredUrl: boolean;
  usesDefaultWorkerUrl: boolean;
  workerUrlSource: string;
};

export const resolveSessionWizardWorkerBaseUrlFromDraft = ({
  draft,
  deployComplete = false,
  deployWorkerUrl = '',
}: WorkerBaseUrlParams = {}): string => {
  const fallbackWorkerUrl = getSessionWizardDefaultWorkerUrl();
  const configuredWorkerUrl = toStr(draft?.corsWorkerUrl).trim();
  const effectiveConfiguredWorkerUrl =
    !deployComplete && isSessionWizardDefaultWorkerPlaceholderUrl(configuredWorkerUrl, fallbackWorkerUrl)
      ? ''
      : configuredWorkerUrl;
  return resolveSessionWizardWorkerBaseUrl({
    configuredWorkerUrl: effectiveConfiguredWorkerUrl,
    deployWorkerUrl: deployComplete ? deployWorkerUrl : '',
    fallbackWorkerUrl,
    workerMode: 'custom',
  });
};

export const resolveSessionWizardWorkerUrlSourceState = ({
  defaultWorkerUrl = '',
  deployedWorkerUrl = '',
  deployVerifiedInUi = false,
  resolvedWorkerBaseUrl = '',
  visibleConfiguredWorkerUrl = '',
  workerMode = '',
}: ResolveSessionWizardWorkerUrlSourceStateArgs = {}): SessionWizardWorkerUrlSourceState => {
  const usesDefaultWorkerUrl =
    workerMode === 'default' &&
    !!visibleConfiguredWorkerUrl &&
    !!defaultWorkerUrl &&
    visibleConfiguredWorkerUrl === defaultWorkerUrl;
  const deployWorkerMatchesConfiguredUrl =
    !!visibleConfiguredWorkerUrl && !!deployedWorkerUrl && visibleConfiguredWorkerUrl === deployedWorkerUrl;
  const workerUrlSource = !resolvedWorkerBaseUrl
    ? tr('missing (set worker URL)')
    : workerMode === 'default' || usesDefaultWorkerUrl
      ? tr('default worker')
      : deployVerifiedInUi && deployWorkerMatchesConfiguredUrl
        ? tr('deployed worker URL (verified this run)')
        : deployVerifiedInUi && !deployWorkerMatchesConfiguredUrl
          ? tr('custom worker URL changed after deploy (re-deploy to verify)')
          : tr('custom worker URL (not verified in this run)');

  return {
    deployWorkerMatchesConfiguredUrl,
    usesDefaultWorkerUrl,
    workerUrlSource,
  };
};

const resolveSessionWizardWorkerRuntimeChainId = ({
  draft,
  registryChainId,
  networkId,
}: {
  draft?: RuntimeDraft | null;
  registryChainId?: unknown;
  networkId?: unknown;
} = {}): number | null => Number(registryChainId || draft?.networkChainId || networkId || 0) || null;

export const resolveSessionWizardWorkerRpcUrlFromDraft = ({
  draft,
  registryChainId,
  networkId,
  workerSecrets = null,
}: {
  draft?: RuntimeDraft | null;
  registryChainId?: unknown;
  networkId?: unknown;
  workerSecrets?: UnknownRecord | null;
} = {}): string => {
  const secretRpcUrl = toStr(workerSecrets?.customRpcUrl).trim();
  if (secretRpcUrl) return secretRpcUrl;
  const chainId = resolveSessionWizardWorkerRuntimeChainId({ draft, registryChainId, networkId });
  const providers = draft?.rpc?.providers || {};
  const pathProvider = providers.path || draft?.rpc?.path || {};
  return resolveSessionWizardWorkerRpcUrl({
    chainId,
    pathProvider,
    faucetRpcUrl: draft?.faucet?.rpcUrl,
  });
};

export const resolveSessionWizardWorkerRpcUrlMapFromDraft = ({
  draft,
  registryChainId,
  networkId,
  workerSecrets = null,
}: {
  draft?: RuntimeDraft | null;
  registryChainId?: unknown;
  networkId?: unknown;
  workerSecrets?: UnknownRecord | null;
} = {}): Record<string, string[]> => {
  const providers = draft?.rpc?.providers || {};
  const pathProvider = providers.path || draft?.rpc?.path || {};
  const chainId = resolveSessionWizardWorkerRuntimeChainId({ draft, registryChainId, networkId });
  const map = buildSessionWizardWorkerRpcUrlMap({ chainId, pathProvider });
  const secretRpcUrl = toStr(workerSecrets?.customRpcUrl).trim();
  if (!secretRpcUrl || !chainId) return map;
  const key = String(chainId);
  const existing = Array.isArray(map[key]) ? map[key] : [];
  const seen = new Set<string>();
  const merged = [secretRpcUrl, ...existing].filter((url) => {
    const cleaned = toStr(url).trim();
    if (!cleaned || seen.has(cleaned)) return false;
    seen.add(cleaned);
    return true;
  });
  return {
    ...map,
    [key]: merged,
  };
};

export const resolveSessionWizardWorkerFaucetConfigFromDraft = ({
  draft,
  registryChainId,
  networkId,
  workerSecrets = null,
}: {
  draft?: RuntimeDraft | null;
  registryChainId?: unknown;
  networkId?: unknown;
  workerSecrets?: UnknownRecord | null;
} = {}): {
  rpcUrl: string;
  amountEth: string;
  balanceThresholdEth: string;
} => {
  const faucetCfg = draft?.faucet || {};
  const fallbackIfUnset = (value: unknown, fallback: unknown): string => {
    const cleaned = toStr(value).trim();
    return cleaned ? cleaned : toStr(fallback).trim();
  };
  const chainId = resolveSessionWizardWorkerRuntimeChainId({ draft, registryChainId, networkId });
  const defaultRpcUrl =
    resolveSessionWizardWorkerRpcUrlFromDraft({ draft, registryChainId, networkId, workerSecrets }) ||
    getDefaultHttpRpc(chainId) ||
    resolveFallbackRpcUrl(chainId);
  return {
    rpcUrl: fallbackIfUnset(faucetCfg.rpcUrl, defaultRpcUrl),
    amountEth: fallbackIfUnset(faucetCfg.amountEth, '0.0002'),
    balanceThresholdEth: fallbackIfUnset(faucetCfg.balanceThresholdEth, '0.001'),
  };
};

export const getSessionWizardWorkerLimitInputError = (value: unknown): string => {
  const raw = toStr(value).trim();
  if (raw === '') return '';
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0 || !Number.isInteger(numeric)) {
    return tr('Use a whole number of 0 or higher.');
  }
  return '';
};

export const normalizeSessionWizardWorkerLimitInput = (value: unknown): number | null => {
  const raw = toStr(value).trim();
  if (raw === '') return null;
  if (getSessionWizardWorkerLimitInputError(raw)) return null;
  const numeric = Number(raw);
  return numeric;
};

export const validateSessionWizardWorkerLimits = ({
  perWalletPerDay,
  perAnonymousIpPerDay,
}: {
  perWalletPerDay?: unknown;
  perAnonymousIpPerDay?: unknown;
} = {}): string => {
  const walletError = getSessionWizardWorkerLimitInputError(perWalletPerDay);
  if (walletError) return tr('Authenticated requests per wallet per day: {error}', { error: walletError });
  const anonymousError = getSessionWizardWorkerLimitInputError(perAnonymousIpPerDay);
  if (anonymousError) return tr('Anonymous requests per IP per day: {error}', { error: anonymousError });
  return '';
};

// Always the full object: a blank limit is sent as null, which every Worker
// reads like an absent one. Older Workers merge limit keys on set-config, so
// leaving a cleared limit out would keep its old value there.
export const buildSessionWizardWorkerLimits = ({
  perWalletPerDay,
  perAnonymousIpPerDay,
}: {
  perWalletPerDay?: unknown;
  perAnonymousIpPerDay?: unknown;
} = {}) => {
  const validationError = validateSessionWizardWorkerLimits({ perWalletPerDay, perAnonymousIpPerDay });
  if (validationError) throw new Error(validationError);
  return {
    perWalletPerDay: normalizeSessionWizardWorkerLimitInput(perWalletPerDay),
    perAnonymousIpPerDay: normalizeSessionWizardWorkerLimitInput(perAnonymousIpPerDay),
  };
};

export const parseSessionWizardAllowOriginsInput = (value: unknown): string[] => {
  const raw = toStr(value).trim();
  if (!raw) return [];
  const entries = raw
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const normalized = normalizeOriginList(entries);
  return normalized.length ? normalized : normalizeOriginList(DEFAULT_WORKER_ALLOWED_ORIGINS);
};
