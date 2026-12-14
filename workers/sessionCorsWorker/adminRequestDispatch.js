import { clearAgentLinkAsAdmin } from './agentSignInLink.js';
import { executeCoordinatedStorageVisibilityMutation } from './sessionConfigAuthority.js';
import { exportSessionBackup } from './sessionBackup.js';
import { executeWorkerSelfUpdate } from './workerSelfUpdate.js';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';
import {
  ADMIN_SESSION_SECRET_KEYS as ALLOWED_SECRET_KEYS,
  ensureSessionLitAuthorizationSigner,
  beginSessionLitProvisioning,
  preflightSessionLitProvisioning,
  checkpointSessionLitProvisioning,
  releaseSessionLitProvisioning,
  checkSessionLitProvisioning,
  discardSessionLitProvisioning,
  finalizeSessionLitAuthorization,
  updateSessionSecretsAfterLitRepair,
} from './sessionLitAuthorizationCoordinator.js';
import { resolveInterviewStarter } from './interviewStarter.js';
import {
  resolveAdminRequestAuthority,
} from './adminRequestAuthority.js';
import {
  bootstrapLitChipotleSession,
  confirmLitSetupGone,
  ensureChipotleManagementApiKey,
  LIT_PROVISIONING_CREDENTIALS_CONFLICT,
  mayMeanLitSetupGone,
  provisionLitChipotleAction,
  readLitChipotleStatus,
  resolveLitChipotleProvisioningRuntime,
  resolveLitChipotleRuntime,
} from './chipotleClient.js';
import {
  buildSponsoredGrantToken,
  computeSponsoredGrantExpirationTtl,
  SPONSORED_GRANT_TYPES,
  writeSponsoredGrantRecord,
} from './sponsoredBootstrapGrantStore.js';
import {
  normalizeEmbeddedDeployHelperEnabled,
} from '../shared/deployHelperCore.mjs';
import {
  exportCloudflareEncryptedPayloadEnvelopes,
} from './storageRouteExecution.js';
import {
  WORKER_GROUP_ADMIN_ACTIONS,
  dispatchAdminWorkerGroupRequest,
} from './workerGroups.js';
import {
  ABUSE_COUNTER_TYPES,
  recordAbuseEvent as recordAbuseEventBoundary,
} from './abuseObservability.js';
import {
  findForbiddenCloudflareDeploymentTokenPath,
  findForbiddenWorkerConfigSecretPath,
} from '../shared/workerSessionConfig.mjs';
import { executeCoordinatedSessionConfigMutation } from './sessionWriteCoordinator.js';
import { generateResultsAnalysisDraft } from './resultsAnalysisGeneration.js';
import { DEBATE_ATLAS_BUILD_ACTION } from './debateAtlasBuild.js';
import { RISK_MATRIX_BUILD_ACTION } from './riskMatrixBuild.js';
import { pressResultsAnalysis, pressResultsBuild } from './resultsJobPress.js';
import { canBuildResults } from './resultsBuild.js';
import { callSessionFeedbackStore } from './sessionFeedbackRoute.js';
import { callSessionNamesStore, isNameHolder } from './sessionNames.js';
import { SESSION_AGENT_EXPORT_ACTION, exportSessionAgent } from './sessionAgentExport.js';
import { callSessionAgentHistoryStore, groupAgentChatsOf } from './sessionAgentRoute.js';

const RESULTS_BUILDER_ACTIONS = new Set([
  DEBATE_ATLAS_BUILD_ACTION,
  RISK_MATRIX_BUILD_ACTION,
  'results-analysis/generate',
]);

const toTrimmedString = (value) => (
  typeof value === 'string'
    ? value.trim()
    : value == null
      ? ''
      : String(value).trim()
);

// Whether a group's action was refused because its signer isn't one of the group's
// admins: a refusal for any other reason, such as the group's removal setting, isn't
// a failed sign-in. Tests pass plain { body, status } objects for responses.
const refusedAsGroupAdmin = async (response) => {
  if (response?.status !== 403) return false;
  const body = typeof response.clone === 'function'
    ? await response.clone().json().catch(() => null)
    : response.body;
  return body?.reason === 'worker_group_admin_required';
};

