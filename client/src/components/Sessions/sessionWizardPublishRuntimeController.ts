import { toStr } from '../../utilities/shared/primitives.js';
import { workerAuthPublishAdapter } from '../../domains/sessions/publish/sessionPublishAdapters.js';
import {
  markSessionPublishEffectSucceeded,
  runSessionPublishEffect,
  type SessionPublishDispatch,
  type SessionPublishEffectRunnerArgs,
  type SessionPublishErrorMessageReader,
} from '../../domains/sessions/publish/sessionPublishDispatch.js';
import type { SessionPublishEffect } from '../../domains/sessions/publish/sessionPublishReducer.js';
import {
  resolveSessionWizardRegisterStepRequest,
  resolveSessionWizardWorkerPublishSuccessSettlementDescriptor,
  runSessionWizardPublishController,
  type SessionWizardPublishControllerPorts,
  type SessionWizardPublishControllerResult,
  type SessionWizardPublishExecutionPlanLike,
  type SessionWizardRegisterGroupArgs,
} from './sessionWizardPublishController';
import { buildSessionWizardWorkerConfigPayload } from './sessionWizardWriteNormalization';
import {
  persistAndVerifySessionWizardWorkerConfig,
  type SessionWizardWorkerConfigSignInput,
} from './sessionWizardWorkerConfigPersistence';
import type { SessionWizardWorkerSettlementInput } from './sessionWizardWorkerSettlement';
import type { PendingWorkerGroupDraft } from './sessionWizardPendingWorkerGroups';
import {
  matchesSessionWizardWorkerPublishEvidence,
  type SessionWizardWorkerPublishEvidence,
} from './sessionWizardWorkerPublishEvidence';
import { canonicalizeSessionWizardJson, fingerprintSessionWizardJson } from './sessionWizardCanonicalJson';
import { buildSessionWizardWorkerLimits, validateSessionWizardWorkerLimits } from './sessionWizardWorkerRuntimeSupport';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;

type PublishExecutionPlan = SessionWizardPublishExecutionPlanLike & {
  shouldRegisterSession?: boolean;
  shouldRefreshRegistryCache?: boolean;
};

type RunTrackedPublishEffect = <Result>(effect: SessionPublishEffect, run: () => Promise<Result>) => Promise<Result>;

type PublishRuntimeCallbacks = {
  setSessionUrl: (value: string) => unknown;
  setAdminUrl: (value: string) => unknown;
  setAdminUrlStatus: (value: string) => unknown;
  setWorkerCanonicalPublishSettled: (value: SessionWizardWorkerSettlementInput | false) => unknown;
  clearSessionWizardCache: (options?: {
    preservedPendingSbtDrafts?: UnknownRecord[];
    workerSettlement?: SessionWizardWorkerSettlementInput | null;
  }) => unknown;
  writeSessionWizardWorkerSettlement: (input: SessionWizardWorkerSettlementInput) => unknown;
  setSessionId: (value: string) => unknown;
};

const requireSuccessfulDurableStorageOperation = (
  result: unknown,
  describeFailure: (status: string) => string,
): void => {
  if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === true) return;
  const status =
    result && typeof result === 'object' && 'status' in result
      ? toStr((result as { status?: unknown }).status).trim()
      : '';
  throw new Error(describeFailure(status));
};

const hasSameCanonicalValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(canonicalizeSessionWizardJson(left)) === JSON.stringify(canonicalizeSessionWizardJson(right));

const fingerprintCanonicalValue = (value: unknown): string =>
  fingerprintSessionWizardJson('context-engine:worker-publish-config:v1', value);

