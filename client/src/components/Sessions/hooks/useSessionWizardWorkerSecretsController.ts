import { describeHostedFaucetSetup, faucetAddressFromKey } from '../sessionWizardHostedFaucet';
import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from 'react';
import {
  createLitHooks,
  getGlobalLitHooks,
  resolveLitChain,
  setGlobalLitHooks,
} from '../../../utilities/crypto/litProtocol.js';
import { buildSponsoredFlagFields as buildSponsoredSessionFlagFields } from '../../../utilities/session/sponsoredFlags.js';
import { toStr } from '../../../utilities/shared/primitives.js';
import { waitOutSignInLimit } from '../../../utilities/worker/signInLimitWait';
import { getWorkerSessionToken } from '../../../utilities/worker/workerAuth';
import { tr } from '../../../utilities/i18n/translate';
import { resolveSessionWizardModeRequirements } from '../sessionWizardModeRequirements';
import {
  arweavePublishAdapter,
  workerAuthPublishAdapter,
} from '../../../domains/sessions/publish/sessionPublishAdapters.js';
import { resolveSessionWizardResourceSecretFields } from '../sessionWizardResourceConfig';
import { normalizeSessionWizardSlug as normalizeSlug } from '../sessionWizardUrlSupport';
import {
  parseSessionWizardAllowOriginsInput,
  resolveSessionWizardWorkerBaseUrlFromDraft,
  resolveSessionWizardWorkerFaucetConfigFromDraft,
  resolveSessionWizardWorkerRpcUrlFromDraft,
  resolveSessionWizardWorkerRpcUrlMapFromDraft,
} from '../sessionWizardWorkerRuntimeSupport';
import {
  CHIPOTLE_LIT_CONFIG_FIELDS,
  resolveSessionWizardLitCredentialPathReadiness,
  sanitizeSessionWizardSponsoredFieldSnapshotForLitMode,
  sanitizeSessionWizardWorkerSecretsForLitMode,
} from '../sessionWizardWorkerSecretSupport';
import type { ChainIdLike, NetworkLike, WorkerSecretsLike } from '../../shellTypes';

type UnknownRecord = Record<string, unknown>;

type BootstrapAdminActionInput = {
  statement?: unknown;
  targetSlug?: unknown;
  workerUrl?: unknown;
  accountOverride?: unknown;
};

type TypedAdminActionInput = {
  action?: string;
  body?: UnknownRecord;
  targetSlug?: unknown;
  workerUrl?: unknown;
  accountOverride?: unknown;
};

type PublishArweaveUploadOptionsInput = {
  arweaveJwk?: string;
  workerUrl?: string;
  sessionSlug?: string;
  authAccount?: string;
};

type UseSessionWizardWorkerSecretsControllerOptions = {
  account?: string;
  provider?: unknown;
  network?: NetworkLike;
  draft: UnknownRecord;
  deployComplete: boolean;
  deployWorkerUrl: string;
  workerSecrets: WorkerSecretsLike;
  workerSecretsEnabled: boolean;
  workerAllowOrigins: string;
  provisionedSponsoredContext?: (UnknownRecord & { fields?: UnknownRecord }) | null;
  registryChainId?: ChainIdLike;
  getCurrentWorkerSecrets: () => WorkerSecretsLike;
  getCurrentEnabledWorkerSecrets: () => WorkerSecretsLike;
  applyWorkerSecretsUpdate: (nextValueOrUpdater: unknown) => unknown;
  updateDraftValue: (path: string[], value: unknown) => void;
  resolvedWalletAccountRef: MutableRefObject<string>;
  resolveChipotleHookConfig: (input: {
    workerSecretsEnabled?: boolean;
    workerSecrets?: WorkerSecretsLike | UnknownRecord;
    resolvedWorkerUrl?: string;
    draft?: UnknownRecord | null;
  }) => UnknownRecord | null;
};