const recordAuthFailure = async ({ env, deps } = {}) => {
  try {
    await (deps?.recordAbuseEvent || recordAbuseEventBoundary)({
      env,
      type: ABUSE_COUNTER_TYPES.AUTH_FAILURE,
      now: deps?.now,
    });
  } catch {
    // Admin auth telemetry must not alter the original failure response.
  }
};

const withPrivateNoStoreHeaders = (headers = {}) => {
  const next = new Headers(headers || {});
  next.set('Cache-Control', 'private, no-store');
  return next;
};

const buildSecretPresenceManifest = (secrets) => {
  const source = secrets && typeof secrets === 'object' ? secrets : {};
  return ALLOWED_SECRET_KEYS.reduce((acc, key) => {
    acc[key] = !!toTrimmedString(source[key]);
    return acc;
  }, {});
};

const buildSetConfigIncomingConfig = ({
  existingConfig,
  body,
  deps,
} = {}) => {
  const incoming = body?.config && typeof body.config === 'object' ? body.config : null;
  if (!incoming) return null;

  const nextIncoming = { ...incoming };
  const hasIncomingAdminAddress = !!toTrimmedString(nextIncoming.adminAddress);
  if (!existingConfig && !hasIncomingAdminAddress) {
    const requestedAdminAddress = toTrimmedString(body?.adminAddress);
    if (requestedAdminAddress && deps?.isAddress?.(requestedAdminAddress)) {
      // Preserve bootstrap behavior for the first worker config write without
      // forcing later UI edits to keep resending adminAddress in config patches.
      nextIncoming.adminAddress = requestedAdminAddress;
    }
  }

  return nextIncoming;
};

const normalizeAdminSecretsPatch = ({
  incomingSecrets,
  deps,
} = {}) => {
  const nextSecrets = {};
  const normalizedIncoming = incomingSecrets && typeof incomingSecrets === 'object' ? incomingSecrets : {};
  ALLOWED_SECRET_KEYS.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(normalizedIncoming, key)) return;
    const value = deps?.normalizeSecretValue?.(normalizedIncoming[key]);
    if (value !== undefined) nextSecrets[key] = value;
  });
  return nextSecrets;
};

const executeDirectSessionConfigMutation = async ({
  env,
  slug,
  existingConfig,
  expectedAuthority,
  mutation,
  deps,
} = {}) => {
  const coordinate = deps?.executeCoordinatedSessionConfigMutation ||
    executeCoordinatedSessionConfigMutation;
  return coordinate({ env, slug, existingConfig, mutation, expectedAuthority });
};

