import { isWorkerAuthorizedLitConfig } from '../../../../shared/litChipotleAction.mjs';
import { toStr } from '../../utilities/shared/primitives.js';
import { DEFAULT_CHIPOTLE_ACTION } from '../../utilities/crypto/litChipotleCatalog.js';
import type { WorkerSecretSyncResult, WorkerSecretsLike } from '../shellTypes';
import { tr } from '../../utilities/i18n/translate';

type UnknownRecord = Record<string, unknown>;

type AsyncShellResult = UnknownRecord | null | undefined;
type AsyncShellCallback<TInput, TResult = unknown> = (input: TInput) => Promise<TResult>;
type WorkerTarget = { workerUrl: string; slug: string; account: string };
type SignAdminInput = { action: string; body: UnknownRecord; targetSlug: string; workerUrl: string };
type PostLitInput = { auth: AsyncShellResult; requestBody: UnknownRecord; workerUrl: string; slug: string };
type ProvisionedInput = WorkerTarget & {
  litActionCid: string;
  litGroupId: string;
  litAuthorizationVersion: string;
  litAuthorizationSigner: string;
};
type BootstrappedInput<TResult> = ProvisionedInput & { apiBase: string; litPkpId: string; result: TResult };
type LitActionRequest = UnknownRecord & { actionCode: string; actionName: string; actionDescription: string };
const hasFields = (value: unknown): value is Readonly<UnknownRecord> => value !== null && value !== undefined;
const readOptionalField = (value: unknown, key: string): unknown => (hasFields(value) ? value[key] : undefined);

export type LitProvisionSyncResult = WorkerSecretSyncResult & {
  litAuthorizationVersion?: string;
  litAuthorizationSigner?: string;
  litActionCid?: string;
  litGroupId?: string;
};

export type LitBootstrapSyncResult = WorkerSecretSyncResult & {
  apiBase?: string;
  litAuthorizationVersion?: string;
  litAuthorizationSigner?: string;
  litActionCid?: string;
  litGroupId?: string;
  litPkpId?: string;
};

const toTrimmedString = (value: unknown): string => toStr(value).trim();
const toErrorMessage = (err: unknown): string => toTrimmedString(readOptionalField(err, 'message') || err);
const defaultWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const TRANSIENT_LIT_SYNC_ERROR_PATTERNS = [
  'failed to reach worker auth endpoint',
  'failed to fetch',
  'networkerror',
  'network request failed',
  'load failed',
  'fetch failed',
];

const isTransientLitSyncError = (err: unknown): boolean => {
  const message = toErrorMessage(err).toLowerCase();
  if (!message) return false;
  return TRANSIENT_LIT_SYNC_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
};

export const SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION = DEFAULT_CHIPOTLE_ACTION;

export const buildSessionWizardLitBootstrapRequest = (
  workerSecrets: WorkerSecretsLike | UnknownRecord = {},
  {
    sessionName = '',
  }: {
    sessionName?: unknown;
  } = {},
): LitActionRequest | null => {
  const litApiBase = toTrimmedString(workerSecrets?.litApiBase);
  const litGroupId = toTrimmedString(workerSecrets?.litGroupId);
  const litPkpId = toTrimmedString(workerSecrets?.litPkpId);
  const litActionCid = toTrimmedString(workerSecrets?.litActionCid);
  const litAccountApiKey = toTrimmedString(workerSecrets?.litAccountApiKey);
  const litUsageApiKey = toTrimmedString(workerSecrets?.litUsageApiKey);

  if (litAccountApiKey) {
    return {
      litAccountApiKey,
      ...(toTrimmedString(sessionName) ? { sessionName: toTrimmedString(sessionName) } : {}),
      actionCode: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.code,
      actionName: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.name,
      actionDescription: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.description,
    };
  }

  if (!(litApiBase || litAccountApiKey) || litGroupId || litPkpId || litActionCid || litUsageApiKey) {
    return null;
  }

  return {
    ...(litApiBase ? { litApiBase } : {}),
    ...(litAccountApiKey ? { litAccountApiKey } : {}),
    ...(toTrimmedString(sessionName) ? { sessionName: toTrimmedString(sessionName) } : {}),
    actionCode: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.code,
    actionName: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.name,
    actionDescription: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.description,
  };
};

