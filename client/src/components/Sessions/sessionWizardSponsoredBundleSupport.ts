import { normalizeSparseSponsoredBundlePayload } from '../../utilities/arweave/sponsoredBundles.js';
import { upsertCachedSessionWorkerConfig } from '../../utilities/session/sessionWorkerConfigCache.js';
import { normalizeWorkerUrl as normalizeWorkerAuthUrl } from '../../utilities/worker/workerAuth.js';
import { toStr } from '../../utilities/shared/primitives.js';
import { tr } from '../../utilities/i18n/translate';
import { shouldCacheSessionWorkerConfigAfterDeploy } from './sessionWizardWorkerState';
type UnknownRecord = Record<string, unknown>;

type SponsoredBundleLike = UnknownRecord & {
  meta?: UnknownRecord;
};
type SponsoredBundleInput = SponsoredBundleLike | null | undefined;

export const resolveSponsoredBundleBootstrapWorkerUrl = (bundle: SponsoredBundleInput = {}): string =>
  normalizeWorkerAuthUrl(toStr(bundle?.bootstrapWorkerUrl || bundle?.meta?.sourceWorkerUrl || '').trim());

export const buildSponsoredBundleAppliedStatusMessage = (sponsoredBundle: SponsoredBundleInput = {}): string => {
  const normalizedBundle: UnknownRecord = normalizeSparseSponsoredBundlePayload(sponsoredBundle);
  const appliedLabels = [];
  if (toStr(normalizedBundle?.openaiKey).trim()) appliedLabels.push(tr('OpenAI key'));
  if (toStr(normalizedBundle?.arweaveJwk).trim()) appliedLabels.push(tr('Arweave wallet'));
  if (toStr(normalizedBundle?.faucetPrivateKey).trim() || toStr(normalizedBundle?.faucetGrantToken).trim()) {
    appliedLabels.push(tr('faucet funding'));
  }
  if (toStr(normalizedBundle?.customRpcUrl).trim()) appliedLabels.push(tr('RPC URL'));
  if (
    toStr(normalizedBundle?.litApiBase).trim() ||
    toStr(normalizedBundle?.litGroupId).trim() ||
    toStr(normalizedBundle?.litPkpId).trim() ||
    toStr(normalizedBundle?.litActionCid).trim()
  ) {
    appliedLabels.push(tr('Lit Chipotle config'));
  }
  if (toStr(normalizedBundle?.litAccountApiKey).trim()) appliedLabels.push(tr('Lit API key'));
  if (toStr(normalizedBundle?.litUsageApiKey).trim()) appliedLabels.push(tr('Lit usage key'));
  if (toStr(normalizedBundle?.deployGrantToken).trim()) appliedLabels.push(tr('deploy access'));
  return appliedLabels.length
    ? tr('Sponsored resources applied: {resources}.', { resources: appliedLabels.join(', ') })
    : tr('Sponsored resources applied.');
};

export const cacheSessionWorkerConfigAfterDeploy = ({
  deployStatusCode,
  deployPartial,
  configSyncStatus,
  workerUrl,
  slug,
  sessionIdHex,
  registryChainId,
  config,
}: {
  deployStatusCode?: unknown;
  deployPartial?: unknown;
  configSyncStatus?: UnknownRecord | null;
  workerUrl?: unknown;
  slug?: unknown;
  sessionIdHex?: unknown;
  registryChainId?: unknown;
  config?: UnknownRecord | null;
} = {}) => {
  if (
    !shouldCacheSessionWorkerConfigAfterDeploy({
      deployStatusCode,
      deployPartial,
      configSyncStatus,
      workerUrl,
    })
  ) {
    return false;
  }
  upsertCachedSessionWorkerConfig({
    slug,
    sessionIdHex,
    registryChainId,
    config,
  });
  return true;
};