export const dispatchAdminRequest = async ({
  request,
  env,
  baseHeaders,
  slug,
  action,
  deps,
} = {}) => {
  let body;
  try {
    body = await request?.json?.();
  } catch {
    return deps?.json?.({ error: 'Invalid JSON.' }, 400, baseHeaders);
  }

  // A group's own admins may take a group's actions for their groups: anyone who
  // signs one passes here, and below, unless a session admin signed it, the
  // group's coordinator refuses it when they aren't one of that group's admins.
  const groupAdminAction = WORKER_GROUP_ADMIN_ACTIONS.has(action);
  const validateAdmin = RESULTS_BUILDER_ACTIONS.has(action)
    ? (args) => canBuildResults({ ...args, validateAdmin: deps?.validateAdmin })
    : groupAdminAction ? async () => true : deps?.validateAdmin;

  const authorityResult = await (
    deps?.resolveAdminRequestAuthority || resolveAdminRequestAuthority
  )({
    env,
    request,
    body,
    slugHint: slug,
    action,
    baseHeaders,
    deps: {
      json: deps?.json,
      normalizeSignedWorkerRequest: deps?.normalizeSignedWorkerRequest,
      resolveWorkerBodySlugContext: deps?.resolveWorkerBodySlugContext,
      isAddress: deps?.isAddress,
      resolveExistingSessionCors: deps?.resolveExistingSessionCors,
      verifyMessage: deps?.verifyMessage,
      validateRecoveredAddressMatchesRequest: deps?.validateRecoveredAddressMatchesRequest,
      parseSiweMessage: deps?.parseSiweMessage,
      validateSiwe: deps?.validateSiwe,
      validateSiweAddressMatchesRequest: deps?.validateSiweAddressMatchesRequest,
      consumeNonce: deps?.consumeNonce,
      validateBootstrapAdmin: deps?.validateBootstrapAdmin,
      // Co-admins and results admins may build atlases, risk matrices and AI
      // Views, and do nothing else here.
      validateAdmin,
      MISSING_SLUG_ERROR: deps?.MISSING_SLUG_ERROR,
    },
  });
  if (!authorityResult?.ok) {
    await recordAuthFailure({ env, deps });
    return authorityResult?.response;
  }

  const {
    existingConfig,
    headers,
    targetSlug,
    expectedAuthority,
  } = authorityResult;

  if (action?.startsWith?.('groups/')) {
    const sessionAdmin = !groupAdminAction || await deps?.validateAdmin?.({
      env, slug: targetSlug, address: authorityResult.address, config: existingConfig, body,
    }) === true;
    const response = await (deps?.dispatchAdminWorkerGroupRequest || dispatchAdminWorkerGroupRequest)({
      action,
      body,
      config: existingConfig,
      env,
      slug: targetSlug,
      adminAddress: authorityResult.address || body?.address,
      asGroupAdmin: !sessionAdmin,
      expectedAuthority,
      headers,
      deps: {
        json: deps?.json,
        isAddress: deps?.isAddress,
        getAddress: deps?.getAddress,
        now: deps?.now,
        randomUUID: deps?.randomUUID,
        getRandomValues: deps?.getRandomValues,
        executeCoordinatedWorkerGroupMutation: deps?.executeCoordinatedWorkerGroupMutation,
        reconcileCoordinatedWorkerGroupCapacity: deps?.reconcileCoordinatedWorkerGroupCapacity,
      },
    });
    // A failed admin sign-in only when the signer runs neither the session nor this group.
    if (!sessionAdmin && await refusedAsGroupAdmin(response)) await recordAuthFailure({ env, deps });
    if (response) return response;
  }

  if (action === 'results-analysis/generate') {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    // Only the admin may supply the rows: a results admin's AI Views read the Worker's own.
    const suppliesRows = (body?.source?.kind || body?.sourceKind || 'worker-canonical') !== 'worker-canonical' ||
      body?.committedResponses !== undefined;
    if (suppliesRows && await deps?.validateAdmin?.({
      env, slug: targetSlug, address: toTrimmedString(authorityResult.address).toLowerCase(), config: existingConfig, body: {},
    }) !== true) {
      await recordAuthFailure({ env, deps });
      return deps?.json?.({ error: 'Only the session admin can build AI Views from supplied answers.' }, 403, privateHeaders);
    }
    try {
      // From the Worker's own responses the build runs as a job that outlives this
      // request; answers an admin supplies are read here, as they can't be kept.
      const result = suppliesRows
        ? await (deps?.generateResultsAnalysisDraft || generateResultsAnalysisDraft)({
          env,
          slug: targetSlug,
          config: existingConfig,
          body,
          headers: privateHeaders,
          trigger: 'manual',
          deps,
        })
        : await (deps?.pressResultsAnalysis || pressResultsAnalysis)({
          env, slug: targetSlug, config: existingConfig, body, deps,
        });
      return deps?.json?.(
        result?.ok ? result : { ...result, error: result?.error || 'Results analysis generation failed.' },
        result?.status || (result?.ok ? 200 : 500),
        privateHeaders,
      );
    } catch (error) {
      return deps?.json?.({ error: error?.message || 'Results analysis generation failed.' }, 500, privateHeaders);
    }
  }

  if (action === DEBATE_ATLAS_BUILD_ACTION || action === RISK_MATRIX_BUILD_ACTION) {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    const result = await (deps?.pressResultsBuild || pressResultsBuild)({
      env,
      slug: targetSlug,
      kindName: action === DEBATE_ATLAS_BUILD_ACTION ? 'debate-atlas' : 'risk-matrix',
      config: existingConfig,
      body,
      builderAddress: authorityResult.address,
      deps,
    });
    return deps?.json?.(result, result?.status || (result?.ok ? 200 : 500), privateHeaders);
  }

  if (action === 'storage/set-hidden') {
    try {
      const result = await (deps?.executeCoordinatedStorageVisibilityMutation || executeCoordinatedStorageVisibilityMutation)({
        env,
        config: existingConfig,
        slug: targetSlug,
        body,
        expectedAuthority,
        deps: { now: deps?.now },
      });
      return deps?.json?.(result?.body || { error: result?.error }, result?.status || 500, headers);
    } catch (error) {
      return deps?.json?.({ error: error?.message || 'Storage visibility update failed.' }, 500, headers);
    }
  }

  // Feedback is cleared by full admins only: it isn't a results action.
  // It is read with the sign-in token (GET /admin/feedback).
  if (action === 'feedback/delete') {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    const result = await (deps?.callSessionFeedbackStore || callSessionFeedbackStore)(
      env, targetSlug, 'delete', { ids: body?.ids, through: body?.through },
    );
    if (result?.ok) return deps?.json?.(result.body, 200, privateHeaders);
    return result?.status === 400
      ? deps?.json?.({ error: 'Name the messages to delete.', reason: result.body?.reason }, 400, privateHeaders)
      : deps?.json?.({ error: 'Feedback couldn’t be reached just now. Try again shortly.', reason: 'feedback_unavailable' }, 503, privateHeaders);
  }

  // A full admin may take a passkey off an agent's account, which also lifts a cancellation of the agent's access:
  // the way back when the passkey is lost, or was attached by someone it shouldn't have been.
  if (action === 'agent-link/clear') {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    const result = await (deps?.clearAgentLinkAsAdmin || clearAgentLinkAsAdmin)({ env, slug: targetSlug, account: body?.member });
    return deps?.json?.(result.body, result.status, privateHeaders);
  }

  // A full admin may clear anyone's name, as for abuse, and never set one.
  if (action === 'names/clear') {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    // `address` is the signing admin's; `member` is whose name goes.
    if (!isNameHolder(body?.member)) return deps?.json?.({ error: 'Name the address whose name to clear.', reason: 'names_invalid' }, 400, privateHeaders);
    const result = await (deps?.callSessionNamesStore || callSessionNamesStore)(env, targetSlug, 'clear', { address: body.member });
    return result?.ok
      ? deps?.json?.({ cleared: true }, 200, privateHeaders)
      : deps?.json?.({ error: 'Names couldn’t be reached just now. Try again shortly.', reason: 'names_unavailable' }, 503, privateHeaders);
  }

  // Stored chats are cleared by full admins only, and read with the sign-in
  // token (GET /admin/session-agent/chats). A group's agent's chats are cleared
  // the same way, with the group named (`groupId`), and read at /admin/group-agent/chats.
  if (action === 'session-agent/chats/delete' || action === 'group-agent/chats/delete') {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    const ofGroup = action === 'group-agent/chats/delete';
    const result = await (deps?.callSessionAgentHistoryStore || callSessionAgentHistoryStore)(
      env, targetSlug, 'delete', { ids: body?.ids, through: body?.through, ...(ofGroup ? groupAgentChatsOf(body?.groupId) : {}) },
    );
    if (result?.ok) return deps?.json?.(result.body, 200, privateHeaders);
    return result?.status === 400
      ? deps?.json?.({ error: ofGroup ? 'Name the group and the chats to delete.' : 'Name the chats to delete.', reason: result.body?.reason }, 400, privateHeaders)
      : deps?.json?.({ error: 'Stored chats couldn’t be reached just now. Try again shortly.', reason: 'session_agent_chats_unavailable' }, 503, privateHeaders);
  }

  // Full admins only: the file holds what members wrote, and who is in the groups the agent's rules name.
  if (action === SESSION_AGENT_EXPORT_ACTION) {
    const privateHeaders = withPrivateNoStoreHeaders(headers);
    const result = await (deps?.exportSessionAgent || exportSessionAgent)({
      env, slug: targetSlug, config: existingConfig, address: authorityResult.address || body?.address, deps,
    });
    return result.ok
      ? deps?.json?.({ filename: result.filename, content: result.content, manifest: result.manifest }, 200, privateHeaders)
      : deps?.json?.(result.body, result.status, privateHeaders);
  }

  if (action === 'refresh-interview-opening') {
    try {
      return deps.json(await resolveInterviewStarter({ env, slug: targetSlug, config: existingConfig, deps, refresh: true }), 200, headers);
    } catch (error) {
      return deps.json({ error: error.message }, 400, headers);
    }
  }

  if (action === 'set-config') {
    const incoming = buildSetConfigIncomingConfig({
      existingConfig,
      body,
      deps,
    });
    if (!incoming) return deps?.json?.({ error: 'Missing config.' }, 400, headers);
    if (findForbiddenCloudflareDeploymentTokenPath(incoming)) {
      return deps?.json?.({
        error: 'Cloudflare deployment tokens are not allowed in session config.',
      }, 400, headers);
    }
    if (findForbiddenWorkerConfigSecretPath(incoming)) {
      return deps?.json?.({
        error: 'Secret-like values are not allowed in public session config fields.',
      }, 400, headers);
    }

    const mutationResult = await executeDirectSessionConfigMutation({
      env,
      slug: targetSlug,
      existingConfig,
      expectedAuthority,
      mutation: { kind: 'set-config', incomingConfig: incoming },
      deps,
    });
    // A save that may change the session's saved links reads the new ones, after this reply.
    const sent = body?.config && typeof body.config === 'object' ? body.config : {};
    if (mutationResult?.status === 200 && ['sessionContext', 'sessionLinkReading'].some((key) => Object.hasOwn(sent, key))) {
      deps?.readSessionLinks?.({ env, slug: targetSlug, afterSave: true });
    }
    return deps?.json?.(
      mutationResult?.body || { error: 'Session config mutation failed.' },
      mutationResult?.status || 503,
      headers,
    );
  }

  if (action === 'set-secrets') {
    const incoming = body?.secrets && typeof body.secrets === 'object' ? body.secrets : null;
    if (!incoming) return deps?.json?.({ error: 'Missing secrets.' }, 400, headers);

    const incomingSecrets = normalizeAdminSecretsPatch({
      incomingSecrets: incoming,
      deps,
    });
    // Repair any earlier Lit projection before accepting a later secret edit.
    // Otherwise replaying that journal could overwrite an acknowledged update.
    const updated = await (deps?.updateSessionSecretsAfterLitRepair || updateSessionSecretsAfterLitRepair)({
      env, slug: targetSlug, incomingSecrets, expectedAuthority,
    });
    return deps?.json?.(
      updated?.body || { error: 'Session secret update could not be finalized; retry.' },
      updated?.status || 503,
      headers,
    );
  }

  if (action === 'secret-presence') {
    const existingSecrets = (await deps?.getSessionSecrets?.(env, targetSlug)) || {};
    return deps?.json?.({
      ok: true,
      sessionSlug: targetSlug,
      secrets: buildSecretPresenceManifest(existingSecrets),
    }, 200, headers);
  }

  if (action === 'lit-chipotle-status') {
    try {
      const existingSecrets = { ...((await deps?.getSessionSecrets?.(env, targetSlug)) || {}) };
      const runtime = (deps?.resolveLitChipotleRuntime || resolveLitChipotleRuntime)({
        env,
        config: existingConfig,
        secrets: existingSecrets,
        body,
      });
      const status = await (deps?.readLitChipotleStatus || readLitChipotleStatus)({
        runtime,
        fetchImpl: deps?.fetchImpl,
      });
      return deps?.json?.(status, 200, headers);
    } catch (error) {
      return deps?.json?.({ error: error?.message || 'Failed to read Lit Chipotle status.' }, 502, headers);
    }
  }

  if (action === 'lit-chipotle-provision' || action === 'lit-chipotle-bootstrap-session') {
    let attempt;
    const coordination = { env, slug: targetSlug, baseConfig: existingConfig, expectedAuthority };
    // Fence and renew the attempt immediately before every remote call;
    // individual requests expire well before the five-minute lease.
    const fetchImpl = async (url, init) => {
      await (deps?.checkpointSessionLitProvisioning || checkpointSessionLitProvisioning)({
        ...coordination, attemptId: attempt.attemptId, checkpoint: {},
      });
      return (deps?.fetchImpl || globalThis.fetch)(url, { ...init, signal: AbortSignal.timeout(30_000) });
    };
    try {
      const existingSecrets = { ...((await deps?.getSessionSecrets?.(env, targetSlug)) || {}) };
      const runtime = action === 'lit-chipotle-provision'
        ? (deps?.resolveLitChipotleProvisioningRuntime || resolveLitChipotleProvisioningRuntime)({ env, config: existingConfig, secrets: existingSecrets, body })
        : null;
      if (runtime) ensureChipotleManagementApiKey(runtime);
      const beginArgs = { ...coordination, freshAuthority: body.freshAuthority === true,
        accountApiKeys: [body.litAccountApiKey, existingSecrets.litAccountApiKey || body.litAccountApiKey || runtime?.litManagementApiKey || env.LIT_ACCOUNT_API_KEY] };
      await (deps?.preflightSessionLitProvisioning || preflightSessionLitProvisioning)(beginArgs);
      // Begin repeats the check under the coordinator lock so the read preflight
      // cannot race a newly created resource or changed account checkpoint.
      attempt = await (deps?.beginSessionLitProvisioning || beginSessionLitProvisioning)(beginArgs);
      const options = {
        env,
        config: existingConfig,
        secrets: existingSecrets,
        request: body,
        sessionSlug: targetSlug,
        provisioning: attempt.checkpoint,
        checkpointProvisioning: checkpoint => (deps?.checkpointSessionLitProvisioning || checkpointSessionLitProvisioning)({
          ...coordination, attemptId: attempt.attemptId, checkpoint,
        }),
        persistAuthorizationSecret: async (proposedPrivateKey) => {
          const privateKey = await (deps?.ensureSessionLitAuthorizationSigner || ensureSessionLitAuthorizationSigner)({
            env, slug: targetSlug, proposedPrivateKey, baseConfig: existingConfig, expectedAuthority,
          });
          existingSecrets.litAuthorizationPrivateKey = privateKey;
          return privateKey;
        },
        fetchImpl,
      };
      let result;
      if (action === 'lit-chipotle-provision') {
        result = await (deps?.provisionLitChipotleAction || provisionLitChipotleAction)({ ...options, runtime });
      } else {
        result = await (deps?.bootstrapLitChipotleSession || bootstrapLitChipotleSession)(options);
      }
      // Commit the secret and public descriptor as one coordinator authority update.
      // Separate KV writes can mix credentials from concurrent bootstrap completions.
      const finalized = await (deps?.finalizeSessionLitAuthorization || finalizeSessionLitAuthorization)({
        env, slug: targetSlug, baseConfig: existingConfig, expectedAuthority,
        attemptId: attempt.attemptId,
        litCredentials: result?.litCredentials,
        secretOutputs: result?.secretOutputs,
      });
      if (!finalized?.ok) {
        return deps?.json?.(finalized?.body || { error: 'Lit provisioning could not be finalized; retry.' }, finalized?.status || 503, headers);
      }
      const responseBody = { ...result };
      delete responseBody.secretOutputs;
      delete responseBody.litCredentials;
      return deps?.json?.(responseBody, 200, headers);
    } catch (error) {
      // Only Lit confirming that saved resources are gone clears the saved
      // setup so a retry starts over; any other failure keeps it for Resume.
      // A supplied key that conflicts with saved setup is refused before Lit is
      // asked, so lease the saved setup and ask; that key then replaces the
      // saved account too.
      const conflict = error?.code === 'lit_provisioning_credentials_conflict';
      const keyConflict = conflict && !attempt;
      try {
        if (keyConflict) attempt = await (deps?.checkSessionLitProvisioning || checkSessionLitProvisioning)(coordination);
        const gone = attempt && (conflict || mayMeanLitSetupGone(error))
          ? await confirmLitSetupGone({ checkpoint: attempt.checkpoint, env, fetchImpl })
          : '';
        if (gone) {
          await (deps?.discardSessionLitProvisioning || discardSessionLitProvisioning)({
            ...coordination, attemptId: attempt.attemptId, keepAccount: gone === 'resources' && !keyConflict,
          });
          return deps?.json?.({ error: gone === 'account'
            ? 'Lit no longer accepts the saved Lit account key, so the saved setup was cleared. Retry to start over.'
            : 'Lit no longer has the saved Lit group or PKP, so the saved setup was cleared. Retry to start over.',
          }, 409, headers);
        }
      } catch {}
      return deps?.json?.({ error: error?.code === 'lit_provisioning_credentials_conflict'
        ? LIT_PROVISIONING_CREDENTIALS_CONFLICT
        : error?.code === 'lit_management_key_missing' ? 'Lit account API key not configured.'
        : error?.code === 'lit_provisioning_resources_pending' ? error.message
        : 'Lit provisioning did not finish. Retry to resume its saved progress.' }, error?.status || 502, headers);
    } finally {
      if (attempt) {
        try { await (deps?.releaseSessionLitProvisioning || releaseSessionLitProvisioning)({ ...coordination, attemptId: attempt.attemptId }); } catch {}
      }
    }
  }

  if (action === 'set-limits') {
    const incoming = body?.limits && typeof body.limits === 'object' ? body.limits : null;
    if (!incoming) return deps?.json?.({ error: 'Missing limits.' }, 400, headers);

    const mutationResult = await executeDirectSessionConfigMutation({
      env,
      slug: targetSlug,
      existingConfig,
      expectedAuthority,
      mutation: { kind: 'set-limits', incomingLimits: incoming },
      deps,
    });
    return deps?.json?.(
      mutationResult?.body || { error: 'Session config mutation failed.' },
      mutationResult?.status || 503,
      headers,
    );
  }

  if (action === 'export-recovery-key') {
    const responseHeaders = new Headers(headers);
    responseHeaders.set('Cache-Control', 'no-store');
    const result = await callSessionConfigCoordinator({ env, slug: targetSlug, path: 'recovery-key/export',
      expectedAuthority, confirm: body?.confirm });
    return deps?.json?.(result.body, result.status, responseHeaders);
  }

  if (action === 'export-session-backup') {
    const responseHeaders = new Headers(headers);
    responseHeaders.set('Cache-Control', 'no-store');
    try {
      return deps?.json?.(await exportSessionBackup({ env, slug: targetSlug, expectedAuthority, cursor: body?.cursor || '' }),
        200, responseHeaders);
    } catch (error) {
      return deps?.json?.({ error: error.message, ...(error.reason ? { reason: error.reason } : {}) }, error.status || 503, responseHeaders);
    }
  }

  // Replaces this Worker's code with a newer release. The Cloudflare token in
  // the signed body is used for this request only: never stored, never logged.
  if (action === 'update-worker') {
    const responseHeaders = new Headers(headers);
    responseHeaders.set('Cache-Control', 'no-store');
    const result = await (deps?.executeWorkerSelfUpdate || executeWorkerSelfUpdate)({
      apiToken: body?.cloudflareApiToken, requestUrl: request.url, body, env, fetchImpl: deps?.fetch,
    });
    return deps?.json?.(result.body, result.status, responseHeaders);
  }

  if (['import-session-backup', 'session-backup-status', 'abandon-session-backup'].includes(action)) {
    const responseHeaders = new Headers(headers);
    responseHeaders.set('Cache-Control', 'no-store');
    const result = await callSessionConfigCoordinator({ env, slug: targetSlug, path: action === 'import-session-backup' ? 'backup/import' : action === 'session-backup-status' ? 'backup/status' : 'backup/abandon',
      expectedAuthority, page: body?.page, archiveId: body?.archiveId, adoptSessionId: body?.adoptSessionId === true,
      workerUrl: body?.workerUrl, requestOrigin: new URL(request.url).origin });
    return deps?.json?.(result.body, result.status, responseHeaders);
  }

  if (action === 'export-storage-envelopes') {
    try {
      const result = await (deps?.exportCloudflareEncryptedPayloadEnvelopes || exportCloudflareEncryptedPayloadEnvelopes)({
        env,
        slug: targetSlug,
        config: existingConfig,
        resource: toTrimmedString(body?.resource),
        cursor: body?.cursor ?? '',
        includeSessionEnvelope: true,
        deps: {
          now: deps?.now,
        },
      });
      return deps?.json?.(
        result || { error: 'Encrypted-envelope export failed.' },
        result?.ok ? 200 : (result?.status || 500),
        headers,
      );
    } catch (error) {
      return deps?.json?.({ error: error?.message || 'Encrypted-envelope export failed.' }, 500, headers);
    }
  }

  if (action === 'issue-sponsored-grants') {
    const grantRequest = body?.grantRequest && typeof body.grantRequest === 'object'
      ? body.grantRequest
      : null;
    if (!grantRequest) {
      return deps?.json?.({ error: 'Missing grantRequest.' }, 400, headers);
    }

    const deployRequest = grantRequest?.deploy && typeof grantRequest.deploy === 'object'
      ? grantRequest.deploy
      : {};
    const faucetRequest = grantRequest?.faucet && typeof grantRequest.faucet === 'object'
      ? grantRequest.faucet
      : {};
    const cloudflareApiToken = toTrimmedString(deployRequest.cloudflareApiToken);
    const faucetPrivateKey = typeof deps?.normalizeSecretValue === 'function'
      ? deps.normalizeSecretValue(faucetRequest.faucetPrivateKey)
      : toTrimmedString(faucetRequest.faucetPrivateKey);
    const bootstrapWorkerUrl = toTrimmedString(
      grantRequest.bootstrapWorkerUrl || existingConfig?.corsWorkerUrl || ''
    );
    const expiresAt = toTrimmedString(grantRequest.expiresAt);
    const embeddedDeployHelperEnabled = normalizeEmbeddedDeployHelperEnabled(
      env?.DEPLOY_HELPER_ENABLED,
      true
    );

    if (!cloudflareApiToken && !toTrimmedString(faucetPrivateKey)) {
      return deps?.json?.(
        { error: 'At least one sponsored deploy or faucet credential is required.' },
        400,
        headers,
      );
    }
    if (cloudflareApiToken && !embeddedDeployHelperEnabled) {
      return deps?.json?.(
        { error: 'Deploy grants require embedded deploy-helper to be enabled on the sponsoring worker.' },
        400,
        headers,
      );
    }
    // A deploy grant deploys only the release recorded on this Worker, and
    // redeeming one without it fails, so refuse to issue the grant at all.
    if (
      cloudflareApiToken &&
      (!toTrimmedString(env?.WORKER_BUNDLE_URL) || !toTrimmedString(env?.WORKER_BUNDLE_MANIFEST_URL))
    ) {
      return deps?.json?.(
        {
          error: 'Deploy grants need WORKER_BUNDLE_URL and WORKER_BUNDLE_MANIFEST_URL on this Worker, because a grant deploys the release recorded there. Set both, then issue the grant again.',
          reason: 'sponsored_release_missing',
        },
        409,
        headers,
      );
    }

    let ttlSeconds = null;
    try {
      ttlSeconds = computeSponsoredGrantExpirationTtl(expiresAt, deps?.now?.() ?? Date.now());
    } catch (error) {
      return deps?.json?.({ error: error?.message || 'Invalid sponsored grant expiry.' }, 400, headers);
    }

    const sourceConfig = (
      existingConfig &&
      typeof existingConfig === 'object'
    ) ? { ...existingConfig } : {};
    delete sourceConfig.embeddedDeployHelperEnabled;
    delete sourceConfig.deployHelperEnabled;
    const issuedAt = new Date(deps?.now?.() ?? Date.now()).toISOString();

    try {
      let deployGrantToken = '';
      if (cloudflareApiToken) {
        deployGrantToken = buildSponsoredGrantToken();
        await writeSponsoredGrantRecord(
          env,
          deployGrantToken,
          {
            type: SPONSORED_GRANT_TYPES.deploy,
            sourceSessionSlug: targetSlug,
            sourceConfig,
            cloudflareApiToken,
            issuedAt,
            expiresAt,
          },
          ttlSeconds,
        );
      }

      let faucetGrantToken = '';
      if (toTrimmedString(faucetPrivateKey)) {
        faucetGrantToken = buildSponsoredGrantToken();
        await writeSponsoredGrantRecord(
          env,
          faucetGrantToken,
          {
            type: SPONSORED_GRANT_TYPES.faucet,
            sourceSessionSlug: targetSlug,
            sourceConfig,
            faucetPrivateKey: toTrimmedString(faucetPrivateKey),
            issuedAt,
            expiresAt,
          },
          ttlSeconds,
        );
      }

      return deps?.json?.({
        ok: true,
        deployGrantToken,
        faucetGrantToken,
        bootstrapWorkerUrl,
        expiresAt,
      }, 200, headers);
    } catch (error) {
      return deps?.json?.(
        { error: error?.message || 'Failed to issue sponsored bootstrap grants.' },
        500,
        headers,
      );
    }
  }

  return deps?.json?.({ error: 'Unknown admin action.' }, 400, headers);
};