export const buildSessionWizardLitProvisionRequest = (
  workerSecrets: WorkerSecretsLike | UnknownRecord = {},
): LitActionRequest | null => {
  const litApiBase = toTrimmedString(workerSecrets?.litApiBase);
  const litGroupId = toTrimmedString(workerSecrets?.litGroupId);
  const litPkpId = toTrimmedString(workerSecrets?.litPkpId);
  const litActionCid = toTrimmedString(workerSecrets?.litActionCid);

  if (litActionCid || !litApiBase || !litGroupId || !litPkpId) {
    return null;
  }

  return {
    litApiBase,
    litGroupId,
    litPkpId,
    actionCode: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.code,
    actionName: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.name,
    actionDescription: SESSION_WIZARD_CHIPOTLE_DEFAULT_ACTION.description,
  };
};

const isLitProvisionConfigBootstrapError = (err: unknown): boolean => {
  const message = toErrorMessage(err).toLowerCase();
  if (!message) return false;
  return message.includes('admin authorization failed') || message.includes('session config not found');
};

export const syncWorkerLitActionProvisionAfterDeploy = async ({
  workerUrl = '',
  account = '',
  slug = '',
  provisionRequest = null,
  signAdminAction,
  postProvision,
  ensureSessionConfig,
  applyProvisionedConfig,
  retryDelaysMs = [350, 700, 1400, 2200],
  wait = defaultWait,
}: {
  workerUrl?: string;
  account?: string;
  slug?: string;
  provisionRequest?: UnknownRecord | null;
  signAdminAction?: AsyncShellCallback<SignAdminInput, AsyncShellResult>;
  postProvision?: AsyncShellCallback<PostLitInput, AsyncShellResult>;
  ensureSessionConfig?: AsyncShellCallback<WorkerTarget>;
  applyProvisionedConfig?: AsyncShellCallback<ProvisionedInput>;
  retryDelaysMs?: number[];
  wait?: (ms: number) => Promise<void>;
} = {}): Promise<LitProvisionSyncResult> => {
  const requestBody = provisionRequest && typeof provisionRequest === 'object' ? { ...provisionRequest } : null;
  if (!requestBody || !toTrimmedString(requestBody.actionCode)) {
    return { warning: '', note: '', synced: false, skipped: true };
  }

  const resolvedWorkerUrl = toTrimmedString(workerUrl);
  if (!resolvedWorkerUrl) {
    return {
      warning: tr('Worker URL unavailable; unable to auto-provision the Lit action.'),
      note: '',
      synced: false,
    };
  }

  if (!toTrimmedString(account)) {
    return {
      warning: tr('Connect a wallet, then re-save the worker to auto-provision the Lit action.'),
      note: '',
      synced: false,
    };
  }

  let lastErr: unknown = null;
  let configSeedAttempted = false;
  const delays = Array.isArray(retryDelaysMs) ? retryDelaysMs : [];
  const maxAttempts = Math.max(2, delays.length + 1);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const auth = await signAdminAction?.({
        action: 'lit-chipotle-provision',
        body: {
          sessionSlug: slug,
          ...requestBody,
        },
        targetSlug: slug,
        workerUrl: resolvedWorkerUrl,
      });
      const result = await postProvision?.({
        auth,
        requestBody,
        workerUrl: resolvedWorkerUrl,
        slug,
      });
      const litActionCid = toTrimmedString(result?.litActionCid);
      const litGroupId = toTrimmedString(result?.litGroupId);
      const litAuthorizationVersion = toTrimmedString(result?.litAuthorizationVersion);
      const litAuthorizationSigner = toTrimmedString(result?.litAuthorizationSigner);
      if (!litActionCid || !isWorkerAuthorizedLitConfig({ litAuthorizationVersion, litAuthorizationSigner })) {
        return {
          warning: tr(
            'Lit provisioning did not return Worker authorization details. Upgrade the session Worker and reprovision Lit.',
          ),
          note: '',
          synced: false,
        };
      }
      if (typeof applyProvisionedConfig === 'function') {
        await applyProvisionedConfig({
          litActionCid,
          litAuthorizationVersion,
          litAuthorizationSigner,
          litGroupId,
          workerUrl: resolvedWorkerUrl,
          slug,
          account,
        });
      }
      return {
        warning: '',
        note: tr('Lit action auto-provisioned.'),
        synced: true,
        litActionCid,
        litAuthorizationVersion,
        litAuthorizationSigner,
        litGroupId,
      };
    } catch (err) {
      lastErr = err;
      if (
        !configSeedAttempted &&
        typeof ensureSessionConfig === 'function' &&
        isLitProvisionConfigBootstrapError(err)
      ) {
        configSeedAttempted = true;
        try {
          await ensureSessionConfig({ workerUrl: resolvedWorkerUrl, slug, account });
          continue;
        } catch (configErr) {
          lastErr = configErr;
        }
      }
      if (attempt < delays.length && isTransientLitSyncError(err)) {
        const delayMs = Number(delays[attempt] || 0);
        if (delayMs > 0) {
          await wait(delayMs);
        }
        continue;
      }
      break;
    }
  }

  return {
    warning: toErrorMessage(lastErr) || tr('Failed to auto-provision the Lit action.'),
    note: '',
    synced: false,
  };
};