type PublishRuntimeControllerOptions = {
  dispatch: SessionPublishDispatch;
  getErrorMessage: SessionPublishErrorMessageReader;
  deployWorker: SessionWizardPublishControllerPorts['deployWorker'];
  deployPendingSbts: NonNullable<SessionWizardPublishControllerPorts['deployPendingSbts']>;
  getWorkerPublishEvidence?: (input: { workerUrlOverride?: string }) => SessionWizardWorkerPublishEvidence | null;
  resolveWorkerRpcUrl: () => string;
  resolveWorkerRpcUrlMap: () => Record<string, string[]>;
  parseAllowOriginsInput: () => string[];
  resolveWorkerFaucetConfig: () => UnknownRecord;
  signTypedAdminAction: (
    input: SessionWizardWorkerConfigSignInput & { accountOverride: string },
  ) => Promise<UnknownRecord>;
  handleRegisterGroup: (args?: SessionWizardRegisterGroupArgs) => Promise<unknown>;
  generateSessionId: () => string;
  callbacks: PublishRuntimeCallbacks;
  buildWorkerConfig?: typeof buildSessionWizardWorkerConfigPayload;
  persistWorkerConfig?: typeof persistAndVerifySessionWizardWorkerConfig;
  createPendingWorkerGroups?: (input: {
    drafts: PendingWorkerGroupDraft[];
    sessionConfig: UnknownRecord;
    sessionId: string;
    sessionSlug: string;
    signerAccount: string;
    workerUrl: string;
  }) => Promise<{ created: number; reused: number }>;
};

type RunPreparationInput = {
  publishAllowed?: boolean;
  publishExecutionPlan: PublishExecutionPlan;
  signerAccountOverride: string;
  runTrackedPublishEffect: RunTrackedPublishEffect;
  pendingWorkerGroupDrafts?: PendingWorkerGroupDraft[];
};

type SettleRegistrationInput = {
  groupAccessPending?: boolean;
  preservedPendingSbtDrafts?: UnknownRecord[];
  publishExecutionPlan: PublishExecutionPlan;
  uploadResult: UnknownRecord | null;
  publishControllerResult: SessionWizardPublishControllerResult;
  runTrackedPublishEffect: RunTrackedPublishEffect;
};

const createEffectRunner =
  ({
    dispatch,
    getErrorMessage,
    runTrackedPublishEffect,
  }: {
    dispatch: SessionPublishDispatch;
    getErrorMessage: SessionPublishErrorMessageReader;
    runTrackedPublishEffect: RunTrackedPublishEffect;
  }) =>
  <Result>({
    effect,
    run,
    result,
  }: Pick<SessionPublishEffectRunnerArgs<Result>, 'effect' | 'run' | 'result'>): Promise<Result> =>
    runSessionPublishEffect({
      dispatch,
      effect,
      getErrorMessage,
      run: () => runTrackedPublishEffect(effect, run),
      result,
    });

