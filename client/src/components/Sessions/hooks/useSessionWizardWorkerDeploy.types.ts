import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SessionWizardWorkerRequirementProof } from '../sessionWizardWorkerRequirementProof';
import type { ChainIdLike, NetworkLike, WorkerSecretsLike } from '../../shellTypes';
import type { verifySessionWizardWorkerPublicDeployment } from '../sessionWizardWorkerPublicVerification';

type UnknownRecord = Record<string, unknown>;

export type DeployFormLike = UnknownRecord & {
  apiToken?: string;
  workerName?: string;
  adminAddress?: string;
};

export type DraftLike = UnknownRecord & {
  slug?: string;
  corsWorkerUrl?: string;
  networkChainId?: ChainIdLike;
  blockLimits?: UnknownRecord;
  contracts?: UnknownRecord;
  rpc?: UnknownRecord & { providers?: Readonly<UnknownRecord> };
  faucet?: UnknownRecord;
};

export type SessionWizardWorkerDeployRuntime = {
  account?: string;
  resolvedAdminAddress?: string;
  provider?: UnknownRecord | null;
  network?: NetworkLike | null;
  loginComplete?: boolean;
  loginInProgress?: boolean;
  toggleLoginModal?: ((nextOpen?: boolean) => unknown) | null;
  registryAddress?: string;
  registryChainId?: ChainIdLike;
  workerMode?: string;
  bundleFile?: File | null;
  forceManualBundleFile?: boolean;
  normalModeBundleUrlOverride?: string;
  workerSecretsEnabled?: boolean;
  workerAllowOrigins?: string;
  workerLimitPerWallet?: string | number;
  workerLimitPerAnonymousIp?: string | number;
  embeddedDeployHelperEnabled?: boolean;
  deployHelperUrl?: string;
  latestChainBlock?: number | null;
  sessionId?: string | number | null;
  sessionIdHex?: string;
  workerCanonicalPublishCompleted?: boolean;
  deployComplete?: boolean;
  deployWorkerUrl?: string;
  workerRequirementProof?: SessionWizardWorkerRequirementProof | null;
  draft?: DraftLike | null;
  deployForm?: DeployFormLike | null;
};

export type SessionWizardWorkerDeployStateUpdate = {
  deployForm?: DeployFormLike;
  deployStatus?: string;
  deployInFlight?: boolean;
  deployComplete?: boolean;
  workerUrlAutoFilled?: boolean;
  workerMode?: string;
  deployWorkerUrl?: string;
  workerRequirementProof?: SessionWizardWorkerRequirementProof | null;
  provisionedSponsoredContext?: UnknownRecord;
  forceManualBundleFile?: boolean;
  normalModeBundleUrlOverride?: string;
};

export type UseSessionWizardWorkerDeployOptions = {
  refs?: {
    runtimeRef?: MutableRefObject<SessionWizardWorkerDeployRuntime | null>;
    resolvedWalletAccountRef?: MutableRefObject<string>;
    sponsoredBundleAppliedBundleRef?: MutableRefObject<UnknownRecord | null>;
  };
  getCurrentWorkerSecrets?: () => WorkerSecretsLike;
  applyWorkerSecretsUpdate?: (nextValueOrUpdater: unknown) => unknown;
  getMissingWorkerSecretsForDeploy?: (secretsSnapshot?: WorkerSecretsLike) => string[];
  resolveWorkerRpcUrl?: () => string;
  resolveWorkerRpcUrlMap?: () => Record<string, string[]>;
  resolveWorkerFaucetConfig?: () => UnknownRecord;
  parseAllowOriginsInput?: () => string[];
  signTypedAdminAction?: (options?: {
    action?: string;
    body?: UnknownRecord;
    targetSlug?: string;
    workerUrl?: string;
    accountOverride?: string;
  }) => Promise<UnknownRecord>;
  setDeployForm?: Dispatch<SetStateAction<DeployFormLike>>;
  updateDraftValue?: (path: string[], value: unknown) => void;
  updateDeploymentState?: (nextState?: SessionWizardWorkerDeployStateUpdate) => void;
  clearSelectedBundleFile?: () => void;
  verifyPublicWorkerDeployment?: typeof verifySessionWizardWorkerPublicDeployment;
};