export const syncWorkerLitSessionBootstrapAfterDeploy = async <TResult extends AsyncShellResult = AsyncShellResult>({
  workerUrl = '',
  account = '',
  slug = '',
  bootstrapRequest = null,
  signAdminAction,
  postBootstrap,
  ensureSessionConfig,
  applyBootstrappedConfig,
  retryDelaysMs = [350, 700, 1400, 2200],
  wait = defaultWait,
}: {
  workerUrl?: string;
  account?: string;
  slug?: string;
  bootstrapRequest?: UnknownRecord | null;
  signAdminAction?: AsyncShellCallback<SignAdminInput, AsyncShellResult>;
  postBootstrap?: AsyncShellCallback<PostLitInput, TResult>;
  ensureSessionConfig?: AsyncShellCallback<WorkerTarget>;
  applyBootstrappedConfig?: AsyncShellCallback<BootstrappedInput<TResult | undefined>>;
  retryDelaysMs?: number[];
  wait?: (ms: number) => Promise<void>;
} = {}): Promise<LitBootstrapSyncResult> => {
  const requestBody = bootstrapRequest && typeof bootstrapRequest === 'object' ? { ...bootstrapRequest } : null;
  if (!requestBody || !toTrimmedString(requestBody.actionCode)) {
    return { warning: '', note: '', synced: false, skipped: true };
  }

  const resolvedWorkerUrl = toTrimmedString(workerUrl);
  if (!resolvedWorkerUrl) {
    return {
      warning: tr('Worker URL unavailable; unable to auto-bootstrap the Lit session account.'),
      note: '',
      synced: false,
    };
  }

  if (!toTrimmedString(account)) {
    return {
      warning: tr('Connect a wallet, then re-save the worker to auto-bootstrap the Lit session account.'),
      note: '',
      synced: false,
    };
  }

  let lastErr: unknown = null;
  let configSeedAttempted = false;
  const delays = Array.isArray(retryDelaysMs) ? retryDelaysMs : [];
  const maxAttempts = Math.max(2, delays.length + 1);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const auth = await signAdminAction?.({
        action: 'lit-chipotle-bootstrap-session',
        body: {
          sessionSlug: slug,
          ...requestBody,
        },
        targetSlug: slug,
        workerUrl: resolvedWorkerUrl,
      });
      const result = await postBootstrap?.({
        auth,
        requestBody,
        workerUrl: resolvedWorkerUrl,
        slug,
      });
      const litActionCid = toTrimmedString(result?.litActionCid);
      const litGroupId = toTrimmedString(result?.litGroupId);
      const litAuthorizationVersion = toTrimmedString(result?.litAuthorizationVersion);
      const litAuthorizationSigner = toTrimmedString(result?.litAuthorizationSigner);
      const litPkpId = toTrimmedString(result?.litPkpId);
      const apiBase = toTrimmedString(result?.apiBase || readOptionalField(result?.litCredentials, 'litApiBase'));
      if (
        !litActionCid ||
        !litGroupId ||
        !litPkpId ||
        !isWorkerAuthorizedLitConfig({ litAuthorizationVersion, litAuthorizationSigner })
      ) {
        return {
          warning: tr('Lit bootstrap did not return the full Lit session credentials.'),
          note: '',
          synced: false,
        };
      }
      if (typeof applyBootstrappedConfig === 'function') {
        await applyBootstrappedConfig({
          apiBase,
          litActionCid,
          litAuthorizationVersion,
          litAuthorizationSigner,
          litGroupId,
          litPkpId,
          workerUrl: resolvedWorkerUrl,
          slug,
          account,
          result,
        });
      }
      return {
        warning: '',
        note: tr('Lit session account auto-created.'),
        synced: true,
        apiBase,
        litActionCid,
        litAuthorizationVersion,
        litAuthorizationSigner,
        litGroupId,
        litPkpId,
      };
    } catch (err) {
      lastErr = err;
      if (
        !configSeedAttempted &&
        typeof ensureSessionConfig === 'function' &&
        isLitProvisionConfigBootstrapError(err)
      ) {
        configSeedAttempted = true;
        try {
          await ensureSessionConfig({ workerUrl: resolvedWorkerUrl, slug, account });
          continue;
        } catch (configErr) {
          lastErr = configErr;
        }
      }
      if (attempt < delays.length && isTransientLitSyncError(err)) {
        const delayMs = Number(delays[attempt] || 0);
        if (delayMs > 0) {
          await wait(delayMs);
        }
        continue;
      }
      break;
    }
  }

  return {
    warning: toErrorMessage(lastErr) || tr('Failed to auto-bootstrap the Lit session account.'),
    note: '',
    synced: false,
  };
};