export const createSessionWizardPublishRuntimeController = ({
  dispatch,
  getErrorMessage,
  deployWorker,
  deployPendingSbts,
  getWorkerPublishEvidence = () => null,
  resolveWorkerRpcUrl,
  resolveWorkerRpcUrlMap,
  parseAllowOriginsInput,
  resolveWorkerFaucetConfig,
  signTypedAdminAction,
  handleRegisterGroup,
  generateSessionId,
  callbacks,
  buildWorkerConfig = buildSessionWizardWorkerConfigPayload,
  persistWorkerConfig = persistAndVerifySessionWizardWorkerConfig,
  createPendingWorkerGroups,
}: PublishRuntimeControllerOptions) => {
  const buildConfigForEvidence = ({
    evidence,
    signerAccount,
    workerUrl,
  }: {
    evidence: SessionWizardWorkerPublishEvidence;
    signerAccount: string;
    workerUrl: string;
  }): UnknownRecord => {
    const evidenceRuntime = evidence.runtime;
    const evidenceDraft = evidence.draft;
    const limitValidationError = validateSessionWizardWorkerLimits({
      perWalletPerDay: evidenceRuntime.workerLimitPerWallet,
      perAnonymousIpPerDay: evidenceRuntime.workerLimitPerAnonymousIp,
    });
    if (limitValidationError) {
      throw new Error(tr('Fix Worker request limits before publishing: {error}', { error: limitValidationError }));
    }
    return buildWorkerConfig({
      slug: evidenceDraft.slug,
      draft: evidenceDraft,
      deployPayload: {
        adminAddress: signerAccount,
        rpcUrl: resolveWorkerRpcUrl(),
        rpcUrlsByChainId: resolveWorkerRpcUrlMap(),
        allowOrigins: parseAllowOriginsInput(),
        limits: buildSessionWizardWorkerLimits({
          perWalletPerDay: evidenceRuntime.workerLimitPerWallet,
          perAnonymousIpPerDay: evidenceRuntime.workerLimitPerAnonymousIp,
        }),
        scopes: {},
        embeddedDeployHelperEnabled: evidenceRuntime.embeddedDeployHelperEnabled,
      },
      workerSecrets: evidence.workerSecrets,
      account: signerAccount,
      registryAddress: evidenceRuntime.registryAddress,
      registryChainId: evidenceRuntime.registryChainId,
      networkChainId: evidenceDraft.networkChainId,
      sessionId: toStr(evidenceRuntime.sessionId).trim(),
      latestChainBlock: evidenceRuntime.latestChainBlock,
      workerUrl,
      resolveWorkerFaucetConfig,
    });
  };

  const runPreparation = async ({
    publishAllowed = false,
    publishExecutionPlan,
    signerAccountOverride,
    runTrackedPublishEffect,
    pendingWorkerGroupDrafts = [],
  }: RunPreparationInput): Promise<SessionWizardPublishControllerResult> => {
    const runEffect = createEffectRunner({ dispatch, getErrorMessage, runTrackedPublishEffect });
    const controllerResult = await runSessionWizardPublishController({
      input: { publishAllowed, publishExecutionPlan, signerAccountOverride },
      ports: {
        deployWorker: () =>
          runEffect({
            effect: 'deployWorker',
            run: deployWorker,
            result: (result) => ({ workerUrl: result?.workerUrl || '' }),
          }),
        deployPendingSbts: (args) =>
          runEffect({
            effect: 'deployPendingSbts',
            run: () => deployPendingSbts(args),
            result: (drafts) => ({ deployedPendingSbtCount: drafts?.length || 0 }),
          }),
        persistWorkerConfig: ({ workerUrlOverride, signerAccountOverride: signerAccount }) =>
          runEffect({
            effect: 'persistWorkerConfig',
            run: async () => {
              // Keep worker-only reads lazy; eager RPC/secret resolution changes which requirements unrelated plans observe.
              const evidence = getWorkerPublishEvidence({ workerUrlOverride });
              if (!evidence?.verified) {
                throw new Error(
                  tr(
                    'Worker verification is out of date: session settings changed or the page was reloaded. Verify the Worker again before publishing.',
                  ),
                );
              }
              const runtime = evidence.runtime;
              const draft = evidence.draft;
              const workerUrl =
                workerAuthPublishAdapter.normalizeWorkerUrl(toStr(workerUrlOverride).trim()) || evidence.workerUrl;
              if (!workerUrl || workerUrl !== workerAuthPublishAdapter.normalizeWorkerUrl(evidence.workerUrl)) {
                throw new Error(
                  tr('The Worker URL changed after verification. Verify the Worker again before publishing.'),
                );
              }
              const sessionId = toStr(runtime.sessionId).trim();
              const config = buildConfigForEvidence({ evidence, signerAccount, workerUrl });
              const verified = await persistWorkerConfig({
                workerUrl,
                slug: draft.slug,
                sessionId,
                adminAddress: signerAccount,
                config,
                signAdminAction: (input) => signTypedAdminAction({ ...input, accountOverride: signerAccount }),
              }).catch((error: unknown) => {
                if (
                  (error as { workerCanonicalAlreadyPublished?: unknown })?.workerCanonicalAlreadyPublished !== true
                ) {
                  throw error;
                }
                const { sessionUrl } = resolveSessionWizardWorkerPublishSuccessSettlementDescriptor({
                  slug: draft.slug,
                  sessionId,
                  workerOrigin: workerUrl,
                });
                throw new Error(
                  sessionUrl
                    ? tr(
                        'This session is already published at {url}. Its earlier settings are live; later edits were not applied.',
                        { url: sessionUrl },
                      )
                    : tr(
                        'This session is already published. Its earlier settings are live; later edits were not applied.',
                      ),
                );
              });
              const liveEvidence = getWorkerPublishEvidence({ workerUrlOverride: verified.workerOrigin });
              // The remote write is terminal, so never clear local state unless the
              // readback still belongs to the exact draft, identity, profile, AI, and secrets that initiated it.
              if (!liveEvidence || !matchesSessionWizardWorkerPublishEvidence(evidence, liveEvidence)) {
                throw new Error(
                  tr('Session inputs changed while worker config was being verified. Review and publish again.'),
                );
              }
              const liveConfig = buildConfigForEvidence({ evidence: liveEvidence, signerAccount, workerUrl });
              if (!hasSameCanonicalValue(config, liveConfig)) {
                throw new Error(
                  tr('Session config inputs changed while worker config was being verified. Review and publish again.'),
                );
              }
              return {
                workerUrl: verified.workerOrigin,
                configRevision: verified.configRevision,
                publicConfig: verified.publicConfig,
                workerPublishEvidence: evidence,
                workerConfigFingerprint: fingerprintCanonicalValue(config),
                signerAccount,
              };
            },
            result: (verified) => ({ workerUrl: verified.workerUrl || '' }),
          }),
      },
      callbacks: { setPublishStep: () => {} },
    });
    if (controllerResult.status === 'blocked' || !publishExecutionPlan.shouldCreateWorkerGroups) {
      return controllerResult;
    }
    const verifiedWorkerConfig = controllerResult.verifiedWorkerConfig;
    const evidence = verifiedWorkerConfig?.workerPublishEvidence;
    const settlementIdentity = evidence?.settlementIdentity;
    const workerUrl = toStr(verifiedWorkerConfig?.workerUrl).trim();
    if (!createPendingWorkerGroups || !settlementIdentity || !workerUrl) {
      throw new Error(tr('Queued Groups require verified Worker session identity before creation.'));
    }
    await runEffect({
      effect: 'createWorkerGroups',
      run: () =>
        createPendingWorkerGroups({
          drafts: pendingWorkerGroupDrafts,
          sessionConfig: evidence.draft,
          sessionId: settlementIdentity.sessionId,
          sessionSlug: settlementIdentity.slug,
          signerAccount: signerAccountOverride,
          workerUrl,
        }),
      result: ({ created, reused }) => ({ createdWorkerGroupCount: created + reused }),
    });
    return controllerResult;
  };

  const settleRegistration = async ({
    groupAccessPending,
    preservedPendingSbtDrafts,
    publishExecutionPlan,
    uploadResult,
    publishControllerResult,
    runTrackedPublishEffect,
  }: SettleRegistrationInput): Promise<void> => {
    const runEffect = createEffectRunner({ dispatch, getErrorMessage, runTrackedPublishEffect });
    if (publishExecutionPlan.shouldRegisterSession) {
      const registerStepRequest = resolveSessionWizardRegisterStepRequest({ publishExecutionPlan, uploadResult });
      await runEffect({
        effect: 'registerSession',
        run: () =>
          handleRegisterGroup({
            ...registerStepRequest.registerGroupArgs,
            ...(Array.isArray(preservedPendingSbtDrafts) ? { preservedPendingSbtDrafts } : {}),
          }),
      });
      if (publishExecutionPlan.shouldRefreshRegistryCache) {
        markSessionPublishEffectSucceeded(dispatch, 'refreshRegistryCache');
      }
      return;
    }

    const verifiedWorkerConfig = publishControllerResult.verifiedWorkerConfig;
    const verifiedWorkerUrl = toStr(verifiedWorkerConfig?.workerUrl).trim();
    const workerPublishEvidence = verifiedWorkerConfig?.workerPublishEvidence;
    const settlementIdentity = workerPublishEvidence?.settlementIdentity;
    if (
      !verifiedWorkerConfig ||
      !verifiedWorkerUrl ||
      !workerPublishEvidence?.verified ||
      !settlementIdentity ||
      settlementIdentity.workerUrl !== verifiedWorkerUrl ||
      !settlementIdentity.slug ||
      !settlementIdentity.sessionId
    ) {
      throw new Error(tr('Worker-canonical publish requires verified worker config persistence.'));
    }
    const liveEvidence = getWorkerPublishEvidence({ workerUrlOverride: verifiedWorkerUrl });
    if (!liveEvidence || !matchesSessionWizardWorkerPublishEvidence(workerPublishEvidence, liveEvidence)) {
      throw new Error(tr('Session inputs changed before worker publication could settle. Review and publish again.'));
    }
    const liveConfig = buildConfigForEvidence({
      evidence: liveEvidence,
      signerAccount: toStr(verifiedWorkerConfig.signerAccount).trim(),
      workerUrl: verifiedWorkerUrl,
    });
    if (
      !verifiedWorkerConfig.workerConfigFingerprint ||
      fingerprintCanonicalValue(liveConfig) !== verifiedWorkerConfig.workerConfigFingerprint
    ) {
      throw new Error(
        tr('Session config inputs changed before worker publication could settle. Review and publish again.'),
      );
    }
    const workerSettlement = resolveSessionWizardWorkerPublishSuccessSettlementDescriptor({
      slug: settlementIdentity.slug,
      sessionId: settlementIdentity.sessionId,
      workerOrigin: verifiedWorkerUrl,
    });
    // Keep cache clearing ahead of identity rotation; reversing this can leak the published draft into the next session.
    callbacks.setSessionUrl(workerSettlement.sessionUrl);
    callbacks.setAdminUrl(workerSettlement.adminUrl);
    callbacks.setAdminUrlStatus(workerSettlement.adminUrlStatus);
    const permission = verifiedWorkerConfig.publicConfig?.sessionDirectory;
    const durableSettlementIdentity = {
      ...(groupAccessPending && publishExecutionPlan.shouldCreateWorkerGroups ? { groupAccessPending: true } : {}),
      ...(permission === liveConfig.sessionDirectory && (permission === 'listed' || permission === 'link')
        ? { sessionDirectory: permission }
        : {}),
      workerUrl: verifiedWorkerUrl,
      slug: settlementIdentity.slug,
      sessionId: settlementIdentity.sessionId,
    };
    callbacks.setWorkerCanonicalPublishSettled(durableSettlementIdentity);
    requireSuccessfulDurableStorageOperation(
      callbacks.writeSessionWizardWorkerSettlement(durableSettlementIdentity),
      (status) =>
        status
          ? tr('Could not durably record the published worker identity ({status}).', { status })
          : tr('Could not durably record the published worker identity.'),
    );
    // Remote persistence is terminal. Record the per-identity marker before touching
    // the legacy singleton cache: if tombstone storage fails, the retained matching
    // draft can still discover this marker and reload in the terminal state.
    requireSuccessfulDurableStorageOperation(
      callbacks.clearSessionWizardCache({
        ...(Array.isArray(preservedPendingSbtDrafts) ? { preservedPendingSbtDrafts } : {}),
        workerSettlement: durableSettlementIdentity,
      }),
      (status) =>
        status
          ? tr('Could not durably clear the published session draft ({status}).', { status })
          : tr('Could not durably clear the published session draft.'),
    );
    callbacks.setSessionId(generateSessionId());
  };

  return { runPreparation, settleRegistration };
};

export type { PublishExecutionPlan, RunTrackedPublishEffect };
