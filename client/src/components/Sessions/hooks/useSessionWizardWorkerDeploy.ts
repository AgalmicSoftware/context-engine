import { recoveryKeyFingerprint } from '../../../../../shared/crypto/recoveryKeyFingerprint.mjs';
import { useRecoveryKeyCustody } from '../useRecoveryKeyCustody';
import { useCallback, useRef, type MutableRefObject } from 'react';
import { utils as ethersUtils } from 'ethers';
import { normalizeSparseSponsoredBundlePayload } from '../../../utilities/arweave/sponsoredBundles.js';
import { normalizeBlockLimitsForConfig } from '../../../utilities/session/blockLimits.js';
import { buildSponsoredFlagFields as buildSponsoredSessionFlagFields } from '../../../utilities/session/sponsoredFlags.js';
import { cryptoUtils } from '../../../utilities/crypto/cryptography.js';
import { toStr } from '../../../utilities/shared/primitives.js';
import { tr } from '../../../utilities/i18n/translate';
import {
  buildWorkerSecretsPayload,
  syncWorkerConfigAfterPartialDeploy,
  syncWorkerSecretsAfterDeploy,
  withSecretsSyncStatus,
  withWorkerConfigSyncWarning,
} from '../sessionWizardSecrets.js';
import { buildSessionWizardWorkerConfigPayload } from '../sessionWizardWriteNormalization.js';
import {
  buildSessionWizardLitBootstrapRequest,
  buildSessionWizardLitProvisionRequest,
  syncWorkerLitActionProvisionAfterDeploy,
  syncWorkerLitSessionBootstrapAfterDeploy,
  withLitBootstrapSyncStatus,
  withLitProvisionSyncStatus,
} from '../sessionWizardChipotleLitSupport';
import {
  resolveSessionWizardBundleUrlForMode,
  resolveSessionWizardDeployBundleMode,
  resolveSessionWizardDeployBundlePayload,
  resolveSessionWizardSponsoredReleaseBundlePayload,
  resolveSessionWizardSponsoredAutoDeployReadiness,
  shouldForceSessionWizardNormalModeManualBundleRetry,
} from '../sessionWizardPublishFlow';
import {
  describeSessionWizardSponsoredDeployFailure,
  normalizeSessionWizardDeployErrorMessage,
  withSessionWizardDeployHelperWorkersDevStatus,
} from '../sessionWizardDeployErrors';
import { publishVerifiedRuntime, resolveDeployWorkerState } from '../sessionWizardWorkerState';
import { getSessionSlugValidationError } from '../sessionWizardSlugValidation';
import {
  cacheSessionWorkerConfigAfterDeploy,
  resolveSponsoredBundleBootstrapWorkerUrl,
} from '../sessionWizardSponsoredBundleSupport';
import {
  resolveSessionWizardWorkerRuntimeReadiness,
  sanitizeSessionWizardWorkerSecretsForLitMode,
} from '../sessionWizardWorkerSecretSupport';
import {
  buildSessionWizardWorkerRequirementProof,
  resolveSessionWizardWorkerSecretSelection,
} from '../sessionWizardWorkerRequirementProof';
import {
  buildSessionWizardLitBootstrapRecovery,
  createSessionWizardEnsureWorkerSessionConfig,
  matchesSessionWizardLitBootstrapRecovery,
  mergeRecoveredSessionWizardLitRuntime,
  resolveCompleteSessionWizardLitRuntime,
  syncSessionWizardLitRuntimeConfigAfterDeploy,
  type SessionWizardLitBootstrapRecovery,
} from '../sessionWizardWorkerDeployLitRuntime';
import { getSessionWizardWorkerDeployValidationError } from '../sessionWizardWorkerRpc';
import { resolveSessionWizardModeRequirements } from '../sessionWizardModeRequirements';
import {
  requireSessionWizardAgentSessionWrappedCapability,
  resolveSessionWizardAgentSessionWrappedDeployment,
} from '../sessionWizardAgentSessionWrappedDeploy';
import { buildSessionWizardDeployStorageProfilePayload } from '../sessionWizardWorkerDeployStorage';
import {
  advanceSessionWizardDeployAttemptGeneration,
  isStructuredSessionWizardDeployAttemptConflict,
  markSessionWizardDeployAttemptCompleted,
  resolveSessionWizardDeployAttemptIdentity,
  shouldRetainSessionWizardDeployAttemptIdentity,
} from '../sessionWizardDeployAttemptIdentity';
import {
  normalizeSessionWizardSlug as normalizeSlug,
  normalizeSessionWizardWorkerUrl as normalizeWorkerUrl,
} from '../sessionWizardUrlSupport';
import { verifyNativeSessionWorker } from '../sessionWizardNativeWorkerVerification';
import {
  completeSessionWizardWorkerPublicDeployment,
  verifySessionWizardWorkerPublicDeployment,
} from '../sessionWizardWorkerPublicVerification';
import { postSessionWizardLitBootstrap } from '../sessionWizardWorkerDeployRequests';
import {
  resolveSessionWizardWorkerFaucetConfigFromDraft,
  resolveSessionWizardWorkerRpcUrlFromDraft,
  resolveSessionWizardWorkerRpcUrlMapFromDraft,
  buildSessionWizardWorkerLimits,
  validateSessionWizardWorkerLimits,
} from '../sessionWizardWorkerRuntimeSupport';
import type { AnyRecord, WorkerSecretSyncResult, WorkerSecretsLike } from '../../shellTypes';
import type {
  SessionWizardWorkerDeployRuntime,
  UseSessionWizardWorkerDeployOptions,
} from './useSessionWizardWorkerDeploy.types';

export type {
  SessionWizardWorkerDeployRuntime,
  SessionWizardWorkerDeployStateUpdate,
} from './useSessionWizardWorkerDeploy.types';