export const withLitBootstrapSyncStatus = (
  baseStatus = '',
  { warning = '', note = '' }: Partial<LitBootstrapSyncResult> = {},
): string => {
  // i18n-ignore: the deploy status reads as an error unless it says "worker deployed" (sessionWizardDeployErrors.ts)
  const status = toTrimmedString(baseStatus) || 'Worker deployed.';
  const warningText = toTrimmedString(warning);
  const noteText = toTrimmedString(note);
  if (warningText) return tr('{status} Lit bootstrap warning: {warning}', { status, warning: warningText });
  if (noteText) return tr('{status} Lit bootstrap note: {note}', { status, note: noteText });
  return status;
};

export const withLitProvisionSyncStatus = (
  baseStatus = '',
  { warning = '', note = '' }: Partial<LitProvisionSyncResult> = {},
): string => {
  // i18n-ignore: the deploy status reads as an error unless it says "worker deployed" (sessionWizardDeployErrors.ts)
  const status = toTrimmedString(baseStatus) || 'Worker deployed.';
  const warningText = toTrimmedString(warning);
  const noteText = toTrimmedString(note);
  if (warningText) return tr('{status} Lit provisioning warning: {warning}', { status, warning: warningText });
  if (noteText) return tr('{status} Lit provisioning note: {note}', { status, note: noteText });
  return status;
};