const useSessionWizardWorkerSecretsController = ({
  account,
  provider,
  network,
  draft,
  deployComplete,
  deployWorkerUrl,
  workerSecrets,
  workerSecretsEnabled,
  workerAllowOrigins,
  provisionedSponsoredContext,
  registryChainId,
  getCurrentWorkerSecrets,
  getCurrentEnabledWorkerSecrets,
  applyWorkerSecretsUpdate,
  updateDraftValue,
  resolvedWalletAccountRef,
  resolveChipotleHookConfig,
}: UseSessionWizardWorkerSecretsControllerOptions) => {
  const resolveWorkerBaseUrl = useCallback(
    () =>
      resolveSessionWizardWorkerBaseUrlFromDraft({
        draft,
        deployComplete,
        deployWorkerUrl,
      }),
    [deployComplete, deployWorkerUrl, draft],
  );

  const resolveWorkerRpcUrl = useCallback(
    () =>
      resolveSessionWizardWorkerRpcUrlFromDraft({
        draft,
        registryChainId,
        networkId: network?.id,
        workerSecrets: getCurrentEnabledWorkerSecrets(),
      }),
    [draft, getCurrentEnabledWorkerSecrets, network?.id, registryChainId],
  );

  const resolveWorkerRpcUrlMap = useCallback(
    () =>
      resolveSessionWizardWorkerRpcUrlMapFromDraft({
        draft,
        registryChainId,
        networkId: network?.id,
        workerSecrets: getCurrentEnabledWorkerSecrets(),
      }),
    [draft, getCurrentEnabledWorkerSecrets, network?.id, registryChainId],
  );

  const resolveWorkerFaucetConfig = useCallback(
    () =>
      resolveSessionWizardWorkerFaucetConfigFromDraft({
        draft,
        registryChainId,
        networkId: network?.id,
        workerSecrets: getCurrentEnabledWorkerSecrets(),
      }),
    [draft, getCurrentEnabledWorkerSecrets, network?.id, registryChainId],
  );

  const parseAllowOriginsInput = useCallback(
    () => parseSessionWizardAllowOriginsInput(workerAllowOrigins),
    [workerAllowOrigins],
  );

  const resolvedWorkerBaseUrlForDelegation = resolveWorkerBaseUrl();
  const effectiveDefaultWorkerRpcUrl = toStr(resolveWorkerRpcUrl()).trim();

  const getResourceSecretFields = useCallback(
    (resourceKey: string) => {
      return resolveSessionWizardResourceSecretFields(resourceKey, draft?.ai, draft?.interviewModeEnabled !== false);
    },
    [draft?.ai, draft?.interviewModeEnabled],
  );

  const buildSponsoredFlagFields = useCallback(
    (secretsSnapshot: WorkerSecretsLike = getCurrentWorkerSecrets()) => {
      const currentSlug = normalizeSlug(draft?.slug || '');
      const currentWorkerUrl = workerAuthPublishAdapter.normalizeWorkerUrl(resolvedWorkerBaseUrlForDelegation);
      const fallbackFields =
        currentSlug &&
        currentSlug === normalizeSlug(provisionedSponsoredContext?.sessionSlug || '') &&
        (!currentWorkerUrl ||
          !provisionedSponsoredContext?.workerUrl ||
          currentWorkerUrl === provisionedSponsoredContext.workerUrl)
          ? provisionedSponsoredContext?.fields
          : {};

      return buildSponsoredSessionFlagFields({
        secrets: sanitizeSessionWizardWorkerSecretsForLitMode(secretsSnapshot),
        fallbackFields: sanitizeSessionWizardSponsoredFieldSnapshotForLitMode(fallbackFields),
        workerSecretsEnabled,
      });
    },
    [
      draft?.slug,
      getCurrentWorkerSecrets,
      provisionedSponsoredContext,
      resolvedWorkerBaseUrlForDelegation,
      workerSecretsEnabled,
    ],
  );

  const getMissingWorkerSecretsForDeploy = useCallback(
    (secretsSnapshot = getCurrentWorkerSecrets()) => {
      const modeRequirements = resolveSessionWizardModeRequirements(draft?.sessionModeProfile, {
        sessionConfig: draft,
      });
      const missing = [];
      if (describeHostedFaucetSetup(draft).enabled && !faucetAddressFromKey(secretsSnapshot.faucetPrivateKey)) {
        missing.push(tr('Valid faucet private key'));
      }
      if (modeRequirements.selected) {
        resolveSessionWizardResourceSecretFields('ai', draft?.ai, draft?.interviewModeEnabled !== false).forEach(
          (field) => {
            if (field.required !== false && !toStr(secretsSnapshot?.[field.key]).trim()) missing.push(field.label);
          },
        );
      } else if (!toStr(secretsSnapshot.openaiKey).trim()) {
        missing.push(tr('OpenAI key'));
      }
      if (
        (!modeRequirements.selected || modeRequirements.requiresArweave) &&
        !toStr(secretsSnapshot.arweaveJwk).trim()
      ) {
        missing.push(tr('Arweave JWK'));
      }
      const rpcUrl = resolveWorkerRpcUrl();
      if ((!modeRequirements.selected || modeRequirements.requiresRpc) && !rpcUrl) missing.push(tr('Worker RPC URL'));
      const litCredentialPath = resolveSessionWizardLitCredentialPathReadiness(secretsSnapshot);
      const hasAnyChipotleField =
        CHIPOTLE_LIT_CONFIG_FIELDS.some((key) => !!toStr(secretsSnapshot?.[key]).trim()) ||
        !!toStr(secretsSnapshot?.litAccountApiKey).trim() ||
        !!toStr(secretsSnapshot?.litUsageApiKey).trim();
      const accountKeyOnlyChipotleConfig = !!toStr(secretsSnapshot?.litAccountApiKey).trim();
      const bootstrapOnlyChipotleConfig =
        accountKeyOnlyChipotleConfig ||
        (!!toStr(secretsSnapshot?.litApiBase).trim() &&
          !toStr(secretsSnapshot?.litGroupId).trim() &&
          !toStr(secretsSnapshot?.litPkpId).trim() &&
          !toStr(secretsSnapshot?.litActionCid).trim() &&
          !toStr(secretsSnapshot?.litUsageApiKey).trim());
      if (modeRequirements.selected && modeRequirements.requiresLit && !litCredentialPath.hasDeployCredentialPath) {
        // The account key can create the runtime; without it, all public tuple
        // fields plus a usage key must already exist as one credential path.
        missing.push(tr('Lit API key or complete Lit runtime credentials'));
      } else if (!modeRequirements.selected && hasAnyChipotleField && !bootstrapOnlyChipotleConfig) {
        const requiredChipotleFields = [
          ['litApiBase', tr('Lit API base')],
          ['litGroupId', tr('Lit group ID')],
          ['litPkpId', tr('Lit PKP ID')],
        ];
        requiredChipotleFields.forEach(([key, label]) => {
          if (!toStr(secretsSnapshot?.[key]).trim()) missing.push(label);
        });
      }
      return missing;
    },
    [draft, getCurrentWorkerSecrets, resolveWorkerRpcUrl],
  );

  const chipotleHookWorkerSecrets = useMemo<WorkerSecretsLike>(
    () => ({
      litApiBase: workerSecrets.litApiBase,
      litGroupId: workerSecrets.litGroupId,
      litPkpId: workerSecrets.litPkpId,
      litActionCid: workerSecrets.litActionCid,
      litAuthorizationVersion: workerSecrets.litAuthorizationVersion,
      litAuthorizationSigner: workerSecrets.litAuthorizationSigner,
      litAccountApiKey: workerSecrets.litAccountApiKey,
      litUsageApiKey: workerSecrets.litUsageApiKey,
    }),
    [
      workerSecrets.litAccountApiKey,
      workerSecrets.litActionCid,
      workerSecrets.litAuthorizationVersion,
      workerSecrets.litAuthorizationSigner,
      workerSecrets.litApiBase,
      workerSecrets.litGroupId,
      workerSecrets.litPkpId,
      workerSecrets.litUsageApiKey,
    ],
  );

  useEffect(() => {
    const previousHooks = getGlobalLitHooks();
    const chainId = Number(registryChainId || draft?.networkChainId || network?.id || 0) || null;
    const chipotle = resolveChipotleHookConfig({
      workerSecretsEnabled,
      workerSecrets: chipotleHookWorkerSecrets,
      resolvedWorkerUrl: resolvedWorkerBaseUrlForDelegation,
      draft,
    });
    const nextHooks = chipotle
      ? createLitHooks({
          providerLike: provider,
          account,
          chainId,
          litChain: resolveLitChain({ chainId }),
          litNetwork: 'chipotle',
          chipotle,
        })
      : null;
    setGlobalLitHooks(nextHooks);
    return () => {
      setGlobalLitHooks(previousHooks);
    };
  }, [
    account,
    draft,
    network?.id,
    provider,
    registryChainId,
    resolveChipotleHookConfig,
    resolvedWorkerBaseUrlForDelegation,
    chipotleHookWorkerSecrets,
    workerSecretsEnabled,
  ]);

  const clearWorkerSecretFields = useCallback(() => {
    const aiConfig =
      draft?.ai && typeof draft.ai === 'object' && !Array.isArray(draft.ai) ? (draft.ai as UnknownRecord) : {};
    const aiProviders =
      aiConfig.providers && typeof aiConfig.providers === 'object' && !Array.isArray(aiConfig.providers)
        ? (aiConfig.providers as UnknownRecord)
        : {};
    Object.keys(aiProviders).forEach((key) => {
      updateDraftValue(['ai', 'providers', key, 'apiKey'], '');
      updateDraftValue(['ai', 'providers', key, 'encryptedApiKey'], '');
    });
    const rpcConfig =
      draft?.rpc && typeof draft.rpc === 'object' && !Array.isArray(draft.rpc) ? (draft.rpc as UnknownRecord) : {};
    const rpcProviders =
      rpcConfig.providers && typeof rpcConfig.providers === 'object' && !Array.isArray(rpcConfig.providers)
        ? (rpcConfig.providers as UnknownRecord)
        : {};
    Object.keys(rpcProviders).forEach((key) => {
      updateDraftValue(['rpc', 'providers', key, 'apiKey'], '');
      updateDraftValue(['rpc', 'providers', key, 'encryptedApiKey'], '');
    });
    updateDraftValue(['arweave', 'jwk'], '');
    updateDraftValue(['arweave', 'encryptedJwk'], '');
    updateDraftValue(['faucet', 'privateKey'], '');
    updateDraftValue(['faucet', 'encryptedPrivateKey'], '');
  }, [draft?.ai, draft?.rpc, updateDraftValue]);

  const clearCachedArweaveJwkAfterUpload = useCallback(() => {
    applyWorkerSecretsUpdate((prev: WorkerSecretsLike) => ({ ...prev, arweaveJwk: '' }));
  }, [applyWorkerSecretsUpdate]);

  const signBootstrapAdminAction = useCallback(
    async ({
      statement = '',
      targetSlug = '',
      workerUrl = '',
      accountOverride = '',
    }: BootstrapAdminActionInput = {}) => {
      const baseUrl = workerAuthPublishAdapter.normalizeWorkerUrl(toStr(workerUrl || resolveWorkerBaseUrl()).trim());
      // i18n-ignore: publishUploadAuth matches 'worker url is missing' to tell an unreachable Worker
      if (!baseUrl) throw new Error('Worker URL is missing.');
      const authAccount = toStr(accountOverride || resolvedWalletAccountRef.current || account).trim();
      return workerAuthPublishAdapter.buildSignedBootstrapAdminAuth({
        slug: normalizeSlug(targetSlug),
        workerUrl: baseUrl,
        statement: toStr(statement).trim(),
        context: {
          account: authAccount,
          chainId: Number(registryChainId || draft.networkChainId || network?.id || 1) || 1,
          providerLike: typeof provider === 'string' ? provider : undefined,
        },
      });
    },
    [
      account,
      draft.networkChainId,
      network?.id,
      provider,
      registryChainId,
      resolveWorkerBaseUrl,
      resolvedWalletAccountRef,
    ],
  );

  const buildSessionWizardPublishArweaveUploadOptions = useCallback(
    async ({
      arweaveJwk = '',
      workerUrl = '',
      sessionSlug = '',
      authAccount = '',
    }: PublishArweaveUploadOptionsInput = {}) => {
      const modeRequirements = resolveSessionWizardModeRequirements(draft?.sessionModeProfile, {
        sessionConfig: draft,
      });
      const requiresDirectRegistryUpload =
        modeRequirements.selected &&
        modeRequirements.publish.registerSession &&
        modeRequirements.publish.uploadMetadata;
      const resolvedArweaveJwk = toStr(arweaveJwk).trim();
      if (requiresDirectRegistryUpload && !resolvedArweaveJwk) {
        throw new Error(tr('An Arweave JWK is required for registry-canonical metadata uploads.'));
      }
      return arweavePublishAdapter.resolveUploadOptions({
        arweaveJwk: resolvedArweaveJwk,
        workerUrl: requiresDirectRegistryUpload ? '' : workerUrl,
        preferDirectArweaveUpload: requiresDirectRegistryUpload || !!resolvedArweaveJwk,
        allowDirectFallbackOnBootstrapFailure: false,
        requireAdminAuthWithoutJwk: !requiresDirectRegistryUpload,
        buildAdminAuth: ({ workerUrl: resolvedWorkerUrl }) =>
          signBootstrapAdminAction({
            // i18n-ignore: statement the wallet signs and sends to the Worker
            statement: 'Admin request: bootstrap arweave upload',
            targetSlug: sessionSlug,
            workerUrl: resolvedWorkerUrl,
            accountOverride: authAccount,
          }),
      });
    },
    [draft, signBootstrapAdminAction],
  );

  const signTypedAdminActionOnce = useCallback(
    async ({
      action = 'set-config',
      body = {},
      targetSlug = '',
      workerUrl = '',
      accountOverride = '',
    }: TypedAdminActionInput = {}) => {
      const baseUrl = workerAuthPublishAdapter.normalizeWorkerUrl(toStr(workerUrl || resolveWorkerBaseUrl()).trim());
      // i18n-ignore: publishUploadAuth matches 'worker url is missing' to tell an unreachable Worker
      if (!baseUrl) throw new Error('Worker URL is missing.');
      const authAccount = toStr(accountOverride || resolvedWalletAccountRef.current || account).trim();
      return workerAuthPublishAdapter.buildSignedAdminActionAuth({
        action: toStr(action).trim() || 'set-config',
        slug: normalizeSlug(targetSlug),
        body,
        workerUrl: baseUrl,
        context: {
          account: authAccount,
          chainId: Number(registryChainId || draft.networkChainId || network?.id || 1) || 1,
          providerLike: typeof provider === 'string' ? provider : undefined,
        },
      });
    },
    [
      account,
      draft.networkChainId,
      network?.id,
      provider,
      registryChainId,
      resolveWorkerBaseUrl,
      resolvedWalletAccountRef,
    ],
  );

  // Each signed step of Create and Deploy asks the Worker for its own sign-in, and a Worker takes five a
  // minute: two for the settings and one per group. A step that meets the limit waits it out and carries on.
  const [signInLimitWaiting, setSignInLimitWaiting] = useState(false);
  const withSignInLimitWait = useCallback(
    <T>(step: () => Promise<T>) => waitOutSignInLimit(step, { onWaiting: setSignInLimitWaiting }),
    [],
  );
  const signTypedAdminAction = useCallback<typeof signTypedAdminActionOnce>(
    (input) => withSignInLimitWait(() => signTypedAdminActionOnce(input)),
    [signTypedAdminActionOnce, withSignInLimitWait],
  );
  const getGroupImageToken = useCallback<typeof getWorkerSessionToken>(
    (input) => withSignInLimitWait(() => getWorkerSessionToken(input)),
    [withSignInLimitWait],
  );

  return {
    buildSessionWizardPublishArweaveUploadOptions,
    buildSponsoredFlagFields,
    clearCachedArweaveJwkAfterUpload,
    clearWorkerSecretFields,
    effectiveDefaultWorkerRpcUrl,
    getMissingWorkerSecretsForDeploy,
    getResourceSecretFields,
    parseAllowOriginsInput,
    resolveWorkerBaseUrl,
    resolveWorkerFaucetConfig,
    resolveWorkerRpcUrl,
    resolveWorkerRpcUrlMap,
    resolvedWorkerBaseUrlForDelegation,
    signBootstrapAdminAction,
    signTypedAdminAction,
    signInLimitWaiting,
    getGroupImageToken,
  };
};

export default useSessionWizardWorkerSecretsController;
