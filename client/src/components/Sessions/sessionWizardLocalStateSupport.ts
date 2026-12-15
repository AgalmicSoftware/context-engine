import { useRef } from 'react';
import { createLogger } from '../../utilities/logging';
import { buildPublicRoute } from '../../utilities/ui/publicUrl.js';
import { setupAddressQuery } from './setup/setupAddressChoices';
import {
  clearSessionWizardDraftCache,
  readSessionWizardDraftCache,
  writeSessionWizardDraftCache,
  type SessionWizardPublicationIdentityInput,
} from './sessionWizardDraftCache.js';
import {
  clearSessionWizardPendingSbtDraftsCache,
  purgeLegacySessionWizardPendingSbtDrafts,
  writeSessionWizardPendingSbtDraftsCache,
  type PendingSbtDraft,
} from './hooks/usePendingSbtDrafts.js';
import {
  clearSessionWizardWorkerSettlement,
  type SessionWizardWorkerSettlementInput,
} from './sessionWizardWorkerSettlement.js';
import type { AnyRecord, WorkerSecretsLike } from '../shellTypes';

const log = createLogger('general');

const normalizeStableObjectValue = (value: unknown): AnyRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const getStableObjectSignature = (value: AnyRecord = {}): string => {
  try {
    return JSON.stringify(normalizeStableObjectValue(value));
  } catch (_) {
    return '';
  }
};

export const useStableSerializedObject = (value: AnyRecord | null | undefined): AnyRecord => {
  const normalizedValue = normalizeStableObjectValue(value);
  const signature = getStableObjectSignature(normalizedValue);
  const stableRef = useRef({ signature, value: normalizedValue });
  if (stableRef.current.signature !== signature) {
    stableRef.current = { signature, value: normalizedValue };
  }
  return stableRef.current.value;
};

type ReadCacheDeps = {
  readDraftCache?: () => unknown | null;
};

type LoggerLike = {
  warn?: (...args: unknown[]) => void;
};

type WriteCacheDeps = {
  expectedCachedPayload?: unknown;
  logger?: LoggerLike;
  writeDraftCache?: typeof writeSessionWizardDraftCache;
};

type ClearCacheDeps = {
  clearDraftCache?: typeof clearSessionWizardDraftCache;
  clearPendingSbtDrafts?: typeof clearSessionWizardPendingSbtDraftsCache;
  expectedPublicationIdentity?: SessionWizardPublicationIdentityInput | null;
  expectedWorkerIdentity?: SessionWizardWorkerSettlementInput | null;
  logger?: LoggerLike;
  preservedPendingSbtDrafts?: PendingSbtDraft[];
  retainPendingSbtDrafts?: boolean;
  workerSettlement?: SessionWizardWorkerSettlementInput | null;
};

type FreshSessionWizardDeps = {
  clearCache?: typeof clearSessionWizardCache;
  clearWorkerSettlement?: typeof clearSessionWizardWorkerSettlement;
  navigate?: (target: string) => void;
  settlement?: SessionWizardWorkerSettlementInput | null;
};

export type SessionWizardCachedState = Record<string, unknown> & {
  defaultGateId?: unknown;
  deployComplete?: unknown;
  deployForm?: AnyRecord;
  deployWorkerUrl?: unknown;
  draft?: AnyRecord;
  encryptedFieldGates?: AnyRecord;
  encryptionGates?: AnyRecord[];
  featuredDraftGateAutoLink?: unknown;
  gateSelections?: AnyRecord;
  lastManualSlug?: unknown;
  manualGasLimit?: unknown;
  manualGasPriceGwei?: unknown;
  manualMaxFeePerGasGwei?: unknown;
  manualMaxPriorityFeePerGasGwei?: unknown;
  privateSlugMode?: unknown;
  provisionedSponsoredContext?:
    | (AnyRecord & {
        fields?: AnyRecord;
        sessionSlug?: unknown;
        workerUrl?: unknown;
      })
    | null;
  resourceGateMap?: Record<string, string | string[]>;
  sessionId?: unknown;
  terminalWorkerSettlement?: unknown;
  workerSecrets?: WorkerSecretsLike;
  workerSecretsEnabled?: unknown;
  persistWorkerSecrets?: unknown;
  pendingWorkerGroupDrafts?: unknown;
};

const isSessionWizardCachedState = (value: unknown): value is SessionWizardCachedState =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export const readSessionWizardCache = ({
  readDraftCache = readSessionWizardDraftCache,
}: ReadCacheDeps = {}): SessionWizardCachedState | null => {
  const cachedValue = readDraftCache();
  return isSessionWizardCachedState(cachedValue) ? cachedValue : null;
};

export const writeSessionWizardCache = (payload: unknown, options: WriteCacheDeps = {}) => {
  const { expectedCachedPayload, logger = log, writeDraftCache = writeSessionWizardDraftCache } = options;
  const result = Object.prototype.hasOwnProperty.call(options, 'expectedCachedPayload')
    ? writeDraftCache(payload, { expectedCachedPayload })
    : writeDraftCache(payload);
  if (!result.ok) logger.warn?.('SessionWizard: fallback', result.error || result.status);
  return result;
};

export const clearSessionWizardCache = ({
  clearDraftCache = clearSessionWizardDraftCache,
  clearPendingSbtDrafts = clearSessionWizardPendingSbtDraftsCache,
  expectedPublicationIdentity,
  expectedWorkerIdentity,
  logger = log,
  preservedPendingSbtDrafts,
  retainPendingSbtDrafts = false,
  workerSettlement,
}: ClearCacheDeps = {}) => {
  const persistPendingSbtDrafts = () => {
    if (preservedPendingSbtDrafts === undefined) {
      if (!retainPendingSbtDrafts) return clearPendingSbtDrafts();
      const purgeResult = purgeLegacySessionWizardPendingSbtDrafts();
      return {
        ...purgeResult,
        status: purgeResult.ok ? ('ok' as const) : ('partial-failure' as const),
      };
    }
    const writeResult = writeSessionWizardPendingSbtDraftsCache(preservedPendingSbtDrafts);
    return {
      ok: writeResult.ok,
      removed: writeResult.ok ? 1 : 0,
      failed: writeResult.ok ? 0 : 1,
      status: writeResult.ok ? ('ok' as const) : ('partial-failure' as const),
    };
  };
  const result = clearDraftCache({
    clearPendingSbtDrafts: persistPendingSbtDrafts,
    expectedPublicationIdentity,
    expectedWorkerIdentity,
    workerSettlement,
  });
  if (!result.ok && result.status !== 'missing-storage') {
    logger.warn?.('SessionWizard: fallback', result.status);
  }
  return result;
};

export const startFreshSessionWizard = ({
  clearCache = clearSessionWizardCache,
  clearWorkerSettlement = clearSessionWizardWorkerSettlement,
  navigate = (target) => window.location.assign(target),
  settlement,
}: FreshSessionWizardDeps = {}) => {
  const clearResult = clearCache({ expectedWorkerIdentity: settlement });
  if (!clearResult.ok) return clearResult;
  const settlementClearResult = clearWorkerSettlement(settlement || {});
  if (!settlementClearResult.ok) return settlementClearResult;
  // The next session is asked for the same way as this one.
  navigate(`${buildPublicRoute('/new')}${setupAddressQuery()}`);
  return clearResult;
};