const readRuntime = (
  runtimeRef?: MutableRefObject<SessionWizardWorkerDeployRuntime | null>,
): SessionWizardWorkerDeployRuntime => {
  const current = runtimeRef?.current;
  return current && typeof current === 'object' ? current : {};
};

const useSessionWizardWorkerDeploy = ({
  refs = {},
  getCurrentWorkerSecrets = () => ({}),
  applyWorkerSecretsUpdate = () => undefined,
  getMissingWorkerSecretsForDeploy = () => [],
  resolveWorkerFaucetConfig = () => ({}),
  parseAllowOriginsInput = () => [],
  signTypedAdminAction = async () => ({}),
  setDeployForm = () => undefined,
  updateDraftValue = () => undefined,
  updateDeploymentState = () => undefined,
  clearSelectedBundleFile = () => undefined,
  verifyPublicWorkerDeployment = verifySessionWizardWorkerPublicDeployment,
}: UseSessionWizardWorkerDeployOptions = {}) => {
  const { runtimeRef, resolvedWalletAccountRef, sponsoredBundleAppliedBundleRef } = refs;
  const currentRuntime = readRuntime(runtimeRef);
  const custody = useRecoveryKeyCustody(
    `${currentRuntime.draft?.slug || ''}:${currentRuntime.sessionIdHex || ''}:${currentRuntime.account || ''}`,
  );
  const { operatorRecoveryKey, setOperatorRecoveryKey, presentRecoveryKey } = custody;
  const deployRequestInFlightRef = useRef(false);
  const litBootstrapRecoveryRef = useRef<SessionWizardLitBootstrapRecovery | null>(null);

  const resolveConnectedAdminAddress = useCallback(async () => {
    const runtime = readRuntime(runtimeRef);
    const cachedResolved = toStr(resolvedWalletAccountRef?.current || runtime.account).trim();
    if (cachedResolved) return cachedResolved;

    const providerObj = cryptoUtils._getProvider(runtime.provider || 'wagmi');
    if (!providerObj) return '';

    let resolvedAddress = toStr(providerObj?.selectedAddress || providerObj?.address).trim();
    if (typeof providerObj.request === 'function') {
      try {
        const accounts = await providerObj.request({ method: 'eth_accounts' });
        if (Array.isArray(accounts) && accounts[0]) {
          resolvedAddress = toStr(accounts[0]).trim();
        }
      } catch (_) {}
    }

    if (resolvedAddress) {
      if (runtimeRef?.current) {
        runtimeRef.current = {
          ...runtimeRef.current,
          resolvedAdminAddress: resolvedAddress,
        };
      }
      if (resolvedWalletAccountRef) {
        resolvedWalletAccountRef.current = resolvedAddress;
      }
      setDeployForm((prev) =>
        toStr(prev?.adminAddress).trim()
          ? prev
          : {
              ...(prev && typeof prev === 'object' ? prev : {}),
              adminAddress: resolvedAddress,
            },
      );
    }
    return resolvedAddress;
  }, [resolvedWalletAccountRef, runtimeRef, setDeployForm]);

  const handleDeployWorker = useCallback(
    async (options: { forceSponsoredAutoDeploy?: boolean } = {}) => {
      const runtimeAtStart = readRuntime(runtimeRef);
      if (runtimeAtStart.workerCanonicalPublishCompleted === true) {
        // Regression guard: publication rotates the form session ID. Checking the
        // live identity here would let that new ID provision an unpublishable orphan.
        const terminalMessage = tr(
          'This worker-canonical session is already published. Choose Create another session before deploying a new worker.',
        );
        updateDeploymentState({ deployStatus: terminalMessage });
        return { ok: false, skipped: true, error: terminalMessage };
      }
      if (deployRequestInFlightRef.current) {
        const inFlightMessage = tr('Worker deploy already in progress.');
        updateDeploymentState({ deployStatus: inFlightMessage });
        return { ok: false, skipped: true, error: inFlightMessage };
      }
      deployRequestInFlightRef.current = true;
      let helperBase = '';
      const forceSponsoredAutoDeploy = options?.forceSponsoredAutoDeploy === true;
      let effectiveBundleMode = 'upload';
      let usesSponsoredDeploy = false;
      try {
        const runtime = readRuntime(runtimeRef);
        const currentDraft = runtime.draft && typeof runtime.draft === 'object' ? runtime.draft : {};
        const currentDeployForm =
          runtime.deployForm && typeof runtime.deployForm === 'object' ? runtime.deployForm : {};
        const rawSlug = toStr(currentDraft.slug).trim();
        const slugValidationError = getSessionSlugValidationError(rawSlug);
        if (slugValidationError) {
          updateDeploymentState({ deployStatus: slugValidationError });
          return { ok: false, error: slugValidationError };
        }
        if (runtime.loginComplete !== true) {
          const loginMessage = runtime.loginInProgress
            ? tr('Finish logging in before deploying the worker.')
            : tr('Connect your wallet to set the admin address.');
          if (typeof runtime.toggleLoginModal === 'function') runtime.toggleLoginModal(true);
          updateDeploymentState({ deployStatus: loginMessage });
          return { ok: false, error: loginMessage };
        }
        const limitValidationError = validateSessionWizardWorkerLimits({
          perWalletPerDay: runtime.workerLimitPerWallet,
          perAnonymousIpPerDay: runtime.workerLimitPerAnonymousIp,
        });
        if (limitValidationError) {
          const message = tr('Fix Worker request limits before deploying: {error}', { error: limitValidationError });
          updateDeploymentState({ deployStatus: message });
          return { ok: false, error: message };
        }
        updateDeploymentState({
          deployStatus: tr('Deploying worker…'),
          deployInFlight: true,
          deployComplete: false,
          workerUrlAutoFilled: false,
        });
        const slug = normalizeSlug(rawSlug) || 'general';
        const resolvedAdmin = await resolveConnectedAdminAddress();
        if (!resolvedAdmin) {
          if (typeof runtime.toggleLoginModal === 'function') runtime.toggleLoginModal(true);
          throw new Error(tr('Connect your wallet to set the admin address.'));
        }
        const configuredWorkerUrlBeforeDeploy = normalizeWorkerUrl(toStr(currentDraft.corsWorkerUrl).trim());
        const modeRequirements = resolveSessionWizardModeRequirements(currentDraft.sessionModeProfile, {
          sessionConfig: currentDraft,
        });
        if (currentDraft.sessionModeProfile != null && !modeRequirements.selected) {
          throw new Error(tr('Session mode configuration is invalid. Review the selected mode before deployment.'));
        }
        const workerConfigError = getSessionWizardWorkerDeployValidationError({
          registryAddress: runtime.registryAddress,
          registryChainId: runtime.registryChainId,
          networkChainId: currentDraft.networkChainId,
          pathProvider: currentDraft?.rpc?.providers?.path || currentDraft?.rpc?.path || {},
          faucetRpcUrl: currentDraft?.faucet?.rpcUrl,
          requiresRegistry: !modeRequirements.selected || modeRequirements.publish.registerSession,
          requiresRpc: !modeRequirements.selected || modeRequirements.requiresRpc,
        });
        if (workerConfigError) {
          throw new Error(workerConfigError);
        }
        let currentWorkerSecrets = getCurrentWorkerSecrets();
        if (runtime.workerSecretsEnabled) {
          const missing = getMissingWorkerSecretsForDeploy(currentWorkerSecrets);
          if (missing.length) {
            throw new Error(tr('Missing required secrets before deploy: {secrets}', { secrets: missing.join(', ') }));
          }
        }
        const sponsoredAutoDeployReady =
          runtime.workerMode !== 'default' &&
          resolveSessionWizardSponsoredAutoDeployReadiness({
            sponsoredBundle: sponsoredBundleAppliedBundleRef?.current || undefined,
            deployForm: currentDeployForm,
            workerSecretsEnabled: runtime.workerSecretsEnabled,
            currentWorkerSecrets,
            getMissingWorkerSecretsForDeploy,
          }).ready;
        effectiveBundleMode = resolveSessionWizardDeployBundleMode({
          sponsoredAutoDeployReady: forceSponsoredAutoDeploy || sponsoredAutoDeployReady,
          forceSponsoredAutoDeploy,
          forceManualBundleFile: runtime.forceManualBundleFile,
          hasBundleFile: !!runtime.bundleFile,
          normalModeBundleUrlOverride: runtime.normalModeBundleUrlOverride,
        });
        const normalizedSponsoredBundle = normalizeSparseSponsoredBundlePayload(
          sponsoredBundleAppliedBundleRef?.current,
        );
        const sponsoredDeployGrantToken = toStr(normalizedSponsoredBundle?.deployGrantToken || '').trim();
        const sponsoredBootstrapWorkerUrl = resolveSponsoredBundleBootstrapWorkerUrl(normalizedSponsoredBundle);
        usesSponsoredDeploy =
          (forceSponsoredAutoDeploy || sponsoredAutoDeployReady) &&
          !!sponsoredDeployGrantToken &&
          !!sponsoredBootstrapWorkerUrl;
        if (!usesSponsoredDeploy && effectiveBundleMode === 'upload' && !runtime.bundleFile) {
          throw new Error(tr('Upload a worker bundle file before deploy.'));
        }
        const requestedBundleUrl = resolveSessionWizardBundleUrlForMode({
          normalModeBundleUrlOverride: runtime.normalModeBundleUrlOverride,
        });
        const { bundleText, bundleUrl, bundleManifestUrl, bundleSha256 } = usesSponsoredDeploy
          ? resolveSessionWizardSponsoredReleaseBundlePayload()
          : await resolveSessionWizardDeployBundlePayload({
              effectiveBundleMode,
              bundleFile: runtime.bundleFile,
              bundleUrl: requestedBundleUrl,
            });
        const allDeploySecrets = runtime.workerSecretsEnabled ? buildWorkerSecretsPayload(currentWorkerSecrets) : {};
        const { selectedSecrets: deploySecrets, requiredSecretFields: requiredWorkerSecretFields } =
          resolveSessionWizardWorkerSecretSelection({
            sessionConfig: currentDraft,
            sessionModeProfile: currentDraft.sessionModeProfile,
            sessionAi: currentDraft.ai,
            workerSecrets: allDeploySecrets,
          });
        const deployBlockLimits = normalizeBlockLimitsForConfig(currentDraft?.blockLimits, runtime.latestChainBlock);
        const deployStorageProfile = buildSessionWizardDeployStorageProfilePayload(currentDraft, {});
        // Persist only a digest-keyed generation counter. The scope deliberately
        // excludes tokens, secrets, and mutable config so an ambiguous response
        // cannot become a second deployment merely because the draft was edited.
        const deployAttemptIdentity = resolveSessionWizardDeployAttemptIdentity({
          scope: {
            slug,
            sessionId: toStr(runtime.sessionIdHex || runtime.sessionId)
              .trim()
              .toLowerCase(),
            workerName: toStr(currentDeployForm.workerName).trim().toLowerCase(),
            adminAddress: resolvedAdmin.toLowerCase(),
            deployTarget: usesSponsoredDeploy
              ? sponsoredBootstrapWorkerUrl
              : normalizeWorkerUrl(runtime.deployHelperUrl),
          },
        });
        if (operatorRecoveryKey !== null && !/^[0-9a-f]{64}$/i.test(operatorRecoveryKey))
          throw new Error(tr('Use exactly 64 hex characters for your recovery key.'));
        const payload: AnyRecord = {
          ...(operatorRecoveryKey ? { storageEnvelopeKek: operatorRecoveryKey.toLowerCase() } : {}),
          deploymentRequestId: deployAttemptIdentity.deploymentRequestId,
          workerName: currentDeployForm.workerName,
          sessionSlug: slug,
          bundleUrl,
          bundleText: bundleText || undefined,
          bundleManifestUrl,
          bundleSha256,
          registryAddress: toStr(runtime.registryAddress).trim(),
          registryChainId: Number(runtime.registryChainId || currentDraft.networkChainId || 0) || 0,
          adminAddress: resolvedAdmin,
          rpcUrl: resolveSessionWizardWorkerRpcUrlFromDraft({
            draft: currentDraft,
            registryChainId: runtime.registryChainId,
            networkId: runtime.network?.id,
          }),
          rpcUrlsByChainId: resolveSessionWizardWorkerRpcUrlMapFromDraft({
            draft: currentDraft,
            registryChainId: runtime.registryChainId,
            networkId: runtime.network?.id,
          }),
          allowOrigins: parseAllowOriginsInput(),
          limits: buildSessionWizardWorkerLimits({
            perWalletPerDay: runtime.workerLimitPerWallet,
            perAnonymousIpPerDay: runtime.workerLimitPerAnonymousIp,
          }),
          scopes: {},
          faucet: resolveSessionWizardWorkerFaucetConfigFromDraft({
            draft: currentDraft,
            registryChainId: runtime.registryChainId,
            networkId: runtime.network?.id,
          }),
          embeddedDeployHelperEnabled: runtime.embeddedDeployHelperEnabled,
        };
        const agentSessionWrappedDeployment = resolveSessionWizardAgentSessionWrappedDeployment({
          draft: currentDraft,
          registryChainId: runtime.registryChainId,
          networkChainId: currentDraft.networkChainId,
          sessionId: runtime.sessionId,
          sessionIdHex: runtime.sessionIdHex,
          slug,
        });
        Object.assign(payload, agentSessionWrappedDeployment.payload);
        const canonicalSeedConfig = buildSessionWizardWorkerConfigPayload({
          slug,
          draft: currentDraft,
          deployPayload: payload,
          workerSecrets: currentWorkerSecrets,
          account: resolvedAdmin,
          registryAddress: runtime.registryAddress,
          registryChainId: runtime.registryChainId,
          networkChainId: runtime.network?.id,
          sessionId: toStr(runtime.sessionId || '').trim(),
          latestChainBlock: runtime.latestChainBlock,
          resolveWorkerFaucetConfig: () => payload.faucet,
        });
        [
          'sessionId',
          'sessionName',
          'sessionInfo',
          'sessionContext',
          'appearance',
          'sessionHeaderImg',
          'sessionEndsAt',
          'defaultTags',
          'defaultGroupTags',
          'questionsGenPrompt',
          'agentInstructions',
          // The card switches and Manual input as the page has them, so a session this deploy makes starts as the page says.
          'contextCardsEnabled',
          'analysisCardEnabled',
          'manualInputEnabled',
          'defaultFilterState',
          'defaultSbtTags',
          'defaultFeaturedSBTs',
          'autoFeatureSBTsBySessionSlug',
          'sessionModeProfile',
          'networkChainId',
          'workerAuthority',
          'groupCreationPolicy',
          'ai',
          'contracts',
        ].forEach((key) => {
          if (canonicalSeedConfig[key] !== undefined) payload[key] = canonicalSeedConfig[key];
        });
        payload.configRevision = deployAttemptIdentity.configRevision;
        if (deployBlockLimits) {
          payload.blockLimits = deployBlockLimits;
        }
        if (deployStorageProfile) {
          payload.storageProfile = deployStorageProfile;
        }
        if (modeRequirements.isWorkerCanonical) {
          delete payload.registryAddress;
          delete payload.registryChainId;
          delete payload.faucet;
          delete payload.blockLimits;
          // Worker-canonical RPC values stay in the dedicated session-secrets
          // record. Keeping them out of canonical config also keeps bootstrap
          // reads non-secret while Chipotle resolves customRpcUrl from secrets.
          delete payload.rpcUrl;
          delete payload.rpcUrlsByChainId;
        }
        if (Object.keys(deploySecrets).length) {
          payload.secrets = deploySecrets;
        }
        const submitDeployPayload = async (deployPayload: AnyRecord) => {
          if (usesSponsoredDeploy) {
            helperBase = sponsoredBootstrapWorkerUrl;
            const sponsoredDeployRes = await fetch(`${sponsoredBootstrapWorkerUrl}/sponsored/redeem-deploy`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                deployGrantToken: sponsoredDeployGrantToken,
                deployPayload,
              }),
            });
            const nextDeployStatusCode = sponsoredDeployRes.status;
            const nextData = await sponsoredDeployRes.json().catch(() => ({}));
            if (!sponsoredDeployRes.ok) {
              if (!shouldRetainSessionWizardDeployAttemptIdentity(sponsoredDeployRes.status, nextData)) {
                // Only the coordinator's structured terminal conflict may reopen
                // a locally completed scope; generic failures can be stale peer callbacks.
                advanceSessionWizardDeployAttemptGeneration(deployAttemptIdentity, {
                  allowCompletedTerminalConflict: isStructuredSessionWizardDeployAttemptConflict(nextData),
                });
              }
              const err = new Error(
                describeSessionWizardSponsoredDeployFailure({
                  status: sponsoredDeployRes.status,
                  error: nextData?.error,
                }),
              ) as Error & AnyRecord;
              err.statusCode = sponsoredDeployRes.status;
              err.responseError = nextData?.error || '';
              err.responseBundleDiagnostics = nextData?.bundleDiagnostics || null;
              err.responseOrphanResources = nextData?.orphanResources || null;
              err.responseDeploymentRequestConflict = nextData?.deploymentRequestConflict === true;
              err.responseDeploymentRequestTerminal = nextData?.deploymentRequestTerminal === true;
              throw err;
            }
            return {
              deployStatusCode: nextDeployStatusCode,
              data: nextData,
            };
          }

          helperBase = normalizeWorkerUrl(runtime.deployHelperUrl);
          if (!helperBase) throw new Error(tr('Deploy-helper URL is missing.'));
          if (!currentDeployForm.apiToken || !currentDeployForm.workerName) {
            throw new Error(tr('Fill in API token and worker name.'));
          }
          const res = await fetch(`${helperBase}/deploy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...deployPayload,
              apiToken: currentDeployForm.apiToken,
            }),
          });
          const nextDeployStatusCode = res.status;
          const nextData = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (!shouldRetainSessionWizardDeployAttemptIdentity(res.status, nextData)) {
              // Keep direct and sponsored retries on the same narrow authority:
              // both structured flags are required to supersede completed state.
              advanceSessionWizardDeployAttemptGeneration(deployAttemptIdentity, {
                allowCompletedTerminalConflict: isStructuredSessionWizardDeployAttemptConflict(nextData),
              });
            }
            const err = new Error(
              nextData?.error || tr('Worker deploy failed ({status}).', { status: res.status }),
            ) as Error & AnyRecord;
            err.statusCode = res.status;
            err.responseError = nextData?.error || '';
            err.responseBundleDiagnostics = nextData?.bundleDiagnostics || null;
            err.responseOrphanResources = nextData?.orphanResources || null;
            err.responseDeploymentRequestConflict = nextData?.deploymentRequestConflict === true;
            err.responseDeploymentRequestTerminal = nextData?.deploymentRequestTerminal === true;
            throw err;
          }
          return {
            deployStatusCode: nextDeployStatusCode,
            data: nextData,
          };
        };
        let deployStatusCode = 0;
        let data: AnyRecord = {};
        ({ deployStatusCode, data } = await submitDeployPayload(payload));
        const agentSessionWrapped = requireSessionWizardAgentSessionWrappedCapability({
          requested: agentSessionWrappedDeployment.requested,
          value: data?.agentSessionWrapped,
          workerUrl: data?.workerUrl,
        });
        if (agentSessionWrapped) {
          updateDraftValue(['agentSessionWrapped'], agentSessionWrapped);
        }
        // The helper's successful response makes this scope terminal. Persist that
        // fact before any later config/secret synchronization can yield or fail.
        if (!markSessionWizardDeployAttemptCompleted(deployAttemptIdentity)) {
          throw new Error(tr('Could not durably record the completed worker deployment.'));
        }
        setOperatorRecoveryKey(null);
        if (
          data.keyPreserved ||
          data.recoveryKey ||
          data.recoveryKeyFingerprint ||
          data.envelopeKekSecretPreserved ||
          data.envelopeKekSecretSet
        ) {
          // A replay can preserve an older binding despite edited input. Only
          // label the supplied key as installed when its fingerprint agrees.
          const suppliedFingerprint = operatorRecoveryKey
            ? await recoveryKeyFingerprint(operatorRecoveryKey).catch(() => '')
            : '';
          const suppliedMatches = !!suppliedFingerprint && suppliedFingerprint === data.recoveryKeyFingerprint;
          await presentRecoveryKey({
            recoveryKey:
              typeof data.recoveryKey === 'string'
                ? data.recoveryKey
                : suppliedMatches
                  ? operatorRecoveryKey || undefined
                  : undefined,
            fingerprint: String(data.recoveryKeyFingerprint || ''),
            slug,
            workerUrl: String(data.workerUrl || ''),
            createdAt: new Date().toISOString(),
            supplied: suppliedMatches,
            keyPreserved: data.keyPreserved === true || data.envelopeKekSecretPreserved === true,
          });
          delete data.recoveryKey;
        }
        const { resolvedDeployWorkerUrl, displayWorkerUrl } = resolveDeployWorkerState({
          responseWorkerUrl: data?.workerUrl,
          configuredWorkerUrl: configuredWorkerUrlBeforeDeploy,
        });
        const newWorkerConfig =
          data?.workerUrl && resolvedDeployWorkerUrl
            ? {
                // Sponsored provisioning uses the grant to derive the staged revision.
                seedRevision: usesSponsoredDeploy
                  ? `sponsored-revision-${ethersUtils.sha256(ethersUtils.toUtf8Bytes(`sponsored-config:${sponsoredDeployGrantToken}`)).slice(2, 34)}`
                  : deployAttemptIdentity.configRevision,
              }
            : undefined;
        if (data?.workerUrl && resolvedDeployWorkerUrl) {
          updateDraftValue(['corsWorkerUrl'], resolvedDeployWorkerUrl);
          updateDeploymentState({
            workerMode: 'custom',
            workerUrlAutoFilled: true,
            // Keep the issued address across retries. Only verification can mark deployment complete.
            ...(modeRequirements.isWorkerCanonical ? { deployWorkerUrl: resolvedDeployWorkerUrl } : {}),
          });
        }
        let workerConfigPayload: AnyRecord = {
          ...buildSessionWizardWorkerConfigPayload({
            slug,
            draft: currentDraft,
            deployPayload: payload,
            workerSecrets: currentWorkerSecrets,
            account: toStr(resolvedAdmin || currentDeployForm.adminAddress || runtime.account).trim(),
            registryAddress: runtime.registryAddress,
            registryChainId: runtime.registryChainId,
            networkChainId: runtime.network?.id,
            sessionId: toStr(runtime.sessionId || '').trim(),
            latestChainBlock: runtime.latestChainBlock,
            workerUrl: resolvedDeployWorkerUrl,
            resolveWorkerFaucetConfig: () => payload.faucet,
          }),
          corsWorkerUrl: resolvedDeployWorkerUrl,
          ...(agentSessionWrapped ? { agentSessionWrapped } : {}),
        };
        const ensureWorkerSessionConfig = createSessionWizardEnsureWorkerSessionConfig({
          getWorkerConfig: () => workerConfigPayload,
          getAdminAddress: () => toStr(runtime.account).trim(),
          signTypedAdminAction: (input) => signTypedAdminAction({ ...input, accountOverride: resolvedAdmin }),
          newWorkerConfig,
        });
        let configSyncStatus: WorkerSecretSyncResult = { warning: '', note: '', synced: false, skipped: true };
        if (resolvedDeployWorkerUrl) {
          configSyncStatus = await syncWorkerConfigAfterPartialDeploy({
            deployResponse: data,
            workerUrl: resolvedDeployWorkerUrl,
            account: resolvedAdmin,
            slug,
            ensureSessionConfig: ensureWorkerSessionConfig,
          });
        } else {
          configSyncStatus = {
            warning: tr('Worker URL unavailable - skipped config sync.'),
            note: '',
            synced: false,
            skipped: true,
          };
        }
        const litRuntimeConfigSyncStatus = await syncSessionWizardLitRuntimeConfigAfterDeploy({
          requiresLit: modeRequirements.requiresLit,
          workerUrl: resolvedDeployWorkerUrl,
          slug,
          litCredentials: workerConfigPayload?.litCredentials,
          ensureSessionConfig: ensureWorkerSessionConfig,
        });
        // Regression guard: hidden stale Lit credentials must not provision
        // resources for a selected non-Lit mode; profile-less legacy flows remain supported.
        const shouldSyncLitAfterDeploy = !modeRequirements.selected || modeRequirements.requiresLit;
        let litBootstrapStatus: WorkerSecretSyncResult = { warning: '', note: '', synced: false, skipped: true };
        if (resolvedDeployWorkerUrl && shouldSyncLitAfterDeploy) {
          const recoveredBootstrap = matchesSessionWizardLitBootstrapRecovery({
            recovery: litBootstrapRecoveryRef.current,
            workerUrl: resolvedDeployWorkerUrl,
            slug,
            litCredentials: currentWorkerSecrets,
          });
          litBootstrapStatus = recoveredBootstrap
            ? { warning: '', note: tr('Lit bootstrap recovery verified.'), synced: true, skipped: true }
            : await syncWorkerLitSessionBootstrapAfterDeploy({
                workerUrl: resolvedDeployWorkerUrl,
                account: resolvedAdmin,
                slug,
                bootstrapRequest: buildSessionWizardLitBootstrapRequest(currentWorkerSecrets, {
                  sessionName: currentDraft?.sessionName,
                }),
                signAdminAction: ({ action = 'lit-chipotle-bootstrap-session', targetSlug, workerUrl, body }) =>
                  signTypedAdminAction({
                    action,
                    body,
                    targetSlug,
                    workerUrl,
                    accountOverride: resolvedAdmin,
                  }),
                postBootstrap: postSessionWizardLitBootstrap,
                ensureSessionConfig: ensureWorkerSessionConfig,
                applyBootstrappedConfig: async ({
                  apiBase,
                  litActionCid,
                  litGroupId,
                  litPkpId,
                  litAuthorizationVersion,
                  litAuthorizationSigner,
                  result,
                }) => {
                  const recoveredLitCredentials = resolveCompleteSessionWizardLitRuntime({
                    ...(workerConfigPayload?.litCredentials || {}),
                    litApiBase: apiBase || result?.apiBase || result?.litCredentials?.litApiBase,
                    litActionCid,
                    litAuthorizationVersion,
                    litAuthorizationSigner,
                    litGroupId,
                    litPkpId,
                  });
                  if (!recoveredLitCredentials) return;
                  workerConfigPayload = {
                    ...workerConfigPayload,
                    litCredentials: recoveredLitCredentials,
                  };
                  currentWorkerSecrets = mergeRecoveredSessionWizardLitRuntime(
                    currentWorkerSecrets,
                    recoveredLitCredentials,
                  );
                  litBootstrapRecoveryRef.current = buildSessionWizardLitBootstrapRecovery({
                    workerUrl: resolvedDeployWorkerUrl,
                    slug,
                    litCredentials: recoveredLitCredentials,
                  });
                  applyWorkerSecretsUpdate((prev: WorkerSecretsLike) =>
                    mergeRecoveredSessionWizardLitRuntime(prev, recoveredLitCredentials),
                  );
                },
              });
        }
        let litProvisionStatus: WorkerSecretSyncResult = { warning: '', note: '', synced: false, skipped: true };
        if (resolvedDeployWorkerUrl && shouldSyncLitAfterDeploy) {
          litProvisionStatus = await syncWorkerLitActionProvisionAfterDeploy({
            workerUrl: resolvedDeployWorkerUrl,
            account: resolvedAdmin,
            slug,
            provisionRequest: buildSessionWizardLitProvisionRequest(currentWorkerSecrets),
            signAdminAction: ({ action = 'lit-chipotle-provision', targetSlug, workerUrl, body }) =>
              signTypedAdminAction({
                action,
                body,
                targetSlug,
                workerUrl,
                accountOverride: resolvedAdmin,
              }),
            postProvision: async ({ auth, requestBody, workerUrl, slug: targetSlug }) => {
              const requestBodyWithSlug = {
                sessionSlug: targetSlug,
                ...requestBody,
              };
              const provisionRes = await fetch(`${workerUrl}/admin/lit-chipotle-provision`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...requestBodyWithSlug, ...auth }),
              });
              const provisionData = await provisionRes.json().catch(() => ({}));
              if (!provisionRes.ok) {
                void provisionData;
                throw new Error(
                  tr('Failed to auto-provision the Lit action ({status}).', { status: provisionRes.status }),
                );
              }
              return provisionData;
            },
            ensureSessionConfig: ensureWorkerSessionConfig,
            applyProvisionedConfig: async ({
              litActionCid,
              litGroupId,
              litAuthorizationVersion,
              litAuthorizationSigner,
            }) => {
              const nextActionCid = toStr(litActionCid).trim();
              if (!nextActionCid) return;
              const nextGroupId = toStr(litGroupId).trim();
              workerConfigPayload = {
                ...workerConfigPayload,
                litCredentials: {
                  ...(workerConfigPayload?.litCredentials && typeof workerConfigPayload.litCredentials === 'object'
                    ? workerConfigPayload.litCredentials
                    : {}),
                  ...(nextGroupId ? { litGroupId: nextGroupId } : {}),
                  litActionCid: nextActionCid,
                  litAuthorizationVersion,
                  litAuthorizationSigner,
                },
              };
              currentWorkerSecrets = {
                ...currentWorkerSecrets,
                litActionCid: nextActionCid,
                litAuthorizationVersion,
                litAuthorizationSigner,
              };
              applyWorkerSecretsUpdate((prev: WorkerSecretsLike) => ({
                ...prev,
                litActionCid: nextActionCid,
                litAuthorizationVersion,
                litAuthorizationSigner,
              }));
              await ensureWorkerSessionConfig({
                workerUrl: resolvedDeployWorkerUrl,
                slug,
                account: resolvedAdmin,
              });
            },
          });
        }
        let secretsSyncStatus: AnyRecord = { warning: '', note: '' };
        let helperWritesSecrets = false;
        if (resolvedDeployWorkerUrl && runtime.workerSecretsEnabled && Object.keys(deploySecrets).length) {
          helperWritesSecrets =
            typeof data?.writesSessionSecrets === 'boolean'
              ? data.writesSessionSecrets
              : toStr(data?.sessionSecretsKey).startsWith('session:');
          secretsSyncStatus = await syncWorkerSecretsAfterDeploy({
            workerUrl: resolvedDeployWorkerUrl,
            account: resolvedAdmin,
            slug,
            deploySecrets,
            // Older deploy-helper revisions may not write session-prefixed keys.
            // If unknown, force a real sync attempt instead of assuming helper success.
            helperWritesSecrets,
            signAdminAction: ({
              targetSlug,
              workerUrl,
              body,
            }: {
              targetSlug: string;
              workerUrl: string;
              body: AnyRecord;
            }) =>
              signTypedAdminAction({
                action: 'set-secrets',
                body,
                targetSlug,
                workerUrl,
                accountOverride: resolvedAdmin,
              }),
            ensureSessionConfig: ensureWorkerSessionConfig,
            postSecrets: async ({
              auth,
              secrets,
              workerUrl,
              slug,
            }: {
              auth: AnyRecord;
              secrets: AnyRecord;
              workerUrl: string;
              slug: string;
            }) => {
              const requestBody = {
                sessionSlug: slug,
                secrets,
              };
              const secretsRes = await fetch(`${workerUrl}/admin/set-secrets`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...requestBody, ...auth }),
              });
              const secretsData = await secretsRes.json().catch(() => ({}));
              if (!secretsRes.ok) {
                void secretsData;
                throw new Error(
                  tr('Failed to sync worker secrets after deploy ({status}).', { status: secretsRes.status }),
                );
              }
            },
          });
        }
        configSyncStatus = await completeSessionWizardWorkerPublicDeployment({
          workerUrl: resolvedDeployWorkerUrl,
          slug,
          sessionId: runtime.sessionId || runtime.sessionIdHex,
          adminAddress: resolvedAdmin,
          config: workerConfigPayload,
          isWorkerCanonical: modeRequirements.isWorkerCanonical,
          newWorkerConfig,
          signAdminAction: (input) => signTypedAdminAction({ ...input, accountOverride: resolvedAdmin }),
          verify: verifyPublicWorkerDeployment,
        });
        const { requiredLitRuntimeReady, requiredWorkerSecretsReady } = resolveSessionWizardWorkerRuntimeReadiness({
          requiredWorkerSecretFields,
          deploySecrets,
          helperWritesSecrets,
          secretsSyncStatus,
          requiresLit: modeRequirements.requiresLit,
          litCredentials: workerConfigPayload?.litCredentials,
          litRuntimeConfigSynced: litRuntimeConfigSyncStatus?.synced === true,
          litBootstrapSynced: litBootstrapStatus?.synced === true,
          litProvisionSynced: litProvisionStatus?.synced === true,
        });
        // Regression guard: manual and forced deploys must keep the publish step
        // open until selected-profile secrets are remote; the same terminal request
        // ID then resumes signed sync without provisioning a second worker.
        const remoteWorkerReady = requiredWorkerSecretsReady;
        const workerRequirementProof =
          remoteWorkerReady && modeRequirements.usesWorkerRuntime
            ? buildSessionWizardWorkerRequirementProof({
                workerUrl: resolvedDeployWorkerUrl,
                sessionSlug: slug,
                sessionId: runtime.sessionId || runtime.sessionIdHex,
                sessionConfig: currentDraft,
                sessionModeProfile: currentDraft.sessionModeProfile,
                sessionAi: currentDraft.ai,
                workerAllowOrigins: workerConfigPayload?.allowOrigins,
                workerSecrets: deploySecrets,
                requiredSecretFields: requiredWorkerSecretFields,
                remoteManagedSecretFields: litBootstrapStatus?.synced === true ? ['litAccountApiKey'] : [],
                litRuntimeConfig: workerConfigPayload?.litCredentials,
                workerConfig: workerConfigPayload,
              })
            : null;
        // A Worker-backed deploy is publish-safe only when the exact remote
        // secret/requirement evidence can be compared against later edits.
        const publishSafeDeployComplete =
          remoteWorkerReady && (!modeRequirements.usesWorkerRuntime || !!workerRequirementProof);
        if (publishSafeDeployComplete && litBootstrapStatus?.synced === true) {
          // Keep bootstrap authority through every post-deploy write. Clearing it
          // earlier makes a failed AI/RPC secret sync impossible to resume safely.
          const verifiedLitCredentials =
            workerConfigPayload?.litCredentials && typeof workerConfigPayload.litCredentials === 'object'
              ? workerConfigPayload.litCredentials
              : {};
          applyWorkerSecretsUpdate((prev: WorkerSecretsLike) => ({
            ...prev,
            ...verifiedLitCredentials,
            litAccountApiKey: '',
            litUsageApiKey: '',
          }));
        }
        cacheSessionWorkerConfigAfterDeploy({
          deployStatusCode,
          deployPartial: data?.partial === true,
          configSyncStatus,
          workerUrl: resolvedDeployWorkerUrl,
          slug,
          sessionIdHex: toStr(runtime.sessionIdHex || '').trim(),
          registryChainId: runtime.registryChainId,
          config: workerConfigPayload,
        });
        if (
          resolvedDeployWorkerUrl &&
          runtime.workerSecretsEnabled &&
          Object.keys(deploySecrets).length &&
          (helperWritesSecrets || secretsSyncStatus?.synced === true || secretsSyncStatus?.deferred === true)
        ) {
          updateDeploymentState({
            provisionedSponsoredContext: {
              sessionSlug: slug,
              workerUrl: resolvedDeployWorkerUrl,
              fields: buildSponsoredSessionFlagFields({
                secrets: sanitizeSessionWizardWorkerSecretsForLitMode(deploySecrets),
                workerSecretsEnabled: true,
              }),
            },
          });
        }
        const baseDeployStatus = withSessionWizardDeployHelperWorkersDevStatus(
          // i18n-ignore: resolveSessionWizardDeployStatusDisplayState finds 'worker deployed' to tell success from error
          data?.workerUrl ? 'Worker deployed.' : 'Worker deployed (URL unavailable).',
          data,
        );
        const litDeployStatus = withLitProvisionSyncStatus(
          withLitBootstrapSyncStatus(baseDeployStatus, litBootstrapStatus),
          litProvisionStatus,
        );
        publishVerifiedRuntime(
          runtimeRef,
          currentDraft,
          resolvedDeployWorkerUrl,
          displayWorkerUrl,
          publishSafeDeployComplete,
          workerRequirementProof,
          agentSessionWrapped ? { agentSessionWrapped } : {},
        );
        updateDeploymentState({
          deployWorkerUrl: displayWorkerUrl,
          deployStatus: withWorkerConfigSyncWarning(
            withSecretsSyncStatus(litDeployStatus, secretsSyncStatus),
            litRuntimeConfigSyncStatus.warning || configSyncStatus.warning,
          ),
          deployComplete: publishSafeDeployComplete,
          workerRequirementProof,
          forceManualBundleFile: false,
          normalModeBundleUrlOverride: '',
        });
        // Manual bundle uploads are one-off retries; clear the cached file so
        // later URL-mode deploys and sponsored publish flows don't reuse stale bytes.
        clearSelectedBundleFile();
        return {
          ok: true,
          workerUrl: resolvedDeployWorkerUrl,
          deployComplete: publishSafeDeployComplete,
          requiredLitRuntimeReady,
          requiredWorkerSecretsReady,
          requiredWorkerSecretFields,
          workerRequirementProof,
          agentSessionWrapped,
        };
      } catch (err) {
        const runtime = readRuntime(runtimeRef);
        // A grant never uses this browser's bundle, so a manual bundle cannot
        // help a failed sponsored deploy.
        if (
          !usesSponsoredDeploy &&
          shouldForceSessionWizardNormalModeManualBundleRetry({
            err,
            effectiveBundleMode,
            hasBundleFile: !!runtime.bundleFile,
          })
        ) {
          updateDeploymentState({ forceManualBundleFile: true });
        }
        const errorMessage = normalizeSessionWizardDeployErrorMessage({ err, helperBase });
        updateDeploymentState({ deployStatus: errorMessage });
        return {
          ok: false,
          error: errorMessage,
        };
      } finally {
        deployRequestInFlightRef.current = false;
        updateDeploymentState({ deployInFlight: false });
      }
    },
    [
      operatorRecoveryKey,
      setOperatorRecoveryKey,
      presentRecoveryKey,
      clearSelectedBundleFile,
      applyWorkerSecretsUpdate,
      getCurrentWorkerSecrets,
      getMissingWorkerSecretsForDeploy,
      parseAllowOriginsInput,
      resolveConnectedAdminAddress,
      runtimeRef,
      signTypedAdminAction,
      sponsoredBundleAppliedBundleRef,
      updateDeploymentState,
      updateDraftValue,
      verifyPublicWorkerDeployment,
    ],
  );

  const verifyNativeWorker = useCallback(
    ({
      sessionSlug,
      workerQueryValue,
      deployedFromTemplate = false,
    }: {
      sessionSlug: string;
      workerQueryValue: unknown;
      deployedFromTemplate?: boolean;
    }) =>
      verifyNativeSessionWorker({
        runtimeRef,
        sessionSlug,
        workerQueryValue,
        deployedFromTemplate,
        getCurrentWorkerSecrets,
        getMissingWorkerSecretsForDeploy,
        parseAllowOriginsInput,
        resolveConnectedAdminAddress,
        resolveWorkerFaucetConfig,
        signTypedAdminAction,
        updateDeploymentState,
        updateDraftValue,
      }),
    [
      getCurrentWorkerSecrets,
      getMissingWorkerSecretsForDeploy,
      parseAllowOriginsInput,
      resolveConnectedAdminAddress,
      resolveWorkerFaucetConfig,
      runtimeRef,
      signTypedAdminAction,
      updateDeploymentState,
      updateDraftValue,
    ],
  );

  return {
    ...custody,
    handleDeployWorker,
    resolveConnectedAdminAddress,
    verifyNativeWorker,
  };
};

export default useSessionWizardWorkerDeploy;
